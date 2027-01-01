// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The on-screen keyboard. All typing goes to one hidden field, `keys`, which
// stays focused so that a hardware keyboard works on any page. Its inputmode
// says whether the on-screen one shows, and which: WebKit follows a change to it
// at once, where focusing a field shows a keyboard only during a tap, and the
// engine's answer to the tap comes after that.

export function createKeyboard({ keys, view, send }) {
  let used = false;  // The page in view was tapped or clicked.
  let covered = false;  // The view was made shorter, to end at the keyboard.
  keys.inputMode = 'none';

  // The user put the keyboard away. Not when the whole window lost the focus:
  // then the field is still the active element.
  keys.addEventListener('blur', () => {
    if (document.activeElement !== keys) keys.inputMode = 'none';
  });

  // Safari lays the keyboard over this page, and may push the page up to show
  // the field. The engine's page is made to fit what is left instead.
  const viewport = window.visualViewport;
  function fit() {
    const cover = document.activeElement === keys &&
        keys.inputMode !== 'none' && viewport.scale < 1.01 &&
        viewport.height < innerHeight - 40;
    if (cover) {
      document.body.style.height = `${viewport.height}px`;
      scrollTo(0, 0);
    } else if (covered) {
      document.body.style.height = '';
    }
    covered = cover;
  }
  viewport?.addEventListener('resize', fit);
  viewport?.addEventListener('scroll', fit);
  new ResizeObserver(() => { if (covered) send('showFocus'); }).observe(view);

  return {
    // Takes the keys, without showing a keyboard if none was there.
    focus() { keys.focus({ preventScroll: true }); },
    tapped() { used = true; },
    committed() { used = false; },
    // From the engine, after each tap and when it changes. As in Chrome, a page
    // that focuses a field on its own gets no keyboard until it is used.
    change({ mode, tapped }) {
      if (mode === keys.inputMode) return;
      if (mode === 'none' || tapped || used || keys.inputMode !== 'none') {
        keys.inputMode = mode;
        fit();
      }
    },
  };
}
