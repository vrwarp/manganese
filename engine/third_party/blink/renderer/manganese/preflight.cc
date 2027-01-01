// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/preflight.h"

#include <algorithm>
#include <string>
#include <vector>

#include "base/functional/bind.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "net/http/http_request_headers.h"
#include "net/http/http_util.h"
#include "services/network/public/cpp/cors/cors.h"
#include "services/network/public/cpp/resource_request.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"

namespace manganese {

namespace {

using network::mojom::RequestMode;

// The names of the headers that the site must allow, sorted and in lower case.
std::vector<std::string> UnsafeHeaders(
    const network::ResourceRequest& request) {
  net::HttpRequestHeaders::HeaderVector headers;
  for (const auto& header : request.headers.GetHeaderVector()) {
    // Those that only the browser may set are not the page's doing.
    if (net::HttpUtil::IsSafeHeader(header.key, header.value)) {
      headers.push_back(header);
    }
  }
  std::vector<std::string> names =
      network::cors::CorsUnsafeRequestHeaderNames(headers);
  std::sort(names.begin(), names.end());
  return names;
}

std::vector<std::string> ListOf(const HostResponse& response,
                                std::string_view name) {
  std::vector<std::string> list;
  for (const auto& [key, value] : response.headers) {
    if (base::EqualsCaseInsensitiveASCII(key, name)) {
      for (std::string& item : base::SplitString(
               value, ",", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY)) {
        list.push_back(std::move(item));
      }
    }
  }
  return list;
}

struct Asked {
  GURL url;
  std::string origin;
  std::string method;
  std::vector<std::string> headers;
  bool credentials = false;
};

bool Allows(const Asked& asked, const HostResponse& response) {
  // A preflight that was redirected has failed.
  if (!response.ok || response.status < 200 || response.status > 299 ||
      response.url != asked.url) {
    return false;
  }
  const auto origin = ListOf(response, "access-control-allow-origin");
  const bool any = !asked.credentials;
  if (origin.size() != 1 ||
      !(origin[0] == asked.origin || (any && origin[0] == "*"))) {
    return false;
  }
  if (asked.credentials) {
    const auto allowed = ListOf(response, "access-control-allow-credentials");
    if (allowed.size() != 1 || allowed[0] != "true") {
      return false;
    }
  }
  const auto methods = ListOf(response, "access-control-allow-methods");
  if (!network::cors::IsCorsSafelistedMethod(asked.method) &&
      !std::ranges::contains(methods, asked.method) &&
      !(any && std::ranges::contains(methods, "*"))) {
    return false;
  }
  const auto headers = ListOf(response, "access-control-allow-headers");
  for (const std::string& name : asked.headers) {
    const bool listed =
        std::ranges::any_of(headers, [&](const std::string& header) {
          return base::EqualsCaseInsensitiveASCII(header, name);
        });
    if (!listed && !(any && name != "authorization" &&
                     std::ranges::contains(headers, "*"))) {
      return false;
    }
  }
  return true;
}

void OnAnswer(Asked asked,
              base::OnceCallback<void(bool)> callback,
              HostResponse response) {
  std::move(callback).Run(Allows(asked, response));
}

}  // namespace

bool NeedsPreflight(const network::ResourceRequest& request) {
  if ((request.mode != RequestMode::kCors &&
       request.mode != RequestMode::kCorsWithForcedPreflight) ||
      !request.url.SchemeIsHTTPOrHTTPS() || !request.request_initiator ||
      request.request_initiator->IsSameOriginWith(request.url)) {
    return false;
  }
  return request.mode == RequestMode::kCorsWithForcedPreflight ||
         !network::cors::IsCorsSafelistedMethod(request.method) ||
         !UnsafeHeaders(request).empty();
}

int StartPreflight(const network::ResourceRequest& request,
                   const RequestContext& context,
                   base::OnceCallback<void(bool)> callback) {
  Asked asked;
  asked.url = request.url;
  asked.origin = request.request_initiator->Serialize();
  asked.method = request.method;
  asked.headers = UnsafeHeaders(request);
  asked.credentials =
      request.credentials_mode == network::mojom::CredentialsMode::kInclude;
  std::string headers =
      "Accept: */*\nAccess-Control-Request-Method: " + request.method + "\n";
  if (!asked.headers.empty()) {
    headers += "Access-Control-Request-Headers: " +
               base::JoinString(asked.headers, ",") + "\n";
  }
  RequestContext preflight = context;
  preflight.credentials = network::mojom::CredentialsMode::kOmit;
  return StartHostFetch(
      request.url, "OPTIONS", headers, std::string(),
      base::BindOnce(&OnAnswer, std::move(asked), std::move(callback)),
      std::move(preflight));
}

}  // namespace manganese
