// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// <video> and <audio>, decoded and played by the host's browser. The engine
// holds no codecs: each player here drives one media element of the host page
// (shell/media.js), which gets its bytes by asking for ranges of the resource,
// and answers with its state and, for video, its frames. Blink's
// HTMLMediaElement does everything a page can see.

#include "third_party/blink/renderer/manganese/media_player.h"

#include <emscripten/emscripten.h>
#include <stdint.h>

#include <algorithm>
#include <cmath>
#include <limits>
#include <map>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "cc/paint/paint_canvas.h"
#include "cc/paint/paint_flags.h"
#include "cc/paint/paint_image.h"
#include "cc/layers/layer.h"
#include "cc/paint/paint_image_builder.h"
#include "media/base/media_track.h"
#include "media/base/video_frame.h"
#include "media/renderers/paint_canvas_video_renderer.h"
#include "services/network/public/mojom/fetch_api.mojom-blink.h"
#include "third_party/blink/public/mojom/fetch/fetch_api_request.mojom-blink.h"
#include "third_party/blink/public/platform/task_type.h"
#include "third_party/blink/public/platform/web_media_player.h"
#include "third_party/blink/public/platform/web_media_player_source.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/platform/web_time_range.h"
#include "third_party/blink/public/platform/web_url.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/loader/threadable_loader.h"
#include "third_party/blink/renderer/core/loader/threadable_loader_client.h"
#include "third_party/blink/renderer/manganese/compositor_thread.h"
#include "third_party/blink/renderer/manganese/gpu_presenter.h"
#include "third_party/blink/renderer/manganese/sent_video.h"
#include "third_party/blink/renderer/manganese/video_layer.h"
#include "third_party/blink/renderer/manganese/host_media_source.h"
#include "third_party/blink/renderer/platform/heap/garbage_collected.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/blink/renderer/platform/loader/fetch/resource_error.h"
#include "third_party/blink/renderer/platform/loader/fetch/resource_loader_options.h"
#include "third_party/blink/renderer/platform/loader/fetch/resource_request.h"
#include "third_party/blink/renderer/platform/loader/fetch/resource_response.h"
#include "third_party/blink/renderer/platform/media/media_player_client.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkImage.h"

// The host's half (shell/media-worker.js).
EM_JS(void, manganese_js_media_create, (int id, int video), {
  Module["host"]["mediaCreate"](id, !!video);
});
EM_JS(void,
      manganese_js_media_command,
      (int id, const char* name, double value),
      { Module["host"]["mediaCommand"](id, UTF8ToString(name), value); });
// Where playback is now, going by the host's last report and the clock.
EM_JS(double, manganese_js_media_time, (int id), {
  return Module["host"]["mediaTime"](id);
});
// Writes up to `max` pairs of the buffered (0) or seekable (1) ranges.
EM_JS(int,
      manganese_js_media_ranges,
      (int id, int which, double* out, int max),
      {
        const ranges = Module["host"]["mediaRanges"](id, which);
        const count = Math.min(max, ranges.length >> 1);
        for (let i = 0; i < count * 2; ++i) {
          HEAPF64[(out >>> 3) + i] = ranges[i];
        }
        return count;
      });
EM_JS(void,
      manganese_js_media_data,
      (int id,
       int request,
       int status,
       double total,
       const char* type,
       const uint8_t* data,
       int length),
      {
        Module["host"]["mediaData"](id, request, status, total,
                                    UTF8ToString(type),
                                    HEAPU8.slice(data, data + length));
      });
// The pixels of the newest frame, as RGBA.
EM_JS(int,
      manganese_js_media_pixels,
      (int id, uint8_t* out, int width, int height),
      {
        const pixels = Module["host"]["mediaPixels"](id, width, height);
        if (pixels) HEAPU8.set(pixels, out >>> 0);
        return pixels ? 1 : 0;
      });
// The newest frame has been used, so another may come.
EM_JS(void, manganese_js_media_taken, (int id), {
  Module["host"]["mediaTaken"](id);
});
EM_JS(int,
      manganese_js_can_play,
      (const char* type, const char* codecs),
      {
        const host = Module["host"];
        if (host) {
          return host["canPlayType"](UTF8ToString(type), UTF8ToString(codecs));
        }
        // A web worker's thread, whose browser can answer part of it there.
        const source = self["MediaSource"] ?? self["ManagedMediaSource"];
        return source?.["isTypeSupported"](
            `${UTF8ToString(type)}; codecs="${UTF8ToString(codecs)}"`) ? 2 : 0;
      });

