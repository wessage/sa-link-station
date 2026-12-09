// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — player: runs a game with EmulatorJS cores (app builds) or the built-in Genesis engine.
// Also: touch controller + layout editor (#edit-<console> opens the editor without a game), autosave on exit,
// play-time tracking for Continue playing, physical controller mapping and plugin events.
{
'use strict';
const S = window.SALINK;
const { consoleById, DB, settings, saveSettings, zipStore, unzipAll, Controller, store, ago, stats, gamepad, plugins } = S;
const BUILD = window.SALINK_BUILD || { ejs: false, platform: 'web' };
const $ = (s) => document.querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
let toastT = 0;
const toast = (m, ms) => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 2200); };
S.toast = toast;
const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('missing ' + src)); document.body.append(s); });

let game = null, con = null, engine = null, ctl = null, paused = false, ff = false, editOnly = false, autoHidden = false;

function message(title, text, buttons) {
  const m = $('#msg');
  if (!title) { m.hidden = true; return; }
  m.hidden = false; $('#msgTitle').textContent = title; $('#msgText').textContent = text || '';
  const row = $('#msgRow'); row.textContent = '';
  for (const b of buttons || []) {
    const a = el(b.href ? 'a' : 'button', 'pill' + (b.ghost ? ' ghost' : ''), b.label);
    if (b.href) a.href = b.href; else { a.type = 'button'; a.addEventListener('click', b.on); }
    row.append(a);
  }
}
function badge(t) { const b = $('#badge'); b.textContent = t || ''; b.hidden = !t; }

// ---------- screen sizing ----------
// Stacked: the screen gets as much room as it can while the controller keeps at least ~240px.
// Overlay (sideways phones/tablets): the screen fills the page and the controls float over its edges.
function fit() {
  const root = $('#root'), stage = $('#stage'), ar = con ? (rotated ? 1 / con.aspect : con.aspect) : 4 / 3;
  const padOn = !$('#padwrap').hidden, ov = matchMedia(S.OVERLAY_MQ).matches;
  root.classList.toggle('overlay', ov); root.classList.toggle('nopad', !padOn);
  const cs = getComputedStyle(root);
  const W = root.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const H = root.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  let availH = H;
  if (!ov) {
    const bar = $('.pbar').offsetHeight + 8;
    const minPad = padOn ? Math.min(340, Math.max(230, H * 0.38)) + 8 : 0;
    availH = Math.max(120, H - bar - minPad);
  }
  let w = W, h = w / ar;
  if (h > availH) { h = availH; w = h * ar; }
  stage.style.height = ov ? '' : Math.floor(h) + 'px';
  const s = $('#screen'); s.style.width = Math.floor(w) + 'px'; s.style.height = Math.floor(h) + 'px';
  placeEditor();
}
const ro = new ResizeObserver(fit); ro.observe($('#root'));

