// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — home page
// Sections: global search, continue playing, free games, console shelf, console page (games + setup),
// console manager, style and plugins, controls (touch defaults + physical controller mapping).
{
'use strict';
const S = window.SALINK;
const { consoleById, DB, store, settings, saveSettings, zipStore, hash, ago, sizeText, Controller, stats, playtime, look, plugins, gamepad } = S;
const BUILD = window.SALINK_BUILD || { ejs: false, platform: 'web' };
const $ = (s) => document.querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const btn = (cls, txt, on) => { const b = el('button', cls, txt); b.type = 'button'; if (on) b.addEventListener('click', on); return b; };
let toastT = 0;
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2400); };
S.toast = toast; // plugins use this too
const badge = (c) => { const b = el('span', 'cbadge', c ? c.short : '?'); if (c) b.style.setProperty('--c', c.color); return b; };

// ---------- which consoles can run here ----------
// emulators that can draw with Vulkan instead of OpenGL (chosen per game under Renderer)
const VK_CORES = ['dolphin', 'ppsspp']; // Flycast hands over pictures SA LINK OS can't copy yet
const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
const externalOn = (c) => !!(c && c.external && S.external && S.external.native);
// SA LINK OS: the emulation engine built into the Android app (js/salinkos.js)
const osOn = (c) => !!(c && c.os && S.salinkos && S.salinkos.has(c));
const osName = (c) => S.salinkos.name(c);
// which emulator plays a game: SA LINK OS when it can, unless the game is set to open in another app
const webOn = (c) => !!(c && BUILD.ejs && !c.soon && !(c.threads && !isolated));
// which emulator plays a game: SA LINK OS when it can, unless the game is set to another one
const engineOf = (g) => {
  const c = consoleById(g.console);
  if (g.engine === 'external' && externalOn(c)) return 'external';
  if (g.engine === 'web' && webOn(c) && !(c.os && c.os.own && osOn(c))) return 'web';
  if (osOn(c)) return 'os';
  return externalOn(c) ? 'external' : 'web';
};
// consoles whose games come from the phone's storage on SA LINK OS (big discs); the rest are copied into the app
const fromStorage = (c) => externalOn(c) || (osOn(c) && !c.os.copy);
// free games and the demo, as games SA LINK OS can play
function freeAsGame(id) {
  if (id === 'starlight') return { id, console: 'segaMD', title: 'Starlight demo', name: 'starlight.md', free: 'demo' };
  const f = free.find((x) => 'free-' + x.id === id);
  return f ? { id, console: f.console, title: f.title, name: f.file, free: 'free/' + f.file } : null;
}
function availability(c) {
  if (osOn(c)) return { ok: true, os: true, why: 'Plays here', long: `${osName(c)} plays ${c.name} games right here in SA LINK STATION` };
  if (c.soon && externalOn(c)) return { ok: true, external: true, why: 'Plays in ' + c.external.app, long: `${c.name} games open in ${c.external.app}, a separate emulator app on your phone` };
  if (c.soon) return { ok: false, why: 'Setup only', long: `SA LINK STATION can’t run ${c.name} games. They need a native emulator app with direct access to the graphics chip, which doesn’t exist in the form this app uses. Your files stay here in case that changes` };
  if (BUILD.ejs) {
    if (c.threads && !isolated) return { ok: false, why: 'Windows app only', long: 'Plays in the Windows app' };
    return { ok: true };
  }
  if (c.native) return { ok: true };
  if (c.threads) return { ok: false, why: 'Windows app only', long: 'Plays in the Windows app' };
  return { ok: false, why: 'Needs the app', long: 'Plays in the Android and Windows app' };
}
const statusOf = (c) => { const av = availability(c); return av.ok ? ['ok', av.external ? av.why : 'Plays here'] : c.soon ? ['soon', 'Setup only'] : ['opt', av.why]; };

// ---------- data ----------
const DEMO = { id: 'starlight', console: 'segaMD', title: 'Starlight demo', builtin: true, author: 'SA LINK STATION', kind: 'Demo',
  about: 'The demo cartridge that comes with the console.', license: 'Free to share', size: Math.round(((window.NOVA_DEMO_ROM || '').length * 3) / 4) };
let games = [], files = [], free = [], current = null, preview = null;
async function load() {
  // which SA LINK OS emulators this copy of the app has (Android)
  if (S.salinkos) { S.salinkos.frameRate(0); await Promise.race([S.salinkos.ready(), new Promise((r) => setTimeout(r, 3000))]); }
  games = (await DB.all('games')) || [];
  files = ((await DB.all('files')) || []).filter((f) => f.console !== '_look');
  // games added to the short-lived separate MAME console move to Arcade, still on MAME 2003-Plus
  for (const g of games.filter((x) => x.console === 'mame')) { g.console = 'arcade'; g.core = g.core || 'mame2003_plus'; await DB.put('games', g); }
  try { const r = await fetch('free/catalog.json'); if (r.ok) free = await r.json(); } catch (e) { free = []; }
  if (!Array.isArray(free)) free = [];
}
const freeList = () => [DEMO, ...free];
const kindOf = (f) => f.kind || (f.builtin ? 'Demo' : 'Open source');
const libId = (f) => 'lib-' + f.id;
const inLibrary = (f) => f.builtin || games.some((g) => g.id === libId(f));
const freePlayId = (f) => (f.builtin ? f.id : 'free-' + f.id);
const freeFor = (id) => freeList().filter((g) => g.console === id);
const gamesFor = (id) => games.filter((g) => g.console === id).sort((a, b) => lastPlayed(b) - lastPlayed(a) || a.title.localeCompare(b.title));
const lastPlayed = (g) => { const s = stats.get(g.id); return (s && s.played) || g.played || 0; };

function play(id, resume) {
  const g = games.find((x) => x.id === id) || freeAsGame(id);
  if (g && engineOf(g) === 'os') { playOs(g, resume); return; }
  if (g && engineOf(g) === 'external') { playExternal(g); return; }
  store.set('resume', resume ? id : '');
  store.set('play', id);
  location.href = 'play.html#' + id;
}
// ---------- games that open in another emulator app (Android) ----------
function info(title, text, buttons, pre) {
  $('#infoTitle').textContent = title; $('#infoText').textContent = text;
  const lp = $('#infoPre'); lp.hidden = !pre; lp.textContent = pre || '';
  if (pre) setTimeout(() => { lp.scrollTop = lp.scrollHeight; }, 50);
  const box = $('#infoBtns'); box.textContent = '';
  for (const b of buttons || []) box.append(btn(b.go ? 'mini go' : 'mini', b.label, () => { closeSheets(); if (b.on) b.on(); }));
  openSheet('infoSheet');
}
function notInstalled(c) {
  const x = c.external;
  info(`${x.app} isn’t installed`, `${c.name} games play in ${x.app}, a free emulator app. Install ${x.app}${x.site ? '' : ' from its official website'}, open it once to set it up${c.id === 'switch' ? ' (it asks for your prod.keys and firmware)' : ''}, then come back and tap Play.`,
    x.site ? [{ label: `Get ${x.app}`, go: true, on: () => { location.href = x.site; } }, { label: 'Close' }] : [{ label: 'OK', go: true }]);
}
async function playExternal(g) {
  const c = consoleById(g.console), x = c.external;
  if (!g.uri) { // added before Citron/Dolphin support: the copy lives inside SA LINK STATION, where other apps can't read it
    info(`Add ${g.title} again`, `This copy is stored inside SA LINK STATION, and ${x.app} can’t open files from here. Remove it${g.size ? ` to free ${sizeText(g.size)}` : ''}, then tap Add games and pick the game from your phone’s storage.`,
      [{ label: 'Remove this copy', go: true, on: async () => { await DB.del('games', g.id); games = games.filter((y) => y.id !== g.id); refreshAll(); toast('Removed ' + g.title); } }, { label: 'Not now' }]);
    return;
  }
  try {
    const r = await S.external.launch(g.uri, x.targets);
    const app = (x.targets.find((t) => t.package === (r && r.package)) || { name: x.app }).name;
    stats.update(g.id, { title: g.title, console: g.console, played: Date.now() });
    toast(`Opening ${g.title} in ${app}`);
  } catch (e) { notInstalled(c); }
}
async function addExternal(c) {
  let r;
  try { r = await S.external.pick(); } catch (e) { toast('Couldn’t open the file picker'); return; }
  const picked = (r && r.files) || [];
  // SA LINK OS unpacks .zip, .7z and .rar games itself; other emulator apps read games as they are, so for
  // those a .7z or .rar has to be unpacked first
  const unpacks = !externalOn(c) && S.salinkos && S.salinkos.can('unpack');
  const packed = unpacks ? [] : picked.filter((f) => /\.(7z|rar)$/i.test(f.name || ''));
  const list = picked.filter((f) => !packed.includes(f));
  if (packed.length) {
    info(packed.length === 1 ? `Unpack ${cleanTitle(packed[0].name || 'this game')} first` : 'Unpack these games first',
      `${packed.map((f) => f.name).join(', ')} ${packed.length === 1 ? 'is a packed archive' : 'are packed archives'}. ${c.name} games have to be unpacked to play: open the file in a file manager app (Files by Google, ZArchiver or similar), extract it, then tap Add games and pick the game file inside${c.ext.length ? ` (${c.ext.filter((x) => !/^(zip|7z|rar)$/.test(x)).map((x) => '.' + x).join(', ')})` : ''}. Zip files work as they are.`,
      [{ label: 'OK', go: true }]);
  }
  for (const f of list) {
    const id = 'x' + hash(new TextEncoder().encode(f.uri), c.id.slice(0, 2)).replace(/[^a-z0-9]/gi, '');
    const g = { id, console: c.id, title: cleanTitle(f.name || 'Game'), name: f.name, size: f.size > 0 ? f.size : 0, uri: f.uri, external: true, added: Date.now() };
    await DB.put('games', g);
    games = games.filter((x) => x.id !== id).concat(g);
  }
  refreshAll();
  if (list.length) toast(list.length === 1 ? `Added ${cleanTitle(list[0].name || 'game')}. It stays in your phone’s storage.` : `Added ${list.length} games`);
}

