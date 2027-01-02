// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What of the engine is not loaded until it is needed. See pieces.js, and
// tools/split/split.cc for who calls this.

#include <stdint.h>

#include <emscripten.h>

EM_JS(void, manganese_load_piece, (int number), { loadPiece(number); });

namespace {

// A browser takes a few hundred bytes for each place of the function table that
// has one, in each thread. So where a function is that has not been loaded, there
// is nothing, and this says so, by what a pointer to the function is.
constexpr uint32_t kPlaces = 1 << 18;
constexpr uint32_t kPieces = 1 << 12;
uint8_t g_missing[kPlaces];
uint16_t g_piece_of[kPlaces];
thread_local uint8_t t_loaded[kPieces];

void* g_pieces;

}  // namespace

// What the host sets before anything else is called: 0 is where the pieces are, 1
// and 2 the two tables above. The splitter finds the address of the first in the
// function below, which has to be nothing but that.
extern "C" EMSCRIPTEN_KEEPALIVE void* manganese_pieces(int which) {
  return which == 0 ? static_cast<void*>(&g_pieces)
         : which == 1 ? static_cast<void*>(g_missing)
                      : static_cast<void*>(g_piece_of);
}

extern "C" EMSCRIPTEN_KEEPALIVE uint8_t* manganese_missing() {
  return g_missing;
}

// Before a call of a function that is missing, maybe only in other threads.
extern "C" EMSCRIPTEN_KEEPALIVE void manganese_find_function(uint32_t pointer) {
  const uint32_t piece = g_piece_of[pointer];
  if (!t_loaded[piece]) {
    manganese_load_piece(piece);
    t_loaded[piece] = 1;
  }
}
