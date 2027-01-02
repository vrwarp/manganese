// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Runs the engine. One thread: the engine never blocks, so this Worker's own
// event loop drives it and presents its frames.

import { createBlobFiles } from './blob-files.js';
import createEngine from './dist/manganese.mjs';
import { after, canSuspend, orderCalls, prepareImports, timeCalls } from './calls.js';
import createTls from './dist/tls.mjs';
import { unshare } from './unshare.js';
import { gpuMemory, openDevice } from './gpu-device.js';
import { createPace } from './pace.js';
import { receive, remoteDevice } from './gpu-remote.js';
import { clipboardWorker } from './clipboard-worker.js';
import { HttpCache, NotKept } from './http-cache.js';
import { HttpClient } from './http.js';
import { measureStack } from './stack.js';
import { loadCookies, saveCookies } from './cookie-jar.js';
import { webSocketHost } from './websocket.js';
import { mediaCommands, mediaFrame, mediaHost, startMedia } from './media-worker.js';
import { createIndexedDb } from './indexed-db.js';
import { createFileSystem,
         deleteOriginData as deleteFiles } from './file-system.js';
import { dragHost, touchCommands } from './touch-worker.js';

Error.stackTraceLimit = 2000;  // The engine's calls nest deeply.

let engine;
// GPUCanvasContext, or 2D where there is no GPU. Neither if the page has both the
// canvas and the device, and `remote` stands in for that.
let context;
let popupContext;  // Of the canvas that pop-ups are drawn to.
const popups = new Set();  // The tabs that are.
let shown = 0;  // The tab that the next frame is of.
let popupDrawn = false;  // Since the page was last told of a frame.
let remote = null;
let readMemory;
let gpuQueue;
let ownDevice = null;  // Unless the page or the compositor's thread has it.
let compositorThread;  // Its Worker, if it has one. It then has the GPU.
let http;  // HttpClient
const files = new HttpCache();
let threads = false;  // Whether the engine's memory is shared.
let packed = false;  // The engine and fonts are stored as .gz files.
const inFlight = new Map();  // By id: { controller, unread, wake }.
// Bytes of a response the engine may have that no one has read yet.
const MAX_UNREAD = 4 * 1024 * 1024;
let size = { width: 0, height: 0 };
let nesting = '';  // How deep the engine's calls may nest, for reports.
let started = false;  // The engine takes no calls before manganese_start.
let earlyResize;
let storage = {};  // Each site's localStorage, in the engine's own encoding.

function withString(value, use) {
  const length = engine.lengthBytesUTF8(value) + 1;
  const pointer = engine._malloc(length);
  engine.stringToUTF8(value, pointer, length);
  return after(use(pointer), () => engine._free(pointer));
}

function withBytes(bytes, use) {
  const pointer = engine._malloc(bytes.length || 1);
  engine.HEAPU8.set(bytes, pointer >>> 0);
  return after(use(pointer), () => engine._free(pointer));
}

// One of this page's own large files.
async function load(path, type) {
  const url = new URL(packed ? `${path}.gz` : path, import.meta.url);
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`${url.pathname}: ${reply.status}`);
  if (!packed) return reply;
  return new Response(reply.body.pipeThrough(new DecompressionStream('gzip')),
                      { headers: { 'content-type': type } });
}

// Only what of the engine is always needed is in its module (tools/split/split.cc).
// What may be needed goes into its memory, compressed, where all its threads can
// get it (pieces.js), and its data to where it belongs: for each part, the address
// and the size come first.
async function placeRest({ exports }, memory, pieces, data) {
  const [packed, parts] = await Promise.all([pieces, data].map(async (reply) => {
    const answer = await reply;
    if (!answer.ok) throw new Error(`${answer.url}: ${answer.status}`);
    return new Uint8Array(await answer.arrayBuffer());
  }));
  const numbers = new DataView(parts.buffer);
  let all = new Uint8Array(memory.buffer);
  for (let at = 0; at < parts.length;) {
    const size = numbers.getUint32(at + 4, true);
    const to = numbers.getUint32(at, true);
    at += 8;
    if (to) {
      all.set(parts.subarray(at, at + size), to);
    } else {
      // For each place of the function table, in which piece it is, if in one.
      const missing = exports.manganese_pieces(1) >>> 0;
      const piece = exports.manganese_pieces(2) >>> 0;
      for (let i = 0; i < size / 2; ++i) {
        if (numbers.getUint16(at + i * 2, true) !== 0xffff) all[missing + i] = 1;
      }
      all.set(parts.subarray(at, at + size), piece);
      new DataView(memory.buffer).setUint32(exports.manganese_pieces(3) >>> 0,
                                            size / 2, true);
    }
    at += size;
  }
  const address = exports.malloc(packed.length) >>> 0;
  if (!address) throw new Error('no memory for its pieces');
  all = new Uint8Array(memory.buffer);  // It may have grown.
  all.set(packed, address);
  new DataView(memory.buffer).setUint32(exports.manganese_pieces(0) >>> 0, address,
                                        true);
  exports.manganese_look();
}

let pieces = null;  // What was loaded of the engine after it started.
const laterFonts = new Map();  // Where they are, by number.

async function loadFont(url) {
  return new Uint8Array(await (await load(url, 'font/ttf')).arrayBuffer());
}

