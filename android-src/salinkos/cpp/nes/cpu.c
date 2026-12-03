// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: the console's 6502 CPU (the 2A03, without decimal mode). Every bus access is one CPU
// cycle, and each cycle moves the picture chip and the sound chip along, so timing tricks games use
// (mid-frame scroll changes, sprite 0 hits, IRQs) happen where they would on the console.
#include "nes.h"

nes_t N;
nes_rt R;

#define C N.cpu
enum { FC = 1, FZ = 2, FI = 4, FD = 8, FB = 16, FU = 32, FV = 64, FN = 128 };
enum { IMP, ACC, IMM, ZP, ZPX, ZPY, ABS, ABX, ABY, IZX, IZY, REL, IND };
static uint8_t MODE[256];

// ---------- one cycle: the master clock is split around the bus access, as on the console ----------
static inline void start_cycle(int read) {
  int s = N.region == REGION_PAL ? 8 : 6;
  C.master += read ? s - 1 : s + 1;
  C.cycle++;
  ppu_run_to(C.master - 1);
  apu_clock();
  if (R.cpu_clock) R.cpu_clock();
}
static inline void end_cycle(int read) {
  int e = N.region == REGION_PAL ? 8 : 6;
  C.master += read ? e + 1 : e - 1;
  ppu_run_to(C.master - 1);
  // NMI is an edge, seen at the end of a cycle and acted on after the instruction; IRQ is a level,
  // and what counts is its state at the end of the second-to-last cycle
  C.prev_need_nmi = C.need_nmi;
  if (!C.prev_nmi_out && N.ppu.nmi_out) C.need_nmi = 1;
  C.prev_nmi_out = N.ppu.nmi_out;
  C.prev_run_irq = C.run_irq;
  C.run_irq = C.irq && !(C.p & FI);
}

// ---------- the bus ----------
static void pads_latch(void) {
  for (int i = 0; i < 2; i++) N.pad_state[i] = (R.input[i] & 0xff) | 0xffffff00u; // after 8 reads: 1s
}
static uint8_t bus_read(uint16_t a) {
  uint8_t v;
  if (a < 0x2000) v = C.ram[a & 0x7ff];
  else if (a < 0x4000) v = ppu_reg_read(a);
  else if (a < 0x4020) {
    if (a == 0x4015) return apu_read_status() | (C.bus & 0x20); // doesn't drive the data bus
    if (a == 0x4016 || a == 0x4017) {
      int i = a & 1;
      if (N.strobe) pads_latch();
      v = (C.bus & 0xe0) | (N.pad_state[i] & 1);
      // reads on back-to-back cycles (a DMA repeating the CPU's read) hold the port's /OE line low the
      // whole time, so the controller only moves on once
      if (!N.strobe && C.cycle != N.ext.pad_read[i] + 1) N.pad_state[i] = (N.pad_state[i] >> 1) | 0x80000000u;
      N.ext.pad_read[i] = C.cycle;
    } else v = C.bus;
  } else v = cart_read(a, C.bus);
  C.bus = v;
  return v;
}
static void bus_write(uint16_t a, uint8_t v) {
  C.bus = v;
  if (a < 0x2000) C.ram[a & 0x7ff] = v;
  else if (a < 0x4000) ppu_reg_write(a, v);
  else if (a < 0x4020) {
    if (a == 0x4014) { C.oam_dma = 1; C.oam_page = v; }
    else if (a == 0x4016) { uint8_t was = N.strobe; N.strobe = v & 1; if (N.strobe || was) pads_latch(); }
    else apu_write(a, v);
  } else cart_write(a, v);
}
uint8_t cpu_peek(uint16_t a) {
  if (a < 0x2000) return C.ram[a & 0x7ff];
  if (a >= 0x8000) return R.prg_map[(a >> 13) & 3][a & 0x1fff];
  if (a >= 0x6000 && R.prg6_map) return R.prg6_map[a & 0x1fff];
  return 0;
}

static inline uint8_t cycle_read(uint16_t a) { start_cycle(1); uint8_t v = bus_read(a); end_cycle(1); return v; }
static inline void cycle_write(uint16_t a, uint8_t v) { start_cycle(0); bus_write(a, v); end_cycle(0); }

