// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/site_permissions.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>

#include <map>
#include <optional>
#include <string_view>
#include <utility>

#include "base/no_destructor.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"

// Has the host ask the user, who answers with manganese_permission_answer(). It
// saves the answer, and says so with manganese_set_permission() first.
EM_JS_DEPS(manganese_permissions, "$UTF8ToString");
EM_JS(int,
      manganese_js_ask_permission,
      (int id, const char* origin, const char* name),
      {
        const host = Module["host"];
        if (!host || !host["askPermission"]) {
          return 0;
        }
        host["askPermission"](id, UTF8ToString(origin), UTF8ToString(name));
        return 1;
      });

namespace manganese {

namespace {

using Answers = std::map<std::pair<std::string, SitePermission>, SiteAnswer>;

Answers& KnownAnswers() {
  static base::NoDestructor<Answers> answers;
  return *answers;
}

std::map<int, base::OnceCallback<void(bool)>>& Asked() {
  static base::NoDestructor<std::map<int, base::OnceCallback<void(bool)>>>
      asked;
  return *asked;
}

base::RepeatingClosureList& Observers() {
  static base::NoDestructor<base::RepeatingClosureList> observers;
  return *observers;
}

const char* NameOf(SitePermission permission) {
  switch (permission) {
    case SitePermission::kPopups:
      return "popups";
    case SitePermission::kLocation:
      return "location";
    case SitePermission::kNotifications:
      return "notifications";
  }
}

std::optional<SitePermission> PermissionNamed(std::string_view name) {
  for (SitePermission permission :
       {SitePermission::kPopups, SitePermission::kLocation,
        SitePermission::kNotifications}) {
    if (name == NameOf(permission)) {
      return permission;
    }
  }
  return std::nullopt;
}

}  // namespace

SiteAnswer AnswerFor(const std::string& origin, SitePermission permission) {
  if (origin == "null") {
    return SiteAnswer::kBlock;
  }
  const auto it = KnownAnswers().find({origin, permission});
  return it == KnownAnswers().end() ? SiteAnswer::kNone : it->second;
}

bool SiteAllows(const std::string& origin, SitePermission permission) {
  return AnswerFor(origin, permission) == SiteAnswer::kAllow;
}

blink::mojom::PermissionStatus StatusFor(const std::string& origin,
                                         SitePermission permission) {
  switch (AnswerFor(origin, permission)) {
    case SiteAnswer::kAllow:
      return blink::mojom::PermissionStatus::GRANTED;
    case SiteAnswer::kBlock:
      return blink::mojom::PermissionStatus::DENIED;
    case SiteAnswer::kNone:
      return blink::mojom::PermissionStatus::ASK;
  }
}

void AskForSite(const std::string& origin,
                SitePermission permission,
                base::OnceCallback<void(bool)> callback) {
  const SiteAnswer answer = AnswerFor(origin, permission);
  if (answer != SiteAnswer::kNone) {
    std::move(callback).Run(answer == SiteAnswer::kAllow);
    return;
  }
  static int next_id = 0;
  const int id = ++next_id;
  Asked().emplace(id, std::move(callback));
  if (!manganese_js_ask_permission(id, origin.c_str(), NameOf(permission))) {
    std::move(Asked().extract(id).mapped()).Run(false);
  }
}

base::CallbackListSubscription ObserveSiteAnswers(
    base::RepeatingClosure changed) {
  return Observers().Add(std::move(changed));
}

std::string AskingOrigin(blink::ExecutionContext* context) {
  auto* window = blink::DynamicTo<blink::LocalDOMWindow>(context);
  if (!window || !window->GetFrame()) {
    return "null";
  }
  const blink::SecurityContext* top =
      window->GetFrame()->Tree().Top().GetSecurityContext();
  return top && top->GetSecurityOrigin()
             ? top->GetSecurityOrigin()->ToString().Utf8()
             : "null";
}

}  // namespace manganese

extern "C" {

// What the user has answered for an origin: 1 to allow, -1 to block, and 0 for
// no answer. `name` is a permission's, as NameOf() has them.
EMSCRIPTEN_KEEPALIVE void manganese_set_permission(const char* origin,
                                                   const char* name,
                                                   int answer) {
  const std::optional<manganese::SitePermission> permission =
      manganese::PermissionNamed(name);
  if (!permission) {
    return;
  }
  const std::pair<std::string, manganese::SitePermission> key(origin,
                                                              *permission);
  if (answer) {
    manganese::KnownAnswers()[key] = answer > 0
                                         ? manganese::SiteAnswer::kAllow
                                         : manganese::SiteAnswer::kBlock;
  } else {
    manganese::KnownAnswers().erase(key);
  }
  manganese::Observers().Notify();
}

EMSCRIPTEN_KEEPALIVE void manganese_permission_answer(int id, int allowed) {
  auto node = manganese::Asked().extract(id);
  if (!node.empty()) {
    std::move(node.mapped()).Run(allowed);
  }
}

}  // extern "C"
