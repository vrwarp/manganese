// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_RUNTIME_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_RUNTIME_H_

#include <string_view>

#include "third_party/blink/public/platform/scheduler/web_thread_scheduler.h"

namespace manganese {

// Brings up everything Blink needs that is process-wide: ICU, resources, the
// scheduler, Skia, V8 and Blink itself. Once per instance; there is no
// shutdown, because an instance's memory is only returned with the instance.
blink::scheduler::WebThreadScheduler* InitializeRuntime();

// What Date and Intl go by. Before V8 starts.
void SetTimeZone(std::string_view name);

// What sites are told this browser is, in place of Chrome's. Call before pages
// are loaded, as they keep it. Of it only printable ASCII is used: it becomes a
// header.
void SetUserAgent(std::string_view user_agent);

// More flags for V8. Only before the engine starts.
void SetScriptFlags(const char* flags);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_RUNTIME_H_
