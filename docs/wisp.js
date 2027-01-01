// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A client for version 1 of the Wisp protocol: many TCP connections over one
// WebSocket. Written from https://github.com/MercuryWorkshop/wisp-protocol.

const CONNECT = 1, DATA = 2, CONTINUE = 3, CLOSE = 4;
const TCP = 1;
const REASONS = {
  0x41: 'the relay refused the address', 0x42: 'the host was not found',
  0x43: 'the connection timed out', 0x44: 'the connection was refused',
  0x47: 'the connection timed out', 0x48: 'the relay blocks this address',
  0x49: 'the relay limits this connection',
};

function packet(type, id, payload = new Uint8Array()) {
  const bytes = new Uint8Array(5 + payload.length);
  bytes[0] = type;
  new DataView(bytes.buffer).setUint32(1, id, true);
  bytes.set(payload, 5);
  return bytes;
}

class Stream {
  #wisp;
  #id;
  #credit;  // Packets the relay will still take.
  #sending = [];
  #received = [];
  #reader = null;
  #ended = false;
  #error = null;

  constructor(wisp, id, credit) {
    this.#wisp = wisp;
    this.#id = id;
    this.#credit = credit;
  }

  get closed() { return this.#ended; }

  send(bytes) {
    // Small enough for relays that limit a message's size.
    for (let at = 0; at < bytes.length; at += 32768) {
      this.#sending.push(bytes.slice(at, at + 32768));
    }
    this.#flush();
  }

  #flush() {
    while (this.#credit > 0 && this.#sending.length && !this.#ended) {
      --this.#credit;
      this.#wisp.write(packet(DATA, this.#id, this.#sending.shift()));
    }
  }

  // The next bytes, or null at the end.
  async read() {
    if (this.#received.length) return this.#received.shift();
    if (this.#error) throw this.#error;
    if (this.#ended) return null;
    return new Promise((resolve, reject) => {
      this.#reader = { resolve, reject };
    });
  }

  close() {
    if (this.#ended) return;
    this.#wisp.write(packet(CLOSE, this.#id, new Uint8Array([2])));
    this.end(new Error('closed'));
  }

  // From the relay.
  receive(bytes) {
    if (this.#reader) {
      this.#reader.resolve(bytes);
      this.#reader = null;
    } else {
      this.#received.push(bytes);
    }
  }

  grant(credit) {
    this.#credit = credit;
    this.#flush();
  }

  end(error) {
    if (this.#ended) return;
    this.#ended = true;
    this.#error = error;
    this.#wisp.forget(this.#id);
    if (error) this.#reader?.reject(error);
    else this.#reader?.resolve(null);
    this.#reader = null;
  }
}

export class Wisp {
  #url;
  #socket = null;
  #ready = null;
  #credit = 0;
  #streams = new Map();
  #nextId = 1;

  constructor(url) { this.#url = url; }

  // Connects to the relay, unless that is done. It says hello first.
  ready() {
    return this.#ready ??= new Promise((resolve, reject) => {
      const socket = this.#socket = new WebSocket(this.#url);
      socket.binaryType = 'arraybuffer';
      const fail = () => {
        clearTimeout(timer);
        const error = new Error('the relay cannot be reached');
        reject(error);
        if (this.#socket !== socket) return;
        this.#socket = this.#ready = null;  // The next request tries again.
        for (const stream of [...this.#streams.values()]) stream.end(error);
      };
      const timer = setTimeout(() => { socket.close(); fail(); }, 15000);
      socket.onclose = fail;
      socket.onmessage = ({ data }) => {
        if (typeof data === 'string' || data.byteLength < 5) return;
        const view = new DataView(data);
        const id = view.getUint32(1, true);
        const stream = this.#streams.get(id);
        switch (view.getUint8(0)) {
          case DATA:
            stream?.receive(new Uint8Array(data, 5));
            break;
          case CONTINUE: {
            const credit = view.getUint32(5, true);
            if (id !== 0) return stream?.grant(credit);
            clearTimeout(timer);
            this.#credit = credit;
            resolve();
            break;
          }
          case CLOSE: {
            const reason = data.byteLength > 5 ? view.getUint8(5) : 1;
            // Servers give any of these for an ordinary end of a connection.
            stream?.end(reason <= 2 ? null : new Error(
                REASONS[reason] ?? 'the connection was lost'));
            break;
          }
        }
      };
    });
  }

  close() { this.#socket?.close(); }

  async open(host, port) {
    await this.ready();
    const id = this.#nextId++;
    const name = new TextEncoder().encode(host);
    const payload = new Uint8Array(3 + name.length);
    payload[0] = TCP;
    new DataView(payload.buffer).setUint16(1, port, true);
    payload.set(name, 3);
    const stream = new Stream(this, id, this.#credit);
    this.#streams.set(id, stream);
    this.write(packet(CONNECT, id, payload));
    return stream;
  }

  write(bytes) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(bytes);
  }

  forget(id) { this.#streams.delete(id); }
}
