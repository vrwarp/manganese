// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/compositor.h"

#include <algorithm>
#include <map>
#include <set>
#include <memory>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/synchronization/lock.h"
#include "base/task/single_thread_task_runner.h"
#include "cc/raster/raster_buffer.h"
#include "cc/raster/raster_buffer_provider.h"
#include "cc/raster/synchronous_task_graph_runner.h"
#include "cc/trees/layer_tree_frame_sink.h"
#include "cc/trees/layer_tree_frame_sink_client.h"
#include "cc/trees/layer_tree_settings.h"
#include "components/viz/common/frame_sinks/begin_frame_args.h"
#include "components/viz/common/frame_sinks/begin_frame_source.h"
#include "components/viz/common/frame_timing_details.h"
#include "components/viz/common/quads/compositor_frame.h"
#include "components/viz/common/resources/returned_resource.h"
#include "gpu/command_buffer/client/client_shared_image.h"
#include "gpu/command_buffer/client/shared_image_interface.h"
#include "gpu/command_buffer/common/shared_image_capabilities.h"
#include "third_party/blink/renderer/manganese/frame_renderer.h"
#include "third_party/blink/renderer/manganese/gpu_presenter.h"
#include "third_party/blink/renderer/manganese/stack.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "v8/include/manganese-timing.h"
#include "third_party/blink/renderer/platform/widget/compositing/layer_tree_settings.h"
#include "third_party/blink/renderer/platform/widget/manganese_compositor_hooks.h"
#include "third_party/skia/include/core/SkCanvas.h"
#include "third_party/skia/include/core/SkSurface.h"
#include "ui/gfx/gpu_fence.h"
#include "ui/gfx/presentation_feedback.h"

namespace gpu {

// Names Graphite surfaces as if they were a GPU process's images. Has the name
// that gpu::SharedImageInterface makes a friend.
class ManganeseSharedImageInterface final : public SharedImageInterface {
 public:
  ManganeseSharedImageInterface() = default;

  // Null for an image that nothing has been drawn into.
  sk_sp<SkSurface> SurfaceOf(const gpu::Mailbox& mailbox) {
    base::AutoLock hold(lock_);
    const auto found = surfaces_.find(mailbox);
    return found == surfaces_.end() ? nullptr : found->second;
  }
  void SetSurface(const gpu::Mailbox& mailbox, sk_sp<SkSurface> surface) {
    base::AutoLock hold(lock_);
    surfaces_[mailbox] = std::move(surface);
  }

