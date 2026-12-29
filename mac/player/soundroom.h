/*
 * soundroom.h — the sound room over the game (soundroom.m): F10 pauses the game and shows what it just played, lets one
 * listen to every sound, make new ones and talk to Claude about them. The page and all that is behind it is
 * tools/soundroom (its server.mjs says more); a player without that folder beside it has no sound room.
 */
#ifndef SGPU_MAC_SOUNDROOM_H
#define SGPU_MAC_SOUNDROOM_H

#import <Cocoa/Cocoa.h>
#include "sgpu.h"

void soundroom_create(NSWindow* window, NSView* game_view, const char* project_dir, sg_game* game);
bool soundroom_here(void);      /* tools/soundroom is there, and the game has a list of sounds */
void soundroom_toggle(void);
bool soundroom_is_open(void);   /* the keyboard and the mouse are the page's */
bool soundroom_pauses(void);    /* open, and the game stands still */
void soundroom_frame(void);     /* every frame: tells the page what was played */
void soundroom_end(void);

#endif
