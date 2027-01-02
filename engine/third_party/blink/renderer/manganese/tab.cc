// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/tab.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>

#include <algorithm>
#include <map>
#include <optional>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/json/json_writer.h"
#include "base/no_destructor.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "cc/trees/layer_tree_host.h"
#include "cc/trees/layer_tree_settings.h"
#include "components/viz/common/surfaces/frame_sink_id.h"
#include "third_party/blink/public/common/dom_storage/session_storage_namespace_id.h"
#include "third_party/blink/public/common/page/color_provider_color_maps.h"
#include "third_party/blink/public/common/renderer_preferences/renderer_preferences.h"
#include "third_party/blink/public/common/web_preferences/web_preferences.h"
#include "third_party/blink/public/mojom/page/prerender_page_param.mojom.h"
#include "services/network/public/cpp/web_sandbox_flags.h"
#include "third_party/blink/public/platform/scheduler/web_agent_group_scheduler.h"
#include "third_party/blink/public/platform/scheduler/web_thread_scheduler.h"
#include "third_party/blink/public/platform/web_media_player.h"
#include "third_party/blink/public/web/web_settings.h"
#include "third_party/blink/public/web/web_view.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/exported/web_view_impl.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/manganese_history_hook.h"
#include "third_party/blink/renderer/core/frame/manganese_window_hook.h"
#include "third_party/blink/renderer/core/frame/web_frame_widget_impl.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/page/context_menu_controller.h"
#include "third_party/blink/renderer/core/page/focus_controller.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/manganese/memory_pressure.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/browser_interfaces.h"
#include "third_party/blink/renderer/manganese/compositor.h"
#include "third_party/blink/renderer/manganese/cursor.h"
#include "third_party/blink/renderer/manganese/dialogs.h"
#include "third_party/blink/renderer/manganese/favicon.h"
#include "third_party/blink/renderer/manganese/frame_client.h"
#include "third_party/blink/renderer/manganese/host_audio_device.h"
#include "third_party/blink/renderer/manganese/media_player.h"
#include "third_party/blink/renderer/manganese/site_permissions.h"
#include "third_party/blink/renderer/manganese/touch_input.h"
#include "third_party/blink/renderer/platform/scheduler/public/frame_scheduler.h"
#include "third_party/blink/renderer/platform/scheduler/public/thread_scheduler.h"
#include "ui/display/screen_info.h"
#include "ui/display/screen_infos.h"
#include "ui/gfx/geometry/rect_conversions.h"

// A message to the host about tabs, as JSON.
EM_JS_DEPS(manganese_tabs, "$UTF8ToString");
EM_JS(void, manganese_js_tab_message, (const char* json), {
  const host = Module["host"];
  if (host && host["tabs"]) {
    host["tabs"](UTF8ToString(json));
  }
});

// What is drawn next is this tab's. The host has a canvas for each place that
// it shows tabs in.
EM_JS(void, manganese_js_tab_shown, (int tab), {
  const host = Module["host"];
  if (host && host["tabShown"]) {
    host["tabShown"](tab);
  }
});

