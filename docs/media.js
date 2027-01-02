// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The media elements that play for the engine's <video> and <audio>. Workers
// have none, so they live here: one for each of the engine's players, out of
// sight. Their bytes come from the engine, which fetches them through the
// relay, by way of a service worker (media-sw.js); their state, and for video
// their frames, go back to it.

import { timed } from './page-work.js';
import { SourceSession, sourceTypes } from './media-source.js';

const BLOCK = 1 << 20;        // How much of a resource is asked for at a time.
const BLOCKS_KEPT = 8;        // Per player.
const SPARES = 3;             // Elements kept ready to make sound.
const STALE_FRAME_MS = 500;   // A frame not used by now may never be.

let worker;
let holder;  // Where the elements are: drawn under the canvas, so never seen.
const players = new Map();
const spares = [];  // Elements a user gesture has unlocked.
// Other pages of this origin may have players of their own.
const token = Array.from(crypto.getRandomValues(new Uint8Array(12)),
                         (b) => b.toString(16).padStart(2, '0')).join('');
let bitmapsOnly = typeof VideoFrame !== 'function';

// What canPlayType() says of each container, alone and with one codec of each
// family, for the engine to answer its pages from.
const CONTAINERS = ['video/mp4', 'video/x-m4v', 'video/quicktime',
  'video/webm', 'video/ogg', 'video/x-matroska', 'video/mpeg', 'video/3gpp',
  'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/mpeg', 'audio/mp3',
  'audio/webm', 'audio/ogg', 'application/ogg', 'audio/wav', 'audio/x-wav',
  'audio/wave', 'audio/flac', 'audio/x-flac', 'audio/3gpp'];
const CODECS = {
  avc: 'avc1.42E01E', hevc: 'hvc1.1.6.L93.B0', vp8: 'vp8',
  vp9: 'vp09.00.10.08', av1: 'av01.0.05M.08', theora: 'theora',
  aac: 'mp4a.40.2', mp3: 'mp3', opus: 'opus', vorbis: 'vorbis', flac: 'flac',
  ac3: 'ac-3', ec3: 'ec-3', pcm: '1',
};

export function playableTypes() {
  const probe = document.createElement('video');
  const playable = Object.fromEntries(CONTAINERS.map((type) => [type,
      Object.fromEntries(
          [['', probe.canPlayType(type)], ...Object.entries(CODECS).map(
              ([family, codec]) =>
                  [family, probe.canPlayType(`${type}; codecs="${codec}"`)])])]));
  return { ...playable, source: sourceTypes() };
}

// True once the service worker will see this page's requests.
const served = (async () => {
  const container = navigator.serviceWorker;
  if (!container) return false;
  try {
    // The app's own takes this in, where it has one: a page has only one.
    await container.register(
        document.documentElement.dataset.site === 'static' ? 'sw.js'
            : 'media-sw.js', { updateViaCache: 'none' });
    await container.ready;
  } catch (error) {
    console.warn(`No service worker for media: ${error.message}`);
    return false;
  }
  if (container.controller) return true;
  // The first visit: it takes this page over in a moment.
  return new Promise((resolve) => {
    container.addEventListener('controllerchange', () => resolve(true),
                               { once: true });
    setTimeout(() => resolve(!!container.controller), 3000);
  });
})();

function newElement() {
  const element = document.createElement('video');
  element.playsInline = true;
  element.setAttribute('playsinline', '');
  element.disableRemotePlayback = true;
  element.style.cssText = 'position:absolute;width:2px;height:2px';
  holder.append(element);
  return element;
}

// Safari lets an element make sound only once it has been touched by a user
// gesture, and the page's own gesture handling is a round trip away in the
// engine. So each gesture unlocks what is playing and a few spare elements.
function unlock() {
  for (const player of players.values()) {
    const { element, playing, source } = player;
    if (playing) {
      element.play().catch(() => {});
    } else if (source && !player.touched) {
      // Its element cannot be swapped for an unlocked one later.
      element.play().catch(() => {});
      element.pause();
    }
    player.touched = true;
  }
  while (spares.length < SPARES) {
    const element = newElement();
    element.load();
    spares.push(element);
  }
  unlockAudio();
}

