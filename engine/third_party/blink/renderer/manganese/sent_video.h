// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SENT_VIDEO_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SENT_VIDEO_H_

#include <memory>

#include "base/functional/callback_forward.h"

namespace manganese {

class VideoTexture;

// A video's texture for a page that is drawn on the compositor's thread, where
// the texture is then. `image` only stands for it, and is drawn as what it stands for.
// `missed` runs on this thread if a frame came too late for what was drawn.
std::unique_ptr<VideoTexture> CreateVideoTextureOnCompositorThread(
    int width, int height, base::RepeatingClosure missed);

// Whether frames are on their way to this, the compositor's thread.
bool AreVideoFramesComing();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SENT_VIDEO_H_
