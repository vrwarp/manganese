// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Where this device is, for the sites that the user lets know (location.cc). The
// host browser asks the user too, once, on behalf of this page.

export function createLocation(send) {
  const watches = new Map();  // From the engine's ids to the browser's.

  function stop(id) {
    if (!watches.has(id)) return;
    navigator.geolocation.clearWatch(watches.get(id));
    watches.delete(id);
  }

  return {
    handle({ id, on, high }) {
      stop(id);
      if (!on) return;
      if (!navigator.geolocation) {
        send('position', { id, error: 2 });
        return;
      }
      watches.set(id, navigator.geolocation.watchPosition(
          ({ coords, timestamp }) => send('position', {
            id, error: 0, time: timestamp,
            latitude: coords.latitude, longitude: coords.longitude,
            accuracy: coords.accuracy, altitude: coords.altitude ?? NaN,
            altitudeAccuracy: coords.altitudeAccuracy ?? NaN,
            heading: coords.heading ?? NaN, speed: coords.speed ?? NaN,
          }),
          ({ code }) => send('position', { id, error: code }),
          { enableHighAccuracy: high }));
    },
  };
}
