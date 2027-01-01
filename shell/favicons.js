// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The sites' icons, by host, as small pictures of our own making: what a site
// sent is only ever drawn. Kept in this page's IndexedDB.

const STORE = 'icons';
const SIDE = 96;
const MOST = 300;  // The ones longest unseen go first.
const icons = new Map();  // host -> {picture, time}, as data URLs
const listeners = [];

export const hostOf = (url) => URL.parse(url ?? '')?.host ?? '';
// A data URL, or undefined.
export const iconOf = (url) => icons.get(hostOf(url))?.picture;
// Calls back when there are other icons than before.
export const onIcons = (listener) => listeners.push(listener);
const changed = () => listeners.forEach((listener) => listener());

const open = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('manganese-icons', 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const database = open().catch((error) =>
    console.warn(`The icons are not kept: ${error.message}`));

(async () => {
  const store = (await database)?.transaction(STORE).objectStore(STORE);
  if (!store) return;
  const keys = store.getAllKeys(), values = store.getAll();
  values.onsuccess = () => {
    values.result.forEach((value, i) => {
      if (!icons.has(keys.result[i])) icons.set(keys.result[i], value);
    });
    changed();
  };
})();

async function keep(host) {
  const store = (await database)?.transaction(STORE, 'readwrite')
      .objectStore(STORE);
  if (!store) return;
  store.put(icons.get(host), host);
  const old = [...icons].sort((a, b) => b[1].time - a[1].time).slice(MOST);
  for (const [one] of old) {
    icons.delete(one);
    store.delete(one);
  }
}

// The file that the page at `url` has for an icon.
export async function addIcon({ url, bytes }) {
  const host = hostOf(url);
  if (!host) return;
  // Pictures tell by themselves what they are, except for drawings.
  const drawing = /^\s*(<\?xml|<!--|<!doctype svg|<svg)/i.test(
      new TextDecoder().decode(bytes.subarray(0, 200)).replace(/^\ufeff/, ''));
  const source = URL.createObjectURL(
      new Blob([bytes], { type: drawing ? 'image/svg+xml' : 'image/png' }));
  try {
    const image = new Image(SIDE, SIDE);
    image.src = source;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIDE;
    const { naturalWidth: width, naturalHeight: height } = image;
    const scale = Math.min(SIDE / (width || SIDE), SIDE / (height || SIDE));
    const w = (width || SIDE) * scale, h = (height || SIDE) * scale;
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, (SIDE - w) / 2, (SIDE - h) / 2, w, h);
    const picture = canvas.toDataURL('image/png');
    const same = icons.get(host)?.picture === picture;
    icons.set(host, { picture, time: Date.now() });
    keep(host);
    if (!same) changed();
  } catch {
    // Not an image that this browser can draw: the letter stays.
  } finally {
    URL.revokeObjectURL(source);
  }
}