// For HTMLMediaElement::canPlayType() and MediaCapabilities, which are in
// Blink: what the host's browser says, as media::SupportsType.
extern "C" int manganese_can_play_type(const char* type, const char* codecs) {
  return manganese_js_can_play(type, codecs);
}

namespace manganese {

namespace {

class HostMediaPlayer;

bool g_painting_for_gpu = false;
bool g_video_layers = false;

std::map<int, HostMediaPlayer*>& Players() {
  static base::NoDestructor<std::map<int, HostMediaPlayer*>> players;
  return *players;
}

HostMediaPlayer* Find(int id) {
  auto it = Players().find(id);
  return it == Players().end() ? nullptr : it->second;
}

// One range of the resource, or all of it, fetched as the element would: with
// its CORS mode and credentials, its referrer and its policies.
class RangeLoader final : public blink::GarbageCollected<RangeLoader>,
                          public blink::ThreadableLoaderClient {
 public:
  struct Result {
    int status = 0;  // 0: no usable answer.
    double total = -1;
    bool opaque = false;
    std::string type;
    std::vector<uint8_t> body;
  };
  using Callback = base::OnceCallback<void(Result)>;

  explicit RangeLoader(Callback callback) : callback_(std::move(callback)) {}

  void Start(blink::ExecutionContext& context, blink::ResourceRequest request) {
    blink::ResourceLoaderOptions options(context.GetCurrentWorld());
    options.data_buffering_policy = blink::kDoNotBufferData;
    loader_ = blink::MakeGarbageCollected<blink::ThreadableLoader>(context, this,
                                                                   options);
    loader_->Start(std::move(request));
  }

  void Cancel() {
    callback_.Reset();
    if (loader_) {
      loader_->Cancel();
    }
  }

  // blink::ThreadableLoaderClient:
  void DidReceiveResponse(uint64_t,
                          const blink::ResourceResponse& response) override {
    result_.status = response.HttpStatusCode();
    result_.opaque =
        response.GetType() == network::mojom::FetchResponseType::kOpaque ||
        response.GetType() ==
            network::mojom::FetchResponseType::kOpaqueRedirect;
    // blob: URLs answer ranges too, but give no status.
    result_.type = response.MimeType().Utf8();
    const std::string range =
        response.HttpHeaderField(blink::AtomicString("content-range")).Utf8();
    const size_t slash = range.rfind('/');
    uint64_t total;
    if (slash != std::string::npos &&
        base::StringToUint64(range.substr(slash + 1), &total)) {
      result_.total = static_cast<double>(total);
    }
  }
  void DidReceiveData(base::span<const char> data) override {
    const auto bytes = base::as_bytes(data);
    // Ranges are small. This is for what has to be held whole: a server that
    // ignores them, or a host without a service worker.
    if (bytes.size() > kLargestWhole - result_.body.size()) {
      loader_->Cancel();  // Reports a failure.
      return;
    }
    result_.body.insert(result_.body.end(), bytes.begin(), bytes.end());
  }
  void DidFinishLoading(uint64_t) override {
    if (result_.status >= 400) {
      result_.status = 0;
      result_.body.clear();
    } else if (result_.status == 0) {
      result_.status = 200;  // data: URLs.
    }
    Finish();
  }
  void DidFail(uint64_t, const blink::ResourceError&) override {
    result_ = Result();
    Finish();
  }
  void DidFailRedirectCheck(uint64_t) override {
    result_ = Result();
    Finish();
  }

  void Trace(blink::Visitor* visitor) const override {
    visitor->Trace(loader_);
    blink::ThreadableLoaderClient::Trace(visitor);
  }

 private:
  static constexpr size_t kLargestWhole = 256'000'000;

  void Finish() {
    // Not from within the loader's own callbacks.
    if (callback_) {
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE,
          base::BindOnce(std::move(callback_), std::move(result_)));
    }
  }

