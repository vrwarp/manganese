// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Writes THIRD_PARTY_LICENSES.txt for the third-party code that went into the
// bundle, from each README.chromium and license file.
// Usage: node licenses.mjs <work src dir> <out dir>

import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';

const [work, out] = process.argv.slice(2).map(p => path.resolve(p));
const {inputs} = JSON.parse(await fs.readFile(path.join(work, 'bundle-meta.json'), 'utf8'));
const dirs = new Set();
for (const input of inputs) {
  const parts = input.split('/');
  for (let i = parts.length - 2; i >= 0; i--) {
    if (parts[i] === 'third_party') {
      dirs.add(parts.slice(0, i + 2).join('/'));
    }
  }
}
const own = await fs.readFile(path.join(work, 'LICENSE'), 'utf8');
let text = `==== Chrome DevTools frontend, Chromium protocol definitions (BSD-3-Clause) ====\n${own}\n`;
const table = [];
for (const dir of [...dirs].sort()) {
  const full = path.join(work, dir);
  const read = async name => existsSync(path.join(full, name)) ? await fs.readFile(path.join(full, name), 'utf8') : '';
  const license = (await read('README.chromium')).match(/^License: *(.+)$/m)?.[1] ?? 'UNKNOWN';
  let body = '';
  for (const name of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'package/LICENSE', 'package/LICENSE.md', 'COPYING']) {
    body ||= await read(name);
  }
  table.push(`${dir.replace('front_end/', '')}: ${license}${body ? '' : ' (no license file in tree)'}`);
  text += `\n==== ${dir} (${license}) ====\n${body}\n`;
}
await fs.writeFile(path.join(out, 'THIRD_PARTY_LICENSES.txt'), table.join('\n') + '\n\n' + text);
console.log(table.join('\n'));
