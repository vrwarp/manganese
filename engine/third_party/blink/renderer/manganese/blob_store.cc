// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/blob_store.h"

#include <emscripten/emscripten.h>
#include <emscripten/em_js.h>
#include <algorithm>
#include <limits>
#include <map>
#include <memory>
#include <set>
#include <utility>

#include "base/compiler_specific.h"
#include "base/memory/weak_ptr.h"
#include "base/containers/span.h"
#include "base/files/file.h"
#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/strings/escape.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "components/services/filesystem/public/mojom/types.mojom-blink.h"
#include "mojo/public/cpp/bindings/pending_associated_receiver.h"
#include "mojo/public/cpp/bindings/pending_associated_remote.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver_set.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/bindings/self_owned_associated_receiver.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "mojo/public/cpp/system/data_pipe.h"
#include "mojo/public/cpp/system/data_pipe_drainer.h"
#include "mojo/public/cpp/system/simple_watcher.h"
#include "net/base/net_errors.h"
#include "net/http/http_request_headers.h"
#include "services/network/public/mojom/data_pipe_getter.mojom-blink.h"
#include "services/network/public/mojom/url_loader.mojom-blink.h"
#include "services/network/public/mojom/url_loader_factory.mojom-blink.h"
#include "third_party/blink/public/common/thread_safe_browser_interface_broker_proxy.h"
#include "third_party/blink/public/mojom/blob/blob.mojom-blink.h"
#include "third_party/blink/public/mojom/blob/blob_registry.mojom-blink.h"
#include "third_party/blink/public/mojom/blob/blob_url_store.mojom-blink.h"
#include "third_party/blink/public/mojom/blob/data_element.mojom-blink.h"
#include "third_party/blink/public/mojom/filesystem/file_system.mojom-blink.h"
#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"
#include "third_party/blink/public/platform/platform.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/renderer/core/fileapi/public_url_manager.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/platform/blob/blob_data.h"
#include "third_party/blink/renderer/platform/mojo/heap_mojo_associated_remote.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "third_party/blink/renderer/platform/wtf/uuid.h"

// Large blobs that nothing uses, in the host's storage (blob-files.js).
EM_JS(void, manganese_js_blob_keep, (int number, const void* data, size_t size), {
  Module["host"]["keepBlob"](number, data >>> 0, size >>> 0);
});
EM_JS(void, manganese_js_blob_read, (int number), {
  Module["host"]["readBlob"](number);
});
EM_JS(void, manganese_js_blob_drop, (int number), {
  Module["host"]["dropBlob"](number);
});

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;
using network::mojom::blink::DataPipeGetter;

scoped_refptr<base::SingleThreadTaskRunner>& Runner() {
  static base::NoDestructor<scoped_refptr<base::SingleThreadTaskRunner>> runner;
  return *runner;
}

SharedBytes MakeBytes(std::vector<uint8_t> bytes) {
  return base::MakeRefCounted<base::RefCountedData<std::vector<uint8_t>>>(
      std::move(bytes));
}

std::vector<uint8_t> ToStd(const blink::Vector<uint8_t>& bytes) {
  const base::span<const uint8_t> span(bytes);
  return std::vector<uint8_t>(span.begin(), span.end());
}

// Writes a range of `bytes` into a data pipe as its reader makes room: the
// reader runs on this thread, so nothing here may wait for it. Deletes itself.
class PipeWriter {
 public:
  static void Start(SharedBytes bytes,
                    size_t offset,
                    size_t length,
                    mojo::ScopedDataPipeProducerHandle pipe,
                    base::OnceCallback<void(bool)> done) {
    if (!length) {
      std::move(done).Run(true);
      return;
    }
    new PipeWriter(std::move(bytes), offset, length, std::move(pipe),
                   std::move(done));
  }

 private:
  PipeWriter(SharedBytes bytes,
             size_t offset,
             size_t length,
             mojo::ScopedDataPipeProducerHandle pipe,
             base::OnceCallback<void(bool)> done)
      : bytes_(std::move(bytes)),
        offset_(offset),
        end_(offset + length),
        pipe_(std::move(pipe)),
        done_(std::move(done)),
        watcher_(FROM_HERE,
                 mojo::SimpleWatcher::ArmingPolicy::AUTOMATIC,
                 Runner()) {
    watcher_.Watch(
        pipe_.get(), MOJO_HANDLE_SIGNAL_WRITABLE,
        MOJO_WATCH_CONDITION_SATISFIED,
        base::BindRepeating(&PipeWriter::OnWritable, base::Unretained(this)));
  }