  blink::Member<blink::ThreadableLoader> loader_;
  Callback callback_;
  Result result_;
};

class HostMediaPlayer final : public blink::WebMediaPlayer,
                              public MediaSourceOwner {
 public:
  HostMediaPlayer(blink::LocalDOMWindow* window,
                  blink::MediaPlayerClient* client)
      : id_(NextId()), window_(window), client_(client) {
    Players()[id_] = this;
    manganese_js_media_create(id_, !client->IsAudioElement());
  }

  ~HostMediaPlayer() override { Close(); }

  bool Sounds(const blink::LocalFrame& frame) const {
    return client_ && window_ && window_->GetFrame() == &frame && !paused_ &&
           has_audio_ && volume_ > 0;
  }

  // The host's reports. Each call into `client_` may end this player.
  void OnState(int ready,
               int network,
               double duration,
               int width,
               int height,
               bool has_audio,
               bool ended,
               bool seeking,
               int error,
               const char* message) {
    if (!client_ || failed_) {
      return;
    }
    base::WeakPtr<HostMediaPlayer> self = weak_factory_.GetWeakPtr();
    if (error) {
      Fail(error == 2   ? kNetworkStateNetworkError
           : error == 3 ? kNetworkStateDecodeError
                        : kNetworkStateFormatError,
           message);
      return;
    }
    has_audio_ = has_audio;
    // A MediaSource's own duration comes with what it has done.
    if (media_source_) {
      duration = duration_;
    }
    const bool had_metadata = ready_state_ >= kReadyStateHaveMetadata;
    if (ready >= kReadyStateHaveMetadata) {
      const bool duration_changed =
          had_metadata && duration != duration_ &&
          !(std::isnan(duration) && std::isnan(duration_));
      duration_ = duration;
      if (duration_changed) {
        client_->DurationChanged();
        if (!self) {
          return;
        }
      }
      const gfx::Size size(width, height);
      if (size != natural_size_) {
        natural_size_ = size;
        if (had_metadata) {
          client_->SizeChanged();
          if (!self) {
            return;
          }
        }
      }
    }
    if (network != network_state_) {
      network_state_ = static_cast<NetworkState>(network);
      client_->NetworkStateChanged();
      if (!self) {
        return;
      }
    }
    bool seeked = false;
    if (seeking_) {
      if (seeking || ready < kReadyStateHaveMetadata) {
        return;
      }
      seeking_ = false;
      seeked = true;
    }
    if (static_cast<ReadyState>(ready) != ready_state_) {
      ready_state_ = static_cast<ReadyState>(ready);
      client_->ReadyStateChanged();
      if (!self) {
        return;
      }
    }
    const bool just_ended = ended && !ended_;
    ended_ = ended;
    if (seeked || just_ended) {
      client_->TimeChanged();
    }
  }

  void OnFrame(int width, int height, double media_time, int presented) {
    if (!client_ || width <= 0 || height <= 0) {
      return;
    }
    frame_size_ = gfx::Size(width, height);
    ++frames_;
    media_time_ = media_time;
    presented_ = static_cast<uint32_t>(presented);
    base::WeakPtr<HostMediaPlayer> self = weak_factory_.GetWeakPtr();
    if (!g_video_layers) {
      client_->Repaint();
    } else if (ShowInLayer()) {
      client_->Repaint();  // Its place in the page is new, or its shape.
    }
    if (self && frame_wanted_) {
      frame_wanted_ = false;
      // A page that only listens for frames still uses them.
      manganese_js_media_taken(id_);
      client_->OnRequestVideoFrameCallback();
    }
  }

  // The host's MediaSource is open, so the page's can be.
  void OnSourceOpen() {
    if (client_ && pending_source_) {
      client_->MediaSourceOpened(std::move(pending_source_));
    }
  }

  // Runs `task` after whatever the host's answers have already queued, in the
  // order they came.
  void PostAfterAnswers(base::OnceClosure task) override {
    if (window_) {
      window_->GetTaskRunner(blink::TaskType::kMediaElementEvent)
          ->PostTask(FROM_HERE, std::move(task));
    }
  }
  bool HasMediaSource() const { return media_source_; }
  // For a MediaSource's element: after the task posted here, or sooner if an
  // append ends first.
  void QueueState(base::OnceClosure report) {
    pending_states_.push_back(std::move(report));
    PostAfterAnswers(base::BindOnce(&HostMediaPlayer::ApplyPendingState,
                                    weak_factory_.GetWeakPtr()));
  }
  base::WeakPtr<HostMediaPlayer> Weak() { return weak_factory_.GetWeakPtr(); }

  // MediaSourceOwner:
  void ApplyPendingState() override {
    std::vector<base::OnceClosure> reports;
    reports.swap(pending_states_);
    base::WeakPtr<HostMediaPlayer> self = weak_factory_.GetWeakPtr();
    for (auto& report : reports) {
      if (self) {
        std::move(report).Run();
      }
    }
  }
  bool HasMetadata() const override {
    return ready_state_ >= kReadyStateHaveMetadata;
  }
  void SetSourceDuration(double duration, bool notify) override {
    duration_ = duration;
    // Before there is metadata, reaching it announces the duration.
    if (notify && HasMetadata()) {
      // Its event follows those of the append that brought it.
      PostAfterAnswers(base::BindOnce(&HostMediaPlayer::NotifyDuration,
                                      weak_factory_.GetWeakPtr()));
    }
  }
  void NotifyDuration() {
    if (client_) {
      client_->DurationChanged();
    }
  }
  void OnSourceError(bool network) override {
    Fail(network ? kNetworkStateNetworkError : kNetworkStateDecodeError,
         "The MediaSource ended with an error");
  }

  // The host element stopped without being told to, as when a call comes in,
  // or refused to start.
  void OnHostPaused() {
    if (client_ && !paused_) {
      client_->PausePlayback(PauseReason::kPauseRequestedByUser);
    }
  }

  void Read(int request, double offset, double length) {
    if (!client_ || !window_ || !window_->GetFrame() || !url_.IsValid()) {
      OnRange(request, RangeLoader::Result());
      return;
    }
    blink::ResourceRequest resource(url_);
    const bool audio = client_->IsAudioElement();
    resource.SetRequestContext(
        audio ? blink::mojom::blink::RequestContextType::AUDIO
              : blink::mojom::blink::RequestContextType::VIDEO);
    resource.SetRequestDestination(
        audio ? network::mojom::RequestDestination::kAudio
              : network::mojom::RequestDestination::kVideo);
    resource.SetMode(cors_mode_ == kCorsModeUnspecified
                         ? network::mojom::RequestMode::kNoCors
                         : network::mojom::RequestMode::kCors);
    resource.SetCredentialsMode(
        cors_mode_ == kCorsModeAnonymous
            ? network::mojom::CredentialsMode::kSameOrigin
            : network::mojom::CredentialsMode::kInclude);
    if (length >= 0) {
      const uint64_t first = static_cast<uint64_t>(offset);
      const uint64_t last = first + static_cast<uint64_t>(length) - 1;
      resource.SetHttpHeaderField(
          blink::AtomicString("Range"),
          blink::AtomicString(
              blink::String::FromUtf8("bytes=" + base::NumberToString(first) +
                                      "-" + base::NumberToString(last))));
    }
    auto* loader = blink::MakeGarbageCollected<RangeLoader>(
        base::BindOnce(&HostMediaPlayer::OnRange, weak_factory_.GetWeakPtr(),
                       request));
    loaders_[request] = loader;
    loader->Start(*window_, std::move(resource));
  }

  // blink::WebMediaPlayer:
  void Shutdown() override { Close(); }

  LoadTiming Load(LoadType type,
                  const blink::WebMediaPlayerSource& source,
                  CorsMode cors_mode,
                  bool) override {
    base::WeakPtr<HostMediaPlayer> self = weak_factory_.GetWeakPtr();
    if (type == kLoadTypeMediaSource) {
      media_source_ = true;
      pending_source_ =
          CreateHostMediaSource(id_, source_weak_factory_.GetWeakPtr());
      network_state_ = kNetworkStateLoading;
      client_->NetworkStateChanged();
      if (self) {
        Command("source");
      }
      return LoadTiming::kImmediate;
    }
    if (type != kLoadTypeURL || !source.IsURL()) {
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE,
          base::BindOnce(&HostMediaPlayer::Fail, weak_factory_.GetWeakPtr(),
                         kNetworkStateFormatError,
                         std::string("Unsupported source")));
      return LoadTiming::kImmediate;
    }
    url_ = blink::KURL(source.GetAsURL());
    cors_mode_ = cors_mode;
    network_state_ = kNetworkStateLoading;
    client_->NetworkStateChanged();
    if (self) {
      SendPreload();
      Command("load");
    }
    return LoadTiming::kImmediate;
  }

