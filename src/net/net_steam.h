/*
 * net_steam.h — sessions through Steam (net_steam.c): a host opens a lobby that carries its join code, joiners find it
 * by that code or in their friends' list and enter it, and the datagrams go through ISteamNetworkingMessages: straight from peer to
 * peer where Steam can punch through the NATs, over Valve's relays where it can't. An sg_net_transport like any other.
 *
 * "sgpu": { "net": { "steam": 809710 } } turns it on (the game's app id on Steam; 480 is Valve's public test app). steam_api64.dll is loaded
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
/* How often Steam's own window over the game has opened or closed (Shift + Tab). It takes the keyboard and the mouse, and what was down in the game when it
   opened never comes up there: whoever has keys lets go of them each time this grows. */
uint32_t sg_net_steam_overlay(void);
void sg_net_steam_transport(sg_net_transport* t);
void sg_net_steam_addr(uint64_t steam_id, sg_net_addr* a);
/* who has this address; 0: it isn't one of ours. me: who is signed in here, 0 while Steam isn't open */
uint64_t sg_net_steam_whose(const sg_net_addr* a);
uint64_t sg_net_steam_me(void);
/* A word between the two that isn't the game's: which addresses each has at home and in a VPN, so that they can try to play without Steam between them. It goes the
   same way as the datagrams, to somebody who is in the same lobby, and nobody else reads it. heard: the next one that came, 0: none. pump: nothing polls the transport yet. */
#define SG_NET_STEAM_WORD 64
void     sg_net_steam_word(uint64_t to, const void* bytes, uint32_t len);
uint32_t sg_net_steam_heard(uint64_t* from, uint8_t out[SG_NET_STEAM_WORD], int pump);

typedef struct sg_net_steam_room {
    char     name[32], code[16];
    uint64_t content_hash, host, lobby;   /* host: its Steam id (filled in by the module, as the lobby is) */
    uint32_t players, max_players, room_state, platform;
} sg_net_steam_room;

/* Opens the lobby, and keeps what it says up to date: call every frame while hosting. hidden: only by an invitation. friends: nobody but the host's friends
   on Steam and who is invited sees it or comes in; its code works for them as well. */
void sg_net_steam_host(const sg_net_steam_room* room, int hidden, int friends);
void sg_net_steam_unhost(void);

/* Looks for a lobby with this code. poll: 1 = found, 0 = still asking, -1 = nobody has it. */
void sg_net_steam_find(const char* code, uint64_t content_hash);
int  sg_net_steam_found(sg_net_steam_room* out);

/* Joining: one enters the lobby, and then the host lets one's datagrams in (nobody else's). entered: 1 = in, *host is who to talk to; 0 = still asking;
   -1 = no, *why is a SG_NETC_REASON_*. leave: out of the lobby again, or never mind. */
void sg_net_steam_enter(uint64_t lobby);
int  sg_net_steam_entered(uint64_t* host, uint32_t* why);
void sg_net_steam_leave(void);
/* 1: the lobby one is in still has its host in it; 0: the host is gone (perhaps it has opened another); -1: one isn't in it any more oneself, who knows. */
int  sg_net_steam_host_there(void);
/* The lobby this friend is in, 0 = none. */
uint64_t sg_net_steam_lobby_of(uint64_t friend_id);
/* Friends who host a game of this app right now. */
uint32_t sg_net_steam_friends(sg_net_steam_room* out, uint32_t max);
/* How the way over Steam did since this was last asked, the worst of what it said once a second for everybody one talks to; 0: nobody. */
typedef struct sg_net_steam_link {
    int    links, relayed, ping, waiting, rate;       /* links: how often it was asked; waiting: bytes in its queue; rate: bytes a second it lets out */
    float  quality;                                   /* the part of the packets that arrive, 0 to 1, the worse of the two directions; below 0: not known */
    double queue_ms;                                  /* how long a datagram would have waited in that queue */
} sg_net_steam_link;
int  sg_net_steam_measured(sg_net_steam_link* out);
/* A friend's "Join game" / an accepted invitation: the lobby, once. */
uint64_t sg_net_steam_invited(void);

#endif
