// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What of the engine is not loaded until it is needed. See pieces.js, and
// tools/split/split.cc for who calls this.

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include <emscripten.h>

EM_JS(void, manganese_load_piece, (int number), { loadPiece(number); });
// The splitter puts functions of its own in the place of these: one puts the
// function that belongs there into a place of the table, and one says where this
// thread's g_missing is.
EM_JS(void, manganese_fill_place, (uint32_t place), {});
// The host has the thread's own for as long as the table, which a thread leaves to
// the next. None at first.
EM_JS(uint8_t*, manganese_own_missing, (), { return ownMissing ?? 0; });
EM_JS(void, manganese_keep_missing, (uint8_t* own), { lookForFunctions(own); });
EM_JS(void, manganese_look_at, (const uint8_t* missing), {});

namespace {

// A browser takes a few hundred bytes for each place of the function table that
// has one, in each thread. So there is nothing at first, and this says so, by what
// a pointer to the function is. Each thread has a copy, for what it has put there.
constexpr uint32_t kPlaces = 1 << 19;
constexpr uint32_t kPieces = 1 << 12;
uint8_t g_missing[kPlaces];
uint16_t g_piece_of[kPlaces];
uint32_t g_places;  // So many are in use.
constexpr uint16_t kNoPiece = 0xfffe;  // It is in the engine itself.
thread_local uint8_t* t_missing = nullptr;
thread_local uint8_t t_loaded[kPieces];

void* g_pieces;

}  // namespace

// What the host sets before anything else is called: 0 is where the pieces are, 1
// and 2 the two tables above, and 3 how much of them is in use.
extern "C" EMSCRIPTEN_KEEPALIVE void* manganese_pieces(int which) {
  return which == 0   ? static_cast<void*>(&g_pieces)
         : which == 1 ? static_cast<void*>(g_missing)
         : which == 2 ? static_cast<void*>(g_piece_of)
                      : static_cast<void*>(&g_places);
}

extern "C" EMSCRIPTEN_KEEPALIVE uint8_t* manganese_missing() {
  return g_missing;
}

// Where this thread looks.
extern "C" EMSCRIPTEN_KEEPALIVE uint8_t* manganese_look() {
  if (!t_missing) {
    t_missing = manganese_own_missing();
    if (!t_missing) {
      if (g_places) {
        t_missing = static_cast<uint8_t*>(malloc(g_places));
        memcpy(t_missing, g_missing, g_places);
      } else {
        t_missing = g_missing;  // The engine is whole.
      }
      manganese_keep_missing(t_missing);
    }
    manganese_look_at(t_missing);
  }
  return t_missing;
}

// Before a call of a function that is missing, maybe only in other threads.
extern "C" EMSCRIPTEN_KEEPALIVE void manganese_find_function(uint32_t pointer) {
  uint8_t* const missing = manganese_look();
  if (!missing[pointer]) {
    return;
  }
  const uint32_t piece = g_piece_of[pointer];
  if (piece == kNoPiece) {
    manganese_fill_place(pointer);
  } else if (!t_loaded[piece]) {
    manganese_load_piece(piece);
    t_loaded[piece] = 1;
  }
  missing[pointer] = 0;
}
