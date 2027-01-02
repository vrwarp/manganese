// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// IDBFactory, IDBDatabase, IDBTransaction and IDBCursor, as a browser process
// would serve them to Blink. Each call is passed on to the host as a message,
// and the host's messages answer. The data and the transactions are the
// host's: this keeps only the pipes.

#include "third_party/blink/renderer/manganese/indexed_db.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <stdint.h>
#include <stdlib.h>

#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/compiler_specific.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/memory/free_deleter.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/numerics/byte_conversions.h"
#include "base/time/time.h"
#include "mojo/public/cpp/bindings/associated_receiver.h"
#include "mojo/public/cpp/bindings/associated_receiver_set.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "mojo/public/cpp/bindings/pending_associated_receiver.h"
#include "mojo/public/cpp/bindings/pending_associated_remote.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/mojom/blob/blob.mojom-blink.h"
#include "third_party/blink/public/mojom/indexeddb/indexeddb.mojom-blink.h"
#include "third_party/blink/public/platform/web_blob_info.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/modules/indexeddb/global_indexed_db.h"
#include "third_party/blink/renderer/modules/indexeddb/idb_factory.h"
#include "third_party/blink/renderer/modules/indexeddb/idb_key.h"
#include "third_party/blink/renderer/modules/indexeddb/idb_key_path.h"
#include "third_party/blink/renderer/modules/indexeddb/idb_metadata.h"
#include "third_party/blink/renderer/modules/indexeddb/idb_value.h"
#include "third_party/blink/renderer/platform/blob/blob_data.h"
#include "third_party/blink/renderer/platform/heap/collection_support/heap_hash_set.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"

// The host function is optional: without it, every request fails. It must not
// call back before it returns.
EM_JS(int, manganese_js_idb, (const uint8_t* data, int size), {
  const host = Module["host"];
  if (!host || !host["indexedDb"]) {
    return 0;
  }
  host["indexedDb"](HEAPU8.slice(data >>> 0, (data >>> 0) + size));
  return 1;
});

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;

// The host's operations, in the order of its table of them.
enum class Op {
  kInfo,
  kOpen,
  kDelete,
  kCancel,
  kClose,
  kIgnored,
  kTransaction,
  kCommit,
  kAbort,
  kCreateStore,
  kDeleteStore,
  kRenameStore,
  kCreateIndex,
  kDeleteIndex,
  kRenameIndex,
  kSetIndexKeys,
  kIndexFilled,
  kGet,
  kGetAll,
  kOpenCursor,
  kCount,
  kDeleteRange,
  kClear,
  kPut,
  kAdvance,
  kContinue,
  kPrefetch,
  kPrefetchReset,
  kCloseCursor,
};

// The host's events.
enum class Event {
  kReply,
  kUpgrade,
  kOpened,
  kDeleted,
  kFailed,
  kBlocked,
  kVersionChange,
  kComplete,
  kAbort,
  kClosed,
  kAborted,
};

// The kinds of value in a message; see shell/indexed-db.js.
enum class Tag : uint8_t {
  kNull,
  kFalse,
  kTrue,
  kNumber,
  kString,
  kBytes,
  kArray,
  kDate,
};

scoped_refptr<base::SingleThreadTaskRunner>& Runner() {
  static base::NoDestructor<scoped_refptr<base::SingleThreadTaskRunner>> runner;
  return *runner;
}

// Writes one message: an array, which starts with the operation.
class Message {
 public:
  explicit Message(Op op) {
    Begin();
    Int(static_cast<int>(op));
  }

  // An array holds what is written between these.
  void Begin() {
    Add(Tag::kArray);
    arrays_.push_back({data_.size(), 0});
    data_.resize(data_.size() + 4);
  }
  void End() {
    const Array array = arrays_.back();
    arrays_.pop_back();
    base::span(data_).subspan(array.at).first<4>().copy_from(
        base::U32ToLittleEndian(array.count));
  }

  void Null() { Add(Tag::kNull); }
  void Bool(bool value) { Add(value ? Tag::kTrue : Tag::kFalse); }
  void Int(int64_t value) { Number(static_cast<double>(value)); }
  void Number(double value, Tag tag = Tag::kNumber) {
    Add(tag);
    Append(base::DoubleToLittleEndian(value));
  }
  void String(const blink::String& value) {
    Add(Tag::kString);
    const uint32_t length = value.length();
    Append(base::U32ToLittleEndian(length));
    for (uint32_t i = 0; i < length; ++i) {
      Append(base::U16ToLittleEndian(value[i]));
    }
  }
  void Bytes(base::span<const uint8_t> bytes) {
    Add(Tag::kBytes);
    Append(base::U32ToLittleEndian(static_cast<uint32_t>(bytes.size())));
    Append(bytes);
  }

  void Key(const blink::IDBKey* key) {
    if (!key) {
      Null();
      return;
    }
    using Type = blink::mojom::IDBKeyType;
    switch (key->GetType()) {
      case Type::Array:
        Begin();
        for (const auto& item : key->Array()) {
          Key(item.get());
        }
        End();
        return;
      case Type::Binary:
        Bytes(base::as_byte_span(key->Binary()->data));
        return;
      case Type::String:
        String(key->GetString());
        return;
      case Type::Date:
        Number(key->Date(), Tag::kDate);
        return;
      case Type::Number:
        Number(key->Number());
        return;
      case Type::Invalid:
      case Type::None:
      case Type::Min:
        Null();
        return;
    }
  }

  void KeyRange(const mojom::IDBKeyRangePtr& range) {
    Begin();
    Key(range ? range->lower.get() : nullptr);
    Key(range ? range->upper.get() : nullptr);
    Bool(range && range->lower_open);
    Bool(range && range->upper_open);
    End();
  }

  void KeyPath(const blink::IDBKeyPath& path) {
    switch (path.GetType()) {
      case blink::mojom::IDBKeyPathType::Null:
        Null();
        return;
      case blink::mojom::IDBKeyPathType::String:
        String(path.GetString());
        return;
      case blink::mojom::IDBKeyPathType::Array:
        Begin();
        for (const blink::String& item : path.Array()) {
          String(item);
        }
        End();
        return;
    }
  }

  // Ends the message.
  std::vector<uint8_t> Take() {
    End();
    return std::move(data_);
  }

 private:
  struct Array {
    size_t at;
    uint32_t count;
  };

