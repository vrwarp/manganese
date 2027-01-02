// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/compositor_input.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <memory>
#include <utility>
#include <vector>

#include "base/compiler_specific.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/synchronization/lock.h"
#include "base/task/single_thread_task_runner.h"
#include "base/timer/timer.h"
#include "cc/input/input_handler.h"
#include "cc/input/touch_action.h"
#include "third_party/blink/public/common/input/web_coalesced_input_event.h"
#include "third_party/blink/public/common/input/web_gesture_event.h"
#include "third_party/blink/public/mojom/input/input_event_result.mojom-blink.h"
#include "third_party/blink/renderer/manganese/compositor.h"
#include "third_party/blink/renderer/manganese/touch_input.h"
#include "third_party/blink/renderer/platform/widget/input/input_handler_proxy.h"
#include "third_party/blink/renderer/platform/widget/input/widget_input_handler_manager.h"
#include "ui/events/blink/blink_event_util.h"
#include "ui/events/gesture_detection/filtered_gesture_provider.h"
#include "ui/events/gesture_detection/gesture_event_data.h"
#include "ui/events/gesture_detection/gesture_provider_config_helper.h"
#include "ui/events/gestures/fling_curve.h"
#include "ui/events/velocity_tracker/motion_event_generic.h"

// What came of the oldest event that the host has not heard of:
// CompositorInputFlags.
EM_JS(void, manganese_js_input_done, (int flags), {
  Module["host"]["inputDone"](flags);
});

namespace manganese {

namespace {

using Type = blink::WebInputEvent::Type;
using Action = ui::MotionEvent::Action;
using Target = scoped_refptr<blink::WidgetInputHandlerManager>;

base::Lock& TargetLock() {
  static base::NoDestructor<base::Lock> lock;
  return *lock;
}
Target& SharedTarget() {
  static base::NoDestructor<Target> target;
  return *target;
}
Target CurrentTarget() {
  base::AutoLock hold(TargetLock());
  return SharedTarget();
}

// Positions and distances are in the host's CSS pixels, by which gestures are
// told apart. What goes to the compositor is scaled to its own, the screen's.
class Scroller final : public ui::GestureProviderClient {
 public:
  static Scroller& Get() {
    static base::NoDestructor<Scroller> scroller;
    return *scroller;
  }

  void SetScale(float scale) { scale_ = scale; }

  int Touch(TouchKind kind, base::span<const double> data) {
    if (data.size() < kFields || kind == TouchKind::kHover) {
      return 0;
    }
    const int id = static_cast<int>(data[kId]);
    switch (kind) {
      case TouchKind::kDown:
        return Down(id, data);
      case TouchKind::kMove: {
        const bool here = here_;
        if (here) {
          Move(data);
        }
        return here ? kScrolledHere : 0;
      }
      case TouchKind::kUp:
      case TouchKind::kCancel: {
        const bool here = here_;
        if (here && !ids_.empty() && id == ids_[0]) {
          if (kind == TouchKind::kUp) {
            Set(data);
          }
          Recognize(*Event(kind == TouchKind::kUp ? Action::UP : Action::CANCEL,
                           Time(data[kTime])));
          here_ = false;
        }
        std::erase(ids_, id);
        return here ? kScrolledHere : 0;
      }
      case TouchKind::kHover:
        break;
    }
    return 0;
  }

  int Wheel(const gfx::PointF& point,
            const gfx::Vector2dF& distance,
            int modifiers) {
    const Target target = CurrentTarget();
    cc::InputHandler* handler = HandlerOf(target);
    if (!handler ||
        handler->HasBlockingWheelEventHandlerAt(
            gfx::ToRoundedPoint(gfx::ScalePoint(point, scale_)))) {
      End();
      return 0;
    }
    // One scroll for all of them, in what it began in, until it rests or the
    // pointer goes elsewhere.
    if (!wheeling_ || target != target_ || (point - wheel_point_).Length() > 10) {
      End();
      target_ = target;
      wheeling_ = true;
      wheel_point_ = point;
      blink::WebGestureEvent begin = Make(Type::kGestureScrollBegin, modifiers);
      begin.data.scroll_begin.delta_x_hint = -distance.x();
      begin.data.scroll_begin.delta_y_hint = -distance.y();
      begin.data.scroll_begin.delta_hint_units =
          ui::ScrollGranularity::kScrollByPrecisePixel;
      Send(begin);
    }
    blink::WebGestureEvent update = Make(Type::kGestureScrollUpdate, modifiers);
    update.data.scroll_update.delta_x = -distance.x();
    update.data.scroll_update.delta_y = -distance.y();
    update.data.scroll_update.delta_units =
        ui::ScrollGranularity::kScrollByPrecisePixel;
    Send(update);
    wheel_timer_.Start(FROM_HERE, base::Milliseconds(150),
                       base::BindOnce(&Scroller::End, base::Unretained(this)));
    return kScrolledHere;
  }

