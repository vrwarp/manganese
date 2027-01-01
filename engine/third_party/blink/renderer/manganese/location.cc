// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "third_party/blink/renderer/manganese/location.h"

#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>

#include <cmath>
#include <map>
#include <memory>
#include <utility>

#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/time/time.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "services/device/public/mojom/geolocation.mojom-blink.h"
#include "services/device/public/mojom/geoposition.mojom-blink.h"
#include "third_party/blink/renderer/manganese/site_permissions.h"

// Starts (or changes the accuracy of) a watch, or ends it. The host reports with
// manganese_position().
EM_JS(void, manganese_js_location, (int id, int on, int high_accuracy), {
  const host = Module["host"];
  if (host && host["location"]) {
    host["location"](id, !!on, !!high_accuracy);
  }
});

namespace manganese {

namespace {

namespace mojom = blink::mojom::blink;

class Location;

std::map<int, Location*>& Locations() {
  static base::NoDestructor<std::map<int, Location*>> locations;
  return *locations;
}

class Location final : public device::mojom::blink::Geolocation {
 public:
  explicit Location(const std::string& origin) : origin_(origin) {
    static int next_id = 0;
    id_ = ++next_id;
    Locations()[id_] = this;
    // The user may take it back while a page watches.
    changes_ = ObserveSiteAnswers(base::BindRepeating(
        &Location::AnswerChanged, base::Unretained(this)));
  }
  ~Location() override {
    Locations().erase(id_);
    if (watching_) {
      manganese_js_location(id_, 0, 0);
    }
  }

  void Report(device::mojom::blink::GeopositionResultPtr result) {
    if (!SiteAllows(origin_, SitePermission::kLocation)) {
      return;
    }
    latest_ = std::move(result);
    fresh_ = true;
    Answer();
  }

  // device::mojom::blink::Geolocation:
  void SetHighAccuracyHint(bool high_accuracy) override {
    if (high_accuracy_ == high_accuracy) {
      return;
    }
    high_accuracy_ = high_accuracy;
    if (watching_) {
      manganese_js_location(id_, 1, high_accuracy_);
    }
  }
  void QueryNextPosition(QueryNextPositionCallback callback) override {
    if (waiting_) {
      std::move(waiting_).Run(Failure());  // Prohibited.
    }
    waiting_ = std::move(callback);
    if (!SiteAllows(origin_, SitePermission::kLocation)) {
      AnswerChanged();
      return;
    }
    if (!watching_) {
      watching_ = true;
      manganese_js_location(id_, 1, high_accuracy_);
    }
    Answer();
  }
  void QueryCachedPosition(QueryCachedPositionCallback callback) override {
    std::move(callback).Run(latest_ && latest_->is_position() ? latest_.Clone()
                                                              : Failure());
  }

 private:
  static device::mojom::blink::GeopositionResultPtr Failure() {
    return device::mojom::blink::GeopositionResult::NewError(
        device::mojom::blink::GeopositionError::New(
            device::mojom::blink::GeopositionErrorCode::kPositionUnavailable,
            "Position update is unavailable", ""));
  }

  void Answer() {
    if (waiting_ && fresh_) {
      fresh_ = false;
      std::move(waiting_).Run(latest_.Clone());
    }
  }

  void AnswerChanged() {
    if (SiteAllows(origin_, SitePermission::kLocation)) {
      return;
    }
    latest_ = nullptr;
    fresh_ = false;
    if (watching_) {
      watching_ = false;
      manganese_js_location(id_, 0, 0);
    }
    if (waiting_) {
      std::move(waiting_).Run(
          device::mojom::blink::GeopositionResult::NewError(
              device::mojom::blink::GeopositionError::New(
                  device::mojom::blink::GeopositionErrorCode::kPermissionDenied,
                  "User denied Geolocation", "")));
    }
  }

  const std::string origin_;
  int id_;
  bool high_accuracy_ = false;
  bool watching_ = false;
  device::mojom::blink::GeopositionResultPtr latest_;
  bool fresh_ = false;  // `latest_` has not been handed out.
  QueryNextPositionCallback waiting_;
  base::CallbackListSubscription changes_;
};

class LocationService final : public mojom::GeolocationService {
 public:
  explicit LocationService(const std::string& origin) : origin_(origin) {}

  void CreateGeolocation(
      mojo::PendingReceiver<device::mojom::blink::Geolocation> receiver,
      bool user_gesture,
      mojom::GeolocationAccuracy accuracy,
      CreateGeolocationCallback callback) override {
    AskForSite(origin_, SitePermission::kLocation,
               base::BindOnce(
                   [](const std::string& origin,
                      mojo::PendingReceiver<device::mojom::blink::Geolocation>
                          receiver,
                      CreateGeolocationCallback callback, bool allowed) {
                     if (allowed) {
                       mojo::MakeSelfOwnedReceiver(
                           std::make_unique<Location>(origin),
                           std::move(receiver));
                     }
                     std::move(callback).Run(
                         allowed ? mojom::PermissionStatus::GRANTED
                                 : mojom::PermissionStatus::DENIED);
                   },
                   origin_, std::move(receiver), std::move(callback)));
  }

 private:
  const std::string origin_;
};

}  // namespace

void BindLocation(
    const std::string& origin,
    mojo::PendingReceiver<mojom::GeolocationService> receiver) {
  mojo::MakeSelfOwnedReceiver(std::make_unique<LocationService>(origin),
                              std::move(receiver));
}

}  // namespace manganese

extern "C" {

// Where the host is, for the watch `id`; `error` instead of 0 if it cannot say,
// as GeolocationPositionError has them. What is not known is NaN. `time` is in
// milliseconds since 1970.
EMSCRIPTEN_KEEPALIVE void manganese_position(int id,
                                             int error,
                                             double latitude,
                                             double longitude,
                                             double accuracy,
                                             double altitude,
                                             double altitude_accuracy,
                                             double heading,
                                             double speed,
                                             double time) {
  using Result = device::mojom::blink::GeopositionResult;
  const auto it = manganese::Locations().find(id);
  if (it == manganese::Locations().end()) {
    return;
  }
  if (error) {
    // The user, or the system, may not let the host itself know.
    it->second->Report(
        Result::NewError(device::mojom::blink::GeopositionError::New(
            error == 1
                ? device::mojom::blink::GeopositionErrorCode::kPermissionDenied
                : device::mojom::blink::GeopositionErrorCode::
                      kPositionUnavailable,
            error == 1 ? "User denied Geolocation"
                       : "Position update is unavailable",
            "")));
    return;
  }
  auto position = device::mojom::blink::Geoposition::New();
  position->latitude = latitude;
  position->longitude = longitude;
  position->accuracy = accuracy;
  for (auto [known, field] :
       {std::pair(altitude, &position->altitude),
        std::pair(altitude_accuracy, &position->altitude_accuracy),
        std::pair(heading, &position->heading),
        std::pair(speed, &position->speed)}) {
    if (!std::isnan(known)) {
      *field = known;
    }
  }
  position->timestamp = base::Time::FromMillisecondsSinceUnixEpoch(time);
  it->second->Report(Result::NewPosition(std::move(position)));
}

}  // extern "C"
