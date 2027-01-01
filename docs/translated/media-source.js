// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Media Source Extensions: the MediaSource of this browser that takes in what
// a page of the engine's appends to its own (host_media_source.cc). The engine
// sends one operation after another without waiting, so each buffer has a queue
// here, and answers with what is buffered when an append or a removal is done.

const KEPT_BEHIND = 3;     // Seconds left behind playback when making room.
const ENOUGH_AHEAD = 30;   // Seconds; beyond this a ManagedMediaSource that
const HOLD_MS = 2000;      // wants no more delays an append's end, this long.
const PATIENCE = 4;        // Half seconds to wait, paused, for room.

// ManagedMediaSource where there is nothing else, and on iPadOS, which has
// both: WebKit means it to be the one used on mobile devices.
export function hostSourceClass() {
  const managed = globalThis.ManagedMediaSource;
  const plain = globalThis.MediaSource;
  const mobile = /iPad|iPhone/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return managed && (!plain || mobile) ? managed : plain;
}

// What isTypeSupported() says of common types, for a Worker that cannot ask
// itself. A type not here is answered by its codecs' families.
const TYPES = ['video/mp4', 'audio/mp4', 'video/webm', 'audio/webm',
  'video/mp2t', 'audio/mpeg', 'audio/aac'];
const CODECS = ['', 'avc1.42E01E', 'avc1.4d400c', 'avc1.4d4015', 'avc1.4d401e',
  'avc1.4d401f', 'avc1.64001f', 'avc1.640028', 'avc1.64002a', 'avc1.640033',
  'hvc1.1.6.L93.B0', 'vp8', 'vp9', 'vp09.00.10.08', 'vp09.00.30.08',
  'vp09.00.31.08', 'vp09.00.40.08', 'vp09.00.51.08', 'vp09.02.10.10',
  'vp09.02.51.10.01.09.16.09.00', 'av01.0.00M.08', 'av01.0.05M.08',
  'av01.0.08M.08', 'av01.0.12M.08', 'av01.0.05M.10', 'av01.0.99M.08', 'av01.0.01M.08', 'av01.0.04M.08', 'av01.0.09M.08',
  'mp4a.40.2',
  'mp4a.40.5', 'mp4a.40.29', 'mp3', 'opus', 'vorbis', 'flac', 'ac-3', 'ec-3'];

export function sourceTypes() {
  const Source = hostSourceClass();
  if (!Source) return null;
  return Object.fromEntries(TYPES.flatMap((type) => CODECS.map((codec) => {
    const full = codec ? `${type}; codecs="${codec}"` : type;
    return [full, Source.isTypeSupported(full)];
  })));
}

const ranges = (list) => {
  const all = [];
  for (let i = 0; i < list.length; ++i) all.push(list.start(i), list.end(i));
  return all;
};

// Whether the update now running ended without an error.
const settled = (buffer) => new Promise((resolve) => {
  const listening = new AbortController();
  let failed = false;
  buffer.addEventListener('error', () => { failed = true; },
                          { signal: listening.signal });
  buffer.addEventListener('updateend', () => {
    listening.abort();
    resolve(!failed);
  }, { signal: listening.signal });
});

export class SourceSession {
  // `post` sends to the engine; `answered` runs after an answer to it.
  constructor(element, id, post, answered) {
    const Source = hostSourceClass();
    this.element = element;
    this.id = id;
    this.post = post;
    this.answered = answered;
    this.buffers = new Map();
    this.tail = Promise.resolve();  // Of what waited for every buffer.
    this.durationSeq = 0;
    this.closed = false;
    this.streaming = true;
    this.source = new Source();
    this.managed = Source === globalThis.ManagedMediaSource;
    this.source.addEventListener('sourceopen',
        () => post('mediaSourceOpen', { id }), { once: true });
    this.source.addEventListener('startstreaming', () => {
      this.streaming = true;
      this.wake?.();
    });
    this.source.addEventListener('endstreaming',
                                 () => { this.streaming = false; });
    this.url = URL.createObjectURL(this.source);
    element.disableRemotePlayback = true;  // ManagedMediaSource needs it.
    element.src = this.url;
  }

  // Whether the element's state would run ahead of an answer still to come.
  busy() {
    return [...this.buffers.values()].some(({ sb }) => sb?.updating);
  }

  state(done) {
    if (this.closed) return;
    const buffers = [];
    for (const [number, { sb }] of this.buffers) {
      try {
        if (sb) buffers.push([number, ranges(sb.buffered)]);
      } catch (error) {
        // It is gone from its source.
      }
    }
    this.post('mediaSourceState', { id: this.id, buffers, done,
        duration: this.source.duration, durationSeq: this.durationSeq });
  }

  queue(entry, task) {
    entry.chain = entry.chain.then(() => {
      if (!this.closed && !entry.removed) return task();
    }).catch((error) => console.warn(`MediaSource: ${error.message}`));
  }

  // Runs `task` when every buffer has done what came before.
  barrier(task) {
    const entries = [...this.buffers.values()];
    const all = Promise.all([this.tail, ...entries.map((e) => e.chain)])
        .then(() => { if (!this.closed) return task(); })
        .catch((error) => console.warn(`MediaSource: ${error.message}`));
    this.tail = all;
    for (const entry of entries) entry.chain = all;
  }

