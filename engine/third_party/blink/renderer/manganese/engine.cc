// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The thin embedder: one page, one frame tree, driven by its host's event
// loop. There is no browser process; navigations are fetched and committed
// here, following core/frame/frame_test_helpers.cc. There is no compositor
// either: each frame is recorded by Blink and drawn with WebGPU, or into a
// bitmap if the host has no GPU.

#include <algorithm>
#include <emscripten/emscripten.h>
#include <stdint.h>

#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/containers/span.h"
#include "base/no_destructor.h"
#include "base/run_loop.h"
#include "base/task/single_thread_task_runner.h"
#include "base/unguessable_token.h"
#include "cc/paint/skia_paint_canvas.h"
#include "components/viz/common/surfaces/frame_sink_id.h"
#include "mojo/public/cpp/bindings/associated_receiver.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "third_party/blink/public/common/web_preferences/web_preferences.h"
#include "third_party/blink/public/common/input/web_coalesced_input_event.h"
#include "third_party/blink/public/common/input/web_keyboard_event.h"
#include "third_party/blink/public/common/input/web_mouse_event.h"
#include "third_party/blink/public/common/input/web_mouse_wheel_event.h"
#include "third_party/blink/public/common/page/color_provider_color_maps.h"
#include "third_party/blink/public/common/page/drag_operation.h"
#include "third_party/blink/public/common/renderer_preferences/renderer_preferences.h"
#include "third_party/blink/public/mojom/frame/policy_container.mojom-blink.h"
#include "third_party/blink/public/mojom/page/prerender_page_param.mojom.h"
#include "third_party/blink/public/mojom/page/widget.mojom-blink.h"
#include "third_party/blink/public/mojom/widget/platform_widget.mojom-blink.h"
#include "third_party/blink/public/platform/scheduler/web_agent_group_scheduler.h"
#include "third_party/blink/public/platform/web_media_player.h"
#include "third_party/blink/public/platform/web_policy_container.h"
#include "third_party/blink/public/platform/web_text_input_info.h"
#include "third_party/blink/public/web/web_console_message.h"
#include "third_party/blink/public/web/web_local_frame_client.h"
#include "third_party/blink/public/web/web_navigation_control.h"
#include "third_party/blink/public/web/web_navigation_params.h"
#include "third_party/blink/public/web/web_non_composited_widget_client.h"
#include "third_party/blink/public/web/web_script_source.h"
#include "third_party/blink/public/web/web_settings.h"
#include "third_party/blink/public/web/web_view_client.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/dom/element.h"
#include "third_party/blink/renderer/core/editing/ime/input_method_controller.h"
#include "third_party/blink/renderer/core/exported/web_view_impl.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/local_frame_view.h"
#include "third_party/blink/renderer/core/frame/visual_viewport.h"
#include "third_party/blink/renderer/core/frame/web_frame_widget_impl.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/input/event_handler.h"
#include "third_party/blink/renderer/core/layout/hit_test_result.h"
#include "third_party/blink/renderer/core/layout/layout_box.h"
#include "third_party/blink/renderer/core/loader/document_loader.h"
#include "third_party/blink/renderer/core/page/focus_controller.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/core/paint/paint_layer_scrollable_area.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/browser_interfaces.h"
#include "third_party/blink/renderer/manganese/context_menu.h"
#include "third_party/blink/renderer/manganese/document_fetch.h"
#include "third_party/blink/renderer/manganese/downloads.h"
#include "third_party/blink/renderer/manganese/drag.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"
#include "third_party/blink/renderer/manganese/gpu_presenter.h"
#include "third_party/blink/renderer/manganese/host_fonts.h"
#include "third_party/blink/renderer/manganese/media_player.h"
#include "third_party/blink/renderer/manganese/runtime.h"
#include "third_party/blink/renderer/platform/heap/thread_state.h"
#include "third_party/blink/renderer/platform/scheduler/main_thread/main_thread_scheduler_impl.h"
#include "third_party/blink/renderer/platform/scheduler/public/thread_scheduler.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkCanvas.h"
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/keycodes/dom/dom_key.h"
#include "ui/events/keycodes/dom/keycode_converter.h"

EM_JS(void, manganese_js_console, (int level, const char* text), {
  Module["host"]["console"](level, UTF8ToString(text));
});
EM_JS(void, manganese_js_committed, (const char* url), {
  Module["host"]["committed"](UTF8ToString(url));
});
EM_JS(void, manganese_js_title, (const char* title), {
  Module["host"]["title"](UTF8ToString(title));
});

