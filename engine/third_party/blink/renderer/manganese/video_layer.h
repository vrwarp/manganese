// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// A video's place in a page that is drawn by the compositor. Each new frame then
// takes only a new drawing of what is there, and nothing of the main thread:
// painted with the page, it has the whole layer around it made again.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_VIDEO_LAYER_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_VIDEO_LAYER_H_

#include "base/functional/callback_forward.h"
#include "base/memory/scoped_refptr.h"
#include "base/unguessable_token.h"
#include "third_party/skia/include/core/SkRefCnt.h"

class SkImage;

namespace cc {
class Layer;
}

namespace manganese {

// What layers show. Made and destroyed on the main thread. `drawn` runs there
// once the newest frame was: not while the video is out of sight.
class VideoPicture {
 public:
  explicit VideoPicture(base::RepeatingClosure drawn);
  VideoPicture(const VideoPicture&) = delete;
  VideoPicture& operator=(const VideoPicture&) = delete;
  ~VideoPicture();

  // Of a VideoTexture. Call for each new frame, after it was uploaded.
  void Show(sk_sp<SkImage> image);

  scoped_refptr<cc::Layer> CreateLayer() const;

 private:
  const base::UnguessableToken id_;
};

// What to draw for the picture of this id, or null. Where the compositor draws.
sk_sp<SkImage> FindVideoPicture(const base::UnguessableToken& id);

// `image`, as given to Show(), has new contents. Where the compositor draws.
void RedrawVideo(const SkImage* image);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_VIDEO_LAYER_H_
