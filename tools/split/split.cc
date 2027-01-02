// Copyright 2027 The manganese authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Splits the engine: split IN USED OUT PIECES DATA MAP [BYTES]
//
// A browser keeps several times as much for a module as its file has, for every
// function, and most of ours never run. OUT has those that nearly everything needs:
// for which USED, 32 bits for each (used.py), has 0. The others are in PIECES,
// modules of about BYTES of code each, whose functions are called by way of the
// table. The host puts them there when it is told to load a piece
// (manganese_load_piece()), and until then their places are empty: even a stub
// costs much in each of them. So whoever calls sees to it first. Where it is known
// what is called, that is a check of whether the piece was loaded; where a pointer
// is called or asked about, a look at a table in memory of what is missing (the
// engine's pieces.cc). As a browser has a function table for each thread, and takes
// some 300 bytes for each place that is filled, the functions of OUT are not in
// theirs either until one is called by way of it. JavaScript is never on the stack while one of these
// functions runs, as it could not be suspended then.
//
// A browser also keeps the module's data, which is in memory soon after. So most
// of that is in DATA, for the host to place before it starts the engine.
//
// PIECES: how many, as 32 bits, then where each ends, then the modules. DATA: for
// each part where it goes and its size, as 32 bits, and then what it is; last,
// for 0 as where, for each place of the table the piece, as 16 bits, or 0xfffe for
// a function of OUT, or 0xffff for what is always there.
// MAP says for each function of OUT which one of IN it was; in a piece they have
// names.

#include <algorithm>
#include <map>
#include <unordered_map>

#include "wasm.h"