  async append(entry, bytes, seq, generation) {
    const { sb } = entry;
    let ok = !!sb;
    let full = false;
    let idle = 0;
    while (sb && generation === entry.generation && !this.closed &&
           !entry.removed) {
      try {
        sb.appendBuffer(bytes);
        ok = await settled(sb);
        break;
      } catch (error) {
        if (error.name !== 'QuotaExceededError') {
          console.warn(`appendBuffer: ${error.message}`);
          ok = false;
          break;
        }
        // The engine has told its page that the append began, so room is made
        // here: behind playback, or else by waiting for playback to move on.
        full = true;
        const end = this.element.currentTime - KEPT_BEHIND;
        if (sb.buffered.length && sb.buffered.start(0) < end) {
          sb.remove(0, end);
          await settled(sb);
        } else if (!this.element.paused || ++idle < PATIENCE) {
          if (!this.element.paused) idle = 0;
          await new Promise((resolve) => setTimeout(resolve, 500));
        } else {
          // Nothing will make room. The data is dropped: its page finds it not
          // buffered, and is refused more until it removes some.
          console.warn('MediaSource: no room for an append, which was dropped');
          break;
        }
      }
    }
    if (this.managed && ok && !this.streaming && this.ahead(sb) > ENOUGH_AHEAD) {
      await new Promise((resolve) => {
        this.wake = resolve;
        setTimeout(resolve, HOLD_MS);
      });
    }
    this.answer(entry, seq, ok, full);
  }

  ahead(sb) {
    const time = this.element.currentTime;
    for (let i = 0; i < sb.buffered.length; ++i) {
      if (sb.buffered.start(i) <= time && time < sb.buffered.end(i)) {
        return sb.buffered.end(i) - time;
      }
    }
    return 0;
  }

  answer(entry, seq, ok, full) {
    if (entry.removed) return;
    let offset = 0;
    try {
      offset = entry.sb.timestampOffset;
    } catch (error) {
      ok = false;
    }
    this.state({ buffer: entry.number, seq, ok, offset, full });
    this.answered();  // The element's state, which the engine puts first.
  }

  // One operation of the engine's.
  run({ buffer: number, seq, action, a, b, text, bytes }) {
    const entry = this.buffers.get(number);
    const source = this.source;
    if (action === 'add') {
      const added = { number, chain: this.tail, generation: 0, sb: null };
      try {
        added.sb = source.addSourceBuffer(text);
        added.sb.addEventListener('bufferedchange', () => this.state());
      } catch (error) {
        console.warn(`addSourceBuffer(${text}): ${error.message}`);
      }
      this.buffers.set(number, added);
    } else if (action === 'duration') {
      this.barrier(() => {
        this.durationSeq = seq;
        try {
          source.duration = a;
        } finally {
          this.state();
        }
      });
    } else if (action === 'endOfStream') {
      this.barrier(() => {
        this.durationSeq = seq || this.durationSeq;
        try {
          if (source.readyState === 'open') {
            if (a) source.endOfStream(a === 1 ? 'network' : 'decode');
            else source.endOfStream();
          }
        } finally {
          this.state();
        }
      });
    } else if (action === 'reopen') {
      this.barrier(() => {
        const sb = [...this.buffers.values()][0]?.sb;
        // Setting this reopens an ended source.
        if (sb && source.readyState === 'ended') {
          sb.timestampOffset = sb.timestampOffset;
        }
      });
    } else if (!entry) {
      return;
    } else if (action === 'append') {
      const { generation } = entry;
      this.queue(entry, () => this.append(entry, bytes, seq, generation));
    } else if (action === 'remove' || action === 'evict') {
      this.queue(entry, async () => {
        let ok = !!entry.sb;
        try {
          entry.sb.remove(a, b);
          await settled(entry.sb);
        } catch (error) {
          console.warn(`remove(${a}, ${b}): ${error.message}`);
          ok = false;
        }
        if (action === 'remove') this.answer(entry, seq, ok, false);
        else this.state();
      });
    } else if (action === 'abort') {
      // At once, if an append is running; else in turn.
      ++entry.generation;
      const now = () => {
        if (entry.sb && source.readyState === 'open') entry.sb.abort();
        this.state();
      };
      try {
        if (entry.sb?.updating) now();
        else this.queue(entry, now);
      } catch (error) {
        console.warn(`abort: ${error.message}`);
      }
    } else if (action === 'removeBuffer') {
      entry.removed = true;
      this.buffers.delete(number);
      try {
        if (entry.sb) source.removeSourceBuffer(entry.sb);
      } catch (error) {
        console.warn(`removeSourceBuffer: ${error.message}`);
      }
    } else {
      this.queue(entry, () => {
        if (!entry.sb) return;
        if (action === 'mode') entry.sb.mode = a ? 'sequence' : 'segments';
        else if (action === 'changeType') entry.sb.changeType(text);
        else entry.sb[action] = a;  // timestampOffset, appendWindowStart, End.
      });
    }
  }

  close() {
    this.closed = true;
    this.wake?.();
    URL.revokeObjectURL(this.url);
  }
}
