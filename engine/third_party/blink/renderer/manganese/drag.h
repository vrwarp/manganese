// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_DRAG_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_DRAG_H_

#include "third_party/blink/public/platform/web_drag_data.h"

namespace manganese {

// What the host is dragging over the page, as it last described it with
// manganese_drag_begin() and the calls that add items.
const blink::WebDragData& HostDragData();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_DRAG_H_
