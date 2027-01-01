// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The WebSocket protocol, RFC 6455, over a connection that HttpClient opens,
// and what passes between it and the engine's half in websocket.cc. No
// extensions are offered, permessage-deflate included.

import { after } from './calls.js';

const CONTINUATION = 0, TEXT = 1, BINARY = 2, CLOSE = 8, PING = 9, PONG = 10;
const MAX_MESSAGE = 128 * 1024 * 1024;
const MAX_HEAD = 256 * 1024;
const OPENING_MS = 30000;
const CLOSING_MS = 20000;  // For the server to answer a close.
const HANGUP_MS = 2000;    // For it to end the connection after that.
const LOW_WATER = 256 * 1024;  // Queued bytes at which to ask for more.
const HIGH_WATER = 1024 * 1024;
const MAX_UNREAD = 8 * 1024 * 1024;   // Delivered but not yet read by the page.
const MAX_BEHIND = 256 * 1024 * 1024;  // Received but not yet delivered.

const latin1 = new TextDecoder('latin1');
const utf8 = new TextEncoder();

// A failure of the protocol, which closes with `code`.
class Violation extends Error {
  constructor(message, code = 1002) {
    super(message);
    this.code = code;
  }
}

function decodeText(decoder, bytes, last) {
  try {
    return decoder.decode(bytes, { stream: !last });
  } catch {
    throw new Violation('Could not decode a text frame as UTF-8.', 1007);
  }
}

// The client's side of a frame: final, and masked as a client's must be.
export function encodeFrame(opcode, payload) {
  const length = payload.length;
  const extended = length < 126 ? 0 : length < 65536 ? 2 : 8;
  const frame = new Uint8Array(6 + extended + length);
  const view = new DataView(frame.buffer);
  frame[0] = 0x80 | opcode;
  if (!extended) {
    frame[1] = 0x80 | length;
  } else if (extended === 2) {
    frame[1] = 0x80 | 126;
    view.setUint16(2, length);
  } else {
    frame[1] = 0x80 | 127;
    view.setBigUint64(2, BigInt(length));
  }
  const mask = crypto.getRandomValues(frame.subarray(2 + extended,
                                                     6 + extended));
  const at = 6 + extended;
  frame.set(payload, at);
  for (let i = 0; i < length; ++i) frame[at + i] ^= mask[i & 3];
  return frame;
}

const validCode = (code) => (code >= 1000 && code <= 1003) ||
    (code >= 1007 && code <= 1014) || (code >= 3000 && code <= 4999);

// One connection. `events` is told opened(protocol, headers), message(text,
// bytes), closing(), closed(clean, code, reason), failed(message, status) and
// drained(); after closed or failed, nothing more.
export class WebSocketConnection {
  #events;
  #pipe = null;
  #chunks = [];  // Read and not yet used.
  #available = 0;
  #done = false;
  #open = false;
  #closeSent = false;
  #closeReceived = null;  // { code, reason }
  #timer;
  #unread = 0;
  #wake = null;
  #full = false;  // The sender has been told to wait.

  // `connect(url)` resolves to a connection with send, read, close, queued and
  // drained. `headers` is [name, value] pairs, Origin and User-Agent among
  // them; `protocols` what to ask for, comma-separated.
  constructor(connect, { url, headers, protocols, key, accept }, events) {
    this.#events = events;
    this.#run(connect, new URL(url), headers, protocols, key, accept);
  }

  // Returns how many bytes are waiting to go.
  send(text, bytes) {
    if (!this.#open || this.#closeSent || this.#done) return 0;
    this.#write(text ? TEXT : BINARY, bytes);
    const queued = this.#pipe.queued;
    if (queued > HIGH_WATER && !this.#full) {
      this.#full = true;
      this.#pipe.drained(LOW_WATER).then(() => {
        this.#full = false;
        if (!this.#done) this.#events.drained();
      });
    }
    return queued;
  }