// ---------- EmulatorJS engine ----------
function ejsEngine() {
  const gm = () => window.EJS_emulator && window.EJS_emulator.gameManager;
  const call = (fn) => { try { const g = gm(); if (g) return fn(g); } catch (e) { console.warn(e); } return undefined; };
  return {
    kind: 'ejs',
    async start(blob, name, biosBlob) {
      const s = settings();
      Object.assign(window, {
        EJS_player: '#game', EJS_core: game.core || con.core, EJS_gameUrl: new File([blob], con.id === 'arcade' ? arcadeName(name) : con.id === 'dos' ? dosName(name) : name), EJS_gameName: game.id,
        EJS_pathtodata: 'ejs/', EJS_startOnLoaded: true, EJS_color: '#ffc83d', EJS_backgroundColor: '#0b1414',
        EJS_volume: s.volume, EJS_threads: !!(con.threads && isolated), EJS_askBeforeExit: false, EJS_fixedSaveInterval: 8000,
        EJS_startButtonName: 'Tap to start', EJS_alignStartButton: 'center',
        EJS_Buttons: { playPause: false, restart: false, mute: false, settings: false, fullscreen: false, saveState: false, loadState: false, screenRecord: false,
          gamepad: false, cheat: false, volume: false, saveSavFiles: false, loadSavFiles: false, quickSave: false, quickLoad: false, screenshot: false, cacheManager: false, exitEmulation: false },
        EJS_defaultControls: gamepad.ejsControls(), // the keyboard; controllers are pads.js's
        EJS_defaultOptions: startOptions(), // filter, rotation and emulator settings from the Display sheet
        EJS_onGameStart: () => { this.ready = true; useOurControls(); hideEjsChrome(); onReady(); },
      });
      if (biosBlob) window.EJS_biosUrl = URL.createObjectURL(biosBlob);
      coreWatch();
      await loadScript('ejs/loader.js');
      const mo = new MutationObserver(hideEjsChrome); mo.observe($('#game'), { childList: true, subtree: true });
    },
    input(i, v) { call((g) => g.simulateInput(0, i, i >= 16 ? Math.round(v * 0x7fff) : (v > 0 ? 1 : 0))); },
    pause(p) { call((g) => g.toggleMainLoop(p ? 0 : 1)); },
    fast(on) { call((g) => { if (g.setFastForwardRatio) g.setFastForwardRatio(3); g.toggleFastForward(on ? 1 : 0); }); },
    reset() { call((g) => g.restart()); },
    async save() { const r = call((g) => g.getState()); return r && r.then ? await r : r; },
    load(st) { call((g) => g.loadState(st)); },
    async thumb() {
      try {
        let r = call((g) => g.screenshot && g.screenshot());
        if (r && r.then) r = await r;
        if (r instanceof Uint8Array || r instanceof Blob) return await shrink(r instanceof Blob ? r : new Blob([r], { type: 'image/png' }));
      } catch (e) { /* try the canvas instead */ }
      try { // fall back to copying the core's canvas
        const cv = document.querySelector('#game canvas'); if (!cv || !cv.width) return '';
        const c = document.createElement('canvas'); c.width = 160; c.height = Math.round(160 * cv.height / cv.width) || 120;
        c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', 0.72);
      } catch (e) { return ''; }
    },
    flush() { call((g) => g.saveSaveFiles && g.saveSaveFiles()); },
    setVolume(v) { try { window.EJS_emulator && window.EJS_emulator.setVolume && window.EJS_emulator.setVolume(v); } catch (e) { /* ignore */ } },
  };
}
// EmulatorJS keeps the controls it last saved for each emulator and puts them back when a game starts:
// keep its keyboard keys, take the controllers away from it (pads.js reads them), and start reading them
let pads = null;
function useOurControls() {
  const em = window.EJS_emulator;
  try {
    for (let n = 0; n < 4; n++) { const c = em && em.controls && em.controls[n]; if (c) for (const k in c) if (c[k]) c[k].value2 = ''; }
  } catch (e) { console.warn(e); }
  try {
    const gmx = em.gameManager, raw = gmx.simulateInput.bind(gmx);
    if (!gmx.__salink) {
      gmx.__salink = true;
      // every input passes here (keyboard, touch, controllers): the computer player follows player 1's
      gmx.simulateInput = (player, id, value) => { if (pads) pads.observe(player, id, value); return raw(player, id, value); };
    }
    if (pads) pads.stop();
    pads = new S.WebPads({
      con,
      send: (player, id, value) => gmx.simulateInput(player, id, value),
      frame: () => gmx.functions.getFrameNum(),
      onEvent: padEvent,
    });
    pads.start();
    if (store.get(aiKey(), false)) { if (pads.setAi(true)) toast('The computer is player 2 (Players to turn it off)'); }
    renderPlayers();
  } catch (e) { console.warn('controllers', e); }
}
const aiKey = () => 'ai:' + (game ? game.id : con.id);
function padEvent(type, d) {
  // every controller that joins hides the touch buttons again (the browser's own "connected" can be missed)
  if (type === 'joined' && settings().padAutoHide !== false && !editing && !$('#padwrap').hidden) {
    autoHidden = true; applyPadVisibility(); toast(`${d.name} is player ${d.player}. Touch controls hidden; tap Pad to bring them back.`);
  } else if (type === 'joined') toast(`${d.name} is player ${d.player}`);
  else if (type === 'left') toast(`Player ${d.player}’s ${d.name.toLowerCase()} disconnected`);
  else if (type === 'twin') toast(`${d.name} is the same controller as player ${d.of}, seen twice (Steam does this), so it's ignored`);
  else if (type === 'ai-off') { store.set(aiKey(), false); toast('A controller joined as player 2, so the computer stopped playing'); }
  renderPlayers();
}
// ---------- the Players sheet ----------
function renderPlayers() {
  const box = $('#plList'); if (!box) return;
  box.textContent = '';
  const list = pads ? pads.list() : [], ai = !!(pads && pads.ai);
  const rows = Math.max(2, ...list.map((p) => p.player));
  for (let n = 1; n <= rows; n++) {
    const names = list.filter((p) => p.player === n).map((p) => p.name);
    if (n === 1 && !$('#padwrap').hidden) names.unshift('touch controls');
    if (n === 1) names.push('keyboard');
    let text = names.length ? names.join(', ') : 'nobody';
    const badge = document.createElement('b'); badge.textContent = n;
    if (n === 2 && ai && !list.some((p) => p.player === 2)) { text = 'the computer'; badge.className = 'cpu'; }
    const r = document.createElement('div'); r.className = 'plrow';
    const sp = document.createElement('span'); sp.textContent = `Player ${n}: ${text}`;
    r.append(badge, sp); box.append(r);
  }
  $('#plAi').setAttribute('aria-pressed', String(ai));
  $('#plAi').disabled = !pads;
  $('#plJoin').hidden = !ai;
  $('#plSwap').hidden = !list.length;
  $('#plHint').textContent = !pads ? 'Players and the computer player work once the game has started.'
    : ai ? 'The computer copies what you do a moment later and fires along with you. If player 2 doesn’t appear, the game may need player 2 to press Start.'
      : 'Each controller is the next player, in the order you first press a button on it, whichever connected first.';
}
$('#plAi').addEventListener('click', () => {
  if (!pads) return;
  const on = !pads.ai;
  if (on && !pads.setAi(true)) { toast('Player 2 already has a controller. Unplug it, or swap players, to let the computer play.'); return; }
  if (!on) pads.setAi(false);
  store.set(aiKey(), on);
  toast(on ? 'The computer is player 2 now' : 'The computer stopped playing');
  renderPlayers();
});
$('#plJoin').addEventListener('click', () => { if (pads) { pads.aiJoin(); closeSheet(); toast('Player 2 pressed Start'); } });
$('#plSwap').addEventListener('click', () => { if (pads) { pads.swap(); toast('Players 1 and 2 swapped controllers'); renderPlayers(); } });
function hideEjsChrome() {
  for (const n of document.querySelectorAll('#game [class*="virtualGamepad"], #game [class*="ejs_menu_bar"]')) n.style.display = 'none';
}
async function shrink(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const c = document.createElement('canvas'); c.width = 160; c.height = Math.round(160 / (img.width / img.height || 4 / 3));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  } finally { URL.revokeObjectURL(url); }
}