namespace manganese {

namespace {

using blink::mojom::blink::FrameWidget;
using blink::mojom::blink::FrameWidgetHost;
using blink::mojom::blink::Widget;
using blink::mojom::blink::WidgetHost;

// Blocked pop-ups whose addresses are kept, to be opened later.
constexpr size_t kBlockedKept = 20;

std::map<int, std::unique_ptr<Tab>>& Tabs() {
  static base::NoDestructor<std::map<int, std::unique_ptr<Tab>>> tabs;
  return *tabs;
}

std::unique_ptr<blink::scheduler::WebAgentGroupScheduler>& AgentGroup() {
  static base::NoDestructor<
      std::unique_ptr<blink::scheduler::WebAgentGroupScheduler>>
      scheduler;
  return *scheduler;
}

gfx::Size& ScreenSize() {
  static gfx::Size size;
  return size;
}
float g_screen_scale = 1;
bool g_composited = false;  // Tabs draw through Chromium's compositor.
bool g_host_visible = true;

display::ScreenInfos ScreenOf(const gfx::Size& size, float scale) {
  display::ScreenInfo screen;
  screen.device_scale_factor = scale;
  screen.rect = gfx::ScaleToEnclosingRect(gfx::Rect(size), 1 / scale);
  screen.available_rect = screen.rect;
  return display::ScreenInfos(screen);
}

viz::FrameSinkId NextFrameSinkId() {
  static uint32_t next = 0;
  return viz::FrameSinkId(1, ++next);
}

void Post(base::OnceClosure task) {
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
                                                              std::move(task));
}

// history.back() and the like, from a script in `frame`.
void OnHistoryRequest(blink::WebLocalFrame* frame, int offset) {
  if (Tab* tab = Tab::Of(frame->View())) {
    // Not from within the script that asks.
    Post(base::BindOnce(
        [](int id, int offset) {
          if (Tab* tab = Tab::Find(id)) {
            tab->Traverse(offset);
          }
        },
        tab->id(), offset));
  }
}

// window.close(), once beforeunload has let it.
void OnWindowClose(blink::WebViewImpl* view) {
  if (Tab* tab = Tab::Of(view)) {
    Post(tab->DestroyClosure());
  }
}

void OnWindowFocus(blink::WebViewImpl* view) {
  if (Tab* tab = Tab::Of(view)) {
    if (!tab->shown()) {
      base::DictValue message;
      message.Set("type", "tabFocus");
      message.Set("tab", tab->id());
      NotifyHost(std::move(message));
    }
  }
}

bool AskConfirmUnload(blink::LocalFrame* frame, bool is_reload) {
  auto* web_frame = blink::WebLocalFrameImpl::FromFrame(frame);
  Tab* tab = web_frame ? Tab::Of(web_frame->ViewImpl()) : nullptr;
  return !tab || tab->OnConfirmUnload(is_reload);
}

}  // namespace

void NotifyHost(base::DictValue message) {
  if (std::optional<std::string> json = base::WriteJson(message)) {
    manganese_js_tab_message(json->c_str());
  }
}

// static
void Tab::Initialize(blink::scheduler::WebThreadScheduler* scheduler,
                     bool composited) {
  g_composited = composited;
  if (composited) {
    UseCompositor();
  }
  AgentGroup() = scheduler->CreateWebAgentGroupScheduler();
  blink::SetManganeseHistoryHandler(&OnHistoryRequest);
  blink::SetManganeseWindowHooks(
      {&OnWindowClose, &OnWindowFocus, &AskConfirmUnload, &AskUser,
       &UpdateFavicon, &ShowCursor});
}

namespace {

// A tab that was put away.
struct Away {
  std::string session;
  SessionHistory::Kept history;
};
std::map<int, Away>& TabsAway() {
  static base::NoDestructor<std::map<int, Away>> away;
  return *away;
}

}  // namespace

// static
Tab* Tab::Find(int id) {
  auto it = Tabs().find(id);
  return it == Tabs().end() ? nullptr : it->second.get();
}

// static
Tab* Tab::Of(const blink::WebView* view) {
  for (const auto& [id, tab] : Tabs()) {
    if (tab->web_view_ == view) {
      return tab.get();
    }
  }
  return nullptr;
}

// static
int Tab::Count() {
  return static_cast<int>(Tabs().size());
}

// static
void Tab::ReleaseLeftDocuments() {
  for (const auto& [id, tab] : Tabs()) {
    tab->history_.ReleaseLeftDocuments();
  }
  for (auto& [id, away] : TabsAway()) {
    away.history.ReleaseLeftDocuments();
  }
}

// static
void Tab::SetScreen(const gfx::Size& size, float scale) {
  ScreenSize() = size;
  g_screen_scale = scale;
}

