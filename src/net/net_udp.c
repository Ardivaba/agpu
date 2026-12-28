/*
 * net_udp.c — the UDP datagram transport (see net_udp.h). Native: BSD sockets / WinSock. Web: the same calls land in
 * web/compat/net_web.h's virtual sockets (force-included by tools/web/build.mjs).
 */
#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <winsock2.h>
#  include <ws2tcpip.h>
#  include <windows.h>
#  ifdef _MSC_VER
#    pragma comment(lib, "ws2_32")
#  endif
typedef SOCKET udp_socket;
#  define UDP_BAD INVALID_SOCKET
#  define udp_closesocket closesocket
#  define udp_err() WSAGetLastError()
#  define UDP_ECONNRESET WSAECONNRESET
#  define UDP_EMSGSIZE WSAEMSGSIZE
#  ifndef SIO_UDP_CONNRESET
#    define SIO_UDP_CONNRESET _WSAIOW(IOC_VENDOR, 12)
#  endif
#else
#  include <sys/types.h>
#  include <sys/socket.h>
#  include <netinet/in.h>
#  include <arpa/inet.h>
#  include <netdb.h>
#  include <fcntl.h>
#  include <unistd.h>
#  include <errno.h>
typedef int udp_socket;
#  define UDP_BAD (-1)
#  define udp_closesocket close
#  define udp_err() errno
#  define UDP_ECONNRESET ECONNRESET
#  define UDP_EMSGSIZE EMSGSIZE
#endif

#include "net_udp.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

struct sg_net_udp {
    udp_socket sock;
    int        family;            /* AF_INET / AF_INET6 */
    uint16_t   port;
    sg_net_udp_filter filter;
    void*      filter_user;
};

#if defined(_WIN32)
static int g_wsa_refs;
#endif

int sg_net_sock_startup(void)
{
#if defined(_WIN32)
    if (g_wsa_refs++ == 0) {
        WSADATA wsa;
        if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) { g_wsa_refs = 0; return 0; }
    }
#endif
    return 1;
}

void sg_net_sock_cleanup(void)
{
#if defined(_WIN32)
    if (g_wsa_refs > 0 && --g_wsa_refs == 0) WSACleanup();
#endif
}

/* ------------------------------------------------------------------ addresses */

static void addr_from_sockaddr(const struct sockaddr* sa, sg_net_addr* out)
{
    memset(out, 0, sizeof *out);
    if (sa->sa_family == AF_INET) {
        const struct sockaddr_in* s = (const struct sockaddr_in*)sa;
        out->data[0] = 'U'; out->data[1] = 4;
        memcpy(out->data + 2, &s->sin_port, 2);
        memcpy(out->data + 4, &s->sin_addr, 4);
        out->len = 8;
    } else if (sa->sa_family == AF_INET6) {
        const struct sockaddr_in6* s = (const struct sockaddr_in6*)sa;
        const uint8_t* b = (const uint8_t*)&s->sin6_addr;
        static const uint8_t mapped[12] = { 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff };
        if (memcmp(b, mapped, 12) == 0) {
            out->data[0] = 'U'; out->data[1] = 4;
            memcpy(out->data + 2, &s->sin6_port, 2);
            memcpy(out->data + 4, b + 12, 4);
            out->len = 8;
        } else {
            out->data[0] = 'U'; out->data[1] = 6;
            memcpy(out->data + 2, &s->sin6_port, 2);
            memcpy(out->data + 4, b, 16);
            out->len = 20;
        }
    }
}

