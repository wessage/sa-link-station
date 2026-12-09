// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — background and theme. Loaded on every page before the page script.
// Settings live in localStorage ('look'); an uploaded wallpaper lives in IndexedDB (files store, key 'look/wallpaper').
(function (G) {
'use strict';
const THEMES = {
  teal: { name: 'Teal wall', bg: '#1d6463', wall: '#1d6463', panel: 'rgba(8,32,32,.55)', sheet: '#123f3f' },
  arcade: { name: 'Arcade night', bg: 'radial-gradient(ellipse at 30% 10%,#3b2a6b,#140f26 70%)', wall: '#1b1431', panel: 'rgba(10,6,24,.6)', sheet: '#1f1838' },
  sunset: { name: 'Sunset', bg: 'linear-gradient(160deg,#ff8a5c 0%,#c4466f 45%,#3b1f4a 100%)', wall: '#7a2f55', panel: 'rgba(40,10,30,.5)', sheet: '#4a1f3c' },
  ocean: { name: 'Ocean', bg: 'linear-gradient(180deg,#2a6fb0 0%,#174a7c 55%,#0d2a4a 100%)', wall: '#174a7c', panel: 'rgba(5,20,40,.55)', sheet: '#12345a' },
  forest: { name: 'Forest', bg: 'linear-gradient(170deg,#4f8a3c,#24502c 60%,#11301b)', wall: '#2b5a33', panel: 'rgba(8,26,12,.55)', sheet: '#1d3f24' },
  graphite: { name: 'Graphite', bg: '#24272d', wall: '#24272d', panel: 'rgba(0,0,0,.35)', sheet: '#2e3239' },
};
const DEFAULT = { theme: 'teal', blur: 0, dim: 0.25, cards: 0, wallpaper: false };
const get = () => Object.assign({}, DEFAULT, G.SALINK.store.get('look', {}));
const set = (l) => { G.SALINK.store.set('look', l); apply(); };
let wallUrl = null;
function layer(id, z) {
  let e = document.getElementById(id);
  if (!e) { e = document.createElement('div'); e.id = id; e.setAttribute('aria-hidden', 'true'); e.style.cssText = `position:fixed;inset:-40px;z-index:${z};pointer-events:none;transition:filter .2s`; document.body.prepend(e); }
  return e;
}
async function apply() {
  const l = get(), t = THEMES[l.theme] || THEMES.teal, r = document.documentElement.style;
  r.setProperty('--wall', t.wall); r.setProperty('--panel', t.panel); r.setProperty('--sheet', t.sheet);
  r.setProperty('--cards', String(l.cards)); r.setProperty('--cards-pct', Math.round(l.cards * 100) + '%');
  document.body.style.background = t.wall;
  const bg = layer('bgLayer', -3), dim = layer('bgDim', -2);
  let img = null;
  if (l.wallpaper) {
    if (!wallUrl) { try { const rec = await G.SALINK.DB.get('files', 'look/wallpaper'); if (rec && rec.blob) wallUrl = URL.createObjectURL(rec.blob); } catch (e) { wallUrl = null; } }
    img = wallUrl;
  }
  bg.style.background = img ? `center / cover no-repeat url("${img}")` : t.bg;
  bg.style.filter = l.blur ? `blur(${l.blur}px)` : '';
  dim.style.background = `rgba(0,0,0,${l.dim})`;
  document.documentElement.classList.toggle('has-wallpaper', !!img);
}
async function setWallpaper(file) {
  if (file) {
    await G.SALINK.DB.put('files', { key: 'look/wallpaper', console: '_look', name: file.name, blob: file, size: file.size, added: Date.now() });
    if (wallUrl) URL.revokeObjectURL(wallUrl); wallUrl = null;
  }
  const l = get(); l.wallpaper = !!file; set(l);
}
G.SALINK = Object.assign(G.SALINK || {}, { look: { THEMES, get, set, apply, setWallpaper } });
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply); else apply();
})(typeof window !== 'undefined' ? window : globalThis);
