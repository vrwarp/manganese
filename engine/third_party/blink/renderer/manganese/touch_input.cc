// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/touch_input.h"

#include <emscripten/emscripten.h>
#include <stdint.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <memory>
#include <optional>
#include <utility>
#include <vector>

#include "base/compiler_specific.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/no_destructor.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "cc/input/scroll_snap_data.h"
#include "cc/input/snap_selection_strategy.h"
#include "cc/input/touch_action.h"
#include "third_party/blink/public/common/input/web_coalesced_input_event.h"
#include "third_party/blink/public/common/input/web_gesture_event.h"
#include "third_party/blink/public/common/input/web_mouse_event.h"
#include "third_party/blink/public/common/input/web_touch_event.h"
#include "third_party/blink/public/common/web_preferences/web_preferences.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/exported/web_view_impl.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/local_frame_view.h"
#include "third_party/blink/renderer/core/frame/visual_viewport.h"
#include "third_party/blink/renderer/core/frame/web_frame_widget_impl.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/html/html_frame_owner_element.h"
#include "third_party/blink/renderer/core/input/event_handler.h"
#include "third_party/blink/renderer/core/layout/hit_test_result.h"
#include "third_party/blink/renderer/core/layout/layout_box.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/core/paint/paint_layer_scrollable_area.h"
#include "third_party/blink/renderer/manganese/compositor_input.h"
#include "third_party/blink/renderer/manganese/page_drag.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "ui/events/blink/blink_event_util.h"
#include "ui/events/gesture_detection/filtered_gesture_provider.h"
#include "ui/events/gesture_detection/gesture_event_data.h"
#include "ui/events/gesture_detection/gesture_provider_config_helper.h"
#include "ui/events/gestures/fling_curve.h"
#include "ui/events/velocity_tracker/motion_event_generic.h"

// The engine's pinch zoom, in Blink's pixels.
extern "C" void manganese_fingers_pinch(bool on);
extern "C" void manganese_pinch(float x,
                                float y,
                                float dx,
                                float dy,
                                float factor);

namespace manganese {

namespace {

using Type = blink::WebInputEvent::Type;
using Action = ui::MotionEvent::Action;
using cc::TouchAction;

// The ids a velocity tracker can keep apart.
constexpr int kMaxPointers = 16;

struct Configuration {
  int max_touch_points = 0;
  bool primary_coarse = false;
  bool any_coarse = false;
  bool any_fine = true;
  bool hover = true;
};

Configuration& Config() {
  static Configuration config;
  return config;
}

// Hit testing needs layout; without a compositor nothing else ensures it.
blink::WebFrameWidgetImpl* LaidOutWidget() {
  blink::WebViewImpl* view = ActiveView();
  if (!view) {
    return nullptr;
  }
  blink::WebFrameWidgetImpl* widget = view->MainFrameImpl()->FrameWidgetImpl();
  widget->UpdateLifecycle(blink::WebLifecycleUpdate::kLayout,
                          blink::DocumentUpdateReason::kInput);
  return widget;
}

// What is scrolling: a box, or a frame's view.
struct Scroller {
  blink::WeakPersistent<blink::Node> box;
  blink::WeakPersistent<blink::LocalFrame> frame;