/* for a socket of `family` (an IPv6 socket reaches IPv4 peers through mapped addresses) */
static int addr_to_sockaddr(const sg_net_addr* a, int family, struct sockaddr_storage* ss, int* len)
{
    memset(ss, 0, sizeof *ss);
    if (a->len < 8 || a->data[0] != 'U') return 0;
    if (a->data[1] == 4 && family == AF_INET) {
        struct sockaddr_in* s = (struct sockaddr_in*)ss;
        s->sin_family = AF_INET;
        memcpy(&s->sin_port, a->data + 2, 2);
        memcpy(&s->sin_addr, a->data + 4, 4);
        *len = sizeof *s;
        return 1;
    }
    if (family != AF_INET6) return 0;
    struct sockaddr_in6* s = (struct sockaddr_in6*)ss;
    s->sin6_family = AF_INET6;
    memcpy(&s->sin6_port, a->data + 2, 2);
    uint8_t* b = (uint8_t*)&s->sin6_addr;
    if (a->data[1] == 4) { b[10] = 0xff; b[11] = 0xff; memcpy(b + 12, a->data + 4, 4); }
    else if (a->len >= 20) memcpy(b, a->data + 4, 16);
    else return 0;
    *len = sizeof *s;
    return 1;
}

int sg_net_addr_from_ipv4(uint32_t ip, uint16_t port, sg_net_addr* out)
{
    memset(out, 0, sizeof *out);
    out->data[0] = 'U'; out->data[1] = 4;
    out->data[2] = (uint8_t)(port >> 8); out->data[3] = (uint8_t)port;
    out->data[4] = (uint8_t)(ip >> 24); out->data[5] = (uint8_t)(ip >> 16); out->data[6] = (uint8_t)(ip >> 8); out->data[7] = (uint8_t)ip;
    out->len = 8;
    return 1;
}

int sg_net_addr_ipv4(const sg_net_addr* a, uint32_t* ip, uint16_t* port)
{
    if (!a || a->len != 8 || a->data[0] != 'U' || a->data[1] != 4) return 0;
    if (ip) *ip = ((uint32_t)a->data[4] << 24) | ((uint32_t)a->data[5] << 16) | ((uint32_t)a->data[6] << 8) | a->data[7];
    if (port) *port = (uint16_t)((a->data[2] << 8) | a->data[3]);
    return 1;
}

uint16_t sg_net_addr_port(const sg_net_addr* a)
{
    if (!a || a->len < 8 || a->data[0] != 'U') return 0;
    return (uint16_t)((a->data[2] << 8) | a->data[3]);
}

int sg_net_addr_equal(const sg_net_addr* a, const sg_net_addr* b)
{
    return a->len == b->len && a->len <= sizeof a->data && memcmp(a->data, b->data, a->len) == 0;
}

void sg_net_addr_string(const sg_net_addr* a, char* out, size_t cap)
{
    if (!cap) return;
    out[0] = 0;
    if (!a || a->len < 8) return;
    if (a->data[0] != 'U') { snprintf(out, cap, "%c#%u", a->data[0] ? a->data[0] : '?', a->len > 4 ? (unsigned)(a->data[1] | a->data[2] << 8 | a->data[3] << 16) : 0u); return; }
    uint16_t port = sg_net_addr_port(a);
    if (a->data[1] == 4) { snprintf(out, cap, "%u.%u.%u.%u:%u", a->data[4], a->data[5], a->data[6], a->data[7], port); return; }
    char ip[64] = "";
    struct in6_addr x;
    memcpy(&x, a->data + 4, 16);
    inet_ntop(AF_INET6, &x, ip, sizeof ip);
    snprintf(out, cap, "[%s]:%u", ip, port);
}

int sg_net_ipv4_private(uint32_t ip)
{
    return (ip >> 24) == 10 || (ip >> 20) == 0xAC1 || (ip >> 16) == 0xC0A8 || (ip >> 22) == (0x64400000u >> 22) ||
           (ip >> 24) == 127 || (ip >> 16) == 0xA9FE;
}

uint32_t sg_net_local_ipv4(void) { return sg_net_local_ipv4_to(0x08080808u); }      /* (for a public destination) */

