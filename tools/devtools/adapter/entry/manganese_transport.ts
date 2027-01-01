// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// postMessage transport, enabled by the "?manganese=1" URL parameter.
//
//   frontend -> host: {devtools: 'ready'}
//                     {devtools: 'send', message: '<CDP JSON>'}
//                     {devtools: 'close'}
//   host -> frontend: {devtools: 'message', message: '<CDP JSON>'}
//                     {devtools: 'close'}
//
// Only window.parent (iframe) or window.opener (second window) is accepted, and
// only when it has this document's origin.

import * as Host from '../../core/host/host.js';
import * as ProtocolClient from '../../core/protocol_client/protocol_client.js';

type Transport = ProtocolClient.ConnectionTransport.ConnectionTransport;

export function installManganeseHost(): void {
  if (!new URLSearchParams(location.search).has('manganese')) {
    return;
  }
  const peer: Window|null = window.parent !== window ? window.parent : window.opener;
  const origin = location.origin;
  if (!peer || origin === 'null') {
    console.error('manganese: no parent or opener window to talk to');
  }

  const post = (data: {devtools: string, message?: string}): void => {
    if (peer && origin !== 'null') {
      peer.postMessage(data, origin);
    }
  };

  let onMessage: ((message: string) => void)|null = null;
  let onDisconnect: ((reason: string) => void)|null = null;
  let closed = false;
  let announced = false;

  window.addEventListener('message', event => {
    if (!peer || event.source !== peer || event.origin !== origin) {
      return;
    }
    const data = event.data;
    if (data?.devtools === 'message' && typeof data.message === 'string') {
      onMessage?.(data.message);
    } else if (data?.devtools === 'close' && !closed) {
      closed = true;
      // Shows DevTools' own "disconnected" dialog.
      onMessage?.(JSON.stringify({method: 'Inspector.detached', params: {reason: 'target_closed'}}));
      onDisconnect?.('target closed');
    }
  });

  const createTransport = (): Transport => ({
    onMessage: null,
    setOnMessage(callback: (message: Object|string) => void): void {
      onMessage = callback;
      if (!announced) {
        announced = true;
        post({devtools: 'ready'});
      }
    },
    setOnDisconnect(callback: (reason: string) => void): void {
      onDisconnect = callback;
    },
    sendRawMessage(message: string): void {
      if (!closed) {
        post({devtools: 'send', message});
      }
    },
    async disconnect(): Promise<void> {
      onMessage = null;
      onDisconnect = null;
    },
  } as Transport);

  // core/sdk registers its own factory (WebSocket or stub) during startup; ours
  // is registered first and later registrations are ignored.
  const {ConnectionTransport} = ProtocolClient.ConnectionTransport;
  const setFactory = ConnectionTransport.setFactory.bind(ConnectionTransport);
  ConnectionTransport.setFactory = (): void => {};
  setFactory(() => createTransport());

  const host = Host.InspectorFrontendHost.InspectorFrontendHostInstance;
  // No telemetry, no AI features.
  host.getHostConfig = callback => callback({devToolsFlexibleLayout: {verticalDrawerEnabled: true}});
  // Never fetch anything from the network on the inspected page's behalf.
  const loadNetworkResource = host.loadNetworkResource.bind(host);
  host.loadNetworkResource = (url, headers, streamId, callback) => {
    if (url.startsWith('data:') || url.startsWith('blob:')) {
      loadNetworkResource(url, headers, streamId, callback);
    } else {
      callback({statusCode: 404});
    }
  };
  host.openInNewTab = () => {};
  host.closeWindow = () => post({devtools: 'close'});
  window.addEventListener('pagehide', () => post({devtools: 'close'}));
}

// iOS Safari does not fire "contextmenu" on long press, and DevTools keeps many
// actions (copy, edit as HTML, delete node, ...) in context menus.
export function installLongPress(): void {
  if (!/iP(ad|hone|od)/.test(navigator.userAgent) &&
      !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) &&
      !new URLSearchParams(location.search).has('longpress')) {
    return;
  }
  let timer = 0;
  let startX = 0;
  let startY = 0;
  let opened = false;
  const cancel = (): void => window.clearTimeout(timer);
  window.addEventListener('pointerdown', event => {
    cancel();
    opened = false;
    if (event.pointerType !== 'touch' || !event.isPrimary) {
      return;
    }
    const target = event.composedPath()[0];
    const {clientX, clientY, screenX, screenY} = event;
    startX = clientX;
    startY = clientY;
    timer = window.setTimeout(() => {
      opened = true;
      target?.dispatchEvent(new MouseEvent(
          'contextmenu',
          {bubbles: true, cancelable: true, composed: true, button: 2, clientX, clientY, screenX, screenY}));
    }, 550);
  }, true);
  window.addEventListener('pointermove', event => {
    if (Math.hypot(event.clientX - startX, event.clientY - startY) > 10) {
      cancel();
    }
  }, true);
  window.addEventListener('pointerup', cancel, true);
  window.addEventListener('pointercancel', cancel, true);
  // Lifting the finger must not produce the emulated mouse events, which would
  // close the menu again.
  window.addEventListener('touchend', event => {
    if (opened) {
      opened = false;
      event.preventDefault();
    }
  }, {capture: true, passive: false});
}