  void Play() override {
    paused_ = false;
    ended_ = false;
    Command("play");
  }
  void Pause(PauseReason) override {
    paused_ = true;
    Command("pause");
  }
  void Seek(double seconds) override {
    seeking_ = true;
    seek_target_ = seconds;
    ended_ = false;
    Command("seek", seconds);
    if (ready_state_ > kReadyStateHaveMetadata) {
      ready_state_ = kReadyStateHaveMetadata;
      client_->ReadyStateChanged();
    }
  }
  void SetRate(double rate) override { Command("rate", rate); }
  void SetVolume(double volume) override {
    volume_ = volume;
    Command("volume", volume_ * multiplier_);
  }
  void SetVolumeMultiplier(double multiplier) override {
    multiplier_ = multiplier;
    Command("volume", volume_ * multiplier_);
  }
  void SetPreload(Preload preload) override {
    preload_ = preload;
    SendPreload();
  }
  void SetPreservesPitch(bool preserves) override {
    Command("pitch", preserves);
  }
  void SetLatencyHint(double) override {}
  void SetWasPlayedWithUserActivationAndHighMediaEngagement(bool) override {}
  void SetShouldPauseWhenFrameIsHidden(bool) override {}
  void OnRequestPictureInPicture() override {}
  void RecordAutoPictureInPictureInfo(
      const media::PictureInPictureEventsInfo::AutoPipInfo&) override {}
  void OnFrozen() override {}
  void SuspendForFrameClosed() override {}
  // See CheckIfAudioSinkExistsAndIsAuthorized() in frame_client.cc.
  bool SetSinkId(const blink::WebString& sink_id,
                 blink::WebSetSinkIdCompleteCallback callback) override {
    const std::string id = sink_id.Utf8();
    const bool known = id.empty() || id == "default";
    std::move(callback).Run(
        known ? std::nullopt
              : std::make_optional(blink::WebSetSinkIdError::kNotFound));
    return known;
  }

