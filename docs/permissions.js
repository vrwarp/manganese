// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// What the user has allowed each site to do, by origin and permission. Kept in
// this page's localStorage, as {origin: {name: 'allow'}}, for a page of site
// settings to list and change, and handed to the engine, which asks
// (site_permissions.h). So far there is one permission, 'popups'.

const KEY = 'manganese:permissions';

// `send` hands a message to the engine, once it takes them.
export function createPermissions(send) {
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      return saved && typeof saved === 'object' ? saved : {};
    } catch {
      return {};
    }
  }
  const tell = (origin, name, value) =>
      send('permission', { origin, name, allowed: value === 'allow' });

  return {
    list: load,
    get: (origin, name) => load()[origin]?.[name],
    // `value` is 'allow', or undefined to forget.
    set(origin, name, value) {
      const all = load();
      const site = { ...all[origin], [name]: value };
      if (value === undefined) delete site[name];
      if (Object.keys(site).length) all[origin] = site;
      else delete all[origin];
      try {
        localStorage.setItem(KEY, JSON.stringify(all));
      } catch (error) {
        console.warn(`The permission was not saved: ${error.message}`);
      }
      tell(origin, name, value);
    },
    // All of them, to an engine that has just started.
    sync() {
      for (const [origin, site] of Object.entries(load())) {
        for (const [name, value] of Object.entries(site)) {
          tell(origin, name, value);
        }
      }
    },
  };
}
