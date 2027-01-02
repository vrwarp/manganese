// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_WEBGL_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_WEBGL_H_

#include <memory>

#include "third_party/blink/public/platform/platform.h"

namespace blink {
class WebGraphicsContext3DProvider;
}

namespace manganese {

// A context for a page's WebGL. Chromium's runs in a GPU process; this one is the
// host browser's own WebGL, to which Blink's calls are handed on. What a page has
// drawn is read back when it is painted.
std::unique_ptr<blink::WebGraphicsContext3DProvider> CreateWebGlProvider(
    blink::Platform::WebGLContextType type,
    blink::Platform::WebGLContextInfo* info);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_WEBGL_H_
