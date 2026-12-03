// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — interface plugins
// Built-in plugins are part of the app. Plugins people load are either JSON (declarative: colours, banner,
// sounds, FPS meter) or JavaScript. JavaScript plugins run inside a sandboxed iframe with no access to the
// app's storage, in a worker where possible, and talk to the app only through the small message API below.
// A plugin that throws, sends bad data or stops answering is switched off with a note; the app keeps going.
(function (G) {
'use strict';
const VAR_OK = new Set(['--wall', '--sun', '--coral', '--mint', '--ink', '--dim', '--panel', '--sheet', '--radius', '--cards']);
const VALUE_OK = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\)|\d{1,3}(\.\d+)?(px|%|rem)?)$/i;
const BUILTIN = [
  { id: 'sounds', name: 'Button sounds', about: 'Soft clicks when you tap menus and controller buttons.', builtin: true },
  { id: 'fps', name: 'FPS meter', about: 'Shows frames per second in the corner while you play.', builtin: true },
  { id: 'banner', name: 'Welcome banner', about: 'Shows a message of your choice at the top of the shelf.', builtin: true, config: { text: 'Welcome to SA LINK STATION' } },
  { id: 'bigtext', name: 'Bigger text', about: 'Makes menus and labels about 12% larger.', builtin: true },
  { id: 'square', name: 'Square cards', about: 'Sharper corners on cards and buttons.', builtin: true },
];
const S = () => G.SALINK.store;
const state = () => Object.assign({ enabled: {}, config: {}, user: [], errors: {} }, S().get('plugins', {}));
const save = (st) => S().set('plugins', st);
const listeners = [];
let ctx = { page: 'home' }, frames = new Map();

// ---------- sounds ----------
let actx = null;
function sound(name) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const tone = { click: [880, 0.03], blip: [1320, 0.05], coin: [1560, 0.09], jump: [520, 0.12] }[name] || [880, 0.03];
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = 'square'; o.frequency.value = tone[0];
    if (name === 'jump') o.frequency.exponentialRampToValueAtTime(1040, actx.currentTime + tone[1]);
    g.gain.value = 0.05; g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + tone[1]);
    o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + tone[1] + 0.02);
  } catch (e) { /* audio not available */ }
}
// ---------- what plugins may change ----------
function setVars(vars, owner) {
  if (!vars || typeof vars !== 'object') return;
  for (const [k, v] of Object.entries(vars)) {
    if (VAR_OK.has(k) && typeof v === 'string' && VALUE_OK.test(v.trim())) document.documentElement.style.setProperty(k, v.trim());
    else console.warn(`plugin ${owner}: ignored ${k}`);
  }
}
function banner(text) {
  let b = document.getElementById('pluginBanner');
  if (!text) { if (b) b.remove(); return; }
  if (ctx.page !== 'home') return;
  if (!b) { b = document.createElement('div'); b.id = 'pluginBanner'; b.className = 'pbanner'; (document.querySelector('.home') || document.body).prepend(b); }
  b.textContent = String(text).slice(0, 160);
}
function overlay(text) {
  let o = document.getElementById('pluginOverlay');
  if (!text) { if (o) o.remove(); return; }
  if (!o) { o = document.createElement('div'); o.id = 'pluginOverlay'; o.className = 'poverlay'; (document.getElementById('screen') || document.body).append(o); }
  o.textContent = String(text).slice(0, 80);
}
function toast(text) { if (G.SALINK.toast) G.SALINK.toast(String(text).slice(0, 120)); }

