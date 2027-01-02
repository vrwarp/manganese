// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/service_workers.h"

#include <algorithm>
#include <list>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/ref_counted.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/task/bind_post_task.h"
#include "base/task/single_thread_task_runner.h"
#include "base/uuid.h"
#include "mojo/public/cpp/bindings/associated_receiver.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/bindings/self_owned_associated_receiver.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_registry.h"
#include "third_party/blink/public/common/messaging/transferable_message.h"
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
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/page/focus_controller.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/manganese/site.h"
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
class Provider;

std::list<Provider*>& Providers() {
  static base::NoDestructor<std::list<Provider*>> providers;
  return *providers;
}

// A ServiceWorker object of some script's.
class WorkerObject final : public mojom::ServiceWorkerObjectHost {
 public:
  // `client` is the page whose it is, or null for a service worker's own.
  static mojom::ServiceWorkerObjectInfoPtr Make(scoped_refptr<Version> version,
                                                Provider* client,
                                                bool alone);
  ~WorkerObject() override;

  void PostMessageToServiceWorker(blink::TransferableMessage message) override;
  void TerminateForTesting(TerminateForTestingCallback callback) override {
    std::move(callback).Run();
  }

  void Changed(State state) { object_->StateChanged(state); }

 private:
  WorkerObject(scoped_refptr<Version> version, Provider* client);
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
      Provider* client,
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
                     Provider* client,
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
          auto [answered, lost] = base::SplitOnceCallback(base::BindOnce(
              [](scoped_refptr<Version> self, Done done, EventStatus status) {
                --events_under_way(*self);
                std::move(done).Run(status);
              },
              self, std::move(done)));
          std::move(tell).Run(
              *self->service_worker_.get(),
              base::BindOnce(
                  [](Done answered, base::ScopedClosureRunner gone,
                     EventStatus status) {
                    gone.ReplaceClosure(base::DoNothing());
                    std::move(answered).Run(status);
                  },
                  std::move(answered),
                  base::ScopedClosureRunner(base::BindOnce(
                      std::move(lost), EventStatus::ABORTED))));
        },
        base::WrapRefCounted(this), std::move(tell), std::move(done)));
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
  void OpenNewTab(const GURL&, OpenNewTabCallback callback) override {
    std::move(callback).Run(false, nullptr, "Windows cannot be opened here.");
  }
  void OpenPaymentHandlerWindow(
      const GURL&,
      OpenPaymentHandlerWindowCallback callback) override {
    std::move(callback).Run(false, nullptr, "There are no payments here.");
  }
  void PostMessageToClient(const std::string& id,
                           blink::TransferableMessage message) override;
  void FocusClient(const std::string&, FocusClientCallback callback) override {
    std::move(callback).Run(mojom::FocusResult::NewErrorCode(
        mojom::FocusError::CLIENT_NOT_FOUND));
  }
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

// A page, as its service worker sees it.
class Provider final : public blink::WebServiceWorkerProvider {
 public:
  explicit Provider(blink::WebLocalFrame* frame)
      : frame_(blink::To<blink::WebLocalFrameImpl>(frame)->GetFrame()),
        site_(Site::Of(frame_->DomWindow())),
        url_(frame_->DomWindow()->Url()) {
    Providers().push_back(this);
    if (scoped_refptr<Registration> one = Registration::For(site_, url_)) {
      controller_ = one->active();
    }
  }
  ~Provider() override {
    std::erase(Providers(), this);
    const scoped_refptr<Version> controller = std::move(controller_);
    if (controller && controller->registration()) {
      controller->registration()->MaybeActivate();
    }
  }

  static Provider* Find(const std::string& id) {
    for (Provider* one : Providers()) {
      if (one->id_ == id) {
        return one;
      }
    }
    return nullptr;
  }

