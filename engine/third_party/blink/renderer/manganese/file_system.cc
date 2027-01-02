// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// FileSystemAccessManager and what it hands out, as a browser process would
// serve them to Blink. The directory tree of an origin private file system is
// the host's: each operation on it is a message, which a reply answers. Files
// of the pickers are kept here.

#include "third_party/blink/renderer/manganese/file_system.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <stdint.h>
#include <stdlib.h>

#include <algorithm>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "mojo/public/cpp/base/big_buffer.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "third_party/blink/public/mojom/file_system_access/file_system_access_access_handle_host.mojom-blink.h"
#include "third_party/blink/public/mojom/file_system_access/file_system_access_file_delegate_host.mojom-blink.h"
#include <set>
#include "base/compiler_specific.h"
#include "base/files/file.h"
#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/memory/free_deleter.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/ref_counted.h"
#include "base/no_destructor.h"
#include "base/time/time.h"
#include "base/unguessable_token.h"
#include "base/values.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "mojo/public/cpp/system/data_pipe_drainer.h"
#include "net/base/mime_util.h"
#include "third_party/blink/public/mojom/file_system_access/file_system_access_cloud_identifier.mojom-blink.h"
#include "third_party/blink/public/mojom/file_system_access/file_system_access_directory_handle.mojom-blink.h"
#include "third_party/blink/public/mojom/file_system_access/file_system_access_error.mojom-blink.h"
#include "third_party/blink/public/mojom/file_system_access/file_system_access_file_handle.mojom-blink.h"
#include "third_party/blink/public/mojom/file_system_access/file_system_access_file_writer.mojom-blink.h"
#include "third_party/blink/public/mojom/file_system_access/file_system_access_manager.mojom-blink.h"
#include "third_party/blink/public/mojom/file_system_access/file_system_access_transfer_token.mojom-blink.h"
#include "third_party/blink/public/mojom/quota/quota_manager_host.mojom-blink.h"
#include "third_party/blink/public/mojom/quota/quota_types.mojom-blink.h"
#include "third_party/blink/public/platform/web_runtime_features.h"
#include "third_party/blink/renderer/core/execution_context/execution_context.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/manganese/downloads.h"
#include "third_party/blink/renderer/manganese/file_chooser.h"
#include "third_party/blink/renderer/platform/blob/blob_data.h"
#include "third_party/blink/renderer/platform/storage/blink_storage_key.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"

// The host function is optional: without it, every request fails. It answers
// with manganese_fs_reply(), later.
EM_JS_DEPS(manganese_fs, "$UTF8ToString");
EM_JS(int,
      manganese_js_fs,
      (int id, const char* request, const uint8_t* data, int size),
      {
        const host = Module["host"];
        if (!host || !host["fileSystem"]) {
          return 0;
        }
        host["fileSystem"](id, UTF8ToString(request),
                           HEAPU8.slice(data >>> 0, (data >>> 0) + size));
        return 1;
      });

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;

// A file that a page writes is held in memory until it closes it.
constexpr uint64_t kMaxFileSize = 1u << 29;

// The host's answers (shell/file-system.js).
enum class Status {
  kOk,
  kNotFound,
  kTypeMismatch,
  kNotEmpty,
  kQuota,
  kFailed,
  kLocked,
  kBadName,
};

struct Reply {
  Status status = Status::kFailed;
  double number = 0;  // A time or a size.
  double quota = 0;
  std::vector<uint8_t> data;
};
using ReplyCallback = base::OnceCallback<void(Reply)>;

scoped_refptr<base::SingleThreadTaskRunner>& Runner() {
  static base::NoDestructor<scoped_refptr<base::SingleThreadTaskRunner>> runner;
  return *runner;
}

std::map<int, ReplyCallback>& Requests() {
  static base::NoDestructor<std::map<int, ReplyCallback>> requests;
  return *requests;
}

// Whose files: an origin, and for one within another's page, which page.
struct Scope {
  std::string origin;
  std::string partition;
  bool operator==(const Scope&) const = default;
};

std::optional<Scope> ScopeOf(blink::ExecutionContext* context) {
  auto* window = blink::DynamicTo<blink::LocalDOMWindow>(context);
  if (!window || window->GetSecurityOrigin()->IsOpaque()) {
    return std::nullopt;
  }
  Scope scope;
  scope.origin = window->GetSecurityOrigin()->ToString().Utf8();
  const blink::BlinkStorageKey& key = window->GetStorageKey();
  if (key.IsThirdPartyContext()) {
    scope.partition = key.ToDebugString().Utf8();
  }
  return scope;
}

void Call(const Scope& scope,
          const char* op,
          const std::vector<std::string>& path,
          base::DictValue request,
          base::span<const uint8_t> data,
          ReplyCallback callback) {
  static int next_id = 0;
  const int id = ++next_id;
  request.Set("op", op);
  request.Set("origin", scope.origin);
  request.Set("partition", scope.partition);
  base::ListValue list;
  for (const std::string& name : path) {
    list.Append(name);
  }
  request.Set("path", std::move(list));
  Requests()[id] = std::move(callback);
  const std::optional<std::string> json = base::WriteJson(request);
  if (!json || !manganese_js_fs(id, json->c_str(), data.data(),
                                static_cast<int>(data.size()))) {
    auto node = Requests().extract(id);
    Runner()->PostTask(FROM_HERE,
                       base::BindOnce(std::move(node.mapped()), Reply()));
  }
}

