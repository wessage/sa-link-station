// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// NOVA 16 — system bus, cartridge, controllers, timing and save states
(function (G) {
'use strict';
const MCLK_NTSC = 53693175, MCLK_PAL = 53203424;
const CPU_PER_LINE = 3420 / 7, Z80_PER_LINE = 3420 / 15, YM_PER_LINE = 3420 / (7 * 144);
const BTN = { UP: 0, DOWN: 1, LEFT: 2, RIGHT: 3, A: 4, B: 5, C: 6, START: 7, X: 8, Y: 9, Z: 10, MODE: 11 };

class Pad {
  constructor() { this.btn = 0; this.six = false; this.th = 1; this.count = 0; this.last = 0; }
  // active-high bits per BTN
  read(sys) {
    if (this.six && sys.cpu.cycles - this.last > 11500) this.count = 0;
    const b = this.btn, bit = n => (b >> n) & 1;
    const cnt = this.count & 7, six = this.six;
    if (this.th) {
      const p = six && cnt === 6
        ? bit(10) | bit(9) << 1 | bit(8) << 2 | bit(11) << 3 | bit(5) << 4 | bit(6) << 5
        : bit(0) | bit(1) << 1 | bit(2) << 2 | bit(3) << 3 | bit(5) << 4 | bit(6) << 5;
      return 0x40 | (~p & 0x3F);
    }
    const sa = (~(bit(4) << 4 | bit(7) << 5)) & 0x30;
    if (six && cnt === 5) return sa;
    if (six && cnt === 7) return sa | 0x0F;
    return sa | ((~(bit(0) | bit(1) << 1)) & 3);
  }
  setTH(th, sys) {
    if (this.six && sys.cpu.cycles - this.last > 11500) this.count = 0;
    if (th !== this.th) { this.count++; this.last = sys.cpu.cycles; }
    this.th = th;
  }
}

class Genesis {
  constructor() {
    this.ram = new Uint8Array(0x10000);
    this.zram = new Uint8Array(0x2000);
    this.sram = new Uint8Array(0x10000);
    this.rom = new Uint8Array(0x400);
    this.romSize = 0x400;
    this.vdp = new G.VDP(this);
    this.ym = new G.YM2612();
    this.psg = new G.PSG();
    this.cpu = new G.M68K(this);
    this.z80 = new G.Z80(this);
    this.pads = [new Pad(), new Pad()];
    this.io = new Uint8Array(16);
    this.region = 'auto'; this.version = 0xA0; this.pal = false;
    this.zbusreq = false; this.zreset = true; this.zbank = 0;
    this.sramOn = false; this.sramMapped = false; this.sramStart = 0x200000; this.sramEnd = 0x20FFFF; this.sramDirty = false;
    this.banks = [0, 1, 2, 3, 4, 5, 6, 7]; this.ssf2 = false;
    this.lineStart = 0; this.cpuTarget = 0; this.zTarget = 0; this.ymAcc = 0;
    this.audioL = new Float32Array(2048); this.audioR = new Float32Array(2048); this.audioN = 0;
    this.frameCount = 0;
    this.info = { title: '', region: '', checksum: '' };
  }

  // ---------- cartridge ----------
  static normalizeROM(data) {
    let d = data;
    // .smd interleaved format
    if (d.length % 16384 === 512 && (d[8] === 0xAA && d[9] === 0xBB || d[1] === 3 || d[2] === 0)) {
      const body = d.subarray(512), out = new Uint8Array(body.length);
      for (let b = 0; b < body.length; b += 16384) {
        for (let i = 0; i < 8192; i++) { out[b + i * 2 + 1] = body[b + i]; out[b + i * 2] = body[b + 8192 + i]; }
      }
      if (String.fromCharCode(...out.subarray(0x100, 0x104)) === 'SEGA' || String.fromCharCode(...out.subarray(0x101, 0x105)) === 'SEGA') d = out;
    }
    if (d.length & 1) { const o = new Uint8Array(d.length + 1); o.set(d); d = o; }
    return d;
  }
  static header(rom) {
    const str = (a, n) => { let s = ''; for (let i = 0; i < n && a + i < rom.length; i++) s += String.fromCharCode(rom[a + i]); return s.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim(); };
    const overseas = str(0x150, 48), domestic = str(0x120, 48);
    const title = (overseas && !/^[\s\-]*$/.test(overseas) ? overseas : domestic) || 'Untitled cartridge';
    return { title, domestic, overseas, system: str(0x100, 16), serial: str(0x180, 14), region: str(0x1F0, 3),
      checksum: ((rom[0x18E] << 8) | rom[0x18F]).toString(16).padStart(4, '0') };
  }
  loadROM(data) {
    const rom = Genesis.normalizeROM(data);
    this.rom = rom; this.romSize = rom.length;
    const h = Genesis.header(rom);
    this.info = h;
    // SRAM
    this.sram.fill(0xFF);
    this.sramOn = true; this.sramStart = 0x200000; this.sramEnd = 0x20FFFF;
    if (rom[0x1B0] === 0x52 && rom[0x1B1] === 0x41) {
      const s = ((rom[0x1B4] << 24) | (rom[0x1B5] << 16) | (rom[0x1B6] << 8) | rom[0x1B7]) >>> 0;
      const e = ((rom[0x1B8] << 24) | (rom[0x1B9] << 16) | (rom[0x1BA] << 8) | rom[0x1BB]) >>> 0;
      if (s >= 0x200000 && s < 0x400000 && e >= s) { this.sramStart = s & 0xFFFFFE; this.sramEnd = Math.min(e | 1, this.sramStart + 0xFFFF); }
    }
    this.sramMapped = this.romSize <= this.sramStart;
    this.ssf2 = this.romSize > 0x400000;
    this.banks = [0, 1, 2, 3, 4, 5, 6, 7];
    this.setRegion(this.region);
    this.power();
  }
  setRegion(r) {
    this.region = r;
    let code = r;
    if (r === 'auto') {
      const reg = (this.info.region || '').toUpperCase();
      if (/^[0-9A-F]$/.test(reg[0] || '') && !/[JUE]/.test(reg)) {
        const n = parseInt(reg[0], 16);
        code = (n & 4) ? 'us' : (n & 1) ? 'jp' : (n & 8) ? 'eu' : 'us';
      } else code = reg.includes('U') || !reg ? 'us' : reg.includes('J') ? 'jp' : reg.includes('E') ? 'eu' : 'us';
    }
    this.regionCode = code;
    this.version = code === 'jp' ? 0x20 : code === 'eu' ? 0xE0 : 0xA0;
    this.pal = code === 'eu';
  }
  power() {
    this.ram.fill(0); this.zram.fill(0);
    this.vdp.reset(); this.ym.reset(); this.psg.reset(); this.z80.reset();
    this.io.fill(0); this.io[0] = this.version;
    this.zbusreq = false; this.zreset = true; this.zbank = 0;
    this.cpu.cycles = 0; this.z80.cycles = 0; this.cpuTarget = 0; this.zTarget = 0; this.lineStart = 0;
    this.cpu.reset();
  }
  softReset() {
    this.z80.reset(); this.ym.reset(); this.zreset = true; this.zbusreq = false;
    this.cpu.reset();
  }

  // ---------- 68k bus ----------
  romByte(a) {
    if (this.ssf2 && a >= 0x80000) a = (this.banks[a >> 19] << 19) | (a & 0x7FFFF);
    return a < this.romSize ? this.rom[a] : 0;
  }
  read8(a) {
    if (a < 0x400000) {
      if (this.sramOn && this.sramMapped && a >= this.sramStart && a <= this.sramEnd) return this.sram[(a - 0x200000) & 0xFFFF];
      return this.romByte(a);
    }
    if (a >= 0xE00000) return this.ram[a & 0xFFFF];
    if (a >= 0xC00000) {
      if (a > 0xDFFFFF || (a & 0x0700E0)) return 0xFF;
      const p = a & 0x1F;
      if (p < 4) { const w = this.vdp.readData(); return (p & 1) ? w & 0xFF : w >> 8; }
      if (p < 8) { const s = this.vdp.readStatus(); return (p & 1) ? s & 0xFF : s >> 8; }
      if (p < 16) { const h = this.vdp.hv(); return (p & 1) ? h & 0xFF : h >> 8; }
      return 0xFF;
    }
    if (a >= 0xA00000 && a < 0xA10000) {
      const z = a & 0x7FFF;
      if (z < 0x4000) return this.zram[z & 0x1FFF];
      if (z < 0x6000) return this.ym.read();
      return 0xFF;
    }
    if (a >= 0xA10000 && a < 0xA10020) return this.ioRead((a >> 1) & 0xF);
    if (a === 0xA11100) return (this.zbusreq ? 0 : 1) | 0x80;
    if (a === 0xA11101) return 0;
    if (a >= 0xA13000 && a < 0xA14000) return 0xFF;
    return 0xFF;
  }
  read16(a) {
    if (a < 0x400000) {
      if (this.sramOn && this.sramMapped && a >= this.sramStart && a <= this.sramEnd) { const i = (a - 0x200000) & 0xFFFF; return (this.sram[i] << 8) | this.sram[i | 1]; }
      if (!this.ssf2 && a + 1 < this.romSize) return (this.rom[a] << 8) | this.rom[a + 1];
      return (this.romByte(a) << 8) | this.romByte(a + 1);
    }
    if (a >= 0xE00000) { a &= 0xFFFF; return (this.ram[a] << 8) | this.ram[a | 1]; }
    if (a >= 0xC00000) {
      if (a > 0xDFFFFF || (a & 0x0700E0)) return 0xFFFF;
      const p = a & 0x1F;
      if (p < 4) return this.vdp.readData();
      if (p < 8) return this.vdp.readStatus();
      if (p < 16) return this.vdp.hv();
      return 0xFFFF;
    }
    if (a >= 0xA00000 && a < 0xA10000) { const v = this.read8(a); return (v << 8) | v; }
    if (a >= 0xA10000 && a < 0xA10020) { const v = this.ioRead((a >> 1) & 0xF); return (v << 8) | v; }
    if (a === 0xA11100) return (this.zbusreq ? 0 : 0x100) | 0x8000;
    return 0xFFFF;
  }
  write8(a, v) {
    if (a >= 0xE00000) { this.ram[a & 0xFFFF] = v; return; }
    if (a < 0x400000) {
      if (this.sramOn && this.sramMapped && a >= this.sramStart && a <= this.sramEnd) {
        const i = (a - 0x200000) & 0xFFFF; if (this.sram[i] !== v) { this.sram[i] = v; this.sramDirty = true; }
      }
      return;
    }
    if (a >= 0xC00000) {
      if (a > 0xDFFFFF || (a & 0x0700E0)) return;
      const p = a & 0x1F;
      if (p < 4) this.vdp.writeData((v << 8) | v);
      else if (p < 8) this.vdp.writeCtrl((v << 8) | v);
      else if (p >= 0x10 && p < 0x18 && (p & 1)) this.psg.write(v);
      return;
    }
    if (a >= 0xA00000 && a < 0xA10000) {
      const z = a & 0x7FFF;
      if (z < 0x4000) this.zram[z & 0x1FFF] = v;
      else if (z < 0x6000) this.ym.write(z & 3, v);
      else if (z >= 0x7F00) { if ((z & 0x1F) >= 0x10 && (z & 1)) this.psg.write(v); }
      return;
    }
    if (a >= 0xA10000 && a < 0xA10020) { this.ioWrite((a >> 1) & 0xF, v); return; }
    if (a === 0xA11100) { this.setBusReq((v & 1) !== 0); return; }
    if (a === 0xA11200) { this.setZReset((v & 1) === 0); return; }
    if (a >= 0xA13000 && a < 0xA13100) {
      const r = a & 0xFF;
      if (r === 0xF1) { this.sramMapped = (v & 1) !== 0 || this.romSize <= this.sramStart; }
      else if (r > 0xF1 && (r & 1) && this.ssf2) this.banks[(r - 0xF1) >> 1] = v & 0x3F;
    }
  }
  write16(a, v) {
    if (a >= 0xE00000) { a &= 0xFFFF; this.ram[a] = v >> 8; this.ram[a | 1] = v & 0xFF; return; }
    if (a < 0x400000) { this.write8(a, v >> 8); this.write8(a + 1, v & 0xFF); return; }
    if (a >= 0xC00000) {
      if (a > 0xDFFFFF || (a & 0x0700E0)) return;
      const p = a & 0x1F;
      if (p < 4) this.vdp.writeData(v);
      else if (p < 8) this.vdp.writeCtrl(v);
      else if (p >= 0x10 && p < 0x18) this.psg.write(v & 0xFF);
      return;
    }
    if (a >= 0xA00000 && a < 0xA10000) { this.write8(a, v >> 8); return; }
    if (a >= 0xA10000 && a < 0xA10020) { this.ioWrite((a >> 1) & 0xF, v & 0xFF); return; }
    if (a === 0xA11100) { this.setBusReq((v & 0x100) !== 0); return; }
    if (a === 0xA11200) { this.setZReset((v & 0x100) === 0); return; }
    if (a >= 0xA13000 && a < 0xA13100) this.write8(a | 1, v & 0xFF);
  }
  setBusReq(on) { this.syncZ80(); this.zbusreq = on; }
  setZReset(on) {
    this.syncZ80();
    if (on && !this.zreset) { this.z80.reset(); this.ym.reset(); }
    this.zreset = on;
  }
  // run the Z80 up to the CPU's current position so handshakes stay ordered
  syncZ80() {
    const t = (this.cpu.cycles - this.lineStart) / CPU_PER_LINE;
    const target = Math.floor(this.zLineBase + Math.min(1, Math.max(0, t)) * Z80_PER_LINE);
    if (this.zRunning()) this.z80.run(target); else if (this.z80.cycles < target) this.z80.cycles = target;
  }
  zRunning() { return !this.zbusreq && !this.zreset; }
  ioRead(r) {
    switch (r) {
      case 0: return this.version;
      case 1: case 2: {
        const pad = this.pads[r - 1], ctrl = this.io[r + 3];
        const v = pad.read(this);
        return ((this.io[r] & ctrl) | (v & ~ctrl)) & 0x7F | (this.io[r] & 0x80);
      }
      case 3: return 0x7F;
      case 4: case 5: case 6: return this.io[r];
      case 7: case 10: case 13: return 0xFF;
      default: return 0;
    }
  }
  ioWrite(r, v) {
    if (r === 0) return;
    this.io[r] = v;
    if (r === 1 || r === 2) {
      const pad = this.pads[r - 1], ctrl = this.io[r + 3];
      pad.setTH((ctrl & 0x40) ? (v >> 6) & 1 : 1, this);
    } else if (r === 4 || r === 5) {
      const pad = this.pads[r - 4];
      pad.setTH((v & 0x40) ? (this.io[r - 3] >> 6) & 1 : 1, this);
    }
  }
  irqAck(level) { this.vdp.ack(level); this.updateIrq(); }
  updateIrq() { this.cpu.irq = this.vdp.irqLevel(); }
  linePos() { return (this.cpu.cycles - this.lineStart) / CPU_PER_LINE; }
  dmaRead(a) {
    a &= 0xFFFFFE;
    if (a >= 0xE00000) { a &= 0xFFFF; return (this.ram[a] << 8) | this.ram[a | 1]; }
    if (a < 0x400000) return this.read16(a);
    return 0;
  }
  dmaStall(words) { this.cpu.cycles += Math.min(words * 2, 6000); }

  // ---------- Z80 bus ----------
  zread(a) {
    if (a < 0x4000) return this.zram[a & 0x1FFF];
    if (a < 0x6000) return this.ym.read();
    if (a >= 0x8000) {
      const ad = ((this.zbank << 15) | (a & 0x7FFF)) >>> 0;
      if (ad < 0x400000) return this.read8(ad);
      if (ad >= 0xE00000) return this.ram[ad & 0xFFFF];
      return 0xFF;
    }
    if (a >= 0x7F00) return 0xFF;
    return 0xFF;
  }
  zwrite(a, v) {
    if (a < 0x4000) { this.zram[a & 0x1FFF] = v; return; }
    if (a < 0x6000) { this.ym.write(a & 3, v); return; }
    if (a < 0x6100) { this.zbank = ((this.zbank >> 1) | ((v & 1) << 8)) & 0x1FF; return; }
    if (a >= 0x7F00 && a < 0x8000) { if ((a & 0x1F) >= 0x10 && (a & 1)) this.psg.write(v); return; }
    if (a >= 0x8000) {
      const ad = ((this.zbank << 15) | (a & 0x7FFF)) >>> 0;
      if (ad >= 0xE00000) this.ram[ad & 0xFFFF] = v;
      else if (ad >= 0xA00000 && ad < 0xA20000) this.write8(ad, v);
    }
  }

  // ---------- frame ----------
  frame(skipRender) {
    const vdp = this.vdp, cpu = this.cpu, z80 = this.z80;
    const lines = this.pal ? 313 : 262;
    const active = this.pal && vdp.v30 ? 240 : 224;
    this.audioN = 0;
    for (let line = 0; line < lines; line++) {
      vdp.line = line;
      this.lineStart = cpu.cycles;
      this.zLineBase = z80.cycles;
      const lineEnd = this.cpuTarget + CPU_PER_LINE;
      if (line === 0 || line > active) vdp.hcounter = vdp.reg[10];
      else if (--vdp.hcounter < 0) { vdp.hcounter = vdp.reg[10]; vdp.hintPending = true; this.updateIrq(); }
      if (line === 0) vdp.vblank = false;
      if (line === active) {
        vdp.vblank = true;
        cpu.run(this.cpuTarget + 112);
        vdp.vintPending = true; this.updateIrq();
        z80.intLine = true;
      } else if (line === active + 1) z80.intLine = false;
      cpu.run(lineEnd);
      this.cpuTarget = lineEnd;
      // Z80 catch-up for this line
      const zEnd = this.zTarget + Z80_PER_LINE;
      if (this.zRunning()) z80.run(zEnd); else if (z80.cycles < zEnd) z80.cycles = zEnd;
      this.zTarget = zEnd;
      if (line < active && !skipRender) vdp.renderLine(line);
      // audio
      this.ymAcc += YM_PER_LINE;
      const n = this.ymAcc | 0;
      if (n > 0) {
        this.ymAcc -= n;
        if (this.audioN + n <= this.audioL.length) { this.ym.run(this.audioL, this.audioR, this.audioN, n, this.psg, 4.2); this.audioN += n; }
      }
    }
    vdp.odd ^= 1;
    this.frameCount++;
    // keep counters bounded
    const sub = Math.floor(this.cpuTarget);
    cpu.cycles -= sub; this.cpuTarget -= sub;
    for (const p of this.pads) p.last -= sub;
    const zs = Math.floor(this.zTarget); z80.cycles -= zs; this.zTarget -= zs;
  }
  get fps() { return this.pal ? MCLK_PAL / (3420 * 313) : MCLK_NTSC / (3420 * 262); }
  get nativeRate() { return (this.pal ? MCLK_PAL : MCLK_NTSC) / (7 * 144); }
  get screenHeight() { return this.pal && this.vdp.v30 ? 240 : 224; }

  // ---------- save states ----------
  saveState(noSram) {
    return { v: 1, cpu: this.cpu.save(), z80: this.z80.save(), vdp: this.vdp.save(), ym: this.ym.save(), psg: this.psg.save(),
      ram: this.ram.slice(), zram: this.zram.slice(), sram: noSram ? null : this.sram.slice(), io: this.io.slice(),
      m: [this.zbusreq, this.zreset, this.zbank, this.sramMapped, this.banks.slice(), this.cpuTarget, this.zTarget, this.ymAcc] };
  }
  loadState(s) {
    this.cpu.load(s.cpu); this.z80.load(s.z80); this.vdp.load(s.vdp); this.ym.load(s.ym); this.psg.load(s.psg);
    this.ram.set(s.ram); this.zram.set(s.zram); if (s.sram) this.sram.set(s.sram); this.io.set(s.io);
    [this.zbusreq, this.zreset, this.zbank, this.sramMapped, this.banks, this.cpuTarget, this.zTarget, this.ymAcc] = s.m;
    this.banks = this.banks.slice();
    this.updateIrq();
  }
}
Genesis.BTN = BTN;
G.Genesis = Genesis;
})(typeof window !== 'undefined' ? window : globalThis);