  void OnWritable(MojoResult result, const mojo::HandleSignalsState& state) {
    if (result != MOJO_RESULT_OK) {
      Finish(false);
      return;
    }
    while (offset_ < end_) {
      size_t written = 0;
      const MojoResult write_result = pipe_->WriteData(
          base::span(bytes_->data).subspan(offset_, end_ - offset_),
          MOJO_WRITE_DATA_FLAG_NONE, written);
      if (write_result == MOJO_RESULT_SHOULD_WAIT) {
        return;
      }
      if (write_result != MOJO_RESULT_OK) {
        Finish(false);
        return;
      }
      offset_ += written;
    }
    Finish(true);
  }

  void Finish(bool ok) {
    base::OnceCallback<void(bool)> done = std::move(done_);
    delete this;
    std::move(done).Run(ok);
  }

  const SharedBytes bytes_;
  size_t offset_;
  const size_t end_;
  mojo::ScopedDataPipeProducerHandle pipe_;
  base::OnceCallback<void(bool)> done_;
  mojo::SimpleWatcher watcher_;
};

void CompleteRead(mojo::Remote<mojom::BlobReaderClient> client,
                  uint64_t length,
                  bool ok) {
  if (client) {
    client->OnComplete(ok ? net::OK : net::ERR_ABORTED, ok ? length : 0);
  }
}

