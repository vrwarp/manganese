// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "base/base64.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/values.h"
#include "third_party/blink/public/common/page_state/page_state.h"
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

std::string SessionHistory::Save() {
  auto top = frames_.find("");
  if (top != frames_.end()) {
    top->second->NoteState();
  }
  base::ListValue entries;
  int index = index_;
  for (int i = 0; i < static_cast<int>(entries_.size()); ++i) {
    base::DictValue entry;
    for (const auto& [key, state] : entries_[i]) {
      // Whose the others are, and what they may do, would be lost.
      if (state.item.IsNull() || !state.url.SchemeIsHTTPOrHTTPS()) {
        continue;
      }
      base::DictValue frame;
      frame.Set("url", state.url.spec());
      frame.Set("referrer", state.source.referrer);
      frame.Set("state", base::Base64Encode(
                             static_cast<blink::HistoryItem*>(state.item)
                                 ->ToPageState()
                                 .ToEncodedData()));
      entry.Set(key.empty() ? "top" : key, std::move(frame));
    }
    if (entry.Find("top")) {
      entries.Append(std::move(entry));
    } else if (i <= index_) {
      --index;
    }
  }
  if (entries.empty() || index < 0) {
    return std::string();
  }
  return base::WriteJson(base::DictValue()
                             .Set("index", index)
                             .Set("entries", std::move(entries)))
      .value_or(std::string());
}

bool SessionHistory::Restore(std::string_view saved) {
  std::optional<base::DictValue> value =
      base::JSONReader::ReadDict(saved, base::JSON_PARSE_RFC);
  const base::ListValue* list = value ? value->FindList("entries") : nullptr;
  const int index = value ? value->FindInt("index").value_or(-1) : -1;
  if (!list || index < 0 || index >= static_cast<int>(list->size())) {
    return false;
  }
  std::vector<Entry> entries;
  for (const base::Value& one : *list) {
    if (!one.is_dict()) {
      return false;
    }
    Entry entry;
    for (const auto [key, frame] : one.GetDict()) {
      const base::DictValue* fields = frame.GetIfDict();
      const std::string* url = fields ? fields->FindString("url") : nullptr;
      const std::string* text = fields ? fields->FindString("state") : nullptr;
      const std::string* referrer =
          fields ? fields->FindString("referrer") : nullptr;
      std::string state;
      if (!url || !text || !base::Base64Decode(*text, &state)) {
        return false;
      }
      FrameState frame_state;
      frame_state.url = GURL(*url);
      frame_state.item = blink::WebHistoryItem(
          blink::PageState::CreateFromEncodedData(state));
      if (!frame_state.url.SchemeIsHTTPOrHTTPS() || frame_state.item.IsNull()) {
        return false;
      }
      frame_state.source.referrer = referrer ? *referrer : std::string();
      entry[key == "top" ? std::string() : key] = std::move(frame_state);
    }
    if (!entry.contains("")) {
      return false;
    }
    entries.push_back(std::move(entry));
  }
  entries_ = std::move(entries);
  index_ = index;
  Report();
  LoadCurrent();
  return true;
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