  // gpu::SharedImageInterface:
  using gpu::SharedImageInterface::CreateSharedImage;
  scoped_refptr<gpu::ClientSharedImage> CreateSharedImage(
      const gpu::SharedImageInfo& info,
      gpu::SurfaceHandle,
      std::optional<gpu::SharedImagePoolId>) override {
    return Create(info);
  }
  scoped_refptr<gpu::ClientSharedImage> CreateSharedImage(
      const gpu::SharedImageInfo& info,
      base::span<const uint8_t> pixels) override {
    scoped_refptr<gpu::ClientSharedImage> image = Create(info);
    const SkImageInfo format =
        SkImageInfo::MakeN32Premul(info.size.width(), info.size.height());
    sk_sp<SkSurface> surface =
        manganese::MakeGpuSurface(format.width(), format.height());
    if (surface && pixels.size() >= format.computeMinByteSize()) {
      surface->getCanvas()->writePixels(format, pixels.data(),
                                        format.minRowBytes(), 0, 0);
      SetSurface(image->mailbox(), std::move(surface));
    }
    return image;
  }
  scoped_refptr<gpu::ClientSharedImage> CreateSharedImage(
      const gpu::SharedImageInfo&,
      gpu::SurfaceHandle,
      gfx::BufferUsage,
      gfx::GpuMemoryBufferHandle) override {
    return nullptr;
  }
  scoped_refptr<gpu::ClientSharedImage> CreateSharedImage(
      const gpu::SharedImageInfo&,
      gfx::GpuMemoryBufferHandle) override {
    return nullptr;
  }
  scoped_refptr<gpu::ClientSharedImage> CreateSharedImageForMLTensor(
      std::string,
      viz::SharedImageFormat,
      const gfx::Size&,
      gpu::SharedImageUsageSet) override {
    return nullptr;
  }
  scoped_refptr<gpu::ClientSharedImage> CreateSharedImageForSoftwareCompositor(
      const gpu::SharedImageInfo& info) override {
    return Create(info);
  }
  void UpdateSharedImage(const gpu::SyncToken&, const gpu::Mailbox&) override {}
  void UpdateSharedImage(const gpu::SyncToken&,
                         std::unique_ptr<gfx::GpuFence>,
                         const gpu::Mailbox&) override {}
  void DestroySharedImage(const gpu::SyncToken&,
                          const gpu::Mailbox& mailbox) override {
    base::AutoLock hold(lock_);
    surfaces_.erase(mailbox);
  }
  void DestroySharedImage(
      const gpu::SyncToken& token,
      scoped_refptr<gpu::ClientSharedImage> image) override {
    DestroySharedImage(token, image->mailbox());
  }
  scoped_refptr<gpu::ClientSharedImage> ImportSharedImage(
      gpu::ExportedSharedImage) override {
    return nullptr;
  }
  // Nothing here runs later than it is called, so there is nothing to wait for.
  gpu::SyncToken GenUnverifiedSyncToken() override { return {}; }
  gpu::SyncToken GenVerifiedSyncToken() override { return {}; }
  void VerifySyncToken(gpu::SyncToken&) override {}
  bool CanVerifySyncToken(const gpu::SyncToken&) override { return true; }
  void VerifyFlush() override {}
  void WaitSyncToken(const gpu::SyncToken&) override {}
  bool AddGpuChannelLostObserver(gpu::GpuChannelLostObserver*) override {
    return true;
  }
  void RemoveGpuChannelLostObserver(gpu::GpuChannelLostObserver*) override {}
  const gpu::SharedImageCapabilities& GetCapabilities() override {
    return capabilities_;
  }

 private:
  ~ManganeseSharedImageInterface() override = default;

  scoped_refptr<gpu::ClientSharedImage> Create(
      const gpu::SharedImageInfo& info) {
    return base::MakeRefCounted<gpu::ClientSharedImage>(
        gpu::Mailbox::Generate(), info, gpu::SyncToken(), holder_,
        gfx::EMPTY_BUFFER);
  }

  base::Lock lock_;
  std::map<gpu::Mailbox, sk_sp<SkSurface>> surfaces_;
  gpu::SharedImageCapabilities capabilities_;
};

}  // namespace gpu

namespace manganese {

namespace {

using Images = gpu::ManganeseSharedImageInterface;

// Draws tiles with Graphite. Its recorder belongs to one thread, the
// compositor's, so that is where TaskRunner below runs the tile tasks.
class Tiles final : public cc::RasterBufferProvider {
 public:
  explicit Tiles(scoped_refptr<Images> images) : images_(std::move(images)) {}

  std::unique_ptr<cc::RasterBuffer> AcquireBufferForRaster(
      const cc::ResourcePool::InUsePoolResource& resource,
      uint64_t,
      uint64_t) override {
    if (!resource.backing()) {
      resource.InstallSoftwareBacking(images_, "ManganeseTile");
    }
    return std::make_unique<Tile>(images_, resource.backing()->shared_image());
  }
  // Redraws whole tiles, which keeps mistakes from adding up, and costs little
  // at this size of them.
  bool CanPartialRasterIntoProvidedResource() const override { return false; }
  bool IsResourceReadyToDraw(
      const cc::ResourcePool::InUsePoolResource&) override {
    return true;  // The GPU does its work in order.
  }
  uint64_t SetReadyToDrawCallback(
      const std::vector<const cc::ResourcePool::InUsePoolResource*>&,
      base::OnceClosure,
      uint64_t) override {
    return 0;
  }
  void Shutdown() override {}

 protected:
  void Flush() override {}

 private:
  class Tile final : public cc::RasterBuffer {
   public:
    Tile(scoped_refptr<Images> images,
         scoped_refptr<gpu::ClientSharedImage> image)
        : images_(std::move(images)), image_(std::move(image)) {}