uint32_t sg_net_local_ipv4_to(uint32_t to_ip)
{
    (void)to_ip;
    /* the source address the kernel picks for that destination (no packet is sent by connect on UDP) */
#if defined(SGPU_WEB)
    return 0;   /* a page has no address of its own (and its sockets are virtual) */
#endif
    if (!sg_net_sock_startup()) return 0;
    uint32_t ip = 0;
    udp_socket s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (s != UDP_BAD) {
        struct sockaddr_in to;
        memset(&to, 0, sizeof to);
        to.sin_family = AF_INET;
        to.sin_port = htons(9);
        to.sin_addr.s_addr = htonl(to_ip);
        if (connect(s, (struct sockaddr*)&to, sizeof to) == 0) {
            struct sockaddr_in me;
            socklen_t ml = sizeof me;
            if (getsockname(s, (struct sockaddr*)&me, &ml) == 0) ip = ntohl(me.sin_addr.s_addr);
        }
        udp_closesocket(s);
    }
    sg_net_sock_cleanup();
    return ip;
}

/* Splits "host", "host:port", "[v6]:port", "v6" into host + port. */
static int parse_address(const char* address, uint16_t def_port, char* host, size_t host_cap, uint16_t* port)
{
    *port = def_port;
    const char* p = address;
    while (*p == ' ') p++;
    const char* port_str = NULL;
    size_t hl;
    if (*p == '[') {
        const char* e = strchr(p, ']');
        if (!e) return 0;
        hl = (size_t)(e - p - 1);
        if (hl >= host_cap) return 0;
        memcpy(host, p + 1, hl);
        if (e[1] == ':') port_str = e + 2;
    } else {
        const char* c = strchr(p, ':');
        if (c && !strchr(c + 1, ':')) { hl = (size_t)(c - p); port_str = c + 1; }
        else hl = strlen(p);
        if (hl >= host_cap) return 0;
        memcpy(host, p, hl);
    }
    host[hl] = 0;
    while (hl && host[hl - 1] == ' ') host[--hl] = 0;
    if (!hl) return 0;
    if (port_str) {
        char* end;
        long v = strtol(port_str, &end, 10);
        if (end == port_str || v <= 0 || v > 65535) return 0;
        *port = (uint16_t)v;
    }
    return 1;
}

int sg_net_udp_resolve(const char* address, uint16_t default_port, sg_net_addr* out)
{
    char host[256];
    uint16_t port;
    if (!address || !parse_address(address, default_port, host, sizeof host, &port)) return 0;
    if (!sg_net_sock_startup()) return 0;
    struct addrinfo hints, *res = NULL;
    memset(&hints, 0, sizeof hints);
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_DGRAM;
    hints.ai_protocol = IPPROTO_UDP;
    char ps[8];
    snprintf(ps, sizeof ps, "%u", (unsigned)port);
    int ok = 0;
    if (getaddrinfo(host, ps, &hints, &res) == 0 && res) {
        struct addrinfo* pick = res;               /* prefer IPv4 (works with any host socket) */
        for (struct addrinfo* a = res; a; a = a->ai_next) if (a->ai_family == AF_INET) { pick = a; break; }
        addr_from_sockaddr(pick->ai_addr, out);
        ok = out->len != 0;
        freeaddrinfo(res);
    }
    sg_net_sock_cleanup();
    return ok;
}

/* ------------------------------------------------------------------ sockets */

static int set_nonblocking(udp_socket s)
{
#if defined(_WIN32)
    u_long on = 1;
    if (ioctlsocket(s, FIONBIO, &on) != 0) return 0;
    BOOL off = FALSE;
    DWORD ret = 0;
    WSAIoctl(s, SIO_UDP_CONNRESET, &off, sizeof off, NULL, 0, &ret, NULL, NULL); /* ignore ICMP port unreachable */
    return 1;
#else
    int fl = fcntl(s, F_GETFL, 0);
    return fl >= 0 && fcntl(s, F_SETFL, fl | O_NONBLOCK) == 0;
#endif
}

