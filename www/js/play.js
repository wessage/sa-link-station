// SA LINK STATION — player: runs a game with EmulatorJS cores (app builds) or the built-in Genesis engine
{
'use strict';
const { consoleById, DB, settings, saveSettings, zipStore, unzipAll, Controller, store, ago } = window.SALINK;
const BUILD = window.SALINK_BUILD || { ejs: false, platform: 'web' };
const $ = (s) => document.querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
let toastT = 0;
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2000); };
const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('missing ' + src)); document.body.append(s); });

let game = null, con = null, engine = null, ctl = null, paused = false, ff = false;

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
function fit() {
  const stage = $('#stage'), ar = con ? con.aspect : 4 / 3;
  const portraitPhone = matchMedia('(max-width:600px) and (orientation:portrait)').matches;
  if (portraitPhone) stage.style.height = Math.round(Math.min(stage.clientWidth / ar, innerHeight * 0.52)) + 'px'; else stage.style.height = '';
  const st = stage.getBoundingClientRect();
  let w = st.width, h = w / ar;
  if (h > st.height) { h = st.height; w = h * ar; }
  const s = $('#screen'); s.style.width = Math.floor(w) + 'px'; s.style.height = Math.floor(h) + 'px';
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
        EJS_player: '#game', EJS_core: con.core, EJS_gameUrl: new File([blob], name), EJS_gameName: game.id,
        EJS_pathtodata: 'ejs/', EJS_startOnLoaded: true, EJS_color: '#ffc83d', EJS_backgroundColor: '#0b1414',
        EJS_volume: s.volume, EJS_threads: !!(con.threads && isolated), EJS_askBeforeExit: false, EJS_fixedSaveInterval: 8000,
        EJS_startButtonName: 'Tap to start', EJS_alignStartButton: 'center',
        EJS_Buttons: { playPause: false, restart: false, mute: false, settings: false, fullscreen: false, saveState: false, loadState: false, screenRecord: false,
          gamepad: false, cheat: false, volume: false, saveSavFiles: false, loadSavFiles: false, quickSave: false, quickLoad: false, screenshot: false, cacheManager: false, exitEmulation: false },
        EJS_onGameStart: () => { this.ready = true; hideEjsChrome(); },
      });
      if (biosBlob) window.EJS_biosUrl = URL.createObjectURL(biosBlob);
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
      } catch (e) { /* no thumbnail */ }
      return '';
    },
    flush() { call((g) => g.saveSaveFiles && g.saveSaveFiles()); },
    setVolume(v) { try { window.EJS_emulator && window.EJS_emulator.setVolume && window.EJS_emulator.setVolume(v); } catch (e) { /* ignore */ } },
  };
}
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
  function pollPads() {
    let gp = null;
    try { gp = navigator.getGamepads ? Array.from(navigator.getGamepads()).find(Boolean) : null; } catch (e) { gp = null; }
    padBits = 0; if (!gp) return;
    const bt = (n) => !!(gp.buttons[n] && gp.buttons[n].pressed), ax = gp.axes || [];
    const set = (id) => { padBits |= 1 << MAP[id]; };
    if (bt(12) || ax[1] < -0.5) set(4); if (bt(13) || ax[1] > 0.5) set(5); if (bt(14) || ax[0] < -0.5) set(6); if (bt(15) || ax[0] > 0.5) set(7);
    if (bt(2)) set(1); if (bt(0)) set(0); if (bt(1)) set(8); if (bt(4)) set(10); if (bt(3)) set(9); if (bt(5)) set(11); if (bt(9)) set(3); if (bt(8)) set(2);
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
      canvas.hidden = false; ctx = canvas.getContext('2d', { alpha: false });
      message('Ready', `${game.title} is loaded.`, [{ label: 'Tap to start', on: () => { message(null); audioStart(); running = true; requestAnimationFrame(loop); } }]);
      this.ready = true;
    },
    input(i, v) { const bit = MAP[i]; if (bit === undefined) return; if (v > 0) touchBits |= 1 << bit; else touchBits &= ~(1 << bit); audioStart(); },
    pause(p) { if (A.ctx) (p ? A.ctx.suspend() : A.ctx.resume()).catch(() => {}); last = 0; },
    fast() {},
    reset() { sys.softReset(); },
    save() { return sys.saveState(false); },
    load(st) { sys.loadState(st); blit(); },
    async thumb() { try { const c = document.createElement('canvas'); c.width = 160; c.height = 120; c.getContext('2d').drawImage(canvas, 0, 0, 160, 120); return c.toDataURL('image/jpeg', 0.72); } catch (e) { return ''; } },
    flush: flushSram,
    setVolume(v) { if (A.gain) A.gain.gain.value = v; },
  };
}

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
const openSheet = () => { renderSlots(); $('#slotSheet').classList.add('open'); $('#scrim').classList.add('on'); };
const closeSheet = () => { $('#slotSheet').classList.remove('open'); $('#scrim').classList.remove('on'); };
$('#saveBtn').addEventListener('click', openSheet);
$('#slotClose').addEventListener('click', closeSheet);
$('#scrim').addEventListener('click', closeSheet);
$('#pauseBtn').addEventListener('click', () => {
  if (!engine) return;
  paused = !paused; engine.pause(paused);
  $('#pauseBtn').classList.toggle('on', paused); badge(paused ? 'Paused' : ff ? 'Fast-forward' : '');
});
$('#ffBtn').addEventListener('click', () => {
  if (!engine) return;
  ff = !ff; engine.fast(ff); $('#ffBtn').classList.toggle('on', ff); badge(ff ? 'Fast-forward' : paused ? 'Paused' : '');
});
$('#resetBtn').addEventListener('click', () => { if (engine && engine.ready) { engine.reset(); toast('Reset'); } });
$('#padBtn').addEventListener('click', () => {
  const s = settings(); s.hidePad = !s.hidePad; saveSettings(s); $('#padwrap').hidden = !!s.hidePad; fit();
});
$('#resetBtn2').addEventListener('click', () => { closeSheet(); $('#resetBtn').click(); });
$('#padBtn2').addEventListener('click', () => { closeSheet(); $('#padBtn').click(); });
$('#back').addEventListener('click', () => { try { engine && engine.flush && engine.flush(); } catch (e) { /* ignore */ } });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && engine && !paused) { $('#pauseBtn').click(); }
});

