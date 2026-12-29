/*
 * net_lan.c — LAN discovery: hosts announce themselves by UDP broadcast on port 27013 once a second (and right away
 * when someone asks), listeners collect the announcements. Every endpoint binds 27013 with SO_REUSEADDR/SO_REUSEPORT,
 * so any number of hosts and listeners share a machine. Polled from the game thread, no threads.
 *
 * Announce  'SGLA' · u8 version 1 · u8 platform · u16 game port · u16 players · u16 max players · u8 room state ·
 *           u8 flags (1 = browsers can join) · u64 content hash · u8 name length · name · u8 code length · code
 * Query     'SGLQ' · u8 version 1. Whoever asks gets the announce at their own address as well for five seconds: a friend on another
 *           network (Tailscale) hears no broadcast
 * The announce's source IP + its game port is the address to join.
 *
 * Apple (macOS, iOS): the same games are also published and browsed over Bonjour (DNS-SD "_sgpu._udp", TXT keys
 * h = content hash, p / m = players / max, s = room state, c = code, f = platform, w = browsers can join), because iOS
 * apps may not send or receive broadcasts without Apple's multicast entitlement while Bonjour only needs
 * NSBonjourServices + NSLocalNetworkUsageDescription in Info.plist (tools/ios/package.mjs writes both). Both feed one list.
 * Elsewhere (Android, Linux, Windows) the same DNS-SD records go through net_mdns.c (our own mDNS on 224.0.0.251:5353),
 * so an Android host and an iPhone see each other's games. SGPU_NET_LAN_MDNS=1 uses net_mdns.c on Apple too (tests).
 */
#include "net_lan.h"
#include "net_udp.h"
#include "net_mdns.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#  include <windows.h>
#else
#  include <time.h>
#endif

#if defined(__APPLE__) && !defined(SGPU_WEB)
#  include <dns_sd.h>
#  include <arpa/inet.h>
#  include <sys/select.h>
#  define LAN_BONJOUR 1
#  define BJ_TYPE "_sgpu._udp"
#  define BJ_SERVICES 32
#endif

#define LAN_GAMES 64

typedef struct lan_entry {
    int            used;
    sg_net_addr    from;
    uint16_t       port;
    sg_net_lan_game g;
    uint64_t       hash;
    double         seen;
} lan_entry;

struct sg_net_lan {
    sg_net_udp*  udp;
    int          announcing;
    sg_net_lan_announce ann;
    double       last_announce, last_query;
    int          query_pending;
    lan_entry    games[LAN_GAMES];
    int          changed;
    uint32_t     me;                     /* this machine's LAN IPv4 (refreshed every 10 s) */
    double       me_at;
    uint32_t     friends[8], friend_count;   /* asked directly */
    int          asking;
    double       last_ask;
    struct { sg_net_addr at; double until; } asker[8];   /* who has asked lately */
    sg_net_mdns* mdns;                   /* our own mDNS (non-Apple, or SGPU_NET_LAN_MDNS=1) */
#if defined(LAN_BONJOUR)
    DNSServiceRef bj_reg, bj_browse;
    int          bj_listen;
    double       bj_resolve_at;
    struct bj_service {
        int used;
        struct sg_net_lan* owner;
        char name[64], domain[64];
        uint32_t ifindex;
        DNSServiceRef resolve, addr;
        uint16_t port;               /* from the resolve, host order */
        sg_net_lan_announce info;    /* from the TXT record */
        double seen;
    } bj[BJ_SERVICES];
#endif
};

static uint32_t lan_me(sg_net_lan* l, double now)
{
    if (now - l->me_at > 10000.0) { l->me = sg_net_local_ipv4(); l->me_at = now; }
    return l->me;
}

static double lan_now(void)
{
#if defined(_WIN32)
    static LARGE_INTEGER f;
    LARGE_INTEGER t;
    if (!f.QuadPart) QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart * 1000.0 / (double)f.QuadPart;
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1e6;
#endif
}

