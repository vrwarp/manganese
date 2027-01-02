// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_BROWSER_INTERFACES_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_BROWSER_INTERFACES_H_

#include <string>

#include "third_party/blink/renderer/manganese/site.h"
#include "third_party/blink/renderer/manganese/interface_binder.h"

namespace blink {
class ExecutionContext;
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

// For the workers that `context` starts: what depends on whose they are.
InterfaceBinder WorkerBinderFor(const Site& site);

// A tab's sessionStorage is its own, named `session`. One that a page opens
// starts with a copy of its opener's.
// `skip` is an origin that the copy already has.
void CloneSessionStorage(const std::string& from,
                         const std::string& to,
                         const std::string& skip);
void DropSessionStorage(const std::string& session);

// Gives the document that `frame` has just committed its localStorage and
// sessionStorage. Call from WebLocalFrameClient::DidCommitNavigation(), before
// any of the document's scripts can run.
void ProvideStorageAreas(blink::WebLocalFrame* frame,
                         const std::string& session);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_BROWSER_INTERFACES_H_
