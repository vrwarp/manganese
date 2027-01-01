// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The browser's side of the pages' indexedDB (see indexed_db.cc in the engine),
// kept in this browser's own IndexedDB.
//
// All sites share this page's origin, so each site's databases are named
// "site:<origin>\n<name>". The origin comes from the engine, and a serialized
// origin cannot hold a line feed.
//
// A page's database is one database here, with the same version. Its object
// stores are "s<id>" with indexes "<id>", and "meta" describes them all. A
// record is { v: the serialized value, b: its blobs, x: { i<index id>: key } }.
// So transactions, their order, rollback, unique indexes, key order and key
// generators are all this browser's own.
//
// A transaction here commits as soon as it has no request, but a page's next
// request arrives in a later task. So while a page's transaction is open, this
// one always has a request of its own waiting (spin), and the page's requests
// are made when it succeeds. That is only for as long as the engine takes to
// answer: a transaction left without requests is committed by Blink at once.

const PREFIX = 'site:';
const DIRECTIONS = ['next', 'nextunique', 'prev', 'prevunique'];
const DURABILITY = ['default', 'strict', 'relaxed'];
const NEXT = 0, PREV = 2;
const ADD_ONLY = 1;
// DOMException codes, as blink.mojom.IDBException.
const CODES = { AbortError: 20, QuotaExceededError: 22, TimeoutError: 23,
                UnknownError: 28, ConstraintError: 29, DataError: 30,
                VersionError: 33 };
// Events for the engine.
const REPLY = 0, UPGRADE = 1, OPENED = 2, DELETED = 3, FAILED = 4, BLOCKED = 5,
      VERSION_CHANGE = 6, COMPLETE = 7, ABORT = 8, CLOSED = 9, ABORTED = 10;
// Requests of the page's own that never come: give up rather than spin on.
const MAX_IDLE_SPINS = 1000000;
// How long another window has to close its connection before "blocked".
const BLOCKED_AFTER = 300;

const codeOf = (error) => CODES[error?.name] ?? CODES.UnknownError;
const messageOf = (error) => error?.message || 'The operation failed.';

// Messages, both ways, are one value: null, boolean, number, string (in UTF-16,
// so that any string survives), bytes, array or Date. These are exactly the
// kinds of IndexedDB's keys, plus null and boolean.
function decode(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 0;
  const length = () => {
    const n = view.getUint32(at, true);
    at += 4;
    return n;
  };
  const double = () => {
    const n = view.getFloat64(at, true);
    at += 8;
    return n;
  };
  const value = () => {
    switch (data[at++]) {
      case 0: return null;
      case 1: return false;
      case 2: return true;
      case 3: return double();
      case 4: {
        const n = length();
        const units = new Uint16Array(data.slice(at, at += 2 * n).buffer);
        let text = '';
        for (let i = 0; i < n; i += 8192) {
          text += String.fromCharCode.apply(null, units.subarray(i, i + 8192));
        }
        return text;
      }
      // A copy of its own: storing a view stores all of its buffer.
      case 5: {
        const n = length();
        return data.slice(at, at += n);
      }
      case 6: {
        const array = new Array(length());
        for (let i = 0; i < array.length; ++i) array[i] = value();
        return array;
      }
      case 7: return new Date(double());
      default: throw new Error('indexedDB: bad message');
    }
  };
  return value();
}

function encode(message) {
  let data = new Uint8Array(256);
  let view = new DataView(data.buffer);
  let at = 0;
  const room = (n) => {
    if (at + n <= data.length) return;
    const larger = new Uint8Array(Math.max(at + n, 2 * data.length));
    larger.set(data);
    data = larger;
    view = new DataView(data.buffer);
  };
  const tag = (t, n) => {
    room(1 + n);
    data[at++] = t;
  };
  const length = (n) => {
    view.setUint32(at, n, true);
    at += 4;
  };
  const double = (t, n) => {
    tag(t, 8);
    view.setFloat64(at, n, true);
    at += 8;
  };
  const value = (v) => {
    if (v === null || v === undefined) {
      tag(0, 0);
    } else if (typeof v === 'boolean') {
      tag(v ? 2 : 1, 0);
    } else if (typeof v === 'number') {
      double(3, v);
    } else if (typeof v === 'string') {
      tag(4, 4 + 2 * v.length);
      length(v.length);
      for (let i = 0; i < v.length; ++i, at += 2) {
        view.setUint16(at, v.charCodeAt(i), true);
      }
    } else if (Array.isArray(v)) {
      tag(6, 4);
      length(v.length);
      v.forEach(value);
    } else if (v instanceof Date) {
      double(7, v.getTime());
    } else {
      const bytes = ArrayBuffer.isView(v)
          ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
          : new Uint8Array(v);
      tag(5, 4 + bytes.length);
      length(bytes.length);
      data.set(bytes, at);
      at += bytes.length;
    }
  };
  value(message);
  return data.subarray(0, at);
}

