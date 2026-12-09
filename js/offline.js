// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — offline play and updates (home page)
//
// Android app: everything is built in, so it always plays offline. When online it checks GitHub for a newer
//   build. Changed pages, scripts and styles are downloaded into a cache and switched on by re-registering
//   the service worker (see sw.js). Updates that change the emulator cores or the Android shell itself
//   need a new APK, so the app offers that instead.
// Windows app: everything is built in; electron-updater installs new versions.
// Browser: the service worker keeps the app working offline, and "Save for offline" downloads every
//   emulator core and free game in one go.
{
'use strict';
const S = window.SALINK;
const { store, sizeText, ago } = S;
const BUILD = window.SALINK_BUILD || { platform: 'web' };
const $ = (s) => document.querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const UPDATE_BASE = store.get('updateBase', '') || 'https://raw.githubusercontent.com/wessage/sa-link-station/gh-pages/';
const APK_URL = 'https://github.com/wessage/sa-link-station/releases/latest/download/SA-LINK-STATION.apk';
// big updates install from inside the app (android-src/AppUpdatePlugin.java); older app versions open the download
const C = window.Capacitor;
const selfUpdate = () => BUILD.platform === 'android' && !!C && typeof C.nativePromise === 'function' &&
  (typeof C.isPluginAvailable !== 'function' || C.isPluginAvailable('AppUpdate'));
const callUpdate = (m, o) => C.nativePromise('AppUpdate', m, o || {});
const ROOT = new URL('./', location.href).href;
const MIME = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', svg: 'image/svg+xml',
  woff2: 'font/woff2', txt: 'text/plain', webmanifest: 'application/manifest+json' };
