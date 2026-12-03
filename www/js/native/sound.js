// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// NOVA 16 — YM2612 FM synthesis + SN76489 PSG
(function (G) {
'use strict';
const SIN = new Float32Array(1024);
for (let i = 0; i < 1024; i++) SIN[i] = Math.sin((i + 0.5) * Math.PI * 2 / 1024);
const AMP = new Float32Array(4096);
for (let i = 0; i < 4096; i++) AMP[i] = i >= 832 ? 0 : Math.pow(2, -i / 64);
const FKT = [0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 3, 3, 3, 3, 3, 3];
const DT = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 6, 6, 7, 8, 8, 8, 8],
  [1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 6, 6, 7, 8, 8, 9, 10, 11, 12, 13, 14, 16, 16, 16, 16],
  [2, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 6, 6, 7, 8, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 20, 22, 22, 22, 22]];
const EGINC = [
  [0, 1, 0, 1, 0, 1, 0, 1], [0, 1, 0, 1, 1, 1, 0, 1], [0, 1, 1, 1, 0, 1, 1, 1], [0, 1, 1, 1, 1, 1, 1, 1],
  [1, 1, 1, 1, 1, 1, 1, 1], [1, 1, 1, 2, 1, 1, 1, 2], [1, 2, 1, 2, 1, 2, 1, 2], [1, 2, 2, 2, 1, 2, 2, 2],
  [2, 2, 2, 2, 2, 2, 2, 2], [2, 2, 2, 4, 2, 2, 2, 4], [2, 4, 2, 4, 2, 4, 2, 4], [2, 4, 4, 4, 2, 4, 4, 4],
  [4, 4, 4, 4, 4, 4, 4, 4], [4, 4, 4, 8, 4, 4, 4, 8], [4, 8, 4, 8, 4, 8, 4, 8], [4, 8, 8, 8, 4, 8, 8, 8],
  [8, 8, 8, 8, 8, 8, 8, 8], [16, 16, 16, 16, 16, 16, 16, 16], [0, 0, 0, 0, 0, 0, 0, 0]];
const rateSel = r => r < 2 ? 18 : r < 48 ? (r & 3) : r < 60 ? 4 + (r - 48) : 16;
const rateShift = r => r < 48 ? 11 - (r >> 2) : 0;
const LFO_STEP = [108, 77, 71, 67, 62, 44, 8, 5];
const PM_CENTS = [0, 3.4, 6.7, 10, 14, 20, 40, 80];
const AMS_SH = [8, 3, 1, 0];
const SLOT = [0, 2, 1, 3]; // register slot order (S1,S3,S2,S4) -> operator index
const ATT = 4, DEC = 3, SUS = 2, REL = 1, OFF = 0;

function mkOp() {
  return { dt: 0, mul: 1, tl: 0, ks: 0, ar: 0, d1r: 0, d2r: 0, sl: 0, rr: 0, am: 0,
    phase: 0, inc: 0, eg: 1023, st: OFF, key: 0, ksr: 0,
    rA: 0, rD: 0, rS: 0, rR: 0 };
}
function mkCh() {
  return { ops: [mkOp(), mkOp(), mkOp(), mkOp()], fnum: 0, block: 0, kc: 0, latch: 0,
    alg: 0, fb: 0, ams: 8, pms: 0, l: 1, r: 1, o1: 0, o2: 0 };
}

