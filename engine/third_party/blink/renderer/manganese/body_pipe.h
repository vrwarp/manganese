// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_BODY_PIPE_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_BODY_PIPE_H_

#include <stddef.h>
#include <stdint.h>

#include <vector>

#include "base/containers/circular_deque.h"
#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "mojo/public/cpp/system/data_pipe.h"
#include "mojo/public/cpp/system/simple_watcher.h"

namespace manganese {

// The writing end of a response body's data pipe, fed as the bytes arrive.
class BodyPipe {
 public:
  // `written` hears of bytes that have left this object for the pipe. It must
  // not destroy it. `length` is the body's, or -1 if that is not known.
  BodyPipe(int64_t length, base::RepeatingCallback<void(size_t)> written);
  ~BodyPipe();

  // The reading end. Once.
  mojo::ScopedDataPipeConsumerHandle TakeConsumer();

  void Write(std::vector<uint8_t> bytes);
  // There is no more: once all is in the pipe, closes it and then runs `done`
  // from a task of its own, which may destroy this object.
  void Finish(base::OnceClosure done);

 private:
  void Flush();
  void OnWritable(MojoResult result, const mojo::HandleSignalsState& state);

  base::RepeatingCallback<void(size_t)> written_;
  mojo::ScopedDataPipeProducerHandle producer_;
  mojo::ScopedDataPipeConsumerHandle consumer_;
  mojo::SimpleWatcher watcher_;
  base::circular_deque<std::vector<uint8_t>> chunks_;
  size_t offset_ = 0;  // Into the first of them.
  base::OnceClosure done_;
  base::WeakPtrFactory<BodyPipe> weak_factory_{this};
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_BODY_PIPE_H_