const mime = (p) => MIME[(p.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
const PLATFORM = BUILD.platform === 'android' ? 'app' : BUILD.platform === 'windows' ? 'win' : 'web';
// the Windows app's updater (electron/main.js), when this copy of the app has it
const DESK = PLATFORM === 'win' && window.salinkDesktop && window.salinkDesktop.update;
let ws = { status: 'idle' };
const canSW = PLATFORM !== 'win' && 'serviceWorker' in navigator && window.isSecureContext;
const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

const st = { status: 'idle', msg: '', remote: null, bundled: null, progress: null };
const listeners = [];
const set = (patch) => { Object.assign(st, patch); for (const f of listeners) f(st); };
async function getJSON(url) { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
const register = (v) => navigator.serviceWorker.register('sw.js?mode=' + (PLATFORM === 'app' ? 'app' : 'web') + (v ? '&v=' + v : ''), { scope: './' });
const waitController = (ms) => new Promise((res) => {
  if (navigator.serviceWorker.controller) return res(true);
  const t = setTimeout(() => res(false), ms);
  navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(t); res(true); }, { once: true });
});
const running = () => { const ov = store.get('overlay', null); return ov ? ov.version : st.bundled ? st.bundled.version : Number(BUILD.version) || 0; };

// ---------- Android ----------
async function initApp() {
  let bundled;
  try { bundled = await getJSON('app-update.json?bundled=1'); } catch (e) { bundled = { version: Number(BUILD.version) || 0, files: [] }; }
  set({ bundled });
  const had = store.get('appVersion', 0);
  if (had && bundled.version > had) setTimeout(() => S.toast && S.toast(`Updated to build ${bundled.version}`), 800);
  store.set('appVersion', bundled.version);
  // a big update found earlier: show it straight away. Android restarts the app when "Allow from this
  // source" is switched on, so an update that was waiting for that carries on by itself.
  const pend = store.get('pendingUpdate', null);
  if (pend && pend.version > bundled.version) {
    set({ status: 'install', remote: pend });
    if (store.get('updateWanted', 0) === pend.version && selfUpdate()) {
      callUpdate('canInstall').then((c) => { if (c && c.allowed) installUpdate(); }).catch(() => {});
    }
  } else if (pend) { store.set('pendingUpdate', null); store.set('updateWanted', 0); }
  const ov = store.get('overlay', null);
  if (ov && ov.version <= bundled.version) {
    // a newer app was installed: its built-in files win over the update downloaded for the old one
    store.set('overlay', null);
    await register(0);
    // wait for the worker without the old update to take over, then reload once so this page is the new copy
    const plain = () => { const c = navigator.serviceWorker.controller; return !!c && !/[?&]v=/.test(c.scriptURL); };
    for (let i = 0; i < 50 && !plain(); i++) await new Promise((r) => setTimeout(r, 100));
    if (plain() && !sessionStorage.getItem('salink:swapped')) { sessionStorage.setItem('salink:swapped', '1'); location.reload(); return; }
  } else await register(ov ? ov.version : 0);
  if (typeof store.get('swOK', null) !== 'boolean') {
    const ok = await probe();
    if (ok !== null) store.set('swOK', ok);
  }
  autoCheck();
}
// can the service worker reach the files built into the app? Updates are only switched on if it can.
async function probe() {
  if (!(await waitController(5000))) return null;
  try {
    const r = await fetch('js/build-info.js?swprobe=1', { cache: 'no-store' });
    return r.ok && r.headers.get('x-salink-sw') === '1' && /SALINK_BUILD/.test(await r.text());
  } catch (e) { return false; }
}
async function check(manual) {
  if (PLATFORM !== 'app') return;
  if (!navigator.onLine) { set({ status: 'offline' }); return; }
  if (['checking', 'downloading', 'fetching', 'installing', 'allow'].includes(st.status)) return;
  set({ status: 'checking', msg: '' });
  try {
    const remote = await getJSON(UPDATE_BASE + 'app-update.json?t=' + Date.now());
    store.set('lastCheck', Date.now());
    const b = st.bundled || {};
    // emulator files only arrive with a new app install, so a changed set of them (a new core, say) needs one
    const ejsKey = (m) => (m.ejsVersion || '') + '|' + (m.ejsFiles || []).map((f) => f.join(':')).join(',');
    const newEmulators = ejsKey(remote) !== ejsKey(b);
    if (!(remote.version > running())) { set({ status: newEmulators ? 'install' : 'current', remote }); return; }
    const needsInstall = newEmulators || (remote.native || 1) > (b.native || 1) || store.get('swOK', null) !== true;
    if (needsInstall) { store.set('pendingUpdate', remote); set({ status: 'install', remote }); return; }
    await download(remote);
    if (!manual) S.toast && S.toast(`Updated to build ${remote.version}`);
  } catch (e) {
    set({ status: 'error', msg: e && e.message ? e.message : String(e) });
  }
}
async function download(remote) {
  const have = new Map(((st.bundled && st.bundled.files) || []).map(([p, h]) => [p, h]));
  const need = remote.files.filter(([p, h]) => have.get(p) !== h);
  const total = need.reduce((n, f) => n + (f[2] || 0), 0);
  const c = await caches.open('salink-app-' + remote.version);
  const prog = { done: 0, count: need.length, bytes: 0, total };
  set({ status: 'downloading', remote, progress: prog });
  const queue = need.slice();
  let failed = false;
  const worker = async () => {
    while (queue.length && !failed) {
      const [p, , size] = queue.shift();
      if (!(await c.match(ROOT + p))) { // a half-finished earlier try keeps what it got
        const r = await fetch(UPDATE_BASE + encPath(p), { cache: 'no-store' });
        if (!r.ok) { failed = true; throw new Error(`couldn’t download ${p}`); }
        // raw.githubusercontent.com labels everything as plain text; give each file its real type
        await c.put(ROOT + p, new Response(await r.blob(), { headers: { 'Content-Type': mime(p) } }));
      }
      prog.done++; prog.bytes += size || 0; set({ progress: prog });
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const info = Object.assign({}, BUILD, { version: String(remote.version) });
  await c.put(ROOT + 'js/build-info.js', new Response('window.SALINK_BUILD = ' + JSON.stringify(info) + ';\n', { headers: { 'Content-Type': 'text/javascript' } }));
  store.set('overlay', { version: remote.version, time: Date.now() });
  await register(remote.version);
  set({ status: 'ready', remote });
}
// ---------- big updates: download the new app and hand it to Android's installer ----------
let listening = false;
function listenUpdate() {
  if (listening || typeof C.nativeCallback !== 'function') return;
  listening = true;
  C.nativeCallback('AppUpdate', 'addListener', { eventName: 'progress' }, (d) => {
    if (d && st.status === 'fetching') set({ progress: { bytes: d.bytes || 0, total: d.total || 0 } });
  });
  C.nativeCallback('AppUpdate', 'addListener', { eventName: 'status' }, (d) => {
    if (d && (d.status === 'installing' || d.status === 'confirm')) set({ status: 'installing' });
  });
}
async function installUpdate() {
  if (!st.remote) return;
  if (!selfUpdate()) { location.href = APK_URL; return; }
  try {
    const can = await callUpdate('canInstall');
    if (!can || !can.allowed) { store.set('updateWanted', st.remote.version); set({ status: 'allow' }); return; }
  } catch (e) { location.href = APK_URL; return; } // this app version can't install updates itself yet
  listenUpdate();
  store.set('updateWanted', st.remote.version);
  set({ status: 'fetching', progress: { bytes: 0, total: 0 }, msg: '' });
  try {
    const r = await callUpdate('install', { url: APK_URL });
    if (r && r.status === 'cancelled') { store.set('updateWanted', 0); set({ status: 'install' }); S.toast && S.toast('Update cancelled. Tap Update when you’re ready.'); }
    else if (r && r.status === 'failed') { store.set('updateWanted', 0); set({ status: 'updfailed', msg: r.message || 'Android couldn’t install it' }); }
  } catch (e) {
    if (e && e.code === 'permission') set({ status: 'allow' });
    else { store.set('updateWanted', 0); set({ status: 'updfailed', msg: (e && e.message) || 'The download stopped' }); }
  }
}
// back from the "Install unknown apps" setting: carry on if it was switched on
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || st.status !== 'allow' || !selfUpdate()) return;
  try { const can = await callUpdate('canInstall'); if (can && can.allowed) installUpdate(); } catch (e) { /* stays */ }
});
function renderBar() {
  const box = $('#updBar'); if (!box) return;
  const r = st.remote, v = r && r.version;
  if (PLATFORM === 'win') { // Windows: a new build downloading, then ready to restart into
    const showW = !!DESK && ['downloading', 'ready'].includes(ws.status);
    box.hidden = !showW; box.textContent = '';
    if (!showW) return;
    const t = el('div');
    if (ws.status === 'ready') {
      t.append(el('b', null, `Build ${ws.version} is ready`), el('p', null, 'Restart SA LINK STATION to start using it. Your games, saves and settings stay.'));
      const b = el('button', 'mini go', 'Restart now'); b.type = 'button'; b.addEventListener('click', () => DESK.install());
      box.append(t, b);
    } else {
      t.append(el('b', null, `Downloading build ${ws.version}`), el('p', null, `${ws.percent || 0}%. You can keep playing.`));
      const b = el('div', 'obar'), f = el('span'); f.style.width = (ws.percent || 0) + '%'; b.append(f);
      box.append(t, b);
    }
    return;
  }
  const show = PLATFORM === 'app' && r && ['install', 'fetching', 'allow', 'installing', 'updfailed'].includes(st.status);
  box.hidden = !show; box.textContent = '';
  if (!show) return;
  const text = el('div'), act = (label, on) => { const b = el('button', 'mini go', label); b.type = 'button'; b.addEventListener('click', on); box.append(b); };
  box.append(text);
  const say = (title, line) => { text.append(el('b', null, title)); if (line) text.append(el('p', null, line)); };
  if (st.status === 'install') { say('Update available', `Build ${v} is ready to install. Your games, saves and settings stay.`); act('Update', installUpdate); }
  else if (st.status === 'fetching') {
    const p = st.progress || {}, pct = p.total ? Math.round((100 * p.bytes) / p.total) : 0;
    say(`Downloading build ${v}`, p.total ? `${pct}%, ${sizeText(p.bytes)} of ${sizeText(p.total)}` : 'Starting the download');
    const b = el('div', 'obar'), f = el('span'); f.style.width = pct + '%'; b.append(f); box.append(b);
  } else if (st.status === 'allow') {
    say('One more step', 'Android needs your OK once before SA LINK STATION can install its own updates. Turn on “Allow from this source”. If Android restarts the app, the update carries on by itself.');
    act('Open setting', () => callUpdate('allowInstalls').catch(() => { location.href = APK_URL; }));
  } else if (st.status === 'installing') say(`Installing build ${v}`, 'If Android asks, tap Update. SA LINK STATION closes while it’s replaced; open it again if it doesn’t come back by itself.');
  else if (st.status === 'updfailed' && /signature|UPDATE_INCOMPATIBLE/i.test(st.msg || '')) {
    // builds before 27 were each signed with a different key, so Android won't put a new one over them
    say('Reinstall once to update', 'This copy of SA LINK STATION was signed differently from the new version, so Android won’t install over it. Uninstall SA LINK STATION, then install the new version from the download page. From then on, updates install from here. Your games stay in your phone’s storage; add them again after reinstalling.');
    act('Open the download page', () => { location.href = 'https://github.com/wessage/sa-link-station/releases/latest'; });
  }
  else if (st.status === 'updfailed') { say('The update didn’t finish', st.msg); act('Try again', installUpdate); }
}