namespace {

constexpr char kLoad[] = "manganese_load_piece";
// Imports that the engine calls and which are made here.
constexpr char kFill[] = "manganese_fill_place";
constexpr char kLookAt[] = "manganese_look_at";
constexpr char kTable[] = "__indirect_function_table";

Module m;
uint32_t load = ~0u;             // The import.
uint32_t load_index;             // In OUT.
uint32_t find = ~0u;             // manganese_find_function().
uint32_t missing;                // Where the engine looks at first.
uint32_t fill = ~0u;             // The imports of these names.
uint32_t look_at = ~0u;
uint32_t look_global;            // Where a thread looks: its own table.
constexpr uint32_t kPlaces = 1 << 19;  // As in pieces.cc.
std::vector<uint8_t> hot;        // By function.
std::vector<int> piece_of;       // By function; -1 for those that stay.
std::vector<uint32_t> new_index; // In OUT, by function.
std::vector<uint32_t> slot;      // In the table, by function; 0 for none.
std::vector<uint32_t> table;     // What it has, from m.table_offset on.
std::vector<std::vector<uint32_t>> pointers;  // All that it had, by function.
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

enum { kGetGlobal, kSetGlobal, kForward, kNeedPiece, kFillPlace };

// The helper's number. A variable the modules shared would be slower for OUT too,
// which uses the stack's pointer everywhere; and what is imported may suspend,
// which only a call of OUT's own surely can.
uint32_t HelperFor(int kind, uint32_t index) {
  auto [it, is_new] = helper_for.insert({{kind, index}, uint32_t(helpers.size())});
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
      PutU(one.body, index);
    } else if (kind == kFillPlace) {
      // From the first segment, which has the whole table.
      one.type = TypeFor({0x7f}, {});
      one.body.insert(one.body.end(), {0x20, 0, 0x20, 0, 0x41});
      PutS(one.body, m.table_offset);
      one.body.insert(one.body.end(), {0x6b, 0x41, 1, 0xfc, 12, 0, 0});
    } else if (kind == kNeedPiece) {
      // A variable of its own says if that was done.
      const uint32_t done = m.globals.size();
      m.globals.push_back({0x7f, 1, {0x41, 0, 0x0b}});
      one.type = TypeFor({}, {});
      one.body.push_back(0x23);
      PutU(one.body, done);
      one.body.insert(one.body.end(), {0x45, 0x04, 0x40, 0x41, 1, 0x24});
      PutU(one.body, done);
      one.body.push_back(0x41);
      PutS(one.body, index);
      one.body.push_back(0x10);
      PutU(one.body, load_index);
      one.body.push_back(0x0b);
    } else if (kind == kGetGlobal) {
      one.type = TypeFor({}, {m.globals[index].type});
      one.body.push_back(0x23);
      PutU(one.body, index);
    } else {
      one.type = TypeFor({m.globals[index].type}, {});
      one.body.insert(one.body.end(), {0x20, 0, 0x24});
      PutU(one.body, index);
    }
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

// The beginning of a function, with one more local variable, whose number is set.
Bytes WithLocal(uint32_t function, uint32_t& local) {
  const Body& b = BodyOf(function);
  const uint8_t* p = b.start;
  local = m.types[m.functions[function]].parameters.size();
  const uint64_t groups = ReadU(p);
  Bytes out;
  PutU(out, groups + 1);
  Put(out, p, b.code);
  for (uint64_t n = groups; n; --n) {
    local += ReadU(p);
    ++p;
  }
  out.insert(out.end(), {1, 0x7f});
  return out;
}

bool CallsPointers(uint32_t function) {
  bool result = false;
  Walk(BodyOf(function).code, BodyOf(function).end,
       [&](auto*, int op, Immediate, auto*, auto*) {
         result |= op == 0x11 || op == 0x13 || op == 0x25;
       });
  return result;
}

// Before a call of a pointer. The caller adds how to call find_function with what
// is on the stack. `global` says where to look.
void PutLook(Bytes& out, uint32_t local, uint32_t global, const Bytes& find) {
  out.push_back(0x22);
  PutU(out, local);
  out.push_back(0x23);
  PutU(out, global);
  out.insert(out.end(), {0x6a, 0x2d, 0, 0, 0x04, 0x40, 0x20});
  PutU(out, local);
  Put(out, find);
  out.insert(out.end(), {0x0b, 0x20});
  PutU(out, local);
}

void PutBody(Bytes& section, const Bytes& body) {
  PutU(section, body.size());
  Put(section, body);
}

// Takes the large parts of the data out of the module, and what would copy them
// into memory out of `body`, the function that the engine starts with.
Bytes TakeData(Bytes& body) {
  constexpr size_t kSmall = 64 * 1024;  // Each thread needs a little.
  struct Part {
    const uint8_t* start;
    uint32_t size;
    bool taken = false;
  };
  std::vector<Part> parts;
  const uint8_t* p = m.sections[11].data();
  for (uint64_t n = ReadU(p); n; --n) {
    if (ReadU(p) != 1) {
      Fail("data that is not passive");
    }
    const uint32_t size = ReadU(p);
    parts.push_back({p, size});
    p += size;
  }
  Bytes taken;
  // The constants before: where to, where from, how much.
  int64_t last[3] = {-1, -1, -1};
  p = body.data();
  for (uint64_t n = ReadU(p); n; --n) {
    ReadU(p);
    ++p;
  }
  const uint8_t* const code = p;
  Bytes out(static_cast<const uint8_t*>(body.data()), code);
  const uint8_t* done = code;
  Walk(code, body.data() + body.size(),
       [&](auto* start, int op, Immediate, auto* at, auto* after) {
         const uint8_t* p = at;
         if (op == 0x41) {
           last[0] = last[1];
           last[1] = last[2];
           last[2] = ReadS(p);
           return;
         }
         if (op == 0xfc && ReadU(p) == 8) {
           Part& part = parts[ReadU(p)];
           if (part.size > kSmall && last[1] == 0 && last[2] == part.size) {
             Put(out, done, start);
             out.insert(out.end(), {0x1a, 0x1a, 0x1a});
             done = after;
             part.taken = true;
             for (uint32_t number : {uint32_t(last[0]), part.size}) {
               for (int shift = 0; shift < 32; shift += 8) {
                 taken.push_back(number >> shift);
               }
             }
             Put(taken, part.start, part.start + part.size);
           }
         }
         last[0] = last[1] = last[2] = -1;
       });
  Put(out, done, body.data() + body.size());
  body = out;
  Bytes section;
  PutU(section, parts.size());
  for (const Part& part : parts) {
    section.push_back(1);
    PutU(section, part.taken ? 0 : part.size);
    if (!part.taken) {
      Put(section, part.start, part.start + part.size);
    }
  }
  m.sections[11] = section;
  return taken;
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
    uint32_t local = 0;
    Bytes body =
        CallsPointers(f) ? WithLocal(f, local) : Bytes(b.start, b.code);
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
      } else if (immediate == Immediate::kType ||
                 immediate == Immediate::kTable) {
        Bytes call;
        PutIndirect(call, false, type(m.functions[find]), SlotOf(find));
        PutLook(body, local, 0, call);
        if (immediate == Immediate::kTable) {
          Put(body, start, after);
          return;
        }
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
          if (piece_of[callee] >= 0) {
            const Helper& need = helpers[HelperFor(kNeedPiece, piece_of[callee])];
            PutIndirect(body, false, type(need.type), need.slot);
          } else if (callee >= m.imported_functions && callee != find) {
            body.push_back(0x41);
            PutS(body, SlotOf(callee));
            body.insert(body.end(),
                        {0x23, 0, 0x6a, 0x2d, 0, 0, 0x04, 0x40, 0x41});
            PutS(body, SlotOf(callee));
            PutIndirect(body, false, type(m.functions[find]), SlotOf(find));
            body.push_back(0x0b);
          }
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

  // The memory comes first, which pieces.js relies on.
  section.clear();
  PutU(section, 3);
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
  PutName(section, "e");
  PutName(section, "l");
  section.insert(section.end(), {3, 0x7f, 0});
  PutSection(out, 2, section);
  PutSection(out, 3, declared);

  // Called once all pieces have said what they need from the table.
  Bytes segments;
  uint32_t count = 0;
  for (uint32_t f : functions) {
    // Alike functions were made one, which then has several places.
    std::vector<uint32_t> places = pointers[f];
    if (places.empty() && slot[f]) {
      places.push_back(slot[f]);
    }
    for (uint32_t place : places) {
      ++count;
      segments.insert(segments.end(), {0, 0x41});
      PutS(segments, place);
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
  if (argc < 7) {
    Fail("IN USED OUT PIECES DATA MAP [BYTES]");
  }
  m.Read(argv[1]);
  const size_t limit = argc > 7 ? atoi(argv[7]) : 32 * 1024;
  const uint32_t all = m.functions.size();
  const uint32_t imported = m.imported_functions;
  std::vector<uint32_t> order(all, ~0u);
  FILE* f = fopen(argv[2], "rb");
  if (!f || fread(order.data(), 4, all, f) == 0) {
    Fail("cannot read which are used");
  }
  fclose(f);
  for (uint32_t i : order) {
    hot.push_back(i == 0);
  }
  for (uint32_t i = 0, n = 0; i < m.imports.size(); ++i) {
    if (m.imports[i].kind == 0) {
      hot[n] = 1;
      if (m.imports[i].name == kLoad) {
        load = n;
      } else if (m.imports[i].name == kFill) {
        fill = n;
      } else if (m.imports[i].name == kLookAt) {
        look_at = n;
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
    if (one.name == "manganese_find_function") {
      find = one.index;
    } else if (one.name == "manganese_missing") {
      const uint8_t* p = BodyOf(one.index).code;
      if (*p++ != 0x41) {
        Fail("manganese_missing() is more than an address");
      }
      missing = uint32_t(ReadS(p));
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

  // What runs before the host could place the pieces.
  std::vector<uint32_t> early = {find};
  for (const Export& one : m.exports) {
    if (one.name == "malloc" || one.name == "manganese_pieces") {
      early.push_back(one.index);
    }
  }
  if (!m.sections[8].empty()) {
    const uint8_t* p = m.sections[8].data();
    early.push_back(ReadU(p));
  }
  std::vector<bool> seen(all);
  while (!early.empty()) {
    const uint32_t i = early.back();
    early.pop_back();
    if (i < imported || seen[i]) {
      continue;
    }
    seen[i] = true;
    hot[i] = 1;
    Walk(BodyOf(i).code, BodyOf(i).end,
         [&](auto*, int, Immediate immediate, auto* at, auto*) {
           if (immediate == Immediate::kFunction) {
             const uint8_t* p = at;
             early.push_back(ReadU(p));
           }
         });
  }

  table = m.table;
  slot.resize(all);
  pointers.resize(all);
  for (size_t i = 0; i < table.size(); ++i) {
    slot[table[i]] = m.table_offset + i;
    pointers[table[i]].push_back(m.table_offset + i);
  }

  if (find == ~0u || !missing || fill == ~0u || look_at == ~0u) {
    Fail("the engine cannot look for functions");
  }
  look_global = m.globals.size();
  Global look{0x7f, 1, {0x41}};
  PutS(look.init, int32_t(missing));
  look.init.push_back(0x0b);
  m.globals.push_back(look);

  // USED also says which are needed together: those with the same number, and then
  // those with the next. Neighbors among them come from the same source.
  piece_of.assign(all, -1);
  std::vector<std::vector<uint32_t>> pieces;
  std::vector<uint32_t> leaving;
  for (uint32_t i = imported; i < all; ++i) {
    if (!hot[i]) {
      leaving.push_back(i);
    }
  }
  std::stable_sort(leaving.begin(), leaving.end(),
                   [&](uint32_t a, uint32_t b) { return order[a] < order[b]; });
  // What never ran is hardly ever loaded, and larger pieces are compressed better.
  constexpr uint32_t kNever = ~0u;
  size_t size = limit;
  bool never = false;
  for (uint32_t i : leaving) {
    if (size >= (never ? 4 * limit : limit) ||
        never != (order[i] == kNever)) {
      never = order[i] == kNever;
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

  load_index = new_index[load];
  const uint32_t first_helper = next;

  std::vector<Bytes> bodies;
  for (uint32_t i : staying) {
    const Body& b = BodyOf(i);
    uint32_t local = 0;
    Bytes body =
        CallsPointers(i) ? WithLocal(i, local) : Bytes(b.start, b.code);
    const uint8_t* done = b.code;
    Walk(b.code, b.end, [&](auto* start, int op, Immediate immediate, auto* at,
                            auto* after) {
      if (immediate == Immediate::kType || immediate == Immediate::kTable) {
        Put(body, done, start);
        done = start;
        Bytes call = {0x10};
        PutU(call, new_index[find]);
        PutLook(body, local, look_global, call);
        return;
      }
      if (immediate != Immediate::kFunction) {
        return;
      }
      Put(body, done, start);
      done = after;
      const uint8_t* p = at;
      const uint32_t callee = ReadU(p);
      if (callee == fill || callee == look_at) {
        body.push_back(op);
        PutU(body, first_helper + (callee == fill
                                       ? HelperFor(kFillPlace, 0)
                                       : HelperFor(kSetGlobal, look_global)));
      } else if (hot[callee]) {
        body.push_back(op);
        PutU(body, new_index[callee]);
      } else {
        body.push_back(0x10);
        PutU(body, first_helper + HelperFor(kNeedPiece, piece_of[callee]));
        PutIndirect(body, op == 0x12, m.functions[callee], SlotOf(callee));
      }
    });
    Put(body, done, b.end);
    bodies.push_back(std::move(body));
  }

  const uint8_t* start = m.sections[8].data();
  const uint32_t started = ReadU(start);
  Bytes data = TakeData(
      bodies[std::lower_bound(staying.begin(), staying.end(), started) -
             staying.begin()]);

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

  // What each place of the table begins with.
  Bytes declared, code, elements;
  uint32_t filled = 0;
  std::vector<uint32_t> types;
  for (uint32_t i : staying) {
    types.push_back(m.functions[i]);
  }
  for (const Helper& one : helpers) {
    types.push_back(one.type);
    bodies.push_back(one.body);
  }
  uint32_t segments = 0;
  Bytes segment;
  uint32_t length = 0;
  auto end_segment = [&](size_t end) {
    if (length) {
      elements.insert(elements.end(), {0, 0x41});
      PutS(elements, m.table_offset + end - length);
      elements.push_back(0x0b);
      PutU(elements, length);
      Put(elements, segment);
      ++segments;
    }
    segment.clear();
    length = 0;
  };
  for (size_t i = 0; i < table.size(); ++i) {
    const uint32_t what = table[i];
    if (!(what & kHelper) && what != find) {
      end_segment(i);
      continue;
    }
    ++length;
    ++filled;
    PutU(segment, what & kHelper ? first_helper + (what & ~kHelper)
                                 : new_index[what]);
  }
  end_segment(table.size());
  if (m.table_offset + table.size() > kPlaces) {
    Fail("the table is larger than pieces.cc has room for");
  }
  for (uint32_t number : {0u, uint32_t(2 * (m.table_offset + table.size()))}) {
    for (int shift = 0; shift < 32; shift += 8) {
      data.push_back(number >> shift);
    }
  }
  data.insert(data.end(), 2 * m.table_offset, 0xff);
  for (uint32_t what : table) {
    const int piece = what & kHelper || what == find ? -1
                      : hot[what]                    ? -2
                                                     : piece_of[what];
    data.push_back(piece);
    data.push_back(piece >> 8);
  }
  WriteFile(argv[5], data);
  Bytes counted;
  PutU(counted, segments + 1);
  // Passive, for kFillPlace. What is in a piece is never asked of it.
  counted.insert(counted.end(), {1, 0});
  PutU(counted, table.size());
  for (uint32_t what : table) {
    PutU(counted, what & kHelper ? first_helper + (what & ~kHelper)
                  : hot[what]    ? new_index[what]
                                 : new_index[find]);
  }
  Put(counted, elements);
  elements = counted;
  PutU(declared, types.size());
  for (uint32_t type : types) {
    PutU(declared, type);
  }
  PutU(code, bodies.size());
  for (const Bytes& body : bodies) {
    PutBody(code, body);
  }
  Bytes& globals = m.sections[6];
  globals.clear();
  PutU(globals, m.globals.size() - m.imported_globals);
  for (size_t i = m.imported_globals; i < m.globals.size(); ++i) {
    globals.push_back(m.globals[i].type);
    globals.push_back(m.globals[i].is_mutable);
    Put(globals, m.globals[i].init);
  }
  m.sections[3] = declared;
  m.sections[9] = elements;
  m.sections[10] = code;
  m.sections[4] = {1, 0x70, 1};
  PutU(m.sections[4], m.table_offset + table.size());
  PutU(m.sections[4], m.table_offset + table.size());
  Bytes& exports = m.sections[7];
  exports.clear();
  PutU(exports, m.exports.size() + 1);
  // For the host. What it is does not matter.
  PutName(exports, "is_split");
  exports.push_back(0);
  PutU(exports, new_index[load]);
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

  FILE* map = fopen(argv[6], "w");
  for (uint32_t i : staying) {
    fprintf(map, "%u %u\n", new_index[i], i);
  }
  fclose(map);
  printf("%zu functions stay, %zu helpers; %zu pieces; %.1f MB and "
         "%.1f MB, data %.1f MB; table %zu, %u filled\n",
         staying.size(), helpers.size(), pieces.size(), out.size() / 1e6,
         packed.size() / 1e6, data.size() / 1e6, table.size(),
         filled);
}
