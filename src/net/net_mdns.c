/*
 * net_mdns.c — mDNS / DNS-SD for "_sgpu._udp.local" (see net_mdns.h). Responder: answers PTR queries for the type and
 * announces itself once a second while hosting (PTR + SRV + TXT + A in one response, TTL 120; a goodbye with TTL 0 when
 * it stops). Browser: queries the type every 1.5 s and assembles instances from answers and additional records.
 */
#include "net_mdns.h"
#include "net_udp.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if !defined(SGPU_WEB)

#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <winsock2.h>
#  include <ws2tcpip.h>
#  include <windows.h>
typedef SOCKET md_socket;
#  define MD_BAD INVALID_SOCKET
#  define md_close closesocket
#else
#  include <sys/types.h>
#  include <sys/socket.h>
#  include <netinet/in.h>
#  include <arpa/inet.h>
#  include <fcntl.h>
#  include <unistd.h>
typedef int md_socket;
#  define MD_BAD (-1)
#  define md_close close
#endif

#define MD_TYPE   "_sgpu._udp.local"
#define MD_GROUP  0xE00000FBu    /* 224.0.0.251 */
#define MD_PORT   5353
#define MD_SEEN   32

enum { T_A = 1, T_PTR = 12, T_TXT = 16, T_SRV = 33 };

typedef struct md_inst {          /* a browsed instance being assembled */
    int      used;
    char     name[128];           /* "<instance>._sgpu._udp.local" */
    char     target[128];
    uint16_t port;
    char     txt[400];
    uint32_t ip;
    int      have_srv, have_txt;
    double   seen;
} md_inst;

struct sg_net_mdns {
    md_socket sock;
    sg_net_mdns_found found;
    void*    user;
    int      publishing, browsing;
    sg_net_mdns_txt pub;
    char     host[64];            /* "<sgpu-xxxx>.local" */
    double   last_announce, last_query;
    md_inst  inst[MD_SEEN];
    struct { char name[128]; uint32_t ip; } a[MD_SEEN];   /* A records seen */
};

/* ------------------------------------------------------------------ DNS wire */

typedef struct wb { uint8_t p[1500]; uint32_t n; } wb;
static void put8(wb* w, uint32_t v) { if (w->n < sizeof w->p) w->p[w->n++] = (uint8_t)v; }
static void put16(wb* w, uint32_t v) { put8(w, v >> 8); put8(w, v); }
static void put32(wb* w, uint32_t v) { put16(w, v >> 16); put16(w, v); }
static void put_name(wb* w, const char* name)    /* dotted name, no compression */
{
    const char* s = name;
    while (*s) {
        const char* dot = strchr(s, '.');
        size_t l = dot ? (size_t)(dot - s) : strlen(s);
        if (l > 63) l = 63;
        put8(w, (uint32_t)l);
        for (size_t i = 0; i < l; i++) put8(w, (uint8_t)s[i]);
        s += l + (dot ? 1 : 0);
        if (!dot) break;
    }
    put8(w, 0);
}
/* resource record header; returns where rdlength goes */
static uint32_t put_rr(wb* w, const char* name, uint32_t type, int flush, uint32_t ttl)
{
    put_name(w, name);
    put16(w, type);
    put16(w, 1 | (flush ? 0x8000 : 0));
    put32(w, ttl);
    uint32_t at = w->n;
    put16(w, 0);
    return at;
}
static void end_rr(wb* w, uint32_t at) { uint32_t l = w->n - at - 2; w->p[at] = (uint8_t)(l >> 8); w->p[at + 1] = (uint8_t)l; }

/* reads a (possibly compressed) name at *pos into out (dotted); 0 on a bad name */
static int get_name(const uint8_t* d, uint32_t n, uint32_t* pos, char* out, size_t cap)
{
    uint32_t p = *pos, jumps = 0;
    int jumped = 0;
    size_t o = 0;
    out[0] = 0;
    for (;;) {
        if (p >= n) return 0;
        uint32_t l = d[p];
        if ((l & 0xC0) == 0xC0) {
            if (p + 1 >= n || ++jumps > 16) return 0;
            uint32_t off = (l & 0x3F) << 8 | d[p + 1];
            if (!jumped) *pos = p + 2;
            jumped = 1;
            p = off;
            continue;
        }
        p++;
        if (!l) break;
        if (p + l > n) return 0;
        if (o && o + 1 < cap) out[o++] = '.';
        for (uint32_t i = 0; i < l && o + 1 < cap; i++) out[o++] = (char)d[p + i];
        out[o] = 0;
        p += l;
    }
    if (!jumped) *pos = p;
    return 1;
}