const post = (type, values, transfer) =>
    worker.postMessage({ type, ...values }, transfer);

class Player {
  constructor(id, isVideo) {
    this.id = id;
    this.isVideo = isVideo;
    this.seq = 0;  // Of the engine's last command.
    this.playing = false;  // As the engine last said.
    this.muted = false;
    this.volume = 1;
    this.rate = 1;
    this.preload = 'auto';
    this.pitch = true;
    this.blocks = new Map();
    this.waiting = new Map();  // Reads, by request number.
    this.requests = 0;
    this.total = null;
    this.whole = null;  // All the bytes, where there are no ranges.
    this.type = '';
    this.blobUrl = null;
    this.mediaTime = 0;
    this.presented = 0;
    this.attach(spares.pop() ?? newElement());
  }

  attach(element) {
    this.element = element;
    this.listeners = new AbortController();
    const options = { signal: this.listeners.signal };
    for (const name of ['loadstart', 'progress', 'suspend', 'stalled',
        'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough', 'playing',
        'waiting', 'seeked', 'ended', 'durationchange', 'resize', 'ratechange',
        'timeupdate']) {
      element.addEventListener(name, () => this.report(), options);
    }
    for (const name of ['loadeddata', 'seeked', 'pause', 'resize']) {
      element.addEventListener(name, () => this.grab(), options);
    }
    element.addEventListener('pause', () => {
      // Not asked for: a call came in, or the browser would not let it go on.
      // (Not so if it plays again already, by a command that overtook this.)
      if (this.playing && element.paused && !element.ended && !element.error) {
        this.stopped();
      }
    }, options);
    element.addEventListener('error', () => this.failed(), options);
    if (this.isVideo) this.watchFrames(element);
  }

  apply() {
    const element = this.element;
    element.muted = this.muted;
    element.volume = this.volume;
    element.preload = this.preload;
    element.preservesPitch = this.pitch;
    try {
      element.defaultPlaybackRate = this.rate;
      element.playbackRate = this.rate;
    } catch (error) {
      console.warn(`Playback rate ${this.rate}: ${error.message}`);
    }
  }

  async load() {
    const element = this.element;
    this.apply();
    if (await served) {
      if (this.element !== element || !players.has(this.id)) return;
      element.src = new URL(`media/${token}/${this.id}`, location.href).href;
    } else {
      await this.loadWhole();
    }
    if (this.playing) this.play();
  }

  // Without a service worker the element gets the whole resource, as a blob.
  async loadWhole() {
    try {
      const { bytes, type, status } = await this.fetch(0, -1);
      if (!players.has(this.id)) return;
      if (!status) return;  // The engine has said so to its page.
      this.blobUrl = URL.createObjectURL(
          new Blob([bytes], { type: mediaType(type, bytes) }));
      this.element.src = this.blobUrl;
    } catch (error) {
      console.warn(`Media was not loaded: ${error.message}`);
    }
  }

  play() {
    const element = this.element;
    element.play().catch((error) => {
      if (error.name !== 'NotAllowedError' || this.element !== element ||
          !this.playing) {
        return;
      }
      // This element was never unlocked; one that was can take its place.
      if (spares.length && !this.source) this.replace(spares.pop());
      else this.stopped();
    });
  }

  replace(element) {
    // A MediaSource stays with its element.
    if (this.source) {
      this.stopped();
      return;
    }
    const old = this.element;
    const time = old.currentTime;
    const source = old.src;
    this.listeners.abort();
    release(old);
    this.attach(element);
    this.apply();
    element.src = source;
    if (time) element.currentTime = time;
    element.play().catch(() => this.stopped());
  }

