// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "mojo/public/cpp/system/data_pipe.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"

#include <algorithm>
#include <stdlib.h>
#include <string.h>
#include <emscripten/emscripten.h>

#include <map>
#include <string_view>

#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/strings/string_view_util.h"
#include "base/task/single_thread_task_runner.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/system/data_pipe_drainer.h"
#include "net/http/http_byte_range.h"
#include "net/base/net_errors.h"
#include "net/http/http_request_headers.h"
#include "net/http/http_util.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/resource_request_body.h"
#include "services/network/public/mojom/data_pipe_getter.mojom.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"
#include "third_party/blink/public/platform/platform.h"
#include "third_party/blink/public/platform/resource_load_info_notifier_wrapper.h"
#include "third_party/blink/public/platform/web_url_error.h"
#include "third_party/blink/renderer/manganese/preflight.h"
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

struct Fetch {
  HostFetchCallback callback;
  RequestContext context;
};

std::map<int, Fetch>& Pending() {
  static base::NoDestructor<std::map<int, Fetch>> pending;
  return *pending;
}

// Gathers a request's body. Parts that are blobs arrive through data pipes, so
// the answer may take a while; it deletes itself once it has given it.
class BodyReader final : public mojo::DataPipeDrainer::Client {
 public:
  using Callback = base::OnceCallback<void(std::string)>;

  static void Read(const network::ResourceRequestBody* body,
                   Callback callback) {
    auto* reader = new BodyReader(std::move(callback));
    if (body) {
      for (const network::DataElement& element : *body->elements()) {
        Part part;
        if (element.type() == network::DataElement::Tag::kBytes) {
          part.bytes = element.As<network::DataElementBytes>().AsStringView();
        } else if (element.type() == network::DataElement::Tag::kDataPipe) {
          part.getter = element.As<network::DataElementDataPipe>()
                            .CloneDataPipeGetter();
        }
        reader->parts_.push_back(std::move(part));
      }
    }
    reader->Next();
  }

  void OnDataAvailable(base::span<const uint8_t> data) override {
    body_.append(base::as_string_view(data));
  }

  void OnDataComplete() override {
    // Not from within the drainer, which Next() destroys.
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&BodyReader::Next, base::Unretained(this)));
  }

 private:
  struct Part {
    std::string bytes;
    mojo::PendingRemote<network::mojom::DataPipeGetter> getter;
  };

  explicit BodyReader(Callback callback) : callback_(std::move(callback)) {}

  void Next() {
    drainer_.reset();
    getter_.reset();
    while (next_ < parts_.size()) {
      Part& part = parts_[next_++];
      if (!part.getter) {
        body_ += part.bytes;
        continue;
      }
      mojo::ScopedDataPipeProducerHandle producer;
      mojo::ScopedDataPipeConsumerHandle consumer;
      CHECK_EQ(mojo::CreateDataPipe(nullptr, producer, consumer),
               MOJO_RESULT_OK);
      getter_.Bind(std::move(part.getter));
      getter_->Read(std::move(producer),
                    base::BindOnce([](int32_t status, uint64_t size) {}));
      drainer_ =
          std::make_unique<mojo::DataPipeDrainer>(this, std::move(consumer));
      return;
    }
    std::move(callback_).Run(std::move(body_));
    delete this;
  }

  Callback callback_;
  std::vector<Part> parts_;
  size_t next_ = 0;
  std::string body_;
  mojo::Remote<network::mojom::DataPipeGetter> getter_;
  std::unique_ptr<mojo::DataPipeDrainer> drainer_;
};

