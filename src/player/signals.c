/* signals.c — see signals.h */
#include "signals.h"
static uint32_t g_down;
void signal_set(sg_game* game, uint32_t key, bool on)
{
    if (key < SG_KEY_SAID || key > 255u) return;
    uint32_t bit = 1u << (key - SG_KEY_SAID);
    if (((g_down & bit) != 0) == on) return;
    g_down ^= bit;
    sg_input_key(game, key, on);
}
