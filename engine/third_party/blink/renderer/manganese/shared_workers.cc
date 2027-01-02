// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/shared_workers.h"

#include <list>
#include <map>
#include <memory>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/bindings/remote_set.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/common/messaging/message_port_descriptor.h"
#include "third_party/blink/public/mojom/blob/blob_url_store.mojom-blink.h"
#include "third_party/blink/public/mojom/browser_interface_broker.mojom.h"
#include "third_party/blink/public/mojom/devtools/devtools_agent.mojom-blink.h"
#include "third_party/blink/public/mojom/worker/shared_worker_client.mojom-blink.h"
#include "third_party/blink/public/mojom/worker/shared_worker_connector.mojom-blink.h"
#include "third_party/blink/public/mojom/worker/shared_worker_exception_details.mojom-blink.h"
#include "third_party/blink/public/mojom/worker/shared_worker_host.mojom-blink.h"
#include "third_party/blink/public/mojom/worker/shared_worker_info.mojom-blink.h"
#include "third_party/blink/public/mojom/worker/worker_content_settings_proxy.mojom-blink.h"
#include "third_party/blink/public/platform/platform.h"
#include "third_party/blink/public/platform/web_fetch_client_settings_object.h"
#include "third_party/blink/public/platform/web_policy_container.h"
#include "third_party/blink/public/platform/web_worker_fetch_context.h"
#include "third_party/blink/public/web/web_shared_worker.h"
#include "third_party/blink/public/web/web_shared_worker_client.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/manganese/frame_policy.h"
#include "third_party/blink/renderer/manganese/site.h"
#include "third_party/blink/renderer/manganese/workers.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/blink/public/common/loader/worker_main_script_load_parameters.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;

using ContextType = mojom::SharedWorkerCreationContextType;

class AllowAll final : public mojom::WorkerContentSettingsProxy {
 public:
  void AllowIndexedDB(AllowIndexedDBCallback callback) override {
    std::move(callback).Run(true);
  }
  void AllowCacheStorage(AllowCacheStorageCallback callback) override {
    std::move(callback).Run(true);
  }
  void AllowWebLocks(AllowWebLocksCallback callback) override {
    std::move(callback).Run(true);
  }
  void AllowFileSystem(AllowFileSystemCallback callback) override {
    std::move(callback).Run(true);
  }
};

class Shared;
std::list<std::unique_ptr<Shared>>& All() {
  static base::NoDestructor<std::list<std::unique_ptr<Shared>>> all;
  return *all;
}

