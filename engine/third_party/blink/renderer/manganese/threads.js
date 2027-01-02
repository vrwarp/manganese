// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Linked into the engine's module, whose names are used here. A thread of the
// engine's has as little stack as the main one, so its entry is called in a way
// that can be suspended as well, and recursion goes on from an empty stack. See
// v8/include/manganese-stack.h, and shell/calls.js for the main thread.

if (ENVIRONMENT_IS_PTHREAD && typeof WebAssembly.Suspending === 'function' &&
    typeof WebAssembly.promising === 'function') {
  let runOnStack;
  // Before the module's imports are gathered.
  manganese_js_fresh_stack =
      new WebAssembly.Suspending(async (run, data) => {
    await undefined;  // The stack is empty from here.
    runOnStack ??= WebAssembly.promising(_manganese_run_on_stack);
    await runOnStack(run, data);
  });
  invokeEntryPoint = (entry, argument) => {
    runtimeKeepaliveCounter = 0;
    noExitRuntime = 0;
    _manganese_start_stack_limit();
    WebAssembly.promising(getWasmTableEntry(entry))(argument)
        .then((result) => __emscripten_thread_exit(result));
  };
}

// Each thread that has ended is kept for the next one, with all its memory.
// A few are enough.
if (!ENVIRONMENT_IS_PTHREAD) {
  const keep = PThread.returnWorkerToPool;
  PThread.returnWorkerToPool = (worker) => {
    keep(worker);
    if (PThread.unusedWorkers.length > 2) {
      // The one that has just come, as others can be promised (workers.cc).
      terminateWorker(PThread.unusedWorkers.pop());
    }
  };
}
