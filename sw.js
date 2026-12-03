// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION service worker
//
// Two modes, chosen by the page when it registers this file (sw.js?mode=...):
//
// app  (Android app) — every file is built into the app, so it always plays offline. Updates downloaded
//      later are kept in a cache named salink-app-<version>, and the page re-registers this worker with
//      &v=<version> once a complete update is in that cache. Files found there are served from it;
//      everything else comes from the copy built into the app. Emulator cores (ejs/) never change
//      without a new app install, so they are left alone. A request ending in ?bundled always gets the
//      built-in copy, which lets the page compare versions.
//
// web  (a browser) — pages, scripts and styles come from the network when it's there and from the cache
//      when it isn't. Emulator cores, free games and fonts are kept after their first download, so
//      anything you've played before (or saved with "Save for offline") works without internet.
'use strict';
const params = new URL(self.location).searchParams;
const MODE = params.get('mode') === 'app' ? 'app' : 'web';
const OVERLAY = Number(params.get('v')) || 0;
const ROOT = new URL('./', self.location).href;
const SHELL = 'salink-shell', BIG = 'salink-big';
const isBig = (p) => /^(ejs|fonts)\//.test(p) || (/^free\//.test(p) && !/^free\/(catalog\.json|licenses\/)/.test(p));
const pathOf = (url) => (url.href.startsWith(ROOT) ? url.pathname.slice(new URL(ROOT).pathname.length) || 'index.html' : null);
const keyOf = (p) => ROOT + p;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  if (MODE === 'web') e.waitUntil(precacheShell().catch(() => {}));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    if (MODE === 'app') { // drop update caches that aren't the active one
      for (const k of await caches.keys()) if (k.startsWith('salink-app-') && k !== 'salink-app-' + OVERLAY) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

// web: keep the pages, scripts, styles and the emulator's own small files ready for offline use
async function precacheShell() {
  const m = await (await fetch(keyOf('app-update.json'), { cache: 'no-store' })).json();
  const c = await caches.open(SHELL), big = await caches.open(BIG);
  const shell = ['index.html', 'play.html', 'app-update.json', 'js/build-info.js', ...m.files.map((f) => f[0]).filter((p) => !isBig(p))];
  await Promise.all(shell.map((p) => c.add(keyOf(p)).catch(() => {})));
  const ejsSmall = (m.ejsFiles || []).filter(([p]) => !/^ejs\/cores\//.test(p)).map(([p]) => p);
  await Promise.all(ejsSmall.map(async (p) => { if (!(await big.match(keyOf(p)))) await big.add(keyOf(p)).catch(() => {}); }));
  for (const [p] of m.files.filter(([p]) => /^fonts\//.test(p))) if (!(await big.match(keyOf(p)))) await big.add(keyOf(p)).catch(() => {});
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url), p = pathOf(url);
  if (p === null) return; // other sites: untouched

  if (MODE === 'app') {
    if (url.searchParams.has('swprobe')) { e.respondWith(probe(req)); return; }
    if (!OVERLAY || url.searchParams.has('bundled') || /^ejs\//.test(p)) return; // built-in copy
    e.respondWith((async () => {
      const hit = await caches.match(keyOf(p), { cacheName: 'salink-app-' + OVERLAY });
      if (!hit) return fetch(req);
      return /\.html$/.test(p) ? withBridge(hit, p) : hit;
    })());
    return;
  }

  // web
  if (url.searchParams.has('bundled')) return;
  if (isBig(p)) {
    e.respondWith((async () => {
      const c = await caches.open(BIG), hit = await c.match(keyOf(p));
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.status === 200) e.waitUntil(c.put(keyOf(p), res.clone()).catch(() => {}));
      return res;
    })());
    return;
  }
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    try {
      const res = await fetch(req);
      if (res.ok && res.status === 200) e.waitUntil(c.put(keyOf(p), res.clone()).catch(() => {}));
      return res;
    } catch (err) {
      const hit = (await c.match(keyOf(p))) || (req.mode === 'navigate' && (await c.match(keyOf('index.html'))));
      if (hit) return hit;
      throw err;
    }
  })());
});

// Capacitor puts its bridge script into the pages built into the app. Updated pages come from the cache
// without it, so copy it across; otherwise features that talk to Android (opening Citron or Dolphin) stop.
async function withBridge(res, p) {
  try {
    const [html, base] = await Promise.all([res.clone().text(), fetch(keyOf(p) + '?bundled=1').then((r) => r.text())]);
    const h = base.indexOf('<head>'), m = base.indexOf('<meta', h);
    if (h < 0 || m < 0) return res;
    const bridge = base.slice(h + 6, m);
    if (!/<script/i.test(bridge) || html.includes(bridge)) return res;
    return new Response(html.replace('<head>', '<head>' + bridge), { status: 200, headers: res.headers });
  } catch (err) { return res; }
}

// lets the Android app confirm that this worker can reach the built-in files before it uses updates
async function probe(req) {
  const u = new URL(req.url); u.searchParams.delete('swprobe');
  const res = await fetch(u.href, { cache: 'no-store' });
  const h = new Headers(res.headers); h.set('x-salink-sw', '1');
  return new Response(await res.blob(), { status: res.status, headers: h });
}