namespace manganese {

namespace {

using blink::mojom::blink::FrameWidget;
using blink::mojom::blink::FrameWidgetHost;
using blink::mojom::blink::Widget;
using blink::mojom::blink::WidgetHost;

viz::FrameSinkId NextFrameSinkId() {
  static uint32_t next = 0;
  return viz::FrameSinkId(1, ++next);
}

// One frame of the page.
class FrameClient final : public blink::WebLocalFrameClient {
 public:
  void DidCommitNavigation(
      blink::WebHistoryCommitType commit_type,
      bool should_reset_browser_interface_broker,
      const network::ParsedPermissionsPolicy& permissions_policy_header,
      const blink::DocumentPolicyFeatureState& document_policy_header)
      override {
    ProvideStorageAreas(frame_);
    ProvideBlobUrlStore(frame_);
  }

  FrameClient() = default;
  ~FrameClient() override = default;

  // Fetches `url` and commits what comes back.
  void Navigate(std::unique_ptr<blink::WebNavigationInfo> info) {
    fetch_.reset();
    const blink::KURL url = info->url_request.Url();
    if (blink::DocumentLoader::WillLoadUrlAsEmpty(url) ||
        !url.ProtocolIsInHttpFamily()) {
      Commit(blink::WebNavigationParams::CreateFromInfo(*info));
      return;
    }
    fetch_ = DocumentFetch::FromPage(
        static_cast<blink::WebLocalFrame*>(frame_), *info,
        base::BindOnce(&FrameClient::OnDocument, weak_factory_.GetWeakPtr(),
                       blink::WebNavigationParams::CreateFromInfo(*info)));
  }

  void NavigateFromHost(const GURL& url) {
    auto params = std::make_unique<blink::WebNavigationParams>();
    params->url = blink::WebURL(blink::KURL(url));
    params->is_browser_initiated = true;
    fetch_ = DocumentFetch::FromHost(
        url, base::BindOnce(&FrameClient::OnDocument,
                            weak_factory_.GetWeakPtr(), std::move(params)));
  }

  // blink::WebLocalFrameClient:
  void BindToFrame(blink::WebNavigationControl* frame) override {
    frame_ = frame;
  }
  void FrameDetached(blink::DetachReason reason) override {
    fetch_.reset();
    frame_->Close(reason);
    frame_ = nullptr;
    if (owned_by_frame_) {
      delete this;
    }
  }
  void BeginNavigation(std::unique_ptr<blink::WebNavigationInfo> info) override {
    if (blink::DocumentLoader::WillLoadUrlAsEmpty(info->url_request.Url()) &&
        frame_->IsOnInitialEmptyDocument()) {
      Commit(blink::WebNavigationParams::CreateFromInfo(*info));
      return;
    }
    // An alt-click, which asks for the link's target to be saved.
    if (info->navigation_policy == blink::kWebNavigationPolicyDownload) {
      blink::To<blink::WebLocalFrameImpl>(frame_)->GetFrame()->DownloadURL(
          info->url_request.ToResourceRequest(),
          network::mojom::blink::RedirectMode::kFollow);
      return;
    }
    if (!frame_->WillStartNavigation(*info)) {
      return;
    }
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&FrameClient::Navigate,
                                  weak_factory_.GetWeakPtr(), std::move(info)));
  }
  std::unique_ptr<blink::WebMediaPlayer> CreateMediaPlayer(
      const blink::WebMediaPlayerSource&,
      blink::WebMediaPlayerClient* client,
      blink::MediaInspectorContext*,
      blink::WebMediaPlayerEncryptedMediaClient*,
      blink::WebContentDecryptionModule*,
      const blink::WebString&,
      const cc::LayerTreeSettings*,
      scoped_refptr<base::TaskRunner>) override {
    return CreateHostMediaPlayer(
        static_cast<blink::WebLocalFrame*>(frame_), client);
  }
  std::unique_ptr<blink::URLLoader> CreateURLLoaderForTesting() override {
    return std::make_unique<FetchLoader>();
  }
  void DidAddMessageToConsole(const blink::WebConsoleMessage& message,
                              const blink::WebString& source_name,
                              unsigned source_line,
                              const blink::WebString& stack_trace) override {
    std::string text = message.text.Utf8();
    if (!source_name.IsEmpty()) {
      text += " (" + source_name.Utf8() + ":" + std::to_string(source_line) +
              ")";
    }
    manganese_js_console(static_cast<int>(message.level), text.c_str());
  }
  void DidReceiveTitle(const blink::WebString& title) override {
    if (!owned_by_frame_) {
      manganese_js_title(title.Utf8().c_str());
    }
  }
  // Named for tests, but the one call Blink makes here with a context menu
  // that the page did not cancel.
  void UpdateContextMenuDataForTesting(
      const blink::ContextMenuData& data,
      const std::optional<gfx::Point>&) override {
    ShowHostContextMenu(frame_, data);
  }
  bool IsPluginHandledExternally(const blink::WebElement&,
                                 const blink::WebURL&,
                                 const blink::WebString&) override {
    return false;
  }

