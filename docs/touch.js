// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Fingers and pens on the site's page. Each goes to the engine as it is, which
// gives the page touch and pointer events and makes taps, scrolls and pinches
// of them (touch_input.cc). shell.js keeps the mouse.

// Off, a finger only scrolls, taps and pinches, as a mouse would.
export const TOUCH = true;

// What the host's pointing devices are, for the site's media queries, or null
// where nothing is touched.
export function touchScreen() {
  const points = navigator.maxTouchPoints;
  if (!TOUCH || !points) return null;
  const is = (query) => matchMedia(query).matches;
  return {
    points,
    primaryCoarse: is('(pointer: coarse)'),
    anyCoarse: is('(any-pointer: coarse)'),
    anyFine: is('(any-pointer: fine)'),
    hover: is('(hover: hover)'),
  };
}

const DOWN = 0, MOVE = 1, UP = 2, CANCEL = 3, HOVER = 4;
// As far as a tap may stray, in CSS pixels, and as long as it may last.
const SLOP = 8;
const LONG_PRESS = 500;

// Whether `e` is for this, not for the mouse's handlers. A pen's barrel button
// is a secondary click.
export const isTouch = (e) => TOUCH &&
    (e.pointerType === 'touch' ||
     (e.pointerType === 'pen' && e.button !== 2 && !(e.buttons & 2)));

// `tap()` runs during the event that ends what looks like a tap, and `ended()`
// at the end of every touch.
export function createTouch({ canvas, getScale, send, tap, ended }) {
  const active = new Map();  // By pointerId: where and when each went down.

  function sample(e) {
    const box = canvas.getBoundingClientRect();
    // WebKit gives a finger no size worth the name.
    const size = (value) => (value > 1 ? value : 20);
    const pen = e.pointerType === 'pen';
    return [e.pointerId, pen ? 1 : 0, e.clientX - box.left,
            e.clientY - box.top, e.pressure, e.tiltX, e.tiltY, e.twist,
            pen ? e.width : size(e.width), pen ? e.height : size(e.height),
            performance.timeOrigin + e.timeStamp];
  }
  // `late`: how long it took to get here, for the timing report.
  const post = (kind, samples) => send('touch', {
    kind, samples, scale: getScale(),
    late: performance.timeOrigin + performance.now() - samples.at(-1)[10],
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (!isTouch(e)) return;
    canvas.setPointerCapture(e.pointerId);
    active.set(e.pointerId, { x: e.clientX, y: e.clientY, time: e.timeStamp,
                              moved: false, alone: !active.size });
    if (active.size > 1) {
      for (const one of active.values()) one.alone = false;
    }
    post(DOWN, [sample(e)]);
  });
  canvas.addEventListener('pointermove', (e) => {
    const start = active.get(e.pointerId);
    if (!start) {
      if (e.pointerType === 'pen' && !e.buttons && TOUCH) {
        post(HOVER, [sample(e)]);
      }
      return;
    }
    start.moved ||=
        Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLOP;
    const events = e.getCoalescedEvents?.();
    post(MOVE, (events?.length ? events : [e]).map(sample));
  });
  canvas.addEventListener('pointerup', (e) => {
    const start = active.get(e.pointerId);
    if (!start) return;
    active.delete(e.pointerId);
    if (start.alone && !start.moved && e.timeStamp - start.time < LONG_PRESS) {
      tap();
    }
    post(UP, [sample(e)]);
    ended();
  });
  canvas.addEventListener('pointercancel', (e) => {
    if (!active.delete(e.pointerId)) return;
    post(CANCEL, [sample(e)]);
  });
  return { get active() { return active.size > 0; } };
}
