// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/cursor.h"

#include <emscripten/em_js.h>

#include <cstdint>
#include <map>
#include <vector>

#include "base/no_destructor.h"
#include "third_party/blink/renderer/manganese/tab.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkImageInfo.h"
#include "ui/base/cursor/cursor.h"

// `type` is a ui::mojom::CursorType. Of a page's own image there are also the
// pixels, RGBA, with the point of them that points, and how many there are to a
// CSS pixel.
EM_JS(void,
      manganese_js_cursor,
      (int tab,
       int type,
       const uint8_t* pixels,
       int width,
       int height,
       int x,
       int y,
       double scale),
      {
        const host = Module["host"];
        if (!host || !host["cursor"]) {
          return;
        }
        const start = pixels >>> 0;
        host["cursor"](tab, type,
                       width ? HEAPU8.slice(start, start + width * height * 4)
                             : null,
                       width, height, x, y, scale);
      });

namespace manganese {

void ShowCursor(const blink::WebView* view, const ui::Cursor& cursor) {
  const Tab* tab = Tab::Of(view);
  if (!tab) {
    return;
  }
  // Blink says it with every move of the mouse.
  static base::NoDestructor<std::map<int, ui::Cursor>> last;
  auto [it, added] = last->try_emplace(tab->id(), cursor);
  if (!added) {
    if (it->second == cursor) {
      return;
    }
    it->second = cursor;
  }
  const int type = static_cast<int>(cursor.type());
  if (cursor.type() != ui::mojom::CursorType::kCustom) {
    manganese_js_cursor(tab->id(), type, nullptr, 0, 0, 0, 0, 1);
    return;
  }
  const SkBitmap& bitmap = cursor.custom_bitmap();
  const SkImageInfo info =
      SkImageInfo::Make(bitmap.width(), bitmap.height(), kRGBA_8888_SkColorType,
                        kUnpremul_SkAlphaType);
  std::vector<uint8_t> pixels(info.computeMinByteSize());
  if (pixels.empty() ||
      !bitmap.readPixels(info, pixels.data(), info.minRowBytes(), 0, 0)) {
    return;
  }
  manganese_js_cursor(tab->id(), type, pixels.data(), bitmap.width(),
                      bitmap.height(), cursor.custom_hotspot().x(),
                      cursor.custom_hotspot().y(), cursor.image_scale_factor());
}

}  // namespace manganese
