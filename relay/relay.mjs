#!/usr/bin/env node
// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A relay for one person to run: a server for the Wisp protocol, versions 1 and 2
// (https://github.com/MercuryWorkshop/wisp-protocol), which opens the TCP
// connections a web page cannot, and a file server for the page itself. Any
// other Wisp server does as well. No dependencies: `node relay.mjs`.
//
// The page does its own TLS, so this sees the names of the sites it visits but
// not what passes between them, unless a site is plain HTTP.
//
//   PORT           8080
//   HOST           127.0.0.1; set 0.0.0.0 to reach it from a tablet
//   TOKEN          a secret that goes in the address, ws://host:port/wisp/TOKEN/.
//                  Made up if absent, unless HOST is a loopback address or
//                  there is a WISP_PASSWORD
//   WISP_USER      the name and
//   WISP_PASSWORD  password to ask for, which takes version 2 of the protocol
//   TLS_CERT       certificate file, and TLS_KEY its key, to serve HTTPS. Away
//   TLS_KEY        from localhost browsers offer WebGPU only over HTTPS
//   ALLOW_ORIGIN   without either, a page served elsewhere that may use this,
//                  such as https://someone.github.io; several with commas
//   ALLOW_PRIVATE  1 to let pages reach private and loopback addresses
//   NODE_USE_ENV_PROXY  1 to connect through the proxy in HTTPS_PROXY

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '127.0.0.1';
const ALLOW_PRIVATE = process.env.ALLOW_PRIVATE === '1';
const LOOPBACK = ['127.0.0.1', '::1', 'localhost'].includes(HOST);
const USER = process.env.WISP_USER ?? '';
const PASSWORD = process.env.WISP_PASSWORD ?? '';
const TOKEN = process.env.TOKEN ?? (LOOPBACK || PASSWORD ? '' : randomBytes(12).toString('hex'));
const ALLOW_ORIGIN = new Set((process.env.ALLOW_ORIGIN ?? '').split(',')
    .map((origin) => origin.trim()).filter(Boolean));
const PROXY = process.env.NODE_USE_ENV_PROXY === '1' && process.env.HTTPS_PROXY
    ? new URL(process.env.HTTPS_PROXY) : null;

const CREDIT = 128;  // Packets a client may send before hearing from us.
const MAX_STREAMS = 512;
const MAX_MESSAGE = 1024 * 1024;
const MAX_WAITING = 4 * 1024 * 1024;  // Bytes a slow page may leave unread.
const CONNECT_MS = 30000;
const LOGIN_MS = 15000;

function same(given, wanted) {
  const digest = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(wanted));
}

const blocked = new net.BlockList();
for (const [range, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(range, bits, 'ipv4');
for (const [range, bits] of [
  ['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
]) blocked.addSubnet(range, bits, 'ipv6');

function isBlocked(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) address = mapped[1];
  return blocked.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4');
}

// Checked on the address being connected to, not on a lookup made earlier.
function guardedLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    const allowed = ALLOW_PRIVATE ? addresses
                                  : addresses.filter((a) => !isBlocked(a.address));
    if (!allowed.length) {
      return callback(Object.assign(new Error('address not allowed'),
                                    { code: 'EBLOCKED' }));
    };
    if (options.all) return callback(null, allowed);
    callback(null, allowed[0].address, allowed[0].family);
  });
}

// A connected socket to the host, or an error with a `code`.
function connect(host, port, signal) {
  return new Promise((resolve, reject) => {
    const refuse = (code) => reject(Object.assign(new Error(code), { code }));
    if (net.isIP(host) && !ALLOW_PRIVATE && isBlocked(host)) {
      return refuse('EBLOCKED');
    }
    if (PROXY) {
      const authority = `${net.isIPv6(host) ? `[${host}]` : host}:${port}`;
      const headers = { host: authority };
      if (PROXY.username) {
        headers['proxy-authorization'] = `Basic ${Buffer.from(
            `${decodeURIComponent(PROXY.username)}:${decodeURIComponent(PROXY.password)}`)
            .toString('base64')}`;
      }
      const request = http.request({
        host: PROXY.hostname, port: PROXY.port || 80, method: 'CONNECT',
        path: authority, headers, signal });
      request.on('connect', (reply, tunnel, head) => {
        if (reply.statusCode !== 200) {
          tunnel.destroy();
          return refuse('ECONNREFUSED');
        }
        if (head.length) tunnel.unshift(head);
        resolve(tunnel);
      });
      request.on('error', reject);
      request.end();
      return;
    }
    const socket = net.connect({ host, port, lookup: guardedLookup, signal });
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.off('error', reject);
      resolve(socket);
    });
  });
}

