// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "mojo/public/cpp/system/data_pipe.h"
#include "base/strings/strcat.h"
#include "net/http/http_status_code.h"
#include "net/base/load_flags.h"
#include "net/base/schemeful_site.h"
#include "services/network/public/cpp/is_potentially_trustworthy.h"
#include "services/network/public/cpp/request_destination.h"
#include "services/network/public/cpp/request_mode.h"
#include "third_party/blink/public/common/user_agent/user_agent_metadata.h"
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
#include "net/base/port_util.h"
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
#include "third_party/blink/renderer/manganese/service_workers.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "third_party/blink/renderer/platform/loader/fetch/url_loader/url_loader_client.h"
#include "third_party/blink/renderer/platform/blob/blob_data.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/wtf/shared_buffer.h"
#include "url/origin.h"

// The host page's half. `headers` is "Name: value" lines.
extern "C" void manganese_response(int id,
                                   int status,
                                   const char* url,
                                   const char* headers,
                                   double length);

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
// `bytes` of a response's body have been dealt with.
EM_JS(void, manganese_js_consumed, (int id, double bytes), {
  Module["host"]["fetchConsumed"]?.(id, bytes);
});

namespace manganese {

namespace {

// A request the host has not finished answering.
struct PendingFetch {
  HostFetchStream stream;
  // Instead of `stream`, for one who wants the whole answer.
  HostFetchCallback whole;
  HostResponse response;
  std::vector<uint8_t> code;
  RequestContext context;
};

std::map<int, PendingFetch>& Pending() {
  static base::NoDestructor<std::map<int, PendingFetch>> pending;
  return *pending;
}

void Post(base::OnceClosure task) {
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
                                                              std::move(task));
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

// Fetch Metadata and the client hints that go without being asked for, which a
// browser's network service and its browser process add. For each hop, once that
// is in the context's chain.
std::string MetadataHeaders(const RequestContext& context, const GURL& url) {
  if (!network::IsUrlPotentiallyTrustworthy(url)) {
    return std::string();
  }
  const bool navigation =
      context.mode == network::mojom::RequestMode::kNavigate;
  const char* site = "none";  // The user's own doing, and no page's.
  if (context.initiator && !context.initiator->opaque()) {
    site = "same-origin";
    for (const GURL& hop : context.url_chain) {
      if (context.initiator->IsSameOriginWith(hop)) {
        continue;
      }
      if (net::SchemefulSite(*context.initiator) != net::SchemefulSite(hop)) {
        site = "cross-site";
        break;
      }
      site = "same-site";
    }
  } else if (context.initiator || !navigation) {
    site = "cross-site";
  }
  const char* destination =
      network::RequestDestinationToString(context.destination);
  std::string headers = base::StrCat(
      {"Sec-Fetch-Site: ", site, "\nSec-Fetch-Mode: ",
       network::RequestModeToString(context.mode), "\nSec-Fetch-Dest: ",
       *destination ? destination : "empty", "\n"});
  if (navigation && context.user_activated) {
    headers += "Sec-Fetch-User: ?1\n";
  }
  const blink::UserAgentMetadata agent =
      blink::Platform::Current()->UserAgentMetadata();
  if (!agent.brand_version_list.empty() && context.method != "OPTIONS") {
    headers += "sec-ch-ua: " + agent.SerializeBrandMajorVersionList() +
               "\nsec-ch-ua-mobile: " + (agent.mobile ? "?1" : "?0") +
               "\nsec-ch-ua-platform: \"" + agent.platform + "\"\n";
  }
  return headers;
}

// For shell/http-cache.js, and not sent: how the answer may be kept, and whose
// it is then. Each site's page has what it gets to itself, and so does a frame,
// and a page that another site leads to.
std::string KeepLine(const RequestContext& context, const GURL& url) {
  const net::SchemefulSite site(context.top_frame_origin);
  if (context.method != "GET" || site.opaque()) {
    return std::string();
  }
  const int flags = context.load_flags;
  const char* mode = flags & net::LOAD_DISABLE_CACHE           ? "no-store"
                     : flags & net::LOAD_ONLY_FROM_CACHE       ? "only-if-cached"
                     : flags & net::LOAD_BYPASS_CACHE          ? "reload"
                     : flags & net::LOAD_SKIP_CACHE_VALIDATION ? "force-cache"
                     : flags & net::LOAD_VALIDATE_CACHE        ? "no-cache"
                                                               : "default";
  const bool navigation =
      context.mode == network::mojom::RequestMode::kNavigate;
  const char* part = "";
  if (navigation && !context.main_frame_navigation) {
    part = "|frame";
  } else if (navigation && context.initiator &&
             net::SchemefulSite(*context.initiator) != net::SchemefulSite(url)) {
    part = "|led";
  } else if (context.credentials ==
             network::mojom::CredentialsMode::kOmit) {
    part = "|anonymous";
  }
  return base::StrCat(
      {"x-manganese-keep: ", mode, " ", site.Serialize(), part, "\n"});
}

int SendToHost(const GURL& url,
               const std::string& method,
               const std::string& headers,
               const std::string& body,
               PendingFetch pending) {
  static int next_id = 0;
  const int id = ++next_id;
  Pending()[id] = std::move(pending);
  // Ports of other protocols' servers, which a page could send commands to.
  if (!net::IsPortAllowedForScheme(url.EffectiveIntPort(), url.scheme())) {
    Post(base::BindOnce(
        [](int id, const std::string& url) {
          manganese_response(id, 0, url.c_str(), "", 0);
        },
        id, url.spec()));
    return id;
  }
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

}  // namespace

HostFetchStream::HostFetchStream() = default;
HostFetchStream::HostFetchStream(HostFetchStream&&) = default;
HostFetchStream& HostFetchStream::operator=(HostFetchStream&&) = default;
HostFetchStream::~HostFetchStream() = default;

int StartHostFetch(const GURL& url,
                   const std::string& method,
                   const std::string& headers,
                   const std::string& body,
                   HostFetchCallback callback,
                   RequestContext context) {
  PendingFetch pending;
  pending.context = std::move(context);
  pending.whole = std::move(callback);
  return SendToHost(url, method, headers, body, std::move(pending));
}

int StartStreamingHostFetch(const GURL& url,
                            const std::string& method,
                            const std::string& headers,
                            const std::string& body,
                            HostFetchStream stream,
                            RequestContext context) {
  PendingFetch pending;
  pending.context = std::move(context);
  pending.stream = std::move(stream);
  return SendToHost(url, method, headers, body, std::move(pending));
}

void HostFetchConsumed(int id, size_t bytes) {
  manganese_js_consumed(id, static_cast<double>(bytes));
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
  // The host does not pass on what the server called it.
  const std::optional<net::HttpStatusCode> known =
      net::TryToGetHttpStatusCode(host.status);
  response.SetHttpStatusText(blink::WebString::FromUtf8(
      known ? net::GetHttpReasonPhrase(*known) : ""));
  response.SetAlpnNegotiatedProtocol(blink::WebString::FromUtf8("http/1.1"));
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

FetchLoader::FetchLoader(blink::LocalDOMWindow* page) : page_(page) {}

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
  // Among these is EventSource's Last-Event-ID.
  for (const auto& header : request->cors_exempt_headers.GetHeaderVector()) {
    headers += header.key + ": " + header.value + "\n";
  }
  RequestContext context;
  context.method = request->method;
  context.mode = request->mode;
  context.credentials = request->credentials_mode;
  context.site_for_cookies = request->site_for_cookies;
  context.initiator = request->request_initiator;
  context.destination = request->destination;
  context.load_flags = request->load_flags;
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
    request_ = std::move(request);
    client_ = client;
    Post(base::BindOnce(&FetchLoader::Fail, weak_factory_.GetWeakPtr()));
    return;
  }
  if (page_) {
    ServiceWorkerAnswer answer;
    answer.head =
        base::BindOnce(&FetchLoader::OnWorkerHead, weak_factory_.GetWeakPtr());
    answer.data =
        base::BindRepeating(&FetchLoader::OnData, weak_factory_.GetWeakPtr());
    answer.end =
        base::BindOnce(&FetchLoader::OnEnd, weak_factory_.GetWeakPtr());
    // It has what it needs from the request by the time that this runs.
    answer.none =
        base::BindOnce(&FetchLoader::Load, weak_factory_.GetWeakPtr(),
                       std::make_unique<network::ResourceRequest>(*request),
                       client, headers);
    if (AskServiceWorker(page_.Get(), *request, answer)) {
      request_ = std::move(request);
      client_ = client;
      return;
    }
  }
  Load(std::move(request), client, std::move(headers));
}

void FetchLoader::OnWorkerHead(HostResponse head,
                               network::mojom::FetchResponseType type) {
  worker_type_ = type;
  // Its stream does not say how long it is, but often the answer does. Not so if
  // it was packed: that is the length it had then.
  int64_t length = -1;
  if (const auto said = HeaderOf(head, "content-length");
      !said || HeaderOf(head, "content-encoding") ||
      !base::StringToInt64(*said, &length) || length < 0) {
    length = -1;
  }
  OnHead(std::move(head), length);
}

void FetchLoader::Load(std::unique_ptr<network::ResourceRequest> request,
                       blink::URLLoaderClient* client,
                       std::string headers) {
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
  request_ = std::move(request);
  client_ = client;
  HostFetchStream stream;
  stream.head =
      base::BindOnce(&FetchLoader::OnHead, weak_factory_.GetWeakPtr());
  stream.data =
      base::BindRepeating(&FetchLoader::OnData, weak_factory_.GetWeakPtr());
  stream.end = base::BindOnce(&FetchLoader::OnEnd, weak_factory_.GetWeakPtr());
  fetch_id_ = StartStreamingHostFetch(url, method, headers, body,
                                      std::move(stream), context_);
}

void FetchLoader::OnPreflight(std::unique_ptr<network::ResourceRequest> request,
                              blink::URLLoaderClient* client,
                              std::string headers,
                              std::string body,
                              bool allowed) {
  fetch_id_ = 0;
  if (!allowed) {
    request_ = std::move(request);
    client_ = client;
    Fail();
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
  request_ = std::move(request);
  client_ = client;
  std::vector<uint8_t> bytes = std::move(response.body);
  const int64_t length = static_cast<int64_t>(bytes.size());
  const bool ok = response.ok;
  base::WeakPtr<FetchLoader> self = weak_factory_.GetWeakPtr();
  OnHead(std::move(response), length);
  if (self && ok) {
    OnData(std::move(bytes));
  }
  if (self && ok) {
    OnEnd(true);
  }
}

scoped_refptr<base::SingleThreadTaskRunner>
FetchLoader::GetTaskRunnerForBodyLoader() {
  return base::SingleThreadTaskRunner::GetCurrentDefault();
}

void FetchLoader::OnHead(HostResponse head, int64_t length) {
  std::optional<network::mojom::FetchResponseType> type;
  if (head.ok) {
    type = worker_type_ ? worker_type_ : ResponseTypeFor(*request_, head);
  }
  if (!type) {
    if (fetch_id_) {
      CancelHostFetch(fetch_id_);
      fetch_id_ = 0;
    }
    Fail();
    return;
  }
  blink::WebURLResponse response = ToWebURLResponse(head);
  response.SetType(*type);
  response.SetWasFetchedViaServiceWorker(worker_type_.has_value());
  response.SetExpectedContentLength(length);
  // A script is given whole, so that Blink does not stream it to a parser on
  // another thread; and so are small files that only count when they are, as a
  // page can have thousands, and a pipe costs more than they do. Not every kind
  // of resource takes them so: images do not.
  using Destination = network::mojom::RequestDestination;
  const Destination destination = request_->destination;
  constexpr int64_t kSmall = 128 * 1024;
  if (destination == Destination::kScript ||
      (length >= 0 && length <= kSmall &&
       (destination == Destination::kFont ||
        destination == Destination::kStyle))) {
    whole_ = std::make_unique<HostResponse>(std::move(head));
    return;
  }
  // A pipe, as from the network service: not every consumer takes a buffer.
  pipe_ = std::make_unique<BodyPipe>(
      length, base::BindRepeating(&FetchLoader::OnBodyWritten,
                                  weak_factory_.GetWeakPtr()));
  client_->DidReceiveResponse(response, pipe_->TakeConsumer(), std::nullopt);
}

void FetchLoader::OnData(std::vector<uint8_t> data) {
  received_ += static_cast<int64_t>(data.size());
  if (pipe_) {
    pipe_->Write(std::move(data));
  } else if (whole_) {
    whole_->body.insert(whole_->body.end(), data.begin(), data.end());
    OnBodyWritten(data.size());
  }
}

void FetchLoader::OnBodyWritten(size_t bytes) {
  if (fetch_id_) {
    HostFetchConsumed(fetch_id_, bytes);
  }
}

void FetchLoader::OnEnd(bool ok) {
  fetch_id_ = 0;
  if (pipe_) {
    pipe_->Finish(base::BindOnce(&FetchLoader::Finish,
                                 weak_factory_.GetWeakPtr(), ok));
    return;
  }
  if (ok && whole_) {
    blink::WebURLResponse response = ToWebURLResponse(*whole_);
    response.SetType(worker_type_ ? *worker_type_
                                  : *ResponseTypeFor(*request_, *whole_));
    response.SetWasFetchedViaServiceWorker(worker_type_.has_value());
    blink::SegmentedBuffer body;
    body.Append(base::span(whole_->body));
    base::WeakPtr<FetchLoader> self = weak_factory_.GetWeakPtr();
    std::optional<mojo_base::BigBuffer> code;
    if (whole_->kept) {
      const base::Time kept =
          base::Time::FromMillisecondsSinceUnixEpoch(whole_->kept);
      response.SetResponseTime(kept);
      response.SetOriginalResponseTime(kept);
      if (!whole_->code.empty()) {
        code.emplace(base::span(whole_->code));
      }
    }
    client_->DidReceiveResponse(response, std::move(body), std::move(code));
    if (!self) {
      return;
    }
  }
  Finish(ok);
}

void FetchLoader::Finish(bool ok) {
  if (!ok) {
    Fail();
    return;
  }
  client_->DidFinishLoading(base::TimeTicks::Now(), received_,
                            static_cast<uint64_t>(received_), received_);
}

void FetchLoader::Fail() {
  // Blink asks for a font from the cache alone at first. This tells it to ask
  // again without.
  const bool missed = request_->load_flags & net::LOAD_ONLY_FROM_CACHE;
  client_->DidFail(
      blink::WebURLError(missed ? net::ERR_CACHE_MISS : net::ERR_FAILED,
                         blink::WebURL(blink::KURL(request_->url))),
      base::TimeTicks::Now(), 0, 0, 0);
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
  manganese::RequestContext& context = it->second.context;
  const std::string headers =
      manganese::RequestHopHeaders(context, GURL(url), method);
  return strdup((headers + manganese::MetadataHeaders(context, GURL(url)) +
                 manganese::KeepLine(context, GURL(url)))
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

// Before the answer: what V8 made of this script, as keepCode() of the host got it.
EMSCRIPTEN_KEEPALIVE void manganese_response_code(int id,
                                                  const uint8_t* data,
                                                  int length) {
  auto it = manganese::Pending().find(id);
  if (it != manganese::Pending().end()) {
    // SAFETY: the host passes a buffer it allocated with this length.
    it->second.code.assign(data, UNSAFE_BUFFERS(data + length));
  }
}

// The host's answer, in three parts. `headers` is "Name: value" lines; a zero
// status is a failure to get one, and then nothing follows. `length` is that of
// the body to come, or -1 if not known.
EMSCRIPTEN_KEEPALIVE void manganese_response(int id,
                                             int status,
                                             const char* url,
                                             const char* headers,
                                             double length) {
  auto it = manganese::Pending().find(id);
  if (it == manganese::Pending().end()) {
    return;
  }
  manganese::PendingFetch& pending = it->second;

  manganese::HostResponse response;
  response.ok = status != 0;
  response.status = status;
  response.url = GURL(url);
  response.method = pending.context.method;
  response.referrer = pending.context.referrer;
  response.headers = manganese::ParseHeaderLines(headers);
  response.code = std::move(pending.code);
  std::erase_if(response.headers, [&](const auto& header) {
    return header.first == "x-manganese-kept" &&
           base::StringToDouble(header.second, &response.kept);
  });
  if (pending.whole) {
    pending.response = std::move(response);
    if (status) {
      return;  // The body comes next.
    }
    manganese::Post(base::BindOnce(std::move(pending.whole),
                                   std::move(pending.response)));
  } else {
    manganese::Post(base::BindOnce(std::move(pending.stream.head),
                                   std::move(response),
                                   static_cast<int64_t>(length)));
    if (status) {
      return;
    }
  }
  manganese::Pending().erase(it);
}

// Part of the body. `data` is the caller's to free.
EMSCRIPTEN_KEEPALIVE void manganese_response_data(int id,
                                                  const uint8_t* data,
                                                  int length) {
  auto it = manganese::Pending().find(id);
  if (it == manganese::Pending().end()) {
    return;
  }
  manganese::PendingFetch& pending = it->second;
  // SAFETY: the host passes a buffer it allocated with this length.
  std::vector<uint8_t> bytes(data, UNSAFE_BUFFERS(data + length));
  if (pending.whole) {
    pending.response.body.insert(pending.response.body.end(), bytes.begin(),
                                 bytes.end());
    manganese::HostFetchConsumed(id, bytes.size());
    return;
  }
  manganese::Post(base::BindOnce(pending.stream.data, std::move(bytes)));
}

EMSCRIPTEN_KEEPALIVE void manganese_response_end(int id, int ok) {
  auto it = manganese::Pending().find(id);
  if (it == manganese::Pending().end()) {
    return;
  }
  manganese::PendingFetch& pending = it->second;
  if (pending.whole) {
    if (!ok) {
      pending.response.ok = false;
      pending.response.status = 0;
      pending.response.body.clear();
    }
    manganese::Post(base::BindOnce(std::move(pending.whole),
                                   std::move(pending.response)));
  } else {
    manganese::Post(base::BindOnce(std::move(pending.stream.end), ok != 0));
  }
  manganese::Pending().erase(it);
}

}  // extern "C"
