/* owners.h — who the game belongs to: for them alone are the board, the feedback window, the page of sounds and whatever else the game keeps for them (owners.c). */
#ifndef SGPU_PLAYER_OWNERS_H
#define SGPU_PLAYER_OWNERS_H
#include <stdbool.h>
#include "sgpu.h"
void ow_init(sg_game* game, const char* project_dir, bool headless);
void ow_frame(sg_game* game);                                        /* once a frame: tells the game (keys 251..255, signals.h) */
bool ow_mine(sg_game* game);                                         /* does whoever plays here own it */
bool ow_seat(sg_game* game, uint32_t slot);                          /* and whoever sits there: the host knows it of everybody, a guest of itself and of the host */
bool ow_hears(sg_game* game, uint32_t from);                         /* may a message of the owners' pages come from there */
sg_result ow_send(sg_game* game, int32_t to, const void* bytes, uint32_t len);      /* sg_net_app_send, but only to owners; SG_OK also when there is none to send it to */
#endif
