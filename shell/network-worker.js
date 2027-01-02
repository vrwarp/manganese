// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The connections to sites, with their TLS and HTTP, and the files that are kept:
// on a thread of their own, as decrypting and unpacking take a good part of the time
// that a page takes to load. The engine's Worker asks by way of network.js, and has
// the cookies, for which it is asked about each hop of a request.

import { HttpCache, NotKept } from './http-cache.js';
import { openHttp } from './open-http.js';

// Bytes of a response that are on their way to who reads them.
const MAX_UNREAD = 4 * 1024 * 1024;

const files = new HttpCache();
let opening;  // Promise of an HttpClient.
const requests = new Map();  // By id: { controller, unread, wake, said }.

async function run({ id, url, method, headers, body }) {
  const controller = new AbortController();
  const { signal } = controller;
  const request = { controller, unread: 0, wake: null, said: null };
  requests.set(id, request);
  const hop = {
    send: (url, method) => new Promise((resolve, reject) => {
      request.said = resolve;
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      postMessage({ type: 'hop', id, url, method });
    }),
    receive(status, headers) {
      postMessage({ type: 'received', id, status, headers });
    },
  };
  try {
    const http = await opening;
    await http.fetch(url, method, headers, body, signal, hop, {
      head(reply) {
        signal.throwIfAborted();
        postMessage({ type: 'head', id, reply }, reply.code ? [reply.code.buffer] : []);
      },
      async data(bytes) {
        signal.throwIfAborted();
        // What is part of something else, or still wanted here, has to be copied.
        const own = bytes.slice();
        request.unread += own.length;
        postMessage({ type: 'data', id, bytes: own }, [own.buffer]);
        while (request.unread > MAX_UNREAD) {
          await new Promise((resolve) => { request.wake = resolve; });
          signal.throwIfAborted();
        }
      },
    });
    if (requests.has(id)) postMessage({ type: 'end', id });
  } catch (error) {
    if (requests.has(id)) {
      postMessage({ type: 'failed', id, message: error.message,
                    notKept: error instanceof NotKept });
    }
  }
  requests.delete(id);
}

const commands = {
  open({ relay }) {
    opening = openHttp(relay, files);
    opening.then(() => postMessage({ type: 'open' }),
                 (error) => postMessage({ type: 'open', error: error.message }));
  },
  fetch: run,
  said({ id, pairs }) { requests.get(id)?.said?.(pairs); },
  taken({ id, bytes }) {
    const request = requests.get(id);
    if (!request) return;
    request.unread -= bytes;
    if (request.unread <= MAX_UNREAD / 2) request.wake?.();
  },
  cancel({ id }) {
    const request = requests.get(id);
    requests.delete(id);
    request?.controller.abort();
    request?.wake?.();
  },
  keepCode({ number, code }) { files.keepCode(number, code); },
  clear() { files.clear(); },
};

self.onmessage = ({ data }) => commands[data.type](data);