// static
void Tab::SetHostVisible(bool visible) {
  g_host_visible = visible;
  for (const auto& [id, tab] : Tabs()) {
    if (tab->shown_) {
      tab->web_view_->SetVisibilityState(
          visible ? blink::mojom::blink::PageVisibilityState::kVisible
                  : blink::mojom::blink::PageVisibilityState::kHidden,
          /*is_initial_state=*/false);
      tab->UpdateCompositor();
    }
  }
}

// static
Tab& Tab::Create(int id) {
  if (Tab* tab = Find(id)) {
    return *tab;
  }
  auto away = TabsAway().extract(id);
  auto tab = std::make_unique<Tab>(
      id, nullptr, /*visible=*/false,
      away.empty() ? std::string() : std::move(away.mapped().session));
  Tab& result = *tab;
  Tabs()[id] = std::move(tab);
  if (!away.empty()) {
    result.history_.Restore(std::move(away.mapped().history));
  }
  return result;
}

// By what Chrome goes when it discards tabs (discard_eligibility_policy.cc), and
// live connections.
std::string Tab::WhyNotPutAway() {
  using Feature = blink::SchedulingPolicy::Feature;
  blink::WebLocalFrameImpl* main = MainFrame();
  const FrameState* state = history_.Current("");
  if (shown_ || leaving_ || asking_ || !main) {
    return "in use";
  }
  // One that a page opened, or that opened another: they may talk to each other.
  if (id_ < 0 || !web_view_->GetPage()->RelatedPages().empty()) {
    return "another tab";
  }
  if (!state || !state->url.SchemeIsHTTPOrHTTPS() || state->item.IsNull() ||
      !state->item.HttpBody().IsNull()) {
    return "not to be loaded again";
  }
  if (typed_) {
    return "something typed";
  }
  if (holds_on_) {
    return "the page asks to stay";
  }
  if (!main->GetFrame()->GetDocument()->LoadEventFinished()) {
    return "loading";
  }
  if (HostAudioDevice::AnyPlaying()) {
    return "sound";  // Of scripts. It does not say whose.
  }
  for (blink::Frame* frame = main->GetFrame(); frame;
       frame = frame->Tree().TraverseNext()) {
    auto* local = blink::DynamicTo<blink::LocalFrame>(frame);
    if (!local || !local->GetDocument()) {
      continue;
    }
    // Elements that are in no document play too.
    if (HasPlayingMedia(*local)) {
      return "sound";
    }
    for (Feature feature :
         local->GetFrameScheduler()
             ->GetActiveFeaturesTrackedForBackForwardCacheMetrics()) {
      if (feature == Feature::kWebSocket || feature == Feature::kWebRTC ||
          feature == Feature::kWebTransport) {
        return "a connection";
      }
    }
  }
  // It tells of what happens there.
  if (SiteAllows(AskingOrigin(main->GetFrame()->DomWindow()),
                 SitePermission::kNotifications)) {
    return "notifications";
  }
  // As if it were closed. Many pages listen to this only to note that it happens,
  // so that they do says nothing.
  base::WeakPtr<Tab> self = weak_factory_.GetWeakPtr();
  asking_ = true;
  asked_ = false;
  base::TimeTicks opened;
  base::TimeTicks closed;
  const bool leave =
      main->DispatchBeforeUnloadEvent(/*is_reload=*/false, opened, closed);
  if (!self) {
    return "gone";
  }
  asking_ = false;
  holds_on_ = !leave;
  return leave ? std::string() : "the page asks to stay";
}

// static
std::string Tab::PutAway(int id) {
  Tab* const tab = Find(id);
  if (!tab) {
    return "gone";
  }
  if (std::string why = tab->WhyNotPutAway(); !why.empty()) {
    return why;
  }
  for (blink::Frame* frame = tab->MainFrame()->GetFrame(); frame;
       frame = frame->Tree().TraverseNext()) {
    if (auto* local = blink::DynamicTo<blink::LocalFrame>(frame)) {
      blink::WebLocalFrameImpl::FromFrame(local)->UpdateCurrentHistoryItem();
    }
  }
  auto node = Tabs().extract(id);
  tab->weak_factory_.InvalidateWeakPtrs();
  Away& away = TabsAway()[id];
  away.session = tab->session_;
  away.history = tab->history_.Take();
  tab->web_view_.ExtractAsDangling()->Close();
  NoteDroppedFrames(1000);
  return std::string();
}

