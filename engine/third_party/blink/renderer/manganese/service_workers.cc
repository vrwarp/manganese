// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/service_workers.h"

#include <algorithm>
#include <list>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "base/barrier_closure.h"
#include "base/containers/span.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/values.h"
#include "base/time/time.h"
#include "net/cookies/site_for_cookies.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/ref_counted.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/task/bind_post_task.h"
#include "base/task/single_thread_task_runner.h"
#include "base/uuid.h"
#include "mojo/public/cpp/bindings/associated_receiver.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/system/data_pipe_drainer.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/resource_request_body.h"
#include "base/strings/string_util.h"
#include "third_party/blink/public/common/loader/referrer_utils.h"
#include "third_party/blink/public/mojom/blob/serialized_blob.mojom.h"
#include "third_party/blink/public/mojom/fetch/fetch_api_request.mojom.h"
#include "third_party/blink/public/mojom/fetch/fetch_api_response.mojom.h"
#include "third_party/blink/public/mojom/service_worker/dispatch_fetch_event_params.mojom.h"
#include "third_party/blink/public/mojom/service_worker/service_worker_fetch_response_callback.mojom.h"
#include "third_party/blink/public/mojom/service_worker/service_worker_stream_handle.mojom.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/bindings/self_owned_associated_receiver.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_registry.h"
#include "third_party/blink/public/common/messaging/transferable_message.h"
#include "third_party/blink/public/common/notifications/platform_notification_data.h"
#include "third_party/blink/public/common/service_worker/service_worker_scope_match.h"
#include "third_party/blink/public/mojom/associated_interfaces/associated_interfaces.mojom.h"
#include "third_party/blink/public/mojom/browser_interface_broker.mojom.h"
#include "third_party/blink/public/mojom/cache_storage/cache_storage.mojom.h"
#include "third_party/blink/public/mojom/service_worker/controller_service_worker.mojom.h"
#include "third_party/blink/public/mojom/service_worker/navigation_preload_state.mojom.h"
#include "third_party/blink/public/mojom/service_worker/service_worker.mojom.h"
#include "third_party/blink/public/mojom/service_worker/service_worker_object.mojom.h"
#include "third_party/blink/public/mojom/service_worker/service_worker_registration.mojom.h"
#include "third_party/blink/public/mojom/worker/worker_content_settings_proxy.mojom.h"
#include "third_party/blink/public/platform/interface_registry.h"
#include "third_party/blink/public/platform/modules/service_worker/web_service_worker_error.h"
#include "third_party/blink/public/platform/modules/service_worker/web_service_worker_fetch_context.h"
#include "third_party/blink/public/platform/modules/service_worker/web_service_worker_provider.h"
#include "third_party/blink/public/platform/modules/service_worker/web_service_worker_provider_client.h"
#include "third_party/blink/public/platform/modules/service_worker/web_service_worker_registration_object_info.h"
#include "third_party/blink/public/platform/platform.h"
#include "third_party/blink/public/platform/web_fetch_client_settings_object.h"
#include "third_party/blink/public/platform/web_url_response.h"
#include "third_party/blink/public/web/modules/service_worker/web_service_worker_context_client.h"
#include "third_party/blink/public/web/modules/service_worker/web_service_worker_context_proxy.h"
#include "third_party/blink/public/web/web_embedded_worker.h"
#include "third_party/blink/public/web/web_embedded_worker_start_data.h"
#include "third_party/blink/renderer/core/exported/web_view_impl.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/page/focus_controller.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/file_system.h"
#include "third_party/blink/renderer/manganese/site.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/blink/renderer/manganese/workers.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace manganese {

namespace {

namespace mojom = blink::mojom;

using State = mojom::ServiceWorkerState;
using ErrorType = mojom::ServiceWorkerErrorType;
using EventStatus = mojom::ServiceWorkerEventStatus;

// Of a registration or of a script's asking: what went wrong, if something did.
struct Problem {
  ErrorType type = ErrorType::kNone;
  std::string message;
};

scoped_refptr<base::SingleThreadTaskRunner>& Runner() {
  static base::NoDestructor<scoped_refptr<base::SingleThreadTaskRunner>> runner;
  return *runner;
}

// The ends of an object's two lines, for Blink to have. Most travel with a
// message to a worker's thread, over the line that the message takes. Those for
// a page have none to go by, and get one of their own (`alone`).
template <typename Interface>
mojo::PendingAssociatedReceiver<Interface> ReceiverFor(
    mojo::AssociatedRemote<Interface>& remote,
    bool alone) {
  return alone ? remote.BindNewEndpointAndPassDedicatedReceiver()
               : remote.BindNewEndpointAndPassReceiver();
}
template <typename Interface>
mojo::PendingAssociatedRemote<Interface> RemoteFor(
    mojo::AssociatedReceiver<Interface>& receiver,
    bool alone) {
  if (!alone) {
    return receiver.BindNewEndpointAndPassRemote();
  }
  mojo::AssociatedRemote<Interface> remote;
  receiver.Bind(remote.BindNewEndpointAndPassDedicatedReceiver());
  return remote.Unbind();
}

// Lets a service worker use what a page may. Its thread waits for each answer.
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

class NoAssociatedInterfaces final : public mojom::AssociatedInterfaceProvider {
 public:
  void GetAssociatedInterface(
      const std::string&,
      mojo::PendingAssociatedReceiver<mojom::AssociatedInterface>) override {}
};

class Registration;
class Version;
class Client;

std::list<scoped_refptr<Client>>& Clients();

// A ServiceWorker object of some script's.
class WorkerObject final : public mojom::ServiceWorkerObjectHost {
 public:
  // `client` is the page whose it is, or null for a service worker's own.
  static mojom::ServiceWorkerObjectInfoPtr Make(scoped_refptr<Version> version,
                                                Client* client,
                                                bool alone);
  ~WorkerObject() override;

  void PostMessageToServiceWorker(blink::TransferableMessage message) override;
  void TerminateForTesting(TerminateForTestingCallback callback) override {
    std::move(callback).Run();
  }

  void Changed(State state) { object_->StateChanged(state); }

 private:
  WorkerObject(scoped_refptr<Version> version, Client* client);
  void Gone() { delete this; }

