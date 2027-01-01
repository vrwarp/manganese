// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import { keepFastDuringInput } from './display-rate.js';
import { openDevice } from './gpu-device.js';
import { servePage } from './gpu-remote.js';
import { createHome } from './home.js';
import { keepUpdated } from './updates.js';
import { createFields } from './autofill.js';
import { createKeyboard } from './keyboard.js';
import { createSettings } from './settings.js';
import { createCrashReport } from './crash.js';
import { appleHost, createClipboard } from './clipboard.js';
import { createMenu } from './menu.js';
import * as media from './media.js';

const $ = (id) => document.getElementById(id);
const canvas = $('page');
const keys = $('keys');
const parameters = new URLSearchParams(location.hash.slice(1));
// Laid out in CSS pixels, drawn at this multiple of them. What was chosen in
// the settings is remembered, and comes before the address.
const SCALE = 'manganese:scale';
let scale = [localStorage.getItem(SCALE), parameters.get('scale')]
    .map(Number).find((value) => value > 0) ?? devicePixelRatio;

const isStatic = document.documentElement.dataset.site === 'static';

// Sites' localStorage is kept in this page's own, under this prefix.
const STORAGE = 'site:';

let shown;  // The address of the page in view.
let going = { back: false, forward: false };  // Where the engine can go.
let moving = false;  // Going back or forward, or reloading.
let title = '';  // Of the page in view.
let ready = false;
// What to load once the engine is ready: what the address names, or the page that
// was open when a change of settings loaded this one again.
const RESUME = 'manganese:resume';
let first = parameters.get('url') ?? sessionStorage.getItem(RESUME);
sessionStorage.removeItem(RESUME);

const worker = new Worker('engine-worker.js', { type: 'module' });
// Through the clipboard, which keeps input behind a paste it is gathering.
const send = (type, values = {}) => clipboard.send({ type, ...values });
const status = (text) => { $('status').textContent = text; };
// `keys`, and the fields for this browser's AutoFill.
const typing = $('fields');
const fields = createFields({
  container: typing, keys,
  fill: (values) => send('autofill', { values }),
});
const keyboard = createKeyboard({ keys, fields, view: $('view'), send });
const home = createHome({
  element: $('home'),
  open(url) {
    keyboard.focus();
    navigate(url);
  },
});
media.attach(worker, $('view'));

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
  // Not while someone types in it.
  if (document.activeElement !== $('address')) {
    $('address').value = home.isOpen ? '' : shown ?? '';
  }
  $('back').disabled = home.isOpen ? !shown : !going.back;
  $('forward').disabled = home.isOpen || !going.forward;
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

