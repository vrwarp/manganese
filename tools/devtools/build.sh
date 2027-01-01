#!/bin/sh
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
#
# Usage: build.sh <devtools-frontend/src dir of a Chromium checkout> <out dir>
# The source tree is only read. A scratch copy is made in <out dir>.work.
# Both <out dir> and <out dir>.work must be absent or empty; nothing is deleted.
# Needs node >= 22.18 and python3. node_modules and third_party/esbuild come
# from the source tree; no network access is needed.
set -eu
[ $# -eq 2 ] || { echo "usage: $0 <devtools-frontend/src> <out dir>" >&2; exit 2; }
SRC=$(cd "$1" && pwd)
CR=$(cd "$SRC/../../.." && pwd)
OUT=$(realpath -m "$2")
WORK="$OUT.work"
W="$WORK/src"
ADAPTER=$(cd "$(dirname "$0")/adapter" && pwd)
case "$OUT/" in "$CR"/*) echo "out dir must be outside the source tree" >&2; exit 2;; esac
for d in "$OUT" "$WORK"; do
  if [ -e "$d" ] && [ -n "$(ls -A "$d")" ]; then
    echo "$d is not empty; move it away or choose another out dir" >&2
    exit 2
  fi
done
mkdir -p "$OUT" "$W/third_party" "$W/v8/include"

# 1. Scratch copy.
cp -R "$SRC/front_end" "$SRC/scripts" "$SRC/config" "$W/"
cp -R "$SRC/third_party/blink" "$SRC/third_party/i18n" "$SRC/third_party/pyjson5" "$W/third_party/"
cp "$SRC/package.json" "$SRC/LICENSE" "$W/"
chmod -R u+w "$W"
ln -s "$SRC/node_modules" "$W/node_modules"
ln -s "$SRC/third_party/esbuild" "$W/third_party/esbuild"

# 2. Protocol, CSS, ARIA and deprecation inputs from the enclosing Chromium tree,
# copied over the (older) ones that devtools-frontend carries.
B=third_party/blink
cp -R "$CR/$B/public/devtools_protocol/." "$W/$B/public/devtools_protocol/"
cp "$CR/v8/include/js_protocol.pdl" "$W/v8/include/"
for f in core/html/aria_properties.json5 core/css/css_properties.json5 \
    core/frame/deprecation/deprecation.json5 platform/runtime_enabled_features.json5; do
  cp "$CR/$B/renderer/$f" "$W/$B/renderer/$f"
done
chmod -R u+w "$W/$B" "$W/v8"
export PYTHONDONTWRITEBYTECODE=1
for s in generate_aria generate_supported_css generate_deprecations; do
  nice -n 10 python3 "$W/scripts/build/$s.py"
done
P="$W/$B/public/devtools_protocol"
nice -n 10 python3 "$CR/third_party/inspector_protocol/concatenate_protocols.py" \
  "$P/browser_protocol.pdl" "$W/v8/include/js_protocol.pdl" "$P/browser_protocol.json"
nice -n 10 python3 "$W/scripts/build/code_generator_frontend.py"
(cd "$W" && nice -n 10 node scripts/protocol_typescript/protocol_dts_generator.ts)

# 3. Source patches (scratch copy only).
for p in "$ADAPTER"/*.patch; do
  patch -d "$W" -p1 < "$p"
done

# 4. Generated modules, bundle, static files.
mkdir -p "$W/front_end/entrypoints/manganese_app"
cp "$ADAPTER"/entry/*.ts "$W/front_end/entrypoints/manganese_app/"
nice -n 10 node "$ADAPTER/generate.mjs" "$W" "$OUT"
GOMAXPROCS=2 nice -n 10 node "$ADAPTER/bundle.mjs" "$W" "$OUT"
cp "$ADAPTER/index.html" "$ADAPTER/manganese.css" "$OUT/"
cp "$W/front_end/application_tokens.css" "$W/front_end/design_system_tokens.css" "$OUT/"
mkdir -p "$OUT/models/issues_manager"
cp -R "$W/front_end/models/issues_manager/descriptions" "$OUT/models/issues_manager/"
node "$ADAPTER/licenses.mjs" "$W" "$OUT"
node "$ADAPTER/sizes.mjs" "$OUT"