// ---------- games that play on SA LINK OS (Android) ----------
async function playOs(g, resume) {
  const c = consoleById(g.console), core = S.salinkos.coreFor(c, g);
  const name = c.os.alt && core === c.os.alt.core ? `${osName(c)} (${c.os.alt.name})` : osName(c);
  const target = {};
  if (g.uri) target.uri = g.uri;
  else if (c.os.copy) { // a game the app keeps: copied into SA LINK OS's games folder the first time it plays
    let blob = g.blob;
    try {
      if (!blob && g.free === 'demo') blob = new Blob([Uint8Array.from(atob(window.NOVA_DEMO_ROM || ''), (ch) => ch.charCodeAt(0))]);
      else if (!blob && g.free) blob = await (await fetch(g.free)).blob();
      if (!blob) throw new Error('This game’s file is missing. Remove it and add it again.');
      target.path = await S.salinkos.stage(g, c, blob, (p, total) => { if (total > 8 << 20) toast(`Getting ${g.title} ready for ${name} (first time only): ${Math.round(p * 100)}%`); });
    } catch (e) {
      info(`${g.title} couldn’t start`, (e && e.message) || 'The game couldn’t be copied for SA LINK OS.', [{ label: 'OK', go: true }]);
      return;
    }
  }
  if (!target.uri && !target.path) { // added as a copy inside the app, which the emulator can't open
    info(`Add ${g.title} again`, `This copy is stored inside SA LINK STATION, where ${name} can’t open it. Remove it${g.size ? ` to free ${sizeText(g.size)}` : ''}, then tap Add games and pick the game from your phone’s storage. It stays there and plays from there.`,
      [{ label: 'Remove this copy', go: true, on: async () => { await DB.del('games', g.id); games = games.filter((y) => y.id !== g.id); refreshAll(); toast('Removed ' + g.title); } }, { label: 'Not now' }]);
    return;
  }
  // system files from Setup go into the emulator's system folder under the names it looks for
  const bios = [], mine = files.filter((f) => f.console === c.id);
  // without a mapping, a file filling one of the console's Setup slots goes into the system folder under that name
  const slotName = (f) => { const s = (c.bios || []).find((b) => !b.folder && !b.any && (f.slot === b.f || base(f.name) === b.f.toLowerCase())); return s ? s.f : null; };
  for (const f of mine) {
    const path = c.os.bios ? c.os.bios(f.name) : slotName(f);
    if (!path || !f.blob) continue;
    const bf = (c.bios || []).find((x) => x.f.toLowerCase() === base(path));
    if (bf && slotProblem(bf, f.size || 0)) continue; // a wrong file in the slot would stop the emulator
    bios.push({ path, blob: f.blob, stamp: `${f.key}|${f.size || f.blob.size}|${f.added || 0}` });
  }
  const missing = (c.bios || []).filter((b) => b.req && !b.folder && !b.any && !bios.some((x) => base(x.path) === b.f.toLowerCase()));
  if (missing.length && !c.os.hle) {
    info(`${c.name} needs a BIOS`, `Add ${missing.map((m) => m.f).join(' or ')} from your own console under Setup, then tap Play again.`, [{ label: 'OK', go: true }]);
    return;
  }
  const options = (c.os.options || []).slice();
  // safe mode (Dolphin): no fast memory tricks and one CPU thread; slower, but avoids the most common crashes
  if (g.safe && c.os.core === 'dolphin') options.push('dolphin_fastmem=disabled', 'dolphin_fastmem_arena=disabled', 'dolphin_main_cpu_thread=disabled');
  const needed = (c.bios || []).filter((b) => b.req && c.os.bios);
  if (c.os.hle && needed.some((b) => !bios.some((x) => base(x.path) === b.f.toLowerCase()))) {
    options.push(...c.os.hle);
    toast(`Playing without ${needed.map((b) => b.f).join(', ')}. Add it under Setup if a game doesn’t start.`);
  }
  // the controller layout, sizes and button choices travel with the game. Android keeps a copy of everything
  // sent with play() while the game runs and closes the app if that copy is too big, so it stays small.
  const graphics = g.graphics || 'auto';
  const prefs = {};
  let prefsSize = 0;
  try {
    const all = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), v = localStorage.getItem(k); if (k.startsWith('salink:') && v && v.length < 65536) all.push([k, v]); }
    all.sort((a, b) => a[1].length - b[1].length);
    for (const [k, v] of all) { if (prefsSize + v.length > 150000) break; prefs[k] = v; prefsSize += k.length + v.length; }
  } catch (e) { /* none */ }
  // the system files go across first, in small pieces, and only when they changed since the last game
  let inline = [];
  try {
    if (S.salinkos.can('systemFiles')) await S.salinkos.putSystem(bios);
    else {
      for (const x of bios) inline.push({ path: x.path, data: await S.salinkos.b64(x.blob) });
      if (inline.reduce((n, x) => n + x.data.length, 0) > 400000) {
        info('Update SA LINK STATION', `${c.name}’s system files are too big for this version of the app to pass to ${name}. Update the app (Check for updates, under Updates), then tap Play again.`, [{ label: 'OK', go: true }]);
        return;
      }
    }
  } catch (e) {
    info(`${name} couldn’t start`, (e && e.message) || 'The system files couldn’t be copied.', [{ label: 'OK', go: true }]);
    return;
  }
  // packed games (.zip, .7z, .rar) are unpacked by SA LINK OS before the emulator opens them
  const packedGame = /\.(zip|7z|rar)$/i.test(target.path || g.name || '');
  const unzip = S.salinkos.can('unpack') ? packedGame : !!target.uri && /\.zip$/i.test(g.name || '');
  const vulkan = g.api === 'vulkan' && VK_CORES.includes(core) && S.salinkos.can('vulkan');
  stats.update(g.id, { title: g.title, console: c.id, played: Date.now() });
  let r;
  try {
    r = await S.salinkos.play({ ...target, unzip, exts: c.ext.filter((x) => !/^(zip|7z|rar)$/.test(x)), name: g.name || '', console: c.id, title: g.title, gameId: g.id, core, vulkan, engine: name, resume: !!resume, options, bios: inline, prefs: JSON.stringify(prefs), graphics });
  } catch (e) {
    info(`${name} couldn’t start`, (e && e.message) || 'Something went wrong starting the emulator.', [{ label: 'OK', go: true }]);
    return;
  }
  r = r || {};
  const prev = stats.get(g.id) || {}, patch = { played: Date.now(), time: (prev.time || 0) + (r.playedMs || 0) };
  if (r.saved) patch.auto = Date.now();
  stats.update(g.id, patch);
  if (r.thumb && String(r.thumb).startsWith('data:image/')) { try { await DB.put('saves', r.thumb, g.id + ':thumb'); } catch (e) { /* no picture */ } }
  if (r.graphics && r.graphics !== graphics && games.includes(g)) { g.graphics = r.graphics === 'auto' ? undefined : r.graphics; await DB.put('games', g); } // changed in the game's menu
  refreshAll();
  // Vulkan didn't work for this game: back to OpenGL in one tap
  if (r.error && vulkan) {
    info(`${g.title} didn’t start`, `${r.error} It’s set to draw with Vulkan; OpenGL works on every phone, so try that.`,
      [{ label: 'Try with OpenGL', go: true, on: async () => { g.api = undefined; if (games.includes(g)) await DB.put('games', g); play(g.id, false); } }, { label: 'Not now' }]);
    return;
  }
  // a game the console's own core can't play yet: offer the backup core, and keep it for this game
  const alt = c.os.alt;
  if (r.error && alt && core !== alt.core && /mapper|can.t open \./i.test(r.error) && S.salinkos.hasCore(alt.core)) {
    info(`Play ${g.title} with ${alt.name}?`, `${r.error.replace(/ Set Emulator to .*$/, '')} ${alt.name} can play it, and ${g.title} will keep using it.`,
      [{ label: `Play with ${alt.name}`, go: true, on: async () => { g.osCore = alt.core; g.osCoreGen = c.os.gen; if (games.includes(g)) await DB.put('games', g); play(g.id, false); } }, { label: 'Not now' }]);
    return;
  }
  if (!r.done) { const last = await S.salinkos.lastSession(); if (last && last.crashed) crashReport(last); }
}
// the last game closed without warning: show where the emulator stopped (from its log)
function crashReport(last) {
  const g = games.find((x) => x.id === last.gameId);
  const btns = [];
  if (g) btns.push({ label: 'Try again', go: true, on: () => play(g.id, false) });
  const gc = g && consoleById(g.console);
  if (g && !g.safe && gc && gc.os && gc.os.core === 'dolphin') btns.unshift({ label: 'Try safe mode', go: true, on: async () => { g.safe = true; await DB.put('games', g); toast(`${g.title} starts in safe mode: slower, but steadier`); play(g.id, false); } });
  if (g && g.api === 'vulkan') btns.unshift({ label: 'Switch to OpenGL', go: true, on: async () => { g.api = undefined; await DB.put('games', g); toast(`${g.title} draws with OpenGL again`); play(g.id, false); } });
  btns.push({ label: 'Copy details', on: () => { try { navigator.clipboard.writeText(last.log || ''); toast('Copied'); } catch (e) { toast('Couldn’t copy'); } } });
  btns.push({ label: 'Close' });
  info(`${last.engine || 'SA LINK OS'} closed`, `${last.title || 'The game'} stopped without warning and Android closed it. The details below show what the emulator was doing when it stopped.`, btns, last.log || 'Nothing was logged.');
}
// after the app starts: a game waiting to start again, or a report about the last one
async function osAfterStart() {
  if (!S.salinkos || !S.salinkos.native) return;
  const p = await S.salinkos.pending();
  const g = p && p.gameId && games.find((x) => x.id === p.gameId);
  if (g) { toast(`Starting ${g.title}`); setTimeout(() => play(g.id, false), 700); return; }
  const last = await S.salinkos.lastSession();
  if (last && last.crashed) crashReport(last);
}