    void Playback(const cc::RasterSource* source,
                  const gfx::Rect& full_rect,
                  const gfx::Rect& /*dirty_rect*/,
                  uint64_t new_content_id,
                  const gfx::AxisTransform2d& transform,
                  const cc::RasterSource::PlaybackSettings& settings,
                  const GURL& url) override {
      MANGANESE_TIMED(kDraw);
      const gfx::Size size = image_->size();
      sk_sp<SkSurface> surface = images_->SurfaceOf(image_->mailbox());
      if (!surface) {
        surface = MakeGpuSurface(size.width(), size.height());
        if (!surface) {
          return;
        }
        images_->SetSurface(image_->mailbox(), surface);
      }
      SkCanvas* canvas = surface->getCanvas();
      SkAutoCanvasRestore restore(canvas, /*doSave=*/true);
      source->PlaybackToCanvas(canvas, size, full_rect, full_rect,
                               transform, settings);
    }
    bool SupportsBackgroundThreadPriority() const override { return false; }

   private:
    const scoped_refptr<Images> images_;
    const scoped_refptr<gpu::ClientSharedImage> image_;
  };

  const scoped_refptr<Images> images_;
};

// Runs tile tasks as tasks of the thread that schedules them.
class TaskRunner final : public cc::SynchronousTaskGraphRunner {
 public:
  void ScheduleTasks(cc::NamespaceToken token, cc::TaskGraph* graph) override {
    cc::SynchronousTaskGraphRunner::ScheduleTasks(token, graph);
    if (std::exchange(posted_, true)) {
      return;
    }
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&TaskRunner::Run, base::Unretained(this)));
  }

 private:
  void Run() {
    posted_ = false;
    RunUntilIdle();
  }

  bool posted_ = false;
};

class FrameSink final : public cc::LayerTreeFrameSink,
                        public viz::ExternalBeginFrameSourceClient {
 public:
  explicit FrameSink(scoped_refptr<Images> images)
      : cc::LayerTreeFrameSink(nullptr, nullptr, nullptr, images),
        images_(std::move(images)),
        renderer_(base::BindRepeating(
            [](scoped_refptr<Images> images, const gpu::Mailbox& mailbox) {
              return ImageOfGpuSurface(images->SurfaceOf(mailbox));
            },
            images_)) {}
  ~FrameSink() override {
    All().erase(this);
  }

  // One for each tab. Only the shown one asks for frames.
  static std::set<FrameSink*>& All() {
    static base::NoDestructor<std::set<FrameSink*>> sinks;
    return *sinks;
  }

  // Returns whether one was wanted.
  bool BeginFrame() {
    if (!needs_begin_frames_) {
      return false;
    }
    const base::TimeTicks now = base::TimeTicks::Now();
    const base::TimeDelta interval = viz::BeginFrameArgs::DefaultInterval();
    begin_frames_.OnBeginFrame(viz::BeginFrameArgs::Create(
        BEGINFRAME_FROM_HERE, begin_frames_.source_id(), ++sequence_, now,
        now + interval, interval, viz::BeginFrameArgs::NORMAL));
    return true;
  }
  bool TakeDrawn() { return std::exchange(drawn_, false); }

  // cc::LayerTreeFrameSink:
  bool BindToClient(cc::LayerTreeFrameSinkClient* client) override {
    if (!cc::LayerTreeFrameSink::BindToClient(client)) {
      return false;
    }
    All().insert(this);
    client->SetBeginFrameSource(&begin_frames_);
    return true;
  }
  void DetachFromClient() override {
    client_->SetBeginFrameSource(nullptr);
    weak_factory_.InvalidateWeakPtrs();
    cc::LayerTreeFrameSink::DetachFromClient();
  }
  std::unique_ptr<cc::RasterBufferProvider> CreateRasterBufferProvider()
      override {
    return std::make_unique<Tiles>(images_);
  }
  void SetLocalSurfaceId(const viz::LocalSurfaceId& id) override {
    surface_ = id;
  }
  void SubmitCompositorFrame(viz::CompositorFrame frame, bool) override {
    MANGANESE_TIMED(kDraw);
    const StayOnStack stay_on_stack;  // The canvas's texture is the task's.
    Tab* tab = Tab::OfSurface(surface_);
    // One that was begun before its tab was hidden would cover the tab in front.
    if (!tab || tab->shown()) {
      if (tab) {
        manganese_js_tab_shown(tab->id());
      }
      drawn_ |= renderer_.Draw(frame);
    }
    // What the next frame draws into a tile comes after this one's use of it.
    std::vector<viz::ReturnedResource> returned;
    for (const viz::TransferableResource& resource : frame.resource_list) {
      returned.push_back(resource.ToReturnedResource());
    }
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&FrameSink::Finish,
                                  weak_factory_.GetWeakPtr(),
                                  frame.metadata.frame_token,
                                  std::move(returned)));
  }
  void DidNotProduceFrame(const viz::BeginFrameAck&,
                          cc::FrameSkippedReason) override {}
  void NotifyNewLocalSurfaceIdExpectedWhilePaused() override {}

  // viz::ExternalBeginFrameSourceClient:
  void OnNeedsBeginFrames(bool needs) override { needs_begin_frames_ = needs; }

 private:
  void Finish(uint32_t token, std::vector<viz::ReturnedResource> returned) {
    client_->ReclaimResources(std::move(returned));
    client_->DidReceiveCompositorFrameAck();
    viz::FrameTimingDetails details;
    details.presentation_feedback = gfx::PresentationFeedback(
        base::TimeTicks::Now(), viz::BeginFrameArgs::DefaultInterval(), 0);
    client_->DidPresentCompositorFrame(token, details);
  }

  const scoped_refptr<Images> images_;
  FrameRenderer renderer_;
  viz::ExternalBeginFrameSource begin_frames_{this};
  uint64_t sequence_ = viz::BeginFrameArgs::kStartingFrameNumber;
  bool needs_begin_frames_ = false;
  viz::LocalSurfaceId surface_;
  bool drawn_ = false;
  base::WeakPtrFactory<FrameSink> weak_factory_{this};
};

}  // namespace

