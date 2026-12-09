// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — plays games in emulator apps installed on the phone (Android app only).
// Switch games open in Citron and GameCube and Wii games in Dolphin. The game file stays in the phone's
// storage; SA LINK STATION keeps a link to it and passes that link to the emulator with read access.
(function (G) {
'use strict';
const S = G.SALINK, C = G.Capacitor, BUILD = G.SALINK_BUILD || {};
const native = BUILD.platform === 'android' && !!C && (typeof C.nativePromise === 'function' || !!(C.Plugins && C.Plugins.ExternalPlay));
const call = (method, options) => (typeof C.nativePromise === 'function'
  ? C.nativePromise('ExternalPlay', method, options || {})
  : C.Plugins.ExternalPlay[method](options || {}));
S.external = {
  native,
  pick: () => call('pickFiles'),
  launch: (uri, targets) => call('launch', { uri, targets }),
  open: (pkg) => call('open', { package: pkg }),
  async installed(packages) { try { return (await call('installed', { packages })).packages || []; } catch (e) { return []; } },
};
})(window);
