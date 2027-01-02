// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// V8's built-in functions as C++, which translate_builtins.py makes of their ARM
// code, and how V8's simulator enters them.

#ifndef MANGANESE_TRANSLATOR_TRANSLATED_CODE_H_
#define MANGANESE_TRANSLATOR_TRANSLATED_CODE_H_

#include <stddef.h>
#include <stdint.h>

extern "C" const uint8_t v8_Default_embedded_blob_code_[];
extern "C" const uint32_t v8_Default_embedded_blob_code_size_;

namespace manganese::translated {

// The simulated machine: a part of V8's Simulator, which checks that it is.
struct State {
  uint32_t registers[16];
  bool n, z, c, v;
  // D0 to D31, of which the first half is S0 to S31 too.
  uint32_t vfp[64];
  bool vfp_n, vfp_z, vfp_c, vfp_v;
};

// Runs from `pc`, which is the function's start or behind a call in it, and
// returns where the simulated machine goes on.
using Function = uint32_t (*)(State* state, uint32_t pc);

struct Entry {
  uint32_t offset;  // In the embedded code.
  Function function;
};
extern const Entry kEntries[];
extern const size_t kEntryCount;

// What is translated, by the place in the embedded code: for each instruction
// the number of its entry and one, or zero.
extern uint16_t* g_map;
extern uint32_t g_map_size;  // In bytes of code. Zero while this is off.
// Of this thread: a page's web workers have one each, and a V8 of their own.
extern constinit thread_local int g_depth;

// Before there is a second thread.
void Enable(bool on);

inline Function Find(uint32_t pc) {
  const uint32_t offset =
      pc - static_cast<uint32_t>(
               reinterpret_cast<uintptr_t>(v8_Default_embedded_blob_code_));
  if (offset >= g_map_size) return nullptr;
  const uint16_t entry = g_map[offset / 4];
  return entry ? kEntries[entry - 1].function : nullptr;
}

// Runs translated code for as long as there is some at `pc`, and returns where
// there is none. In a build with manganese_verify_translation, has `step` carry
// out the same instructions one at a time, each from where the registers say, and
// says so if the results differ.
uint32_t Run(State* state, uint32_t pc, void (*step)(void*), void* data);

}  // namespace manganese::translated

#endif  // MANGANESE_TRANSLATOR_TRANSLATED_CODE_H_
