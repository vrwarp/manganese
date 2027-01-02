// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Chromium's caches give back what they hold when a browser process tells them that
// memory is short. Here there is none to tell them, and less memory than anywhere.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_MEMORY_PRESSURE_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_MEMORY_PRESSURE_H_

#include <optional>

#include "base/time/time.h"

namespace manganese {

// To be called once, before any cache is made.
void ListenForMemoryConsumers();

// A tab has closed: most of what caches hold may be of use to nobody now.
void NoteTabClosed();

// Whether it is time for the following: a second after a tab has closed, when much
// more memory is used than after the last time, or after a while when somewhat more.
bool ShouldReleaseMemory();
// The same for when nothing has happened for a while, and nobody has to wait.
bool ShouldReleaseMemoryWhenIdle();

// How long a tab may be out of sight before its page is given up, if at all. To be
// asked between tasks; seldom answers, as it looks at all of the memory.
std::optional<base::TimeDelta> WhenToPutTabsAway();

// Has all caches give back what can be made or fetched again, and collects
// garbage. On the main thread, between tasks: nothing may be on the stack.
void ReleaseMemory();

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_MEMORY_PRESSURE_H_
