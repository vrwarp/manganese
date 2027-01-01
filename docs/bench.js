// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Measures what it costs to get nearly empty frames to the screen in each way
// that the engine could, to tell the browser's share of a slow frame from the
// engine's. Runs in a page, and as the Worker of that page.

const LENGTH = 2000;
const inWorker = typeof document === 'undefined';

// [what, where, how, scale]. `scale` is relative to the display's.
const TESTS = [
  ['2D canvas, Worker', 'worker', '2d', 1],
  ['WebGL canvas, Worker', 'worker', 'webgl', 1],
  ['WebGPU canvas, Worker (as now)', 'worker', 'gpu', 1],
  ['  the same at half the scale', 'worker', 'gpu', .5],
  ['WebGPU canvas, page', 'page', 'gpu', 1],
  ['WebGPU, not shown', 'worker', 'hidden', 1],
  ['WebGPU with 4x MSAA, not shown', 'worker', 'msaa', 1],
  ['WebGPU drawn into 2D, Worker', 'worker', 'gpu2d', 1],
];

async function prepare(canvas, how) {
  const { width, height } = canvas;
  if (how === '2d') {
    const context = canvas.getContext('2d', { alpha: false });
    return (shade) => {
      context.fillStyle = `rgb(${shade} ${shade} ${shade})`;
      context.fillRect(0, 0, width, height);
    };
  }
  if (how === 'webgl') {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
    return (shade) => {
      gl.clearColor(shade / 255, shade / 255, shade / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    };
  }
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();
  const format = navigator.gpu.getPreferredCanvasFormat();
  const usage = GPUTextureUsage.RENDER_ATTACHMENT |
      GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC |
      GPUTextureUsage.COPY_DST;
  const size = [width, height];
  const shown = how === 'gpu' || how === 'gpu2d';
  const source = how === 'gpu2d' ? new OffscreenCanvas(width, height) : canvas;
  const context = shown && source.getContext('webgpu');
  if (context) context.configure({ device, format, usage, alphaMode: 'opaque' });
  const flat = how === 'gpu2d' && canvas.getContext('2d', { alpha: false });
  const target = !shown && device.createTexture({ size, format, usage });
  const samples = how === 'msaa' && device.createTexture(
      { size, format, sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const depth = how === 'msaa' && device.createTexture({
    size, format: 'depth24plus-stencil8', sampleCount: 4,
    usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const draw = (shade) => {
    const view = (target || context.getCurrentTexture()).createView();
    const encoder = device.createCommandEncoder();
    const color = { loadOp: 'clear', storeOp: 'store',
                    clearValue: [shade / 255, shade / 255, shade / 255, 1] };
    encoder.beginRenderPass(samples ? {
      colorAttachments: [{ ...color, view: samples.createView(),
                           resolveTarget: view }],
      depthStencilAttachment: {
        view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear',
        depthStoreOp: 'store', stencilLoadOp: 'clear', stencilStoreOp: 'store' },
    } : { colorAttachments: [{ ...color, view }] }).end();
    device.queue.submit([encoder.finish()]);
    if (flat) flat.drawImage(source, 0, 0);
    return device.queue.onSubmittedWorkDone();
  };
  draw.end = () => device.destroy();
  return draw;
}

// Draws at up to 120 frames a second, with two of them under way at most, as
// the engine does.
async function run(canvas, how) {
  const draw = await prepare(canvas, how);
  let frames = 0;
  let inFlight = 0;
  let blocked = 0;  // The longest this thread was kept from its next task...
  const waits = [];  // ...for each frame.
  const channel = new MessageChannel();
  const start = performance.now();
  let last = 0;
  let previous = start;
  await new Promise((resolve) => {
    channel.port1.onmessage = () => {
      const now = performance.now();
      blocked = Math.max(blocked, now - previous);
      if (now - start > LENGTH) return resolve();
      if (now - last >= 7.5 && inFlight < 2) {
        last = now;
        if (frames) waits.push(blocked);
        blocked = 0;
        // Shades too close to each other to flicker.
        const done = draw(120 + frames++ % 16);
        if (done) {
          ++inFlight;
          done.finally(() => { --inFlight; });
        }
      }
      previous = now;
      channel.port2.postMessage(0);
    };
    channel.port2.postMessage(0);
  });
  const seconds = (performance.now() - start) / 1000;
  draw.end?.();
  waits.sort((a, b) => a - b);
  return { fps: frames / seconds, blocked: waits[waits.length >> 1] ?? 0 };
}

if (inWorker) {
  self.onmessage = async ({ data: { canvas, how } }) => {
    try {
      postMessage(await run(canvas, how));
    } catch (error) {
      postMessage({ error: error.message });
    }
  };
} else {
  const results = document.getElementById('results');
  const width = Math.round(innerWidth * devicePixelRatio);
  const height = Math.round(innerHeight * devicePixelRatio);
  results.textContent = `${width}x${height} at ${devicePixelRatio}x\n` +
      `${navigator.userAgent}\n\n`;
  for (const [what, where, how, scale] of TESTS) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    document.getElementById('stage').replaceChildren(canvas);
    let result;
    if (where === 'page') {
      result = await run(canvas, how).catch((error) => ({ error: error.message }));
    } else {
      const worker = new Worker('bench.js', { type: 'module' });
      const offscreen = canvas.transferControlToOffscreen();
      result = await new Promise((resolve) => {
        worker.onmessage = ({ data }) => resolve(data);
        worker.onerror = (event) => resolve({ error: event.message });
        setTimeout(resolve, 10000, { error: 'no answer' });
        worker.postMessage({ canvas: offscreen, how }, [offscreen]);
      });
      worker.terminate();
    }
    results.textContent += what.padEnd(33) + (result.error ??
        `${result.fps.toFixed(0).padStart(4)} fps, blocked ` +
        `${result.blocked.toFixed(1)} ms`) + '\n';
  }
  document.getElementById('status').textContent =
      'Done. Take a screenshot of this.';
}
