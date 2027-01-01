// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/cookies.h"

#include <emscripten/emscripten.h>
#include <stdint.h>

#include <memory>
#include <string_view>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/memory/read_only_shared_memory_region.h"
#include "base/no_destructor.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "base/values.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "net/base/network_isolation_key.h"
#include "net/base/schemeful_site.h"
#include "net/cookies/canonical_cookie.h"
#include "net/cookies/cookie_access_params.h"
#include "net/cookies/cookie_change_dispatcher.h"
#include "net/cookies/cookie_monster.h"
#include "net/cookies/cookie_options.h"
#include "net/cookies/cookie_partition_key.h"
#include "net/cookies/cookie_partition_key_collection.h"
#include "net/cookies/cookie_util.h"
#include "net/url_request/url_request_job.h"
#include "services/network/public/mojom/cookie_manager.mojom.h"
#include "services/network/public/mojom/restricted_cookie_manager.mojom.h"
#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"
#include "third_party/blink/renderer/core/loader/manganese_cookie_hook.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "third_party/blink/renderer/platform/wtf/text/wtf_string.h"

// The host keeps the persistent cookies. The function is optional.
EM_JS(void, manganese_js_cookies_save, (const char* json), {
  const host = Module["host"];
  if (host && host["cookiesSave"]) {
    host["cookiesSave"](UTF8ToString(json));
  }
});

namespace manganese {

RequestContext::RequestContext() = default;
RequestContext::RequestContext(const RequestContext&) = default;
RequestContext::RequestContext(RequestContext&&) = default;
RequestContext& RequestContext::operator=(RequestContext&&) = default;
RequestContext::~RequestContext() = default;

namespace {

using network::mojom::CredentialsMode;
using network::mojom::RequestMode;

// Changes are saved together, this long after the first.
constexpr base::TimeDelta kSaveDelay = base::Milliseconds(250);

std::optional<net::CookiePartitionKey> PartitionKeyFor(
    const GURL& url,
    const net::SiteForCookies& site_for_cookies,
    const url::Origin& top_frame_origin,
    bool main_frame_navigation) {
  const net::SchemefulSite site(url);
  return net::CookiePartitionKey::FromNetworkIsolationKey(
      net::NetworkIsolationKey(net::SchemefulSite(top_frame_origin), site),
      site_for_cookies, site, main_frame_navigation);
}

// The store. It has no backing store of its own, so it answers at once.
class Jar {
 public:
  static Jar& Get() {
    static base::NoDestructor<Jar> jar;
    return *jar;
  }

  net::CookieMonster& store() { return store_; }

  net::CookieAccessResultList List(
      const GURL& url,
      const net::CookieOptions& options,
      const std::optional<net::CookiePartitionKey>& key) {
    net::CookieAccessResultList result;
    store_.GetCookieListWithOptionsAsync(
        url, options, net::CookiePartitionKeyCollection(key),
        base::BindOnce(
            [](net::CookieAccessResultList* out,
               const net::CookieAccessResultList& included,
               const net::CookieAccessResultList& excluded) {
              *out = included;
            },
            &result));
    return result;
  }

  bool Set(std::unique_ptr<net::CanonicalCookie> cookie,
           const GURL& url,
           const net::CookieOptions& options) {
    bool stored = false;
    store_.SetCanonicalCookieAsync(
        std::move(cookie), url, options,
        base::BindOnce(
            [](bool* out, net::CookieAccessResult result) {
              *out = result.status.IsInclude();
            },
            &stored),
        std::nullopt);
    return stored;
  }

  void Load(std::string_view json) {
    std::optional<base::ListValue> list =
        base::JSONReader::ReadList(json, base::JSON_PARSE_RFC);
    if (!list) {
      return;
    }
    net::CookieList cookies;
    for (const base::Value& value : *list) {
      if (std::unique_ptr<net::CanonicalCookie> cookie = FromValue(value)) {
        cookies.push_back(*cookie);
      }
    }
    store_.SetAllCookiesAsync(cookies, base::DoNothing());
  }

