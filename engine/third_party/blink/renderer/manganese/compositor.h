// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_COMPOSITOR_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_COMPOSITOR_H_

namespace cc {
class LayerTreeSettings;
}

namespace gfx {
class Size;
}

namespace manganese {

// Has Blink's widgets draw through Chromium's compositor, which draws here
// with Graphite. Needs InitializeGpu(). Call before a widget is made.
void UseCompositor();

cc::LayerTreeSettings CompositorSettings(const gfx::Size& size, float scale);

// Starts a frame if the compositor wants one. Its parts run as tasks.
void BeginCompositorFrame();

// Whether a frame was drawn since this was last asked.
bool TakeCompositorFrameDrawn();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_COMPOSITOR_H_
