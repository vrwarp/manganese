// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The thin embedder, driven by its host's event loop. There is no browser
// process (frame_client.h does what it would), and no compositor: each frame is
// recorded by Blink and drawn with WebGPU, or into a bitmap if the host has no
// GPU.

#include <algorithm>
#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <malloc.h>
#include <stdint.h>

#include "manganese/translator/translated-code.h"
#include "base/timer/timer.h"
#include "base/memory/discardable_memory_allocator.h"
#include "base/containers/span.h"
#include "base/no_destructor.h"
#include "base/run_loop.h"
#include "cc/trees/layer_tree_host.h"
#include "cc/paint/paint_recorder.h"
#include "cc/paint/skia_paint_canvas.h"
#include "partition_alloc/manganese_page_pool.h"
#include "third_party/blink/public/common/input/web_coalesced_input_event.h"
#include "third_party/blink/public/common/input/web_keyboard_event.h"
#include "third_party/blink/public/common/input/web_mouse_event.h"
#include "third_party/blink/public/common/input/web_mouse_wheel_event.h"
#include "third_party/blink/public/common/page/drag_operation.h"
#include "third_party/blink/public/platform/scheduler/web_agent_group_scheduler.h"
#include "third_party/blink/public/platform/web_text_input_info.h"
#include "third_party/blink/public/web/web_script_source.h"
#include "third_party/blink/renderer/core/editing/editing_utilities.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/dom/element.h"
#include "third_party/blink/renderer/core/editing/ime/input_method_controller.h"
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
#include "third_party/blink/renderer/core/page/focus_controller.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/core/page/page_animator.h"
#include "third_party/blink/renderer/core/paint/paint_layer_scrollable_area.h"
#include "third_party/blink/renderer/manganese/memory_pressure.h"
#include "third_party/blink/renderer/manganese/autofill.h"
#include "third_party/blink/renderer/manganese/compositor.h"
#include "third_party/blink/renderer/manganese/drag.h"
#include "third_party/blink/renderer/manganese/frame_client.h"
#include "third_party/blink/renderer/manganese/compositor_input.h"
#include "third_party/blink/renderer/manganese/compositor_thread.h"
#include "third_party/blink/renderer/manganese/gpu_presenter.h"
#include "third_party/blink/renderer/manganese/host_fonts.h"
#include "third_party/blink/renderer/manganese/media_player.h"
#include "third_party/blink/renderer/manganese/runtime.h"
#include "third_party/blink/renderer/manganese/stack.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/blink/renderer/manganese/touch_input.h"
#include "third_party/blink/renderer/platform/graphics/paint/paint_record_builder.h"
#include "third_party/abseil-cpp/absl/strings/str_format.h"
#include "third_party/blink/renderer/platform/heap/process_heap.h"
#include "third_party/blink/renderer/platform/graphics/image_decoding_store.h"
#include "third_party/blink/renderer/platform/heap/thread_state.h"
#include "third_party/blink/renderer/platform/loader/fetch/memory_cache.h"
#include "third_party/blink/renderer/platform/wtf/allocator/partitions.h"
#include "v8/include/manganese-timing.h"
#include "v8/include/v8-isolate.h"
#include "v8/include/v8-statistics.h"
#include "third_party/blink/renderer/platform/scheduler/main_thread/main_thread_scheduler_impl.h"
#include "third_party/blink/renderer/platform/scheduler/public/thread_scheduler.h"
#include "third_party/blink/renderer/platform/widget/input/widget_input_handler_manager.h"
#include "third_party/blink/renderer/platform/widget/widget_base.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkCanvas.h"
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/keycodes/dom/dom_key.h"
#include "ui/events/keycodes/dom/keycode_converter.h"

namespace manganese {

namespace {

// The tabs are in tab.cc. This has the one in front, which alone is drawn and
// gets input.
class Engine final {
 public:
  static Engine& Get() {
    static base::NoDestructor<Engine> engine;
    return *engine;
  }

  void Start(int width, int height, float scale, bool use_compositor) {
    blink::scheduler::WebThreadScheduler* scheduler = InitializeRuntime();
    on_own_thread_ = use_compositor && StartCompositorThread();
    has_gpu_ = on_own_thread_ || InitializeGpu();
    composited_ = use_compositor && has_gpu_;
    // For good: the compositor has pages painted whenever tasks run.
    SetPaintingForGpu(composited_);
    SetVideoLayers(composited_);
    Tab::Initialize(scheduler, composited_);
    Resize(width, height, scale);
    // Lets idle callbacks run whenever nothing else is ready. Nothing ends the
    // idle time again: no compositor announces frames to this scheduler.
    static_cast<blink::scheduler::MainThreadSchedulerImpl*>(scheduler)
        ->BeginFrameNotExpectedSoon();
  }