// ---------- built-in Genesis engine ----------
function nativeEngine() {
  const MAP = { 4: 0, 5: 1, 6: 2, 7: 3, 1: 4, 0: 5, 8: 6, 3: 7, 10: 8, 9: 9, 11: 10, 2: 11 }; // RetroPad id -> Genesis button bit
  let sys, ctx, img, img32, iw = 0, ih = 0, acc = 0, last = 0, running = false, touchBits = 0, keyBits = 0, padBits = 0, sramT = 0;
  const A = { ctx: null, gain: null, L: new Float32Array(16384), R: new Float32Array(16384), w: 0, r: 0, pos: 0, pl: 0, pr: 0, fl: 0, fr: 0, ll: 0, lr: 0 };
  const canvas = $('#ncanvas');
  function audioStart() {
    if (A.ctx) { if (A.ctx.state !== 'running') A.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext; const actx = new AC({ latencyHint: 'interactive' });
      const node = actx.createScriptProcessor(2048, 0, 2), gain = actx.createGain(); gain.gain.value = settings().volume;
      node.onaudioprocess = (e) => {
        const oL = e.outputBuffer.getChannelData(0), oR = e.outputBuffer.getChannelData(1), n = oL.length;
        let avail = (A.w - A.r) & 16383;
        if (avail > n * 3) { A.r = (A.w - n * 2) & 16383; avail = n * 2; }
        for (let i = 0; i < n; i++) {
          if (avail > 0 && !paused) { A.ll = A.L[A.r]; A.lr = A.R[A.r]; A.r = (A.r + 1) & 16383; avail--; } else { A.ll *= 0.995; A.lr *= 0.995; }
          oL[i] = A.ll; oR[i] = A.lr;
        }
      };
      node.connect(gain); gain.connect(actx.destination); A.ctx = actx; A.gain = gain;
    } catch (e) { A.ctx = null; }
  }
  function pushAudio() {
    if (!A.ctx) return;
    const N = sys.audioN, L = sys.audioL, R = sys.audioR; if (!N) return;
    const ratio = sys.nativeRate / A.ctx.sampleRate;
    let p = A.pos, fl = A.fl, fr = A.fr;
    while (p < N - 1) {
      const i = Math.floor(p), f = p - i, l0 = i < 0 ? A.pl : L[i], r0 = i < 0 ? A.pr : R[i];
      fl += (l0 + (L[i + 1] - l0) * f - fl) * 0.6; fr += (r0 + (R[i + 1] - r0) * f - fr) * 0.6;
      A.L[A.w] = Math.max(-1, Math.min(1, fl)); A.R[A.w] = Math.max(-1, Math.min(1, fr)); A.w = (A.w + 1) & 16383;
      p += ratio;
    }
    A.pos = p - N; A.pl = L[N - 1]; A.pr = R[N - 1]; A.fl = fl; A.fr = fr;
  }
  function blit() {
    const w = sys.vdp.width, h = sys.screenHeight;
    if (w !== iw || h !== ih) { canvas.width = w; canvas.height = h; iw = w; ih = h; img = ctx.createImageData(w, h); img32 = new Uint32Array(img.data.buffer); }
    const fb = sys.vdp.fb;
    if (w === 320) img32.set(fb.subarray(0, 320 * h)); else for (let y = 0; y < h; y++) img32.set(fb.subarray(y * 320, y * 320 + w), y * w);
    ctx.putImageData(img, 0, 0);
  }
  function pollPads() { // physical controller, through the mapping in Controls > Game controller
    padBits = 0;
    for (const id of gamepad.readRetroPad(con)) if (MAP[id] !== undefined) padBits |= 1 << MAP[id];
  }
  function loop(t) {
    if (!running) return;
    requestAnimationFrame(loop);
    pollPads();
    const dt = last ? Math.min(t - last, 100) : 16.7; last = t;
    if (paused) return;
    const step = 1000 / sys.fps, speed = ff ? 3 : 1;
    acc += dt * speed;
    let n = Math.floor(acc / step); if (n > 4 * speed) { n = speed; acc = 0; }
    if (!n) return;
    acc -= n * step;
    sys.pads[0].btn = touchBits | keyBits | padBits;
    for (let i = 0; i < n; i++) { sys.frame(i < n - 1); if (!ff) pushAudio(); }
    blit();
    if (sys.sramDirty) { clearTimeout(sramT); sramT = setTimeout(flushSram, 1500); }
  }
  function flushSram() { if (sys && sys.sramDirty) { sys.sramDirty = false; DB.put('saves', sys.sram.slice(), game.id + ':sram'); } }
  const KEYS = { ArrowUp: 4, ArrowDown: 5, ArrowLeft: 6, ArrowRight: 7, KeyZ: 1, KeyX: 0, KeyC: 8, KeyA: 10, KeyS: 9, KeyD: 11, Enter: 3, KeyQ: 2 };
  addEventListener('keydown', (e) => { if (e.code in KEYS) { keyBits |= 1 << MAP[KEYS[e.code]]; e.preventDefault(); } });
  addEventListener('keyup', (e) => { if (e.code in KEYS) keyBits &= ~(1 << MAP[KEYS[e.code]]); });
  addEventListener('pagehide', () => flushSram());
  return {
    kind: 'native',
    async start(blob) {
      for (const f of ['m68k', 'z80', 'vdp', 'sound', 'system']) await loadScript('js/native/' + f + '.js');
      let bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes[0] === 0x50 && bytes[1] === 0x4B) {
        const z = await unzipAll(bytes); const e = z && (z.entries.find((x) => /\.(md|gen|bin|smd)$/i.test(x.name)) || z.entries[0]);
        if (e) bytes = await z.read(e);
      }
      sys = new window.Genesis();
      sys.loadROM(bytes);
      const sram = await DB.get('saves', game.id + ':sram');
      if (sram && sram.length === sys.sram.length) sys.sram.set(sram);
      sys.power();
      canvas.hidden = false; ctx = canvas.getContext('2d', { alpha: false }); applyNativeSmooth();
      this.ready = true;
      await onReady();
      blit();
      message('Ready', `${game.title} is loaded.`, [{ label: 'Tap to start', on: () => { message(null); audioStart(); running = true; requestAnimationFrame(loop); clockOn(); } }]);
    },
    input(i, v) { const bit = MAP[i]; if (bit === undefined) return; if (v > 0) touchBits |= 1 << bit; else touchBits &= ~(1 << bit); audioStart(); },
    pause(p) { if (A.ctx) (p ? A.ctx.suspend() : A.ctx.resume()).catch(() => {}); last = 0; },
    fast() {},
    reset() { sys.softReset(); },
    save() { return sys.saveState(false); },
    load(st) { sys.loadState(st); if (ctx) blit(); },
    async thumb() { try { const c = document.createElement('canvas'); c.width = 160; c.height = 120; c.getContext('2d').drawImage(canvas, 0, 0, 160, 120); return c.toDataURL('image/jpeg', 0.72); } catch (e) { return ''; } },
    flush: flushSram,
    setVolume(v) { if (A.gain) A.gain.gain.value = v; },
  };
}

// ---------- consoles with more than one emulator ----------
// FinalBurn Neo and MAME run different arcade games, Beetle PSX draws sharper 3D than PCSX ReARMed, and so on.
// A game that fails to start moves on to the console's next emulator by itself; the one that works is kept.
// arcade emulators find the game by its zip name, so undo a browser's "ssprint (1).zip" and capitals
// DOS can only run programs with short 8.3 names, so "my-game-v2.exe" becomes MYGAMEV2.EXE
const dosName = (n) => { const m = n.match(/^(.*)\.(exe|com|bat)$/i); return m ? (m[1].replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'GAME').toUpperCase() + '.' + m[2].toUpperCase() : n; };
const arcadeName = (n) => n.replace(/\s*\(\d+\)(?=\.[^.]+$)/, '').toLowerCase();
const coreName = (v) => ((con.cores || []).find(([c]) => c === v) || [v, v])[1];
async function saveCore(core, tried) {
  game.core = core === con.core ? undefined : core;
  game.coreTried = tried && tried.length ? tried : undefined;
  delete game.coreTrying;
  if (!game.free) await DB.put('games', game);
}
function coreWatch() {
  if (!con.cores || !game || game.free) return;
  const t0 = Date.now(), cur = game.core || con.core;
  const tried = [...new Set([...(game.coreTried || []), cur])];
  const next = con.cores.find(([v]) => !tried.includes(v));
  const iv = setInterval(async () => {
    const em = window.EJS_emulator;
    if (engine && engine.ready) {
      clearInterval(iv);
      if (game.coreTried) { await saveCore(cur, null); toast(`${game.title} runs on ${coreName(cur)}`); }
      return;
    }
    if (em && em.failedToStart) {
      clearInterval(iv);
      if (next) {
        await saveCore(next[0], tried);
        message(`Trying ${next[1]}`, `${game.title} didn’t start on ${coreName(cur)}.`, []);
        setTimeout(() => location.reload(), 900);
        return;
      }
      await saveCore(con.core, null);
      message('This game didn’t start', con.id === 'arcade'
        ? `None of the arcade emulators could open ${game.name}. The zip has to be named after the game (for example ssprint.zip) and match the emulator’s romset version: FinalBurn Neo uses current sets, MAME 2003-Plus uses MAME 0.78 sets.`
        : `None of the ${con.name} emulators could open ${game.name}. The file may be damaged, or not a ${con.name} game.`,
        [{ label: 'Back to games', href: 'index.html#' + con.id }]);
      return;
    }
    if (Date.now() - t0 > 20000) { // still loading: offer the switch without forcing it
      clearInterval(iv);
      const other = next || con.cores.find(([v]) => v !== cur);
      if (!other) return;
      const bar = el('div', 'stuck');
      bar.append(el('span', null, `Not starting? Try this game on ${other[1]}.`));
      const b = el('button', 'pill', 'Switch'); b.type = 'button';
      b.addEventListener('click', async () => { await saveCore(other[0], null); location.reload(); });
      bar.append(b); $('#screen').append(bar);
    }
  }, 500);
}

