#!/bin/bash
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
#
# split.sh EMSDK ENGINE [DIST]: puts ENGINE (the .wasm file with its names, which
# may be the one in dist/) into dist/ without what hardly ever runs, which
# manganese.pieces has; see split.cc. What runs is in used.bin; see used.py.
# dist/manganese.map says which function is which, for reports of crashes.

set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
DIST=${3:-$HERE/../../dist}
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

c++ -std=c++20 -O2 -o "$T/split" "$HERE/split.cc"
"$1/upstream/bin/llvm-strip" --strip-all -o "$T/engine" "$2"
python3 "$HERE/used.py" find "$2" "$T/used"
"$T/split" "$T/engine" "$T/used" "$T/main" "$T/pieces" "$T/data" "$T/map"
python3 "$HERE/pack.py" "$T/pieces" "$DIST/manganese.pieces"
mv "$T/main" "$DIST/manganese.wasm"
mv "$T/data" "$DIST/manganese.data"
mv "$T/map" "$DIST/manganese.map"