async function thumbFor(id) { try { return await DB.get('saves', id + ':thumb'); } catch (e) { return null; } }
function progressText(id) {
  const s = stats.get(id); if (!s || !s.played) return '';
  return `Played ${ago(s.played)}` + (s.time ? `, ${playtime(s.time)} in all` : '');
}

// ---------- continue playing ----------
async function renderContinue() {
  const all = stats.all(), box = $('#continue'), wrap = $('#continueWrap');
  const exists = (id) => id === 'starlight' || games.some((g) => g.id === id) || free.some((f) => 'free-' + f.id === id);
  const list = Object.entries(all).filter(([id, s]) => s.played && exists(id)).sort((a, b) => b[1].played - a[1].played).slice(0, 10);
  box.textContent = ''; wrap.hidden = !list.length;
  for (const [id, s] of list) {
    const c = consoleById(s.console);
    const card = btn('ccard glass', null, () => play(id, !!s.auto));
    const shot = el('span', 'shot');
    const th = await thumbFor(id);
    if (typeof th === 'string' && th.startsWith('data:image/')) shot.style.backgroundImage = `url("${String(th).replace(/["\\]/g, '')}")`; else shot.append(el('span', null, c ? c.name : ''));
    shot.append(badge(c), el('span', 'go', s.auto ? 'Resume' : 'Play'));
    const info = el('span', 'info');
    info.append(el('span', 't', s.title || id), el('span', 'm', progressText(id)));
    card.setAttribute('aria-label', `${s.auto ? 'Resume' : 'Play'} ${s.title || id}`);
    card.append(shot, info); box.append(card);
  }
}

// ---------- free games ----------
function freeCard(f) {
  const c = consoleById(f.console); if (!c) return null;
  const av = availability(c), card = el('article', 'fcard glass');
  const band = el('div', 'band'); band.style.setProperty('--c', c.color);
  band.append(badge(c), el('span', 'kind', kindOf(f)));
  const body = el('div', 'body');
  const lic = el('div', 'lic', f.license + '. ');
  if (!f.builtin) { const a = el('a', null, 'License'); a.href = 'free/licenses/' + encodeURIComponent(f.id) + '.txt'; a.target = '_blank'; a.rel = 'noopener'; lic.append(a); }
  body.append(el('div', 't', f.title), el('div', 'by', 'by ' + f.author), lic,
    el('div', 'st', `${sizeText(f.size || 0)}, ${inLibrary(f) && !f.builtin ? 'saved on this device' : av.ok ? 'plays here' : av.why.toLowerCase()}`));
  const acts = el('div', 'acts');
  const p = btn('play', 'Play', () => play(inLibrary(f) && !f.builtin ? libId(f) : freePlayId(f)));
  p.disabled = !av.ok; if (!av.ok) p.title = av.long;
  acts.append(p);
  if (!f.builtin) {
    const a = btn('ghost', inLibrary(f) ? 'Added' : 'Add', () => addFree(f, a));
    a.disabled = inLibrary(f); a.setAttribute('aria-label', inLibrary(f) ? `${f.title} is in your games` : `Add ${f.title} to your games`);
    acts.append(a);
  }
  body.append(acts); card.append(band, body);
  return card;
}
function renderFreeStrip() {
  const box = $('#freeStrip'); box.textContent = '';
  for (const f of freeList()) { const c = freeCard(f); if (c) box.append(c); }
  $('#freeWrap').hidden = !box.children.length;
}
// "Add" keeps a copy on this device, so it plays offline and shows up under your games
async function addFree(f, b) {
  try {
    if (b) { b.disabled = true; b.textContent = 'Adding'; }
    const r = await fetch('free/' + f.file); if (!r.ok) throw new Error('download failed');
    const blob = await r.blob();
    const g = { id: libId(f), console: f.console, title: f.title, name: f.file, blob, size: blob.size, added: Date.now(), author: f.author, license: f.license, kind: kindOf(f), freeId: f.id };
    await DB.put('games', g);
    games = games.filter((x) => x.id !== g.id).concat(g);
    toast(`Added ${f.title} to your games`);
  } catch (e) { toast(`Couldn’t add ${f.title}. Check your connection and try again.`); }
  refreshAll();
}

// ---------- console shelf ----------
function shelfState() { return Object.assign({ added: [], hidden: [] }, store.get('shelf', {})); }
function renderGrid() {
  const grid = $('#grid'); grid.textContent = '';
  const list = S.shelfConsoles();
  for (const c of list) {
    const av = availability(c), n = gamesFor(c.id).length + freeFor(c.id).filter((f) => !inLibrary(f) || f.builtin).length;
    const t = btn('cart' + (av.ok ? '' : ' off') + (c.soon && !av.ok ? ' soon' : ''), null, () => select(c.id, true));
    t.style.setProperty('--c', c.color);
    t.setAttribute('aria-current', String(!!current && current.id === c.id));
    const lab = el('span', 'lab');
    lab.append(el('span', 's', c.short), el('span', 'n', c.name), el('span', 'c', av.ok ? (n ? n + (n === 1 ? ' game' : ' games') : 'No games yet') : av.why));
    t.append(lab);
    grid.append(t);
  }
  const add = btn('cart addc', null, () => openSheet('conSheet'));
  add.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  add.append(el('span', null, 'Add console'));
  grid.append(add);
  const playable = list.filter((c) => availability(c).ok).length;
  $('#shelfSub').textContent = `${list.length} consoles on your shelf, ${playable} play right here. Add your own game files to any of them.`;
}

