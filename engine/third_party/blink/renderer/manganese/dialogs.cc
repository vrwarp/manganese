// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/dialogs.h"

#include <emscripten/em_js.h>

#include <memory>

#include "base/memory/free_deleter.h"
#include "third_party/blink/renderer/core/exported/web_view_impl.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/manganese/stack.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"

// Returns a string for the engine to free, or null. The host puts another in
// its place, which suspends the caller until the user has answered.
EM_JS(char*,
      manganese_js_dialog,
      (const char* kind, const char* origin, const char* message,
       const char* initial),
      { return 0; });

namespace manganese {

blink::String AskUser(blink::LocalFrame* frame,
                      const char* kind,
                      const blink::String& message,
                      const blink::String& initial) {
  // As in Chrome, a frame from elsewhere may not ask: it would look as if the
  // page around it did.
  if (!CanSuspend() || frame->IsCrossOriginToOutermostMainFrame()) {
    return blink::String();
  }
  // Nor a tab that the user is not looking at.
  blink::WebLocalFrameImpl* web_frame = blink::WebLocalFrameImpl::FromFrame(frame);
  Tab* tab = web_frame ? Tab::Of(web_frame->View()) : nullptr;
  if (!tab || !tab->shown()) {
    return blink::String();
  }
  const std::string origin =
      frame->DomWindow()->GetSecurityOrigin()->ToString().Utf8();
  const std::string text = message.Utf8();
  const std::string first = initial.Utf8();
  const std::unique_ptr<char, base::FreeDeleter> answer(manganese_js_dialog(
      kind, origin.c_str(), text.c_str(), first.c_str()));
  return answer ? blink::String::FromUtf8(answer.get()) : blink::String();
}

}  // namespace manganese