const blobFiles = createBlobFiles({
  memory: () => engine.HEAPU8,
  kept(number, done) {
    engine._manganese_blob_kept(number, done);
    schedule(0);
  },
  back(number, address, size) {
    after(engine._manganese_blob_back(number, address, size),
          () => engine._free(address));
    schedule(0);
  },
  allocate: (size) => engine._malloc(size) >>> 0,
});

async function openHttp(relay) {
  const [tls, roots] = await Promise.all([
    createTls(), fetch(new URL('./dist/roots.pem', import.meta.url))]);
  const pem = new Uint8Array(await roots.arrayBuffer());
  const address = tls._malloc(pem.length);
  tls.HEAPU8.set(pem, address);
  if (!tls._tls_add_roots(address, pem.length)) {
    throw new Error('dist/roots.pem holds no certificates');
  }
  tls._free(address);
  return new HttpClient(relay, tls, files);
}

// "Name: value" lines, and back.
const toPairs = (lines) => lines.split('\n').filter(Boolean).map((line) => {
  const colon = line.indexOf(':');
  return [line.slice(0, colon), line.slice(colon + 1).trim()];
});
// Without those that only this file may say: see `kept`, below.
const toLines = (pairs) => pairs.filter(([n]) => !/^x-manganese-/i.test(n))
    .map(([n, v]) => `${n}: ${v}`).join('\n');

// A header value is bytes, one to a character here; a cookie's may be UTF-8.
const fromBytes = (value) =>
    new TextDecoder().decode(Uint8Array.from(value, (c) => c.charCodeAt(0)));

// What the engine, which holds the cookies, says about each hop of a request.
const hops = (id) => ({
  async send(url, method) {
    const pointer = await withString(url, (u) => withString(method, (m) =>
        engine._manganese_hop_request(id, u, m)));
    if (!pointer) return [];
    const lines = engine.UTF8ToString(pointer >>> 0);
    engine._free(pointer);
    return toPairs(lines);
  },
  receive(status, headers) {
    const lines = toLines(headers
        .filter(([name]) => /^(set-cookie|referrer-policy|date)$/i.test(name))
        .map(([name, value]) => [name, fromBytes(value)]));
    withString(lines, (l) => engine._manganese_hop_response(id, status, l));
    schedule(0);
  },
});

function respond(id, status, url, headers, length) {
  withString(url, (u) => withString(headers, (h) =>
      engine._manganese_response(id, status, u, h, length)));
  schedule(0);
}

// The pages' databases. Its events are the engine's to free.
const idb = createIndexedDb((data) => {
  const pointer = engine._malloc(data.length);
  if (!pointer) {
    host.console(3, 'indexedDB: out of memory');
    return;
  }
  engine.HEAPU8.set(data, pointer >>> 0);
  engine._manganese_idb_event(pointer, data.length);
  idleTicks = 0;
  schedule(0);
});

const fileSystem = createFileSystem((id, status, number, quota, data) => {
  const pointer = data?.length ? engine._malloc(data.length) : 0;
  if (data?.length && !pointer) status = 5;
  if (pointer) engine.HEAPU8.set(data, pointer >>> 0);
  engine._manganese_fs_reply(id, status, number, quota, pointer,
                             pointer ? data.length : 0);
  idleTicks = 0;
  schedule(0);
});

