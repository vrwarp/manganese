// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The on-screen keyboard. All typing goes to a hidden field, mostly `keys`,
// and one stays focused so that a hardware keyboard works on any page. Its
// inputmode says whether the on-screen one shows, and which: WebKit follows a
// change to it at once, where focusing a field shows a keyboard only during a
// tap, and the engine's answer to the tap comes after that. The focus moves to
// one of the other `fields` (autofill.js) while the page's field is one that
// this browser can fill: straight from one to the next, which keeps the
// keyboard up.

export function createKeyboard({ keys, fields, view, send }) {
  let field = keys;  // The one that takes the typing now.
  let used = false;  // The page in view was tapped or clicked.
  let covered = false;  // The view was made shorter, to end at the keyboard.
  keys.inputMode = 'none';

  function use(next) {
    if (next === field) return;
    const last = field;
    field = next;
    // The new one must be there to take the focus, and the old one until then.
    if (next.form) next.form.hidden = false;
    if (fields.contains(document.activeElement)) {
      next.focus({ preventScroll: true });
    }
    fields.show(next);
    last.inputMode = 'none';
  }

  // The arrows above an on-screen keyboard would take the focus to another
  // field of a form here, which says nothing of where the page's is.
  document.getElementById('fields').addEventListener('focusin', (e) => {
    if (e.target !== field && e.relatedTarget === field) {
      field.focus({ preventScroll: true });
    }
  });

  // The user put the keyboard away. Not when the whole window lost the focus:
  // then the field is still the active element. Nor when the focus only moves.
  document.getElementById('fields').addEventListener('focusout', (e) => {
    if (document.activeElement === e.target ||
        fields.contains(e.relatedTarget) || e.target !== field) {
      return;
    }
    field.inputMode = 'none';
    use(keys);
    keys.inputMode = 'none';
  });

  // Safari lays the keyboard over this page, and may push the page up to show
  // the field. The engine's page is made to fit what is left instead.
  const viewport = window.visualViewport;
  function fit() {
    const cover = document.activeElement === field &&
        field.inputMode !== 'none' && viewport.scale < 1.01 &&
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
    focus() { field.focus({ preventScroll: true }); },
    tapped() { used = true; },
    committed() { used = false; },
    // Another tab is in front: its keyboard shows once it is tapped.
    reset() {
      used = false;
      field.inputMode = 'none';
      use(keys);
      fit();
    },
    // From the engine, after each tap and when it changes. As in Chrome, a page
    // that focuses a field on its own gets no keyboard until it is used.
    change({ mode, kind, tapped }) {
      const next = mode === 'none' ? keys : fields.for(kind);
      if (next === field && mode === field.inputMode) return;
      if (mode === 'none' || tapped || used || field.inputMode !== 'none') {
        // Without the focus here there is no keyboard to change, and the next
        // tap should not bring up one before the engine has answered it.
        if (next !== keys && !fields.contains(document.activeElement)) return;
        next.inputMode = mode;  // Before it takes the focus.
        use(next);
        fit();
      }
    },
  };
}