  blink::ScrollableArea* Area() const {
    if (box) {
      auto* layout =
          blink::DynamicTo<blink::LayoutBox>(box->GetLayoutObject());
      return layout ? layout->GetScrollableArea() : nullptr;
    }
    return frame && frame->View() ? frame->View()->GetScrollableArea()
                                  : nullptr;
  }
};

bool CanScroll(blink::ScrollableArea* area, const gfx::Vector2dF& delta) {
  const blink::ScrollOffset offset = area->GetScrollOffset();
  return area->ClampScrollOffset(offset + delta) != offset;
}

bool Scroll(blink::ScrollableArea* area, const gfx::Vector2dF& delta) {
  const blink::ScrollOffset before = area->GetScrollOffset();
  area->SetScrollOffset(area->ClampScrollOffset(before + delta),
                        blink::mojom::blink::ScrollType::kUser,
                        cc::ScrollSourceType::kNone);
  return area->GetScrollOffset() != before;
}

// The box under `point` (in the viewport, in Blink's pixels) that a scroll that
// starts along `delta` moves: the nearest that can, going out of frames into
// the ones around them.
Scroller FindScroller(const gfx::PointF& point, const gfx::Vector2dF& delta) {
  blink::WebViewImpl* view = ActiveView();
  blink::LocalFrame* frame = view->MainFrameImpl()->GetFrame();
  const blink::VisualViewport& viewport = view->GetPage()->GetVisualViewport();
  const blink::HitTestLocation location(frame->View()->ConvertFromRootFrame(
      gfx::ToFlooredPoint(viewport.ViewportToRootFrame(point))));
  const blink::HitTestResult result =
      frame->GetEventHandler().HitTestResultAtLocation(
          location, blink::HitTestRequest::kReadOnly |
                        blink::HitTestRequest::kActive |
                        blink::HitTestRequest::kAllowChildFrameContent);
  blink::LayoutObject* object =
      result.InnerNode() ? result.InnerNode()->GetLayoutObject() : nullptr;
  const bool horizontal = std::abs(delta.x()) > std::abs(delta.y());
  while (object) {
    auto* box = blink::DynamicTo<blink::LayoutBox>(object);
    if (box && box->GetScrollableArea() && box->IsUserScrollable() &&
        box->GetNode() && !box->GetNode()->IsDocumentNode()) {
      if (CanScroll(box->GetScrollableArea(), delta)) {
        return {box->GetNode(), nullptr};
      }
      // overscroll-behavior keeps a scroll at the end of a box from moving
      // what is around it.
      const blink::EOverscrollBehavior behavior =
          horizontal ? box->StyleRef().OverscrollBehaviorX()
                     : box->StyleRef().OverscrollBehaviorY();
      if (behavior != blink::EOverscrollBehavior::kAuto) {
        return {box->GetNode(), nullptr};
      }
    }
    if (object->Parent()) {
      object = object->Parent();
      continue;
    }
    blink::LocalFrame* inner = object->GetFrame();
    if (inner == frame) {
      break;
    }
    if (inner->View() &&
        CanScroll(inner->View()->GetScrollableArea(), delta)) {
      return {nullptr, inner};
    }
    auto* owner =
        blink::DynamicTo<blink::HTMLFrameOwnerElement>(inner->Owner());
    object = owner ? owner->GetLayoutObject() : nullptr;
  }
  return {nullptr, frame};
}

class Touch final : public ui::GestureProviderClient {
 public:
  static Touch& Get() {
    static base::NoDestructor<Touch> touch;
    return *touch;
  }

  // Returns whether a tap was made of it.
  // `flags` are CompositorInputFlags.
  bool Handle(TouchKind kind,
              base::span<const double> data,
              float scale,
              int flags) {
    scale_ = scale;
    scrolled_elsewhere_ = flags & kScrolledHere;
    tapped_ = false;
    if (data.size() < kFields) {
      return false;
    }
    switch (kind) {
      case TouchKind::kDown:
        Down(data);
        stopping_fling_ |= !!(flags & kStoppedFling);
        break;
      case TouchKind::kMove:
        Move(data);
        break;
      case TouchKind::kUp:
      case TouchKind::kCancel:
        Lift(data, kind == TouchKind::kCancel);
        break;
      case TouchKind::kHover:
        Hover(data);
        break;
    }
    return tapped_;
  }

  // Ends every touch and fling, as when the browser takes them over.
  void CancelAll() {
    while (!pointers_.empty()) {
      const Pointer& pointer = pointers_.back();
      std::array<double, kFields> sample = {};
      sample[kId] = pointer.host_id;
      sample[kPen] =
          pointer.properties.tool_type == ui::MotionEvent::ToolType::STYLUS;
      sample[kX] = pointer.properties.x;
      sample[kY] = pointer.properties.y;
      sample[kTime] = (last_time_ - origin_).InMillisecondsF();
      const size_t count = pointers_.size();
      Lift(sample, /*cancel=*/true);
      CHECK_LT(pointers_.size(), count);
    }
    EndFling();
    scroller_ = Scroller();
  }

