# Overnight work on memory, January 2, 2027

Times are Pacific. What is measured here runs in headless Chromium on Linux with a
software GPU, never in Safari. "Engine" is what the engine has taken, which never
shrinks. Storage does not count.

## Where it started (the owner's iPad)

| | Engine, at its peak | In use | Graphics now / at most |
| --- | --- | --- | --- |
| TRELLIS.3 alone, version 5faaa9e2 | 628 | 352 | 308 / 705 |
| Google Chat alone, aaa75604 | 918 | 599 | 410 / 554 |
| 10 tabs, 5faaa9e2 | 1319 | 818 | 256 / 585 |

## Experiments

(what was expected, what was found elsewhere, what came of it)
### 0. What is it that Safari counts and we do not? (2:15–2:30)

- Found elsewhere: WebKit bugs 256703 (an app at 1.4 GB, the compiled form of its 46 MB program suspected) and 300780 (the interpreter prepares metadata for all functions at once). A limit of 2048 MB for a page is reported on an iPhone of 2026; none is known for iPads.
- Measured in Safari's own JavaScript engine (JavaScriptCore 2.52.6, from Ubuntu, x86-64), which only loaded our published program: **668 MB kept, 1,095 MB at the peak**. The program is 136 MB with 354,319 functions. Made-up programs say what it goes by: about 300 bytes for a function, 36 for a call, 20 for a block with a branch.
- So about 670 MB come on top of every number in our Memory report.

### 1. WILD: leave out what never runs (2:30–)

