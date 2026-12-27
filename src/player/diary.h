/* diary.h — a game writes down numbers of its own (diary.c). */
#ifndef SGPU_PLAYER_DIARY_H
#define SGPU_PLAYER_DIARY_H

#include <stdbool.h>
#include "sgpu.h"

/* After the project is loaded and the saves' folder is known. dir: --save-dir, or "" for the player's own. */
void dy_open(sg_game* game, const char* dir);
/* true: it was one of the project's lines and is written down. */
bool dy_event(const sg_event* e);
/* Now and then, and at the end: what was written gets into the file. */
void dy_frame(void);
void dy_close(void);

#endif
