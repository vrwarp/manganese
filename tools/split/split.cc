// Copyright 2027 The manganese authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Splits the engine: split IN USED OUT PIECES MAP [BYTES]
//
// A browser keeps several times as much for a module as its file has, for every
// function, and most of ours never run. OUT has those that did (USED, a byte for
// each, from profile.cc). The others are in PIECES, modules of about BYTES of
// code each. What is called by way of the table finds a stub there, which has
// the host load the piece (manganese_load_piece()); that puts the functions
// into the table. After that no stub is between, nor is JavaScript ever on the
// stack while one of them runs, as then it could not be suspended.
//
// PIECES: how many, as 32 bits, then where each ends, then the modules. MAP says
// for each function of OUT which one of IN it was; in a piece they have names.

#include <map>
#include <unordered_map>

#include "wasm.h"

namespace {

constexpr char kLoad[] = "manganese_load_piece";
constexpr char kTable[] = "__indirect_function_table";

Module m;
uint32_t load = ~0u;             // The import.
std::vector<uint8_t> hot;        // By function.
std::vector<int> piece_of;       // By function; -1 for those that stay.
std::vector<uint32_t> new_index; // In OUT, by function.
std::vector<uint32_t> slot;      // In the table, by function; 0 for none.
std::vector<uint32_t> table;     // What it has, from m.table_offset on.
constexpr uint32_t kHelper = 1u << 31;  // In `table`: one of the helpers.

// Functions that OUT gets for the pieces.
struct Helper {
  uint32_t type;
  Bytes body;
  uint32_t slot = 0;
};
std::vector<Helper> helpers;
std::map<std::pair<int, uint32_t>, uint32_t> helper_for;

uint32_t AddSlot(uint32_t what) {
  table.push_back(what);
  return m.table_offset + table.size() - 1;
}

uint32_t SlotOf(uint32_t function) {
  if (!slot[function]) {
    slot[function] = AddSlot(function);
  }
  return slot[function];
}

uint32_t TypeFor(const Bytes& parameters, const Bytes& results) {
  for (size_t i = 0; i < m.types.size(); ++i) {
    if (m.types[i].parameters == parameters && m.types[i].results == results) {
      return i;
    }
  }
  Fail("no type for a helper");
}

enum { kGetGlobal, kSetGlobal, kForward };

// The helper's number. A variable the modules shared would be slower for OUT too,
// which uses the stack's pointer everywhere; and what is imported may suspend,
// which only a call of OUT's own surely can.
uint32_t HelperFor(int kind, uint32_t index) {
  auto [it, is_new] = helper_for.insert({{kind, index}, helpers.size()});
  if (is_new) {
    Helper one;
    one.body.push_back(0);  // No locals.
    if (kind == kForward) {
      one.type = m.functions[index];
      for (size_t i = 0; i < m.types[one.type].parameters.size(); ++i) {
        one.body.push_back(0x20);
        PutU(one.body, i);
      }
      one.body.push_back(0x10);
    } else if (kind == kGetGlobal) {
      one.type = TypeFor({}, {m.globals[index].type});
      one.body.push_back(0x23);
    } else {
      one.type = TypeFor({m.globals[index].type}, {});
      one.body.insert(one.body.end(), {0x20, 0, 0x24});
    }
    PutU(one.body, index);
    one.body.push_back(0x0b);
    one.slot = AddSlot(kHelper | helpers.size());
    helpers.push_back(one);
  }
  return it->second;
}

void PutIndirect(Bytes& out, bool is_return, uint32_t type, uint32_t slot) {
  out.push_back(0x41);
  PutS(out, slot);
  out.push_back(is_return ? 0x13 : 0x11);
  PutU(out, type);
  out.push_back(0);
}

const Body& BodyOf(uint32_t function) {
  return m.bodies[function - m.imported_functions];
}

void PutBody(Bytes& section, const Bytes& body) {
  PutU(section, body.size());
  Put(section, body);
}

Bytes PieceOf(const std::vector<uint32_t>& functions) {
  std::unordered_map<uint32_t, uint32_t> own;
  for (uint32_t f : functions) {
    own[f] = own.size();
  }
  std::unordered_map<uint32_t, uint32_t> types;
  std::vector<uint32_t> type_list;
  auto type = [&](uint32_t old) {
    auto [it, is_new] = types.insert({old, type_list.size()});
    if (is_new) {
      type_list.push_back(old);
    }
    return it->second;
  };
  Bytes declared, code;
  PutU(declared, functions.size());
  PutU(code, functions.size());
  for (uint32_t f : functions) {
    PutU(declared, type(m.functions[f]));
    const Body& b = BodyOf(f);
    Bytes body(b.start, b.code);
    const uint8_t* done = b.code;
    Walk(b.code, b.end, [&](auto* start, int op, Immediate immediate, auto* at,
                            auto* after) {
      if (immediate == Immediate::kNone) {
        return;
      }
      const uint8_t* p = at;
      Put(body, done, start);
      done = after;
      if (immediate == Immediate::kSignedType) {
        Put(body, start, at);
        PutS(body, type(ReadS(p)));
      } else if (immediate == Immediate::kType) {
        body.push_back(op);
        PutU(body, type(ReadU(p)));
        Put(body, p, after);
      } else if (immediate == Immediate::kGlobal) {
        const uint32_t g = ReadU(p);
        if (!m.globals[g].is_mutable) {
          Put(body, m.globals[g].init.data(),
              m.globals[g].init.data() + m.globals[g].init.size() - 1);
        } else {
          const Helper& h =
              helpers[HelperFor(op == 0x23 ? kGetGlobal : kSetGlobal, g)];
          PutIndirect(body, false, type(h.type), h.slot);
        }
      } else {
        const uint32_t callee = ReadU(p);
        if (auto it = own.find(callee); it != own.end()) {
          body.push_back(op);
          PutU(body, it->second);
        } else {
          PutIndirect(body, op == 0x12, type(m.functions[callee]),
                      callee < m.imported_functions
                          ? helpers[HelperFor(kForward, callee)].slot
                          : SlotOf(callee));
        }
      }
    });
    Put(body, done, b.end);
    PutBody(code, body);
  }

  Bytes out(m.file.begin(), m.file.begin() + 8);
  Bytes section;
  PutU(section, type_list.size());
  for (uint32_t t : type_list) {
    section.push_back(0x60);
    PutU(section, m.types[t].parameters.size());
    Put(section, m.types[t].parameters);
    PutU(section, m.types[t].results.size());
    Put(section, m.types[t].results);
  }
  PutSection(out, 1, section);

  section.clear();
  PutU(section, 2);
  for (const Import& one : m.imports) {
    if (one.kind == 2) {
      PutName(section, "e");
      PutName(section, "m");
      section.push_back(2);
      Put(section, one.description);
    }
  }
  PutName(section, "e");
  PutName(section, "t");
  section.insert(section.end(), {1, 0x70, 0});
  PutU(section, 1);  // At least; how many there are is not known yet.
  PutSection(out, 2, section);
  PutSection(out, 3, declared);

  // Called once all pieces have said what they need from the table.
  Bytes segments;
  uint32_t count = 0;
  for (uint32_t f : functions) {
    if (slot[f]) {
      ++count;
      segments.insert(segments.end(), {0, 0x41});
      PutS(segments, slot[f]);
      segments.insert(segments.end(), {0x0b, 1});
      PutU(segments, own[f]);
    }
  }
  section.clear();
  PutU(section, count);
  Put(section, segments);
  PutSection(out, 9, section);
  PutSection(out, 10, code);

  Bytes names, map;
  PutU(map, functions.size());
  for (uint32_t f : functions) {
    PutU(map, own[f]);
    PutName(map, "f" + std::to_string(f));
  }
  PutName(names, "name");
  names.push_back(1);
  PutU(names, map.size());
  Put(names, map);
  PutSection(out, 0, names);
  return out;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 6) {
    Fail("IN USED OUT PIECES MAP [BYTES]");
  }
  m.Read(argv[1]);
  const size_t limit = argc > 6 ? atoi(argv[6]) : 128 * 1024;
  const uint32_t all = m.functions.size();
  const uint32_t imported = m.imported_functions;
  hot.resize(all);
  FILE* f = fopen(argv[2], "rb");
  if (!f || fread(hot.data(), 1, all, f) == 0) {
    Fail("cannot read which are used");
  }
  fclose(f);
  for (uint32_t i = 0, n = 0; i < m.imports.size(); ++i) {
    if (m.imports[i].kind == 0) {
      hot[n] = 1;
      if (m.imports[i].name == kLoad) {
        load = n;
      }
      ++n;
    }
  }
  if (load == ~0u) {
    Fail("the engine does not import manganese_load_piece");
  }
  // What the host calls, and what has to be where the data is.
  for (const Export& one : m.exports) {
    if (one.kind == 0) {
      hot[one.index] = 1;
    }
  }
  if (!m.sections[8].empty()) {
    const uint8_t* p = m.sections[8].data();
    hot[ReadU(p)] = 1;
  }
  for (uint32_t i = imported; i < all; ++i) {
    Walk(BodyOf(i).code, BodyOf(i).end,
         [&](auto* start, int op, Immediate, auto* at, auto*) {
           const uint8_t* p = at;
           if (op == 0xd2) {
             hot[i] = 1;
             hot[ReadU(p)] = 1;
           } else if (op == 0xfc) {
             const uint64_t sub = ReadU(p);
             if (sub == 8 || sub == 9 || sub == 12 || sub == 13) {
               hot[i] = 1;
             }
           }
         });
  }

