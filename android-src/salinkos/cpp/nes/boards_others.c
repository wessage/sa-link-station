// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: everyone else's boards. Bandai, Irem, Jaleco, Sunsoft (with the 5B sound chip), Taito,
// Tengen, Camerica, Color Dreams, AVE, American Video Entertainment, and the simple one-register boards.
#include <math.h>
#include "board.h"

static const int MIR4[4] = { MIR_V, MIR_H, MIR_A, MIR_B };

// ---------- one-register boards ----------
static void sync_simple(void) {
  uint8_t r = M.r[0];
  switch (R.mapper) {
    case 11: case 144: set_prg32(r & 3); set_chr8(r >> 4); break;                      // Color Dreams
    case 38: set_prg32(r & 3); set_chr8((r >> 2) & 3); break;                          // Crime Busters
    case 70: set_prg16(0, (r >> 4) & 7); set_prg16(1, -1); set_chr8(r & 15); break;
    case 152: set_prg16(0, (r >> 4) & 7); set_prg16(1, -1); set_chr8(r & 15); set_mirror(r & 0x80 ? MIR_B : MIR_A); break;
    case 71: set_prg16(0, r); set_prg16(1, -1); set_chr8(0); break;                      // Camerica
    case 77: set_prg32(r & 15); set_chr2(0, r >> 4); for (int i = 2; i < 8; i++) set_chr1(i, BANK_RAM | i); break; // Irem LROG017
    case 78: // Holy Diver (H/V) or Cosmo Carrier (one screen)
      set_prg16(0, r & 7); set_prg16(1, -1); set_chr8(r >> 4);
      if (R.submapper == 1) set_mirror(r & 8 ? MIR_B : MIR_A); else set_mirror(r & 8 ? MIR_V : MIR_H);
      break;
    case 79: case 146: set_prg32((r >> 3) & 1); set_chr8(r & 7); break;                  // NINA-03/06
    case 86: set_prg32((r >> 4) & 3); set_chr8((r & 3) | ((r >> 4) & 4)); break;        // Jaleco JF-13
    case 87: set_prg32(0); set_chr8(((r & 1) << 1) | ((r >> 1) & 1)); break;
    case 101: set_prg32(0); set_chr8(r); break;
    case 89: set_prg16(0, (r >> 4) & 7); set_prg16(1, -1); set_chr8((r & 7) | ((r >> 4) & 8)); set_mirror(r & 8 ? MIR_B : MIR_A); break; // Sunsoft-2
    case 93: set_prg16(0, (r >> 4) & 7); set_prg16(1, -1); set_chr8(0); break;           // Sunsoft-2 (CHR RAM)
    case 97: set_prg16(0, -1); set_prg16(1, r & 15); set_chr8(0); set_mirror(r & 0x80 ? MIR_V : MIR_H); break; // Irem TAM-S1
    case 113: set_prg32((r >> 3) & 7); set_chr8((r & 7) | ((r >> 3) & 8)); set_mirror(r & 0x80 ? MIR_V : MIR_H); break;
    case 140: set_prg32((r >> 4) & 3); set_chr8(r & 15); break;                          // Jaleco JF-11/14
    case 184: set_prg32(0); set_chr4(0, r & 7); set_chr4(1, ((r >> 4) & 7) | 4); break;  // Sunsoft-1
    case 232: set_prg16(0, (M.r[1] << 2) | (r & 3)); set_prg16(1, (M.r[1] << 2) | 3); set_chr8(0); break; // Quattro
    case 72: set_prg16(0, M.r[1] & 15); set_prg16(1, -1); set_chr8(M.r[2] & 15); break; // Jaleco JF-17
    case 92: set_prg16(0, 0); set_prg16(1, M.r[1] & 15); set_chr8(M.r[2] & 15); break;  // Jaleco JF-19
  }
  apply_maps();
}
static void write_simple(uint16_t a, uint8_t v) {
  switch (R.mapper) {
    case 38: if (a >= 0x7000 && a < 0x8000) M.r[0] = v; else return; break;
    case 71:
      if (a >= 0xc000) M.r[0] = v;
      else if (a >= 0x9000 && a < 0xa000) { set_mirror(v & 0x10 ? MIR_B : MIR_A); apply_maps(); return; } // Fire Hawk
      else return;
      break;
    case 79: case 146: case 113: if ((a & 0xe100) == 0x4100) M.r[0] = v; else return; break;
    case 86: if (a >= 0x6000 && a < 0x7000) M.r[0] = v; else return; break;
    case 87: case 101: case 140: case 184: if (a >= 0x6000 && a < 0x8000) M.r[0] = v; else return; break;
    case 232: if (a >= 0xc000) M.r[0] = v; else if (a >= 0x8000) M.r[1] = (v >> 3) & 3; else return; break;
    case 72: case 92: // a bit 7 / bit 6 write latches the PRG / CHR bank
      if (a < 0x8000) return;
      if (v & 0x80) M.r[1] = v;
      if (v & 0x40) M.r[2] = v;
      break;
    default: if (a >= 0x8000) M.r[0] = v; else return;
  }
  sync_simple();
}

