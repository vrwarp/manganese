#!/bin/bash
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# Makes a Chromium tree ready to build manganese, on a Linux x64 machine:
#   setup.sh <work dir>
# Then build.sh <work dir>. Run it again after an interruption: finished steps
# are skipped. Needs about 45 GB of disk for the download, tree and build.
#
# Debian or Ubuntu packages (mksnapshot and torque run as 32-bit x86):
#   dpkg --add-architecture i386
#   apt-get update
#   apt-get install git curl ca-certificates xz-utils python3 pkg-config \
#     libc6:i386 libstdc++6:i386 libatomic1:i386
#
# The work directory holds:
#   src/        the Chromium tree, built in src/out/w
#   emsdk/      Emscripten
#   dl/         the downloaded tarball
#   pristine/   names and original copies of files, for export_patches.sh
set -euo pipefail
[ $# = 1 ] || { echo "usage: $0 <work dir>" >&2; exit 2; }
HERE=$(realpath "$(dirname "$0")"); REPO=$(dirname "$HERE")
. "$HERE/pins.sh"
mkdir -p "$1"
W=$(realpath "$1"); SRC=$W/src; DL=$W/dl; PRI=$W/pristine; DONE=$W/.done
mkdir -p "$DL" "$PRI/files" "$DONE"

die() { echo "setup.sh: $*" >&2; exit 1; }
step() { echo "== $*"; }

[ "$(uname -s) $(uname -m)" = "Linux x86_64" ] || die "needs Linux x86_64"
for c in git curl tar xz python3 sha256sum; do
  command -v $c > /dev/null || die "$c is missing; see the package list in $0"
done
if command -v dpkg-query > /dev/null; then
  missing=
  for p in libc6:i386 libstdc++6:i386 libatomic1:i386; do
    dpkg-query -W -f='${Status}' $p 2> /dev/null | grep -q 'ok installed' ||
      missing="$missing $p"
  done
  [ -z "$missing" ] || die "install first:$missing (see the top of $0)"
else
  [ -e /lib/ld-linux.so.2 ] || die "needs 32-bit x86 glibc, libstdc++, libatomic"
fi
PATCH=$REPO/patches/chromium-$CHROMIUM_VERSION.patch
[ -f "$PATCH" ] || die "$PATCH is missing"
[ -f "$REPO/patches/strip_testonly.txt" ] ||
  die "patches/strip_testonly.txt is missing; run export_patches.sh"

if [ ! -e "$DONE/extract" ]; then
  [ ! -e "$SRC" ] || die "$SRC exists but was not made by this script; move it"
  TARBALL=$DL/$CHROMIUM_TARBALL
  if ! echo "$CHROMIUM_SHA256  $TARBALL" | sha256sum -c --status 2> /dev/null; then
    step "downloading $CHROMIUM_TARBALL (2 GB)"
    # -C - continues a partial download.
    echo "$CHROMIUM_SHA256  $TARBALL.part" | sha256sum -c --status 2> /dev/null ||
      curl -fL --retry 5 -C - "$CHROMIUM_URL" -o "$TARBALL.part"
    echo "$CHROMIUM_SHA256  $TARBALL.part" | sha256sum -c --quiet ||
      die "bad download; delete $TARBALL.part and run again"
    mv "$TARBALL.part" "$TARBALL"
  fi
  step "unpacking"
  # Left over from an interrupted run.
  if [ -e "$W/src.tmp" ]; then rm -rf "${W:?}/src.tmp"; fi
  mkdir "$W/src.tmp"
  exclude=()
  for e in "${CHROMIUM_EXCLUDE[@]}"; do exclude+=("--exclude=*/$e"); done
  tar -xvJf "$TARBALL" --quoting-style=literal -C "$W/src.tmp" --no-same-owner \
    --strip-components=1 "${exclude[@]}" > "$PRI/names.tmp"
  # Files only, without the leading directory of the archive.
  sed -n 's#^[^/]*/\(.*[^/]\)$#\1#p' "$PRI/names.tmp" > "$PRI/names.txt"
  mv "$W/src.tmp" "$SRC"
  touch "$DONE/extract"
fi

cd "$SRC"

if [ ! -e "$DONE/toolchains" ]; then
  step "clang, rust, sysroots"
  python3 tools/clang/scripts/update.py
  python3 tools/rust/update_rust.py
  python3 build/linux/sysroot_scripts/install-sysroot.py --arch=x64
  python3 build/linux/sysroot_scripts/install-sysroot.py --arch=x86
  step "node"
  curl -fsSL --retry 5 "$NODE_URL" -o "$DL/node-linux-x64.tar.gz"
  echo "$NODE_SHA256  $DL/node-linux-x64.tar.gz" | sha256sum -c --quiet
  mkdir -p third_party/node/linux
  tar -xzf "$DL/node-linux-x64.tar.gz" -C third_party/node/linux --no-same-owner
  # These come in the tarball.
  for t in buildtools/linux64/gn third_party/ninja/ninja \
    third_party/gperf/cipd/bin/gperf; do
    [ -x $t ] || die "$t is missing"
  done
  touch "$DONE/toolchains"
fi

if [ ! -e "$DONE/emsdk-$EMSCRIPTEN_VERSION" ]; then
  step "emscripten $EMSCRIPTEN_VERSION"
  git init -q "$W/emsdk"
  git -C "$W/emsdk" fetch -q --depth 1 "$EMSDK_URL" $EMSDK_COMMIT
  git -C "$W/emsdk" checkout -q $EMSDK_COMMIT
  "$W/emsdk/emsdk" install $EMSCRIPTEN_VERSION
  "$W/emsdk/emsdk" activate $EMSCRIPTEN_VERSION
  # The first link would do this otherwise, and give headers that precompiled
  # ones were made from a new date.
  "$W/emsdk/upstream/emscripten/embuilder" build sysroot
  touch "$DONE/emsdk-$EMSCRIPTEN_VERSION"
fi
ln -sfn ../../emsdk third_party/emsdk
# One of Dawn's steps names the configuration by way of that link, and others do
# not. Emscripten would take the two for different ones, and each time empty its
# cache: the headers get new dates, and the next build finds all precompiled
# headers out of date.
sed -i "s#\$CFGDIR#$W/emsdk#" "$W/emsdk/.emscripten"

# The repository's changes: test targets out, then the patch, then engine/.
VERSION=$(cd "$REPO" && find patches engine tools/strip_testonly.py -type f \
  -not -path '*/__pycache__/*' -print0 | LC_ALL=C sort -z |
  xargs -0 sha256sum | sha256sum | cut -d' ' -f1)
if [ -e "$DONE/patch" ]; then
  [ "$(cat "$DONE/patch")" = "$VERSION" ] ||
    echo "setup.sh: warning: patches/ or engine/ changed since $SRC was" \
      "patched; it is left alone. Use a new work directory to apply them." >&2
else
  step "patching"
  # Every file the patch, strip_testonly.py or engine/ touches.
  { sed -n 's#^diff --git [ab]/\(.*\) b/.*#\1#p' "$PATCH"
    cat "$REPO/patches/strip_testonly.txt"
    (cd "$REPO/engine" && find . -type f -not -path '*/__pycache__/*' | sed 's#^\./##')
  } | LC_ALL=C sort -u > "$PRI/touched.txt"
  # Keeps the originals first, so that an interrupted run can start over.
  if [ ! -e "$DONE/originals" ]; then
    while IFS= read -r f; do
      [ -f "$f" ] || continue
      mkdir -p "$PRI/files/$(dirname "$f")"
      cp -p "$f" "$PRI/files/$f"
    done < "$PRI/touched.txt"
    touch "$DONE/originals"
  fi
  while IFS= read -r f; do
    if [ -f "$PRI/files/$f" ]; then
      # Not -p: whatever is restored must stay newer than the tarball's files.
      cp "$PRI/files/$f" "$f"
    elif [ -f "$f" ]; then
      rm -- "${SRC:?}/${f:?}"
    fi
  done < "$PRI/touched.txt"
  xargs -r -d '\n' python3 "$HERE/strip_testonly.py" \
    < "$REPO/patches/strip_testonly.txt"
  # Not to be taken for part of a repository around the work directory, which
  # would make git apply skip everything.
  GIT_CEILING_DIRECTORIES=$W git apply --whitespace=nowarn "$PATCH"
  cp -r "$REPO/engine/." .
  echo "$VERSION" > "$DONE/patch"
fi

mkdir -p out/w
cmp -s "$REPO/build-args.gn" out/w/args.gn || cp "$REPO/build-args.gn" out/w/args.gn
step "ready: $HERE/build.sh $W"
