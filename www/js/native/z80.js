// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// NOVA 16 — Zilog Z80 interpreter (sound co-processor)
(function (G) {
'use strict';
const SZ53 = new Uint8Array(256), SZ53P = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  SZ53[i] = (i & 0xA8) | (i === 0 ? 0x40 : 0);
  let p = i; p ^= p >> 4; p ^= p >> 2; p ^= p >> 1;
  SZ53P[i] = SZ53[i] | ((p & 1) ? 0 : 4);
}
const CYC = [
  4, 10, 7, 6, 4, 4, 7, 4, 4, 11, 7, 6, 4, 4, 7, 4,
  8, 10, 7, 6, 4, 4, 7, 4, 12, 11, 7, 6, 4, 4, 7, 4,
  7, 10, 16, 6, 4, 4, 7, 4, 7, 11, 16, 6, 4, 4, 7, 4,
  7, 10, 13, 6, 11, 11, 10, 4, 7, 11, 13, 6, 4, 4, 7, 4,
  4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4,
  4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4,
  4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4,
  7, 7, 7, 7, 7, 7, 4, 7, 4, 4, 4, 4, 4, 4, 7, 4,
  4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4,
  4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4,
  4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4,
  4, 4, 4, 4, 4, 4, 7, 4, 4, 4, 4, 4, 4, 4, 7, 4,
  5, 10, 10, 10, 10, 11, 7, 11, 5, 10, 10, 0, 10, 17, 7, 11,
  5, 10, 10, 11, 10, 11, 7, 11, 5, 4, 10, 11, 10, 0, 7, 11,
  5, 10, 10, 19, 10, 11, 7, 11, 5, 4, 10, 4, 10, 0, 7, 11,
  5, 10, 10, 4, 10, 11, 7, 11, 5, 6, 10, 4, 10, 0, 7, 11];

class Z80 {
  constructor(bus) { this.bus = bus; this.cycles = 0; this.reset(); }
  reset() {
    this.a = 0xFF; this.f = 0xFF; this.b = 0; this.c = 0; this.d = 0; this.e = 0; this.h = 0; this.l = 0;
    this.af_ = 0xFFFF; this.bc_ = 0; this.de_ = 0; this.hl_ = 0;
    this.ix = 0xFFFF; this.iy = 0xFFFF; this.sp = 0xFFFF; this.pc = 0; this.i = 0; this.r = 0;
    this.iff1 = 0; this.iff2 = 0; this.im = 0; this.halted = false; this.eiDelay = false; this.intLine = false;
  }
  save() {
    const o = {};
    for (const k of ['a', 'f', 'b', 'c', 'd', 'e', 'h', 'l', 'af_', 'bc_', 'de_', 'hl_', 'ix', 'iy', 'sp', 'pc', 'i', 'r', 'iff1', 'iff2', 'im', 'halted', 'eiDelay', 'intLine', 'cycles']) o[k] = this[k];
    return o;
  }
  load(o) { Object.assign(this, o); }

  rb(a) { return this.bus.zread(a & 0xFFFF); }
  wb(a, v) { this.bus.zwrite(a & 0xFFFF, v & 0xFF); }
  rw(a) { return this.rb(a) | (this.rb(a + 1) << 8); }
  ww(a, v) { this.wb(a, v); this.wb(a + 1, v >> 8); }
  fb() { const v = this.rb(this.pc); this.pc = (this.pc + 1) & 0xFFFF; return v; }
  fw() { const v = this.rw(this.pc); this.pc = (this.pc + 2) & 0xFFFF; return v; }
  fd() { return (this.fb() << 24) >> 24; }
  push(v) { this.sp = (this.sp - 2) & 0xFFFF; this.ww(this.sp, v); }
  pop() { const v = this.rw(this.sp); this.sp = (this.sp + 2) & 0xFFFF; return v; }

  get bc() { return (this.b << 8) | this.c; } set bc(v) { this.b = (v >> 8) & 0xFF; this.c = v & 0xFF; }
  get de() { return (this.d << 8) | this.e; } set de(v) { this.d = (v >> 8) & 0xFF; this.e = v & 0xFF; }
  get hl() { return (this.h << 8) | this.l; } set hl(v) { this.h = (v >> 8) & 0xFF; this.l = v & 0xFF; }
  get af() { return (this.a << 8) | this.f; } set af(v) { this.a = (v >> 8) & 0xFF; this.f = v & 0xFF; }

  getXY(x) { return x === 0 ? this.hl : x === 1 ? this.ix : this.iy; }
  setXY(x, v) { v &= 0xFFFF; if (x === 0) this.hl = v; else if (x === 1) this.ix = v; else this.iy = v; }
  getRP(p, x) { switch (p) { case 0: return this.bc; case 1: return this.de; case 2: return this.getXY(x); default: return this.sp; } }
  setRP(p, v, x) { v &= 0xFFFF; switch (p) { case 0: this.bc = v; break; case 1: this.de = v; break; case 2: this.setXY(x, v); break; default: this.sp = v; } }
  getRP2(p, x) { return p === 3 ? this.af : this.getRP(p, x); }
  setRP2(p, v, x) { if (p === 3) this.af = v & 0xFFFF; else this.setRP(p, v, x); }
  // register by index; x selects H/L replacement (IXh/IXl); 6 = memory at this.ma
  getR(i, x) {
    switch (i) {
      case 0: return this.b; case 1: return this.c; case 2: return this.d; case 3: return this.e;
      case 4: return x === 0 ? this.h : x === 1 ? this.ix >> 8 : this.iy >> 8;
      case 5: return x === 0 ? this.l : x === 1 ? this.ix & 0xFF : this.iy & 0xFF;
      case 6: return this.rb(this.ma);
      default: return this.a;
    }
  }
  setR(i, v, x) {
    v &= 0xFF;
    switch (i) {
      case 0: this.b = v; break; case 1: this.c = v; break; case 2: this.d = v; break; case 3: this.e = v; break;
      case 4: if (x === 0) this.h = v; else if (x === 1) this.ix = (this.ix & 0xFF) | (v << 8); else this.iy = (this.iy & 0xFF) | (v << 8); break;
      case 5: if (x === 0) this.l = v; else if (x === 1) this.ix = (this.ix & 0xFF00) | v; else this.iy = (this.iy & 0xFF00) | v; break;
      case 6: this.wb(this.ma, v); break;
      default: this.a = v;
    }
  }
  // compute memory address for (HL)/(IX+d)/(IY+d)
  mAddr(x) { this.ma = x === 0 ? this.hl : (this.getXY(x) + this.fd()) & 0xFFFF; }

  cc(y) {
    const f = this.f;
    switch (y) {
      case 0: return !(f & 0x40); case 1: return !!(f & 0x40); case 2: return !(f & 1); case 3: return !!(f & 1);
      case 4: return !(f & 4); case 5: return !!(f & 4); case 6: return !(f & 0x80); default: return !!(f & 0x80);
    }
  }
  alu(y, v) {
    const a = this.a;
    switch (y) {
      case 0: case 1: { const r = a + v + (y === 1 ? this.f & 1 : 0); const rr = r & 0xFF;
        this.f = SZ53[rr] | ((a ^ v ^ r) & 0x10) | (((a ^ ~v) & (a ^ r) & 0x80) ? 4 : 0) | (r > 0xFF ? 1 : 0); this.a = rr; break; }
      case 2: case 3: case 7: { const r = a - v - (y === 3 ? this.f & 1 : 0); const rr = r & 0xFF;
        let f = (rr & 0x80) | (rr === 0 ? 0x40 : 0) | ((a ^ v ^ r) & 0x10) | (((a ^ v) & (a ^ r) & 0x80) ? 4 : 0) | 2 | (r < 0 ? 1 : 0);
        if (y === 7) { this.f = f | (v & 0x28); } else { this.f = f | (rr & 0x28); this.a = rr; } break; }
      case 4: this.a = a & v; this.f = SZ53P[this.a] | 0x10; break;
      case 5: this.a = a ^ v; this.f = SZ53P[this.a]; break;
      default: this.a = a | v; this.f = SZ53P[this.a];
    }
  }
  inc8(v) { const r = (v + 1) & 0xFF; this.f = (this.f & 1) | SZ53[r] | ((v & 0xF) === 0xF ? 0x10 : 0) | (v === 0x7F ? 4 : 0); return r; }
  dec8(v) { const r = (v - 1) & 0xFF; this.f = (this.f & 1) | 2 | SZ53[r] | ((v & 0xF) === 0 ? 0x10 : 0) | (v === 0x80 ? 4 : 0); return r; }
  add16(a, b) { const r = a + b; this.f = (this.f & 0xC4) | ((r >> 8) & 0x28) | (((a ^ b ^ r) >> 8) & 0x10) | (r > 0xFFFF ? 1 : 0); return r & 0xFFFF; }
  adc16(v) { const hl = this.hl, r = hl + v + (this.f & 1);
    this.f = ((r >> 8) & 0xA8) | ((r & 0xFFFF) ? 0 : 0x40) | (((hl ^ v ^ r) >> 8) & 0x10) | (((hl ^ ~v) & (hl ^ r) & 0x8000) ? 4 : 0) | (r > 0xFFFF ? 1 : 0);
    this.hl = r & 0xFFFF; }
  sbc16(v) { const hl = this.hl, r = hl - v - (this.f & 1);
    this.f = ((r >> 8) & 0xA8) | ((r & 0xFFFF) ? 0 : 0x40) | (((hl ^ v ^ r) >> 8) & 0x10) | (((hl ^ v) & (hl ^ r) & 0x8000) ? 4 : 0) | 2 | (r < 0 ? 1 : 0);
    this.hl = r & 0xFFFF; }
  rot(y, v) {
    let r, c;
    switch (y) {
      case 0: c = v >> 7; r = ((v << 1) | c) & 0xFF; break;
      case 1: c = v & 1; r = (v >> 1) | (c << 7); break;
      case 2: c = v >> 7; r = ((v << 1) | (this.f & 1)) & 0xFF; break;
      case 3: c = v & 1; r = (v >> 1) | ((this.f & 1) << 7); break;
      case 4: c = v >> 7; r = (v << 1) & 0xFF; break;
      case 5: c = v & 1; r = (v >> 1) | (v & 0x80); break;
      case 6: c = v >> 7; r = ((v << 1) | 1) & 0xFF; break;
      default: c = v & 1; r = v >> 1;
    }
    this.f = SZ53P[r] | c;
    return r;
  }
  daa() {
    let a = this.a, f = this.f, corr = 0, c = f & 1, h;
    if ((f & 0x10) || (a & 0xF) > 9) corr = 6;
    if (c || a > 0x99) { corr |= 0x60; c = 1; }
    if (f & 2) { h = (f & 0x10) && (a & 0xF) < 6; a = (a - corr) & 0xFF; }
    else { h = (a & 0xF) > 9; a = (a + corr) & 0xFF; }
    this.f = SZ53P[a] | (h ? 0x10 : 0) | (f & 2) | c;
    this.a = a;
  }

  run(until) {
    while (this.cycles < until) {
      if (this.intLine && this.iff1 && !this.eiDelay) {
        this.halted = false; this.iff1 = this.iff2 = 0;
        this.push(this.pc);
        if (this.im === 2) { this.pc = this.rw((this.i << 8) | 0xFF); this.cycles += 19; }
        else { this.pc = 0x38; this.cycles += 13; }
        continue;
      }
      this.eiDelay = false;
      if (this.halted) { this.cycles += 4; this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F); continue; }
      this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F);
      this.cycles += this.exec(this.fb(), 0);
    }
  }

  exec(op, x) {
    const xx = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1, q = y & 1;
    let cyc = CYC[op] + (x ? 4 : 0);
    switch (xx) {
      case 0:
        switch (z) {
          case 0:
            switch (y) {
              case 0: break;
              case 1: { const t = this.af; this.af = this.af_; this.af_ = t; break; }
              case 2: { const d = this.fd(); this.b = (this.b - 1) & 0xFF; if (this.b) { this.pc = (this.pc + d) & 0xFFFF; cyc += 5; } break; }
              case 3: { const d = this.fd(); this.pc = (this.pc + d) & 0xFFFF; break; }
              default: { const d = this.fd(); if (this.cc(y - 4)) { this.pc = (this.pc + d) & 0xFFFF; cyc += 5; } }
            }
            break;
          case 1:
            if (q === 0) this.setRP(p, this.fw(), x);
            else this.setXY(x, this.add16(this.getXY(x), this.getRP(p, x)));
            break;
          case 2:
            switch (y) {
              case 0: this.wb(this.bc, this.a); break;
              case 1: this.a = this.rb(this.bc); break;
              case 2: this.wb(this.de, this.a); break;
              case 3: this.a = this.rb(this.de); break;
              case 4: this.ww(this.fw(), this.getXY(x)); break;
              case 5: this.setXY(x, this.rw(this.fw())); break;
              case 6: this.wb(this.fw(), this.a); break;
              default: this.a = this.rb(this.fw());
            }
            break;
          case 3: if (q === 0) this.setRP(p, this.getRP(p, x) + 1, x); else this.setRP(p, this.getRP(p, x) - 1, x); break;
          case 4: if (y === 6) { this.mAddr(x); if (x) cyc += 8; } this.setR(y, this.inc8(this.getR(y, x)), x); break;
          case 5: if (y === 6) { this.mAddr(x); if (x) cyc += 8; } this.setR(y, this.dec8(this.getR(y, x)), x); break;
          case 6: if (y === 6) { this.mAddr(x); if (x) cyc += 5; } this.setR(y, this.fb(), x); break;
          default:
            switch (y) {
              case 0: { const c = this.a >> 7; this.a = ((this.a << 1) | c) & 0xFF; this.f = (this.f & 0xC4) | (this.a & 0x28) | c; break; }
              case 1: { const c = this.a & 1; this.a = (this.a >> 1) | (c << 7); this.f = (this.f & 0xC4) | (this.a & 0x28) | c; break; }
              case 2: { const c = this.a >> 7; this.a = ((this.a << 1) | (this.f & 1)) & 0xFF; this.f = (this.f & 0xC4) | (this.a & 0x28) | c; break; }
              case 3: { const c = this.a & 1; this.a = (this.a >> 1) | ((this.f & 1) << 7); this.f = (this.f & 0xC4) | (this.a & 0x28) | c; break; }
              case 4: this.daa(); break;
              case 5: this.a ^= 0xFF; this.f = (this.f & 0xC5) | 0x12 | (this.a & 0x28); break;
              case 6: this.f = (this.f & 0xC4) | 1 | (this.a & 0x28); break;
              default: this.f = ((this.f & 0xC5) | ((this.f & 1) << 4) | (this.a & 0x28)) ^ 1;
            }
        }
        break;
      case 1:
        if (op === 0x76) { this.halted = true; break; }
        if (y === 6 || z === 6) { this.mAddr(x); if (x) cyc += 8; this.setR(y, this.getR(z, 0), 0); }
        else this.setR(y, this.getR(z, x), x);
        break;
      case 2:
        if (z === 6) { this.mAddr(x); if (x) cyc += 8; }
        this.alu(y, this.getR(z, x));
        break;
      default:
        switch (z) {
          case 0: if (this.cc(y)) { this.pc = this.pop(); cyc += 6; } break;
          case 1:
            if (q === 0) this.setRP2(p, this.pop(), x);
            else switch (p) {
              case 0: this.pc = this.pop(); break;
              case 1: { let t = this.bc; this.bc = this.bc_; this.bc_ = t; t = this.de; this.de = this.de_; this.de_ = t; t = this.hl; this.hl = this.hl_; this.hl_ = t; break; }
              case 2: this.pc = this.getXY(x); break;
              default: this.sp = this.getXY(x);
            }
            break;
          case 2: { const nn = this.fw(); if (this.cc(y)) this.pc = nn; break; }
          case 3:
            switch (y) {
              case 0: this.pc = this.fw(); break;
              case 1: return this.execCB(x);
              case 2: this.fb(); break; // OUT (n),A — no ports on this bus
              case 3: this.fb(); this.a = 0xFF; break;
              case 4: { const v = this.rw(this.sp); this.ww(this.sp, this.getXY(x)); this.setXY(x, v); break; }
              case 5: { const t = this.de; this.de = this.hl; this.hl = t; break; }
              case 6: this.iff1 = this.iff2 = 0; break;
              default: this.iff1 = this.iff2 = 1; this.eiDelay = true;
            }
            break;
          case 4: { const nn = this.fw(); if (this.cc(y)) { this.push(this.pc); this.pc = nn; cyc += 7; } break; }
          case 5:
            if (q === 0) { this.push(this.getRP2(p, x)); break; }
            switch (p) {
              case 0: { const nn = this.fw(); this.push(this.pc); this.pc = nn; break; }
              case 1: case 3: {
                this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F);
                return this.exec(this.fb(), p === 1 ? 1 : 2);
              }
              default: return this.execED();
            }
            break;
          case 6: this.alu(y, this.fb()); break;
          default: this.push(this.pc); this.pc = y << 3;
        }
    }
    return cyc;
  }

  execCB(x) {
    let ma, op, v, cyc;
    if (x) { ma = (this.getXY(x) + this.fd()) & 0xFFFF; op = this.fb(); v = this.rb(ma); cyc = 23; }
    else { op = this.fb(); this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F); }
    const xx = op >> 6, y = (op >> 3) & 7, z = op & 7;
    if (!x) { if (z === 6) { this.ma = this.hl; } v = this.getR(z, 0); cyc = z === 6 ? (xx === 1 ? 12 : 15) : 8; }
    else if (xx === 1) cyc = 20;
    let r;
    switch (xx) {
      case 0: r = this.rot(y, v); break;
      case 1: { const m = v & (1 << y); this.f = (this.f & 1) | 0x10 | (m ? (m & 0x80) : 0x44) | (v & 0x28); return cyc; }
      case 2: r = v & ~(1 << y); break;
      default: r = v | (1 << y);
    }
    if (x) { this.wb(ma, r); if (z !== 6) this.setR(z, r, 0); }
    else this.setR(z, r, 0);
    return cyc;
  }

  execED() {
    const op = this.fb();
    this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F);
    const xx = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1, q = y & 1;
    if (xx === 1) {
      switch (z) {
        case 0: { const v = 0xFF; if (y !== 6) this.setR(y, v, 0); this.f = (this.f & 1) | SZ53P[v]; return 12; }
        case 1: return 12;
        case 2: if (q === 0) this.sbc16(this.getRP(p, 0)); else this.adc16(this.getRP(p, 0)); return 15;
        case 3: { const nn = this.fw(); if (q === 0) this.ww(nn, this.getRP(p, 0)); else this.setRP(p, this.rw(nn), 0); return 20; }
        case 4: { const v = this.a; this.a = 0; this.alu(2, v); return 8; }
        case 5: this.pc = this.pop(); this.iff1 = this.iff2; return 14;
        case 6: this.im = [0, 0, 1, 2, 0, 0, 1, 2][y]; return 8;
        default:
          switch (y) {
            case 0: this.i = this.a; return 9;
            case 1: this.r = this.a; return 9;
            case 2: this.a = this.i; this.f = (this.f & 1) | SZ53[this.a] | (this.iff2 ? 4 : 0); return 9;
            case 3: this.a = this.r; this.f = (this.f & 1) | SZ53[this.a] | (this.iff2 ? 4 : 0); return 9;
            case 4: { const m = this.rb(this.hl); this.wb(this.hl, (this.a << 4) | (m >> 4)); this.a = (this.a & 0xF0) | (m & 0xF); this.f = (this.f & 1) | SZ53P[this.a]; return 18; }
            case 5: { const m = this.rb(this.hl); this.wb(this.hl, (m << 4) | (this.a & 0xF)); this.a = (this.a & 0xF0) | (m >> 4); this.f = (this.f & 1) | SZ53P[this.a]; return 18; }
            default: return 8;
          }
      }
    }
    if (xx === 2 && z <= 3 && y >= 4) {
      const inc = (y & 1) ? -1 : 1, rep = y >= 6;
      switch (z) {
        case 0: { // LDI/LDD/LDIR/LDDR
          const v = this.rb(this.hl); this.wb(this.de, v);
          this.hl = (this.hl + inc) & 0xFFFF; this.de = (this.de + inc) & 0xFFFF; this.bc = (this.bc - 1) & 0xFFFF;
          const n = (v + this.a) & 0xFF;
          this.f = (this.f & 0xC1) | (this.bc ? 4 : 0) | (n & 8) | ((n & 2) << 4);
          if (rep && this.bc) { this.pc = (this.pc - 2) & 0xFFFF; return 21; }
          return 16;
        }
        case 1: { // CPI/CPD/CPIR/CPDR
          const v = this.rb(this.hl), r = (this.a - v) & 0xFF;
          const h = (this.a ^ v ^ r) & 0x10;
          this.hl = (this.hl + inc) & 0xFFFF; this.bc = (this.bc - 1) & 0xFFFF;
          const n = (r - (h ? 1 : 0)) & 0xFF;
          this.f = (this.f & 1) | 2 | (r & 0x80) | (r === 0 ? 0x40 : 0) | h | (this.bc ? 4 : 0) | (n & 8) | ((n & 2) << 4);
          if (rep && this.bc && r !== 0) { this.pc = (this.pc - 2) & 0xFFFF; return 21; }
          return 16;
        }
        case 2: { // INI etc — no ports
          this.wb(this.hl, 0xFF); this.hl = (this.hl + inc) & 0xFFFF; this.b = (this.b - 1) & 0xFF;
          this.f = SZ53[this.b] | 2;
          if (rep && this.b) { this.pc = (this.pc - 2) & 0xFFFF; return 21; }
          return 16;
        }
        default: { // OUTI etc
          this.rb(this.hl); this.hl = (this.hl + inc) & 0xFFFF; this.b = (this.b - 1) & 0xFF;
          this.f = SZ53[this.b] | 2;
          if (rep && this.b) { this.pc = (this.pc - 2) & 0xFFFF; return 21; }
          return 16;
        }
      }
    }
    return 8;
  }
}
G.Z80 = Z80;
})(typeof window !== 'undefined' ? window : globalThis);
