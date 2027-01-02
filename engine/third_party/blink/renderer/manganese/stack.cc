// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/stack.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>

#include <atomic>
#include <limits>
#include <utility>

#include "v8/include/manganese-stack.h"

// That of the main thread, which the host has measured. Others have as much.
std::atomic<int> main_limit = std::numeric_limits<int>::max();

// EM_JS cannot parse function types.
using Run = void (*)(void*);

// The host puts another in its place, which suspends the caller and has
// manganese_run_on_stack() called from an empty stack. It is called only while
// the host has allowed that, with manganese_set_stack_limit().
EM_JS(void, manganese_js_fresh_stack, (Run run, void* data), {
  Module["_manganese_run_on_stack"](run, data);
});

extern "C" {

constinit thread_local int manganese_stack_level = 0;
int manganese_stack_moves = 0;
constinit thread_local int manganese_stack_limit =
    std::numeric_limits<int>::max();

void manganese_on_fresh_stack(void (*run)(void*), void* data) {
  ++manganese_stack_moves;
  const int level = std::exchange(manganese_stack_level, 0);
  manganese_js_fresh_stack(run, data);
  manganese_stack_level = level;
}

EMSCRIPTEN_KEEPALIVE void manganese_run_on_stack(Run run, void* data) {
  run(data);
}

// Goes to an empty stack `count` times, for the host to see what that takes.
EMSCRIPTEN_KEEPALIVE void manganese_move_stack(int count) {
  if (!manganese::CanSuspend()) {
    return;
  }
  for (int i = 0; i < count; ++i) {
    manganese_on_fresh_stack([](void*) {}, nullptr);
  }
}

// How many calls may nest before the rest goes to an empty stack. Zero for no
// limit, which is for calls that the host cannot suspend.
EMSCRIPTEN_KEEPALIVE void manganese_set_stack_limit(int limit) {
  manganese_stack_limit = limit ? limit : std::numeric_limits<int>::max();
  main_limit = manganese_stack_limit;
}

// Called by a thread before it starts, if it can be suspended: thread_stack.js.
EMSCRIPTEN_KEEPALIVE void manganese_start_stack_limit() {
  manganese_stack_level = 0;
  manganese_stack_limit = main_limit;
}

}  // extern "C"

namespace manganese {

StayOnStack::StayOnStack()
    : limit_(std::exchange(manganese_stack_limit,
                           std::numeric_limits<int>::max())) {}

StayOnStack::~StayOnStack() {
  manganese_stack_limit = limit_;
}

bool CanSuspend() {
  return manganese_stack_limit != std::numeric_limits<int>::max();
}

}  // namespace manganese