// ---------- display and graphics ----------
// Filters (shaders) and rotation work on every emulator. Each emulator also lists its own settings
// (resolution, renderer, texture filtering and so on); graphics ones are shown first.
const SHADERS = [['disabled', 'Off'], ['crt-easymode.glslp', 'CRT'], ['crt-geom.glslp', 'CRT curved'], ['crt-aperture.glslp', 'CRT sharp'],
  ['crt-lottes', 'CRT glow'], ['crt-zfast', 'Scanlines'], ['bicubic', 'Smooth'], ['2xScaleHQ.glslp', 'HQ 2x'], ['4xScaleHQ.glslp', 'HQ 4x'],
  ['sabr', 'SABR'], ['mix-frames', 'LCD blend']];
const ROTATIONS = [['0', 'Normal'], ['1', '90°'], ['2', '180°'], ['3', '270°']];
const GRAPHICS = /resol|upscal|internal|render|filter|textur|bilinear|anti.?alias|msaa|fxaa|aspect|widescreen|frameskip|frame.?skip|dither|interlac|scanline|overscan|crop|gamma|bright|colou?r|palette|screen|layout|gfx|graphic|video|rdp|rsp|enhancement|hires|scale|shader|vsync|blend|lcd|ghost/i;
const dispKey = () => 'display:' + con.id;
const dispPrefs = () => Object.assign({ shader: 'disabled', rotation: '0', smooth: false, opts: {} }, store.get(dispKey(), {}));
const coreKey = () => (game && game.core) || con.core;
function startOptions() {
  const d = dispPrefs(), o = {};
  if (con.keyboard) o.keyboardInput = 'enabled'; // computer keyboards go straight to the emulator
  if (d.shader && d.shader !== 'disabled') o.shader = d.shader;
  if (d.rotation && d.rotation !== '0') o.videoRotation = d.rotation;
  // MAME shows its own legal notice and "imperfect emulation" screens before each game; go straight to the game
  if (con.id === 'arcade') {
    for (const p of ['mame2003-plus', 'mame2003']) { o[p + '_skip_disclaimer'] = 'enabled'; o[p + '_skip_warnings'] = 'enabled'; }
  }
  return Object.assign(o, (d.opts || {})[coreKey()] || {});
}
function setDisplay(patch, coreOpt) {
  const d = dispPrefs();
  if (patch) Object.assign(d, patch);
  if (coreOpt) { d.opts = d.opts || {}; d.opts[coreKey()] = Object.assign({}, d.opts[coreKey()], coreOpt); }
  store.set(dispKey(), d);
  return d;
}
function applyEjs(option, value) {
  const em = window.EJS_emulator;
  try { if (em && em.menuOptionChanged) em.menuOptionChanged(option, value); } catch (e) { console.warn(e); }
}
function coreOptionList() { // "name|default; a|b|c" lines from the running core
  let raw = '';
  try { raw = window.EJS_emulator.gameManager.getCoreOptions() || ''; } catch (e) { raw = ''; }
  return raw.split('\n').map((line) => {
    const [head, vals] = line.split('; ');
    if (!head || !vals) return null;
    const [name, def] = head.split('|'), values = vals.split('|').map((v) => v.replace('(Default) ', ''));
    if (values.length < 2) return null;
    const label = name.replace(/_/g, ' ').replace(/.+-(.+)/, '$1');
    return { name, def: def || values[0], values, label: label.charAt(0).toUpperCase() + label.slice(1) };
  }).filter(Boolean);
}
function chips(list, cur, on) {
  const box = el('div', 'dchips');
  for (const [v, t] of list) {
    const b = el('button', null, t); b.type = 'button'; b.setAttribute('aria-pressed', String(v === cur));
    b.addEventListener('click', () => { on(v); for (const x of box.children) x.setAttribute('aria-pressed', String(x === b)); });
    box.append(b);
  }
  return box;
}
function renderDisplay() {
  const box = $('#dispBody'), d = dispPrefs(); box.textContent = '';
  if (!engine || !engine.ready) { box.append(el('p', 'hint', 'Start the game first, then come back here to change how it looks.')); return; }
  if (engine.kind !== 'ejs') {
    box.append(el('h3', 'dsec', 'Pixels'), chips([['sharp', 'Sharp'], ['smooth', 'Smooth']], d.smooth ? 'smooth' : 'sharp', (v) => { setDisplay({ smooth: v === 'smooth' }); applyNativeSmooth(); }));
    box.append(el('p', 'hint', 'The built-in Genesis engine has no other display settings. The Android and Windows apps have filters and more.'));
    return;
  }
  box.append(el('h3', 'dsec', 'Filter'), chips(SHADERS, d.shader, (v) => { setDisplay({ shader: v }); applyEjs('shader', v); }));
  box.append(el('h3', 'dsec', 'Rotate'), chips(ROTATIONS, d.rotation, (v) => { setDisplay({ rotation: v }); applyEjs('videoRotation', v); rotated = v === '1' || v === '3'; fit(); }));
  const opts = coreOptionList(), saved = (d.opts || {})[coreKey()] || {};
  const row = (o) => {
    const r = el('label', 'dopt'), sel = el('select');
    r.append(el('span', null, o.label), sel);
    for (const v of o.values) { const op = el('option', null, v); op.value = v; sel.append(op); }
    sel.value = saved[o.name] || o.def;
    sel.addEventListener('change', () => { setDisplay(null, { [o.name]: sel.value }); applyEjs(o.name, sel.value); });
    return r;
  };
  const gfx = opts.filter((o) => GRAPHICS.test(o.name + ' ' + o.label)), rest = opts.filter((o) => !gfx.includes(o));
  box.append(el('h3', 'dsec', `${coreName(coreKey())} graphics`));
  if (gfx.length) for (const o of gfx) box.append(row(o));
  else box.append(el('p', 'hint', 'This emulator has no graphics settings of its own.'));
  if (rest.length) { const det = el('details', 'dmore'); det.append(el('summary', null, `More ${coreName(coreKey())} settings`)); for (const o of rest) det.append(row(o)); box.append(det); }
  const acts = el('div', 'rowbtns');
  const restart = el('button', 'mini', 'Restart to apply'); restart.type = 'button';
  restart.addEventListener('click', async () => { toast('Saving your progress'); await autosave(); recordStats(); store.set('resume', game.id); location.reload(); });
  const reset = el('button', 'mini', 'Reset display'); reset.type = 'button';
  reset.addEventListener('click', () => { const dd = dispPrefs(); if (dd.opts) delete dd.opts[coreKey()]; dd.shader = 'disabled'; dd.rotation = '0'; store.set(dispKey(), dd); applyEjs('shader', 'disabled'); applyEjs('videoRotation', '0'); rotated = false; fit(); renderDisplay(); toast('Display reset. Restart to reset emulator settings.'); });
  acts.append(restart, reset); box.append(acts);
  box.append(el('p', 'hint', 'Filters and rotation change right away. Some emulator settings, like resolution, only change after Restart to apply, which picks up where you are. Settings are saved for every ' + con.name + ' game.'));
}
let rotated = false;
function applyNativeSmooth() { const c = $('#ncanvas'); if (c) c.style.imageRendering = dispPrefs().smooth ? 'auto' : 'pixelated'; }
const openDisplay = () => { closeSheet(); renderDisplay(); $('#dispSheet').classList.add('open'); $('#scrim').classList.add('on'); };
$('#dispBtn').addEventListener('click', openDisplay);
$('#dispBtn2').addEventListener('click', openDisplay);
$('#dispClose').addEventListener('click', () => { $('#dispSheet').classList.remove('open'); $('#scrim').classList.remove('on'); });
$('#scrim').addEventListener('click', () => $('#dispSheet').classList.remove('open'));

