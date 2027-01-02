// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What the user lets each site do. The host keeps the answers, which it shows
// and changes in its site settings, and hands them to the engine.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SITE_PERMISSIONS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SITE_PERMISSIONS_H_

#include <string>

#include "base/callback_list.h"
#include "base/functional/callback.h"
#include "third_party/blink/public/mojom/permissions/permission_status.mojom-shared.h"

namespace blink {
class ExecutionContext;
}

namespace manganese {

enum class SitePermission { kPopups, kLocation, kNotifications };
enum class SiteAnswer { kNone, kAllow, kBlock };

// `origin` is a serialized origin. Opaque ones ("null") are never allowed.
SiteAnswer AnswerFor(const std::string& origin, SitePermission permission);
bool SiteAllows(const std::string& origin, SitePermission permission);
// The same answer, as Blink has it.
blink::mojom::PermissionStatus StatusFor(const std::string& origin,
                                         SitePermission permission);

// Runs `callback` with whether the site may, once the user has answered if they
// have not before. Without an answer it may not, this time.
void AskForSite(const std::string& origin,
                SitePermission permission,
                base::OnceCallback<void(bool)> callback);

// Runs `changed` whenever the user changes an answer, while the result exists.
base::CallbackListSubscription ObserveSiteAnswers(
    base::RepeatingClosure changed);

// Who is asked about for a document: the site in the address bar, which is the
// one that lets frames within it ask.
std::string AskingOrigin(blink::ExecutionContext* context);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SITE_PERMISSIONS_H_