// every time the app opens or comes back to the front (at most every 2 minutes)
function autoCheck() {
  if (PLATFORM === 'app' && navigator.onLine && Date.now() - store.get('lastCheck', 0) > 2 * 60000) check(false);
}
addEventListener('online', autoCheck);
document.addEventListener('visibilitychange', () => { if (!document.hidden) autoCheck(); });

// ---------- browser ----------
async function saveOffline() {
  set({ status: 'saving', msg: '' });
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const m = await getJSON('app-update.json');
    const list = [...(m.ejsFiles || []).map(([p, s]) => [p, s]), ...m.files.map(([p, , s]) => [p, s])];
    const total = list.reduce((n, f) => n + (f[1] || 0), 0);
    const big = await caches.open('salink-big'), shell = await caches.open('salink-shell');
    const prog = { done: 0, count: list.length, bytes: 0, total };
    set({ progress: prog });
    const queue = list.slice();
    let failed = false;
    const worker = async () => {
      while (queue.length && !failed) {
        const [p, size] = queue.shift();
        const c = /^(ejs|fonts)\//.test(p) || (/^free\//.test(p) && !/^free\/(catalog\.json|licenses\/)/.test(p)) ? big : shell;
        if (c === shell || !(await c.match(ROOT + p))) {
          let r;
          try { r = await fetch(ROOT + encPath(p) + '?bundled=1', { cache: 'no-cache' }); } // ?bundled skips the worker
          catch (e) { failed = true; throw new Error('the connection dropped'); }
          if (r.ok) await c.put(ROOT + p, r); // a file the site doesn't have isn't needed
          else if (r.status !== 404) { failed = true; throw new Error(`couldn’t download ${p}`); }
        }
        prog.done++; prog.bytes += size || 0; set({ progress: prog });
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    store.set('offlineSaved', { version: m.version, bytes: total, time: Date.now() });
    set({ status: 'saved' });
    S.toast && S.toast('Saved for offline. Every console plays without internet now.');
  } catch (e) {
    set({ status: 'error', msg: e && e.message ? e.message : String(e) });
  }
}
async function removeOffline() {
  await caches.delete('salink-big');
  store.set('offlineSaved', null);
  set({ status: 'idle' });
  S.toast && S.toast('Offline copy removed');
}

// ---------- the Offline sheet ----------
function bar(p) {
  const w = el('div', 'obar'), f = el('span');
  f.style.width = Math.round(100 * (p.total ? p.bytes / p.total : p.count ? p.done / p.count : 0)) + '%';
  w.append(f); return w;
}
function render() {
  const box = $('#offBody'); if (!box) return;
  box.textContent = '';
  const head = el('div', 'setsum'), btns = el('div', 'rowbtns');
  const button = (cls, txt, on, disabled) => { const b = el('button', cls, txt); b.type = 'button'; b.disabled = !!disabled; b.addEventListener('click', on); btns.append(b); return b; };
  if (PLATFORM === 'app' || PLATFORM === 'win') {
    head.append(el('span', 'chip ok', 'Ready offline'));
    head.append(el('span', null, 'Every console and free game is built into the app.'));
    box.append(head, el('p', 'hint', 'You can play without internet. Your games, saves and settings stay on this device.'));
    box.append(el('h3', null, 'Updates'));
    if (PLATFORM === 'win') {
      const v = BUILD.version, n = ws.version; // this copy's build number (the Windows app's own version number was wrong before build 50)
      if (!DESK) { box.append(el('p', null, `You have build ${BUILD.version}. New versions download by themselves and install when you close SA LINK STATION.`)); return; }
      const line = {
        current: `You have build ${v}, the newest.`,
        checking: `You have build ${v}. Checking for updates.`,
        downloading: `Downloading build ${n}${ws.percent ? `: ${ws.percent}%` : ''}. You can keep playing.`,
        ready: `Build ${n} is ready. Restart to start using it; your games, saves and settings stay.`,
        error: `You have build ${v}. Couldn’t check for updates: ${ws.message || 'no connection'}.`,
        unavailable: `You have build ${v}.`,
      }[ws.status] || `You have build ${v}.`;
      box.append(el('p', null, line));
      if (ws.status === 'downloading') { const b = el('div', 'obar'), f = el('span'); f.style.width = (ws.percent || 0) + '%'; b.append(f); box.append(b); }
      if (ws.status === 'ready') button('mini go', 'Restart now', () => DESK.install());
      if (ws.status === 'error') button('mini', 'Download it yourself', () => window.open('https://github.com/wessage/sa-link-station/releases/latest', '_blank'));
      button('mini', 'Check for updates', () => DESK.check(), ['checking', 'downloading', 'ready'].includes(ws.status));
      box.append(btns);
      return;
    }
    const v = running(), r = st.remote;
    const line = {
      idle: `You have build ${v}.`,
      current: `You have build ${v}, the newest.`,
      checking: 'Checking for updates.',
      offline: `You have build ${v}. You’re offline, so updates wait until you’re back online.`,
      downloading: `Downloading build ${r && r.version}.`,
      ready: `Updated to build ${r && r.version}. Restart to use it everywhere.`,
      install: `Build ${r && r.version} is a big update: it changes the emulators built into the app. Tap Update to install it; your games and saves stay.`,
      fetching: `Downloading build ${r && r.version}.`,
      allow: 'Android needs your OK once before SA LINK STATION can install its own updates.',
      installing: `Installing build ${r && r.version}.`,
      updfailed: `The update didn’t finish: ${st.msg}`,
      error: `Couldn’t check for updates: ${st.msg}`,
    }[st.status] || `You have build ${v}.`;
    box.append(el('p', null, line));
    if (st.status === 'downloading' && st.progress) box.append(bar(st.progress), el('p', 'hint', `${st.progress.done} of ${st.progress.count} files, ${sizeText(st.progress.bytes)} of ${sizeText(st.progress.total)}`));
    if (st.status === 'ready') button('mini go', 'Restart now', () => { location.href = 'index.html'; });
    if (st.status === 'fetching' && st.progress && st.progress.total) box.append(bar(st.progress));
    if (st.status === 'install' || st.status === 'updfailed') button('mini go', 'Update', installUpdate);
    if (st.status === 'allow') button('mini go', 'Open setting', () => callUpdate('allowInstalls').catch(() => { location.href = APK_URL; }));
    button('mini', 'Check for updates', () => check(true), ['checking', 'downloading', 'fetching', 'installing'].includes(st.status));
    box.append(btns);
    const lc = store.get('lastCheck', 0);
    if (lc) box.append(el('p', 'hint', `Last checked ${ago(lc)}.`));
    return;
  }
  // browser
  const saved = store.get('offlineSaved', null);
  if (saved) { head.append(el('span', 'chip ok', 'Saved for offline'), el('span', null, `${sizeText(saved.bytes)}, saved ${ago(saved.time)}`)); }
  else head.append(el('span', 'chip opt', 'Not saved yet'), el('span', null, 'Pages you’ve opened already work offline.'));
  box.append(head);
  if (!canSW) { box.append(el('p', 'warn', 'This browser can’t keep SA LINK STATION for offline use. Try Chrome, Edge or Firefox, or install the Android or Windows app.')); return; }
  box.append(el('p', 'hint', saved
    ? 'Every emulator and free game is on this device. Open this page without internet and everything still plays. Games you added are always kept on this device.'
    : 'Save every emulator and free game on this device so every console plays without internet. Games you add are always kept on this device.'));
  if (st.status === 'saving' && st.progress) box.append(bar(st.progress), el('p', 'hint', `${st.progress.done} of ${st.progress.count} files, ${sizeText(st.progress.bytes)} of ${sizeText(st.progress.total)}`));
  if (st.status === 'error') box.append(el('p', 'warn', `Couldn’t finish: ${st.msg}. Check your connection and try again.`));
  button('mini go', saved ? 'Update offline copy' : 'Save for offline', saveOffline, st.status === 'saving' || !navigator.onLine);
  if (saved) button('mini', 'Remove offline copy', removeOffline, st.status === 'saving');
  box.append(btns, el('p', 'hint', 'To open it like an app, add SA LINK STATION to your home screen from your browser’s menu.'));
}
listeners.push(() => {
  render(); renderBar();
  const b = $('#offBtn');
  if (b) b.classList.toggle('dot', st.status === 'install' || st.status === 'ready' || ws.status === 'ready');
});
if (DESK) {
  const take = (s) => { if (s) { ws = s; for (const f of listeners) f(); } };
  DESK.state().then(take).catch(() => {});
  DESK.on(take);
}

S.offline = { check, saveOffline, removeOffline, render, installUpdate, state: st, platform: PLATFORM };
if (canSW && PLATFORM !== 'win') (PLATFORM === 'app' ? initApp() : register(0)).catch((e) => console.warn('offline setup', e));
// the Windows app serves its files itself: a cached copy left by an old version could keep old pages after an update
if (canSW && PLATFORM === 'win') navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
else if (PLATFORM === 'app') set({ status: 'idle' });
}
