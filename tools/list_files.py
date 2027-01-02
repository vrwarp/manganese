#!/usr/bin/env python3
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""Lists the files of a static copy of the app, for its service worker (sw.js):

  list_files.py <site dir>

writes files.json there. The workflow that publishes docs/ runs it.
"""
import hashlib
import json
import pathlib
import sys

site = pathlib.Path(sys.argv[1])
# Pages beside the app, what the browser fetches by itself, and notices.
LEFT_OUT = ('sw.js', 'media-sw.js', 'notifications-sw.js',
            'files.json', 'bench.html', 'bench.js', 'compare.html',
            'compare.js', 'jit-bench.html', 'jit-bench.js', 'LICENSE',
            'THIRD_PARTY_LICENSE.chromium', 'dist/NOTICES.txt',
            'pwa-install/LICENSE.txt')
files = {}
for path in sorted(site.rglob('*')):
  name = path.relative_to(site).as_posix()
  if (path.is_file() and name not in LEFT_OUT and
      # DevTools and what shows PDFs are fetched when they are first used.
      not name.startswith(('.', 'isolation/', 'dist/devtools/', 'dist/pdfjs/'))):
    files[name] = hashlib.sha256(path.read_bytes()).hexdigest()
version = hashlib.sha256(json.dumps(files).encode()).hexdigest()[:8]
(site / 'files.json').write_text(
    json.dumps({'version': version, 'files': files}, indent=1) + '\n')
print(f'{version}: {len(files)} files')
