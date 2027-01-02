// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The host answers later, and Blink's SourceBuffer asks some things at once.
// So an append or a removal stays `updating` until the host has done it and
// said what is buffered now, and the answers given at once come from that last
// report. Only the quota is guessed at here: see EvictCodedFrames().

#include "third_party/blink/renderer/manganese/host_media_source.h"

#include <emscripten/emscripten.h>
#include <stdint.h>

#include <algorithm>
#include <cmath>
#include <limits>
#include <map>
#include <string>
#include <utility>
#include <vector>

#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/no_destructor.h"
#include "base/strings/string_util.h"
#include "base/task/single_thread_task_runner.h"
#include "media/base/audio_decoder_config.h"
#include "media/base/stream_parser.h"
#include "media/base/stream_parser_buffer.h"
#include "media/base/video_decoder_config.h"
#include "third_party/blink/public/platform/web_media_player.h"
#include "third_party/blink/public/platform/web_source_buffer.h"
#include "third_party/blink/public/platform/web_source_buffer_client.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/platform/web_time_range.h"
#include "third_party/blink/renderer/manganese/media_init_segment.h"

EM_JS(void,
      manganese_js_source,
      (int id, int buffer, int seq, const char* op, double a, double b,
       const char* text),
      {
        Module["host"]["mediaSource"](id, buffer, seq, UTF8ToString(op), a, b,
                                      UTF8ToString(text));
      });
EM_JS(void,
      manganese_js_source_append,
      (int id, int buffer, int seq, const uint8_t* data, int length),
      {
        const at = data >>> 0;
        Module["host"]["mediaSourceAppend"](id, buffer, seq,
                                            HEAPU8.slice(at, at + length));
      });
EM_JS(int, manganese_js_is_type_supported, (const char* type), {
  const source = self["MediaSource"] ?? self["ManagedMediaSource"];
  const host = Module["host"];  // Not on a web worker's thread.
  return (host ? host["isTypeSupported"](UTF8ToString(type))
               : source?.["isTypeSupported"](UTF8ToString(type))) ? 1 : 0;
});

// For MediaSource.isTypeSupported() and MediaCapabilities, which are in Blink:
// what the host's browser says.
extern "C" int manganese_is_type_supported(const char* type) {
  return manganese_js_is_type_supported(type);
}

namespace manganese {

namespace {

class HostSourceBuffer;
class HostMediaSource;

std::map<int, HostMediaSource*>& Sources() {
  static base::NoDestructor<std::map<int, HostMediaSource*>> sources;
  return *sources;
}

double Total(const blink::WebTimeRanges& ranges) {
  double total = 0;
  for (const auto& range : ranges) {
    total += range.end - range.start;
  }
  return total;
}

class HostMediaSource final : public blink::WebMediaSource {
 public:
  HostMediaSource(int id, base::WeakPtr<MediaSourceOwner> owner)
      : id_(id), owner_(std::move(owner)) {
    Sources()[id_] = this;
  }
  ~HostMediaSource() override {
    auto it = Sources().find(id_);
    if (it != Sources().end() && it->second == this) {
      Sources().erase(it);
    }
  }

  // blink::WebMediaSource:
  std::unique_ptr<blink::WebSourceBuffer> AddSourceBuffer(
      const blink::WebString& content_type,
      const blink::WebString& codecs,
      AddStatus& out_status) override;
  // For WebCodecs, which is not enabled.
  std::unique_ptr<blink::WebSourceBuffer> AddSourceBuffer(
      std::unique_ptr<media::AudioDecoderConfig>,
      AddStatus& out_status) override {
    out_status = kAddStatusReachedIdLimit;
    return nullptr;
  }
  std::unique_ptr<blink::WebSourceBuffer> AddSourceBuffer(
      std::unique_ptr<media::VideoDecoderConfig>,
      AddStatus& out_status) override {
    out_status = kAddStatusReachedIdLimit;
    return nullptr;
  }
  double Duration() override { return duration_; }
  void SetDuration(double duration) override {
    // As the spec and Chromium have it: never short of what is buffered.
    duration_ = std::max(duration, BufferedEnd());
    ++duration_seq_;
    Send(0, duration_seq_, "duration", duration_);
    if (owner_) {
      owner_->SetSourceDuration(duration_, false);
    }
  }
  void MarkEndOfStream(EndOfStreamStatus status) override;
  void UnmarkEndOfStream() override { Send(0, 0, "reopen"); }

