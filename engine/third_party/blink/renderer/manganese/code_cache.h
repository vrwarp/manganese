// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_CODE_CACHE_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_CODE_CACHE_H_

#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "third_party/blink/public/mojom/loader/code_cache.mojom-blink-forward.h"

namespace manganese {

// Takes the bytecode that V8 made of a page's scripts. The host keeps it with the
// script (shell/http-cache.js), and gives it back with that.
void BindCodeCacheHost(
    mojo::PendingReceiver<blink::mojom::blink::CodeCacheHost> receiver);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_CODE_CACHE_H_