// ---------- Jaleco SS88006 (mapper 18) ----------
// M.r: 0-5 PRG nibbles, 8-23 CHR nibbles, 24-27 IRQ reload nibbles, 28 IRQ size, 29 mirroring
static void sync_18(void) {
  for (int i = 0; i < 3; i++) set_prg8(i, (M.r[i * 2] & 15) | ((M.r[i * 2 + 1] & 15) << 4));
  set_prg8(3, -1);
  for (int i = 0; i < 8; i++) set_chr1(i, (M.r[8 + i * 2] & 15) | ((M.r[9 + i * 2] & 15) << 4));
  static const int MIR[4] = { MIR_H, MIR_V, MIR_A, MIR_B };
  set_mirror(MIR[M.r[29] & 3]);
  apply_maps();
}
static void write_18(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  int idx = a & 3, grp = a >> 12;
  switch (grp) {
    case 0x8: M.r[idx] = v; break;
    case 0x9: if (idx < 2) M.r[4 + idx] = v; else if (idx == 2) { M.ram_on = v & 1; M.ram_ro = !(v & 2); return; } else return; break;
    case 0xa: case 0xb: case 0xc: case 0xd: M.r[8 + (grp - 0xa) * 4 + idx] = v; break;
    case 0xe: M.r[24 + idx] = v; return;
    case 0xf:
      if (idx == 0) { M.irq_counter = (M.r[24] & 15) | ((M.r[25] & 15) << 4) | ((M.r[26] & 15) << 8) | ((M.r[27] & 15) << 12); irq(0); return; }
      if (idx == 1) { M.irq_on = v & 1; M.r[28] = v; irq(0); return; }
      if (idx == 2) { M.r[29] = v; break; }
      return;
  }
  sync_18();
}
static void cpu_18(void) {
  if (!M.irq_on) return;
  uint32_t mask = (M.r[28] & 8) ? 0xf : (M.r[28] & 4) ? 0xff : (M.r[28] & 2) ? 0xfff : 0xffff;
  uint32_t c = M.irq_counter & mask;
  if (c == 0) irq(1);
  M.irq_counter = (M.irq_counter & ~mask) | ((c - 1) & mask);
}