// DMA: the CPU stops on its next read, repeating it while the transfers run. Cycles alternate between
// "get" (read) and "put" (write). Sprite DMA reads on gets and writes on puts. A DMC sample fetch needs a
// halt cycle and a dummy cycle first (sprite DMA cycles count as those), then takes the next get cycle,
// pausing sprite DMA, which may then need a put to line up again. So a fetch during sprite DMA usually
// costs 2 cycles, but 1 or 3 when it lands at the very end.
static void dma(uint16_t a) {
  int spr = C.oam_dma, n = 0;              // n: sprite DMA reads + writes done
  uint16_t base = (uint16_t)C.oam_page << 8;
  int seen = C.dmc_dma, halt = 0, dummy = C.dmc_dma; // a waiting DMC fetch gets its halt from this one
  uint8_t v = 0;
  C.oam_dma = 0;
  cycle_read(a);                           // halt
  if (C.dmc_dma && !seen) { seen = 1; dummy = 1; }
  while (spr || C.dmc_dma) {
    int get = !(C.cycle & 1), ready = C.dmc_dma && !halt && !dummy;
    if (halt) halt = 0; else if (dummy) dummy = 0;
    if (get) {
      if (ready) { uint8_t b = cycle_read(N.apu.d.cur); C.dmc_dma = 0; seen = 0; apu_dmc_fill(b); }
      else if (spr) { v = cycle_read(base | (n >> 1)); n++; }
      else cycle_read(a);                  // the DMC fetch is still on its halt or dummy cycle
    } else if (spr && (n & 1)) {
      start_cycle(0); ppu_oam_write(v); end_cycle(0);
      if (++n == 512) spr = 0;
    } else cycle_read(a);                  // lining up with a get cycle
    if (C.dmc_dma && !seen) { seen = 1; halt = dummy = 1; }
  }
}
static inline uint8_t rd(uint16_t a) {
  if (C.oam_dma | C.dmc_dma) dma(a);
  return cycle_read(a);
}
#define wr cycle_write
static inline void push(uint8_t v) { wr(0x100 | C.s, v); C.s--; }
static inline uint8_t pull(void) { C.s++; return rd(0x100 | C.s); }
static inline void zn(uint8_t v) { C.p = (C.p & ~(FZ | FN)) | (v ? 0 : FZ) | (v & FN); }

// ---------- addressing: the extra reads the 6502 does are real bus reads ----------
static uint16_t ea(int mode, int write) {
  uint16_t a, b;
  uint8_t z, lo, hi;
  switch (mode) {
    case IMM: return C.pc++;
    case ZP: return rd(C.pc++);
    case ZPX: z = rd(C.pc++); rd(z); return (uint8_t)(z + C.x);
    case ZPY: z = rd(C.pc++); rd(z); return (uint8_t)(z + C.y);
    case ABS: lo = rd(C.pc++); hi = rd(C.pc++); return lo | hi << 8;
    case ABX: case ABY:
      lo = rd(C.pc++); hi = rd(C.pc++);
      b = lo | hi << 8;
      a = b + (mode == ABX ? C.x : C.y);
      if (write || ((a ^ b) & 0xff00)) rd((b & 0xff00) | (a & 0xff));
      return a;
    case IZX:
      z = rd(C.pc++); rd(z); z += C.x;
      lo = rd(z); hi = rd((uint8_t)(z + 1));
      return lo | hi << 8;
    case IZY:
      z = rd(C.pc++);
      lo = rd(z); hi = rd((uint8_t)(z + 1));
      b = lo | hi << 8;
      a = b + C.y;
      if (write || ((a ^ b) & 0xff00)) rd((b & 0xff00) | (a & 0xff));
      return a;
  }
  return 0;
}

