// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The engine is linked for threads, so it asks for memory that they can share.
// Browsers only give that to a page that arrived with the right headers (see
// sw.js). Any other page runs the same file in memory of its own, on one
// thread: atomic instructions are allowed there too, and it is enough to clear
// the "shared" flag where the module imports its memory.

const IMPORTS = 2;  // The section's id.
const [FUNCTION, TABLE, MEMORY, GLOBAL, TAG] = [0, 1, 2, 3, 4];
const SHARED = 2;

// Where in `bytes`, a module's beginning, the flags of its memory are. Undefined
// if more bytes are needed to tell.
function memoryFlags(bytes) {
  let at = 8;  // After the magic number and version.
  const number = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = bytes[at++];
      value += (byte & 127) * 2 ** shift;
      if (!(byte & 128)) return value;
    }
  };
  const skipName = () => {
    const length = number();
    at += length;
  };
  const limits = () => {
    const flags = number();
    number();
    if (flags & 1) number();
  };
  for (;;) {
    if (at + 10 > bytes.length) return undefined;
    const section = bytes[at++];
    const end = number() + at;
    if (section !== IMPORTS) {
      if (section > IMPORTS) throw new Error('the module imports no memory');
      at = end;
      continue;
    }
    if (end > bytes.length) return undefined;
    for (let count = number(); count; --count) {
      skipName();  // The module's, then the import's.
      skipName();
      const kind = bytes[at++];
      if (kind === MEMORY) return at;
      if (kind === FUNCTION) number();
      else if (kind === TABLE) { ++at; limits(); }
      else if (kind === GLOBAL) at += 2;
      else if (kind === TAG) { ++at; number(); }
      else throw new Error(`unknown import ${kind}`);
    }
    throw new Error('the module imports no memory');
  }
}

// The response with a module, as one whose memory is not shared, for which this
// also changes what it imports.
export function unshare(reply, imports) {
  for (const names of Object.values(imports)) {
    // Waits for messages from other threads, which takes shared memory.
    if ('_emscripten_thread_mailbox_await' in names) {
      names._emscripten_thread_mailbox_await = () => {};
    }
  }
  let head = new Uint8Array(0);  // Null once the flag has been cleared.
  const change = new TransformStream({
    transform(chunk, controller) {
      if (!head) return controller.enqueue(chunk);
      const joined = new Uint8Array(head.length + chunk.length);
      joined.set(head);
      joined.set(chunk, head.length);
      head = joined;
      const at = memoryFlags(head);
      if (at === undefined) return;
      head[at] &= ~SHARED;
      controller.enqueue(head);
      head = null;
    },
    flush() {
      if (head) throw new Error('the module is cut short');
    },
  });
  return new Response(reply.body.pipeThrough(change),
                      { headers: { 'content-type': 'application/wasm' } });
}
