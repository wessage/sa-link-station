/* Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
 *
 * SA LINK OS buddy: plays the second controller so one person can play a two-player game.
 *
 * It knows nothing about any particular game. Instead it:
 *  - goes where the first player goes, a moment later, and jumps, punches and aims as they did;
 *  - learns which bytes of the console's RAM hold each player's X position. It watches clean moments:
 *    while the first player stands still it shuffles left and right (only its own position moves),
 *    and now and then it waits while the first player moves (only theirs moves). Bytes that change
 *    while nobody pushes (timers, enemies) count against an address;
 *  - with those, keeps close to the first player, and jumps when it pushes against something and
 *    doesn't move (a wall, a step, an enemy);
 *  - fires in its own rhythm once the first player has been firing;
 *  - plays on its own, heading right, when the first player has put the controller down (their turn
 *    is over, or they're waiting for the buddy), but only once it has found itself in RAM, so it never
 *    wanders around a title screen or a menu.
 * It never presses Start or Select by itself, so it can't pause the game or change a menu; ai_join()
 * presses Start once, for games where the second player joins in with Start.
 *
 * Some games update the two players on alternate frames, through the same bytes; so everything is
 * measured over two-frame steps and kept apart by frame parity: an "address" here is RAM byte * 2 + parity.
 */
#include "ai.h"
#include <string.h>

#define LEARN_MAX 65536
#define HIST 64
#define BIT(n) (1u << (n))
enum { P_SEL = 2, P_START = 3, P_UP = 4, P_DOWN = 5, P_LEFT = 6, P_RIGHT = 7 };

static struct {
   int on, jump, fire;
   unsigned t;
   uint16_t hist[HIST];
   int idle, moved_ago, fire_seen, fire_held, delay; /* frames since the first player pressed anything / a direction */
   uint32_t rng;
   /* learning */
   size_t n;
   int frames_seen, x1, x2;
   int d1, d2, run1, run2;   /* each player's direction last frame and for how many frames */
   int pd1, pd2;             /* the direction before they let go */
   int x2h[4];
   /* the buddy's own moves */
   int jump_left, jump_cool, fire_phase, fire_period, stuck, pause_left, next_pause, solo_t, wait_t;
   int join;                 /* frames left of a Start press asked for by the player ("join in") */
} A = { .jump = 8, .fire = 0, .x1 = -1, .x2 = -1 };
static int n_only1, n_only2, n_quiet; /* for tests */
static uint8_t prev[2][LEARN_MAX]; /* RAM one and two frames ago */
/* per player: moved the way they pushed (right, left); and for everyone: changed while nobody pushed */
static int16_t r1[LEARN_MAX * 2], l1[LEARN_MAX * 2], r2[LEARN_MAX * 2], l2[LEARN_MAX * 2], q[LEARN_MAX * 2];

static uint32_t rnd(void) { A.rng ^= A.rng << 13; A.rng ^= A.rng >> 17; A.rng ^= A.rng << 5; return A.rng; }
static int dir_of(unsigned m) { return (m & BIT(P_RIGHT)) ? 1 : (m & BIT(P_LEFT)) ? -1 : 0; }
static void bump(int16_t *v, int by) { if (*v > -30000 && *v < 30000) *v = (int16_t)(*v + by); }
/* a position goes both ways: it must have followed pushes to the right and to the left */
static int score1(size_t k) { return r1[k] > 0 && l1[k] > 0 ? r1[k] + l1[k] - 2 * q[k] : -1; }
static int score2(size_t k) { return r2[k] > 0 && l2[k] > 0 ? r2[k] + l2[k] - 2 * q[k] : -1; }

void ai_config(int jump, int fire) {
   if (jump >= 0 && jump < 16) A.jump = jump;
   if (fire >= 0 && fire < 16) A.fire = fire;
}
static void clear_scores(size_t n) {
   size_t b = n * 2 * sizeof(int16_t);
   memset(r1, 0, b); memset(l1, 0, b); memset(r2, 0, b); memset(l2, 0, b); memset(q, 0, b);
}
void ai_reset(void) {
   int on = A.on, j = A.jump, f = A.fire;
   clear_scores(A.n ? A.n : LEARN_MAX);
   memset(&A, 0, sizeof A);
   A.on = on; A.jump = j; A.fire = f; A.x1 = A.x2 = -1;
   A.delay = 10; A.rng = 0x9e3779b9u; A.fire_period = 10; A.next_pause = 150;
   A.fire_seen = A.idle = A.moved_ago = 100000; /* nothing until the first player plays */
   for (int i = 0; i < 4; i++) A.x2h[i] = -1;
}
void ai_enable(int on) {
   if (on && !A.on) { A.on = 1; ai_reset(); }
   else if (!on) A.on = 0;
}
int ai_enabled(void) { return A.on; }
void ai_join(void) { if (A.on) A.join = 6; }
void ai_learned(int *x1, int *x2) { if (x1) *x1 = A.x1; if (x2) *x2 = A.x2; }
void ai_scores(int addr, int out[8]) {
   for (int p = 0; p < 2; p++) {
      size_t k = (size_t)addr * 2 + (size_t)p;
      out[p * 4] = score1(k); out[p * 4 + 1] = score2(k); out[p * 4 + 2] = q[k]; out[p * 4 + 3] = p ? n_only2 : n_only1;
   }
}

