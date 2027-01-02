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

// `after`, in seconds, is for tests. isOn() says whether the user wants this.
export function createSleep({ tabs, send, isOn, after = AFTER }) {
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
  return {
    // `tab` comes into view, or goes out of it.
    see(tab) { seen.set(tab, Date.now()); },
  };
}