  void Add(Tag tag) {
    if (!arrays_.empty()) {
      ++arrays_.back().count;
    }
    data_.push_back(static_cast<uint8_t>(tag));
  }
  void Append(base::span<const uint8_t> bytes) {
    data_.insert(data_.end(), bytes.begin(), bytes.end());
  }

  std::vector<uint8_t> data_;
  std::vector<Array> arrays_;
};

// Reads the host's messages, in order. The host is trusted: a message that is
// not as expected stops the engine.
class Reader {
 public:
  explicit Reader(base::span<const uint8_t> data) : data_(data) {}

  uint32_t Array() {
    Expect(Tag::kArray);
    return U32();
  }
  bool Null() {
    if (static_cast<Tag>(data_[0]) != Tag::kNull) {
      return false;
    }
    Take(1);
    return true;
  }
  bool Bool() {
    const Tag tag = ReadTag();
    CHECK(tag == Tag::kTrue || tag == Tag::kFalse);
    return tag == Tag::kTrue;
  }
  double Number() {
    Expect(Tag::kNumber);
    return Double();
  }
  int64_t Int() { return static_cast<int64_t>(Number()); }
  blink::String String() {
    Expect(Tag::kString);
    const uint32_t length = U32();
    if (!length) {
      return blink::g_empty_string;
    }
    const base::span<const uint8_t> bytes = Take(size_t{length} * 2);
    std::vector<UChar> units(length);
    base::as_writable_byte_span(units).copy_from(bytes);
    return blink::String(base::span<const UChar>(units));
  }
  base::span<const uint8_t> Bytes() {
    Expect(Tag::kBytes);
    const uint32_t length = U32();
    return Take(length);
  }

  std::unique_ptr<blink::IDBKey> Key() {
    switch (static_cast<Tag>(data_[0])) {
      case Tag::kNull:
        Take(1);
        return blink::IDBKey::CreateNone();
      case Tag::kNumber:
        return blink::IDBKey::CreateNumber(Number());
      case Tag::kDate:
        Take(1);
        return blink::IDBKey::CreateDate(Double());
      case Tag::kString:
        return blink::IDBKey::CreateString(String());
      case Tag::kBytes: {
        const base::span<const char> bytes = base::as_chars(Bytes());
        return blink::IDBKey::CreateBinary(
            base::MakeRefCounted<base::RefCountedData<blink::Vector<char>>>(
                blink::Vector<char>(bytes)));
      }
      case Tag::kArray: {
        const uint32_t count = Array();
        blink::IDBKey::KeyArray keys;
        for (uint32_t i = 0; i < count; ++i) {
          keys.push_back(Key());
        }
        return blink::IDBKey::CreateArray(std::move(keys));
      }
      default:
        NOTREACHED();
    }
  }

  blink::IDBKeyPath KeyPath() {
    if (Null()) {
      return blink::IDBKeyPath();
    }
    if (static_cast<Tag>(data_[0]) == Tag::kString) {
      return blink::IDBKeyPath(String());
    }
    const uint32_t count = Array();
    blink::Vector<blink::String> paths;
    for (uint32_t i = 0; i < count; ++i) {
      paths.push_back(String());
    }
    return blink::IDBKeyPath(paths);
  }

  // [bytes, [[type, bytes, file name or null, modified], ...]], or null.
  std::unique_ptr<blink::IDBValue> Value() {
    auto value = std::make_unique<blink::IDBValue>();
    if (Null()) {
      return value;
    }
    CHECK_EQ(Array(), 2u);
    const base::span<const uint8_t> bits = Bytes();
    value->SetData(blink::Vector<uint8_t>(bits));
    const uint32_t count = Array();
    blink::Vector<blink::WebBlobInfo> blobs;
    for (uint32_t i = 0; i < count; ++i) {
      CHECK_EQ(Array(), 4u);
      const blink::String type = String();
      const base::span<const uint8_t> bytes = Bytes();
      const uint64_t size = bytes.size();
      scoped_refptr<blink::BlobDataHandle> handle = CreateBlob(
          type.Utf8(), std::vector<uint8_t>(bytes.begin(), bytes.end()));
      if (Null()) {
        Null();
        blobs.emplace_back(std::move(handle), type, size);
      } else {
        const blink::String name = String();
        std::optional<base::Time> modified;
        if (!Null()) {
          modified = base::Time::FromMillisecondsSinceUnixEpoch(Number());
        }
        blobs.emplace_back(std::move(handle), name, type, modified, size);
      }
    }
    value->SetBlobInfo(std::move(blobs));
    return value;
  }

 private:
  base::span<const uint8_t> Take(size_t count) {
    const base::span<const uint8_t> taken = data_.first(count);
    data_ = data_.subspan(count);
    return taken;
  }
  Tag ReadTag() { return static_cast<Tag>(Take(1)[0]); }
  void Expect(Tag tag) { CHECK(ReadTag() == tag); }
  uint32_t U32() { return base::U32FromLittleEndian(Take(4).first<4>()); }
  double Double() {
    return base::DoubleFromLittleEndian(Take(8).first<8>());
  }

  base::span<const uint8_t> data_;
};

void HandleEvent(std::unique_ptr<uint8_t, base::FreeDeleter> data, int size);

bool Post(const std::vector<uint8_t>& message) {
  return manganese_js_idb(message.data(), static_cast<int>(message.size()));
}

// Takes the host's answer to one request, or null if its transaction ended
// first: Blink ignores what such a request is then told.
using ReplyCallback = base::OnceCallback<void(Reader*)>;

std::map<int, ReplyCallback>& Replies() {
  static base::NoDestructor<std::map<int, ReplyCallback>> replies;
  return *replies;
}

int NextId() {
  static int id = 0;
  return ++id;
}

int AddReply(ReplyCallback callback) {
  const int id = NextId();
  Replies()[id] = std::move(callback);
  return id;
}

mojom::IDBException ToException(int64_t code) {
  return static_cast<mojom::IDBException>(code);
}

mojom::IDBErrorPtr ReadError(Reader* reader) {
  if (!reader) {
    return mojom::IDBError::New(mojom::IDBException::kIgnorableAbortError,
                                blink::g_empty_string);
  }
  const int64_t code = reader->Int();
  return mojom::IDBError::New(ToException(code), reader->String());
}

class Connection;

std::map<int, std::unique_ptr<Connection>>& Connections() {
  static base::NoDestructor<std::map<int, std::unique_ptr<Connection>>> map;
  return *map;
}