  const scoped_refptr<Version> version_;
  const std::string client_;  // Its id.
  mojo::AssociatedReceiver<mojom::ServiceWorkerObjectHost> host_{this};
  mojo::AssociatedRemote<mojom::ServiceWorkerObject> object_;
};

// A ServiceWorkerRegistration object of some script's.
class RegistrationObject final
    : public mojom::ServiceWorkerRegistrationObjectHost {
 public:
  static mojom::ServiceWorkerRegistrationObjectInfoPtr Make(
      scoped_refptr<Registration> registration,
      Client* client,
      bool alone);
  ~RegistrationObject() override;

  void Update(mojom::FetchClientSettingsObjectPtr,
              UpdateCallback callback) override;
  void Unregister(UnregisterCallback callback) override;
  void EnableNavigationPreload(bool,
                               EnableNavigationPreloadCallback callback) override {
    std::move(callback).Run(ErrorType::kNone, std::nullopt);
  }
  void GetNavigationPreloadState(
      GetNavigationPreloadStateCallback callback) override {
    std::move(callback).Run(ErrorType::kNone, std::nullopt,
                            mojom::NavigationPreloadState::New(false, "true"));
  }
  void SetNavigationPreloadHeader(
      const std::string&,
      SetNavigationPreloadHeaderCallback callback) override {
    std::move(callback).Run(ErrorType::kNone, std::nullopt);
  }

  void Changed(bool installing, bool waiting, bool active);
  void UpdateFound() { object_->UpdateFound(); }

 private:
  RegistrationObject(scoped_refptr<Registration> registration,
                     Client* client,
                     bool alone);
  void Gone() { delete this; }

  const scoped_refptr<Registration> registration_;
  const std::string client_;
  const bool alone_;
  mojo::AssociatedReceiver<mojom::ServiceWorkerRegistrationObjectHost> host_{
      this};
  mojo::AssociatedRemote<mojom::ServiceWorkerRegistrationObject> object_;
};

// One script of a registration, from when it is fetched until another has taken
// its place. Its thread comes and goes.
class Version final : public base::RefCountedThreadSafe<Version>,
                      public blink::WebServiceWorkerContextClient,
                      public mojom::ServiceWorkerHost {
 public:
  Version(Registration* registration, const GURL& script, mojom::ScriptType type);

  int64_t id() const { return id_; }
  State state() const { return state_; }
  const GURL& script() const { return script_; }
  mojom::ScriptType type() const { return type_; }
  Registration* registration() const { return registration_; }
  bool handles_fetch() const { return handles_fetch_; }
  KeptScripts& scripts() const { return *scripts_; }

  // From what the host has kept.
  void Restore(scoped_refptr<KeptScripts> scripts, bool handles_fetch) {
    scripts_ = std::move(scripts);
    handles_fetch_ = handles_fetch;
    state_ = State::kActivated;
  }

  void SetState(State state) {
    state_ = state;
    // A copy, as each may go.
    const std::vector<WorkerObject*> objects = objects_;
    for (WorkerObject* object : objects) {
      object->Changed(state);
    }
  }

  // Runs `done` once its script has run, with whether that went well.
  void Start(base::OnceCallback<void(Problem)> done) {
    if (running_) {
      std::move(done).Run({});
      return;
    }
    starting_.push_back(std::move(done));
    if (starting_.size() == 1 && !worker_) {
      WithThread(base::BindOnce(&Version::StartNow, this));
    }
  }

  // Its thread ends, soon.
  void Stop() {
    running_ = false;
    if (worker_ && !stopping_) {
      stopping_ = true;
      service_worker_.reset();
      host_.reset();
      worker_->TerminateWorkerContext();
    }
  }

  // Starts it if it has to, and tells it of something. `tell` gets what to answer
  // to; `done` what came of it.
  using Done = base::OnceCallback<void(EventStatus)>;
  void Dispatch(base::OnceCallback<void(mojom::ServiceWorker&, Done)> tell,
                Done done) {
    Start(base::BindOnce(
        [](scoped_refptr<Version> self,
           base::OnceCallback<void(mojom::ServiceWorker&, Done)> tell,
           Done done, Problem problem) {
          if (problem.type != ErrorType::kNone) {
            std::move(done).Run(EventStatus::ABORTED);
            return;
          }
          ++events_under_way(*self);
          // Also if the worker goes before it answers.
          std::move(tell).Run(
              *self->service_worker_.get(),
              mojo::WrapCallbackWithDefaultInvokeIfNotRun(
                  base::BindOnce(
                      [](scoped_refptr<Version> self, Done done,
                         EventStatus status) {
                        --events_under_way(*self);
                        std::move(done).Run(status);
                      },
                      self, std::move(done)),
                  EventStatus::ABORTED));
        },
        base::WrapRefCounted(this), std::move(tell), std::move(done)));
  }

  // `respond` hears what it says, and is dropped if it cannot be asked.
  void Fetch(mojom::DispatchFetchEventParamsPtr params,
             mojo::PendingRemote<mojom::ServiceWorkerFetchResponseCallback>
                 respond,
             bool document) {
    Start(base::BindOnce(
        [](scoped_refptr<Version> self,
           mojom::DispatchFetchEventParamsPtr params,
           mojo::PendingRemote<mojom::ServiceWorkerFetchResponseCallback>
               respond,
           bool document, Problem problem) {
          // A page opens once its worker has taken over. What that one asks for
          // while it does would wait for itself.
          if (problem.type != ErrorType::kNone) {
            return;
          }
          ++events_under_way(*self);
          auto done = mojo::WrapCallbackWithDefaultInvokeIfNotRun(
              base::BindOnce([](scoped_refptr<Version> self,
                                EventStatus) { --events_under_way(*self); },
                             self),
              EventStatus::ABORTED);
          if (document) {
            self->service_worker_->DispatchFetchEventForMainResource(
                std::move(params), std::move(respond), std::move(done));
          } else {
            self->controller_->DispatchFetchEventForSubresource(
                std::move(params), std::move(respond), std::move(done));
          }
        },
        base::WrapRefCounted(this), std::move(params), std::move(respond),
        document));
  }

  void Add(WorkerObject* object) { objects_.push_back(object); }
  void Remove(WorkerObject* object) { std::erase(objects_, object); }

  bool skips_waiting() const { return skips_waiting_; }
  void OrphanedByRegistration() { registration_ = nullptr; }

  // blink::WebServiceWorkerContextClient, on the worker's thread unless it says
  // otherwise:
  void FailedToFetchClassicScript() override { FailedToFetch(); }
  void FailedToFetchModuleScript() override { FailedToFetch(); }
  void WorkerContextStarted(
      blink::WebServiceWorkerContextProxy* proxy,
      scoped_refptr<base::SequencedTaskRunner>) override {
    proxy_ = proxy;
    proxy->BindServiceWorker(std::move(service_worker_receiver_));
    proxy->BindControllerServiceWorker(std::move(controller_receiver_));
  }
  void DidEvaluateScript(bool success) override {
    const bool handles_fetch =
        proxy_->FetchHandlerType() !=
        mojom::ServiceWorkerFetchHandlerType::kNoHandler;
    Runner()->PostTask(
        FROM_HERE,
        base::BindOnce(&Version::Evaluated, this, success, handles_fetch));
  }
  void WillDestroyWorkerContext(v8::Local<v8::Context>) override {
    proxy_ = nullptr;
  }
  void WorkerContextDestroyed() override {
    Runner()->PostTask(FROM_HERE, base::BindOnce(&Version::Ended, this));
  }
  void RequestTermination(uint64_t, RequestTerminationCallback callback)
      override {
    // It has had nothing to do for a while.
    Runner()->PostTask(
        FROM_HERE,
        base::BindOnce(
            [](scoped_refptr<Version> self,
               RequestTerminationCallback callback) {
              const bool idle = events_under_way(*self) == 0;
              std::move(callback).Run(idle);
              if (idle) {
                self->Stop();
              }
            },
            base::WrapRefCounted(this),
            base::BindPostTaskToCurrentDefault(std::move(callback))));
  }
  // On the main thread.
  scoped_refptr<blink::WebServiceWorkerFetchContext>
  CreateWorkerFetchContextOnInitiatorThread() override;
  void OnNavigationPreloadResponse(
      int,
      std::unique_ptr<blink::WebURLResponse>,
      mojo::ScopedDataPipeConsumerHandle) override {}
  void OnNavigationPreloadComplete(int, base::TimeTicks, int64_t, int64_t,
                                   int64_t) override {}
  void OnNavigationPreloadError(
      int,
      std::unique_ptr<blink::WebServiceWorkerError>) override {}

  // mojom::ServiceWorkerHost:
  void SetCachedMetadata(const GURL&, base::span<const uint8_t>) override {}
  void ClearCachedMetadata(const GURL&) override {}
  void GetClients(mojom::ServiceWorkerClientQueryOptionsPtr options,
                  GetClientsCallback callback) override;
  void GetClient(const std::string& id, GetClientCallback callback) override;
  // Blink lets a worker ask only for a click on a notification of its own.
  void OpenNewTab(const GURL& url, OpenNewTabCallback callback) override {
    if (!url.SchemeIsHTTPOrHTTPS()) {
      std::move(callback).Run(false, nullptr, "The address cannot be opened.");
      return;
    }
    base::DictValue message;
    message.Set("type", "openTab");
    message.Set("url", url.spec());
    NotifyHost(std::move(message));
    // Its page is not known before it has come.
    std::move(callback).Run(true, nullptr, std::nullopt);
  }
  void OpenPaymentHandlerWindow(
      const GURL&,
      OpenPaymentHandlerWindowCallback callback) override {
    std::move(callback).Run(false, nullptr, "There are no payments here.");
  }
  void PostMessageToClient(const std::string& id,
                           blink::TransferableMessage message) override;
  void FocusClient(const std::string& id,
                   FocusClientCallback callback) override;
  void NavigateClient(const std::string&,
                      const GURL&,
                      NavigateClientCallback callback) override {
    std::move(callback).Run(false, nullptr, "Cannot navigate to URL.");
  }
  void SkipWaiting(SkipWaitingCallback callback) override;
  void ClaimClients(ClaimClientsCallback callback) override;
  void AddRoutes(const blink::ServiceWorkerRouterRules&,
                 AddRoutesCallback callback) override {
    std::move(callback).Run(false);
  }

 private:
  friend class base::RefCountedThreadSafe<Version>;
  ~Version() override = default;

  static int& events_under_way(Version& version) { return version.events_; }

  void StartNow();
  void FailedToFetch() {
    Runner()->PostTask(
        FROM_HERE,
        base::BindOnce(
            [](scoped_refptr<Version> self) {
              self->Stop();
              self->Started({ErrorType::kNetwork,
                             "An unknown error occurred when fetching the "
                             "script."});
            },
            base::WrapRefCounted(this)));
  }
  void Evaluated(bool success, bool handles_fetch) {
    handles_fetch_ = handles_fetch;
    if (!success) {
      Stop();
      Started({ErrorType::kScriptEvaluateFailed,
               "ServiceWorker script evaluation failed"});
      return;
    }
    running_ = true;
    Started({});
  }
  void Started(Problem problem) {
    std::vector<base::OnceCallback<void(Problem)>> starting =
        std::move(starting_);
    for (auto& done : starting) {
      std::move(done).Run(problem);
    }
  }
  void Ended() {
    running_ = false;
    stopping_ = false;
    service_worker_.reset();
    host_.reset();
    worker_ = nullptr;
    self_ = nullptr;  // May delete this.
  }

  const int64_t id_;
  raw_ptr<Registration> registration_;
  const GURL script_;
  const mojom::ScriptType type_;
  State state_ = State::kParsed;
  bool handles_fetch_ = false;
  bool skips_waiting_ = false;
  std::vector<WorkerObject*> objects_;
  scoped_refptr<KeptScripts> scripts_ = base::MakeRefCounted<KeptScripts>();

  std::unique_ptr<blink::WebEmbeddedWorker> worker_;
  scoped_refptr<Version> self_;  // While there is a thread.
  bool running_ = false;
  bool stopping_ = false;
  int events_ = 0;
  std::vector<base::OnceCallback<void(Problem)>> starting_;
  mojo::Remote<mojom::ServiceWorker> service_worker_;
  mojo::Remote<mojom::ControllerServiceWorker> controller_;
  mojo::AssociatedReceiver<mojom::ServiceWorkerHost> host_{this};
  // For the thread to take.
  mojo::PendingReceiver<mojom::ServiceWorker> service_worker_receiver_;
  mojo::PendingReceiver<mojom::ControllerServiceWorker> controller_receiver_;
  // The thread's own.
  raw_ptr<blink::WebServiceWorkerContextProxy> proxy_ = nullptr;
};

// A scope of a site's for which there is a service worker.
class Registration final : public base::RefCounted<Registration> {
 public:
  using Result =
      base::OnceCallback<void(Problem, scoped_refptr<Registration>)>;