  stopped() {
    this.playing = false;
    post('mediaPaused', { id: this.id });
    this.report();
  }

  command(name, value, seq) {
    const element = this.element;
    this.seq = seq;
    if (name === 'load') {
      this.load();
      return;
    }
    if (name === 'source') {
      this.apply();
      this.source = new SourceSession(element, this.id, post,
                                      () => this.report());
      if (this.playing) this.play();
      return;
    }
    if (name === 'play') {
      this.playing = true;
      if (element.src) this.play();
    } else if (name === 'pause') {
      this.playing = false;
      element.pause();
    } else if (name === 'seek') {
      element.currentTime = value;
      // An element that ran to its end stopped; the engine did not, if it
      // is looping.
      if (this.playing && element.src && element.paused) this.play();
    } else if (name === 'volume') {
      // iPadOS ignores an element's volume, but not its being muted.
      this.muted = value === 0;
      if (value) this.volume = Math.min(1, value);
      element.muted = this.muted;
      element.volume = this.volume;
    } else if (name === 'rate') {
      this.rate = value;
      this.apply();
    } else if (name === 'preload') {
      this.preload = ['none', 'metadata', 'auto'][value];
      element.preload = this.preload;
    } else if (name === 'pitch') {
      this.pitch = !!value;
      element.preservesPitch = this.pitch;
    }
    this.report();
  }

  report() {
    const element = this.element;
    if (!element.src || this.source?.busy()) return;
    const ranges = (list) => {
      const all = [];
      for (let i = 0; i < list.length; ++i) {
        all.push(list.start(i), list.end(i));
      }
      return all;
    };
    const error = element.error;
    post('mediaState', {
      id: this.id,
      seq: this.seq,
      readyState: element.readyState,
      networkState: element.networkState === 1 ? 1 : 2,
      duration: element.duration,
      width: element.videoWidth,
      height: element.videoHeight,
      hasAudio: element.audioTracks ? element.audioTracks.length > 0 : true,
      ended: element.ended,
      seeking: element.seeking,
      error: error ? Math.max(2, error.code) : 0,
      message: error?.message ?? '',
      time: element.currentTime,
      stamp: performance.timeOrigin + performance.now(),
      rate: element.playbackRate,
      advancing: !element.paused && !element.seeking && !element.ended &&
                 element.readyState >= 3,
      buffered: ranges(element.buffered),
      seekable: ranges(element.seekable),
    });
  }

  failed() {
    if (!this.element.src) return;
    // A browser that did not ask the service worker for its media.
    if (!this.source && !this.blobUrl && !this.asked) {
      this.loadWhole().then(() => { if (this.playing) this.play(); });
      return;
    }
    this.report();
  }

