// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The engine's side of v8/include/manganese-timing.h.

#include <emscripten/emscripten.h>

#include <array>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/json/json_writer.h"
#include "base/values.h"
#include "v8/include/manganese-timing.h"

// In stack.cc: how often something went on from an empty stack.
extern "C" int manganese_stack_moves;

namespace manganese {

namespace {

constexpr int kWorks = static_cast<int>(Work::kCount);
// In the order of Work.
constexpr std::array<const char*, kWorks> kNames = {
    "waiting", "other",   "script", "native", "compile", "optimize",
    "collect", "html",    "style",  "layout", "paint",   "draw"};

// A step of a benchmark: the calls of the test, and what follows from them.
struct Step {
  std::string name;
  std::array<double, kWorks> sync = {};
  std::array<double, kWorks> async = {};
};

struct Timing {
  int work = 0;
  double since = 0;  // When it began, or was last added.
  double started = 0;
  int moves = 0;  // Until then, and in the steps.
  int moves_in_steps = 0;
  int moves_before_step = 0;
  std::array<double, kWorks> all = {};
  std::array<int, kWorks> times = {};
  std::vector<Step> steps;
  enum { kOutside, kSync, kAsync } phase = kOutside;

  void Add() {
    const double now = emscripten_get_now();
    const double passed = now - since;
    since = now;
    all[work] += passed;
    if (phase == kSync) {
      steps.back().sync[work] += passed;
    } else if (phase == kAsync) {
      steps.back().async[work] += passed;
    }
  }
};

Timing& Get() {
  // Each thread its own: the main one, and the compositor's if it has one.
  static thread_local Timing* const timing = new Timing;
  return *timing;
}

base::DictValue Describe(const std::array<double, kWorks>& parts) {
  base::DictValue dict;
  for (int i = 0; i < kWorks; ++i) {
    if (parts[i]) {
      dict.Set(kNames[i], parts[i]);
    }
  }
  return dict;
}

}  // namespace

}  // namespace manganese

extern "C" {

constinit thread_local bool manganese_timing_on = false;

EMSCRIPTEN_KEEPALIVE int manganese_timing_switch(int work) {
  manganese::Timing& timing = manganese::Get();
  timing.Add();
  ++timing.times[work];
  return std::exchange(timing.work, work);
}

void manganese_timing_mark(const char* mark) {
  using manganese::Timing;
  if (!manganese_timing_on) {
    return;
  }
  Timing& timing = manganese::Get();
  const std::string_view name(mark);
  timing.Add();
  if (timing.phase != Timing::kOutside) {
    timing.moves_in_steps += manganese_stack_moves - timing.moves_before_step;
  }
  timing.moves_before_step = manganese_stack_moves;
  // Speedometer's: "Suite.Step-start", "-sync-end", "-async-start" and
  // "-async-end". Its others have no point in them.
  if (name.ends_with("-async-end") || name.ends_with("-sync-end")) {
    timing.phase = Timing::kOutside;
  } else if (name.ends_with("-async-start") && !timing.steps.empty()) {
    timing.phase = Timing::kAsync;
  } else if (name.ends_with("-start") && name.find('.') != name.npos &&
             timing.steps.size() < 2000) {
    timing.steps.push_back(
        {std::string(name.substr(0, name.size() - std::string_view("-start").size()))});
    timing.phase = Timing::kSync;
  }
}

// What each kind of work of this thread has taken until now, in the order of
// Work, as doubles.
EMSCRIPTEN_KEEPALIVE const double* manganese_timing_times() {
  manganese::Timing& timing = manganese::Get();
  timing.Add();
  return timing.all.data();
}

// Starts a report, or ends it and returns it as JSON.
EMSCRIPTEN_KEEPALIVE const char* manganese_timing(int on) {
  static thread_local std::string* const json = new std::string;
  manganese::Timing& timing = manganese::Get();
  json->clear();
  if (on) {
    timing = manganese::Timing();
    timing.since = timing.started = emscripten_get_now();
    timing.moves = manganese_stack_moves;
    manganese_timing_on = true;
    return json->c_str();
  }
  if (!manganese_timing_on) {
    return json->c_str();
  }
  timing.Add();
  manganese_timing_on = false;
  base::DictValue report;
  report.Set("length", timing.since - timing.started);
  // What looking at the clock costs, and how finely it goes.
  double last = emscripten_get_now();
  const double first = last;
  int steps = 0;
  constexpr int kLooks = 20000;
  for (int i = 0; i < kLooks; ++i) {
    const double now = emscripten_get_now();
    steps += now != last;
    last = now;
  }
  report.Set("look", (last - first) / kLooks);
  report.Set("grain", steps ? (last - first) / steps : 0);
  report.Set("moves", manganese_stack_moves - timing.moves);
  report.Set("movesInSteps", timing.moves_in_steps);
  report.Set("all", manganese::Describe(timing.all));
  base::DictValue times;
  for (int i = 0; i < manganese::kWorks; ++i) {
    times.Set(manganese::kNames[i], timing.times[i]);
  }
  report.Set("times", std::move(times));
  base::ListValue list;
  for (const manganese::Step& step : timing.steps) {
    base::DictValue dict;
    dict.Set("name", step.name);
    dict.Set("sync", manganese::Describe(step.sync));
    dict.Set("async", manganese::Describe(step.async));
    list.Append(std::move(dict));
  }
  report.Set("steps", std::move(list));
  *json = base::WriteJson(report).value_or("");
  return json->c_str();
}

}  // extern "C"
