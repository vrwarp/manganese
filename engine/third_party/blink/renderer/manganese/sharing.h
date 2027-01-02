// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SHARING_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SHARING_H_

#include "third_party/blink/renderer/manganese/site.h"
#include "third_party/blink/renderer/manganese/interface_binder.h"

namespace blink {
class ExecutionContext;
}

namespace manganese {

// What a site's tabs, frames and workers have in common: BroadcastChannel and
// navigator.locks. Each is for those of the same origin below the same site, as
// `context` is, and the workers that it starts.
InterfaceBinder SharingBinderFor(const Site& site);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SHARING_H_
