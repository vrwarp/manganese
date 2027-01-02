// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/memory_pressure.h"

#include <emscripten.h>
#include <malloc.h>

#include <algorithm>
#include <string>
#include <utility>
#include <vector>

#include "base/memory_coordinator/memory_consumer.h"
#include "base/memory_coordinator/memory_consumer_registry.h"
#include "base/no_destructor.h"
#include "base/synchronization/lock.h"
#include "base/threading/platform_thread.h"
#include "base/time/time.h"
#include "partition_alloc/internal/partition_root_internal.h"
#include "partition_alloc/partition_page.h"
#include "partition_alloc/partition_root.h"
#include "partition_alloc/partition_superpage_extent_entry.h"
#include "third_party/abseil-cpp/absl/strings/str_format.h"
#include "third_party/blink/renderer/core/workers/worker_backing_thread.h"
#include "third_party/blink/renderer/platform/heap/thread_state.h"
#include "third_party/blink/renderer/platform/wtf/allocator/partitions.h"
#include "third_party/skia/include/core/SkGraphics.h"
#include "v8/include/v8-isolate.h"

namespace manganese {

namespace {

class Consumers final : public base::MemoryConsumerRegistry {
 public:
  Consumers() = default;
  ~Consumers() override { NotifyDestruction(); }

  // Those of this thread.
  void Release() {
    for (base::MemoryConsumer* consumer : OfThisThread()) {
      // One may end another.
      if (std::ranges::contains(OfThisThread(), consumer)) {
        NotifyUpdateMemoryLimit(consumer,
                                base::MemoryLimit::CriticalPressureThreshold());
        NotifyReleaseMemory(consumer);
      }
    }
    for (base::MemoryConsumer* consumer : OfThisThread()) {
      NotifyUpdateMemoryLimit(consumer, base::MemoryLimit::Default());
    }
  }

 private:
  std::vector<base::MemoryConsumer*> OfThisThread() {
    base::AutoLock locked(lock_);
    std::vector<base::MemoryConsumer*> found;
    for (const auto& [consumer, thread] : consumers_) {
      if (thread == base::PlatformThread::CurrentId()) {
        found.push_back(consumer);
      }
    }
    return found;
  }

  // base::MemoryConsumerRegistry:
  void OnMemoryConsumerAdded(uint32_t,
                             std::string_view,
                             base::MemoryConsumerTraits,
                             base::MemoryConsumer* consumer) override {
    base::AutoLock locked(lock_);
    consumers_.emplace_back(consumer, base::PlatformThread::CurrentId());
  }
  void OnMemoryConsumerRemoved(uint32_t, base::MemoryConsumer* consumer) override {
    base::AutoLock locked(lock_);
    std::erase_if(consumers_,
                  [&](const auto& one) { return one.first == consumer; });
  }

