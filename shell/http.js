// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// HTTP/1.1, or HTTP/2 (http2.js) where the site has it, with TLS where the address
// says so, over a Wisp relay. The relay sees which hosts are asked, but not what is said over HTTPS.

import { LARGEST, mayKeep, newNumber } from './http-cache.js';
import { Http2, NotAsked } from './http2.js';
import { Wisp } from './wisp.js';

const MAX_PER_ORIGIN = 6;
const MAX_REDIRECTS = 10;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const PIECE = 256 * 1024;  // Of a kept body.
// Not a header, but what the engine says besides: how to keep the answer.
const KEEP = 'x-manganese-keep';

const find = (headers, name) =>
    headers.find(([n]) => n.toLowerCase() === name)?.[1];
const IDLE_MS = 30000;   // How long to keep an unused connection.
// How long to wait for bytes that should come, as Chromium does. A stream of
// server-sent events is waited for as long as it lasts.
const REPLY_MS = 300000;
const CHUNK = 65536;
const NOT_OURS_TO_SEND = new Set(['connection', 'keep-alive', 'host',
  'transfer-encoding', 'upgrade', 'te', 'trailer', 'content-length',
  'accept-encoding', 'proxy-authorization']);

const latin1 = new TextDecoder('latin1');
const utf8 = new TextEncoder();

function join(chunks) {
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

function within(ms, promise) {
  if (ms === Infinity) return promise;
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('the site did not answer')), ms);
  })]).finally(() => clearTimeout(timer));
}

// `pieces`, unpacked as they come, by the module that has TLS: the browsers'
// DecompressionStream has no Brotli, or only the newest do.
async function* unpackBrotli(pieces, module) {
  const state = module._brotli_open();
  const buffer = module._malloc(CHUNK + 12);
  const at = buffer + CHUNK, left = at + 4, size = at + 8;  // By reference.
  const memory = () => new DataView(module.HEAPU8.buffer);  // It may have grown.
  try {
    let result = 0, any = false;
    for await (const piece of pieces) {
      for (let from = 0; from < piece.length && result !== 1; from += CHUNK) {
        const part = piece.subarray(from, from + CHUNK);
        any = true;
        module.HEAPU8.set(part, buffer);
        memory().setUint32(at, buffer, true);
        memory().setUint32(left, part.length, true);
        do {
          result = module._brotli_give(state, at, left);
          if (result < 0) throw new TypeError('The packed data is broken');
          for (;;) {
            const data = module._brotli_take(state, size);
            const length = memory().getUint32(size, true);
            if (!length) break;
            yield module.HEAPU8.slice(data, data + length);
          }
        } while (result === 2);
      }
    }
    if (any && result !== 1) throw new TypeError('The packed data ends too early');
  } finally {
    module._free(buffer);
    module._brotli_close(state);
  }
}

