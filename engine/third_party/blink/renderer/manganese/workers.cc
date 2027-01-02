// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/workers.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <emscripten/proxying.h>
#include <emscripten/threading.h>

#include <algorithm>
#include <atomic>
#include <optional>
#include <string>
#include <utility>
#include <variant>
#include <vector>

#include "base/containers/circular_deque.h"
#include "base/auto_reset.h"
#include "base/functional/bind.h"
#include "base/memory/ref_counted.h"
#include "base/memory/weak_ptr.h"
#include "base/message_loop/message_pump.h"
#include "base/run_loop.h"
#include "base/no_destructor.h"
#include "base/synchronization/waitable_event.h"
#include "base/threading/sequence_local_storage_slot.h"
#include "base/task/single_thread_task_runner.h"
#include "mojo/public/cpp/bindings/generic_pending_receiver.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "mojo/public/cpp/system/data_pipe_drainer.h"
#include "net/http/http_status_code.h"
#include "net/base/net_errors.h"
#include "net/cookies/site_for_cookies.h"
#include "services/network/public/cpp/cross_origin_embedder_policy.h"
#include "services/network/public/cpp/resource_request.h"
#include "third_party/blink/public/common/loader/worker_main_script_load_parameters.h"
#include "third_party/blink/public/common/renderer_preferences/renderer_preferences.h"
#include "third_party/blink/public/mojom/browser_interface_broker.mojom.h"
#include "third_party/blink/public/mojom/worker/dedicated_worker_host.mojom.h"
#include "third_party/blink/public/platform/resource_load_info_notifier_wrapper.h"
#include "third_party/blink/public/common/loader/url_loader_throttle.h"
#include "third_party/blink/public/platform/web_dedicated_worker.h"
#include "third_party/blink/public/platform/web_dedicated_worker_host_factory_client.h"
#include "third_party/blink/public/platform/web_http_header_visitor.h"
#include "third_party/blink/public/platform/web_policy_container.h"
#include "third_party/blink/public/platform/web_security_origin.h"
#include "third_party/blink/public/platform/web_url_error.h"
#include "third_party/blink/public/platform/web_url_request.h"
#include "third_party/blink/public/platform/web_url_response.h"
#include "third_party/blink/public/platform/modules/service_worker/web_service_worker_fetch_context.h"
#include "third_party/blink/public/platform/web_worker_fetch_context.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/workers/dedicated_worker.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/browser_interfaces.h"
#include "third_party/blink/renderer/manganese/cache_storage.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"
#include "third_party/blink/renderer/manganese/indexed_db.h"
#include "third_party/blink/renderer/manganese/interface_binder.h"
#include "third_party/blink/renderer/manganese/sharing.h"
#include "third_party/blink/renderer/manganese/site.h"
#include "third_party/blink/renderer/manganese/websocket.h"
#include "third_party/blink/renderer/platform/blob/blob_data.h"
#include "third_party/blink/renderer/platform/blob/manganese_blob_memory.h"
#include "third_party/blink/renderer/platform/heap/thread_state.h"
#include "third_party/blink/renderer/platform/loader/fetch/back_forward_cache_loader_helper.h"
#include "third_party/blink/renderer/platform/loader/fetch/resource_response.h"
#include "third_party/blink/renderer/platform/loader/fetch/url_loader/url_loader.h"
#include "third_party/blink/renderer/platform/loader/fetch/url_loader/url_loader_client.h"
#include "third_party/blink/renderer/platform/loader/fetch/url_loader/url_loader_factory.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "third_party/blink/renderer/platform/wtf/shared_buffer.h"
#include "url/gurl.h"
#include "url/origin.h"

EM_JS(int, manganese_js_has_threads, (), {
  const host = Module["host"];
  return host && host["hasThreads"] && host["hasThreads"]() ? 1 : 0;
});
// Threads that have ended, or were prepared, and wait to be used.
EM_JS_DEPS(manganese_workers, "$PThread");
EM_JS(int, manganese_js_idle_threads, (), {
  return PThread.unusedWorkers.length;
});
EM_JS(int, manganese_js_running_threads, (), {
  return Object.keys(PThread.pthreads).length;
});
// Has the browser start one more, and calls manganese_thread_prepared() once it
// has loaded the engine.
EM_JS(void, manganese_js_prepare_thread, (), {
  const worker = PThread.allocateUnusedWorker();
  PThread.unusedWorkers.splice(PThread.unusedWorkers.indexOf(worker), 1);
  PThread.loadWasmModuleToWorker(worker).then(() => {
    PThread.unusedWorkers.push(worker);
    _manganese_thread_prepared();
  });
});
EM_JS(void, manganese_js_wake, (), {
  const host = Module["host"];
  if (host && host["wake"]) {
    host["wake"]();
  }
});

