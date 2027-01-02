// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/websocket.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <stdint.h>

#include <algorithm>
#include <array>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/containers/circular_deque.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/rand_util.h"
#include "base/time/time.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "mojo/public/cpp/system/data_pipe.h"
#include "mojo/public/cpp/system/simple_watcher.h"
#include "net/base/ip_endpoint.h"
#include "net/base/net_errors.h"
#include "net/base/port_util.h"
#include "net/base/url_util.h"
#include "net/websockets/websocket_handshake_challenge.h"
#include "services/network/public/mojom/network_param.mojom-blink.h"
#include "services/network/public/mojom/websocket.mojom-blink.h"
#include "third_party/blink/public/mojom/websockets/websocket_connector.mojom-blink.h"
#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"
#include "third_party/blink/public/platform/platform.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_binding_for_core.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/execution_context/execution_context.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/manganese/cookies.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "v8/include/v8.h"

// The host page's half. `headers` is "Name: value" lines.
EM_JS(void,
      manganese_js_websocket_connect,
      (int id, const char* url, const char* headers, const char* protocols,
       const char* key, const char* accept),
      {
        const host = Module["host"];
        host["websocketConnect"](id, UTF8ToString(url), UTF8ToString(headers),
                                 UTF8ToString(protocols), UTF8ToString(key),
                                 UTF8ToString(accept));
      });
// Returns how many bytes the host has yet to hand to the network.
EM_JS(double,
      manganese_js_websocket_send,
      (int id, int text, const uint8_t* data, int length),
      {
        return Module["host"]["websocketSend"](
            id, !!text, HEAPU8.slice(data, data + length));
      });
EM_JS(void, manganese_js_websocket_close, (int id, int code, const char* reason),
      { Module["host"]["websocketClose"](id, code, UTF8ToString(reason)); });
EM_JS(void, manganese_js_websocket_abort, (int id),
      { Module["host"]["websocketAbort"](id); });
// `bytes` of what the host delivered have reached the page.
EM_JS(void, manganese_js_websocket_consumed, (int id, double bytes),
      { Module["host"]["websocketConsumed"](id, bytes); });

namespace manganese {

namespace {

namespace network_mojom = network::mojom::blink;

// Past this much waiting in the host, no more is taken from the page, which
// then sees its bufferedAmount grow. The host says when it has drained.
constexpr double kMaxQueued = 1024 * 1024;
constexpr uint32_t kPipeSize = 512 * 1024;
// A message longer than this is not one a page in 2 GB of memory could hold.
constexpr uint64_t kMaxSend = 256 * 1024 * 1024;

// What the handshake may carry: cookies as for a request by the document.
std::string CookieForHandshake(const blink::KURL& url, RequestContext& context) {
  static constexpr char kCookie[] = "Cookie: ";
  const std::string headers = RequestHopHeaders(
      context, net::ChangeWebSocketSchemeToHttpScheme(GURL(url)), "GET");
  if (!headers.starts_with(kCookie)) {
    return std::string();
  }
  const size_t start = sizeof(kCookie) - 1;
  return headers.substr(start, headers.find('\n') - start);
}

class Socket;
using SocketMap = std::map<int, std::unique_ptr<Socket>>;

SocketMap& Sockets() {
  static base::NoDestructor<SocketMap> sockets;
  return *sockets;
}

scoped_refptr<base::SingleThreadTaskRunner>& TaskRunner() {
  static base::NoDestructor<scoped_refptr<base::SingleThreadTaskRunner>> runner;
  return *runner;
}

// One connection, from Connect() until the page has heard its end or let go.
class Socket final : public network_mojom::WebSocket {
 public:
  // What the host reported, in the order the page must hear it.
  struct Event {
    enum class Type { kText, kBinary, kClosing, kClosed, kFailed };
    Type type;
    std::vector<uint8_t> data;  // Of a message.
    uint16_t code = 0;
    bool clean = false;
    std::string text;  // The reason of a close or failure.
  };

  Socket(int id,
         const blink::KURL& url,
         scoped_refptr<const blink::SecurityOrigin> origin,
         RequestContext context,
         mojo::PendingRemote<network_mojom::WebSocketHandshakeClient> client)
      : id_(id),
        url_(url),
        origin_(std::move(origin)),
        context_(std::move(context)),
        handshake_client_(std::move(client), TaskRunner()),
        readable_watcher_(FROM_HERE,
                          mojo::SimpleWatcher::ArmingPolicy::MANUAL,
                          TaskRunner()),
        writable_watcher_(FROM_HERE,
                          mojo::SimpleWatcher::ArmingPolicy::MANUAL,
                          TaskRunner()) {
    handshake_client_.set_disconnect_handler(
        base::BindOnce(&Socket::Abort, base::Unretained(this)));
  }

