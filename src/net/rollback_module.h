/*
 * rollback_module.h — what the net module (net_module.c) and the rollback module (rollback_module.c) tell each other.
 * Internal. A game is in rollback mode when project.json says "sgpu": { "net": { "mode": "rollback" } }; then the net
 * module keeps the session (handshake, slots, messages, the delta snapshot pipeline) and hands everything rollback needs
 * over here, and it stops doing its state-sync work (periodic snapshots, the raw input record, snapshot uploads).
 */
#ifndef SGPU_NET_ROLLBACK_MODULE_H
#define SGPU_NET_ROLLBACK_MODULE_H

#include <stdint.h>
#include "game/module.h"
#include "net/net.h"

#define RBM_MSG_MAGIC 0x42524753u   /* "SGRB": rollback's reliable messages inside net messages */

/* 1 when the game runs rollback (project mode "rollback"). */
int  rbm_active(sg_game* game);
/* A session began (host: after sg_netc_host; client: on_connected with our slot) / ended. */
void rbm_session_start(sg_game* game, sg_netc* net, int role, uint32_t local_slot);
void rbm_session_stop(sg_game* game);
/* client: the connection dropped and the net module is retrying: no ticks until the rejoin's first correction */
void rbm_session_hold(sg_game* game);
/* host: a client took / left a seat */
void rbm_player_joined(sg_game* game, uint32_t slot);
void rbm_player_left(sg_game* game, uint32_t slot);
/* transport traffic: returns 1 when a reliable message was rollback's */
int  rbm_message(sg_game* game, uint32_t slot, const void* bytes, uint32_t len);
void rbm_datagram(sg_game* game, uint32_t slot, const void* bytes, uint32_t len);
/* client: a snapshot arrived (rollback: a correction of `tick`) */
void rbm_snapshot(sg_game* game, uint64_t tick, const void* bytes, uint32_t len);

/* what rollback counts (0: the game has none) */
struct rb_stats;
int  rbm_stats(sg_game* game, struct rb_stats* out);

/* a replay (SGPU_ROLLBACK_REPLAY) answers sg_net_player_info_get / sg_net_get_info from its log: 1 = filled */
int  rbm_replay_player_info(sg_game* game, uint32_t slot, sg_net_player_info* p);
int  rbm_replay_net_info(sg_game* game, sg_net_info* i);

/* net_module.c, for rollback: record the replicated resources as they are now (inside a frame) as a snapshot of `tick`
   and send it when its readback lands; load a snapshot blob into the live resources (recorded into cmd). */
void net_module_record_snapshot(sg_game* game, VkCommandBuffer cmd, uint64_t tick);
void net_module_apply_snapshot(sg_game* game, VkCommandBuffer cmd, const void* bytes, uint32_t len);

#endif