namespace manganese {

namespace {

scoped_refptr<base::SingleThreadTaskRunner>& MainRunner() {
  static base::NoDestructor<scoped_refptr<base::SingleThreadTaskRunner>> runner;
  return *runner;
}

std::atomic<bool> g_wake_sent = false;

// What a page's workers may ask of the main thread, which goes by whose they are
// and not by what they say. Any thread may hold it. It is used, and goes, on the
// main one.
class Access;
struct AccessTraits {
  static void Destruct(const Access* access);
};
class Access final : public base::RefCountedThreadSafe<Access, AccessTraits> {
 public:
  explicit Access(std::vector<InterfaceBinder> binders)
      : binders_(std::move(binders)) {}

  void Bind(mojo::GenericPendingReceiver receiver) const {
    for (const InterfaceBinder& binder : binders_) {
      if (binder.Run(receiver)) {
        return;
      }
    }
    // Dropped, as that of a service that there is not.
  }

 private:
  friend class base::DeleteHelper<Access>;
  friend class base::RefCountedThreadSafe<Access, AccessTraits>;
  friend struct AccessTraits;
  ~Access() = default;

  const std::vector<InterfaceBinder> binders_;
};
void AccessTraits::Destruct(const Access* access) {
  if (emscripten_is_main_runtime_thread()) {
    delete access;
  } else {
    MainRunner()->DeleteSoon(FROM_HERE, access);
  }
}

// Of the worker that this thread is, for those that it starts.
scoped_refptr<Access>& AccessOfThread() {
  static base::SequenceLocalStorageSlot<scoped_refptr<Access>> access;
  return access.GetOrCreateValue();
}

class Broker final : public blink::mojom::BrowserInterfaceBroker {
 public:
  explicit Broker(scoped_refptr<Access> access) : access_(std::move(access)) {}
  void GetInterface(mojo::GenericPendingReceiver receiver) override {
    access_->Bind(std::move(receiver));
  }

 private:
  const scoped_refptr<Access> access_;
};

// The host calls this thread from time to time, and has it run what is due. So
// that it calls in time, this says when that will be.
class MainMessagePump final : public base::MessagePump {
 public:
  // In milliseconds, or -1 if nothing is planned.
  double UntilNextWork() const {
    if (asked_) {
      return 0;
    }
    if (next_.is_max()) {
      return -1;
    }
    return std::max(0.0, (next_ - base::TimeTicks::Now()).InMillisecondsF());
  }

  // base::MessagePump:
  void Run(Delegate* delegate) override {
    base::AutoReset<bool> keep_running(&keep_running_, true);
    const bool nested = running_;
    base::AutoReset<bool> running(&running_, true);
    // A page whose timers take longer than they wait always has one that is due.
    // The host has to get its turn nevertheless, to draw, to pass on what the user
    // does and what the network brings, and to collect garbage.
    const base::TimeTicks enough = base::TimeTicks::Now() + kTurn;
    for (;;) {
      asked_ = false;
      const Delegate::NextWorkInfo next = delegate->DoWork();
      next_ = next.delayed_run_time;
      if (!keep_running_) {
        asked_ = next.is_immediate();
        return;
      }
      if (next.is_immediate()) {
        if (!nested && base::TimeTicks::Now() >= enough) {
          asked_ = true;
          return;
        }
        continue;
      }
      delegate->DoIdleWork();
      if (!keep_running_) {
        return;
      }
      event_.TimedWait(next.remaining_delay());
    }
  }
  void Quit() override { keep_running_ = false; }
  void ScheduleWork() override {
    if (emscripten_is_main_runtime_thread()) {
      // In Run() it looks again before it ends.
      if (!running_ && !asked_) {
        asked_ = true;
        manganese_js_wake();
      }
      return;
    }
    event_.Signal();
    if (g_wake_sent.exchange(true)) {
      return;
    }
    emscripten_proxy_async(
        emscripten_proxy_get_system_queue(),
        emscripten_main_runtime_thread_id(),
        [](void*) {
          g_wake_sent = false;
          manganese_js_wake();
        },
        nullptr);
  }
  void ScheduleDelayedWork(const Delegate::NextWorkInfo& next) override {
    next_ = next.delayed_run_time;
  }

 private:
  static constexpr base::TimeDelta kTurn = base::Milliseconds(8);

