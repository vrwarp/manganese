// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import { keepFastDuringInput } from './display-rate.js';
import { openDevice } from './gpu-device.js';
import { servePage } from './gpu-remote.js';
import { createHome } from './home.js';
import { keepUpdated } from './updates.js';
import { createKeyboard } from './keyboard.js';
import { Refused, Wisp } from './wisp.js';

const $ = (id) => document.getElementById(id);
const canvas = $('page');
const keys = $('keys');
const parameters = new URLSearchParams(location.hash.slice(1));
const EXAMPLE = 'https://vibe-grimoire.vrwarp.com/';  // For a first visit.
// Laid out in CSS pixels, drawn at this multiple of them. What was chosen in
// the settings is remembered, and comes before the address.
const SCALE = 'manganese:scale';
let scale = [localStorage.getItem(SCALE), parameters.get('scale')]
    .map(Number).find((value) => value > 0) ?? devicePixelRatio;

// The address of the Wisp relay that opens connections for the engine. The one
// that served this page is it, except for a static copy of the page, which
// tools/build_site.sh makes: then each user names their own.
const isStatic = document.documentElement.dataset.site === 'static';
const RELAY = 'manganese:relay';
// Offered to those with none of their own: Mercury Workshop's, who wrote Wisp.
const PUBLIC_RELAY = 'wss://wisp.mercurywork.shop/';

// The error that a relay, { url, user, password }, gives, or null.
async function relayProblem(relay) {
  const wisp = new Wisp(relay);
  try {
    await wisp.ready();
    return null;
  } catch (error) {
    return error instanceof Refused ? error
        : new Error('No Wisp relay answered at that address.');
  } finally {
    wisp.close();
  }
}

function savedRelay() {
  try {
    return JSON.parse(localStorage.getItem(RELAY));
  } catch {
    return null;
  }
}

function askForRelay(known, problem) {
  const form = $('relay');
  $('relay-origin').textContent = location.origin;
  $('relay-url').value = known?.url ?? PUBLIC_RELAY;
  $('relay-user').value = known?.user ?? '';
  $('relay-password').value = known?.password ?? '';
  $('relay-problem').textContent = problem?.message ?? '';
  form.hidden = false;
  return new Promise((resolve) => {
    form.onsubmit = async (event) => {
      event.preventDefault();
      $('relay-problem').textContent = 'Connecting…';
      let url = $('relay-url').value.trim().replace(/^http/i, 'ws');
      if (!/^wss?:/i.test(url)) url = `wss://${url}`;
      url = url.replace(/\/?$/, '/');  // Wisp addresses end in one.
      const relay = { url, user: $('relay-user').value,
                      password: $('relay-password').value };
      const problem = await relayProblem(relay);
      $('relay-problem').textContent = problem?.message ?? '';
      if (problem) return;
      localStorage.setItem(RELAY, JSON.stringify(relay));
      form.hidden = true;
      resolve(relay);
    };
  });
}

async function findRelay() {
  if (!isStatic) {
    const token = parameters.get('token');
    const url = new URL(token ? `wisp/${token}/` : 'wisp/', location.href).href
        .replace(/^http/, 'ws');
    const saved = savedRelay();
    const relay = saved?.url === url ? saved : { url };
    const problem = await relayProblem(relay);
    return problem?.login ? askForRelay(relay, problem) : relay;
  }
  const known = savedRelay();
  $('relay-row').hidden = false;
  $('relay-change').onclick = async () => {
    $('settings').close();
    if (!$('relay').hidden) return;
    await askForRelay(known);
    location.reload();  // The engine keeps the relay it started with.
  };
  const problem = known && await relayProblem(known);
  return known && !problem ? known : askForRelay(known, problem);
}

// Sites' localStorage is kept in this page's own, under this prefix.
const STORAGE = 'site:';

const history = [];
let position = -1;
let moving = false;
let title = '';  // Of the page in view.
let ready = false;
let first = parameters.get('url');  // What to load once the engine is ready.