// ---------- console page ----------
function select(id, open) {
  const c = consoleById(id) || S.shelfConsoles()[0] || S.CONSOLES[0];
  current = c;
  store.set('console', c.id);
  try { history.replaceState(null, '', '#' + c.id); } catch (e) { /* file:// */ }
  $('#dBadge').textContent = c.short; $('#dBadge').style.setProperty('--c', c.color);
  $('#dName').textContent = c.name; $('#dFull').textContent = c.full;
  const [cls, txt] = statusOf(c); const chip = $('#dStatus'); chip.className = 'chip ' + cls; chip.textContent = txt;
  const fx = $('#dExt'); fx.textContent = '';
  for (const x of c.ext) fx.append(el('code', null, '.' + x));
  const av = availability(c), notes = [];
  if (!av.ok) notes.push(av.long + (c.soon ? '.' : '. You can add games now and they’ll be ready there.'));
  if (av.external) notes.push(`${av.long}. Add games from your phone’s storage; they stay where they are and ${c.external.app} opens them.`);
  if (av.os && fromStorage(c)) notes.push(`${av.long}. Add games from your phone’s storage; they stay where they are and play from there.${externalOn(c) ? ` To open a game in ${c.external.app} instead, change its Emulator.` : ''}`);
  else if (av.os && c.os && c.os.own) notes.push(`${av.long}. It's SA LINK STATION's own emulator, written from scratch for this app.`);
  else if (av.os) notes.push(`${av.long}, natively: smoother and cooler than the web emulators.${webOn(c) ? ' To play a game on a web emulator instead, change its Emulator.' : ''}`);
  if (c.note && !av.os) notes.push(c.note + '.');
  $('#dWarn').hidden = !notes.length; $('#dWarn').textContent = notes.join(' ');
  const tok = (select.tok = (select.tok || 0) + 1);
  if (av.external) { // check the emulator app is there
    const pkgs = [...new Set(c.external.targets.map((t) => t.package))];
    S.external.installed(pkgs).then((found) => {
      if (current !== c || select.tok !== tok) return;
      const b = btn('small', found.length ? `Open ${(c.external.targets.find((t) => found.includes(t.package)) || {}).name || c.external.app}` : `Get ${c.external.app}`, () => {
        if (found.length) S.external.open(found[0]).catch(() => notInstalled(c)); else notInstalled(c);
      });
      b.style.marginTop = '8px'; $('#dWarn').append(document.createElement('br'), b);
    });
  }
  $('#addFolderBtn').hidden = !!(av.external || (av.os && fromStorage(c)));
  $('#editLayout').href = 'play.html#edit-' + c.id;
  $('#hideConsole').textContent = c.extra ? 'Remove from shelf' : 'Hide from shelf';
  renderFree(); renderGames(); renderFiles(); renderPreview(); renderGrid(); renderRoom();
  if (open) $('#detail').classList.add('open');
}
// the game room: this console beside a TV, its games as cartridges on a shelf (NES and SNES so far)
function renderRoom() {
  const box = $('#room'), c = current;
  if (!S.room || !S.room.has(c)) { box.hidden = true; if (S.room && S.room.cur) { S.room.cur.destroy(); S.room.cur = null; } return; }
  box.hidden = false;
  const mine = gamesFor(c.id).map((g) => ({ id: g.id, title: g.title, name: g.name, freeId: g.freeId, sub: g.freeId ? kindOf(g) : '' }));
  const fr = freeFor(c.id).filter((f) => f.builtin || !inLibrary(f)).map((f) => ({ id: freePlayId(f), title: f.title, builtin: true, sub: `${kindOf(f)} by ${f.author}` }));
  const list = [...mine, ...fr], last = store.get('roomPick:' + c.id, '');
  S.room.mount(box, c, list, {
    start: Math.max(0, list.findIndex((g) => g.id === last)),
    available: () => availability(c),
    canResume: (id) => { const s = stats.get(id) || {}; const g = games.find((x) => x.id === id); return !!s.auto && !(g && engineOf(g) === 'external'); },
    onPlay: (id, resume) => play(id, resume),
    onPick: (g) => store.set('roomPick:' + c.id, g.id),
    toast,
  });
}
function renderFree() {
  const box = $('#free'), list = freeFor(current.id);
  box.textContent = ''; $('#freeHead').hidden = box.hidden = !list.length;
  const av = availability(current);
  for (const f of list) {
    const row = el('div', 'game'), info = el('div');
    info.append(el('div', 't', f.title), el('div', 'm', `${kindOf(f)} by ${f.author}. ${f.license}. ${sizeText(f.size || 0)}`));
    const acts = el('div', 'acts');
    const p = btn('play', 'Play', () => play(inLibrary(f) && !f.builtin ? libId(f) : freePlayId(f)));
    p.disabled = !av.ok;
    acts.append(p);
    if (!f.builtin && !inLibrary(f)) { const a = btn('ghost', 'Add', () => addFree(f, a)); a.setAttribute('aria-label', 'Add ' + f.title); acts.append(a); }
    const th = el('div', 'th'); th.append(badge(current));
    row.append(th, info, acts); box.append(row);
  }
}
function renderGames() {
  const box = $('#games'); box.textContent = '';
  const list = gamesFor(current.id), av = availability(current);
  if (!list.length) {
    box.append(el('div', 'empty', osOn(current) && fromStorage(current) ? `None yet. Tap Add games and pick ${current.name} games from your phone’s storage.` : current.soon
      ? `None yet. Add ${current.name} games now and they’ll be ready when support arrives.`
      : `None yet. Tap Add games and pick ${current.name} game files, or add a whole folder.`));
    return;
  }
  for (const g of list) box.append(gameRow(g, av));
}
// a game on a console that can't run here says why when tapped, instead of a dead grey button
function playButton(id, resume, av) {
  if (av.ok) return btn('play', resume ? 'Resume' : 'Play', () => play(id, resume));
  return btn('ghost', av.why === 'Setup only' ? 'Can’t play yet' : av.why, () => toast(av.long + '.'));
}
function gameRow(g, av) {
  const s = stats.get(g.id) || {};
  const row = el('div', 'game'), th = el('div', 'th'), info = el('div');
  thumbFor(g.id).then((t) => { if (typeof t === 'string' && t.startsWith('data:image/')) th.style.backgroundImage = `url("${String(t).replace(/["\\]/g, '')}")`; else th.append(badge(consoleById(g.console))); });
  const meta = [g.freeId ? kindOf(g) : sizeText(g.size || 0)];
  const eng = engineOf(g);
  if (eng === 'os' && fromStorage(consoleById(g.console))) meta.push(g.uri ? 'on your phone' : 'stored inside this app: add it again to play');
  else if (eng === 'external') meta.push(g.uri ? `on your phone, opens in ${consoleById(g.console).external.app}` : 'stored inside this app: add it again to play');
  const pt = progressText(g.id); if (pt) meta.push(pt);
  if (s.auto) meta.push('progress saved');
  const t = el('div', 't', g.title);
  if (g.freeId) t.append(el('span', 'tag free', 'Free'));
  info.append(t, el('div', 'm', meta.join(', ')));
  const c = consoleById(g.console);
  if (c && osOn(c) && webOn(c) && !c.os.own) { // SA LINK OS or one of the web emulators
    const lab = el('label', 'coresel'), sel = el('select');
    lab.append(el('span', null, 'Emulator'), sel);
    const alt = c.os.alt && S.salinkos.hasCore(c.os.alt.core) ? c.os.alt : null;
    const opts = [['os', osName(c)], ...(alt ? [['os:' + alt.core, `${osName(c)} (${alt.name})`]] : []),
      ...(c.cores ? c.cores.map(([v, n]) => ['web:' + v, n + ' (web)']) : [['web:' + c.core, 'Web emulator']])];
    for (const [v, n] of opts) { const o = el('option', null, n); o.value = v; sel.append(o); }
    const osCore = S.salinkos.coreFor(c, g);
    sel.value = eng === 'web' ? 'web:' + (g.core || c.core) : alt && osCore === alt.core ? 'os:' + alt.core : 'os';
    sel.addEventListener('change', async () => {
      if (sel.value === 'os') { g.engine = undefined; g.osCore = undefined; }
      else if (sel.value.startsWith('os:')) { g.engine = undefined; g.osCore = sel.value.slice(3); }
      else { g.engine = 'web'; const v = sel.value.slice(4); g.core = v === c.core ? undefined : v; }
      await DB.put('games', g);
      toast(`${g.title} will play on ${sel.options[sel.selectedIndex].text}`);
      renderGames();
    });
    info.append(lab);
  } else if (c && c.os && c.os.own && osOn(c)) { // our own emulator: nothing to pick, just say which one plays it
    const core = S.salinkos.coreFor(c, g), alt = c.os.alt;
    const lab = el('label', 'coresel');
    lab.append(el('span', null, 'Emulator'), el('span', 'coreval', alt && core === alt.core ? `${osName(c)} (${alt.name} backup)` : osName(c)));
    info.append(lab);
  } else if (c && c.cores) { // arcade: pick which emulator runs this game
    const lab = el('label', 'coresel'), sel = el('select');
    lab.append(el('span', null, 'Emulator'), sel);
    for (const [v, n] of c.cores) { const o = el('option', null, n); o.value = v; sel.append(o); }
    sel.value = g.core || c.core;
    sel.addEventListener('change', async () => {
      g.core = sel.value === c.core ? undefined : sel.value;
      await DB.put('games', g);
      toast(`${g.title} will run on ${sel.options[sel.selectedIndex].text}`);
    });
    info.append(lab);
  }
  if (c && osOn(c) && eng === 'os' && ['dolphin', 'ppsspp', 'flycast', 'mupen64plus_next'].includes(c.os.core)) { // 3D consoles: how the game looks against how smoothly it runs
    const lab = el('label', 'coresel'), sel = el('select');
    lab.append(el('span', null, 'Graphics'), sel);
    for (const [v, n] of [['auto', 'Auto (fits this device)'], ['0', 'Smooth (fastest)'], ['1', 'Balanced'], ['2', 'Sharp (best looking)']]) { const o = el('option', null, n); o.value = v; sel.append(o); }
    sel.value = g.graphics || 'auto';
    sel.addEventListener('change', async () => {
      g.graphics = sel.value === 'auto' ? undefined : sel.value;
      await DB.put('games', g);
      toast(sel.value === 'auto' ? `${g.title}: SA LINK OS picks the graphics and lowers them if the game runs slow` : `${g.title} will use ${sel.options[sel.selectedIndex].text} graphics`);
    });
    info.append(lab);
  }
  if (c && osOn(c) && eng === 'os' && VK_CORES.includes(S.salinkos.coreFor(c, g)) && S.salinkos.can('vulkan')) { // OpenGL or Vulkan
    const lab = el('label', 'coresel'), sel = el('select');
    lab.append(el('span', null, 'Renderer'), sel);
    for (const [v, n] of [['', 'OpenGL (default)'], ['vulkan', 'Vulkan']]) { const o = el('option', null, n); o.value = v; sel.append(o); }
    sel.value = g.api === 'vulkan' ? 'vulkan' : '';
    sel.addEventListener('change', async () => {
      g.api = sel.value || undefined;
      await DB.put('games', g);
      toast(g.api ? `${g.title} draws with Vulkan. If it won't start, set Renderer back to OpenGL` : `${g.title} draws with OpenGL`);
    });
    info.append(lab);
  }
  if (c && osOn(c) && eng === 'os' && c.os.core === 'dolphin') { // safe mode for a game that keeps closing
    const lab = el('label', 'coresel'), sel = el('select');
    lab.append(el('span', null, 'Start'), sel);
    for (const [v, n] of [['', 'Normal'], ['safe', 'Safe mode (slower, if it keeps closing)']]) { const o = el('option', null, n); o.value = v; sel.append(o); }
    sel.value = g.safe ? 'safe' : '';
    sel.addEventListener('change', async () => { g.safe = sel.value === 'safe' || undefined; await DB.put('games', g); toast(g.safe ? `${g.title} starts in safe mode` : `${g.title} starts normally`); });
    info.append(lab);
  }
  if (c && osOn(c) && externalOn(c)) { // GameCube and Wii: SA LINK OS or the Dolphin app
    const lab = el('label', 'coresel'), sel = el('select');
    lab.append(el('span', null, 'Emulator'), sel);
    for (const [v, n] of [['os', osName(c)], ['external', c.external.app + ' app']]) { const o = el('option', null, n); o.value = v; sel.append(o); }
    sel.value = g.engine === 'external' ? 'external' : 'os';
    sel.addEventListener('change', async () => {
      g.engine = sel.value === 'external' ? 'external' : undefined;
      await DB.put('games', g);
      toast(`${g.title} will play on ${sel.options[sel.selectedIndex].text}`);
      renderGames();
    });
    info.append(lab);
  }
  const acts = el('div', 'acts');
  acts.append(playButton(g.id, !!s.auto && eng !== 'external', av));
  if (s.auto && av.ok && eng !== 'external') acts.append(btn('ghost', 'Restart', () => play(g.id, false)));
  const rm = btn('rm', '✕', async () => {
    if (!rm.classList.contains('armed')) { rm.classList.add('armed'); rm.textContent = 'Remove'; setTimeout(() => { rm.classList.remove('armed'); rm.textContent = '✕'; }, 2500); return; }
    await DB.del('games', g.id); games = games.filter((x) => x.id !== g.id); stats.remove(g.id);
    if (S.salinkos && S.salinkos.native) S.salinkos.forget(g.id);
    refreshAll(); toast('Removed ' + g.title);
  });
  rm.setAttribute('aria-label', 'Remove ' + g.title);
  acts.append(rm);
  row.append(th, info, acts);
  return row;
}

