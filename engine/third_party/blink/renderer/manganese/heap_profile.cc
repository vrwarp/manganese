// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// malloc() and its like, for two things:
//
// - They give null when there is no more memory. Not everybody looks, and in
//   WebAssembly nothing stops a write to address 0: it goes over the engine's own
//   data, and something else fails later in an odd way. So this stops at once,
//   where it happened. Of something large that is wanted null is still the answer,
//   as a page may ask for more than there is: new ArrayBuffer() then throws.
// - For finding out what holds memory: with manganese_heap_profile(1), notes for
//   one in every kInterval bytes from where they were asked for, until they are
//   freed. manganese_heap_profile(2) says what is left, the most first. Each
//   thread's are in it. Names are those of a build that has not been packed.

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <map>
#include <string>
#include <unordered_map>
#include <vector>

#include "base/compiler_specific.h"

EM_JS(void, manganese_js_out_of_memory, (size_t size), {
  throw new WebAssembly.RuntimeError("out of memory: " + (size >>> 0) + " bytes");
});
// Into `text`, which has room for `room` bytes.
EM_JS(void, manganese_js_callers, (char* text, int room), {
  const before = Error.stackTraceLimit;
  Error.stackTraceLimit = 40;
  const lines = new Error().stack.split("\n").slice(4);
  Error.stackTraceLimit = before;
  stringToUTF8(lines.map((line) => line.trim().slice(3, 110)).join(" < "), text, room);
});

extern "C" {
void* __real_malloc(size_t size);
void* __real_calloc(size_t count, size_t size);
void* __real_realloc(void* pointer, size_t size);
int __real_posix_memalign(void** pointer, size_t alignment, size_t size);
void __real_free(void* pointer);
}

namespace {

constexpr size_t kLarge = 4 * 1024 * 1024;
constexpr size_t kInterval = 64 * 1024;

std::atomic<bool> g_on = false;
std::atomic<size_t> g_until = kInterval;
constinit thread_local bool g_inside = false;
pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;

struct Notes {
  std::map<std::string, int> ids;
  std::vector<const std::string*> places;
  struct Note {
    int place;
    size_t size;
  };
  std::unordered_map<void*, Note> live;
};
Notes& All() {
  static Notes* const notes = new Notes;
  return *notes;
}

// Keeps the bookkeeping out of its own books.
class Inside {
 public:
  Inside() {
    g_inside = true;
    pthread_mutex_lock(&g_lock);
  }
  ~Inside() {
    pthread_mutex_unlock(&g_lock);
    g_inside = false;
  }
};

void Took(void* pointer, size_t size) {
  if (!g_on.load(std::memory_order_relaxed) || !pointer || g_inside) [[likely]] {
    return;
  }
  const size_t left = g_until.load(std::memory_order_relaxed);
  if (size < left) {
    g_until.store(left - size, std::memory_order_relaxed);
    return;
  }
  g_until.store(kInterval, std::memory_order_relaxed);
  Inside inside;
  static char text[6000];
  manganese_js_callers(text, sizeof(text));
  Notes& all = All();
  auto [it, added] =
      all.ids.try_emplace(text, static_cast<int>(all.places.size()));
  if (added) {
    all.places.push_back(&it->first);
  }
  all.live[pointer] = {it->second, std::max(size, kInterval)};
}
void Freed(void* pointer) {
  if (!g_on.load(std::memory_order_relaxed) || !pointer || g_inside) [[likely]] {
    return;
  }
  Inside inside;
  All().live.erase(pointer);
}

void* Checked(void* pointer, size_t size) {
  if (!pointer && size && size < kLarge) [[unlikely]] {
    manganese_js_out_of_memory(size);
  }
  Took(pointer, size);
  return pointer;
}

}  // namespace

extern "C" {

void* __wrap_malloc(size_t size) {
  return Checked(__real_malloc(size), size);
}
void* __wrap_calloc(size_t count, size_t size) {
  size_t all;
  return __builtin_mul_overflow(count, size, &all)
             ? nullptr
             : Checked(__real_calloc(count, size), all);
}
void* __wrap_realloc(void* pointer, size_t size) {
  void* moved = __real_realloc(pointer, size);
  if (moved) {
    Freed(pointer);
  }
  return Checked(moved, size);
}
int __wrap_posix_memalign(void** pointer, size_t alignment, size_t size) {
  const int error = __real_posix_memalign(pointer, alignment, size);
  if (!error) {
    Took(*pointer, size);
  }
  return error;
}
void __wrap_free(void* pointer) {
  Freed(pointer);
  __real_free(pointer);
}

// 1 begins, 0 ends, and 2 returns lines of "bytes times places".
EMSCRIPTEN_KEEPALIVE const char* manganese_heap_profile(int what) {
  if (what < 2) {
    g_on = what == 1;
    return "";
  }
  static std::string report;
  Inside inside;
  struct Sum {
    size_t size = 0;
    int count = 0;
  };
  std::map<int, Sum> sums;
  for (const auto& [pointer, note] : All().live) {
    sums[note.place].size += note.size;
    ++sums[note.place].count;
  }
  std::vector<std::pair<int, Sum>> order(sums.begin(), sums.end());
  std::ranges::sort(order, [](const auto& a, const auto& b) {
    return a.second.size > b.second.size;
  });
  report.clear();
  for (const auto& [place, sum] : order) {
    report += std::to_string(sum.size) + " " + std::to_string(sum.count) + " " +
              *All().places[static_cast<size_t>(place)] + "\n";
  }
  return report.c_str();
}

}  // extern "C"
