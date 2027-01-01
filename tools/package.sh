#!/bin/bash
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# Packs dist/, the page and the relay into one archive that needs only Node:
#   package.sh <emsdk dir> <output.tar.gz>
# The engine loses its function names, which are half its size, so stack traces
# in the archive's copy are only numbers.
set -euo pipefail
[ $# -eq 2 ] || { echo "usage: $0 <emsdk dir> <output.tar.gz>" >&2; exit 2; }
REPO=$(dirname "$(realpath "$(dirname "$0")")")
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
M=$T/manganese; mkdir -p "$M/dist"
cp -r "$REPO/relay" "$REPO/shell" "$REPO/LICENSE" \
  "$REPO/THIRD_PARTY_LICENSE.chromium" "$REPO/README.md" "$M/"
cp -r "$REPO/dist/fonts" "$REPO"/dist/{manganese.mjs,tls.mjs,tls.wasm,roots.pem,NOTICES.txt} "$M/dist/"
"$1/upstream/bin/llvm-strip" --strip-all -o "$M/dist/manganese.wasm" \
  "$REPO/dist/manganese.wasm"
node -e '
  const { brotliCompressSync, constants: c } = require("node:zlib");
  const fs = require("node:fs");
  for (const file of process.argv.slice(1)) {
    fs.writeFileSync(`${file}.br`, brotliCompressSync(fs.readFileSync(file), {
      params: { [c.BROTLI_PARAM_QUALITY]: 9, [c.BROTLI_PARAM_LGWIN]: 24 } }));
  }' "$M/dist/manganese.wasm" "$M/dist/manganese.mjs"
rm "$M/dist/manganese.wasm" "$M/dist/manganese.mjs"  # The relay unpacks if it must.
tar -C "$T" -czf "$2" manganese
ls -l "$2"