// One blob. Its bytes may take a while to arrive, from a BytesProvider or from
// other blobs whose receivers are not bound yet, so reads wait for them.
//
// Alive while anyone is connected to it or holds a reference.
class StoredBlob final : public base::RefCounted<StoredBlob>,
                         public mojom::Blob,
                         public DataPipeGetter {
 public:
  StoredBlob(const blink::String& uuid, const blink::String& content_type)
      : uuid_(uuid), content_type_(content_type) {
    All()[uuid_.Utf8()] = this;
    receivers_.set_disconnect_handler(base::BindRepeating(
        &StoredBlob::OnDisconnect, base::Unretained(this)));
    getters_.set_disconnect_handler(base::BindRepeating(
        &StoredBlob::OnDisconnect, base::Unretained(this)));
  }

  // A complete blob, as for a chosen file.
  void SetBytes(SharedBytes bytes) {
    bytes_ = std::move(bytes);
    ready_ = true;
    KeepIfUnused();
  }

  // Takes the content type of the first blob it is built from.
  void set_inherits_type() { inherits_type_ = true; }

  static StoredBlob* Find(const std::string& uuid) {
    auto it = All().find(uuid);
    return it == All().end() ? nullptr : it->second;
  }

  const blink::String& content_type() const { return content_type_; }
  const SharedBytes& bytes() const { return bytes_; }
  bool broken() const { return broken_; }
  size_t size() const { return bytes_ ? bytes_->data.size() : kept_size_; }

  void AddReceiver(mojo::PendingReceiver<mojom::Blob> receiver) {
    receivers_.Add(this, std::move(receiver), Runner());
    self_ = this;
  }

  void WhenReady(base::OnceClosure callback) {
    last_used_ = base::TimeTicks::Now();
    if (ready_) {
      std::move(callback).Run();
      return;
    }
    waiters_.push_back(std::move(callback));
    if (kept_size_ && !coming_) {
      coming_ = true;
      manganese_js_blob_read(number_);
    }
  }

  // The host has the bytes now, or could not.
  static void OnKept(int number, bool kept) {
    StoredBlob* const blob = FindKept(number);
    if (!blob || !blob->leaving_) {
      return;
    }
    blob->leaving_ = false;
    // Nobody used it in between, nor has it a part in another.
    if (kept && base::TimeTicks::Now() - blob->last_used_ >= kUnused &&
        blob->bytes_->HasOneRef()) {
      blob->kept_size_ = blob->bytes_->data.size();
      blob->bytes_ = nullptr;
      blob->ready_ = false;
    } else if (kept) {
      blob->KeepIfUnused();
    }
  }

  // They are back. No bytes: they are lost.
  static void OnBack(int number, base::span<const uint8_t> bytes) {
    StoredBlob* const blob = FindKept(number);
    if (!blob || !blob->coming_) {
      return;
    }
    scoped_refptr<StoredBlob> protect(blob);
    blob->coming_ = false;
    blob->broken_ |= bytes.size() != blob->kept_size_;
    blob->bytes_ =
        MakeBytes(std::vector<uint8_t>(bytes.begin(), bytes.end()));
    blob->kept_size_ = 0;
    blob->ready_ = true;
    blob->RunWaiters();
    blob->KeepIfUnused();
  }

  void Build(blink::Vector<mojom::DataElementPtr> elements) {
    parts_.resize(elements.size());
    got_.resize(elements.size());
    missing_ = elements.size();
    if (!missing_) {
      Finish();
      return;
    }
    for (blink::wtf_size_t i = 0; i < elements.size(); ++i) {
      mojom::DataElementPtr& element = elements[i];
      switch (element->which()) {
        case mojom::DataElement::Tag::kBytes: {
          auto& bytes = element->get_bytes();
          if (bytes->embedded_data &&
              bytes->embedded_data->size() == bytes->length) {
            std::vector<uint8_t> data = ToStd(*bytes->embedded_data);
            const size_t length = data.size();
            SetPart(i, MakeBytes(std::move(data)), 0, length);
            break;
          }
          mojo::Remote<mojom::BytesProvider> provider(std::move(bytes->data),
                                                      Runner());
          provider.set_disconnect_handler(base::BindOnce(
              &StoredBlob::OnSourceLost, base::WrapRefCounted(this), i));
          mojom::BytesProvider* proxy = provider.get();
          providers_.push_back(std::move(provider));
          proxy->RequestAsReply(base::BindOnce(&StoredBlob::OnBytes,
                                               base::WrapRefCounted(this), i));
          break;
        }
        case mojom::DataElement::Tag::kBlob: {
          auto& slice = element->get_blob();
          mojo::Remote<mojom::Blob> source(std::move(slice->blob), Runner());
          source.set_disconnect_handler(base::BindOnce(
              &StoredBlob::OnSourceLost, base::WrapRefCounted(this), i));
          mojom::Blob* proxy = source.get();
          sources_.push_back(std::move(source));
          proxy->GetInternalUUID(base::BindOnce(
              &StoredBlob::OnSource, base::WrapRefCounted(this), i,
              slice->offset, slice->length));
          break;
        }
        case mojom::DataElement::Tag::kFile:
          // There is no disk: chosen files are read through their own blobs.
          broken_ = true;
          SetPart(i, nullptr, 0, 0);
          break;
      }
    }
  }

  // mojom::Blob:
  void Clone(mojo::PendingReceiver<mojom::Blob> receiver) override {
    AddReceiver(std::move(receiver));
  }
  void AsDataPipeGetter(
      mojo::PendingReceiver<DataPipeGetter> receiver) override {
    getters_.Add(this, std::move(receiver), Runner());
    self_ = this;
  }
  void ReadAll(
      mojo::ScopedDataPipeProducerHandle pipe,
      mojo::PendingRemote<mojom::BlobReaderClient> client) override {
    ReadRange(0, std::numeric_limits<uint64_t>::max(), std::move(pipe),
              std::move(client));
  }
  void ReadRange(
      uint64_t offset,
      uint64_t length,
      mojo::ScopedDataPipeProducerHandle pipe,
      mojo::PendingRemote<mojom::BlobReaderClient> client) override {
    WhenReady(base::BindOnce(&StoredBlob::DoRead, base::WrapRefCounted(this),
                             offset, length, std::move(pipe),
                             std::move(client)));
  }
  // Blink loads blob: URLs through FetchLoader instead.
  void Load(mojo::PendingReceiver<network::mojom::blink::URLLoader> loader,
            const blink::String& request_method,
            const net::HttpRequestHeaders& headers,
            mojo::PendingRemote<network::mojom::blink::URLLoaderClient> client)
      override {}
  void ReadSideData(ReadSideDataCallback callback) override {
    std::move(callback).Run(std::nullopt);
  }
  // [Sync], so it cannot wait: File only asks of blobs whose size it was not
  // told.
  void CaptureSnapshot(CaptureSnapshotCallback callback) override {
    std::move(callback).Run(size(), std::nullopt);
  }
  void GetInternalUUID(GetInternalUUIDCallback callback) override {
    std::move(callback).Run(uuid_);
  }

  // network::mojom::DataPipeGetter:
  void Read(mojo::ScopedDataPipeProducerHandle pipe,
            DataPipeGetter::ReadCallback callback) override {
    WhenReady(base::BindOnce(&StoredBlob::DoUpload, base::WrapRefCounted(this),
                             std::move(pipe), std::move(callback)));
  }
  void Clone(mojo::PendingReceiver<DataPipeGetter> receiver) override {
    getters_.Add(this, std::move(receiver), Runner());
    self_ = this;
  }

 private:
  friend class base::RefCounted<StoredBlob>;

  struct Part {
    SharedBytes bytes;
    size_t offset = 0;
    size_t length = 0;
  };

  static std::map<std::string, StoredBlob*>& All() {
    static base::NoDestructor<std::map<std::string, StoredBlob*>> all;
    return *all;
  }

  ~StoredBlob() override {
    if (number_) {
      AllKept().erase(number_);
      manganese_js_blob_drop(number_);
    }
    auto it = All().find(uuid_.Utf8());
    if (it != All().end() && it->second == this) {
      All().erase(it);
    }
  }

  void OnDisconnect() {
    if (receivers_.empty() && getters_.empty() && self_) {
      // Not here: the set that is calling would be destroyed with this.
      Runner()->ReleaseSoon(FROM_HERE, std::move(self_));
    }
  }

  void OnBytes(blink::wtf_size_t index, const blink::Vector<uint8_t>& bytes) {
    std::vector<uint8_t> data = ToStd(bytes);
    const size_t length = data.size();
    SetPart(index, MakeBytes(std::move(data)), 0, length);
  }

  void OnSource(blink::wtf_size_t index,
                uint64_t offset,
                uint64_t length,
                const blink::String& uuid) {
    auto it = All().find(uuid.Utf8());
    if (it == All().end() || it->second == this) {
      broken_ = true;
      SetPart(index, nullptr, 0, 0);
      return;
    }
    scoped_refptr<StoredBlob> source(it->second);
    StoredBlob* raw = source.get();
    raw->WhenReady(base::BindOnce(&StoredBlob::OnSourceReady,
                                  base::WrapRefCounted(this), index,
                                  std::move(source), offset, length));
  }

  void OnSourceReady(blink::wtf_size_t index,
                     scoped_refptr<StoredBlob> source,
                     uint64_t offset,
                     uint64_t length) {
    if (inherits_type_) {
      content_type_ = source->content_type_;
    }
    broken_ |= source->broken_;
    const uint64_t size = source->size();
    const uint64_t start = std::min(offset, size);
    SetPart(index, source->bytes_, static_cast<size_t>(start),
            static_cast<size_t>(std::min(length, size - start)));
  }

  void OnSourceLost(blink::wtf_size_t index) {
    if (ready_ || got_[index]) {
      return;
    }
    broken_ = true;
    SetPart(index, nullptr, 0, 0);
  }

  void SetPart(blink::wtf_size_t index,
               SharedBytes bytes,
               size_t offset,
               size_t length) {
    if (ready_ || got_[index]) {
      return;
    }
    got_[index] = true;
    parts_[index] = {std::move(bytes), offset, length};
    if (!--missing_) {
      Finish();
    }
  }

  void Finish() {
    // The disconnect handlers and callbacks dropped here hold references.
    scoped_refptr<StoredBlob> protect(this);
    if (!broken_ && parts_.size() == 1 && parts_[0].bytes &&
        parts_[0].offset == 0 &&
        parts_[0].length == parts_[0].bytes->data.size()) {
      bytes_ = parts_[0].bytes;  // A whole blob or buffer: no need to copy.
    } else {
      std::vector<uint8_t> all;
      if (!broken_) {
        size_t total = 0;
        for (const Part& part : parts_) {
          total += part.length;
        }
        all.reserve(total);
        for (const Part& part : parts_) {
          if (!part.length) {
            continue;
          }
          const auto slice =
              base::span(part.bytes->data).subspan(part.offset, part.length);
          all.insert(all.end(), slice.begin(), slice.end());
        }
      }
      bytes_ = MakeBytes(std::move(all));
    }
    ready_ = true;
    parts_.clear();
    sources_.clear();
    providers_.clear();
    RunWaiters();
    KeepIfUnused();
  }

  void RunWaiters() {
    std::vector<base::OnceClosure> waiters = std::move(waiters_);
    waiters_.clear();
    for (base::OnceClosure& waiter : waiters) {
      std::move(waiter).Run();
    }
  }

  // A browser has large blobs on the disk. Here the host takes one that is not
  // used for a while, and brings it back when it is.
  void KeepIfUnused() {
    if (!bytes_ || broken_ || bytes_->data.size() < kLeastToKeep) {
      return;
    }
    Runner()->PostDelayedTask(FROM_HERE,
                              base::BindOnce(&StoredBlob::LookWhetherUnused,
                                             weak_factory_.GetWeakPtr()),
                              kUnused);
  }

  void LookWhetherUnused() {
    if (!bytes_ || leaving_) {
      return;
    }
    if (base::TimeTicks::Now() - last_used_ < kUnused ||
        !bytes_->HasOneRef()) {
      KeepIfUnused();
      return;
    }
    if (!number_) {
      static int last_number = 0;
      number_ = ++last_number;
      AllKept()[number_] = this;
    }
    leaving_ = true;
    manganese_js_blob_keep(number_, bytes_->data.data(), bytes_->data.size());
  }

  static constexpr size_t kLeastToKeep = 8 * 1024 * 1024;
  static constexpr base::TimeDelta kUnused = base::Seconds(15);

  static std::map<int, StoredBlob*>& AllKept() {
    static base::NoDestructor<std::map<int, StoredBlob*>> all;
    return *all;
  }
  static StoredBlob* FindKept(int number) {
    auto it = AllKept().find(number);
    return it == AllKept().end() ? nullptr : it->second;
  }

  void DoRead(uint64_t offset,
              uint64_t length,
              mojo::ScopedDataPipeProducerHandle pipe,
              mojo::PendingRemote<mojom::BlobReaderClient> pending_client) {
    mojo::Remote<mojom::BlobReaderClient> client;
    if (pending_client.is_valid()) {
      client.Bind(std::move(pending_client), Runner());
    }
    const uint64_t total = size();
    if (broken_ || offset > total) {
      if (client) {
        client->OnComplete(broken_ ? net::ERR_FILE_NOT_FOUND
                                   : net::ERR_REQUEST_RANGE_NOT_SATISFIABLE,
                           0);
      }
      return;
    }
    const uint64_t expected = std::min(length, total - offset);
    if (client) {
      client->OnCalculatedSize(total, expected);
    }
    PipeWriter::Start(
        bytes_, static_cast<size_t>(offset), static_cast<size_t>(expected),
        std::move(pipe),
        base::BindOnce(&CompleteRead, std::move(client), expected));
  }

  void DoUpload(mojo::ScopedDataPipeProducerHandle pipe,
                DataPipeGetter::ReadCallback callback) {
    if (broken_) {
      std::move(callback).Run(net::ERR_FILE_NOT_FOUND, 0);
      return;
    }
    std::move(callback).Run(net::OK, size());
    PipeWriter::Start(bytes_, 0, size(), std::move(pipe),
                      base::BindOnce([](bool ok) {}));
  }

  const blink::String uuid_;
  blink::String content_type_;
  SharedBytes bytes_;
  bool ready_ = false;
  bool broken_ = false;
  bool inherits_type_ = false;

  // With the host: its name there, once it was, and its size while it is.
  int number_ = 0;
  size_t kept_size_ = 0;
  bool leaving_ = false;
  bool coming_ = false;
  base::TimeTicks last_used_;

  std::vector<Part> parts_;
  std::vector<bool> got_;
  size_t missing_ = 0;
  std::vector<mojo::Remote<mojom::BytesProvider>> providers_;
  std::vector<mojo::Remote<mojom::Blob>> sources_;
  std::vector<base::OnceClosure> waiters_;

  mojo::ReceiverSet<mojom::Blob> receivers_;
  mojo::ReceiverSet<DataPipeGetter> getters_;
  scoped_refptr<StoredBlob> self_;
  base::WeakPtrFactory<StoredBlob> weak_factory_{this};
};