  void Clear() {
    store_.DeleteAllAsync(base::DoNothing());
    Save();
  }

  // Those for `url`, as DevTools' protocol describes them.
  base::ListValue Describe(const GURL& url) {
    base::ListValue list;
    for (const net::CanonicalCookie& cookie : For(url)) {
      base::DictValue dict;
      dict.Set("name", cookie.Name());
      dict.Set("value", cookie.Value());
      dict.Set("domain", cookie.Domain());
      dict.Set("path", cookie.Path());
      dict.Set("expires", cookie.IsPersistent()
                              ? cookie.ExpiryDate().InSecondsFSinceUnixEpoch()
                              : -1.0);
      dict.Set("size", static_cast<int>(cookie.Name().size() +
                                        cookie.Value().size()));
      dict.Set("httpOnly", cookie.IsHttpOnly());
      dict.Set("secure", cookie.SecureAttribute());
      dict.Set("session", !cookie.IsPersistent());
      if (cookie.SameSite() != net::CookieSameSite::UNSPECIFIED) {
        dict.Set("sameSite",
                 cookie.SameSite() == net::CookieSameSite::STRICT_MODE ? "Strict"
                 : cookie.SameSite() == net::CookieSameSite::LAX_MODE  ? "Lax"
                                                                       : "None");
      }
      dict.Set("priority",
               cookie.Priority() == net::COOKIE_PRIORITY_HIGH   ? "High"
               : cookie.Priority() == net::COOKIE_PRIORITY_LOW ? "Low"
                                                               : "Medium");
      list.Append(std::move(dict));
    }
    return list;
  }

  // Of those for `url`, the ones that have each of the fields in `filter`.
  void Remove(const GURL& url, const base::DictValue& filter) {
    for (const net::CanonicalCookie& cookie : For(url)) {
      auto matches = [&](std::string_view field, const std::string& value) {
        const std::string* wanted = filter.FindString(field);
        return !wanted || *wanted == value;
      };
      if (matches("name", cookie.Name()) &&
          matches("domain", cookie.Domain()) &&
          matches("path", cookie.Path())) {
        store_.DeleteCanonicalCookieAsync(cookie, base::DoNothing());
      }
    }
    Save();
  }

  // Those that a page of `url` would have sent.
  void Clear(const GURL& url) {
    for (const net::CanonicalCookie& cookie : For(url)) {
      store_.DeleteCanonicalCookieAsync(cookie, base::DoNothing());
    }
    Save();
  }

 private:
  friend class base::NoDestructor<Jar>;

  net::CookieList For(const GURL& url) {
    net::CookieList result;
    store_.GetAllCookiesAsync(base::BindOnce(
        [](net::CookieList* out, const std::string& host,
           const net::CookieList& cookies) {
          for (const net::CanonicalCookie& cookie : cookies) {
            if (cookie.IsDomainMatch(host)) {
              out->push_back(cookie);
            }
          }
        },
        &result, std::string(url.GetHost())));
    return result;
  }

  Jar() : store_(/*store=*/nullptr, /*net_log=*/nullptr) {
    changes_ = store_.GetChangeDispatcher().AddCallbackForAllChanges(
        base::BindRepeating(&Jar::OnChange, base::Unretained(this)));
  }

  void OnChange(const net::CookieChangeInfo& change) {
    // Session cookies are never saved, unless one replaces a saved cookie,
    // which is reported as that one's removal.
    if (!change.cookie.IsPersistent() || save_pending_) {
      return;
    }
    save_pending_ = true;
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE, base::BindOnce(&Jar::Save, base::Unretained(this)),
        kSaveDelay);
  }

  void Save() {
    save_pending_ = false;
    base::ListValue list;
    store_.GetAllCookiesAsync(base::BindOnce(
        [](base::ListValue* out, const net::CookieList& cookies) {
          for (const net::CanonicalCookie& cookie : cookies) {
            if (cookie.IsPersistent() &&
                !cookie.IsExpired(base::Time::Now())) {
              if (std::optional<base::DictValue> value = ToValue(cookie)) {
                out->Append(std::move(*value));
              }
            }
          }
        },
        &list));
    if (std::optional<std::string> json = base::WriteJson(list)) {
      manganese_js_cookies_save(json->c_str());
    }
  }