const worker = new Worker('engine-worker.js', { type: 'module' });
const send = (type, values = {}) => worker.postMessage({ type, ...values });
const status = (text) => { $('status').textContent = text; };
const keyboard = createKeyboard({ keys, view: $('view'), send });
const home = createHome({
  element: $('home'), example: EXAMPLE,
  open(url) {
    keyboard.focus();
    navigate(url);
  },
});

function viewSize() {
  const box = $('view').getBoundingClientRect();
  return { width: Math.max(1, Math.round(box.width * scale)),
           height: Math.max(1, Math.round(box.height * scale)), scale };
}

function navigate(url) {
  // A colon before a digit is a port, not a scheme.
  if (!/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(url)) url = `https://${url}`;
  home.hide();
  $('address').value = url;
  status('Loading…');
  if (ready) send('navigate', { url });
  else first = url;
}

// The start page lies over the page in view, which Back returns to.
function showToolbar() {
  const url = history[position];
  $('address').value = home.isOpen ? '' : url ?? '';
  $('back').disabled = home.isOpen ? !url : position <= 0;
  $('forward').disabled = home.isOpen || position >= history.length - 1;
}
function openHome() {
  home.show();
  document.title = 'manganese';
  showToolbar();
}
function closeHome() {
  home.hide();
  document.title = title || 'manganese';
  keyboard.focus();
  showToolbar();
}

function step(by) {
  if (history[position + by] === undefined) return;
  position += by;
  moving = true;
  navigate(history[position]);
}

// Downloads. The name comes from a web page: no path, nothing invisible that
// would disguise it, and never empty.
const EXTENSIONS = {
  'application/json': 'json', 'application/pdf': 'pdf', 'application/zip': 'zip',
  'image/gif': 'gif', 'image/jpeg': 'jpg', 'image/png': 'png',
  'image/svg+xml': 'svg', 'image/webp': 'webp', 'text/csv': 'csv',
  'text/html': 'html', 'text/plain': 'txt',
};
function safeName(name, mime) {
  let safe = name
      .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
      .replace(/[\u0000-\u001f\u007f-\u009f\/\\]/g, '_')
      .replace(/^[\s.]+|[\s.]+$/g, '');
  if (safe.length > 200) {  // File systems stop at 255 bytes.
    const extension = /\.[^.]{1,16}$/.exec(safe)?.[0] ?? '';
    safe = safe.slice(0, 200 - extension.length) + extension;
  }
  const extension = EXTENSIONS[mime.split(';')[0]];
  return safe || `download${extension ? `.${extension}` : ''}`;
}

function save({ name, blob }) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  // Not at once: the browser may not have read it yet.
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

// As for the file chooser: where the click's activation did not survive the
// trip here, or WebKit would not honor it, a button saves instead. One at a
// time, in the order they came.
const waiting = [];
function offer() {
  $('saver').hidden = !waiting.length;
  if (waiting.length) $('save').textContent = `Save ${waiting[0].name}`;
}
$('save').onclick = () => {
  save(waiting.shift());
  offer();
};
$('save-cancel').onclick = () => {
  waiting.shift();
  offer();
};

function download({ name, mime, bytes }) {
  // A type the browser might open instead of saving would run as this page,
  // with the relay's address and every site's storage, so none is passed on.
  const type = /(html|xml|javascript|ecmascript)/i.test(mime)
      ? 'application/octet-stream' : mime;
  const file = { name: safeName(name, mime),
                 blob: new Blob([bytes], { type }) };
  const webKit = navigator.vendor === 'Apple Computer, Inc.';
  if (!webKit && !waiting.length && navigator.userActivation?.isActive) {
    save(file);
  } else {
    waiting.push(file);
    offer();
  }
}

// The engine's file chooser, as one of this page's. The click that asked for it
// reached the engine in a message, so its user activation may have expired, and
// WebKit does not carry it that far at all: then a button here opens it.
let endChoice = null;  // Cancels the choice in progress.