// static
bool Tab::PutOneAway(base::TimeDelta unseen_for) {
  // By when they were last seen. Asking them runs scripts.
  std::vector<std::pair<base::TimeTicks, int>> unseen;
  const base::TimeTicks latest = base::TimeTicks::Now() - unseen_for;
  for (const auto& [id, tab] : Tabs()) {
    if (!tab->hidden_.is_null() && tab->hidden_ <= latest) {
      unseen.emplace_back(tab->hidden_, id);
    }
  }
  std::ranges::sort(unseen);
  return std::ranges::any_of(
      unseen, [](const auto& one) { return PutAway(one.second).empty(); });
}

// static
Tab& Tab::Open(OpenedBy* by, bool visible) {
  static int last_id = 0;
  const int id = --last_id;
  auto tab = std::make_unique<Tab>(id, by, visible);
  Tab& result = *tab;
  Tabs()[id] = std::move(tab);
  return result;
}

Tab::Tab(int id, OpenedBy* by, bool visible, std::string session)
    : id_(id),
      session_(session.empty() ? blink::AllocateSessionStorageNamespaceId()
                               : std::move(session)),
      // Pages that can reach each other share a browsing context group.
      browsing_context_group_(
          by && by->frame && Of(by->frame->View())
              ? Of(by->frame->View())->browsing_context_group_
              : base::UnguessableToken::Create()),
      history_(id),
      main_client_(FrameClient::CreateTop(*this)) {
  blink::WebView* opener =
      by && by->frame ? by->frame->View() : nullptr;
  web_view_ = blink::To<blink::WebViewImpl>(blink::WebView::Create(
      this, /*is_hidden=*/!visible, /*prerender_param=*/nullptr,
      /*fenced_frame_mode=*/std::nullopt, /*compositing_enabled=*/g_composited,
      /*widgets_never_composited=*/!g_composited, opener,
      mojo::NullAssociatedReceiver(), *AgentGroup(), session_,
      /*page_base_background_color=*/std::nullopt, browsing_context_group_,
      /*color_provider_colors=*/nullptr,
      /*history_index=*/-1, /*history_length=*/0));
  blink::web_pref::WebPreferences preferences;
  preferences.local_storage_enabled = true;
  preferences.dom_paste_enabled = true;
  preferences.plugins_enabled = false;
  // As in a desktop browser: sound needs the user to have touched the page.
  preferences.autoplay_policy =
      blink::mojom::AutoplayPolicy::kDocumentUserActivationRequired;
  ApplyTouchPreferences(&preferences);
  web_view_->SetWebPreferences(preferences);
  // A file or link dropped where the page does not take it is left alone: a
  // browser would open it, in a tab of its own.
  blink::RendererPreferences renderer_preferences =
      web_view_->GetRendererPreferences();
  renderer_preferences.can_accept_load_drops = false;
  web_view_->SetRendererPreferences(renderer_preferences);
  web_view_->UpdateColorProviders(
      blink::ColorProviderColorMaps::CreateDefault());
  web_view_->SetDefaultPageScaleLimits(1, kMaxPageScale);

  // A sandbox without allow-same-origin gives an origin of its own.
  std::unique_ptr<base::UnguessableToken> sandbox_origin;
  if (by && (by->sandbox_flags & network::mojom::WebSandboxFlags::kOrigin) !=
                network::mojom::WebSandboxFlags::kNone) {
    sandbox_origin = std::make_unique<base::UnguessableToken>(
        base::UnguessableToken::Create());
  }
  blink::WebLocalFrame* frame = blink::WebLocalFrame::CreateMainFrame(
      web_view_, main_client_.get(), nullptr, mojo::NullRemote(),
      blink::LocalFrameToken(), blink::DocumentToken(),
      blink::InitiatorStateToken(),
      by ? std::move(by->policy_container) : nullptr,
      by ? by->frame.get() : nullptr, by ? by->name : blink::WebString(),
      by ? by->sandbox_flags : network::mojom::WebSandboxFlags::kNone,
      by ? by->base_url : blink::WebURL(), std::move(sandbox_origin));
  InitializeWidget(frame);
  web_view_->DidAttachLocalMainFrame();
  history_.SetView(web_view_);
  // The initial about:blank may use these, and no commit announces it.
  ProvideStorageAreas(frame, session_);
  ProvideBlobUrlStore(frame);
  Fit();
}

