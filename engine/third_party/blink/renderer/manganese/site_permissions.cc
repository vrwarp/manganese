// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/site_permissions.h"

#include <emscripten/emscripten.h>

#include <set>
#include <string_view>
#include <utility>

#include "base/no_destructor.h"

namespace manganese {

namespace {

using Allowed = std::set<std::pair<std::string, SitePermission>>;

Allowed& AllowedPermissions() {
  static base::NoDestructor<Allowed> allowed;
  return *allowed;
}

}  // namespace

bool SiteAllows(const std::string& origin, SitePermission permission) {
  return origin != "null" &&
         AllowedPermissions().contains({origin, permission});
}

}  // namespace manganese

extern "C" {

// The host's answer for an origin: `name` is a permission's ("popups").
EMSCRIPTEN_KEEPALIVE void manganese_set_permission(const char* origin,
                                                   const char* name,
                                                   int allowed) {
  if (std::string_view(name) != "popups") {
    return;
  }
  const std::pair<std::string, manganese::SitePermission> entry(
      origin, manganese::SitePermission::kPopups);
  if (allowed) {
    manganese::AllowedPermissions().insert(entry);
  } else {
    manganese::AllowedPermissions().erase(entry);
  }
}

}  // extern "C"
