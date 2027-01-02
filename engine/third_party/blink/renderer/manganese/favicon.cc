// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/favicon.h"

#include <emscripten/em_js.h>

#include <algorithm>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "net/base/data_url.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "url/gurl.h"

// The file as it came. What is in it is the site's: the host draws it as an
// image, and trusts neither it nor its type.
EM_JS_DEPS(manganese_favicon, "$UTF8ToString");
EM_JS(void,
      manganese_js_icon,
      (const char* page, const uint8_t* bytes, int size),
      {
        const host = Module["host"];
        if (host && host["icon"]) {
          host["icon"](UTF8ToString(page),
                       HEAPU8.slice(bytes >>> 0, (bytes >>> 0) + size));
        }
      });

namespace manganese {

namespace {

constexpr size_t kLargest = 512 * 1024;
constexpr int kWanted = 96;  // Pixels, for the start page on a fine screen.

// Lower is better: large enough comes first, and of those the smallest.
int Unfitness(const blink::IconURL& icon) {
  int width = 0;
  for (const gfx::Size& size : icon.sizes_) {
    const int one = size.width() ? size.width() : 4096;  // "any": a drawing.
    width = width >= kWanted ? std::min(width, std::max(one, kWanted))
                             : std::max(width, one);
  }
  if (!width) {
    // Not said. Those for a home screen are large.
    width = icon.icon_type_ == blink::mojom::blink::FaviconIconType::kFavicon
                ? 32
                : 180;
  }
  return width >= kWanted ? width - kWanted : 10000 - width;
}

void Report(const std::string& page, const uint8_t* bytes, size_t size) {
  if (size && size <= kLargest) {
    manganese_js_icon(page.c_str(), bytes, static_cast<int>(size));
  }
}

}  // namespace

void UpdateFavicon(blink::LocalFrame* frame,
                   const blink::Vector<blink::IconURL>& icons) {
  const auto best = std::ranges::min_element(icons, {}, &Unfitness);
  if (best == icons.end()) {
    return;
  }
  const GURL url(best->icon_url_);
  const std::string page = frame->GetDocument()->Url().GetString().Utf8();
  if (url.SchemeIs("data")) {
    std::string type;
    std::string charset;
    std::string data;
    if (net::DataURL::Parse(url, &type, &charset, &data)) {
      Report(page, reinterpret_cast<const uint8_t*>(data.data()), data.size());
    }
    return;
  }
  if (!url.SchemeIsHTTPOrHTTPS()) {
    return;
  }
  RequestContext context;
  context.mode = network::mojom::RequestMode::kNoCors;
  context.destination = network::mojom::RequestDestination::kImage;
  context.credentials = network::mojom::CredentialsMode::kInclude;
  context.site_for_cookies = frame->GetDocument()->SiteForCookies();
  context.top_frame_origin =
      frame->GetDocument()->TopFrameOrigin()->ToUrlOrigin();
  StartHostFetch(url, "GET", "accept: image/*,*/*;q=0.8\n", std::string(),
                 base::BindOnce(
                     [](const std::string& page, HostResponse response) {
                       if (response.ok && response.status == 200) {
                         Report(page, response.body.data(),
                                response.body.size());
                       }
                     },
                     page),
                 context);
}

}  // namespace manganese