static int ieq(const char* a, const char* b)
{
    for (; *a && *b; a++, b++) { char x = *a, y = *b; if (x >= 'A' && x <= 'Z') x += 32; if (y >= 'A' && y <= 'Z') y += 32; if (x != y) return 0; }
    return *a == *b;
}

/* ------------------------------------------------------------------ socket */

sg_net_mdns* sg_net_mdns_open(sg_net_mdns_found found, void* user)
{
    if (!sg_net_sock_startup()) return NULL;
    md_socket s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (s == MD_BAD) { sg_net_sock_cleanup(); return NULL; }
    int on = 1;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, (const char*)&on, sizeof on);
#ifdef SO_REUSEPORT
    setsockopt(s, SOL_SOCKET, SO_REUSEPORT, (const char*)&on, sizeof on);
#endif
    struct sockaddr_in a;
    memset(&a, 0, sizeof a);
    a.sin_family = AF_INET;
    a.sin_port = htons(MD_PORT);
    a.sin_addr.s_addr = htonl(INADDR_ANY);
    struct ip_mreq mr;
    memset(&mr, 0, sizeof mr);
    mr.imr_multiaddr.s_addr = htonl(MD_GROUP);
    uint32_t me = sg_net_local_ipv4();
    mr.imr_interface.s_addr = htonl(me ? me : INADDR_ANY);
    unsigned char ttl = 255, loop = 1;
    int ok = bind(s, (struct sockaddr*)&a, sizeof a) == 0 &&
             setsockopt(s, IPPROTO_IP, IP_ADD_MEMBERSHIP, (const char*)&mr, sizeof mr) == 0;
    setsockopt(s, IPPROTO_IP, IP_MULTICAST_TTL, (const char*)&ttl, sizeof ttl);
    setsockopt(s, IPPROTO_IP, IP_MULTICAST_LOOP, (const char*)&loop, sizeof loop);
    if (me) { struct in_addr ifa; ifa.s_addr = htonl(me); setsockopt(s, IPPROTO_IP, IP_MULTICAST_IF, (const char*)&ifa, sizeof ifa); }
#if defined(_WIN32)
    u_long nb = 1;
    ok = ok && ioctlsocket(s, FIONBIO, &nb) == 0;
#else
    int fl = fcntl(s, F_GETFL, 0);
    ok = ok && fl >= 0 && fcntl(s, F_SETFL, fl | O_NONBLOCK) == 0;
#endif
    if (!ok) { md_close(s); sg_net_sock_cleanup(); return NULL; }
    sg_net_mdns* m = (sg_net_mdns*)calloc(1, sizeof *m);
    if (!m) { md_close(s); sg_net_sock_cleanup(); return NULL; }
    m->sock = s;
    m->found = found;
    m->user = user;
    snprintf(m->host, sizeof m->host, "sgpu-%08x.local", (unsigned)(me ^ (uint32_t)(uintptr_t)m ^ (uint32_t)rand()));
    m->last_query = -1e9;
    return m;
}

static void send_group(sg_net_mdns* m, const wb* w)
{
    struct sockaddr_in to;
    memset(&to, 0, sizeof to);
    to.sin_family = AF_INET;
    to.sin_port = htons(MD_PORT);
    to.sin_addr.s_addr = htonl(MD_GROUP);
    sendto(m->sock, (const char*)w->p, (int)w->n, 0, (struct sockaddr*)&to, sizeof to);
}