// ---------- setup: BIOS, firmware, keys ----------
const TYPES = ['BIOS', 'Firmware', 'Keys'];
const base = (n) => String(n).split('/').pop().toLowerCase();
// files that belong to a slot: tagged with it, or named like it (also inside a folder, e.g. USA/IPL.bin)
const slotFiles = (mine, bf) => mine.filter((f) => f.slot === bf.f || (!f.slot && base(f.name) === bf.f.toLowerCase()));
// catches a game or other big file picked by mistake for a BIOS or key slot
function slotProblem(bf, size) {
  if (bf.folder) return null;
  if (bf.size && size !== bf.size) return `${bf.f} is ${sizeText(bf.size)}, and this file is ${sizeText(size)}`;
  if (bf.type === 'BIOS' && size > 64 * 1048576) return `${sizeText(size)} is too big for a BIOS`;
  if (bf.type === 'Keys' && size > 4 * 1048576) return `${sizeText(size)} is too big for a key file`;
  return null;
}
const ARCHIVE = /\.(zip|7z|rar)$/i;
function renderFiles() {
  const box = $('#files'), sum = $('#setSum'); box.textContent = ''; sum.textContent = '';
  const mine = files.filter((f) => f.console === current.id), slots = current.bios || [];
  const good = (bf) => slotFiles(mine, bf).filter((f) => !slotProblem(bf, f.size || 0));
  const missing = slots.filter((b) => b.req && !good(b).length), have = slots.filter((b) => good(b).length).length;
  if (osOn(current)) {
    const need = missing.filter(() => !current.os.hle);
    if (need.length) sum.append(el('span', 'chip need', 'Missing'), el('span', null, `Still needed: ${need.map((m) => m.f).join(', ')}`));
    else if (!slots.length) sum.append(el('span', 'chip ok', 'Ready'), el('span', null, `${current.name} games don’t need system files.`));
    else sum.append(el('span', 'chip ok', 'Ready'), el('span', null, `${have} of ${slots.length} system files added. ${osName(current)} ${have < slots.length ? 'plays most games without the rest' : 'uses them'}.`));
  } else if (externalOn(current)) sum.append(el('span', 'chip ok', 'In ' + current.external.app), el('span', null, `${current.external.app} keeps its own ${current.id === 'switch' ? 'keys and firmware' : 'system files'}: set them up in ${current.external.app} once. The files here aren’t used.`));
  else if (!slots.length) sum.append(el('span', 'chip ok', 'Ready'), el('span', null, `${current.name} games don’t need system files.`));
  else if (current.soon) sum.append(el('span', 'chip soon', 'Setup only'), el('span', null, `${have} of ${slots.length} system files added. They’ll be used when ${current.name} games can play here.`));
  else if (missing.length) sum.append(el('span', 'chip need', 'Missing'), el('span', null, `Still needed: ${missing.map((m) => m.f).join(', ')}`));
  else sum.append(el('span', 'chip ok', 'Ready'), el('span', null, `${have} of ${slots.length} system files added`));
  const remove = (list, label) => async () => { for (const f of list) await DB.del('files', f.key); files = files.filter((x) => !list.includes(x)); renderFiles(); toast('Removed ' + label); };
  for (const type of TYPES) {
    const group = slots.filter((b) => b.type === type); if (!group.length) continue;
    const g = el('div', 'slotgroup'); g.append(el('h4', null, type));
    const list = el('div', 'files');
    for (const bf of group) {
      const got = slotFiles(mine, bf), ok = got.filter((f) => !slotProblem(bf, f.size || 0));
      const wrong = got.length && !ok.length ? slotProblem(bf, got[0].size || 0) : null;
      const row = el('div', 'file'), info = el('div');
      info.append(el('b', null, bf.f), el('span', 'chip ' + (ok.length ? 'ok' : wrong || bf.req ? 'need' : 'opt'), ok.length ? 'Added' : wrong ? 'Wrong file' : bf.req ? 'Needed' : 'Optional'));
      let detail = bf.d;
      if (wrong) detail = `That isn’t ${bf.f}: ${wrong}. Remove it and add the real one.`;
      else if (ok.length > 1) detail = `${ok.map((f) => f.name).join(', ')}, ${sizeText(ok.reduce((n, f) => n + (f.size || 0), 0))}`;
      else if (ok.length) detail = bf.folder ? `${ok.length} files, ${sizeText(ok.reduce((n, f) => n + (f.size || 0), 0))}` : `${ok[0].name !== bf.f ? ok[0].name + ', ' : ''}${sizeText(ok[0].size || 0)}`;
      info.append(el('div', 'm', detail));
      const acts = el('div', 'acts');
      if (got.length) acts.append(btn('small', 'Remove', remove(got, bf.f)));
      else acts.append(btn('small', bf.folder ? 'Add folder' : 'Add', () => pickSystem(bf)));
      row.append(info, acts); list.append(row);
    }
    g.append(list); box.append(g);
  }
  const extra = mine.filter((f) => !slots.some((bf) => slotFiles(mine, bf).includes(f)));
  if (extra.length) {
    const g = el('div', 'slotgroup'); g.append(el('h4', null, 'Other files'));
    const list = el('div', 'files');
    for (const f of extra) {
      const row = el('div', 'file'), info = el('div');
      info.append(el('b', null, f.name), el('div', 'm', sizeText(f.size || 0) + ', added ' + ago(f.added)));
      const acts = el('div', 'acts');
      // an archive added before archives were opened automatically: open it now
      if (ARCHIVE.test(f.name)) acts.append(btn('small', 'Unpack', async () => { if (await addSystemFiles([[new File([f.blob], f.name), null]])) await remove([f], f.name)(); }));
      acts.append(btn('small', 'Remove', remove([f], f.name)));
      row.append(info, acts); list.append(row);
    }
    g.append(list); box.append(g);
  }
  const more = el('div', 'rowbtns');
  more.append(btn('small', 'Add another system file', () => pickSystem(null)), btn('small', 'Add a system folder', () => pickSystem({ f: '', folder: true, loose: true })));
  box.append(more);
}
let sysTarget = null;
function pickSystem(bf) { sysTarget = bf; const i = bf && bf.folder ? $('#sysfolder') : $('#sysfile'); i.value = ''; i.click(); }

