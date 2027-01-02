// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_CACHE_STORAGE_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_CACHE_STORAGE_H_

#include "third_party/blink/renderer/manganese/site.h"
#include "third_party/blink/renderer/manganese/interface_binder.h"

namespace blink {
class ExecutionContext;
}

namespace manganese {

// Serves `caches`, for `context` and the workers that it starts: the responses
// that a site keeps, mostly to work without a network.
InterfaceBinder CacheStorageBinderFor(const Site& site);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_CACHE_STORAGE_H_
