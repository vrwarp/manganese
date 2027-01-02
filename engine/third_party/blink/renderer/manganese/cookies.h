// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Cookies: one net::CookieMonster is the only store. There is no network
// service here, so what it would do for each request and redirect hop is done
// below for the host's network, and what it would serve to scripts
// (RestrictedCookieManager) is served from this thread.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_COOKIES_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_COOKIES_H_

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "net/cookies/site_for_cookies.h"
#include "net/url_request/referrer_policy.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace manganese {

// How a request stands towards cookies, Referer and Origin. It follows the
// request through its redirects.
struct RequestContext {
  RequestContext();
  RequestContext(const RequestContext&);
  RequestContext(RequestContext&&);
  RequestContext& operator=(RequestContext&&);
  ~RequestContext();

  std::string method = "GET";
  network::mojom::RequestMode mode = network::mojom::RequestMode::kNavigate;
  // Without an explicit choice nothing is sent and nothing stored.
  network::mojom::CredentialsMode credentials =
      network::mojom::CredentialsMode::kOmit;
  net::SiteForCookies site_for_cookies;
  std::optional<url::Origin> initiator;
  url::Origin top_frame_origin;
  // Then the site for cookies is whatever the request is redirected to.
  bool main_frame_navigation = false;
  // A preflight allowed it, which holds for the first origin only.
  bool preflighted = false;
  // What the answer is for, and whether the user asked for it, a page say.
  network::mojom::RequestDestination destination =
      network::mojom::RequestDestination::kEmpty;
  bool user_activated = false;
  // Of net::LOAD_*: what it may get from what the host has kept.
  int load_flags = 0;
  GURL referrer;
  net::ReferrerPolicy referrer_policy =
      net::ReferrerPolicy::REDUCE_GRANULARITY_ON_TRANSITION_CROSS_ORIGIN;

  // Kept by the functions below.
  std::vector<GURL> url_chain;
  bool cross_origin = false;
  bool origin_tainted = false;
};

using HeaderList = std::vector<std::pair<std::string, std::string>>;

// For each hop, before it is sent: the Cookie, Referer and Origin headers, as
// "Name: value" lines.
std::string RequestHopHeaders(RequestContext& context,
                              const GURL& url,
                              const std::string& method);

// For each hop's answer: stores its cookies and notes what a redirect changes.
void HandleHopResponse(RequestContext& context,
                       int status,
                       const HeaderList& headers);

// Serves RestrictedCookieManager, which document.cookie and cookieStore use.
void InitializeCookies();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_COOKIES_H_
