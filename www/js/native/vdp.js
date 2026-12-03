// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// NOVA 16 — video display processor (planes, window, sprites, DMA, shadow/highlight)
(function (G) {
'use strict';
const LV = [0, 52, 87, 116, 144, 172, 206, 255];
const SH = [0, 29, 52, 70, 87, 101, 116, 130];
const HI = [130, 144, 158, 172, 187, 206, 228, 255];
const PSIZE = [32, 64, 32, 128];

class VDP {
  constructor(sys) {
    this.sys = sys;
    this.vram = new Uint8Array(0x10000);
    this.cram = new Uint16Array(64);
    this.vsram = new Uint16Array(40);
    this.reg = new Uint8Array(32);
    this.pal = new Uint32Array(64); this.palS = new Uint32Array(64); this.palH = new Uint32Array(64);
    this.fb = new Uint32Array(320 * 240);
    this.la = new Uint8Array(336); this.lb = new Uint8Array(336); this.ls = new Uint8Array(336);
    this.reset();
  }
  reset() {
    this.vram.fill(0); this.cram.fill(0); this.vsram.fill(0); this.reg.fill(0);
    this.pending = false; this.code = 0; this.addr = 0; this.fill = false;
    this.vintPending = false; this.hintPending = false; this.hcounter = 0;
    this.vblank = true; this.flags = 0; this.odd = 0; this.line = 0; this.readBuf = 0;
    this.h40 = false; this.width = 256; this.im2 = false; this.v30 = false;
    for (let i = 0; i < 64; i++) this.updPal(i);
  }
  save() {
    return { vram: this.vram.slice(), cram: this.cram.slice(), vsram: this.vsram.slice(), reg: this.reg.slice(),
      p: [this.pending, this.code, this.addr, this.fill, this.vintPending, this.hintPending, this.hcounter, this.vblank, this.flags, this.odd] };
  }
  load(o) {
    this.vram.set(o.vram); this.cram.set(o.cram); this.vsram.set(o.vsram); this.reg.set(o.reg);
    [this.pending, this.code, this.addr, this.fill, this.vintPending, this.hintPending, this.hcounter, this.vblank, this.flags, this.odd] = o.p;
    for (let i = 0; i < 64; i++) this.updPal(i);
    this.updMode();
  }
  updPal(i) {
    const c = this.cram[i], r = (c >> 1) & 7, g = (c >> 5) & 7, b = (c >> 9) & 7;
    this.pal[i] = (0xFF000000 | (LV[b] << 16) | (LV[g] << 8) | LV[r]) >>> 0;
    this.palS[i] = (0xFF000000 | (SH[b] << 16) | (SH[g] << 8) | SH[r]) >>> 0;
    this.palH[i] = (0xFF000000 | (HI[b] << 16) | (HI[g] << 8) | HI[r]) >>> 0;
  }
  updMode() {
    this.h40 = (this.reg[12] & 0x81) !== 0;
    this.width = this.h40 ? 320 : 256;
    this.im2 = (this.reg[12] & 6) === 6;
    this.v30 = (this.reg[1] & 8) !== 0;
  }
  setReg(r, v) {
    this.reg[r] = v;
    if (r === 1 || r === 12) this.updMode();
    if (r === 0 || r === 1) this.sys.updateIrq();
  }
  irqLevel() {
    if (this.vintPending && (this.reg[1] & 0x20)) return 6;
    if (this.hintPending && (this.reg[0] & 0x10)) return 4;
    return 0;
  }
  ack(level) {
    if (level === 6) this.vintPending = false; else if (level === 4) this.hintPending = false;
  }

  // ---------- ports ----------
  writeCtrl(v) {
    if (this.pending) {
      this.pending = false;
      this.addr = (this.addr & 0x3FFF) | ((v & 3) << 14);
      this.code = (this.code & 3) | ((v >> 2) & 0x3C);
      if ((this.code & 0x20) && (this.reg[1] & 0x10)) this.dma();
      return;
    }
    if ((v & 0xC000) === 0x8000) {
      const r = (v >> 8) & 0x1F;
      if (r < 24) this.setReg(r, v & 0xFF);
      return;
    }
    this.pending = true;
    this.addr = (this.addr & 0xC000) | (v & 0x3FFF);
    this.code = (this.code & 0x3C) | (v >> 14);
  }
  writeWord(v) { // raw write at current address
    const a = this.addr;
    switch (this.code & 0xF) {
      case 1: {
        if (a & 1) v = ((v & 0xFF) << 8) | (v >> 8);
        const b = a & 0xFFFE;
        this.vram[b] = v >> 8; this.vram[b | 1] = v & 0xFF; break;
      }
      case 3: { const i = (a >> 1) & 0x3F; this.cram[i] = v & 0xEEE; this.updPal(i); break; }
      case 5: { const i = (a >> 1) & 0x3F; if (i < 40) this.vsram[i] = v & 0x7FF; break; }
    }
    this.addr = (a + this.reg[15]) & 0xFFFF;
  }
  writeData(v) {
    this.pending = false;
    if (this.fill) {
      this.fill = false;
      this.writeWord(v);
      let len = this.reg[19] | (this.reg[20] << 8); if (!len) len = 0x10000;
      const inc = this.reg[15], code = this.code & 0xF;
      let a = (this.addr - inc) & 0xFFFF;
      for (let i = 0; i < len; i++) {
        if (code === 1) this.vram[a ^ 1] = v >> 8;
        else if (code === 3) { const j = (a >> 1) & 0x3F; this.cram[j] = v & 0xEEE; this.updPal(j); }
        else if (code === 5) { const j = (a >> 1) & 0x3F; if (j < 40) this.vsram[j] = v & 0x7FF; }
        a = (a + inc) & 0xFFFF;
      }
      this.addr = a;
      this.reg[19] = this.reg[20] = 0;
      this.code &= 0x1F;
      return;
    }
    this.writeWord(v);
  }
  readData() {
    this.pending = false;
    const a = this.addr; let v = 0;
    switch (this.code & 0xF) {
      case 0: v = (this.vram[a & 0xFFFE] << 8) | this.vram[a | 1]; break;
      case 4: { const i = (a >> 1) & 0x3F; v = i < 40 ? this.vsram[i] : this.vsram[0]; break; }
      case 8: v = this.cram[(a >> 1) & 0x3F]; break;
      case 0xC: v = this.vram[a ^ 1]; break;
    }
    this.addr = (a + this.reg[15]) & 0xFFFF;
    return v;
  }
  readStatus() {
    this.pending = false;
    const pos = this.sys.linePos();
    const disp = (this.reg[1] & 0x40) !== 0;
    let s = 0x3600 | this.flags | (this.vintPending ? 0x80 : 0) | (this.odd && this.im2 ? 0x10 : 0);
    if (this.vblank || !disp) s |= 8;
    if (pos > 0.86 || pos < 0.02) s |= 4;
    if (this.sys.pal) s |= 1;
    this.flags = 0;
    return s;
  }
  hv() {
    const pos = Math.min(this.sys.linePos(), 0.999);
    let h;
    if (this.h40) { const i = (pos * 211) | 0; h = i <= 0xB6 ? i : i - 0xB7 + 0xE4; }
    else { const i = (pos * 171) | 0; h = i <= 0x93 ? i : i - 0x94 + 0xE9; }
    let v = this.line;
    if (this.sys.pal) { if (v > 0x102) v -= 57; } else if (v > 0xEA) v -= 6;
    v &= 0xFF;
    if (this.im2) v = ((v << 1) | (v >> 7)) & 0xFF;
    return (v << 8) | (h & 0xFF);
  }

  dma() {
    let len = this.reg[19] | (this.reg[20] << 8); if (!len) len = 0x10000;
    const mode = this.reg[23] >> 6;
    if (mode < 2) {
      let src = ((this.reg[21] | (this.reg[22] << 8) | ((this.reg[23] & 0x7F) << 16)) << 1) >>> 0;
      const sys = this.sys;
      for (let i = 0; i < len; i++) {
        this.writeWord(sys.dmaRead(src));
        src = (src & 0xFE0000) | ((src + 2) & 0x1FFFF);
      }
      const sw = (src >>> 1) & 0x7FFFFF;
      this.reg[21] = sw & 0xFF; this.reg[22] = (sw >> 8) & 0xFF;
      this.reg[19] = this.reg[20] = 0;
      this.code &= 0x1F;
      sys.dmaStall(len);
    } else if (mode === 2) {
      this.fill = true;
    } else {
      let src = this.reg[21] | (this.reg[22] << 8);
      const inc = this.reg[15];
      for (let i = 0; i < len; i++) {
        this.vram[this.addr ^ 1] = this.vram[src ^ 1];
        src = (src + 1) & 0xFFFF; this.addr = (this.addr + inc) & 0xFFFF;
      }
      this.reg[21] = src & 0xFF; this.reg[22] = src >> 8;
      this.reg[19] = this.reg[20] = 0;
      this.code &= 0x1F;
    }
  }

  // ---------- rendering ----------
  plane(line, isA, out, x0, x1) {
    const r = this.reg, vram = this.vram, vs = this.vsram;
    const nt = isA ? (r[2] & 0x38) << 10 : (r[4] & 7) << 13;
    const hs = PSIZE[r[16] & 3], vsz = PSIZE[(r[16] >> 4) & 3];
    const im2 = this.im2, th = im2 ? 16 : 8, tsh = im2 ? 4 : 3;
    const pw = hs * 8 - 1, ph = vsz * th - 1;
    const hb = (r[13] & 0x3F) << 10;
    let ha;
    switch (r[11] & 3) {
      case 0: ha = hb; break;
      case 1: ha = hb + ((line & 7) << 2); break;
      case 2: ha = hb + ((line & ~7) << 2); break;
      default: ha = hb + (line << 2);
    }
    if (!isA) ha += 2;
    const hsc = ((vram[ha & 0xFFFF] << 8) | vram[(ha + 1) & 0xFFFF]) & 0x3FF;
    const col2 = (r[11] & 4) !== 0, off = isA ? 0 : 1;
    const ly = im2 ? line * 2 + this.odd : line;
    let lastKey = -1, rowAddr = 0, pal = 0, hf = 0;
    for (let x = x0; x < x1; x++) {
      const vsv = col2 ? vs[Math.min(((x >> 4) << 1) + off, 39)] : vs[off];
      const py = (ly + (im2 ? vsv : vsv & 0x3FF)) & ph;
      const px = (x - hsc) & pw;
      const cell = (py >> tsh) * hs + (px >> 3);
      const key = (cell << 4) | (py & (th - 1));
      if (key !== lastKey) {
        lastKey = key;
        const ea = (nt + cell * 2) & 0xFFFF;
        const e = (vram[ea] << 8) | vram[ea | 1];
        let row = py & (th - 1);
        if (e & 0x1000) row = th - 1 - row;
        rowAddr = im2 ? ((e & 0x3FF) << 6) + (row << 2) : ((e & 0x7FF) << 5) + (row << 2);
        pal = ((e >> 9) & 0x30) | ((e >> 9) & 0x40);
        hf = e & 0x800;
      }
      let c = px & 7; if (hf) c = 7 - c;
      const by = vram[(rowAddr + (c >> 1)) & 0xFFFF];
      out[x] = pal | ((c & 1) ? by & 15 : by >> 4);
    }
  }
  windowPlane(line, out, x0, x1) {
    const r = this.reg, vram = this.vram;
    const nt = (r[3] & (this.h40 ? 0x3C : 0x3E)) << 10;
    const ww = this.h40 ? 64 : 32;
    const im2 = this.im2, th = im2 ? 16 : 8, tsh = im2 ? 4 : 3;
    const py = im2 ? line * 2 + this.odd : line;
    for (let x = x0; x < x1; x++) {
      const cell = (py >> tsh) * ww + (x >> 3);
      const ea = (nt + cell * 2) & 0xFFFF;
      const e = (vram[ea] << 8) | vram[ea | 1];
      let row = py & (th - 1); if (e & 0x1000) row = th - 1 - row;
      const ra = im2 ? ((e & 0x3FF) << 6) + (row << 2) : ((e & 0x7FF) << 5) + (row << 2);
      let c = x & 7; if (e & 0x800) c = 7 - c;
      const by = vram[(ra + (c >> 1)) & 0xFFFF];
      out[x] = ((e >> 9) & 0x30) | ((e >> 9) & 0x40) | ((c & 1) ? by & 15 : by >> 4);
    }
  }
  sprites(line, out, W) {
    out.fill(0, 0, W);
    const vram = this.vram, h40 = this.h40, im2 = this.im2;
    const sat = (this.reg[5] & (h40 ? 0x7E : 0x7F)) << 9;
    const maxS = h40 ? 80 : 64, maxL = h40 ? 20 : 16, maxCells = h40 ? 40 : 32;
    const th = im2 ? 16 : 8, ly = im2 ? line * 2 + this.odd : line;
    let idx = 0, n = 0, onLine = 0, cells = 0, masked = false, nonzero = false;
    do {
      const a = (sat + idx * 8) & 0xFFFF;
      const yr = ((vram[a] << 8) | vram[a + 1]) & (im2 ? 0x3FF : 0x1FF);
      const sy = yr - (im2 ? 256 : 128);
      const sz = vram[a + 2], hsz = ((sz >> 2) & 3) + 1, vsz = (sz & 3) + 1;
      const link = vram[a + 3] & 0x7F;
      if (ly >= sy && ly < sy + vsz * th) {
        if (++onLine > maxL) { this.flags |= 0x40; break; }
        const at = (vram[a + 4] << 8) | vram[a + 5];
        const xr = ((vram[a + 6] << 8) | vram[a + 7]) & 0x1FF;
        if (xr === 0) { if (nonzero) masked = true; } else nonzero = true;
        let row = ly - sy;
        if (at & 0x1000) row = vsz * th - 1 - row;
        const cy = (row / th) | 0, tr = row % th;
        const pal = ((at >> 9) & 0x30) | ((at >> 9) & 0x40), hf = at & 0x800, base = at & 0x7FF;
        const sx = xr - 128;
        for (let cx = 0; cx < hsz; cx++) {
          if (++cells > maxCells) { this.flags |= 0x40; masked = true; break; }
          if (masked) continue;
          const cellX = hf ? hsz - 1 - cx : cx;
          const t = base + cellX * vsz + cy;
          const ra = im2 ? ((t & 0x3FF) << 6) + (tr << 2) : ((t & 0x7FF) << 5) + (tr << 2);
          const x0 = sx + cx * 8;
          if (x0 >= W || x0 <= -8) continue;
          for (let p = 0; p < 8; p++) {
            const x = x0 + p;
            if (x < 0 || x >= W) continue;
            const c = hf ? 7 - p : p;
            const by = vram[(ra + (c >> 1)) & 0xFFFF];
            const px = (c & 1) ? by & 15 : by >> 4;
            if (!px) continue;
            if (out[x] & 15) { this.flags |= 0x20; continue; }
            out[x] = pal | px;
          }
        }
        if (cells > maxCells) break;
      }
      idx = link;
      if (++n >= maxS || idx >= maxS) break;
    } while (idx !== 0);
  }
  renderLine(line) {
    const r = this.reg, W = this.width, fb = this.fb, base = line * 320;
    const bgi = r[7] & 0x3F;
    if (!(r[1] & 0x40)) { const c = this.pal[bgi]; for (let x = 0; x < W; x++) fb[base + x] = c; return; }
    const la = this.la, lb = this.lb, ls = this.ls;
    this.plane(line, false, lb, 0, W);
    // window / plane A split
    const wv = r[18], wh = r[17];
    const vp = (wv & 0x1F) * 8, hp = Math.min((wh & 0x1F) * 16, W);
    const inV = (wv & 0x80) ? line >= vp : line < vp;
    if (inV) this.windowPlane(line, la, 0, W);
    else if (wh & 0x80) { this.plane(line, true, la, 0, hp); if (hp < W) this.windowPlane(line, la, hp, W); }
    else { if (hp > 0) this.windowPlane(line, la, 0, hp); this.plane(line, true, la, hp, W); }
    this.sprites(line, ls, W);
    const pal = this.pal;
    if (r[12] & 8) {
      const ps = this.palS, ph = this.palH;
      for (let x = 0; x < W; x++) {
        const a = la[x], b = lb[x], s = ls[x];
        const shadow = !((a | b) & 0x40);
        let pp;
        if ((a & 0x4F) > 0x40) pp = a; else if ((b & 0x4F) > 0x40) pp = b;
        else if (a & 15) pp = a; else if (b & 15) pp = b; else pp = bgi;
        const ppHi = (pp & 0x40) && (pp & 15);
        if (s & 15) {
          const sc = s & 0x3F, sHi = s & 0x40;
          if (sc === 0x3E || sc === 0x3F) { // operator sprites
            if (sHi || !ppHi) {
              fb[base + x] = sc === 0x3F ? ps[pp & 0x3F] : (shadow && !ppHi ? pal[pp & 0x3F] : ph[pp & 0x3F]);
              continue;
            }
            fb[base + x] = pal[pp & 0x3F]; continue;
          }
          if (sHi || !ppHi) { fb[base + x] = (sHi || !shadow) ? pal[sc] : ps[sc]; continue; }
        }
        fb[base + x] = (ppHi || !shadow) ? pal[pp & 0x3F] : ps[pp & 0x3F];
      }
    } else {
      for (let x = 0; x < W; x++) {
        const a = la[x], b = lb[x], s = ls[x];
        let pp;
        if ((s & 0x4F) > 0x40) pp = s;
        else if ((a & 0x4F) > 0x40) pp = a;
        else if ((b & 0x4F) > 0x40) pp = b;
        else if (s & 15) pp = s;
        else if (a & 15) pp = a;
        else if (b & 15) pp = b;
        else pp = bgi;
        fb[base + x] = pal[pp & 0x3F];
      }
    }
    if (r[0] & 0x20) { const c = pal[bgi]; for (let x = 0; x < 8; x++) fb[base + x] = c; }
  }
}
G.VDP = VDP;
})(typeof window !== 'undefined' ? window : globalThis);
