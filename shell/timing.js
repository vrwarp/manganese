// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The timing report: what the engine spends its time on while something runs,
// as text to send. Steps of Speedometer are told apart, by the marks it makes.
// The engine keeps the times (renderer/manganese/timing.cc).

import { recordWork } from './page-work.js';
import { createReport } from './report.js';

const SAMPLED = 64;  // Every how many-th call from script into C++ is timed.
const WORK = ['script', 'native', 'compile', 'optimize', 'collect', 'html',
              'style', 'layout', 'paint', 'draw', 'other', 'waiting'];

// The time of sampled calls stands for that of all, which is within script's.
function spread(parts) {
  const all = { ...parts };
  const native = Math.min((all.native ?? 0) * SAMPLED,
                          (all.script ?? 0) + (all.native ?? 0));
  all.script = (all.script ?? 0) + (all.native ?? 0) - native;
  all.native = native;
  return all;
}
const sum = (list) => list.reduce((total, parts) => {
  for (const [name, time] of Object.entries(parts)) {
    total[name] = (total[name] ?? 0) + time;
  }
  return total;
}, {});
const length = (parts) => Object.values(parts).reduce((a, b) => a + b, 0);
const cell = (value, width) => String(value).padStart(width);
const ms = (time, width = 8) => cell(Math.round(time ?? 0), width);

const PARTS = {
  between: 'from one to the next', engine: 'engine', gpu: 'GPU done after',
  shown: 'shown after', timer: 'timer late by',
};
function describeFrames({ frames, ticks, held, parts }) {
  return [`Frames: ${frames}, in ${ticks} ticks, ${held} of which had to wait`,
    ...Object.entries(parts).filter(([, times]) => times).map(([name, times]) =>
        PARTS[name].padEnd(22) + times.map((time) => cell(time.toFixed(1), 7)).join('')),
    '(ms: the middle one, and what a tenth is above)'];
}

// What the compositor's own thread says: paint is that of tiles there.
function describeThread({ json, frames, swiped }) {
  const { all, length } = JSON.parse(json);
  const names = { paint: 'tiles', html: 'pictures', style: 'planning',
                  layout: 'taking over', draw: 'frames', other: 'other',
                  waiting: 'waiting' };
  return ['', '', "The compositor's thread", ...describeFrames(frames),
    ...Object.entries(names).map(([name, text]) => text.padEnd(10) +
        ms(all[name], 9) + cell(`${Math.round(100 * (all[name] ?? 0) / length)}%`, 6)),
    ...swiped ? describeSwipes(swiped) : []];
}

// What the app's own page did meanwhile.
function describePage(works) {
  const rows = Object.entries(works).filter(([, { total }]) => total >= 1)
      .sort(([, a], [, b]) => b.total - a.total).slice(0, 8);
  return ['', '', "The app's page (ms)        in all    times  longest  over 8 ms",
    ...rows.map(([name, { total, count, longest, long }]) =>
        name.padEnd(22) + cell(Math.round(total), 11) + cell(count, 9) +
        cell(longest.toFixed(1), 9) + cell(long, 11))];
}

// The longest waits for a frame while something was scrolled, and what was done
// in them. What is not that thread's: how long the GPU was waited for, how long
// no touch came, and how late the latest of them was.
function describeSwipes({ counts: [here, main], frames = 0, over, gaps, hitches }) {
  const touches = `Touches: ${here} scrolled at once, ${main} left to the page's thread`;
  if (!frames) return ['', touches];
  const names = Object.keys(hitches[0]?.parts ?? {});
  const heads = [...names, 'GPU', 'no input', 'late'];
  const row = (values) => values.map((value) =>
      cell(value < 1 ? '.' : Math.round(value), 9)).join('');
  return ['', touches, `While scrolling: ${frames} frames, ${over} of them after more than 25 ms`,
    `  apart by ${gaps.map((gap) => gap.toFixed(1)).join(' / ')}` +
        '   (middle / a tenth is above / a hundredth / longest)',
    ...hitches.length ? ['The longest (ms):',
      cell('apart', 7) + heads.map((name) => cell(name.slice(0, 8), 9)).join('')] : [],
    ...hitches.map(({ gap, parts, waited, moved, late, touched }) =>
        cell(Math.round(gap), 7) + row([...names.map((name) => parts[name]),
                                        waited, moved, late]) +
        (touched ? '' : '   after the finger'))];
}

export function describeTiming(report, about, frames, move) {
  const lines = [
    about,
    `Recorded ${(report.length / 1000).toFixed(1)} s. Clock: every ` +
        `${report.grain.toFixed(3)} ms, a look ${(report.look * 1000).toFixed(2)} us`,
    `Moves to an empty stack: ${report.moves}, in steps ${report.movesInSteps}. ` +
        `One takes ${(move * 1000).toFixed(1)} us`,
    ...frames ? describeFrames(frames) : [],
    '',
  ];
  const { steps } = report;
  const sync = spread(sum(steps.map((step) => step.sync)));
  const async = spread(sum(steps.map((step) => step.async)));
  const all = spread(report.all);
  lines.push(`ms${cell('recorded', 17)}${cell('sync', 9)}${cell('async', 9)}` +
             `${cell('entered', 10)}`);
  for (const name of WORK) {
    lines.push(name.padEnd(10) + ms(all[name], 9) + ms(sync[name], 9) +
               ms(async[name], 9) + cell(report.times[name] ?? 0, 10));
  }
  lines.push('total'.padEnd(10) + ms(length(all), 9) + ms(length(sync), 9) +
             ms(length(async), 9));
  if (steps.length) {
    const suites = new Map();
    for (const { name, sync, async } of steps) {
      const suite = name.slice(0, name.indexOf('.'));
      if (!suites.has(suite)) suites.set(suite, []);
      suites.get(suite).push(sync, async);
    }
    const shown = WORK.filter((name) => name !== 'optimize');
    lines.push('', 'suite'.padEnd(22) + cell('total', 6) +
        shown.map((name) => cell(name.slice(0, 7), 8)).join(''));
    for (const [suite, parts] of suites) {
      const one = spread(sum(parts));
      one.compile = (one.compile ?? 0) + (one.optimize ?? 0);
      delete one.optimize;
      lines.push(suite.replace('TodoMVC-', '').slice(0, 21).padEnd(22) +
          ms(length(one), 6) + shown.map((name) => ms(one[name])).join(''));
    }
  }
  return lines.join('\n');
}

// `send` reaches the engine, and about() says what runs it. `prompts` is where
// notices go.
// `askThread(on)` is for the compositor's own thread, and resolves at the end to
// its part, or to null if it has none.
export function createTiming({ send, askThread, prompts, about, focusPage }) {
  const notice = document.createElement('div');
  notice.className = 'prompt';
  notice.hidden = true;
  const text = document.createElement('span');
  text.textContent = 'Recording times';
  text.style.padding = '8px';
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.textContent = 'Stop and show';
  notice.append(text, stop);
  prompts.append(notice);

  const report = createReport('Timing report');
  let thread = null;
  let works = null;

  stop.onclick = () => {
    notice.hidden = true;
    thread = askThread(false);
    works = recordWork(false);
    send('timing', { on: false });
  };
  return {
    start() {
      askThread(true);
      recordWork(true);
      send('timing', { on: true });
      notice.hidden = false;
      focusPage();
    },
    async show({ json, frames, move }) {
      if (!json) return;
      const part = await thread;
      report.show(describeTiming(JSON.parse(json), about(),
                                 part ? null : frames, move) +
                  (part ? describeThread(part).join('\n') : '') +
                  describePage(works).join('\n'));
    },
  };
}
