#!/usr/bin/env python3
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""Keeps which functions ran in what, by what they are called, as numbers change.

  used.py add MODULE RAN NAME [NAME...]  adds to used.bin what profile.cc's module
                                noted, in RAN/NAME.bin, a byte for each function
  used.py find MODULE OUT [SHARE]  for another build, what split.cc is to do

used.bin has, for each function, a hash of its name and a bit for each of the
pages and checks that it ran in, whose names come first. MODULE has to have its
names. Functions stay that ran in at least SHARE of them; the others are put in
order, so that those that ran in the same are together."""

import os
import struct
import sys
import zlib

USED = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'used.bin')
SHARE = 0.25


def number(data, at):
    result = shift = 0
    while True:
        byte = data[at]
        at += 1
        result |= (byte & 127) << shift
        shift += 7
        if byte < 128:
            return result, at


def names(path):
    """The number of each function, and a hash of its name."""
    data = open(path, 'rb').read()
    at = 8
    while at < len(data):
        kind = data[at]
        size, at = number(data, at + 1)
        end = at + size
        if kind == 0:
            length, name = number(data, at)
            if data[name:name + length] == b'name':
                at = name + length
                while at < end:
                    part = data[at]
                    size, at = number(data, at + 1)
                    if part == 1:
                        count, one = number(data, at)
                        for _ in range(count):
                            function, one = number(data, one)
                            length, one = number(data, one)
                            yield function, zlib.crc32(data[one:one + length])
                            one += length
                    at += size
                return
        at = end
    sys.exit('the module has no names')


def read():
    """The names of what it ran in, and for each function's hash the bits."""
    if not os.path.exists(USED):
        return [], {}
    data = open(USED, 'rb').read()
    head, rest = data.split(b'\n', 1)
    return (head.decode().split(),
            {name: bits for name, bits in struct.iter_unpack('<II', rest)})


def add(module, where, runs):
    labels, used = read()
    functions = list(names(module))
    for run in runs:
        if run not in labels:
            labels.append(run)
        bit = 1 << labels.index(run)
        ran = open(f'{where}/{run}.bin', 'rb').read()
        for function, name in functions:
            if function < len(ran) and ran[function]:
                used[name] = used.get(name, 0) | bit
    assert len(labels) <= 32
    with open(USED, 'wb') as out:
        out.write(' '.join(labels).encode() + b'\n')
        for name in sorted(used):
            out.write(struct.pack('<II', name, used[name]))
    print(len(used), 'functions in', len(labels))


def find(module, path, share):
    labels, used = read()
    found = {}
    for function, name in names(module):
        if name in used:
            found[function] = used[name]
    enough = share * len(labels)
    # Those of many pages first, and then by which pages.
    groups = sorted({bits for bits in found.values()
                     if bits.bit_count() < enough},
                    key=lambda bits: (-bits.bit_count(), bits))
    place = {bits: i + 1 for i, bits in enumerate(groups)}
    last = max(found) + 1
    never = 0xffffffff
    open(path, 'wb').write(struct.pack(f'<{last}I', *(
        place.get(found[i], 0) if i in found else never for i in range(last))))
    print(len(found), 'functions ran,',
          sum(bits not in place for bits in found.values()), 'in enough')


def main():
    if sys.argv[1] == 'add':
        add(sys.argv[2], sys.argv[3], sys.argv[4:])
    else:
        find(sys.argv[2], sys.argv[3],
             float(sys.argv[4]) if len(sys.argv) > 4 else SHARE)


main()