  static std::string TimeString(base::Time time) {
    return base::NumberToString(
        time.ToDeltaSinceWindowsEpoch().InMicroseconds());
  }

  static base::Time TimeFrom(const base::DictValue& dict,
                             std::string_view name) {
    int64_t microseconds = 0;
    const std::string* text = dict.FindString(name);
    if (!text || !base::StringToInt64(*text, &microseconds)) {
      return base::Time();
    }
    return base::Time::FromDeltaSinceWindowsEpoch(
        base::Microseconds(microseconds));
  }

  static std::optional<base::DictValue> ToValue(
      const net::CanonicalCookie& cookie) {
    base::DictValue dict;
    if (cookie.IsPartitioned()) {
      auto key = net::CookiePartitionKey::Serialize(cookie.PartitionKey());
      if (!key.has_value()) {
        return std::nullopt;  // Of an opaque origin, which will not return.
      }
      dict.Set("partition", key->TopLevelSite());
      dict.Set("crossSite", key->has_cross_site_ancestor());
    }
    dict.Set("name", cookie.Name());
    dict.Set("value", cookie.Value());
    dict.Set("domain", cookie.Domain());
    dict.Set("path", cookie.Path());
    dict.Set("created", TimeString(cookie.CreationDate()));
    dict.Set("expires", TimeString(cookie.ExpiryDate()));
    dict.Set("accessed", TimeString(cookie.LastAccessDate()));
    dict.Set("updated", TimeString(cookie.LastUpdateDate()));
    dict.Set("secure", cookie.SecureAttribute());
    dict.Set("httpOnly", cookie.IsHttpOnly());
    dict.Set("sameSite", static_cast<int>(cookie.SameSite()));
    dict.Set("priority", static_cast<int>(cookie.Priority()));
    dict.Set("sourceScheme", static_cast<int>(cookie.SourceScheme()));
    dict.Set("sourcePort", cookie.SourcePort());
    dict.Set("sourceType", static_cast<int>(cookie.SourceType()));
    return dict;
  }

  // What is stored may have been altered: FromStorage() checks it.
  static std::unique_ptr<net::CanonicalCookie> FromValue(
      const base::Value& value) {
    const base::DictValue* dict = value.GetIfDict();
    if (!dict) {
      return nullptr;
    }
    const std::string* name = dict->FindString("name");
    const std::string* content = dict->FindString("value");
    const std::string* domain = dict->FindString("domain");
    const std::string* path = dict->FindString("path");
    if (!name || !content || !domain || !path) {
      return nullptr;
    }
    std::optional<net::CookiePartitionKey> partition;
    if (const std::string* site = dict->FindString("partition")) {
      auto key = net::CookiePartitionKey::FromStorage(
          *site, dict->FindBool("crossSite").value_or(true));
      if (!key.has_value() || !key.value()) {
        return nullptr;
      }
      partition = key.value();
    }
    const base::Time expires = TimeFrom(*dict, "expires");
    if (expires.is_null() || expires <= base::Time::Now()) {
      return nullptr;
    }
    // A number out of range becomes `min`, which for SameSite is unspecified.
    auto bounded = [&](std::string_view field, int max, int min = 0) {
      const int number = dict->FindInt(field).value_or(min);
      return number >= min && number <= max ? number : min;
    };
    return net::CanonicalCookie::FromStorage(
        *name, *content, *domain, *path, TimeFrom(*dict, "created"), expires,
        TimeFrom(*dict, "accessed"), TimeFrom(*dict, "updated"),
        dict->FindBool("secure").value_or(false),
        dict->FindBool("httpOnly").value_or(false),
        static_cast<net::CookieSameSite>(bounded("sameSite", 2, -1)),
        static_cast<net::CookiePriority>(bounded("priority", 2)),
        std::move(partition),
        static_cast<net::CookieSourceScheme>(bounded("sourceScheme", 2)),
        dict->FindInt("sourcePort").value_or(-1),
        static_cast<net::CookieSourceType>(bounded("sourceType", 3)),
        net::CanonicalCookieFromStorageCallSite::kSqlitePersistentCookieStore);
  }

