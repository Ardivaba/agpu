/* signals.h — keys no keyboard has, by which the player's program tells the game how something stands: down = it is so.
 * 242 there is something in our feedback field, 243..246 how an update stands (share.c), 247 the whole screen (main.c), 251 whoever plays here is one of the
 * game's owners, 252..255 (the host's, and alone) who sits on seat 0..3 is (owners.c).
 * A window that loses the focus lets all keys go; these are pressed again then (signals_again). */
#ifndef SGPU_PLAYER_SIGNALS_H
#define SGPU_PLAYER_SIGNALS_H
#include <stdbool.h>
#include "sgpu.h"
void signal_set(sg_game* game, uint32_t key, bool on);       /* 242..255; only a change goes to the game */
void signals_lost(void);                                     /* the window lost the focus */
void signals_again(sg_game* game);                           /* every frame */
#endif
