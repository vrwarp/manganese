#!/bin/bash
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# Writes the Chromium tree's changes back into this repository:
#   export_patches.sh <chromium src>
# engine/ gets the files that are wholly ours, patches/ the changes to the rest
# and the list of BUILD.gn files setup.sh runs strip_testonly.py on, which the
# patch then does not have to repeat. See export_patches.py for how changes are
# found; MANGANESE_CACHE names its cache (default: pristine/ next to the tree).
set -euo pipefail
[ $# = 1 ] || { echo "usage: $0 <chromium src>" >&2; exit 2; }
SRC=$(realpath "$1"); HERE=$(realpath "$(dirname "$0")"); REPO=$(dirname "$HERE")
. "$HERE/pins.sh"
CACHE=$(realpath -m "${MANGANESE_CACHE:-$(dirname "$SRC")/pristine}")

export CHROMIUM_VERSION CHROMIUM_TARBALL CHROMIUM_URL
CHROMIUM_EXCLUDE=$(printf '%s\n' "${CHROMIUM_EXCLUDE[@]}") \
  python3 "$HERE/export_patches.py" "$SRC" "$CACHE" "$REPO"

[ -d "$SRC/third_party/blink/renderer/manganese" ] && [ -d "$SRC/manganese" ]
rm -rf "${REPO:?}/engine"; mkdir -p "$REPO/engine/third_party/blink/renderer"
cp -r "$SRC/third_party/blink/renderer/manganese" "$REPO/engine/third_party/blink/renderer/"
cp -r "$SRC/manganese" "$REPO/engine/"; cp "$SRC/BUILD.gn" "$REPO/engine/BUILD.gn"
find "$REPO/engine" -name '*.pyc' -delete
find "$REPO/engine" -depth -name __pycache__ -empty -delete
cp "$SRC/out/w/args.gn" "$REPO/build-args.gn"