function chooseFiles({ id, accept, multiple }) {
  endChoice?.();
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  input.hidden = true;
  document.body.append(input);
  let done = false;
  const finish = async (chosen) => {
    if (done) return;
    done = true;
    endChoice = null;
    input.remove();
    $('chooser').hidden = true;
    const files = [];
    for (const file of chosen) {
      try {
        files.push({ name: file.name, type: file.type,
                     lastModified: file.lastModified,
                     bytes: await file.arrayBuffer() });
      } catch (error) {
        console.warn(`${file.name} was not read: ${error.message}`);
      }
    }
    worker.postMessage({ type: 'filesChosen', id, files },
                       files.map((file) => file.bytes));
  };
  endChoice = () => finish([]);
  input.addEventListener('change', () => finish([...input.files]));
  input.addEventListener('cancel', () => finish([]));
  $('choose').textContent = multiple ? 'Choose files…' : 'Choose file…';
  $('choose').onclick = () => {
    $('chooser').hidden = true;
    input.click();
  };
  $('choose-cancel').onclick = () => finish([]);
  const webKit = navigator.vendor === 'Apple Computer, Inc.';
  if (!webKit && navigator.userActivation?.isActive) input.click();
  else $('chooser').hidden = false;
}

// Shows how fast frames come, and the time that drawing one takes the engine and
// then the GPU. Twice a second, as each change makes this page draw as well.
let frames = [];
function countFrame(frame) {
  if (!frames.length) setTimeout(showFrames, 500);
  frames.push({ ...frame, at: performance.now() });
}
function showFrames() {
  const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
  const gaps = frames.slice(1).map(({ at }, i) => at - frames[i].at)
      .filter((gap) => gap < 250);  // Longer ones are pauses.
  const gpu = frames.map((frame) => frame.gpu).filter((time) => time !== null);
  const times = [mean(frames.map((frame) => frame.time))];
  if (gpu.length) times.push(mean(gpu));
  status((gaps.length ? `${Math.round(1000 / mean(gaps))} fps, ` : '') +
         `${times.map(Math.round).join('+')} ms`);
  frames = [];
}

const handlers = {
  ready() {
    ready = true;
    if (first) navigate(first);
    else status('Ready');
  },
  committed({ url, failed }) {
    const again = moving || url === history[position];
    keyboard.committed();
    if (moving) {
      moving = false;
      history[position] = url;  // It may have redirected.
    } else if (url !== history[position]) {
      history.splice(++position, Infinity, url);
    }
    title = '';
    if (!failed) home.visited(url, again);
    showToolbar();
  },
  storage({ origin, json }) {
    try {
      localStorage.setItem(STORAGE + origin, json);
    } catch (error) {
      console.warn(`${origin} was not saved: ${error.message}`);
    }
  },
  title(data) {
    ({ title } = data);
    if (!home.isOpen) document.title = title || 'manganese';
    if (history[position]) home.titled(history[position], title);
  },
  keyboard: keyboard.change,
  chooseFiles,
  download,
  dragEffect({ id, effect }) {
    if (drag?.id === id) drag.effect = DROP_EFFECTS[effect] ?? 'none';
  },
  frame: countFrame,
  console({ level, text }) {
    (level >= 3 ? console.error : level === 2 ? console.warn : console.log)(text);
  },
  crash({ text }) { status('Crashed'); console.error(text); },
};
worker.onmessage = ({ data }) => handlers[data.type]?.(data);
worker.onerror = (event) =>
    handlers.crash({ text: event.message || 'engine worker failed to load' });

$('go').addEventListener('submit', (event) => {
  event.preventDefault();
  const url = $('address').value.trim();
  if (!url) return;
  keyboard.focus();
  navigate(url);
});
const COMPOSITOR = 'manganese:compositor';
const compositor = parameters.has('compositor')
    ? parameters.get('compositor') === '1'
    : localStorage.getItem(COMPOSITOR) === 'on';
$('compositor').checked = compositor;
$('compositor').onchange = () => {
  localStorage.setItem(COMPOSITOR, $('compositor').checked ? 'on' : 'off');
  location.reload();
};

