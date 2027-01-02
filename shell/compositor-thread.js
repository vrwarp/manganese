// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The host's side of the engine's thread for the compositor, within that thread's
// Worker. It has the canvases, or the page's GPU by way of gpu-remote.js, and a
// port to the page, so that it goes on while the engine's own Worker is busy.
// See compositor_thread.h in the engine, whose threads.js imports this.

import { openDevice } from './gpu-device.js';
import { receive, remoteDevice } from './gpu-remote.js';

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
  let began = 0;
  let frame;  // A video's, which is being copied.
  let remote, device;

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
      });
      Promise.allSettled([done, remote?.shown()]).then(() => {
        --inFlight;
        if (!waiting) return;
        waiting = false;
        exports().ready();
      });
      post({ type: 'frame', time: submitted - began, gpu: gpuTime, popupDrawn });
      popupDrawn = false;
    },
    // Past two, drawing more would only add delay.
    gpuBehind() { return waiting = inFlight >= 2; },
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

  port.onmessage = ({ data }) => receive(data);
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
