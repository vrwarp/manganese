// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The engine's side of v8/include/manganese-stack.h.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_STACK_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_STACK_H_

namespace manganese {

// While one exists, calls stay on the stack they are on, however deep: for what
// has to be done within one task of the host's.
class StayOnStack {
 public:
  StayOnStack();
  StayOnStack(const StayOnStack&) = delete;
  StayOnStack& operator=(const StayOnStack&) = delete;
  ~StayOnStack();

 private:
  const int limit_;
};

// Whether the host lets the engine be suspended now.
bool CanSuspend();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_STACK_H_
