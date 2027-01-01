// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include <emscripten/em_js.h>

// An element went fullscreen, or left it: the host page gives its view the
// whole window (shell/fullscreen.js). Called from FullscreenController.
EM_JS(void, manganese_js_fullscreen, (int on), {
  Module["host"]["fullscreen"](!!on);
});

extern "C" void manganese_fullscreen(int on) {
  manganese_js_fullscreen(on);
}
