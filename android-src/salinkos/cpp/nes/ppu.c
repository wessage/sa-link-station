// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: the picture chip (2C02 / 2C07), one dot at a time: background fetches into shift
// registers, sprites found for the next line, and the same memory reads the console makes, so boards
// that watch the picture chip's address lines (MMC3 scanline counters, MMC2 latches) see them.
#include <math.h>
#include "nes.h"

#define P N.ppu

void ppu_power(void) {
  memset(&P, 0, sizeof P);
  P.line = 0;
  P.dot = 0;
  // the palette the chip usually wakes up with
  static const uint8_t boot[32] = { 0x09, 0x01, 0x00, 0x01, 0x00, 0x02, 0x02, 0x0d, 0x08, 0x10, 0x08, 0x24, 0x00, 0x00, 0x04, 0x2c,
                                    0x09, 0x01, 0x34, 0x03, 0x00, 0x04, 0x00, 0x14, 0x08, 0x3a, 0x00, 0x02, 0x00, 0x20, 0x2c, 0x08 };
  memcpy(P.pal, boot, 32);
}

static void bus_decay(void);
static inline void update_nmi(void) { P.nmi_out = (P.status & 0x80) && (P.ctrl & 0x80); }
static inline int rendering(void) { return P.mask & 0x18; }
static inline uint8_t pal_index(uint16_t a) { a &= 0x1f; if (a >= 0x10 && !(a & 3)) a -= 0x10; return (uint8_t)a; }

// ---------- scrolling ----------
static inline void inc_x(void) {
  if ((P.v & 0x1f) == 31) { P.v &= ~0x1f; P.v ^= 0x400; }
  else P.v++;
}
static inline void inc_y(void) {
  if ((P.v & 0x7000) != 0x7000) { P.v += 0x1000; return; }
  P.v &= ~0x7000;
  int y = (P.v & 0x3e0) >> 5;
  if (y == 29) { y = 0; P.v ^= 0x800; }
  else if (y == 31) y = 0;
  else y++;
  P.v = (P.v & ~0x3e0) | (y << 5);
}

// ---------- sprites: found at dot 257, their patterns fetched at 257-320, drawn into the next line ----------
static void sprite_eval(void) {
  int h = (P.ctrl & 0x20) ? 16 : 8, n = 0, limit = R.sprite_limit ? 8 : 64;
  P.spr_count = 0;
  if (P.line < 0 || P.line >= 239) return; // nothing shows on line 0, and line 240 isn't drawn
  for (int i = 0; i < 64; i++) {
    int row = P.line - P.oam[i * 4];
    if (row < 0 || row >= h) continue;
    if (n >= limit) break;
    uint8_t tile = P.oam[i * 4 + 1], at = P.oam[i * 4 + 2];
    if (at & 0x80) row = h - 1 - row;
    uint16_t addr = h == 16 ? (uint16_t)(((tile & 1) << 12) | ((tile & 0xfe) << 4) | ((row & 8) << 1) | (row & 7))
                            : (uint16_t)(((P.ctrl & 0x08) << 9) | (tile << 4) | row);
    P.spr_addr[n] = addr;
    P.spr_at[n] = at;
    P.spr_x[n] = P.oam[i * 4 + 3];
    P.spr_zero[n] = i == 0;
    n++;
  }
  P.spr_count = (uint8_t)n;
}

// Sprite overflow, worked out at dot 65 the way the chip's search goes: 2 dots per sprite, 8 for each of
// the first 8 found on the line. After 8 it has a bug: the byte it checks as "Y" moves along by one for
// every sprite that misses (Y, then tile, then attributes, then X), so the flag is set when one of those
// bytes happens to fall on the line, and can be missed when 9 real sprites are there.
static void overflow_find(void) {
  int h = (P.ctrl & 0x20) ? 16 : 8, found = 0, m = 0, t = 65;
  P.ovf_dot = 0;
  for (int n = 0; n < 64 && t < 256; n++) {
    int row = P.line - P.oam[n * 4 + (found < 8 ? 0 : m)];
    int in = row >= 0 && row < h;
    if (found < 8) { if (in) { found++; t += 8; } else t += 2; }
    else if (in) { P.ovf_dot = (uint8_t)(t + 1 - 64); return; }
    else { m = (m + 1) & 3; t += 2; }
  }
}