  blink::WebTimeRanges Buffered() const override { return Ranges(0); }
  blink::WebTimeRanges Seekable() const override { return Ranges(1); }
  bool HasVideo() const override { return !natural_size_.IsEmpty(); }
  bool HasAudio() const override { return has_audio_; }
  bool IsVideoBeingCaptured() const override { return false; }
  gfx::Size NaturalSize() const override { return natural_size_; }
  gfx::Size VisibleSize() const override { return natural_size_; }
  bool Paused() const override { return paused_; }
  bool Seeking() const override { return seeking_; }
  double Duration() const override { return duration_; }
  double CurrentTime() const override {
    if (seeking_) {
      return seek_target_;
    }
    if (ended_) {
      return duration_;
    }
    const double time = manganese_js_media_time(id_);
    return std::isfinite(duration_) ? std::min(time, duration_) : time;
  }
  bool IsEnded() const override { return ended_; }
  NetworkState GetNetworkState() const override { return network_state_; }
  ReadyState GetReadyState() const override { return ready_state_; }
  blink::WebString GetErrorMessage() const override {
    return blink::WebString::FromUtf8(error_);
  }
  bool DidLoadingProgress() override {
    const blink::WebTimeRanges ranges = Buffered();
    double total = 0;
    for (const auto& range : ranges) {
      total += range.end - range.start;
    }
    const bool progressed = total != buffered_total_;
    buffered_total_ = total;
    return progressed;
  }
  bool WouldTaintOrigin() const override { return tainted_; }
  double MediaTimeForTimeValue(double time) const override { return time; }
  unsigned DecodedFrameCount() const override { return frames_; }
  unsigned DroppedFrameCount() const override {
    return presented_ > frames_ ? presented_ - frames_ : 0;
  }
  uint64_t AudioDecodedByteCount() const override { return 0; }
  uint64_t VideoDecodedByteCount() const override { return 0; }
  bool HasAvailableVideoFrame() const override {
    return !frame_size_.IsEmpty();
  }
  bool HasReadableVideoFrame() const override {
    return HasAvailableVideoFrame();
  }

  void Paint(cc::PaintCanvas* canvas,
             const gfx::Rect& rect,
             const cc::PaintFlags& flags,
             bool) override {
    if (frame_size_.IsEmpty()) {
      return;
    }
    // The page has a layer for it where there are any: then this is for a canvas,
    // or for what else draws on the CPU.
    const cc::PaintImage& image = g_painting_for_gpu && !g_video_layers
                                      ? TextureImage()
                                      : BitmapImage();
    if (!image) {
      return;
    }
    canvas->drawImageRect(
        image, SkRect::MakeIWH(image.width(), image.height()),
        SkRect::MakeXYWH(rect.x(), rect.y(), rect.width(), rect.height()),
        SkSamplingOptions(SkFilterMode::kLinear), &flags,
        SkCanvas::kStrict_SrcRectConstraint);
  }

