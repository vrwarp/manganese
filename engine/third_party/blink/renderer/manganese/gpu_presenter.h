// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_GPU_PRESENTER_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_GPU_PRESENTER_H_

#include <atomic>
#include <cstddef>
#include <memory>

#include "third_party/skia/include/core/SkRefCnt.h"

class SkCanvas;
class SkImage;
class SkSurface;

namespace manganese {

// Draws into the page's canvas with Skia Graphite on the page's own WebGPU.
// This header names no WebGPU type: Blink is compiled against Dawn's headers
// and the presenter against Emscripten's.

// False if the host gave no device. Call once, on the thread that draws: for
// others there is no GPU, and the functions here return null.
bool InitializeGpu();

// The canvas for one frame of this size on the host's canvas, or null.
// Every BeginGpuFrame() that returns one is followed by EndGpuFrame().
SkCanvas* BeginGpuFrame(int width, int height);
// False if it could not be drawn. What surfaces were to get is lost then as well.
bool EndGpuFrame();

// How much GPU memory may be held for use again, in bytes. Set before
// InitializeGpu(), if at all.
struct GpuLimits {
  // Measured while swiping over TRELLIS.3 on a full iPad screen: with 128, 128, 128
  // and 256 MB the GPU held twice as much, and no more frames came of it.
  std::atomic<size_t> context = 32 * 1024 * 1024;   // Graphite's two caches.
  std::atomic<size_t> recorder = 48 * 1024 * 1024;
  std::atomic<size_t> uploaded = 48 * 1024 * 1024;  // Pictures.
  std::atomic<size_t> tiles = 192 * 1024 * 1024;    // At most, of a tab.
};
GpuLimits& GetGpuLimits();

// What is known here to hold GPU memory, in bytes, for the memory report. Any
// thread may read it.
struct GpuMemory {
  std::atomic<size_t> tiles = 0;
  std::atomic<size_t> uploaded = 0;  // Pictures.
  std::atomic<size_t> skia = 0;      // All that Graphite counts to its budgets.
};
GpuMemory& GetGpuMemory();

// Gives back the GPU memory that nothing was drawn with for some seconds, of the
// limits above: what a closed or hidden tab had, above all. Each frame sees to
// it. Call it as well where none may come for long. Returns whether it is to be
// called again after kTrimSeconds, if no frame does.
inline constexpr int kTrimSeconds = 3;
bool TrimGpuMemory();

// A surface to draw into outside of the frame, or null, and what has been drawn
// there, without a copy. Drawn in the order of the calls, with the frames.
sk_sp<SkSurface> MakeGpuSurface(int width, int height);
sk_sp<SkImage> ImageOfGpuSurface(const sk_sp<SkSurface>& surface);

// To be called when `surface` has been drawn into. Until then, drawing over it
// drops what it had, and with that glyphs that others use as well.
void FinishGpuSurface(SkSurface* surface);

// A texture the host copies video frames into, and the image Skia draws it as.
class VideoTexture {
 public:
  // Null if there is no GPU or the texture cannot be made.
  static std::unique_ptr<VideoTexture> Create(int width, int height);
  virtual ~VideoTexture() = default;

  // Has the host copy the newest frame of `player` into the texture, or for 0
  // the one that came from another thread.
  virtual bool Upload(int player) = 0;
  virtual sk_sp<SkImage> image() const = 0;
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_GPU_PRESENTER_H_
