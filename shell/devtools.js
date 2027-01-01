// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// DevTools for the page in front: Chromium's own interface, in a frame below
// the page (tools/devtools/ builds it), and Blink's own inspector in the engine
// (devtools.cc). Their protocol (CDP) goes through here, where what a browser
// process would answer is answered.

const PAGE = './dist/devtools/index.html?manganese=1';
const HEIGHT = 'manganese:devtools-height';
const UNKNOWN = -32601;

// Nothing in particular to answer, or nothing to do about it here.
const DONE = new Set([
  'Target.setAutoAttach', 'Target.setDiscoverTargets',
  'Target.setRemoteLocations', 'Inspector.enable', 'ServiceWorker.enable',
  'Autofill.enable', 'Autofill.setAddresses', 'Page.bringToFront',
  'Storage.setStorageBucketTracking',
]);

// `tab()` is the one in front. `cookies(url)` resolves to the cookies for a
// URL, as the protocol has them, and `deleteCookies(url, filter)` once they are
// gone.
export function createDevTools({ view, send, tab, reload, navigate, cookies,
                                 deleteCookies, closed }) {
  const panel = document.createElement('section');
  panel.id = 'devtools';
  panel.setAttribute('aria-label', 'Developer tools');
  panel.hidden = true;
  const bar = document.createElement('div');
  bar.className = 'devtools-bar';
  const title = document.createElement('span');
  title.textContent = 'Developer tools';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Close developer tools');
  bar.append(title, close);
  panel.append(bar);
  view.after(panel);

  let frame = null;
  let inspected = null;  // The tab.
  let point = null;      // To be inspected once the interface is ready.
  const frames = new Map();  // Frames' ids to their security origins.

  const post = (message) => frame?.contentWindow?.postMessage(
      { devtools: 'message', message }, location.origin);
  const answer = (id, result) => post(JSON.stringify({ id, result }));
  const refuse = (id, method) => post(JSON.stringify(
      { id, error: { code: UNKNOWN, message: `'${method}' wasn't found` } }));
  const pass = (message) => send('devtoolsSend', { message });

  const local = {
    'Page.reload': () => { reload(); return {}; },
    'Page.navigate': ({ url }) => {
      if (/^https?:/i.test(url)) navigate(url);
      return { frameId: '' };
    },
    'Page.getNavigationHistory': () => ({
      currentIndex: 0,
      entries: [{ id: 0, url: inspected.url ?? '', userTypedURL: '',
                  title: inspected.title ?? '', transitionType: 'typed' }],
    }),
    'Network.getCookies': async ({ urls = [inspected.url] }) => {
      const all = await Promise.all(urls.map(cookies));
      // One for each, however many of the URLs it goes to.
      const seen = new Map(all.flat().map((one) =>
          [`${one.name}\n${one.domain}\n${one.path}`, one]));
      return { cookies: [...seen.values()] };
    },
    'Network.deleteCookies': async ({ name, url, domain, path }) => {
      await deleteCookies(url ?? inspected.url, { name, domain, path });
      return {};
    },
    'Storage.getStorageKey': ({ frameId }) => ({
      storageKey: `${frames.get(frameId) ?? URL.parse(inspected.url)?.origin}/`,
    }),
  };

  async function request(message) {
    const { id, method, params = {} } = JSON.parse(message);
    if (method in local) {
      try {
        answer(id, await local[method](params));
      } catch (error) {
        post(JSON.stringify({ id, error: { code: -32000, message: error.message } }));
      }
    } else if (DONE.has(method)) {
      answer(id, {});
    } else if (/^(Browser|Target|Storage|Autofill|ServiceWorker)\./.test(method)) {
      refuse(id, method);
    } else if (method === 'Debugger.setSkipAllPauses') {
      answer(id, {});  // Always so: nothing can wait for it to go on.
    } else {
      pass(message);
      if (method === 'Debugger.enable') {
        pass('{"id":-1,"method":"Debugger.setSkipAllPauses","params":{"skip":true}}');
      } else if (method === 'Overlay.enable' && point) {
        send('devtoolsInspect', point);
        point = null;
      }
    }
  }

  function note(tree) {
    frames.set(tree.frame.id, tree.frame.securityOrigin);
    for (const child of tree.childFrames ?? []) note(child);
  }

  addEventListener('message', ({ source, origin, data }) => {
    if (!frame || source !== frame.contentWindow || origin !== location.origin) {
      return;
    }
    if (data?.devtools === 'send') request(data.message);
  });

  function hide() {
    if (panel.hidden) return;
    panel.hidden = true;
    frame.remove();
    frame = null;
    inspected = null;
    send('devtoolsDetach');
    closed();
  }
  close.onclick = hide;

  function attach() {
    inspected = tab();
    frames.clear();
    send('devtoolsAttach', { tab: inspected.id });
    frame?.remove();
    frame = document.createElement('iframe');
    frame.title = 'Developer tools';
    frame.allow = 'clipboard-write';
    frame.src = PAGE;
    panel.append(frame);
  }

  const setHeight = (height) => {
    panel.style.height = `${Math.round(
        Math.min(Math.max(height, 120), innerHeight - 160))}px`;
  };
  bar.addEventListener('pointerdown', (event) => {
    if (event.target === close) return;
    event.preventDefault();
    bar.setPointerCapture(event.pointerId);
    const from = event.clientY + panel.offsetHeight;
    const move = ({ clientY }) => setHeight(from - clientY);
    bar.addEventListener('pointermove', move);
    bar.addEventListener('lostpointercapture', () => {
      bar.removeEventListener('pointermove', move);
      localStorage.setItem(HEIGHT, panel.offsetHeight);
    }, { once: true });
  });

  return {
    get isOpen() { return !panel.hidden; },
    // `at` is a point of the page, whose element is then shown.
    open(at) {
      if (!panel.hidden) {
        if (at) send('devtoolsInspect', at);
        return;
      }
      point = at ?? null;
      panel.hidden = false;
      setHeight(Number(localStorage.getItem(HEIGHT)) || innerHeight * 0.45);
      attach();
    },
    close: hide,
    // Another tab is in front.
    switched() {
      if (!panel.hidden && tab() !== inspected) attach();
    },
    // From the engine's inspector.
    message(message) {
      if (!frame) return;
      // The answer to what was asked from here, above.
      if (message.startsWith('{"id":-1,')) return;
      if (message.includes('"frameTree"')) {
        const { result } = JSON.parse(message);
        if (result?.frameTree) note(result.frameTree);
      } else if (message.startsWith('{"method":"Page.frameNavigated"')) {
        note(JSON.parse(message).params);
      }
      post(message);
    },
  };
}
