// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// CI smoke test: serves www, plays the built-in Starlight demo through EmulatorJS, takes screenshots into ci/
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..', 'www'), OUT = path.join(__dirname, '..', 'ci');
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.wasm': 'application/wasm', '.txt': 'text/plain', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' });
  fs.createReadStream(f).pipe(res);
});
const log = [];
// Tiny test programs written here (not downloaded), so the new computer emulators get started too:
// a C64 BASIC program that prints SA LINK STATION forever, and a DOS .com that prints it once.
(function addSelfTests() {
  const dir = path.join(ROOT, 'free'); fs.mkdirSync(dir, { recursive: true });
  const msg = Buffer.from('"SA LINK STATION"', 'latin1');
  const line1 = Buffer.concat([Buffer.from([0, 0, 10, 0, 0x99]), msg, Buffer.from([0])]);
  const next1 = 0x0801 + line1.length; line1.writeUInt16LE(next1, 0);
  const line2 = Buffer.from([0, 0, 20, 0, 0x89, 0x31, 0x30, 0]); line2.writeUInt16LE(next1 + line2.length, 0);
  fs.writeFileSync(path.join(dir, 'selftest-c64.prg'), Buffer.concat([Buffer.from([0x01, 0x08]), line1, line2, Buffer.from([0, 0])]));
  fs.writeFileSync(path.join(dir, 'selftest-dos.com'), Buffer.concat([Buffer.from([0xB4, 0x09, 0xBA, 0x09, 0x01, 0xCD, 0x21, 0xEB, 0xFE]), Buffer.from('SA LINK STATION$', 'latin1')]));
  const file = path.join(dir, 'catalog.json');
  let cat = []; try { cat = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { cat = []; }
  cat.push({ id: 'selftest-c64', console: 'c64', title: 'Self-test (C64)', author: 'SA LINK STATION', license: 'Test program', kind: 'Demo', file: 'selftest-c64.prg', size: 40 },
    { id: 'selftest-dos', console: 'dos', title: 'Self-test (DOS)', author: 'SA LINK STATION', license: 'Test program', kind: 'Demo', file: 'selftest-dos.com', size: 25 });
  fs.writeFileSync(file, JSON.stringify(cat));
})();
(async () => {
  await new Promise((r) => server.listen(8080, r));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    page.on('console', (m) => log.push(`[${m.type()}] ${m.text()}`.slice(0, 300)));
    page.on('pageerror', (e) => log.push('[pageerror] ' + e.message));
    page.on('response', (r) => { if (r.status() >= 400) log.push(`[http ${r.status()}] ${r.url()}`); });
    await page.goto('http://localhost:8080/index.html#psx'); await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, '1-home.png') });
    await page.goto('http://localhost:8080/play.html#starlight'); await page.waitForTimeout(6000);
    await page.screenshot({ path: path.join(OUT, '2-loading.png') });
    const startBtn = page.locator('#game [class*="start"]').first();
    if (await startBtn.count()) { await startBtn.click({ force: true }).catch(() => {}); log.push('clicked EmulatorJS start'); }
    await page.waitForTimeout(12000);
    await page.screenshot({ path: path.join(OUT, '3-running.png') });
    const d = await page.locator('.dpad').boundingBox();
    if (d) { await page.mouse.move(d.x + d.width * 0.92, d.y + d.height / 2); await page.mouse.down(); await page.waitForTimeout(1500); await page.mouse.up(); }
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, '4-after-right.png') });
    const started = await page.evaluate(() => !!(window.EJS_emulator && window.EJS_emulator.started));
    log.push('EJS started: ' + started);
    // leaving saves progress; Continue playing resumes it
    await page.click('#back'); await page.waitForTimeout(4000);
    log.push('stats after leaving: ' + await page.evaluate(() => JSON.stringify(SALINK.stats.all())));
    await page.screenshot({ path: path.join(OUT, '7-continue.png') });
    await page.locator('.ccard').first().click().catch(() => log.push('no continue card'));
    await page.waitForTimeout(6000);
    const sb2 = page.locator('#game [class*="start"]').first();
    if (await sb2.count()) await sb2.click({ force: true }).catch(() => {});
    await page.waitForTimeout(9000);
    await page.screenshot({ path: path.join(OUT, '8-resumed.png') });
    // search, style, console manager
    await page.goto('http://localhost:8080/index.html'); await page.waitForTimeout(1200);
    await page.keyboard.press('/'); await page.fill('#q', 'a'); await page.waitForTimeout(300);
    log.push('search results for "a": ' + await page.locator('#sres .game').count());
    await page.screenshot({ path: path.join(OUT, '9-search.png') });
    await page.keyboard.press('Escape');
    await page.click('#styleBtn'); await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, '10-style.png') });
    await page.keyboard.press('Escape');
    await page.click('.cart.addc'); await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, '11-consoles.png') });
    await page.keyboard.press('Escape');
    try { const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'app-update.json'), 'utf8')); log.push('cores: ' + m.ejsFiles.map((f) => f[0]).filter((p) => /cores\/[^/]+-wasm\.data$/.test(p)).map((p) => p.split('/').pop().replace('-wasm.data', '')).join(' ')); } catch (e) { log.push('no core list'); }
    let cat = []; try { cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'free', 'catalog.json'), 'utf8')); } catch (e) { log.push('no free catalog'); }
    for (const g of cat) {
      const pg = await ctx.newPage();
      pg.on('pageerror', (e) => log.push(`[${g.id} pageerror] ` + e.message));
      pg.on('response', (r) => { if (r.status() >= 400) log.push(`[${g.id} http ${r.status()}] ${r.url()}`); });
      await pg.goto('http://localhost:8080/play.html#free-' + g.id); await pg.waitForTimeout(5000);
      const sb = pg.locator('#game [class*="start"]').first();
      if (await sb.count()) await sb.click({ force: true }).catch(() => {});
      await pg.waitForTimeout(9000);
      const sp = pg.locator('.cb', { hasText: 'Start' }).first();
      if (await sp.count()) { await sp.dispatchEvent('pointerdown', { pointerId: 9, clientX: 0, clientY: 0 }).catch(() => {}); }
      await pg.waitForTimeout(3000);
      await pg.screenshot({ path: path.join(OUT, `6-free-${g.id}.png`) });
      log.push(`free game ${g.id}: started=${await pg.evaluate(() => !!(window.EJS_emulator && window.EJS_emulator.started))}`);
      await pg.close();
    }
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const p2 = await phone.newPage();
    for (const id of ['n64', 'snes', 'psx']) { await p2.goto('http://localhost:8080/index.html#' + id); await p2.waitForTimeout(1200); await p2.screenshot({ path: path.join(OUT, `5-${id}-phone.png`), fullPage: true }); }
    await p2.goto('http://localhost:8080/play.html#edit-snes'); await p2.waitForTimeout(1200); await p2.screenshot({ path: path.join(OUT, '12-edit-phone.png') });
    const land = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
    const p3 = await land.newPage();
    await p3.goto('http://localhost:8080/play.html#edit-psx'); await p3.waitForTimeout(1200); await p3.screenshot({ path: path.join(OUT, '13-edit-land.png') });
  } catch (e) { log.push('[smoke error] ' + (e && e.stack || e)); }
  // offline: save everything for offline use, cut the network, then play a free game
  try {
    const offCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const po = await offCtx.newPage();
    po.on('pageerror', (e) => log.push('[offline pageerror] ' + e.message));
    await po.goto('http://localhost:8080/index.html'); await po.waitForTimeout(3000);
    await po.click('#offBtn'); await po.waitForTimeout(300);
    await po.locator('#offBody button', { hasText: 'Save for offline' }).click();
    await po.waitForFunction(() => SALINK.offline.state.status !== 'saving', null, { timeout: 240000 }).catch(() => log.push('offline save timed out'));
    log.push('offline save: ' + await po.evaluate(() => SALINK.offline.state.status + ' ' + (SALINK.offline.state.msg || '') + ' ' + JSON.stringify(SALINK.offline.state.progress)));
    await po.screenshot({ path: path.join(OUT, '14-offline-saved.png') });
    await offCtx.setOffline(true);
    await po.goto('http://localhost:8080/index.html'); await po.waitForTimeout(2000);
    log.push('offline home consoles: ' + await po.locator('.cart').count());
    await po.goto('http://localhost:8080/play.html#free-libbet'); await po.waitForTimeout(5000);
    const sb = po.locator('#game [class*="start"]').first();
    if (await sb.count()) await sb.click({ force: true }).catch(() => {});
    await po.waitForTimeout(9000);
    await po.screenshot({ path: path.join(OUT, '15-offline-play.png') });
    log.push('offline free game libbet: started=' + await po.evaluate(() => !!(window.EJS_emulator && window.EJS_emulator.started)));
    await offCtx.close();
  } catch (e) { log.push('offline test error: ' + e.message); }
  await browser.close(); server.close();
  const manifest = fs.existsSync(path.join(ROOT, 'ejs-manifest.txt')) ? fs.readFileSync(path.join(ROOT, 'ejs-manifest.txt'), 'utf8') : '(no manifest)';
  fs.writeFileSync(path.join(OUT, 'report.md'), `# Build ${process.env.BUILD_NUMBER || ''}\n\n## Browser log\n\n\`\`\`\n${log.join('\n')}\n\`\`\`\n\n## EmulatorJS files\n\n\`\`\`\n${manifest}\n\`\`\`\n`);
  console.log(log.join('\n'));
})();