static void broadcast(sg_net_lan* l, const uint8_t* d, uint32_t n)
{
    sg_net_addr a;
    sg_net_addr_from_ipv4(0xFFFFFFFFu, SG_NET_LAN_PORT, &a);          /* the local network */
    sg_net_udp_send(l->udp, &a, d, n);
    sg_net_addr_from_ipv4(0x7F000001u, SG_NET_LAN_PORT, &a);          /* this machine (loopback has no broadcast) */
    sg_net_udp_send(l->udp, &a, d, n);
    uint32_t me = lan_me(l, lan_now());                                  /* the subnet's directed broadcast (/24 guess) */
    if (me) { sg_net_addr_from_ipv4(me | 0xFFu, SG_NET_LAN_PORT, &a); sg_net_udp_send(l->udp, &a, d, n); }
}

static void send_announce(sg_net_lan* l)
{
    uint8_t b[160];
    uint32_t n = 0;
    const sg_net_lan_announce* a = &l->ann;
    memcpy(b, "SGLA", 4); n = 4;
    b[n++] = 1;
    b[n++] = (uint8_t)a->platform;
    b[n++] = (uint8_t)a->port; b[n++] = (uint8_t)(a->port >> 8);
    b[n++] = (uint8_t)a->players; b[n++] = (uint8_t)(a->players >> 8);
    b[n++] = (uint8_t)a->max_players; b[n++] = (uint8_t)(a->max_players >> 8);
    b[n++] = (uint8_t)a->room_state;
    b[n++] = (uint8_t)a->flags;
    for (int i = 0; i < 8; i++) b[n++] = (uint8_t)(a->content_hash >> (8 * i));
    size_t nl = strlen(a->name); if (nl > 31) nl = 31;
    b[n++] = (uint8_t)nl; memcpy(b + n, a->name, nl); n += (uint32_t)nl;
    size_t cl = strlen(a->code); if (cl > 15) cl = 15;
    b[n++] = (uint8_t)cl; memcpy(b + n, a->code, cl); n += (uint32_t)cl;
    broadcast(l, b, n);
    double now = lan_now();
    for (int i = 0; i < 8; i++) if (l->asker[i].until > now) sg_net_udp_send(l->udp, &l->asker[i].at, b, n);
    l->last_announce = lan_now();
}

static void upsert(sg_net_lan* l, uint32_t ip, const sg_net_lan_announce* a);

static void on_announce(sg_net_lan* l, const sg_net_addr* from, const uint8_t* d, uint32_t n)
{
    if (n < 25 || d[4] != 1) return;
    uint32_t ip;
    if (!sg_net_addr_ipv4(from, &ip, NULL)) return;
    uint16_t port = (uint16_t)(d[6] | d[7] << 8);
    uint32_t players = d[8] | d[9] << 8, maxp = d[10] | d[11] << 8, state = d[12];
    uint64_t hash = 0;
    for (int i = 0; i < 8; i++) hash |= (uint64_t)d[14 + i] << (8 * i);
    uint32_t p = 22;
    uint32_t nl = d[p++];
    if (p + nl + 1 > n || nl > 31) return;
    char name[32]; memcpy(name, d + p, nl); name[nl] = 0; p += nl;
    uint32_t cl = d[p++];
    if (p + cl > n || cl > 15) return;
    char code[16]; memcpy(code, d + p, cl); code[cl] = 0;
    sg_net_lan_announce a;
    memset(&a, 0, sizeof a);
    snprintf(a.name, sizeof a.name, "%s", name);
    snprintf(a.code, sizeof a.code, "%s", code);
    a.port = port; a.players = players; a.max_players = maxp; a.room_state = state; a.platform = d[5]; a.content_hash = hash;
    upsert(l, ip, &a);
}