  void Send(int buffer,
            int seq,
            const char* op,
            double a = 0,
            double b = 0,
            const std::string& text = std::string()) const {
    manganese_js_source(id_, buffer, seq, op, a, b, text.c_str());
  }

  // What the host says the duration is, after the change numbered `seq`.
  void OnDuration(double duration, int seq) {
    if (!duration_seq_) {
      appended_duration_ = duration;  // From the media alone.
    }
    if (seq < duration_seq_ || std::isnan(duration) || duration == duration_) {
      return;
    }
    duration_ = duration;
    if (owner_) {
      owner_->SetSourceDuration(duration, true);
    }
  }

  double BufferedEnd() const;
  void Forget(int buffer) { buffers_.erase(buffer); }
  HostSourceBuffer* Find(int buffer) {
    auto it = buffers_.find(buffer);
    return it == buffers_.end() ? nullptr : it->second;
  }
  int id() const { return id_; }
  MediaSourceOwner* owner() const { return owner_.get(); }

 private:
  const int id_;
  base::WeakPtr<MediaSourceOwner> owner_;
  std::map<int, HostSourceBuffer*> buffers_;
  int next_buffer_ = 0;
  double duration_ = std::numeric_limits<double>::quiet_NaN();
  int duration_seq_ = 0;
  double appended_duration_ = 0;

 public:
  base::WeakPtrFactory<HostMediaSource> weak_factory_{this};
};

class HostSourceBuffer final : public blink::WebSourceBuffer {
 public:
  HostSourceBuffer(base::WeakPtr<HostMediaSource> source,
                   int id,
                   const std::string& mime_type)
      : source_(std::move(source)), id_(id) {
    SetContainer(mime_type);
    // Less than Chromium's 12 and 150 MB, which count more than the bytes
    // appended, so that the host's browser seldom runs out first.
    limit_ = base::StartsWith(mime_type, "audio/") ? 8u << 20 : 100u << 20;
  }
  ~HostSourceBuffer() override { RemovedFromMediaSource(); }

  // blink::WebSourceBuffer:
  void SetClient(blink::WebSourceBufferClient* client) override {
    client_ = client;
  }
  bool SetMode(AppendMode mode) override {
    Send("mode", mode == kAppendModeSequence);
    return true;
  }
  bool GetGenerateTimestampsFlag() override { return generates_timestamps_; }
  blink::WebTimeRanges Buffered() override { return ranges_; }
  double HighestPresentationTimestamp() override {
    // The start of the last frame is not known: about one before its end.
    return ranges_.empty() ? 0
                           : std::max(ranges_.back().start,
                                      ranges_.back().end - 0.05);
  }

  // The host's browser evicts by itself, but says so only by throwing at an
  // appendBuffer() that the page has already seen succeed. So the bytes held
  // are estimated here, and room is made, or refused, before the host is asked.
  bool EvictCodedFrames(double time, size_t size) override {
    if (held_ + size <= limit_) {
      return true;
    }
    const double end = time - kKeptBehind;
    if (!ranges_.empty() && ranges_.front().start < end) {
      const double before = Total(ranges_);
      blink::WebTimeRanges kept;
      for (const auto& range : ranges_) {
        if (range.end > end) {
          kept.Add(std::max(range.start, end), range.end);
        }
      }
      Send("evict", 0, end);
      ranges_ = kept;
      held_ *= before > 0 ? Total(ranges_) / before : 0;
    }
    return held_ + size <= limit_;
  }

  bool AppendToParseBuffer(base::span<const unsigned char> data) override {
    if (data.size() > limit_ || !source_) {
      return false;
    }
    if (data.empty()) {
      return true;
    }
    held_ += data.size();
    appended_ = data.size();
    before_ = Total(ranges_);
    parser_.Append(data);
    waiting_ = kAppend;
    // Sent when Blink goes on with the append, so that an abort() in the same
    // breath drops it whole, as it does in Chromium.
    unsent_.assign(data.begin(), data.end());
    return true;
  }