scoped_refptr<blink::BlobDataHandle> HandleFor(
    const blink::String& content_type,
    SharedBytes bytes) {
  const blink::String uuid = blink::CreateCanonicalUuidString();
  const uint64_t size = bytes->data.size();
  auto blob = base::MakeRefCounted<StoredBlob>(uuid, content_type);
  blob->SetBytes(std::move(bytes));
  mojo::PendingRemote<mojom::Blob> remote;
  blob->AddReceiver(remote.InitWithNewPipeAndPassReceiver());
  return blink::BlobDataHandle::Create(uuid, content_type, size,
                                       std::move(remote));
}

// Collects a response body that Blink wants as a blob. Deletes itself.
class StreamReader final : public mojo::DataPipeDrainer::Client {
 public:
  using Callback = mojom::BlobRegistry::RegisterFromStreamCallback;

  StreamReader(const blink::String& content_type,
               mojo::ScopedDataPipeConsumerHandle data,
               Callback callback)
      : content_type_(content_type),
        callback_(std::move(callback)),
        drainer_(this, std::move(data)) {}

  void OnDataAvailable(base::span<const uint8_t> data) override {
    bytes_.insert(bytes_.end(), data.begin(), data.end());
  }

  void OnDataComplete() override {
    std::move(callback_).Run(
        HandleFor(content_type_, MakeBytes(std::move(bytes_))));
    Runner()->DeleteSoon(FROM_HERE, this);
  }

