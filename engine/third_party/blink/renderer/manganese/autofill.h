// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_AUTOFILL_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_AUTOFILL_H_

#include <string>

namespace blink {
class LocalFrame;
}

// The host browser has the user's passwords and contacts, and offers them for
// fields of its own (shell/autofill.js). It is told what the page's focused
// field is for, and what it fills in there is put into the page's form here.
namespace manganese {

// What the focused field of `frame` is for: a token of HTML's autocomplete,
// "password" for a secret that is none of them, or "" if there is nothing to
// offer. The result lasts until the next call.
const char* AutofillKind(blink::LocalFrame* frame);

// One value the host browser filled in, as the token of its field. All that it
// filled at once are added, then committed.
void AddAutofillValue(const std::string& token, const std::string& value);
void CommitAutofill(blink::LocalFrame* frame);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_AUTOFILL_H_
