// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/site.h"

#include "third_party/blink/renderer/core/execution_context/execution_context.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/manganese/site_permissions.h"
#include "third_party/blink/renderer/platform/storage/blink_storage_key.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"

namespace manganese {

Site::Site() = default;
Site::Site(const Site&) = default;
Site& Site::operator=(const Site&) = default;
Site::~Site() = default;

Site Site::Of(blink::ExecutionContext* context) {
  Site site;
  site.origin = context->GetSecurityOrigin()->IsolatedCopy();
  site.asking = AskingOrigin(context);
  if (auto* window = blink::DynamicTo<blink::LocalDOMWindow>(context)) {
    const blink::BlinkStorageKey& key = window->GetStorageKey();
    if (key.IsThirdPartyContext()) {
      site.partition = key.ToDebugString().Utf8();
    }
  }
  return site;
}

}  // namespace manganese
