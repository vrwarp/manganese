// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The calls into the engine, where the browser can suspend them (WebAssembly's
// JavaScript Promise Integration). Recursions over a page's tree need more stack
// than Safari gives a Worker, so when the engine's calls nest too deep, they are
// suspended, which takes them off the stack, and the rest runs from an empty one.
// See v8/include/manganese-stack.h.
//
// Meanwhile this Worker's event loop goes on. So the calls take turns: each is a
// promise, and begins once those before it are done.

import { stackDepth } from './stack.js';

// What the engine must be able to call at any time.
const AT_ONCE = new Set(['manganese_set_stack_limit', 'manganese_run_on_stack',
                         'manganese_timing', 'manganese_timing_switch']);

// For the timing report, as in v8/include/manganese-timing.h.
const NONE = 0, OTHER = 1;
let timed = false;
export function timeCalls(on) { timed = on; }

// The engine's own functions nest about as deep as the one that stackDepth() has,
// but take several times the room, and there is something below and above them.
const SHARE = 40;
const FEWEST = 40, MOST = 100;  // At 40, deep pages take a tenth longer.

export const canSuspend = typeof WebAssembly.Suspending === 'function' &&
    typeof WebAssembly.promising === 'function';

// Runs `then` after what may be a call that has yet to end.
export const after = (result, then) => {
  if (result instanceof Promise) return result.finally(then);
  then();
  return result;
};

// To be called with what the engine's module imports, before it is made.
let exports;
// `dialog(kind, origin, message, initial)` takes pointers to strings, and
// resolves to another or 0.
export function prepareImports(imports, dialog) {
  if (!canSuspend) return;
  const suspending = new WebAssembly.Suspending(async (run, data) => {
    await undefined;  // The stack is empty from here.
    await runOnStack(run, data);
  });
  let runOnStack = (...args) => {
    runOnStack = WebAssembly.promising(exports.manganese_run_on_stack);
    return runOnStack(...args);
  };
  for (const names of Object.values(imports)) {
    if ('manganese_js_fresh_stack' in names) {
      names.manganese_js_fresh_stack = suspending;
    }
    if ('manganese_js_dialog' in names) {
      names.manganese_js_dialog = new WebAssembly.Suspending(dialog);
    }
  }
}

// Makes the engine's functions take turns. `limit` is for tests.
export function orderCalls(engine, instance, limit) {
  if (!canSuspend) return 'not suspendable';
  exports = instance.exports;
  const waiting = [];
  let busy = false;
  const next = () => {
    busy = false;
    if (timed) engine._manganese_timing_switch(NONE);
    while (!busy && waiting.length) waiting.shift()();
  };
  for (const [name, call] of Object.entries(exports)) {
    if (!name.startsWith('manganese_') || AT_ONCE.has(name)) continue;
    const promising = WebAssembly.promising(call);
    const start = (args) => {
      busy = true;
      if (timed) engine._manganese_timing_switch(OTHER);
      const done = promising(...args);
      done.then(next, next);
      return done;
    };
    engine[`_${name}`] = (...args) => busy || waiting.length
        ? new Promise((resolve) => waiting.push(() => resolve(start(args))))
        : start(args);
  }
  const depth = stackDepth();
  limit ??= Math.min(MOST, Math.max(FEWEST, Math.round(depth / SHARE)));
  engine._manganese_set_stack_limit(limit);
  return `${limit} of ${depth}`;
}