  bool FlingForFrame(base::TimeTicks time) {
    if (!fling_) {
      return false;
    }
    if (stuck_ || CurrentTarget() != target_) {
      End();
      return false;
    }
    gfx::Vector2dF delta;
    const bool more = fling_->ComputeScrollDeltaAtTime(time, &delta);
    if (!delta.IsZero()) {
      blink::WebGestureEvent update = Make(Type::kGestureScrollUpdate, 0);
      update.data.scroll_update.delta_x = delta.x();
      update.data.scroll_update.delta_y = delta.y();
      update.data.scroll_update.delta_units =
          ui::ScrollGranularity::kScrollByPrecisePixel;
      update.data.scroll_update.inertial_phase =
          blink::WebGestureEvent::InertialPhaseState::kMomentum;
      Send(update);
    }
    if (!more) {
      End();
    }
    return more;
  }

  // How often something scrolled since this was last asked.
  int TakeScrolled() { return std::exchange(scrolled_, 0); }
  // Of the touches, how many were for this, and for the main thread.
  const int* touches() const { return touches_.data(); }

  // ui::GestureProviderClient:
  void OnGestureEvent(const ui::GestureEventData& gesture) override {
    const blink::WebGestureEvent event =
        ui::CreateWebGestureEventFromGestureEventData(gesture);
    switch (event.GetType()) {
      case Type::kGestureScrollBegin: {
        // By how it sets out, and the hints are of the finger.
        const float x = event.data.scroll_begin.delta_x_hint;
        const float y = event.data.scroll_begin.delta_y_hint;
        if (!Allows(std::abs(x) > std::abs(y)
                        ? (x > 0 ? cc::TouchAction::kPanLeft
                                 : cc::TouchAction::kPanRight)
                        : (y > 0 ? cc::TouchAction::kPanUp
                                 : cc::TouchAction::kPanDown))) {
          break;
        }
        scrolling_ = true;
        touch_point_ = event.PositionInWidget();
        Send(event);
        break;
      }
      case Type::kGestureScrollUpdate:
        if (scrolling_) {
          blink::WebGestureEvent update = event;
          if (!Allows(cc::TouchAction::kPanX)) {
            update.data.scroll_update.delta_x = 0;
          }
          if (!Allows(cc::TouchAction::kPanY)) {
            update.data.scroll_update.delta_y = 0;
          }
          Send(update);
        }
        break;
      case Type::kGestureFlingStart:
        if (scrolling_) {
          stuck_ = false;
          fling_ = std::make_unique<ui::FlingCurve>(
              gfx::Vector2dF(Allows(cc::TouchAction::kPanX)
                                 ? event.data.fling_start.velocity_x
                                 : 0,
                             Allows(cc::TouchAction::kPanY)
                                 ? event.data.fling_start.velocity_y
                                 : 0),
              base::TimeTicks::Now());
          WantFrames();
        }
        break;
      case Type::kGestureScrollEnd:
      case Type::kGestureFlingCancel:
        End();
        break;
      default:
        break;  // The main thread recognizes the others, for the page.
    }
  }
  bool RequiresDoubleTapGestureEvents() const override { return false; }

 private:
  static cc::InputHandler* HandlerOf(const Target& target) {
    blink::InputHandlerProxy* proxy =
        target ? target->InputHandlerProxyOnInputThread() : nullptr;
    return proxy ? proxy->ManganeseInputHandler() : nullptr;
  }

