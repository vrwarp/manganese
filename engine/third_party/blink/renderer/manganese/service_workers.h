// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SERVICE_WORKERS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SERVICE_WORKERS_H_

#include <memory>

namespace blink {
class WebLocalFrame;
class WebServiceWorkerProvider;
}  // namespace blink

namespace manganese {

// navigator.serviceWorker of `frame`'s page.
//
// A browser process keeps what service workers there are, starts and stops them,
// and passes on what pages and they have to say to each other. That is done here,
// all on the main thread. Each worker runs on a thread of its own.
std::unique_ptr<blink::WebServiceWorkerProvider> CreateServiceWorkerProvider(
    blink::WebLocalFrame* frame);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SERVICE_WORKERS_H_
