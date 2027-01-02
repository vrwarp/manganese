// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/code_cache.h"

#include <emscripten/emscripten.h>

#include <memory>
#include <utility>

#include "base/time/time.h"
#include "components/persistent_cache/pending_backend.h"
#include "mojo/public/cpp/base/big_buffer.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/mojom/loader/code_cache.mojom-blink.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"

// `kept` is the number by which the host knows the script. No bytes: what it has
// is of no use.
EM_JS(void, manganese_js_keep_code, (double kept, const void* data, size_t size), {
  Module["host"]["keepCode"](
      kept, HEAPU8.slice(data >>> 0, (data >>> 0) + (size >>> 0)));
});

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;

class CodeCacheHost final : public mojom::CodeCacheHost {
 public:
  void DidGenerateCacheableMetadata(mojom::CodeCacheType type,
                                    const blink::KURL&,
                                    base::Time response_time,
                                    mojo_base::BigBuffer data) override {
    if (type == mojom::CodeCacheType::kJavascript && !response_time.is_null()) {
      manganese_js_keep_code(response_time.InMillisecondsFSinceUnixEpoch(),
                             data.data(), data.size());
    }
  }
  void GetPendingBackend(mojom::CodeCacheType,
                         GetPendingBackendCallback callback) override {
    std::move(callback).Run({});
  }
  void DidGenerateSourceKeyedCacheableMetadata(
      const blink::Vector<uint8_t>&,
      mojo_base::BigBuffer) override {}
  void FetchCachedCode(mojom::CodeCacheType,
                       const blink::KURL&,
                       FetchCachedCodeCallback callback) override {
    std::move(callback).Run(base::Time(), mojo_base::BigBuffer());
  }
  // V8 refused it. The next that it makes takes its place.
  void ClearCodeCacheEntry(mojom::CodeCacheType, const blink::KURL&) override {}
  void DidGenerateCacheableMetadataInCacheStorage(
      const blink::KURL&,
      base::Time,
      mojo_base::BigBuffer,
      const blink::String&) override {}
};

}  // namespace

void BindCodeCacheHost(mojo::PendingReceiver<mojom::CodeCacheHost> receiver) {
  mojo::MakeSelfOwnedReceiver(std::make_unique<CodeCacheHost>(),
                              std::move(receiver));
}

}  // namespace manganese