const host = {
  ...mediaHost,
  fileSystem,
  ...dragHost(),
  indexedDb(data) { idb.message(data); },
  askPermission(id, origin, name) {
    postMessage({ type: 'askPermission', id, origin, name });
  },
  devtools(message) { postMessage({ type: 'devtools', message }); },
  cursor(tab, kind, pixels, width, height, x, y, scale) {
    postMessage({ type: 'cursor', tab, kind, pixels, width, height, x, y, scale },
                pixels ? [pixels.buffer] : []);
  },
  icon(url, bytes) { postMessage({ type: 'icon', url, bytes }, [bytes.buffer]); },
  tabShown(tab) { shown = tab; },
  notify(id, json, pixels, width, height) {
    postMessage({ type: 'notify', id, json, pixels, width, height }, [pixels.buffer]);
  },
  closeNotification(id) { postMessage({ type: 'closeNotification', id }); },
  location(id, on, high) { postMessage({ type: 'location', id, on, high }); },
  fullscreen: (on) => postMessage({ type: 'fullscreen', on }),
  async fetch(id, url, method, headers, body) {
    const controller = new AbortController();
    const { signal } = controller;
    const request = { controller, unread: 0, wake: null };
    inFlight.set(id, request);
    let headed = false;
    try {
      await http.fetch(url, method, toPairs(headers), body, signal, hops(id), {
        head(reply) {
          signal.throwIfAborted();
          headed = true;
          if (reply.code) {
            withBytes(reply.code, (p) =>
                engine._manganese_response_code(id, p, reply.code.length));
          }
          const lines = toLines(reply.headers);
          respond(id, reply.status, reply.url,
                  reply.kept ? `${lines}\nx-manganese-kept: ${reply.kept}` : lines,
                  reply.length);
        },
        async data(bytes) {
          signal.throwIfAborted();
          request.unread += bytes.length;
          withBytes(bytes, (p) =>
              engine._manganese_response_data(id, p, bytes.length));
          schedule(0);
          while (request.unread > MAX_UNREAD) {
            await new Promise((resolve) => { request.wake = resolve; });
            signal.throwIfAborted();
          }
        },
      });
      if (inFlight.delete(id)) engine._manganese_response_end(id, 1);
    } catch (error) {
      // A trap in the engine is a crash, not a failed request.
      if (error instanceof WebAssembly.RuntimeError) throw error;
      if (!inFlight.delete(id)) return;  // Cancelled.
      if (!(error instanceof NotKept)) {
        postMessage({ type: 'console', level: 3,
                      text: `${url}: ${error.message}` });
      }
      if (headed) engine._manganese_response_end(id, 0);
      else respond(id, 0, url, '', 0);
    }
    schedule(0);
  },
  keepCode: (number, code) => files.keepCode(number, code),
  fetchConsumed(id, bytes) {
    const request = inFlight.get(id);
    if (!request) return;
    request.unread -= bytes;
    if (request.unread <= MAX_UNREAD / 2) request.wake?.();
  },
  cancel(id) {
    const request = inFlight.get(id);
    inFlight.delete(id);
    request?.controller.abort();
    request?.wake?.();
  },
  console(level, text) { postMessage({ type: 'console', level, text }); },
  keepBlob(number, address, size) { blobFiles.keep(number, address, size); },
  readBlob(number) { blobFiles.read(number); },
  dropBlob(number) { blobFiles.drop(number); },
  // A page used characters that only this font has. It is laid out again then.
  async wantFont(number) {
    const url = laterFonts.get(number);
    if (!url) return;
    laterFonts.delete(number);
    try {
      const bytes = await loadFont(url);
      withBytes(bytes, (p) => engine._manganese_load_font(number, p, bytes.length));
      schedule(0);
    } catch (error) {
      host.console(2, `${url}: ${error.message}`);
    }
  },
  committed(url, sameDocument, failed, tab) {
    postMessage({ type: 'committed', url, sameDocument, failed, tab });
  },
  history(back, forward, tab) {
    postMessage({ type: 'history', back, forward, tab });
  },
  title(title, tab) { postMessage({ type: 'title', title, tab }); },
  // Of tabs: one opened or closed by a page, a blocked pop-up and the like.
  tabs(json) {
    postMessage(JSON.parse(json));
    schedule(0);
  },
  storageLoad(origin) { return storage[origin] ?? null; },
  storageSave(origin, json) {
    storage[origin] = json;
    postMessage({ type: 'storage', origin, json });
  },
  cookiesSave(json) {
    saveCookies(json).catch((error) =>
        host.console(2, `Cookies were not saved: ${error.message}`));
  },
  // Of the frame's own size: a resized canvas would be blank until the next.
  canvasTexture(width, height) {
    const number = popups.has(shown) ? 1 : 0;
    popupDrawn ||= !!number;
    if (remote) return remote.canvasTexture(width, height, number);
    const from = number ? popupContext : context;
    const canvas = from?.canvas;
    if (!canvas) return undefined;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    return from.getCurrentTexture();
  },
  download(name, mime, bytes, handle) {
    postMessage({ type: 'download', name, mime, handle, bytes: bytes.buffer },
                [bytes.buffer]);
  },
  // The page answers with a filesChosen message.
  chooseFiles(id, accept, multiple) {
    postMessage({ type: 'chooseFiles', id, accept, multiple });
  },
  // They need what calls.js does about the stack (threads.js) too.
  hasThreads: () => threads && canSuspend,
  hasCompositorThread: () => !!compositorThread,
  // Copied by that thread (compositor-thread.js). The pixels are not.
  mediaSend(id, video, width, height) {
    const videoFrame = mediaFrame(id);
    if (!videoFrame) return false;
    compositorThread.postMessage({ video, width, height, videoFrame });
    return true;
  },
  // Another of the engine's threads has given this one something to do.
  wake() {
    if (compositorThread) idleTicks = 0;  // No frame says so here.
    schedule(0);
  },
};

Object.assign(host, webSocketHost({
  engine: () => engine,
  connect: (url) => http.open(url),
  wake: () => schedule(0),
}));

// Gets a thread ready for the compositor, with the canvases or the page's GPU.
// `port` leads it to the page.
async function openCompositor(port, canvases, gpu) {
  const worker = await engine.prepareThread();
  const ready = new Promise((resolve) => {
    worker.addEventListener('message', function answer({ data }) {
      if (data.compositorReady === undefined) return;
      worker.removeEventListener('message', answer);
      resolve(data);
    });
  });
  worker.postMessage({
    compositor: new URL('./compositor-thread.js', import.meta.url).href,
    port, canvases, gpu,
  }, [port, ...canvases]);
  const answer = await ready;
  if (answer.compositorReady) compositorThread = worker;
  // Touches and the wheel come by way of it, as it may scroll by them at once.
  worker.addEventListener('message', ({ data }) => {
    if (data.input) onMessage({ data: data.input });
  });
  return answer;
}

async function openGpu(canvas, popupCanvas) {
  const device = await openDevice(
      (text) => host.console(3, text),
      (text) => postMessage({ type: 'crash', text }));
  if (!device) return null;
  ownDevice = device;
  const configuration = {
    device,
    format: navigator.gpu.getPreferredCanvasFormat(),
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING |
           GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
    alphaMode: 'opaque',
  };
  context = canvas.getContext('webgpu');
  context.configure(configuration);
  popupContext = popupCanvas.getContext('webgpu');
  popupContext.configure(configuration);
  gpuQueue = device.queue;
  return device;
}

