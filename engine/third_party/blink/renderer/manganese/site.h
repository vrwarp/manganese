// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_SITE_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_SITE_H_

#include <string>

#include "base/memory/scoped_refptr.h"

namespace blink {
class ExecutionContext;
class SecurityOrigin;
}  // namespace blink

namespace manganese {

// Whose something is: what a site keeps, and who may see it. The engine's own
// knowledge of a document, which nothing that a page says can change. A service
// worker has one too, and may run when none of its site's pages is open.
struct Site {
  // `context` is a page's, or that of a worker that it started.
  static Site Of(blink::ExecutionContext* context);

  Site();
  Site(const Site&);
  Site& operator=(const Site&);
  ~Site();

  scoped_refptr<const blink::SecurityOrigin> origin;
  // For a frame within another site's page, which then has things of its own.
  std::string partition;
  // Whom the user is asked about when it wants a permission.
  std::string asking;
};

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_SITE_H_