  table = m.table;
  slot.resize(all);
  for (size_t i = 0; i < table.size(); ++i) {
    slot[table[i]] = m.table_offset + i;
  }

  // Neighbors come from the same source, and are needed together.
  piece_of.assign(all, -1);
  std::vector<std::vector<uint32_t>> pieces;
  size_t size = limit;
  for (uint32_t i = imported; i < all; ++i) {
    if (hot[i]) {
      continue;
    }
    if (size >= limit) {
      pieces.emplace_back();
      size = 0;
    }
    pieces.back().push_back(i);
    piece_of[i] = pieces.size() - 1;
    size += BodyOf(i).end - BodyOf(i).start;
  }

  new_index.assign(all, ~0u);
  std::vector<uint32_t> staying;
  uint32_t next = 0;
  for (uint32_t i = 0; i < all; ++i) {
    if (hot[i]) {
      new_index[i] = next++;
      if (i >= imported) {
        staying.push_back(i);
      }
    }
  }

  std::vector<Bytes> bodies;
  for (uint32_t i : staying) {
    const Body& b = BodyOf(i);
    Bytes body(b.start, b.code);
    const uint8_t* done = b.code;
    Walk(b.code, b.end, [&](auto* start, int op, Immediate immediate, auto* at,
                            auto* after) {
      if (immediate != Immediate::kFunction) {
        return;
      }
      Put(body, done, start);
      done = after;
      const uint8_t* p = at;
      const uint32_t callee = ReadU(p);
      if (hot[callee]) {
        body.push_back(op);
        PutU(body, new_index[callee]);
      } else {
        PutIndirect(body, op == 0x12, m.functions[callee], SlotOf(callee));
      }
    });
    Put(body, done, b.end);
    bodies.push_back(std::move(body));
  }

