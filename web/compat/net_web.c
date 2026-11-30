/* net_web.c — the virtual UDP sockets of net_web.h, on top of Module.sgpuNet (web/js/net.js). */
#include <emscripten.h>
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/types.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <netdb.h>
#include <fcntl.h>

#define SGW_SOCK_BASE 0x4000

typedef struct sgw_sock { int used, family; uint16_t port; } sgw_sock;
static sgw_sock g_socks[16];

EM_JS(int, sgw_js_open, (int sock), { return Module.sgpuNet ? Module.sgpuNet.open(sock) : -1; });
EM_JS(int, sgw_js_bind, (int sock, int port), { return Module.sgpuNet.bind(sock, port); });
EM_JS(int, sgw_js_send, (int sock, uint32_t ip, int port, const uint8_t* data, int len), {
    return Module.sgpuNet.send(sock, ip >>> 0, port, HEAPU8.subarray(data, data + len));
});
/* -> length, or -1 when nothing is queued; fills *ip, *port */
EM_JS(int, sgw_js_recv, (int sock, uint8_t* buf, int cap, uint32_t* ip, int* port), {
    var d = Module.sgpuNet.recv(sock);
    if (!d) return -1;
    var n = Math.min(cap, d.data.length);
    HEAPU8.set(d.data.subarray(0, n), buf);
    HEAPU32[ip >> 2] = d.ip >>> 0;
    HEAP32[port >> 2] = d.port;
    return n;
});
EM_JS(void, sgw_js_close, (int sock), { if (Module.sgpuNet) Module.sgpuNet.close(sock); });
/* a join code, "ip:port" or a provider room name -> the host's virtual address (and the page starts connecting to it) */
EM_JS(uint32_t, sgw_js_resolve, (const char* name), { return Module.sgpuNet ? Module.sgpuNet.resolve(UTF8ToString(name)) >>> 0 : 0; });

static sgw_sock* get(int s) { return s >= SGW_SOCK_BASE && s < SGW_SOCK_BASE + 16 && g_socks[s - SGW_SOCK_BASE].used ? &g_socks[s - SGW_SOCK_BASE] : NULL; }

int sgw_socket(int family, int type, int protocol)
{
    (void)type; (void)protocol;
    for (int i = 0; i < 16; i++) {
        if (g_socks[i].used) continue;
        if (sgw_js_open(SGW_SOCK_BASE + i) < 0) { errno = EAFNOSUPPORT; return -1; }
        g_socks[i].used = 1;
        g_socks[i].family = family;
        g_socks[i].port = 0;
        return SGW_SOCK_BASE + i;
    }
    errno = EMFILE;
    return -1;
}

static int addr_of(const struct sockaddr* a, uint32_t* ip, int* port)
{
    if (a->sa_family == AF_INET) {
        const struct sockaddr_in* s = (const struct sockaddr_in*)a;
        *ip = ntohl(s->sin_addr.s_addr); *port = ntohs(s->sin_port);
        return 1;
    }
    if (a->sa_family == AF_INET6) {
        const struct sockaddr_in6* s = (const struct sockaddr_in6*)a;
        const uint8_t* b = s->sin6_addr.s6_addr;
        *ip = ((uint32_t)b[12] << 24) | ((uint32_t)b[13] << 16) | ((uint32_t)b[14] << 8) | b[15];
        *port = ntohs(s->sin6_port);
        return 1;
    }
    return 0;
}

static socklen_t put_addr(int family, uint32_t ip, int port, struct sockaddr* out, socklen_t cap)
{
    if (family == AF_INET6) {
        struct sockaddr_in6 a;
        memset(&a, 0, sizeof a);
        a.sin6_family = AF_INET6;
        a.sin6_port = htons((uint16_t)port);
        a.sin6_addr.s6_addr[10] = 0xff; a.sin6_addr.s6_addr[11] = 0xff;   /* v4-mapped */
        a.sin6_addr.s6_addr[12] = (uint8_t)(ip >> 24); a.sin6_addr.s6_addr[13] = (uint8_t)(ip >> 16);
        a.sin6_addr.s6_addr[14] = (uint8_t)(ip >> 8); a.sin6_addr.s6_addr[15] = (uint8_t)ip;
        memcpy(out, &a, cap < sizeof a ? cap : sizeof a);
        return sizeof a;
    }
    struct sockaddr_in a;
    memset(&a, 0, sizeof a);
    a.sin_family = AF_INET;
    a.sin_port = htons((uint16_t)port);
    a.sin_addr.s_addr = htonl(ip);
    memcpy(out, &a, cap < sizeof a ? cap : sizeof a);
    return sizeof a;
}

