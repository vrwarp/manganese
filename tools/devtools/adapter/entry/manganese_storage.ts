// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The frontend is served from the same origin as the app that embeds it, and
// the hosted-mode stubs treat all of localStorage as their own (including
// clear()). Give DevTools a prefixed view of it instead.
// This module must stay free of imports so that it is evaluated first.

const PREFIX = 'manganese-devtools:';

function install(): void {
  if (!new URLSearchParams(location.search).has('manganese')) {
    return;
  }
  let real: Storage|null = null;
  try {
    real = window.localStorage;
  } catch {
    // Storage may be blocked in a third-party or private context.
  }
  const memory = new Map<string, string>();
  const keys = (): string[] => real ?
      Object.keys(real).filter(k => k.startsWith(PREFIX)).map(k => k.slice(PREFIX.length)) :
      [...memory.keys()];
  const getItem = (k: string): string|null => real ? real.getItem(PREFIX + k) : memory.get(k) ?? null;
  const setItem = (k: string, v: string): void => {
    if (!real) {
      memory.set(k, String(v));
      return;
    }
    try {
      real.setItem(PREFIX + k, v);
    } catch {
      // Quota exceeded: losing a preference is harmless.
    }
  };
  const removeItem = (k: string): void => {
    if (real) {
      real.removeItem(PREFIX + k);
    } else {
      memory.delete(k);
    }
  };
  const api: Record<string, unknown> = {
    getItem,
    setItem,
    removeItem,
    clear: () => keys().forEach(removeItem),
    key: (i: number) => keys()[i] ?? null,
  };
  const proxy = new Proxy({}, {
    get: (_t, p) => {
      if (p === 'length') {
        return keys().length;
      }
      if (typeof p !== 'string') {
        return undefined;
      }
      return Object.hasOwn(api, p) ? api[p] : getItem(p) ?? undefined;
    },
    set: (_t, p, v) => {
      setItem(String(p), v);
      return true;
    },
    deleteProperty: (_t, p) => {
      removeItem(String(p));
      return true;
    },
    has: (_t, p) => typeof p === 'string' && getItem(p) !== null,
    ownKeys: () => keys(),
    getOwnPropertyDescriptor: (_t, p) => {
      const value = typeof p === 'string' ? getItem(p) : null;
      return value === null ? undefined : {value, writable: true, enumerable: true, configurable: true};
    },
  });
  Object.defineProperty(window, 'localStorage', {value: proxy, configurable: true});
}

install();
