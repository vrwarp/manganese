// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/frame_client.h"

#include <emscripten/em_js.h>
#include <malloc.h>

#include <algorithm>
#include <optional>
#include <string>
#include <utility>

#include "base/strings/string_util.h"
#include "base/strings/strcat.h"
#include "base/strings/escape.h"
#include "base/containers/span.h"
#include "base/memory/raw_ref.h"
#include "base/strings/string_view_util.h"
#include "base/task/single_thread_task_runner.h"
#include "base/unguessable_token.h"
#include "base/values.h"
#include "net/base/data_url.h"
#include "net/http/http_util.h"
#include "partition_alloc/manganese_page_pool.h"
#include "third_party/blink/public/common/frame/frame_policy.h"
#include "third_party/blink/public/mojom/frame/policy_container.mojom-blink.h"
#include "third_party/blink/public/platform/web_media_player.h"
#include "third_party/blink/public/platform/web_policy_container.h"
#include "third_party/blink/public/platform/web_security_origin.h"
#include "third_party/blink/public/web/web_document_loader.h"
#include "third_party/blink/public/web/web_frame_owner_properties.h"
#include "third_party/blink/public/web/web_console_message.h"
#include "third_party/blink/public/web/web_local_frame_client.h"
#include "third_party/blink/public/web/web_navigation_control.h"
#include "third_party/blink/public/web/web_navigation_params.h"
#include "third_party/blink/public/web/web_picture_in_picture_window_options.h"
#include "third_party/blink/public/web/web_window_features.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/dom/element.h"
#include "third_party/blink/renderer/core/frame/frame_owner.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/local_frame_view.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/html/html_frame_owner_element.h"
#include "third_party/blink/renderer/core/html_names.h"
#include "third_party/blink/renderer/core/loader/document_loader.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/browser_interfaces.h"
#include "third_party/blink/renderer/manganese/context_menu.h"
#include "third_party/blink/renderer/platform/blob/manganese_blob_memory.h"
#include "third_party/blink/renderer/manganese/document_fetch.h"
#include "third_party/blink/renderer/manganese/downloads.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"
#include "third_party/blink/renderer/manganese/frame_policy.h"
#include "third_party/blink/renderer/manganese/media_player.h"
#include "third_party/blink/renderer/manganese/popups.h"
#include "third_party/blink/renderer/manganese/session_history.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/blink/renderer/manganese/missing.h"
#include "third_party/blink/renderer/manganese/service_workers.h"
#include "third_party/blink/renderer/manganese/workers.h"
#include "third_party/blink/public/platform/modules/service_worker/web_service_worker_provider.h"
#include "media/base/output_device_info.h"
#include "third_party/blink/public/platform/web_worker_fetch_context.h"
#include "v8/include/v8-context.h"
#include "v8/include/v8-object.h"
#include "v8/include/v8-primitive.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"

EM_JS(void, manganese_js_console, (int level, const char* text), {
  Module["host"]["console"](level, UTF8ToString(text));
});
// `same_document`: only the address changed, as with pushState(). `failed`: the
// document is an error page.
EM_JS(void,
      manganese_js_committed,
      (int tab, const char* url, int same_document, int failed), {
  Module["host"]["committed"](UTF8ToString(url), !!same_document, !!failed,
                              tab);
});
// A PDF, which the host shows over the tab: shell/pdf.js.
EM_JS(void,
      manganese_js_pdf,
      (int tab, const char* name, const uint8_t* bytes, int length), {
        Module["host"]["pdf"](tab, UTF8ToString(name),
                              HEAPU8.slice(bytes, bytes + length));
      });
EM_JS(void, manganese_js_title, (int tab, const char* title), {
  Module["host"]["title"](UTF8ToString(title), tab);
});

// In v8/src/heap/cppgc-js/cpp-heap.cc.
extern "C" constinit thread_local size_t manganese_cpp_heap_allocated;
extern "C" constinit thread_local size_t manganese_cpp_heap_marked;