// ---------- on-screen keyboard for home computers ----------
// Key presses go to the emulator as real keyboard events. Shift, Ctrl and Alt stay down until the next key.
const K = (label, code, key, kc, cls) => ({ label, code, key, kc, cls });
const letter = (c) => K(c, 'Key' + c, c.toLowerCase(), c.charCodeAt(0));
const digit = (d) => K(d, 'Digit' + d, d, d.charCodeAt(0));
const KEYROWS = [
  [K('Esc', 'Escape', 'Escape', 27), ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => K('F' + n, 'F' + n, 'F' + n, 111 + n)), K('Del', 'Backspace', 'Backspace', 8, 'w2')],
  [...'1234567890'.split('').map(digit), K('-', 'Minus', '-', 189), K('=', 'Equal', '=', 187)],
  [K('Tab', 'Tab', 'Tab', 9, 'w2'), ...'QWERTYUIOP'.split('').map(letter), K('Enter', 'Enter', 'Enter', 13, 'w2')],
  [K('Ctrl', 'ControlLeft', 'Control', 17, 'w2 mod'), ...'ASDFGHJKL'.split('').map(letter), K(';', 'Semicolon', ';', 186), K("'", 'Quote', "'", 222)],
  [K('Shift', 'ShiftLeft', 'Shift', 16, 'w2 mod'), ...'ZXCVBNM'.split('').map(letter), K(',', 'Comma', ',', 188), K('.', 'Period', '.', 190), K('/', 'Slash', '/', 191), K('↑', 'ArrowUp', 'ArrowUp', 38)],
  [K('Alt', 'AltLeft', 'Alt', 18, 'w2 mod'), K('Space', 'Space', ' ', 32, 'w5'), K('←', 'ArrowLeft', 'ArrowLeft', 37), K('↓', 'ArrowDown', 'ArrowDown', 40), K('→', 'ArrowRight', 'ArrowRight', 39)],
];
const mods = { ShiftLeft: false, ControlLeft: false, AltLeft: false };
function sendKey(k, down) {
  const target = document.querySelector('#game canvas') || document.body;
  const ev = new KeyboardEvent(down ? 'keydown' : 'keyup', { key: k.key, code: k.code, keyCode: k.kc, which: k.kc,
    shiftKey: mods.ShiftLeft, ctrlKey: mods.ControlLeft, altKey: mods.AltLeft, bubbles: true, cancelable: true });
  target.dispatchEvent(ev);
}
function buildKeyboard() {
  const kb = $('#kbd'); kb.textContent = '';
  for (const r of KEYROWS) {
    const row = el('div', 'row');
    for (const k of r) {
      const b = el('button', k.cls || null, k.label); b.type = 'button';
      if (k.cls && k.cls.includes('mod')) {
        b.addEventListener('pointerdown', (e) => { e.preventDefault(); mods[k.code] = !mods[k.code]; b.classList.toggle('on', mods[k.code]); sendKey(k, mods[k.code]); });
      } else {
        const up = () => {
          if (!b.classList.contains('down')) return;
          b.classList.remove('down'); sendKey(k, false);
          for (const m of Object.keys(mods)) if (mods[m]) { mods[m] = false; const mk = KEYROWS.flat().find((x) => x.code === m); sendKey(mk, false); }
          for (const x of kb.querySelectorAll('.on')) x.classList.remove('on');
        };
        b.addEventListener('pointerdown', (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (err) { /* synthetic event */ } b.classList.add('down'); sendKey(k, true); if (navigator.vibrate && settings().haptics !== 'off') navigator.vibrate(8); });
        b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
      }
      row.append(b);
    }
    kb.append(row);
  }
}
$('#keysBtn').addEventListener('click', () => {
  const kb = $('#kbd'); kb.hidden = !kb.hidden;
  $('#keysBtn').classList.toggle('on', !kb.hidden);
  if (!kb.children.length) buildKeyboard();
});

