// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — physical gamepad mapping (USB / Bluetooth, standard layout)
// The mapping is RetroPad id -> gamepad button index. It is handed to EmulatorJS as its controls,
// and the built-in Genesis engine reads it directly, so one remap works everywhere.
(function (G) {
'use strict';
// position-based defaults (bottom button = RetroPad B, right = A, left = Y, top = X), like RetroArch
const DEFAULT_MAP = { 0: 0, 8: 1, 1: 2, 9: 3, 10: 4, 11: 5, 12: 6, 13: 7, 2: 8, 3: 9, 14: 10, 15: 11, 4: 12, 5: 13, 6: 14, 7: 15 };
const KEYS = { 0: 'x', 1: 's', 2: 'v', 3: 'enter', 4: 'up arrow', 5: 'down arrow', 6: 'left arrow', 7: 'right arrow', 8: 'z', 9: 'a', 10: 'q', 11: 'e', 12: 'tab', 13: 'r',
  16: 'h', 17: 'f', 18: 'g', 19: 't', 20: 'l', 21: 'j', 22: 'k', 23: 'i' };
const AXES = { 16: 'LEFT_STICK_X:+1', 17: 'LEFT_STICK_X:-1', 18: 'LEFT_STICK_Y:+1', 19: 'LEFT_STICK_Y:-1', 20: 'RIGHT_STICK_X:+1', 21: 'RIGHT_STICK_X:-1', 22: 'RIGHT_STICK_Y:+1', 23: 'RIGHT_STICK_Y:-1' };
const NAMES = ['Bottom face (A / ✕)', 'Right face (B / ○)', 'Left face (X / □)', 'Top face (Y / △)', 'Left bumper', 'Right bumper', 'Left trigger', 'Right trigger',
  'Back / Select', 'Start / Menu', 'Left stick click', 'Right stick click', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Home'];
const store = () => G.SALINK.store;
// On two-button Nintendo-style consoles (NES, Game Boy...) the bottom button is A, the one that jumps, and
// the right one B; the same as the Android app (consoles.js padProfile). A remap made under Controls wins.
function getMap(con) {
  const m = Object.assign({}, DEFAULT_MAP), S = G.SALINK;
  const prof = con && S.padProfile ? S.padProfile(con) : null;
  if (prof && prof.nesStyle) { m[8] = DEFAULT_MAP[0]; m[0] = DEFAULT_MAP[8]; }
  return Object.assign(m, store().get('padmap', {}));
}
function setButton(id, btn) { const m = store().get('padmap', {}); m[id] = btn; store().set('padmap', m); }
function resetMap() { store().set('padmap', {}); }
// EmulatorJS gives each controller the next free player as it connects; every player gets the same
// buttons (the keyboard only plays player 1), so a second pad plays player 2 and never player 1 as well
function ejsControls(con) {
  const m = getMap(con), out = {};
  for (let n = 0; n < 4; n++) {
    const c = {};
    for (let i = 0; i < 24; i++) c[i] = { value: n === 0 ? KEYS[i] || '' : '', value2: i >= 16 ? AXES[i] : (m[i] != null ? m[i] : '') };
    if (n === 0) { c[24] = { value: '1' }; c[25] = { value: '2' }; c[26] = { value: '3' }; c[27] = {}; c[28] = {}; c[29] = {}; }
    out[n] = c;
  }
  return out;
}
function pads() { try { return navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : []; } catch (e) { return []; } }
// wait for the next newly pressed button on any pad
function capture(ms = 6000) {
  return new Promise((res) => {
    const start = pads().map((p) => p.buttons.map((b) => b.pressed));
    const t0 = performance.now();
    const tick = () => {
      const ps = pads();
      for (let n = 0; n < ps.length; n++) for (let b = 0; b < ps[n].buttons.length; b++) {
        if (ps[n].buttons[b].pressed && !(start[n] && start[n][b])) { res(b); return; }
      }
      if (performance.now() - t0 > ms) { res(null); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
// read the first pad into RetroPad ids (used by the built-in Genesis engine)
function readRetroPad(con) {
  const p = pads()[0]; if (!p) return new Set();
  const m = getMap(con), out = new Set(), ax = p.axes || [];
  for (const id in m) { const b = p.buttons[m[id]]; if (b && b.pressed) out.add(+id); }
  if (ax[1] < -0.5) out.add(4); if (ax[1] > 0.5) out.add(5); if (ax[0] < -0.5) out.add(6); if (ax[0] > 0.5) out.add(7);
  return out;
}
G.SALINK = Object.assign(G.SALINK || {}, { gamepad: { DEFAULT_MAP, NAMES, getMap, setButton, resetMap, ejsControls, pads, capture, readRetroPad } });
})(typeof window !== 'undefined' ? window : globalThis);