class Cursor final : public mojom::IDBCursor {
 public:
  Cursor(Connection* connection, int id, int64_t transaction_id)
      : connection_(connection), id_(id), transaction_id_(transaction_id) {}

  void Bind(mojo::PendingAssociatedReceiver<mojom::IDBCursor> receiver);

  // mojom::IDBCursor:
  void Advance(uint32_t count, AdvanceCallback callback) override;
  void Continue(std::unique_ptr<blink::IDBKey> key,
                std::unique_ptr<blink::IDBKey> primary_key,
                ContinueCallback callback) override;
  void Prefetch(int32_t count, PrefetchCallback callback) override;
  void PrefetchReset(int32_t used_prefetches) override;

 private:
  Message Start(Op op);
  int Reply(base::OnceCallback<void(mojom::IDBCursorResultPtr)> callback);

  const raw_ptr<Connection> connection_;
  const int id_;
  const int64_t transaction_id_;
  mojo::AssociatedReceiver<mojom::IDBCursor> receiver_{this};
};

// One page's connection to a database: its IDBDatabase, and the IDBTransaction
// of each of its transactions.
class Connection final : public mojom::IDBDatabase,
                         public mojom::IDBTransaction {
 public:
  Connection(int id,
             mojo::PendingAssociatedRemote<mojom::IDBDatabaseCallbacks>
                 callbacks)
      : id_(id) {
    callbacks_.Bind(std::move(callbacks), Runner());
  }

  mojom::IDBDatabaseCallbacks* callbacks() { return callbacks_.get(); }

  void Bind(mojo::PendingAssociatedReceiver<mojom::IDBDatabase> receiver) {
    receiver_.Bind(std::move(receiver), Runner());
    receiver_.set_disconnect_handler(
        base::BindOnce(&Connection::OnDisconnect, base::Unretained(this)));
  }

  void AddTransaction(
      int64_t transaction_id,
      mojo::PendingAssociatedReceiver<mojom::IDBTransaction> receiver) {
    transactions_.Add(this, std::move(receiver), transaction_id, Runner());
  }

  // A message about this connection, sent after any still waiting for blobs.
  Message Start(Op op) {
    Message message(op);
    message.Int(id_);
    return message;
  }
  void Send(Message message) {
    outbox_.push_back({message.Take()});
    Flush();
  }

  void RemoveCursor(int cursor_id) {
    Message message = Start(Op::kCloseCursor);
    message.Int(cursor_id);
    Send(std::move(message));
    cursors_.erase(cursor_id);
  }

  // mojom::IDBDatabase:
  void RenameObjectStore(int64_t transaction_id,
                         int64_t object_store_id,
                         const blink::String& new_name) override {
    Message message = Start(Op::kRenameStore);
    message.Int(transaction_id);
    message.Int(object_store_id);
    message.String(new_name);
    Send(std::move(message));
  }

  void CreateTransaction(
      mojo::PendingAssociatedReceiver<mojom::IDBTransaction> receiver,
      int64_t transaction_id,
      const blink::Vector<int64_t>& object_store_ids,
      mojom::IDBTransactionMode mode,
      mojom::IDBTransactionDurability durability) override {
    AddTransaction(transaction_id, std::move(receiver));
    Message message = Start(Op::kTransaction);
    message.Int(transaction_id);
    message.Begin();
    for (int64_t store : object_store_ids) {
      message.Int(store);
    }
    message.End();
    message.Int(static_cast<int>(mode));
    message.Int(static_cast<int>(durability));
    Send(std::move(message));
  }

  void VersionChangeIgnored() override {
    Send(Start(Op::kIgnored));
  }

  void Get(int64_t transaction_id,
           int64_t object_store_id,
           int64_t index_id,
           mojom::IDBKeyRangePtr key_range,
           bool key_only,
           GetCallback callback) override {
    const int reply = AddReply(base::BindOnce(
        [](GetCallback callback, Reader* reader) {
          if (!reader) {
            std::move(callback).Run(
                mojom::IDBDatabaseGetResult::NewErrorResult(
                    ReadError(nullptr)));
            return;
          }
          switch (reader->Int()) {
            case 0:
              std::move(callback).Run(
                  mojom::IDBDatabaseGetResult::NewEmpty(true));
              return;
            case 1:
              std::move(callback).Run(
                  mojom::IDBDatabaseGetResult::NewKey(reader->Key()));
              return;
            case 2: {
              std::unique_ptr<blink::IDBValue> value = reader->Value();
              std::unique_ptr<blink::IDBKey> key = reader->Key();
              std::move(callback).Run(mojom::IDBDatabaseGetResult::NewValue(
                  mojom::IDBReturnValue::New(std::move(value), std::move(key),
                                             reader->KeyPath())));
              return;
            }
            default:
              std::move(callback).Run(
                  mojom::IDBDatabaseGetResult::NewErrorResult(
                      ReadError(reader)));
          }
        },
        std::move(callback)));
    Message message = Start(Op::kGet);
    message.Int(transaction_id);
    message.Int(reply);
    message.Int(object_store_id);
    message.Int(index_id);
    message.KeyRange(key_range);
    message.Bool(key_only);
    Send(std::move(message));
  }

  void GetAll(int64_t transaction_id,
              int64_t object_store_id,
              int64_t index_id,
              mojom::IDBKeyRangePtr key_range,
              mojom::IDBGetAllResultType result_type,
              uint32_t max_count,
              mojom::IDBCursorDirection direction,
              GetAllCallback callback) override {
    // Blink takes at most so many records at a time.
    const int reply = AddReply(base::BindOnce(
        [](GetAllCallback callback, Reader* reader) {
          blink::Vector<mojom::IDBRecordPtr> records;
          const uint32_t count = reader ? reader->Array() : 0;
          for (uint32_t i = 0; i < count; ++i) {
            CHECK_EQ(reader->Array(), 3u);
            auto record = mojom::IDBRecord::New();
            if (!reader->Null()) {
              record->primary_key = reader->Key();
            }
            if (!reader->Null()) {
              CHECK_EQ(reader->Array(), 3u);
              std::unique_ptr<blink::IDBValue> value = reader->Value();
              std::unique_ptr<blink::IDBKey> key = reader->Key();
              record->return_value = mojom::IDBReturnValue::New(
                  std::move(value), std::move(key), reader->KeyPath());
            }
            if (!reader->Null()) {
              record->index_key = reader->Key();
            }
            records.push_back(std::move(record));
          }
          SendRecords(std::move(callback), std::move(records));
        },
        std::move(callback)));
    Message message = Start(Op::kGetAll);
    message.Int(transaction_id);
    message.Int(reply);
    message.Int(object_store_id);
    message.Int(index_id);
    message.KeyRange(key_range);
    message.Int(static_cast<int>(result_type));
    message.Int(max_count);
    message.Int(static_cast<int>(direction));
    Send(std::move(message));
  }

  void OpenCursor(int64_t transaction_id,
                  int64_t object_store_id,
                  int64_t index_id,
                  mojom::IDBKeyRangePtr key_range,
                  mojom::IDBCursorDirection direction,
                  bool key_only,
                  mojom::IDBTaskType task_type,
                  OpenCursorCallback callback) override {
    const int cursor_id = NextId();
    const int reply = AddReply(base::BindOnce(
        &Connection::DidOpenCursor, weak_factory_.GetWeakPtr(), transaction_id,
        std::move(callback)));
    Message message = Start(Op::kOpenCursor);
    message.Int(transaction_id);
    message.Int(reply);
    message.Int(object_store_id);
    message.Int(index_id);
    message.KeyRange(key_range);
    message.Int(static_cast<int>(direction));
    message.Bool(key_only);
    message.Bool(task_type == mojom::IDBTaskType::Preemptive);
    message.Int(cursor_id);
    Send(std::move(message));
  }

  void Count(int64_t transaction_id,
             int64_t object_store_id,
             int64_t index_id,
             mojom::IDBKeyRangePtr key_range,
             CountCallback callback) override {
    const int reply = AddReply(base::BindOnce(
        [](CountCallback callback, Reader* reader) {
          const bool ok = reader && reader->Bool();
          std::move(callback).Run(
              ok, ok ? static_cast<uint32_t>(reader->Int()) : 0);
        },
        std::move(callback)));
    Message message = Start(Op::kCount);
    message.Int(transaction_id);
    message.Int(reply);
    message.Int(object_store_id);
    message.Int(index_id);
    message.KeyRange(key_range);
    Send(std::move(message));
  }

  void DeleteRange(int64_t transaction_id,
                   int64_t object_store_id,
                   mojom::IDBKeyRangePtr key_range,
                   DeleteRangeCallback callback) override {
    const int reply = AddReply(BoolReply(std::move(callback)));
    Message message = Start(Op::kDeleteRange);
    message.Int(transaction_id);
    message.Int(reply);
    message.Int(object_store_id);
    message.KeyRange(key_range);
    Send(std::move(message));
  }

  // Only DevTools asks.
  void GetKeyGeneratorCurrentNumber(
      int64_t transaction_id,
      int64_t object_store_id,
      GetKeyGeneratorCurrentNumberCallback callback) override {
    std::move(callback).Run(
        0, mojom::IDBError::New(mojom::IDBException::kUnknownError,
                                "Not supported"));
  }

  void Clear(int64_t transaction_id,
             int64_t object_store_id,
             ClearCallback callback) override {
    const int reply = AddReply(BoolReply(std::move(callback)));
    Message message = Start(Op::kClear);
    message.Int(transaction_id);
    message.Int(reply);
    message.Int(object_store_id);
    Send(std::move(message));
  }

  void CreateIndex(
      int64_t transaction_id,
      int64_t object_store_id,
      const scoped_refptr<blink::IDBIndexMetadata>& index) override {
    Message message = Start(Op::kCreateIndex);
    message.Int(transaction_id);
    message.Int(object_store_id);
    message.Int(index->id);
    message.String(index->name);
    message.KeyPath(index->key_path);
    message.Bool(index->unique);
    message.Bool(index->multi_entry);
    Send(std::move(message));
  }

  void DeleteIndex(int64_t transaction_id,
                   int64_t object_store_id,
                   int64_t index_id) override {
    Message message = Start(Op::kDeleteIndex);
    message.Int(transaction_id);
    message.Int(object_store_id);
    message.Int(index_id);
    Send(std::move(message));
  }

  void RenameIndex(int64_t transaction_id,
                   int64_t object_store_id,
                   int64_t index_id,
                   const blink::String& new_name) override {
    Message message = Start(Op::kRenameIndex);
    message.Int(transaction_id);
    message.Int(object_store_id);
    message.Int(index_id);
    message.String(new_name);
    Send(std::move(message));
  }

  void Abort(int64_t transaction_id) override {
    // Ahead of anything still waiting for blobs, which it makes moot.
    Message message = Start(Op::kAbort);
    message.Int(transaction_id);
    Send(std::move(message));
  }

  void DidBecomeInactive() override {}
  void UpdatePriority(int32_t new_priority) override {}

  // mojom::IDBTransaction, for the transaction the call came in on:
  void CreateObjectStore(int64_t object_store_id,
                         const blink::String& name,
                         const blink::IDBKeyPath& key_path,
                         bool auto_increment) override {
    Message message = Start(Op::kCreateStore);
    message.Int(transactions_.current_context());
    message.Int(object_store_id);
    message.String(name);
    message.KeyPath(key_path);
    message.Bool(auto_increment);
    Send(std::move(message));
  }

  void DeleteObjectStore(int64_t object_store_id) override {
    Message message = Start(Op::kDeleteStore);
    message.Int(transactions_.current_context());
    message.Int(object_store_id);
    Send(std::move(message));
  }

  void Put(int64_t object_store_id,
           std::unique_ptr<blink::IDBValue> value,
           std::unique_ptr<blink::IDBKey> key,
           mojom::IDBPutMode mode,
           blink::Vector<blink::IDBIndexKeys> index_keys,
           PutCallback callback) override {
    // File system handles are not kept; losing one silently would be worse.
    if (!value->FileSystemAccessTokens().empty()) {
      std::move(callback).Run(mojom::IDBTransactionPutResult::NewErrorResult(
          mojom::IDBError::New(mojom::IDBException::kDataError,
                               "File handles cannot be stored here.")));
      return;
    }
    const int reply = AddReply(base::BindOnce(
        [](PutCallback callback, Reader* reader) {
          if (reader && reader->Int() == 0) {
            std::move(callback).Run(
                mojom::IDBTransactionPutResult::NewKey(reader->Key()));
            return;
          }
          std::move(callback).Run(
              mojom::IDBTransactionPutResult::NewErrorResult(
                  ReadError(reader)));
        },
        std::move(callback)));
    auto put = std::make_unique<PendingPut>();
    put->transaction_id = transactions_.current_context();
    put->reply = reply;
    put->object_store_id = object_store_id;
    put->value = std::move(value);
    put->key = std::move(key);
    put->mode = mode;
    put->index_keys = std::move(index_keys);

    const auto& infos = put->value->BlobInfo();
    put->blobs.resize(infos.size());
    put->missing = infos.size();
    if (!put->missing) {
      outbox_.push_back({Serialize(*put)});
      Flush();
      return;
    }
    // The blobs' bytes are stored with the value, and take a while to read.
    // Later messages wait, to keep their order.
    PendingPut* raw = put.get();
    outbox_.push_back({{}, std::move(put)});
    for (blink::wtf_size_t i = 0; i < infos.size(); ++i) {
      mojo::Remote<mojom::Blob> blob(
          mojo::PendingRemote<mojom::Blob>(infos[i].CloneBlobRemote()),
          Runner());
      mojom::Blob* proxy = blob.get();
      proxy->GetInternalUUID(base::BindOnce(&Connection::OnBlobUuid,
                                            weak_factory_.GetWeakPtr(), raw, i,
                                            std::move(blob)));
    }
  }

  void SetIndexKeys(int64_t object_store_id,
                    std::unique_ptr<blink::IDBKey> primary_key,
                    blink::IDBIndexKeys index_keys) override {
    Message message = Start(Op::kSetIndexKeys);
    message.Int(transactions_.current_context());
    message.Int(object_store_id);
    message.Key(primary_key.get());
    message.Int(index_keys.id);
    message.Begin();
    for (const auto& key : index_keys.keys) {
      message.Key(key.get());
    }
    message.End();
    Send(std::move(message));
  }

  void SetIndexKeysDone() override {
    Message message = Start(Op::kIndexFilled);
    message.Int(transactions_.current_context());
    Send(std::move(message));
  }

  void Commit(int64_t num_errors_handled) override {
    Message message = Start(Op::kCommit);
    message.Int(transactions_.current_context());
    message.Int(num_errors_handled);
    Send(std::move(message));
  }

  // Until open() has succeeded after an upgrade, the page cannot be listening.
  void set_opening() { opening_ = true; }
  void Opened() {
    opening_ = false;
    if (version_change_) {
      callbacks_->VersionChange(version_change_->first,
                                version_change_->second);
    }
  }
  void VersionChange(int64_t old_version, int64_t new_version) {
    if (opening_) {
      version_change_ = {old_version, new_version};
    } else {
      callbacks_->VersionChange(old_version, new_version);
    }
  }

 private:
  struct PendingPut {
    int64_t transaction_id;
    int reply;
    int64_t object_store_id;
    std::unique_ptr<blink::IDBValue> value;
    std::unique_ptr<blink::IDBKey> key;
    mojom::IDBPutMode mode;
    blink::Vector<blink::IDBIndexKeys> index_keys;
    std::vector<std::optional<BlobContents>> blobs;
    size_t missing = 0;
  };
  struct Outgoing {
    std::vector<uint8_t> message;
    std::unique_ptr<PendingPut> waiting;  // Then `message` is not yet made.
  };

  static void SendRecords(GetAllCallback callback,
                          blink::Vector<mojom::IDBRecordPtr> records) {
    constexpr blink::wtf_size_t kChunk = mojom::kIDBGetAllChunkSize;
    if (records.size() <= kChunk) {
      std::move(callback).Run(std::move(records),
                              mojo::NullAssociatedReceiver());
      return;
    }
    const blink::wtf_size_t total = records.size();
    auto chunk = [&records, total](blink::wtf_size_t begin) {
      blink::Vector<mojom::IDBRecordPtr> part;
      for (blink::wtf_size_t i = begin; i < total && i < begin + kChunk; ++i) {
        part.push_back(std::move(records[i]));
      }
      return part;
    };
    // The first chunk answers, and brings the sink for the others.
    mojo::PendingAssociatedRemote<mojom::IDBDatabaseGetAllResultSink> remote;
    auto receiver = remote.InitWithNewEndpointAndPassReceiver();
    std::move(callback).Run(chunk(0), std::move(receiver));
    mojo::AssociatedRemote<mojom::IDBDatabaseGetAllResultSink> sink(
        std::move(remote), Runner());
    for (blink::wtf_size_t begin = kChunk; begin < total; begin += kChunk) {
      sink->ReceiveResults(chunk(begin), begin + kChunk >= total);
    }
  }

  static ReplyCallback BoolReply(base::OnceCallback<void(bool)> callback) {
    return base::BindOnce(
        [](base::OnceCallback<void(bool)> callback, Reader* reader) {
          std::move(callback).Run(reader && reader->Bool());
        },
        std::move(callback));
  }

  std::vector<uint8_t> Serialize(const PendingPut& put) {
    Message message = Start(Op::kPut);
    message.Int(put.transaction_id);
    message.Int(put.reply);
    message.Int(put.object_store_id);
    message.Begin();
    message.Bytes(put.value->Data());
    message.Begin();
    const auto& infos = put.value->BlobInfo();
    for (blink::wtf_size_t i = 0; i < infos.size(); ++i) {
      message.Begin();
      message.String(blink::String(infos[i].GetType()));
      message.Bytes(put.blobs[i] ? base::span<const uint8_t>(
                                       put.blobs[i]->bytes->data)
                                 : base::span<const uint8_t>());
      if (infos[i].IsFile()) {
        message.String(blink::String(infos[i].FileName()));
        if (infos[i].LastModified()) {
          message.Number(
              infos[i].LastModified()->InMillisecondsFSinceUnixEpoch());
        } else {
          message.Null();
        }
      } else {
        message.Null();
        message.Null();
      }
      message.End();
    }
    message.End();
    message.End();
    message.Key(put.key.get());
    message.Int(static_cast<int>(put.mode));
    message.Begin();
    for (const auto& index : put.index_keys) {
      message.Begin();
      message.Int(index.id);
      message.Begin();
      for (const auto& key : index.keys) {
        message.Key(key.get());
      }
      message.End();
      message.End();
    }
    message.End();
    return message.Take();
  }

  void OnBlobUuid(PendingPut* put,
                  blink::wtf_size_t index,
                  mojo::Remote<mojom::Blob> blob,
                  const blink::String& uuid) {
    ReadBlobByUuid(uuid.Utf8(),
                   base::BindOnce(&Connection::OnBlobRead,
                                  weak_factory_.GetWeakPtr(), put, index));
  }

  // `put` is in the outbox until all its blobs are read.
  void OnBlobRead(PendingPut* put,
                  blink::wtf_size_t index,
                  std::optional<BlobContents> contents) {
    put->blobs[index] = std::move(contents);
    if (!--put->missing) {
      Flush();
    }
  }

  void Flush() {
    while (!outbox_.empty()) {
      Outgoing& next = outbox_.front();
      if (next.waiting) {
        if (next.waiting->missing) {
          return;
        }
        next.message = Serialize(*next.waiting);
      }
      Post(next.message);
      outbox_.erase(outbox_.begin());
    }
  }

  void DidOpenCursor(int64_t transaction_id,
                     OpenCursorCallback callback,
                     Reader* reader) {
    if (!reader) {
      std::move(callback).Run(
          mojom::IDBDatabaseOpenCursorResult::NewErrorResult(
              ReadError(nullptr)));
      return;
    }
    const int64_t kind = reader->Int();
    if (kind == 0) {
      std::move(callback).Run(
          mojom::IDBDatabaseOpenCursorResult::NewEmpty(true));
      return;
    }
    if (kind == 1) {
      std::move(callback).Run(
          mojom::IDBDatabaseOpenCursorResult::NewErrorResult(
              ReadError(reader)));
      return;
    }
    const int cursor_id = static_cast<int>(reader->Int());
    std::unique_ptr<blink::IDBKey> key = reader->Key();
    std::unique_ptr<blink::IDBKey> primary_key = reader->Key();
    std::optional<std::unique_ptr<blink::IDBValue>> value;
    if (!reader->Null()) {
      value = reader->Value();
    }
    mojo::PendingAssociatedRemote<mojom::IDBCursor> remote;
    auto receiver = remote.InitWithNewEndpointAndPassReceiver();
    std::move(callback).Run(mojom::IDBDatabaseOpenCursorResult::NewValue(
        mojom::IDBDatabaseOpenCursorValue::New(
            std::move(remote), std::move(key), std::move(primary_key),
            std::move(value))));
    auto cursor =
        std::make_unique<Cursor>(this, cursor_id, transaction_id);
    cursor->Bind(std::move(receiver));
    cursors_[cursor_id] = std::move(cursor);
  }

  // The page closed the connection, or has gone.
  void OnDisconnect() {
    Post(Start(Op::kClose).Take());
    Connections().erase(id_);  // Deletes this.
  }

  const int id_;
  mojo::AssociatedReceiver<mojom::IDBDatabase> receiver_{this};
  mojo::AssociatedReceiverSet<mojom::IDBTransaction, int64_t> transactions_;
  mojo::AssociatedRemote<mojom::IDBDatabaseCallbacks> callbacks_;
  std::map<int, std::unique_ptr<Cursor>> cursors_;
  std::vector<Outgoing> outbox_;
  bool opening_ = false;
  std::optional<std::pair<int64_t, int64_t>> version_change_;
  base::WeakPtrFactory<Connection> weak_factory_{this};
};

