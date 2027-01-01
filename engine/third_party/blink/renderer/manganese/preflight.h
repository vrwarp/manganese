// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// CORS preflights. With cookies going along, a site must be asked before
// another origin's page sends it what a form could not. Answers are not cached.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_PREFLIGHT_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_PREFLIGHT_H_

#include "base/functional/callback.h"

namespace network {
struct ResourceRequest;
}

namespace manganese {

struct RequestContext;

bool NeedsPreflight(const network::ResourceRequest& request);

// Sends `request`'s preflight and says whether the request may follow. Returns
// an id for CancelHostFetch().
int StartPreflight(const network::ResourceRequest& request,
                   const RequestContext& context,
                   base::OnceCallback<void(bool)> callback);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_PREFLIGHT_H_