HeaderList ParseHeaderLines(std::string_view lines) {
  HeaderList headers;
  for (std::string_view line : base::SplitStringPiece(
           lines, "\n", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY)) {
    const size_t colon = line.find(':');
    if (colon == std::string_view::npos) {
      continue;
    }
    headers.emplace_back(
        std::string(line.substr(0, colon)),
        std::string(base::TrimWhitespaceASCII(line.substr(colon + 1),
                                              base::TRIM_ALL)));
  }
  return headers;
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
  if (allowed &&
      ((*allowed == "*" && !credentials) ||
       (*allowed == request.request_initiator->Serialize() &&
        (!credentials ||
         HeaderOf(response, "access-control-allow-credentials") == "true")))) {
    return Type::kCors;
  }
  return std::nullopt;
}

}  // namespace

int StartHostFetch(const GURL& url,
                   const std::string& method,
                   const std::string& headers,
                   const std::string& body,
                   HostFetchCallback callback,
                   RequestContext context) {
  static int next_id = 0;
  const int id = ++next_id;
  Pending()[id] = {std::move(callback), std::move(context)};
  // Blink names the browser in what pages load, but not in what the embedder
  // asks for: documents and downloads.
  std::string all_headers = headers;
  if (!base::StartsWith(headers, "user-agent:",
                        base::CompareCase::INSENSITIVE_ASCII) &&
      base::ToLowerASCII(headers).find("\nuser-agent:") == std::string::npos) {
    all_headers +=
        "User-Agent: " + blink::Platform::Current()->UserAgent().Utf8() + "\n";
  }
  if (base::ToLowerASCII(all_headers).find("accept-language:") ==
      std::string::npos) {
    all_headers += "Accept-Language: en-US,en;q=0.9\n";
  }
  manganese_js_fetch(id, url.spec().c_str(), method.c_str(),
                     all_headers.c_str(),
                     reinterpret_cast<const uint8_t*>(body.data()),
                     static_cast<int>(body.size()));
  return id;
}

void CancelHostFetch(int id) {
  if (Pending().erase(id)) {
    manganese_js_cancel(id);
  }
}

void ReadRequestBody(scoped_refptr<network::ResourceRequestBody> body,
                     base::OnceCallback<void(std::string)> callback) {
  BodyReader::Read(body.get(), std::move(callback));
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
  RequestContext context;
  context.method = request->method;
  context.mode = request->mode;
  context.credentials = request->credentials_mode;
  context.site_for_cookies = request->site_for_cookies;
  context.initiator = request->request_initiator;
  if (top_frame_origin) {
    context.top_frame_origin = top_frame_origin->ToUrlOrigin();
  }
  context.referrer = request->referrer;
  context.referrer_policy = request->referrer_policy;
  context_ = std::move(context);
  const GURL url = request->url;
  if (url.SchemeIsBlob() &&
      request->method == net::HttpRequestHeaders::kGetMethod) {
    ReadBlobUrl(url.GetWithoutRef(),
                base::BindOnce(&FetchLoader::OnBlob, weak_factory_.GetWeakPtr(),
                               std::move(request), client));
    return;
  }
  if (!url.SchemeIsHTTPOrHTTPS()) {
    HostResponse failed;
    failed.url = url;
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(&FetchLoader::OnResponse, weak_factory_.GetWeakPtr(),
                       std::move(request), client, std::move(failed)));
    return;
  }
  // The request is moved into the callback, but its body stays where it is.
  const network::ResourceRequestBody* body_source = request->request_body.get();
  BodyReader::Read(
      body_source,
      base::BindOnce(&FetchLoader::Send, weak_factory_.GetWeakPtr(),
                     std::move(request), client, std::move(headers)));
}

void FetchLoader::Send(std::unique_ptr<network::ResourceRequest> request,
                       blink::URLLoaderClient* client,
                       std::string headers,
                       std::string body) {
  if (!context_.preflighted && NeedsPreflight(*request)) {
    // Read now: binding moves `request`.
    const network::ResourceRequest& asked = *request;
    fetch_id_ = StartPreflight(
        asked, context_,
        base::BindOnce(&FetchLoader::OnPreflight, weak_factory_.GetWeakPtr(),
                       std::move(request), client, std::move(headers),
                       std::move(body)));
    return;
  }
  const GURL url = request->url;
  const std::string method = request->method;
  fetch_id_ = StartHostFetch(
      url, method, headers, body,
      base::BindOnce(&FetchLoader::OnResponse, weak_factory_.GetWeakPtr(),
                     std::move(request), client),
      context_);
}

