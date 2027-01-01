// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_FILE_CHOOSER_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_FILE_CHOOSER_H_

#include <stdint.h>

#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/task/single_thread_task_runner.h"

namespace manganese {

// Serves FileChooser by asking the host for files.
void InitializeFileChooser(
    scoped_refptr<base::SingleThreadTaskRunner> main_task_runner);

struct ChosenFile {
  std::string name;
  std::string type;
  double last_modified_ms = 0;
  std::vector<uint8_t> bytes;
};

// Asks the host for files, as for <input type=file>. None means that the user
// chose none.
void ChooseHostFiles(
    const std::string& accept,
    bool multiple,
    base::OnceCallback<void(std::vector<ChosenFile>)> callback);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_FILE_CHOOSER_H_