  // blink::WebServiceWorkerProvider:
  void SetClient(blink::WebServiceWorkerProviderClient* client) override {
    client_ = client;
    if (client_ && controller_) {
      client_->SetController(
          ToWeb(WorkerObject::Make(controller_, this, /*alone=*/true)),
          /*should_notify_controller_change=*/false);
    }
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
        site_, GURL(blink::KURL(scope)), GURL(blink::KURL(script)), type,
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
                  std::move(registration), self.get(), /*alone=*/true)));
            },
            weak_factory_.GetWeakPtr(), std::move(callbacks)));
  }
  void GetRegistration(
      const blink::WebURL& url,
      std::unique_ptr<WebServiceWorkerGetRegistrationCallbacks> callbacks)
      override {
    scoped_refptr<Registration> one =
        Registration::For(site_, GURL(blink::KURL(url)));
    callbacks->OnSuccess(ToWeb(
        one ? RegistrationObject::Make(std::move(one), this, /*alone=*/true)
            : nullptr));
  }
  void GetRegistrations(
      std::unique_ptr<WebServiceWorkerGetRegistrationsCallbacks> callbacks)
      override {
    std::vector<blink::WebServiceWorkerRegistrationObjectInfo> all;
    for (const auto& one : Registration::All()) {
      if (Registration::IsOf(*one, site_)) {
        all.push_back(
            ToWeb(RegistrationObject::Make(one, this, /*alone=*/true)));
      }
    }
    callbacks->OnSuccess(std::move(all));
  }
  void GetRegistrationForReady(GetRegistrationForReadyCallback callback)
      override {
    ready_.push_back(std::move(callback));
    CheckReady();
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

  // Once there is an active worker for this page.
  void CheckReady() {
    if (ready_.empty()) {
      return;
    }
    scoped_refptr<Registration> one = Registration::For(site_, url_);
    if (!one || !one->active()) {
      return;
    }
    std::vector<GetRegistrationForReadyCallback> ready = std::move(ready_);
    for (GetRegistrationForReadyCallback& callback : ready) {
      std::move(callback).Run(
          ToWeb(RegistrationObject::Make(one, this, /*alone=*/true)));
    }
  }

  void SetController(scoped_refptr<Version> version) {
    controller_ = std::move(version);
    if (client_) {
      client_->SetController(
          ToWeb(controller_
                    ? WorkerObject::Make(controller_, this, /*alone=*/true)
                    : nullptr),
          /*should_notify_controller_change=*/true);
    }
  }
  void Receive(scoped_refptr<Version> source,
               blink::TransferableMessage message) {
    if (client_) {
      client_->ReceiveMessage(
          ToWeb(WorkerObject::Make(std::move(source), this, /*alone=*/true)),
          std::move(message));
    }
  }

  mojom::ServiceWorkerClientInfoPtr Describe() const {
    auto info = mojom::ServiceWorkerClientInfo::New();
    info->url = url_;
    info->client_uuid = id_;
    info->client_type = mojom::ServiceWorkerClientType::kWindow;
    info->frame_type = frame_->IsMainFrame()
                           ? mojom::RequestContextFrameType::kTopLevel
                           : mojom::RequestContextFrameType::kNested;
    blink::Page* page = frame_->GetPage();
    info->page_hidden = !page || !page->IsPageVisible();
    info->is_focused =
        page && page->GetFocusController().FocusedFrame() == frame_;
    info->creation_time = created_;
    return info;
  }

  const std::string& id() const { return id_; }
  const Site& site() const { return site_; }
  const GURL& url() const { return url_; }
  const scoped_refptr<Version>& controller() const { return controller_; }

 private:
  const blink::WeakPersistent<blink::LocalFrame> frame_;
  const Site site_;
  const GURL url_;
  const std::string id_ = base::Uuid::GenerateRandomV4().AsLowercaseString();
  const base::TimeTicks created_ = base::TimeTicks::Now();
  raw_ptr<blink::WebServiceWorkerProviderClient> client_ = nullptr;
  scoped_refptr<Version> controller_;
  std::vector<GetRegistrationForReadyCallback> ready_;
  base::WeakPtrFactory<Provider> weak_factory_{this};
};

// WorkerObject:

WorkerObject::WorkerObject(scoped_refptr<Version> version, Provider* client)
    : version_(std::move(version)), client_(client ? client->id() : "") {
  version_->Add(this);
}
WorkerObject::~WorkerObject() {
  version_->Remove(this);
}
mojom::ServiceWorkerObjectInfoPtr WorkerObject::Make(
    scoped_refptr<Version> version,
    Provider* client,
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
  Provider* client = Provider::Find(client_);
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
                                       Provider* client,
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
    Provider* client,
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
  Provider* client = Provider::Find(client_);
  object_->SetServiceWorkerObjects(
      mojom::ChangedServiceWorkerObjectsMask::New(installing, waiting, active),
      installing ? WorkerObject::Make(registration_->installing(), client, false)
                 : nullptr,
      waiting ? WorkerObject::Make(registration_->waiting(), client, false)
              : nullptr,
      active ? WorkerObject::Make(registration_->active(), client, false)
             : nullptr);
}
void RegistrationObject::Update(mojom::FetchClientSettingsObjectPtr,
                                UpdateCallback callback) {
  const Version* newest = registration_->newest();
  if (!newest) {
    std::move(callback).Run(ErrorType::kState, "There is no script.");
    return;
  }
  std::move(callback).Run(ErrorType::kNone, std::nullopt);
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
  return CreateServiceWorkerFetchContext(registration_->site());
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
    for (Provider* one : Providers()) {
      if (Registration::IsOf(*registration_, one->site()) &&
          (options->include_uncontrolled || one->controller() == this)) {
        clients.push_back(one->Describe());
      }
    }
  }
  std::move(callback).Run(std::move(clients));
}
void Version::GetClient(const std::string& id, GetClientCallback callback) {
  Provider* one = Provider::Find(id);
  const bool same =
      one && registration_ && Registration::IsOf(*registration_, one->site());
  std::move(callback).Run(same ? one->Describe() : nullptr);
}
void Version::PostMessageToClient(const std::string& id,
                                  blink::TransferableMessage message) {
  Provider* one = Provider::Find(id);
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
  const std::list<Provider*> providers = Providers();
  for (Provider* one : providers) {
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
    for (Provider* one : Providers()) {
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
  const std::list<Provider*> providers = Providers();
  for (Provider* one : providers) {
    if (before && one->controller() == before) {
      one->SetController(version);
    }
  }
  // After what the pages' objects are told of its state, which takes a task.
  Runner()->PostTask(FROM_HERE, base::BindOnce([] {
                       const std::list<Provider*> all = Providers();
                       for (Provider* one : all) {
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
            }
          },
          self, version));
}

}  // namespace

std::unique_ptr<blink::WebServiceWorkerProvider> CreateServiceWorkerProvider(
    blink::WebLocalFrame* frame) {
  if (!Runner()) {
    Runner() = base::SingleThreadTaskRunner::GetCurrentDefault();
  }
  return std::make_unique<Provider>(frame);
}

}  // namespace manganese