  // Whether a touch there is none that the page may prevent from scrolling. Sets
  // what touch-action leaves of it.
  bool MayScroll(cc::InputHandler& handler, const gfx::PointF& point) {
    const gfx::Rect at(gfx::ToRoundedPoint(gfx::ScalePoint(point, scale_)),
                       gfx::Size(1, 1));
    if (handler.EventListenerTypeForTouchStartOrMoveAt(at, &allowed_) ==
        cc::InputHandler::TouchStartOrMoveEventListenerType::kNoHandler) {
      return true;
    }
    // The place is known for having a listener or a touch-action. Without any
    // listener that could prevent something, it is the latter.
    const cc::EventListenerProperties listeners =
        handler.GetEventListenerProperties(
            cc::EventListenerClass::kTouchStartOrMove);
    return listeners == cc::EventListenerProperties::kNone ||
           listeners == cc::EventListenerProperties::kPassive;
  }
  bool Allows(cc::TouchAction action) const {
    return (allowed_ & action) != cc::TouchAction::kNone;
  }

  int Down(int id, base::span<const double> sample) {
    int flags = 0;
    if (ids_.empty()) {
      flags = fling_ ? kStoppedFling : 0;
      End();
      target_ = CurrentTarget();
      cc::InputHandler* handler = HandlerOf(target_);
      allowed_ = cc::TouchAction::kAuto;
      here_ = handler && MayScroll(*handler, gfx::PointF(sample[kX], sample[kY]));
      ++touches_[here_ ? 0 : 1];
      if (here_) {
        Set(sample);
        Recognize(*Event(Action::DOWN, Time(sample[kTime])));
      }
    } else if (here_) {
      // Two fingers pinch: from here on it is the main thread's.
      Recognize(*Event(Action::CANCEL, Time(sample[kTime])));
      End();
      here_ = false;
    }
    if (std::ranges::find(ids_, id) == ids_.end()) {
      ids_.push_back(id);
    }
    return flags | (here_ ? kScrolledHere : 0);
  }

  void Move(base::span<const double> data) {
    std::unique_ptr<ui::MotionEventGeneric> event;
    std::vector<std::unique_ptr<ui::MotionEventGeneric>> earlier;
    for (size_t at = 0; at + kFields <= data.size(); at += kFields) {
      base::span<const double> sample = data.subspan(at, size_t{kFields});
      if (ids_.empty() || static_cast<int>(sample[kId]) != ids_[0]) {
        continue;
      }
      if (event) {
        earlier.push_back(std::move(event));
      }
      Set(sample);
      event = Event(Action::MOVE, Time(sample[kTime]));
    }
    if (!event) {
      return;
    }
    for (auto& one : earlier) {
      event->PushHistoricalEvent(std::move(one));
    }
    Recognize(*event);
  }

