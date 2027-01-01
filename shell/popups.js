// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Pop-ups: windows that pages open with a size of their own. Each is a tab to the
// engine, which draws one of them next to the ordinary tab, in a window over the
// page. A tap beside it puts it away as a bubble, unless it is pinned: then the
// page below can be used meanwhile. A button makes an ordinary tab of it.

import { badge } from './home.js';
import { onIcons } from './favicons.js';
import { createBubble, createFloating } from './floating.js';

const SIZE = { width: 500, height: 600 };  // For the page, if it gives none.
const FRAME = { width: 2, height: 38 };    // What the window adds to that.

// `view` takes the input of the page in front, so it is laid over the window
// while that is the pop-up's. `surface` in it gets the events. `front()` is the
// ordinary tab.
export function createPopups({ view, surface, pane, panel, screen, front,
                               activate, promote, close }) {
  const scrim = document.createElement('div');
  scrim.id = 'popup-scrim';
  scrim.hidden = true;
  document.body.append(scrim);
  const bar = document.createElement('div');
  bar.className = 'popup-bar';
  const title = document.createElement('span');
  const button = (label, drawing, act) => {
    const made = document.createElement('button');
    made.type = 'button';
    made.title = label;
    made.setAttribute('aria-label', label);
    made.innerHTML = `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">${drawing}</svg>`;
    made.onclick = () => act(open);
    return made;
  };
  const pin = button('Keep open',
      '<path d="M7.5 3h5l-.6 5 2.6 3H5.5l2.6-3zM10 11v6"/>', (tab) => {
        tab.popup.pinned = !tab.popup.pinned;
        if (active === tab) show(tab, tabs);
        else putAway();  // The page is in use, so it is no longer over it.
      });
  bar.append(title, pin,
      button('Collapse to a bubble', '<path d="M5 10h10"/>', () => putAway()),
      button('Open as tab', '<path d="M8 4H4.5v11.5H16V12M11 4h5v5M16 4l-7 7"/>',
             (tab) => promote(tab)),
      button('Close pop-up', '<path d="m5 5 10 10M15 5 5 15"/>', (tab) => close(tab)));
  panel.prepend(bar);

  let tabs = [];
  let active = null;  // The tab in front.
  let open = null;    // The pop-up in the window, in front or not.
  const bubbles = new Map();  // By tab, of those put away.

  const floating = createFloating({
    panel, bar, size: SIZE,
    changed() { if (open) open.popup.place = floating.place(); },
    laid() {
      if (active !== open) return;
      const { left, top, width, height } = screen.getBoundingClientRect();
      Object.assign(view.style, { left: `${left}px`, top: `${top}px`,
                                  width: `${width}px`, height: `${height}px` });
    },
  });

  function putAway() {
    open.popup.away = true;
    if (active === open) activate(front());
    else show(active, tabs);
  }
  scrim.onpointerdown = (event) => {
    event.preventDefault();
    putAway();
  };

  // The site, which is the browser's word, and then the page's own.
  function name(tab) {
    const host = URL.parse(tab.url ?? '')?.host;
    return [host || 'New window', tab.title].filter(Boolean).join(' — ');
  }

  const iconFor = (tab) => (/^https?:/i.test(tab.url ?? '') ? badge(tab.url)
      : Object.assign(document.createElement('span'), { textContent: '↗' }));
  onIcons(() => {
    for (const [tab, bubble] of bubbles) bubble.setIcon(iconFor(tab));
  });

  function bubbleFor(tab) {
    const made = createBubble({
      icon: iconFor(tab), label: () => name(tab), open: () => activate(tab),
      at: tab.popup.bubble ??= { y: innerHeight - (3 + 1.2 * bubbles.size) * 56 },
    });
    bubbles.set(tab, made);
    made.show(true);
  }

  // `tab` is in front now; `all` are those there are.
  function show(tab, all) {
    tabs = all;
    active = tab;
    const before = open;
    if (tab.popup) {
      tab.popup.away = false;
      open = tab;
    } else if (!open?.popup?.pinned || open.popup.away || !all.includes(open)) {
      open = null;
    }
    for (const [one, bubble] of bubbles) {
      if (one === open || !one.popup || !all.includes(one)) {
        bubble.remove();
        bubbles.delete(one);
      }
    }
    for (const one of all) {
      if (one.popup && one !== open && !bubbles.has(one)) bubbleFor(one);
    }
    scrim.hidden = active !== open || open.popup.pinned;
    panel.hidden = !open;
    panel.classList.toggle('in-front', active === open);
    view.classList.toggle('over-popup', active === open);
    if (active !== open) {
      Object.assign(view.style, { left: '', top: '', width: '', height: '' });
    }
    if (!open) {
      floating.set(false);
      return;
    }
    pin.setAttribute('aria-pressed', !!open.popup.pinned);
    title.textContent = name(open);
    floating.set(true);
    if (open === before) return;
    // Until it is drawn, the canvas has the last pop-up's picture.
    screen.classList.add('stale');
    const { place, width, height } = open.popup;
    if (place) floating.move(place);
    else floating.center((width || SIZE.width) + FRAME.width,
                         (height || SIZE.height) + FRAME.height);
    open.popup.place = floating.place();
  }

  // A press on the one of the two pages that is not in front brings it there,
  // and is for the page too.
  function passOn(event) {
    event.preventDefault();
    surface.dispatchEvent(new event.constructor(event.type, event));
  }
  for (const type of ['pointerdown', 'wheel']) {
    screen.addEventListener(type, (event) => {
      if (!open || active === open) return;
      activate(open);
      passOn(event);
    }, { passive: false });
    pane.addEventListener(type, (event) => {
      if (active !== open || view.contains(event.target)) return;
      activate(front());
      if (event.target.tagName === 'CANVAS') passOn(event);
    }, { capture: true, passive: false });
  }
  // The toolbar and the tabs are about the page below.
  document.querySelector('header').addEventListener('pointerdown', () => {
    if (active === open && open) activate(front());
  }, { capture: true });

  return {
    show,
    // The pop-up in the window, or null.
    get open() { return open; },
    drawn() { screen.classList.remove('stale'); },
    renamed(tab) {
      if (tab === open) title.textContent = name(tab);
    },
  };
}