 private:
  const blink::String content_type_;
  Callback callback_;
  std::vector<uint8_t> bytes_;
  mojo::DataPipeDrainer drainer_;
};

class BlobRegistry final : public mojom::BlobRegistry {
 public:
  // [Sync]: the reply cannot wait for the bytes.
  void Register(mojo::PendingReceiver<mojom::Blob> receiver,
                const blink::String& uuid,
                const blink::String& content_type,
                const blink::String& content_disposition,
                blink::Vector<mojom::DataElementPtr> elements,
                RegisterCallback callback) override {
    auto blob = base::MakeRefCounted<StoredBlob>(uuid, content_type);
    blob->AddReceiver(std::move(receiver));
    blob->Build(std::move(elements));
    std::move(callback).Run();
  }

  void RegisterFromStream(
      const blink::String& content_type,
      const blink::String& content_disposition,
      uint64_t length_hint,
      mojo::ScopedDataPipeConsumerHandle data,
      mojo::PendingAssociatedRemote<mojom::ProgressClient> progress_client,
      RegisterFromStreamCallback callback) override {
    new StreamReader(content_type, std::move(data), std::move(callback));
  }
};

std::map<std::string, scoped_refptr<StoredBlob>>& BlobUrls() {
  static base::NoDestructor<std::map<std::string, scoped_refptr<StoredBlob>>>
      urls;
  return *urls;
}