mojom::FileSystemAccessErrorPtr Error(Status status) {
  using Code = mojom::FileSystemAccessStatus;
  Code code = Code::kFileError;
  base::File::Error file = base::File::FILE_ERROR_FAILED;
  const char* message = "The file system did not do it.";
  switch (status) {
    case Status::kOk:
      code = Code::kOk;
      file = base::File::FILE_OK;
      message = "";
      break;
    case Status::kNotFound:
      file = base::File::FILE_ERROR_NOT_FOUND;
      message = "A requested file or directory could not be found.";
      break;
    case Status::kTypeMismatch:
      file = base::File::FILE_ERROR_NOT_A_FILE;
      message = "The path supplied exists, but was not of the requested type.";
      break;
    case Status::kNotEmpty:
      file = base::File::FILE_ERROR_NOT_EMPTY;
      message = "The object can not be modified in this way.";
      break;
    case Status::kQuota:
      file = base::File::FILE_ERROR_NO_SPACE;
      message = "There is no room for it.";
      break;
    case Status::kLocked:
      code = Code::kNoModificationAllowedError;
      break;
    case Status::kBadName:
      code = Code::kInvalidArgument;
      message = "Name is not allowed.";
      break;
    case Status::kFailed:
      break;
  }
  return mojom::FileSystemAccessError::New(code, file,
                                           blink::String::FromUtf8(message));
}
mojom::FileSystemAccessErrorPtr Ok() {
  return Error(Status::kOk);
}

bool IsValidName(const std::string& name) {
  return !name.empty() && name != "." && name != ".." &&
         name.find_first_of(std::string_view("/\\\0", 3)) == std::string::npos;
}

// A file of a picker's, which has no place in any directory.
struct MemoryFile : base::RefCounted<MemoryFile> {
  std::string name;
  std::vector<uint8_t> bytes;
  double modified_ms = 0;
  int download = 0;  // Tells the host the versions of one file.

 private:
  friend class base::RefCounted<MemoryFile>;
  ~MemoryFile() = default;
};

// What a handle stands for.
struct Node {
  Scope scope;
  std::vector<std::string> path;  // Empty for the root.
  scoped_refptr<MemoryFile> memory;
  bool directory = false;

  std::string name() const {
    return memory ? memory->name : path.empty() ? std::string() : path.back();
  }
  bool operator==(const Node& other) const {
    return scope == other.scope && memory == other.memory &&
           path == other.path && directory == other.directory;
  }
};

mojo::PendingRemote<mojom::FileSystemAccessFileHandle> MakeFile(Node node);
mojo::PendingRemote<mojom::FileSystemAccessDirectoryHandle> MakeDirectory(
    Node node);

// A handle as one document gives it to another, or to itself for a method.
std::map<base::UnguessableToken, Node>& Tokens() {
  static base::NoDestructor<std::map<base::UnguessableToken, Node>> tokens;
  return *tokens;
}

class Token final : public mojom::FileSystemAccessTransferToken {
 public:
  explicit Token(Node node) : id_(base::UnguessableToken::Create()) {
    Tokens().emplace(id_, std::move(node));
  }
  ~Token() override { Tokens().erase(id_); }

  static void Make(
      Node node,
      mojo::PendingReceiver<mojom::FileSystemAccessTransferToken> receiver) {
    mojo::MakeSelfOwnedReceiver(std::make_unique<Token>(std::move(node)),
                                std::move(receiver), Runner());
  }

  void GetInternalID(GetInternalIDCallback callback) override {
    std::move(callback).Run(id_);
  }
  void Clone(mojo::PendingReceiver<mojom::FileSystemAccessTransferToken>
                 receiver) override {
    Make(Tokens().at(id_), std::move(receiver));
  }

 private:
  const base::UnguessableToken id_;
};

// Hands `callback` what `token` stands for, if it is of `scope`'s: another
// origin's is as good as none.
void Resolve(
    const Scope& scope,
    mojo::PendingRemote<mojom::FileSystemAccessTransferToken> token,
    base::OnceCallback<void(std::optional<Node>)> callback) {
  auto remote = std::make_unique<
      mojo::Remote<mojom::FileSystemAccessTransferToken>>(std::move(token),
                                                          Runner());
  auto* proxy = remote->get();
  proxy->GetInternalID(base::BindOnce(
      [](Scope scope,
         std::unique_ptr<mojo::Remote<mojom::FileSystemAccessTransferToken>>,
         base::OnceCallback<void(std::optional<Node>)> callback,
         const base::UnguessableToken& id) {
        auto it = Tokens().find(id);
        if (it == Tokens().end() || it->second.scope != scope) {
          std::move(callback).Run(std::nullopt);
          return;
        }
        std::move(callback).Run(it->second);
      },
      scope, std::move(remote), std::move(callback)));
}

// Takes what a page writes, and puts it in place when the page closes it.
class Writer final : public mojom::FileSystemAccessFileWriter,
                     public mojo::DataPipeDrainer::Client {
 public:
  Writer(Node node, std::vector<uint8_t> bytes)
      : node_(std::move(node)), bytes_(std::move(bytes)) {}

  void Write(uint64_t offset,
             mojo::ScopedDataPipeConsumerHandle stream,
             WriteCallback callback) override {
    offset_ = offset;
    write_ = std::move(callback);
    chunk_.clear();
    too_large_ = false;
    drainer_ =
        std::make_unique<mojo::DataPipeDrainer>(this, std::move(stream));
  }

  void OnDataAvailable(base::span<const uint8_t> data) override {
    too_large_ |= chunk_.size() + data.size() > kMaxFileSize;
    if (!too_large_) {
      chunk_.insert(chunk_.end(), data.begin(), data.end());
    }
  }

  void OnDataComplete() override {
    const uint64_t written = chunk_.size();
    if (too_large_ || offset_ > kMaxFileSize ||
        offset_ + written > kMaxFileSize) {
      std::move(write_).Run(Error(Status::kQuota), 0);
      return;
    }
    if (offset_ + written > bytes_.size()) {
      bytes_.resize(offset_ + written);
    }
    std::ranges::copy(chunk_, bytes_.begin() + offset_);
    chunk_ = std::vector<uint8_t>();
    std::move(write_).Run(Ok(), written);
  }

  void Truncate(uint64_t length, TruncateCallback callback) override {
    if (length > kMaxFileSize) {
      std::move(callback).Run(Error(Status::kQuota));
      return;
    }
    bytes_.resize(length);
    std::move(callback).Run(Ok());
  }

  void Close(CloseCallback callback) override {
    if (node_.memory) {
      node_.memory->bytes = std::move(bytes_);
      node_.memory->modified_ms =
          base::Time::Now().InMillisecondsFSinceUnixEpoch();
      std::string type;
      net::GetMimeTypeFromFile(
          base::FilePath::FromUTF8Unsafe(node_.memory->name), &type);
      SaveFile(node_.memory->name, type, node_.memory->bytes,
               node_.memory->download);
      std::move(callback).Run(Ok());
      return;
    }
    Call(node_.scope, "write", node_.path, base::DictValue(), bytes_,
         base::BindOnce(
             [](CloseCallback callback, Reply reply) {
               std::move(callback).Run(Error(reply.status));
             },
             std::move(callback)));
  }

  void Abort(AbortCallback callback) override {
    bytes_.clear();
    std::move(callback).Run(Ok());
  }

 private:
  const Node node_;
  std::vector<uint8_t> bytes_;
  std::vector<uint8_t> chunk_;
  uint64_t offset_ = 0;
  bool too_large_ = false;
  WriteCallback write_;
  std::unique_ptr<mojo::DataPipeDrainer> drainer_;
};

