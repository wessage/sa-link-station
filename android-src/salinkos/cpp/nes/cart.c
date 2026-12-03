// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: the cartridge. Reads the iNES / NES 2.0 header, then plays the part of the board the
// game was made for (its "mapper"): which pieces of the game's memory the console sees, nametable
// layout, and the boards' own timers and sound.
#include <stdio.h>
#include <stdlib.h>
#include "nes.h"

#define M N.map
#define K N.cart
#define CHR_RAM_BANK 0x10000 // in K.chr[]: this 1 KB comes from CHR RAM

static uint8_t *rom_copy;
static uint8_t dummy_ram[0x2000];

// ---------- banks ----------
static int wrap(int bank, int count) { if (count <= 0) return 0; bank %= count; return bank < 0 ? bank + count : bank; }

void apply_maps(void) {
  int prg8 = (int)(R.prg_size / 0x2000);
  for (int i = 0; i < 4; i++) R.prg_map[i] = (uint8_t *)R.prg + wrap(K.prg[i], prg8) * 0x2000;
  if (K.prg6_rom) R.prg6_map = (uint8_t *)R.prg + wrap(K.prg6, prg8) * 0x2000;
  else if (R.prg_ram_size) R.prg6_map = K.prg_ram + wrap(K.prg6, (int)(R.prg_ram_size / 0x2000 ? R.prg_ram_size / 0x2000 : 1)) * 0x2000;
  else R.prg6_map = NULL;
  R.chr_writable = 0;
  for (int i = 0; i < 8; i++) {
    int b = K.chr[i];
    if ((b & CHR_RAM_BANK) || !R.chr_rom) {
      R.chr_map[i] = K.chr_ram_data + wrap(b & 0xffff, (int)(R.chr_ram_size / 0x400)) * 0x400;
      R.chr_writable |= 1 << i;
    } else R.chr_map[i] = (uint8_t *)R.chr_rom + wrap(b, (int)(R.chr_size / 0x400)) * 0x400;
  }
  for (int i = 0; i < 4; i++) R.nt_map[i] = N.ppu.ciram + (K.nt[i] & 3) * 0x400;
}

void set_prg8(int slot, int bank) { K.prg[slot & 3] = bank; }
void set_prg16(int slot, int bank) { set_prg8(slot * 2, bank * 2); set_prg8(slot * 2 + 1, bank * 2 + 1); }
void set_prg32(int bank) { for (int i = 0; i < 4; i++) set_prg8(i, bank * 4 + i); }
void set_chr1(int slot, int bank) { K.chr[slot & 7] = bank; }
void set_chr2(int slot, int bank) { set_chr1(slot * 2, bank * 2); set_chr1(slot * 2 + 1, bank * 2 + 1); }
void set_chr4(int slot, int bank) { for (int i = 0; i < 4; i++) set_chr1(slot * 4 + i, bank * 4 + i); }
void set_chr8(int bank) { for (int i = 0; i < 8; i++) set_chr1(i, bank * 8 + i); }
void set_nt(int quarter, int page) { K.nt[quarter & 3] = (uint8_t)page; }
void set_mirror(int m) {
  static const uint8_t L[5][4] = { { 0, 0, 1, 1 }, { 0, 1, 0, 1 }, { 0, 0, 0, 0 }, { 1, 1, 1, 1 }, { 0, 1, 2, 3 } };
  if (R.four_screen) m = MIR_4;
  K.mirror = (uint8_t)m;
  for (int i = 0; i < 4; i++) K.nt[i] = L[m][i];
}

static inline void irq(int on) { if (on) N.cpu.irq |= IRQ_MAPPER; else N.cpu.irq &= ~IRQ_MAPPER; }