$('settings-button').onclick = () => $('settings').showModal();
if (isStatic) {
  $('version-row').hidden = false;
  keepUpdated({ version: $('version'), button: $('update') });
}

$('home-button').onclick = () => (home.isOpen && history[position] ? closeHome : openHome)();
$('back').onclick = () => (home.isOpen ? closeHome() : step(-1));
$('forward').onclick = () => step(1);
$('reload').onclick = () => {
  if (!history[position]) return;
  moving = true;
  navigate(history[position]);
};

// WebInputEvent::Modifiers.
const modifiers = (e) => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) |
    (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0) |
    (e.buttons & 1 ? 1 << 6 : 0);
const point = (e) => {
  const box = canvas.getBoundingClientRect();
  return { x: (e.clientX - box.left) * scale, y: (e.clientY - box.top) * scale };
};

// A finger scrolls; if it did not move, it was a click.
let touch = null;
let clicks = { time: 0, count: 0, x: 0, y: 0 };
function clickCount(p) {
  const now = performance.now();
  const near = Math.hypot(p.x - clicks.x, p.y - clicks.y) < 8 * scale;
  clicks = { time: now, x: p.x, y: p.y,
             count: near && now - clicks.time < 400 ? clicks.count + 1 : 1 };
  return clicks.count;
}
keepFastDuringInput(canvas);
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const p = point(e);
  if (e.pointerType === 'touch') {
    touch = { id: e.pointerId, ...p, startX: p.x, startY: p.y, moved: false };
  } else {
    send('mouse', { kind: 0, ...p, button: e.button, clicks: clickCount(p), modifiers: modifiers(e) });
  }
});
canvas.addEventListener('pointermove', (e) => {
  const p = point(e);
  if (e.pointerType !== 'touch') {
    send('mouse', { kind: 2, ...p, button: e.buttons & 1 ? 0 : -1, clicks: 0, modifiers: modifiers(e) });
  } else if (touch?.id === e.pointerId) {
    touch.moved ||= Math.hypot(p.x - touch.startX, p.y - touch.startY) > 8 * scale;
    if (touch.moved) {
      send('wheel', { x: touch.startX, y: touch.startY, dx: touch.x - p.x, dy: touch.y - p.y, modifiers: 0 });
      touch.x = p.x;
      touch.y = p.y;
    }
  }
});
canvas.addEventListener('pointerup', (e) => {
  const p = point(e);
  if (e.pointerType === 'touch') {
    if (touch && !touch.moved) {
      const count = clickCount(p);
      send('mouse', { kind: 2, ...p, button: -1, clicks: 0, modifiers: 0 });
      send('mouse', { kind: 0, ...p, button: 0, clicks: count, modifiers: 1 << 6 });
      send('mouse', { kind: 1, ...p, button: 0, clicks: count, modifiers: 0 });
    }
    touch = null;
  } else {
    send('mouse', { kind: 1, ...p, button: e.button, clicks: clicks.count, modifiers: modifiers(e) });
  }
  keyboard.tapped();
  keyboard.focus();
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 40 : 1;
  send('wheel', { ...point(e), dx: e.deltaX * unit * scale, dy: e.deltaY * unit * scale, modifiers: modifiers(e) });
}, { passive: false });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
// Else this browser would take the focus from `keys`, after a tap too.
canvas.addEventListener('mousedown', (e) => e.preventDefault());

keys.addEventListener('keydown', (e) => {
  if (e.isComposing || e.metaKey) return;
  const common = { key: e.key, code: e.code, keyCode: e.keyCode, modifiers: modifiers(e) };
  send('key', { kind: 0, ...common, text: '' });
  const text = e.key === 'Enter' ? '\r' : e.key.length === 1 && !e.ctrlKey ? e.key : '';
  if (text) send('key', { kind: 1, ...common, text });
  if (e.key !== 'Unidentified') e.preventDefault();
});
keys.addEventListener('keyup', (e) => {
  send('key', { kind: 2, key: e.key, code: e.code, keyCode: e.keyCode, modifiers: modifiers(e), text: '' });
});
// Software keyboards and input methods report text, not keys.
function sendText() {
  for (const character of keys.value) {
    send('key', { kind: 1, key: character, code: '', keyCode: 0, modifiers: 0, text: character });
  }
  keys.value = '';
}
keys.addEventListener('input', (e) => { if (!e.isComposing) sendText(); });
// Not every browser sends an input event after composing ends.
keys.addEventListener('compositionend', sendText);

