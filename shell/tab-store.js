// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The history of each tab, as the engine writes it, with how far its pages were
// scrolled and what was typed. In this browser's storage, so that tabs come back as
// they were after the app, or the browser, had to start again. By the tab's key.

const DATABASE = 'manganese-tabs';
const STORE = 'histories';

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// Nothing here fails: without storage tabs come back by their address alone.
export function createTabStore() {
  const opening = (async () => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    return done(request);
  })();
  const use = async (mode, act) => {
    try {
      const database = await opening;
      return await done(act(database.transaction(STORE, mode).objectStore(STORE)));
    } catch (error) {
      console.warn(`The tabs' histories: ${error.message}`);
      return undefined;
    }
  };
  return {
    get: (key) => use('readonly', (store) => store.get(key)),
    set: (key, history) => use('readwrite', (store) => store.put(history, key)),
    clear: () => use('readwrite', (store) => store.clear()),
    // Forgets those of all other tabs.
    async keep(keys) {
      const all = await use('readonly', (store) => store.getAllKeys()) ?? [];
      for (const key of all) {
        if (!keys.has(key)) await use('readwrite', (store) => store.delete(key));
      }
    },
  };
}