  // ui::GestureProviderClient:
  void OnGestureEvent(const ui::GestureEventData& gesture) override;
  bool RequiresDoubleTapGestureEvents() const override { return false; }

 private:
  struct Pointer {
    int host_id = 0;
    ui::PointerProperties properties;
  };

  void MakeProvider() {
    if (provider_) {
      return;
    }
    const auto runner = base::SingleThreadTaskRunner::GetCurrentDefault();
    ui::GestureProvider::Config config = ui::GetGestureProviderConfig(
        ui::GestureProviderConfigType::GENERIC_DESKTOP, runner);
    // Else fingers that start close together do not zoom until they are well
    // apart.
    config.scale_gesture_detector_config.min_scaling_span = 2 * kDragSlop;
    config.scale_gesture_detector_config.span_slop = 2 * kDragSlop;
    provider_ =
        base::MakeRefCounted<ui::FilteredGestureProvider>(config, this);
    // As on a desktop: a tap clicks at once, and two are a double click.
    provider_->SetDoubleTapSupportForPlatformEnabled(false);
    provider_->SetDoubleTapSupportForPageEnabled(false);
    provider_->SetMultiTouchZoomSupportEnabled(true);
  }

  int Find(int host_id) const {
    for (size_t i = 0; i < pointers_.size(); ++i) {
      if (pointers_[i].host_id == host_id) {
        return static_cast<int>(i);
      }
    }
    return -1;
  }

  base::TimeTicks Time(double host_ms) {
    const base::TimeTicks now = base::TimeTicks::Now();
    base::TimeTicks time = origin_ + base::Milliseconds(host_ms);
    // The clocks are the same but for a little. A touch may be long past: a busy
    // page gets many at once, and how fast they were must not come from that.
    if (time > now || now - time > base::Minutes(1)) {
      origin_ = now - base::Milliseconds(host_ms);
      time = now;
    }
    last_time_ = std::max(time, last_time_);
    return last_time_;
  }

  static void Set(ui::PointerProperties& properties,
                  base::span<const double> sample) {
    properties.tool_type = sample[kPen] ? ui::MotionEvent::ToolType::STYLUS
                                        : ui::MotionEvent::ToolType::FINGER;
    properties.x = properties.raw_x = sample[kX];
    properties.y = properties.raw_y = sample[kY];
    properties.pressure = sample[kPressure];
    properties.tilt_x = sample[kTiltX];
    properties.tilt_y = sample[kTiltY];
    properties.twist = sample[kTwist];
    properties.touch_major = std::max(sample[kWidth], sample[kHeight]);
    properties.touch_minor = std::min(sample[kWidth], sample[kHeight]);
    // Radians, of the major axis from vertical.
    properties.orientation =
        sample[kWidth] > sample[kHeight] ? static_cast<float>(M_PI_2) : 0;
  }

  std::unique_ptr<ui::MotionEventGeneric> Snapshot(Action action,
                                                   base::TimeTicks time) {
    auto event = std::make_unique<ui::MotionEventGeneric>(
        action, time, pointers_[0].properties);
    for (size_t i = 1; i < pointers_.size(); ++i) {
      event->PushPointer(pointers_[i].properties);
    }
    return event;
  }

  void Down(base::span<const double> sample) {
    MakeProvider();
    const int host_id = static_cast<int>(sample[kId]);
    if (Find(host_id) >= 0 || pointers_.size() >= kMaxPointers ||
        !ActiveView()) {
      return;
    }
    if (pointers_.empty()) {
      // A touch stops a fling, and does nothing else.
      stopping_fling_ = fling_timer_.IsRunning();
      EndFling();
      touch_action_.reset();
      StopPinching();
      scrolling_ = false;
      dragging_ = false;
    }
    Pointer pointer;
    pointer.host_id = host_id;
    int id = 0;
    while (std::ranges::any_of(
        pointers_, [&](const Pointer& p) { return p.properties.id == id; })) {
      ++id;
    }
    pointer.properties.id = id;
    Set(pointer.properties, sample);
    pointers_.push_back(pointer);
    if (dragging_) {
      return;
    }
    auto event = Snapshot(
        pointers_.size() == 1 ? Action::DOWN : Action::POINTER_DOWN,
        Time(sample[kTime]));
    event->set_action_index(pointers_.size() - 1);
    moved_ = false;
    Dispatch(*event, {});
  }

