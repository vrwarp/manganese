#!/bin/bash
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# Downloads the fonts the engine ships, all under the SIL Open Font License,
# from pinned commits:
#   fetch_fonts.sh [dir]      (default: dist/fonts of this repository)
# A file that is already there with the right contents is not fetched again.
set -euo pipefail
HERE=$(realpath "$(dirname "$0")")
DIR=${1:-$(dirname "$HERE")/dist/fonts}
mkdir -p "$DIR"

GF=https://raw.githubusercontent.com/google/fonts/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl
EMOJI=https://raw.githubusercontent.com/googlefonts/noto-emoji/3f09871afd5de7289104b2feb6192f5c196af32a

fetch() {  # name sha256 url
  local f=$DIR/$1
  if echo "$2  $f" | sha256sum -c --status 2>/dev/null; then
    return
  fi
  curl -fsSL --retry 5 "$3" -o "$f.part"
  echo "$2  $f.part" | sha256sum -c --quiet
  mv "$f.part" "$f"
  echo "fetched $1"
}

fetch Arimo.ttf e43898b143ec826ac8cb4034816458a7047fbe0836558de2a1f8c6223ae3e0ca \
  "$GF/arimo/Arimo%5Bwght%5D.ttf"
fetch Arimo-Italic.ttf a80fc54fd0233c1dfe298577c4d00f5ae81d5bb83510975e473c47e699b7f4ed \
  "$GF/arimo/Arimo-Italic%5Bwght%5D.ttf"
fetch Tinos.ttf 60a0e8ef0c04dd5dd69ffe91025fa2ae5836cbd35600a82ba031977557e2cb61 \
  "$GF/tinos/Tinos-Regular.ttf"
fetch Cousine.ttf 1da22250675fc4c42fcf3a9736c44bc0570516105331443b663fd5cfbd1412fe \
  "$GF/cousine/Cousine-Regular.ttf"
fetch NotoSansSC.ttf a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da \
  "$GF/notosanssc/NotoSansSC%5Bwght%5D.ttf"
fetch NotoColorEmoji.ttf b8e25ea68db82f9e4d0aee921f4420be2be39887bd5c893a2ad98710531f9d0c \
  "$EMOJI/2D/fonts/Noto-COLRv1.ttf"

# What the engine starts with of the two large ones.
python3 "$(dirname "$0")/symbols_font.py" "$DIR/NotoSansSC.ttf" \
  "$DIR/NotoSansSC.symbols.ttf"
for font in NotoSansSC NotoSansSC.symbols NotoColorEmoji; do
  python3 "$(dirname "$0")/outline_font.py" "$DIR/$font.ttf" "$DIR/$font.outline.ttf"
done

# Their license, which goes wherever they do. Tinos has no copy of its own, only
# the same license and a copyright line in the font.
license() { curl -fsSL --retry 5 "$GF/$1/OFL.txt"; }
{
  for family in arimo cousine notosanssc notocoloremoji; do
    echo "== $family"; license $family; echo
  done
  echo "== tinos"; license arimo | sed 's/Arimo/Tinos/; s/arimo/tinos/'
} > "$DIR/OFL.txt"
