// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/sent_video.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>

#include <atomic>
#include <unordered_map>
#include <utility>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/no_destructor.h"
#include "base/synchronization/lock.h"
#include "base/task/single_thread_task_runner.h"
#include "cc/raster/playback_image_provider.h"
#include "third_party/blink/renderer/manganese/compositor_thread.h"
#include "third_party/blink/renderer/manganese/gpu_presenter.h"
#include "third_party/blink/renderer/manganese/video_layer.h"
#include "third_party/skia/include/core/SkColorSpace.h"
#include "third_party/skia/include/core/SkImage.h"
#include "third_party/skia/include/core/SkImageGenerator.h"

// The frame goes to the compositor's thread, which then calls
// manganese_video_frame().
EM_JS(int, manganese_js_media_send,
      (int player, unsigned video, int width, int height), {
  return Module["host"]["mediaSend"](player, video, width, height) ? 1 : 0;
});

namespace manganese {

namespace {

// A video whose frames another thread sends here. Found by the image that
// stands for it.
struct SentVideo {
  raw_ptr<const SkImage> image = nullptr;  // What stands for it.
  std::unique_ptr<VideoTexture> texture;
  base::RepeatingClosure missed;
  scoped_refptr<base::SingleThreadTaskRunner> missed_runner;
  int sent = 0;
  int came = 0;
  bool was_missed = false;
};
base::Lock& SentLock() {
  static base::NoDestructor<base::Lock> lock;
  return *lock;
}
std::unordered_map<uint32_t, SentVideo>& SentVideos() {
  static base::NoDestructor<std::unordered_map<uint32_t, SentVideo>> videos;
  return *videos;
}
std::atomic<int> g_coming = 0;

// The texture that `image` stands for, if it does.
bool FindSentVideo(const SkImage* image, sk_sp<SkImage>* texture) {
  base::AutoLock hold(SentLock());
  const auto found = SentVideos().find(image->uniqueID());
  if (found == SentVideos().end()) {
    return false;
  }
  SentVideo& video = found->second;
  video.was_missed |= video.came != video.sent;
  *texture = video.texture ? video.texture->image() : nullptr;
  return true;
}

class NoPixels final : public SkImageGenerator {
 public:
  explicit NoPixels(const SkImageInfo& info) : SkImageGenerator(info) {}
};

class SentVideoTexture final : public VideoTexture {
 public:
  SentVideoTexture(int width, int height, base::RepeatingClosure missed)
      : image_(SkImages::DeferredFromGenerator(std::make_unique<NoPixels>(
            SkImageInfo::Make(width, height, kRGBA_8888_SkColorType,
                              kOpaque_SkAlphaType, SkColorSpace::MakeSRGB())))) {
    base::AutoLock hold(SentLock());
    SentVideo& video = SentVideos()[image_->uniqueID()];
    video.image = image_.get();
    video.missed = std::move(missed);
    video.missed_runner = base::SingleThreadTaskRunner::GetCurrentDefault();
  }
  ~SentVideoTexture() override {
    std::unique_ptr<VideoTexture> texture;
    {
      base::AutoLock hold(SentLock());
      const auto found = SentVideos().find(image_->uniqueID());
      texture = std::move(found->second.texture);
      SentVideos().erase(found);
    }
    if (texture) {
      CompositorThreadRunner()->DeleteSoon(FROM_HERE, std::move(texture));
    }
  }

  bool Upload(int player) override {
    if (!manganese_js_media_send(player, image_->uniqueID(), image_->width(),
                                 image_->height())) {
      return false;
    }
    ++g_coming;
    base::AutoLock hold(SentLock());
    ++SentVideos()[image_->uniqueID()].sent;
    return true;
  }
  sk_sp<SkImage> image() const override { return image_; }

 private:
  const sk_sp<SkImage> image_;
};

}  // namespace

std::unique_ptr<VideoTexture> CreateVideoTextureOnCompositorThread(
    int width, int height, base::RepeatingClosure missed) {
  cc::g_manganese_find_texture = &FindSentVideo;
  return std::make_unique<SentVideoTexture>(width, height, std::move(missed));
}

sk_sp<SkImage> FindSentTexture(const SkImage* image) {
  base::AutoLock hold(SentLock());
  const auto found = SentVideos().find(image->uniqueID());
  return found == SentVideos().end() || !found->second.texture
             ? nullptr
             : found->second.texture->image();
}

bool AreVideoFramesComing() {
  return g_coming > 0;
}

// Called by the host on the compositor's thread, with a frame for `id`.
extern "C" EMSCRIPTEN_KEEPALIVE void manganese_video_frame(uint32_t id,
                                                           int width,
                                                           int height) {
  --g_coming;
  const SkImage* stands_for_it;
  {
    base::AutoLock hold(SentLock());
    const auto found = SentVideos().find(id);
    if (found == SentVideos().end()) {
      return;
    }
    SentVideo& video = found->second;
    if (!video.texture) {
      video.texture = VideoTexture::Create(width, height);
    }
    if (video.texture) {
      video.texture->Upload(0);
    }
    ++video.came;
    if (std::exchange(video.was_missed, false)) {
      video.missed_runner->PostTask(FROM_HERE, video.missed);
    }
    stands_for_it = video.image;
  }
  RedrawVideo(stands_for_it);
}

}  // namespace manganese