static void sprite_fetch(int dot) {
  int slot = (dot - 257) >> 3, sub = (dot - 257) & 7;
  if (sub != 4 && sub != 6) return;
  uint16_t addr;
  int real = slot < P.spr_count;
  if (real) addr = P.spr_addr[slot];
  else addr = (P.ctrl & 0x20) ? 0x1ff0 : (uint16_t)(((P.ctrl & 0x08) << 9) | 0xff0); // empty slots fetch tile $FF
  if (sub == 4) { uint8_t v = ppu_mem(addr); if (real) P.spr_lo[slot] = v; }
  else { uint8_t v = ppu_mem(addr + 8); if (real) P.spr_hi[slot] = v; }
}

static inline uint8_t flip(uint8_t b) {
  b = (b & 0xf0) >> 4 | (b & 0x0f) << 4;
  b = (b & 0xcc) >> 2 | (b & 0x33) << 2;
  return (b & 0xaa) >> 1 | (b & 0x55) << 1;
}

static void sprite_line(void) {
  memset(P.line_spr, 0, sizeof P.line_spr);
  // with the 8-sprite limit off, the extra sprites are read straight from memory
  for (int i = 8; i < P.spr_count; i++) {
    uint16_t a = P.spr_addr[i];
    P.spr_lo[i] = R.chr_map[a >> 10][a & 0x3ff];
    P.spr_hi[i] = R.chr_map[(a + 8) >> 10][(a + 8) & 0x3ff];
  }
  // lower priority first, so the first sprite's pixels end up on top
  for (int i = P.spr_count - 1; i >= 0; i--) {
    uint8_t lo = P.spr_lo[i], hi = P.spr_hi[i], at = P.spr_at[i];
    if (at & 0x40) { lo = flip(lo); hi = flip(hi); }
    uint8_t tag = 0x80 | (P.spr_zero[i] ? 0x40 : 0) | ((at & 0x20) ? 0x20 : 0) | ((at & 3) << 2);
    for (int b = 0; b < 8; b++) {
      int x = P.spr_x[i] + b;
      if (x > 255) break;
      int c = ((lo >> (7 - b)) & 1) | (((hi >> (7 - b)) & 1) << 1);
      if (c) P.line_spr[x] = tag | c;
    }
  }
}

// ---------- background ----------
static inline void load_shifters(void) {
  P.bg_lo = (P.bg_lo & 0xff00) | P.plo;
  P.bg_hi = (P.bg_hi & 0xff00) | P.phi;
  P.at_lo = (P.at_lo & 0xff00) | ((P.at & 1) ? 0xff : 0);
  P.at_hi = (P.at_hi & 0xff00) | ((P.at & 2) ? 0xff : 0);
}

// MMC5 extended attributes: each tile's ExRAM byte picks its own 4 KB of CHR and its palette
static inline uint8_t ex_pattern(int hi) {
  const uint8_t *chr = R.chr_rom ? R.chr_rom : N.cart.chr_ram_data;
  uint32_t size = R.chr_rom ? R.chr_size : R.chr_ram_size;
  uint32_t bank = (P.exb & 0x3f) | (R.ex_upper << 6);
  return size ? chr[(bank * 4096 + P.nt * 16 + ((P.v >> 12) & 7) + (hi ? 8 : 0)) % size] : 0;
}

