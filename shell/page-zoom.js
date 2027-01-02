// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Keeps a pinch from zooming the app itself, toolbar and all. Over a site's page
// a pinch zooms that page, which shell.js sees to.
//
// WebKit has events for fingers that pinch on a touch screen, and on a Mac's
// trackpad. For a trackpad's pinch on an iPad it has none: that goes straight to
// its scroll view, which only the viewport's limits hold back. It ignores those
// in Safari's tabs.

const apple = /^(Mac|iPhone|iPad|iPod)/.test(navigator.platform);

for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  addEventListener(type, (e) => e.preventDefault(),
                   { capture: true, passive: false });
}
if (apple) {
  // With Control, which elsewhere is the user's own way to change the zoom.
  addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); },
                   { capture: true, passive: false });
}
if (apple && navigator.maxTouchPoints > 1) {
  document.querySelector('meta[name=viewport]').content +=
      ', minimum-scale=1, maximum-scale=1, user-scalable=no';
}
