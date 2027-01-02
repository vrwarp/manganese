// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/downloads.h"

#include <emscripten/emscripten.h>

#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/strings/escape.h"
#include "base/strings/string_util.h"
#include "net/base/data_url.h"
#include "net/http/http_content_disposition.h"
#include "net/http/http_util.h"
#include "third_party/blink/renderer/core/frame/manganese_download_hook.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"
#include "third_party/blink/renderer/platform/loader/fetch/resource_request.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "url/gurl.h"
#include "url/origin.h"

// The host page may do without. The bytes are copied: they are gone once this
// returns.
EM_JS(void,
      manganese_js_download,
      (const char* name,
       const char* type,
       const uint8_t* bytes,
       int length,
       int handle),
      {
        if (Module["host"]["download"]) {
          Module["host"]["download"](UTF8ToString(name), UTF8ToString(type),
                                     HEAPU8.slice(bytes, bytes + length),
                                     handle);
        }
      });

namespace manganese {

namespace {

// The page makes the name safe, and makes one up if it is empty.
void Save(const std::string& name,
          const std::string& type,
          base::span<const uint8_t> bytes,
          int handle = 0) {
  manganese_js_download(name.c_str(), type.c_str(), bytes.data(),
                        static_cast<int>(bytes.size()), handle);
}

std::string HeaderOf(const HostResponse& response, std::string_view name) {
  for (const auto& [key, value] : response.headers) {
    if (base::EqualsCaseInsensitiveASCII(key, name)) {
      return value;
    }
  }
  return std::string();
}

// `name` is what the page asked for, if it did.
void SaveResponse(const std::string& name, const HostResponse& response) {
  std::string filename = name;
  if (filename.empty()) {
    filename = net::HttpContentDisposition(
                   HeaderOf(response, "content-disposition"), "utf-8")
                   .filename();
  }
  if (filename.empty()) {
    filename = base::UnescapeBinaryURLComponent(
        response.url.ExtractFileName());
  }
  std::string mime_type;
  std::string charset;
  bool had_charset = false;
  net::HttpUtil::ParseContentType(HeaderOf(response, "content-type"),
                                  &mime_type, &charset, &had_charset, nullptr);
  Save(filename, mime_type, base::as_byte_span(response.body));
}

void OnBlob(const std::string& name, std::optional<BlobContents> blob) {
  if (!blob) {
    LOG(ERROR) << "Download failed: the blob: URL is unknown or unreadable";
    return;
  }
  Save(name, blob->type, blob->bytes->data);
}

void OnFetched(const std::string& name,
               const url::Origin& origin,
               HostResponse response) {
  if (!response.ok || response.status < 200 || response.status >= 300) {
    LOG(ERROR) << "Download failed with status " << response.status << ": "
               << response.url.spec();
    return;
  }
  // As in Chromium, a redirect to another origin takes the naming of the file
  // away from the page.
  const bool redirected_away =
      !origin.opaque() &&
      !origin.IsSameOriginWith(url::Origin::Create(response.url));
  SaveResponse(redirected_away ? std::string() : name, response);
}

void Download(const blink::ResourceRequest& request) {
  const GURL url(request.Url());
  const std::string name =
      request.GetSuggestedFilename().value_or(blink::String()).Utf8();
  if (url.SchemeIsBlob()) {
    // Finds the blob before returning, so a revoke that follows is too late.
    ReadBlobUrl(url.GetWithoutRef(), base::BindOnce(&OnBlob, name));
    return;
  }
  if (url.SchemeIs(url::kDataScheme)) {
    std::string mime_type;
    std::string charset;
    std::string data;
    if (net::DataURL::Parse(url, &mime_type, &charset, &data)) {
      Save(name, mime_type, base::as_byte_span(data));
    } else {
      LOG(ERROR) << "Download failed: malformed data: URL";
    }
    return;
  }
  if (!url.SchemeIsHTTPOrHTTPS()) {
    LOG(ERROR) << "Download failed: cannot fetch " << url.scheme() << ": URLs";
    return;
  }
  const std::string headers = "Accept: */*\n";
  const url::Origin origin =
      request.RequestorOrigin() ? request.RequestorOrigin()->ToUrlOrigin()
                                : url::Origin();
  // Cookies go as they would to the page the link leads to.
  RequestContext context;
  context.credentials = network::mojom::CredentialsMode::kInclude;
  context.main_frame_navigation = true;
  context.destination = network::mojom::RequestDestination::kDocument;
  context.initiator = origin;
  context.referrer = GURL(blink::KURL(request.ReferrerString()));
  // Not tied to the document: a download outlives the page that started it.
  StartHostFetch(url, "GET", headers, std::string(),
                 base::BindOnce(&OnFetched, name, origin), std::move(context));
}

}  // namespace

void SaveFile(const std::string& name,
              const std::string& type,
              base::span<const uint8_t> bytes,
              int handle) {
  Save(name, type, bytes, handle);
}

void InitializeDownloads() {
  blink::SetManganeseDownloadHandler(&Download);
}

bool SaveIfAttachment(const HostResponse& response) {
  const std::string disposition = HeaderOf(response, "content-disposition");
  if (response.status < 200 || response.status >= 300 || disposition.empty() ||
      !net::HttpContentDisposition(disposition, "utf-8").is_attachment()) {
    return false;
  }
  SaveResponse(std::string(), response);
  return true;
}

}  // namespace manganese