  base::Lock lock_;
  std::vector<std::pair<base::MemoryConsumer*, base::PlatformThreadId>> consumers_;
};

base::TimeTicks g_tab_closed;
base::TimeTicks g_next_look;
base::TimeTicks g_released;
bool g_released_settled = false;  // Since memory last grew by much.
size_t g_in_use_after = 0;

// Walks through all of malloc's memory, which takes longer the more there is. So
// `old` says how old an answer may be, and looking takes 1% of the time at most.
size_t MemoryInUse(base::TimeDelta old = base::TimeDelta()) {
  static base::TimeTicks looked;
  static base::TimeDelta took;
  static size_t in_use = 0;
  const base::TimeTicks now = base::TimeTicks::Now();
  if (looked.is_null() || now - looked > std::max(old, 100 * took) ||
      old.is_zero()) {
    in_use = static_cast<size_t>(static_cast<uint32_t>(mallinfo().uordblks));
    looked = now;
    took = base::TimeTicks::Now() - now;
  }
  return in_use;
}

Consumers& GetConsumers() {
  static base::NoDestructor<base::ScopedMemoryConsumerRegistry<Consumers>> all;
  return all->Get();
}

}  // namespace

void ListenForMemoryConsumers() {
  GetConsumers();
}

void NoteTabClosed() {
  g_tab_closed = base::TimeTicks::Now();
}

bool ShouldReleaseMemory() {
  const base::TimeTicks now = base::TimeTicks::Now();
  if (!g_tab_closed.is_null() && now > g_tab_closed + base::Seconds(1)) {
    return true;
  }
  if (now < g_next_look) {
    return false;
  }
  g_next_look = now + base::Seconds(2);
  // Of the 2 GB there can be. What is once taken from the host stays taken, so it
  // has to happen well before.
  constexpr size_t kLeast = 600 * 1024 * 1024;
  constexpr size_t kLeastMore = 128 * 1024 * 1024;
  const size_t in_use = MemoryInUse(base::Seconds(2));
  if (in_use > std::max(kLeast, g_in_use_after + kLeastMore)) {
    g_released_settled = false;
    return true;
  }
  // Once more when all has been loaded: workers that have nothing to do any more do
  // not collect by themselves. Not when a page is quiet, as many never are, if only
  // for a cursor that blinks.
  if (now < g_released + base::Seconds(30) || in_use < kLeast / 2 ||
      (g_released_settled && in_use < g_in_use_after + kLeastMore / 2)) {
    return false;
  }
  g_released_settled = true;
  return true;
}

std::optional<base::TimeDelta> WhenToPutTabsAway() {
  static base::TimeTicks next;
  const base::TimeTicks now = base::TimeTicks::Now();
  if (now < next) {
    return std::nullopt;
  }
  next = now + base::Seconds(20);
  // Of 2 GB. Loading a page takes some hundred more than it keeps.
  constexpr size_t kMegabyte = 1024 * 1024;
  const size_t in_use = MemoryInUse(base::Seconds(20));
  return in_use > 1000 * kMegabyte  ? std::optional(base::Seconds(20))
         : in_use > 700 * kMegabyte ? std::optional(base::Minutes(3))
         : in_use > 400 * kMegabyte ? std::optional(base::Minutes(20))
                                    : std::nullopt;
}

bool ShouldReleaseMemoryWhenIdle() {
  constexpr size_t kLeast = 200 * 1024 * 1024;
  constexpr size_t kLeastMore = 32 * 1024 * 1024;
  return MemoryInUse(base::Seconds(2)) >
         std::max(kLeast, g_in_use_after + kLeastMore);
}

void ReleaseMemory() {
  GetConsumers().Release();
  // V8 drops compiled code, and collects more than once. Workers do so when their
  // script lets them.
  blink::WorkerBackingThread::MemoryPressureNotificationToWorkerThreadIsolates(
      v8::MemoryPressureLevel::kCritical);
  v8::Isolate::GetCurrent()->LowMemoryNotification();
  blink::ThreadState::Current()->CollectAllGarbageForTesting(
      cppgc::EmbedderStackState::kNoHeapPointers);
  SkGraphics::PurgeAllCaches();
  g_tab_closed = base::TimeTicks();
  g_released = base::TimeTicks::Now();
  g_next_look = g_released + base::Seconds(10);
  g_in_use_after = MemoryInUse();
}

}  // namespace manganese

namespace manganese {
namespace {

// What PartitionAlloc holds, and how much of it is empty: "name: super pages,
// those with nothing in them, large blocks, committed, in use", in KB.
std::string Describe(const char* name, partition_alloc::PartitionRoot* root) {
  using namespace partition_alloc::internal;
  size_t pages = 0, empty = 0;
  for (auto* extent = root->first_extent_; extent; extent = extent->next) {
    uintptr_t at = reinterpret_cast<uintptr_t>(extent) & kSuperPageBaseMask;
    for (int i = 0; i < extent->number_of_consecutive_super_pages;
         ++i, at += kSuperPageSize) {
      ++pages;
      bool used = false;
      for (uintptr_t page = at + PartitionPageSize();
           page < at + kSuperPageSize - PartitionPageSize(); page += PartitionPageSize()) {
        const auto* metadata = PartitionPageMetadata::FromAddr(page, root);
        used = used || (metadata->is_valid && !metadata->slot_span_metadata_offset &&
                        metadata->slot_span_metadata.num_allocated_slots);
      }
      empty += !used;
    }
  }
  return absl::StrFormat(
      "%s: %d, %d, %d, %d, %d\n", name, pages * 2048, empty * 2048,
      root->total_size_of_direct_mapped_pages_.load() / 1024,
      root->get_total_size_of_committed_pages() / 1024,
      root->get_total_size_of_allocated_bytes() / 1024);
}

}  // namespace
}  // namespace manganese

extern "C" {

EMSCRIPTEN_KEEPALIVE const char* manganese_partitions() {
  static base::NoDestructor<std::string> text;
  // Its partition is private, but not what is in it.
  void* const inside = blink::Partitions::FastMalloc(64, "manganese");
  auto* const fast = partition_alloc::PartitionRoot::FromAddrInFirstSuperpage(
      reinterpret_cast<uintptr_t>(inside));
  blink::Partitions::FastFree(inside);
  *text = manganese::Describe("texts", blink::Partitions::BufferPartition()) +
          manganese::Describe("fast", fast) +
          (blink::Partitions::ArrayBufferPartitionInitialized()
               ? manganese::Describe("arrays",
                                     blink::Partitions::ArrayBufferPartition())
               : "");
  return text->c_str();
}

// For between tasks, as manganese_collect_garbage.
EMSCRIPTEN_KEEPALIVE void manganese_release_memory() {
  manganese::ReleaseMemory();
}

}  // extern "C"
