#!/usr/bin/env python3
"""Reads `gn gen` output with unresolved dependencies and removes the targets
that have them, when they are plainly tests; prints the rest."""
import re
import sys
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from strip_testonly import BLOCK, block_end  # noqa: E402

pairs = re.findall(r'^(//[^\n(]+)\([^\n]*\)\n  needs (//[^\n(]+)\(', sys.stdin.read(), re.M)
rest = set()
removed = 0
for label, dep in sorted(set(pairs)):
  path, name = label[2:].split(':')
  test = re.search(r'test|fuzz|perf|benchmark|_mock|mocks|corpus|example|demo', name)
  if not test and '--all' not in sys.argv:
    rest.add((label, dep))
    continue
  f = path + '/BUILD.gn'
  try:
    s = open(f).read()
  except OSError:
    continue
  pos = 0
  while (m := BLOCK.search(s, pos)):
    if m.group(3).strip('"') == name:
      s = s[:m.start()] + s[block_end(s, m.end() - 2):]
      removed += 1
      break
    pos = m.end()
  else:
    rest.add((label, dep, 'NOTFOUND'))
  open(f, 'w').write(s)
print('removed', removed)
for r in sorted(rest):
  print(*r)
