#!/usr/bin/env python3
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""symbols_font.py FONT OUT: what a font for Chinese has besides Chinese characters.

Arrows, stars and the like are on many pages, and for one of them the engine would
load all of a font of 18 MB. Needs fontTools (pip install fonttools)."""

import sys

from fontTools import subset
from fontTools.ttLib import TTFont


def is_chinese(character):
    return (0x2E80 <= character <= 0x2FDF or 0x3400 <= character <= 0x9FFF or
            0xF900 <= character <= 0xFAFF or 0x20000 <= character <= 0x3FFFF)


def main():
    font = TTFont(sys.argv[1])
    options = subset.Options(name_IDs=['*'], layout_features=['*'],
                             notdef_outline=True, drop_tables=['DSIG'])
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=[
        character for character in font.getBestCmap()
        if not is_chinese(character)])
    subsetter.subset(font)
    # A family of its own, which comes before the whole one.
    for record in font['name'].names:
        if record.nameID in (1, 3, 4, 6, 16):
            text = record.toUnicode()
            record.string = text.replace('Noto Sans SC', 'Noto Sans SC Symbols') \
                .replace('NotoSansSC', 'NotoSansSCSymbols')
    font.save(sys.argv[2])


main()
