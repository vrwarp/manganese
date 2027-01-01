# Brief: a WebAssembly target for V8

For a session that starts fresh. It is written to be enough by itself, with
[AGENTS.md](../AGENTS.md) for building, checking and publishing. 2027-01-01.

## The job

Pages' JavaScript runs 15 times slower in manganese than in Safari on the same
iPad, and most of that is one cause: V8 makes 32-bit ARM code, and V8's ARM
simulator, compiled to WebAssembly, carries it out one instruction at a time. Give
V8 a target of its own, so that hot JavaScript becomes WebAssembly that Safari
compiles for the device. Everything else may stay on the simulator for as long as
it needs to.

**Done, for a first release:** Speedometer 3.1 scores at least 3 on the user's
iPad (1.65 now), nothing that worked before is broken, and it can be switched off.

## Clean room: read this before anything else

The code has to be original, under Chromium's BSD license. Two projects have done
related work, **v8-wasm** (BrowserPorts) and **orivon** (OrivonBrowser), the first
under the AGPL.

- Do not open their source, patches, issues, documentation or discussions, on the
  web, on disk or through a search result's summary. That holds for every agent you
  start; put this section in their briefs.
- Do not open these files of this repository, which describe those projects:
  - `research_notes/Manganese implementation plan/js_engines_in_wasm_and_wasm_jit.md`
  - `research_notes/Manganese implementation plan/prior_art_engines_large_wasm_apps.md`
  - `reports/Manganese implementation plan.md`, sections 2, 4.5 and "Sources"
- Nor the transcripts of earlier sessions of this project. Some have read a file
  of v8-wasm.
- If you have read any of it, say so to the user and stop.
- Work from V8's own source, its other ports, its published documentation, the
  WebAssembly specifications and your own measurements. Keep a short design log in
  the repository of what each decision came from.

This brief was written by a session that has read one header of v8-wasm. So it
leaves the design to you: it gives the goal, the measurements, what the platform
does and how manganese is made, and nothing on how to generate the code. Where
it seems to suggest a design, take that as not said.

## What was measured

Speedometer 3.1, one iteration, M1 iPad Pro, Safari 27.2, 2027-01-01:

| | Score | Geometric mean |
| --- | --- | --- |
| Safari itself | 24.02 | |
| manganese | 1.645 | 608 ms |

Of the 16.8 s in manganese, 13.3 were in the tests' own calls ("Sync") and 3.5 in
what follows them. The slowest: React-Stockcharts-SVG 2522 ms, jQuery 1799,
Charts-chartjs 1686, React 1296, React-Redux 1259, Charts-observable-plot 1135. The
fastest: Svelte 103, Preact 156, WebComponents 178.

Where the Worker's time goes, by a CPU profile in Chromium on x86 over the loading
of the page and one iteration (idle time left out):

| Share | |
| --- | --- |
| 63% | `Simulator`, nearly all of it in `Simulator::ExecuteFast()` |
| 12% | Parsing and compiling |
| 8% | Garbage collection |
| 12% | Blink: 4 under scripts' calls, 7 outside them |
| 5% | V8's runtime functions in C++ (2), drawing (1) and the rest |

What follows from that:

- Free simulated code would give 2.7 times the speed, a score near 4.4. At five
  times its speed the whole is twice as fast, a score near 3.3. These are
  estimates, from a profile of another machine.
- Compiling more, and to a slower-to-compile target, adds to the 12%. Measure the
  total, never only the code made.
- Not known, and worth knowing first: how the 63% divides between the
  interpreter's bytecode handlers, other builtins, and code from each of V8's
  compilers; and how concentrated it is in few functions.

## How it is now

- Chromium 155.0.8048.0 with V8 for `v8_target_cpu = "arm"`, hosted on wasm32 by
  Emscripten. Pointers have 32 bits. The snapshot and builtins are ARM code.
  `mksnapshot` runs on the build machine as a 32-bit x86 program.
