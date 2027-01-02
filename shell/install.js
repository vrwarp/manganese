// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Offers to put the app on the Home Screen, where it has the whole screen.
// Chromium has a prompt for that, which it hands to the page. Safari has none,
// so there <pwa-install> (pwa-install/) shows which of its buttons to press.

const { userAgent, platform, maxTouchPoints } = navigator;
// As <pwa-install> tells them: it has nothing to show in other browsers.
const appleMobile = /Mac/.test(userAgent) && maxTouchPoints > 2;
const appleDesktop = platform === 'MacIntel' && !maxTouchPoints &&
    Number(/Version\/(\d+).*Safari/.exec(userAgent)?.[1]) >= 17;
const otherAndroid = /Android/.test(userAgent) && !('BeforeInstallPromptEvent' in window);
const hasSteps = appleMobile || appleDesktop || otherAndroid;

const installed = navigator.standalone ||
    matchMedia('(display-mode: standalone)').matches;

let steps = null;  // The element, once it can be shown.
function loadSteps() {
  steps ??= (async () => {
    await import('./pwa-install/pwa-install.bundle.js');
    const element = document.createElement('pwa-install');
    element.setAttribute('manifest-url', 'manifest.webmanifest');
    // Only when asked for, and then the steps at once.
    for (const name of ['manual-apple', 'manual-chrome', 'manual-how-to',
                        'disable-install-description']) {
      element.setAttribute(name, '');
    }
    const available = new Promise((resolve) => element.addEventListener(
        'pwa-install-available-event', resolve, { once: true }));
    document.body.append(element);
    await available;  // Before this it hides itself again.
    return element;
  })();
  // A failed download can be tried again.
  steps.catch(() => { steps = null; });
  return steps;
}

// `rows` are shown while the app can be installed, and `buttons` install it.
// `before` is called first.
export function offerInstall({ rows, buttons, before }) {
  if (installed) return;
  let prompt = null;  // Chromium's. Each works once.
  const update = () => {
    for (const row of rows) row.hidden = !prompt && !hasSteps;
  };
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    prompt = event;
    update();
  });
  addEventListener('appinstalled', () => {
    prompt = null;
    update();
  });
  const install = async () => {
    before();
    try {
      if (prompt) {
        const once = prompt;
        prompt = null;
        update();
        await once.prompt();
      } else {
        (await loadSteps()).showDialog();
      }
    } catch (error) {
      console.warn(`Not installed: ${error.message}`);
    }
  };
  for (const button of buttons) button.onclick = install;
  update();
}