// ---------- built-in plugins ----------
let fpsRaf = 0;
function startBuiltin(id, st) {
  const cfg = st.config[id] || (BUILTIN.find((b) => b.id === id) || {}).config || {};
  if (id === 'sounds') { document.addEventListener('click', clickSound, true); }
  if (id === 'fps' && ctx.page === 'play') {
    let n = 0, t0 = performance.now();
    const loop = (t) => { n++; if (t - t0 >= 500) { overlay(`${Math.round(n * 1000 / (t - t0))} FPS`); n = 0; t0 = t; } fpsRaf = requestAnimationFrame(loop); };
    fpsRaf = requestAnimationFrame(loop);
  }
  if (id === 'banner') banner(cfg.text || 'Welcome to SA LINK STATION');
  if (id === 'bigtext') document.documentElement.style.fontSize = '112%';
  if (id === 'square') document.documentElement.classList.add('square');
}
function stopBuiltin(id) {
  if (id === 'sounds') document.removeEventListener('click', clickSound, true);
  if (id === 'fps') { cancelAnimationFrame(fpsRaf); overlay(''); }
  if (id === 'banner') banner('');
  if (id === 'bigtext') document.documentElement.style.fontSize = '';
  if (id === 'square') document.documentElement.classList.remove('square');
}
function clickSound(e) { if (e.target.closest && e.target.closest('button,a,.cart,.fcart')) sound('click'); }

// ---------- JSON plugins ----------
function startJson(p) {
  let d;
  try { d = JSON.parse(p.source); } catch (e) { fail(p.id, 'This JSON file has a mistake: ' + e.message); return; }
  if (d.vars) setVars(d.vars, p.id);
  if (d.banner) banner(d.banner);
  if (d.sounds) document.addEventListener('click', clickSound, true);
}