// The engine keeps the history: frames in a page have entries of their own.
function step(by) {
  if (!ready) return;
  moving = true;
  send('traverse', { by });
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

const focusPage = keyboard.focus;
const clipboard = createClipboard(
    { worker, keys: typing, prompts: document.querySelector('.prompts'),
      focusPage });
const menu = createMenu({
  view: $('view'), getScale: () => scale, clipboard, navigate, step, focusPage,
  reload: () => $('reload').onclick(),
  canGo: (by) => (by < 0 ? going.back : going.forward),
});

const crashReport = createCrashReport({
  view: $('view'),
  about: () => ({ page: shown, scale, size: viewSize(),
                  version: $('version').textContent }),
  reload() {
    if (shown) sessionStorage.setItem(RESUME, shown);
    location.reload();
  },
});

const handlers = {
  media: media.handle,
  ready() {
    ready = true;
    if (first) navigate(first);
    else status('Ready');
  },
  committed({ url, sameDocument, failed }) {
    const again = moving || url === shown;
    moving = false;
    shown = url;
    if (!sameDocument) {
      keyboard.committed();
      menu.close();
      clipboard.reset();
      title = '';
    }
    if (!failed) {
      home.visited(url, again);
      if (title) home.titled(url, title);
    }
    showToolbar();
  },
  history({ back, forward }) {
    going = { back, forward };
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
    if (shown) home.titled(shown, title);
  },
  keyboard: keyboard.change,
  chooseFiles,
  download,
  clipboardWrite: clipboard.write,
  clipboardAsk: clipboard.ask,
  contextMenu({ menu: data }) { menu.show(data); },
  dragEffect({ id, effect }) {
    if (drag?.id === id) drag.effect = DROP_EFFECTS[effect] ?? 'none';
  },
  frame: countFrame,
  console({ level, text }) {
    crashReport.note(level, text);
    (level >= 3 ? console.error : level === 2 ? console.warn : console.log)(text);
  },
  crash(data) {
    if (data.dead !== false) status('Crashed');
    crashReport.show(data);
  },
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
const settings = createSettings({
  isStatic, token: parameters.get('token'), scale, compositor,
  setScale(value) {
    scale = value;
    localStorage.setItem(SCALE, scale);
    send('resize', viewSize());
  },
  setCompositor(on) { localStorage.setItem(COMPOSITOR, on ? 'on' : 'off'); },
  clearCookies() {
    if (ready) send('clearCookies');
    return ready;
  },
  restart() {
    if (!home.isOpen && shown) {
      sessionStorage.setItem(RESUME, shown);
    }
    location.reload();  // The engine keeps what it started with.
  },
});
$('settings-button').onclick = () => settings.open();
if (isStatic) {
  $('version-row').hidden = false;
  keepUpdated({ version: $('version'), button: $('update') });
}

$('home-button').onclick = () => (home.isOpen && shown ? closeHome : openHome)();
$('back').onclick = () => (home.isOpen ? closeHome() : step(-1));
$('forward').onclick = () => step(1);
$('reload').onclick = () => {
  if (!shown) return;
  moving = true;
  navigate(shown);
};

// WebInputEvent::Modifiers.
const modifiers = (e) => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) |
    (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0) |
    (e.buttons & 1 ? 1 << 6 : 0);
const point = (e) => {
  const box = canvas.getBoundingClientRect();
  return { x: (e.clientX - box.left) * scale, y: (e.clientY - box.top) * scale };
};

// A finger scrolls; if it did not move, it was a click. Two zoom.
let touch = null;
const fingers = new Map();  // Where each is, by pointerId.
function between() {
  const [a, b] = fingers.values();
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
           apart: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
}
let clicks = { time: 0, count: 0, x: 0, y: 0 };
function clickCount(p) {
  const now = performance.now();
  const near = Math.hypot(p.x - clicks.x, p.y - clicks.y) < 8 * scale;
  clicks = { time: now, x: p.x, y: p.y,
             count: near && now - clicks.time < 400 ? clicks.count + 1 : 1 };
  return clicks.count;
}
keepFastDuringInput(canvas);
// A finger held still asks for a context menu, as on a touch screen.
const LONG_PRESS = 500;
let lastRight = 0;  // When the secondary button last went down.
let lastPointer = 'mouse';
let controlClick = false;  // A Mac's other way to click the secondary button.
function endTouch() {
  if (!touch) return;
  clearTimeout(touch.timer);
  if (touch.held) send('longPress', { x: touch.startX, y: touch.startY, down: 0 });
  touch = null;
}
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const p = point(e);
  lastPointer = e.pointerType;
  if (e.pointerType === 'touch') {
    endTouch();
    fingers.set(e.pointerId, p);
    if (fingers.size > 1) return;
    touch = { id: e.pointerId, ...p, startX: p.x, startY: p.y, moved: false };
    touch.timer = setTimeout(() => {
      if (!touch || touch.moved) return;
      touch.held = true;
      send('longPress', { x: touch.startX, y: touch.startY, down: 1 });
    }, LONG_PRESS);
  } else {
    controlClick = appleHost && e.ctrlKey && e.button === 0;
    const button = controlClick ? 2 : e.button;
    if (button === 2) lastRight = performance.now();
    send('mouse', { kind: 0, ...p, button, clicks: clickCount(p), modifiers: modifiers(e) });
  }
});
canvas.addEventListener('pointermove', (e) => {
  const p = point(e);
  if (e.pointerType !== 'touch') {
    send('mouse', { kind: 2, ...p, button: e.buttons & 1 && !controlClick ? 0 : -1, clicks: 0, modifiers: modifiers(e) });
  } else if (fingers.size > 1 && fingers.has(e.pointerId)) {
    const before = between();
    fingers.set(e.pointerId, p);
    if (fingers.size > 2) return;
    const now = between();
    send('pinch', { x: now.x, y: now.y, dx: now.x - before.x,
                    dy: now.y - before.y, factor: now.apart / before.apart });
  } else if (touch?.id === e.pointerId && !touch.held) {
    fingers.set(e.pointerId, p);
    touch.moved ||= Math.hypot(p.x - touch.startX, p.y - touch.startY) > 8 * scale;
    if (touch.moved) {
      clearTimeout(touch.timer);
      send('wheel', { x: touch.startX, y: touch.startY, dx: touch.x - p.x, dy: touch.y - p.y, modifiers: 0 });
      touch.x = p.x;
      touch.y = p.y;
    }
  }
});
canvas.addEventListener('pointerup', (e) => {
  const p = point(e);
  if (e.pointerType === 'touch') {
    if (fingers.size > 1) {
      endFinger(e);
      return;
    }
    fingers.delete(e.pointerId);
    if (touch && !touch.moved && !touch.held) {
      const count = clickCount(p);
      clipboard.activated();
      send('mouse', { kind: 2, ...p, button: -1, clicks: 0, modifiers: 0 });
      send('mouse', { kind: 0, ...p, button: 0, clicks: count, modifiers: 1 << 6 });
      send('mouse', { kind: 1, ...p, button: 0, clicks: count, modifiers: 0 });
    }
    endTouch();
  } else {
    const button = controlClick ? 2 : e.button;
    if (button === 0) clipboard.activated();
    send('mouse', { kind: 1, ...p, button, clicks: clicks.count, modifiers: modifiers(e) });
    controlClick = false;
  }
  keyboard.tapped();
  if (!menu.isOpen) focusPage();
});
// The finger that stays down after a pinch scrolls.
function endFinger(e) {
  fingers.delete(e.pointerId);
  endTouch();
  if (fingers.size !== 1) return;
  const [[id, p]] = fingers;
  touch = { id, ...p, startX: p.x, startY: p.y, moved: true };
}
canvas.addEventListener('pointercancel', endFinger);
// A trackpad's pinch: WebKit has events for it, and others say that it is a
// wheel with Ctrl.
let gesture = 1;  // Its scale so far.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  canvas.addEventListener(type, (e) => {
    e.preventDefault();
    if (type === 'gesturestart') gesture = 1;
    if (!fingers.size && e.scale > 0) {
      send('pinch', { ...point(e), dx: 0, dy: 0, factor: e.scale / gesture });
      gesture = e.scale;
    }
  });
}
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey) {
    send('pinch', { ...point(e), dx: 0, dy: 0,
                    factor: Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 100) });
    return;
  }
  const unit = e.deltaMode === 1 ? 40 : 1;
  send('wheel', { ...point(e), dx: e.deltaX * unit * scale, dy: e.deltaY * unit * scale, modifiers: modifiers(e) });
}, { passive: false });
// This browser's menu is never wanted. Where it asks for one without having
// pressed the secondary button, the page's engine is told that it was.
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (lastPointer === 'touch' || performance.now() - lastRight < 1500) return;
  const p = point(e);
  for (const kind of [0, 1]) {
    send('mouse', { kind, ...p, button: 2, clicks: 1, modifiers: modifiers(e) });
  }
});
typing.addEventListener('contextmenu', (e) => e.preventDefault());
// Else this browser would take the focus from `keys`, after a tap too.
canvas.addEventListener('mousedown', (e) => e.preventDefault());

