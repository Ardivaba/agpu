/* share.h — a host gives its files of the game to whoever joins (share.c, docs/multiplayer.md "Files for the others"). */
#ifndef SGPU_PLAYER_SHARE_H
#define SGPU_PLAYER_SHARE_H

#include <stdbool.h>
#include "sgpu.h"

/* The start, before the project is loaded: finishes an exchange that was cut off, and with a host to join (address, a code,
   "host:port"; "" = none) asks it for what is missing here. false: don't join (declined, or it can't be done). */
bool sh_before_load(const char* project, const char* join, bool workshop, bool headless);
/* The project couldn't be loaded. true: files had just been exchanged, the version before is back: load again. */
bool sh_load_failed(void);
/* Every frame: a host answers those who ask for files; a guest who was turned away for another version starts the program
   anew with --join. true: this program ends now. */
bool sh_frame(sg_game* game);
void sh_close(sg_game* game);

#endif
