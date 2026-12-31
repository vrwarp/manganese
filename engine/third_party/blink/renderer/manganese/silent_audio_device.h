// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SILENT_AUDIO_DEVICE_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SILENT_AUDIO_DEVICE_H_

#include <stddef.h>

#include "third_party/blink/public/platform/web_audio_device.h"

namespace manganese {

// An output device that never asks for audio, so that an AudioContext can be
// constructed. Nothing plays and the context's clock does not advance.
class SilentAudioDevice final : public blink::WebAudioDevice {
 public:
  static constexpr double kSampleRate = 48000;
  static constexpr size_t kFramesPerBuffer = 512;
  static constexpr unsigned kChannels = 2;

  // blink::WebAudioDevice:
  void Start() override {}
  void Stop() override {}
  void Pause() override {}
  void Resume() override {}
  double SampleRate() override;
  int FramesPerBuffer() override;
  int MaxChannelCount() override;
  void SetDetectSilence(bool detect_silence) override {}
  media::OutputDeviceStatus MaybeCreateSinkAndGetStatus() override;
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SILENT_AUDIO_DEVICE_H_
