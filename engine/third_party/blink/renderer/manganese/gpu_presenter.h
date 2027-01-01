// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_GPU_PRESENTER_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_GPU_PRESENTER_H_

#include "third_party/skia/include/core/SkRefCnt.h"

class SkCanvas;
class SkImage;
class SkSurface;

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

// A surface to draw into outside of the frame, or null, and what has been drawn
// there, without a copy. Drawn in the order of the calls, with the frames.
sk_sp<SkSurface> MakeGpuSurface(int width, int height);
sk_sp<SkImage> ImageOfGpuSurface(const sk_sp<SkSurface>& surface);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_GPU_PRESENTER_H_
