// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Sites' notifications, which the host shows as its own. A browser process would
// keep what is shown and tell the page or its service worker of clicks.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_NOTIFICATIONS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_NOTIFICATIONS_H_

#include "third_party/blink/renderer/manganese/interface_binder.h"
#include "third_party/blink/renderer/manganese/site.h"

namespace manganese {

// Binds blink.mojom.NotificationService for a page or worker of `site`.
InterfaceBinder NotificationBinderFor(const Site& site);

// Who is asked about for its notifications: "null", which is never allowed, for
// a frame of another site than the one in the address bar.
std::string NotifyingOrigin(const Site& site);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_NOTIFICATIONS_H_
