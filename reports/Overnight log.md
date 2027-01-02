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