void Cursor::Bind(mojo::PendingAssociatedReceiver<mojom::IDBCursor> receiver) {
  receiver_.Bind(std::move(receiver), Runner());
  receiver_.set_disconnect_handler(base::BindOnce(
      &Connection::RemoveCursor, base::Unretained(connection_.get()), id_));
}

Message Cursor::Start(Op op) {
  Message message = connection_->Start(op);
  message.Int(transaction_id_);
  return message;
}

int Cursor::Reply(
    base::OnceCallback<void(mojom::IDBCursorResultPtr)> callback) {
  return AddReply(base::BindOnce(
      [](base::OnceCallback<void(mojom::IDBCursorResultPtr)> callback,
         Reader* reader) {
        const int64_t kind = reader ? reader->Int() : 1;
        if (kind == 0) {
          std::move(callback).Run(mojom::IDBCursorResult::NewEmpty(true));
          return;
        }
        if (kind == 1) {
          std::move(callback).Run(
              mojom::IDBCursorResult::NewErrorResult(ReadError(reader)));
          return;
        }
        auto values = mojom::IDBCursorValue::New();
        for (uint32_t i = reader->Array(); i; --i) {
          values->keys.push_back(reader->Key());
        }
        for (uint32_t i = reader->Array(); i; --i) {
          values->primary_keys.push_back(reader->Key());
        }
        for (uint32_t i = reader->Array(); i; --i) {
          values->values.push_back(reader->Value());
        }
        std::move(callback).Run(
            mojom::IDBCursorResult::NewValues(std::move(values)));
      },
      std::move(callback)));
}

