// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/body_pipe.h"

#include <utility>

#include "base/check_op.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/task/single_thread_task_runner.h"

namespace manganese {

namespace {

constexpr uint32_t kCapacity = 1024 * 1024;

void RunIfAlive(base::WeakPtr<BodyPipe> pipe, base::OnceClosure done) {
  if (pipe) {
    std::move(done).Run();
  }
}

}  // namespace

BodyPipe::BodyPipe(base::RepeatingCallback<void(size_t)> written)
    : written_(std::move(written)),
      watcher_(FROM_HERE, mojo::SimpleWatcher::ArmingPolicy::MANUAL) {
  const MojoCreateDataPipeOptions options{
      sizeof(MojoCreateDataPipeOptions), MOJO_CREATE_DATA_PIPE_FLAG_NONE, 1,
      kCapacity};
  CHECK_EQ(mojo::CreateDataPipe(&options, producer_, consumer_),
           MOJO_RESULT_OK);
  watcher_.Watch(
      producer_.get(), MOJO_HANDLE_SIGNAL_WRITABLE,
      MOJO_WATCH_CONDITION_SATISFIED,
      base::BindRepeating(&BodyPipe::OnWritable, base::Unretained(this)));
}

BodyPipe::~BodyPipe() = default;

mojo::ScopedDataPipeConsumerHandle BodyPipe::TakeConsumer() {
  return std::move(consumer_);
}

void BodyPipe::Write(std::vector<uint8_t> bytes) {
  if (!bytes.empty()) {
    chunks_.push_back(std::move(bytes));
    Flush();
  }
}

void BodyPipe::Finish(base::OnceClosure done) {
  done_ = std::move(done);
  Flush();
}

void BodyPipe::OnWritable(MojoResult result,
                          const mojo::HandleSignalsState& state) {
  if (result != MOJO_RESULT_CANCELLED) {
    Flush();
  }
}

void BodyPipe::Flush() {
  while (!chunks_.empty()) {
    size_t count = 0;
    const MojoResult result = producer_->WriteData(
        base::span(chunks_.front()).subspan(offset_),
        MOJO_WRITE_DATA_FLAG_NONE, count);
    if (result == MOJO_RESULT_SHOULD_WAIT) {
      watcher_.ArmOrNotify();
      return;
    }
    // Any other failure: nobody reads any more, so the rest is dropped.
    if (result != MOJO_RESULT_OK) {
      count = chunks_.front().size() - offset_;
    }
    offset_ += count;
    if (offset_ == chunks_.front().size()) {
      chunks_.pop_front();
      offset_ = 0;
    }
    written_.Run(count);
  }
  if (done_) {
    watcher_.Cancel();
    producer_.reset();
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&RunIfAlive, weak_factory_.GetWeakPtr(),
                                  std::move(done_)));
  }
}

}  // namespace manganese
