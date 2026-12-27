/* meet.h — whom one has played with, and one window of a game on a PC (meet.c). */
#ifndef SGPU_PLAYER_MEET_H
#define SGPU_PLAYER_MEET_H

#include <stdbool.h>
#include "sgpu.h"

/* Before anything is loaded, once the save folder is known: may this program go on? False: this game is open on this PC already, and its window was
   brought to the front. anew: started by the program that ends just now, which is waited for. */
bool mt_alone(bool headless, bool anew);
/* The window that is brought to the front then (HWND). */
void mt_window(void* hwnd);
/* The last time this game ran it ended without being closed (a crash, a lost card, the power). Asked before mt_open. */
bool mt_broke_off(void);
/* The game is loaded: this PC's number, and the friends it knows. seconds: how long a join asked for by the player keeps trying. */
void mt_open(sg_game* game, double seconds);
/* Once a frame: whoever is met is remembered. */
void mt_frame(sg_game* game);
/* It is being closed properly. */
void mt_close(void);

#endif
