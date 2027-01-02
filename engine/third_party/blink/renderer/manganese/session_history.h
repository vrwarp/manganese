// Copyright 2026 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The joint session history of the page's frames, which a browser process would
// keep. Each entry holds the history item of every frame.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SESSION_HISTORY_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SESSION_HISTORY_H_

#include <map>
#include <string>
#include <string_view>
#include <vector>

#include "base/memory/raw_ptr.h"
#include "third_party/blink/public/web/web_history_commit_type.h"
#include "third_party/blink/public/web/web_history_item.h"
#include "third_party/blink/renderer/manganese/frame_policy.h"
#include "url/gurl.h"

namespace blink {
class WebView;
}

namespace manganese {

// One frame in one entry.
struct FrameState {
  FrameState();
  FrameState(const FrameState&);
  FrameState& operator=(const FrameState&);
  ~FrameState();

  GURL url;
  blink::WebHistoryItem item;
  NavigationSource source;
};

// A frame that history can take somewhere. Its key says where it is in the
// tree: "" for the top frame, and "/0/1" for the second child of the first.
class HistoryFrame {
 public:
  virtual void TraverseTo(const FrameState& state, bool same_document) = 0;
  // Has its history item say how far the page is scrolled, and what is typed.
  virtual void NoteState() = 0;

 protected:
  virtual ~HistoryFrame() = default;
};

class SessionHistory {
 public:
  explicit SessionHistory(int tab) : tab_(tab) {}
  int length() const { return static_cast<int>(entries_.size()); }

  void SetView(blink::WebView* view) { view_ = view; }
  void AddFrame(const std::string& key, HistoryFrame* frame);
  void RemoveFrame(const std::string& key, HistoryFrame* frame);

  // The frame at `key` has committed a navigation.
  void Committed(const std::string& key,
                 const FrameState& state,
                 blink::WebHistoryCommitType type);

  // What the current entry has for the frame at `key`, or null.
  const FrameState* Current(const std::string& key) const;

  // Goes back (negative) or forward by `offset` entries, if there are as many.
  void Traverse(int offset);
  // Whether that would take the top frame to another document.
  bool LeavesDocument(int offset) const;

  // Loads the current entry into the top frame, as going back to it would.
  void LoadCurrent();

  // All of it as text, with what was typed and how far each page was scrolled, and
  // back. For the host to keep. False, and nothing is changed, if it is not one.
  std::string Save();
  bool Restore(std::string_view saved);

  // Lets go of the documents that are no longer shown. What is in their forms
  // stays. For before a collection.
  void ReleaseLeftDocuments();

 private:
  using Entry = std::map<std::string, FrameState>;

 public:
  // What is left of a tab that is put away: see Tab::PutAway().
  struct Kept {
    void ReleaseLeftDocuments() { Release(entries); }

    std::vector<Entry> entries;
    int index = -1;
  };
  Kept Take();
  // Loads the page that was shown, where the user left it.
  void Restore(Kept kept);

 private:

  static void Release(const std::vector<Entry>& entries);
  void Report();

  const int tab_;
  std::vector<Entry> entries_;
  int index_ = -1;
  std::map<std::string, raw_ptr<HistoryFrame>> frames_;
  raw_ptr<blink::WebView> view_ = nullptr;
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SESSION_HISTORY_H_
