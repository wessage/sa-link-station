// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
//
// SA LINK OS NES: the sound chip in the 2A03: two pulse waves, a triangle, noise and the sample channel
// (DMC), the frame sequencer that times them, and the console's own mixing and filtering, made at the
// CPU's rate and averaged down to the output rate.
#include <math.h>
#include "nes.h"

#define A N.apu

static const uint8_t LEN[32] = { 10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 14, 12, 26, 14,
                                 12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30 };
static const uint8_t DUTY[4][8] = { { 0, 1, 0, 0, 0, 0, 0, 0 }, { 0, 1, 1, 0, 0, 0, 0, 0 },
                                    { 0, 1, 1, 1, 1, 0, 0, 0 }, { 1, 0, 0, 1, 1, 1, 1, 1 } };
static const uint16_t NOISE[2][16] = { { 4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068 },
                                       { 4, 8, 14, 30, 60, 88, 118, 148, 188, 236, 354, 472, 708, 944, 1890, 3778 } };
static const uint16_t DMC_RATE[2][16] = { { 428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54 },
                                          { 398, 354, 316, 298, 276, 236, 210, 198, 176, 148, 132, 118, 98, 78, 66, 50 } };
// frame sequencer steps, in CPU cycles: three quarter frames, then the 4-step end or the 5-step end
static const int32_t STEPS[2][5] = { { 7457, 14913, 22371, 29829, 37281 }, { 8313, 16627, 24939, 33253, 41565 } };

static float pulse_mix[31], tnd_mix[203];

void apu_power(void) {
  memset(&A, 0, sizeof A);
  A.n.sr = 1;
  A.d.bits = 8;
  A.d.silent = 1;
  for (int i = 0; i < 31; i++) pulse_mix[i] = i ? 95.52f / (8128.0f / i + 100.0f) : 0;
  for (int i = 0; i < 203; i++) tnd_mix[i] = i ? 163.67f / (24329.0f / i + 100.0f) : 0;
}

void apu_reset(void) {
  apu_write(0x4015, 0);
  A.frame_irq = A.dmc_irq = 0;
  N.cpu.irq &= ~(IRQ_FRAME | IRQ_DMC);
  A.frame_cycle = 0;
}

// ---------- the frame sequencer ----------
static void envelope(uint8_t *start, uint8_t *div, uint8_t *decay, uint8_t period, uint8_t loop) {
  if (*start) { *start = 0; *decay = 15; *div = period; return; }
  if (*div) { (*div)--; return; }
  *div = period;
  if (*decay) (*decay)--;
  else if (loop) *decay = 15;
}
static int sweep_target(int i) {
  pulse_t *p = &A.p[i];
  int change = p->period >> p->sweep_shift;
  return p->sweep_neg ? p->period - change - (i == 0) : p->period + change;
}
static inline int pulse_muted(int i) {
  pulse_t *p = &A.p[i];
  return p->period < 8 || (!p->sweep_neg && sweep_target(i) > 0x7ff);
}
static void quarter(void) {
  for (int i = 0; i < 2; i++) envelope(&A.p[i].env_start, &A.p[i].env_div, &A.p[i].env_decay, A.p[i].vol, A.p[i].len_halt);
  envelope(&A.n.env_start, &A.n.env_div, &A.n.env_decay, A.n.vol, A.n.len_halt);
  tri_t *t = &A.t;
  if (t->lin_flag) t->lin = t->lin_reload;
  else if (t->lin) t->lin--;
  if (!t->control) t->lin_flag = 0;
}
static void half(void) {
  for (int i = 0; i < 2; i++) {
    pulse_t *p = &A.p[i];
    if (p->len && !p->len_halt) p->len--;
    if (!p->sweep_div && p->sweep_on && p->sweep_shift && !pulse_muted(i)) {
      int target = sweep_target(i);
      p->period = (uint16_t)(target < 0 ? 0 : target);
    }
    if (!p->sweep_div || p->sweep_reload) { p->sweep_div = p->sweep_period; p->sweep_reload = 0; }
    else p->sweep_div--;
  }
  if (A.t.len && !A.t.control) A.t.len--;
  if (A.n.len && !A.n.len_halt) A.n.len--;
}
static inline void frame_irq(void) {
  if (!A.irq_inhibit) { A.frame_irq = 1; N.cpu.irq |= IRQ_FRAME; }
}
static inline void sequencer(void) {
  const int32_t *s = STEPS[N.region == REGION_PAL];
  int32_t c = ++A.frame_cycle;
  if (c == s[0] || c == s[2]) quarter();
  else if (c == s[1]) { quarter(); half(); }
  else if (!A.mode5) {
    if (c == s[3] - 1) frame_irq();
    else if (c == s[3]) { quarter(); half(); frame_irq(); }
    else if (c == s[3] + 1) { frame_irq(); A.frame_cycle = 0; }
  } else {
    if (c == s[4]) { quarter(); half(); }
    else if (c == s[4] + 1) A.frame_cycle = 0;
  }
}

