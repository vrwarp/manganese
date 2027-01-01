// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "mojo/public/cpp/system/data_pipe.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"

#include <algorithm>
#include <emscripten/emscripten.h>

#include <map>
#include <string_view>

#include "base/no_destructor.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/task/single_thread_task_runner.h"
#include "net/base/net_errors.h"
#include "net/http/http_request_headers.h"
#include "net/http/http_util.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/resource_request_body.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"
#include "third_party/blink/public/platform/resource_load_info_notifier_wrapper.h"
#include "third_party/blink/public/platform/web_url_error.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "third_party/blink/renderer/platform/loader/fetch/url_loader/url_loader_client.h"
#include "third_party/blink/renderer/platform/blob/blob_data.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/wtf/shared_buffer.h"
#include "url/origin.h"

// The host page's half. `headers` is "Name: value" lines.
EM_JS(void,
      manganese_js_fetch,
      (int id,
       const char* url,
       const char* method,
       const char* headers,
       const uint8_t* body,
       int body_length),
      {
        Module["host"]["fetch"](id, UTF8ToString(url), UTF8ToString(method),
                                UTF8ToString(headers),
                                HEAPU8.slice(body, body + body_length));
      });
EM_JS(void, manganese_js_cancel, (int id), { Module["host"]["cancel"](id); });

namespace manganese {

namespace {

std::map<int, HostFetchCallback>& Pending() {
  static base::NoDestructor<std::map<int, HostFetchCallback>> pending;
  return *pending;
}

std::string BodyOf(const network::ResourceRequest& request) {
  std::string body;
  if (!request.request_body) {
    return body;
  }
  for (const network::DataElement& element :
       *request.request_body->elements()) {
    if (element.type() == network::DataElement::Tag::kBytes) {
      body += element.As<network::DataElementBytes>().AsStringView();
    }
  }
  return body;
}

std::optional<std::string> HeaderOf(const HostResponse& response,
                                    std::string_view name) {
  for (const auto& [key, value] : response.headers) {
    if (base::EqualsCaseInsensitiveASCII(key, name)) {
      return value;
    }
  }
  return std::nullopt;
}

// Whether the response may be read by the request's initiator, and as what.
// There is no network service here to have decided it already. Preflights are
// not sent.
std::optional<network::mojom::FetchResponseType> ResponseTypeFor(
    const network::ResourceRequest& request,
    const HostResponse& response) {
  using Type = network::mojom::FetchResponseType;
  using Mode = network::mojom::RequestMode;
  const url::Origin target = url::Origin::Create(response.url);
  if (!request.request_initiator ||
      request.request_initiator->IsSameOriginWith(target) ||
      request.mode == Mode::kNavigate) {
    return Type::kBasic;
  }
  if (request.mode == Mode::kNoCors) {
    return Type::kOpaque;
  }
  if (request.mode == Mode::kSameOrigin) {
    return std::nullopt;
  }
  const std::optional<std::string> allowed =
      HeaderOf(response, "access-control-allow-origin");
  const bool credentials =
      request.credentials_mode == network::mojom::CredentialsMode::kInclude;
  if (allowed && ((*allowed == "*" && !credentials) ||
                  *allowed == request.request_initiator->Serialize())) {
    return Type::kCors;
  }
  return std::nullopt;
}

}  // namespace

int StartHostFetch(const GURL& url,
                   const std::string& method,
                   const std::string& headers,
                   const std::string& body,
                   HostFetchCallback callback) {
  static int next_id = 0;
  const int id = ++next_id;
  Pending()[id] = std::move(callback);
  manganese_js_fetch(id, url.spec().c_str(), method.c_str(), headers.c_str(),
                     reinterpret_cast<const uint8_t*>(body.data()),
                     static_cast<int>(body.size()));
  return id;
}

void CancelHostFetch(int id) {
  if (Pending().erase(id)) {
    manganese_js_cancel(id);
  }
}

blink::WebURLResponse ToWebURLResponse(const HostResponse& host) {
  blink::WebURLResponse response(blink::WebURL(blink::KURL(host.url)));
  response.SetHttpStatusCode(host.status);
  std::string mime_type;
  std::string charset;
  bool had_charset = false;
  for (const auto& [name, value] : host.headers) {
    response.AddHttpHeaderField(blink::WebString::FromUtf8(name),
                                blink::WebString::FromUtf8(value));
    if (base::EqualsCaseInsensitiveASCII(name, "content-type")) {
      net::HttpUtil::ParseContentType(value, &mime_type, &charset,
                                      &had_charset, nullptr);
    }
  }
  response.SetMimeType(blink::WebString::FromUtf8(mime_type));
  response.SetTextEncodingName(blink::WebString::FromUtf8(charset));
  response.SetExpectedContentLength(static_cast<int64_t>(host.body.size()));
  response.SetEncodedBodyLength(host.body.size());
  response.SetNetworkAccessed(true);
  return response;
}

FetchLoader::FetchLoader() = default;

FetchLoader::~FetchLoader() {
  if (fetch_id_) {
    CancelHostFetch(fetch_id_);
  }
}

void FetchLoader::LoadSynchronously(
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
        resource_load_info_notifier_wrapper) {
  // The only thread there is would have to return to the host for an answer.
  error = blink::WebURLError(net::ERR_NOT_IMPLEMENTED,
                             blink::WebURL(blink::KURL(request->url)));
}

void FetchLoader::LoadAsynchronously(
    std::unique_ptr<network::ResourceRequest> request,
    scoped_refptr<const blink::SecurityOrigin> top_frame_origin,
    bool no_mime_sniffing,
    std::unique_ptr<blink::ResourceLoadInfoNotifierWrapper>
        resource_load_info_notifier_wrapper,
    blink::CodeCacheHost* code_cache_host,
    blink::URLLoaderClient* client) {
  std::string headers;
  for (const auto& header : request->headers.GetHeaderVector()) {
    headers += header.key + ": " + header.value + "\n";
  }
  if (request->referrer.is_valid()) {
    headers += "Referer: " + request->referrer.spec() + "\n";
  }
  if (request->request_initiator &&
      request->mode != network::mojom::RequestMode::kNoCors &&
      !request->request_initiator->IsSameOriginWith(request->url)) {
    headers += "Origin: " + request->request_initiator->Serialize() + "\n";
  }
  const GURL url = request->url;
  const std::string method = request->method;
  const std::string body = BodyOf(*request);
  if (!url.SchemeIsHTTPOrHTTPS()) {
    HostResponse failed;
    failed.url = url;
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(&FetchLoader::OnResponse, weak_factory_.GetWeakPtr(),
                       std::move(request), client, std::move(failed)));
    return;
  }
  fetch_id_ = StartHostFetch(
      url, method, headers, body,
      base::BindOnce(&FetchLoader::OnResponse, weak_factory_.GetWeakPtr(),
                     std::move(request), client));
}

