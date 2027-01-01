# Manganese implementation plan

Manganese is Chromium compiled to WebAssembly and run as an ordinary web page in Safari on iPadOS. This plan turns the findings document ("Running Chromium as WebAssembly on iPadOS Safari", 2026-12-31) into an architecture, a build approach and a sequence of milestones.

It rests on nine research threads. Their notes, with a source for every claim, are in [`research_notes/Manganese implementation plan/`](../research_notes/Manganese%20implementation%20plan/). Research was stopped early at your request, so coverage is uneven: each notes file ends with what it did not reach, and section 10 lists what still has to be measured on a real iPad. Version numbers and "current" claims are as of 2026-12-31. Durations, budgets and thresholds are my estimates unless a source is given.

> **Status, 2027-01-01.** A prototype exists and loads all nine pages of the test site; the [README](../README.md) says what it does and lacks. It took shortcuts this plan does not: V8's ARM simulator instead of a WebAssembly backend (4.5), one thread, no compositor, and a relay that sees plaintext (4.8). Nothing in section 10 that needs Safari or an iPad has been measured yet.

## 1. The short version

**It is feasible, and the hardest pieces now have public prior art.** Three projects from the second half of 2026 each prove one part of manganese. None has been tested in Safari.

| Project | What it proves | Size and speed |
|---|---|---|
| [shotium PR #45](https://github.com/sj817/shotium/pull/45) (Dec 2026, BSD) | Blink, Skia and `//net` from Chromium 155 compile with Emscripten 7.0.5 and render pages. No V8, no threads, no compositor. | 25.6 MiB of wasm (7.8 MiB Brotli); warm 800×600 render in 16 ms on desktop |
| [Puter's Firefox in WebAssembly](https://github.com/HeyPuter/firefox-wasm) (July 2026, MPL) | A whole engine (Gecko) runs in a tab with Emscripten pthreads, and its real network stack runs over a WebSocket tunnel. | 233 MB module |
| [v8-wasm](https://github.com/BrowserPorts/v8-wasm) and [orivon-node-wasm](https://github.com/OrivonBrowser/orivon-node-wasm) (2026, AGPL) | V8 can target WebAssembly: its builtins and all its compilers emit Wasm that the host engine turns into machine code. | Self-reported: hot JavaScript 2–3× slower than native Node |

**The findings document is right about the overall shape but needs twelve corrections and four additions** (section 2). The one that matters most: `--jitless` does not make V8 portable. About 2,000 of V8's roughly 2,550 builtins, including every Ignition bytecode handler, are machine code generated for a target CPU. Running V8 inside Wasm therefore needs an engine strategy, and the only fast one that exists today is AGPL-licensed.

**Recommended design:**

- **Embedding:** a thin embedder directly on Blink rather than Chromium's content layer. Each tab gets its own renderer, in its own Worker group with its own Wasm memory.
- **Services:** one separate instance runs Chromium's network service for all tabs.
- **Host shell:** TypeScript on the page's main thread owns the browser UI, input and presentation.
- **JavaScript:** manganese's own WebAssembly backend for V8, under Chromium's BSD licence. V8's ARM simulator carries bring-up, at interpreter-of-an-interpreter speed, until the backend lands. The AGPL v8-wasm port is ruled out and treated as off-limits source (4.5).
- **Memory:** wasm32, fixed-size memories, and a tight thread budget.
- **Network:** Chromium's `net/` and BoringSSL inside Wasm, over a [Wisp](https://github.com/MercuryWorkshop/wisp-protocol) WebSocket relay, so TLS stays end to end.
- **Pixels:** software rasterization first, presented by WebGL2 texture upload from the page; Skia on WebGL2 later.
- **Target:** the latest released Safari only, currently 27.3 on iPadOS 27.3. The floor moves up with each release.

**The first month is measurement, not porting.** Phase 0 is four spikes: a device probe page for your iPads, an engine bake-off in Safari, a toolchain skeleton, and a relay smoke test. It ends in a gate that fixes the engine choice and the memory budgets.

**Rough size:** 18–30 months to a beta with usable JavaScript speed, for one lead directing coding agents, with a Mac, an iPad and a Linux build machine. The browser milestones are 10–15 months of that; the V8 backend runs alongside as its own track and is what sets the end date. That estimate is weakly grounded: the only data points are shotium (about a week for static rendering on an existing content-free embedder) and a reported $25,000 or so of model usage for Puter's Gecko port.

**Decided:** everything manganese ships is under Chromium's BSD-style licence, so no AGPL code. Users bring their own relay; the project hosts none. Only the latest released Safari is supported, which is 27.3 today. **Still open** (section 9): which iPads you have, and where Chromium gets built.

## 2. What the research changed

### Corrections to the findings document

| The findings document says | What the research found | What the plan does |
|---|---|---|
| Run V8 with `--jitless` (Ignition) | Jitless only stops code generation at run time. The interpreter's dispatch table holds addresses of machine-code builtins that `mksnapshot` generates per CPU; only 558 of about 2,553 builtins are C++. V8 has no portable interpreter and no Wasm target upstream. ([flags](https://chromium.googlesource.com/v8/v8/+/main/src/flags/flag-definitions.h), [interpreter.cc](https://chromium.googlesource.com/v8/v8/+/main/src/interpreter/interpreter.cc), [V8 blog](https://v8.dev/blog/jitless)) | Choose an engine strategy (4.5). |
| Translating hot bytecode to Wasm modules is a design to build | It has been built once, which proves it can be done. v8-wasm is a V8 port whose builtins are compiled to Wasm at build time and whose Sparkplug, Maglev and TurboFan emit Wasm modules at run time. It keeps V8's frames in linear memory, so garbage collection, deoptimization and stack walking work largely as on other CPUs. It is AGPL-3.0-or-later, single-author, and unproven on Safari. | Build an independent BSD backend; do not read or reuse v8-wasm's code (4.5). |
| `WebAssembly.compile()` yields native ARM64 code | In Safari 27.3 it yields interpreter metadata. Each function gets machine code only after warm-up: baseline at a count of 150, optimizing at 50,000. Very large functions are never optimized. Optimizing large function bodies can transiently take several GiB ([repro](https://github.com/frankhinek/webkit-wasm-compiler-memory-repro)). ([OptionsList.h at the 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/OptionsList.h)) | Batch generated code, cap function size, retune tier-up thresholds for Safari, and measure in Phase 0. |
| Drop cold instances and Safari reclaims their code | Reclamation is plausible from the source but unverified. What is certain is that all JIT code in the process shares a fixed 512 MB pool. When it fills, tier-up fails quietly, but the stubs created for every function import of every new module must succeed, and the process crashes if they cannot be allocated. ([ExecutableAllocator.cpp](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/jit/ExecutableAllocator.cpp)) | Generated modules import as few functions as possible; cap and evict generated code. |
| iPadOS kills the WebContent process at about 2 GB | That is the iPhone limit. WebKit's source says iPads impose no per-process limit and are bounded by a device-dependent task limit. Data points: "4GB+" on an 8 GB iPad (Apple engineer, 2024) and a kill at 5,120 MiB on an 8 GB iPad Air M3 (third party). Apple does not document the numbers. ([bug 268816](https://bugs.webkit.org/show_bug.cgi?id=268816), [MemoryFootprintMonitor.cpp](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebKit/UIProcess/MemoryFootprintMonitor.cpp)) | Keep about 2 GB as the design budget, measure each device, and budget address space as well as bytes (4.3). |
| Memory64 removes the 4 GB ceiling | Memory64 ships in Safari 27.3, but on iPadOS one linear memory is capped at 4 GiB either way, and 64-bit memories lose the guard-page fast path. This is derived from source constants, not confirmed on a device. | Use wasm32. |
| `worker.terminate()` reclaims memory immediately | Before Safari 27.3, terminate did not stop a Worker blocked in `Atomics.wait`. ([27.3 notes](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes)) | Wake Workers and let them exit before terminating; require 27.3. |
| Mojo over SharedArrayBuffer | Mojo now runs only on ipcz, and every ipcz link needs memory mapped by both sides. Data pipes, shared buffers and large `BigBuffer`s are shared memory too. One Wasm instance cannot map another's memory. ([ipcz README](https://chromium.googlesource.com/chromium/src/+/main/third_party/ipcz/README.md)) | Mojo stays inside each instance; a narrow message bridge carries the few interfaces that cross (4.4). |
| Transfer an OffscreenCanvas to the renderer Worker | WebKit commits a frame through a task on the Worker's own event loop, so a renderer that blocks never presents. Worker `requestAnimationFrame` is a 15 ms timer. A Worker may hold 4 WebGL contexts. ([OffscreenCanvas.cpp](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebCore/html/OffscreenCanvas.cpp)) | The renderer's main thread never owns a canvas; presentation runs on an event-loop thread paced by the page (4.7). |
| Tunnel over WebSocket or WebTransport | WebTransport shipped in Safari 26.4, but an open bug stalls stream traffic after about 16 MiB received, because flow-control credit is never refilled. ([bug 319818](https://bugs.webkit.org/show_bug.cgi?id=319818)) | WebSocket is the tunnel. WebTransport datagrams are a later option for UDP. |
| An HTTP + CORS proxy is the simplest way to fetch sites | It is a full man-in-the-middle for every login. It also discards the browser's own policy code: cookies, SameSite and HSTS are enforced inside `net/`, and CORS and ORB inside the network service. | Skip the HTTP proxy for guest traffic and go straight to `net/` over a TCP tunnel (4.8). |
| Tier 3 can piggyback on WebKit Site Isolation | Site Isolation is a feature flag in Safari 27.3. WebKit trunk turned it on by default on 2026-12-12; the release that ships it is unknown. The unit is the site (scheme plus registrable domain), not the origin, and by default cross-site frames are pooled into one shared process. ([bug 335741](https://bugs.webkit.org/show_bug.cgi?id=335741), [WebKit docs](https://docs.webkit.org/Deep%20Dive/SiteIsolation.html)) | Defer Tier 3, but keep the host-to-engine protocol usable over `postMessage` so an engine can move into an iframe later. |

### Additions the findings document does not cover

| Topic | What the research found | What the plan does |
|---|---|---|
| Oilpan garbage collection | Blink's C++ heap normally scans the machine stack for pointers. Wasm locals are not in linear memory and cannot be scanned. | Create the heap without stack scanning and collect it only between tasks (4.6). shotium and orivon already run this way. |
| Stack depth | WebKit gives Workers the platform default thread stack. A probe measured about 1/13 of the main thread's recursion depth, consistent with 512 KB. ([report](https://github.com/crimson-knight/crystal/issues/505)) | Measure on device, add depth guards, and evaluate continuing deep recursion on a fresh stack through JSPI. |
| Rust | Chromium cannot be built without Rust any more: `base`'s JSON parser, Skia's PNG decoder and the font stack are Rust, and Chromium marks its Rust toolchain unsupported for wasm. ([rust.gni](https://chromium.googlesource.com/chromium/src/+/main/build/config/rust.gni)) | Enable `wasm32-unknown-emscripten` in Chromium's Rust build (section 5). |
| Upstream position | Chromium's own Emscripten toolchain is marked "NOT to be used to build any Chromium code", and `base/BUILD.gn` asserts `!is_wasm`. ([toolchain](https://chromium.googlesource.com/chromium/src/+/main/build/toolchain/wasm/BUILD.gn), [base](https://chromium.googlesource.com/chromium/src/+/main/base/BUILD.gn)) | Plan a permanent soft fork with a patch stack. |

## 3. Scope and assumptions

**Goal.** A browser someone can use for everyday sites on an iPad — load, scroll, type, log in, keep a few tabs — running Blink and V8 rather than WebKit.

**In scope for the first usable version:** HTML, CSS and JavaScript; images and web fonts; forms and text input; navigation, history and tabs; cookies and site storage; HTTPS with certificate verification inside the engine; 2D canvas.

**Out of scope, by design or by cost:**

- **Local network:** LAN addresses, localhost, mDNS and captive portals, because the relay is off the device. A relay run on the user's own network can restore LAN access.
- **Device APIs:** USB, Bluetooth, serial, HID, NFC.
- **DRM:** Widevine cannot be loaded into Wasm, so most commercial video streaming will not play.
- **Deferred past the beta:** WebRTC, HTTP/3, guest WebGL and WebGPU, service workers, DevTools, extensions, sync.
- **Isolation:** kernel-enforced separation between guest sites (4.11).
- **Lockdown Mode:** it removes too much of what the design depends on.

**Assumptions.** Change any of these and the plan changes.

- The project is open source and non-commercial.
- One lead works with coding agents, and has a Mac, at least one iPad, and a persistent Linux build machine.
- Only the latest released Safari is supported: 27.3 today, and the floor moves with each release. 27.3 is the first release with the `terminate()` fix, multi-memory in the engine, `ImageDecoder`, and upload streams; JSPI arrived in 27.0.
- Desktop Chrome and Safari are used for fast iteration, but the iPad is the acceptance target.

**The bar to beat.** Real Chromium already runs in a tab inside a Wasm Linux virtual machine ([sidebyside](https://github.com/michidk/sidebyside) on [unkernel](https://github.com/pithings/unkernel)). It costs about 2 GiB of memory per browser, about a minute to the first window and hundreds of MiB of download, and its author says "pages are slow". Manganese is worth building only if it lands well under 1 GB per tab, paints in seconds, and downloads tens of MB.

## 4. Architecture

```
Safari tab: one WebContent process, page served cross-origin isolated
┌──────────────────────────────────────────────────────────────────────────┐
│ HOST SHELL — page main thread, TypeScript, never blocks                    │
│  tab strip, address bar, menus (real DOM) · one <canvas> per visible tab   │
│  input capture, hidden text-input proxy · presenter (WebGL2 upload)        │
│  instance lifecycle and memory governor                                    │
└──────▲───────────────────────────────▲────────────────────────────────────┘
       │ control ring (SAB)             │ reads frames from renderer memory
┌──────┴─────────────────────────┐  ┌───┴────────────────────────────┐
│ RENDERER instance, one per tab  │  │ RENDERER instance …            │
│ own Wasm memory, own Workers    │  │                                │
│ Blink · V8 · cc · Skia          │  │                                │
│ thin embedder                   │  │                                │
└──────▲─────────────────────────┘  └───▲────────────────────────────┘
       │ loader, cookie and storage rings (SAB)
┌──────┴──────────────────────────────────────────────────────────────────┐
│ SERVICES instance, one for all tabs, own Wasm memory                      │
│ Chromium network service · net/ · BoringSSL · cookie store · HTTP cache   │
│ storage back ends on OPFS · socket pump Worker owns the WebSocket         │
└──────▲──────────────────────────────────────────────────────────────────┘
       │ one WebSocket (Wisp v2): multiplexed TCP streams, TLS inside
       ▼
     RELAY — the user's or yours ──► the internet
```

### 4.1 A thin embedder on Blink, not the content layer

Chromium's content layer can run in a single process, and the experimental tvOS port runs that way. It is the wrong base here for three reasons:

- **Memory cannot be reclaimed per tab.** Single-process content puts the browser, every renderer, the GPU service and the network service in one address space. That maps to one shared Wasm memory that only grows.
- **The binary is much larger.** Safari's peak memory while compiling a module was measured at about eight times the module's size (516 MB for a 63 MB module on macOS, [bug 300780](https://bugs.webkit.org/show_bug.cgi?id=300780)). Module size is a survival question on an iPad.
- **It contradicts the isolation ladder**, which depends on a memory per renderer.

Blink's own test harness is a working recipe for the alternative. `frame_test_helpers::WebViewHelper` builds a WebView, main frame, widget and compositor with no browser process and null Mojo remotes, and commits navigations locally. The real browser registers 133 frame-scoped Mojo interfaces, but Blink's default broker silently drops requests for missing ones, so most can stay unbound at first.

The embedder replaces four test-only pieces with real ones: the URL loader, the compositor frame sink, the policy-container host, and the widget host. The cost is that the recipe uses Blink-internal classes, so the embedder must be built inside the Blink component and will feel every rebase. shotium is a public, BSD-licensed example of a content-free Blink embedder to start from.

Chromium's network service is kept whole. It is where the web's security policy is enforced, and it has a narrow interface to the renderer.

### 4.2 Instances, threads and event loops

Four rules:

1. **The page's main thread never blocks and runs no engine code.**
2. **Engine threads may block.** They are Workers, so `Atomics.wait` is allowed, and Chromium's ordinary blocking message pump, condition variables and synchronous calls work unchanged.
3. **Nothing an engine thread waits for may depend on a JavaScript event arriving on that same thread.** WebSocket callbacks, canvas presentation and file opens live on an event-loop thread that never blocks. It passes data to engine threads through shared memory and a futex wake. Puter's Gecko port uses exactly this pattern for sockets.
4. **Threads are expensive.** Each is a Worker with its own module instance. orivon reports 20–27 MB per thread, and a WebKit bug report suggests optimized code is compiled per instance. Start with three per renderer and add only on evidence.

| Instance | Thread | Loop | Runs |
|---|---|---|---|
| Renderer | bootstrap | event loop | Emscripten runtime; later the display thread that owns an OffscreenCanvas |
| Renderer | main | blocking | Blink, V8, and at first a single-threaded compositor |
| Renderer | pool × 1–2 | blocking | thread-pool tasks, image decoding, raster |
| Renderer | guest Worker × N (M5) | blocking | one per Web Worker the page creates, capped |
| Services | bootstrap / socket pump | event loop | the WebSocket, copying bytes to and from per-stream ring buffers |
| Services | network | blocking | network service, `net/`, cookies |
| Services | file | blocking | SQLite and cache I/O on OPFS synchronous handles |

`base` needs two message pumps. Blocking threads use the default pump as is. Event-loop threads need an attached pump modeled on `MessagePumpAndroid`, whose `Run()` is unreachable because the platform owns the loop.

Starting a Worker is asynchronous and slow (orivon measures 100 ms or more), so each instance creates its full thread pool at startup and treats pool exhaustion as a hard error.

### 4.3 Memory model

- **wasm32.** Memory64 adds no capacity on iPadOS and costs bounds checks.
- **One fixed-size shared memory per instance.** Initial size equals maximum, and nothing ever calls `memory.grow`. Growing shared memory regressed in iOS 16.4 and again in 26.2 ([bug 303387](https://bugs.webkit.org/show_bug.cgi?id=303387)); Photoshop Web works around it by pre-sizing its initial memory.
- **Address space is budgeted, not just bytes.** The following comes from WebKit's source constants and still has to be confirmed on a device. On iPadOS all Wasm memories and ArrayBuffers share a 16 GB cage. At most three memories per process get the guard-page fast path, and each of those takes about 4 GiB of the cage whatever its declared size. Every other shared memory reserves its declared maximum and pays explicit bounds checks. In practice that is three fast instances plus a few slower ones.
- **Instances never give memory back.** Wasm memory is returned only when the instance is destroyed. So a cross-site navigation starts a new renderer instance, as Chromium swaps processes, and background tabs are discarded and later reloaded.
- **Allocators need a page layer.** PartitionAlloc is a hard dependency of Blink's containers, and it and V8 both expect `mmap`-style reserve, commit and decommit. Give both a page allocator backed by the C heap, with decommit implemented as zeroing. shotium does this for PartitionAlloc, and V8's z/OS port is the precedent for V8.
- **Shutdown is cooperative.** Wake every blocked thread, let it exit, then terminate the Workers.
- **A memory governor lives in the host shell.** Each instance reports its allocator high-water mark. The governor discards the least recently used background tab before the budget is reached.

### 4.4 IPC

**Inside an instance, Mojo is unchanged.** ipcz runs as a single node with no OS IPC, and its "shared memory" can be ordinary heap, as in ipcz's own single-process test driver.

**Between instances, messages travel over ring buffers in standalone SharedArrayBuffers.** Putting the rings outside both heaps means neither side can address the other's memory. Each side reaches the ring through a small JavaScript glue function or, on Safari 27.3, a multi-memory shim.

**A bridge forwards only the pipes that must cross.** For each one it forwards message bytes, translates attached handles into ring-local ids, turns data pipes into chunk streams with credit-based flow control, and copies large buffers. Chromium's removed `//mojo/proxy` did the same job between two Mojo implementations and is the design precedent.

- **Renderer to services, first:** the URL loader interfaces, cookie access, WebSocket connections, DOM storage.
- **Renderer to services, later:** blobs, IndexedDB, Cache Storage.
- **Host shell to renderer:** a small hand-written protocol, not Mojo: navigate, resize, input events, text-input state, cursor, title, frame ready.

**Synchronous calls block the caller on a futex.** `document.cookie`, for example, makes the renderer wait for the services instance. The host shell is never the server of a synchronous call.

**Every message from a renderer is treated as hostile input**, as Chromium's browser process treats renderer IPC.

### 4.5 JavaScript engine — the gating decision

| | A. v8-wasm port | B. V8's ARM simulator | C. Write a Wasm backend |
|---|---|---|---|
| What it is | A V8 architecture port with its own Wasm assembler. Builtins are compiled to Wasm at build time; the JIT tiers emit Wasm modules at run time. | V8 built for 32-bit ARM, with V8's own ARM simulator compiled to Wasm and interpreting the builtins. | A new V8 target of your own. |
| Speed | Hot JavaScript 2–3× slower than native Node. With run-time code install unavailable, loops are 10–70× slower. Self-reported, measured on Chromium-family hosts. | Unmeasured. An instruction-level simulator under an interpreter; expect far slower than A's worst case. | Could match A. |
| Work | Integrate: port its host interface to manganese's glue and to Emscripten, validate on Safari, carry its rebases. | Small: a host-architecture definition, typed thunks for about 208 C entry points, a platform layer. The ia32-hosted twin of this configuration is on V8's CI. | Very large. Existing ports are 36,000–85,000 lines, and Wasm needs frames, calls and unwinding redesigned. |
| Licence | AGPL-3.0-or-later for the patch set and anything built from it | BSD | Yours |
| Main risk | Single author, one-star repository, never run on Safari | Too slow for real pages | Schedule |

There is no cheap fourth option. Interpreter-only engines compiled to Wasm measure 40–150× slower than native V8 on compute-heavy code ([benchmark, 2026-12-23](https://00f.net/2026/12/23/the-overhead-of-running-javascript-in-webassembly/)). Binding Blink to Safari's own JavaScript engine does not look plausible either: Blink needs interceptors, cross-origin access checks, microtask control and cross-heap tracing that a host engine reachable only through JavaScript cannot provide.

**Decision: B now, C as the product engine.** AGPL is ruled out, so option A is out. B unblocks Blink, bindings and every browser milestone with upstream BSD code. C is a separate track that starts in Phase 0 and replaces B piece by piece.

**Clean-room rule for C.** Nobody working on the backend, human or agent, reads v8-wasm's or orivon's source or patches, and no session that has read them writes backend code. The design is derived from V8's own ports and documentation. The research notes in this repository summarize orivon's published design documents and quote a few constants from one v8-wasm header. Those are facts and ideas rather than code, and you decided they stay.

**How C is staged**, each stage shippable on its own:

1. **E0, simulator.** V8 in lite mode targeting 32-bit ARM, with its simulator compiled to Wasm. Correct, very slow.
2. **E1, builtins as Wasm.** A Wasm target for V8's build-time pipeline, so `mksnapshot` emits every bytecode handler and stub as a Wasm function linked into the module. This needs a Wasm assembler, an emitter fed from Turboshaft's machine-level graph, about 80–100 hand-written trampolines, and V8's frames kept in linear memory so the collector and unwinder can walk them. It removes the simulator and should bring speed to roughly native-jitless territory.
3. **E2, baseline tier.** A Sparkplug-style compiler that turns hot bytecode into Wasm modules at run time. Sparkplug frames match interpreter frames, so no deoptimization is needed.
4. **E3, optimizing tier.** Maglev or TurboFan output through the same emitter, with deoptimization back to interpreter frames.

Spike 0.2 also tests one shortcut: translating the ARM builtins to Wasm ahead of time. Nobody has published this; if it works it gives an E1-class speedup early for much less work.

**Constraints Safari puts on any Wasm backend:**

- **Features.** Tail calls (Safari 18.2) for handler dispatch, though one 2026 measurement found tail-call dispatch slower than a switch loop in other engines, so measure both.
- **One exception flavor per module.** Safari rejects a module that mixes legacy and new-style exceptions. Emscripten and Rust both default to legacy, so everything in the build that uses Wasm exceptions at all (`longjmp` support, V8) must be switched to the new format.
- **Tier-up timing.** New code starts in Safari's interpreter, so V8's own tier-up thresholds need retuning.
- **Function size.** Generated functions should stay well under Safari's optimization cliff and compile spike.
- **JIT pool behavior**, including the import-stub crash path.
- **Stack budget.** WebKit Workers appear to have 512 KB of stack; count depth and fail with a JavaScript `RangeError` before Safari's limit.

**Guest WebAssembly** is handed to Safari's engine, as the findings document proposes. V8's own Wasm interpreter is not available on a 32-bit target.

### 4.6 Garbage collection

**V8's heap needs nothing special.** It is precise: C++ code holds objects through handles in linear memory, and JavaScript frames are in linear memory in both the simulator and the planned backend.

**Blink's C++ heap is created with `kNoConservativeStackScan`.** Collections then run only from top-level tasks, when no C++ frames hold pointers. V8 16.2 has explicit support: a major collection that happens with a stack skips the C++ heap and posts a stackless follow-up task.

The costs are real:

- no incremental or concurrent marking for either heap, so pauses are longer;
- no young generation for the C++ heap;
- one long task cannot reclaim DOM garbage, so a script that churns for seconds can run the instance out of memory.

Whether the pinned V8 has the same support as 16.2 must be checked. If long tasks do exhaust memory in practice, Binaryen's `--spill-pointers` pass makes the stack scannable at an unmeasured cost in size and speed.

### 4.7 Rendering and presentation

**Stage 1, software (M1–M4):**

- **Raster:** Skia on the CPU with Wasm SIMD. From milestone 159 Skia has a native Wasm SIMD pipeline (`skia_wasm_simd`); on an older pin, shotium's approach of lowering Skia's SSE2 paths works.
- **First light:** replay the frame's paint record into a Skia canvas, as Blink's own test compositor does.
- **Then:** a single-threaded `LayerTreeHost` with a custom frame sink supplied through `AllocateNewLayerTreeFrameSink()`, compositing in software into a double-buffered frame in the renderer's memory.
- **Presentation:** on each page `requestAnimationFrame`, the host shell uploads dirty rectangles with `texSubImage2D` straight from a view over the renderer's memory and draws one quad. WebGL accepts views over shared memory; `ImageData` has rejected them since Safari 27.0, so `putImageData` would need a copy.
- **Resolution:** start at a device pixel ratio of 1 (about 1.4 megapixels instead of 5.7 on a 2752×2064 panel) and raise it when the frame budget allows.
- **Pacing:** the page's `requestAnimationFrame` is display-linked but held to 60 fps even on 120 Hz iPads, and halves in Low Power Mode.

**Stage 2, GPU (M5):**

- **Backend:** Skia's Ganesh on WebGL2 in a Worker-owned OffscreenCanvas. It is the only Skia web configuration that ships and is tested (CanvasKit, Flutter's Skwasm).
- **Display thread:** event-loop driven, one WebGL context per renderer, woken by frame ticks from the page.
- **Open design question:** how much of Chromium's GPU stack to bring. The research did not verify the in-process compositor and GPU classes at Chromium's head, so M5 starts with a design spike.
- **Not yet:** WebGPU. Safari was still fixing device loss and shader miscompilation in 27.2 and 27.3, and CanvasKit's WebGPU build appears not to link against current Emscripten.

**Fonts.** Safari exposes no system fonts.

- Bundle about 2 MB of Latin fonts (Arimo, Tinos, Cousine: metric-compatible, OFL).
- Fetch emoji (5.0 MB as COLRv1) and CJK (4.5–8.3 MB per language) on demand and cache them in OPFS.
- On the Blink side start from the Fuchsia `FontCache` port, which delegates to a font manager, and install a custom one with `skia::OverrideDefaultSkFontMgr`.

**Images.** Use Blink's own decoders compiled to Wasm, with a tightly capped decode cache. PNG is Rust-only; AVIF and JPEG XL stay off at first.

**Video (M6).** Overlay a host `<video>` element fed through Media Source Extensions. Software decoding in Wasm is a last resort.

### 4.8 Networking and the relay

**In the page:**

- **Tunnel:** Wisp v2 over one WebSocket, owned by the socket pump Worker.
- **Stack:** Chromium's `net/` with BoringSSL, which lists wasm32 as a supported platform.
- **Integration point:** a custom `ClientSocketFactory` installed through `URLRequestContextBuilder`. The sandboxed network service's `BrokeredClientSocketFactory` is the production precedent.
- **DNS:** the factory receives IP addresses, not names. Start with a resolver that hands out synthetic addresses and maps them back to hostnames at connect time, so the relay resolves names; this is what Puter's port does. Later, run Chromium's DNS-over-HTTPS client through the tunnel.
- **Protocols:** HTTP/2 on, QUIC off, guest WebSockets over the tunnel, WebRTC off.
- **Certificates:** the Chrome Root Store is compiled in and verification depends on the iPad's clock. Certificate Transparency enforcement stays off, which is Chromium's default for embedders; a stale log list would otherwise fail every site. Root updates need a redeploy or a small update channel.

**The relay:**

- **What it sees:** destination host and port, timing and volume. It does not see content, cookies or passwords.
- **Where it runs:** on a small VM or container, using [epoxy-server](https://github.com/MercuryWorkshop/epoxy-tls) (Rust) or wisp-js. Cloudflare's terms forbid using its services "to provide a virtual private network or other similar proxy services", and Deno Deploy lists forward proxies as unacceptable. Fly.io charges $0.02 per GB of egress in North America and Europe.
- **Abuse controls:** authentication (Wisp v2 has password and Ed25519 extensions), per-user rate and stream limits, default-deny for private and loopback ranges, port 25 blocked, and a stated logging policy.
- **Model (decided):** users bring their own relay and the project hosts none, so you never operate a proxy. The deliverables are a one-command relay deployment, a setup screen that takes a relay URL and credential, and clear documentation. The abuse controls above become the relay's shipped defaults.

**Known weaknesses:**

- **Backpressure.** Wisp's flow control runs from client to server only and counts packets, not bytes. The pump needs receive-side backpressure, which may need a protocol extension.
- **Head-of-line blocking.** All streams share one TCP connection.
- **IP reputation.** Sites see the relay's address, so expect geolocation errors and CAPTCHAs from datacenter addresses.

### 4.9 Storage and persistence

- **Back end:** Emscripten's WasmFS with the OPFS back end, in the services instance.
- **First stores:** the SQLite cookie store and the HSTS file. The HTTP cache stays in memory at first. DOM storage and IndexedDB back ends come later.
- **Eviction:** an origin may use up to 60% of the disk, but storage in a Safari tab is deleted after seven days of Safari use without interaction with the site. Home Screen web apps have their own counter and are favored by `navigator.storage.persist()`. So ship manganese as an installable web app, request persistence, and still design for a profile that can vanish.
- **Checkpoints:** Safari has no `freeze` or `resume` events. Save session state when `visibilitychange` reports hidden.

### 4.10 Host shell, input and text

- **Browser UI is real DOM.** The address bar is a native text field, so the keyboard, autocorrect and accessibility work for free.
- **Input events** are converted to Blink input events and sent to the renderer's `WidgetInputHandlerManager`. The renderer sends back cursor, text-input state and selection bounds.
- **Text input needs a proxy.** Safari has no EditContext, no VirtualKeyboard API and no pointer lock. A hidden, focused `<textarea>` positioned at the caret receives composition events, which are translated for Blink's input-method controller. Safari 27.3's `interactive-widget` viewport key controls how the keyboard resizes the page.
- **Full screen** means the Home Screen web app. The Fullscreen API exits when a text field gains focus.
- **Deployment:** the host must send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` as real headers. If it sets a Content Security Policy, the policy must include `'wasm-unsafe-eval'`. The service-worker header trick hits an open Safari bug with concurrent Worker loads ([bug 322883](https://bugs.webkit.org/show_bug.cgi?id=322883)).
- **Accessibility:** canvas content is invisible to VoiceOver. Mirroring Blink's accessibility tree into the DOM is M6 work at the earliest.

The research did not reach how Flutter, Google Docs or Figma handle text input on iOS, reserved keyboard shortcuts, drag and drop, or file upload and download. M4 starts with that design work.

### 4.11 Security model

**What Safari still guarantees.** Guest code runs inside the Wasm sandbox of one origin. It can do nothing to the iPad or to other sites in Safari that the manganese page itself could not do.

**What manganese must guarantee itself.** Guest sites must be protected from each other, and all of the user's guest cookies and passwords live inside that one Safari origin.

- **M1–M5:** one renderer per tab. The same-origin policy is enforced by Blink inside the renderer, as in Chromium before Site Isolation.
- **M6:** one renderer per site, each with its own memory (the findings document's Tier 2).
- **Later:** engines inside cross-site iframes, once Safari ships Site Isolation (Tier 3).

**What a compromised renderer can do.** It can read and write its own memory and call any imported glue function with any arguments. Three rules follow:

1. **The JavaScript glue is the system-call surface.** Keep it minimal, audited, and free of dynamic code execution. A Worker's ambient authority — `fetch`, OPFS, new sockets — is reachable only if a glue function exposes it.
2. **Rings live outside both heaps**, so no instance can address another's memory.
3. **The services instance validates everything it receives.**

**Limits to state plainly.** Until Tier 3 exists, a renderer exploit combined with a glue bug reaches every guest site's cookies. There is no defense against Spectre-style leaks within the process. There is no Safe Browsing. Early builds should carry a warning not to use them for accounts that matter.

## 5. Build, toolchain and repository

**Fork model.** A permanent soft fork: this repository holds a Chromium pin, a patch stack and an overlay directory. The research did not compare fork-management models, so start with a plain patch stack and revisit at the first rebase.

**Which Chromium to pin.** Chrome has shipped a milestone every two weeks since M153; Extended Stable still moves every eight weeks.

- **Pin M160.** It is the new Extended Stable (branch 8195, V8 16.0) and carries long-term-support dates into September 2027. shotium's BSD patches are based on 155 and need a five-milestone rebase.
- **Hold the pin through M3.** Then move on the eight-week Extended Stable cadence. Do not chase two-week milestones.

**Toolchain.**

- **Emscripten 7.0.x.** Start as shotium did: the SDK's clang (LLVM 24, the same major version as Chromium's), the SDK's libc++, Chromium's existing secondary toolchain, `is_wasm` in GN and `BUILDFLAG(IS_ASMJS)` in C++. `build_config.h` already defines that flag for `__wasm__` and counts it as POSIX.
- **Later, evaluate Chromium's own clang** through `EM_LLVM_ROOT`, for the clang plugins and cross-language LTO. The libc++ mismatch (Emscripten ships 23.1.3; Chromium expects trunk with its own hardening) is the main open toolchain risk.
- **Rust:** add `wasm32-unknown-emscripten` to Chromium's Rust configuration and regenerate the crate build files. Chromium builds the standard library from source in-tree, so no new compiler is needed. Build with `panic=abort`.
- **Uniform flags across C++, Rust and system libraries:** `-pthread`, one exception format, `-msimd128`, no C++ exceptions, and Wasm-based `longjmp` for the few libraries that need it.
- **V8's snapshot:** for the simulator build, start with upstream's ia32-hosted `mksnapshot` and load the ARM builtins as data. For the backend, `mksnapshot` writes builtins as a Wasm object file linked into the module; running `mksnapshot` itself as Wasm under Node guarantees matching layouts.
- **Licence hygiene:** every dependency in the shipped page must be BSD-compatible. wisp-js and libcurl.js are LGPL, so they are for spikes and the server side only; the in-page Wisp client is written fresh from the CC BY specification. Puter's port is MPL and is a reference, not a source of code.
- **No dynamic linking.** Emscripten calls it experimental with threads, and LibreOffice's Wasm port concluded "you can't use modules and threads". Generated code is installed by manganese's own loader.
- **Ship without the name section.** In shotium the function names alone were 44 MiB, larger than the code.
- **Module splitting is deferred.** Emscripten's `wasm-split` integration is a profile-guided prototype, and each thread compiles the deferred module separately.

**Infrastructure.** The research did not reach checkout size or build times. Two data points: shotium's cold build is about 5,000 steps and 28 minutes on a 4-core runner, without V8 and with a stripped Blink; LibreOffice's Wasm link "possibly needs 64GB RAM". Plan for a builder with 32 or more cores, 128 GB of RAM and 300 GB of disk, plus a nightly CI job. The cloud container this plan was written in has 4 cores and 15 GB and cannot build Chromium.

**Tests.** Reuse upstream suites compiled to Wasm and run them under Node, desktop browsers and Safari:

- unit-test subsets for `base`, `url` and `net`;
- V8's mjsunit and test262 (orivon publishes pass counts to compare against);
- a web-platform-tests subset compared with reference Chromium;
- pixel comparisons against native rendering (shotium reports parity on 171 pages);
- soak tests on the iPad. The iOS Simulator's memory limits differ from a device's.

**Proposed repository layout:**

```
PIN                  Chromium revision and Emscripten version
patches/chromium/    patch stack: build, base, blink, v8, net, skia
engine/              C++ overlay mapped into the tree
  renderer/          thin embedder, built inside Blink
  services/          network-service host, socket factory, resolver
  ipc/               ring buffers and the Mojo bridge
  platform/          base and V8 platform code for Wasm
shell/               TypeScript host shell
relay/               relay configuration and deployment
spikes/              Phase 0 probes
tools/               fetch, patch, build, test
docs/                device matrix, decisions
```

## 6. Roadmap

Three workstreams run in parallel from M1: renderer (Blink and V8), services and relay (network and storage), and host shell (UI, input, presentation). M2 and M3 do not depend on each other.

### Phase 0 — Ground truth (3–5 weeks)

| Spike | What it does | Output |
|---|---|---|
| 0.1 Device probe | A static, cross-origin-isolated page you open on each iPad. It measures the items in section 10. | `docs/device-matrix.md` and the probe page |
| 0.2 Engine bring-up | Build V8's shell for wasm32 with the ARM simulator and run it in Safari 27.3 on a Mac and then an iPad: smoke tests, an mjsunit subset, five benchmarks. Prototype the backend's riskiest parts in isolation: tail-call versus switch dispatch, run-time module install, and ahead-of-time translation of a handful of ARM builtins. | Correctness, slowdown against Safari's own engine, module-install cost, JIT-pool behavior, a go or no-go on the translation shortcut |
| 0.3 Toolchain skeleton | Check out the pin, enable the Wasm toolchain and Rust target, and build `base`, `url`, `skia` and `net` with selected unit tests. | Test subsets green in Safari on an iPad; a Skia test draws to a canvas; nightly CI |
| 0.4 Relay smoke test | Deploy a Wisp server with authentication; from a Worker in Safari on an iPad, make TLS requests through it with an existing client such as libcurl.js. | Throughput, latency, backgrounding and backpressure behavior; server and auth choice |

**Gate G1.** Proceed to M1 when all three hold:

1. The simulator build passes the smoke tests in Safari on the iPad.
2. The device matrix shows at least 1.5 GB of usable footprint and at least three coexisting 512 MiB shared memories on the target iPad.
3. Worker stack depth is workable, with or without a JSPI stack hop.

If the second or third fails, the scope has to shrink before any porting starts.

### Engine track (parallel to M1–M6)

| Stage | Delivers | Exit criteria | Rough size |
|---|---|---|---|
| **E0** | Simulator build integrated in the renderer | Blink's bindings run; mjsunit subset passes | Part of M1–M2 |
| **E1** | Builtins and bytecode handlers as Wasm | test262 and mjsunit at parity with the simulator build; at least 10× faster than E0 | 6–10 months |
| **E2** | Baseline tier at run time | Same suites with the tier forced on; measurable gain on Speedometer 3 | 3–5 months |
| **E3** | Optimizing tier with deoptimization | Same suites under stress modes; M5's speed target met | 6–12 months |

M1–M4 ship on E0. M5's speed target needs at least E1, and "fast enough" in any real sense needs E2.

### Milestones

| Milestone | Delivers | Exit criteria (thresholds proposed, to be fixed at G1) |
|---|---|---|
| **M1 First pixels** (6–8 weeks) | A renderer instance in a Worker draws host-supplied static HTML and CSS with bundled fonts to a canvas on the iPad. V8 initializes but runs no page script. No network. | 30 static pages match native Chromium within a pixel tolerance. Cached cold start under 5 s. Renderer footprint under 300 MB. 100 create-and-destroy cycles without growth. |
| **M2 Scripts** (6–10 weeks) | V8 runs page script through Blink's bindings: DOM, events, timers, microtasks, promises. Oilpan collects between tasks. | An agreed web-platform-tests subset reaches 90% of reference Chromium's passes. A TodoMVC-class app works from local bytes. A one-hour soak stays inside the memory budget. |
| **M3 The live web** (6–8 weeks, parallel with M2) | Services instance with the network service over Wisp; the loader bridge; cookies and HSTS on OPFS; link clicks, redirects, back, forward, reload; certificate errors shown. | Article or landing pages of 25 mainstream sites load on the iPad. The relay's log shows only hosts and ports. A login to a test site survives a restart. |
| **M4 A browser you can use** (8–12 weeks) | Tabs, address bar and history; touch, trackpad and keyboard input; the text-input proxy with IME; clipboard; select popups; tab discard and restore; session restore; installable web app. | A 30-minute session across 20 sites with no tab kill. Typing works in forms on those sites, including one CJK input-method test. The session restores after a forced reload. |
| **M5 Fast enough** (10–16 weeks) | GPU compositing and compositor-driven scrolling; JIT tiers tuned for Safari; guest Web Workers; faster startup; full device pixel ratio. | Speedometer 3 completes with a score at or above the target set at G1. Scrolling holds 60 fps on 80% of test pages. Cached cold start under 3 s. |
| **M6 Beta** (8–12 weeks) | A renderer per site; relay authentication, quotas and self-hosting documentation; a root-store update channel; video through a host element; downloads and uploads; a basic accessibility mirror; crash recovery; licence and credits page; rebase to the current Extended Stable. | A public beta checklist, written during M5. |

**After the beta:** engines in cross-site iframes, guest WebGL and WebGPU, service workers, WebRTC over TURN-on-TCP, HTTP/3 over WebTransport datagrams, DevTools.

## 7. Starting budgets

These are opening positions for a target iPad, to be replaced by measured values after spike 0.1.

| Item | Starting budget | Why |
|---|---|---|
| Process footprint | 1.5 GB steady, 1.8 GB ceiling | Survives the 2 GB limit of iPhones and low-memory iPads |
| Renderer module | ≤ 80 MB uncompressed, ≤ 25 MB Brotli | Compile peak was measured at about 8× module size |
| Services module | ≤ 15 MB | `net/`, BoringSSL, SQLite |
| Renderer memory | 512 MiB fixed, 1 GiB on devices with headroom | Sum of declared sizes must fit the address-space cage |
| Services memory | 256 MiB fixed | |
| Live renderers | 2, or 3–4 with headroom | Others are discarded and reloaded on demand |
| Threads per renderer | 3 through M4, at most 5 in M5 | Each is a Worker with its own instance |
| Generated code | ≤ 32 MB of Wasm per renderer, with eviction | The 512 MB JIT pool is shared by the whole process |
| Generated function size | ≤ 32 KB | Stays clear of the optimization cliff and compile spike |
| Worker stack | Assume 512 KB | Set V8's and Blink's depth limits from measurement |
| Frame rate | 60 fps, 30 in Low Power Mode | Safari's cap |

## 8. Risks

| Risk | Early signal | Mitigation |
|---|---|---|
| **JavaScript is too slow on Safari.** v8-wasm's numbers come from other hosts; Safari interprets new code first and refuses to optimize large functions. | Spike 0.2 | Retune thresholds and function sizes; batch modules. Fall back to builtins-only. Set the M5 target from measured numbers, not hopes. |
| **Memory.** Compile peaks, per-thread instances and never-shrinking heaps against an undocumented, device-dependent limit. | Spike 0.1; M1 footprint | Small modules, few threads, fixed budgets, instance recycling, the governor. |
| **Stack overflow in a Worker.** Deep DOM or recursion kills the renderer. | Spike 0.1 | Depth guards; a JSPI stack hop for deep recursion; treat overflow as a recoverable tab crash. |
| **No stack scanning for Oilpan.** A long task cannot free DOM memory. | M2 soak | Budget headroom; break up work where the embedder controls it; `--spill-pointers` as a fallback. |
| **Toolchain.** The libc++ mismatch, Rust on Emscripten, and Emscripten's thread runtime (an audit in December 2026 found 64 of 105 new thread tests failing). | Spike 0.3 | Follow shotium's working recipe first; keep a small set of long-lived threads. |
| **Rebase treadmill.** Upstream moves every two weeks and does not keep unusual configurations green; the tvOS port "has been broken frequently". | First rebase after M3 | Pin Extended Stable; keep patches small and platform code in the overlay; own CI from Phase 0. |
| **The V8 backend is a compiler project.** It is the largest single item and must track V8's fast-moving internals at every rebase. | E1 slipping past M4 | Stage it (E0–E3); keep the simulator as a permanent fallback and test oracle; hook in at Turboshaft's machine level, the most stable seam. |
| **Slow JavaScript for a long time.** Until E1, script-heavy sites are close to unusable. | M2 | Set expectations; prioritize E1; test the translation shortcut in 0.2. |
| **Licence contamination.** An AGPL V8 port exists and is easy to stumble into. | Now | The clean-room rule in 4.5; a dependency licence check in CI. |
| **Relay setup is a barrier.** Every user must deploy a server before the first page loads. | M3 | One-command deployment; safe defaults (authentication, egress filtering); a setup screen that tests the connection. |
| **Safari regressions.** Shared-memory growth broke twice in three years; WebGPU and WebTransport are still settling. | Each Safari beta | Avoid the fragile features (no growth, WebGL2, WebSocket); run the probe page on every beta. |
| **Text input fidelity.** IME ordering and dictation bugs were fixed as late as 27.0 and 27.3. | M4 | Design work before M4; test matrix of keyboards and input methods. |
| **Sites that refuse to work.** Anti-bot systems, DRM, missing WebRTC. | M3 site list | Publish a compatibility list; do not promise parity. |

## 9. Decisions needed from you

1. **Licence: decided.** Chromium's BSD-style licence throughout, no AGPL, and you accepted the larger project. The research notes keep their summaries of v8-wasm's published design (4.5). I am not giving legal advice.
2. **Relay: decided.** Users bring their own; the project hosts none.
3. **Safari: decided.** Only the latest released version is supported, so workarounds for older releases are dropped as each new one ships.
4. **Which iPads do you have?** The budgets in section 7 depend on RAM class, and the lowest-memory device you care about sets them.
5. **Where will it be built?** Someone has to provide a persistent 32-core builder; the cloud sessions cannot.

Two spikes need none of these answers and no Chromium build: the device probe page (0.1) and the relay smoke test (0.4). They can start immediately.

## 10. What is still unverified

Everything below is scheduled for Phase 0. Until then, treat the matching statements in this plan as inference from source code or from a single report.

| Question | Why it matters | Resolved by |
|---|---|---|
| How slow is the simulator build in Safari, and does ahead-of-time translation of ARM builtins work? | How long JavaScript stays slow | 0.2 |
| Is tail-call dispatch faster or slower than a switch loop in Safari? | Backend design | 0.2 |
| What footprint kills the tab on each of your iPads? | Every memory budget | 0.1 |
| How many shared memories of 512 MiB and 1 GiB can coexist, and which get the fast path? | Number of live tabs | 0.1 |
| Do untouched pages of a fixed-size memory stay out of the footprint? | The fixed-size memory rule | 0.1 |
| How deep can Wasm recurse in a Worker at each of Safari's tiers, and on a JSPI stack? | Crash rate on deep pages | 0.1 |
| What are instantiate time and peak memory for 30, 60 and 120 MB modules, in one Worker and in several? | Module size budget; thread budget | 0.1 |
| Is compiled code shared between Workers that instantiate the same module? | Thread budget | 0.1 |
| What does creating thousands of small modules cost, is their code reclaimed, and what happens when the JIT pool fills? | JIT design | 0.1, 0.2 |
| Is multi-memory really enabled in shipping 27.3? It is on in the source preferences but absent from the release notes. | Ring-buffer access path | 0.1 |
| Does the pinned V8 handle a C++ heap without stack scanning the way 16.2 does? | Garbage collection | 0.3 |
| Which in-process compositor and GPU classes exist at the pin? | M5 design | M5 spike |
| Do Chromium's Rust bridges (cxx, Crubit) work on the Emscripten target? | Build | 0.3 |
| Wisp throughput, and WebSocket behavior when the tab is backgrounded | Networking design | 0.4 |

Topics the research did not reach at all: fork-management models, binary-size reference data, licensing and credits obligations for a Chromium derivative, accessibility, and how other canvas-rendered apps handle text input on iOS.

Two of the findings document's own references were never opened: the kite-lang.dev page and WebKit's WWDC25 post. The facts they were cited for are confirmed from release notes and source, except the list of WasmGC constraints, which was not checked and no longer matters once objects stay in linear memory.

## Sources

Full source lists are in the nine notes files. The sources this plan leans on most:

- **Safari and WebKit:** [Safari 27.3](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes), [27.0](https://developer.apple.com/documentation/safari-release-notes/safari-27-release-notes) and [26.4](https://developer.apple.com/documentation/safari-release-notes/safari-26_4-release-notes) release notes; WebKit source at tag `WebKit-7626.1.17` ([OptionsList.h](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/OptionsList.h), [WasmLimits.h](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmLimits.h), [Gigacage.h](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/bmalloc/bmalloc/Gigacage.h)); WebKit bugs [268816](https://bugs.webkit.org/show_bug.cgi?id=268816), [300780](https://bugs.webkit.org/show_bug.cgi?id=300780), [303387](https://bugs.webkit.org/show_bug.cgi?id=303387), [319818](https://bugs.webkit.org/show_bug.cgi?id=319818), [322883](https://bugs.webkit.org/show_bug.cgi?id=322883), [335741](https://bugs.webkit.org/show_bug.cgi?id=335741); WebKit's [storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/).
- **V8:** source at commit `873a5058` (16.2 candidate): [flag definitions](https://chromium.googlesource.com/v8/v8/+/873a505880e8203e738bac7109e9b7135d322321/src/flags/flag-definitions.h), [cpp-heap.cc](https://chromium.googlesource.com/v8/v8/+/873a505880e8203e738bac7109e9b7135d322321/src/heap/cppgc-js/cpp-heap.cc), [CI configuration](https://chromium.googlesource.com/v8/v8/+/873a505880e8203e738bac7109e9b7135d322321/infra/mb/mb_config.pyl); [JIT-less V8](https://v8.dev/blog/jitless).
- **Chromium:** source at commit `539fb854` (162.0.8252.0): [wasm toolchain](https://chromium.googlesource.com/chromium/src/+/main/build/toolchain/wasm/BUILD.gn), [build_config.h](https://chromium.googlesource.com/chromium/src/+/main/build/build_config.h), [frame_test_helpers.cc](https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/core/frame/frame_test_helpers.cc), [widget_base.cc](https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/platform/widget/widget_base.cc), [client_socket_factory.h](https://chromium.googlesource.com/chromium/src/+/main/net/socket/client_socket_factory.h), [Certificate Transparency for embedders](https://chromium.googlesource.com/chromium/src/+/main/net/docs/certificate-transparency.md); [two-week release cycle](https://developer.chrome.com/blog/chrome-two-week-release).
- **Prior art:** [shotium PR #45](https://github.com/sj817/shotium/pull/45) and its [porting notes](https://raw.githubusercontent.com/sj817/shotium/feat/wasm/apps/docs/wasm.md); [HeyPuter/firefox-wasm](https://github.com/HeyPuter/firefox-wasm); [v8-wasm](https://github.com/BrowserPorts/v8-wasm); orivon-node-wasm's [design](https://raw.githubusercontent.com/OrivonBrowser/orivon-node-wasm/main/docs/how-it-works.md) and [limits](https://raw.githubusercontent.com/OrivonBrowser/orivon-node-wasm/main/docs/limits.md); [sidebyside](https://github.com/michidk/sidebyside).
- **Toolchain:** [Emscripten ChangeLog](https://github.com/emscripten-core/emscripten/blob/main/ChangeLog.md), [pthreads](https://emscripten.org/docs/porting/pthreads.html), [module splitting](https://emscripten.org/docs/optimizing/Module-Splitting.html); [Rust's Emscripten target](https://doc.rust-lang.org/nightly/rustc/platform-support/wasm-unknown-emscripten.html).
- **Networking:** [Wisp protocol](https://github.com/MercuryWorkshop/wisp-protocol); [Cloudflare terms](https://www.cloudflare.com/terms/); [Deno Deploy acceptable use](https://docs.deno.com/deploy/acceptable_use_policy/); [Fly.io pricing](https://docs.fly.io/about/pricing).
