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

