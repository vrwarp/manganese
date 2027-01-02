#!/usr/bin/env python3
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""pack.py PIECES OUT: compresses each piece that split.cc made by itself.

What comes out is described in the engine's pieces.js."""

import struct
import sys
import zlib
from concurrent.futures import ThreadPoolExecutor


def deflate(piece):
    squeeze = zlib.compressobj(9, zlib.DEFLATED, -15, 9)
    return squeeze.compress(piece) + squeeze.flush()


def main():
    data = open(sys.argv[1], 'rb').read()
    count, = struct.unpack_from('<I', data)
    ends = struct.unpack_from(f'<{count}I', data, 4)
    base = 4 + 4 * count
    pieces = [data[base + start:base + end]
              for start, end in zip((0,) + ends, ends)]
    with ThreadPoolExecutor() as pool:
        packed = list(pool.map(deflate, pieces))
    numbers, at = [], 0
    for piece, small in zip(pieces, packed):
        at += len(small)
        numbers += [at, len(piece)]
    with open(sys.argv[2], 'wb') as out:
        out.write(struct.pack(f'<I{len(numbers)}I', count, *numbers))
        out.writelines(packed)


main()
