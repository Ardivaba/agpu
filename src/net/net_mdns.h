/*
 * net_mdns.h — a small mDNS / DNS-SD responder and browser for one service type, "_sgpu._udp.local" (internal;
 * net_mdns.c). What Bonjour is on Apple (net_lan.c uses dns_sd there), for Android, Linux and Windows: hosts publish
 * PTR / SRV / TXT / A records on 224.0.0.251:5353, listeners query and collect them. Speaks plain RFC 6762 / 6763, so
 * an Android host shows up in an iPhone's Bonjour list and the other way round. Polled, no threads.
 * Android: the player holds a Wi-Fi MulticastLock (android/player/main.c), or the Wi-Fi driver filters multicast.
 */
#ifndef SGPU_NET_MDNS_H
#define SGPU_NET_MDNS_H

#include <stdint.h>

typedef struct sg_net_mdns sg_net_mdns;

typedef struct sg_net_mdns_txt {     /* what a host publishes (the TXT keys of net_lan.c) */
    char     instance[64];           /* unique on the network: "name (port)" */
    uint16_t port;
    uint32_t ip;                     /* host order; 0 = this machine's LAN address */
    char     txt[400];               /* "h=...\np=...\n..." one key=value per line */
} sg_net_mdns_txt;

/* found(user, ip, port, txt lines) for every complete instance seen (again on each refresh), gone when it says goodbye */
typedef void (*sg_net_mdns_found)(void* user, uint32_t ip, uint16_t port, const char* txt);

sg_net_mdns* sg_net_mdns_open(sg_net_mdns_found found, void* user);   /* NULL if 5353 / the group can't be joined */
void         sg_net_mdns_close(sg_net_mdns* m);
void         sg_net_mdns_publish(sg_net_mdns* m, const sg_net_mdns_txt* t);   /* NULL = goodbye + stop */
void         sg_net_mdns_browse(sg_net_mdns* m, int on);
void         sg_net_mdns_poll(sg_net_mdns* m, double now_ms);

#endif
