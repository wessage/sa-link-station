// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// Writes www/app-update.json: every file of this build with a short hash, plus the emulator files.
// The Android app compares it with the copy built into it to download only what changed (www/js/offline.js),
// and browsers use it to save everything for offline play.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const www = path.join(__dirname, '..', 'www');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const rel = (f) => path.relative(www, f).split(path.sep).join('/');
// build-info.js differs per platform, the manifest can't list itself, and the service worker can't update itself this way
const SKIP = new Set(['js/build-info.js', 'app-update.json', 'sw.js', 'ejs-manifest.txt']);
const files = [], ejsFiles = [];
for (const f of walk(www).sort()) {
  const p = rel(f), size = fs.statSync(f).size;
  if (p.split('/').some((seg) => seg.startsWith('.'))) continue; // hidden files aren't published
  if (p.startsWith('ejs/')) { ejsFiles.push([p, size]); continue; }
  if (SKIP.has(p)) continue;
  files.push([p, crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex').slice(0, 12), size]);
}
const out = { version: Number(process.env.BUILD_NUMBER) || 0, ejsVersion: process.env.EJS_VERSION || '', native: Number(process.env.NATIVE_VERSION) || 1, files, ejsFiles };
fs.writeFileSync(path.join(www, 'app-update.json'), JSON.stringify(out));
console.log(`app-update.json: build ${out.version}, ${files.length} app files, ${ejsFiles.length} emulator files`);