  // What tabs have until they are given a place.
  void Resize(int width, int height, float scale) {
    Tab::SetScreen(gfx::Size(width, height), scale);
  }

  // Puts the tab `id` in front, in a place of this size, making it if there is
  // none. `beside` is the tab that stays to be seen next to it, without input,
  // or 0.
  void Activate(int id, int width, int height, float scale, int beside) {
    Tab& next = Tab::Create(id);
    Tab* old = Active();
    if (old != &next) {
      CancelTouches();  // The old one's.
    }
    active_ = id;
    for (Tab* tab : {old, Tab::Find(beside_)}) {
      if (!tab || tab == &next) {
        continue;
      }
      if (tab->id() == beside) {
        tab->SetFocused(false);
      } else {
        tab->Hide();
      }
    }
    beside_ = beside == id ? 0 : beside;
    next.SetPlace(gfx::Size(width, height), scale);
    if (next.shown()) {
      next.SetFocused(true);
      next.Fit();
      next.SetNeedsFrame();
    } else {
      next.Show();
    }
  }

  // The place where a tab is shown has changed.
  void Place(int id, int width, int height, float scale) {
    if (Tab* tab = Tab::Find(id)) {
      tab->SetPlace(gfx::Size(width, height), scale);
      if (tab->shown()) {
        tab->Fit();
      }
    }
  }

  blink::WebViewImpl* View() {
    Tab* tab = Active();
    return tab ? tab->view() : nullptr;
  }

  void Navigate(const GURL& url) {
    if (Tab* tab = Active()) {
      tab->Navigate(url);
    }
  }
  void Traverse(int offset) {
    if (Tab* tab = Active()) {
      tab->Traverse(offset);
    }
  }

  // Runs what is ready to run.
  void Tick() {
    if (on_own_thread_) {
      // A page that replaces another has a widget of its own.
      Tab* tab = Active();
      SetInputTarget(tab && tab->MainFrame()
                         ? tab->Widget()
                               ->widget_base_for_testing()
                               ->widget_input_handler_manager()
                         : nullptr);
    }
    base::RunLoop().RunUntilIdle();
  }

  // Draws a frame if one is due: kNoFrame if none was, kPresented if it went
  // to the canvas through WebGPU, or else the address of its pixels.
  static constexpr uintptr_t kNoFrame = 0;
  static constexpr uintptr_t kPresented = 1;
  // Through the compositor, one was begun and will be presented later, if it
  // changes anything. Then call this with `begin` only when it is time for the
  // next: a page may ask for frames in which nothing is drawn.
  static constexpr uintptr_t kBegun = 2;
  uintptr_t Frame(bool begin) {
    if (on_own_thread_) {
      return kNoFrame;  // That has frames begin, and tells the host.
    }
    if (composited_) {
      bool begun = false;
      if (begin) {
        begun = BeginCompositorFrame();
        Tick();
      }
      // It may be one that a timer finished since the last call.
      return TakeCompositorFrameDrawn() ? kPresented
             : begun                    ? kBegun
                                        : kNoFrame;
    }
    if (!begin) {
      return kNoFrame;
    }
    uintptr_t result = kNoFrame;
    for (Tab* tab : {Active(), Tab::Find(beside_)}) {
      if (tab && tab->TakeNeedsFrame()) {
        const uintptr_t drawn = Draw(*tab);
        result = drawn == kNoFrame ? result : drawn;
      }
    }
    return result;
  }

  // Returns as Frame().
  uintptr_t Draw(Tab& tab) {
    tab.view()->GetPage()->Animate(base::TimeTicks::Now());
    if (!tab.MainFrame()) {
      return kNoFrame;
    }
    SetPaintingForGpu(has_gpu_);
    tab.Widget()->UpdateLifecycle(blink::WebLifecycleUpdate::kAll,
                              blink::DocumentUpdateReason::kBeginMainFrame);
    // Runs the steps that follow a frame, IntersectionObserver's among them,
    // which lazy loading and muted videos that start when in view rely on. A
    // compositor would ask for them.
    if (blink::LocalFrameView* view = tab.MainFrame()->GetFrame()->View()) {
      view->DidBeginMainFrame();
      tab.view()->GetPage()->Animator().PostAnimate();
    }
    // Apart from drawing it: this may leave the task, and with it the canvas's
    // texture would be gone.
    cc::PaintRecorder recorder;
    Paint(tab, *recorder.beginRecording());
    cc::PaintRecord record = recorder.finishRecordingAsPicture();
    MANGANESE_TIMED(kDraw);
    const StayOnStack stay_on_stack;
    const gfx::Size size = tab.size();
    manganese_js_tab_shown(tab.id());
    if (SkCanvas* gpu_canvas =
            has_gpu_ ? BeginGpuFrame(size.width(), size.height()) : nullptr) {
      gpu_canvas->clear(SK_ColorWHITE);
      cc::SkiaPaintCanvas canvas(gpu_canvas);
      canvas.drawPicture(std::move(record));
      EndGpuFrame();
      TrimGpuMemoryLater();
      SetPaintingForGpu(false);
      return kPresented;
    }
    SetPaintingForGpu(false);
    if (bitmap_.width() != size.width() || bitmap_.height() != size.height()) {
      bitmap_.allocPixels(SkImageInfo::Make(size.width(), size.height(),
                                            kRGBA_8888_SkColorType,
                                            kPremul_SkAlphaType));
    }
    SkCanvas sk_canvas(bitmap_);
    sk_canvas.clear(SK_ColorWHITE);
    cc::SkiaPaintCanvas canvas(&sk_canvas);
    canvas.drawPicture(std::move(record));
    return reinterpret_cast<uintptr_t>(bitmap_.getPixels());
  }

