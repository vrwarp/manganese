// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The tabs: their order, which is in front, the strip that shows them, and what
// is kept of them for the next start. Each tab's page is the engine's, made when
// the tab is first shown; shell.js talks to it and keeps the tab's fields
// current. With one tab the strip is hidden, as Safari's is, and its button for
// a new tab is in the toolbar instead.

import { letterOf } from './keys.js';
import { badge } from './home.js';
import { iconOf, onIcons } from './favicons.js';

const KEY = 'manganese:tabs';
const MOST = 100;    // Tabs.
const REOPEN = 25;   // Closed tabs remembered.

const isWeb = (url) => /^https?:/i.test(url ?? '');
const hostOf = (url) => {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return '';
  }
};

// `element` is the strip; `header` holds the buttons for a new tab.
// onActivate(tab) is called when another tab comes to the front, and
// onClose(tab) to close one that the engine holds, which answers with
// removed() unless the page objects.
// onRemove(tab) says that one not in front is gone.
// `another`: this is a window that the user opened from one that was there. It
// starts with a new tab, and keeps its tabs for as long as it is open, apart from
// those that the first window keeps for next time.
export function createTabs({ element, header, appleHost, another, onActivate,
                             onClose, onRemove }) {
  const storage = another ? sessionStorage : localStorage;
  const list = element.querySelector('[role=tablist]');
  const tabs = [];
  const closed = [];  // {url, title, index}, the latest last.
  let active = null;
  let ground = null;  // The ordinary tab shown, which a pop-up may lie over.
  let nextId = 0;  // The engine numbers the tabs that pages open below zero.
  let saveTimer = 0;

  const make = (values) => ({
    id: values.id ?? ++nextId,
    key: crypto.randomUUID(),  // What its history is kept by (tab-store.js).
    url: undefined,  // Of the page, once it has one.
    pending: undefined,  // The address being loaded, or to be loaded.
    sent: false,  // The engine has been asked for it.
    title: '',
    home: false,  // The start page lies over it.
    back: false,
    forward: false,
    moving: false,  // Going back or forward, or reloading.
    live: false,  // The engine holds its page.
    returnTo: null,  // The tab to go back to if this one closes first.
    blocked: null,  // Pop-ups not opened: {origin, count, openable}.
    popup: null,  // {width, height} if it is one. See popups.js. Not in the strip.
    ...values,
  });

  const label = (tab) => tab.home ? 'New tab'
      : tab.title || hostOf(tab.pending ?? tab.url) || 'New tab';

  function view(tab) {
    const item = document.createElement('div');
    item.className = 'tab';
    const select = document.createElement('button');
    select.type = 'button';
    select.className = 'select';
    select.setAttribute('role', 'tab');
    const name = document.createElement('span');
    select.append(name);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'close';
    close.textContent = '×';
    item.append(select, close);
    select.onclick = () => activate(tab);
    close.onclick = () => requestClose(tab);
    // The middle button closes, as in a browser.
    item.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    item.addEventListener('auxclick', (e) => {
      if (e.button === 1) requestClose(tab);
    });
    draggable(tab, item);
    return { item, select, name, close, badge: null, badged: null };
  }

  // Drag a tab along the strip to move it. A finger scrolls the strip, so it
  // first has to rest on the tab. Followed on the window, as moving the tab's
  // element would end its capture of the pointer.
  function draggable(tab, item) {
    let dragged = false;  // The release that ends a drag is not a click.
    item.addEventListener('click', (e) => {
      if (dragged) e.stopPropagation();
      dragged = false;
    }, { capture: true });
    item.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.close')) return;
      const ends = new AbortController();
      const options = { signal: ends.signal };
      let dragging = false;
      dragged = false;
      const begin = () => {
        dragging = dragged = true;
        item.classList.add('dragging');
        activate(tab);
      };
      const timer = e.pointerType === 'touch' ? setTimeout(begin, 350) : 0;
      const end = () => {
        clearTimeout(timer);
        ends.abort();
        if (!dragging) return;
        item.classList.remove('dragging');
        save();
      };
      addEventListener('pointermove', (move) => {
        if (move.pointerId !== e.pointerId) return;
        if (!dragging) {
          if (Math.hypot(move.clientX - e.clientX,
                         move.clientY - e.clientY) <= 8) {
            return;
          }
          if (e.pointerType === 'touch') return end();  // It is a scroll.
          begin();
        }
        const to = tabs.filter((one) => {
          if (one === tab) return false;
          const box = one.view.item.getBoundingClientRect();
          return move.clientX > box.left + box.width / 2;
        }).length;
        if (tabs.indexOf(tab) === to) return;
        tabs.splice(tabs.indexOf(tab), 1);
        tabs.splice(to, 0, tab);
        render();
      }, options);
      addEventListener('pointerup', end, options);
      addEventListener('pointercancel', end, options);
      addEventListener('touchmove', (move) => {
        if (dragging) move.preventDefault();
      }, { ...options, passive: false });
    });
  }

  function render() {
    const several = tabs.filter((tab) => !tab.popup).length > 1;
    const front = ground;
    // The page is made shorter or taller only as the second tab comes or goes.
    document.documentElement.toggleAttribute('data-tabs', several);
    element.hidden = !several;
    header.querySelector('#new-tab-alone').hidden = several;
    tabs.forEach((tab, index) => {
      tab.view ??= view(tab);
      const { item, select, name, close } = tab.view;
      const text = label(tab);
      const page = tab.home ? '' : tab.pending ?? tab.url;
      const of = isWeb(page) ? hostOf(page) : '';
      const shows = of && (iconOf(page) ?? of);
      if (tab.view.badged !== shows) {
        tab.view.badged = shows;
        tab.view.badge?.remove();
        tab.view.badge = of ? badge(page) : null;
        if (tab.view.badge) select.prepend(tab.view.badge);
      }
      name.textContent = text;
      select.title = text;
      item.hidden = !!tab.popup;
      select.setAttribute('aria-selected', tab === front);
      close.setAttribute('aria-label', `Close ${text}`);
      item.classList.toggle('active', tab === front);
      item.classList.toggle('asleep', !!tab.asleep);
      // Moved only if out of place: moving an element ends a press on it.
      if (list.children[index] !== item) {
        list.insertBefore(item, list.children[index] ?? null);
      }
    });
  }

  function reveal() {
    active?.view?.item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (!active) return;
    const ordinary = tabs.filter((tab) => !tab.popup);
    const kept = ordinary.map((tab) => {
      const url = tab.url ?? tab.pending;
      return !tab.home && isWeb(url) ? { url, title: tab.title, key: tab.key } : {};
    });
    try {
      storage.setItem(KEY, JSON.stringify(
          { tabs: kept, active: ordinary.indexOf(ground) }));
    } catch (error) {
      console.warn(`The tabs were not saved: ${error.message}`);
    }
  }

  // After any change to a tab's fields.
  function changed() {
    render();
    saveTimer ||= setTimeout(save, 300);
  }

  function activate(tab) {
    if (tab === active || !tabs.includes(tab)) return;
    // The user went elsewhere: closing either no longer leads back.
    if (active && tab.returnTo !== active) active.returnTo = null;
    active = tab;
    if (!tab.popup) ground = tab;
    changed();
    reveal();
    onActivate(tab);
  }

  // Adds `tab`, after `after` and whatever it already opened, or at the end.
  function insert(tab, after) {
    let index = tabs.length;
    if (after && tabs.includes(after)) {
      index = tabs.indexOf(after) + 1;
      while (tabs[index]?.opener === after.id) ++index;
    }
    tabs.splice(index, 0, tab);
  }

  function open({ url, opener, background = false, index } = {}) {
    if (tabs.length >= MOST) return null;
    const tab = make({ pending: url, home: !url, opener: opener?.id });
    if (index === undefined) insert(tab, opener);
    else tabs.splice(index, 0, tab);
    if (background) changed();
    else activate(tab);
    return tab;
  }

  // A tab that the engine made, for a pop-up or a link. It has no address until
  // its page commits one.
  function adopt({ id, opener, foreground, popup }) {
    const from = byId(opener);
    const tab = make({ opener, live: true, id, popup: popup ?? null,
                       returnTo: foreground ? from : null });
    insert(tab, from);
    if (foreground) activate(tab);
    else changed();
    return tab;
  }

  const byId = (id) => tabs.find((tab) => tab.id === id);

  function remove(tab) {
    const index = tabs.indexOf(tab);
    if (index < 0) return;
    const url = tab.url ?? tab.pending;
    if (isWeb(url)) {
      closed.push({ url, index });
      if (closed.length > REOPEN) closed.shift();
    }
    tabs.splice(index, 1);
    tab.view?.item.remove();
    for (const one of tabs) {
      if (one.returnTo === tab) one.returnTo = null;
    }
    if (tab === ground) ground = null;
    if (tab !== active && ground) {
      changed();
      onRemove(tab);
      return;
    }
    if (tab === active) active = null;
    // As in Chrome: back to the page that opened it, or else the neighbor. From a
    // pop-up, to the page that it was over.
    const ordinary = tabs.filter((one) => !one.popup);
    if (!ordinary.length) open();
    else if (ground) activate(ground);
    else if (ordinary.includes(tab.returnTo)) activate(tab.returnTo);
    else activate(ordinary.find((one) => tabs.indexOf(one) >= index) ??
                  ordinary.at(-1));
  }

  // Makes an ordinary tab of a pop-up.
  function promote(tab) {
    tab.popup = null;
    ground = tab;
    changed();
    reveal();
    onActivate(tab);
  }

  function requestClose(tab) {
    if (tab.live) onClose(tab);
    else remove(tab);
  }

  function reopen() {
    const last = closed.pop();
    if (last) open({ url: last.url, index: Math.min(last.index, tabs.length) });
  }

  // The tabs of the last time, and one for `url` if the address names it and no
  // tab has it. Only the one in front is to be loaded now. That is a new one if
  // the last time ended badly, as its page may do it again.
  function start(url, endedBadly) {
    let saved = null;
    try {
      saved = JSON.parse(storage.getItem(KEY));
    } catch {}
    for (const one of Array.isArray(saved?.tabs) ? saved.tabs : []) {
      if (tabs.length >= MOST) break;
      const page = isWeb(one?.url) ? one.url : undefined;
      tabs.push(make({ pending: page, home: !page,
                       title: page ? String(one.title ?? '') : '',
                       ...typeof one?.key === 'string' && { key: one.key } }));
    }
    let front = tabs[saved?.active] ?? tabs[0];
    if (url) {
      front = tabs.find((tab) => tab.pending === url) ??
          tabs[tabs.push(make({ pending: url })) - 1];
    }
    if (front && (url || front.home || !endedBadly)) activate(front);
    else open();
  }

  // Where this browser lets them through. iPadOS closes an installed app with
  // Command-W, without a beforeunload event, so on Apple's systems Control does
  // as well.
  function keydown(e) {
    const mod = e.ctrlKey !== e.metaKey && (e.ctrlKey || appleHost);
    const letter = letterOf(e);
    // AZERTY has the digits with Shift, so there it is the key that counts.
    const digit = Number(/^[1-9]$/.test(e.key) ? e.key
        : /^Digit([1-9])$/.exec(e.code)?.[1]);
    let act = null;
    if (e.ctrlKey && e.key === 'Tab') {
      const ordinary = tabs.filter((tab) => !tab.popup);
      act = () => activate(ordinary[(ordinary.indexOf(ground) +
          (e.shiftKey ? ordinary.length - 1 : 1)) % ordinary.length]);
    } else if (!mod || e.altKey) {
      return;
    } else if (letter === 't') {
      act = e.shiftKey ? reopen : () => open();
    } else if (letter === 'w' && !e.shiftKey) {
      act = () => {
        // The window goes with its last tab, if it is one that may be closed.
        if (another && tabs.length === 1) close();
        else requestClose(active);
      };
    } else if (letter === 'n' && !e.shiftKey) {
      const address = new URL(location.href);
      address.hash = 'window=another';
      // Without `noopener` it would begin with a copy of sessionStorage.
      act = () => window.open(address, '_blank', 'noopener');
    } else if (digit && !letter && !e.shiftKey) {
      const ordinary = tabs.filter((tab) => !tab.popup);
      act = () => activate(ordinary.at(digit === 9 ? -1 : digit - 1));
    }
    if (!act || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) act();
  }
  addEventListener('keydown', keydown, { capture: true });

  for (const button of header.querySelectorAll('.new-tab')) {
    button.onclick = () => open();
  }
  onIcons(render);
  addEventListener('pagehide', save);
  new ResizeObserver(reveal).observe(element);

  return {
    get active() { return active; },
    // The one that the toolbar is about.
    get front() { return ground ?? active; },
    get all() { return [...tabs]; },
    byId, promote, open, adopt, activate, changed, save, start, remove, reopen,
    close: requestClose,
  };
}