/* PTR + SRV + TXT + A for our instance (ttl 0 = goodbye) */
static void announce(sg_net_mdns* m, uint32_t ttl)
{
    wb w;
    w.n = 0;
    put16(&w, 0); put16(&w, 0x8400); put16(&w, 0); put16(&w, 4); put16(&w, 0); put16(&w, 0);
    char inst[160];
    snprintf(inst, sizeof inst, "%s.%s", m->pub.instance, MD_TYPE);
    uint32_t at = put_rr(&w, MD_TYPE, T_PTR, 0, ttl); put_name(&w, inst); end_rr(&w, at);
    at = put_rr(&w, inst, T_SRV, 1, ttl); put16(&w, 0); put16(&w, 0); put16(&w, m->pub.port); put_name(&w, m->host); end_rr(&w, at);
    at = put_rr(&w, inst, T_TXT, 1, ttl);
    for (const char* s = m->pub.txt; *s; ) {
        const char* nl = strchr(s, '\n');
        size_t l = nl ? (size_t)(nl - s) : strlen(s);
        if (l > 255) l = 255;
        put8(&w, (uint32_t)l);
        for (size_t i = 0; i < l; i++) put8(&w, (uint8_t)s[i]);
        s += l + (nl ? 1 : 0);
        if (!nl) break;
    }
    end_rr(&w, at);
    uint32_t ip = m->pub.ip ? m->pub.ip : sg_net_local_ipv4();
    at = put_rr(&w, m->host, T_A, 1, ttl); put32(&w, ip ? ip : 0x7F000001u); end_rr(&w, at);
    send_group(m, &w);
}

static void query(sg_net_mdns* m)
{
    wb w;
    w.n = 0;
    put16(&w, 0); put16(&w, 0); put16(&w, 1); put16(&w, 0); put16(&w, 0); put16(&w, 0);
    put_name(&w, MD_TYPE);
    put16(&w, T_PTR);
    put16(&w, 1);
    send_group(m, &w);
}

static md_inst* inst_get(sg_net_mdns* m, const char* name, int create)
{
    md_inst* free_slot = NULL;
    for (int i = 0; i < MD_SEEN; i++) {
        if (m->inst[i].used && ieq(m->inst[i].name, name)) return &m->inst[i];
        if (!m->inst[i].used && !free_slot) free_slot = &m->inst[i];
    }
    if (!create || !free_slot) return NULL;
    memset(free_slot, 0, sizeof *free_slot);
    free_slot->used = 1;
    snprintf(free_slot->name, sizeof free_slot->name, "%s", name);
    return free_slot;
}

static void parse(sg_net_mdns* m, const uint8_t* d, uint32_t n, double now)
{
    if (n < 12) return;
    uint32_t flags = (uint32_t)d[2] << 8 | d[3];
    uint32_t qd = (uint32_t)d[4] << 8 | d[5], an = (uint32_t)d[6] << 8 | d[7], ns = (uint32_t)d[8] << 8 | d[9], ar = (uint32_t)d[10] << 8 | d[11];
    uint32_t pos = 12;
    char name[160];
    int asked = 0;
    for (uint32_t i = 0; i < qd; i++) {
        if (!get_name(d, n, &pos, name, sizeof name) || pos + 4 > n) return;
        uint32_t qt = (uint32_t)d[pos] << 8 | d[pos + 1];
        pos += 4;
        if ((qt == T_PTR || qt == 255) && ieq(name, MD_TYPE)) asked = 1;
    }
    if (!(flags & 0x8000)) {                              /* a query */
        if (asked && m->publishing) announce(m, 120);
        return;
    }
    if (!m->browsing) return;
    uint32_t total = an + ns + ar;
    for (uint32_t i = 0; i < total; i++) {
        if (!get_name(d, n, &pos, name, sizeof name) || pos + 10 > n) return;
        uint32_t type = (uint32_t)d[pos] << 8 | d[pos + 1];
        uint32_t ttl = (uint32_t)d[pos + 4] << 24 | (uint32_t)d[pos + 5] << 16 | (uint32_t)d[pos + 6] << 8 | d[pos + 7];
        uint32_t rl = (uint32_t)d[pos + 8] << 8 | d[pos + 9];
        pos += 10;
        if (pos + rl > n) return;
        uint32_t rd = pos;
        if (type == T_PTR && ieq(name, MD_TYPE)) {
            char target[160];
            uint32_t p2 = rd;
            if (get_name(d, n, &p2, target, sizeof target)) {
                md_inst* x = inst_get(m, target, ttl != 0);
                if (x && ttl == 0) x->used = 0;
                else if (x) x->seen = now;
            }
        } else if (type == T_SRV && rl >= 7) {
            md_inst* x = inst_get(m, name, 1);
            uint32_t p2 = rd + 6;
            if (x) {
                x->port = (uint16_t)(d[rd + 4] << 8 | d[rd + 5]);
                if (get_name(d, n, &p2, x->target, sizeof x->target)) x->have_srv = 1;
                x->seen = now;
            }
        } else if (type == T_TXT) {
            md_inst* x = inst_get(m, name, 1);
            if (x) {
                size_t o = 0;
                for (uint32_t p2 = rd; p2 < rd + rl; ) {
                    uint32_t l = d[p2++];
                    if (p2 + l > rd + rl) break;
                    if (o && o + 1 < sizeof x->txt) x->txt[o++] = '\n';
                    for (uint32_t k = 0; k < l && o + 1 < sizeof x->txt; k++) x->txt[o++] = (char)d[p2 + k];
                    p2 += l;
                }
                x->txt[o] = 0;
                x->have_txt = 1;
                x->seen = now;
            }
        } else if (type == T_A && rl == 4) {
            uint32_t ip = (uint32_t)d[rd] << 24 | (uint32_t)d[rd + 1] << 16 | (uint32_t)d[rd + 2] << 8 | d[rd + 3];
            int k = -1;
            for (int j = 0; j < MD_SEEN && k < 0; j++) if (m->a[j].name[0] && ieq(m->a[j].name, name)) k = j;
            for (int j = 0; j < MD_SEEN && k < 0; j++) if (!m->a[j].name[0]) k = j;
            if (k < 0) k = (int)(now) % MD_SEEN;
            snprintf(m->a[k].name, sizeof m->a[k].name, "%s", name);
            m->a[k].ip = ip;
        }
        pos = rd + rl;
    }
    /* every instance with SRV + TXT + an address is a game */
    for (int i = 0; i < MD_SEEN; i++) {
        md_inst* x = &m->inst[i];
        if (!x->used || !x->have_srv || !x->have_txt) continue;
        for (int j = 0; j < MD_SEEN; j++) if (m->a[j].name[0] && ieq(m->a[j].name, x->target)) x->ip = m->a[j].ip;
        if (x->ip && m->found && now - x->seen < 50.0) m->found(m->user, x->ip, x->port, x->txt);
    }
}