  void Mouse(blink::WebInputEvent::Type type,
             float x,
             float y,
             int button,
             int clicks,
             int modifiers) {
    blink::WebMouseEvent event(type, modifiers, base::TimeTicks::Now());
    event.pointer_type = blink::WebPointerProperties::PointerType::kMouse;
    event.button = button < 0
                       ? blink::WebPointerProperties::Button::kNoButton
                       : static_cast<blink::WebPointerProperties::Button>(button);
    event.click_count = clicks;
    event.SetPositionInWidget(x, y);
    event.SetPositionInScreen(x, y);
    Send(event);
  }

  // A step of a drag that started outside the page: 0 enter, 1 over, 2 leave,
  // 3 drop. Returns the DragOperation that a drop would now perform.
  int Drag(int phase, float x, float y, int modifiers, int allowed) {
    if (!MainFrame()) {
      return 0;
    }
    Widget()->UpdateLifecycle(blink::WebLifecycleUpdate::kLayout,
                              blink::DocumentUpdateReason::kInput);
    // The widget takes these through its mojo interface, which a browser
    // process would call. The replies are made before each call returns.
    blink::mojom::blink::FrameWidget* widget = Widget();
    const gfx::PointF point(x, y);
    const auto operations = static_cast<blink::DragOperationsMask>(allowed);
    int effect = 0;
    auto reply = [](int* out, ui::mojom::blink::DragOperation operation, bool) {
      *out = static_cast<int>(operation);
    };
    auto over = [&] {
      widget->DragTargetDragOver(
          point, point, operations, modifiers,
          base::BindOnce(reply, base::Unretained(&effect)));
    };
    switch (phase) {
      case 0:
        widget->DragTargetDragEnter(
            HostDragData(), point, point, operations, modifiers,
            base::BindOnce(reply, base::Unretained(&effect)));
        break;
      case 1:
        over();
        break;
      case 2:
        widget->DragTargetDragLeave(point, point);
        break;
      case 3:
        // A drop goes by the last answer. Ask where it happens, twice: over a
        // new element the first only sends dragenter, and dragover decides.
        over();
        over();
        widget->DragTargetDrop(HostDragData(), point, point, modifiers,
                               base::DoNothing());
        break;
    }
    NeedsFrame();
    return effect;
  }

  // `scrolled` if the compositor's thread did by it, and the page only hears.
  void Wheel(float x, float y, float dx, float dy, int modifiers,
             bool scrolled) {
    blink::WebMouseWheelEvent event(blink::WebInputEvent::Type::kMouseWheel,
                                    modifiers, base::TimeTicks::Now());
    event.SetPositionInWidget(x, y);
    event.SetPositionInScreen(x, y);
    event.delta_x = -dx;
    event.delta_y = -dy;
    event.dispatch_type =
        scrolled ? blink::WebInputEvent::DispatchType::kEventNonBlocking
                 : blink::WebInputEvent::DispatchType::kBlocking;
    event.phase = blink::WebMouseWheelEvent::kPhaseBegan;
    if (Send(event) != blink::WebInputEventResult::kNotHandled || scrolled) {
      return;
    }
    ScrollAt(gfx::PointF(x, y), gfx::Vector2dF(dx, dy));
  }

  // Two fingers that are now around (`x`, `y`), after they moved by (`dx`, `dy`)
  // and their distance grew by `factor`. What is between them stays there.
  void Pinch(float x, float y, float dx, float dy, float factor) {
    blink::LocalFrame* frame = MainFrame() ? MainFrame()->GetFrame() : nullptr;
    if (!frame || !frame->View()) {
      return;
    }
    blink::VisualViewport& viewport =
        View()->GetPage()->GetVisualViewport();
    const float before = viewport.Scale();
    const float after = std::clamp(before * factor, 1.f, kMaxPageScale);
    gfx::PointF location = gfx::PointAtOffsetFromOrigin(
        viewport.GetScrollOffset());
    location += gfx::ScaleVector2d(gfx::Vector2dF(x - dx, y - dy),
                                   1 / before - 1 / after);
    SetPinching(true);
    viewport.SetScaleAndLocation(after, /*is_pinch_gesture_active=*/true,
                                 location);
    // Nobody says when a touchpad's ends. Of fingers, touch_input.cc does.
    pinch_end_.Start(FROM_HERE, fingers_pinch_ ? base::Seconds(20) : base::Milliseconds(300),
                     base::BindOnce(&Engine::SetPinching,
                                    base::Unretained(this), false));
    Scroll(frame->View()->GetScrollableArea(),
           gfx::ScaleVector2d(gfx::Vector2dF(-dx, -dy), 1 / after));
  }