  void Move(base::span<const double> data) {
    if (pointers_.empty()) {
      return;
    }
    // Several samples of one frame make one event with a history.
    std::vector<std::unique_ptr<ui::MotionEventGeneric>> events;
    for (size_t at = 0; at + kFields <= data.size(); at += kFields) {
      base::span<const double> sample = data.subspan(at, size_t{kFields});
      const int i = Find(static_cast<int>(sample[kId]));
      if (i < 0) {
        continue;
      }
      Set(pointers_[i].properties, sample);
      events.push_back(Snapshot(Action::MOVE, Time(sample[kTime])));
    }
    if (events.empty()) {
      return;
    }
    if (dragging_) {
      if (PageDragActive()) {
        PageDragMove(Scaled(events.back()->pointer(0)));
      }
      return;
    }
    std::unique_ptr<ui::MotionEventGeneric> last = std::move(events.back());
    events.pop_back();
    for (auto& event : events) {
      last->PushHistoricalEvent(event->Clone());
    }
    const bool first_move = !moved_;
    moved_ = true;
    Dispatch(*last, events, first_move);
  }

  void Lift(base::span<const double> sample, bool cancel) {
    const int i = Find(static_cast<int>(sample[kId]));
    if (i < 0) {
      return;
    }
    // A release has no pressure or size of its own, and a cancel may say
    // nothing of where the pointer was: the last ones stand.
    if (!cancel) {
      ui::PointerProperties& last = pointers_[i].properties;
      last.x = last.raw_x = sample[kX];
      last.y = last.raw_y = sample[kY];
    }
    const base::TimeTicks time = Time(sample[kTime]);
    if (dragging_) {
      if (i == 0 && PageDragActive()) {
        const gfx::PointF point = Scaled(pointers_[0].properties);
        // One that stayed put is not a drop: it asks for a menu.
        const bool stayed =
            (point - drag_start_).Length() <= kDragSlop * scale_;
        if (cancel || stayed) {
          PageDragCancel(point);
        } else {
          PageDragDrop(point);
        }
      }
      pointers_.erase(pointers_.begin() + i);
      return;
    }
    if (cancel) {
      auto event = Snapshot(Action::CANCEL, time);
      Dispatch(*event, {});
      pointers_.clear();
      return;
    }
    auto event = Snapshot(
        pointers_.size() == 1 ? Action::UP : Action::POINTER_UP, time);
    event->set_action_index(i);
    Dispatch(*event, {});
    // Dispatching may have reset the state.
    const int still = Find(static_cast<int>(sample[kId]));
    if (still >= 0) {
      pointers_.erase(pointers_.begin() + still);
    }
    if (pointers_.size() < 2) {
      StopPinching();
    }
  }

  // A pen held over the screen moves the pointer.
  void Hover(base::span<const double> sample) {
    blink::WebFrameWidgetImpl* widget = LaidOutWidget();
    if (!widget || !pointers_.empty()) {
      return;
    }
    blink::WebMouseEvent event(Type::kMouseMove, 0, base::TimeTicks::Now());
    event.pointer_type = blink::WebPointerProperties::PointerType::kPen;
    // The pointer that will touch, which Blink is to know as the same one.
    event.id = 0;
    event.tilt_x = sample[kTiltX];
    event.tilt_y = sample[kTiltY];
    event.SetPositionInWidget(sample[kX] * scale_, sample[kY] * scale_);
    event.SetPositionInScreen(sample[kX] * scale_, sample[kY] * scale_);
    widget->HandleInputEvent(
        blink::WebCoalescedInputEvent(event, ui::LatencyInfo()));
  }

