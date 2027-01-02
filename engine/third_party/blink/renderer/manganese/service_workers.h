// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SERVICE_WORKERS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SERVICE_WORKERS_H_

#include <stdint.h>

#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"

namespace network {
struct ResourceRequest;
}

namespace blink {
class LocalDOMWindow;
struct PlatformNotificationData;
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

// What a service worker answers in the network's place, in the order of a
// HostFetchStream; or that it does not (`none`, and nothing else).
struct ServiceWorkerAnswer {
  ServiceWorkerAnswer();
  ServiceWorkerAnswer(ServiceWorkerAnswer&&);
  ServiceWorkerAnswer& operator=(ServiceWorkerAnswer&&);
  ~ServiceWorkerAnswer();

  base::OnceCallback<void(HostResponse, network::mojom::FetchResponseType)>
      head;
  base::RepeatingCallback<void(std::vector<uint8_t>)> data;
  base::OnceCallback<void(bool ok)> end;
  base::OnceClosure none;
};

// Asks the service worker that controls `page`, for something that the page
// needs. False if there is none to ask: then `answer` is not used.
bool AskServiceWorker(blink::LocalDOMWindow* page,
                      const network::ResourceRequest& request,
                      ServiceWorkerAnswer& answer);
// For a page that is to be opened in `frame`, or in a new tab if that is null.
bool AskServiceWorkerForDocument(blink::WebLocalFrame* frame,
                                 const network::ResourceRequest& request,
                                 ServiceWorkerAnswer& answer);

// Runs `then` once it is known what service workers there are for `url`: those
// that were kept have to be read first. It may run before this returns.
void LoadServiceWorkers(const GURL& url, base::OnceClosure then);

// The scope of a registration of `origin`'s, which pages know by `id`, or "".
std::string ServiceWorkerScope(int64_t id, const std::string& origin);
// Has its worker hear of a click on a notification of its own, on the button
// `action` if that is not -1; or that it was closed, without `action`. False if
// there is no such worker.
bool TellServiceWorkerOfNotification(
    int64_t registration,
    const std::string& id,
    const blink::PlatformNotificationData& data,
    std::optional<int> action);

// `frame` has a new document, whose service worker is settled now; and whoever
// was there has left.
void NoteServiceWorkerClient(blink::WebLocalFrame* frame);
void NoteServiceWorkerClientGone();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SERVICE_WORKERS_H_
