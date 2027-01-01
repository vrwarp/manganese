// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_CONTEXT_MENU_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_CONTEXT_MENU_H_

namespace blink {
class WebNavigationControl;
struct ContextMenuData;
}  // namespace blink

namespace manganese {

// The host page draws the context menu. Call when Blink asks for one in
// `frame`: that is, when the page did not cancel the contextmenu event.
void ShowHostContextMenu(blink::WebNavigationControl* frame,
                         const blink::ContextMenuData& data);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_CONTEXT_MENU_H_
