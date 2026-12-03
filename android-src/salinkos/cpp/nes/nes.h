// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: the NES core written for SA LINK STATION. Everything the console does lives in one
// plain struct (N), so a save state is a copy of it; pointers into the game's memory live apart (R) and
// are rebuilt from N's bank numbers.
#ifndef SALINK_NES_H
#define SALINK_NES_H
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

enum { REGION_NTSC, REGION_PAL };
enum { MIR_H, MIR_V, MIR_A, MIR_B, MIR_4 }; // horizontal, vertical, one screen (first/second), four screens

#define IRQ_FRAME 1
#define IRQ_DMC 2
#define IRQ_MAPPER 4

typedef struct {
  uint16_t pc;
  uint8_t a, x, y, s, p;
  uint8_t bus;                       // last value on the data bus (open bus)
  uint8_t need_nmi, prev_need_nmi, prev_nmi_out, run_irq, prev_run_irq;
  uint8_t irq;                       // IRQ_* lines held low
  uint8_t jammed;
  uint8_t oam_dma, dmc_dma;          // DMA waiting for the CPU's next read
  uint8_t oam_page;
  uint8_t pad[2];
  uint64_t cycle;                    // CPU cycles since power on
  uint64_t master;                   // master clock (NTSC 12 / PAL 16 per CPU cycle)
  uint8_t ram[0x800];
} cpu_t;

typedef struct {
  uint8_t ctrl, mask, status, oam_addr;
  uint8_t x, w, buf, bus;            // fine X, write toggle, $2007 read buffer, PPU open bus
  uint16_t v, t;
  int16_t line;                      // -1 (pre-render) .. 239 visible, 240.. vblank
  uint16_t dot;                      // last dot done, 0..340
  uint8_t odd, nmi_out, frame_done, spr_count;
  uint8_t no_vbl, skip, exb, ren;    // no_vbl: $2002 read just before vblank; exb: MMC5 extended attribute of the tile being fetched;
                                     // ren: rendering as the chip acts on it, behind $2001 (bit 0: 1 dot, fetches; bit 1: 2 dots, scrolling)
  uint8_t nt, at, plo, phi;          // background fetch latches
  uint16_t bg_lo, bg_hi, at_lo, at_hi;
  uint8_t ovf_dot, spare[3];          // ovf_dot: dot - 64 at which this line sets sprite overflow (0: it doesn't)
  uint64_t master;                   // master clock the PPU has run to
  uint64_t clock;                    // dots since power on
  uint64_t frame;
  uint16_t spr_addr[64];             // pattern addresses of this line's sprites
  uint8_t spr_x[64], spr_at[64], spr_lo[64], spr_hi[64], spr_zero[64];
  uint8_t line_spr[256];             // sprite pixels for the line being drawn: bit 7 = there, 6 = sprite 0, 5 = behind, 0-3 = colour
  uint8_t oam[256];
  uint8_t pal[32];
  uint8_t ciram[0x1000];             // nametables (2 KB on the console, 4 KB for four-screen boards)
} ppu_t;

typedef struct {
  uint8_t on, duty, step, len_halt, const_vol, vol;
  uint8_t env_start, env_div, env_decay;
  uint8_t sweep_on, sweep_div, sweep_period, sweep_neg, sweep_shift, sweep_reload;
  uint16_t period, timer;
  uint8_t len, pad;
} pulse_t;

typedef struct {
  uint8_t on, len, control, lin_reload, lin, lin_flag, step, pad;
  uint16_t period, timer;
} tri_t;

typedef struct {
  uint8_t on, len, len_halt, const_vol, vol, env_start, env_div, env_decay, mode, rate;
  uint16_t sr, timer;
} noise_t;

typedef struct {
  uint8_t irq_on, loop, rate, level, buf, buf_full, sr, bits, silent, start_delay;
  uint16_t addr, start, cur, len, left, timer;
} dmc_t;

typedef struct {
  pulse_t p[2];
  tri_t t;
  noise_t n;
  dmc_t d;
  uint8_t mode5, irq_inhibit, frame_irq, dmc_irq;
  int32_t frame_cycle;               // CPU cycles into the frame sequence
  int32_t reset_delay;               // $4017 write takes effect after 3-4 cycles
  uint8_t pending_4017, odd, pad[2];
  uint8_t reload_val[4], reload_on[4], halt_new[4]; // length writes land after this cycle's clock
} apu_t;

// expansion sound on the cartridge (Konami VRC6)
typedef struct {
  uint8_t vol[2], duty[2], mode[2], on[3], step[2], rate, acc, saw_step, halt, shift, pad;
  uint16_t period[3], timer[3];
} vrc6_t;

typedef struct {
  uint8_t r[64];                     // the board's registers (their meaning depends on the board)
  uint8_t latch[2], shift, count, sel, ram_on, ram_ro, a12;
  int32_t irq_counter, irq_latch, irq_prescaler;
  uint8_t irq_on, irq_reload, irq_mode, irq_after_ack;
  uint8_t in_frame, pending, toggle, last_set;
  uint64_t a12_low_at, last_write;
  vrc6_t vrc6;
  uint8_t ext[256];                  // board memory: Namco 163 sound RAM, sound chip registers, EEPROM state
  int32_t snd[32];                   // board sound state (timers, phases, outputs)
} mapper_t;

// banks: 8 KB PRG and 1 KB CHR units; flags say where a bank comes from
#define BANK_RAM 0x10000     // PRG / CHR: from RAM rather than ROM
#define BANK_CIRAM 0x20000   // CHR: one of the console's nametable pages
#define NT_CHR 0x10000       // nametable: a 1 KB page of CHR ROM
#define NT_EXRAM 0x20000     // nametable: the board's extra RAM (MMC5)
#define NT_FILL 0x40000      // nametable: MMC5 fill mode