void UseCompositor() {
  blink::ManganeseCompositorHooks& hooks = blink::GetManganeseCompositorHooks();
  hooks.make_frame_sink =
      base::BindRepeating([]() -> std::unique_ptr<cc::LayerTreeFrameSink> {
        return std::make_unique<FrameSink>(base::MakeRefCounted<Images>());
      });
  static base::NoDestructor<TaskRunner> tasks;
  hooks.task_graph_runner = tasks.get();
}

cc::LayerTreeSettings CompositorSettings(const gfx::Size& size, float scale) {
  cc::LayerTreeSettings settings = blink::GenerateLayerTreeSettings(
      /*has_compositor=*/false, /*is_for_embedded_frame=*/false,
      /*is_for_scalable_page=*/false, size, scale);
  // Off in Blink, which has one thread only in web tests, and those ask for
  // each frame.
  settings.single_thread_proxy_scheduler = true;
  // Few large tiles: each costs Graphite a render pass.
  settings.default_tile_size = gfx::Size(1024, 512);
  settings.max_untiled_layer_size = gfx::Size(1024, 1024);
  // Blink's own limit counts `scale` twice for a size in pixels, and is meant
  // for computers: gigabytes, on an iPad that ends a page for less.
  const size_t screen = size.Area64() * 4;
  settings.memory_policy.bytes_limit_when_visible =
      std::clamp<size_t>(6 * screen, 64 * 1024 * 1024, 256 * 1024 * 1024);
  return settings;
}

bool BeginCompositorFrame() {
  bool begun = false;
  // A copy: what runs may close a tab.
  const std::set<FrameSink*> sinks = FrameSink::All();
  for (FrameSink* sink : sinks) {
    if (FrameSink::All().contains(sink)) {
      begun |= sink->BeginFrame();
    }
  }
  return begun;
}

bool TakeCompositorFrameDrawn() {
  bool drawn = false;
  for (FrameSink* sink : FrameSink::All()) {
    drawn |= sink->TakeDrawn();
  }
  return drawn;
}

}  // namespace manganese
