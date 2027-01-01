// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The pages' origin private file systems, in this browser's own: a directory
// for each origin, and in it one for each page it is embedded in. The engine
// says whose each request is (file_system.cc); a page's names are only ever
// looked up inside that directory. Runs in the engine's Worker.

const ROOT = 'manganese-files';

// The engine's Status.
const STATUS = {
  NotFoundError: 1, TypeMismatchError: 2, InvalidModificationError: 3,
  QuotaExceededError: 4, NoModificationAllowedError: 6, TypeError: 7,
};
const FAILED = 5;

const hash = async (text) => [...new Uint8Array(await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(text)))]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');

// A name for a directory: no two origins share one.
const nameOf = async (origin) => {
  const escaped = encodeURIComponent(origin);
  return escaped.length <= 200 ? escaped : `#${await hash(origin)}`;
};

const root = async () => (await navigator.storage.getDirectory())
    .getDirectoryHandle(ROOT, { create: true });

async function scopeDirectory(origin, partition) {
  const site = await (await root()).getDirectoryHandle(
      await nameOf(origin), { create: true });
  return site.getDirectoryHandle(
      partition ? await hash(partition) : 'first', { create: true });
}

// The directory that holds the last of `path`, and that name.
async function parentOf(directory, path) {
  for (const name of path.slice(0, -1)) {
    directory = await directory.getDirectoryHandle(name);
  }
  return [directory, path.at(-1)];
}

async function directoryAt(directory, path, create = false) {
  for (const [i, name] of path.entries()) {
    directory = await directory.getDirectoryHandle(
        name, { create: create && i === path.length - 1 });
  }
  return directory;
}

async function fileAt(directory, path, create = false) {
  const [parent, name] = await parentOf(directory, path);
  return parent.getFileHandle(name, { create });
}

async function write(file, bytes) {
  if (!file.createSyncAccessHandle) {
    const stream = await file.createWritable();
    await stream.write(bytes);
    await stream.close();
    return;
  }
  const access = await file.createSyncAccessHandle();
  try {
    access.truncate(0);
    for (let at = 0; at < bytes.length;) {
      const written = access.write(bytes.subarray(at), { at });
      if (!written) {
        throw new DOMException('Full', 'QuotaExceededError');
      }
      at += written;
    }
    access.flush();
  } finally {
    access.close();
  }
}

// An entry that is there, and what it is.
async function entryAt(directory, path) {
  const [parent, name] = await parentOf(directory, path);
  try {
    return [parent, name, await parent.getFileHandle(name)];
  } catch (error) {
    if (error.name !== 'TypeMismatchError') throw error;
    return [parent, name, await parent.getDirectoryHandle(name)];
  }
}

async function copy(entry, parent, name) {
  if (entry.kind === 'file') {
    const bytes = new Uint8Array(await (await entry.getFile()).arrayBuffer());
    await write(await parent.getFileHandle(name, { create: true }), bytes);
    return;
  }
  const made = await parent.getDirectoryHandle(name, { create: true });
  for await (const [child, handle] of entry.entries()) {
    await copy(handle, made, child);
  }
}

async function move(directory, from, to) {
  const [parent, name, entry] = await entryAt(directory, from);
  if (from.length === to.length && from.every((part, i) => part === to[i])) {
    return;
  }
  // Not into itself.
  if (from.every((part, i) => part === to[i])) {
    throw new DOMException('Into itself', 'InvalidModificationError');
  }
  const target = await directoryAt(directory, to.slice(0, -1));
  try {
    const [, , there] = await entryAt(directory, to);
    if (there.kind !== entry.kind || there.kind === 'directory') {
      throw new DOMException('Taken', 'InvalidModificationError');
    }
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
  }
  await copy(entry, target, to.at(-1));
  await parent.removeEntry(name, { recursive: true });
}

async function sizeOf(directory) {
  let total = 0;
  for await (const entry of directory.values()) {
    total += entry.kind === 'file' ? (await entry.getFile()).size
        : await sizeOf(entry);
  }
  return total;
}

const operations = {
  async dir(directory, { path, create }) {
    if (path.length) await directoryAt(directory, path, create);
  },
  async file(directory, { path, create }) {
    await fileAt(directory, path, create);
  },
  async list(directory, { path }) {
    const entries = [];
    for await (const [name, entry] of
               (await directoryAt(directory, path)).entries()) {
      entries.push([name, entry.kind === 'directory']);
    }
    return { data: new TextEncoder().encode(JSON.stringify(entries)) };
  },
  async read(directory, { path }) {
    const file = await (await fileAt(directory, path)).getFile();
    return { data: new Uint8Array(await file.arrayBuffer()),
             number: file.lastModified };
  },
  async write(directory, { path }, bytes) {
    await write(await fileAt(directory, path, true), bytes);
  },
  async remove(directory, { path, recursive }) {
    if (path.length) {
      const [parent, name] = await parentOf(directory, path);
      await parent.removeEntry(name, { recursive });
      return;
    }
    // The root stays, emptied.
    const names = [];
    for await (const name of directory.keys()) names.push(name);
    if (names.length && !recursive) {
      throw new DOMException('Not empty', 'InvalidModificationError');
    }
    for (const name of names) {
      await directory.removeEntry(name, { recursive: true });
    }
  },
  async move(directory, { path, to }) {
    await move(directory, path, to);
  },
  async usage(directory) {
    const { quota = 0 } = await navigator.storage.estimate();
    return { number: await sizeOf(directory), quota };
  },
};

// `reply(id, status, number, quota, data)` answers the engine.
export function createFileSystem(reply) {
  // One at a time for each origin, in the order asked.
  const queues = new Map();
  return (id, json, bytes) => {
    const request = JSON.parse(json);
    const { op, origin, partition } = request;
    const key = `${origin}\n${partition}`;
    const done = (queues.get(key) ?? Promise.resolve()).then(async () => {
      try {
        const result = op === 'persisted'
            ? { number: Number(await navigator.storage.persisted()) }
            : await operations[op](
                await scopeDirectory(origin, partition), request, bytes);
        reply(id, 0, result?.number ?? 0, result?.quota ?? 0, result?.data);
      } catch (error) {
        reply(id, STATUS[error.name] ?? FAILED, 0, 0);
      }
    });
    queues.set(key, done);
    done.then(() => { if (queues.get(key) === done) queues.delete(key); });
  };
}

// Everything that `origin` keeps here.
export async function deleteOriginData(origin) {
  try {
    await (await root()).removeEntry(await nameOf(origin), { recursive: true });
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
  }
}