  Registration(Site site, const GURL& scope) : id_(NextId()),
                                               site_(std::move(site)),
                                               scope_(scope) {}

  static int64_t NextId() {
    static int64_t last = 0;
    return ++last;
  }
  static std::list<scoped_refptr<Registration>>& All() {
    static base::NoDestructor<std::list<scoped_refptr<Registration>>> all;
    return *all;
  }
  static bool IsOf(const Registration& one, const Site& site) {
    return one.site_.partition == site.partition &&
           one.site_.origin->IsSameOriginWith(site.origin.get());
  }
  // That with the longest scope that holds `url`.
  static scoped_refptr<Registration> For(const Site& site, const GURL& url) {
    scoped_refptr<Registration> best;
    for (const auto& one : All()) {
      if (IsOf(*one, site) &&
          blink::ServiceWorkerScopeMatches(one->scope_, url) &&
          (!best || one->scope_.spec().size() > best->scope_.spec().size())) {
        best = one;
      }
    }
    return best;
  }

  static void Register(const Site& site,
                       const GURL& scope,
                       const GURL& script,
                       mojom::ScriptType type,
                       mojom::ServiceWorkerUpdateViaCache via_cache,
                       Result result) {
    scoped_refptr<Registration> registration;
    for (const auto& one : All()) {
      if (IsOf(*one, site) && one->scope_ == scope) {
        registration = one;
      }
    }
    if (registration) {
      const Version* newest = registration->newest();
      if (newest && newest->script() == script && newest->type() == type) {
        registration->via_cache_ = via_cache;
        std::move(result).Run({}, registration);
        registration->Update(base::DoNothing());
        return;
      }
    } else {
      registration = base::MakeRefCounted<Registration>(site, scope);
      All().push_back(registration);
    }
    registration->via_cache_ = via_cache;
    registration->Install(script, type, std::move(result));
  }

  // Fetches and runs `script`, and has it take over.
  void Install(const GURL& script, mojom::ScriptType type, Result result) {
    auto version = base::MakeRefCounted<Version>(this, script, type);
    version->Start(base::BindOnce(
        [](scoped_refptr<Registration> self, scoped_refptr<Version> version,
           Result result, Problem problem) {
          if (problem.type != ErrorType::kNone) {
            version->SetState(State::kRedundant);
            version->OrphanedByRegistration();
            self->DropIfEmpty();
            problem.message = "Failed to register a ServiceWorker for scope ('" +
                              self->scope_.spec() + "') with script ('" +
                              version->script().spec() +
                              "'): " + problem.message;
            std::move(result).Run(std::move(problem), nullptr);
            return;
          }
          if (self->installing_) {
            self->Retire(self->installing_);
          }
          self->installing_ = version;
          version->SetState(State::kInstalling);
          std::move(result).Run({}, self);
          self->Changed(true, false, false);
          self->ForObjects(
              [](RegistrationObject& one) { one.UpdateFound(); });
          version->Dispatch(
              base::BindOnce([](mojom::ServiceWorker& worker,
                                Version::Done done) {
                worker.DispatchInstallEvent(base::BindOnce(
                    [](Version::Done done, EventStatus status, uint32_t) {
                      std::move(done).Run(status);
                    },
                    std::move(done)));
              }),
              base::BindOnce(&Registration::Installed, self, version));
        },
        base::WrapRefCounted(this), version, std::move(result)));
  }

  // Installs the scripts anew if the server has others by now. `done` hears what
  // went wrong, if something did.
  void Update(base::OnceCallback<void(Problem)> done) {
    const Version* newest = this->newest();
    if (!newest || newest->scripts().scripts.empty()) {
      std::move(done).Run({});
      return;
    }
    updated_ = base::TimeTicks::Now();
    Compare(base::WrapRefCounted(newest), 0, std::move(done));
  }
  // A page was opened, which is when to look for a new script; but after it has
  // what it needs, and not each time.
  void UpdateSoon() {
    if (base::TimeTicks::Now() - updated_ < base::Minutes(1)) {
      return;
    }
    updated_ = base::TimeTicks::Now();
    Runner()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(
            [](scoped_refptr<Registration> self) {
              if (std::ranges::contains(All(), self)) {
                self->Update(base::DoNothing());
              }
            },
            base::WrapRefCounted(this)),
        base::Seconds(5));
  }

  // The worker that waits takes over, if nothing keeps it from that.
  void MaybeActivate();

  void Unregister() {
    std::erase(All(), this);
    for (scoped_refptr<Version>* one : {&installing_, &waiting_, &active_}) {
      if (*one) {
        Retire(*one);
      }
    }
    Changed(true, true, true);
    Save(site_);
  }

  const Version* newest() const {
    return installing_ ? installing_.get()
           : waiting_  ? waiting_.get()
                       : active_.get();
  }

  void Changed(bool installing, bool waiting, bool active) {
    ForObjects([&](RegistrationObject& one) {
      one.Changed(installing, waiting, active);
    });
  }
  template <typename Function>
  void ForObjects(Function function) {
    const std::vector<RegistrationObject*> objects = objects_;
    for (RegistrationObject* one : objects) {
      function(*one);
    }
  }
  void Add(RegistrationObject* object) { objects_.push_back(object); }
  void Remove(RegistrationObject* object) { std::erase(objects_, object); }

  // What the host keeps of a site's: each that has an active worker, and that
  // worker's scripts. One list more names the sites that have any.
  static void Save(const Site& site);
  static void Load(const GURL& url, base::OnceClosure then);
  void Restore(scoped_refptr<Version> version,
               mojom::ServiceWorkerUpdateViaCache via_cache) {
    active_ = std::move(version);
    via_cache_ = via_cache;
  }

  int64_t id() const { return id_; }
  const Site& site() const { return site_; }
  const GURL& scope() const { return scope_; }
  mojom::ServiceWorkerUpdateViaCache via_cache() const { return via_cache_; }
  const scoped_refptr<Version>& installing() const { return installing_; }
  const scoped_refptr<Version>& waiting() const { return waiting_; }
  const scoped_refptr<Version>& active() const { return active_; }

 private:
  friend class base::RefCounted<Registration>;
  ~Registration() = default;

