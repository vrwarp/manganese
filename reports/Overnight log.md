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
- 11:10 **Idea 6, WebGL: holds.** Two canvases with a turning triangle each, WebGL 1
  and 2, 60 frames a second, the right color in the middle, no GL error, 32 and 22
  extensions. 234 calls are handed on to Emscripten's GL, some 20 done by hand
  (`webgl.cc`), and the picture is read back and painted with the page. Chromium's
  WebGL code was compiled in all along. Not yet tried with real sites or in Safari.
- 11:09 **Idea 7, Brotli: half holds.** Browsers' DecompressionStream has no Brotli
  (Chromium 159: no; Firefox from 147; nothing found for Safari). But answers are
  much smaller by it: YouTube's start page 84 KB instead of 265, Cloudflare's 158
  instead of 306. So its decoder (MIT, in Chromium's tree) goes into the TLS module.
- 11:19 **WebGL with real sites.** get.webgl.org's cube, a three.js scene with many
  textures ("Littlest Tokyo") and MapLibre's world map all draw right. At first the
  last two were empty: the picture of an earlier frame was used again. 58
  ingredients compared with Chromium itself: one differs (an error after asking a
  sync object, not yet mended). With a software GPU and other tests running the
  three.js scene had 3 frames a second and the map page took 258+242 ms a frame,
  so how fast this is on the iPad is unknown. Not published. Not tried: Safari,
  the compositor modes, without threads, in workers.
- 11:19 Release checks of HTTP/2 and the blob fix: still running, no failure so far
  (five of eight groups have ended or nearly so). Not published yet.
- 11:20 WebGL in the other modes: drawn from the page as in Safari, with the
  compositor, with it on its own thread, and without threads. All draw the two
  triangles right (24 to 39 frames a second here, two tests at a time).
- 11:26 Release checks of HTTP/2 and the blob fix: all 180 pass. Not published: main
  has a new engine (TurboFan off, optimized after linking), so this is merged, built
  and checked again, now with WebGL and Brotli.
- 11:24 **Brotli works**: the decoder adds 166 KB to the TLS module and unpacks 570 MB
  a second here. Checked against Node's packer with many sizes and cuts; YouTube,
  Wikipedia, Cloudflare and the BBC load with it.
- 11:25 WebGL's cost: a canvas as large as the window is drawn 25 times a second here,
  by Chromium itself 60 times, both with a software GPU. The difference is reading
  the picture back and uploading it again.
- 11:29 WebGL when the browser takes it away, as iPads do: the page is told, and gets
  it back. It works in workers too. **Found on the way: a canvas that a page hands
  to a worker was never seen, also without WebGL.** Being mended.
- 11:34 **Idea: WebGL's picture to the screen without passing through memory**, by
  `copyExternalImageToTexture()`. Set aside: by WebKit's bug 258637 Safari goes
  through memory there itself, and a direct way is being worked on (bug 294602).
  To look at again when that is out.
- 11:41 WebGL passes its check in all five modes, and so do canvases that workers draw
  on. The check found a fault of ours first: what was drawn only once went blank
  when something beside it was painted.
- 11:43 **Idea 5, start from a saved memory: does not hold.** Of 1.6 s from opening to
  ready, 1.2 s go to fetching and compiling the engine and 0.15 s to the work that a
  saved memory would skip. Dropped. **Found instead:** fonts are fetched one after
  another, 170 to 220 ms here. All at once beside the engine: 21 ms. For the next
  release.
- 11:45 **Before the wild idea (8), what would putting tabs away give back? Less than
  it should.** BBC, YouTube, Wikipedia, Cloudflare and an empty page in five tabs:
  516 MB in use. After closing all but the empty one: 402 MB; after three more
  collections 383 MB. The profiler: 136 MB are script heaps, of which the page's own
  are 58, so that workers seem to run on; 101 MB are texts and files. Service workers
  stop only after 30 idle seconds, and the test ended before. Being measured again.
- 11:48 Release with WebGL and Brotli: the optimizer has been running since 11:41, the
  checks follow.
- 11:49 Measured again with a longer wait: workers do end by themselves, 30 s after
  they have nothing to do. What stays is the page thread's: 42 MB of scripts of
  tabs that are gone, their texts, and files kept by caches for five minutes.
- 11:52 **Idea 9, tell the engine that memory is short: holds, by far.** Chromium's
  caches all give back what they hold when a browser process says so, and here
  nobody ever did. Four tabs (BBC, YouTube, Cloudflare, an empty page), three of
  them closed: **378 MB in use before, 186 after, 170 after the second time, in 76
  ms.** Scripts of closed tabs went from 45 to 1 MB. Next: when to do it.
- 11:55 It rings by itself now: a second after a tab closes, and when more than 600 MB
  are used and 128 more than after the last time. Six tabs, five closed: 350 MB in
  use without it, 182 with it. The engine's whole memory was 815 and 796 MB: what
  was once taken stays taken.
- 11:57 For a page that stays open it does little. The booth page: 1,137 MB at its
  highest, 1,233 without; settled 584 and 579 MB in use, no difference.
- 12:02 Where the rest is, after closing the tabs: **PartitionAlloc, Chromium's
  allocator for texts, holds 57 MB for 1.5 MB in use.** It takes memory in blocks of
  2 MB and never gives one back, and giving back parts of them does nothing in
  WebAssembly. Only 10 MB are blocks that are empty altogether, so returning those
  is not enough. **Idea 10:** texts from malloc() directly, which shares with all
  others what is free.
- 12:06 **Idea 10, texts from malloc(): holds.** After closing the tabs 113 MB in use,
  153 with PartitionAlloc, and 378 before tonight's changes. The booth page settles
  at 474 MB (584), its highest is 1,095 (1,137; 1,233 before). Whether it is slower
  is still to be measured.
- 12:12 The same for arrays: the booth page had 55 blocks of 2 MB for them, while in
  Chromium itself the page keeps no array at all once garbage is collected. From
  malloc() now. **The booth page's highest goes from 1,233 to 920 MB**; the four tabs,
  three closed: 98 MB in use, from 378 at first. Settled it still has 473 in use, 390
  right after memory is released: about 80 MB are garbage that waits. So it is also to
  be released when a page has been quiet for a while. Speed still to be measured.
- 12:16 **Release checks with HTTP/2, the blob fix, WebGL, canvases by workers,
  Brotli, and the optimized engine (143 MB instead of 230): all 188 pass**, and the
  nine pages. The last group, 32 tests of tabs, is under way: 14 done, none failed.
  Then it is published. Tonight's later memory changes (ideas 9 and 10) are not in
  it: they come with the next release, with the fonts.
- 12:21 Memory is also released once more when a page has settled for 30 seconds: what
  waits then is mostly in workers that have nothing left to do. Not measured yet.
- 12:24 Released once more after 30 settled seconds, the booth page has 434 MB in use
  (473), its highest is 907.
- 12:28 **Published d50c10ad**: WebGL, HTTP/2, Brotli, canvases by workers, the blob
  fix, and the optimized engine. 188 checks, 32 tests of tabs and nine pages pass.
  Built without the setting that fills locals with zeros, which the other session
  added to `build-args.gn`: it means compiling everything again, for a part of 2%.
- 12:30 **The new ways with memory cost no speed.** Speedometer, by turns: 1.74, 1.84,
  1.87, 1.84 with them; 1.86, 1.77, 1.76, 1.77, 1.72 without. The difference is
  within what the runs differ by.
- 12:36 **Idea 8, the wild one of round 2, putting tabs away: holds.** The page of a tab
  that has been out of sight is given up, and its history and session storage stay,
  which come to some KB. When the user comes back it is loaded again and is where it
  was left. Chrome does the same. Left alone: tabs with typed words, sound, a
  question before leaving, permission for notifications, a form's answer, or another
  open tab that they opened or that opened them. It happens when more than 400, 700
  or 1,000 MB are in use, for tabs unseen for 20 minutes, 3 minutes or 20 seconds.
- 12:47 With real sites putting tabs away first did nothing: every news site listens
  for being left, for its statistics. Now the page is asked, as when it is closed, and
  only kept if it wants to ask the user. Then it gave back only 65 MB, as the history
  that is kept pointed to the old documents. With that mended: BBC, Wikipedia,
  Cloudflare, the Guardian, YouTube and an empty page, 452 MB in use; three of them
  put away: **238 MB**. The other two had not finished loading, and are left alone
  then. Coming back to one works (seen with BBC and Wikipedia). Not published.
- 12:57 **Two finds while looking at how fast pages load.** (a) Videos whose
  `<source>` names its codecs never played: Chromium asked its own decoders, of which
  there are none here, instead of the browser. (b) Wikipedia's "United States" never
  finished loading because of such a video, so its tab was busy for ever, and it
  would not be put away either. With (a) mended it is loaded in 3.5 s (Chromium:
  0.9 s, from a local copy).
- **Round 3.** 13:00 **Idea 11, fewer pictures while a page loads: hardly holds.** With
  a fifth of the time for them instead of half, "United States" is loaded in 3.7 s
  instead of 3.9, five runs each, which is near what runs differ by. Dropped.
- 13:02 Found in the profile: 9% of the work of loading that page went to statistics on
  its links, which a browser process would use to guess where the user goes next.
  Turned off. The new look at how much memory is used (every 2 s) took 1%; it takes
  less now.
- 13:04 **Idea 12: show documents while they arrive.** Now one is fetched whole before
  anything of it is shown, or its styles and scripts are asked for.
- 13:08 **Idea 12, documents while they arrive: holds, and is the largest step in speed
  tonight.** "United States" from Wikipedia at about 13 Mbit/s, four runs each, from
  pressing Enter: its first text is there after 1.0 s instead of 2.7, and it is
  loaded after 5.2 s instead of 6.5. Blink always could; the host's answer was
  collected first. Only HTML comes so, and not what a service worker answers. Being
  checked.
- 13:17 **Found with a real site, and live: Google's results for "weather" stop the
  engine.** They use the new `<geolocation>` tag, whose text is not in our package,
  and a missing text ended everything. Such tags are off now, and a text that is
  missing is left out. All 48 feature checks pass with documents that arrive in
  pieces.
- 13:19 The release with the memory changes, tabs put away and fonts at once: 180 of
  186 checks are through without a failure. Everything since (videos that name their
  codec, documents while they arrive, Google's results, no statistics on links) is for
  the one after it.
- **Idea 13:** visit some thirty of the most used sites one after another, and see
  which stop the engine or never finish. The two best finds of this round came from
  two sites.
- 13:28 **Idea 13, a tour of popular sites: 22 so far, and none stops the engine** with
  the build of 13:24. Right in pictures: Amazon, Facebook, Instagram, LinkedIn,
  Netflix, the New York Times, Reddit, Twitch, X, ESPN, CNN, Pinterest (only its
  head after 9 s), TikTok, Spotify, Apple, Bing. TikTok, Spotify and CNN needed more
  than 9 s here. eBay and Stack Overflow show their barriers against robots, maybe
  for this machine's address. Mended on the way: pages that ask for saved passwords
  are told "none", and no longer that it failed (Facebook, Instagram).
- 13:30 **Published e35c1a1**: memory given back, tabs put away, fonts at once. 192
  checks, 32 tests of tabs and nine pages pass. The next release, with all since, is
  being optimized and then checked.
- 13:34 The tour, third part: Google Maps (with WebGL, and right), Figma, Canva,
  Notion, Yahoo, weather.com, IMDb, Microsoft, Excalidraw, CodePen. **None of the 32
  sites stops the engine.** Ten of them had 20 s each and look right; weather.com
  was not done by then.
- **Round 4, idea 14: what does the engine do for the booth page that nobody needs?**
  In 25 s from signing in to the library it works for 18.6 s (slower here than on an
  iPad). Of that: fonts 1.3 s, as each of thousands is unpacked only to see that it
  is good; releasing memory 1.3 s, 0.2 of it a slow list of ours; pipes for small
  files 0.6 s; decryption about 1 s; growing buffers 0.4 s. Changes for all but the
  decryption are written and wait for the release's export.
- 13:38 **Idea 15, wild: the network in a worker of its own.** Connections, decryption,
  unpacking and the kept files leave the thread that runs pages; cookies stay with the
  engine, which is asked at each hop. Only messages had to be written, and 14 checks
  passed at once. The booth page: 16.2 s of work on the page's thread in 25 s, from
  18.6. A page without encryption had its first text 0.3 s later in one comparison,
  on a busy machine; to be measured again when it is quiet.
- 13:44 With the other changes of idea 14 as well: **14.8 s, a fifth less than at first**.
  Fonts that only look whole are now unpacked when they are shown. A first try
  stopped the engine with a picture that came whole instead of through a pipe; seen
  in the screenshot, and mended. The library and its slides appear as before.
- 13:46 The release with documents while they arrive, videos that name their codecs,
  and Google's results: 66 checks through, none failed.
- 13:53 **Round 5. Pages are told of their first paint and of taps now** (paint,
  largest-contentful-paint, event timing): without the compositor nobody ever
  answered, and what asked waited for ever.
- 14:02 While a page loads and paints nothing for a while, the engine took itself for
  idle and collected garbage, 13 times in 6 s on the booth page. Now only when there
  is something new to collect. **From the PIN to the first slide of the library: 20.6
  s, from 24.5**, three runs each by turns, with the network thread and all of idea
  14. With all but this last change: 23.5 (one run).
- 14:03 **Chromium itself, on this machine, needs 20.2 s to that first slide** (one run), so
  what is left there is the app's own waiting. Its list is there after 3.2 s, ours
  after 5.6.
- 14:02 Release checks: all 200 pass.
- A test of ours that "lost its browser" now and then was only its own time limit.
- 14:07 **Idea 16, PDFs: holds.** One was shown as gibberish. Now it lies over its tab,
  by Mozilla's pdf.js (Apache 2.0), which runs in the host page at full speed: pages
  drawn as they are needed, text that can be selected, links, zoom by buttons or a
  pinch, Save, and Back and Forward as for any page. One inside another page gets a
  link to a tab of its own. 5 MB, fetched with the first PDF. Two new checks.
- 14:09 The network thread again, with encryption: 400 small files over HTTP/2 in 413
  to 433 ms, 430 to 436 without it; 3 MB in 0.14 s, 0.12 without. So it costs nothing
  to speak of, and the page's thread is free meanwhile.
- 14:12 The release with documents while they arrive passes everything (200 checks, 32
  tests of tabs, nine pages), **but is not published**: another session, which works
  through this night as well, published at the same time. Its work is good and merged
  now: an engine in pieces, of which only what is needed is loaded (Safari keeps
  several times a function's size), tabs that sleep and that outlive a restart, and
  a pool for pages. When a tab sleeps goes by its rule, which the owner agreed to.
  So Google's results still stop the live version until the next release, which has
  all of this, the network thread and PDFs.
- 14:18 The two sessions' engines, merged and built: 17 checks of what either of us
  did tonight pass together. Being optimized and split, then checked in full.
- 14:25 **Idea 17, a second tour, with harder sites: holds, and paid off at once.** 14
  more (shops, travel, banks, chat): one stopped the merged engine, PayPal. A web
  worker drew a symbol that only the large emoji font has, and that font is asked for
  by the main thread alone. It came with the fonts that are fetched when needed, **so
  the version that is live has it too**. Fixed: the worker hands the wish over. New
  check `workerfont` fails without it. Chase refuses this data center ("Access Denied").
- 14:32 The tour's third leg, with the fix: PayPal works, and so do 13 tools and games:
  VS Code, Figma's site, Excalidraw, Desmos, Photopea's site, OpenStreetMap, Notion's
  site, CodePen, Lichess, Chess.com, Squoosh, 2048 and an animated 3D town by three.js.
  Nothing stops the engine. VS Code and the town need more than 14 s here, on a
  machine without a GPU that was also compiling.
- 14:35 The deck editor, in a guest's blank deck with the merged engine: a title typed,
  dragged and saved, no crash. What stopped it on the iPad yesterday did not come back
  here; only the iPad can say that it is gone.
- 14:44 **Idea 18, find in page (⌘F or Ctrl+F): works.** It was missing altogether.
  Blink looks for the text and marks it, in frames within the page too; the count, the
  way to the next match and typing on are as in Chrome. Also from the menu of a long
  press, and in PDFs. A page with a search of its own, such as an editor, gets the
  keys first. New check `find`. Not in the release that is being checked.
- 14:44 Found on the way: **of a Mac's or an iPad keyboard's ⌘ shortcuts a page got only
  copy, cut, paste, undo and select all.** ⌘B in an editor or ⌘K in a chat did nothing.
  Now they arrive as Control, which is what pages expect, as the engine says it is on
  Linux. Those that the browser needs (new tab, close, reload…) stay with it. New
  check `command`. Also for the next release.
