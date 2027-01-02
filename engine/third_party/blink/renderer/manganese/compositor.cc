// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/compositor.h"

#include <algorithm>
#include <map>
#include <set>
#include <memory>
#include <optional>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/synchronization/condition_variable.h"
#include "base/synchronization/lock.h"
#include "base/task/single_thread_task_runner.h"
#include "base/timer/timer.h"
#include "base/unguessable_token.h"
#include "cc/raster/raster_buffer.h"
#include "cc/raster/raster_buffer_provider.h"
#include "cc/raster/task_category.h"
#include "cc/raster/task_graph_runner.h"
#include "cc/raster/task_graph_work_queue.h"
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
#include "third_party/blink/renderer/manganese/compositor_input.h"
#include "third_party/blink/renderer/manganese/compositor_thread.h"
#include "third_party/blink/renderer/manganese/frame_renderer.h"
#include "third_party/blink/renderer/manganese/gpu_presenter.h"
#include "third_party/blink/renderer/manganese/stack.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/blink/renderer/manganese/workers.h"
#include "v8/include/manganese-timing.h"
#include "third_party/blink/renderer/platform/scheduler/public/non_main_thread.h"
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
  // `created` hears of each image before anyone else does.
  explicit ManganeseSharedImageInterface(manganese::ImageCreated created)
      : created_(std::move(created)) {}

  // Null for an image that nothing has been drawn into.
  sk_sp<SkSurface> SurfaceOf(const gpu::Mailbox& mailbox) {
    base::AutoLock hold(lock_);
    const auto found = surfaces_.find(mailbox);
    return found == surfaces_.end() ? nullptr : found->second;
  }
  void SetSurface(const gpu::Mailbox& mailbox, sk_sp<SkSurface> surface) {
    base::AutoLock hold(lock_);
    manganese::GetGpuMemory().tiles += BytesOf(surface.get());
    sk_sp<SkSurface>& held = surfaces_[mailbox];
    manganese::GetGpuMemory().tiles -= BytesOf(held.get());
    held = std::move(surface);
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
  void CreateSharedImagePool(
      const gpu::SharedImagePoolId&,
      mojo::PendingRemote<gpu::mojom::SharedImagePoolClientInterface>) override {}
  void DestroySharedImagePool(const gpu::SharedImagePoolId&) override {}
  void UpdateSharedImage(const gpu::SyncToken&,
                         std::unique_ptr<gfx::GpuFence>,
                         const gpu::Mailbox&) override {}
  void DestroySharedImage(const gpu::SyncToken&,
                          const gpu::Mailbox& mailbox) override {
    base::AutoLock hold(lock_);
    const auto found = surfaces_.find(mailbox);
    if (found != surfaces_.end()) {
      manganese::GetGpuMemory().tiles -= BytesOf(found->second.get());
      surfaces_.erase(found);
    }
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
  ~ManganeseSharedImageInterface() override {
    for (const auto& [_, surface] : surfaces_) {
      manganese::GetGpuMemory().tiles -= BytesOf(surface.get());
    }
  }

  static size_t BytesOf(const SkSurface* surface) {
    return surface ? size_t{4} * surface->width() * surface->height() : 0;
  }

  scoped_refptr<gpu::ClientSharedImage> Create(
      const gpu::SharedImageInfo& info) {
    const gpu::Mailbox mailbox = gpu::Mailbox::Generate();
    if (created_) {
      created_.Run(mailbox, info.size, info.format);
    }
    return base::MakeRefCounted<gpu::ClientSharedImage>(
        mailbox, info, gpu::SyncToken(), holder_, gfx::EMPTY_BUFFER);
  }

  const manganese::ImageCreated created_;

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
      // On the compositor's thread nothing else is painted, so that the report
      // can tell tiles from frames there.
      const Timed timed(CompositorThreadRunner() ? Work::kPaint : Work::kDraw);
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
      restore.restore();
      FinishGpuSurface(surface.get());
    }
    // Decoding does not, by which TaskRunner below tells the two apart.
    bool SupportsBackgroundThreadPriority() const override { return true; }

   private:
    const scoped_refptr<Images> images_;
    const scoped_refptr<gpu::ClientSharedImage> image_;
  };

  const scoped_refptr<Images> images_;
};

