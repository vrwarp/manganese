// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What WebAssembly made while running costs here, and how fast it is: the
// numbers that the design of the JavaScript engine's compiler rests on.
//
// The same few ARM instructions run in the simulator's own loop, and as
// WebAssembly in several forms. "ns/i" is the time of one ARM instruction.
// Runs in a Worker of its own, as the engine does.

const inWorker = typeof document === 'undefined';

// ---- A small assembler -----------------------------------------------------

const leb = (n) => {
  const out = [];
  n >>>= 0;
  do {
    out.push((n & 127) | (n > 127 ? 128 : 0));
    n >>>= 7;
  } while (n);
  return out;
};
const sleb = (n) => {
  const out = [];
  n |= 0;
  for (;;) {
    const byte = n & 127;
    n >>= 7;
    if ((n === 0 && !(byte & 64)) || (n === -1 && (byte & 64))) {
      out.push(byte);
      return out;
    }
    out.push(byte | 128);
  }
};
const text = (s) => [...leb(s.length), ...new TextEncoder().encode(s)];
const section = (id, items) => {
  const body = [...leb(items.length)];
  for (const item of items) for (const byte of item) body.push(byte);
  const out = [id, ...leb(body.length)];
  for (const byte of body) out.push(byte);
  return out;
};
const I32 = 0x7F, END = 0x0B, VOID = 0x40, RETURN = 0x0F;
const ADD = 0x6A, SUB = 0x6B, AND = 0x71, XOR = 0x73, SHR = 0x76, SHL = 0x74,
      NE = 0x47, EQZ = 0x45, LT_U = 0x49, GT_S = 0x4A;
const get = (i) => [0x20, ...leb(i)];
const set = (i) => [0x21, ...leb(i)];
const tee = (i) => [0x22, ...leb(i)];
const gget = (i) => [0x23, ...leb(i)];
const gset = (i) => [0x24, ...leb(i)];
const i32 = (n) => [0x41, ...sleb(n)];
const load = (at) => [0x28, 2, ...leb(at)];
const store = (at) => [0x36, 2, ...leb(at)];
const br = (n) => [0x0C, ...leb(n)];
const brIf = (n) => [0x0D, ...leb(n)];
const block = [0x02, VOID], loop = [0x03, VOID], iff = [0x04, VOID];
const call = (n) => [0x10, ...leb(n)];
const callIndirect = (type) => [0x11, ...leb(type), 0];
const tailIndirect = (type) => [0x13, ...leb(type), 0];
const brTable = (targets, other) =>
    [0x0E, ...leb(targets.length), ...targets.flatMap(leb), ...leb(other)];

// The types every module has.
const TYPES = [
  [0x60, 0, 0],                                         // 0: () -> ()
  [0x60, 1, I32, 0],                                    // 1: (entry) -> ()
  [0x60, 1, I32, 1, I32],                               // 2: (i32) -> i32
  [0x60, 5, I32, I32, I32, I32, I32, 2, I32, I32],      // 3: registers passed
];

// functions: [{ type, locals, body, name }]. All import the memory and the table.
function build(functions, globals = 0) {
  const flat = functions.map(({ locals = 0, body }) => {
    const code = [...(locals ? [1, ...leb(locals), I32] : [0]), ...body, END];
    return [...leb(code.length), ...code];
  });
  const bytes = [0, 0x61, 0x73, 0x6D, 1, 0, 0, 0];
  const put = (part) => { for (const byte of part) bytes.push(byte); };
  put(section(1, TYPES));
  put(section(2, [[...text('e'), ...text('m'), 2, 0, 1],
                  [...text('e'), ...text('t'), 1, 0x70, 0, 1]]));
  put(section(3, functions.map(({ type }) => leb(type))));
  if (globals) {
    put(section(6, Array.from({ length: globals }, () => [I32, 1, 0x41, 0, END])));
  }
  put(section(7, functions.flatMap(({ name }, i) =>
      name ? [[...text(name), 0, ...leb(i)]] : [])));
  put(section(10, flat));
  return new Uint8Array(bytes);
}

// ---- What the code under test shares ---------------------------------------

