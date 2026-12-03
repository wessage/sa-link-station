// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: Konami's VRC boards. VRC1, VRC2 / VRC4, VRC3, VRC6 (with its sound) and VRC7.
#include "board.h"

static const int MIR4[4] = { MIR_V, MIR_H, MIR_A, MIR_B };

// which two address lines carry the register number differs from board to board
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

// the VRC IRQ (VRC4, VRC6, VRC7): counts scanlines (341 dots) or CPU cycles up to $FF
static void vrc_tick(void) {
  if (M.irq_counter == 0xff) { M.irq_counter = M.irq_latch; irq(1); }
  else M.irq_counter++;
}
static void vrc_cpu(void) {
  if (!M.irq_on) return;
  if (M.irq_mode) vrc_tick();
  else if ((M.irq_prescaler -= 3) <= 0) { M.irq_prescaler += 341; vrc_tick(); }
}
static void vrc_irq_write(int reg, uint8_t v) {
  switch (reg) {
    case 0: M.irq_latch = v; break;
    case 1:
      M.irq_after_ack = v & 1; M.irq_on = (v >> 1) & 1; M.irq_mode = (v >> 2) & 1;
      if (M.irq_on) { M.irq_counter = M.irq_latch; M.irq_prescaler = 341; }
      irq(0);
      break;
    case 2: M.irq_on = M.irq_after_ack; irq(0); break;
  }
}

// ---------- VRC2 / VRC4 ----------
static void sync_vrc24(void) {
  if (M.r[3] & 2) { set_prg8(0, -2); set_prg8(2, M.r[0]); }
  else { set_prg8(0, M.r[0]); set_prg8(2, -2); }
  set_prg8(1, M.r[1]);
  set_prg8(3, -1);
  for (int n = 0; n < 8; n++) {
    int bank = M.r[8 + n] | (M.r[16 + n] << 4);
    set_chr1(n, R.mapper == 22 ? bank >> 1 : bank);
  }
  set_mirror(R.mapper == 22 ? (M.r[2] & 1 ? MIR_H : MIR_V) : MIR4[M.r[2] & 3]);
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
static void reset_vrc24(void) { M.r[1] = 1; }

// ---------- VRC1 ----------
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

// ---------- VRC3 (Salamander) ----------
static void sync_vrc3(void) { set_prg16(0, M.r[0] & 7); set_prg16(1, -1); set_chr8(0); apply_maps(); }
static void write_vrc3(uint16_t a, uint8_t v) {
  switch (a & 0xf000) {
    case 0x8000: case 0x9000: case 0xa000: case 0xb000: {
      int sh = ((a >> 12) - 8) * 4;
      M.irq_latch = (M.irq_latch & ~(0xf << sh)) | ((v & 15) << sh);
      return;
    }
    case 0xc000:
      M.irq_after_ack = v & 1; M.irq_on = (v >> 1) & 1; M.irq_mode = (v >> 2) & 1;
      if (M.irq_on) M.irq_counter = M.irq_latch;
      irq(0);
      return;
    case 0xd000: M.irq_on = M.irq_after_ack; irq(0); return;
    case 0xf000: M.r[0] = v; sync_vrc3(); return;
  }
}
static void vrc3_cpu(void) {
  if (!M.irq_on) return;
  if (M.irq_mode) { // 8-bit
    int lo = (M.irq_counter & 0xff) + 1;
    if (lo > 0xff) { M.irq_counter = (M.irq_counter & 0xff00) | (M.irq_latch & 0xff); irq(1); }
    else M.irq_counter = (M.irq_counter & 0xff00) | lo;
  } else if (++M.irq_counter > 0xffff) { M.irq_counter = M.irq_latch; irq(1); }
}

// ---------- VRC6 ----------
static void sync_vrc6(void) {
  set_prg16(0, M.r[0] & 15);
  set_prg8(2, M.r[2] & 0x1f);
  set_prg8(3, -1);
  uint8_t mode = M.r[1] & 3;
  if (mode == 0) for (int i = 0; i < 8; i++) set_chr1(i, M.r[4 + i]);
  else if (mode == 1) for (int i = 0; i < 4; i++) set_chr2(i, M.r[4 + i]);
  else { for (int i = 0; i < 4; i++) set_chr1(i, M.r[4 + i]); set_chr2(2, M.r[8]); set_chr2(3, M.r[9]); }
  set_mirror(MIR4[(M.r[1] >> 2) & 3]);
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
static void reset_vrc6(void) { M.vrc6.step[0] = M.vrc6.step[1] = 15; }

// ---------- VRC7 (its FM sound chip isn't made yet: the games play, their FM music is silent) ----------
static void sync_vrc7(void) {
  set_prg8(0, M.r[0] & 0x3f); set_prg8(1, M.r[1] & 0x3f); set_prg8(2, M.r[2] & 0x3f); set_prg8(3, -1);
  for (int i = 0; i < 8; i++) set_chr1(i, M.r[8 + i]);
  set_mirror(MIR4[M.r[3] & 3]);
  M.ram_on = M.r[3] >> 7;
  apply_maps();
}
static void write_vrc7(uint16_t a, uint8_t v) {
  if (a < 0x8000) return;
  int hi = (a & 0x18) != 0; // VRC7a uses A4, VRC7b A3
  switch (a & 0xf000) {
    case 0x8000: M.r[hi ? 1 : 0] = v; break;
    case 0x9000: if (!hi) M.r[2] = v; else return; break;
    case 0xa000: case 0xb000: case 0xc000: case 0xd000: M.r[8 + (((a >> 12) - 0xa) << 1) + hi] = v; break;
    case 0xe000: if (!hi) M.r[3] = v; else { M.irq_latch = v; return; } break;
    case 0xf000: vrc_irq_write(hi ? 2 : 1, v); return;
    default: return;
  }
  sync_vrc7();
}

int board_konami(board_t *b) {
  switch (R.mapper) {
    case 21: case 22: case 23: case 25:
      b->write = write_vrc24; b->sync = sync_vrc24; b->reset = reset_vrc24; if (R.mapper != 22) b->cpu_clock = vrc_cpu; return 1;
    case 24: case 26: b->write = write_vrc6; b->sync = sync_vrc6; b->cpu_clock = vrc_cpu; b->audio = vrc6_audio; b->reset = reset_vrc6; return 1;
    case 75: b->write = write_vrc1; b->sync = sync_vrc1; return 1;
    case 73: b->write = write_vrc3; b->sync = sync_vrc3; b->cpu_clock = vrc3_cpu; return 1;
    case 85: b->write = write_vrc7; b->sync = sync_vrc7; b->cpu_clock = vrc_cpu; return 1;
  }
  return 0;
}