// One document's blob: URLs, which are revoked when it goes away.
class BlobUrlStore final : public mojom::BlobURLStore {
 public:
  ~BlobUrlStore() override {
    for (const std::string& url : urls_) {
      BlobUrls().erase(url);
    }
  }

  // [Sync]. `pending_blob` is connected only after this returns.
  void Register(mojo::PendingRemote<mojom::Blob> pending_blob,
                const blink::KURL& url,
                RegisterCallback callback) override {
    auto blob = base::MakeRefCounted<StoredBlob>(
        blink::CreateCanonicalUuidString(), blink::String(""));
    blob->set_inherits_type();
    blink::Vector<mojom::DataElementPtr> elements;
    elements.push_back(mojom::DataElement::NewBlob(mojom::DataElementBlob::New(
        std::move(pending_blob), 0, std::numeric_limits<uint64_t>::max())));
    blob->Build(std::move(elements));
    const std::string spec = GURL(url).spec();
    urls_.insert(spec);
    BlobUrls()[spec] = std::move(blob);
    std::move(callback).Run();
  }

  void Revoke(const blink::KURL& url) override {
    const std::string spec = GURL(url).spec();
    urls_.erase(spec);
    BlobUrls().erase(spec);
  }

  // FetchLoader looks URLs up itself, and there is no browser to hand a token.
  void ResolveAsURLLoaderFactory(
      const blink::KURL& url,
      mojo::PendingReceiver<network::mojom::blink::URLLoaderFactory> factory)
      override {}
  void ResolveAsBlobURLToken(
      const blink::KURL& url,
      mojo::PendingReceiver<mojom::BlobURLToken> token,
      bool is_top_level_navigation) override {}

 private:
  std::set<std::string> urls_;
};

struct ChosenFile {
  std::string type;
  SharedBytes bytes;
};

std::map<std::string, ChosenFile>& ChosenFiles() {
  static base::NoDestructor<std::map<std::string, ChosenFile>> files;
  return *files;
}

// A chosen file reaches Blink as a FileSystemFileInfo, whose File is told its
// size and time up front. A native path would have File::size() ask the blob
// with a [Sync] call before the blob's receiver is bound, which never returns.
// So all that is needed of a file system is RegisterBlob().
class FileSystemManager final : public mojom::FileSystemManager {
 public:
  using Error = base::File::Error;
  static constexpr Error kError = base::File::FILE_ERROR_FAILED;

  void RegisterBlob(const blink::String& content_type,
                    const blink::KURL& url,
                    uint64_t length,
                    std::optional<base::Time> expected_modification_time,
                    RegisterBlobCallback callback) override {
    blink::String type = content_type;
    SharedBytes bytes;
    auto it = ChosenFiles().find(GURL(url).spec());
    if (it != ChosenFiles().end()) {
      // The host's type, which knows the file better than its extension.
      if (!it->second.type.empty()) {
        type = blink::String::FromUtf8(it->second.type);
      }
      bytes = std::move(it->second.bytes);
      ChosenFiles().erase(it);
    } else {
      bytes = MakeBytes({});
    }
    std::move(callback).Run(HandleFor(type, std::move(bytes)));
  }

