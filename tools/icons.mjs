// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Draws shell/icon.svg into the PNGs that Home Screens want. Run after changing
// it: node tools/icons.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { chromium } = createRequire('/')('playwright');

const shell = new URL('../shell/', import.meta.url).pathname;
const svg = readFileSync(`${shell}icon.svg`, 'utf8');
const browser = await chromium.launch();
for (const size of [180, 192, 512]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block}</style>${svg}`);
  await page.screenshot({ path: `${shell}icon-${size}.png` });
  await page.close();
}
await browser.close();
