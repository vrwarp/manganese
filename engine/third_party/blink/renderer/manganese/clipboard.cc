// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/clipboard.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <stdint.h>

#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/compiler_specific.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/run_loop.h"
#include "mojo/public/cpp/base/big_buffer.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/mojom/clipboard/clipboard.mojom-blink.h"
#include "third_party/blink/public/mojom/permissions/permission_status.mojom-blink.h"
#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"
#include "third_party/blink/public/platform/web_drag_data.h"
#include "third_party/blink/public/platform/web_runtime_features.h"
#include "third_party/blink/renderer/core/clipboard/manganese_paste_hook.h"
#include "third_party/blink/renderer/core/editing/commands/editor_command.h"
#include "third_party/blink/renderer/core/editing/editor.h"
#include "third_party/blink/renderer/core/exported/web_view_impl.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/blink/renderer/core/page/focus_controller.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "third_party/blink/renderer/manganese/drag.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/gfx/codec/png_codec.h"

// Takes what a page put on the clipboard. A negative length means that format
// was not written. The bytes are the engine's: the host copies them at once.
EM_JS(void,
      manganese_js_clipboard_write,
      (const uint8_t* text,
       int text_length,
       const uint8_t* html,
       int html_length,
       const uint8_t* png,
       int png_length),
      {
        const host = Module["host"];
        if (!host || !host["clipboardWrite"]) {
          return;
        }
        const copy = (pointer, length) => length < 0 ? null
            : HEAPU8.slice(pointer >>> 0, (pointer >>> 0) + length);
        host["clipboardWrite"](copy(text, text_length),
                               copy(html, html_length), copy(png, png_length));
      });
// Asks the user to let a page read the clipboard. The host answers with
// manganese_clipboard_answer(). Returns whether it was asked.
EM_JS(int, manganese_js_clipboard_ask, (int id), {
  const host = Module["host"];
  if (!host || !host["clipboardAsk"]) {
    return 0;
  }
  host["clipboardAsk"](id);
  return 1;
});

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;

// What the host says is on the clipboard, while a paste is being delivered.
struct Store {
  std::optional<blink::String> text;
  std::optional<blink::String> html;
  std::vector<uint8_t> png;
  std::optional<blink::WebDragData> files;
};

Store& TheStore() {
  static base::NoDestructor<Store> store;
  return *store;
}

// Changes with every change of what a read would return.
uint64_t g_sequence = 1;

void EmptyStore() {
  TheStore() = Store();
  ++g_sequence;
}

const blink::WebDragData* PastedFiles() {
  return TheStore().files ? &*TheStore().files : nullptr;
}

// What a page has written since the last commit.
struct Written {
  std::optional<std::string> text;
  std::optional<std::string> html;
  std::optional<std::vector<uint8_t>> png;
};

class ClipboardHost final : public mojom::ClipboardHost {
 public:
  void GetSequenceNumber(mojom::ClipboardBuffer,
                         GetSequenceNumberCallback callback) override {
    std::move(callback).Run(absl::uint128(g_sequence));
  }
  void IsFormatAvailable(mojom::ClipboardFormat format,
                         mojom::ClipboardBuffer,
                         IsFormatAvailableCallback callback) override {
    std::move(callback).Run(
        (format == mojom::ClipboardFormat::kPlaintext && TheStore().text) ||
        (format == mojom::ClipboardFormat::kHtml && TheStore().html));
  }
  void ReadAvailableTypes(mojom::ClipboardBuffer,
                          ReadAvailableTypesCallback callback) override {
    std::move(callback).Run(Types());
  }
  void ReadAvailableCustomAndStandardFormats(
      ReadAvailableCustomAndStandardFormatsCallback callback) override {
    std::move(callback).Run(Types());
  }
  void ReadText(mojom::ClipboardBuffer, ReadTextCallback callback) override {
    std::move(callback).Run(TheStore().text.value_or(blink::g_empty_string));
  }
  void ReadHtml(mojom::ClipboardBuffer, ReadHtmlCallback callback) override {
    const blink::String html =
        TheStore().html.value_or(blink::g_empty_string);
    std::move(callback).Run(html, blink::KURL(), 0, html.length());
  }
  void ReadSvg(mojom::ClipboardBuffer, ReadSvgCallback callback) override {
    std::move(callback).Run(blink::g_empty_string);
  }
  void ReadRtf(mojom::ClipboardBuffer, ReadRtfCallback callback) override {
    std::move(callback).Run(blink::g_empty_string);
  }
  void ReadPng(mojom::ClipboardBuffer, ReadPngCallback callback) override {
    std::move(callback).Run(
        mojo_base::BigBuffer(base::span(TheStore().png)));
  }
  // Files have no paths here; the paste hook adds them.
  void ReadFiles(mojom::ClipboardBuffer, ReadFilesCallback callback) override {
    std::move(callback).Run(mojom::ClipboardFiles::New(
        blink::Vector<mojom::DataTransferFilePtr>(), blink::String()));
  }
  void ReadDataTransferCustomData(
      mojom::ClipboardBuffer,
      const blink::String&,
      ReadDataTransferCustomDataCallback callback) override {
    std::move(callback).Run(blink::g_empty_string);
  }
  void ReadUnsanitizedCustomFormat(
      const blink::String&,
      ReadUnsanitizedCustomFormatCallback callback) override {
    std::move(callback).Run(mojo_base::BigBuffer());
  }

