// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// malloc() and the like, for everything in the engine. Large blocks (pictures,
// files, arrays) come from the pool that the pages of V8's and Blink's heaps are
// from, so that what one of them gave back is of use to the others: memory that
// was once taken cannot be returned. The rest is Emscripten's.

#include <errno.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include <algorithm>

#include "partition_alloc/manganese_page_pool.h"

extern "C" {
void* emscripten_builtin_malloc(size_t size);
void* emscripten_builtin_calloc(size_t count, size_t size);
void* emscripten_builtin_realloc(void* block, size_t size);
void* emscripten_builtin_memalign(size_t alignment, size_t size);
void emscripten_builtin_free(void* block);
}

namespace {

static_assert(sizeof(size_t) == 4);

// The pool deals in units of 64 KB, so that less would waste much.
constexpr size_t kLarge = 512 * 1024;

auto& Pool() {
  return partition_alloc::internal::g_manganese_page_pool;
}

// How much fits into one of Emscripten's blocks. It keeps that to itself: the
// word before a block is its size with that word, and three bits of state.
size_t SizeOfSmall(const void* block) {
  size_t head;
  memcpy(&head, static_cast<const char*>(block) - sizeof(head), sizeof(head));
  return (head & ~size_t{7}) - sizeof(head);
}

// A thread keeps some of the small blocks that it gave back, as Emscripten's
// malloc() takes a lock each time, and texts come and go all the time.
//
// By how much fits: 12 bytes and every 8 more, which is what its blocks have.
constexpr size_t kCached = 508;
constexpr size_t kClasses = (kCached - 12) / 8 + 1;
constexpr int kOfEach = 64;
struct Cache {
  void* first[kClasses];
  uint8_t count[kClasses];
  enum { kNew, kUsed, kGone } state;
};
constinit thread_local Cache t_cache = {};

// Gives them back when the thread ends.
struct CacheEnd {
  ~CacheEnd() {
    t_cache.state = Cache::kGone;
    for (void* block : t_cache.first) {
      while (block) {
        void* const next = *static_cast<void**>(block);
        emscripten_builtin_free(block);
        block = next;
      }
    }
  }
  void Touch() {}
};
thread_local CacheEnd t_cache_end;

inline size_t ClassOf(size_t size) {
  return size <= 12 ? 0 : (size - 12 + 7) / 8;
}

inline void* TakeCached(size_t size) {
  const size_t of = ClassOf(size);
  void* const block = t_cache.first[of];
  if (block) {
    t_cache.first[of] = *static_cast<void**>(block);
    --t_cache.count[of];
  }
  return block;
}

inline bool KeepCached(void* block) {
  const size_t fits = SizeOfSmall(block);
  if (fits > kCached) {
    return false;
  }
  const size_t of = (fits - 12) / 8;
  if (t_cache.count[of] >= kOfEach || t_cache.state != Cache::kUsed) {
    if (t_cache.state != Cache::kNew) {
      return false;
    }
    t_cache.state = Cache::kUsed;
    t_cache_end.Touch();
  }
  *static_cast<void**>(block) = t_cache.first[of];
  t_cache.first[of] = block;
  ++t_cache.count[of];
  return true;
}

void* Large(size_t size, size_t alignment, bool zero) {
  void* const block = size <= PTRDIFF_MAX ? Pool().Allocate(size, alignment, zero)
                                          : nullptr;
  if (!block) {
    errno = ENOMEM;
  }
  return block;
}

}  // namespace

extern "C" {

void* malloc(size_t size) {
  if (size <= kCached) {
    if (void* const block = TakeCached(size)) {
      return block;
    }
  }
  return size < kLarge ? emscripten_builtin_malloc(size) : Large(size, 1, false);
}

void* calloc(size_t count, size_t size) {
  size_t all;
  if (__builtin_mul_overflow(count, size, &all)) {
    errno = ENOMEM;
    return nullptr;
  }
  return all < kLarge ? emscripten_builtin_calloc(1, all) : Large(all, 1, true);
}

void free(void* block) {
  if (!block) {
    return;
  }
  if (Pool().Owns(block)) {
    Pool().Free(block);
  } else if (!KeepCached(block)) {
    emscripten_builtin_free(block);
  }
}

void* realloc(void* block, size_t size) {
  const size_t held = Pool().SizeOf(block);
  if (!held && size < kLarge) {
    return emscripten_builtin_realloc(block, size);
  }
  if (held && size <= held && size >= held / 2) {
    return block;
  }
  if (held && !size) {
    Pool().Free(block);
    return nullptr;
  }
  void* const moved = malloc(size);
  if (moved && block) {
    memcpy(moved, block,
           std::min(size, held ? held : SizeOfSmall(block)));
    free(block);
  }
  return moved;
}

void* memalign(size_t alignment, size_t size) {
  return size < kLarge ? emscripten_builtin_memalign(alignment, size)
                       : Large(size, alignment, false);
}

void* aligned_alloc(size_t alignment, size_t size) {
  return memalign(alignment, size);
}

int posix_memalign(void** block, size_t alignment, size_t size) {
  *block = memalign(alignment, size);
  return *block || !size ? 0 : ENOMEM;
}

size_t malloc_usable_size(void* block) {
  const size_t held = Pool().SizeOf(block);
  return held || !block ? held : SizeOfSmall(block);
}

}  // extern "C"
