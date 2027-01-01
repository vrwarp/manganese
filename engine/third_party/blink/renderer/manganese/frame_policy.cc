// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/frame_policy.h"

#include <utility>

#include "base/memory/ref_counted.h"
#include "base/strings/string_util.h"
#include "net/base/schemeful_site.h"
#include "net/http/http_response_headers.h"
#include "services/network/public/cpp/content_security_policy/content_security_policy.h"
#include "services/network/public/cpp/content_security_policy/csp_context.h"
#include "services/network/public/cpp/web_sandbox_flags.h"
#include "services/network/public/cpp/x_frame_options_parser.h"
#include "services/network/public/mojom/content_security_policy.mojom.h"
#include "services/network/public/mojom/web_sandbox_flags.mojom-shared.h"
#include "services/network/public/mojom/x_frame_options.mojom.h"
#include "third_party/blink/public/common/frame/frame_policy.h"
#include "third_party/blink/public/common/storage_key/storage_key.h"
#include "third_party/blink/public/mojom/frame/policy_container.mojom-blink.h"
#include "third_party/blink/public/platform/web_security_origin.h"
#include "third_party/blink/public/platform/web_url_request.h"
#include "third_party/blink/public/web/web_console_message.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_navigation_params.h"
#include "third_party/blink/renderer/core/frame/csp/content_security_policy.h"
#include "third_party/blink/renderer/core/frame/frame_owner.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/policy_container.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/loader/mixed_content_checker.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"
#include "third_party/blink/renderer/platform/loader/fetch/integrity_metadata.h"
#include "third_party/blink/renderer/platform/loader/fetch/policy_container_utils.h"
#include "third_party/blink/renderer/platform/loader/fetch/resource_request.h"
#include "third_party/blink/renderer/platform/network/http_parsers.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace manganese {

namespace {

using network::mojom::WebSandboxFlags;

// Blink's copy of the flags has the same values.
template <typename Flags>
WebSandboxFlags Public(Flags flags) {
  return static_cast<WebSandboxFlags>(flags);
}

blink::LocalFrame* CoreFrame(blink::WebLocalFrame* frame) {
  return blink::To<blink::WebLocalFrameImpl>(frame)->GetFrame();
}

blink::LocalFrame* ParentOf(blink::LocalFrame* frame) {
  return blink::DynamicTo<blink::LocalFrame>(frame->Tree().Parent());
}

const blink::SecurityOrigin* OriginOf(blink::LocalFrame* frame) {
  return frame->DomWindow()->GetSecurityOrigin();
}

blink::WebPolicyContainerPolicies PoliciesOf(blink::LocalDOMWindow* window) {
  blink::WebPolicyContainerPolicies policies =
      blink::ToWebPolicyContainerPolicies(
          window->GetPolicyContainer()->GetPolicies());
  // The window's policy also holds what <meta> elements added.
  policies.content_security_policies.clear();
  for (const auto& policy :
       window->GetContentSecurityPolicy()->GetParsedPolicies()) {
    policies.content_security_policies.push_back(
        blink::ToWebContentSecurityPolicy(*policy));
  }
  policies.referrer_policy = window->GetReferrerPolicy();
  // A sandbox comes from the frame and from headers, not from whoever asks.
  policies.sandbox_flags = WebSandboxFlags::kNone;
  return policies;
}

std::unique_ptr<blink::WebPolicyContainer> Container(
    blink::WebPolicyContainerPolicies policies) {
  mojo::AssociatedRemote<blink::mojom::blink::PolicyContainerHost> host;
  std::ignore = host.BindNewEndpointAndPassDedicatedReceiver();
  return std::make_unique<blink::WebPolicyContainer>(std::move(policies),
                                                     host.Unbind());
}

std::vector<const std::string*> Values(const HostResponse& response,
                                       std::string_view name) {
  std::vector<const std::string*> values;
  for (const auto& [key, value] : response.headers) {
    if (base::EqualsCaseInsensitiveASCII(key, name)) {
      values.push_back(&value);
    }
  }
  return values;
}

void Refuse(blink::LocalFrame* parent, const std::string& why) {
  if (auto* web_frame = blink::WebLocalFrameImpl::FromFrame(parent)) {
    web_frame->AddMessageToConsole(
        blink::WebConsoleMessage(blink::mojom::ConsoleMessageLevel::kError,
                                 blink::WebString::FromUtf8(why)));
  }
}

// The response's frame-ancestors policies, checked against each ancestor, as
// content's AncestorThrottle does.
class AncestorsContext final : public network::CSPContext {
 public:
  void ReportContentSecurityPolicyViolation(
      network::mojom::CSPViolationPtr violation) override {
    message = violation->console_message;
  }
  std::string message;
};

}  // namespace

