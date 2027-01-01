// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A question over the page, in a modal <dialog>. One at a time, in the order
// they were asked. Nothing waits for the answer but whoever awaits the promise:
// the engine has one thread and cannot block, so a page's alert(), confirm()
// and prompt() could not be shown this way and answered.

let last = Promise.resolve();

// Resolves to true for `ok`, and to false for `cancel` or Escape.
export function ask({ title, message, ok, cancel = 'Cancel' }) {
  const answer = last.then(() => new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'ask';
    const heading = document.createElement('h1');
    heading.textContent = title;
    const text = document.createElement('p');
    text.textContent = message;
    const form = document.createElement('form');
    form.method = 'dialog';
    for (const [value, label] of [['', cancel], ['ok', ok]]) {
      const button = document.createElement('button');
      button.value = value;
      button.textContent = label;
      form.append(button);
    }
    dialog.append(heading, text, form);
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'ok');
    });
    document.body.append(dialog);
    dialog.showModal();
  }));
  last = answer;
  return answer;
}
