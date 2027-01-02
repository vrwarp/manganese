# Design: V8's ARM code as WebAssembly

Status, 2027-01-01: the user has approved the direction, and the iPad's numbers
allow it. Stage 1 is released and on by default, with a setting
to turn it off: 1.67 became 2.7 on the iPad. See "What
stage 1 gives so far". Stage 2 is next. It answers "JavaScript engine brief.md".

## In short

Translate the ARM code that V8 makes into WebAssembly, and leave the rest of V8 as
it is. First V8's built-in functions, when manganese is built; then the code that
V8's compilers make, in the browser. The simulator stays for everything that is not
translated, and can take over at any instruction.

| | Share of simulated instructions | Expected score on the iPad, from 1.65 |
| --- | --- | --- |
| Stage 1: built-in functions | 69% | 2.3 to 2.6 |
| Stage 2: compiled code as well | nearly all | 2.6 to 3.4 |

**A score of 3 needs both stages.** Stage 1 alone cannot reach it: if the built-in
functions took no time at all, the score would be 2.9.

## What was measured

On x86 in Chromium, with software drawing, at commit b4041fa. Speedometer 3.1, one
iteration, 0.97 on an otherwise idle machine. The counts are one sample of every
1009 simulated instructions, and repeat to within 0.3%.

An iteration is 4.0 thousand million ARM instructions:

| Share | |
| --- | --- |
| 38% | Built-in functions: inline caches |
| 19% | Built-in functions: others |
| 8% | Built-in functions: assembly, such as calls and entries to C++ |
| 4% | Built-in functions: bytecode handlers |
| 14% | Maglev's code |
| 7% | Sparkplug's code |
| 7% | TurboFan's code |
| 2% | Regular expressions |

- **The built-in functions are concentrated.** 50 pieces of code, among them each
  compiler's as one, have 85% of all instructions, and 200 have 98%. There are
  2207 built-in functions.
- **Pages' functions are not.** With what they call, the first 10 have 21%, the
  first 200 have 67% and the first 1000 have 88%, of 10,300.
- Between one call or return and the next there are 41 instructions, which is
  plenty to pay for loading and storing registers.
- 1.5% of the instructions take the simulator's slow path.
- The built-in functions are 2.2 MB of ARM code with 135,000 basic blocks. Some 80
  mnemonics make up 99.9% of it.

V8's compilers, each by leaving some out, in a build that counts, which is slower:

| | Score | Instructions |
| --- | --- | --- |
| All of them, twice | 0.80, 0.77 | 4.0 thousand million |
| Without TurboFan | 0.81 | 4.1 |
| Without TurboFan and Maglev | 0.52 | 9.7 |
| All, and Sparkplug from the first call | 0.81 | 3.8 |

**Maglev is worth a great deal and TurboFan nothing**, on Speedometer and with one
iteration. So stage 2 can begin without TurboFan, which is one compiler fewer to get
right. Other pages may differ; that is to be measured before it is left out.

A CPU profile of the same gives the simulator 57% and garbage collection 19%, where
the brief's has 63% and 8%. The simulator took some 5 ns for an instruction there,
with the profiler's own cost, against 3 in the small loops below.

The same few instructions, simulated and as WebAssembly (`jit-bench.html`), in ns
for each ARM instruction:

| | iPad, Safari 27.2 | x86, Chromium |
| --- | --- | --- |
| Simulated: a loop, and calls | 3.0, 3.8 | 3.1, 3.4 |
| A loop, registers in locals | 0.34 | 0.38 |
| The same, registers in memory | 1.27 | 0.39 |
| Calls that nest, within and between modules | 0.32, 0.40 | 0.46, 0.53 |
| Tail calls, within and between modules | 1.38, 1.48 | 0.54, 1.70 |
| Back to a loop that calls the next function | 2.33 | 2.50 |
| A function of 512 blocks, 49 KB | 0.34 | 0.37 |
| A function of 2048 blocks, 196 KB | 0.95 | 0.37 |
| 800 functions of 100 instructions: calls 2 to 10 | 7.0 | 1.3 |
| Calls 11 to 50 | 6.0 | 1.0 |
| Calls 51 to 200 | 1.4 | 0.8 |
| Calls 1001 to 5000 | 1.2 | 0.8 |