// ---------- the sample channel ----------
static inline void dmc_request(void) {
  if (!A.d.buf_full && A.d.left && !N.cpu.dmc_dma) N.cpu.dmc_dma = 1;
}
void apu_dmc_fill(uint8_t v) {
  dmc_t *d = &A.d;
  if (!d->left) return;
  d->buf = v;
  d->buf_full = 1;
  d->cur = d->cur == 0xffff ? 0x8000 : d->cur + 1;
  if (--d->left == 0) {
    if (d->loop) { d->cur = d->start; d->left = d->len; }
    else if (d->irq_on) { A.dmc_irq = 1; N.cpu.irq |= IRQ_DMC; }
  }
}
static inline void dmc_clock(void) {
  dmc_t *d = &A.d;
  if (d->timer) { d->timer--; return; }
  d->timer = DMC_RATE[N.region == REGION_PAL][d->rate] / 2 - 1; // the table is in CPU cycles; this counts APU cycles
  if (!d->silent) {
    if (d->sr & 1) { if (d->level <= 125) d->level += 2; }
    else if (d->level >= 2) d->level -= 2;
  }
  d->sr >>= 1;
  if (--d->bits == 0) {
    d->bits = 8;
    if (d->buf_full) { d->silent = 0; d->sr = d->buf; d->buf_full = 0; dmc_request(); }
    else d->silent = 1;
  }
}

// ---------- output ----------
static void emit(float s) {
  // the console's filters: two high-passes (90 Hz, 440 Hz) and a low-pass (14 kHz)
  const float dt = 1.0f / (float)R.sample_rate;
  const float rc1 = 1.0f / (2 * (float)M_PI * 90), rc2 = 1.0f / (2 * (float)M_PI * 440), rc3 = 1.0f / (2 * (float)M_PI * 14000);
  float a1 = rc1 / (rc1 + dt), a2 = rc2 / (rc2 + dt), a3 = dt / (rc3 + dt);
  float y1 = a1 * (R.hp1_y + s - R.hp1_x); R.hp1_x = s; R.hp1_y = y1;
  float y2 = a2 * (R.hp2_y + y1 - R.hp2_x); R.hp2_x = y1; R.hp2_y = y2;
  R.lp_y += a3 * (y2 - R.lp_y);
  float o = R.lp_y * 50000.0f;
  int v = o > 32767 ? 32767 : o < -32768 ? -32768 : (int)o;
  if (R.audio_n < 4096) { R.audio[R.audio_n * 2] = (int16_t)v; R.audio[R.audio_n * 2 + 1] = (int16_t)v; R.audio_n++; }
}

void apu_clock(void) {
  uint8_t before[4] = { A.p[0].len, A.p[1].len, A.t.len, A.n.len };
  if (A.reset_delay && --A.reset_delay == 0) {
    A.frame_cycle = 0; // the sequence restarts here; its first step counts from the next cycle
    if (A.mode5) { quarter(); half(); }
  } else sequencer();
  // length loads and halt changes written last cycle: a load is lost if a clock just changed the counter
  uint8_t *len[4] = { &A.p[0].len, &A.p[1].len, &A.t.len, &A.n.len };
  for (int i = 0; i < 4; i++) {
    if (A.reload_on[i]) { if (*len[i] == before[i]) *len[i] = A.reload_val[i]; A.reload_on[i] = 0; }
  }
  A.p[0].len_halt = A.halt_new[0];
  A.p[1].len_halt = A.halt_new[1];
  A.n.len_halt = A.halt_new[3];

  // triangle: every CPU cycle (very short periods would be ultrasonic, so they hold still)
  tri_t *t = &A.t;
  if (t->timer) t->timer--;
  else { t->timer = t->period; if (t->len && t->lin && t->period >= 2) t->step = (t->step + 1) & 31; }

  // pulses: every other CPU cycle
  A.odd ^= 1;
  if (A.odd) {
    for (int i = 0; i < 2; i++) {
      pulse_t *p = &A.p[i];
      if (p->timer) p->timer--;
      else { p->timer = p->period; p->step = (p->step + 1) & 7; }
    }
  }
  // noise
  noise_t *n = &A.n;
  if (n->timer) n->timer--;
  else {
    n->timer = NOISE[N.region == REGION_PAL][n->rate] - 1;
    uint16_t fb = (n->sr ^ (n->sr >> (n->mode ? 6 : 1))) & 1;
    n->sr = (n->sr >> 1) | (fb << 14);
  }
  // the sample channel runs on APU cycles (every other CPU cycle, the DMA "get" ones), so its refills
  // always halt the CPU on a "put" cycle; a fetch started from $4015 waits 2 or 3 cycles and halts on a get
  if (N.cpu.cycle & 1) dmc_clock();
  if (A.d.start_delay && --A.d.start_delay == 0) dmc_request();

  // mix
  int p0 = 0, p1 = 0;
  for (int i = 0; i < 2; i++) {
    pulse_t *p = &A.p[i];
    if (p->len && !pulse_muted(i) && DUTY[p->duty][p->step]) {
      int v = p->const_vol ? p->vol : p->env_decay;
      if (i) p1 = v; else p0 = v;
    }
  }
  int tv = t->step < 16 ? 15 - t->step : t->step - 16;
  int nv = (n->len && !(n->sr & 1)) ? (n->const_vol ? n->vol : n->env_decay) : 0;
  float out = pulse_mix[p0 + p1] + tnd_mix[3 * tv + 2 * nv + A.d.level];
  if (R.exp_audio) out += R.exp_audio();

  R.acc += out;
  R.acc_n++;
  R.phase += R.sample_rate;
  if (R.phase >= R.cpu_rate) {
    R.phase -= R.cpu_rate;
    emit((float)(R.acc / R.acc_n));
    R.acc = 0;
    R.acc_n = 0;
  }
}

