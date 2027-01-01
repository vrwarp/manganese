// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// This page's side of the clipboard. The engine is in a Worker and cannot wait
// for it, so what is pasted is sent along with the paste, and what a page
// copies comes back some time after the user's action that asked for it.

export const appleHost =
    /^(Mac|iPhone|iPad|iPod)/.test(navigator.platform);
// WebKit allows the clipboard only during the user's action itself.
const webKit = navigator.vendor === 'Apple Computer, Inc.';
const windows = /^Win/.test(navigator.platform);

// How long a write may wait for the engine to say what to write.
const WRITE_WAIT = 8000;
// A button that appears under a finger or pointer already on its way down must
// not take that click as the user's answer.
const ARM_DELAY = 500;

const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// The system clipboard, read now. Must be called during a user's action.
async function readSystem() {
  if (!navigator.clipboard?.read) {
    return { text: await navigator.clipboard.readText() };
  }
  const data = {};
  for (const item of await navigator.clipboard.read()) {
    for (const [type, key] of [['text/plain', 'text'], ['text/html', 'html'],
                               ['image/png', 'png']]) {
      if (data[key] !== undefined || !item.types.includes(type)) continue;
      const blob = await item.getType(type);
      data[key] = key === 'png' ? await blob.arrayBuffer() : await blob.text();
    }
  }
  return data;
}

// What a paste event brought. The event's data can be read only during it, so
// all of it is taken before the first await.
function takePasted(transfer) {
  const string = (type) => transfer.types.includes(type)
      ? transfer.getData(type) : undefined;
  let text = string('text/plain');
  if (windows) text = text?.replace(/\r\n/g, '\n');
  const html = string('text/html');
  const taken = [...transfer.files];
  return (async () => {
    const data = { text, html, files: [] };
    for (const file of taken) {
      try {
        const bytes = await file.arrayBuffer();
        if (file.type === 'image/png' && !data.png) {
          data.png = bytes;
        } else {
          data.files.push({ name: file.name, type: file.type,
                            lastModified: file.lastModified, bytes });
        }
      } catch (error) {
        console.warn(`${file.name} was not read: ${error.message}`);
      }
    }
    return data;
  })();
}

const buffersOf = (data) => data
    ? [data.png, ...(data.files ?? []).map((file) => file.bytes)]
        .filter(Boolean)
    : [];