  void SetFingersPinch(bool on) {
    fingers_pinch_ = on;
    if (!on) {
      pinch_end_.Stop();
      SetPinching(false);
    }
  }

  // While two fingers zoom, the compositor is to stretch the tiles it has. If it
  // drew new ones for each step it would never be done, and leave holes.
  void SetPinching(bool on) {
    Tab* tab = Active();
    if (composited_ && tab && tab->MainFrame()) {
      tab->Widget()->LayerTreeHostForTesting()->SetExternalPageScaleFactor(
          1, /*is_external_pinch_gesture_active=*/on);
    }
  }

  void Key(blink::WebInputEvent::Type type,
           const char* key,
           const char* code,
           int windows_key_code,
           const char* text,
           int modifiers) {
    blink::WebKeyboardEvent event(type, modifiers, base::TimeTicks::Now());
    event.dom_key = ui::KeycodeConverter::KeyStringToDomKey(key);
    event.dom_code =
        static_cast<int>(ui::KeycodeConverter::CodeStringToDomCode(code));
    event.windows_key_code = windows_key_code;
    event.native_key_code = windows_key_code;
    if (*text && !(modifiers & blink::WebInputEvent::kControlKey) &&
        !(modifiers & blink::WebInputEvent::kMetaKey)) {
      if (blink::LocalFrame* frame = FocusedFrame();
          frame && frame->GetDocument() && frame->GetDocument()->FocusedElement() &&
          (frame->GetDocument()->FocusedElement()->IsTextControl() ||
           blink::IsEditable(*frame->GetDocument()->FocusedElement()))) {
        Active()->NoteTyped();
      }
    }
    const blink::String characters = blink::String::FromUtf8(text);
    for (unsigned i = 0;
         i < characters.length() &&
         i < blink::WebKeyboardEvent::kTextLengthCap - 1;
         ++i) {
      event.text[i] = characters[i];
      event.unmodified_text[i] = characters[i];
    }
    Send(event);
  }

  // The on-screen keyboard that suits what has the focus, as a value of HTML's
  // inputmode: "none" if it takes no text, or the page wants no keyboard.
  const char* Keyboard() {
    if (!MainFrame()) {
      return "none";
    }
    Widget()->UpdateLifecycle(blink::WebLifecycleUpdate::kLayout,
                              blink::DocumentUpdateReason::kInput);
    blink::LocalFrame* frame =
        View()->GetPage()->GetFocusController().FocusedFrame();
    if (!frame) {
      return "none";
    }
    const blink::WebTextInputInfo info =
        frame->GetInputMethodController().TextInputInfo();
    if (info.virtual_keyboard_policy ==
        ui::mojom::VirtualKeyboardPolicy::MANUAL) {
      return "none";
    }
    switch (info.type) {
      case blink::kWebTextInputTypeNone:
      case blink::kWebTextInputTypeDateTimeField:
        return "none";
      default:
        break;
    }
    switch (info.input_mode) {
      case blink::kWebTextInputModeNone:
        return "none";
      case blink::kWebTextInputModeText:
        return "text";
      case blink::kWebTextInputModeTel:
        return "tel";
      case blink::kWebTextInputModeUrl:
        return "url";
      case blink::kWebTextInputModeEmail:
        return "email";
      case blink::kWebTextInputModeNumeric:
        return "numeric";
      case blink::kWebTextInputModeDecimal:
        return "decimal";
      case blink::kWebTextInputModeSearch:
        return "search";
      case blink::kWebTextInputModeDefault:
        break;
    }
    switch (info.type) {
      case blink::kWebTextInputTypeSearch:
        return "search";
      case blink::kWebTextInputTypeEmail:
        return "email";
      case blink::kWebTextInputTypeNumber:
        return "decimal";
      case blink::kWebTextInputTypeTelephone:
        return "tel";
      case blink::kWebTextInputTypeURL:
        return "url";
      default:
        return "text";
    }
  }

  // What the focused field is for, and what the host filled in (autofill.h).
  const char* Autofill() { return manganese::AutofillKind(FocusedFrame()); }
  void CommitAutofill() {
    manganese::CommitAutofill(FocusedFrame());
    NeedsFrame();
  }

