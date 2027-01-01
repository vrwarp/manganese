// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/media_init_segment.h"

#include <algorithm>
#include <utility>

namespace manganese {

namespace {

using Bytes = base::span<const uint8_t>;

// An initialization segment is small; anything claiming more is not waited for.
constexpr uint64_t kLargest = 4u << 20;

uint64_t BigEndian(Bytes bytes) {
  uint64_t value = 0;
  for (uint8_t byte : bytes) {
    value = value << 8 | byte;
  }
  return value;
}

constexpr uint32_t Tag(char a, char b, char c, char d) {
  return static_cast<uint32_t>(a) << 24 | static_cast<uint32_t>(b) << 16 |
         static_cast<uint32_t>(c) << 8 | static_cast<uint32_t>(d);
}

// The page's bytes say how deep its boxes go, so the walk stops somewhere.
constexpr int kDeepest = 8;

// The handlers of the tracks in a `moov` box.
void WalkMp4(Bytes data,
             std::vector<MediaInitSegmentParser::Kind>* tracks,
             int depth = 0) {
  if (depth > kDeepest) {
    return;
  }
  while (data.size() >= 8) {
    uint64_t size = BigEndian(data.first<4u>());
    const uint32_t type =
        static_cast<uint32_t>(BigEndian(data.subspan<4u, 4u>()));
    size_t header = 8;
    if (size == 1 && data.size() >= 16) {
      size = BigEndian(data.subspan<8u, 8u>());
      header = 16;
    } else if (size == 0) {
      size = data.size();
    }
    if (size < header || size > data.size()) {
      return;
    }
    const Bytes body = data.first(static_cast<size_t>(size)).subspan(header);
    if (type == Tag('t', 'r', 'a', 'k') || type == Tag('m', 'd', 'i', 'a')) {
      WalkMp4(body, tracks, depth + 1);
    } else if (type == Tag('h', 'd', 'l', 'r') && body.size() >= 12) {
      const uint32_t handler =
          static_cast<uint32_t>(BigEndian(body.subspan<8u, 4u>()));
      if (handler == Tag('s', 'o', 'u', 'n')) {
        tracks->push_back(MediaInitSegmentParser::kAudio);
      } else if (handler == Tag('v', 'i', 'd', 'e')) {
        tracks->push_back(MediaInitSegmentParser::kVideo);
      }
    }
    data = data.subspan(static_cast<size_t>(size));
  }
}

constexpr uint64_t kUnknownSize = ~uint64_t{0};
constexpr uint32_t kEbml = 0x1A45DFA3;
constexpr uint32_t kSegment = 0x18538067;
constexpr uint32_t kCluster = 0x1F43B675;
constexpr uint32_t kTracks = 0x1654AE6B;
constexpr uint32_t kTrackEntry = 0xAE;
constexpr uint32_t kTrackType = 0x83;

// An EBML number at the start of `data`: its length, or 0 for not enough bytes.
size_t Number(Bytes data, bool keep_marker, uint64_t* value) {
  if (data.empty()) {
    return 0;
  }
  size_t length = 1;
  uint8_t marker = 0x80;
  while (marker && !(data[0] & marker)) {
    marker >>= 1;
    ++length;
  }
  if (!marker) {
    *value = 0;
    return 1;  // Not EBML; step over it.
  }
  if (data.size() < length) {
    return 0;
  }
  uint64_t number = keep_marker ? data[0] : data[0] & (marker - 1);
  bool all_ones = (data[0] & (marker - 1)) == marker - 1;
  for (size_t i = 1; i < length; ++i) {
    number = number << 8 | data[i];
    all_ones = all_ones && data[i] == 0xff;
  }
  *value = !keep_marker && all_ones ? kUnknownSize : number;
  return length;
}

// The id and size of the element at the start of `data`: the header's length,
// or 0 for not enough bytes.
size_t Element(Bytes data, uint64_t* id, uint64_t* size) {
  const size_t first = Number(data, true, id);
  if (!first) {
    return 0;
  }
  const size_t second = Number(data.subspan(first), false, size);
  return second ? first + second : 0;
}

void WalkTracks(Bytes data,
                std::vector<MediaInitSegmentParser::Kind>* tracks,
                int depth = 0) {
  if (depth > kDeepest) {
    return;
  }
  uint64_t id, size;
  while (const size_t header = Element(data, &id, &size)) {
    if (size > data.size() - header) {
      return;
    }
    const Bytes body = data.subspan(header, static_cast<size_t>(size));
    if (id == kTrackEntry) {
      WalkTracks(body, tracks, depth + 1);
    } else if (id == kTrackType) {
      const uint64_t type = BigEndian(body);
      if (type == 1) {
        tracks->push_back(MediaInitSegmentParser::kVideo);
      } else if (type == 2) {
        tracks->push_back(MediaInitSegmentParser::kAudio);
      }
    }
    data = data.subspan(header + static_cast<size_t>(size));
  }
}

}  // namespace

MediaInitSegmentParser::MediaInitSegmentParser() = default;
MediaInitSegmentParser::~MediaInitSegmentParser() = default;

void MediaInitSegmentParser::SetContainer(const std::string& mime_type) {
  format_ = mime_type.ends_with("/mp4")    ? kMp4
            : mime_type.ends_with("/webm") ? kWebM
                                           : kFrames;
  audio_only_ = mime_type.starts_with("audio/");
  seen_ = false;
  Reset();
}

void MediaInitSegmentParser::Reset() {
  pending_.clear();
  skip_ = 0;
}

void MediaInitSegmentParser::Append(base::span<const uint8_t> data) {
  // Frames of sound (MP3, AAC) describe themselves.
  if (format_ == kFrames) {
    if (!seen_ && !data.empty()) {
      Found({kAudio});
    }
    return;
  }
  while (!data.empty()) {
    if (skip_) {
      const size_t skipped =
          static_cast<size_t>(std::min<uint64_t>(skip_, data.size()));
      skip_ -= skipped;
      data = data.subspan(skipped);
      continue;
    }
    // A header is small: take a little at a time until a box says more.
    const size_t taken = std::min<size_t>(data.size(), 4096);
    pending_.insert(pending_.end(), data.begin(), data.begin() + taken);
    data = data.subspan(taken);
    if (format_ == kMp4) {
      ParseMp4();
    } else {
      ParseWebM();
    }
  }
}

void MediaInitSegmentParser::ParseMp4() {
  size_t at = 0;
  while (pending_.size() - at >= 8) {
    const Bytes rest = base::span(pending_).subspan(at);
    uint64_t size = BigEndian(rest.first<4u>());
    const uint32_t type =
        static_cast<uint32_t>(BigEndian(rest.subspan<4u, 4u>()));
    size_t header = 8;
    if (size == 1) {
      if (rest.size() < 16) {
        break;
      }
      size = BigEndian(rest.subspan<8u, 8u>());
      header = 16;
    }
    if (size < header) {
      at = pending_.size();  // Garbage, which the host will refuse.
      break;
    }
    if (type == Tag('m', 'o', 'o', 'v') && size <= kLargest) {
      if (rest.size() < size) {
        break;
      }
      std::vector<Kind> tracks;
      WalkMp4(rest.first(static_cast<size_t>(size)).subspan(header), &tracks);
      Found(std::move(tracks));
      at += static_cast<size_t>(size);
    } else {
      const uint64_t here = std::min<uint64_t>(size, rest.size());
      at += static_cast<size_t>(here);
      skip_ = size - here;
    }
  }
  pending_.erase(pending_.begin(), pending_.begin() + at);
}

void MediaInitSegmentParser::ParseWebM() {
  size_t at = 0;
  while (at < pending_.size()) {
    const Bytes rest = base::span(pending_).subspan(at);
    uint64_t id, size;
    const size_t header = Element(rest, &id, &size);
    if (!header) {
      break;
    }
    // Step into these; the sizes of the first two may not be known.
    if (id == kSegment || id == kCluster) {
      at += header;
      continue;
    }
    if (size == kUnknownSize) {
      at += header;
      continue;
    }
    if (id == kTracks && size <= kLargest) {
      if (rest.size() - header < size) {
        break;
      }
      std::vector<Kind> tracks;
      WalkTracks(rest.subspan(header, static_cast<size_t>(size)), &tracks);
      Found(std::move(tracks));
      at += header + static_cast<size_t>(size);
    } else {
      const uint64_t here = std::min<uint64_t>(size, rest.size() - header);
      at += header + static_cast<size_t>(here);
      skip_ = size - here;
    }
  }
  pending_.erase(pending_.begin(), pending_.begin() + at);
}

void MediaInitSegmentParser::Found(std::vector<Kind> tracks) {
  if (tracks.empty()) {
    tracks.push_back(audio_only_ ? kAudio : kVideo);
  }
  tracks_ = std::move(tracks);
  found_ = true;
  seen_ = true;
}

bool MediaInitSegmentParser::Take(std::vector<Kind>* tracks) {
  if (!found_) {
    return false;
  }
  found_ = false;
  *tracks = tracks_;
  return true;
}

}  // namespace manganese
