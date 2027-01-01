// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/browser_interfaces.h"

#include <emscripten/em_js.h>
#include <stdint.h>
#include <stdlib.h>

#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/memory/free_deleter.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/task/single_thread_task_runner.h"
#include "base/values.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver_set.h"
#include "mojo/public/cpp/bindings/remote_set.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/mojom/dom_storage/storage_area.mojom-blink.h"
#include "third_party/blink/public/mojom/permissions/permission.mojom-blink.h"
#include "third_party/blink/public/mojom/permissions/permission_status.mojom-blink.h"
#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/clipboard.h"
#include "third_party/blink/renderer/manganese/cookies.h"
#include "third_party/blink/renderer/manganese/downloads.h"
#include "third_party/blink/renderer/manganese/file_chooser.h"
#include "third_party/blink/renderer/manganese/indexed_db.h"
#include "third_party/blink/renderer/manganese/websocket.h"
#include "third_party/blink/renderer/platform/storage/blink_storage_key.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"

// Both host functions are optional. The loaded string is owned by the caller.
EM_JS_DEPS(manganese_storage, "$UTF8ToString,$stringToUTF8,$lengthBytesUTF8");
EM_JS(char*, manganese_js_storage_load, (const char* origin), {
  const host = Module["host"];
  if (!host || !host["storageLoad"]) {
    return 0;
  }
  const json = host["storageLoad"](UTF8ToString(origin));
  if (!json) {
    return 0;
  }
  const size = lengthBytesUTF8(json) + 1;
  const buffer = _malloc(size);
  stringToUTF8(json, buffer, size);
  return buffer;
});
EM_JS(void, manganese_js_storage_save, (const char* origin, const char* json), {
  const host = Module["host"];
  if (host && host["storageSave"]) {
    host["storageSave"](UTF8ToString(origin), UTF8ToString(json));
  }
});

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;

using Bytes = blink::Vector<uint8_t>;

scoped_refptr<base::SingleThreadTaskRunner>& MainTaskRunner() {
  static base::NoDestructor<scoped_refptr<base::SingleThreadTaskRunner>> runner;
  return *runner;
}

std::vector<uint8_t> ToStd(const Bytes& bytes) {
  const base::span<const uint8_t> span(bytes);
  return std::vector<uint8_t>(span.begin(), span.end());
}

Bytes ToBlink(const std::vector<uint8_t>& bytes) {
  Bytes result(static_cast<blink::wtf_size_t>(bytes.size()));
  base::span(result).copy_from(base::span(bytes));
  return result;
}

// One storage area: a key and value map in Blink's own byte encoding.
//
// Its receivers are on the calling thread. mojo dispatches a [Sync] request to
// such a receiver from inside the caller's wait, so GetAll() returns. That
// needs the receiver to be bound before the call, hence ProvideStorageAreas().
class StorageArea final : public mojom::StorageArea {
 public:
  // `persistent_name` is what the host stores the area under, or empty if the
  // area lasts only as long as the engine.
  explicit StorageArea(std::string persistent_name)
      : persistent_name_(std::move(persistent_name)) {
    Load();
  }

  mojo::PendingRemote<mojom::StorageArea> Connect() {
    mojo::PendingRemote<mojom::StorageArea> remote;
    receivers_.Add(this, remote.InitWithNewPipeAndPassReceiver(),
                   MainTaskRunner());
    return remote;
  }

  void CopyFrom(const StorageArea& other) { map_ = other.map_; }

  // Session storage observers must hear nothing of the client's own changes:
  // CachedStorageArea would apply them a second time.
  void set_notifies(bool notifies) { notifies_ = notifies; }

  // mojom::StorageArea:
  void AddObserver(
      mojo::PendingRemote<mojom::StorageAreaObserver> observer) override {
    observers_.Add(std::move(observer), MainTaskRunner());
  }

  // Every mutation is reported back, even one that changes nothing: the
  // client keeps it pending until it hears of it.
  void Put(const Bytes& key,
           const Bytes& value,
           const std::optional<Bytes>& client_old_value,
           mojom::StorageAreaSourcePtr source,
           PutCallback callback) override {
    std::vector<uint8_t> std_key = ToStd(key);
    std::optional<Bytes> old_value;
    if (auto it = map_.find(std_key); it != map_.end()) {
      old_value = ToBlink(it->second);
    }
    map_.insert_or_assign(std::move(std_key), ToStd(value));
    if (notifies_) {
      for (auto& observer : observers_) {
        observer->KeyChanged(key, value, old_value, source.Clone());
      }
    }
    ScheduleSave();
    std::move(callback).Run(true);
  }

  void Delete(const Bytes& key,
              const std::optional<Bytes>& client_old_value,
              mojom::StorageAreaSourcePtr source,
              DeleteCallback callback) override {
    std::optional<Bytes> old_value;
    if (auto it = map_.find(ToStd(key)); it != map_.end()) {
      old_value = ToBlink(it->second);
      map_.erase(it);
      ScheduleSave();
    }
    if (notifies_) {
      for (auto& observer : observers_) {
        observer->KeyDeleted(key, old_value, source.Clone());
      }
    }
    std::move(callback).Run();
  }

