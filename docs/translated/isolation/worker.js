// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// See test.js. The outer Worker stands for the engine's main thread, which
// makes the inner one, its compositor's.
self.onmessage = ({ data: { inner, memory, port } }) => {
  const cells = new Int32Array(memory.buffer);
  if (inner) {
    Atomics.store(cells, 1, 42);
    Atomics.store(cells, 0, 1);
    Atomics.notify(cells, 0);
    // While the outer one is stuck, this one talks to the page by itself.
    let asked = 0;
    port.onmessage = () => port.postMessage(++asked);
    port.postMessage(0);
    return;
  }
  const worker = new Worker('worker.js', { type: 'module' });
  worker.onerror = (event) => postMessage({ error: `inner: ${event.message}` });
  worker.onmessage = () => {};
  worker.postMessage({ inner: true, memory, port }, [port]);
  // The inner Worker may need this one's event loop to start, so let it.
  const wait = () => {
    if (!Atomics.load(cells, 0)) return setTimeout(wait, 5);
    const start = performance.now();
    const result = Atomics.wait(cells, 2, 0, 1500);
    postMessage({ isolated: self.crossOriginIsolated, value: cells[1], result,
                  waited: performance.now() - start });
  };
  wait();
};