// ---------- resume, autosave, play time ----------
let resumeWanted = false;
async function onReady() {
  plugins.emit('start', { title: game.title, console: con.id });
  if (S.salinkos) { S.salinkos.frameRate(60); setTimeout(checkScreenRate, 1500); } // games run at 60 frames a second
  clockOn();
  if (!resumeWanted) return;
  resumeWanted = false;
  const rec = await DB.get('saves', game.id + ':auto');
  if (rec && rec.state) {
    await new Promise((r) => setTimeout(r, engine.kind === 'ejs' ? 400 : 0)); // let the core settle first
    try { engine.load(rec.state); toast('Picked up where you left off'); } catch (e) { console.warn(e); }
  }
}
// A 60 frames-a-second game on a 144 Hz screen can't show every frame for the same time (144 / 60 = 2.4), so
// motion stutters. The app asks Android for 60 Hz while a game plays; some devices keep a fixed rate anyway,
// and then only the device's display setting can fix it.
function checkScreenRate() {
  const times = [];
  const tick = (t) => {
    times.push(t);
    if (times.length < 90) { requestAnimationFrame(tick); return; }
    const gaps = times.slice(1).map((v, i) => v - times[i]).sort((a, b) => a - b);
    const hz = 1000 / gaps[Math.floor(gaps.length / 2)], ratio = hz / 60;
    console.log('screen refresh while playing:', hz.toFixed(1), 'Hz');
    if (hz > 66 && Math.abs(ratio - Math.round(ratio)) > 0.15 && Date.now() - store.get('hzHint', 0) > 864e5) {
      store.set('hzHint', Date.now());
      toast(`Your screen is staying at ${Math.round(hz)} Hz, which makes games stutter. For smooth games, set the screen refresh rate to Auto, 60 Hz or 120 Hz in your device’s display settings.`, 9000);
    }
  };
  requestAnimationFrame(tick);
}
let saving = null;
async function autosave() {
  if (!engine || !engine.ready || !game) return;
  if (saving) return saving;
  saving = (async () => {
    try {
      const state = await engine.save(); if (!state) return;
      const thumb = await engine.thumb();
      await DB.put('saves', { state, time: Date.now() }, game.id + ':auto');
      if (thumb) await DB.put('saves', thumb, game.id + ':thumb');
      stats.update(game.id, { auto: Date.now() });
    } catch (e) { console.warn('autosave', e); }
  })();
  try { await saving; } finally { saving = null; }
}
let runStart = 0, runAcc = 0;
function clockOn() { if (!runStart && engine && engine.ready && !paused && !document.hidden) runStart = Date.now(); }
function clockOff() { if (runStart) { runAcc += Date.now() - runStart; runStart = 0; } }
function recordStats() {
  if (!game) return;
  const running = !!runStart; clockOff();
  const prev = stats.get(game.id) || {};
  stats.update(game.id, { title: game.title, console: con.id, played: Date.now(), time: (prev.time || 0) + runAcc });
  runAcc = 0; if (running) clockOn();
}
setInterval(recordStats, 30000);

