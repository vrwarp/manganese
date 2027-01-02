// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_WORKERS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_WORKERS_H_

#include <memory>

#include "base/functional/callback_forward.h"
#include "base/memory/scoped_refptr.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "third_party/blink/public/mojom/browser_interface_broker.mojom-forward.h"

namespace base {
class MessagePump;
}

namespace blink {
class WebDedicatedWorker;
class WebDedicatedWorkerHostFactoryClient;
class WebLocalFrame;
class WebServiceWorkerFetchContext;
class WebWorkerFetchContext;
}  // namespace blink

// Web workers: each runs on a thread of its own, with a V8 isolate and a Blink
// heap of its own. Only the main thread reaches the host, and so the network.

namespace manganese {

struct Site;

// The main thread's message pump. What other threads post to it wakes the host,
// which otherwise calls the engine only from time to time.
std::unique_ptr<base::MessagePump> CreateMainMessagePump();

// What a browser process would do for a new worker. Call on any thread.
std::unique_ptr<blink::WebDedicatedWorkerHostFactoryClient>
CreateWorkerHostFactoryClient(blink::WebDedicatedWorker* worker);

// What a service worker of `site` has: its network, and what else it may ask for.
scoped_refptr<blink::WebServiceWorkerFetchContext>
CreateServiceWorkerFetchContext(const Site& site);
mojo::PendingRemote<blink::mojom::BrowserInterfaceBroker>
CreateServiceWorkerBroker(const Site& site);

// Runs `start`, which is to start a thread, once the browser has one ready for
// it. On the main thread.
void WithThread(base::OnceClosure start);

// The network for a worker that `frame` starts.
scoped_refptr<blink::WebWorkerFetchContext> CreateWorkerFetchContext(
    blink::WebLocalFrame* frame);

}  // namespace manganese

// Whether memory is shared here, without which there are no threads.
bool ManganeseHasThreads();

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_WORKERS_H_
