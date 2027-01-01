// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The engine's file chooser, as one of this page's. A browser opens one only for
// a click, and the click that the page inside had reached the engine, and came
// back from it, in messages. Most browsers remember it for some seconds. WebKit
// does not carry it over a message: there a button next to the click opens it.
//
// WebKit does carry a click into a timer that was set while it was handled, and
// so could do without the button. But iPadOS has its menu of sources grow out of
// what was clicked, which is then all of the page: a splash across the screen.

const webKit = navigator.vendor === 'Apple Computer, Inc.';
const EDGE = 8;

// `target` takes the page's input. chosen(id, files) gets what was chosen.
export function createFileChooser({ target, panel, button, chosen }) {
  let choice = null;
  let at = { x: innerWidth / 2, y: innerHeight / 2 };  // The last click.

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

  target.addEventListener('pointerup', ({ clientX: x, clientY: y }) => {
    at = { x, y };
  }, { capture: true });
  addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !panel.contains(e.target)) cancel();
  }, { capture: true });
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || panel.hidden) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    cancel();
  }, { capture: true });
  button.onclick = () => {
    panel.hidden = true;
    choice.input.click();
  };

  return {
    cancel,
    choose({ id, accept, multiple }) {
      cancel();
      const input = document.createElement('input');
      Object.assign(input, { type: 'file', accept, multiple, hidden: true });
      document.body.append(input);
      const one = choice = { id, input };
      input.addEventListener('change', () => finish(one, [...input.files]));
      input.addEventListener('cancel', () => finish(one, []));
      if (!webKit && navigator.userActivation?.isActive) input.click();
      else showButton();
    },
  };
}
