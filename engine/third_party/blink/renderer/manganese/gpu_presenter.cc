// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/gpu_presenter.h"

#include <emscripten/emscripten.h>
#include <webgpu/webgpu.h>
#include <webgpu/webgpu_cpp.h>

#include <chrono>
#include <list>
#include <memory>
#include <unordered_map>
#include <utility>

#include "third_party/skia/include/core/SkCanvas.h"
#include "third_party/skia/include/core/SkColorSpace.h"
#include "third_party/skia/include/core/SkImage.h"
#include "third_party/skia/include/core/SkSurface.h"
#include "third_party/skia/include/gpu/graphite/BackendTexture.h"
#include "third_party/skia/include/gpu/graphite/Context.h"
#include "third_party/skia/include/gpu/graphite/ContextOptions.h"
#include "third_party/skia/include/gpu/graphite/GraphiteTypes.h"
#include "third_party/skia/include/gpu/graphite/Image.h"
#include "third_party/skia/include/gpu/graphite/ImageProvider.h"
#include "third_party/skia/include/gpu/graphite/Recorder.h"
#include "third_party/skia/include/gpu/graphite/Recording.h"
#include "third_party/skia/include/gpu/graphite/Surface.h"
#include "third_party/skia/include/gpu/graphite/dawn/DawnBackendContext.h"
#include "third_party/skia/include/gpu/graphite/dawn/DawnGraphiteTypes.h"

EM_JS_DEPS(manganese_gpu, "$WebGPU,emscripten_webgpu_get_device");
EM_JS(int, manganese_js_has_gpu, (), {
  return Module["preinitializedWebGPUDevice"] ? 1 : 0;
});
EM_JS(WGPUTexture, manganese_js_canvas_texture, (int width, int height), {
  const texture = Module["host"]["canvasTexture"](width, height);
  return texture ? WebGPU.importJsTexture(texture) : 0;
});
EM_JS(int, manganese_js_media_upload, (int player, WGPUTexture texture), {
  const host = Module["host"];
  return host["mediaUpload"](player, WebGPU.getJsObject(texture)) ? 1 : 0;
});
EM_JS(int, manganese_js_sent_upload, (WGPUTexture texture), {
  return Module["host"]["sentUpload"](WebGPU.getJsObject(texture)) ? 1 : 0;
});
// A frame was drawn. Only where the compositor has its own thread.
EM_JS(void, manganese_js_frame_drawn, (), {
  Module["host"]["frameDrawn"]?.();
});
extern "C" WGPUDevice emscripten_webgpu_get_device(void);
namespace skgpu::graphite {
void Flush(SkSurface* surface);  // Not in a header that is for others.
}

namespace manganese {

namespace {

namespace graphite = skgpu::graphite;

using Clock = std::chrono::steady_clock;
// A picture is drawn once into its tiles, and again only for new ones: it is kept
// for a scroll back.
constexpr Clock::duration kPicturesKept = std::chrono::seconds(20);
constexpr std::chrono::milliseconds kSkiaKeeps = std::chrono::seconds(5);

// Graphite draws only textures and asks for the rest to be turned into them.
class UploadedImages final : public graphite::ImageProvider {
 public:
  sk_sp<SkImage> findOrCreate(graphite::Recorder* recorder,
                              const SkImage* image,
                              SkImage::RequiredProperties properties) override {
    const uint64_t key =
        (uint64_t{image->uniqueID()} << 1) | (properties.fMipmapped ? 1 : 0);
    if (auto it = by_key_.find(key); it != by_key_.end()) {
      images_.splice(images_.begin(), images_, it->second);
      it->second->used = Clock::now();
      return it->second->image;
    }
    sk_sp<SkImage> texture =
        SkImages::TextureFromImage(recorder, image, properties);
    if (!texture) {
      return nullptr;
    }
    bytes_ += texture->textureSize();
    images_.push_front({key, texture, Clock::now()});
    by_key_[key] = images_.begin();
    while (bytes_ > GetGpuLimits().uploaded && images_.size() > 1) {
      DropOldest();
    }
    GetGpuMemory().uploaded = bytes_;
    return texture;
  }