// Frames handed to the GPU that it has not finished. Past two, drawing more
// would only add delay.
let framesInFlight = 0;
let gpuTime = null;  // What the last finished one took.
let timer = 0;
let lastFrame = 0;  // When it was due.
let begun = false;  // One is on its way through the compositor.
const BEGUN = 2;    // See Engine::Frame().
// Animations run at 60 frames a second.
// Input is answered sooner, so on a 120 Hz display, where it comes at that rate
// (see display-rate.js), so do frames. Not requestAnimationFrame: in WebKit, a
// Worker's is a 15 ms timer.
let answering = false;  // There was input since the last frame.

// Frames that answer input keep to every refresh of a 120 Hz display, every
// second one and so on, whichever they can keep up: a steady 60 looks smoother
// than a 90 that is sometimes one refresh and sometimes two.
const REFRESH = 1000 / 120;
const ANIMATING = 2;  // From one frame to the next, when there is no input.
let refreshes = 1;  // From one frame to the next.
let fewest = 1;  // 2 where the page shows them, 60 times a second.
let engineCosts = [];  // What the latest frames took the engine...
let gpuCosts = [];  // ...and the GPU, with the time for its answer to get here.
let late = 0;  // How many of them had to wait for the GPU.
let calm = 0;  // For how many times 8 frames a faster rate has looked possible.
let patience = 2;  // How many it takes to try one: more each time that fails.
let trying = 0;  // For how many more it may yet fail.

// What most of the latest frames took, not led by one slow one.
const typical = (costs) => costs.sort((a, b) => a - b)[costs.length * 5 >> 3];

function addCosts(engineCost, gpuCost) {
  engineCosts.push(engineCost);
  gpuCosts.push(gpuCost);
  if (engineCosts.length < 8) return;
  const engineCost8 = typical(engineCosts);
  const gpuCost8 = typical(gpuCosts);
  // The GPU works while the engine draws the next frame, and takes its time when
  // it has little to do, so go by whether frames wait for it.
  const tooFast = late > 2 || engineCost8 > refreshes * REFRESH * 0.9;
  const faster = (refreshes - 1) * REFRESH;
  engineCosts = [];
  gpuCosts = [];
  late = 0;
  if (tooFast) {
    calm = 0;
    if (trying) patience = Math.min(patience * 2, 32);
    trying = 0;
    if (refreshes < 4) ++refreshes;
  } else if (refreshes > fewest && engineCost8 < faster * 0.8 &&
             gpuCost8 < faster && ++calm >= patience) {
    calm = 0;
    trying = 4;
    --refreshes;
  } else if (trying && !--trying) {
    patience = 2;
  }
}
// Which on-screen keyboard the engine wants, and what its focused field is for
// (an autocomplete token). See keyboard.js and autofill.js.
let keyboard = 'none ';
async function reportKeyboard(tapped) {
  const mode = engine.UTF8ToString(await engine._manganese_keyboard() >>> 0);
  const kind = engine.UTF8ToString(
      await engine._manganese_autofill_kind() >>> 0);
  if (`${mode} ${kind}` === keyboard && !tapped) return;
  keyboard = `${mode} ${kind}`;
  postMessage({ type: 'keyboard', mode, kind, tapped });
}

let idleTicks = 0;
let pace = null;  // While the timing report is recorded.

// Has tick() called `delay` from now, or earlier. A browser makes a timer wait for
// 4 ms at least, which would be for every step of a page that works in steps.
const atOnce = new MessageChannel();
let asked = false;  // By way of that.
let timerDue = 0;
atOnce.port1.onmessage = () => tick();
function schedule(delay) {
  if (asked) return;
  const due = performance.now() + delay;
  if (timer && timerDue <= due) return;
  pace?.asked(delay);
  clearTimeout(timer);
  timer = 0;
  if (delay < 1) {
    asked = true;
    atOnce.port2.postMessage(0);
  } else {
    timer = setTimeout(tick, delay);
    timerDue = due;
  }
}

// Moves and scrolls wait here for the next frame, and ones that come meanwhile
// are merged: the engine may lay the page out again for each.
let move = null;
let moveTime = 0;  // When the latest came.
let moveIsNew = false;  // It came since the last tick.
// Without another for this long, they have stopped.
const MOVES_END = 20;

function merge(next) {
  if (move?.flags !== next.flags) return false;
  // A finger's samples all go on, in one event.
  if (next.type === 'touch') {
    if (move?.type !== 'touch') return false;
    move = { ...next, samples: move.samples.concat(next.samples) };
    return true;
  }
  if (move?.type !== next.type || move.modifiers !== next.modifiers ||
      move.button !== next.button) {
    return false;
  }
  if (next.type !== 'mouse') {
    next = { ...next, dx: move.dx + next.dx, dy: move.dy + next.dy };
  }
  if (next.type === 'pinch') next.factor *= move.factor;
  move = next;
  return true;
}

function sendMove() {
  const sent = move;
  move = null;
  if (sent) commands[sent.type](sent);
}

// Timers come late more often than early.
const SLACK = 1.5;
// Until when the page goes first: a frame that took long is followed by as long a
// time for its scripts, or one that is busy loading would do little but draw.
let pageFirst = 0;
const frameDue = () => Math.max(answering ? 0 : pageFirst,
    lastFrame + (answering ? refreshes : ANIMATING) * REFRESH - SLACK);