  void DeleteAll(
      mojom::StorageAreaSourcePtr source,
      mojo::PendingRemote<mojom::StorageAreaObserver> new_observer,
      DeleteAllCallback callback) override {
    if (new_observer) {
      AddObserver(std::move(new_observer));
    }
    const bool was_nonempty = !map_.empty();
    map_.clear();
    if (notifies_) {
      for (auto& observer : observers_) {
        observer->AllDeleted(was_nonempty, source.Clone());
      }
    }
    if (was_nonempty) {
      ScheduleSave();
    }
    std::move(callback).Run();
  }

  void GetAll(mojo::PendingRemote<mojom::StorageAreaObserver> new_observer,
              GetAllCallback callback) override {
    if (new_observer) {
      AddObserver(std::move(new_observer));
    }
    blink::Vector<mojom::KeyValuePtr> data;
    for (const auto& [key, value] : map_) {
      data.push_back(mojom::KeyValue::New(ToBlink(key), ToBlink(value)));
    }
    std::move(callback).Run(std::move(data));
  }

 private:
  // The host's JSON is an object from base64 keys to base64 values, which
  // keeps any UTF-16 string intact.
  void Load() {
    if (persistent_name_.empty()) {
      return;
    }
    std::unique_ptr<char, base::FreeDeleter> json(
        manganese_js_storage_load(persistent_name_.c_str()));
    if (!json) {
      return;
    }
    std::optional<base::DictValue> dict =
        base::JSONReader::ReadDict(json.get(), base::JSON_PARSE_RFC);
    if (!dict) {
      return;
    }
    for (const auto [key, value] : *dict) {
      if (!value.is_string()) {
        continue;
      }
      std::optional<std::vector<uint8_t>> key_bytes = base::Base64Decode(key);
      std::optional<std::vector<uint8_t>> value_bytes =
          base::Base64Decode(value.GetString());
      if (key_bytes && value_bytes) {
        map_.insert_or_assign(std::move(*key_bytes), std::move(*value_bytes));
      }
    }
  }

  // Saves once for all the mutations that are already queued.
  void ScheduleSave() {
    if (persistent_name_.empty() || save_pending_) {
      return;
    }
    save_pending_ = true;
    MainTaskRunner()->PostTask(
        FROM_HERE,
        base::BindOnce(&StorageArea::Save, weak_factory_.GetWeakPtr()));
  }

  void Save() {
    save_pending_ = false;
    base::DictValue dict;
    for (const auto& [key, value] : map_) {
      dict.Set(base::Base64Encode(key), base::Base64Encode(value));
    }
    if (std::optional<std::string> json = base::WriteJson(dict)) {
      manganese_js_storage_save(persistent_name_.c_str(), json->c_str());
    }
  }

  const std::string persistent_name_;
  std::map<std::vector<uint8_t>, std::vector<uint8_t>> map_;
  mojo::ReceiverSet<mojom::StorageArea> receivers_;
  mojo::RemoteSet<mojom::StorageAreaObserver> observers_;
  bool notifies_ = true;
  bool save_pending_ = false;
  base::WeakPtrFactory<StorageArea> weak_factory_{this};
};

using AreaMap = std::map<std::string, std::unique_ptr<StorageArea>>;

StorageArea& GetArea(AreaMap& areas, const std::string& name, bool persistent) {
  std::unique_ptr<StorageArea>& area = areas[name];
  if (!area) {
    area =
        std::make_unique<StorageArea>(persistent ? name : std::string());
    area->set_notifies(persistent);
  }
  return *area;
}

AreaMap& LocalAreas() {
  static base::NoDestructor<AreaMap> areas;
  return *areas;
}

// By session id, a space and the origin.
AreaMap& SessionAreas() {
  static base::NoDestructor<AreaMap> areas;
  return *areas;
}