  void DropUnused(Clock::duration age) {
    const Clock::time_point oldest = Clock::now() - age;
    while (!images_.empty() && images_.back().used < oldest) {
      DropOldest();
    }
    GetGpuMemory().uploaded = bytes_;
  }
  bool empty() const { return images_.empty(); }

 private:
  struct Entry {
    uint64_t key;
    sk_sp<SkImage> image;
    Clock::time_point used;
  };
  void DropOldest() {
    bytes_ -= images_.back().image->textureSize();
    by_key_.erase(images_.back().key);
    images_.pop_back();
  }

  std::list<Entry> images_;
  std::unordered_map<uint64_t, std::list<Entry>::iterator> by_key_;
  size_t bytes_ = 0;
};

struct Gpu {
  wgpu::Instance instance;
  wgpu::Device device;
  std::unique_ptr<graphite::Context> context;
  std::unique_ptr<graphite::Recorder> recorder;
  sk_sp<UploadedImages> uploaded;  // The recorder's.
  Clock::time_point trimmed;
  Clock::time_point changed;  // When that last gave something back.
  wgpu::Texture texture;
  sk_sp<SkSurface> surface;
};

// That of the thread that draws, whose objects no other can use.
thread_local constinit Gpu* g_gpu = nullptr;

class GraphiteVideoTexture final : public VideoTexture {
 public:
  GraphiteVideoTexture(wgpu::Texture texture, sk_sp<SkImage> image)
      : texture_(std::move(texture)), image_(std::move(image)) {}

  bool Upload(int player) override {
    return (player ? manganese_js_media_upload(player, texture_.Get())
                   : manganese_js_sent_upload(texture_.Get())) != 0;
  }
  sk_sp<SkImage> image() const override { return image_; }

