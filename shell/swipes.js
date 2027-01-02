// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// For the timing report: what held up the frames while something was scrolled.
// In the compositor's thread.

// What its work is there, in the order of the engine's Work.
const WORK = ['idle', 'other', null, null, null, null, null, 'pictures',
              'planning', 'taking over', 'tiles', 'frames'];
const AFTER = 1200;  // For so long after a touch or the wheel it may go on.
const HITCH = 25;
const MOST = 12;

// `times()` returns what each kind of work has taken until now.
export function createSwipes(times) {
  const gaps = [];
  const hitches = [];
  let last = 0;  // When a frame was drawn, while scrolling.
  let before = null;
  let active = false, input = 0;  // A finger is down; when anything last came.
  let moved = 0;  // The longest that nothing came, since the last frame.
  let late = 0;  // What came latest since then, after it happened.
  let waited = 0, waiting = 0;  // For the GPU.

  return {
    input(now, { type, kind, late: by = 0 }) {
      if (type === 'touch') active = kind < 2;
      if (active && input) moved = Math.max(moved, now - input);
      late = Math.max(late, by);
      input = now;
    },
    gpuBehind(now) { waiting ||= now; },
    gpuReady(now) {
      if (waiting) waited += now - waiting;
      waiting = 0;
    },
    frame(now) {
      const scrolls = active || now - input < AFTER;
      const spent = scrolls ? times() : null;
      if (scrolls && last) {
        const gap = now - last;
        gaps.push(gap);
        if (gap > HITCH) {
          const parts = {};
          WORK.forEach((name, i) => {
            if (name) parts[name] = spent[i] - before[i];
          });
          hitches.push({ gap, parts, waited, moved, late, touched: active });
          hitches.sort((a, b) => b.gap - a.gap);
          hitches.length = Math.min(hitches.length, MOST);
        }
      }
      last = scrolls ? now : 0;
      before = spent;
      moved = late = waited = 0;
    },
    report() {
      gaps.sort((a, b) => a - b);
      const at = (part) => gaps[Math.min(gaps.length * part | 0, gaps.length - 1)];
      return gaps.length && {
        frames: gaps.length, over: gaps.filter((gap) => gap > HITCH).length,
        gaps: [.5, .9, .99, 1].map(at), hitches,
      };
    },
  };
}
