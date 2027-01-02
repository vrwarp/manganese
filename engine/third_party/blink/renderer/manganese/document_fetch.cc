// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/document_fetch.h"

#include <algorithm>

#include <utility>

#include "base/functional/bind.h"
#include "base/memory/ptr_util.h"
#include "base/strings/string_util.h"
#include "net/base/load_flags.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/resource_request_body.h"
#include "third_party/blink/public/platform/web_url_request.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_navigation_params.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "base/containers/span.h"
#include "base/strings/string_util.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/resource_request_body.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"
#include "third_party/blink/renderer/manganese/service_workers.h"
#include "third_party/blink/renderer/manganese/frame_policy.h"
#include "third_party/blink/renderer/platform/loader/fetch/resource_request.h"
#include "third_party/blink/renderer/platform/network/encoded_form_data.h"
#include "third_party/blink/renderer/platform/loader/fetch/url_loader/request_conversion.h"
#include "third_party/blink/public/common/loader/referrer_utils.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"

namespace manganese {

namespace {

constexpr char kAccept[] =
    "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,"
    "image/avif,image/webp,image/apng,*/*;q=0.8\n"
    "Upgrade-Insecure-Requests: 1\n";

}  // namespace

DocumentFetch::DocumentFetch(HostFetchCallback callback)
    : callback_(std::move(callback)) {
  context_.credentials = network::mojom::CredentialsMode::kInclude;
  context_.main_frame_navigation = true;
  context_.destination = network::mojom::RequestDestination::kDocument;
}

DocumentFetch::~DocumentFetch() {
  if (fetch_id_) {
    CancelHostFetch(fetch_id_);
  }
}

std::unique_ptr<DocumentFetch> DocumentFetch::FromPage(
    blink::WebLocalFrame* web_frame,
    const blink::WebNavigationInfo& info,
    HostFetchCallback callback) {
  auto fetch = base::WrapUnique(new DocumentFetch(std::move(callback)));
  RequestContext& context = fetch->context_;
  const blink::ResourceRequest& request = info.url_request.ToResourceRequest();
  const GURL url(request.Url());
  context.method = request.HttpMethod().Utf8();
  context.user_activated = request.HasUserGesture();
  const bool resubmission =
      (info.frame_load_type == blink::WebFrameLoadType::kReload ||
       info.frame_load_type == blink::WebFrameLoadType::kReloadBypassingCache) &&
      context.method == "POST";
  if (resubmission) {
    context.method = "GET";
  }
  if (info.frame_load_type == blink::WebFrameLoadType::kReload) {
    context.load_flags = net::LOAD_VALIDATE_CACHE;
  } else if (info.frame_load_type ==
             blink::WebFrameLoadType::kReloadBypassingCache) {
    context.load_flags = net::LOAD_BYPASS_CACHE;
  }
  if (request.RequestorOrigin()) {
    context.initiator = request.RequestorOrigin()->ToUrlOrigin();
  }
  context.referrer = GURL(blink::KURL(request.ReferrerString()));
  context.referrer_policy = network::ReferrerPolicyForUrlRequest(
      blink::ReferrerUtils::MojoReferrerPolicyResolveDefault(
          request.GetReferrerPolicy()));

  fetch->SetFrame(web_frame);

  std::string headers = kAccept;
  for (const auto& field : request.HttpHeaderFields()) {
    const std::string name = field.key.Latin1();
    if (base::EqualsCaseInsensitiveASCII(name, "accept") ||
        base::EqualsCaseInsensitiveASCII(name, "upgrade-insecure-requests") ||
        (resubmission && base::StartsWith(name, "content-",
                                          base::CompareCase::INSENSITIVE_ASCII))) {
      continue;
    }
    headers += name + ": " + field.value.Latin1() + "\n";
  }

  scoped_refptr<network::ResourceRequestBody> body;
  if (!resubmission) {
    body = blink::NetworkResourceRequestBodyFor(
        blink::ResourceRequestBody(request.HttpBody()));
  }
  // A form's files are blobs, which take a while to read.
  ReadRequestBody(std::move(body),
                  base::BindOnce(&DocumentFetch::Start,
                                 fetch->weak_factory_.GetWeakPtr(), url,
                                 std::move(headers)));
  return fetch;
}

std::unique_ptr<DocumentFetch> DocumentFetch::FromHistory(
    blink::WebLocalFrame* frame,
    const GURL& url,
    const NavigationSource& source,
    bool traversal,
    HostFetchCallback callback) {
  auto fetch = base::WrapUnique(new DocumentFetch(std::move(callback)));
  if (source.initiator_origin) {
    fetch->context_.initiator = source.initiator_origin->ToUrlOrigin();
  }
  fetch->context_.referrer = GURL(source.referrer);
  // As it was, if that is still here.
  fetch->context_.load_flags =
      traversal ? net::LOAD_SKIP_CACHE_VALIDATION : 0;
  fetch->SetFrame(frame);
  fetch->Start(url, kAccept, std::string());
  return fetch;
}

std::unique_ptr<DocumentFetch> DocumentFetch::FromHost(
    const GURL& url,
    bool reload,
    HostFetchCallback callback) {
  auto fetch = base::WrapUnique(new DocumentFetch(std::move(callback)));
  fetch->context_.user_activated = true;
  fetch->context_.load_flags = reload ? net::LOAD_VALIDATE_CACHE : 0;
  fetch->Start(url, kAccept, std::string());
  return fetch;
}

void DocumentFetch::SetFrame(blink::WebLocalFrame* web_frame) {
  frame_ = web_frame;
  blink::LocalFrame* frame =
      blink::To<blink::WebLocalFrameImpl>(web_frame)->GetFrame();
  if (frame && !frame->IsMainFrame()) {
    context_.main_frame_navigation = false;
    context_.destination = network::mojom::RequestDestination::kIframe;
    if (auto* parent = blink::DynamicTo<blink::LocalFrame>(
            frame->Tree().Parent())) {
      context_.site_for_cookies = parent->GetDocument()->SiteForCookies();
      context_.top_frame_origin =
          parent->GetDocument()->TopFrameOrigin()->ToUrlOrigin();
    }
  }
}

void DocumentFetch::Start(const GURL& url,
                          std::string headers,
                          std::string body) {
  network::ResourceRequest request;
  request.url = url;
  request.method = context_.method;
  request.mode = network::mojom::RequestMode::kNavigate;
  request.credentials_mode = network::mojom::CredentialsMode::kInclude;
  request.redirect_mode = network::mojom::RedirectMode::kManual;
  request.destination = context_.destination;
  request.request_initiator = context_.initiator;
  request.referrer = context_.referrer;
  request.referrer_policy = context_.referrer_policy;
  std::string lines = headers;
  base::ReplaceSubstringsAfterOffset(&lines, 0, "\n", "\r\n");
  request.headers.AddHeadersFromString(lines);
  if (!body.empty()) {
    request.request_body = network::ResourceRequestBody::CreateFromCopyOfBytes(
        base::as_byte_span(body));
  }
  ServiceWorkerAnswer answer;
  shown_ = base::MakeRefCounted<Shown>();
  redirect_.reset();
  answer.head = base::BindOnce(
      [](base::WeakPtr<DocumentFetch> self, GURL url, HostResponse head,
         network::mojom::FetchResponseType) {
        if (!self) {
          return;
        }
        head.method = self->context_.method;
        head.referrer = self->context_.referrer;
        const auto location =
            std::ranges::find_if(head.headers, [](const auto& header) {
              return base::EqualsCaseInsensitiveASCII(header.first, "location");
            });
        if (head.ok && head.status >= 301 && head.status <= 308 &&
            location != head.headers.end()) {
          self->redirect_ = url.Resolve(location->second);
          return;
        }
        self->OnHead(std::move(head), -1);
      },
      weak_factory_.GetWeakPtr(), url);
  answer.data = DataSink();
  answer.end = base::BindOnce(
      [](base::WeakPtr<DocumentFetch> self, GURL url,
         base::OnceCallback<void(bool)> end, bool ok) {
        if (!self || !self->redirect_ || !ok) {
          std::move(end).Run(ok);
          return;
        }
        self->context_.url_chain.push_back(url);
        self->context_.method = "GET";
        const GURL next = *self->redirect_;
        self->Start(next, kAccept, std::string());
      },
      weak_factory_.GetWeakPtr(), url, EndSink());
  answer.none = base::BindOnce(&DocumentFetch::Send, weak_factory_.GetWeakPtr(),
                               url, headers, body);
  LoadServiceWorkers(
      url,
      base::BindOnce(
          [](base::WeakPtr<DocumentFetch> self, network::ResourceRequest request,
             ServiceWorkerAnswer answer, std::string headers,
             std::string body) {
            if (self && !AskServiceWorkerForDocument(self->frame_, request,
                                                     answer)) {
              self->Send(request.url, std::move(headers), std::move(body));
            }
          },
          weak_factory_.GetWeakPtr(), std::move(request), std::move(answer),
          std::move(headers), std::move(body)));
}

void DocumentFetch::Send(const GURL& url,
                         std::string headers,
                         std::string body) {
  HostFetchStream stream;
  stream.head =
      base::BindOnce(&DocumentFetch::OnHead, weak_factory_.GetWeakPtr());
  shown_ = base::MakeRefCounted<Shown>();
  stream.data = DataSink();
  stream.end = EndSink();
  fetch_id_ = StartStreamingHostFetch(url, context_.method, headers, body,
                                      std::move(stream), context_);
}

// What comes after the page has taken over goes to it, and this is gone by then.
base::RepeatingCallback<void(std::vector<uint8_t>)> DocumentFetch::DataSink() {
  return base::BindRepeating(
      [](base::WeakPtr<DocumentFetch> self, scoped_refptr<Shown> shown,
         std::vector<uint8_t> data) {
        if (self) {
          self->OnData(std::move(data));
        } else if (shown->data) {
          shown->data->Add(std::move(data));
        }
      },
      weak_factory_.GetWeakPtr(), shown_);
}

base::OnceCallback<void(bool)> DocumentFetch::EndSink() {
  return base::BindOnce(
      [](base::WeakPtr<DocumentFetch> self, scoped_refptr<Shown> shown, bool ok) {
        if (self) {
          self->OnEnd(ok);
        } else if (shown->data) {
          shown->data->End();
        }
      },
      weak_factory_.GetWeakPtr(), shown_);
}

void DocumentFetch::OnHead(HostResponse head, int64_t length) {
  if (!head.ok) {
    OnResponse(std::move(head));
    return;
  }
  head_ = std::move(head);
  const blink::WebURLResponse response = ToWebURLResponse(head_);
  // A file to be saved is wanted whole, as is a picture.
  if (response.MimeType() == "text/html" &&
      response.HttpHeaderField("Content-Disposition").IsNull()) {
    rest_ = std::make_unique<ArrivingBody>();
    rest_->SetFetch(fetch_id_);
    shown_->data = rest_->GetWeakPtr();
  }
}

void DocumentFetch::OnData(std::vector<uint8_t> data) {
  if (redirect_) {
    return;
  }
  if (!rest_) {
    if (fetch_id_) {
      HostFetchConsumed(fetch_id_, data.size());
    }
    head_.body.insert(head_.body.end(), data.begin(), data.end());
    return;
  }
  // The page that is there stays until there is something to put in its place.
  rest_->Add(std::move(data));
  OnResponse(std::move(head_));
}

void DocumentFetch::OnEnd(bool ok) {
  if (rest_) {
    rest_->End();
    if (!ok && rest_->empty()) {
      rest_.reset();
      head_.ok = false;
    }
    OnResponse(std::move(head_));
    return;
  }
  head_.ok = ok;
  OnResponse(std::move(head_));
}

void DocumentFetch::OnResponse(HostResponse response) {
  fetch_id_ = 0;
  // May delete `this`.
  std::move(callback_).Run(std::move(response));
}

}  // namespace manganese