  bool WaitForHost(base::OnceClosure resume) override {
    if (waiting_ == kNothing) {
      return false;
    }
    if (!unsent_.empty() && source_) {
      manganese_js_source_append(source_->id(), id_, ++seq_, unsent_.data(),
                                 static_cast<int>(unsent_.size()));
      std::vector<uint8_t>().swap(unsent_);
    }
    resume_ = std::move(resume);
    return true;
  }

  media::StreamParser::ParseStatus RunSegmentParserLoop(
      double* timestamp_offset) override {
    const bool failed = std::exchange(failed_, false);
    if (failed) {
      return media::StreamParser::ParseStatus::kFailed;
    }
    if (timestamp_offset && std::isfinite(offset_)) {
      *timestamp_offset = offset_;
    }
    offset_ = std::numeric_limits<double>::quiet_NaN();
    std::vector<MediaInitSegmentParser::Kind> tracks;
    bool initialized = parser_.Take(&tracks);
    // A container the parser does not read: going by what was buffered.
    if (!initialized && !initialized_ && !ranges_.empty()) {
      tracks.push_back(audio_only_ ? MediaInitSegmentParser::kAudio
                                   : MediaInitSegmentParser::kVideo);
      initialized = true;
    }
    if (initialized && client_) {
      std::vector<blink::WebSourceBufferClient::MediaTrackInfo> infos;
      int number = 0;
      for (const auto kind : tracks) {
        const blink::WebString id =
            blink::WebString::FromUtf8(std::to_string(++number));
        infos.push_back(
            {kind == MediaInitSegmentParser::kAudio
                 ? blink::WebMediaPlayer::kAudioTrack
                 : blink::WebMediaPlayer::kVideoTrack,
             id, id, blink::WebString::FromUtf8("main"), blink::WebString(),
             blink::WebString()});
      }
      initialized_ = true;
      tracks_ = tracks.size();
      if (!client_->InitializationSegmentReceived(infos)) {
        return media::StreamParser::ParseStatus::kFailed;
      }
    }
    if (source_ && source_->owner()) {
      source_->owner()->ApplyPendingState();
    }
    return media::StreamParser::ParseStatus::kSuccess;
  }

  bool AppendChunks(std::unique_ptr<media::StreamParser::BufferQueue>,
                    double*) override {
    return false;
  }

  void ResetParserState() override {
    parser_.Reset();
    failed_ = false;
    if (waiting_ == kAppend) {
      waiting_ = kNothing;
      resume_.Reset();
      std::vector<uint8_t>().swap(unsent_);
      ++seq_;  // Its answer, when it comes, is no longer waited for.
    }
    Send("abort");
  }

  void Remove(double start, double end) override {
    before_ = Total(ranges_);
    appended_ = 0;
    if (!source_) {
      return;
    }
    waiting_ = kRemove;
    source_->Send(id_, ++seq_, "remove", start, end);
  }

  bool CanChangeType(const blink::WebString& content_type,
                     const blink::WebString& codecs) override {
    return manganese_is_type_supported(
               Type(content_type, codecs).c_str()) != 0;
  }
  void ChangeType(const blink::WebString& content_type,
                  const blink::WebString& codecs) override {
    SetContainer(content_type.Utf8());
    initialized_ = false;
    Send("changeType", 0, 0, Type(content_type, codecs));
  }
  bool SetTimestampOffset(double offset) override {
    Send("timestampOffset", offset);
    return true;
  }
  void SetAppendWindowStart(double start) override {
    Send("appendWindowStart", start);
  }
  void SetAppendWindowEnd(double end) override {
    Send("appendWindowEnd", end);
  }
  void RemovedFromMediaSource() override {
    client_ = nullptr;
    resume_.Reset();
    waiting_ = kNothing;
    if (source_ && source_->Find(id_) == this) {
      source_->Send(id_, 0, "removeBuffer");
      source_->Forget(id_);
    }
    source_.reset();
  }

