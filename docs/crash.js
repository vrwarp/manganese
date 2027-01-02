// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What the user sees when the engine stops, and can send to whoever looks into
// it. Nothing is sent by itself.

const LINES = 15;  // Of the console, kept for the report.

import { measureStack, shortenTrace } from './stack.js';

// In megabytes, by what it is for.
const describeHeld = (held) => 'Of that: ' + [
  ['in use', held.malloc], ['scripts', held.scriptHeld],
  ['scripts, outside', held.scriptOutside], ['pages', held.pageHeld],
  ['texts and arrays', held.buffers],
  ['decoded pictures', held.decoded + held.decoders],
  ['files', held.pictureFiles + held.otherFiles], ['tiles', held.tiles],
  ['uploaded pictures', held.uploaded],
].map(([name, bytes]) => `${name} ${Math.round(bytes / 1048576)}`).join(', ') +
    `. Documents: ${held.contexts}, left: ${held.detached}`;

// Whether this page went away while it was in view and without a word, as when
// the system closes it for its use of memory, or after the engine had stopped.
const RUNNING = 'manganese:running';
let stopped = false;
export function watchForBadEnd() {
  const endedBadly = localStorage.getItem(RUNNING) !== null;
  const note = () => {
    if (!document.hidden) localStorage.setItem(RUNNING, '1');
    else if (!stopped) localStorage.removeItem(RUNNING);
  };
  note();
  document.addEventListener('visibilitychange', note);
  addEventListener('pagehide', () => {
    if (!stopped) localStorage.removeItem(RUNNING);
  });
  addEventListener('pageshow', note);
  return endedBadly;
}

export function createCrashReport({ view, about, reload }) {
  const started = Date.now();
  const lines = [];
  let panel = null;

  function make(tag, className, ...children) {
    const element = document.createElement(tag);
    element.className = className;
    element.append(...children);
    return element;
  }

  function describe({ text, doing, memory, stack, threads, held }) {
    const { page, scale, size, version } = about();
    return [
      `manganese: ${version}. After ${Math.round((Date.now() - started) / 1000)} s`,
      `Page: ${page ?? 'none'}`,
      `Engine memory: ${memory ?? '?'} MB, ${threads ? '' : 'not '}shared. Doing: ${doing ?? '?'}`,
      ...held ? [describeHeld(held)] : [],
      `View: ${size.width}x${size.height} at ${scale}`,
      `Stack: ${stack ?? '?'}. In the page: ${measureStack()}`,
      `Browser: ${navigator.userAgent}`, '', shortenTrace(text), '', 'Console:',
      ...lines,
    ].join('\n');
  }

  return {
    note(level, text) {
      lines.push(`${level} ${text.slice(0, 300)}`);
      if (lines.length > LINES) lines.shift();
    },
    show(data) {
      console.error(data.text);
      // The first says most, and an error that the engine outlives is no crash.
      if (panel || data.dead === false) return;
      stopped = true;
      const report = make('textarea', '');
      report.readOnly = true;
      report.setAttribute('aria-label', 'Crash report');
      const copy = make('button', '', 'Copy report');
      copy.type = 'button';
      copy.onclick = async () => {
        report.select();
        try {
          await navigator.clipboard.writeText(report.value);
          copy.textContent = 'Copied';
        } catch {  // It is selected: the user can.
          copy.textContent = 'Press and hold the text to copy';
        }
      };
      const again = make('button', 'main', 'Reload');
      again.type = 'button';
      again.onclick = reload;
      panel = make('section', 'crash', make('h1', '', 'The engine stopped'),
          make('p', '', 'Reload to go on: your tabs are kept. To help fix it, ' +
               'copy this report and send it. It names the page you were on.'),
          report, make('div', 'ends', copy, again));
      panel.setAttribute('role', 'alertdialog');
      view.append(panel);
      report.value = describe(data);
    },
  };
}
