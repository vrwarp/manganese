#!/usr/bin/env node
// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Runs Speedometer 3.1 in the engine, in headless Chromium, from a copy of it:
//
//   git clone --depth 1 -b release/3.1 https://github.com/WebKit/Speedometer DIR
//   node tools/speedometer.mjs [options] DIR
//
//   --iterations N    default 1
//   --suites A,B      only these
//   --hash TEXT       more for the address, such as stack=40&compositor=1
//   --dist DIR        another build than dist/, on the disk of /tmp
//   --v8-flags=TEXT   for a build that reads globalThis.manganeseV8Flags
//   --counts FILE     what globalThis.simProfile() of the Worker returns, in a
//                     build that has it
//   --tree DIR        another copy of this repository, with its own shell/ and dist/
//   --native          in Chromium itself, without the engine
//   --json FILE       the results
//   --profile FILE    a CPU profile of the Worker (.cpuprofile)
//   --verbose         everything the page says, as it says it
//   --shot FILE       a screenshot of the end
//
// The times of a software GPU and a busy machine are only good for comparing.

import { spawn } from 'node:child_process';
import { cpSync, createReadStream, existsSync, linkSync, mkdtempSync, readFileSync,
  rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    iterations: { type: 'string', default: '1' },
    suites: { type: 'string' },
    hash: { type: 'string', default: '' },
    dist: { type: 'string' },
    tree: { type: 'string' },
    native: { type: 'boolean', default: false },
    json: { type: 'string' },
    profile: { type: 'string' },
    'v8-flags': { type: 'string' },
    counts: { type: 'string' },
    verbose: { type: 'boolean', default: false },
    shot: { type: 'string' },
  },
});
const copy = positionals[0];
if (!copy || !existsSync(path.join(copy, 'resources/main.mjs'))) {
  console.error('usage: speedometer.mjs [options] <copy of Speedometer>');
  process.exit(2);
}
let playwright;
try {
  playwright = createRequire(import.meta.url)('playwright');
} catch {
  playwright = createRequire('/')('playwright');
}

const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript',
  css: 'text/css', json: 'application/json', svg: 'image/svg+xml',
  png: 'image/png', wasm: 'application/wasm' };
// Says the results on the console, which the engine passes on.
const REPORT = `<script type="module">
  const client = globalThis.benchmarkClient;
  const finish = client.didFinishLastIteration;
  client.didFinishLastIteration = function(metrics) {
    finish.call(this, metrics);
    const tests = {};
    for (const m of Object.values(metrics)) {
      if (!m.parent && m.children.length) tests[m.name] = m.mean;
    }
    console.log('T ' + JSON.stringify({ score: metrics.Score.mean,
        geomean: metrics.Geomean.mean, tests }));
  };
  const run = client.didRunTest;
  client.didRunTest = function(suite, test) {
    console.log('S ' + suite.name + ' ' + test.name);
    return run.call(this, suite, test);
  };
  client.handleError = (error) => console.log('T ' + JSON.stringify(
      { error: String(error?.stack ?? error) }));
  client.start();
</script>`;

const site = createServer((request, reply) => {
  const where = path.join(copy, path.normalize(decodeURIComponent(
      new URL(request.url, 'http://x').pathname)));
  const file = where.endsWith('/') ? `${where}index.html` : where;
  if (!existsSync(file) || !statSync(file).isFile()) {
    return reply.writeHead(404).end();
  }
  reply.writeHead(200, { 'content-type':
      TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream' });
  if (path.resolve(file) === path.resolve(copy, 'index.html')) {
    return reply.end(readFileSync(file, 'utf8').replace('</body>',
                                                        `${REPORT}</body>`));
  }
  createReadStream(file).pipe(reply);
});
const listen = (server) => new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const sitePort = await listen(site);
const spare = createServer();
const port = await listen(spare);
await new Promise((resolve) => spare.close(resolve));

const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port),
              ALLOW_PRIVATE: '1' };
delete env.NODE_USE_ENV_PROXY;
// The relay serves what is beside it: another build gets a tree of its own.
const given = options.tree ? path.resolve(options.tree) : ROOT;
let root = given;
if (options.dist || options['v8-flags']) {
  root = mkdtempSync(path.join(tmpdir(), 'speedometer-'));
  cpSync(path.join(ROOT, 'relay'), path.join(root, 'relay'), { recursive: true });
  cpSync(path.join(ROOT, 'shell'), path.join(root, 'shell'), { recursive: true });
  cpSync(path.join(ROOT, 'dist'), path.join(root, 'dist'), { recursive: true,
    filter: (file) => !/manganese\.(mjs|wasm)$/.test(file) });
  for (const file of ['manganese.mjs', 'manganese.wasm']) {
    linkSync(path.join(options.dist ?? path.join(ROOT, 'dist'), file), path.join(root, 'dist', file));
  }
  const worker = path.join(root, 'shell/engine-worker.js');
  writeFileSync(worker, `globalThis.manganeseV8Flags = ` +
      `${JSON.stringify(options['v8-flags'] ?? '')};${readFileSync(worker, 'utf8')}`);
}
const relay = spawn('node', [path.join(root, 'relay/relay.mjs')],
                    { env, stdio: 'ignore' });