const FAST = Uint8Array.from(atob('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'), (c) => c.charCodeAt(0));
const R = 256;  // Where the guest's registers are, in the memory of ours.
const reg = (i) => R + 4 * i;
const DATA = 0x10000, OTHER = 0x20000, MAP = 0x40000, STACK = 0x8000;
let memory, table, words, imports;
let slots = 8;  // Of the table.
function reset() {
  memory = new WebAssembly.Memory({ initial: 64 });
  table = new WebAssembly.Table({ element: 'anyfunc', initial: 40000 });
  words = new Int32Array(memory.buffer);
  for (let i = 0; i < 65536; ++i) words[DATA / 4 + i % 32768] = i * 2654435761;
  imports = { e: { m: memory, t: table } };
  slots = 8;
}
const make = (functions, globals) => new WebAssembly.Instance(
    new WebAssembly.Module(build(functions, globals)), imports).exports;

const now = () => performance.now();
// Runs `f(n)`, which does n rounds, for a while to warm up, and returns the
// nanoseconds of a round from the best of several measurements. Takes 4 * ms.
function time(f, ms = 150) {
  let n = 64;
  const until = now() + ms;
  for (;;) {
    const start = now();
    f(n);
    const took = now() - start;
    if (took < 8) n *= 2;
    else if (now() > until) break;
  }
  let best = Infinity;
  for (const end = now() + 3 * ms; now() < end;) {
    const start = now();
    f(n);
    best = Math.min(best, (now() - start) * 1e6 / n);
  }
  return best;
}

// ---- The loop: nine instructions -------------------------------------------

// ldr r3,[r0],#4; add r4,r4,r3; eor r4,r4,r4,lsr #3; and r5,r4,#0xff0;
// ldr r6,[r1,r5]; add r4,r4,r6; str r4,[r1,r5]; subs r2,r2,#1; bne
// To keep it in bounds, r0 is taken modulo 64 KB by an address mask in every
// form but the simulator's, whose rounds are bounded.
const LOOP_ARM = [0xE4903004, 0xE0844003, 0xE02441A4, 0xE2045EFF, 0xE7916005,
  0xE0844006, 0xE7814005, 0xE2522001, 0x1AFFFFF6, 0xE12FFF1E];
const LOOP = 9;

function simulator() {
  const exports = new WebAssembly.Instance(new WebAssembly.Module(FAST), {
    wasi_snapshot_preview1: new Proxy({}, { get: () => () => 0 }),
    env: new Proxy({}, { get: () => () => 0 }) }).exports;
  exports._initialize?.();
  const u32 = new Uint32Array(exports.memory.buffer);
  const r = exports.registers() / 4;
  const CODE = 0x200000 / 4;
  return (arm, rounds) => {
    u32.set(arm, CODE);
    return (n) => {
      for (; n > 0; n -= rounds) {
        u32[r] = 0x210000;
        u32[r + 1] = 0x230000;
        u32[r + 2] = Math.min(n, rounds);
        u32[r + 13] = 0x280000;
        u32[r + 14] = 0xFFFFFFFE;
        u32[r + 15] = CODE * 4;
        exports.run();
      }
    };
  };
}

// The body of the loop, with the guest's registers wherever `g` and `s` have
// them: g(i) pushes one, s(i, code) sets one to what code pushes.
const body = (g, s) => [
  ...s(3, [...g(0), ...i32(0xFFFC), AND, ...load(DATA)]),
  ...s(0, [...g(0), ...i32(4), ADD]),
  ...s(4, [...g(4), ...g(3), ADD]),
  ...s(4, [...g(4), ...g(4), ...i32(3), SHR, XOR]),
  ...s(5, [...g(4), ...i32(0xFF0), AND]),
  ...s(6, [...g(1), ...g(5), ADD, ...load(0)]),
  ...s(4, [...g(4), ...g(6), ADD]),
  ...g(1), ...g(5), ADD, ...g(4), ...store(0),
  ...s(2, [...g(2), ...i32(1), SUB]),
];
const inLocals = [(i) => get(i), (i, code) => [...code, ...set(i)]];
const inMemory = [(i) => [...i32(0), ...load(reg(i))],
                  (i, code) => [...i32(0), ...code, ...store(reg(i))]];
