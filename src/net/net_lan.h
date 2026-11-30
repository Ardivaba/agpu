/* net_lan.h — LAN discovery by UDP broadcast (internal; see net_lan.c). */
#ifndef SGPU_NET_LAN_H
#define SGPU_NET_LAN_H

#include <stdint.h>
#include "sgpu.h"

#define SG_NET_LAN_PORT 27013

typedef struct sg_net_lan sg_net_lan;

typedef struct sg_net_lan_announce {
    char     name[32];
    char     code[16];
    uint16_t port;               /* the game port to join */
    uint32_t players, max_players, room_state, platform, flags;   /* flags: 1 = browsers can join */
    uint64_t content_hash;
} sg_net_lan_announce;

sg_net_lan* sg_net_lan_open(void);                 /* binds the shared discovery port; NULL if that fails */
void        sg_net_lan_close(sg_net_lan* l);
void        sg_net_lan_set_announce(sg_net_lan* l, const sg_net_lan_announce* a);   /* NULL = stop announcing */
void        sg_net_lan_query(sg_net_lan* l);       /* ask hosts to announce now */
int         sg_net_lan_poll(sg_net_lan* l);        /* 1 when the list changed */
uint32_t    sg_net_lan_games(sg_net_lan* l, sg_net_lan_game* out, uint32_t max, uint64_t content_hash);

#endif