  bool keep_running_ = true;
  bool running_ = false;
  bool asked_ = false;  // For work that came when it was not running.
  base::TimeTicks next_ = base::TimeTicks::Max();
  base::WaitableEvent event_{base::WaitableEvent::ResetPolicy::AUTOMATIC,
                             base::WaitableEvent::InitialState::NOT_SIGNALED};
};

MainMessagePump* g_main_pump = nullptr;

// A response without Blink's strings, which belong to a thread.
struct Head {
  std::string url;
  int status = 0;
  network::mojom::FetchResponseType type =
      network::mojom::FetchResponseType::kDefault;
  std::string mime_type;
  std::string charset;
  int64_t length = -1;
  std::vector<std::pair<std::string, std::string>> headers;
};

// What becomes of a request, in this order.
struct Event {
  enum { kHead, kFinished, kFailed } kind = kFailed;
  Head head;
  std::variant<mojo::ScopedDataPipeConsumerHandle, std::vector<uint8_t>> body;
  int64_t size = 0;
};
using EventCallback = base::RepeatingCallback<void(Event)>;

Head ToHead(const blink::WebURLResponse& response) {
  class Visitor final : public blink::WebHTTPHeaderVisitor {
   public:
    explicit Visitor(Head& head) : head_(head) {}
    void VisitHeader(const blink::WebString& name,
                     const blink::WebString& value) override {
      head_->headers.emplace_back(name.Utf8(), value.Utf8());
    }

   private:
    const raw_ref<Head> head_;
  };
  Head head;
  head.url = response.CurrentRequestUrl().GetString().Utf8();
  head.status = response.HttpStatusCode();
  head.type = response.GetType();
  head.mime_type = response.MimeType().Utf8();
  head.charset = 
      response.ToResourceResponse().TextEncodingName().Utf8();
  head.length = response.ExpectedContentLength();
  Visitor visitor(head);
  response.VisitHttpHeaderFields(&visitor);
  return head;
}

blink::WebURLResponse FromHead(const Head& head) {
  blink::WebURLResponse response{blink::WebURL(blink::KURL(
      blink::String::FromUtf8(head.url)))};
  response.SetHttpStatusCode(head.status);
  // The host does not pass on what the server called it.
  const std::optional<net::HttpStatusCode> known =
      net::TryToGetHttpStatusCode(head.status);
  response.SetHttpStatusText(blink::WebString::FromUtf8(
      known ? net::GetHttpReasonPhrase(*known) : ""));
  response.SetAlpnNegotiatedProtocol(blink::WebString::FromUtf8("http/1.1"));
  for (const auto& [name, value] : head.headers) {
    response.AddHttpHeaderField(blink::WebString::FromUtf8(name),
                                blink::WebString::FromUtf8(value));
  }
  response.SetType(head.type);
  response.SetMimeType(blink::WebString::FromUtf8(head.mime_type));
  response.SetTextEncodingName(blink::WebString::FromUtf8(head.charset));
  response.SetExpectedContentLength(head.length);
  response.SetNetworkAccessed(true);
  return response;
}

// A worker's request on the main thread, which owns it. It ends with the
// request, or when the worker lets go of it.
class MainRequest final : public blink::URLLoaderClient,
                          public mojo::DataPipeDrainer::Client {
 public:
  // `whole`: with all of the body, for a worker that waits for it.
  // `scripts`: of a service worker, whose script this may be.
  MainRequest(EventCallback callback,
              bool whole,
              scoped_refptr<KeptScripts> scripts)
      : callback_(std::move(callback)),
        whole_(whole),
        scripts_(std::move(scripts)) {}

  void Start(std::unique_ptr<network::ResourceRequest> request,
             scoped_refptr<const blink::SecurityOrigin> top_frame_origin) {
    if (request->destination ==
            network::mojom::RequestDestination::kServiceWorker ||
        request->destination == network::mojom::RequestDestination::kScript) {
      if (scripts_ && GiveKept(request->url.spec())) {
        return;
      }
      whole_ |= !!scripts_;
    } else {
      scripts_ = nullptr;
    }
    script_url_ = request->url.spec();
    if (request->destination ==
        network::mojom::RequestDestination::kServiceWorker) {
      request->headers.SetHeader("Service-Worker", "script");
    }
    loader_ = std::make_unique<FetchLoader>();
    loader_->LoadAsynchronously(
        std::move(request), std::move(top_frame_origin),
        /*no_mime_sniffing=*/false,
        std::make_unique<blink::ResourceLoadInfoNotifierWrapper>(nullptr),
        /*code_cache_host=*/nullptr, this);
  }

  // blink::URLLoaderClient:
  void DidReceiveResponse(
      const blink::WebURLResponse& response,
      std::variant<mojo::ScopedDataPipeConsumerHandle, blink::SegmentedBuffer>
          body,
      std::optional<mojo_base::BigBuffer>) override {
    event_.kind = Event::kHead;
    event_.head = ToHead(response);
    if (auto* pipe = std::get_if<mojo::ScopedDataPipeConsumerHandle>(&body)) {
      if (whole_) {
        drainer_ = std::make_unique<mojo::DataPipeDrainer>(this,
                                                           std::move(*pipe));
        return;
      }
      event_.body = std::move(*pipe);
    } else {
      for (const auto& segment : std::get<blink::SegmentedBuffer>(body)) {
        const auto bytes = base::as_bytes(base::span(segment));
        bytes_.insert(bytes_.end(), bytes.begin(), bytes.end());
      }
      if (whole_) {
        drained_ = true;
        return;
      }
      event_.body = std::move(bytes_);
    }
    callback_.Run(std::move(event_));
  }
  void DidFinishLoading(base::TimeTicks, int64_t, uint64_t,
                        int64_t size) override {
    finished_ = true;
    size_ = size;
    Finish();
  }
  void DidFail(const blink::WebURLError&, base::TimeTicks, int64_t, uint64_t,
               int64_t) override {
    callback_.Run(Event());
  }

  // mojo::DataPipeDrainer::Client:
  void OnDataAvailable(base::span<const uint8_t> data) override {
    bytes_.insert(bytes_.end(), data.begin(), data.end());
  }
  void OnDataComplete() override {
    drained_ = true;
    Finish();
  }

 private:
  void Finish() {
    if (!finished_ || (whole_ && !drained_)) {
      return;
    }
    if (whole_) {
      if (scripts_ && event_.head.status >= 200 && event_.head.status < 300 &&
          !scripts_->Find(script_url_)) {
        scripts_->scripts.push_back(
            {script_url_, event_.head.status, event_.head.mime_type,
             event_.head.charset, event_.head.headers, bytes_, std::string()});
      }
      event_.body = std::move(bytes_);
      callback_.Run(std::move(event_));
    }
    Event last;
    last.kind = Event::kFinished;
    last.size = size_;
    callback_.Run(std::move(last));
  }

  // Whether that was all.
  bool GiveKept(const std::string& url) {
    const KeptScripts::Script* script = scripts_->Find(url);
    if (!script) {
      if (scripts_->sealed) {
        callback_.Run(Event());
      }
      return scripts_->sealed;
    }
    Event event;
    event.kind = Event::kHead;
    event.head.url = script->url;
    event.head.status = script->status;
    event.head.type = network::mojom::FetchResponseType::kBasic;
    event.head.mime_type = script->mime_type;
    event.head.charset = script->charset;
    event.head.headers = script->headers;
    event.head.length = static_cast<int64_t>(script->body.size());
    event.body = script->body;
    callback_.Run(std::move(event));
    Event last;
    last.kind = Event::kFinished;
    last.size = static_cast<int64_t>(script->body.size());
    callback_.Run(std::move(last));
    return true;
  }

  const EventCallback callback_;
  bool whole_;
  scoped_refptr<KeptScripts> scripts_;
  std::string script_url_;
  std::unique_ptr<FetchLoader> loader_;
  std::unique_ptr<mojo::DataPipeDrainer> drainer_;
  Event event_;
  std::vector<uint8_t> bytes_;
  bool drained_ = false;
  bool finished_ = false;
  int64_t size_ = 0;
};

using MainRequestPtr =
    std::unique_ptr<MainRequest, base::OnTaskRunnerDeleter>;

// A request that the worker waits for. Both threads hold it.
class Waited final : public base::RefCountedThreadSafe<Waited> {
 public:
  void OnEvent(Event event) {
    if (event.kind == Event::kHead) {
      head_ = std::move(event);
      return;
    }
    ok_ = event.kind == Event::kFinished && head_;
    done_.Signal();
  }