  // Frames go to the engine one at a time: the next when it has used the last.
  watchFrames(element) {
    const signal = this.listeners.signal;
    if (!element.requestVideoFrameCallback) {
      const tick = () => {
        if (signal.aborted) return;
        if (!element.paused && element.currentTime !== this.mediaTime) {
          this.mediaTime = element.currentTime;
          this.grab();
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return;
    }
    const seen = (now, { mediaTime, presentedFrames }) => {
      if (signal.aborted) return;
      this.mediaTime = mediaTime;
      this.presented = presentedFrames;
      this.grab();
      element.requestVideoFrameCallback(seen);
    };
    element.requestVideoFrameCallback(seen);
  }

  async grab() {
    const element = this.element;
    if (!this.isVideo || element.readyState < 2 || !element.videoWidth) return;
    if (this.grabbing ||
        (this.sent && performance.now() - this.sent < STALE_FRAME_MS)) {
      this.dirty = true;
      return;
    }
    this.dirty = false;
    this.grabbing = true;
    let frame;
    try {
      const timestamp = Math.round(this.mediaTime * 1e6);
      frame = bitmapsOnly ? await createImageBitmap(element)
          : timed('video frame', () => new VideoFrame(element, { timestamp }));
    } catch (error) {
      // No picture yet, as can be while a MediaSource fills.
      if (error.name !== 'InvalidStateError') {
        console.warn(`A video frame was not read: ${error.message}`);
      }
    }
    this.grabbing = false;
    if (!frame) return;
    if (this.element !== element || !players.has(this.id)) {
      frame.close();
      return;
    }
    this.sent = performance.now();
    post('mediaFrame', { id: this.id, frame, mediaTime: this.mediaTime,
                         presented: this.presented }, [frame]);
  }

  taken() {
    this.sent = 0;
    if (this.dirty) this.grab();
  }

  // A range of the resource from the engine.
  fetch(offset, length) {
    const request = ++this.requests;
    return new Promise((resolve) => {
      this.waiting.set(request, resolve);
      post('mediaRead', { id: this.id, request, offset, length });
    });
  }

  data({ request, status, total, mime, bytes }) {
    this.waiting.get(request)?.({ status, total, type: mime, bytes });
    this.waiting.delete(request);
  }

  block(index) {
    let block = this.blocks.get(index);
    if (block) {
      this.blocks.delete(index);  // To be the newest again.
    } else {
      block = this.fetch(index * BLOCK, BLOCK).then(async (reply) => {
        // A 206 that does not say how much there is leaves no way but all.
        if (reply.status === 206 && reply.total < 0) {
          reply = await this.fetch(0, -1);
        }
        if (!reply.status) throw new Error('the resource could not be read');
        this.type ||= mediaType(reply.type, index ? null : reply.bytes);
        if (reply.status !== 206) {
          this.whole = reply.bytes;
          this.total = reply.bytes.length;
        } else {
          this.total = reply.total;
        }
        return reply.bytes;
      });
      block.catch(() => this.blocks.delete(index));
    }
    this.blocks.set(index, block);
    if (this.blocks.size > BLOCKS_KEPT) {
      this.blocks.delete(this.blocks.keys().next().value);
    }
    return block;
  }

  // Answers one request of the service worker's.
  async serve({ start, end }, port) {
    this.asked = true;
    try {
      // The first block says how long the resource is, and its type.
      if (this.total === null) await this.block(0);
      if (start < 0) start = Math.max(0, this.total + start);
      end = Math.min(end ?? this.total - 1, this.total - 1);
      if (start > end) {
        port.postMessage({ status: 416, total: this.total });
        return;
      }
      if (!this.type) {
        this.type = mediaType('', await this.block(0));
      }
    } catch (error) {
      port.postMessage({ status: 502 });
      return;
    }
    let at = start;
    port.onmessage = async ({ data }) => {
      if (data === 'cancel' || !players.has(this.id)) {
        port.close();
        return;
      }
      if (at > end) {
        port.postMessage({ done: true });
        port.close();
        return;
      }
      try {
        const index = Math.floor(at / BLOCK);
        const source = this.whole ?? await this.block(index);
        const offset = this.whole ? 0 : index * BLOCK;
        const bytes = source.slice(at - offset,
                                   Math.min(end + 1 - offset, at - offset + BLOCK));
        if (!bytes.length) throw new Error('the resource is shorter than said');
        at += bytes.length;
        port.postMessage({ bytes }, [bytes.buffer]);
      } catch (error) {
        port.postMessage({ error: error.message });
      }
    };
    port.postMessage({ status: 200, start, end, total: this.total,
                       type: this.type });
  }

  destroy() {
    players.delete(this.id);
    this.listeners.abort();
    for (const resolve of this.waiting.values()) resolve({ status: 0 });
    this.waiting.clear();
    this.source?.close();
    release(this.element);
    if (this.blobUrl) URL.revokeObjectURL(this.blobUrl);
  }
}

function release(element) {
  element.pause();
  element.removeAttribute('src');
  element.load();
  element.remove();
}

// The element is told a media type or nothing a document could be: the
// server's if it is one, or else what the bytes look like.
function mediaType(served, bytes) {
  const type = served.toLowerCase().split(';')[0].trim();
  if (/^(audio|video)\/[\w.+-]+$|^application\/ogg$/.test(type)) return type;
  const at = (offset, text) => bytes &&
      [...text].every((c, i) => bytes[offset + i] === c.charCodeAt(0));
  return at(4, 'ftyp') ? 'video/mp4' : at(0, '\x1a\x45\xdf\xa3') ? 'video/webm'
      : at(0, 'OggS') ? 'application/ogg' : at(8, 'WAVE') ? 'audio/wav'
      : at(0, 'fLaC') ? 'audio/flac'
      : at(0, 'ID3') || (bytes?.[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
          ? 'audio/mpeg' : 'application/octet-stream';
}

// Web Audio's output: the engine renders, and hands the samples straight to a
// worklet here (audio-worklet.js), which only needs to be started.
let audioContext = null;
let worklet = null;  // Resolves once the context has the processor.
const outputs = new Map();  // To their nodes.

function context() {
  return audioContext ??= new AudioContext({ sampleRate: 48000,
                                             latencyHint: 'interactive' });
}

async function startAudio({ id, channels, port }) {
  outputs.set(id, null);
  try {
    worklet ??= context().audioWorklet.addModule('audio-worklet.js');
    await worklet;
    if (!outputs.has(id)) return;  // Stopped meanwhile.
    const node = new AudioWorkletNode(context(), 'manganese-output', {
      numberOfInputs: 0, outputChannelCount: [channels],
    });
    node.port.postMessage({ port }, [port]);
    node.connect(context().destination);
    outputs.set(id, node);
    // Stays suspended, silently, until a user gesture lets it run.
    await context().resume();
  } catch (error) {
    console.warn(`No sound from Web Audio: ${error.message}`);
  }
}

function stopAudio({ id }) {
  outputs.get(id)?.disconnect();
  outputs.delete(id);
  if (!outputs.size) audioContext?.suspend().catch(() => {});
}

// A context started once during a user gesture can be started again later, so
// the first gesture does that, and rests it if the page has no use for it.
function unlockAudio() {
  if (audioContext?.state === 'running') return;
  if (audioContext && !outputs.size) return;
  context().resume().then(() => {
    if (!outputs.size) audioContext.suspend();
  }).catch(() => {});
}

export function attach(engineWorker, view) {
  worker = engineWorker;
  holder = document.createElement('div');
  holder.setAttribute('aria-hidden', 'true');
  holder.style.cssText =
      'position:absolute;left:0;top:0;width:2px;height:2px;overflow:hidden;' +
      'pointer-events:none';
  view.prepend(holder);  // Before the canvas, which covers it.
  for (const name of ['pointerup', 'touchend', 'click', 'keydown']) {
    addEventListener(name, unlock, { capture: true, passive: true });
  }
  navigator.serviceWorker?.addEventListener('message', ({ data, ports }) => {
    if (data?.type !== 'manganese-media' || data.token !== token) return;
    const player = players.get(data.id);
    if (player) player.serve(data, ports[0]);
    else ports[0].postMessage({ status: 404 });
  });
  navigator.serviceWorker?.startMessages();
}

const operations = {
  create({ id, video }) { players.set(id, new Player(id, video)); },
  command({ id, name, value, seq }) {
    if (name === 'destroy') players.get(id)?.destroy();
    else players.get(id)?.command(name, value, seq);
  },
  data(message) { players.get(message.id)?.data(message); },
  source(message) { players.get(message.id)?.source?.run(message); },
  taken({ id }) { players.get(id)?.taken(); },
  // The engine's GPU would not take a VideoFrame.
  bitmaps() { bitmapsOnly = true; },
  startAudio,
  stopAudio,
};

export function handle(message) {
  operations[message.op](message);
}
