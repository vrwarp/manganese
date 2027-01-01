// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/page_drag.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <stdint.h>

#include <vector>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/no_destructor.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "third_party/blink/public/common/input/web_keyboard_event.h"
#include "third_party/blink/public/common/input/web_mouse_event.h"
#include "third_party/blink/public/mojom/page/widget.mojom-blink.h"
#include "third_party/blink/public/platform/web_drag_data.h"
#include "third_party/blink/renderer/core/frame/manganese_drag_hook.h"
#include "third_party/blink/renderer/core/frame/web_frame_widget_impl.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/events/keycodes/keyboard_codes.h"
#include "ui/gfx/geometry/vector2d.h"

// The drag began. The image, `width` by `height` RGBA pixels, hangs from the
// pointer with the pointer `x`, `y` inside it. Then each change of what a drop
// would do (a DragOperation, -1 when the drag is over).
EM_JS_DEPS(manganese_page_drag, "$UTF8ToString");
EM_JS(void,
      manganese_js_drag_started,
      (const uint8_t* pixels, int width, int height, int x, int y), {
        const host = Module["host"];
        if (host && host["dragStarted"]) {
          const start = pixels >>> 0;
          host["dragStarted"](HEAPU8.slice(start, start + width * height * 4),
                              width, height, x, y);
        }
      });
EM_JS(void, manganese_js_drag_effect, (int effect), {
  const host = Module["host"];
  if (host && host["pageDragEffect"]) {
    host["pageDragEffect"](effect);
  }
});

namespace manganese {

namespace {

// As often as a browser asks again while the pointer stays, so that pages hear
// dragover and scroll near their edges.
constexpr base::TimeDelta kRepeat = base::Milliseconds(50);

struct Drag {
  blink::WeakPersistent<blink::WebFrameWidgetImpl> widget;
  blink::WebDragData data;
  blink::DragOperationsMask allowed = blink::kDragOperationNone;
  gfx::PointF point;
  int modifiers = blink::WebInputEvent::kLeftButtonDown;
  int effect = 0;  // Of a drop now, as the page last answered.
  int reported = 0;
  bool active = false;
  bool entered = false;
  // Tells apart the tasks of one drag from those of the next.
  int id = 0;
};

Drag& Current() {
  static base::NoDestructor<Drag> drag;
  return *drag;
}

base::RepeatingTimer& Timer() {
  static base::NoDestructor<base::RepeatingTimer> timer;
  return *timer;
}

// The widget takes these through its mojo interface, which a browser process
// would call. The replies are made before each call returns.
blink::mojom::blink::FrameWidget* Target() {
  return Current().widget.Get();
}

void Reply(ui::mojom::blink::DragOperation operation, bool) {
  Current().effect = static_cast<int>(operation);
}

void Report() {
  Drag& drag = Current();
  if (drag.effect != drag.reported) {
    drag.reported = drag.effect;
    manganese_js_drag_effect(drag.effect);
  }
}

void Over() {
  Drag& drag = Current();
  if (!drag.active || !Target()) {
    return;
  }
  if (!drag.entered) {
    drag.entered = true;
    Target()->DragTargetDragEnter(drag.data, drag.point, drag.point,
                                  drag.allowed, drag.modifiers,
                                  base::BindOnce(&Reply));
  }
  Target()->DragTargetDragOver(drag.point, drag.point, drag.allowed,
                               drag.modifiers, base::BindOnce(&Reply));
  Report();
}

void Enter(int id) {
  if (id == Current().id) {
    Over();
  }
}

void End(bool drop) {
  Drag& drag = Current();
  if (!drag.active) {
    return;
  }
  // A drop goes by the answer for the point where it happens.
  if (drop) {
    Over();
  }
  drag.active = false;
  Timer().Stop();
  manganese_js_drag_effect(-1);
  blink::mojom::blink::FrameWidget* target = Target();
  if (!target) {
    return;
  }
  const gfx::PointF point = drag.point;
  auto operation = static_cast<ui::mojom::blink::DragOperation>(drag.effect);
  if (drop && operation != ui::mojom::blink::DragOperation::kNone) {
    target->DragTargetDrop(drag.data, point, point, drag.modifiers,
                           base::DoNothing());
  } else {
    if (drag.entered) {
      target->DragTargetDragLeave(point, point);
    }
    operation = ui::mojom::blink::DragOperation::kNone;
  }
  // The drop's handlers may have closed the page.
  if (blink::mojom::blink::FrameWidget* source = Target()) {
    source->DragSourceEndedAt(point, point, operation, base::DoNothing());
  }
  drag.data = blink::WebDragData();
}

void Start(blink::WebFrameWidgetImpl* widget,
           const blink::WebDragData& data,
           blink::DragOperationsMask allowed,
           const SkBitmap& image,
           const gfx::Vector2d& cursor_offset,
           const gfx::PointF& pointer) {
  Drag& drag = Current();
  const int id = drag.id + 1;
  drag = Drag();
  drag.widget = widget;
  drag.data = data;
  drag.allowed = allowed;
  drag.point = pointer;
  drag.active = true;
  drag.id = id;

  std::vector<uint8_t> pixels;
  int width = image.width();
  int height = image.height();
  if (width > 0 && height > 0 && width <= 4096 && height <= 4096) {
    pixels.resize(static_cast<size_t>(width) * height * 4);
    const SkImageInfo info = SkImageInfo::Make(
        width, height, kRGBA_8888_SkColorType, kUnpremul_SkAlphaType);
    if (!image.readPixels(info, pixels.data(), width * 4, 0, 0)) {
      width = height = 0;
    }
  } else {
    width = height = 0;
  }
  manganese_js_drag_started(pixels.data(), width, height, cursor_offset.x(),
                            cursor_offset.y());
  Timer().Start(FROM_HERE, kRepeat, base::BindRepeating(&Over));
  // The pointer is where it was when the drag began, until it moves again.
  // Not from within the event that started it.
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&Enter, id));
}

