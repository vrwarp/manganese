// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import { keepFastDuringInput } from './display-rate.js';
import { gpuMemory, openDevice } from './gpu-device.js';
import { servePage } from './gpu-remote.js';
import { createHome } from './home.js';
import { createPdf } from './pdf.js';
import { keepUpdated, useNextVersion } from './updates.js';
import { createFields } from './autofill.js';
import { createKeyboard } from './keyboard.js';
import { createSettings } from './settings.js';
import { createCrashReport, watchForBadEnd } from './crash.js';
import { appleHost, createClipboard } from './clipboard.js';
import { createMenu } from './menu.js';
import * as media from './media.js';
import { createSleep } from './sleep.js';
import { createTabStore } from './tab-store.js';
import { createTabs } from './tabs.js';
import { createPermissions } from './permissions.js';
import { createPopupNotice } from './popup-notice.js';
import { createLocation } from './location.js';
import { createNotifications } from './notifications.js';
import { createSiteSettings } from './site-settings.js';
import { createDevTools } from './devtools.js';
import { createPopups } from './popups.js';
import { addIcon } from './favicons.js';
import { createTiming } from './timing.js';
import { createMemory } from './memory.js';
import { timed } from './page-work.js';
import { ask, askFor } from './dialog.js';
import { offerInstall } from './install.js';
import { createFullscreen } from './fullscreen.js';
import { TOUCH, createTouch, isTouch, touchScreen } from './touch.js';
import { letterOf } from './keys.js';
import { createCursor } from './cursor.js';
import { createMomentum, needsMomentum } from './momentum.js';
import { createFileChooser } from './file-chooser.js';
import { createPageDrag } from './page-drag.js';

const $ = (id) => document.getElementById(id);
const canvas = $('page');  // What takes the page's input. It has no picture.
const screen_ = $('screen');
const popupScreen = $('popup-screen');
const cursor = createCursor(canvas);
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

let ready = false;
let line;  // To the compositor's own thread, if there is one: see below.
let momentum = null;  // Of a touchpad's scrolling, where it is ours to add.

const worker = new Worker('engine-worker.js', { type: 'module' });
// Through the clipboard, which keeps input behind a paste it is gathering.
const send = (type, values = {}) => {
  // What scrolls goes by way of the compositor's thread, which may do it at once.
  if (ready && line && (type === 'touch' || type === 'wheel')) {
    line.port1.postMessage({ type, scale, ...values });
  } else {
    clipboard.send({ type, ...values });
  }
};
const status = (text) => { $('status').textContent = text; };
// `keys`, and the fields for this browser's AutoFill.
const typing = $('fields');
const fields = createFields({
  container: typing, keys,
  fill: (values) => send('autofill', { values }),
});
const keyboard = createKeyboard({ keys, fields, view: $('view'), send });
const pdf = createPdf({
  element: $('pdf'),
  onOpen: (url) => {
    tabs.open();
    navigate(url);
  },
  onSave: ({ name, bytes }) =>
      save({ name, blob: new Blob([bytes], { type: 'application/pdf' }) }),
});
const home = createHome({
  element: $('home'),
  open(url) {
    keyboard.focus();
    navigate(url);
  },
});
const permissions = createPermissions((type, values) => {
  if (ready) send(type, values);
});
media.attach(worker, $('view'));
const whereabouts = createLocation(send);
const openTab = (url) => tabs.open({ url });
const notifications = createNotifications({ send, open: openTab });
const fullscreen = createFullscreen({
  view: $('view'), send,
  site: () => URL.parse(tabs.active.url ?? '')?.host || 'This page',
});
// The page's visibility follows this one's.
const sendVisibility = () => send('visibility', { visible: !document.hidden });
document.addEventListener('visibilitychange', sendVisibility);

// Of the place that `tab` is shown in.
function viewSize(tab = tabs.active) {
  const box = (tab.popup ? popupScreen : $('pane')).getBoundingClientRect();
  return { width: Math.max(1, Math.round(box.width * scale)),
           height: Math.max(1, Math.round(box.height * scale)), scale };
}