typing.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  fields.flush();
  if (clipboard.keydown(e, modifiers(e))) return;
  if (e.metaKey) return;
  if (e.key === 'Enter' || e.key === ' ') clipboard.activated();
  const common = { key: e.key, code: e.code, keyCode: e.keyCode, modifiers: modifiers(e) };
  send('key', { kind: 0, ...common, text: '' });
  const text = e.key === 'Enter' ? '\r' : e.key.length === 1 && !e.ctrlKey ? e.key : '';
  if (text) send('key', { kind: 1, ...common, text });
  if (e.key !== 'Unidentified') e.preventDefault();
});
typing.addEventListener('keyup', (e) => {
  send('key', { kind: 2, key: e.key, code: e.code, keyCode: e.keyCode, modifiers: modifiers(e), text: '' });
});
// Software keyboards and input methods report text, not keys.
function sendText({ target }) {
  for (const character of target.value) {
    send('key', { kind: 1, key: character, code: '', keyCode: 0, modifiers: 0, text: character });
  }
  target.value = '';
}
typing.addEventListener('input', (e) => {
  if (!e.isComposing && !fields.filled(e)) sendText(e);
});
// Not every browser sends an input event after composing ends.
typing.addEventListener('compositionend', sendText);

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

const overPage = (e) => e === canvas || fields.contains(e);
// This page's own text fields take dragged text as usual.
const ownTextDrag = (e) => e.target instanceof HTMLInputElement &&
    !fields.contains(e.target) &&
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

if (!first) openHome();

const siteStorage = Object.fromEntries(Object.entries(localStorage)
    .filter(([key]) => key.startsWith(STORAGE))
    .map(([key, value]) => [key.slice(STORAGE.length), value]));

// Ask this browser not to clear what sites store here when it runs low on space.
navigator.storage?.persist?.().catch(() => {});

const relay = await settings.findRelay();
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
  relay, packed: isStatic, compositor, mediaTypes: media.playableTypes(),
  fonts: ['./dist/fonts/Arimo.ttf', './dist/fonts/Arimo-Italic.ttf',
          './dist/fonts/Tinos.ttf', './dist/fonts/Cousine.ttf',
          './dist/fonts/NotoSansSC.ttf', './dist/fonts/NotoColorEmoji.ttf'],
}, offscreen ? [offscreen] : []);
