// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Asks before this page, the app itself, is left, unless the user does not want
// that. Some systems close an installed app with Command-W before it sees the
// key, so there it is on at first. Browsers ask only after the page was used, and
// in words of their own.

const KEY = 'manganese:ask-before-closing';
const installed = navigator.standalone === true ||
    matchMedia('(display-mode: standalone)').matches;
const chosen = localStorage.getItem(KEY);
let wanted = chosen ? chosen === 'on' : installed;

function ask(e) { e.preventDefault(); }
// Not there while it is off, as it can keep browsers from storing the page.
if (wanted) addEventListener('beforeunload', ask);

export const asksBeforeClosing = () => wanted;

export function setAskBeforeClosing(on) {
  if (on === wanted) return;
  wanted = on;
  localStorage.setItem(KEY, on ? 'on' : 'off');
  if (on) addEventListener('beforeunload', ask);
  else removeEventListener('beforeunload', ask);
}

// For when the app itself reloads, or closes its window for the user.
export function reloadApp() {
  removeEventListener('beforeunload', ask);
  location.reload();
}
export function closeWindow() {
  removeEventListener('beforeunload', ask);
  close();
}
