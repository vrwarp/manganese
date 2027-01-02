// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The settings' "App version", over the service worker that keeps the app
// (sw.js). Only for the static site: the relay serves files that may be edited.

const CHECK_EVERY = 60 * 60 * 1000;  // An app can stay open for days.

function ask(worker, command) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) =>
        data.error ? reject(new Error(data.error)) : resolve(data);
    worker.postMessage(command, [port2]);
  });
}

// Before this window starts again: a version that is ready is used then. Without
// it a crash would come back with a reload, where the new one has it mended.
export async function useNextVersion() {
  const worker = navigator.serviceWorker?.controller;
  if (!worker) return;
  await Promise.race([ask(worker, 'next').catch(() => {}),
                      new Promise((resolve) => setTimeout(resolve, 1500))]);
}

export async function keepUpdated({ version, button }) {
  if (!navigator.serviceWorker) {
    version.textContent = 'Not kept on this device';
    button.hidden = true;
    return;
  }
  let checked = 0;
  // Registering again only returns what there is.
  const serviceWorker = async () => {
    await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    return (await navigator.serviceWorker.ready).active;
  };
  const check = async () => {
    checked = Date.now();
    try {
      const state = await ask(await serviceWorker(), 'check');
      version.textContent = state.ready
          ? 'A new version is ready for the next launch'
          : `Up to date (${state.version}${crossOriginIsolated ? ', threads' : ''})`;
    } catch (error) {
      version.textContent = 'Could not look for updates';
      console.warn(`Updates: ${error.message}`);
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - checked > CHECK_EVERY) check();
  });
  button.onclick = async () => {
    button.disabled = true;
    version.textContent = 'Downloading the latest version…';
    try {
      await ask(await serviceWorker(), 'force');
      location.reload();
    } catch (error) {
      version.textContent = `Not updated: ${error.message}`;
      button.disabled = false;
    }
  };
  // Not in the way of the engine's own download.
  setTimeout(check, 5000);
}
