// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: the cartridge. Reads the iNES / NES 2.0 header, maps the game's memory, and hands the
// board's own behaviour to the board_*.c files.
#include <stdio.h>
#include <stdlib.h>
#include "board.h"

static uint8_t *rom_copy;
static uint8_t open_chr[0x400]; // CHR that a board has switched off reads as $FF
static board_t B;

// ---------- banks ----------
static int wrap(int bank, int count) { if (count <= 0) return 0; bank %= count; return bank < 0 ? bank + count : bank; }

static uint8_t *chr_ptr(int32_t b, int *writable) {
  *writable = 0;
  if (b == -0x7fffffff) return open_chr;
  if (b >= 0 && (b & BANK_CIRAM)) { *writable = 1; return N.ppu.ciram + (b & 3) * 0x400; }
  if ((b >= 0 && (b & BANK_RAM)) || !R.chr_rom) {
    *writable = 1;
    int pages = (int)(R.chr_ram_size / 0x400);
    return K.chr_ram_data + wrap(b & 0xffff, pages ? pages : 1) * 0x400;
  }
  return (uint8_t *)R.chr_rom + wrap(b, (int)(R.chr_size / 0x400)) * 0x400;
}

void apply_maps(void) {
  int prg8 = (int)(R.prg_size / 0x2000), ram8 = (int)(R.prg_ram_size / 0x2000);
  if (ram8 < 1) ram8 = 1;
  R.prg_writable = 0;
  for (int i = 0; i < 4; i++) {
    int32_t b = K.prg[i];
    if (b >= 0 && (b & BANK_RAM) && R.prg_ram_size) { R.prg_map[i] = K.prg_ram + wrap(b & 0xffff, ram8) * 0x2000; R.prg_writable |= 1 << i; }
    else R.prg_map[i] = (uint8_t *)R.prg + wrap(b, prg8) * 0x2000;
  }
  if (K.prg6_rom) R.prg6_map = (uint8_t *)R.prg + wrap(K.prg6, prg8) * 0x2000;
  else if (R.prg_ram_size) R.prg6_map = K.prg_ram + wrap(K.prg6, ram8) * 0x2000;
  else R.prg6_map = NULL;

  R.chr_writable = 0;
  for (int i = 0; i < 8; i++) {
    int w;
    R.chr_bg[i] = chr_ptr(K.chr[i], &w);
    R.chr_writable |= w << i;
    R.chr_spr[i] = K.chr_split ? chr_ptr(K.chr_spr[i], &w) : R.chr_bg[i];
    R.chr_map[i] = R.chr_bg[i];
  }
  R.nt_writable = 0;
  for (int i = 0; i < 4; i++) {
    int32_t n = K.nt[i];
    if ((n & NT_CHR) && R.chr_rom) R.nt_map[i] = (uint8_t *)R.chr_rom + wrap(n & 0xffff, (int)(R.chr_size / 0x400)) * 0x400;
    else if (n & NT_EXRAM) { R.nt_map[i] = K.exram; R.nt_writable |= 1 << i; }
    else if (n & NT_FILL) R.nt_map[i] = K.fill;
    else { R.nt_map[i] = N.ppu.ciram + (n & 3) * 0x400; R.nt_writable |= 1 << i; }
  }
  if (B.chr_phase) B.chr_phase(ppu_rendering_now() ? (N.ppu.dot >= 257 && N.ppu.dot < 321) : 2);
}

void set_prg8(int slot, int bank) { K.prg[slot & 3] = bank; }
void set_prg16(int slot, int bank) { set_prg8(slot * 2, bank * 2); set_prg8(slot * 2 + 1, bank * 2 + 1); }
void set_prg32(int bank) { for (int i = 0; i < 4; i++) set_prg8(i, bank * 4 + i); }
void set_chr1(int slot, int bank) { K.chr[slot & 7] = bank; }
void set_chr2(int slot, int bank) { set_chr1(slot * 2, bank * 2); set_chr1(slot * 2 + 1, bank * 2 + 1); }
void set_chr4(int slot, int bank) { for (int i = 0; i < 4; i++) set_chr1(slot * 4 + i, bank * 4 + i); }
void set_chr8(int bank) { for (int i = 0; i < 8; i++) set_chr1(i, bank * 8 + i); }
void set_nt(int quarter, int page) { K.nt[quarter & 3] = page; }
void set_mirror(int m) {
  static const uint8_t L[5][4] = { { 0, 0, 1, 1 }, { 0, 1, 0, 1 }, { 0, 0, 0, 0 }, { 1, 1, 1, 1 }, { 0, 1, 2, 3 } };
  if (R.four_screen) m = MIR_4;
  K.mirror = (uint8_t)m;
  for (int i = 0; i < 4; i++) K.nt[i] = L[m][i];
}

