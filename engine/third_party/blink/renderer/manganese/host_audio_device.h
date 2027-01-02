// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_HOST_AUDIO_DEVICE_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_HOST_AUDIO_DEVICE_H_

#include <stddef.h>

#include <memory>

#include "base/memory/raw_ptr.h"
#include "media/base/audio_renderer_sink.h"
#include "third_party/blink/public/platform/web_audio_device.h"

namespace media {
class AudioBus;
}

namespace manganese {

// Web Audio's output. While it is started, the host asks for audio as time
// passes (shell/media-worker.js) and plays it through an AudioWorklet of the
// page, where it may: a page that may not make sound yet loses nothing but
// that, as the clock is the host's and not the sound card's.
class HostAudioDevice final : public blink::WebAudioDevice {
 public:
  static constexpr double kSampleRate = 48000;
  static constexpr size_t kFramesPerBuffer = 512;
  static constexpr unsigned kChannels = 2;

  HostAudioDevice(unsigned channels,
                  media::AudioRendererSink::RenderCallback* callback);
  ~HostAudioDevice() override;

  // Renders `buffers` buffers into `out`, each one channel after another.
  void Render(float* out, int buffers);

  // blink::WebAudioDevice:
  // Whether a page plays what its scripts make (Web Audio).
  static bool AnyPlaying();

  void Start() override;
  void Stop() override;
  void Pause() override;
  void Resume() override;
  double SampleRate() override;
  int FramesPerBuffer() override;
  int MaxChannelCount() override;
  void SetDetectSilence(bool detect_silence) override {}
  media::OutputDeviceStatus MaybeCreateSinkAndGetStatus() override;

 private:
  const int id_;
  const unsigned channels_;
  const raw_ptr<media::AudioRendererSink::RenderCallback> callback_;
  std::unique_ptr<media::AudioBus> bus_;
  bool started_ = false;
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_HOST_AUDIO_DEVICE_H_