const inGlobals = [(i) => gget(i), (i, code) => [...code, ...gset(i)]];
const USED = [0, 1, 2, 3, 4, 5, 6];
const fill = USED.flatMap((i) => [...i32(0), ...load(reg(i)), ...set(i)]);
const spill = USED.flatMap((i) => [...i32(0), ...get(i), ...store(reg(i))]);
const loopFunction = (name = 'f') => ({ type: 0, locals: 7, name, body: [
  ...fill, ...loop, ...body(...inLocals), ...get(2), ...brIf(0), END, ...spill] });

const withRounds = (f) => (n) => {
  words[reg(0) / 4] = 0;
  words[reg(1) / 4] = OTHER;
  words[reg(2) / 4] = n;
  f();
};

function testLoop(say) {
  const sim = simulator();
  const line = (what, ns) => say(`  ${what.padEnd(40)}${(ns / LOOP).toFixed(2).padStart(7)} ns/i`);
  say('A loop of 9 ARM instructions');
  line('simulated (ExecuteFast)', time(sim(LOOP_ARM, 4096)));
  line('registers in locals', time(withRounds(make([loopFunction()]).f)));
  line('registers in globals', time(withRounds((() => {
    const { f } = make([{ type: 0, name: 'f', body: [
      ...USED.flatMap((i) => [...i32(0), ...load(reg(i)), ...gset(i)]), ...loop,
      ...body(...inGlobals), ...gget(2), ...brIf(0), END] }], 7);
    return f;
  })())));
  line('registers in memory', time(withRounds(make([{ type: 0, name: 'f', body: [
    ...loop, ...body(...inMemory), ...i32(0), ...load(reg(2)), ...brIf(0), END] }]).f)));
}

// ---- Calls: a loop that calls a leaf, nine instructions ----------------------

const CALL_ARM = [0xE1A0700E, 0xEB000002, 0xE2522001, 0x1AFFFFFC, 0xE12FFF17,
  0xE92D4800, 0xE28DB004, 0xE5903000, 0xE0844003, 0xE5804004, 0xE8BD8800];
const CALLS = 9;
const BACK = 0x1008;  // The guest's return address.

// push {fp,lr}; add fp,sp,#4; ldr r3,[r0]; add r4,r4,r3; str r4,[r0,#4];
// pop {fp,pc}. Locals from `base`: sp, fp, r0, r4, pc.
const leafBody = (b) => [
  ...get(b), ...i32(8), SUB, ...tee(b), ...get(b + 1), ...store(0),
  ...get(b), ...i32(0), ...load(reg(14)), ...store(4),
  ...get(b), ...i32(4), ADD, ...set(b + 1),
  ...get(b + 3), ...get(b + 2), ...load(0), ADD, ...set(b + 3),
  ...get(b + 2), ...get(b + 3), ...store(4),
  ...get(b), ...load(0), ...set(b + 1),
  ...get(b), ...load(4), ...set(b + 4),
  ...get(b), ...i32(8), ADD, ...set(b),
];
const leafIn = (b) => [[13, b], [11, b + 1], [0, b + 2], [4, b + 3]].flatMap(
    ([r, l]) => [...i32(0), ...load(reg(r)), ...set(l)]);
const leafOut = (b) => [[13, b], [11, b + 1], [4, b + 3]].flatMap(
    ([r, l]) => [...i32(0), ...get(l), ...store(reg(r))]);

// The leaf returns the guest's pc.
const leafNested = { type: 2, locals: 5, name: 'leaf',
                     body: [...leafIn(1), ...leafBody(1), ...leafOut(1), ...get(5)] };
// The leaf goes on at the guest's pc: the map has the slot and the entry for it.
const goOn = (pc, type) => [
  ...get(pc), ...load(MAP + 4), ...get(pc), ...load(MAP), ...tailIndirect(type)];
const leafTail = { type: 1, locals: 5, name: 'leaf',
                   body: [...leafIn(1), ...leafBody(1), ...leafOut(1), ...goOn(5, 1)] };
// The leaf says where to go on, in memory.
const leafBack = { type: 1, locals: 5, name: 'leaf', body: [
  ...leafIn(1), ...leafBody(1), ...leafOut(1),
  ...i32(0), ...get(5), ...store(reg(15))] };

