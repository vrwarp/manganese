// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Plays what the engine's Web Audio renders, which arrives on a port straight
// from its Worker: blocks of samples, one channel after another.

const MOST = 0.4 * sampleRate;  // Frames to hold before dropping the oldest.

registerProcessor('manganese-output', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.blocks = [];  // {samples, channels, frames}
    this.at = 0;       // Into the first of them.
    this.held = 0;
    this.closed = false;
    this.port.onmessage = ({ data }) => {
      data.port.onmessage = ({ data: block }) => {
        if (block === 'close') {
          this.closed = true;
          return;
        }
        this.blocks.push(block);
        this.held += block.frames;
        while (this.held > MOST) {
          this.held -= this.blocks.shift().frames - this.at;
          this.at = 0;
        }
      };
    };
  }

  process(inputs, [output]) {
    let done = 0;
    while (done < output[0].length && this.blocks.length) {
      const { samples, channels, frames } = this.blocks[0];
      const count = Math.min(output[0].length - done, frames - this.at);
      for (let c = 0; c < output.length; ++c) {
        const from = (c % channels) * frames + this.at;
        output[c].set(samples.subarray(from, from + count), done);
      }
      done += count;
      this.at += count;
      this.held -= count;
      if (this.at === frames) {
        this.blocks.shift();
        this.at = 0;
      }
    }
    return !this.closed;
  }
});
