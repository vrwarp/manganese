// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The engine's half of DevTools: Blink's own inspector, whose protocol (CDP) the
// host carries between it and DevTools' interface, which runs in the host
// browser. What a browser process would answer, the host does (devtools.js).

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>

#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/compiler_specific.h"
#include "base/containers/span.h"
#include "base/no_destructor.h"
#include "mojo/public/cpp/bindings/associated_receiver.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "third_party/blink/public/mojom/devtools/devtools_agent.mojom-blink.h"
#include "third_party/blink/renderer/core/exported/web_dev_tools_agent_impl.h"
#include "third_party/blink/renderer/core/exported/web_view_impl.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/inspector_protocol/crdtp/dispatch.h"
#include "third_party/inspector_protocol/crdtp/json.h"
#include "third_party/inspector_protocol/crdtp/span.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/point_conversions.h"
#include "ui/gfx/geometry/point_f.h"

// One JSON message, a response or an event.
EM_JS_DEPS(manganese_devtools, "$UTF8ToString");
EM_JS(void, manganese_js_devtools, (const uint8_t* json, int length), {
  const host = Module["host"];
  if (host && host["devtools"]) {
    host["devtools"](UTF8ToString(json, length));
  }
});

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;

class DevTools final : public mojom::DevToolsSessionHost {
 public:
  // Returns null for a tab without a page to inspect.
  static std::unique_ptr<DevTools> Attach(Tab& tab) {
    blink::WebLocalFrameImpl* frame = tab.MainFrame();
    if (!frame) {
      return nullptr;
    }
    return std::unique_ptr<DevTools>(new DevTools(*frame));
  }

  void Send(base::span<const uint8_t> json) {
    std::vector<uint8_t> cbor;
    if (!crdtp::json::ConvertJSONToCBOR(
             crdtp::span<uint8_t>(json.data(), json.size()), &cbor)
             .ok()) {
      return;
    }
    const crdtp::Dispatchable command(crdtp::SpanFrom(cbor),
                                      /*fallthrough_data=*/{},
                                      /*fallthrough_callback=*/nullptr);
    if (!command.ok() || !command.HasCallId()) {
      return;
    }
    session_->DispatchProtocolCommand(
        command.CallId(),
        blink::String::FromUtf8(std::string_view(
            reinterpret_cast<const char*>(command.Method().data()),
            command.Method().size())),
        cbor, blink::String(""));
  }

  // Has the interface show what is at `point`, in the page's own pixels.
  void Inspect(const gfx::Point& point) { agent_->InspectElement(point); }

  // mojom::DevToolsSessionHost:
  void DispatchProtocolResponse(
      mojom::DevToolsMessagePtr message,
      int call_id,
      mojom::RendererOriginatingSessionStatePtr updates) override {
    Report(*message);
  }
  void DispatchProtocolNotification(
      mojom::DevToolsMessagePtr message,
      mojom::RendererOriginatingSessionStatePtr updates) override {
    Report(*message);
  }

 private:
  explicit DevTools(blink::WebLocalFrameImpl& frame) {
    // A frame's agent is bound once, and outlives the sessions.
    blink::WebDevToolsAgentImpl* agent =
        frame.DevToolsAgentImpl(/*create_if_necessary=*/true);
    mojo::PendingAssociatedRemote<mojom::DevToolsAgentHost> host;
    agent_host_ = host.InitWithNewEndpointAndPassReceiver();
    agent_host_.EnableUnassociatedUsage();
    agent->BindReceiver(std::move(host),
                        agent_.BindNewEndpointAndPassDedicatedReceiver());
    auto state = mojom::DevToolsSessionState::New();
    state->browser_originating_session_state =
        mojom::BrowserOriginatingSessionState::New();
    // Not null, as a new blink::String would be.
    state->browser_originating_session_state->script_to_evaluate_on_load_once =
        "";
    state->browser_originating_session_state->paused_in_debugger_message = "";
    agent_->AttachDevToolsSession(
        receiver_.BindNewEndpointAndPassRemote(),
        session_.BindNewEndpointAndPassReceiver(),
        io_session_.BindNewPipeAndPassReceiver(), std::move(state),
        /*client_expects_binary_responses=*/false, /*client_is_trusted=*/true,
        /*session_id=*/blink::String(""),
        /*session_waits_for_debugger=*/false);
  }

  static void Report(const mojom::DevToolsMessage& message) {
    const base::span<const uint8_t> json(message.data);
    manganese_js_devtools(json.data(), static_cast<int>(json.size()));
  }

  mojo::AssociatedRemote<mojom::DevToolsAgent> agent_;
  // Nobody listens, but closing it would end the agent's connection.
  mojo::PendingAssociatedReceiver<mojom::DevToolsAgentHost> agent_host_;
  mojo::AssociatedReceiver<mojom::DevToolsSessionHost> receiver_{this};
  mojo::AssociatedRemote<mojom::DevToolsSession> session_;
  mojo::Remote<mojom::DevToolsSession> io_session_;
};

std::unique_ptr<DevTools>& Current() {
  static base::NoDestructor<std::unique_ptr<DevTools>> devtools;
  return *devtools;
}

}  // namespace

}  // namespace manganese

extern "C" {

// Inspects a tab, in place of any other. Returns whether there is a page.
EMSCRIPTEN_KEEPALIVE int manganese_devtools_attach(int tab) {
  manganese::Current() = nullptr;
  manganese::Tab* inspected = manganese::Tab::Find(tab);
  if (inspected) {
    manganese::Current() = manganese::DevTools::Attach(*inspected);
  }
  return !!manganese::Current();
}

EMSCRIPTEN_KEEPALIVE void manganese_devtools_detach() {
  manganese::Current() = nullptr;
}

EMSCRIPTEN_KEEPALIVE void manganese_devtools_inspect(float x, float y) {
  if (manganese::Current()) {
    manganese::Current()->Inspect(gfx::ToRoundedPoint(gfx::PointF(x, y)));
  }
}

// One JSON command.
EMSCRIPTEN_KEEPALIVE void manganese_devtools_send(const uint8_t* json,
                                                  int length) {
  if (manganese::Current()) {
    // SAFETY: the host passes a buffer it allocated with this length.
    manganese::Current()->Send(UNSAFE_BUFFERS(
        base::span(json, static_cast<size_t>(length))));
  }
}

}  // extern "C"
