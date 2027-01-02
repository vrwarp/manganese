// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Scrolling with a touchpad goes on for a while once the fingers are lifted. A
// Mac makes wheel events of that too. An iPad does not: it moves only what it
// scrolls itself. So these go on here as its own scrolling would.

// As UIScrollView slows down: what is left of the speed after a millisecond.
const KEPT = .998;
// In CSS pixels per millisecond: below this it does not start, or has ended.
const START = .2, END = .02;
const MOST = 8;
// Without an event for this long, the fingers have been lifted or rest.
const QUIET = 40;
// What of the scrolling tells how fast it was.
const RECENT = 80;

export const needsMomentum = () =>
    navigator.vendor === 'Apple Computer, Inc.' && navigator.maxTouchPoints > 1;

// `scroll(event, dx, dy)` scrolls on, where and as `event` did.
export function createMomentum(scroll) {
  let recent = [];
  let timer = 0;
  let frame = 0;

  function stop() {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    timer = frame = 0;
  }

  function start() {
    timer = 0;
    const last = recent.at(-1);
    const from = recent.filter((one) => last.time - one.time <= RECENT);
    recent = [];
    // A mouse's wheel turns in steps, with more time between them.
    if (from.length < 4) return;
    const time = last.time - from[0].time;
    // The first one's distance was covered before its time.
    const speed = (axis) => Math.max(-MOST, Math.min(MOST,
        from.slice(1).reduce((sum, one) => sum + one[axis], 0) / time));
    let x = speed('dx'), y = speed('dy');
    if (!(Math.hypot(x, y) > START)) return;
    let before = performance.now();
    const step = () => {
      const now = performance.now();
      const kept = KEPT ** (now - before);
      before = now;
      // The way covered while slowing down by that much.
      const way = (1 - kept) / -Math.log(KEPT);
      scroll(last.event, x * way, y * way);
      x *= kept;
      y *= kept;
      frame = Math.hypot(x, y) > END ? requestAnimationFrame(step) : 0;
    };
    frame = requestAnimationFrame(step);
  }

  return {
    // Each event of the touchpad's, with what it scrolls in CSS pixels.
    wheel(event, dx, dy) {
      stop();
      // The other way, it is a new scroll.
      const last = recent.at(-1);
      if (last && last.dx * dx + last.dy * dy < 0) recent = [];
      recent.push({ event, dx, dy, time: event.timeStamp });
      if (recent.length > 40) recent.shift();
      timer = setTimeout(start, QUIET);
    },
    stop() {
      stop();
      recent = [];
    },
  };
}
