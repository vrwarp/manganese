// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The mouse's cursor over a page, as the page wants it.

// The CSS names of ui/base/cursor/mojom/cursor_type.mojom, from its 0 on.
const NAMES = [
  'default', 'crosshair', 'pointer', 'text', 'wait', 'help', 'e-resize',
  'n-resize', 'ne-resize', 'nw-resize', 's-resize', 'se-resize', 'sw-resize',
  'w-resize', 'ns-resize', 'ew-resize', 'nesw-resize', 'nwse-resize',
  'col-resize', 'row-resize', 'all-scroll', 'e-resize', 'n-resize', 'ne-resize',
  'nw-resize', 's-resize', 'se-resize', 'sw-resize', 'w-resize', 'move',
  'vertical-text', 'cell', 'context-menu', 'alias', 'progress', 'no-drop',
  'copy', 'none', 'not-allowed', 'zoom-in', 'zoom-out', 'grab', 'grabbing',
  'all-scroll', 'all-scroll',
];

// A page's own image, as CSS. Nothing in it but its pixels came from the page.
function image({ pixels, width, height, x, y, scale }) {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  canvas.getContext('2d').putImageData(
      new ImageData(new Uint8ClampedArray(pixels.buffer), width, height), 0, 0);
  const url = `url("${canvas.toDataURL()}")`;
  const point = `${Math.round(x / scale)} ${Math.round(y / scale)}, auto`;
  return scale === 1 ? `${url} ${point}` : `image-set(${url} ${scale}x) ${point}`;
}

// `element` takes the input of the tab in front.
export function createCursor(element) {
  const wanted = new WeakMap();  // By tab.
  let front = null;
  const show = () => {
    element.style.cursor = '';  // For when the browser refuses the new one.
    element.style.cursor = wanted.get(front) ?? 'default';
  };
  return {
    set(tab, data) {
      wanted.set(tab, data.pixels ? image(data) : NAMES[data.kind] ?? 'default');
      if (tab === front) show();
    },
    switched(tab) {
      front = tab;
      show();
    },
  };
}
