# manganese

Chromium compiled to WebAssembly, running as a web page. The target is Safari on
iPadOS; the browser inside the page is Blink and V8 from Chromium 155.0.8048.0,
drawing through the page's WebGPU.

This is a prototype. It loads every page of <https://vibe-grimoire.vrwarp.com/>,
its test site, and draws them much as native Chromium does. It is developed in desktop
Chromium with software-emulated WebGPU. It also runs on an iPad, where it is
slow. The toolbar shows the frame rate, and how long the engine and then the GPU
take to draw a frame; a lower
resolution, chosen in the settings, draws fewer pixels.

## Running it

With a built or downloaded `dist/`, and Node 22 or later:

    node relay/relay.mjs

and open <http://localhost:8080/>. It starts with
the pages visited before. To start with a page, add `#url=` and an
address. A web page cannot open connections to other sites, so the relay does,
and everyone runs their own. The page does its own TLS: the relay sees which
sites you visit, but not what passes between you and the HTTPS ones.

On an iPad, browsers offer WebGPU only over HTTPS, so give the relay a
certificate the iPad trusts:

    HOST=0.0.0.0 TLS_CERT=cert.pem TLS_KEY=key.pem node relay/relay.mjs

It prints the address to open, with the token it requires; put your computer's
name in place of `0.0.0.0`. A tunnel that adds HTTPS, such as `tailscale serve`,
works too. Without WebGPU the page falls back to drawing on the CPU.

## Using a hosted page

The page is static files, so any host can serve it, GitHub Pages included.
Whoever opens it names a relay once. The first screen offers Mercury Workshop's
public one, which sees the names of the sites visited, or their own.