const setLink = [...i32(0), ...i32(BACK), ...store(reg(14))];
// After its call, a caller has to fetch again what the callee may have changed.
const nestedCaller = (leaf, how) => ({ type: 0, locals: 2, name: 'f', body: [
  ...i32(0), ...load(reg(2)), ...set(0), ...loop,
  ...setLink, ...i32(0), ...(how === 'direct' ? call(leaf) : [...i32(leaf), ...callIndirect(2)]),
  ...i32(BACK), NE, ...iff, RETURN, END,
  ...i32(0), ...load(reg(4)), ...set(1),
  ...get(0), ...i32(1), SUB, ...tee(0), ...brIf(0), END] });
// Entry 0 is the start, 1 the return address.
const tailCaller = (leaf, trampoline) => ({ type: 1, name: 'f', locals: 1, body: [
  ...i32(0), ...load(reg(2)), ...set(1),
  ...block, ...block, ...get(0), ...brTable([0], 1), END,
  ...setLink,
  ...(trampoline ? [...i32(0), ...i32(0x1000), ...store(reg(15)), RETURN]
                 : [...i32(0), ...i32(leaf), ...tailIndirect(1)]), END,
  ...i32(0), ...get(1), ...i32(1), SUB, ...tee(1), ...store(reg(2)),
  ...get(1), ...iff, ...setLink,
  ...(trampoline ? [...i32(0), ...i32(0x1000), ...store(reg(15)), RETURN]
                 : [...i32(0), ...i32(leaf), ...tailIndirect(1)]), END,
  ...i32(0), ...i32(0), ...store(reg(15))] });
const driver = { type: 0, name: 'run', locals: 1, body: [
  ...i32(0), ...i32(0x1010), ...store(reg(15)),
  ...loop, ...i32(0), ...load(reg(15)), ...tee(0), ...iff,
  ...get(0), ...load(MAP + 4), ...get(0), ...load(MAP), ...callIndirect(1),
  ...br(1), END, END] };
// Registers as parameters and results: sp, fp, r0, r4, lr -> r4, pc.
const leafPassed = { type: 3, locals: 1, name: 'leaf', body: [
  ...get(0), ...i32(8), SUB, ...tee(0), ...get(1), ...store(0),
  ...get(0), ...get(4), ...store(4), ...get(0), ...i32(4), ADD, ...set(1),
  ...get(3), ...get(2), ...load(0), ADD, ...set(3),
  ...get(2), ...get(3), ...store(4),
  ...get(0), ...load(0), ...set(1), ...get(3), ...get(0), ...load(4)] };
const passingCaller = (leaf) => ({ type: 0, locals: 4, name: 'f', body: [
  ...[[2, 0], [4, 1], [13, 2], [0, 3]].flatMap(
      ([r, l]) => [...i32(0), ...load(reg(r)), ...set(l)]),
  ...loop, ...get(2), ...i32(0), ...get(3), ...get(1), ...i32(BACK),
  ...i32(leaf), ...callIndirect(3), ...i32(BACK), NE, ...iff, RETURN, END,
  ...set(1), ...get(0), ...i32(1), SUB, ...tee(0), ...brIf(0), END,
  ...i32(0), ...get(1), ...store(reg(4))] });