await new Promise((resolve) => setTimeout(resolve, 700));
const browser = await playwright.chromium.launch({ args: [
  '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader',
  '--enable-features=Vulkan', '--use-vulkan=swiftshader',
  '--use-angle=swiftshader'] });

const STALLED = 1000 * Number(process.env.STALLED ?? 40);
async function run() {
  const page = await (await browser.newContext(
      { viewport: { width: 1024, height: 860 } })).newPage();
  const errors = [];
  const begun = Date.now();
  let lively = begun;
  let done;
  const result = new Promise((resolve) => { done = resolve; });
  page.on('console', (message) => {
    const text = message.text();
    if (options.verbose && !/Expected length/.test(text)) console.log(((Date.now() - begun) / 1000).toFixed(1), text);
    lively = Date.now();
    if (text.startsWith('T {')) {
      done(JSON.parse(text.slice(2).replace(/\}( \(http[^}]*)$/, '}')));
    } else if (text.startsWith('P ')) {
      console.log(text.slice(2));
    } else if (/FATAL|RangeError|RuntimeError/.test(text)) {
      errors.push(text.slice(0, 300));
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  const query = `?iterationCount=${options.iterations}` +
      (options.suites ? `&suites=${options.suites}` : '');
  const url = `http://127.0.0.1:${sitePort}/${query}`;
  let session;
  if (options.native) {
    await page.goto(url);
  } else {
    await page.goto(`http://127.0.0.1:${port}/#scale=1` +
        (options.hash ? `&${options.hash}` : '') +
        `&url=${encodeURIComponent(url)}`);
    if (options.profile) {
      const worker = page.workers().find((one) => /engine-worker/.test(one.url())) ??
          await page.waitForEvent('worker', (one) => /engine-worker/.test(one.url()));
      session = await workerSession(page, worker);
      await session.send('Profiler.enable');
      await session.send('Profiler.setSamplingInterval', { interval: 1000 });
      await session.send('Profiler.start');
    }
  }
  // The slowest test takes a few seconds; loading the engine, somewhat more.
  const values = await Promise.race([result, (async () => {
    while (Date.now() - lively < STALLED) await page.waitForTimeout(500);
    return { error: `silent for ${STALLED / 1000} s` };
  })()]);
  if (options.shot) await page.screenshot({ path: options.shot });
  values.seconds = (Date.now() - begun) / 1000;
  if (session) {
    const { profile } = await session.send('Profiler.stop');
    writeFileSync(options.profile, JSON.stringify(profile));
  }
  if (options.counts) {
    const worker = page.workers().find((one) => /engine-worker/.test(one.url()));
    writeFileSync(options.counts, await worker.evaluate(() => globalThis.simProfile()));
  }
  return { ...values, errors };
}

// Playwright has no session for a Worker, so this speaks to it through the
// page's.
async function workerSession(page, worker) {
  const parent = await page.context().newCDPSession(page);
  const url = worker.url();
  const attached = new Promise((resolve) => parent.on('Target.attachedToTarget',
      ({ sessionId, targetInfo }) => {
        if (targetInfo.url === url) resolve(sessionId);
      }));
  await parent.send('Target.setAutoAttach',
      { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
  const sessionId = await attached;
  let next = 0;
  const waiting = new Map();
  parent.on('Target.receivedMessageFromTarget', ({ message }) => {
    const { id, result, error } = JSON.parse(message);
    if (!waiting.has(id)) return;
    const [resolve, reject] = waiting.get(id);
    waiting.delete(id);
    if (error) reject(new Error(error.message)); else resolve(result);
  });
  return { send: (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++next;
    waiting.set(id, [resolve, reject]);
    parent.send('Target.sendMessageToTarget',
                { sessionId, message: JSON.stringify({ id, method, params }) });
  }) };
}

let values;
try {
  values = await run();
} finally {
  await browser.close();
  relay.kill();
  site.close();
  site.closeAllConnections();
  if (root !== given) rmSync(root, { recursive: true });
}
if (options.json) writeFileSync(options.json, JSON.stringify(values, null, 1));
for (const [name, ms] of Object.entries(values.tests ?? {})
    .sort((a, b) => b[1] - a[1])) {
  console.log(`${ms.toFixed(1).padStart(9)}  ${name}`);
}
console.log(values.error ?? `score ${values.score.toFixed(3)}, ` +
    `geometric mean ${values.geomean.toFixed(1)} ms, ` +
    `${values.seconds.toFixed(0)} s in all`);
for (const error of values.errors) console.log(`! ${error}`);
process.exitCode = values.error ? 1 : 0;