  // For canvas drawImage() and createImageBitmap(), which read the pixels.
  scoped_refptr<media::VideoFrame> GetCurrentFrameThenUpdate() override {
    if (frame_size_.IsEmpty()) {
      return nullptr;
    }
    scoped_refptr<media::VideoFrame> frame = media::VideoFrame::CreateFrame(
        media::PIXEL_FORMAT_ABGR, frame_size_, gfx::Rect(frame_size_),
        frame_size_, base::Seconds(media_time_));
    // Rows of exactly the width, as the host writes them.
    if (!frame ||
        frame->stride(media::VideoFrame::Plane::kARGB) !=
            static_cast<size_t>(frame_size_.width()) * 4) {
      std::vector<uint8_t> pixels(frame_size_.Area64() * 4);
      if (!frame || !ReadPixels(pixels.data())) {
        return nullptr;
      }
      auto plane = frame->GetWritableVisiblePlaneData(
          media::VideoFrame::Plane::kARGB);
      const size_t row = static_cast<size_t>(frame_size_.width()) * 4;
      const size_t stride = frame->stride(media::VideoFrame::Plane::kARGB);
      for (int y = 0; y < frame_size_.height(); ++y) {
        plane.subspan(y * stride, row)
            .copy_from(base::span(pixels).subspan(y * row, row));
      }
      return frame;
    }
    auto plane =
        frame->GetWritableVisiblePlaneData(media::VideoFrame::Plane::kARGB);
    return ReadPixels(plane.data()) ? frame : nullptr;
  }
  std::optional<media::VideoFrame::ID> CurrentFrameId() const override {
    return std::nullopt;
  }
  media::PaintCanvasVideoRenderer* GetPaintCanvasVideoRenderer() override {
    return &renderer_;
  }

  void RequestVideoFrameCallback() override { frame_wanted_ = true; }
  std::unique_ptr<VideoFramePresentationMetadata>
  GetVideoFramePresentationMetadata() override {
    auto metadata = std::make_unique<VideoFramePresentationMetadata>();
    metadata->presented_frames = std::max(presented_, frames_);
    metadata->presentation_time = base::TimeTicks::Now();
    metadata->expected_display_time = metadata->presentation_time;
    metadata->width = frame_size_.width();
    metadata->height = frame_size_.height();
    metadata->media_time = base::Seconds(media_time_);
    return metadata;
  }
  int GetPlayerId() override { return id_; }
  base::WeakPtr<blink::WebMediaPlayer> AsWeakPtr() override {
    return weak_factory_.GetWeakPtr();
  }

 private:
  static int NextId() {
    static int next = 0;
    return ++next;
  }

  // As in Chromium, a blob: is loaded whatever the page says, so that a dead
  // one fails.
  void SendPreload() const {
    Command("preload", preload_ == kPreloadNone && url_.ProtocolIs("blob")
                           ? kPreloadMetaData
                           : preload_);
  }

  void Command(const char* name, double value = 0) const {
    manganese_js_media_command(id_, name, value);
  }

  void Fail(NetworkState state, const std::string& message) {
    if (!client_ || failed_) {
      return;
    }
    failed_ = true;
    // As in a browser, what has no metadata yet was never playable.
    network_state_ = ready_state_ == kReadyStateHaveNothing
                         ? kNetworkStateFormatError
                         : state;
    error_ = message;
    client_->NetworkStateChanged();
  }

  void OnRange(int request, RangeLoader::Result result) {
    loaders_.erase(request);
    tainted_ |= result.opaque;
    manganese_js_media_data(id_, request, result.status, result.total,
                            result.type.c_str(), result.body.data(),
                            static_cast<int>(result.body.size()));
    if (!result.status && client_) {
      Fail(kNetworkStateNetworkError, "The media resource could not be read");
    }
  }

  blink::WebTimeRanges Ranges(int which) const {
    double values[32];
    const int count = manganese_js_media_ranges(id_, which, values, 16);
    blink::WebTimeRanges ranges;
    for (int i = 0; i < count; ++i) {
      ranges.Add(UNSAFE_BUFFERS(values[2 * i]),
                 UNSAFE_BUFFERS(values[2 * i + 1]));
    }
    return ranges;
  }

