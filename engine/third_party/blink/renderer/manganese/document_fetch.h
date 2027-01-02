// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A navigation's request, as the browser process would make it: the method,
// headers and body that Blink gave it (a form's, say), and its standing towards
// cookies.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_DOCUMENT_FETCH_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_DOCUMENT_FETCH_H_

#include <memory>
#include <optional>
#include <string>

#include "base/memory/ref_counted.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "third_party/blink/renderer/manganese/arriving_body.h"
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

  // For the callback: what comes after the response that it is given, or null if
  // that has the whole body.
  std::unique_ptr<ArrivingBody> TakeRest() { return std::move(rest_); }
  base::TimeTicks started() const { return started_; }

 private:
  explicit DocumentFetch(HostFetchCallback callback);

  // A subframe's cookies are judged by the page it is in.
  void SetFrame(blink::WebLocalFrame* frame);
  void Start(const GURL& url, std::string headers, std::string body);
  void Send(const GURL& url, std::string headers, std::string body);
  void OnHead(HostResponse head, int64_t length);
  void OnData(std::vector<uint8_t> data);
  base::RepeatingCallback<void(std::vector<uint8_t>)> DataSink();
  base::OnceCallback<void(bool)> EndSink();
  void OnEnd(bool ok);
  void OnResponse(HostResponse response);

  RequestContext context_;
  HostFetchCallback callback_;
  int fetch_id_ = 0;
  // Null for a new tab. It outlives this, which goes with its navigation.
  blink::WebLocalFrame* frame_ = nullptr;
  // Where a service worker's answer leads to.
  std::optional<GURL> redirect_;
  // A document that is shown has its body in `rest_`, and
  // anything else in `head_`, which then is given whole.
  HostResponse head_;
  std::unique_ptr<ArrivingBody> rest_;
  using Shown = base::RefCountedData<base::WeakPtr<ArrivingBody>>;
  scoped_refptr<Shown> shown_;
  const base::TimeTicks started_ = base::TimeTicks::Now();
  base::WeakPtrFactory<DocumentFetch> weak_factory_{this};
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_DOCUMENT_FETCH_H_