// Runs the tasks for tiles on the compositor's thread, where the GPU is used, but
// the decoding of pictures on one of its own if there is one: a large one takes
// as long as many frames.
class TaskRunner final : public cc::TaskGraphRunner {
 public:
  static TaskRunner& Get() {
    static base::NoDestructor<TaskRunner> tasks;
    return *tasks;
  }

  void SetPicturesThread(scoped_refptr<base::SingleThreadTaskRunner> runner) {
    base::AutoLock hold(lock_);
    pictures_runner_ = std::move(runner);
  }

  // cc::TaskGraphRunner:
  cc::NamespaceToken GenerateNamespaceToken() override {
    base::AutoLock hold(lock_);
    return queue_.GenerateNamespaceToken();
  }
  void ScheduleTasks(cc::NamespaceToken token, cc::TaskGraph* graph) override {
    base::AutoLock hold(lock_);
    tiles_runner_ = base::SingleThreadTaskRunner::GetCurrentDefault();
    queue_.ScheduleTasks(token, graph);
    PostRuns();
  }
  void ExternalDependencyCompletedForTask(cc::NamespaceToken token,
                                          scoped_refptr<cc::Task> task) override {
    base::AutoLock hold(lock_);
    queue_.ExternalDependencyCompletedForTask(token, std::move(task));
    PostRuns();
  }
  void WaitForTasksToFinishRunning(cc::NamespaceToken token) override {
    base::AutoLock hold(lock_);
    auto* tasks = queue_.GetNamespaceForToken(token);
    while (tasks &&
           !cc::TaskGraphWorkQueue::HasFinishedRunningTasksInNamespace(tasks)) {
      if (!RunOne(/*pictures=*/false)) {
        finished_.Wait();
      }
    }
  }
  void CollectCompletedTasks(cc::NamespaceToken token,
                             cc::Task::Vector* completed) override {
    base::AutoLock hold(lock_);
    queue_.CollectCompletedTasks(token, completed);
  }

  void RunTasksUntilIdleForTest() override {}

 private:
  // That of decoding: see TileManager::InsertNodesForRasterTask().
  static constexpr uint16_t kPictures =
      cc::TASK_CATEGORY_BACKGROUND_WITH_NORMAL_THREAD_PRIORITY;
  // After so long, frames get their turn.
  static constexpr base::TimeDelta kTurn = base::Milliseconds(4);

  bool IsReady(bool pictures) const EXCLUSIVE_LOCKS_REQUIRED(lock_) {
    if (pictures) {
      return pictures_runner_ && queue_.HasReadyToRunTasksForCategory(kPictures);
    }
    return NextForTiles().has_value();
  }
  std::optional<uint16_t> NextForTiles() const EXCLUSIVE_LOCKS_REQUIRED(lock_) {
    for (const auto& [category, namespaces] : queue_.ready_to_run_namespaces()) {
      if (!namespaces.empty() && (category != kPictures || !pictures_runner_)) {
        return category;
      }
    }
    return std::nullopt;
  }

  void PostRuns() EXCLUSIVE_LOCKS_REQUIRED(lock_) {
    if (!tiles_posted_ && IsReady(false)) {
      tiles_posted_ = true;
      tiles_runner_->PostTask(
          FROM_HERE, base::BindOnce(&TaskRunner::Run, base::Unretained(this),
                                    /*pictures=*/false));
    }
    if (!pictures_posted_ && IsReady(true)) {
      pictures_posted_ = true;
      pictures_runner_->PostTask(
          FROM_HERE, base::BindOnce(&TaskRunner::Run, base::Unretained(this),
                                    /*pictures=*/true));
    }
  }

  void Run(bool pictures) {
    const base::TimeTicks end = base::TimeTicks::Now() + kTurn;
    base::AutoLock hold(lock_);
    (pictures ? pictures_posted_ : tiles_posted_) = false;
    while (RunOne(pictures) && base::TimeTicks::Now() < end) {
    }
    PostRuns();
  }

