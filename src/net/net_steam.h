/*
 * net_steam.h — sessions through Steam (net_steam.c): a host opens a lobby that carries its join code, joiners find it
 * by that code or in their friends' list, and the datagrams go through ISteamNetworkingMessages: straight from peer to
 * peer where Steam can punch through the NATs, over Valve's relays where it can't. An sg_net_transport like any other.
 *
 * "sgpu": { "net": { "steam": 480 } } turns it on (an app id; 480 is Valve's public test app). steam_api64.dll is loaded
 * from the runtime's folder when a session first needs it: without the file, without Steam running, on the web and on
 * other platforms every call here just says no and the other transports carry on. Main thread only.
 */
#ifndef SGPU_NET_STEAM_H
#define SGPU_NET_STEAM_H

#include "sgpu.h"

/* Steam is there and signed in (tries to start the API, at most every 5 s). */
int  sg_net_steam_open(uint32_t app_id);
/* The name this player has on Steam, UTF-8; NULL while Steam isn't open. */
const char* sg_net_steam_name(void);
/* Its callbacks: once per frame while open. */
void sg_net_steam_poll(void);
void sg_net_steam_transport(sg_net_transport* t);
void sg_net_steam_addr(uint64_t steam_id, sg_net_addr* a);

typedef struct sg_net_steam_room {
    char     name[32], code[16];
    uint64_t content_hash, host;       /* host: its Steam id (filled in by the module when hosting) */
    uint32_t players, max_players, room_state, platform;
} sg_net_steam_room;

/* Opens the lobby, and keeps what it says up to date: call every frame while hosting. hidden: only found by its code. */
void sg_net_steam_host(const sg_net_steam_room* room, int hidden);
void sg_net_steam_unhost(void);

/* Looks for a lobby with this code. poll: 1 = found, 0 = still asking, -1 = nobody has it. */
void sg_net_steam_find(const char* code, uint64_t content_hash);
int  sg_net_steam_found(sg_net_steam_room* out);

/* Who we are joining (its datagrams are let in); 0 = done with it. */
void sg_net_steam_expect(uint64_t host);
/* Friends who host a game of this app right now. */
uint32_t sg_net_steam_friends(sg_net_steam_room* out, uint32_t max);
/* A friend's "Join game" / an accepted invitation: the host's Steam id, once. */
uint64_t sg_net_steam_invited(void);

#endif