function sendSizes() {
  send('resize', { ...viewSize(tabs.front), id: tabs.front.id });
  const { open } = popups;
  if (ready && open?.live) send('placeTab', { id: open.id, ...viewSize(open) });
}

// In the tab in front.
function navigate(url) {
  // A colon before a digit is a port, not a scheme.
  if (!/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(url)) url = `https://${url}`;
  const tab = tabs.active;
  tab.home = false;
  home.hide();
  $('address').value = url;
  status('Loading…');
  tab.pending = url;  // Until it commits.
  tab.sent = ready;
  if (ready) send('navigate', { url });
  tabs.changed();
}

// The toolbar and the window's title, of the tab in front. The start page lies
// over its page, which Back returns to.
function showToolbar() {
  // A pop-up has its own bar, and the toolbar stays the page's below it.
  const tab = tabs.front;
  if (popups.open) popups.renamed(popups.open);
  const page = tab.pending ?? tab.url;
  // Not while someone types in it.
  if (document.activeElement !== $('address')) {
    $('address').value = tab.home ? '' : page ?? (tab.live && ready ? 'about:blank' : '');
  }
  $('back').disabled = tab.home ? !tab.url : !tab.back;
  $('forward').disabled = tab.home || !tab.forward;
  const site = !tab.home && /^https?:/i.test(tab.url ?? '');
  $('bookmark').disabled = !site;
  $('bookmark').setAttribute('aria-pressed', !!site && home.bookmarked(tab.url));
  document.title = tab.home ? 'manganese' : tab.title || 'manganese';
}
function openHome() {
  tabs.active.home = true;
  home.show();
  showToolbar();
  tabs.changed();
}
function closeHome() {
  tabs.active.home = false;
  home.hide();
  keyboard.focus();
  showToolbar();
  tabs.changed();
}

// The engine keeps the history: frames in a page have entries of their own.
function step(by) {
  if (!ready) return;
  tabs.active.moving = true;
  send('traverse', { by });
}