 private:
  const wgpu::Texture texture_;
  const sk_sp<SkImage> image_;
};

}  // namespace

std::unique_ptr<VideoTexture> VideoTexture::Create(int width, int height) {
  if (!g_gpu || width <= 0 || height <= 0) {
    return nullptr;
  }
  wgpu::TextureDescriptor descriptor;
  descriptor.size = {static_cast<uint32_t>(width),
                     static_cast<uint32_t>(height), 1};
  descriptor.format = wgpu::TextureFormat::RGBA8Unorm;
  // The host's copy needs RenderAttachment as well as CopyDst.
  descriptor.usage = wgpu::TextureUsage::TextureBinding |
                     wgpu::TextureUsage::CopyDst |
                     wgpu::TextureUsage::CopySrc |
                     wgpu::TextureUsage::RenderAttachment;
  wgpu::Texture texture = g_gpu->device.CreateTexture(&descriptor);
  sk_sp<SkImage> image = SkImages::WrapTexture(
      g_gpu->recorder.get(), graphite::BackendTextures::MakeDawn(texture.Get()),
      kRGBA_8888_SkColorType, kOpaque_SkAlphaType, SkColorSpace::MakeSRGB());
  if (!image) {
    return nullptr;
  }
  return std::make_unique<GraphiteVideoTexture>(std::move(texture),
                                                std::move(image));
}

GpuLimits& GetGpuLimits() {
  static GpuLimits limits;
  return limits;
}

GpuMemory& GetGpuMemory() {
  static GpuMemory memory;
  return memory;
}

bool InitializeGpu() {
  if (!manganese_js_has_gpu()) {
    return false;
  }
  auto gpu = std::make_unique<Gpu>();
  gpu->instance = wgpu::CreateInstance(nullptr);
  gpu->device = wgpu::Device::Acquire(emscripten_webgpu_get_device());

  graphite::DawnBackendContext backend;
  backend.fInstance = gpu->instance;
  backend.fDevice = gpu->device;
  backend.fQueue = gpu->device.GetQueue();
  // No fTick: waiting for the GPU would mean returning to the event loop, so
  // the context is a non-yielding one and never waits.
  graphite::ContextOptions options;
  options.fGpuBudgetInBytes = GetGpuLimits().context;
  gpu->context = graphite::ContextFactory::MakeDawn(backend, options);
  if (!gpu->context) {
    return false;
  }
  graphite::RecorderOptions recorder_options;
  gpu->uploaded = sk_make_sp<UploadedImages>();
  recorder_options.fImageProvider = gpu->uploaded;
  recorder_options.fGpuBudgetInBytes = GetGpuLimits().recorder;
  recorder_options.fRequireOrderedRecordings = true;
  gpu->recorder = gpu->context->makeRecorder(recorder_options);
  if (!gpu->recorder) {
    return false;
  }
  g_gpu = gpu.release();
  return true;
}

SkCanvas* BeginGpuFrame(int width, int height) {
  if (!g_gpu) {
    return nullptr;
  }
  g_gpu->context->checkAsyncWorkCompletion();
  g_gpu->texture = wgpu::Texture::Acquire(manganese_js_canvas_texture(width, height));
  if (!g_gpu->texture) {
    return nullptr;
  }
  SkSurfaceProps props(0, kUnknown_SkPixelGeometry);
  g_gpu->surface = SkSurfaces::WrapBackendTexture(
      g_gpu->recorder.get(),
      graphite::BackendTextures::MakeDawn(g_gpu->texture.Get()),
      SkColorSpace::MakeSRGB(), &props);
  if (!g_gpu->surface) {
    g_gpu->texture = nullptr;
    return nullptr;
  }
  return g_gpu->surface->getCanvas();
}

namespace {

void CountSkia() {
  GetGpuMemory().skia = g_gpu->context->currentBudgetedBytes() +
                        g_gpu->recorder->currentBudgetedBytes();
}

}  // namespace

bool TrimGpuMemory() {
  if (!g_gpu) {
    return false;
  }
  g_gpu->trimmed = Clock::now();
  g_gpu->context->checkAsyncWorkCompletion();
  const size_t before = GetGpuMemory().skia + GetGpuMemory().uploaded;
  g_gpu->uploaded->DropUnused(kPicturesKept);
  g_gpu->recorder->performDeferredCleanup(kSkiaKeeps);
  g_gpu->context->performDeferredCleanup(kSkiaKeeps);
  CountSkia();
  // Skia in turn keeps what was dropped for some seconds.
  if (GetGpuMemory().skia + GetGpuMemory().uploaded != before) {
    g_gpu->changed = g_gpu->trimmed;
  }
  return !g_gpu->uploaded->empty() || g_gpu->trimmed - g_gpu->changed < 3 * kSkiaKeeps;
}

bool EndGpuFrame() {
  bool drawn = false;
  if (std::unique_ptr<graphite::Recording> recording =
          g_gpu->recorder->snap()) {
    graphite::InsertRecordingInfo info;
    info.fRecording = recording.get();
    drawn = g_gpu->context->insertRecording(info) ==
            graphite::InsertStatus::kSuccess;
    g_gpu->context->submit();
  }
  g_gpu->surface = nullptr;
  g_gpu->texture = nullptr;
  if (Clock::now() - g_gpu->trimmed > std::chrono::seconds(kTrimSeconds)) {
    TrimGpuMemory();
  }
  CountSkia();
  manganese_js_frame_drawn();
  return drawn;
}

sk_sp<SkSurface> MakeGpuSurface(int width, int height) {
  if (!g_gpu) {
    return nullptr;
  }
  const SkSurfaceProps props(0, kUnknown_SkPixelGeometry);
  return SkSurfaces::RenderTarget(
      g_gpu->recorder.get(),
      SkImageInfo::Make(width, height, kRGBA_8888_SkColorType,
                        kPremul_SkAlphaType, SkColorSpace::MakeSRGB()),
      skgpu::Mipmapped::kNo, &props);
}

void FinishGpuSurface(SkSurface* surface) {
  graphite::Flush(surface);
}

sk_sp<SkImage> ImageOfGpuSurface(const sk_sp<SkSurface>& surface) {
  return surface ? SkSurfaces::AsImage(surface) : nullptr;
}

}  // namespace manganese
