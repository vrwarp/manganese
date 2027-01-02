// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_BLOB_STORE_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_BLOB_STORE_H_

#include <stdint.h>

#include <optional>
#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/ref_counted.h"
#include "base/memory/scoped_refptr.h"
#include "base/task/single_thread_task_runner.h"
#include "url/gurl.h"

namespace mojo {
class GenericPendingReceiver;
}

namespace blink {
class BlobDataHandle;
class WebLocalFrame;
}

// Blobs, blob: URLs and the files the user chose, all held in memory: the part
// of a browser that the renderer's File API relies on.

namespace manganese {

using SharedBytes = scoped_refptr<base::RefCountedData<std::vector<uint8_t>>>;

struct BlobContents {
  std::string type;
  SharedBytes bytes;
};

// Serves BlobRegistry and FileSystemManager. `main_task_runner` is where every
// receiver lives.
void InitializeBlobStore(
    scoped_refptr<base::SingleThreadTaskRunner> main_task_runner);

// Gives the document that `frame` has just committed its blob: URL store. Call
// from WebLocalFrameClient::DidCommitNavigation(), before any of the
// document's scripts can run.
void ProvideBlobUrlStore(blink::WebLocalFrame* frame);

// Looks up a blob: URL without a fragment. The answer is nullopt for a URL
// that is unknown, and is never given before this returns.
// See interface_binder.h.
bool BindBlobUrlStoreForWorker(mojo::GenericPendingReceiver& receiver);

void ReadBlobUrl(const GURL& url,
                 base::OnceCallback<void(std::optional<BlobContents>)> callback);

// The same for the blob with this UUID, once all its bytes are there.
void ReadBlobByUuid(
    const std::string& uuid,
    base::OnceCallback<void(std::optional<BlobContents>)> callback);

// A blob of `type` holding `bytes`, ready to be read.
scoped_refptr<blink::BlobDataHandle> CreateBlob(const std::string& type,
                                                std::vector<uint8_t> bytes);

// Keeps a file the user chose until Blink makes a File of the returned URL,
// which ends in the file's name.
GURL AddChosenFile(const std::string& name,
                   const std::string& type,
                   std::vector<uint8_t> bytes);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_BLOB_STORE_H_
