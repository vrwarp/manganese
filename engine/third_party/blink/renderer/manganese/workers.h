// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_WORKERS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_WORKERS_H_

#include <stdint.h>

#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/callback_forward.h"
#include "base/memory/ref_counted.h"
#include "base/memory/scoped_refptr.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "third_party/blink/public/mojom/browser_interface_broker.mojom-forward.h"

namespace base {
class MessagePump;
}

namespace blink {
class LocalDOMWindow;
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

// The scripts of a service worker, which it starts from again, also without a
// network. Any thread may hold this. It is used on the main one.
class KeptScripts : public base::RefCountedThreadSafe<KeptScripts> {
 public:
  struct Script {
    std::string url;
    int status = 200;
    std::string mime_type;
    std::string charset;
    std::vector<std::pair<std::string, std::string>> headers;
    std::vector<uint8_t> body;
    std::string file;  // Where the host has it, once it does.
  };

  KeptScripts();
  const Script* Find(const std::string& url) const;

  // The first is the worker's own; the others are those that it imports.
  std::vector<Script> scripts;
  // It has been installed: there are to be no others.
  bool sealed = false;

 private:
  friend class base::RefCountedThreadSafe<KeptScripts>;
  ~KeptScripts();
};

// What a service worker of `site` has: its network, and what else it may ask for.
scoped_refptr<blink::WebServiceWorkerFetchContext>
CreateServiceWorkerFetchContext(const Site& site,
                                scoped_refptr<KeptScripts> scripts);
mojo::PendingRemote<blink::mojom::BrowserInterfaceBroker>
CreateServiceWorkerBroker(const Site& site);

// The same for a shared worker that `window` is the first to ask for, and which
// may outlive it. `with_cookies`: also of those for its own site's pages only.
scoped_refptr<blink::WebWorkerFetchContext> CreateSharedWorkerFetchContext(
    blink::LocalDOMWindow* window,
    bool with_cookies);
mojo::PendingRemote<blink::mojom::BrowserInterfaceBroker>
CreateSharedWorkerBroker(const Site& site);

// Runs `start`, which is to start a thread, once the browser has one ready for
// it. On the main thread.
void WithThread(base::OnceClosure start);

// The network for a worker that `frame` starts.
scoped_refptr<blink::WebWorkerFetchContext> CreateWorkerFetchContext(
    blink::WebLocalFrame* frame);

// From a worker.
void PostToMainThread(base::OnceClosure task);

}  // namespace manganese

// Whether memory is shared here, without which there are no threads.
bool ManganeseHasThreads();

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_WORKERS_H_
