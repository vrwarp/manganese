// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Safari does not enable requestIdleCallback by default, and the frontend calls
// it unguarded. This module must stay free of imports.

if (typeof window.requestIdleCallback !== 'function') {
  window.requestIdleCallback = (callback: IdleRequestCallback): number => window.setTimeout(() => {
    const end = performance.now() + 10;
    callback({didTimeout: false, timeRemaining: () => Math.max(0, end - performance.now())});
  }, 1);
  window.cancelIdleCallback = (handle: number): void => window.clearTimeout(handle);
}
