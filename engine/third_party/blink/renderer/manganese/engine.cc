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
#include "base/strings/string_view_util.h"
#include "base/task/single_thread_task_runner.h"
#include "base/unguessable_token.h"
#include "cc/paint/skia_paint_canvas.h"
#include "cc/trees/layer_tree_settings.h"
#include "components/viz/common/surfaces/frame_sink_id.h"
#include "components/viz/common/surfaces/parent_local_surface_id_allocator.h"
#include "mojo/public/cpp/bindings/associated_receiver.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "net/base/data_url.h"
#include "net/http/http_util.h"
#include "third_party/blink/public/common/web_preferences/web_preferences.h"
#include "third_party/blink/public/common/input/web_coalesced_input_event.h"
#include "third_party/blink/public/common/input/web_keyboard_event.h"
#include "third_party/blink/public/common/input/web_mouse_event.h"
#include "third_party/blink/public/common/input/web_mouse_wheel_event.h"
#include "third_party/blink/public/common/page/color_provider_color_maps.h"
#include "third_party/blink/public/common/frame/frame_policy.h"
#include "third_party/blink/public/common/page/drag_operation.h"
#include "third_party/blink/public/common/renderer_preferences/renderer_preferences.h"
#include "third_party/blink/public/mojom/frame/policy_container.mojom-blink.h"
#include "third_party/blink/public/mojom/page/prerender_page_param.mojom.h"
#include "third_party/blink/public/mojom/page/widget.mojom-blink.h"
#include "third_party/blink/public/mojom/widget/platform_widget.mojom-blink.h"
#include "third_party/blink/public/platform/scheduler/web_agent_group_scheduler.h"
#include "third_party/blink/public/platform/web_media_player.h"
#include "third_party/blink/public/platform/web_policy_container.h"
#include "third_party/blink/public/platform/web_security_origin.h"
#include "third_party/blink/public/platform/web_text_input_info.h"
#include "third_party/blink/public/web/web_document_loader.h"
#include "third_party/blink/public/web/web_frame_owner_properties.h"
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
#include "third_party/blink/renderer/core/frame/frame_owner.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/local_frame_view.h"
#include "third_party/blink/renderer/core/frame/visual_viewport.h"
#include "third_party/blink/renderer/core/frame/web_frame_widget_impl.h"
#include "third_party/blink/renderer/core/frame/manganese_history_hook.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/input/event_handler.h"
#include "third_party/blink/renderer/core/html/html_frame_owner_element.h"
#include "third_party/blink/renderer/core/html_names.h"
#include "third_party/blink/renderer/core/layout/hit_test_result.h"
#include "third_party/blink/renderer/core/layout/layout_box.h"
#include "third_party/blink/renderer/core/loader/document_loader.h"
#include "third_party/blink/renderer/core/page/focus_controller.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/core/page/page_animator.h"
#include "third_party/blink/renderer/core/paint/paint_layer_scrollable_area.h"
#include "third_party/blink/renderer/manganese/autofill.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/browser_interfaces.h"
#include "third_party/blink/renderer/manganese/compositor.h"
#include "third_party/blink/renderer/manganese/context_menu.h"
#include "third_party/blink/renderer/manganese/document_fetch.h"
#include "third_party/blink/renderer/manganese/downloads.h"
#include "third_party/blink/renderer/manganese/drag.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"
#include "third_party/blink/renderer/manganese/frame_policy.h"
#include "third_party/blink/renderer/manganese/gpu_presenter.h"
#include "third_party/blink/renderer/manganese/host_fonts.h"
#include "third_party/blink/renderer/manganese/media_player.h"
#include "third_party/blink/renderer/manganese/runtime.h"
#include "third_party/blink/renderer/manganese/session_history.h"
#include "third_party/blink/renderer/platform/heap/thread_state.h"
#include "third_party/blink/renderer/platform/scheduler/main_thread/main_thread_scheduler_impl.h"
#include "third_party/blink/renderer/platform/scheduler/public/thread_scheduler.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkCanvas.h"
#include "ui/display/screen_info.h"
#include "ui/display/screen_infos.h"
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/keycodes/dom/dom_key.h"
#include "ui/events/keycodes/dom/keycode_converter.h"
#include "ui/gfx/geometry/rect_conversions.h"