function testCalls(say) {
  const line = (what, ns) => say(`  ${what.padEnd(40)}${(ns / CALLS).toFixed(2).padStart(7)} ns/i` +
      `${ns.toFixed(1).padStart(8)} ns a call`);
  say('A loop that calls and returns, 9 ARM instructions');
  line('simulated (ExecuteFast)', time(simulator()(CALL_ARM, 4096)));
  const prepared = (f) => (n) => {
    words[reg(0) / 4] = DATA;
    words[reg(2) / 4] = n;
    words[reg(13) / 4] = STACK;
    f();
  };
  const place = (f) => { table.set(slots, f); return slots++; };
  const map = (pc, slot, entry) => {
    words[(MAP + pc) / 4] = slot;
    words[(MAP + pc) / 4 + 1] = entry;
  };
  line('nested, direct, one module',
       time(prepared(make([leafNested, nestedCaller(0, 'direct')]).f)));
  {
    const slot = slots++;
    const m = make([leafNested, nestedCaller(slot)]);
    table.set(slot, m.leaf);
    line('nested, by table, one module', time(prepared(m.f)));
  }
  line('nested, by table, two modules',
       time(prepared(make([nestedCaller(place(make([leafNested]).leaf))]).f)));
  line('  and registers passed',
       time(prepared(make([passingCaller(place(make([leafPassed]).leaf))]).f)));
  for (const two of [false, true]) {
    const slot = slots++;
    const m = make(two ? [tailCaller(slot)] : [tailCaller(slot), leafTail]);
    table.set(slot, two ? make([leafTail]).leaf : m.leaf);
    map(BACK, place(m.f), 1);
    line(`tail calls, ${two ? 'two modules' : 'one module'}`,
         time(prepared(() => m.f(0))));
  }
  {
    const m = make([tailCaller(0, true)]);
    map(0x1000, place(make([leafBack]).leaf), 0);
    map(BACK, place(m.f), 1);
    map(0x1010, place(m.f), 0);
    line('trampoline, three modules', time(prepared(make([driver]).run)));
  }
}

// ---- Large functions -------------------------------------------------------

// `n` blocks of the loop's body behind a dispatch by number, as code with jumps
// that do not nest gets, of which the first few take turns.
function dispatcher(n) {
  const out = [...fill, ...loop];
  for (let i = 0; i < n; ++i) out.push(...block);
  out.push(...block, ...get(7), ...brTable(Array.from({ length: n }, (_, i) => i), n), END);
  for (let i = 0; i < n; ++i) {
    out.push(...body(...inLocals), ...get(2), EQZ, ...brIf(n - 1 - i),
             ...i32((i + 1) % Math.min(n, 4)), ...set(7), ...br(n - i), END);
  }
  out.push(END, ...spill);
  return { type: 0, locals: 8, name: 'f', body: out };
}

function testSize(say) {
  say('A function of many blocks, of which four run');
  for (const n of [4, 64, 512, 2048, 8192]) {
    const size = dispatcher(n).body.length;
    const ns = time(withRounds(make([dispatcher(n)]).f), 200);
    say(`  ${String(n).padStart(5)} blocks, ${(size / 1024).toFixed(0).padStart(4)} KB` +
        `${(ns / LOOP).toFixed(2).padStart(26)} ns/i`);
  }
}

// ---- Making modules ----------------------------------------------------------

// Straight code: the loop's body `copies` times, all with other constants, run
// once by a call.
const straight = (copies, seed, name) => ({ type: 0, locals: 7, name, body: [
  ...fill, ...Array.from({ length: copies }, (_, i) => [
    ...body(...inLocals), ...get(4), ...i32(seed * 977 + i * 31), XOR, ...set(4)]).flat(),
  ...spill] });

async function testModules(say) {
  say('Making modules of functions of 1 KB (100 ARM instructions)');
  say('  functions   modules    compile       each function');
  const COPIES = 11;
  for (const [functions, modules] of [[1, 400], [10, 60], [100, 8], [1000, 1]]) {
    const binaries = Array.from({ length: modules }, (_, m) => build(
        Array.from({ length: functions }, (_, f) =>
            straight(COPIES, m * functions + f, `f${f}`))));
    const start = now();
    const made = binaries.map((bytes) =>
        new WebAssembly.Instance(new WebAssembly.Module(bytes), imports));
    const took = now() - start;
    say(`  ${String(functions).padStart(9)}${String(modules).padStart(10)}` +
        `${(took / modules).toFixed(3).padStart(8)} ms` +
        `${(took * 1000 / modules / functions).toFixed(1).padStart(16)} us`);
    if (functions === 100) {
      // Cold: each function a few times, as most are that a page calls.
      const all = made.flatMap(({ exports }) => Object.values(exports));
      let before = 0;
      const parts = [];
      for (const calls of [1, 10, 50, 200, 1000, 5000]) {
        const begun = now();
        const more = calls - before;
        for (let i = 0; i < more; ++i) for (const f of all) f();
        parts.push(`${calls}: ${((now() - begun) * 1e6 / more / all.length /
            (COPIES * 9)).toFixed(2)}`);
        before = calls;
        await new Promise((resolve) => setTimeout(resolve));
      }
      cold = `  800 functions, ns/i up to call ${parts.join(', ')}`;
    }
  }
  const slow = [];
  for (let i = 0; i < 20; ++i) {
    const bytes = build([straight(COPIES, 9000 + i, 'f')]);
    const start = now();
    await WebAssembly.instantiate(bytes, imports);
    slow.push(now() - start);
  }
  say(`  instantiate() of one, in the background: ` +
      `${(slow.reduce((a, b) => a + b) / slow.length).toFixed(3)} ms`);
  const start = now();
  const { f } = make([straight(COPIES, 1, 'f')]);
  for (let i = 0; i < 4000; ++i) table.set(1000 + i, f);
  say(`  4000 table.set(): ${((now() - start) * 1000 / 4000).toFixed(2)} us each`);
  say('Getting warm');
  say(cold);
}
let cold = '';