// ---------- simple boards ----------
static void sync_simple(void) {
  uint8_t r = M.r[0];
  switch (R.mapper) {
    case 0: set_prg32(0); set_chr8(0); break;
    case 2: set_prg16(0, r); set_prg16(1, -1); set_chr8(0); break;                        // UxROM
    case 3: set_prg32(0); set_chr8(r); break;                                            // CNROM
    case 7: set_prg32(r & 15); set_mirror(r & 0x10 ? MIR_B : MIR_A); set_chr8(0); break; // AxROM
    case 11: set_prg32(r & 3); set_chr8(r >> 4); break;                                  // Color Dreams
    case 13: set_prg32(0); set_chr4(0, 0); set_chr4(1, r & 3); break;                    // CPROM
    case 34:                                                                             // BNROM / NINA-001
      if (R.chr_rom) { set_prg32(r & 1); set_chr4(0, M.r[1] & 15); set_chr4(1, M.r[2] & 15); }
      else { set_prg32(r); set_chr8(0); }
      break;
    case 66: set_prg32((r >> 4) & 3); set_chr8(r & 3); break;                            // GxROM
    case 71: set_prg16(0, r); set_prg16(1, -1); set_chr8(0); break;                      // Camerica
    case 79: set_prg32((r >> 3) & 1); set_chr8(r & 7); break;                            // NINA-03/06
    case 87: set_prg32(0); set_chr8(((r & 1) << 1) | ((r >> 1) & 1)); break;
    case 94: set_prg16(0, (r >> 2) & 7); set_prg16(1, -1); set_chr8(0); break;           // UN1ROM
    case 140: set_prg32((r >> 4) & 3); set_chr8(r & 15); break;
    case 180: set_prg16(0, 0); set_prg16(1, r & 7); set_chr8(0); break;
    case 232: set_prg16(0, (M.r[1] << 2) | (r & 3)); set_prg16(1, (M.r[1] << 2) | 3); set_chr8(0); break; // Quattro
  }
  apply_maps();
}
static void write_simple(uint16_t a, uint8_t v) {
  switch (R.mapper) {
    case 34:
      if (R.chr_rom) {
        if (a == 0x7ffd) M.r[0] = v; else if (a == 0x7ffe) M.r[1] = v; else if (a == 0x7fff) M.r[2] = v; else return;
      } else if (a >= 0x8000) M.r[0] = v; else return;
      break;
    case 71:
      if (a >= 0xc000) M.r[0] = v;
      else if (a >= 0x9000 && a < 0xa000) set_mirror(v & 0x10 ? MIR_B : MIR_A); // Fire Hawk
      else return;
      break;
    case 79: if ((a & 0xe100) == 0x4100) M.r[0] = v; else return; break;
    case 87: case 140: if (a >= 0x6000 && a < 0x8000) M.r[0] = v; else return; break;
    case 232: if (a >= 0xc000) M.r[0] = v; else if (a >= 0x8000) M.r[1] = (v >> 3) & 3; else return; break;
    default: if (a >= 0x8000) M.r[0] = v; else return;
  }
  sync_simple();
}

// ---------- MMC1 (SxROM) ----------
static void sync_mmc1(void) {
  uint8_t ctrl = M.r[0], c0 = M.r[1], c1 = M.r[2], p = M.r[3];
  static const int MIR[4] = { MIR_A, MIR_B, MIR_V, MIR_H };
  set_mirror(MIR[ctrl & 3]);
  int outer = R.prg_size >= 0x80000 ? (c0 & 0x10) : 0; // SUROM: 512 KB in two halves
  switch ((ctrl >> 2) & 3) {
    case 0: case 1: set_prg32((outer | (p & 0x0e)) >> 1); break;
    case 2: set_prg16(0, outer); set_prg16(1, outer | (p & 15)); break;
    case 3: set_prg16(0, outer | (p & 15)); set_prg16(1, outer | 15); break;
  }
  if (ctrl & 0x10) { set_chr4(0, c0); set_chr4(1, c1); }
  else set_chr8(c0 >> 1);
  if (R.prg_ram_size > 0x2000) K.prg6 = (c0 >> 2) & 3; // SOROM / SXROM
  apply_maps();
}
static void write_mmc1(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  // writes on back-to-back cycles (read-modify-write instructions) only count once
  int skip = N.cpu.cycle - M.last_write == 1;
  M.last_write = N.cpu.cycle;
  if (skip) return;
  if (v & 0x80) { M.shift = 0; M.count = 0; M.r[0] |= 0x0c; sync_mmc1(); return; }
  M.shift |= (v & 1) << M.count;
  if (++M.count == 5) { M.r[(a >> 13) & 3] = M.shift; M.shift = 0; M.count = 0; sync_mmc1(); }
}

