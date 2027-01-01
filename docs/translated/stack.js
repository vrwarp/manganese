// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// How deep calls can go here, for the crash report. Safari gives a Worker far
// less stack than others do, and does not say how much.

// (func $f (param i32 i32 i32) (result i32) (local i32 i32 i32 i32 i32) ...)
// calls itself for ever and counts how often. "n" returns that.
const WASM = 'AGFzbQEAAAABDAJgA39/fwF/YAABfwMDAgABBgsCfwFBAAt/AUEACwcJAgFmAAABbgABClMC' +
    'QgEFfyMAQQFqJAAgAEEDbCEDIAEgA3MhBCACIARqIQUgBSADbCEGIAYgBCAFEAAhByADIARq' +
    'IAUgBmpqIAcgAGpqCw4BAX8jACEAQQAkACAACw==';

function recursion() {
  const { f, n } = new WebAssembly.Instance(new WebAssembly.Module(
      Uint8Array.from(atob(WASM), (c) => c.charCodeAt(0)))).exports;
  return () => {
    try { f(1, 2, 3); } catch {}
    return n();
  };
}

// Levels of calls of a small WebAssembly function that fit from here.
export const stackDepth = () => recursion()();

// Levels of calls that fit from here: of a small JavaScript function, and of a
// WebAssembly one, the first time and once it has run often.
export function measureStack() {
  try {
    let js = 0;
    const down = (a, b) => { ++js; return down(a + 1, b) + b; };
    try { down(1, 2); } catch {}
    const run = recursion();
    const first = run();
    for (let i = 0; i < 20; ++i) run();
    return `js ${js}, wasm ${first} then ${run()}`;
  } catch (error) {
    return error.message;
  }
}

// A long trace, shortened: how many frames, the first and last of them, and the
// functions that occur most.
export function shortenTrace(text) {
  const lines = text.trim().split('\n');
  if (lines.length <= 120) return text.trim();
  const counts = new Map();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  const most = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12)
      .map(([line, count]) => `${count} x ${line.trim()}`);
  return [`${lines.length} lines`, ...lines.slice(0, 50), '...',
          ...lines.slice(-50), 'Most:', ...most].join('\n');
}