  // The rest of the File System API is not offered.
  void Open(mojom::FileSystemType type, OpenCallback callback) override {
    std::move(callback).Run(blink::String(""), blink::KURL(), kError);
  }
  void ResolveURL(const blink::KURL& url,
                  ResolveURLCallback callback) override {
    std::move(callback).Run(
        mojom::FileSystemInfo::New(blink::String(""), blink::KURL(),
                                   mojom::FileSystemType::kTemporary),
        base::FilePath(), false, kError);
  }
  void Move(const blink::KURL& source,
            const blink::KURL& destination,
            MoveCallback callback) override {
    std::move(callback).Run(kError);
  }
  void Copy(const blink::KURL& source,
            const blink::KURL& destination,
            CopyCallback callback) override {
    std::move(callback).Run(kError);
  }
  void Remove(const blink::KURL& path,
              bool recursive,
              RemoveCallback callback) override {
    std::move(callback).Run(kError);
  }
  void ReadMetadata(const blink::KURL& path,
                    ReadMetadataCallback callback) override {
    std::move(callback).Run(base::File::Info(), kError);
  }
  void Create(const blink::KURL& path,
              bool exclusive,
              bool is_directory,
              bool recursive,
              CreateCallback callback) override {
    std::move(callback).Run(kError);
  }
  void Exists(const blink::KURL& path,
              bool is_directory,
              ExistsCallback callback) override {
    std::move(callback).Run(kError);
  }
  void ReadDirectory(const blink::KURL& path,
                     mojo::PendingRemote<mojom::FileSystemOperationListener>
                         listener) override {
    mojo::Remote<mojom::FileSystemOperationListener>(std::move(listener))
        ->ErrorOccurred(kError);
  }
  void ReadDirectorySync(const blink::KURL& path,
                         ReadDirectorySyncCallback callback) override {
    std::move(callback).Run({}, kError);
  }
  void Write(const blink::KURL& path,
             mojo::PendingRemote<mojom::Blob> blob,
             int64_t position,
             mojo::PendingReceiver<mojom::FileSystemCancellableOperation>
                 operation,
             mojo::PendingRemote<mojom::FileSystemOperationListener> listener)
      override {
    mojo::Remote<mojom::FileSystemOperationListener>(std::move(listener))
        ->ErrorOccurred(kError);
  }
  void WriteSync(const blink::KURL& path,
                 mojo::PendingRemote<mojom::Blob> blob,
                 int64_t position,
                 WriteSyncCallback callback) override {
    std::move(callback).Run(0, kError);
  }
  void Truncate(const blink::KURL& path,
                int64_t length,
                mojo::PendingReceiver<mojom::FileSystemCancellableOperation>
                    operation,
                TruncateCallback callback) override {
    std::move(callback).Run(kError);
  }
  void TruncateSync(const blink::KURL& path,
                    int64_t length,
                    TruncateSyncCallback callback) override {
    std::move(callback).Run(kError);
  }
  void CreateSnapshotFile(const blink::KURL& path,
                          CreateSnapshotFileCallback callback) override {
    std::move(callback).Run(base::File::Info(), base::FilePath(), kError,
                            mojo::NullRemote());
  }
  void GetPlatformPath(const blink::KURL& path,
                       GetPlatformPathCallback callback) override {
    std::move(callback).Run(base::FilePath());
  }
};

// Both are called with [Sync] methods right after they are requested, so they
// must be bound here and now.
void BindBlobRegistry(mojo::ScopedMessagePipeHandle pipe) {
  if (!Runner()->BelongsToCurrentThread()) {
    // From a worker, which can wait for this thread's answers.
    Runner()->PostTask(FROM_HERE,
                       base::BindOnce(&BindBlobRegistry, std::move(pipe)));
    return;
  }
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<BlobRegistry>(),
      mojo::PendingReceiver<mojom::BlobRegistry>(std::move(pipe)), Runner());
}

void BindFileSystemManager(mojo::ScopedMessagePipeHandle pipe) {
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<FileSystemManager>(),
      mojo::PendingReceiver<mojom::FileSystemManager>(std::move(pipe)),
      Runner());
}

void AnswerBlobUrl(
    scoped_refptr<StoredBlob> blob,
    base::OnceCallback<void(std::optional<BlobContents>)> callback) {
  std::optional<BlobContents> contents;
  if (blob && !blob->broken()) {
    contents = BlobContents{blob->content_type().Utf8(), blob->bytes()};
  }
  std::move(callback).Run(std::move(contents));
}