// ---------- operations ----------
static inline void adc(uint8_t v) {
  unsigned s = C.a + v + (C.p & FC);
  C.p = (C.p & ~(FC | FV)) | (s > 0xff ? FC : 0) | ((~(C.a ^ v) & (C.a ^ s) & 0x80) ? FV : 0);
  C.a = (uint8_t)s;
  zn(C.a);
}
static inline void cmp(uint8_t r, uint8_t v) { C.p = (C.p & ~FC) | (r >= v ? FC : 0); zn((uint8_t)(r - v)); }
static inline uint8_t asl(uint8_t v) { C.p = (C.p & ~FC) | (v >> 7); v <<= 1; zn(v); return v; }
static inline uint8_t lsr(uint8_t v) { C.p = (C.p & ~FC) | (v & 1); v >>= 1; zn(v); return v; }
static inline uint8_t rol(uint8_t v) { uint8_t c = C.p & FC; C.p = (C.p & ~FC) | (v >> 7); v = (uint8_t)(v << 1) | c; zn(v); return v; }
static inline uint8_t ror(uint8_t v) { uint8_t c = C.p & FC; C.p = (C.p & ~FC) | (v & 1); v = (v >> 1) | (c << 7); zn(v); return v; }

// read-modify-write: the 6502 writes the old value back before the new one
#define RMW(expr) do { uint16_t a_ = ea(MODE[op], 1); uint8_t v = rd(a_); wr(a_, v); v = expr; wr(a_, v); } while (0)
#define RMW2(expr, after) do { uint16_t a_ = ea(MODE[op], 1); uint8_t v = rd(a_); wr(a_, v); v = expr; wr(a_, v); after; } while (0)
#define READ() rd(ea(MODE[op], 0))

static void branch(int cond) {
  int8_t off = (int8_t)rd(C.pc++);
  if (!cond) return;
  // a taken branch that stays on its page doesn't poll interrupts on its last cycle
  if (C.run_irq && !C.prev_run_irq) C.run_irq = 0;
  rd(C.pc);
  uint16_t to = C.pc + off;
  if ((to ^ C.pc) & 0xff00) rd((C.pc & 0xff00) | (to & 0xff));
  C.pc = to;
}

// BRK, IRQ and NMI share one sequence; an NMI that arrives during it takes over the vector
static void interrupt(int brk) {
  if (brk) rd(C.pc++);
  else { rd(C.pc); rd(C.pc); }
  push(C.pc >> 8);
  push(C.pc & 0xff);
  uint16_t vec = 0xfffe;
  if (C.need_nmi) { C.need_nmi = 0; vec = 0xfffa; }
  push(C.p | FU | (brk ? FB : 0));
  C.p |= FI;
  uint8_t lo = rd(vec), hi = rd(vec + 1);
  C.pc = lo | hi << 8;
  C.prev_need_nmi = 0;
}

// the unstable stores (SHY, SHX, AHX, TAS): value & (high byte of the address + 1)
static void store_and_hi(uint8_t value, int index_y) {
  uint8_t lo = rd(C.pc++), hi = rd(C.pc++);
  uint16_t b = lo | hi << 8, a = b + (index_y ? C.y : C.x);
  rd((b & 0xff00) | (a & 0xff));
  uint8_t v = value & (uint8_t)((b >> 8) + 1);
  if ((a ^ b) & 0xff00) a = (a & 0xff) | (v << 8);
  wr(a, v);
}