// ---------- save slots ----------
async function renderSlots() {
  const box = $('#slots'); box.textContent = '';
  for (let n = 1; n <= 4; n++) {
    const rec = await DB.get('saves', game.id + ':' + n);
    const row = el('div', 'slot'), th = el('div', 'thumb');
    if (rec && rec.thumb) th.style.backgroundImage = 'url("' + String(rec.thumb).replace(/["\\]/g, '') + '")'; else th.textContent = rec ? 'Saved' : 'Empty';
    const info = el('div');
    const acts = el('div', 'acts');
    const sv = el('button', 'mini go', 'Save here'); sv.type = 'button';
    sv.addEventListener('click', async () => {
      if (!engine || !engine.ready) { toast('Start the game first'); return; }
      const state = await engine.save();
      if (!state) { toast('This game can’t be saved right now'); return; }
      await DB.put('saves', { state, thumb: await engine.thumb(), time: Date.now() }, game.id + ':' + n);
      toast('Saved to slot ' + n); renderSlots();
    });
    const ld = el('button', 'mini', 'Load'); ld.type = 'button'; ld.disabled = !rec;
    ld.addEventListener('click', () => { if (!engine || !engine.ready) { toast('Start the game first'); return; } engine.load(rec.state); closeSheet(); toast('Loaded slot ' + n); });
    acts.append(sv, ld);
    info.append(el('div', 'n', 'Slot ' + n), el('div', 'd', rec ? 'Saved ' + ago(rec.time) : 'Nothing saved yet'), acts);
    row.append(th, info); box.append(row);
  }
}
const openSheet = () => { if (!game) return; renderSlots(); $('#slotSheet').classList.add('open'); $('#scrim').classList.add('on'); };
const closeSheet = () => { $('#slotSheet').classList.remove('open'); $('#playersSheet').classList.remove('open'); $('#scrim').classList.remove('on'); };
const openPlayers = () => { closeSheet(); renderPlayers(); $('#playersSheet').classList.add('open'); $('#scrim').classList.add('on'); };
$('#playersBtn').addEventListener('click', openPlayers);
$('#playersBtn2').addEventListener('click', openPlayers);
$('#playersClose').addEventListener('click', closeSheet);
function setPaused(p) {
  if (!engine || paused === p) return;
  paused = p; engine.pause(paused);
  if (p) clockOff(); else clockOn();
  $('#pauseBtn').classList.toggle('on', paused); badge(paused ? 'Paused' : ff ? 'Fast-forward' : '');
}
$('#saveBtn').addEventListener('click', openSheet);
$('#slotClose').addEventListener('click', closeSheet);
$('#scrim').addEventListener('click', closeSheet);
$('#pauseBtn').addEventListener('click', () => setPaused(!paused));
$('#ffBtn').addEventListener('click', () => {
  if (!engine) return;
  ff = !ff; engine.fast(ff); $('#ffBtn').classList.toggle('on', ff); badge(ff ? 'Fast-forward' : paused ? 'Paused' : '');
});
$('#resetBtn').addEventListener('click', () => { if (engine && engine.ready) { engine.reset(); toast('Reset'); } });

// ---------- touch controller visibility ----------
function applyPadVisibility() {
  const hide = !!settings().hidePad || autoHidden;
  $('#padwrap').hidden = hide && !editing;
  $('#padBtn').classList.toggle('on', !$('#padwrap').hidden);
  fit();
}
$('#padBtn').addEventListener('click', () => {
  const s = settings();
  if (autoHidden) { autoHidden = false; s.hidePad = false; } else s.hidePad = !s.hidePad;
  saveSettings(s); applyPadVisibility();
});
$('#resetBtn2').addEventListener('click', () => { closeSheet(); $('#resetBtn').click(); });
$('#padBtn2').addEventListener('click', () => { closeSheet(); $('#padBtn').click(); });
// a USB or Bluetooth controller hides the touch buttons (Controls > Game controller can turn this off)
const padName = (g) => g.id.replace(/\s*\(.*$/, '');
addEventListener('gamepadconnected', (e) => {
  if (settings().padAutoHide !== false && !editing) { autoHidden = true; applyPadVisibility(); toast(`${padName(e.gamepad)} connected. Touch controls hidden; tap Pad to bring them back.`); }
  else toast(`${padName(e.gamepad)} connected`);
});
addEventListener('gamepaddisconnected', () => {
  if (!gamepad.pads().length && autoHidden) { autoHidden = false; applyPadVisibility(); toast('Controller disconnected. Touch controls are back.'); }
});

// ---------- leaving: save progress first ----------
$('#back').addEventListener('click', async (e) => {
  e.preventDefault();
  const href = $('#back').href;
  if (engine && engine.ready) {
    toast('Saving your progress');
    await Promise.race([autosave(), new Promise((r) => setTimeout(r, 2500))]);
    try { engine.flush && engine.flush(); } catch (err) { /* ignore */ }
  }
  recordStats();
  location.href = href;
});
document.addEventListener('visibilitychange', () => {
  if (!engine) return;
  if (document.hidden) { if (!paused) $('#pauseBtn').click(); recordStats(); autosave(); }
});
addEventListener('pagehide', () => { if (S.salinkos) S.salinkos.frameRate(0); recordStats(); try { engine && engine.flush && engine.flush(); } catch (e) { /* ignore */ } });

// ---------- what each touch button presses, per game ----------
// e.g. Spy Hunter accelerates with Up: make A press Up. Several buttons can press the same input, so an
// input stays held while any button mapped to it is down.
let remap = {};
const held = new Map(), sent = new Map();
const targetsOf = (s) => (remap[s] && remap[s].length ? remap[s] : [s]);
function sendInput(s, v) {
  held.set(s, v);
  for (const t of targetsOf(s)) {
    let val = 0;
    for (const [src, hv] of held) if (hv && targetsOf(src).includes(t)) val = Math.max(val, hv);
    if ((sent.get(t) || 0) !== val) { sent.set(t, val); if (engine) engine.input(t, val); }
  }
}
function releaseAll() { for (const [t, v] of sent) if (v && engine) engine.input(t, 0); held.clear(); sent.clear(); }
const DIRS = [[4, 'Up', '↑'], [5, 'Down', '↓'], [6, 'Left', '←'], [7, 'Right', '→']];
function padInputs() { // directions plus this console's own buttons, in pad order
  const list = DIRS.map(([i, name, short]) => ({ i, name, short }));
  const seen = new Set(list.map((x) => x.i));
  for (const b of [...(con.pad.face || []), ...(con.pad.shoulders || []), ...(con.pad.center || [])]) {
    if (b && typeof b.i === 'number' && !seen.has(b.i)) { seen.add(b.i); list.push({ i: b.i, name: b.t, short: b.t }); }
  }
  return list;
}
function loadRemap() { remap = (game && store.get('btnmap:' + game.id, null)) || {}; paintSubs(); }
function paintSubs() {
  if (!ctl) return;
  const names = new Map(padInputs().map((x) => [x.i, x.short])), sub = {};
  for (const [s, ts] of Object.entries(remap)) sub[s] = ts.map((t) => names.get(t) || '?').join('+');
  ctl.setSub(sub);
}
function setRemap(s, targets) {
  releaseAll();
  if (!targets.length || (targets.length === 1 && targets[0] === s)) delete remap[s]; else remap[s] = targets;
  store.set('btnmap:' + game.id, Object.keys(remap).length ? remap : null);
  paintSubs();
}
function paintActions(it) {
  const wrap = $('#eActWrap');
  wrap.hidden = !game || !it || it.t !== 'btn';
  if (wrap.hidden) return;
  const box = $('#eActs'); box.textContent = '';
  $('#eActName').textContent = `${it.label} presses (${game.title} only)`;
  const cur = targetsOf(it.i);
  for (const x of padInputs()) {
    const b = el('button', null, x.name); b.type = 'button';
    b.setAttribute('aria-pressed', String(cur.includes(x.i)));
    b.addEventListener('click', () => {
      const now = targetsOf(it.i).slice(), at = now.indexOf(x.i);
      if (at >= 0) now.splice(at, 1); else now.push(x.i);
      if (!now.length) { toast(`${it.label} has to press something`); return; }
      setRemap(it.i, now);
      ctl.select(it.k); // the controller redrew; keep the button selected
      toast(`In ${game.title}, ${it.label} now presses ${now.map((t) => padInputs().find((p) => p.i === t).name).join(' + ')}`);
    });
    box.append(b);
  }
}

// ---------- layout editor ----------
let editing = false, pausedForEdit = false, saved = null;
const ITEM_NAMES = { dpad: 'D-pad', stick: 'Stick' };
function placeEditor() {
  const ed = $('#editor'); if (ed.hidden) return;
  const root = $('#root'), st = $('#stage');
  if (root.classList.contains('overlay')) { ed.style.top = '50px'; ed.style.maxHeight = 'calc(100% - 58px)'; }
  else { ed.style.top = st.offsetTop + 'px'; ed.style.maxHeight = Math.max(160, st.offsetHeight) + 'px'; }
}
function paintEditor() {
  const o = ctl.o;
  for (const b of $('#ePreset').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === o.preset));
  $('#eLook').hidden = !(S.SKINS && S.SKINS[con.id]);
  for (const b of $('#eLook').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === (o.look || 'real')));
  $('#eScale').value = o.scale; $('#eStick').value = o.stick; $('#eGap').value = o.gap; $('#eOp').value = o.opacity; $('#eSnap').checked = !!o.snap;
  $('#eWhere').textContent = `${con.name}, ${ctl.orient === 'landscape' ? 'sideways' : 'upright'} layout`;
  $('#eSave').textContent = 'Save for ' + con.name;
}
function openEditor() {
  if (!ctl || editing) return;
  editing = true; closeSheet();
  if (engine && !paused) { setPaused(true); pausedForEdit = true; }
  saved = { o: Object.assign({}, ctl.o) };
  applyPadVisibility();
  const ed = $('#editor'); ed.hidden = false; ed.classList.remove('min'); $('#eMin').textContent = 'Hide panel';
  $('#root').classList.add('editing');
  ctl.setEditing(true); paintEditor(); placeEditor();
}
function closeEditor() {
  editing = false; ctl.setEditing(false); $('#editor').hidden = true; $('#eSelWrap').hidden = true;
  $('#root').classList.remove('editing');
  applyPadVisibility();
  if (pausedForEdit) { setPaused(false); pausedForEdit = false; }
  if (editOnly) location.href = 'index.html#' + con.id;
}
function buildEditor() {
  const seg = $('#ePreset'); seg.textContent = '';
  for (const [k, p] of Object.entries(S.CTL_PRESETS)) {
    const b = el('button', null, p.label); b.type = 'button'; b.dataset.v = k;
    b.addEventListener('click', () => { ctl.applyPreset(k); paintEditor(); });
    seg.append(b);
  }
  $('#eLook').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; ctl.setLook(b.dataset.v); paintEditor(); });
  const live = (id, key, regen) => $(id).addEventListener('input', () => {
    ctl.o[key] = +$(id).value; if (key !== 'opacity') ctl.o.preset = 'custom';
    if (ctl.body && !ctl.custom && key !== 'opacity') ctl.regenerate(); // the real layout keeps its own spacing
    else if (regen) { ctl.regenerate(); ctl.custom = true; } else ctl.render();
    paintEditor();
  });
  live('#eScale', 'scale', false); live('#eStick', 'stick', false); live('#eGap', 'gap', true); live('#eOp', 'opacity', false);
  $('#eSnap').addEventListener('change', () => { ctl.o.snap = $('#eSnap').checked; ctl.render(); });
  ctl.onSelect = (it) => {
    $('#eSelWrap').hidden = !it; if (!it) return;
    $('#eSelName').textContent = 'Size of ' + (ITEM_NAMES[it.t] || it.label || 'button');
    $('#eSel').value = it.s;
    paintActions(it);
  };
  $('#eSel').addEventListener('input', () => ctl.resizeSelected(+$('#eSel').value));
  $('#eReset').addEventListener('click', () => { ctl.resetToDefault(); paintEditor(); $('#eSelWrap').hidden = true; toast('Back to the default layout. Save to keep it.'); });
  $('#eCancel').addEventListener('click', () => { ctl.reload(Object.assign({}, saved.o)); paintSubs(); closeEditor(); });
  $('#eSave').addEventListener('click', () => { S.saveCtlOpts(con.id, ctl.o, false); ctl.saveLayout(); toast('Saved for ' + con.name); closeEditor(); });
  $('#eSaveAll').addEventListener('click', () => {
    S.saveCtlOpts(con.id, ctl.o, true); ctl.saveLayout();
    toast('Sizes and spacing saved for every console. Button positions stay with ' + con.name + '.'); closeEditor();
  });
  $('#eMin').addEventListener('click', () => { const m = $('#editor').classList.toggle('min'); $('#eMin').textContent = m ? 'Show panel' : 'Hide panel'; });
}
$('#editBtn').addEventListener('click', openEditor);
$('#editBtn2').addEventListener('click', openEditor);

