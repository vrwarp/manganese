// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What a drag within the site's page looks like: its image under the pointer,
// and the cursor of what a drop would do. The engine runs the drag itself
// (page_drag.cc) from the input it is sent anyway.

// Of a DragOperation.
const CURSORS = { 0: 'no-drop', 1: 'copy', 2: 'alias', 16: 'grabbing' };

export function createPageDrag({ canvas, view, getScale, send }) {
  let active = false;
  let image = null;
  let grip = { x: 0, y: 0 };  // Of the pointer in the image, in CSS pixels.
  let pointer = { x: 0, y: 0 };  // In the client.

  function place() {
    if (!image) return;
    const box = view.getBoundingClientRect();
    image.style.transform = `translate(${pointer.x - box.left - grip.x}px,` +
        `${pointer.y - box.top - grip.y}px)`;
  }
  function moved(e) {
    if (!e.isPrimary) return;
    pointer = { x: e.clientX, y: e.clientY };
    if (active) place();
  }
  for (const type of ['pointerdown', 'pointermove']) {
    canvas.addEventListener(type, moved, true);
  }
  // The pointer is gone without having been released.
  canvas.addEventListener('pointercancel', (e) => {
    if (active && e.pointerType === 'mouse') send('dragCancel');
  });

  function end() {
    active = false;
    image?.remove();
    image = null;
    canvas.style.cursor = '';
  }

  return {
    get active() { return active; },
    started({ pixels, width, height, x, y }) {
      end();
      active = true;
      if (!width) return;
      const scale = getScale();
      image = document.createElement('canvas');
      image.className = 'drag-image';
      image.width = width;
      image.height = height;
      image.getContext('2d').putImageData(
          new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
      image.style.cssText = 'position:absolute;left:0;top:0;z-index:5;' +
          `pointer-events:none;width:${width / scale}px;` +
          `height:${height / scale}px`;
      grip = { x: x / scale, y: y / scale };
      view.append(image);
      place();
    },
    effect({ effect }) {
      if (effect < 0) end();
      else if (active) canvas.style.cursor = CURSORS[effect] ?? 'grabbing';
    },
  };
}