// Brings the engine, and what belongs to the page in view, to `tab`.
let lastShown = null;
function showTab(tab) {
  if (lastShown !== tab) keepTab(lastShown);
  lastShown = tab;
  popups.show(tab, tabs.all);
  menu.close();
  fullscreen.leave();
  clipboard.reset();
  keyboard.reset();
  chooser.cancel();
  endDrag();
  popupNotice.show(tab);
  devtools.switched();
  cursor.switched(tabs.active);
  momentum?.stop();
  if (tabs.front.home) home.show();
  else home.hide();
  pdf.show(tabs.front);
  if (!tab.popup) $('address').blur();
  sleep.see(tab);
  if (ready) {
    tab.live = true;
    if (tab.asleep) {  // Showing it loads its page again.
      tab.asleep = false;
      tabs.changed();
      status('Loading…');
    }
    // A pop-up and the page below it are seen at once.
    const beside = tab.popup ? tabs.front : popups.open;
    send('activateTab', { id: tab.id, popup: !!tab.popup, ...viewSize(tab),
      beside: beside?.live && { id: beside.id, ...viewSize(beside) } });
    if (tab.pending && !tab.sent && !tab.home) {
      status('Loading…');
      tab.sent = true;
      const url = tab.pending;
      // As it was the last time, if that is known.
      tabStore.get(tab.key).then((history) => {
        // The user may be elsewhere by now. It is loaded when it is shown again.
        if (tab === tabs.active) send('restoreTab', { id: tab.id, url, history });
        else tab.sent = false;
      });
    }
  }
  showToolbar();
  // A new tab takes an address; the others their keys.
  if (tab.home && !tab.url && !tab.pending) $('address').focus();
  else if (pdf.show(tab) && !tab.home) pdf.focus(tab);
  else keyboard.focus();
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

function download({ name, mime, bytes, handle }) {
  // A type the browser might open instead of saving would run as this page,
  // with the relay's address and every site's storage, so none is passed on.
  const type = /(html|xml|javascript|ecmascript)/i.test(mime)
      ? 'application/octet-stream' : mime;
  const file = { name: safeName(name, mime),
                 blob: new Blob([bytes], { type }), handle };
  // A newer version of a file that still waits takes its place.
  const older = handle ? waiting.findIndex((one) => one.handle === handle) : -1;
  if (older >= 0) {
    waiting[older] = file;
    offer();
    return;
  }
  const webKit = navigator.vendor === 'Apple Computer, Inc.';
  if (!webKit && !waiting.length && navigator.userActivation?.isActive) {
    save(file);
  } else {
    waiting.push(file);
    offer();
  }
}

const chooser = createFileChooser({
  target: canvas, panel: $('chooser'), button: $('choose'),
  chosen: (id, files) => worker.postMessage(
      { type: 'filesChosen', id, files }, files.map((file) => file.bytes)),
});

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
  canGo: (by) => (by < 0 ? tabs.active.back : tabs.active.forward),
  inspect: ({ node }) => devtools.open(node),
});
const cookieAsks = new Map();  // By id: who waits for the engine's answer.
let lastCookieAsk = 0;
const askCookies = (url, remove) => new Promise((resolve) => {
  cookieAsks.set(++lastCookieAsk, resolve);
  send('cookies', { id: lastCookieAsk, url, remove });
});
const devtools = createDevTools({
  pane: $('pane'), send, tab: () => tabs.active, navigate,
  reload: () => $('reload').onclick(),
  cookies: (url) => askCookies(url),
  deleteCookies: askCookies,
  closed: focusPage,
});
const popupNotice = createPopupNotice({
  prompts: document.querySelector('.prompts'),
  open: (tab) => send('openBlocked', { id: tab.id }),
  allow: (origin) => permissions.set(origin, 'popups', 'allow'),
  focusPage,
});
const tabs = createTabs({
  element: $('strip'), header: document.querySelector('header'), appleHost,
  another: parameters.get('window') === 'another',
  onActivate: showTab,
  onClose: (tab) => send('closeTab', { id: tab.id }),
  onRemove: () => popups.show(tabs.active, tabs.all),
});
// Each tab's history is kept after it changed, and as its page is left.
const tabStore = createTabStore();
const keepTab = (tab) => {
  if (ready && tab?.live && !tab.asleep && !tab.popup) send('saveTab', { id: tab.id });
};
setInterval(() => { if (!document.hidden) keepTab(tabs.active); }, 20000);
document.addEventListener('visibilitychange', () => keepTab(tabs.active));
const SLEEP = 'manganese:sleep';
const sleep = createSleep({
  tabs, send, isOn: () => ready && localStorage.getItem(SLEEP) !== 'off',
  after: Number(parameters.get('sleep-after')) || undefined,
  least: parameters.has('sleep-after') ? 100 * 2 ** 20 : undefined,
});
const popups = createPopups({
  view: $('view'), surface: canvas, pane: $('pane'), panel: $('popup-window'),
  screen: popupScreen, front: () => tabs.front, activate: tabs.activate,
  promote: tabs.promote, close: tabs.close,
});
let hasGpu = false;

// The tab an engine's message is about. One that names none is about the front.
const tabOf = (data) =>
    data.tab === undefined ? tabs.active : tabs.byId(data.tab);

// An iPad can take the GPU from a page, above all from one that it has put in the
// background. All that was drawn is gone with it, but nothing else is wrong: so
// this starts again with the same tabs, once it is in view. Not if that has just
// been tried. Returns whether it will.
const LOST_GPU = 'manganese:lost-gpu';
let starting = false;
function startAgain() {
  if (starting) return true;
  const last = Number(sessionStorage.getItem(LOST_GPU) ?? 0);
  if (Date.now() - last < 60000) return false;
  starting = true;
  const start = async () => {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', start);
    sessionStorage.setItem(LOST_GPU, Date.now());
    tabs.save();
    await useNextVersion();
    location.reload();
  };
  document.addEventListener('visibilitychange', start);
  start();
  return true;
}
const crashReport = createCrashReport({
  view: $('view'),
  about: () => ({ page: tabs.active.pending ?? tabs.active.url, scale,
                  size: viewSize(), version: $('version').textContent }),
  async reload() {
    tabs.save();
    await useNextVersion();
    location.reload();
  },
});