static void exec(uint8_t op) {
  uint8_t v, lo, hi;
  uint16_t a;
  switch (op) {
    // loads and stores
    case 0xa1: case 0xa5: case 0xa9: case 0xad: case 0xb1: case 0xb5: case 0xb9: case 0xbd: C.a = READ(); zn(C.a); break;
    case 0xa2: case 0xa6: case 0xae: case 0xb6: case 0xbe: C.x = READ(); zn(C.x); break;
    case 0xa0: case 0xa4: case 0xac: case 0xb4: case 0xbc: C.y = READ(); zn(C.y); break;
    case 0xa3: case 0xa7: case 0xaf: case 0xb3: case 0xb7: case 0xbf: C.a = C.x = READ(); zn(C.a); break;
    case 0xab: C.a = C.x = READ(); zn(C.a); break;                                  // LXA (unstable)
    case 0x81: case 0x85: case 0x8d: case 0x91: case 0x95: case 0x99: case 0x9d: wr(ea(MODE[op], 1), C.a); break;
    case 0x86: case 0x8e: case 0x96: wr(ea(MODE[op], 1), C.x); break;
    case 0x84: case 0x8c: case 0x94: wr(ea(MODE[op], 1), C.y); break;
    case 0x83: case 0x87: case 0x8f: case 0x97: wr(ea(MODE[op], 1), C.a & C.x); break; // SAX
    // arithmetic and logic
    case 0x01: case 0x05: case 0x09: case 0x0d: case 0x11: case 0x15: case 0x19: case 0x1d: C.a |= READ(); zn(C.a); break;
    case 0x21: case 0x25: case 0x29: case 0x2d: case 0x31: case 0x35: case 0x39: case 0x3d: C.a &= READ(); zn(C.a); break;
    case 0x41: case 0x45: case 0x49: case 0x4d: case 0x51: case 0x55: case 0x59: case 0x5d: C.a ^= READ(); zn(C.a); break;
    case 0x61: case 0x65: case 0x69: case 0x6d: case 0x71: case 0x75: case 0x79: case 0x7d: adc(READ()); break;
    case 0xe1: case 0xe5: case 0xe9: case 0xed: case 0xf1: case 0xf5: case 0xf9: case 0xfd: case 0xeb: adc(READ() ^ 0xff); break;
    case 0xc1: case 0xc5: case 0xc9: case 0xcd: case 0xd1: case 0xd5: case 0xd9: case 0xdd: cmp(C.a, READ()); break;
    case 0xe0: case 0xe4: case 0xec: cmp(C.x, READ()); break;
    case 0xc0: case 0xc4: case 0xcc: cmp(C.y, READ()); break;
    case 0x24: case 0x2c: v = READ(); C.p = (C.p & ~(FZ | FV | FN)) | ((C.a & v) ? 0 : FZ) | (v & (FV | FN)); break;
    // read-modify-write
    case 0x06: case 0x0e: case 0x16: case 0x1e: RMW(asl(v)); break;
    case 0x26: case 0x2e: case 0x36: case 0x3e: RMW(rol(v)); break;
    case 0x46: case 0x4e: case 0x56: case 0x5e: RMW(lsr(v)); break;
    case 0x66: case 0x6e: case 0x76: case 0x7e: RMW(ror(v)); break;
    case 0xc6: case 0xce: case 0xd6: case 0xde: RMW2((uint8_t)(v - 1), zn(v)); break;
    case 0xe6: case 0xee: case 0xf6: case 0xfe: RMW2((uint8_t)(v + 1), zn(v)); break;
    // unofficial read-modify-write combinations
    case 0x03: case 0x07: case 0x0f: case 0x13: case 0x17: case 0x1b: case 0x1f: RMW2(asl(v), (C.a |= v, zn(C.a))); break;  // SLO
    case 0x23: case 0x27: case 0x2f: case 0x33: case 0x37: case 0x3b: case 0x3f: RMW2(rol(v), (C.a &= v, zn(C.a))); break;  // RLA
    case 0x43: case 0x47: case 0x4f: case 0x53: case 0x57: case 0x5b: case 0x5f: RMW2(lsr(v), (C.a ^= v, zn(C.a))); break;  // SRE
    case 0x63: case 0x67: case 0x6f: case 0x73: case 0x77: case 0x7b: case 0x7f: RMW2(ror(v), adc(v)); break;                // RRA
    case 0xc3: case 0xc7: case 0xcf: case 0xd3: case 0xd7: case 0xdb: case 0xdf: RMW2((uint8_t)(v - 1), cmp(C.a, v)); break; // DCP
    case 0xe3: case 0xe7: case 0xef: case 0xf3: case 0xf7: case 0xfb: case 0xff: RMW2((uint8_t)(v + 1), adc(v ^ 0xff)); break; // ISC
    // accumulator
    case 0x0a: rd(C.pc); C.a = asl(C.a); break;
    case 0x2a: rd(C.pc); C.a = rol(C.a); break;
    case 0x4a: rd(C.pc); C.a = lsr(C.a); break;
    case 0x6a: rd(C.pc); C.a = ror(C.a); break;
    // unofficial immediates
    case 0x0b: case 0x2b: C.a &= READ(); zn(C.a); C.p = (C.p & ~FC) | (C.a >> 7); break;            // ANC
    case 0x4b: C.a &= READ(); C.a = lsr(C.a); break;                                               // ALR
    case 0x6b:                                                                                      // ARR
      C.a &= READ();
      C.a = (C.a >> 1) | ((C.p & FC) << 7);
      zn(C.a);
      C.p = (C.p & ~(FC | FV)) | ((C.a >> 6) & 1) | (((C.a >> 6) ^ (C.a >> 5)) & 1 ? FV : 0);
      break;
    case 0x8b: C.a = C.x & READ(); zn(C.a); break;                                                  // XAA (unstable)
    case 0xcb: v = READ(); a = (C.a & C.x); C.p = (C.p & ~FC) | (a >= v ? FC : 0); C.x = (uint8_t)(a - v); zn(C.x); break; // AXS
    // unstable stores
    case 0x9c: store_and_hi(C.y, 0); break;                     // SHY abs,X
    case 0x9e: store_and_hi(C.x, 1); break;                     // SHX abs,Y
    case 0x9f: store_and_hi(C.a & C.x, 1); break;               // AHX abs,Y
    case 0x9b: C.s = C.a & C.x; store_and_hi(C.s, 1); break;    // TAS abs,Y
    case 0x93: {                                                // AHX (zp),Y
      uint8_t z = rd(C.pc++);
      lo = rd(z); hi = rd((uint8_t)(z + 1));
      uint16_t b = lo | hi << 8;
      a = b + C.y;
      rd((b & 0xff00) | (a & 0xff));
      v = C.a & C.x & (uint8_t)(hi + 1);
      if ((a ^ b) & 0xff00) a = (a & 0xff) | (v << 8);
      wr(a, v);
      break;
    }
    case 0xbb: v = READ() & C.s; C.a = C.x = C.s = v; zn(v); break; // LAS
    // implied
    case 0xaa: rd(C.pc); C.x = C.a; zn(C.x); break;
    case 0xa8: rd(C.pc); C.y = C.a; zn(C.y); break;
    case 0x8a: rd(C.pc); C.a = C.x; zn(C.a); break;
    case 0x98: rd(C.pc); C.a = C.y; zn(C.a); break;
    case 0xba: rd(C.pc); C.x = C.s; zn(C.x); break;
    case 0x9a: rd(C.pc); C.s = C.x; break;
    case 0xe8: rd(C.pc); C.x++; zn(C.x); break;
    case 0xc8: rd(C.pc); C.y++; zn(C.y); break;
    case 0xca: rd(C.pc); C.x--; zn(C.x); break;
    case 0x88: rd(C.pc); C.y--; zn(C.y); break;
    case 0x18: rd(C.pc); C.p &= ~FC; break;
    case 0x38: rd(C.pc); C.p |= FC; break;
    case 0x58: rd(C.pc); C.p &= ~FI; break;
    case 0x78: rd(C.pc); C.p |= FI; break;
    case 0xb8: rd(C.pc); C.p &= ~FV; break;
    case 0xd8: rd(C.pc); C.p &= ~FD; break;
    case 0xf8: rd(C.pc); C.p |= FD; break;
    case 0xea: case 0x1a: case 0x3a: case 0x5a: case 0x7a: case 0xda: case 0xfa: rd(C.pc); break;
    // NOPs that read
    case 0x80: case 0x82: case 0x89: case 0xc2: case 0xe2:
    case 0x04: case 0x44: case 0x64: case 0x14: case 0x34: case 0x54: case 0x74: case 0xd4: case 0xf4:
    case 0x0c: case 0x1c: case 0x3c: case 0x5c: case 0x7c: case 0xdc: case 0xfc:
      READ(); break;
    // stack
    case 0x48: rd(C.pc); push(C.a); break;
    case 0x08: rd(C.pc); push(C.p | FB | FU); break;
    case 0x68: rd(C.pc); rd(0x100 | C.s); C.a = pull(); zn(C.a); break;
    case 0x28: rd(C.pc); rd(0x100 | C.s); C.p = (pull() & ~FB) | FU; break;
    // jumps
    case 0x4c: lo = rd(C.pc++); hi = rd(C.pc); C.pc = lo | hi << 8; break;
    case 0x6c: {
      lo = rd(C.pc++); hi = rd(C.pc++);
      uint16_t p = lo | hi << 8;
      lo = rd(p); hi = rd((p & 0xff00) | ((p + 1) & 0xff)); // the page-wrap quirk
      C.pc = lo | hi << 8;
      break;
    }
    case 0x20:
      lo = rd(C.pc++);
      rd(0x100 | C.s);
      push(C.pc >> 8); push(C.pc & 0xff);
      hi = rd(C.pc);
      C.pc = lo | hi << 8;
      break;
    case 0x60: rd(C.pc); rd(0x100 | C.s); lo = pull(); hi = pull(); C.pc = lo | hi << 8; rd(C.pc); C.pc++; break;
    case 0x40: rd(C.pc); rd(0x100 | C.s); C.p = (pull() & ~FB) | FU; lo = pull(); hi = pull(); C.pc = lo | hi << 8; break;
    case 0x00: interrupt(1); break;
    // branches
    case 0x10: branch(!(C.p & FN)); break;
    case 0x30: branch(C.p & FN); break;
    case 0x50: branch(!(C.p & FV)); break;
    case 0x70: branch(C.p & FV); break;
    case 0x90: branch(!(C.p & FC)); break;
    case 0xb0: branch(C.p & FC); break;
    case 0xd0: branch(!(C.p & FZ)); break;
    case 0xf0: branch(C.p & FZ); break;
    // the opcodes that lock the 6502 up
    default: C.jammed = 1; break;
  }
}