  // 1005 stands for no code at all.
  close(code, reason) {
    if (!this.#open || this.#closeSent || this.#done) return;
    this.#sendClose(code, reason);
    this.#timer = setTimeout(() => this.#finish(false, 1006, ''), CLOSING_MS);
  }

  // The page is gone: says so to the server if it can, and tells no one.
  abort() {
    if (this.#done) return;
    if (this.#open && !this.#closeSent) this.#sendClose(1001, '');
    this.#end();
  }

  // The page has taken `bytes` of what was delivered.
  consumed(bytes) {
    this.#unread -= bytes;
    if (this.#unread < MAX_UNREAD) this.#wake?.();
  }

  #write(opcode, payload) {
    try {
      this.#pipe.send(encodeFrame(opcode, payload));
    } catch (error) {
      this.#lost(error);
    }
  }

  #sendClose(code, reason) {
    let payload = new Uint8Array();
    if (code !== 1005) {
      const text = utf8.encode(reason);
      payload = new Uint8Array(2 + text.length);
      new DataView(payload.buffer).setUint16(0, code);
      payload.set(text, 2);
    }
    this.#closeSent = true;
    this.#write(CLOSE, payload);
  }

  #end() {
    this.#done = true;
    clearTimeout(this.#timer);
    this.#wake?.();
    this.#pipe?.close();
  }

  #finish(clean, code, reason) {
    if (this.#done) return;
    this.#end();
    this.#events.closed(clean, code, reason);
  }

  #fail(message, status = 0) {
    if (this.#done) return;
    this.#end();
    this.#events.failed(message, status);
  }

  // The connection ended or broke.
  #lost(error) {
    if (this.#done) return;
    if (this.#closeReceived) {
      const { code, reason } = this.#closeReceived;
      this.#finish(true, code, reason);
    } else if (this.#open) {
      this.#finish(false, 1006, '');
    } else {
      this.#fail(error?.message ?? 'Connection closed before receiving a ' +
                 'handshake response');
    }
  }

  async #more() {
    const bytes = await this.#pipe.read();
    if (!bytes || this.#done) return false;
    this.#chunks.push(bytes);
    this.#available += bytes.length;
    return true;
  }

  // The next `length` bytes, or null if the connection ends first.
  async #exactly(length) {
    while (this.#available < length) {
      if (!await this.#more()) return null;
    }
    this.#available -= length;
    const first = this.#chunks[0];
    if (first?.length >= length) {
      if (first.length === length) this.#chunks.shift();
      else this.#chunks[0] = first.subarray(length);
      return first.subarray(0, length);
    }
    const out = new Uint8Array(length);
    for (let at = 0; at < length;) {
      const part = this.#chunks[0].subarray(0, length - at);
      out.set(part, at);
      at += part.length;
      if (part.length === this.#chunks[0].length) this.#chunks.shift();
      else this.#chunks[0] = this.#chunks[0].subarray(part.length);
    }
    return out;
  }

  async #handshake(url, headers, protocols, key, accept) {
    const own = new Map(headers.map(([n, v]) => [n.toLowerCase(), v]));
    const lines = [`GET ${url.pathname}${url.search} HTTP/1.1`,
                   `Host: ${url.host}`, 'Connection: Upgrade',
                   'Pragma: no-cache', 'Cache-Control: no-cache',
                   `User-Agent: ${own.get('user-agent')}`,
                   'Upgrade: websocket', `Origin: ${own.get('origin')}`,
                   'Sec-WebSocket-Version: 13',
                   'Accept-Encoding: gzip, deflate',
                   `Accept-Language: ${own.get('accept-language') ??
                                       'en-US,en;q=0.9'}`,
                   `Sec-WebSocket-Key: ${key}`];
    if (protocols) lines.push(`Sec-WebSocket-Protocol: ${protocols}`);
    for (const [name, value] of headers) {
      if (!['user-agent', 'origin', 'accept-language']
          .includes(name.toLowerCase())) {
        lines.push(`${name}: ${value}`);
      }
    }
    this.#pipe.send(utf8.encode(
        `${lines.map((l) => l.replace(/[\r\n]/g, ' ')).join('\r\n')}\r\n\r\n`));

