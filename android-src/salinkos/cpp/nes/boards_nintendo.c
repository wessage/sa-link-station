// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: Nintendo's boards. NROM, the discrete-logic boards (UxROM, CNROM, AxROM, CPROM, BNROM,
// GxROM), MMC1, MMC2, MMC4, MMC3 / MMC6 and the clones built on MMC3, and MMC5.
#include "board.h"

// ---------- discrete logic: one register written anywhere in $8000-$FFFF ----------
static void sync_discrete(void) {
  uint8_t r = M.r[0];
  switch (R.mapper) {
    case 0: set_prg32(0); set_chr8(0); break;
    case 2: set_prg16(0, r); set_prg16(1, -1); set_chr8(0); break;                        // UxROM
    case 3: set_prg32(0); set_chr8(r); break;                                            // CNROM
    case 185: set_prg32(0); if ((r & 0x0f) && r != 0x13) set_chr8(0); else for (int i = 0; i < 8; i++) set_chr1(i, -0x7fffffff); break;
    case 7: set_prg32(r & 15); set_mirror(r & 0x10 ? MIR_B : MIR_A); set_chr8(0); break; // AxROM
    case 13: set_prg32(0); set_chr4(0, 0); set_chr4(1, r & 3); break;                    // CPROM
    case 34:                                                                             // BNROM / NINA-001
      if (R.chr_rom) { set_prg32(r & 1); set_chr4(0, M.r[1] & 15); set_chr4(1, M.r[2] & 15); }
      else { set_prg32(r); set_chr8(0); }
      break;
    case 66: set_prg32((r >> 4) & 3); set_chr8(r & 3); break;                            // GxROM
    case 94: set_prg16(0, (r >> 2) & 7); set_prg16(1, -1); set_chr8(0); break;           // UN1ROM
    case 180: set_prg16(0, 0); set_prg16(1, r & 7); set_chr8(0); break;                  // UNROM (Crazy Climber)
  }
  apply_maps();
}
static void write_discrete(uint16_t a, uint8_t v) {
  if (R.mapper == 34 && R.chr_rom) {
    if (a == 0x7ffd) M.r[0] = v; else if (a == 0x7ffe) M.r[1] = v; else if (a == 0x7fff) M.r[2] = v; else return;
  } else if (a >= 0x8000) M.r[0] = v;
  else return;
  sync_discrete();
}

// ---------- MMC1 (SxROM) ----------
static void sync_mmc1(void) {
  uint8_t ctrl = M.r[0], c0 = M.r[1], c1 = M.r[2], p = M.r[3];
  static const int MIR[4] = { MIR_A, MIR_B, MIR_V, MIR_H };
  set_mirror(MIR[ctrl & 3]);
  int outer = R.prg_size >= 0x80000 ? (c0 & 0x10) : 0; // SUROM / SXROM: 512 KB in two halves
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
static void reset_mmc1(void) { M.r[0] = 0x0c; }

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
  if (l0 != M.latch[0] || l1 != M.latch[1]) sync_mmc24();
}
static void reset_mmc24(void) { M.latch[0] = M.latch[1] = 1; }

