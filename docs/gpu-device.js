// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A device with what the adapter offers that Graphite can use, or null.
// `report` gets the text of errors, and `lost` that of losing the device.
export async function openDevice(report, lost) {
  const adapter = await navigator.gpu?.requestAdapter(
      { powerPreference: 'high-performance' });
  if (!adapter) return null;
  const wanted = ['float32-filterable', 'texture-compression-astc',
                  'texture-compression-etc2', 'texture-compression-bc',
                  'dual-source-blending', 'rg11b10ufloat-renderable'];
  const device = await adapter.requestDevice({
    requiredFeatures: wanted.filter((name) => adapter.features.has(name)),
    requiredLimits: {
      maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
      maxBufferSize: adapter.limits.maxBufferSize,
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
    },
  });
  countMemory(device);
  useNoMemoryForPasses(device);
  device.addEventListener('uncapturederror', ({ error }) =>
      report(`WebGPU: ${error.message}`));
  device.lost.then(({ reason, message }) =>
      lost(`WebGPU device lost: ${reason} ${message}`));
  return device;
}

const memory = new WeakMap();  // By device.
// What `device` holds, in bytes: {textures, buffers, textureCount, bufferCount,
// most}. Not the canvases' own textures.
export const gpuMemory = (device) => memory.get(device) ?? null;

function bytesOf({ size, format, mipLevelCount = 1, sampleCount = 1 }) {
  const width = size.width ?? size[0];
  const height = size.height ?? size[1] ?? 1;
  const layers = size.depthOrArrayLayers ?? size[2] ?? 1;
  const pixel = /^(rgb10|rgb9|rg11)/.test(format) ? 4 : /^(astc|bc|etc2|eac)/.test(format) ? 1
      : Number(/^[a-z]+(\d+)/.exec(format)?.[1] ?? 8) *
        (/^(rgba|bgra)/.test(format) ? 4 : /^rg/.test(format) ? 2 : 1) / 8;
  return width * height * layers * pixel * sampleCount *
      (mipLevelCount > 1 ? 4 / 3 : 1);
}

// Depth is only needed while something is drawn, so it can stay inside the GPU if
// the browser can say so, without any memory. One of these is as large as the
// screen. The samples of smooth edges may be needed again by the next pass.
function useNoMemoryForPasses(device) {
  const { RENDER_ATTACHMENT, TRANSIENT_ATTACHMENT } = globalThis.GPUTextureUsage ?? {};
  if (!TRANSIENT_ATTACHMENT) return;
  const { createTexture } = device;
  device.createTexture = (descriptor) => createTexture.call(device,
      descriptor.usage === RENDER_ATTACHMENT && !descriptor.viewFormats?.length &&
          /^(depth|stencil)/.test(descriptor.format) ?
        { ...descriptor, usage: RENDER_ATTACHMENT | TRANSIENT_ATTACHMENT } :
        descriptor);
}

function countMemory(device) {
  const held = { textures: 0, buffers: 0, textureCount: 0, bufferCount: 0,
                 most: 0 };
  memory.set(device, held);
  const count = (kind, bytes, by) => {
    held[`${kind}s`] += by * bytes;
    held[`${kind}Count`] += by;
    held.most = Math.max(held.most, held.textures + held.buffers);
  };
  // For what is dropped without being destroyed.
  const dropped = new FinalizationRegistry(
      ([kind, bytes]) => count(kind, bytes, -1));
  const watch = (method, kind, size) => {
    const create = device[method];
    device[method] = (descriptor) => {
      const made = create.call(device, descriptor);
      const bytes = size(descriptor);
      count(kind, bytes, 1);
      dropped.register(made, [kind, bytes], made);
      const { destroy } = made;
      made.destroy = () => {
        if (dropped.unregister(made)) count(kind, bytes, -1);
        destroy.call(made);
      };
      return made;
    };
  };
  watch('createTexture', 'texture', (descriptor) =>
      descriptor.usage & globalThis.GPUTextureUsage?.TRANSIENT_ATTACHMENT ? 0 :
        bytesOf(descriptor));
  watch('createBuffer', 'buffer', ({ size }) => size);
}
