// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The engine's half of <video> and <audio>, in its Worker: it passes the
// engine's commands to the media elements of the page (media.js), and keeps
// what they report, which the engine reads without waiting.

import { after } from './calls.js';

const players = new Map();
let playable = {};
let engine;
let queue;  // GPUQueue
let scratch;  // For reading a frame's pixels.
let bitmaps = false;

const post = (op, values, transfer) =>
    postMessage({ type: 'media', op, ...values }, transfer);
const now = () => performance.timeOrigin + performance.now();

function timeOf(player) {
  if (!player.advancing) return player.time;
  const time =
      player.time + (now() - player.stamp) / 1000 * player.rate;
  // A report may put it a little behind what was already told.
  player.told = player.told - time < 0.2 ? Math.max(player.told, time) : time;
  return player.told;
}

function rebase(player, time) {
  player.time = time;
  player.told = time;
  player.stamp = now();
}

// MIMETypeRegistry::SupportsType: no, probably, maybe.
const ANSWERS = { '': 0, probably: 1, maybe: 2 };

function family(codec) {
  const name = codec.trim().replace(/"/g, '');
  const found = [
    [/^avc[13](\.|$)/, 'avc'], [/^(hvc1|hev1)(\.|$)/, 'hevc'],
    [/^vp0?8(\.|$)/, 'vp8'], [/^vp0?9(\.|$)/, 'vp9'], [/^av01(\.|$)/, 'av1'],
    [/^theora$/, 'theora'], [/^mp4a\.(69|6[bB])$|^\.?mp3$/, 'mp3'],
    [/^mp4a\.40\.34$/, 'mp3'], [/^mp4a(\.|$)/, 'aac'], [/^opus$/i, 'opus'],
    [/^vorbis$/, 'vorbis'], [/^flac$/i, 'flac'], [/^(ac-3|mp4a\.a5)$/, 'ac3'],
    [/^(ec-3|mp4a\.a6)$/, 'ec3'], [/^1$/, 'pcm'],
  ].find(([pattern]) => pattern.test(name));
  return found?.[1];
}

export function startMedia(module, types, gpuQueue) {
  engine = module;
  playable = types ?? {};
  queue = gpuQueue;
}

function state(id, player, values) {
  const length = engine.lengthBytesUTF8(values.message) + 1;
  const message = engine._malloc(length);
  engine.stringToUTF8(values.message, message, length);
  after(engine._manganese_media_state(
            id, values.readyState, values.networkState, values.duration,
            values.width, values.height, values.hasAudio, values.ended,
            values.seeking, values.error, message),
        () => engine._free(message));
}

// Web Audio's devices. Each renders as time passes, a little ahead, whether or
// not the page may make sound yet, so that the context's clock always runs.
const AHEAD = 0.1;     // Seconds kept in hand against the engine being busy.
const BEHIND = 0.5;    // Beyond this, time is skipped rather than caught up.
const TICK_MS = 15;
const outputs = new Map();

async function render(output) {
  if (output.rendering) return;
  const { id, rate, channels, frames, port } = output;
  const due = (now() - output.start) / 1000 + AHEAD;
  if (due - output.rendered / rate > BEHIND) {
    output.start += (due - output.rendered / rate - AHEAD) * 1000;
    return;
  }
  const buffers = Math.floor((due * rate - output.rendered) / frames);
  if (buffers <= 0) return;
  const count = buffers * channels * frames;
  const pointer = engine._malloc(count * 4);
  output.rendering = true;
  await engine._manganese_audio_render(id, pointer, buffers);
  output.rendering = false;
  const from = (pointer >>> 0) / 4;
  const heap = new Float32Array(engine.HEAPU8.buffer);
  const all = heap.slice(from, from + count);
  engine._free(pointer);
  output.rendered += buffers * frames;
  // After a while of nothing but silence there is nothing to hand over.
  output.silent = all.some((sample) => sample) ? 0 : output.silent + buffers;
  if (output.silent * frames > rate) return;
  for (let b = 0; b < buffers; ++b) {
    const samples = all.slice(b * channels * frames,
                              (b + 1) * channels * frames);
    port.postMessage({ samples, channels, frames }, [samples.buffer]);
  }
}

// The newest frame of a player, as long as this task lasts.
export const mediaFrame = (id) => players.get(id)?.frame;

// Merged into the engine's `host`.
export const mediaHost = {
  audioStart(id, rate, channels, frames) {
    const { port1, port2 } = new MessageChannel();
    const output = { id, rate, channels, frames, port: port1, start: now(),
                     rendered: 0, silent: 0 };
    // Not from within the engine's call.
    output.timer = setInterval(() => render(output), TICK_MS);
    outputs.set(id, output);
    post('startAudio', { id, sampleRate: rate, channels, port: port2 },
         [port2]);
  },
  audioStop(id) {
    const output = outputs.get(id);
    if (!output) return;
    clearInterval(output.timer);
    output.port.postMessage('close');
    output.port.close();
    outputs.delete(id);
    post('stopAudio', { id });
  },
  mediaCreate(id, video) {
    players.set(id, {
      seq: 0, held: 0, sought: 0, moved: 0, time: 0, told: 0, stamp: 0, rate: 1,
      advancing: false, buffered: [], seekable: [], frame: null,
      pending: false,
    });
    post('create', { id, video });
  },
  mediaCommand(id, name, value) {
    const player = players.get(id);
    if (!player) return;
    const seq = ++player.seq;
    // Until the element has done it, its reports do not say where playback is.
    if (name === 'play' || name === 'pause' || name === 'seek' ||
        name === 'rate') {
      rebase(player, name === 'seek' ? value : timeOf(player));
      player.held = seq;
      if (name === 'seek') player.sought = seq;
      // Only these take playback away from the end.
      if (name === 'seek' || name === 'play') player.moved = seq;
      if (name === 'rate') player.rate = value;
      else if (name !== 'play') player.advancing = false;
    }
    if (name === 'destroy') {
      player.frame?.close();
      players.delete(id);
    }
    post('command', { id, name, value, seq });
  },
  mediaTime(id) {
    const player = players.get(id);
    return player ? timeOf(player) : 0;
  },
  mediaRanges(id, which) {
    const player = players.get(id);
    return (which ? player?.seekable : player?.buffered) ?? [];
  },
  mediaData(id, request, status, total, mime, bytes) {
    post('data', { id, request, status, total, mime, bytes }, [bytes.buffer]);
  },
  mediaUpload(id, texture) {
    const frame = players.get(id)?.frame;
    if (!frame) return false;
    const failed = (error) => {
      console.warn(`A video frame was not drawn: ${error.message}`);
      if (!bitmaps) post('bitmaps');
      bitmaps = true;
      return false;
    };
    try {
      // A promise where the page does it (gpu-remote.js).
      queue.copyExternalImageToTexture(
          { source: frame }, { texture },
          [texture.width, texture.height])?.catch(failed);
      return true;
    } catch (error) {
      return failed(error);
    }
  },
  mediaPixels(id, width, height) {
    const frame = players.get(id)?.frame;
    if (!frame) return null;
    scratch ??= new OffscreenCanvas(width, height)
        .getContext('2d', { willReadFrequently: true });
    scratch.canvas.width = width;
    scratch.canvas.height = height;
    scratch.drawImage(frame, 0, 0, width, height);
    return scratch.getImageData(0, 0, width, height).data;
  },
  mediaTaken(id) {
    const player = players.get(id);
    if (!player?.pending) return;
    player.pending = false;
    post('taken', { id });
  },
  mediaSource(id, buffer, seq, action, a, b, text) {
    post('source', { id, buffer, seq, action, a, b, text });
  },
  mediaSourceAppend(id, buffer, seq, bytes) {
    post('source', { id, buffer, seq, action: 'append', bytes },
         [bytes.buffer]);
  },
  // MediaSource.isTypeSupported(). Asked for exactly where the Worker can ask,
  // and else from what the page found out.
  isTypeSupported(type) {
    if (!playable.source) return 0;  // The page has no MediaSource.
    const Source = self.ManagedMediaSource ?? self.MediaSource;
    if (Source) return Source.isTypeSupported(type) ? 1 : 0;
    const [container, ...parameters] = type.split(';').map((p) => p.trim());
    const codecs = parameters.find((p) => /^codecs=/i.test(p))
        ?.slice(7).replace(/"/g, '') ?? '';
    const known = (codec) => playable.source[codec
        ? `${container.toLowerCase()}; codecs="${codec}"`
        : container.toLowerCase()];
    if (!codecs) return known('') ? 1 : 0;
    return codecs.split(',').every((codec) => {
      const name = family(codec);
      return known(codec.trim()) ?? Object.keys(playable.source).some((key) => {
        const [base, listed] = key.split('; codecs=');
        return base === container.toLowerCase() && listed && name &&
               family(listed) === name && playable.source[key];
      });
    }) ? 1 : 0;
  },
  canPlayType(type, codecs) {
    const answers = playable[type];
    if (!answers) return 0;
    if (!codecs.trim()) return ANSWERS[answers['']];
    let result = 1;
    for (const codec of codecs.split(',')) {
      const answer = ANSWERS[answers[family(codec)] ?? ''];
      if (!answer) return 0;
      result = Math.max(result, answer);
    }
    return result;
  },
};

// Merged into the Worker's `commands`.
export const mediaCommands = {
  mediaState(values) {
    const player = players.get(values.id);
    if (!player) return;
    const current = values.seq >= player.held;
    if (current) {
      player.rate = values.rate;
      player.stamp = values.stamp;
      player.time = values.time;
      player.advancing = values.advancing;
      if (!values.advancing) player.told = values.time;
    }
    player.buffered = values.buffered;
    player.seekable = values.seekable;
    state(values.id, player, {
      ...values,
      ended: values.seq >= player.moved && values.ended,
      seeking: values.seq < player.sought || values.seeking,
    });
  },
  mediaFrame({ id, frame, mediaTime, presented }) {
    const player = players.get(id);
    if (!player) {
      frame.close();
      return;
    }
    player.frame?.close();
    player.frame = frame;
    player.pending = true;
    engine._manganese_media_frame(
        id, frame.displayWidth ?? frame.width,
        frame.displayHeight ?? frame.height, mediaTime, presented);
  },
  mediaPaused({ id }) {
    const player = players.get(id);
    if (!player) return;
    rebase(player, timeOf(player));
    player.advancing = false;
    engine._manganese_media_paused(id);
  },
  mediaSourceOpen({ id }) {
    engine._manganese_source_open(id);
  },
  mediaSourceState({ id, buffers, duration, durationSeq, done }) {
    for (const [buffer, values] of buffers) {
      const pointer = engine._malloc(values.length * 8 || 8);
      new Float64Array(engine.HEAPU8.buffer, pointer >>> 0, values.length)
          .set(values);
      after(engine._manganese_source_ranges(id, buffer, pointer, values.length),
            () => engine._free(pointer));
    }
    if (done) {
      engine._manganese_source_done(id, done.buffer, done.seq, done.ok,
                                    done.offset, done.full);
    }
    // After `done`, so that durationchange follows the append's updateend.
    engine._manganese_source_duration(id, duration, durationSeq);
  },
  mediaRead({ id, request, offset, length }) {
    engine._manganese_media_read(id, request, offset, length);
  },
};
