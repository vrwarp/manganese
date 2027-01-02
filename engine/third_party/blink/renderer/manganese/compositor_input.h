// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Scrolls on the compositor's thread, where there is one, so that a page that is
// busy does not hold it up. A page that may want to prevent a scroll is left to
// the main thread, as are pinches: touch_input.cc and Engine::Wheel().

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_COMPOSITOR_INPUT_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_COMPOSITOR_INPUT_H_

#include "base/memory/scoped_refptr.h"
#include "base/time/time.h"

namespace blink {
class WidgetInputHandlerManager;
}

namespace manganese {

// What the host is told, and tells the main thread with the event.
enum CompositorInputFlags {
  kScrolledHere = 1,  // The main thread is not to scroll by this.
  kStoppedFling = 2,  // A touch did, and so is to do nothing else.
};

// Which page gets input. Called on the main thread, and null for none.
void SetInputTarget(scoped_refptr<blink::WidgetInputHandlerManager> target);

// A frame that is due at `time` is about to begin. Called on the compositor's
// thread. Returns whether another is wanted after it.
bool ScrollForFrame(base::TimeTicks time);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_COMPOSITOR_INPUT_H_
