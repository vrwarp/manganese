#!/usr/bin/env python3
# Copyright 2027 The Manganese Authors
# Use of this source code is governed by a BSD-style license that can be
# found in the LICENSE file.
"""Writes V8's built-in functions, which are ARM code, as C++.

  translate_builtins.py <embedded.S> <list of names> <output.cc>

V8's simulator carries out ARM code one instruction at a time. Of the functions
named, this makes C++ that does the same to the simulated machine, which clang
compiles with the rest of the engine. What it relies on is in
translated-code.h. In short:

- A function gets an address in it to start at, and returns the address where the
  simulated machine goes on. It starts at the function's beginning or behind one
  of its calls.
- The machine's registers are local variables. They are stored before a call and a
  return, those that changed, and loaded at the start and after a call.
- A call to another translated function is a call in C++. If that returns anything
  but the address behind the call, so does this one, and the simulator sees to it.
- An instruction that this does not know ends the function with its address. The
  simulator goes on from there.
- Condition flags are not stored for calls and returns: no code of V8's expects
  them to last. Code that seems to is not translated.
"""
import re
import struct
import sys

PC, LR, SP = 15, 14, 13
SIZES = {'.octa': 16, '.quad': 8, '.long': 4, '.byte': 1}
CONDITIONS = ('z', '!z', 'c', '!c', 'n', '!n', 'v', '!v', 'c && !z', '!c || z',
              'n == v', 'n != v', '!z && n == v', 'z || n != v')
# The same after a comparison of `fa` with `fb`.
COMPARED = ('fa == fb', 'fa != fb', 'fa >= fb', 'fa < fb',
            'int32_t(fa - fb) < 0', 'int32_t(fa - fb) >= 0', None, None,
            'fa > fb', 'fa <= fb', 'int32_t(fa) >= int32_t(fb)',
            'int32_t(fa) < int32_t(fb)', 'int32_t(fa) > int32_t(fb)',
            'int32_t(fa) <= int32_t(fb)')
# And after an instruction whose result is `fa`, which leaves V alone.
TESTED = ('fa == 0', 'fa != 0', None, None, 'int32_t(fa) < 0', 'int32_t(fa) >= 0',
          None, None, None, None, None, None, None, None)


def read(path):
  """The functions' code by name, and where each begins in the blob."""
  code, starts, blob, name = {}, {}, 0, None
  inside = False
  for line in open(path):
    line = line.strip()
    label = re.match(r'(\S+):$', line)
    if label:
      if label[1] == 'v8_Default_embedded_blob_code_':
        inside, blob = True, 0
      elif inside and label[1].startswith('Builtins_'):
        name = label[1][len('Builtins_'):]
        code[name], starts[name] = bytearray(), blob
      continue
    parts = line.split(None, 1)
    if not inside or not parts:
      continue
    if parts[0] in SIZES:
      size = SIZES[parts[0]]
      for value in parts[1].split(','):
        if name:
          code[name] += int(value, 0).to_bytes(size, 'little')
        blob += size
    elif parts[0] == '.section':
      inside = False
  return code, starts


class Unknown(Exception):
  pass


