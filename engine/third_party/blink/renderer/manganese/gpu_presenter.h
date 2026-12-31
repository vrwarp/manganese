// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_GPU_PRESENTER_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_GPU_PRESENTER_H_

class SkCanvas;

namespace manganese {

// Draws into the page's canvas with Skia Graphite on the page's own WebGPU.
// This header names no WebGPU type: Blink is compiled against Dawn's headers
// and the presenter against Emscripten's.

// False if the host gave no device. Call once.
bool InitializeGpu();

// The canvas for one frame of the host's current canvas texture, or null.
// Every BeginGpuFrame() that returns one is followed by EndGpuFrame().
SkCanvas* BeginGpuFrame();
void EndGpuFrame();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_GPU_PRESENTER_H_