    const head = await this.#readHead();
    const status = /^HTTP\/1\.1 (\d{3})(?: |$)/.exec(head[0]);
    const during = 'Error during WebSocket handshake: ';
    if (!status) throw new Error(`${during}Invalid status line`);
    const reply = head.slice(1).map((line) => {
      const colon = line.indexOf(':');
      return colon > 0 ? [line.slice(0, colon).trim().toLowerCase(),
                          line.slice(colon + 1).trim()] : null;
    }).filter(Boolean);
    const all = (name) => reply.filter(([n]) => n === name).map(([, v]) => v);
    const tokens = (name) => all(name).join(',').toLowerCase().split(',')
        .map((token) => token.trim());
    if (status[1] !== '101') {
      // Redirects too: a WebSocket follows none.
      const error = new Error(
          `${during}Unexpected response code: ${status[1]}`);
      error.status = Number(status[1]);
      throw error;
    }
    if (!tokens('upgrade').includes('websocket')) {
      throw new Error(`${during}'Upgrade' header is not 'websocket'`);
    }
    if (!tokens('connection').includes('upgrade')) {
      throw new Error(`${during}'Connection' header value must contain ` +
                      "'Upgrade'");
    }
    const accepted = all('sec-websocket-accept');
    if (accepted.length !== 1 || accepted[0] !== accept) {
      throw new Error(`${during}Incorrect 'Sec-WebSocket-Accept' header value`);
    }
    if (all('sec-websocket-extensions').length) {
      throw new Error(`${during}The server chose an extension that was not ` +
                      'offered');
    }
    const chosen = all('sec-websocket-protocol');
    const asked = protocols ? protocols.split(', ') : [];
    if (chosen.length > 1 || (chosen.length && !asked.includes(chosen[0]))) {
      throw new Error(`${during}'Sec-WebSocket-Protocol' header value does ` +
                      'not match what was sent');
    }
    if (asked.length && !chosen.length) {
      throw new Error(`${during}Sent non-empty 'Sec-WebSocket-Protocol' ` +
                      'header but no response was received');
    }
    return { protocol: chosen[0] ?? '', headers: reply };
  }

  // The reply's head as lines, leaving what follows it to be read.
  async #readHead() {
    let buffer = new Uint8Array();
    let scanned = 0;
    for (;;) {
      for (let i = scanned; i + 3 < buffer.length; ++i) {
        if (buffer[i] === 13 && buffer[i + 1] === 10 &&
            buffer[i + 2] === 13 && buffer[i + 3] === 10) {
          this.#chunks = i + 4 < buffer.length ? [buffer.subarray(i + 4)] : [];
          this.#available = buffer.length - i - 4;
          return latin1.decode(buffer.subarray(0, i)).split('\r\n');
        }
      }
      scanned = Math.max(0, buffer.length - 3);
      if (buffer.length > MAX_HEAD) throw new Error('Response headers too long');
      const bytes = await this.#pipe.read();
      if (!bytes || this.#done) {
        throw new Error('Connection closed before receiving a handshake ' +
                        'response');
      }
      const joined = new Uint8Array(buffer.length + bytes.length);
      joined.set(buffer);
      joined.set(bytes, buffer.length);
      buffer = joined;
    }
  }

  async #run(connect, url, headers, protocols, key, accept) {
    this.#timer = setTimeout(
        () => this.#fail('WebSocket opening handshake timed out'), OPENING_MS);
    try {
      const pipe = await connect(url);
      if (this.#done) return pipe.close();
      this.#pipe = pipe;
      const reply = await this.#handshake(url, headers, protocols, key, accept);
      if (this.#done) return;
      clearTimeout(this.#timer);
      this.#open = true;
      this.#events.opened(reply.protocol, reply.headers);
      await this.#receive();
    } catch (error) {
      if (this.#done) return;
      if (error instanceof Violation) {
        if (!this.#closeSent) this.#sendClose(error.code, '');
        this.#fail(error.message);
      } else if (this.#open) {
        this.#lost(error);
      } else {
        this.#fail(error.message, error.status);
      }
    }
  }

  async #receive() {
    let message = null;  // { text, parts, length, decoder }
    for (;;) {
      // A page that does not read is waited for; the rest piles up below.
      while (this.#unread >= MAX_UNREAD && !this.#done) {
        if (this.#pipe.unread > MAX_BEHIND) {
          throw new Violation('The page reads too slowly', 1009);
        }
        await new Promise((resolve) => {
          this.#wake = resolve;
          setTimeout(resolve, 500);
        });
        this.#wake = null;
      }
      const start = await this.#exactly(2);
      if (!start) break;
      const fin = (start[0] & 0x80) !== 0;
      const opcode = start[0] & 0x0f;
      if (start[0] & 0x70) throw new Violation('Reserved bits are set');
      if (start[1] & 0x80) {
        throw new Violation('A server must not mask any frames');
      }
      let length = start[1] & 0x7f;
      if (length >= 126) {
        const more = await this.#exactly(length === 126 ? 2 : 8);
        if (!more) break;
        const view = new DataView(more.buffer, more.byteOffset, more.length);
        length = length === 126 ? view.getUint16(0)
                                : Number(view.getBigUint64(0));
      }
      if (opcode >= 8) {
        if (!fin) throw new Violation('Received a fragmented control frame');
        if (length > 125) throw new Violation('Control frame is too long');
      } else if (length + (message?.length ?? 0) > MAX_MESSAGE) {
        throw new Violation('Message is too big', 1009);
      }
      const payload = await this.#exactly(length);
      if (!payload) break;
      if (this.#closeReceived) continue;  // Nothing counts after a close.
      switch (opcode) {
        case TEXT:
        case BINARY:
          if (message) {
            throw new Violation('A new message began inside a fragmented one');
          }
          message = { text: opcode === TEXT, parts: [], length: 0,
                      decoder: new TextDecoder('utf-8', { fatal: true }) };
          // Fall through.
        case CONTINUATION:
          if (!message) {
            throw new Violation('Received a stray continuation frame');
          }
          if (message.text) decodeText(message.decoder, payload, fin);
          message.parts.push(payload);
          message.length += payload.length;
          if (!fin) break;
          if (!this.#closeSent) this.#deliver(message);
          message = null;
          break;
        case PING:
          // Not while the other way is clogged, lest pings pile up.
          if (!this.#closeSent && this.#pipe.queued < MAX_UNREAD) {
            this.#write(PONG, payload);
          }
          break;
        case PONG:
          break;
        case CLOSE:
          this.#onClose(payload);
          break;
        default:
          throw new Violation(`Unrecognized frame opcode: ${opcode}`);
      }
      if (this.#done) return;
    }
    this.#lost();
  }

  #deliver({ text, parts, length }) {
    let bytes = parts[0];
    if (parts.length > 1) {
      bytes = new Uint8Array(length);
      let at = 0;
      for (const part of parts) {
        bytes.set(part, at);
        at += part.length;
      }
    }
    this.#unread += length;
    this.#events.message(text, bytes);
  }

  #onClose(payload) {
    let code = 1005;
    let reason = '';
    if (payload.length) {
      if (payload.length === 1) {
        throw new Violation('Received a broken close frame');
      }
      code = (payload[0] << 8) | payload[1];
      if (!validCode(code)) {
        throw new Violation('Received a broken close frame containing an ' +
                            'invalid close code');
      }
      reason = decodeText(new TextDecoder('utf-8', { fatal: true }),
                          payload.subarray(2), true);
    }
    this.#closeReceived = { code, reason };
    clearTimeout(this.#timer);
    if (!this.#closeSent) {  // The server began it.
      this.#events.closing();
      this.#sendClose(code, '');
    }
    this.#timer = setTimeout(() => this.#finish(true, code, reason), HANGUP_MS);
  }
}

// The engine's calls, as methods of its `host`. `engine` returns the module,
// `connect` is as above, and `wake` runs the engine's tasks.
export function webSocketHost({ engine, connect, wake }) {
  const sockets = new Map();

  // Calls an export with C strings for the strings and byte arrays.
  function call(name, ...values) {
    const module = engine();
    const pointers = [];
    const args = values.flatMap((value) => {
      if (typeof value === 'string') {
        const size = module.lengthBytesUTF8(value) + 1;
        const pointer = module._malloc(size);
        module.stringToUTF8(value, pointer, size);
        pointers.push(pointer);
        return [pointer];
      }
      if (value instanceof Uint8Array) {
        const pointer = module._malloc(value.length || 1);
        module.HEAPU8.set(value, pointer >>> 0);
        pointers.push(pointer);
        return [pointer, value.length];
      }
      return [value];
    });
    after(module[`_manganese_websocket_${name}`](...args), () => {
      for (const pointer of pointers) module._free(pointer);
    });
    wake();
  }

  return {
    websocketConnect(id, url, headers, protocols, key, accept) {
      const pairs = headers.split('\n').filter(Boolean).map((line) => {
        const colon = line.indexOf(':');
        return [line.slice(0, colon), line.slice(colon + 1).trim()];
      });
      const done = () => sockets.delete(id);
      sockets.set(id, new WebSocketConnection(
          connect, { url, headers: pairs, protocols, key, accept }, {
            opened: (protocol, reply) => call('open', id, protocol,
                reply.map(([n, v]) => `${n}: ${v}`).join('\n')),
            message: (text, bytes) => call('message', id, text ? 1 : 0, bytes),
            closing: () => call('closing', id),
            closed: (clean, code, reason) => {
              done();
              call('closed', id, clean ? 1 : 0, code, reason);
            },
            failed: (message, status) => {
              done();
              call('failed', id, message, status);
            },
            drained: () => call('drained', id),
          }));
    },
    websocketSend: (id, text, bytes) => sockets.get(id)?.send(text, bytes) ?? 0,
    websocketClose: (id, code, reason) => sockets.get(id)?.close(code, reason),
    websocketAbort(id) {
      sockets.get(id)?.abort();
      sockets.delete(id);
    },
    websocketConsumed: (id, bytes) => sockets.get(id)?.consumed(bytes),
  };
}