  bool ReadPixels(uint8_t* out) {
    const bool read = manganese_js_media_pixels(id_, out, frame_size_.width(),
                                                frame_size_.height());
    manganese_js_media_taken(id_);
    return read;
  }

  void PaintAgain() { client_->Repaint(); }

  // Gives the newest frame to the compositor. Returns whether the page has to be
  // painted again for it.
  bool ShowInLayer() {
    const bool resized = texture_size_ != frame_size_;
    TextureImage();
    if (!texture_) {
      return true;
    }
    const bool is_first = !picture_;
    if (is_first) {
      // The host sends no more frames until the last was drawn.
      picture_ = std::make_unique<VideoPicture>(base::BindRepeating(
          [](base::WeakPtr<HostMediaPlayer> self) {
            if (self) {
              manganese_js_media_taken(self->id_);
            }
          },
          weak_factory_.GetWeakPtr()));
    }
    picture_->Show(texture_->image());
    if (is_first) {
      layer_ = picture_->CreateLayer();
      client_->SetCcLayer(layer_.get());
    }
    return is_first || resized;
  }

  // The newest frame, copied by the host straight into a texture.
  const cc::PaintImage& TextureImage() {
    const bool resized = texture_size_ != frame_size_;
    if (resized) {
      texture_ =
          CompositorThreadRunner()
              ? CreateVideoTextureOnCompositorThread(
                    frame_size_.width(), frame_size_.height(),
                    base::BindRepeating(&HostMediaPlayer::PaintAgain,
                                        weak_factory_.GetWeakPtr()))
              : VideoTexture::Create(frame_size_.width(),
                                     frame_size_.height());
      texture_size_ = frame_size_;
      texture_image_ = cc::PaintImage();
      if (texture_) {
        // An image that is already a texture, which the builder only forbids
        // in a DCHECK: the other way in, a TextureBacking, is read back here.
        texture_image_ = cc::PaintImageBuilder::WithDefault()
                             .set_id(cc::PaintImage::GetNextId())
                             .set_image(texture_->image(),
                                        cc::PaintImage::GetNextContentId())
                             .TakePaintImage();
      }
    }
    if (texture_ && (resized || texture_frame_ != frames_)) {
      texture_frame_ = frames_;
      if (!texture_->Upload(id_)) {
        texture_size_ = gfx::Size();  // The next frame may fare better.
      }
      if (!g_video_layers) {
        manganese_js_media_taken(id_);
      }
    }
    return texture_image_;
  }

  // The newest frame's pixels, for what draws on the CPU.
  const cc::PaintImage& BitmapImage() {
    if (bitmap_frame_ != frames_) {
      SkBitmap bitmap;
      if (bitmap.tryAllocPixels(SkImageInfo::Make(
              frame_size_.width(), frame_size_.height(),
              kRGBA_8888_SkColorType, kUnpremul_SkAlphaType)) &&
          ReadPixels(static_cast<uint8_t*>(bitmap.getPixels()))) {
        bitmap.setImmutable();
        bitmap_image_ = cc::PaintImage::CreateFromBitmap(std::move(bitmap));
        bitmap_frame_ = frames_;
      }
    }
    return bitmap_image_;
  }