NavigationSource::NavigationSource() = default;
NavigationSource::NavigationSource(const NavigationSource&) = default;
NavigationSource& NavigationSource::operator=(const NavigationSource&) = default;
NavigationSource::~NavigationSource() = default;

NavigationSource SourceOf(blink::WebLocalFrame* target,
                          const blink::WebNavigationInfo& info) {
  NavigationSource source;
  if (!info.url_request.RequestorOrigin().IsNull()) {
    source.initiator_origin = info.url_request.RequestorOrigin().Get();
  }
  const GURL referrer(info.url_request.ReferrerString().Utf8());
  if (referrer.SchemeIsHTTPOrHTTPS()) {
    source.referrer = referrer.spec();
  }
  source.may_download = !info.initiator_frame_has_download_sandbox_flag;

  // about:srcdoc takes its parent's, whoever set the attribute.
  blink::LocalFrame* initiator = nullptr;
  if (blink::KURL(info.url_request.Url()).IsAboutSrcdocUrl()) {
    initiator = ParentOf(CoreFrame(target));
  } else if (info.initiator_frame_token) {
    initiator =
        blink::LocalFrame::FromFrameToken(*info.initiator_frame_token);
  }
  if (initiator && initiator->DomWindow()) {
    source.initiator_policies = PoliciesOf(initiator->DomWindow());
  }
  return source;
}

std::unique_ptr<blink::WebPolicyContainer> InheritedPolicies(
    blink::WebLocalFrame* opener) {
  return Container(PoliciesOf(CoreFrame(opener)->DomWindow()));
}

bool MayRequestInFrame(blink::WebLocalFrame* frame,
                       const NavigationSource& source,
                       const blink::KURL& url,
                       const blink::KURL* before_redirects) {
  blink::LocalFrame* parent = ParentOf(CoreFrame(frame));
  if (!parent || url.ProtocolIsAbout()) {
    return true;
  }
  if (!parent->DomWindow()->GetContentSecurityPolicy()->AllowRequest(
          blink::mojom::blink::RequestContextType::IFRAME,
          network::mojom::RequestDestination::kIframe,
          network::mojom::RequestMode::kNavigate, url, blink::String(),
          blink::IntegrityMetadataSet(), blink::kNotParserInserted,
          before_redirects ? *before_redirects : url,
          before_redirects ? blink::RedirectStatus::kFollowedRedirect
                           : blink::RedirectStatus::kNoRedirect)) {
    return false;
  }
  // Storage is partitioned, so one origin's blobs are not another's to show.
  if (url.ProtocolIs("blob") && source.initiator_origin &&
      !blink::SecurityOrigin::Create(url)->IsSameOriginWith(
          source.initiator_origin.get())) {
    Refuse(parent, "Refused to load another origin's blob: URL in a frame.");
    return false;
  }
  for (blink::LocalFrame* ancestor = parent; ancestor;
       ancestor = ParentOf(ancestor)) {
    if (blink::MixedContentChecker::IsMixedContent(OriginOf(ancestor), url)) {
      Refuse(parent,
             "Mixed Content: refused to load the insecure frame '" +
                 url.GetString().Utf8() + "' in a secure page.");
      return false;
    }
  }
  return true;
}

