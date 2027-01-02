// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_TOUCH_INPUT_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_TOUCH_INPUT_H_

namespace blink::web_pref {
struct WebPreferences;
}

// Fingers and pens. As in a browser, Blink gets touch and pointer events, and
// Chromium's gesture recognizer makes taps, long presses, scrolls, flings and
// pinches of what the page leaves alone. A browser's compositor would scroll;
// here this does.

namespace manganese {

// A sample of one pointer, as the host sends it: this many doubles. Positions
// and sizes are in the host's CSS pixels.
enum Field {
  kId,
  kPen,
  kX,
  kY,
  kPressure,
  kTiltX,
  kTiltY,
  kTwist,
  kWidth,
  kHeight,
  kTime,  // Milliseconds since 1970, as the engine's own clock has them.
  kFields
};
enum class TouchKind { kDown, kMove, kUp, kCancel, kHover };

// Says of the host's pointers and touch screen what manganese_touch_configure()
// was told, so that sites lay out as on that hardware.
void ApplyTouchPreferences(blink::web_pref::WebPreferences* preferences);

// Ends all touches and what came of them. For before another tab is shown.
void CancelTouches();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_TOUCH_INPUT_H_