/* one game seen (broadcast or Bonjour): add or refresh its entry */
static void upsert(sg_net_lan* l, uint32_t ip, const sg_net_lan_announce* a)
{
    uint16_t port = a->port;
    uint32_t players = a->players, maxp = a->max_players, state = a->room_state;
    uint64_t hash = a->content_hash;
    const char* name = a->name;
    const char* code = a->code;
    /* a host on this machine shows up through loopback and its LAN address: keep one (the LAN one wins) */
    uint32_t me = lan_me(l, lan_now());
    if (ip == 0x7F000001u && me) ip = me;
    sg_net_addr key;
    sg_net_addr_from_ipv4(ip, port, &key);
    lan_entry* e = NULL;
    for (int i = 0; i < LAN_GAMES; i++) if (l->games[i].used && sg_net_addr_equal(&l->games[i].from, &key)) e = &l->games[i];
    int fresh = !e;
    if (!e) for (int i = 0; i < LAN_GAMES && !e; i++) if (!l->games[i].used) e = &l->games[i];
    if (!e) return;
    sg_net_lan_game old = e->g;
    e->used = 1;
    e->from = key;
    e->port = port;
    e->hash = hash;
    e->seen = lan_now();
    memset(&e->g, 0, sizeof e->g);
    snprintf(e->g.name, sizeof e->g.name, "%s", name);
    sg_net_addr_string(&key, e->g.address, sizeof e->g.address);
    snprintf(e->g.code, sizeof e->g.code, "%s", code);
    e->g.players = players;
    e->g.max_players = maxp;
    e->g.room_state = state;
    e->g.platform = a->platform;
    if (fresh || old.players != players || old.room_state != state || strcmp(old.name, name)) l->changed = 1;
}

static int lan_filter(void* user, const sg_net_addr* from, const uint8_t* d, uint32_t n)
{
    sg_net_lan* l = (sg_net_lan*)user;
    if (n >= 5 && memcmp(d, "SGLA", 4) == 0) on_announce(l, from, d, n);
    else if (n >= 5 && memcmp(d, "SGLQ", 4) == 0 && l->announcing) {
        double now = lan_now();
        int k = 0, known = 0;
        for (int i = 0; i < 8; i++) {
            if (l->asker[i].until > now && sg_net_addr_equal(&l->asker[i].at, from)) { k = i; known = 1; break; }
            if (l->asker[i].until < l->asker[k].until) k = i;
        }
        l->asker[k].at = *from;
        l->asker[k].until = now + 5000.0;
        /* (once a second is enough for whoever keeps asking) */
        if (!known) l->query_pending = 1;
    }
    return 1;
}

/* ------------------------------------------------------------------ Bonjour (Apple) */

#if defined(LAN_BONJOUR)
static void bj_txt(const sg_net_lan_announce* a, TXTRecordRef* t, char* buf, uint16_t cap)
{
    TXTRecordCreate(t, cap, buf);
    char v[32];
    snprintf(v, sizeof v, "%016llx", (unsigned long long)a->content_hash); TXTRecordSetValue(t, "h", (uint8_t)strlen(v), v);
    snprintf(v, sizeof v, "%u", a->players); TXTRecordSetValue(t, "p", (uint8_t)strlen(v), v);
    snprintf(v, sizeof v, "%u", a->max_players); TXTRecordSetValue(t, "m", (uint8_t)strlen(v), v);
    snprintf(v, sizeof v, "%u", a->room_state); TXTRecordSetValue(t, "s", (uint8_t)strlen(v), v);
    snprintf(v, sizeof v, "%u", a->platform); TXTRecordSetValue(t, "f", (uint8_t)strlen(v), v);
    snprintf(v, sizeof v, "%u", a->flags); TXTRecordSetValue(t, "w", (uint8_t)strlen(v), v);
    TXTRecordSetValue(t, "c", (uint8_t)strlen(a->code), a->code);
    TXTRecordSetValue(t, "n", (uint8_t)strlen(a->name), a->name);
}