  // Returns whether there was one.
  bool RunOne(bool pictures) EXCLUSIVE_LOCKS_REQUIRED(lock_) {
    if (!IsReady(pictures)) {
      return false;
    }
    cc::TaskGraphWorkQueue::PrioritizedTask task =
        queue_.GetNextTaskToRun(pictures ? kPictures : *NextForTiles());
    {
      base::AutoUnlock release(lock_);
      task.task->RunOnWorkerThread();
    }
    queue_.CompleteTask(std::move(task));
    PostRuns();  // What waited for this one may be the other thread's.
    finished_.Broadcast();
    return true;
  }

  base::Lock lock_;
  base::ConditionVariable finished_{&lock_};
  cc::TaskGraphWorkQueue queue_ GUARDED_BY(lock_);
  scoped_refptr<base::SingleThreadTaskRunner> tiles_runner_ GUARDED_BY(lock_);
  scoped_refptr<base::SingleThreadTaskRunner> pictures_runner_ GUARDED_BY(lock_);
  bool tiles_posted_ GUARDED_BY(lock_) = false;
  bool pictures_posted_ GUARDED_BY(lock_) = false;
};

// What is drawn for a surface, which the compositor knows only by its token. Any
// thread may ask.
struct Shown {
  int tab = 0;
  bool shown = false;
};
base::Lock& SurfacesLock() {
  static base::NoDestructor<base::Lock> lock;
  return *lock;
}
std::map<base::UnguessableToken, Shown>& Surfaces() {
  static base::NoDestructor<std::map<base::UnguessableToken, Shown>> surfaces;
  return *surfaces;
}

class FrameSink;

// Has frames begin, where the compositor has a thread of its own and so cannot
// wait for the host to ask. Used on that thread only.
class Clock final {
 public:
  static Clock& Get() {
    static Clock clock;
    return clock;
  }

  void Start() {
    if (std::exchange(running_, true)) {
      return;
    }
    const base::TimeTicks now = base::TimeTicks::Now();
    // In step with the frames before, unless those are long past.
    next_ = std::max(next_, now - Interval());
    Wait();
  }

 private:
  static base::TimeDelta Interval() {
    return viz::BeginFrameArgs::DefaultInterval();
  }
  void Wait() {
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE, base::BindOnce(&Clock::Tick, base::Unretained(this)),
        next_ - base::TimeTicks::Now());
  }
  void Tick();

  bool running_ = false;
  base::TimeTicks next_;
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

  // Returns whether one was wanted. `time` is when it was due.
  bool BeginFrame(base::TimeTicks time) {
    if (!needs_begin_frames_) {
      return false;
    }
    const base::TimeDelta interval = viz::BeginFrameArgs::DefaultInterval();
    // What the main thread has not finished by the deadline is left for the next.
    begin_frames_.OnBeginFrame(viz::BeginFrameArgs::Create(
        BEGINFRAME_FROM_HERE, begin_frames_.source_id(), ++sequence_, time,
        time + interval * 2 / 3, interval, viz::BeginFrameArgs::NORMAL));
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
    Shown shown{.tab = 0, .shown = true};
    {
      base::AutoLock hold(SurfacesLock());
      const auto found = Surfaces().find(surface_.embed_token());
      if (found != Surfaces().end()) {
        shown = found->second;
      }
    }
    // One that was begun before its tab was hidden would cover the tab in front.
    if (shown.shown) {
      if (shown.tab) {
        manganese_js_tab_shown(shown.tab);
      }
      const FrameRenderer::Result result = renderer_.Draw(frame);
      if (result == FrameRenderer::Result::kFailed) {
        // The compositor then asks for another of these, and draws all its tiles
        // again. Not from within its own call.
        base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
            FROM_HERE,
            base::BindOnce(&FrameSink::Lose, weak_factory_.GetWeakPtr()));
      }
      if (result != FrameRenderer::Result::kNoCanvas) {
        drawn_ = true;
        TrimGpuMemoryLater();
        if (CompositorThreadRunner()) {
          YieldToBrowser();  // Which shows it only then.
        }
      }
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
  void OnNeedsBeginFrames(bool needs) override {
    needs_begin_frames_ = needs;
    if (needs && CompositorThreadRunner()) {
      Clock::Get().Start();
    }
  }

 private:
  void Lose() { client_->DidLoseLayerTreeFrameSink(); }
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

// Returns whether any was wanted.
bool BeginFrames(base::TimeTicks time) {
  bool begun = false;
  // A copy: what runs may close a tab.
  const std::set<FrameSink*> sinks = FrameSink::All();
  for (FrameSink* sink : sinks) {
    if (FrameSink::All().contains(sink)) {
      begun |= sink->BeginFrame(time);
    }
  }
  return begun;
}

void Clock::Tick() {
  if (IsGpuBehind([] { Get().Tick(); })) {
    return;
  }
  const base::TimeTicks now = base::TimeTicks::Now();
  const base::TimeTicks due =
      now - next_ > Interval() ? now.SnappedToNextTick(next_, Interval()) -
                                     Interval()
                               : next_;
  next_ = due + Interval();
  // First, for this frame to have it.
  const bool scrolls = ScrollForFrame(due);
  if (BeginFrames(due) || scrolls) {
    Wait();
  } else {
    running_ = false;
  }
}

}  // namespace