// A file that workers have open for direct access, with all that it holds. The
// host gets that when it is closed, and now and then before.
class OpenFile final : public base::RefCounted<OpenFile> {
 public:
  using Mode = mojom::FileSystemAccessAccessHandleLockMode;

  // Null while it is open in a way that does not go with `mode`. `bytes` are for
  // when nobody has it yet.
  static scoped_refptr<OpenFile> Get(const Node& node,
                                     Mode mode,
                                     std::vector<uint8_t> bytes) {
    if (OpenFile* open = Find(node)) {
      return mode == open->mode_ && mode != Mode::kReadwrite
                 ? scoped_refptr<OpenFile>(open)
                 : nullptr;
    }
    return base::WrapRefCounted(new OpenFile(node, mode, std::move(bytes)));
  }
  static OpenFile* Find(const Node& node) {
    for (OpenFile* open : All()) {
      if (open->node_ == node) {
        return open;
      }
    }
    return nullptr;
  }

  // For each handle. Another can have the file once the last has left, even if
  // the host is still to hear of something.
  void Enter() { ++handles_; }
  void Leave() {
    if (--handles_ == 0) {
      All().erase(this);
    }
  }

  const std::vector<uint8_t>& bytes() const { return bytes_; }
  std::vector<uint8_t>& Change() {
    if (!changed_) {
      changed_ = true;
      Runner()->PostDelayedTask(
          FROM_HERE,
          base::BindOnce(&OpenFile::Save, base::WrapRefCounted(this),
                         base::DoNothing()),
          base::Seconds(1));
    }
    return bytes_;
  }
  void Save(base::OnceClosure done) {
    if (!changed_) {
      std::move(done).Run();
      return;
    }
    changed_ = false;
    // It stays open until that is done.
    Call(node_.scope, "write", node_.path, base::DictValue(), bytes_,
         base::BindOnce([](scoped_refptr<OpenFile>, base::OnceClosure done,
                           Reply) { std::move(done).Run(); },
                        base::WrapRefCounted(this), std::move(done)));
  }

 private:
  friend class base::RefCounted<OpenFile>;
  OpenFile(const Node& node, Mode mode, std::vector<uint8_t> bytes)
      : node_(node), mode_(mode), bytes_(std::move(bytes)) {
    All().insert(this);
  }
  ~OpenFile() { All().erase(this); }

  static std::set<OpenFile*>& All() {
    static base::NoDestructor<std::set<OpenFile*>> all;
    return *all;
  }

  const Node node_;
  const Mode mode_;
  std::vector<uint8_t> bytes_;
  bool changed_ = false;
  int handles_ = 0;
};

