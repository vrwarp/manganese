// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Whether this browser can run an engine with threads from a host that sends no
// special headers.
const say = (text) => {
  document.getElementById('results').textContent += `${text}\n`;
};
const finish = (text) => { document.getElementById('status').textContent = text; };
const within = (promise, time) => Promise.race([promise, new Promise((_, no) =>
    setTimeout(() => no(new Error('no answer')), time))]);

async function test() {
  say(navigator.userAgent);
  if (!crossOriginIsolated) {
    if (!navigator.serviceWorker) throw new Error('no service workers here');
    if (sessionStorage.getItem('reloaded')) {
      throw new Error('not isolated, even through the service worker');
    }
    await navigator.serviceWorker.register('sw.js');
    await within(navigator.serviceWorker.ready, 10000);
    sessionStorage.setItem('reloaded', 'yes');
    location.reload();
    return false;
  }
  say(`isolated: yes${sessionStorage.getItem('reloaded') ? ', after a reload' : ''}`);
  sessionStorage.removeItem('reloaded');
  // As much as the engine may come to use, 2 GB, of which it starts with 256 MB.
  const memory = new WebAssembly.Memory(
      { initial: 4096, maximum: 32768, shared: true });
  say('shared memory: yes');
  memory.grow(4096);
  say('growing it: yes');

  const { port1, port2 } = new MessageChannel();
  const trips = [];
  let sent = 0;
  port1.onmessage = () => {
    const now = performance.now();
    if (sent) trips.push(now - sent);
    sent = now;
    if (trips.length < 400) port1.postMessage(0);
  };
  const worker = new Worker('worker.js', { type: 'module' });
  const result = await within(new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) =>
        data.error ? reject(new Error(data.error)) : resolve(data);
    worker.onerror = (event) => reject(new Error(event.message));
    worker.postMessage({ memory, port: port2 }, [port2]);
  }), 10000);
  say(`worker isolated: ${result.isolated ? 'yes' : 'no'}`);
  say(`worker inside it shares the memory: ${result.value === 42 ? 'yes' : 'no'}`);
  say(`blocking a worker: ${result.result}, ${Math.round(result.waited)} ms`);
  trips.sort((a, b) => a - b);
  say(`messages to the inner one meanwhile: ${trips.length}, ` +
      `${trips[trips.length >> 1]?.toFixed(2)} ms there and back, ` +
      `${trips[Math.floor(trips.length * .95)]?.toFixed(2)} ms at worst 5%`);
  return true;
}

test().then((done) => done && finish('Done. Take a screenshot of this.'),
            (error) => finish(`Failed: ${error.message}`));