  // Moves the field being typed in out from behind the keyboard.
  void ShowFocus() {
    if (!MainFrame()) {
      return;
    }
    Widget()->UpdateLifecycle(blink::WebLifecycleUpdate::kLayout,
                              blink::DocumentUpdateReason::kInput);
    blink::LocalFrame* frame =
        View()->GetPage()->GetFocusController().FocusedFrame();
    blink::Element* element =
        frame ? frame->GetDocument()->FocusedElement() : nullptr;
    if (element) {
      element->scrollIntoViewIfNeeded();
      NeedsFrame();
    }
  }

  void Execute(const char* script) {
    if (blink::WebLocalFrameImpl* frame = MainFrame()) {
      frame->ExecuteScript(
          blink::WebScriptSource(blink::WebString::FromUtf8(script)));
    }
  }

  void CollectGarbage() {
    MANGANESE_TIMED(kCollect);
    Tab::ReleaseLeftDocuments();
    blink::ThreadState::Current()->CollectAllGarbageForTesting(
        blink::ThreadState::StackState::kNoHeapPointers);
    DroppedFramesCollected();
  }

  void Release() {
    MANGANESE_TIMED(kCollect);
    Tab::ReleaseLeftDocuments();
    ReleaseMemory();
    DroppedFramesCollected();
  }

  bool PutTabAway(base::TimeDelta unseen_for) {
    // What it had is then released, in a second.
    return Tab::PutOneAway(unseen_for);
  }

  void CollectWhenIdle() {
    // A page is idle again after each blink of a cursor. Nothing has come of that.
    v8::HeapStatistics script;
    v8::Isolate::GetCurrent()->GetHeapStatistics(&script);
    const size_t scripts = script.used_heap_size() + script.external_memory();
    constexpr size_t kLittle = 4 * 1024 * 1024;
    if (scripts < scripts_after_idle_ + kLittle &&
        !IsWorthCollectingWhenIdle()) {
      return;
    }
    if (ShouldReleaseMemoryWhenIdle()) {
      Release();
    } else {
      CollectGarbage();
    }
    v8::Isolate::GetCurrent()->GetHeapStatistics(&script);
    scripts_after_idle_ = script.used_heap_size() + script.external_memory();
  }

  void CollectDroppedFrames() {
    if (ShouldReleaseMemory()) {
      Release();
    } else if (ShouldCollectDroppedFrames()) {
      CollectGarbage();
    }
  }

  // What the browser would say: fullscreen was left from outside the page,
  // and whether the host page can be seen.
  void ExitFullscreen() {
    if (View()) {
      View()->DidExitFullscreen();
    }
  }
  void SetVisible(bool visible) { Tab::SetHostVisible(visible); }

 private:
  size_t scripts_after_idle_ = 0;
  Tab* Active() { return Tab::Find(active_); }
  void NeedsFrame() {
    if (Tab* tab = Active()) {
      tab->SetNeedsFrame();
    }
  }
  blink::WebLocalFrameImpl* MainFrame() {
    Tab* tab = Active();
    return tab ? tab->MainFrame() : nullptr;
  }
  blink::WebFrameWidgetImpl* Widget() {
    return MainFrame()->FrameWidgetImpl();
  }
  // The one with the keyboard's focus, laid out.
  blink::LocalFrame* FocusedFrame() {
    if (!MainFrame()) {
      return nullptr;
    }
    Widget()->UpdateLifecycle(blink::WebLifecycleUpdate::kLayout,
                              blink::DocumentUpdateReason::kInput);
    return View()->GetPage()->GetFocusController().FocusedFrame();
  }

  blink::WebInputEventResult Send(const blink::WebInputEvent& event) {
    if (!MainFrame()) {
      return blink::WebInputEventResult::kNotHandled;
    }
    // Hit testing needs layout; without a compositor nothing else ensures it.
    Widget()->UpdateLifecycle(blink::WebLifecycleUpdate::kLayout,
                              blink::DocumentUpdateReason::kInput);
    blink::WebFrameWidget* widget = Widget();
    const blink::WebInputEventResult result = widget->HandleInputEvent(
        blink::WebCoalescedInputEvent(event, ui::LatencyInfo()));
    return result;
  }

  // PaintContent draws the page as it is before pinch zoom, which a compositor
  // would apply.
  static void Paint(Tab& tab, cc::PaintCanvas& canvas) {
    const blink::VisualViewport& viewport =
        tab.view()->GetPage()->GetVisualViewport();
    canvas.save();
    canvas.scale(viewport.Scale(), viewport.Scale());
    const blink::ScrollOffset offset = viewport.GetScrollOffset();
    canvas.translate(-offset.x(), -offset.y());
    tab.view()->PaintContent(&canvas, gfx::Rect(tab.size()));
    canvas.restore();
    // That leaves out what goes over the page: the developer tools' highlights.
    if (tab.MainFrame()->HasDevToolsOverlays()) {
      blink::PaintRecordBuilder builder;
      tab.MainFrame()->PaintDevToolsOverlays(builder.Context());
      builder.EndRecording(canvas, blink::PropertyTreeState::Root());
    }
  }

