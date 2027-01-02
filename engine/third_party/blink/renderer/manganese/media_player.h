// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_MEDIA_PLAYER_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_MEDIA_PLAYER_H_

#include <memory>

namespace blink {
class LocalFrame;
class WebLocalFrame;
class WebMediaPlayer;
class WebMediaPlayerClient;
}  // namespace blink

namespace manganese {

// A player for a <video> or <audio> element of `frame` that has the host's
// browser decode and play, through a media element of its own. The bytes it
// asks for are fetched here, as the document's.
std::unique_ptr<blink::WebMediaPlayer> CreateHostMediaPlayer(
    blink::WebLocalFrame* frame,
    blink::WebMediaPlayerClient* client);

// True while the page is painted for a GPU frame: only then can a video be
// drawn from its texture. Anything else that paints one, such as a canvas,
// wants its pixels.
void SetPaintingForGpu(bool painting);

// Whether videos have layers of the compositor's, for good.
void SetVideoLayers(bool on);

// Whether something in `frame` can be heard.
bool HasPlayingMedia(const blink::LocalFrame& frame);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_MEDIA_PLAYER_H_