  static std::string Type(const blink::WebString& content_type,
                          const blink::WebString& codecs) {
    std::string type = content_type.Utf8();
    if (!codecs.IsEmpty()) {
      type += "; codecs=\"" + codecs.Utf8() + "\"";
    }
    return type;
  }

  // What endOfStream() does to the last range, ahead of the host: with more
  // than one track it reaches `end`, where one track's last frame was short.
  void ExtendTo(double end) {
    if (tracks_ > 1 && !ranges_.empty() &&
        end - ranges_.back().end < kSlack) {
      ranges_.Add(ranges_.back().start, end);
    }
  }

  // The host's reports.
  void OnRanges(base::span<const double> values) {
    blink::WebTimeRanges ranges;
    for (size_t i = 0; i + 1 < values.size(); i += 2) {
      ranges.Add(values[i], values[i + 1]);
    }
    ranges_ = ranges;
    if (ranges_.empty()) {
      held_ = 0;
    }
  }

  // The operation numbered `seq` is done. `full`: the host ran out of room and
  // had to make some.
  void OnDone(int seq, bool ok, double timestamp_offset, bool full) {
    if (full) {
      limit_ = std::max<size_t>(static_cast<size_t>(held_ * 0.9), 1u << 20);
    }
    if (seq != seq_ || waiting_ == kNothing) {
      return;
    }
    const double total = Total(ranges_);
    if (waiting_ == kAppend) {
      const double added = total - before_;
      if (added > 0.5 && appended_) {
        rate_ = std::max(rate_, appended_ / added);
      }
      // What replaced older data did not add to what is held.
      if (rate_ > 0 && total > 0) {
        held_ = std::min(held_, rate_ * total + appended_);
      }
      offset_ = timestamp_offset;
      failed_ = !ok;
    } else if (before_ > 0) {
      held_ *= std::min(1.0, total / before_);
    }
    waiting_ = kNothing;
    if (resume_ && source_ && source_->owner()) {
      source_->owner()->PostAfterAnswers(base::BindOnce(
          &HostSourceBuffer::Resume, weak_factory_.GetWeakPtr(), seq_));
    }
  }

 private:
  enum Waiting { kNothing, kAppend, kRemove };
  static constexpr double kKeptBehind = 3;  // Seconds.
 public:
  // Seconds by which the tracks of one buffer may end apart.
  static constexpr double kSlack = 0.1;

 private:

  void Resume(int seq) {
    // Not if aborted since, or if something else is waited for now.
    if (seq == seq_ && waiting_ == kNothing && resume_) {
      std::move(resume_).Run();
    }
  }

  void Send(const char* op,
            double a = 0,
            double b = 0,
            const std::string& text = std::string()) {
    if (source_) {
      source_->Send(id_, 0, op, a, b, text);
    }
  }

  void SetContainer(const std::string& mime_type) {
    const std::string type = base::ToLowerASCII(mime_type);
    audio_only_ = base::StartsWith(type, "audio/");
    generates_timestamps_ = type == "audio/mpeg" || type == "audio/aac";
    parser_.SetContainer(type);
  }

  base::WeakPtr<HostMediaSource> source_;
  const int id_;
  blink::WebSourceBufferClient* client_ = nullptr;
  MediaInitSegmentParser parser_;
  bool audio_only_ = false;
  bool generates_timestamps_ = false;
  bool initialized_ = false;
  size_t tracks_ = 0;

  Waiting waiting_ = kNothing;
  int seq_ = 0;
  base::OnceClosure resume_;
  bool failed_ = false;
  double offset_ = std::numeric_limits<double>::quiet_NaN();
  blink::WebTimeRanges ranges_;
  std::vector<uint8_t> unsent_;

  size_t limit_ = 0;
  double held_ = 0;  // Bytes the host holds, roughly.
  size_t appended_ = 0;
  double before_ = 0;  // Seconds buffered before the operation.
  double rate_ = 0;    // Bytes per second, at its largest.

