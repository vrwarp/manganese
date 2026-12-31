// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/engine_crypto.h"

#include <stdint.h>

#include <utility>
#include <vector>

#include "components/webcrypto/algorithm_dispatch.h"
#include "components/webcrypto/generate_key_result.h"
#include "components/webcrypto/status.h"
#include "third_party/blink/public/platform/web_string.h"

namespace manganese {

namespace {

void CompleteWithError(const webcrypto::Status& status,
                       blink::WebCryptoResult& result) {
  result.CompleteWithError(status.error_type(),
                           blink::WebString::FromUtf8(status.error_details()));
}

}  // namespace

void EngineCrypto::GenerateKey(
    const blink::WebCryptoAlgorithm& algorithm,
    bool extractable,
    blink::WebCryptoKeyUsageMask usages,
    blink::WebCryptoResult result,
    scoped_refptr<base::SingleThreadTaskRunner> task_runner) {
  if (result.Cancelled()) {
    return;
  }
  webcrypto::GenerateKeyResult key;
  const webcrypto::Status status =
      webcrypto::GenerateKey(algorithm, extractable, usages, &key);
  if (status.IsError()) {
    CompleteWithError(status, result);
  } else {
    key.Complete(&result);
  }
}

void EngineCrypto::DeriveBits(
    const blink::WebCryptoAlgorithm& algorithm,
    const blink::WebCryptoKey& base_key,
    std::optional<unsigned int> length_bits,
    blink::WebCryptoResult result,
    scoped_refptr<base::SingleThreadTaskRunner> task_runner) {
  if (result.Cancelled()) {
    return;
  }
  std::vector<uint8_t> bytes;
  const webcrypto::Status status =
      webcrypto::DeriveBits(algorithm, base_key, length_bits, &bytes);
  if (status.IsError()) {
    CompleteWithError(status, result);
  } else {
    result.CompleteWithBuffer(bytes);
  }
}

void EngineCrypto::DeriveKey(
    const blink::WebCryptoAlgorithm& algorithm,
    const blink::WebCryptoKey& base_key,
    const blink::WebCryptoAlgorithm& import_algorithm,
    const blink::WebCryptoAlgorithm& key_length_algorithm,
    bool extractable,
    blink::WebCryptoKeyUsageMask usages,
    blink::WebCryptoResult result,
    scoped_refptr<base::SingleThreadTaskRunner> task_runner) {
  if (result.Cancelled()) {
    return;
  }
  blink::WebCryptoKey key;
  const webcrypto::Status status = webcrypto::DeriveKey(
      algorithm, base_key, import_algorithm, key_length_algorithm, extractable,
      usages, &key);
  if (status.IsError()) {
    CompleteWithError(status, result);
  } else {
    result.CompleteWithKey(key);
  }
}

}  // namespace manganese