static void make_modes(void) {
  for (int op = 0; op < 256; op++) {
    int row = op >> 4, col = op & 15, hi = row >= 8, m;
    if (!(row & 1)) {
      switch (col) {
        case 0: m = hi ? IMM : (op == 0x20 ? ABS : IMP); break;
        case 1: case 3: m = IZX; break;
        case 2: m = hi ? IMM : IMP; break;
        case 4: case 5: case 6: case 7: m = ZP; break;
        case 8: m = IMP; break;
        case 9: case 11: m = IMM; break;
        case 10: m = hi ? IMP : ACC; break;
        default: m = op == 0x6c ? IND : ABS;
      }
    } else {
      int y = row == 9 || row == 11;
      switch (col) {
        case 0: m = REL; break;
        case 1: case 3: m = IZY; break;
        case 2: case 8: case 10: m = IMP; break;
        case 4: case 5: m = ZPX; break;
        case 6: case 7: m = y ? ZPY : ZPX; break;
        case 9: case 11: m = ABY; break;
        case 12: case 13: m = ABX; break;
        default: m = y ? ABY : ABX;
      }
    }
    MODE[op] = (uint8_t)m;
  }
}

void cpu_power(void) {
  make_modes();
  memset(&C, 0, sizeof C);
  C.s = 0;
  C.p = FI | FU;
  cpu_reset();
}

void cpu_reset(void) {
  // the reset sequence: like an interrupt, but the pushes are reads
  C.jammed = 0;
  C.oam_dma = C.dmc_dma = 0;
  C.need_nmi = C.prev_need_nmi = 0;
  for (int i = 0; i < 2; i++) cycle_read(C.pc);
  for (int i = 0; i < 3; i++) { cycle_read(0x100 | C.s); C.s--; }
  C.p |= FI;
  uint8_t lo = cycle_read(0xfffc), hi = cycle_read(0xfffd);
  C.pc = lo | hi << 8;
}

void cpu_step(void) {
  if (C.jammed) { cycle_read(C.pc); return; } // the picture and sound keep going
  exec(rd(C.pc++));
  if (C.prev_need_nmi || C.prev_run_irq) interrupt(0);
}