  // Scrolls the nearest box under `point` that can move that way, going out
  // of frames into the ones around them, and then what pinch zoom shows of the
  // page.
  void ScrollAt(const gfx::PointF& point, const gfx::Vector2dF& distance) {
    blink::LocalFrame* frame = MainFrame() ? MainFrame()->GetFrame() : nullptr;
    if (!frame || !frame->View()) {
      return;
    }
    const blink::VisualViewport& viewport =
        View()->GetPage()->GetVisualViewport();
    const gfx::Vector2dF delta =
        gfx::ScaleVector2d(distance, 1 / viewport.Scale());
    const blink::HitTestLocation location(frame->View()->ConvertFromRootFrame(
        gfx::ToFlooredPoint(viewport.ViewportToRootFrame(point))));
    const blink::HitTestResult result =
        frame->GetEventHandler().HitTestResultAtLocation(
            location, blink::HitTestRequest::kReadOnly |
                          blink::HitTestRequest::kActive |
                          blink::HitTestRequest::kAllowChildFrameContent);
    blink::LayoutObject* object =
        result.InnerNode() ? result.InnerNode()->GetLayoutObject() : nullptr;
    while (object) {
      auto* box = blink::DynamicTo<blink::LayoutBox>(object);
      if (box && box->GetScrollableArea() && box->IsUserScrollable() &&
          Scroll(box->GetScrollableArea(), delta)) {
        return;
      }
      if (object->Parent()) {
        object = object->Parent();
        continue;
      }
      blink::LocalFrame* inner = object->GetFrame();
      if (inner == frame) {
        break;
      }
      auto* owner = blink::DynamicTo<blink::HTMLFrameOwnerElement>(
          inner->Owner());
      object = owner ? owner->GetLayoutObject() : nullptr;
    }
    Scroll(frame->View()->GetScrollableArea(), delta);
  }

  bool Scroll(blink::ScrollableArea* area, const gfx::Vector2dF& delta) {
    const blink::ScrollOffset before = area->GetScrollOffset();
    area->SetScrollOffset(area->ClampScrollOffset(before + delta),
                          blink::mojom::blink::ScrollType::kUser,
                          cc::ScrollSourceType::kNone);
    NeedsFrame();
    return area->GetScrollOffset() != before;
  }

  int active_ = 0;  // The id of the tab in front.
  int beside_ = 0;  // Seen next to it: a pop-up, or the page below one.
  bool has_gpu_ = false;
  base::OneShotTimer pinch_end_;
  bool fingers_pinch_ = false;
  bool on_own_thread_ = false;  // The compositor is, and the GPU is its.
  bool composited_ = false;  // Draws through Chromium's compositor.
  SkBitmap bitmap_;
};

}  // namespace

blink::WebViewImpl* ActiveView() {
  return Engine::Get().View();
}

}  // namespace manganese

using manganese::Engine;