// ---------- boot ----------
(async () => {
  const id = location.hash.slice(1) || store.get('play', '');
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
  con = consoleById(game.console);
  $('#title').firstChild.textContent = game.title; $('#sub').textContent = con.name;
  $('#back').href = 'index.html#' + con.id;
  document.title = game.title + ' – SA LINK STATION';
  fit();
  const s = settings();
  document.documentElement.style.setProperty('--op', s.opacity);
  $('#padwrap').hidden = !!s.hidePad;
  ctl = new Controller($('#pad'), con.pad, s, (i, v) => engine && engine.input(i, v));
  fit();
  game.played = Date.now(); if (id !== 'starlight' && !game.free) DB.put('games', game);

  const canEjs = BUILD.ejs && !(con.threads && !isolated);
  if (!canEjs && !(con.native && !BUILD.ejs)) {
    const why = BUILD.ejs ? `${con.name} games need the Windows app for now.` : `${con.name} games play in the SA LINK STATION app for Android and Windows.`;
    const btns = [{ label: 'Back to games', href: 'index.html#' + con.id }];
    if (BUILD.releases) btns.unshift({ label: 'Get the app', href: BUILD.releases });
    message('This console needs the app', why, btns);
    return;
  }
  // system files
  const files = ((await DB.all('files')) || []).filter((f) => f.console === con.id);
  const missing = (con.bios || []).filter((b) => b.req && !files.some((f) => f.name === b.f));
  if (canEjs && missing.length && !files.length) {
    message(`${con.name} needs a BIOS`, `Add ${missing.map((m) => m.f).join(' or ')} from your own console in System files, then come back.`, [{ label: 'Add system files', href: 'index.html#' + con.id }]);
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