  gfx::PointF Scaled(const ui::PointerProperties& properties) const {
    return gfx::PointF(properties.x * scale_, properties.y * scale_);
  }

  // The event with its positions in Blink's pixels.
  std::unique_ptr<blink::WebInputEvent> Scaled(
      const blink::WebInputEvent& event) const {
    std::unique_ptr<blink::WebInputEvent> scaled =
        ui::ScaleWebInputEvent(event, scale_);
    return scaled ? std::move(scaled) : event.Clone();
  }

  blink::WebTouchEvent ToWeb(const ui::MotionEvent& event, bool moved) {
    return ui::CreateWebTouchEventFromMotionEvent(event, moved,
                                                  /*hovering=*/false);
  }

  // Sends Blink a touch event, and returns whether the page took it.
  bool SendToPage(const blink::WebInputEvent& event,
                  std::vector<std::unique_ptr<blink::WebInputEvent>> history) {
    blink::WebFrameWidgetImpl* widget = LaidOutWidget();
    if (!widget) {
      return false;
    }
    blink::WebCoalescedInputEvent coalesced(Scaled(event), ui::LatencyInfo());
    for (const auto& earlier : history) {
      coalesced.AddCoalescedEvent(*Scaled(*earlier));
    }
    // What getCoalescedEvents() gives ends with the event itself.
    if (!history.empty()) {
      coalesced.AddCoalescedEvent(coalesced.Event());
    }
    bool consumed = false;
    widget->ProcessInputEventSynchronouslyForTesting(
        coalesced,
        base::BindOnce(
            [](Touch* self, bool* consumed,
               blink::mojom::InputEventResultState state,
               const ui::LatencyInfo&,
               std::unique_ptr<blink::InputHandlerProxy::DidOverscrollParams>,
               std::optional<TouchAction> action) {
              *consumed =
                  state == blink::mojom::InputEventResultState::kConsumed;
              if (action) {
                // Every finger's element has its say.
                self->touch_action_ =
                    self->touch_action_.value_or(TouchAction::kAuto) & *action;
              }
            },
            base::Unretained(this), &consumed));
    return consumed;
  }

  void Dispatch(const ui::MotionEvent& event,
                const std::vector<std::unique_ptr<ui::MotionEventGeneric>>&
                    earlier,
                bool first_move = false) {
    const auto result = provider_->OnTouchEvent(event);
    if (!result.succeeded) {
      return;
    }
    blink::WebTouchEvent web = ToWeb(event, result.moved_beyond_slop_region);
    web.touch_start_or_first_touch_move =
        web.GetType() == Type::kTouchStart || first_move;
    // As in Chrome, once the page scrolls it can no longer stop that.
    const bool blocking = !scrolling_ && web.GetType() != Type::kTouchCancel;
    web.dispatch_type =
        blocking ? blink::WebInputEvent::DispatchType::kBlocking
                 : blink::WebInputEvent::DispatchType::kEventNonBlocking;
    std::vector<std::unique_ptr<blink::WebInputEvent>> history;
    for (const auto& one : earlier) {
      auto old = std::make_unique<blink::WebTouchEvent>(
          ToWeb(*one, result.moved_beyond_slop_region));
      old->dispatch_type = web.dispatch_type;
      history.push_back(std::move(old));
    }
    const uint32_t id = web.unique_touch_event_id;
    const bool consumed = SendToPage(web, std::move(history));
    provider_->OnTouchEventAck(id, consumed && blocking, blocking);
  }

  void StopPinching() {
    if (std::exchange(pinching_, false)) {
      manganese_fingers_pinch(false);
    }
  }

  void Gesture(const blink::WebGestureEvent& event) {
    if (blink::WebFrameWidgetImpl* widget = LaidOutWidget()) {
      widget->ProcessInputEventSynchronouslyForTesting(
          blink::WebCoalescedInputEvent(Scaled(event), ui::LatencyInfo()),
          base::DoNothing());
      DragMayHaveStarted();
    }
  }

