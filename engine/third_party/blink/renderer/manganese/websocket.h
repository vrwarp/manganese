// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_WEBSOCKET_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_WEBSOCKET_H_

#include "base/memory/scoped_refptr.h"
#include "base/task/single_thread_task_runner.h"

namespace manganese {

// Serves pages' WebSocket and WebSocketStream: the part of the browser and of
// the network service that Blink talks to. The host speaks the protocol
// (shell/websocket.js). Call once, before any page script runs.
void InitializeWebSockets(
    scoped_refptr<base::SingleThreadTaskRunner> task_runner);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_WEBSOCKET_H_