typedef struct {
  int32_t prg[4];                    // 8 KB at $8000, $A000, $C000, $E000
  int32_t prg6;                      // 8 KB at $6000 (PRG RAM unless prg6_rom)
  int32_t chr[8];                    // 1 KB CHR banks (backgrounds, and everything on most boards)
  int32_t chr_spr[8];                // MMC5: the sprite set
  int32_t nt[4];                     // what each 1 KB nametable quarter shows
  uint8_t prg6_rom, prg_ram_slots, chr_split, mirror; // prg_ram_slots: bit n = slot n is writable RAM
  uint8_t prg_ram[0x10000];
  uint8_t chr_ram_data[0x8000];
  uint8_t exram[0x400];
  uint8_t fill[0x400];
} cart_t;

typedef struct {
  uint32_t magic, version;
  cpu_t cpu;
  ppu_t ppu;
  apu_t apu;
  mapper_t map;
  cart_t cart;
  uint8_t pads[2], strobe, region;   // controller shift registers, strobe, region
  uint32_t pad_state[2];
  // added after the first version 2 states: older states load with all of this zeroed
  struct {
    uint64_t pad_read[2];            // CPU cycle of the last $4016 / $4017 read
    uint64_t data_read;              // CPU cycle of the last $2007 read that counted
    uint8_t bus_stamp[8];            // frame (low 8 bits) each bit of the PPU's open-bus value was last driven
    uint8_t spare[32];
  } ext;
} nes_t;

// what isn't saved: the game, pointers into memory, the picture and sound being made
typedef struct {
  const uint8_t *prg; uint32_t prg_size;
  const uint8_t *chr_rom; uint32_t chr_size;     // chr_rom NULL: CHR RAM
  uint32_t prg_ram_size, chr_ram_size, save_size; // save_size: battery memory when not the PRG RAM (EEPROMs)
  int mapper, submapper, battery, four_screen, vertical, nes2;
  uint8_t *prg_map[4];
  uint8_t *prg6_map;
  uint8_t *chr_map[8];                           // what the picture chip sees now
  uint8_t *chr_bg[8], *chr_spr[8];               // MMC5: background and sprite sets
  uint8_t chr_writable, nt_writable, prg_writable;
  uint8_t *nt_map[4];
  uint8_t *exattr;                               // MMC5 extended attributes: ExRAM, when on
  uint32_t ex_upper;                             // MMC5: upper CHR bank bits for them
  void (*chr_phase)(int phase);                  // MMC5: 0 backgrounds, 1 sprites, 2 CPU access
  void (*line_end)(int line, int rendering);     // dot 337 of each line before 240 (MMC5 scanline IRQ)
  // mapper hooks
  void (*write)(uint16_t a, uint8_t v);          // $4020-$FFFF
  int (*read)(uint16_t a, uint8_t *v);           // $4020-$7FFF: 1 when the board answers
  void (*ppu_bus)(uint16_t a);                   // every pattern fetch, after the read
  void (*cpu_clock)(void);                       // every CPU cycle
  void (*sync)(void);                            // rebuild the maps from the registers (after loading a state)
  float (*exp_audio)(void);                      // expansion sound, per CPU cycle
  int sprite_limit;
  // picture
  uint16_t fb[256 * 240];
  uint16_t lut[512];
  // sound: one value per CPU cycle, averaged down to the output rate
  double sample_rate, cpu_rate, phase, acc;
  int acc_n;
  float hp1_x, hp1_y, hp2_x, hp2_y, lp_y;
  int16_t audio[4096 * 2];
  int audio_n;
  uint32_t input[2];
} nes_rt;

extern nes_t N;
extern nes_rt R;

// cpu.c
void cpu_power(void);
void cpu_reset(void);
void cpu_step(void);
uint8_t cpu_peek(uint16_t a);
// ppu.c
void ppu_power(void);
void ppu_run_to(uint64_t master);
uint8_t ppu_reg_read(uint16_t a);
void ppu_reg_write(uint16_t a, uint8_t v);
void ppu_oam_write(uint8_t v);
void palette_make(int pal_like);
// apu.c
void apu_power(void);
void apu_reset(void);
void apu_clock(void);
uint8_t apu_read_status(void);
void apu_write(uint16_t a, uint8_t v);
void apu_dmc_fill(uint8_t v);
// cart.c
int cart_load(const uint8_t *data, size_t size, const char **err, char *errbuf, size_t errlen);
void cart_unload(void);
void cart_reset(void);
void cart_sync(void);
uint8_t cart_read(uint16_t a, uint8_t bus);
void cart_write(uint16_t a, uint8_t v);
void set_prg8(int slot, int bank);
void set_prg16(int slot, int bank);
void set_prg32(int bank);
void set_chr1(int slot, int bank);
void set_chr2(int slot, int bank);
void set_chr4(int slot, int bank);
void set_chr8(int bank);
void set_mirror(int m);
void set_nt(int quarter, int page);
void apply_maps(void);

// reading the PPU's own address space
static inline uint8_t ppu_mem(uint16_t a) {
  a &= 0x3fff;
  if (a < 0x2000) {
    uint8_t v = R.chr_map[a >> 10][a & 0x3ff];
    if (R.ppu_bus) R.ppu_bus(a);
    return v;
  }
  return R.nt_map[(a >> 10) & 3][a & 0x3ff];
}

#endif
