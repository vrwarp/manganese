// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_DOWNLOADS_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_DOWNLOADS_H_

#include <stdint.h>

#include <string>

#include "base/containers/span.h"

// Downloads: what a browser process would fetch and save, gathered here and
// handed to the host page as a name, a type and the bytes.

namespace manganese {

struct HostResponse;

// Takes over the downloads that Blink starts, as from <a download>.
void InitializeDownloads();

// Hands the host a file to save. A later one with the same `handle`, if not
// zero, is a newer version of the same file.
void SaveFile(const std::string& name,
              const std::string& type,
              base::span<const uint8_t> bytes,
              int handle);

// For a navigation: saves `response` if it says it is an attachment, and
// returns whether it did.
bool SaveIfAttachment(const HostResponse& response);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_DOWNLOADS_H_