static udp_socket open_socket(int family, const struct sockaddr* bind_addr, int bind_len, int reuse)
{
    udp_socket s = socket(family, SOCK_DGRAM, IPPROTO_UDP);
    if (s == UDP_BAD) return s;
    if (family == AF_INET6) {
        int v6only = 0;
        setsockopt(s, IPPROTO_IPV6, IPV6_V6ONLY, (const char*)&v6only, sizeof v6only);
    }
    int buf = 8 << 20;
    setsockopt(s, SOL_SOCKET, SO_RCVBUF, (const char*)&buf, sizeof buf);
    setsockopt(s, SOL_SOCKET, SO_SNDBUF, (const char*)&buf, sizeof buf);
    if (reuse) {
        int on = 1;
        setsockopt(s, SOL_SOCKET, SO_REUSEADDR, (const char*)&on, sizeof on);
#ifdef SO_REUSEPORT
        setsockopt(s, SOL_SOCKET, SO_REUSEPORT, (const char*)&on, sizeof on);
#endif
        setsockopt(s, SOL_SOCKET, SO_BROADCAST, (const char*)&on, sizeof on);
    }
    if (bind(s, bind_addr, bind_len) != 0 || !set_nonblocking(s)) {
        udp_closesocket(s);
        return UDP_BAD;
    }
    return s;
}

static uint16_t socket_port(udp_socket s)
{
    struct sockaddr_storage ss;
    socklen_t len = sizeof ss;
    if (getsockname(s, (struct sockaddr*)&ss, &len) != 0) return 0;
    if (ss.ss_family == AF_INET) return ntohs(((struct sockaddr_in*)&ss)->sin_port);
    if (ss.ss_family == AF_INET6) return ntohs(((struct sockaddr_in6*)&ss)->sin6_port);
    return 0;
}

static sg_result udp_finish(udp_socket s, int family, sg_net_udp** out)
{
    sg_net_udp* u = (sg_net_udp*)calloc(1, sizeof *u);
    if (!u) { udp_closesocket(s); sg_net_sock_cleanup(); return SG_ERROR; }
    u->sock = s;
    u->family = family;
    u->port = socket_port(s);
    *out = u;
    return SG_OK;
}

sg_result sg_net_udp_open(const char* bind_address, uint16_t port, int family, sg_net_udp** out)
{
    *out = NULL;
    if (!sg_net_sock_startup()) return SG_ERROR_IO;
    udp_socket s = UDP_BAD;
    int fam = AF_INET;
    if (bind_address && *bind_address) {
        struct addrinfo hints, *res = NULL;
        memset(&hints, 0, sizeof hints);
        hints.ai_family = AF_UNSPEC;
        hints.ai_socktype = SOCK_DGRAM;
        hints.ai_flags = AI_PASSIVE | AI_NUMERICHOST;
        char ps[8];
        snprintf(ps, sizeof ps, "%u", (unsigned)port);
        if (getaddrinfo(bind_address, ps, &hints, &res) != 0 || !res) { sg_net_sock_cleanup(); return SG_ERROR_INVALID_ARG; }
        fam = res->ai_family;
        s = open_socket(fam, res->ai_addr, (int)res->ai_addrlen, 0);
        freeaddrinfo(res);
    } else {
        if (family != 4) {
            struct sockaddr_in6 a6;
            memset(&a6, 0, sizeof a6);
            a6.sin6_family = AF_INET6;
            a6.sin6_port = htons(port);
            s = open_socket(AF_INET6, (struct sockaddr*)&a6, sizeof a6, 0);      /* dual stack */
            fam = AF_INET6;
        }
        if (s == UDP_BAD && family != 6) {
            struct sockaddr_in a4;
            memset(&a4, 0, sizeof a4);
            a4.sin_family = AF_INET;
            a4.sin_port = htons(port);
            a4.sin_addr.s_addr = htonl(INADDR_ANY);
            s = open_socket(AF_INET, (struct sockaddr*)&a4, sizeof a4, 0);
            fam = AF_INET;
        }
    }
    if (s == UDP_BAD) { sg_net_sock_cleanup(); return SG_ERROR_IO; }
    return udp_finish(s, fam, out);
}

