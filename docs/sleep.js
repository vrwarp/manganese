// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Tabs that were not looked at for long give their pages' memory back: they stay
// in the strip, and load again where they were when they are shown. As Chrome's
// Memory Saver, but sooner, as there is less memory here. The engine says which may
// (Tab::WhyAwake() in tab.cc), and engine-worker.js which have to.

const AFTER = 10 * 60;  // Seconds in the background.
const RECENT = 3;       // So many that were looked at last stay, if there is room.
const LOOK = 30;        // Seconds between two looks.

// What the engine has taken it cannot give back. So if the start page is in front,
// all else can sleep, and much of it is empty, the app starts again, which the tabs
// outlive. Not within so many seconds of the user's last move.
const IDLE = 30;

// `after`, in seconds, is for tests. isOn() says whether the user wants this.
// `least` is how many bytes have to be empty for starting again.
export function createSleep({ tabs, send, isOn, after = AFTER,
                              least = 300 * 2 ** 20 }) {
  const seen = new WeakMap();  // When each was last in view.
  const look = () => {
    const now = Date.now();
    const shown = new Set([tabs.active, tabs.front]);
    for (const tab of tabs.all) {
      if (shown.has(tab) || !seen.has(tab)) seen.set(tab, now);
    }
    if (!isOn()) return;
    const hidden = tabs.all
        .filter((tab) => tab.live && !tab.asleep && !tab.popup && !shown.has(tab) &&
                         /^https?:/.test(tab.url ?? ''))
        .sort((a, b) => seen.get(a) - seen.get(b));
    if (!hidden.length) return;
    send('sleepTabs', { after, tabs: hidden.map((tab, i) => ({
      id: tab.id, age: (now - seen.get(tab)) / 1000,
      recent: i >= hidden.length - RECENT })) });
  };
  setInterval(look, Math.min(LOOK, after) * 1000);
  let moved = Date.now();
  for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel']) {
    addEventListener(type, () => { moved = Date.now(); },
                     { capture: true, passive: true });
  }
  const idle = () => tabs.active?.home && !document.querySelector('dialog[open]') &&
      !document.activeElement?.value && Date.now() - moved > Math.min(IDLE, after) * 1000;
  setInterval(() => {
    if (!isOn() || !idle()) return;
    send('startAgain', { tabs: tabs.all
        .filter((tab) => tab.live && !tab.asleep && /^https?:/.test(tab.url ?? ''))
        .map((tab) => tab.id), least });
  }, Math.min(IDLE, after) * 1000);
  return {
    // `tab` comes into view, or goes out of it.
    see(tab) { seen.set(tab, Date.now()); },
    idle,
  };
}
