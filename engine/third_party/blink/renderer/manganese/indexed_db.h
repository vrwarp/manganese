// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_INDEXED_DB_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_INDEXED_DB_H_

#include "third_party/blink/renderer/manganese/site.h"
#include "third_party/blink/renderer/manganese/interface_binder.h"
#include "base/memory/scoped_refptr.h"
#include "base/task/single_thread_task_runner.h"

namespace blink {
class ExecutionContext;
class LocalDOMWindow;
}

// The browser's side of IndexedDB. The data is kept by the host, in the
// browser's own IndexedDB (shell/indexed-db.js).

namespace manganese {

// Serves IDBFactory to `window`'s document, for its origin. A document with an
// opaque origin gets none (and Blink refuses it before asking). Call before any
// of the document's scripts can run.
void ProvideIndexedDb(blink::LocalDOMWindow* window,
                      scoped_refptr<base::SingleThreadTaskRunner> task_runner);
// For the workers that `context` starts.
InterfaceBinder IndexedDbBinderFor(const Site& site);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_INDEXED_DB_H_
