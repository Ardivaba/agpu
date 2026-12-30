/* soundroom.h — the sound room on Windows (soundroom.c): F10 opens tools/soundroom beside the game, in a window of the browser, and tells it what
   the game just played. The Mac player has the same page over its own window (mac/player/soundroom.m). */
#ifndef SGPU_PLAYER_SOUNDROOM_H
#define SGPU_PLAYER_SOUNDROOM_H
#include <windows.h>
#include <stdbool.h>
#include "sgpu.h"
void sr_init(sg_game* game, const char* project_dir, HWND hwnd);   /* hwnd NULL (no window): nothing is ever opened but by sr_toggle (tests) */
bool sr_toggle(void);                                               /* F10. false: this game has no list of sounds, so the key is its own */
bool sr_there(void);                                                /* the room lies beside this program (it needs Node, too) */
const char* sr_lacks(void);                                         /* a finished game, and only one of the two things it needs is on this PC: what is missing, in a few words. Else NULL: whoever has neither never wanted it */
bool sr_pauses(void);                                               /* it is open and nobody else plays: the game stands still */
void sr_frame(void);                                                /* once a frame, also while the game stands still */
void sr_end(void);
#endif
