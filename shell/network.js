// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The engine's side of network-worker.js. `handlers` are called with a request's id
// and what has come of it: hop(id, url, method) gives the headers for one hop of it,
// and received(id, status, headers), head(id, reply), data(id, bytes), end(id) and
// failed(id, { message, notKept }) say how it goes.

export async function openNetwork(relay, handlers) {
  const worker = new Worker(new URL('./network-worker.js', import.meta.url),
                            { type: 'module', name: 'network' });
  const send = (message, transfer) => worker.postMessage(message, transfer);
  await new Promise((resolve, reject) => {
    worker.onerror = (event) =>
        reject(new Error(`The network did not start: ${event.message}`));
    worker.onmessage = ({ data }) => {
      if (data.error) reject(new Error(data.error));
      else resolve();
    };
    send({ type: 'open', relay });
  });
  worker.onmessage = async ({ data: { type, id, ...told } }) => {
    switch (type) {
      case 'hop':
        send({ type: 'said', id,
               pairs: await handlers.hop(id, told.url, told.method) });
        break;
      case 'received': handlers.received(id, told.status, told.headers); break;
      case 'head': handlers.head(id, told.reply); break;
      case 'data': handlers.data(id, told.bytes); break;
      case 'end': handlers.end(id); break;
      case 'failed': handlers.failed(id, told); break;
    }
  };
  worker.onerror = (event) => {
    console.error(`The network: ${event.message}`);
  };
  return {
    fetch: (id, url, method, headers, body) =>
        send({ type: 'fetch', id, url, method, headers, body }, [body.buffer]),
    taken: (id, bytes) => send({ type: 'taken', id, bytes }),
    cancel: (id) => send({ type: 'cancel', id }),
    keepCode: (number, code) =>
        send({ type: 'keepCode', number, code }, [code.buffer]),
    clear: () => send({ type: 'clear' }),
  };
}