// ---------- Irem G-101 (32), H3001 (65) ----------
static void sync_32(void) {
  int mode = R.submapper == 1 ? 0 : M.r[1] & 2;
  if (mode) { set_prg8(0, -2); set_prg8(2, M.r[0]); } else { set_prg8(0, M.r[0]); set_prg8(2, -2); }
  set_prg8(1, M.r[2]);
  set_prg8(3, -1);
  for (int i = 0; i < 8; i++) set_chr1(i, M.r[8 + i]);
  if (R.submapper == 1) set_mirror(MIR_A); else set_mirror(M.r[1] & 1 ? MIR_H : MIR_V);
  apply_maps();
}
static void write_32(uint16_t a, uint8_t v) {
  switch (a & 0xf000) {
    case 0x8000: M.r[0] = v & 0x1f; break;
    case 0x9000: M.r[1] = v; break;
    case 0xa000: M.r[2] = v & 0x1f; break;
    case 0xb000: M.r[8 + (a & 7)] = v; break;
    default: return;
  }
  sync_32();
}
static void sync_65(void) {
  set_prg8(0, M.r[0]); set_prg8(1, M.r[1]); set_prg8(2, M.r[2]); set_prg8(3, -1);
  for (int i = 0; i < 8; i++) set_chr1(i, M.r[8 + i]);
  set_mirror(M.r[3] & 0x80 ? MIR_H : MIR_V);
  apply_maps();
}
static void write_65(uint16_t a, uint8_t v) {
  switch (a & 0xf000) {
    case 0x8000: M.r[0] = v; break;
    case 0xa000: M.r[1] = v; break;
    case 0xc000: M.r[2] = v; break;
    case 0xb000: M.r[8 + (a & 7)] = v; break;
    case 0x9000:
      switch (a & 7) {
        case 1: M.r[3] = v; break;
        case 3: M.irq_on = v >> 7; irq(0); return;
        case 4: M.irq_counter = M.irq_latch; irq(0); return;
        case 5: M.irq_latch = (M.irq_latch & 0x00ff) | (v << 8); return;
        case 6: M.irq_latch = (M.irq_latch & 0xff00) | v; return;
        default: return;
      }
      break;
    default: return;
  }
  sync_65();
}
static void cpu_65(void) {
  if (M.irq_on && M.irq_counter > 0 && --M.irq_counter == 0) { irq(1); M.irq_on = 0; }
}
static void reset_65(void) { M.r[0] = 0; M.r[1] = 1; M.r[2] = 0xfe; }

// ---------- Taito TC0190 (33), TC0690 (48), X1-005 (80, 207), X1-017 (82) ----------
static void sync_taito(void) {
  set_prg8(0, M.r[0] & 0x3f); set_prg8(1, M.r[1] & 0x3f); set_prg8(2, -2); set_prg8(3, -1);
  set_chr2(0, M.r[2]); set_chr2(1, M.r[3]);
  for (int i = 0; i < 4; i++) set_chr1(4 + i, M.r[4 + i]);
  set_mirror(((R.mapper == 33 ? M.r[0] : M.r[8]) & 0x40) ? MIR_H : MIR_V);
  apply_maps();
}
static void write_taito(uint16_t a, uint8_t v) {
  switch (a & 0xf003) {
    case 0x8000: M.r[0] = v; break;
    case 0x8001: M.r[1] = v; break;
    case 0x8002: M.r[2] = v; break;
    case 0x8003: M.r[3] = v; break;
    case 0xa000: case 0xa001: case 0xa002: case 0xa003: M.r[4 + (a & 3)] = v; break;
    case 0xc000: if (R.mapper == 48) M.irq_latch = v ^ 0xff; return;
    case 0xc001: if (R.mapper == 48) { M.irq_counter = 0; M.irq_reload = 1; } return;
    case 0xc002: if (R.mapper == 48) M.irq_on = 1; return;
    case 0xc003: if (R.mapper == 48) { M.irq_on = 0; irq(0); } return;
    case 0xe000: if (R.mapper == 48) { M.r[8] = v; break; } return;
    default: return;
  }
  sync_taito();
}
static void taito_ppu(uint16_t a) { a12_watch(a, mmc3_counter); }

