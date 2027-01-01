#!/usr/bin/env node
// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The relay a manganese user runs for themselves. It serves the page and
// fetches what the engine asks for. No dependencies: `node relay.mjs`.
//
// PROTOTYPE: this relays whole HTTP requests, so whoever runs it can read
// everything that passes through, passwords included. The plan replaces it
// with a TCP tunnel and TLS inside the engine. Run it only for yourself.
//
//   PORT           8080
//   HOST           127.0.0.1; set 0.0.0.0 to reach it from a tablet
//   TOKEN          required in the page's URL (#token=...) when set, and
//                  mandatory unless HOST is a loopback address
//   TLS_CERT       certificate file, and TLS_KEY its key, to serve HTTPS. Away
//   TLS_KEY        from localhost browsers offer WebGPU only over HTTPS
//   ALLOW_PRIVATE  1 to let pages reach private and loopback addresses

import { randomBytes, timingSafeEqual } from 'node:crypto';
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
const TOKEN = process.env.TOKEN ?? (LOOPBACK ? '' : randomBytes(12).toString('hex'));
const MAX_BODY = 64 * 1024 * 1024;
const MAX_REDIRECTS = 10;
// Node's 16 KB is too small for large cookies and security policies.
const MAX_HEADERS = 256 * 1024;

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
    if (!allowed.length) return callback(new Error('address not allowed'));
    if (options.all) return callback(null, allowed);
    callback(null, allowed[0].address, allowed[0].family);
  });
}

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'transfer-encoding',
  'upgrade', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  'host', 'content-length', 'accept-encoding']);

function requestOnce(url, method, headers, body, signal) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (!['http:', 'https:'].includes(target.protocol)) {
      return reject(new Error('scheme not allowed'));
    }
    const literal = target.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(literal) && !ALLOW_PRIVATE && isBlocked(literal)) {
      return reject(new Error('address not allowed'));
    }
    const out = { 'accept-encoding': 'gzip, deflate, br' };
    for (const [name, value] of headers) {
      if (!HOP_BY_HOP.has(name.toLowerCase())) out[name] = value;
    }
    if (body.length) out['content-length'] = body.length;
    const request = (target.protocol === 'https:' ? https : http).request(
        target, { method, headers: out, lookup: guardedLookup, timeout: 30000,
                  maxHeaderSize: MAX_HEADERS, signal }, resolve);
    request.on('timeout', () => request.destroy(new Error('timed out')));
    request.on('error', reject);
    request.end(body);
  });
}

async function follow(url, method, headers, body, signal) {
  for (let i = 0; i <= MAX_REDIRECTS; ++i) {
    const response = await requestOnce(url, method, headers, body, signal);
    const location = response.headers.location;
    if (![301, 302, 303, 307, 308].includes(response.statusCode) || !location) {
      return { response, url };
    }
    response.resume();
    const next = new URL(location, url);
    if (next.origin !== new URL(url).origin) {
      headers = headers.filter(([name]) =>
          !['authorization', 'cookie'].includes(name.toLowerCase()));
    }
    url = next.href;
    if ((response.statusCode === 303 && method !== 'HEAD') ||
        (response.statusCode < 303 && method === 'POST')) {
      method = 'GET';
      body = Buffer.alloc(0);
      headers = headers.filter(([name]) => !/^content-/i.test(name));
    }
  }
  throw new Error('too many redirects');
}

// The streams that turn a response's bytes into its body.
function decoders(method, response) {
  // No body to decode, whatever the headers say.
  if (method === 'HEAD' || [204, 304].includes(response.statusCode)) return [];
  switch ((response.headers['content-encoding'] ?? '').toLowerCase()) {
    case 'gzip': case 'x-gzip': return [zlib.createGunzip()];
    case 'deflate': return [zlib.createInflate()];
    case 'br': return [zlib.createBrotliDecompress()];
    default: return [];
  }
}

function authorized(request) {
  // Without a token, only a page this relay served: a name that some site has
  // pointed at this machine arrives as that name.
  if (!TOKEN) {
    return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(
        request.headers.host ?? '');
  }
  const given = Buffer.from(String(request.headers['x-manganese-token'] ?? ''));
  const wanted = Buffer.from(TOKEN);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

async function handleFetch(request, reply) {
  if (!authorized(request)) return reply.writeHead(401).end('token required');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) return reply.writeHead(413).end();
    chunks.push(chunk);
  }
  // The page cancels a request by hanging up.
  const cancel = new AbortController();
  reply.on('close', () => {
    if (!reply.writableFinished) cancel.abort();
  });
  try {
    const { url, method, headers } = JSON.parse(Buffer.from(
        String(request.headers['x-manganese-request']), 'base64').toString());
    const result = await follow(url, method, headers, Buffer.concat(chunks),
                                cancel.signal);
    const { rawHeaders } = result.response;
    const pairs = [];
    for (let i = 0; i < rawHeaders.length; i += 2) {
      if (!/^(content-encoding|content-length|transfer-encoding)$/i
               .test(rawHeaders[i])) {
        pairs.push([rawHeaders[i], rawHeaders[i + 1]]);
      }
    }
    reply.writeHead(200, {
      'content-type': 'application/octet-stream',
      'cache-control': 'no-store',
      'x-manganese-response': Buffer.from(JSON.stringify({
        status: result.response.statusCode, url: result.url, headers: pairs,
      })).toString('base64'),
    });
    // A failure anywhere cuts the reply off, so the page sees an error.
    pipeline(result.response, ...decoders(method, result.response), reply,
             () => {});
  } catch (error) {
    reply.writeHead(502, { 'content-type': 'text/plain' }).end(error.message);
  }
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.png': 'image/png',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function handleStatic(request, reply) {
  let name = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  if (name === '/') name = '/index.html';
  const base = name.startsWith('/dist/') ? ROOT : path.join(ROOT, 'shell');
  const file = path.join(base, path.normalize(name));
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
    const { pathname } = new URL(request.url, 'http://x');
    if (pathname === '/fetch' && request.method === 'POST') {
      handleFetch(request, reply).catch(() => reply.destroy());
    } else if (request.method === 'GET' || request.method === 'HEAD') {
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
    ? https.createServer({ maxHeaderSize: MAX_HEADERS, ...tls }, onRequest)
    : http.createServer({ maxHeaderSize: MAX_HEADERS }, onRequest);
server.listen(PORT, HOST, () => {
  console.log(`manganese: ${tls ? 'https' : 'http'}://${HOST}:${PORT}/${TOKEN ? `#token=${TOKEN}` : ''}`);
});
