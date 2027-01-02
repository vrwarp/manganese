// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/sharing.h"

#include <algorithm>
#include <compare>
#include <list>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/uuid.h"
#include "mojo/public/cpp/bindings/associated_receiver.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "mojo/public/cpp/bindings/generic_pending_receiver.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/common/messaging/cloneable_message.h"
#include "third_party/blink/public/mojom/broadcastchannel/broadcast_channel.mojom.h"
#include "third_party/blink/public/mojom/locks/lock_manager.mojom.h"
#include "third_party/blink/renderer/core/execution_context/execution_context.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/platform/storage/blink_storage_key.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "url/origin.h"

namespace manganese {

namespace {

namespace mojom = blink::mojom;

// Who shares. An opaque origin equals only itself, which its text does not say.
struct Group {
  url::Origin origin;
  std::string partition;

  bool operator==(const Group&) const = default;
  bool operator<(const Group& other) const {
    return origin == other.origin ? partition < other.partition
                                  : origin < other.origin;
  }
};

// An open BroadcastChannel. It lives until its page or worker closes it.
class Channel final : public mojom::BroadcastChannelClient {
 public:
  using Key = std::pair<Group, std::string>;  // And the channel's name.

  static void Open(
      Key key,
      mojo::PendingAssociatedRemote<mojom::BroadcastChannelClient> client,
      mojo::PendingAssociatedReceiver<mojom::BroadcastChannelClient>
          connection) {
    auto channel = std::make_unique<Channel>(key, std::move(client),
                                             std::move(connection));
    All()[std::move(key)].push_back(std::move(channel));
  }

  Channel(Key key,
          mojo::PendingAssociatedRemote<mojom::BroadcastChannelClient> client,
          mojo::PendingAssociatedReceiver<mojom::BroadcastChannelClient>
              connection)
      : key_(std::move(key)),
        client_(std::move(client)),
        connection_(this, std::move(connection)) {
    client_.set_disconnect_handler(
        base::BindOnce(&Channel::Close, base::Unretained(this)));
    connection_.set_disconnect_handler(
        base::BindOnce(&Channel::Close, base::Unretained(this)));
  }

  // mojom::BroadcastChannelClient:
  void OnMessage(blink::CloneableMessage message) override {
    for (const auto& channel : All()[key_]) {  // In the order of their making.
      if (channel.get() != this) {
        channel->client_->OnMessage(message.ShallowClone());
      }
    }
  }

 private:
  using List = std::list<std::unique_ptr<Channel>>;
  static std::map<Key, List>& All() {
    static base::NoDestructor<std::map<Key, List>> all;
    return *all;
  }

  void Close() {
    const Key key = key_;
    List& list = All()[key];
    list.remove_if([this](const auto& one) { return one.get() == this; });
    if (list.empty()) {
      All().erase(key);
    }
  }

  const Key key_;
  mojo::AssociatedRemote<mojom::BroadcastChannelClient> client_;
  mojo::AssociatedReceiver<mojom::BroadcastChannelClient> connection_;
};

class ChannelProvider final : public mojom::BroadcastChannelProvider {
 public:
  explicit ChannelProvider(Group group) : group_(std::move(group)) {}

  void ConnectToChannel(
      const std::string& name,
      mojo::PendingAssociatedRemote<mojom::BroadcastChannelClient> client,
      mojo::PendingAssociatedReceiver<mojom::BroadcastChannelClient> connection)
      override {
    Channel::Open({group_, name}, std::move(client), std::move(connection));
  }

 private:
  const Group group_;
};

// The locks of one group. They outlive those who ask, and are few.
class Locks {
 public:
  using WaitMode = mojom::LockManager::WaitMode;

  static Locks& Of(const Group& group) {
    static base::NoDestructor<std::map<Group, Locks>> all;
    return (*all)[group];
  }

  void Request(const std::string& client,
               const std::string& name,
               mojom::LockMode mode,
               WaitMode wait,
               mojo::PendingAssociatedRemote<mojom::LockRequest> remote) {
    Resource& resource = resources_[name];
    auto lock = std::make_unique<Lock>();
    lock->client = client;
    lock->mode = mode;
    lock->request.Bind(std::move(remote));
    if (wait == WaitMode::PREEMPT) {
      resource.held.clear();  // Which tells their holders.
      Grant(name, resource, std::move(lock));
      return;
    }
    if (resource.waiting.empty() && MayHold(resource, mode)) {
      Grant(name, resource, std::move(lock));
      return;
    }
    if (wait == WaitMode::NO_WAIT) {
      lock->request->Failed();
      return;
    }
    lock->request.set_disconnect_handler(
        base::BindOnce(&Locks::Drop, base::Unretained(this), name,
                       base::Unretained(lock.get())));
    resource.waiting.push_back(std::move(lock));
  }

