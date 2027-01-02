# Overnight log, 2 January 2027

The goal, from the user: go on filling in feature gaps until 8 am (Pacific, which
is 16:00 UTC), in a loop: propose ideas with at least one wild one, look online for
what exists, run the experiments, and say what held and what did not. A report
every 30 minutes, with where memory stands.

Times are UTC. Newest entries last. Numbers are from a container with a software
GPU: they compare builds, and say little about an iPad.

## Where it started (10:20)

- Live: version 5faaa9e2 and later ones of other sessions. Waiting for its checks:
  a fix for a page that is never done (timers that take longer than they wait),
  which froze and then filled the memory (2 GB) within seconds.
- User's crash, still open: deck editor, 36 s, `call_indirect to a signature that
  does not match` in `_emwgpuOnMapAsyncCompleted`, on a thread.
- Memory: the booth page of the user ends at 1,226 MB, Decks at 920 MB before any
  deck is open, a guest's deck with the editor at 443 MB. Limit: 2,048 MB. A
  worker takes 5.4 MB.

## Round 1: ideas

| # | Idea | Hypothesis | How to tell |
| --- | --- | --- | --- |
| 1 | Decode web fonts when they are first used | Most of Decks' and Booth's memory is fonts that nothing shows; it halves | Memory of both, before and after |
| 2 | Stop at once when memory runs out | The odd crashes in Safari (`signature does not match`) are writes to address 0 after an allocation failed | Force a lack of memory, and see what the error says |
| 3 | WebGL for pages, on the host's own WebGL | Emscripten's GL library can stand in for Chromium's GPU process, so maps and 3D work | A triangle, then real sites |
| 4 | HTTP/2 | Pages of many small files load much faster through a relay, as requests no longer wait for one of six connections | Load time of 300 files at 100 ms latency |
| 5 | Wild: an engine that starts from a saved memory | Half of the start is work that is the same each time; a copy of memory after it would skip that | Time to ready, and size of the copy |

## Log

- 10:18 **Published a0512712**: the fix for the page that is never done. 176 checks
  and nine pages pass. Before: a page that lays out 600 paragraphs again and again
  ran out of memory in 5 s. After: 125 layouts a second, steady, and it answers
  clicks.
- 10:19 Deck editor as a guest (nothing stored on the user's server): opens, typing
  and a minute of dragging a title work, memory steady at 443 MB. The crash did not
  come back here. It was the fixed build, so this does not say what caused it.
- 10:19 **Idea 2, first half: holds.** At 2,048 MB `malloc()` gives address 0 and the
  engine goes on. Whoever does not look writes over the engine's own data. Now it
  stops there and says so (`out_of_memory.cc`), but for blocks of 4 MB and more,
  which a page may ask for in vain.
- 10:21 Research for round 1. Nobody was found who runs a browser in WebAssembly
  with WebGL for its pages. Chromium's tree has two ways: the host's WebGL behind
  `GLES2InterfaceStub`, or ANGLE on WebGPU, which needs no copy between the two.
  HTTP/2: nghttp2 (MIT) is 93 KB compiled. Saved memory: nobody does it with
  threads or JSPI; measure first how much of the start it could save. Fonts: WebKit
  drops decoded fonts that nobody uses, so idea 1 has a precedent.
- 10:27 **Idea 1: does not hold.** Decoded fonts that nobody uses are dropped after 4
  seconds now, and the booth page ends where it did (1,930 against 1,904 MB). Fonts
  were 50 MB of it. The user's page has also changed: it took 1,226 MB before.
- 10:30 Built a memory profiler (`manganese_heap_profile`), which says who asked for
  what is still in use. On the booth page: files kept as blobs 130 MB, script memory
  of workers 117 MB, Blink's objects 110 MB, strings and buffers about 300 MB.
- 10:33 **New finding, and a large one: blobs are never let go.** A page that makes
  files and throws them away has all of the 2 GB used after making 880 MB, and keeps
  it. In a browser blobs are another process's; here they are in the same memory,
  and the collector took each for a few bytes, so that it never saw a reason to run.
  Workers moreover had no collection between their tasks at all. Plain arrays,
  strings and fetched data are let go as they should be.
- 10:46 **Idea 4, HTTP/2: holds, by far.** 300 files of 2 KB, each answered after 100
  ms: 5,362 ms over HTTP/1.1 with its six connections, 498 ms over HTTP/2 with one.
  One large file is no faster (203 against 274 ms for 3 MB). Posting, giving up,
  server-sent events, packed answers, empty ones and a server that closes in the
  middle work. It adds 116 KB to the TLS module. Not yet tried with real sites or
  published. (`tls/http2.cc`, `shell/http2.js`, nghttp2 1.68.0, MIT.)
- Being built: blobs count for the collector, and workers collect between tasks.
- 10:48 HTTP/2 with real sites: Wikipedia, the New York Times, Cloudflare and the BBC
  load without an error.
- 10:50 First report.
- 10:58 **Blobs are given back: holds, and it is the largest gain so far.** A page that
  makes and throws away 1,200 MB of them stays at 256 MB, where it took all 2,048 MB
  before; so does a worker. The user's booth page: 1,212 MB at its highest and 604 MB
  in use once settled, before 1,904 MB (1,339 in use) and growing. There is a check
  for it (`letgo`).
- 10:59 Checks of a release with HTTP/2 and this begin.
- **Round 2, ideas.** (6) WebGL by way of the host's: Chromium's own WebGL code is
  compiled in already and lacks only what talks to a GPU process. Hypothesis: a
  class that hands each of its 333 calls to Emscripten's GL is enough for real 3D
  pages, with the picture read back. (7) Packed answers by Brotli, which most sites
  send 15 to 20 % smaller than gzip: can the browsers' DecompressionStream do it?
  (8) Wild: a tab that has not been used for long is put away (its page's memory
  given back) and comes back as it was from what HTTP keeps.