sg_result sg_net_udp_open_shared(uint16_t port, sg_net_udp** out)
{
    *out = NULL;
    if (!sg_net_sock_startup()) return SG_ERROR_IO;
    struct sockaddr_in a4;
    memset(&a4, 0, sizeof a4);
    a4.sin_family = AF_INET;
    a4.sin_port = htons(port);
    a4.sin_addr.s_addr = htonl(INADDR_ANY);
    udp_socket s = open_socket(AF_INET, (struct sockaddr*)&a4, sizeof a4, 1);
    if (s == UDP_BAD) { sg_net_sock_cleanup(); return SG_ERROR_IO; }
    return udp_finish(s, AF_INET, out);
}

void sg_net_udp_close(sg_net_udp* u)
{
    if (!u) return;
    if (u->sock != UDP_BAD) udp_closesocket(u->sock);
    free(u);
    sg_net_sock_cleanup();
}

uint16_t sg_net_udp_port(const sg_net_udp* u) { return u ? u->port : 0; }
int sg_net_udp_family(const sg_net_udp* u) { return u && u->family == AF_INET6 ? 6 : 4; }

int sg_net_udp_set_broadcast(sg_net_udp* u, int on)
{
    return u && setsockopt(u->sock, SOL_SOCKET, SO_BROADCAST, (const char*)&on, sizeof on) == 0;
}

int sg_net_udp_set_reuse(sg_net_udp* u) { (void)u; return 0; }

void sg_net_udp_set_filter(sg_net_udp* u, sg_net_udp_filter fn, void* user)
{
    if (!u) return;
    u->filter = fn;
    u->filter_user = user;
}

int32_t sg_net_udp_send(sg_net_udp* u, const sg_net_addr* to, const void* data, uint32_t len)
{
    struct sockaddr_storage ss;
    int sl;
    if (!u || !addr_to_sockaddr(to, u->family, &ss, &sl)) return -1;
    return (int32_t)sendto(u->sock, (const char*)data, (int)len, 0, (const struct sockaddr*)&ss, sl);
}

int32_t sg_net_udp_recv(sg_net_udp* u, sg_net_addr* from, void* buf, uint32_t cap)
{
    if (!u) return -1;
    for (int i = 0; i < 100000; i++) {
        struct sockaddr_storage ss;
        socklen_t fl = sizeof ss;
        int len = (int)recvfrom(u->sock, (char*)buf, (int)cap, 0, (struct sockaddr*)&ss, &fl);
        if (len < 0) {
            int e = udp_err();
            if (e == UDP_ECONNRESET || e == UDP_EMSGSIZE) continue;
            return -1;   /* would block (or a real error: try again next poll) */
        }
        addr_from_sockaddr((struct sockaddr*)&ss, from);
        if (!from->len) continue;
        if (u->filter && u->filter(u->filter_user, from, (const uint8_t*)buf, (uint32_t)len)) continue;
        return len;
    }
    return -1;
}

static int32_t tp_send(void* user, const sg_net_addr* to, const void* data, uint32_t len) { return sg_net_udp_send((sg_net_udp*)user, to, data, len); }
static int32_t tp_recv(void* user, sg_net_addr* from, void* buf, uint32_t cap) { return sg_net_udp_recv((sg_net_udp*)user, from, buf, cap); }

void sg_net_udp_transport(sg_net_udp* u, sg_net_transport* out)
{
    memset(out, 0, sizeof *out);
    out->size = sizeof *out;
    out->mtu = 1200;
    out->user = u;
#if defined(SGPU_WEB)
    out->name = "webrtc";              /* a page's "UDP" is web/js/net.js's WebRTC data channel */
    out->path = SG_NET_PATH_WEBRTC;
#else
    out->name = "udp";
    out->path = SG_NET_PATH_UDP;
#endif
    out->send = tp_send;
    out->recv = tp_recv;
}