Tab::~Tab() {
  NoteTabClosed();
  if (surface_ids_.HasValidLocalSurfaceId()) {
    ForgetSurface(surface_ids_.GetCurrentLocalSurfaceId());
  }
}

blink::WebLocalFrameImpl* Tab::MainFrame() {
  return web_view_ ? web_view_->MainFrameImpl() : nullptr;
}

blink::WebFrameWidgetImpl* Tab::Widget() {
  return MainFrame()->FrameWidgetImpl();
}

void Tab::InitializeWidget(blink::WebLocalFrame* frame) {
  mojo::AssociatedRemote<FrameWidget> frame_widget;
  auto frame_widget_receiver =
      frame_widget.BindNewEndpointAndPassDedicatedReceiver();
  mojo::AssociatedRemote<FrameWidgetHost> frame_widget_host;
  std::ignore = frame_widget_host.BindNewEndpointAndPassDedicatedReceiver();
  mojo::AssociatedRemote<manganese::Widget> widget;
  auto widget_receiver = widget.BindNewEndpointAndPassDedicatedReceiver();
  mojo::AssociatedRemote<manganese::WidgetHost> widget_host;
  std::ignore = widget_host.BindNewEndpointAndPassDedicatedReceiver();
  blink::WebFrameWidget* frame_widget_impl = frame->InitializeFrameWidget(
      frame_widget_host.Unbind(), std::move(frame_widget_receiver),
      widget_host.Unbind(), std::move(widget_receiver), NextFrameSinkId());
  if (g_composited) {
    const cc::LayerTreeSettings settings =
        CompositorSettings(ScreenSize(), g_screen_scale);
    frame_widget_impl->InitializeCompositing(
        ScreenOf(ScreenSize(), g_screen_scale), &settings, mojo::NullRemote(),
        mojo::NullReceiver(), mojo::NullReceiver());
    frame_widget_impl->SetCompositorVisible(shown_ && g_host_visible);
  } else {
    frame_widget_impl->InitializeNonCompositing(this);
  }
  frame_widget_remote_ = std::move(frame_widget);
  widget_remote_ = std::move(widget);
}

void Tab::SetPlace(const gfx::Size& size, float scale) {
  place_ = size;
  place_scale_ = scale;
}

void Tab::Fit() {
  if (place_.IsEmpty()) {
    SetPlace(ScreenSize(), g_screen_scale);
  }
  if (!MainFrame() || (size_ == place_ && scale_ == place_scale_)) {
    return;
  }
  size_ = place_;
  scale_ = place_scale_;
  web_view_->SetZoomFactorForDeviceScaleFactor(scale_,
                                               /*text_scale_multiplier=*/1);
  if (g_composited) {
    // The compositor draws nothing for a surface without an id.
    surface_ids_.GenerateId();
    SetSurface(surface_ids_.GetCurrentLocalSurfaceId(), id_, shown_);
    Widget()->UpdateSurfaceAndScreenInfo(surface_ids_.GetCurrentLocalSurfaceId(),
                                         gfx::Rect(size_),
                                         ScreenOf(size_, scale_));
  }
  Widget()->Resize(size_);
  // What window.outerWidth and screenX answer from: every tab is the window.
  const gfx::Rect rect(static_cast<int>(size_.width() / scale_),
                       static_cast<int>(size_.height() / scale_));
  widget_remote_->UpdateScreenRects(rect, rect, base::DoNothing());
  needs_frame_ = true;
}