let ticking = false;
async function tick() {
  clearTimeout(timer);
  timer = 0;
  asked = false;
  if (ticking) return;  // It schedules the next one itself.
  ticking = true;
  try {
    await tickOnce();
  } finally {
    ticking = false;
  }
  const next = await engine._manganese_next_work();
  const wait = frameDue() - performance.now();
  // One that is due and did not come may be on its way through the compositor.
  const look = idleTicks > 200 ? 30 : wait > 0 ? Math.min(wait, 4)
      : idleTicks < 4 ? 1 : 4;
  schedule(next < 0 ? look : Math.min(next, look));
}

async function tickOnce() {
  const began = performance.now();
  pace?.tick(began, began >= frameDue() && framesInFlight >= 2);
  // Drawn as they come, not when this timer finds them: they come in step with
  // the display, and one that has waited shows where the finger was.
  if (began >= frameDue() && framesInFlight < 2 &&
      (moveIsNew || began - moveTime > MOVES_END)) {
    sendMove();
  }
  if (moveIsNew && began >= frameDue() && framesInFlight >= 2) ++late;
  moveIsNew = false;
  await engine._manganese_tick();
  const now = performance.now();
  // A move still waiting came too early for this frame, or the GPU is behind.
  const begin = !move && now >= frameDue() && framesInFlight < 2;
  if (compositorThread) {
    if (begin) {
      lastFrame = now;
      answering = false;
      await reportKeyboard(false);
      ++idleTicks;
    }
  } else if (begin || begun) {
    // Through the compositor a frame is finished some ticks after it was begun,
    // and the next is not to wait for so much longer: count from when this one
    // was due, in step with those before. Long ago, nothing moved.
    const late = now - frameDue() - SLACK;
    const start = late < 100 ? now - late % (ANIMATING * REFRESH) : now;
    if (begin) answering = false;
    const pixels = await engine._manganese_frame(begin ? 1 : 0) >>> 0;
    const drawn = performance.now();
    pageFirst = drawn + (drawn - now);
    if (begin) {
      begun = pixels > 0;
      if (begun) lastFrame = start;
    }
    if (pixels === BEGUN) {
      idleTicks = 0;
    } else if (pixels) {
      await reportKeyboard(false);
      idleTicks = 0;
      const { width, height } = size;
      // A copy, since an ImageData takes no shared memory.
      if (pixels > BEGUN) context.putImageData(new ImageData(new Uint8ClampedArray(
          engine.HEAPU8.slice(pixels, pixels + width * height * 4).buffer),
          width, height), 0, 0);
      else {
        ++framesInFlight;
        const submitted = performance.now();
        const done = gpuQueue.onSubmittedWorkDone().finally(() => {
          gpuTime = performance.now() - submitted;
          pace?.add('gpu', gpuTime);
        });
        const shown = remote?.shown();
        if (pace) shown?.then(() => pace?.add('shown', performance.now() - submitted));
        Promise.allSettled([done, shown]).then(() => { --framesInFlight; });
      }
      const end = performance.now();
      pace?.frame(began, end);
      addCosts(end - began, gpuTime ?? 0);
      postMessage({ type: 'frame', time: end - now, gpu: gpuTime, popupDrawn });
      popupDrawn = false;
    } else if (begin) {
      ++idleTicks;
    }
  }
  // Between tasks no frame holds a pointer into Blink's heap.
  if (idleTicks === 200) await engine._manganese_collect_garbage();
  else await engine._manganese_collect_dropped_frames();
}

// Hands one of the host's files to the engine, which copies what it keeps.
function withFile(name, type, bytes, use) {
  const data = new Uint8Array(bytes);
  const pointer = engine._malloc(data.length || 1);
  if (!pointer) {
    host.console(3, `${name}: too large to open`);
    return;
  }
  engine.HEAPU8.set(data, pointer >>> 0);
  after(withString(name, (n) => withString(type, (t) =>
            use(n, t, pointer, data.length))),
        () => engine._free(pointer));
}

// A page's alert(), confirm() or prompt(). The engine waits for the answer.
let answerDialog;
async function showDialog(kind, origin, message, initial) {
  const [type, site, text, value] =
      [kind, origin, message, initial].map((p) => engine.UTF8ToString(p >>> 0));
  const answer = await new Promise((resolve) => {
    answerDialog = resolve;
    postMessage({ type: 'dialog', kind: type, origin: site, message: text,
                  initial: value });
  });
  if (answer == null) return 0;
  const length = engine.lengthBytesUTF8(answer) + 1;
  const pointer = engine._malloc(length);
  engine.stringToUTF8(answer, pointer, length);
  return pointer;
}