  void WriteText(const blink::String& text) override {
    written_.text = text.Utf8();
  }
  void WriteHtml(const blink::String& markup, const blink::KURL&) override {
    written_.html = markup.Utf8();
  }
  void WriteImage(const SkBitmap& bitmap) override {
    written_.png = gfx::PNGCodec::EncodeBGRASkBitmap(
        bitmap, /*discard_transparency=*/false);
  }
  // The host's clipboard takes none of these.
  void WriteSvg(const blink::String&) override {}
  void WriteSmartPasteMarker() override {}
  void WriteDataTransferCustomData(
      const blink::HashMap<blink::String, blink::String>&) override {}
  void WriteBookmark(const blink::String&, const blink::String&) override {}
  void WriteUnsanitizedCustomFormat(const blink::String&,
                                    mojo_base::BigBuffer) override {}

  void CommitWrite() override {
    const Written written = std::exchange(written_, Written());
    if (!written.text && !written.html && !written.png) {
      return;
    }
    // A later read is of something else.
    ++g_sequence;
    auto data = [](const auto& value) {
      return value ? reinterpret_cast<const uint8_t*>(value->data()) : nullptr;
    };
    auto length = [](const auto& value) {
      return value ? static_cast<int>(value->size()) : -1;
    };
    manganese_js_clipboard_write(
        data(written.text), length(written.text), data(written.html),
        length(written.html), data(written.png), length(written.png));
  }

  void RegisterClipboardListener(
      mojo::PendingRemote<mojom::ClipboardListener>) override {}

 private:
  static blink::Vector<blink::String> Types() {
    blink::Vector<blink::String> types;
    if (TheStore().text) {
      types.push_back("text/plain");
    }
    if (TheStore().html) {
      types.push_back("text/html");
    }
    if (!TheStore().png.empty()) {
      types.push_back("image/png");
    }
    return types;
  }

  Written written_;
};

scoped_refptr<base::SingleThreadTaskRunner>& ClipboardTaskRunner() {
  static base::NoDestructor<scoped_refptr<base::SingleThreadTaskRunner>> runner;
  return *runner;
}

void BindClipboardHost(mojo::ScopedMessagePipeHandle pipe) {
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<ClipboardHost>(),
      mojo::PendingReceiver<mojom::ClipboardHost>(std::move(pipe)),
      ClipboardTaskRunner());
}

using PermissionCallback =
    mojom::PermissionService::RequestPermissionCallback;

std::map<int, PermissionCallback>& Requests() {
  static base::NoDestructor<std::map<int, PermissionCallback>> requests;
  return *requests;
}

mojom::PermissionStatusWithDetailsPtr Status(bool granted) {
  return mojom::PermissionStatusWithDetails::New(
      granted ? mojom::PermissionStatus::GRANTED
              : mojom::PermissionStatus::DENIED,
      nullptr);
}

// The frame that has the focus, which editing commands act on.
blink::LocalFrame* FocusedFrame() {
  blink::WebViewImpl* view = ActiveView();
  if (!view || !view->GetPage()) {
    return nullptr;
  }
  return blink::DynamicTo<blink::LocalFrame>(
      view->GetPage()->GetFocusController().FocusedOrMainFrame());
}

}  // namespace

void InitializeClipboard(
    scoped_refptr<base::SingleThreadTaskRunner> main_task_runner) {
  ClipboardTaskRunner() = std::move(main_task_runner);
  blink::GetEmptyBrowserInterfaceBroker().SetBinderForTesting(
      mojom::ClipboardHost::Name_, base::BindRepeating(&BindClipboardHost));
  // A ClipboardItem that reads the clipboard when asked for its data would find
  // the store empty by then, so read() has to take everything at once.
  blink::WebRuntimeFeatures::EnableFeatureFromString(
      "ReadClipboardDataOnClipboardItemGetType", false);
  blink::SetManganesePasteFiles(&PastedFiles);
}

