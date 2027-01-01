// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A question over the page, in a modal <dialog>. One at a time, in the order
// they were asked.

let last = Promise.resolve();

// Resolves to true for `ok`, and to false for `cancel` or Escape.
export const ask = async (question) => !!(await askFor(question)).ok;

// The same, with what else the user put in: `text`, where the question has a
// string of that name, and whether they ticked `check`, a label.
// `other` labels one more button; `answer` is the one pressed: 'ok', 'other' or
// ''.
export function askFor({ title, message, ok, cancel = 'Cancel', other,
                         text: initial, check }) {
  const answer = last.then(() => new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'ask';
    const heading = document.createElement('h1');
    heading.textContent = title;
    const text = document.createElement('p');
    text.textContent = message;
    const form = document.createElement('form');
    form.method = 'dialog';
    const field = document.createElement('input');
    if (initial != null) {
      field.type = 'text';
      field.value = initial;
      field.setAttribute('aria-label', message || title);
      form.append(field);
    }
    const box = document.createElement('input');
    if (check) {
      box.type = 'checkbox';
      const label = document.createElement('label');
      label.append(box, check);
      form.append(label);
    }
    // The first button is the one that Return presses.
    const buttons = [['ok', ok], ...(other ? [['other', other]] : []),
                     ...(cancel ? [['', cancel]] : [])];
    for (const [value, label] of buttons) {
      const button = document.createElement('button');
      button.value = value;
      button.textContent = label;
      form.append(button);
    }
    dialog.append(heading, text, form);
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve({ ok: dialog.returnValue === 'ok', answer: dialog.returnValue,
                text: field.value, checked: box.checked });
    });
    document.body.append(dialog);
    dialog.showModal();
    if (initial != null) field.select();
  }));
  last = answer;
  return answer;
}
