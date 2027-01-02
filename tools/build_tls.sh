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
"$EMXX" "${FLAGS[@]}" "$REPO/tls/tls.cc" "$T"/*.o -o "$OUT/tls.mjs" \
  -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web,worker,node -sFILESYSTEM=0 \
  -sALLOW_MEMORY_GROWTH -sMALLOC=emmalloc \
  -sEXPORTED_FUNCTIONS=_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString,stringToNewUTF8

# The certificates alone, without the store's comments.
sed -n '/^-----BEGIN/,/^-----END/p' \
  "$SRC/net/data/ssl/chrome_root_store/root_store.certs" > "$OUT/roots.pem"
ls -l "$OUT"/tls.* "$OUT/roots.pem"
