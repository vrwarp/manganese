// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The context menu. Blink decides when one is wanted and says what is under the
// pointer; this page draws it and carries out the choice.

import { appleHost } from './clipboard.js';

const isWeb = (url) => /^https?:/i.test(url ?? '');

// This page, showing `url` instead.
function addressFor(url) {
  const address = new URL(location.href);
  const parameters = new URLSearchParams(address.hash.slice(1));
  parameters.set('url', url);
  address.hash = parameters;
  return address.href;
}

export function createMenu({ view, getScale, clipboard, navigate, step, reload,
                             canGo, focusPage }) {
  let open = null;  // {data, backdrop, list}

  // Removes the menu, telling the engine what was chosen if that is for it.
  function close(action = '', restoreFocus = true) {
    if (!open) return;
    const { data, backdrop } = open;
    open = null;
    backdrop.remove();
    clipboard.send({ type: 'menu', id: data.id, action });
    if (restoreFocus) focusPage();
  }

  // The groups of [label, action, enabled, shortcut] that suit what was clicked.
  function itemsFor(data) {
    const key = (letter, shift) => appleHost
        ? `${shift ? '⇧' : ''}⌘${letter}`
        : `Ctrl+${shift ? 'Shift+' : ''}${letter}`;
    const engine = (action) => () => close(action);
    // These write, so the write begins during the choice itself.
    const copy = (action, types) => () => {
      clipboard.expectWrite(types);
      close(action);
    };
    const text = (value) => () => {
      clipboard.writeText(value);
      close();
    };
    const go = (url) => () => {
      close();
      navigate(url);
    };
    const groups = [];
    const { link, src } = data;
    if (link) {
      const items = [];
      if (isWeb(link)) {
        items.push(['Open link', go(link)]);
        items.push(['Open link in new browser tab', () => {
          window.open(addressFor(link), '_blank', 'noopener');
          close();
        }]);
      }
      items.push(['Copy link address', text(link)]);
      groups.push(items);
    }
    if (data.image) {
      const items = [];
      if (isWeb(src)) items.push(['Open image', go(src)]);
      items.push(['Save image', engine('saveImage')]);
      items.push(['Copy image', copy('copyImage', ['image/png'])]);
      if (src) items.push(['Copy image address', text(src)]);
      groups.push(items);
    }
    const types = ['text/plain', 'text/html'];
    if (data.editable) {
      // Reading the clipboard must begin during the choice, too.
      const paste = (command) => () => {
        clipboard.paste(command).then((done) => {
          if (!done) notice('The clipboard could not be read. Try ' +
              `${key('V')}, or this browser's Paste.`);
        });
        close();
      };
      groups.push([
        ['Undo', engine('Undo'), data.undo, key('Z')],
        ['Redo', engine('Redo'), data.redo, key('Z', true)],
      ], [
        ['Cut', copy('Cut', types), data.cut, key('X')],
        ['Copy', copy('Copy', types), data.copy, key('C')],
        ['Paste', paste('Paste'), data.paste, key('V')],
        ['Paste as plain text', paste('PasteAndMatchStyle'), data.paste,
         key('V', true)],
        ['Select all', engine('SelectAll'), data.selectAll, key('A')],
      ]);
    } else if (data.selection) {
      groups.push([['Copy', copy('Copy', types), true, key('C')]]);
    }
    if (!groups.length) {
      const leave = (move) => () => {
        close();
        move();
      };
      groups.push([
        ['Back', leave(() => step(-1)), canGo(-1)],
        ['Forward', leave(() => step(1)), canGo(1)],
        ['Reload', leave(reload)],
      ]);
    }
    return groups;
  }

  function notice(message) {
    const note = document.createElement('div');
    note.className = 'prompt notice';
    note.setAttribute('role', 'status');
    note.textContent = message;
    view.querySelector('.prompts').append(note);
    setTimeout(() => note.remove(), 6000);
  }

  function show(data) {
    close('', false);
    const backdrop = document.createElement('div');
    backdrop.className = 'menu-backdrop';
    const list = document.createElement('div');
    list.className = 'menu';
    list.setAttribute('role', 'menu');
    list.setAttribute('aria-label', 'Page actions');
    list.tabIndex = -1;
    for (const [index, group] of itemsFor(data).entries()) {
      if (index) {
        const line = document.createElement('div');
        line.setAttribute('role', 'separator');
        list.append(line);
      }
      for (const [label, act, enabled = true, shortcut] of group) {
        const item = document.createElement('button');
        item.type = 'button';
        item.setAttribute('role', 'menuitem');
        item.tabIndex = -1;
        const name = document.createElement('span');
        name.textContent = label;
        item.append(name);
        if (shortcut) {
          const hint = document.createElement('kbd');
          hint.textContent = shortcut;
          hint.setAttribute('aria-hidden', 'true');
          item.append(hint);
        }
        if (!enabled) item.setAttribute('aria-disabled', 'true');
        // Not the release of the press that opened the menu.
        let pressed = false;
        item.addEventListener('pointerdown', () => { pressed = true; });
        item.addEventListener('click', (e) => {
          if (enabled && (pressed || e.detail === 0)) act();
        });
        list.append(item);
      }
    }
    backdrop.append(list);
    document.body.append(backdrop);
    open = { data, backdrop, list };

    // Beside the point, and within the view: above it under a finger.
    const box = view.getBoundingClientRect();
    const x = box.left + data.x / getScale();
    const y = box.top + data.y / getScale();
    list.style.maxHeight = `${box.height - 8}px`;
    const { offsetWidth: width, offsetHeight: height } = list;
    const left = x + width + 4 <= box.right ? x : x - width;
    const below = data.touch ? y - height - 12 < box.top : true;
    let top = below ? y + (data.touch ? 24 : 0) : y - height - 12;
    if (top + height + 4 > box.bottom) top = y - height;
    const within = (value, low, high) => Math.max(low, Math.min(value, high));
    list.style.left = `${within(left, box.left + 4, box.right - width - 4)}px`;
    list.style.top = `${within(top, box.top + 4, box.bottom - height - 4)}px`;

    if (data.keyboard) list.querySelector('[role=menuitem]').focus();
    else list.focus({ preventScroll: true });

    // A press outside only closes, as in a browser.
    backdrop.addEventListener('pointerdown', (e) => {
      if (e.target !== backdrop) return;
      e.preventDefault();
      close();
    });
    backdrop.addEventListener('wheel', (e) => {
      if (e.target !== backdrop) return;
      e.preventDefault();
      close();
    }, { passive: false });
    backdrop.addEventListener('contextmenu', (e) => e.preventDefault());
    list.addEventListener('keydown', (e) => {
      const items = [...list.querySelectorAll('[role=menuitem]')];
      const at = items.indexOf(document.activeElement);
      const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1,
                   Home: 0, End: -1 }[e.key];
      if (to !== undefined) {
        items.at(to % items.length).focus();
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        close();
      } else if (e.key === 'Enter' || e.key === ' ') {
        return;  // The button's own click.
      }
      e.preventDefault();
      e.stopPropagation();
    });
  }

  addEventListener('resize', () => close());

  return {
    show,
    close: () => close(),
    get isOpen() { return !!open; },
  };
}
