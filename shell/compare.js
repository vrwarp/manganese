// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Small jobs, each mostly one part of a browser, so that two browsers can be
// compared part by part. Each is done again and again for a while: the first
// time tells how slow new code is, and the later ones how fast it gets.

const stage = document.getElementById('stage');
const ROWS = 400;
const LONG = 700;  // Milliseconds for each job.
const rows = Array.from({ length: ROWS }, (_, i) =>
    `<div class="row r${i % 7}" data-i="${i}"><span>Item ${i}</span> ` +
    `<b>of ${ROWS}</b> <i>some words that may wrap when it is narrow</i></div>`)
    .join('');
let turn = 0;
let keep;  // So that nothing is left out as useless.

// What a script that does little asks of the browser's own code.
const native = {
  'parse HTML': {
    run() { stage.innerHTML = rows; },
  },
  'style': {
    before() { stage.innerHTML = rows; },
    run() {
      stage.className = ++turn % 2 ? 'on' : '';
      keep = getComputedStyle(stage.lastChild).color;
    },
  },
  'layout': {
    before() { stage.innerHTML = rows; },
    run() {
      stage.style.width = `${300 + ++turn % 200}px`;
      keep = stage.offsetHeight;
    },
  },
  // The same without text, and then text alone, in one block.
  'layout of boxes': {
    before() {
      stage.innerHTML = '<div style="padding:1px"><div style="height:9px"></div></div>'
          .repeat(ROWS);
    },
    run() {
      stage.style.width = `${300 + ++turn % 200}px`;
      keep = stage.offsetHeight;
    },
  },
  'layout of text': {
    before() { stage.textContent = 'some words that wrap '.repeat(ROWS); },
    run() {
      stage.style.width = `${300 + ++turn % 200}px`;
      keep = stage.offsetHeight;
    },
  },
  // Whether it gets faster when it goes on for longer.
  'layout for 4 s': {
    long: 4000,
    before() { stage.innerHTML = rows; },
    run() {
      stage.style.width = `${300 + ++turn % 200}px`;
      keep = stage.offsetHeight;
    },
  },
  'build DOM': {
    run() {
      const all = document.createDocumentFragment();
      for (let i = 0; i < ROWS; ++i) {
        const row = document.createElement('div');
        row.setAttribute('class', 'row');
        row.append(document.createElement('span'), 'words');
        all.append(row);
      }
      stage.replaceChildren(all);
    },
  },
  'compile script': {
    run() {
      ++turn;
      let source = '';
      for (let i = 0; i < 150; ++i) {
        source += `function f${i}(a, b) { const c = { a, b, n: ${turn + i} };` +
            ` for (const k in c) { if (c[k] > ${i}) return k + b; } return [a, ...b]; }`;
      }
      keep = new Function(source + 'return [' + Array.from({ length: 150 },
          (_, i) => `f${i}(1, [${i}])`).join() + ']');
      keep();
    },
  },
  'JSON': {
    before() {
      this.text = JSON.stringify(Array.from({ length: 3000 },
          (_, i) => ({ id: i, name: `n${i}`, tags: ['a', 'b'], on: i % 2 === 0 })));
    },
    run() { keep = JSON.stringify(JSON.parse(this.text)).length; },
  },
};
// What is script and little else.
const script = {
  'numbers': {
    run() {
      let x = 1;
      for (let i = 0; i < 300000; ++i) x = (x * 31 + i) | 0;
      keep = x;
    },
  },
  'objects': {
    run() {
      const list = [];
      for (let i = 0; i < 20000; ++i) list.push({ i, next: list[i >> 1] });
      let total = 0;
      for (const one of list) total += one.next ? one.next.i : 0;
      keep = total;
    },
  },
  'strings and maps': {
    run() {
      const map = new Map();
      for (let i = 0; i < 6000; ++i) {
        const key = `k${i % 500}`;
        map.set(key, (map.get(key) ?? 0) + key.length);
      }
      keep = [...map.keys()].join().split(',').length;
    },
  },
};

const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];
const rest = () => new Promise((resolve) => setTimeout(resolve, 30));

async function measure(name, job) {
  await rest();
  job.before?.();
  await rest();
  const times = [];
  // The timing report tells the jobs apart by these, as it does Speedometer's.
  performance.mark(`${name}.-start`);
  // Several to a look, as a clock may be coarse; the first alone.
  const began = performance.now();
  job.run();
  times.push(performance.now() - began);
  const batch = Math.max(1, Math.ceil(12 / Math.max(times[0], .5)));
  const later = [];
  while (performance.now() - began < (job.long ?? LONG)) {
    const start = performance.now();
    for (let i = 0; i < batch; ++i) job.run();
    later.push((performance.now() - start) / batch);
    // As pages do: a browser may be able to tidy up only between tasks.
    await new Promise((resolve) => setTimeout(resolve));
  }
  performance.mark(`${name}.-sync-end`);
  if (!later.length) later.push(times[0]);
  // By the last half it is as fast as it gets here.
  return [times[0], median(later.slice(0, Math.ceil(later.length / 4))),
          median(later.slice(later.length >> 1)), Math.max(...later)];
}

async function waits() {
  const many = async (count, one) => {
    const start = performance.now();
    for (let i = 0; i < count; ++i) await one();
    return (performance.now() - start) / count;
  };
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const timer = () => new Promise((resolve) => setTimeout(resolve, 0));
  const { port1, port2 } = new MessageChannel();
  return {
    // Not in a chain, which browsers slow down on purpose.
    'timer after a frame': await many(30, async () => {
      await frame();
      await rest();
      const start = performance.now();
      await timer();
      waits.total = (waits.total ?? 0) + performance.now() - start;
    }) && waits.total / 30,
    'between frames': await many(60, frame),
    'message': await many(200, () => new Promise((resolve) => {
      port1.onmessage = resolve;
      port2.postMessage(0);
    })),
    'promise (1000)': await many(20, async () => {
      for (let i = 0; i < 1000; ++i) await null;
    }),
  };
}

(async () => {
  const out = document.getElementById('out');
  const lines = [navigator.userAgent,
    `${innerWidth}x${innerHeight} at ${devicePixelRatio}`, '',
    'ms'.padEnd(22) + ['first', 'early', 'later', 'slowest'].map((name) => name.padStart(9)).join('')];
  for (const [kind, jobs] of Object.entries({ native, script })) {
    lines.push(`- ${kind}`);
    for (const [name, job] of Object.entries(jobs)) {
      out.value = `Running: ${name}…`;
      const times = await measure(name, job);
      lines.push(name.padEnd(22) +
                 times.map((time) => time.toFixed(2).padStart(9)).join(''));
    }
  }
  stage.replaceChildren();
  lines.push('- waits');
  for (const [name, time] of Object.entries(await waits())) {
    lines.push(name.padEnd(22) + ''.padStart(18) + time.toFixed(2).padStart(9));
  }
  out.value = lines.join('\n');
  console.log('COMPARED\n' + out.value);
  const copy = document.getElementById('copy');
  copy.disabled = false;
  copy.onclick = async () => {
    out.select();
    try {
      await navigator.clipboard.writeText(out.value);
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Press and hold the text to copy';
    }
  };
})();