// ---------- MMC3 (TxROM) and its relatives ----------
static void mmc3_chr(int slot, int bank) {
  if (R.mapper == 119 && (bank & 0x40)) set_chr1(slot, CHR_RAM_BANK | (bank & 7)); // TQROM: CHR RAM too
  else set_chr1(slot, bank);
}
static void sync_mmc3(void) {
  uint8_t sel = M.sel;
  if (sel & 0x40) { set_prg8(0, -2); set_prg8(2, M.r[6]); }
  else { set_prg8(0, M.r[6]); set_prg8(2, -2); }
  set_prg8(1, M.r[7]);
  set_prg8(3, -1);
  int x = (sel & 0x80) ? 4 : 0;
  mmc3_chr(0 ^ x, M.r[0] & 0xfe); mmc3_chr(1 ^ x, M.r[0] | 1);
  mmc3_chr(2 ^ x, M.r[1] & 0xfe); mmc3_chr(3 ^ x, M.r[1] | 1);
  for (int i = 0; i < 4; i++) mmc3_chr((4 + i) ^ x, M.r[2 + i]);
  if (R.mapper == 118) { // TxSROM: CHR bank bit 7 picks the nametable
    if (sel & 0x80) for (int i = 0; i < 4; i++) set_nt(i, M.r[2 + i] >> 7);
    else { set_nt(0, M.r[0] >> 7); set_nt(1, M.r[0] >> 7); set_nt(2, M.r[1] >> 7); set_nt(3, M.r[1] >> 7); }
  } else if (R.mapper != 206) set_mirror(M.r[8] & 1 ? MIR_H : MIR_V);
  apply_maps();
}
static void write_mmc3(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  if (R.mapper == 206) { // Namco 108: bank registers only
    if (a >= 0xa000) return;
    if (a & 1) M.r[M.sel & 7] = v & ((M.sel & 7) >= 6 ? 0x0f : 0x3f);
    else M.sel = v & 7;
    sync_mmc3();
    return;
  }
  switch (a & 0xe001) {
    case 0x8000: M.sel = v; sync_mmc3(); break;
    case 0x8001: M.r[M.sel & 7] = v; sync_mmc3(); break;
    case 0xa000: M.r[8] = v; sync_mmc3(); break;
    case 0xa001: M.ram_on = v >> 7; M.ram_ro = (v >> 6) & 1; break;
    case 0xc000: M.irq_latch = v; break;
    case 0xc001: M.irq_counter = 0; M.irq_reload = 1; break;
    case 0xe000: M.irq_on = 0; irq(0); break;
    case 0xe001: M.irq_on = 1; break;
  }
}
static void mmc3_clock(void) {
  if (M.irq_counter == 0 || M.irq_reload) { M.irq_counter = M.irq_latch; M.irq_reload = 0; }
  else M.irq_counter--;
  if (M.irq_counter == 0 && M.irq_on) irq(1);
}
// the scanline counter counts rises of the picture chip's address line A12 after it has been low a while
static void mmc3_ppu(uint16_t a) {
  if (a & 0x1000) {
    if (!M.a12 && N.ppu.clock - M.a12_low_at >= 9) mmc3_clock();
    M.a12 = 1;
  } else {
    if (M.a12) M.a12_low_at = N.ppu.clock;
    M.a12 = 0;
  }
}