  void Compare(scoped_refptr<const Version> version,
               size_t at,
               base::OnceCallback<void(Problem)> done) {
    if (at == version->scripts().scripts.size()) {
      std::move(done).Run({});
      return;
    }
    const GURL url(version->scripts().scripts[at].url);
    RequestContext context;
    context.mode = at ? network::mojom::RequestMode::kNoCors
                      : network::mojom::RequestMode::kSameOrigin;
    context.credentials = network::mojom::CredentialsMode::kSameOrigin;
    context.initiator = site_.origin->ToUrlOrigin();
    context.top_frame_origin = *context.initiator;
    context.site_for_cookies =
        net::SiteForCookies::FromOrigin(*context.initiator);
    context.destination =
        at ? network::mojom::RequestDestination::kScript
           : network::mojom::RequestDestination::kServiceWorker;
    StartHostFetch(
        url, "GET",
        at ? "Accept: */*\nCache-Control: max-age=0\n"
           : "Accept: */*\nCache-Control: max-age=0\nService-Worker: script\n",
        std::string(),
        base::BindOnce(
            [](scoped_refptr<Registration> self,
               scoped_refptr<const Version> version, size_t at,
               base::OnceCallback<void(Problem)> done, HostResponse response) {
              if (!response.ok || response.status < 200 ||
                  response.status >= 300) {
                std::move(done).Run(
                    {ErrorType::kNetwork,
                     "Failed to update a ServiceWorker: the script could not "
                     "be fetched."});
                return;
              }
              if (self->newest() != version.get()) {
                std::move(done).Run({});
                return;
              }
              if (response.body == version->scripts().scripts[at].body) {
                self->Compare(std::move(version), at + 1, std::move(done));
                return;
              }
              self->Install(
                  version->script(), version->type(),
                  base::BindOnce(
                      [](base::OnceCallback<void(Problem)> done,
                         Problem problem, scoped_refptr<Registration>) {
                        std::move(done).Run(std::move(problem));
                      },
                      std::move(done)));
            },
            base::WrapRefCounted(this), version, at, std::move(done)),
        std::move(context));
  }

  // Another has its place, or nobody does.
  static void Retire(scoped_refptr<Version>& place) {
    const scoped_refptr<Version> version = std::move(place);
    place = nullptr;
    version->SetState(State::kRedundant);
    version->OrphanedByRegistration();
    version->Stop();
  }
  void DropIfEmpty() {
    if (!installing_ && !waiting_ && !active_) {
      const scoped_refptr<Registration> self(this);
      std::erase(All(), self);
    }
  }
  void Installed(scoped_refptr<Version> version, EventStatus status) {
    if (installing_ != version) {
      return;  // Replaced in the meantime.
    }
    if (status != EventStatus::COMPLETED) {
      Retire(installing_);
      Changed(true, false, false);
      DropIfEmpty();
      return;
    }
    if (waiting_) {
      Retire(waiting_);
    }
    waiting_ = std::move(installing_);
    installing_ = nullptr;
    Changed(true, true, false);
    version->scripts().sealed = true;
    version->SetState(State::kInstalled);
    MaybeActivate();
  }

  const int64_t id_;
  const Site site_;
  const GURL scope_;
  mojom::ServiceWorkerUpdateViaCache via_cache_ =
      mojom::ServiceWorkerUpdateViaCache::kImports;
  scoped_refptr<Version> installing_, waiting_, active_;
  std::vector<RegistrationObject*> objects_;
  base::TimeTicks updated_;
};

blink::WebServiceWorkerObjectInfo ToWeb(mojom::ServiceWorkerObjectInfoPtr info) {
  if (!info) {
    return blink::WebServiceWorkerObjectInfo(
        mojom::kInvalidServiceWorkerVersionId, State::kParsed, blink::WebURL(),
        mojo::NullAssociatedRemote(), mojo::NullAssociatedReceiver());
  }
  return blink::WebServiceWorkerObjectInfo(
      info->version_id, info->state, blink::WebURL(blink::KURL(info->url)),
      std::move(info->host_remote), std::move(info->receiver));
}
blink::WebServiceWorkerRegistrationObjectInfo ToWeb(
    mojom::ServiceWorkerRegistrationObjectInfoPtr info) {
  if (!info) {
    return blink::WebServiceWorkerRegistrationObjectInfo(
        mojom::kInvalidServiceWorkerRegistrationId, blink::WebURL(),
        mojom::ServiceWorkerUpdateViaCache::kImports,
        mojo::NullAssociatedRemote(), mojo::NullAssociatedReceiver(),
        ToWeb(mojom::ServiceWorkerObjectInfoPtr()),
        ToWeb(mojom::ServiceWorkerObjectInfoPtr()),
        ToWeb(mojom::ServiceWorkerObjectInfoPtr()));
  }
  return blink::WebServiceWorkerRegistrationObjectInfo(
      info->registration_id, blink::WebURL(blink::KURL(info->scope)),
      info->update_via_cache, std::move(info->host_remote),
      std::move(info->receiver), ToWeb(std::move(info->installing)),
      ToWeb(std::move(info->waiting)), ToWeb(std::move(info->active)));
}

// A page, as its service worker sees it. It ends with the page's document.
class Client final : public base::RefCounted<Client> {
 public:
  static scoped_refptr<Client> Of(blink::LocalDOMWindow* window) {
    Purge();
    for (const auto& one : Clients()) {
      if (one->window_ == window) {
        return one;
      }
    }
    auto client = base::WrapRefCounted(new Client(window));
    Clients().push_back(client);
    return client;
  }
  static scoped_refptr<Client> Find(const std::string& id) {
    for (const auto& one : Clients()) {
      if (one->id_ == id) {
        return one;
      }
    }
    return nullptr;
  }
  // Drops those whose documents are gone, and lets workers take over that they
  // kept from it.
  static void Purge() {
    std::vector<scoped_refptr<Client>> gone;
    for (const auto& one : Clients()) {
      if (!one->window_ || one->window_->IsContextDestroyed()) {
        gone.push_back(one);
      }
    }
    for (const auto& one : gone) {
      std::erase(Clients(), one);
      const scoped_refptr<Version> controller = std::move(one->controller_);
      if (controller && controller->registration()) {
        controller->registration()->MaybeActivate();
      }
    }
  }

  // Of the page's navigator.serviceWorker, while a script has used that.
  void SetScript(blink::WebServiceWorkerProviderClient* script) {
    script_ = script;
    if (script_ && controller_) {
      script_->SetController(
          ToWeb(WorkerObject::Make(controller_, this, /*alone=*/true)),
          /*should_notify_controller_change=*/false);
    }
  }
  void WhenReady(
      blink::WebServiceWorkerProvider::GetRegistrationForReadyCallback
          callback) {
    ready_.push_back(std::move(callback));
    CheckReady();
  }
  // Once there is an active worker for this page.
  void CheckReady() {
    if (ready_.empty()) {
      return;
    }
    scoped_refptr<Registration> one = Registration::For(site_, url_);
    if (!one || !one->active()) {
      return;
    }
    auto ready = std::move(ready_);
    for (auto& callback : ready) {
      std::move(callback).Run(
          ToWeb(RegistrationObject::Make(one, this, /*alone=*/true)));
    }
  }

  void SetController(scoped_refptr<Version> version) {
    controller_ = std::move(version);
    if (script_) {
      script_->SetController(
          ToWeb(controller_
                    ? WorkerObject::Make(controller_, this, /*alone=*/true)
                    : nullptr),
          /*should_notify_controller_change=*/true);
    }
  }
  void Receive(scoped_refptr<Version> source,
               blink::TransferableMessage message) {
    if (script_) {
      script_->ReceiveMessage(
          ToWeb(WorkerObject::Make(std::move(source), this, /*alone=*/true)),
          std::move(message));
    }
  }

  mojom::ServiceWorkerClientInfoPtr Describe() const {
    auto info = mojom::ServiceWorkerClientInfo::New();
    info->url = url_;
    info->client_uuid = id_;
    info->client_type = mojom::ServiceWorkerClientType::kWindow;
    info->creation_time = created_;
    blink::LocalFrame* frame = window_ ? window_->GetFrame() : nullptr;
    if (frame) {
      info->frame_type = frame->IsMainFrame()
                             ? mojom::RequestContextFrameType::kTopLevel
                             : mojom::RequestContextFrameType::kNested;
      blink::Page* page = frame->GetPage();
      info->page_hidden = !page || !page->IsPageVisible();
      info->is_focused =
          page && page->GetFocusController().FocusedFrame() == frame;
    }
    return info;
  }

  // Has the host bring its tab to the front.
  bool Focus() const {
    blink::LocalFrame* frame = window_ ? window_->GetFrame() : nullptr;
    auto* web_frame = blink::WebLocalFrameImpl::FromFrame(frame);
    const Tab* tab = web_frame ? Tab::Of(web_frame->ViewImpl()) : nullptr;
    if (!tab) {
      return false;
    }
    base::DictValue message;
    message.Set("type", "tabFocus");
    message.Set("tab", tab->id());
    NotifyHost(std::move(message));
    return true;
  }

  const std::string& id() const { return id_; }
  const Site& site() const { return site_; }
  const GURL& url() const { return url_; }
  const scoped_refptr<Version>& controller() const { return controller_; }

 private:
  friend class base::RefCounted<Client>;
  explicit Client(blink::LocalDOMWindow* window)
      : window_(window), site_(Site::Of(window)), url_(window->Url()) {
    if (scoped_refptr<Registration> one = Registration::For(site_, url_)) {
      controller_ = one->active();
    }
  }
  ~Client() = default;