  // Twice, as a later piece may call what an earlier one has.
  for (const auto& one : pieces) {
    PieceOf(one);
  }
  Bytes ends, modules;
  for (const auto& one : pieces) {
    Put(modules, PieceOf(one));
    for (int shift = 0; shift < 32; shift += 8) {
      ends.push_back(modules.size() >> shift);
    }
  }
  Bytes packed;
  for (int shift = 0; shift < 32; shift += 8) {
    packed.push_back(pieces.size() >> shift);
  }
  Put(packed, ends);
  Put(packed, modules);
  WriteFile(argv[4], packed);

  // The stubs, and what each place of the table begins with.
  Bytes declared, code, elements;
  uint32_t stubs = 0;
  std::vector<uint32_t> types;
  const uint32_t first_helper = next;
  const uint32_t first_stub = next + helpers.size();
  for (uint32_t i : staying) {
    types.push_back(m.functions[i]);
  }
  for (const Helper& one : helpers) {
    types.push_back(one.type);
    bodies.push_back(one.body);
  }
  PutU(elements, 1);
  elements.insert(elements.end(), {0, 0x41});
  PutS(elements, m.table_offset);
  elements.push_back(0x0b);
  PutU(elements, table.size());
  for (size_t i = 0; i < table.size(); ++i) {
    const uint32_t what = table[i];
    if (what & kHelper) {
      PutU(elements, first_helper + (what & ~kHelper));
    } else if (hot[what]) {
      PutU(elements, new_index[what]);
    } else {
      PutU(elements, first_stub + stubs++);
      types.push_back(m.functions[what]);
      Bytes body = {0, 0x41};
      PutS(body, piece_of[what]);
      body.push_back(0x10);
      PutU(body, new_index[load]);
      for (size_t n = 0; n < m.types[m.functions[what]].parameters.size(); ++n) {
        body.push_back(0x20);
        PutU(body, n);
      }
      PutIndirect(body, false, m.functions[what], m.table_offset + i);
      body.push_back(0x0b);
      bodies.push_back(body);
    }
  }
  PutU(declared, types.size());
  for (uint32_t type : types) {
    PutU(declared, type);
  }
  PutU(code, bodies.size());
  for (const Bytes& body : bodies) {
    PutBody(code, body);
  }
  m.sections[3] = declared;
  m.sections[9] = elements;
  m.sections[10] = code;
  m.sections[4] = {1, 0x70, 1};
  PutU(m.sections[4], m.table_offset + table.size());
  PutU(m.sections[4], m.table_offset + table.size());
  Bytes& exports = m.sections[7];
  exports.clear();
  PutU(exports, m.exports.size());
  for (const Export& one : m.exports) {
    PutName(exports, one.name);
    exports.push_back(one.kind);
    PutU(exports, one.kind == 0 ? new_index[one.index] : one.index);
  }
  if (!m.sections[8].empty()) {
    const uint8_t* p = m.sections[8].data();
    const uint32_t start = ReadU(p);
    m.sections[8].clear();
    PutU(m.sections[8], new_index[start]);
  }
  Bytes out(m.file.begin(), m.file.begin() + 8);
  for (int id : {1, 2, 3, 4, 5, 13, 6, 7, 8, 9, 12, 10, 11}) {
    if (!m.sections[id].empty()) {
      PutSection(out, id, m.sections[id]);
    }
  }
  WriteFile(argv[3], out);

  FILE* map = fopen(argv[5], "w");
  for (uint32_t i : staying) {
    fprintf(map, "%u %u\n", new_index[i], i);
  }
  fclose(map);
  printf("%zu functions stay, %u stubs, %zu helpers; %zu pieces; %.1f MB and "
         "%.1f MB; table %zu\n",
         staying.size(), stubs, helpers.size(), pieces.size(), out.size() / 1e6,
         packed.size() / 1e6, table.size());
}
