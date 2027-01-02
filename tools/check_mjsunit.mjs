#!/usr/bin/env node
// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Runs V8's own tests in its shell, built for WebAssembly, with its built-in
// functions translated and without, and says where that makes a difference:
//
//   node tools/check_mjsunit.mjs [options] <d8.mjs> <test/mjsunit> [filter ...]
//
//   --jobs N       at once, default 4
//   --every N      only each Nth test, and --offset K to begin elsewhere
//   --timeout S    for each, default 30
//   --out FILE     what each test came to, as JSON
//
// The tests are not in Chromium's small tarball. They have to be of its version
// of V8 (v8/include/v8-version.h):
// https://chromium.googlesource.com/v8/v8/+archive/refs/tags/VERSION/test/mjsunit.tar.gz
//
// Many tests need what this V8 lacks, such as threads, and fail both ways. Only
// a difference counts. Exits with 1 if there is one.

import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values: options, positionals: [shell, tests, ...filters] } = parseArgs({
  allowPositionals: true,
  options: {
    jobs: { type: 'string', default: '4' },
    every: { type: 'string', default: '1' },
    offset: { type: 'string', default: '0' },
    timeout: { type: 'string', default: '30' },
    out: { type: 'string' },
  },
});
if (!shell || !tests) {
  console.error('usage: check_mjsunit.mjs [options] <d8.mjs> <test/mjsunit> [filter ...]');
  process.exit(2);
}
// Helpers, what pages' own WebAssembly is for, which is the browser's, and the
// shell's workers, which wait for ever without threads that were started before.
const LEFT_OUT = /(^|\/)(mjsunit|.*-helper|.*_helper|helpers?|resources|test-async)\.js$|^wasm\/|^sandbox\/|^tools\/|^d8\/d8-worker/;
const names = readdirSync(tests, { recursive: true })
    .filter((name) => name.endsWith('.js') && !LEFT_OUT.test(name) &&
        (!filters.length || filters.some((filter) => name.includes(filter))))
    .sort().filter((_, i) => i % options.every === Number(options.offset));

// As in runtime.cc. Without these, marking goes on in tasks that do not know what
// the stack held, and some tests crash now and then.
const ENGINE = ['--single-threaded', '--no-incremental-marking',
  '--no-idle-gc-on-context-disposal', '--no-memory-reducer'];
// The shell's file only has a function that makes one.
const START = 'import(process.argv[1]).then(({ default: make }) => ' +
    'make({ arguments: process.argv.slice(2) }))';
function start(args, translated) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--stack-size=3900', '--input-type=module',
      '-e', START, '--', path.resolve(shell), ...ENGINE, ...args], {
      cwd: path.resolve(tests, '../..'), stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, MANGANESE_TRANSLATED: translated ? '1' : '' } });
    let said = '', late = false;
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (data) => { if (said.length < 4000) said += data; });
    }
    const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); },
                             options.timeout * 1000);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ result: late ? 'timeout' : signal ?? (code ? `exit ${code}` : 'pass'),
                said });
    });
  });
}

function run(name, translated) {
  const file = path.join(tests, name);
  const source = readFileSync(file, 'utf8');
  const flags = [...source.matchAll(/^\/\/ Flags:(.*)$/gm)]
      .flatMap(([, text]) => text.trim().split(/\s+/)).filter(Boolean);
  const files = [...source.matchAll(/^\/\/ Files:(.*)$/gm)]
      .flatMap(([, text]) => text.trim().split(/\s+/)).filter(Boolean)
      .map((one) => path.resolve(tests, '../..', one));
  const module = /^\/\/ MODULE$/m.test(source) ? ['--module'] : [];
  return start(['--test', ...flags, ...files, path.resolve(tests, 'mjsunit.js'),
                ...module, path.resolve(file)], translated);
}

// Whether tests can pass and fail here at all.
for (const translated of [false, true]) {
  const good = await start(['-e', 'print("here", [3, 1].map((x) => x / 2))'], translated);
  const bad = await start(['-e', 'throw new Error("on purpose")'], translated);
  if (good.result !== 'pass' || !good.said.includes('here 1.5,0.5') ||
      bad.result === 'pass' || !bad.said.includes('on purpose')) {
    console.error(`The shell does not work: ${good.result} ${good.said}\n${bad.result} ${bad.said}`);
    process.exit(2);
  }
}

const results = {}, different = [];
let next = 0, done = 0;
const counts = { both: 0, neither: 0 };
await Promise.all(Array.from({ length: Number(options.jobs) }, async () => {
  while (next < names.length) {
    const name = names[next++];
    const off = await run(name, false);
    let on = await run(name, true);
    // Once more, as some depend on time or on garbage collection.
    if (on.result !== off.result) on = await run(name, true);
    results[name] = [off.result, on.result];
    if (on.result !== off.result) {
      different.push(name);
      console.log(`DIFFERENT ${name}: ${off.result}, translated ${on.result}\n` +
          (on.result === 'pass' ? off : on).said.split('\n').slice(0, 6)
              .map((line) => `    ${line.slice(0, 200)}`).join('\n'));
    } else {
      ++counts[off.result === 'pass' ? 'both' : 'neither'];
    }
    if (++done % 100 === 0) console.log(`${done} of ${names.length}`);
  }
}));
if (options.out) writeFileSync(options.out, JSON.stringify(results, null, 1));
console.log(`${names.length} tests: ${counts.both} pass both ways, ${counts.neither} ` +
    `fail both ways, ${different.length} differ`);
process.exitCode = different.length ? 1 : 0;
