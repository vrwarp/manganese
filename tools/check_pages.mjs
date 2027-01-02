#!/usr/bin/env node
// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Loads the test pages in the engine, inside Chromium, through a local relay.
// Exits 1 if any page crashed, never committed or drew a single color, and 2
// if the run could not be set up. Needs a preinstalled Playwright.
//
//   node tools/check_pages.mjs [options] [page...]
//
//   page...            names to run, matched as substrings; default all
//   --out DIR          default <tmp>/manganese-check
//   --viewport WxH     size of the engine's canvas in CSS pixels, 1024x768
//   --scale N          device pixels per CSS pixel, default 1
//   --timeout S        per page, default 180
//   --quiet S          unchanged this long counts as settled, default 5
//   --reference DIR    native screenshots (home.png, <name>.png) for the sheet
//   --no-gpu           run without WebGPU
//   --compositor       draw through Chromium's compositor
//   --no-translated    with V8's built-in functions in its simulator
//   --no-threads       without shared memory, as where browsers give none
//   --page-gpu         draw from the page, as in Safari
//   --stack N          let only N of the engine's calls nest (calls.js)
//   --fake             replace the engine with testdata/fake_engine.mjs

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { chromium } = createRequire(import.meta.url)('playwright');
const TOOLS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(TOOLS);
const SITE = 'https://vibe-grimoire.vrwarp.com/';
const PAGES = ['home', 'deterministic-ecdsa-identity',
  'gemini-embedding-explorer', 'hand-drawn-timer', 'photo-restoration',
  'pinyin-typography-lab', 'svg-viewer', 'transparent-png-maker',
  'vbs-rome-charades'];
// Without ANGLE on SwiftShader too, a Worker's WebGPU canvas is not composited
// and screenshots come out white.
const GPU_FLAGS = ['--enable-unsafe-webgpu',
  '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan',
  '--use-vulkan=swiftshader', '--use-angle=swiftshader'];

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: path.join(os.tmpdir(), 'manganese-check') },
    viewport: { type: 'string', default: '1024x768' },
    scale: { type: 'string', default: '1' },
    timeout: { type: 'string', default: '180' },
    quiet: { type: 'string', default: '5' },
    reference: { type: 'string' },
    'no-gpu': { type: 'boolean', default: false },
    'page-gpu': { type: 'boolean', default: false },
    stack: { type: 'string' },
    compositor: { type: 'boolean', default: false },
    'no-translated': { type: 'boolean', default: false },
    'no-threads': { type: 'boolean', default: false },
    fake: { type: 'boolean', default: false },
  },
});

function fail(message) {
  console.error(message);
  process.exit(2);
}

const [width, height] = options.viewport.split('x').map(Number);
const scale = Number(options.scale);
const timeout = Number(options.timeout) * 1000;
const quiet = Number(options.quiet) * 1000;
if (!(width > 0 && height > 0 && scale > 0 && timeout > 0 && quiet >= 0)) {
  fail('bad --viewport, --scale, --timeout or --quiet');
}
const names = PAGES.filter((name) => !positionals.length ||
    positionals.some((filter) => name.includes(filter)));
if (!names.length) fail(`no page matches; pages: ${PAGES.join(' ')}`);
if (!options.fake && !existsSync(path.join(ROOT, 'dist', 'manganese.mjs'))) {
  fail('dist/manganese.mjs is not built (use --fake to test without it)');
}
const fake = options.fake &&
    await readFile(path.join(TOOLS, 'testdata', 'fake_engine.mjs'), 'utf8');
await mkdir(options.out, { recursive: true });
const out = (name) => path.join(options.out, name);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  return port;
}