// ---------- MMC2 / MMC4: CHR switches when certain tiles are drawn ----------
static void sync_mmc24(void) {
  if (R.mapper == 9) { set_prg8(0, M.r[0]); set_prg8(1, -3); set_prg8(2, -2); set_prg8(3, -1); }
  else { set_prg16(0, M.r[0]); set_prg16(1, -1); }
  set_chr4(0, M.latch[0] ? M.r[2] : M.r[1]);
  set_chr4(1, M.latch[1] ? M.r[4] : M.r[3]);
  set_mirror(M.r[5] & 1 ? MIR_H : MIR_V);
  apply_maps();
}
static void write_mmc24(uint16_t a, uint8_t v) {
  switch (a & 0xf000) {
    case 0xa000: M.r[0] = v & 15; break;
    case 0xb000: M.r[1] = v & 31; break;
    case 0xc000: M.r[2] = v & 31; break;
    case 0xd000: M.r[3] = v & 31; break;
    case 0xe000: M.r[4] = v & 31; break;
    case 0xf000: M.r[5] = v; break;
    default: return;
  }
  sync_mmc24();
}
static void mmc24_ppu(uint16_t a) {
  int l0 = M.latch[0], l1 = M.latch[1];
  if (R.mapper == 9 ? a == 0x0fd8 : (a >= 0x0fd8 && a <= 0x0fdf)) M.latch[0] = 0;
  else if (R.mapper == 9 ? a == 0x0fe8 : (a >= 0x0fe8 && a <= 0x0fef)) M.latch[0] = 1;
  else if (a >= 0x1fd8 && a <= 0x1fdf) M.latch[1] = 0;
  else if (a >= 0x1fe8 && a <= 0x1fef) M.latch[1] = 1;
  if (l0 != M.latch[0] || l1 != M.latch[1]) {
    set_chr4(0, M.latch[0] ? M.r[2] : M.r[1]);
    set_chr4(1, M.latch[1] ? M.r[4] : M.r[3]);
    apply_maps();
  }
}

// ---------- Konami VRC1, VRC2, VRC4, VRC6 ----------
static int vrc_line(uint16_t a) {
  int a0 = a & 1, a1 = (a >> 1) & 1, a2 = (a >> 2) & 1, a3 = (a >> 3) & 1, a6 = (a >> 6) & 1, a7 = (a >> 7) & 1;
  switch (R.mapper) {
    case 21: return (a1 | a6) | ((a2 | a7) << 1);
    case 22: return a1 | (a0 << 1);
    case 23: return (a0 | a2) | ((a1 | a3) << 1);
    case 25: return (a1 | a3) | ((a0 | a2) << 1);
    case 26: return a1 | (a0 << 1);
    default: return a0 | (a1 << 1); // 24
  }
}
static void vrc_tick(void) {
  if (M.irq_counter == 0xff) { M.irq_counter = M.irq_latch; irq(1); }
  else M.irq_counter++;
}
static void vrc_cpu(void) {
  if (!M.irq_on) return;
  if (M.irq_mode) vrc_tick();
  else if ((M.irq_prescaler -= 3) <= 0) { M.irq_prescaler += 341; vrc_tick(); }
}
static void vrc_irq_write(int idx, uint8_t v) {
  switch (idx) {
    case 0: M.irq_latch = v; break;
    case 1:
      M.irq_after_ack = v & 1; M.irq_on = (v >> 1) & 1; M.irq_mode = (v >> 2) & 1;
      if (M.irq_on) { M.irq_counter = M.irq_latch; M.irq_prescaler = 341; }
      irq(0);
      break;
    case 2: M.irq_on = M.irq_after_ack; irq(0); break;
  }
}

