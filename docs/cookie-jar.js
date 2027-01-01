// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Where the sites' persistent cookies stay between visits: one record in
// IndexedDB, written whole. The engine decides what is in it. Like the rest of
// what is stored here, any page of this one's origin can read it.

const STORE = 'cookies';
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('manganese', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function run(mode, use) {
  const transaction = (await open()).transaction(STORE, mode);
  const request = use(transaction.objectStore(STORE));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

// The saved cookies, as the engine wrote them, or null.
export const loadCookies = async () =>
    await run('readonly', (store) => store.get('jar')) ?? null;

export const saveCookies = (json) =>
    run('readwrite', (store) => store.put(json, 'jar'));