void Cursor::Advance(uint32_t count, AdvanceCallback callback) {
  Message message = Start(Op::kAdvance);
  message.Int(Reply(std::move(callback)));
  message.Int(id_);
  message.Int(count);
  connection_->Send(std::move(message));
}

void Cursor::Continue(std::unique_ptr<blink::IDBKey> key,
                      std::unique_ptr<blink::IDBKey> primary_key,
                      ContinueCallback callback) {
  Message message = Start(Op::kContinue);
  message.Int(Reply(std::move(callback)));
  message.Int(id_);
  message.Key(key.get());
  message.Key(primary_key.get());
  connection_->Send(std::move(message));
}

void Cursor::Prefetch(int32_t count, PrefetchCallback callback) {
  Message message = Start(Op::kPrefetch);
  message.Int(Reply(std::move(callback)));
  message.Int(id_);
  message.Int(count);
  connection_->Send(std::move(message));
}

void Cursor::PrefetchReset(int32_t used_prefetches) {
  Message message = Start(Op::kPrefetchReset);
  message.Int(id_);
  message.Int(used_prefetches);
  connection_->Send(std::move(message));
}

// An open() or deleteDatabase() in progress.
struct Request {
  mojo::AssociatedRemote<mojom::IDBFactoryClient> client;
  mojo::PendingAssociatedRemote<mojom::IDBDatabaseCallbacks> callbacks;
  mojo::PendingAssociatedReceiver<mojom::IDBTransaction> version_change;
  int connection_id = 0;
  int64_t transaction_id = 0;
};

