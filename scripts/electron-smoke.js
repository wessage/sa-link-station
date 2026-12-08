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
    // adding a game from a file: a blank test cartridge made here (16 KB of code that loops, 8 KB of tiles)
    const rom = Buffer.alloc(16 + 16384 + 8192);
    Buffer.from('NES\x1a\x01\x01\x00\x00', 'binary').copy(rom, 0);
    rom.fill(0xea, 16, 16 + 16384); // NOPs
    rom.writeUInt8(0x4c, 16 + 16384 - 16); rom.writeUInt16LE(0xfff0, 16 + 16384 - 15); // JMP $FFF0
    for (const v of [16 + 16384 - 6, 16 + 16384 - 4, 16 + 16384 - 2]) rom.writeUInt16LE(0xfff0, v); // vectors
    const romPath = path.join(OUT, 'SA LINK test cartridge.nes');
    fs.writeFileSync(romPath, rom);
    const before = await win.evaluate(() => SALINK.DB.all('games').then((g) => g.length)).catch((e) => 'error ' + e.message);
    await win.setInputFiles('#file', romPath);
    await win.waitForTimeout(3000);
    const after = await win.evaluate(() => SALINK.DB.all('games').then((g) => g.length)).catch((e) => 'error ' + e.message);
    log.push(`add a game from a file: games ${before} -> ${after}; message: ${await win.evaluate(() => (document.getElementById('toast') || {}).textContent || '')}`);
    log.push('updater: ' + JSON.stringify(await win.evaluate(() => window.salinkDesktop ? window.salinkDesktop.update.state() : 'no bridge')));
    fs.unlinkSync(romPath);
    await win.screenshot({ path: path.join(OUT, '1b-added.png') });
    await win.evaluate(() => { location.href = 'play.html#starlight'; });
    await win.waitForTimeout(8000);
    const start = win.locator('#game [class*="start"]').first();
    if (await start.count()) { await start.click({ force: true }).catch(() => {}); log.push('clicked start'); }
    await win.waitForTimeout(8000);
    await win.screenshot({ path: path.join(OUT, '2-playing.png') });
    log.push('EJS started: ' + await win.evaluate(() => !!(window.EJS_emulator && window.EJS_emulator.started)));
    log.push('Players button shown: ' + await win.evaluate(() => { const b = document.getElementById('playersBtn'); return !!b && getComputedStyle(b).display !== 'none'; }));
  } catch (e) { log.push('[smoke error] ' + (e && e.stack || e)); }
  try { if (app) await app.close(); } catch (e) { /* ignore */ }
  fs.writeFileSync(path.join(OUT, 'report.md'), '# Windows app check\n\n```\n' + log.join('\n') + '\n```\n');
  console.log(log.join('\n'));
})();