void Tab::Show() {
  shown_ = true;
  holds_on_ = false;
  opened_popup_ = false;
  Fit();
  web_view_->SetVisibilityState(
      g_host_visible ? blink::mojom::blink::PageVisibilityState::kVisible
                     : blink::mojom::blink::PageVisibilityState::kHidden,
      /*is_initial_state=*/false);
  SetFocused(true);
  needs_frame_ = true;
  UpdateCompositor();
  // The canvas has another tab's page, which the compositor does not know.
  if (g_composited && MainFrame()) {
    // The accessor is named for tests, but is the only public one.
    Widget()->LayerTreeHostForTesting()->SetNeedsCommitWithForcedRedraw();
  }
}

void Tab::SetFocused(bool focused) {
  blink::FocusController& focus = web_view_->GetPage()->GetFocusController();
  if (focused) {
    focus.SetActive(true);
    focus.SetFocused(true);
  } else {
    web_view_->GetPage()->GetContextMenuController().ClearContextMenu();
    focus.SetFocused(false);
    focus.SetActive(false);
  }
}

void Tab::Hide() {
  shown_ = false;
  hidden_ = base::TimeTicks::Now();
  SetFocused(false);
  // The page's own scheduler throttles a hidden page's timers.
  web_view_->SetVisibilityState(
      blink::mojom::blink::PageVisibilityState::kHidden,
      /*is_initial_state=*/false);
  UpdateCompositor();
}

// A browser process would tell the widget, apart from the page. Without that, a
// hidden tab goes on drawing, and keeps its tiles.
void Tab::UpdateCompositor() {
  if (surface_ids_.HasValidLocalSurfaceId()) {
    SetSurface(surface_ids_.GetCurrentLocalSurfaceId(), id_, shown_);
  }
  if (g_composited && MainFrame()) {
    Widget()->SetCompositorVisible(shown_ && g_host_visible);
  }
}

bool Tab::TakeNeedsFrame() {
  return std::exchange(needs_frame_, false);
}

void Tab::Navigate(const GURL& url) {
  const FrameState* current = history_.Current("");
  LeaveThen(current && current->url == url ? "reload" : "navigate",
            base::BindOnce(
                [](base::WeakPtr<Tab> tab, const GURL& url) {
                  if (tab) {
                    tab->main_client_->NavigateFromHost(url);
                  }
                },
                weak_factory_.GetWeakPtr(), url));
}

void Tab::Traverse(int offset) {
  auto traverse = base::BindOnce(
      [](base::WeakPtr<Tab> tab, int offset) {
        if (tab) {
          tab->history_.Traverse(offset);
        }
      },
      weak_factory_.GetWeakPtr(), offset);
  if (history_.LeavesDocument(offset)) {
    LeaveThen("navigate", std::move(traverse));
  } else {
    std::move(traverse).Run();
  }
}

void Tab::Close() {
  LeaveThen("close", DestroyClosure());
}

base::OnceClosure Tab::DestroyClosure() {
  return base::BindOnce(
      [](base::WeakPtr<Tab> tab) {
        if (tab) {
          tab->Destroy();
        }
      },
      weak_factory_.GetWeakPtr());
}

void Tab::LeaveThen(const char* kind, base::OnceClosure then) {
  leaving_.Reset();
  if (!MainFrame()) {
    std::move(then).Run();
    return;
  }
  base::WeakPtr<Tab> self = weak_factory_.GetWeakPtr();
  asking_ = true;
  asked_ = false;
  base::TimeTicks opened;
  base::TimeTicks closed;
  const bool leave = MainFrame()->DispatchBeforeUnloadEvent(
      std::string_view(kind) == "reload", opened, closed);
  if (!self) {
    return;
  }
  asking_ = false;
  if (leave) {
    std::move(then).Run();
  } else if (asked_) {
    leaving_ = std::move(then);
    AskToLeave(kind);
  }
}

