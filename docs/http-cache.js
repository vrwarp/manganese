// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Keeps what sites send, for as long as they allow (RFC 9111), so that it need
// not be sent again. Each site whose page is open has copies of its own: none
// can find out from how quickly a file comes that another has used it.

const NAME = 'manganese-http';
const ALL = 300 * 2 ** 20;  // Bytes, of bodies. The least recently used go first.
export const LARGEST = 32 * 2 ** 20;  // That is kept.
const IN_MEMORY = 48 * 2 ** 20;
// Kept if nothing says how long they last, and if something does.
const LASTING = new Set([200, 203, 301, 308]);
const EXPLICIT = new Set([200, 203, 204, 301, 302, 307, 308, 404, 410]);

const valueOf = (headers, name) => {
  const values = headers.filter(([n]) => n.toLowerCase() === name)
      .map(([, value]) => value);
  return values.length ? values.join(', ') : undefined;
};

// A Cache-Control header's directives.
function directives(text = '') {
  const found = new Map();
  for (const [, name, quoted, plain] of
       text.matchAll(/([\w-]+)(?:\s*=\s*(?:"([^"]*)"|([^\s,]*)))?/g)) {
    found.set(name.toLowerCase(), quoted ?? plain ?? '');
  }
  return found;
}
const seconds = (text) => (/^\d+$/.test(text ?? '') ? Number(text) : undefined);

// For how long a response is fresh, in milliseconds from when it was made.
function lifetime(status, headers) {
  const control = directives(valueOf(headers, 'cache-control'));
  if (control.has('no-cache')) return 0;
  const age = seconds(control.get('max-age'));
  if (age !== undefined) return age * 1000;
  const date = Date.parse(valueOf(headers, 'date') ?? '') || Date.now();
  const expires = valueOf(headers, 'expires');
  if (expires !== undefined) return Math.max(0, (Date.parse(expires) || 0) - date);
  // It does not say: a tenth of how long it has been as it is.
  const modified = Date.parse(valueOf(headers, 'last-modified') ?? '');
  return LASTING.has(status) && modified ? Math.max(0, (date - modified) / 10) : 0;
}

export function mayKeep(status, headers) {
  const control = directives(valueOf(headers, 'cache-control'));
  if (control.has('no-store') || valueOf(headers, 'vary')?.includes('*')) return false;
  if (control.has('max-age') || valueOf(headers, 'expires') !== undefined) {
    return EXPLICIT.has(status);
  }
  return LASTING.has(status) && (valueOf(headers, 'etag') !== undefined ||
                                 valueOf(headers, 'last-modified') !== undefined);
}

// Was to come from here or not at all.
export class NotKept extends Error {}

const promised = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// A number for each body that is kept, by which V8's bytecode for it is known. It
// passes for a time, in milliseconds.
let lastNumber = 0;
export const newNumber = () =>
    (lastNumber = Math.max(lastNumber + 1, Date.now()));
const codeKey = (key) => `${key} code`;

export class HttpCache {
  #entries = new Map();  // By key, the least recently used first. No bodies.
  #bodies = new Map();   // Those in memory, in the same order.
  #size = 0;
  #inMemory = 0;
  #numbers = new Map();   // Of those with one, to their keys.
  #underWay = new Map();  // Key to a promise, of a request that may be kept.
  #database = null;
  #ready;

  constructor() {
    this.#ready = this.#open().catch((error) => {
      console.warn(`Files are not kept: ${error.message}`);
    });
  }

  async #open() {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('entries');
      request.result.createObjectStore('bodies');
    };
    const database = await promised(request);
    const store = database.transaction('entries').objectStore('entries');
    const [keys, entries] = await Promise.all(
        [promised(store.getAllKeys()), promised(store.getAll())]);
    const all = entries.map((entry, i) => [keys[i], entry])
        .sort(([, a], [, b]) => a.used - b.used);
    for (const [key, entry] of all) {
      this.#entries.set(key, entry);
      this.#size += entry.size + (entry.code ?? 0);
      if (entry.number) this.#numbers.set(entry.number, key);
    }
    // Another window may want to delete it.
    database.onversionchange = () => {
      database.close();
      this.#database = null;
    };
    this.#database = database;
  }

  // What to do about a GET. `mode` is its cache mode, as fetch() has them:
  //   null        nothing is kept of it
  //   { entry }   that is the answer, and read(entry) has its body
  //   { headers, old, settle }   ask, with these headers too. Then settle() has
  //               to be called, with { status, headers, body }, or with nothing
  //               as soon as it is known that the answer will not be kept. Status
  //               304 means that `old` still holds.
  async plan(site, url, headers, mode) {
    if (mode === 'no-store' ||
        headers.some(([name]) => /^(range|if-|authorization$)/i.test(name))) {
      return null;
    }
    await this.#ready;
    const asked = directives(valueOf(headers, 'cache-control'));
    if (asked.has('no-store')) return null;
    if (asked.has('no-cache') || valueOf(headers, 'pragma') === 'no-cache') {
      mode = 'reload';
    } else if (seconds(asked.get('max-age')) === 0) {
      mode = 'no-cache';
    }
    const key = `${site} ${url.replace(/#.*/, '')}`;
    // The same may be on its way. What comes of it is an answer to this too.
    while (mode !== 'reload' && this.#underWay.has(key)) {
      if (!await this.#underWay.get(key)) break;
    }
    let entry = mode === 'reload' ? undefined : this.#entries.get(key);
    if (entry && Object.entries(entry.vary).some(
        ([name, value]) => (valueOf(headers, name) ?? null) !== value)) {
      entry = undefined;
    }
    if (entry) {
      const fresh = Date.now() - entry.made < entry.life;
      // What never changes need not be asked about, even in a reload.
      if (mode === 'force-cache' || mode === 'only-if-cached' ||
          (fresh && (mode !== 'no-cache' || entry.immutable))) {
        this.#touch(key, entry);
        return { entry: { key, ...entry } };
      }
    } else if (mode === 'only-if-cached') {
      throw new NotKept();
    }
    let done;
    const mine = new Promise((resolve) => { done = resolve; });
    if (!this.#underWay.has(key)) this.#underWay.set(key, mine);
    const conditions = [];
    if (entry?.etag) {
      conditions.push(['If-None-Match', entry.etag]);
    } else if (entry?.modified) {
      conditions.push(['If-Modified-Since', entry.modified]);
    }
    let settled = false;
    return {
      old: conditions.length ? { key, ...entry } : null,
      headers: conditions,
      settle: (reply) => {
        if (settled) return;
        settled = true;
        let kept = false;
        try {
          kept = !!reply && this.#keep(key, headers, reply, entry);
        } finally {
          if (this.#underWay.get(key) === mine) this.#underWay.delete(key);
          done(kept);
        }
      },
    };
  }

  // Returns whether `reply` is kept now.
  #keep(key, asked, { status, headers, body, number }, old) {
    const renewed = status === 304 && !!old;
    if (renewed) {
      const names = new Set(headers.map(([n]) => n.toLowerCase())
          .filter((n) => !/^(content-|transfer-encoding|connection)/.test(n)));
      headers = [...old.headers.filter(([n]) => !names.has(n.toLowerCase())),
                 ...headers.filter(([n]) => names.has(n.toLowerCase()))];
      status = old.status;
    } else if (!body || body.length > LARGEST) {
      return false;
    }
    headers = headers.filter(([name]) => !/^set-cookie2?$/i.test(name));
    if (!mayKeep(status, headers)) {
      this.#drop(key);
      return false;
    }
    const entry = {
      status, headers, used: Date.now(),
      size: renewed ? old.size : body.length,
      number: renewed ? old.number : number,
      code: renewed ? old.code : 0,  // Its size, of V8's bytecode.
      made: Date.now() - (seconds(valueOf(headers, 'age')) ?? 0) * 1000,
      life: lifetime(status, headers),
      immutable: directives(valueOf(headers, 'cache-control')).has('immutable'),
      etag: valueOf(headers, 'etag'), modified: valueOf(headers, 'last-modified'),
      vary: Object.fromEntries((valueOf(headers, 'vary') ?? '').split(',')
          .map((name) => name.trim().toLowerCase())
          // This browser always asks for the same encodings.
          .filter((name) => name && name !== 'accept-encoding')
          .map((name) => [name, valueOf(asked, name) ?? null])),
    };
    if (renewed) {
      this.#entries.delete(key);  // To be the newest.
    } else {
      this.#drop(key);
      this.#size += entry.size;
      if (number) this.#numbers.set(number, key);
      this.#remember(key, body);
    }
    this.#entries.set(key, entry);
    this.#write((entries, bodies) => {
      entries.put(entry, key);
      if (!renewed) bodies.put(body, key);
    });
    for (const [oldest] of this.#entries) {
      if (this.#size <= ALL) break;
      this.#drop(oldest);
    }
    return true;
  }

  // An entry's body, or null if it has gone in the meantime.
  async read({ key }) {
    let body = this.#bodies.get(key);
    if (body) {
      this.#bodies.delete(key);  // To be the newest.
      this.#bodies.set(key, body);
      return body;
    }
    try {
      body = await promised(this.#database.transaction('bodies')
          .objectStore('bodies').get(key));
    } catch {}
    if (!body) {
      this.#drop(key);
      return null;
    }
    this.#remember(key, body);
    return body;
  }

  // For a script: what V8 made of it, if that is known.
  async readCode({ key, code }) {
    if (!code) return null;
    try {
      return await promised(this.#database.transaction('bodies')
          .objectStore('bodies').get(codeKey(key))) ?? null;
    } catch {
      return null;
    }
  }
  keepCode(number, code) {
    const key = this.#numbers.get(number);
    const entry = this.#entries.get(key);
    if (!entry || code.length > LARGEST) return;
    this.#size += code.length - (entry.code ?? 0);
    entry.code = code.length;
    this.#write((entries, bodies) => {
      entries.put(entry, key);
      bodies.put(code, codeKey(key));
    });
  }

  #remember(key, body) {
    if (body.length > IN_MEMORY / 8 || this.#bodies.has(key)) return;
    this.#bodies.set(key, body);
    this.#inMemory += body.length;
    for (const [oldest] of this.#bodies) {
      if (this.#inMemory <= IN_MEMORY) break;
      this.#forget(oldest);
    }
  }
  #forget(key) {
    this.#inMemory -= this.#bodies.get(key)?.length ?? 0;
    this.#bodies.delete(key);
  }

  #touch(key, entry) {
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    // The time is only for the order at the next start: roughly is enough.
    if (Date.now() - entry.used < 60 * 60 * 1000) return;
    entry.used = Date.now();
    this.#write((entries) => entries.put(entry, key));
  }
  #drop(key) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#numbers.delete(entry.number);
    this.#size -= entry.size + (entry.code ?? 0);
    this.#forget(key);
    this.#write((entries, bodies) => {
      entries.delete(key);
      bodies.delete(key);
      if (entry.code) bodies.delete(codeKey(key));
    });
  }
  #write(work) {
    try {
      const transaction = this.#database?.transaction(
          ['entries', 'bodies'], 'readwrite', { durability: 'relaxed' });
      if (!transaction) return;
      // There may be no room. What is in memory is still good.
      transaction.onerror = (event) => event.preventDefault();
      work(transaction.objectStore('entries'), transaction.objectStore('bodies'));
    } catch {}
  }

  async clear() {
    await this.#ready;
    this.#entries.clear();
    this.#bodies.clear();
    this.#numbers.clear();
    this.#size = this.#inMemory = 0;
    this.#write((entries, bodies) => {
      entries.clear();
      bodies.clear();
    });
  }
}
