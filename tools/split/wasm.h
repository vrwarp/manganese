// Copyright 2027 The manganese authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Reads and writes WebAssembly's binary format, as far as split.cc needs it.

#ifndef TOOLS_SPLIT_WASM_H_
#define TOOLS_SPLIT_WASM_H_

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <string>
#include <vector>

using Bytes = std::vector<uint8_t>;

[[noreturn]] inline void Fail(const std::string& what) {
  fprintf(stderr, "split: %s\n", what.c_str());
  exit(1);
}

inline uint64_t ReadU(const uint8_t*& p) {
  uint64_t result = 0;
  for (int shift = 0;; shift += 7) {
    const uint8_t b = *p++;
    result |= uint64_t(b & 127) << shift;
    if (b < 128) {
      return result;
    }
  }
}

inline int64_t ReadS(const uint8_t*& p) {
  int64_t result = 0;
  int shift = 0;
  uint8_t b;
  do {
    b = *p++;
    result |= int64_t(b & 127) << shift;
    shift += 7;
  } while (b >= 128);
  return shift < 64 && (b & 64) ? result | -(int64_t(1) << shift) : result;
}

inline void PutU(Bytes& out, uint64_t n) {
  do {
    const uint8_t b = n & 127;
    n >>= 7;
    out.push_back(n ? b | 128 : b);
  } while (n);
}

inline void PutS(Bytes& out, int64_t n) {
  for (;;) {
    const uint8_t b = n & 127;
    n >>= 7;
    if ((n == 0 && !(b & 64)) || (n == -1 && (b & 64))) {
      out.push_back(b);
      return;
    }
    out.push_back(b | 128);
  }
}

inline void Put(Bytes& out, const uint8_t* from, const uint8_t* to) {
  out.insert(out.end(), from, to);
}

inline void Put(Bytes& out, const Bytes& more) {
  out.insert(out.end(), more.begin(), more.end());
}

inline void PutName(Bytes& out, const std::string& name) {
  PutU(out, name.size());
  out.insert(out.end(), name.begin(), name.end());
}

inline void PutSection(Bytes& out, int id, const Bytes& content) {
  out.push_back(id);
  PutU(out, content.size());
  Put(out, content);
}

// What an instruction says besides what it does, if it matters to us.
enum class Immediate { kNone, kFunction, kGlobal, kType, kSignedType, kTable };