bool Tab::OnConfirmUnload(bool is_reload) {
  if (asking_) {
    asked_ = true;
  } else {
    // From window.close(), which gives up when told no: the tab is closed
    // later if the user agrees.
    leaving_ = DestroyClosure();
    AskToLeave("close");
  }
  return false;
}

void Tab::AskToLeave(const char* kind) {
  base::DictValue message;
  message.Set("type", "confirmLeave");
  message.Set("tab", id_);
  message.Set("kind", kind);
  NotifyHost(std::move(message));
}

void Tab::Leave(bool proceed) {
  base::OnceClosure then = std::move(leaving_);
  if (proceed && then) {
    std::move(then).Run();
  }
}

// static
void Tab::CloseAway(int id) {
  if (auto away = TabsAway().extract(id); !away.empty()) {
    DropSessionStorage(away.mapped().session);
    base::DictValue message;
    message.Set("type", "tabClosed");
    message.Set("tab", id);
    NotifyHost(std::move(message));
  }
}

void Tab::Destroy() {
  // Out of the table first: unload handlers must not find it, and `this` lives
  // until the end.
  auto node = Tabs().extract(id_);
  const int id = id_;
  weak_factory_.InvalidateWeakPtrs();
  // Detaches the frames, which runs pagehide and unload.
  web_view_.ExtractAsDangling()->Close();
  DropSessionStorage(session_);
  // The documents are freed at the next chance.
  NoteDroppedFrames(1000);
  base::DictValue message;
  message.Set("type", "tabClosed");
  message.Set("tab", id);
  NotifyHost(std::move(message));
}

void Tab::Committed() {
  typed_ = false;
  blocked_.clear();
  blocked_count_ = 0;
  too_many_ = false;
}

std::vector<std::pair<GURL, NavigationSource>> Tab::TakeBlockedPopups() {
  blocked_count_ = 0;
  too_many_ = false;
  return std::exchange(blocked_, {});
}

void Tab::PopupBlocked(const GURL& url,
                       const NavigationSource& source,
                       bool too_many) {
  ++blocked_count_;
  too_many_ |= too_many;
  // Only an address that means the same when opened later, without its opener.
  if (url.SchemeIsHTTPOrHTTPS() && blocked_.size() < kBlockedKept) {
    blocked_.emplace_back(url, source);
  }
  // Once for all that one task of the page's asks for.
  if (!report_pending_) {
    report_pending_ = true;
    Post(base::BindOnce(&Tab::ReportBlockedPopups, weak_factory_.GetWeakPtr()));
  }
}

void Tab::ReportBlockedPopups() {
  report_pending_ = false;
  if (!blocked_count_ || !MainFrame()) {
    return;
  }
  base::DictValue message;
  message.Set("type", "popupBlocked");
  message.Set("tab", id_);
  // The top page's origin as the engine knows it, never text from a page.
  message.Set("origin", MainFrame()
                            ->GetFrame()
                            ->DomWindow()
                            ->GetSecurityOrigin()
                            ->ToString()
                            .Utf8());
  message.Set("count", blocked_count_);
  message.Set("tooMany", too_many_);
  message.Set("openable", static_cast<int>(blocked_.size()));
  NotifyHost(std::move(message));
}

}  // namespace manganese

extern "C" {

// Closes a tab, asking it first (beforeunload).
EMSCRIPTEN_KEEPALIVE void manganese_close_tab(int id) {
  if (manganese::Tab* tab = manganese::Tab::Find(id)) {
    tab->Close();
  } else {
    manganese::Tab::CloseAway(id);
  }
}

// The user's answer to "confirmLeave".
EMSCRIPTEN_KEEPALIVE void manganese_leave(int id, int proceed) {
  if (manganese::Tab* tab = manganese::Tab::Find(id)) {
    tab->Leave(proceed);
  }
}

}  // extern "C"