A module of one function of 1 KB takes 28 us to make on the iPad, one of a hundred
2.5 us for each. Calls nested 319 to 2764 deep there, without a clear pattern.

What the iPad adds:

- **Hot code is 9 times as fast as simulated**, more than the 5 asked for.
- **New code is slower than simulated, twice, for some 50 calls.** Then it is 2 to 3
  times as fast, and 9 times only once Safari has optimized it. So the gain depends
  on how much of the time is in code that gets that far. Translating what runs
  seldom loses.
- **Registers have to be in locals**: in memory they cost four times as much.
- **Somewhere between 49 and 196 KB, Safari stops optimizing a function.**
- Making modules is cheap. Waiting for them to get fast is not.
- At worst some 300 small calls fit on the stack.

### What that rules out

- **A compiler from bytecode, as the first step.** Bytecode handlers are 4%. Code
  made from bytecode would call the same inline caches, in the simulator.
- **A way to call that leaves the WebAssembly stack empty**, by tail calls or by
  going back to a loop. It loses most of the gain between
  modules, and on the iPad within one too.
- **Translating code when it is new.**

## How it works

**The state stays where it is.** Registers, flags and the stack of the simulated
machine are in linear memory today. Translated code loads the registers it uses into
locals, and stores those it changed before it calls or returns. So V8's stack walks,
garbage collector, exceptions, deoptimizer and debugger see what they see now, and
no pointer is hidden in a local across a call.

**A function in, an address out.** Each translated function returns the address at
which the simulated machine goes on. A call stores the return address as ARM does,
calls the translation, and compares what it returns:

- It is the return address, as nearly always: go on.
- It is another, and the stack pointer shows that this frame is still there: a tail
  call. Run that, translated or simulated, and compare again.
- It is another, and the frame is gone: an exception or a deoptimization. Return
  the address to the caller, which does the same.

V8 deoptimizes a function that is waiting for a call by replacing its return address
on the stack, so the comparison finds that too.

**Calls nest, up to a limit.** That uses the browser's stack, of which an iPad has
little. Translated calls count in `manganese_stack_level`. At the limit, all of them
return to the simulator's loop, which goes on with an empty stack. Nothing is
suspended for it, and since V8 checks the simulated stack as before, a runaway
recursion stays a `RangeError`.

**The simulator can take over anywhere.** An instruction or jump that the translator
does not know ends the translation there with its address.

**Switching it off** empties the map from addresses to translations. It is a
setting, "Faster scripts".

### Stage 1: built-in functions

They never change after the build. A build step reads them from `embedded.S`, writes
C++ with one function for each and a local variable for each register, and clang
compiles that into the engine. Clang then arranges the jumps, drops flags nobody
reads, and optimizes, which matters in Safari, whose first compiler does little of
that. Nothing is made in the browser.

The simulator looks up the target of each call and return among them.

First the 20 that run most, then, if the iPad confirms it, those that matter across
several sites, not only in Speedometer. All of them might add 4 to 6 MB before
compression; a few hundred, well under 1 MB. These are guesses.

### Stage 2: compiled code

The same translator in the engine, writing WebAssembly itself, as clang is not
there.

- **What:** code that the simulator has entered or looped in often enough. The
  count is kept by piece of code. At
  first 200 calls.
- **When:** in batches, between tasks or once enough has gathered Instances share
  the engine's memory and table.
- **Change:** `FlushICache()` is called for all code that V8 writes, moves or
  patches. It drops the translations there. A function that is running checks after
  each call whether it has been dropped, and if so returns its address to the
  simulator.
- **Release:** translations go when their code is collected, or when there are too
  many; the table's places are used again.

V8's thresholds for its own compilers are then set again by measurement.

**TurboFan has to be looked at again then.** It is off for as long as what it makes
runs in the simulator ("V8's compilers are worth less now"). Once compiled code is
WebAssembly, better code is worth more, above all in loops of numbers. So measure
with it and without, in Speedometer and in such loops, as part of this stage and not
after it. The translator already knows its code. What speaks against it stays: it
compiles on the page's own thread.

## Alternatives

