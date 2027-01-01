// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The timing report: what the engine spends its time on while something runs,
// as text to send. Steps of Speedometer are told apart, by the marks it makes.
// The engine keeps the times (renderer/manganese/timing.cc).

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
export function createTiming({ send, prompts, about, focusPage }) {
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

  const dialog = document.createElement('dialog');
  dialog.className = 'timing';
  const area = document.createElement('textarea');
  area.readOnly = true;
  area.wrap = 'off';
  area.setAttribute('aria-label', 'Timing report');
  const button = (label, act) => {
    const made = document.createElement('button');
    made.type = 'button';
    made.textContent = label;
    made.onclick = act;
    return made;
  };
  const ends = document.createElement('div');
  ends.className = 'ends';
  const copy = button('Copy report', async () => {
    area.select();
    try {
      await navigator.clipboard.writeText(area.value);
      copy.textContent = 'Copied';
    } catch {  // It is selected: the user can.
      copy.textContent = 'Press and hold the text to copy';
    }
  });
  ends.append(copy, button('Close', () => dialog.close()));
  dialog.append(area, ends);
  document.body.append(dialog);

  stop.onclick = () => {
    notice.hidden = true;
    send('timing', { on: false });
  };
  return {
    start() {
      send('timing', { on: true });
      notice.hidden = false;
      focusPage();
    },
    show({ json, frames, move }) {
      if (!json) return;
      area.value = describeTiming(JSON.parse(json), about(), frames, move);
      copy.textContent = 'Copy report';
      dialog.showModal();
    },
  };
}
