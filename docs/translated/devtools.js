// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// DevTools for the page in front: Chromium's own interface, in a frame below the
// page, to its left or over it (tools/devtools/ builds it), and Blink's own inspector in the engine
// (devtools.cc). Their protocol (CDP) goes through here, where what a browser
// process would answer is answered.

import { createFloating, dragBy } from './floating.js';

const PAGE = './dist/devtools/index.html?manganese=1';
const LAYOUT = 'manganese:devtools';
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
export function createDevTools({ pane, send, tab, reload, navigate, cookies,
                                 deleteCookies, closed }) {
  const panel = document.createElement('section');
  panel.id = 'devtools';
  panel.setAttribute('aria-label', 'Developer tools');
  panel.hidden = true;
  const bar = document.createElement('div');
  bar.className = 'devtools-bar';
  const title = document.createElement('span');
  title.textContent = 'Developer tools';
  const button = (label, drawing) => {
    const made = document.createElement('button');
    made.type = 'button';
    made.title = label;
    made.setAttribute('aria-label', label);
    made.innerHTML = `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${drawing}</svg>`;
    return made;
  };
  const outline = '<rect x="2.5" y="3.5" width="15" height="13" rx="2"/>';
  const docks = {
    bottom: button('Dock to bottom', `${outline}<path d="M2.5 11.5h15v3a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z" fill="currentColor"/>`),
    left: button('Dock to left', `${outline}<path d="M8.5 3.5v13h-4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z" fill="currentColor"/>`),
    float: button('Float over the page', `${outline}<rect x="8" y="8" width="7" height="6" rx="1" fill="currentColor"/>`),
  };
  const collapse = button('Collapse to a bubble', '<path d="M5 10h10"/>');
  const close = button('Close developer tools', '<path d="m5 5 10 10M15 5 5 15"/>');
  bar.append(title, ...Object.values(docks), collapse, close);
  panel.append(bar);
  pane.after(panel);

  // {dock, height, width, place}: how it was left.
  let layout = { dock: 'bottom' };
  try {
    layout = { ...layout, ...JSON.parse(localStorage.getItem(LAYOUT)) };
  } catch {}
  const keep = () => {
    layout.place = floating.place();
    localStorage.setItem(LAYOUT, JSON.stringify(layout));
  };
  const icon = button('', '<path d="m7 6-4 4 4 4M13 6l4 4-4 4"/>').firstChild;
  const floating = createFloating({
    panel, bar, bubble: { icon, label: () => 'developer tools' },
    place: layout.place,
    size: { width: 620, height: 420 }, changed: () => keep(),
  });

  let frame = null;
  let inspected = null;  // The tab.
  let element = 0;       // To be shown once the interface is ready.
  const frames = new Map();  // Frames' ids to their security origins.

  const post = (message) => frame?.contentWindow?.postMessage(
      { devtools: 'message', message }, location.origin);
  const answer = (id, result) => post(JSON.stringify({ id, result }));
  const refuse = (id, method) => post(JSON.stringify(
      { id, error: { code: UNKNOWN, message: `'${method}' wasn't found` } }));
  const pass = (message) => send('devtoolsSend', { message });
  // As the inspector says it when something was picked in the page.
  const show = (backendNodeId) => post(JSON.stringify(
      { method: 'Overlay.inspectNodeRequested', params: { backendNodeId } }));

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
      } else if (method === 'Overlay.enable' && element) {
        show(element);
        element = 0;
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
    floating.set(false);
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

  const arrange = () => {
    const { dock } = layout;
    const room = pane.parentElement;
    panel.dataset.dock = dock;
    room.classList.toggle('beside', dock === 'left');
    for (const [name, one] of Object.entries(docks)) {
      one.setAttribute('aria-pressed', name === dock);
    }
    collapse.hidden = dock !== 'float';
    floating.set(dock === 'float');
    if (dock === 'bottom') {
      panel.style.height = `${Math.round(Math.min(Math.max(
          layout.height ?? innerHeight * 0.45, 120), room.offsetHeight - 100))}px`;
    } else if (dock === 'left') {
      panel.style.width = `${Math.round(Math.min(Math.max(
          layout.width ?? innerWidth * 0.45, 240), innerWidth - 200))}px`;
    }
  };
  for (const [name, one] of Object.entries(docks)) {
    one.onclick = () => {
      layout.dock = name;
      arrange();
      keep();
    };
  }
  collapse.onclick = () => floating.collapse(true);
  // Docked, its edge towards the page sets how much room it has.
  const edge = document.createElement('div');
  edge.className = 'devtools-edge';
  panel.append(edge);
  const sizing = () => {
    if (layout.dock === 'float') return null;
    const { offsetWidth: width, offsetHeight: height } = panel;
    return {
      move(dx, dy) {
        if (layout.dock === 'bottom') layout.height = height - dy;
        else layout.width = width + dx;
        arrange();
      },
      end: keep,
    };
  };
  dragBy(edge, sizing);
  dragBy(bar, () => (layout.dock === 'bottom' ? sizing() : null));
  addEventListener('resize', () => {
    if (!panel.hidden && layout.dock !== 'float') arrange();
  });

  return {
    get isOpen() { return !panel.hidden; },
    // `node` is the inspector's id of an element that is then shown.
    open(node = 0) {
      if (!panel.hidden) {
        floating.collapse(false);
        if (tab() !== inspected) {
          element = node;
          attach();
          return;
        }
        // Before the interface asked for the overlay, it is not yet listening.
        if (node && !element) show(node);
        return;
      }
      element = node;
      panel.hidden = false;
      arrange();
      attach();
    },
    close: hide,
    // Another tab is in front. A pop-up's page is inspected only if asked for.
    switched() {
      if (!panel.hidden && tab() !== inspected && !tab().popup) attach();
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
