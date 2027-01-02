#!/usr/bin/env python3
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.

"""Writes webgl_calls.h: each call of Chromium's GLES2Interface that Emscripten's GL
has too, handed on to that.

    webgl_calls.py <chromium src> <emsdk dir>

To be run again when Chromium's interface changes.
"""

import pathlib
import re
import sys

# By other names there.
ALIASES = {
    'BeginQueryEXT': 'BeginQuery',
    'BindVertexArrayOES': 'BindVertexArray',
    'BlitFramebufferCHROMIUM': 'BlitFramebuffer',
    'DeleteQueriesEXT': 'DeleteQueries',
    'DeleteVertexArraysOES': 'DeleteVertexArrays',
    'DrawArraysInstancedANGLE': 'DrawArraysInstanced',
    'DrawBuffersEXT': 'DrawBuffers',
    'DrawElementsInstancedANGLE': 'DrawElementsInstanced',
    'EndQueryEXT': 'EndQuery',
    'GenQueriesEXT': 'GenQueries',
    'GenVertexArraysOES': 'GenVertexArrays',
    'GetQueryObjectuivEXT': 'GetQueryObjectuiv',
    'GetQueryivEXT': 'GetQueryiv',
    'IsQueryEXT': 'IsQuery',
    'IsVertexArrayOES': 'IsVertexArray',
    'RenderbufferStorageMultisampleCHROMIUM': 'RenderbufferStorageMultisample',
    'TexStorage2DEXT': 'TexStorage2D',
    'VertexAttribDivisorANGLE': 'VertexAttribDivisor',
}
# Done by hand in webgl.cc.
BY_HAND = {'GetString', 'GetIntegerv', 'GetProgramiv', 'GetError',
           'RenderbufferStorage'}
VENDOR = re.compile(r'(CHROMIUM|ANGLE|EXT|OES|KHR|WEBGL|AMD|INTERNAL|OVR)$')


def main(src, emsdk):
  text = (pathlib.Path(src) / 'gpu/command_buffer/client/'
          'gles2_interface_autogen.h').read_text()
  library = pathlib.Path(emsdk) / 'upstream/emscripten/src/lib'
  known = '\n'.join(p.read_text() for p in library.glob('libwebgl*.js'))
  passed_on = set()
  for group in re.findall(r"\[\d+, '([\w \[\]*]+)'", known):
    passed_on |= {name[0].upper() + re.sub(r'\W', '', name[1:])
                  for name in group.split()}
  declared, methods = [], []
  for result, name, parameters in re.findall(
      r'virtual\s+([\w\s\*]+?)(\w+)\(([^)]*)\)\s*(?:=\s*0|\{[^}]*\});', text):
    gl = ALIASES.get(name, name)
    if (name == gl and VENDOR.search(name)) or not (
        re.search(rf"\bgl{gl}\b", known) or gl in passed_on):
      continue
    parameters = ' '.join(parameters.split())
    names = [re.search(r'(\w+)$', p.strip())[1]
             for p in parameters.split(',') if p.strip()]
    declared.append(f'{result.strip()} emscripten_gl{gl}({parameters});')
    if name in BY_HAND:
      continue
    answer = '' if result.strip() == 'void' else 'return '
    methods.append(f'  {result.strip()} {name}({parameters}) override {{\n'
                   f'    Use();\n'
                   f'    {answer}emscripten_gl{gl}({", ".join(names)});\n  }}')
  print('''// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Written by tools/webgl_calls.py. Included by webgl.cc alone.

extern "C" {''')
  print('\n'.join(sorted(set(declared))))
  print('''}  // extern "C"

namespace manganese {

class WebGlCalls : public gpu::gles2::GLES2InterfaceStub {
 public:
''' + '\n'.join(methods) + '''

 protected:
  // Makes this context the one that the calls are for.
  virtual void Use() = 0;
};

}  // namespace manganese''')
  print(len(methods), 'calls', file=sys.stderr)


if __name__ == '__main__':
  if len(sys.argv) != 3:
    sys.exit(__doc__)
  main(*sys.argv[1:])