// One FileSystemSyncAccessHandle. Its worker waits for each answer.
class AccessHandle final : public mojom::FileSystemAccessFileDelegateHost,
                           public mojom::FileSystemAccessAccessHandleHost,
                           public mojo::DataPipeDrainer::Client {
 public:
  static void Open(scoped_refptr<OpenFile> file,
                   mojo::PendingReceiver<mojom::FileSystemAccessFileDelegateHost>
                       access,
                   mojo::PendingReceiver<mojom::FileSystemAccessAccessHandleHost>
                       hold) {
    auto* handle = new AccessHandle(std::move(file));
    handle->access_.Bind(std::move(access), Runner());
    handle->hold_.Bind(std::move(hold), Runner());
    // The worker has closed it, or is gone.
    handle->hold_.set_disconnect_handler(base::BindOnce(
        &AccessHandle::End, base::Unretained(handle), base::DoNothing()));
  }

  // mojom::FileSystemAccessFileDelegateHost:
  void Read(int64_t offset, int32_t length, ReadCallback callback) override {
    const base::span<const uint8_t> bytes(file_->bytes());
    const size_t from =
        std::min(static_cast<size_t>(std::max<int64_t>(offset, 0)),
                 bytes.size());
    const size_t count = std::min(
        static_cast<size_t>(std::max(length, 0)), bytes.size() - from);
    std::move(callback).Run(mojo_base::BigBuffer(bytes.subspan(from, count)),
                            base::File::FILE_OK, static_cast<int32_t>(count));
  }
  void Write(int64_t offset,
             mojo::ScopedDataPipeConsumerHandle data,
             WriteCallback callback) override {
    offset_ = offset;
    write_ = std::move(callback);
    chunk_.clear();
    drainer_ = std::make_unique<mojo::DataPipeDrainer>(this, std::move(data));
  }
  void GetLength(GetLengthCallback callback) override {
    std::move(callback).Run(base::File::FILE_OK,
                            static_cast<int64_t>(file_->bytes().size()));
  }
  void SetLength(int64_t length, SetLengthCallback callback) override {
    if (length < 0 || static_cast<uint64_t>(length) > kMaxFileSize) {
      std::move(callback).Run(base::File::FILE_ERROR_NO_SPACE);
      return;
    }
    file_->Change().resize(static_cast<size_t>(length));
    std::move(callback).Run(base::File::FILE_OK);
  }

  // mojom::FileSystemAccessAccessHandleHost:
  void Close(CloseCallback callback) override { End(std::move(callback)); }

  // mojo::DataPipeDrainer::Client:
  void OnDataAvailable(base::span<const uint8_t> data) override {
    chunk_.insert(chunk_.end(), data.begin(), data.end());
  }
  void OnDataComplete() override {
    const size_t count = chunk_.size();
    if (offset_ < 0 || static_cast<uint64_t>(offset_) + count > kMaxFileSize) {
      std::move(write_).Run(base::File::FILE_ERROR_NO_SPACE, 0);
      return;
    }
    const size_t from = static_cast<size_t>(offset_);
    std::vector<uint8_t>& bytes = file_->Change();
    if (from + count > bytes.size()) {
      bytes.resize(from + count);
    }
    std::ranges::copy(chunk_, bytes.begin() + from);
    std::move(write_).Run(base::File::FILE_OK, static_cast<int32_t>(count));
  }

 private:
  explicit AccessHandle(scoped_refptr<OpenFile> file)
      : file_(std::move(file)) {
    file_->Enter();
  }

  void End(base::OnceClosure done) {
    access_.reset();
    hold_.set_disconnect_handler(base::DoNothing());
    OpenFile* file = file_.get();
    file->Save(base::BindOnce(
        [](AccessHandle* handle, base::OnceClosure done) {
          // First, so that the next to ask finds it free.
          handle->file_->Leave();
          std::move(done).Run();
          Runner()->DeleteSoon(FROM_HERE, handle);
        },
        base::Unretained(this), std::move(done)));
  }

  scoped_refptr<OpenFile> file_;
  mojo::Receiver<mojom::FileSystemAccessFileDelegateHost> access_{this};
  mojo::Receiver<mojom::FileSystemAccessAccessHandleHost> hold_{this};
  int64_t offset_ = 0;
  std::vector<uint8_t> chunk_;
  WriteCallback write_;
  std::unique_ptr<mojo::DataPipeDrainer> drainer_;
};

using ErrorCallback =
    base::OnceCallback<void(mojom::FileSystemAccessErrorPtr)>;

void Answer(ErrorCallback callback, Reply reply) {
  std::move(callback).Run(Error(reply.status));
}

void Remove(const Node& node, bool recursive, ErrorCallback callback) {
  if (node.memory) {
    std::move(callback).Run(Error(Status::kFailed));
    return;
  }
  base::DictValue request;
  request.Set("recursive", recursive);
  Call(node.scope, "remove", node.path, std::move(request), {},
       base::BindOnce(&Answer, std::move(callback)));
}

// Moves `node` to `name` in `parent`. `done` gets the place it went to.
void MoveTo(const Node& node,
            std::vector<std::string> parent,
            const std::string& name,
            base::OnceCallback<void(Status, std::vector<std::string>)> done) {
  if (!IsValidName(name) || node.memory || node.path.empty()) {
    std::move(done).Run(Status::kBadName, {});
    return;
  }
  parent.push_back(name);
  base::DictValue request;
  base::ListValue to;
  for (const std::string& part : parent) {
    to.Append(part);
  }
  request.Set("to", std::move(to));
  Call(node.scope, "move", node.path, std::move(request), {},
       base::BindOnce(
           [](base::OnceCallback<void(Status, std::vector<std::string>)> done,
              std::vector<std::string> path, Reply reply) {
             std::move(done).Run(reply.status, std::move(path));
           },
           std::move(done), std::move(parent)));
}

class FileHandle final : public mojom::FileSystemAccessFileHandle {
 public:
  explicit FileHandle(Node node) : node_(std::move(node)) {}

  void GetPermissionStatus(mojom::FileSystemAccessPermissionMode mode,
                           GetPermissionStatusCallback callback) override {
    std::move(callback).Run(mojom::PermissionStatus::GRANTED);
  }
  void RequestPermission(mojom::FileSystemAccessPermissionMode mode,
                         RequestPermissionCallback callback) override {
    std::move(callback).Run(Ok(), mojom::PermissionStatus::GRANTED);
  }

  void AsBlob(AsBlobCallback callback) override {
    if (node_.memory) {
      Blob(std::move(callback), node_.name(), node_.memory->modified_ms,
           node_.memory->bytes);
      return;
    }
    Call(node_.scope, "read", node_.path, base::DictValue(), {},
         base::BindOnce(
             [](AsBlobCallback callback, std::string name, Reply reply) {
               if (reply.status != Status::kOk) {
                 std::move(callback).Run(Error(reply.status),
                                         base::File::Info(), nullptr);
                 return;
               }
               Blob(std::move(callback), name, reply.number,
                    std::move(reply.data));
             },
             std::move(callback), node_.name()));
  }

  void CreateFileWriter(bool keep_existing_data,
                        bool auto_close,
                        mojom::FileSystemAccessWritableFileStreamLockMode mode,
                        CreateFileWriterCallback callback) override {
    if (node_.memory) {
      MakeWriter(std::move(callback), node_,
                 keep_existing_data ? node_.memory->bytes
                                    : std::vector<uint8_t>());
      return;
    }
    if (OpenFile::Find(node_)) {
      std::move(callback).Run(Error(Status::kLocked), {});
      return;
    }
    // The file must be there, even when what it holds is not wanted.
    Call(node_.scope, keep_existing_data ? "read" : "file", node_.path,
         base::DictValue(), {},
         base::BindOnce(
             [](CreateFileWriterCallback callback, Node node, Reply reply) {
               if (reply.status != Status::kOk) {
                 std::move(callback).Run(Error(reply.status), {});
                 return;
               }
               MakeWriter(std::move(callback), std::move(node),
                          std::move(reply.data));
             },
             std::move(callback), node_));
  }

