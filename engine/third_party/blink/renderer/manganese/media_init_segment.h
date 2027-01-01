// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Finds the initialization segments in what a page appends to a SourceBuffer,
// and which tracks they announce. The host's browser parses the media, but does
// not say when it has read one, and Blink needs to know.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_MEDIA_INIT_SEGMENT_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_MEDIA_INIT_SEGMENT_H_

#include <stdint.h>

#include <string>
#include <vector>

#include "base/containers/span.h"

namespace manganese {

class MediaInitSegmentParser {
 public:
  enum Kind { kAudio, kVideo };

  MediaInitSegmentParser();
  ~MediaInitSegmentParser();

  void SetContainer(const std::string& mime_type);
  // The next bytes of the stream, cut anywhere.
  void Append(base::span<const uint8_t> data);
  // Whether an initialization segment has ended since the last call, and the
  // tracks of the latest.
  bool Take(std::vector<Kind>* tracks);
  // Forgets what is unfinished.
  void Reset();

 private:
  enum Format { kMp4, kWebM, kFrames };

  void ParseMp4();
  void ParseWebM();
  void Found(std::vector<Kind> tracks);

  Format format_ = kFrames;
  bool audio_only_ = false;
  std::vector<uint8_t> pending_;  // A header, or the box that is wanted.
  uint64_t skip_ = 0;             // Bytes of a box that is not.
  bool found_ = false;
  bool seen_ = false;
  std::vector<Kind> tracks_;
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_MEDIA_INIT_SEGMENT_H_
