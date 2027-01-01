// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// New tabs that pages ask for: window.open(), target=_blank and modified
// clicks, and what stands in for a browser's pop-up blocker. Without a recent
// user gesture a page opens nothing, and a gesture opens one tab, unless the
// user always allows the site (site_permissions.h).

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_POPUPS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_POPUPS_H_

#include <memory>

#include "services/network/public/mojom/web_sandbox_flags.mojom-shared.h"
#include "third_party/blink/public/web/web_navigation_policy.h"
#include "url/gurl.h"

namespace blink {
class LocalFrame;
class WebNavigationControl;
class WebString;
class WebURL;
class WebURLRequest;
class WebView;
struct WebNavigationInfo;
struct WebWindowFeatures;
}  // namespace blink

namespace manganese {

struct NavigationSource;
class Tab;

// WebLocalFrameClient::CreateNewWindow() for `opener`, a frame of `from`.
blink::WebView* OpenWindow(Tab& from,
                           blink::WebNavigationControl* opener,
                           const blink::WebURLRequest& request,
                           const blink::WebWindowFeatures& features,
                           const blink::WebString& name,
                           blink::WebNavigationPolicy policy,
                           network::mojom::WebSandboxFlags sandbox_flags,
                           const blink::WebURL& base_url,
                           bool& consumed_user_gesture);

// A click in `frame` whose modifiers ask for a new tab.
void OpenClickInNewTab(Tab& from,
                       blink::WebNavigationControl* frame,
                       std::unique_ptr<blink::WebNavigationInfo> info,
                       NavigationSource source);

// "Open link in new tab" in the context menu of `frame`.
void OpenLinkInNewTab(blink::LocalFrame& frame, const GURL& url);

// Opens, after all, what was blocked in `from`.
void OpenBlockedPopups(Tab& from);

// Whether a navigation of `from`'s top frame is a page that, having opened a
// tab in front of itself, takes the one behind elsewhere on its own. It is
// dropped if so.
bool IsTabUnder(Tab& from,
                blink::WebNavigationControl* frame,
                const blink::WebNavigationInfo& info);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_POPUPS_H_