- Expected: few of the 354,319 functions ever run, so a program without the others costs Safari far less.
- Found elsewhere: Emscripten's SPLIT_MODULE and Binaryen's wasm-split do it by profile, but the first call of a missing function goes through JavaScript, across which our engine cannot be suspended (JSPI). So one of our own: `tools/split/`.
- Measured: one run of all 45 checks uses 57,125 functions, 16%.
- First split (42,735 functions stay, the others in 711 compressed pieces, 26 MB in the engine's memory; a piece is loaded, in the middle of a call, when one of its functions is first needed): in JavaScriptCore **251 MB kept and not 668; 458 at the peak and not 1,095**. It runs: scrolling, video and zooming pass, with the compositor's thread and without threads.
- Left: 231,026 stubs, one for each place of the function table, are most of the 251 MB.

- Second version: what is only called from places we know needs no stub (134,193 are left), and 22 MB of data are not kept by the browser. **211 MB kept, 360 at the peak**, with 55,635 functions that stay. What is downloaded: 41.5 MB and not 37.

### 2. What does a thread cost in Safari? (2:33)

- Measured in JavaScriptCore: an instance of our program, one for each thread, takes 60–100 MB. It goes by the function table: **300–350 bytes for each place that has a function, even the same one, and about 70 for an empty one.** We had 149,248 filled, and the split version has more. Main thread, compositor and picture decoding make three, and each web worker is one more.
- To try: leave the places of what never ran empty, and have each indirect call look first. That would also do without the stubs.

- Third version: places of what never ran are empty, no stubs at all; each call of a pointer first looks at a byte for it. Measured in JavaScriptCore, the program with three threads (main, compositor, pictures):

| | Program alone | with 1 | with 3 threads | at the peak |
| --- | --- | --- | --- | --- |
| as published | 734 | 856 | 917 | 1,092 |
| split, third version | 190 | 215 | **242** | **243** |

  So **about 675 MB less, and 850 at the peak**. To it come 25 MB of compressed pieces in the engine's memory and about 0.5–1 MB for each piece that is used. What is left: full checks, and what the look before each call costs in speed.

- A mistake found by the checks: key presses did nothing, as the engine also reads the table to find out a function's type. Such reads look first now as well.
- Full checks of the split engine: 48 of 48 without threads and 47 of 47 with the compositor's thread; three other modes still running (2:56).
- Real pages use more functions than our checks: news.ycombinator.com 38,839, and with Wikipedia 55,105, YouTube 70,252, TRELLIS.3 73,837, DuckDuckGo's pictures 74,116 in all.

- All checks pass in all five modes (48, 47, 45, 45, 45). Speed, the jobs of `compare.html` twice with each: 0.985 of the time once warm and 1.03 the first time, which is noise.
- To be published with the 92,599 functions that our checks and ten real pages use: 333 MB with three threads and 371 at the peak, and not 917 and 1,092. With only what the checks use it is 242, but then real pages load many pieces. Which functions to keep together is for another experiment.

### 3. What makes the engine grow and then leaves it empty? (3:10)

- Measured with the new list in the memory report, and the functions' names: on YouTube the engine goes from 384 to 544 MB within two seconds for **V8's code cache**, what is compiled of a big script, kept so that the next visit is faster: written into a buffer that doubles, copied as a whole, again for a message, and again by who receives it.
- The Verge: 384 MB at most, by 32 MB at a time; V8's and the GPU's buffers, no spike.

- The cause was worse than it looked: when a site's service worker stores a script, Chromium compiles every function of it to keep the result with it, and nothing in our engine ever reads that. Turned off: **YouTube at 320 MB and not 544** after 30 seconds (one run each), 190 in use and not 286.

### 4. Smaller code for what stays (3:08)

- Why: in JavaScriptCore the program takes about 0.35 KB for a function and **six bytes for each byte of code**.
- Expected: Chromium's hardening (locals filled with a pattern, stack guards) makes much code. **False**: 1.3% and 0.9% of two of Blink's files, nothing in two of V8's. Stack guards add nothing at all.
- `-Os` in place of `-O2`: 15 and 17% less in the two files of V8 (Blink's could not be tried alone). It takes a whole build and may cost speed.

### 5. V8's settings (3:16)

- A page that keeps 792,000 objects and drops many more: 147 MB used, 172 held, the engine 416 (by runs 416–448).
- New space of at most 2 MB and not 8: 153 held, engine 384. 4 MB: 158, 416. `--heap-growing-percent=30`: 169, 448. `--memory-saver-mode`: 182, 480. So the settings give 20–30 MB at best, and the last two nothing.

### 6. Why is so much of the engine empty? (3:20)

- V8 never held more than 167 MB in that page, and the engine came to 416. Each page of V8's (256 KB) has to begin at a multiple of its size, and so has each of Blink's (2 MB). They come from `posix_memalign`, which puts some bytes before each block: the next block then cannot begin right after, and **between two there is a hole as large as a page, which no page fits in**.
- Found elsewhere: nothing on this. Emscripten's own advice is about its small allocator.
- To try: a pool of our own for pages, without anything between them. It also knows which memory is fresh, and so zero: now all is cleared, which makes an iPad count it, used or not.

- **True.** With the pool the engine comes to **288 MB and not 416–448** for the same page, 231 in use. Three runs before, one after; the longest step of the page was 268 ms and not 412.
- The first attempt to publish failed, rightly: where a browser cannot share memory at all, the loader of the pieces asked for a type that is not there. Only the check of the site without its headers has that.

- Real pages, one run each, and they change from one to the next: The Verge 384 both times, with 66 MB empty and not 127; YouTube 320 both times (122 and 130 empty).
- Together with the pool, a new space of at most 2 MB: 256 and not 288, in the same time. What it costs in speed elsewhere is to be measured.

### 7. Together with Binaryen's optimizer (3:22)

- Another agent published an engine that Binaryen's optimizer had gone over (136 to 112 MB), which was on my list too. In JavaScriptCore, with three threads: **659 MB by itself, 284 with the split as well** (347 at the peak), and 917 (1,092) without either.
- Found on the way: the optimizer makes one of functions that are alike, so that many pointers lead to the same, and a piece has to fill all of their places.

### 8. What else is there from the start, and on the GPU (3:38)

- Six fonts take 24.7 MB of the engine from the start: 17.8 for Chinese, 5.0 for emoji. Most pages need neither.
- The GPU's textures on The Verge at the iPad's size: 207 MB, of which tiles 131, and **a depth buffer as large as the screen, 17 MB**, for putting tiles on the screen, which needs none.

- Done: the two large fonts come only when a page uses characters of theirs; until then the engine has an outline of each (0.4 MB together). **A page with one word has 24.6 MB in use and not 47.8.** Chinese and emoji appear within a moment of their first use.
- A new space of at most 4 MB, with the pool: the engine 256 and not 288, 157 held and not 169–171. Taken, rather than 2, for speed's sake; not yet measured for that.

- Transient attachments work in Chromium (WebGPU has them there since version 146; for Safari nothing was found, and where they are missing nothing changes). Depth and the samples of edges, 17 MB for the screen and 12 to 30 for tiles, take no memory then.
- The second and third attempt to publish: another agent was faster; and a check looked for function numbers where there are names now.

- Put right later: only depth may be without memory. Skia sometimes needs the samples of edges again in the next pass, and the page of a Chinese typography lab stayed blank for it, which a check of real pages found. Depth it always clears first (`RenderPassDesc.cpp`).

### 9. Smaller things looked at (3:45)

- A web worker takes 6 MB in the engine, 4 of them a stack that it hardly touches, and in Safari 31 more for its instance of the program, for the function table. To try: fill a thread's table only with what it calls.
- Scripts' source is not kept twice. Chromium can compress it while nothing uses it; no figures were found. In Google Chat it might save 25 MB of 37, and each function that is first called later would have all of it unpacked, in the middle of something. Put off.

### 10. Large blocks, and arrays that nobody collects (3:55)

- Expected: pictures, files and arrays from the same pool as the pages of the heaps, so that one can use what the other gave back.
- Found while measuring: **a page that makes 40 files (`Blob`) of 2 to 16 MB, each for a moment, brought the engine to 1,536 MB with 80 in use.** Arrays by themselves were wrongly suspected first: without the files it is 256, and having V8 collect sooner changed nothing (taken out again). Blink takes a Blob for a small object, as its bytes are elsewhere, and so sees no reason to collect; and there are some three copies of each. Perhaps what the crash at 2,048 MB was.
- Done: bytes of Blobs count when Blink decides whether to collect between tasks. 40 files of two arrays: **640 MB and not 1,536**; files of 6 MB alone: 512 and not 1,024. Large blocks of all kinds (from 512 KB) come from the pool: YouTube 256 MB and not 288 (one run each).

### 11. The engine's constant data, 22 MB (4:08)

- Half is ICU's, for languages and regions (10.8 MB). Chromium's own smaller editions: Android's 9.3, iOS's 6.5 without much that pages can ask for, Cast's 5.2. **Not worth it.**

### 12. Sleeping tabs (4:13)

- As agreed: a tab in the background for 10 minutes gives up its page and keeps its history; sooner, the oldest first, with more than 800 MB in use; the three seen last stay while there is room. Not with sound, something typed, a live connection, allowed notifications, or another tab that it opened or that opened it. Chrome's Memory Saver was the model (`discard_eligibility_policy.cc`).
- Works in a first check: of two old tabs the one that was typed into stays, the other sleeps, and comes back where it was scrolled to, with its history. What it saves is still to be measured.

### 13. A function table that fills as it is used (4:40)

- Expected: of the 52,678 places that are filled in every thread, few are ever used there.
- Measured in JavaScriptCore, where a place is only filled, by one instruction (`table.init` of one element), when it is first called: **239 MB with three threads and not 284**, 17 for a further one (a web worker) and not 32. To it comes some 300 bytes for each function a thread calls that way. The engine's side is written but not tried.

### 14. Another session had the same goal (4:30)

- It found that Chromium's caches are never told that memory is short, that PartitionAlloc keeps 2 MB blocks for little in them, and the same leak of Blobs. We divided what is left: it does those, I do the program's size, the pages' pool, sleeping tabs and fonts. Its WebGL, HTTP/2 and Brotli are merged here.

### 15. Functions grouped by which sites use them (4:54)

- Recorded on 16 real sites with the optimized engine: each uses 16,000 to 30,000 functions, 45,176 in all; 9,600 are used by all of the first seven.
- Measured in JavaScriptCore, one thread, for what Hacker News and YouTube load (about 58 MB of it is the test's own): all 45,176 in the main part 261 MB; only those of 40% of the sites, the others in pieces of 128 KB, 246; of 32 KB, 236; of 16 KB, 236. **Those of a quarter of the sites and 32 KB: 237, with 9 and 52 pieces to load, 37 and 101 ms in all.** That one is taken. So 25 MB, which is less than expected: what a site adds is spread over many pieces.

### 16. Tabs that outlive the app (5:15)

- Each tab's history is kept in the browser's storage, as Blink writes it (`PageState`), when it changed and when the tab is left: what was typed and how far each page was scrolled is in it. After a reload a tab is where it was, and going back works. There is a check (`restart`).
- The self-filling function table (13) and the grouped pieces (15) now work in the engine, with and without threads.

### 17. The compressed pieces, 23 MB of the engine (5:20)

- Larger pieces for what never ran in a recording: 22.4 MB and not 23.5. Taken, though little.
- In storage instead: they have to be read in the middle of a call, which takes a thread of its own with the file open, some 5 MB in Safari, and a wait for it. 17 MB at best, and a way to hang. **Not done.**

### 18. WILD: start the engine again when most of it is empty (5:25)

- Why: what the engine once took is never given back to the system; closing tabs only makes it emptier. A new engine begins at 256 MB, of which little is touched.
- So: when the start page is in front, nobody has touched anything for 30 seconds, more than 300 MB are empty, and all other tabs could sleep, the app reloads itself. Tabs come back where they were (16). Being built.

- **Works** (5:19): with the start page in front, an engine of 656 MB that a page had filled and let go was replaced by a new one within seconds, and the page's tab was scrolled to where it had been. It only happens if 300 MB are empty after a collection. What is lost besides what sleeping loses: a tab's sessionStorage. In the next release, with a check (`afresh`).

### 19. How much does an iPad allow? (5:24)

- Found: an engineer of WebKit's wrote in bug 268816 (2024) that a page may have about 1.5 GB on iPhones and "4GB+" on an iPad with 8 GB, and that typed arrays are limited to some 2 GB. Nobody says that an installed app gets more than a tab. So a silent reset takes more than our engine alone: with the program itself (917 MB before tonight), the page of the app, and other apps in want of memory it may be reached.

### 20. Fourth merge (5:30)

- The release of 5:15 failed in three checks: a new thread is started by a pointer to a function, before it had its own list of what is missing. It looks from the first call on now.
- The other session published caches that give back memory, texts and arrays from `malloc()`, and its own way of putting tabs away. That one closes the page's view and asks the page first, so it is taken; when a tab sleeps stays as the owner agreed. Both sessions' checks pass with the two together.

### 21. Six real sites in six tabs, before and after (5:42)

- BBC, YouTube, Wikipedia, The Verge, Reddit, Hacker News, 14 seconds each, one run each. "Before" is what was live at 2:15; "after" has both sessions' work, without the split of the program, which is outside of these numbers.

| Tabs | Engine before | Engine after | In use before | In use after |
| --- | --- | --- | --- | --- |
| 1 | 307 | 256 | 177 | 126 |
| 3 | 729 | 352 | 477 | 300 |
| 6 | **1,118** | **512** | 696 | 402 |

### 22. The program in Safari's engine, as it is to be published (5:48)

| | Program alone | with 3 threads | at the peak |
| --- | --- | --- | --- |
| as it was live at 2:15 | 734 | 917 | 1,092 |
| now | 147 | **182** | **234** |

To it come the pieces that a page needs (9 for Hacker News, 52 for YouTube: 20 to 40 MB there by the earlier measurements), what each thread fills of its table, and 22 MB of compressed pieces in the engine's own memory.

### 23. Published (6:04)

- Version **d32aff79**, commit f92e55d: both sessions' work. Feature checks in five modes (54 each), seven real pages, and the site without its headers. One check failed in three modes and was mended, not skipped: it closed two tabs without waiting for the first, so that both clicks met the same one; it passes in all five now.

### 24. What did the night cost in speed? (6:10–6:35)

- The jobs of `compare.html`, the version of bedtime against the live one: HTML, style, layout, scripts being compiled, JSON and strings are level.
- At first parsing HTML seemed 25% slower. It is not: each parse takes 0.90 ms (median) in all versions. The mean is some 10% higher, which is garbage collection falling elsewhere. The page pool, the new space, the split and TurboFan were each ruled out on the way.
- A cache of small blocks for each thread before `malloc()`, which takes a lock: 5% of that won back. Kept for the next release (`allocator.cc`).
- **Loops of whole numbers that overflow, as in checksums, are 15 times slower**: 100 ms and not 7. TurboFan is off since the other session's release, and Maglev makes doubles of them. On again it compiles that one function for half a second. Told the other session, whose part this is, with flags to try.

### 25. TRELLIS.3 at the iPad's size, video and swiping for 30 s, before and after (6:25)

| | Bedtime | Live now |
| --- | --- | --- |
| Engine, at its peak | 443 | 320 |
| in use | 249 | 213 |
| Graphics, at most | 551 | 365 |
| The program in Safari's engine, three threads (22) | 917 | 182 and the pieces it loads |

### 26. Who holds the rest on TRELLIS.3 (6:33)

- With the other session's memory profiler, 115 MB of `malloc()`: 25 a video that the page keeps as a Blob, 24 decoded pictures, **18 the whole Chinese font**, for which one symbol is enough, **some 9 copies of instructions in the ARM simulator's pretended instruction cache**, 7 pictures as they came.

- **The simulator's instruction cache is only written, never read**, unless a flag for finding bugs is set. Without it a page with one word has **15.2 MB in use and not 23.1** (47.8 at bedtime), and each worker has less too.
- Of the Chinese font's 30,890 characters 2,661 are not Chinese: arrows, stars, other alphabets. They are a font of their own now, 1 MB, which comes first (`tools/symbols_font.py`). An arrow on a page no longer brings 18 MB.

- **Large files that pages made (8 MB and more) go to the browser's storage when nothing used them for 15 seconds**, and come back when something does, as Chrome has them on the disk. A page's file of 40 MB leaves memory and is read back without a wrong byte, alone and as a part of another (`blob-files.js`, check `blobfiles`).

### 27. A bug of tonight's that is live in d32aff79 (6:40)

- A page's worker that draws text with an emoji or a symbol ends the engine: a font is asked for from a thread that cannot ask. Found by the other session's check of fonts in workers. Mended: the main thread asks. In the next release.

