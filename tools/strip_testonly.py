#!/usr/bin/env python3
"""Removes testonly targets from BUILD.gn files.

GN evaluates every target of every file it loads, and Chromium's test targets
reach most of the browser. Nothing manganese ships may depend on them.
"""
import re
import sys

BLOCK = re.compile(r'^([ \t]*)([a-z_0-9]+)\(("[^"\n]*"|[a-z_]+|"[^"]*\$[^"]*")\) \{[ \t]*$', re.M)


def block_end(s, i):
  depth = 0
  n = len(s)
  while i < n:
    c = s[i]
    if c == '#':
      i = s.find('\n', i)
      if i < 0:
        return n
    elif c == '"':
      i += 1
      while s[i] != '"':
        i += 2 if s[i] == '\\' else 1
    elif c == '{':
      depth += 1
    elif c == '}':
      depth -= 1
      if depth == 0:
        return i + 1
    i += 1
  raise ValueError('unbalanced')


NOT_TARGETS = {'if', 'foreach', 'template', 'config', 'forward_variables_from'}
TEST_TEMPLATES = {'test', 'fuzzer_test', 'mojolpm_fuzzer_test', 'v8_fuzzer',
                  'blink_fuzzer_test', 'jumbo_test', 'perfetto_unittest_source_set'}


def strip(s):
  out, pos, removed = [], 0, 0
  for m in iter(lambda: BLOCK.search(s, pos), None):
    kind = m.group(2)
    if kind == 'template':
      e = block_end(s, m.end() - 2)
      out.append(s[pos:e])
      pos = e
      continue
    if kind in NOT_TARGETS or kind.startswith('set_defaults'):
      out.append(s[pos:m.end()])
      pos = m.end()
      continue
    e = block_end(s, m.end() - 2)
    body = s[m.end():e]
    if kind in TEST_TEMPLATES or re.search(r'^\s*testonly = true', body, re.M):
      out.append(s[pos:m.start()])
      pos = e
      removed += 1
    else:
      out.append(s[pos:e])
      pos = e
  out.append(s[pos:])
  return ''.join(out), removed


def main():
  total = 0
  for path in sys.argv[1:]:
    s = open(path).read()
    try:
      t, n = strip(s)
    except (ValueError, IndexError):
      print('skipped', path)
      continue
    if n:
      open(path, 'w').write(t)
      total += n
  print('removed', total)


if __name__ == '__main__':
  main()