// Zip, 7z and rar files are opened, and each file inside goes to the slot it's named after
// (a pack with USA/IPL.bin, EUR/IPL.bin and JAP/IPL.bin fills the GameCube IPL.bin slot).
async function expandArchives(pairs, c) {
  const out = [];
  for (const [f, bf] of pairs) {
    if (bf && bf.folder) { out.push([f, bf, null]); continue; }
    let entries = null;
    try { entries = await S.unpack(f); } catch (e) { toast(`Couldn’t open ${f.name}: ${e.message}`); continue; }
    if (!entries) { out.push([f, bf, null]); continue; }
    if (!entries.length) { toast(`${f.name} is empty`); continue; }
    const slots = c.bios || [];
    for (const e of entries) {
      const file = new File([e.bytes], e.name.split('/').pop());
      const match = slots.find((b) => !b.folder && b.f.toLowerCase() === base(e.name));
      const target = match || (bf && entries.length === 1 ? bf : null);
      out.push([file, target, e.name]);
    }
  }
  return out;
}
// one record per file; a named slot renames the file to what the emulator expects.
// Returns how many files were added.
async function addSystemFiles(pairs, c = current) {
  toast(pairs.some(([f]) => ARCHIVE.test(f.name)) ? 'Opening the archive' : 'Adding');
  const list = await expandArchives(pairs, c);
  let added = 0; const notes = [], asGames = [];
  for (const [f, bf, path] of list) {
    if (bf && !bf.folder) {
      const problem = slotProblem(bf, f.size);
      if (problem) {
        if (c.ext.includes(extOf(f.name)) && f.size > 4 * 1048576) asGames.push(f); // a game picked by mistake
        else notes.push(`That isn’t ${bf.f}: ${problem}.`);
        continue;
      }
    }
    const rel = f.webkitRelativePath || '';
    let name = f.name, key;
    if (bf && bf.folder) { name = rel ? rel.split('/').slice(1).join('/') || f.name : f.name; key = `${c.id}/${bf.f || 'folder'}/${name}`; if (bf.loose) name = rel || f.name; }
    else if (bf && !bf.any) { name = path && path.includes('/') ? path : bf.f; key = `${c.id}/${name}`; }
    else if (bf && bf.any) { name = path || f.name; key = `${c.id}/${bf.f}/${name}`; }
    else { name = path || f.name; key = `${c.id}/${name}`; }
    const rec = { key, console: c.id, name, slot: bf && !bf.loose ? bf.f : undefined, blob: f, size: f.size, added: Date.now() };
    await DB.put('files', rec);
    files = files.filter((x) => x.key !== rec.key).concat(rec);
    added++;
  }
  renderFiles();
  if (asGames.length) { await addGames(asGames, false, c); toast(`That’s a game, not a system file, so it went to Your games.`); }
  else if (notes.length) toast(notes[0] + ' Games go under Add games.');
  else if (added === 1) toast(`Added ${list[0][1] && !list[0][1].any && !list[0][1].folder ? list[0][1].f : list[0][0].name}`);
  else if (added) toast(`Added ${added} system files`);
  return added;
}
$('#sysfile').addEventListener('change', () => { const f = $('#sysfile').files[0]; if (f) addSystemFiles([[f, sysTarget]]); });
$('#sysfolder').addEventListener('change', () => { const l = Array.from($('#sysfolder').files || []); if (l.length) addSystemFiles(l.map((f) => [f, sysTarget])); });

// ---------- adding games: files, folders, drag and drop ----------
const SHEET = /\.(cue|gdi|m3u|ccd)$/i, TRACK = /\.(bin|img|iso|raw|wav|ogg|sub|mds|mdf|ape|flac)$/i;
const cleanTitle = (n) => n.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s*[\[(][^\])]*[\])]/g, '').replace(/\s+/g, ' ').trim() || n;
const extOf = (n) => (n.split('.').pop() || '').toLowerCase();
// a picture named like a game's file is that game's cover: for games that are in no cover collection
const PIC = /\.(png|jpe?g|webp|gif)$/i;
const loose = (n) => String(n || '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_\s]+/g, ' ').trim().toLowerCase();
async function pictureUrl(f) {
  let raw = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(''); fr.readAsDataURL(f); });
  if (typeof raw !== 'string' || !raw.startsWith('data:')) return '';
  const ext = extOf(f.name);
  raw = raw.replace(/^data:[^;,]*/, 'data:image/' + (ext === 'jpg' ? 'jpeg' : ext)); // some pickers give no type
  if (f.size <= 400 * 1024) return raw;
  try { // a big photo: 900 pixels is plenty for a cartridge label
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = raw; });
    const k = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.88);
  } catch (e) { return raw; }
}
async function addGames(list, fromFolder, c = current) {
  const pics = c.ext.some((x) => PIC.test('.' + x)) ? [] : list.filter((f) => PIC.test(f.name));
  if (pics.length) list = list.filter((f) => !pics.includes(f));
  const dirOf = (f) => (f.webkitRelativePath || '').split('/').slice(0, -1).join('/');
  const used = new Set(), groups = [];
  // disc games: a cue/gdi/m3u sheet travels with the track files next to it, packed into one archive
  for (const s of list.filter((f) => SHEET.test(f.name))) {
    if (used.has(s)) continue;
    const mates = list.filter((f) => !used.has(f) && dirOf(f) === dirOf(s) && (SHEET.test(f.name) || TRACK.test(f.name)));
    mates.forEach((f) => used.add(f));
    groups.push({ files: mates, name: s.name.replace(/\.[^.]+$/, '') + '.zip', title: cleanTitle(s.name) });
  }
  for (const f of list) {
    if (used.has(f)) continue;
    const ext = extOf(f.name);
    if (fromFolder && !c.ext.includes(ext) && ext !== 'zip' && ext !== '7z') continue; // skip readme, artwork and so on
    groups.push({ file: f, name: f.name, title: cleanTitle(f.name) });
  }
  const added = [];
  try {
    for (const gr of groups) {
      let blob;
      if (gr.files) {
        const parts = [];
        for (const f of gr.files) parts.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
        blob = zipStore(parts);
      } else blob = gr.file;
      // a PlayStation 2 or PS1 disc added as a PSP game: the PSP emulator would crash on it
      if (c.id === 'psp' && /\.iso$/i.test(gr.name || '') && blob.size > 0x8800) {
        const pvd = new Uint8Array(await blob.slice(0x8000, 0x8028).arrayBuffer());
        if (pvd[0] === 1 && String.fromCharCode(...pvd.slice(8, 40)).trim().startsWith('PLAYSTATION')) {
          toast(`${gr.title} is a ${blob.size > 900 * 1024 * 1024 ? 'PlayStation 2' : 'PlayStation'} disc, not a PSP game.`);
          continue;
        }
      }
      const head = new Uint8Array(await blob.slice(0, Math.min(blob.size, 4 << 20)).arrayBuffer());
      const id = 'g' + hash(head, c.id.slice(0, 2)).replace(/[^a-z0-9]/gi, '') + blob.size.toString(36);
      const g = { id, console: c.id, title: gr.title, name: gr.name, blob, size: blob.size, added: Date.now() };
      await DB.put('games', g);
      games = games.filter((x) => x.id !== id).concat(g);
      added.push(g);
    }
  } catch (e) {
    toast('Couldn’t add that file. ' + (e && e.message ? e.message : ''));
  }
  let covered = null, stray = null;
  for (const p of pics) {
    const want = loose(p.name), g = games.find((x) => x.console === c.id && (loose(x.name) === want || loose(x.title) === want));
    if (!g) { stray = p; continue; }
    try { if (S.room && await S.room.setCover(g, await pictureUrl(p))) covered = g; } catch (e) { /* not a picture after all */ }
  }
  refreshAll();
  if (covered && !added.length) toast(`${covered.title} has its cover`);
  else if (stray && !added.length && !fromFolder) toast(`No ${c.name} game is named like ${stray.name}. Name the picture like the game's file.`);
  else if (added.length === 1) toast(`Added ${added[0].title}`);
  else if (added.length) toast(`Added ${added.length} games to ${c.name}`);
  else if (fromFolder) toast(`No ${c.name} games in that folder. It takes ${c.ext.map((x) => '.' + x).join(', ')} files.`);
}
$('#addBtn').addEventListener('click', () => {
  if (fromStorage(current)) { addExternal(current); return; } // the game stays in the phone's storage
  const i = $('#file'); i.value = '';
  // Android's file picker greys out game files it doesn't recognise, so it gets no filter there
  i.accept = (BUILD.platform === 'android' || /Android/i.test(navigator.userAgent)) ? '' : current.ext.map((x) => '.' + x).join(',') + ',.zip,.7z,.png,.jpg,.jpeg,.webp';
  i.click();
});
$('#addFolderBtn').addEventListener('click', () => { const i = $('#folder'); i.value = ''; i.click(); });
$('#file').addEventListener('change', () => { const l = Array.from($('#file').files || []); if (l.length) addGames(l, false); });
$('#folder').addEventListener('change', () => { const l = Array.from($('#folder').files || []); if (l.length) addGames(l, true); });
// dropped files: a file named like a system slot is a system file, game file types are games,
// key/firmware-looking files go to setup, anything else is treated as a game
async function handleDrop(list) {
  if (!list.length || !current) return;
  const gamesL = [], sys = [];
  for (const f of list) {
    const ext = extOf(f.name), slot = (current.bios || []).find((b) => !b.folder && !b.any && b.f.toLowerCase() === f.name.toLowerCase());
    if (slot) sys.push([f, slot]);
    else if (current.ext.includes(ext) || ext === 'zip' || ext === '7z' || SHEET.test(f.name)) gamesL.push(f);
    else if (/^(keys|pup|rap|rom|dat|txt|nca|edat|bin|rar)$/.test(ext)) sys.push([f, null]); // a .rar is usually a BIOS pack
    else gamesL.push(f);
  }
  if (sys.length) await addSystemFiles(sys);
  if (gamesL.length) await addGames(gamesL, false);
}
let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; const d = $('#drop'); d.textContent = `Drop to add to ${current ? current.name : 'this console'}`; d.hidden = false; });
addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#drop').hidden = true; });
addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; $('#drop').hidden = true; handleDrop(Array.from(e.dataTransfer.files || [])); });

