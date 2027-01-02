#!/bin/bash
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# Makes a copy of the page that any static host can serve, from dist/:
#   build_site.sh <emsdk dir> [output dir]   (default: docs/ of this repository)
# It needs no special response headers. The relay is not part of it: the page
# asks its user for the address of theirs.
set -euo pipefail
[ $# -ge 1 ] || { echo "usage: $0 <emsdk dir> [output dir]" >&2; exit 2; }
REPO=$(dirname "$(realpath "$(dirname "$0")")")
OUT=${2:-$REPO/docs}
DIST=${DIST:-$REPO/dist}
# Only ever empty a directory this script made.
if [ -e "$OUT" ] && [ ! -e "$OUT/.nojekyll" ]; then
  echo "$OUT exists and is not a site this script made" >&2; exit 1
fi
# All but translated/, a test of another engine that is not built here.
if [ -e "$OUT" ]; then
  find "$OUT" -mindepth 1 -maxdepth 1 ! -name translated -exec rm -rf {} +
fi
mkdir -p "$OUT/dist/fonts"
touch "$OUT/.nojekyll"  # GitHub Pages: serve the files as they are.

cp "$REPO"/shell/*.{js,css,svg,png,webmanifest} \
  "$REPO"/shell/{bench,compare,jit-bench}.html "$OUT/"
cp -r "$REPO"/shell/{isolation,pwa-install} "$OUT/"
sed 's/data-site="relay"/data-site="static"/' "$REPO/shell/index.html" \
  > "$OUT/index.html"
grep -q 'data-site="static"' "$OUT/index.html"

# Stripped of function names and packed, since GitHub takes no file over 100 MB.
cp "$DIST"/{manganese.mjs,tls.mjs,tls.wasm,roots.pem,NOTICES.txt} "$OUT/dist/"
T=$(mktemp); trap 'rm -f "$T"' EXIT
"$1/upstream/bin/llvm-strip" --strip-all -o "$T" "$DIST/manganese.wasm"
gzip -9nc "$T" > "$OUT/dist/manganese.wasm.gz"
for font in "$DIST"/fonts/*.ttf; do
  gzip -9nc "$font" > "$OUT/dist/fonts/$(basename "$font").gz"
done

cp "$DIST/fonts/OFL.txt" "$OUT/dist/fonts/"
cp -r "$DIST/devtools" "$OUT/dist/"  # From tools/devtools/build.sh.
cp "$REPO/LICENSE" "$REPO/THIRD_PARTY_LICENSE.chromium" "$OUT/"
du -sh "$OUT"
