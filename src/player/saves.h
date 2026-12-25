/* saves.h — where a player's saves, settings and name are kept (saves.c). */
#ifndef SGPU_PLAYER_SAVES_H
#define SGPU_PLAYER_SAVES_H

#include <stdbool.h>
#include "sgpu.h"

/* Decides the folder (once, after the project was loaded) and takes over what lies beside this copy of the game. */
void sv_open(sg_game* game, const char* project, bool headless);
/* The game emitted 1100..1107: what its save slot holds from now on. */
void sv_event(const sg_event* e);
/* Puts the saves into the component project.json "sgpu.save" names, before the first tick. */
void sv_load(sg_game* game);
/* The player's name on the network. e: event 1112, a new one (or an empty one, for none); NULL: the kept one is read. */
void sv_name(sg_game* game, const sg_event* e);

#endif
