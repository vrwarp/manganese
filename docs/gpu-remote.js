// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Lets the engine, in its Worker, draw with the page's WebGPU device.
//
// Safari's releases copy each frame that a Worker draws into a WebGPU canvas,
// waiting for the GPU first: 82 ms for a full iPad screen (see bench.js). What
// the page draws into one is shown as it is. So the Worker gets a stand-in for
// a GPUDevice, which notes the calls made on it and sends them over, and the
// page makes them. WebGPU hardly ever answers a call at once, and the little
// that does is kept here. Only what Graphite uses, through Emscripten's
// bindings, is covered.

import { HardwareResolve } from './gpu-resolve.js';

// --- In the Worker ---

let send;  // Posts a message to the page.
let calls = [];  // Made but not sent: [id, method, arguments, result's id].
let transfers = [];
let lastId = 2;  // 1 is the device and 2 its queue.
let lastReply = 0;
const replies = new Map();  // What waits for the page's answer.

const call = (target, method, args = [], result = 0) => {
  // Everything that one task calls goes together, so the page makes the calls
  // in one task too: a canvas's texture does not outlive that.
  if (!calls.length) queueMicrotask(flush);
  calls.push([target.id, method, args.map(pack), result]);
};

function flush() {
  send({ type: 'gpu', calls }, transfers);
  calls = [];
  transfers = [];
}

function ask(target, method, args, result = 0) {
  call(target, method, args, result);
  const reply = ++lastReply;
  calls.at(-1).push(reply);
  return new Promise((resolve, reject) => {
    replies.set(reply, { resolve, reject });
  });
}

// A video's: sent as they are, which copies no pixels of a VideoFrame.
const isFrame = (value) =>
    (typeof VideoFrame === 'function' && value instanceof VideoFrame) ||
    value instanceof ImageBitmap;

// A copy of an argument, with the stand-ins in it named by their ids.
function pack(value) {
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Remote) return { remote: value.id };
  if (Array.isArray(value)) return value.map(pack);
  if (isFrame(value)) return value;
  if (ArrayBuffer.isView(value)) {  // Of the engine's memory.
    const copy = value.slice();
    if (copy.byteLength > 65536) transfers.push(copy.buffer);
    return copy;
  }
  const copy = {};
  for (const key in value) copy[key] = pack(value[key]);
  return copy;
}

// The page forgets an object once it is garbage here, or sooner where one is
// known to be used up. Graphite destroys what takes up much memory itself.
let garbage = [];
const registry = new FinalizationRegistry((id) => {
  if (!garbage.length) {
    setTimeout(() => {
      send({ type: 'gpu', forget: garbage });
      garbage = [];
    }, 100);
  }
  garbage.push(id);
});

class Remote {
  constructor(id) {
    this.id = id ?? ++lastId;
    if (id === undefined) registry.register(this, this.id);
  }
  set label(text) {}
}

// Adds methods that only pass the call on, returning a `Result` if given one.
function forward(type, names, Result) {
  for (const name of names) {
    type.prototype[name] = function(...args) {
      const result = Result && new Result();
      call(this, name, args, result?.id);
      return result;
    };
  }
}

class View extends Remote {}
class Texture extends Remote {
  constructor(descriptor) {
    super();
    const { size, format, usage } = descriptor;
    this.width = size.width ?? size[0];
    this.height = size.height ?? size[1] ?? 1;
    this.depthOrArrayLayers = size.depthOrArrayLayers ?? size[2] ?? 1;
    this.format = format;
    this.usage = usage;
    this.dimension = descriptor.dimension ?? '2d';
    this.mipLevelCount = descriptor.mipLevelCount ?? 1;
    this.sampleCount = descriptor.sampleCount ?? 1;
  }
}
forward(Texture, ['createView'], View);
forward(Texture, ['destroy']);

class Buffer extends Remote {
  mapState = 'unmapped';
  #mode = 0;
  #contents;  // What was read, or null when mapped to be written.
  #ranges = [];  // Handed out to be written: [offset, ArrayBuffer].

  constructor({ size, usage, mappedAtCreation }) {
    super();
    this.size = size;
    this.usage = usage;
    if (mappedAtCreation) this.mapState = 'mapped';
  }
  async mapAsync(mode, offset = 0, size = this.size - offset) {
    this.mapState = 'pending';
    this.#mode = mode;
    try {
      const contents = await ask(this, 'mapAsync', [mode, offset, size]);
      this.#contents = contents && { offset, bytes: contents };
      this.mapState = 'mapped';
    } catch (error) {
      this.mapState = 'unmapped';
      throw error;
    }
  }
  getMappedRange(offset = 0, size = this.size - offset) {
    if (this.mapState !== 'mapped') {
      throw new DOMException('The buffer is not mapped', 'OperationError');
    }
    if (this.#contents) {
      const start = offset - this.#contents.offset;
      return this.#contents.bytes.slice(start, start + size);
    }
    const range = new ArrayBuffer(size);
    this.#ranges.push([offset, range]);
    return range;
  }
  unmap() {
    const written = this.#ranges.map(
        ([offset, range]) => [offset, new Uint8Array(range)]);
    this.#end();
    call(this, 'unmap', [written]);
  }
  destroy() {
    this.#end();
    call(this, 'destroy');
  }
  #end() {
    this.mapState = 'unmapped';
    this.#contents = null;
    this.#ranges = [];
  }
}

