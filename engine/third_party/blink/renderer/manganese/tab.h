// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// One tab: a page of its own, with its view, widget, history and top frame.
// The engine holds any number of them and shows one (engine.cc).

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_TAB_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_TAB_H_

#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/time/time.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/unguessable_token.h"
#include "base/values.h"
#include "components/viz/common/surfaces/parent_local_surface_id_allocator.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "services/network/public/mojom/web_sandbox_flags.mojom-shared.h"
#include "third_party/blink/public/mojom/page/widget.mojom-blink.h"
#include "third_party/blink/public/mojom/widget/platform_widget.mojom-blink.h"
#include "third_party/blink/public/platform/web_policy_container.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/platform/web_url.h"
#include "third_party/blink/public/web/web_non_composited_widget_client.h"
#include "third_party/blink/public/web/web_view_client.h"
#include "third_party/blink/renderer/manganese/frame_policy.h"
#include "third_party/blink/renderer/manganese/session_history.h"
#include "ui/gfx/geometry/size.h"
#include "url/gurl.h"

// Before a frame: says to the host whose it is.
extern "C" void manganese_js_tab_shown(int tab);

namespace blink {
class LocalFrame;
class WebFrameWidgetImpl;
class WebLocalFrame;
class WebLocalFrameImpl;
class WebView;
class WebViewImpl;
namespace scheduler {
class WebThreadScheduler;
}
}  // namespace blink

