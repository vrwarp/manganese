// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/notifications.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>

#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_writer.h"
#include "base/no_destructor.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "base/values.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/common/notifications/notification_resources.h"
#include "third_party/blink/public/common/notifications/platform_notification_data.h"
#include "third_party/blink/public/mojom/notifications/notification.mojom.h"
#include "third_party/blink/public/mojom/notifications/notification_service.mojom.h"
#include "third_party/blink/renderer/manganese/service_workers.h"
#include "third_party/blink/renderer/manganese/site_permissions.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkImageInfo.h"

// Shows one, in place of what had that id. `json` is an object with its text and
// options; the icon is RGBA, or empty. The host reports with
// manganese_notification_event().
EM_JS_DEPS(manganese_notifications, "$UTF8ToString");
EM_JS(void,
      manganese_js_notify,
      (int id, const char* json, const uint8_t* icon, int width, int height),
      {
        const host = Module["host"];
        if (host && host["notify"]) {
          const start = icon >>> 0;
          host["notify"](id, UTF8ToString(json),
                         HEAPU8.slice(start, start + width * height * 4),
                         width, height);
        }
      });
EM_JS(void, manganese_js_close_notification, (int id), {
  const host = Module["host"];
  if (host && host["closeNotification"]) {
    host["closeNotification"](id);
  }
});

namespace manganese {

namespace {

namespace mojom = blink::mojom;

using Shown =
    base::OnceCallback<void(mojom::PersistentNotificationError error)>;

struct Notification {
  std::string origin;
  // Of a page, which listens, and has a name for it.
  std::string token;
  mojo::Remote<mojom::NonPersistentNotificationListener> listener;
  // Or else of a service worker.
  std::optional<int64_t> registration;
  Shown shown;
  blink::PlatformNotificationData data;
};

std::map<int, Notification>& Notifications() {
  static base::NoDestructor<std::map<int, Notification>> notifications;
  return *notifications;
}

int NextId() {
  static int last = 0;
  return ++last;
}

void Forget(int id) {
  auto node = Notifications().extract(id);
  if (node.empty()) {
    return;
  }
  Notification& gone = node.mapped();
  if (gone.shown) {
    std::move(gone.shown).Run(mojom::PersistentNotificationError::NONE);
  }
  if (gone.listener) {
    gone.listener->OnClose(base::DoNothing());
    // Not before that has arrived.
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(
            [](mojo::Remote<mojom::NonPersistentNotificationListener>) {},
            std::move(gone.listener)),
        base::Seconds(5));
  }
}

// `page`: where the host goes for a click that nobody here knows of any more.
void Show(int id,
          const std::string& page,
          const blink::NotificationResources& resources) {
  const Notification& one = Notifications().at(id);
  base::DictValue json;
  json.Set("title", base::UTF16ToUTF8(one.data.title));
  json.Set("body", base::UTF16ToUTF8(one.data.body));
  json.Set("lang", one.data.lang);
  json.Set("dir",
           one.data.direction == mojom::NotificationDirection::LEFT_TO_RIGHT
               ? "ltr"
           : one.data.direction == mojom::NotificationDirection::RIGHT_TO_LEFT
               ? "rtl"
               : "auto");
  json.Set("timestamp", one.data.timestamp.InMillisecondsFSinceUnixEpoch());
  json.Set("renotify", one.data.renotify);
  json.Set("silent", one.data.silent);
  json.Set("requireInteraction", one.data.require_interaction);
  json.Set("origin", one.origin);
  json.Set("page", page);
  base::ListValue actions;
  for (const auto& action : one.data.actions) {
    actions.Append(base::UTF16ToUTF8(action->title));
  }
  json.Set("actions", std::move(actions));
  const SkBitmap& icon = resources.notification_icon;
  const SkImageInfo info =
      SkImageInfo::Make(icon.width(), icon.height(), kRGBA_8888_SkColorType,
                        kUnpremul_SkAlphaType);
  std::vector<uint8_t> pixels(icon.empty() ? 0 : info.computeMinByteSize());
  const bool has_icon =
      !pixels.empty() &&
      icon.readPixels(info, pixels.data(), info.minRowBytes(), 0, 0);
  manganese_js_notify(id, base::WriteJson(json).value_or("{}").c_str(),
                      pixels.data(), has_icon ? icon.width() : 0,
                      has_icon ? icon.height() : 0);
}

class NotificationService final : public mojom::NotificationService {
 public:
  explicit NotificationService(const std::string& origin) : origin_(origin) {}

  void GetPermissionStatus(GetPermissionStatusCallback callback) override {
    std::move(callback).Run(
        StatusFor(origin_, SitePermission::kNotifications));
  }

  void DisplayNonPersistentNotification(
      const std::string& token,
      const blink::PlatformNotificationData& data,
      const blink::NotificationResources& resources,
      mojo::PendingRemote<mojom::NonPersistentNotificationListener> listener)
      override {
    if (!SiteAllows(origin_, SitePermission::kNotifications)) {
      return;
    }
    int id = 0;
    for (const auto& [known, one] : Notifications()) {
      if (one.origin == origin_ && !one.registration && one.token == token) {
        id = known;
      }
    }
    if (id) {
      Forget(id);
    } else {
      id = NextId();
    }
    Notification& one = Notifications()[id];
    one.origin = origin_;
    one.token = token;
    one.listener.Bind(std::move(listener));
    one.data = data;
    Show(id, origin_ + "/", resources);
  }

