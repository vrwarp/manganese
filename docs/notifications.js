// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Sites' notifications, shown as this app's own (notifications.cc). By its
// service worker, as iPadOS has no other way, and only in an app on the Home
// Screen. Clicks come back by way of notifications-sw.js.

// What this browser lets the app do: 'granted', 'default' (it has yet to ask),
// or 'denied', also where there are none.
export const hostPermission = () =>
    (navigator.serviceWorker && globalThis.ServiceWorkerRegistration &&
     'showNotification' in ServiceWorkerRegistration.prototype &&
     globalThis.Notification?.permission) || 'denied';

// Has the browser ask the user, which takes a tap or click just before.
export async function askHost() {
  if (hostPermission() !== 'default') return hostPermission();
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

// The icon, a site's own RGBA pixels, as an address.
function addressOf(pixels, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(
      new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  return canvas.toDataURL();
}

// `send` hands a message to the engine. `open` opens an address in a new tab.
export function createNotifications({ send, open }) {
  // Tells this run of the app from others, whose ids are the same.
  const page = crypto.randomUUID();
  const tagOf = (id) => `manganese-${page}-${id}`;
  const report = (id, kind, action = -1) =>
      send('notificationEvent', { id, kind, action });

  navigator.serviceWorker?.addEventListener('message', ({ data, ports }) => {
    if (data?.type !== 'manganese-notification') return;
    const { id, kind, action, url, orphan } = data;
    if (orphan) {
      open(url);
      return;
    }
    const mine = data.page === page;
    ports[0]?.postMessage(mine);
    if (!mine) return;
    // The engine says so if the page that showed it is gone: see unclaimed().
    if (kind === 'click') send('notificationEvent', { id, kind: 1, action, url });
    else report(id, 2);
  });
  navigator.serviceWorker?.startMessages();

  return {
    async show({ id, json, pixels, width, height }) {
      const { title, body, lang, dir, timestamp, renotify, silent,
              requireInteraction, origin, page: url, actions } = JSON.parse(json);
      try {
        if (hostPermission() !== 'granted') throw new Error('not allowed here');
        const registration = await navigator.serviceWorker.ready;
        // The browser names this app as the source, so the site is named too.
        const from = URL.parse(origin)?.host ?? origin;
        await registration.showNotification(title, {
          body: body ? `${body}\n${from}` : from, lang, dir, timestamp, silent,
          renotify, requireInteraction, tag: tagOf(id),
          icon: width ? addressOf(pixels, width, height) : 'icon-192.png',
          actions: actions.map((text, i) => ({ action: String(i), title: text })),
          data: { manganese: true, page, id, url },
        });
        report(id, 0);
      } catch (error) {
        console.warn(`A notification was not shown: ${error.message}`);
        report(id, 3);
      }
    },
    async close({ id }) {
      const registration = await navigator.serviceWorker?.getRegistration();
      const shown = await registration?.getNotifications({ tag: tagOf(id) });
      for (const one of shown ?? []) one.close();
    },
    unclaimed: ({ url }) => open(url),
  };
}
