// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// HTTP/2: many requests at once over one connection to a site. Over HTTP/1.1 each
// has to wait for one of six connections to be free, and through a relay every
// wait is a long one. nghttp2 does the protocol, in tls/http2.cc.

const utf8 = new TextEncoder();
const UNUSED_MS = 60000;
const REFUSED = 7;  // The server has not looked at it.

// Was not answered, and can be asked again elsewhere.
export class NotAsked extends Error {}

const sessions = new Map();  // By nghttp2's address.

export class Http2 {
  #tls;
  #pipe;  // A Secure, of http.js.
  #session;
  #streams = new Map();
  #timer;
  #flushing = false;
  // Takes no more requests.
  leaving = false;

  constructor(tls, pipe) {
    tls.http2 ??= {
      head: (session, id, lines) => sessions.get(session)?.#head(id, lines),
      data: (session, id, bytes) => sessions.get(session)?.#streams.get(id)?.data(bytes),
      close: (session, id, error) => sessions.get(session)?.#closed(id, error),
      leaving: (session, last) => sessions.get(session)?.#leave(last),
    };
    this.#tls = tls;
    this.#pipe = pipe;
    this.#session = tls._http2_open();
    sessions.set(this.#session, this);
    this.#flush();
    this.#run();
    this.#rest();
  }

  get usable() { return !!this.#session && !this.leaving && !this.#pipe.closed; }

  async #run() {
    let problem = new Error('the connection was cut off');
    try {
      for (let bytes; (bytes = await this.#pipe.read());) {
        const pointer = this.#tls._malloc(bytes.length);
        this.#tls.HEAPU8.set(bytes, pointer);
        const taken = this.#tls._http2_receive(this.#session, pointer, bytes.length);
        this.#tls._free(pointer);
        if (taken < 0) throw new Error(`HTTP/2: ${taken}`);
        this.#flush();
      }
    } catch (error) {
      problem = error;
    }
    this.close(problem);
  }

  #flush() {
    if (!this.#session) return;
    const out = this.#tls._malloc(4);
    const parts = [];
    for (let count; (count = this.#tls._http2_send(this.#session, out)) > 0;) {
      const at = new DataView(this.#tls.HEAPU8.buffer).getUint32(out, true);
      parts.push(this.#tls.HEAPU8.slice(at, at + count));
    }
    this.#tls._free(out);
    if (!parts.length || this.#pipe.closed) return;
    const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
    parts.reduce((at, part) => (all.set(part, at), at + part.length), 0);
    this.#pipe.send(all);
  }
  // Once for all that is asked in the same moment.
  #flushSoon() {
    if (this.#flushing) return;
    this.#flushing = true;
    queueMicrotask(() => {
      this.#flushing = false;
      this.#flush();
    });
  }

  #rest() {
    clearTimeout(this.#timer);
    if (!this.#streams.size) {
      this.#timer = setTimeout(() => this.close(), UNUSED_MS);
    }
  }

  #head(id, text) {
    const lines = text.split('\n');
    const headers = [];
    let status = 0;
    for (let i = 0; i + 1 < lines.length; i += 2) {
      if (lines[i] === ':status') status = Number(lines[i + 1]);
      else if (lines[i][0] !== ':') headers.push([lines[i], lines[i + 1]]);
    }
    // Without a status these are trailers; below 200 an answer is yet to come.
    if (status >= 200) this.#streams.get(id)?.head({ status, headers });
  }

  #closed(id, error) {
    const stream = this.#streams.get(id);
    this.#streams.delete(id);
    stream?.close(!error ? null
        : error === REFUSED ? new NotAsked('refused')
        : new Error(`the site ended the request (HTTP/2 error ${error})`));
    this.#rest();
  }

  #leave(last) {
    this.leaving = true;
    for (const [id, stream] of this.#streams) {
      if (id > last) {
        this.#streams.delete(id);
        stream.close(new NotAsked('the site is closing the connection'));
      }
    }
  }

  close(problem = new Error('closed')) {
    if (!this.#session) return;
    clearTimeout(this.#timer);
    const session = this.#session;
    const streams = [...this.#streams.values()];
    this.#session = 0;
    this.#streams.clear();
    sessions.delete(session);
    // Not within a call of it.
    queueMicrotask(() => this.#tls._http2_close(session));
    this.#pipe.close();
    for (const stream of streams) stream.close(problem);
  }

  // As Connection's exchange() in http.js, with `headers` as they are to be sent.
  // Resolves once the answer has been passed on.
  async exchange(target, method, headers, body, signal, take, pass) {
    if (!this.usable) throw new NotAsked('closed');
    const lines = utf8.encode([[':method', method], [':scheme', 'https'],
        [':authority', target.host], [':path', target.pathname + target.search],
        ...headers].map(([name, value]) => `${name.toLowerCase()}\0${value}\0`).join(''));
    const text = this.#tls._malloc(lines.length || 1);
    this.#tls.HEAPU8.set(lines, text);
    const data = body.length ? this.#tls._malloc(body.length) : 0;
    if (data) this.#tls.HEAPU8.set(body, data);
    const id = this.#tls._http2_request(this.#session, text, lines.length, data,
                                        body.length);
    this.#tls._free(text);
    if (data) this.#tls._free(data);
    if (id < 0) {
      this.leaving = true;  // It has run out of numbers, say.
      throw new NotAsked(`HTTP/2: ${id}`);
    }

    const pieces = [];
    let wake;
    let reply = null;
    let ended = false;
    let problem = null;
    const woken = () => { wake?.(); wake = null; };
    this.#streams.set(id, {
      head: (got) => { reply ??= got; woken(); },
      data: (bytes) => { pieces.push(bytes); woken(); },
      close: (error) => { ended = true; problem = error; woken(); },
    });
    this.#rest();
    const cancel = () => {
      if (ended) return;
      ended = true;
      problem = signal.reason ?? new Error('aborted');
      this.#streams.delete(id);
      if (this.#session) this.#tls._http2_cancel(this.#session, id);
      this.#flushSoon();
      this.#rest();
      woken();
    };
    signal.addEventListener('abort', cancel);
    this.#flushSoon();
    try {
      while (!reply && !ended) await new Promise((resolve) => { wake = resolve; });
      if (!reply) throw problem ?? new Error('the site did not answer');
      const consumed = (bytes) => {
        if (!this.#session || ended) return;
        this.#tls._http2_consumed(this.#session, id, bytes.length);
        this.#flushSoon();
      };
      async function* parts() {
        for (;;) {
          while (pieces.length) {
            const bytes = pieces.shift();
            yield bytes;
            consumed(bytes);  // Once it has been dealt with.
          }
          if (ended) break;
          await new Promise((resolve) => { wake = resolve; });
        }
        if (problem) throw problem;
      }
      await pass(reply, parts(), take);
    } finally {
      signal.removeEventListener('abort', cancel);
      if (!ended) cancel();  // Given up in the middle.
    }
  }
}
