// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: what the cartridge boards share. Each board_*.c file plays the part of a family of
// boards ("mappers"): which pieces of the game's memory the console sees, and the boards' timers and sound.
#ifndef SALINK_BOARD_H
#define SALINK_BOARD_H
#include "nes.h"

#define M N.map
#define K N.cart

static inline void irq(int on) { if (on) N.cpu.irq |= IRQ_MAPPER; else N.cpu.irq &= ~IRQ_MAPPER; }
static inline int ppu_rendering_now(void) {
  return (N.ppu.mask & 0x18) && N.ppu.line < 240;
}

// hooks a board sets up (in cart.c's pick_board)
typedef struct {
  void (*write)(uint16_t a, uint8_t v);
  int (*read)(uint16_t a, uint8_t *v);
  void (*ppu_bus)(uint16_t a);
  void (*cpu_clock)(void);
  void (*sync)(void);
  float (*audio)(void);
  void (*chr_phase)(int phase);
  void (*line_end)(int line, int rendering);
  void (*reset)(void);   // the registers' power-on values
} board_t;

// boards_*.c: fill in the hooks for R.mapper; 0 when the file doesn't have it
int board_nintendo(board_t *b);
int board_konami(board_t *b);
int board_namco(board_t *b);
int board_others(board_t *b);

// a scanline counter clocked by the picture chip's A12 line (MMC3 and boards like it)
void a12_watch(uint16_t a, void (*clock)(void));
void mmc3_counter(void);

#endif