// Database names, as this browser keeps them. Lone surrogates and NUL are
// escaped: not every backing store keeps them.
const escapeName = (name) => name.replace(/[\\\0\uD800-\uDFFF]/gu,
    (c) => '\\' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const unescapeName = (name) => name.replace(/\\([0-9a-f]{4})/g,
    (_, hex) => String.fromCharCode(parseInt(hex, 16)));
const prefixOf = (origin) => `${PREFIX}${origin}\n`;

const rangeOf = ([lower, upper, lowerOpen, upperOpen]) => {
  if (lower !== null && upper !== null) {
    return IDBKeyRange.bound(lower, upper, lowerOpen, upperOpen);
  }
  if (lower !== null) return IDBKeyRange.lowerBound(lower, lowerOpen);
  if (upper !== null) return IDBKeyRange.upperBound(upper, upperOpen);
  return undefined;
};

const valueOf = (record) => [record.v, record.b ?? []];

// A store's metadata says whether values lack their key, for the engine to add.
function returnValue(store, record, primaryKey) {
  const injected = store.autoIncrement && store.keyPath !== null;
  return [valueOf(record), injected ? primaryKey : null,
          injected ? store.keyPath : null];
}

// One transaction of a page, and this browser's one behind it.
class Transaction {
  constructor(connection, id, native, keepStore) {
    this.connection = connection;
    this.id = id;
    this.native = native;
    this.keepStore = keepStore;
    this.queue = [];
    this.deferred = [];  // Waiting for an index to be filled.
    this.populating = 0;
    this.running = 0;  // Operations with requests not yet answered.
    this.solo = false;  // One of them needs to be the only one.
    this.replies = new Set();  // Requests the page waits for.
    this.errors = 0;  // Errors it has been sent.
    this.committing = false;
    this.finished = false;
    this.idle = 0;
    native.oncomplete = () => this.end(null);
    native.onabort = () => this.end(native.error);
    this.spin();
  }

  get idb() { return this.connection.idb; }

  end(error, aborted = !!error) {
    if (this.finished) return;
    this.finished = true;
    this.queue = this.deferred = [];
    const { connection, idb } = this;
    connection.transactions.delete(this.id);
    if (aborted || this.aborted) {
      idb.emit([ABORT, connection.id, this.id,
                error ? codeOf(error) : this.code ?? CODES.AbortError,
                error ? messageOf(error) : 'The transaction was aborted.']);
    } else {
      idb.emit([COMPLETE, connection.id, this.id]);
    }
    // After the abort, which makes the engine ignore these.
    for (const rid of this.replies) idb.emit([ABORTED, rid]);
    this.replies.clear();
    connection.closeIfDone();
  }

  // `onabort` is also the end of a transaction that has no error.
  abort(code) {
    if (this.finished) return;
    this.aborted = true;
    this.code = code;
    try {
      this.native.abort();
    } catch (error) {
      this.end(error, true);
    }
  }

  spin() {
    let request;
    try {
      request = this.native.objectStore(this.keepStore).get(-Infinity);
    } catch (error) {
      // Requests are over: the transaction is ending.
      return;
    }
    request.onsuccess = () => {
      if (this.finished || this.committing) return;
      if (!this.queue.length && !this.running) {
        if (++this.idle > MAX_IDLE_SPINS) return this.abort();
      }
      this.pump();
      if (!this.committing) this.spin();
    };
  }

  // Queues one operation. `run(done)` makes its requests, and calls `done` when
  // it will make no more. It is only called while the transaction is active.
  push(run, { solo = false, preemptive = false, rid } = {}) {
    if (rid !== undefined) {
      if (this.finished) return this.idb.emit([ABORTED, rid]);
      this.replies.add(rid);
    }
    if (this.finished) return;
    const waits = this.populating > 0 && !preemptive;
    (waits ? this.deferred : this.queue).push({ run, solo });
    this.idle = 0;
  }

  indexFilled() {
    if (--this.populating > 0) return;
    this.queue.push(...this.deferred);
    this.deferred = [];
  }

  pump() {
    if (this.pumping) return;
    this.pumping = true;
    while (this.queue.length && !this.solo && !this.finished &&
           !this.committing) {
      let { run, solo } = this.queue[0];
      // Some only know once the operations before them have run.
      if (typeof solo === 'function') solo = solo();
      if (solo && this.running) break;
      this.queue.shift();
      ++this.running;
      this.solo = solo;
      let called = false;
      const done = () => {
        if (called) return;
        called = true;
        --this.running;
        if (solo) this.solo = false;
        this.pump();
      };
      try {
        run(done);
      } catch (error) {
        console.error(error);
        this.abort();
      }
    }
    this.pumping = false;
  }

  // Commits, unless the page has yet to hear of an error: one it may not
  // handle, after it called commit().
  commit(errorsHandled) {
    if (this.errors > errorsHandled) return this.abort(CODES.UnknownError);
    this.committing = true;
    // Without commit(), it commits for want of requests.
    this.native.commit?.();
  }

  reply(rid, payload, isError) {
    if (!this.replies.delete(rid)) return;
    if (isError) ++this.errors;
    this.idb.emit([REPLY, rid, ...payload]);
  }

  // Calls `success` with the request's result. An error is `failure`'s to
  // answer, and does not abort: the page decides that.
  watch(request, done, success, failure) {
    request.onsuccess = () => {
      success(request.result);
    };
    request.onerror = (event) => {
      if (request.error?.name === 'AbortError') return;  // end() answers.
      event.preventDefault();
      event.stopPropagation();
      failure(request.error);
      done();
    };
  }
}

// One cursor of a page. Its own is reopened where the page is when the engine
// gives up records it had fetched ahead.
class Cursor {
  constructor(transaction, source, isIndex, range, direction, keyOnly) {
    Object.assign(this, { transaction, source, isIndex, range, direction,
                          keyOnly });
    this.position = null;  // [key, primaryKey] of the record the page is at.
    this.stale = false;
    this.done = false;
    this.fetched = [];  // Positions of the records sent ahead.
  }

  open(range, then, failed) {
    const method = this.keyOnly ? 'openKeyCursor' : 'openCursor';
    this.request = this.source[method](range, DIRECTIONS[this.direction]);
    this.listen(then, failed);
  }

  listen(then, failed) {
    this.transaction.watch(this.request, failed.done, (cursor) => {
      this.cursor = cursor;
      this.done = !cursor;
      if (cursor) this.position = [cursor.key, cursor.primaryKey];
      then(cursor);
    }, failed);
  }

  record() {
    return [this.cursor.key, this.cursor.primaryKey,
            this.keyOnly ? null : valueOf(this.cursor.value)];
  }

  // Moves as `move` says: { count } or { key, primaryKey }, either maybe null.
  step(move, then, failed) {
    if (this.stale) return this.reopen(move, then, failed);
    if (this.done) return then(null);
    this.listen(then, failed);
    const { count, key, primaryKey } = move;
    if (count > 1) this.cursor.advance(count);
    else if (primaryKey != null) this.cursor.continuePrimaryKey(key, primaryKey);
    else if (key != null) this.cursor.continue(key);
    else this.cursor.continue();
  }

  // Opens after the position, and from there makes the move.
  reopen(move, then, failed) {
    this.stale = false;
    const [at, atPrimary] = this.position;
    const forward = this.direction < PREV;
    const unique = this.direction !== NEXT && this.direction !== PREV;
    const skipDuplicates = this.isIndex && !unique;
    let { lower, upper, lowerOpen, upperOpen } = this.range ?? {};
    if (forward) [lower, lowerOpen] = [at, !skipDuplicates];
    else [upper, upperOpen] = [at, !skipDuplicates];
    if (lower !== undefined && upper !== undefined) {
      const order = indexedDB.cmp(lower, upper);
      if (order > 0 || (order === 0 && (lowerOpen || upperOpen))) {
        this.done = true;
        return then(null);
      }
    }
    const range = rangeOf([lower ?? null, upper ?? null, !!lowerOpen,
                           !!upperOpen]);
    // Positive when `a` is further along than `b`.
    const order = (a, b) => indexedDB.cmp(a, b) * (forward ? 1 : -1);
    const arrived = (cursor) => {
      if (!cursor) return then(null);
      if (skipDuplicates && order(cursor.key, at) === 0 &&
          order(cursor.primaryKey, atPrimary) <= 0) {
        this.listen(arrived, failed);
        if (order(cursor.primaryKey, atPrimary) === 0) cursor.continue();
        else cursor.continuePrimaryKey(at, atPrimary);
        return;
      }
      const { count, key, primaryKey } = move;
      if (count > 1) return this.step({ count: count - 1 }, then, failed);
      if (key != null) {
        const ahead = order(cursor.key, key) ||
            (primaryKey != null ? order(cursor.primaryKey, primaryKey) : 0);
        if (ahead < 0) return this.step(move, then, failed);
      }
      then(cursor);
    };
    this.open(range, arrived, failed);
  }

  // The engine used only `used` of the records sent ahead.
  reset(used) {
    const position = used ? this.fetched[used - 1] : this.before;
    if (!position) return;
    this.position = position;
    this.stale = true;
    this.done = false;
  }
}

// A page's connection to a database, and this browser's one behind it.
class Connection {
  constructor(idb, id, database, native, meta) {
    Object.assign(this, { idb, id, database, native, meta });
    this.transactions = new Map();
    this.cursors = new Map();
    this.closing = false;
    this.notified = undefined;  // The version it was told of.
    this.version = native.version;
    native.onversionchange = (event) => {
      if (this.closing || this.notified === event.newVersion) return;
      this.versionChange(event.oldVersion, event.newVersion);
    };
    // The browser closed it: the data was cleared, or its store failed.
    native.onclose = () => this.forceClose();
    database.connections.add(this);
  }

  versionChange(oldVersion, newVersion) {
    this.notified = newVersion;
    this.idb.emit([VERSION_CHANGE, this.id, oldVersion, newVersion ?? -1]);
  }

  // The engine has let go of it. Its transactions are over, unless the page
  // has gone.
  close() {
    this.closing = true;
    for (const transaction of [...this.transactions.values()]) {
      if (!transaction.committing) transaction.abort();
    }
    this.closeIfDone();
    this.database.settle(this);
  }

  closeIfDone() {
    if (!this.closing || this.transactions.size) return;
    this.native.close();
    this.database.connections.delete(this);
    this.idb.connections.delete(this.id);
    this.cursors.clear();
    this.idb.forget(this.database);
  }

  forceClose() {
    if (this.closing) return;
    for (const transaction of [...this.transactions.values()]) {
      transaction.abort();
      transaction.end(null, true);
    }
    this.idb.emit([CLOSED, this.id]);
    this.close();
  }

  createTransaction(id, storeIds, mode, durability) {
    const names = storeIds.map((store) => `s${store}`);
    let native;
    try {
      native = this.native.transaction(
          names, mode ? 'readwrite' : 'readonly',
          { durability: DURABILITY[durability] });
    } catch (error) {
      this.idb.emit([ABORT, this.id, id, codeOf(error), messageOf(error)]);
      return;
    }
    this.transactions.set(id, new Transaction(this, id, native, names[0]));
  }
}

// The databases of one name, and the requests to open or delete them, which
// run one at a time.
class Database {
  constructor(key) {
    this.key = key;
    this.connections = new Set();
    this.requests = [];
    this.current = null;
  }

  add(request) {
    this.requests.push(request);
    this.next();
  }

  next() {
    if (this.current || !this.requests.length) return;
    this.current = this.requests.shift();
    this.current.start();
  }

  finished(request) {
    if (this.current !== request) return;
    this.current = null;
    this.next();
  }

  // A connection closed or ignored "versionchange".
  settle(connection, ignored = false) {
    this.current?.answered(connection, ignored);
  }
}

// open() or, without a version or connection, deleteDatabase().
class Request {
  constructor(idb, database, rid, options) {
    Object.assign(this, { idb, database, rid }, options);
    this.waiting = new Set();
    this.blocked = false;
    this.ignored = false;
    this.cancelled = false;
  }

  emit(message) {
    if (!this.cancelled) this.idb.emit(message);
  }

  fail(error) {
    this.emit([FAILED, this.rid, codeOf(error), messageOf(error)]);
    this.finish();
  }

  finish() {
    clearTimeout(this.timer);
    this.database.finished(this);
    this.idb.forget(this.database);
    this.idb.requests.delete(this.rid);
  }

  // First tells this window's connections, and hears from them, so that
  // "blocked" is not sent for one that then closes.
  start() {
    if (this.cancelled) return this.finish();
    const open = [...this.database.connections].filter((c) => !c.closing);
    for (const connection of open) {
      if (!this.deletion && !(this.version > connection.version)) continue;
      this.waiting.add(connection);
    }
    if (!this.waiting.size) return this.run();
    for (const connection of this.waiting) {
      connection.versionChange(connection.version,
                               this.deletion ? null : this.version);
    }
  }

  answered(connection, ignored) {
    if (!this.waiting.delete(connection)) return;
    this.ignored ||= ignored;
    if (this.waiting.size) return;
    if (this.ignored) this.sendBlocked(connection.version);
    this.run();
  }

  sendBlocked(version) {
    if (this.blocked) return;
    this.blocked = true;
    this.emit([BLOCKED, this.rid, version]);
  }

  run() {
    let request;
    try {
      request = this.deletion
          ? indexedDB.deleteDatabase(this.database.key)
          : this.version === null ? indexedDB.open(this.database.key)
          : indexedDB.open(this.database.key, this.version);
    } catch (error) {
      return this.fail(error);
    }
    request.onblocked = ({ oldVersion }) => {
      this.timer = setTimeout(() => this.sendBlocked(oldVersion),
                              BLOCKED_AFTER);
    };
    request.onerror = (event) => {
      event.preventDefault();
      this.fail(request.error);
    };
    if (this.deletion) {
      request.onsuccess = ({ oldVersion }) => {
        this.emit([DELETED, this.rid, oldVersion]);
        this.finish();
      };
    } else {
      request.onupgradeneeded = (event) => this.upgrade(request, event);
      request.onsuccess = () => this.opened(request.result);
    }
  }

  upgrade(request, { oldVersion }) {
    clearTimeout(this.timer);
    const native = request.result;
    const transaction = request.transaction;
    if (this.cancelled) return transaction.abort();
    if (!oldVersion) {
      native.createObjectStore('meta').put({ maxStoreId: 0, stores: [] }, 0);
    }
    const connection = new Connection(this.idb, this.connectionId,
                                      this.database, native, null);
    this.connection = connection;
    this.idb.connections.set(connection.id, connection);
    const ours = new Transaction(connection, this.transactionId, transaction,
                                 'meta');
    connection.transactions.set(ours.id, ours);
    // Run by the first spin, before any request of the page's.
    ours.push((done) => {
      const get = transaction.objectStore('meta').get(0);
      get.onsuccess = () => {
        connection.meta = get.result;
        this.emit([UPGRADE, this.rid, oldVersion, this.describe(connection)]);
        done();
      };
    }, { solo: true });
  }

  opened(native) {
    if (this.connection) {
      const connection = this.connection;
      if (connection.closing) {
        return this.fail(new DOMException('The connection was closed.',
                                          'AbortError'));
      }
      this.emit([OPENED, this.rid, this.describe(connection)]);
      return this.finish();
    }
    if (this.cancelled) {
      native.close();
      return this.finish();
    }
    const connection = new Connection(this.idb, this.connectionId,
                                      this.database, native, null);
    this.connection = connection;
    this.idb.connections.set(connection.id, connection);
    let get;
    try {
      get = native.transaction('meta').objectStore('meta').get(0);
    } catch (error) {
      connection.close();
      return this.fail(error);
    }
    get.onsuccess = () => {
      connection.meta = get.result;
      this.emit([OPENED, this.rid, this.describe(connection)]);
      this.finish();
    };
    get.onerror = () => {
      connection.close();
      this.fail(get.error);
    };
  }

  describe({ meta, version }) {
    return [this.name, version, meta.maxStoreId, meta.stores.map((s) => [
      s.id, s.name, s.keyPath, s.autoIncrement, s.maxIndexId,
      s.indexes.map((i) => [i.id, i.name, i.keyPath, i.unique, i.multiEntry]),
    ])];
  }
}

async function list(origin) {
  const prefix = prefixOf(origin);
  return (await indexedDB.databases())
      .filter((d) => d.name.startsWith(prefix))
      .map((d) => [unescapeName(d.name.slice(prefix.length)), d.version]);
}

// Deletes every database of one site. May be called from anywhere on this page's
// origin: open connections hear "versionchange", and each database goes when
// they have closed.
export async function deleteOriginData(origin) {
  await Promise.all((await list(origin)).map(([name]) =>
      new Promise((resolve, reject) => {
        const request =
            indexedDB.deleteDatabase(prefixOf(origin) + escapeName(name));
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
      })));
}

// `send` takes one encoded event to the engine.
export function createIndexedDb(send) {
  const databases = new Map();  // By this browser's name for them.
  const idb = {
    connections: new Map(),
    requests: new Map(),
    // Later, as the engine may be calling.
    emit(message) {
      queueMicrotask(() => send(encode(message)));
    },
    forget(database) {
      if (!database.current && !database.requests.length &&
          !database.connections.size) {
        databases.delete(database.key);
      }
    },
  };
  const databaseFor = (origin, name) => {
    const key = prefixOf(origin) + escapeName(name);
    let database = databases.get(key);
    if (!database) databases.set(key, database = new Database(key));
    return database;
  };

  // For operations on a connection's transaction.
  function transactionOf(connectionId, id, rid) {
    const transaction =
        idb.connections.get(connectionId)?.transactions.get(id);
    if (!transaction && rid !== undefined) idb.emit([ABORTED, rid]);
    return transaction;
  }

  const storeOf = (connection, id) =>
      connection.meta.stores.find((s) => s.id === id);
  const nativeStore = (transaction, id) =>
      transaction.native.objectStore(`s${id}`);
  const source = (transaction, storeId, indexId) => {
    const store = nativeStore(transaction, storeId);
    return indexId < 0 ? store : store.index(`${indexId}`);
  };

  // Changes to the schema, which only a "versionchange" transaction makes.
  function changeSchema(connectionId, transactionId, change) {
    const transaction = transactionOf(connectionId, transactionId);
    transaction?.push((done) => {
      const { connection } = transaction;
      change(connection.meta, transaction);
      transaction.native.objectStore('meta').put(connection.meta, 0);
      done();
    }, { solo: true, preemptive: true });
  }

  // For operations that answer `rid`. `run(transaction, done)` may throw.
  function request(connectionId, transactionId, rid, failure, run, options) {
    const transaction = transactionOf(connectionId, transactionId, rid);
    transaction?.push((done) => {
      const fail = (error) => {
        transaction.reply(rid, failure(codeOf(error), messageOf(error)), true);
        done();
      };
      fail.done = done;
      try {
        run(transaction, done, fail);
      } catch (error) {
        fail(error);
      }
    }, { ...options, rid });
  }

  const getFailure = (code, message) => [3, code, message];
  const cursorFailure = (code, message) => [1, code, message];

  function get(t, done, fail, rid, storeId, indexId, range, keyOnly) {
    const store = storeOf(t.connection, storeId);
    const from = source(t, storeId, indexId);
    const query = from[keyOnly ? 'openKeyCursor' : 'openCursor'](rangeOf(range));
    t.watch(query, done, (cursor) => {
      if (!cursor) t.reply(rid, [0]);
      else if (keyOnly) t.reply(rid, [1, cursor.primaryKey]);
      else {
        t.reply(rid, [2, ...returnValue(store, cursor.value,
                                        cursor.primaryKey)]);
      }
      done();
    }, fail);
  }

  // Records as [primaryKey, [value, injected key, key path], index key].
  function getAll(t, done, fail, rid, storeId, indexId, range, type, limit,
                  direction) {
    const KEYS = 0, VALUES = 1, RECORDS = 2;
    const store = storeOf(t.connection, storeId);
    const from = source(t, storeId, indexId);
    const answer = (records) => {
      t.reply(rid, [records]);
      done();
    };
    if (!limit) return answer([]);
    const injected = store.autoIncrement && store.keyPath !== null;
    // One request each, where this browser's own getAll() does.
    if (direction === NEXT && !(type === RECORDS && indexId >= 0)) {
      const count = limit >= 0xffffffff ? undefined : limit;
      const needKeys = type !== VALUES || injected;
      let keys, values;
      const both = () => {
        if ((needKeys && !keys) || (type !== KEYS && !values)) return;
        answer((values ?? keys).map((_, i) => [
          type === VALUES ? null : keys[i],
          type === KEYS ? null : returnValue(store, values[i], keys?.[i]),
          null]));
      };
      if (needKeys) {
        t.watch(from.getAllKeys(rangeOf(range), count), done,
                (result) => { keys = result; both(); }, fail);
      }
      if (type !== KEYS) {
        t.watch(from.getAll(rangeOf(range), count), done,
                (result) => { values = result; both(); }, fail);
      }
      return;
    }
    const records = [];
    const method = type === KEYS ? 'openKeyCursor' : 'openCursor';
    t.watch(from[method](rangeOf(range), DIRECTIONS[direction]), done,
            (cursor) => {
      if (cursor) {
        records.push([
          type === VALUES ? null : cursor.primaryKey,
          type === KEYS ? null
              : returnValue(store, cursor.value, cursor.primaryKey),
          type === RECORDS && indexId >= 0 ? cursor.key : null]);
        if (records.length < limit) return cursor.continue();
      }
      answer(records);
    }, fail);
  }

  function put(t, done, fail, rid, storeId, [bytes, blobs], key, mode,
               indexKeys) {
    const store = storeOf(t.connection, storeId);
    const target = nativeStore(t, storeId);
    const record = { v: bytes, x: {} };
    if (blobs.length) record.b = blobs;
    const indexes = indexKeys.map(([id, keys]) =>
        [store.indexes.find((i) => i.id === id), keys]);
    const generated = key === null;
    const path = JSON.stringify(store.keyPath);
    // A generated key can be an index key too, or part of one, and is only
    // known once the record is in.
    const needsKey = generated && store.keyPath !== null && indexes.some(
        ([index, keys]) => JSON.stringify(index.keyPath) === path ||
            (Array.isArray(index.keyPath) &&
             keys.some((k) => k?.includes(null))));
    const fill = (primaryKey) => {
      for (const [index, keys] of indexes) {
        let list = keys;
        if (needsKey && JSON.stringify(index.keyPath) === path) {
          list = [primaryKey];
        } else if (needsKey && Array.isArray(index.keyPath)) {
          list = keys.map((k) => k.map((part) => part ?? primaryKey));
        }
        if (list.length) {
          record.x[`i${index.id}`] = index.multiEntry ? list : list[0];
        }
      }
    };
    const answer = (result) => {
      t.reply(rid, [0, result]);
      done();
    };
    if (!needsKey) {
      fill();
      const write = mode === ADD_ONLY || generated ? 'add' : 'put';
      const query = generated ? target.add(record)
                              : target[write](record, key);
      return t.watch(query, done, answer, fail);
    }
    // A put that fails must not use up a generated key. So what can be
    // checked before the key is known is.
    const checks = [];
    for (const [index, keys] of indexes) {
      if (!index.unique || JSON.stringify(index.keyPath) === path) continue;
      for (const k of keys) {
        if (!(Array.isArray(index.keyPath) && k.includes(null))) {
          checks.push([target.index(`${index.id}`), k]);
        }
      }
    }
    const write = () => {
      t.watch(target.add(record), done, (primaryKey) => {
        fill(primaryKey);
        t.watch(target.put(record, primaryKey), done, answer, (error) => {
          target.delete(primaryKey);
          fail(error);
        });
      }, fail);
    };
    const check = () => {
      if (!checks.length) return write();
      const [index, k] = checks.pop();
      t.watch(index.count(k), done, (found) => {
        if (!found) return check();
        fail(new DOMException('A unique index already has that key.',
                              'ConstraintError'));
      }, fail);
    };
    check();
  }

  function openCursor(t, done, fail, rid, storeId, indexId, range, direction,
                      keyOnly, cursorId, preemptive) {
    const cursor = new Cursor(t, source(t, storeId, indexId), indexId >= 0,
                              rangeOf(range), direction, keyOnly);
    cursor.preemptive = preemptive;  // It fills a new index.
    cursor.open(cursor.range, (found) => {
      if (found) {
        t.connection.cursors.set(cursorId, cursor);
        t.reply(rid, [2, cursorId, ...cursor.record()]);
      } else {
        t.reply(rid, [0]);
      }
      done();
    }, fail);
  }

  // Advance(), Continue() and Prefetch().
  function moveCursor(connectionId, transactionId, rid, cursorId, move,
                      ahead) {
    request(connectionId, transactionId, rid, cursorFailure,
            (t, done, fail) => {
      const cursor = t.connection.cursors.get(cursorId);
      if (!cursor) throw new Error('No such cursor');
      const records = [];
      const answer = () => {
        t.reply(rid, records.length ? [2, ...[0, 1, 2].map(
            (i) => records.map((r) => r[i]))] : [0]);
        done();
      };
      cursor.fetched = [];
      cursor.before = cursor.position;
      const arrived = (found) => {
        if (found) {
          records.push(cursor.record());
          cursor.fetched.push(cursor.position);
          if (records.length < ahead) return cursor.step({}, arrived, fail);
        } else if (records.length) {
          // The end was reached ahead of the page, which may yet add to it.
          cursor.done = false;
          cursor.stale = true;
        }
        answer();
      };
      cursor.step(move, arrived, fail);
    }, { solo: true,
         preemptive: idb.connections.get(connectionId)
             ?.cursors.get(cursorId)?.preemptive });
  }

  // The engine's messages, by number. See Op in indexed_db.cc.
  const ops = [
    /* kInfo */ (rid, origin) => {
      list(origin).then(
          (found) => idb.emit([REPLY, rid, 0, '', found]),
          (error) => idb.emit([REPLY, rid, codeOf(error), messageOf(error),
                               []]));
    },
    /* kOpen */ (rid, origin, name, version, connectionId, transactionId) => {
      const database = databaseFor(origin, name);
      const request = new Request(idb, database, rid, {
        name, version: version < 0 ? null : version, connectionId,
        transactionId });
      idb.requests.set(rid, request);
      database.add(request);
    },
    /* kDelete */ (rid, origin, name) => {
      const database = databaseFor(origin, name);
      const request = new Request(idb, database, rid,
                                  { name, deletion: true });
      idb.requests.set(rid, request);
      database.add(request);
    },
    // The page that asked has gone.
    /* kCancel */ (rid) => {
      const request = idb.requests.get(rid);
      if (request) request.cancelled = true;
    },
    /* kClose */ (connectionId) => idb.connections.get(connectionId)?.close(),
    /* kIgnored */ (connectionId) => {
      const connection = idb.connections.get(connectionId);
      connection?.database.settle(connection, true);
    },
    /* kTransaction */ (connectionId, id, storeIds, mode, durability) => {
      idb.connections.get(connectionId)?.createTransaction(id, storeIds, mode,
                                                           durability);
    },
    /* kCommit */ (connectionId, transactionId, errorsHandled) => {
      const t = transactionOf(connectionId, transactionId);
      t?.push(() => t.commit(errorsHandled), { solo: true });
    },
    /* kAbort */ (connectionId, transactionId) => {
      transactionOf(connectionId, transactionId)?.abort();
    },
    /* kCreateStore */ (c, t, storeId, name, keyPath, autoIncrement) => {
      changeSchema(c, t, (meta, transaction) => {
        transaction.connection.native.createObjectStore(`s${storeId}`,
                                                        { autoIncrement });
        meta.maxStoreId = Math.max(meta.maxStoreId, storeId);
        // Blink's own first index id is 31.
        meta.stores.push({ id: storeId, name, keyPath, autoIncrement,
                           maxIndexId: 30, indexes: [] });
      });
    },
    /* kDeleteStore */ (c, t, storeId) => {
      // Not ahead of requests made before it, unlike the others.
      const transaction = transactionOf(c, t);
      transaction?.push((done) => {
        const { meta, native } = transaction.connection;
        native.deleteObjectStore(`s${storeId}`);
        meta.stores = meta.stores.filter((s) => s.id !== storeId);
        transaction.native.objectStore('meta').put(meta, 0);
        done();
      }, { solo: true });
    },
    /* kRenameStore */ (c, t, storeId, name) => {
      changeSchema(c, t, (meta) => {
        meta.stores.find((s) => s.id === storeId).name = name;
      });
    },
    /* kCreateIndex */ (c, t, storeId, id, name, keyPath, unique,
                        multiEntry) => {
      changeSchema(c, t, (meta, transaction) => {
        nativeStore(transaction, storeId).createIndex(
            `${id}`, `x.i${id}`, { unique, multiEntry });
        const store = meta.stores.find((s) => s.id === storeId);
        store.maxIndexId = Math.max(store.maxIndexId, id);
        store.indexes.push({ id, name, keyPath, unique, multiEntry });
      });
    },
    /* kDeleteIndex */ (c, t, storeId, id) => {
      const transaction = transactionOf(c, t);
      transaction?.push((done) => {
        const { meta } = transaction.connection;
        const store = meta.stores.find((s) => s.id === storeId);
        nativeStore(transaction, storeId).deleteIndex(`${id}`);
        store.indexes = store.indexes.filter((i) => i.id !== id);
        transaction.native.objectStore('meta').put(meta, 0);
        done();
      }, { solo: true });
    },
    /* kRenameIndex */ (c, t, storeId, id, name) => {
      changeSchema(c, t, (meta) => {
        meta.stores.find((s) => s.id === storeId)
            .indexes.find((i) => i.id === id).name = name;
      });
    },
    /* kSetIndexKeys */ (c, transactionId, storeId, primaryKey, indexId,
                         keys) => {
      const t = transactionOf(c, transactionId);
      t?.push((done) => {
        const store = nativeStore(t, storeId);
        const index = storeOf(t.connection, storeId)
            .indexes.find((i) => i.id === indexId);
        if (!index || !keys.length) return done();
        const query = store.get(primaryKey);
        query.onsuccess = () => {
          const record = query.result;
          if (!record) return done();
          record.x[`i${indexId}`] = index.multiEntry ? keys : keys[0];
          // A duplicate in a unique index aborts, as it should.
          store.put(record, primaryKey).onsuccess = done;
        };
      }, { solo: true, preemptive: true });
    },
    /* kIndexFilled */ (c, transactionId) => {
      const t = transactionOf(c, transactionId);
      t?.push((done) => {
        t.indexFilled();
        done();
      }, { solo: true, preemptive: true });
    },
    /* kGet */ (c, t, rid, storeId, indexId, range, keyOnly) => {
      request(c, t, rid, getFailure, (transaction, done, fail) =>
          get(transaction, done, fail, rid, storeId, indexId, range, keyOnly));
    },
    /* kGetAll */ (c, t, rid, storeId, indexId, range, type, limit,
                   direction) => {
      request(c, t, rid, () => [[]], (transaction, done, fail) =>
          getAll(transaction, done, fail, rid, storeId, indexId, range, type,
                 limit, direction));
    },
    /* kOpenCursor */ (c, t, rid, storeId, indexId, range, direction, keyOnly,
                       preemptive, cursorId) => {
      // The page's later requests wait from now until the index is full.
      const filling = preemptive && transactionOf(c, t);
      if (filling) ++filling.populating;
      request(c, t, rid, cursorFailure, (transaction, done, fail) =>
          openCursor(transaction, done, fail, rid, storeId, indexId, range,
                     direction, keyOnly, cursorId, preemptive),
              { solo: true, preemptive });
    },
    /* kCount */ (c, t, rid, storeId, indexId, range) => {
      request(c, t, rid, () => [false, 0], (transaction, done, fail) => {
        transaction.watch(
            source(transaction, storeId, indexId).count(rangeOf(range)), done,
            (n) => {
              transaction.reply(rid, [true, n]);
              done();
            }, fail);
      });
    },
    /* kDeleteRange */ (c, t, rid, storeId, range) => {
      request(c, t, rid, () => [false], (transaction, done, fail) => {
        const store = nativeStore(transaction, storeId);
        const answer = () => {
          transaction.reply(rid, [true]);
          done();
        };
        const bounds = rangeOf(range);
        transaction.watch(bounds ? store.delete(bounds) : store.clear(), done,
                          answer, fail);
      });
    },
    /* kClear */ (c, t, rid, storeId) => {
      request(c, t, rid, () => [false], (transaction, done, fail) => {
        transaction.watch(nativeStore(transaction, storeId).clear(), done,
                          () => {
                            transaction.reply(rid, [true]);
                            done();
                          }, fail);
      });
    },
    /* kPut */ (c, t, rid, storeId, value, key, mode, indexKeys) => {
      const transaction = transactionOf(c, t);
      // With indexes, a generated key can take several requests, which nothing
      // may come between.
      const solo = () => key === null &&
          storeOf(transaction.connection, storeId).indexes.length > 0;
      request(c, t, rid, (code, message) => [1, code, message],
              (txn, done, fail) =>
                  put(txn, done, fail, rid, storeId, value, key, mode,
                      indexKeys),
              { solo });
    },
    /* kAdvance */ (c, t, rid, cursorId, count) =>
        moveCursor(c, t, rid, cursorId, { count }, 1),
    /* kContinue */ (c, t, rid, cursorId, key, primaryKey) =>
        moveCursor(c, t, rid, cursorId, { key, primaryKey }, 1),
    /* kPrefetch */ (c, t, rid, cursorId, count) =>
        moveCursor(c, t, rid, cursorId, {}, count),
    /* kPrefetchReset */ (c, transactionId, cursorId, used) => {
      const t = transactionOf(c, transactionId);
      t?.push((done) => {
        t.connection.cursors.get(cursorId)?.reset(used);
        done();
      }, { solo: true });
    },
    /* kCloseCursor */ (connectionId, cursorId) => {
      idb.connections.get(connectionId)?.cursors.delete(cursorId);
    },
  ];

  return {
    message(data) {
      const [op, ...args] = decode(data);
      ops[op](...args);
    },
    // The same, closing this engine's connections to them first.
    deleteOrigin(origin) {
      const prefix = prefixOf(origin);
      for (const connection of [...idb.connections.values()]) {
        if (connection.database.key.startsWith(prefix)) connection.forceClose();
      }
      return deleteOriginData(origin);
    },
  };
}
