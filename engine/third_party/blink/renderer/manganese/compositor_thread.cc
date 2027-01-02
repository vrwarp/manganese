// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/compositor_thread.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#include <emscripten/threading.h>

#include <algorithm>
#include <atomic>
#include <utility>

#include "base/functional/bind.h"
#include "base/message_loop/message_pump.h"
#include "base/no_destructor.h"
#include "base/synchronization/waitable_event.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "third_party/blink/renderer/manganese/gpu_presenter.h"
#include "third_party/blink/renderer/manganese/sent_video.h"
#include "third_party/blink/renderer/platform/scheduler/public/non_main_thread.h"
#include "third_party/blink/renderer/platform/scheduler/public/thread.h"
#include "third_party/blink/renderer/platform/widget/manganese_compositor_hooks.h"
#include "v8/include/manganese-timing.h"

EM_JS(int, manganese_js_has_compositor_thread, (), {
  const host = Module["host"];
  return host && host["hasCompositorThread"] && host["hasCompositorThread"]() ? 1 : 0;
});
// threads.js puts one in its place that suspends the caller, until `word` is
// no longer 0 or `ms` have passed. With `browser_first` the browser has a turn first.
EM_JS(void, manganese_js_wait_for_work, (void* word, double ms, int browser_first), {});
EM_JS(int, manganese_js_gpu_behind, (), {
  return Module["host"]["gpuBehind"]() ? 1 : 0;
});

namespace manganese {

namespace {

std::atomic<int32_t> g_work = 0;
// Only of the compositor's thread.
bool g_yield = false;
void (*g_when_ready)() = nullptr;

class CompositorMessagePump final : public base::MessagePump {
 public:
  // base::MessagePump:
  void Run(Delegate* delegate) override {
    const bool was_running = std::exchange(running_, true);
    base::TimeTicks last_turn = base::TimeTicks::Now();  // The browser's.
    while (running_) {
      // Before they are drawn, a video's frames have to have come in.
      if (std::exchange(g_yield, false) || AreVideoFramesComing()) {
        manganese_js_wait_for_work(&g_work, 0, 1);
        last_turn = base::TimeTicks::Now();
      }
      g_work = 0;
      const Delegate::NextWorkInfo next = [delegate] {
        MANGANESE_TIMED(kOther);
        return delegate->DoWork();
      }();
      if (!running_) {
        break;
      }
      if (next.is_immediate()) {
        // Touches come from the browser, and so does the word that the GPU is
        // done. Without either the work may never end.
        const base::TimeTicks now = base::TimeTicks::Now();
        g_yield |= now - last_turn > base::Milliseconds(8);
        continue;
      }
      delegate->DoIdleWork();
      if (!running_) {
        break;
      }
      // A day, if there is nothing at all.
      const double ms =
          std::min(next.remaining_delay().InMillisecondsF(), 86400000.0);
      manganese_js_wait_for_work(&g_work, std::max(ms, 0.0),
                                 std::exchange(g_yield, false));
      last_turn = base::TimeTicks::Now();
    }
    running_ = was_running;
  }
  void Quit() override { running_ = false; }
  void ScheduleWork() override {
    if (!g_work.exchange(1)) {
      emscripten_futex_wake(&g_work, 1);
    }
  }
  // Only called within Run(), which asks before it waits.
  void ScheduleDelayedWork(const Delegate::NextWorkInfo&) override {}

 private:
  bool running_ = false;
};

}  // namespace

bool StartCompositorThread() {
  if (!manganese_js_has_compositor_thread()) {
    return false;
  }
  blink::GetManganeseCompositorHooks().make_message_pump =
      base::BindRepeating(&CreateCompositorMessagePump);
  blink::Thread::CreateAndSetCompositorThread();
  bool has_gpu = false;
  base::WaitableEvent done;
  CompositorThreadRunner()->PostTask(
      FROM_HERE, base::BindOnce(
                     [](bool* has_gpu, base::WaitableEvent* done) {
                       *has_gpu = InitializeGpu();
                       done->Signal();
                     },
                     &has_gpu, &done));
  done.Wait();
  return has_gpu;
}

scoped_refptr<base::SingleThreadTaskRunner> CompositorThreadRunner() {
  blink::NonMainThread* thread = blink::Thread::CompositorThread();
  return thread ? thread->GetTaskRunner() : nullptr;
}

std::unique_ptr<base::MessagePump> CreateCompositorMessagePump() {
  return std::make_unique<CompositorMessagePump>();
}

void YieldToBrowser() {
  g_yield = true;
}

bool IsGpuBehind(void (*ready)()) {
  if (!manganese_js_gpu_behind()) {
    return false;
  }
  g_when_ready = ready;
  return true;
}

// Called by the host on the compositor's thread, while that is suspended.
extern "C" EMSCRIPTEN_KEEPALIVE void manganese_gpu_ready() {
  // As a task: one may be suspended now.
  if (auto ready = std::exchange(g_when_ready, nullptr)) {
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(ready));
  }
}

}  // namespace manganese