/* a learned position: from this frame's RAM if it belongs to this frame's parity, else the last frame's */
static int pos(int k, const uint8_t *ram) {
   if (k < 0 || (size_t)(k >> 1) >= A.n) return -1;
   return ((unsigned)(k & 1) == (A.t & 1)) ? ram[k >> 1] : prev[0][k >> 1];
}

static void learn(const uint8_t *ram, size_t size) {
   size_t n = size < LEARN_MAX ? size : LEARN_MAX;
   if (!ram || n < 64) { A.frames_seen = 0; A.x1 = A.x2 = -1; return; }
   if (n != A.n) { clear_scores(n > A.n ? n : A.n); A.n = n; A.frames_seen = 0; }
   if (A.frames_seen >= 2) {
      /* which kind of moment this is */
      int only2 = A.d2 && A.run2 >= 8 && !A.d1 && A.run1 >= 20;  /* the buddy moves, the first player has stopped */
      int only1 = A.d1 && A.run1 >= 8 && !A.d2 && A.run2 >= 20;  /* the other way round */
      int quiet = !A.d1 && !A.d2 && A.run1 >= 20 && A.run2 >= 20; /* nobody has pushed for a while */
      /* just let go: a position slides on the way it went (or stops), a speed falls back */
      int rel1 = !A.d1 && A.pd1 && A.run1 <= 16 && !A.d2 && A.run2 >= 20;
      int rel2 = !A.d2 && A.pd2 && A.run2 <= 16 && !A.d1 && A.run1 >= 20;
      if (rel1) { only1 = 1; } if (rel2) { only2 = 1; }
      n_only1 += only1; n_only2 += only2; n_quiet += quiet;
      if (only1 || only2 || quiet) {
         int push1 = A.d1 ? A.d1 : A.pd1, push2 = A.d2 ? A.d2 : A.pd2;
         size_t par = A.t & 1;
         const uint8_t *b = prev[1];
         for (size_t i = 0; i < n; i++) {
            int v = (int8_t)(uint8_t)(ram[i] - b[i]);
            if (v == 0) continue;
            size_t k = i * 2 + par;
            if (quiet) { bump(&q[k], 1); continue; }
            int push = only1 ? push1 : push2;
            int agree = (v > 0) == (push > 0) && v <= 12 && v >= -12 ? 1 : -1;
            if (only1) bump(push > 0 ? &r1[k] : &l1[k], agree);
            else bump(push > 0 ? &r2[k] : &l2[k], agree);
         }
      }
   }
   memcpy(prev[1], prev[0], n); memcpy(prev[0], ram, n);
   if (A.frames_seen < 1000000) A.frames_seen++;
   if ((A.t & 31) == 0) {
      int b1 = -1, b2 = -1, v1 = 16, v2 = 16;
      for (size_t k = 0; k < n * 2; k++) { int a = score1(k), c = score2(k); if (a > v1 && a > c + 8) { v1 = a; b1 = (int)k; } }
      for (size_t k = 0; k < n * 2; k++) { int a = score1(k), c = score2(k); if ((int)k != b1 && c > v2 && c > a + 8) { v2 = c; b2 = (int)k; } }
      A.x1 = b1; A.x2 = b2;
   }
   if (A.t % 2400 == 0) for (size_t k = 0; k < n * 2; k++) { r1[k] /= 2; l1[k] /= 2; r2[k] /= 2; l2[k] /= 2; q[k] /= 2; } /* a new level may move things */
}

