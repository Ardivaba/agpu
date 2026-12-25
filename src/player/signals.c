/* signals.c — see signals.h */
#include "signals.h"
static uint32_t g_on, g_lost;
void signal_set(sg_game* game, uint32_t key, bool on)
{
    if (key < 242u || key > 255u) return;
    uint32_t bit = 1u << (key - 242u);
    if (((g_on & bit) != 0) == on) return;
    g_on ^= bit;
    if (!g_lost) sg_input_key(game, key, on);
}
void signals_lost(void) { g_lost = 1; }
void signals_again(sg_game* game)
{
    if (!g_lost) return;
    g_lost = 0;
    for (uint32_t k = 0; k < 14; k++) if (g_on >> k & 1u) sg_input_key(game, 242u + k, 1);
}
