// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// For the timing report: what this page itself is busy with. In Safari it makes
// the engine's calls to the GPU and reads the frames of videos, on the thread
// that touches come to.

let works = null;  // By name, while it is recorded.

// Runs `work()`, and returns what it does.
export function timed(name, work) {
  if (!works) return work();
  const began = performance.now();
  try {
    return work();
  } finally {
    const time = performance.now() - began;
    const one = works[name] ??= { count: 0, total: 0, longest: 0, long: 0 };
    ++one.count;
    one.total += time;
    one.longest = Math.max(one.longest, time);
    if (time > 8) ++one.long;
  }
}

export function recordWork(on) {
  const recorded = works;
  works = on ? {} : null;
  return recorded;
}
