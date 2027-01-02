// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/host_audio_device.h"

#include <emscripten/emscripten.h>

#include <map>

#include "base/no_destructor.h"
#include "base/time/time.h"
#include "media/base/audio_bus.h"
#include "media/base/audio_glitch_info.h"

EM_JS(void,
      manganese_js_audio_start,
      (int id, int sample_rate, int channels, int frames),
      {
        Module["host"]["audioStart"](id, sample_rate, channels, frames);
      });
EM_JS(void, manganese_js_audio_stop, (int id), {
  Module["host"]["audioStop"](id);
});

namespace manganese {

namespace {

std::map<int, HostAudioDevice*>& Devices() {
  static base::NoDestructor<std::map<int, HostAudioDevice*>> devices;
  return *devices;
}

int NextId() {
  static int next = 0;
  return ++next;
}

}  // namespace

HostAudioDevice::HostAudioDevice(
    unsigned channels,
    media::AudioRendererSink::RenderCallback* callback)
    : id_(NextId()),
      channels_(channels),
      callback_(callback),
      bus_(media::AudioBus::Create(channels, kFramesPerBuffer)) {
  Devices()[id_] = this;
}

HostAudioDevice::~HostAudioDevice() {
  Stop();
  Devices().erase(id_);
}

bool HostAudioDevice::AnyPlaying() {
  return std::ranges::any_of(
      Devices(), [](const auto& one) { return one.second->started_; });
}

void HostAudioDevice::Render(float* out, int buffers) {
  for (int i = 0; i < buffers; ++i) {
    bus_->Zero();
    callback_->Render(base::Milliseconds(100), base::TimeTicks::Now(),
                      media::AudioGlitchInfo(), bus_.get());
    for (unsigned c = 0; c < channels_; ++c) {
      // SAFETY: the host made room for every channel of every buffer.
      UNSAFE_BUFFERS({
        const auto channel = bus_->channel(c);
        std::copy(channel.begin(), channel.end(),
                  out + (i * channels_ + c) * kFramesPerBuffer);
      })
    }
  }
}

void HostAudioDevice::Start() {
  if (!started_) {
    started_ = true;
    manganese_js_audio_start(id_, kSampleRate, channels_, kFramesPerBuffer);
  }
}

void HostAudioDevice::Stop() {
  if (started_) {
    started_ = false;
    manganese_js_audio_stop(id_);
  }
}

void HostAudioDevice::Pause() {
  Stop();
}

void HostAudioDevice::Resume() {
  Start();
}

double HostAudioDevice::SampleRate() {
  return kSampleRate;
}

int HostAudioDevice::FramesPerBuffer() {
  return kFramesPerBuffer;
}

int HostAudioDevice::MaxChannelCount() {
  return kChannels;
}

media::OutputDeviceStatus HostAudioDevice::MaybeCreateSinkAndGetStatus() {
  return media::OUTPUT_DEVICE_STATUS_OK;
}

}  // namespace manganese

extern "C" {

EMSCRIPTEN_KEEPALIVE void manganese_audio_render(int id,
                                                 float* out,
                                                 int buffers) {
  auto it = manganese::Devices().find(id);
  if (it != manganese::Devices().end()) {
    it->second->Render(out, buffers);
  }
}

}  // extern "C"