// The clipboard's whole permission policy is in these two functions, for a
// store of per-origin answers to take over.
bool HasClipboardPermission(const mojom::PermissionDescriptor& permission,
                            mojom::PermissionStatus* status) {
  switch (permission.name) {
    case mojom::PermissionName::CLIPBOARD_READ:
      *status = mojom::PermissionStatus::ASK;  // Every time.
      return true;
    case mojom::PermissionName::CLIPBOARD_WRITE:
      *status = mojom::PermissionStatus::GRANTED;
      return true;
    default:
      return false;
  }
}

// Writing needs only the user's action. Reading needs the user's answer, and an
// action to ask for it, so that a page cannot prompt on its own.
bool RequestClipboardPermission(
    const mojom::PermissionDescriptor& permission,
    PermissionCallback* callback) {
  const bool read = permission.name == mojom::PermissionName::CLIPBOARD_READ;
  if (!read && permission.name != mojom::PermissionName::CLIPBOARD_WRITE) {
    return false;
  }
  const bool gesture = permission.extension &&
                       permission.extension->is_clipboard() &&
                       permission.extension->get_clipboard()->has_user_gesture;
  if (!read || !gesture) {
    std::move(*callback).Run(Status(!read && gesture));
    return true;
  }
  static int next_id = 0;
  const int id = ++next_id;
  Requests()[id] = std::move(*callback);
  if (!manganese_js_clipboard_ask(id)) {
    auto node = Requests().extract(id);
    std::move(node.mapped()).Run(Status(false));
  }
  return true;
}

}  // namespace manganese

using manganese::TheStore;

extern "C" {

// Starts a delivery: what the calls below describe is what the clipboard holds
// until manganese_clipboard_end().
EMSCRIPTEN_KEEPALIVE void manganese_clipboard_begin() {
  manganese::EmptyStore();
}

// `type` is text/plain, text/html or image/png. The string and bytes are the
// caller's to free.
EMSCRIPTEN_KEEPALIVE void manganese_clipboard_set(const char* type,
                                                  const uint8_t* bytes,
                                                  int size) {
  // SAFETY: the host passes a buffer it allocated with this length.
  const base::span<const uint8_t> data =
      UNSAFE_BUFFERS(base::span(bytes, static_cast<size_t>(size)));
  const std::string_view format(type);
  if (format == "image/png") {
    TheStore().png.assign(data.begin(), data.end());
  } else if (format == "text/plain") {
    TheStore().text = blink::String::FromUtf8(data);
  } else if (format == "text/html") {
    TheStore().html = blink::String::FromUtf8(data);
  }
}

// A pasted file of any other type.
EMSCRIPTEN_KEEPALIVE void manganese_clipboard_file(const char* name,
                                                   const char* type,
                                                   double last_modified_ms,
                                                   const uint8_t* bytes,
                                                   int size) {
  if (!TheStore().files) {
    TheStore().files.emplace();
  }
  TheStore().files->AddItem(
      manganese::MakeHostFile(name, type, last_modified_ms, bytes, size));
}

// Runs what the paste started, then takes the contents away again.
EMSCRIPTEN_KEEPALIVE void manganese_clipboard_end() {
  base::RunLoop().RunUntilIdle();
  manganese::EmptyStore();
}

// The user's answer to manganese_js_clipboard_ask(). To grant, call this inside
// a delivery: the read happens before it returns.
EMSCRIPTEN_KEEPALIVE void manganese_clipboard_answer(int id, int granted) {
  auto node = manganese::Requests().extract(id);
  if (node.empty()) {
    return;
  }
  std::move(node.mapped()).Run(manganese::Status(granted));
  base::RunLoop().RunUntilIdle();
}

// Runs one of Blink's editing commands as the user's own, in the frame that has
// the focus: Copy, Cut, Paste, PasteAndMatchStyle, Undo, Redo or SelectAll.
EMSCRIPTEN_KEEPALIVE void manganese_edit(const char* command) {
  blink::LocalFrame* frame = manganese::FocusedFrame();
  if (!frame) {
    return;
  }
  blink::LocalFrame::NotifyUserActivation(
      frame, blink::mojom::UserActivationNotificationType::kInteraction);
  frame->GetEditor()
      .CreateCommand(blink::String::FromUtf8(command))
      .Execute();
}

}  // extern "C"