export function createClipboard({ worker, keys, prompts, focusPage }) {
  // Messages wait behind a paste whose data is still being gathered.
  let held = null;
  function send(message, transfer = []) {
    if (held) held.push([message, transfer]);
    else worker.postMessage(message, transfer);
  }
  function release(first, transfer) {
    const queued = held ?? [];
    held = null;
    if (first) worker.postMessage(first, transfer);
    for (const [message, buffers] of queued) {
      worker.postMessage(message, buffers);
    }
  }

  // Writing. A write begun during the user's action and given its contents
  // later is the one form every browser takes.
  let promised = null;  // {types, settle, done}

  function abandon() {
    if (!promised) return;
    clearTimeout(promised.timer);
    for (const { reject } of Object.values(promised.settle)) reject();
    promised = null;
  }

  function expectWrite(types) {
    abandon();
    if (!window.ClipboardItem || !navigator.clipboard?.write) return;
    const settle = {};
    const data = {};
    for (const type of types) {
      data[type] = new Promise((resolve, reject) => {
        settle[type] = { resolve, reject };
      });
      data[type].catch(() => {});
    }
    let done;
    try {
      done = navigator.clipboard.write([new ClipboardItem(data)]);
    } catch (error) {
      done = Promise.reject(error);
    }
    done.catch(() => {});
    promised = { types, settle, done, timer: setTimeout(abandon, WRITE_WAIT) };
  }

  async function writeNow(blobs, text) {
    if (window.ClipboardItem && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem(blobs)]);
    } else {
      await navigator.clipboard.writeText(text);
    }
  }

  // The engine's clipboardWrite: what a page copied.
  function write({ text, html, png }) {
    const blobs = {};
    if (text != null) {
      blobs['text/plain'] = new Blob([text], { type: 'text/plain' });
    }
    if (html != null) {
      blobs['text/html'] = new Blob([html], { type: 'text/html' });
    }
    if (png) blobs['image/png'] = new Blob([png], { type: 'image/png' });
    $copier.hidden = true;
    const fall = () => writeNow(blobs, text ?? '').catch(() => {
      $copy.onclick = () => {
        $copier.hidden = true;
        writeNow(blobs, text ?? '').catch((error) =>
            console.warn(`Not copied: ${error.message}`));
        focusPage();
      };
      offer($copier, $copy);
    });
    const waiting = promised;
    // The write that was begun can take this if all it declared is here. Rich
    // text declared and not written is the plain text again.
    // Only where it must be that write, as in WebKit.
    const fits = waiting && waiting.types.every((type) =>
        blobs[type] || (webKit && type === 'text/html' && blobs['text/plain']));
    if (!fits) {
      abandon();
      fall();
      return;
    }
    promised = null;
    clearTimeout(waiting.timer);
    for (const type of waiting.types) {
      waiting.settle[type].resolve(blobs[type] ?? new Blob(
          [`<span style="white-space: pre-wrap">${escapeHtml(text)}</span>`],
          { type }));
    }
    waiting.done.catch(fall);
  }

  function offer(prompt, button) {
    button.disabled = true;
    setTimeout(() => { button.disabled = false; }, ARM_DELAY);
    prompt.hidden = false;
  }

  function makePrompt(label, action) {
    const prompt = document.createElement('div');
    prompt.className = 'prompt';
    prompt.setAttribute('role', 'dialog');
    prompt.setAttribute('aria-label', label);
    prompt.hidden = true;
    const go = document.createElement('button');
    go.type = 'button';
    go.textContent = action;
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    prompt.append(go, cancel);
    prompts.append(prompt);
    return [prompt, go, cancel];
  }

  const [$copier, $copy, $copyCancel] =
      makePrompt('The page copied something', 'Copy to clipboard');
  $copyCancel.onclick = () => {
    $copier.hidden = true;
    focusPage();
  };

  // A page asking to read the clipboard (navigator.clipboard.read). This page's
  // own permission would cover every site, so the user is asked each time.
  const [$paster, $allow, $deny] = makePrompt(
      'The page asks to read your clipboard', 'Let this page paste');
  const asking = [];
  const showAsk = () => {
    if (asking.length) offer($paster, $allow);
    else $paster.hidden = true;
  };
  $allow.onclick = async () => {
    const id = asking.shift();
    showAsk();
    focusPage();
    let data = null;
    try {
      data = await readSystem();
    } catch (error) {
      console.warn(`The clipboard was not read: ${error.message}`);
    }
    send({ type: 'clipboardAnswer', id, data }, buffersOf(data));
  };
  $deny.onclick = () => {
    send({ type: 'clipboardAnswer', id: asking.shift(), data: null });
    showAsk();
    focusPage();
  };

  // Pasting.
  let pending = null;  // The keys of a paste shortcut, awaiting its event.

  function finishPaste(data) {
    const { messages } = pending;
    pending = null;
    release({ type: 'paste', data, keys: messages }, buffersOf(data));
  }

  // The paste events of the shortcut and of this browser's own edit menu and
  // gestures. Neither needs a permission.
  keys.addEventListener('paste', (e) => {
    e.preventDefault();  // Or it would be typed as well.
    if (!e.clipboardData) return;
    const taken = takePasted(e.clipboardData);
    const shortcut = pending;
    if (shortcut) clearTimeout(shortcut.timer);
    else held ??= [];
    pending = null;
    taken.then((data) => release(
        { type: 'paste', data, keys: shortcut?.messages, command: 'Paste' },
        buffersOf(data)));
  });

  for (const [type, command] of [['copy', 'Copy'], ['cut', 'Cut']]) {
    keys.addEventListener(type, (e) => {
      e.preventDefault();
      expectWrite(['text/plain', 'text/html']);
      send({ type: 'edit', command });
    });
  }
  // This browser's own undo, as the three-finger swipe on an iPad.
  keys.addEventListener('beforeinput', (e) => {
    const command = { historyUndo: 'Undo', historyRedo: 'Redo' }[e.inputType];
    if (!command) return;
    e.preventDefault();
    send({ type: 'edit', command });
  });

  // The editing shortcuts of this computer, handed to the page as those of the
  // system it believes it is on, which is Linux. Returns whether `e` was one.
  function keydown(e, modifiers) {
    const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase()
        : /^Key[A-Z]$/.test(e.code) ? e.code[3].toLowerCase() : '';
    const command = (appleHost ? e.metaKey : e.ctrlKey) && !e.altKey;
    let action = '';
    if (command) {
      action = letter === 'v' ? 'paste'
          : letter === 'z' ? 'edit'
          : e.shiftKey ? ''
          : letter === 'c' ? 'copy'
          : letter === 'x' ? 'copy'
          : letter === 'a' ? 'edit' : '';
    }
    if (!appleHost && e.key === 'Insert') {
      action = e.ctrlKey ? 'copy' : e.shiftKey ? 'paste' : '';
    }
    if (!appleHost && e.key === 'Delete' && e.shiftKey && !e.ctrlKey) {
      action = 'copy';  // Cut.
    }
    // Elsewhere undo and select all reach the page as any key does.
    if (!action || (action === 'edit' && !appleHost)) return false;

    const ctrl = appleHost ? (modifiers & ~8) | 2 : modifiers;
    const message = { type: 'key', kind: 0, key: e.key, code: e.code,
                      keyCode: e.keyCode, modifiers: ctrl, text: '' };
    // A Mac reports no keyup for a key released while Command is held.
    const messages = appleHost ? [message, { ...message, kind: 2 }] : [message];
    if (action === 'paste') {
      if (pending) {  // Still without its event.
        clearTimeout(pending.timer);
        pending = null;
      }
      held ??= [];
      // The browser's paste event follows. Should none come, the clipboard is
      // read instead; with nothing read there is no paste, since an empty one
      // would delete the selection.
      const wait = appleHost && e.shiftKey ? 150 : 1000;
      pending = { messages, timer: setTimeout(async () => {
        const shortcut = pending;
        let data = null;
        try {
          data = await readSystem();
        } catch (error) {
          console.warn(`The clipboard was not read: ${error.message}`);
        }
        if (pending !== shortcut) return;  // The event came after all.
        if (data && (data.text || data.html || data.png)) {
          finishPaste(data);
        } else {
          pending = null;
          release();
        }
      }, wait) };
      return true;
    }
    e.preventDefault();
    if (action === 'copy') expectWrite(['text/plain', 'text/html']);
    for (const one of messages) send(one);
    return true;
  }

  return {
    keydown,
    send,
    write,
    ask({ id }) {
      asking.push(id);
      if (asking.length === 1) showAsk();
    },
    // A new page: nothing asked for by the last one still stands.
    reset() {
      for (const id of asking.splice(0)) {
        send({ type: 'clipboardAnswer', id, data: null });
      }
      $paster.hidden = true;
      $copier.hidden = true;
    },
    // A click or key that a page may answer by copying. Only WebKit needs the
    // write begun now; others allow it for a while after.
    activated() {
      if (webKit) expectWrite(['text/plain']);
    },
    // For the menu, which calls these during the user's choice.
    expectWrite,
    writeText(text) {
      abandon();
      write({ text });
    },
    async paste(command) {
      let data;
      try {
        data = await readSystem();
      } catch (error) {
        console.warn(`The clipboard was not read: ${error.message}`);
        return false;
      }
      send({ type: 'paste', data, command }, buffersOf(data));
      return true;
    },
  };
}