std::map<int, Request>& Requests() {
  static base::NoDestructor<std::map<int, Request>> requests;
  return *requests;
}

void CancelRequest(int id) {
  Message message(Op::kCancel);
  message.Int(id);
  Post(message.Take());
  Requests().erase(id);
}

// Adds a request for `client`, which is dropped if the page goes.
int AddRequest(mojo::PendingAssociatedRemote<mojom::IDBFactoryClient> client) {
  const int id = NextId();
  Request& request = Requests()[id];
  request.client.Bind(std::move(client), Runner());
  request.client.set_disconnect_handler(base::BindOnce(&CancelRequest, id));
  return id;
}

void Fail(int id, mojom::IDBException code, const blink::String& message) {
  auto node = Requests().extract(id);
  if (!node.empty()) {
    node.mapped().client->Error(code, message);
  }
}

class Factory final : public mojom::IDBFactory {
 public:
  explicit Factory(const blink::String& origin) : origin_(origin) {}

  void GetDatabaseInfo(GetDatabaseInfoCallback callback) override {
    const int reply = AddReply(base::BindOnce(
        [](GetDatabaseInfoCallback callback, Reader* reader) {
          blink::Vector<mojom::IDBNameAndVersionPtr> found;
          const int64_t code = reader ? reader->Int() : 0;
          blink::String message = blink::g_empty_string;
          if (reader) {
            message = reader->String();
            for (uint32_t i = reader->Array(); i; --i) {
              CHECK_EQ(reader->Array(), 2u);
              const blink::String name = reader->String();
              found.push_back(
                  mojom::IDBNameAndVersion::New(name, reader->Int()));
            }
          }
          std::move(callback).Run(
              std::move(found),
              mojom::IDBError::New(ToException(code), message));
        },
        std::move(callback)));
    Message message(Op::kInfo);
    message.Int(reply);
    message.String(origin_);
    if (!Post(message.Take())) {
      auto node = Replies().extract(reply);
      std::move(node.mapped()).Run(nullptr);
    }
  }