// ---------- JavaScript plugins in a sandbox ----------
const SHIM = `
const handlers = {};
const send = (type, data) => postMessage({ type, data });
self.salink = {
  on(name, fn) { (handlers[name] = handlers[name] || []).push(fn); },
  setVars(v) { send('vars', v); }, banner(t) { send('banner', String(t)); }, toast(t) { send('toast', String(t)); },
  sound(n) { send('sound', String(n)); }, overlay(t) { send('overlay', String(t)); },
};
onmessage = (e) => {
  const m = e.data || {};
  if (m.type === 'ping') { postMessage({ type: 'pong' }); return; }
  if (m.type === 'event') for (const fn of handlers[m.name] || []) { try { fn(m.data); } catch (err) { send('error', String(err && err.message || err)); } }
};
`;
const js = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
const BOOT = (code) => `<!DOCTYPE html><script>
const code = ${js(SHIM)} + "\\n;" + ${js(code)};
let w = null;
try { w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))); }
catch (e) { w = null; }
if (w) {
  w.onmessage = (e) => parent.postMessage({ salinkPlugin: true, ...e.data }, '*');
  w.onerror = (e) => { parent.postMessage({ salinkPlugin: true, type: 'error', data: e.message || 'error' }, '*'); e.preventDefault(); };
  onmessage = (e) => w.postMessage(e.data);
} else {
  const handlers = {}; const send = (type, data) => parent.postMessage({ salinkPlugin: true, type, data }, '*');
  self.salink = { on(n, f) { (handlers[n] = handlers[n] || []).push(f); }, setVars(v) { send('vars', v); }, banner(t) { send('banner', String(t)); },
    toast(t) { send('toast', String(t)); }, sound(n) { send('sound', String(n)); }, overlay(t) { send('overlay', String(t)); } };
  onerror = (m) => { send('error', String(m)); return true; };
  onmessage = (e) => { const m = e.data || {}; if (m.type === 'ping') { send('pong'); return; } if (m.type === 'event') for (const f of handlers[m.name] || []) { try { f(m.data); } catch (err) { send('error', String(err.message || err)); } } };
  try { (0, eval)(${js(code)}); } catch (err) { send('error', String(err.message || err)); }
}
<\/script>`;
function startJs(p) {
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-scripts');
  f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
  f.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
  f.srcdoc = BOOT(p.source);
  const rec = { frame: f, last: performance.now(), id: p.id };
  frames.set(p.id, rec);
  f.addEventListener('load', () => { send(p.id, { type: 'event', name: 'page', data: ctx }); });
  document.body.append(f);
}
function send(id, msg) { const r = frames.get(id); if (r && r.frame.contentWindow) { try { r.frame.contentWindow.postMessage(msg, '*'); } catch (e) { /* gone */ } } }
addEventListener('message', (e) => {
  const m = e.data; if (!m || !m.salinkPlugin) return;
  let rec = null; for (const r of frames.values()) if (r.frame.contentWindow === e.source) rec = r;
  if (!rec) return;
  rec.last = performance.now();
  switch (m.type) {
    case 'vars': setVars(m.data, rec.id); break;
    case 'banner': banner(m.data); break;
    case 'toast': toast(m.data); break;
    case 'sound': sound(m.data); break;
    case 'overlay': overlay(m.data); break;
    case 'error': fail(rec.id, 'Stopped because of an error: ' + String(m.data).slice(0, 160)); break;
  }
});
// watchdog: a plugin that stops answering is removed
setInterval(() => {
  const now = performance.now();
  for (const r of frames.values()) {
    if (now - r.last > 9000) fail(r.id, 'Stopped because it stopped responding.');
    else send(r.id, { type: 'ping' });
  }
}, 3000);
function fail(id, why) {
  const st = state(); st.enabled[id] = false; st.errors[id] = why; save(st);
  stopOne(id);
  toast(`A plugin was switched off. ${why}`);
  for (const fn of listeners) try { fn(); } catch (e) { /* ignore */ }
}
function stopOne(id) {
  const r = frames.get(id); if (r) { r.frame.remove(); frames.delete(id); }
  if (BUILTIN.some((b) => b.id === id)) stopBuiltin(id);
}
function startOne(id) {
  const st = state();
  try {
    if (BUILTIN.some((b) => b.id === id)) startBuiltin(id, st);
    else {
      const p = st.user.find((u) => u.id === id); if (!p) return;
      if (p.kind === 'json') startJson(p); else startJs(p);
    }
  } catch (e) { fail(id, 'Stopped because of an error: ' + e.message); }
}
function startAll() { const st = state(); for (const id in st.enabled) if (st.enabled[id]) startOne(id); }
function setEnabled(id, on) {
  const st = state(); st.enabled[id] = on; if (on) delete st.errors[id]; save(st);
  if (on) startOne(id); else { stopOne(id); if (!BUILTIN.some((b) => b.id === id)) location.reload(); }
}
function configure(id, cfg) { const st = state(); st.config[id] = Object.assign({}, st.config[id], cfg); save(st); if (st.enabled[id]) { stopOne(id); startOne(id); } }
async function load(file) {
  if (file.size > 200 * 1024) throw new Error('Plugin files can be up to 200 KB.');
  const source = await file.text(), kind = /\.json$/i.test(file.name) ? 'json' : 'js';
  let name = file.name.replace(/\.(json|js)$/i, ''), about = kind === 'json' ? 'Theme and layout plugin' : 'Script plugin';
  if (kind === 'json') { const d = JSON.parse(source); name = String(d.name || name).slice(0, 60); about = String(d.description || about).slice(0, 140); }
  else { const m = source.match(/@name\s+(.+)/); if (m) name = m[1].trim().slice(0, 60); const a = source.match(/@description\s+(.+)/); if (a) about = a[1].trim().slice(0, 140); }
  const st = state(), id = 'u' + Date.now().toString(36);
  st.user.push({ id, name, about, kind, source }); st.enabled[id] = true; save(st);
  startOne(id);
  return id;
}
function remove(id) { const st = state(); st.user = st.user.filter((u) => u.id !== id); delete st.enabled[id]; delete st.errors[id]; save(st); stopOne(id); location.reload(); }
function emit(name, data) {
  if (name === 'page') ctx = Object.assign({}, data);
  if (name === 'press' && state().enabled.sounds) sound('blip');
  for (const id of frames.keys()) send(id, { type: 'event', name, data });
}
function list() { const st = state(); return [...BUILTIN, ...st.user].map((p) => ({ ...p, on: !!st.enabled[p.id], error: st.errors[p.id] || '', config: st.config[p.id] || p.config })); }
G.SALINK = Object.assign(G.SALINK || {}, { plugins: { list, setEnabled, configure, load, remove, emit, startAll, sound, onChange: (fn) => listeners.push(fn) } });
})(typeof window !== 'undefined' ? window : globalThis);
