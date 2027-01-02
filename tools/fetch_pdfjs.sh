#!/bin/bash
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# Downloads what shows PDFs, Mozilla's pdf.js (Apache 2.0), to dist/pdfjs:
#   fetch_pdfjs.sh [output dir]
# Without what runs the scripts of PDFs, and what is for browsers without WebAssembly.
set -euo pipefail
OUT=${1:-$(dirname "$(realpath "$(dirname "$0")")")/dist/pdfjs}
URL=https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz
SHA256=7461aefcd27c4ef0dd76f9ca5760f09466eb6b3f934432670c12132e7b3d6faa
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
curl -fsSL "$URL" -o "$T/pdfjs.tgz"
echo "$SHA256  $T/pdfjs.tgz" | sha256sum -c - > /dev/null
tar -xzf "$T/pdfjs.tgz" -C "$T"
P=$T/package
mkdir -p "$OUT"
cp "$P"/build/{pdf,pdf.worker}.min.mjs "$P"/web/pdf_viewer.{mjs,css} "$P/LICENSE" "$OUT/"
cp -r "$P"/{cmaps,standard_fonts,wasm,iccs} "$OUT/"
rm -f "$OUT"/wasm/{*_nowasm_fallback.js,quickjs*,*QUICKJS}
# They name source maps, which are not here, and pictures of annotations, neither.
sed -i '/^\/\/# sourceMappingURL=/d' "$OUT"/*.mjs
du -sh "$OUT"
