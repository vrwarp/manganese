// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/arriving_body.h"

#include <optional>
#include <utility>

#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "third_party/blink/public/platform/web_url_error.h"
#include "third_party/blink/renderer/manganese/fetch_loader.h"

namespace manganese {

ArrivingBody::ArrivingBody() = default;

ArrivingBody::~ArrivingBody() {
  if (fetch_id_ && !ended()) {
    CancelHostFetch(fetch_id_);
  }
}

void ArrivingBody::Add(std::vector<uint8_t> data) {
  total_ += data.size();
  waiting_.push_back(std::move(data));
  PostPassOn();
}

void ArrivingBody::End() {
  ended_ = true;
  PostPassOn();
}

void ArrivingBody::SetDefersLoading(blink::WebLoaderFreezeMode mode) {
  deferred_ = mode != blink::WebLoaderFreezeMode::kNone;
  PostPassOn();
}

void ArrivingBody::StartLoadingBody(Client* client) {
  client_ = client;
  PostPassOn();
}

void ArrivingBody::PostPassOn() {
  if (!client_ || deferred_ || posted_) {
    return;
  }
  posted_ = true;
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE,
      base::BindOnce(&ArrivingBody::PassOn, weak_factory_.GetWeakPtr()));
}

void ArrivingBody::PassOn() {
  posted_ = false;
  // Each may end this, or have it wait.
  base::WeakPtr<ArrivingBody> self = weak_factory_.GetWeakPtr();
  while (client_ && !deferred_ && !waiting_.empty()) {
    const std::vector<uint8_t> data = std::move(waiting_.front());
    waiting_.pop_front();
    if (fetch_id_ && !ended()) {
      HostFetchConsumed(fetch_id_, data.size());
    }
    client_->BodyDataReceived(base::as_chars(base::span(data)));
    if (!self) {
      return;
    }
  }
  if (!client_ || deferred_ || !ended()) {
    return;
  }
  // One that was cut off ends there: with an error its scripts would wait for the
  // load event in vain.
  std::exchange(client_, nullptr)
      ->BodyLoadingFinished(base::TimeTicks::Now(), total_, total_, total_,
                            std::nullopt);
}

}  // namespace manganese
