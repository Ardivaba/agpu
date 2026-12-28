/*
 * net_udp.h — the UDP datagram transport (internal). One non-blocking socket (dual-stack IPv6 when available), polled
 * from the game thread, exposed to net.c as an sg_net_transport. Addresses are sg_net_addr in the normalized form
 * 'U' · family (4 / 6) · port (big endian) · IP bytes, so equal endpoints compare equal byte for byte (IPv4-mapped IPv6
 * addresses are stored as IPv4).
 *
 * A filter sees every datagram first: the LAN discovery and the browser signalling probe share the port that way.
 * On the web the socket calls go to web/compat/net_web.h (WebRTC data channels under virtual addresses).
 */
#ifndef SGPU_NET_UDP_H
#define SGPU_NET_UDP_H

#include <stdint.h>
#include <stddef.h>
#include "sgpu.h"

typedef struct sg_net_udp sg_net_udp;

/* family: 0 = dual stack (IPv6 socket accepting IPv4, IPv4 when IPv6 is missing), 4, 6. bind_address NULL = any.
   port 0 = ephemeral. */
sg_result sg_net_udp_open(const char* bind_address, uint16_t port, int family, sg_net_udp** out);
void      sg_net_udp_close(sg_net_udp* u);
uint16_t  sg_net_udp_port(const sg_net_udp* u);
int       sg_net_udp_family(const sg_net_udp* u);                 /* 4 or 6 */
void      sg_net_udp_transport(sg_net_udp* u, sg_net_transport* out);
int32_t   sg_net_udp_send(sg_net_udp* u, const sg_net_addr* to, const void* data, uint32_t len);
/* one datagram not taken by the filter: length, or -1 when the socket is drained */
int32_t   sg_net_udp_recv(sg_net_udp* u, sg_net_addr* from, void* buf, uint32_t cap);
/* filter(user, from, data, len) returns 1 when it consumed the datagram */
typedef int (*sg_net_udp_filter)(void* user, const sg_net_addr* from, const uint8_t* data, uint32_t len);
void      sg_net_udp_set_filter(sg_net_udp* u, sg_net_udp_filter fn, void* user);
int       sg_net_udp_set_broadcast(sg_net_udp* u, int on);
int       sg_net_udp_set_reuse(sg_net_udp* u);                    /* before binding is too late: see open_reuse */
sg_result sg_net_udp_open_shared(uint16_t port, sg_net_udp** out);  /* IPv4, SO_REUSEADDR + SO_REUSEPORT, broadcast on */

/* "host", "host:port", "[v6]:port" → address (prefers IPv4). Resolves synchronously. 1 = ok. */
int       sg_net_udp_resolve(const char* address, uint16_t default_port, sg_net_addr* out);
int       sg_net_addr_from_ipv4(uint32_t ip, uint16_t port, sg_net_addr* out);   /* ip in host order */
int       sg_net_addr_ipv4(const sg_net_addr* a, uint32_t* ip, uint16_t* port);  /* 1 if an IPv4 UDP address */
uint16_t  sg_net_addr_port(const sg_net_addr* a);
void      sg_net_addr_string(const sg_net_addr* a, char* out, size_t cap);       /* "1.2.3.4:27015", "[::1]:27015" */
int       sg_net_addr_equal(const sg_net_addr* a, const sg_net_addr* b);
/* This machine's best LAN IPv4 (the interface a default route would use), host order; 0 if none. */
uint32_t  sg_net_local_ipv4(void);
uint32_t  sg_net_local_ipv4_to(uint32_t ip);          /* ... the one this machine would use to reach ip (a VPN has one of its own) */
int       sg_net_ipv4_private(uint32_t ip);                       /* 10/8, 172.16/12, 192.168/16, 100.64/10, 127/8, 169.254/16 */
/* Windows socket startup refcount (no-ops elsewhere) */
int       sg_net_sock_startup(void);
void      sg_net_sock_cleanup(void);

#endif
