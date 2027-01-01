// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Has the GPU average the samples of antialiased drawing as it draws.
//
// Graphite here does it in a pass of its own, for which the first has to store
// every sample: 16 bytes for each pixel, written out and read back. It expects
// GPUs without "transient attachments" not to draw in tiles, but Apple's do, and
// can average a tile before it leaves the chip. So this finds those pairs of
// passes among the engine's calls (see gpu-remote.js), has the first resolve to
// a texture of one sample, and the second copy that.

// As Graphite's BlitWithDraw: the source's offset is in the instance index.
const COPY = `
struct Out {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat, either) offset: vec2i,
}
@vertex fn vertex(@builtin(vertex_index) vertex: u32,
                  @builtin(instance_index) instance: u32) -> Out {
  let corner = vec2f(select(-1.0, 3.0, vertex == 2), select(-1.0, 3.0, vertex == 1));
  let packed = bitcast<i32>(instance);
  return Out(vec4f(corner, 1, 1), vec2i((packed << 16) >> 16, packed >> 16));
}
@group(0) @binding(0) var source: texture_2d<f32>;
@fragment fn fragment(in: Out) -> @location(0) vec4f {
  return textureLoad(source, vec2i(in.position.xy) - in.offset, 0);
}`;

// `add` keeps an object and returns what names it in a call.
export class HardwareResolve {
  #device;
  #add;
  #textures = new Map();  // id -> {width, height, format, samples, resolved}
  #views = new Map();  // id -> its texture's id
  #pipelines = new Map();  // By format.
  #module;

  constructor(device, add) {
    this.#device = device;
    this.#add = add;
  }

  forget(id) {
    this.#drop(id);
    this.#views.delete(id);
  }
  #drop(id) {
    this.#textures.get(id)?.resolved?.texture.destroy();
    this.#textures.delete(id);
  }

  // Changes the calls of one task in place.
  rewrite(calls) {
    let previous = null;  // The pass before, as its color attachment.
    for (let i = 0; i < calls.length; ++i) {
      const [id, method, args, result] = calls[i];
      if (method === 'createTexture') {
        const { size, format, sampleCount = 1 } = args[0];
        this.#textures.set(result, {
          width: size.width ?? size[0], height: size.height ?? size[1],
          format, samples: sampleCount });
      } else if (method === 'canvasTexture') {
        this.#textures.set(result, { width: args[0], height: args[1],
          format: navigator.gpu.getPreferredCanvasFormat(), samples: 1 });
      } else if (method === 'createView') {
        this.#views.set(result, id);
      } else if (method === 'destroy') {
        this.#drop(id);
      } else if (method === 'beginRenderPass') {
        const { colorAttachments: [color], depthStencilAttachment } = args[0];
        if (previous && color && !depthStencilAttachment) {
          this.#replace(calls, i, previous, color);
        }
        previous = color ?? null;
      }
    }
  }

  // Changes the pass that starts at `begin` if it averages what `drawn` stored.
  #replace(calls, begin, drawn, target) {
    const source = this.#textures.get(this.#views.get(drawn.view.remote));
    const to = this.#textures.get(this.#views.get(target.view.remote));
    if (!source || !to || source.samples === 1 || drawn.resolveTarget ||
        drawn.storeOp !== 'store') {
      return;
    }
    const pass = calls[begin][3];
    const own = {};  // The pass's calls, each of which it makes once.
    let group;
    let count = 0;
    for (let i = begin + 1; i < calls.length; ++i) {
      const [id, method, args, result] = calls[i];
      if (method === 'createBindGroup') group = { result, ...args[0] };
      if (id !== pass) continue;
      own[method] = calls[i];
      ++count;
      if (method === 'end') break;
    }
    const { setPipeline, setBindGroup, setScissorRect, draw, end } = own;
    if (count !== 6 || !setPipeline || !setBindGroup || !setScissorRect ||
        !own.setViewport || !draw || !end || draw[2][0] !== 3 ||
        group?.result !== setBindGroup[2][1].remote ||
        group.entries.length !== 1 ||
        this.#views.get(group.entries[0].resource?.remote) !==
            this.#views.get(drawn.view.remote)) {
      return;
    }
    source.resolved ??= this.#makeResolved(source);
    drawn.resolveTarget = source.resolved.view;
    drawn.storeOp = 'discard';
    const pipeline = this.#pipeline(to.format);
    setPipeline[2] = [pipeline.name];
    setBindGroup[2] = [0, source.resolved.groups[to.format] ??= this.#add(
        this.#device.createBindGroup({
          layout: pipeline.layout,
          entries: [{ binding: 0, resource: source.resolved.texture.createView() }],
        }))];
    // Nothing of what was there stays, so it need not be loaded.
    const [x, y, width, height] = setScissorRect[2];
    if (!x && !y && width === to.width && height === to.height) {
      target.loadOp = 'clear';
    }
  }

  #makeResolved({ width, height, format }) {
    const texture = this.#device.createTexture({
      size: [width, height], format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    return { texture, view: this.#add(texture.createView()), groups: {} };
  }

  #pipeline(format) {
    let made = this.#pipelines.get(format);
    if (!made) {
      this.#module ??= this.#device.createShaderModule({ code: COPY });
      const pipeline = this.#device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: this.#module },
        fragment: { module: this.#module, targets: [{ format }] },
      });
      made = { name: this.#add(pipeline), layout: pipeline.getBindGroupLayout(0) };
      this.#pipelines.set(format, made);
    }
    return made;
  }
}