extern "C" {

// Before manganese_start(): whether V8's built-in functions run as WebAssembly.
// For trying them out, after our own and before the engine starts.
EMSCRIPTEN_KEEPALIVE void manganese_set_script_flags(const char* flags) {
  manganese::SetScriptFlags(flags);
}

EMSCRIPTEN_KEEPALIVE void manganese_set_translated(int on) {
  manganese::translated::Enable(on);
}

EMSCRIPTEN_KEEPALIVE int manganese_add_font(const uint8_t* bytes, int length) {
  // SAFETY: the host passes a buffer it allocated with this length.
  return manganese::AddHostFont(
      UNSAFE_BUFFERS(base::span(bytes, static_cast<size_t>(length))));
}

EM_JS(void, manganese_js_want_font, (int number), {
  Module["host"]["wantFont"](number);
});

// A large font that few pages need. The host is asked for it, by number, once a
// page has used what its outline says that it has (tools/outline_font.py).
EMSCRIPTEN_KEEPALIVE int manganese_declare_font(int number,
                                                const uint8_t* bytes,
                                                int length) {
  manganese::SetFontWantedCallback(
      [](int wanted) { manganese_js_want_font(wanted); });
  // SAFETY: as above.
  return manganese::DeclareHostFont(
      number, 0,
      UNSAFE_BUFFERS(base::span(bytes, static_cast<size_t>(length))));
}

EMSCRIPTEN_KEEPALIVE int manganese_load_font(int number,
                                             const uint8_t* bytes,
                                             int length) {
  // SAFETY: as above.
  return manganese::LoadHostFont(
      number, UNSAFE_BUFFERS(base::span(bytes, static_cast<size_t>(length))));
}

EMSCRIPTEN_KEEPALIVE void manganese_set_user_agent(const char* user_agent) {
  manganese::SetUserAgent(user_agent);
}

// The user's, such as Europe/Berlin. Before the start.
EMSCRIPTEN_KEEPALIVE void manganese_set_time_zone(const char* name) {
  manganese::SetTimeZone(name);
}

EMSCRIPTEN_KEEPALIVE void manganese_start(int width,
                                          int height,
                                          float scale,
                                          int use_compositor) {
  Engine::Get().Start(width, height, scale, use_compositor);
}

EMSCRIPTEN_KEEPALIVE void manganese_start_pictures_thread() {
  manganese::StartPicturesThread();
}

// Before manganese_start(), in megabytes: see GpuLimits. For finding good ones.
EMSCRIPTEN_KEEPALIVE void manganese_set_graphics_limits(int context,
                                                        int recorder,
                                                        int uploaded,
                                                        int tiles) {
  manganese::GpuLimits& limits = manganese::GetGpuLimits();
  limits.context = size_t{1024} * 1024 * context;
  limits.recorder = size_t{1024} * 1024 * recorder;
  limits.uploaded = size_t{1024} * 1024 * uploaded;
  limits.tiles = size_t{1024} * 1024 * tiles;
}

EMSCRIPTEN_KEEPALIVE void manganese_resize(int width, int height, float scale) {
  Engine::Get().Resize(width, height, scale);
}

// Brings a tab to the front. The host's ids are positive.
EMSCRIPTEN_KEEPALIVE void manganese_activate_tab(int id,
                                                 int width,
                                                 int height,
                                                 float scale,
                                                 int beside) {
  Engine::Get().Activate(id, width, height, scale, beside);
}

EMSCRIPTEN_KEEPALIVE void manganese_place_tab(int id,
                                              int width,
                                              int height,
                                              float scale) {
  Engine::Get().Place(id, width, height, scale);
}

EMSCRIPTEN_KEEPALIVE void manganese_exit_fullscreen() {
  Engine::Get().ExitFullscreen();
}

EMSCRIPTEN_KEEPALIVE void manganese_set_visible(int visible) {
  Engine::Get().SetVisible(visible);
}

EMSCRIPTEN_KEEPALIVE void manganese_navigate(const char* url) {
  Engine::Get().Navigate(GURL(url));
}

// Gives up the page of a tab in the background, which manganese_activate_tab()
// loads again. Says why not, or nothing if that was done.
EMSCRIPTEN_KEEPALIVE const char* manganese_sleep_tab(int id) {
  static base::NoDestructor<std::string> why;
  *why = manganese::Tab::PutAway(id);
  return why->c_str();
}

// A tab's history, for the host to keep, and back into a tab that has none. 0 if
// that could not be done, and then the host has to say where to go.
EMSCRIPTEN_KEEPALIVE const char* manganese_save_tab(int id) {
  static base::NoDestructor<std::string> saved;
  manganese::Tab* const tab = manganese::Tab::Find(id);
  *saved = tab ? tab->history().Save() : std::string();
  return saved->c_str();
}

EMSCRIPTEN_KEEPALIVE int manganese_restore_tab(int id, const char* saved) {
  manganese::Tab* const tab = manganese::Tab::Find(id);
  return tab && tab->history().Restore(saved);
}

// Back (negative) or forward in the page's session history.
EMSCRIPTEN_KEEPALIVE void manganese_traverse(int offset) {
  Engine::Get().Traverse(offset);
}

EMSCRIPTEN_KEEPALIVE void manganese_tick() {
  Engine::Get().Tick();
}

EMSCRIPTEN_KEEPALIVE uintptr_t manganese_frame(int begin) {
  return Engine::Get().Frame(begin);
}

// For between tasks, as manganese_collect_garbage.
EMSCRIPTEN_KEEPALIVE void manganese_collect_dropped_frames() {
  Engine::Get().CollectDroppedFrames();
}

// Gives up the page that has been out of sight for longest, if that is as long as
// this, and it may be. Returns whether there was one. For checks.
EMSCRIPTEN_KEEPALIVE int manganese_put_tab_away(int seconds) {
  return Engine::Get().PutTabAway(base::Seconds(seconds));
}

EMSCRIPTEN_KEEPALIVE void manganese_collect_garbage() {
  Engine::Get().CollectWhenIdle();
}

// What holds the engine's memory, as JSON in bytes: for finding out why there is
// much of it.
EMSCRIPTEN_KEEPALIVE const char* manganese_memory() {
  static base::NoDestructor<std::string> json;
  v8::HeapStatistics script;
  v8::Isolate::GetCurrent()->GetHeapStatistics(&script);
  // Which does not know of the pages of the heaps.
  const struct mallinfo all = mallinfo();
  const auto& pages = partition_alloc::internal::g_manganese_page_pool;
  const blink::MemoryCache::Statistics files =
      blink::MemoryCache::Get()->GetStatistics();
  const manganese::GpuMemory& graphics = manganese::GetGpuMemory();
  *json = absl::StrFormat(
      R"({"script":%d,"scriptHeld":%d,"scriptOutside":%d,"page":%d,)"
      R"("pageHeld":%d,"buffers":%d,"malloc":%d,"mallocHeld":%d,)"
      R"("contexts":%d,"detached":%d,"collections":%d,)"
      R"("decoded":%d,"decoders":%d,"pictureFiles":%d,"otherFiles":%d,)"
      R"("tiles":%d,"uploaded":%d,"skia":%d})",
      script.used_heap_size(), script.total_physical_size(),
      script.external_memory(), blink::ProcessHeap::TotalAllocatedObjectSize(),
      blink::ProcessHeap::TotalAllocatedSpace(),
      blink::Partitions::TotalSizeOfCommittedPages(),
      static_cast<size_t>(static_cast<uint32_t>(all.uordblks)) + pages.Taken(),
      static_cast<size_t>(static_cast<uint32_t>(all.arena)) + pages.Held(),
      script.number_of_native_contexts(), script.number_of_detached_contexts(),
      manganese::CollectionsOfDroppedFrames(),
      base::DiscardableMemoryAllocator::GetInstance()->GetBytesAllocated(),
      blink::ImageDecodingStore::Instance().MemoryUsageInBytes(),
      // As they came, not what they would take as pixels.
      files.images.encoded_size,
      files.css_style_sheets.size + files.scripts.size +
          files.xsl_style_sheets.size + files.fonts.size + files.other.size,
      graphics.tiles.load(), graphics.uploaded.load(), graphics.skia.load());
  return json->c_str();
}

EMSCRIPTEN_KEEPALIVE const char* manganese_keyboard() {
  return Engine::Get().Keyboard();
}

EMSCRIPTEN_KEEPALIVE const char* manganese_autofill_kind() {
  return Engine::Get().Autofill();
}

EMSCRIPTEN_KEEPALIVE void manganese_autofill(const char* token,
                                             const char* value) {
  manganese::AddAutofillValue(token, value);
}

EMSCRIPTEN_KEEPALIVE void manganese_autofill_commit() {
  Engine::Get().CommitAutofill();
}

EMSCRIPTEN_KEEPALIVE void manganese_show_focus() {
  Engine::Get().ShowFocus();
}

EMSCRIPTEN_KEEPALIVE void manganese_execute(const char* script) {
  Engine::Get().Execute(script);
}

// `type`: 0 down, 1 up, 2 move, 3 leave. Modifiers are WebInputEvent's.
EMSCRIPTEN_KEEPALIVE void manganese_mouse(int type,
                                          float x,
                                          float y,
                                          int button,
                                          int clicks,
                                          int modifiers) {
  using Type = blink::WebInputEvent::Type;
  static constexpr Type kTypes[] = {Type::kMouseDown, Type::kMouseUp,
                                    Type::kMouseMove, Type::kMouseLeave};
  Engine::Get().Mouse(UNSAFE_BUFFERS(kTypes[type & 3]), x, y, button, clicks,
                      modifiers);
}

EMSCRIPTEN_KEEPALIVE void manganese_wheel(float x,
                                          float y,
                                          float dx,
                                          float dy,
                                          int modifiers,
                                          int scrolled) {
  Engine::Get().Wheel(x, y, dx, dy, modifiers, scrolled);
}

void manganese_fingers_pinch(bool on) {
  Engine::Get().SetFingersPinch(on);
}

EMSCRIPTEN_KEEPALIVE void manganese_pinch(float x,
                                          float y,
                                          float dx,
                                          float dy,
                                          float factor) {
  Engine::Get().Pinch(x, y, dx, dy, factor);
}

// `phase`: 0 enter, 1 over, 2 leave, 3 drop. The data is the one last
// described (drag.h). `allowed` is a mask of DragOperations, and the result is
// one of them: what the page would do with a drop here.
EMSCRIPTEN_KEEPALIVE int manganese_drag(int phase,
                                        float x,
                                        float y,
                                        int modifiers,
                                        int allowed) {
  return Engine::Get().Drag(phase, x, y, modifiers, allowed);
}

// `type`: 0 raw key down, 1 character, 2 key up.
EMSCRIPTEN_KEEPALIVE void manganese_key(int type,
                                        const char* key,
                                        const char* code,
                                        int windows_key_code,
                                        const char* text,
                                        int modifiers) {
  using Type = blink::WebInputEvent::Type;
  const Type event_type = type == 0   ? Type::kRawKeyDown
                          : type == 1 ? Type::kChar
                                      : Type::kKeyUp;
  Engine::Get().Key(event_type, key, code, windows_key_code, text, modifiers);
}

}  // extern "C"
