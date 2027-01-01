#!/usr/bin/env python3
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""Merges compile steps in the ninja files `gn gen` wrote.

  unity.py <out dir>

Blink's headers cost a compile several seconds whatever it contains. This
groups the C++ sources of each target under DIRS into units that include
UNIT of them, compiled by unitycc.py, which takes a unit apart again when its
sources do not get along. Run it after every `gn gen`; the rule that would
regenerate the files behind its back is removed.
"""
import os
import re
import sys

# Some generated files are not UTF-8.
import functools
open = functools.partial(open, encoding='latin-1', newline='')

DIRS = ('third_party/blink/', 'services/', 'components/', 'content/', 'device/',
        'gpu/', 'media/', 'ui/', 'cc/', 'mojo/', 'third_party/perfetto/',
        'storage/', 'url/', 'printing/', 'skia/public', 'google_apis/',
        'third_party/metrics_proto')
# Not compiled at all. Blink needs these to link, not to run: they serve
# features the engine has no use for, and calling one aborts.
DROP = ('third_party/webrtc/', 'third_party/angle/', 'third_party/dawn/src/tint/',
        'third_party/dawn/src/dawn/', 'third_party/tflite', 'third_party/ruy/',
        'third_party/opus/', 'third_party/iamf_tools/', 'third_party/dav1d/',
        'third_party/cld_3/', 'third_party/libzip/', 'third_party/flac/',
        'third_party/perfetto/src/trace_processor/', 'net/third_party/quiche/',
        'third_party/libaom/', 'third_party/crc32c/', 'third_party/libsrtp/', 'third_party/usrsctp/',
        'gpu/command_buffer/service/', 'gpu/ipc/service/',
        'third_party/pffft/', 'third_party/pthreadpool/',
        'third_party/XNNPACK/', 'third_party/xnnpack/',
        'third_party/cpuinfo/', 'third_party/fp16/')
# Except these, which run on every response: HTTP structured headers.
KEEP = ('quiche/structured_headers.o', 'quiche/quiche_text_utils.o')
SKIP = ('third_party/blink/renderer/manganese/',)
UNIT = 40
TOOLCHAIN = 'wasm'

EDGE = re.compile(r'^build (\S+\.o): %s_cxx (\S+\.cc|\S+\.cpp)( .*)?$' % TOOLCHAIN)


def main():
  out = sys.argv[1]
  here = os.path.dirname(os.path.abspath(__file__))
  replaced = {}
  files = []
  for root, _, names in os.walk(os.path.join(out, TOOLCHAIN, 'obj')):
    files += [os.path.join(root, n) for n in names if n.endswith('.ninja')]
  units = 0
  dropped = set()
  for path in files:
    rel = os.path.relpath(path, os.path.join(out, TOOLCHAIN, 'obj'))
    if not (rel.startswith(DROP) or os.path.dirname(rel) + '/' in DROP):
      continue
    lines, keep = open(path).read().split('\n'), []
    skipping = False
    for line in lines:
      m = re.match(r'^build (\S+\.o): %s_(?:cxx|cc|asm)\b' % TOOLCHAIN, line)
      if m and not m.group(1).endswith(KEEP):
        dropped.add(m.group(1))
        skipping = True
      elif not (skipping and line.startswith('  ')):
        skipping = False
        keep.append(line)
    open(path, 'w').write('\n'.join(keep))
  for path in sorted(files):
    rel = os.path.relpath(path, os.path.join(out, TOOLCHAIN, 'obj')) 
    if not rel.startswith(DIRS) or rel.startswith(SKIP):
      continue
    lines = open(path).read().split('\n')
    # An edge and its indented bindings.
    blocks, i = [], 0
    while i < len(lines):
      j = i + 1
      while j < len(lines) and lines[j].startswith('  '):
        j += 1
      blocks.append(lines[i:j])
      i = j
    groups = {}
    for n, block in enumerate(blocks):
      m = EDGE.match(block[0])
      if not m:
        continue
      bindings = tuple(b for b in block[1:]
                       if not b.startswith('  source_name_part')
                       and not b.startswith('  source_file_part'))
      groups.setdefault((m.group(3) or '', bindings), []).append(
          (n, m.group(1), m.group(2)))
    name = os.path.basename(path)[:-len('.ninja')]
    drop, extra, serial = set(), [], 0
    for (deps, bindings), members in groups.items():
      for k in range(0, len(members), UNIT):
        part = members[k:k + UNIT]
        if len(part) < 2:
          continue
        stem = 'unity_%d' % serial
        serial += 1
        obj_dir = os.path.dirname(part[0][1])
        obj = '%s/%s.o' % (obj_dir, stem)
        source = '%s/gen_unity/%s/%s.cc' % (TOOLCHAIN, rel[:-len('.ninja')], stem)
        text = ''.join('#include "%s"\n' % os.path.abspath(os.path.join(out, s))
                       if not s.startswith(TOOLCHAIN + '/') else
                       '#include "%s"\n' % os.path.abspath(os.path.join(out, s))
                       for _, _, s in part)
        full = os.path.join(out, source)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        if not os.path.exists(full) or open(full).read() != text:
          open(full, 'w').write(text)
        generated = [s for _, _, s in part if s.startswith(TOOLCHAIN + '/gen/')]
        head = deps
        if generated:
          if ' | ' in head:
            head = head.replace(' | ', ' | ' + ' '.join(generated) + ' ', 1)
          elif ' || ' in head:
            head = head.replace(' || ', ' | ' + ' '.join(generated) + ' || ', 1)
          else:
            head += ' | ' + ' '.join(generated)
        extra += ['build %s: %s_cxx_unity %s%s' % (obj, TOOLCHAIN, source, head),
                  '  source_name_part = ' + stem, *bindings]
        for n, o, _ in part:
          drop.add(n)
          replaced[o] = obj
        units += 1
    if not drop:
      continue
    first = min(drop)
    text = []
    for n, block in enumerate(blocks):
      if n == first:
        text += extra
      if n not in drop:
        text += block
    open(path, 'w').write('\n'.join(text))

  # Point whoever consumed the objects at the units.
  for path in files:
    text = open(path).read()
    changed = False
    lines = text.split('\n')
    for i, line in enumerate(lines):
      if not line.startswith('build ') or '.o' not in line:
        continue
      words, seen, result = line.split(' '), set(), []
      hit = False
      for w in words:
        if w in dropped:
          hit = True
          continue
        if w in replaced:
          hit = True
          w = replaced[w]
          if w in seen:
            continue
          seen.add(w)
        result.append(w)
      if hit:
        lines[i] = ' '.join(result)
        changed = True
    for i, line in enumerate(lines):
      if '.gch: %s_cxx ' % TOOLCHAIN in line:
        lines[i] = line.replace('.gch: %s_cxx ' % TOOLCHAIN,
                                '.gch: %s_cxx_pch ' % TOOLCHAIN, 1)
        changed = True
    if changed:
      open(path, 'w').write('\n'.join(lines))

  # The rule, and no regeneration.
  path = os.path.join(out, TOOLCHAIN, 'toolchain.ninja')
  text = open(path).read()
  rule = re.search(r'^rule %s_cxx\n(?:  .*\n)+' % TOOLCHAIN, text, re.M).group(0)
  if 'cxx_unity' not in text:
    unity = rule.replace('rule %s_cxx' % TOOLCHAIN, 'rule %s_cxx_unity' % TOOLCHAIN)
    unity = unity.replace('command = ', 'command = python3 %s/unitycc.py ' % here, 1)
    unity = unity.replace('description = CXX', 'description = UNITY')
    # Clang takes a header compiled under a module's name for a module.
    pch = rule.replace('rule %s_cxx' % TOOLCHAIN, 'rule %s_cxx_pch' % TOOLCHAIN)
    pch = re.sub(r' -fmodule-name="[^"]*"', '', pch)
    pch = re.sub(r'-o \S+', '-o ${out}', pch).replace('CXX ', 'PCH ')
    text = text.replace(rule, rule + unity + pch, 1)
    open(path, 'w').write(text)
  path = os.path.join(out, 'build.ninja')
  text = open(path).read()
  text = re.sub(r'^build build\.ninja.*\n(?:  .*\n)+', '', text, flags=re.M)
  open(path, 'w').write(text)
  print('%d sources in %d units, %d dropped' %
        (len(replaced), units, len(dropped)))


if __name__ == '__main__':
  main()
