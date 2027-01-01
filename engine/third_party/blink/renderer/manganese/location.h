// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// navigator.geolocation, with what the host browser says of where it is.

#ifndef THIRD_PARTY_BLINK_RENDERER_MANGANESE_LOCATION_H_
#define THIRD_PARTY_BLINK_RENDERER_MANGANESE_LOCATION_H_

#include <string>

#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "third_party/blink/public/mojom/geolocation/geolocation_service.mojom-blink.h"

namespace manganese {

// For a document that asks as `origin` (site_permissions.h).
void BindLocation(
    const std::string& origin,
    mojo::PendingReceiver<blink::mojom::blink::GeolocationService> receiver);

}  // namespace manganese

#endif  // THIRD_PARTY_BLINK_RENDERER_MANGANESE_LOCATION_H_