  const blink::WeakPersistent<blink::LocalDOMWindow> window_;
  const Site site_;
  const GURL url_;
  const std::string id_ = base::Uuid::GenerateRandomV4().AsLowercaseString();
  const base::TimeTicks created_ = base::TimeTicks::Now();
  raw_ptr<blink::WebServiceWorkerProviderClient> script_ = nullptr;
  scoped_refptr<Version> controller_;
  std::vector<blink::WebServiceWorkerProvider::GetRegistrationForReadyCallback>
      ready_;
};

std::list<scoped_refptr<Client>>& Clients() {
  static base::NoDestructor<std::list<scoped_refptr<Client>>> clients;
  return *clients;
}

// A page's navigator.serviceWorker.
class Provider final : public blink::WebServiceWorkerProvider {
 public:
  explicit Provider(scoped_refptr<Client> client) : client_(std::move(client)) {}
  ~Provider() override { client_->SetScript(nullptr); }

  // blink::WebServiceWorkerProvider:
  void SetClient(blink::WebServiceWorkerProviderClient* script) override {
    client_->SetScript(script);
  }
  void RegisterServiceWorker(
      const blink::WebURL& scope,
      const blink::WebURL& script,
      mojom::ScriptType type,
      mojom::ServiceWorkerUpdateViaCache via_cache,
      const blink::WebFetchClientSettingsObject&,
      std::unique_ptr<WebServiceWorkerRegistrationCallbacks> callbacks)
      override {
    Registration::Register(
        client_->site(), GURL(blink::KURL(scope)), GURL(blink::KURL(script)), type,
        via_cache,
        base::BindOnce(
            [](base::WeakPtr<Provider> self,
               std::unique_ptr<WebServiceWorkerRegistrationCallbacks> callbacks,
               Problem problem, scoped_refptr<Registration> registration) {
              if (!self) {
                return;
              }
              if (!registration) {
                callbacks->OnError(blink::WebServiceWorkerError(
                    problem.type,
                    blink::WebString::FromUtf8(problem.message)));
                return;
              }
              callbacks->OnSuccess(ToWeb(RegistrationObject::Make(
                  std::move(registration), self->client_.get(), /*alone=*/true)));
            },
            weak_factory_.GetWeakPtr(), std::move(callbacks)));
  }
  void GetRegistration(
      const blink::WebURL& url,
      std::unique_ptr<WebServiceWorkerGetRegistrationCallbacks> callbacks)
      override {
    scoped_refptr<Registration> one =
        Registration::For(client_->site(), GURL(blink::KURL(url)));
    callbacks->OnSuccess(ToWeb(
        one ? RegistrationObject::Make(std::move(one), client_.get(), /*alone=*/true)
            : nullptr));
  }
  void GetRegistrations(
      std::unique_ptr<WebServiceWorkerGetRegistrationsCallbacks> callbacks)
      override {
    std::vector<blink::WebServiceWorkerRegistrationObjectInfo> all;
    for (const auto& one : Registration::All()) {
      if (Registration::IsOf(*one, client_->site())) {
        all.push_back(
            ToWeb(RegistrationObject::Make(one, client_.get(), /*alone=*/true)));
      }
    }
    callbacks->OnSuccess(std::move(all));
  }
  void GetRegistrationForReady(GetRegistrationForReadyCallback callback)
      override {
    client_->WhenReady(std::move(callback));
  }
  bool ValidateScopeAndScriptURL(const blink::WebURL& scope,
                                 const blink::WebURL& script,
                                 blink::WebString* message) override {
    std::string error;
    if (blink::ServiceWorkerScopeOrScriptUrlContainsDisallowedCharacter(
            GURL(blink::KURL(scope)), GURL(blink::KURL(script)), &error)) {
      *message = blink::WebString::FromUtf8(error);
      return false;
    }
    return true;
  }

 private:
  const scoped_refptr<Client> client_;
  base::WeakPtrFactory<Provider> weak_factory_{this};
};

// WorkerObject:

WorkerObject::WorkerObject(scoped_refptr<Version> version, Client* client)
    : version_(std::move(version)), client_(client ? client->id() : "") {
  version_->Add(this);
}
WorkerObject::~WorkerObject() {
  version_->Remove(this);
}
mojom::ServiceWorkerObjectInfoPtr WorkerObject::Make(
    scoped_refptr<Version> version,
    Client* client,
    bool alone) {
  if (!version) {
    return nullptr;
  }
  auto info = mojom::ServiceWorkerObjectInfo::New();
  info->version_id = version->id();
  info->state = version->state();
  info->url = version->script();
  auto* object = new WorkerObject(std::move(version), client);
  info->receiver = ReceiverFor(object->object_, alone);
  info->host_remote = RemoteFor(object->host_, alone);
  object->host_.set_disconnect_handler(
      base::BindOnce(&WorkerObject::Gone, base::Unretained(object)));
  return info;
}
void WorkerObject::PostMessageToServiceWorker(
    blink::TransferableMessage message) {
  const scoped_refptr<Client> client = Client::Find(client_);
  auto event = mojom::ExtendableMessageEvent::New();
  event->message = std::move(message);
  event->source_origin = url::Origin::Create(version_->script());
  if (client) {
    event->source_info_for_client = client->Describe();
  } else {
    event->source_info_for_service_worker =
        WorkerObject::Make(version_, nullptr, /*alone=*/false);
  }
  version_->Dispatch(
      base::BindOnce(
          [](mojom::ExtendableMessageEventPtr event,
             mojom::ServiceWorker& worker, Version::Done done) {
            worker.DispatchExtendableMessageEvent(std::move(event),
                                                  std::move(done));
          },
          std::move(event)),
      base::DoNothing());
}

// RegistrationObject:

RegistrationObject::RegistrationObject(scoped_refptr<Registration> registration,
                                       Client* client,
                                       bool alone)
    : registration_(std::move(registration)),
      client_(client ? client->id() : ""),
      alone_(alone) {
  registration_->Add(this);
}
RegistrationObject::~RegistrationObject() {
  registration_->Remove(this);
}
mojom::ServiceWorkerRegistrationObjectInfoPtr RegistrationObject::Make(
    scoped_refptr<Registration> registration,
    Client* client,
    bool alone) {
  auto info = mojom::ServiceWorkerRegistrationObjectInfo::New();
  info->registration_id = registration->id();
  info->scope = registration->scope();
  info->update_via_cache = registration->via_cache();
  info->installing =
      WorkerObject::Make(registration->installing(), client, alone);
  info->waiting = WorkerObject::Make(registration->waiting(), client, alone);
  info->active = WorkerObject::Make(registration->active(), client, alone);
  auto* object =
      new RegistrationObject(std::move(registration), client, alone);
  info->receiver = ReceiverFor(object->object_, alone);
  info->host_remote = RemoteFor(object->host_, alone);
  object->host_.set_disconnect_handler(
      base::BindOnce(&RegistrationObject::Gone, base::Unretained(object)));
  return info;
}
void RegistrationObject::Changed(bool installing, bool waiting, bool active) {
  // These go with a message of the object's own line.
  const scoped_refptr<Client> client = Client::Find(client_);
  object_->SetServiceWorkerObjects(
      mojom::ChangedServiceWorkerObjectsMask::New(installing, waiting, active),
      installing ? WorkerObject::Make(registration_->installing(), client.get(), false)
                 : nullptr,
      waiting ? WorkerObject::Make(registration_->waiting(), client.get(), false)
              : nullptr,
      active ? WorkerObject::Make(registration_->active(), client.get(), false)
             : nullptr);
}
void RegistrationObject::Update(mojom::FetchClientSettingsObjectPtr,
                                UpdateCallback callback) {
  const Version* newest = registration_->newest();
  if (!newest) {
    std::move(callback).Run(ErrorType::kState, "There is no script.");
    return;
  }
  registration_->Update(base::BindOnce(
      [](UpdateCallback callback, Problem problem) {
        std::move(callback).Run(problem.type,
                                problem.type == ErrorType::kNone
                                    ? std::nullopt
                                    : std::make_optional(problem.message));
      },
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(
          std::move(callback), ErrorType::kAbort, "The page has gone.")));
}
void RegistrationObject::Unregister(UnregisterCallback callback) {
  registration_->Unregister();
  std::move(callback).Run(ErrorType::kNone, std::nullopt);
}

// Version:

Version::Version(Registration* registration,
                 const GURL& script,
                 mojom::ScriptType type)
    : id_(Registration::NextId()),
      registration_(registration),
      script_(script),
      type_(type) {}