  void Set(base::span<const double> sample) {
    pointer_.id = 0;
    pointer_.tool_type = sample[kPen] ? ui::MotionEvent::ToolType::STYLUS
                                      : ui::MotionEvent::ToolType::FINGER;
    pointer_.x = pointer_.raw_x = sample[kX];
    pointer_.y = pointer_.raw_y = sample[kY];
    pointer_.touch_major = std::max(sample[kWidth], sample[kHeight]);
    pointer_.touch_minor = std::min(sample[kWidth], sample[kHeight]);
  }
  std::unique_ptr<ui::MotionEventGeneric> Event(Action action,
                                                base::TimeTicks time) {
    return std::make_unique<ui::MotionEventGeneric>(action, time, pointer_);
  }
  void Recognize(const ui::MotionEvent& event) {
    if (!provider_) {
      provider_ = base::MakeRefCounted<ui::FilteredGestureProvider>(
          ui::GetGestureProviderConfig(
              ui::GestureProviderConfigType::GENERIC_DESKTOP,
              base::SingleThreadTaskRunner::GetCurrentDefault()),
          this);
      provider_->SetDoubleTapSupportForPlatformEnabled(false);
      provider_->SetDoubleTapSupportForPageEnabled(false);
    }
    if (provider_->OnTouchEvent(event).succeeded) {
      // The page is not asked.
      provider_->OnTouchEventAck(event.GetUniqueEventId(), false, false);
    }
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

  blink::WebGestureEvent Make(Type type, int modifiers) const {
    blink::WebGestureEvent event(type, modifiers, base::TimeTicks::Now(),
                                 wheeling_
                                     ? blink::WebGestureDevice::kTouchpad
                                     : blink::WebGestureDevice::kTouchscreen);
    const gfx::PointF point = wheeling_ ? wheel_point_ : touch_point_;
    event.SetPositionInWidget(point);
    event.SetPositionInScreen(point);
    return event;
  }

  void Send(const blink::WebGestureEvent& event) {
    if (!HandlerOf(target_)) {
      return;  // Its page has gone.
    }
    std::unique_ptr<blink::WebInputEvent> scaled =
        ui::ScaleWebInputEvent(event, scale_);
    target_->DispatchEvent(
        std::make_unique<blink::WebCoalescedInputEvent>(
            scaled ? std::move(scaled) : event.Clone(), ui::LatencyInfo()),
        base::BindOnce(&Scroller::Done, weak_factory_.GetWeakPtr(),
                       event.GetType()));
  }
  void Done(Type type,
            blink::mojom::blink::InputEventResultSource,
            const ui::LatencyInfo&,
            blink::mojom::blink::InputEventResultState state,
            blink::mojom::blink::DidOverscrollParamsPtr,
            blink::mojom::blink::TouchActionOptionalPtr) {
    // A fling that reached the end.
    stuck_ = type == Type::kGestureScrollUpdate &&
             state != blink::mojom::blink::InputEventResultState::kConsumed;
    if (type == Type::kGestureScrollUpdate && !stuck_) {
      ++scrolled_;
    }
  }

  void End() {
    wheel_timer_.Stop();
    const bool was_scrolling = scrolling_ || wheeling_;
    blink::WebGestureEvent end = Make(Type::kGestureScrollEnd, 0);
    if (fling_) {
      end.data.scroll_end.inertial_phase =
          blink::WebGestureEvent::InertialPhaseState::kMomentum;
    }
    fling_ = nullptr;
    scrolling_ = false;
    wheeling_ = false;
    if (was_scrolling) {
      Send(end);
    }
  }

  float scale_ = 1;  // Of the screen's pixels to CSS pixels.
  Target target_;  // Of what is going on now.
  scoped_refptr<ui::FilteredGestureProvider> provider_;
  std::vector<int> ids_;  // The host's, of what touches.
  ui::PointerProperties pointer_;  // The first of them.
  bool here_ = false;  // The touch is for this, and not for the main thread.
  bool scrolling_ = false;
  gfx::PointF touch_point_;
  base::TimeTicks origin_;
  base::TimeTicks last_time_;
  std::unique_ptr<ui::FlingCurve> fling_;
  bool stuck_ = false;
  int scrolled_ = 0;
  std::array<int, 2> touches_ = {};
  cc::TouchAction allowed_ = cc::TouchAction::kAuto;
  bool wheeling_ = false;
  gfx::PointF wheel_point_;
  base::OneShotTimer wheel_timer_;
  base::WeakPtrFactory<Scroller> weak_factory_{this};
};

}  // namespace

void SetInputTarget(Target target) {
  base::AutoLock hold(TargetLock());
  SharedTarget().swap(target);
}

bool ScrollForFrame(base::TimeTicks time) {
  return Scroller::Get().FlingForFrame(time);
}

}  // namespace manganese

extern "C" {

// For the timing report.
EMSCRIPTEN_KEEPALIVE int manganese_scrolled() {
  return manganese::Scroller::Get().TakeScrolled();
}
EMSCRIPTEN_KEEPALIVE const int* manganese_touches() {
  return manganese::Scroller::Get().touches();
}

// On the compositor's thread. Touches come as to manganese_touch(). For a wheel
// `kind` is 5, and `data` has a position, a distance and modifiers. The answer
// is a call of manganese_js_input_done(), in the order of the events.
EMSCRIPTEN_KEEPALIVE void manganese_compositor_input(int kind,
                                                     const double* data,
                                                     int count,
                                                     float scale) {
  // SAFETY: the host passes a buffer it allocated with this many numbers.
  base::span<const double> values =
      UNSAFE_BUFFERS(base::span(data, static_cast<size_t>(count)));
  // As a task: the host may call while another is suspended.
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE,
      base::BindOnce(
          [](int kind, std::vector<double> data, float scale) {
            auto& scroller = manganese::Scroller::Get();
            scroller.SetScale(scale);
            int flags = 0;
            if (kind != 5) {
              flags = scroller.Touch(static_cast<manganese::TouchKind>(kind),
                                     data);
            } else if (data.size() == 5) {
              flags = scroller.Wheel(gfx::PointF(data[0], data[1]),
                                     gfx::Vector2dF(data[2], data[3]),
                                     static_cast<int>(data[4]));
            }
            manganese_js_input_done(flags);
          },
          kind, std::vector<double>(values.begin(), values.end()), scale));
}

}  // extern "C"
