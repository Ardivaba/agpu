/* board.h — the task board everybody looks at together (board.c, docs/player-board.md). */
#ifndef SGPU_PLAYER_BOARD_H
#define SGPU_PLAYER_BOARD_H
#include <windows.h>
#include "sgpu.h"
#define BD_MESSAGE 0xD0
/* a line at the left edge of the game for so many seconds: `name`: the first words of `words`; foot: what stands under it, L"" nothing. Not while the board is open */
void bd_line(const char* name, const char* words, const wchar_t* foot, double secs);
void bd_event(const sg_event* e, sg_view* view, uint32_t width, uint32_t height);       /* 1117 */
void bd_message(sg_game* game, uint32_t from, const uint8_t* m, uint32_t len);
void bd_say(sg_game* game, const char* text);                         /* a line of the talk (said.json), as if this player had written it: the host's goes into the file, a guest's to the host */
void bd_frame(sg_game* game, HWND hwnd);
float bd_unit(void);
bool bd_picture(uint8_t* rgba, uint32_t w, uint32_t h);              /* the board as it stands over the game's view, into a picture of the view (from the top); false: it isn't there */
void bd_where(char* out, size_t cap);                                 /* what of it is open, in words; "" nothing */
bool bd_done(uint32_t slot);                                          /* has this player closed the board (the others may still look at it) */                                                                      /* pixels of 1/1080 of the board, 0 while it is not shown */
#endif
