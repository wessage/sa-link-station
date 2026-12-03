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
// ---------- games the app keeps itself: copied into SA LINK OS's games folder the first time they play ----------
const SHEET = /\.(cue|gdi|m3u|ccd|toc)$/i;
// the files in a zip. The app packs disc games (a .cue with its tracks) into uncompressed zips, which are read
// in place without loading them into memory; compressed ones are unpacked in memory.
async function zipEntries(blob) {
  const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - 65557)).arrayBuffer());
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) { e = i; break; }
  if (e < 0) return null;
  const dv = new DataView(tail.buffer, tail.byteOffset);
  const count = dv.getUint16(e + 10, true), cdSize = dv.getUint32(e + 12, true), cdOff = dv.getUint32(e + 16, true);
  const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const out = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (cd.getUint32(p, true) !== 0x02014b50) return null;
    const method = cd.getUint16(p + 10, true), csize = cd.getUint32(p + 20, true);
    const nlen = cd.getUint16(p + 28, true), xlen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true), loff = cd.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    if (method !== 0) return null;
    const lh = new DataView(await blob.slice(loff, loff + 30).arrayBuffer());
    const start = loff + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    out.push({ name, blob: blob.slice(start, start + csize) });
  }
  return out;
}
async function entriesOf(blob, name) {
  if (/\.(zip|7z|rar)$/i.test(name || '')) {
    let list = /\.zip$/i.test(name) ? await zipEntries(blob).catch(() => null) : null;
    if (!list && S.unpack) {
      const u = await S.unpack(blob).catch(() => null);
      if (u) list = u.map((f) => ({ name: f.name, blob: new Blob([f.bytes]) }));
    }
    if (list && list.length) return list;
  }
  return [{ name: name || 'game.bin', blob }];
}
// the file the emulator opens: a disc sheet, else the console's own kind of file, else the biggest
function mainFile(list, exts) {
  const sheet = list.find((f) => SHEET.test(f.name));
  if (sheet) return sheet.name;
  const kinds = exts.filter((x) => !/^(zip|7z|rar)$/.test(x));
  const want = new RegExp('\\.(' + kinds.join('|') + ')$', 'i');
  return (list.find((f) => want.test(f.name)) || list.slice().sort((a, b) => b.blob.size - a.blob.size)[0]).name;
}
const clean = (n) => String(n).replace(/\\/g, '/').replace(/^\/+/, '');
const CHUNK = 2 << 20;
async function stage(g, c, blob, progress) {
  const done0 = await call('staged', { gameId: g.id }).catch(() => ({}));
  if (done0 && done0.path) return done0.path;
  let list = null;
  // the game screen unpacks .7z, .rar and compressed .zip games itself (without holding them in memory), so
  // those go across as they are; uncompressed zips (the app's own disc packs) are still read in place
  if (have && have.unpack && /\.(zip|7z|rar)$/i.test(g.name || '')) {
    if (/\.zip$/i.test(g.name)) list = await zipEntries(blob).catch(() => null);
    if (!list || !list.length) list = [{ name: clean(g.name).split('/').pop(), blob }];
  } else list = await entriesOf(blob, g.name);
  const total = list.reduce((n, f) => n + f.blob.size, 0) || 1;
  let done = 0;
  for (const f of list) {
    const name = clean(f.name);
    if (!f.blob.size) { await call('stageChunk', { gameId: g.id, name, offset: 0, data: '' }); continue; }
    for (let o = 0; o < f.blob.size; o += CHUNK) {
      await call('stageChunk', { gameId: g.id, name, offset: o, data: await b64(f.blob.slice(o, o + CHUNK)) });
      done += Math.min(CHUNK, f.blob.size - o);
      if (progress) progress(done / total, total);
    }
  }
  return (await call('stageDone', { gameId: g.id, main: clean(mainFile(list, c.ext)) })).path;
}
// system files (BIOS) from Setup: only the ones that changed since the last game go across, in small pieces
async function putSystem(list) {
  if (!list.length) return;
  const need = new Set(((await call('systemNeeds', { files: list.map((x) => ({ path: x.path, stamp: x.stamp })) })) || {}).need || []);
  for (const x of list) {
    if (!need.has(x.path)) continue;
    const size = x.blob.size;
    try {
      if (!size) { await call('systemChunk', { path: x.path, stamp: x.stamp, offset: 0, data: '', last: true }); continue; }
      for (let o = 0; o < size; o += CHUNK) {
        await call('systemChunk', { path: x.path, stamp: x.stamp, offset: o, data: await b64(x.blob.slice(o, o + CHUNK)), last: o + CHUNK >= size });
      }
    } catch (e) {
      if (e && /copy the system files/.test(e.message || '')) throw e; // the phone couldn't write it
      // a file the browser can't read any more: the emulator runs without it, as before
    }
  }
}
const hasCore = (core) => !!(have && (have.cores || []).some((x) => x.core === core));
// The game screen runs in its own process with its own storage, so the page updates this app downloads
// (kept by its service worker in salink-app-<version>) don't reach it by themselves. Before a game starts,
// hand it the updated pages, scripts and styles (SaLinkOsPlugin.webFiles); it uses them while they're
// newer than the app. Nothing to do when they're already there.
async function syncGameScreen() {
  if (!native || !('serviceWorker' in navigator) || !self.caches) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sw = reg && (reg.active || reg.waiting);
    const v = sw ? Number(new URL(sw.scriptURL).searchParams.get('v')) || 0 : 0;
    if (v === S.store.get('osWebV', 0)) return;
    const files = {};
    if (v) {
      const c = await caches.open('salink-app-' + v), root = new URL('./', location.href).href;
      for (const req of await c.keys()) {
        if (!req.url.startsWith(root)) continue;
        const p = decodeURIComponent(req.url.slice(root.length).split('?')[0]);
        if (!/\.(html|js|css|json)$/.test(p) || /^(ejs|free|fonts)\//.test(p)) continue;
        const r = await c.match(req); if (r) files[p] = await r.text();
      }
    }
    await call('webFiles', { version: v, files });
    S.store.set('osWebV', v);
  } catch (e) { /* an older app, or no update: the game screen keeps its built-in pages */ }
}
S.salinkos = {
  native,
  ready: () => ready,
  /** Is this console's SA LINK OS emulator in this copy of the app (and can this phone run it)? */
  has(c) {
    if (!c || !c.os || !have || have.abi64 === false) return false;
    return hasCore(c.os.core) || !!(c.os.alt && hasCore(c.os.alt.core));
  },
  hasCore,
  /** Which emulator core plays this game: the game's own choice, else the console's own; the backup core
   * takes the files the main one can't open (NES: .fds and .unf on FCEUmm) and stands in when the main
   * one isn't in this copy of the app. */
  coreFor(c, g) {
    const alt = c.os.alt;
    // a game sent to the backup core by an older version of our own core tries ours again
    if (g && g.osCore && hasCore(g.osCore) && !(c.os.own && alt && g.osCore === alt.core && (g.osCoreGen || 0) < (c.os.gen || 0))) return g.osCore;
    const ext = ((g && g.name) || '').toLowerCase().split('.').pop();
    if (alt && alt.ext && alt.ext.includes(ext) && hasCore(alt.core)) return alt.core;
    if (hasCore(c.os.core) || !alt) return c.os.core;
    return alt.core;
  },
  name: (c) => 'SA LINK OS ' + c.name,
  /** Can this copy of the app do it? 'unpack': .zip/.7z/.rar games; 'systemFiles': BIOS sent with putSystem;
   * 'vulkan': emulators may draw with Vulkan on this phone */
  can: (what) => !!(have && have[what]),
  b64,
  putSystem,
  play: async (opts) => { await syncGameScreen(); return call('play', opts); },
  stage,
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