static inline void fetch(int dot) {
  P.bg_lo <<= 1; P.bg_hi <<= 1; P.at_lo <<= 1; P.at_hi <<= 1;
  switch ((dot - 1) & 7) {
    case 0:
      load_shifters();
      P.nt = ppu_mem(0x2000 | (P.v & 0x0fff));
      if (R.exattr) P.exb = R.exattr[P.v & 0x3ff];
      break;
    case 2: {
      uint8_t a = ppu_mem(0x23c0 | (P.v & 0x0c00) | ((P.v >> 4) & 0x38) | ((P.v >> 2) & 0x07));
      P.at = R.exattr ? P.exb >> 6 : (a >> (((P.v >> 4) & 4) | (P.v & 2))) & 3;
      break;
    }
    case 4: P.plo = R.exattr ? ex_pattern(0) : ppu_mem(((P.ctrl & 0x10) << 8) | (P.nt << 4) | ((P.v >> 12) & 7)); break;
    case 6: P.phi = R.exattr ? ex_pattern(1) : ppu_mem(((P.ctrl & 0x10) << 8) | (P.nt << 4) | ((P.v >> 12) & 7) | 8); break;
    case 7: if (P.ren & 2) inc_x(); break;
  }
}

static inline void pixel(int x) {
  uint8_t bg = 0, s = 0, c;
  if ((P.mask & 0x08) && (x >= 8 || (P.mask & 0x02))) {
    int bit = 15 - P.x;
    bg = ((P.bg_lo >> bit) & 1) | (((P.bg_hi >> bit) & 1) << 1);
    if (bg) bg |= (((P.at_lo >> bit) & 1) | (((P.at_hi >> bit) & 1) << 1)) << 2;
  }
  if ((P.mask & 0x10) && (x >= 8 || (P.mask & 0x04))) s = P.line_spr[x];
  if (s) {
    if ((s & 0x40) && bg && x != 255) P.status |= 0x40; // sprite 0 hit
    c = (bg && (s & 0x20)) ? bg : (uint8_t)(0x10 | (s & 0x0f));
  } else c = bg;
  uint8_t color;
  if (!rendering() && (P.v & 0x3f00) == 0x3f00) color = P.pal[pal_index(P.v)]; // the palette entry the address points at
  else color = P.pal[c];
  if (P.mask & 1) color &= 0x30;
  R.fb[P.line * 256 + x] = R.lut[color | ((P.mask & 0xe0) << 1)];
}

// ---------- one dot ----------
static void ppu_dot(void) {
  P.clock++;
  int last = N.region == REGION_PAL ? 310 : 260;
  if (++P.dot > 340) {
    P.dot = 0;
    if (++P.line > last) { P.line = -1; P.odd ^= 1; P.frame++; }
  }
  // on odd frames with rendering on, the NTSC chip skips the pre-render line's last dot (decided at dot 338)
  if (P.line == -1 && P.dot == 338) P.skip = P.odd && rendering() && N.region == REGION_NTSC;
  else if (P.line == -1 && P.dot == 340 && P.skip) { P.dot = 0; P.line = 0; }

  // A $2001 write that turns rendering on or off reaches the chip's fetches a dot later, and its scroll
  // counters a dot after that. Battletoads turns rendering on around dot 255 and needs the dot-256 line
  // step not to happen yet, or its sprite 0 hit never comes and the game waits forever.
  int dot = P.dot, line = P.line, scroll = P.ren & 2;
  if (line < 240) {
    if (P.ren & 1) {
      if (R.chr_phase && (dot == 257 || dot == 321)) R.chr_phase(dot == 257); // MMC5: sprite and background CHR sets
      if ((dot >= 2 && dot <= 257) || (dot >= 321 && dot <= 337)) fetch(dot);
      if (line >= 0) {
        if (dot == 65) overflow_find();
        else if (P.ovf_dot && dot == P.ovf_dot + 64) { P.status |= 0x20; P.ovf_dot = 0; }
      }
      if (dot == 256) { if (scroll) inc_y(); }
      else if (dot == 257) { if (scroll) P.v = (P.v & ~0x41f) | (P.t & 0x41f); sprite_eval(); }
      if (dot >= 257 && dot <= 320) { P.oam_addr = 0; sprite_fetch(dot); if (dot == 320) sprite_line(); }
      if (line == -1 && dot >= 280 && dot <= 304 && scroll) P.v = (P.v & ~0x7be0) | (P.t & 0x7be0);
    } else if (dot == 320) {
      memset(P.line_spr, 0, sizeof P.line_spr);
    }
    if (dot == 257) P.ovf_dot = 0; // a search cut short by rendering going off doesn't carry over
    if (line >= 0 && dot >= 1 && dot <= 256) pixel(dot - 1);
    if (dot == 337 && R.line_end) R.line_end(line, rendering());
  }
  if (dot == 1) {
    if (line == 240 && R.line_end) R.line_end(240, 0);
    if (line == 240 && R.chr_phase) R.chr_phase(2);
    if (line == 241) {
      bus_decay();
      if (!P.no_vbl) P.status |= 0x80;
      P.no_vbl = 0;
      P.frame_done = 1;
      update_nmi();
    } else if (line == -1) {
      P.status &= 0x1f;
      update_nmi();
    }
  }
  P.ren = (uint8_t)(((P.ren & 1) << 1) | (rendering() ? 1 : 0));
}

