# Working on manganese

For coding agents, and for people who start from nothing. It says how to build,
change, check and publish this repository on a Linux machine such as a cloud
container. [README.md](README.md) says what manganese is and what is missing.

## What is where

| Path | What it is | After a change |
| --- | --- | --- |
| `shell/` | The page and its Worker: plain JavaScript and CSS, no build step | Reload |
| `relay/` | The Wisp server used for tests, and by people at home | Restart it |
| `engine/` | New Chromium files, as a **copy**; the originals are in the Chromium tree | Build |
| `patches/` | Changes to Chromium's own files, **generated** | Build |
| `docs/` | The published site, **generated** by `tools/build_site.sh` | |
| `dist/` | What was built; not in git | |
| `tools/` | Setting up, building, checking, packaging | |

Much can be done in `shell/` alone, and that needs no Chromium: see "Without
building the engine".

Edit engine code in the Chromium tree, never in `engine/` or `patches/`:
`tools/export_patches.sh` writes those from the tree and replaces what is there.

The engine is Blink's renderer and V8 in one Worker, with no browser process, and
on one thread but for the pages' own workers. Where to look, in `third_party/blink/renderer/manganese/`:
`engine.cc` (what the page calls), `tab.cc` and `frame_client.cc` (views, frames,
navigation), `browser_interfaces.cc` (what a browser process would answer),
`fetch_loader.cc` (the network), `compositor.cc`, `workers.cc` (web workers,
each on a thread of its own), `service_workers.cc`, `shared_workers.cc`,
`webgl.cc` (pages' WebGL, handed to the browser's; `webgl_calls.h` is made by
`tools/webgl_calls.py`). The connection to sites is `shell/http.js`, `http2.js` and
`tls/` (TLS, HTTP/2 and Brotli, built by `tools/build_tls.sh`), in a Worker of its own:
`network-worker.js`, which `network.js` speaks to. PDFs are shown by the page, over the
tab (`pdf.js`). In `shell/`: `shell.js` (the
page), `engine-worker.js` (the Worker), `calls.js` (how the Worker calls the
engine, which every such call goes through).

## Without building the engine