// ---------- controller preview ----------
function renderPreview() {
  const o = Object.assign({}, S.loadCtlOpts(current.id), { cid: current.id, orient: 'portrait' });
  if (!preview) preview = new Controller($('#preview'), current.pad, o, () => {});
  else { preview.pad = current.pad; preview.cid = current.id; preview.reload(o); }
}

// ---------- global search ----------
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
let fSource = 'all';
function entries() {
  const out = [];
  for (const g of games) out.push({ id: g.id, title: g.title, console: g.console, src: 'mine', size: g.size, author: g.author || '', free: !!g.freeId, g });
  for (const f of freeList()) out.push({ id: inLibrary(f) && !f.builtin ? libId(f) : freePlayId(f), title: f.title, console: f.console, src: 'free', size: f.size, author: f.author, added: inLibrary(f) && !f.builtin, f });
  return out;
}
function renderSearch() {
  const q = norm($('#q').value.trim()), cf = $('#fConsole').value, box = $('#sres');
  const words = q.split(/\s+/).filter(Boolean);
  let list = entries().filter((e) => {
    if (fSource === 'free' && e.src !== 'free') return false;
    if (fSource === 'mine' && e.src !== 'mine') return false;
    if (fSource === 'all' && e.src === 'free' && e.added) return false; // its saved copy is listed instead
    if (cf && e.console !== cf) return false;
    const c = consoleById(e.console);
    const hay = norm([e.title, e.author, c && c.name, c && c.short, c && c.full].join(' '));
    return words.every((w) => hay.includes(w));
  });
  list.sort((a, b) => (q ? (norm(b.title).startsWith(q) - norm(a.title).startsWith(q)) : 0) || ((stats.get(b.id) || {}).played || 0) - ((stats.get(a.id) || {}).played || 0) || a.title.localeCompare(b.title));
  box.textContent = '';
  box.append(el('div', 'scount', list.length ? `${list.length} game${list.length === 1 ? '' : 's'}` : ''));
  if (!list.length) {
    box.append(el('div', 'empty', q ? `No games match “${$('#q').value.trim()}”. Try part of the name, or change the filters.` : 'No games here yet. Open a console and add game files, or play one of the free games.'));
    return;
  }
  for (const e of list.slice(0, 200)) {
    const c = consoleById(e.console); if (!c) continue;
    const av = availability(c), s = stats.get(e.id) || {};
    const row = el('div', 'game glass'), th = el('div', 'th'), info = el('div');
    th.append(badge(c));
    const t = el('div', 't', e.title);
    t.append(el('span', 'tag' + (e.src === 'free' || e.free ? ' free' : ''), e.src === 'free' ? (e.f.builtin ? 'Built in' : 'Free') : e.free ? 'Free, saved' : 'My file'));
    const meta = [c.name, sizeText(e.size || 0)]; const pt = progressText(e.id); if (pt) meta.push(pt);
    info.append(t, el('div', 'm', meta.join(', ')));
    info.style.cursor = 'pointer';
    info.addEventListener('click', () => { closeSearch(); select(c.id, true); });
    const acts = el('div', 'acts');
    acts.append(playButton(e.id, !!s.auto, av));
    if (e.src === 'free' && !e.f.builtin && !e.added) { const a = btn('ghost', 'Add', () => addFree(e.f, a).then(renderSearch)); acts.append(a); }
    row.append(th, info, acts); box.append(row);
  }
}
function fillConsoleFilter() {
  const sel = $('#fConsole'), keep = sel.value; sel.textContent = '';
  const o = el('option', null, 'All consoles'); o.value = ''; sel.append(o);
  const used = new Set(entries().map((e) => e.console));
  for (const c of S.ALL_CONSOLES) if (used.has(c.id) || S.shelfConsoles().includes(c)) { const op = el('option', null, c.name); op.value = c.id; sel.append(op); }
  sel.value = keep;
}
let lastFocus = null;
function openSearch(consoleId) {
  lastFocus = document.activeElement;
  fillConsoleFilter();
  if (consoleId !== undefined) $('#fConsole').value = consoleId || '';
  $('#search').hidden = false; renderSearch(); paintSource();
  setTimeout(() => $('#q').focus(), 0);
}
function closeSearch() { $('#search').hidden = true; if (lastFocus && lastFocus.focus) lastFocus.focus(); }
function paintSource() { for (const b of $('#fSource').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === fSource)); }
$('#searchOpen').addEventListener('click', () => openSearch(''));
$('#dSearch').addEventListener('click', () => openSearch(current ? current.id : ''));
$('#sClose').addEventListener('click', closeSearch);
$('#search').addEventListener('click', (e) => { if (e.target === $('#search')) closeSearch(); });
$('#q').addEventListener('input', renderSearch);
$('#fConsole').addEventListener('change', renderSearch);
$('#fSource').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; fSource = b.dataset.v; paintSource(); renderSearch(); });
$('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const p = $('#sres .play:not(:disabled)'); if (p) p.click(); } });
addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
  if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); openSearch(current && $('#detail').classList.contains('open') ? current.id : ''); }
  if (e.key === 'Escape') { if (!$('#search').hidden) closeSearch(); else closeSheets(); }
});

// ---------- sheets ----------
function openSheet(id) {
  closeSheets();
  if (id === 'conSheet') renderConsoleManager();
  if (id === 'styleSheet') { renderThemes(); renderPlugins(); }
  if (id === 'setSheet') renderControls();
  if (id === 'offSheet' && S.offline) S.offline.render();
  $('#' + id).classList.add('open'); $('#scrim').classList.add('on');
}
function closeSheets() { for (const s of document.querySelectorAll('.sheet.open')) s.classList.remove('open'); $('#scrim').classList.remove('on'); }
for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', closeSheets);
$('#scrim').addEventListener('click', closeSheets);
$('#styleBtn').addEventListener('click', () => openSheet('styleSheet'));
$('#setBtn').addEventListener('click', () => openSheet('setSheet'));
$('#offBtn').addEventListener('click', () => openSheet('offSheet'));
$('#backBtn').addEventListener('click', () => $('#detail').classList.remove('open'));

// ---------- console manager ----------
function setOnShelf(c, on) {
  const st = shelfState();
  if (c.extra) st.added = on ? [...new Set([...st.added, c.id])] : st.added.filter((x) => x !== c.id);
  else st.hidden = on ? st.hidden.filter((x) => x !== c.id) : [...new Set([...st.hidden, c.id])];
  store.set('shelf', st);
}
function renderConsoleManager() {
  const on = $('#conOn'), more = $('#conMore'); on.textContent = ''; more.textContent = '';
  const shelf = S.shelfConsoles();
  for (const c of S.ALL_CONSOLES) {
    const row = el('div', 'crow'), info = el('div');
    const n = gamesFor(c.id).length;
    info.append(el('div', 'n', c.name), el('div', 'm', `${c.full}. ${statusOf(c)[1]}${n ? `, ${n} game${n === 1 ? '' : 's'}` : ''}`));
    const sw = btn('switch', null, () => {
      const now = sw.getAttribute('aria-checked') !== 'true';
      setOnShelf(c, now); sw.setAttribute('aria-checked', String(now));
      renderGrid(); toast(now ? `${c.name} is on your shelf` : `${c.name} is off your shelf`);
    });
    sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', String(shelf.includes(c))); sw.setAttribute('aria-label', `${c.name} on shelf`);
    row.append(badge(c), info, sw);
    (c.extra ? more : on).append(row);
  }
}
$('#hideConsole').addEventListener('click', () => {
  const c = current; setOnShelf(c, false);
  toast(`${c.name} is off your shelf. Bring it back from Add console.`);
  $('#detail').classList.remove('open');
  const next = S.shelfConsoles()[0]; if (next) select(next.id, false); else renderGrid();
});

