// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_FILE_CHOOSER_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_FILE_CHOOSER_H_

#include "base/memory/scoped_refptr.h"
#include "base/task/single_thread_task_runner.h"

namespace manganese {

// Serves FileChooser by asking the host for files.
void InitializeFileChooser(
    scoped_refptr<base::SingleThreadTaskRunner> main_task_runner);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_FILE_CHOOSER_H_
