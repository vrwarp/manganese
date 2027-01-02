// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_MISSING_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_MISSING_H_

#include "v8/include/v8-forward.h"
#include "v8/include/v8-local-handle.h"

namespace manganese {

// Takes out of a new page's or worker's global object what Blink has but this
// browser cannot do. A site has to see that, and not find out by a crash or by
// waiting for ever. What has a runtime feature is turned off in runtime.cc.
void HideWhatIsMissing(v8::Local<v8::Context> context);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_MISSING_H_