  void Query(mojom::LockManager::QueryStateCallback callback) {
    std::vector<mojom::LockInfoPtr> waiting, held;
    for (const auto& [name, resource] : resources_) {
      for (const auto& lock : resource.waiting) {
        waiting.push_back(mojom::LockInfo::New(name, lock->mode, lock->client));
      }
      for (const auto& lock : resource.held) {
        held.push_back(mojom::LockInfo::New(name, lock->mode, lock->client));
      }
    }
    std::move(callback).Run(std::move(waiting), std::move(held));
  }

 private:
  // One that is held, or waited for. Whoever has it holds the other end of
  // `handle`, or else of `request`.
  struct Lock final : public mojom::LockHandle {
    std::string client;
    mojom::LockMode mode = mojom::LockMode::EXCLUSIVE;
    mojo::AssociatedRemote<mojom::LockRequest> request;
    mojo::AssociatedReceiver<mojom::LockHandle> handle{this};
  };
  using List = std::list<std::unique_ptr<Lock>>;
  struct Resource {
    List held;
    List waiting;  // In the order of asking.
  };

  static bool MayHold(const Resource& resource, mojom::LockMode mode) {
    return resource.held.empty() ||
           (mode == mojom::LockMode::SHARED &&
            resource.held.front()->mode == mojom::LockMode::SHARED);
  }

  void Grant(const std::string& name,
             Resource& resource,
             std::unique_ptr<Lock> lock) {
    mojo::PendingAssociatedRemote<mojom::LockHandle> handle;
    lock->handle.Bind(handle.InitWithNewEndpointAndPassReceiver());
    lock->handle.set_disconnect_handler(
        base::BindOnce(&Locks::Drop, base::Unretained(this), name,
                       base::Unretained(lock.get())));
    lock->request->Granted(std::move(handle));
    lock->request.reset();
    resource.held.push_back(std::move(lock));
  }

  // `name` is a copy: what held it goes here.
  void Drop(std::string name, Lock* lock) {
    Resource& resource = resources_[name];
    const auto is_it = [lock](const auto& one) { return one.get() == lock; };
    resource.held.remove_if(is_it);
    resource.waiting.remove_if(is_it);
    while (!resource.waiting.empty() &&
           MayHold(resource, resource.waiting.front()->mode)) {
      std::unique_ptr<Lock> next = std::move(resource.waiting.front());
      resource.waiting.pop_front();
      Grant(name, resource, std::move(next));
    }
    if (resource.held.empty() && resource.waiting.empty()) {
      resources_.erase(name);
    }
  }

  std::map<std::string, Resource> resources_;
};

class LockManager final : public mojom::LockManager {
 public:
  explicit LockManager(Group group) : group_(std::move(group)) {}

  void RequestLock(const std::string& name,
                   mojom::LockMode mode,
                   WaitMode wait,
                   mojo::PendingAssociatedRemote<mojom::LockRequest> request)
      override {
    Locks::Of(group_).Request(client_, name, mode, wait, std::move(request));
  }
  void QueryState(QueryStateCallback callback) override {
    Locks::Of(group_).Query(std::move(callback));
  }

 private:
  const Group group_;
  const std::string client_ =
      base::Uuid::GenerateRandomV4().AsLowercaseString();
};

bool Bind(const Group& group, mojo::GenericPendingReceiver& receiver) {
  if (auto channels = receiver.As<mojom::BroadcastChannelProvider>()) {
    mojo::MakeSelfOwnedReceiver(std::make_unique<ChannelProvider>(group),
                                std::move(channels));
    return true;
  }
  if (auto locks = receiver.As<mojom::LockManager>()) {
    mojo::MakeSelfOwnedReceiver(std::make_unique<LockManager>(group),
                                std::move(locks));
    return true;
  }
  return false;
}

}  // namespace

InterfaceBinder SharingBinderFor(blink::ExecutionContext* context) {
  // The engine's own knowledge of the document: nothing that a page says can
  // change whom it talks to.
  Group group;
  group.origin = context->GetSecurityOrigin()->ToUrlOrigin();
  if (auto* window = blink::DynamicTo<blink::LocalDOMWindow>(context)) {
    const blink::BlinkStorageKey& key = window->GetStorageKey();
    if (key.IsThirdPartyContext()) {
      group.partition = key.ToDebugString().Utf8();
    }
  }
  return base::BindRepeating(&Bind, std::move(group));
}

}  // namespace manganese