static void sync_vrc24(void) {
  if (M.r[3] & 2) { set_prg8(0, -2); set_prg8(2, M.r[0]); }
  else { set_prg8(0, M.r[0]); set_prg8(2, -2); }
  set_prg8(1, M.r[1]);
  set_prg8(3, -1);
  for (int n = 0; n < 8; n++) {
    int bank = M.r[8 + n] | (M.r[16 + n] << 4);
    set_chr1(n, R.mapper == 22 ? bank >> 1 : bank);
  }
  static const int MIR[4] = { MIR_V, MIR_H, MIR_A, MIR_B };
  set_mirror(R.mapper == 22 ? (M.r[2] & 1 ? MIR_H : MIR_V) : MIR[M.r[2] & 3]);
  apply_maps();
}
static void write_vrc24(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  int idx = vrc_line(a);
  switch (a & 0xf000) {
    case 0x8000: M.r[0] = v & 0x1f; break;
    case 0x9000: if (idx == 2 && R.mapper != 22) M.r[3] = v; else if (idx < 2 || R.mapper == 22) M.r[2] = v; break;
    case 0xa000: M.r[1] = v & 0x1f; break;
    case 0xb000: case 0xc000: case 0xd000: case 0xe000: {
      int n = (((a >> 12) - 0xb) << 1) | (idx >> 1);
      if (idx & 1) M.r[16 + n] = v & 0x1f; else M.r[8 + n] = v & 15;
      break;
    }
    case 0xf000:
      if (idx == 0) M.irq_latch = (M.irq_latch & 0xf0) | (v & 15);
      else if (idx == 1) M.irq_latch = (M.irq_latch & 0x0f) | ((v & 15) << 4);
      else vrc_irq_write(idx - 1, v);
      return;
  }
  sync_vrc24();
}

static void sync_vrc1(void) {
  set_prg8(0, M.r[0]); set_prg8(1, M.r[2]); set_prg8(2, M.r[3]); set_prg8(3, -1);
  set_chr4(0, (M.r[4] & 15) | ((M.r[1] & 2) << 3));
  set_chr4(1, (M.r[5] & 15) | ((M.r[1] & 4) << 2));
  set_mirror(M.r[1] & 1 ? MIR_H : MIR_V);
  apply_maps();
}
static void write_vrc1(uint16_t a, uint8_t v) {
  switch (a & 0xf000) {
    case 0x8000: M.r[0] = v & 15; break;
    case 0x9000: M.r[1] = v; break;
    case 0xa000: M.r[2] = v & 15; break;
    case 0xc000: M.r[3] = v & 15; break;
    case 0xe000: M.r[4] = v; break;
    case 0xf000: M.r[5] = v; break;
    default: return;
  }
  sync_vrc1();
}