scoped_refptr<blink::WebServiceWorkerFetchContext>
Version::CreateWorkerFetchContextOnInitiatorThread() {
  return CreateServiceWorkerFetchContext(registration_->site(), scripts_);
}

void Version::StartNow() {
  if (!registration_) {  // Given up in the meantime.
    Started({ErrorType::kAbort, "The registration is gone."});
    return;
  }
  const Site& site = registration_->site();
  self_ = this;
  worker_ = blink::WebEmbeddedWorker::Create(this);
  service_worker_receiver_ = service_worker_.BindNewPipeAndPassReceiver();
  controller_.reset();
  controller_receiver_ = controller_.BindNewPipeAndPassReceiver();

  mojo::PendingAssociatedRemote<mojom::AssociatedInterfaceProvider> from_here;
  mojo::MakeSelfOwnedAssociatedReceiver(
      std::make_unique<NoAssociatedInterfaces>(),
      from_here.InitWithNewEndpointAndPassReceiver());
  mojo::AssociatedRemote<mojom::AssociatedInterfaceProvider> from_there;
  auto there = from_there.BindNewEndpointAndPassReceiver();
  service_worker_->InitializeGlobalScope(
      host_.BindNewEndpointAndPassRemote(), std::move(from_here),
      std::move(there),
      RegistrationObject::Make(registration_.get(), nullptr, /*alone=*/false),
      WorkerObject::Make(this, nullptr, /*alone=*/false),
      mojom::FetchHandlerExistence::UNKNOWN, mojom::AncestorFrameType::kNormalFrame,
      blink::StorageKey::CreateFirstParty(site.origin->ToUrlOrigin()));

  auto data = std::make_unique<blink::WebEmbeddedWorkerStartData>(
      blink::WebFetchClientSettingsObject(
          blink::WebPolicyContainerPolicies(), blink::WebURL(),
          mojom::InsecureRequestsPolicy::kDoNotUpgrade));
  data->script_url = blink::WebURL(blink::KURL(script_));
  data->user_agent = blink::Platform::Current()->UserAgent();
  data->ua_metadata = blink::Platform::Current()->UserAgentMetadata();
  data->script_type = type_;
  data->devtools_worker_token = base::UnguessableToken::Create();

  mojo::PendingRemote<mojom::WorkerContentSettingsProxy> settings;
  mojo::MakeSelfOwnedReceiver(std::make_unique<AllowAll>(),
                              settings.InitWithNewPipeAndPassReceiver());
  worker_->StartWorkerContext(
      std::move(data), /*installed_scripts_manager_params=*/nullptr,
      std::move(settings), /*cache_storage=*/mojo::NullRemote(),
      CreateServiceWorkerBroker(site),
      blink::InterfaceRegistry::GetEmptyInterfaceRegistry(), Runner(),
      mojo::NullReceiver(), mojo::NullReceiver());
}

void Version::GetClients(mojom::ServiceWorkerClientQueryOptionsPtr options,
                         GetClientsCallback callback) {
  std::vector<mojom::ServiceWorkerClientInfoPtr> clients;
  if (registration_ &&
      (options->client_type == mojom::ServiceWorkerClientType::kWindow ||
       options->client_type == mojom::ServiceWorkerClientType::kAll)) {
    for (const auto& one : Clients()) {
      if (Registration::IsOf(*registration_, one->site()) &&
          (options->include_uncontrolled || one->controller() == this)) {
        clients.push_back(one->Describe());
      }
    }
  }
  std::move(callback).Run(std::move(clients));
}
void Version::FocusClient(const std::string& id,
                          FocusClientCallback callback) {
  const scoped_refptr<Client> client = Client::Find(id);
  if (!client || !registration_ ||
      !Registration::IsOf(*registration_, client->site()) ||
      !client->Focus()) {
    std::move(callback).Run(mojom::FocusResult::NewErrorCode(
        mojom::FocusError::CLIENT_NOT_FOUND));
    return;
  }
  // As it will be once the host has done so.
  mojom::ServiceWorkerClientInfoPtr info = client->Describe();
  info->page_hidden = false;
  info->is_focused = true;
  std::move(callback).Run(mojom::FocusResult::NewClient(std::move(info)));
}
void Version::GetClient(const std::string& id, GetClientCallback callback) {
  const scoped_refptr<Client> one = Client::Find(id);
  const bool same =
      one && registration_ && Registration::IsOf(*registration_, one->site());
  std::move(callback).Run(same ? one->Describe() : nullptr);
}
void Version::PostMessageToClient(const std::string& id,
                                  blink::TransferableMessage message) {
  const scoped_refptr<Client> one = Client::Find(id);
  if (one && registration_ && Registration::IsOf(*registration_, one->site())) {
    one->Receive(this, std::move(message));
  }
}
void Version::SkipWaiting(SkipWaitingCallback callback) {
  skips_waiting_ = true;
  std::move(callback).Run(true);
  if (registration_) {
    registration_->MaybeActivate();
  }
}
void Version::ClaimClients(ClaimClientsCallback callback) {
  if (state_ != State::kActivating && state_ != State::kActivated) {
    std::move(callback).Run(
        ErrorType::kState,
        "Only the active worker can claim clients.");
    return;
  }
  const scoped_refptr<Version> self(this);
  const std::list<scoped_refptr<Client>> clients = Clients();
  for (const auto& one : clients) {
    if (registration_ && Registration::IsOf(*registration_, one->site()) &&
        one->controller() != this &&
        Registration::For(one->site(), one->url()).get() ==
            registration_.get()) {
      one->SetController(this);
    }
  }
  std::move(callback).Run(ErrorType::kNone, std::nullopt);
}

// Registration:

void Registration::MaybeActivate() {
  if (!waiting_) {
    return;
  }
  if (active_ && !waiting_->skips_waiting()) {
    for (const auto& one : Clients()) {
      if (one->controller() == active_) {
        return;  // A page still has the one before.
      }
    }
  }
  const scoped_refptr<Registration> self(this);
  const scoped_refptr<Version> before = active_;
  if (active_) {
    Retire(active_);
  }
  active_ = std::move(waiting_);
  waiting_ = nullptr;
  const scoped_refptr<Version> version = active_;
  Changed(false, true, true);
  version->SetState(State::kActivating);
  const std::list<scoped_refptr<Client>> clients = Clients();
  for (const auto& one : clients) {
    if (before && one->controller() == before) {
      one->SetController(version);
    }
  }
  // After what the pages' objects are told of its state, which takes a task.
  Runner()->PostTask(FROM_HERE, base::BindOnce([] {
                       const std::list<scoped_refptr<Client>> all = Clients();
                       for (const auto& one : all) {
                         one->CheckReady();
                       }
                     }));
  version->Dispatch(
      base::BindOnce([](mojom::ServiceWorker& worker, Version::Done done) {
        worker.DispatchActivateEvent(std::move(done));
      }),
      base::BindOnce(
          [](scoped_refptr<Registration> self, scoped_refptr<Version> version,
             EventStatus) {
            // However that went.
            if (self->active_ == version) {
              version->SetState(State::kActivated);
              Save(self->site_);
            }
          },
          self, version));
}

constexpr char kSites[] = "manganese:service-workers";
constexpr char kList[] = "list";

std::string PartitionOf(const Site& site) {
  return site.partition.empty() ? "service workers"
                                : "service workers " + site.partition;
}

// The origins that have service workers, as far as is known. Only for those is
// anything else read.
struct Known {
  bool loaded = false;
  std::vector<base::OnceClosure> waiting;
  std::set<std::string> origins;
  std::set<std::string> read;  // Of them.

  static Known& Get() {
    static base::NoDestructor<Known> known;
    return *known;
  }
};

std::optional<base::Value> ReadJson(bool ok, const std::vector<uint8_t>& bytes) {
  return ok ? base::JSONReader::Read(base::as_string_view(base::span(bytes)),
                                     base::JSON_PARSE_RFC)
            : std::nullopt;
}