// How soon a new function is fast: rounds per millisecond, from the start.
function testWarm(say) {
  const f = withRounds(make([loopFunction()]).f);
  const start = now();
  const marks = [1, 2, 5, 10, 20, 50, 100, 200];
  const out = [];
  let rounds = 0, last = 0, lastAt = start;
  for (const mark of marks) {
    while (now() - start < mark) { f(200); rounds += 200; }
    const at = now();
    out.push(`${mark} ms: ${((at - lastAt) * 1e6 / (rounds - last) / LOOP).toFixed(2)}`);
    last = rounds;
    lastAt = at;
  }
  say(`  one loop, ns/i until ${out.join(', ')}`);
}

// ---- The stack -----------------------------------------------------------------

function testStack(say) {
  say('Calls that nest, from the bottom of a Worker');
  for (const locals of [0, 8, 16, 32]) {
    const slot = slots++;
    // Counts at 0, keeps its locals alive over the call.
    const m = make([{ type: 2, locals, name: 'f', body: [
      ...i32(0), ...i32(0), ...load(0), ...i32(1), ADD, ...store(0),
      ...Array.from({ length: locals }, (_, i) =>
          [...get(0), ...i32(i), ADD, ...set(i + 1)]).flat(),
      ...get(0), ...i32(slot), ...callIndirect(2),
      ...Array.from({ length: locals }, (_, i) => [...get(i + 1), XOR]).flat()] }]);
    table.set(slot, m.f);
    const depth = () => {
      words[0] = 0;
      try { m.f(1); } catch {}
      return words[0];
    };
    const first = depth();
    for (let i = 0; i < 30; ++i) depth();
    say(`  ${String(locals).padStart(2)} locals: ${first}, when warm ${depth()}`);
  }
}

// ---- Running them --------------------------------------------------------------

const TESTS = { testLoop, testCalls, testSize, testModules, testWarm, testStack };
if (inWorker) {
  self.onmessage = async ({ data }) => {
    for (const name of data) {
      try {
        reset();
        await TESTS[name]((line) => postMessage(line));
      } catch (error) {
        postMessage(`  ${name}: ${error}`);
      }
    }
    postMessage(null);
  };
} else {
  const results = document.getElementById('results');
  const say = (line) => { results.textContent += `${line}\n`; };
  say(navigator.userAgent);
  const begun = performance.now();
  // Each group has a Worker, so that none meets what another left behind.
  for (const group of [['testLoop'], ['testCalls'], ['testSize'],
                       ['testModules', 'testWarm'], ['testStack']]) {
    const worker = new Worker('jit-bench.js', { type: 'module' });
    await new Promise((resolve) => {
      worker.onmessage = ({ data }) => data === null ? resolve() : say(data);
      worker.onerror = (event) => { say(`  ${event.message}`); resolve(); };
      worker.postMessage(group);
    });
    worker.terminate();
  }
  say(`${((performance.now() - begun) / 1000).toFixed(0)} s in all`);
  document.getElementById('status').textContent = 'Done. Copy this.';
  const copy = document.getElementById('copy');
  copy.hidden = false;
  copy.onclick = () => navigator.clipboard.writeText(results.textContent);
}
