// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/session_history.h"

#include <emscripten/em_js.h>

#include <utility>

#include "third_party/blink/public/web/web_view.h"
#include "third_party/blink/renderer/core/exported/web_view_impl.h"
#include "third_party/blink/renderer/core/loader/history_item.h"

EM_JS(void, manganese_js_history, (int tab, int back, int forward), {
  const host = Module["host"];
  if (host["history"]) {
    host["history"](!!back, !!forward, tab);
  }
});

namespace manganese {

namespace {

constexpr int kMaxEntries = 50;

}  // namespace

FrameState::FrameState() = default;
FrameState::FrameState(const FrameState&) = default;
FrameState& FrameState::operator=(const FrameState&) = default;
FrameState::~FrameState() = default;

bool SessionHistory::LeavesDocument(int offset) const {
  const int target = index_ + offset;
  if (!offset || index_ < 0 || target < 0 ||
      target >= static_cast<int>(entries_.size())) {
    return false;
  }
  auto from = entries_[index_].find("");
  auto to = entries_[target].find("");
  return from != entries_[index_].end() && to != entries_[target].end() &&
         !from->second.item.IsNull() && !to->second.item.IsNull() &&
         from->second.item.DocumentSequenceNumber() !=
             to->second.item.DocumentSequenceNumber();
}

void SessionHistory::AddFrame(const std::string& key, HistoryFrame* frame) {
  frames_[key] = frame;
}

void SessionHistory::RemoveFrame(const std::string& key, HistoryFrame* frame) {
  auto it = frames_.find(key);
  if (it != frames_.end() && it->second == frame) {
    frames_.erase(it);
  }
}

void SessionHistory::Committed(const std::string& key,
                               const FrameState& state,
                               blink::WebHistoryCommitType type) {
  if (entries_.empty()) {
    entries_.emplace_back();
    index_ = 0;
  } else if (type == blink::kWebStandardCommit) {
    Entry entry = entries_[index_];
    entries_.resize(index_ + 1);
    entries_.push_back(std::move(entry));
    if (static_cast<int>(entries_.size()) > kMaxEntries) {
      entries_.erase(entries_.begin());
    }
    index_ = static_cast<int>(entries_.size()) - 1;
  }
  Entry& entry = entries_[index_];
  // A new document takes its frames with it.
  auto old = entry.find(key);
  if (type != blink::kWebBackForwardCommit && old != entry.end() &&
      !old->second.item.IsNull() && !state.item.IsNull() &&
      old->second.item.DocumentSequenceNumber() !=
          state.item.DocumentSequenceNumber()) {
    const std::string prefix = key + "/";
    std::erase_if(entry, [&](const auto& frame) {
      return frame.first.starts_with(prefix);
    });
  }
  entry[key] = state;
  Report();
}

const FrameState* SessionHistory::Current(const std::string& key) const {
  if (index_ < 0) {
    return nullptr;
  }
  auto it = entries_[index_].find(key);
  return it == entries_[index_].end() ? nullptr : &it->second;
}

void SessionHistory::Traverse(int offset) {
  const int target = index_ + offset;
  if (!offset || target < 0 || target >= static_cast<int>(entries_.size())) {
    return;
  }
  const Entry from = entries_[index_];
  const Entry to = entries_[target];
  index_ = target;
  Report();
  // Parents sort before their children.
  std::string replaced;
  bool any_replaced = false;
  for (const auto& [key, state] : to) {
    if (any_replaced && key.starts_with(replaced + "/")) {
      continue;  // Comes with its parent's new document.
    }
    auto before = from.find(key);
    if (before == from.end() || before->second.item.IsNull() ||
        state.item.IsNull() ||
        before->second.item.ItemSequenceNumber() ==
            state.item.ItemSequenceNumber()) {
      continue;
    }
    const bool same_document = before->second.item.DocumentSequenceNumber() ==
                               state.item.DocumentSequenceNumber();
    if (!same_document) {
      replaced = key;
      any_replaced = true;
    }
    auto frame = frames_.find(key);
    if (frame != frames_.end()) {
      frame->second->TraverseTo(state, same_document);
    }
  }
}

SessionHistory::Kept SessionHistory::Take() {
  return {std::exchange(entries_, {}), std::exchange(index_, -1)};
}

void SessionHistory::Restore(Kept kept) {
  entries_ = std::move(kept.entries);
  index_ = kept.index;
  Report();
  LoadCurrent();
}

void SessionHistory::LoadCurrent() {
  const FrameState* const state = Current("");
  auto frame = frames_.find("");
  if (state && frame != frames_.end()) {
    // Its frames come with it.
    frame->second->TraverseTo(FrameState(*state), /*same_document=*/false);
  }
}

void SessionHistory::Report() {
  const int length = static_cast<int>(entries_.size());
  if (view_) {
    static_cast<blink::WebViewImpl*>(view_.get())
        ->SetHistoryIndexAndLength(index_, length);
  }
  manganese_js_history(tab_, index_ > 0, index_ + 1 < length);
}

void SessionHistory::ReleaseLeftDocuments() {
  Release(entries_);
}

// static
void SessionHistory::Release(const std::vector<Entry>& entries) {
  for (const Entry& entry : entries) {
    for (const auto& [key, state] : entry) {
      if (!state.item.IsNull()) {
        static_cast<blink::HistoryItem*>(state.item)->ReleaseLeftDocument();
      }
    }
  }
}

}  // namespace manganese