  base::WaitableEvent& done() { return done_; }
  // Once that is signaled.
  bool ok() const { return ok_; }
  Event& head() { return *head_; }

 private:
  friend class base::RefCountedThreadSafe<Waited>;
  ~Waited() = default;

  base::WaitableEvent done_{base::WaitableEvent::ResetPolicy::MANUAL};
  std::optional<Event> head_;
  bool ok_ = false;
};

// A worker's requests, on its thread.
class WorkerLoader final : public blink::URLLoader {
 public:
  WorkerLoader(base::WaitableEvent* terminated,
               scoped_refptr<KeptScripts> scripts)
      : terminated_(terminated),
        scripts_(std::move(scripts)),
        request_(nullptr, Deleter()) {}

  void LoadSynchronously(
      std::unique_ptr<network::ResourceRequest> request,
      scoped_refptr<const blink::SecurityOrigin> top_frame_origin,
      bool download_to_blob,
      bool no_mime_sniffing,
      base::TimeDelta timeout_interval,
      blink::URLLoaderClient* client,
      blink::WebURLResponse& response,
      std::optional<blink::WebURLError>& error,
      scoped_refptr<blink::SharedBuffer>& data,
      int64_t& encoded_data_length,
      uint64_t& encoded_body_length,
      scoped_refptr<blink::BlobDataHandle>& downloaded_blob,
      std::unique_ptr<blink::ResourceLoadInfoNotifierWrapper>) override {
    const blink::KURL url(request->url);
    auto waited = base::MakeRefCounted<Waited>();
    Start(std::move(request), std::move(top_frame_origin),
          base::BindRepeating(&Waited::OnEvent, waited), /*whole=*/true);
    base::WaitableEvent* events[] = {&waited->done(), terminated_};
    const size_t count = terminated_ ? 2 : 1;
    const size_t signaled =
        timeout_interval.is_positive() && !timeout_interval.is_max()
            ? (waited->done().TimedWait(timeout_interval) ? 0 : count)
            : base::WaitableEvent::WaitMany(
                  base::span(events).first(count));
    request_.reset();
    if (signaled != 0 || !waited->ok()) {
      error = blink::WebURLError(
          signaled == count ? net::ERR_TIMED_OUT : net::ERR_FAILED,
          blink::WebURL(url));
      return;
    }
    response = FromHead(waited->head().head);
    const auto& body = std::get<std::vector<uint8_t>>(waited->head().body);
    data = blink::SharedBuffer::Create(base::span(body));
    encoded_data_length = static_cast<int64_t>(body.size());
    encoded_body_length = body.size();
  }