const CONNECT = 1, DATA = 2, CONTINUE = 3, CLOSE = 4, INFO = 5;
const PASSWORD_AUTH = 2;
const BAD_PASSWORD = 0xc0;
function closeReason(error) {
  switch (error?.code) {
    case 'EBLOCKED': return 0x48;
    case 'ENOTFOUND': case 'EAI_AGAIN': case 'EHOSTUNREACH': case 'ENETUNREACH':
      return 0x42;
    case 'ABORT_ERR': case 'ETIMEDOUT': return 0x43;
    case 'ECONNREFUSED': return 0x44;
    default: return 0x03;
  }
}

// One page's connection. `send` takes a message and says whether to go on.
class Wisp {
  #streams = new Map();
  #send;
  #hangUp;
  #open = false;  // The client may use it.
  #greeted = false;
  #timer = null;

  constructor(send, hangUp, version) {
    this.#send = send;
    this.#hangUp = hangUp;
    if (version === 1) return this.#accept();
    const extensions = PASSWORD
        ? Buffer.from([PASSWORD_AUTH, 1, 0, 0, 0, 1]) : Buffer.alloc(0);
    this.#packet(INFO, 0, Buffer.concat([Buffer.from([2, 1]), extensions]));
    this.#timer = setTimeout(() => this.#refuse(0x43), LOGIN_MS);
  }

  #accept() {
    clearTimeout(this.#timer);
    this.#open = true;
    this.#packet(CONTINUE, 0, Wisp.#uint32(CREDIT));
  }

  #refuse(reason) {
    clearTimeout(this.#timer);
    this.#packet(CLOSE, 0, Buffer.from([reason]));
    this.#hangUp();
  }

  // The client's INFO, with its login if it has one.
  #greet(info) {
    if (!PASSWORD) return this.#accept();
    clearTimeout(this.#timer);
    let given = null;
    for (let at = 2; at + 5 <= info.length;) {
      const end = at + 5 + info.readUInt32LE(at + 1);
      if (end > info.length) break;
      if (info[at] === PASSWORD_AUTH && end > at + 5) {
        const name = at + 6 + info[at + 5];
        if (name <= end) {
          given = [info.subarray(at + 6, name), info.subarray(name, end)];
        }
      }
      at = end;
    }
    // Both are always compared, and a wrong answer is slow, against guessing.
    const right = given && [same(given[0], USER), same(given[1], PASSWORD)];
    if (right?.[0] && right[1]) return this.#accept();
    this.#timer = setTimeout(() => this.#refuse(BAD_PASSWORD), 1000);
  }