// `pieces`, undoing their Content-Encoding as they come.
async function* inflate(pieces, encoding, module) {
  if (encoding === 'br') {
    yield* unpackBrotli(pieces, module);
    return;
  }
  let held = await pieces.next();
  if (held.done) return;  // No bytes at all are not a broken stream.
  const source = new ReadableStream({
    async pull(controller) {
      const { value, done } = held ?? await pieces.next();
      held = null;
      if (done) controller.close();
      else controller.enqueue(value);
    },
  });
  const reader =
      source.pipeThrough(new DecompressionStream(encoding)).getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

// A Wisp stream with TLS over it; the same few methods.
class Secure {
  #tls;
  #stream;
  #connection;
  #buffer;

  static async open(tls, stream, host, http2 = false) {
    const secure = new Secure();
    secure.#tls = tls;
    secure.#stream = stream;
    const name = tls.stringToNewUTF8(host.replace(/^\[|\]$/g, ''));
    secure.#connection = tls._tls_open(name, /^\[|^[\d.]+$/.test(host) ? 1 : 0,
                                      http2 ? 1 : 0);
    tls._free(name);
    if (!secure.#connection) throw new Error(`${host} is not a valid name`);
    secure.#buffer = tls._malloc(CHUNK);
    try {
      for (;;) {
        const result = tls._tls_handshake(secure.#connection);
        secure.#flush();
        if (result > 0) return secure;
        if (result < 0) secure.#fail(result);
        if (!await secure.#receive()) {
          throw new Error('the connection closed during the TLS handshake');
        }
      }
    } catch (error) {
      secure.close();
      throw error;
    }
  }

  get closed() { return !this.#connection || this.#stream.closed; }
  get isHttp2() { return !!this.#tls._tls_is_http2(this.#connection); }
  get queued() { return this.#stream.queued; }
  get unread() { return this.#stream.unread; }
  drained(low) { return this.#stream.drained(low); }

  #fail(result) {
    throw new Error(result === -1 ? 'the connection was closed'
        : this.#tls.UTF8ToString(this.#tls._tls_error(this.#connection)));
  }

  #flush() {
    for (;;) {
      const count = this.#tls._tls_send(this.#connection, this.#buffer, CHUNK);
      if (!count) return;
      this.#stream.send(
          this.#tls.HEAPU8.slice(this.#buffer, this.#buffer + count));
    }
  }

  async #receive() {
    const bytes = await this.#stream.read();
    if (!this.#connection) throw new Error('closed');  // While waiting.
    if (!bytes) return false;
    for (let at = 0; at < bytes.length; at += CHUNK) {
      const part = bytes.subarray(at, at + CHUNK);
      this.#tls.HEAPU8.set(part, this.#buffer);
      this.#tls._tls_receive(this.#connection, this.#buffer, part.length);
    }
    return true;
  }

  send(bytes) {
    if (!this.#connection) throw new Error('closed');
    for (let at = 0; at < bytes.length; at += CHUNK) {
      const part = bytes.subarray(at, at + CHUNK);
      this.#tls.HEAPU8.set(part, this.#buffer);
      const result =
          this.#tls._tls_write(this.#connection, this.#buffer, part.length);
      if (result <= 0) this.#fail(result);
      this.#flush();
    }
  }

  async read() {
    for (;;) {
      if (!this.#connection) throw new Error('closed');
      const result = this.#tls._tls_read(this.#connection, this.#buffer, CHUNK);
      if (result > 0) {
        return this.#tls.HEAPU8.slice(this.#buffer, this.#buffer + result);
      }
      if (result === -1) return null;
      if (result < 0) this.#fail(result);
      this.#flush();
      // An end without TLS's own goodbye may be someone cutting it short.
      if (!await this.#receive()) throw new Error('the connection was cut off');
    }
  }

  close() {
    this.#stream.close();
    if (!this.#connection) return;
    this.#tls._tls_close(this.#connection);
    this.#tls._free(this.#buffer);
    this.#connection = 0;
  }
}

// One connection, which carries one request at a time.
class Connection {
  #pipe;
  #module;
  #rest = new Uint8Array();  // Read but not used yet.
  used = false;
  #patience = REPLY_MS;

  // `module` is what unpacks.
  constructor(pipe, module) {
    this.#pipe = pipe;
    this.#module = module;
  }

  get closed() { return this.#pipe.closed; }
  close() { this.#pipe.close(); }

  async #more() {
    const bytes = await within(this.#patience, this.#pipe.read());
    if (!bytes) return false;
    this.#rest = this.#rest.length ? join([this.#rest, bytes]) : bytes;
    return true;
  }

  async #line() {
    for (let from = 0;;) {
      const end = this.#rest.indexOf(10, from);
      if (end >= 0) {
        const line = latin1.decode(this.#rest.subarray(0, end));
        this.#rest = this.#rest.subarray(end + 1);
        return line.replace(/\r$/, '');
      }
      from = this.#rest.length;
      if (from > 256 * 1024) throw new Error('a header line is too long');
      if (!await this.#more()) throw new Error('the connection was cut off');
    }
  }

  // Up to `limit` of the bytes to hand, reading if there are none; null at the
  // end of the connection.
  async #some(limit) {
    if (!this.#rest.length && !await this.#more()) return null;
    const part = this.#rest.subarray(0, limit);
    this.#rest = this.#rest.subarray(part.length);
    return part;
  }

  // A body of each kind, in the pieces it arrives in.
  async *#counted(length) {
    while (length > 0) {
      const part = await this.#some(length);
      if (!part) throw new Error('the connection was cut off');
      length -= part.length;
      yield part;
    }
  }

  async *#chunked() {
    for (;;) {
      const size = /^[0-9a-f]+/i.exec(await this.#line());
      if (!size) throw new Error('the reply is malformed');
      const length = parseInt(size[0], 16);
      if (!length) break;
      yield* this.#counted(length);
      await this.#line();
    }
    while (await this.#line());  // Trailers.
  }

  async *#untilClosed() {
    for (let part; (part = await this.#some(Infinity));) yield part;
  }

  // Sends a request and reads the reply. `take` is given the reply's status,
  // headers and body length (-1 if unknown), and answers with a function to
  // have each piece of the body, or null to drop it. Returns whether the
  // connection can be used again.
  async exchange(target, method, headers, body, take) {
    this.#patience = REPLY_MS;
    const lines = [`${method} ${target.pathname}${target.search} HTTP/1.1`,
                   `Host: ${target.host}`, 'Connection: keep-alive',
                   ...toSend(target, method, headers, body).map(
                       ([name, value]) => `${name}: ${value}`)];
    this.#pipe.send(join([utf8.encode(`${lines.join('\r\n')}\r\n\r\n`), body]));

    let status;
    let received;
    let version;
    do {  // Past any "100 Continue" and the like.
      const first = /^HTTP\/(1\.[01]) (\d{3})/.exec(await this.#line());
      if (!first) throw new Error('the reply is not HTTP');
      version = first[1];
      status = Number(first[2]);
      received = [];
      for (let line; (line = await this.#line());) {
        const colon = line.indexOf(':');
        if (colon > 0) {
          received.push([line.slice(0, colon).trim(),
                         line.slice(colon + 1).trim()]);
        }
      }
    } while (status < 200);

    const header = (name) => received
        .filter(([n]) => n.toLowerCase() === name).map(([, v]) => v)
        .join(', ').toLowerCase();
    const length = header('content-length').split(',')[0].trim();
    let keep = version === '1.1' ? !/\bclose\b/.test(header('connection'))
                                 : /\bkeep-alive\b/.test(header('connection'));
    let pieces = null;
    let size = 0;
    if (method === 'HEAD' || status === 204 || status === 304) {
      // No body, whatever the headers say.
    } else if (/\bchunked\b/.test(header('transfer-encoding'))) {
      pieces = this.#chunked();
      size = -1;
    } else if (/^\d+$/.test(length)) {
      size = Number(length);
      pieces = this.#counted(size);
    } else {
      pieces = this.#untilClosed();
      size = -1;
      keep = false;
    }
    if (isEndless(header('content-type'))) this.#patience = Infinity;
    await passOn({ status, headers: received, size }, pieces, take,
                 this.#module);
    return keep;
  }
}

// Which packings are undone, as sites name them.
const PACKED = new Set(['gzip', 'deflate', 'br']);

const isEndless = (type) => /^\s*text\/event-stream\b/.test(type);

// The headers of a request besides those that a connection has for itself.
function toSend(target, method, headers, body) {
  // A range is of the bytes as they are, not as packed.
  const ranged = headers.some(([name]) => name.toLowerCase() === 'range');
  // Brotli only with TLS, as in other browsers: some who stand between spoil it.
  const sent = [['Accept-Encoding', ranged ? 'identity' : 'gzip, deflate' +
      (target.protocol === 'https:' ? ', br' : '')]];
  for (const [name, value] of headers) {
    if (!NOT_OURS_TO_SEND.has(name.toLowerCase())) {
      sent.push([name, value.replace(/[\r\n\0]/g, ' ')]);
    }
  }
  if (body.length || ['POST', 'PUT', 'PATCH'].includes(method)) {
    sent.push(['Content-Length', String(body.length)]);
  }
  return sent;
}

// Gives `take` an answer, as it says above, and what that returns the pieces of
// its body, unpacked. `size` is the body's as it comes, or -1. `module` has TLS and
// Brotli.
async function passOn({ status, headers, size }, pieces, take, module) {
  const header = (name) => headers
      .filter(([n]) => n.toLowerCase() === name).map(([, v]) => v)
      .join(', ').toLowerCase();
  const encoding = header('content-encoding').replace('x-gzip', 'gzip');
  const encoded = PACKED.has(encoding);
  const sink = take({ status, headers, length: encoded && pieces ? -1 : size,
                      endless: isEndless(header('content-type')) });
  if (!pieces) return;
  if (sink && encoded) pieces = inflate(pieces, encoding, module);
  for await (const part of pieces) await sink?.(part);
}

export class HttpClient {
  #wisp;
  #tls;
  #cache;
  #origins = new Map();  // To { idle, count, waiting }.

  // `relay` is as Wisp takes it; `tls` is the module that tools/build_tls.sh makes.
  // `cache` is an HttpCache, or null.
  constructor(relay, tls, cache = null) {
    this.#wisp = new Wisp(relay);
    this.#tls = tls;
    this.#cache = cache;
  }

  // A connection of the caller's own to a URL's host, with TLS where its
  // scheme says so: { send, read, close, closed, queued, unread, drained }.
  async open(target, http2 = false) {
    const secure = ['https:', 'wss:'].includes(target.protocol);
    const stream = await this.#wisp.open(
        target.hostname.replace(/^\[|\]$/g, ''),
        Number(target.port) || (secure ? 443 : 80));
    try {
      return !secure ? stream : await within(REPLY_MS,
          Secure.open(this.#tls, stream, target.hostname, http2));
    } catch (error) {
      stream.close();
      throw error;
    }
  }

  // Over HTTP/2, if the site has it. False if it does not, and then the connection
  // that was made to find out waits in the pool.
  async #overHttp2(pool, target, method, headers, body, signal, take) {
    for (let i = 0; i < 3; ++i) {
      if (!pool.http2?.usable) {
        // All who ask meanwhile wait for the same connection.
        pool.opening ??= this.open(target, true).then((pipe) => {
          if (pipe.isHttp2) {
            pool.http2 = new Http2(this.#tls, pipe);
          } else {
            pool.hasHttp2 = false;
            pool.idle.push(new Connection(pipe, this.#tls));
          }
        }).finally(() => { pool.opening = null; });
        await pool.opening;
        signal.throwIfAborted();
      }
      if (!pool.hasHttp2) return false;
      let heard = false;
      try {
        await pool.http2.exchange(target, method, toSend(target, method, headers, body),
            body, signal, (reply) => {
              heard = true;
              return take(reply);
            }, ({ status, headers }, pieces, take) => {
              const length = find(headers, 'content-length');
              const none = method === 'HEAD' || status === 204 || status === 304;
              return passOn({ status, headers, size: none ? 0
                  : /^\d+$/.test(length ?? '') ? Number(length) : -1 },
                            none ? null : pieces, take, this.#tls);
            });
        return true;
      } catch (error) {
        // It may have been closed just as this was asked.
        const again = error instanceof NotAsked ||
            (!pool.http2.usable && ['GET', 'HEAD'].includes(method));
        if (heard || signal.aborted || !again) throw error;
      }
    }
    throw new Error('the site keeps closing the connection');
  }

  async #connect(target) {
    return new Connection(await this.open(target), this.#tls);
  }

  async #once(target, method, headers, body, signal, take) {
    let pool = this.#origins.get(target.origin);
    if (!pool) {
      pool = { idle: [], count: 0, waiting: [], http2: null, opening: null,
               hasHttp2: target.protocol === 'https:' };
      this.#origins.set(target.origin, pool);
    }
    if (pool.hasHttp2 && await this.#overHttp2(pool, target, method, headers, body,
                                               signal, take)) {
      return;
    }
    if (pool.count >= MAX_PER_ORIGIN) {
      await new Promise((resolve) => pool.waiting.push(resolve));
    }
    ++pool.count;
    let held = true;
    const release = () => {
      if (!held) return;
      held = false;
      --pool.count;
      pool.waiting.shift()?.();
    };
    let connection;
    const cancel = () => connection?.close();
    signal.addEventListener('abort', cancel);
    try {
      for (;;) {
        signal.throwIfAborted();
        while ((connection = pool.idle.pop())?.closed);
        connection ??= await this.#connect(target);
        signal.throwIfAborted();
        const { used } = connection;
        let heard = false;
        try {
          const keep = await connection.exchange(
              target, method, headers, body, (reply) => {
                heard = true;
                // One that never ends would hold its place for good.
                if (reply.endless) release();
                return take(reply);
              });
          connection.used = true;
          if (keep && !connection.closed) {
            pool.idle.push(connection);
            const kept = connection;
            clearTimeout(kept.timer);
            kept.timer = setTimeout(() => {
              const at = pool.idle.indexOf(kept);
              if (at < 0) return;
              pool.idle.splice(at, 1);
              kept.close();
            }, IDLE_MS);
          } else {
            connection.close();
          }
          return;
        } catch (error) {
          connection.close();
          // The site may have closed a kept connection just as it was reused.
          if (!used || heard || signal.aborted ||
              !['GET', 'HEAD'].includes(method)) {
            throw error;
          }
        }
      }
    } catch (error) {
      connection?.close();
      throw error;
    } finally {
      signal.removeEventListener('abort', cancel);
      release();
    }
  }

  // Follows redirects. `headers` and the reply's are [name, value] pairs.
  // `hop` knows what the request's history decides: `send` gives the Cookie,
  // Referer and Origin headers of each request in turn, and `receive` takes
  // each reply's headers. Set-Cookie goes no further than that.
  // `sink.head({ status, url, headers, length })` is told of the last reply,
  // and `sink.data(bytes)`, which is awaited, of each piece of its body.
  async fetch(url, method, headers, body, signal, hop, sink) {
    await undefined;  // The caller may be in the engine, which `hop` calls.
    for (let i = 0; i <= MAX_REDIRECTS; ++i) {
      const target = new URL(url);
      if (!['http:', 'https:'].includes(target.protocol)) {
        throw new Error(`${target.protocol} is not supported`);
      }
      signal.throwIfAborted();
      const said = await hop.send(target.href, method);
      const sent = [...headers.filter(([name]) =>
          !/^(cookie|referer|origin|sec-ch-ua(-mobile|-platform)?)$/i.test(name)),
          ...said.filter(([name]) => name !== KEEP)];
      const redirect = await this.#answer(
          target, url, method, sent, body, signal, hop, sink,
          said.find(([name]) => name === KEEP)?.[1]);
      if (!redirect) return;
      const next = new URL(redirect.location, url);
      if (next.origin !== target.origin) {
        headers = headers.filter(([name]) =>
            name.toLowerCase() !== 'authorization');
      }
      url = next.href;
      if ((redirect.status === 303 && method !== 'HEAD') ||
          (redirect.status < 303 && method === 'POST')) {
        method = 'GET';
        body = new Uint8Array();
        headers = headers.filter(([name]) => !/^content-/i.test(name));
      }
    }
    throw new Error('too many redirects');
  }

  // One hop, by way of what is kept. Gives the page the answer, or returns where
  // it leads: { status, location }. `keep` is the cache mode and the site that it
  // is kept for.
  async #answer(target, url, method, sent, body, signal, hop, sink, keep = '') {
    const [mode, site] = keep.split(' ');
    const plan = this.#cache && site && method === 'GET'
        ? await this.#cache.plan(site, url, sent, mode) : null;
    const script = find(sent, 'sec-fetch-dest') === 'script';
    let redirect = null;
    // False if it has gone.
    const give = async (entry) => {
      const bytes = await this.#cache.read(entry);
      if (!bytes) return false;
      signal.throwIfAborted();
      const location = find(entry.headers, 'location');
      if (REDIRECTS.has(entry.status) && location) {
        hop.receive(entry.status, entry.headers);
        redirect = { status: entry.status, location };
        return true;
      }
      const code = script ? await this.#cache.readCode(entry) : null;
      signal.throwIfAborted();
      sink.head({ status: entry.status, url, length: bytes.length,
                  headers: entry.headers, kept: entry.number, code });
      for (let at = 0; at < bytes.length; at += PIECE) {
        await sink.data(bytes.subarray(at, at + PIECE));
      }
      return true;
    };
    if (plan?.entry && await give(plan.entry)) return redirect;

    const conditions = plan?.headers ?? [];
    let unchanged = false;
    let gathered = null;  // { status, headers, pieces, length }, to be kept.
    try {
      await this.#once(target, method, [...sent, ...conditions], body, signal,
                       (reply) => {
        hop.receive(reply.status, reply.headers);
        if (reply.status === 304 && plan?.old) {
          unchanged = true;
          plan.settle(reply);
          return null;
        }
        const location = find(reply.headers, 'location');
        const keeps = plan?.settle && reply.length <= LARGEST &&
            mayKeep(reply.status, reply.headers);
        if (!keeps) plan?.settle?.();
        if (REDIRECTS.has(reply.status) && location) {
          redirect = { status: reply.status, location };
          if (keeps) plan.settle({ ...reply, body: new Uint8Array() });
          return null;
        }
        // Content-Length is kept only where it is that of what the page gets.
        const decoded = reply.headers.some(([n, v]) =>
            n.toLowerCase() === 'content-encoding' && !/^identity$/i.test(v));
        const dropped = decoded
            ? /^(content-encoding|content-length|transfer-encoding|set-cookie2?)$/i
            : /^(content-encoding|transfer-encoding|set-cookie2?)$/i;
        const passed = reply.headers.filter(([name]) => !dropped.test(name));
        if (keeps) {
          gathered = { status: reply.status, headers: passed, pieces: [],
                       length: 0, number: script ? newNumber() : undefined };
        }
        sink.head({ status: reply.status, url, length: reply.length,
                    headers: passed, kept: gathered?.number });
        return (bytes) => {
          if (gathered) {
            gathered.length += bytes.length;
            if (gathered.length <= LARGEST) {
              gathered.pieces.push(bytes.slice());
            } else {
              gathered = null;
              plan.settle();
            }
          }
          return sink.data(bytes);
        };
      });
      if (gathered) {
        const { status, headers, pieces, number } = gathered;
        plan.settle({ status, headers, body: join(pieces), number });
      }
    } finally {
      plan?.settle?.();  // It failed or was given up, if that is still to do.
    }
    if (unchanged && !await give(plan.old)) throw new Error('a kept file is gone');
    return redirect;
  }
}