// Dragging files, text and links in from outside. The engine answers each
// dragover with what a drop would do, which this page's next one shows. While
// the drag moves only the kinds and types of its data can be read.
const DRAGGED_TEXT = ['text/plain', 'text/html', 'text/uri-list'];
// DataTransfer.effectAllowed as a mask of DragOperations, and one of those as a
// dropEffect.
const OPERATIONS = { none: 0, copy: 1, link: 2, move: 16, copyLink: 3,
                     copyMove: 17, linkMove: 18, all: 19, uninitialized: 19 };
const DROP_EFFECTS = { 0: 'none', 1: 'copy', 2: 'link', 16: 'move' };
let drag = null;  // The drag now over the page: {id, effect}.
let drags = 0;
let dragOver = null;  // The latest dragover, to be sent with the next frame.
// Keeps the order of what is sent: a drop waits for its files to be read, and
// whatever comes after it waits too.
let dragSent = Promise.resolve();

function sendDrag(message) {
  dragSent = dragSent.then(async () => {
    const ready = await message;
    const buffers = (ready.items ?? []).flatMap((item) => item.bytes ?? []);
    worker.postMessage({ type: 'drag', ...ready }, buffers);
  }).catch((error) => console.warn(`A drag was lost: ${error.message}`));
}

const dragStep = (phase, e) => ({
  phase, id: drag.id, ...point(e), modifiers: modifiers(e),
  allowed: OPERATIONS[e.dataTransfer.effectAllowed] ?? OPERATIONS.all,
});

function flushDragOver() {
  if (dragOver) sendDrag(dragOver);
  dragOver = null;
}

function enterDrag(e) {
  const items = [...e.dataTransfer.items]
      .filter(({ kind, type }) => kind === 'file' || DRAGGED_TEXT.includes(type))
      .map(({ kind, type }) => ({ kind, type }));
  // WebKit may name no items before the drop.
  if (!items.length && e.dataTransfer.types.includes('Files')) {
    items.push({ kind: 'file', type: '' });
  }
  if (!items.length) return;
  drag = { id: ++drags, effect: null };
  sendDrag({ ...dragStep(0, e), items,
             effectAllowed: e.dataTransfer.effectAllowed });
}

function leaveDrag(e) {
  if (!drag) return;
  dragOver = null;
  sendDrag(dragStep(2, e));
  drag = null;
}

// What a drop brought. Everything is taken from `transfer` before the first
// await, as it can be read only during the event.
async function readDrop(transfer) {
  const taken = [];
  for (const item of transfer.items) {
    if (item.kind === 'file') {
      // Folders are not offered to pages.
      if (item.webkitGetAsEntry?.()?.isDirectory) continue;
      const file = item.getAsFile();
      if (file) taken.push(file);
    } else if (DRAGGED_TEXT.includes(item.type)) {
      taken.push({ kind: 'string', type: item.type,
                   text: transfer.getData(item.type) });
    }
  }
  const items = [];
  for (const one of taken) {
    if (!(one instanceof File)) {
      items.push(one);
      continue;
    }
    try {
      items.push({ kind: 'file', name: one.name, type: one.type,
                   lastModified: one.lastModified,
                   bytes: await one.arrayBuffer() });
    } catch (error) {
      console.warn(`${one.name} was not read: ${error.message}`);
    }
  }
  return items;
}

const overPage = (e) => e === canvas || e === keys;
// This page's own text fields take dragged text as usual.
const ownTextDrag = (e) => e.target instanceof HTMLInputElement &&
    !e.dataTransfer.types.includes('Files');