bool MayShowInFrame(blink::WebLocalFrame* frame, const HostResponse& response) {
  blink::LocalFrame* parent = ParentOf(CoreFrame(frame));
  if (!parent) {
    return true;
  }
  std::vector<network::mojom::ContentSecurityPolicyPtr> policies;
  for (const std::string* value :
       Values(response, "content-security-policy")) {
    for (auto& policy : network::ParseContentSecurityPolicies(
             *value, network::mojom::ContentSecurityPolicyType::kEnforce,
             network::mojom::ContentSecurityPolicySource::kHTTP,
             response.url)) {
      policies.push_back(std::move(policy));
    }
  }
  bool has_frame_ancestors = false;
  for (const auto& policy : policies) {
    has_frame_ancestors |= policy->directives.contains(
        network::mojom::CSPDirectiveName::FrameAncestors);
  }
  const std::string url = response.url.spec();
  if (has_frame_ancestors) {
    // frame-ancestors takes the place of X-Frame-Options.
    for (blink::LocalFrame* ancestor = parent; ancestor;
         ancestor = ParentOf(ancestor)) {
      AncestorsContext context;
      const GURL ancestor_url =
          OriginOf(ancestor)->ToUrlOrigin().GetURL();
      if (!context
               .IsAllowedByCsp(
                   policies, network::mojom::CSPDirectiveName::FrameAncestors,
                   ancestor_url, response.url, /*has_followed_redirect=*/false,
                   network::mojom::SourceLocation::New(),
                   network::CSPContext::CHECK_ENFORCED_CSP,
                   /*is_opaque_fenced_frame=*/false)) {
        Refuse(parent, "Refused to frame '" + url +
                           "' because an ancestor violates its "
                           "frame-ancestors policy.");
        return false;
      }
    }
    return true;
  }
  auto headers = base::MakeRefCounted<net::HttpResponseHeaders>("HTTP/1.1 200");
  for (const std::string* value : Values(response, "x-frame-options")) {
    headers->AddHeader("X-Frame-Options", *value);
  }
  using Value = network::mojom::XFrameOptionsValue;
  switch (network::ParseXFrameOptions(*headers)) {
    case Value::kNone:
    case Value::kAllowAll:
    case Value::kInvalid:
      return true;
    case Value::kDeny:
    case Value::kConflict:
      break;
    case Value::kSameOrigin: {
      const url::Origin origin = url::Origin::Create(response.url);
      bool same = true;
      for (blink::LocalFrame* ancestor = parent; ancestor;
           ancestor = ParentOf(ancestor)) {
        same &= OriginOf(ancestor)->ToUrlOrigin().IsSameOriginWith(origin);
      }
      if (same) {
        return true;
      }
      break;
    }
  }
  Refuse(parent, "Refused to display '" + url +
                     "' in a frame because of its X-Frame-Options header.");
  return false;
}

