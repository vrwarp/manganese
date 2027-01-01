// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/popups.h"

#include <emscripten/emscripten.h>

#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/task/single_thread_task_runner.h"
#include "base/values.h"
#include "third_party/blink/public/mojom/frame/user_activation_update_types.mojom-blink.h"
#include "third_party/blink/public/platform/web_security_origin.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/platform/web_url.h"
#include "third_party/blink/public/platform/web_url_request.h"
#include "third_party/blink/public/web/web_console_message.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_navigation_control.h"
#include "third_party/blink/public/web/web_navigation_params.h"
#include "third_party/blink/public/web/web_window_features.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/exported/web_view_impl.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/modules/storage/dom_window_storage.h"
#include "third_party/blink/renderer/modules/storage/storage_area.h"
#include "third_party/blink/renderer/platform/bindings/exception_state.h"
#include "third_party/blink/renderer/manganese/browser_interfaces.h"
#include "third_party/blink/renderer/manganese/frame_client.h"
#include "third_party/blink/renderer/manganese/frame_policy.h"
#include "third_party/blink/renderer/manganese/site_permissions.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "third_party/blink/renderer/platform/weborigin/security_policy.h"

namespace manganese {

namespace {

// Enough for any use, and few enough for a page that opens them in a loop not
// to exhaust the memory. The user's own clicks get a few more.
constexpr int kMaxTabsFromScript = 32;
constexpr int kMaxTabs = 40;

blink::LocalFrame* CoreFrame(blink::WebNavigationControl* frame) {
  return blink::To<blink::WebLocalFrameImpl>(
             static_cast<blink::WebLocalFrame*>(frame))
      ->GetFrame();
}

// A navigation to `url` that `frame` asks for, as if it had made it itself.
NavigationSource SourceFrom(blink::LocalFrame& frame, const GURL& url) {
  blink::LocalDOMWindow& window = *frame.DomWindow();
  NavigationSource source;
  source.initiator_origin = window.GetSecurityOrigin();
  source.referrer = blink::SecurityPolicy::GenerateReferrer(
                        window.GetReferrerPolicy(), blink::KURL(url),
                        window.OutgoingReferrer())
                        .referrer.Utf8();
  return source;
}

// Whether `frame`, in `from`, may open a tab for `url` now. Uses up the user's
// gesture if so.
bool MayOpen(Tab& from,
             blink::LocalFrame& frame,
             const GURL& url,
             bool referrer,
             int limit,
             bool* consumed) {
  const bool gesture =
      blink::LocalFrame::HasTransientUserActivation(&frame);
  // Allowing is for the site in the address bar, as in Chrome.
  const std::string origin = from.MainFrame()
                                 ->GetFrame()
                                 ->DomWindow()
                                 ->GetSecurityOrigin()
                                 ->ToString()
                                 .Utf8();
  const bool allowed =
      gesture || SiteAllows(origin, SitePermission::kPopups);
  if (!allowed || Tab::Count() >= limit) {
    NavigationSource source = SourceFrom(frame, url);
    if (!referrer) {
      source.referrer.clear();
    }
    from.PopupBlocked(url, source, allowed);
    return false;
  }
  if (gesture) {
    blink::LocalFrame::ConsumeTransientUserActivation(&frame);
    if (consumed) {
      *consumed = true;
    }
  }
  return true;
}

// Without the address: the host shows only what has committed, or the new tab,
// which its opener may write into, would seem to be the site it names.
// `features` are those of a pop-up, which the host shows in a window over the
// page, or null.
void AnnounceTab(const Tab& tab,
                 const Tab& from,
                 bool foreground,
                 const blink::WebWindowFeatures* features = nullptr) {
  base::DictValue message;
  message.Set("type", "tabOpened");
  message.Set("tab", tab.id());
  message.Set("opener", from.id());
  message.Set("foreground", foreground);
  if (features) {
    message.Set("popup", true);
    message.Set("width", features->width_set ? features->width : 0);
    message.Set("height", features->height_set ? features->height : 0);
  }
  NotifyHost(std::move(message));
}

// What `from`'s origin has in sessionStorage as the pop-up is opened. Through
// Blink, which has the writes that have yet to reach the area (see
// CloneSessionStorage).
void CopySessionStorage(blink::LocalDOMWindow& from, blink::LocalDOMWindow& to) {
  blink::DummyExceptionStateForTesting exception_state;
  blink::StorageArea* source =
      blink::DOMWindowStorage::sessionStorage(from, exception_state);
  blink::StorageArea* target =
      source ? blink::DOMWindowStorage::sessionStorage(to, exception_state)
             : nullptr;
  if (!target) {
    return;
  }
  const unsigned length = source->length(exception_state);
  for (unsigned i = 0; i < length; ++i) {
    const blink::String key = source->key(i, exception_state);
    target->setItem(key, source->getItem(key, exception_state),
                    exception_state);
  }
}

// A tab of its own for `url`, with no opener.
void OpenLink(const Tab& from,
              const GURL& url,
              const NavigationSource& source,
              bool foreground) {
  Tab& tab = Tab::Open(nullptr, foreground);
  AnnounceTab(tab, from, foreground);
  tab.main_client().NavigateFromLink(url, source);
}

}  // namespace

blink::WebView* OpenWindow(Tab& from,
                           blink::WebNavigationControl* opener,
                           const blink::WebURLRequest& request,
                           const blink::WebWindowFeatures& features,
                           const blink::WebString& name,
                           blink::WebNavigationPolicy policy,
                           network::mojom::WebSandboxFlags sandbox_flags,
                           const blink::WebURL& base_url,
                           bool& consumed_user_gesture) {
  const GURL url(blink::KURL(request.Url()));
  blink::LocalFrame& frame = *CoreFrame(opener);
  if (!MayOpen(from, frame, url, !features.noreferrer, kMaxTabsFromScript,
               &consumed_user_gesture)) {
    return nullptr;
  }
  auto* web_frame = static_cast<blink::WebLocalFrame*>(opener);
  OpenedBy by;
  // Without an opener, nothing leads from either page to the other. Blink then
  // returns no window to the script.
  if (!features.noopener) {
    by.frame = web_frame;
    by.name = name;
  }
  by.sandbox_flags = sandbox_flags;
  by.policy_container = InheritedPolicies(web_frame);
  by.base_url = base_url;
  const bool foreground =
      policy != blink::kWebNavigationPolicyNewBackgroundTab;
  Tab& tab = Tab::Open(&by, foreground);
  tab.view()->SetOpenedByDOM();
  if (!features.noopener) {
    blink::LocalDOMWindow& window = *frame.DomWindow();
    CopySessionStorage(window, *tab.MainFrame()->GetFrame()->DomWindow());
    // Other origins' areas, once the writes made to them have arrived.
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(&CloneSessionStorage, from.session(), tab.session(),
                       window.GetSecurityOrigin()->ToString().Utf8()));
  }
  if (foreground) {
    from.set_opened_popup();
  }
  AnnounceTab(tab, from, foreground, features.is_popup ? &features : nullptr);
  return tab.view();
}