class Function:
  def __init__(self, name, code, start, translated):
    self.name, self.start, self.translated = name, start, translated
    self.words = struct.unpack(f'<{len(code) // 4}I', code[:len(code) & ~3])
    self.setter = None  # What set the flags last, in this block.
    self.unknown = []

  # Where things are.
  def address(self, i):
    return f'(base + {self.start + 4 * i}u)'

  def index(self, offset):
    i = (offset - self.start) // 4
    return i if 0 <= i < len(self.words) else None

  # Registers, as operands.
  def reg(self, r, i):
    return self.address(i + 2) if r == PC else f'r{r}'

  def condition(self, cond):
    table = {'compare': COMPARED, 'test': TESTED}.get(self.setter)
    return table and table[cond] or CONDITIONS[cond]

  def shifted(self, w, i):
    """Operand 2 of a register, and the carry it makes (None: as it was)."""
    rm, kind = self.reg(w & 15, i), (w >> 5) & 3
    if w & 0x10:
      if w & 0x80:
        raise Unknown
      return (f'ShiftBy<{kind}>({rm}, r{(w >> 8) & 15})',
              f'CarryBy<{kind}>({rm}, r{(w >> 8) & 15}, c)')
    n = (w >> 7) & 31
    if kind == 0:
      return (rm, None) if n == 0 else (f'({rm} << {n})', f'({rm} >> {32 - n}) & 1')
    if kind == 1:
      return (f'({rm} >> {n})', f'({rm} >> {n - 1}) & 1') if n else ('0u', f'{rm} >> 31')
    if kind == 2:
      return (f'uint32_t(int32_t({rm}) >> {n or 31})',
              f'({rm} >> {n - 1}) & 1' if n else f'{rm} >> 31')
    if n == 0:
      raise Unknown  # RRX.
    return f'Rotate({rm}, {n})', f'({rm} >> {n - 1}) & 1'

  def leave(self, i, flags=True):
    """Ends the function; the simulator goes on with instruction i."""
    return (['STORE_FLAGS();'] if flags else []) + [
        *self.store(), f'return {self.address(i)};']

  def store(self, and_link=False):
    dirty = self.dirty | ({LR} if and_link else set())
    return [f'R({r}) = r{r};' for r in sorted(dirty)]

  def go(self, offset, i):
    """A jump to a place in the blob."""
    target = self.index(offset)
    if target is not None:
      return [f'goto L{target};']
    name = self.translated.get(offset)
    if name:
      return [*self.store(), f'return Jump({name}, state, base + {offset}u);']
    return [*self.store(), f'return base + {offset}u;']

  def after_call(self, i):
    self.entries.add(i + 1)
    return [f'if (pc != {self.address(i + 1)}) return pc;', f'goto E{i + 1};']

  def one(self, w, i):
    """What an instruction does, without its condition. Sets self.ends to whether
    it never goes on with the next, and self.wrote to the registers it changes."""
    self.ends = False
    self.wrote = set()
    self.now = None  # How it leaves the flags.
    top = (w >> 25) & 7
    rd, rn = (w >> 12) & 15, (w >> 16) & 15

    if w >> 28 == 15:
      if w & 0xFFFFFFF0 in (0xF57FF050, 0xF57FF040, 0xF57FF060):
        return ['std::atomic_thread_fence(std::memory_order_seq_cst);']
      raise Unknown

    if top == 5:
      offset = self.start + 4 * i + 8 + (((w & 0xFFFFFF) ^ 0x800000) - 0x800000) * 4
      if not w & (1 << 24):
        self.ends = True
        return self.go(offset, i)
      self.ends = True
      if self.index(offset) is not None and self.index(offset) != 0:
        raise Unknown  # To get at the pc; not a call.
      name = self.translated.get(offset)
      out = [f'r14 = {self.address(i + 1)};', *self.store(True)]
      if not name:
        self.entries.add(i + 1)
        return out + [f'return base + {offset}u;']
      return out + [f'pc = Call({name}, state, base + {offset}u);', *self.after_call(i)]

    if w & 0x0FFFFFD0 == 0x012FFF10:  # bx and blx
      self.ends = True
      if w & 0x20:
        return [f'pc = {self.reg(w & 15, i)};', f'r14 = {self.address(i + 1)};',
                *self.store(True), 'pc = CallAny(state, pc);', *self.after_call(i)]
      return [*self.store(), f'return {self.reg(w & 15, i)};']

    if top in (0, 1):
      return self.data(w, i, top, rd, rn)
    if top in (2, 3):
      if top == 3 and w & 0x10:
        return self.media(w, i, rd, rn)
      return self.memory(w, i, top, rd, rn)
    if top == 4:
      return self.multiple(w, i, rn)
    if top in (6, 7):
      return self.vfp(w, i, rd, rn)
    raise Unknown

  def assign(self, rd, value):
    if rd == PC:
      raise Unknown
    self.wrote.add(rd)
    return f'r{rd} = {value};'

  def data(self, w, i, top, rd, rn):
    op, s = (w >> 21) & 15, bool(w & (1 << 20))
    if top == 0 and w & 0x90 == 0x90:
      return self.extra(w, i, rd, rn)
    if 8 <= op <= 11 and not s:
      if w & 0x0FB00000 == 0x03000000:
        value = ((w >> 4) & 0xF000) | (w & 0xFFF)
        if w & (1 << 22):
          return [self.assign(rd, f'(r{rd} & 0xFFFF) | {value << 16}u')]
        return [self.assign(rd, f'{value}u')]
      if w & 0x0FFF0FF0 == 0x016F0F10:
        return [self.assign(rd, f'CountZeros({self.reg(w & 15, i)})')]
      raise Unknown
    if top == 1:
      n = (w >> 7) & 30
      value = w & 0xFF
      value = ((value >> n) | (value << (32 - n))) & 0xFFFFFFFF
      b, carry = f'{value}u', (str(value >> 31) if n else None)
    else:
      b, carry = self.shifted(w, i)
    a = self.reg(rn, i)
    if rd == PC and not 8 <= op <= 11:
      self.ends = True
      if s:
        raise Unknown
      if op == 13:
        return [*self.store(), f'return {b};']
      if op == 4 and rn == PC and top == 0 and w & 0xFF0 == 0x100:
        # A table of branches. Behind this is the one for what it does not have.
        cases, at = [], i + 2
        while at < len(self.words) and self.words[at] >> 24 == 0xEA:
          self.leaders.add(at)
          cases.append(f'case {at - i - 2}: goto L{at};')
          at += 1
        return [f'switch ({self.reg(w & 15, i)}) {{ {" ".join(cases)} }}',
                *self.store(), f'return {a} + {b};']
      raise Unknown
    logic = {0: f'{a} & {b}', 1: f'{a} ^ {b}', 8: f'{a} & {b}', 9: f'{a} ^ {b}',
             12: f'{a} | {b}', 13: b, 14: f'{a} & ~{b}', 15: f'~{b}'}
    if op in logic:
      if not s:
        return [self.assign(rd, logic[op])]
      self.now = 'test'
      out = [f'fa = {logic[op]};', f'const bool carry = {carry};' if carry else '',
             'n = int32_t(fa) < 0; z = fa == 0;', 'c = carry;' if carry else '']
      if op not in (8, 9):
        out.append(self.assign(rd, 'fa'))
      return out
    if op in (5, 6, 7):  # With the carry.
      expression = {5: (a, b), 6: (a, f'~{b}'), 7: (b, f'~{a}')}[op]
      if not s:
        return [self.assign(rd, f'{expression[0]} + {expression[1]} + c')]
      self.now = 'other'
      return [f'const uint32_t x = {expression[0]}, y = {expression[1]};',
              'const uint64_t wide = uint64_t(x) + y + c;',
              'const uint32_t sum = uint32_t(wide);',
              'n = int32_t(sum) < 0; z = sum == 0; c = wide >> 32;',
              'v = (~(x ^ y) & (x ^ sum)) >> 31;', self.assign(rd, 'sum')]
    if op in (2, 3, 10):
      x, y = (b, a) if op == 3 else (a, b)
      if not s:
        return [self.assign(rd, f'{x} - {y}')]
      self.now = 'compare'
      out = [f'{{ const uint32_t x = {x}, y = {y}; fa = x; fb = y; }}',
             'n = int32_t(fa - fb) < 0; z = fa == fb; c = fa >= fb;',
             'v = ((fa ^ fb) & (fa ^ (fa - fb))) >> 31;']
      return out + ([] if op == 10 else [self.assign(rd, 'fa - fb')])
    if not s:
      return [self.assign(rd, f'{a} + {b}')]
    self.now = 'other'
    out = [f'const uint32_t x = {a}, y = {b}, sum = x + y;',
           'n = int32_t(sum) < 0; z = sum == 0; c = sum < x;',
           'v = (~(x ^ y) & (x ^ sum)) >> 31;']
    return out + ([] if op == 11 else [self.assign(rd, 'sum')])

  def extra(self, w, i, rd, rn):
    kind = (w >> 5) & 3
    rm = f'r{w & 15}'
    if kind == 0:
      op = (w >> 20) & 0xFF
      rs = f'r{(w >> 8) & 15}'  # rn has the result, as rd has for others.
      if op == 0:
        return [self.assign(rn, f'{rm} * {rs}')]
      if op == 2:
        return [self.assign(rn, f'{rm} * {rs} + r{rd}')]
      if op == 6:
        return [self.assign(rn, f'r{rd} - {rm} * {rs}')]
      if op in (8, 12):
        if PC in (rd, rn):
          raise Unknown
        self.wrote |= {rd, rn}
        cast = 'uint64_t' if op == 8 else 'int64_t(int32_t'
        end = ')' if op == 12 else ''
        return [f'const uint64_t wide = uint64_t({cast}({rm}){end} * '
                f'{cast}({rs}){end});' if op == 8 else
                f'const uint64_t wide = uint64_t(int64_t(int32_t({rm})) * '
                f'int32_t({rs}));',
                f'r{rd} = uint32_t(wide); r{rn} = uint32_t(wide >> 32);']
      raise Unknown  # Exclusive access among them.
    load = bool(w & (1 << 20))
    offset = f'{((w >> 4) & 0xF0) | (w & 15)}u' if w & (1 << 22) else rm
    if kind == 1:
      type_ = 'uint16_t'
    elif load:
      type_ = 'int8_t' if kind == 2 else 'int16_t'
    else:
      # Two words.
      if rd & 1 or rd >= 12:
        raise Unknown
      load = kind == 2
      out, at = self.where(w, i, rn, offset)
      if load:
        self.wrote |= {rd, rd + 1}
        return out + [f'const uint32_t low = Load<uint32_t>({at});',
                      f'r{rd + 1} = Load<uint32_t>({at} + 4); r{rd} = low;']
      return out + [f'Store<uint32_t>({at}, r{rd});',
                    f'Store<uint32_t>({at} + 4, r{rd + 1});']
    out, at = self.where(w, i, rn, offset)
    if load:
      return out + [self.assign(rd, f'uint32_t(int32_t(Load<{type_}>({at})))')]
    return out + [f'Store<{type_}>({at}, {type_}({self.reg(rd, i)}));']

  def where(self, w, i, rn, offset):
    """The address of a load or store, and what to do about its base."""
    p, up, back = w & (1 << 24), w & (1 << 23), w & (1 << 21)
    base = self.reg(rn, i)
    moved = f'{base} {"+" if up else "-"} {offset}'
    if p and not back:
      return [], f'({moved})'
    if rn == PC or (not p and back):
      raise Unknown
    self.wrote.add(rn)
    if p:
      return [f'const uint32_t at = {moved};', f'r{rn} = at;'], 'at'
    return [f'const uint32_t at = {base};', f'r{rn} = {moved};'], 'at'

  def memory(self, w, i, top, rd, rn):
    load, byte = w & (1 << 20), w & (1 << 22)
    if top == 2 and rn == PC and load and not byte and w & (1 << 24):
      # A constant behind the code.
      at = i + 2 + (1 if w & (1 << 23) else -1) * (w & 0xFFF) // 4
      if 0 <= at < len(self.words) and rd != PC and not w & 3:
        return [self.assign(rd, f'{self.words[at]}u')]
    offset = f'{w & 0xFFF}u' if top == 2 else self.shifted(w & ~0x10, i)[0]
    # A store writes the value that the register had before its base moves.
    value = self.reg(rd, i)
    if not load and rd == rn and not (w & (1 << 24) and not w & (1 << 21)):
      raise Unknown
    out, at = self.where(w, i, rn, offset)
    type_ = 'uint8_t' if byte else 'uint32_t'
    if not load:
      if rd == PC:
        raise Unknown
      return out + [f'Store<{type_}>({at}, {type_}({value}));']
    if rd == PC:
      if byte:
        raise Unknown
      self.ends = True
      dirty = self.dirty
      self.dirty = dirty | self.wrote
      out += [f'pc = Load<uint32_t>({at});', *self.store(), 'return pc;']
      self.dirty = dirty
      return out
    return out + [self.assign(rd, f'Load<{type_}>({at})')]

  def media(self, w, i, rd, rn):
    rm = self.reg(w & 15, i)
    op = (w >> 20) & 0xFF
    lsb = (w >> 7) & 31
    if op & 0xFE in (0x7A, 0x7E) and w & 0x70 == 0x50:  # sbfx, ubfx
      width = rn + 16 * (op & 1) + 1
      if width == 32:
        raise Unknown
      if op & 0xFE == 0x7E:
        return [self.assign(rd, f'({rm} >> {lsb}) & {(1 << width) - 1}u')]
      return [self.assign(rd, f'uint32_t(int32_t({rm} << {32 - width - lsb}) >> '
                          f'{32 - width})')]
    if op & 0xFE == 0x7C and w & 0x70 == 0x10:  # bfc, bfi
      msb = (w >> 16) & 31
      mask = ((1 << (msb - lsb + 1)) - 1) << lsb
      kept = f'(r{rd} & {~mask & 0xFFFFFFFF}u)'
      if w & 15 == 15:
        return [self.assign(rd, kept)]
      return [self.assign(rd, f'{kept} | (({rm} << {lsb}) & {mask}u)')]
    if w & 0x3F0 == 0x070 and op in (0x6A, 0x6B, 0x6E, 0x6F):
      type_ = {0x6A: 'int8_t', 0x6B: 'int16_t', 0x6E: 'uint8_t', 0x6F: 'uint16_t'}[op]
      turned = (w >> 10) & 3
      value = f'uint32_t(int32_t({type_}({f"Rotate({rm}, {8 * turned})" if turned else rm})))'
      return [self.assign(rd, value if rn == 15 else f'r{rn} + {value}')]
    raise Unknown

  def multiple(self, w, i, rn):
    regs = [r for r in range(16) if w >> r & 1]
    p, up = w & (1 << 24), w & (1 << 23)
    if rn == PC or w & (1 << 22) or not regs:
      raise Unknown
    load, back = w & (1 << 20), w & (1 << 21)
    size = 4 * len(regs)
    first = {(0, 1): 0, (1, 1): 4, (1, 0): -size, (0, 0): 4 - size}[bool(p), bool(up)]
    out = [f'const uint32_t at = r{rn} + {first & 0xFFFFFFFF}u;']
    end = f'r{rn} = r{rn} {"+" if up else "-"} {size}u;'
    if load:
      if back:
        out.append(end)
        self.wrote.add(rn)
      for k, r in enumerate(regs):
        if r == PC:
          out.append(f'pc = Load<uint32_t>(at + {4 * k});')
        else:
          self.wrote.add(r)
          out.append(f'r{r} = Load<uint32_t>(at + {4 * k});')
      if PC in regs:
        self.ends = True
        dirty = self.dirty
        self.dirty = dirty | self.wrote
        out += [*self.store(), 'return pc;']
        self.dirty = dirty
      return out
    if PC in regs:
      raise Unknown
    for k, r in enumerate(regs):
      out.append(f'Store<uint32_t>(at + {4 * k}, r{r});')
    if back:
      out.append(end)
      self.wrote.add(rn)
    return out

  def vfp(self, w, i, rd, rn):
    top = (w >> 24) & 15
    double = (w >> 8) & 15
    if double not in (10, 11):
      raise Unknown
    double = double == 11
    # Registers of 64 bits have their fifth bit first, those of 32 bits last.
    def number(four, one):
      return (one << 4 | four) if double else (four << 1 | one)
    type_ = 'double' if double else 'float'
    d = number(rd, (w >> 22) & 1)
    n = number(rn, (w >> 7) & 1)
    m = number(w & 15, (w >> 5) & 1)
    D, N, M = (f'VFP({type_}, {x})' for x in (d, n, m))
    if top in (12, 13):
      if w & 0x01200000 == 0x01000000:  # vldr, vstr
        at = f'({self.reg(rn, i)} {"+" if w & (1 << 23) else "-"} {(w & 0xFF) * 4}u)'
        bits = 'uint64_t' if double else 'uint32_t'
        if w & (1 << 20):
          return [f'VFP({bits}, {d}) = Load<{bits}>({at});']
        return [f'Store<{bits}>({at}, VFP({bits}, {d}));']
      if w & 0x0FE000D0 == 0x0C400010 and double:  # vmov of two registers
        if PC in (rd, rn):
          raise Unknown
        if w & (1 << 20):
          self.wrote |= {rd, rn}
          return [f'r{rd} = VFP(uint32_t, {2 * m});', f'r{rn} = VFP(uint32_t, {2 * m + 1});']
        return [f'VFP(uint32_t, {2 * m}) = r{rd};', f'VFP(uint32_t, {2 * m + 1}) = r{rn};']
      raise Unknown
    if top != 14:
      raise Unknown
    if w & 0x0FE00F7F == 0x0E000A10:  # vmov of one register
      if w & (1 << 20):
        return [self.assign(rd, f'VFP(uint32_t, {rn << 1 | (w >> 7) & 1})')]
      return [f'VFP(uint32_t, {rn << 1 | (w >> 7) & 1}) = {self.reg(rd, i)};']
    if w & 0x0FFF0FFF == 0x0EF10A10:  # vmrs
      if rd == PC:
        self.now = 'other'
        return ['n = state->vfp_n; z = state->vfp_z; c = state->vfp_c; '
                'v = state->vfp_v;']
      raise Unknown
    if w & 0x10:
      raise Unknown
    op = (w >> 20) & 11
    # What gives no number, or one that does not fit, is left to the simulator,
    # which knows how NaNs are kept and notes what went wrong.
    leave = ' '.join(self.leave(i))
    minus = bool(w & 0x40)
    sign = {(2, False): '*', (3, False): '+', (3, True): '-', (8, False): '/'}.get(
        (op, minus))
    if sign:
      return [f'const {type_} x = {N} {sign} {M};', f'if (x != x) {{ {leave} }}',
              f'{D} = x;']
    if op == 11:
      sub, high = rn, (w >> 7) & 1
      if not w & 0x40:
        if w & 0xA0:
          raise Unknown
        bits = rn << 4 | w & 15  # A sign, an exponent of 3 bits, and 4 of fraction.
        value = (16 + (bits & 15)) / 16 * 2.0 ** (((bits >> 4) & 7 ^ 4) - 3)
        return [f'{D} = {type_}({-value if bits & 128 else value!r});']
      single = f'VFP(%s, {(w & 15) << 1 | (w >> 5) & 1})'
      if sub == 7 and high:  # To the other precision.
        if double:
          to, source = f'VFP(float, {rd << 1 | (w >> 22) & 1})', M
        else:
          to, source = f'VFP(double, {((w >> 22) & 1) << 4 | rd})', M
        other = 'float' if double else 'double'
        return [f'const {type_} x = {source};', f'if (x != x) {{ {leave} }}',
                f'{to} = static_cast<{other}>(x);']
      if sub == 8:  # From an integer.
        integer = 'int32_t' if high else 'uint32_t'
        return [f'{D} = static_cast<{type_}>({single % integer});']
      if sub in (12, 13) and high:  # To an integer, toward zero.
        integer = 'int32_t' if sub == 13 else 'uint32_t'
        low, over = (('-2147483649.0', '2147483648.0') if sub == 13 else
                     ('-1.0', '4294967296.0'))
        return [f'const double x = {M};',
                f'if (!(x > {low} && x < {over})) {{ {leave} }}',
                f'VFP({integer}, {rd << 1 | (w >> 22) & 1}) = '
                f'static_cast<{integer}>(x);']
      bits = 'uint64_t' if double else 'uint32_t'
      if sub == 0:
        top_bit = '(uint64_t{1} << 63)' if double else '(uint32_t{1} << 31)'
        if high:
          return [f'VFP({bits}, {d}) = VFP({bits}, {m}) & ~{top_bit};']
        return [f'VFP({bits}, {d}) = VFP({bits}, {m});']
      if high:
        raise Unknown  # Notes NaNs.
      if sub == 4 or (sub == 5 and not w & 0x2F):
        other = M if sub == 4 else f'{type_}{{0}}'
        return [f'Compare(state, {D}, {other});']
      if sub == 1 and not high:
        top_bit = '(uint64_t{1} << 63)' if double else '(uint32_t{1} << 31)'
        return [f'VFP({bits}, {d}) = VFP({bits}, {m}) ^ {top_bit};']
    raise Unknown

  def translate(self):
    """Returns C++, or None if none of it can be translated."""
    words = self.words
    self.leaders, self.entries = {0}, {0}
    # First where blocks begin, and what each changes, without knowing what has
    # changed before; then the same again with that.
    self.dirty = set()
    reached, todo, flow = {}, [0], {}
    while todo:
      i = todo.pop()
      while i < len(words) and i not in reached:
        self.setter = None
        before = len(self.leaders), len(self.entries)
        cond = words[i] >> 28
        try:
          self.one(words[i], i)
          known = True
        except Unknown:
          known = False
          self.ends = True
          self.wrote, self.now = set(), None
        table = known and (len(self.leaders) != before[0])
        next_ = []
        if known:
          w = words[i]
          if (w >> 25) & 7 == 5 and not w & (1 << 24) and cond != 15:
            t = self.index(self.start + 4 * i + 8 +
                           (((w & 0xFFFFFF) ^ 0x800000) - 0x800000) * 4)
            if t is not None:
              next_.append(t)
          if table:
            at = i + 2
            while at < len(words) and words[at] >> 24 == 0xEA:
              next_.append(at)
              at += 1
        call = known and self.ends and i + 1 in self.entries
        # A call goes on with fresh registers; anything else with what it has.
        if call:
          next_.append(i + 1)
        if (not self.ends or cond < 14) and known:
          next_.append(i + 1)
        reached[i] = (known, self.ends, frozenset(self.wrote), call, self.now)
        flow[i] = next_
        for t in next_:
          if t != i + 1 or self.ends:
            self.leaders.add(t)
            todo.append(t)
        if self.ends and not (cond < 14 and known):
          break
        i += 1
    self.reached = reached
    # An entry has to do something, or the simulator and it would wait for each
    # other.
    entries = {i for i in self.entries
               if i in reached and (reached[i][0] or words[i] >> 28 < 14) and
               reached[i][0]}
    if 0 not in entries:
      return None
    if self.flags_used_at(entries):
      return None
    # What may have changed since the registers were loaded, before each.
    dirty = {i: set() for i in reached}
    todo = list(reached)
    while todo:
      i = todo.pop()
      known, ends, wrote, call, _ = reached[i]
      for t in flow[i]:
        if t not in reached:
          continue
        conditional = words[i] >> 28 < 14
        out = (dirty[i] | wrote)
        if call and t == i + 1:
          out = set(dirty[i]) if conditional else set()
        if not out <= dirty[t]:
          dirty[t] |= out
          todo.append(t)
    return self.write(entries, dirty)

  def flags_used_at(self, entries):
    """Whether code relies on flags from before a start."""
    seen, todo = set(), list(entries)
    while todo:
      i = todo.pop()
      while i in self.reached and i not in seen:
        seen.add(i)
        w = self.words[i]
        cond = w >> 28
        known, ends, _, call, now = self.reached[i]
        if cond < 14:
          return True
        if (known and now == 'test') or (w >> 25) & 7 in (0, 1) and \
            (w >> 21) & 15 in (5, 6, 7) and w & 0x90 != 0x90:
          # The carry stays as it was; nothing may ask for it. Rare enough.
          pass
        if now or not known or (ends and not self.branch(w)):
          break
        if self.branch(w):
          t = self.index(self.start + 4 * i + 8 +
                         (((w & 0xFFFFFF) ^ 0x800000) - 0x800000) * 4)
          if t is None:
            break
          i = t
        else:
          i += 1
    return False

  @staticmethod
  def branch(w):
    return (w >> 25) & 7 == 5 and not w & (1 << 24)

  def write(self, entries, dirty):
    words = self.words
    for i, (known, ends, _, call, _) in self.reached.items():
      if call:
        self.leaders.add(i + 1)
    body = []
    self.setter = None
    order = sorted(self.reached)
    for k, i in enumerate(order):
      w = words[i]
      cond = w >> 28
      if i in self.leaders:
        self.setter = None
        if i in self.entries and i in entries and i != 0:
          body.append(f' E{i}:')
          body.append('  LOAD();')
        body.append(f' L{i}:')
      self.dirty = dirty[i]
      try:
        made = self.one(w, i)
        ends = self.ends
      except Unknown:
        self.unknown.append(w)
        made, ends = self.leave(i), True
        cond = 14
        self.now = None
      # A call whose return address is no good to start at.
      if i + 1 in self.entries and i + 1 not in entries:
        made = [line for line in made if not line.startswith('goto E')]
        if made and made[-1].startswith('if (pc !='):
          made[-1] = 'return pc;'
      text = ' '.join(line for line in made if line)
      if cond < 14:
        body.append(f'  if ({self.condition(cond)}) {{ {text} }}')
      elif text:
        body.append(f'  {{ {text} }}')
      if self.now:
        self.setter = self.now if cond >= 14 else 'other'
      goes_on = not ends or cond < 14
      if goes_on and (k + 1 == len(order) or order[k + 1] != i + 1):
        self.dirty = dirty[i] | self.reached[i][2]
        body.append(f'  {{ {" ".join(self.leave(i + 1))} }}')
    symbol = f'T_{self.name}'
    starts = sorted(entries - {0})
    cases = ' '.join(f'case {self.start + 4 * i}u: goto L{i};' for i in starts)
    # L, not E: the registers have been loaded.
    self.starts = [0] + starts
    return '\n'.join([
        f'uint32_t {symbol}(State* state, uint32_t pc) {{', '  BEGIN();',
        f'  switch (pc - base) {{ {cases} }}' if cases else '',
        *body, '}', ''])


