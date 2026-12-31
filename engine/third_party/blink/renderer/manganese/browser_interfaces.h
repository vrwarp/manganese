// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_BROWSER_INTERFACES_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_BROWSER_INTERFACES_H_

namespace blink {
class WebLocalFrame;
}

// The few browser-process services that pages need, implemented in this
// thread. Interfaces that are not served here are dropped as soon as they are
// requested, which fails synchronous calls at once instead of blocking them.
//
// Frames and the Platform must keep their default brokers: a broker reached
// over mojo would receive a request only after the calling task ends, so a
// [Sync] call made on the requested interface would never return.

namespace manganese {

// Call once, on the main thread outside of any task, after
// blink::Initialize().
void InitializeBrowserInterfaces();

// Gives the document that `frame` has just committed its localStorage and
// sessionStorage. Call from WebLocalFrameClient::DidCommitNavigation(), before
// any of the document's scripts can run.
void ProvideStorageAreas(blink::WebLocalFrame* frame);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_BROWSER_INTERFACES_H_