- Flags are in `engine/third_party/blink/renderer/manganese/runtime.cc`:
  `--single-threaded`, no incremental marking, no idle collections. V8's
  just-in-time compilers are built; Sparkplug's code is in the profile. Check what
  the others do.
- Changes to V8 are in `patches/`. The large one is in
  `src/execution/arm/simulator-arm.cc`: a faster main loop, and calls from ARM code
  to C++ and back, which WebAssembly's typed calls make awkward.
- `engine/manganese/BUILD.gn` builds no `d8`. A shell for V8 alone would save you
  much time: linking all of manganese takes a minute or more, and `mjsunit` and
  test262 need one.
- One Worker, one thread, memory that grows up to 2 GB. The engine's own stack of
  8 MB is in linear memory; the browser's, which WebAssembly's calls use, is not.
- **The browser's stack is very small in Safari**: on the iPad, room for 658 calls
  of a tiny function (`shell/stack.js`) where the Worker starts the engine.
  Blink's and V8's recursions count their depth and go on from an empty stack with
  JavaScript Promise Integration (`v8/include/manganese-stack.h`, `shell/calls.js`).
  `execution.cc` counts each entry into JavaScript as 20. Code that nests the
  browser's calls with JavaScript's has to take part in this, and a runaway
  recursion has to stay a `RangeError` for the page.
- Suspending works only while no JavaScript of the host is on the stack between,
  so how generated code calls out matters.
- The collector cannot see WebAssembly's locals. Full collections run between
  tasks, or with what is live in linear memory (`heap.cc`, `mark-compact.cc`).
- Pages' own WebAssembly is handed to the browser's engine.
- Another session is working on threads and the compositor ("Compositor and
  threads plan.md"). Memory may become shared, and compiling may move to another
  thread. Ask the user how far it is before you depend on either.

## What the platform does

`research_notes/Manganese implementation plan/safari_wasm_engine_limits.md` has
Safari's features and limits with sources, and `v8_internals_wasm_host.md` has V8
seen from a host like this; neither covers the projects above. In short, to be
verified on Safari 27.2:

- WebAssembly cannot be changed once it is made. V8 patches code, and links
  functions and inline caches, all the time.
- New code starts in Safari's interpreter and gets faster only when it is hot.
  V8's thresholds were chosen for code that is fast at once.
- Safari gives up optimizing large functions, and has a limited pool of memory for
  compiled code.
- A module may not mix old and new exception handling.
- What many small modules cost to make, link and call between is unknown on this
  device. Your first experiments should find out.

Only the latest released Safari matters, and the device is an M1 iPad Pro. Nothing
here runs Safari: write experiments as a page under `shell/`, like `bench.html`,
that reports numbers in text which can be copied, and ask the user to open it. Ask
for few runs, each of which decides something.

## How to go about it

1. Build and check manganese unchanged (AGENTS.md). The scripts have not been run
   on a clean machine; mend them as you go, and push that first.
2. Measure: the two unknowns above, here and on the iPad. Write down what they rule
   in and out.
3. Write the design, a few pages, with what each stage is expected to gain on
   Speedometer and how you would notice being wrong. **Show it to the user before
   building it.**
4. Build in stages that are each worth shipping, behind a setting that is off until
   the checks pass with it on. Code that cannot be compiled falls back to the
   simulator.
5. After each stage: Speedometer on the iPad, all of AGENTS.md's checks, V8's
   `mjsunit` or a stated part of it. Compare results with the simulator's: a wrong
   answer is worse than a slow one.

Stop and tell the user if the measurements say that the goal is out of reach, or if
something smaller would get most of it.

## Working with the others

Develop on a branch of your own. `main` is the live site, and others push to it:
merge often, as V8's patch is one file that everybody's exports rewrite. Do not
publish without the user's word. US English; no names of AI models in the code.