scoped_refptr<base::SingleThreadTaskRunner>
FetchLoader::GetTaskRunnerForBodyLoader() {
  return base::SingleThreadTaskRunner::GetCurrentDefault();
}

void FetchLoader::OnResponse(std::unique_ptr<network::ResourceRequest> request,
                             blink::URLLoaderClient* client,
                             HostResponse host) {
  fetch_id_ = 0;
  std::optional<network::mojom::FetchResponseType> type;
  if (host.ok) {
    type = ResponseTypeFor(*request, host);
  }
  if (!type) {
    client->DidFail(
        blink::WebURLError(net::ERR_FAILED,
                           blink::WebURL(blink::KURL(request->url))),
        base::TimeTicks::Now(), 0, 0, 0);
    return;
  }
  blink::WebURLResponse response = ToWebURLResponse(host);
  response.SetType(*type);
  const int64_t size = static_cast<int64_t>(host.body.size());
  base::WeakPtr<FetchLoader> self = weak_factory_.GetWeakPtr();
  std::variant<mojo::ScopedDataPipeConsumerHandle, blink::SegmentedBuffer> body;
  if (request->destination == network::mojom::RequestDestination::kScript) {
    // Whole, so that Blink does not stream it to a parser on another thread.
    body.emplace<blink::SegmentedBuffer>().Append(base::span(host.body));
  } else {
    // A pipe, as from the network service: not every consumer takes a buffer.
    mojo::ScopedDataPipeProducerHandle producer;
    CHECK_EQ(mojo::CreateDataPipe(
                 static_cast<uint32_t>(std::max<size_t>(host.body.size(), 1)),
                 producer, body.emplace<mojo::ScopedDataPipeConsumerHandle>()),
             MOJO_RESULT_OK);
    if (!host.body.empty()) {
      CHECK_EQ(producer->WriteAllData(base::as_byte_span(host.body)),
               MOJO_RESULT_OK);
    }
  }
  client->DidReceiveResponse(response, std::move(body), std::nullopt);
  if (self) {
    client->DidFinishLoading(base::TimeTicks::Now(), size,
                             static_cast<uint64_t>(size), size);
  }
}

}  // namespace manganese

extern "C" {

// The host's answer. `headers` is "Name: value" lines; a zero status is a
// failure to get one. `body` is the caller's to free.
EMSCRIPTEN_KEEPALIVE void manganese_response(int id,
                                             int status,
                                             const char* url,
                                             const char* headers,
                                             const uint8_t* body,
                                             int body_length) {
  auto it = manganese::Pending().find(id);
  if (it == manganese::Pending().end()) {
    return;
  }
  manganese::HostFetchCallback callback = std::move(it->second);
  manganese::Pending().erase(it);

  manganese::HostResponse response;
  response.ok = status != 0;
  response.status = status;
  response.url = GURL(url);
  for (std::string_view line :
       base::SplitStringPiece(headers, "\n", base::TRIM_WHITESPACE,
                              base::SPLIT_WANT_NONEMPTY)) {
    const size_t colon = line.find(':');
    if (colon == std::string_view::npos) {
      continue;
    }
    response.headers.emplace_back(
        std::string(line.substr(0, colon)),
        std::string(base::TrimWhitespaceASCII(line.substr(colon + 1),
                                              base::TRIM_ALL)));
  }
  // SAFETY: the host passes a buffer it allocated with this length.
  response.body.assign(body, UNSAFE_BUFFERS(body + body_length));
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(std::move(callback), std::move(response)));
}

}  // extern "C"
