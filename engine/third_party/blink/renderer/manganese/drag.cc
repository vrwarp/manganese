// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/drag.h"

#include <emscripten/emscripten.h>
#include <stdint.h>

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/compiler_specific.h"
#include "base/no_destructor.h"
#include "base/strings/escape.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "third_party/blink/public/platform/web_blob_info.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/platform/web_url.h"
#include "third_party/blink/renderer/manganese/blob_store.h"
#include "third_party/blink/renderer/platform/blob/blob_data.h"
#include "third_party/blink/renderer/platform/weborigin/kurl.h"
#include "url/gurl.h"

namespace manganese {

namespace {

blink::WebDragData& Data() {
  static base::NoDestructor<blink::WebDragData> data;
  return *data;
}

}  // namespace

const blink::WebDragData& HostDragData() {
  return Data();
}

}  // namespace manganese

extern "C" {

// Starts a new description of the dragged data. `effect_allowed` is the
// source's DataTransfer.effectAllowed.
EMSCRIPTEN_KEEPALIVE void manganese_drag_begin(const char* effect_allowed) {
  manganese::Data() = blink::WebDragData();
  manganese::Data().SetSourceEffectAllowed(
      blink::WebString::FromUtf8(effect_allowed));
}

// `type` is text/plain, text/html or text/uri-list. While the drag is still
// moving the host does not know the text, and passes an empty string.
EMSCRIPTEN_KEEPALIVE void manganese_drag_string(const char* type,
                                                const char* text) {
  blink::WebDragData::StringItem item;
  item.type = blink::WebString::FromUtf8(type);
  item.data = blink::WebString::FromUtf8(text);
  manganese::Data().AddItem(item);
}

// One dragged file. While the drag is still moving only its type is known, and
// the name and bytes are empty. The strings and bytes are the caller's to free.
//
// The file has no path: a path's File would ask its blob for the size with a
// [Sync] call that nothing could answer (see FileSystemManager in
// blob_store.cc). So it is described as a file system file, whose File is told
// its size and time up front, and given a blob that already holds the bytes.
EMSCRIPTEN_KEEPALIVE void manganese_drag_file(const char* name,
                                              const char* type,
                                              double last_modified_ms,
                                              const uint8_t* bytes,
                                              int size) {
  manganese::Data().AddItem(
      manganese::MakeHostFile(name, type, last_modified_ms, bytes, size));
}

}  // extern "C"

namespace manganese {

blink::WebDragData::FileSystemFileItem MakeHostFile(const char* name,
                                                    const char* type,
                                                    double last_modified_ms,
                                                    const uint8_t* bytes,
                                                    int size) {
  // SAFETY: the host passes a buffer it allocated with this length.
  std::vector<uint8_t> data(bytes, UNSAFE_BUFFERS(bytes + size));
  // The number keeps two drops of one name apart: a file input reports no
  // change if the new file seems to be the one it has.
  static int next_id = 0;
  const GURL url("file:///dropped/" + base::NumberToString(++next_id) + "/" +
                 base::EscapePath(name));
  blink::WebDragData::FileSystemFileItem item;
  item.url = blink::WebURL(blink::KURL(url));
  item.size = size;
  item.blob_info =
      blink::WebBlobInfo(CreateBlob(type, std::move(data)));
  item.modification_time =
      base::Time::FromMillisecondsSinceUnixEpoch(last_modified_ms);
  return item;
}

}  // namespace manganese
