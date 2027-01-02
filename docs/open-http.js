// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import createTls from './dist/tls.mjs';
import { HttpClient } from './http.js';

// A client of `relay`, which takes some time to load.
export async function openHttp(relay, cache = null) {
  const [tls, roots] = await Promise.all([
    createTls(), fetch(new URL('./dist/roots.pem', import.meta.url))]);
  const pem = new Uint8Array(await roots.arrayBuffer());
  const address = tls._malloc(pem.length);
  tls.HEAPU8.set(pem, address);
  if (!tls._tls_add_roots(address, pem.length)) {
    throw new Error('dist/roots.pem holds no certificates');
  }
  tls._free(address);
  return new HttpClient(relay, tls, cache);
}