void SetSurface(const viz::LocalSurfaceId& id, int tab, bool shown) {
  base::AutoLock hold(SurfacesLock());
  Surfaces()[id.embed_token()] = {.tab = tab, .shown = shown};
}

void ForgetSurface(const viz::LocalSurfaceId& id) {
  base::AutoLock hold(SurfacesLock());
  Surfaces().erase(id.embed_token());
}

void StartPicturesThread() {
  // Not just any that is idle: it may be promised to a page's worker.
  WithThread(base::BindOnce([] {
    static base::NoDestructor<std::unique_ptr<blink::NonMainThread>> thread(
        blink::NonMainThread::CreateThread(
            blink::ThreadCreationParams(
                blink::ThreadType::kUnspecifiedWorkerThread)
                .SetThreadNameForTest("Pictures")));
    TaskRunner::Get().SetPicturesThread((*thread)->GetTaskRunner());
  }));
}

void TrimGpuMemoryLater() {
  static thread_local base::OneShotTimer* const timer = new base::OneShotTimer;
  timer->Start(FROM_HERE, base::Seconds(kTrimSeconds), base::BindOnce([] {
                 if (TrimGpuMemory()) {
                   TrimGpuMemoryLater();
                 }
               }));
}

void WantFrames() {
  Clock::Get().Start();
}

void UseCompositor() {
  blink::ManganeseCompositorHooks& hooks = blink::GetManganeseCompositorHooks();
  hooks.make_frame_sink =
      base::BindRepeating([]() -> std::unique_ptr<cc::LayerTreeFrameSink> {
        return std::make_unique<FrameSink>(base::MakeRefCounted<Images>());
      });
  hooks.task_graph_runner = &TaskRunner::Get();
}

cc::LayerTreeSettings CompositorSettings(const gfx::Size& size, float scale) {
  cc::LayerTreeSettings settings = blink::GenerateLayerTreeSettings(
      /*has_compositor=*/!!CompositorThreadRunner(), /*is_for_embedded_frame=*/false,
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
      std::min<size_t>(std::max<size_t>(6 * screen, 64 * 1024 * 1024),
                       GetGpuLimits().tiles);
  return settings;
}

bool BeginCompositorFrame() {
  return BeginFrames(base::TimeTicks::Now());
}

bool TakeCompositorFrameDrawn() {
  bool drawn = false;
  for (FrameSink* sink : FrameSink::All()) {
    drawn |= sink->TakeDrawn();
  }
  return drawn;
}

scoped_refptr<gpu::SharedImageInterface> CreateSharedImages(
    ImageCreated created) {
  return base::MakeRefCounted<Images>(std::move(created));
}

}  // namespace manganese
