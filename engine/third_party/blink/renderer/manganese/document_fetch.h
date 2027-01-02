// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A navigation's request, as the browser process would make it: the method,
// headers and body that Blink gave it (a form's, say), and its standing towards
// cookies.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_DOCUMENT_FETCH_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_DOCUMENT_FETCH_H_

#include <memory>
#include <string>

#include "base/memory/weak_ptr.h"
#include "third_party/blink/renderer/manganese/cookies.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"

namespace blink {
class WebLocalFrame;
struct WebNavigationInfo;
}  // namespace blink

namespace manganese {

struct NavigationSource;

class DocumentFetch {
 public:
  // For a navigation that Blink starts in `frame`. A POST that is being
  // reloaded is asked for with GET: there is no one to confirm that it should
  // be sent again.
  static std::unique_ptr<DocumentFetch> FromPage(
      blink::WebLocalFrame* frame,
      const blink::WebNavigationInfo& info,
      HostFetchCallback callback);
  // For an address that the host page gives.
  static std::unique_ptr<DocumentFetch> FromHost(const GURL& url,
                                                 bool reload,
                                                 HostFetchCallback callback);
  // For an entry of the session history, with the standing it had before; or for
  // a link, if it is no `traversal`.
  static std::unique_ptr<DocumentFetch> FromHistory(
      blink::WebLocalFrame* frame,
      const GURL& url,
      const NavigationSource& source,
      bool traversal,
      HostFetchCallback callback);
  // Cancels.
  ~DocumentFetch();

 private:
  explicit DocumentFetch(HostFetchCallback callback);

  // A subframe's cookies are judged by the page it is in.
  void SetFrame(blink::WebLocalFrame* frame);
  void Start(const GURL& url, std::string headers, std::string body);
  void Send(const GURL& url, std::string headers, std::string body);
  void OnResponse(HostResponse response);

  RequestContext context_;
  HostFetchCallback callback_;
  int fetch_id_ = 0;
  // Null for a new tab. It outlives this, which goes with its navigation.
  blink::WebLocalFrame* frame_ = nullptr;
  HostResponse from_worker_;
  base::WeakPtrFactory<DocumentFetch> weak_factory_{this};
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_DOCUMENT_FETCH_H_