void Registration::Save(const Site& site) {
  // Those within other sites' pages last as long as manganese runs.
  if (!site.partition.empty() || site.origin->IsOpaque()) {
    return;
  }
  const std::string origin = site.origin->ToString().Utf8();
  const std::string partition = PartitionOf(site);
  base::ListValue list;
  for (const auto& one : All()) {
    if (!IsOf(*one, site) || !one->active_) {
      continue;
    }
    const Version& version = *one->active_;
    base::DictValue value;
    value.Set("scope", one->scope_.spec());
    value.Set("script", version.script().spec());
    value.Set("type", static_cast<int>(version.type()));
    value.Set("cache", static_cast<int>(one->via_cache_));
    value.Set("fetch", version.handles_fetch());
    base::ListValue scripts;
    for (KeptScripts::Script& script : version.scripts().scripts) {
      if (script.file.empty()) {
        script.file =
            "script-" + base::Uuid::GenerateRandomV4().AsLowercaseString();
        HostFile(origin, partition, "write", script.file, script.body,
                 base::DoNothing());
      }
      base::DictValue kept;
      kept.Set("url", script.url);
      kept.Set("status", script.status);
      kept.Set("mime", script.mime_type);
      kept.Set("charset", script.charset);
      kept.Set("file", script.file);
      base::ListValue headers;
      for (const auto& [name, text] : script.headers) {
        headers.Append(base::ListValue().Append(name).Append(text));
      }
      kept.Set("headers", std::move(headers));
      scripts.Append(std::move(kept));
    }
    value.Set("scripts", std::move(scripts));
    list.Append(std::move(value));
  }
  const bool any = !list.empty();
  // After the scripts, as the host does these in turn.
  HostFile(origin, partition, "write", kList,
           base::as_byte_span(base::WriteJson(list).value_or("[]")),
           base::DoNothing());
  Known& known = Known::Get();
  known.read.insert(origin);
  if (any ? known.origins.insert(origin).second : known.origins.erase(origin)) {
    base::ListValue origins;
    for (const std::string& one : known.origins) {
      origins.Append(one);
    }
    HostFile(kSites, "", "write", kList,
             base::as_byte_span(base::WriteJson(origins).value_or("[]")),
             base::DoNothing());
  }
}

// Reads the bodies of `scripts` from number `at` on.
void ReadScripts(std::string origin,
                 std::string partition,
                 scoped_refptr<KeptScripts> scripts,
                 size_t at,
                 base::OnceCallback<void(bool)> done) {
  if (at == scripts->scripts.size()) {
    std::move(done).Run(at > 0);
    return;
  }
  const std::string file = scripts->scripts[at].file;
  HostFile(origin, partition, "read", file, {},
           base::BindOnce(
               [](std::string origin, std::string partition,
                  scoped_refptr<KeptScripts> scripts, size_t at,
                  base::OnceCallback<void(bool)> done, bool ok,
                  std::vector<uint8_t> bytes) {
                 if (!ok) {
                   std::move(done).Run(false);
                   return;
                 }
                 scripts->scripts[at].body = std::move(bytes);
                 ReadScripts(std::move(origin), std::move(partition), scripts,
                             at + 1, std::move(done));
               },
               origin, partition, scripts, at, std::move(done)));
}

void Registration::Load(const GURL& url, base::OnceClosure then) {
  Known& known = Known::Get();
  if (!known.loaded) {
    known.waiting.push_back(
        base::BindOnce(&Registration::Load, url, std::move(then)));
    if (known.waiting.size() == 1) {
      HostFile(kSites, "", "read", kList, {},
               base::BindOnce([](bool ok, std::vector<uint8_t> bytes) {
                 Known& known = Known::Get();
                 const std::optional<base::Value> value = ReadJson(ok, bytes);
                 if (value && value->is_list()) {
                   for (const base::Value& one : value->GetList()) {
                     if (one.is_string()) {
                       known.origins.insert(one.GetString());
                     }
                   }
                 }
                 known.loaded = true;
                 std::vector<base::OnceClosure> waiting =
                     std::move(known.waiting);
                 for (base::OnceClosure& one : waiting) {
                   std::move(one).Run();
                 }
               }));
    }
    return;
  }
  Site site;
  site.origin =
      blink::SecurityOrigin::CreateFromUrlOrigin(url::Origin::Create(url));
  const std::string origin = site.origin->ToString().Utf8();
  site.asking = origin;
  if (!known.origins.contains(origin) || !known.read.insert(origin).second) {
    std::move(then).Run();
    return;
  }
  const std::string partition = PartitionOf(site);
  HostFile(
      origin, partition, "read", kList, {},
      base::BindOnce(
          [](Site site, std::string origin, std::string partition,
             base::OnceClosure then, bool ok, std::vector<uint8_t> bytes) {
            const std::optional<base::Value> value = ReadJson(ok, bytes);
            if (!value || !value->is_list()) {
              std::move(then).Run();
              return;
            }
            const base::RepeatingClosure arrived = base::BarrierClosure(
                static_cast<int>(value->GetList().size()), std::move(then));
            for (const base::Value& one : value->GetList()) {
              const base::DictValue* dict = one.GetIfDict();
              const std::string* scope =
                  dict ? dict->FindString("scope") : nullptr;
              const std::string* main =
                  dict ? dict->FindString("script") : nullptr;
              const base::ListValue* kept =
                  dict ? dict->FindList("scripts") : nullptr;
              if (!scope || !main || !kept) {
                arrived.Run();
                continue;
              }
              auto scripts = base::MakeRefCounted<KeptScripts>();
              scripts->sealed = true;
              for (const base::Value& item : *kept) {
                const base::DictValue& from = item.GetDict();
                const auto text = [&](const char* name) {
                  const std::string* found = from.FindString(name);
                  return found ? *found : std::string();
                };
                KeptScripts::Script script;
                script.url = text("url");
                script.status = from.FindInt("status").value_or(200);
                script.mime_type = text("mime");
                script.charset = text("charset");
                script.file = text("file");
                if (const base::ListValue* headers = from.FindList("headers")) {
                  for (const base::Value& header : *headers) {
                    const base::ListValue& pair = header.GetList();
                    if (pair.size() == 2) {
                      script.headers.emplace_back(pair[0].GetString(),
                                                  pair[1].GetString());
                    }
                  }
                }
                scripts->scripts.push_back(std::move(script));
              }
              auto registration =
                  base::MakeRefCounted<Registration>(site, GURL(*scope));
              auto version = base::MakeRefCounted<Version>(
                  registration.get(), GURL(*main),
                  static_cast<mojom::ScriptType>(
                      dict->FindInt("type").value_or(0)));
              version->Restore(scripts, dict->FindBool("fetch").value_or(true));
              registration->Restore(
                  version, static_cast<mojom::ServiceWorkerUpdateViaCache>(
                               dict->FindInt("cache").value_or(0)));
              ReadScripts(origin, partition, scripts, 0,
                          base::BindOnce(
                              [](scoped_refptr<Registration> registration,
                                 base::RepeatingClosure arrived, bool ok) {
                                if (ok) {
                                  All().push_back(std::move(registration));
                                }
                                arrived.Run();
                              },
                              std::move(registration), arrived));
            }
          },
          site, origin, partition, std::move(then)));
}

