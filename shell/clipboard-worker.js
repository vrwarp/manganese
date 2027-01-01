// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The Worker's side of the clipboard and of the context menu: what the engine
// asks of the page, and what the page tells the engine.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function clipboardWorker({ engine, withString, withBytes, withFile }) {
  const set = (type, bytes) => withString(type, (t) => withBytes(bytes, (p) =>
      engine()._manganese_clipboard_set(t, p, bytes.length)));

  // Fills the engine's store, which empties again when `use` is done.
  function deliver(data, use) {
    engine()._manganese_clipboard_begin();
    if (data) {
      const { text, html, png, files } = data;
      if (text != null) set('text/plain', encoder.encode(text));
      if (html != null) set('text/html', encoder.encode(html));
      if (png) set('image/png', new Uint8Array(png));
      for (const { name, type, lastModified, bytes } of files ?? []) {
        withFile(name, type, bytes, (n, t, pointer, length) =>
            engine()._manganese_clipboard_file(n, t, lastModified, pointer,
                                               length));
      }
    }
    use();
    engine()._manganese_clipboard_end();
  }

  const edit = (command) => withString(command, (c) =>
      engine()._manganese_edit(c));

  const host = {
    clipboardWrite(text, html, png) {
      const message = { type: 'clipboardWrite',
                        text: text && decoder.decode(text),
                        html: html && decoder.decode(html),
                        png: png?.buffer };
      postMessage(message, png ? [png.buffer] : []);
    },
    clipboardAsk(id) { postMessage({ type: 'clipboardAsk', id }); },
    contextMenu(json) {
      postMessage({ type: 'contextMenu', menu: JSON.parse(json) });
    },
  };

  const commands = {
    // A paste: the keys that ask for it, or else the command to run.
    paste({ data, keys, command }) {
      deliver(data, () => {
        if (keys) for (const key of keys) this.key(key);
        else edit(command);
      });
    },
    edit({ command }) { edit(command); },
    clipboardAnswer({ id, data }) {
      if (data) deliver(data, () => engine()._manganese_clipboard_answer(id, 1));
      else engine()._manganese_clipboard_answer(id, 0);
    },
    longPress({ x, y, down }) { engine()._manganese_long_press(x, y, down); },
    menu({ id, action }) {
      withString(action, (a) => engine()._manganese_menu(id, a));
    },
  };

  return { host, commands };
}
