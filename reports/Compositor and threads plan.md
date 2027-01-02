# Compositor and threads plan

Status, 2027-01-01: designed from the source of Chromium 155.0.8048.0. Nothing below is built yet.

## Goal

Scrolling, CSS transforms and opacity animations should move pixels already drawn, and keep moving while a page's JavaScript is busy. Today `engine.cc` repaints everything visible for each frame, on the one thread that also runs JavaScript. A setting turns the compositor on and off; off is today's path.

## What was found

- Every object is already compiled with `-pthread`. One thread is a matter of the link flags, `base::ThreadPool::SetSingleThreadRunner()`, V8's `--single-threaded` and the two heap patches. One build tree can link an engine with threads and one without.
- `WidgetBase::RequestNewLayerTreeFrameSink()` first asks `AllocateNewLayerTreeFrameSink()`, which `WebFrameWidgetImpl` answers with null. That is the seam for our own frame sink, without a GPU channel.
- `LayerTreeView::Initialize()` runs the compositor on the main thread when it gets no compositor task runner, and on its own thread when it gets one. The frame sink can be the same for both.
- viz's `SkiaRenderer` needs `gpu/command_buffer/service`, which the build leaves out (`tools/unity.py`). `SoftwareRenderer` draws every kind of quad with plain Skia calls, so it is the model for one that draws with Graphite.
- `LayerTreeHostImpl::CreateRasterBufferProvider()` picks software tiles when the sink has no context provider. It needs a hook for tiles that are Graphite textures.
- Safari 27.2 on an iPad passes `isolation/`: memory shared through the service worker's headers, a Worker within a Worker, and messages between it and the page in 0.14 ms there and back while the outer one is blocked.
- A Graphite recorder and WebGPU's objects belong to one thread. So tiles are drawn on the compositor's thread too, not on workers.

## Parts

1. **Frame sink.** Takes `viz::CompositorFrame`s, draws them and returns their resources. Its begin-frame source follows the host's frames.
2. **Shared images.** A small `gpu::SharedImageInterface` whose mailboxes name Graphite surfaces.
3. **Tiles.** A `cc::RasterBufferProvider` that plays a `RasterSource` into such a surface.
4. **Renderer.** Solid color, tile, texture and render pass quads, with filters, backdrop filters, masks, rounded corners and blend modes.
5. **Input.** Wheel and touch go to the compositor's input handler rather than `ScrollAt()`. Scrolls that JavaScript may prevent still wait for it.
6. **Setting.** A flag to `manganese_start()`, in the settings panel. It applies after a reload.

## Order

The compositor is there behind a setting, off by default. Input still goes through `ScrollAt()`.

1. Build the engine unchanged, and check it against the published one.
2. The compositor on the main thread, behind the flag. Compare all test pages with it on and off.
3. Link with threads, still one thread in use. Serve the isolation headers from `sw.js`.
4. Move the compositor to its own thread, with its own line to the page for input and WebGPU calls.
5. Raise the collectors' and V8's limits to one thread only where measurements ask for it.

## Risks

- **WebGPU from a nested Worker.** In Safari the page makes the calls (`gpu-remote.js`), over a `MessagePort` for the compositor's thread. Small messages are quick; frames of some hundred calls have not been measured.
- **Garbage collection.** The stack of a WebAssembly thread cannot be scanned. The compositor's thread must hold no pointers into Blink's heap.
- **Memory.** Tiles add textures: up to several screens of them at full resolution.
- **Canvas elements.** Composited ones want shared images from a GPU channel. They must be painted into tiles at first.
- **Download size.** Hosts that cannot isolate the page would need the second, unthreaded engine.

## Where it stands

Steps 1 to 3 are done: the engine is linked for threads, and still uses one. Rules that came out of it:

- All of C++ and Rust is compiled with `-pthread` or `+atomics` (`build/toolchain/wasm/BUILD.gn`, `build/config/compiler/BUILD.gn`), or the link fails.
- One file serves both kinds of page. Where memory cannot be shared, `shell/unshare.js` clears the flag that asks for it, and no thread can be started: `crossOriginIsolated` in the Worker says which it is, as does `threads` there.
- The published site is isolated from its second launch on, when `sw.js` answers. The relay always sends the headers.
- No threads are made in advance (`PTHREAD_POOL_SIZE=0`). A `pthread_create()` starts a nested Worker, which needs the event loop of the Worker that asked, so do not wait for it in the same task. Nothing has tried this in the engine yet.
- V8's atomics are ordinary memory accesses for what is in an isolate's heap (`base::in_heap` in `v8/src/base/atomic-utils.h`, used by `AsAtomicImpl`), and so are Blink's for its heap (`wtf/atomic_operations.h`, cppgc's `Member`). That holds with several isolates, each on a thread of its own, but not if a heap is ever marked concurrently. The rest of V8 has real ones, apart from relaxed loads and stores of up to four bytes, which are never torn. WebAssembly has only sequentially consistent atomics; with them everywhere, garbage collection and layout were a fifth slower.
- Counters of ours that each thread needs for itself are `thread_local`: those of the stack, of the timing report, and of when to collect garbage. Web workers run on threads since January 2027 (`renderer/manganese/workers.cc`).
- `--single-threaded`, `ThreadPool::SetSingleThreadRunner()` and the collectors' settings in `runtime.cc` and `thread_state.cc` are as before.
- Step 4: the compositor runs on a thread of its own where "Compositor on its own thread" is set (January 2027). Animations of transforms and opacity go on while a page's JavaScript is busy, and so does scrolling. The host sends touches and the wheel to that thread first (`compositor_input.cc`), which asks `cc::InputHandler` whether the page may prevent a scroll there. If not, it scrolls at once, flings included, and the event goes on to the main thread with a flag, for the page to hear of. Otherwise, and for two fingers, the main thread does as without the thread. Frames begin 60 times a second; input does not raise that to 120 yet, as it does without the thread.
