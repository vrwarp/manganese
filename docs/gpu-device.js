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
  device.addEventListener('uncapturederror', ({ error }) =>
      report(`WebGPU: ${error.message}`));
  device.lost.then(({ reason, message }) =>
      lost(`WebGPU device lost: ${reason} ${message}`));
  return device;
}