  void Start(const blink::Vector<blink::String>& protocols,
             const blink::String& user_agent) {
    const int port =
        url_.Port() ? url_.Port() : (url_.ProtocolIs("wss") ? 443 : 80);
    if (!net::IsPortAllowedForScheme(
            port, url_.ProtocolIs("wss") ? "wss" : "ws")) {
      FailHandshake("net::ERR_UNSAFE_PORT", net::ERR_UNSAFE_PORT, -1);
      return;
    }
    std::string headers = "Origin: " + origin_->ToString().Utf8() + "\n";
    headers += "User-Agent: " +
               (user_agent.empty()
                    ? blink::Platform::Current()->UserAgent().Utf8()
                    : user_agent.Utf8()) +
               "\n";
    const std::string cookie = CookieForHandshake(url_, context_);
    if (!cookie.empty()) {
      headers += "Cookie: " + cookie + "\n";
    }
    std::string list;
    for (const blink::String& protocol : protocols) {
      list += (list.empty() ? "" : ", ") + protocol.Utf8();
    }
    std::array<uint8_t, 16> nonce;
    base::RandBytes(nonce);
    const std::string key = base::Base64Encode(nonce);
    manganese_js_websocket_connect(
        id_, url_.GetString().Utf8().c_str(), headers.c_str(), list.c_str(),
        key.c_str(), net::ComputeSecWebSocketAccept(key).c_str());
  }

  // `headers` is the reply's, as "Name: value" lines.
  void Opened(const std::string& protocol, const std::string& headers) {
    if (!handshake_client_) {
      return;
    }
    auto response = network_mojom::WebSocketHandshakeResponse::New();
    response->url = url_;
    response->http_version = network_mojom::HttpVersion::New(1, 1);
    response->status_code = 101;
    response->status_text = "Switching Protocols";
    response->remote_endpoint = net::IPEndPoint(net::IPAddress(0, 0, 0, 0), 0);
    HeaderList cookies;
    for (size_t at = 0; at < headers.size();) {
      size_t end = headers.find('\n', at);
      end = end == std::string::npos ? headers.size() : end;
      const std::string line = headers.substr(at, end - at);
      at = end + 1;
      const size_t colon = line.find(": ");
      if (colon == std::string::npos) {
        continue;
      }
      const blink::String name =
          blink::String::FromUtf8(line.substr(0, colon));
      if (blink::EqualIgnoringAsciiCase(name, "set-cookie")) {
        cookies.emplace_back("Set-Cookie", line.substr(colon + 2));
        continue;  // Not the page's to see.
      }
      response->headers.push_back(network_mojom::HttpHeader::New(
          name, blink::String::FromUtf8(line.substr(colon + 2))));
    }
    HandleHopResponse(context_, 101, cookies);
    response->headers_text = blink::g_empty_string;
    response->selected_protocol = blink::String::FromUtf8(protocol);
    response->extensions = blink::g_empty_string;

    const MojoCreateDataPipeOptions options{
        sizeof(MojoCreateDataPipeOptions), MOJO_CREATE_DATA_PIPE_FLAG_NONE, 1,
        kPipeSize};
    mojo::ScopedDataPipeConsumerHandle readable;
    mojo::ScopedDataPipeProducerHandle writable;
    CHECK_EQ(mojo::CreateDataPipe(&options, to_page_, readable),
             MOJO_RESULT_OK);
    CHECK_EQ(mojo::CreateDataPipe(&options, writable, from_page_),
             MOJO_RESULT_OK);
    writable_watcher_.Watch(
        to_page_.get(), MOJO_HANDLE_SIGNAL_WRITABLE,
        MOJO_WATCH_CONDITION_SATISFIED,
        base::BindRepeating(&Socket::OnPipe, base::Unretained(this),
                            &Socket::Deliver));
    readable_watcher_.Watch(
        from_page_.get(), MOJO_HANDLE_SIGNAL_READABLE,
        MOJO_WATCH_CONDITION_SATISFIED,
        base::BindRepeating(&Socket::OnPipe, base::Unretained(this),
                            &Socket::Take));

    mojo::PendingRemote<network_mojom::WebSocket> socket;
    receiver_.Bind(socket.InitWithNewPipeAndPassReceiver(), TaskRunner());
    receiver_.set_disconnect_handler(
        base::BindOnce(&Socket::Abort, base::Unretained(this)));
    auto client_receiver = client_.BindNewPipeAndPassReceiver(TaskRunner());
    handshake_client_->OnConnectionEstablished(
        std::move(socket), std::move(client_receiver), std::move(response),
        std::move(readable), std::move(writable));
    handshake_client_.reset();
  }

