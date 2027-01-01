// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_CURSOR_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_CURSOR_H_

namespace blink {
class WebView;
}

namespace ui {
class Cursor;
}

namespace manganese {

// Has the host show `cursor` while the mouse is over the page of `view`.
void ShowCursor(const blink::WebView* view, const ui::Cursor& cursor);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_CURSOR_H_