namespace manganese {

namespace {

// Child frames removed since the last full collection.
bool g_frames_dropped = false;  // Since this was last looked at.
bool g_dropped_since_collection = false;
size_t g_memory_after_collection = 0;
int g_collections = 0;

// Of malloc, and the pages of both heaps. Walks all of the first, so not for every
// task.
size_t MemoryInUse() {
  return static_cast<uint32_t>(mallinfo().uordblks) +
         partition_alloc::internal::g_manganese_page_pool.Taken();
}

// One frame of a tab: the top one, or an iframe or frame in it.
class FrameClientImpl final : public FrameClient {
 public:
  explicit FrameClientImpl(Tab& tab) : tab_(tab) {
    tab_->history().AddFrame(history_key_, this);
  }
  FrameClientImpl(Tab& tab, std::string history_key)
      : tab_(tab), owned_by_frame_(true),
        history_key_(std::move(history_key)) {
    tab_->history().AddFrame(history_key_, this);
  }
  ~FrameClientImpl() override {
    tab_->history().RemoveFrame(history_key_, this);
  }

  // Fetches `url` and commits what comes back.
  void Navigate(std::unique_ptr<blink::WebNavigationInfo> info,
                NavigationSource source) override {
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
        base::BindOnce(&FrameClientImpl::OnDocument,
                       navigation_factory_.GetWeakPtr(), std::move(params),
                       std::move(source)));
  }

  void NavigateFromHost(const GURL& url) override {
    auto params = std::make_unique<blink::WebNavigationParams>();
    params->url = blink::WebURL(blink::KURL(url));
    params->is_browser_initiated = true;
    // Asking for the page that is there reloads it.
    const FrameState* current = tab_->history().Current(history_key_);
    if (current && current->url == url) {
      params->frame_load_type = blink::WebFrameLoadType::kReload;
    }
    CancelFetch();
    from_host_ = true;
    const bool reload =
        params->frame_load_type == blink::WebFrameLoadType::kReload;
    fetch_ = DocumentFetch::FromHost(
        url, reload, base::BindOnce(&FrameClientImpl::OnDocument,
                            navigation_factory_.GetWeakPtr(),
                            std::move(params), NavigationSource()));
  }

  void NavigateFromLink(const GURL& url,
                        const NavigationSource& source) override {
    CancelFetch();
    fetch_ = DocumentFetch::FromHistory(
        static_cast<blink::WebLocalFrame*>(frame_), url, source,
        /*traversal=*/false,
        base::BindOnce(&FrameClientImpl::OnDocument,
                       navigation_factory_.GetWeakPtr(),
                       LinkParams(url, source),
                       source));
  }