// One request that a service worker is asked about. It lives until all is said.
class Asking final : public mojom::ServiceWorkerFetchResponseCallback,
                     public mojom::ServiceWorkerStreamCallback,
                     public mojo::DataPipeDrainer::Client {
 public:
  static void Start(scoped_refptr<Version> version,
                    mojom::DispatchFetchEventParamsPtr params,
                    const GURL& url,
                    bool document,
                    ServiceWorkerAnswer answer) {
    auto* asking = new Asking(url, std::move(answer));
    mojo::PendingRemote<mojom::ServiceWorkerFetchResponseCallback> remote =
        asking->callback_.BindNewPipeAndPassRemote();
    // The worker went without a word, or there was none to start.
    asking->callback_.set_disconnect_handler(
        base::BindOnce(&Asking::Lost, base::Unretained(asking)));
    version->Fetch(std::move(params), std::move(remote), document);
  }

  // mojom::ServiceWorkerFetchResponseCallback:
  void OnResponse(mojom::FetchAPIResponsePtr response,
                  mojom::ServiceWorkerFetchEventTimingPtr,
                  mojom::ServiceWorkerFetchHandlerErrorsPtr) override {
    mojom::SerializedBlobPtr blob = std::move(response->blob);
    if (!Head(*response)) {
      return;
    }
    if (!blob) {
      End(true);
      return;
    }
    ReadBlobByUuid(blob->uuid,
                   base::BindOnce(&Asking::OnBlob, weak_factory_.GetWeakPtr()));
  }
  void OnResponseStream(mojom::FetchAPIResponsePtr response,
                        mojom::ServiceWorkerStreamHandlePtr body,
                        mojom::ServiceWorkerFetchEventTimingPtr,
                        mojom::ServiceWorkerFetchHandlerErrorsPtr) override {
    if (!Head(*response)) {
      return;
    }
    stream_.Bind(std::move(body->callback_receiver));
    drainer_ =
        std::make_unique<mojo::DataPipeDrainer>(this, std::move(body->stream));
  }
  void OnFallback(std::optional<network::DataElementChunkedDataPipe>,
                  mojom::ServiceWorkerFetchEventTimingPtr,
                  mojom::ServiceWorkerFetchHandlerErrorsPtr) override {
    std::move(answer_.none).Run();
    Delete();
  }

  // mojom::ServiceWorkerStreamCallback:
  void OnCompleted() override {
    completed_ = true;
    MaybeEnd();
  }
  void OnAborted() override { End(false); }

  // mojo::DataPipeDrainer::Client:
  void OnDataAvailable(base::span<const uint8_t> data) override {
    answer_.data.Run(std::vector<uint8_t>(data.begin(), data.end()));
  }
  void OnDataComplete() override {
    drained_ = true;
    MaybeEnd();
  }

 private:
  Asking(const GURL& url, ServiceWorkerAnswer answer)
      : url_(url), answer_(std::move(answer)) {}

  // False if that was all.
  bool Head(const mojom::FetchAPIResponse& response) {
    callback_.set_disconnect_handler(base::DoNothing());
    headed_ = true;
    HostResponse head;
    using Type = network::mojom::FetchResponseType;
    // Also if it could not say: then there is no status.
    head.ok = response.response_type != Type::kError &&
              (response.status_code ||
               response.response_type == Type::kOpaque ||
               response.response_type == Type::kOpaqueRedirect);
    head.status = response.status_code;
    head.url = response.url_list.empty() ? url_ : response.url_list.back();
    for (const auto& [name, value] : response.headers) {
      // The body is what the script had, in the clear.
      if (!base::EqualsCaseInsensitiveASCII(name, "content-encoding") &&
          !base::EqualsCaseInsensitiveASCII(name, "content-length")) {
        head.headers.emplace_back(name, value);
      }
    }
    const bool ok = head.ok;
    std::move(answer_.head).Run(std::move(head), response.response_type);
    if (!ok) {
      Delete();
    }
    return ok;
  }
  void OnBlob(std::optional<BlobContents> contents) {
    if (contents) {
      answer_.data.Run(contents->bytes->data);
    }
    End(contents.has_value());
  }
  void MaybeEnd() {
    if (completed_ && drained_) {
      End(true);
    }
  }
  void Lost() {
    if (!headed_) {
      std::move(answer_.none).Run();
      Delete();
    }
  }
  void End(bool ok) {
    if (answer_.end) {
      std::move(answer_.end).Run(ok);
    }
    Delete();
  }
  void Delete() {
    weak_factory_.InvalidateWeakPtrs();
    callback_.reset();
    stream_.reset();
    Runner()->DeleteSoon(FROM_HERE, this);
  }

  const GURL url_;
  ServiceWorkerAnswer answer_;
  bool headed_ = false, completed_ = false, drained_ = false;
  mojo::Receiver<mojom::ServiceWorkerFetchResponseCallback> callback_{this};
  mojo::Receiver<mojom::ServiceWorkerStreamCallback> stream_{this};
  std::unique_ptr<mojo::DataPipeDrainer> drainer_;
  base::WeakPtrFactory<Asking> weak_factory_{this};
};

mojom::DispatchFetchEventParamsPtr EventFor(
    const network::ResourceRequest& request) {
  auto params = mojom::DispatchFetchEventParams::New();
  params->request = mojom::FetchAPIRequest::New();
  mojom::FetchAPIRequest& to = *params->request;
  to.mode = request.mode;
  to.is_main_resource_load =
      request.mode == network::mojom::RequestMode::kNavigate;
  to.destination = request.destination;
  to.url = request.url;
  to.method = request.method;
  for (const auto& header : request.headers.GetHeaderVector()) {
    to.headers.insert({header.key, header.value});
  }
  to.body = request.request_body;
  to.request_initiator = request.request_initiator;
  to.referrer = mojom::Referrer::New(
      request.referrer,
      blink::ReferrerUtils::NetToMojoReferrerPolicy(request.referrer_policy));
  to.credentials_mode = request.credentials_mode;
  to.redirect_mode = request.redirect_mode;
  to.keepalive = request.keepalive;
  if (!request.fetch_integrity.empty()) {
    to.integrity = request.fetch_integrity;
  }
  return params;
}

}  // namespace

std::unique_ptr<blink::WebServiceWorkerProvider> CreateServiceWorkerProvider(
    blink::WebLocalFrame* frame) {
  if (!Runner()) {
    Runner() = base::SingleThreadTaskRunner::GetCurrentDefault();
  }
  return std::make_unique<Provider>(Client::Of(
      blink::To<blink::WebLocalFrameImpl>(frame)->GetFrame()->DomWindow()));
}

ServiceWorkerAnswer::ServiceWorkerAnswer() = default;
ServiceWorkerAnswer::ServiceWorkerAnswer(ServiceWorkerAnswer&&) = default;
ServiceWorkerAnswer& ServiceWorkerAnswer::operator=(ServiceWorkerAnswer&&) =
    default;
ServiceWorkerAnswer::~ServiceWorkerAnswer() = default;

bool AskServiceWorker(blink::LocalDOMWindow* page,
                      const network::ResourceRequest& request,
                      ServiceWorkerAnswer& answer) {
  if (Clients().empty() || request.skip_service_worker ||
      !request.url.SchemeIsHTTPOrHTTPS()) {
    return false;
  }
  const scoped_refptr<Client> client = Client::Of(page);
  const scoped_refptr<Version> version = client->controller();
  if (!version || !version->handles_fetch()) {
    return false;
  }
  mojom::DispatchFetchEventParamsPtr params = EventFor(request);
  params->client_id = client->id();
  Asking::Start(version, std::move(params), request.url, /*document=*/false,
                std::move(answer));
  return true;
}

bool AskServiceWorkerForDocument(blink::WebLocalFrame* web_frame,
                                 const network::ResourceRequest& request,
                                 ServiceWorkerAnswer& answer) {
  if (Registration::All().empty() || !request.url.SchemeIsHTTPOrHTTPS()) {
    return false;
  }
  const url::Origin origin = url::Origin::Create(request.url);
  blink::LocalFrame* frame =
      web_frame ? blink::To<blink::WebLocalFrameImpl>(web_frame)->GetFrame()
                : nullptr;
  Site site;
  site.origin = blink::SecurityOrigin::CreateFromUrlOrigin(origin);
  if (frame && !frame->IsMainFrame()) {
    // One within another site's page has a worker of its own, which is not
    // looked for.
    for (blink::Frame* above = frame->Tree().Parent(); above;
         above = above->Tree().Parent()) {
      if (!above->GetSecurityContext()->GetSecurityOrigin()->IsSameOriginWith(
              site.origin.get())) {
        return false;
      }
    }
  }
  const scoped_refptr<Registration> registration =
      Registration::For(site, request.url);
  if (!registration || !registration->active() ||
      !registration->active()->handles_fetch()) {
    return false;
  }
  Asking::Start(registration->active(), EventFor(request), request.url,
                /*document=*/true, std::move(answer));
  registration->UpdateSoon();
  return true;
}

void LoadServiceWorkers(const GURL& url, base::OnceClosure then) {
  if (!ManganeseHasThreads() || !url.SchemeIsHTTPOrHTTPS()) {
    std::move(then).Run();
    return;
  }
  if (!Runner()) {
    Runner() = base::SingleThreadTaskRunner::GetCurrentDefault();
  }
  Registration::Load(url, std::move(then));
}

std::string ServiceWorkerScope(int64_t id, const std::string& origin) {
  for (const auto& one : Registration::All()) {
    if (one->id() == id && one->site().origin->ToString().Utf8() == origin) {
      return one->scope().spec();
    }
  }
  return std::string();
}

bool TellServiceWorkerOfNotification(
    int64_t registration,
    const std::string& id,
    const blink::PlatformNotificationData& data,
    std::optional<int> action) {
  for (const auto& one : Registration::All()) {
    if (one->id() != registration || !one->active()) {
      continue;
    }
    one->active()->Dispatch(
        base::BindOnce(
            [](const std::string& id,
               const blink::PlatformNotificationData& data,
               std::optional<int> action, mojom::ServiceWorker& worker,
               Version::Done done) {
              if (action) {
                worker.DispatchNotificationClickEvent(
                    id, data, *action, std::nullopt, std::move(done));
              } else {
                worker.DispatchNotificationCloseEvent(id, data,
                                                      std::move(done));
              }
            },
            id, data, action),
        base::DoNothing());
    return true;
  }
  return false;
}

void NoteServiceWorkerClient(blink::WebLocalFrame* frame) {
  blink::LocalDOMWindow* window =
      blink::To<blink::WebLocalFrameImpl>(frame)->GetFrame()->DomWindow();
  if (window && GURL(window->Url()).SchemeIsHTTPOrHTTPS() && Runner()) {
    Client::Of(window);
  }
}

void NoteServiceWorkerClientGone() {
  if (Runner() && !Clients().empty()) {
    Runner()->PostTask(FROM_HERE, base::BindOnce(&Client::Purge));
  }
}

}  // namespace manganese