  // A long press may have picked something up. The page hears no more of the
  // touch, and the rest of it moves the drag.
  void DragMayHaveStarted() {
    if (dragging_ || pointers_.empty() || !PageDragActive()) {
      return;
    }
    dragging_ = true;
    drag_start_ = Scaled(pointers_[0].properties);
    PageDragMove(drag_start_);
    // Not from within the recognizer.
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&Touch::CancelForDrag,
                                  base::Unretained(this)));
  }

  void CancelForDrag() {
    if (pointers_.empty()) {
      return;
    }
    auto event = Snapshot(Action::CANCEL, std::max(last_time_,
                                                   base::TimeTicks::Now()));
    if (provider_->OnTouchEvent(*event).succeeded) {
      blink::WebTouchEvent web = ToWeb(*event, true);
      web.dispatch_type =
          blink::WebInputEvent::DispatchType::kEventNonBlocking;
      const uint32_t id = web.unique_touch_event_id;
      SendToPage(web, {});
      provider_->OnTouchEventAck(id, false, false);
    }
  }

  bool Allows(TouchAction action) const {
    return (touch_action_.value_or(TouchAction::kAuto) & action) !=
           TouchAction::kNone;
  }

  // What touch-action leaves of a scroll by `delta`.
  gfx::Vector2dF Filter(gfx::Vector2dF delta) const {
    if (!Allows(TouchAction::kPanX)) {
      delta.set_x(0);
    }
    if (!Allows(TouchAction::kPanY)) {
      delta.set_y(0);
    }
    return delta;
  }

  // From the recognizer's pixels to scroll offsets.
  gfx::Vector2dF ToScroll(float x, float y) const {
    blink::WebViewImpl* view = ActiveView();
    const float zoom =
        view ? view->GetPage()->GetVisualViewport().Scale() : 1.f;
    return gfx::Vector2dF(x * scale_ / zoom, y * scale_ / zoom);
  }

  void ScrollBegin(const gfx::PointF& point, gfx::Vector2dF hint) {
    // Which ways the touch can go is settled here, by how it set out.
    const bool horizontal = std::abs(hint.x()) > std::abs(hint.y());
    const bool allowed =
        horizontal ? Allows(hint.x() > 0 ? TouchAction::kPanRight
                                         : TouchAction::kPanLeft)
                   : Allows(hint.y() > 0 ? TouchAction::kPanDown
                                         : TouchAction::kPanUp);
    scroll_refused_ = !allowed;
    if (!allowed || !LaidOutWidget()) {
      return;
    }
    scroller_ = FindScroller(point, Filter(hint));
    // Where nothing scrolls that way at all, the page keeps its pointer events.
    blink::ScrollableArea* area = scroller_.Area();
    const gfx::Vector2dF far = horizontal ? gfx::Vector2dF(1e7, 0)
                                          : gfx::Vector2dF(0, 1e7);
    if (!area || (!CanScroll(area, far) && !CanScroll(area, -far))) {
      scroll_refused_ = true;
      return;
    }
    scrolling_ = true;
    // Ends the page's pointer events, as when a browser takes over.
    blink::WebTouchEvent started(Type::kTouchScrollStarted, 0,
                                 base::TimeTicks::Now());
    SendToPage(started, {});
  }

  void ScrollBy(const gfx::Vector2dF& delta) {
    if (!scrolling_ || scroll_refused_ || scrolled_elsewhere_ ||
        !LaidOutWidget()) {
      return;
    }
    if (blink::ScrollableArea* area = scroller_.Area()) {
      Scroll(area, Filter(delta));
    }
  }

  void ScrollEnd() {
    if (scrolling_ && !scrolled_elsewhere_ && LaidOutWidget()) {
      if (blink::ScrollableArea* area = scroller_.Area()) {
        area->SnapAtCurrentPosition(true, true,
                                    cc::ScrollSourceType::kNone);
      }
    }
    scrolling_ = false;
  }

