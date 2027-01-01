// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// alert(), confirm() and prompt(). The host asks the user, and the engine is
// suspended until the answer comes, as for a fresh stack (stack.h).

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_DIALOGS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_DIALOGS_H_

#include "third_party/blink/renderer/platform/wtf/text/wtf_string.h"

namespace blink {
class LocalFrame;
}

namespace manganese {

// Returns what the user answered: null for Cancel, and else the text for
// "prompt", with `initial` as its first value, or an empty one. Where nothing
// can be shown it is as if the user had cancelled.
blink::String AskUser(blink::LocalFrame* frame,
                      const char* kind,
                      const blink::String& message,
                      const blink::String& initial);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_DIALOGS_H_
