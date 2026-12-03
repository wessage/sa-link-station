// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK OS — the emulation engine built into the SA LINK STATION app for Android (android-src/salinkos).
// Consoles name their SA LINK OS emulator with `os: { core }` in consoles.js; this file says which of those
// emulators this copy of the app carries and starts games on them.
(function (G) {
'use strict';
const S = G.SALINK, C = G.Capacitor, BUILD = G.SALINK_BUILD || {};
const native = BUILD.platform === 'android' && !!C && typeof C.nativePromise === 'function';
const call = (method, options) => C.nativePromise('SaLinkOs', method, options || {});
let have = null;
const ready = native ? call('info').then((r) => { have = r || {}; return have; }).catch(() => { have = {}; return have; }) : Promise.resolve({});
// a game's system files, as the emulator expects to find them in its system folder
const b64 = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1] || '');
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});
S.salinkos = {
  native,
  ready: () => ready,
  /** Is this console's SA LINK OS emulator in this copy of the app (and can this phone run it)? */
  has(c) {
    if (!c || !c.os || !have || have.abi64 === false) return false;
    return (have.cores || []).some((x) => x.core === c.os.core);
  },
  name: (c) => 'SA LINK OS ' + c.name,
  b64,
  play: (opts) => call('play', opts),
  forget: (gameId) => call('forget', { gameId }).catch(() => {}),
  /** a game to start again after Android restarted the app (for All files access) */
  pending: () => (native ? call('pending').catch(() => ({})) : Promise.resolve({})),
  /** the last game if it didn't close properly, with the emulator's log */
  lastSession: () => (native ? call('lastSession').catch(() => ({})) : Promise.resolve({})),
  /** Asks the screen to run at a game's frame rate while it plays (0: back to normal), so a 120 or 144 Hz
   * screen doesn't draw every frame two or three times over and heat the device up. */
  frameRate: (hz) => { if (native) call('frameRate', { hz: hz || 0 }).catch(() => {}); },
};
})(window);
