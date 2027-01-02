// Copyright 2027 The manganese authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Has each function of a module note that it ran: profile IN OUT ADDRESS. The
// byte at ADDRESS and its number is then 1. Also says what the module has.

#include "wasm.h"

int main(int argc, char** argv) {
  Module m;
  m.Read(argv[1]);
  const uint64_t base = strtoull(argv[3], nullptr, 0);
  uint64_t calls = 0, blocks = 0, locals = 0, direct = 0;
  for (const Body& b : m.bodies) {
    Walk(b.code, b.end, [&](auto*, int op, Immediate i, auto* at, auto*) {
      calls += op == 0x10 || op == 0x11;
      direct += op == 0x10;
      blocks += op == 2 || op == 3 || op == 4;
      locals += op == 0x20;
    });
  }
  std::vector<bool> taken(m.functions.size());
  size_t distinct = 0;
  for (uint32_t f : m.table) {
    distinct += !taken[f];
    taken[f] = true;
  }
  printf("%zu functions, %zu imported; %lu calls, %lu direct; %lu blocks; "
         "table %zu from %u of %u (%zu functions), maximum %d\n",
         m.bodies.size(), size_t(m.imported_functions), calls, direct, blocks,
         m.table.size(), m.table_offset, m.table_minimum, distinct,
         m.table_has_maximum);
  size_t i = 0;
  for (const Global& g : m.globals) {
    if (g.is_mutable) {
      printf("global %zu is mutable, type %x\n", i, g.type);
    }
    ++i;
  }
  Bytes code;
  PutU(code, m.bodies.size());
  uint32_t index = m.imported_functions;
  for (const Body& b : m.bodies) {
    Bytes note = {0x41, 0, 0x41, 1, 0x3a, 0};
    PutU(note, base + index++);
    PutU(code, (b.end - b.start) + note.size());
    Put(code, b.start, b.code);
    Put(code, note);
    Put(code, b.code, b.end);
  }
  Bytes out(m.file.begin(), m.file.begin() + 8);
  m.sections[10] = code;
  for (int id : {1, 2, 3, 4, 5, 13, 6, 7, 8, 9, 12, 10, 11}) {
    if (!m.sections[id].empty()) {
      PutSection(out, id, m.sections[id]);
    }
  }
  WriteFile(argv[2], out);
}
