// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The host's side of the engine's thread for the compositor, within that thread's
// Worker. It has the canvases, or the page's GPU by way of gpu-remote.js, and a
// port to the page, so that it goes on while the engine's own Worker is busy.
// See compositor_thread.h in the engine, whose threads.js imports this.

import { gpuMemory, openDevice } from './gpu-device.js';
import { receive, remoteDevice } from './gpu-remote.js';
import { createPace } from './pace.js';
import { createSwipes } from './swipes.js';

// `exports` returns the engine's functions, which are there once it runs.
export async function serve({ port, canvases, gpu }, Module, exports) {
  const post = (...message) => port.postMessage(...message);
  const report = (text) => post({ type: 'console', level: 3, text });
  const popups = new Set();  // The tabs that are.
  const contexts = [];
  let shown = 0;  // The tab whose frame comes next.
  let popupDrawn = false;
  let inFlight = 0;  // Frames that the GPU has not finished.
  let waiting = false;  // The engine, for it to do so.
  let gpuTime = null;
  let pace = null, swipes = null;  // While the timing report is recorded.
  let began = 0;
  let frame;  // A video's, which is being copied.
  let remote, device;
  const inputs = [];  // That the engine has yet to answer, in order.

  if (gpu) {
    device = remote = remoteDevice(gpu, post);
  } else {
    device = await openDevice(report, (text) => post({ type: 'crash', text }))
        .catch(({ message }) => void report(`WebGPU: ${message}`));
    if (!device) {
      postMessage({ compositorReady: false, canvases }, canvases);
      return;
    }
    for (const canvas of canvases) {
      const context = canvas.getContext('webgpu');
      context.configure({
        device,
        format: navigator.gpu.getPreferredCanvasFormat(),
        usage: GPUTextureUsage.RENDER_ATTACHMENT |
               GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC |
               GPUTextureUsage.COPY_DST,
        alphaMode: 'opaque',
      });
      contexts.push(context);
    }
  }
  const { queue } = device;

  Module.preinitializedWebGPUDevice = device;
  Module.host = {
    tabShown(tab) { shown = tab; },
    canvasTexture(width, height) {
      began = performance.now();
      const number = popups.has(shown) ? 1 : 0;
      popupDrawn ||= !!number;
      if (remote) return remote.canvasTexture(width, height, number);
      const { canvas } = contexts[number];
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      return contexts[number].getCurrentTexture();
    },
    frameDrawn() {
      ++inFlight;
      const submitted = performance.now();
      const done = queue.onSubmittedWorkDone().finally(() => {
        gpuTime = performance.now() - submitted;
        pace?.add('gpu', gpuTime);
      });
      const shown = remote?.shown();
      if (pace) {
        pace.frame(began, submitted);
        swipes.frame(submitted);
        shown?.then(() => pace?.add('shown', performance.now() - submitted));
      }
      Promise.allSettled([done, shown]).then(() => {
        --inFlight;
        swipes?.gpuReady(performance.now());
        if (!waiting) return;
        waiting = false;
        exports().ready();
      });
      post({ type: 'frame', time: submitted - began, gpu: gpuTime, popupDrawn });
      popupDrawn = false;
    },
    inputDone(flags) {
      postMessage({ input: { ...inputs.shift(), flags } });
    },
    // Past two, drawing more would only add delay.
    gpuBehind() {
      waiting = inFlight >= 2;
      pace?.tick(performance.now(), waiting);
      if (waiting) swipes?.gpuBehind(performance.now());
      return waiting;
    },
    sentUpload(texture) {
      const failed = ({ message }) => {
        console.warn(`A video frame was not drawn: ${message}`);
        post({ type: 'media', op: 'bitmaps' });
      };
      try {
        queue.copyExternalImageToTexture(
            { source: frame }, { texture },
            [texture.width, texture.height])?.catch(failed);
        return true;
      } catch (error) {
        failed(error);
        return false;
      }
    },
  };

  // Touches and the wheel, before the engine's main thread has them: see
  // compositor_input.h.
  function input(data) {
    swipes?.input(performance.now(), data);
    const { scale } = data;
    const values = data.type === 'touch' ? data.samples.flat()
        : [data.x / scale, data.y / scale, data.dx / scale, data.dy / scale,
           data.modifiers];
    const engine = exports();
    const pointer = engine.malloc(values.length * 8);
    new Float64Array(engine.buffer, pointer >>> 0, values.length).set(values);
    inputs.push(data);
    engine.input(data.type === 'touch' ? data.kind : 5, pointer, values.length,
                 scale);
    engine.free(pointer);
  }
  // This thread's part of the timing report.
  function timing(on) {
    const json = exports().timing(on ? 1 : 0);
    const frames = pace?.report();
    const swiped = swipes?.report();
    pace = on ? createPace() : null;
    swipes = on ? createSwipes(() => exports().times(),
                                 () => exports().scrolled(),
                                 () => exports().touches()) : null;
    if (!on) post({ type: 'threadTiming', json, frames, swiped });
  }
  port.onmessage = ({ data }) => {
    if (data.type === 'gpu') receive(data);
    else if (data.type === 'timing') timing(data.on);
    else if (data.type === 'gpuMemory') {
      post({ type: 'gpuMemory', held: gpuMemory(device) });
    }
    else input(data);
  };
  addEventListener('message', ({ data }) => {
    if (data.videoFrame) {
      frame = data.videoFrame;
      exports().frame(data.video, data.width, data.height);
      // Once it is sent, if the page copies it: see flush() in gpu-remote.js.
      const copied = frame;
      queueMicrotask(() => copied.close());
      frame = null;
    } else if (data.popupTab) {
      if (data.popup) popups.add(data.popupTab);
      else popups.delete(data.popupTab);
    }
  });
  postMessage({ compositorReady: true });
}