  void Fling(const gfx::Vector2dF& velocity) {
    if (scrolled_elsewhere_) {
      scrolling_ = false;
      return;
    }
    if (!scrolling_ || scroll_refused_ || !LaidOutWidget()) {
      return;
    }
    blink::ScrollableArea* area = scroller_.Area();
    if (!area) {
      return;
    }
    // The curve is of the finger's motion, in the recognizer's pixels.
    fling_ = std::make_unique<ui::FlingCurve>(velocity,
                                              base::TimeTicks::Now());
    // Where the content snaps, go to the snap point that the fling leads to.
    gfx::Vector2dF offset;
    gfx::Vector2dF unused;
    ui::FlingCurve probe(velocity, base::TimeTicks());
    probe.ComputeScrollOffset(base::TimeTicks() + base::Seconds(10), &offset,
                              &unused);
    const gfx::Vector2dF distance = Filter(ToScroll(-offset.x(), -offset.y()));
    // Onward from here, as in a compositor, and not back to where it began.
    const std::optional<cc::SnapPositionData> snap = area->GetSnapPosition(
        *cc::SnapSelectionStrategy::CreateForDisplacement(
            area->ScrollPosition(), distance,
            /*use_fractional_offsets=*/true));
    if (snap && area->SnapForEndPosition(snap->position, true, true,
                                         cc::ScrollSourceType::kNone)) {
      scrolling_ = false;
      fling_ = nullptr;
      return;
    }
    fling_timer_.Start(FROM_HERE, base::Milliseconds(8),
                       base::BindRepeating(&Touch::FlingStep,
                                           base::Unretained(this)));
  }

  void FlingStep() {
    // One step for a frame: the timer only sets how soon after it.
    const base::TimeTicks now = base::TimeTicks::Now();
    if (now - last_step_ < base::Milliseconds(14)) {
      return;
    }
    last_step_ = now;
    gfx::Vector2dF delta;
    const bool more = fling_->ComputeScrollDeltaAtTime(now, &delta);
    blink::ScrollableArea* area =
        LaidOutWidget() ? scroller_.Area() : nullptr;
    const gfx::Vector2dF scroll =
        Filter(ToScroll(-delta.x(), -delta.y()));
    const bool moved = area && (scroll.IsZero() || Scroll(area, scroll));
    if (!more || !moved) {
      EndFling();
    }
  }

  void EndFling() {
    if (!fling_timer_.IsRunning()) {
      return;
    }
    fling_timer_.Stop();
    fling_ = nullptr;
    scrolling_ = false;
  }

  static constexpr float kDragSlop = 8;

  scoped_refptr<ui::FilteredGestureProvider> provider_;
  std::vector<Pointer> pointers_;
  float scale_ = 1;
  base::TimeTicks origin_;
  base::TimeTicks last_time_;
  std::optional<TouchAction> touch_action_;
  bool moved_ = false;
  bool tapped_ = false;
  bool scrolling_ = false;
  bool scroll_refused_ = false;
  bool scrolled_elsewhere_ = false;  // By the compositor: compositor_input.h.
  bool pinching_ = false;
  gfx::PointF pinch_center_;
  bool stopping_fling_ = false;
  bool dragging_ = false;
  gfx::PointF drag_start_;
  Scroller scroller_;
  std::unique_ptr<ui::FlingCurve> fling_;
  base::RepeatingTimer fling_timer_;
  base::TimeTicks last_step_;
};

