// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// WebKit holds pages to 60 frames a second, and a ProMotion display then
// delivers input at that rate too. The engine's canvas is not held to it: what
// a Worker draws goes to the screen without waiting for the page. So while the
// user is touching the page, keep the display itself at 120 Hz, as Quire does:
//  - a 1px element with a transform animation,
//  - a hidden box that never stops smooth scrolling, as UIKit asks for 80 to
//    120 Hz while something scrolls,
//  - an empty requestAnimationFrame loop.
// All of it costs power, so it ends soon after the last touch.

const HOLD = 3000;
const SCROLL_EVERY = 180;

const element = (id, parent = document.body) => {
  const made = document.createElement('div');
  made.id = id;
  made.setAttribute('aria-hidden', 'true');
  parent.append(made);
  return made;
};

let parts = null;  // While awake.
let until = 0;
let scrolled = 0;
let down = false;

function step() {
  const now = performance.now();
  if (now >= until) {
    for (const part of parts) part.remove();
    parts = null;
    return;
  }
  if (now - scrolled >= SCROLL_EVERY) {
    scrolled = now;
    down = !down;
    parts[1].scrollTo({ top: down ? 8 : 0, behavior: 'smooth' });
  }
  requestAnimationFrame(step);
}

function wake() {
  until = performance.now() + HOLD;
  if (parts) return;
  parts = [element('rate-mark'), element('rate-scroller')];
  element('rate-scrolled', parts[1]);
  step();
}

// Other browsers already run pages at the display's rate.
export function keepFastDuringInput(target) {
  if (navigator.vendor !== 'Apple Computer, Inc.') return;
  for (const type of ['pointerenter', 'pointerdown', 'pointermove', 'wheel']) {
    target.addEventListener(type, wake, { passive: true });
  }
}
