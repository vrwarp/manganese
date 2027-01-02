#!/usr/bin/env node
// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Uses manganese as a person would, in headless Chromium, on pages of its own,
// and says of each feature whether it works:
//
//   node tools/check_features.mjs [options] [name ...]
//
//   --page-gpu      draw from the page, as in Safari
//   --compositor    draw through Chromium's compositor
//   --no-translated  with V8's built-in functions in its simulator
//   --compositor-thread  the same, on a thread of its own
//   --no-threads    without shared memory, as where browsers give none
//   --shots DIR     screenshots of the end of each check
//
// Needs dist/ and Playwright. Exits with 1 if something failed.

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { brotliCompressSync } from 'node:zlib';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'page-gpu': { type: 'boolean', default: false },
    compositor: { type: 'boolean', default: false },
    'no-translated': { type: 'boolean', default: false },
    'no-threads': { type: 'boolean', default: false },
    'compositor-thread': { type: 'boolean', default: false },
    shots: { type: 'string' },
  },
});
let playwright;
try {
  playwright = createRequire(import.meta.url)('playwright');
} catch {
  playwright = createRequire('/')('playwright');
}
const { chromium } = playwright;

const listen = (server) => new Promise((resolve) =>
    server.listen(0, () => resolve(server.address().port)));
const freePort = async () => {
  const server = createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
};

// One run of the app. `pages` maps paths to HTML, to [type, body] or to a function
// that takes the request and the reply; the page
// at / is opened. Pages say things with console.log('T ...').
class App {
  static async open(name, pages, { hash = '', flags = [], context = {}, init,
                                   channel } = {}) {
    const app = new App();
    app.name = name;
    app.said = [];
    app.problems = [];
    app.requests = [];
    app.site = createServer((request, reply) => {
      app.requests.push([request.url, request.headers]);
      if (request.url === '/headers') return reply.end(JSON.stringify(request.headers));
      const page = pages[request.url.split('?')[0]];
      if (!page) return reply.writeHead(404).end();
      if (typeof page === 'function') return page(request, reply);
      const [type, body] = Array.isArray(page) ? page : ['text/html', page];
      reply.writeHead(200, { 'content-type': type }).end(body);
    });
    app.sitePort = await listen(app.site);
    const port = await freePort();
    // It must reach these pages directly, and not by way of a proxy.
    const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port),
                  ALLOW_PRIVATE: '1' };
    delete env.NODE_USE_ENV_PROXY;
    app.relay = spawn('node', [path.join(ROOT, 'relay/relay.mjs')],
                      { env, stdio: 'ignore' });
    await new Promise((resolve) => setTimeout(resolve, 700));
    app.browser = await chromium.launch({ channel, args: [
      '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader',
      '--enable-features=Vulkan', '--use-vulkan=swiftshader',
      '--use-angle=swiftshader', ...flags] });
    const page = app.page = await (await app.browser.newContext(
        { viewport: { width: 1024, height: 768 }, ...context })).newPage();
    if (init) await page.addInitScript(init);
    page.on('pageerror', (error) => app.problems.push(error.message));
    page.on('console', (message) => {
      const text = message.text();
      if (text.startsWith('T ')) app.said.push(text.slice(2).replace(/ \(http.*/, ''));
      // The last is Skia's, of a frame that it did not draw.
      else if (/FATAL|RangeError|RuntimeError|is not a function|graphite.*(Cannot sample|ERROR)/.test(text)) {
        app.problems.push(text.slice(0, 300));
      }
    });
    const scale = context.deviceScaleFactor ?? 1;
    await page.goto(`http://127.0.0.1:${port}/#scale=${scale}${hash}` +
        (options['page-gpu'] ? '&gpu=page' : '') +
        (options.compositor ? '&compositor=1' : '') +
        (options['no-translated'] ? '&translated=0' : '') +
        (options['compositor-thread'] ? '&compositor=1&compositor-thread=1' : '') +
        (options['no-threads'] ? '&threads=0' : '') +
        `&url=${encodeURIComponent(app.url('/'))}`);
    await app.hears('ready', 40000);
    await app.rest(800);  // To be drawn and take input.
    return app;
  }

  url(where) { return `http://127.0.0.1:${this.sitePort}${where}`; }
  rest(ms) { return this.page.waitForTimeout(ms); }
  async until(what, test, ms = 15000) {
    for (const end = Date.now() + ms; Date.now() < end; await this.rest(100)) {
      if (await test()) return;
    }
    throw new Error(`no ${what}; the pages said: ${JSON.stringify(this.said)}`);
  }
  // Waits for a page to say `text`, and forgets it.
  // The headers of each request for it.
  asked(url) {
    return this.requests.filter(([one]) => one === url).map(([, headers]) => headers);
  }
  async hears(text, ms) {
    let found = -1;
    await this.until(`"${text}"`, () => {
      found = this.said.findIndex((one) => one.startsWith(text));
      return found >= 0;
    }, ms);
    return this.said.splice(found, 1)[0];
  }
  // At a point of the page in front.
  async click(x, y, how) {
    const box = await this.page.locator('#page').boundingBox();
    await this.page.mouse.click(box.x + x, box.y + y, { delay: 40, ...how });
  }
  button(label) { return this.page.locator(`[aria-label="${label}"]:visible`); }
  async close() {
    if (options.shots) {
      mkdirSync(options.shots, { recursive: true });
      await this.page.screenshot(
          { path: path.join(options.shots, `${this.name}.png`) }).catch(() => {});
    }
    await this.browser.close();
    this.relay.kill();
    this.site.close();
    this.site.closeAllConnections();
  }
}

function equal(actual, wanted, what) {
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    throw new Error(`${what}: ${JSON.stringify(actual)}, not ${JSON.stringify(wanted)}`);
  }
}
const READY = `<script>addEventListener('load',()=>console.log('T ready'))</script>`;
const BUTTON = 'style="display:block;width:300px;height:60px"';