static void DNSSD_API bj_reg_cb(DNSServiceRef r, DNSServiceFlags f, DNSServiceErrorType e, const char* name, const char* type, const char* domain, void* ctx)
{
    (void)r; (void)f; (void)e; (void)name; (void)type; (void)domain; (void)ctx;
}

static void bj_publish(sg_net_lan* l)
{
    char buf[512];
    TXTRecordRef t;
    bj_txt(&l->ann, &t, buf, sizeof buf);
    if (!l->bj_reg) {
        char inst[64];
        snprintf(inst, sizeof inst, "%s (%u)", l->ann.name[0] ? l->ann.name : "game", l->ann.port);   /* unique per host on a machine */
        if (DNSServiceRegister(&l->bj_reg, 0, 0, inst, BJ_TYPE, NULL, NULL, htons(l->ann.port), TXTRecordGetLength(&t), TXTRecordGetBytesPtr(&t), bj_reg_cb, l) != kDNSServiceErr_NoError)
            l->bj_reg = NULL;
    } else DNSServiceUpdateRecord(l->bj_reg, NULL, 0, TXTRecordGetLength(&t), TXTRecordGetBytesPtr(&t), 0);
    TXTRecordDeallocate(&t);
}

static uint32_t txt_u(const void* txt, uint16_t len, const char* key)
{
    uint8_t vl = 0;
    const void* v = TXTRecordGetValuePtr(len, txt, key, &vl);
    char b[24] = { 0 };
    if (v && vl < sizeof b) memcpy(b, v, vl);
    return (uint32_t)strtoul(b, NULL, 10);
}
static void txt_s(const void* txt, uint16_t len, const char* key, char* out, size_t cap)
{
    uint8_t vl = 0;
    const void* v = TXTRecordGetValuePtr(len, txt, key, &vl);
    out[0] = 0;
    if (v) snprintf(out, cap, "%.*s", (int)vl, (const char*)v);
}

static void DNSSD_API bj_addr_cb(DNSServiceRef r, DNSServiceFlags f, uint32_t ifi, DNSServiceErrorType e, const char* host, const struct sockaddr* sa, uint32_t ttl, void* ctx)
{
    (void)r; (void)f; (void)ifi; (void)host; (void)ttl;
    struct bj_service* s = (struct bj_service*)ctx;
    if (e != kDNSServiceErr_NoError || !sa || sa->sa_family != AF_INET || !s->used) return;
    uint32_t ip = ntohl(((const struct sockaddr_in*)sa)->sin_addr.s_addr);
    s->info.port = s->port;
    s->seen = lan_now();
    upsert(s->owner, ip, &s->info);
}

static void DNSSD_API bj_resolve_cb(DNSServiceRef r, DNSServiceFlags f, uint32_t ifi, DNSServiceErrorType e, const char* full, const char* target,
                                    uint16_t port, uint16_t txt_len, const unsigned char* txt, void* ctx)
{
    (void)r; (void)f; (void)full;
    struct bj_service* s = (struct bj_service*)ctx;
    if (e != kDNSServiceErr_NoError || !s->used) return;
    s->port = ntohs(port);
    sg_net_lan_announce* a = &s->info;
    char h[24];
    txt_s(txt, txt_len, "h", h, sizeof h);
    a->content_hash = strtoull(h, NULL, 16);
    a->players = txt_u(txt, txt_len, "p");
    a->max_players = txt_u(txt, txt_len, "m");
    a->room_state = txt_u(txt, txt_len, "s");
    a->platform = txt_u(txt, txt_len, "f");
    a->flags = txt_u(txt, txt_len, "w");
    txt_s(txt, txt_len, "c", a->code, sizeof a->code);
    txt_s(txt, txt_len, "n", a->name, sizeof a->name);
    if (s->addr) DNSServiceRefDeallocate(s->addr);
    s->addr = NULL;
    if (DNSServiceGetAddrInfo(&s->addr, 0, ifi, kDNSServiceProtocol_IPv4, target, bj_addr_cb, s) != kDNSServiceErr_NoError) s->addr = NULL;
}

