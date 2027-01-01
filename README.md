# manganese

Chromium compiled to WebAssembly, running as a web page. The target is Safari on
iPadOS; the browser inside the page is Blink and V8 from Chromium 155.0.8048.0,
drawing through the page's WebGPU.

This is a prototype. It loads every page of <https://vibe-grimoire.vrwarp.com/>,
its test site, and draws them much as native Chromium does. **It has only been run in desktop Chromium with
software-emulated WebGPU. Nobody has tried it in Safari or on an iPad yet.**

## Running it

With a built or downloaded `dist/`, and Node 22 or later:

    node relay/relay.mjs

and open <http://localhost:8080/>. To start elsewhere, add `#url=` and an
address. The relay serves the page and makes its network requests, because a web
page cannot make arbitrary ones itself. Everyone runs their own: **it sees all
traffic unencrypted, passwords included.**

On an iPad, browsers offer WebGPU only over HTTPS, so give the relay a
certificate the iPad trusts:

    HOST=0.0.0.0 TLS_CERT=cert.pem TLS_KEY=key.pem node relay/relay.mjs

It prints the address to open, with the token it requires; put your computer's
name in place of `0.0.0.0`. A tunnel that adds HTTPS, such as `tailscale serve`,
works too. Without WebGPU the page falls back to drawing on the CPU.

## How it works

| Part | What it is |
| --- | --- |
| `engine/` | The embedder: Blink's renderer with no browser process, compositor or threads, and stand-ins for the services those provide |
| `patches/` | Changes to Chromium. V8 generates 32-bit ARM code and runs it in its own ARM simulator, compiled to WebAssembly; pages can use WebAssembly too |
| `shell/` | The page around the engine, and the Worker it runs in |
| `relay/` | The server each user runs. No dependencies |
| `tools/` | Setting up, building, packaging and checking |

Page JavaScript therefore runs at a small fraction of native speed. Tailwind's
in-browser compiler, which most of the test pages use, takes about 2.5 seconds
on the build machine (software GPU aside),
and restoring a small photo with OpenCV takes up to half a minute.

## Building it

Linux, 16 GB of memory, about 50 GB of disk and some hours:

    tools/setup.sh <work dir>
    tools/build.sh <work dir> -j8
    tools/fetch_fonts.sh
    tools/package.sh <work dir>/emsdk manganese.tar.gz

The pieces of these scripts come from the build that made the prototype, but the
first two have not been run from start to finish on a clean machine.

    node tools/check_pages.mjs

loads all nine test pages in headless Chromium and reports crashes, blank pages,
errors and timings. `--reference` compares them with screenshots from native
Chromium.

## What is missing

- One frame, one tab: no iframes, pop-ups, workers, IndexedDB or cookies
  available to scripts.
- No sound, video or WebRTC.
- Dropping files on the page does nothing. Choosing files works, and so does
  saving them: `<a download>` with `blob:`, `data:` and same-origin addresses,
  and pages served as attachments. Where the browser would not save unasked, a
  button asks first; that has not been tried in Safari. More than ten downloads
  in a second are dropped, as in Chromium, and there is no "Save as" dialog
  (`showSaveFilePicker`).
- The JavaScript engine is the slow part. The plan's next step for it is
  generating WebAssembly instead of ARM code.

More in the [implementation plan](reports/Manganese%20implementation%20plan.md)
and the [research behind it](research_notes/Manganese%20implementation%20plan/).

## License

BSD, like Chromium: see [LICENSE](LICENSE).
