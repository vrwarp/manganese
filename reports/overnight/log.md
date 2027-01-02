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