  base::WeakPtrFactory<HostSourceBuffer> weak_factory_{this};
};

std::unique_ptr<blink::WebSourceBuffer> HostMediaSource::AddSourceBuffer(
    const blink::WebString& content_type,
    const blink::WebString& codecs,
    AddStatus& out_status) {
  const std::string type = HostSourceBuffer::Type(content_type, codecs);
  if (!manganese_is_type_supported(type.c_str())) {
    out_status = kAddStatusNotSupported;
    return nullptr;
  }
  // As Chromium: no more once the element knows what it is playing.
  if (buffers_.size() >= 8 || (owner_ && owner_->HasMetadata())) {
    out_status = kAddStatusReachedIdLimit;
    return nullptr;
  }
  const int id = ++next_buffer_;
  auto buffer = std::make_unique<HostSourceBuffer>(weak_factory_.GetWeakPtr(),
                                                   id, content_type.Utf8());
  buffers_[id] = buffer.get();
  Send(id, 0, "add", 0, 0, type);
  out_status = kAddStatusOk;
  return buffer;
}

void HostMediaSource::MarkEndOfStream(EndOfStreamStatus status) {
  if (status != kEndOfStreamStatusNoError) {
    const bool network = status == kEndOfStreamStatusNetworkError;
    Send(0, 0, "endOfStream", network ? 1 : 2);
    if (owner_) {
      // Not from within the page's call.
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE,
          base::BindOnce(&MediaSourceOwner::OnSourceError, owner_, network));
    }
    return;
  }
  // The duration becomes the end of what is buffered, at once: Blink reads it
  // back and runs the element's duration change.
  double end = BufferedEnd();
  if (!std::isnan(duration_)) {  // Zero, if nothing is buffered.
    // Buffered ranges are where all tracks have media: one may go further, as
    // the duration that came with the media says.
    for (const double said : {duration_, appended_duration_}) {
      if (said > end && said - end < HostSourceBuffer::kSlack) {
        end = said;
      }
    }
    for (const auto& [id, buffer] : buffers_) {
      buffer->ExtendTo(end);
    }
    duration_ = end;
    if (owner_) {
      owner_->SetSourceDuration(end, false);
    }
  }
  Send(0, ++duration_seq_, "endOfStream", 0);
}

double HostMediaSource::BufferedEnd() const {
  double end = 0;
  for (const auto& [id, buffer] : buffers_) {
    const blink::WebTimeRanges ranges = buffer->Buffered();
    if (!ranges.empty()) {
      end = std::max(end, ranges.back().end);
    }
  }
  return end;
}

HostSourceBuffer* FindBuffer(int id, int buffer) {
  auto it = Sources().find(id);
  return it == Sources().end() ? nullptr : it->second->Find(buffer);
}

}  // namespace

std::unique_ptr<blink::WebMediaSource> CreateHostMediaSource(
    int player_id,
    base::WeakPtr<MediaSourceOwner> owner) {
  return std::make_unique<HostMediaSource>(player_id, std::move(owner));
}

}  // namespace manganese

extern "C" {

// `values`: pairs of starts and ends.
EMSCRIPTEN_KEEPALIVE void manganese_source_ranges(int id,
                                                  int buffer,
                                                  const double* values,
                                                  int count) {
  if (auto* target = manganese::FindBuffer(id, buffer)) {
    // SAFETY: the host wrote `count` doubles there.
    target->OnRanges(UNSAFE_BUFFERS(
        base::span(values, static_cast<size_t>(count))));
  }
}

EMSCRIPTEN_KEEPALIVE void manganese_source_duration(int id,
                                                    double duration,
                                                    int seq) {
  auto it = manganese::Sources().find(id);
  if (it != manganese::Sources().end()) {
    it->second->OnDuration(duration, seq);
  }
}

EMSCRIPTEN_KEEPALIVE void manganese_source_done(int id,
                                                int buffer,
                                                int seq,
                                                int ok,
                                                double timestamp_offset,
                                                int full) {
  if (auto* target = manganese::FindBuffer(id, buffer)) {
    target->OnDone(seq, ok, timestamp_offset, full);
  }
}

}  // extern "C"