class YM2612 {
  constructor() { this.reset(); }
  reset() {
    this.ch = [mkCh(), mkCh(), mkCh(), mkCh(), mkCh(), mkCh()];
    this.addr = [0, 0]; this.status = 0; this.mode = 0;
    this.ta = 0; this.tb = 0; this.cntA = 0; this.cntB = 0;
    this.lfoOn = 0; this.lfoRate = 0; this.lfoCnt = 0; this.lfoTick = 0;
    this.dac = 0x80; this.dacOn = 0; this.egCnt = 0; this.egTimer = 0;
    this.c3f = [0, 0, 0]; this.c3b = [0, 0, 0]; this.c3latch = [0, 0, 0];
    this.regs = new Uint8Array(512);
    for (const c of this.ch) this.calcCh(c, this.ch.indexOf(c));
  }
  save() { return JSON.parse(JSON.stringify({ ch: this.ch, a: this.addr, s: this.status, m: this.mode, ta: this.ta, tb: this.tb, ca: this.cntA, cb: this.cntB,
    lo: this.lfoOn, lr: this.lfoRate, lc: this.lfoCnt, lt: this.lfoTick, d: this.dac, de: this.dacOn, ec: this.egCnt, et: this.egTimer,
    c3f: this.c3f, c3b: this.c3b, c3l: this.c3latch, regs: Array.from(this.regs) })); }
  load(o) {
    this.ch = JSON.parse(JSON.stringify(o.ch)); this.addr = o.a.slice(); this.status = o.s; this.mode = o.m; this.ta = o.ta; this.tb = o.tb;
    this.cntA = o.ca; this.cntB = o.cb; this.lfoOn = o.lo; this.lfoRate = o.lr; this.lfoCnt = o.lc; this.lfoTick = o.lt;
    this.dac = o.d; this.dacOn = o.de; this.egCnt = o.ec; this.egTimer = o.et; this.c3f = o.c3f.slice(); this.c3b = o.c3b.slice();
    this.c3latch = o.c3l.slice(); this.regs.set(o.regs);
  }
  read() { return this.status; }
  write(port, v) {
    port &= 3;
    if (!(port & 1)) { this.addr[port >> 1] = v; return; }
    const part = port >> 1, a = this.addr[part];
    this.regs[part * 256 + a] = v;
    if (part === 0 && a < 0x30) { this.writeGlobal(a, v); return; }
    if (a < 0x30) return;
    const cn = a & 3; if (cn === 3) return;
    const ci = cn + part * 3, c = this.ch[ci];
    if (a < 0xA0) {
      const o = c.ops[SLOT[(a >> 2) & 3]];
      switch (a & 0xF0) {
        case 0x30: o.dt = (v >> 4) & 7; o.mul = v & 15; break;
        case 0x40: o.tl = v & 0x7F; break;
        case 0x50: o.ks = v >> 6; o.ar = v & 31; break;
        case 0x60: o.am = v >> 7; o.d1r = v & 31; break;
        case 0x70: o.d2r = v & 31; break;
        case 0x80: o.sl = v >> 4; o.rr = v & 15; break;
        default: return;
      }
      this.calcCh(c, ci); return;
    }
    switch (a & 0xFC) {
      case 0xA0: c.fnum = ((c.latch & 7) << 8) | v; c.block = (c.latch >> 3) & 7; this.calcCh(c, ci); break;
      case 0xA4: c.latch = v & 0x3F; break;
      case 0xA8: if (part === 0) { this.c3f[cn] = ((this.c3latch[cn] & 7) << 8) | v; this.c3b[cn] = (this.c3latch[cn] >> 3) & 7; this.calcCh(this.ch[2], 2); } break;
      case 0xAC: if (part === 0) this.c3latch[cn] = v & 0x3F; break;
      case 0xB0: c.fb = (v >> 3) & 7; c.alg = v & 7; break;
      case 0xB4: c.l = (v >> 7) & 1; c.r = (v >> 6) & 1; c.ams = AMS_SH[(v >> 4) & 3]; c.pms = v & 7; break;
    }
  }
  writeGlobal(a, v) {
    switch (a) {
      case 0x22: this.lfoOn = (v >> 3) & 1; this.lfoRate = v & 7; if (!this.lfoOn) this.lfoCnt = 0; break;
      case 0x24: this.ta = (this.ta & 3) | (v << 2); break;
      case 0x25: this.ta = (this.ta & 0x3FC) | (v & 3); break;
      case 0x26: this.tb = v; break;
      case 0x27: {
        const prev = this.mode;
        if ((v & 1) && !(prev & 1)) this.cntA = 1024 - this.ta;
        if ((v & 2) && !(prev & 2)) this.cntB = (256 - this.tb) * 16;
        if (v & 0x10) this.status &= ~1;
        if (v & 0x20) this.status &= ~2;
        this.mode = v;
        this.calcCh(this.ch[2], 2);
        break;
      }
      case 0x28: {
        const cn = v & 3; if (cn === 3) return;
        const c = this.ch[cn + ((v & 4) ? 3 : 0)];
        for (let i = 0; i < 4; i++) {
          const o = c.ops[i], on = (v >> (4 + i)) & 1;
          if (on && !o.key) {
            o.phase = 0;
            if (o.rA >= 62) { o.eg = 0; o.st = o.sl === 0 ? SUS : DEC; } else o.st = ATT;
          } else if (!on && o.key) { if (o.st !== OFF) o.st = REL; }
          o.key = on;
        }
        break;
      }
      case 0x2A: this.dac = v; break;
      case 0x2B: this.dacOn = v >> 7; break;
    }
  }
  calcCh(c, ci) {
    const special = ci === 2 && (this.mode & 0xC0);
    for (let i = 0; i < 4; i++) {
      const o = c.ops[i];
      let fn = c.fnum, bl = c.block;
      if (special && i < 3) { const k = [1, 0, 2][i]; fn = this.c3f[k]; bl = this.c3b[k]; }
      const kc = (bl << 2) | FKT[fn >> 7];
      let fc = (fn << bl) >> 1;
      const dt = DT[o.dt & 3][kc];
      fc = (o.dt & 4 ? fc - dt : fc + dt) & 0x1FFFF;
      o.inc = o.mul ? fc * o.mul : fc >> 1;
      const ksr = kc >> (3 - o.ks);
      o.rA = o.ar ? Math.min(63, 2 * o.ar + ksr) : 0;
      o.rD = o.d1r ? Math.min(63, 2 * o.d1r + ksr) : 0;
      o.rS = o.d2r ? Math.min(63, 2 * o.d2r + ksr) : 0;
      o.rR = Math.min(63, 4 * o.rr + 2 + ksr);
      o.slv = (o.sl === 15 ? 31 : o.sl) << 5;
    }
  }
  egStep() {
    const cnt = this.egCnt = (this.egCnt + 1) & 0xFFF;
    for (let ci = 0; ci < 6; ci++) {
      const ops = this.ch[ci].ops;
      for (let i = 0; i < 4; i++) {
        const o = ops[i];
        let r;
        switch (o.st) {
          case ATT: r = o.rA; break;
          case DEC: r = o.rD; break;
          case SUS: r = o.rS; break;
          case REL: r = o.rR; break;
          default: continue;
        }
        if (r < 2) { if (o.st === DEC && o.eg >= o.slv) o.st = SUS; continue; }
        const sh = rateShift(r);
        if (cnt & ((1 << sh) - 1)) continue;
        const inc = EGINC[o.st === ATT && r >= 62 ? 17 : rateSel(r)][(cnt >> sh) & 7];
        if (o.st === ATT) {
          o.eg += (~o.eg * inc) >> 4;
          if (o.eg <= 0) { o.eg = 0; o.st = o.slv === 0 ? SUS : DEC; }
        } else {
          o.eg += inc;
          if (o.st === DEC) { if (o.eg >= o.slv) o.st = SUS; }
          if (o.eg >= 1023) { o.eg = 1023; if (o.st === REL) o.st = OFF; }
        }
      }
    }
  }
  // generate n samples into L/R arrays at native rate (clock/144)
  run(L, R, off, n, psg, psgStep) {
    const ch = this.ch;
    for (let s = 0; s < n; s++) {
      // timers
      if (this.mode & 1) { if (--this.cntA <= 0) { this.cntA = 1024 - this.ta; if (this.mode & 4) this.status |= 1; } }
      if (this.mode & 2) { if (--this.cntB <= 0) { this.cntB = (256 - this.tb) * 16; if (this.mode & 8) this.status |= 2; } }
      // LFO
      let lam = 0, lpm = 0;
      if (this.lfoOn) {
        if (++this.lfoTick >= LFO_STEP[this.lfoRate]) { this.lfoTick = 0; this.lfoCnt = (this.lfoCnt + 1) & 127; }
        const p = this.lfoCnt;
        lam = p < 64 ? (63 - p) * 2 : (p - 64) * 2;
        const ph = p / 128;
        lpm = ph < 0.25 ? ph * 4 : ph < 0.75 ? 2 - ph * 4 : ph * 4 - 4;
      }
      if (++this.egTimer >= 3) { this.egTimer = 0; this.egStep(); }
      let l = 0, r = 0;
      for (let ci = 0; ci < 6; ci++) {
        const c = ch[ci];
        let out;
        if (ci === 5 && this.dacOn) out = (this.dac - 128) / 128;
        else out = this.chOut(c, lam >> c.ams, lpm * c.pms);
        if (c.l) l += out;
        if (c.r) r += out;
      }
      const p = psg ? psg.sample(psgStep) : 0;
      L[off + s] = l * 0.16 + p;
      R[off + s] = r * 0.16 + p;
    }
  }
  chOut(c, am, pmAmt) {
    const o = c.ops;
    const o0 = o[0], o1 = o[1], o2 = o[2], o3 = o[3];
    if (o0.st === OFF && o1.st === OFF && o2.st === OFF && o3.st === OFF) return 0;
    let pmf = 1;
    if (pmAmt) pmf = Math.pow(2, PM_CENTS[c.pms] * (pmAmt / c.pms) / 1200);
    const a0 = AMP[o0.eg + (o0.tl << 3) + (o0.am ? am : 0)];
    const a1 = AMP[o1.eg + (o1.tl << 3) + (o1.am ? am : 0)];
    const a2 = AMP[o2.eg + (o2.tl << 3) + (o2.am ? am : 0)];
    const a3 = AMP[o3.eg + (o3.tl << 3) + (o3.am ? am : 0)];
    const fbm = c.fb ? (c.o1 + c.o2) * (1 << (c.fb + 3)) : 0;
    const s1 = a0 ? SIN[((o0.phase >> 10) + (fbm | 0)) & 1023] * a0 : 0;
    c.o2 = c.o1; c.o1 = s1;
    const M = 4096;
    const op = (oo, aa, m) => aa ? SIN[((oo.phase >> 10) + ((m * M) | 0)) & 1023] * aa : 0;
    let out, s2, s3;
    switch (c.alg) {
      case 0: s2 = op(o1, a1, s1); s3 = op(o2, a2, s2); out = op(o3, a3, s3); break;
      case 1: s2 = op(o1, a1, 0); s3 = op(o2, a2, s1 + s2); out = op(o3, a3, s3); break;
      case 2: s2 = op(o1, a1, 0); s3 = op(o2, a2, s2); out = op(o3, a3, s1 + s3); break;
      case 3: s2 = op(o1, a1, s1); s3 = op(o2, a2, 0); out = op(o3, a3, s2 + s3); break;
      case 4: s2 = op(o1, a1, s1); s3 = op(o2, a2, 0); out = s2 + op(o3, a3, s3); break;
      case 5: out = op(o1, a1, s1) + op(o2, a2, s1) + op(o3, a3, s1); break;
      case 6: out = op(o1, a1, s1) + op(o2, a2, 0) + op(o3, a3, 0); break;
      default: out = s1 + op(o1, a1, 0) + op(o2, a2, 0) + op(o3, a3, 0);
    }
    o0.phase = (o0.phase + o0.inc * pmf) & 0xFFFFF;
    o1.phase = (o1.phase + o1.inc * pmf) & 0xFFFFF;
    o2.phase = (o2.phase + o2.inc * pmf) & 0xFFFFF;
    o3.phase = (o3.phase + o3.inc * pmf) & 0xFFFFF;
    return out > 1 ? 1 : out < -1 ? -1 : out;
  }
}

