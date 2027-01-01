// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Stands in for dist/manganese.mjs: same exports and host interface as far as
// shell/engine-worker.js uses them. It fetches a document and its
// subresources, then draws what came back as lines of text.

const FRAME = 64 << 20;  // Transient allocations below, frame pixels above.

export default async function createEngine({ host, preinitializedWebGPUDevice }) {
  const device = preinitializedWebGPUDevice;
  const heap = new Uint8Array(2 * FRAME);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let top = 16;
  let live = 0;
  const pending = new Map();
  let nextId = 0;
  let size = { width: 0, height: 0 };
  let layer;  // OffscreenCanvas the text is drawn into.
  let dirty = false;
  let documentId = 0;
  let page = { url: '', status: '', title: '', lines: [] };

  const read = (pointer) =>
      decoder.decode(heap.slice(pointer, heap.indexOf(0, pointer)));

  // `done` gets {status, url, headers, body}; status 0 is a failure.
  function request(url, method, headers, body, done) {
    const id = ++nextId;
    pending.set(id, done);
    host.fetch(id, url, method, headers, body);
    return id;
  }

  function cancel(id) {
    if (pending.delete(id)) host.cancel(id);
  }

  function load(url) {
    for (const id of [...pending.keys()]) cancel(id);
    page = { url, status: 'loading', title: '', lines: [] };
    dirty = true;
    documentId = request(url, 'GET', 'Accept: text/html,*/*;q=0.8\n',
                         new Uint8Array(), commit);
  }

  function commit(reply) {
    const html = decoder.decode(reply.body);
    page.url = reply.url;
    page.status = `${reply.status}, ${reply.body.length} bytes`;
    page.title = reply.status
        ? (/<title[^>]*>([^<]*)/i.exec(html)?.[1] ?? '').trim()
        : 'Cannot load page';
    host.committed(reply.url);
    host.title(page.title);
    host.console(1, `fake engine: ${reply.status} ${reply.url}`);
    const links = [...html.matchAll(
        /<(?:script|img)\b[^>]*?\ssrc=["']([^"']+)|<link\b[^>]*?rel=["']stylesheet["'][^>]*?href=["']([^"']+)/gi)];
    for (const match of links.slice(0, 24)) {
      const url = new URL(match[1] ?? match[2], reply.url);
      if (!/^https?:$/.test(url.protocol)) continue;
      request(url.href, 'GET', 'Accept: */*\n', new Uint8Array(), (sub) => {
        page.lines.push(`${sub.status} ${sub.body.length} ${sub.url}`);
        dirty = true;
      });
    }
    dirty = true;
  }

  function draw() {
    const { width, height } = size;
    if (layer?.width !== width || layer?.height !== height) {
      layer = new OffscreenCanvas(width, height);
    }
    const c = layer.getContext('2d', { willReadFrequently: !device });
    c.fillStyle = '#fff';
    c.fillRect(0, 0, width, height);
    c.fillStyle = device ? '#264' : '#246';
    c.fillRect(0, 0, width, 40);
    c.font = '16px sans-serif';
    c.fillStyle = '#fff';
    c.fillText(`fake engine (${device ? 'WebGPU' : '2D'})`, 12, 26);
    c.fillStyle = '#000';
    [page.url, `status ${page.status}`, `title: ${page.title}`, ...page.lines]
        .forEach((line, i) => c.fillText(line, 12, 70 + 24 * i));
    return c;
  }

  return {
    HEAPU8: heap,
    lengthBytesUTF8: (value) => encoder.encode(value).length,
    stringToUTF8(value, pointer, length) {
      const bytes = encoder.encode(value).subarray(0, length - 1);
      heap.set(bytes, pointer);
      heap[pointer + bytes.length] = 0;
    },
    UTF8ToString: read,
    _malloc(length) {
      const pointer = top;
      top += (length + 15) & ~15;
      if (top > FRAME) throw new Error('fake engine: out of memory');
      ++live;
      return pointer;
    },
    _free() {
      if (--live === 0) top = 16;
    },
    _manganese_add_font() { return 1; },
    _manganese_start(width, height) {
      size = { width, height };
      dirty = true;
    },
    _manganese_resize(width, height) {
      size = { width, height };
      dirty = true;
    },
    _manganese_navigate(pointer) { load(new URL(read(pointer)).href); },
    // A response comes in three parts: head, body pieces, end.
    _manganese_response(id, status, url, headers) {
      if (!pending.has(id)) return;
      const reply = { status, url: read(url), headers: read(headers),
                      pieces: [] };
      pending.get(id).reply = reply;
      if (!status) this._manganese_response_end(id, 0);
    },
    _manganese_response_data(id, data, length) {
      const done = pending.get(id);
      if (!done) return;
      done.reply.pieces.push(heap.slice(data, data + length));
      host.fetchConsumed(id, length);
    },
    _manganese_response_end(id, ok) {
      const done = pending.get(id);
      if (!done) return;
      pending.delete(id);
      const { pieces, ...reply } = done.reply;
      reply.body = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const piece of pieces) {
        reply.body.set(piece, at);
        at += piece.length;
      }
      if (!ok) reply.status = 0;
      setTimeout(done, 0, reply);
    },
    _manganese_keyboard: () => 0,
    _manganese_autofill_kind: () => 0,
    _manganese_hop_request: () => 0,
    _manganese_hop_response: () => {},
    _manganese_cookies_load: () => {},
    _manganese_collect_dropped_frames: () => {},
    _manganese_traverse: () => {},
    _manganese_activate_tab: () => {},
    _manganese_place_tab: () => {},
    _manganese_tick() {},
    _manganese_frame() {
      if (!dirty) return 0;
      dirty = false;
      const c = draw();
      const { width, height } = size;
      if (device) {
        device.queue.copyExternalImageToTexture(
            { source: layer }, { texture: host.canvasTexture(size.width, size.height) },
            [width, height]);
        return 1;
      }
      heap.set(c.getImageData(0, 0, width, height).data, FRAME);
      return FRAME;
    },
    _manganese_collect_garbage() {},
    // Tests drive the host interface with this.
    _manganese_execute(pointer) {
      new Function('request', 'cancel', 'host', read(pointer))(
          request, cancel, host);
    },
    _manganese_mouse() {},
    _manganese_wheel() {},
    _manganese_key() {},
  };
}