// ---------- style: themes, wallpaper, plugins ----------
function renderThemes() {
  const box = $('#themes'), l = look.get(); box.textContent = '';
  for (const [id, t] of Object.entries(look.THEMES)) {
    const b = btn('swatch', t.name, () => { look.set(Object.assign(look.get(), { theme: id })); renderThemes(); });
    b.style.background = t.bg; b.setAttribute('aria-pressed', String(l.theme === id && !l.wallpaper));
    box.append(b);
  }
  $('#wallRm').disabled = !l.wallpaper;
  for (const [id, k] of [['#lBlur', 'blur'], ['#lDim', 'dim'], ['#lCards', 'cards']]) $(id).value = l[k];
}
for (const [id, k] of [['#lBlur', 'blur'], ['#lDim', 'dim'], ['#lCards', 'cards']]) {
  $(id).addEventListener('input', () => { const l = look.get(); l[k] = +$(id).value; look.set(l); });
}
$('#wallBtn').addEventListener('click', () => { const i = $('#wallFile'); i.value = ''; i.click(); });
$('#wallFile').addEventListener('change', async () => {
  const f = $('#wallFile').files[0]; if (!f) return;
  if (f.size > 25 * 1048576) { toast('Pick a picture under 25 MB'); return; }
  await look.setWallpaper(f); renderThemes(); toast('Background picture set');
});
$('#wallRm').addEventListener('click', async () => { await look.setWallpaper(null); renderThemes(); toast('Background picture removed'); });
function renderPlugins() {
  const box = $('#plugins'); box.textContent = '';
  for (const p of plugins.list()) {
    const row = el('div', 'prow'), info = el('div');
    info.append(el('div', 'n', p.name), el('div', 'm', p.about + (p.builtin ? '' : p.kind === 'json' ? ' (JSON)' : ' (script)')));
    if (p.error) info.append(el('div', 'err', p.error));
    if (p.id === 'banner') {
      const inp = el('input'); inp.type = 'text'; inp.maxLength = 120; inp.value = (p.config && p.config.text) || ''; inp.setAttribute('aria-label', 'Banner text');
      inp.addEventListener('change', () => plugins.configure('banner', { text: inp.value }));
      info.append(inp);
    }
    const right = el('div', 'row2');
    if (!p.builtin) right.append(btn('small', 'Remove', () => plugins.remove(p.id)));
    const sw = btn('switch', null, () => { const on = sw.getAttribute('aria-checked') !== 'true'; plugins.setEnabled(p.id, on); renderPlugins(); });
    sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', String(p.on)); sw.setAttribute('aria-label', p.name);
    right.append(sw);
    row.append(info, right); box.append(row);
  }
}
plugins.onChange(() => { if ($('#styleSheet').classList.contains('open')) renderPlugins(); });
$('#plugLoad').addEventListener('click', () => { const i = $('#plugFile'); i.value = ''; i.click(); });
$('#plugFile').addEventListener('change', async () => {
  const f = $('#plugFile').files[0]; if (!f) return;
  try { await plugins.load(f); toast('Plugin loaded and switched on'); } catch (e) { toast('Couldn’t load that plugin. ' + (e && e.message ? e.message : '')); }
  renderPlugins();
});

// ---------- controls: touch defaults + physical controller ----------
const globalCtl = () => Object.assign({}, S.CTL_DEFAULTS, settings().ctl || {});
function saveGlobalCtl(patch) {
  const s = settings(); s.ctl = Object.assign(globalCtl(), patch); delete s.ctl.cid; delete s.ctl.orient;
  saveSettings(s); if (current) renderPreview();
}
function renderControls() {
  const g = globalCtl(), seg = $('#cPreset'); seg.textContent = '';
  for (const [k, p] of Object.entries(S.CTL_PRESETS)) {
    const b = btn(null, p.label, () => { saveGlobalCtl({ preset: k, scale: p.scale, stick: p.stick, gap: p.gap, grid: !!p.grid }); renderControls(); });
    b.setAttribute('aria-pressed', String(g.preset === k)); seg.append(b);
  }
  for (const b of $('#cLook').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === (g.look || 'real')));
  $('#cScale').value = g.scale; $('#cStick').value = g.stick; $('#cGap').value = g.gap; $('#cOp').value = g.opacity;
  for (const b of $('#cHaptics').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === g.haptics));
  $('#sVolume').value = settings().volume;
  $('#padHide').checked = settings().padAutoHide !== false;
  renderPadStatus(); renderPadMap();
}
for (const [id, k] of [['#cScale', 'scale'], ['#cStick', 'stick'], ['#cGap', 'gap'], ['#cOp', 'opacity']]) {
  $(id).addEventListener('input', () => { saveGlobalCtl({ [k]: +$(id).value, preset: k === 'opacity' ? globalCtl().preset : 'custom' }); if (k !== 'opacity') for (const b of $('#cPreset').querySelectorAll('button')) b.setAttribute('aria-pressed', 'false'); });
}
$('#cLook').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; saveGlobalCtl({ look: b.dataset.v }); renderControls(); });
$('#cHaptics').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; saveGlobalCtl({ haptics: b.dataset.v }); renderControls(); });
$('#sVolume').addEventListener('input', () => { const s = settings(); s.volume = +$('#sVolume').value; saveSettings(s); });
$('#coversOn').checked = settings().covers !== false;
$('#coversOn').addEventListener('change', () => { const s = settings(); s.covers = $('#coversOn').checked; saveSettings(s); if (current) renderRoom(); });
$('#padHide').addEventListener('change', () => { const s = settings(); s.padAutoHide = $('#padHide').checked; saveSettings(s); });
function renderPadStatus() {
  const ps = gamepad.pads(), st = $('#padStatus');
  st.classList.toggle('on', !!ps.length);
  st.textContent = ps.length ? `Connected: ${ps.map((p) => p.id.replace(/\s*\(.*$/, '')).join(', ')}` : 'No controller found. Connect one by USB or Bluetooth, then press any button on it.';
}
const MAP_ROWS = [[8, 'A'], [0, 'B'], [9, 'X'], [1, 'Y'], [10, 'L'], [11, 'R'], [12, 'L2 / ZL'], [13, 'R2 / ZR'], [14, 'L3 (left stick click)'], [15, 'R3 (right stick click)'],
  [2, 'Select'], [3, 'Start'], [4, 'Up'], [5, 'Down'], [6, 'Left'], [7, 'Right']];
function renderPadMap() {
  const box = $('#padMap'), m = gamepad.getMap(); box.textContent = '';
  for (const [id, name] of MAP_ROWS) {
    const row = el('div', 'maprow'), info = el('div');
    info.append(el('div', 'n', name), el('div', 'm', 'Your controller: ' + (gamepad.NAMES[m[id]] || 'button ' + m[id])));
    const b = btn('small', 'Change', async () => {
      if (!gamepad.pads().length) { toast('Connect a controller and press any button on it first'); return; }
      b.textContent = 'Press a button'; b.disabled = true;
      const got = await gamepad.capture(6000);
      if (got == null) toast('No button pressed. Try again.'); else { gamepad.setButton(id, got); toast(`${name} is now ${gamepad.NAMES[got] || 'button ' + got}`); }
      renderPadMap();
    });
    b.setAttribute('aria-label', 'Change ' + name);
    row.append(info, b); box.append(row);
  }
}
$('#padReset').addEventListener('click', () => { gamepad.resetMap(); renderPadMap(); toast('Controller buttons reset'); });
addEventListener('gamepadconnected', (e) => { toast('Controller connected: ' + e.gamepad.id.replace(/\s*\(.*$/, '')); if ($('#setSheet').classList.contains('open')) renderPadStatus(); });
addEventListener('gamepaddisconnected', () => { if ($('#setSheet').classList.contains('open')) renderPadStatus(); });

// ---------- start ----------
function refreshAll() {
  renderFreeStrip(); renderContinue();
  if (current) { renderFree(); renderGames(); renderGrid(); renderRoom(); }
  if (!$('#search').hidden) renderSearch();
}
addEventListener('hashchange', () => { const id = location.hash.slice(1); if (consoleById(id) && (!current || current.id !== id)) select(id, true); });
addEventListener('pageshow', (e) => { if (e.persisted) load().then(refreshAll); }); // coming back from a game
(async () => {
  plugins.emit('page', { page: 'home' }); plugins.startAll();
  await load();
  renderFreeStrip(); renderContinue();
  const want = location.hash.slice(1);
  const c = consoleById(want) || consoleById(store.get('console', 'segaMD')) || S.shelfConsoles()[0] || S.CONSOLES[0];
  select(c.id, !!consoleById(want) && matchMedia('(max-width:900px)').matches);
  osAfterStart();
})();
}