static void bj_resolve(struct bj_service* s)
{
    if (s->resolve) DNSServiceRefDeallocate(s->resolve);
    s->resolve = NULL;
    if (DNSServiceResolve(&s->resolve, 0, s->ifindex, s->name, BJ_TYPE, s->domain, bj_resolve_cb, s) != kDNSServiceErr_NoError) s->resolve = NULL;
}

static void bj_drop(struct bj_service* s)
{
    if (s->resolve) DNSServiceRefDeallocate(s->resolve);
    if (s->addr) DNSServiceRefDeallocate(s->addr);
    memset(s, 0, sizeof *s);
}

static void DNSSD_API bj_browse_cb(DNSServiceRef r, DNSServiceFlags f, uint32_t ifi, DNSServiceErrorType e, const char* name, const char* type, const char* domain, void* ctx)
{
    (void)r; (void)type;
    sg_net_lan* l = (sg_net_lan*)ctx;
    if (e != kDNSServiceErr_NoError) return;
    struct bj_service* s = NULL;
    for (int i = 0; i < BJ_SERVICES && !s; i++) if (l->bj[i].used && !strcmp(l->bj[i].name, name)) s = &l->bj[i];
    if (!(f & kDNSServiceFlagsAdd)) { if (s) bj_drop(s); return; }   /* gone: its entry ages out of the list */
    if (!s) for (int i = 0; i < BJ_SERVICES && !s; i++) if (!l->bj[i].used) s = &l->bj[i];
    if (!s) return;
    if (!s->used) {
        s->used = 1;
        s->owner = l;
        snprintf(s->name, sizeof s->name, "%s", name);
        snprintf(s->domain, sizeof s->domain, "%s", domain);
        s->ifindex = ifi;
    }
    bj_resolve(s);
}

static void bj_process(DNSServiceRef ref)
{
    if (!ref) return;
    int fd = DNSServiceRefSockFD(ref);
    if (fd < 0) return;
    for (int k = 0; k < 16; k++) {
        fd_set rf;
        FD_ZERO(&rf);
        FD_SET(fd, &rf);
        struct timeval tv = { 0, 0 };
        if (select(fd + 1, &rf, NULL, NULL, &tv) <= 0) return;
        if (DNSServiceProcessResult(ref) != kDNSServiceErr_NoError) return;
    }
}

static void bj_poll(sg_net_lan* l, double now)
{
    if (l->bj_listen && !l->bj_browse)
        if (DNSServiceBrowse(&l->bj_browse, 0, 0, BJ_TYPE, NULL, bj_browse_cb, l) != kDNSServiceErr_NoError) l->bj_browse = NULL;
    bj_process(l->bj_reg);
    bj_process(l->bj_browse);
    int again = now - l->bj_resolve_at > 1500.0;           /* players / state change: resolve the TXT record again */
    if (again) l->bj_resolve_at = now;
    for (int i = 0; i < BJ_SERVICES; i++) {
        struct bj_service* s = &l->bj[i];
        if (!s->used) continue;
        if (again && s->seen) bj_resolve(s);
        bj_process(s->resolve);
        bj_process(s->addr);
    }
}

static void bj_close(sg_net_lan* l)
{
    for (int i = 0; i < BJ_SERVICES; i++) if (l->bj[i].used) bj_drop(&l->bj[i]);
    if (l->bj_browse) DNSServiceRefDeallocate(l->bj_browse);
    if (l->bj_reg) DNSServiceRefDeallocate(l->bj_reg);
    l->bj_browse = l->bj_reg = NULL;
}
#endif

/* ------------------------------------------------------------------ our own mDNS (net_mdns.c) */