const commands = {
  ...mediaCommands,
  dialogAnswer({ answer }) { answerDialog(answer); },
  async start({ canvas, popupCanvas, gpu, width, height, scale, fonts, relay, siteStorage,
                mediaTypes, touchScreen, compositorPort, ...site }) {
    ({ packed } = site);
    storage = siteStorage;
    size = { width, height };
    const opening = openHttp(relay);
    // All at once, and while the engine loads.
    const fontFiles = fonts.map((font) => loadFont(font.outline ?? font));
    const cookies = loadCookies().catch((error) => {
      host.console(2, `Cookies were not loaded: ${error.message}`);
      return null;
    });
    let device;
    if (compositorPort) {
      // Once the engine is loaded.
    } else if (gpu) {
      device = remote = remoteDevice(gpu, postMessage.bind(self));
      gpuQueue = device.queue;
      fewest = refreshes = 2;
    } else {
      device = await openGpu(canvas, popupCanvas);
      context ??= canvas.getContext('2d', { alpha: false });
    }
    let instance;
    threads = crossOriginIsolated && site.threads;
    if (!threads) host.console(1, 'No memory to share between threads here');
    // As the engine was linked (BUILD.gn): 256 MB at first and 2 GB at most.
    const memory = new WebAssembly.Memory(
        { initial: 4096, maximum: 32768, shared: threads });
    engine = await createEngine({
      host,
      wasmMemory: memory,
      onPiece(number, ms, bytes) {
        pieces ??= { count: 0, bytes: 0, ms: 0 };
        ++pieces.count;
        pieces.bytes += bytes;
        pieces.ms += ms;
      },
      preinitializedWebGPUDevice: device,
      instantiateWasm(imports, done) {
        prepareImports(imports, showDialog);
        // Without them while working on the engine, unless it was split.
        const rest = [  // The first is compressed as it is.
          fetch(new URL('./dist/manganese.pieces', import.meta.url)),
          load('./dist/manganese.data', 'application/octet-stream')];
        rest.forEach((one) => one.catch(() => {}));  // Waited for below.
        load('./dist/manganese.wasm', 'application/wasm')
            .then((reply) => WebAssembly.instantiateStreaming(
                threads ? reply : unshare(reply, imports), imports))
            .then(async ({ instance: made, module }) => {
              instance = made;
              if (made.exports.is_split) await placeRest(made, memory, ...rest);
              done(made, module);
            })
            .catch((error) => postMessage({
              type: 'crash', text: `The engine did not load: ${error.message}` }));
        return {};
      },
      print: (text) => host.console(1, text),
      printErr: (text) => host.console(2, text),
    });
    if (compositorPort) {
      const { compositorReady, canvases } = await openCompositor(
          compositorPort, gpu ? [] : [canvas, popupCanvas], gpu);
      device = compositorReady;
      if (!device) context = canvases[0].getContext('2d', { alpha: false });
    }
    // At once, whatever is under way: for after a crash.
    readMemory = () =>
        engine.UTF8ToString(instance.exports.manganese_memory() >>> 0);
    nesting = orderCalls(engine, instance, site.stack);
    if (site.stack) host.console(1, `Calls nest ${nesting}`);
    for (const [i, font] of fonts.entries()) {
      const bytes = await fontFiles[i];
      withBytes(bytes, (p) => font.outline ?
          engine._manganese_declare_font(i, p, bytes.length) :
          engine._manganese_add_font(p, bytes.length));
      if (font.outline) laterFonts.set(i, font.whole);
    }
    http = await opening;
    startMedia(engine, mediaTypes, gpuQueue);
    await touchCommands.configure(engine, touchScreen);
    if (site.timeZone) {
      withString(site.timeZone, (p) => engine._manganese_set_time_zone(p));
    }
    if (site.userAgent) {
      withString(site.userAgent, (p) => engine._manganese_set_user_agent(p));
    }
    if (site.limits) engine._manganese_set_graphics_limits(...site.limits);
    // V8's built-in functions as WebAssembly, which some engines lack.
    if (site.scriptFlags) {
      await withString(site.scriptFlags, (f) =>
          engine._manganese_set_script_flags(f));
    }
    if (site.translated) await engine._manganese_set_translated(1);
    await engine._manganese_start(width, height, scale,
                                  site.compositor ? 1 : 0);
    // Before anything is loaded.
    const jar = await cookies;
    if (jar) withString(jar, (p) => engine._manganese_cookies_load(p));
    started = true;
    if (earlyResize) commands.resize(earlyResize);
    postMessage({ type: 'ready', gpu: !!device });
    schedule(0);
    // Not to be waited for: without, the compositor's thread does this as well.
    if (compositorThread) engine._manganese_start_pictures_thread();
  },
  devtoolsAttach({ tab }) { engine._manganese_devtools_attach(tab); },
  devtoolsDetach() { engine._manganese_devtools_detach(); },
  devtoolsSend({ message }) {
    const bytes = new TextEncoder().encode(message);
    withBytes(bytes, (p) => engine._manganese_devtools_send(p, bytes.length));
  },
  // Those for a URL, for DevTools, or the removal of the ones that match.
  async cookies({ id, url, remove }) {
    const json = await withString(url, (u) => withString(
        remove ? JSON.stringify(remove) : '', (r) =>
            engine._manganese_cookies_for(u, r)));
    postMessage({ type: 'cookies', id,
                  cookies: JSON.parse(engine.UTF8ToString(json >>> 0)) });
  },
  // Starts the timing report, or ends it.
  async timing({ on }) {
    timeCalls(on);
    const json = engine.UTF8ToString(engine._manganese_timing(on ? 1 : 0) >>> 0);
    const frames = pace?.report();
    pace = on ? createPace() : null;
    if (on) return;
    const MOVES = 2000;
    const began = performance.now();
    await engine._manganese_move_stack(MOVES);
    postMessage({ type: 'timing', json, frames,
                  move: (performance.now() - began) / MOVES });
  },
  // For the memory report: memory.js.
  async memory() {
    const json = engine.UTF8ToString(await engine._manganese_memory() >>> 0);
    postMessage({ type: 'memory', json, size: engine.HEAPU8.length,
                  gpu: ownDevice && gpuMemory(ownDevice), pieces });
  },
  clearCookies() {
    engine._manganese_cookies_clear();
    files.clear();  // What sites could tell a user by.
  },
  // With the size of where it is shown, which the tab before it may not get.
  // `beside` is the other one that stays to be seen: {id, width, height}.
  activateTab({ id, popup, width, height, scale, beside }) {
    if (popup) popups.add(id);
    else popups.delete(id);
    compositorThread?.postMessage({ popupTab: id, popup });
    if (beside) {
      engine._manganese_place_tab(beside.id, beside.width, beside.height, scale);
    }
    engine._manganese_activate_tab(id, width, height, scale, beside?.id ?? 0);
    keyboard = null;  // To be told again, of this tab.
  },
  placeTab({ id, width, height, scale }) {
    engine._manganese_place_tab(id, width, height, scale);
  },
  closeTab({ id }) { engine._manganese_close_tab(id); },
  // For checks: sleepTabs() is for the rest.
  async putTabAway({ seconds }) {
    postMessage({ type: 'putAway', done: await engine._manganese_put_tab_away(seconds) });
  },
  async saveTab({ id }) {
    const history = engine.UTF8ToString(
        await engine._manganese_save_tab(id) >>> 0);
    postMessage({ type: 'saved', tab: id, history });
  },
  // Goes to `url`, with `history` around it if that is of use.
  async restoreTab({ id, url, history }) {
    if (!history || !await withString(history, (p) =>
        engine._manganese_restore_tab(id, p))) {
      commands.navigate({ url });
    }
    schedule(0);
  },
  // Asks for a new engine, if so much of this one is empty once `tabs` sleep.
  async startAgain({ tabs, least }) {
    const empty = () => engine.HEAPU8.length - JSON.parse(readMemory()).malloc;
    // Nobody is waiting for anything now.
    if (engine.HEAPU8.length < least + 200 * 2 ** 20) return;
    await engine._manganese_release_memory();
    if (empty() < least) return;
    for (const tab of tabs) {
      if (engine.UTF8ToString(await engine._manganese_sleep_tab(tab) >>> 0)) return;
      postMessage({ type: 'slept', tab });
    }
    postMessage({ type: 'startAgain' });
  },
  // Those of `tabs`, the one that was seen longest ago first, that were not for
  // `after` seconds, and more if memory gets short.
  async sleepTabs({ tabs, after }) {
    const SHORT = 800 * 2 ** 20;  // In use.
    const used = () => JSON.parse(readMemory()).malloc;
    for (const pressed of [false, true]) {
      for (const tab of tabs) {
        const due = pressed ? tab.age > 60 && used() > SHORT
            : tab.age > after && !tab.recent || !tab.recent && used() > SHORT;
        if (tab.slept || !due) continue;
        const why = engine.UTF8ToString(
            await engine._manganese_sleep_tab(tab.id) >>> 0);
        if (why) {
          tab.age = 0;
          continue;
        }
        tab.slept = true;
        postMessage({ type: 'slept', tab: tab.id });
        await engine._manganese_release_memory();
      }
    }
  },
  leave({ id, proceed }) { engine._manganese_leave(id, proceed ? 1 : 0); },
  openBlocked({ id }) { engine._manganese_open_blocked(id); },
  permission({ origin, name, answer }) {
    withString(origin, (o) => withString(name, (n) =>
        engine._manganese_set_permission(o, n, answer)));
  },
  permissionAnswer({ id, allowed }) {
    engine._manganese_permission_answer(id, allowed);
  },
  // `kind`: see manganese_notification_event(). Only a click has a `url`, for
  // when the page that it is for is gone.
  async notificationEvent({ id, kind, action, url }) {
    const told = await engine._manganese_notification_event(id, kind, action);
    if (!told && url) postMessage({ type: 'unclaimedNotification', url });
    schedule(0);
  },
  position({ id, error, latitude = 0, longitude = 0, accuracy = 0,
             altitude = NaN, altitudeAccuracy = NaN, heading = NaN,
             speed = NaN, time = 0 }) {
    engine._manganese_position(id, error, latitude, longitude, accuracy,
                               altitude, altitudeAccuracy, heading, speed, time);
  },
  // Everything a site has stored here.
  async clearSite({ id, origin }) {
    let error;
    try {
      await withString(origin, async (o) => {
        await engine._manganese_cookies_clear_site(o);
        await engine._manganese_storage_clear(o);
      });
      await idb.deleteOrigin(origin);
      await deleteFiles(origin);
    } catch ({ message }) {
      error = message;
    }
    postMessage({ type: 'siteCleared', id, error });
  },
  navigate({ url }) {
    withString(url, (p) => engine._manganese_navigate(p));
  },
  traverse({ by }) {
    engine._manganese_traverse(by);
    schedule(0);
  },
  // Of where ordinary tabs are, and `id` is now.
  resize(message) {
    const { id, width, height, scale } = message;
    if (!started) {
      earlyResize = message;
      return;
    }
    if (width === size.width && height === size.height) return;
    size = { width, height };
    if (context?.putImageData) {  // See canvasTexture() for WebGPU.
      context.canvas.width = width;
      context.canvas.height = height;
    }
    engine._manganese_resize(width, height, scale);
    engine._manganese_place_tab(id, width, height, scale);
  },
  mouse({ kind, x, y, button, clicks, modifiers }) {
    engine._manganese_mouse(kind, x, y, button, clicks, modifiers);
  },
  // `flags` say what the compositor's thread has done: compositor_input.h.
  wheel({ x, y, dx, dy, modifiers, flags = 0 }) {
    engine._manganese_wheel(x, y, dx, dy, modifiers, flags & 1);
  },
  key({ kind, key, code, keyCode, text, modifiers }) {
    withString(key, (k) => withString(code, (c) => withString(text, (t) =>
        engine._manganese_key(kind, k, c, keyCode, t, modifiers))));
  },
  filesChosen({ id, files }) {
    for (const { name, type, lastModified, bytes } of files) {
      withFile(name, type, bytes, (n, t, pointer, length) =>
          engine._manganese_file_chosen(id, n, t, lastModified, pointer,
                                        length));
    }
    engine._manganese_files_done(id);
  },
  // One step of a drag from outside. Entering and dropping describe the data.
  async drag({ phase, id, x, y, modifiers, allowed, items, effectAllowed }) {
    if (items) {
      withString(effectAllowed, (e) => engine._manganese_drag_begin(e));
      for (const { kind, type, text, name, lastModified, bytes } of items) {
        if (kind === 'string') {
          withString(type, (t) => withString(text ?? '', (s) =>
              engine._manganese_drag_string(t, s)));
        } else {
          withFile(name ?? '', type, bytes ?? new ArrayBuffer(0),
                   (n, t, pointer, length) => engine._manganese_drag_file(
                       n, t, lastModified ?? 0, pointer, length));
        }
      }
    }
    const operation =
        await engine._manganese_drag(phase, x, y, modifiers, allowed);
    // Only dragover's: dragenter alone does not say whether a drop is taken.
    if (phase === 1) postMessage({ type: 'dragEffect', id, effect: operation });
  },
  async touch(message) {
    // A tap may have moved the focus.
    if (await touchCommands.touch(engine, message)) await reportKeyboard(true);
  },
  dragCancel() {
    engine._manganese_page_drag_cancel();
  },
  pinch({ x, y, dx, dy, factor }) {
    engine._manganese_pinch(x, y, dx, dy, factor);
  },
  showFocus() { engine._manganese_show_focus(); },
  // What the host browser's AutoFill put into the page's fields for it: pairs of
  // autocomplete token and value, some of them passwords.
  autofill({ values }) {
    for (const [token, value] of values) {
      withString(token, (t) => withString(value, (v) =>
          engine._manganese_autofill(t, v)));
    }
    engine._manganese_autofill_commit();
  },
  visibility({ visible }) { engine._manganese_set_visible(visible); },
  exitFullscreen() { engine._manganese_exit_fullscreen(); },
  execute({ script }) {
    withString(script, (p) => engine._manganese_execute(p));
  },
};