  static #uint32(value) {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
  }

  #packet(type, id, payload) {
    const head = Buffer.alloc(5);
    head[0] = type;
    head.writeUInt32LE(id, 1);
    return this.#send(Buffer.concat([head, payload]));
  }

  receive(message) {
    if (message.length < 5) return;
    const id = message.readUInt32LE(1);
    const payload = message.subarray(5);
    if (!this.#open) {
      if (message[0] === INFO && id === 0 && !this.#greeted) {
        this.#greeted = true;
        this.#greet(payload);
      }
      return;
    }
    const stream = this.#streams.get(id);
    if (message[0] === CONNECT && !stream && id) this.#connect(id, payload);
    if (message[0] === DATA && stream) this.#data(id, stream, payload);
    if (message[0] === CLOSE && stream) this.#end(id, stream);
  }

  async #connect(id, payload) {
    const refuse = (reason) => this.#packet(CLOSE, id, Buffer.from([reason]));
    if (payload.length < 4 || payload[0] !== 1) return refuse(0x41);  // No UDP.
    if (this.#streams.size >= MAX_STREAMS) return refuse(0x49);
    const abort = new AbortController();
    const stream = { socket: null, early: [], packets: 0, abort };
    this.#streams.set(id, stream);
    const timer = setTimeout(() => abort.abort(), CONNECT_MS);
    try {
      const socket = await connect(payload.toString('utf8', 3),
                                   payload.readUInt16LE(1), abort.signal);
      if (this.#streams.get(id) !== stream) return socket.destroy();
      stream.socket = socket;
      socket.setNoDelay(true);
      const ended = (error) => {
        if (this.#streams.get(id) !== stream) return;
        refuse(error ? closeReason(error) : 0x02);
        this.#end(id, stream);
      };
      socket.on('data', (bytes) => {
        if (!this.#packet(DATA, id, bytes)) socket.pause();
      });
      socket.on('end', () => ended());
      socket.on('error', ended);
      socket.on('close', () => ended());
      for (const bytes of stream.early) this.#write(id, stream, bytes);
      stream.early = [];
    } catch (error) {
      if (this.#streams.get(id) !== stream) return;
      this.#streams.delete(id);
      refuse(closeReason(error));
    } finally {
      clearTimeout(timer);
    }
  }

  #data(id, stream, bytes) {
    if (stream.socket) this.#write(id, stream, bytes);
    else if (stream.early.length < CREDIT) stream.early.push(bytes);
  }

  // More credit once half is used, and only as the site takes the bytes.
  #write(id, stream, bytes) {
    stream.socket.write(bytes, () => {
      if (++stream.packets < CREDIT / 2) return;
      stream.packets = 0;
      this.#packet(CONTINUE, id, Wisp.#uint32(CREDIT / 2));
    });
  }

  #end(id, stream) {
    this.#streams.delete(id);
    stream.abort.abort();
    stream.socket?.destroy();
  }

  resume() {
    for (const { socket } of this.#streams.values()) socket?.resume();
  }

  close() {
    clearTimeout(this.#timer);
    for (const [id, stream] of this.#streams) this.#end(id, stream);
  }
}

// WebSocket (RFC 6455), as much as Wisp needs: messages of bytes.
function serveWebSocket(socket, head, version) {
  const frame = (opcode, payload) => {
    const length = payload.length;
    const size = length < 126 ? 2 : length < 65536 ? 4 : 10;
    const header = Buffer.alloc(size);
    header[0] = 0x80 | opcode;
    header[1] = size === 2 ? length : size === 4 ? 126 : 127;
    if (size === 4) header.writeUInt16BE(length, 2);
    if (size === 10) header.writeBigUInt64BE(BigInt(length), 2);
    socket.write(header);
    return socket.write(payload);
  };
  socket.setNoDelay(true);
  const wisp = new Wisp((message) => {
    if (!socket.writable) return false;
    frame(2, message);
    return socket.writableLength < MAX_WAITING;
  }, () => {
    frame(8, Buffer.alloc(0));
    socket.end();
  }, version);
  let waiting = [head];
  let size = head.length;
  let message = [];
  let messageSize = 0;
  const take = () => {
    for (;;) {
      if (size < 2) return;
      if (waiting.length > 1) waiting = [Buffer.concat(waiting)];
      const all = waiting[0];
      const opcode = all[0] & 15;
      let length = all[1] & 127;
      let at = 2;
      if (length === 126) {
        if (size < 4) return;
        length = all.readUInt16BE(2);
        at = 4;
      } else if (length === 127) {
        if (size < 10) return;
        length = Number(all.readBigUInt64BE(2));
        at = 10;
      }
      // Clients must mask what they send.
      if (!(all[1] & 128) || length + messageSize > MAX_MESSAGE) {
        return socket.destroy();
      }
      if (size < at + 4 + length) return;
      const mask = all.subarray(at, at + 4);
      const payload = Buffer.from(all.subarray(at + 4, at + 4 + length));
      for (let i = 0; i < length; ++i) payload[i] ^= mask[i & 3];
      waiting = [all.subarray(at + 4 + length)];
      size = waiting[0].length;
      if (opcode === 8) {
        frame(8, payload.subarray(0, 2));
        return socket.end();
      }
      if (opcode === 9) frame(10, payload);
      if (opcode > 2) continue;
      message.push(payload);
      messageSize += length;
      if (!(all[0] & 128)) continue;  // More to come.
      wisp.receive(Buffer.concat(message));
      message = [];
      messageSize = 0;
    }
  };
  socket.on('data', (bytes) => {
    waiting.push(bytes);
    size += bytes.length;
    take();
  });
  socket.on('drain', () => wisp.resume());
  socket.on('error', () => socket.destroy());
  socket.on('close', () => wisp.close());
  take();
}

function authorized(request) {
  if (TOKEN) {
    return same(/^\/wisp\/([^/]*)/.exec(request.url)?.[1] ?? '', TOKEN);
  }
  if (PASSWORD) return true;  // Asked for next.
  // Any page can open a WebSocket to this machine, so without a token it must
  // be one this relay served or was told of. The host is checked because a
  // site can point its own name at this machine.
  const { host = '', origin } = request.headers;
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return false;
  return !origin || ALLOW_ORIGIN.has(origin) ||
      origin.replace(/^https?:\/\//, '') === host;
}

function onUpgrade(request, socket, head) {
  const refuse = (status) =>
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.on('error', () => socket.destroy());
  const key = request.headers['sec-websocket-key'];
  if (!/^\/wisp(\/|$)/.test(request.url) || !key ||
      !/^websocket$/i.test(request.headers.upgrade ?? '')) {
    return refuse('404 Not Found');
  }
  if (!authorized(request)) return refuse('403 Forbidden');
  // Naming a subprotocol is how a client asks for version 2.
  const offered = request.headers['sec-websocket-protocol'];
  const protocol = offered?.split(',')[0].trim();
  if (protocol && !/^[\w.+-]+$/.test(protocol)) return refuse('400 Bad Request');
  if (!protocol && PASSWORD) return refuse('401 Unauthorized');
  const accept = createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n' +
               `Connection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n` +
               (protocol ? `Sec-WebSocket-Protocol: ${protocol}\r\n` : '') + '\r\n');
  serveWebSocket(socket, head, protocol ? 2 : 1);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
  '.ttf': 'font/ttf', '.pem': 'application/x-pem-file', '.woff2': 'font/woff2', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function handleStatic(request, reply) {
  // Normalized before anything looks at it: an encoded "../" decodes here.
  let name = path.posix.normalize(
      decodeURIComponent(new URL(request.url, 'http://x').pathname));
  if (name === '/') name = '/index.html';
  const base = name.startsWith('/dist/') ? ROOT : path.join(ROOT, 'shell');
  const file = path.join(base, name);
  // A .br beside a file is sent in its place, or alone if there is only that.
  const compressed = `${file}.br`;
  const plain = existsSync(file) && statSync(file).isFile();
  const packed = existsSync(compressed) &&
      (!plain || statSync(compressed).mtimeMs >= statSync(file).mtimeMs);
  if (!file.startsWith(base + path.sep) || !(plain || packed)) {
    return reply.writeHead(404).end('not found');
  }
  const source = packed ? compressed : file;
  const { size, mtimeMs } = statSync(source);
  const headers = {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp',
    'cache-control': 'no-cache',  // Ask each time; usually the answer is 304.
    'vary': 'accept-encoding',
    'etag': `W/"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}"`,
  };
  if (request.headers['if-none-match'] === headers.etag) {
    return reply.writeHead(304, headers).end();
  }
  const steps = [createReadStream(source)];
  // Browsers only take Brotli over HTTPS and from localhost.
  const brotli = /\bbr\b/.test(String(request.headers['accept-encoding']));
  if (packed && brotli) headers['content-encoding'] = 'br';
  else if (packed) steps.push(zlib.createBrotliDecompress());
  if (!packed || brotli) headers['content-length'] = size;
  reply.writeHead(200, headers);
  pipeline(...steps, reply, () => {});
}

const onRequest = (request, reply) => {
  try {
    if (request.method === 'GET' || request.method === 'HEAD') {
      handleStatic(request, reply);
    } else {
      reply.writeHead(405).end();
    }
  } catch {
    reply.writeHead(400).end('bad request');  // A malformed path.
  }
};

const tls = process.env.TLS_CERT && {
  cert: readFileSync(process.env.TLS_CERT),
  key: readFileSync(process.env.TLS_KEY),
};
const server = tls
    ? https.createServer(tls, onRequest)
    : http.createServer(onRequest);
server.on('upgrade', onUpgrade);
server.listen(PORT, HOST, () => {
  console.log(`manganese: ${tls ? 'https' : 'http'}://${HOST}:${PORT}/${TOKEN ? `#token=${TOKEN}` : ''}`);
});
