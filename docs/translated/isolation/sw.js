// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Adds the headers that let a page share memory between threads, for hosts that
// cannot send them, such as GitHub Pages.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
    event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (new URL(request.url).origin !== location.origin) return;
  // A request that only the HTTP cache may answer, which fetch() refuses.
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;
  event.respondWith(fetch(request).then((reply) => {
    if (reply.type === 'opaqueredirect' || !reply.status) return reply;
    const headers = new Headers(reply.headers);
    headers.set('cross-origin-opener-policy', 'same-origin');
    headers.set('cross-origin-embedder-policy', 'require-corp');
    headers.set('cross-origin-resource-policy', 'same-origin');
    return new Response(reply.body, {
      status: reply.status, statusText: reply.statusText, headers });
  }));
});