void AnswerWhenReady(
    scoped_refptr<StoredBlob> blob,
    base::OnceCallback<void(std::optional<BlobContents>)> callback) {
  if (!blob) {
    std::move(callback).Run(std::nullopt);
    return;
  }
  StoredBlob* raw = blob.get();
  raw->WhenReady(
      base::BindOnce(&AnswerBlobUrl, std::move(blob), std::move(callback)));
}

}  // namespace

void InitializeBlobStore(
    scoped_refptr<base::SingleThreadTaskRunner> main_task_runner) {
  Runner() = std::move(main_task_runner);
  blink::Platform::Current()->GetBrowserInterfaceBroker()->SetBinderForTesting(
      mojom::BlobRegistry::Name_, base::BindRepeating(&BindBlobRegistry));
  blink::GetEmptyBrowserInterfaceBroker().SetBinderForTesting(
      mojom::FileSystemManager::Name_,
      base::BindRepeating(&BindFileSystemManager));
}

void ProvideBlobUrlStore(blink::WebLocalFrame* frame) {
  blink::LocalFrame* local_frame =
      blink::To<blink::WebLocalFrameImpl>(frame)->GetFrame();
  blink::LocalDOMWindow* window =
      local_frame ? local_frame->DomWindow() : nullptr;
  if (!window) {
    return;
  }
  // Blink asks for the store as a navigation-associated interface, which would
  // be bound only after a task, and Register() is [Sync]. Hand the window a
  // remote whose other end is already bound instead.
  blink::HeapMojoAssociatedRemote<mojom::BlobURLStore> remote(window);
  mojo::MakeSelfOwnedAssociatedReceiver(
      std::make_unique<BlobUrlStore>(),
      remote.BindNewEndpointAndPassDedicatedReceiver(), Runner());
  window->GetPublicURLManager().SetURLStoreForTesting(std::move(remote));
}

bool BindBlobUrlStoreForWorker(mojo::GenericPendingReceiver& receiver) {
  auto store = receiver.As<mojom::BlobURLStore>();
  if (!store) {
    return false;
  }
  mojo::MakeSelfOwnedReceiver(std::make_unique<BlobUrlStore>(),
                              std::move(store), Runner());
  return true;
}

void ReadBlobUrl(
    const GURL& url,
    base::OnceCallback<void(std::optional<BlobContents>)> callback) {
  // Looked up now, and holding on to the blob: the script may revoke the URL as
  // soon as this returns. Answered in a later task, as the network would.
  auto it = BlobUrls().find(url.spec());
  Runner()->PostTask(
      FROM_HERE,
      base::BindOnce(&AnswerWhenReady,
                     it == BlobUrls().end() ? nullptr : it->second,
                     std::move(callback)));
}

void ReadBlobByUuid(
    const std::string& uuid,
    base::OnceCallback<void(std::optional<BlobContents>)> callback) {
  AnswerWhenReady(base::WrapRefCounted(StoredBlob::Find(uuid)),
                  std::move(callback));
}

scoped_refptr<blink::BlobDataHandle> CreateBlob(const std::string& type,
                                                std::vector<uint8_t> bytes) {
  return HandleFor(blink::String::FromUtf8(type), MakeBytes(std::move(bytes)));
}

GURL AddChosenFile(const std::string& name,
                   const std::string& type,
                   std::vector<uint8_t> bytes) {
  static int next_id = 0;
  const GURL url("file:///chosen/" + base::NumberToString(++next_id) + "/" +
                 base::EscapePath(name));
  ChosenFiles()[url.spec()] = {type, MakeBytes(std::move(bytes))};
  return url;
}

void OnBlobKept(int number, bool kept) {
  StoredBlob::OnKept(number, kept);
}

void OnBlobBack(int number, base::span<const uint8_t> bytes) {
  StoredBlob::OnBack(number, bytes);
}

}  // namespace manganese

extern "C" {

EMSCRIPTEN_KEEPALIVE void manganese_blob_kept(int number, int kept) {
  manganese::OnBlobKept(number, kept);
}

EMSCRIPTEN_KEEPALIVE void manganese_blob_back(int number,
                                              const uint8_t* data,
                                              size_t size) {
  // SAFETY: the host passes a buffer that it allocated with this size.
  manganese::OnBlobBack(number, UNSAFE_BUFFERS(base::span(data, size)));
}

}  // extern "C"
