// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/silent_audio_device.h"

namespace manganese {

double SilentAudioDevice::SampleRate() {
  return kSampleRate;
}

int SilentAudioDevice::FramesPerBuffer() {
  return kFramesPerBuffer;
}

int SilentAudioDevice::MaxChannelCount() {
  return kChannels;
}

media::OutputDeviceStatus SilentAudioDevice::MaybeCreateSinkAndGetStatus() {
  return media::OUTPUT_DEVICE_STATUS_OK;
}

}  // namespace manganese
