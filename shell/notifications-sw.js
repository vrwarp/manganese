// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Clicks on the notifications that notifications.js shows. They come to the
// service worker, which passes them on to the page that has the site's tab.

{  // Its own scope, within media-sw.js.

const ROOT = self.registration.scope;
const WAIT = 1000;  // For pages to say whose it is. One in the background may not.

const isApp = ({ url }) => /^(index\.html)?([?#].*)?$/.test(url.slice(ROOT.length));

// Resolves to the window that knows the notification, if one says so.
function tell(windows, message) {
  return Promise.any(windows.map((client) => new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => (data ? resolve(client) : reject());
    client.postMessage({ type: 'manganese-notification', ...message }, [port2]);
    setTimeout(reject, WAIT);
  }))).catch(() => null);
}

async function clicked({ page, id, url }, action) {
  const windows = (await self.clients.matchAll({ type: 'window' })).filter(isApp);
  const message = { page, id, url, kind: 'click', action };
  const owner = await tell(windows, message);
  const front = owner ?? windows[0];
  if (!front) {
    await self.clients.openWindow(`${ROOT}#url=${encodeURIComponent(url)}`);
    return;
  }
  // From an earlier run of the app: whoever is there opens the site.
  if (!owner) front.postMessage({ type: 'manganese-notification', ...message, orphan: true });
  await front.focus();
}

self.addEventListener('notificationclick', (event) => {
  const { data } = event.notification;
  if (!data?.manganese) return;
  event.notification.close();
  event.waitUntil(clicked(data, event.action ? Number(event.action) : -1));
});
self.addEventListener('notificationclose', (event) => {
  const { data } = event.notification;
  if (!data?.manganese) return;
  event.waitUntil((async () => {
    const windows = (await self.clients.matchAll({ type: 'window' })).filter(isApp);
    await tell(windows, { page: data.page, id: data.id, kind: 'close' });
  })());
});

}