  void LoadAsynchronously(
      std::unique_ptr<network::ResourceRequest> request,
      scoped_refptr<const blink::SecurityOrigin> top_frame_origin,
      bool no_mime_sniffing,
      std::unique_ptr<blink::ResourceLoadInfoNotifierWrapper>,
      blink::CodeCacheHost*,
      blink::URLLoaderClient* client) override {
    client_ = client;
    url_ = blink::KURL(request->url);
    Start(std::move(request), std::move(top_frame_origin),
          base::BindRepeating(
              [](scoped_refptr<base::SingleThreadTaskRunner> own,
                 base::WeakPtr<WorkerLoader> loader, Event event) {
                own->PostTask(FROM_HERE,
                              base::BindOnce(&WorkerLoader::OnEvent, loader,
                                             std::move(event)));
              },
              base::SingleThreadTaskRunner::GetCurrentDefault(),
              weak_factory_.GetWeakPtr()),
          /*whole=*/false);
  }

  void Freeze(blink::LoaderFreezeMode) override {}
  void DidChangePriority(blink::WebURLRequest::Priority, int) override {}
  scoped_refptr<base::SingleThreadTaskRunner> GetTaskRunnerForBodyLoader()
      override {
    return base::SingleThreadTaskRunner::GetCurrentDefault();
  }

 private:
  static base::OnTaskRunnerDeleter Deleter() {
    return base::OnTaskRunnerDeleter(MainRunner());
  }

  void Start(std::unique_ptr<network::ResourceRequest> request,
             scoped_refptr<const blink::SecurityOrigin> top_frame_origin,
             EventCallback callback,
             bool whole) {
    request_ = MainRequestPtr(
        new MainRequest(std::move(callback), whole, scripts_), Deleter());
    scoped_refptr<const blink::SecurityOrigin> origin =
        top_frame_origin ? top_frame_origin->IsolatedCopy() : nullptr;
    // It is deleted there too, and so after this.
    MainRunner()->PostTask(
        FROM_HERE,
        base::BindOnce(&MainRequest::Start, base::Unretained(request_.get()),
                       std::move(request), std::move(origin)));
  }

  void OnEvent(Event event) {
    switch (event.kind) {
      case Event::kHead: {
        const blink::WebURLResponse response = FromHead(event.head);
        if (auto* pipe =
                std::get_if<mojo::ScopedDataPipeConsumerHandle>(&event.body)) {
          client_->DidReceiveResponse(response, std::move(*pipe),
                                      std::nullopt);
        } else {
          blink::SegmentedBuffer body;
          body.Append(base::span(std::get<std::vector<uint8_t>>(event.body)));
          client_->DidReceiveResponse(response, std::move(body), std::nullopt);
        }
        return;  // This may be gone.
      }
      case Event::kFinished:
        client_->DidFinishLoading(base::TimeTicks::Now(), event.size,
                                  static_cast<uint64_t>(event.size),
                                  event.size);
        return;
      case Event::kFailed:
        client_->DidFail(
            blink::WebURLError(net::ERR_FAILED, blink::WebURL(url_)),
            base::TimeTicks::Now(), 0, 0, 0);
        return;
    }
  }

  const raw_ptr<base::WaitableEvent> terminated_;
  const scoped_refptr<KeptScripts> scripts_;
  MainRequestPtr request_;
  raw_ptr<blink::URLLoaderClient> client_ = nullptr;
  blink::KURL url_;
  base::WeakPtrFactory<WorkerLoader> weak_factory_{this};
};

class WorkerLoaderFactory final : public blink::URLLoaderFactory {
 public:
  WorkerLoaderFactory(base::WaitableEvent* terminated,
                      scoped_refptr<KeptScripts> scripts)
      : terminated_(terminated), scripts_(std::move(scripts)) {}

  std::unique_ptr<blink::URLLoader> CreateURLLoader(
      const network::ResourceRequest&,
      scoped_refptr<base::SingleThreadTaskRunner>,
      scoped_refptr<base::SingleThreadTaskRunner>,
      mojo::PendingRemote<blink::mojom::blink::KeepAliveHandle>,
      blink::BackForwardCacheLoaderHelper*,
      blink::Vector<std::unique_ptr<blink::URLLoaderThrottle>>) override {
    return std::make_unique<WorkerLoader>(terminated_, scripts_);
  }