// Input that the widget ignores while a drag runs.
void Input(blink::WebFrameWidgetImpl* widget,
           const blink::WebInputEvent& event) {
  using Type = blink::WebInputEvent::Type;
  Drag& drag = Current();
  if (!drag.active || drag.widget.Get() != widget) {
    return;
  }
  if (blink::WebInputEvent::IsMouseEventType(event.GetType())) {
    const auto& mouse = static_cast<const blink::WebMouseEvent&>(event);
    drag.modifiers =
        event.GetModifiers() | blink::WebInputEvent::kLeftButtonDown;
    if (event.GetType() == Type::kMouseUp) {
      drag.point = mouse.PositionInWidget();
      drag.modifiers = event.GetModifiers();
      End(/*drop=*/true);
    } else if (event.GetType() == Type::kMouseDown) {
      // The release was lost.
      End(/*drop=*/false);
    } else if (event.GetType() == Type::kMouseMove) {
      PageDragMove(mouse.PositionInWidget());
    }
  } else if (blink::WebInputEvent::IsKeyboardEventType(event.GetType())) {
    const auto& key = static_cast<const blink::WebKeyboardEvent&>(event);
    if (event.GetType() == Type::kRawKeyDown &&
        key.windows_key_code == ui::VKEY_ESCAPE) {
      End(/*drop=*/false);
      return;
    }
    // Ctrl, Shift and the like change what a drop does.
    drag.modifiers =
        event.GetModifiers() | blink::WebInputEvent::kLeftButtonDown;
    Over();
  }
}

}  // namespace

void InitializePageDrag() {
  blink::SetManganeseDragHandler({&Start, &Input});
}

bool PageDragActive() {
  return Current().active;
}

void PageDragMove(const gfx::PointF& point) {
  // The page hears of the drag first where it began.
  if (!Current().entered) {
    Over();
  }
  Current().point = point;
  Over();
}

void PageDragDrop(const gfx::PointF& point) {
  Current().point = point;
  End(/*drop=*/true);
}

void PageDragCancel(const gfx::PointF& point) {
  Current().point = point;
  End(/*drop=*/false);
}

}  // namespace manganese

extern "C" {

// The host lost the pointer.
EMSCRIPTEN_KEEPALIVE void manganese_page_drag_cancel() {
  manganese::PageDragCancel(manganese::Current().point);
}

}  // extern "C"
