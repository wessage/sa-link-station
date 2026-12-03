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
  const have = await call('staged', { gameId: g.id }).catch(() => ({}));
  if (have && have.path) return have.path;
  const list = await entriesOf(blob, g.name);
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
