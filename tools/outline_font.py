#!/usr/bin/env python3
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""outline_font.py FONT OUT: a font's names, measures and characters, without what
its glyphs look like. The engine chooses and lays out with it, and asks for the
whole font when a page has used it (DeclareHostFont() in host_fonts.h)."""

import struct
import sys

LOOKS = {b'glyf', b'loca', b'gvar', b'CFF ', b'CFF2', b'CBDT', b'CBLC', b'SVG ',
         b'COLR', b'CPAL', b'sbix', b'DSIG', b'fpgm', b'prep', b'cvt ', b'gasp',
         b'vmtx', b'VVAR', b'BASE', b'GPOS', b'kern', b'hdmx', b'VDMX', b'LTSH'}


def main():
    data = open(sys.argv[1], 'rb').read()
    count, = struct.unpack_from('>H', data, 4)
    tables = [struct.unpack_from('>4sIII', data, 12 + 16 * i)
              for i in range(count)]
    tables = [table for table in tables if table[0] not in LOOKS]
    count = len(tables)
    power = 1 << (count.bit_length() - 1)
    head = data[:4] + struct.pack('>HHHH', count, power * 16,
                                  power.bit_length() - 1, (count - power) * 16)
    at = 12 + 16 * count
    body = b''
    for tag, check, start, size in tables:
        head += struct.pack('>4sIII', tag, check, at + len(body), size)
        body += data[start:start + size] + b'\0' * (-size % 4)
    open(sys.argv[2], 'wb').write(head + body)


main()