const pageDrag = createPageDrag(
    { canvas, view: $('view'), getScale: () => scale, send });
const touches = createTouch({
  canvas, getScale: () => scale, send,
  tap: () => clipboard.activated(),
  ended() {
    keyboard.tapped();
    if (!menu.isOpen) focusPage();
  },
});

const handlers = {
  media: media.handle,
  pageDragStarted(data) {
    pageDrag.started(data);
    focusPage();  // Escape ends it.
  },
  pageDragEffect: pageDrag.effect,
  ready({ gpu }) {
    ready = true;
    hasGpu = gpu;
    // Before anything is loaded, so that a page finds what it is allowed.
    permissions.sync();
    status('Ready');
    showTab(tabs.active);
    if (document.hidden) sendVisibility();
  },
  committed(data) {
    const tab = tabOf(data);
    if (!tab) return;
    const { sameDocument, failed } = data;
    const url = data.url || 'about:blank';
    const again = tab.moving || url === tab.url;
    tab.moving = false;
    tab.url = url;
    tab.pending = undefined;
    if (!sameDocument) {
      pdf.close(tab);
      pdf.show(tabs.front);
      tab.title = '';
      tab.blocked = null;
      tab.asked = 0;
      tab.quiet = false;
      if (tab === tabs.active) {
        keyboard.committed();
        fullscreen.leave();
        menu.close();
        clipboard.reset();
        popupNotice.show(tab);
      }
    }
    if (!failed) {
      home.visited(url, again);
      if (tab.title) home.titled(url, tab.title);
    }
    if (tab === tabs.active) showToolbar();
    tabs.changed();
    setTimeout(() => keepTab(tab), 2000);
  },
  // Comes after `committed`, which ends the one before.
  pdf({ tab: id, name, bytes }) {
    const tab = tabOf({ tab: id });
    if (!tab) return;
    pdf.open(tab, { name, bytes });
    if (pdf.show(tabs.front) && tab === tabs.active && !tab.home) pdf.focus(tab);
  },
  history(data) {
    const tab = tabOf(data);
    if (!tab) return;
    tab.back = data.back;
    tab.forward = data.forward;
    if (tab === tabs.active) showToolbar();
  },
  tabOpened({ tab, opener, foreground, popup, width, height }) {
    // A window needs a canvas of its own, which only WebGPU draws to.
    tabs.adopt({ id: tab, opener, foreground,
                 popup: popup && hasGpu ? { width, height } : null });
  },
  // Stopped, or answered with a file or nothing: the page stays.
  navigationDropped({ tab }) {
    const stayed = tabs.byId(tab);
    if (!stayed) return;
    stayed.pending = undefined;
    stayed.moving = false;
    if (stayed === tabs.active) {
      status('Ready');
      showToolbar();
    }
    tabs.changed();
  },
  tabClosed({ tab }) {
    const closed = tabs.byId(tab);
    if (!closed) return;
    pdf.close(closed);
    tabs.remove(closed);
  },
  // window.focus(), or a link or window.open() that named the tab.
  tabFocus({ tab }) {
    const front = tabs.byId(tab);
    if (front) tabs.activate(front);
  },
  popupBlocked({ tab, origin, count, openable, tooMany }) {
    const from = tabs.byId(tab);
    if (!from) return;
    from.blocked = { origin, count, openable, tooMany };
    if (from === tabs.active) popupNotice.show(from);
  },
  // The engine, and every tab with it, waits for the answer.
  async dialog({ kind, origin, message, initial }) {
    const tab = tabs.active;
    let answer = null;
    if (!tab.quiet) {
      fullscreen.leave();
      menu.close();
      tab.asked = (tab.asked ?? 0) + 1;
      const { ok, text, checked } = await askFor({
        title: `${URL.parse(origin)?.host || 'This page'} says`, message,
        ok: 'OK', cancel: kind === 'alert' ? '' : 'Cancel',
        text: kind === 'prompt' ? initial : undefined,
        // As in Chrome, from the second on, until the page is left.
        check: tab.asked > 1 ? 'Don’t let this page ask again' : undefined,
      });
      if (checked) tab.quiet = true;
      if (ok) answer = kind === 'prompt' ? text : '';
      focusPage();
    }
    send('dialogAnswer', { answer });
  },
  askPermission: (data) => permissions.ask(data),
  notify: notifications.show,
  closeNotification: notifications.close,
  unclaimedNotification: notifications.unclaimed,
  // clients.openWindow() of a service worker.
  openTab: ({ url }) => openTab(url),
  icon: addIcon,
  cursor({ tab, ...data }) {
    const over = tabs.byId(tab);
    if (over) cursor.set(over, data);
  },
  timing: (data) => timing.show(data),
  memory: (data) => memory.show(data),
  threadTiming: (data) => threadTiming(data),
  gpuMemory: ({ held }) => gpuHeld(held),
  devtools: ({ message }) => devtools.message(message),
  cookies({ id, cookies }) {
    cookieAsks.get(id)(cookies);
    cookieAsks.delete(id);
  },
  location: whereabouts.handle,
  siteCleared({ id, error }) {
    const { resolve, reject } = clearing.get(id);
    clearing.delete(id);
    if (error) reject(new Error(error));
    else resolve();
  },
  // A page that asks to be asked before it is left (beforeunload).
  async confirmLeave({ tab, kind }) {
    const leaving = tabs.byId(tab);
    if (!leaving) return;
    tabs.activate(leaving);
    const proceed = await ask({
      title: kind === 'reload' ? 'Reload site?' : 'Leave site?',
      message: 'Changes you made may not be saved.',
      ok: kind === 'reload' ? 'Reload' : 'Leave',
    });
    if (!proceed) {
      leaving.pending = undefined;
      leaving.moving = false;
      status('Ready');
    }
    send('leave', { id: tab, proceed });
    if (leaving === tabs.active) {
      showToolbar();
      focusPage();
    }
  },
  storage({ origin, json }) {
    try {
      localStorage.setItem(STORAGE + origin, json);
    } catch (error) {
      console.warn(`${origin} was not saved: ${error.message}`);
    }
  },
  title(data) {
    const tab = tabOf(data);
    if (!tab) return;
    tab.title = data.title;
    if (tab.url) home.titled(tab.url, tab.title);
    if (tab === tabs.active) showToolbar();
    tabs.changed();
  },
  keyboard: keyboard.change,
  chooseFiles: chooser.choose,
  saved(data) {
    const tab = tabOf(data);
    if (tab && data.history) tabStore.set(tab.key, data.history);
  },
  startAgain() {
    if (!sleep.idle()) return;
    tabs.save();
    location.reload();
  },
  slept(data) {
    const tab = tabOf(data);
    if (!tab) return;
    tab.asleep = true;
    tabs.changed();
  },
  download,
  clipboardWrite: clipboard.write,
  clipboardAsk: clipboard.ask,
  contextMenu({ menu: data }) { menu.show(data); },
  dragEffect({ id, effect }) {
    if (drag?.id === id) drag.effect = DROP_EFFECTS[effect] ?? 'none';
  },
  frame(data) {
    if (data.popupDrawn) popups.drawn();
    countFrame(data);
  },
  fullscreen({ on }) { fullscreen.set(on); },
  console({ level, text }) {
    if (text.startsWith('Memory grew')) memory.grew(text);
    crashReport.note(level, text);
    (level >= 3 ? console.error : level === 2 ? console.warn : console.log)(text);
  },
  crash(data) {
    if (/^WebGPU device lost/.test(data.text) && startAgain()) return;
    if (data.dead !== false) status('Crashed');
    crashReport.show(data);
  },
};
const onMessage = ({ data }) => timed(data.type === 'media' ? `media ${data.op}`
    : data.type, () => handlers[data.type]?.(data));
