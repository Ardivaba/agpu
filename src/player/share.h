/* share.h — a host gives its files of the game to whoever joins (share.c, docs/multiplayer.md "Files for the others"). */
#ifndef SGPU_PLAYER_SHARE_H
#define SGPU_PLAYER_SHARE_H

#include <stdbool.h>
#include "sgpu.h"

/* The start, before the project is loaded: finishes an exchange that was cut off, and with a host to join (address, a code,
   "host:port"; "" = none) asks it for what is missing here. false: don't join (declined, or it can't be done). */
bool sh_before_load(const char* project, const char* join, bool workshop, bool headless);
/* The player closed the window that asked for the host or waited for it: nothing is loaded, the program ends. */
bool sh_ended(void);
/* The project couldn't be loaded. true: files had just been exchanged, the version before is back: load again. */
bool sh_load_failed(void);
/* Every frame: a host answers those who ask for files; a guest who was turned away for another version starts the program
   anew with --join. true: this program ends now. */
bool sh_frame(sg_game* game);
void sh_close(sg_game* game);
bool sh_once_more(void);           /* this program once more, as it was started (a guest: to the same host); any thread. It has to end then */
/* While they play: the host's code changes, everybody gets it and all swap at once (share.c, "while they play").
   sh_message: of another player's program, sh_event: the game emitted 1113. */
#define SH_MESSAGES 0xC0
void sh_message(uint32_t from, const uint8_t* m, uint32_t len);
void sh_event(const sg_event* e);
/* For an updater (--sign, --verify; the saves' folder must be open): the exit code. verify: 0 right and known here, 3 right but unknown, 1 wrong. */
int sh_sign(const char* file);
int sh_verify(const char* file);

/* this program was started by another one of the same game, which ends just now */
bool sh_anew(void);

#endif
