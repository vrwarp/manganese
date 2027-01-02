// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Keeps a copy of the app, so that it opens at once and without a network.
//
// tools/list_files.py lists the site's files with their hashes in files.json.
// The app always runs from one such list, never a mix of two. When the site has
// a new one, the files that changed are fetched in the background, and the next
// launch uses it.

const FILES = 'manganese-files';  // Contents, by hash.
const LISTS = 'manganese-lists';  // `current`, and `next` once it is complete.
const ROOT = new URL('./', location).href;
// Answers for the page's media elements; the rest is left to what is below.
importScripts('media-sw.js');

// What a page and its Workers must arrive with to share memory between threads.
// A static host such as GitHub Pages cannot send them. A page that this has yet
// to answer, as at the first visit, goes without until it is opened again.
function isolated(reply) {
  if (!reply.ok) return reply;
  const headers = new Headers(reply.headers);
  headers.set('cross-origin-opener-policy', 'same-origin');
  headers.set('cross-origin-embedder-policy', 'require-corp');
  return new Response(reply.body, { status: reply.status, headers });
}

const byHash = (hash) => `${ROOT}?sha256=${hash}`;

async function readList(name) {
  const cache = await caches.open(LISTS);
  return (await cache.match(ROOT + name))?.json();
}
async function writeList(name, list) {
  const cache = await caches.open(LISTS);
  await cache.put(ROOT + name, Response.json(list));
}

async function latestList() {
  // The query keeps caches on the way from answering with an old one.
  const reply = await fetch(`${ROOT}files.json?${Date.now()}`, { cache: 'no-store' });
  if (!reply.ok) throw new Error(`files.json: ${reply.status}`);
  return reply.json();
}

// Fetches a file, which may be from before or after the list: a site's files do
// not all change at one moment.
async function fetchFile(path, hash) {
  for (const [url, cache] of [[ROOT + path, 'default'],
                              [`${ROOT}${path}?${hash}`, 'reload']]) {
    const reply = await fetch(url, { cache });
    if (!reply.ok) continue;
    const bytes = await reply.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const found = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (found !== hash) continue;
    return new Response(bytes, { headers: {
      'content-type': reply.headers.get('content-type') ?? 'application/octet-stream' } });
  }
  throw new Error(`${path} is not what files.json lists`);
}

// Makes `list` complete here.
async function fetchList(list) {
  const cache = await caches.open(FILES);
  for (const [path, hash] of Object.entries(list.files)) {
    if (await cache.match(byHash(hash))) continue;
    await cache.put(byHash(hash), await fetchFile(path, hash));
  }
}

async function dropUnused(...lists) {
  const used = new Set(lists.filter(Boolean)
      .flatMap(({ files }) => Object.values(files).map(byHash)));
  const cache = await caches.open(FILES);
  for (const { url } of await cache.keys()) {
    if (!used.has(url)) await cache.delete(url);
  }
}

let updating = null;  // One at a time.
function update() {
  updating ??= (async () => {
    const latest = await latestList();
    const [current, next] = [await readList('current'), await readList('next')];
    if (latest.version === (next ?? current)?.version) return !!next;
    await fetchList(latest);
    if (latest.version === current?.version) {  // Back to what it was.
      await (await caches.open(LISTS)).delete(`${ROOT}next`);
      return false;
    }
    await writeList(current ? 'next' : 'current', latest);
    await dropUnused(current, latest);
    return !!current;
  })().finally(() => { updating = null; });
  return updating;
}

// At launch, unless another window still runs what there was. `leaving` are those
// that are about to go.
async function useNext(leaving = 0) {
  const next = await readList('next');
  if (!next) return;
  const windows = await self.clients.matchAll({ type: 'window' });
  if (windows.filter(({ url }) => isApp(url)).length > leaving) return;
  await writeList('current', next);
  await (await caches.open(LISTS)).delete(`${ROOT}next`);
  await dropUnused(next);
}

const pathOf = (url) => {
  const path = url.split(/[?#]/)[0].slice(ROOT.length);
  return path || 'index.html';
};
const isApp = (url) => url.startsWith(ROOT) && pathOf(url) === 'index.html';

async function answer(request, isLaunch) {
  // Reloading counts as a launch, but its own window is then still there.
  if (isLaunch) await useNext().catch(() => {});
  try {
    const hash = (await readList('current'))?.files[pathOf(request.url)];
    const kept = hash && await (await caches.open(FILES)).match(byHash(hash));
    if (kept) return isolated(kept);
  } catch {}  // Storage may fail. The network is as good.
  return isolated(await fetch(request));
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
    event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(ROOT) ||
      request.url.startsWith(`${ROOT}media/`)) {
    return;
  }
  event.respondWith(answer(
      request, request.mode === 'navigate' && isApp(request.url)));
});

// From shell/updates.js, which waits for an answer on the port.
const commands = {
  // Whether a new version is ready, after looking for one.
  async check() {
    const ready = await update();
    return { ready, version: (await readList('current'))?.version };
  },
  // The window that asks is about to start again.
  async next() {
    await useNext(1);
    return {};
  },
  // Gets everything again, whatever is here, and uses it at once. What there
  // is stays unless that works.
  async force() {
    await updating?.catch(() => {});
    const latest = await latestList();
    const fresh = new Map();
    for (const [path, hash] of Object.entries(latest.files)) {
      fresh.set(hash, await fetchFile(path, hash));
    }
    await caches.delete(FILES);
    const cache = await caches.open(FILES);
    for (const [hash, reply] of fresh) await cache.put(byHash(hash), reply);
    await writeList('current', latest);
    await (await caches.open(LISTS)).delete(`${ROOT}next`);
    return { version: latest.version };
  },
};
self.addEventListener('message', (event) => {
  const [port] = event.ports;
  const command = Object.hasOwn(commands, event.data) && commands[event.data];
  if (!port || !command) return;
  event.waitUntil(command().then(
      (value) => port.postMessage(value),
      (error) => port.postMessage({ error: error.message })));
});
