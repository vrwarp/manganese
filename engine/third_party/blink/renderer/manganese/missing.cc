// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/missing.h"

#include <emscripten/threading.h>

#include <tuple>

#include "base/containers/span.h"

#include "third_party/blink/renderer/manganese/workers.h"
#include "third_party/blink/renderer/platform/bindings/v8_binding.h"
#include "v8/include/v8-context.h"
#include "v8/include/v8-object.h"

namespace manganese {

namespace {

// WebRTC is not compiled.
constexpr const char* kInterfaces[] = {
    "RTCCertificate",
    "RTCDTMFSender",
    "RTCDTMFToneChangeEvent",
    "RTCDataChannel",
    "RTCDataChannelEvent",
    "RTCDtlsTransport",
    "RTCEncodedAudioFrame",
    "RTCEncodedVideoFrame",
    "RTCError",
    "RTCErrorEvent",
    "RTCIceCandidate",
    "RTCIceTransport",
    "RTCPeerConnection",
    "RTCPeerConnectionIceErrorEvent",
    "RTCPeerConnectionIceEvent",
    "RTCRtpReceiver",
    "RTCRtpScriptTransform",
    "RTCRtpScriptTransformer",
    "RTCRtpSender",
    "RTCRtpSenderEncodedSource",
    "RTCRtpSenderEncodedSourceEvent",
    "RTCRtpTransceiver",
    "RTCSctpTransport",
    "RTCSessionDescription",
    "RTCStatsReport",
    "RTCTrackEvent",
    "RTCTransformEvent",
    "webkitRTCPeerConnection",
};

// The host plays media for the pages, and no other thread reaches it.
constexpr const char* kNotInWorkers[] = {
    "MediaSource",      "MediaSourceHandle", "SourceBuffer",
    "SourceBufferList",
};

// Nobody answers these.
constexpr const char* kOfNavigator[] = {"getBattery", "gpu", "keyboard",
                                        "getInstalledRelatedApps"};

v8::Local<v8::Object> ObjectIn(v8::Local<v8::Context> context,
                               v8::Local<v8::Object> holder,
                               const char* name) {
  v8::Local<v8::Value> value;
  return holder
                 ->Get(context, blink::V8AtomicString(
                                    v8::Isolate::GetCurrent(), name))
                 .ToLocal(&value) &&
             value->IsObject()
         ? value.As<v8::Object>()
         : v8::Local<v8::Object>();
}

void Remove(v8::Local<v8::Context> context,
            v8::Local<v8::Object> holder,
            base::span<const char* const> names) {
  if (holder.IsEmpty()) {
    return;
  }
  // What a worker's global object has can be a prototype's.
  for (v8::Local<v8::Value> at = holder; at->IsObject();
       at = at.As<v8::Object>()->GetPrototype()) {
    for (const char* name : names) {
      std::ignore = at.As<v8::Object>()->Delete(
          context, blink::V8AtomicString(v8::Isolate::GetCurrent(), name));
    }
  }
}

}  // namespace

void HideWhatIsMissing(v8::Local<v8::Context> context) {
  v8::Local<v8::Object> global = context->Global();
  const bool is_page = emscripten_is_main_runtime_thread();
  Remove(context, global, kInterfaces);
  if (!is_page) {
    Remove(context, global, kNotInWorkers);
  } else {
    constexpr const char* kSaysSo[] = {"canConstructInDedicatedWorker"};
    Remove(context, ObjectIn(context, global, "MediaSource"), kSaysSo);
    if (!ManganeseHasThreads()) {
      constexpr const char* kOnThreads[] = {"SharedWorker"};
      Remove(context, global, kOnThreads);
    }
  }
  v8::Local<v8::Object> navigator =
      ObjectIn(context, global, is_page ? "Navigator" : "WorkerNavigator");
  if (!navigator.IsEmpty()) {
    Remove(context, ObjectIn(context, navigator, "prototype"), kOfNavigator);
  }
}

}  // namespace manganese

// For WorkerOrWorkletScriptController.
void ManganeseHideWhatIsMissing(v8::Local<v8::Context> context) {
  manganese::HideWhatIsMissing(context);
}