uint16_t ai_step(uint16_t p1, const uint8_t *ram, size_t size) {
   if (!A.on) return 0;
   A.t++;
   learn(ram, size);
   A.hist[A.t % HIST] = p1;
   if (p1 & ~(BIT(P_START) | BIT(P_SEL))) A.idle = 0; else if (A.idle < 100000) A.idle++;
   if (p1 & (BIT(P_LEFT) | BIT(P_RIGHT))) A.moved_ago = 0; else if (A.moved_ago < 100000) A.moved_ago++;
   if (p1 & BIT(A.fire)) { A.fire_seen = 0; if (A.fire_held < 100000) A.fire_held++; }
   else { if (A.fire_seen < 100000) A.fire_seen++; A.fire_held = 0; }

   int x1 = ram ? pos(A.x1, ram) : -1, x2 = ram ? pos(A.x2, ram) : -1;
   int known = x1 >= 0 && x2 >= 0, learning = A.x1 < 0 || A.x2 < 0;
   A.x2h[3] = A.x2h[2]; A.x2h[2] = A.x2h[1]; A.x2h[1] = A.x2h[0]; A.x2h[0] = x2;
   int dir1 = dir_of(p1);
   int solo = A.idle > 240 && known;
   unsigned past = A.hist[(A.t + HIST - (unsigned)A.delay) % HIST];
   unsigned out = 0;
   int dir;

   if (!solo) {
      A.solo_t = 0;
      /* do what the first player did a moment ago: aim, duck, jump, punch, any button but Start and Select */
      out = past & ~(BIT(P_LEFT) | BIT(P_RIGHT) | BIT(P_START) | BIT(P_SEL));
      dir = dir_of(past);
      if (known) {
         int gap = (int8_t)(uint8_t)(x1 - x2); /* > 0: the first player is to the right */
         if (gap > 40) dir = 1;
         else if (gap < -40) dir = -1;
         else if (gap > -14 && gap < 14 && !dir1) dir = 0; /* next to them and they've stopped */
      }
      if (!dir1 && A.run1 >= 30 && A.idle < 240 && A.moved_ago < 600 && learning) {
         /* the first player waits: shuffle a few steps each way (and learn where the buddy is) */
         int w = A.wait_t++ % 120;
         dir = w < 22 ? 1 : (w >= 60 && w < 82) ? -1 : 0;
      } else A.wait_t = 0;
      /* now and then stand still a moment, like a person would (longer while learning where the first player is) */
      if (A.pause_left) { A.pause_left--; dir = 0; out &= ~BIT(A.jump); }
      else if (--A.next_pause <= 0 && dir1) {
         A.pause_left = learning ? 34 + (int)(rnd() % 14) : 10 + (int)(rnd() % 12);
         A.next_pause = (learning ? 150 : 300) + (int)(rnd() % 240);
      }
   } else {
      /* on its own: head right, hop now and then, keep firing */
      A.solo_t++;
      dir = 1;
      if (A.solo_t % 80 == 40 && !A.jump_left && !A.jump_cool) A.jump_left = 8 + (int)(rnd() % 20);
   }
   if (dir > 0) out |= BIT(P_RIGHT); else if (dir < 0) out |= BIT(P_LEFT);

   /* pushing but not moving: something is in the way, jump over it */
   if (known && dir) {
      if (x2 == A.x2h[2]) A.stuck++; else A.stuck = 0;
      if (A.stuck > 10 && !A.jump_left && !A.jump_cool) { A.jump_left = 18 + (int)(rnd() % 12); A.stuck = 0; }
   } else A.stuck = 0;
   if (A.jump_left) { out |= BIT(A.jump); if (--A.jump_left == 0) A.jump_cool = 10; }
   else if (A.jump_cool) { A.jump_cool--; out &= ~BIT(A.jump); } /* let go so the next jump counts */

   /* fire in its own rhythm while the first player is firing (or always, on its own) */
   if (!(out & BIT(A.fire)) && (solo || A.fire_seen < 150)) {
      if (++A.fire_phase >= A.fire_period) { A.fire_phase = 0; A.fire_period = 8 + (int)(rnd() % 7); }
      if (A.fire_phase < 3) out |= BIT(A.fire);
   }

   int dir2 = dir_of(out);
   if (dir1 != A.d1 && A.d1) A.pd1 = A.d1;
   if (dir2 != A.d2 && A.d2) A.pd2 = A.d2;
   A.run1 = dir1 == A.d1 ? A.run1 + (A.run1 < 100000) : 1; A.d1 = dir1;
   A.run2 = dir2 == A.d2 ? A.run2 + (A.run2 < 100000) : 1; A.d2 = dir2;
   out &= ~(BIT(P_START) | BIT(P_SEL));
   if (A.join) { A.join--; out = BIT(P_START); } /* the one Start press it makes: when asked to join in */
   return (uint16_t)out;
}
