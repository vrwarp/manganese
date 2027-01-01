// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Media Source Extensions: the data a page appends goes to a MediaSource of the
// host's browser, which parses, buffers and decodes it (shell/media-source.js).

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_HOST_MEDIA_SOURCE_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_HOST_MEDIA_SOURCE_H_

#include <memory>

#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "third_party/blink/public/platform/web_media_source.h"

namespace manganese {

// The media player a source is attached to.
class MediaSourceOwner {
 public:
  // Whether the element is past HAVE_NOTHING.
  virtual bool HasMetadata() const = 0;
  // `notify` is false where Blink runs the element's duration change itself.
  virtual void SetSourceDuration(double duration, bool notify) = 0;
  // endOfStream() was called with "network" or "decode".
  virtual void OnSourceError(bool network) = 0;
  // Runs `task` on the element's task runner, after what is queued there.
  virtual void PostAfterAnswers(base::OnceClosure task) = 0;
  // Takes in now what the element has reported since, so that its events come
  // before the end of the append that caused them, as the spec orders them.
  virtual void ApplyPendingState() = 0;

 protected:
  virtual ~MediaSourceOwner() = default;
};

std::unique_ptr<blink::WebMediaSource> CreateHostMediaSource(
    int player_id,
    base::WeakPtr<MediaSourceOwner> owner);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_HOST_MEDIA_SOURCE_H_
