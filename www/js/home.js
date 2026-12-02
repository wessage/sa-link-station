// SA LINK STATION — home: console shelf, games, system files, control settings
{
'use strict';
const { CONSOLES, consoleById, DB, settings, saveSettings, zipStore, hash, ago, sizeText, Controller } = window.SALINK;
const BUILD = window.SALINK_BUILD || { ejs: false, platform: 'web' };
const $ = (s) => document.querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
let toastT = 0;
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200); };

const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
function availability(c) {
  if (BUILD.ejs) {
    if (c.threads && !isolated) return { ok: false, why: 'Windows app only', long: 'Plays in the Windows app' };
    return { ok: true };
  }
  if (c.native) return { ok: true };
  return { ok: false, why: 'Needs the app', long: 'Plays in the Android and Windows app' };
}
const DEMO = { id: 'starlight', console: 'segaMD', title: 'Starlight demo', builtin: true, author: 'SA LINK STATION', about: 'The demo cartridge that comes with the console.', license: 'free to share' };
let games = [], files = [], free = [], current = null, preview = null;

async function load() {
  games = (await DB.all('games')) || [];
  files = (await DB.all('files')) || [];
  try { const r = await fetch('free/catalog.json'); if (r.ok) free = await r.json(); } catch (e) { free = []; }
  if (!Array.isArray(free)) free = [];
}
const freeFor = (id) => [...(id === 'segaMD' ? [DEMO] : []), ...free.filter((g) => g.console === id)];
const gamesFor = (id) => games.filter((g) => g.console === id).sort((a, b) => (b.played || b.added) - (a.played || a.added));

function renderGrid() {
  const grid = $('#grid'); grid.textContent = '';
  for (const c of CONSOLES) {
    const av = availability(c), n = gamesFor(c.id).length + freeFor(c.id).length;
    const t = el('button', 'cart' + (av.ok ? '' : ' off')); t.type = 'button';
    t.style.setProperty('--c', c.color);
    t.setAttribute('aria-current', String(current && current.id === c.id));
    const lab = el('span', 'lab');
    lab.append(el('span', 's', c.short), el('span', 'n', c.name), el('span', 'c', av.ok ? (n ? n + (n === 1 ? ' game' : ' games') : 'No games yet') : av.why));
    t.append(lab);
    t.addEventListener('click', () => select(c.id, true));
    grid.append(t);
  }
  $('#shelfSub').textContent = `${CONSOLES.length} consoles. Add your own game files to any of them.`;
}

function select(id, open) {
  const c = consoleById(id) || CONSOLES[0];
  current = c;
  SALINK.store.set('console', c.id);
  try { history.replaceState(null, '', '#' + c.id); } catch (e) { location.hash = c.id; }
  $('#dBadge').textContent = c.short; $('#dBadge').style.setProperty('--c', c.color);
  $('#dName').textContent = c.name; $('#dFull').textContent = c.full;
  $('#dExt').textContent = 'Takes ' + c.ext.map((x) => '.' + x).join(', ') + ' files.';
  const av = availability(c), warn = $('#dWarn');
  const notes = [];
  if (!av.ok) notes.push(av.long + '. You can add games now and they’ll be ready there.');
  if (c.note) notes.push(c.note + '.');
  warn.hidden = !notes.length; warn.textContent = notes.join(' ');
  renderFree(); renderGames(); renderFiles(); renderPreview(); renderGrid();
  if (open) $('#detail').classList.add('open');
}

