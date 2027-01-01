// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The start page: a row of sites, bookmarks among them, and below it every page
// visited, newest first. They are kept in this page's own localStorage, which
// sites cannot read: theirs is the engine's.

import { iconOf, onIcons } from './favicons.js';

const KEY = 'manganese:visits';
const BOOKMARKS = 'manganese:bookmarks';
const MOST = 1000;  // Pages remembered.
const SITES = [  // Always in the row, before bookmarks and the pages visited most.
  { url: 'https://vibe-grimoire.vrwarp.com/', title: 'Vibe Grimoire', letter: 'V' },
  { url: 'https://duckduckgo.com/', title: 'DuckDuckGo', letter: 'D' },
  { url: 'https://news.ycombinator.com/', title: 'Hacker News', letter: 'H' },
];
const TILES = 9;  // More only for bookmarks, which are all shown.
const ROWS = 50;  // Shown at first, and added by each "Show more".

const make = (tag, className, ...children) => {
  const element = document.createElement(tag);
  element.className = className;
  element.append(...children);
  return element;
};

const host = (url) => new URL(url).host.replace(/^www\./, '');
const shortened = (url) => {
  const { pathname, search } = new URL(url);
  let path = pathname + search;
  try {
    path = decodeURI(path);
  } catch {}  // Not UTF-8: as it is.
  return host(url) + (path === '/' ? '' : path);
};

// The site's icon, or else a letter on a color of its own.
export function badge(url, letter) {
  const picture = iconOf(url);
  if (picture) {
    const image = make('img', 'badge icon');
    image.src = picture;
    image.alt = '';
    image.draggable = false;
    return image;
  }
  const name = host(url);
  let hue = 0;
  for (const one of name) hue = (hue * 31 + one.codePointAt(0)) % 360;
  const element = make('span', 'badge', letter ?? [...name][0].toUpperCase());
  element.style.background = `hsl(${hue} 45% 42%)`;
  element.setAttribute('aria-hidden', 'true');
  return element;
}

function day(time) {
  const midnight = new Date().setHours(0, 0, 0, 0);
  if (time >= midnight) return 'Today';
  if (time >= new Date(midnight).setDate(new Date(midnight).getDate() - 1)) {
    return 'Yesterday';
  }
  return new Date(time).toLocaleDateString(undefined,
      { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

// `element` is filled with the start page. `open` is called with the address of
// a page that the user picks.
export function createHome({ element, open }) {
  let visits = [];  // {url, title, time, count}, newest first.
  let rows = ROWS;

  // [{url, title}], in the order they were added.
  function bookmarks() {
    try {
      const saved = JSON.parse(localStorage.getItem(BOOKMARKS));
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  }

  // Again before each change: another window may have added to it.
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      visits = Array.isArray(saved) ? saved : [];
    } catch {
      visits = [];
    }
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(visits));
    } catch (error) {
      console.warn(`The history was not saved: ${error.message}`);
    }
  }

  // An ordinary link, so that it can be reached by keyboard and named by
  // VoiceOver, but it opens in the engine.
  function link(className, url, ...children) {
    const anchor = make('a', className, ...children);
    anchor.href = url;
    anchor.title = url;
    anchor.draggable = false;
    anchor.onclick = (event) => {
      event.preventDefault();
      open(url);
    };
    return anchor;
  }

  function tiles() {
    const fixed = [...SITES];
    for (const one of bookmarks()) {
      if (!fixed.some(({ url }) => url === one.url)) fixed.push(one);
    }
    const often = visits.filter(({ url, count }) => count > 1 &&
                                !fixed.some((site) => site.url === url))
        .sort((a, b) => b.count - a.count || b.time - a.time)
        .slice(0, Math.max(0, TILES - fixed.length));
    return make('div', 'tiles', ...[...fixed, ...often].map(
        ({ url, title, letter }) => link('tile', url, badge(url, letter),
                                 make('span', 'name', title || shortened(url)))));
  }

  function row({ url, title, time }) {
    const remove = make('button', 'remove', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${title || url}`);
    remove.onclick = () => {
      load();
      visits = visits.filter((visit) => visit.url !== url);
      save();
      draw();
    };
    const text = make('span', 'text', make('span', 'name', title || shortened(url)),
                      make('span', 'where', shortened(url)));
    const at = make('time', '', new Date(time).toLocaleTimeString(
        undefined, { hour: 'numeric', minute: '2-digit' }));
    return make('li', '', link('visit', url, badge(url), text, at), remove);
  }

  function recent() {
    if (!visits.length) {
      return [make('h2', '', 'History'),
              make('p', 'empty', 'Pages you visit will be listed here.')];
    }
    const clear = make('button', 'clear', 'Clear history');
    clear.type = 'button';
    // The second tap does it. confirm() would stop frames, too.
    clear.onclick = () => {
      if (clear.dataset.sure) {
        visits = [];
        save();
        draw();
        return;
      }
      clear.dataset.sure = 'yes';
      clear.textContent = 'Tap again to clear all';
    };
    clear.onblur = () => {
      delete clear.dataset.sure;
      clear.textContent = 'Clear history';
    };
    const parts = [make('div', 'bar', make('h2', '', 'History'), clear)];
    let heading = null;
    let list;
    for (const visit of visits.slice(0, rows)) {
      if (day(visit.time) !== heading) {
        heading = day(visit.time);
        list = make('ul', '');
        parts.push(make('h3', '', heading), list);
      }
      list.append(row(visit));
    }
    if (visits.length > rows) {
      const more = make('button', 'more', 'Show more');
      more.type = 'button';
      more.onclick = () => {
        rows += ROWS;
        draw();
      };
      parts.push(more);
    }
    return parts;
  }

  function draw() {
    element.replaceChildren(tiles(), ...recent());
  }

  onIcons(() => { if (!element.hidden) draw(); });

  return {
    get isOpen() { return !element.hidden; },
    show() {
      load();
      rows = ROWS;
      draw();
      element.hidden = false;
      element.scrollTop = 0;
    },
    hide() { element.hidden = true; },
    bookmarked: (url) => bookmarks().some((one) => one.url === url),
    // Returns whether it is one now.
    toggleBookmark(url, title) {
      const all = bookmarks();
      const rest = all.filter((one) => one.url !== url);
      const added = rest.length === all.length;
      if (added) rest.push({ url, title: title.slice(0, 200) });
      try {
        localStorage.setItem(BOOKMARKS, JSON.stringify(rest));
      } catch (error) {
        console.warn(`The bookmark was not saved: ${error.message}`);
        return !added;
      }
      return added;
    },
    // `again`: reached by going back, forward or reloading.
    visited(url, again) {
      if (!/^https?:/i.test(url)) return;
      load();
      const old = visits.find((visit) => visit.url === url);
      visits = visits.filter((visit) => visit !== old);
      visits.unshift({ url, title: old?.title ?? '', time: Date.now(),
                       count: (old?.count ?? 0) + (again && old ? 0 : 1) });
      visits.length = Math.min(visits.length, MOST);
      save();
      if (!element.hidden) draw();
    },
    titled(url, title) {
      load();
      const visit = visits.find((one) => one.url === url);
      if (!visit || visit.title === title) return;
      visit.title = title.slice(0, 200);
      save();
      if (!element.hidden) draw();
    },
  };
}
