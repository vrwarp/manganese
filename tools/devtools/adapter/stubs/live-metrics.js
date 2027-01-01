// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Stand-in for models/live-metrics, which serves the omitted Performance panel.
export class LiveMetrics extends EventTarget {
  static instance() {
    return new LiveMetrics();
  }
  addEventListener() {}
  removeEventListener() {}
  async enable() {}
  async disable() {}
}