  void Queue(Event event) {
    if (handshake_client_) {  // Nothing but a failure comes this early.
      FailHandshake(event.text, net::ERR_FAILED, event.code ? event.code : -1);
      return;
    }
    events_.push_back(std::move(event));
    Deliver();
  }

  void Drained() {
    host_full_ = false;
    Take();
  }

  // network::mojom::WebSocket:
  void SendMessage(network_mojom::WebSocketMessageType type,
                   uint64_t data_length) override {
    outgoing_.push_back(
        {type == network_mojom::WebSocketMessageType::TEXT, data_length});
    Take();
  }

  void StartReceiving() override {
    receiving_ = true;
    Deliver();
  }

  void StartClosingHandshake(uint16_t code,
                             const blink::String& reason) override {
    close_ = {code, reason.Utf8()};
    Take();  // After the messages before it.
  }

 private:
  struct Outgoing {
    bool text;
    uint64_t length;
  };

  // Deletes this.
  void Destroy() { Sockets().erase(id_); }

  // The page let go: it navigated, or called close() while connecting.
  void Abort() {
    manganese_js_websocket_abort(id_);
    Destroy();
  }

  void FailHandshake(const std::string& message, int error, int status) {
    handshake_client_->OnFailure(blink::String::FromUtf8(message), error,
                                 status);
    manganese_js_websocket_abort(id_);
    // The failure is sent first; then the page sees the pipe close.
    Destroy();
  }

  void OnPipe(void (Socket::*next)(),
              MojoResult result,
              const mojo::HandleSignalsState& state) {
    if (result == MOJO_RESULT_OK) {
      (this->*next)();
    }
  }

  // Reads the page's messages out of the pipe and gives them to the host.
  void Take() {
    while (!outgoing_.empty() && !host_full_) {
      const Outgoing message = outgoing_.front();
      if (message.length > kMaxSend) {
        manganese_js_websocket_abort(id_);
        client_.ResetWithReason(0, "Message Too Big");
        Destroy();
        return;
      }
      while (partial_.size() < message.length) {
        base::span<const uint8_t> buffer;
        const MojoResult result =
            from_page_->BeginReadData(MOJO_READ_DATA_FLAG_NONE, buffer);
        if (result == MOJO_RESULT_SHOULD_WAIT) {
          readable_watcher_.ArmOrNotify();
          return;
        }
        if (result != MOJO_RESULT_OK) {
          return;  // The page is going away; the receiver will say so.
        }
        const size_t count = static_cast<size_t>(std::min<uint64_t>(
            buffer.size(), message.length - partial_.size()));
        const auto part = buffer.first(count);
        partial_.insert(partial_.end(), part.begin(), part.end());
        from_page_->EndReadData(count);
      }
      outgoing_.pop_front();
      std::vector<uint8_t> data = std::move(partial_);
      partial_.clear();
      host_full_ = manganese_js_websocket_send(
                       id_, message.text, data.data(),
                       static_cast<int>(data.size())) > kMaxQueued;
    }
    if (outgoing_.empty() && close_) {
      manganese_js_websocket_close(id_, close_->first, close_->second.c_str());
      close_.reset();
    }
  }

  // Writes what the host reported to the page, as far as it will take it.
  void Deliver() {
    if (!receiving_ || flushing_) {
      return;
    }
    while (!events_.empty()) {
      Event& event = events_.front();
      if (event.type == Event::Type::kText ||
          event.type == Event::Type::kBinary) {
        if (!announced_) {
          announced_ = true;
          client_->OnDataFrame(
              /*fin=*/true,
              event.type == Event::Type::kText
                  ? network_mojom::WebSocketMessageType::TEXT
                  : network_mojom::WebSocketMessageType::BINARY,
              event.data.size());
        }
        while (written_ < event.data.size()) {
          size_t count = 0;
          const MojoResult result = to_page_->WriteData(
              base::span(event.data).subspan(written_),
              MOJO_WRITE_DATA_FLAG_NONE, count);
          if (result == MOJO_RESULT_SHOULD_WAIT) {
            writable_watcher_.ArmOrNotify();
            return;
          }
          if (result != MOJO_RESULT_OK) {
            return;  // The page is going away; the receiver will say so.
          }
          written_ += count;
        }
        manganese_js_websocket_consumed(id_, event.data.size());
        events_.pop_front();
        written_ = 0;
        announced_ = false;
        unflushed_ = true;
        continue;
      }
      // Blink drops what it has not read when told of a close, and it reads
      // the pipe in tasks of its own. A round trip puts this after those.
      if (unflushed_) {
        unflushed_ = false;
        flushing_ = true;
        client_.QueryVersion(
            base::BindOnce(&Socket::Flushed, base::Unretained(this)));
        return;
      }
      switch (event.type) {
        case Event::Type::kClosing:
          client_->OnClosingHandshake();
          events_.pop_front();
          break;
        case Event::Type::kClosed:
          client_->OnDropChannel(event.clean, event.code,
                                 blink::String::FromUtf8(event.text));
          Destroy();
          return;
        default:
          // The page hears of an error, and of no code or reason.
          client_.ResetWithReason(0, event.text);
          Destroy();
          return;
      }
    }
  }

