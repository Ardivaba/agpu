/* signals.c — see signals.h */
#include "signals.h"
static uint32_t g_down, g_let_go;
void signal_set(sg_game* game, uint32_t key, bool on)
{
    if (key < 242u || key > 255u) return;
    uint32_t bit = 1u << (key - 242u);
    if (((g_down & bit) != 0) == on) return;
    g_down ^= bit;
    if (!g_let_go) sg_input_key(game, key, on);
}
void signals_lost(void) { g_let_go = 1; }
void signals_again(sg_game* game)
{
    if (!g_let_go) return;
    g_let_go = 0;
    for (uint32_t k = 0; k < 14; k++) if (g_down >> k & 1u) sg_input_key(game, 242u + k, 1);
}
