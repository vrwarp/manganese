#!/usr/bin/env python3
# Copyright 2026 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

"""Writes the license notices that must accompany the engine.

    notices.py <chromium src> <build dir> <output file>

They are those of every third-party directory the build read a file from, by
ninja's record of it, which may name a few more than the engine contains.
"""

import pathlib
import re
import sys

LICENSE_NAMES = ('LICENSE', 'LICENSE.txt', 'LICENSE.md', 'COPYING', 'LICENCE',
                 'LICENSE.TXT', 'license.html', 'COPYRIGHT')


# Folders of components, and tools, rather than components.
NOT_A_COMPONENT = ('third_party/blink', 'third_party/llvm-build',
                   'third_party/rust', 'third_party/rust-toolchain',
                   'v8/third_party/v8')


def fields(readme):
  """The "Name: value" fields of a README.chromium, one dict per dependency."""
  found = {}
  for line in readme.read_text(errors='replace').splitlines():
    if 'DEPENDENCY DIVIDER' in line and found:
      yield found
      found = {}
    match = re.match(r'(Name|URL|License|License File|Shipped):\s*(.*)', line)
    if match:
      found.setdefault(match[1], match[2].strip())
  if found:
    yield found


def main(src, build, output):
  src = pathlib.Path(src).resolve()
  build = pathlib.Path(build).resolve()
  log = (build / '.ninja_deps').read_bytes()
  paths = {(build / p.decode()).resolve() for p in
           re.findall(rb'[\w@+.,/-]{6,}\.(?:cc|cpp|cxx|c|h|hpp|inc)\b', log)}
  folders = set()
  for path in paths:
    for folder in path.parents:
      if src not in folder.parents or folder in folders or (
          folder == build or build in folder.parents):
        break
      folders.add(folder)
  # First what tools/build_tls.sh takes from elsewhere.
  repository = pathlib.Path(__file__).resolve().parent.parent
  notices = {path.read_text().strip(): [path.stem] for path in
             sorted((repository / 'tls').glob('*.LICENSE'))}
  missing = []
  for folder in sorted(folders):
    readme = folder / 'README.chromium'
    third_party = folder.parent.name == 'third_party'
    if str(folder.relative_to(src)) in NOT_A_COMPONENT:
      continue
    entries = list(fields(readme)) if readme.exists() else []
    if not entries and third_party:
      entries = [{'Name': folder.name}]
    for entry in entries:
      names = [n.strip() for n in
               re.split(r'[,;]', entry.get('License File', '')) if n.strip()]
      files = [src / n[2:] if n.startswith('//') else folder / n for n in names]
      files = [f for f in files if f.is_file()]
      if not files:
        files = [folder / n for n in LICENSE_NAMES if (folder / n).is_file()][:1]
      where = str(folder.relative_to(src))
      if not files:
        missing.append((where, entry.get('License', '?')))
        continue
      text = '\n\n'.join(f.read_text(errors='replace').strip() for f in files)
      title = f"{entry.get('Name', where)} ({where})"
      url = entry.get('URL', '')
      notices.setdefault(text, []).append(f'{title}\n  {url}' if url else title)
  with open(output, 'w') as out:
    out.write('manganese contains Chromium (THIRD_PARTY_LICENSE.chromium) and '
              'the following.\nThe fonts are under dist/fonts/OFL.txt.\n')
    for text, titles in sorted(notices.items(), key=lambda n: n[1][0].lower()):
      out.write('\n' + '=' * 78 + '\n' + '\n'.join(titles) + '\n\n' + text + '\n')
  print(f'{sum(map(len, notices.values()))} components, {len(notices)} texts')
  for where, kind in missing:
    print(f'no license file: {where} ({kind})')


if __name__ == '__main__':
  if len(sys.argv) != 4:
    sys.exit(__doc__)
  main(*sys.argv[1:])