  void Flushed(uint32_t version) {
    flushing_ = false;
    Deliver();
  }

  const int id_;
  const blink::KURL url_;
  const scoped_refptr<const blink::SecurityOrigin> origin_;
  RequestContext context_;
  mojo::Remote<network_mojom::WebSocketHandshakeClient> handshake_client_;
  mojo::Remote<network_mojom::WebSocketClient> client_;
  mojo::Receiver<network_mojom::WebSocket> receiver_{this};

  mojo::ScopedDataPipeProducerHandle to_page_;
  mojo::ScopedDataPipeConsumerHandle from_page_;
  mojo::SimpleWatcher readable_watcher_;
  mojo::SimpleWatcher writable_watcher_;

  base::circular_deque<Outgoing> outgoing_;
  std::vector<uint8_t> partial_;  // Of the first of those.
  bool host_full_ = false;
  std::optional<std::pair<uint16_t, std::string>> close_;

  base::circular_deque<Event> events_;
  size_t written_ = 0;  // Of the first of those.
  bool announced_ = false;
  bool receiving_ = false;
  bool unflushed_ = false;
  bool flushing_ = false;
};

class Connector final : public blink::mojom::blink::WebSocketConnector {
 public:
  Connector(scoped_refptr<const blink::SecurityOrigin> origin,
            RequestContext context)
      : origin_(std::move(origin)), context_(std::move(context)) {}

  void Connect(
      const blink::KURL& url,
      const blink::Vector<blink::String>& requested_protocols,
      const blink::String& user_agent,
      mojo::PendingRemote<network_mojom::WebSocketHandshakeClient> client,
      const std::optional<base::UnguessableToken>& throttling_profile_id,
      network_mojom::IPAddressSpace target_address_space) override {
    static int next_id = 0;
    const int id = ++next_id;
    auto socket =
        std::make_unique<Socket>(id, url, origin_, context_,
                                 std::move(client));
    Socket* started = socket.get();
    Sockets()[id] = std::move(socket);
    started->Start(requested_protocols, user_agent);
  }

 private:
  const scoped_refptr<const blink::SecurityOrigin> origin_;
  const RequestContext context_;
};

// The broker is one for all frames, so the asking document is taken to be that
// of the script running: Blink asks from inside the WebSocket's constructor.
RequestContext ContextOf(blink::ExecutionContext* context) {
  RequestContext request;
  request.mode = network::mojom::RequestMode::kNoCors;
  request.credentials = network::mojom::CredentialsMode::kInclude;
  request.initiator = context->GetSecurityOrigin()->ToUrlOrigin();
  if (auto* window = blink::DynamicTo<blink::LocalDOMWindow>(context)) {
    request.site_for_cookies = window->document()->SiteForCookies();
    request.top_frame_origin =
        window->document()->TopFrameOrigin()->ToUrlOrigin();
  }
  return request;
}

void Bind(scoped_refptr<const blink::SecurityOrigin> origin,
          RequestContext request,
          mojo::PendingReceiver<blink::mojom::blink::WebSocketConnector>
              receiver) {
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<Connector>(std::move(origin), std::move(request)),
      std::move(receiver), TaskRunner());
}

void BindConnector(mojo::ScopedMessagePipeHandle pipe) {
  v8::Isolate* isolate = v8::Isolate::GetCurrent();
  v8::HandleScope handle_scope(isolate);
  blink::ExecutionContext* context = blink::CurrentExecutionContext(isolate);
  if (!context) {
    return;
  }
  Bind(context->GetSecurityOrigin(), ContextOf(context),
       mojo::PendingReceiver<blink::mojom::blink::WebSocketConnector>(
           std::move(pipe)));
}

Socket* Find(int id) {
  auto it = Sockets().find(id);
  return it == Sockets().end() ? nullptr : it->second.get();
}

// The host's calls come from outside any task.
void Post(int id, Socket::Event event) {
  TaskRunner()->PostTask(
      FROM_HERE, base::BindOnce(
                     [](int id, Socket::Event event) {
                       if (Socket* socket = Find(id)) {
                         socket->Queue(std::move(event));
                       }
                     },
                     id, std::move(event)));
}

}  // namespace

