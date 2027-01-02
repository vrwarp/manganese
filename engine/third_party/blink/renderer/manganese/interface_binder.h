// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_INTERFACE_BINDER_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_INTERFACE_BINDER_H_

#include "base/functional/callback_forward.h"

namespace mojo {
class GenericPendingReceiver;
}

namespace manganese {

// Serves an interface if it is one of those it knows, and says whether it was. On
// the main thread.
using InterfaceBinder =
    base::RepeatingCallback<bool(mojo::GenericPendingReceiver&)>;

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_INTERFACE_BINDER_H_