def main():
  source, names, output = sys.argv[1:4]
  code, starts = read(source)
  wanted = [n for n in (line.split('#')[0].strip() for line in open(names)) if n]
  missing = [n for n in wanted if n not in code]
  if missing:
    sys.exit(f'translate_builtins.py: V8 has no {", ".join(missing)}')
  good = list(wanted)
  while True:
    translated = {starts[n]: f'T_{n}' for n in good}
    functions = [Function(n, code[n], starts[n], translated) for n in good]
    texts = [f.translate() for f in functions]
    bad = {f.name for f, t in zip(functions, texts) if t is None}
    if not bad:
      break
    print('translate_builtins.py: left out:', ' '.join(sorted(bad)), file=sys.stderr)
    good = [n for n in good if n not in bad]
  with open(output, 'w') as out:
    out.write('// Generated by translate_builtins.py. Do not edit.\n\n'
              '#include <iterator>\n\n#include "manganese/translator/translated-code-internal.h"\n\n'
              'namespace manganese::translated {\n\nnamespace {\n\n')
    for f in functions:
      out.write(f'uint32_t T_{f.name}(State* state, uint32_t pc);\n')
    out.write('\n' + '\n'.join(texts))
    out.write('\n}  // namespace\n\nconst Entry kEntries[] = {\n')
    for f in functions:
      for i in f.starts:
        out.write(f'    {{{f.start + 4 * i}u, T_{f.name}}},\n')
    out.write('};\nconst size_t kEntryCount = std::size(kEntries);\n\n'
              '}  // namespace manganese::translated\n')
  unknown = {}
  for f in functions:
    for w in f.unknown:
      unknown[w] = unknown.get(w, 0) + 1
  f = sum(len(f.reached) for f in functions)
  print(f'translate_builtins.py: {len(functions)} functions, {f} instructions, '
        f'{sum(unknown.values())} left to the simulator', file=sys.stderr)
  if '-v' in sys.argv:
    for w, count in sorted(unknown.items(), key=lambda x: -x[1])[:40]:
      print(f'  {w:08x} {count}', file=sys.stderr)


if __name__ == '__main__':
  main()