void sg_net_mdns_poll(sg_net_mdns* m, double now)
{
    if (!m) return;
    uint8_t buf[1500];
    for (int i = 0; i < 64; i++) {
        struct sockaddr_in from;
        socklen_t fl = sizeof from;
        int k = (int)recvfrom(m->sock, (char*)buf, sizeof buf, 0, (struct sockaddr*)&from, &fl);
        if (k <= 0) break;
        parse(m, buf, (uint32_t)k, now);
    }
    if (m->publishing && now - m->last_announce >= 1000.0) { m->last_announce = now; announce(m, 120); }
    if (m->browsing && now - m->last_query >= 1500.0) {
        m->last_query = now;
        query(m);
        /* instances not refreshed for a while are gone */
        for (int i = 0; i < MD_SEEN; i++) if (m->inst[i].used && now - m->inst[i].seen > 10000.0) m->inst[i].used = 0;
    }
}

void sg_net_mdns_publish(sg_net_mdns* m, const sg_net_mdns_txt* t)
{
    if (!m) return;
    if (!t) { if (m->publishing) announce(m, 0); m->publishing = 0; return; }
    m->pub = *t;
    if (!m->publishing) m->last_announce = -1e9;
    m->publishing = 1;
}

void sg_net_mdns_browse(sg_net_mdns* m, int on)
{
    if (!m) return;
    if (on && !m->browsing) m->last_query = -1e9;
    m->browsing = on;
}

void sg_net_mdns_close(sg_net_mdns* m)
{
    if (!m) return;
    if (m->publishing) announce(m, 0);
    md_close(m->sock);
    free(m);
    sg_net_sock_cleanup();
}

#else

sg_net_mdns* sg_net_mdns_open(sg_net_mdns_found found, void* user) { (void)found; (void)user; return NULL; }
void sg_net_mdns_close(sg_net_mdns* m) { (void)m; }
void sg_net_mdns_publish(sg_net_mdns* m, const sg_net_mdns_txt* t) { (void)m; (void)t; }
void sg_net_mdns_browse(sg_net_mdns* m, int on) { (void)m; (void)on; }
void sg_net_mdns_poll(sg_net_mdns* m, double now) { (void)m; (void)now; }

#endif