 private:
  const raw_ptr<base::WaitableEvent> terminated_;
  const scoped_refptr<KeptScripts> scripts_;
};

// For web workers, and for service workers, which Blink gives a type of its own.
template <typename Base>
class FetchContextOf final : public Base {
 public:
  FetchContextOf(net::SiteForCookies site_for_cookies,
                     std::optional<url::Origin> top_frame_origin,
                     scoped_refptr<Access> access,
                     scoped_refptr<KeptScripts> scripts = nullptr)
      : Base(blink::RendererPreferences()),
        access_(std::move(access)),
        scripts_(std::move(scripts)),
        site_for_cookies_(std::move(site_for_cookies)),
        top_frame_origin_(std::move(top_frame_origin)) {}

  scoped_refptr<FetchContextOf> Clone() const {
    auto clone = base::MakeRefCounted<FetchContextOf>(
        site_for_cookies_, top_frame_origin_, access_);
    clone->on_subframe_ = on_subframe_;
    return clone;
  }

  // blink::WebWorkerFetchContext:
  void SetTerminateSyncLoadEvent(base::WaitableEvent* event) override {
    terminated_ = event;
  }
  void InitializeOnWorkerThread(blink::AcceptLanguagesWatcher*) override {
    factory_ = std::make_unique<WorkerLoaderFactory>(terminated_, scripts_);
    AccessOfThread() = access_;
  }
  blink::URLLoaderFactory* GetURLLoaderFactory() override {
    return factory_.get();
  }
  // For blob: URLs, which the loader looks up by itself.
  std::unique_ptr<blink::URLLoaderFactory> WrapURLLoaderFactory(
      blink::CrossVariantMojoRemote<
          network::mojom::URLLoaderFactoryInterfaceBase>) override {
    return std::make_unique<WorkerLoaderFactory>(terminated_, scripts_);
  }
  void FinalizeRequest(blink::WebURLRequest&) override {}
  std::vector<std::unique_ptr<blink::URLLoaderThrottle>> CreateThrottles(
      const network::ResourceRequest&) override {
    return {};
  }
  blink::mojom::ControllerServiceWorkerMode GetControllerServiceWorkerMode()
      const override {
    return blink::mojom::ControllerServiceWorkerMode::kNoController;
  }
  void SetIsOnSubframe(bool on_subframe) override {
    on_subframe_ = on_subframe;
  }
  bool IsOnSubframe() const override { return on_subframe_; }
  net::SiteForCookies SiteForCookies() const override {
    return site_for_cookies_;
  }
  std::optional<blink::WebSecurityOrigin> TopFrameOrigin() const override {
    if (!top_frame_origin_) {
      return std::nullopt;
    }
    return blink::WebSecurityOrigin(*top_frame_origin_);
  }
  blink::WebString GetAcceptLanguages() const override {
    return blink::WebString::FromUtf8("en-US,en");
  }
  bool IsDedicatedWorkerOrSharedWorkerFetchContext() const override {
    return true;
  }

 private:
  ~FetchContextOf() override = default;

  const scoped_refptr<Access> access_;
  const scoped_refptr<KeptScripts> scripts_;
  const net::SiteForCookies site_for_cookies_;
  const std::optional<url::Origin> top_frame_origin_;
  bool on_subframe_ = false;
  raw_ptr<base::WaitableEvent> terminated_ = nullptr;
  std::unique_ptr<WorkerLoaderFactory> factory_;
};
using WorkerFetchContext = FetchContextOf<blink::WebWorkerFetchContext>;

// Blink makes a thread and waits for it, but a browser starts a Worker only when
// the one that asked has returned to its event loop. So a thread is got ready
// before Blink is told to go on. On the main thread only: others wait without
// keeping that one from starting theirs.
class ThreadPreparation {
 public:
  static ThreadPreparation& Get() {
    static base::NoDestructor<ThreadPreparation> preparation;
    return *preparation;
  }

  // `use` takes the thread within the call, if it still wants it.
  void Then(base::OnceClosure use) {
    held_.push_back(std::move(use));
    if (held_.size() == 1) {
      Continue();
    }
  }
  void Prepared() {
    ++promised_;
    PostUse();
  }

 private:
  // Each takes 5.4 MB of the 2 GB there are, most of it stack, and some of the
  // browser. Workers beyond these start once others have ended.
  static constexpr int kMostThreads = 100;

  void Continue() {
    while (!held_.empty()) {
      if (manganese_js_running_threads() + static_cast<int>(waiting_.size()) >=
          kMostThreads) {
        MainRunner()->PostDelayedTask(
            FROM_HERE,
            base::BindOnce(&ThreadPreparation::Continue,
                           base::Unretained(this)),
            base::Milliseconds(250));
        return;
      }
      Prepare(std::move(held_.front()));
      held_.pop_front();
    }
  }
  void Prepare(base::OnceClosure use) {
    waiting_.push_back(std::move(use));
    if (manganese_js_idle_threads() > promised_) {
      ++promised_;
      PostUse();
    } else {
      manganese_js_prepare_thread();
    }
  }
  void PostUse() {
    MainRunner()->PostTask(FROM_HERE,
                           base::BindOnce(&ThreadPreparation::Use,
                                          base::Unretained(this)));
  }
  void Use() {
    base::OnceClosure use = std::move(waiting_.front());
    waiting_.pop_front();
    std::move(use).Run();
    --promised_;
  }

