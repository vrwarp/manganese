// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What the user has allowed each origin to do. The host page keeps the answers
// and tells the engine, which needs them at once when a page asks.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SITE_PERMISSIONS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SITE_PERMISSIONS_H_

#include <string>

namespace manganese {

enum class SitePermission { kPopups };

// `origin` is a serialized origin. Opaque ones ("null") are never allowed.
bool SiteAllows(const std::string& origin, SitePermission permission);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SITE_PERMISSIONS_H_
