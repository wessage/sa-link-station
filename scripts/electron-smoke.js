// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// CI check for the Windows app: launches Electron, opens the shelf and the Starlight demo, saves screenshots to ci-win/
const { _electron: electron } = require('playwright');
const fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, '..', 'ci-win');
fs.mkdirSync(OUT, { recursive: true });
const log = [];
(async () => {
  let app;
  try {
    app = await electron.launch({ args: [path.join(__dirname, '..')] });
    const win = await app.firstWindow();
    win.on('console', (m) => log.push(`[${m.type()}] ${m.text()}`.slice(0, 300)));
    win.on('pageerror', (e) => log.push('[pageerror] ' + e.message));
    win.on('response', (r) => { if (r.status() >= 400) log.push(`[http ${r.status()}] ${r.url()}`); });
    await win.waitForTimeout(3000);
    log.push('crossOriginIsolated: ' + await win.evaluate(() => self.crossOriginIsolated));
    log.push('build: ' + JSON.stringify(await win.evaluate(() => window.SALINK_BUILD)));
    await win.screenshot({ path: path.join(OUT, '1-home.png') });
    await win.evaluate(() => { location.href = 'play.html#starlight'; });
    await win.waitForTimeout(8000);
    const start = win.locator('#game [class*="start"]').first();
    if (await start.count()) { await start.click({ force: true }).catch(() => {}); log.push('clicked start'); }
    await win.waitForTimeout(8000);
    await win.screenshot({ path: path.join(OUT, '2-playing.png') });
    log.push('EJS started: ' + await win.evaluate(() => !!(window.EJS_emulator && window.EJS_emulator.started)));
  } catch (e) { log.push('[smoke error] ' + (e && e.stack || e)); }
  try { if (app) await app.close(); } catch (e) { /* ignore */ }
  fs.writeFileSync(path.join(OUT, 'report.md'), '# Windows app check\n\n```\n' + log.join('\n') + '\n```\n');
  console.log(log.join('\n'));
})();