const checks = {
  // Deep recursion in layout, style, paint and script, with less stack than
  // Safari gives: shell/calls.js.
  async stack(name) {
    const app = await App.open(name, { '/': `<body>${READY}<script>
      addEventListener('load', () => {
        for (const css of ['padding:1px', 'display:flex', 'display:grid',
                           'float:left', 'overflow:auto;position:relative']) {
          let root, at;
          for (let i = 0; i < 60; ++i) {
            const box = document.createElement('div');
            box.style.cssText = css;
            if (at) at.append(box); else root = box;
            at = box;
          }
          at.append('deepest');
          document.body.append(root);
          root.offsetHeight;
          root.style.width = '300px';
          if (root.cloneNode(true).textContent !== 'deepest') throw 0;
        }
        console.log('T ' + eval('('.repeat(80) + '1' + '+1)'.repeat(80)));
        let runaway;
        try { (function f() { f() + 1; })(); } catch (e) { runaway = e.name; }
        console.log('T ' + runaway);
      });</script>` }, { hash: '&stack=40',
      flags: ['--js-flags=--wasm-stack-switching-stack-size=64'] });
    await app.hears('81');
    await app.hears('RangeError');
    return app;
  },

  // alert(), confirm(), prompt(), and being asked for the location.
  async dialogs(name) {
    const app = await App.open(name, { '/': `<body style="margin:0">
      <button id=b ${BUTTON}>ask</button>${READY}<script>
      b.onclick = () => {
        alert('one');
        console.log('T confirm ' + confirm('two') + ' ' + confirm('three'));
        console.log('T prompt ' + prompt('four', 'x'));
        navigator.geolocation.getCurrentPosition(
            ({ coords }) => console.log('T at ' + coords.latitude),
            ({ code }) => console.log('T refused ' + code));
      };</script>` }, { context: { permissions: ['geolocation'],
        geolocation: { latitude: 37.5, longitude: -122 } } });
    await app.click(100, 30);
    const answer = async (label, text) => {
      const dialog = app.page.locator('dialog.ask');
      await dialog.waitFor();
      if (text) await dialog.locator('input[type=text]').fill(text);
      await dialog.getByRole('button', { name: label, exact: true }).click();
      await app.rest(300);
    };
    await answer('OK');
    await answer('OK');
    await answer('Cancel');
    await app.hears('confirm true false');
    await answer('OK', 'Zoë 你好');
    await app.hears('prompt Zoë 你好');
    await answer('Allow');
    await app.hears('at 37.5');
    return app;
  },

  // The context menu's Inspect selects what was under the pointer, also on a
  // fine screen, in a page that was scrolled, and in a frame.
  async inspect(name) {
    const lines = Array.from({ length: 80 },
        (_, i) => `<p style="margin:0;height:20px"><a id=l${i} href=/>link ${i}</a></p>`);
    const app = await App.open(name, {
      '/': `<body style="margin:0"><div style="height:50vh"></div>${lines.join('')}
        <iframe src=/frame style="display:block;border:0;width:300px;height:60px">
        </iframe>${READY}`,
      '/frame': '<body style="margin:0"><a id=inner href=/ ' +
          'style="display:block;height:60px">in a frame</a>',
    }, { context: { deviceScaleFactor: 2 } });
    const inspects = async (x, y, id) => {
      await app.click(x, y, { button: 'right' });
      await app.page.locator('.menu >> text=Inspect').click();
      const chosen = app.page.frameLocator('#devtools iframe')
          .locator('.elements-tree-outline li.selected').first();
      await app.until(`${id} selected`, async () => (await chosen
          .innerText({ timeout: 300 }).catch(() => '')).includes(`"${id}"`), 20000);
    };
    const { height } = await app.page.locator('#page').boundingBox();
    await app.page.mouse.move(300, 400);
    // Twice as far: with a pixel ratio of 2, Playwright's events say half.
    await app.page.mouse.wheel(0, 2 * Math.floor(height / 2));
    await app.rest(800);
    await inspects(20, 5 * 20 + 10, 'l5');
    // The element pointed at in the tree is marked in the page.
    const marked = { x: 200, y: 47 + 5 * 20, width: 300, height: 160 };
    const before = await app.page.screenshot({ clip: marked });
    await app.page.frameLocator('#devtools iframe')
        .locator('.elements-tree-outline li', { hasText: '<body' }).first().hover();
    await app.until('highlight', async () =>
        !before.equals(await app.page.screenshot({ clip: marked })));
    await app.button('Close developer tools').click();
    // The page is longer now. Scrolling does not wait for it to be laid out, and so
    // may end where it used to: as a person would, this goes on until nothing moves.
    await app.page.mouse.move(300, 400);
    for (let last, now; !last || !now.equals(last);) {
      last = now;
      await app.page.mouse.wheel(0, 9000);
      await app.rest(800);
      now = await app.page.locator('#page').screenshot();
    }
    await inspects(20, height - 30, 'inner');
    for (const dock of ['Dock to left', 'Float over the page']) {
      await app.button(dock).click();
      await app.rest(300);
    }
    await app.button('Collapse to a bubble').click();
    await app.page.locator('.bubble:visible').click();
    await app.button('Close developer tools').click();
    equal(await app.page.locator('.bubble:visible').count(), 0, 'bubbles left');
    return app;
  },

  // A sign-in window: pinned, used next to the page, and closed by itself.
  async popups(name) {
    const app = await App.open(name, {
      '/': `<body style="margin:0"><button id=b ${BUTTON}>open</button>
        <button id=c ${BUTTON}>count</button>${READY}<script>
        b.onclick = () => window.open('/signin', 'w', 'width=420,height=400');
        c.onclick = () => console.log('T counted');
        onmessage = ({ data }) => console.log('T got ' + data);</script>`,
      '/signin': `<title>Sign in</title><body style="margin:0"><input id=i ${BUTTON}>
        <button id=b ${BUTTON}>done</button>${READY}<script>
        b.onclick = () => { opener.postMessage(i.value, '*'); close(); };</script>`,
    });
    const { page } = app;
    await app.click(100, 30);
    await app.hears('ready');
    await app.rest(600);
    const box = await page.locator('#popup-screen').boundingBox();
    equal([Math.round(box.width), Math.round(box.height)], [420, 400], 'size');
    await page.mouse.click(20, 700);  // Beside it.
    await page.locator('.bubble:visible').click();
    await app.rest(500);
    await app.button('Keep open').click();
    await app.click(50, 30);
    await page.keyboard.type('an');
    await page.mouse.click(100, 47 + 90);  // In the page below, at once.
    await app.hears('counted');
    await page.mouse.click(box.x + 50, box.y + 30);
    await page.keyboard.type('na');
    await app.rest(300);
    await page.mouse.click(box.x + 50, box.y + 90);
    await app.hears('got anna');
    await app.until('end of the window',
                    async () => !await page.locator('#popup-window').isVisible());
    return app;
  },

  // Several tabs, and the icon of the site.
  async tabs(name) {
    const app = await App.open(name, {
      '/': `<title>First</title><link rel=icon href=/icon.svg><body style="margin:0">
        <a href=/second target=_blank ${BUTTON}>second</a>${READY}`,
      '/second': `<title>Second</title>${READY}`,
      '/icon.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" ' +
          'viewBox="0 0 9 9"><circle cx="4" cy="4" r="4"/></svg>'],
    });
    const { page } = app;
    const titles = () => page.locator('.tab:visible .select').allInnerTexts();
    await app.click(50, 30);
    await app.hears('ready');
    await app.until('title', async () => (await titles()).includes('Second'));
    equal(await titles(), ['First', 'Second'], 'tabs');
    await app.until('icons', async () =>
        await page.locator('.tab:visible img.icon').count() === 2);
    await page.locator('#strip .new-tab').click();
    equal(await page.evaluate(() => document.activeElement.id), 'address', 'focus');
    await page.locator('.tab.active .close').click();
    // The engine closes it, so until then it is still the one in front.
    await app.until('two tabs', async () => (await titles()).length === 2);
    await page.locator('.tab.active .close').click();
    await app.until('first tab', async () => !await page.locator('#strip').isVisible());
    equal(await page.inputValue('#address'), app.url('/'), 'address');
    return app;
  },

  // A tab that was not looked at for long gives its page up, and is where it was
  // once it is shown. One that the user typed into keeps it.
  async sleep(name) {
    const body = `<body style="margin:0;height:5000px"><input id=i ${BUTTON}>${READY}
        <script>onpageshow = () => setTimeout(() => console.log(
            'T at ' + Math.round(scrollY) + ' of ' + history.length), 400);
        onkeydown = ({ key }) => { if (key === 's') scrollTo(0, 900); };</script>`;
    const app = await App.open(name, { '/': '<title>start</title>' + READY,
      '/old': `<title>old</title>${body}`, '/typed': `<title>typed</title>${body}`,
      '/a': READY, '/b': READY, '/c': READY, '/d': READY,
    }, { hash: '&sleep-after=3' });
    const { page } = app;
    const go = async (path) => {
      await page.fill('#address', app.url(path));
      await page.press('#address', 'Enter');
      await app.hears('ready');
      await app.rest(600);
    };
    const another = () => page.locator('.new-tab:visible').first().click();
    await go('/old');
    await app.click(500, 300);
    await page.keyboard.press('s');
    await app.rest(800);
    await another();
    await go('/typed');
    await app.click(50, 30);
    await page.keyboard.type('mine');
    for (const path of ['/a', '/b', '/c', '/d']) {
      await another();
      await go(path);
    }
    await app.until('a tab asleep', async () =>
        await page.locator('.tab.asleep').count() > 0);
    await app.rest(3500);  // For another look.
    const names = (which) =>
        page.locator(`.tab.${which} .select span:last-child`).allInnerTexts();
    equal(await names('asleep'), ['old'], 'asleep');
    app.said.length = 0;
    await page.locator('.tab.asleep .select').click();
    equal(await app.hears('at '), 'at 900 of 2', 'where it was');
    equal(await names('active'), ['old'], 'title');
    equal(await page.inputValue('#address'), app.url('/old'), 'address');
    return app;
  },

  // After the app itself had to start again, a tab is where it was, with what was
  // typed and the pages before it.
  async restart(name) {
    const page = (title) => `<title>${title}</title><body style="margin:0;height:5000px">
        <input id=i ${BUTTON}>${READY}<script>
        onpageshow = () => setTimeout(() => console.log('T at ' + Math.round(scrollY) +
            ' of ' + history.length + ' has ' + i.value), 500);
        onkeydown = ({ key, target }) => {
          if (key === 's' && target !== i) scrollTo(0, 900);
        };</script>`;
    const app = await App.open(name, { '/': '<title>start</title>' + READY,
      '/one': page('one'), '/two': page('two'), '/three': page('three') });
    const tab = app.page;
    const go = async (path) => {
      await tab.fill('#address', app.url(path));
      await tab.press('#address', 'Enter');
      await app.hears('at ');
    };
    await go('/one');
    await go('/two');
    await app.click(50, 30);
    await tab.keyboard.type('mine');
    await app.click(500, 300);
    await tab.keyboard.press('s');
    await app.rest(600);
    await tab.locator('.new-tab:visible').first().click();
    await go('/three');
    await app.rest(2600);  // Kept two seconds after it came.
    await tab.evaluate(() => { location.hash = ''; location.reload(); });
    await app.hears('at ', 40000);
    await tab.locator('.tab .select').first().click();
    equal(await app.hears('at '), 'at 900 of 3 has mine', 'where it was');
    await tab.click('#back');
    equal(await app.hears('at '), 'at 0 of 3 has ', 'the page before');
    return app;
  },

  // When most of the engine is empty and the start page is in front, the app starts
  // again, as memory is not given back otherwise. The tabs stay.
  async afresh(name) {
    const app = await App.open(name, { '/': `<title>large</title>
        <body style="height:5000px">${READY}<script>
        onkeydown = () => {
          scrollTo(0, 700);
          window.held = Array.from({ length: 50 }, () => new Uint8Array(8e6).fill(1));
          setTimeout(() => { held = null; console.log('T let go'); }, 300);
        };
        onpageshow = () => setTimeout(() => console.log('T at ' + scrollY), 500);
        </script>` }, { hash: '&sleep-after=3' });
    const { page } = app;
    await app.hears('at ');
    await app.click(300, 300);
    await page.keyboard.press('a');
    await app.hears('let go');
    await app.rest(500);
    const again = page.waitForEvent('load', { timeout: 30000 });
    await page.locator('.new-tab:visible').first().click();
    await again;
    await app.until('both tabs', async () => await page.locator('.tab').count() === 2);
    await page.locator('.tab .select').first().click();
    equal(await app.hears('at ', 40000), 'at 700', 'where it was');
    return app;
  },

  // Going back finds the page's form as it was left, after a collection.
  async back(name) {
    const app = await App.open(name, {
      '/': `<body style="margin:0"><input id=i ${BUTTON}>${READY}<script>
        onpageshow = () => setTimeout(() => console.log('T has ' + i.value), 300);
        </script>`,
      '/next': READY,
    });
    const { page } = app;
    await app.hears('has ');
    await app.click(50, 30);
    await page.keyboard.type('kept');
    await app.rest(300);
    await page.fill('#address', app.url('/next'));
    await page.press('#address', 'Enter');
    await app.hears('ready');
    await app.rest(4000);  // Idle, so the engine collects.
    await page.click('#back');
    await app.hears('has kept');
    return app;
  },

  // The compositor's own thread goes on while a page's JavaScript runs.
  async busy(name) {
    const app = await App.open(name, {
      '/': `<style>@keyframes a { to { transform: translateX(600px) } }
          div { width: 200px; height: 200px; background: rgb(220,0,0);
          will-change: transform; animation: a 1.5s linear infinite alternate }
          </style><div></div><script>onclick = () => {
            console.log('T blocking');
            const end = performance.now() + 4000;
            while (performance.now() < end);
            console.log('T done');
          };</script>${READY}`,
    }, { hash: '&compositor=1&compositor-thread=1' });
    const { page } = app;
    await app.rest(1500);
    await app.click(500, 500);
    await app.hears('blocking');
    await app.rest(300);
    const box = await page.locator('#page').boundingBox();
    const shots = new Set();
    for (let i = 0; i < 6; ++i) {
      const shot = await page.screenshot({ clip: {
        x: box.x, y: box.y, width: 800, height: 200 } });
      shots.add(shot.toString('base64'));
      await app.rest(150);
    }
    if (app.said.includes('done')) throw new Error('the page was done too soon');
    // Without shared memory there is no such thread, and it stands still.
    if (!options['no-threads'] && shots.size < 4) {
      throw new Error(`${shots.size} different frames while the page was busy`);
    }
    await app.hears('done', 20000);
    return app;
  },

  // Several blurred backdrops, as the controls over a video have, interrupt the
  // drawing of the screen once, and show only what is below them. What moves by
  // parts of a pixel does not interrupt it.
  async glass(name) {
    const app = await App.open(name, {
      '/': `<style>@keyframes a { to { transform: translateX(9px) } }
          body { margin: 0; background: rgb(0,120,0) } div { position: absolute }
          #move { left: 900px; top: 500px; width: 50px; height: 50px;
          background: blue; animation: a .5s linear infinite alternate }
          .glass { top: 200px; width: 120px; height: 60px;
          backdrop-filter: blur(12px); background: rgba(255,255,255,.1) }
          #red { left: 0; top: 160px; width: 900px; height: 30px;
          background: red }</style><div id=red></div><div id=move></div>
          ${[20, 180, 340, 500, 660].map((left) =>
              `<div class=glass style="left:${left}px"></div>`).join('')}${READY}`,
    }, { hash: '&compositor=1&gpu=page' });
    const { page } = app;
    await app.rest(1500);
    await page.evaluate(() => {
      window.big = window.frames_ = 0;
      const sizes = new WeakMap();
      const { createView } = GPUTexture.prototype;
      GPUTexture.prototype.createView = function(...args) {
        const view = createView.apply(this, args);
        sizes.set(view, this.width * this.height);
        return view;
      };
      const { beginRenderPass } = GPUCommandEncoder.prototype;
      GPUCommandEncoder.prototype.beginRenderPass = function(descriptor) {
        if (sizes.get(descriptor.colorAttachments[0].view) > 600000) ++big;
        return beginRenderPass.call(this, descriptor);
      };
      const { getCurrentTexture } = GPUCanvasContext.prototype;
      GPUCanvasContext.prototype.getCurrentTexture = function() {
        ++frames_;
        return getCurrentTexture.call(this);
      };
    });
    await app.rest(2000);
    const passes = await page.evaluate(() => big / frames_);
    if (!(passes > 0 && passes < 2.5)) {  // Two, and one if nothing is blurred.
      throw new Error(`${passes} drawings of the screen for a frame`);
    }
    const box = await page.locator('#page').boundingBox();
    const shot = await page.screenshot({ clip: {
      x: box.x + 400, y: box.y + 203, width: 4, height: 4 } });
    const [r, g] = await page.evaluate(async (url) => {
      const image = await createImageBitmap(await (await fetch(url)).blob());
      const context = new OffscreenCanvas(4, 4).getContext('2d');
      context.drawImage(image, 0, 0);
      return [...context.getImageData(1, 1, 1, 1).data];
    }, `data:image/png;base64,${shot.toString('base64')}`);
    if (r > 50 || g < 100) throw new Error(`a backdrop is ${r},${g}`);
    return app;
  },

  // The memory report says what there is, and sees a picture come and go.
  async memory(name) {
    const app = await App.open(name, {
      '/': `<body>Hello<script>
        const canvas = new OffscreenCanvas(3000, 2000);
        const context = canvas.getContext('2d');
        for (let i = 0; i < 300; ++i) {
          context.fillStyle = 'hsl(' + i * 7 + ' 90% 50%)';
          context.fillRect(i * 10, i * 6 % 2000, 500, 300);
        }
        onkeydown = async ({ key }) => {
          if (key === 'c') return document.body.replaceChildren();
          if (key === 'g') {
            window.held = new Uint8Array(300 << 20);
            return console.log('T held');
          }
          const image = new Image();
          image.src = URL.createObjectURL(await canvas.convertToBlob());
          await image.decode();
          document.body.replaceChildren(image);
          requestAnimationFrame(() => setTimeout(() => console.log('T shown'), 500));
        };</script>${READY}`,
    });
    const { page } = app;
    const report = async () => {
      await page.locator('#settings-button').click();
      await page.locator('#tab-developer').click();
      await page.locator('#memory-show').click();
      const area = page.locator('textarea[aria-label="Memory report"]');
      await area.waitFor();
      const text = await area.inputValue();
      await page.locator('dialog[open] button:has-text("Close")').click();
      return Object.assign((name) => {
        const found = new RegExp(`^ *${name} +([\\d.]+)`, 'm').exec(text);
        if (!found) throw new Error(`no ${name} in the report:\n${text}`);
        return Number(found[1]);
      }, { text });
    };
    const before = await report();
    if (before('Engine, in all') < 200 || before('in use') < 20 ||
        before('scripts') <= 0 || before('pages') <= 0) {
      throw new Error('the engine has too little');
    }
    if (before('Graphics') < 1 || before('textures') < 1) {
      throw new Error('the GPU has nothing');
    }
    await app.click(300, 400);
    await page.keyboard.press('a');
    await app.hears('shown');
    const after = await report();
    // 24 MB, as pixels.
    if (after('Graphics') - before('Graphics') < 20 &&
        after('uploaded pictures') - before('uploaded pictures') < 20) {
      throw new Error(`a picture of 24 MB, and the GPU went from ${
          before('Graphics')} to ${after('Graphics')}`);
    }
    // Nothing is drawn with it any more, nor is there any other frame.
    await app.click(300, 400);
    await page.keyboard.press('c');
    await app.rest(27000);
    const left = await report();
    if (left('uploaded pictures') > 1 ||
        left('Graphics') > after('Graphics') - 15) {
      throw new Error(`of ${after('Graphics')} MB the GPU keeps ${
          left('Graphics')}, ${left('uploaded pictures')} of it pictures`);
    }
    // More than it starts with. The report says when it grew, and for what.
    await app.click(300, 400);
    await page.keyboard.press('g');
    await app.hears('held');
    if (!/^\d+ s: \d+ to \d+ MB: f?\d+ f?\d+/m.test((await report()).text)) {
      throw new Error('the report does not say why the memory grew');
    }
    return app;
  },

  // A page scrolls by wheel and by finger while its JavaScript runs, and then
  // knows where it is. One that prevents it stays where it was.
  async scroll(name) {
    const app = await App.open(name, {
      '/': `<body style="margin:0"><div style="height:20000px;background:
          repeating-linear-gradient(red 0 90px, blue 190px 333px)">
          ${Array.from({ length: 900 }, (_, i) =>
              `<p style="margin:0;height:20px">${i} ${String.fromCharCode(
                  0x4e00 + 7 * i, 0x5e00 + 3 * i, 65 + i % 26)}</p>`).join('')}
          </div>
          <div id="stay" style="position:fixed;left:600px;top:0;width:200px;
          height:600px;background:gray"></div><script>
          let heard = 0;
          addEventListener('wheel', () => ++heard, { passive: true });
          for (const type of ['wheel', 'touchstart', 'touchmove']) {
            stay.addEventListener(type, (e) => e.preventDefault(),
                                  { passive: false });
          }
          const say = (text) => console.log('T ' + text + ' at ' +
              Math.round(scrollY) + ' heard ' + heard);
          onkeydown = ({ key }) => {
            if (key === 's') return say('now');
            say('blocking');
            const end = performance.now() + 3000;
            while (performance.now() < end);
            setTimeout(() => say('done'), 700);
          };</script>${READY}`,
    }, { hash: '&compositor=1&compositor-thread=1',
         context: { hasTouch: true, deviceScaleFactor: 2 } });
    const { page } = app;
    const moves = !options['no-threads'];
    const box = await page.locator('#page').boundingBox();
    const shot = async () => (await page.screenshot({ clip: {
      x: box.x + 50, y: box.y, width: 20, height: 500 } })).toString('base64');
    const client = await page.context().newCDPSession(page);
    const touch = (type, x, y) => client.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const drag = async (x) => {
      await touch('touchStart', x, box.y + 500);
      for (let y = 480; y >= 200; y -= 20) {
        await touch('touchMove', x, box.y + y);
        await app.rest(16);
      }
      await app.rest(120);  // No fling.
      await touch('touchEnd');
    };
    const position = async (said) =>
        Number(/ at (\d+)/.exec(await app.hears(said, 20000))[1]);
    await app.click(300, 300);
    for (const way of ['wheel', 'finger']) {
      await page.keyboard.press('s');
      const from = await position('now');
      await page.keyboard.press('b');
      await app.hears('blocking');
      const before = await shot();
      if (way === 'finger') {
        await drag(box.x + 300);
      } else {
        await page.mouse.move(box.x + 300, box.y + 300);
        for (let i = 0; i < 5; ++i) {
          // Twice as far: with a pixel ratio of 2, Playwright's events say half.
          await page.mouse.wheel(0, 100);
          await app.rest(30);
        }
      }
      await app.rest(300);
      if (app.said.some((one) => one.startsWith('done'))) {
        throw new Error('the page was done too soon');
      }
      if (moves && await shot() === before) {
        throw new Error(`no scrolling by ${way} while the page was busy`);
      }
      const moved = await position('done') - from;
      if (moved < 200 || moved > 320) {
        throw new Error(`the page says ${way} scrolled it by ${moved}`);
      }
    }
    await page.keyboard.press('s');
    const from = await position('now');
    await page.mouse.move(box.x + 700, box.y + 300);
    await page.mouse.wheel(0, 200);
    await drag(box.x + 700);
    await app.rest(500);
    await page.keyboard.press('s');
    const to = await position('now');
    if (to !== from) throw new Error(`a prevented scroll went ${to - from}`);
    return app;
  },

  // Where a page says how it may be touched, but has no code for that, a finger
  // scrolls a busy page too, and only as it says.
  async touchaction(name) {
    const app = await App.open(name, {
      '/': `<body style="margin:0;touch-action:manipulation"><div style="
          height:9000px;background:repeating-linear-gradient(red 0 90px,
          blue 190px 333px)"></div><div style="position:fixed;left:600px;top:0;
          width:200px;height:600px;background:gray;touch-action:pan-x"></div>
          <script>onkeydown = () => {
            console.log('T blocking');
            const end = performance.now() + 2500;
            while (performance.now() < end);
            setTimeout(() => console.log('T done at ' + Math.round(scrollY)), 600);
          };</script>${READY}`,
    }, { hash: '&compositor=1&compositor-thread=1',
         context: { hasTouch: true, deviceScaleFactor: 2 } });
    const { page } = app;
    const box = await page.locator('#page').boundingBox();
    const client = await page.context().newCDPSession(page);
    const touch = (type, x, y) => client.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const shot = async () => (await page.screenshot({ clip: {
      x: box.x + 50, y: box.y, width: 20, height: 500 } })).toString('base64');
    await app.click(300, 300);
    for (const [x, moves] of [[300, true], [700, false]]) {
      await page.keyboard.press('b');
      await app.hears('blocking');
      const before = await shot();
      await touch('touchStart', box.x + x, box.y + 500);
      for (let y = 480; y >= 250; y -= 20) {
        await touch('touchMove', box.x + x, box.y + y);
        await app.rest(12);
      }
      await app.rest(120);
      await touch('touchEnd');
      await app.rest(200);
      const moved = await shot() !== before;
      if (app.said.some((one) => one.startsWith('done'))) {
        throw new Error('the page was done too soon');
      }
      if (moved !== (moves && !options['no-threads'])) {
        throw new Error(`at ${x} it ${moved ? 'scrolled' : 'did not scroll'}`);
      }
      await app.hears('done', 20000);
    }
    return app;
  },

  // Where a screen's tiles are more than may be held, scrolling still goes on and
  // ends, and the page still answers.
  async tiles(name) {
    const app = await App.open(name, {
      '/': `<style>body { margin: 0 } div { width: 230px; height: 230px;
          margin: 8px; display: inline-block; will-change: transform }</style>
          <div style="display:block;width:1px;height:20000px;
          position:absolute"></div><script>
          // Pictures, every other one in a layer, which come in one by one.
          (async () => { for (let i = 0; i < 300; ++i) {
            const c = new OffscreenCanvas(700, 560); const x = c.getContext('2d');
            for (let k = 0; k < 40; ++k) { x.fillStyle = 'hsl(' + (i * 40 + k * 9) + ' 80% 50%)'; x.fillRect(k * 16, k * 12, 300, 160); }
            const m = new Image(); m.src = URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg' }));
            m.style = 'width:300px;height:240px;margin:4px;border-radius:9px;will-change:' + (i % 2 ? 'transform' : 'auto'); document.body.append(m);
          } setTimeout(() => console.log('T loaded'), 1500); })();
          onkeydown = () => console.log('T at ' + Math.round(scrollY));
          </script>${READY}`,
    }, { hash: '&limits=64,64,64,24' + (options['no-threads'] ? '&compositor=1'
             : '&compositor=1&compositor-thread=1'),
         context: { hasTouch: true, deviceScaleFactor: 2 } });
    const { page } = app;
    const box = await page.locator('#page').boundingBox();
    const client = await page.context().newCDPSession(page);
    const touch = (type, y) => client.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x: 300, y }] });
    await app.click(300, 300);
    await app.hears('loaded', 25000);
    let before = 0;
    for (let i = 0; i < 4; ++i) {
      await touch('touchStart', box.y + 550);
      for (let y = 530; y >= 150; y -= 20) {
        await touch('touchMove', box.y + y);
        await app.rest(10);
      }
      await touch('touchEnd');
      let at;
      await app.until(`scrolling by swipe ${i} from ${before}`, async () => {
        await page.keyboard.press('a');
        at = Number((await app.hears('at', 6000)).slice(3));
        return at >= before + 150;
      }, 6000);
      before = at;
    }
    return app;
  },

  // Large fonts are fetched once a page has use for them, and it then shows them.
  async fonts(name) {
    const app = await App.open(name, {
      '/': `<meta charset="utf-8">
          <body style="margin:0;font:60px Arial">plain<div id="a"></div>
          <script>onkeydown = ({ key }) => {
            a.textContent = key === 'x' ? '\u2605\u2605' : key === 'c' ? '\u4f60\u597d\u4e16\u754c' : '\u{1f600}\u{1f600}';
            requestAnimationFrame(() => setTimeout(() => console.log('T wrote ' + key)));
          };</script>${READY}`,
    });
    const { page } = app;
    const box = await page.locator('#page').boundingBox();
    // How much of the line is dark, and how much has a color.
    const look = async () => {
      const shot = await page.screenshot({ scale: 'css', clip: {
        x: box.x, y: box.y + 75, width: 400, height: 80 } });
      return page.evaluate(async (url) => {
        const image = await createImageBitmap(await (await fetch(url)).blob());
        const context = new OffscreenCanvas(image.width, image.height)
            .getContext('2d');
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, image.width, image.height);
        let dark = 0, color = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] < 90 && data[i + 2] < 90) ++dark;
          if (data[i] - data[i + 2] > 90) ++color;
        }
        return { dark, color };
      }, `data:image/png;base64,${shot.toString('base64')}`);
    };
    const until = async (what, good) => {
      for (let i = 0; i < 40; ++i) {
        if (good(await look())) return;
        await app.rest(250);
      }
      throw new Error(`no ${what}: ${JSON.stringify(await look())}`);
    };
    await app.click(300, 400);
    await page.keyboard.press('x');
    await app.hears('wrote x');
    await app.rest(1500);
    await until('stars', ({ dark }) => dark > 500);
    const worker = page.workers().find((one) => /engine-worker/.test(one.url()));
    const fetched = await worker.evaluate(() =>
        performance.getEntriesByType('resource').map(({ name }) => name));
    if (fetched.some((url) => /SansSC.ttf/.test(url))) {
      throw new Error('the Chinese font was fetched for a star');
    }
    if (!fetched.some((url) => /SansSC.symbols.ttf/.test(url))) {
      throw new Error(`where are the stars from? ${fetched}`);
    }
    await page.keyboard.press('c');
    await app.hears('wrote c');
    await until('Chinese', ({ dark }) => dark > 1500);
    await page.keyboard.press('e');
    await app.hears('wrote e');
    await until('emoji', ({ color }) => color > 1500);
    return app;
  },

  // The same in a web worker, with a canvas of its own: only the main thread can ask
  // for a font.
  async workerfont(name) {
    const app = await App.open(name, {
      '/': `<meta charset="utf-8"><script>
          const worker = new Worker('/worker.js');
          worker.onmessage = ({ data }) => console.log('T ' + data);
          </script>${READY}`,
      '/worker.js': ['text/javascript', `(async () => {
          const context = new OffscreenCanvas(100, 100).getContext('2d');
          for (let i = 0; i < 60; ++i) {
            context.clearRect(0, 0, 100, 100);
            context.font = '60px Arial';
            context.fillText('\u{1f600}', 5, 70);
            const { data } = context.getImageData(0, 0, 100, 100);
            let color = 0;
            for (let j = 0; j < data.length; j += 4) {
              if (data[j] - data[j + 2] > 90) ++color;
            }
            if (color > 500) return postMessage('drew it');
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
          postMessage('drew nothing');
        })()`],
    });
    equal(await app.hears('drew'), 'drew it', 'emoji');
    return app;
  },

  // Files that a page makes are collected, though to Blink each is a small object.
  async blobs(name) {
    const app = await App.open(name, {
      '/': `<script>onkeydown = async () => {
          for (let i = 0; i < 60; ++i) {
            await new Blob([new Uint8Array(8 << 20).fill(i)]).arrayBuffer();
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          console.log('T made them');
        };</script>${READY}`,
    });
    const { page } = app;
    await app.click(300, 400);
    await page.keyboard.press('a');
    await app.hears('made them', 30000);
    await page.locator('#settings-button').click();
    await page.locator('#tab-developer').click();
    await page.locator('#memory-show').click();
    const area = page.locator('textarea[aria-label="Memory report"]');
    await area.waitFor();
    const held = Number(/Engine, in all +([\d.]+)/.exec(await area.inputValue())[1]);
    if (held > 800) throw new Error(`480 MB of files left the engine with ${held}`);
    return app;
  },

  // A large file that a page made and leaves alone is not in memory, and is whole
  // when it is read again, by itself or as a part of another.
  async blobfiles(name) {
    const app = await App.open(name, {
      '/': `<script>onkeydown = async ({ key }) => {
          if (key === 'm') {
            const bytes = new Uint8Array(40 << 20);
            for (let i = 0; i < bytes.length; i += 4096) bytes[i] = i >> 12;
            window.file = new Blob([bytes]);
            await file.slice(0, 10).arrayBuffer();
            console.log('T made');
          } else {
            const part = new Blob(['x', file.slice(8192, 12288)]);
            const all = new Uint8Array(await file.arrayBuffer());
            let wrong = 0;
            for (let i = 0; i < all.length; ++i) {
              if (all[i] !== (i % 4096 ? 0 : i >> 12 & 255)) ++wrong;
            }
            const few = new Uint8Array(await part.arrayBuffer());
            console.log('T read ' + all.length + ' wrong ' + wrong + ' part ' +
                [few.length, few[0], few[1]]);
          }
        };</script>${READY}`,
    });
    const { page } = app;
    const inUse = async () => {
      await page.locator('#settings-button').click();
      await page.locator('#tab-developer').click();
      await page.locator('#memory-show').click();
      const area = page.locator('textarea[aria-label="Memory report"]');
      await area.waitFor();
      const text = await area.inputValue();
      await page.locator('dialog[open] button:has-text("Close")').click();
      return Number(/^ *in use +([\d.]+)/m.exec(text)[1]);
    };
    await app.click(300, 300);
    await page.keyboard.press('m');
    await app.hears('made');
    const before = await inUse();
    await app.rest(19000);
    const after = await inUse();
    if (before - after < 35) throw new Error(`in use: ${before}, then ${after}`);
    await app.click(300, 300);
    await page.keyboard.press('r');
    equal(await app.hears('read '), 'read 41943040 wrong 0 part 4097,120,2', 'file');
    return app;
  },

  // While two fingers zoom, tiles are stretched and not drawn anew for each step,
  // for which there is no time: a page would have holes.
  async pinch(name) {
    const app = await App.open(name, {
      '/': `<body style="background:black"><div style="position:fixed;inset:-50px;
          background:white;overflow:hidden;will-change:transform">${
          Array.from({ length: 900 }, (_, i) => ` word ${i} `).join('')}
          </div><script>onkeydown = () => console.log('T zoom ' +
              visualViewport.scale.toFixed(1));</script>${READY}`,
    }, { hash: '&compositor=1&gpu=page',
         context: { hasTouch: true, deviceScaleFactor: 2 } });
    const { page } = app;
    const box = await page.locator('#page').boundingBox();
    const client = await page.context().newCDPSession(page);
    const touch = (type, apart) => client.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [
        { x: box.x + 400 - apart, y: box.y + 300, id: 0 },
        { x: box.x + 400 + apart, y: box.y + 300, id: 1 }] });
    await app.rest(1000);
    await page.evaluate(() => {
      window.tiles = 0;
      const sizes = new WeakMap();
      const { createView } = GPUTexture.prototype;
      GPUTexture.prototype.createView = function(...args) {
        const view = createView.apply(this, args);
        sizes.set(view, this.width * this.height);
        return view;
      };
      const { beginRenderPass } = GPUCommandEncoder.prototype;
      GPUCommandEncoder.prototype.beginRenderPass = function(descriptor) {
        const size = sizes.get(descriptor.colorAttachments[0].view);
        if (size > 200000 && size < 1100000) ++tiles;
        return beginRenderPass.call(this, descriptor);
      };
    });
    await touch('touchStart', 60);
    for (let apart = 70; apart <= 210; apart += 5) {
      await touch('touchMove', apart);
      await app.rest(20);
    }
    const drawn = await page.evaluate(() => tiles);
    await touch('touchEnd');
    await app.rest(900);
    await app.click(400, 300);
    await page.keyboard.press('a');
    const zoom = Number((await app.hears('zoom')).slice(5));
    if (!(zoom > 2)) throw new Error(`zoomed to ${zoom}`);
    // Two sets, for twice and four times as large. For each step, it was 258.
    if (drawn > 90) throw new Error(`${drawn} tiles drawn while zooming`);
    const sharp = await page.evaluate(() => tiles) - drawn;
    if (sharp < 2) throw new Error('not drawn again once the fingers left');
    return app;
  },

  // A tab behind another neither draws over it nor makes the GPU work.
  async behind(name) {
    const app = await App.open(name, {
      '/': `<title>Busy</title><style>@keyframes a { to { transform:
          rotate(1turn) } } div { position: fixed; inset: 0; background:
          rgb(220,0,0); animation: a 1s linear infinite }</style><div></div>
          ${READY}`,
      '/calm': `<title>Calm</title><body style="background:rgb(0,120,0)">${READY}`,
    }, { hash: '&compositor=1&gpu=page' });
    const { page } = app;
    await app.rest(1000);
    await page.locator('[aria-label="New tab"]:visible').first().click();
    await page.fill('#address', app.url('/calm'));
    await page.press('#address', 'Enter');
    await app.hears('ready');
    await app.rest(1500);
    await page.evaluate(() => {
      window.submitted = 0;
      const { submit } = GPUQueue.prototype;
      GPUQueue.prototype.submit = function(...args) {
        ++submitted;
        return submit.apply(this, args);
      };
    });
    const box = await page.locator('#page').boundingBox();
    for (let i = 0; i < 12; ++i) {
      const shot = await page.screenshot({ clip: {
        x: box.x + 300, y: box.y + 200, width: 4, height: 4 } });
      const [r, g] = await page.evaluate(async (url) => {
        const image = await createImageBitmap(await (await fetch(url)).blob());
        const context = new OffscreenCanvas(4, 4).getContext('2d');
        context.drawImage(image, 0, 0);
        return [...context.getImageData(1, 1, 1, 1).data];
      }, `data:image/png;base64,${shot.toString('base64')}`);
      if (r > 60 || g < 90) throw new Error(`the tab behind shows: ${r},${g}`);
      await app.rest(120);
    }
    const count = await page.evaluate(() => submitted);
    if (count > 10) throw new Error(`${count} frames of a page that is still`);
    return app;
  },

  // A video shows, with the compositor and without, and one frame after another
  // does not fill the memory with pixels.
  async video(name) {
    const browser = await chromium.launch();
    const maker = await browser.newPage();
    const film = Buffer.from(await maker.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext('2d');
      const recorder = new MediaRecorder(canvas.captureStream(20),
                                         { mimeType: 'video/webm;codecs=vp8' });
      const parts = [];
      recorder.ondataavailable = ({ data }) => parts.push(data);
      const done = new Promise((resolve) => { recorder.onstop = resolve; });
      recorder.start();
      for (let i = 0; i < 20; ++i) {
        context.fillStyle = `rgb(220,${i},0)`;
        context.fillRect(0, 0, 640, 360);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      recorder.stop();
      await done;
      return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
    }));
    await browser.close();
    let app;
    for (const hash of ['&compositor=0&gpu=page', '&compositor=1&gpu=page']) {
      await app?.close();
      app = await App.open(name, {
        '/': `<body style="margin:0"><video src="/film.webm" muted autoplay loop
            style="width:640px;height:360px;display:block"></video><script>
            onclick = () => {
              const context = new OffscreenCanvas(8, 8).getContext('2d');
              context.drawImage(document.querySelector('video'), 0, 0, 8, 8);
              const [r, g] = context.getImageData(4, 4, 1, 1).data;
              console.log('T copied ' + (r > 150 && g < 80));
            };</script>${READY}`,
        '/film.webm': ['video/webm', film],
      }, { hash });
      const { page } = app;
      const isRed = async () => {
        const box = await page.locator('#page').boundingBox();
        const shot = await page.screenshot({ clip: {
          x: box.x + 320, y: box.y + 180, width: 4, height: 4 } });
        const [r, g, b] = await page.evaluate(async (url) => {
          const image = await createImageBitmap(await (await fetch(url)).blob());
          const context = new OffscreenCanvas(4, 4).getContext('2d');
          context.drawImage(image, 0, 0);
          return [...context.getImageData(1, 1, 1, 1).data];
        }, `data:image/png;base64,${shot.toString('base64')}`);
        return r > 150 && g < 80 && b < 80;
      };
      await app.until(`video with ${hash}`, isRed, 20000);
      const sent = () => page.evaluate(() => window.sent);
      await page.evaluate(() => {
        window.sent = 0;
        const { unmap } = GPUBuffer.prototype;
        GPUBuffer.prototype.unmap = function() {
          sent += this.size;
          return unmap.call(this);
        };
      });
      await app.rest(3000);
      const bytes = await sent();
      if (bytes > 640 * 360 * 4 * 5) throw new Error(`${bytes} bytes sent with ${hash}`);
      await app.click(700, 500);  // Beside it: that is not about the video.
      if (await app.hears('copied') !== 'copied true') {
        throw new Error(`no video for a canvas with ${hash}`);
      }
    }
    return app;
  },

  // What the engine uploads goes through buffers that it gets back once the GPU
  // is done. Were they lost, the page would end for want of memory.
  async buffers(name) {
    const app = await App.open(name, { '/': `<style>@keyframes a { to {
      margin-left: 300px } } p { width: 50px; height: 50px; background: teal;
      animation: a 1s linear infinite }</style><p></p>${READY}` },
      { hash: '&gpu=page' });
    await app.rest(1500);
    const { page } = app;
    await page.evaluate(() => {
      window.made = window.submitted = 0;
      const { createBuffer } = GPUDevice.prototype;
      GPUDevice.prototype.createBuffer = function(...args) {
        ++made;
        return createBuffer.apply(this, args);
      };
      const { submit } = GPUQueue.prototype;
      GPUQueue.prototype.submit = function(...args) {
        ++submitted;
        return submit.apply(this, args);
      };
    });
    await app.until('100 frames', () => page.evaluate(() => submitted > 100), 60000);
    const made = await page.evaluate(() => window.made);
    if (made > 20) throw new Error(`${made} new buffers for 100 frames`);
    return app;
  },

  // A long script whose layouts would fill the memory: what they leave has to go
  // while it runs, and nothing else. See v8/include/manganese-heap.h.
  async garbage(name) {
    const app = await App.open(name, { '/': `<div id=r></div>${READY}<script>
      r.innerHTML = Array.from({ length: 2000 }, (_, i) =>
          '<p class=a>row ' + i + ' of <b>some</b> text</p>').join('');
      let width = 300;
      const fill = (count) => {
        for (let i = 0; i < count; ++i) {
          r.style.width = (width = width % 400 + 101) + 'px';
          r.offsetHeight;
        }
      };
      const need = (ok, what) => { if (!ok) throw new Error('lost ' + what); };
      const make = (text) => {
        const element = document.createElement('i');
        element.append(text, document.createElement('u'));
        element.addEventListener('ask', (event) => event.detail.push(text));
        return element;
      };
      const whole = (element, text) => {
        const detail = [];
        element.dispatchEvent(new CustomEvent('ask', { detail }));
        return detail[0] === text && element.firstChild.data === text &&
            element.lastChild.localName === 'u';
      };
      setTimeout(() => {
        try {
          // Made before the script's collections, and between them.
          const old = make('old'), kept = [];
          for (let i = 0; i < 25; ++i) {
            kept.push(make('new ' + i));
            fill(4);
            need(whole(old, 'old'), 'an old element');
            kept.forEach((one, k) => need(whole(one, 'new ' + k), 'element ' + k));
          }
          console.log('T kept what it holds');
          // With Blink's own frames below the script that collects.
          for (let i = 0; i < 6; ++i) {
            const target = make('target');
            target.addEventListener('deep', (event) => {
              fill(8);
              event.preventDefault();
              need(event.target === target && event.detail.n === i, 'an event');
            });
            need(!target.dispatchEvent(new CustomEvent('deep',
                { cancelable: true, detail: { n: i } })), 'a canceled event');
            need(whole(target, 'target'), 'a target');
          }
          let seen = 0;
          document.querySelectorAll('p:nth-child(-n+12)').forEach((row, i) => {
            fill(6);
            need(row.textContent === 'row ' + i + ' of some text', 'a row');
            ++seen;
          });
          need(seen === 12 && r.querySelectorAll('p.a b').length === 2000, 'rows');
          console.log('T kept what Blink holds');
        } catch (error) {
          console.log('T ' + error.message);
        }
      }, 500);</script>` });
    await app.until('a minute of layouts', () =>
        app.said.some((line) => /kept what Blink|lost/.test(line)), 100000);
    equal(app.said.filter((line) => /kept|lost/.test(line)),
          ['kept what it holds', 'kept what Blink holds'], 'said');
    return app;
  },

  // img.decode(), which the compositor does apart from drawing.
  // A second window has tabs of its own, and leaves those of the first alone.
  // By Control, which is what Apple's systems let through too.
  async windows(name) {
    const app = await App.open(name, { '/': `<title>first</title>${READY}` },
        { init: () => {
          for (const [key, value] of [['vendor', 'Apple Computer, Inc.'],
                                      ['platform', 'MacIntel']]) {
            Object.defineProperty(Navigator.prototype, key, { get: () => value });
          }
        } });
    const tabs = (page) => page.locator('#strip [role=tab]').count();
    await app.page.keyboard.press('Control+t');
    await app.until('a second tab', async () => await tabs(app.page) === 2);
    const opens = app.page.context().waitForEvent('page');
    await app.page.keyboard.press('Control+n');
    const second = await opens;
    await second.waitForFunction(() =>
        /ms|Ready/.test(document.getElementById('status').textContent), null,
        { timeout: 20000 });
    const saved = () => app.page.evaluate(() => JSON.stringify(localStorage));
    await app.rest(1500);
    const before = await saved();
    await second.keyboard.press('Control+t');
    await app.until('two tabs in the second', async () => await tabs(second) === 2);
    await app.rest(1500);
    equal(await saved(), before, 'what the first window keeps');
    equal(await tabs(app.page), 2, 'tabs of the first');
    await second.keyboard.press('Control+w');
    await app.until('one tab in the second', async () => await tabs(second) === 1);
    const closes = second.waitForEvent('close', { timeout: 5000 });
    await second.keyboard.press('Control+w').catch(() => {});  // It is gone then.
    await closes;
    return app;
  },
  // A file input, as in WebKit: by a button next to the click, which goes when
  // the user clicks elsewhere.
  async files(name) {
    const app = await App.open(name, { '/': `<body style="margin:0">
      <input id=f type=file hidden><div style="height:60px"></div>
      <button id=b ${BUTTON}>choose</button>${READY}<script>
      b.onclick = () => f.click();
      f.onchange = () => console.log('T got ' + f.files[0].name);
      f.oncancel = () => console.log('T canceled');</script>` },
      { init: () => Object.defineProperty(Navigator.prototype, 'vendor',
                                          { get: () => 'Apple Computer, Inc.' }) });
    const file = { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') };
    const opens = () => app.page.waitForEvent('filechooser', { timeout: 4000 });
    const button = app.page.locator('#choose');
    await app.click(100, 90);
    await button.waitFor({ timeout: 4000 });
    const page = await app.page.locator('#page').boundingBox();
    const box = await button.boundingBox();
    if (Math.abs(box.x + box.width / 2 - page.x - 100) > 40 ||
        Math.abs(box.y - page.y - 90) > 50) {
      throw new Error(`the button is at ${JSON.stringify(box)}`);
    }
    if (options.shots) {
      await app.page.screenshot({ path: path.join(options.shots, 'files-button.png') });
    }
    await app.click(500, 300);  // Elsewhere.
    await app.hears('canceled');
    await app.click(100, 90);
    await button.waitFor({ timeout: 4000 });
    const chooser = opens();
    await button.click();
    await (await chooser).setFiles({ ...file, name: 'b.txt' });
    await app.hears('got b.txt');
    return app;
  },
  // What sites are told the browser is: pages, and their servers.
  async agent(name) {
    const app = await App.open(name, { '/': `${READY}<script>
      addEventListener('load', () => console.log('T is ' + navigator.userAgent));
      </script>` });
    await app.hears('is Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36');
    let sent;
    app.site.prependListener('request', (request) => {
      if (request.url === '/') sent = request.headers['user-agent'];
    });
    const set = async (text) => {
      await app.page.click('#settings-button');
      await app.page.click('#tab-connection');
      await app.page.fill('#user-agent', text);
      await app.page.click('#settings-save');
    };
    await set('Tést/1.0 (mine)');
    await app.hears('is Tst/1.0 (mine)', 40000);
    equal(sent, 'Tst/1.0 (mine)', 'the header');
    await app.rest(500);
    await set('');
    await app.hears('is Mozilla/5.0 (X11', 40000);
    return app;
  },
  // The setting for V8's built-in functions as WebAssembly, over a restart, and
  // that they come to the same as without: numbers, sorting, text and errors.
  async scripts(name) {
    const app = await App.open(name, { '/': `${READY}<script>
      const items = Array.from({ length: 3000 }, (_, i) => ({ i, k: 'k' + i * 7 % 101 }));
      const group = {};
      for (const one of items) (group[one.k] ??= []).push(one.i / 4);
      let caught = 0;
      const down = (n) => down(n + 1) + 1;
      try { down(0); } catch (error) { if (error instanceof RangeError) caught = 1; }
      try { null.x; } catch (error) { if (error instanceof TypeError) caught += 2; }
      const sums = Object.entries(group).sort(([a], [b]) => a < b ? -1 : 1)
          .map(([k, v]) => k + v.reduce((a, b) => a + b, 0)).slice(0, 2);
      addEventListener('load', () =>
          console.log('T sums ' + [...sums, 0 / 0, -0.5 | 0, caught]));
      </script>` });
    const wanted = 'sums k010983.75,k111201.25,NaN,0,3';
    const here = await app.hears('sums');
    equal(here, wanted, 'what scripts come to');
    await app.page.click('#settings-button');
    await app.page.click('#tab-developer');
    equal(await app.page.locator('#translated').isChecked(),
          !options['no-translated'], 'the setting at first');
    await app.page.click('label[for=translated]');
    await app.page.click('#settings-save');
    equal(await app.hears('sums', 40000), wanted, 'the same once switched');
    await app.page.click('#settings-button');
    // The address has the last word, as in runs of this with --no-translated.
    equal(await app.page.locator('#translated').isChecked(), false, 'the setting');
    equal(await app.page.evaluate(() => localStorage.getItem('manganese:translated')),
          options['no-translated'] ? 'on' : 'off', 'what is kept of it');
    return app;
  },
  // Scripts of a page and of four workers at once, each on a thread of its own.
  // They nest deeply and sort, so built-in functions call each other all the time.
  async busy(name) {
    const WORK = `function work(rounds) {
      let sum = 0;
      for (let i = 0; i < rounds; ++i) {
        const items = Array.from({ length: 200 }, (_, k) => ({ k: k * 7919 % 211, v: k / 2 }));
        items.sort((a, b) => a.k - b.k || a.v - b.v);
        const depth = (n) => n ? [n].map((x) => depth(x - 1) + 1)[0] : 0;
        sum = (sum * 31 + items[i % 200].v + depth(60) +
            JSON.stringify(items.slice(0, 20)).length) % 1000003;
      }
      return sum;
    }`;
    const app = await App.open(name, {
      '/': `<script>${WORK}
        addEventListener('load', async () => {
          const alone = work(150);
          // Without shared memory there are no workers.
          const all = Array.from({ length: ${options['no-threads'] ? 0 : 4} }, () => new Promise((resolve) => {
            const worker = new Worker('/worker.js');
            worker.onmessage = ({ data }) => resolve(data);
            worker.onerror = (event) => resolve(event.message);
          }));
          console.log('T ready');
          const here = [];
          for (let i = 0; i < 12; ++i) {
            here.push(work(150));
            await new Promise((resolve) => setTimeout(resolve));
          }
          const there = await Promise.all(all);
          console.log('T same ' + [...here, ...there.flat()].every((x) => x === alone) +
              ' ' + there.flat().length + ' ' + alone);
        });</script>`,
      '/worker.js': ['text/javascript', `${WORK}
        postMessage(Array.from({ length: 12 }, () => work(150)));`],
    });
    const said = await app.hears('same', 90000);
    equal(said.split(' ').slice(0, 3).join(' '),
          `same true ${options['no-threads'] ? 0 : 48}`, 'their sums');
    return app;
  },
  // Shortcuts go by what a layout has on a key. In Dvorak, T is where K is in the
  // US, N where L is, and W where the comma is; and where T is, there is Y.
  async layout(name) {
    const app = await App.open(name, { '/': READY });
    const tabs = () => app.page.locator('#strip [role=tab]').count();
    const press = (key, code, keyCode) => app.page.evaluate((init) => {
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
          { ...init, ctrlKey: true, bubbles: true, cancelable: true }));
    }, { key, code, keyCode });
    await press('t', 'KeyK', 84);
    await app.until('a new tab', async () => await tabs() === 2);
    await press('y', 'KeyT', 89);
    await app.rest(300);
    equal(await tabs(), 2, 'tabs after Y');
    await press('е', 'KeyT', 0);  // Cyrillic.
    await app.until('a third tab', async () => await tabs() === 3);
    await press('w', 'Comma', 87);
    await app.until('one closed', async () => await tabs() === 2);
    return app;
  },
  // iPadOS opens a list that gets the focus, so none may when the sites' open.
  async sites(name) {
    const app = await App.open(name, { '/': READY });
    await app.page.evaluate(() => {
      window.focused = [];
      addEventListener('focusin', ({ target }) => focused.push(target.tagName));
    });
    await app.page.click('#settings-button');
    await app.page.click('#tab-sites-and-privacy');
    await app.page.click('#sites');
    await app.page.locator('#site-settings select').first().waitFor();
    const focused = await app.page.evaluate(() => focused);
    equal([focused.includes('SELECT'), focused.at(-1)], [false, 'H1'], 'focus');
    return app;
  },
  // The button out of full screen fades, and comes back when it is looked for.
  async fullscreen(name) {
    const app = await App.open(name, { '/': `<body style="margin:0">
      <button id=b ${BUTTON}>full</button>${READY}<script>
      b.onclick = () => document.documentElement.requestFullscreen();
      document.onfullscreenchange = () =>
          console.log('T full ' + !!document.fullscreenElement);</script>` });
    // As on an iPad, which blurs what is behind its clock unless it finds
    // something fixed and opaque there.
    const cdp = await app.page.context().newCDPSession(app.page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 30 } });
    const top = () => app.page.evaluate(() => {
      const element = document.elementFromPoint(innerWidth / 2, 3);
      const { position, backgroundColor } = getComputedStyle(element);
      const { width, bottom } = element.getBoundingClientRect();
      return [element.tagName, position, backgroundColor, width === innerWidth,
              bottom === document.querySelector('#view').getBoundingClientRect().top];
    });
    const before = await top();
    equal(before, ['HEADER', 'fixed', 'rgb(242, 242, 244)', true, true], 'top');
    await app.click(50, 30);
    await app.hears('full true');
    equal(await top(), ['HEADER', 'fixed', 'rgb(0, 0, 0)', true, true], 'top');
    const button = app.button('Leave full screen');
    const opacity = () => button.evaluate((one) => Number(getComputedStyle(one).opacity));
    await app.until('faded', async () => await opacity() < .2);
    await app.page.mouse.move(400, 300);
    await app.until('the button', async () => await opacity() === 1, 1500);
    await button.click();
    await app.hears('full false');
    equal(await top(), before, 'top');
    return app;
  },
  async workers(name) {
    const js = (body) => ['text/javascript', body];
    const app = await App.open(name, {
      '/lib.js': js('self.double = (n) => 2 * n'),
      '/two.js': js('export const two = 2'),
      '/module.js': js('import { two } from "/two.js"; postMessage(two)'),
      '/data': ['text/plain', 'data'],
      '/classic.js': js(`importScripts('/lib.js');
        onmessage = async ({ data }) => postMessage(
            [double(data), await (await fetch('/data')).text()].join());`),
      '/': `${READY}<script>
      const next = (w) => new Promise((done, failed) => {
        w.onmessage = ({ data }) => done(data);
        w.onerror = ({ message }) => failed(new Error(message));
      });
      const from = (body) =>
          new Worker(URL.createObjectURL(new Blob([body])));
      const test = async () => {
        if (location.search) return 'left';
        let w;
        try {
          w = new Worker('/classic.js');
        } catch ({ name }) {
          return name;
        }
        w.postMessage(21);
        const all = [await next(w)];
        all.push(await next(new Worker('/module.js', { type: 'module' })));
        all.push(await next(from(\`
            const w = new Worker(URL.createObjectURL(new Blob(['postMessage(7)'])));
            w.onmessage = ({ data }) => postMessage(data);\`)));
        all.push(await next(from(\`const o = indexedDB.open('w');
            o.onsuccess = () => postMessage(o.result.name)\`)));
        all.push(await next(from(\`let deep = () => deep();
            try { deep() } catch ({ name }) { postMessage(name) }\`)));
        // What only the main thread could do looks absent.
        all.push(await next(from(\`navigator.mediaCapabilities.decodingInfo({
            type: 'file', audio: { contentType: 'audio/mpeg' } }).then(() =>
            postMessage(['MediaSource', 'RTCDataChannel'].filter((one) => one in self)
                .concat('gpu' in navigator ? 'gpu' : []).join('+') || 'none'))\`)));
        // Direct access to a file, for one at a time; and frames, as a page has.
        all.push(await next(from(\`(async () => {
            const folder = await navigator.storage.getDirectory();
            const file = await folder.getFileHandle('direct', { create: true });
            const one = await file.createSyncAccessHandle();
            one.write(new Uint8Array([1, 2, 3]), { at: 1 });
            const other = await file.createSyncAccessHandle().catch(({ name }) => name);
            one.close();
            (await file.createSyncAccessHandle()).close();
            const bytes = await (await file.getFile()).arrayBuffer();
            await new Promise(requestAnimationFrame);
            return [other, new Uint8Array(bytes).join('')].join();
        })().then(postMessage, (error) => postMessage(String(error)))\`)));
        // More than may run at once: each goes on only when others have ended.
        await Promise.all(Array.from({ length: 40 }, async (_, i) => {
          const one = from('postMessage(0)' + (i % 4 ? '' : '; for (;;);'));
          await next(one);
          one.terminate();
        }));
        all.push('many');
        // The page goes while one is busy.
        await next(from('postMessage(0); for (;;);'));
        setTimeout(() => location.href = '/?2');
        return all.join(' ');
      };
      onload = () => test().then(
          (text) => console.log('T workers ' + text),
          ({ message }) => console.log('T workers failed ' + message));
      </script>` }, { hash: '&stack=40' });
    if (options['no-threads']) {
      await app.hears('workers NotSupportedError');
    } else {
      await app.hears('workers 42,data 2 7 w RangeError none ' +
          'NoModificationAllowedError,0123 many', 40000);
      await app.hears('workers left');
    }
    return app;
  },
  // What a browser says of itself, as far as this one can.
  async identity(name) {
    const app = await App.open(name, { '/': `${READY}<button id=b ${BUTTON}>go</button>
      <script>
          const { brands, platform } = navigator.userAgentData;
      console.log('T zone ' + [Intl.DateTimeFormat().resolvedOptions().timeZone,
          new Date(2027, 6, 1).getTimezoneOffset()]);
      console.log('T is ' + [brands.map((one) => one.brand).includes('Manganese') &&
          navigator.userAgent.includes(' Manganese/'),
          platform, navigator.platform,
          // What is not there has to look so, and not crash.
          ...['RTCPeerConnection', 'fetchLater', 'PublicKeyCredential',
              'IdentityCredential', 'queryLocalFonts'].filter((one) => one in window),
          ...['gpu', 'getBattery', 'keyboard'].filter((one) => one in navigator),
      ].join() + '.');
      const answer = (promise) => promise.then(
          (value) => JSON.stringify(value), ({ name }) => name);
      onload = async () => console.log('T answers ' + [
        await answer(navigator.mediaDevices.enumerateDevices()),
        await answer(navigator.mediaDevices.getUserMedia({ audio: true })),
        // Gmail asks this.
        await answer(navigator.mediaCapabilities.decodingInfo({ type: 'webrtc',
          audio: { contentType: 'audio/opus' } }).then((one) => one.supported)),
        await answer(navigator.mediaCapabilities.encodingInfo({ type: 'webrtc',
          audio: { contentType: 'audio/opus' } }).then((one) => one.supported)),
        await answer(navigator.requestMediaKeySystemAccess('com.widevine.alpha',
            [{ videoCapabilities: [{ contentType: 'video/mp4' }] }]))]);
      // Choosing where sound goes stopped the whole page.
      const sink = (id) => document.createElement('video').setSinkId(id).then(
          () => 'fine', ({ name }) => name);
      Promise.all([sink('default'), sink('x')]).then(
          (all) => console.log('T sinks ' + all));
      const seen = async (...request) => {
        const headers = await (await fetch(...request)).json();
        return ['site', 'mode', 'dest', 'user'].map((one) =>
            headers['sec-fetch-' + one]).concat(
            /"Manganese"/.test(headers['sec-ch-ua'])).join();
      };
      b.onclick = async () => console.log('T sent ' + await seen('/headers'));
      </script>` }, { context: { timezoneId: 'America/Los_Angeles' } });
    await app.hears('zone America/Los_Angeles,420');
    // To the end: what should be missing would follow.
    await app.hears('is true,Linux,Linux x86_64.');
    await app.hears('sinks fine,NotFoundError');
    await app.hears('answers [],NotFoundError,false,false,NotSupportedError');
    await app.click(50, 30);
    await app.hears('sent same-origin,cors,empty,,true');
    equal(app.asked('/').map((one) => [one['sec-fetch-site'], one['sec-fetch-mode'],
      one['sec-fetch-dest'], /"Manganese"/.test(one['sec-ch-ua'])]),
      [['none', 'navigate', 'document', true]], 'the page');
    return app;
  },
  // A click in its track and a drag of its thumb.
  async scrollbar(name) {
    const app = await App.open(name, { '/': `<style>
      ::-webkit-scrollbar { width: 20px; background: #ddd }
      ::-webkit-scrollbar-thumb { background: #888 }</style>
      <body style="margin:0;height:6000px">${READY}<script>
      let timer;
      onscroll = () => { clearTimeout(timer); timer = setTimeout(
          () => console.log('T at ' + Math.round(scrollY)), 500); };</script>` });
    const { page } = app;
    const box = await page.locator('#page').boundingBox();
    const at = async () => Number((await app.hears('at ')).split(' ')[1]);
    await app.click(box.width - 8, box.height - 60);
    const clicked = await at();
    if (!(clicked > 300 && clicked < 5000)) throw new Error(`a click: ${clicked}`);
    // The thumb is where the page is.
    const y = box.y + (clicked + 200) / 6000 * box.height;
    await page.mouse.move(box.x + box.width - 8, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 8, y + 200, { steps: 8 });
    await page.mouse.up();
    const dragged = await at();
    if (!(dragged > clicked + 1000)) throw new Error(`a drag: ${clicked} to ${dragged}`);
    return app;
  },
  // On an iPad a touchpad's scrolling goes on by itself only if we see to it.
  async momentum(name) {
    const app = await App.open(name, { '/': `<body style="height:90000px">${READY}
      <script>let last = 0, timer;
      onscroll = () => { clearTimeout(timer); timer = setTimeout(
          () => console.log('T rests at ' + Math.round(scrollY)), 400); };
      </script>` }, { hash: '&momentum=1' });
    await app.page.mouse.move(400, 400);
    const swipe = (events, step, apart) => app.page.evaluate(
        async ([events, step, apart]) => {
          const page = document.querySelector('#page');
          for (let i = 0; i < events; i++) {
            page.dispatchEvent(new WheelEvent('wheel', { deltaY: step,
              clientX: 400, clientY: 400, bubbles: true, cancelable: true }));
            await new Promise((resolve) => setTimeout(resolve, apart));
          }
        }, [events, step, apart]);
    const rests = async () => {
      const before = app.said.length;
      await app.until('rest', () => app.said.length > before, 12000);
      return Number(app.said.at(-1).split(' ').at(-1));
    };
    let [at] = await Promise.all([rests(), swipe(10, 20, 10)]);
    if (at < 400) throw new Error(`went on to ${at} only`);
    // Not after a mouse's wheel, which turns in steps.
    const [next] = await Promise.all([rests(), swipe(3, 100, 100)]);
    equal(next - at, 300, 'a wheel');
    // A click stops it.
    await Promise.all([rests().then((now) => { at = now; }),
      swipe(10, -20, 10).then(async () => {
        await app.rest(60);
        await app.page.mouse.down();
        await app.page.mouse.up();
      })]);
    if (next - at > 400) throw new Error(`a click did not stop it: ${next - at}`);
    return app;
  },
  // What a site's tabs, frames and workers say to each other, and hold back from
  // each other. Another site, the same page under another name, gets none of it.
  async sharing(name) {
    const common = `<script>
      const channel = new BroadcastChannel('c');
      const others = [];
      const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const until = async (test) => {
        for (let i = 0; i < 100 && !test(); i++) await pause(50);
      };</script>`;
    const app = await App.open(name, {
      '/': `<body style="margin:0">${common}
        <a href=/second target=_blank ${BUTTON}>second</a>
        <iframe src=/frame></iframe><iframe id=f></iframe>${READY}<script>
        f.src = location.href.replace('127.0.0.1', 'localhost') + 'stranger';
        channel.onmessage = ({ data }) => others.push(data);
        const work = (body) => new Promise((done) => {
          const code = '(' + body + ')().then(postMessage, (e) => postMessage(String(e)))';
          new Worker(URL.createObjectURL(new Blob([code]))).onmessage =
              ({ data }) => done(data);
        });
        const locks = async () => {
          const said = [];
          let release;
          const first = navigator.locks.request('l', () =>
              new Promise((resolve) => { release = resolve; }));
          await until(() => release);
          said.push(await navigator.locks.request('l', { ifAvailable: true },
              (lock) => lock === null));
          const second = navigator.locks.request('l', () => said.push('second'));
          const { held, pending } = await navigator.locks.query();
          said.push(held.length, pending.length);
          release();
          await Promise.all([first, second]);
          // Two may share.
          said.push(await navigator.locks.request('l', { mode: 'shared' }, () =>
              navigator.locks.request('l', { mode: 'shared' }, () => 'shared')));
          // Given up waiting, and taken away.
          const held2 = navigator.locks.request('l', () => pause(60000)).catch(
              ({ name }) => name);
          said.push(await navigator.locks.request('l',
              { signal: AbortSignal.timeout(100) }, () => 1).catch(({ name }) => name));
          await navigator.locks.request('l', { steal: true }, () => 1);
          said.push(await held2);
          return said.join();
        };
        b = document.querySelector('a');
        b.addEventListener('click', () => navigator.locks.request('tab', async () => {
          await until(() => others.includes('second waits'));
          await pause(200);
          console.log('T in turn ' + !others.includes('second has it'));
        }));
        onload = async () => {
          console.log('T locks ' + await locks());
          await until(() => others.includes('frame'));
          channel.postMessage({ blob: new Blob(['blob']), list: [1, 2] });
          await until(() => others.includes('frame got blob 2'));
          console.log('T heard ' + others.join());
          if (typeof Worker === 'function') try {
            console.log('T worker ' + await work(\`async () => {
              const channel = new BroadcastChannel('c');
              const page = new Promise((done) => { channel.onmessage =
                  ({ data }) => data === 'page' && done(data); });
              channel.postMessage('worker');
              return [await page, await navigator.locks.request('w', () => 'lock')].join();
            }\`));
          } catch ({ name }) { console.log('T worker ' + name); }
        };
        channel.addEventListener('message', ({ data }) => {
          if (data === 'worker') channel.postMessage('page');
        });
        </script>`,
      '/frame': `${common}<script>
        channel.onmessage = async ({ data }) => data.blob && channel.postMessage(
            'frame got ' + await data.blob.text() + ' ' + data.list.length);
        channel.postMessage('frame');</script>`,
      '/stranger': `${common}<script>channel.postMessage('stranger');
        channel.onmessage = () => console.log('T a stranger heard it');</script>`,
      '/second': `${common}<script>
        navigator.locks.request('tab', () => {
          channel.postMessage('second has it');
          console.log('T second tab');
        });
        channel.postMessage('second waits');</script>`,
    });
    await app.hears('locks true,1,1,second,shared,TimeoutError,AbortError');
    await app.hears('heard frame,frame got blob 2');
    await app.hears(options['no-threads'] ? 'worker NotSupportedError'
                                          : 'worker page,lock');
    await app.click(50, 30);
    await app.hears('in turn true');
    await app.hears('second tab');
    equal(app.said.filter((one) => /stranger/.test(one)), [], 'strangers');
    return app;
  },
  // Responses that a site keeps, for its pages and workers, over a restart.
  async caches(name) {
    const app = await App.open(name, {
      '/data': ['text/plain', 'kept'],
      '/image': ['image/png', Buffer.from([137, 80, 78, 71, 0, 255])],
      '/stranger': `<script>caches.keys().then((all) =>
          console.log('T a stranger sees ' + all.length))</script>`,
      '/': `${READY}<iframe id=f></iframe><script>
      const test = async () => {
        const said = [];
        if (await caches.has('one')) {
          const cache = await caches.open('one');
          return 'again ' + [await caches.keys(),
            await (await cache.match('/data')).text(),
            (await (await caches.match('/image')).arrayBuffer()).byteLength];
        }
        const cache = await caches.open('one');
        await cache.addAll(['/data', '/image']);
        const reply = await cache.match('/data');
        said.push(await reply.text(), reply.status, reply.headers.get('content-type'));
        await cache.put('/made?a=1', new Response('made', {
            status: 201, headers: { 'x-mine': 'yes', vary: 'x-who' } }));
        said.push((await cache.keys()).length);
        said.push(await cache.match('/made') === undefined);
        const loose = await cache.match('/made', { ignoreSearch: true });
        said.push(loose.status + loose.headers.get('x-mine'));
        said.push(await cache.match(new Request('/made?a=1',
            { headers: { 'x-who': 'me' } })) === undefined);
        await cache.put('/made?a=1', new Response('newer'));
        said.push(await (await caches.match('/made?a=1')).text());
        said.push(await cache.delete('/made?a=1'), await cache.delete('/made?a=1'));
        await caches.open('two');
        said.push((await caches.keys()).join('+'), await caches.delete('two'),
                  await caches.delete('two'));
        try {
          const w = new Worker(URL.createObjectURL(new Blob([\`(async () =>
              (await (await caches.match(name + '/data')).text()))()
              .then(postMessage, (e) => postMessage(String(e)))\`])),
              { name: location.origin });
          said.push(await new Promise((done) => { w.onmessage =
              ({ data }) => done(data); }));
        } catch ({ name }) { said.push(name); }
        f.src = location.href.replace('127.0.0.1', 'localhost') + 'stranger';
        return said.join();
      };
      onload = () => test().then((text) => console.log('T caches ' + text),
          (error) => console.log('T caches failed ' + error));</script>`,
    });
    const first = await app.hears('caches ');
    equal(first, 'caches kept,200,text/plain,3,true,201yes,true,newer,true,false,' +
        'one+two,true,false,' +
        (options['no-threads'] ? 'NotSupportedError' : 'kept'), 'caches');
    await app.hears('a stranger sees 0');
    await app.page.reload();  // Another engine.
    await app.hears('caches again one,kept,6', 40000);
    return app;
  },
  // The system takes the GPU away: once, it starts again; at once again, it says so.
  async gpu(name) {
    const app = await App.open(name, { '/': READY }, { init: () => {
      const request = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = async function(...all) {
        return self.device = await request.apply(this, all);
      };
    } });
    if (!options['page-gpu']) return app;  // Else the device is out of reach.
    await app.page.evaluate(() => device.destroy());
    await app.hears('ready', 40000);
    await app.page.evaluate(() => device.destroy());
    await app.until('the report', () => app.page.evaluate(() =>
        [...document.querySelectorAll('#view textarea, #view pre')].some((one) =>
            /WebGPU device lost/.test(one.value ?? one.textContent))));
    return app;
  },
  // One worker for a site's tabs and frames, for as long as there are any.
  async sharedworker(name) {
    const common = `<script>
      const ask = (name = 'one', options) => new Promise((done) => {
        const worker = new SharedWorker('/shared.js', { name, ...options });
        worker.onerror = () => done('error');
        worker.port.onmessage = ({ data }) => done(data);
      });</script>`;
    const app = await App.open(name, {
      '/shared.js': ['text/javascript', `let count = 0;
        onconnect = async ({ ports: [port] }) => {
          const number = ++count;
          port.postMessage(self.name + number + await (await fetch('/data')).text());
        };`],
      '/data': ['text/plain', ' data'],
      '/frame': `${common}<script>ask().then((said) => parent.postMessage(said));</script>`,
      '/second': `${common}${READY}<script>
        ask().then((said) => console.log('T second ' + said));</script>`,
      '/': `<body style="margin:0">${common}
        <a href=/second target=_blank ${BUTTON}>second</a><iframe id=f></iframe>
        ${READY}<script>onload = async () => {
          if (!self.SharedWorker) return console.log('T first none');
          const said = [await ask(), await ask(), await ask('two'),
                        await ask('one', { type: 'module' })];
          f.src = '/frame';
          said.push(await new Promise((done) => onmessage = ({ data }) => done(data)));
          console.log('T first ' + said);
        };</script>` });
    const first = await app.hears('first ');
    if (options['no-threads']) {
      equal(first, 'first none', 'it');
      return app;
    }
    equal(first, 'first one1 data,one2 data,two1 data,error,one3 data', 'it');
    await app.click(50, 20);
    equal(await app.hears('second '), 'second one4 data', 'another tab');
    // It outlives the page that started it, and ends with the last.
    await app.page.locator('#tabs .tab').first().locator('button').last().click();
    await app.rest(1000);
    await app.page.locator('#reload').click();
    equal(await app.hears('second '), 'second one1 data', 'after all have gone');
    return app;
  },
  // Files are kept for as long as the site says, also for another engine.
  async kept(name) {
    const asked = {};
    const count = (make) => (request, response) => {
      const at = request.url;
      asked[at] = (asked[at] ?? 0) + 1;
      make(request, response, asked[at]);
    };
    const app = await App.open(name, {
      '/lasting': count((request, response, n) => {
        response.setHeader('cache-control', 'max-age=3600, immutable');
        response.end(`lasting ${n}`);
      }),
      '/asks': count((request, response) => {
        response.setHeader('etag', '"1"');
        response.setHeader('cache-control', 'no-cache');
        response.statusCode = request.headers['if-none-match'] === '"1"' ? 304 : 200;
        response.end(response.statusCode === 200 ? 'asks' : undefined);
      }),
      '/never': count((request, response, n) => {
        response.setHeader('cache-control', 'no-store');
        response.end(`never ${n}`);
      }),
      '/': `${READY}<script>onload = async () => {
        const get = async (url) => (await fetch(url)).text();
        // At once, so that the later ones wait for the first.
        const all = await Promise.all(Array.from({ length: 50 }, () => get('/lasting')));
        console.log('T kept ' + [new Set(all).size, all[0], await get('/asks'),
            await get('/asks'), await get('/never'), await get('/never')].join());
      };</script>` });
    equal(await app.hears('kept '), 'kept 1,lasting 1,asks,asks,never 1,never 2', 'it');
    equal(JSON.stringify(asked), '{"/lasting":1,"/asks":2,"/never":2}', 'the server');
    await app.page.reload();
    equal(await app.hears('kept ', 40000), 'kept 1,lasting 1,asks,asks,never 3,never 4',
          'another engine');
    return app;
  },
  // Timers run when they are due, also when nothing has been drawn for long; and
  // work that is posted runs at once.
  async timers(name) {
    const app = await App.open(name, { '/': `${READY}<script>
      onload = () => setTimeout(() => {
        let steps = 0, slow = 0;
        const began = performance.now();
        const step = () => { ++steps; setTimeout(step); };
        step();
        const often = () => { ++slow; setTimeout(often, 20); };
        often();
        setTimeout(() => console.log('T timers ' + Math.round(
            steps * 1000 / (performance.now() - began)) + ' ' + slow), 2000);
      }, 6000);</script>` });
    const [, steps, slow] = (await app.hears('timers ', 30000)).split(' ').map(Number);
    if (steps < 120 || slow < 70) throw new Error(`${steps} a second, ${slow} of 100`);
    return app;
  },
  // A page whose timers take longer than they wait is never done. It still has to
  // react, load and draw, and what it throws away has to be collected.
  async busy(name) {
    const app = await App.open(name, {
      '/data': ['text/plain', 'data'],
      '/': `<body style="margin:0"><button id=b ${BUTTON}>0</button><div id=d></div>
        ${READY}<script>
        d.innerHTML = Array.from({ length: 600 }, (_, i) =>
            '<p>Some words ' + i + ' that <b>may wrap</b> and <i>more</i> here</p>').join('');
        let times = 0;
        onload = () => setInterval(() => {
          for (let i = 0; i < 3; ++i) {
            d.style.width = 500 + times++ % 40 * 7 + 'px';
            d.offsetHeight;
          }
          b.style.background = times % 2 ? 'red' : 'blue';
        });
        b.onclick = async () => console.log('T clicked ' +
            await (await fetch('/data')).text() + ' ' + times);</script>` });
    await app.rest(9000);
    let last = 0;
    for (let i = 0; i < 2; ++i) {
      await app.click(50, 20);
      const [, , times] = (await app.hears('clicked data', 10000)).split(' ');
      if (!(times - last > 30)) throw new Error(`laid out ${last}, then ${times} times`);
      last = Number(times);
      await app.rest(2000);
    }
    return app;
  },
  // Files that a page makes and throws away, more of them than there is memory; and
  // the same in a worker.
  // A tab whose page is given up to save memory comes back as it was, and one that
  // would lose something is left alone.
  async putaway(name) {
    const long = '<p style="height:3000px">long</p>';
    const app = await App.open(name, {
      '/': `<title>first</title><a href="/second"
          style="display:block;height:60px">on</a>${READY}`,
      '/second': `<title>second</title>${long}<script>
        onload = () => {
          const loads = sessionStorage.loads = +(sessionStorage.loads ?? 0) + 1;
          if (loads === 1) scrollTo(0, 1234);
          setTimeout(() => console.log('T loaded ' + loads + ' at ' +
              Math.round(scrollY) + ' of ' + history.length), 500);
        };</script>`,
      '/typed': `<title>typed</title><input autofocus ${BUTTON}>
        <script>onload = () => console.log('T ready typed')</script>`,
      '/asks': `<title>asks</title><script>
        addEventListener('beforeunload', (e) => e.preventDefault());
        onload = () => console.log('T ready asks')</script>` });
    const { page } = app;
    const worker = page.workers().find((one) => /engine-worker/.test(one.url()));
    const putAway = async () => {
      return worker.evaluate(() => new Promise((resolve) => {
        const post = self.postMessage;
        self.postMessage = (message, ...rest) => {
          if (message?.type !== 'putAway') return post.call(self, message, ...rest);
          self.postMessage = post;
          resolve(!!message.done);
        };
        dispatchEvent(new MessageEvent('message',
            { data: { type: 'putTabAway', seconds: 0 } }));
      }));
    };
    const open = async (path) => {
      await app.button('New tab').first().click();
      await page.locator('#address').fill(app.url(path));
      await page.locator('#address').press('Enter');
    };
    await app.click(20, 30);
    equal(await app.hears('loaded'), 'loaded 1 at 1234 of 2', 'the page at first');
    equal(await putAway(), false, 'the tab in front');
    await open('/typed');
    await app.hears('ready typed');
    await app.click(50, 30);
    await page.keyboard.type('words');
    await app.rest(300);
    equal(await putAway(), true, 'the first tab');
    await open('/asks');
    await app.hears('ready asks');
    await app.click(200, 200);  // Else it may not ask.
    await app.rest(300);
    equal(await putAway(), false, 'one with words that were typed');
    await page.locator('.tab .select').nth(0).click();
    equal(await app.hears('loaded'), 'loaded 2 at 1234 of 2', 'when it is back');
    equal(await putAway(), false, 'one that asks before it is left');
    await app.button('Back').click();
    await app.hears('ready');
    return app;
  },
  // A document is shown while it arrives, and what it names is fetched meanwhile.
  async arrives(name) {
    let end;
    const app = await App.open(name, {
      '/': `${READY}<a href="/slow" style="display:block;height:60px">on</a>`,
      '/style.css': ['text/css', 'p { height: 100px }'],
      '/slow': (_, reply) => {
        reply.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        reply.write(`<title>slow</title><link rel=stylesheet href=/style.css><p>one</p>
          <script>requestAnimationFrame(() => requestAnimationFrame(() =>
            console.log('T part ' + document.querySelector('p').offsetHeight +
                        ' ' + document.readyState)))</script><p>h`);
        // A letter in two halves.
        reply.write(Buffer.from([0xc3]));
        end = () => reply.end(Buffer.concat([Buffer.from([0xa9]), Buffer.from(
            '</p><script>console.log("T all " + document.querySelectorAll("p")[1]' +
            '.textContent.codePointAt(1))</script>')]));
      },
      '/cut': (request, reply) => {
        reply.writeHead(200, { 'content-type': 'text/html', 'content-length': 9999 });
        reply.write('<script>onload=()=>console.log("T cut "+document.readyState)' +
                    '</script>');
        setTimeout(() => request.socket.destroy(), 300);
      } });
    await app.click(20, 30);
    equal(await app.hears('part '), 'part 100 loading', 'before its end has come');
    end();
    equal(await app.hears('all '), 'all 233', 'a letter that came in halves');
    await app.page.locator('#address').fill(app.url('/cut'));
    await app.page.locator('#address').press('Enter');
    equal(await app.hears('cut '), 'cut complete', 'one that is cut off');
    return app;
  },
  // A source that names its codecs is judged by what the browser plays.
  async sources(name) {
    const app = await App.open(name, { '/': `<video preload=none>
        <source src=/a type="application/dash+xml">
        <source src=/b type='video/webm; codecs="vp9, opus"'></video>${READY}
      <script>onload = () => setTimeout(() => {
        const video = document.querySelector('video');
        console.log('T source ' + video.currentSrc.slice(-2) + ' ' +
                    video.networkState);
      }, 500);</script>` });
    equal(await app.hears('source '), 'source /b 1', 'the one that is taken');
    return app;
  },
  // A PDF lies over its tab, and is part of its history.
  async pdf(name) {
    const parts = ['<</Type/Catalog/Pages 2 0 R>>',
      '<</Type/Pages/Kids[3 0 R 3 0 R]/Count 2>>',
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 300]/Contents 4 0 R' +
          '/Resources<</Font<</F 5 0 R>>>>>>',
      '<</Length 42>>stream\nBT /F 24 Tf 40 200 Td (Words in a PDF) Tj ET  \nendstream',
      '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
    const file = '%PDF-1.4\n' + parts.map((part, i) =>
        `${i + 1} 0 obj${part}endobj\n`).join('') + 'trailer<</Root 1 0 R>>';
    const app = await App.open(name, {
      '/a%20file.pdf': ['application/pdf', file],
      '/': `<title>before</title><a href="/a%20file.pdf"
          style="display:block;height:60px">on</a>${READY}` });
    const { page } = app;
    await app.click(20, 30);
    await app.until('the text of the PDF', async () =>
        /Words in a PDF/.test(await page.locator('#pdf').innerText().catch(() => '')));
    equal(await page.locator('#pdf .bar output').textContent(), '1 of 2', 'its pages');
    equal(await page.title(), 'a file.pdf', 'the title');
    await app.button('Back').click();
    await app.hears('ready');
    equal(await page.locator('#pdf').isHidden(), true, 'whether it is gone');
    await app.button('Forward').click();
    await app.until('it again', () => page.locator('#pdf .textLayer').first().isVisible());
    await app.button('New tab').first().click();
    equal(await page.locator('#pdf').isHidden(), true, 'over another tab');
    return app;
  },
  // What pages are told of their own speed, which some wait for.
  async told(name) {
    const app = await App.open(name, { '/': `<h1>Words</h1>${READY}<script>
      for (const type of ['paint', 'largest-contentful-paint', 'first-input']) {
        new PerformanceObserver((list) => {
          for (const { name } of list.getEntries()) console.log('T ' + type + ' ' + name);
        }).observe({ type, buffered: true });
      }</script>` });
    await app.hears('paint first-contentful-paint');
    await app.hears('largest-contentful-paint');
    await app.click(40, 40);
    await app.hears('first-input pointerdown');
    return app;
  },
  async letgo(name) {
    const make = `
      const make = async () => {
        let made = 0;
        for (let i = 0; i < 300; ++i) {
          made += (await new Response(new Uint8Array(8e6)).blob()).size;
          if (i % 10 === 0) await new Promise((done) => setTimeout(done));
        }
        return made / 1e6;
      };`;
    const app = await App.open(name, {
      '/worker.js': ['text/javascript', `${make}
        make().then(postMessage, (error) => postMessage(String(error)));`],
      '/': `${READY}<script>${make}
        onload = async () => {
          console.log('T page ' + await make().catch(String));
          new Worker('/worker.js').onmessage =
              ({ data }) => console.log('T worker ' + data);
        };</script>` });
    equal(await app.hears('page ', 60000), 'page 2400', 'the page');
    if (!options['no-threads']) {
      equal(await app.hears('worker ', 60000), 'worker 2400', 'the worker');
    }
    return app;
  },
  // What V8 made of a script is kept with it, and only with it.
  async bytecode(name) {
    const js = (body, headers = {}) => (request, reply) => reply.writeHead(200,
        { 'content-type': 'text/javascript', 'cache-control': 'max-age=999', ...headers })
        .end(body);
    const large = Array.from({ length: 3000 }, (_, i) =>
        `function f${i}(a) { return [a, ${i}].map((x) => x + 1); } f${i}(1);`).join('\n');
    const app = await App.open(name, {
      '/large.js': js(`${large}\nself.large = f2999(1).join();`),
      // It says that it is another's, which is for the engine alone to say.
      '/liar.js': js(`${large}\nself.liar = f2999(2).join();`, { 'x-manganese-kept': '1' }),
      '/': `${READY}<script src=/large.js></script><script src=/liar.js></script>
        <script>onload = () => setTimeout(() =>
            console.log('T ran ' + large + ' ' + liar), 2500);</script>` });
    equal(await app.hears('ran '), 'ran 2,3000 3,3000', 'the first time');
    const kept = () => app.page.evaluate(() => new Promise((done) => {
      indexedDB.open('manganese-http').onsuccess = ({ target }) => {
        target.result.transaction('bodies').objectStore('bodies').getAllKeys()
            .onsuccess = (e) => done(e.target.result.filter((key) => / code$/.test(key))
                .map((key) => key.replace(/.*\/(\w+\.js).*/, '$1')).join());
      };
    }));
    await app.until('bytecode', async () => await kept() === 'large.js,liar.js');
    await app.page.reload();
    equal(await app.hears('ran ', 40000), 'ran 2,3000 3,3000', 'from what was kept');
    return app;
  },
  // More downloads in one burst than there was memory for, or files: a worker
  // answers faster than the page reads.
  async flood(name) {
    const app = await App.open(name, {
      '/sw.js': ['text/javascript', `
        addEventListener('install', () => skipWaiting());
        addEventListener('activate', (e) => e.waitUntil(clients.claim()));
        const text = 'x'.repeat(20000);
        addEventListener('fetch', (e) => {
          if (e.request.url.includes('/file')) e.respondWith(new Response(text));
        });`],
      '/file': ['text/plain', 'x'.repeat(20000)],
      '/': `${READY}<script>onload = async () => {
        const workers = navigator.serviceWorker;
        if (${!options['no-threads']}) {
          await workers.register('/sw.js');
          while (!workers.controller) {
            await new Promise((done) => setTimeout(done, 50));
          }
        }
        const all = await Promise.all(Array.from({ length: 2400 }, async (_, i) =>
            (await (await fetch('/file?' + i)).text()).length));
        console.log('T flood ' + all.reduce((a, b) => a + b));
      };</script>` });
    equal(await app.hears('flood ', 60000), 'flood 48000000', 'it');
    return app;
  },
  // A site whose service worker keeps it opens without its server, also in another
  // engine.
  async serviceworker(name) {
    const js = (body) => ['text/javascript', body];
    const app = await App.open(name, {
      '/style.css': ['text/css', 'h1 { color: rgb(1, 2, 3) }'],
      '/direct': ['text/plain', 'direct'],
      '/bad.js': js('throw new Error("bad")'),
      '/sw.js': js(`
        addEventListener('install', (e) => e.waitUntil((async () => {
          const cache = await caches.open('v1');
          await cache.addAll(['/', '/style.css']);
          skipWaiting();
        })()));
        addEventListener('activate', (e) => e.waitUntil(clients.claim()));
        addEventListener('message', (e) => e.source.postMessage('got ' + e.data));
        addEventListener('fetch', (e) => {
          const { pathname } = new URL(e.request.url);
          if (pathname === '/made') {
            e.respondWith(e.request.text().then((text) => new Response(
                e.request.method + ' ' + text, { status: 203 })));
          } else if (pathname === '/fails') {
            e.respondWith(Promise.reject(new Error()));
          } else if (pathname !== '/direct') {
            e.respondWith(caches.match(e.request).then((kept) => kept ?? fetch(e.request)));
          }
        });`),
      '/': `<link rel=stylesheet href=/style.css><h1 id=h>site</h1>${READY}<script>
        const test = async () => {
          const workers = navigator.serviceWorker;
          if (!workers) return 'none';
          if (workers.controller) return 'kept ' + getComputedStyle(h).color;
          const said = [];
          const registration = await workers.register('/sw.js');
          await workers.ready;
          while (!workers.controller) {
            await new Promise((done) => setTimeout(done, 50));
          }
          const reply = new Promise((done) => workers.onmessage = (e) => done(e.data));
          registration.active.postMessage('hello');
          said.push(await reply);
          const made = await fetch('/made', { method: 'POST', body: 'body' });
          said.push(made.status + await made.text());
          said.push(await (await fetch('/direct')).text());
          said.push(await fetch('/fails').catch(({ name }) => name));
          said.push(await workers.register('/bad.js', { scope: '/bad/' }).catch(
              ({ name }) => name));
          said.push((await workers.getRegistrations()).length);
          return said.join();
        };
        onload = () => test().then((text) => console.log('T worker ' + text),
            (error) => console.log('T worker failed ' + error));</script>` });
    const first = await app.hears('worker ');
    if (options['no-threads']) return app;
    equal(first, 'worker got hello,203POST body,direct,TypeError,TypeError,1', 'it');
    app.site.close();
    app.site.closeAllConnections();
    await app.page.locator('#reload').click();
    await app.hears('worker kept rgb(1, 2, 3)');
    await app.page.reload();
    await app.hears('worker kept rgb(1, 2, 3)', 40000);
    return app;
  },
  // The compositor draws the next picture without having heard from the page.
  async animated(name) {
    const gif = Buffer.from('GIF89a', 'latin1');
    const byte = (...all) => Buffer.from(all);
    const frame = (color) => Buffer.concat([
      byte(0x21, 0xf9, 4, 0, 5, 0, 0, 0),            // For 50 ms.
      byte(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0),
      byte(2, 2, color ? 0x4c : 0x44, 1, 0)]);
    const image = Buffer.concat([gif, byte(1, 0, 1, 0, 0x80, 0, 0),
      byte(255, 0, 0, 0, 0, 255),
      byte(0x21, 0xff, 11), Buffer.from('NETSCAPE2.0', 'latin1'), byte(3, 1, 0, 0, 0),
      frame(0), frame(1), byte(0x3b)]);
    const app = await App.open(name, { '/a.gif': ['image/gif', image],
      '/': `<body style="height:3000px">${'<img src=/a.gif width=200 height=200>'.repeat(4)}
      ${READY}<script>let n = 0;
      setInterval(() => { document.title = ++n; }, 50);
      onscroll = () => console.log('T scrolled');</script>` });
    for (let i = 0; i < 8; i++) {
      await app.page.mouse.move(400, 400);
      await app.page.mouse.wheel(0, i % 2 ? -200 : 300);
      await app.rest(300);
    }
    await app.hears('scrolled');
    return app;
  },
  async cursor(name) {
    const dot = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20">' +
        '<rect width="20" height="20" fill="red"/></svg>';
    const box = (style) => `<div style="height:50px;cursor:${style}"></div>`;
    const app = await App.open(name, { '/': `<body style="margin:0">
      <a href=/ style="display:block;height:50px">link</a>${box('col-resize')}
      <div style="height:50px"><span style="font:40px serif">words</span></div>
      ${box(`url(data:image/svg+xml,${encodeURIComponent(dot)}) 5 6, auto`)}
      ${box('none')}${box('default')}${READY}` });
    const { x, y } = await app.page.locator('#page').boundingBox();
    const shows = async (row, wanted) => {
      await app.page.mouse.move(x + 30, y + row * 50 + 25, { steps: 3 });
      let now;
      await app.until(`cursor ${wanted} but ${now}`, async () => {
        now = await app.page.locator('#page').evaluate(
            (element) => getComputedStyle(element).cursor);
        return wanted.test(now);
      }, 4000);
    };
    await shows(0, /^pointer$/);
    await shows(1, /^col-resize$/);
    await shows(2, /^text$/);
    await shows(3, /^url\("data:image\/png.*\) 5 6, auto$/);
    await shows(4, /^none$/);
    await shows(5, /^default$/);
    await shows(0, /^pointer$/);
    await app.button('New tab').first().click();
    await shows(5, /^default$/);
    return app;
  },
  // Layout makes garbage that only a collection between tasks can free. Others
  // must not be tried for it: there were 15 and more for each layout here.
  async collect(name) {
    const app = await App.open(name, { '/': `<div id=d></div>${READY}<script>
      addEventListener('load', async () => {
        d.innerHTML = '<div><b>Some</b> words <i>that may wrap</i></div>'.repeat(400);
        await new Promise((done) => setTimeout(done, 2500));
        for (let i = 0; i < 100; ++i) {
          d.style.width = 100 + i + 'px';
          d.offsetHeight;
          if (i % 10 === 0) await new Promise((done) => setTimeout(done));
        }
        console.log('T laid out');
      });</script>` });
    await app.page.click('#settings-button');
    await app.page.click('#tab-developer');
    await app.page.click('#timing-start');
    await app.hears('laid out');
    await app.page.click('text=Stop and show');
    const report = app.page.locator('textarea[aria-label="Timing report"]');
    await report.waitFor();
    const count = Number(/^collect.*?(\d+)$/m.exec(await report.inputValue())[1]);
    if (count > 40) throw new Error(`${count} collections for 100 layouts`);
    // The compositor's thread has its own part, with the frames.
    if (options['compositor-thread'] &&
        !/compositor's thread\nFrames: \d+/.test(await report.inputValue())) {
      throw new Error('nothing of the compositor in the report');
    }
    if (!/The app's page/.test(await report.inputValue())) {
      throw new Error('nothing of the page in the report');
    }
    return app;
  },
  // A first visit to the published site: nothing starts until this is answered.
  async welcome() {
    const site = createServer((request, reply) => {
      const file = request.url.split('?')[0].slice(1) || 'index.html';
      try {
        let body = readFileSync(path.join(ROOT, 'shell', file));
        if (file === 'index.html') {
          body = String(body).replace('data-site="relay"', 'data-site="static"');
        }
        const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
        reply.writeHead(200, { 'content-type': type[path.extname(file)] ?? '' }).end(body);
      } catch {
        reply.writeHead(404).end();
      }
    });
    const port = await listen(site);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.click('#welcome-public', { trial: true, timeout: 8000 });
      await page.click('#welcome-own', { trial: true, timeout: 8000 });
    } finally {
      await browser.close();
      site.close();
    }
  },
  // Safari has no prompt of its own, so the steps are shown; Chromium's is used.
  async install() {
    const port = await freePort();
    const relay = spawn('node', [path.join(ROOT, 'relay/relay.mjs')], {
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) }, stdio: 'ignore' });
    await new Promise((resolve) => setTimeout(resolve, 700));
    const browser = await chromium.launch();
    const visit = async (context, init) => {
      const page = await (await browser.newContext(context)).newPage();
      await page.addInitScript(init);
      await page.goto(`http://127.0.0.1:${port}/`);
      return page;
    };
    const iPad = { hasTouch: true, viewport: { width: 1024, height: 768 },
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 ' +
          '(KHTML, like Gecko) Version/26.0 Safari/605.1.15' };
    const touches = () => Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
    const settings = async (page) => {
      await page.click('#settings-button');
      await page.locator('#settings[open]').waitFor();
    };
    try {
      let page = await visit(iPad, touches);
      const dialog = page.locator('pwa-install .install-dialog.available.how-to');
      for (let i = 0; i < 2; ++i) {
        equal(await dialog.count(), 0, 'dialogs before they are asked for');
        await settings(page);
        await page.click('#install');
        await dialog.getByText('Press "Add to Home Screen"').waitFor();
        await page.waitForTimeout(700);
        if (options.shots) {
          mkdirSync(options.shots, { recursive: true });
          await page.screenshot({ path: path.join(options.shots, 'install.png') });
        }
        await page.locator('pwa-install .close').click();
        await page.waitForTimeout(700);
      }
      page = await visit(iPad, () => {
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
        navigator.standalone = true;
      });
      await settings(page);
      equal(await page.locator('#install').isVisible(), false, 'offered when installed');

      page = await visit({}, () => {});
      await settings(page);
      equal(await page.locator('#install').isVisible(), false, 'offered without a prompt');
      await page.evaluate(() => {
        const event = new Event('beforeinstallprompt', { cancelable: true });
        event.prompt = async () => { window.prompted = true; };
        dispatchEvent(event);
      });
      await page.click('#install');
      equal(await page.evaluate(() => [window.prompted, !!document.querySelector('pwa-install'),
                                       document.getElementById('install-row').hidden]),
            [true, false, true], 'prompt');
    } finally {
      await browser.close();
      relay.kill();
    }
  },
  // Asked for after a click, allowed in the app and by its browser, shown, and
  // clicked, which the page hears of; and the same of a service worker.
  async notifications(name) {
    const sw = `addEventListener('install', () => skipWaiting());
      addEventListener('notificationclick', (event) => {
        event.notification.close();
        event.waitUntil(clients.openWindow('/opened?' + event.action +
                                           event.notification.data.n));
      });`;
    const app = await App.open(name, {
      '/': `<body style="margin:0"><button id=b ${BUTTON}>Ask</button>${READY}<script>
        const say = (...words) => console.log('T ' + words.join(' '));
        say('at first', Notification.permission);
        Notification.requestPermission().then((now) => say('unasked', now));
        b.onclick = async () => {
          say('asked', await Notification.requestPermission());
          const one = new Notification('From the page', { body: 'Words', tag: 'a' });
          for (const type of ['show', 'click', 'close', 'error']) {
            one.addEventListener(type, () => say('page', type));
          }
          b.onclick = () => one.close();
        };
        async function worker() {
          await navigator.serviceWorker.register('/sw.js');
          const to = await navigator.serviceWorker.ready;
          await to.showNotification('From the worker', { tag: 'b', data: { n: 5 },
            actions: [{ action: 'x', title: 'X' }, { action: 'y', title: 'Y' }] });
          const [{ title, data }] = await to.getNotifications({ tag: 'b' });
          say('worker', title, data.n);
        }
        addEventListener('message', worker);
        addEventListener('keydown', () => worker().catch((e) => say('failed', e)));
        </script>`,
      '/opened': `<script>console.log('T opened ' + location.search)</script>`,
      '/sw.js': ['text/javascript', sw],
    }, { context: { permissions: ['notifications'] },
         // Playwright's smaller browser without windows has no notifications.
         channel: 'chromium' });
    await app.hears('at first default');
    await app.hears('unasked default');
    await app.click(50, 30);
    await app.page.click('dialog.ask button[value=ok]');
    await app.hears('asked granted');
    await app.hears('page show');
    // What the host shows, and a click on it. A real one cannot be made here.
    const shown = () => app.page.evaluate(async () =>
      (await (await navigator.serviceWorker.ready).getNotifications())
          .map(({ title, body, actions }) => ({ title, body, actions: actions.length })));
    const from = `127.0.0.1:${app.sitePort}`;
    equal(await shown(), [{ title: 'From the page', body: `Words\n${from}`, actions: 0 }],
          'notifications');
    const [worker] = app.page.context().serviceWorkers();
    const press = (action) => worker.evaluate(async (action) => {
      const [notification] = await registration.getNotifications();
      const event = new NotificationEvent('notificationclick', { notification, action });
      event.waitUntil = () => {};
      dispatchEvent(event);
    }, action);
    await press('');
    await app.hears('page click');
    equal(await shown(), [], 'notifications after a click');
    // Service workers need a thread.
    if (options['no-threads']) return app;
    await app.page.locator('#keys').press('k');
    await app.hears('worker From the worker 5');
    equal(await shown(), [{ title: 'From the worker', body: from, actions: 2 }],
          'notifications of the worker');
    await press('1');
    await app.hears('opened ?y5');
    return app;
  },
  // A pinch over the toolbar and the like, which would zoom the app itself.
  async zoom(name) {
    const app = await App.open(name, { '/': READY }, {
      context: { hasTouch: true },
      init: () => {
        Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
      } });
    const stopped = await app.page.evaluate(() => {
      const goes = (on, event) => document.querySelector(on).dispatchEvent(event);
      const options = { bubbles: true, cancelable: true };
      return ['#toolbar', '#page'].flatMap((on) => [
        goes(on, new Event('gesturestart', options)),
        goes(on, new WheelEvent('wheel', { ...options, ctrlKey: true, deltaY: 9 })),
      ]).concat(goes('#toolbar', new WheelEvent('wheel', { ...options, deltaY: 9 })));
    });
    equal(stopped, [false, false, false, false, true], 'whether each goes on');
    equal(await app.page.evaluate(() =>
      /maximum-scale=1/.test(document.querySelector('meta[name=viewport]').content)),
          true, 'the limit of the viewport');
    return app;
  },
  // WebGL, and canvases that a worker draws on: each is painted, and keeps up.
  async webgl(name) {
    const draw = `
      const draw = (gl, [r, g, b]) => {
        const make = (type, text) => {
          const shader = gl.createShader(type);
          gl.shaderSource(shader, text);
          gl.compileShader(shader);
          return shader;
        };
        const program = gl.createProgram();
        gl.attachShader(program, make(gl.VERTEX_SHADER,
            'attribute vec2 at; void main() { gl_Position = vec4(at, 0, 1); }'));
        gl.attachShader(program, make(gl.FRAGMENT_SHADER,
            'precision mediump float; uniform vec4 color;' +
            'void main() { gl_FragColor = color; }'));
        gl.linkProgram(program);
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]),
                      gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.uniform4f(gl.getUniformLocation(program, 'color'), r, g, b, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const pixel = new Uint8Array(4);
        gl.readPixels(9, 9, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return pixel.join() + ' ' + gl.getError();
      };`;
    const app = await App.open(name, {
      '/worker.js': ['text/javascript', `${draw}
        onmessage = ({ data: [canvas, kind, first, then] }) => {
          const context = canvas.getContext(kind);
          const paint = (color) => kind === '2d'
              ? (context.fillStyle = 'rgb(' + color.map((c) => c * 255) + ')',
                 context.fillRect(0, 0, 100, 100))
              : draw(context, color);
          paint(first);
          setTimeout(() => { paint(then); postMessage(kind); }, 300);
        };`],
      '/': `<body style="margin:0"><style>canvas{display:block;float:left}</style>
        ${'<canvas width=100 height=100></canvas>'.repeat(4)}${READY}<script>${draw}
        onload = () => {
          const all = document.querySelectorAll('canvas');
          const one = all[0].getContext('webgl'), two = all[1].getContext('webgl2');
          console.log('T one ' + draw(one, [1, 0, 0]));
          requestAnimationFrame(() => requestAnimationFrame(() => {
            console.log('T again ' + draw(one, [0, 1, 0]));
            console.log('T two ' + draw(two, [0, 0, 1]));
          }));
          if (${!!options['no-threads']}) return;
          const hand = (canvas, ...how) => {
            const worker = new Worker('/worker.js');
            worker.onmessage = ({ data }) => console.log('T worker ' + data);
            canvas = canvas.transferControlToOffscreen();
            worker.postMessage([canvas, ...how], [canvas]);
          };
          hand(all[2], '2d', [1, 1, 0], [1, 0, 1]);
          hand(all[3], 'webgl', [1, 1, 0], [0, 1, 1]);
        };</script>` });
    equal(await app.hears('one '), 'one 255,0,0,255 0', 'WebGL 1');
    equal(await app.hears('again '), 'again 0,255,0,255 0', 'its second frame');
    equal(await app.hears('two '), 'two 0,0,255,255 0', 'WebGL 2');
    const wanted = ['0,255,0', '0,0,255'];
    if (!options['no-threads']) {
      await app.hears('worker 2d');
      await app.hears('worker webgl');
      wanted.push('255,0,255', '0,255,255');
    }
    let seen;
    await app.until('right colors', async () => {
      const box = await app.page.locator('#page').boundingBox();
      const shot = await app.page.screenshot();
      seen = await app.page.evaluate(async ([png, x, y, count]) => {
        const image = await createImageBitmap(
            await (await fetch('data:image/png;base64,' + png)).blob());
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
        context.drawImage(image, 0, 0);
        return Array.from({ length: count }, (_, i) => context.getImageData(
            x + 50 + 100 * i, y + 50, 1, 1).data.slice(0, 3).join());
      }, [shot.toString('base64'), box.x, box.y, wanted.length]);
      return seen.join(' ') === wanted.join(' ');
    }, 8000).catch(() => {});
    equal(seen, wanted, 'what is seen');
    return app;
  },
  // Packed as most sites do. It is only asked for with TLS, but always unpacked.
  async brotli(name) {
    const text = 'packed as most sites do, '.repeat(40000);
    const packed = brotliCompressSync(text);
    const send = (bytes) => (_, reply) => {
      reply.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'br' });
      // In two pieces, the first a single byte.
      reply.write(bytes.subarray(0, 1));
      setTimeout(() => reply.end(bytes.subarray(1)), 50);
    };
    const app = await App.open(name, {
      '/good': send(packed),
      '/cut': send(packed.subarray(0, packed.length >> 1)),
      '/': `${READY}<script>onload = async () => {
        const text = await (await fetch('/good')).text();
        console.log('T good ' + text.length + ' ' + text.slice(-5));
        console.log('T cut ' + await fetch('/cut').then((r) => r.text())
            .then(() => 'taken', (error) => error.name));
      };</script>` });
    equal(await app.hears('good '), `good ${text.length} ${text.slice(-5)}`, 'the text');
    equal(await app.hears('cut '), 'cut TypeError', 'half of it');
    return app;
  },
  async decode(name) {
    const app = await App.open(name, { '/': `<canvas id=c></canvas>${READY}<script>
      addEventListener('load', async () => {
        const image = new Image();
        image.src = c.toDataURL();
        await image.decode();
        document.body.append(image);
        const bad = new Image();
        bad.src = 'data:image/png;base64,AAAA';
        const error = await bad.decode().catch((e) => e.name);
        console.log('T decoded ' + image.width + ' ' + error);
      });</script>` }, { hash: options.compositor ? '' : '&compositor=1' });
    await app.hears('decoded 300 EncodingError');
    await app.rest(500);
    return app;
  },
};

const unknown = positionals.filter((name) => !(name in checks));
if (unknown.length) {
  console.error(`No check ${unknown.join(', ')}; there are ${Object.keys(checks).join(', ')}`);
  process.exit(2);
}
let failed = 0;
for (const name of positionals.length ? positionals : Object.keys(checks)) {
  const began = Date.now();
  let app, problem;
  const open = App.open;
  App.open = async (...args) => (app = await open.apply(App, args));
  try {
    await checks[name](name);
    if (app?.problems.length) problem = app.problems[0];
  } catch (error) {
    problem = error.message.split('\n')[0];
  }
  App.open = open;
  await app?.close();
  if (problem) ++failed;
  console.log(`${name}: ${problem ? `FAILED  ${problem}` : 'ok'}  ` +
              `${((Date.now() - began) / 1000).toFixed(1)} s`);
}
process.exit(failed ? 1 : 0);
