// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Large files that pages made (Blob) and do not use just now, in this browser's
// storage and out of the engine's memory, as browsers have them on the disk. The
// engine says which (StoredBlob in blob_store.cc). They are of no use after it, so
// what an earlier run left is deleted.

const DIRECTORY = 'manganese-blobs';
const CHUNK = 2 ** 20;  // Copied at a time: not all browsers take shared memory.

// `memory()` is the engine's, as bytes, which may move when it grows; kept(number,
// done) and back(number, address, size) tell the engine, and allocate(size) asks it
// for room.
export function createBlobFiles({ memory, kept, back, allocate }) {
  const run = crypto.randomUUID();  // Another window may have some too.
  const files = new Map();  // By number: {handle, size}, or null while it is made.
  let directory;
  const open = () => directory ??= (async () => {
    const root = await navigator.storage.getDirectory();
    const all = await root.getDirectoryHandle(DIRECTORY, { create: true });
    // Those of runs that have ended: each holds a lock while it lasts.
    const held = new Set((await navigator.locks.query()).held.map(({ name }) => name));
    for await (const name of all.keys()) {
      if (!held.has(`${DIRECTORY}:${name}`)) {
        await all.removeEntry(name, { recursive: true }).catch(() => {});
      }
    }
    await new Promise((resolve) => {
      navigator.locks.request(`${DIRECTORY}:${run}`,
                              () => new Promise(() => resolve()));
    });
    return all.getDirectoryHandle(run, { create: true });
  })();
  const forget = async (number) => {
    await (await open()).removeEntry(String(number)).catch(() => {});
  };

  return {
    // The bytes stay where they are until kept() is called, or drop().
    async keep(number, address, size) {
      files.set(number, null);
      try {
        const handle = await (await open()).getFileHandle(String(number),
                                                          { create: true });
        const access = await handle.createSyncAccessHandle();
        try {
          if (!files.has(number)) return;  // It is gone, and so are its bytes.
          access.truncate(0);
          for (let at = 0; at < size; at += CHUNK) {
            const chunk = memory().slice(address + at,
                                         address + Math.min(at + CHUNK, size));
            if (access.write(chunk, { at }) !== chunk.length) {
              throw new Error('not all was written');
            }
          }
          access.flush();
        } finally {
          access.close();
        }
        files.set(number, { handle, size });
        kept(number, true);
      } catch (error) {
        console.warn(`A file was not put away: ${error.message}`);
        if (files.delete(number)) kept(number, false);
      } finally {
        if (!files.has(number)) forget(number);
      }
    },
    async read(number) {
      const { handle, size } = files.get(number) ?? {};
      let address = 0;
      try {
        const access = await handle.createSyncAccessHandle();
        try {
          address = allocate(size);
          const chunk = new Uint8Array(Math.min(CHUNK, size));
          for (let at = 0; address && at < size;) {
            const count = access.read(chunk, { at });
            if (!count) throw new Error('it is shorter');
            memory().set(count < chunk.length ? chunk.subarray(0, count) : chunk,
                         address + at);
            at += count;
          }
        } finally {
          access.close();
        }
        back(number, address, address ? size : 0);
      } catch (error) {
        console.warn(`A file did not come back: ${error.message}`);
        back(number, address, 0);
      }
    },
    drop(number) {
      const made = files.get(number);
      files.delete(number);
      if (made) forget(number);
    },
  };
}
