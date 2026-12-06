/* Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
 * SA LINK OS buddy: a computer player on a second controller (see ai.c). */
#ifndef SALINK_AI_H
#define SALINK_AI_H
#include <stdint.h>
#include <stddef.h>

/* RetroPad ids of the buttons that jump and fire on this console */
void ai_config(int jump, int fire);
void ai_enable(int on);
int ai_enabled(void);
/* press Start once on the buddy's controller, for games where the second player joins in with Start */
void ai_join(void);
/* forget what it learned (a new game, a loaded save) */
void ai_reset(void);
/* once a frame, before the game runs: p1 is the first player's buttons (bit n = RetroPad id n),
 * ram the console's work RAM after the last frame (may be NULL). Returns the buddy's buttons. */
uint16_t ai_step(uint16_t p1, const uint8_t *ram, size_t ram_size);
/* for tests: the RAM addresses it thinks hold each player's X position, or -1 */
void ai_learned(int *x1, int *x2);
void ai_scores(int addr, int out[8]);

#endif
