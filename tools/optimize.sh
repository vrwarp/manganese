#!/bin/bash
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# Optimizes the engine in dist/ for a release, in place:
#   optimize.sh <emsdk dir>
# The link leaves that out, as it takes some minutes and 3 GB of memory. It makes
# the engine a few percent faster and a third smaller, before it is packed. Safari
# may gain more than others, as its first compiler does little of this by itself.
# Function names stay. Run it before the checks: what they check is what ships.
set -euo pipefail
[ $# = 1 ] || { echo "usage: $0 <emsdk dir>" >&2; exit 2; }
DIST=${DIST:-$(dirname "$(realpath "$(dirname "$0")")")/dist}
MARK='optimized by tools/optimize.sh'
if tail -c 64 "$DIST/manganese.wasm" | grep -q "$MARK"; then
  echo "already optimized"; exit
fi
"$1/upstream/bin/wasm-opt" -O3 -g "$DIST/manganese.wasm" -o "$DIST/manganese.wasm.tmp"
# A custom section, which engines skip: its size, its name's, its name.
python3 - "$DIST/manganese.wasm.tmp" "$MARK" << 'EOF'
import sys
name = sys.argv[2].encode()
with open(sys.argv[1], 'ab') as out:
  out.write(bytes([0, len(name) + 1, len(name)]) + name)
EOF
mv "$DIST/manganese.wasm.tmp" "$DIST/manganese.wasm"
ls -l "$DIST/manganese.wasm"