 private:
  void OnDocument(std::unique_ptr<blink::WebNavigationParams> params,
                  HostResponse host) {
    fetch_.reset();
    if (!frame_) {
      return;
    }
    if (!host.ok) {
      static constexpr char kError[] =
          "<!doctype html><title>Cannot load page</title><h1>This page could "
          "not be loaded</h1><p>The relay did not return a response.</p>";
      blink::WebNavigationParams::FillStaticResponse(
          params.get(), blink::WebString::FromUtf8("text/html"),
          blink::WebString::FromUtf8("UTF-8"),
          base::span_from_cstring(kError));
      Commit(std::move(params));
      return;
    }
    // The document stays as it was when the answer is a file to be saved.
    if (SaveIfAttachment(host)) {
      frame_->DidDropNavigation();
      return;
    }
    const blink::WebURLResponse response = ToWebURLResponse(host);
    params->url = blink::WebURL(blink::KURL(host.url));
    // What a redirect, or a reload, made of the request.
    params->referrer = blink::WebString::FromUtf8(
        host.referrer.is_valid() ? host.referrer.spec() : std::string());
    params->http_method = blink::WebString::FromUtf8(host.method);
    if (host.method != "POST") {
      params->http_body.Reset();
    }
    blink::WebString mime_type = response.MimeType();
    blink::WebNavigationParams::FillStaticResponse(
        params.get(), mime_type, blink::WebString::FromUtf8("UTF-8"),
        base::as_chars(base::span(host.body)));
    params->response = response;
    Commit(std::move(params));
  }

  void Commit(std::unique_ptr<blink::WebNavigationParams> params) {
    const blink::KURL url = params->url;
    params->storage_key =
        blink::StorageKey::CreateFirstParty(url::Origin::Create(GURL(url)));
    params->navigation_timings.navigation_start = base::TimeTicks::Now();
    params->navigation_timings.fetch_start = base::TimeTicks::Now();
    mojo::AssociatedRemote<blink::mojom::blink::PolicyContainerHost> host;
    std::ignore = host.BindNewEndpointAndPassDedicatedReceiver();
    params->policy_container = std::make_unique<blink::WebPolicyContainer>(
        blink::WebPolicyContainerPolicies(), host.Unbind());
    frame_->CommitNavigation(std::move(params), nullptr);
    if (!owned_by_frame_) {
      manganese_js_committed(url.GetString().Utf8().c_str());
    }
  }

  blink::WebNavigationControl* frame_ = nullptr;
  bool owned_by_frame_ = false;
  std::unique_ptr<DocumentFetch> fetch_;
  base::WeakPtrFactory<FrameClient> weak_factory_{this};
};

// As in desktop Chrome.
constexpr float kMaxPageScale = 4;