  // HistoryFrame:
  void NoteState() override {
    if (frame_ && !frame_->IsOnInitialEmptyDocument()) {
      frame_->UpdateCurrentHistoryItem();
    }
  }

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
    auto* client = new FrameClientImpl(
        *tab_, history_key_ + "/" + std::to_string(next_child_++));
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
    ProvideStorageAreas(child, tab_->session());
    ProvideBlobUrlStore(child);
    return child;
  }
  void FrameDetached(blink::DetachReason reason) override {
    CancelNavigation();
    frame_->Close(reason);
    frame_ = nullptr;
    NoteServiceWorkerClientGone();
    if (owned_by_frame_) {
      NoteDroppedFrames(1);
      delete this;
    }
  }
  void BeginNavigation(std::unique_ptr<blink::WebNavigationInfo> info) override {
    NavigationSource source = SourceOf(frame_, *info);
    // A frame made while its parent goes back or forward goes where it was.
    if (info->is_history_navigation_in_new_child_frame) {
      const FrameState* state = tab_->history().Current(history_key_);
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
    // A modified click or a middle click asks for a tab of its own.
    if (const auto policy = info->navigation_policy;
        policy == blink::kWebNavigationPolicyNewBackgroundTab ||
        policy == blink::kWebNavigationPolicyNewForegroundTab ||
        policy == blink::kWebNavigationPolicyNewWindow ||
        policy == blink::kWebNavigationPolicyNewPopup) {
      OpenClickInNewTab(*tab_, frame_, std::move(info), std::move(source));
      return;
    }
    if (owned_by_frame_ || frame_->IsOnInitialEmptyDocument()) {
      StartNavigation(std::move(info), std::move(source));
      return;
    }
    const GURL url(blink::KURL(info->url_request.Url()));
    // As in Chrome, a page may not take the top of a tab to a data: URL.
    if (url.SchemeIs(url::kDataScheme) && info->initiator_frame_token) {
      frame_->AddMessageToConsole(blink::WebConsoleMessage(
          blink::mojom::ConsoleMessageLevel::kError,
          "Not allowed to navigate top frame to data URL."));
      return;
    }
    if (IsTabUnder(*tab_, frame_, *info)) {
      return;
    }
    const bool reload =
        info->frame_load_type == blink::WebFrameLoadType::kReload;
    // Runs now, unless the page asks to be asked first.
    // Bound to the frame, not to navigation_factory_: a refusal of Blink's
    // own cancels the client's navigations, and this one is yet to be.
    tab_->LeaveThen(
        reload ? "reload" : "navigate",
        base::BindOnce(&FrameClientImpl::StartNavigation,
                       weak_factory_.GetWeakPtr(), std::move(info),
                       std::move(source)));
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
    NoteDroppedFrames(1);  // The document that was there.
    next_child_ = 0;
    ProvideStorageAreas(frame_, tab_->session());
    ProvideBlobUrlStore(frame_);
    NoteServiceWorkerClientGone();
    NoteServiceWorkerClient(frame_);
    if (!owned_by_frame_) {
      tab_->Committed();
    }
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
          tab_->id(),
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
  scoped_refptr<blink::WebWorkerFetchContext> CreateWorkerFetchContext(
      blink::WebDedicatedWorkerHostFactoryClient*) override {
    return manganese::CreateWorkerFetchContext(frame_);
  }
  std::unique_ptr<blink::WebServiceWorkerProvider> CreateServiceWorkerProvider()
      override {
    return ManganeseHasThreads()
               ? manganese::CreateServiceWorkerProvider(frame_)
               : nullptr;
  }
  std::unique_ptr<blink::URLLoader> CreateURLLoaderForTesting() override {
    return std::make_unique<FetchLoader>(
        static_cast<blink::WebLocalFrameImpl*>(frame_)->GetFrame()->DomWindow());
  }
  // The host plays all sound, on the output that it is set to. Left to itself
  // Blink asks an audio process, and waits for ever.
  std::optional<media::OutputDeviceStatus>
  CheckIfAudioSinkExistsAndIsAuthorized(
      const blink::WebString& sink_id) override {
    const std::string id = sink_id.Utf8();
    return id.empty() || id == "default"
               ? media::OUTPUT_DEVICE_STATUS_OK
               : media::OUTPUT_DEVICE_STATUS_ERROR_NOT_FOUND;
  }
  void DidCreateScriptContext(v8::Local<v8::Context> context,
                              int32_t world_id) override {
    HideWhatIsMissing(context);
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
      manganese_js_title(tab_->id(), title.Utf8().c_str());
    }
  }
  // Named for tests, but the one call Blink makes here with a context menu
  // that the page did not cancel.
  void UpdateContextMenuDataForTesting(
      const blink::ContextMenuData& data,
      const std::optional<gfx::Point>&) override {
    // A hidden tab gets no input, but its scripts may fake some.
    if (tab_->shown()) {
      ShowHostContextMenu(frame_, data);
    }
  }
  // window.open(), and target=_blank. Null if it is blocked.
  blink::WebView* CreateNewWindow(
      const blink::WebURLRequest& request,
      const blink::WebWindowFeatures& features,
      const blink::WebString& name,
      const gfx::Rect& requested_screen_rect,
      blink::WebNavigationPolicy policy,
      network::mojom::WebSandboxFlags sandbox_flags,
      const blink::SessionStorageNamespaceId& session_storage_namespace_id,
      bool& consumed_user_gesture,
      const std::optional<blink::WebPictureInPictureWindowOptions>&
          pip_options,
      const blink::WebURL& base_url) override {
    if (pip_options) {
      return nullptr;
    }
    return OpenWindow(*tab_, frame_, request, features, name, policy,
                      sandbox_flags, base_url, consumed_user_gesture);
  }
  bool IsPluginHandledExternally(const blink::WebElement&,
                                 const blink::WebURL&,
                                 const blink::WebString&) override {
    return false;
  }

 private:
  static std::unique_ptr<blink::WebNavigationParams> LinkParams(
      const GURL& url,
      const NavigationSource& source) {
    auto params = std::make_unique<blink::WebNavigationParams>();
    params->url = blink::WebURL(blink::KURL(url));
    params->referrer = blink::WebString::FromUtf8(source.referrer);
    if (source.initiator_origin) {
      params->requestor_origin = blink::WebSecurityOrigin(
          source.initiator_origin->IsolatedCopy());
    }
    return params;
  }

  void StartNavigation(std::unique_ptr<blink::WebNavigationInfo> info,
                       NavigationSource source) {
    if (!frame_ || !frame_->WillStartNavigation(*info)) {
      return;
    }
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&FrameClientImpl::Navigate,
                                  navigation_factory_.GetWeakPtr(),
                                  std::move(info), std::move(source)));
  }

  void CancelFetch() { fetch_.reset(); }
  // Also forgets navigations that have yet to start, or to be answered.
  void CancelNavigation() {
    navigation_factory_.InvalidateWeakPtrs();
    CancelFetch();
    EndHostNavigation();
  }

  // The host shows the address it asked for until told that nothing will come
  // of it: a page that stays must not seem to be there.
  void EndHostNavigation() {
    if (from_host_) {
      from_host_ = false;
      base::DictValue message;
      message.Set("type", "navigationDropped");
      message.Set("tab", tab_->id());
      NotifyHost(std::move(message));
    }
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
                  base::BindOnce(&FrameClientImpl::OnBlob,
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
    if (IsPdf(blob->type)) {
      CommitPdf(std::move(params), source, nullptr, blob->bytes->data);
      return;
    }
    FillDocument(params.get(), blob->type,
                 std::string_view(base::as_string_view(
                     base::span(blob->bytes->data))));
    Commit(std::move(params), source, nullptr);
  }

  static bool IsPdf(std::string_view content_type) {
    return base::EqualsCaseInsensitiveASCII(
        base::TrimWhitespaceASCII(content_type.substr(0, content_type.find(';')),
                                  base::TRIM_ALL),
        "application/pdf");
  }

  // Blink has nothing to show one with. The document is empty but for its title, and
  // the host shows the file over it, or, in a frame, has a link to a tab of its own.
  void CommitPdf(std::unique_ptr<blink::WebNavigationParams> params,
                 const NavigationSource& source,
                 const HostResponse* response,
                 const std::vector<uint8_t>& bytes) {
    const GURL url(blink::KURL(params->url));
    std::string name = base::UnescapeURLComponent(
        url.ExtractFileName(), base::UnescapeRule::SPACES |
                                   base::UnescapeRule::PATH_SEPARATORS);
    if (name.empty() || url.SchemeIsBlob()) {
      name = "document.pdf";
    }
    const bool top = !owned_by_frame_;
    std::string page = base::StrCat(
        {"<!doctype html><meta charset=utf-8><title>", base::EscapeForHTML(name),
         "</title>"});
    if (!top) {
      page += base::StrCat(
          {"<body style=\"font:16px system-ui;text-align:center;padding:40px\">"
           "<a target=_blank href=\"",
           base::EscapeForHTML(url.spec()), "\">", base::EscapeForHTML(name),
           "</a>"});
    }
    blink::WebNavigationParams::FillStaticResponse(
        params.get(), blink::WebString::FromUtf8("text/html"),
        blink::WebString::FromUtf8("UTF-8"), base::span(page));
    const int tab_id = tab_->id();
    Commit(std::move(params), source, response);
    if (top) {
      manganese_js_pdf(tab_id, name.c_str(), bytes.data(),
                       static_cast<int>(bytes.size()));
    }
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
        base::BindOnce(&FrameClientImpl::LoadHistoryItem,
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
          frame_, GURL(state.url), state.source, /*traversal=*/true,
          base::BindOnce(&FrameClientImpl::OnDocument,
                         navigation_factory_.GetWeakPtr(), std::move(params),
                         state.source));
    }
  }

  void OnDocument(std::unique_ptr<blink::WebNavigationParams> params,
                  NavigationSource source,
                  HostResponse host) {
    std::unique_ptr<ArrivingBody> rest;
    base::TimeTicks started;
    if (fetch_) {
      rest = fetch_->TakeRest();
      started = fetch_->started();
    }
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
      EndHostNavigation();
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
    blink::WebURLResponse response = ToWebURLResponse(host);
    params->url = blink::WebURL(final_url);
    // What a redirect, or a reload, made of the request.
    params->referrer = blink::WebString::FromUtf8(
        host.referrer.is_valid() ? host.referrer.spec() : std::string());
    params->http_method = blink::WebString::FromUtf8(host.method);
    if (host.method != "POST") {
      params->http_body.Reset();
    }
    if (host.status == 200 && IsPdf(response.MimeType().Utf8())) {
      CommitPdf(std::move(params), source, &host, host.body);
      return;
    }
    if (rest) {
      response.SetExpectedContentLength(-1);
      params->body_loader = std::move(rest);
    } else {
      blink::WebNavigationParams::FillStaticResponse(
          params.get(), response.MimeType(), blink::WebString::FromUtf8("UTF-8"),
          base::as_chars(base::span(host.body)));
    }
    params->response = response;
    Commit(std::move(params), source, &host, /*blocked=*/false, started);
  }

  void Commit(std::unique_ptr<blink::WebNavigationParams> params,
              const NavigationSource& source,
              const HostResponse* response,
              bool blocked = false,
              base::TimeTicks started = base::TimeTicks()) {
    const blink::KURL url = params->url;
    PrepareCommit(frame_, source, response, blocked, params.get());
    if (started.is_null()) {
      started = base::TimeTicks::Now();
    }
    params->navigation_timings.navigation_start = started;
    params->navigation_timings.fetch_start = started;
    committing_source_ = source;
    from_host_ = false;
    // The document's scripts run during this, and may remove the frame.
    base::WeakPtr<FrameClientImpl> self = weak_factory_.GetWeakPtr();
    const bool top = !owned_by_frame_;
    const int tab_id = tab_->id();
    frame_->CommitNavigation(std::move(params), nullptr);
    if (self && top) {
      manganese_js_committed(tab_id, url.GetString().Utf8().c_str(), 0,
                             blocked);
    }
  }

  void RecordHistory(blink::WebHistoryCommitType type) {
    FrameState state;
    frame_->UpdateCurrentHistoryItem();
    state.item = frame_->GetCurrentHistoryItem();
    state.url =
        GURL(blink::KURL(frame_->GetDocumentLoader()->GetUrl()));
    state.source = committing_source_;
    tab_->history().Committed(history_key_, state, type);
  }

  // Outlives the frame.
  const raw_ref<Tab> tab_;
  blink::WebNavigationControl* frame_ = nullptr;
  const bool owned_by_frame_ = false;
  const std::string history_key_;
  int next_child_ = 0;
  // The host's address is being loaded.
  bool from_host_ = false;
  std::unique_ptr<DocumentFetch> fetch_;
  // Of the navigation that made the document, for going back to it.
  NavigationSource committing_source_;
  base::WeakPtrFactory<FrameClientImpl> navigation_factory_{this};
  base::WeakPtrFactory<FrameClientImpl> weak_factory_{this};
};

}  // namespace