worker.onmessage = onMessage;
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
// V8's built-in functions as WebAssembly, and not in its simulator.
const TRANSLATED = 'manganese:translated';
const translated = parameters.has('translated')
    ? parameters.get('translated') !== '0'
    : localStorage.getItem(TRANSLATED) !== 'off';
const COMPOSITOR_THREAD = 'manganese:compositor-thread';
const compositorThread = parameters.has('compositor-thread')
    ? parameters.get('compositor-thread') === '1'
    : localStorage.getItem(COMPOSITOR_THREAD) === 'on';
const USER_AGENT = 'manganese:user-agent';
const userAgent = localStorage.getItem(USER_AGENT) ?? '';
const settings = createSettings({
  userAgent,
  setUserAgent(text) {
    if (text) localStorage.setItem(USER_AGENT, text);
    else localStorage.removeItem(USER_AGENT);
  },
  isStatic, token: parameters.get('token'), scale, compositor, translated,
  setScale(value) {
    scale = value;
    localStorage.setItem(SCALE, scale);
    sendSizes();
  },
  setCompositor(on) { localStorage.setItem(COMPOSITOR, on ? 'on' : 'off'); },
  setTranslated(on) { localStorage.setItem(TRANSLATED, on ? 'on' : 'off'); },
  sleepTabs: localStorage.getItem(SLEEP) !== 'off',
  setSleepTabs(on) { localStorage.setItem(SLEEP, on ? 'on' : 'off'); },
  compositorThread,
  setCompositorThread(on) {
    localStorage.setItem(COMPOSITOR_THREAD, on ? 'on' : 'off');
  },
  clearCookies() {
    tabStore.clear();
    if (ready) send('clearCookies');
    return ready;
  },
  restart() {
    tabs.save();  // They come back.
    location.reload();  // The engine keeps what it started with.
  },
});
$('settings-button').onclick = () => settings.open();
// Not with a token: an installed app starts without what is after the # here.
if (!parameters.has('token')) {
  offerInstall({
    rows: [$('install-row'), $('welcome-install')],
    buttons: [$('install'), $('welcome-install-button')],
    before() { $('settings').close(); },
  });
}
const clearing = new Map();  // By id: who waits for clearSite's end.
let lastClearing = 0;
const siteSettings = createSiteSettings({
  permissions,
  current() {
    const { origin } = URL.parse(tabs.active.url ?? '') ?? {};
    return /^https?:/.test(origin ?? '') ? origin : null;
  },
  clear(origin) {
    if (!ready) throw new Error('the engine has not started');
    const { promise, resolve, reject } = Promise.withResolvers();
    clearing.set(++lastClearing, { resolve, reject });
    send('clearSite', { id: lastClearing, origin });
    return promise;
  },
});
$('sites').onclick = () => siteSettings.open();
let gpuHeld;  // Takes what the compositor's thread says of its device.
const about = () => {
  const { width, height } = viewSize();
  return `manganese: ${$('version').textContent}. View: ${width}x${height} at ` +
        `${scale}. Compositor: ${
            !compositor ? 'off' : line ? 'on its own thread' : 'on'}. ` +
        `Faster scripts: ${translated ? 'on' : 'off'}\n` +
        `Browser: ${navigator.userAgent}`;
};
let threadTiming;
const timing = createTiming({
  askThread(on) {
    if (!line) return null;
    line.port1.postMessage({ type: 'timing', on });
    return on ? null : new Promise((resolve) => { threadTiming = resolve; });
  },
  send, focusPage, about, prompts: document.querySelector('.prompts'),
});
const memory = createMemory({
  send, about, view: viewSize, own() {
    if (device || !line) return gpuMemory(device);
    line.port1.postMessage({ type: 'gpuMemory' });
    return new Promise((resolve) => { gpuHeld = resolve; });
  },
  countTabs: () => ({ tabs: tabs.all.length,
                      asleep: tabs.all.filter((tab) => tab.asleep).length }),
});
$('memory-show').onclick = () => {
  $('settings').close();
  if (ready) memory.ask();
};
$('timing-start').onclick = () => {
  $('settings').close();
  if (ready) timing.start();
};
$('devtools-open').onclick = () => {
  $('settings').close();
  if (ready) devtools.open();
};
// As in Chrome.
addEventListener('keydown', (e) => {
  if (e.key !== 'F12' && !(letterOf(e) === 'i' &&
      (appleHost ? e.metaKey && e.altKey : e.ctrlKey && e.shiftKey))) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (devtools.isOpen) devtools.close();
  else if (ready) devtools.open();
}, { capture: true });
if (isStatic) {
  $('version-row').hidden = false;
  keepUpdated({ version: $('version'), button: $('update') });
}

