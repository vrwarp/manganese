// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_PAGE_DRAG_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_PAGE_DRAG_H_

#include "ui/gfx/geometry/point_f.h"

// Drags that start in a page, which a browser process would run: Blink is told
// where the pointer takes the drag, and the host draws its image. A mouse's
// input comes from the widget itself, and a finger's from touch_input.cc.
// Points are in the viewport, in Blink's pixels.

namespace manganese {

void InitializePageDrag();

bool PageDragActive();
void PageDragMove(const gfx::PointF& point);
// Drops at `point`, if the page there takes it.
void PageDragDrop(const gfx::PointF& point);
// Ends without a drop. `point` is where the pointer is.
void PageDragCancel(const gfx::PointF& point);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_PAGE_DRAG_H_
