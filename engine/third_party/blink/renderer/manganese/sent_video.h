// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SENT_VIDEO_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SENT_VIDEO_H_

#include <memory>

#include "base/functional/callback_forward.h"
#include "third_party/skia/include/core/SkRefCnt.h"

class SkImage;

namespace manganese {

class VideoTexture;

// A video's texture for a page that is drawn on the compositor's thread, where
// the texture is then. `image` only stands for it, and is drawn as what it stands for.
// `missed` runs on this thread if a frame came too late for what was drawn.
std::unique_ptr<VideoTexture> CreateVideoTextureOnCompositorThread(
    int width, int height, base::RepeatingClosure missed);

// The texture that `image` stands for, or null while none of its frames came.
// On the compositor's thread.
sk_sp<SkImage> FindSentTexture(const SkImage* image);

// Whether frames are on their way to this, the compositor's thread.
bool AreVideoFramesComing();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SENT_VIDEO_H_
