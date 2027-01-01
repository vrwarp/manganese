#!/bin/bash
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# Builds the engine in a tree setup.sh made, into dist/ of this repository:
#   build.sh <work dir> [ninja arguments, e.g. -j8]
set -euo pipefail
[ $# -ge 1 ] || { echo "usage: $0 <work dir> [ninja arguments]" >&2; exit 2; }
HERE=$(realpath "$(dirname "$0")"); REPO=$(dirname "$HERE")
W=$(realpath "$1"); shift
cd "$W/src"

# gn gen, adding what it turns out to miss: empty targets for the parts of
# catapult the tarball is unpacked without, and not_needed() for variables only
# the stripped test targets used.
gen() {
  local i out target dir name file var
  for i in $(seq 120); do
    out=$(buildtools/linux64/gn gen out/w 2>&1) && return
    target=$(echo "$out" | grep -oE '"//third_party/catapult[^"]*"' | head -1 |
      tr -d '"') || true
    if [ -n "$target" ] &&
      echo "$out" | grep -qE "Unable to load|Unresolved|needs"; then
      dir=${target%%:*}; dir=${dir#//}; dir=${dir%/}
      case "$target" in *:*) name=${target##*:} ;; *) name=$(basename "$dir") ;; esac
      mkdir -p "$dir"
      if ! grep -qs "\"$name\"" "$dir/BUILD.gn"; then
        echo "group(\"$name\") {}" >> "$dir/BUILD.gn"
        continue
      fi
    elif echo "$out" | grep -q "Assignment had no effect"; then
      file=$(echo "$out" | grep -oE 'ERROR at //[^:]+' | head -1 |
        sed 's#ERROR at //##') || true
      var=$(echo "$out" | grep -oE 'set the variable "[^"]+"' | head -1 |
        cut -d'"' -f2) || true
      if [ -n "$file" ] && [ -n "$var" ] &&
        ! grep -q "not_needed(\[ \"$var\" \])" "$file"; then
        echo "not_needed([ \"$var\" ])" >> "$file"
        echo "not_needed: $file $var"
        continue
      fi
    fi
    break
  done
  echo "$out" >&2
  echo "build.sh: gn gen failed" >&2
  return 1
}

gen
# Has to follow every gn gen, which writes the ninja files anew.
python3 "$HERE/unity.py" out/w
third_party/ninja/ninja -C out/w "$@" manganese
mkdir -p "$REPO/dist"
cp out/w/wasm/manganese.mjs out/w/wasm/manganese.wasm "$REPO/dist/"
"$REPO/tools/build_tls.sh" "$PWD" "$W/emsdk"
python3 "$REPO/tools/notices.py" "$PWD" out/w "$REPO/dist/NOTICES.txt"
ls -l "$REPO/dist/manganese.mjs" "$REPO/dist/manganese.wasm"
