#!/bin/bash
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# Writes the Chromium tree's changes back into this repository:
#   export_patches.sh <chromium src>
# Changes strip_testonly.py makes by itself are left out; setup.sh repeats them.
set -e
SRC=$(realpath "$1"); HERE=$(realpath "$(dirname "$0")"); REPO=$(dirname "$HERE")
cd "$SRC"
rm -rf "$REPO/engine"; mkdir -p "$REPO/engine/third_party/blink/renderer" "$REPO/patches"
cp -r third_party/blink/renderer/manganese "$REPO/engine/third_party/blink/renderer/"
cp -r manganese "$REPO/engine/"; cp BUILD.gn "$REPO/engine/BUILD.gn"
W=$(mktemp -d); mkdir -p "$W/a" "$W/b"
{ git diff --name-only base155; git ls-files --others --exclude-standard -- v8 base third_party/blink third_party/icu build net skia; } |
  grep -vE '^(BUILD\.gn$|third_party/blink/renderer/manganese/|out/)|\.orig$|\.rej$|\.gch$|__pycache__' | sort -u | while read -r f; do
  mkdir -p "$W/a/$(dirname "$f")" "$W/b/$(dirname "$f")"
  git show "base155:$f" > "$W/a/$f" 2>/dev/null || rm -f "$W/a/$f"
  [ -e "$f" ] && cp "$f" "$W/b/$f"
done
(cd "$W/a" && find . -name BUILD.gn -print0 | xargs -0 -r python3 "$HERE/strip_testonly.py" > /dev/null)
(cd "$W" && diff -ruN a b > "$REPO/patches/chromium-155.0.8048.0.patch") || true
wc -l "$REPO/patches/chromium-155.0.8048.0.patch"; rm -rf "$W"
cp out/w/args.gn "$REPO/build-args.gn"