EM_JS(void, manganese_js_console, (int level, const char* text), {
  Module["host"]["console"](level, UTF8ToString(text));
});
// `same_document`: only the address changed, as with pushState(). `failed`: the
// document is an error page.
EM_JS(void,
      manganese_js_committed,
      (const char* url, int same_document, int failed), {
  Module["host"]["committed"](UTF8ToString(url), !!same_document, !!failed);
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

// Child frames removed since the last full collection.
int g_dropped_frames = 0;

// One frame of the page: the top one, or an iframe or frame in it. All are
// local frames, in one process; Blink's own origin checks keep them apart.
class FrameClient final : public blink::WebLocalFrameClient,
                          public HistoryFrame {
 public:
  FrameClient() { SessionHistory::Get().AddFrame(history_key_, this); }
  explicit FrameClient(std::string history_key)
      : owned_by_frame_(true), history_key_(std::move(history_key)) {
    SessionHistory::Get().AddFrame(history_key_, this);
  }
  ~FrameClient() override {
    SessionHistory::Get().RemoveFrame(history_key_, this);
  }

  // Fetches `url` and commits what comes back.
  void Navigate(std::unique_ptr<blink::WebNavigationInfo> info,
                NavigationSource source) {
    CancelFetch();
    const blink::KURL url = info->url_request.Url();
    if (blink::DocumentLoader::WillLoadUrlAsEmpty(url) ||
        !url.ProtocolIsInHttpFamily()) {
      LoadWithoutNetwork(blink::WebNavigationParams::CreateFromInfo(*info),
                         std::move(source));
      return;
    }
    auto params = blink::WebNavigationParams::CreateFromInfo(*info);
    if (!MayRequestInFrame(frame_, source, url, nullptr)) {
      CommitBlocked(std::move(params), source);
      return;
    }
    fetch_ = DocumentFetch::FromPage(
        static_cast<blink::WebLocalFrame*>(frame_), *info,
        base::BindOnce(&FrameClient::OnDocument,
                       navigation_factory_.GetWeakPtr(), std::move(params),
                       std::move(source)));
  }

  void NavigateFromHost(const GURL& url) {
    auto params = std::make_unique<blink::WebNavigationParams>();
    params->url = blink::WebURL(blink::KURL(url));
    params->is_browser_initiated = true;
    // Asking for the page that is there reloads it.
    const FrameState* current = SessionHistory::Get().Current(history_key_);
    if (current && current->url == url) {
      params->frame_load_type = blink::WebFrameLoadType::kReload;
    }
    CancelFetch();
    fetch_ = DocumentFetch::FromHost(
        url, base::BindOnce(&FrameClient::OnDocument,
                            navigation_factory_.GetWeakPtr(),
                            std::move(params), NavigationSource()));
  }

  // HistoryFrame:
  void TraverseTo(const FrameState& state, bool same_document) override {
    if (!frame_) {
      return;
    }
    CancelNavigation();
    if (same_document) {
      frame_->CommitSameDocumentNavigation(
          blink::WebURL(blink::KURL(state.url)),
          blink::WebFrameLoadType::kBackForward, state.item,
          /*is_client_redirect=*/false,
          /*has_transient_user_activation=*/false, blink::WebSecurityOrigin(),
          /*is_browser_initiated=*/true,
          /*has_ua_visual_transition=*/false, std::nullopt,
          /*should_skip_screenshot=*/false);
      return;
    }
    LoadHistoryItem(state, std::make_unique<blink::WebNavigationParams>());
  }

  // blink::WebLocalFrameClient:
  void BindToFrame(blink::WebNavigationControl* frame) override {
    frame_ = frame;
  }
  blink::WebLocalFrame* CreateChildFrame(
      blink::mojom::TreeScopeType scope,
      const blink::WebString& name,
      const blink::WebString& fallback_name,
      const blink::FramePolicy& frame_policy,
      const blink::WebFrameOwnerProperties& owner_properties,
      blink::FrameOwnerElementType owner_type,
      blink::WebPolicyContainerBindParams policy_container_bind_params,
      ukm::SourceId document_ukm_source_id,
      FinishChildFrameCreationFn finish_creation) override {
    auto* client = new FrameClient(history_key_ + "/" +
                                   std::to_string(next_child_++));
    blink::WebLocalFrame* child = frame_->CreateLocalChild(
        scope, client, /*interface_registry=*/nullptr,
        blink::LocalFrameToken());
    // The child keeps the empty interface broker, as the top frame does: what
    // is bound there answers during the call, and what depends on the origin
    // is given to each window below.
    finish_creation(
        child, blink::DocumentToken(), blink::InitiatorStateToken(),
        mojo::NullRemote(),
        std::make_unique<base::UnguessableToken>(
            base::UnguessableToken::Create()));
    // The initial about:blank may use these, and no commit announces it.
    ProvideStorageAreas(child);
    ProvideBlobUrlStore(child);
    return child;
  }
  void FrameDetached(blink::DetachReason reason) override {
    CancelNavigation();
    frame_->Close(reason);
    frame_ = nullptr;
    if (owned_by_frame_) {
      ++g_dropped_frames;
      delete this;
    }
  }
  void BeginNavigation(std::unique_ptr<blink::WebNavigationInfo> info) override {
    NavigationSource source = SourceOf(frame_, *info);
    // A frame made while its parent goes back or forward goes where it was.
    if (info->is_history_navigation_in_new_child_frame) {
      const FrameState* state = SessionHistory::Get().Current(history_key_);
      if (state && !state->item.IsNull() &&
          state->url != GURL(blink::KURL(info->url_request.Url()))) {
        if (frame_->WillStartNavigation(*info)) {
          PostLoadHistoryItem(*state);
        }
        return;
      }
    }
    if (blink::DocumentLoader::WillLoadUrlAsEmpty(info->url_request.Url()) &&
        frame_->IsOnInitialEmptyDocument()) {
      LoadWithoutNetwork(blink::WebNavigationParams::CreateFromInfo(*info),
                         std::move(source));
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
                                  navigation_factory_.GetWeakPtr(),
                                  std::move(info), std::move(source)));
  }
  // window.stop() and new navigations end the one under way.
  void AbortClientNavigation(bool for_new_navigation) override {
    CancelNavigation();
  }
  void DidCommitNavigation(
      blink::WebHistoryCommitType commit_type,
      bool should_reset_browser_interface_broker,
      const network::ParsedPermissionsPolicy& permissions_policy_header,
      const blink::DocumentPolicyFeatureState& document_policy_header)
      override {
    next_child_ = 0;
    ProvideStorageAreas(frame_);
    ProvideBlobUrlStore(frame_);
    RecordHistory(commit_type);
  }
  void DidFinishSameDocumentNavigation(
      blink::WebHistoryCommitType commit_type,
      bool is_synchronously_committed,
      blink::mojom::SameDocumentNavigationType type,
      bool is_client_redirect,
      const std::optional<blink::SameDocNavigationScreenshotDestinationToken>&
          screenshot_destination,
      base::UnguessableToken same_document_metrics_token,
      bool caused_by_ad) override {
    RecordHistory(commit_type);
    if (!owned_by_frame_) {
      manganese_js_committed(
          GURL(blink::KURL(frame_->GetDocumentLoader()->GetUrl()))
              .spec()
              .c_str(),
          1, 0);
    }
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
  void CancelFetch() { fetch_.reset(); }
  // Also forgets navigations that have yet to start, or to be answered.
  void CancelNavigation() {
    navigation_factory_.InvalidateWeakPtrs();
    CancelFetch();
  }

  // about:, data: and blob: documents, srcdoc included.
  void LoadWithoutNetwork(std::unique_ptr<blink::WebNavigationParams> params,
                          NavigationSource source) {
    const blink::KURL url = params->url;
    if (!MayRequestInFrame(frame_, source, url, nullptr)) {
      CommitBlocked(std::move(params), source);
      return;
    }
    if (url.IsAboutSrcdocUrl()) {
      blink::FrameOwner* owner =
          blink::To<blink::WebLocalFrameImpl>(frame_)->GetFrame()->Owner();
      auto* element = blink::DynamicTo<blink::HTMLFrameOwnerElement>(owner);
      if (!element ||
          !element->FastHasAttribute(blink::html_names::kSrcdocAttr)) {
        frame_->DidDropNavigation();
        return;
      }
      const std::string srcdoc =
          element->FastGetAttribute(blink::html_names::kSrcdocAttr).Utf8();
      FillDocument(params.get(), "text/html", srcdoc);
    } else if (url.ProtocolIsData()) {
      std::string mime_type;
      std::string charset;
      std::string data;
      if (!net::DataURL::Parse(GURL(url), &mime_type, &charset, &data)) {
        frame_->DidDropNavigation();
        return;
      }
      FillDocument(params.get(), mime_type, data, charset);
    } else if (url.ProtocolIs("blob")) {
      ReadBlobUrl(GURL(url).GetWithoutRef(),
                  base::BindOnce(&FrameClient::OnBlob,
                                 navigation_factory_.GetWeakPtr(),
                                 std::move(params), std::move(source)));
      return;
    } else if (!blink::DocumentLoader::WillLoadUrlAsEmpty(url)) {
      // A scheme for another program, such as mailto:.
      frame_->DidDropNavigation();
      return;
    }
    Commit(std::move(params), source, nullptr);
  }

  void OnBlob(std::unique_ptr<blink::WebNavigationParams> params,
              NavigationSource source,
              std::optional<BlobContents> blob) {
    if (!frame_) {
      return;
    }
    if (!blob) {
      CommitBlocked(std::move(params), source);
      return;
    }
    FillDocument(params.get(), blob->type,
                 std::string_view(base::as_string_view(
                     base::span(blob->bytes->data))));
    Commit(std::move(params), source, nullptr);
  }

  static void FillDocument(blink::WebNavigationParams* params,
                           const std::string& content_type,
                           std::string_view body,
                           std::string charset = std::string()) {
    std::string mime_type = content_type;
    bool had_charset = false;
    if (charset.empty()) {
      mime_type.clear();
      net::HttpUtil::ParseContentType(content_type, &mime_type, &charset,
                                      &had_charset, nullptr);
    }
    if (charset.empty() && params->url.ProtocolIs("about")) {
      charset = "UTF-8";
    }
    blink::WebNavigationParams::FillStaticResponse(
        params, blink::WebString::FromUtf8(mime_type),
        blink::WebString::FromUtf8(charset), base::span(body));
  }

  // An empty document of no origin, where one may not be shown.
  void CommitBlocked(std::unique_ptr<blink::WebNavigationParams> params,
                     const NavigationSource& source) {
    blink::WebNavigationParams::FillStaticResponse(
        params.get(), blink::WebString::FromUtf8("text/html"),
        blink::WebString::FromUtf8("UTF-8"), base::span_from_cstring(""));
    Commit(std::move(params), source, nullptr, /*blocked=*/true);
  }

  void PostLoadHistoryItem(const FrameState& state) {
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(&FrameClient::LoadHistoryItem,
                       navigation_factory_.GetWeakPtr(), state,
                       std::make_unique<blink::WebNavigationParams>()));
  }

  void LoadHistoryItem(const FrameState& state,
                       std::unique_ptr<blink::WebNavigationParams> params) {
    CancelFetch();
    const blink::KURL url(state.url);
    params->url = blink::WebURL(url);
    params->frame_load_type = blink::WebFrameLoadType::kBackForward;
    params->history_item = state.item;
    params->referrer = blink::WebString::FromUtf8(state.source.referrer);
    if (state.source.initiator_origin) {
      params->requestor_origin =
          blink::WebSecurityOrigin(state.source.initiator_origin->IsolatedCopy());
    }
    if (!url.ProtocolIsInHttpFamily()) {
      LoadWithoutNetwork(std::move(params), state.source);
    } else if (!MayRequestInFrame(frame_, state.source, url, nullptr)) {
      CommitBlocked(std::move(params), state.source);
    } else {
      fetch_ = DocumentFetch::FromHistory(
          frame_, GURL(state.url), state.source,
          base::BindOnce(&FrameClient::OnDocument,
                         navigation_factory_.GetWeakPtr(), std::move(params),
                         state.source));
    }
  }

  void OnDocument(std::unique_ptr<blink::WebNavigationParams> params,
                  NavigationSource source,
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
      Commit(std::move(params), source, nullptr, /*blocked=*/true);
      return;
    }
    // The document stays as it was when the answer is a file to be saved, or
    // says that there is nothing to show.
    if ((source.may_download && SaveIfAttachment(host)) ||
        host.status == 204 || host.status == 205) {
      frame_->DidDropNavigation();
      return;
    }
    const blink::KURL asked = params->url;
    const blink::KURL final_url(host.url);
    if (final_url != asked &&
        !MayRequestInFrame(frame_, source, final_url, &asked)) {
      CommitBlocked(std::move(params), source);
      return;
    }
    if (!MayShowInFrame(frame_, host)) {
      params->url = blink::WebURL(final_url);
      CommitBlocked(std::move(params), source);
      return;
    }
    const blink::WebURLResponse response = ToWebURLResponse(host);
    params->url = blink::WebURL(final_url);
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
    Commit(std::move(params), source, &host);
  }

  void Commit(std::unique_ptr<blink::WebNavigationParams> params,
              const NavigationSource& source,
              const HostResponse* response,
              bool blocked = false) {
    const blink::KURL url = params->url;
    PrepareCommit(frame_, source, response, blocked, params.get());
    params->navigation_timings.navigation_start = base::TimeTicks::Now();
    params->navigation_timings.fetch_start = base::TimeTicks::Now();
    committing_source_ = source;
    // The document's scripts run during this, and may remove the frame.
    base::WeakPtr<FrameClient> self = weak_factory_.GetWeakPtr();
    const bool top = !owned_by_frame_;
    frame_->CommitNavigation(std::move(params), nullptr);
    if (self && top) {
      manganese_js_committed(url.GetString().Utf8().c_str(), 0, blocked);
    }
  }

  void RecordHistory(blink::WebHistoryCommitType type) {
    FrameState state;
    frame_->UpdateCurrentHistoryItem();
    state.item = frame_->GetCurrentHistoryItem();
    state.url =
        GURL(blink::KURL(frame_->GetDocumentLoader()->GetUrl()));
    state.source = committing_source_;
    SessionHistory::Get().Committed(history_key_, state, type);
  }

  blink::WebNavigationControl* frame_ = nullptr;
  const bool owned_by_frame_ = false;
  const std::string history_key_;
  int next_child_ = 0;
  std::unique_ptr<DocumentFetch> fetch_;
  // Of the navigation that made the document, for going back to it.
  NavigationSource committing_source_;
  base::WeakPtrFactory<FrameClient> navigation_factory_{this};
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

  void Start(int width, int height, float scale, bool use_compositor) {
    blink::scheduler::WebThreadScheduler* scheduler = InitializeRuntime();
    has_gpu_ = InitializeGpu();
    composited_ = use_compositor && has_gpu_;
    if (composited_) {
      UseCompositor();
    }
    agent_group_scheduler_ = scheduler->CreateWebAgentGroupScheduler();
    web_view_ = blink::To<blink::WebViewImpl>(blink::WebView::Create(
        this, /*is_hidden=*/false, /*prerender_param=*/nullptr,
        /*fenced_frame_mode=*/std::nullopt, /*compositing_enabled=*/composited_,
        /*widgets_never_composited=*/!composited_, /*opener=*/nullptr,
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
    InitializeWidget(frame, gfx::Size(width, height), scale);
    SessionHistory::Get().SetView(web_view_);
    blink::SetManganeseHistoryHandler([](int offset) {
      // Not from within the script that asks.
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, base::BindOnce([](int offset) {
            SessionHistory::Get().Traverse(offset);
          }, offset));
    });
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
    if (composited_) {
      // The compositor draws nothing for a surface without an id.
      surface_ids_.GenerateId();
      Widget()->UpdateSurfaceAndScreenInfo(
          surface_ids_.GetCurrentLocalSurfaceId(), gfx::Rect(size_),
          ScreenOf(size_, scale));
    }
    Widget()->Resize(size_);
    web_view_->GetPage()->GetVisualViewport();
    needs_frame_ = true;
  }

  void Navigate(const GURL& url) { main_client_.NavigateFromHost(url); }
  void Traverse(int offset) { SessionHistory::Get().Traverse(offset); }

  // Runs what is ready to run.
  void Tick() {
    base::RunLoop().RunUntilIdle();
  }

  // Draws a frame if one is due: kNoFrame if none was, kPresented if it went
  // to the canvas through WebGPU, or else the address of its pixels.
  static constexpr uintptr_t kNoFrame = 0;
  static constexpr uintptr_t kPresented = 1;
  uintptr_t Frame() {
    if (composited_) {
      // One may have been finished by a timer since the last call.
      BeginCompositorFrame();
      Tick();
      return TakeCompositorFrameDrawn() ? kPresented : kNoFrame;
    }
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
    // Runs the steps that follow a frame, IntersectionObserver's among them,
    // which lazy loading and muted videos that start when in view rely on. A
    // compositor would ask for them.
    if (blink::LocalFrameView* view = MainFrame()->GetFrame()->View()) {
      view->DidBeginMainFrame();
      web_view_->GetPage()->Animator().PostAnimate();
    }
    if (SkCanvas* gpu_canvas = has_gpu_ ? BeginGpuFrame(size_.width(), size_.height())
                                    : nullptr) {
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

  // What the focused field is for, and what the host filled in (autofill.h).
  const char* Autofill() { return manganese::AutofillKind(FocusedFrame()); }
  void CommitAutofill() {
    manganese::CommitAutofill(FocusedFrame());
    needs_frame_ = true;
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
    g_dropped_frames = 0;
    blink::ThreadState::Current()->CollectAllGarbageForTesting(
        blink::ThreadState::StackState::kNoHeapPointers);
  }

  // A page that keeps dropping frames is never idle, and V8 does not see how
  // much their documents hold, so the heap would run out.
  void CollectDroppedFrames() {
    constexpr int kFramesBetweenCollections = 32;
    if (g_dropped_frames >= kFramesBetweenCollections) {
      CollectGarbage();
    }
  }

  // blink::WebNonCompositedWidgetClient:
  void ScheduleNonCompositedAnimation() override { needs_frame_ = true; }

 private:
  static display::ScreenInfos ScreenOf(const gfx::Size& size, float scale) {
    display::ScreenInfo screen;
    screen.device_scale_factor = scale;
    screen.rect = gfx::ScaleToEnclosingRect(gfx::Rect(size), 1 / scale);
    screen.available_rect = screen.rect;
    return display::ScreenInfos(screen);
  }

  blink::WebLocalFrameImpl* MainFrame() {
    return web_view_ ? web_view_->MainFrameImpl() : nullptr;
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
    return web_view_->GetPage()->GetFocusController().FocusedFrame();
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

  // Scrolls the nearest box under `point` that can move that way, going out
  // of frames into the ones around them, and then what pinch zoom shows of the
  // page.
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
    needs_frame_ = true;
    return area->GetScrollOffset() != before;
  }

  void InitializeWidget(blink::WebLocalFrame* frame,
                        const gfx::Size& size,
                        float scale) {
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
    if (composited_) {
      const cc::LayerTreeSettings settings = CompositorSettings(size, scale);
      frame_widget_impl->InitializeCompositing(
          ScreenOf(size, scale), &settings, mojo::NullRemote(),
          mojo::NullReceiver(), mojo::NullReceiver());
    } else {
      frame_widget_impl->InitializeNonCompositing(this);
    }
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
  viz::ParentLocalSurfaceIdAllocator surface_ids_;
  bool composited_ = false;  // Draws through Chromium's compositor.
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

EMSCRIPTEN_KEEPALIVE void manganese_start(int width,
                                          int height,
                                          float scale,
                                          int use_compositor) {
  Engine::Get().Start(width, height, scale, use_compositor);
}

EMSCRIPTEN_KEEPALIVE void manganese_resize(int width, int height, float scale) {
  Engine::Get().Resize(width, height, scale);
}

EMSCRIPTEN_KEEPALIVE void manganese_navigate(const char* url) {
  Engine::Get().Navigate(GURL(url));
}

// Back (negative) or forward in the page's session history.
EMSCRIPTEN_KEEPALIVE void manganese_traverse(int offset) {
  Engine::Get().Traverse(offset);
}

EMSCRIPTEN_KEEPALIVE void manganese_tick() {
  Engine::Get().Tick();
}

EMSCRIPTEN_KEEPALIVE uintptr_t manganese_frame() {
  return Engine::Get().Frame();
}

// For between tasks, as manganese_collect_garbage.
EMSCRIPTEN_KEEPALIVE void manganese_collect_dropped_frames() {
  Engine::Get().CollectDroppedFrames();
}

EMSCRIPTEN_KEEPALIVE void manganese_collect_garbage() {
  Engine::Get().CollectGarbage();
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
