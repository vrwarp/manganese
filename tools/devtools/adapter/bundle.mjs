// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Bundles the modules the way scripts/build/esbuild.js does (one ES module per
// devtools_module, other modules external), but only those reachable from the
// manganese entry point, reading the TypeScript sources directly.
// Usage: node bundle.mjs <work src dir> <out dir>

import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';

const [work, out] = process.argv.slice(2).map(p => path.resolve(p));
const fe = path.join(work, 'front_end');
process.env.ESBUILD_BINARY_PATH = path.join(work, 'third_party/esbuild/esbuild');
const esbuild = createRequire(path.join(work, 'package.json'))('esbuild');
const {esbuildPlugin} = await import(path.join(work, 'scripts/build/devtools_plugin.js'));

const externals = new Set(['front_end/Images/Images.js']);
for await (const gn of fs.glob('**/BUILD.gn', {cwd: fe})) {
  const text = await fs.readFile(path.join(fe, gn), 'utf8');
  for (const [, entry] of text.matchAll(/^\s*entrypoint = "([^"$]+)\.ts"/gm)) {
    externals.add(path.posix.join('front_end', path.dirname(gn), entry + '.js'));
  }
}

// Shared files that GN does not list as entry points. Keeping them external
// ships one copy instead of one per importing module (and one instance of
// CodeMirror, as it expects).
externals.add('front_end/generated/protocol.js');
for await (const chunk of fs.glob('third_party/codemirror.next/chunk/*.js', {cwd: fe})) {
  externals.add(path.posix.join('front_end', chunk));
}

// Modules replaced by a stub from adapter/stubs.
const stubs = {
  // Performance panel only, but core startup constructs it, which injects a
  // script into the inspected page.
  'front_end/models/live-metrics/live-metrics.js': 'live-metrics.js',
};

const start = 'front_end/entrypoints/manganese_app/manganese_app.js';
externals.add(start);
const queue = [start];
const seen = new Set(queue);
const enqueue = file => {
  if (externals.has(file) && !seen.has(file)) {
    seen.add(file);
    queue.push(file);
  }
};
const inputs = new Set();
const contents = {};
while (queue.length) {
  const id = queue.shift();
  let source = path.join(work, id);
  if (!existsSync(source)) {
    source = source.replace(/\.js$/, '.ts');
  }
  const outdir = path.dirname(path.join(work, id));
  const plugin = {
    name: 'devtools',
    setup(build) {
      const resolve = esbuildPlugin(outdir, work, work, externals);
      build.onResolve({filter: /.*/}, args => resolve(args));
    },
  };
  const result = await esbuild.build({
    ...(stubs[id] ?
            {stdin: {contents: await fs.readFile(path.join(import.meta.dirname, 'stubs', stubs[id]), 'utf8'), resolveDir: outdir}} :
            {entryPoints: [source]}),
    outfile: path.join(work, id),
    absWorkingDir: work,
    write: false,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['safari18', 'chrome130'],
    minify: true,
    legalComments: 'none',
    charset: 'utf8',
    metafile: true,
    logLevel: 'error',
    tsconfigRaw: {compilerOptions: {experimentalDecorators: true, useDefineForClassFields: true}},
    plugins: [plugin],
  });
  const code = result.outputFiles[0].text;
  const target = path.join(out, path.relative('front_end', id));
  await fs.mkdir(path.dirname(target), {recursive: true});
  await fs.writeFile(target, code);
  for (const input of Object.keys(result.metafile.inputs)) {
    inputs.add(input);
  }
  for (const output of Object.values(result.metafile.outputs)) {
    contents[id] = Object.fromEntries(Object.entries(output.inputs).map(([k, v]) => [k, v.bytesInOutput]));
    for (const imported of output.imports) {
      if (imported.external && imported.path.startsWith('.')) {
        enqueue(path.posix.join(path.posix.dirname(id), imported.path));
      }
    }
  }
  // Workers and other modules referenced with new URL(..., import.meta.url) or
  // import.meta.resolve(...).
  for (const pattern of [/new URL\(["'`](\.[^"'`$]+\.js)["'`],\s*import\.meta\.url\)/g,
                         /import\.meta\.resolve\(["'`](\.[^"'`$]+\.js)["'`]\)/g]) {
    for (const [, ref] of code.matchAll(pattern)) {
      enqueue(path.posix.join(path.posix.dirname(id), ref));
    }
  }
}
await fs.writeFile(
    path.join(work, 'bundle-meta.json'), JSON.stringify({modules: [...seen], inputs: [...inputs], contents}, null, 1));
console.log(`bundled ${seen.size} modules from ${inputs.size} input files`);
