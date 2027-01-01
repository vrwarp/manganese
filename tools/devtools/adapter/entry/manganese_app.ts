// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Entry point replacing entrypoints/devtools_app (and entrypoints/shell): the
// same startup, but registering only the panels that manganese ships.

// Must be first: redirects localStorage before anything reads it.
import './manganese_storage.js';
import './manganese_polyfills.js';
// Registers the CSS variables for the images.
import '../../Images/Images.js';
import '../../ui/dom_extension/dom_extension.js';
import '../../panels/elements/elements-meta.js';
import '../../panels/console/console-meta.js';
import '../../panels/sources/sources-meta.js';
import '../../panels/network/network-meta.js';
import '../../panels/application/application-meta.js';
import '../../panels/browser_debugger/browser_debugger-meta.js';
import '../../panels/changes/changes-meta.js';
import '../../panels/issues/issues-meta.js';
import '../../panels/mobile_throttling/mobile_throttling-meta.js';
import '../../panels/protocol_monitor/protocol_monitor-meta.js';
import '../../panels/settings/settings-meta.js';
import '../../panels/console_counters/console_counters-meta.js';
import '../inspector_main/inspector_main-meta.js';
import '../main/main-meta.js';
import '../../ui/legacy/components/perf_ui/perf_ui-meta.js';
import '../../ui/legacy/components/quick_open/quick_open-meta.js';
import '../../ui/legacy/components/source_frame/source_frame-meta.js';

import * as Root from '../../core/root/root.js';
import * as Main from '../main/main.js';

import {installLongPress, installManganeseHost} from './manganese_transport.js';

installManganeseHost();
installLongPress();

// @ts-expect-error Exposed for legacy layout tests
self.runtime = Root.Runtime.Runtime.instance({forceNew: true});
new Main.MainImpl.MainImpl({supportsEmulation: false});