// ---------- MMC3-style scanline counter ----------
// counts rises of the picture chip's A12 line after it has been low for a while (about 3 CPU cycles)
void a12_watch(uint16_t a, void (*clock)(void)) {
  if (a & 0x1000) {
    if (!M.a12 && N.ppu.clock - M.a12_low_at >= 9) clock();
    M.a12 = 1;
  } else {
    if (M.a12) M.a12_low_at = N.ppu.clock;
    M.a12 = 0;
  }
}
void mmc3_counter(void) {
  if (M.irq_counter == 0 || M.irq_reload) { M.irq_counter = M.irq_latch; M.irq_reload = 0; }
  else M.irq_counter--;
  if (M.irq_counter == 0 && M.irq_on) irq(1);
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
  if (a >= 0x8000) { if ((R.prg_writable >> ((a >> 13) & 3)) & 1 && !M.ram_ro) R.prg_map[(a >> 13) & 3][a & 0x1fff] = v; }
  else if (a >= 0x6000 && R.prg6_map && !K.prg6_rom && M.ram_on && !M.ram_ro) R.prg6_map[a & 0x1fff] = v;
  if (R.write) R.write(a, v);
}

void cart_sync(void) {
  R.exattr = NULL;
  if (R.sync) R.sync(); else apply_maps();
}

void cart_reset(void) {
  memset(&M, 0, sizeof M);
  memset(K.prg, 0, sizeof K.prg);
  memset(K.chr, 0, sizeof K.chr);
  memset(K.chr_spr, 0, sizeof K.chr_spr);
  K.prg6 = 0;
  K.prg6_rom = 0;
  K.chr_split = 0;
  M.ram_on = 1;
  set_prg32(0);
  set_chr8(0);
  set_mirror(R.vertical ? MIR_V : MIR_H);
  if (B.reset) B.reset();
  cart_sync();
}

// ---------- loading ----------
static int pick_board(void) {
  memset(&B, 0, sizeof B);
  if (!board_nintendo(&B) && !board_konami(&B) && !board_namco(&B) && !board_others(&B)) return 0;
  R.write = B.write; R.read = B.read; R.ppu_bus = B.ppu_bus; R.cpu_clock = B.cpu_clock;
  R.sync = B.sync; R.exp_audio = B.audio; R.chr_phase = B.chr_phase; R.line_end = B.line_end;
  return 1;
}

static const char *board_name(int m) {
  switch (m) {
    case 20: return "Famicom Disk System";
    case 105: return "NES-EVENT (Nintendo World Championships)";
    case 157: return "Bandai Datach";
    case 96: return "Oeka Kids";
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
  switch (R.mapper) { // boards whose CHR RAM or PRG RAM the old header can't say
    case 13: R.chr_ram_size = 0x4000; break;
    case 74: case 191: case 192: case 194: case 195: R.chr_ram_size = 0x1000; break;
    case 5: if (!R.nes2) R.prg_ram_size = 0x10000; break; // MMC5 games use up to 64 KB
    case 1: if (!R.nes2 && prg >= 0x80000) R.prg_ram_size = 0x2000; break;
  }
  if (R.prg_ram_size > sizeof K.prg_ram) R.prg_ram_size = sizeof K.prg_ram;
  if (R.prg_ram_size < 0x2000) R.prg_ram_size = 0x2000;
  if (R.chr_ram_size > sizeof K.chr_ram_data) R.chr_ram_size = sizeof K.chr_ram_data;
  R.save_size = 0; // 0: the PRG RAM (boards with an EEPROM set their own)

  free(rom_copy);
  rom_copy = malloc(prg + chr + 1);
  if (!rom_copy) { *err = "Not enough memory for this game."; return 0; }
  memcpy(rom_copy, data + off, prg + chr);
  R.prg = rom_copy;
  R.prg_size = prg;
  R.chr_rom = chr ? rom_copy + prg : NULL;
  R.chr_size = chr;

  if (!pick_board()) {
    const char *name = board_name(R.mapper);
    snprintf(errbuf, errlen, "This game uses a cartridge board (mapper %d%s%s) that the SA LINK OS NES core can't play yet.",
             R.mapper, name ? ", " : "", name ? name : "");
    *err = errbuf;
    return 0;
  }
  memset(K.prg_ram, 0, sizeof K.prg_ram);
  memset(K.chr_ram_data, 0, sizeof K.chr_ram_data);
  memset(open_chr, 0xff, sizeof open_chr);
  if (h[6] & 4) memcpy(K.prg_ram + 0x1000, data + 16, 512); // trainer
  return 1;
}

void cart_unload(void) {
  free(rom_copy);
  rom_copy = NULL;
  R.prg = R.chr_rom = NULL;
}