static void txt_line(const char* txt, const char* key, char* out, size_t cap)
{
    size_t kl = strlen(key);
    out[0] = 0;
    for (const char* s = txt; s && *s; ) {
        const char* nl = strchr(s, '\n');
        size_t l = nl ? (size_t)(nl - s) : strlen(s);
        if (l > kl && !strncmp(s, key, kl) && s[kl] == '=') { snprintf(out, cap, "%.*s", (int)(l - kl - 1), s + kl + 1); return; }
        s = nl ? nl + 1 : NULL;
    }
}

static void mdns_found(void* user, uint32_t ip, uint16_t port, const char* txt)
{
    sg_net_lan* l = (sg_net_lan*)user;
    sg_net_lan_announce a;
    memset(&a, 0, sizeof a);
    char v[32];
    txt_line(txt, "h", v, sizeof v); a.content_hash = strtoull(v, NULL, 16);
    txt_line(txt, "p", v, sizeof v); a.players = (uint32_t)atoi(v);
    txt_line(txt, "m", v, sizeof v); a.max_players = (uint32_t)atoi(v);
    txt_line(txt, "s", v, sizeof v); a.room_state = (uint32_t)atoi(v);
    txt_line(txt, "f", v, sizeof v); a.platform = (uint32_t)atoi(v);
    txt_line(txt, "w", v, sizeof v); a.flags = (uint32_t)atoi(v);
    txt_line(txt, "c", a.code, sizeof a.code);
    txt_line(txt, "n", a.name, sizeof a.name);
    a.port = port;
    upsert(l, ip, &a);
}

static void mdns_publish(sg_net_lan* l)
{
    sg_net_mdns_txt t;
    memset(&t, 0, sizeof t);
    const sg_net_lan_announce* a = &l->ann;
    snprintf(t.instance, sizeof t.instance, "%s (%u)", a->name[0] ? a->name : "game", a->port);
    t.port = a->port;
    snprintf(t.txt, sizeof t.txt, "h=%016llx\np=%u\nm=%u\ns=%u\nf=%u\nw=%u\nc=%s\nn=%s", (unsigned long long)a->content_hash, a->players,
             a->max_players, a->room_state, a->platform, a->flags, a->code, a->name);
    sg_net_mdns_publish(l->mdns, &t);
}

static int use_own_mdns(void)
{
#if defined(LAN_BONJOUR)
    const char* e = getenv("SGPU_NET_LAN_MDNS");
    return e && e[0] == '1';
#else
    return 1;
#endif
}

sg_net_lan* sg_net_lan_open(void)
{
    /* SGPU_NET_LAN=0: this one is on nobody's list and looks for nobody (hidden games of a test: people took them for strangers playing).
       Hosting and joining by an address go on as ever. */
    const char* off = getenv("SGPU_NET_LAN");
    if (off && off[0] == '0') return NULL;
    sg_net_lan* l = (sg_net_lan*)calloc(1, sizeof *l);
    if (!l) return NULL;
    /* SGPU_NET_LAN_NO_BROADCAST=1: Bonjour only (what an iOS app without the multicast entitlement gets; tests) */
    const char* nb = getenv("SGPU_NET_LAN_NO_BROADCAST");
    int no_bc = nb && nb[0] == '1';
#if !defined(LAN_BONJOUR)
    no_bc = 0;
#endif
    if (no_bc || sg_net_udp_open_shared(SG_NET_LAN_PORT, &l->udp) != SG_OK) {
#if defined(LAN_BONJOUR)
        l->udp = NULL;   /* iOS without the multicast entitlement: Bonjour alone */
#else
        free(l);
        return NULL;
#endif
    }
    if (l->udp) sg_net_udp_set_filter(l->udp, lan_filter, l);
    if (use_own_mdns()) l->mdns = sg_net_mdns_open(mdns_found, l);
    if (!l->udp && !l->mdns) {
#if !defined(LAN_BONJOUR)
        free(l);
        return NULL;
#endif
    }
    l->query_pending = 0;
    l->last_query = -1e9;
    l->me_at = -1e9;
    return l;
}