$('bookmark').onclick = () => {
  const { url, title } = tabs.active;
  home.toggleBookmark(url, title || '');
  showToolbar();
};
$('home-button').onclick = () =>
    (tabs.active.home && tabs.active.url ? closeHome : openHome)();
$('back').onclick = () => (tabs.active.home ? closeHome() : step(-1));
$('forward').onclick = () => step(1);
$('reload').onclick = () => {
  const { url } = tabs.active;
  if (!url) return;
  tabs.active.moving = true;
  navigate(url);
};

// WebInputEvent::Modifiers.
const modifiers = (e) => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) |
    (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0) |
    (e.buttons & 1 ? 1 << 6 : 0);
// A Mac's Command asks for a new tab, which the engine, that believes it is on
// Linux, takes Control to mean.
const clickModifiers = (e) => appleHost && e.metaKey
    ? (modifiers(e) & ~8) | 2 : modifiers(e);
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
  lastPointer = e.pointerType;
  if (isTouch(e)) return;
  canvas.setPointerCapture(e.pointerId);
  const p = point(e);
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
    send('mouse', { kind: 0, ...p, button, clicks: clickCount(p), modifiers: clickModifiers(e) });
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (isTouch(e)) return;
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
  if (isTouch(e)) return;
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
    send('mouse', { kind: 1, ...p, button, clicks: clicks.count, modifiers: clickModifiers(e) });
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
canvas.addEventListener('pointercancel', (e) => {
  if (!isTouch(e)) endFinger(e);
});
// A trackpad's pinch: WebKit has events for it, and others say that it is a
// wheel with Ctrl.
let gesture = 1;  // Its scale so far.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  canvas.addEventListener(type, (e) => {
    e.preventDefault();
    if (type === 'gesturestart') gesture = 1;
    // Fingers on a touch screen make these too.
    if (!fingers.size && !touches.active && e.scale > 0) {
      send('pinch', { ...point(e), dx: 0, dy: 0, factor: e.scale / gesture });
      gesture = e.scale;
    }
  });
}
const scrollPage = (e, dx, dy) => send('wheel', { ...point(e), dx: dx * scale,
  dy: dy * scale, modifiers: modifiers(e) });