uint8_t apu_read_status(void) {
  uint8_t v = (A.p[0].len ? 1 : 0) | (A.p[1].len ? 2 : 0) | (A.t.len ? 4 : 0) | (A.n.len ? 8 : 0) | (A.d.left ? 16 : 0) |
              (A.frame_irq ? 0x40 : 0) | (A.dmc_irq ? 0x80 : 0);
  A.frame_irq = 0;
  N.cpu.irq &= ~IRQ_FRAME;
  return v;
}

void apu_write(uint16_t a, uint8_t v) {
  switch (a) {
    case 0x4000: case 0x4004: {
      pulse_t *p = &A.p[(a >> 2) & 1];
      p->duty = v >> 6; A.halt_new[(a >> 2) & 1] = (v >> 5) & 1; p->const_vol = (v >> 4) & 1; p->vol = v & 15;
      break;
    }
    case 0x4001: case 0x4005: {
      pulse_t *p = &A.p[(a >> 2) & 1];
      p->sweep_on = v >> 7; p->sweep_period = (v >> 4) & 7; p->sweep_neg = (v >> 3) & 1; p->sweep_shift = v & 7; p->sweep_reload = 1;
      break;
    }
    case 0x4002: case 0x4006: { pulse_t *p = &A.p[(a >> 2) & 1]; p->period = (p->period & 0x700) | v; break; }
    case 0x4003: case 0x4007: {
      pulse_t *p = &A.p[(a >> 2) & 1];
      p->period = (p->period & 0xff) | ((v & 7) << 8);
      if (p->on) { A.reload_val[(a >> 2) & 1] = LEN[v >> 3]; A.reload_on[(a >> 2) & 1] = 1; }
      p->step = 0;
      p->env_start = 1;
      break;
    }
    case 0x4008: A.t.control = v >> 7; A.t.lin_reload = v & 0x7f; break;
    case 0x400a: A.t.period = (A.t.period & 0x700) | v; break;
    case 0x400b: A.t.period = (A.t.period & 0xff) | ((v & 7) << 8); if (A.t.on) { A.reload_val[2] = LEN[v >> 3]; A.reload_on[2] = 1; } A.t.lin_flag = 1; break;
    case 0x400c: A.halt_new[3] = (v >> 5) & 1; A.n.const_vol = (v >> 4) & 1; A.n.vol = v & 15; break;
    case 0x400e: A.n.mode = v >> 7; A.n.rate = v & 15; break;
    case 0x400f: if (A.n.on) { A.reload_val[3] = LEN[v >> 3]; A.reload_on[3] = 1; } A.n.env_start = 1; break;
    case 0x4010:
      A.d.irq_on = v >> 7; A.d.loop = (v >> 6) & 1; A.d.rate = v & 15;
      if (!A.d.irq_on) { A.dmc_irq = 0; N.cpu.irq &= ~IRQ_DMC; }
      break;
    case 0x4011: A.d.level = v & 0x7f; break;
    case 0x4012: A.d.start = 0xc000 | (v << 6); break;
    case 0x4013: A.d.len = (v << 4) | 1; break;
    case 0x4015:
      A.p[0].on = v & 1; if (!A.p[0].on) A.p[0].len = A.reload_on[0] = 0;
      A.p[1].on = (v >> 1) & 1; if (!A.p[1].on) A.p[1].len = A.reload_on[1] = 0;
      A.t.on = (v >> 2) & 1; if (!A.t.on) A.t.len = A.reload_on[2] = 0;
      A.n.on = (v >> 3) & 1; if (!A.n.on) A.n.len = A.reload_on[3] = 0;
      A.dmc_irq = 0;
      N.cpu.irq &= ~IRQ_DMC;
      if (!(v & 16)) A.d.left = 0;
      else if (!A.d.left) { A.d.cur = A.d.start; A.d.left = A.d.len; A.d.start_delay = (N.cpu.cycle & 1) ? 3 : 2; }
      break;
    case 0x4017:
      A.mode5 = v >> 7;
      A.irq_inhibit = (v >> 6) & 1;
      if (A.irq_inhibit) { A.frame_irq = 0; N.cpu.irq &= ~IRQ_FRAME; }
      A.reset_delay = (N.cpu.cycle & 1) ? 4 : 3;
      break;
  }
}
