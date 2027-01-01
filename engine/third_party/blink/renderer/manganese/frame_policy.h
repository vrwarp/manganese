// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What a browser process decides about a document before it is committed:
// whether it may be shown in its frame, and the origin, sandbox flags and
// policies it gets.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_FRAME_POLICY_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_FRAME_POLICY_H_

#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/memory/scoped_refptr.h"
#include "third_party/blink/public/platform/web_policy_container.h"

namespace blink {
class KURL;
class SecurityOrigin;
class WebLocalFrame;
struct WebNavigationInfo;
struct WebNavigationParams;
}  // namespace blink

namespace manganese {

struct HostResponse;

// What a navigation's initiator hands on to the new document. Taken when the
// navigation starts, as the initiator may be gone when it commits.
struct NavigationSource {
  NavigationSource();
  NavigationSource(const NavigationSource&);
  NavigationSource& operator=(const NavigationSource&);
  ~NavigationSource();

  // Null if the user asked.
  scoped_refptr<const blink::SecurityOrigin> initiator_origin;
  // The policies of documents that have none of their own: about:, data: and
  // blob: ones.
  blink::WebPolicyContainerPolicies initiator_policies;
  // Empty, or the address to send as Referer.
  std::string referrer;
  bool may_download = true;
};

// `target` is the frame about to be navigated.
NavigationSource SourceOf(blink::WebLocalFrame* target,
                          const blink::WebNavigationInfo& info);

// What the initial document of a window that `opener` opens is held to: the
// same as the opener's document.
std::unique_ptr<blink::WebPolicyContainer> InheritedPolicies(
    blink::WebLocalFrame* opener);

// Whether a subframe may ask for `url`: its parent's frame-src, mixed content,
// and for blob: URLs whose it is. `before_redirects` is null for the first
// request.
bool MayRequestInFrame(blink::WebLocalFrame* frame,
                       const NavigationSource& source,
                       const blink::KURL& url,
                       const blink::KURL* before_redirects);

// Whether a response may be shown in a subframe: X-Frame-Options and CSP
// frame-ancestors. Says why not on the parent's console.
bool MayShowInFrame(blink::WebLocalFrame* frame, const HostResponse& response);

// Fills in what `params` needs besides the body: origin, storage key, policy
// container and frame policy. `response` is the network's, or null for a
// document that did not come from there. A `blocked` document, an error page,
// gets an origin of its own.
void PrepareCommit(blink::WebLocalFrame* frame,
                   const NavigationSource& source,
                   const HostResponse* response,
                   bool blocked,
                   blink::WebNavigationParams* params);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_FRAME_POLICY_H_