class Engine final : public blink::WebViewClient,
                     public blink::WebNonCompositedWidgetClient {
 public:
  static Engine& Get() {
    static base::NoDestructor<Engine> engine;
    return *engine;
  }

  void Start(int width, int height, float scale) {
    blink::scheduler::WebThreadScheduler* scheduler = InitializeRuntime();
    has_gpu_ = InitializeGpu();
    agent_group_scheduler_ = scheduler->CreateWebAgentGroupScheduler();
    web_view_ = blink::To<blink::WebViewImpl>(blink::WebView::Create(
        this, /*is_hidden=*/false, /*prerender_param=*/nullptr,
        /*fenced_frame_mode=*/std::nullopt, /*compositing_enabled=*/false,
        /*widgets_never_composited=*/true, /*opener=*/nullptr,
        mojo::NullAssociatedReceiver(), *agent_group_scheduler_,
        /*session_storage_namespace_id=*/"manganese",
        /*page_base_background_color=*/std::nullopt,
        base::UnguessableToken::Create(), /*color_provider_colors=*/nullptr,
        /*history_index=*/-1, /*history_length=*/0));
    blink::web_pref::WebPreferences preferences;
    preferences.local_storage_enabled = true;
    preferences.dom_paste_enabled = true;
    preferences.plugins_enabled = false;
    // As in a desktop browser: sound needs the user to have touched the page.
    preferences.autoplay_policy =
        blink::mojom::AutoplayPolicy::kDocumentUserActivationRequired;
    web_view_->SetWebPreferences(preferences);
    // A file or link dropped where the page does not take it is left alone: a
    // browser would open it, in a tab that there is not.
    blink::RendererPreferences renderer_preferences =
        web_view_->GetRendererPreferences();
    renderer_preferences.can_accept_load_drops = false;
    web_view_->SetRendererPreferences(renderer_preferences);
    web_view_->UpdateColorProviders(
        blink::ColorProviderColorMaps::CreateDefault());
    web_view_->SetDefaultPageScaleLimits(1, kMaxPageScale);

    blink::WebLocalFrame* frame = blink::WebLocalFrame::CreateMainFrame(
        web_view_, &main_client_, nullptr, mojo::NullRemote(),
        blink::LocalFrameToken(), blink::DocumentToken(),
        blink::InitiatorStateToken(), /*policy_container=*/nullptr);
    InitializeWidget(frame);
    web_view_->DidAttachLocalMainFrame();
    Resize(width, height, scale);
    web_view_->GetPage()->GetFocusController().SetActive(true);
    web_view_->GetPage()->GetFocusController().SetFocused(true);
    // Lets idle callbacks run whenever nothing else is ready. Nothing ends the
    // idle time again: no compositor announces frames to this scheduler.
    static_cast<blink::scheduler::MainThreadSchedulerImpl*>(scheduler)
        ->BeginFrameNotExpectedSoon();
  }

  void Resize(int width, int height, float scale) {
    scale_ = scale;
    size_ = gfx::Size(width, height);
    web_view_->SetZoomFactorForDeviceScaleFactor(scale,
                                                 /*text_scale_multiplier=*/1);
    Widget()->Resize(size_);
    web_view_->GetPage()->GetVisualViewport();
    needs_frame_ = true;
  }

  void Navigate(const GURL& url) { main_client_.NavigateFromHost(url); }

  // Runs what is ready to run.
  void Tick() {
    base::RunLoop().RunUntilIdle();
  }

  // Draws a frame if one is due: kNoFrame if none was, kPresented if it went
  // to the canvas through WebGPU, or else the address of its pixels.
  static constexpr uintptr_t kNoFrame = 0;
  static constexpr uintptr_t kPresented = 1;
  uintptr_t Frame() {
    if (!needs_frame_) {
      return kNoFrame;
    }
    needs_frame_ = false;
    web_view_->GetPage()->Animate(base::TimeTicks::Now());
    if (!MainFrame()) {
      return kNoFrame;
    }
    SetPaintingForGpu(has_gpu_);
    Widget()->UpdateLifecycle(blink::WebLifecycleUpdate::kAll,
                              blink::DocumentUpdateReason::kBeginMainFrame);
    // What a compositor's frame ends with: intersection observers, which
    // start muted videos that are in view, learn what is visible.
    if (blink::LocalFrameView* view = MainFrame()->GetFrame()->View()) {
      view->DidBeginMainFrame();
    }
    if (SkCanvas* gpu_canvas = has_gpu_ ? BeginGpuFrame() : nullptr) {
      gpu_canvas->clear(SK_ColorWHITE);
      cc::SkiaPaintCanvas canvas(gpu_canvas);
      Paint(canvas);
      EndGpuFrame();
      SetPaintingForGpu(false);
      return kPresented;
    }
    SetPaintingForGpu(false);
    if (bitmap_.width() != size_.width() || bitmap_.height() != size_.height()) {
      bitmap_.allocPixels(SkImageInfo::Make(size_.width(), size_.height(),
                                            kRGBA_8888_SkColorType,
                                            kPremul_SkAlphaType));
    }
    SkCanvas sk_canvas(bitmap_);
    sk_canvas.clear(SK_ColorWHITE);
    cc::SkiaPaintCanvas canvas(&sk_canvas);
    Paint(canvas);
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
    needs_frame_ = true;
    return effect;
  }

  void Wheel(float x, float y, float dx, float dy, int modifiers) {
    blink::WebMouseWheelEvent event(blink::WebInputEvent::Type::kMouseWheel,
                                    modifiers, base::TimeTicks::Now());
    event.SetPositionInWidget(x, y);
    event.SetPositionInScreen(x, y);
    event.delta_x = -dx;
    event.delta_y = -dy;
    event.dispatch_type = blink::WebInputEvent::DispatchType::kBlocking;
    event.phase = blink::WebMouseWheelEvent::kPhaseBegan;
    if (Send(event) != blink::WebInputEventResult::kNotHandled) {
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
        web_view_->GetPage()->GetVisualViewport();
    const float before = viewport.Scale();
    const float after = std::clamp(before * factor, 1.f, kMaxPageScale);
    gfx::PointF location = gfx::PointAtOffsetFromOrigin(
        viewport.GetScrollOffset());
    location += gfx::ScaleVector2d(gfx::Vector2dF(x - dx, y - dy),
                                   1 / before - 1 / after);
    viewport.SetScaleAndLocation(after, /*is_pinch_gesture_active=*/false,
                                 location);
    Scroll(frame->View()->GetScrollableArea(),
           gfx::ScaleVector2d(gfx::Vector2dF(-dx, -dy), 1 / after));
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
        web_view_->GetPage()->GetFocusController().FocusedFrame();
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

  // Moves the field being typed in out from behind the keyboard.
  void ShowFocus() {
    if (!MainFrame()) {
      return;
    }
    Widget()->UpdateLifecycle(blink::WebLifecycleUpdate::kLayout,
                              blink::DocumentUpdateReason::kInput);
    blink::LocalFrame* frame =
        web_view_->GetPage()->GetFocusController().FocusedFrame();
    blink::Element* element =
        frame ? frame->GetDocument()->FocusedElement() : nullptr;
    if (element) {
      element->scrollIntoViewIfNeeded();
      needs_frame_ = true;
    }
  }

  void Execute(const char* script) {
    if (blink::WebLocalFrameImpl* frame = MainFrame()) {
      frame->ExecuteScript(
          blink::WebScriptSource(blink::WebString::FromUtf8(script)));
    }
  }

  void CollectGarbage() {
    blink::ThreadState::Current()->CollectAllGarbageForTesting(
        blink::ThreadState::StackState::kNoHeapPointers);
  }

  // blink::WebNonCompositedWidgetClient:
  void ScheduleNonCompositedAnimation() override { needs_frame_ = true; }

 private:
  blink::WebLocalFrameImpl* MainFrame() {
    return web_view_ ? web_view_->MainFrameImpl() : nullptr;
  }
  blink::WebFrameWidgetImpl* Widget() {
    return MainFrame()->FrameWidgetImpl();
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
    EndPageDrag();
    return result;
  }

  // A drag that starts in the page waits for a browser process to run it, and
  // until then the widget takes no input. Nothing runs it here, so end it at
  // once, as if the user had given up: the page gets dragstart and dragend.
  void EndPageDrag() {
    if (!MainFrame() || !Widget()->DoingDragAndDrop()) {
      return;
    }
    blink::mojom::blink::FrameWidget* widget = Widget();
    widget->DragSourceEndedAt(gfx::PointF(), gfx::PointF(),
                              ui::mojom::blink::DragOperation::kNone,
                              base::DoNothing());
  }

  // PaintContent draws the page as it is before pinch zoom, which a compositor
  // would apply.
  void Paint(cc::PaintCanvas& canvas) {
    const blink::VisualViewport& viewport =
        web_view_->GetPage()->GetVisualViewport();
    canvas.scale(viewport.Scale(), viewport.Scale());
    const blink::ScrollOffset offset = viewport.GetScrollOffset();
    canvas.translate(-offset.x(), -offset.y());
    web_view_->PaintContent(&canvas, gfx::Rect(size_));
  }

  // Scrolls the nearest box under `point` that can move that way, and then what
  // pinch zoom shows of the page.
  void ScrollAt(const gfx::PointF& point, const gfx::Vector2dF& distance) {
    blink::LocalFrame* frame = MainFrame() ? MainFrame()->GetFrame() : nullptr;
    if (!frame || !frame->View()) {
      return;
    }
    const blink::VisualViewport& viewport =
        web_view_->GetPage()->GetVisualViewport();
    const gfx::Vector2dF delta =
        gfx::ScaleVector2d(distance, 1 / viewport.Scale());
    const blink::HitTestLocation location(frame->View()->ConvertFromRootFrame(
        gfx::ToFlooredPoint(viewport.ViewportToRootFrame(point))));
    const blink::HitTestResult result =
        frame->GetEventHandler().HitTestResultAtLocation(location);
    blink::LayoutObject* object =
        result.InnerNode() ? result.InnerNode()->GetLayoutObject() : nullptr;
    for (; object; object = object->Parent()) {
      auto* box = blink::DynamicTo<blink::LayoutBox>(object);
      if (box && box->GetScrollableArea() && box->IsUserScrollable() &&
          Scroll(box->GetScrollableArea(), delta)) {
        return;
      }
    }
    Scroll(frame->View()->GetScrollableArea(), delta);
  }

  bool Scroll(blink::ScrollableArea* area, const gfx::Vector2dF& delta) {
    const blink::ScrollOffset before = area->GetScrollOffset();
    area->SetScrollOffset(area->ClampScrollOffset(before + delta),
                          blink::mojom::blink::ScrollType::kUser,
                          cc::ScrollSourceType::kNone);
    needs_frame_ = true;
    return area->GetScrollOffset() != before;
  }

  void InitializeWidget(blink::WebLocalFrame* frame) {
    mojo::AssociatedRemote<manganese::FrameWidget> frame_widget;
    auto frame_widget_receiver =
        frame_widget.BindNewEndpointAndPassDedicatedReceiver();
    mojo::AssociatedRemote<manganese::FrameWidgetHost> frame_widget_host;
    std::ignore = frame_widget_host.BindNewEndpointAndPassDedicatedReceiver();
    mojo::AssociatedRemote<manganese::Widget> widget;
    auto widget_receiver = widget.BindNewEndpointAndPassDedicatedReceiver();
    mojo::AssociatedRemote<manganese::WidgetHost> widget_host;
    std::ignore = widget_host.BindNewEndpointAndPassDedicatedReceiver();
    blink::WebFrameWidget* frame_widget_impl = frame->InitializeFrameWidget(
        frame_widget_host.Unbind(), std::move(frame_widget_receiver),
        widget_host.Unbind(), std::move(widget_receiver), NextFrameSinkId());
    frame_widget_impl->InitializeNonCompositing(this);
    frame_widget_remote_ = std::move(frame_widget);
    widget_remote_ = std::move(widget);
  }

  std::unique_ptr<blink::scheduler::WebAgentGroupScheduler>
      agent_group_scheduler_;
  blink::WebViewImpl* web_view_ = nullptr;
  FrameClient main_client_;
  mojo::AssociatedRemote<manganese::FrameWidget> frame_widget_remote_;
  mojo::AssociatedRemote<manganese::Widget> widget_remote_;
  gfx::Size size_;
  float scale_ = 1;
  bool needs_frame_ = true;
  bool has_gpu_ = false;
  SkBitmap bitmap_;
};

}  // namespace

}  // namespace manganese