// ---------- boot ----------
addEventListener('hashchange', () => location.reload()); // another game or console was picked
function makeController() {
  const o = Object.assign({}, S.loadCtlOpts(con.id), { cid: con.id, onPress: () => plugins.emit('press') });
  ctl = new Controller($('#pad'), con.pad, o, sendInput);
  buildEditor();
  loadRemap();
}
(async () => {
  const id = location.hash.slice(1) || store.get('play', '');
  // layout editor without a game
  if (id.startsWith('edit-')) {
    con = consoleById(id.slice(5)) || S.CONSOLES[0]; editOnly = true;
    $('#title').firstChild.textContent = con.name; $('#sub').textContent = 'Controller layout';
    $('#back').href = 'index.html#' + con.id; document.title = 'Customize controls – SA LINK STATION';
    for (const b of document.querySelectorAll('.ingame,#padBtn,#editBtn')) b.hidden = true;
    plugins.emit('page', { page: 'play', console: con.id, title: '' }); plugins.startAll();
    message(con.name, 'Your game shows here. Drag the buttons to where your thumbs rest, then save.', []);
    fit(); makeController(); openEditor();
    return;
  }
  resumeWanted = store.get('resume', '') === id; store.set('resume', '');
  if (id === 'starlight') {
    const bin = atob((await loadScript('js/native/demo-rom.js'), window.NOVA_DEMO_ROM)), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    game = { id: 'starlight', console: 'segaMD', title: 'Starlight demo', name: 'starlight.md', blob: new Blob([bytes]) };
  } else if (id.startsWith('free-')) {
    try {
      const cat = await (await fetch('free/catalog.json')).json();
      const f = cat.find((x) => 'free-' + x.id === id);
      if (f) game = { id, console: f.console, title: f.title, name: f.file, blob: await (await fetch('free/' + f.file)).blob(), free: true };
    } catch (e) { game = null; }
  } else game = await DB.get('games', id);
  if (!game) { message('Game not found', 'It may have been removed from this device.', [{ label: 'Back to games', href: 'index.html' }]); return; }
  if (game.console === 'mame') { game.console = 'arcade'; game.core = game.core || 'mame2003_plus'; }
  con = consoleById(game.console);
  rotated = ['1', '3'].includes(dispPrefs().rotation);
  $('#keysBtn').hidden = !con.keyboard;
  $('#title').firstChild.textContent = game.title; $('#sub').textContent = con.name;
  $('#back').href = 'index.html#' + con.id;
  document.title = game.title + ' – SA LINK STATION';
  plugins.emit('page', { page: 'play', console: con.id, title: game.title }); plugins.startAll();
  autoHidden = settings().padAutoHide !== false && gamepad.pads().length > 0;
  makeController(); applyPadVisibility();
  stats.update(game.id, { title: game.title, console: con.id, played: Date.now() });

  const s = settings();
  const canEjs = BUILD.ejs && !con.soon && !(con.threads && !isolated);
  if (!canEjs && !(con.native && !BUILD.ejs)) {
    const why = con.soon ? `SA LINK STATION can’t run ${con.name} games yet. Your game and system files are kept and will be ready when support arrives.`
      : BUILD.ejs ? `${con.name} games need the Windows app for now.` : `${con.name} games play in the SA LINK STATION app for Android and Windows.`;
    const btns = [{ label: 'Back to games', href: 'index.html#' + con.id }];
    if (BUILD.releases && !con.soon) btns.unshift({ label: 'Get the app', href: BUILD.releases });
    message(con.soon ? `${con.name} isn’t playable yet` : 'This console needs the app', why, btns);
    return;
  }
  // system files (BIOS, firmware, keys) travel to the core as one archive
  const files = ((await DB.all('files')) || []).filter((f) => f.console === con.id);
  const missing = (con.bios || []).filter((b) => b.req && !files.some((f) => f.name === b.f || f.slot === b.f));
  if (canEjs && missing.length && !files.length) {
    message(`${con.name} needs a BIOS`, `Add ${missing.map((m) => m.f).join(' or ')} from your own console under Setup, then come back.`, [{ label: 'Open setup', href: 'index.html#' + con.id }]);
    return;
  }
  let bios = null;
  if (canEjs && files.length) {
    const parts = [];
    for (const f of files) parts.push({ name: f.name, bytes: new Uint8Array(await f.blob.arrayBuffer()) });
    bios = zipStore(parts);
  }
  engine = canEjs ? ejsEngine() : nativeEngine();
  try {
    await engine.start(game.blob, game.name || ('game.' + con.ext[0]), bios);
    engine.setVolume(s.volume);
  } catch (e) {
    console.error(e);
    message('Couldn’t start this game', String(e && e.message || e), [{ label: 'Back to games', href: 'index.html#' + con.id }]);
  }
})();
}
