// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What the embedder does for a frame: navigations are fetched and committed
// here, following core/frame/frame_test_helpers.cc. All frames are local, in
// one process; Blink's own origin checks keep them apart.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_FRAME_CLIENT_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_FRAME_CLIENT_H_

#include <memory>

#include "third_party/blink/public/web/web_local_frame_client.h"
#include "third_party/blink/renderer/manganese/frame_policy.h"
#include "third_party/blink/renderer/manganese/session_history.h"
#include "url/gurl.h"

namespace blink {
struct WebNavigationInfo;
}  // namespace blink

namespace manganese {

class Tab;

class FrameClient : public blink::WebLocalFrameClient, public HistoryFrame {
 public:
  // The client of `tab`'s top frame. Child frames make their own.
  static std::unique_ptr<FrameClient> CreateTop(Tab& tab);

  // Fetches what `info` asks for and commits what comes back.
  virtual void Navigate(std::unique_ptr<blink::WebNavigationInfo> info,
                        NavigationSource source) = 0;
  // An address that the host gives.
  virtual void NavigateFromHost(const GURL& url) = 0;
  // A link that the user opened in this new tab, from the page `source` says.
  virtual void NavigateFromLink(const GURL& url,
                                const NavigationSource& source) = 0;
};

// Child frames removed, documents left or tabs closed since the last full collection.
void NoteDroppedFrames(int count);
// Whether there are enough of them to collect now.
bool ShouldCollectDroppedFrames();
// Whether enough has come or gone in Blink's heap since the last time.
bool IsWorthCollectingWhenIdle();
// Blink's heap has just been collected.
void DroppedFramesCollected();
int CollectionsOfDroppedFrames();  // So far.

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_FRAME_CLIENT_H_