// Everywhere in this page: a file dropped beside the site's page must not make
// the browser leave manganese to open it.
function dragMoved(e) {
  if (ownTextDrag(e)) {
    leaveDrag(e);
    return;
  }
  e.preventDefault();
  if (!overPage(e.target)) {
    leaveDrag(e);
    e.dataTransfer.dropEffect = 'none';
    return;
  }
  if (!drag) {
    enterDrag(e);
  } else if (e.type === 'dragover') {
    if (!dragOver) requestAnimationFrame(flushDragOver);
    dragOver = dragStep(1, e);
  }
  if (!drag) {
    e.dataTransfer.dropEffect = 'none';
    return;
  }
  // Until the engine has answered, let the drop happen.
  const allowed = OPERATIONS[e.dataTransfer.effectAllowed] ?? OPERATIONS.all;
  e.dataTransfer.dropEffect =
      drag.effect ?? DROP_EFFECTS[allowed & -allowed];
}
addEventListener('dragenter', dragMoved);
addEventListener('dragover', dragMoved);
addEventListener('dragleave', (e) => {
  if (overPage(e.target) && !overPage(e.relatedTarget)) leaveDrag(e);
});
addEventListener('drop', (e) => {
  if (ownTextDrag(e)) return;
  e.preventDefault();
  if (overPage(e.target) && !drag) enterDrag(e);
  if (!drag) return;
  if (!overPage(e.target)) {
    leaveDrag(e);
    return;
  }
  flushDragOver();
  const step = dragStep(3, e);
  const effectAllowed = e.dataTransfer.effectAllowed;
  sendDrag(readDrop(e.dataTransfer).then((items) => items.length
      ? { ...step, items, effectAllowed }
      : { ...step, phase: 2 }));
  drag = null;
  keyboard.focus();
});

new ResizeObserver(() => send('resize', viewSize())).observe($('view'));

const scales = [...new Set([devicePixelRatio, scale, 1.5, 1])]
    .filter((value) => value <= Math.max(devicePixelRatio, scale))
    .sort((a, b) => b - a);
for (const value of scales) {
  $('scale').add(new Option(`${Number(value.toFixed(2))}×`, value, false,
                            value === scale));
}
$('scale-row').hidden = scales.length < 2;
$('scale').onchange = () => {
  scale = Number($('scale').value);
  localStorage.setItem(SCALE, scale);
  send('resize', viewSize());
};

if (!first) openHome();

const siteStorage = Object.fromEntries(Object.entries(localStorage)
    .filter(([key]) => key.startsWith(STORAGE))
    .map(([key, value]) => [key.slice(STORAGE.length), value]));

const relay = await findRelay();
const { width, height } = viewSize();
canvas.width = width;
canvas.height = height;
// Who draws: the Worker, except where its frames would be copied. See
// gpu-remote.js. #gpu=page and #gpu=worker choose for tests.
const drawsHere = (parameters.get('gpu') ??
    (navigator.vendor === 'Apple Computer, Inc.' ? 'page' : 'worker')) === 'page';
const report = (text) => handlers.console({ level: 3, text });
const device = drawsHere && await openDevice(
    report, (text) => handlers.crash({ text })).catch(
    ({ message }) => void report(`WebGPU: ${message}`));
const served = device && servePage(
    device, canvas, (...message) => worker.postMessage(...message), report);
if (served) handlers.gpu = served.receive;
const offscreen = served ? null : canvas.transferControlToOffscreen();
worker.postMessage({
  type: 'start', canvas: offscreen, gpu: served?.description, siteStorage, width, height, scale,
  relay, packed: isStatic, compositor,
  fonts: ['./dist/fonts/Arimo.ttf', './dist/fonts/Arimo-Italic.ttf',
          './dist/fonts/Tinos.ttf', './dist/fonts/Cousine.ttf',
          './dist/fonts/NotoSansSC.ttf', './dist/fonts/NotoColorEmoji.ttf'],
}, offscreen ? [offscreen] : []);