  void Open(mojo::PendingAssociatedRemote<mojom::IDBFactoryClient> client,
            mojo::PendingAssociatedRemote<mojom::IDBDatabaseCallbacks>
                database_callbacks,
            const blink::String& name,
            int64_t version,
            mojo::PendingAssociatedReceiver<mojom::IDBTransaction>
                version_change_transaction_receiver,
            int64_t transaction_id,
            int32_t priority,
            bool request_shared_connection) override {
    const int id = AddRequest(std::move(client));
    Request& request = Requests()[id];
    request.callbacks = std::move(database_callbacks);
    request.version_change = std::move(version_change_transaction_receiver);
    request.connection_id = NextId();
    request.transaction_id = transaction_id;
    Message message(Op::kOpen);
    message.Int(id);
    message.String(origin_);
    message.String(name);
    message.Int(version);
    message.Int(request.connection_id);
    message.Int(transaction_id);
    if (!Post(message.Take())) {
      Fail(id, mojom::IDBException::kUnknownError, "There is no storage.");
    }
  }

  void DeleteDatabase(
      mojo::PendingAssociatedRemote<mojom::IDBFactoryClient> client,
      const blink::String& name,
      bool force_close) override {
    const int id = AddRequest(std::move(client));
    Message message(Op::kDelete);
    message.Int(id);
    message.String(origin_);
    message.String(name);
    if (!Post(message.Take())) {
      Fail(id, mojom::IDBException::kUnknownError, "There is no storage.");
    }
  }

 private:
  const blink::String origin_;
};

blink::IDBDatabaseMetadata ReadMetadata(Reader& reader) {
  blink::IDBDatabaseMetadata metadata;
  CHECK_EQ(reader.Array(), 4u);
  metadata.name = reader.String();
  metadata.version = reader.Int();
  metadata.max_object_store_id = reader.Int();
  // Values are stored as Blink serializes them: neither compressed nor, if
  // large, moved into blobs.
  metadata.is_sqlite = true;
  for (uint32_t stores = reader.Array(); stores; --stores) {
    CHECK_EQ(reader.Array(), 6u);
    scoped_refptr<blink::IDBObjectStoreMetadata> store =
        blink::IDBObjectStoreMetadata::Create();
    store->id = reader.Int();
    store->name = reader.String();
    store->key_path = reader.KeyPath();
    store->auto_increment = reader.Bool();
    store->max_index_id = reader.Int();
    for (uint32_t indexes = reader.Array(); indexes; --indexes) {
      CHECK_EQ(reader.Array(), 5u);
      scoped_refptr<blink::IDBIndexMetadata> index =
          blink::IDBIndexMetadata::Create();
      index->id = reader.Int();
      index->name = reader.String();
      index->key_path = reader.KeyPath();
      index->unique = reader.Bool();
      index->multi_entry = reader.Bool();
      store->indexes.insert(index->id, index);
    }
    metadata.object_stores.insert(store->id, store);
  }
  return metadata;
}

// Makes the connection of open request `request`, and returns the remote of
// its IDBDatabase with the receiver still to bind.
Connection* AddConnection(
    Request& request,
    mojo::PendingAssociatedRemote<mojom::IDBDatabase>& remote,
    mojo::PendingAssociatedReceiver<mojom::IDBDatabase>& receiver) {
  auto connection = std::make_unique<Connection>(request.connection_id,
                                                 std::move(request.callbacks));
  Connection* raw = connection.get();
  Connections()[request.connection_id] = std::move(connection);
  receiver = remote.InitWithNewEndpointAndPassReceiver();
  return raw;
}

// The connection was upgraded and the page was told; a page that closed it in
// answer is now heard from, and open() fails.
void FinishUpgrade(int id, blink::IDBDatabaseMetadata metadata) {
  auto it = Requests().find(id);
  if (it == Requests().end()) {
    return;
  }
  auto connection = Connections().find(it->second.connection_id);
  if (connection == Connections().end()) {
    Fail(id, mojom::IDBException::kAbortError, "The connection was closed.");
    return;
  }
  it->second.client->OpenSuccess(mojo::NullAssociatedRemote(), metadata);
  Requests().erase(id);
  connection->second->Opened();
}

Connection* FindConnection(int id) {
  auto it = Connections().find(id);
  return it == Connections().end() ? nullptr : it->second.get();
}