// X1-005 / X1-017: registers at $7EF0-$7EFF and a little RAM at $7F00
static void sync_x1(void) {
  if (R.mapper == 82) {
    int inv = M.r[6] & 2 ? 4 : 0;
    set_chr1(0 ^ inv, M.r[0] & 0xfe); set_chr1(1 ^ inv, M.r[0] | 1);
    set_chr1(2 ^ inv, M.r[1] & 0xfe); set_chr1(3 ^ inv, M.r[1] | 1);
    for (int i = 0; i < 4; i++) set_chr1((4 + i) ^ inv, M.r[2 + i]);
    set_prg8(0, M.r[10] >> 2); set_prg8(1, M.r[11] >> 2); set_prg8(2, M.r[12] >> 2); set_prg8(3, -1);
    set_mirror(M.r[6] & 1 ? MIR_V : MIR_H);
  } else {
    set_chr1(0, M.r[0] & 0xfe); set_chr1(1, M.r[0] | 1);
    set_chr1(2, M.r[1] & 0xfe); set_chr1(3, M.r[1] | 1);
    for (int i = 0; i < 4; i++) set_chr1(4 + i, M.r[2 + i]);
    set_prg8(0, M.r[10]); set_prg8(1, M.r[12]); set_prg8(2, M.r[14]); set_prg8(3, -1);
    if (R.mapper == 207) { set_nt(0, M.r[0] >> 7); set_nt(1, M.r[0] >> 7); set_nt(2, M.r[1] >> 7); set_nt(3, M.r[1] >> 7); }
    else set_mirror(M.r[6] & 1 ? MIR_V : MIR_H);
  }
  apply_maps();
}
static void write_x1(uint16_t a, uint8_t v) {
  if (a >= 0x7f00 && a < 0x8000 && R.mapper != 82) { M.ext[a & 0x7f] = v; return; }
  if (a < 0x7ef0 || a > 0x7eff) return;
  int i = a - 0x7ef0;
  if (R.mapper != 82 && (i == 11 || i == 13 || i == 15)) i--; // X1-005: each PRG register at two addresses
  if (R.mapper != 82 && i == 7) i = 6;
  M.r[i] = v;
  sync_x1();
}
static int read_x1(uint16_t a, uint8_t *v) {
  if (R.mapper != 82 && a >= 0x7f00 && a < 0x8000) { *v = M.ext[a & 0x7f]; return 1; }
  return 0;
}

// ---------- Tengen RAMBO-1 (64, 158) ----------
static void sync_64(void) {
  uint8_t sel = M.sel;
  int x = sel & 0x80 ? 4 : 0;
  if (sel & 0x20) { set_chr1(0 ^ x, M.r[0]); set_chr1(1 ^ x, M.r[8]); set_chr1(2 ^ x, M.r[1]); set_chr1(3 ^ x, M.r[9]); }
  else { set_chr1(0 ^ x, M.r[0] & 0xfe); set_chr1(1 ^ x, M.r[0] | 1); set_chr1(2 ^ x, M.r[1] & 0xfe); set_chr1(3 ^ x, M.r[1] | 1); }
  for (int i = 0; i < 4; i++) set_chr1((4 + i) ^ x, M.r[2 + i]);
  if (sel & 0x40) { set_prg8(0, M.r[15]); set_prg8(1, M.r[6]); set_prg8(2, M.r[7]); }
  else { set_prg8(0, M.r[6]); set_prg8(1, M.r[7]); set_prg8(2, M.r[15]); }
  set_prg8(3, -1);
  if (R.mapper == 158) { // Alien Syndrome: CHR bank bit 7 picks the nametable
    int s = sel & 0x80 ? 2 : 0;
    set_nt(0, M.r[s ? 2 : 0] >> 7); set_nt(1, M.r[s ? 3 : 8] >> 7); set_nt(2, M.r[s ? 4 : 1] >> 7); set_nt(3, M.r[s ? 5 : 9] >> 7);
  } else set_mirror(M.r[16] & 1 ? MIR_H : MIR_V);
  apply_maps();
}
static void rambo_clock(void) {
  if (M.irq_reload) { M.irq_counter = M.irq_latch + (M.irq_latch ? 1 : 0); M.irq_reload = 0; }
  else if (M.irq_counter == 0) M.irq_counter = M.irq_latch;
  else M.irq_counter--;
  if (M.irq_counter == 0 && M.irq_on) irq(1);
}
static void write_64(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  switch (a & 0xe001) {
    case 0x8000: M.sel = v; break;
    case 0x8001: M.r[M.sel & 15] = v; break;
    case 0xa000: M.r[16] = v; break;
    case 0xc000: M.irq_latch = v; return;
    case 0xc001: M.irq_mode = v & 1; M.irq_reload = 1; M.irq_prescaler = 0; return;
    case 0xe000: M.irq_on = 0; irq(0); return;
    case 0xe001: M.irq_on = 1; return;
    default: return;
  }
  sync_64();
}
static void ppu_64(uint16_t a) { if (!M.irq_mode) a12_watch(a, rambo_clock); }
static void cpu_64(void) { if (M.irq_mode && ++M.irq_prescaler >= 4) { M.irq_prescaler = 0; rambo_clock(); } }
static void reset_64(void) { M.r[0] = 0; M.r[1] = 2; M.r[2] = 4; M.r[3] = 5; M.r[4] = 6; M.r[5] = 7; M.r[6] = 0; M.r[7] = 1; M.r[15] = 0xfe; }