  base::circular_deque<base::OnceClosure> held_;     // No room yet.
  base::circular_deque<base::OnceClosure> waiting_;  // For a thread.
  int promised_ = 0;  // Of the idle threads.
};

mojo::PendingRemote<blink::mojom::BrowserInterfaceBroker> BrokerFor(
    scoped_refptr<Access> access) {
  mojo::PendingRemote<blink::mojom::BrowserInterfaceBroker> broker;
  MainRunner()->PostTask(
      FROM_HERE,
      base::BindOnce(
          [](scoped_refptr<Access> access,
             mojo::PendingReceiver<blink::mojom::BrowserInterfaceBroker>
                 receiver) {
            mojo::MakeSelfOwnedReceiver(
                std::make_unique<Broker>(std::move(access)),
                std::move(receiver), MainRunner());
          },
          std::move(access), broker.InitWithNewPipeAndPassReceiver()));
  return broker;
}

class WorkerHostFactoryClient final
    : public blink::WebDedicatedWorkerHostFactoryClient {
 public:
  WorkerHostFactoryClient(blink::WebDedicatedWorker* worker,
                          scoped_refptr<Access> access)
      : worker_(worker), access_(std::move(access)) {}

  // blink::WebDedicatedWorkerHostFactoryClient:
  void CreateWorkerHost(
      const blink::DedicatedWorkerToken&,
      const blink::WebURL& script_url,
      network::mojom::CredentialsMode,
      const blink::WebFetchClientSettingsObject&,
      blink::CrossVariantMojoRemote<blink::mojom::BlobURLTokenInterfaceBase>)
      override {
    base::OnceClosure answer = base::BindOnce(
        &WorkerHostFactoryClient::Answer, weak_factory_.GetWeakPtr(),
        url::Origin::Create(GURL(blink::KURL(script_url))));
    if (emscripten_is_main_runtime_thread()) {
      ThreadPreparation::Get().Then(std::move(answer));
    } else {
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, std::move(answer));
    }
  }
  scoped_refptr<blink::WebWorkerFetchContext> CloneWorkerFetchContext(
      blink::WebWorkerFetchContext* context,
      scoped_refptr<base::SingleThreadTaskRunner>) override {
    return static_cast<WorkerFetchContext*>(context)->Clone();
  }

 private:
  void Answer(url::Origin origin) {
    mojo::PendingRemote<blink::mojom::BrowserInterfaceBroker> broker =
        BrokerFor(access_);
    // Nobody is at the other end of this.
    mojo::PendingRemote<blink::mojom::DedicatedWorkerHost> host;
    std::ignore = host.InitWithNewPipeAndPassReceiver();
    base::WeakPtr<WorkerHostFactoryClient> self = weak_factory_.GetWeakPtr();
    worker_->OnWorkerHostCreated(std::move(broker), std::move(host),
                                 blink::WebSecurityOrigin(origin));
    if (self) {
      // Without the script, which the worker then loads itself.
      worker_->OnScriptLoadStarted(
          /*worker_main_script_load_params=*/nullptr,
          /*back_forward_cache_controller_host=*/mojo::NullRemote(),
          /*policy_container=*/nullptr,
          /*coep_reporting_observer=*/mojo::NullReceiver(),
          /*dip_reporting_observer=*/mojo::NullReceiver());
    }
  }

  const raw_ptr<blink::WebDedicatedWorker> worker_;  // It owns this.
  const scoped_refptr<Access> access_;
  base::WeakPtrFactory<WorkerHostFactoryClient> weak_factory_{this};
};

scoped_refptr<Access> AccessFor(const Site& site, InterfaceBinder sockets) {
  std::vector<InterfaceBinder> binders;
  binders.push_back(base::BindRepeating(&BindBlobUrlStoreForWorker));
  binders.push_back(IndexedDbBinderFor(site));
  binders.push_back(std::move(sockets));
  binders.push_back(WorkerBinderFor(site));
  binders.push_back(SharingBinderFor(site));
  binders.push_back(CacheStorageBinderFor(site));
  return base::MakeRefCounted<Access>(std::move(binders));
}
scoped_refptr<Access> AccessFor(blink::ExecutionContext* context) {
  return AccessFor(Site::Of(context), WebSocketBinderFor(context));
}

}  // namespace

std::unique_ptr<base::MessagePump> CreateMainMessagePump() {
  auto pump = std::make_unique<MainMessagePump>();
  g_main_pump = pump.get();
  return pump;
}