  void Rename(const blink::String& name, RenameCallback callback) override {
    std::vector<std::string> parent = node_.path;
    if (!parent.empty()) {
      parent.pop_back();
    }
    Moved(std::move(parent), name.Utf8(), std::move(callback));
  }

  void Move(mojo::PendingRemote<mojom::FileSystemAccessTransferToken> directory,
            const blink::String& name,
            MoveCallback callback) override {
    Resolve(node_.scope, std::move(directory),
            base::BindOnce(&FileHandle::MoveInto, weak_.GetWeakPtr(),
                           name.Utf8(), std::move(callback)));
  }

  void Remove(RemoveCallback callback) override {
    manganese::Remove(node_, false, std::move(callback));
  }

  // For workers.
  void OpenAccessHandle(mojom::FileSystemAccessAccessHandleLockMode mode,
                        OpenAccessHandleCallback callback) override {
    if (node_.memory) {
      std::move(callback).Run(Error(Status::kFailed), nullptr, {});
      return;
    }
    Call(node_.scope, "read", node_.path, base::DictValue(), {},
         base::BindOnce(
             [](Node node, mojom::FileSystemAccessAccessHandleLockMode mode,
                OpenAccessHandleCallback callback, Reply reply) {
               if (reply.status != Status::kOk) {
                 std::move(callback).Run(Error(reply.status), nullptr, {});
                 return;
               }
               scoped_refptr<OpenFile> file =
                   OpenFile::Get(node, mode, std::move(reply.data));
               if (!file) {
                 std::move(callback).Run(Error(Status::kLocked), nullptr, {});
                 return;
               }
               mojo::PendingRemote<mojom::FileSystemAccessFileDelegateHost>
                   access;
               mojo::PendingRemote<mojom::FileSystemAccessAccessHandleHost>
                   hold;
               AccessHandle::Open(std::move(file),
                                  access.InitWithNewPipeAndPassReceiver(),
                                  hold.InitWithNewPipeAndPassReceiver());
               std::move(callback).Run(
                   Ok(),
                   mojom::FileSystemAccessAccessHandleFile::
                       NewIncognitoFileDelegate(std::move(access)),
                   std::move(hold));
             },
             node_, mode, std::move(callback)));
  }

  void IsSameEntry(
      mojo::PendingRemote<mojom::FileSystemAccessTransferToken> other,
      IsSameEntryCallback callback) override {
    Resolve(node_.scope, std::move(other),
            base::BindOnce(
                [](Node node, IsSameEntryCallback callback,
                   std::optional<Node> other) {
                  std::move(callback).Run(Ok(), other && *other == node);
                },
                node_, std::move(callback)));
  }

  void Transfer(mojo::PendingReceiver<mojom::FileSystemAccessTransferToken>
                    token) override {
    Token::Make(node_, std::move(token));
  }

  void GetUniqueId(GetUniqueIdCallback callback) override {
    std::move(callback).Run(Error(Status::kFailed), blink::g_empty_string);
  }
  void GetCloudIdentifiers(GetCloudIdentifiersCallback callback) override {
    std::move(callback).Run(Error(Status::kFailed), {});
  }

 private:
  static void Blob(AsBlobCallback callback,
                   const std::string& name,
                   double modified_ms,
                   std::vector<uint8_t> bytes) {
    std::string type;
    net::GetMimeTypeFromFile(base::FilePath::FromUTF8Unsafe(name), &type);
    base::File::Info info;
    info.size = bytes.size();
    info.last_modified =
        base::Time::FromMillisecondsSinceUnixEpoch(modified_ms);
    std::move(callback).Run(Ok(), info, CreateBlob(type, std::move(bytes)));
  }

  static void MakeWriter(CreateFileWriterCallback callback,
                         Node node,
                         std::vector<uint8_t> bytes) {
    mojo::PendingRemote<mojom::FileSystemAccessFileWriter> writer;
    mojo::MakeSelfOwnedReceiver(
        std::make_unique<Writer>(std::move(node), std::move(bytes)),
        writer.InitWithNewPipeAndPassReceiver(), Runner());
    std::move(callback).Run(Ok(), std::move(writer));
  }

  void MoveInto(const std::string& name,
                MoveCallback callback,
                std::optional<Node> directory) {
    if (!directory || !directory->directory || directory->memory) {
      std::move(callback).Run(Error(Status::kFailed));
      return;
    }
    Moved(directory->path, name, std::move(callback));
  }

  void Moved(std::vector<std::string> parent,
             const std::string& name,
             ErrorCallback callback) {
    MoveTo(node_, std::move(parent), name,
           base::BindOnce(&FileHandle::DidMove, weak_.GetWeakPtr(),
                          std::move(callback)));
  }

  void DidMove(ErrorCallback callback,
               Status status,
               std::vector<std::string> path) {
    if (status == Status::kOk) {
      node_.path = std::move(path);
    }
    std::move(callback).Run(Error(status));
  }

  Node node_;
  base::WeakPtrFactory<FileHandle> weak_{this};
};

class DirectoryHandle final : public mojom::FileSystemAccessDirectoryHandle {
 public:
  explicit DirectoryHandle(Node node) : node_(std::move(node)) {}

  void GetPermissionStatus(mojom::FileSystemAccessPermissionMode mode,
                           GetPermissionStatusCallback callback) override {
    std::move(callback).Run(mojom::PermissionStatus::GRANTED);
  }
  void RequestPermission(mojom::FileSystemAccessPermissionMode mode,
                         RequestPermissionCallback callback) override {
    std::move(callback).Run(Ok(), mojom::PermissionStatus::GRANTED);
  }

