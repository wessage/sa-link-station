// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// NOVA 16 — Motorola 68000 interpreter
(function (G) {
'use strict';
const MASK = [0xFF, 0xFFFF, 0xFFFFFFFF];
const MSB = [0x80, 0x8000, 0x80000000];
const BYTES = [1, 2, 4];
// effective-address timing: [byte/word, long][Dn,An,(An),(An)+,-(An),d16(An),d8(An,Xn),abs.w,abs.l,d16(PC),d8(PC,Xn),#imm]
const EAC = [[0, 0, 4, 4, 6, 8, 10, 8, 12, 8, 10, 4], [0, 0, 8, 8, 10, 12, 14, 12, 16, 12, 14, 8]];
const eac = (m, r, sz) => EAC[sz === 2 ? 1 : 0][m < 7 ? m : 7 + (r > 4 ? 4 : r)];
const msk = (v, sz) => sz === 2 ? v >>> 0 : v & MASK[sz];

class M68K {
  constructor(bus) {
    this.bus = bus;
    this.d = new Int32Array(8);
    this.a = new Int32Array(8);
    this.pc = 0; this.opPC = 0; this.usp = 0; this.ssp = 0;
    this.s = 1; this.t = 0; this.im = 7;
    this.xf = 0; this.nf = 0; this.zf = 0; this.vf = 0; this.cf = 0;
    this.cycles = 0; this.irq = 0; this.stopped = false; this.imm = 0;
    this.ops = new Array(65536);
    const ill = () => this.exception(4, this.opPC);
    for (let op = 0; op < 65536; op++) this.ops[op] = this.gen(op) || ill;
  }

  // ---------- state ----------
  getCCR() { return (this.xf << 4) | (this.nf << 3) | (this.zf << 2) | (this.vf << 1) | this.cf; }
  setCCR(v) { this.xf = (v >> 4) & 1; this.nf = (v >> 3) & 1; this.zf = (v >> 2) & 1; this.vf = (v >> 1) & 1; this.cf = v & 1; }
  getSR() { return (this.t << 15) | (this.s << 13) | (this.im << 8) | this.getCCR(); }
  setSR(v) {
    const ns = (v >> 13) & 1;
    if (ns !== this.s) {
      if (ns) { this.usp = this.a[7]; this.a[7] = this.ssp; }
      else { this.ssp = this.a[7]; this.a[7] = this.usp; }
      this.s = ns;
    }
    this.t = (v >> 15) & 1; this.im = (v >> 8) & 7; this.setCCR(v);
  }
  reset() {
    this.s = 1; this.t = 0; this.im = 7; this.stopped = false;
    this.a[7] = this.r32(0); this.ssp = this.a[7];
    this.pc = this.r32(4) & 0xFFFFFF;
    this.cycles += 132;
  }
  save() {
    return { d: Array.from(this.d), a: Array.from(this.a), pc: this.pc, usp: this.usp, ssp: this.ssp, sr: this.getSR(), st: this.stopped, cy: this.cycles };
  }
  load(o) {
    this.d.set(o.d); this.a.set(o.a); this.pc = o.pc; this.usp = o.usp; this.ssp = o.ssp;
    this.s = (o.sr >> 13) & 1; this.t = (o.sr >> 15) & 1; this.im = (o.sr >> 8) & 7; this.setCCR(o.sr);
    this.stopped = o.st; this.cycles = o.cy;
  }

  // ---------- memory ----------
  r8(a) { return this.bus.read8(a & 0xFFFFFF); }
  r16(a) { return this.bus.read16(a & 0xFFFFFE); }
  r32(a) { return ((this.bus.read16(a & 0xFFFFFE) << 16) | this.bus.read16((a + 2) & 0xFFFFFE)) >>> 0; }
  w8(a, v) { this.bus.write8(a & 0xFFFFFF, v & 0xFF); }
  w16(a, v) { this.bus.write16(a & 0xFFFFFE, v & 0xFFFF); }
  w32(a, v) { this.bus.write16(a & 0xFFFFFE, (v >>> 16) & 0xFFFF); this.bus.write16((a + 2) & 0xFFFFFE, v & 0xFFFF); }
  f16() { const v = this.bus.read16(this.pc & 0xFFFFFE); this.pc = (this.pc + 2) & 0xFFFFFF; return v; }
  f16s() { return (this.f16() << 16) >> 16; }
  f32() { const h = this.f16(); return ((h << 16) | this.f16()) >>> 0; }
  push16(v) { this.a[7] -= 2; this.w16(this.a[7], v); }
  push32(v) { this.a[7] -= 4; this.w32(this.a[7], v); }
  pop16() { const v = this.r16(this.a[7]); this.a[7] += 2; return v; }
  pop32() { const v = this.r32(this.a[7]); this.a[7] += 4; return v; }

  // ---------- exceptions ----------
  exception(vec, pc) {
    const sr = this.getSR();
    if (!this.s) { this.usp = this.a[7]; this.a[7] = this.ssp; this.s = 1; }
    this.t = 0;
    this.push32(pc === undefined ? this.pc : pc);
    this.push16(sr);
    this.pc = this.r32(vec * 4) & 0xFFFFFF;
    this.cycles += 34;
  }
  priv() { this.exception(8, this.opPC); }
  interrupt(level) {
    this.stopped = false;
    const sr = this.getSR();
    if (!this.s) { this.usp = this.a[7]; this.a[7] = this.ssp; this.s = 1; }
    this.t = 0;
    this.push32(this.pc);
    this.push16(sr);
    this.im = level;
    this.bus.irqAck(level);
    this.pc = this.r32((24 + level) * 4) & 0xFFFFFF;
    this.cycles += 44;
  }
  run(until) {
    const ops = this.ops;
    while (this.cycles < until) {
      if (this.irq > this.im) this.interrupt(this.irq);
      if (this.stopped) { this.cycles = until; return; }
      this.opPC = this.pc;
      const op = this.f16();
      ops[op]();
    }
  }

  // ---------- effective addresses ----------
  idx(base) {
    const ext = this.f16();
    const r = (ext >> 12) & 7;
    let x = (ext & 0x8000) ? this.a[r] : this.d[r];
    if (!(ext & 0x800)) x = (x << 16) >> 16;
    return (base + x + ((ext << 24) >> 24)) & 0xFFFFFF;
  }
  // returns >=0 memory address, -1..-8 Dn, -9..-16 An, -17 immediate
  ea(m, r, sz) {
    switch (m) {
      case 0: return -1 - r;
      case 1: return -9 - r;
      case 2: return this.a[r] & 0xFFFFFF;
      case 3: { const v = this.a[r]; this.a[r] = v + (r === 7 && sz === 0 ? 2 : BYTES[sz]); return v & 0xFFFFFF; }
      case 4: { const v = this.a[r] - (r === 7 && sz === 0 ? 2 : BYTES[sz]); this.a[r] = v; return v & 0xFFFFFF; }
      case 5: { const ds = this.f16s(); return (this.a[r] + ds) & 0xFFFFFF; }
      case 6: return this.idx(this.a[r]);
    }
    switch (r) {
      case 0: return this.f16s() & 0xFFFFFF;
      case 1: return this.f32() & 0xFFFFFF;
      case 2: { const b = this.pc; return (b + this.f16s()) & 0xFFFFFF; }
      case 3: return this.idx(this.pc);
      default:
        this.imm = sz === 0 ? this.f16() & 0xFF : sz === 1 ? this.f16() : this.f32();
        return -17;
    }
  }
  rd(ref, sz) {
    if (ref >= 0) return sz === 0 ? this.bus.read8(ref) : sz === 1 ? this.bus.read16(ref & 0xFFFFFE) : this.r32(ref);
    if (ref >= -8) { const v = this.d[-1 - ref]; return sz === 0 ? v & 0xFF : sz === 1 ? v & 0xFFFF : v >>> 0; }
    if (ref >= -16) { const v = this.a[-9 - ref]; return sz === 0 ? v & 0xFF : sz === 1 ? v & 0xFFFF : v >>> 0; }
    return this.imm;
  }
  wr(ref, sz, v) {
    if (ref >= 0) {
      if (sz === 0) this.bus.write8(ref, v & 0xFF);
      else if (sz === 1) this.bus.write16(ref & 0xFFFFFE, v & 0xFFFF);
      else this.w32(ref, v);
      return;
    }
    if (ref >= -8) {
      const i = -1 - ref;
      if (sz === 0) this.d[i] = (this.d[i] & ~0xFF) | (v & 0xFF);
      else if (sz === 1) this.d[i] = (this.d[i] & ~0xFFFF) | (v & 0xFFFF);
      else this.d[i] = v;
      return;
    }
    if (ref >= -16) this.a[-9 - ref] = sz === 1 ? (v << 16) >> 16 : v;
  }
  setD(i, v, sz) {
    if (sz === 0) this.d[i] = (this.d[i] & ~0xFF) | (v & 0xFF);
    else if (sz === 1) this.d[i] = (this.d[i] & ~0xFFFF) | (v & 0xFFFF);
    else this.d[i] = v;
  }

  // ---------- ALU ----------
  nz(v, sz) { this.nf = (v & MSB[sz]) ? 1 : 0; this.zf = msk(v, sz) === 0 ? 1 : 0; }
  logic(v, sz) { const r = msk(v, sz); this.nf = (r & MSB[sz]) ? 1 : 0; this.zf = r === 0 ? 1 : 0; this.vf = 0; this.cf = 0; return r; }
  add(s, d, sz, wx) {
    const r0 = d + s + (wx ? this.xf : 0);
    const r = msk(r0, sz), msb = MSB[sz];
    this.cf = this.xf = r0 > MASK[sz] ? 1 : 0;
    this.vf = ((s ^ r) & (d ^ r) & msb) ? 1 : 0;
    this.nf = (r & msb) ? 1 : 0;
    if (wx) { if (r) this.zf = 0; } else this.zf = r ? 0 : 1;
    return r;
  }
  sub(s, d, sz, wx) {
    const r0 = d - s - (wx ? this.xf : 0);
    const r = msk(r0, sz), msb = MSB[sz];
    this.cf = this.xf = r0 < 0 ? 1 : 0;
    this.vf = ((s ^ d) & (r ^ d) & msb) ? 1 : 0;
    this.nf = (r & msb) ? 1 : 0;
    if (wx) { if (r) this.zf = 0; } else this.zf = r ? 0 : 1;
    return r;
  }
  cmp(s, d, sz) {
    const r0 = d - s;
    const r = msk(r0, sz), msb = MSB[sz];
    this.cf = r0 < 0 ? 1 : 0;
    this.vf = ((s ^ d) & (r ^ d) & msb) ? 1 : 0;
    this.nf = (r & msb) ? 1 : 0;
    this.zf = r ? 0 : 1;
  }
  abcd(s, d) {
    let r = (s & 15) + (d & 15) + this.xf;
    if (r > 9) r += 6;
    r += (s & 0xF0) + (d & 0xF0);
    const c = r > 0x99 ? 1 : 0;
    if (c) r -= 0xA0;
    r &= 0xFF;
    this.cf = this.xf = c; this.nf = (r >> 7) & 1; if (r) this.zf = 0; this.vf = 0;
    return r;
  }
  sbcd(s, d) {
    let r = (d & 15) - (s & 15) - this.xf;
    if (r < 0 || r > 9) r -= 6;
    r += (d & 0xF0) - (s & 0xF0);
    const c = (r < 0 || r > 0x99) ? 1 : 0;
    if (c) r += 0xA0;
    r &= 0xFF;
    this.cf = this.xf = c; this.nf = (r >> 7) & 1; if (r) this.zf = 0; this.vf = 0;
    return r;
  }
  cond(c) {
    switch (c) {
      case 0: return true;
      case 1: return false;
      case 2: return !this.cf && !this.zf;
      case 3: return !!(this.cf || this.zf);
      case 4: return !this.cf;
      case 5: return !!this.cf;
      case 6: return !this.zf;
      case 7: return !!this.zf;
      case 8: return !this.vf;
      case 9: return !!this.vf;
      case 10: return !this.nf;
      case 11: return !!this.nf;
      case 12: return this.nf === this.vf;
      case 13: return this.nf !== this.vf;
      case 14: return !this.zf && this.nf === this.vf;
      default: return !!this.zf || this.nf !== this.vf;
    }
  }
  shift(type, left, v, n, sz) {
    const m = MASK[sz], msb = MSB[sz];
    let c = 0;
    switch (type) {
      case 0: { // AS
        let vf = 0;
        if (left) {
          for (let i = 0; i < n; i++) { c = (v & msb) ? 1 : 0; const nv = msk(v << 1, sz); if ((nv ^ v) & msb) vf = 1; v = nv; }
        } else {
          const sgn = v & msb;
          for (let i = 0; i < n; i++) { c = v & 1; v = msk((v >>> 1) | sgn, sz); }
        }
        if (n) this.xf = c;
        this.cf = n ? c : 0; this.vf = vf; break;
      }
      case 1: // LS
        if (left) for (let i = 0; i < n; i++) { c = (v & msb) ? 1 : 0; v = msk(v << 1, sz); }
        else for (let i = 0; i < n; i++) { c = v & 1; v = v >>> 1; }
        if (n) this.xf = c;
        this.cf = n ? c : 0; this.vf = 0; break;
      case 2: { // ROX
        let x = this.xf;
        if (left) for (let i = 0; i < n; i++) { c = (v & msb) ? 1 : 0; v = msk((v << 1) | x, sz); x = c; }
        else for (let i = 0; i < n; i++) { c = v & 1; v = msk((v >>> 1) | (x ? msb : 0), sz); x = c; }
        this.xf = x; this.cf = x; this.vf = 0; break;
      }
      default: // RO
        if (left) for (let i = 0; i < n; i++) { c = (v & msb) ? 1 : 0; v = msk((v << 1) | c, sz); }
        else for (let i = 0; i < n; i++) { c = v & 1; v = msk((v >>> 1) | (c ? msb : 0), sz); }
        this.cf = n ? c : 0; this.vf = 0;
    }
    v = msk(v, sz) & m;
    if (sz === 2) v = v >>> 0;
    this.nf = (v & msb) ? 1 : 0; this.zf = v === 0 ? 1 : 0;
    return v;
  }

  // ---------- decoder ----------
  gen(op) {
    switch (op >>> 12) {
      case 0x0: return this.gen0(op);
      case 0x1: case 0x2: case 0x3: return this.genMove(op);
      case 0x4: return this.gen4(op);
      case 0x5: return this.gen5(op);
      case 0x6: return this.gen6(op);
      case 0x7: return this.gen7(op);
      case 0x8: return this.gen8(op);
      case 0x9: return this.genAddSub(op, false);
      case 0xA: return () => this.exception(10, this.opPC);
      case 0xB: return this.genB(op);
      case 0xC: return this.genC(op);
      case 0xD: return this.genAddSub(op, true);
      case 0xE: return this.genE(op);
      default: return () => this.exception(11, this.opPC);
    }
  }

  bitOp(t, mode, reg, getBit) {
    const c = this;
    if (mode === 1) return null;
    if (mode === 0) {
      return () => {
        const m = 1 << (getBit() & 31), v = c.d[reg];
        c.zf = (v & m) ? 0 : 1;
        if (t === 1) c.d[reg] = v ^ m; else if (t === 2) c.d[reg] = v & ~m; else if (t === 3) c.d[reg] = v | m;
        c.cycles += t === 0 ? 6 : (t === 2 ? 10 : 8);
      };
    }
    const ec = eac(mode, reg, 0);
    return () => {
      const m = 1 << (getBit() & 7);
      const ref = c.ea(mode, reg, 0), v = c.rd(ref, 0);
      c.zf = (v & m) ? 0 : 1;
      if (t === 1) c.wr(ref, 0, v ^ m); else if (t === 2) c.wr(ref, 0, v & ~m); else if (t === 3) c.wr(ref, 0, v | m);
      c.cycles += (t === 0 ? 4 : 8) + ec;
    };
  }

  gen0(op) {
    const c = this, mode = (op >> 3) & 7, reg = op & 7, rx = (op >> 9) & 7;
    if (op & 0x100) {
      if (mode === 1) { // MOVEP
        const om = (op >> 6) & 3;
        return () => {
          const ad = c.a[reg] + c.f16s();
          if (om === 0) { c.d[rx] = (c.d[rx] & ~0xFFFF) | (c.r8(ad) << 8) | c.r8(ad + 2); c.cycles += 16; }
          else if (om === 1) { c.d[rx] = (c.r8(ad) << 24) | (c.r8(ad + 2) << 16) | (c.r8(ad + 4) << 8) | c.r8(ad + 6); c.cycles += 24; }
          else if (om === 2) { const v = c.d[rx]; c.w8(ad, v >> 8); c.w8(ad + 2, v); c.cycles += 16; }
          else { const v = c.d[rx]; c.w8(ad, v >>> 24); c.w8(ad + 2, v >> 16); c.w8(ad + 4, v >> 8); c.w8(ad + 6, v); c.cycles += 24; }
        };
      }
      return this.bitOp((op >> 6) & 3, mode, reg, () => c.d[rx]);
    }
    const kind = rx;
    if (kind === 4) return this.bitOp((op >> 6) & 3, mode, reg, () => c.f16());
    const sz = (op >> 6) & 3;
    if (kind === 7 || sz === 3) return null;
    if ((op & 0x3F) === 0x3C) {
      if (kind !== 0 && kind !== 1 && kind !== 5) return null;
      if (sz === 0) return () => {
        const v = c.f16() & 0xFF; let r = c.getCCR();
        r = kind === 0 ? r | v : kind === 1 ? r & v : r ^ v; c.setCCR(r); c.cycles += 20;
      };
      if (sz === 1) return () => {
        if (!c.s) return c.priv();
        const v = c.f16(); let r = c.getSR();
        r = kind === 0 ? r | v : kind === 1 ? r & v : r ^ v; c.setSR(r); c.cycles += 20;
      };
      return null;
    }
    if (mode === 1) return null;
    const ec = eac(mode, reg, sz);
    const readImm = sz === 0 ? () => c.f16() & 0xFF : sz === 1 ? () => c.f16() : () => c.f32();
    if (kind === 6) return () => {
      const s = readImm(); const ref = c.ea(mode, reg, sz); c.cmp(s, c.rd(ref, sz), sz);
      c.cycles += mode === 0 ? (sz === 2 ? 14 : 8) : 8 + ec;
    };
    const cyc = mode === 0 ? (sz === 2 ? 16 : 8) : (sz === 2 ? 20 : 12) + ec;
    let f;
    switch (kind) {
      case 0: f = (s, d) => c.logic(d | s, sz); break;
      case 1: f = (s, d) => c.logic(d & s, sz); break;
      case 2: f = (s, d) => c.sub(s, d, sz, 0); break;
      case 3: f = (s, d) => c.add(s, d, sz, 0); break;
      default: f = (s, d) => c.logic(d ^ s, sz);
    }
    return () => { const s = readImm(); const ref = c.ea(mode, reg, sz); c.wr(ref, sz, f(s, c.rd(ref, sz))); c.cycles += cyc; };
  }

  genMove(op) {
    const c = this, top = op >>> 12;
    const sz = top === 1 ? 0 : top === 3 ? 1 : 2;
    const dr = (op >> 9) & 7, dm = (op >> 6) & 7, sm = (op >> 3) & 7, sr = op & 7;
    if (sm === 7 && sr > 4) return null;
    const cs = eac(sm, sr, sz);
    if (dm === 1) {
      if (sz === 0) return null;
      return () => { const v = c.rd(c.ea(sm, sr, sz), sz); c.a[dr] = sz === 1 ? (v << 16) >> 16 : v; c.cycles += 4 + cs; };
    }
    if (dm === 7 && dr > 1) return null;
    const cyc = 4 + cs + (dm === 4 ? eac(2, 0, sz) : eac(dm, dr, sz));
    return () => {
      const v = c.rd(c.ea(sm, sr, sz), sz);
      c.wr(c.ea(dm, dr, sz), sz, v);
      c.nf = (v & MSB[sz]) ? 1 : 0; c.zf = v === 0 ? 1 : 0; c.vf = 0; c.cf = 0;
      c.cycles += cyc;
    };
  }

  movem(op) {
    const c = this, mode = (op >> 3) & 7, reg = op & 7;
    const sz = (op & 0x40) ? 2 : 1, step = sz === 2 ? 4 : 2;
    const toReg = (op & 0x400) !== 0;
    if (mode < 2) return null;
    if (!toReg) {
      if (mode === 3 || (mode === 7 && reg > 1)) return null;
      if (mode === 4) return () => {
        const mask = c.f16(); let ad = c.a[reg], n = 0;
        for (let i = 0; i < 16; i++) if (mask & (1 << i)) {
          const rn = 15 - i, v = rn < 8 ? c.d[rn] : c.a[rn - 8];
          ad -= step; if (sz === 2) c.w32(ad, v); else c.w16(ad, v); n++;
        }
        c.a[reg] = ad; c.cycles += 8 + n * (sz === 2 ? 8 : 4);
      };
      return () => {
        const mask = c.f16(); let ad = c.ea(mode, reg, sz), n = 0;
        for (let i = 0; i < 16; i++) if (mask & (1 << i)) {
          const v = i < 8 ? c.d[i] : c.a[i - 8];
          if (sz === 2) c.w32(ad, v); else c.w16(ad, v); ad += step; n++;
        }
        c.cycles += 8 + n * (sz === 2 ? 8 : 4) + eac(mode, reg, 1);
      };
    }
    if (mode === 4 || (mode === 7 && reg === 4)) return null;
    return () => {
      const mask = c.f16(); let n = 0;
      let ad = mode === 3 ? c.a[reg] & 0xFFFFFF : c.ea(mode, reg, sz);
      for (let i = 0; i < 16; i++) if (mask & (1 << i)) {
        const v = sz === 2 ? c.r32(ad) | 0 : (c.r16(ad) << 16) >> 16;
        if (i < 8) c.d[i] = v; else c.a[i - 8] = v;
        ad += step; n++;
      }
      if (mode === 3) c.a[reg] = ad;
      c.cycles += 12 + n * (sz === 2 ? 8 : 4) + (mode === 3 ? 0 : eac(mode, reg, 1));
    };
  }

  gen4(op) {
    const c = this, mode = (op >> 3) & 7, reg = op & 7, rx = (op >> 9) & 7;
    const sz = (op >> 6) & 3;
    if (op & 0x100) {
      if (sz === 3) { // LEA
        return () => { c.a[rx] = c.ea(mode, reg, 2); c.cycles += 4 + (mode === 6 || (mode === 7 && reg === 3) ? 8 : 0); };
      }
      if (sz === 2) { // CHK.W
        return () => {
          const s = (c.rd(c.ea(mode, reg, 1), 1) << 16) >> 16, v = (c.d[rx] << 16) >> 16;
          c.cycles += 10;
          if (v < 0) { c.nf = 1; c.exception(6); } else if (v > s) { c.nf = 0; c.exception(6); }
        };
      }
      return null;
    }
    const ec = eac(mode, reg, sz === 3 ? 1 : sz);
    switch ((op >> 8) & 0xF) {
      case 0x0:
        if (sz === 3) return () => { const ref = c.ea(mode, reg, 1); c.wr(ref, 1, c.getSR()); c.cycles += mode === 0 ? 6 : 8 + ec; };
        if (mode === 1) return null;
        return () => { const ref = c.ea(mode, reg, sz); c.wr(ref, sz, c.sub(c.rd(ref, sz), 0, sz, 1)); c.cycles += (mode === 0 ? 4 : 8 + ec) + (sz === 2 ? 2 : 0); };
      case 0x2:
        if (sz === 3 || mode === 1) return null;
        return () => { const ref = c.ea(mode, reg, sz); c.wr(ref, sz, 0); c.nf = 0; c.zf = 1; c.vf = 0; c.cf = 0; c.cycles += (mode === 0 ? 4 : 8 + ec) + (sz === 2 ? 2 : 0); };
      case 0x4:
        if (sz === 3) return () => { c.setCCR(c.rd(c.ea(mode, reg, 1), 1) & 0xFF); c.cycles += 12 + ec; };
        if (mode === 1) return null;
        return () => { const ref = c.ea(mode, reg, sz); c.wr(ref, sz, c.sub(c.rd(ref, sz), 0, sz, 0)); c.cycles += (mode === 0 ? 4 : 8 + ec) + (sz === 2 ? 2 : 0); };
      case 0x6:
        if (sz === 3) return () => { if (!c.s) return c.priv(); c.setSR(c.rd(c.ea(mode, reg, 1), 1)); c.cycles += 12 + ec; };
        if (mode === 1) return null;
        return () => { const ref = c.ea(mode, reg, sz); c.wr(ref, sz, c.logic(~c.rd(ref, sz), sz)); c.cycles += (mode === 0 ? 4 : 8 + ec) + (sz === 2 ? 2 : 0); };
      case 0x8:
        if (sz === 0) {
          if (mode === 1) return null;
          return () => { const ref = c.ea(mode, reg, 0); c.wr(ref, 0, c.sbcd(c.rd(ref, 0), 0)); c.cycles += mode === 0 ? 6 : 8 + ec; };
        }
        if (sz === 1) {
          if (mode === 0) return () => { const v = c.d[reg]; c.d[reg] = (v >>> 16) | (v << 16); c.nz(c.d[reg], 2); c.vf = 0; c.cf = 0; c.cycles += 4; };
          if (mode === 1) return null;
          return () => { const ad = c.ea(mode, reg, 2); c.push32(ad); c.cycles += 12; };
        }
        if (mode === 0) {
          if (sz === 2) return () => { const v = (c.d[reg] << 24) >> 24; c.setD(reg, v, 1); c.nz(v, 1); c.vf = 0; c.cf = 0; c.cycles += 4; };
          return () => { const v = (c.d[reg] << 16) >> 16; c.d[reg] = v; c.nz(v, 2); c.vf = 0; c.cf = 0; c.cycles += 4; };
        }
        return this.movem(op);
      case 0xA:
        if (op === 0x4AFC) return () => c.exception(4, c.opPC);
        if (sz === 3) {
          return () => {
            const ref = c.ea(mode, reg, 0), v = c.rd(ref, 0);
            c.nf = (v >> 7) & 1; c.zf = v ? 0 : 1; c.vf = 0; c.cf = 0;
            if (ref < 0) c.wr(ref, 0, v | 0x80); // Genesis bus blocks TAS write-back to memory
            c.cycles += mode === 0 ? 4 : 14 + ec;
          };
        }
        return () => { const v = c.rd(c.ea(mode, reg, sz), sz); c.nf = (v & MSB[sz]) ? 1 : 0; c.zf = v ? 0 : 1; c.vf = 0; c.cf = 0; c.cycles += 4 + ec; };
      case 0xC:
        if (sz >= 2) return this.movem(op);
        return null;
      case 0xE: {
        if ((op & 0xFFF0) === 0x4E40) { const v = 32 + (op & 15); return () => c.exception(v); }
        if ((op & 0xFFF8) === 0x4E50) return () => { const ds = c.f16s(); c.push32(c.a[reg]); c.a[reg] = c.a[7]; c.a[7] += ds; c.cycles += 16; };
        if ((op & 0xFFF8) === 0x4E58) return () => { c.a[7] = c.a[reg]; c.a[reg] = c.pop32(); c.cycles += 12; };
        if ((op & 0xFFF8) === 0x4E60) return () => { if (!c.s) return c.priv(); c.usp = c.a[reg]; c.cycles += 4; };
        if ((op & 0xFFF8) === 0x4E68) return () => { if (!c.s) return c.priv(); c.a[reg] = c.usp; c.cycles += 4; };
        switch (op) {
          case 0x4E70: return () => { if (!c.s) return c.priv(); c.cycles += 132; };
          case 0x4E71: return () => { c.cycles += 4; };
          case 0x4E72: return () => { if (!c.s) return c.priv(); const v = c.f16(); c.setSR(v); c.stopped = true; c.cycles += 4; };
          case 0x4E73: return () => { if (!c.s) return c.priv(); const sr = c.pop16(); c.pc = c.pop32() & 0xFFFFFF; c.setSR(sr); c.cycles += 20; };
          case 0x4E75: return () => { c.pc = c.pop32() & 0xFFFFFF; c.cycles += 16; };
          case 0x4E76: return () => { c.cycles += 4; if (c.vf) c.exception(7); };
          case 0x4E77: return () => { c.setCCR(c.pop16() & 0xFF); c.pc = c.pop32() & 0xFFFFFF; c.cycles += 20; };
        }
        if (sz === 2 && mode >= 2 && mode !== 3 && mode !== 4) {
          const jc = mode === 2 ? 16 : mode === 6 || (mode === 7 && reg === 3) ? 22 : mode === 7 && reg === 1 ? 20 : 18;
          return () => { const ad = c.ea(mode, reg, 2); c.push32(c.pc); c.pc = ad; c.cycles += jc; };
        }
        if (sz === 3 && mode >= 2 && mode !== 3 && mode !== 4) {
          const jc = mode === 2 ? 8 : mode === 6 || (mode === 7 && reg === 3) ? 14 : mode === 7 && reg === 1 ? 12 : 10;
          return () => { c.pc = c.ea(mode, reg, 2); c.cycles += jc; };
        }
        return null;
      }
    }
    return null;
  }

  gen5(op) {
    const c = this, mode = (op >> 3) & 7, reg = op & 7;
    const sz = (op >> 6) & 3;
    if (sz === 3) {
      const cc = (op >> 8) & 15;
      if (mode === 1) {
        return () => {
          const base = c.pc, ds = c.f16s();
          if (c.cond(cc)) { c.cycles += 12; return; }
          const v = ((c.d[reg] & 0xFFFF) - 1) & 0xFFFF;
          c.d[reg] = (c.d[reg] & ~0xFFFF) | v;
          if (v !== 0xFFFF) { c.pc = (base + ds) & 0xFFFFFF; c.cycles += 10; } else c.cycles += 14;
        };
      }
      if (mode === 7 && reg > 1) return null;
      const ec = eac(mode, reg, 0);
      return () => { const ref = c.ea(mode, reg, 0); const t = c.cond(cc); c.wr(ref, 0, t ? 0xFF : 0); c.cycles += mode === 0 ? (t ? 6 : 4) : 8 + ec; };
    }
    const data = ((op >> 9) & 7) || 8;
    const isSub = (op & 0x100) !== 0;
    if (mode === 1) {
      if (sz === 0) return null;
      return () => { c.a[reg] = isSub ? c.a[reg] - data : c.a[reg] + data; c.cycles += 8; };
    }
    const cyc = mode === 0 ? (sz === 2 ? 8 : 4) : (sz === 2 ? 12 : 8) + eac(mode, reg, sz);
    if (isSub) return () => { const ref = c.ea(mode, reg, sz); c.wr(ref, sz, c.sub(data, c.rd(ref, sz), sz, 0)); c.cycles += cyc; };
    return () => { const ref = c.ea(mode, reg, sz); c.wr(ref, sz, c.add(data, c.rd(ref, sz), sz, 0)); c.cycles += cyc; };
  }

  gen6(op) {
    const c = this, cc = (op >> 8) & 15, d8 = (op << 24) >> 24;
    if (cc === 0) {
      if (d8) return () => { c.pc = (c.pc + d8) & 0xFFFFFF; c.cycles += 10; };
      return () => { const b = c.pc; c.pc = (b + c.f16s()) & 0xFFFFFF; c.cycles += 10; };
    }
    if (cc === 1) {
      if (d8) return () => { c.push32(c.pc); c.pc = (c.pc + d8) & 0xFFFFFF; c.cycles += 18; };
      return () => { const b = c.pc, ds = c.f16s(); c.push32(c.pc); c.pc = (b + ds) & 0xFFFFFF; c.cycles += 18; };
    }
    if (d8) return () => { if (c.cond(cc)) { c.pc = (c.pc + d8) & 0xFFFFFF; c.cycles += 10; } else c.cycles += 8; };
    return () => { const b = c.pc, ds = c.f16s(); if (c.cond(cc)) { c.pc = (b + ds) & 0xFFFFFF; c.cycles += 10; } else c.cycles += 12; };
  }

  gen7(op) {
    if (op & 0x100) return null;
    const c = this, r = (op >> 9) & 7, v = (op << 24) >> 24;
    return () => { c.d[r] = v; c.nf = v < 0 ? 1 : 0; c.zf = v === 0 ? 1 : 0; c.vf = 0; c.cf = 0; c.cycles += 4; };
  }

  // "op <ea>,Dn" and "op Dn,<ea>" helpers
  eaToD(op, sz, f, cycL) {
    const c = this, mode = (op >> 3) & 7, reg = op & 7, rx = (op >> 9) & 7;
    if (sz === 0 && mode === 1) return null;
    const cyc = (sz === 2 ? (mode === 0 || mode === 1 || (mode === 7 && reg === 4) ? 8 : 6) : 4) + eac(mode, reg, sz);
    return () => { const s = c.rd(c.ea(mode, reg, sz), sz); const r = f(s, msk(c.d[rx], sz)); if (r !== undefined) c.setD(rx, r, sz); c.cycles += cycL || cyc; };
  }
  dToEa(op, sz, f) {
    const c = this, mode = (op >> 3) & 7, reg = op & 7, rx = (op >> 9) & 7;
    if (mode < 2 || (mode === 7 && reg > 1)) return null;
    const cyc = (sz === 2 ? 12 : 8) + eac(mode, reg, sz);
    return () => { const ref = c.ea(mode, reg, sz); c.wr(ref, sz, f(msk(c.d[rx], sz), c.rd(ref, sz))); c.cycles += cyc; };
  }

  gen8(op) {
    const c = this, om = (op >> 6) & 7, mode = (op >> 3) & 7, reg = op & 7, rx = (op >> 9) & 7;
    if (om === 3 || om === 7) {
      if (mode === 1) return null;
      const signed = om === 7, ec = eac(mode, reg, 1);
      return () => {
        const raw = c.rd(c.ea(mode, reg, 1), 1);
        if (raw === 0) { c.cf = 0; c.exception(5); return; }
        if (!signed) {
          const dv = c.d[rx] >>> 0, q = Math.floor(dv / raw), rem = dv - q * raw;
          if (q > 0xFFFF) { c.vf = 1; c.nf = 1; c.cf = 0; }
          else { c.d[rx] = (rem << 16) | q; c.nf = (q >> 15) & 1; c.zf = q ? 0 : 1; c.vf = 0; c.cf = 0; }
          c.cycles += 136 + ec;
        } else {
          const s = (raw << 16) >> 16, dv = c.d[rx], q = Math.trunc(dv / s), rem = dv - q * s;
          if (q > 32767 || q < -32768) { c.vf = 1; c.nf = 1; c.cf = 0; }
          else { c.d[rx] = ((rem & 0xFFFF) << 16) | (q & 0xFFFF); c.nf = q < 0 ? 1 : 0; c.zf = q ? 0 : 1; c.vf = 0; c.cf = 0; }
          c.cycles += 156 + ec;
        }
      };
    }
    if (om === 4 && mode <= 1) {
      if (mode === 0) return () => { c.setD(rx, c.sbcd(c.d[reg] & 0xFF, c.d[rx] & 0xFF), 0); c.cycles += 6; };
      return () => {
        const s = c.rd(c.ea(4, reg, 0), 0); const ref = c.ea(4, rx, 0);
        c.wr(ref, 0, c.sbcd(s, c.rd(ref, 0))); c.cycles += 18;
      };
    }
    if (om < 3) return this.eaToD(op, om, (s, d) => c.logic(d | s, om));
    return this.dToEa(op, om - 4, (s, d) => c.logic(d | s, om - 4));
  }

  genAddSub(op, isAdd) {
    const c = this, om = (op >> 6) & 7, mode = (op >> 3) & 7, reg = op & 7, rx = (op >> 9) & 7;
    if (om === 3 || om === 7) { // ADDA / SUBA
      const sz = om === 3 ? 1 : 2;
      const cyc = (sz === 1 || mode === 0 || mode === 1 || (mode === 7 && reg === 4) ? 8 : 6) + eac(mode, reg, sz);
      return () => {
        let s = c.rd(c.ea(mode, reg, sz), sz);
        if (sz === 1) s = (s << 16) >> 16;
        c.a[rx] = isAdd ? c.a[rx] + s : c.a[rx] - s; c.cycles += cyc;
      };
    }
    if (om >= 4 && mode <= 1) { // ADDX / SUBX
      const sz = om - 4;
      if (mode === 0) return () => {
        const s = msk(c.d[reg], sz), d = msk(c.d[rx], sz);
        c.setD(rx, isAdd ? c.add(s, d, sz, 1) : c.sub(s, d, sz, 1), sz); c.cycles += sz === 2 ? 8 : 4;
      };
      return () => {
        const s = c.rd(c.ea(4, reg, sz), sz); const ref = c.ea(4, rx, sz); const d = c.rd(ref, sz);
        c.wr(ref, sz, isAdd ? c.add(s, d, sz, 1) : c.sub(s, d, sz, 1)); c.cycles += sz === 2 ? 30 : 18;
      };
    }
    if (om < 3) return this.eaToD(op, om, isAdd ? (s, d) => c.add(s, d, om, 0) : (s, d) => c.sub(s, d, om, 0));
    const sz = om - 4;
    return this.dToEa(op, sz, isAdd ? (s, d) => c.add(s, d, sz, 0) : (s, d) => c.sub(s, d, sz, 0));
  }

  genB(op) {
    const c = this, om = (op >> 6) & 7, mode = (op >> 3) & 7, reg = op & 7, rx = (op >> 9) & 7;
    if (om === 3 || om === 7) { // CMPA
      const sz = om === 3 ? 1 : 2, ec = eac(mode, reg, sz);
      return () => {
        let s = c.rd(c.ea(mode, reg, sz), sz);
        if (sz === 1) s = ((s << 16) >> 16) >>> 0;
        c.cmp(s, c.a[rx] >>> 0, 2); c.cycles += 6 + ec;
      };
    }
    if (om < 3) {
      const sz = om;
      if (sz === 0 && mode === 1) return null;
      const ec = eac(mode, reg, sz);
      return () => { const s = c.rd(c.ea(mode, reg, sz), sz); c.cmp(s, msk(c.d[rx], sz), sz); c.cycles += (sz === 2 ? 6 : 4) + ec; };
    }
    const sz = om - 4;
    if (mode === 1) return () => { // CMPM
      const s = c.rd(c.ea(3, reg, sz), sz); const d = c.rd(c.ea(3, rx, sz), sz);
      c.cmp(s, d, sz); c.cycles += sz === 2 ? 20 : 12;
    };
    if (mode === 0) return () => { const r = c.logic(c.d[reg] ^ c.d[rx], sz); c.setD(reg, r, sz); c.cycles += sz === 2 ? 8 : 4; };
    return this.dToEa(op, sz, (s, d) => c.logic(d ^ s, sz));
  }

  genC(op) {
    const c = this, om = (op >> 6) & 7, mode = (op >> 3) & 7, reg = op & 7, rx = (op >> 9) & 7;
    if (om === 3 || om === 7) {
      if (mode === 1) return null;
      const ec = eac(mode, reg, 1);
      if (om === 3) return () => {
        const s = c.rd(c.ea(mode, reg, 1), 1); const r = (c.d[rx] & 0xFFFF) * s;
        c.d[rx] = r; c.nf = (r >= 0x80000000) ? 1 : 0; c.zf = r === 0 ? 1 : 0; c.vf = 0; c.cf = 0; c.cycles += 54 + ec;
      };
      return () => {
        const s = (c.rd(c.ea(mode, reg, 1), 1) << 16) >> 16; const r = Math.imul((c.d[rx] << 16) >> 16, s);
        c.d[rx] = r; c.nf = r < 0 ? 1 : 0; c.zf = r === 0 ? 1 : 0; c.vf = 0; c.cf = 0; c.cycles += 54 + ec;
      };
    }
    if (om === 4 && mode <= 1) {
      if (mode === 0) return () => { c.setD(rx, c.abcd(c.d[reg] & 0xFF, c.d[rx] & 0xFF), 0); c.cycles += 6; };
      return () => {
        const s = c.rd(c.ea(4, reg, 0), 0); const ref = c.ea(4, rx, 0);
        c.wr(ref, 0, c.abcd(s, c.rd(ref, 0))); c.cycles += 18;
      };
    }
    if (om === 5 && mode === 0) return () => { const t = c.d[rx]; c.d[rx] = c.d[reg]; c.d[reg] = t; c.cycles += 6; };
    if (om === 5 && mode === 1) return () => { const t = c.a[rx]; c.a[rx] = c.a[reg]; c.a[reg] = t; c.cycles += 6; };
    if (om === 6 && mode === 1) return () => { const t = c.d[rx]; c.d[rx] = c.a[reg]; c.a[reg] = t; c.cycles += 6; };
    if (om < 3) return this.eaToD(op, om, (s, d) => c.logic(d & s, om));
    return this.dToEa(op, om - 4, (s, d) => c.logic(d & s, om - 4));
  }

  genE(op) {
    const c = this, sz = (op >> 6) & 3, left = (op >> 8) & 1, reg = op & 7;
    if (sz === 3) {
      if (op & 0x800) return null;
      const mode = (op >> 3) & 7, type = (op >> 9) & 3;
      if (mode < 2 || (mode === 7 && reg > 1)) return null;
      const cyc = 8 + eac(mode, reg, 1);
      return () => { const ref = c.ea(mode, reg, 1); c.wr(ref, 1, c.shift(type, left, c.rd(ref, 1), 1, 1)); c.cycles += cyc; };
    }
    const cnt = (op >> 9) & 7, ir = (op >> 5) & 1, type = (op >> 3) & 3;
    const base = sz === 2 ? 8 : 6;
    if (ir) return () => {
      const n = c.d[cnt] & 63;
      c.setD(reg, c.shift(type, left, msk(c.d[reg], sz), n, sz), sz); c.cycles += base + 2 * n;
    };
    const n = cnt || 8;
    return () => { c.setD(reg, c.shift(type, left, msk(c.d[reg], sz), n, sz), sz); c.cycles += base + 2 * n; };
  }
}
G.M68K = M68K;
})(typeof window !== 'undefined' ? window : globalThis);