class QuerySet extends Remote {
  constructor({ type, count }) {
    super();
    this.type = type;
    this.count = count;
  }
}
forward(QuerySet, ['destroy']);

class Pipeline extends Remote {}
class Plain extends Remote {}
forward(Pipeline, ['getBindGroupLayout'], Plain);

class ShaderModule extends Remote {
  getCompilationInfo() { return ask(this, 'getCompilationInfo', []); }
}

const DRAWING = ['setPipeline', 'setIndexBuffer', 'setVertexBuffer', 'draw',
  'drawIndexed', 'drawIndirect', 'drawIndexedIndirect', 'pushDebugGroup',
  'popDebugGroup', 'insertDebugMarker'];
class Encoder extends Remote {
  // These may pass all of the engine's memory, and say which part is meant.
  setBindGroup(index, group, offsets, start, length) {
    call(this, 'setBindGroup', offsets
        ? [index, group, offsets.subarray(start, start + length), 0, length]
        : [index, group]);
  }
  setImmediates(offset, data, start = 0, size = data.length - start) {
    call(this, 'setImmediates', [offset, data.subarray(start, start + size)]);
  }
}
class Pass extends Encoder {}
forward(Pass, [...DRAWING, 'setViewport', 'setScissorRect', 'setBlendConstant',
  'setStencilReference', 'beginOcclusionQuery', 'endOcclusionQuery',
  'executeBundles', 'multiDrawIndirect', 'multiDrawIndexedIndirect',
  'dispatchWorkgroups', 'dispatchWorkgroupsIndirect', 'writeTimestamp', 'end']);
class BundleEncoder extends Encoder {}
forward(BundleEncoder, DRAWING);
forward(BundleEncoder, ['finish'], Plain);
class CommandEncoder extends Remote {}
forward(CommandEncoder, ['copyBufferToBuffer', 'copyBufferToTexture',
  'copyTextureToBuffer', 'copyTextureToTexture', 'clearBuffer',
  'resolveQuerySet', 'writeTimestamp', 'pushDebugGroup', 'popDebugGroup',
  'insertDebugMarker']);
forward(CommandEncoder, ['beginRenderPass', 'beginComputePass'], Pass);
forward(CommandEncoder, ['finish'], Plain);

class Queue extends Remote {
  submit(buffers) { call(this, 'submit', [buffers]); }
  writeBuffer(buffer, offset, data, start = 0, size = data.length - start) {
    call(this, 'writeBuffer', [buffer, offset, data.subarray(start, start + size)]);
  }
  onSubmittedWorkDone() { return ask(this, 'onSubmittedWorkDone', []); }
  // Here a promise, as the page finds out whether it can.
  copyExternalImageToTexture(source, target, size) {
    return ask(this, 'copyExternalImageToTexture', [source, target, size]);
  }
}
forward(Queue, ['writeTexture']);

class Device extends Remote {
  queue = new Queue(2);
  lost = new Promise(() => {});  // The page reports it.
  onuncapturederror = null;  // And these.
  #canvas;

