// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_CLIPBOARD_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_CLIPBOARD_H_

#include "base/memory/scoped_refptr.h"
#include "base/task/single_thread_task_runner.h"
#include "third_party/blink/public/mojom/permissions/permission.mojom-blink.h"

// The clipboard. The system's belongs to the host page, which can reach it only
// asynchronously and, for reading, only with the user's leave. So Blink reads a
// store here that the host fills just before it delivers a paste, and that is
// emptied right after: no page sees what another was given.

namespace manganese {

void InitializeClipboard(
    scoped_refptr<base::SingleThreadTaskRunner> main_task_runner);

// For the permission service, whose clipboard-read and clipboard-write
// requests these answer. Both return false, leaving `permission` and `callback`
// alone, for any other permission.
bool HasClipboardPermission(
    const blink::mojom::blink::PermissionDescriptor& permission,
    blink::mojom::blink::PermissionStatus* status);
bool RequestClipboardPermission(
    const blink::mojom::blink::PermissionDescriptor& permission,
    blink::mojom::blink::PermissionService::RequestPermissionCallback* callback);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_CLIPBOARD_H_