  void GetFile(const blink::String& name,
               bool create,
               GetFileCallback callback) override {
    Child(name.Utf8(), /*directory=*/false, create,
          base::BindOnce(
              [](GetFileCallback callback, std::optional<Node> child,
                 Status status) {
                std::move(callback).Run(
                    Error(status),
                    child ? MakeFile(*child)
                          : mojo::PendingRemote<
                                mojom::FileSystemAccessFileHandle>());
              },
              std::move(callback)));
  }

  void GetDirectory(const blink::String& name,
                    bool create,
                    GetDirectoryCallback callback) override {
    Child(name.Utf8(), /*directory=*/true, create,
          base::BindOnce(
              [](GetDirectoryCallback callback, std::optional<Node> child,
                 Status status) {
                std::move(callback).Run(
                    Error(status),
                    child ? MakeDirectory(*child)
                          : mojo::PendingRemote<
                                mojom::FileSystemAccessDirectoryHandle>());
              },
              std::move(callback)));
  }

  void GetEntries(mojo::PendingRemote<
                  mojom::FileSystemAccessDirectoryEntriesListener> listener)
      override {
    Call(node_.scope, "list", node_.path, base::DictValue(), {},
         base::BindOnce(&DirectoryHandle::DidList, node_,
                        std::move(listener)));
  }

  void Rename(const blink::String& name, RenameCallback callback) override {
    std::vector<std::string> parent = node_.path;
    if (!parent.empty()) {
      parent.pop_back();
    }
    Moved(std::move(parent), name.Utf8(), std::move(callback));
  }

  void Move(mojo::PendingRemote<mojom::FileSystemAccessTransferToken> directory,
            const blink::String& name,
            MoveCallback callback) override {
    manganese::Resolve(
        node_.scope, std::move(directory),
            base::BindOnce(&DirectoryHandle::MoveInto, weak_.GetWeakPtr(),
                           name.Utf8(), std::move(callback)));
  }

  void Remove(bool recurse, RemoveCallback callback) override {
    manganese::Remove(node_, recurse, std::move(callback));
  }

  void RemoveEntry(const blink::String& name,
                   bool recurse,
                   RemoveEntryCallback callback) override {
    const std::string utf8 = name.Utf8();
    if (!IsValidName(utf8)) {
      std::move(callback).Run(Error(Status::kBadName));
      return;
    }
    Node child = node_;
    child.path.push_back(utf8);
    manganese::Remove(child, recurse, std::move(callback));
  }

  void Resolve(mojo::PendingRemote<mojom::FileSystemAccessTransferToken> child,
               ResolveCallback callback) override {
    manganese::Resolve(
        node_.scope, std::move(child),
        base::BindOnce(
            [](Node node, ResolveCallback callback,
               std::optional<Node> child) {
              if (!child || child->memory ||
                  child->path.size() < node.path.size() ||
                  !std::equal(node.path.begin(), node.path.end(),
                              child->path.begin())) {
                std::move(callback).Run(Ok(), std::nullopt);
                return;
              }
              blink::Vector<blink::String> rest;
              for (size_t i = node.path.size(); i < child->path.size(); ++i) {
                rest.push_back(blink::String::FromUtf8(child->path[i]));
              }
              std::move(callback).Run(Ok(), std::move(rest));
            },
            node_, std::move(callback)));
  }

  void Transfer(mojo::PendingReceiver<mojom::FileSystemAccessTransferToken>
                    token) override {
    Token::Make(node_, std::move(token));
  }

  void GetUniqueId(GetUniqueIdCallback callback) override {
    std::move(callback).Run(Error(Status::kFailed), blink::g_empty_string);
  }
  void GetCloudIdentifiers(GetCloudIdentifiersCallback callback) override {
    std::move(callback).Run(Error(Status::kFailed), {});
  }

 private:
  void Child(const std::string& name,
             bool directory,
             bool create,
             base::OnceCallback<void(std::optional<Node>, Status)> callback) {
    if (!IsValidName(name)) {
      std::move(callback).Run(std::nullopt, Status::kBadName);
      return;
    }
    Node child = node_;
    child.path.push_back(name);
    child.directory = directory;
    base::DictValue request;
    request.Set("create", create);
    const std::vector<std::string> path = child.path;
    Call(node_.scope, directory ? "dir" : "file", path, std::move(request), {},
         base::BindOnce(
             [](base::OnceCallback<void(std::optional<Node>, Status)> callback,
                Node child, Reply reply) {
               std::move(callback).Run(reply.status == Status::kOk
                                           ? std::optional<Node>(child)
                                           : std::nullopt,
                                       reply.status);
             },
             std::move(callback), std::move(child)));
  }

  // The reply's data is a JSON list of [name, whether it is a directory].
  static void DidList(
      Node node,
      mojo::PendingRemote<mojom::FileSystemAccessDirectoryEntriesListener>
          pending,
      Reply reply) {
    mojo::Remote<mojom::FileSystemAccessDirectoryEntriesListener> listener(
        std::move(pending), Runner());
    blink::Vector<mojom::FileSystemAccessEntryPtr> entries;
    const std::optional<base::Value> list = base::JSONReader::Read(
        base::as_string_view(reply.data), base::JSON_PARSE_RFC);
    if (list && list->is_list()) {
      for (const base::Value& item : list->GetList()) {
        const base::ListValue* pair = item.GetIfList();
        if (!pair || pair->size() != 2 || !(*pair)[0].is_string()) {
          continue;
        }
        Node child = node;
        child.path.push_back((*pair)[0].GetString());
        child.directory = (*pair)[1].GetIfBool().value_or(false);
        const blink::String name = blink::String::FromUtf8(child.path.back());
        entries.push_back(mojom::FileSystemAccessEntry::New(
            child.directory ? mojom::FileSystemAccessHandle::NewDirectory(
                                  MakeDirectory(child))
                            : mojom::FileSystemAccessHandle::NewFile(
                                  MakeFile(child)),
            name));
      }
    }
    listener->DidReadDirectory(Error(reply.status), std::move(entries),
                               /*has_more_entries=*/false);
  }

