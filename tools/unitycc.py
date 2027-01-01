#!/usr/bin/env python3
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""Compiles a unit unity.py wrote.

Sources that were never meant to share a translation unit collide. When a unit
fails, the sources the errors are in are compiled alone, and the rest together
again; the objects are linked into the one ninja expects. What had to be
separated is remembered next to the unit. An error in a source that is alone
is a real one.
"""
import os
import re
import subprocess
import sys


def scope_directive(path, text):
  """Generated bindings each say `using namespace` of their own callbacks, which
  are named alike in all of them. Says it inside each function instead, and
  gives constants names of their own."""
  stem = os.path.splitext(os.path.basename(path))[0]
  names = set(re.findall(r'^(?:static )?const(?:expr)? [^=(\n]*?\b(k\w+)(?:\[\])? ?[={]', text, re.M))
  m = re.search(r'^using namespace (v8_\w+);$', text, re.M)
  if m:
    head, tail = text[:m.start()], text[m.end():]
    tail = re.sub(r'^(?!namespace|static|struct|class|enum|switch|else|\}|\{)(\S[^=\n]*\) (?:const )?\{)$',
                  r'\1 using namespace %s;' % m.group(1), tail, flags=re.M)
    text = head + tail
  return ''.join('#define %s %s_%s\n' % (n, n, stem) for n in names) + text + \
      ''.join('\n#undef %s' % n for n in names) + '\n'


def join(clang, output, parts):
  """Links `parts` into the object `output`. wasm-ld does not do that with uses
  of thread-local variables from elsewhere, so gives it weak ones, which the
  real ones replace in the final link."""
  lld = [os.path.join(os.path.dirname(clang), 'wasm-ld'), '-r', '--no-demangle',
         '--error-limit=0', '-o', output]
  result = subprocess.run([*lld, *parts], capture_output=True, text=True)
  if result.returncode == 0:
    return
  names = sorted(set(re.findall(
      r'relocation R_WASM_MEMORY_ADDR_TLS_SLEB cannot be used against an '
      r'undefined symbol `(\w+)`', result.stderr)))
  if not names:
    sys.stderr.write(result.stderr)
    sys.exit(1)
  weak = output + '.weak.o'
  # Pointers, as all of them are so far.
  source = ''.join('__attribute__((weak)) _Thread_local void* v%d __asm__("%s");\n'
                   % named for named in enumerate(names))
  subprocess.run([clang, '--target=wasm32-unknown-emscripten', '-pthread', '-x',
                  'c', '-c', '-', '-o', weak], input=source, text=True, check=True)
  subprocess.run([*lld, *parts, weak], check=True)
  os.remove(weak)


def main():
  command = sys.argv[1:]
  source = command[command.index('-c') + 1]
  output = command[command.index('-o') + 1]
  depfile = command[command.index('-MF') + 1]
  sources = re.findall(r'^#include "(.*)"$', open(source).read(), re.M)
  apart_file = source + '.apart'
  apart = []
  if os.path.exists(apart_file):
    apart = [s for s in open(apart_file).read().split('\n') if s in sources]
  parts, deps, serial = [], [], [0]
  scoped = {}
  if '/renderer/bindings/' in source:
    for n, s in enumerate(sources):
      text = scope_directive(s, open(s).read())
      if text:
        scoped[s] = '%s.scoped%d.cc' % (source, n)
        open(scoped[s], 'w').write(text)

  def compile_part(members):
    n = serial[0]
    serial[0] += 1
    whole = len(members) == len(sources) and not scoped
    unit = source if whole else '%s.%d.cc' % (source, n)
    if unit != source:
      if len(members) == 1:
        unit = members[0]
      else:
        open(unit, 'w').write(''.join(
            '#include "%s"\n' % os.path.abspath(scoped.get(m, m))
            for m in members))
    obj, dep = '%s.%d.o' % (output, n), '%s.%d.d' % (output, n)
    args = list(command)
    args[args.index('-c') + 1] = unit
    args[args.index('-o') + 1] = obj
    args[args.index('-MF') + 1] = dep
    result = subprocess.run(args + ['-ferror-limit=0'], capture_output=True,
                            text=True, errors='replace')
    if result.returncode == 0:
      parts.append(obj)
      deps.append(dep)
      return None
    return result.stderr

  originals = {os.path.abspath(v): k for k, v in scoped.items()}
  failures = []
  together = [s for s in sources if s not in apart]
  while together:
    errors = compile_part(together)
    if errors is None:
      break
    if len(together) == 1:
      failures.append(errors)
      break
    blamed = set()
    for m in re.finditer(r'^(\S+?):\d+:\d+: (?:fatal )?error: ', errors, re.M):
      p = os.path.abspath(m.group(1))
      p = originals.get(p, p)
      if p in together:
        blamed.add(p)
    if not blamed:
      # In a header, on behalf of whoever included it last.
      for m in re.finditer(r'^In file included from (\S+?):\d+[:,]', errors, re.M):
        p = os.path.abspath(m.group(1))
        p = originals.get(p, p)
        if p in together:
          blamed.add(p)
    if not blamed or len(blamed) == len(together):
      blamed = set(together[len(together) // 2:]) if len(together) > 2 else {together[-1]}
    apart += [s for s in together if s in blamed]
    together = [s for s in together if s not in blamed]
  for s in apart:
    errors = compile_part([s])
    if errors is not None:
      failures.append(errors)
  if failures:
    # All of them, so one pass reports everything there is to fix.
    sys.stderr.write('\n'.join(failures))
    return 1
  if apart:
    open(apart_file, 'w').write('\n'.join(apart))
  if len(parts) == 1:
    os.replace(parts[0], output)
  else:
    join(command[0], output, parts)
    for p in parts:
      os.remove(p)
  seen = set(scoped)
  for d in deps:
    text = open(d).read().replace('\\\n', ' ')
    seen.update(f for f in text.split(':', 1)[1].split()
                # Ours, and newer than the compile's start: ninja would compile
                # everything again each time.
                if not os.path.abspath(f).startswith(
                    os.path.abspath(source) + '.'))
    os.remove(d)
  for name in scoped.values():
    os.remove(name)
  with open(depfile, 'w') as f:
    f.write('%s: %s\n' % (output, ' '.join(sorted(seen))))
  return 0


if __name__ == '__main__':
  sys.exit(main())