async function startRelay() {
  const port = await freePort();
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1',
                NODE_USE_ENV_PROXY: '1', ALLOW_PRIVATE: '1' };
  delete env.TOKEN;
  const child = spawn(process.execPath, [path.join(ROOT, 'relay', 'relay.mjs')],
                      { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const relay = { child, origin: `http://127.0.0.1:${port}`, log: '' };
  child.stderr.on('data', (data) => { relay.log += data; });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (data) => {
      relay.log += data;
      if (relay.log.includes('manganese:')) resolve();
    });
    child.on('exit', (code) => reject(new Error(
        `relay exited with ${code}: ${relay.log}`)));
  });
  return relay;
}

// Records what the engine's Worker reports, and keeps it reachable.
function watchWorker() {
  const check = window.check = { events: [], frames: 0, lastFrame: 0 };
  const record = (event) => check.events.push(
      { ...event, at: Date.now(), frames: check.frames });
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      check.worker = this;
      this.addEventListener('message', ({ data }) => {
        if (data.type === 'gpu') return;
        if (data.type !== 'frame') return record(data);
        ++check.frames;
        check.lastFrame = data.time;
      });
      this.addEventListener('error', (event) => record(
          { type: 'crash', text: event.message || 'worker failed to load' }));
    }
  };
  // The canvas gets the whole viewport.
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = 'header { display: none !important; }';
    document.head.append(style);
  });
}

// Whether a Worker here can draw with WebGPU into a canvas that screenshots.
async function probeGpu(browser, origin) {
  const page = await browser.newPage();
  await page.route(`${origin}/probe`, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><canvas width="64" height="64"></canvas>',
  }));
  await page.goto(`${origin}/probe`);
  const worker = `onmessage = async ({ data: canvas }) => {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      const device = await adapter.requestDevice();
      const context = canvas.getContext('webgpu');
      context.configure({ device, alphaMode: 'opaque',
                          format: navigator.gpu.getPreferredCanvasFormat() });
      const encoder = device.createCommandEncoder();
      encoder.beginRenderPass({ colorAttachments: [{
        view: context.getCurrentTexture().createView(),
        clearValue: [0, 1, 0, 1], loadOp: 'clear', storeOp: 'store' }] }).end();
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      postMessage(adapter.info.architecture);
    } catch (error) {
      postMessage('error: ' + error.message);
    }
  };`;
  const adapter = await page.evaluate((source) => new Promise((resolve) => {
    const worker = new Worker(URL.createObjectURL(
        new Blob([source], { type: 'text/javascript' })));
    worker.onmessage = ({ data }) => resolve(data);
    const canvas = document.querySelector('canvas').transferControlToOffscreen();
    worker.postMessage(canvas, [canvas]);
  }), worker);
  await sleep(500);
  const shot = await page.locator('canvas').screenshot();
  const [color] = await colorsOf(page, shot);
  await page.close();
  if (adapter.startsWith('error') || color !== '0,255,0') {
    fail(`WebGPU in a Worker does not work here: ${adapter}, drew ${color}`);
  }
  console.log(`WebGPU in a Worker: ${adapter}, canvas screenshots correctly`);
}

// Up to two distinct colors of a PNG.
function colorsOf(page, png) {
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes]));
    const context = new OffscreenCanvas(image.width, image.height)
        .getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const found = [`${data[0]},${data[1]},${data[2]}`];
    for (let i = 4; i < data.length; i += 4) {
      if (data[i] !== data[0] || data[i + 1] !== data[1] ||
          data[i + 2] !== data[2]) {
        found.push(`${data[i]},${data[i + 1]},${data[i + 2]}`);
        break;
      }
    }
    return found;
  }, png.toString('base64'));
}

