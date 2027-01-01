// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A client for the Wisp protocol, versions 2 and 1: many TCP connections over one
// WebSocket. Version 2 adds logins. Written from the protocol's text at
// https://github.com/MercuryWorkshop/wisp-protocol.

const CONNECT = 1, DATA = 2, CONTINUE = 3, CLOSE = 4, INFO = 5;
const TCP = 1;
const PASSWORD_AUTH = 2, KEY_AUTH = 3;
// Its presence is what asks for version 2; the protocol gives it no value.
const SUBPROTOCOL = 'wisp-v2';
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
  #queued = 0;  // Bytes in #sending,
  #unread = 0;  // and in #received.
  #waiting = [];
  #reader = null;
  #ended = false;
  #error = null;

  constructor(wisp, id, credit) {
    this.#wisp = wisp;
    this.#id = id;
    this.#credit = credit;
  }

  get closed() { return this.#ended; }
  get queued() { return this.#queued; }
  get unread() { return this.#unread; }

  // Resolves once no more than `low` bytes wait to be sent, or at the end.
  drained(low) {
    if (this.#queued <= low || this.#ended) return Promise.resolve();
    return new Promise((resolve) => this.#waiting.push({ low, resolve }));
  }

  send(bytes) {
    // Small enough for relays that limit a message's size.
    for (let at = 0; at < bytes.length; at += 32768) {
      this.#sending.push(bytes.slice(at, at + 32768));
    }
    this.#queued += bytes.length;
    this.#flush();
  }

  #flush() {
    while (this.#credit > 0 && this.#sending.length && !this.#ended) {
      --this.#credit;
      const part = this.#sending.shift();
      this.#queued -= part.length;
      this.#wisp.write(packet(DATA, this.#id, part));
    }
    this.#waiting = this.#waiting.filter(({ low, resolve }) =>
        this.#queued > low && !this.#ended || resolve());
  }

  // The next bytes, or null at the end.
  async read() {
    if (this.#received.length) {
      const bytes = this.#received.shift();
      this.#unread -= bytes.length;
      return bytes;
    }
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
      this.#unread += bytes.length;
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
    for (const { resolve } of this.#waiting.splice(0)) resolve();
  }
}

// An entry of an INFO packet.
function extension(id, payload) {
  const bytes = new Uint8Array(5 + payload.length);
  bytes[0] = id;
  new DataView(bytes.buffer).setUint32(1, payload.length, true);
  bytes.set(payload, 5);
  return bytes;
}

// wisp-js 0.5.5 also wants the password's length, which the protocol does not
// have; `withLength` is for it.
function passwordLogin(user, password, withLength) {
  const name = new TextEncoder().encode(user);
  if (name.length > 255) throw new Error('the user name is too long');
  const secret = new TextEncoder().encode(password);
  const start = withLength ? 3 : 1;
  const payload = new Uint8Array(start + name.length + secret.length);
  payload[0] = name.length;
  if (withLength) new DataView(payload.buffer).setUint16(1, secret.length, true);
  payload.set(name, start);
  payload.set(secret, start + name.length);
  return extension(PASSWORD_AUTH, payload);
}

// The extensions in a server's INFO packet, by id.
function readExtensions(view) {
  const found = new Map();
  for (let at = 7; at + 5 <= view.byteLength;) {
    const length = view.getUint32(at + 1, true);
    if (at + 5 + length > view.byteLength) break;
    found.set(view.getUint8(at),
              new Uint8Array(view.buffer, view.byteOffset + at + 5, length));
    at += 5 + length;
  }
  return found;
}

// A relay that answered but would not have us. `login` if the name and password
// are why, and `rejected` if it has seen them.
export class Refused extends Error {
  constructor(message, { login = false, rejected = false } = {}) {
    super(message);
    this.login = login;
    this.rejected = rejected;
  }
}

export class Wisp {
  #relay;
  #version = 2;  // 1 once the relay has turned out not to know 2.
  #loginWithLength = false;
  #socket = null;
  #ready = null;
  #credit = 0;
  #streams = new Map();
  #nextId = 1;

  // `relay` is { url, user, password }; the last two may be missing.
  constructor(relay) { this.#relay = relay; }

  // Connects to the relay, unless that is done.
  ready() {
    return this.#ready ??= this.#connect().catch((error) => {
      this.#ready = null;  // The next request tries again.
      throw error;
    });
  }

  async #connect() {
    if (this.#version === 2) {
      try {
        return await this.#open();
      } catch (error) {
        // Asking for version 2 takes a WebSocket subprotocol, and a browser
        // drops the connection if the server does not take it up.
        if (error.rejected) {
          this.#loginWithLength = !this.#loginWithLength;
          try {
            return await this.#open();
          } catch (again) {
            this.#loginWithLength = !this.#loginWithLength;
            throw again.rejected ? error : again;
          }
        }
        if (error instanceof Refused) throw error;
        this.#version = 1;
        try {
          return await this.#open();
        } catch (error) {
          this.#version = 2;  // That was not it, so nothing was learned.
          throw error;
        }
      }
    }
    return this.#open();
  }

  #open() {
    const { url, user = '', password = '' } = this.#relay;
    const hasLogin = Boolean(user || password);
    this.#credit = 0;
    return new Promise((resolve, reject) => {
      const socket = this.#socket =
          this.#version === 2 ? new WebSocket(url, SUBPROTOCOL)
                              : new WebSocket(url);
      socket.binaryType = 'arraybuffer';
      const fail = (error) => {
        clearTimeout(timer);
        reject(error);
        socket.onclose = socket.onmessage = null;
        socket.close();
        if (this.#socket !== socket) return;
        this.#socket = null;
        // While connecting, another attempt may follow; ready() clears it then.
        if (this.#credit) this.#ready = null;
        for (const stream of [...this.#streams.values()]) stream.end(error);
      };
      let greeted = false;  // The relay's INFO has come: this is version 2.
      const lost = () => fail(greeted && hasLogin && !this.#credit
          // Some servers hang up on a wrong password without a word.
          ? new Refused('The relay did not accept that name and password.',
                        { login: true, rejected: true })
          : new Error('the relay cannot be reached'));
      const timer = setTimeout(lost, 15000);
      socket.onclose = lost;
      socket.onmessage = ({ data }) => {
        if (typeof data === 'string' || data.byteLength < 5) return;
        const view = new DataView(data);
        const id = view.getUint32(1, true);
        const stream = this.#streams.get(id);
        switch (view.getUint8(0)) {
          case INFO: {
            if (greeted || id !== 0) return;
            greeted = true;
            const offered = readExtensions(view);
            const takesPassword = offered.has(PASSWORD_AUTH);
            const needs = (auth) => offered.get(auth)?.[0] === 1;
            if (hasLogin && !takesPassword) {
              return fail(new Refused('The relay takes no password. Leave the ' +
                                      'name and password empty.', { login: true }));
            }
            if (!hasLogin && needs(PASSWORD_AUTH)) {
              return fail(new Refused('The relay asks for a name and password.',
                                      { login: true }));
            }
            if (!hasLogin && needs(KEY_AUTH)) {
              return fail(new Refused('The relay asks for a key, which ' +
                                      'manganese cannot give yet.'));
            }
            const login = hasLogin ? passwordLogin(
                user, password, this.#loginWithLength)
                                   : new Uint8Array();
            const info = new Uint8Array(2 + login.length);
            info.set([2, 1]);  // The version of the protocol.
            info.set(login, 2);
            socket.send(packet(INFO, 0, info));
            break;
          }
          case DATA:
            stream?.receive(new Uint8Array(data, 5));
            break;
          case CONTINUE: {
            if (data.byteLength < 9) return;
            const credit = view.getUint32(5, true);
            if (id !== 0) return stream?.grant(credit);
            if (hasLogin && !greeted) {
              return fail(new Refused('The relay knows only version 1 of Wisp, ' +
                  'which has no passwords. Leave the name and password empty.',
                  { login: true }));
            }
            clearTimeout(timer);
            this.#credit = credit;
            resolve();
            break;
          }
          case CLOSE: {
            const reason = data.byteLength > 5 ? view.getUint8(5) : 1;
            if (id === 0) {
              return fail(hasLogin && greeted
                  ? new Refused('The relay did not accept that name and password.',
                                { login: true, rejected: true })
                  : new Refused('The relay refused the connection.'));
            }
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