void PrepareCommit(blink::WebLocalFrame* frame,
                   const NavigationSource& source,
                   const HostResponse* response,
                   bool blocked,
                   blink::WebNavigationParams* params) {
  blink::LocalFrame* local_frame = CoreFrame(frame);
  blink::LocalFrame* parent = ParentOf(local_frame);
  const blink::KURL url = params->url;

  blink::WebPolicyContainerPolicies policies;
  if (!response && !blocked) {
    policies = source.initiator_policies;
  }
  if (response) {
    for (const auto& [name, value] : response->headers) {
      const bool report = base::EqualsCaseInsensitiveASCII(
          name, "content-security-policy-report-only");
      if (!report && !base::EqualsCaseInsensitiveASCII(
                         name, "content-security-policy")) {
        continue;
      }
      for (const auto& policy : blink::ParseContentSecurityPolicies(
               blink::String::FromUtf8(value),
               report ? network::mojom::blink::ContentSecurityPolicyType::kReport
                      : network::mojom::blink::ContentSecurityPolicyType::
                            kEnforce,
               network::mojom::blink::ContentSecurityPolicySource::kHTTP, url)) {
        if (!report) {
          policies.sandbox_flags =
              policies.sandbox_flags | Public(policy->sandbox);
        }
        policies.content_security_policies.push_back(
            blink::ToWebContentSecurityPolicy(*policy));
      }
    }
  }

  // The frame's sandbox attribute, and everything its parent is held to.
  blink::FramePolicy frame_policy;
  if (blink::FrameOwner* owner = local_frame->Owner()) {
    frame_policy = owner->GetFramePolicy();
  }
  if (parent) {
    policies.sandbox_flags =
        policies.sandbox_flags | frame_policy.sandbox_flags |
        Public(parent->DomWindow()->GetSandboxFlags());
  }
  // A window that a sandboxed document opened stays sandboxed, unless it was
  // allowed to escape.
  if (!parent) {
    policies.sandbox_flags =
        policies.sandbox_flags | Public(local_frame->OpenerSandboxFlags());
  }
  frame_policy.sandbox_flags = policies.sandbox_flags;
  params->frame_policy = frame_policy;

  // The origin the document will have. DocumentLoader works most of it out, but
  // only a browser knows who asked for about:blank, and wants a sandboxed
  // document's origin handed to it.
  const blink::SecurityOrigin* initiator = source.initiator_origin.get();
  const bool srcdoc = url.IsAboutSrcdocUrl();
  const bool blank = !srcdoc && (url.IsEmpty() || url.IsAboutBlankUrl());
  scoped_refptr<blink::SecurityOrigin> origin;
  bool decided = false;
  if (blocked) {
    origin = blink::SecurityOrigin::CreateUniqueOpaque();
    decided = true;
  } else {
    if (srcdoc && parent) {
      origin = OriginOf(parent)->IsolatedCopy();
    } else if (blank && initiator) {
      origin = initiator->IsolatedCopy();
      decided = true;
    } else {
      origin = blink::SecurityOrigin::CreateWithReferenceOrigin(url, initiator);
    }
    if ((policies.sandbox_flags & WebSandboxFlags::kOrigin) !=
        WebSandboxFlags::kNone) {
      origin = origin->DeriveNewOpaqueOrigin();
      decided = true;
    }
  }
  if (decided) {
    params->origin_to_commit = blink::WebSecurityOrigin(origin);
  }

  const url::Origin storage_origin = origin->ToUrlOrigin();
  if (!parent) {
    params->storage_key = blink::StorageKey::CreateFirstParty(storage_origin);
  } else {
    blink::LocalFrame* top = parent;
    while (ParentOf(top)) {
      top = ParentOf(top);
    }
    const url::Origin top_origin = OriginOf(top)->ToUrlOrigin();
    const net::SchemefulSite top_site(top_origin);
    bool same_site = !top_origin.opaque() &&
                     top_site.IsSameSiteWith(storage_origin);
    for (blink::LocalFrame* ancestor = parent; ancestor != top;
         ancestor = ParentOf(ancestor)) {
      same_site &= top_site.IsSameSiteWith(
          OriginOf(ancestor)->ToUrlOrigin());
    }
    params->storage_key = blink::StorageKey::Create(
        storage_origin, top_site,
        same_site ? blink::mojom::AncestorChainBit::kSameSite
                  : blink::mojom::AncestorChainBit::kCrossSite);
    // Only a subframe of the top's own origin may navigate it unasked.
    policies.can_navigate_top_without_user_gesture &=
        OriginOf(top)->IsSameOriginWith(origin.get()) &&
        parent->DomWindow()
            ->GetPolicyContainer()
            ->GetPolicies()
            .can_navigate_top_without_user_gesture;
  }

  params->policy_container = Container(std::move(policies));
}

}  // namespace manganese