  net::CookieMonster store_;
  std::unique_ptr<net::CookieChangeSubscription> changes_;
  bool save_pending_ = false;
};

bool MayUseCookies(const RequestContext& context) {
  if (context.preflighted &&
      !url::Origin::Create(context.url_chain.front())
           .IsSameOriginWith(context.url_chain.back())) {
    return false;
  }
  return context.credentials == CredentialsMode::kInclude ||
         (context.credentials == CredentialsMode::kSameOrigin &&
          !context.cross_origin);
}

// The Origin header's value, or nullopt to send none (the Fetch standard's
// "append a request `Origin` header").
std::optional<std::string> OriginHeader(const RequestContext& context,
                                        const GURL& url) {
  if (!context.initiator) {
    return std::nullopt;
  }
  const bool cross = !context.initiator->IsSameOriginWith(url);
  const bool cors = context.mode == RequestMode::kCors ||
                    context.mode == RequestMode::kCorsWithForcedPreflight;
  const bool safe = context.method == "GET" || context.method == "HEAD";
  if (!(cors && (cross || context.origin_tainted)) && safe) {
    return std::nullopt;
  }
  bool hidden = context.origin_tainted;
  if (!cors) {
    switch (context.referrer_policy) {
      case net::ReferrerPolicy::NO_REFERRER:
        hidden = true;
        break;
      case net::ReferrerPolicy::CLEAR_ON_TRANSITION_FROM_SECURE_TO_INSECURE:
      case net::ReferrerPolicy::REDUCE_GRANULARITY_ON_TRANSITION_CROSS_ORIGIN:
      case net::ReferrerPolicy::
          ORIGIN_CLEAR_ON_TRANSITION_FROM_SECURE_TO_INSECURE:
        hidden |= context.initiator->scheme() == "https" &&
                  !url.SchemeIsCryptographic();
        break;
      case net::ReferrerPolicy::CLEAR_ON_TRANSITION_CROSS_ORIGIN:
        hidden |= cross;
        break;
      default:
        break;
    }
  }
  return hidden ? "null" : context.initiator->Serialize();
}

// Without include_httponly, which is what keeps those from scripts.
net::CookieOptions ReadOptions(
    const GURL& url,
    const net::SiteForCookies& site_for_cookies) {
  net::CookieOptions options;
  options.set_same_site_cookie_context(
      net::cookie_util::ComputeSameSiteContextForScriptGet(
          url, site_for_cookies, url::Origin::Create(url),
          /*force_ignore_site_for_cookies=*/false));
  return options;
}

net::CookieOptions SetOptions(
    const GURL& url,
    const net::SiteForCookies& site_for_cookies) {
  net::CookieOptions options;
  options.set_same_site_cookie_context(
      net::cookie_util::ComputeSameSiteContextForScriptSet(
          url, site_for_cookies, /*force_ignore_site_for_cookies=*/false));
  return options;
}

// What document.cookie's setter does.
void SetFromScript(const GURL& url,
                   const net::SiteForCookies& site_for_cookies,
                   const url::Origin& top_frame_origin,
                   const std::string& line) {
  net::CookieInclusionStatus inclusion;
  std::unique_ptr<net::CanonicalCookie> cookie = net::CanonicalCookie::Create(
      url, line, base::Time::Now(), /*server_time=*/std::nullopt,
      PartitionKeyFor(url, site_for_cookies, top_frame_origin, false),
      net::CookieSourceType::kScript, &inclusion);
  // The options do not include HttpOnly, so the store takes no such cookie
  // from a script, nor lets one replace it.
  if (cookie && inclusion.IsInclude()) {
    Jar::Get().Set(std::move(cookie), url, SetOptions(url, site_for_cookies));
  }
}

void OnDocumentCookieSet(const blink::KURL& url,
                         const net::SiteForCookies& site_for_cookies,
                         const blink::SecurityOrigin* top_frame,
                         const blink::String& line) {
  SetFromScript(GURL(url), site_for_cookies,
                top_frame ? top_frame->ToUrlOrigin() : url::Origin(),
                line.Utf8());
}

// One document's or worker's view of the store. The URL and site arguments come
// from Blink, which is the only caller: pages cannot reach this interface.
class ScriptCookies final : public network::mojom::RestrictedCookieManager {
 public:
  void GetAllForUrl(const GURL& url,
                    const net::SiteForCookies& site_for_cookies,
                    const url::Origin& top_frame_origin,
                    net::StorageAccessApiStatus status,
                    network::mojom::CookieManagerGetOptionsPtr options,
                    bool is_ad_tagged,
                    bool apply_devtools_overrides,
                    bool force_disable_third_party_cookies,
                    GetAllForUrlCallback callback) override {
    std::vector<net::CookieWithAccessResult> result;
    for (const net::CookieWithAccessResult& item :
         Read(url, site_for_cookies, top_frame_origin)) {
      const std::string& name = item.cookie.Name();
      if (options->match_type == network::mojom::CookieMatchType::EQUALS
              ? name == options->name
              : base::StartsWith(name, options->name)) {
        result.push_back(item);
      }
    }
    std::move(callback).Run(result);
  }

