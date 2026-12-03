// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — storage: games, system files (BIOS/firmware), save states, settings
(function (G) {
'use strict';
const mem = { games: new Map(), files: new Map(), saves: new Map() };
let dbp = null;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((res) => {
    try {
      const r = indexedDB.open('salink', 1);
      // a later version adds stores; it never deletes one, so games and saves carry over every update
      r.onupgradeneeded = () => {
        const d = r.result, has = (n) => d.objectStoreNames.contains(n);
        if (!has('games')) d.createObjectStore('games', { keyPath: 'id' });
        if (!has('files')) d.createObjectStore('files', { keyPath: 'key' });
        if (!has('saves')) d.createObjectStore('saves');
      };
      r.onsuccess = () => {
        // ask the browser not to clear games and saves when the device runs low on space
        try { if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then((p) => p || navigator.storage.persist()).catch(() => {}); } catch (e) { /* not offered */ }
        res(r.result);
      };
      r.onerror = () => res(null);
      r.onblocked = () => res(null);
    } catch (e) { res(null); }
  });
  return dbp;
}
async function run(st, mode, fn, memFn) {
  const d = await open();
  if (!d) return memFn(mem[st]);
  return new Promise((res) => {
    try {
      const t = d.transaction(st, mode), req = fn(t.objectStore(st));
      t.oncomplete = () => res(req ? req.result : undefined);
      t.onerror = t.onabort = () => res(memFn(mem[st]));
    } catch (e) { res(memFn(mem[st])); }
  });
}
const keyOf = (st, v) => st === 'games' ? v.id : v.key;
const DB = {
  get: (st, k) => run(st, 'readonly', (s) => s.get(k), (m) => m.get(k)),
  put: (st, v, k) => run(st, 'readwrite', (s) => (k === undefined ? s.put(v) : s.put(v, k)), (m) => { m.set(k === undefined ? keyOf(st, v) : k, v); }),
  del: (st, k) => run(st, 'readwrite', (s) => s.delete(k), (m) => { m.delete(k); }),
  all: (st) => run(st, 'readonly', (s) => s.getAll(), (m) => Array.from(m.values())),
};
const store = {
  get(k, d) { try { const v = localStorage.getItem('salink:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('salink:' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
};
const DEFAULTS = { size: 'M', spacing: 'tight', haptics: 'on', volume: 0.8, opacity: 0.85 };
const settings = () => Object.assign({}, DEFAULTS, store.get('settings', {}));
const saveSettings = (s) => store.set('settings', s);

// stored zip (no compression) so several system files can travel as one archive
const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = f.bytes, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034B50, true); h.setUint16(4, 20, true); h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014B50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054B50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
// read one file out of a zip (stored or deflated)
async function unzipAll(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054B50) { eocd = i; break; }
  if (eocd < 0) return null;
  const count = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let i = 0; i < count; i++) {
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    out.push({ method: dv.getUint16(p + 10, true), csize: dv.getUint32(p + 20, true), size: dv.getUint32(p + 24, true),
      name: new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl)), off: dv.getUint32(p + 42, true) });
    p += 46 + nl + xl + cl;
  }
  return {
    entries: out.filter((e) => !e.name.endsWith('/')),
    async read(e) {
      const lo = e.off, start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      const data = buf.subarray(start, start + e.csize);
      if (e.method === 0) return data.slice();
      if (e.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('Can’t open this zip here. Unzip it first.');
      const ab = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
      return new Uint8Array(ab);
    },
  };
}
const hash = (bytes, salt) => {
  let h = 0x811C9DC5 ^ bytes.length;
  const step = Math.max(1, Math.floor(bytes.length / 65536));
  for (let i = 0; i < bytes.length; i += step) { h ^= bytes[i]; h = Math.imul(h, 0x01000193); }
  return (salt || '') + (h >>> 0).toString(36) + bytes.length.toString(36);
};
const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(t).toLocaleDateString();
};
const sizeText = (n) => n >= 1048576 ? (n / 1048576).toFixed(n >= 104857600 ? 0 : 1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
// per-game progress: last played, total play time, autosave time. Kept small so the home page can read it at once.
const stats = {
  all: () => store.get('stats', {}),
  get: (id) => store.get('stats', {})[id] || null,
  update(id, patch) { const all = store.get('stats', {}); all[id] = Object.assign({}, all[id], patch); store.set('stats', all); return all[id]; },
  remove(id) { const all = store.get('stats', {}); delete all[id]; store.set('stats', all); },
};
const playtime = (ms) => {
  const m = Math.round((ms || 0) / 60000);
  if (m < 1) return 'under a minute';
  if (m < 60) return m + ' min';
  return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
};
G.SALINK = Object.assign(G.SALINK || {}, { DB, store, settings, saveSettings, zipStore, unzipAll, hash, ago, sizeText, stats, playtime });
})(typeof window !== 'undefined' ? window : globalThis);