void FetchLoader::OnPreflight(std::unique_ptr<network::ResourceRequest> request,
                              blink::URLLoaderClient* client,
                              std::string headers,
                              std::string body,
                              bool allowed) {
  fetch_id_ = 0;
  if (!allowed) {
    HostResponse failed;
    failed.url = request->url;
    OnResponse(std::move(request), client, std::move(failed));
    return;
  }
  context_.preflighted = true;
  Send(std::move(request), client, std::move(headers), std::move(body));
}

// Answers as a browser's blob URL loader would, ranges included.
void FetchLoader::OnBlob(std::unique_ptr<network::ResourceRequest> request,
                         blink::URLLoaderClient* client,
                         std::optional<BlobContents> blob) {
  HostResponse response;
  response.url = request->url;
  if (blob) {
    const std::vector<uint8_t>& bytes = blob->bytes->data;
    const int64_t size = static_cast<int64_t>(bytes.size());
    int64_t first = 0;
    int64_t length = size;
    response.ok = true;
    response.status = 200;
    if (std::optional<std::string> range =
            request->headers.GetHeader(net::HttpRequestHeaders::kRange)) {
      std::vector<net::HttpByteRange> ranges;
      if (net::HttpUtil::ParseRangeHeader(*range, &ranges) &&
          ranges.size() == 1 && ranges[0].ComputeBounds(size)) {
        first = ranges[0].first_byte_position();
        length = ranges[0].last_byte_position() - first + 1;
        response.status = 206;
        response.headers.emplace_back(
            "Content-Range",
            "bytes " + base::NumberToString(first) + "-" +
                base::NumberToString(first + length - 1) + "/" +
                base::NumberToString(size));
      } else {
        response.ok = false;
      }
    }
    if (response.ok) {
      const auto slice =
          base::span(bytes).subspan(static_cast<size_t>(first),
                                    static_cast<size_t>(length));
      response.body.assign(slice.begin(), slice.end());
      if (!blob->type.empty()) {
        response.headers.emplace_back("Content-Type", blob->type);
      }
      response.headers.emplace_back("Content-Length",
                                    base::NumberToString(length));
    }
  }
  OnResponse(std::move(request), client, std::move(response));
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

// Called by the host before it sends each hop of a request. The result is
// header lines to send, which the host frees.
EMSCRIPTEN_KEEPALIVE char* manganese_hop_request(int id,
                                                 const char* url,
                                                 const char* method) {
  auto it = manganese::Pending().find(id);
  if (it == manganese::Pending().end()) {
    return nullptr;
  }
  return strdup(manganese::RequestHopHeaders(it->second.context, GURL(url),
                                             method)
                    .c_str());
}

// And with each hop's answer, Set-Cookie headers included.
EMSCRIPTEN_KEEPALIVE void manganese_hop_response(int id,
                                                 int status,
                                                 const char* headers) {
  auto it = manganese::Pending().find(id);
  if (it != manganese::Pending().end()) {
    manganese::HandleHopResponse(it->second.context, status,
                                 manganese::ParseHeaderLines(headers));
  }
}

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
  manganese::HostFetchCallback callback = std::move(it->second.callback);
  manganese::HostResponse response;
  response.method = it->second.context.method;
  response.referrer = it->second.context.referrer;
  manganese::Pending().erase(it);

  response.ok = status != 0;
  response.status = status;
  response.url = GURL(url);
  response.headers = manganese::ParseHeaderLines(headers);
  // SAFETY: the host passes a buffer it allocated with this length.
  response.body.assign(body, UNSAFE_BUFFERS(body + body_length));
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(std::move(callback), std::move(response)));
}

}  // extern "C"
