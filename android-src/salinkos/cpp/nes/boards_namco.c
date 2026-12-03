// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: Namco's boards. Namco 163 (with its wavetable sound), 175 and 340; Namco 108 and the
// boards built on it (3433, 3446, 3453, 118 variants).
#include "board.h"

// ---------- Namco 163 / 175 / 340 ----------
// M.r: 0-7 CHR banks, 8-11 nametables, 12-14 PRG ($E000 / $E800 / $F000); M.sel: sound RAM address
static void sync_n163(void) {
  for (int i = 0; i < 8; i++) {
    uint8_t v = M.r[i];
    int ciram_off = R.mapper == 19 && (M.r[13] & (i < 4 ? 0x40 : 0x80));
    if (R.mapper == 19 && v >= 0xe0 && !ciram_off) set_chr1(i, BANK_CIRAM | (v & 1));
    else set_chr1(i, v);
  }
  if (R.mapper == 19) {
    for (int q = 0; q < 4; q++) { uint8_t v = M.r[8 + q]; set_nt(q, v >= 0xe0 ? (v & 1) : (NT_CHR | v)); }
  } else if (R.submapper == 2) { // Namco 340: mirroring from $E000
    static const int MIR[4] = { MIR_A, MIR_V, MIR_B, MIR_H };
    set_mirror(MIR[M.r[12] >> 6]);
  }
  set_prg8(0, M.r[12] & 0x3f); set_prg8(1, M.r[13] & 0x3f); set_prg8(2, M.r[14] & 0x3f); set_prg8(3, -1);
  apply_maps();
}
static void write_n163(uint16_t a, uint8_t v) {
  switch (a & 0xf800) {
    case 0x4800: if (R.mapper == 19) { M.ext[M.sel & 0x7f] = v; if (M.sel & 0x80) M.sel = 0x80 | ((M.sel + 1) & 0x7f); } return;
    case 0x5000: if (R.mapper == 19) { M.irq_counter = (M.irq_counter & 0x7f00) | v; irq(0); } return;
    case 0x5800: if (R.mapper == 19) { M.irq_counter = (M.irq_counter & 0x00ff) | ((v & 0x7f) << 8); M.irq_on = v >> 7; irq(0); } return;
    case 0xf800: M.sel = v; return;
  }
  if (a >= 0x8000 && a < 0xc000) M.r[(a - 0x8000) >> 11] = v;
  else if (a >= 0xc000 && a < 0xe000) M.r[8 + ((a - 0xc000) >> 11)] = v;
  else if (a >= 0xe000 && a < 0xf800) M.r[12 + ((a - 0xe000) >> 11)] = v;
  else return;
  sync_n163();
}
static int read_n163(uint16_t a, uint8_t *v) {
  if (R.mapper != 19) return 0;
  switch (a & 0xf800) {
    case 0x4800: *v = M.ext[M.sel & 0x7f]; if (M.sel & 0x80) M.sel = 0x80 | ((M.sel + 1) & 0x7f); return 1;
    case 0x5000: *v = M.irq_counter & 0xff; return 1;
    case 0x5800: *v = ((M.irq_counter >> 8) & 0x7f) | (M.irq_on ? 0x80 : 0); return 1;
  }
  return 0;
}
static void n163_cpu(void) {
  if (M.irq_on && M.irq_counter < 0x7fff && ++M.irq_counter == 0x7fff) irq(1);
}
// the sound: up to 8 wavetable channels in the chip's 128 bytes of RAM, one updated every 15 CPU cycles
static float n163_audio(void) {
  if (M.r[12] & 0x40) return 0; // sound off
  int count = ((M.ext[0x7f] >> 4) & 7) + 1;
  if (++M.snd[0] >= 15) {
    M.snd[0] = 0;
    int ch = 7 - (M.snd[1] % count);
    M.snd[1] = (M.snd[1] + 1) % count;
    uint8_t *r = M.ext + 0x40 + ch * 8;
    uint32_t freq = r[0] | (r[2] << 8) | ((r[4] & 3) << 16);
    uint32_t phase = r[1] | (r[3] << 8) | (r[5] << 16);
    uint32_t len = 256 - (r[4] & 0xfc);
    phase = (phase + freq) % (len << 16);
    r[1] = phase & 0xff; r[3] = (phase >> 8) & 0xff; r[5] = (phase >> 16) & 0xff;
    uint32_t at = ((phase >> 16) + r[6]) & 0xff;
    int sample = (M.ext[at >> 1] >> ((at & 1) * 4)) & 15;
    M.snd[2 + ch] = (sample - 8) * (r[7] & 15);
  }
  int sum = 0;
  for (int ch = 8 - count; ch < 8; ch++) sum += M.snd[2 + ch];
  return (float)sum / count * 0.0042f;
}

