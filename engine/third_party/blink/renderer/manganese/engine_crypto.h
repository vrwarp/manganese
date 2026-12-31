// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_ENGINE_CRYPTO_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_ENGINE_CRYPTO_H_

#include <optional>

#include "components/webcrypto/webcrypto_impl.h"

namespace manganese {

// WebCryptoImpl sends its slow operations (PBKDF2 and RSA key generation) to a
// thread of its own. There are no threads here, and their promises would never
// settle, so these overrides run them on the caller's.
class EngineCrypto final : public webcrypto::WebCryptoImpl {
 public:
  void GenerateKey(
      const blink::WebCryptoAlgorithm& algorithm,
      bool extractable,
      blink::WebCryptoKeyUsageMask usages,
      blink::WebCryptoResult result,
      scoped_refptr<base::SingleThreadTaskRunner> task_runner) override;
  void DeriveBits(
      const blink::WebCryptoAlgorithm& algorithm,
      const blink::WebCryptoKey& base_key,
      std::optional<unsigned int> length_bits,
      blink::WebCryptoResult result,
      scoped_refptr<base::SingleThreadTaskRunner> task_runner) override;
  void DeriveKey(
      const blink::WebCryptoAlgorithm& algorithm,
      const blink::WebCryptoKey& base_key,
      const blink::WebCryptoAlgorithm& import_algorithm,
      const blink::WebCryptoAlgorithm& key_length_algorithm,
      bool extractable,
      blink::WebCryptoKeyUsageMask usages,
      blink::WebCryptoResult result,
      scoped_refptr<base::SingleThreadTaskRunner> task_runner) override;
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_ENGINE_CRYPTO_H_