// Goes over the instructions from `p` to `end`. For one with an index that may
// have to change, `found` is told its first byte and where the index is.
inline void Walk(
    const uint8_t* p,
    const uint8_t* end,
    const std::function<void(const uint8_t* start,
                             int op,
                             Immediate,
                             const uint8_t* at,
                             const uint8_t* after)>& found) {
  auto memory = [&] {
    ReadU(p);
    ReadU(p);
  };
  while (p < end) {
    const uint8_t* const start = p;
    const int op = *p++;
    const uint8_t* at = p;
    Immediate immediate = Immediate::kNone;
    switch (op) {
      case 0x02: case 0x03: case 0x04:
        // A type's number, or what single value or none there is.
        if (ReadS(p) >= 0) {
          immediate = Immediate::kSignedType;
        }
        break;
      case 0x0c: case 0x0d: case 0x20: case 0x21: case 0x22: case 0x26:
      case 0x3f: case 0x40:
        ReadU(p);
        break;
      case 0x0e:
        for (uint64_t n = ReadU(p) + 1; n; --n) {
          ReadU(p);
        }
        break;
      case 0x10: case 0x12: case 0xd2:
        ReadU(p);
        immediate = Immediate::kFunction;
        break;
      case 0x11: case 0x13:
        ReadU(p);
        ReadU(p);
        immediate = Immediate::kType;
        break;
      case 0x25:
        ReadU(p);
        immediate = Immediate::kTable;
        break;
      case 0x1c:
        for (uint64_t n = ReadU(p); n; --n) {
          ++p;
        }
        break;
      case 0x23: case 0x24:
        ReadU(p);
        immediate = Immediate::kGlobal;
        break;
      case 0x41: case 0x42: case 0xd0:
        ReadS(p);
        break;
      case 0x43:
        p += 4;
        break;
      case 0x44:
        p += 8;
        break;
      case 0xfb: {
        const uint64_t sub = ReadU(p);
        if (sub < 20 || sub > 23) {
          Fail("unknown instruction 0xfb " + std::to_string(sub));
        }
        at = p;
        if (ReadS(p) >= 0) {  // ref.test and ref.cast.
          immediate = Immediate::kSignedType;
        }
        break;
      }
      case 0xfc: {
        const uint64_t sub = ReadU(p);
        if (sub == 8 || sub == 10 || sub == 12 || sub == 14) {
          memory();
        } else if (sub == 9 || sub == 11 || (sub >= 13 && sub <= 17)) {
          ReadU(p);
        } else if (sub > 7) {
          Fail("unknown instruction 0xfc " + std::to_string(sub));
        }
        break;
      }
      case 0xfd: {
        const uint64_t sub = ReadU(p);
        if (sub <= 11 || sub == 92 || sub == 93) {
          memory();
        } else if (sub == 12 || sub == 13) {
          p += 16;
        } else if (sub >= 21 && sub <= 34) {
          ++p;
        } else if (sub >= 84 && sub <= 91) {
          memory();
          ++p;
        }
        break;
      }
      case 0xfe: {
        const uint64_t sub = ReadU(p);
        if (sub == 3) {
          ++p;
        } else {
          memory();
        }
        break;
      }
      default:
        if (op >= 0x28 && op <= 0x3e) {
          memory();
        } else if (!(op <= 0x01 || op == 0x05 || op == 0x0b || op == 0x0f ||
                     op == 0x1a || op == 0x1b || op == 0xd1 ||
                     (op >= 0x45 && op <= 0xc4))) {
          Fail("unknown instruction " + std::to_string(op));
        }
    }
    found(start, op, immediate, at, p);
  }
  if (p != end) {
    Fail("a function that does not end where it should");
  }
}

struct FunctionType {
  std::vector<uint8_t> parameters;
  std::vector<uint8_t> results;
};

struct Import {
  std::string module;
  std::string name;
  int kind;
  Bytes description;
  uint32_t type = 0;
};

struct Export {
  std::string name;
  int kind;
  uint32_t index;
};

struct Global {
  uint8_t type;
  uint8_t is_mutable;
  Bytes init;  // With its end.
};

struct Body {
  const uint8_t* start;  // The locals come first.
  const uint8_t* code;
  const uint8_t* end;
};

struct Module {
  Bytes file;
  Bytes sections[14];
  std::vector<FunctionType> types;
  std::vector<Import> imports;
  uint32_t imported_functions = 0;
  uint32_t imported_globals = 0;
  std::vector<uint32_t> functions;  // Of which type, the imported ones first.
  std::vector<Global> globals;
  std::vector<Export> exports;
  std::vector<Body> bodies;  // Without the imported ones.
  // All tables and their contents.
  uint32_t table_minimum = 0;
  bool table_has_maximum = false;
  uint32_t table_offset = 0;
  std::vector<uint32_t> table;

  void Read(const char* path) {
    FILE* f = fopen(path, "rb");
    if (!f) {
      Fail(std::string("cannot read ") + path);
    }
    fseek(f, 0, SEEK_END);
    file.resize(ftell(f));
    fseek(f, 0, SEEK_SET);
    if (fread(file.data(), 1, file.size(), f) != file.size()) {
      Fail("cannot read all of it");
    }
    fclose(f);
    const uint8_t* p = file.data() + 8;
    const uint8_t* const end = file.data() + file.size();
    while (p < end) {
      const int id = *p++;
      const uint64_t size = ReadU(p);
      if (id) {
        sections[id].assign(p, p + size);
      }
      p += size;
    }
    ReadTypes();
    ReadImports();
    ReadRest();
  }