The relay can be any [Wisp](https://github.com/MercuryWorkshop/wisp-protocol)
server, of version 1 or 2, with or without a version 2 password. Version 2's
other login, with a key, is not supported. wisp-server-python and wisp-js are
tested; the first has no passwords, and the second leaves checking them to you.
A page served over HTTPS needs a `wss://` address, so put the relay behind the
reverse proxy you already use; `ws://localhost` works only on the same computer,
and not in every browser. Without a password most Wisp servers let anybody in.

Or run manganese's own, a single file, in Docker's stock Node image:

    docker run -d --init --name manganese-relay -p 8080:8080 \
      -v "$PWD/relay/relay.mjs:/app/relay/relay.mjs:ro" \
      -e HOST=0.0.0.0 -e WISP_USER=me -e WISP_PASSWORD=choose-a-long-one \
      node:22-alpine node /app/relay/relay.mjs

Its address is then `wss://your.host/wisp/`. For clients that know only version 1,
set `TOKEN` in place of the password and put it in the address:
`wss://your.host/wisp/the-token/`. With neither,
`ALLOW_ORIGIN=https://someone.github.io node relay/relay.mjs` lets a page at that
origin use `ws://localhost:8080/wisp/`.

`tools/build_site.sh <emsdk dir>` makes the static site in `docs/` from `dist/`.
To publish it, open the repository's Settings → Pages, choose "Deploy from a
branch", and pick the branch and its `/docs` folder.

### On the Home Screen

As an installed app, manganese has the whole screen. Settings → General →
Install, and the first screen, offer it where the browser can: Chromium asks, and
Safari, which has no prompt, gets the steps from
[pwa-install](https://github.com/khmyznikov/pwa-install). On an iPad the app
shares nothing with the page in Safari, so install it before setting it up. It is
not offered with a `#token=` in the address, which an installed app would lose.

## How it works

| Part | What it is |
| --- | --- |
| `engine/` | The embedder: Blink's renderer with no browser process or threads, a compositor behind a setting, and stand-ins for the services those provide |
| `patches/` | Changes to Chromium. V8 generates 32-bit ARM code and runs it in its own ARM simulator, compiled to WebAssembly. Its built-in functions are WebAssembly themselves, made of their ARM code when the engine is built; pages can use WebAssembly too |
| `shell/` | The page around the engine, and the Worker it runs in. In Safari the page makes the engine's WebGPU calls for it, because Safari copies what a Worker draws |
| `relay/` | A Wisp server for each user to run. No dependencies |
| `tls/` | The page's TLS client: Chromium's BoringSSL and root certificates |
| `tools/` | Setting up, building, packaging and checking |

Page JavaScript therefore runs at a fraction of native speed: Speedometer 3.1 gives
2.7 on an M1 iPad Pro, where Safari itself gets 24. Before the built-in functions
were translated it gave 1.7, and these times are from then: Tailwind's
in-browser compiler, which most of the test pages use, takes about 2.5 seconds
on the build machine (software GPU aside),
and restoring a small photo with OpenCV takes up to half a minute.

## Building it

[AGENTS.md](AGENTS.md) has this in detail, with how to change, check and publish it.

Linux, 16 GB of memory, about 50 GB of disk and some hours:

    tools/setup.sh <work dir>
    tools/build.sh <work dir> -j8
    tools/fetch_fonts.sh
    tools/devtools/build.sh <chromium>/third_party/devtools-frontend/src dist/devtools
    tools/package.sh <work dir>/emsdk manganese.tar.gz

The pieces of these scripts come from the build that made the prototype, but the
first two have not been run from start to finish on a clean machine.

    node tools/check_pages.mjs

loads all nine test pages in headless Chromium and reports crashes, blank pages,
errors and timings. `--reference` compares them with screenshots from native
Chromium.

## What is missing

- No video calls (WebRTC), camera, microphone, passkeys or WebGPU for pages. They
  look absent to a page, which can then do without.
- PDFs are shown over their tab by Mozilla's pdf.js, without forms that compute and
  without a search. One inside another page is a link to a tab of its own.
- WebGL is the browser's own, and its pictures pass through memory to be painted
  with the page, so a large canvas costs more than in the browser itself. Safari
  allows few pages at once to have it. It has not been tried there.
- Two windows of manganese are two browsers: `BroadcastChannel` and
  `navigator.locks` reach the tabs of one.
- Web workers need shared memory, which the published page has from its second
  visit on. Shared workers are
  for all tabs of a site. No more than 100 workers run at once. Service workers answer for pages, but not for those
  within another site's page nor for web workers, and get no push messages.
- Tabs share one thread, so a busy page stalls all of them, and all are in one
  process and its 2 GB of memory. When much of that is used, the page of a tab that
  has been out of sight for a while is given up, and loaded again when you come back.
  Left alone are tabs with something typed, sound, or a question before leaving. Pop-ups, which are windows that a page gives a size, lie over the page
  in a window that can be pinned, put away as a bubble or made a tab; other new
  windows are tabs. Both are blocked without a tap or a click, unless the site is
  allowed. `alert()`, `confirm()` and `prompt()` stop every
  tab until they are answered. `Cross-Origin-Opener-Policy` does not cut an opener off,
  and going back in a tab's history does not survive a restart.
- The engine needs JavaScript Promise Integration (Safari 27, Chrome 137): with
  it, deep recursion goes on from an empty stack, and a dialog can wait. Without
  it, pages that nest deeply crash in Safari, and dialogs are as if cancelled.
- Sites can ask for the location and for notifications, and the settings list what
  each may do. Other permissions are denied unasked, camera and microphone among
  them.
- Notifications are shown by the browser the page runs in, which has to allow them
  too; on an iPad it does so only from the Home Screen. They come only while
  manganese runs, as there is no push. A site can ask for them only after a tap
  or a click.
- On an iPad the page asks not to be zoomed as a whole, and whether a pinch on a
  trackpad then does anything is up to Safari, which tells pages only of pinches
  on the screen.
- DevTools is Chromium's own (`tools/devtools/`), without breakpoints, the
  Performance, Memory and Lighthouse panels, and device emulation. Its Network
  panel does not show documents, only what they load.
- IndexedDB is kept in the IndexedDB of the browser the page runs in, and all
  sites share that browser's quota for this page, and its rules for evicting it
  (Safari may delete it after seven days unused, except from the Home Screen).
  It has not been tried in Safari.
- Frames work, cross-origin ones included, but all in one process: Blink's own
  origin checks are all that keeps them apart, so a bug in Blink or V8 that a
  browser would contain in one process exposes every frame. What a browser
  process would enforce for them (`X-Frame-Options`, `frame-ancestors`,
  `frame-src`, sandboxing, mixed content) is redone in
  `renderer/manganese/frame_policy.cc`, without `csp` attributes (Embedded
  Enforcement), COEP or CORP. Going back or forward to a page restores it by
  loading it again, and repeats no form submission.
- Cookies work, and persistent ones are kept in this page's IndexedDB. **Any
  page served from the same origin as manganese can read them, `HttpOnly` ones
  too** (on GitHub Pages that is every site of the same user), so host it on an
  origin of its own before logging in anywhere that matters. The settings
  can clear them. With manganese open in two tabs, the last to save wins. There is
  no setting to block third-party cookies.
- A reloaded page that came from a form's POST is asked for with GET: there is
  no prompt to confirm sending it again.
- CORS: preflights are sent but their answers are not cached, and redirects in
  between are not checked.
- Copy and paste carry plain text, HTML and PNG images, and files pasted in.
  Pages' custom formats, SVG and rich text stay behind. A page that asks to
  read the clipboard gets a button that the user has to press, each time. Where
  the browser will not write without one, a button asks there too.
- The context menu has no spelling suggestions, no "Save link as" and nothing
  for video or audio. Selected text has no touch handles: a long press selects
  a word, and a selection cannot be dragged wider with a finger.
- AutoFill: while a page's field is for a user name, password, one-time code,
  e-mail, name, phone or address, a hidden field of the same kind takes the
  focus, so that your browser offers its passwords and contact details. **To it,
  every site is this one page**: it cannot suggest by site, so you pick from the
  whole list, and nothing stops you from picking one site's password on another.
  Only the field you are in gets contact details. Manganese does not save
  logins, and your browser cannot save them for sites. A strong password your
  browser suggests goes into the page, but may not be saved anywhere: check your
  passwords before you rely on it. Tried in Chromium only, with AutoFill
  imitated, not in Safari.
- None of the clipboard or the menu has been tried in Safari. There, copying by
  a page's own button depends on starting the write during the tap.
- No WebRTC. `<video>`, `<audio>` and Web Audio's output are played by your
  browser, with its codecs, so what plays depends on it; they have been tried
  in Chromium only, not in Safari. Media Source Extensions go the same way: what
  a page appends is handed to a `MediaSource` of your browser, or to a
  `ManagedMediaSource` on an iPad, and `isTypeSupported()` is your browser's
  answer. Appends finish only when your browser has finished them, and buffer
  limits are the engine's estimate (8 MB of sound, 100 MB of video). There are
  no `MediaSource` in a worker. Not there: HLS played by a `<video>`
  itself, `decodeAudioData()`, sound of a media element routed through Web Audio
  (it plays directly), protected media and picture-in-picture. On iPadOS a page
  cannot set a player's volume, only mute it. A server that answers no range
  requests has its whole file read first, up to 256 MB.
- Fullscreen gives the page the whole window, and the screen too where your
  browser allows it. Neither this nor Media Source Extensions has been tried in
  Safari.
- YouTube's pages load and search, but whether its videos play depends on
  YouTube accepting where you connect from: from the build machine it refused
  them.
- Files are kept as HTTP says, up to 300 MB, for each site apart, and with
  scripts what V8 compiled of them.
- WebSockets, server-sent events and streamed `fetch` bodies work, over HTTP/2
  where a site has it, but for WebSockets, which have no
  `permessage-deflate`. A Wisp
  client cannot slow a sender, so what a page is slow to read waits in the
  browser's memory. HTML is shown while it arrives, other documents and what a
  service worker answers only once they are whole. Request bodies are sent whole.
- Dragging within a page works with a mouse, and on a touch screen after a long
  press that moves. Nothing can be dragged out to another app. Dropping files,
  text and links from your computer onto a page works, but not folders,
  `webkitGetAsEntry()` returns `null`, and a file or link dropped where the
  page does not take it is not opened. Neither has been tried in Safari.
- Fingers and Apple Pencil give pages touch and pointer events, with Chromium's
  own gesture recognizer for taps, long presses, scrolls, flings and pinches.
  There is no overscroll bounce, no double tap to zoom, and scrolling is not as
  smooth as a browser's compositor makes it. `TOUCH` in `shell/touch.js` turns
  it off. Tried with Chromium's emulated touch only, not on an iPad.
- Choosing files works, and so does saving them: `<a download>` with `blob:`,
  `data:` and same-origin addresses, and pages served as attachments. Where the
  browser would not save unasked, a button asks first; that has not been tried
  in Safari. More than ten downloads in a second are dropped, as in Chromium.
- `showOpenFilePicker()` and `showSaveFilePicker()` have no files of yours
  behind them: what a page writes, to a new file or one it opened, is
  downloaded as a copy each time it closes the file. No dialog lets you name it.
  `showDirectoryPicker()` is absent. The origin private file system is kept in
  your browser's, a directory to a site; its files are held in memory while
  written (512 MB at most), handles cannot be stored in IndexedDB, and
  `navigator.storage.estimate()` counts only those files.
- The JavaScript engine is the slow part. What V8 compiles while
  a page runs is still ARM code in a simulator; the
  [next step](reports/JavaScript%20engine%20design.md) is to translate that too.

More in the [implementation plan](reports/Manganese%20implementation%20plan.md)
and the [research behind it](research_notes/Manganese%20implementation%20plan/).

## License

BSD, like Chromium: see [LICENSE](LICENSE).
