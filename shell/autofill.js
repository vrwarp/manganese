// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The host browser's AutoFill and passwords, for a page's fields. The browser
// offers them only for fields of this page, and not for the textarea that takes
// the typing. So for each thing it can fill there is a hidden field here, which
// takes the focus while the page's field for the same has it. Typing in one goes
// to the page as it does from the textarea; what the browser fills in at once is
// taken out, sent to the engine to put into the page's form, and forgotten.
//
// To the host browser all sites are this page, so it cannot suggest by site.

// The forms. Each field is [autocomplete, type]. WebKit fills a user name and a
// password by the order of the fields (AutofillElements.cpp): the user name is
// the one just before a password, and a new password's repeat just after. So a
// password never comes first, or the user name would go into whatever field of
// this page precedes it.
const FORMS = [
  [['username', 'text'], ['current-password', 'password']],
  [['username', 'text'], ['new-password', 'password'],
   ['new-password', 'password']],
  [['one-time-code', 'text']],
  // A contact's details, each alone: this browser fills only the field the user
  // is in, so that a page cannot get the rest through fields nobody sees.
  ...[['name'], ['given-name'], ['family-name'], ['organization'],
      ['email', 'email'], ['tel', 'tel'], ['street-address'], ['address-line1'],
      ['address-line2'], ['address-level2'], ['address-level1'],
      ['postal-code'], ['country-name']]
      .map(([token, type = 'text']) => [[token, type]]),
  // A secret the browser has nothing for, kept from its word suggestions.
  [['off', 'text'], ['password', 'password']],
];
// Where a whole word from the keyboard is a value to put in the field, as a code
// from a message is. In the others it may be the next word of several.
const WHOLE = new Set(['username', 'current-password', 'new-password',
                       'one-time-code', 'email', 'tel']);

// `container` holds `keys` and gets the forms, so that a listener on it hears
// every field that takes the page's typing.
export function createFields({ container, keys, fill }) {
  const byKind = new Map();
  const inputs = [];
  for (const fields of FORMS) {
    const form = document.createElement('form');
    form.hidden = true;
    form.addEventListener('submit', (e) => e.preventDefault());
    for (const [token, type] of fields) {
      const input = document.createElement('input');
      input.type = type;
      // WebKit takes no "password" token; that field is found by this name.
      input.autocomplete = token === 'password' ? 'off' : token;
      input.dataset.token = token;
      input.setAttribute('aria-label', 'Page input');
      input.setAttribute('autocapitalize', 'off');
      input.setAttribute('autocorrect', 'off');
      input.spellcheck = false;
      input.inputMode = 'none';
      form.append(input);
      inputs.push(input);
      if (token !== 'off' && !byKind.has(token)) byKind.set(token, input);
    }
    container.append(form);
  }

  // What the browser filled in, taken once it is done with all the fields.
  let filling = null;
  function take() {
    clearTimeout(filling);
    filling = null;
    const values = new Map();
    for (const input of inputs) {
      const { token } = input.dataset;
      if (input.value && !values.has(token) &&
          token !== 'off' && token !== 'password') {
        values.set(token, input.value);
      }
      // Nothing stays here, for this browser to keep or offer to save.
      if (input.value) input.value = '';
    }
    if (values.size) fill([...values]);
  }

  return {
    contains: (node) => node instanceof Node && container.contains(node),
    // The field to have the focus for a page's field of this kind.
    for: (kind) => byKind.get(kind) ?? keys,
    // Only the form in use can be seen by this browser.
    show(field) {
      for (const form of container.querySelectorAll('form')) {
        form.hidden = form !== field.form;
      }
    },
    // Whether the input event of a field is the browser filling it in, rather
    // than typing. WebKit's AutoFill sends a plain event, with no inputType.
    filled(e) {
      const input = e.target;
      if (input === keys) return false;
      const byBrowser = !e.inputType ||
          e.inputType === 'insertReplacementText' ||
          input !== document.activeElement ||
          (WHOLE.has(input.dataset.token) && e.inputType === 'insertText' &&
           [...input.value].length > 1);
      if (byBrowser) filling ??= setTimeout(take);
      return byBrowser;
    },
    // Before anything else is sent.
    flush() { if (filling !== null) take(); },
  };
}