function renderGames() {
  const box = $('#games'); box.textContent = '';
  const list = gamesFor(current.id), av = availability(current);
  if (!list.length) { box.append(el('div', 'empty', `None yet. Tap Add games and pick ${current.name} game files from your phone or computer.`)); return; }
  for (const g of list) {
    const row = el('div', 'game');
    const info = el('div');
    info.append(el('div', 't', g.title), el('div', 'm', (g.builtin ? 'Built in' : sizeText(g.size || 0)) + (g.played ? ', played ' + ago(g.played) : '')));
    const acts = el('div', 'acts');
    const p = el('button', 'play', 'Play'); p.type = 'button';
    p.disabled = !av.ok; if (!av.ok) p.style.opacity = '.4';
    p.addEventListener('click', () => play(g));
    acts.append(p);
    if (!g.builtin) {
      const rm = el('button', 'rm', '✕'); rm.type = 'button'; rm.setAttribute('aria-label', 'Remove ' + g.title);
      rm.addEventListener('click', async () => {
        if (!rm.classList.contains('armed')) { rm.classList.add('armed'); rm.textContent = 'Remove'; setTimeout(() => { rm.classList.remove('armed'); rm.textContent = '✕'; }, 2500); return; }
        await DB.del('games', g.id); games = games.filter((x) => x.id !== g.id); renderGames(); renderGrid(); toast('Removed ' + g.title);
      });
      acts.append(rm);
    }
    row.append(info, acts); box.append(row);
  }
}
function renderFree() {
  const box = $('#free'), head = $('#freeHead'), list = freeFor(current.id), av = availability(current);
  box.textContent = ''; head.hidden = box.hidden = !list.length;
  for (const g of list) {
    const row = el('div', 'game');
    const info = el('div');
    const meta = el('div', 'm', `by ${g.author}, ${g.license}. `);
    if (!g.builtin) { const lic = el('a', 'lic', 'License'); lic.href = 'free/licenses/' + encodeURIComponent(g.id) + '.txt'; lic.target = '_blank'; lic.rel = 'noopener'; meta.append(lic); }
    info.append(el('div', 't', g.title), el('div', 'm', g.about), meta);
    const acts = el('div', 'acts');
    const p = el('button', 'play', 'Play'); p.type = 'button';
    p.disabled = !av.ok; if (!av.ok) p.style.opacity = '.4';
    p.addEventListener('click', () => play({ id: g.builtin ? g.id : 'free-' + g.id }));
    acts.append(p); row.append(info, acts); box.append(row);
  }
}
function renderFreeStrip() {
  const box = $('#freeStrip'), wrap = $('#freeWrap');
  box.textContent = '';
  const all = [DEMO, ...free];
  wrap.hidden = false;
  for (const g of all) {
    const c = consoleById(g.console); if (!c) continue;
    const b = el('button', 'fcart'); b.type = 'button'; b.style.setProperty('--c', c.color);
    b.append(el('span', 's', c.short), el('span', 'n', g.title));
    b.addEventListener('click', () => select(c.id, true));
    box.append(b);
  }
}
function play(g) {
  try { localStorage.setItem('salink:play', g.id); } catch (e) { /* ignore */ }
  location.href = 'play.html#' + g.id;
}

function renderFiles() {
  const box = $('#files'); box.textContent = '';
  const mine = files.filter((f) => f.console === current.id);
  const expected = current.bios || [];
  for (const bf of expected) {
    const have = mine.find((f) => f.name === bf.f);
    const row = el('div', 'file'), info = el('div');
    const name = el('b', null, bf.f);
    const chip = el('span', 'chip ' + (have ? 'ok' : bf.req ? 'need' : 'opt'), have ? 'Added' : bf.req ? 'Needed' : 'Optional');
    name.append(chip);
    info.append(name, el('div', 'm', bf.d + (have ? ', ' + sizeText(have.size) : '')));
    row.append(info, fileButton(have, bf.f));
    box.append(row);
  }
  for (const f of mine.filter((x) => !expected.some((bf) => bf.f === x.name))) {
    const row = el('div', 'file'), info = el('div');
    const nm = el('b', null, f.name); nm.append(el('span', 'chip ok', 'Added'));
    info.append(nm, el('div', 'm', 'Extra system file, ' + sizeText(f.size)));
    row.append(info, fileButton(f, f.name));
    box.append(row);
  }
  const add = el('button', 'small', 'Add another system file'); add.type = 'button';
  add.addEventListener('click', () => pickSystemFile(null));
  box.append(add);
  if (!expected.length) box.prepend(el('div', 'empty', `${current.name} games don’t need a BIOS. You can still add firmware or key files if a game asks for one.`));
}
function fileButton(have, name) {
  const b = el('button', 'small', have ? 'Remove' : 'Add'); b.type = 'button';
  b.addEventListener('click', async () => {
    if (have) { await DB.del('files', have.key); files = files.filter((x) => x.key !== have.key); renderFiles(); toast('Removed ' + name); }
    else pickSystemFile(name);
  });
  return b;
}
let sysTarget = null;
function pickSystemFile(name) { sysTarget = name; const i = $('#sysfile'); i.value = ''; i.click(); }
$('#sysfile').addEventListener('change', async () => {
  const f = $('#sysfile').files[0]; if (!f) return;
  const name = sysTarget || f.name;
  const rec = { key: current.id + '/' + name, console: current.id, name, blob: f, size: f.size, added: Date.now() };
  await DB.put('files', rec);
  files = files.filter((x) => x.key !== rec.key).concat(rec);
  renderFiles(); toast(`Added ${name}`);
});

