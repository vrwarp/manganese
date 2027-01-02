#!/bin/bash
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# Builds the page's TLS client from Chromium's BoringSSL and root certificates:
#   build_tls.sh <chromium src> <emsdk dir> [output dir]   (default: dist/)
set -euo pipefail
[ $# -ge 2 ] || { echo "usage: $0 <chromium src> <emsdk dir> [output dir]" >&2; exit 2; }
REPO=$(dirname "$(realpath "$(dirname "$0")")")
SRC=$(realpath "$1"); BSSL=$SRC/third_party/boringssl/src
OUT=$(realpath -m "${3:-$REPO/dist}"); mkdir -p "$OUT"
EMXX=$(realpath "$2")/upstream/emscripten/em++
NGHTTP2_URL=https://github.com/nghttp2/nghttp2/releases/download/v1.68.0/nghttp2-1.68.0.tar.gz
NGHTTP2_SHA256=2c16ffc588ad3f9e2613c3fad72db48ecb5ce15bc362fcc85b342e48daf51013
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

# For speed: all that a page loads comes through here. AES has a version for SSE2,
# which Emscripten has in terms of WebAssembly's own vectors.
FLAGS=(-O3 -msimd128 -msse2
       -std=c++20 -fno-exceptions -fno-rtti -flto -I"$BSSL/include"
       -DOPENSSL_NO_ASM -DBORINGSSL_IMPLEMENTATION)
python3 - "$BSSL/gen/sources.json" <<'PY' > "$T/files"
import json, sys
groups = json.load(open(sys.argv[1]))
for group in ('bcm', 'crypto', 'ssl'):
  print('\n'.join(groups[group]['srcs']))
PY
(cd "$BSSL" && T=$T EMXX=$EMXX xargs -P "$(nproc)" -I{} -a "$T/files" bash -c '
  "$EMXX" "${@:2}" -c "$1" -o "$T/$(echo "$1" | tr / _).o"' _ {} "${FLAGS[@]}")
# HTTP/2, by nghttp2 (MIT).
H2=$T/nghttp2; mkdir -p "$H2"
curl -fsSL "$NGHTTP2_URL" -o "$T/nghttp2.tar.gz"
echo "$NGHTTP2_SHA256  $T/nghttp2.tar.gz" | sha256sum -c - > /dev/null
tar -xzf "$T/nghttp2.tar.gz" -C "$H2" --strip-components=1
touch "$H2/lib/includes/nghttp2/config.h"
for f in "$H2"/lib/*.c; do
  echo "$f"
done | EMCC=${EMXX%em++}emcc T=$T H2=$H2 xargs -P "$(nproc)" -I{} bash -c '
  "$EMCC" -O3 -flto -DNGHTTP2_STATICLIB -DHAVE_ARPA_INET_H -DHAVE_NETINET_IN_H \
    -I"$H2/lib/includes" -c "$1" -o "$T/h2_$(basename "$1").o"' _ {}
# Brotli's decoder (MIT), which is in Chromium's tree.
BROTLI=$SRC/third_party/brotli
for f in "$BROTLI"/common/*.c "$BROTLI"/dec/*.c; do
  "${EMXX%em++}emcc" -O3 -flto -I"$BROTLI/include" -c "$f" \
    -o "$T/brotli_$(basename "$(dirname "$f")")_$(basename "$f").o" &
done; wait
"$EMXX" "${FLAGS[@]}" -DNGHTTP2_STATICLIB -I"$BROTLI/include" -I"$H2/lib/includes" \
  "$REPO/tls/tls.cc" "$REPO/tls/http2.cc" "$REPO/tls/brotli.cc" "$T"/*.o -o "$OUT/tls.mjs" \
  -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web,worker,node -sFILESYSTEM=0 \
  -sALLOW_MEMORY_GROWTH -sMALLOC=emmalloc \
  -sEXPORTED_FUNCTIONS=_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString,stringToNewUTF8

# The certificates alone, without the store's comments.
sed -n '/^-----BEGIN/,/^-----END/p' \
  "$SRC/net/data/ssl/chrome_root_store/root_store.certs" > "$OUT/roots.pem"
ls -l "$OUT"/tls.* "$OUT/roots.pem"