void ppu_run_to(uint64_t m) {
  int d = N.region == REGION_PAL ? 5 : 4;
  while (P.master + d <= m) { P.master += d; ppu_dot(); }
}

// ---------- registers ----------
// After a $2007 access the address moves on by 1 or 32; while the chip is drawing (pre-render line and
// visible lines, rendering on) it instead gets the drawing steps: next tile across and next line down.
static inline void vram_step(void) {
  if (P.line < 240 && (P.ren & 1)) { inc_x(); inc_y(); }
  else P.v = (P.v + ((P.ctrl & 4) ? 32 : 1)) & 0x7fff;
}

static void vram_write(uint16_t a, uint8_t v) {
  a &= 0x3fff;
  if (a < 0x2000) { if (R.chr_writable & (1 << (a >> 10))) R.chr_map[a >> 10][a & 0x3ff] = v; }
  else if (a < 0x3f00) { if (R.nt_writable & (1 << ((a >> 10) & 3))) R.nt_map[(a >> 10) & 3][a & 0x3ff] = v; }
  else P.pal[pal_index(a)] = v & 0x3f;
}

// The chip's data lines keep the last value driven on them for a while ("open bus"): reading a write-only
// register gives it back, as do the bits a register doesn't drive. A bit not driven high for about
// 600 ms fades to 0.
static void bus_drive(uint8_t mask, uint8_t v) {
  P.bus = (uint8_t)((P.bus & ~mask) | (v & mask));
  for (int i = 0; i < 8; i++) if (mask & (1 << i)) N.ext.bus_stamp[i] = (uint8_t)P.frame;
}
static void bus_decay(void) {
  for (int i = 0; i < 8; i++) if ((P.bus & (1 << i)) && (uint8_t)(P.frame - N.ext.bus_stamp[i]) > 36) P.bus &= (uint8_t)~(1 << i);
}

uint8_t ppu_reg_read(uint16_t a) {
  uint8_t v, driven = 0xff;
  switch (a & 7) {
    case 2:
      driven = 0xe0;
      v = P.status & 0xe0;
      P.status &= 0x7f;
      P.w = 0;
      if (P.line == 241 && P.dot == 0) P.no_vbl = 1; // read just before the flag goes up
      update_nmi();
      break;
    case 4:
      v = P.oam[P.oam_addr];
      if ((P.oam_addr & 3) == 2) v &= 0xe3;
      break;
    case 7: {
      // a second read on the very next CPU cycle comes too soon for the chip: it gives back the last value
      // and doesn't move the address on
      if (N.cpu.cycle == N.ext.data_read + 1) return P.bus;
      N.ext.data_read = N.cpu.cycle;
      uint16_t addr = P.v & 0x3fff;
      if (addr < 0x3f00) { v = P.buf; P.buf = ppu_mem(addr); }
      else { v = P.pal[pal_index(addr)] & ((P.mask & 1) ? 0x30 : 0x3f); driven = 0x3f; P.buf = ppu_mem(addr - 0x1000); }
      vram_step();
      if (R.ppu_bus) R.ppu_bus(P.v & 0x3fff);
      break;
    }
    default: return P.bus;
  }
  bus_drive(driven, v);
  return P.bus;
}

