// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Says that the page in front was not let open a pop-up, and offers to open it
// after all. The engine names the site by its origin; nothing here is text that
// a page wrote.

// open(tab) opens what was blocked in `tab`; allow(origin) remembers the site.
export function createPopupNotice({ prompts, open, allow, focusPage }) {
  const box = document.createElement('div');
  box.className = 'prompt popup-notice';
  box.setAttribute('role', 'status');
  box.hidden = true;
  const text = document.createElement('span');
  const button = (label) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    return element;
  };
  const once = button('Open once');
  const always = button('Always allow for this site');
  const close = button('×');
  close.setAttribute('aria-label', 'Close');
  box.append(text, once, always, close);
  prompts.append(box);

  let tab = null;  // Whose notice is up.

  const done = (act) => () => {
    const from = tab;
    const { origin } = from.blocked;
    from.blocked = null;
    box.hidden = true;
    focusPage();
    act(from, origin);
  };
  once.onclick = done((from) => open(from));
  always.onclick = done((from, origin) => {
    allow(origin);
    open(from);
  });
  close.onclick = done(() => {});

  return {
    // For the tab now in front, or again when its state changed.
    show(front) {
      tab = front;
      const blocked = front?.blocked;
      box.hidden = !blocked;
      if (!blocked) return;
      const { origin, count, openable, tooMany } = blocked;
      const site = /^https?:/.test(origin) ? origin : 'this page';
      const what = count > 1 ? `${count} pop-ups` : 'Pop-up';
      text.textContent = tooMany ? `Too many tabs: ${what.toLowerCase()} not opened`
          : `${what} blocked from ${site}`;
      once.hidden = !openable || tooMany;
      always.hidden = tooMany || !/^https?:/.test(origin);
    },
  };
}
