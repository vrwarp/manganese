// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_FETCH_LOADER_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_FETCH_LOADER_H_

#include <stdint.h>

#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/body_pipe.h"
#include "third_party/blink/renderer/manganese/cookies.h"
#include "third_party/blink/public/platform/web_url_response.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/blink/renderer/platform/loader/fetch/url_loader/url_loader.h"
#include "url/gurl.h"

namespace network {
class ResourceRequestBody;
}

namespace manganese {

// What the host's network answered. The host follows redirects, so `url` is
// where the bytes came from.
struct HostResponse {
  bool ok = false;
  int status = 0;
  GURL url;
  std::vector<std::pair<std::string, std::string>> headers;
  std::vector<uint8_t> body;
  // For scripts: by what the host knows its copy, if it has one, and what V8 made
  // of it before, if anything.
  double kept = 0;
  std::vector<uint8_t> code;
  // Of the last hop.
  std::string method;
  GURL referrer;
};

using HostFetchCallback = base::OnceCallback<void(HostResponse)>;

// A response as it arrives: its head, without the body, with the body's length
// if that is known and else -1; then pieces of the body; then whether it ended
// well. Nothing follows the head of a response that is not ok.
struct HostFetchStream {
  HostFetchStream();
  HostFetchStream(HostFetchStream&&);
  HostFetchStream& operator=(HostFetchStream&&);
  ~HostFetchStream();

  base::OnceCallback<void(HostResponse, int64_t length)> head;
  base::RepeatingCallback<void(std::vector<uint8_t>)> data;
  base::OnceCallback<void(bool ok)> end;
};

// As StartHostFetch(), for a caller that takes the body as it comes. It says
// how much it has dealt with, so that the host can hold back the rest.
int StartStreamingHostFetch(const GURL& url,
                            const std::string& method,
                            const std::string& headers,
                            const std::string& body,
                            HostFetchStream stream,
                            RequestContext context);
void HostFetchConsumed(int id, size_t bytes);

// Starts a request on the host and gathers all of the answer. `body` may be
// empty. `context` says what cookies it may use, and gives its Referer and
// Origin. Returns its id.
int StartHostFetch(const GURL& url,
                   const std::string& method,
                   const std::string& headers,
                   const std::string& body,
                   HostFetchCallback callback,
                   RequestContext context);
void CancelHostFetch(int id);

// Gathers a request's body, which may be null.
void ReadRequestBody(scoped_refptr<network::ResourceRequestBody> body,
                     base::OnceCallback<void(std::string)> callback);

// Builds Blink's response, without a type (basic, cors, opaque).
blink::WebURLResponse ToWebURLResponse(const HostResponse& response);

// Loads a document's subresources through the host.
class FetchLoader final : public blink::URLLoader {
 public:
  // `page` is whose it is, or null. Its service worker is asked first.
  explicit FetchLoader(blink::LocalDOMWindow* page = nullptr);
  ~FetchLoader() override;

  void LoadSynchronously(
      std::unique_ptr<network::ResourceRequest> request,
      scoped_refptr<const blink::SecurityOrigin> top_frame_origin,
      bool download_to_blob,
      bool no_mime_sniffing,
      base::TimeDelta timeout_interval,
      blink::URLLoaderClient* client,
      blink::WebURLResponse& response,
      std::optional<blink::WebURLError>& error,
      scoped_refptr<blink::SharedBuffer>& data,
      int64_t& encoded_data_length,
      uint64_t& encoded_body_length,
      scoped_refptr<blink::BlobDataHandle>& downloaded_blob,
      std::unique_ptr<blink::ResourceLoadInfoNotifierWrapper>
          resource_load_info_notifier_wrapper) override;
  void LoadAsynchronously(
      std::unique_ptr<network::ResourceRequest> request,
      scoped_refptr<const blink::SecurityOrigin> top_frame_origin,
      bool no_mime_sniffing,
      std::unique_ptr<blink::ResourceLoadInfoNotifierWrapper>
          resource_load_info_notifier_wrapper,
      blink::CodeCacheHost* code_cache_host,
      blink::URLLoaderClient* client) override;
  void Freeze(blink::LoaderFreezeMode mode) override {}
  void DidChangePriority(blink::WebURLRequest::Priority new_priority,
                         int intra_priority_value) override {}
  scoped_refptr<base::SingleThreadTaskRunner> GetTaskRunnerForBodyLoader()
      override;

 private:
  // To the network, or to what stands in for it.
  void Load(std::unique_ptr<network::ResourceRequest> request,
            blink::URLLoaderClient* client,
            std::string headers);
  void OnWorkerHead(HostResponse head, network::mojom::FetchResponseType type);
  void Send(std::unique_ptr<network::ResourceRequest> request,
            blink::URLLoaderClient* client,
            std::string headers,
            std::string body);
  void OnPreflight(std::unique_ptr<network::ResourceRequest> request,
                   blink::URLLoaderClient* client,
                   std::string headers,
                   std::string body,
                   bool allowed);
  void OnBlob(std::unique_ptr<network::ResourceRequest> request,
              blink::URLLoaderClient* client,
              std::optional<BlobContents> blob);
  void OnHead(HostResponse head, int64_t length);
  void OnData(std::vector<uint8_t> data);
  void OnEnd(bool ok);
  void OnBodyWritten(size_t bytes);
  void Finish(bool ok);
  void Fail();

  // Of the request under way.
  std::unique_ptr<network::ResourceRequest> request_;
  blink::URLLoaderClient* client_ = nullptr;
  // The body goes to one of these: a script's is given whole.
  std::unique_ptr<BodyPipe> pipe_;
  std::unique_ptr<HostResponse> whole_;
  int64_t received_ = 0;
  int fetch_id_ = 0;
  RequestContext context_;
  const blink::WeakPersistent<blink::LocalDOMWindow> page_;
  // Once a service worker has answered, which says what its response is.
  std::optional<network::mojom::FetchResponseType> worker_type_;
  base::WeakPtrFactory<FetchLoader> weak_factory_{this};
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_FETCH_LOADER_H_