namespace manganese {

class FrameClient;

// As in desktop Chrome.
inline constexpr float kMaxPageScale = 4;

// What a new tab that a page opens gets from its opener.
struct OpenedBy {
  // The opening frame, or null if the new page is to have no handle on it.
  raw_ptr<blink::WebLocalFrame> frame = nullptr;
  blink::WebString name;
  network::mojom::WebSandboxFlags sandbox_flags =
      network::mojom::WebSandboxFlags::kNone;
  std::unique_ptr<blink::WebPolicyContainer> policy_container;
  blink::WebURL base_url;
};

class Tab final : public blink::WebViewClient,
                  public blink::WebNonCompositedWidgetClient {
 public:
  // Call once, before any tab is made.
  // `composited`: they draw through Chromium's compositor (compositor.h).
  static void Initialize(blink::scheduler::WebThreadScheduler* scheduler,
                         bool composited);
  static Tab* Find(int id);
  // The tab that `view` is the view of, or null.
  static Tab* Of(const blink::WebView* view);
  static int Count();
  // See SessionHistory.
  static void ReleaseLeftDocuments();
  // The size and pixel ratio that shown tabs have.
  static void SetScreen(const gfx::Size& size, float scale);
  // Whether the user can see the host's page, and so the tab in front.
  static void SetHostVisible(bool visible);

  // A tab that the host opens, or one that comes back. Its ids are positive.
  static Tab& Create(int id);
  // Gives back the memory of the page that has been out of sight for longest, if
  // for that long and if nothing would be lost by it. Its history stays, with where
  // it was scrolled to and what its session storage has, and it is loaded again when
  // the user comes back to it. Returns whether there was one.
  static bool PutOneAway(base::TimeDelta unseen_for);
  // That one, in the background, or says why not.
  static std::string PutAway(int id);
  static void CloseAway(int id);
  // The user typed something here, which the page may not have sent yet.
  void NoteTyped() { typed_ = true; }
  // A tab that a page or the user opens from `from`, with a negative id.
  // `by` is null for a page that gets no handle and no name.
  static Tab& Open(OpenedBy* by, bool visible);

  Tab(int id, OpenedBy* by, bool visible, std::string session = {});
  Tab(const Tab&) = delete;
  Tab& operator=(const Tab&) = delete;
  ~Tab() override;

  int id() const { return id_; }
  // The id of its sessionStorage, its own or a copy of its opener's.
  const std::string& session() const { return session_; }
  blink::WebViewImpl* view() { return web_view_; }
  blink::WebLocalFrameImpl* MainFrame();
  blink::WebFrameWidgetImpl* Widget();
  FrameClient& main_client() { return *main_client_; }
  SessionHistory& history() { return history_; }

  // Only the shown tab is visible, focused and drawn.
  bool shown() const { return shown_; }
  void Show();
  void Hide();
  // Whether it is the one that has the user's input.
  void SetFocused(bool focused);
  // The size and pixel ratio of where it is shown, which Fit() takes on.
  void SetPlace(const gfx::Size& size, float scale);
  void Fit();
  const gfx::Size& size() const { return size_; }
  void SetNeedsFrame() { needs_frame_ = true; }
  bool TakeNeedsFrame();

  // For the host.
  void Navigate(const GURL& url);
  void Traverse(int offset);
  void Close();
  // Closes it for good, without asking.
  base::OnceClosure DestroyClosure();
  // The user's answer to a page that asked to be asked before it is left.
  void Leave(bool proceed);

  // Runs `then` now, or, if the page wants to be asked first (beforeunload),
  // once the user agrees. `kind` is "close", "navigate" or "reload".
  void LeaveThen(const char* kind, base::OnceClosure then);
  bool OnConfirmUnload(bool is_reload);
  // The top frame committed a new document.
  void Committed();

  // Set when the page has just opened a tab in front of itself, until the user
  // returns to it. See popups.h.
  bool opened_popup() const { return opened_popup_; }
  void set_opened_popup() { opened_popup_ = true; }
  // A pop-up was not opened; the host is told, soon. `source` is what opening it
  // later goes by.
  void PopupBlocked(const GURL& url,
                    const NavigationSource& source,
                    bool too_many);
  // The pop-ups kept, for the user to open after all. Clears them.
  std::vector<std::pair<GURL, NavigationSource>> TakeBlockedPopups();

  // blink::WebNonCompositedWidgetClient:
  void ScheduleNonCompositedAnimation() override { needs_frame_ = true; }

 private:
  void UpdateCompositor();
  void InitializeWidget(blink::WebLocalFrame* frame);
  void AskToLeave(const char* kind);
  void Destroy();
  // Empty if it may be.
  std::string WhyNotPutAway();
  void ReportBlockedPopups();

  const int id_;
  const std::string session_;
  const base::UnguessableToken browsing_context_group_;
  SessionHistory history_;
  std::unique_ptr<FrameClient> main_client_;
  raw_ptr<blink::WebViewImpl> web_view_ = nullptr;
  mojo::AssociatedRemote<blink::mojom::blink::FrameWidget>
      frame_widget_remote_;
  mojo::AssociatedRemote<blink::mojom::blink::Widget> widget_remote_;
  gfx::Size place_;
  float place_scale_ = 0;
  gfx::Size size_;
  float scale_ = 0;
  viz::ParentLocalSurfaceIdAllocator surface_ids_;
  bool shown_ = false;
  bool typed_ = false;
  // The page wants to be asked before it is left; said since it was last seen.
  bool holds_on_ = false;
  base::TimeTicks hidden_;
  bool needs_frame_ = true;
  bool opened_popup_ = false;
  // Dispatching beforeunload for LeaveThen(), and whether the page asked.
  bool asking_ = false;
  bool asked_ = false;
  // What waits for the user's answer.
  base::OnceClosure leaving_;
  // Pop-ups blocked since the last commit, and whether the host has heard.
  std::vector<std::pair<GURL, NavigationSource>> blocked_;
  int blocked_count_ = 0;
  bool too_many_ = false;
  bool report_pending_ = false;
  base::WeakPtrFactory<Tab> weak_factory_{this};
};

// The view of the tab in front, or null.
blink::WebViewImpl* ActiveView();

// Tells the host about a tab: an object with a "type".
void NotifyHost(base::DictValue message);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_TAB_H_
