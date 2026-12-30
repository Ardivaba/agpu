/* heard.h — "which sound was that?" (heard.c, docs/player-heard.md): F10 shows what the game just played, plays any of it once more, and takes a word about it. */
#ifndef SGPU_PLAYER_HEARD_H
#define SGPU_PLAYER_HEARD_H
#include <windows.h>
#include <stdbool.h>
#include "sgpu.h"
#define HD_EVENT   1150                                              /* a GPU user event: a = which room of the game this is, 0 none (it stands in what is said about a sound); + 1: the page for all, how it stands (heard.c) */
#define HD_MESSAGE 0xD8                                             /* first byte of its messages to the host (main.c) */
void hd_init(sg_game* game, const char* project_dir, HWND hwnd);   /* hwnd NULL (no window): the page is reckoned, not shown (tests) */
bool hd_toggle(void);                                               /* F10. false: this game has no list of sounds, so the key is its own */
bool hd_open(void);
void hd_test(uint32_t frame);                                       /* SGPU_HEARD_AT=FRAME presses F10 once then, with SGPU_HEARD_WITH=N not before so many play together (tests) */
void hd_frame(void);                                                /* once a frame */
void hd_event(const sg_event* e);
void hd_message(uint32_t from, const uint8_t* m, uint32_t len);
void hd_end(void);
#endif
