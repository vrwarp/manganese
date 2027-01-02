// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Linked into the engine's module, whose names are used here. A thread of the
// engine's has as little stack as the main one, so its entry is called in a way
// that can be suspended as well, and recursion goes on from an empty stack. See
// v8/include/manganese-stack.h, and shell/calls.js for the main thread.

if (!ENVIRONMENT_IS_PTHREAD) {
  // For the host: resolves to the Worker of a thread, which the next one that is
  // started will be, if nothing else starts one.
  Module['prepareThread'] = async () => {
    const worker = PThread.allocateUnusedWorker();
    await PThread.loadWasmModuleToWorker(worker);
    return worker;
  };
}

if (ENVIRONMENT_IS_PTHREAD && typeof WebAssembly.Suspending === 'function' &&
    typeof WebAssembly.promising === 'function') {
  // For the compositor's thread: see compositor_thread.cc. What it waits for may
  // come from the browser too, which then calls the engine in the meantime.
  let turn;
  // That thread is suspended while the browser calls back, after which it would
  // count as ended, and its stack be freed.
  let keepAlive = false;
  // Before the module's imports are gathered.
  manganese_js_wait_for_work =
      new WebAssembly.Suspending(async (word, ms, yielding) => {
    if (yielding) {
      turn ??= new MessageChannel();
      await new Promise((resolve) => {
        turn.port1.onmessage = resolve;
        turn.port2.postMessage(0);
      });
    }
    if (ms <= 0) return;
    await Atomics.waitAsync(new Int32Array(wasmMemory.buffer), word >>> 2, 0,
                            ms).value;
  });
  // The host's own messages have no `cmd`. The first brings what that thread
  // needs from it.
  addEventListener('message', async ({ data }) => {
    if (!data.compositor) return;
    keepAlive = true;
    const { serve } = await import(data.compositor);
    await serve(data, Module, () => ({ frame: _manganese_video_frame,
                                       ready: _manganese_gpu_ready,
                                       timing: (on) => UTF8ToString(
                                           _manganese_timing(on)),
                                       times: () => new Float64Array(
                                           wasmMemory.buffer,
                                           _manganese_timing_times() >>> 0, 12)
                                           .slice(),
                                       touches: () => [...new Int32Array(
                                           wasmMemory.buffer,
                                           _manganese_touches() >>> 0, 2)],
                                       scrolled: () => _manganese_scrolled(),
                                       input: _manganese_compositor_input,
                                       malloc: _malloc, free: _free,
                                       get buffer() { return wasmMemory.buffer; } }));
  });
  let runOnStack;
  manganese_js_fresh_stack =
      new WebAssembly.Suspending(async (run, data) => {
    await undefined;  // The stack is empty from here.
    runOnStack ??= WebAssembly.promising(_manganese_run_on_stack);
    await runOnStack(run, data);
  });
  invokeEntryPoint = (entry, argument) => {
    runtimeKeepaliveCounter = keepAlive ? 1 : 0;
    noExitRuntime = 0;
    _manganese_start_stack_limit();
    _manganese_look();  // So that it is found. See pieces.js.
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

// The engine's memory never shrinks, so what made it grow is worth knowing. Says
// how far and for what, by the numbers of the functions: a build of the same
// version has their names. Any thread may be the one. For the memory report.
{
  // Not emscripten_resize_heap, which the engine has been given by now.
  const grow = growMemory;
  growMemory = (size) => {
    const before = wasmMemory.buffer.byteLength;
    const grown = grow(size);
    // In a piece (pieces.js) they have names, by their number before it was split.
    const functions = [...new Error().stack.matchAll(
        /\b(f\d+)\b.*|wasm-function\[(\d+)\]/g)].map(
        (match) => match[1] ?? match[2]);
    const all = functions.filter((one, i) => one !== functions[i - 1]);
    err(`Memory grew from ${before >> 20} to ${
        wasmMemory.buffer.byteLength >> 20} MB: ${all.slice(0, 24).join(' ')}`);
    return grown;
  };
}