 private:
  void ReadTypes() {
    const uint8_t* p = sections[1].data();
    for (uint64_t n = ReadU(p); n; --n) {
      if (*p++ != 0x60) {
        Fail("a type that is not a function's");
      }
      FunctionType type;
      for (uint64_t m = ReadU(p); m; --m) {
        type.parameters.push_back(*p++);
      }
      for (uint64_t m = ReadU(p); m; --m) {
        type.results.push_back(*p++);
      }
      types.push_back(type);
    }
  }

  static std::string ReadName(const uint8_t*& p) {
    const uint64_t size = ReadU(p);
    std::string name(p, p + size);
    p += size;
    return name;
  }

  void ReadImports() {
    const uint8_t* p = sections[2].data();
    for (uint64_t n = ReadU(p); n; --n) {
      Import one;
      one.module = ReadName(p);
      one.name = ReadName(p);
      one.kind = *p++;
      const uint8_t* const start = p;
      if (one.kind == 0) {
        one.type = ReadU(p);
        functions.push_back(one.type);
        ++imported_functions;
      } else if (one.kind == 1 || one.kind == 2) {
        p += one.kind == 1;
        const uint64_t flags = ReadU(p);
        ReadU(p);
        if (flags & 1) {
          ReadU(p);
        }
      } else if (one.kind == 3) {
        globals.push_back({p[0], p[1], {}});
        ++imported_globals;
        p += 2;
      } else {
        Fail("an import that is not understood");
      }
      one.description.assign(start, p);
      imports.push_back(one);
    }
  }

  void ReadRest() {
    const uint8_t* p = sections[3].data();
    for (uint64_t n = ReadU(p); n; --n) {
      functions.push_back(ReadU(p));
    }
    p = sections[4].data();
    if (ReadU(p) != 1 || *p++ != 0x70) {
      Fail("not one table of functions");
    }
    table_has_maximum = ReadU(p) & 1;
    table_minimum = ReadU(p);
    p = sections[6].data();
    for (uint64_t n = ReadU(p); n; --n) {
      Global one{p[0], p[1], {}};
      p += 2;
      const uint8_t* const start = p;
      while (*p != 0x0b) {
        const uint8_t* const from = p;
        // One instruction at a time.
        const int op = *p++;
        if (op == 0x41 || op == 0x42) {
          ReadS(p);
        } else if (op == 0x23) {
          ReadU(p);
        } else if (op == 0x43) {
          p += 4;
        } else if (op == 0x44) {
          p += 8;
        } else if (op != 0x6a) {
          Fail("a global's value " + std::to_string(*from));
        }
      }
      ++p;
      one.init.assign(start, p);
      globals.push_back(one);
    }
    p = sections[7].data();
    for (uint64_t n = ReadU(p); n; --n) {
      Export one;
      one.name = ReadName(p);
      one.kind = *p++;
      one.index = ReadU(p);
      exports.push_back(one);
    }
    p = sections[9].data();
    if (ReadU(p) != 1 || ReadU(p) != 0 || *p++ != 0x41) {
      Fail("not one plain segment of elements");
    }
    table_offset = ReadS(p);
    ++p;
    for (uint64_t n = ReadU(p); n; --n) {
      table.push_back(ReadU(p));
    }
    p = sections[10].data();
    for (uint64_t n = ReadU(p); n; --n) {
      const uint64_t size = ReadU(p);
      Body one{p, p, p + size};
      for (uint64_t m = ReadU(one.code); m; --m) {
        ReadU(one.code);
        ++one.code;
      }
      bodies.push_back(one);
      p += size;
    }
  }
};

inline void WriteFile(const std::string& path, const Bytes& bytes) {
  FILE* f = fopen(path.c_str(), "wb");
  if (!f || fwrite(bytes.data(), 1, bytes.size(), f) != bytes.size() ||
      fclose(f)) {
    Fail("cannot write " + path);
  }
}

#endif  // TOOLS_SPLIT_WASM_H_
