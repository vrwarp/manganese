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

namespace viz {
class LocalSurfaceId;
}

namespace manganese {

// Has Blink's widgets draw through Chromium's compositor, which draws here
// with Graphite. Needs InitializeGpu(). Call before a widget is made.
void UseCompositor();

cc::LayerTreeSettings CompositorSettings(const gfx::Size& size, float scale);

// Which tab draws into this surface, and whether it is to be seen. What is drawn
// for a hidden one is dropped.
void SetSurface(const viz::LocalSurfaceId& id, int tab, bool shown);
void ForgetSurface(const viz::LocalSurfaceId& id);

// Call after each frame, where it was drawn: for when no other follows, which
// would see to it. See TrimGpuMemory().
void TrimGpuMemoryLater();

// Has pictures decoded on another thread, once there is one. Called on the main
// thread.
void StartPicturesThread();

// On the compositor's own thread: has frames begin, until none is wanted.
void WantFrames();

// The next two are for the host, without a thread for the compositor.

// Starts a frame if the compositor wants one. Its parts run as tasks.
bool BeginCompositorFrame();

// Whether a frame was drawn since this was last asked.
bool TakeCompositorFrameDrawn();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_COMPOSITOR_H_