std::unique_ptr<FrameClient> FrameClient::CreateTop(Tab& tab) {
  return std::make_unique<FrameClientImpl>(tab);
}

void NoteDroppedFrames(int count) {
  if (count > 0) {
    g_frames_dropped = true;
    g_dropped_since_collection = true;
  }
}

bool ShouldCollectDroppedFrames() {
  // V8 cannot collect Blink's heap during a task (see Heap::CollectGarbage), so
  // its limits leave that out, and this is the limit for it.
  // Best when a page has just gone: there is most to collect then, and the user
  // waits for the next one anyway. So do it early there, and else late, as it
  // would interrupt what goes on.
  constexpr size_t kLeastAllocated = 96 * 1024 * 1024;
  constexpr size_t kLeastWhenDropped = 24 * 1024 * 1024;
  if (BlobMemory::WantsCollection()) {
    return true;
  }
  if (manganese_cpp_heap_allocated >
      (g_frames_dropped
           ? kLeastWhenDropped
           : std::max(kLeastAllocated, manganese_cpp_heap_marked))) {
    g_frames_dropped = false;
    return true;
  }
  // A page that keeps dropping frames is never idle, and V8 does not see how
  // much their documents hold, so the heap would only grow.
  if (!std::exchange(g_frames_dropped, false)) {
    return false;
  }
  constexpr size_t kLeast = 32 * 1024 * 1024;
  return MemoryInUse() > g_memory_after_collection +
                             std::max(kLeast, g_memory_after_collection / 4);
}

int CollectionsOfDroppedFrames() {
  return g_collections;
}

bool IsWorthCollectingWhenIdle() {
  constexpr size_t kLittle = 4 * 1024 * 1024;
  return g_dropped_since_collection || manganese_cpp_heap_allocated > kLittle;
}

void DroppedFramesCollected() {
  g_dropped_since_collection = false;
  ++g_collections;
  BlobMemory::Collected();
  g_memory_after_collection = MemoryInUse();
}

}  // namespace manganese
