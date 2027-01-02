// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "manganese/translator/translated-code.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <vector>

namespace manganese::translated {

uint16_t* g_map = nullptr;
uint32_t g_map_size = 0;
constinit thread_local int g_depth = 0;

void Enable(bool on) {
  const uint32_t code_size = v8_Default_embedded_blob_code_size_;
  if (!on) {
    g_map_size = 0;
    return;
  }
  if (!g_map) {
    // One for each instruction, 1.1 MB, of which few are not zero.
    g_map = static_cast<uint16_t*>(calloc(code_size / 4 + 1, sizeof(uint16_t)));
    if (!g_map || kEntryCount > UINT16_MAX - 1) return;
    for (size_t i = 0; i < kEntryCount; ++i) {
      g_map[kEntries[i].offset / 4] = static_cast<uint16_t>(i + 1);
    }
  }
  g_map_size = code_size;
}

#if defined(MANGANESE_VERIFY_TRANSLATION)
namespace {
struct Written {
  uint32_t at;
  uint8_t size;
  uint64_t before, after;
};
std::vector<Written>& Log() {
  static thread_local std::vector<Written> log;
  return log;
}
uint64_t Peek(uint32_t at, size_t size) {
  uint64_t value = 0;
  memcpy(&value, reinterpret_cast<const void*>(at), size);
  return value;
}
}  // namespace

void LogStore(uint32_t at, size_t size) {
  if (Log().size() > 5'000'000) {
    fprintf(stderr, "FATAL: translated code does not end\n");
    abort();
  }
  Log().push_back({at, static_cast<uint8_t>(size), Peek(at, size), 0});
}

uint32_t Run(State* state, uint32_t pc, void (*step)(void*), void* data) {
  static thread_local uint64_t runs = 0;
  while (Function function = Find(pc)) {
    std::vector<Written>& log = Log();
    log.clear();
    const State before = *state;
    const uint32_t left_at = function(state, pc);
    const State after = *state;
    for (Written& one : log) one.after = Peek(one.at, one.size);
    for (size_t i = log.size(); i-- > 0;) {
      memcpy(reinterpret_cast<void*>(log[i].at), &log[i].before, log[i].size);
    }
    *state = before;
    state->registers[15] = pc;
    const char* wrong = "does not get there";
    int where = 0;
    for (int steps = 0; steps < 5'000'000; ++steps) {
      if (steps && state->registers[15] == left_at) {
        // The same address may come by earlier: in another round of a loop, or
        // another call of a function. So this goes on until all is equal, or the
        // simulator leaves the embedded code, which translated code does not.
        wrong = nullptr;
        for (int i = 0; i < 15 && !wrong; ++i) {
          if (state->registers[i] != after.registers[i]) wrong = "register", where = i;
        }
        for (int i = 0; i < 64 && !wrong; ++i) {
          if (state->vfp[i] != after.vfp[i]) wrong = "VFP register", where = i;
        }
        for (const Written& one : log) {
          if (!wrong && Peek(one.at, one.size) != one.after) {
            wrong = "memory", where = static_cast<int>(one.at);
          }
        }
        if (!wrong) break;
      }
      if (state->registers[15] -
              static_cast<uint32_t>(reinterpret_cast<uintptr_t>(
                  v8_Default_embedded_blob_code_)) >= g_map_size) {
        wrong = "leaves for another place";
        where = static_cast<int>(state->registers[15]);
        break;
      }
      step(data);
    }
    if (wrong) {
      fprintf(stderr, "FATAL: translation at %u of the embedded code, left at %x: "
              "%s %d differs; started after %llu good runs\n",
              pc - static_cast<uint32_t>(reinterpret_cast<uintptr_t>(
                       v8_Default_embedded_blob_code_)),
              left_at, wrong, where, static_cast<unsigned long long>(runs));
      for (int i = 0; i < 16; ++i) {
        fprintf(stderr, "FATAL r%d: %08x translated, %08x simulated, %08x before\n", i,
                after.registers[i], state->registers[i], before.registers[i]);
      }
      // Goes on with what the simulator has, where that came to the same place.
      static int reported = 0;
      if (++reported == 5 || state->registers[15] != left_at) abort();
    }
    if (++runs % 5'000'000 == 0) {
      fprintf(stderr, "Verified %llu runs\n", static_cast<unsigned long long>(runs));
    }
    pc = left_at;
  }
  return pc;
}
#else
uint32_t Run(State* state, uint32_t pc, void (*step)(void*), void* data) {
  while (Function function = Find(pc)) pc = function(state, pc);
  return pc;
}
#endif  // MANGANESE_VERIFY_TRANSLATION

}  // namespace manganese::translated