  void SetCanonicalCookie(
      network::mojom::RestrictedCanonicalCookieParamsPtr params,
      const GURL& url,
      const net::SiteForCookies& site_for_cookies,
      const url::Origin& top_frame_origin,
      net::StorageAccessApiStatus status,
      bool is_ad_tagged,
      bool apply_devtools_overrides,
      SetCanonicalCookieCallback callback) override {
    std::optional<net::CookiePartitionKey> key;
    if (params->partitioned ==
        network::mojom::RestrictedCookiePartition::PARTITIONED) {
      key = PartitionKeyFor(url, site_for_cookies, top_frame_origin, false);
    }
    net::CookieInclusionStatus inclusion;
    std::unique_ptr<net::CanonicalCookie> cookie =
        net::CanonicalCookie::CreateSanitizedCookie(
            url, params->name, params->value, params->domain, params->path,
            params->creation, params->expires, params->last_access,
            params->secure, params->http_only, params->same_site,
            params->priority, key, &inclusion);
    const bool stored =
        cookie && !cookie->IsHttpOnly() &&
        Jar::Get().Set(std::move(cookie), url,
                       SetOptions(url, site_for_cookies));
    std::move(callback).Run(stored);
  }

  // Blink's CookieJar calls SetFromScript() itself; see the hook's comment.
  void SetCookieFromString(const GURL& url,
                           const net::SiteForCookies& site_for_cookies,
                           const url::Origin& top_frame_origin,
                           net::StorageAccessApiStatus status,
                           bool is_ad_tagged,
                           bool apply_devtools_overrides,
                           const std::string& line) override {
    SetFromScript(url, site_for_cookies, top_frame_origin, line);
  }

  // A version of zero and no shared memory make Blink ask every time.
  void GetCookiesString(const GURL& url,
                        const net::SiteForCookies& site_for_cookies,
                        const url::Origin& top_frame_origin,
                        net::StorageAccessApiStatus status,
                        bool get_version_shared_memory,
                        bool is_ad_tagged,
                        bool apply_devtools_overrides,
                        bool force_disable_third_party_cookies,
                        GetCookiesStringCallback callback) override {
    std::move(callback).Run(
        0, base::ReadOnlySharedMemoryRegion(),
        net::CanonicalCookie::BuildCookieLine(
            Read(url, site_for_cookies, top_frame_origin)));
  }

  void CookiesEnabledFor(const GURL& url,
                         const net::SiteForCookies& site_for_cookies,
                         const url::Origin& top_frame_origin,
                         net::StorageAccessApiStatus status,
                         bool apply_devtools_overrides,
                         CookiesEnabledForCallback callback) override {
    std::move(callback).Run(true);
  }