  void MoveInto(const std::string& name,
                MoveCallback callback,
                std::optional<Node> directory) {
    if (!directory || !directory->directory || directory->memory) {
      std::move(callback).Run(Error(Status::kFailed));
      return;
    }
    Moved(directory->path, name, std::move(callback));
  }

  void Moved(std::vector<std::string> parent,
             const std::string& name,
             ErrorCallback callback) {
    MoveTo(node_, std::move(parent), name,
           base::BindOnce(&DirectoryHandle::DidMove, weak_.GetWeakPtr(),
                          std::move(callback)));
  }

  void DidMove(ErrorCallback callback,
               Status status,
               std::vector<std::string> path) {
    if (status == Status::kOk) {
      node_.path = std::move(path);
    }
    std::move(callback).Run(Error(status));
  }

  Node node_;
  base::WeakPtrFactory<DirectoryHandle> weak_{this};
};

mojo::PendingRemote<mojom::FileSystemAccessFileHandle> MakeFile(Node node) {
  mojo::PendingRemote<mojom::FileSystemAccessFileHandle> remote;
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<FileHandle>(std::move(node)),
      remote.InitWithNewPipeAndPassReceiver(), Runner());
  return remote;
}

mojo::PendingRemote<mojom::FileSystemAccessDirectoryHandle> MakeDirectory(
    Node node) {
  node.directory = true;
  mojo::PendingRemote<mojom::FileSystemAccessDirectoryHandle> remote;
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<DirectoryHandle>(std::move(node)),
      remote.InitWithNewPipeAndPassReceiver(), Runner());
  return remote;
}

mojom::FileSystemAccessEntryPtr MemoryEntry(const Scope& scope,
                                            const std::string& name,
                                            double modified_ms,
                                            std::vector<uint8_t> bytes) {
  static int next_download = 0;
  Node node;
  node.scope = scope;
  node.memory = base::MakeRefCounted<MemoryFile>();
  node.memory->name = name;
  node.memory->bytes = std::move(bytes);
  node.memory->modified_ms = modified_ms;
  node.memory->download = ++next_download;
  return mojom::FileSystemAccessEntry::New(
      mojom::FileSystemAccessHandle::NewFile(MakeFile(std::move(node))),
      blink::String::FromUtf8(name));
}

class Manager final : public mojom::FileSystemAccessManager {
 public:
  explicit Manager(Scope scope) : scope_(std::move(scope)) {}

  void GetSandboxedFileSystem(
      GetSandboxedFileSystemCallback callback) override {
    Call(scope_, "dir", {}, base::DictValue(), {},
         base::BindOnce(
             [](GetSandboxedFileSystemCallback callback, Scope scope,
                Reply reply) {
               Node root;
               root.scope = std::move(scope);
               std::move(callback).Run(
                   Error(reply.status),
                   reply.status == Status::kOk
                       ? MakeDirectory(std::move(root))
                       : mojo::PendingRemote<
                             mojom::FileSystemAccessDirectoryHandle>());
             },
             std::move(callback), scope_));
  }

  void GetSandboxedFileSystemForDevtools(
      const blink::Vector<blink::String>& path,
      GetSandboxedFileSystemForDevtoolsCallback callback) override {
    std::move(callback).Run(Error(Status::kFailed), {});
  }

  void ChooseEntries(mojom::FilePickerOptionsPtr options,
                     ChooseEntriesCallback callback) override {
    const auto& specific = options->type_specific_options;
    if (specific->is_save_file_picker_options()) {
      const auto& save = specific->get_save_file_picker_options();
      std::string name = save->suggested_name.Utf8();
      if (name.empty()) {
        name = "untitled";
        const auto& accepts = save->accepts_types_info->accepts;
        if (!accepts.empty() && !accepts[0]->extensions.empty()) {
          name += "." + accepts[0]->extensions[0].Utf8();
        }
      }
      blink::Vector<mojom::FileSystemAccessEntryPtr> entries;
      entries.push_back(MemoryEntry(
          scope_, name, base::Time::Now().InMillisecondsFSinceUnixEpoch(), {}));
      std::move(callback).Run(Ok(), std::move(entries));
      return;
    }
    if (!specific->is_open_file_picker_options()) {
      std::move(callback).Run(Error(Status::kFailed), {});
      return;
    }
    const auto& open = specific->get_open_file_picker_options();
    std::string accept;
    auto add = [&accept](const std::string& type) {
      accept += (accept.empty() ? "" : ",") + type;
    };
    // A chooser that takes all files besides the types listed takes all.
    if (!open->accepts_types_info->include_accepts_all) {
      for (const auto& option : open->accepts_types_info->accepts) {
        for (const blink::String& type : option->mime_types) {
          add(type.Utf8());
        }
        for (const blink::String& extension : option->extensions) {
          add("." + extension.Utf8());
        }
      }
    }
    ChooseHostFiles(
        accept, open->can_select_multiple_files,
        base::BindOnce(
            [](ChooseEntriesCallback callback, Scope scope,
               std::vector<ChosenFile> files) {
              if (files.empty()) {
                std::move(callback).Run(
                    mojom::FileSystemAccessError::New(
                        mojom::FileSystemAccessStatus::kOperationAborted,
                        base::File::FILE_ERROR_ABORT,
                        blink::String("The user aborted a request.")),
                    {});
                return;
              }
              blink::Vector<mojom::FileSystemAccessEntryPtr> entries;
              for (ChosenFile& file : files) {
                entries.push_back(MemoryEntry(scope, file.name,
                                              file.last_modified_ms,
                                              std::move(file.bytes)));
              }
              std::move(callback).Run(Ok(), std::move(entries));
            },
            std::move(callback), scope_));
  }

