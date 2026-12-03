// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// Local UI check (not used by the build): screenshots of home + player at phone and desktop sizes
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8765/';
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
  const out = process.env.OUT || '/tmp';
  for (const [name, w, h, mobile] of [['phone', 390, 844, true], ['desk', 1280, 800, false]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(BASE + 'index.html');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/home-${name}.png` });
    // open SNES and add a file
    await page.locator('.cart', { hasText: 'SNES' }).first().click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/snes-${name}.png` });
    await page.locator('.cart', { hasText: 'PlayStation' }).first().click().catch(() => {});
    if (mobile) { await page.click('#backBtn'); await page.waitForTimeout(300); await page.locator('.cart', { hasText: 'PlayStation' }).first().click(); }
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/psx-${name}.png`, fullPage: false });
    if (mobile) { await page.click('#backBtn'); await page.waitForTimeout(300); }
    await page.locator('.cart', { hasText: 'Genesis' }).first().click();
    await page.waitForTimeout(300);
    await page.locator('.play').first().click();
    await page.waitForTimeout(1200);
    await page.locator('#msg .pill').first().click().catch(() => {});
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/play-${name}.png` });
    console.log(name, errs.length ? errs.join(' | ') : 'no errors');
    await ctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(BASE + 'play.html#starlight'); await page.waitForTimeout(1200);
  await page.locator('#msg .pill').first().click().catch(() => {}); await page.waitForTimeout(2000);
  await page.screenshot({ path: `${out}/play-land.png` });
  await browser.close();
})();
