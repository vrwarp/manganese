// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Gives the page's media elements addresses that answer range requests, with
// bytes the page fetched through the relay (media.js). It handles nothing but
// media/<page>/<player> under its scope, and keeps nothing. On its own where
// the relay serves the app, and else part of sw.js.

importScripts('notifications-sw.js');

{  // Its own scope, within sw.js.

const PREFIX = new URL('media/', self.registration.scope).href;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
    event.waitUntil(self.clients.claim()));

// Asks the page that made the address, which alone knows its token. The first
// answer is the reply's head; each "pull" after it brings a piece of the body.
async function ask(clientId, request) {
  const own = clientId && await self.clients.get(clientId);
  const pages = own ? [own] : await self.clients.matchAll({ type: 'window' });
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 60000);
    for (const page of pages) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data }) => {
        clearTimeout(timer);
        resolve({ head: data, port: port1 });
      };
      page.postMessage({ type: 'manganese-media', ...request }, [port2]);
    }
  });
}

async function answer(event, token, id) {
  const header = event.request.headers.get('range');
  const range = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  const reply = await ask(event.clientId, {
    token, id,
    start: range?.[1] ? Number(range[1]) : range?.[2] ? -Number(range[2]) : 0,
    end: range?.[1] && range[2] ? Number(range[2]) : null,
  });
  if (!reply) return new Response(null, { status: 504 });
  const { head, port } = reply;
  if (head.status !== 200) {
    const headers = head.status === 416
        ? { 'content-range': `bytes */${head.total}` } : {};
    return new Response(null, { status: head.status, headers });
  }
  const headers = {
    'content-type': head.type,
    'content-length': head.end - head.start + 1,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    // The bytes are a site's, at this page's origin: never a document here.
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
  };
  if (range) {
    headers['content-range'] = `bytes ${head.start}-${head.end}/${head.total}`;
  }
  let waiting = null;
  port.onmessage = ({ data }) => waiting?.(data);
  const body = new ReadableStream({
    pull: (controller) => new Promise((resolve) => {
      waiting = ({ bytes, done, error }) => {
        if (bytes) controller.enqueue(bytes);
        else if (done) controller.close();
        else controller.error(new Error(error));
        resolve();
      };
      port.postMessage('pull');
    }),
    cancel: () => port.postMessage('cancel'),
  });
  return new Response(body, { status: range ? 206 : 200, headers });
}

self.addEventListener('fetch', (event) => {
  const { url, method, mode } = event.request;
  if (!url.startsWith(PREFIX) || method !== 'GET' || mode === 'navigate') return;
  const [token, id] = url.slice(PREFIX.length).split('/');
  event.respondWith(answer(event, token, Number(id)));
});

}
