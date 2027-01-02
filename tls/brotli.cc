// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Unpacks Brotli (RFC 7932), which the browsers' DecompressionStream does not do
// everywhere, by the decoder in Chromium's tree. shell/http.js calls this.

#include <brotli/decode.h>
#include <emscripten.h>
#include <stdint.h>

extern "C" {

EMSCRIPTEN_KEEPALIVE BrotliDecoderState* brotli_open() {
  return BrotliDecoderCreateInstance(nullptr, nullptr, nullptr);
}

EMSCRIPTEN_KEEPALIVE void brotli_close(BrotliDecoderState* state) {
  BrotliDecoderDestroyInstance(state);
}

// Takes the next bytes, and moves `data` and `length` past what it has used. What
// comes of them is to be asked for with brotli_take() until that is empty. -1 if
// they are broken, 0 if it wants more, 1 if they were the last, and 2 if it has to
// be called again once the output is taken.
EMSCRIPTEN_KEEPALIVE int brotli_give(BrotliDecoderState* state,
                                     const uint8_t** data,
                                     size_t* length) {
  size_t room = 0;
  switch (BrotliDecoderDecompressStream(state, length, data, &room, nullptr,
                                        nullptr)) {
    case BROTLI_DECODER_RESULT_ERROR:
      return -1;
    case BROTLI_DECODER_RESULT_SUCCESS:
      return 1;
    case BROTLI_DECODER_RESULT_NEEDS_MORE_OUTPUT:
      return 2;
    default:
      return 0;
  }
}

// Bytes that were unpacked, good until the next call, and how many.
EMSCRIPTEN_KEEPALIVE const uint8_t* brotli_take(BrotliDecoderState* state,
                                                size_t* length) {
  *length = 0;
  return BrotliDecoderTakeOutput(state, length);
}

}  // extern "C"