`docs/` has the engine of the last release, packed and without function names:

    mkdir -p dist/fonts
    cp docs/dist/{manganese.mjs,tls.mjs,tls.wasm,roots.pem} dist/
    cp -r docs/dist/{devtools,pdfjs} dist/
    gzip -dc docs/dist/manganese.wasm.gz > dist/manganese.wasm
    for f in docs/dist/fonts/*.ttf.gz; do
      gzip -dc "$f" > "dist/fonts/$(basename "$f" .gz)"; done

Then `node tools/check_features.mjs`, or `node relay/relay.mjs` and open
http://127.0.0.1:8080/.

## Building the engine

Needs Linux x86-64, about 50 GB of free disk, 16 GB of memory, and hours: a first
build compiles most of Blink and V8. It downloads from
`commondatastorage.googleapis.com`, `storage.googleapis.com`, `github.com` and
Debian or Ubuntu's package servers; if the environment's network policy blocks
one, ask for it to be allowed.

    # as root, once; the list is explained in tools/setup.sh
    dpkg --add-architecture i386 && apt-get update
    apt-get install -y git curl ca-certificates xz-utils python3 pkg-config \
      libc6:i386 libstdc++6:i386 libatomic1:i386

    tools/setup.sh /path/to/work        # downloads, unpacks and patches Chromium
    tools/build.sh /path/to/work -j4    # as many jobs as cores
    tools/fetch_fonts.sh
    tools/fetch_pdfjs.sh
    tools/devtools/build.sh /path/to/work/src/third_party/devtools-frontend/src \
      dist/devtools

Put the work directory outside this repository. Both scripts take up where they
stopped. **They were put together from the steps of the first build and have not
been run from start to finish on a clean machine**, so expect to mend something,
and mend it in the script.

`setup.sh` patches a tree once. When `patches/` or `engine/` changed since, by a
pull for instance, it only warns: use a new work directory, or carry the
difference over by hand.

### After a change

    cd /path/to/work/src
    third_party/ninja/ninja -C out/w -j4 manganese
    cp out/w/wasm/manganese.{mjs,wasm} /path/to/manganese/dist/

- **Only after changing a `BUILD.gn`**, run `tools/build.sh` instead. It runs
  `gn gen` and then `tools/unity.py`, which has to follow it every time: it has
  Blink compiled in groups of files, without which a build takes many times as
  long.
- A change to one file in `renderer/manganese/` takes a minute or two, most of it
  linking. A widely included header rebuilds hundreds of steps. `ninja -n` says
  how many before you start; `ninja -d explain -n` says why.
- `-k 0` goes on after errors, and so finds all of them at once.
- Look for `error:` in the output: warnings are many and harmless.
- Copy the result only once ninja has ended. A copy made earlier tests the old
  engine, which looks as if a fix did nothing.

### Agents in a container

- Start long commands apart from the shell, or they end with the call or when a
  message comes in, and then look at them from time to time:
  `setsid nohup CMD > build.log 2>&1 < /dev/null &`
- The container may be reclaimed or restarted. Commit and push work in progress
  to a branch of its own; what is in `/tmp` and in the Chromium tree is lost. Run
  `tools/export_patches.sh` before pushing, or engine changes are not in git.
- To work on two things at once, give each its own tree. An overlay mount over
  one finished tree costs only what differs. Never change the lower tree while it
  is mounted. Ninja's files hold absolute paths, so each tree has to appear at the
  path that was used for `gn gen` (a bind mount under `unshare -m` does that).
- Leave processes alone that you did not start.

## Rules for code

- Guard changes to Chromium's own files with `#if defined(__EMSCRIPTEN__)`, and
  keep them small: a hook that calls `renderer/manganese/` is best. New `.cc`
  files go in `renderer/manganese/BUILD.gn`.
- Everything that ships has to have a license like Chromium's (BSD, MIT,
  Apache 2.0). No GPL, LGPL or AGPL.
- **Clean room**: nobody who works on V8's code generation for WebAssembly,
  person or agent, may read the source or patches of v8-wasm or orivon; and who
  has read them does not write that code. Parts of `reports/` and `research_notes/`
  describe them; "JavaScript engine brief.md" in `reports/` says which, and is where
  that work starts.
- Each web worker runs on a thread of its own, with its own V8 isolate and Blink
  heap. Apart from these and the compositor nothing uses threads, and the engine has to go on working without: `shell/unshare.js` runs the same file where memory cannot be
  shared. What the host takes out of `HEAPU8` it has to copy (`slice()`), since
  many of the browser's functions refuse shared memory.
  Before starting another kind of thread, read "Where it stands" in `reports/Compositor and
  threads plan.md`.
- Atomic instructions are slow here, so what is in the heap of a V8 isolate or of
  Blink is accessed without (`in_heap` in `v8/src/base/atomic-utils.h`): a heap
  has one thread. What threads share needs real ones, and a global of ours that
  each thread needs for itself has to be `thread_local`.
- Only the main thread reaches the host: `EM_JS` functions called on another see a
  `Module` without `host`. Workers ask for the rest through a broker (`Access` in
  `workers.cc`), which goes by what page they are from, not by what they say.
- The compositor can have a thread of its own (`compositor_thread.h`), which then
  makes all calls to the GPU and has its own port to the page
  (`shell/compositor-thread.js`). It is suspended, not blocked, while it waits, as
  a browser shows frames and answers about the GPU only between its tasks. What
  the compositor knows of tabs goes through `SetSurface()`: it may not touch a
  `Tab`, nor anything in Blink's heap.
  Touches and the wheel go to it first, and from there to the main thread
  (`compositor_input.h`). It wants them in the screen's pixels: check at `#scale=2`.
- With the compositor a video has a layer of its own (`video_layer.h`): a new frame
  is only drawn, and the page is not painted for it. `HostMediaPlayer::Paint()` is
  then for canvases.
- A browser starts a thread only once the main one is back in its event loop, so
  never wait there for one that has not started (`ThreadPreparation`).
- A page has its one thread, and there is no pool. What waits for a thread pool, a browser process or a GPU
  process waits for ever, or fails a `CHECK`. Look for how others were answered.
- Exports (`EMSCRIPTEN_KEEPALIVE`) return promises in the Worker, as the engine
  can be suspended in the middle: `await` them, and free what they were given with
  `after()` from `shell/calls.js`. `EM_JS` cannot parse function types.
- Memory once taken from the browser is never returned, so what counts is the most
  that is used at a time, and that what is free can be used by all. Texts and arrays
  come from `malloc()`, not PartitionAlloc, which keeps its blocks for itself.
  `memory_pressure.cc` tells Chromium's caches when memory is short, and when to put
  tabs away (`Tab::PutOneAway()`).
- A recursion over a page's tree needs `MANGANESE_STACK_LEVEL`
  (`v8/include/manganese-stack.h`): Safari gives a Worker very little stack.
- Safari draws differently: there the page makes the engine's WebGPU calls
  (`shell/gpu-remote.js`). `#gpu=page` does the same elsewhere.
- US English. Comments say why, briefly. Copyright header as in other files.

## Checking

    node tools/check_features.mjs                 # what a user does, a minute
    node tools/check_features.mjs --page-gpu      # drawn as in Safari
    node tools/check_features.mjs --compositor
    node tools/check_features.mjs --compositor-thread
    node tools/check_features.mjs --no-threads    # where memory cannot be shared
    node tools/check_pages.mjs                    # nine real pages, from the internet
    node tools/check_pages.mjs --page-gpu

Both need Playwright. Run them all before a release, and after any change to
drawing with and without `--compositor`. They use a software GPU: times say little,
and a page can be slow only because something else is compiling. Add a check to
`check_features.mjs` with each feature or fix; one that fails without the fix is
worth most.

Behind an HTTP proxy, the relay needs `NODE_USE_ENV_PROXY=1` for pages from the
internet, and must not have it for pages of a local server. Both scripts see to
that; mind it in tests of your own, and set `ALLOW_PRIVATE=1` for local pages.

V8's built-in functions run as WebAssembly (`engine/manganese/translator/`;
"JavaScript engine design.md" in `reports/`), unless the setting Faster scripts is
off. `#translated=0` puts them back into the simulator, and `--no-translated` does
so in both scripts: try that when scripts come to something wrong. After changing how they are made, set
`manganese_verify_translation = true` in `out/w/args.gn` and run Speedometer
(`tools/speedometer.mjs`): each run is compared with the simulator's. V8's own tests
run with them and without: `ninja -C out/w wasm/d8.mjs`, then
`tools/check_mjsunit.mjs`, which says where the tests are.

Nothing here runs Safari. Say so, and say what a person should try on an iPad. A
crash report from there has `wasm-function[N]` without names: they are the
functions of the published file, and a build of the same commit has the names.

`#stack=40` in the address leaves the engine as little stack as an iPad does, and
`#compositor=1`, `#scale=2` and `#url=` are useful too.

## Measuring

Settings → Developer → Timing report says what the engine spends its time on, and for
Speedometer how each suite divides. With the compositor on its own thread,
that has a part of its own, which has the frames. The Memory report next to it says
what holds memory, the GPU's too (`shell/memory.js`, and `countMemory()` in
`shell/gpu-device.js`). `_manganese_heap_profile(1)` in the Worker notes who asks for memory from then on, and `(2)`
returns text with who still holds it, most first (`heap_profile.cc`). Put `MANGANESE_TIMED`
(`v8/include/manganese-timing.h`) where a kind of work begins. `compare.html` does
the same small jobs in any browser, so Safari and manganese can be set side by
side. Times from a container are a hint at most: ask for a run on the iPad.

## Publishing

GitHub Pages serves `docs/` from `main`, a minute after a push: it is live for
its users at once.

    tools/export_patches.sh /path/to/work/src     # engine/ and patches/; minutes
    tools/optimize.sh /path/to/work/emsdk         # dist/, before the checks; minutes
    tools/split/split.sh /path/to/work/emsdk dist/manganese.wasm   # and then this
    tools/build_site.sh /path/to/work/emsdk       # docs/ from dist/ and shell/

`split.sh` takes what hardly ever runs out of `dist/`'s engine, as Safari keeps
several times a function's size for each; it is loaded, in pieces, when something
calls it (`tools/split/split.cc`). Everything works without, but takes some 600 MB
more there. What runs is in `tools/split/used.bin`, by name: new code that is not
is only slower the first time. `profile.cc` and `used.py` add to it. Take
`dist/manganese.pieces` away when you go back to an engine as it was built.

Then look at what changed in `docs/`: something that you did not touch means that your
`dist/` is older than what is live. `tools/build_tls.sh` makes the TLS client anew.

1. Run the checks on exactly what you will publish, and do not edit `shell/`
   while they or `build_site.sh` run.
2. `git fetch origin main` and merge: others push there too. Merging a change to
   the engine means building and checking again. Resolve `docs/` and `patches/`
   by making them anew, not by hand.
3. Commit source, `engine/`, `patches/` and `docs/` together. Push to `main` only
   if you were told to, and never with force.
4. Look at the workflow's result, and compare a file of the live site with yours.
