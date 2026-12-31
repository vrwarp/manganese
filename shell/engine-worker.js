// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Runs the engine. One thread: the engine never blocks, so this Worker's own
// event loop drives it and presents its frames.

import createEngine from '/dist/manganese.mjs';

let engine;
let context;
let token = '';
const inFlight = new Map();
let size = { width: 0, height: 0 };

function withString(value, use) {
  const length = engine.lengthBytesUTF8(value) + 1;
  const pointer = engine._malloc(length);
  engine.stringToUTF8(value, pointer, length);
  try {
    return use(pointer);
  } finally {
    engine._free(pointer);
  }
}

function withBytes(bytes, use) {
  const pointer = engine._malloc(bytes.length || 1);
  engine.HEAPU8.set(bytes, pointer >>> 0);
  try {
    return use(pointer);
  } finally {
    engine._free(pointer);
  }
}

function answer(id, status, url, headers, body) {
  withString(url, (u) => withString(headers, (h) => withBytes(body, (b) =>
      engine._manganese_response(id, status, u, h, b, body.length))));
  schedule(0);
}

const host = {
  async fetch(id, url, method, headers, body) {
    const controller = new AbortController();
    inFlight.set(id, controller);
    const pairs = headers.split('\n').filter(Boolean).map((line) => {
      const colon = line.indexOf(':');
      return [line.slice(0, colon), line.slice(colon + 1).trim()];
    });
    try {
      const reply = await fetch('/fetch', {
        method: 'POST',
        headers: {
          'x-manganese-request': btoa(unescape(encodeURIComponent(
              JSON.stringify({ url, method, headers: pairs })))),
          'x-manganese-token': token,
        },
        body,
        signal: controller.signal,
      });
      if (!reply.ok) throw new Error(`relay: ${reply.status} ${await reply.text()}`);
      const meta = JSON.parse(decodeURIComponent(escape(atob(
          reply.headers.get('x-manganese-response')))));
      const bytes = new Uint8Array(await reply.arrayBuffer());
      if (!inFlight.delete(id)) return;
      answer(id, meta.status, meta.url,
             meta.headers.map(([n, v]) => `${n}: ${v}`).join('\n'), bytes);
    } catch (error) {
      if (!inFlight.delete(id)) return;
      postMessage({ type: 'console', level: 3, text: `${url}: ${error.message}` });
      answer(id, 0, url, '', new Uint8Array());
    }
  },
  cancel(id) {
    inFlight.get(id)?.abort();
    inFlight.delete(id);
  },
  console(level, text) { postMessage({ type: 'console', level, text }); },
  committed(url) { postMessage({ type: 'committed', url }); },
  title(title) { postMessage({ type: 'title', title }); },
};

let timer = 0;
let lastFrame = 0;
let idleTicks = 0;

function schedule(delay) {
  if (timer && delay > 0) return;
  clearTimeout(timer);
  timer = setTimeout(tick, delay);
}

function tick() {
  timer = 0;
  engine._manganese_tick();
  const now = performance.now();
  if (now - lastFrame >= 15) {
    const pixels = engine._manganese_frame() >>> 0;
    if (pixels) {
      lastFrame = performance.now();
      idleTicks = 0;
      const { width, height } = size;
      context.putImageData(new ImageData(new Uint8ClampedArray(
          engine.HEAPU8.buffer, pixels, width * height * 4), width, height), 0, 0);
      postMessage({ type: 'frame', time: lastFrame - now });
    } else {
      ++idleTicks;
    }
  }
  // Between tasks no frame holds a pointer into Blink's heap.
  if (idleTicks === 200) engine._manganese_collect_garbage();
  schedule(idleTicks > 200 ? 30 : 4);
}

const commands = {
  async start({ canvas, width, height, scale, fonts, relayToken }) {
    token = relayToken;
    size = { width, height };
    context = canvas.getContext('2d', { alpha: false });
    engine = await createEngine({
      host,
      print: (text) => host.console(1, text),
      printErr: (text) => host.console(2, text),
    });
    for (const url of fonts) {
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      withBytes(bytes, (p) => engine._manganese_add_font(p, bytes.length));
    }
    engine._manganese_start(width, height, scale);
    postMessage({ type: 'ready' });
    schedule(0);
  },
  navigate({ url }) {
    withString(url, (p) => engine._manganese_navigate(p));
  },
  resize({ width, height, scale }) {
    if (!engine || (width === size.width && height === size.height)) return;
    size = { width, height };
    context.canvas.width = width;
    context.canvas.height = height;
    engine._manganese_resize(width, height, scale);
  },
  mouse({ kind, x, y, button, clicks, modifiers }) {
    engine._manganese_mouse(kind, x, y, button, clicks, modifiers);
  },
  wheel({ x, y, dx, dy, modifiers }) {
    engine._manganese_wheel(x, y, dx, dy, modifiers);
  },
  key({ kind, key, code, keyCode, text, modifiers }) {
    withString(key, (k) => withString(code, (c) => withString(text, (t) =>
        engine._manganese_key(kind, k, c, keyCode, t, modifiers))));
  },
  execute({ script }) {
    withString(script, (p) => engine._manganese_execute(p));
  },
};

self.onmessage = async ({ data }) => {
  try {
    await commands[data.type](data);
    if (engine) {
      idleTicks = 0;
      schedule(0);
    }
  } catch (error) {
    postMessage({ type: 'crash', text: `${error.message}\n${error.stack}` });
    throw error;
  }
};
self.addEventListener('error', (event) => {
  postMessage({ type: 'crash', text: `${event.message}\n${event.error?.stack}` });
});