  void CloseNonPersistentNotification(const std::string& token) override {
    for (const auto& [id, one] : Notifications()) {
      if (one.origin == origin_ && !one.registration && one.token == token) {
        manganese_js_close_notification(id);
        Forget(id);
        return;
      }
    }
  }

  void DisplayPersistentNotification(
      int64_t registration,
      const blink::PlatformNotificationData& data,
      const blink::NotificationResources& resources,
      DisplayPersistentNotificationCallback callback) override {
    if (!SiteAllows(origin_, SitePermission::kNotifications)) {
      std::move(callback).Run(
          mojom::PersistentNotificationError::PERMISSION_DENIED);
      return;
    }
    const std::string scope = ServiceWorkerScope(registration, origin_);
    if (scope.empty()) {
      std::move(callback).Run(
          mojom::PersistentNotificationError::NOTIFICATION_SERVICE_NOT_FOUND);
      return;
    }
    int id = 0;
    if (!data.tag.empty()) {
      for (const auto& [known, one] : Notifications()) {
        if (one.origin == origin_ && one.registration &&
            one.data.tag == data.tag) {
          id = known;
        }
      }
    }
    if (id) {
      Forget(id);
    } else {
      id = NextId();
    }
    Notification& one = Notifications()[id];
    one.origin = origin_;
    one.registration = registration;
    one.shown = std::move(callback);
    one.data = data;
    Show(id, scope, resources);
  }

  void ClosePersistentNotification(const std::string& name) override {
    int id = 0;
    if (!base::StringToInt(name, &id)) {
      return;
    }
    const auto it = Notifications().find(id);
    if (it != Notifications().end() && it->second.origin == origin_ &&
        it->second.registration) {
      manganese_js_close_notification(id);
      Forget(id);
    }
  }

  void GetNotifications(int64_t registration,
                        const std::string& tag,
                        bool include_triggered,
                        GetNotificationsCallback callback) override {
    std::vector<std::string> ids;
    std::vector<blink::PlatformNotificationData> datas;
    for (const auto& [id, one] : Notifications()) {
      if (one.origin == origin_ && one.registration == registration &&
          (tag.empty() || one.data.tag == tag)) {
        ids.push_back(base::NumberToString(id));
        datas.push_back(one.data);
      }
    }
    std::move(callback).Run(std::move(ids), std::move(datas));
  }

 private:
  const std::string origin_;
};

}  // namespace

std::string NotifyingOrigin(const Site& site) {
  return site.origin && site.origin->ToString().Utf8() == site.asking
             ? site.asking
             : "null";
}

InterfaceBinder NotificationBinderFor(const Site& site) {
  return base::BindRepeating(
      [](const std::string& origin,
         const scoped_refptr<base::SingleThreadTaskRunner>& runner,
         mojo::GenericPendingReceiver& receiver) {
        auto service = receiver.As<mojom::NotificationService>();
        if (!service) {
          return false;
        }
        mojo::MakeSelfOwnedReceiver(
            std::make_unique<NotificationService>(origin), std::move(service),
            runner);
        return true;
      },
      NotifyingOrigin(site), base::SingleThreadTaskRunner::GetCurrentDefault());
}

}  // namespace manganese

extern "C" {

// What came of the notification `id`, `kind`: 0 that it is shown, 1 a click, on
// its button `action` if that is not -1, 2 that it was closed, and 3 that the
// host could not show it. Returns whether it is still known, and by someone who
// can be told.
EMSCRIPTEN_KEEPALIVE int manganese_notification_event(int id,
                                                      int kind,
                                                      int action) {
  using manganese::Notifications;
  const auto it = Notifications().find(id);
  if (it == Notifications().end()) {
    return 0;
  }
  manganese::Notification& one = it->second;
  const bool told =
      one.registration || (one.listener && one.listener.is_connected());
  switch (kind) {
    case 0:
      if (one.shown) {
        std::move(one.shown)
            .Run(blink::mojom::PersistentNotificationError::NONE);
      } else if (one.listener) {
        one.listener->OnShow();
      }
      break;
    case 1:
      if (one.registration) {
        return manganese::TellServiceWorkerOfNotification(
            *one.registration, base::NumberToString(id), one.data, action);
      }
      if (told) {
        one.listener->OnClick(base::DoNothing());
      }
      break;
    case 2:
      if (one.registration) {
        manganese::TellServiceWorkerOfNotification(
            *one.registration, base::NumberToString(id), one.data,
            std::nullopt);
      }
      manganese::Forget(id);
      break;
    case 3:
      if (one.shown) {
        std::move(one.shown)
            .Run(blink::mojom::PersistentNotificationError::PERMISSION_DENIED);
      }
      manganese::Forget(id);
      break;
  }
  return told;
}

}  // extern "C"