class PSG {
  constructor() {
    this.vol = new Float32Array(16);
    for (let i = 0; i < 15; i++) this.vol[i] = Math.pow(10, -i * 2 / 20) * 0.11;
    this.vol[15] = 0;
    this.reset();
  }
  reset() {
    this.r = [0, 15, 0, 15, 0, 15, 0, 15]; this.latch = 0;
    this.cnt = [0, 0, 0, 0]; this.out = [1, 1, 1, 1]; this.lfsr = 0x8000;
  }
  save() { return { r: this.r.slice(), l: this.latch, c: this.cnt.slice(), o: this.out.slice(), f: this.lfsr }; }
  load(o) { this.r = o.r.slice(); this.latch = o.l; this.cnt = o.c.slice(); this.out = o.o.slice(); this.lfsr = o.f; }
  write(v) {
    const r = this.r;
    if (v & 0x80) {
      const l = this.latch = (v >> 4) & 7;
      if (l === 6) { r[6] = v & 7; this.lfsr = 0x8000; }
      else if (l & 1) r[l] = v & 15;
      else r[l] = (r[l] & 0x3F0) | (v & 15);
    } else {
      const l = this.latch;
      if (l === 6) { r[6] = v & 7; this.lfsr = 0x8000; }
      else if (l & 1) r[l] = v & 15;
      else r[l] = (r[l] & 15) | ((v & 0x3F) << 4);
    }
  }
  sample(step) {
    const r = this.r, cnt = this.cnt, out = this.out, vol = this.vol;
    let s = 0;
    for (let i = 0; i < 3; i++) {
      const per = r[i * 2];
      if (per <= 1) { s += vol[r[i * 2 + 1]]; continue; }
      cnt[i] -= step;
      while (cnt[i] <= 0) { cnt[i] += per; out[i] = -out[i]; }
      s += out[i] * vol[r[i * 2 + 1]];
    }
    const nr = r[6] & 3, nper = nr === 3 ? Math.max(1, r[4]) : (0x10 << nr);
    cnt[3] -= step;
    while (cnt[3] <= 0) {
      cnt[3] += nper;
      out[3] = -out[3];
      if (out[3] > 0) {
        const fb = (r[6] & 4) ? ((this.lfsr ^ (this.lfsr >> 3)) & 1) : (this.lfsr & 1);
        this.lfsr = (this.lfsr >> 1) | (fb << 15);
      }
    }
    s += ((this.lfsr & 1) ? 1 : -1) * vol[r[7]];
    return s;
  }
}
G.YM2612 = YM2612; G.PSG = PSG;
})(typeof window !== 'undefined' ? window : globalThis);
