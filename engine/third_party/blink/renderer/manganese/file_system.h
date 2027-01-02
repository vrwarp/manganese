// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_FILE_SYSTEM_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_FILE_SYSTEM_H_

#include "third_party/blink/renderer/manganese/interface_binder.h"
#include "mojo/public/cpp/bindings/generic_pending_receiver.h"
#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/task/single_thread_task_runner.h"

// The browser's side of the File System Access API and of navigator.storage.
// The origin private file system is the host browser's, in a directory for each
// origin (shell/file-system.js). There are no pickers here: a file to open is
// read through the host's chooser, and one to save is downloaded each time the
// page closes what it writes.

namespace blink {
class ExecutionContext;
}

namespace manganese {

void InitializeFileSystem(
    scoped_refptr<base::SingleThreadTaskRunner> task_runner);

// Whether `receiver` was for what is here, and `context` may have it.
bool BindFileSystem(blink::ExecutionContext* context,
                    mojo::GenericPendingReceiver& receiver);

// navigator.storage.persisted() and persist(), by the host's.
// The same for what `context` starts, a worker, later.
InterfaceBinder FileSystemBinderFor(blink::ExecutionContext* context);

void QueryStoragePersistence(base::OnceCallback<void(bool)> callback);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_FILE_SYSTEM_H_
