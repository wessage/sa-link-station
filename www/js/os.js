// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK OS — the page laid over a game playing on the built-in emulation engine (Android app).
// The game itself is drawn underneath by android-src/salinkos/SaLinkOsActivity.java; this page is the
// touch controller, the menu and the messages. `SaLinkOs` is the activity's bridge.
(function () {
'use strict';
const B = window.SaLinkOs;
const $ = (s) => document.querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
if (!B) { document.body.textContent = 'SA LINK OS runs inside the SA LINK STATION app for Android.'; return; }

// this page has its own storage: start it with the controller layout, sizes and button choices from the app
try { const p = JSON.parse(B.prefs() || '{}'); for (const k in p) localStorage.setItem(k, p[k]); } catch (e) { /* keep defaults */ }

const S = window.SALINK, { store, settings, Controller, consoleById, OVERLAY_MQ } = S;
const info = JSON.parse(B.info() || '{}');
const con = consoleById(info.console) || S.CONSOLES[0];
let aspect = info.aspect || con.aspect || 4 / 3;
document.title = `${info.title} – ${info.engine}`;
$('#otitle').textContent = info.title || '';
$('#mTitle').textContent = info.title || '';
$('#mEngine').textContent = info.engine || 'SA LINK OS';

let toastT = 0;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

// ---------- where the game goes ----------
// sideways: the game fills the screen and the controls float over its edges;
// upright: the game sits at the top and the controller fills the space below
function layout() {
  const W = innerWidth, H = innerHeight, land = matchMedia(OVERLAY_MQ).matches || W > H;
  document.body.classList.toggle('portrait', !land);
  const g = $('#game'), pad = $('#pad');
  let x = 0, y = 0, w = W, h = H;
  if (!land) {
    const bar = $('#obar').getBoundingClientRect();
    y = bar.bottom + 6; h = Math.min(W / aspect, H * 0.52);
    pad.classList.add('below'); pad.style.setProperty('--padtop', (y + h + 6) + 'px');
  } else pad.classList.remove('below');
  Object.assign(g.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
  const d = devicePixelRatio || 1;
  B.rect(x * d, y * d, w * d, h * d);
}
addEventListener('resize', () => requestAnimationFrame(layout));

// ---------- touch controller ----------
// a button can press something else in this game (set in the app's layout editor), e.g. A presses Up
const remap = (info.gameId && store.get('btnmap:' + info.gameId, null)) || {};
const held = new Map(), sent = new Map();
const targetsOf = (s) => (remap[s] && remap[s].length ? remap[s] : [s]);
function sendInput(s, v) {
  held.set(s, v);
  for (const t of targetsOf(s)) {
    let val = 0;
    for (const [src, hv] of held) if (hv && targetsOf(src).includes(t)) val = Math.max(val, hv);
    if ((sent.get(t) || 0) !== val) { sent.set(t, val); B.input(t, t >= 16 ? Math.round(val * 32767) : (val ? 1 : 0)); }
  }
}
function releaseAll() { for (const [t, v] of sent) if (v) B.input(t, 0); held.clear(); sent.clear(); }
layout();
const ctl = new Controller($('#pad'), con.pad, Object.assign({}, S.loadCtlOpts(con.id), { cid: con.id }), sendInput);
const DIRS = { 4: '↑', 5: '↓', 6: '←', 7: '→' };
const names = new Map(Object.entries(DIRS).map(([i, s]) => [+i, s]));
for (const b of [...(con.pad.face || []), ...(con.pad.shoulders || []), ...(con.pad.center || [])]) if (b && !names.has(b.i)) names.set(b.i, b.t);
const sub = {}; for (const [s, ts] of Object.entries(remap)) sub[s] = ts.map((t) => names.get(t) || '?').join('+');
ctl.setSub(sub);

let padShown = true;
function showPad(on) {
  padShown = on; $('#pad').hidden = !on; $('#mPad').setAttribute('aria-pressed', String(on));
  if (!on) releaseAll();
}

// ---------- messages ----------
function status(title, text, buttons, busy) {
  const box = $('#status');
  if (!title) { box.hidden = true; return; }
  box.hidden = false; $('#spin').hidden = !busy;
  $('#stTitle').textContent = title; $('#stText').textContent = text || '';
  const row = $('#stBtns'); row.textContent = '';
  for (const b of buttons || []) { const x = el('button', 'pill' + (b.ghost ? ' ghost' : ''), b.label); x.type = 'button'; x.addEventListener('click', b.on); row.append(x); }
  $('#stLog').hidden = true;
}
function showLog(pre) {
  pre.hidden = false;
  pre.textContent = B.log() || 'Nothing was logged.';
  pre.scrollTop = pre.scrollHeight;
}
function showError(text) {
  closeMenu(true); showPad(false); $('#obar').hidden = true;
  status(`${info.title} didn’t start`, text, [
    { label: 'Back to games', on: () => B.action('quit-nosave') },
  ]);
  showLog($('#stLog')); // the emulator's own words, so a screenshot shows what went wrong
}
// Android lets an app read a game file by its path only with "All files access"
function askFiles() {
  busyText = null;
  status('Allow access to your games', `${info.engine || 'SA LINK OS'} reads ${info.title} straight from your phone’s storage. Android calls this permission “All files access”. Tap Allow and turn it on for SA LINK STATION. Android restarts the app when you do; ${info.title} starts again by itself.`, [
    { label: 'Allow', on: () => B.action('allow-files') },
    { label: 'Back to games', ghost: true, on: () => B.action('quit-nosave') },
  ]);
}
let busyText = null;
function showStatus(text) {
  busyText = text;
  if (!text) { status(null); return; }
  status(info.engine || 'SA LINK OS', text, [{ label: 'Cancel', ghost: true, on: () => B.action('quit-nosave') }], true);
}

// ---------- menu ----------
let menuOpen = false;
function openMenu() {
  if (menuOpen) return;
  menuOpen = true; releaseAll(); B.action('menu-open');
  renderSlots(); renderGraphics(); renderOptions(); $('#mLogText').hidden = true;
  $('#menu').hidden = false; $('#mResume').focus();
}
function closeMenu(silent) {
  if (!menuOpen) return;
  menuOpen = false; $('#menu').hidden = true;
  if (!silent) B.action('menu-close');
}
const when = (t) => { if (!t) return 'Empty'; const d = new Date(t); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
function renderSlots() {
  const now = JSON.parse(B.info() || '{}'), box = $('#mSlots'); box.textContent = '';
  const rows = [['auto', 'Quick save', now.hasAuto ? 'Also used for Resume' : 'Empty']];
  (now.slots || []).forEach((t, n) => rows.push([String(n + 1), `Slot ${n + 1}`, when(t)]));
  for (const [slot, name, detail] of rows) {
    const r = el('div', 'slotrow'), lab = el('span', null, name); lab.append(el('small', null, detail));
    const save = el('button', null, 'Save'), load = el('button', null, 'Load');
    save.type = load.type = 'button';
    load.disabled = detail === 'Empty';
    save.addEventListener('click', () => { B.action('save:' + slot); closeMenu(); });
    load.addEventListener('click', () => { B.action('load:' + slot); closeMenu(); });
    r.append(lab, save, load); box.append(r);
  }
}
const GFX = [['auto', 'Auto'], ['0', 'Smooth'], ['1', 'Balanced'], ['2', 'Sharp']];
function renderGraphics() {
  const now = JSON.parse(B.info() || '{}'), box = $('#mGfx'); box.textContent = '';
  for (const [v, n] of GFX) {
    const b = el('button', null, n); b.type = 'button';
    b.setAttribute('aria-pressed', String((now.graphics || 'auto') === v));
    b.addEventListener('click', () => {
      B.action('graphics:' + v);
      toast(v === 'auto' ? 'Auto: graphics fit this device and go down if the game runs slow' : `${n} graphics. Some changes show after a moment.`);
      setTimeout(() => { renderGraphics(); renderOptions(); }, 400);
    });
    box.append(b);
  }
  const lv = ['smooth', 'balanced', 'sharp'][now.level];
  $('#mGfxNow').textContent = (now.graphics === 'auto' && lv ? `Now on ${lv}. ` : '') + (now.gpu ? `Graphics chip: ${now.gpu.split(' / ')[0]}` : '');
}
function renderOptions() {
  const box = $('#mOpts'); box.textContent = '';
  const lines = String(B.options() || '').split('\n').filter(Boolean);
  $('#mOptHint').hidden = !lines.length;
  if (!lines.length) { box.append(el('p', 'hint', 'This emulator has no settings to change.')); return; }
  for (const line of lines) {
    const [key, desc, cur, ...vals] = line.split('\t');
    if (!key || vals.length < 2) continue;
    const row = el('label', 'oopt'), sel = el('select');
    for (const v of vals) { const [value, label] = v.split('\x1f'); const o = el('option', null, label || value); o.value = value; sel.append(o); }
    sel.value = cur;
    // "Graphics > Settings > Internal Resolution" reads as "Internal Resolution"
    const name = String(desc || key).split(' > ').pop();
    sel.addEventListener('change', () => { B.setOption(key, sel.value); toast(`${name}: ${sel.options[sel.selectedIndex].text}`); });
    row.append(el('span', null, name), sel); box.append(row);
  }
}
let fast = false;
function setFast(on) {
  fast = on; B.action(on ? 'fast' : 'normal');
  $('#ffBtn').setAttribute('aria-pressed', String(on)); $('#mFast').setAttribute('aria-pressed', String(on));
}
$('#menuBtn').addEventListener('click', openMenu);
$('#ffBtn').addEventListener('click', () => setFast(!fast));
$('#mResume').addEventListener('click', () => closeMenu());
$('#mFast').addEventListener('click', () => setFast(!fast));
$('#mPad').addEventListener('click', () => showPad(!padShown));
$('#mReset').addEventListener('click', () => { B.action('reset'); closeMenu(); });
$('#mQuit').addEventListener('click', () => { closeMenu(true); showPad(false); B.action('quit'); });
$('#mQuitNo').addEventListener('click', () => { closeMenu(true); showPad(false); B.action('quit-nosave'); });
$('#mLog').addEventListener('click', () => showLog($('#mLogText')));
$('#menu').addEventListener('click', (e) => { if (e.target === $('#menu')) closeMenu(); });

// ---------- from the activity ----------
window.osEvent = (e) => {
  if (!e) return;
  if (e.type === 'status') { if (e.text) showStatus(e.text); else if (busyText) showStatus(null); }
  else if (e.type === 'error') showError(e.text);
  else if (e.type === 'files') askFiles();
  else if (e.type === 'ready') { if (e.aspect > 0.2) aspect = e.aspect; showStatus(null); layout(); }
  else if (e.type === 'toast') toast(e.text);
  else if (e.type === 'back') { if (menuOpen) closeMenu(); else openMenu(); }
  else if (e.type === 'slots') { if (menuOpen) renderSlots(); }
  else if (e.type === 'pad') {
    if (settings().padAutoHide !== false && padShown) { showPad(false); toast('Controller connected. Touch controls are hidden; turn them back on in the menu.'); }
  }
};
if (info.failed) showError(info.error || 'Something went wrong.');
else if (info.needsFiles) askFiles();
else if (!info.loaded) showStatus(info.status || 'Starting');
B.ready();
})();