if (needsMomentum() || parameters.has('momentum')) momentum = createMomentum(scrollPage);
for (const type of ['pointerdown', 'keydown']) {
  addEventListener(type, () => momentum?.stop(), { capture: true, passive: true });
}
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey) {
    momentum?.stop();
    send('pinch', { ...point(e), dx: 0, dy: 0,
                    factor: Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 100) });
    return;
  }
  const unit = e.deltaMode === 1 ? 40 : 1;
  scrollPage(e, e.deltaX * unit, e.deltaY * unit);
  momentum?.wheel(e, e.deltaX * unit, e.deltaY * unit);
}, { passive: false });
// This browser's menu is never wanted. Where it asks for one without having
// pressed the secondary button, the page's engine is told that it was.
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (lastPointer === 'touch' || (lastPointer === 'pen' && TOUCH) ||
      performance.now() - lastRight < 1500) {
    return;
  }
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

// The drag was over a page that is no longer in front.
function endDrag() {
  drag = null;
  dragOver = null;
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

const resized = new ResizeObserver(sendSizes);
resized.observe($('pane'));
resized.observe(popupScreen);

tabs.start(parameters.get('url'), watchForBadEnd());
if (parameters.get('window') !== 'another') {
  tabStore.keep(new Set(tabs.all.map((tab) => tab.key)));
}

const siteStorage = Object.fromEntries(Object.entries(localStorage)
    .filter(([key]) => key.startsWith(STORAGE))
    .map(([key, value]) => [key.slice(STORAGE.length), value]));

// Ask this browser not to clear what sites store here when it runs low on space.
navigator.storage?.persist?.().catch(() => {});

const relay = await settings.findRelay();
const { width, height } = viewSize();
Object.assign(screen_, { width, height });
// Who draws: the Worker, except where its frames would be copied. See
// gpu-remote.js. #gpu=page and #gpu=worker choose for tests.
const drawsHere = (parameters.get('gpu') ??
    (navigator.vendor === 'Apple Computer, Inc.' ? 'page' : 'worker')) === 'page';
const report = (text) => handlers.console({ level: 3, text });
const device = drawsHere && await openDevice(
    report, (text) => handlers.crash({ text })).catch(
    ({ message }) => void report(`WebGPU: ${message}`));
// The compositor on a thread of its own, if there can be one, which then makes
// the calls to the GPU. It has its own line to this page.
line = compositor && compositorThread &&
    parameters.get('threads') !== '0' && crossOriginIsolated &&
    WebAssembly.Suspending && Atomics.waitAsync && new MessageChannel();
const drawer = line ? line.port1 : worker;
if (line) line.port1.onmessage = onMessage;
const served = device && servePage(
    device, [screen_, popupScreen], (...message) => drawer.postMessage(...message), report);
if (served) handlers.gpu = served.receive;
const offscreen = served ? [] : [screen_, popupScreen].map(
    (one) => one.transferControlToOffscreen());
worker.postMessage({
  type: 'start', canvas: offscreen[0], popupCanvas: offscreen[1], gpu: served?.description, siteStorage, width, height, scale,
  relay, packed: isStatic, compositor, mediaTypes: media.playableTypes(),
  // For tests: how many of the engine's calls may nest. See calls.js.
  stack: Number(parameters.get('stack')) || undefined,
  translated,
  compositorPort: line?.port2,
  // For finding good ones: GpuLimits in gpu_presenter.h, in megabytes.
  limits: parameters.get('limits')?.split(',').map(Number),
  // For trying out V8's: #v8-flags=--max-semi-space-size=4
  scriptFlags: parameters.get('v8-flags'),
  // For tests: 0 is what browsers that cannot share memory get.
  threads: parameters.get('threads') !== '0',
  touchScreen: touchScreen(), userAgent,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  fonts: ['./dist/fonts/Arimo.ttf', './dist/fonts/Arimo-Italic.ttf',
          './dist/fonts/Tinos.ttf', './dist/fonts/Cousine.ttf',
          // Only an outline until a page has use for them: tools/outline_font.py.
          // The first has what the second has besides Chinese, as arrows and stars.
          { outline: './dist/fonts/NotoSansSC.symbols.outline.ttf',
            whole: './dist/fonts/NotoSansSC.symbols.ttf' },
          { outline: './dist/fonts/NotoSansSC.outline.ttf',
            whole: './dist/fonts/NotoSansSC.ttf' },
          { outline: './dist/fonts/NotoColorEmoji.outline.ttf',
            whole: './dist/fonts/NotoColorEmoji.ttf' }],
}, line ? [...offscreen, line.port2] : offscreen);
