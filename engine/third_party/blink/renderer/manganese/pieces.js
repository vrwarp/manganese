// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Linked into the engine's module. The engine is published without the functions
// that hardly ever run, as a browser keeps several times a function's size for
// each. They are in pieces, compressed, in the engine's memory, which every
// thread sees; a thread makes an instance of one when it first needs it. See
// tools/split/split.cc.
//
// In memory: how many there are, then for each where it ends, from the last of
// these numbers on, and its size once inflated; then the pieces.

// The DEFLATE format, RFC 1951: it has to be done when this returns, which
// what browsers have for it cannot.
function makeInflate() {
  const tableFor = (lengths) => {
    const counts = new Uint16Array(16);
    for (const length of lengths) ++counts[length];
    counts[0] = 0;
    const first = new Uint16Array(17);
    for (let i = 1; i < 16; ++i) first[i + 1] = first[i] + counts[i];
    const symbols = new Uint16Array(lengths.length);
    lengths.forEach((length, symbol) => {
      if (length) symbols[first[length]++] = symbol;
    });
    // By the next nine bits: a symbol, and how many bits it took. Longer ones are
    // looked for bit by bit.
    const quick = new Uint16Array(512);
    let code = 0, index = 0;
    for (let length = 1; length <= 9; ++length) {
      for (let i = 0; i < counts[length]; ++i, ++code, ++index) {
        let reversed = 0;
        for (let bit = 0; bit < length; ++bit) {
          reversed |= (code >> bit & 1) << (length - 1 - bit);
        }
        for (; reversed < 512; reversed += 1 << length) {
          quick[reversed] = symbols[index] << 4 | length;
        }
      }
      code <<= 1;
    }
    return { counts, symbols, quick };
  };
  const LENGTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43,
                   51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4,
                       4, 4, 4, 5, 5, 5, 5, 0];
  const DISTANCES = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257,
                     385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289,
                     16385, 24577];
  const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  let fixed;

  return (from, size) => {
    const to = new Uint8Array(size);
    let at = 0, held = 0, count = 0, out = 0;
    const bits = (n) => {
      while (count < n) {
        held |= from[at++] << count;
        count += 8;
      }
      const value = held & (1 << n) - 1;
      held >>>= n;
      count -= n;
      return value;
    };
    const symbol = ({ counts, symbols, quick }) => {
      while (count < 15 && at < from.length) {
        held |= from[at++] << count;
        count += 8;
      }
      const found = quick[held & 511];
      if (found) {
        held >>>= found & 15;
        count -= found & 15;
        return found >> 4;
      }
      for (let length = 1, code = 0, first = 0, index = 0; length < 16; ++length) {
        code |= held >> (length - 1) & 1;
        if (code - first < counts[length]) {
          held >>>= length;
          count -= length;
          return symbols[index + code - first];
        }
        index += counts[length];
        first = first + counts[length] << 1;
        code <<= 1;
      }
      throw new Error('a broken piece of the engine');
    };
    for (let last = 0; !last;) {
      last = bits(1);
      const kind = bits(2);
      let literals, distances;
      if (kind === 0) {
        at -= count >> 3;
        held = count = 0;
        const length = from[at] | from[at + 1] << 8;
        to.set(from.subarray(at + 4, at + 4 + length), out);
        at += 4 + length;
        out += length;
        continue;
      } else if (kind === 1) {
        fixed ??= [tableFor(Uint8Array.from({ length: 288 }, (_, i) =>
                       i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)),
                   tableFor(new Uint8Array(30).fill(5))];
        [literals, distances] = fixed;
      } else {
        const literal_count = bits(5) + 257;
        const distance_count = bits(5) + 1;
        const lengths = new Uint8Array(19);
        for (let n = bits(4) + 4, i = 0; i < n; ++i) lengths[ORDER[i]] = bits(3);
        const table = tableFor(lengths);
        const all = new Uint8Array(literal_count + distance_count);
        for (let i = 0; i < all.length;) {
          const next = symbol(table);
          if (next < 16) {
            all[i++] = next;
          } else {
            const value = next === 16 ? all[i - 1] : 0;
            const times = next === 16 ? 3 + bits(2) :
                next === 17 ? 3 + bits(3) : 11 + bits(7);
            all.fill(value, i, i += times);
          }
        }
        literals = tableFor(all.subarray(0, literal_count));
        distances = tableFor(all.subarray(literal_count));
      }
      for (;;) {
        const next = symbol(literals);
        if (next < 256) {
          to[out++] = next;
        } else if (next === 256) {
          break;
        } else {
          const length = LENGTHS[next - 257] + bits(LENGTH_BITS[next - 257]);
          const far = symbol(distances);
          const distance = DISTANCES[far] + bits(far < 4 ? 0 : (far >> 1) - 1);
          for (let i = 0; i < length; ++i, ++out) to[out] = to[out - distance];
        }
      }
    }
    return to;
  };
}

// What follows is used while the engine starts, before this is reached: so there
// are only functions here, and variables that are set when they are first used.
var inflate, madePieces, ownMissing;

// This thread's own list of what its table lacks (pieces.cc). From here on the
// host's calls by way of the table look there too.
function lookForFunctions(own) {
  ownMissing = own;
  const get = getWasmTableEntry;
  getWasmTableEntry = (pointer) => {
    if (new Uint8Array(wasmMemory.buffer)[(ownMissing >>> 0) + pointer]) {
      _manganese_find_function(pointer);
    }
    return get(pointer);
  };
}

function loadPiece(number) {
  madePieces ??= new Set();
  if (madePieces.has(number)) return;  // Called by way of an old pointer.
  const start = performance.now();
  const { buffer } = wasmMemory;
  const address = new Uint32Array(buffer, _manganese_pieces(0) >>> 0, 1)[0];
  const count = new Uint32Array(buffer, address, 1)[0];
  const numbers = new Uint32Array(buffer, address + 4, count * 2);
  const data = address + 4 + count * 8;
  const from = number ? numbers[number * 2 - 2] : 0;
  inflate ??= makeInflate();
  const bytes = inflate(
      new Uint8Array(buffer, data + from, numbers[number * 2] - from),
      numbers[number * 2 + 1]);
  // As in shell/unshare.js. The memory is the first thing imported, as "e" "m",
  // and its flags come right after.
  // Where memory cannot be shared there may be no such type.
  if (buffer instanceof ArrayBuffer) {
    let at = 8;
    while (bytes[at] !== 2) {
      let size = 0, shift = 0;
      do { size |= (bytes[++at] & 127) << shift; shift += 7; } while (bytes[at] & 128);
      at += size + 1;
    }
    while (bytes[at] !== 101 || bytes[at + 2] !== 109) ++at;
    bytes[at + 4] &= ~2;
  }
  new WebAssembly.Instance(new WebAssembly.Module(bytes),
                           { e: { m: wasmMemory, t: wasmTable, l: _manganese_look() } });
  madePieces.add(number);
  Module['onPiece']?.(number, performance.now() - start, bytes.length);
}