void sg_net_lan_close(sg_net_lan* l)
{
    if (!l) return;
#if defined(LAN_BONJOUR)
    bj_close(l);
#endif
    sg_net_mdns_close(l->mdns);
    sg_net_udp_close(l->udp);
    free(l);
}

void sg_net_lan_set_announce(sg_net_lan* l, const sg_net_lan_announce* a)
{
    if (!l) return;
    if (!a) {
        l->announcing = 0;
        sg_net_mdns_publish(l->mdns, NULL);
#if defined(LAN_BONJOUR)
        if (l->bj_reg) { DNSServiceRefDeallocate(l->bj_reg); l->bj_reg = NULL; }
#endif
        return;
    }
    int was = l->announcing;
    l->ann = *a;
    l->announcing = 1;
    if (!was) l->query_pending = 1;
}

void sg_net_lan_query(sg_net_lan* l)
{
    if (!l) return;
#if defined(LAN_BONJOUR)
    l->bj_listen = !l->mdns;
#endif
    sg_net_mdns_browse(l->mdns, 1);
    static const uint8_t q[5] = { 'S', 'G', 'L', 'Q', 1 };
    if (l->udp) broadcast(l, q, sizeof q);
    l->last_query = lan_now();
}

void sg_net_lan_set_friends(sg_net_lan* l, const uint32_t* ip, uint32_t n)
{
    if (!l) return;
    l->friend_count = n < 8 ? n : 8;
    memcpy(l->friends, ip, l->friend_count * sizeof *ip);
}

void sg_net_lan_ask_friends(sg_net_lan* l, int asking) { if (l) l->asking = asking; }

int sg_net_lan_poll(sg_net_lan* l)
{
    if (!l) return 0;
    uint8_t buf[512];
    sg_net_addr from;
    while (l->udp && sg_net_udp_recv(l->udp, &from, buf, sizeof buf) >= 0) { }   /* the filter takes everything */
    double now = lan_now();
    if (l->udp && l->asking && l->friend_count && now - l->last_ask >= 1000.0) {
        static const uint8_t q[5] = { 'S', 'G', 'L', 'Q', 1 };
        l->last_ask = now;
        for (uint32_t i = 0; i < l->friend_count; i++) {
            sg_net_addr a;
            sg_net_addr_from_ipv4(l->friends[i], SG_NET_LAN_PORT, &a);
            sg_net_udp_send(l->udp, &a, q, sizeof q);
        }
    }
    if (l->announcing && (l->query_pending || now - l->last_announce >= 1000.0)) {
        l->query_pending = 0;
        if (l->udp) send_announce(l);
        l->last_announce = now;
        if (l->mdns) mdns_publish(l);
#if defined(LAN_BONJOUR)
        else bj_publish(l);
#endif
    }
    sg_net_mdns_poll(l->mdns, now);
#if defined(LAN_BONJOUR)
    if (!l->mdns) bj_poll(l, now);
#endif
    for (int i = 0; i < LAN_GAMES; i++)
        if (l->games[i].used && now - l->games[i].seen > 3000.0) { l->games[i].used = 0; l->changed = 1; }
    int c = l->changed;
    l->changed = 0;
    return c;
}

uint32_t sg_net_lan_games(sg_net_lan* l, sg_net_lan_game* out, uint32_t max, uint64_t content_hash)
{
    if (!l) return 0;
    double now = lan_now();
    uint32_t n = 0;
    for (int i = 0; i < LAN_GAMES && n < max; i++) {
        lan_entry* e = &l->games[i];
        if (!e->used) continue;
        out[n] = e->g;
        out[n].same_game = e->hash == content_hash;
        out[n].age_ms = (uint32_t)(now - e->seen);
        n++;
    }
    return n;
}
