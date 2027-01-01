// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A window over the page: dragged by its bar, resized at its corner, and put
// away as a bubble, which a tap opens again. `panel` stays where it is in the
// document, as a frame in it would load again if it moved.

const EDGE = 8;  // Kept clear around it.
const BUBBLE = 56;
const clamp = (value, least, most) => Math.max(least, Math.min(most, value));

// Follows a pointer from its press on `element`. `move(dx, dy)` is from there,
// and `end(moved)` whether it went anywhere.
export function dragBy(element, begin) {
  element.addEventListener('pointerdown', (down) => {
    if (down.button || down.target.closest('button, a, select') !== 
        (element.tagName === 'BUTTON' ? element : null)) return;
    const steps = begin();
    if (!steps) return;
    down.preventDefault();
    element.setPointerCapture(down.pointerId);
    let moved = false;
    const move = (e) => {
      const dx = e.clientX - down.clientX, dy = e.clientY - down.clientY;
      moved ||= Math.hypot(dx, dy) > 6;
      if (moved) steps.move(dx, dy);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('lostpointercapture', () => {
      element.removeEventListener('pointermove', move);
      steps.end?.(moved);
    }, { once: true });
  });
}

// `label()` names what is in it, and `icon` is the bubble's element. `place` is
// where it was last, from place().
export function createFloating({ panel, bar, label, icon, size, place, changed }) {
  let on = false;
  let small = false;
  const at = { x: null, y: null, width: size.width, height: size.height,
               bubbleX: null, bubbleY: null, ...place };

  const corner = document.createElement('div');
  corner.className = 'floating-corner';
  corner.hidden = true;
  panel.append(corner);
  const bubble = document.createElement('button');
  bubble.type = 'button';
  bubble.className = 'bubble';
  bubble.hidden = true;
  bubble.append(icon);
  document.body.append(bubble);

  // Within the window, whatever its size is now.
  function lay() {
    const top = document.querySelector('header').offsetHeight + EDGE;
    at.width = clamp(at.width, 240, innerWidth - 2 * EDGE);
    at.height = clamp(at.height, 160, innerHeight - top - EDGE);
    at.x = clamp(at.x ?? innerWidth - at.width - 2 * EDGE, EDGE,
                 innerWidth - at.width - EDGE);
    at.y = clamp(at.y ?? top + EDGE, top, innerHeight - at.height - EDGE);
    at.bubbleX = clamp(at.bubbleX ?? innerWidth, EDGE, innerWidth - BUBBLE - EDGE);
    at.bubbleY = clamp(at.bubbleY ?? innerHeight - 3 * BUBBLE, top,
                       innerHeight - BUBBLE - EDGE);
    if (on) {
      Object.assign(panel.style, { left: `${at.x}px`, top: `${at.y}px`,
                                   width: `${at.width}px`, height: `${at.height}px` });
    }
    Object.assign(bubble.style, { left: `${at.bubbleX}px`, top: `${at.bubbleY}px` });
  }

  function show() {
    panel.classList.toggle('floating', on);
    panel.classList.toggle('collapsed', on && small);
    corner.hidden = !on;
    bubble.hidden = !on || !small;
    bubble.setAttribute('aria-label', `Open ${label()}`);
    if (!on) {
      Object.assign(panel.style, { left: '', top: '', width: '', height: '' });
    }
    lay();
  }

  dragBy(bar, () => {
    if (!on) return null;
    const { x, y } = at;
    return { move(dx, dy) { at.x = x + dx; at.y = y + dy; lay(); },
             end: () => changed() };
  });
  dragBy(corner, () => {
    const { width, height } = at;
    return { move(dx, dy) { at.width = width + dx; at.height = height + dy; lay(); },
             end: () => changed() };
  });
  dragBy(bubble, () => {
    const { bubbleX, bubbleY } = at;
    return {
      move(dx, dy) { at.bubbleX = bubbleX + dx; at.bubbleY = bubbleY + dy; lay(); },
      end(moved) {
        if (!moved) {
          self.collapse(false);
          return;
        }
        // To the nearer side, out of the way.
        at.bubbleX = at.bubbleX + BUBBLE / 2 < innerWidth / 2 ? 0 : innerWidth;
        lay();
        changed();
      },
    };
  });
  // By keyboard, or VoiceOver.
  bubble.addEventListener('click', (e) => { if (!e.detail) self.collapse(false); });
  addEventListener('resize', lay);

  const self = {
    get collapsed() { return on && small; },
    place: () => ({ ...at }),
    set(value) {
      on = value;
      small = false;
      show();
    },
    collapse(value) {
      if (!on || small === value) return;
      small = value;
      show();
      changed();
    },
    remove() {
      removeEventListener('resize', lay);
      bubble.remove();
      corner.remove();
    },
  };
  return self;
}
