// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// An element of the site's page went fullscreen: its view takes the whole
// window, and the screen too where the browser allows. Escape, the browser's
// own way out of fullscreen, or the button here leaves it.

export function createFullscreen({ view, send, site }) {
  const root = document.documentElement;
  let on = false;
  let real = false;  // This browser is fullscreen for it.
  // What is behind the clock on an iPad follows this.
  const theme = document.querySelector('meta[name=theme-color]');
  const themeColor = theme.content;
  const button = document.createElement('button');
  button.id = 'leave-fullscreen';
  button.type = 'button';
  button.textContent = '✕';
  button.setAttribute('aria-label', 'Leave full screen');
  button.hidden = true;
  view.append(button);
  // Says whose picture this is, as the toolbar that did is gone.
  const notice = document.createElement('p');
  notice.id = 'fullscreen-notice';
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  view.append(notice);
  const browserElement = () =>
      document.fullscreenElement ?? document.webkitFullscreenElement;

  // They fade, from now on.
  function restart(...elements) {
    for (const element of elements) {
      element.style.animation = 'none';
      void element.offsetWidth;
      element.style.animation = '';
    }
  }

  function set(value) {
    if (value === on) return;
    on = value;
    document.body.classList.toggle('fullscreen', on);
    theme.content = on ? '#000000' : themeColor;
    button.hidden = !on;
    notice.hidden = !on;
    if (on) {
      notice.textContent = `${site()} is full screen`;
      restart(button, notice);
      // Needs a gesture recent enough; without one the view still fills the
      // window.
      (root.requestFullscreen ?? root.webkitRequestFullscreen)?.call(root)
          ?.catch?.(() => {});
    } else if (browserElement()) {
      real = false;
      (document.exitFullscreen ?? document.webkitExitFullscreen)
          .call(document)?.catch?.(() => {});
    }
  }

  function leave() {
    if (!on) return;
    set(false);
    send('exitFullscreen');
  }

  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(type, () => {
      if (browserElement()) {
        real = true;
        if (!on) (document.exitFullscreen ?? document.webkitExitFullscreen)
            .call(document);
      } else if (real) {
        real = false;
        leave();
      }
    });
  }
  // Escape leaves fullscreen and is not the page's, as in a browser.
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !on) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    leave();
  }, { capture: true });
  button.addEventListener('click', leave);
  // As video controls do, the button comes back with each touch or move of the
  // mouse. Not for each event, as they come in numbers.
  let shownAt = 0;
  for (const type of ['pointermove', 'pointerdown']) {
    addEventListener(type, () => {
      if (!on || performance.now() - shownAt < 500) return;
      shownAt = performance.now();
      restart(button);
    }, { capture: true, passive: true });
  }
  return { set, leave };
}
