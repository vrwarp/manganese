// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_RUNTIME_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_RUNTIME_H_

#include "third_party/blink/public/platform/scheduler/web_thread_scheduler.h"

namespace manganese {

// Brings up everything Blink needs that is process-wide: ICU, resources, the
// scheduler, Skia, V8 and Blink itself. Once per instance; there is no
// shutdown, because an instance's memory is only returned with the instance.
blink::scheduler::WebThreadScheduler* InitializeRuntime();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_RUNTIME_H_
