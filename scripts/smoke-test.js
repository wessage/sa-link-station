// CI smoke test: serves www, plays the built-in Starlight demo through EmulatorJS, takes screenshots into ci/
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..', 'www'), OUT = path.join(__dirname, '..', 'ci');
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.wasm': 'application/wasm', '.txt': 'text/plain' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' });
  fs.createReadStream(f).pipe(res);
});
const log = [];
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
  await browser.close(); server.close();
  const manifest = fs.existsSync(path.join(ROOT, 'ejs-manifest.txt')) ? fs.readFileSync(path.join(ROOT, 'ejs-manifest.txt'), 'utf8') : '(no manifest)';
  fs.writeFileSync(path.join(OUT, 'report.md'), `# Build ${process.env.BUILD_NUMBER || ''}\n\n## Browser log\n\n\`\`\`\n${log.join('\n')}\n\`\`\`\n\n## EmulatorJS files\n\n\`\`\`\n${manifest}\n\`\`\`\n`);
  console.log(log.join('\n'));
})();