static void sync_vrc6(void) {
  set_prg16(0, M.r[0] & 15);
  set_prg8(2, M.r[2] & 0x1f);
  set_prg8(3, -1);
  uint8_t mode = M.r[1] & 3;
  if (mode == 0) for (int i = 0; i < 8; i++) set_chr1(i, M.r[4 + i]);
  else if (mode == 1) for (int i = 0; i < 4; i++) set_chr2(i, M.r[4 + i]);
  else { for (int i = 0; i < 4; i++) set_chr1(i, M.r[4 + i]); set_chr2(2, M.r[8]); set_chr2(3, M.r[9]); }
  static const int MIR[4] = { MIR_V, MIR_H, MIR_A, MIR_B };
  set_mirror(MIR[(M.r[1] >> 2) & 3]);
  M.ram_on = M.r[1] >> 7;
  apply_maps();
}
static void write_vrc6(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  int idx = vrc_line(a);
  vrc6_t *s = &M.vrc6;
  switch (a & 0xf000) {
    case 0x8000: M.r[0] = v; break;
    case 0x9000: case 0xa000: {
      int ch = (a >> 12) == 9 ? 0 : 1;
      if (idx == 0) { s->vol[ch] = v & 15; s->duty[ch] = (v >> 4) & 7; s->mode[ch] = v >> 7; }
      else if (idx == 1) s->period[ch] = (s->period[ch] & 0xf00) | v;
      else if (idx == 2) { s->period[ch] = (s->period[ch] & 0xff) | ((v & 15) << 8); s->on[ch] = v >> 7; if (!s->on[ch]) s->step[ch] = 15; }
      else if (ch == 0) { s->halt = v & 1; s->shift = (v & 4) ? 8 : (v & 2) ? 4 : 0; }
      return;
    }
    case 0xb000:
      if (idx == 0) s->rate = v & 0x3f;
      else if (idx == 1) s->period[2] = (s->period[2] & 0xf00) | v;
      else if (idx == 2) { s->period[2] = (s->period[2] & 0xff) | ((v & 15) << 8); s->on[2] = v >> 7; if (!s->on[2]) { s->acc = 0; s->saw_step = 0; } }
      else M.r[1] = v;
      if (idx != 3) return;
      break;
    case 0xc000: M.r[2] = v; break;
    case 0xd000: M.r[4 + idx] = v; break;
    case 0xe000: M.r[8 + idx] = v; break;
    case 0xf000: vrc_irq_write(idx, v); return;
  }
  sync_vrc6();
}
static float vrc6_audio(void) {
  vrc6_t *s = &M.vrc6;
  int out = 0;
  if (!s->halt) {
    for (int ch = 0; ch < 2; ch++) {
      if (!s->on[ch]) continue;
      if (s->timer[ch]) s->timer[ch]--;
      else { s->timer[ch] = s->period[ch] >> s->shift; s->step[ch] = (s->step[ch] - 1) & 15; }
      if (s->mode[ch] || s->step[ch] <= s->duty[ch]) out += s->vol[ch];
    }
    if (s->on[2]) {
      if (s->timer[2]) s->timer[2]--;
      else {
        s->timer[2] = s->period[2] >> s->shift;
        if (++s->saw_step == 14) { s->saw_step = 0; s->acc = 0; }
        else if (!(s->saw_step & 1)) s->acc += s->rate;
      }
      out += s->acc >> 3;
    }
  }
  return out * 0.0098f;
}

// ---------- Sunsoft FME-7 ----------
static void sync_fme7(void) {
  for (int i = 0; i < 8; i++) set_chr1(i, M.r[i]);
  uint8_t r8 = M.r[8];
  if (r8 & 0x40) { K.prg6_rom = 0; K.prg6 = 0; M.ram_on = r8 >> 7; }
  else { K.prg6_rom = 1; K.prg6 = r8 & 0x3f; M.ram_on = 1; }
  for (int i = 0; i < 3; i++) set_prg8(i, M.r[9 + i] & 0x3f);
  set_prg8(3, -1);
  static const int MIR[4] = { MIR_V, MIR_H, MIR_A, MIR_B };
  set_mirror(MIR[M.r[12] & 3]);
  apply_maps();
}
static void write_fme7(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  if (a < 0xa000) { M.sel = v & 15; return; }
  if (a >= 0xc000) return; // its sound chip (5B) isn't made
  int r = M.sel;
  M.r[r] = v;
  if (r == 13) { M.irq_on = v & 1; M.irq_mode = v >> 7; irq(0); return; }
  if (r == 14) { M.irq_counter = (M.irq_counter & 0xff00) | v; return; }
  if (r == 15) { M.irq_counter = (M.irq_counter & 0x00ff) | (v << 8); return; }
  sync_fme7();
}
static void fme7_cpu(void) {
  if (!M.irq_mode) return;
  M.irq_counter = (M.irq_counter - 1) & 0xffff;
  if (M.irq_counter == 0xffff && M.irq_on) irq(1);
}