void ppu_reg_write(uint16_t a, uint8_t v) {
  bus_drive(0xff, v);
  switch (a & 7) {
    case 0: P.ctrl = v; P.t = (P.t & 0xf3ff) | ((v & 3) << 10); update_nmi(); break;
    case 1: P.mask = v; break;
    case 3: P.oam_addr = v; break;
    case 4: P.oam[P.oam_addr++] = v; break;
    case 5:
      if (!P.w) { P.t = (P.t & ~0x1f) | (v >> 3); P.x = v & 7; }
      else P.t = (P.t & ~0x73e0) | ((v & 7) << 12) | ((v & 0xf8) << 2);
      P.w ^= 1;
      break;
    case 6:
      if (!P.w) P.t = (P.t & 0xff) | ((v & 0x3f) << 8);
      else { P.t = (P.t & 0xff00) | v; P.v = P.t; if (R.ppu_bus) R.ppu_bus(P.v & 0x3fff); }
      P.w ^= 1;
      break;
    case 7:
      vram_write(P.v, v);
      vram_step();
      if (R.ppu_bus) R.ppu_bus(P.v & 0x3fff);
      break;
  }
}

void ppu_oam_write(uint8_t v) { P.oam[P.oam_addr++] = v; }

// ---------- colours: worked out from the console's video signal ----------
// Each colour is a square wave between two voltages, at one of 12 phases of the colour carrier; it is
// decoded the way a TV does (YIQ), with the colour-emphasis bits darkening their part of the wave.
void palette_make(int pal_like) {
  (void)pal_like;
  static const float lo[4] = { 0.228f, 0.312f, 0.552f, 0.880f }, hi[4] = { 0.616f, 0.840f, 1.100f, 1.100f };
  const float black = 0.312f, white = 1.100f;
  for (int e = 0; e < 8; e++) {
    for (int i = 0; i < 64; i++) {
      int c = i & 15, l = (i >> 4) & 3;
      double y = 0, q = 0, ii = 0;
      for (int p = 0; p < 12; p++) {
        float v;
        if (c >= 14) v = black;
        else if (c == 0) v = hi[l];
        else if (c == 13) v = lo[l];
        else v = ((c + p) % 12) < 6 ? hi[l] : lo[l];
        if (c < 14) {
          int att = ((e & 1) && ((p + 0) % 12) < 6) || ((e & 2) && ((p + 4) % 12) < 6) || ((e & 4) && ((p + 8) % 12) < 6);
          if (att) v *= 0.746f;
        }
        double s = (v - black) / (white - black);
        double ang = M_PI * (p - 0.5) / 6.0 + 144.0 * M_PI / 180.0; // where the colour burst puts hue 0
        y += s;
        ii += s * cos(ang);
        q += s * sin(ang);
      }
      y /= 12; ii /= 12; q /= 12;
      const double sat = 1.6;
      ii *= sat; q *= sat;
      double rgb[3] = { y + 0.956 * ii + 0.621 * q, y - 0.272 * ii - 0.647 * q, y - 1.106 * ii + 1.703 * q };
      int out[3];
      for (int k = 0; k < 3; k++) {
        double x = rgb[k] < 0 ? 0 : rgb[k] > 1 ? 1 : rgb[k];
        out[k] = (int)(x * 255 + 0.5);
      }
      R.lut[e << 6 | i] = (uint16_t)(((out[0] >> 3) << 11) | ((out[1] >> 2) << 5) | (out[2] >> 3));
    }
  }
}