  void AddChangeListener(
      const GURL& url,
      const net::SiteForCookies& site_for_cookies,
      const url::Origin& top_frame_origin,
      net::StorageAccessApiStatus status,
      mojo::PendingRemote<network::mojom::CookieChangeListener> listener,
      AddChangeListenerCallback callback) override {
    auto subscription = std::make_unique<Listener>();
    subscription->url = url;
    subscription->site_for_cookies = site_for_cookies;
    subscription->remote.Bind(std::move(listener));
    subscription->changes =
        Jar::Get().store().GetChangeDispatcher().AddCallbackForUrl(
            url,
            PartitionKeyFor(url, site_for_cookies, top_frame_origin, false),
            base::BindRepeating(&Listener::OnChange,
                                base::Unretained(subscription.get())));
    listeners_.push_back(std::move(subscription));
    std::move(callback).Run();
  }

 private:
  struct Listener {
    void OnChange(const net::CookieChangeInfo& change) {
      const net::CookieOptions options = ReadOptions(url, site_for_cookies);
      if (change.cookie
              .IncludeForRequestURL(
                  url, options,
                  net::CookieAccessParams(
                      net::CookieAccessSemantics::UNKNOWN,
                      net::CookieScopeSemantics::UNKNOWN,
                      /*delegate_treats_url_as_trustworthy=*/false))
              .status.IsInclude()) {
        remote->OnCookieChange(change);
      }
    }

    GURL url;
    net::SiteForCookies site_for_cookies;
    mojo::Remote<network::mojom::CookieChangeListener> remote;
    std::unique_ptr<net::CookieChangeSubscription> changes;
  };

  static std::vector<net::CookieWithAccessResult> Read(
      const GURL& url,
      const net::SiteForCookies& site_for_cookies,
      const url::Origin& top_frame_origin) {
    return Jar::Get().List(
        url, ReadOptions(url, site_for_cookies),
        PartitionKeyFor(url, site_for_cookies, top_frame_origin, false));
  }

  std::vector<std::unique_ptr<Listener>> listeners_;
};

// Bound at once: GetCookiesString is [Sync] and may follow in the same task.
void BindRestrictedCookieManager(mojo::ScopedMessagePipeHandle pipe) {
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<ScriptCookies>(),
      mojo::PendingReceiver<network::mojom::RestrictedCookieManager>(
          std::move(pipe)),
      base::SingleThreadTaskRunner::GetCurrentDefault());
}

}  // namespace

std::string RequestHopHeaders(RequestContext& context,
                              const GURL& url,
                              const std::string& method) {
  if (!context.url_chain.empty()) {  // A redirect.
    const GURL& previous = context.url_chain.back();
    if (context.initiator &&
        !url::Origin::Create(previous).IsSameOriginWith(url) &&
        !context.initiator->IsSameOriginWith(previous)) {
      context.origin_tainted = true;
    }
    context.referrer = net::URLRequestJob::ComputeReferrerForPolicy(
        context.referrer_policy, context.referrer, url);
  }
  context.url_chain.push_back(url);
  context.method = method;
  if (context.main_frame_navigation) {
    context.site_for_cookies = net::SiteForCookies::FromUrl(url);
    context.top_frame_origin = url::Origin::Create(url);
  }
  if (context.initiator && !context.initiator->IsSameOriginWith(url)) {
    context.cross_origin = true;
  }

  std::string headers;
  if (MayUseCookies(context)) {
    net::CookieOptions options;
    options.set_include_httponly();
    options.set_same_site_cookie_context(
        net::cookie_util::ComputeSameSiteContextForRequest(
            method, context.url_chain, context.site_for_cookies,
            context.initiator, context.main_frame_navigation,
            /*force_ignore_site_for_cookies=*/false,
            /*ignore_unsafe_method_for_same_site_lax=*/false));
    const net::CookieAccessResultList cookies = Jar::Get().List(
        url, options,
        PartitionKeyFor(url, context.site_for_cookies, context.top_frame_origin,
                        context.main_frame_navigation));
    if (!cookies.empty()) {
      headers +=
          "Cookie: " + net::CanonicalCookie::BuildCookieLine(cookies) + "\n";
    }
  }
  // Not Blink's "about:client", which stands for one not worked out.
  if (context.referrer.SchemeIsHTTPOrHTTPS()) {
    headers += "Referer: " + context.referrer.spec() + "\n";
  }
  if (std::optional<std::string> origin = OriginHeader(context, url)) {
    headers += "Origin: " + *origin + "\n";
  }
  return headers;
}

