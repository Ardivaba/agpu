/*
 * net_web.h — force-included into src/net/net.c for the web build: its UDP socket calls go to a virtual datagram
 * layer (net_web.c + web/js/net.js) carried by WebRTC data channels (unordered, no retransmits — UDP-like).
 * net.c is unchanged: host/join/handshake/snapshots/reliable messages all work on top of it as on real UDP.
 *
 * Addresses: the host is 10.255.0.1:<port>; clients appear to the host as 10.0.x.y:40000. A join address is a room
 * code ("ABCD12" or "ABCD12:27015"), which getaddrinfo resolves to the host after asking the page to connect.
 */
#ifndef SGPU_WEB_NET_WEB_H
#define SGPU_WEB_NET_WEB_H

#include <stddef.h>
#include <sys/types.h>
#include <sys/socket.h>
#include <netdb.h>

#define socket       sgw_socket
#define bind         sgw_bind
#define sendto       sgw_sendto
#define recvfrom     sgw_recvfrom
#define getsockname  sgw_getsockname
#define setsockopt   sgw_setsockopt
#define fcntl        sgw_fcntl
#define close        sgw_close
#define getaddrinfo  sgw_getaddrinfo
#define freeaddrinfo sgw_freeaddrinfo

int sgw_socket(int family, int type, int protocol);
int sgw_bind(int s, const struct sockaddr* addr, socklen_t len);
ssize_t sgw_sendto(int s, const void* data, size_t len, int flags, const struct sockaddr* to, socklen_t tolen);
ssize_t sgw_recvfrom(int s, void* buf, size_t cap, int flags, struct sockaddr* from, socklen_t* fromlen);
int sgw_getsockname(int s, struct sockaddr* addr, socklen_t* len);
int sgw_setsockopt(int s, int level, int name, const void* value, socklen_t len);
int sgw_fcntl(int s, int cmd, ...);
int sgw_close(int s);
int sgw_getaddrinfo(const char* node, const char* service, const struct addrinfo* hints, struct addrinfo** res);
void sgw_freeaddrinfo(struct addrinfo* res);

#endif