namespace {

InterfaceBinder BinderFor(scoped_refptr<const blink::SecurityOrigin> origin,
                          RequestContext request) {
  return base::BindRepeating(
      [](scoped_refptr<const blink::SecurityOrigin> origin,
         const RequestContext& request,
         mojo::GenericPendingReceiver& receiver) {
        auto connector =
            receiver.As<blink::mojom::blink::WebSocketConnector>();
        if (!connector) {
          return false;
        }
        Bind(origin, request, std::move(connector));
        return true;
      },
      std::move(origin), std::move(request));
}

}  // namespace

InterfaceBinder WebSocketBinderFor(blink::ExecutionContext* context) {
  return BinderFor(context->GetSecurityOrigin()->IsolatedCopy(),
                   ContextOf(context));
}

InterfaceBinder WebSocketBinderFor(const Site& site) {
  RequestContext request;
  request.mode = network::mojom::RequestMode::kNoCors;
  request.credentials = network::mojom::CredentialsMode::kInclude;
  request.initiator = site.origin->ToUrlOrigin();
  request.top_frame_origin = *request.initiator;
  // Within another site's page it gets none of the cookies for its own.
  if (site.partition.empty()) {
    request.site_for_cookies = net::SiteForCookies::FromOrigin(
        *request.initiator);
  }
  return BinderFor(site.origin, std::move(request));
}

void InitializeWebSockets(
    scoped_refptr<base::SingleThreadTaskRunner> task_runner) {
  TaskRunner() = std::move(task_runner);
  blink::GetEmptyBrowserInterfaceBroker().SetBinderForTesting(
      blink::mojom::blink::WebSocketConnector::Name_,
      base::BindRepeating(&BindConnector));
}

}  // namespace manganese

extern "C" {

EMSCRIPTEN_KEEPALIVE void manganese_websocket_open(int id,
                                                   const char* protocol,
                                                   const char* headers) {
  manganese::TaskRunner()->PostTask(
      FROM_HERE, base::BindOnce(
                     [](int id, std::string protocol, std::string headers) {
                       if (auto* socket = manganese::Find(id)) {
                         socket->Opened(protocol, headers);
                       }
                     },
                     id, std::string(protocol), std::string(headers)));
}

// `data` is the caller's to free.
EMSCRIPTEN_KEEPALIVE void manganese_websocket_message(int id,
                                                      int text,
                                                      const uint8_t* data,
                                                      int length) {
  using Event = manganese::Socket::Event;
  // SAFETY: the host passes a buffer it allocated with this length.
  Event event{text ? Event::Type::kText : Event::Type::kBinary,
              std::vector<uint8_t>(data, UNSAFE_BUFFERS(data + length))};
  manganese::Post(id, std::move(event));
}

EMSCRIPTEN_KEEPALIVE void manganese_websocket_closing(int id) {
  manganese::Post(id, {manganese::Socket::Event::Type::kClosing});
}

EMSCRIPTEN_KEEPALIVE void manganese_websocket_closed(int id,
                                                     int clean,
                                                     int code,
                                                     const char* reason) {
  manganese::Post(id, {manganese::Socket::Event::Type::kClosed,
                       {},
                       static_cast<uint16_t>(code),
                       clean != 0,
                       reason});
}

// `status` is the HTTP status that refused the handshake, or zero.
EMSCRIPTEN_KEEPALIVE void manganese_websocket_failed(int id,
                                                     const char* message,
                                                     int status) {
  manganese::Post(id, {manganese::Socket::Event::Type::kFailed,
                       {},
                       static_cast<uint16_t>(status),
                       false,
                       message});
}

EMSCRIPTEN_KEEPALIVE void manganese_websocket_drained(int id) {
  manganese::TaskRunner()->PostTask(FROM_HERE, base::BindOnce(
                                                   [](int id) {
                                                     if (auto* socket =
                                                             manganese::Find(
                                                                 id)) {
                                                       socket->Drained();
                                                     }
                                                   },
                                                   id));
}

}  // extern "C"