void HandleHopResponse(RequestContext& context,
                       int status,
                       const HeaderList& headers) {
  if (context.url_chain.empty()) {
    return;
  }
  const GURL url = context.url_chain.back();
  std::optional<base::Time> server_time;
  for (const auto& [name, value] : headers) {
    if (base::EqualsCaseInsensitiveASCII(name, "date")) {
      base::Time time;
      if (base::Time::FromString(value.c_str(), &time)) {
        server_time = time;
      }
    } else if (status >= 300 && status < 400 &&
               base::EqualsCaseInsensitiveASCII(name, "referrer-policy")) {
      if (std::optional<net::ReferrerPolicy> policy =
              net::ReferrerPolicyFromHeader(value)) {
        context.referrer_policy = *policy;
      }
    }
  }
  if (!MayUseCookies(context)) {
    return;
  }
  net::CookieOptions options;
  options.set_include_httponly();
  options.set_same_site_cookie_context(
      net::cookie_util::ComputeSameSiteContextForResponse(
          context.url_chain, context.site_for_cookies, context.initiator,
          context.main_frame_navigation,
          /*force_ignore_site_for_cookies=*/false));
  const std::optional<net::CookiePartitionKey> key =
      PartitionKeyFor(url, context.site_for_cookies, context.top_frame_origin,
                      context.main_frame_navigation);
  for (const auto& [name, value] : headers) {
    if (!base::EqualsCaseInsensitiveASCII(name, "set-cookie")) {
      continue;
    }
    net::CookieInclusionStatus inclusion;
    std::unique_ptr<net::CanonicalCookie> cookie = net::CanonicalCookie::Create(
        url, value, base::Time::Now(), server_time, key,
        net::CookieSourceType::kHTTP, &inclusion);
    if (cookie && inclusion.IsInclude()) {
      Jar::Get().Set(std::move(cookie), url, options);
    }
  }
}

void InitializeCookies() {
  blink::SetManganeseSetCookieHandler(&OnDocumentCookieSet);
  blink::GetEmptyBrowserInterfaceBroker().SetBinderForTesting(
      network::mojom::RestrictedCookieManager::Name_,
      base::BindRepeating(&BindRestrictedCookieManager));
}

}  // namespace manganese

extern "C" {

// The persistent cookies the host saved, before anything is loaded.
EMSCRIPTEN_KEEPALIVE void manganese_cookies_load(const char* json) {
  manganese::Jar::Get().Load(json);
}

EMSCRIPTEN_KEEPALIVE void manganese_cookies_clear() {
  manganese::Jar::Get().Clear();
}

// The cookies for `url` as JSON. With `remove`, the fields of some of them as
// JSON, those go first.
EMSCRIPTEN_KEEPALIVE const char* manganese_cookies_for(const char* url,
                                                       const char* remove) {
  static base::NoDestructor<std::string> json;
  if (*remove) {
    const std::optional<base::DictValue> filter =
        base::JSONReader::ReadDict(remove, base::JSON_PARSE_RFC);
    if (filter) {
      manganese::Jar::Get().Remove(GURL(url), *filter);
    }
  }
  *json = base::WriteJson(manganese::Jar::Get().Describe(GURL(url)))
              .value_or("[]");
  return json->c_str();
}

EMSCRIPTEN_KEEPALIVE void manganese_cookies_clear_site(const char* origin) {
  manganese::Jar::Get().Clear(GURL(origin));
}

}  // extern "C"