void Touch::OnGestureEvent(const ui::GestureEventData& gesture) {
  const blink::WebGestureEvent event =
      ui::CreateWebGestureEventFromGestureEventData(gesture);
  const gfx::PointF at(gesture.x, gesture.y);
  const gfx::PointF point(at.x() * scale_, at.y() * scale_);
  switch (event.GetType()) {
    case Type::kGestureScrollBegin:
      // The hints are of the finger's motion: the scroll goes the other way.
      ScrollBegin(point,
                  gfx::Vector2dF(-event.data.scroll_begin.delta_x_hint,
                                 -event.data.scroll_begin.delta_y_hint));
      break;
    case Type::kGestureScrollUpdate:
      // While two fingers zoom, their middle pans.
      if (!pinching_) {
        ScrollBy(ToScroll(-event.data.scroll_update.delta_x,
                          -event.data.scroll_update.delta_y));
      }
      break;
    case Type::kGestureScrollEnd:
      ScrollEnd();
      break;
    case Type::kGestureFlingStart:
      if (pinching_) {
        scrolling_ = false;
      } else {
        Fling(gfx::Vector2dF(event.data.fling_start.velocity_x,
                             event.data.fling_start.velocity_y));
      }
      break;
    case Type::kGestureFlingCancel:
      EndFling();
      break;
    case Type::kGesturePinchBegin:
      if (Allows(TouchAction::kPinchZoom)) {
        pinching_ = true;
        manganese_fingers_pinch(true);
        pinch_center_ = point;
      }
      break;
    case Type::kGesturePinchUpdate:
      if (pinching_) {
        manganese_pinch(point.x(), point.y(), point.x() - pinch_center_.x(),
                        point.y() - pinch_center_.y(),
                        event.data.pinch_update.scale);
        pinch_center_ = point;
      }
      break;
    case Type::kGesturePinchEnd:
      break;
    case Type::kGestureTapDown:
    case Type::kGestureShowPress:
    case Type::kGestureTapUnconfirmed:
    case Type::kGestureShortPress:
    case Type::kGestureTap:
    case Type::kGestureTapCancel:
    case Type::kGestureLongPress:
    case Type::kGestureLongTap:
    case Type::kGestureTwoFingerTap:
      if (stopping_fling_) {
        break;
      }
      if (event.GetType() == Type::kGestureTap) {
        tapped_ = true;
      }
      Gesture(event);
      break;
    default:
      break;
  }
}

}  // namespace

void CancelTouches() {
  Touch::Get().CancelAll();
  if (PageDragActive()) {
    PageDragCancel(gfx::PointF());  // A mouse's.
  }
}

void ApplyTouchPreferences(blink::web_pref::WebPreferences* preferences) {
  const Configuration& config = Config();
  if (!config.max_touch_points) {
    return;
  }
  preferences->pointer_events_max_touch_points = config.max_touch_points;
  preferences->touch_event_feature_detection_enabled = true;
  // mojom::PointerType and HoverType: 1 none, 2 coarse or hover, 4 fine.
  preferences->available_pointer_types =
      (config.any_coarse ? 2 : 0) | (config.any_fine ? 4 : 0);
  preferences->primary_pointer_type =
      config.primary_coarse ? blink::mojom::PointerType::kPointerCoarseType
                            : blink::mojom::PointerType::kPointerFineType;
  preferences->available_hover_types = config.hover ? 2 : 1;
  preferences->primary_hover_type = config.hover
                                        ? blink::mojom::HoverType::kHoverHoverType
                                        : blink::mojom::HoverType::kHoverNone;
  // As in a desktop Chromium with a touch screen: a long press picks up what
  // can be dragged, and asks for its menu if it is let go where it was.
  preferences->touch_drag_drop_enabled = true;
  preferences->touch_dragend_context_menu = true;
}

}  // namespace manganese

extern "C" {

// Before manganese_start(), on a host with a touch screen.
EMSCRIPTEN_KEEPALIVE void manganese_touch_configure(int max_touch_points,
                                                    int primary_coarse,
                                                    int any_coarse,
                                                    int any_fine,
                                                    int hover) {
  manganese::Config() = {max_touch_points, !!primary_coarse, !!any_coarse,
                         !!any_fine, !!hover};
}

// `kind`: 0 down, 1 move, 2 up, 3 cancel, 4 pen hover. `data` holds `count`
// samples of manganese::kFields doubles, with positions in CSS pixels, which
// `scale` makes Blink's. `flags` say what the compositor's thread did with it:
// see compositor_input.h. Returns 1 if the touch made a tap.
EMSCRIPTEN_KEEPALIVE int manganese_touch(int kind,
                                         const double* data,
                                         int count,
                                         float scale,
                                         int flags) {
  // SAFETY: the host passes a buffer it allocated with this many samples.
  return manganese::Touch::Get().Handle(
      static_cast<manganese::TouchKind>(kind),
      UNSAFE_BUFFERS(base::span(
          data, static_cast<size_t>(count) * manganese::kFields)),
      scale, flags);
}

}  // extern "C"
