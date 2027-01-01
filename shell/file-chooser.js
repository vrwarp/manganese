// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The engine's file chooser, as one of this page's. A browser opens one only for
// a click, and the click that the page inside had reached the engine, and came
// back from it, in messages. Most browsers remember it for some seconds. WebKit
// does not carry it over a message, but does into a timer that was set while the
// click was handled. So each click sets a few, and the first that finds the
// engine's request opens the chooser. Else a button next to the click does.

const webKit = navigator.vendor === 'Apple Computer, Inc.';
// After the click, in milliseconds. WebKit forgets it in timers over a second.
const LOOKS = [15, 30, 50, 75, 110, 160, 240, 360, 520, 750, 1000];
const EDGE = 8;

// `target` takes the page's input. chosen(id, files) gets what was chosen.
export function createFileChooser({ target, panel, button, chosen }) {
  let choice = null;
  let at = { x: innerWidth / 2, y: innerHeight / 2 };
  let timers = [];
  let lastLook = 0;     // When the last of them comes.
  let carries = true;   // Until a chooser did not open from a timer.

  function showButton() {
    button.textContent = choice.input.multiple ? 'Choose files…' : 'Choose file…';
    panel.hidden = false;
    const { offsetWidth: width, offsetHeight: height } = panel;
    const below = at.y + 14;
    const top = below + height + EDGE > innerHeight ? at.y - 14 - height : below;
    panel.style.left = `${Math.max(EDGE, Math.min(
        at.x - width / 2, innerWidth - width - EDGE))}px`;
    panel.style.top = `${Math.max(EDGE, top)}px`;
    button.focus({ preventScroll: true });
  }

  function open() {
    panel.hidden = true;
    choice.opened = true;
    choice.input.click();
  }

  async function finish(one, list) {
    if (choice !== one) return;
    choice = null;
    one.input.remove();
    panel.hidden = true;
    const files = [];
    for (const file of list) {
      try {
        files.push({ name: file.name, type: file.type,
                     lastModified: file.lastModified,
                     bytes: await file.arrayBuffer() });
      } catch (error) {
        console.warn(`${file.name} was not read: ${error.message}`);
      }
    }
    chosen(one.id, files);
  }
  const cancel = () => { if (choice) finish(choice, []); };

  function look() {
    if (!choice || choice.opened || !panel.hidden) return;
    choice.byTimer = true;
    open();
  }
  function clicked(e) {
    if (!e.isTrusted) return;
    const { clientX: x, clientY: y } = e.changedTouches?.[0] ?? e;
    if (x !== undefined) at = { x, y };  // Not of a key.
    if (!webKit || !carries) return;
    timers.forEach(clearTimeout);
    timers = LOOKS.map((delay) => setTimeout(look, delay));
    lastLook = performance.now() + LOOKS.at(-1);
  }
  // Which of these counts as the user's click depends on the pointer.
  for (const type of ['pointerup', 'touchend', 'click']) {
    target.addEventListener(type, clicked, { capture: true, passive: true });
  }
  addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') clicked(e);
  }, { capture: true });
  // A chooser that is open keeps the user from getting here.
  addEventListener('pointerdown', (e) => {
    if (!choice || panel.contains(e.target)) return;
    if (choice.byTimer && !choice.retried) {
      carries = false;
      choice.retried = true;
      at = { x: e.clientX, y: e.clientY };
      e.preventDefault();
      e.stopImmediatePropagation();
      showButton();
    } else if (!panel.hidden) {
      cancel();
    }
  }, { capture: true });
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || panel.hidden) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    cancel();
  }, { capture: true });
  button.onclick = open;

  return {
    cancel,
    choose({ id, accept, multiple }) {
      cancel();
      const input = document.createElement('input');
      Object.assign(input, { type: 'file', accept, multiple, tabIndex: -1 });
      input.setAttribute('aria-hidden', 'true');
      // iPadOS shows its menu next to it.
      input.style.cssText = `position:fixed;left:${at.x}px;top:${at.y}px;` +
          'width:1px;height:1px;opacity:0;pointer-events:none';
      document.body.append(input);
      const one = choice = { id, input };
      input.addEventListener('change', () => finish(one, [...input.files]));
      input.addEventListener('cancel', () => finish(one, []));
      if (!webKit && navigator.userActivation?.isActive) open();
      else if (!webKit || !carries || performance.now() > lastLook) showButton();
      // Or else a timer is to come.
    },
  };
}
