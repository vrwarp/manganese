// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SHARED_WORKERS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SHARED_WORKERS_H_

#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "third_party/blink/public/mojom/worker/shared_worker_connector.mojom-blink-forward.h"

namespace blink {
class LocalDOMWindow;
}

namespace manganese {

// Connects `window` to shared workers, each of which is for all tabs and frames
// of its site, and runs on a thread of its own until the last of them has gone.
// A browser process keeps the list of them; here the main thread does.
void BindSharedWorkerConnector(
    blink::LocalDOMWindow* window,
    mojo::PendingReceiver<blink::mojom::blink::SharedWorkerConnector> receiver);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SHARED_WORKERS_H_