// ---------- Namco 108 and its relatives ----------
// M.r: 0-7 bank registers, M.sel: which one
static void sync_n108(void) {
  set_prg8(0, M.r[6] & 0x0f); set_prg8(1, M.r[7] & 0x0f); set_prg8(2, -2); set_prg8(3, -1);
  switch (R.mapper) {
    case 76: // NAMCOT-3446: four 2 KB banks
      for (int i = 0; i < 4; i++) set_chr2(i, M.r[2 + i]);
      break;
    case 88: case 154: // 3433 / 3453: backgrounds from the first 64 KB, sprites from the second
      set_chr2(0, (M.r[0] & 0x3e) >> 1); set_chr2(1, (M.r[1] & 0x3e) >> 1);
      for (int i = 0; i < 4; i++) set_chr1(4 + i, M.r[2 + i] | 0x40);
      break;
    default:
      set_chr2(0, (M.r[0] & 0x3e) >> 1); set_chr2(1, (M.r[1] & 0x3e) >> 1);
      for (int i = 0; i < 4; i++) set_chr1(4 + i, M.r[2 + i] & 0x3f);
  }
  if (R.mapper == 95) { // Dragon Buster: CHR bank bit 5 picks the nametable
    set_nt(0, (M.r[0] >> 5) & 1); set_nt(1, (M.r[0] >> 5) & 1); set_nt(2, (M.r[1] >> 5) & 1); set_nt(3, (M.r[1] >> 5) & 1);
  } else if (R.mapper == 154) set_mirror(M.r[8] & 0x40 ? MIR_B : MIR_A);
  apply_maps();
}
static void write_n108(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  if (R.mapper == 154) M.r[8] = v;
  else if (a >= 0xa000) return;
  if (a & 1) M.r[M.sel & 7] = v & 0x3f;
  else M.sel = v & 7;
  sync_n108();
}
static void reset_n108(void) { M.r[0] = 0; M.r[1] = 2; M.r[2] = 4; M.r[3] = 5; M.r[4] = 6; M.r[5] = 7; M.r[6] = 0; M.r[7] = 1; }

// ---------- NTDEC 112 (Asder) ----------
static void sync_112(void) {
  set_prg8(0, M.r[0]); set_prg8(1, M.r[1]); set_prg8(2, -2); set_prg8(3, -1);
  set_chr2(0, M.r[2] >> 1); set_chr2(1, M.r[3] >> 1);
  for (int i = 0; i < 4; i++) set_chr1(4 + i, M.r[4 + i]);
  set_mirror(M.r[8] & 1 ? MIR_H : MIR_V);
  apply_maps();
}
static void write_112(uint16_t a, uint8_t v) {
  switch (a & 0xe001) {
    case 0x8000: M.sel = v & 7; return;
    case 0xa000: M.r[M.sel] = v; break;
    case 0xe000: M.r[8] = v; break;
    default: return;
  }
  sync_112();
}

int board_namco(board_t *b) {
  switch (R.mapper) {
    case 19: b->audio = n163_audio; b->cpu_clock = n163_cpu; /* fall through */
    case 210: b->write = write_n163; b->read = read_n163; b->sync = sync_n163; return 1;
    case 206: case 76: case 88: case 95: case 154: b->write = write_n108; b->sync = sync_n108; b->reset = reset_n108; return 1;
    case 112: b->write = write_112; b->sync = sync_112; return 1;
  }
  return 0;
}
