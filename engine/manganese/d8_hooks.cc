// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What V8 asks of the engine, for V8's own shell, which runs its tests: nothing
// is timed, and no call goes on from an empty stack.

#include <limits>

#include "v8/include/manganese-heap.h"
#include "v8/include/manganese-stack.h"
#include "v8/include/manganese-timing.h"

extern "C" {

constinit thread_local int manganese_stack_level = 0;
constinit thread_local int manganese_stack_limit =
    std::numeric_limits<int>::max();
void manganese_on_fresh_stack(void (*run)(void*), void* data) {
  run(data);
}

constinit thread_local bool manganese_timing_on = false;
int manganese_timing_switch(int work) {
  return 0;
}
void manganese_timing_mark(const char* name) {}

}  // extern "C"