// ---------- MMC3 and the boards built on it ----------
// a CHR bank number as the board wires it: some boards answer certain banks from CHR RAM
static int mmc3_chr_bank(int bank) {
  switch (R.mapper) {
    case 119: return (bank & 0x40) ? BANK_RAM | (bank & 7) : bank & 0x3f; // TQROM
    case 74: return (bank == 8 || bank == 9) ? BANK_RAM | (bank & 1) : bank;
    case 191: return (bank & 0x80) ? BANK_RAM | (bank & 1) : bank & 0x7f;
    case 192: return (bank >= 8 && bank <= 11) ? BANK_RAM | (bank & 3) : bank;
    case 194: return bank <= 1 ? BANK_RAM | bank : bank;
    case 195: return bank <= 3 ? BANK_RAM | bank : bank;
    default: return bank;
  }
}
static void sync_mmc3(void) {
  uint8_t sel = M.sel;
  if (sel & 0x40) { set_prg8(0, -2); set_prg8(2, M.r[6]); }
  else { set_prg8(0, M.r[6]); set_prg8(2, -2); }
  set_prg8(1, M.r[7]);
  set_prg8(3, -1);
  int x = (sel & 0x80) ? 4 : 0;
  set_chr1(0 ^ x, mmc3_chr_bank(M.r[0] & 0xfe)); set_chr1(1 ^ x, mmc3_chr_bank(M.r[0] | 1));
  set_chr1(2 ^ x, mmc3_chr_bank(M.r[1] & 0xfe)); set_chr1(3 ^ x, mmc3_chr_bank(M.r[1] | 1));
  for (int i = 0; i < 4; i++) set_chr1((4 + i) ^ x, mmc3_chr_bank(M.r[2 + i]));
  if (R.mapper == 118) { // TxSROM: CHR bank bit 7 picks the nametable
    if (sel & 0x80) for (int i = 0; i < 4; i++) set_nt(i, M.r[2 + i] >> 7);
    else { set_nt(0, M.r[0] >> 7); set_nt(1, M.r[0] >> 7); set_nt(2, M.r[1] >> 7); set_nt(3, M.r[1] >> 7); }
  } else set_mirror(M.r[8] & 1 ? MIR_H : MIR_V);
  apply_maps();
}
static void write_mmc3(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  switch (a & 0xe001) {
    case 0x8000: M.sel = v; sync_mmc3(); break;
    case 0x8001: M.r[M.sel & 7] = v; sync_mmc3(); break;
    case 0xa000: M.r[8] = v; sync_mmc3(); break;
    case 0xa001:
      // MMC6 (StarTropics) uses bits 4-7 for its two halves of RAM; MMC3 games leave bits 4-5 clear
      if (R.submapper == 1 || (v & 0x30)) { M.ram_on = (v & 0xa0) != 0; M.ram_ro = !(v & 0x50); }
      else { M.ram_on = v >> 7; M.ram_ro = (v >> 6) & 1; }
      break;
    case 0xc000: M.irq_latch = v; break;
    case 0xc001: M.irq_counter = 0; M.irq_reload = 1; break;
    case 0xe000: M.irq_on = 0; irq(0); break;
    case 0xe001: M.irq_on = 1; break;
  }
}
static void mmc3_ppu(uint16_t a) { a12_watch(a, mmc3_counter); }
static void reset_mmc3(void) {
  M.r[0] = 0; M.r[1] = 2; M.r[2] = 4; M.r[3] = 5; M.r[4] = 6; M.r[5] = 7; M.r[6] = 0; M.r[7] = 1;
}