int sgw_bind(int s, const struct sockaddr* addr, socklen_t len)
{
    (void)len;
    sgw_sock* k = get(s);
    if (!k) { errno = EBADF; return -1; }
    uint32_t ip; int port;
    if (!addr_of(addr, &ip, &port)) { errno = EAFNOSUPPORT; return -1; }
    int bound = sgw_js_bind(s, port);
    if (bound < 0) { errno = EADDRINUSE; return -1; }
    k->port = (uint16_t)bound;
    return 0;
}

ssize_t sgw_sendto(int s, const void* data, size_t len, int flags, const struct sockaddr* to, socklen_t tolen)
{
    (void)flags; (void)tolen;
    if (!get(s)) { errno = EBADF; return -1; }
    uint32_t ip; int port;
    if (!addr_of(to, &ip, &port)) { errno = EAFNOSUPPORT; return -1; }
    sgw_js_send(s, ip, port, data, (int)len);
    return (ssize_t)len;   /* datagrams: a dropped one is just lost, as on UDP */
}

ssize_t sgw_recvfrom(int s, void* buf, size_t cap, int flags, struct sockaddr* from, socklen_t* fromlen)
{
    (void)flags;
    sgw_sock* k = get(s);
    if (!k) { errno = EBADF; return -1; }
    uint32_t ip = 0; int port = 0;
    int n = sgw_js_recv(s, buf, (int)cap, &ip, &port);
    if (n < 0) { errno = EWOULDBLOCK; return -1; }
    if (from && fromlen) *fromlen = put_addr(k->family, ip, port, from, *fromlen);
    return n;
}

int sgw_getsockname(int s, struct sockaddr* addr, socklen_t* len)
{
    sgw_sock* k = get(s);
    if (!k) { errno = EBADF; return -1; }
    *len = put_addr(k->family, 0, k->port, addr, *len);
    return 0;
}

int sgw_setsockopt(int s, int level, int name, const void* value, socklen_t len) { (void)s; (void)level; (void)name; (void)value; (void)len; return 0; }

int sgw_fcntl(int s, int cmd, ...)
{
    (void)s;
    return cmd == F_GETFL ? 0 : 0;   /* always non-blocking */
}

int sgw_close(int s)
{
    sgw_sock* k = get(s);
    if (!k) return 0;
    sgw_js_close(s);
    k->used = 0;
    return 0;
}

int sgw_getaddrinfo(const char* node, const char* service, const struct addrinfo* hints, struct addrinfo** res)
{
    (void)hints;
    uint32_t ip = 0;
    if (node && node[0]) {
        struct in_addr a;
        if (inet_pton(AF_INET, node, &a) == 1 && hints && (hints->ai_flags & AI_PASSIVE)) ip = ntohl(a.s_addr);
        else if (inet_pton(AF_INET, node, &a) == 1) {   /* a native host by address: the page signals it directly */
            char hp[96];
            snprintf(hp, sizeof hp, "%s:%s", node, service ? service : "27015");
            ip = sgw_js_resolve(hp);
        } else ip = sgw_js_resolve(node);
        if (!ip) return EAI_NONAME;
    }
    int port = service ? atoi(service) : 0;
    struct addrinfo* ai = calloc(1, sizeof *ai + sizeof(struct sockaddr_in));
    struct sockaddr_in* sa = (struct sockaddr_in*)(ai + 1);
    sa->sin_family = AF_INET;
    sa->sin_port = htons((uint16_t)port);
    sa->sin_addr.s_addr = htonl(ip);
    ai->ai_family = AF_INET;
    ai->ai_socktype = SOCK_DGRAM;
    ai->ai_protocol = IPPROTO_UDP;
    ai->ai_addr = (struct sockaddr*)sa;
    ai->ai_addrlen = sizeof *sa;
    *res = ai;
    return 0;
}

void sgw_freeaddrinfo(struct addrinfo* res) { free(res); }
