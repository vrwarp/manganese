// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_FAVICON_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_FAVICON_H_

#include "third_party/blink/renderer/core/dom/icon_url.h"
#include "third_party/blink/renderer/platform/wtf/vector.h"

namespace blink {
class LocalFrame;
}

namespace manganese {

// Fetches the one of a page's icons that suits best and hands it to the host,
// which shows it for the site. `frame` is the page's main one.
void UpdateFavicon(blink::LocalFrame* frame,
                   const blink::Vector<blink::IconURL>& icons);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_FAVICON_H_
