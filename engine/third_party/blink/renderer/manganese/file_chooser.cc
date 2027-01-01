// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/file_chooser.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <stdint.h>

#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/compiler_specific.h"
#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/time/time.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/mojom/choosers/file_chooser.mojom-blink.h"
#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"

// The host function is optional. It answers with manganese_file_chosen() for
// each file and then manganese_files_done(). Returns whether it was asked.
EM_JS_DEPS(manganese_files, "$UTF8ToString");
EM_JS(int,
      manganese_js_choose_files,
      (int id, const char* accept, int multiple),
      {
        const host = Module["host"];
        if (!host || !host["chooseFiles"]) {
          return 0;
        }
        host["chooseFiles"](id, UTF8ToString(accept), !!multiple);
        return 1;
      });

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;

scoped_refptr<base::SingleThreadTaskRunner>& ChooserTaskRunner() {
  static base::NoDestructor<scoped_refptr<base::SingleThreadTaskRunner>> runner;
  return *runner;
}

struct PendingChoice {
  base::OnceCallback<void(std::vector<ChosenFile>)> callback;
  std::vector<ChosenFile> files;
};

std::map<int, PendingChoice>& Choices() {
  static base::NoDestructor<std::map<int, PendingChoice>> choices;
  return *choices;
}

// A null result is a cancellation.
void Answer(mojom::FileChooser::OpenFileChooserCallback callback,
            std::vector<ChosenFile> chosen) {
  blink::Vector<mojom::FileChooserFileInfoPtr> files;
  for (ChosenFile& file : chosen) {
    const int64_t size = file.bytes.size();
    const GURL url =
        AddChosenFile(file.name, file.type, std::move(file.bytes));
    files.push_back(mojom::FileChooserFileInfo::NewFileSystem(
        mojom::FileSystemFileInfo::New(
            blink::KURL(url),
            base::Time::FromMillisecondsSinceUnixEpoch(file.last_modified_ms),
            size)));
  }
  mojom::FileChooserResultPtr result;
  if (!files.empty()) {
    result = mojom::FileChooserResult::New(std::move(files), base::FilePath());
  }
  std::move(callback).Run(std::move(result));
}

class FileChooser final : public mojom::FileChooser {
 public:
  void OpenFileChooser(mojom::FileChooserParamsPtr params,
                       OpenFileChooserCallback callback) override {
    using Mode = mojom::FileChooserParams::Mode;
    // Directories and saving are not offered.
    if (params->mode != Mode::kOpen && params->mode != Mode::kOpenMultiple) {
      std::move(callback).Run(nullptr);
      return;
    }
    std::string accept;
    for (const blink::String& type : params->accept_types) {
      if (!accept.empty()) {
        accept += ",";
      }
      accept += type.Utf8();
    }
    ChooseHostFiles(accept, params->mode == Mode::kOpenMultiple,
                    base::BindOnce(&Answer, std::move(callback)));
  }

  void EnumerateChosenDirectory(
      const base::FilePath& directory_path,
      EnumerateChosenDirectoryCallback callback) override {
    std::move(callback).Run(nullptr);
  }
};

void BindFileChooser(mojo::ScopedMessagePipeHandle pipe) {
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<FileChooser>(),
      mojo::PendingReceiver<mojom::FileChooser>(std::move(pipe)),
      ChooserTaskRunner());
}

}  // namespace

void ChooseHostFiles(
    const std::string& accept,
    bool multiple,
    base::OnceCallback<void(std::vector<ChosenFile>)> callback) {
  static int next_id = 0;
  const int id = ++next_id;
  Choices()[id].callback = std::move(callback);
  if (!manganese_js_choose_files(id, accept.c_str(), multiple)) {
    auto node = Choices().extract(id);
    std::move(node.mapped().callback).Run({});
  }
}

void InitializeFileChooser(
    scoped_refptr<base::SingleThreadTaskRunner> main_task_runner) {
  ChooserTaskRunner() = std::move(main_task_runner);
  blink::GetEmptyBrowserInterfaceBroker().SetBinderForTesting(
      mojom::FileChooser::Name_, base::BindRepeating(&BindFileChooser));
}

}  // namespace manganese

extern "C" {

// One of the files chosen for request `id`. The strings and bytes are the
// caller's to free.
EMSCRIPTEN_KEEPALIVE void manganese_file_chosen(int id,
                                                const char* name,
                                                const char* type,
                                                double last_modified_ms,
                                                const uint8_t* bytes,
                                                int size) {
  auto it = manganese::Choices().find(id);
  if (it == manganese::Choices().end()) {
    return;
  }
  // SAFETY: the host passes a buffer it allocated with this length.
  std::vector<uint8_t> data(bytes, UNSAFE_BUFFERS(bytes + size));
  it->second.files.push_back(
      {name, type, last_modified_ms, std::move(data)});
}

// Ends request `id`. Without any files, it was cancelled.
EMSCRIPTEN_KEEPALIVE void manganese_files_done(int id) {
  auto node = manganese::Choices().extract(id);
  if (node.empty()) {
    return;
  }
  std::move(node.mapped().callback).Run(std::move(node.mapped().files));
}

}  // extern "C"