// ---------- Sunsoft-3 (67), Sunsoft-4 (68), Sunsoft FME-7 / 5A / 5B (69) ----------
static void sync_67(void) {
  for (int i = 0; i < 4; i++) set_chr2(i, M.r[i]);
  set_mirror(MIR4[M.r[4] & 3]);
  set_prg16(0, M.r[5]); set_prg16(1, -1);
  apply_maps();
}
static void write_67(uint16_t a, uint8_t v) {
  switch (a & 0xf800) {
    case 0x8800: M.r[0] = v; break;
    case 0x9800: M.r[1] = v; break;
    case 0xa800: M.r[2] = v; break;
    case 0xb800: M.r[3] = v; break;
    case 0xc800:
      if (!M.toggle) M.irq_counter = (M.irq_counter & 0x00ff) | (v << 8);
      else M.irq_counter = (M.irq_counter & 0xff00) | v;
      M.toggle ^= 1;
      return;
    case 0xd800: M.irq_on = (v >> 4) & 1; M.toggle = 0; irq(0); return;
    case 0xe800: M.r[4] = v; break;
    case 0xf800: M.r[5] = v; break;
    default: return;
  }
  sync_67();
}
static void cpu_67(void) {
  if (!M.irq_on) return;
  M.irq_counter = (M.irq_counter - 1) & 0xffff;
  if (M.irq_counter == 0xffff) { M.irq_on = 0; irq(1); }
}
static void sync_68(void) {
  for (int i = 0; i < 4; i++) set_chr2(i, M.r[i]);
  set_prg16(0, M.r[7] & 15); set_prg16(1, -1);
  M.ram_on = (M.r[7] >> 4) & 1;
  int m = M.r[6] & 3;
  if (M.r[6] & 0x10) { // nametables from CHR ROM
    int n0 = NT_CHR | (M.r[4] | 0x80), n1 = NT_CHR | (M.r[5] | 0x80);
    int L[4][4] = { { n0, n1, n0, n1 }, { n0, n0, n1, n1 }, { n0, n0, n0, n0 }, { n1, n1, n1, n1 } };
    for (int q = 0; q < 4; q++) set_nt(q, L[m][q]);
  } else set_mirror(MIR4[m]);
  apply_maps();
}
static void write_68(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  M.r[(a >> 12) - 8] = v; // $8000-$B000 CHR, $C000/$D000 nametables, $E000 mirroring, $F000 PRG
  sync_68();
}
// FME-7, and the 5B sound chip (three square waves, noise and an envelope) at $C000 / $E000
static void sync_69(void) {
  for (int i = 0; i < 8; i++) set_chr1(i, M.r[i]);
  uint8_t r8 = M.r[8];
  if (r8 & 0x40) { K.prg6_rom = 0; K.prg6 = 0; M.ram_on = r8 >> 7; }
  else { K.prg6_rom = 1; K.prg6 = r8 & 0x3f; M.ram_on = 1; }
  for (int i = 0; i < 3; i++) set_prg8(i, M.r[9 + i] & 0x3f);
  set_prg8(3, -1);
  set_mirror(MIR4[M.r[12] & 3]);
  apply_maps();
}
static void write_69(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  if (a < 0xa000) { M.sel = v & 15; return; }
  if (a < 0xc000) {
    int r = M.sel;
    M.r[r] = v;
    if (r == 13) { M.irq_on = v & 1; M.irq_mode = v >> 7; irq(0); return; }
    if (r == 14) { M.irq_counter = (M.irq_counter & 0xff00) | v; return; }
    if (r == 15) { M.irq_counter = (M.irq_counter & 0x00ff) | (v << 8); return; }
    sync_69();
    return;
  }
  if (a < 0xe000) { M.toggle = v & 15; return; }         // 5B register select
  M.ext[M.toggle] = v;                                   // 5B register write
  if (M.toggle == 13) { M.snd[10] = 0; M.snd[12] = 0; M.snd[13] = (v >> 2) & 1; M.snd[11] = M.snd[13] ? 0 : 31; } // envelope restarts
}
static void cpu_69(void) {
  if (!M.irq_mode) return;
  M.irq_counter = (M.irq_counter - 1) & 0xffff;
  if (M.irq_counter == 0xffff && M.irq_on) irq(1);
}
// 5B: snd[0-2] tone timers, snd[3-5] tone outputs, snd[6] noise timer, snd[7] noise LFSR, snd[9] envelope timer,
// snd[10] envelope step, snd[11] envelope level (0-31), snd[12] envelope held, snd[13] rising
static float audio_5b(void) {
  static float vol[32];
  if (vol[31] == 0) for (int i = 1; i < 32; i++) vol[i] = powf(10.0f, (i - 31) * 1.5f / 20.0f);
  uint8_t *g = M.ext;
  if (!M.snd[7]) M.snd[7] = 1;
  if ((N.cpu.cycle & 15) == 0) { // the chip steps at the CPU clock / 16
    for (int ch = 0; ch < 3; ch++) {
      int period = g[ch * 2] | ((g[ch * 2 + 1] & 15) << 8);
      if (++M.snd[ch] >= (period ? period : 1)) { M.snd[ch] = 0; M.snd[3 + ch] ^= 1; }
    }
    int np = g[6] & 31;
    if (++M.snd[6] >= (np ? np : 1) * 2) {
      M.snd[6] = 0;
      int bit = ((M.snd[7] ^ (M.snd[7] >> 3)) & 1);
      M.snd[7] = (M.snd[7] >> 1) | (bit << 16);
    }
    int ep = g[11] | (g[12] << 8);
    if (++M.snd[9] >= (ep ? ep : 1) && !M.snd[12]) { // 32 envelope steps
      M.snd[9] = 0;
      uint8_t shape = g[13];
      if (++M.snd[10] < 32) M.snd[11] = M.snd[13] ? M.snd[10] : 31 - M.snd[10];
      else if (!(shape & 8)) { M.snd[11] = 0; M.snd[12] = 1; }                                       // once, then silent
      else if (shape & 1) { M.snd[11] = (M.snd[13] ^ ((shape >> 1) & 1)) ? 31 : 0; M.snd[12] = 1; } // once, then hold
      else { if (shape & 2) M.snd[13] ^= 1; M.snd[10] = 0; M.snd[11] = M.snd[13] ? 0 : 31; }        // repeat
    }
  }
  float out = 0;
  for (int ch = 0; ch < 3; ch++) {
    int tone_off = (g[7] >> ch) & 1, noise_off = (g[7] >> (ch + 3)) & 1;
    int on = (tone_off || M.snd[3 + ch]) && (noise_off || (M.snd[7] & 1));
    if (!on) continue;
    int level = (g[8 + ch] & 0x10) ? M.snd[11] : ((g[8 + ch] & 15) ? (g[8 + ch] & 15) * 2 + 1 : 0);
    out += vol[level];
  }
  return out * 0.16f;
}

