// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Produces the files GN would generate (*.css.js, Images.js, locales.js,
// en-US.json) inside the scratch copy of devtools-frontend.
// Usage: node generate.mjs <work src dir> <out dir>

import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const [work, out] = process.argv.slice(2).map(p => path.resolve(p));
const fe = path.join(work, 'front_end');
const load = rel => import(path.join(work, rel));

const {codeForFile} = await load('scripts/build/generate_css_js_files.js');
let cssCount = 0;
for await (const file of fs.glob('**/*.css', {cwd: fe})) {
  const source = path.join(fe, file);
  const code = await codeForFile({
    fileName: path.basename(file),
    input: await fs.readFile(source, 'utf8'),
    isDebug: false,
    buildTimestamp: '1798761600',
  });
  await fs.writeFile(source + '.js', code);
  cssCount++;
}

// Images: same lists as the GN build.
const gni = await fs.readFile(path.join(work, 'config/gni/devtools_image_files.gni'), 'utf8');
const list = name => {
  const from = gni.indexOf(name + ' = [');
  return [...gni.slice(from, gni.indexOf(']', from)).matchAll(/"([^"]+)"/g)].map(m => path.basename(m[1]));
};
const bitmaps = list('devtools_image_files');
const svgs = list('devtools_svg_sources');
const {optimizeSvg, generateImagesJsContent} = await load('scripts/build/optimize_images.js');
await fs.mkdir(path.join(out, 'Images'), {recursive: true});
for (const svg of svgs) {
  const source = path.join(fe, 'Images/src', svg);
  await fs.writeFile(path.join(out, 'Images', svg), optimizeSvg(await fs.readFile(source, 'utf8'), source));
}
// Bitmaps used only by dropped features (sensors, device mode, AI, badges) are left out.
const dropped = /^(accelerometer|gemini|gdp-logo|chrome(Left|Middle|Right)|cssoverview|nodeIcon)/;
for (const image of bitmaps) {
  if (!dropped.test(image)) {
    await fs.copyFile(path.join(fe, 'Images', image), path.join(out, 'Images', image));
  }
}
await fs.writeFile(path.join(fe, 'Images/Images.js'), generateImagesJsContent(bitmaps, svgs));

// Strings: en-US only.
execFileSync(
    process.execPath,
    [
      path.join(fe, 'core/i18n/generate-locales-js.js'), '--target-gen-dir', path.join(fe, 'core/i18n'),
      '--remote-locales', '--bundled-locales', 'en-US', '--default-locale', 'en-US',
      '--remote-fetch-pattern', './locales/@LOCALE@.json', '--local-fetch-pattern', './locales/@LOCALE@.json',
    ],
    {stdio: 'inherit'});
const strings = path.join(work, 'strings');
await fs.mkdir(strings, {recursive: true});
execFileSync(
    process.execPath,
    [path.join(fe, 'core/i18n/collect-ui-strings.js'), '--input-directories', fe, '--output-directory', strings],
    {stdio: 'inherit'});
await fs.mkdir(path.join(out, 'core/i18n/locales'), {recursive: true});
await fs.writeFile(
    path.join(out, 'core/i18n/locales/en-US.json'),
    JSON.stringify(JSON.parse(await fs.readFile(path.join(strings, 'en-US.json'), 'utf8'))));
// The AI assistance "skills" are prompt texts generated from Markdown. AI features
// are off, so ship empty ones.
const skills = path.join(fe, 'models/ai_assistance/skills');
const registry = await fs.readFile(path.join(skills, 'SkillRegistry.ts'), 'utf8');
for (const [, name] of registry.matchAll(/from '\.\/([\w-]+\.skill\.js)'/g)) {
  await fs.writeFile(
      path.join(skills, name), "export const skill = {name: '', description: '', instructions: '', allowedTools: []};\n");
}
console.log(`generated ${cssCount} css.js, ${svgs.length} svg`);
