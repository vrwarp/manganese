// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What each site may do, and what it has stored here: a list, with the site in
// front first, to change or clear. Changes take effect at once.

import { NAMES } from './permissions.js';

const element = (name, values = {}, ...children) => {
  const made = Object.assign(document.createElement(name), values);
  made.append(...children);
  return made;
};

// `current()` is the front page's origin, or null. `clear(origin)` resolves once
// what the site stored is gone.
export function createSiteSettings({ permissions, current, clear }) {
  const list = element('div');
  const close = element('button', { value: '', textContent: 'Done' });
  // The heading gets the focus, or else the first of the lists would, which
  // iPadOS opens then.
  const dialog = element('dialog', { id: 'site-settings' },
      element('h1', { textContent: 'Sites', tabIndex: -1, autofocus: true }), list,
      element('form', { method: 'dialog' }, close));
  document.body.append(dialog);

  function permission(origin, name) {
    const choice = element('select', {
      onchange() { permissions.set(origin, name, choice.value || undefined); },
    }, ...[['', name === 'popups' ? 'Block' : 'Ask'], ['allow', 'Allow'],
           ...(name === 'popups' ? [] : [['block', 'Block']])]
        .map(([value, textContent]) => element('option', { value, textContent })));
    choice.value = permissions.get(origin, name) ?? '';
    return element('label', { className: 'setting' },
                   element('span', { textContent: NAMES[name] }), choice);
  }

  function site(origin) {
    const state = element('small', { role: 'status' });
    const button = element('button', { type: 'button', textContent: 'Clear' });
    // The second tap does it: there is no taking it back.
    button.onclick = async () => {
      if (!button.dataset.sure) {
        button.dataset.sure = 'yes';
        button.textContent = 'Tap again to clear';
        return;
      }
      delete button.dataset.sure;
      button.textContent = 'Clear';
      button.disabled = true;
      try {
        await clear(origin);
        state.textContent = 'Cleared';
      } catch (error) {
        state.textContent = `Not cleared: ${error.message}`;
      }
      button.disabled = false;
    };
    button.onblur = () => {
      delete button.dataset.sure;
      button.textContent = 'Clear';
    };
    state.textContent = 'What the site stored, and cookies';
    return element('section', {},
        element('h2', { textContent: origin.replace(/^https:\/\//, '') }),
        ...Object.keys(NAMES).map((name) => permission(origin, name)),
        element('div', { className: 'setting' },
                element('span', { textContent: 'Data' }, state), button));
  }

  return {
    open() {
      const front = current();
      const origins = new Set([...(front ? [front] : []),
                               ...Object.keys(permissions.list()).sort()]);
      list.replaceChildren(...[...origins].map(site));
      if (!origins.size) {
        list.append(element('p', {
          textContent: 'No site has asked for anything yet. Open one to see what it stored.',
        }));
      }
      dialog.showModal();
    },
  };
}