// ---------- Bandai FCG / LZ93D50 (16, 153, 159), with their save EEPROMs ----------
// EEPROM state in M.ext: 0 state, 1 bit count, 2 shift, 3 address, 4 SCL, 5 SDA, 6 output, 7 next state, 8 data, 9 master ack
enum { E_IDLE, E_DEV, E_ADDR, E_WRITE, E_READ };
static void eeprom(int scl, int sda) {
  uint8_t *e = M.ext;
  int size = R.mapper == 159 ? 128 : 256;
  if (e[4] && scl && e[5] && !sda) { e[0] = E_DEV; e[1] = 0; e[2] = 0; e[6] = 1; }       // start
  else if (e[4] && scl && !e[5] && sda) { e[0] = E_IDLE; e[6] = 1; }                    // stop
  else if (!e[4] && scl) {                                                               // clock rises: data in
    if (e[0] == E_DEV || e[0] == E_ADDR || e[0] == E_WRITE) { if (e[1] < 8) { e[2] = (uint8_t)(e[2] << 1 | sda); e[1]++; } else e[1] = 9; }
    else if (e[0] == E_READ) { if (e[1] < 8) e[1]++; else { e[9] = (uint8_t)sda; e[1] = 9; } }
  } else if (e[4] && !scl) {                                                             // clock falls: data out
    if (e[0] == E_DEV || e[0] == E_ADDR || e[0] == E_WRITE) {
      if (e[1] == 8) {
        e[6] = 0; // acknowledge
        if (e[0] == E_DEV) {
          if (R.mapper == 159) { e[3] = e[2] >> 1; e[7] = (e[2] & 1) ? E_READ : E_WRITE; }
          else if ((e[2] & 0xf0) == 0xa0) e[7] = (e[2] & 1) ? E_READ : E_ADDR;
          else { e[0] = E_IDLE; e[6] = 1; }
        } else if (e[0] == E_ADDR) { e[3] = e[2]; e[7] = E_WRITE; }
        else { K.prg_ram[e[3] % size] = e[2]; e[3] = (uint8_t)((e[3] & ~7) | ((e[3] + 1) & 7)); e[7] = E_WRITE; }
      } else if (e[1] == 9) {
        e[0] = e[7]; e[1] = 0; e[2] = 0; e[6] = 1;
        if (e[0] == E_READ) { e[8] = K.prg_ram[e[3] % size]; e[6] = e[8] >> 7; }
      }
    } else if (e[0] == E_READ) {
      if (e[1] >= 1 && e[1] <= 7) e[6] = (e[8] >> (7 - e[1])) & 1;
      else if (e[1] == 8) e[6] = 1; // let the CPU acknowledge
      else if (e[1] == 9) {
        if (!e[9]) { e[3]++; e[8] = K.prg_ram[e[3] % size]; e[1] = 0; e[6] = e[8] >> 7; }
        else { e[0] = E_IDLE; e[6] = 1; }
      }
    }
  }
  e[4] = (uint8_t)scl; e[5] = (uint8_t)sda;
}
static void sync_bandai(void) {
  if (R.mapper == 153) {
    int outer = (M.r[0] | M.r[1] | M.r[2] | M.r[3]) & 1;
    set_prg16(0, (outer << 4) | (M.r[8] & 15)); set_prg16(1, (outer << 4) | 15);
    set_chr8(0);
  } else {
    set_prg16(0, M.r[8] & 15); set_prg16(1, -1);
    for (int i = 0; i < 8; i++) set_chr1(i, M.r[i]);
  }
  set_mirror(MIR4[M.r[9] & 3]);
  apply_maps();
}
static void write_bandai(uint16_t a, uint8_t v) {
  if (a < 0x6000 || (R.mapper != 16 && a < 0x8000)) return;
  if (R.mapper == 153 && a < 0x8000) return; // its PRG RAM is there
  int r = a & 15;
  switch (r) {
    case 10: M.irq_on = v & 1; M.irq_counter = M.irq_latch; irq(0); return;
    case 11: M.irq_latch = (M.irq_latch & 0xff00) | v; M.irq_counter = (M.irq_counter & 0xff00) | v; return;
    case 12: M.irq_latch = (M.irq_latch & 0x00ff) | (v << 8); M.irq_counter = (M.irq_counter & 0x00ff) | (v << 8); return;
    case 13:
      if (R.mapper == 153) { M.ram_on = (v >> 5) & 1; return; }
      eeprom((v >> 5) & 1, (v >> 6) & 1);
      return;
    default:
      if (r <= 9) { M.r[r] = v; sync_bandai(); }
  }
}
static int read_bandai(uint16_t a, uint8_t *v) {
  if (R.mapper == 153 || a < 0x6000) return 0;
  *v = (uint8_t)((N.cpu.bus & 0xef) | (M.ext[6] ? 0x10 : 0));
  return 1;
}
static void cpu_bandai(void) {
  if (!M.irq_on) return;
  M.irq_counter = (M.irq_counter - 1) & 0xffff;
  if (M.irq_counter == 0) irq(1);
}
static void reset_bandai(void) { M.ext[6] = 1; if (R.mapper != 153) M.ram_on = 0; } // the EEPROM, not RAM, answers at $6000

