// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Prints raw and gzip sizes of a build.
// Usage: node sizes.mjs <out dir>

import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = path.resolve(process.argv[2]);
const rows = [];
for (const entry of await fs.readdir(dir, {recursive: true, withFileTypes: true})) {
  if (entry.isFile()) {
    const file = path.join(entry.parentPath, entry.name);
    const data = await fs.readFile(file);
    rows.push([path.relative(dir, file), data.length, zlib.gzipSync(data, {level: 9}).length]);
  }
}
rows.sort((a, b) => b[1] - a[1]);
const kb = n => (n / 1024).toFixed(1).padStart(9);
console.log('  raw KiB gzip KiB file');
for (const [name, raw, gz] of rows.filter(r => r[1] >= 50 * 1024)) {
  console.log(kb(raw), kb(gz), name);
}
const sum = (i, list) => list.reduce((s, r) => s + r[i], 0);
for (const ext of ['.js', '.svg', '.json']) {
  const list = rows.filter(r => r[0].endsWith(ext));
  console.log(kb(sum(1, list)), kb(sum(2, list)), `all ${ext} (${list.length} files)`);
}
console.log(kb(sum(1, rows)), kb(sum(2, rows)), `TOTAL (${rows.length} files)`);
