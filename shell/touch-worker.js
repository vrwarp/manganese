// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The Worker's side of touch (touch.js) and of drags within a page
// (page-drag.js).

import { after } from './calls.js';

export const touchCommands = {
  // Before the engine starts: what the host's pointers and screen are.
  configure(engine, screen) {
    if (!screen) return;
    return engine._manganese_touch_configure(screen.points, screen.primaryCoarse,
                                      screen.anyCoarse, screen.anyFine,
                                      screen.hover);
  },
  // `samples` are arrays of touch_input.cc's fields. Returns whether a tap
  // came of them.
  touch(engine, { kind, samples, scale, flags = 0 }) {
    const values = samples.flat();
    const pointer = engine._malloc(values.length * 8);
    new Float64Array(engine.HEAPU8.buffer, pointer >>> 0, values.length)
        .set(values);
    return after(engine._manganese_touch(kind, pointer, samples.length, scale,
                                         flags),
                 () => engine._free(pointer));
  },
};

export const dragHost = () => ({
  dragStarted(pixels, width, height, x, y) {
    postMessage({ type: 'pageDragStarted', pixels: pixels.buffer, width,
                  height, x, y }, [pixels.buffer]);
  },
  pageDragEffect(effect) { postMessage({ type: 'pageDragEffect', effect }); },
});