async function checkPage(browser, checker, origin, name) {
  const url = name === 'home' ? SITE : `${SITE}tools/${name}/index.html`;
  const result = { name, url, title: '', ready: null, commit: null,
                   stable: null, frames: 0, crash: null, problems: [] };
  const context = await browser.newContext(
      { viewport: { width, height }, deviceScaleFactor: scale });
  if (fake) {
    await context.route('**/dist/manganese.mjs', (route) => route.fulfill(
        { contentType: 'text/javascript', body: fake }));
  }
  const page = await context.newPage();
  await page.addInitScript(watchWorker);

  const lines = [];
  const seen = new Set();
  const started = Date.now();
  const log = (text, at = Date.now(), echo) =>
      lines.push({ after: at - started, text, echo });
  const inFlight = new Set();
  const crashed = (text) => { result.crash ??= text; };
  page.on('console', (message) => {
    log(`page ${message.type()}: ${message.text()}`, Date.now(), message.text());
  });
  page.on('pageerror', (error) => {
    log(`page error: ${error.stack}`);
    crashed(error.message);
  });
  page.on('crash', () => crashed('the renderer process crashed'));
  page.on('request', (r) => { if (r.url().endsWith('/fetch')) inFlight.add(r); });
  page.on('requestfinished', (r) => inFlight.delete(r));
  page.on('requestfailed', (r) => {
    inFlight.delete(r);
    log(`request failed: ${r.url()} ${r.failure()?.errorText}`);
  });

  let shot = null;
  let changed = started;
  let committed = null;
  try {
    await page.goto(`${origin}/#url=${encodeURIComponent(url)}&scale=${scale}` +
                    (options.stack ? `&stack=${options.stack}` : '') +
                    (options['page-gpu'] ? '&gpu=page' : '') +
                    (options.compositor ? '&compositor=1' : '') +
                    (options['no-translated'] ? '&translated=0' : '') +
                    (options['no-threads'] ? '&threads=0' : ''),
                    { timeout });
    while (Date.now() - started < timeout && !result.crash) {
      await sleep(500);
      const state = await page.evaluate(() => ({
        events: window.check.events.splice(0), frames: window.check.frames }));
      result.frames = state.frames;
      for (const event of state.events) {
        const after = event.at - started;
        if (event.type === 'ready') {
          result.ready = after;
          log(`engine ready, ${event.gpu ? 'WebGPU' : '2D'}`, event.at);
        } else if (event.type === 'committed' && event.url !== 'about:blank') {
          committed ??= event;
          result.commit ??= after;
          log(`committed ${event.url}`, event.at);
        } else if (event.type === 'title') {
          result.title = event.title;
          log(`title ${event.title}`, event.at);
        } else if (event.type === 'console') {
          seen.add(event.text);
          log(`console ${event.level}: ${event.text}`, event.at);
          if (event.level >= 3 && event.text.startsWith(`${url}: `)) {
            result.problems.push('the document did not load');
          }
        } else if (event.type === 'crash') {
          seen.add(event.text);
          log(`CRASH: ${event.text}`, event.at);
          crashed(event.text);
        }
      }
      // This answers only between the Worker's tasks: a long one means the
      // engine is still working, however still the picture is.
      const busy = !await Promise.race([
        page.workers()[0]?.evaluate(() => true).catch(() => false),
        sleep(1000).then(() => false)]);
      const next = await page.locator('#page').screenshot({ timeout: 30000 })
          .catch((error) => void log(`harness: ${error.message}`));
      if (next && (!shot || !next.equals(shot))) {
        changed = Date.now();
        shot = next;
      }
      const now = Date.now();
      if (!busy && committed && state.frames > committed.frames &&
          !inFlight.size && now - changed >= quiet &&
          now - committed.at >= quiet) {
        // Nothing drawn yet is no picture to settle on: between the pieces of a
        // long script the engine answers, however much there is still to do.
        if ((await colorsOf(checker, shot)).length > 1) {
          result.stable = changed - started;
          break;
        }
        result.late = now - started;
      }
    }
    // A crash leaves whatever was last drawn.
    shot = await page.locator('#page').screenshot({ timeout: 30000 })
        .catch(() => shot);
  } catch (error) {
    crashed(error.message.split('\n')[0]);
    log(`harness: ${error.message}`);
  }
  await context.close();

  if (result.crash) result.problems.push('crashed');
  if (result.commit === null) result.problems.push('never committed');
  if (shot) {
    await writeFile(out(`${name}.png`), shot);
    if ((await colorsOf(checker, shot)).length < 2) {
      result.problems.push('blank canvas');
    }
  } else {
    result.problems.push('no screenshot');
  }
  // The shell repeats the engine's console on the page's; keep one copy.
  await writeFile(out(`${name}.console.txt`), lines
      .filter((line) => line.echo === undefined || !seen.has(line.echo))
      .sort((a, b) => a.after - b.after)
      .map((line) => `${String(line.after).padStart(7)} ms  ${line.text}\n`)
      .join(''));
  return { ...result, shot };
}

