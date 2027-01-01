// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// For the timing report: what decides how soon one frame follows another.

const MOST = 20000;
const PAUSE = 100;  // After that long nothing was moving.

export function createPace() {
  const lists = { between: [], engine: [], gpu: [], shown: [], timer: [] };
  let last = 0, due = 0, held = 0, ticks = 0;
  const add = (name, time) => {
    if (lists[name].length < MOST) lists[name].push(time);
  };
  return {
    add,
    // The next tick is wanted `delay` from now.
    asked(delay) { due = performance.now() + Math.max(delay, 0); },
    // `waits`: it is time for a frame, but the GPU has too many unfinished.
    tick(now, waits) {
      ++ticks;
      if (waits) ++held;
      if (due) add('timer', now - due);
      due = 0;
    },
    frame(began, end) {
      if (last && began - last < PAUSE) add('between', began - last);
      last = began;
      add('engine', end - began);
    },
    // Of each, its middle value and the one that a tenth is above.
    report() {
      const parts = {};
      for (const [name, list] of Object.entries(lists)) {
        list.sort((a, b) => a - b);
        parts[name] = list.length
            ? [list[list.length >> 1], list[list.length * 9 / 10 | 0]] : null;
      }
      return { frames: lists.engine.length, ticks, held, parts };
    },
  };
}
