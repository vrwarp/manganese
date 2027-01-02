# Memory plan

Status, 2027-01-02: asked for by the owner. Step 1 is there (Settings → Developer → Memory report), and waits for a baseline from an iPad. It followed the compositor's own thread (see "Compositor and threads plan.md").

Goal: lower peak memory, so that Safari is less likely to end the app or take away the GPU. The engine's memory never shrinks once it has grown, so avoiding peaks matters more than freeing later. Each step is published separately, for testing on an iPad.

1. **Measure first.** A memory report in Settings → Developer: the engine's memory (total and in use), page scripts, decoded pictures, GPU textures and buffers. It builds on `manganese_memory()`, which does not cover the GPU. With steps for recording a baseline on an iPad: one tab, several tabs, a page with many pictures, and the TRELLIS video.
2. **Tighten the graphics limits.** The two Graphite budgets of 128 MB, the 128 MB cache of uploaded pictures, and the tiles' limit (64 to 256 MB for the visible tab). Lower values come from the measurements. Scrolling and video must not get noticeably slower.
3. **Clean up background tabs.** After about 30 seconds hidden, at a quiet moment: drop decoded pictures, the tab's uploaded pictures and the textures of paused videos, then collect garbage. Scripts, forms and scroll positions survive. Not for tabs that play audio or video, and canceled if the user returns first. Measure how long the front tab pauses for the collection.
4. **Save and unload old tabs. The design has to be agreed with the owner first.** Save address, history, scroll position, form contents and a screenshot to storage, unload the page, and restore it on return. Not for tabs with audio, downloads, active connections, or unsaved input that cannot be restored. Propose when to unload, and a setting to turn it off.

Not included: writing a running page's full state to disk, or one engine for each tab.

Each step comes with a check in `tools/check_features.mjs`, the memory before and after, and what still needs testing on a real iPad.

## Where it stands

- Step 2 is done (January 2027). What the GPU holds and nothing was drawn with for some seconds goes (`TrimGpuMemory()`): 5 seconds for what Graphite keeps for use again, 20 for pictures. After two heavy tabs were closed 403 MB were left, and now 44. The limits are 32 and 48 MB for Graphite's caches, 48 MB for uploaded pictures and 192 MB for tiles (`GpuLimits`): swiping over TRELLIS.3 the GPU then holds 202 MB, 319 at most, and not 411 and 499, with as many frames (308 and 315 in 20 seconds) and a fifth more textures made. `#limits=` tries others.
- Step 3, in part: with that a hidden tab's pictures leave the GPU too. Its decoded pictures and garbage are still to do.
- A baseline from the owner's iPad, 161 seconds after the start, with 10 tabs and 22 documents: the engine 1,319 MB, of which 818 in use (scripts 232, outside their heap 63, pages 124, texts and arrays 150, decoded pictures 64), and the GPU 256, 585 at most. Safari ended the app at least twice that day.
- The engine's memory grows by 32 MB at a time (`MEMORY_GROWTH_LINEAR_STEP`). It was a fifth of what there was, up to 96 MB, and none of it is ever given back. The report says when it grew and by which functions.
