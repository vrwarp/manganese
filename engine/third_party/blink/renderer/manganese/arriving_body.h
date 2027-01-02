// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The body of a document that is shown while it arrives.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_ARRIVING_BODY_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_ARRIVING_BODY_H_

#include <stdint.h>

#include <deque>
#include <vector>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "third_party/blink/public/platform/web_navigation_body_loader.h"

namespace manganese {

class ArrivingBody final : public blink::WebNavigationBodyLoader {
 public:
  ArrivingBody();
  // Cancels what has not come yet.
  ~ArrivingBody() override;

  // From the host. `id` is the request's, which holds back when too much of it
  // waits here.
  void SetFetch(int id) { fetch_id_ = id; }
  void Add(std::vector<uint8_t> data);
  void End();
  bool empty() const { return waiting_.empty(); }
  bool ended() const { return ended_; }

  base::WeakPtr<ArrivingBody> GetWeakPtr() { return weak_factory_.GetWeakPtr(); }

  // blink::WebNavigationBodyLoader:
  void SetDefersLoading(blink::WebLoaderFreezeMode mode) override;
  void StartLoadingBody(Client* client) override;
  BodyLoaderType GetType() const override { return BodyLoaderType::kNetwork; }

 private:
  // Not from within the host's call: the parser runs scripts.
  void PostPassOn();
  void PassOn();

  raw_ptr<Client> client_ = nullptr;
  std::deque<std::vector<uint8_t>> waiting_;
  bool ended_ = false;
  int64_t total_ = 0;
  int fetch_id_ = 0;
  bool deferred_ = false;
  bool posted_ = false;
  base::WeakPtrFactory<ArrivingBody> weak_factory_{this};
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_ARRIVING_BODY_H_