  constructor({ features, limits, canvas }) {
    super(1);
    this.features = new Set(features);
    this.limits = limits;
    this.#canvas = canvas;  // What its textures are like.
  }
  createTexture(descriptor) { return this.#make(Texture, 'createTexture', descriptor); }
  createBuffer(descriptor) { return this.#make(Buffer, 'createBuffer', descriptor); }
  createQuerySet(descriptor) { return this.#make(QuerySet, 'createQuerySet', descriptor); }
  #make(Type, method, descriptor) {
    const made = new Type(descriptor);
    call(this, method, [descriptor], made.id);
    return made;
  }
  async createRenderPipelineAsync(descriptor) {
    const pipeline = new Pipeline();
    await ask(this, 'createRenderPipelineAsync', [descriptor], pipeline.id);
    return pipeline;
  }
  async createComputePipelineAsync(descriptor) {
    const pipeline = new Pipeline();
    await ask(this, 'createComputePipelineAsync', [descriptor], pipeline.id);
    return pipeline;
  }
  popErrorScope() { return ask(this, 'popErrorScope', []); }

  // Not WebGPU's. The next frame's texture, from a canvas of this size...
  canvasTexture(width, height) {
    const texture = new Texture({ ...this.#canvas, size: [width, height] });
    call(this, 'canvasTexture', [width, height], texture.id);
    return texture;
  }
  // ...and a promise of when the page has put what came before on the screen.
  shown() { return ask(this, 'shown', []); }
}
forward(Device, ['createSampler', 'createBindGroup', 'createBindGroupLayout',
  'createPipelineLayout'], Plain);
forward(Device, ['createShaderModule'], ShaderModule);
forward(Device, ['createRenderPipeline', 'createComputePipeline'], Pipeline);
forward(Device, ['createCommandEncoder'], CommandEncoder);
forward(Device, ['createRenderBundleEncoder'], BundleEncoder);
forward(Device, ['pushErrorScope', 'destroy']);

// `description` is what servePage() returned.
export function remoteDevice(description, post) {
  send = post;
  return new Device(description);
}

// Takes the page's answers.
export function receive({ reply, value, error }) {
  const waiting = replies.get(reply);
  replies.delete(reply);
  if (error) {
    waiting.reject(Object.assign(new DOMException(error.message, error.name),
                                 error.reason && { reason: error.reason }));
  } else if (value?.gpuError) {  // The bindings ask for its class.
    waiting.resolve(new globalThis[value.gpuError](value.message));
  } else {
    waiting.resolve(value);
  }
}

// --- In the page ---

// These are of no use after the call.
const USED_UP = new Set(['end', 'finish']);

// Draws into `canvas` what the Worker that `post` reaches asks for. Returns
// what describes `device` to it, and what takes its messages.
export function servePage(device, canvas, post, report) {
  const format = navigator.gpu.getPreferredCanvasFormat();
  const usage = GPUTextureUsage.RENDER_ATTACHMENT |
      GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC |
      GPUTextureUsage.COPY_DST;
  const context = canvas.getContext('webgpu');
  context.configure({ device, format, usage, alphaMode: 'opaque' });
  const objects = new Map([[1, device], [2, device.queue]]);
  let added = 0;
  const resolve = new HardwareResolve(device, (object) => {
    objects.set(--added, object);  // The Worker's ids are positive.
    return { remote: added };
  });

  const unpack = (value) => {
    if (typeof value !== 'object' || value === null ||
        ArrayBuffer.isView(value) || isFrame(value)) {
      return value;
    }
    if (Array.isArray(value)) return value.map(unpack);
    if (value.remote) return objects.get(value.remote);
    for (const key in value) value[key] = unpack(value[key]);
    return value;
  };

  // The calls that are not simply WebGPU's.
  const special = {
    canvasTexture(_, width, height) {
      // Here, so that a resized canvas is never shown without its new frame.
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      return context.getCurrentTexture();
    },
    copyExternalImageToTexture(queue, source, target, size) {
      try {
        queue.copyExternalImageToTexture(source, target, size);
      } finally {
        source.source.close();  // The Worker has its own.
      }
    },
    shown: () => new Promise((resolve) => {
      requestAnimationFrame(() => resolve());
    }),
    async mapAsync(buffer, mode, offset, size) {
      await buffer.mapAsync(mode, offset, size);
      // To be written: the bytes come with unmap().
      if (mode !== GPUMapMode.READ) return null;
      return buffer.getMappedRange(offset, size).slice(0);
    },
    unmap(buffer, written) {
      for (const [offset, bytes] of written) {
        new Uint8Array(buffer.getMappedRange(offset, bytes.length)).set(bytes);
      }
      buffer.unmap();
    },
    async getCompilationInfo(module) {
      const { messages } = await module.getCompilationInfo();
      return { messages: messages.map(
          ({ message, type, lineNum, linePos, offset, length }) =>
              ({ message, type, lineNum, linePos, offset, length })) };
    },
    async popErrorScope() {
      const error = await device.popErrorScope();
      return error && { gpuError: error.constructor.name, message: error.message };
    },
  };

  async function answer(reply, promise, result) {
    try {
      let value = await promise;
      if (result) {  // It stays here.
        objects.set(result, value);
        value = undefined;
      }
      post({ type: 'gpu', reply, value });
    } catch ({ name, message, reason }) {
      post({ type: 'gpu', reply, error: { name, message, reason } });
    }
  }

  function make([id, method, packed, result, reply]) {
    const target = objects.get(id);
    const args = packed.map(unpack);
    const made = Object.hasOwn(special, method)
        ? special[method](target, ...args) : target[method](...args);
    if (reply) answer(reply, made, result);
    else if (result) objects.set(result, made);
    if (USED_UP.has(method)) objects.delete(id);
    if (method === 'submit') {
      for (const { remote } of packed[0]) objects.delete(remote);
    }
  }

  return {
    description: {
      features: [...device.features],
      limits: Object.fromEntries((function* () {
        for (const name in device.limits) yield [name, device.limits[name]];
      })()),
      canvas: { format, usage },
    },
    receive({ calls = [], forget = [] }) {
      resolve.rewrite(calls);
      for (const one of calls) {
        try {
          make(one);
        } catch (error) {
          report(`WebGPU: ${one[1]}: ${error.message}`);
          if (one[4]) answer(one[4], Promise.reject(error));
        }
      }
      for (const id of forget) {
        objects.delete(id);
        resolve.forget(id);
      }
    },
  };
}