std::unique_ptr<blink::WebDedicatedWorkerHostFactoryClient>
CreateWorkerHostFactoryClient(blink::WebDedicatedWorker* worker) {
  // The first worker is always one of a page, and so of the main thread.
  if (!MainRunner()) {
    MainRunner() = base::SingleThreadTaskRunner::GetCurrentDefault();
  }
  blink::ExecutionContext* context =
      static_cast<blink::DedicatedWorker*>(worker)->GetExecutionContext();
  return std::make_unique<WorkerHostFactoryClient>(
      worker, emscripten_is_main_runtime_thread() ? AccessFor(context)
                                                  : AccessOfThread());
}

scoped_refptr<blink::WebServiceWorkerFetchContext>
CreateServiceWorkerFetchContext(const Site& site,
                                scoped_refptr<KeptScripts> scripts) {
  const url::Origin origin = site.origin->ToUrlOrigin();
  return base::MakeRefCounted<
      FetchContextOf<blink::WebServiceWorkerFetchContext>>(
      // Within another site's page it gets none of the cookies for its own.
      site.partition.empty() ? net::SiteForCookies::FromOrigin(origin)
                             : net::SiteForCookies(),
      origin, AccessFor(site, WebSocketBinderFor(site)), std::move(scripts));
}

KeptScripts::KeptScripts() = default;
KeptScripts::~KeptScripts() = default;

const KeptScripts::Script* KeptScripts::Find(const std::string& url) const {
  const auto it = std::ranges::find(scripts, url, &Script::url);
  return it == scripts.end() ? nullptr : &*it;
}

mojo::PendingRemote<blink::mojom::BrowserInterfaceBroker>
CreateServiceWorkerBroker(const Site& site) {
  return BrokerFor(AccessFor(site, WebSocketBinderFor(site)));
}

mojo::PendingRemote<blink::mojom::BrowserInterfaceBroker>
CreateSharedWorkerBroker(const Site& site) {
  return CreateServiceWorkerBroker(site);
}

scoped_refptr<blink::WebWorkerFetchContext> CreateSharedWorkerFetchContext(
    blink::LocalDOMWindow* window,
    bool with_cookies) {
  const Site site = Site::Of(window);
  const blink::SecurityOrigin* top =
      window->GetFrame()->Top()->GetSecurityContext()->GetSecurityOrigin();
  return base::MakeRefCounted<WorkerFetchContext>(
      with_cookies ? window->document()->SiteForCookies()
                   : net::SiteForCookies(),
      top->ToUrlOrigin(), AccessFor(site, WebSocketBinderFor(site)));
}

void WithThread(base::OnceClosure start) {
  if (!MainRunner()) {
    MainRunner() = base::SingleThreadTaskRunner::GetCurrentDefault();
  }
  ThreadPreparation::Get().Then(std::move(start));
}

scoped_refptr<blink::WebWorkerFetchContext> CreateWorkerFetchContext(
    blink::WebLocalFrame* frame) {
  blink::LocalFrame* local =
      blink::To<blink::WebLocalFrameImpl>(frame)->GetFrame();
  const blink::SecurityOrigin* top =
      local->Top()->GetSecurityContext()->GetSecurityOrigin();
  return base::MakeRefCounted<WorkerFetchContext>(
      local->GetDocument()->SiteForCookies(), top->ToUrlOrigin(),
      AccessFor(local->DomWindow()));
}

}  // namespace manganese

// How long until a task of the main thread is due, in milliseconds; -1 if none is
// planned. For between tasks.
extern "C" EMSCRIPTEN_KEEPALIVE double manganese_next_work() {
  return manganese::g_main_pump ? manganese::g_main_pump->UntilNextWork() : -1;
}

extern "C" EMSCRIPTEN_KEEPALIVE void manganese_thread_prepared() {
  manganese::ThreadPreparation::Get().Prepared();
  manganese_js_wake();
}

// In v8/src/heap/cppgc-js/cpp-heap.cc.
extern "C" constinit thread_local size_t manganese_cpp_heap_allocated;
extern "C" constinit thread_local size_t manganese_cpp_heap_marked;

// For WorkerThread, after each of its tasks. Nothing on the stack has to do with
// its heap then. The main thread's is collected by way of Engine.
void ManganeseCollectBetweenTasks() {
  constexpr size_t kLeast = 32 * 1024 * 1024;
  if ((manganese_cpp_heap_allocated <=
           std::max(kLeast, manganese_cpp_heap_marked) &&
       !manganese::BlobMemory::WantsCollection()) ||
      base::RunLoop::IsNestedOnCurrentThread()) {
    return;
  }
  blink::ThreadState::Current()->CollectAllGarbageForTesting(
      blink::ThreadState::StackState::kNoHeapPointers);
  manganese::BlobMemory::Collected();
}

// For DedicatedWorker: where memory cannot be shared, there are no threads.
void manganese::PostToMainThread(base::OnceClosure task) {
  MainRunner()->PostTask(FROM_HERE, std::move(task));
}

bool ManganeseHasThreads() {
  static const bool has = !emscripten_is_main_runtime_thread() ||
                          manganese_js_has_threads();
  return has;
}
