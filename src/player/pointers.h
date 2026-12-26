/* pointers.h — the other players' mouse pointers over a page all look at together (pointers.c). */
#ifndef SGPU_PLAYER_POINTERS_H
#define SGPU_PLAYER_POINTERS_H
#include <stdbool.h>
#include <windows.h>
#include "sgpu.h"
#define PT_MESSAGE 0xC8
uint32_t pt_color(uint32_t slot);                                       /* a player's colour, 0xFFrrggbb; 0: the game hasn't said */
bool pt_where(uint32_t slot, uint32_t page, float* x, float* y);        /* where another player points on a page (255: the board), in 1/1080 of its height from its middle; false: nowhere */
void pt_event(const sg_event* e);                                       /* 1115, 1116 */
void pt_message(sg_game* game, uint32_t from, const uint8_t* m, uint32_t len);
void pt_frame(sg_game* game, HWND hwnd);
#endif