// ---------- the CPU's side ----------
uint8_t cart_read(uint16_t a, uint8_t bus) {
  if (a >= 0x8000) return R.prg_map[(a >> 13) & 3][a & 0x1fff];
  uint8_t v;
  if (R.read && R.read(a, &v)) return v;
  if (a >= 0x6000 && R.prg6_map && (M.ram_on || K.prg6_rom)) return R.prg6_map[a & 0x1fff];
  return bus;
}
void cart_write(uint16_t a, uint8_t v) {
  if (a >= 0x6000 && a < 0x8000 && R.prg6_map && !K.prg6_rom && M.ram_on && !M.ram_ro) R.prg6_map[a & 0x1fff] = v;
  if (R.write) R.write(a, v);
}

void cart_sync(void) { if (R.sync) R.sync(); else apply_maps(); }

void cart_reset(void) {
  memset(&M, 0, sizeof M);
  memset(K.prg, 0, sizeof K.prg);
  memset(K.chr, 0, sizeof K.chr);
  K.prg6 = 0;
  K.prg6_rom = 0;
  M.ram_on = 1;
  set_mirror(R.vertical ? MIR_V : MIR_H);
  switch (R.mapper) {
    case 1: M.r[0] = 0x0c; break;
    case 4: case 118: case 119: M.r[6] = 0; M.r[7] = 1; M.r[0] = 0; M.r[1] = 2; M.r[2] = 4; M.r[3] = 5; M.r[4] = 6; M.r[5] = 7; break;
    case 206: M.r[6] = 0; M.r[7] = 1; M.r[0] = 0; M.r[1] = 2; M.r[2] = 4; M.r[3] = 5; M.r[4] = 6; M.r[5] = 7; break;
    case 9: case 10: M.latch[0] = M.latch[1] = 1; break;
    case 21: case 22: case 23: case 25: M.r[1] = 1; break;
    case 24: case 26: M.vrc6.step[0] = M.vrc6.step[1] = 15; break;
  }
  if (R.mapper == 232) M.r[1] = 0;
  cart_sync();
}

// ---------- loading ----------
static int pick_board(void) {
  R.write = NULL; R.read = NULL; R.ppu_bus = NULL; R.cpu_clock = NULL; R.sync = NULL; R.exp_audio = NULL;
  switch (R.mapper) {
    case 0: case 2: case 3: case 7: case 11: case 13: case 34: case 66: case 71: case 79: case 87: case 94: case 140: case 180: case 232:
      R.write = write_simple; R.sync = sync_simple; break;
    case 1: R.write = write_mmc1; R.sync = sync_mmc1; break;
    case 4: case 118: case 119: case 206: R.write = write_mmc3; R.sync = sync_mmc3; if (R.mapper != 206) R.ppu_bus = mmc3_ppu; break;
    case 9: case 10: R.write = write_mmc24; R.sync = sync_mmc24; R.ppu_bus = mmc24_ppu; break;
    case 21: case 22: case 23: case 25: R.write = write_vrc24; R.sync = sync_vrc24; if (R.mapper != 22) R.cpu_clock = vrc_cpu; break;
    case 24: case 26: R.write = write_vrc6; R.sync = sync_vrc6; R.cpu_clock = vrc_cpu; R.exp_audio = vrc6_audio; break;
    case 69: R.write = write_fme7; R.sync = sync_fme7; R.cpu_clock = fme7_cpu; break;
    case 75: R.write = write_vrc1; R.sync = sync_vrc1; break;
    default: return 0;
  }
  return 1;
}

static const char *board_name(int m) {
  switch (m) {
    case 5: return "MMC5";
    case 16: case 153: case 159: return "Bandai FCG";
    case 19: return "Namco 163";
    case 85: return "Konami VRC7";
    case 20: return "Famicom Disk System";
    default: return NULL;
  }
}