// ---------- the SMB2J conversion (40) ----------
static void sync_40(void) {
  K.prg6_rom = 1; K.prg6 = 6;
  set_prg8(0, 4); set_prg8(1, 5); set_prg8(2, M.r[0] & 7); set_prg8(3, 7);
  set_chr8(0);
  apply_maps();
}
static void write_40(uint16_t a, uint8_t v) {
  switch (a & 0xe000) {
    case 0x8000: M.irq_on = 0; M.irq_counter = 0; irq(0); return;
    case 0xa000: M.irq_on = 1; return;
    case 0xe000: M.r[0] = v; sync_40(); return;
  }
}
static void cpu_40(void) { if (M.irq_on && ++M.irq_counter == 4096) { M.irq_on = 0; irq(1); } }

int board_others(board_t *b) {
  switch (R.mapper) {
    case 11: case 144: case 38: case 70: case 152: case 71: case 77: case 78:
      if (R.mapper == 77) R.four_screen = 1;
      /* fall through */
    case 79: case 146: case 86: case 87: case 101:
    case 89: case 93: case 97: case 113: case 140: case 184: case 232: case 72: case 92:
      b->write = write_simple; b->sync = sync_simple; return 1;
    case 18: b->write = write_18; b->sync = sync_18; b->cpu_clock = cpu_18; return 1;
    case 32: b->write = write_32; b->sync = sync_32; return 1;
    case 65: b->write = write_65; b->sync = sync_65; b->cpu_clock = cpu_65; b->reset = reset_65; return 1;
    case 33: case 48: b->write = write_taito; b->sync = sync_taito; if (R.mapper == 48) b->ppu_bus = taito_ppu; return 1;
    case 80: case 207: case 82: b->write = write_x1; b->read = read_x1; b->sync = sync_x1; return 1;
    case 64: case 158: b->write = write_64; b->sync = sync_64; b->ppu_bus = ppu_64; b->cpu_clock = cpu_64; b->reset = reset_64; return 1;
    case 67: b->write = write_67; b->sync = sync_67; b->cpu_clock = cpu_67; return 1;
    case 68: b->write = write_68; b->sync = sync_68; return 1;
    case 69: b->write = write_69; b->sync = sync_69; b->cpu_clock = cpu_69; b->audio = audio_5b; return 1;
    case 16: case 153: case 159:
      b->write = write_bandai; b->read = read_bandai; b->sync = sync_bandai; b->cpu_clock = cpu_bandai; b->reset = reset_bandai;
      if (R.mapper != 153) { R.save_size = R.mapper == 159 ? 128 : 256; R.battery = 1; R.prg_ram_size = 0x2000; }
      return 1;
    case 40: b->write = write_40; b->sync = sync_40; b->cpu_clock = cpu_40; return 1;
  }
  return 0;
}
