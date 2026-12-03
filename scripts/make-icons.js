// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// Draws the SA LINK STATION icon (teal tile, graphite controller, three buttons) as PNGs with no dependencies.
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
const crc = (b) => { let c = 0xFFFFFFFF; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function png(file, w, h, px) {
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4, i = (y * w + x) * 4; raw[o] = px[i]; raw[o + 1] = px[i + 1]; raw[o + 2] = px[i + 2]; raw[o + 3] = px[i + 3]; } }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rrect = (x, y, x0, y0, x1, y1, r) => { const cx = Math.max(x0 + r, Math.min(x, x1 - r)), cy = Math.max(y0 + r, Math.min(y, y1 - r)); return x >= x0 && x <= x1 && y >= y0 && y <= y1 && Math.hypot(x - cx, y - cy) <= r; };
// shape list in unit coordinates (0..1), later ones on top
function colorAt(u, v, round) {
  let c = null;
  if (!round ? rrect(u, v, 0, 0, 1, 1, 0.2) : Math.hypot(u - 0.5, v - 0.5) <= 0.5) c = hex('#1d6463');
  if (!c) return null;
  if (rrect(u, v, 0.1, 0.3, 0.9, 0.72, 0.21)) c = hex('#2a2d34');
  if (rrect(u, v, 0.1, 0.3, 0.9, 0.36, 0.06) && v < 0.34) c = hex('#3a3e48');
  if (rrect(u, v, 0.2, 0.47, 0.42, 0.55, 0.02) || rrect(u, v, 0.27, 0.4, 0.35, 0.62, 0.02)) c = hex('#f7f0e1');
  const dots = [[0.57, 0.57, '#ffc83d'], [0.68, 0.5, '#ff7a59'], [0.79, 0.43, '#5ed3b4']];
  for (const [x, y, col] of dots) if (Math.hypot(u - x, v - y) <= 0.052) c = hex(col);
  return c;
}
function render(size, round) {
  const px = new Uint8Array(size * size * 4), S = 4;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const c = colorAt((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size, round);
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
    }
    const i = (y * size + x) * 4;
    if (a) { px[i] = r / a; px[i + 1] = g / a; px[i + 2] = b / a; px[i + 3] = 255 * a / (S * S); }
  }
  return px;
}
const root = path.join(__dirname, '..');
for (const s of [192, 512]) png(path.join(root, 'www/icons/icon-' + s + '.png'), s, s, render(s, false));
png(path.join(root, 'build/icon.png'), 512, 512, render(512, false));
const res = process.argv[2];
if (res) { // android res folder
  const dens = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [d, s] of Object.entries(dens)) {
    png(path.join(res, 'mipmap-' + d, 'ic_launcher.png'), s, s, render(s, false));
    png(path.join(res, 'mipmap-' + d, 'ic_launcher_round.png'), s, s, render(s, true));
    png(path.join(res, 'mipmap-' + d, 'ic_launcher_foreground.png'), s, s, render(s, false));
  }
  try { fs.rmSync(path.join(res, 'mipmap-anydpi-v26'), { recursive: true, force: true }); } catch (e) { /* none */ }
}
console.log('icons written');