int cart_load(const uint8_t *data, size_t size, const char **err, char *errbuf, size_t errlen) {
  *err = NULL;
  if (size < 16 || memcmp(data, "NES\x1a", 4) != 0) { *err = "This isn't an NES game file (it should start with an iNES header)."; return 0; }
  const uint8_t *h = data;
  R.nes2 = (h[7] & 0x0c) == 0x08;
  int dirty = !R.nes2 && (h[12] | h[13] | h[14] | h[15]); // old dumps with junk in the header's tail
  R.mapper = (h[6] >> 4) | (dirty ? 0 : (h[7] & 0xf0));
  R.submapper = 0;
  uint32_t prg = h[4] * 0x4000u, chr = h[5] * 0x2000u;
  R.prg_ram_size = 0x2000;
  R.chr_ram_size = 0x2000;
  if (R.nes2) {
    R.mapper |= (h[8] & 15) << 8;
    R.submapper = h[8] >> 4;
    prg = ((h[9] & 15) << 8 | h[4]) * 0x4000u;
    chr = ((h[9] >> 4) << 8 | h[5]) * 0x2000u;
    int ram = h[10] & 15, nv = h[10] >> 4, cram = h[11] & 15, cnv = h[11] >> 4;
    uint32_t total = (ram ? 64u << ram : 0) + (nv ? 64u << nv : 0);
    R.prg_ram_size = total ? total : 0x2000;
    if (cram || cnv) R.chr_ram_size = (cram ? 64u << cram : 0) + (cnv ? 64u << cnv : 0);
  }
  R.battery = (h[6] >> 1) & 1;
  R.four_screen = (h[6] >> 3) & 1;
  R.vertical = h[6] & 1;
  size_t off = 16 + ((h[6] & 4) ? 512 : 0);
  if (prg == 0 || off + prg > size) {
    if (off >= size) { *err = "This NES game file is empty or cut short."; return 0; }
    prg = (uint32_t)(size - off) & ~0x3fffu; // trust the file over the header
    if (!prg) { *err = "This NES game file is cut short."; return 0; }
  }
  if (off + prg + chr > size) chr = (uint32_t)((size - off - prg) & ~0x1fffu);
  if (R.mapper == 13) R.chr_ram_size = 0x4000;
  if (R.mapper == 119) R.chr_ram_size = 0x2000;
  if (R.prg_ram_size > sizeof K.prg_ram) R.prg_ram_size = sizeof K.prg_ram;
  if (R.prg_ram_size < 0x2000) R.prg_ram_size = 0x2000;
  if (R.chr_ram_size > sizeof K.chr_ram_data) R.chr_ram_size = sizeof K.chr_ram_data;
  if (R.mapper == 87 || R.mapper == 140) R.prg_ram_size = 0; // their registers sit at $6000

  if (!pick_board()) {
    const char *name = board_name(R.mapper);
    snprintf(errbuf, errlen, "This game uses a cartridge board (mapper %d%s%s%s) that the SA LINK OS NES core can't play yet. Set Emulator to FCEUmm for this game.",
             R.mapper, name ? ", " : "", name ? name : "", "");
    *err = errbuf;
    return 0;
  }

  free(rom_copy);
  rom_copy = malloc(prg + chr + 1);
  if (!rom_copy) { *err = "Not enough memory for this game."; return 0; }
  memcpy(rom_copy, data + off, prg + chr);
  R.prg = rom_copy;
  R.prg_size = prg;
  R.chr_rom = chr ? rom_copy + prg : NULL;
  R.chr_size = chr;
  if (!R.chr_rom && R.mapper == 34) R.chr_ram_size = 0x2000;
  memset(K.prg_ram, 0, sizeof K.prg_ram);
  memset(K.chr_ram_data, 0, sizeof K.chr_ram_data);
  if (h[6] & 4) memcpy(K.prg_ram + 0x1000, data + 16, 512); // trainer
  (void)dummy_ram;
  return 1;
}

void cart_unload(void) {
  free(rom_copy);
  rom_copy = NULL;
  R.prg = R.chr_rom = NULL;
}