// ---------- MMC5 ----------
// registers kept in M.r: 0 $5100 PRG mode, 1 $5101 CHR mode, 2/3 $5102/$5103 RAM protect, 4 $5104 ExRAM mode,
// 5 $5105 nametables, 6/7 $5106/$5107 fill tile and colour, 8 $5113 RAM at $6000, 9-12 $5114-$5117 PRG,
// 13 $5130 upper CHR bits, 14 $5203 IRQ line, 15 $5204 IRQ enable, 16/17 multiplier; CHR banks in M.snd[0..11]
static int mmc5_prg(uint8_t v, int rom_only) {
  return (rom_only || (v & 0x80)) ? (v & 0x7f) : (BANK_RAM | (v & 7));
}
static void mmc5_fill(void) {
  memset(K.fill, M.r[6], 960);
  uint8_t a = M.r[7] & 3;
  memset(K.fill + 960, a | a << 2 | a << 4 | a << 6, 64);
}
static void sync_mmc5(void) {
  // PRG
  K.prg6_rom = 0;
  K.prg6 = M.r[8] & 7;
  uint8_t p0 = M.r[9], p1 = M.r[10], p2 = M.r[11], p3 = M.r[12];
  switch (M.r[0] & 3) {
    case 0: for (int i = 0; i < 4; i++) set_prg8(i, (p3 & 0x7c) + i); break;
    case 1: {
      int lo = mmc5_prg(p1, 0);
      set_prg8(0, (lo & ~1)); set_prg8(1, (lo & ~1) | 1);
      set_prg8(2, (p3 & 0x7e)); set_prg8(3, (p3 & 0x7e) | 1);
      break;
    }
    case 2: {
      int lo = mmc5_prg(p1, 0);
      set_prg8(0, (lo & ~1)); set_prg8(1, (lo & ~1) | 1);
      set_prg8(2, mmc5_prg(p2, 0)); set_prg8(3, p3 & 0x7f);
      break;
    }
    default:
      set_prg8(0, mmc5_prg(p0, 0)); set_prg8(1, mmc5_prg(p1, 0)); set_prg8(2, mmc5_prg(p2, 0)); set_prg8(3, p3 & 0x7f);
  }
  M.ram_ro = !((M.r[2] & 3) == 2 && (M.r[3] & 3) == 1);
  // CHR: set A (sprites, or everything in 8x8 mode) and set B (backgrounds in 8x16 mode)
  int32_t *ca = M.snd, *cb = M.snd + 8;
  switch (M.r[1] & 3) {
    case 0: for (int i = 0; i < 8; i++) { K.chr_spr[i] = ca[7] * 8 + i; K.chr[i] = cb[3] * 8 + i; } break;
    case 1: for (int i = 0; i < 4; i++) { K.chr_spr[i] = ca[3] * 4 + i; K.chr_spr[4 + i] = ca[7] * 4 + i; K.chr[i] = K.chr[4 + i] = cb[3] * 4 + i; } break;
    case 2:
      for (int i = 0; i < 4; i++) { K.chr_spr[i * 2] = ca[i * 2 + 1] * 2; K.chr_spr[i * 2 + 1] = ca[i * 2 + 1] * 2 + 1; }
      for (int i = 0; i < 2; i++) { K.chr[i * 2] = K.chr[4 + i * 2] = cb[i * 2 + 1] * 2; K.chr[i * 2 + 1] = K.chr[5 + i * 2] = cb[i * 2 + 1] * 2 + 1; }
      break;
    default: for (int i = 0; i < 8; i++) { K.chr_spr[i] = ca[i]; K.chr[i] = cb[i & 3]; }
  }
  K.chr_split = 1;
  // nametables
  for (int q = 0; q < 4; q++) {
    int m = (M.r[5] >> (q * 2)) & 3;
    set_nt(q, m == 2 ? NT_EXRAM : m == 3 ? NT_FILL : m);
  }
  R.exattr = (M.r[4] & 3) == 1 ? K.exram : NULL;
  R.ex_upper = M.r[13] & 3;
  apply_maps();
}
// which CHR set the picture chip sees: in 8x16 sprite mode sprites use set A and backgrounds set B;
// otherwise (and for the CPU) the set written last
static void mmc5_phase(int phase) {
  int big = N.ppu.ctrl & 0x20;
  uint8_t **src = (!big || phase == 2) ? (M.last_set ? R.chr_bg : R.chr_spr) : phase == 1 ? R.chr_spr : R.chr_bg;
  memcpy(R.chr_map, src, sizeof R.chr_map);
}
static void mmc5_line(int line, int rendering) {
  if (!rendering || line >= 239) { M.in_frame = 0; return; }
  if (line == -1) { M.in_frame = 1; M.irq_counter = 0; M.pending = 0; irq(0); return; }
  M.irq_counter++;
  if (M.irq_counter == M.r[14] && M.r[14]) { M.pending = 1; if (M.r[15] & 0x80) irq(1); }
}
// its sound: two pulse channels like the console's (no sweep) and a raw 8-bit channel
static const uint8_t DUTY5[4][8] = { { 0, 1, 0, 0, 0, 0, 0, 0 }, { 0, 1, 1, 0, 0, 0, 0, 0 }, { 0, 1, 1, 1, 1, 0, 0, 0 }, { 1, 0, 0, 1, 1, 1, 1, 1 } };
static const uint8_t LEN5[32] = { 10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 14, 12, 26, 14, 12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30 };
// per pulse in M.ext[32 + ch*8]: 0 duty/halt/const/vol, 1 length, 2 step, 3 env start, 4 env div, 5 env decay, 6 enabled
// timers in M.snd[16 + ch], periods M.snd[18 + ch]; frame divider M.snd[20]; PCM M.ext[48]
static float mmc5_audio(void) {
  if (++M.snd[20] >= 7457) { // envelopes and lengths at a fixed 240 Hz
    M.snd[20] = 0;
    for (int ch = 0; ch < 2; ch++) {
      uint8_t *p = M.ext + 32 + ch * 8;
      if (p[3]) { p[3] = 0; p[5] = 15; p[4] = p[0] & 15; }
      else if (p[4]) p[4]--;
      else { p[4] = p[0] & 15; if (p[5]) p[5]--; else if (p[0] & 0x20) p[5] = 15; }
      if (p[1] && !(p[0] & 0x20)) p[1]--;
    }
  }
  int out = 0;
  for (int ch = 0; ch < 2; ch++) {
    uint8_t *p = M.ext + 32 + ch * 8;
    if (N.cpu.cycle & 1) {
      if (M.snd[16 + ch]) M.snd[16 + ch]--;
      else { M.snd[16 + ch] = M.snd[18 + ch]; p[2] = (p[2] + 1) & 7; }
    }
    if (p[1] && p[6] && DUTY5[p[0] >> 6][p[2]]) out += (p[0] & 0x10) ? (p[0] & 15) : p[5];
  }
  return out * 0.0105f + (M.ext[48] - 128) * 0.0012f;
}
static void write_mmc5(uint16_t a, uint8_t v) {
  if (a >= 0x5c00 && a <= 0x5fff) { if ((M.r[4] & 3) != 3) K.exram[a - 0x5c00] = v; return; }
  if (a >= 0x5000 && a <= 0x5015) {
    int ch = (a >> 2) & 1;
    uint8_t *p = M.ext + 32 + ch * 8;
    switch (a) {
      case 0x5000: case 0x5004: p[0] = v; break;
      case 0x5002: case 0x5006: M.snd[18 + ch] = (M.snd[18 + ch] & 0x700) | v; break;
      case 0x5003: case 0x5007: M.snd[18 + ch] = (M.snd[18 + ch] & 0xff) | ((v & 7) << 8); if (p[6]) p[1] = LEN5[v >> 3]; p[2] = 0; p[3] = 1; break;
      case 0x5011: M.ext[48] = v; break;
      case 0x5015: M.ext[32 + 6] = v & 1; M.ext[40 + 6] = (v >> 1) & 1; if (!(v & 1)) M.ext[33] = 0; if (!(v & 2)) M.ext[41] = 0; break;
    }
    return;
  }
  switch (a) {
    case 0x5100: M.r[0] = v; break;
    case 0x5101: M.r[1] = v; break;
    case 0x5102: M.r[2] = v; break;
    case 0x5103: M.r[3] = v; break;
    case 0x5104: M.r[4] = v; break;
    case 0x5105: M.r[5] = v; break;
    case 0x5106: M.r[6] = v; mmc5_fill(); return;
    case 0x5107: M.r[7] = v; mmc5_fill(); return;
    case 0x5113: M.r[8] = v; break;
    case 0x5114: case 0x5115: case 0x5116: case 0x5117: M.r[9 + (a - 0x5114)] = v; break;
    case 0x5130: M.r[13] = v; R.ex_upper = v & 3; return;
    case 0x5203: M.r[14] = v; return;
    case 0x5204: M.r[15] = v; irq(M.pending && (v & 0x80)); return;
    case 0x5205: M.r[16] = v; return;
    case 0x5206: M.r[17] = v; return;
    default:
      if (a >= 0x5120 && a <= 0x512b) { M.snd[a - 0x5120] = v | ((M.r[13] & 3) << 8); M.last_set = a >= 0x5128; break; }
      return;
  }
  sync_mmc5();
}
static int read_mmc5(uint16_t a, uint8_t *v) {
  if (a >= 0x5c00 && a <= 0x5fff) { if ((M.r[4] & 3) < 2) return 0; *v = K.exram[a - 0x5c00]; return 1; }
  switch (a) {
    case 0x5204: *v = (M.pending ? 0x80 : 0) | (M.in_frame ? 0x40 : 0); M.pending = 0; irq(0); return 1;
    case 0x5205: *v = (uint8_t)(M.r[16] * M.r[17]); return 1;
    case 0x5206: *v = (uint8_t)((M.r[16] * M.r[17]) >> 8); return 1;
    case 0x5015: *v = (M.ext[33] ? 1 : 0) | (M.ext[41] ? 2 : 0); return 1;
  }
  return 0;
}
static void reset_mmc5(void) {
  M.r[0] = 3; M.r[1] = 3; M.r[12] = 0xff; M.r[9] = M.r[10] = M.r[11] = 0xff;
  for (int i = 0; i < 12; i++) M.snd[i] = i < 8 ? i : (i - 8);
  mmc5_fill();
}

int board_nintendo(board_t *b) {
  switch (R.mapper) {
    case 0: case 2: case 3: case 7: case 13: case 34: case 66: case 94: case 180: case 185:
      b->write = write_discrete; b->sync = sync_discrete; return 1;
    case 1: case 155: b->write = write_mmc1; b->sync = sync_mmc1; b->reset = reset_mmc1; return 1;
    case 9: case 10: b->write = write_mmc24; b->sync = sync_mmc24; b->ppu_bus = mmc24_ppu; b->reset = reset_mmc24; return 1;
    case 4: case 118: case 119: case 74: case 191: case 192: case 194: case 195:
      b->write = write_mmc3; b->sync = sync_mmc3; b->ppu_bus = mmc3_ppu; b->reset = reset_mmc3; return 1;
    case 5:
      b->write = write_mmc5; b->read = read_mmc5; b->sync = sync_mmc5; b->chr_phase = mmc5_phase; b->line_end = mmc5_line;
      b->audio = mmc5_audio; b->reset = reset_mmc5;
      return 1;
  }
  return 0;
}