const clipboard = clipboardWorker(
    { engine: () => engine, withString, withBytes, withFile });
Object.assign(host, clipboard.host);
Object.assign(commands, clipboard.commands);

// Tells the page what went wrong, with what there is to go by. `dead` if the
// engine cannot go on: its own code stopped in the middle of something.
function crash(error, doing) {
  const dead = error instanceof WebAssembly.RuntimeError ||
      error instanceof RangeError ||
      (WebAssembly.SuspendError && error instanceof WebAssembly.SuspendError) ||
      !started;
  let memory = null;
  try {
    memory = engine.HEAPU8.length / 2 ** 20;
  } catch {}
  let held;  // What holds it: as in the memory report.
  try {
    if (dead) held = JSON.parse(readMemory());
  } catch {}
  postMessage({ type: 'crash', dead, doing, memory, threads, held,
                stack: dead ? `${measureStack()}; calls nest ${nesting}` : '',
                text: `${error?.name}: ${error?.message}\n${error?.stack}` });
}

async function onMessage({ data }) {
  if (data.type === 'gpu') return receive(data);
  // Input during startup is dropped.
  if (!started && data.type !== 'start' && data.type !== 'resize') return;
  try {
    if (data.type === 'wheel' || data.type === 'pinch' ||
        (data.type === 'mouse' && data.kind === 2) ||
        (data.type === 'touch' && data.kind === 1)) {
      if (!merge(data)) {
        sendMove();
        move = data;
      }
      moveTime = performance.now();
      moveIsNew = true;
      answering = true;
    } else {
      sendMove();  // Keeps the order.
      answering ||= data.type === 'mouse' || data.type === 'key' ||
          data.type === 'touch' ||
          data.type === 'autofill';
      await commands[data.type](data);
      if (data.type === 'mouse' && data.kind === 1) await reportKeyboard(true);
    }
    if (started) {
      idleTicks = 0;
      schedule(0);
    }
  } catch (error) {
    crash(error, data.type);
  }
}
self.onmessage = onMessage;
self.addEventListener('error', (event) => {
  crash(event.error ?? new Error(event.message), 'script');
});
self.addEventListener('unhandledrejection', ({ reason }) => {
  crash(reason, 'promise');
});
