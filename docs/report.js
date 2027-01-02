// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A report as text to send, in a dialog over the app.
export function createReport(label) {
  const dialog = document.createElement('dialog');
  dialog.className = 'timing';
  const area = document.createElement('textarea');
  area.readOnly = true;
  area.wrap = 'off';
  area.setAttribute('aria-label', label);
  const button = (name, act) => {
    const made = document.createElement('button');
    made.type = 'button';
    made.textContent = name;
    made.onclick = act;
    return made;
  };
  const ends = document.createElement('div');
  ends.className = 'ends';
  const copy = button('Copy report', async () => {
    area.select();
    try {
      await navigator.clipboard.writeText(area.value);
      copy.textContent = 'Copied';
    } catch {  // It is selected: the user can.
      copy.textContent = 'Press and hold the text to copy';
    }
  });
  ends.append(copy, button('Close', () => dialog.close()));
  dialog.append(area, ends);
  document.body.append(dialog);

  return {
    show(text) {
      area.value = text;
      copy.textContent = 'Copy report';
      dialog.showModal();
    },
  };
}