using manganese::Engine;

extern "C" {

EMSCRIPTEN_KEEPALIVE int manganese_add_font(const uint8_t* bytes, int length) {
  // SAFETY: the host passes a buffer it allocated with this length.
  return manganese::AddHostFont(
      UNSAFE_BUFFERS(base::span(bytes, static_cast<size_t>(length))));
}

EMSCRIPTEN_KEEPALIVE void manganese_start(int width, int height, float scale) {
  Engine::Get().Start(width, height, scale);
}

EMSCRIPTEN_KEEPALIVE void manganese_resize(int width, int height, float scale) {
  Engine::Get().Resize(width, height, scale);
}

EMSCRIPTEN_KEEPALIVE void manganese_navigate(const char* url) {
  Engine::Get().Navigate(GURL(url));
}

EMSCRIPTEN_KEEPALIVE void manganese_tick() {
  Engine::Get().Tick();
}

EMSCRIPTEN_KEEPALIVE uintptr_t manganese_frame() {
  return Engine::Get().Frame();
}

EMSCRIPTEN_KEEPALIVE void manganese_collect_garbage() {
  Engine::Get().CollectGarbage();
}

EMSCRIPTEN_KEEPALIVE const char* manganese_keyboard() {
  return Engine::Get().Keyboard();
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
                                          int modifiers) {
  Engine::Get().Wheel(x, y, dx, dy, modifiers);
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
