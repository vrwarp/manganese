// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The compositor on a thread of its own, which also makes all calls to the GPU.
// It goes on while the main thread is busy with a page's JavaScript.
//
// The browser shows what was drawn, and answers about the GPU, only between two
// tasks of its own. So this thread does not block while it has nothing to do, as
// Chromium's others: its message pump is suspended (shell/compositor-thread.js).

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_COMPOSITOR_THREAD_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_COMPOSITOR_THREAD_H_

#include <memory>

#include "base/memory/scoped_refptr.h"

namespace base {
class MessagePump;
class SingleThreadTaskRunner;
}  // namespace base

namespace manganese {

// Starts it if the host has got a thread ready for it, and waits for its GPU.
// Returns whether there is one now. Call once, on the main thread.
bool StartCompositorThread();

// Null without the thread.
scoped_refptr<base::SingleThreadTaskRunner> CompositorThreadRunner();

std::unique_ptr<base::MessagePump> CreateCompositorMessagePump();

// Called on that thread. Has the browser have its turn before what comes next.
void YieldToBrowser();

// Whether the GPU is so far behind that the next frame should wait. Once it is
// not, `ready` runs.
bool IsGpuBehind(void (*ready)());

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_COMPOSITOR_THREAD_H_
