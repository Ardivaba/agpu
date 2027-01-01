/* saves.h — where a player's saves, settings and name are kept (saves.c). */
#ifndef SGPU_PLAYER_SAVES_H
#define SGPU_PLAYER_SAVES_H

#include <stdbool.h>
#include <stddef.h>
#include "sgpu.h"

/* Decides the folder (once, before the project is loaded) and takes over what lies beside this copy of the game. */
void sv_open(const char* project, bool headless);
/* Other files of the player beside the saves. */
bool sv_path(const wchar_t* name, wchar_t* out, int cap);
bool sv_read(const wchar_t* name, char* out, size_t cap);
bool sv_write(const wchar_t* name, const void* bytes, size_t n);
/* The game emitted 1100..1107: what its save slot holds from now on. */
void sv_event(const sg_event* e);
/* Waits until every slot the game gave out is on the disk (the program's end does it by itself). */
void sv_settle(void);
/* Puts the saves into the component project.json "sgpu.save" names, before the first tick; one that can't be read from the one before it, and says so (SaveLost). */
void sv_load(sg_game* game);
/* Several savegames (project.json "sgpu.save.games", saves.c): how many there are (0: only one, as ever), and which is in use, from 0 on. */
uint32_t sv_games(void);
uint32_t sv_game(void);
/* Another one from now on. Everything of the old one must have been given out before (sv_event, the game's own files closed). false: it can't be, the old one stays in use. */
bool sv_choose(uint32_t game);
/* What one of them is called, up to 16 letters. */
bool sv_call(uint32_t game, const wchar_t* name);
/* Where the one in use lies, for the files the game keeps itself. instead: a folder to be used in place of the player's (--save-dir), or NULL. */
bool sv_game_dir(const char* instead, char* out, size_t cap);
/* As sv_load, for a game that runs already and goes back to its beginning (sg_game_reset) with what is set here. */
void sv_load_again(sg_game* game);
/* The player's name on the network. e: event 1112, a new one (or an empty one, for none); NULL: the kept one is read. */
void sv_name(sg_game* game, const sg_event* e);
/* whether this PC's game was open for others when it was last seen: then the next start opens it again. sv_hosting: now and then while it runs */
bool sv_hosted(void);
void sv_hosting(bool open);

#endif