void HandleEvent(std::unique_ptr<uint8_t, base::FreeDeleter> data, int size) {
  // SAFETY: the host passes a buffer it allocated with this length.
  Reader reader(UNSAFE_BUFFERS(
      base::span<const uint8_t>(data.get(), static_cast<size_t>(size))));
  reader.Array();
  const Event event = static_cast<Event>(reader.Int());
  switch (event) {
    case Event::kReply:
    case Event::kAborted: {
      auto node = Replies().extract(static_cast<int>(reader.Int()));
      if (!node.empty()) {
        std::move(node.mapped())
            .Run(event == Event::kReply ? &reader : nullptr);
      }
      break;
    }
    case Event::kUpgrade: {
      auto it = Requests().find(static_cast<int>(reader.Int()));
      if (it == Requests().end()) {
        break;
      }
      Request& request = it->second;
      const int64_t old_version = reader.Int();
      const blink::IDBDatabaseMetadata metadata = ReadMetadata(reader);
      mojo::PendingAssociatedRemote<mojom::IDBDatabase> remote;
      mojo::PendingAssociatedReceiver<mojom::IDBDatabase> receiver;
      Connection* connection = AddConnection(request, remote, receiver);
      request.client->UpgradeNeeded(std::move(remote), old_version,
                                    mojom::IDBDataLoss::None,
                                    blink::g_empty_string, metadata);
      connection->Bind(std::move(receiver));
      connection->AddTransaction(request.transaction_id,
                                 std::move(request.version_change));
      connection->set_opening();
      break;
    }
    case Event::kOpened: {
      const int id = static_cast<int>(reader.Int());
      auto it = Requests().find(id);
      if (it == Requests().end()) {
        break;
      }
      Request& request = it->second;
      blink::IDBDatabaseMetadata metadata = ReadMetadata(reader);
      // Upgraded: the callbacks have moved to the connection.
      if (!request.callbacks) {
        // Two tasks from now, after what the page does about "complete".
        Runner()->PostTask(
            FROM_HERE,
            base::BindOnce(
                [](int id, blink::IDBDatabaseMetadata metadata) {
                  Runner()->PostTask(
                      FROM_HERE, base::BindOnce(&FinishUpgrade, id,
                                                std::move(metadata)));
                },
                id, std::move(metadata)));
        break;
      }
      mojo::PendingAssociatedRemote<mojom::IDBDatabase> remote;
      mojo::PendingAssociatedReceiver<mojom::IDBDatabase> receiver;
      Connection* connection = AddConnection(request, remote, receiver);
      request.client->OpenSuccess(std::move(remote), metadata);
      connection->Bind(std::move(receiver));
      Requests().erase(id);
      break;
    }
    case Event::kDeleted: {
      auto node = Requests().extract(static_cast<int>(reader.Int()));
      if (!node.empty()) {
        node.mapped().client->DeleteSuccess(reader.Int());
      }
      break;
    }
    case Event::kFailed: {
      const int id = static_cast<int>(reader.Int());
      const mojom::IDBException code = ToException(reader.Int());
      Fail(id, code, reader.String());
      break;
    }
    case Event::kBlocked: {
      auto it = Requests().find(static_cast<int>(reader.Int()));
      if (it != Requests().end()) {
        it->second.client->Blocked(reader.Int());
      }
      break;
    }
    case Event::kVersionChange:
      if (Connection* connection =
              FindConnection(static_cast<int>(reader.Int()))) {
        const int64_t old_version = reader.Int();
        connection->VersionChange(old_version, reader.Int());
      }
      break;
    case Event::kComplete:
      if (Connection* connection =
              FindConnection(static_cast<int>(reader.Int()))) {
        connection->callbacks()->Complete(reader.Int());
      }
      break;
    case Event::kAbort:
      if (Connection* connection =
              FindConnection(static_cast<int>(reader.Int()))) {
        const int64_t transaction_id = reader.Int();
        const mojom::IDBException code = ToException(reader.Int());
        connection->callbacks()->Abort(transaction_id, code, reader.String());
      }
      break;
    case Event::kClosed:
      if (Connection* connection =
              FindConnection(static_cast<int>(reader.Int()))) {
        connection->callbacks()->ForcedClose();
      }
      break;
  }
}

void BindFactory(const blink::String& origin,
                 mojo::PendingReceiver<mojom::IDBFactory> receiver) {
  mojo::MakeSelfOwnedReceiver(std::make_unique<Factory>(origin),
                              std::move(receiver), Runner());
}

}  // namespace

InterfaceBinder IndexedDbBinderFor(blink::ExecutionContext* context) {
  const blink::SecurityOrigin* origin = context->GetSecurityOrigin();
  return base::BindRepeating(
      [](const std::string& origin, mojo::GenericPendingReceiver& receiver) {
        auto factory = receiver.As<mojom::IDBFactory>();
        if (!factory || origin.empty() || !Runner()) {
          return false;
        }
        BindFactory(blink::String::FromUtf8(origin), std::move(factory));
        return true;
      },
      origin->IsOpaque() ? std::string() : origin->ToString().Utf8());
}

void ProvideIndexedDb(blink::LocalDOMWindow* window,
                      scoped_refptr<base::SingleThreadTaskRunner> task_runner) {
  if (window->GetSecurityOrigin()->IsOpaque()) {
    return;
  }
  Runner() = std::move(task_runner);
  // A factory takes one connector.
  using Windows =
      blink::GCedHeapHashSet<blink::WeakMember<blink::LocalDOMWindow>>;
  static base::NoDestructor<blink::Persistent<Windows>> provided(
      blink::MakeGarbageCollected<Windows>());
  if (!(*provided)->insert(window).is_new_entry) {
    return;
  }
  // The origin is the engine's own knowledge of the document: nothing the page
  // says can change whose databases it sees.
  blink::GlobalIndexedDB::indexedDB(*window)->SetRemoteConnector(
      blink::BindRepeating(
          &BindFactory, window->GetSecurityOrigin()->ToString()));
}

}  // namespace manganese

extern "C" {

// One event from the host, in a buffer for the engine to free.
EMSCRIPTEN_KEEPALIVE void manganese_idb_event(uint8_t* data, int size) {
  // Handled in a task of the engine's, not from within the host's callback.
  std::unique_ptr<uint8_t, base::FreeDeleter> owned(data);
  if (manganese::Runner()) {
    manganese::Runner()->PostTask(
        FROM_HERE, base::BindOnce(&manganese::HandleEvent, std::move(owned),
                                  size));
  }
}

}  // extern "C"
