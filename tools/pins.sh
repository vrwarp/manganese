# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

# What the build is made from. Sourced by setup.sh and export_patches.sh.
# Clang, Rust and the sysroots are pinned by scripts inside Chromium itself.

CHROMIUM_VERSION=155.0.8048.0
CHROMIUM_TARBALL=chromium-$CHROMIUM_VERSION-lite.tar.xz
CHROMIUM_URL=https://commondatastorage.googleapis.com/chromium-browser-official/$CHROMIUM_TARBALL
CHROMIUM_SHA256=001d23d26ca6120da983df17e9b1325b5d246a8426be2b6d1958e173da8c8ec5

# Parts of the tarball that are not unpacked: large and not built. The stubs
# the build wants in their place come with the patch.
CHROMIUM_EXCLUDE=(
  'third_party/blink/web_tests/*'
  'third_party/catapult/*'
  'native_client/*'
  'third_party/llvm/*'
  'third_party/android_*'
  'third_party/dawn/third_party/dxc/*'
)

EMSDK_URL=https://github.com/emscripten-core/emsdk
EMSDK_COMMIT=edd18ad591c79d6dd4ab74a718caca49d21d8fa2
EMSCRIPTEN_VERSION=7.0.5

# third_party/node/linux in Chromium's DEPS.
NODE_URL=https://storage.googleapis.com/chromium-nodejs/744e6926ffdd4a4fb2080ae2b9ce4575490261e7
NODE_SHA256=bdea62a6857735d62165ec97242d79a693564c72d551890c4d009d2355abf14c
