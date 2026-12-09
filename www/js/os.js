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
// let go of everything: the controller's own record too, or a button held when the menu opened stays "down"
// there and its next press is missed
function releaseAll() {
  try { ctl.release(); } catch (e) { /* not made yet */ }
  for (const [t, v] of sent) if (v) B.input(t, 0);
  held.clear(); sent.clear();
}
layout();
const ctl = new Controller($('#pad'), con.pad, Object.assign({}, S.loadCtlOpts(con.id), { cid: con.id }), sendInput);
const DIRS = { 4: '↑', 5: '↓', 6: '←', 7: '→' };
const names = new Map(Object.entries(DIRS).map(([i, s]) => [+i, s]));
for (const b of [...(con.pad.face || []), ...(con.pad.shoulders || []), ...(con.pad.center || [])]) if (b && !names.has(b.i)) names.set(b.i, b.t);
const sub = {}; for (const [s, ts] of Object.entries(remap)) sub[s] = ts.map((t) => names.get(t) || '?').join('+');
ctl.setSub(sub);

let padShown = true, padAuto = false, padWanted = false; // padAuto: hidden for a controller; padWanted: the player turned it back on
function showPad(on, auto) {
  padShown = on; padAuto = !on && !!auto; $('#pad').hidden = !on; $('#mPad').setAttribute('aria-pressed', String(on));
  if (!on) releaseAll();
}
// A controller connected or in use hides the touch controller, so it doesn't cover the game (Controls in the app
// can turn this off). Every sign counts: one could be missed (a message sent before this page was ready, or this
// page made again after Android closed it to free memory), and with two controllers it must still go.
function autoHidePad(why) {
  if (settings().padAutoHide === false || !padShown || padWanted) return false;
  showPad(false, true);
  toast(why + ' Touch controls are hidden; turn them back on in the menu.');
  return true;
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
  renderPads(); renderSlots(); renderGraphics(); renderOptions(); $('#mLogText').hidden = true;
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
$('#mPad').addEventListener('click', () => { const on = !padShown; showPad(on); padWanted = on; });
$('#mReset').addEventListener('click', () => { B.action('reset'); closeMenu(); });
$('#mQuit').addEventListener('click', () => { closeMenu(true); showPad(false); B.action('quit'); });
$('#mQuitNo').addEventListener('click', () => { closeMenu(true); showPad(false); B.action('quit-nosave'); });
$('#mLog').addEventListener('click', () => showLog($('#mLogText')));
$('#menu').addEventListener('click', (e) => { if (e.target === $('#menu')) closeMenu(); });

// ---------- players and controllers ----------
// Each controller, by cable or Bluetooth, is its own player: the app gives them out in the order they're
// first pressed. The computer can play player 2. Buttons can be set up for each controller model.
const PROF = S.padProfile ? S.padProfile(con) : null;
const hasPads = typeof B.padSettings === 'function' && !!PROF; // the app's own part has this from build 47
const PADMAPS = 'padmaps', AI_KEY = 'ai:' + (info.gameId || con.id);
const mapsFor = () => (store.get(PADMAPS, {}) || {})[con.id] || {};
function saveMaps(m) { const all = store.get(PADMAPS, {}) || {}; all[con.id] = m; store.set(PADMAPS, all); }
function sendPadSettings() { if (hasPads) B.padSettings(JSON.stringify({ roles: PROF.roles, stickDpad: PROF.stickDpad, maps: mapsFor() })); }
let padList = [], aiOn = false;
function renderPads() {
  const box = $('#mPads'); box.textContent = '';
  if (!hasPads) {
    box.append(el('p', 'hint', 'Two controllers and the computer player need the newest SA LINK STATION app. Update it from the app’s Setup page.'));
    $('#mPlayers').hidden = true; $('#mPadHint').hidden = true; return;
  }
  const by = new Map();
  for (const p of padList) { if (!by.has(p.player)) by.set(p.player, []); by.get(p.player).push(p.name); }
  const rows = Math.max(2, ...by.keys());
  for (let n = 1; n <= rows; n++) {
    const names = by.get(n) || [], who = [...names];
    if (n === 1 && padShown) who.unshift('touch controls');
    const badge = el('b', null, String(n));
    let text = who.length ? who.join(' and ') : 'nobody';
    if (n === 2 && aiOn && !names.length) { text = 'the computer'; badge.className = 'cpu'; }
    const r = el('div', 'padrow'); r.append(badge, el('span', null, `Player ${n}: ${text}`)); box.append(r);
  }
  $('#mAi').setAttribute('aria-pressed', String(aiOn));
  $('#mAiJoin').hidden = !aiOn;
  $('#mSwap').hidden = !padList.length;
  $('#mPadHint').textContent = aiOn
    ? 'The computer copies what you do a moment later, fires along with you and learns where both players are as you play. If player 2 doesn’t appear, the game may need player 2 to press Start.'
    : 'Each controller you connect becomes the next player, in the order you first press a button on them.';
}
function setAi(on, quiet) {
  if (!hasPads) return;
  if (on && !B.ai(1, PROF.jump, PROF.fire)) { toast('Player 2 already has a controller. Disconnect it, or swap players, to let the computer play.'); on = false; }
  else if (!on) B.ai(0, 0, 0);
  else if (!quiet) toast('The computer is player 2 now');
  aiOn = on; store.set(AI_KEY, on);
  renderPads();
}
let playersReady = false;
function initPlayers() {
  if (playersReady || !hasPads) return;
  playersReady = true;
  sendPadSettings();
  B.pads();
  if (store.get(AI_KEY, false)) { setAi(true, true); if (aiOn) toast('The computer is player 2 (turn it off in the menu)'); }
}
$('#mAi').addEventListener('click', () => setAi(!aiOn));
$('#mAiJoin').addEventListener('click', () => { B.aiJoin(); closeMenu(); toast('Player 2 pressed Start'); });
$('#mSwap').addEventListener('click', () => { B.swapPads(); toast('Players 1 and 2 swapped controllers'); });

// setting up buttons: the game asks for each of the console's buttons in turn and the player presses
// the one they want on their controller; kept for that controller model on this console
let su = null;
function openSetup() {
  if (!hasPads) return;
  const p = con.pad || {};
  const list = [...(p.face || []), ...(p.shoulders || []), ...(p.center || [])].filter((b) => b && b.i < 16);
  if (!list.length) { toast('This console has no buttons to set up.'); return; }
  su = { list, n: 0, model: null, name: '', map: {} };
  B.padLearn(true);
  $('#menu').hidden = true; $('#setup').hidden = false;
  suRender();
}
function suRender() {
  const b = su.list[su.n], ask = $('#suAsk');
  ask.textContent = '';
  if (b) ask.append('Press the button for ', el('kbd', null, b.t));
  else ask.textContent = 'All set';
  $('#suPad').textContent = su.name;
  $('#suHint').textContent = !su.model ? 'Use the controller you want to set up. Other controllers of the same model get these buttons too.'
    : b ? 'Press it on the same controller. A button you already used moves to this one.' : 'Tap Done to keep these buttons.';
  const row = $('#suList'); row.textContent = '';
  su.list.forEach((x, n) => row.append(el('span', n < su.n ? 'done' : n === su.n ? 'now' : '', x.t)));
  $('#suSkip').hidden = !b;
}
function suKey(e) {
  if (!su || !su.list[su.n]) return;
  if (su.model && e.model !== su.model) return; // a different controller: not the one being set up
  if (!su.model) { su.model = e.model; su.name = e.name || 'Controller'; }
  su.map[e.code] = su.list[su.n].i;
  su.n++;
  suRender();
}
function closeSetup(save) {
  if (!su) return;
  B.padLearn(false);
  if (save && su.model && Object.keys(su.map).length) {
    const m = mapsFor(); m[su.model] = su.map; saveMaps(m); sendPadSettings();
    toast(`Buttons saved for ${su.name}`);
  }
  su = null; $('#setup').hidden = true; $('#menu').hidden = false; renderPads();
}
$('#mSetup').addEventListener('click', openSetup);
$('#suSkip').addEventListener('click', () => { if (su && su.list[su.n]) { su.n++; suRender(); } });
$('#suDone').addEventListener('click', () => closeSetup(true));
$('#suReset').addEventListener('click', () => {
  if (!su) return;
  const m = mapsFor();
  if (su.model) delete m[su.model]; else for (const k of Object.keys(m)) delete m[k];
  saveMaps(m); sendPadSettings();
  toast(su.model ? `${su.name} uses the standard buttons again` : 'Every controller uses the standard buttons again');
  su.map = {}; closeSetup(false);
});

// ---------- from the activity ----------
window.osEvent = (e) => {
  if (!e) return;
  if (e.type === 'status') { if (e.text) showStatus(e.text); else if (busyText) showStatus(null); }
  else if (e.type === 'error') showError(e.text);
  else if (e.type === 'files') askFiles();
  else if (e.type === 'ready') { if (e.aspect > 0.2) aspect = e.aspect; showStatus(null); layout(); initPlayers(); }
  else if (e.type === 'toast') toast(e.text);
  else if (e.type === 'back') { if (su) closeSetup(false); else if (menuOpen) closeMenu(); else openMenu(); }
  else if (e.type === 'pads') {
    padList = e.list || [];
    if (e.joined) {
      padWanted = false; // a new controller: hide the touch controls again
      const who = `${e.joined.name || 'Controller'} is player ${e.joined.player}.`;
      if (!autoHidePad(who)) toast(who.slice(0, -1));
    } else if (e.left) {
      if (!padList.length && padAuto) { showPad(true); toast('Controller disconnected. Touch controls are back.'); }
      else toast(`Player ${e.left.player}’s controller disconnected`);
    } else if (padList.length) autoHidePad('Controller in use.'); // the list on arrival (this page made again) or after a swap
    if (menuOpen) renderPads();
  }
  else if (e.type === 'padconnected') { padWanted = false; autoHidePad(`${e.name || 'Controller'} connected.`); }
  else if (e.type === 'ai') {
    if (e.on === false) { aiOn = false; store.set(AI_KEY, false); if (e.why === 'joined') toast('A controller joined as player 2, so the computer stopped playing'); if (menuOpen) renderPads(); }
  }
  else if (e.type === 'padkey') suKey(e);
  else if (e.type === 'slots') { if (menuOpen) renderSlots(); }
  else if (e.type === 'pad') autoHidePad('Controller connected.');
};
if (info.controllers > 0) autoHidePad(info.controllers > 1 ? `${info.controllers} controllers connected.` : 'Controller connected.');
sendPadSettings(); // before the first button press
if (info.loaded) initPlayers();
if (info.failed) showError(info.error || 'Something went wrong.');
else if (info.needsFiles) askFiles();
else if (!info.loaded) showStatus(info.status || 'Starting');
B.ready();
})();
