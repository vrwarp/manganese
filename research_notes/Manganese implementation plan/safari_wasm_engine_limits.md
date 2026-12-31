# Safari / JavaScriptCore WebAssembly engine capabilities and hard limits on iPadOS (state as of 2026-12-31)

Research was cut short by the coordinator; notes are dense and unpolished. All sources accessed 2026-12-31.
Conventions: **"27.3 tag"** = WebKit git tag `WebKit-7626.1.17` (its `Configurations/Version.xcconfig` says 626.1.17, matching Safari 27.3 build 20626.1.17), i.e. the shipping engine. **"main"** = WebKit `main` at 627.1.13, i.e. unreleased future Safari. Source was read via `https://raw.githubusercontent.com/WebKit/WebKit/<ref>/<path>`; short paths below are relative to that. Labels: **INFERENCE** = derived by me, **UNVERIFIED** = not checked against a source in this session.

## 1. Current Safari versions (stable, beta, iPadOS versions, iPad models)

### Takeaway
Stable is Safari 27.3 (released 2026-12-14, iPadOS 27.3); beta is Safari 27.4 beta (2026-12-15, iPadOS 27.4 beta). Which iPad models run iPadOS 27 was not researched.

### Cited Findings
- Safari 27.3: "Released December 14, 2026 — 27.3 (20626.1.17)", available for iOS 27.3, iPadOS 27.3, visionOS 27.3, macOS 27.3, macOS 26, macOS Sequoia — [Safari 27.3 release notes](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes)
- Safari 27.4 beta: "Released December 15, 2026 — 27.4 beta (20626.2.3)", for iOS/iPadOS/visionOS/macOS 27.4 beta; its notes list no WebAssembly changes (forms, rendering, WebRTC fixes only) — [Safari 27.4 beta release notes](https://developer.apple.com/documentation/safari-release-notes/safari-27_4-release-notes)
- Safari 27.0: "Released September 14, 2026 — 27.0 (20625.1.29)", for iOS 27, iPadOS 27, visionOS 27, macOS 27, macOS 26, macOS Sequoia — [Safari 27 release notes](https://developer.apple.com/documentation/safari-release-notes/safari-27-release-notes)
- Safari 27.1: released October 23, 2026, build 20625.1.29, "available for iOS 27.1" only (foldable-device features); Safari 27.2: released October 26, 2026, build 20625.2.8, iOS/iPadOS 27.2 — [27.1 notes](https://developer.apple.com/documentation/safari-release-notes/safari-27_1-release-notes), [27.2 notes](https://developer.apple.com/documentation/safari-release-notes/safari-27_2-release-notes)
- Earlier line: Safari 26.0 Sept 15 2025 (20622.1.22); 26.2 Dec 12 2025 (20623.1.14); 26.4 Mar 24 2026 (20624.1.16); 26.5 May 11 2026; 26.6 July 27 2026 (20624.4.5) — [Safari 26 notes](https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes), [26.2](https://developer.apple.com/documentation/safari-release-notes/safari-26_2-release-notes), [26.4](https://developer.apple.com/documentation/safari-release-notes/safari-26_4-release-notes), [26.6](https://developer.apple.com/documentation/safari-release-notes/safari-26_6-release-notes)
- WebKit `main` is already at version 627.1.13 — [Version.xcconfig on main](https://raw.githubusercontent.com/WebKit/WebKit/main/Configurations/Version.xcconfig)

### Inferences
- INFERENCE: WebKit branch/tag numbering maps to Safari builds (7619 = Safari 18.0, 7620 = 18.2, 7621 = 18.4, 7622 = 26.0, 7623 = 26.2, 7624 = 26.4–26.6, 7625 = 27.0–27.2, 7626 = 27.3). Based on build numbers in the release notes matching branch names; used throughout these notes.
- The 27.1/27.2 dates (three days apart) are as Apple's pages state them; not cross-checked elsewhere.

### Gaps
- Which iPad models can run iPadOS 27 / 27.3: not researched.
- Safari Technology Preview 256–259 exist (search-result titles only); contents not read.

## 2. Feature support by Safari version on iOS/iPadOS

### Takeaway
Safari 27.3 ships Memory64 (with 64-bit tables), multi-memory, relaxed SIMD, JSPI (27.0), GC, tail calls, exnref exceptions, typed function references and JS string builtins. Not shipped: core stack switching, custom page sizes, memory.discard, shared-everything threads, ESM integration, wide arithmetic.

### Cited Findings
- Threads: "Added support for WebAssembly atomic instructions in the Threading specification" in Safari 14.1 (iOS/iPadOS 14.5, Apr 26 2021) — [Safari 14.1 notes](https://developer.apple.com/documentation/safari-release-notes/safari-14_1-release-notes)
- SharedArrayBuffer "Re-enabled ... for sites that use COOP and COEP"; "Expanded addressable memory to 4 GB"; "Added zero-cost exception handling" (legacy EH) in Safari 15.2 (Dec 13 2021) — [Safari 15.2 notes](https://developer.apple.com/documentation/safari-release-notes/safari-15_2-release-notes)
- SIMD ("Added support for WASM SIMD"), `Atomics.waitAsync`, growable SharedArrayBuffer, resizable ArrayBuffer in Safari 16.4 (Mar 27 2023) — [Safari 16.4 notes](https://developer.apple.com/documentation/safari-release-notes/safari-16_4-release-notes)
- "Added support for Wasm garbage collection" and "Wasm Tail Calls" in Safari 18.2 (Dec 11 2024) — [Safari 18.2 notes](https://developer.apple.com/documentation/safari-release-notes/safari-18_2-release-notes)
- "Added support for JIT-less Wasm", "the new Wasm Exception Specification" (try_table/exnref), "relaxed laneselect SIMD instructions", `Atomics.pause` in Safari 18.4 (Mar 31 2025) — [Safari 18.4 notes](https://developer.apple.com/documentation/safari-release-notes/safari-18_4-release-notes)
- "Added support for an in-place interpreter for Wasm" and "`WebAssembly.JSTag` to enable modern wasm exception handling"; also "Fixed an issue causing `wasm-unsafe-eval` to not get parsed as a valid CSP keyword" in Safari 26.0 — [Safari 26 notes](https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes)
- `WebAssembly.Memory.prototype.toFixedLengthBuffer()` / `toResizableBuffer()` and "Wasm JS String Builtins" in Safari 26.2; `compileOptions` on `compileStreaming`/`instantiateStreaming` in Safari 26.6 — [26.2 notes](https://developer.apple.com/documentation/safari-release-notes/safari-26_2-release-notes), [26.6 notes](https://developer.apple.com/documentation/safari-release-notes/safari-26_6-release-notes)
- "Added support for WebAssembly JavaScript Promise Integration (JSPI)" in Safari 27.0 — [Safari 27 notes](https://developer.apple.com/documentation/safari-release-notes/safari-27-release-notes)
- "Added support for relaxed SIMD instructions" and "Added support for WebAssembly Memory64" in Safari 27.3; also `traceStack` on `WebAssembly.Exception`; removed the `type` field of the unfinished JS Type Reflection proposal from `Module.imports()/exports()` — [Safari 27.3 notes](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes)
- At the 27.3 tag the feature flags are: `WasmMemory64Enabled`, `WasmMultiMemoryEnabled`, `WasmRelaxedSIMDEnabled`, `WasmSIMDEnabled`, `WasmTailCallsEnabled`, `JSPIEnabled`, `WasmJSStringBuiltinsEnabled`, `WasmMemoryToBufferAPIsEnabled` = status stable, default true. `WasmWideArithmeticEnabled`, `WasmJSTypesEnabled`, `WebAssemblyESMIntegrationEnabled` = status testable, default false — [UnifiedWebPreferences.yaml @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/WTF/Scripts/Preferences/UnifiedWebPreferences.yaml)
- At the Safari 27.0 and 27.2 tags the JSC options were `useWasmMemory64, false`, `useWasmMultiMemory, false`, `useWasmRelaxedSIMD, false`, `useJSPI, true`, so Memory64 and multi-memory first ship in 27.3 — [OptionsList.h @ WebKit-7625.1.29](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7625.1.29/Source/JavaScriptCore/runtime/OptionsList.h), [@ WebKit-7625.2.8](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7625.2.8/Source/JavaScriptCore/runtime/OptionsList.h)
- Table64 is included: the 27.3 section parser reads a 64-bit flag for table limits (`isTable64`) under the same `useWasmMemory64` gate ("Memory64 is not enabled" otherwise) — [WasmSectionParser.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmSectionParser.cpp)
- Custom page sizes are not supported: limits flags are valid only within mask `0x07` (has-max, shared, 64-bit), at the 27.3 tag and on main — [WasmSectionParser.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmSectionParser.cpp)
- A shared memory must declare a maximum ("shared memory must have a maximum size") and needs the Wasm fault signal handler ("shared memory is not enabled" if `useWasmFaultSignalHandler` is off) — [WasmSectionParser.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmSectionParser.cpp)
- A single module may not mix legacy exceptions and `try_table`: compile fails with "Module uses both legacy exceptions and try_table" (`disallowMixedWasmExceptions` defaults true) — [WasmEntryPlan.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmEntryPlan.cpp)
- No occurrences of `memory.discard`, `cont.new`/`resume` (core stack switching) or `struct.atomic` (shared-everything threads) in the 27.3 opcode table and parsers — [wasm.json @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/wasm.json)
- Typed function references option defaults true on the safari-7619 branch, and GC/tail calls flip to true on safari-7620 — [OptionsList.h @ safari-7619-branch](https://raw.githubusercontent.com/WebKit/WebKit/safari-7619-branch/Source/JavaScriptCore/runtime/OptionsList.h), [@ safari-7620-branch](https://raw.githubusercontent.com/WebKit/WebKit/safari-7620-branch/Source/JavaScriptCore/runtime/OptionsList.h)
- Branch hinting: a `metadata.code.branch_hint` custom-section parser file exists on every branch back to safari-7616 — [WasmBranchHintsSectionParser.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmBranchHintsSectionParser.cpp)
- caniuse lists Memory64 support from Safari 27.3 and iOS Safari 27.3 (Chrome 133, Firefox 134) — [caniuse wf-wasm-memory64](https://caniuse.com/wf-wasm-memory64)

### Inferences
- INFERENCE: typed function references shipped in Safari 18.0 and extended-const in 17.4 (from option defaults on the 7619/7618 branches; neither appears in the release notes I read).
- Multi-memory is on by default in 27.3 per the preferences file but is absent from the 27.3 release notes: an omission in the notes, not a conflict in the code.
- Wide arithmetic is stable/default-true on main, so it should arrive in a later release (version unknown).

### Gaps
- Not checked against webassembly.org/features, webstatus.dev or MDN BCD.
- Whether branch hints are actually used by BBQ/OMG, and the first Safari version that honoured them: not determined.
- Whether iOS/iPadOS builds differ from macOS in any feature flag: not checked (the flags above carry no platform condition in the yaml entries I read).

## 3. JavaScriptCore Wasm tiering (IPInt, BBQ, OMG), lazy/eager compile, caching, Workers, JIT-less contexts

### Takeaway
In Safari 27.3, `WebAssembly.compile()` validates every function and builds interpreter (IPInt) metadata but emits no machine code; each function is JIT-compiled individually only after it gets hot (BBQ, then OMG). New code therefore always starts interpreted, and with JIT off everything stays in the interpreter.

### Cited Findings
- Defaults at the 27.3 tag: `useWasmIPInt` = true on ARM64/x86-64, `useBBQJIT` true, `useOMGJIT` true, `useWasmOSR` true, IPInt prologue/loop/epilogue OSR true, `useWasmIPIntSIMD` true, `freeRetiredWasmCode` true ("free BBQ/OMG-OSR wasm code once it's no longer reachable") — [OptionsList.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/OptionsList.h)
- Tier-up thresholds at the 27.3 tag: `thresholdForBBQOptimizeAfterWarmUp` 150, `thresholdForBBQOptimizeSoon` 50, `thresholdForOMGOptimizeAfterWarmUp` 50000, `thresholdForOMGOptimizeSoon` 500, `omgTierUpCounterIncrementForLoop` 1, `omgTierUpCounterIncrementForEntry` 15, `maximumOMGCandidateCost` 100000 — [OptionsList.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/OptionsList.h)
- On main the thresholds are 100 (BBQ) and 25000 / 250 (OMG) with a new cost model (`wasmTierUpCountPerCall` 5, per-opcode and per-loop charges, function-size scaling) — [OptionsList.h @ main](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/JavaScriptCore/runtime/OptionsList.h)
- Module compile at the 27.3 tag: `IPIntPlan::compileFunction` runs `parseAndCompileMetadata` for every function and creates an `IPIntCallee` whose entrypoint is the shared interpreter thunk; work is split into byte-sized chunks (`wasmSmallPartialCompileLimit` 5000 / `wasmLargePartialCompileLimit` 20000) across Wasm compiler threads — [WasmIPIntPlan.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmIPIntPlan.cpp), [WasmEntryPlan.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmEntryPlan.cpp)
- BBQ compilation is per function (`BBQPlan` takes one function index plus its profiled IPInt callee) and allocates code with `JITCompilationCanFail` — [WasmBBQPlan.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmBBQPlan.cpp)
- main only: `useWasmIPIntLazyParsing` = true — "IPInt should lazily generate metadata on first call to a function. This defers function-body validation until first call for Module/compile/instantiate while WebAssembly.validate() stays eager." A non-standard `eagerValidate` option exists behind `acceptEagerWasmValidationOption` (default false). Neither option exists at the 27.3 tag — [OptionsList.h @ main](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/JavaScriptCore/runtime/OptionsList.h)
- JIT off: `disableAllWasmJITOptions()` turns off BBQ and OMG and keeps SIMD only if IPInt SIMD is on; `useWasm` stays on, so Wasm runs in IPInt — [Options.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/Options.cpp)
- main only: option presets. `Preset::LockdownMode` sets `useWasm() = false` and disables all signal-handler-based options (SharedArrayBuffer, Wasm fast memory, fault handler); `Preset::EnhancedSecurity` disables DFG/FTL/RegExp/DOM/CSS JITs and OMG, leaving BBQ. This preset code is absent from the 27.3 tag — [Options.cpp @ main](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/JavaScriptCore/runtime/Options.cpp)
- History of defaults: IPInt option first appears (default false) on safari-7617; becomes default on safari-7622 (Safari 26.0); the old Wasm LLInt options are gone on safari-7623 — [OptionsList.h @ safari-7622-branch](https://raw.githubusercontent.com/WebKit/WebKit/safari-7622-branch/Source/JavaScriptCore/runtime/OptionsList.h), [@ safari-7623-branch](https://raw.githubusercontent.com/WebKit/WebKit/safari-7623-branch/Source/JavaScriptCore/runtime/OptionsList.h)
- Safari 27.0 "Fixed `WebAssembly.Memory` and `WebAssembly.Module` to align their cloning and transferring behavior with `SharedArrayBuffer`" — [Safari 27 notes](https://developer.apple.com/documentation/safari-release-notes/safari-27-release-notes)

### Inferences
- INFERENCE: IPInt is an in-place interpreter, so the original module bytes stay resident for the module's lifetime (100–200 MB) in addition to per-function metadata; the metadata size ratio was not measured or sourced.
- INFERENCE: a generated "hot path" module gains nothing until each function has run ~150 tier-up counts in the interpreter, and peak code only after OMG (50000). Emitting fewer, larger, loop-containing functions reaches JIT sooner than many tiny call-once functions.
- INFERENCE: when lazy parsing ships, `compile()` of a large module becomes much cheaper but validation errors move to first call; the release that carries it is unknown.

### Gaps
- Streaming compilation details (`compileStreaming` behaviour, whether it parallelises while downloading): files downloaded but not read.
- Whether compiled code or metadata is cached across page loads: not found, not checked. UNVERIFIED either way.
- Whether a `WebAssembly.Module` posted to a Worker shares compiled code: only confirmed that structured-clone tags for Wasm modules and memories exist in `SerializedScriptValue.cpp`; sharing semantics UNVERIFIED.
- How Safari 27.3's Lockdown Mode treats Wasm (disabled vs. interpreter-only): UNVERIFIED. The main-branch preset disables Wasm outright, which sits oddly with the 18.4 "JIT-less Wasm" and 26.0 interpreter notes.
- webkit.org/blog/16993 was not opened in this session.

## 4. JavaScriptCore implementation limits (WasmLimits.h and related)

### Takeaway
Module size is capped at 1 GiB and a single function body at 7,654,321 bytes, so a 100–200 MB module fits; the limits are identical at the 27.3 tag and on main, and the only iOS-specific limits are the memory ones in section 5.

### Cited Findings
- `maxModuleSize` = 1024·1024·1024 bytes; `maxFunctionSize` = 7,654,321; `maxFunctionLocals` = 50,000; `maxFunctionParams` = 1000; `maxFunctionReturns` = 1000 — [WasmLimits.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmLimits.h)
- `maxTypes`, `maxFunctions`, `maxImports`, `maxExports`, `maxExceptions`, `maxGlobals` = 1,000,000 each; `maxDataSegments` = 100,000; `maxMemories` = 100; `maxTables` = 100,000; `maxTableEntries` = 10,000,000 — [WasmLimits.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmLimits.h)
- GC limits: `maxStructFieldCount` 10,000; `maxArrayNewFixedArgs` 10,000; `maxRecursionGroupCount` 1,000,000; `maxSubtypeDepth` 63; `maxArraySizeInBytes` 1<<30 — [WasmLimits.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmLimits.h)
- `maxMemory32Pages` = 65,536 pages (4 GiB); `maxMemory64Pages` = `PageCount::maxPageCount` (declarative: the whole i64 address space); `MAX_ARRAY_BUFFER_SIZE` = 1<<34 (16 GiB) on 64-bit — [PageCount.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/PageCount.h)
- Stack: `maxPerThreadStackUsage` 5 MB, `softReservedZoneSize` 128 KB, `reservedZoneSize` 64 KB; the JS/Wasm stack limit is computed from the thread's real stack bounds, capped at 5 MB — [OptionsList.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/OptionsList.h), [VM.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/VM.cpp)
- Tables allocate storage rounded up to a power of two (`allocatedLength` = `roundUpToPowerOfTwo(length)`) — [WasmTable.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmTable.cpp)

### Inferences
- I diffed `WasmLimits.h` between the 27.3 tag and main: only namespace formatting differs.
- INFERENCE: with 1,000,000 functions max, a Chromium-scale module must stay under that count after linking; Chromium-size binaries can exceed it without aggressive dead-code elimination (function count of the target build is unknown here).

### Gaps
- No explicit Wasm call-depth constant found; depth is bounded by native stack (section 9).

## 5. Wasm linear memory on iOS/iPadOS

### Takeaway
On iOS/iPadOS in Safari 27.3 one linear memory can be at most 4 GiB whether it is wasm32 or Memory64, a shared memory reserves its whole declared maximum of address space at creation, and all Wasm memories and ArrayBuffers share one 16 GB address-space cage with at most three guard-page ("fast") memories. Memory64 adds no capacity on iPad and loses the fast path.

### Cited Findings
- iOS family is flagged as lacking capacity for a large cage: `hasCapacityToUseLargeGigacage = false` when `BPLATFORM(IOS_FAMILY)`; `primitiveAddressSpaceBudget` = 16 GB there versus 64 GB elsewhere; identical at tag and main — [Gigacage.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/bmalloc/bmalloc/Gigacage.h)
- The Gigacage is enabled on iOS/iPadOS ARM64 (`GIGACAGE_ENABLED` when `!BPLATFORM(IOS_FAMILY) || BPLATFORM(IOS)`) — [BPlatform.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/bmalloc/bmalloc/BPlatform.h)
- `maxGrowableBufferReservationBytes = Gigacage::primitiveAddressSpaceBudget / 4`, with the comment "A growable buffer reserves its whole maximum up front while only its initial size is charged against the physical budget ... Nothing bounds the total across buffers" — [BufferMemoryHandle.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/BufferMemoryHandle.h)
- `maxAllocatableBytes(addressType) = min(maxBufferByteLength(addressType), maxGrowableBufferReservationBytes)`; creation returns null (OOM error) if the initial size exceeds it and `grow` returns `OutOfMemory` beyond it — [WasmMemory.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmMemory.cpp)
- Fast ("signaling") memory is used only when `useWasmFastMemory` is on and the memory is not 64-bit; each one reserves 4 GiB plus a redzone of 128 Wasm pages from the Primitive Gigacage — [WasmMemory.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmMemory.cpp), [BufferMemoryHandle.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/BufferMemoryHandle.cpp)
- `maxNumWasmFastMemories` = `hasCapacityToUseLargeGigacage() ? 8 : 3`, so 3 on iOS family; reaching half the maximum triggers an async full GC, and when no slot is free the memory silently falls back to bounds-checked mode — [OptionsList.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/OptionsList.h), [BufferMemoryHandle.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/BufferMemoryHandle.cpp)
- Bounds-checked shared memory: reserves `min(declared maximum, allocatable)` bytes of virtual space up front, protects the tail no-access, grows in place; creation fails (null → OOM) if the reservation fails — [WasmMemory.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmMemory.cpp)
- Bounds-checked non-shared memory: `grow` allocates a new region of the new size, `memcpy`s the old contents and swaps; fast memory grows by changing page protection in place — [WasmMemory.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmMemory.cpp)
- Accounting cap on the sum of current Wasm memory sizes: `memoryLimit()` = `ramSize() * 3` ("We allow people to 'commit' more wasm memory than there is on the system ... There is some chance that this gets us jettisoned") — [BufferMemoryHandle.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/BufferMemoryHandle.h)
- On iOS family `ramSize()` is min(device RAM, the process's jetsam `memlimit_active`), rounded up to 128 MB; a negative `memlimit_active` means no jetsam cap — [AvailableMemory.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/WTF/wtf/AvailableMemory.cpp)
- History: fast-memory count was a flat 4 through Safari 17.x branches; the `? 8 : 3` form appears on safari-7619 (Safari 18.0) — [OptionsList.h @ safari-7618-branch](https://raw.githubusercontent.com/WebKit/WebKit/safari-7618-branch/Source/JavaScriptCore/runtime/OptionsList.h), [@ safari-7619-branch](https://raw.githubusercontent.com/WebKit/WebKit/safari-7619-branch/Source/JavaScriptCore/runtime/OptionsList.h)
- Apple engineer Ben Nham, 2024-03-13: "Currently the Gigacage supports 2GB of allocations on iOS"; later (2024-05-15) says the ~2 GB typed-array limit "is fixed by" 277124@main, which increases the Gigacage size on iOS — [WebKit bug 268816](https://bugs.webkit.org/show_bug.cgi?id=268816)
- Mark Lam, 2024-05-15: the team "increased the Gigacage to accommodate WAsm memory" (bug 272171) and enabled Wasm fast memory on iOS (bug 272232, RESOLVED FIXED). Justin Michaud in the same bug: Wasm memory and SharedArrayBuffer share the Gigacage, so over-allocating Wasm can make later SAB or typed-array allocations fail — [WebKit bug 269937](https://bugs.webkit.org/show_bug.cgi?id=269937)
- Apple DTS (Jun–Jul 2026): on iPadOS 26.4/26.5 JavaScriptCore reserved more address space than needed on lower-memory devices (WebKit bug 315240), causing virtual-address-space exhaustion crashes at roughly 1.26 GB footprint on 3 GB iPads; stated fixed from iPadOS 26.6 beta 5 — [Apple Developer Forums thread 826325](https://developer.apple.com/forums/thread/826325)

### Inferences
- INFERENCE (arithmetic on the constants above): on iOS family 16 GiB / 4 = 4 GiB per-memory ceiling for both address types (Memory64's own bound would be 16 GiB). Not confirmed on a device.
- INFERENCE: three fast memories consume about 12.02 GiB of the 16 GiB cage, leaving under 4 GiB of address space for every other ArrayBuffer and every bounds-checked or shared memory in the process. A design with one large memory per renderer Worker gets at most three fast memories per WebContent process; further memories work but pay explicit bounds checks.
- INFERENCE: a shared memory that misses a fast slot reserves exactly its declared maximum, so many Workers each declaring a 2–4 GiB maximum can exhaust the cage and fail at creation; declare the smallest workable maximum.
- INFERENCE: a non-shared bounds-checked memory transiently needs old + new size during `grow`, so prefer shared memories (in-place growth) or fast memories.
- INFERENCE: with a 2 GB jetsam limit the 3× accounting cap is about 6 GB, so jetsam, not this cap, is the binding physical limit.

### Gaps
- Emscripten guidance (`MAXIMUM_MEMORY` on iOS and related issues) was not researched.
- WebKit bugs 255103 (OOM with `shared: true` on iOS 16.4), 256023 (256 MB memory fails after repeated reloads), 260017, 269777 and 218693 surfaced in search summaries only; not opened, current status unknown.
- Whether fast memory is really active inside Safari's WebContent sandbox on iPadOS 27.3 (it depends on the Mach exception handler policy): UNVERIFIED on device.
- Whether memory is returned to the OS when a memory or Worker is destroyed, and how quickly: not checked.

## 6. WebContent process memory ceiling (jetsam) on iPadOS

### Takeaway
The "~2 GB ActiveHard" figure is an iPhone number. WebKit's own source says iPads impose no per-process jetsam limit on WebContent and are bounded instead by a device-dependent global task limit; the only iPad data points found are "4GB+" (Apple, 2024) and a kill at 5120 MiB (third party, 8 GB iPad Air M3). No per-RAM-class table could be established.

### Cited Findings
- WebKit main, source comment: "On iOS, the jetsam limit can be 1.5GB (soft), 2GB (hard), or global Mach task limit based on device. Default to 2GB here to be safe." — [MemoryFootprintMonitor.cpp @ main](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebKit/UIProcess/MemoryFootprintMonitor.cpp)
- Same file: "Desktop class devices (e.g. iPads) don't impose a per-process jetsam limit on WebContent. Check this up front ... since the task limit on low-RAM iPads may not be large enough to trigger it." For those devices the limit is read from sysctl `kern.max_task_pmem` (MB), falling back to physical RAM — [MemoryFootprintMonitor.cpp @ main](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebKit/UIProcess/MemoryFootprintMonitor.cpp)
- "Desktop class" means device class iPad or Mac — [Device.cpp @ main](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebCore/PAL/pal/system/ios/Device.cpp)
- That monitor is new on main (file is absent at the 27.3 tag): the UI process polls every 30 s and terminates a page whose WebContent footprint exceeds the limit; at the 27.3 tag WebKit's own periodic kill monitor is Mac-only, so iPadOS 27.3 relies on the kernel — [MemoryFootprintMonitor.cpp @ main](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebKit/UIProcess/MemoryFootprintMonitor.cpp), [PlatformEnableCocoa.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/WTF/wtf/PlatformEnableCocoa.h)
- Apple engineer Ben Nham, 2024-03-13: "On iPhones, for most devices, the limit is 1.5GB"; on iPad "the WebContent process has a higher memory limit, which differs by device", for an 8 GB device "in the 4GB+ range". Alexey Proskuryakov, 2024-05-15: "I do not think that this is documented by Apple." — [WebKit bug 268816](https://bugs.webkit.org/show_bug.cgi?id=268816)
- Apple Frameworks Engineer, April 2026: "iPhones do indeed have stricter jetsam limits than iPads." Thread shows an iPhone 17 Pro (12 GB) log "com.apple.WebKit.WebContent ... exceeded mem limit: ActiveHard 2048 MB (fatal)", in Safari and in WKWebView; the same page ran on iPad Pro 2018 and 2025 — [Apple Developer Forums thread 823061](https://developer.apple.com/forums/thread/823061)
- The findings document's citation: issue opened Nov 20 2026, closed Nov 21 2026; iPhone 17 Pro on iOS 26.5 only; WebContent killed "at the ActiveHard limit (2,097,154 KiB)"; no iPad measurement — [leehack/llama-web-bridge issue 257](https://github.com/leehack/llama-web-bridge/issues/257)
- Third-party measurement, Oct–Nov 2026: iPhone 16e (8 GB) on iOS 26.1 and 27.0.1 killed at "ActiveHard 2048 MB", limits "active 2048 inactive 2048"; an iPad Air 11-inch M3 (8 GB, iPadOS 26.4) was killed at 5120 MiB. The author also states WebGPU buffers and textures are charged to the web process — [musetric issue 1088](https://github.com/musetric/musetric/issues/1088)
- The increased-memory-limit entitlement "does not change anything for the WebContent process"; request closed WONTFIX (May 2024) — [WebKit bug 274637](https://bugs.webkit.org/show_bug.cgi?id=274637)
- WebKit measures its own footprint as `task_vm_info.phys_footprint` — [AvailableMemory.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/WTF/wtf/AvailableMemory.cpp)
- Justin Michaud (Apple), 2024-02-23: asking for more Wasm memory does not itself cause a kill; being killed after growing and then allocating outside Wasm is expected, and "We really do need a better solution here." — [WebKit bug 269937](https://bugs.webkit.org/show_bug.cgi?id=269937)
- 2021 press reports: apps on the 16 GB M1 iPad Pro were limited to about 5 GB, raised to 12 GB on iPadOS 15 with an entitlement — [MacRumors, 2021-05-28](https://www.macrumors.com/2021/05/28/ipados-limits-app-ram-even-on-m1-ipad-pro/), [MacRumors, 2021-09-17](https://www.macrumors.com/2021/09/17/ipados-15-up-to-12gb-ram-high-end-ipad-pro/)

### Inferences
- INFERENCE: a ~2 GB budget is a safe design floor (it also covers iPhones), but stating it as the iPadOS ceiling is not supported; the real iPad ceiling is higher and unknown per model, and may be lower than expected on low-RAM iPads.
- INFERENCE: the 12 GB app figure does not transfer to Safari, since the entitlement that unlocks it has no effect on WebContent.
- INFERENCE: two distinct failure modes exist: jetsam on physical footprint, and virtual-address-space exhaustion (thread 826325), which no footprint metric predicts.

### Gaps
- Actual `kern.max_task_pmem` values for 4, 6, 8, 12 and 16 GB iPads: not found. Third-party tables disagree by more than 2× and describe apps, not WebContent; treat as unreliable ([ios-ai-ram-matrix](https://github.com/zsqdx/ios-ai-ram-matrix), [amgres blog](https://amgres.com/blog/ios-memory-jetsam-flutter)).
- Differences between Safari tabs, home-screen web apps and WKWebView on iPad: not established (only the iPhone thread says Safari and WKWebView behave alike).
- Whether GPU-process and network-process memory count separately; how JIT code and decoded images are attributed: UNVERIFIED.
- What the user sees on a kill, and any in-page memory introspection API: not researched.
- Changes across iOS 17, 18, 26, 27 beyond the items above: not researched.

## 7. JIT executable memory pool in JSC on iOS

### Takeaway
The JIT pool is a fixed 512 MB reservation on ARM64, shared by everything in the WebContent process. When it fills, Wasm tier-up fails quietly and functions keep running in the interpreter, but must-succeed stubs (including per-import stubs created for each new module) crash the process.

### Cited Findings
- `fixedExecutableMemoryPoolSize` = 512 MB on ARM64 with jump islands, 128 MB without, 1 GB on x86-64; a build define or the `jitMemoryReservationSize` option can override it — [ExecutableAllocator.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/jit/ExecutableAllocator.cpp)
- Jump islands are on whenever the JIT is enabled on 64-bit ARM64 — [PlatformEnable.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/WTF/wtf/PlatformEnable.h)
- `executablePoolReservationFraction` = 0.25: "can fail" allocations are refused once usage would pass the available portion ("Don't allow allocations if we are down to reserve"); a failed must-succeed allocation logs "Ran out of executable memory while allocating" and calls `CRASH()` — [ExecutableAllocator.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/jit/ExecutableAllocator.cpp)
- The allocator is a process-global singleton (`g_jscConfig.fixedVMPoolExecutableAllocator`) — [ExecutableAllocator.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/jit/ExecutableAllocator.cpp)
- BBQ uses `JITCompilationCanFail`; on failure the plan fails with "Out of executable memory while tiering up function at index N" and marks the function's tier-up status Failed, leaving it in IPInt. OMG also allocates with `JITCompilationCanFail` — [WasmBBQPlan.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmBBQPlan.cpp), [WasmOMGPlan.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmOMGPlan.cpp)
- Each imported function of each module gets its own Wasm→Wasm stub allocated with `JITCompilationMustSucceed` (source FIXME: "Consider uniquify the stubs based on signature + index to see if this saves memory"); the main Wasm→JS import stub is also must-succeed — [WasmBinding.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmBinding.cpp), [WasmToJS.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/js/WasmToJS.cpp)
- Module compilation generates both stub kinds for every function import when the JIT is on, and has a failure path "Out of executable memory at stub generation" — [WasmEntryPlan.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmEntryPlan.cpp)

### Inferences
- INFERENCE (arithmetic, assuming the ARM64 near-jump range of 128 MB, which I did not open the assembler header to confirm): islands take 16 MB per 112 MB region, leaving about 448 MB for code, of which about 336 MB is usable by can-fail JIT (JS baseline/DFG/FTL plus Wasm BBQ/OMG) before tier-up starts failing.
- INFERENCE: the pool is the shared budget for the main thread and all Workers, so a 100 MB+ module can saturate it once enough functions tier up, after which newer generated modules stay interpreted.
- INFERENCE: generated modules should import as few functions as possible (use a shared table plus `call_indirect`, or batch many functions per module) to limit must-succeed stub allocations and crash risk.

### Gaps
- Whether Apple's shipping iOS build overrides the pool size: UNVERIFIED (no override in the public platform headers I searched).
- Real BBQ/OMG code-size expansion ratios for a large C++ module: not measured or sourced.
- WebKit bug 304810 (optimizing-compiler memory spike with Asyncify builds; repro at [frankhinek/webkit-wasm-compiler-memory-repro](https://github.com/frankhinek/webkit-wasm-compiler-memory-repro)) seen in search results only; not opened.

## 8. Cost and limits of many small dynamically created modules

### Takeaway
Nothing in source caps the number of modules, but each one costs interpreter metadata plus JIT stubs per function import, starts in the interpreter, and competes for the shared 512 MB JIT pool; reclamation on dropping references is plausible but was not verified.

### Cited Findings
- Per-module, per-function-import executable stubs (Wasm→Wasm and Wasm→JS) are generated at compile time when the JIT is on — [WasmEntryPlan.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmEntryPlan.cpp)
- The Wasm→Wasm import stub loads the target instance, reloads the memory base/size registers and far-jumps, so a cross-module direct call pays an extra indirection and context switch — [WasmBinding.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmBinding.cpp)
- `freeRetiredWasmCode` (default true) frees BBQ/OMG-OSR code "once it's no longer reachable" — [OptionsList.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/OptionsList.h)
- Table storage is sized to the next power of two and capped at 10,000,000 entries — [WasmTable.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmTable.cpp), [WasmLimits.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmLimits.h)
- Up to 100 memories per module are accepted, and multi-memory is on in 27.3 — [WasmLimits.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmLimits.h), [UnifiedWebPreferences.yaml @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/WTF/Scripts/Preferences/UnifiedWebPreferences.yaml)

### Inferences
- INFERENCE: batching hot functions into fewer modules (as the findings document suggests) is supported by the stub and tier-up mechanics above.
- INFERENCE: growing a shared funcref table by one slot per generated function reallocates only at power-of-two boundaries.

### Gaps
- Whether module code and metadata are actually reclaimed after references are dropped, and any leak bugs: not verified.
- Synchronous `new WebAssembly.Module()` size limits on the main thread versus Workers in Safari: not checked.
- Measured cost of cross-module `call_indirect` and imported-function calls: no data found.
- Per-module fixed memory overhead: not measured or sourced.

## 9. Worker and thread limits

### Takeaway
Workers get the platform default thread stack, which bounds Wasm recursion far below the 5 MB engine cap; `Atomics.wait` is refused on the main thread; and only from Safari 27.3 does `worker.terminate()` stop a Worker that is blocked in `Atomics.wait`.

### Cited Findings
- Worker threads are created with `Thread::create(..., ThreadType::JavaScript)` and no stack-size argument; on Darwin release builds `stackSize()` returns nothing for that type ("Use the platform's default stack size") — [WorkerThread.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/WebCore/workers/WorkerThread.cpp), [Threading.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/WTF/wtf/Threading.cpp)
- The JS/Wasm stack limit is the thread's real stack minus a 128 KB soft reserved zone, capped at 5 MB of use — [VM.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/VM.cpp), [OptionsList.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/OptionsList.h)
- `Atomics.wait` throws TypeError "Atomics.wait cannot be called from the current thread." where waiting is disallowed; `Atomics.waitAsync` is implemented — [AtomicsObject.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/AtomicsObject.cpp)
- `Atomics.waitAsync` shipped in Safari 16.4; `Atomics.pause` in 18.4 — [Safari 16.4 notes](https://developer.apple.com/documentation/safari-release-notes/safari-16_4-release-notes), [Safari 18.4 notes](https://developer.apple.com/documentation/safari-release-notes/safari-18_4-release-notes)
- Safari 27.3: "Fixed `worker.terminate()` and page reloads not terminating a worker that is blocked in `Atomics.wait` or a WebAssembly `atomic.wait`." — [Safari 27.3 notes](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes)
- Number of Wasm compiler threads defaults to `computeNumberOfWorkerThreads(INT32_MAX, 2) - 1` — [OptionsList.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/OptionsList.h)

### Inferences
- UNVERIFIED (background knowledge, not fetched): Darwin's default secondary-thread stack is 512 KB. If so, a Worker has roughly 384 KB for JS plus Wasm frames. INFERENCE: deep C++ recursion (layout, parsers) in a renderer Worker is a real overflow risk, worst in the interpreter and BBQ tiers, which use larger frames; this needs an early on-device test.
- INFERENCE: before 27.3 the "terminate the Worker to reclaim memory" rule failed for a Worker parked in a blocking wait; require 27.3+ or use timed waits.
- No worker-count cap constant turned up in a grep of `WorkerThread.cpp` and `Worker.cpp` (only a counter); not an exhaustive search.

### Gaps
- Maximum Workers in practice, per-Worker memory overhead, nested Workers: not researched.
- Timer resolution with cross-origin isolation: not researched.
- Main-thread stack size of the WebContent process on iPadOS: not established.

## 10. Verification of the findings document's references and verdicts on its claims

### Takeaway
Two of the three references to check were opened: caniuse supports the Memory64 claim, and the GitHub issue exists but measures an iPhone, not an iPad. The engine claims are mostly right for Safari 27.3 with two material corrections: Memory64 does not lift the 4 GiB ceiling on iPadOS, and the ~2 GB jetsam figure is not an iPad limit.

### Cited Findings
- Reference exists and supports the claim: Memory64 from Safari 27.3 and iOS Safari 27.3 — [caniuse wf-wasm-memory64](https://caniuse.com/wf-wasm-memory64)
- Reference exists, supports a 2048 MB WebContent "ActiveHard" kill on iPhone 17 Pro / iOS 26.5 only; it says nothing about iPadOS — [leehack/llama-web-bridge issue 257](https://github.com/leehack/llama-web-bridge/issues/257)
- Claim "Safari 27.3+ supports Wasm Memory64": CONFIRMED — [Safari 27.3 notes](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes)
- Claim "the legacy 4 GB wasm32 ceiling is no longer the limiting factor": NOT SUPPORTED on iPadOS. Per-memory allocation is capped by `primitiveAddressSpaceBudget / 4` with a 16 GB budget on iOS family, and 64-bit memories are excluded from fast memory — [BufferMemoryHandle.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/BufferMemoryHandle.h), [Gigacage.h @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/bmalloc/bmalloc/Gigacage.h), [WasmMemory.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmMemory.cpp)
- Claim "iPadOS Jetsam terminates WebContent at an ActiveHard limit (~2 GB)": NOT SUPPORTED for iPad; true of recent iPhones. WebKit source: iPads "don't impose a per-process jetsam limit on WebContent" — [MemoryFootprintMonitor.cpp @ main](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebKit/UIProcess/MemoryFootprintMonitor.cpp), [Apple Developer Forums thread 823061](https://developer.apple.com/forums/thread/823061)
- Claim "WebAssembly 3.0 features shipped across Safari, including WasmGC, exnref exceptions, tail calls, typed function references, multiple memories": CONFIRMED for Safari 27.3; multi-memory is off in 27.0–27.2 — [UnifiedWebPreferences.yaml @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/WTF/Scripts/Preferences/UnifiedWebPreferences.yaml), [OptionsList.h @ WebKit-7625.2.8](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7625.2.8/Source/JavaScriptCore/runtime/OptionsList.h)
- Claim "`WebAssembly.compile()` yields native ARM64 code (BBQ/OMG)": PARTLY CORRECT. Compile produces interpreter metadata; native code comes per function after warm-up — [WasmIPIntPlan.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmIPIntPlan.cpp)
- Claim "with `shared: true` Safari requires an explicit maximum and keeps the buffer stable": CONFIRMED — [WasmSectionParser.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmSectionParser.cpp), [WasmMemory.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/wasm/WasmMemory.cpp)
- Claim "main thread must never call blocking `Atomics.wait`; use `waitAsync`": CONFIRMED — [AtomicsObject.cpp @ 27.3 tag](https://raw.githubusercontent.com/WebKit/WebKit/WebKit-7626.1.17/Source/JavaScriptCore/runtime/AtomicsObject.cpp)
- Claim "`worker.terminate()` frees memory and compiled code immediately": CAVEAT. Before 27.3 it did not terminate a Worker blocked in `Atomics.wait` — [Safari 27.3 notes](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes)
- Claim "Safari 26 Wasm interpreter": CONFIRMED by release notes ("Added support for an in-place interpreter for Wasm") — [Safari 26 notes](https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes)
- Claim "host CSP must include `'wasm-unsafe-eval'`": Safari 26.0 fixed that keyword not being parsed as valid, so behaviour before 26 differs — [Safari 26 notes](https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes)

### Inferences
- Claim "one ~2 GB pool shared by linear memory, compiled Wasm code, decoded images and GPU textures": PARTLY SUPPORTED. The kernel charges the WebContent process footprint; only a third-party report says WebGPU allocations land there; images and WebGL textures were not verified.
- Claim "drop references to cold Instances so Safari can reclaim native code": PLAUSIBLE, UNVERIFIED end to end.
- Claim "Memory64 helps": on iPadOS 27.3 it does not add capacity and costs bounds checks; wasm32 with a fast memory is the better default.
- Design consequence not in the findings document: at most three fast memories per WebContent process, a shared 16 GB cage, and a shared 512 MB JIT pool all cut across the "one memory per renderer Worker" isolation tier.

### Gaps
- `https://webkit.org/blog/16993/...` was NOT opened: existence and exact content UNVERIFIED (the underlying interpreter fact is confirmed by release notes).
- `https://kite-lang.dev/read/01-platform-research` was NOT opened: existence and support for the WasmGC-constraint claims UNVERIFIED.
- Questions not reached at all: iPad models supporting iPadOS 27; Emscripten and large-app (Unity, Godot, Flutter, Figma, Photoshop, DuckDB, SQLite) guidance; code caching across loads; Module sharing across Workers; streaming compilation; Lockdown Mode behaviour in 27.3; per-RAM-class jetsam table; GPU/network process accounting; in-page memory introspection; Worker count and overhead; nested Workers; timer resolution under cross-origin isolation; on-device confirmation of every source-derived limit above.
