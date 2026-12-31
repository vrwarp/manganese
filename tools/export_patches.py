#!/usr/bin/env python3
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""Writes patches/ from a Chromium tree. Run through export_patches.sh.

  export_patches.py <chromium src> <cache> <repository>

The tree is compared with the files of the tarball it was unpacked from, not
with git, which does not track all of it. A changed file is one newer than the
tarball's files or one the tarball does not have. <cache> keeps the tarball's
file names and the originals of changed files; what is not there yet is read
from the tarball, taken from <cache>/../dl or downloaded.
"""
import fnmatch
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile

sys.dont_write_bytecode = True
from strip_testonly import strip  # noqa: E402

# Downloaded by setup.sh, or written by the build.
PRUNE = {'.git', 'out', 'third_party/llvm-build', 'third_party/rust-toolchain',
         'third_party/node/linux', 'third_party/emsdk',
         'build/linux/debian_bullseye_amd64-sysroot',
         'build/linux/debian_bullseye_i386-sysroot'}
# engine/ holds these whole.
ENGINE = ('manganese/', 'third_party/blink/renderer/manganese/')
IGNORE = ('*.orig', '*.rej', '*.gch', '*.pyc', '.gitignore', '*/.gitignore')


def ignored(path):
  return (path == 'BUILD.gn' or path.startswith(ENGINE) or
          any(fnmatch.fnmatchcase(path, i) for i in IGNORE))


def excluded(path):
  """Whether setup.sh leaves the path in the tarball."""
  return any(fnmatch.fnmatchcase(path, e) or fnmatch.fnmatchcase(path, '*/' + e)
             for e in os.environ['CHROMIUM_EXCLUDE'].split('\n'))


def write_lines(path, lines):
  with open(path, 'w', errors='surrogateescape') as f:
    f.write(''.join(line + '\n' for line in lines))


def read_tarball(cache, wanted):
  """Saves the wanted files and the list of all of them."""
  local = os.path.join(cache, '..', 'dl', os.environ['CHROMIUM_TARBALL'])
  if os.path.exists(local):
    source = ['cat', local]
  else:
    source = ['curl', '-fsS', os.environ['CHROMIUM_URL']]
  print('reading the tarball for %d files; this takes minutes' % len(wanted),
        flush=True)
  fetch = subprocess.Popen(source, stdout=subprocess.PIPE)
  xz = subprocess.Popen(['xz', '-dc'], stdin=fetch.stdout,
                        stdout=subprocess.PIPE)
  fetch.stdout.close()
  names = []
  with tarfile.open(fileobj=xz.stdout, mode='r|') as tar:
    for member in tar:
      path = member.name.partition('/')[2]
      if member.isdir() or not path or '..' in path.split('/') or excluded(path):
        continue
      names.append(path)
      if path in wanted and member.isfile():
        dst = os.path.join(cache, 'files', path)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst + '.part', 'wb') as f:
          shutil.copyfileobj(tar.extractfile(member), f)
        os.chmod(dst + '.part', 0o755 if member.mode & 0o100 else 0o644)
        os.replace(dst + '.part', dst)
  # The stream's padding.
  while xz.stdout.read(1 << 20):
    pass
  if xz.wait() or fetch.wait():
    sys.exit('export_patches.py: could not read the whole tarball')
  write_lines(os.path.join(cache, 'names.txt'), names)
  return set(names)


def walk(src):
  """Yields each file of the tree and whether it is newer than the tarball's."""
  unpacked = os.stat(os.path.join(src, 'LICENSE')).st_mtime
  stack = ['']
  while stack:
    directory = stack.pop()
    with os.scandir(os.path.join(src, directory)) as entries:
      for entry in entries:
        path = directory + entry.name
        if path in PRUNE or entry.name == '__pycache__':
          continue
        if entry.is_dir(follow_symlinks=False):
          stack.append(path + '/')
        else:
          info = entry.stat(follow_symlinks=False)
          yield path, info.st_mtime > unpacked, entry.is_symlink()


def main():
  src, cache, repo = sys.argv[1:]
  os.makedirs(os.path.join(cache, 'files'), exist_ok=True)
  present, newer, links = set(), set(), set()
  for path, is_newer, is_link in walk(src):
    present.add(path)
    if is_newer:
      newer.add(path)
    if is_link:
      links.add(path)

  def cached(path):
    return os.path.join(cache, 'files', path)

  try:
    with open(os.path.join(cache, 'names.txt'), errors='surrogateescape') as f:
      names = set(f.read().split('\n')) - {''}
  except FileNotFoundError:
    names = read_tarball(cache, {p for p in newer if not ignored(p)})

  # Changed, added and deleted files.
  deleted = {p for p in names - present
             if not ignored(p) and not p.startswith(tuple(d + '/' for d in PRUNE))
             and not os.path.lexists(os.path.join(src, p))}
  paths = {p for p in newer | (present - names) if not ignored(p)} | deleted
  for p in sorted(paths & links - names):
    print('warning: symlink not exported:', p)
  paths -= links
  wanted = {p for p in paths & names if not os.path.exists(cached(p))}
  if wanted:
    read_tarball(cache, wanted)

  stripped = []
  with tempfile.TemporaryDirectory() as work:
    for side in 'ab':
      os.mkdir(os.path.join(work, side))

    def put(side, path, source):
      dst = os.path.join(work, side, path)
      os.makedirs(os.path.dirname(dst), exist_ok=True)
      shutil.copy(source, dst)
      return dst

    for path in sorted(paths):
      old = cached(path) if path in names else None
      new = None if path in deleted else os.path.join(src, path)
      if old and new:
        with open(old, 'rb') as a, open(new, 'rb') as b:
          if a.read() == b.read():
            continue
      if old:
        a = put('a', path, old)
        if os.path.basename(path) == 'BUILD.gn' and new:
          with open(a, encoding='utf-8', errors='surrogateescape',
                    newline='') as f:
            text = f.read()
          try:
            text, removed = strip(text)
          except (ValueError, IndexError):
            removed = 0
          if removed:
            stripped.append(path)
            with open(a, 'w', encoding='utf-8', errors='surrogateescape',
                      newline='') as f:
              f.write(text)
      if new:
        put('b', path, new)

    # Unlike diff, git's format can say that an empty file was added, which
    # some stubs are.
    env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull,
               GIT_CONFIG_SYSTEM=os.devnull)
    patch = os.path.join(repo, 'patches',
                         'chromium-%s.patch' % os.environ['CHROMIUM_VERSION'])
    os.makedirs(os.path.dirname(patch), exist_ok=True)
    with open(patch, 'wb') as out:
      status = subprocess.run(
          ['git', 'diff', '--no-index', '--no-prefix', '--no-renames',
           '--no-color', '--binary', 'a', 'b'],
          cwd=work, env=env, stdout=out).returncode
    if status not in (0, 1):
      sys.exit('export_patches.py: git diff failed')
  write_lines(os.path.join(repo, 'patches', 'strip_testonly.txt'), stripped)
  print('%d files to strip, %d bytes of patch' %
        (len(stripped), os.path.getsize(patch)))


if __name__ == '__main__':
  main()