const seconds = (ms) => ms === null ? '-' : `${(ms / 1000).toFixed(1)} s`;
const summary = (r) => `${r.problems.length ? `FAIL (${r.problems.join(', ')})`
    : 'ok'}  commit ${seconds(r.commit)}, settled ${seconds(r.stable)}, ` +
    `engine ready ${seconds(r.ready)}, ${r.frames} frames` +
    (r.late ? `, still blank after ${seconds(r.late)}` : '');
const escaped = (text) => String(text).replace(/[&<>]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

async function contactSheet(checker, results) {
  const image = (png, missing) => png
      ? `<img src="data:image/png;base64,${png.toString('base64')}">`
      : `<div>${missing}</div>`;
  const rows = [];
  for (const r of results) {
    const reference = options.reference &&
        await readFile(path.join(options.reference, `${r.name}.png`))
            .catch(() => null);
    rows.push(`<h2>${r.name}: ${escaped(summary(r))}</h2>
        <p>${escaped(r.title)}${r.crash ? ` | ${escaped(r.crash.slice(0, 300))}` : ''}</p>
        <section>${image(r.shot, 'no screenshot')}
        ${image(reference, 'no reference')}</section>`);
  }
  await checker.setViewportSize({ width: 1040, height: 700 });
  await checker.setContent(`<!doctype html><meta charset="utf-8"><style>
      body { margin: 10px; font: 13px sans-serif; background: #ddd; }
      h2 { font-size: 15px; margin: 16px 0 2px; }
      p { margin: 2px 0 4px; }
      section { display: flex; gap: 10px; align-items: flex-start; }
      section > * { width: 505px; border: 1px solid #888; background: #fff; }
      </style><h1>engine (left), reference (right)</h1>${rows.join('')}`);
  await checker.screenshot({ path: out('sheet.png'), fullPage: true });
}

const relay = await startRelay();
let browser;
let status = 2;
try {
  browser = await chromium.launch({
    // The browser only talks to the relay, on loopback.
    // Without its trap handler, a bad memory access in the engine is reported
    // with a stack instead of taking the whole tab down.
    args: ['--no-proxy-server', '--disable-features=WebAssemblyTrapHandler',
      ...(options['no-gpu'] ? [] : GPU_FLAGS)],
  });
  if (!options['no-gpu']) await probeGpu(browser, relay.origin);
  const checker = await browser.newPage();
  const results = [];
  for (const name of names) {
    const result = await checkPage(browser, checker, relay.origin, name);
    console.log(`${name}: ${summary(result)}\n  title: ${result.title}` +
                (result.crash ? `\n  crash: ${result.crash}` : ''));
    results.push(result);
  }
  await contactSheet(checker, results);
  await writeFile(out('results.json'), JSON.stringify(
      results.map(({ shot, ...rest }) => rest), null, 2));
  status = results.some((r) => r.problems.length) ? 1 : 0;
  console.log(`${results.filter((r) => !r.problems.length).length}/` +
              `${results.length} pages ok; output in ${options.out}`);
} finally {
  await browser?.close();
  relay.child.kill();
  await writeFile(out('relay.log'), relay.log);
}
process.exitCode = status;
