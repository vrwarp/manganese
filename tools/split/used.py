#!/usr/bin/env python3
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""Keeps which functions ran, by what they are called, as numbers change.

  used.py add MODULE RAN      adds to used.bin what profile.cc's module noted
  used.py find MODULE OUT     says it for another build, for split.cc

used.bin has a sorted hash of each name. MODULE has to have its names."""

import os
import struct
import sys
import zlib

USED = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'used.bin')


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


def main():
    _, what, module, path = sys.argv
    used = set()
    if os.path.exists(USED):
        data = open(USED, 'rb').read()
        used = set(struct.unpack(f'<{len(data) // 4}I', data))
    if what == 'add':
        ran = open(path, 'rb').read()
        used |= {name for function, name in names(module)
                 if function < len(ran) and ran[function]}
        open(USED, 'wb').write(struct.pack(f'<{len(used)}I', *sorted(used)))
        print(len(used), 'names')
    else:
        found = {function for function, name in names(module) if name in used}
        open(path, 'wb').write(bytes(function in found
                                     for function in range(max(found) + 1)))
        print(len(found), 'functions')


main()