- **A WebAssembly back end for Turboshaft.** Better code, as it would know types and
  need no flags. But hand-written assembly is not covered, every built-in function
  would need two forms while the simulator remains, and it is some ten thousand
  lines. It can replace stage 1's translator later, function by function, with the
  same way to call.
- **Smaller things.** `Redirection::Get()` searches a list at each use and takes
  1.8% of the Worker's time here; a map mends that. Garbage collection took 19%
  here, and `main` has stopped needless collections since. Both are worth having,
  and neither comes near 3.

## What it should gain

From the brief's profile, in which the simulator has 63% of the time, and taking
each instruction to cost the same:

| | Built-in functions | Compiled code | Score |
| --- | --- | --- | --- |
| Stage 1, three times as fast | 3x | 1x | 2.3 |
| Stage 1, five times | 5x | 1x | 2.5 |
| Stage 1, without limit | | 1x | 2.9 |
| Stage 2, three times, 5% for translating | 3x | 3x | 2.6 |
| Stage 2, five times, 5% for translating | 5x | 5x | 3.0 |
| Stage 2, eight times, 3% for translating | 8x | 8x | 3.4 |

So **3 is within reach but without much to spare**: it takes about five times the
speed in practice. Code that Safari has optimized reaches nine in the loops above,
which are kinder than real code, and code it has not reaches two to three.

### How we would notice being wrong

| Assumption | Seen by | If it is wrong |
| --- | --- | --- |
| Safari runs such code at least 5 times as fast as the simulator | `jit-bench.html` | Stop, and reconsider |
| Nested calls are cheap in Safari, and enough of them fit | the same | Inline small built-in functions |
| The 20 hottest gain at least 3 times | their own counts and times, after the first week's work | Stop before the rest |
| Safari optimizes the large ones | time by function on the iPad | Split them |
| New code gets fast soon enough | the curve in `jit-bench.html` | Higher threshold; less from stage 2 |
| The memory for compiled code suffices | Speedometer with ten iterations | Fewer translations |

## What stage 1 gives so far

The 20 built-in functions that ran most, in Chromium on x86:

| | Off | On |
| --- | --- | --- |
| Score, twice each | 0.94, 1.04 | 1.30, 1.35 |
| Time in those functions, in a profile | 9.7 s (41% of the simulator's) | 1.3 s |

They are **7.4 times as fast**, where 3 was asked for. Every suite gained, from 1.07
times (WebComponents) to 1.67 (Vue).

On the iPad, Safari 27.2, one iteration each:

| | Off | On |
| --- | --- | --- |
| Score | 1.644 | 2.033 |
| All suites together | 15.7 s | 12.2 s |
| Least gain, TodoMVC-WebComponents | 229 ms | 218 ms |
| Most, React-Stockcharts-SVG | 2225 ms | 1494 ms |

If these functions have the share of the time there that they have on x86, 4.1 s,
then what is left of it is 0.6 s: seven times as fast there too.

**Then 374 functions**, chosen by what runs in Speedometer and on five sites: bbc.com,
reddit.com, react.dev, developer.mozilla.org and en.wikipedia.org. On those the
built-in functions have 67 to 88% of all simulated instructions, and these 374
nearly all of that. In Chromium on x86, with threads and the newer garbage
collection of `main`:

| | Off | On |
| --- | --- | --- |
| Score | 0.87, 0.92, 1.02 | 1.52, 1.44, 1.54, 1.46 |
| Simulator, in a profile | 24 s with an earlier build | 8.7 s |
| Translated functions, in the same | | 2.1 s |

What the simulator still does is nearly all code of V8's compilers: stage 2.

On the iPad, Safari 27.2, without shared memory:

| | Off | On, twice |
| --- | --- | --- |
| Score | 1.674 | 2.683, 2.709 |
| All suites together | 15.6 s | 9.2, 9.1 s |
| Least gain, TodoMVC-JavaScript-ES5 | 534 ms | 523, 483 ms |
| Most, React-Stockcharts-SVG | 2236 ms | 965, 969 ms |

That is the upper end of what was expected of stage 1, and more. A score of 3 is now
11% away.

Two things differ from the design above:

- Each address behind a call is a place to start at, too. So whatever is out of the
  ordinary returns to the simulator's loop, which goes on from there, and no frame
  has to be told from another by its stack pointer.
- C++ is never called from translated code, only from that loop. So translated
  calls nest no deeper than a fixed number, 12, and never under the engine's own.

In a build with `manganese_verify_translation`, at least 35 million runs over all of
Speedometer and 15 million on sites came to what the simulator did, register by
register and write by write. Three faults put in on purpose were found. An address
where a translation left can come by earlier, in a loop or another call, so the
check goes on until all is equal or the simulator is out of built-in code.

## What is left for stage 2

Measured on 2027-01-02 with stage 1 on, one iteration of Speedometer in Chromium on
x86. An iteration simulates 1.3 thousand million instructions, where it was 4.0, and
94% of them are code of V8's compilers:

| | Share | Pieces | ARM code | Instructions between calls and returns |
| --- | --- | --- | --- | --- |
| Maglev | 45% | 1570 | 2.7 MB | 15 |
| TurboFan | 22% | 79 | 0.2 MB | 14 |
| Sparkplug | 20% | 4808 | 4.7 MB | 7 |
| Regular expressions | 7% | 290 | 0.4 MB | 11 |

- **This code is mostly calls of built-in functions.** Those had 41 instructions
  between calls, so here what a call costs decides.
- **It is spread out.** The busiest 200 pieces have 65% of it, 800 have 87%.
- **It is rarely patched**, 131 times, but 952 pieces were replaced, moved or
  dropped. They had 23% of the work.
- The translator knows all but 1 to 5% of its instructions.

With the iPad's times from `jit-bench.html`, for new code, for code that is warm and
for calls, a model gives a **score of 3.0, between 2.8 and 3.1**, from 2.7. That is
less than the table under "What it should gain" says, which took this code for like
the built-in functions. If it took no time at all, the score would be 4.0. The model
counts nothing for calls that get cheaper on the side of the built-in functions.

### V8's compilers are worth less now

What they make is simulated, while the interpreter's own functions no longer are.
Scores on x86, twice each:

| | |
| --- | --- |
| As released | 1.69, 1.74 |
| Without TurboFan | 1.87, 1.78 |
| Without Sparkplug | 1.76, 1.80 |
| Without both | 1.78, 1.79 |
| The interpreter alone | 1.65, 1.69 |

Small loops in `d8`, in ms:

| | Floating point | Integers | Matrices | Objects | Strings | Closures |
| --- | --- | --- | --- | --- | --- | --- |
| Before stage 1 | 656 | 1183 | 841 | 856 | 758 | 845 |
| As released | 607 | 1119 | 613 | 702 | 241 | 227 |
| Without TurboFan | 594 | 1050 | 627 | 799 | 251 | 230 |
| The interpreter alone | 1166 | 3504 | 1679 | 788 | 143 | 281 |

Three more runs each gave 1.77 as released and 1.80 without TurboFan: **2% faster**,
less than the first two had it. V8's mode for Maglev as the last compiler, which has
it put more functions into one, gave 1.79.

**TurboFan can go**: it costs time to compile and gains nothing, also in loops of
numbers. Maglev has to stay for those. They are also where stage 2 would gain most,
far more than in Speedometer: all of their time is in simulated code.

### Other things that were tried

| | Score on x86, four runs each, against without |
| --- | --- |
| Binaryen's optimizer on the finished engine (`tools/optimize.sh`) | 1.87 against 1.80 |
| A comparison and the branch behind it in one step of the simulator | 1.77 against 1.78: dropped |

The optimizer, TurboFan off and locals filled with zeros come to **2% together**, four
runs each against the engine that was live on 2027-01-02: 1.83 against 1.79. That is
less than each of them seemed to give alone, and about what the runs differ by.

Outside the simulator and the translated functions no function has more than 1% of
the time. Style and layout have some 7%, Maglev 5%, garbage collection 4%.

## Stage 2, in detail

Status, 2027-01-02: proposed. Nothing of it is built, and it waits for the user's
word. It replaces the sketch under "Stage 2: compiled code" where they differ.

**What it is for.** Speedometer may get from 2.7 to 3.0. Loops of numbers gain far
more, as all of their time is in simulated code: games, editors of pictures, charts,
compression and the like. The first is the goal of the brief. The second is the better
reason, and what pages would show most.

**What is translated.** Maglev's code and regular expressions. Sparkplug's adds
nothing to the model (3.0 with it, 2.99 without) and has the most pieces, 4.7 MB of
them. It stays in the simulator.

**When.** A piece counts how often it is entered, by its size, and so does a loop
each time around, or a function with one long loop would never get there. Past some
30,000 to 100,000 instructions it is put on a list. The list is translated between
tasks, or at once when a loop is what is hot. Making modules one by one costs 28 us
each on the iPad and 2.5 us in hundreds, so they go together.

**How.** The same rules as translate_builtins.py, in C++ in the engine, writing
WebAssembly itself. Each function has the form that translated built-in functions
have, and a place in the same table, so the two call each other directly. Three
things are new:

- *Places to start at*: behind calls, as before, and at the heads of loops, for the
  loop that is running when its translation is ready.
- *Jumps*: clang arranged them before. Loops that nest become loops of WebAssembly,
  and what does not fit goes through a switch.
- *Constants*: the collector moves objects and writes their new addresses into the
  code. So these are loaded from there each time and never copied.

**What ends a translation.** `FlushICache()` says what was written. Code is not
moved (`--no-compact-code-space`), which leaves patches and code that is gone. A
function that runs compares a count after each call and leaves if its code has
changed. Places in the table are used again.

**Where it stays off at first.** In pages' workers: each thread has a table of its
own, so a worker needs its own instances. They go on as now.

**Memory.** Stage 1 costs some 60 MB in Chromium, outside the engine's own memory.
This adds to it. There is a limit to how much is translated, and the oldest goes
first. What an iPad says decides the limit.

### Steps, and when to stop

1. **A trial on the iPad**, in about a week's work for a person: the translator in
   the engine, for functions that are a loop of numbers and for the 50 busiest pieces
   of Speedometer. On a test page, as with stage 1.
   *Stop* if such loops are not at least 4 times as fast, or if Speedometer loses.
2. **All of Maglev's code and regular expressions**, with the limit on memory and
   the verification of stage 1, where each run is compared with the simulator's.
3. **V8's own tests**, all checks, and a release behind "Faster scripts".
4. **TurboFan again**, with and without, and V8's thresholds.

### What could go wrong

| | Seen by | Then |
| --- | --- | --- |
| A call costs more than the gain of the 15 instructions between two | Step 1, Speedometer | Only code with loops |
| New code stays slow for too long in Safari | Step 1 | A higher threshold |
| Code that deoptimizes again and again is translated each time | Counting translations by function | Give up on a function after a few |
| Memory on the iPad | The Memory report, and pages that load again by themselves | A lower limit |
| A wrong result | The verification, and V8's tests | It is not released |

## Checking

- **Each run against the simulator:** `manganese_verify_translation = true` in
  `args.gn`. What translated code wrote is undone, the simulator carries out the same
  instructions one at a time, and registers and memory are compared.
- **V8's `mjsunit` in `d8`**, each test with translation and without
  (`tools/check_mjsunit.mjs`). Of 8577 tests, 8184 pass both ways and 391 fail both
  ways. Two were only too slow without, and pass there given 33 s. Of the 391, 122
  run out of time, and 269 say the same both ways: most ask for flags of debug
  builds. Left out are the tests of pages' WebAssembly, the sandbox and `d8`'s
  workers.
- All of AGENTS.md's checks on and off, also with `#stack=40`, and Speedometer.

## Where each decision comes from

| Decision | From |
| --- | --- |
| Translate ARM code rather than bytecode | The counts above |
| State in linear memory | `simulator-arm.h`; `docs/runtime/stack-walking.md` of V8 |
| Comparing the returned address | `deoptimizer.cc`, which replaces it on the stack; `isolate.cc` for exceptions |
| `FlushICache()` as the one place for changes | its callers in `src/` |
| Calls that nest | `jit-bench.html`, in Chromium |
| A limit by `manganese_stack_level` | `v8/include/manganese-stack.h` |
| C++ as the form of stage 1 | The built-in functions are fixed at the build |

None of it comes from v8-wasm or orivon. The files that the brief excludes were not
opened, and neither project was looked up.