// Only the clipboard can be granted (clipboard.h). Without an answer at all,
// promises from navigator.permissions and navigator.clipboard never settle.
class DenyingPermissionService final : public mojom::PermissionService {
 public:
  void HasPermission(mojom::PermissionDescriptorPtr permission,
                     HasPermissionCallback callback) override {
    mojom::PermissionStatus status;
    if (HasClipboardPermission(*permission, &status)) {
      std::move(callback).Run(
          mojom::PermissionStatusWithDetails::New(status, nullptr));
      return;
    }
    std::move(callback).Run(Denied());
  }
  void RegisterPageEmbeddedPermissionControl(
      blink::Vector<mojom::PermissionDescriptorPtr> permissions,
      mojom::EmbeddedPermissionRequestDescriptorPtr descriptor,
      mojo::PendingRemote<mojom::EmbeddedPermissionControlClient> client)
      override {}
  void RequestPageEmbeddedPermission(
      blink::Vector<mojom::PermissionDescriptorPtr> permissions,
      mojom::EmbeddedPermissionRequestDescriptorPtr descriptor,
      RequestPageEmbeddedPermissionCallback callback) override {
    std::move(callback).Run(
        mojom::EmbeddedPermissionControlResult::kDismissed);
  }
  void RequestPermission(mojom::PermissionDescriptorPtr permission,
                         RequestPermissionCallback callback) override {
    if (RequestClipboardPermission(*permission, &callback)) {
      return;
    }
    std::move(callback).Run(Denied());
  }
  void RequestPermissions(
      blink::Vector<mojom::PermissionDescriptorPtr> permissions,
      RequestPermissionsCallback callback) override {
    blink::Vector<mojom::PermissionStatusWithDetailsPtr> statuses;
    for (blink::wtf_size_t i = 0; i < permissions.size(); ++i) {
      statuses.push_back(Denied());
    }
    std::move(callback).Run(std::move(statuses));
  }
  void RevokePermission(mojom::PermissionDescriptorPtr permission,
                        RevokePermissionCallback callback) override {
    std::move(callback).Run(Denied());
  }
  // The answer never changes, so observers are dropped.
  void AddPermissionObserver(
      mojom::PermissionDescriptorPtr permission,
      mojom::PermissionStatusWithDetailsPtr last_known_status,
      mojo::PendingRemote<mojom::PermissionObserver> observer) override {}
  void AddPageEmbeddedPermissionObserver(
      mojom::PermissionDescriptorPtr permission,
      mojom::PermissionStatus last_known_status,
      mojo::PendingRemote<mojom::PermissionObserver> observer) override {}
  void NotifyEventListener(mojom::PermissionDescriptorPtr permission,
                           const blink::String& event_type,
                           bool is_added) override {}

 private:
  static mojom::PermissionStatusWithDetailsPtr Denied() {
    return mojom::PermissionStatusWithDetails::New(
        mojom::PermissionStatus::DENIED, nullptr);
  }
};

void BindPermissionService(mojo::ScopedMessagePipeHandle pipe) {
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<DenyingPermissionService>(),
      mojo::PendingReceiver<mojom::PermissionService>(std::move(pipe)),
      MainTaskRunner());
}

}  // namespace

void InitializeBrowserInterfaces() {
  MainTaskRunner() = base::SingleThreadTaskRunner::GetCurrentDefault();
  // A frame created without a broker uses the empty one, whose per-interface
  // overrides are the only way to bind a receiver before GetInterface()
  // returns.
  blink::GetEmptyBrowserInterfaceBroker().SetBinderForTesting(
      mojom::PermissionService::Name_,
      base::BindRepeating(&BindPermissionService));
  InitializeBlobStore(MainTaskRunner());
  InitializeCookies();
  InitializeDownloads();
  InitializeFileChooser(MainTaskRunner());
  InitializeClipboard(MainTaskRunner());
  InitializeWebSockets(MainTaskRunner());
}

void CloneSessionStorage(const std::string& from,
                         const std::string& to,
                         const std::string& skip) {
  const std::string prefix = from + " ";
  AreaMap& areas = SessionAreas();
  for (auto it = areas.lower_bound(prefix);
       it != areas.end() && it->first.starts_with(prefix); ++it) {
    const std::string origin = it->first.substr(prefix.size());
    if (origin != skip) {
      GetArea(areas, to + " " + origin, /*persistent=*/false)
          .CopyFrom(*it->second);
    }
  }
}

void DropSessionStorage(const std::string& session) {
  const std::string prefix = session + " ";
  std::erase_if(SessionAreas(), [&](const auto& area) {
    return area.first.starts_with(prefix);
  });
}

void ProvideStorageAreas(blink::WebLocalFrame* frame,
                         const std::string& session) {
  blink::LocalFrame* local_frame =
      blink::To<blink::WebLocalFrameImpl>(frame)->GetFrame();
  blink::LocalDOMWindow* window =
      local_frame ? local_frame->DomWindow() : nullptr;
  if (!window || window->GetSecurityOrigin()->IsOpaque()) {
    return;
  }

  ProvideIndexedDb(window, MainTaskRunner());

  // A third-party context gets an area of its own, as in a browser.
  std::string name = window->GetSecurityOrigin()->ToString().Utf8();
  const blink::BlinkStorageKey& storage_key = window->GetStorageKey();
  if (storage_key.IsThirdPartyContext()) {
    name += "^" + storage_key.ToDebugString().Utf8();
  }

  // Blink drops the new connection if it already has this area cached.
  frame->SetLocalStorageArea(
      GetArea(LocalAreas(), name, /*persistent=*/true).Connect());
  frame->SetSessionStorageArea(
      GetArea(SessionAreas(), session + " " + name, /*persistent=*/false)
          .Connect());
}

}  // namespace manganese