void OpenClickInNewTab(Tab& from,
                       blink::WebNavigationControl* frame,
                       std::unique_ptr<blink::WebNavigationInfo> info,
                       NavigationSource source) {
  const GURL url(blink::KURL(info->url_request.Url()));
  if (!MayOpen(from, *CoreFrame(frame), url, !source.referrer.empty(), kMaxTabs,
               nullptr)) {
    return;
  }
  const bool foreground = info->navigation_policy !=
                          blink::kWebNavigationPolicyNewBackgroundTab;
  // As in Chrome, a tab the user asked for this way has no opener.
  Tab& tab = Tab::Open(nullptr, foreground);
  AnnounceTab(tab, from, foreground);
  info->frame_load_type = blink::WebFrameLoadType::kStandard;
  tab.main_client().Navigate(std::move(info), std::move(source));
}

void OpenLinkInNewTab(blink::LocalFrame& frame, const GURL& url) {
  auto* web_frame = blink::WebLocalFrameImpl::FromFrame(&frame);
  Tab* from = web_frame ? Tab::Of(web_frame->ViewImpl()) : nullptr;
  if (!from) {
    return;
  }
  const NavigationSource source = SourceFrom(frame, url);
  if (Tab::Count() >= kMaxTabs) {
    from->PopupBlocked(url, source, /*too_many=*/true);
    return;
  }
  OpenLink(*from, url, source, /*foreground=*/false);
}

void OpenBlockedPopups(Tab& from) {
  bool foreground = true;
  for (const auto& [url, source] : from.TakeBlockedPopups()) {
    if (Tab::Count() >= kMaxTabs) {
      break;
    }
    OpenLink(from, url, source, foreground);
    foreground = false;
  }
}

bool IsTabUnder(Tab& from,
                blink::WebNavigationControl* frame,
                const blink::WebNavigationInfo& info) {
  if (!from.opened_popup() || info.has_transient_user_activation ||
      !info.initiator_frame_token) {
    return false;
  }
  // Only the page that opened the tab: the new one may send its opener on, as
  // sign-in pages do.
  auto* initiator =
      blink::LocalFrame::FromFrameToken(*info.initiator_frame_token);
  if (!initiator || initiator->GetPage() != CoreFrame(frame)->GetPage()) {
    return false;
  }
  const blink::KURL url = info.url_request.Url();
  if (CoreFrame(frame)->DomWindow()->GetSecurityOrigin()->CanReadContent(url)) {
    return false;
  }
  static_cast<blink::WebLocalFrame*>(frame)->AddMessageToConsole(
      blink::WebConsoleMessage(
          blink::mojom::ConsoleMessageLevel::kError,
          blink::WebString::FromUtf8(
              "Blocked a page that opened a pop-up from navigating away "
              "behind it without a user gesture.")));
  return true;
}

}  // namespace manganese

extern "C" {

// The user asks for the pop-ups that were blocked in a tab.
EMSCRIPTEN_KEEPALIVE void manganese_open_blocked(int id) {
  if (manganese::Tab* tab = manganese::Tab::Find(id)) {
    manganese::OpenBlockedPopups(*tab);
  }
}

}  // extern "C"
