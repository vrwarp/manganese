// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The memory report: what holds memory now, as text to send. The engine says what
// it knows of (manganese_memory() in engine.cc). What the GPU holds is counted
// where its device is: gpu-device.js.

import { createReport } from './report.js';

const mb = (bytes) => (bytes / 1048576).toFixed(1).padStart(9);
const line = (name, bytes, more = '') =>
    `${name.padEnd(30)}${mb(bytes)}${more && `   ${more}`}`;

// `screen` is the bytes of one picture of the whole view.
export function describeMemory({ parts, size, gpu, screen, tabs, asleep, about,
                                 pieces, growth = [] }) {
  return [
    about,
    `Tabs: ${tabs}${asleep ? `, ${asleep} asleep` : ''}. Started ${Math.round(performance.now() / 1000)} s ago. ` +
        `Documents: ${parts.contexts}, of which left: ${parts.detached}`,
    // Of the thread that pages run on. What browsers hold for the program itself
    // is not in any number here.
    ...pieces ? [`Parts of the engine loaded when needed: ${pieces.count}, ` +
        `${mb(pieces.bytes).trim()} MB in ${Math.round(pieces.ms)} ms`] : [],
    '',
    `${'MB'.padEnd(36)}now`,
    line('Engine, in all', size, 'never shrinks: this is its peak'),
    line('  in use', parts.malloc),
    line('  free, to be used again', size - parts.malloc),
    'Of what is in use:',
    line('  scripts', parts.script, `of${mb(parts.scriptHeld)} held for them`),
    line('  scripts, outside their heap', parts.scriptOutside),
    line('  pages', parts.page, `of${mb(parts.pageHeld)} held for them`),
    line('  texts and arrays', parts.buffers),
    line('  decoded pictures', parts.decoded + parts.decoders),
    line('  picture files', parts.pictureFiles),
    line('  other files of pages', parts.otherFiles),
    '',
    ...gpu ? [
      line('Graphics', gpu.textures + gpu.buffers, `at most${mb(gpu.most)}`),
      line('  textures', gpu.textures, `${gpu.textureCount} of them`),
      line('  buffers', gpu.buffers, `${gpu.bufferCount} of them`),
      'Of which:',
      line('  tiles of pages', parts.tiles),
      line('  uploaded pictures', parts.uploaded),
      line("  Skia's own, with pictures", parts.skia),
      line('And the screen, about', 3 * screen, 'three pictures of it'),
    ] : ['No GPU is used'],
    ...growth.length ? ['', 'How the engine came to its size:', ...growth] : [],
  ].join('\n');
}

// `own()` is what the GPU holds where the engine's Worker does not have it, and about() says
// what runs the engine.
export function createMemory({ send, about, own, view, countTabs }) {
  const report = createReport('Memory report');
  const growth = [];  // What the engine said, with when.
  return {
    ask() { send('memory'); },
    grew(text) {
      growth.push(`${Math.round(performance.now() / 1000)} s: ` +
                  text.replace('Memory grew from ', ''));
      if (growth.length > 60) growth.shift();
    },
    async show({ json, size, gpu, pieces }) {
      const { width, height } = view();
      report.show(describeMemory({
        growth, pieces, parts: JSON.parse(json), size, gpu: gpu ?? await own(), about: about(),
        screen: width * height * 4, ...countTabs(),
      }));
    },
  };
}