  void GetFileHandleFromToken(
      mojo::PendingRemote<mojom::FileSystemAccessTransferToken> token,
      mojo::PendingReceiver<mojom::FileSystemAccessFileHandle> receiver)
      override {
    Resolve(scope_, std::move(token),
            base::BindOnce(
                [](mojo::PendingReceiver<mojom::FileSystemAccessFileHandle>
                       receiver,
                   std::optional<Node> node) {
                  if (node && !node->directory) {
                    mojo::MakeSelfOwnedReceiver(
                        std::make_unique<FileHandle>(*node),
                        std::move(receiver), Runner());
                  }
                },
                std::move(receiver)));
  }

  void GetDirectoryHandleFromToken(
      mojo::PendingRemote<mojom::FileSystemAccessTransferToken> token,
      mojo::PendingReceiver<mojom::FileSystemAccessDirectoryHandle> receiver)
      override {
    Resolve(scope_, std::move(token),
            base::BindOnce(
                [](mojo::PendingReceiver<mojom::FileSystemAccessDirectoryHandle>
                       receiver,
                   std::optional<Node> node) {
                  if (node && node->directory) {
                    mojo::MakeSelfOwnedReceiver(
                        std::make_unique<DirectoryHandle>(*node),
                        std::move(receiver), Runner());
                  }
                },
                std::move(receiver)));
  }

  void GetEntryFromDataTransferToken(
      mojo::PendingRemote<mojom::FileSystemAccessDataTransferToken> token,
      GetEntryFromDataTransferTokenCallback callback) override {
    std::move(callback).Run(Error(Status::kFailed), nullptr);
  }

  void BindObserverHost(
      mojo::PendingReceiver<mojom::FileSystemAccessObserverHost> host)
      override {}

 private:
  const Scope scope_;
};

// What navigator.storage.estimate() is told: the host's room, of which only
// this origin's files are counted. What others hold is not its business.
class Quota final : public mojom::QuotaManagerHost {
 public:
  explicit Quota(Scope scope) : scope_(std::move(scope)) {}

  void QueryStorageUsageAndQuota(
      QueryStorageUsageAndQuotaCallback callback) override {
    Call(scope_, "usage", {}, base::DictValue(), {},
         base::BindOnce(
             [](QueryStorageUsageAndQuotaCallback callback, Reply reply) {
               auto breakdown = mojom::UsageBreakdown::New();
               breakdown->fileSystem = reply.number;
               std::move(callback).Run(
                   reply.status == Status::kOk
                       ? mojom::QuotaStatusCode::kOk
                       : mojom::QuotaStatusCode::kErrorNotSupported,
                   reply.number, reply.quota, std::move(breakdown));
             },
             std::move(callback)));
  }

 private:
  const Scope scope_;
};

}  // namespace

namespace {

bool BindInScope(const std::optional<Scope>& scope,
                 mojo::GenericPendingReceiver& receiver) {
  if (!scope) {
    return false;
  }
  if (auto manager = receiver.As<mojom::FileSystemAccessManager>()) {
    mojo::MakeSelfOwnedReceiver(std::make_unique<Manager>(*scope),
                                std::move(manager), Runner());
    return true;
  }
  if (auto quota = receiver.As<mojom::QuotaManagerHost>()) {
    mojo::MakeSelfOwnedReceiver(std::make_unique<Quota>(*scope),
                                std::move(quota), Runner());
    return true;
  }
  return false;
}

}  // namespace

void HostFile(
    const std::string& origin,
    const std::string& partition,
    const char* op,
    const std::string& file,
    base::span<const uint8_t> data,
    base::OnceCallback<void(bool ok, std::vector<uint8_t>)> callback) {
  Scope scope;
  scope.origin = origin;
  scope.partition = partition;
  Call(scope, op, {file}, base::DictValue(), data,
       base::BindOnce(
           [](base::OnceCallback<void(bool, std::vector<uint8_t>)> callback,
              Reply reply) {
             std::move(callback).Run(reply.status == Status::kOk,
                                     std::move(reply.data));
           },
           std::move(callback)));
}

// The scope is the engine's own knowledge of the document: nothing the page says
// can change whose files it sees.
bool BindFileSystem(blink::ExecutionContext* context,
                    mojo::GenericPendingReceiver& receiver) {
  return BindInScope(ScopeOf(context), receiver);
}
InterfaceBinder FileSystemBinderFor(const Site& site) {
  std::optional<Scope> scope;
  if (!site.origin->IsOpaque()) {
    scope.emplace();
    scope->origin = site.origin->ToString().Utf8();
    scope->partition = site.partition;
  }
  return base::BindRepeating(&BindInScope, std::move(scope));
}

void InitializeFileSystem(
    scoped_refptr<base::SingleThreadTaskRunner> task_runner) {
  Runner() = std::move(task_runner);
  // Nothing here would tell an observer of a change.
  blink::WebRuntimeFeatures::EnableFeatureFromString("FileSystemObserver",
                                                  false);
}

void QueryStoragePersistence(base::OnceCallback<void(bool)> callback) {
  Call(Scope(), "persisted", {}, base::DictValue(), {},
       base::BindOnce(
           [](base::OnceCallback<void(bool)> callback, Reply reply) {
             std::move(callback).Run(reply.number != 0);
           },
           std::move(callback)));
}

}  // namespace manganese

extern "C" {

// Answers request `id`. `data` is a buffer for the engine to free.
EMSCRIPTEN_KEEPALIVE void manganese_fs_reply(int id,
                                             int status,
                                             double number,
                                             double quota,
                                             uint8_t* data,
                                             int size) {
  std::unique_ptr<uint8_t, base::FreeDeleter> owned(data);
  auto node = manganese::Requests().extract(id);
  if (node.empty()) {
    return;
  }
  manganese::Reply reply;
  reply.status = static_cast<manganese::Status>(status);
  reply.number = number;
  reply.quota = quota;
  if (data) {
    // SAFETY: the host passes a buffer it allocated with this length.
    reply.data.assign(data, UNSAFE_BUFFERS(data + size));
  }
  // Not from within the host's callback.
  manganese::Runner()->PostTask(
      FROM_HERE,
      base::BindOnce(std::move(node.mapped()), std::move(reply)));
}

}  // extern "C"