  void Close() {
    if (!client_) {
      return;
    }
    if (layer_) {
      client_->SetCcLayer(nullptr);
      layer_ = nullptr;
      picture_ = nullptr;
    }
    client_ = nullptr;
    Players().erase(id_);
    manganese_js_media_command(id_, "destroy", 0);
    // Later: the element may be being collected.
    std::vector<blink::Persistent<RangeLoader>> loaders;
    for (auto& [request, loader] : loaders_) {
      loaders.push_back(loader);
    }
    loaders_.clear();
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(
            [](std::vector<blink::Persistent<RangeLoader>> loaders) {
              for (auto& loader : loaders) {
                loader->Cancel();
              }
            },
            std::move(loaders)));
  }

  const int id_;
  blink::WeakPersistent<blink::LocalDOMWindow> window_;
  blink::MediaPlayerClient* client_;  // Null once shut down.
  blink::KURL url_;
  bool media_source_ = false;
  // Until the host's is open.
  std::unique_ptr<blink::WebMediaSource> pending_source_;
  std::vector<base::OnceClosure> pending_states_;
  Preload preload_ = kPreloadAuto;
  CorsMode cors_mode_ = kCorsModeUnspecified;
  std::map<int, blink::Persistent<RangeLoader>> loaders_;

  NetworkState network_state_ = kNetworkStateEmpty;
  ReadyState ready_state_ = kReadyStateHaveNothing;
  double duration_ = std::numeric_limits<double>::quiet_NaN();
  gfx::Size natural_size_;
  bool has_audio_ = true;
  bool paused_ = true;
  bool seeking_ = false;
  double seek_target_ = 0;
  bool ended_ = false;
  bool failed_ = false;
  bool tainted_ = false;
  std::string error_;
  double volume_ = 1;
  double multiplier_ = 1;
  double buffered_total_ = 0;

  gfx::Size frame_size_;  // Of the newest frame; empty before one.
  bool frame_wanted_ = false;
  unsigned frames_ = 0;
  uint32_t presented_ = 0;
  double media_time_ = 0;
  std::unique_ptr<VideoTexture> texture_;
  cc::PaintImage texture_image_;
  gfx::Size texture_size_;
  // With the compositor: shows that texture.
  std::unique_ptr<VideoPicture> picture_;
  scoped_refptr<cc::Layer> layer_;
  unsigned texture_frame_ = 0;  // `frames_` when it was last copied.
  cc::PaintImage bitmap_image_;
  unsigned bitmap_frame_ = 0;
  media::PaintCanvasVideoRenderer renderer_;

  base::WeakPtrFactory<MediaSourceOwner> source_weak_factory_{this};
  base::WeakPtrFactory<HostMediaPlayer> weak_factory_{this};
};

}  // namespace

void SetVideoLayers(bool on) {
  g_video_layers = on;
}

void SetPaintingForGpu(bool painting) {
  g_painting_for_gpu = painting;
}

std::unique_ptr<blink::WebMediaPlayer> CreateHostMediaPlayer(
    blink::WebLocalFrame* frame,
    blink::WebMediaPlayerClient* client) {
  blink::LocalFrame* local =
      blink::To<blink::WebLocalFrameImpl>(frame)->GetFrame();
  if (!local) {
    return nullptr;
  }
  // Blink's elements are all MediaPlayerClients.
  return std::make_unique<HostMediaPlayer>(
      local->DomWindow(), static_cast<blink::MediaPlayerClient*>(client));
}

bool HasPlayingMedia(const blink::LocalFrame& frame) {
  return std::ranges::any_of(Players(), [&frame](const auto& one) {
    return one.second->Sounds(frame);
  });
}

}  // namespace manganese

using manganese::Find;

extern "C" {

EMSCRIPTEN_KEEPALIVE void manganese_media_state(int id,
                                                int ready,
                                                int network,
                                                double duration,
                                                int width,
                                                int height,
                                                int has_audio,
                                                int ended,
                                                int seeking,
                                                int error,
                                                const char* message) {
  auto* player = Find(id);
  if (!player) {
    return;
  }
  if (!player->HasMediaSource()) {
    player->OnState(ready, network, duration, width, height, has_audio, ended,
                    seeking, error, message);
    return;
  }
  // So that a page sees an append's end before what the element made of it.
  player->QueueState(base::BindOnce(
      [](base::WeakPtr<manganese::HostMediaPlayer> player, int ready,
         int network, double duration, int width, int height, bool has_audio,
         bool ended, bool seeking, int error, const std::string& message) {
        if (player) {
          player->OnState(ready, network, duration, width, height, has_audio,
                          ended, seeking, error, message.c_str());
        }
      },
      player->Weak(), ready, network, duration, width, height, has_audio,
      ended, seeking, error, std::string(message)));
}

EMSCRIPTEN_KEEPALIVE void manganese_source_open(int id) {
  if (auto* player = Find(id)) {
    player->OnSourceOpen();
  }
}

EMSCRIPTEN_KEEPALIVE void manganese_media_frame(int id,
                                                int width,
                                                int height,
                                                double media_time,
                                                int presented) {
  if (auto* player = Find(id)) {
    player->OnFrame(width, height, media_time, presented);
  }
}

EMSCRIPTEN_KEEPALIVE void manganese_media_paused(int id) {
  if (auto* player = Find(id)) {
    player->OnHostPaused();
  }
}

// `length` is negative for the whole resource. The answer is mediaData().
EMSCRIPTEN_KEEPALIVE void manganese_media_read(int id,
                                               int request,
                                               double offset,
                                               double length) {
  if (auto* player = Find(id)) {
    player->Read(request, offset, length);
  }
}

}  // extern "C"