// ---------- adding games ----------
$('#addBtn').addEventListener('click', () => {
  const i = $('#file'); i.value = '';
  // Android's file picker greys out game files it doesn't recognise, so it gets no filter there
  i.accept = (BUILD.platform === 'android' || /Android/i.test(navigator.userAgent)) ? '' : current.ext.map((x) => '.' + x).join(',') + ',.zip,.7z';
  i.click();
});
const cleanTitle = (n) => n.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s*[\[(][^\])]*[\])]/g, '').replace(/\s+/g, ' ').trim() || n;
$('#file').addEventListener('change', async () => {
  const list = Array.from($('#file').files || []);
  if (!list.length) return;
  const c = current;
  const added = [];
  try {
    // disc games picked as several files (.cue + .bin) travel together in one archive
    const cue = list.find((f) => /\.(cue|m3u|gdi)$/i.test(f.name));
    const groups = cue && list.length > 1 ? [{ name: cue.name.replace(/\.[^.]+$/, '') + '.zip', files: list, title: cleanTitle(cue.name) }] : list.map((f) => ({ file: f, name: f.name, title: cleanTitle(f.name) }));
    for (const gr of groups) {
      let blob;
      if (gr.files) {
        const parts = [];
        for (const f of gr.files) parts.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
        blob = zipStore(parts);
      } else blob = gr.file;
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
  renderGames(); renderGrid();
  if (added.length === 1) toast(`Added ${added[0].title}`);
  else if (added.length) toast(`Added ${added.length} games`);
});

// ---------- settings + preview ----------
function renderPreview() {
  const box = $('#preview');
  const s = settings();
  if (!preview) preview = new Controller(box, current.pad, s, () => {});
  else { preview.pad = current.pad; preview.setOptions(s); }
}
function bindSeg(sel, key) {
  const box = $(sel);
  const paint = () => { const s = settings(); for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === String(s[key]))); };
  box.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const s = settings(); s[key] = b.dataset.v; saveSettings(s); paint(); renderPreview(); });
  paint();
}
bindSeg('#sSize', 'size'); bindSeg('#sSpacing', 'spacing'); bindSeg('#sHaptics', 'haptics');
for (const [id, key] of [['#sOpacity', 'opacity'], ['#sVolume', 'volume']]) {
  const r = $(id); r.value = settings()[key];
  r.addEventListener('input', () => { const s = settings(); s[key] = +r.value; saveSettings(s); });
}
const openSheet = () => { $('#setSheet').classList.add('open'); $('#scrim').classList.add('on'); };
const closeSheet = () => { $('#setSheet').classList.remove('open'); $('#scrim').classList.remove('on'); };
$('#setBtn').addEventListener('click', openSheet);
$('#setClose').addEventListener('click', closeSheet);
$('#scrim').addEventListener('click', closeSheet);
$('#backBtn').addEventListener('click', () => $('#detail').classList.remove('open'));
addEventListener('hashchange', () => { const id = location.hash.slice(1); if (consoleById(id) && (!current || current.id !== id)) select(id, true); });

(async () => {
  await load();
  renderFreeStrip();
  const want = location.hash.slice(1);
  const c = consoleById(want) || consoleById(SALINK.store.get('console', 'segaMD')) || CONSOLES[0];
  select(c.id, !!consoleById(want) && matchMedia('(max-width:900px)').matches && !!want);
})();
}
