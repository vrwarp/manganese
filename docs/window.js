// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A Home Screen app on iPadOS 26 and later can be in a window, whose close,
// minimize and zoom buttons lie over the page's top left corner, under a blur
// along its top edge. Safari tells pages about neither (safe-area-inset-top is
// 0 and there is no titlebar-area-*), so this notices the window by its size,
// and shell.css has measured margins for it.
const iPad = /iPad/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function update() {
  const { clientWidth: width, clientHeight: height } = document.documentElement;
  // `screen` does not turn with the device. A full screen app may be shorter
  // than it by the status bar.
  const [short, long] = [screen.width, screen.height].sort((a, b) => a - b);
  const [across, down] = width > height ? [long, short] : [short, long];
  document.documentElement.toggleAttribute(
      'data-windowed', width < across - 1 || height < down - 50);
}

if (iPad && navigator.standalone) {
  addEventListener('resize', update);
  update();
}