class Shared final : public blink::WebSharedWorkerClient,
                     public mojom::SharedWorkerHost {
 public:
  Shared(blink::LocalDOMWindow* window,
         const Site& site,
         mojom::SharedWorkerInfoPtr info,
         ContextType context_type)
      : site_(site),
        info_(std::move(info)),
        context_type_(context_type),
        policy_container_(InheritedPolicies(
            blink::WebLocalFrameImpl::FromFrame(window->GetFrame()))),
        fetch_context_(CreateSharedWorkerFetchContext(
            window,
            info_->same_site_cookies ==
                mojom::SharedWorkerSameSiteCookies::kAll)) {
    clients_.set_disconnect_handler(base::BindRepeating(
        &Shared::OnClientGone, base::Unretained(this)));
    WithThread(base::BindOnce(&Shared::Start, weak_factory_.GetWeakPtr()));
  }

  bool IsFor(const Site& site, const mojom::SharedWorkerInfo& info) const {
    return !ending_ && site_.partition == site.partition &&
           site_.origin->IsSameOriginWith(site.origin.get()) &&
           info_->url == info.url && info_->options->name == info.options->name &&
           info_->same_site_cookies == info.same_site_cookies;
  }
  // Whether those who ask want the same kind of worker.
  bool Suits(const mojom::SharedWorkerInfo& info,
             ContextType context_type) const {
    return context_type_ == context_type &&
           info_->options->type == info.options->type &&
           info_->options->credentials == info.options->credentials;
  }

  void Connect(mojo::PendingRemote<mojom::SharedWorkerClient> client,
               blink::MessagePortDescriptor port) {
    const mojo::RemoteSetElementId id = clients_.Add(std::move(client));
    clients_.Get(id)->OnCreated(context_type_);
    const int request = ++last_request_;
    requests_[request] = id;
    if (worker_) {
      worker_->Connect(request, std::move(port));
    } else {
      waiting_.emplace_back(request, std::move(port));
    }
  }

  // blink::WebSharedWorkerClient:
  void WorkerContextDestroyed() override { Delete(); }

  // mojom::SharedWorkerHost:
  void OnConnected(int32_t request) override {
    auto it = requests_.find(request);
    if (it == requests_.end()) {
      return;
    }
    if (auto* client = clients_.Get(it->second)) {
      client->OnConnected({});
    }
    requests_.erase(it);
  }
  void OnContextClosed() override { ending_ = true; }
  void OnReadyForInspection(
      mojo::PendingRemote<mojom::DevToolsAgent>,
      mojo::PendingReceiver<mojom::DevToolsAgentHost>) override {}
  void OnScriptLoadFailed(const blink::String& message) override {
    ending_ = true;
    for (auto& client : clients_) {
      client->OnScriptLoadFailed(message);
    }
  }
  void OnReportException(
      mojom::SharedWorkerExceptionDetailsPtr details) override {
    for (auto& client : clients_) {
      client->OnReportException(details.Clone());
    }
  }
  void OnFeatureUsed(mojom::WebFeature) override {}

 private:
  void Start() {
    mojo::PendingRemote<mojom::WorkerContentSettingsProxy> settings;
    mojo::MakeSelfOwnedReceiver(std::make_unique<AllowAll>(),
                                settings.InitWithNewPipeAndPassReceiver());
    const blink::KURL& url = info_->url;
    const blink::WebSecurityOrigin origin(site_.origin);
    const blink::WebPolicyContainerPolicies policies =
        policy_container_->policies;
    worker_ = blink::WebSharedWorker::CreateAndStart(
        blink::SharedWorkerToken(), url, info_->options->type,
        info_->options->credentials, info_->options->name, origin,
        url.ProtocolIsData()
            ? blink::WebSecurityOrigin(
                  blink::SecurityOrigin::CreateUniqueOpaque())
            : origin,
        context_type_ == ContextType::kSecure,
        blink::Platform::Current()->UserAgent(),
        blink::Platform::Current()->UserAgentMetadata(),
        policies.content_security_policies,
        blink::WebFetchClientSettingsObject(
            policies,
            info_->outside_fetch_client_settings_object->outgoing_referrer,
            info_->outside_fetch_client_settings_object
                ->insecure_requests_policy),
        base::UnguessableToken::Create(), std::move(settings),
        CreateSharedWorkerBroker(site_),
        /*pause_worker_context_on_start=*/false,
        /*worker_main_script_load_params=*/nullptr, std::move(policy_container_),
        std::move(fetch_context_), receiver_.BindNewPipeAndPassRemote(), this,
        ukm::kInvalidSourceId,
        /*require_cross_site_request_for_cookies=*/
        info_->same_site_cookies == mojom::SharedWorkerSameSiteCookies::kNone,
        mojo::NullReceiver(), mojo::NullReceiver(),
        /*is_cross_origin_isolated=*/false);
    for (auto& [request, port] : waiting_) {
      worker_->Connect(request, std::move(port));
    }
    waiting_.clear();
  }

  void OnClientGone(mojo::RemoteSetElementId) {
    if (!clients_.empty()) {
      return;
    }
    ending_ = true;
    if (worker_) {
      worker_->TerminateWorkerContext();  // Ends in WorkerContextDestroyed().
    } else {
      Delete();
    }
  }

  void Delete() {
    std::erase_if(All(), [this](const auto& one) { return one.get() == this; });
  }

  const Site site_;
  const mojom::SharedWorkerInfoPtr info_;
  const ContextType context_type_;
  // These two until it starts.
  std::unique_ptr<blink::WebPolicyContainer> policy_container_;
  scoped_refptr<blink::WebWorkerFetchContext> fetch_context_;
  mojo::RemoteSet<mojom::SharedWorkerClient> clients_;
  // By the number of each connection that has yet to be made.
  std::map<int, mojo::RemoteSetElementId> requests_;
  int last_request_ = 0;
  // Until there is a thread.
  std::vector<std::pair<int, blink::MessagePortDescriptor>> waiting_;
  bool ending_ = false;  // Whoever asks for it now gets another.
  mojo::Receiver<mojom::SharedWorkerHost> receiver_{this};
  std::unique_ptr<blink::WebSharedWorker> worker_;
  base::WeakPtrFactory<Shared> weak_factory_{this};
};

class Connector final : public mojom::SharedWorkerConnector {
 public:
  explicit Connector(blink::LocalDOMWindow* window) : window_(window) {}

  void Connect(mojom::SharedWorkerInfoPtr info,
               mojo::PendingRemote<mojom::SharedWorkerClient> client,
               ContextType context_type,
               blink::MessagePortDescriptor port,
               mojo::PendingRemote<mojom::BlobURLToken>) override {
    if (!window_ || window_->IsContextDestroyed()) {
      return;
    }
    const Site site = Site::Of(window_);
    for (const auto& one : All()) {
      if (!one->IsFor(site, *info)) {
        continue;
      }
      if (one->Suits(*info, context_type)) {
        one->Connect(std::move(client), std::move(port));
      } else {
        mojo::Remote<mojom::SharedWorkerClient>(std::move(client))
            ->OnScriptLoadFailed(
                "There is a shared worker with this name and other options.");
      }
      return;
    }
    All().push_back(std::make_unique<Shared>(window_, site, std::move(info),
                                             context_type));
    All().back()->Connect(std::move(client), std::move(port));
  }

 private:
  const blink::WeakPersistent<blink::LocalDOMWindow> window_;
};

}  // namespace

void BindSharedWorkerConnector(
    blink::LocalDOMWindow* window,
    mojo::PendingReceiver<mojom::SharedWorkerConnector> receiver) {
  mojo::MakeSelfOwnedReceiver(std::make_unique<Connector>(window),
                              std::move(receiver));
}

}  // namespace manganese
