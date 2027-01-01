// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// HTTP/1.1, with TLS where the address says so, over a Wisp relay. The relay
// sees which hosts are asked, but not what is said over HTTPS.

import { Wisp } from './wisp.js';

const MAX_PER_ORIGIN = 6;
const MAX_REDIRECTS = 10;
const IDLE_MS = 30000;   // How long to keep an unused connection.
const REPLY_MS = 60000;  // How long to wait for bytes that should come.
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
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('the site did not answer')), ms);
  })]).finally(() => clearTimeout(timer));
}

// A Wisp stream with TLS over it; the same few methods.
class Secure {
  #tls;
  #stream;
  #connection;
  #buffer;

  static async open(tls, stream, host) {
    const secure = new Secure();
    secure.#tls = tls;
    secure.#stream = stream;
    const name = tls.stringToNewUTF8(host.replace(/^\[|\]$/g, ''));
    secure.#connection = tls._tls_open(name, /^\[|^[\d.]+$/.test(host) ? 1 : 0);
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
  #rest = new Uint8Array();  // Read but not used yet.
  used = false;

  constructor(pipe) { this.#pipe = pipe; }

  get closed() { return this.#pipe.closed; }
  close() { this.#pipe.close(); }

  async #more() {
    const bytes = await within(REPLY_MS, this.#pipe.read());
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

  async #exactly(length) {
    const chunks = [];
    while (length > 0) {
      if (!this.#rest.length && !await this.#more()) {
        throw new Error('the connection was cut off');
      }
      const part = this.#rest.subarray(0, length);
      chunks.push(part);
      length -= part.length;
      this.#rest = this.#rest.subarray(part.length);
    }
    return join(chunks);
  }

  async #chunked() {
    const chunks = [];
    for (;;) {
      const size = /^[0-9a-f]+/i.exec(await this.#line());
      if (!size) throw new Error('the reply is malformed');
      const length = parseInt(size[0], 16);
      if (!length) break;
      chunks.push(await this.#exactly(length));
      await this.#line();
    }
    while (await this.#line());  // Trailers.
    return join(chunks);
  }

  async #untilClosed() {
    const chunks = [this.#rest];
    for (;;) {
      const bytes = await within(REPLY_MS, this.#pipe.read());
      if (!bytes) return join(chunks);
      chunks.push(bytes);
    }
  }

  async exchange(target, method, headers, body) {
    const lines = [`${method} ${target.pathname}${target.search} HTTP/1.1`,
                   `Host: ${target.host}`, 'Connection: keep-alive',
                   'Accept-Encoding: gzip, deflate'];
    for (const [name, value] of headers) {
      if (!NOT_OURS_TO_SEND.has(name.toLowerCase())) {
        lines.push(`${name}: ${value.replace(/[\r\n]/g, ' ')}`);
      }
    }
    if (body.length || ['POST', 'PUT', 'PATCH'].includes(method)) {
      lines.push(`Content-Length: ${body.length}`);
    }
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
    let bytes = new Uint8Array();
    if (method === 'HEAD' || status === 204 || status === 304) {
      // No body, whatever the headers say.
    } else if (/\bchunked\b/.test(header('transfer-encoding'))) {
      bytes = await this.#chunked();
    } else if (/^\d+$/.test(length)) {
      bytes = await this.#exactly(Number(length));
    } else {
      bytes = await this.#untilClosed();
      keep = false;
    }
    const encoding = header('content-encoding').replace('x-gzip', 'gzip');
    if (bytes.length && (encoding === 'gzip' || encoding === 'deflate')) {
      bytes = new Uint8Array(await new Response(new Blob([bytes]).stream()
          .pipeThrough(new DecompressionStream(encoding))).arrayBuffer());
    }
    return { status, headers: received, body: bytes, keep };
  }
}

export class HttpClient {
  #wisp;
  #tls;
  #origins = new Map();  // To { idle, count, waiting }.

  // `relay` is as Wisp takes it; `tls` is the module that tools/build_tls.sh makes.
  constructor(relay, tls) {
    this.#wisp = new Wisp(relay);
    this.#tls = tls;
  }

  async #connect(target) {
    const secure = target.protocol === 'https:';
    const stream = await this.#wisp.open(
        target.hostname.replace(/^\[|\]$/g, ''),
        Number(target.port) || (secure ? 443 : 80));
    try {
      return new Connection(!secure ? stream : await within(REPLY_MS,
          Secure.open(this.#tls, stream, target.hostname)));
    } catch (error) {
      stream.close();
      throw error;
    }
  }

  async #once(target, method, headers, body, signal) {
    let pool = this.#origins.get(target.origin);
    if (!pool) {
      pool = { idle: [], count: 0, waiting: [] };
      this.#origins.set(target.origin, pool);
    }
    if (pool.count >= MAX_PER_ORIGIN) {
      await new Promise((resolve) => pool.waiting.push(resolve));
    }
    ++pool.count;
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
        try {
          const reply = await connection.exchange(target, method, headers, body);
          connection.used = true;
          if (reply.keep && !connection.closed) {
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
          return reply;
        } catch (error) {
          connection.close();
          // The site may have closed a kept connection just as it was reused.
          if (!used || signal.aborted || !['GET', 'HEAD'].includes(method)) {
            throw error;
          }
        }
      }
    } catch (error) {
      connection?.close();
      throw error;
    } finally {
      signal.removeEventListener('abort', cancel);
      --pool.count;
      pool.waiting.shift()?.();
    }
  }

  // Follows redirects. `headers` and the answer's are [name, value] pairs.
  // `hop` knows what the request's history decides: `send` gives the Cookie,
  // Referer and Origin headers of each request in turn, and `receive` takes
  // each answer's headers. Set-Cookie goes no further than that.
  async fetch(url, method, headers, body, signal, hop) {
    await undefined;  // The caller may be in the engine, which `hop` calls.
    for (let i = 0; i <= MAX_REDIRECTS; ++i) {
      const target = new URL(url);
      if (!['http:', 'https:'].includes(target.protocol)) {
        throw new Error(`${target.protocol} is not supported`);
      }
      signal.throwIfAborted();
      const sent = [...headers.filter(([name]) =>
          !/^(cookie|referer|origin)$/i.test(name)),
          ...hop.send(target.href, method)];
      const reply = await this.#once(target, method, sent, body, signal);
      hop.receive(reply.status, reply.headers);
      const location =
          reply.headers.find(([n]) => n.toLowerCase() === 'location')?.[1];
      if (![301, 302, 303, 307, 308].includes(reply.status) || !location) {
        return { status: reply.status, url, body: reply.body,
                 headers: reply.headers.filter(([name]) =>
                     !/^(content-encoding|content-length|transfer-encoding|set-cookie2?)$/i
                         .test(name)) };
      }
      const next = new URL(location, url);
      if (next.origin !== target.origin) {
        headers = headers.filter(([name]) =>
            name.toLowerCase() !== 'authorization');
      }
      url = next.href;
      if ((reply.status === 303 && method !== 'HEAD') ||
          (reply.status < 303 && method === 'POST')) {
        method = 'GET';
        body = new Uint8Array();
        headers = headers.filter(([name]) => !/^content-/i.test(name));
      }
    }
    throw new Error('too many redirects');
  }
}
