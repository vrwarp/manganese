// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// V8's built-in functions as C++, which translate_builtins.py makes of their ARM
// code, and how V8's simulator enters them.

#ifndef MANGANESE_TRANSLATOR_TRANSLATED_CODE_H_
#define MANGANESE_TRANSLATOR_TRANSLATED_CODE_H_

#include <stddef.h>
#include <stdint.h>

#include <bit>
#include <iterator>

extern "C" const uint8_t v8_Default_embedded_blob_code_[];
extern "C" const uint32_t v8_Default_embedded_blob_code_size_;

namespace manganese::translated {

// The simulated machine: the beginning of V8's Simulator, which checks that it is.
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
extern int g_depth;

void Enable(bool on);

#if defined(MANGANESE_VERIFY_TRANSLATION)
// Runs translated code at `pc`, then has `step` carry out the same instructions
// one at a time from the same state, and aborts if they differ.
uint32_t RunVerified(State* state, uint32_t pc, void (*step)(void*), void* data);
#endif

inline Function Find(uint32_t pc) {
  const uint32_t offset =
      pc - static_cast<uint32_t>(
               reinterpret_cast<uintptr_t>(v8_Default_embedded_blob_code_));
  if (offset >= g_map_size) return nullptr;
  const uint16_t entry = g_map[offset / 4];
  return entry ? kEntries[entry - 1].function : nullptr;
}

// Runs translated code for as long as there is some at `pc`.
inline uint32_t Run(State* state, uint32_t pc) {
  while (Function function = Find(pc)) pc = function(state, pc);
  return pc;
}

// What the translated code is made of.

// Calls that nest. They use the browser's stack, and C++ is never called from
// them, so a few are safe: see shell/calls.js for how many there are in Safari.
inline constexpr int kMostDepth = 12;

inline uint32_t Call(Function function, State* state, uint32_t pc) {
  if (g_depth >= kMostDepth) return pc;
  ++g_depth;
  pc = function(state, pc);
  --g_depth;
  return pc;
}
inline uint32_t Jump(Function function, State* state, uint32_t pc) {
  return Call(function, state, pc);
}
inline uint32_t CallAny(State* state, uint32_t pc) {
  Function function = Find(pc);
  return function ? Call(function, state, pc) : pc;
}

template <typename T>
inline T Load(uint32_t at) {
  typedef T Unaligned __attribute__((aligned(1), may_alias));
  return *reinterpret_cast<const Unaligned*>(at);
}
#if defined(MANGANESE_VERIFY_TRANSLATION)
// What memory held before translated code wrote to it.
void LogStore(uint32_t at, size_t size);
#endif
template <typename T>
inline void Store(uint32_t at, T value) {
#if defined(MANGANESE_VERIFY_TRANSLATION)
  LogStore(at, sizeof(T));
#endif
  typedef T Unaligned __attribute__((aligned(1), may_alias));
  *reinterpret_cast<Unaligned*>(at) = value;
}

inline uint32_t Rotate(uint32_t value, int n) { return std::rotr(value, n); }
inline uint32_t CountZeros(uint32_t value) { return std::countl_zero(value); }

// Shifts by the low byte of a register: LSL, LSR, ASR and ROR.
template <int kind>
inline uint32_t ShiftBy(uint32_t value, uint32_t by) {
  by &= 255;
  if constexpr (kind == 0) return by < 32 ? value << by : 0;
  if constexpr (kind == 1) return by < 32 ? value >> by : 0;
  if constexpr (kind == 2) {
    return static_cast<uint32_t>(static_cast<int32_t>(value) >> (by < 32 ? by : 31));
  }
  return std::rotr(value, static_cast<int>(by & 31));
}
template <int kind>
inline bool CarryBy(uint32_t value, uint32_t by, bool carry) {
  by &= 255;
  if (by == 0) return carry;
  if constexpr (kind == 0) return by <= 32 && ((value >> (32 - by)) & 1);
  if constexpr (kind == 1) return by <= 32 && ((value >> (by - 1)) & 1);
  if constexpr (kind == 2) return (value >> (by < 32 ? by - 1 : 31)) & 1;
  return (value >> ((by - 1) & 31)) & 1;
}

template <typename T>
inline auto& Vfp(State* state, int i) {
  typedef T Unaligned __attribute__((aligned(4), may_alias));
  return reinterpret_cast<Unaligned*>(state->vfp)[i];
}

template <typename T>
inline void Compare(State* state, T a, T b) {
  // Nothing is less, equal or greater with a NaN.
  state->vfp_n = a < b;
  state->vfp_z = a == b;
  state->vfp_c = !(a < b);
  state->vfp_v = a != a || b != b;
}

#define R(i) state->registers[i]
// A register of the VFP, numbered as those of its size are.
#define VFP(type, i) Vfp<type>(state, i)
#define LOAD()                                                               \
  r0 = R(0), r1 = R(1), r2 = R(2), r3 = R(3), r4 = R(4), r5 = R(5),          \
  r6 = R(6), r7 = R(7), r8 = R(8), r9 = R(9), r10 = R(10), r11 = R(11),      \
  r12 = R(12), r13 = R(13), r14 = R(14)
#define BEGIN()                                                              \
  const uint32_t base = static_cast<uint32_t>(                               \
      reinterpret_cast<uintptr_t>(v8_Default_embedded_blob_code_));          \
  uint32_t r0, r1, r2, r3, r4, r5, r6, r7, r8, r9, r10, r11, r12, r13, r14;  \
  uint32_t fa = 0, fb = 0;                                                   \
  bool n = false, z = false, c = false, v = false;                           \
  LOAD()
#define STORE_FLAGS() state->n = n, state->z = z, state->c = c, state->v = v

}  // namespace manganese::translated

#endif  // MANGANESE_TRANSLATOR_TRANSLATED_CODE_H_
