/*
 * net_session.c — sessions on every platform, on top of net_module.c's sg_netc (transport teammate). A module of its
 * own ("netsession", order 31: right after "net" polled its endpoint), so the game glue stays untouched:
 *
 *   host:   once net_module hosts (sg_net_host / sg_net_host_room), this attaches the WebRTC transport (net_rtc.c) to
 *           the endpoint, serves browser signalling on the same port number over TCP (net_ws.c), announces the game
 *           on the LAN (net_lan.c), and works out the join code + link (net_code.c). Native joiners keep plain UDP.
 *   both:   SG_EVENT_NET events for status changes, per-link network simulation re-applied across reconnects, the
 *           public queries (sg_net_get_info, sg_net_player_info_get, sg_net_lan_list, ...).
 *
 * See src/net/README.md "Sessions" and docs/multiplayer.md "Transport".
 */
#include "net/net.h"
#include "net/net_udp.h"
#include "net/net_lan.h"
#include "net/net_rtc.h"
#include "net/net_ws.h"
#include "net/net_wsc.h"
#include "net/net_config.h"
#include "net/net_steam.h"
#include "net/rollback_module.h"
#include "net/rollback.h"
#include "game/module.h"
#include "core/core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <windows.h>
#else
#  include <unistd.h>
#endif

#if defined(__APPLE__)
#  include <TargetConditionals.h>
#endif

sg_netc* net_module_netc(sg_game* game);                                                   /* net_module.c */
sg_result net_module_join_via(sg_game* game, const sg_net_transport* t, const sg_net_addr* host);   /* net_module.c */

#define SESS_PENDING 16
#define SESS_EXTRA   4
#define SESS_SIMS    64

typedef struct pending_offer { int used, peer, conn; char id[64]; double t; } pending_offer;   /* conn -2: via the server */

/* a native peer joining a room on a signalling server (a browser host, or any host registered there) */
typedef struct server_join {
    int          active, handed;
    sg_net_wsc*  ws;
    sg_net_rtc*  rtc;
    int          peer, offered;
    char         url[300], room[16], id[24];
    double       t0;
} server_join;

uint64_t net_content_hash(sg_game* game);      /* net_module.c */
void net_join_address(sg_game* game, char* out, size_t cap);
uint32_t net_module_last_reason(sg_game* game);

typedef struct sess {
    sg_game*     game;
    sg_net_config cfg;
    /* host room */
    uint32_t     room_flags, room_state;
    char         room_name[32];
    sg_netc*     attached;            /* the endpoint we set up for (a new one means set up again) */
    int          role;
    sg_net_rtc*  rtc;
    sg_net_ws*   ws;
    sg_net_lan*  lan;
    int          lan_listen;
    pending_offer pending[SESS_PENDING];
    sg_net_transport extra[SESS_EXTRA];
    uint32_t     extra_count;
    /* info */
    char         code[16], address[64], link[192];
    uint32_t     flags, reason;
    int          state;               /* SG_NET_STATE_* last reported */
    /* roster tracking for events */
    uint16_t*    seen_gen;
    uint32_t     seen_cap;
    /* link simulation: [0] = default / client link, [slot] for host links */
    int          sim_on[SESS_SIMS];
    sg_net_sim   sim[SESS_SIMS];
    int          sim_dirty, sim_used;
    /* the developer's signalling server (sgpu.net.server / SGPU_NET_SERVER): hosts register a room there too */
    char         server_url[300];
    sg_net_wsc*  srv;
    char         srv_room[16];
    double       srv_retry;
    server_join  jn;
    /* hole punching through the server's UDP port (native peers) */
    sg_net_addr  srv_udp;              /* the server's UDP address, resolved once */
    int          srv_udp_ok;
    double       rv_next;              /* host: next 'SGRB' registration */
    int          rv_acked;
    char         public_addr[32];      /* host: our address as the server sees it */
    sg_net_udp*  rv_bound;             /* the endpoint socket our filter is installed on */
    struct punch { int used; sg_net_addr to[4]; double until, next; uint32_t nonce; } punches[8];
    struct relay_tp* hrelay;           /* host: datagrams relayed by the server, a transport of the endpoint */
    sg_netc*     hrelay_netc;
    struct pjoin {                     /* joiner: rendezvous + probes before net.c */
        int active, phase;             /* 1 asking the server, 2 probing, 3 handed over (UDP), 4 asking for a relay, 5 relayed, 6 WebRTC's turn */
        int native_host;               /* the server knows a native host for the room (a relay can reach it) */
        uint32_t relay_sid;
        struct relay_tp* relay;
        sg_net_udp* udp;
        uint32_t nonce;
        sg_net_addr cand[4];
        int ncand;
        uint64_t over_steam;           /* the host, by its Steam id: the addresses come from there (st_direct) */
        double word_next;
        sg_net_addr winner;
        int won;
        double t0, next;
        char room[8];
    } pj;
    /* joining: how long to keep trying (sgpu.net.joinWait / SGPU_NET_JOIN_WAIT seconds; 0 = until it works) */
    double       join_wait, connecting_since, turned_away;
    sg_net_friend friends[8];                 /* whom this player has played with (sg_net_set_friends) */
    uint32_t     friend_count;
    sg_netc*     last_try;
    uint32_t     attempts;   /* sim_used: sg_net_set_sim was called (else SGPU_NET_SIM_* env stays in charge) */
    double       clock;
    /* how the line does, for the log (measure) */
    struct {
        int      on, role, others;
        double   began, since, next, frame;               /* seconds; frame: when the last picture was */
        double   longest, longest_all;                    /* the longest picture since the last line, and of the session */
        uint32_t ping, ping_all;                          /* the worst since the last line, and of the session */
        double   pings, pings_all;                        /* all of them (a picture each), and how many: the usual one */
        uint32_t many, many_all;
        float    loss_in, loss_out;
        rb_stats rb0, rb1, rb;                            /* at the beginning, at the last line, now */
        sg_netc_stats net0, net1, net;
        uint32_t depth;                                   /* the deepest set back since the last line */
    } m;
    /* Steam (net_steam.c) */
    sg_netc*     steam_netc;           /* host: the endpoint that has its transport */
    struct {                           /* joiner */
        int active;                    /* 1 a code is being looked up, 2 entering its lobby */
        int plain;                     /* the code isn't on Steam: it is taken as an address now */
        int again;                     /* a room one was in and lost is being looked for */
        int missed;                    /* the code was asked for on Steam and nobody had it; 2: Steam wasn't there to ask */
        uint64_t host;                 /* the host one talks to over Steam, 0 = not over Steam */
        double lost;                   /* when it stopped answering, 0 = it does */
        char text[96], code[16];
    } st;
    int          platform_set;         /* sg_net_set_platform */
    uint32_t     platform;
} sess;

static sess* get(sg_game* game) { return game ? (sess*)sg_game_module_state(game, "netsession") : NULL; }
uint32_t net_session_platform(sg_game* game);

/* ------------------------------------------------------------------ platform */

SG_API uint32_t sg_net_local_platform(void)
{
    const char* e = getenv("SGPU_NET_PLATFORM");
    if (e && *e) {
        if (!strcmp(e, "headless")) return SG_NET_PLATFORM_HEADLESS;
        if (!strcmp(e, "editor")) return SG_NET_PLATFORM_EDITOR;
        if (e[0] >= '0' && e[0] <= '9') return (uint32_t)atoi(e);
    }
#if defined(SGPU_WEB)
    return SG_NET_PLATFORM_WEB;
#elif defined(__ANDROID__)
    return SG_NET_PLATFORM_ANDROID;
#elif defined(__APPLE__) && TARGET_OS_IPHONE
    return SG_NET_PLATFORM_IOS;
#elif defined(__APPLE__)
    return SG_NET_PLATFORM_MACOS;
#elif defined(_WIN32)
    return SG_NET_PLATFORM_WINDOWS;
#else
    return SG_NET_PLATFORM_LINUX;
#endif
}

static void push(sess* s, uint32_t a, uint32_t b, uint32_t c)
{
    sg_event ev;
    memset(&ev, 0, sizeof ev);
    ev.type = SG_EVENT_NET;
    ev.a = a; ev.b = b; ev.c = c;
    sg_game_push_event(s->game, &ev);
}

/* ------------------------------------------------------------------ host setup */

static int ice_urls_cfg(const sg_net_config* c, char urls[][320], int max);
static char g_server_stun[300];   /* "stun:<server host>:<port>" of the last session with a server */
static int ice_urls(const sg_net_config* c, char urls[][320], int max)
{
    int n = ice_urls_cfg(c, urls, max);
    if (g_server_stun[0] && n < max) snprintf(urls[n++], 320, "%s", g_server_stun);   /* our own server answers STUN */
    return n;
}

static int ice_urls_cfg(const sg_net_config* c, char urls[][320], int max)
{
    int n = 0;
    for (uint32_t i = 0; i < c->ice_count && n < max; i++) {
        char list[256];
        snprintf(list, sizeof list, "%s", c->ice[i].urls);
        for (char* tok = strtok(list, ", "); tok && n < max; tok = strtok(NULL, ", ")) {
            /* libdatachannel wants credentials inline: turn:user:pass@host:port */
            if (c->ice[i].username[0] && (!strncmp(tok, "turn:", 5) || !strncmp(tok, "turns:", 6))) {
                const char* rest = strchr(tok, ':') + 1;
                snprintf(urls[n++], 320, "%.*s%s:%s@%s", (int)(rest - tok), tok, c->ice[i].username, c->ice[i].credential, rest);
            } else snprintf(urls[n++], 320, "%s", tok);
        }
    }
    return n;
}

/* One line every ten seconds while somebody else is in the game, and one for the whole session: is it the line, Steam's queue, or this PC, when it doesn't feel
   right? No names and no addresses. */
#define SINCE(a, b, f) ((a).f >= (b).f ? (double)((a).f - (b).f) : (double)(a).f)       /* (counters begin anew when a guest comes back) */
static void measured_line(sess* s, int all)
{
    const rb_stats *a = all ? &s->m.rb0 : &s->m.rb1, *b = &s->m.rb;
    const sg_netc_stats *c = all ? &s->m.net0 : &s->m.net1, *d = &s->m.net;
    double sec = s->m.frame - (all ? s->m.began : s->m.since), back = SINCE(*b, *a, rollbacks);
    if (sec < 1.0) return;
    char steam[160] = "";
    sg_net_steam_link l;
    if (!all && sg_net_steam_measured(&l))
        snprintf(steam, sizeof steam, "; Steam %s, ping %d, arrives %.1f %%, lets out %d KB/s, waiting %.1f KB for %.1f ms", l.relayed ? "over a relay" : "directly", l.ping, l.quality * 100.0,
                 l.rate / 1024, l.waiting / 1024.0, l.queue_ms);
    /* what the corrections were for: only "differed" says that two machines computed something else */
    static const char* const WHY[RB_WHY_COUNT] = { "unsaid", "start", "differed", "too late", "far behind", "nothing came", "too old" };
    char why[240] = "";
    for (int i = 0, k = 0; i < RB_WHY_COUNT && k < 200; i++) {
        const double n = SINCE(*b, *a, why[i]);
        if (n > 0) k += snprintf(why + k, sizeof why - (size_t)k, "%s%s %.0f", k ? ", " : "; asked for: ", WHY[i], n);
        if (n > 0 && i == RB_WHY_DIFFERS && k < 200) k += snprintf(why + k, sizeof why - (size_t)k, " (tick %llu)", (unsigned long long)b->why_tick);
    }
    sg_log(NULL, SG_LOG_INFO, "net: %s%.0f s as %s with %d: ping %.0f ms (at worst %u), lost %.1f %% in %.1f %% out, %.1f KB/s in %.1f out; %.1f ticks/s, input delay %u, set back %.0f times by %.1f ticks (most %u), pictures that went back %.0f, "
           "held %.0f, late inputs %.0f; corrections %.0f (%u KB%s), ticks decided for a guest %.0f, differences %.0f of %.0f; longest picture %.0f ms%s",
           all ? "in all " : "", sec, s->m.role == SG_NETC_ROLE_HOST ? "host" : "guest", s->m.others, all ? s->m.pings_all / (s->m.many_all + !s->m.many_all) : s->m.pings / (s->m.many + !s->m.many), all ? s->m.ping_all : s->m.ping, s->m.loss_in * 100.0, s->m.loss_out * 100.0,
           SINCE(*d, *c, bytes_in) / 1024.0 / sec, SINCE(*d, *c, bytes_out) / 1024.0 / sec, SINCE(*b, *a, tick) / sec, b->input_delay, back, back > 0 ? SINCE(*b, *a, resim_ticks) / back : 0.0,
           all ? b->max_depth : s->m.depth, SINCE(*b, *a, pictures_back), SINCE(*b, *a, stalls), SINCE(*b, *a, late_inputs), SINCE(*b, *a, corrections), d->last_snapshot_wire / 1024, why, SINCE(*b, *a, forced),
           SINCE(*b, *a, hash_mismatches), SINCE(*b, *a, hash_checks), (all ? s->m.longest_all : s->m.longest) * 1000.0, steam);
}

static void measure(sess* s, sg_game* game, sg_netc* n, int role, int connected)
{
    double t = sg_time_seconds();
    sg_netc_stats st = { .size = sizeof st };
    rb_stats rb = { 0 };
    if (connected && n && sg_netc_stats_get(n, &st) == SG_OK && st.player_count > 1 && rbm_stats(game, &rb) && (role == SG_NETC_ROLE_HOST || rb.synchronized)) {
        if (!s->m.on || s->m.role != role) {
            if (s->m.on) measured_line(s, 1);
            memset(&s->m, 0, sizeof s->m);
            s->m.on = 1; s->m.role = role; s->m.began = s->m.since = s->m.frame = t; s->m.next = t + 10.0;
            s->m.rb0 = s->m.rb1 = rb; s->m.net0 = s->m.net1 = st;
            sg_net_steam_link l;
            sg_net_steam_measured(&l);                    /* (what was before doesn't count) */
        }
        double took = t - s->m.frame;
        if (took > s->m.longest) s->m.longest = took;
        if (took > s->m.longest_all) s->m.longest_all = took;
        if (rb.rollbacks != s->m.rb.rollbacks && rb.last_depth > s->m.depth) s->m.depth = rb.last_depth;
        s->m.frame = t; s->m.rb = rb; s->m.net = st; s->m.others = (int)st.player_count - 1;
        uint32_t ping = role == SG_NETC_ROLE_CLIENT && st.rtt_known ? st.rtt_ms : 0;
        s->m.loss_in = st.loss_in; s->m.loss_out = st.loss_out;
        for (uint32_t k = 1; role == SG_NETC_ROLE_HOST && k < SG_NETC_MAX_PLAYERS; k++) {        /* (of several guests the worst) */
            sg_netc_stats p = { .size = sizeof p };
            if (sg_netc_peer_stats(n, k, &p) != SG_OK) continue;
            if (p.rtt_known && p.rtt_ms > ping) ping = p.rtt_ms;
            if (p.loss_in > s->m.loss_in) s->m.loss_in = p.loss_in;
            if (p.loss_out > s->m.loss_out) s->m.loss_out = p.loss_out;
        }
        if (ping) { s->m.pings += ping; s->m.pings_all += ping; s->m.many++; s->m.many_all++; }      /* (nothing before it has been measured) */
        if (ping > s->m.ping) s->m.ping = ping;
        if (ping > s->m.ping_all) s->m.ping_all = ping;
        if (t >= s->m.next) {
            measured_line(s, 0);
            s->m.next = t + 10.0; s->m.since = t; s->m.rb1 = rb; s->m.net1 = st; s->m.longest = 0; s->m.ping = 0; s->m.depth = 0; s->m.pings = 0; s->m.many = 0;
        }
    } else if (s->m.on) { measured_line(s, 1); s->m.on = 0; }
}

static void teardown(sess* s)
{
    for (int i = 0; i < SESS_PENDING; i++) s->pending[i].used = 0;
    sg_net_ws_close(s->ws);
    s->ws = NULL;
    sg_net_wsc_close(s->srv);
    s->srv = NULL;
    s->srv_room[0] = 0;
    s->rv_bound = NULL;
    s->hrelay_netc = NULL;
    s->public_addr[0] = 0;
    if (s->steam_netc) sg_net_steam_unhost();
    s->steam_netc = NULL;
    memset(s->punches, 0, sizeof s->punches);
    if (s->lan) sg_net_lan_set_announce(s->lan, NULL);
    if (s->lan && !s->lan_listen) { sg_net_lan_close(s->lan); s->lan = NULL; }
    /* the WebRTC transport can only go once no endpoint holds it */
    if (!net_module_netc(s->game)) { sg_net_rtc_destroy(s->rtc); s->rtc = NULL; }
    s->code[0] = s->link[0] = 0;
    s->address[0] = 0;
    s->flags = 0;
}

static void announce(sess* s, sg_netc* n)
{
    if (!s->lan) return;
    sg_net_lan_announce a;
    memset(&a, 0, sizeof a);
    const char* nm = s->room_name[0] ? s->room_name : sg_game_net_name(s->game);
    snprintf(a.name, sizeof a.name, "%s", nm && nm[0] ? nm : "game");
    snprintf(a.code, sizeof a.code, "%s", s->code);
    a.port = sg_netc_port(n);
    sg_netc_stats st;
    st.size = sizeof st;
    sg_netc_stats_get(n, &st);
    a.players = st.player_count;
    a.max_players = sg_netc_max_players(n);
    a.room_state = s->room_state;
    a.platform = net_session_platform(s->game);
    a.flags = s->ws ? 1 : 0;
    a.content_hash = net_content_hash(s->game);
    sg_net_lan_set_announce(s->lan, &a);
}

/* the room as a Steam lobby, and its transport on the endpoint (whenever Steam turns up) */
static void host_steam(sess* s, sg_netc* n)
{
    if (!s->cfg.steam_app || !sg_net_steam_open(s->cfg.steam_app)) return;
    if (s->steam_netc != n) {
        sg_net_transport t;
        sg_net_steam_transport(&t);
        if (sg_netc_add_transport(n, &t) != SG_OK) return;
        s->steam_netc = n;
    }
    sg_net_steam_room r;
    memset(&r, 0, sizeof r);
    const char* nm = s->room_name[0] ? s->room_name : sg_game_net_name(s->game);
    snprintf(r.name, sizeof r.name, "%s", nm && nm[0] ? nm : "game");
    snprintf(r.code, sizeof r.code, "%s", s->code);
    sg_netc_stats st;
    st.size = sizeof st;
    sg_netc_stats_get(n, &st);
    r.content_hash = net_content_hash(s->game);
    r.players = st.player_count;
    r.max_players = sg_netc_max_players(n);
    r.room_state = s->room_state;
    r.platform = net_session_platform(s->game);
    sg_net_steam_host(&r, (s->room_flags & SG_NET_ROOM_PRIVATE) != 0, s->cfg.steam_friends);
}

static void host_attach(sess* s, sg_netc* n)
{
    sg_context* ctx = sg_game_context(s->game);
    for (uint32_t i = 0; i < s->extra_count; i++) sg_netc_add_transport(n, &s->extra[i]);
    uint16_t port = sg_netc_port(n);
    int web = s->cfg.web_signalling && !(s->room_flags & SG_NET_ROOM_NO_WEB);
#if !defined(SGPU_WEB)
    if (web && sg_net_rtc_available()) {
        if (!s->rtc) {
            char urls[SG_NET_CONFIG_MAX_ICE * 2][320];
            const char* ptrs[SG_NET_CONFIG_MAX_ICE * 2];
            int k = ice_urls(&s->cfg, urls, SG_NET_CONFIG_MAX_ICE * 2);
            for (int i = 0; i < k; i++) ptrs[i] = urls[i];
            s->rtc = sg_net_rtc_create(ptrs, k);
        }
        if (s->rtc) {
            sg_net_transport t;
            sg_net_rtc_transport(s->rtc, &t);
            sg_netc_add_transport(n, &t);
            s->ws = sg_net_ws_listen(port);
            if (!s->ws) sg_log(ctx, SG_LOG_WARN, "net: TCP port %u is busy: browsers can't join this host", port);
            /* https / wss on the same port (own certificate, or SGPU_NET_TLS_CERT + SGPU_NET_TLS_KEY PEM files) */
            else if (sg_net_ws_tls(s->ws, getenv("SGPU_NET_TLS_CERT"), getenv("SGPU_NET_TLS_KEY")))
                sg_log(ctx, SG_LOG_INFO, "net: wss on port %u, certificate %s", port, sg_net_ws_tls_fingerprint(s->ws));
            if (s->server_url[0]) s->srv_retry = 0.0001;   /* register at the developer's signalling server */
        }
    }
#endif
#if defined(SGPU_WEB)
    (void)port;   /* a page hosts through a provider room (web/js/net.js): its name is the page's to show */
#else
    uint32_t ip = sg_net_local_ipv4();
    if (!ip) ip = 0x7F000001u;
    snprintf(s->address, sizeof s->address, "%u.%u.%u.%u:%u", ip >> 24, (ip >> 16) & 255, (ip >> 8) & 255, ip & 255, port);
    sg_net_code_encode(s->address, 0, s->code);
    snprintf(s->link, sizeof s->link, "%s%s", s->cfg.join_url[0] ? s->cfg.join_url : "agpu://join/", s->code);   /* the server room replaces it once known */
    s->flags = (sg_net_ipv4_private(ip) ? SG_NET_INFO_LAN_ONLY : 0) | (s->ws ? SG_NET_INFO_WEB : 0);
#endif
#if !defined(SGPU_WEB)   /* a page can't broadcast (and its sockets are the WebRTC layer's) */
    if (s->cfg.lan && !(s->room_flags & SG_NET_ROOM_PRIVATE)) {
        if (!s->lan) s->lan = sg_net_lan_open();
        announce(s, n);
    }
#endif
    if (s->ws) {
        char info[512];
        snprintf(info, sizeof info, "{\"name\":\"%s\",\"code\":\"%s\",\"game\":\"%016llx\",\"web\":1,\"platform\":%u}",
                 s->room_name[0] ? s->room_name : "game", s->code, (unsigned long long)net_content_hash(s->game), net_session_platform(s->game));
        sg_net_ws_set_info(s->ws, info);
    }
#if !defined(SGPU_WEB)
    sg_log(ctx, SG_LOG_INFO, "net: room %s (%s)%s%s", s->code[0] ? s->code : "-", s->address, s->ws ? ", browsers welcome" : "",
           s->lan ? ", on the LAN" : "");
#endif
    push(s, SG_NET_EV_HOSTING, port, 0);
}

static void host_update(sess* s)
{
    if (s->ws) {
        sg_net_ws_offer o;
        while (sg_net_ws_poll(s->ws, &o)) {
            int peer = sg_net_rtc_accept(s->rtc, o.sdp);
            free(o.sdp);
            if (peer < 0) { sg_net_ws_error(s->ws, o.conn, o.id, "bad offer"); continue; }
            pending_offer* p = NULL;
            for (int i = 0; i < SESS_PENDING && !p; i++) if (!s->pending[i].used) p = &s->pending[i];
            if (!p) { sg_net_rtc_close(s->rtc, peer); sg_net_ws_error(s->ws, o.conn, o.id, "busy"); continue; }
            p->used = 1; p->peer = peer; p->conn = o.conn; p->t = s->clock;
            snprintf(p->id, sizeof p->id, "%s", o.id);
        }
    }
    for (int i = 0; i < SESS_PENDING; i++) {
        pending_offer* p = &s->pending[i];
        if (!p->used) continue;
        const char* sdp = sg_net_rtc_local_sdp(s->rtc, p->peer);
        if (sdp && p->conn == -2) {
            cJSON* a = cJSON_CreateObject();
            cJSON_AddStringToObject(a, "type", "answer");
            cJSON_AddStringToObject(a, "id", p->id);
            cJSON_AddStringToObject(a, "sdp", sdp);
            char* t = cJSON_PrintUnformatted(a);
            cJSON_Delete(a);
            if (t && s->srv) sg_net_wsc_send(s->srv, t);
            free(t);
            p->used = 0;
        } else if (sdp) { sg_net_ws_answer(s->ws, p->conn, p->id, sdp); p->used = 0; }
        else if (s->clock - p->t > 10.0) { if (p->conn >= 0) sg_net_ws_error(s->ws, p->conn, p->id, "ice timeout"); sg_net_rtc_close(s->rtc, p->peer); p->used = 0; }
    }
    /* the developer's signalling server: register, take offers from there too */
    if (s->srv_retry > 0 && s->clock >= s->srv_retry && !s->srv) {
        s->srv = sg_net_wsc_open(s->server_url);
        s->srv_retry = s->clock + 5.0;
        if (s->srv) {
            char m[256];
            const char* nm = s->room_name[0] ? s->room_name : sg_game_net_name(s->game);
            snprintf(m, sizeof m, "{\"type\":\"host\",\"name\":\"%s\",\"platform\":%u,\"game\":\"%016llx\"}", nm && nm[0] ? nm : "game",
                     net_session_platform(s->game), (unsigned long long)net_content_hash(s->game));
            sg_net_wsc_send(s->srv, m);
        }
    }
    if (s->srv) {
        if (sg_net_wsc_poll(s->srv) == SG_NET_WSC_FAILED) {
            if (!s->srv_room[0]) sg_log(sg_game_context(s->game), SG_LOG_WARN, "net: signalling server %s unreachable, retrying", s->server_url);
            sg_net_wsc_close(s->srv);
            s->srv = NULL;
            s->srv_room[0] = 0;
        }
        char* msg;
        while (s->srv && (msg = sg_net_wsc_recv(s->srv)) != NULL) {
            cJSON* j = cJSON_Parse(msg);
            free(msg);
            const cJSON* t = cJSON_GetObjectItemCaseSensitive(j, "type");
            const cJSON* room = cJSON_GetObjectItemCaseSensitive(j, "room");
            const cJSON* sdp = cJSON_GetObjectItemCaseSensitive(j, "sdp");
            const cJSON* id = cJSON_GetObjectItemCaseSensitive(j, "id");
            if (cJSON_IsString(t) && !strcmp(t->valuestring, "room") && cJSON_IsString(room)) {
                snprintf(s->srv_room, sizeof s->srv_room, "%s", room->valuestring);
                snprintf(s->link, sizeof s->link, "%s%s", s->cfg.join_url[0] ? s->cfg.join_url : "agpu://join/", s->srv_room);
                sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: room %s on %s", s->srv_room, s->server_url);
                s->rv_next = 0;   /* register the game socket's public address for hole punching now */
            } else if (cJSON_IsString(t) && !strcmp(t->valuestring, "offer") && cJSON_IsString(sdp) && s->rtc) {
                int peer = sg_net_rtc_accept(s->rtc, sdp->valuestring);
                pending_offer* p = NULL;
                for (int i = 0; i < SESS_PENDING && !p; i++) if (!s->pending[i].used) p = &s->pending[i];
                if (peer >= 0 && p) {
                    p->used = 1; p->peer = peer; p->conn = -2; p->t = s->clock;
                    snprintf(p->id, sizeof p->id, "%s", cJSON_IsString(id) ? id->valuestring : "");
                } else if (peer >= 0) sg_net_rtc_close(s->rtc, peer);
            }
            cJSON_Delete(j);
        }
    }
    /* channels whose session ended (or never started) close after 20 s without a datagram */
    sg_net_rtc_poll(s->rtc, 20000.0);
}

/* ------------------------------------------------------------------ module */

static sg_result sess_create(sg_game* game, const cJSON* project, void** state)
{
    sess* s = (sess*)calloc(1, sizeof *s);
    if (!s) return SG_ERROR;
    s->game = game;
    sg_net_config_parse(project, &s->cfg);
    if (s->cfg.server[0]) {
        const char* v = s->cfg.server;
        {   /* its UDP port answers STUN: an ICE server for every WebRTC peer of this game */
            const char* hp = !strncmp(v, "ws://", 5) ? v + 5 : !strncmp(v, "wss://", 6) ? v + 6 : v;
            char h[256];
            snprintf(h, sizeof h, "%s", hp);
            char* sl = strchr(h, '/');
            if (sl) *sl = 0;
            snprintf(g_server_stun, sizeof g_server_stun, "stun:%s%s", h, strchr(h, ':') ? "" : ":27100");
        }
        int scheme = !strncmp(v, "ws://", 5) || !strncmp(v, "wss://", 6);
        snprintf(s->server_url, sizeof s->server_url, "%s%s%s%s", scheme ? "" : "ws://", v, strchr(scheme ? v + 6 : v, ':') ? "" : ":27100",
                 strchr(scheme ? v + 6 : v, '/') ? "" : "/sgpu");
    }
    const cJSON* sg = project ? cJSON_GetObjectItemCaseSensitive(project, "sgpu") : NULL;
    const cJSON* nj = sg ? cJSON_GetObjectItemCaseSensitive(sg, "net") : NULL;
    const cJSON* jw = nj ? cJSON_GetObjectItemCaseSensitive(nj, "joinWait") : NULL;
    if (cJSON_IsNumber(jw)) s->join_wait = jw->valuedouble;
    if (getenv("SGPU_NET_JOIN_WAIT")) s->join_wait = atof(getenv("SGPU_NET_JOIN_WAIT"));
    *state = s;
    return SG_OK;
}

static void sess_destroy(sg_game* game, void* state)
{
    (void)game;
    sess* s = (sess*)state;
    if (!s) return;
    if (s->m.on) measured_line(s, 1);
    sg_net_ws_close(s->ws);
    sg_net_lan_close(s->lan);
    sg_net_rtc_destroy(s->rtc);   /* net_module (order 30) destroyed its endpoint first */
    sg_net_wsc_close(s->srv);
    sg_net_wsc_close(s->jn.ws);
    sg_net_rtc_destroy(s->jn.rtc);
    sg_net_udp_close(s->pj.udp);
    free(s->pj.relay);
    free(s->hrelay);
    free(s->seen_gen);
    free(s);
}

static void apply_sims(sess* s, sg_netc* n)
{
    int host = sg_netc_role(n) == SG_NETC_ROLE_HOST;
    for (int i = 0; i < SESS_SIMS; i++) {
        if (i && !host) break;
        if (i && !s->sim_on[i]) continue;
        sg_netc_sim x;
        memset(&x, 0, sizeof x);
        if (s->sim_on[i]) {
            x.loss = s->sim[i].loss; x.duplicate = s->sim[i].duplicate;
            x.latency_ms = s->sim[i].latency_ms; x.jitter_ms = s->sim[i].jitter_ms;
        }
        sg_netc_set_link_sim(n, i == 0 ? (host ? -1 : 0) : i, s->sim_on[i] ? &x : NULL, s->sim_on[i] ? s->sim[i].bandwidth : 0);
    }
}

static void roster_events(sess* s, sg_netc* n)
{
    uint32_t cap = sg_netc_max_players(n);
    if (cap > s->seen_cap) {
        uint16_t* g = (uint16_t*)realloc(s->seen_gen, cap * sizeof *g);
        if (!g) return;
        memset(g + s->seen_cap, 0, (cap - s->seen_cap) * sizeof *g);
        s->seen_gen = g;
        s->seen_cap = cap;
    }
    uint32_t me = sg_netc_local_slot(n);
    for (uint32_t slot = 0; slot < cap; slot++) {
        uint32_t gen = 0;
        int on = sg_netc_player(n, slot, &gen, NULL);
        uint16_t was = s->seen_gen[slot];
        if (on && was != gen) {
            if (was) push(s, SG_NET_EV_PLAYER_LEFT, slot, 0);
            if (slot != me) push(s, SG_NET_EV_PLAYER_JOINED, slot, sg_netc_player_path(n, sg_netc_role(n) == SG_NETC_ROLE_HOST ? slot : 0));
            s->seen_gen[slot] = (uint16_t)gen;
        } else if (!on && was) {
            push(s, SG_NET_EV_PLAYER_LEFT, slot, 0);
            s->seen_gen[slot] = 0;
        }
    }
}

/* ------------------------------------------------------------------ UDP hole punching (native peers) */

static void be32(uint8_t* p, uint32_t v) { p[0] = (uint8_t)(v >> 24); p[1] = (uint8_t)(v >> 16); p[2] = (uint8_t)(v >> 8); p[3] = (uint8_t)v; }
static void be16(uint8_t* p, uint32_t v) { p[0] = (uint8_t)(v >> 8); p[1] = (uint8_t)v; }
static uint32_t rd32(const uint8_t* p) { return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3]; }
static uint16_t rd16(const uint8_t* p) { return (uint16_t)(p[0] << 8 | p[1]); }

/* the server's UDP address: its host name + the same port number as its WebSocket */
static int server_udp(sess* s)
{
    if (s->srv_udp_ok) return s->srv_udp_ok > 0;
    char host[256];
    const char* u = s->server_url;
    if (!strncmp(u, "ws://", 5)) u += 5; else if (!strncmp(u, "wss://", 6)) u += 6;
    snprintf(host, sizeof host, "%s", u);
    char* slash = strchr(host, '/');
    if (slash) *slash = 0;
    s->srv_udp_ok = sg_net_udp_resolve(host, 27100, &s->srv_udp) && s->srv_udp.data[1] == 4 ? 1 : -1;
    return s->srv_udp_ok > 0;
}

/* ---- the relay transport (SG_NET_PATH_RELAY): datagrams wrapped as 'SGRD' session · payload to the server, which
   forwards them to the other end. Peers appear under virtual addresses 'L' · session. */
#define RELAY_Q 512
typedef struct relay_tp {
    sg_net_udp* udp;
    sg_net_addr server;
    struct { uint32_t sid, len; uint8_t d[1200]; } q[RELAY_Q];
    uint32_t head, count;
} relay_tp;

static void relay_addr(uint32_t sid, sg_net_addr* a)
{
    memset(a, 0, sizeof *a);
    a->data[0] = 'L';
    be32(a->data + 1, sid);
    a->len = 8;
}

static void relay_push(relay_tp* r, uint32_t sid, const uint8_t* d, uint32_t n)
{
    if (!r || r->count >= RELAY_Q || n > 1200) return;
    uint32_t i = (r->head + r->count++) % RELAY_Q;
    r->q[i].sid = sid;
    r->q[i].len = n;
    memcpy(r->q[i].d, d, n);
}

static int32_t relay_send(void* user, const sg_net_addr* to, const void* data, uint32_t len)
{
    relay_tp* r = (relay_tp*)user;
    if (!to || to->len != 8 || to->data[0] != 'L' || len > 1200) return -1;
    uint8_t b[1208] = { 'S', 'G', 'R', 'D' };
    memcpy(b + 4, to->data + 1, 4);
    memcpy(b + 8, data, len);
    return sg_net_udp_send(r->udp, &r->server, b, len + 8) > 0 ? (int32_t)len : -1;
}

static int32_t relay_recv(void* user, sg_net_addr* from, void* buf, uint32_t cap)
{
    relay_tp* r = (relay_tp*)user;
    /* the socket's filter fills the queue; drain it here too when nobody else polls the socket (joiner) */
    if (!r->count) { uint8_t tmp[1500]; sg_net_addr f; while (sg_net_udp_recv(r->udp, &f, tmp, sizeof tmp) >= 0) { } }
    if (!r->count) return -1;
    uint32_t i = r->head;
    r->head = (r->head + 1) % RELAY_Q;
    r->count--;
    uint32_t n = r->q[i].len < cap ? r->q[i].len : cap;
    memcpy(buf, r->q[i].d, n);
    relay_addr(r->q[i].sid, from);
    return (int32_t)n;
}

static void relay_transport(relay_tp* r, sg_net_transport* t)
{
    memset(t, 0, sizeof *t);
    t->size = sizeof *t;
    t->mtu = 1200;
    t->user = r;
    t->name = "relay";
    t->path = SG_NET_PATH_RELAY;
    t->send = relay_send;
    t->recv = relay_recv;
}

static void send_probe(sg_net_udp* u, const sg_net_addr* to, uint32_t nonce, char kind)
{
    uint8_t b[8] = { 'S', 'G', 'R', (uint8_t)kind };
    be32(b + 4, nonce);
    sg_net_udp_send(u, to, b, 8);
}

/* host side, on the endpoint's own UDP socket: the server's replies, punch requests and probes */
static int host_rv_filter(void* user, const sg_net_addr* from, const uint8_t* d, uint32_t n)
{
    sess* s = (sess*)user;
    if (n < 8 || d[0] != 'S' || d[1] != 'G' || d[2] != 'R') return 0;   /* net.c's own packets start "SG" + version */
    if (d[3] == 'b' && n >= 10) {
        uint32_t ip = rd32(d + 4);
        snprintf(s->public_addr, sizeof s->public_addr, "%u.%u.%u.%u:%u", ip >> 24, (ip >> 16) & 255, (ip >> 8) & 255, ip & 255, rd16(d + 8));
        s->rv_acked = 1;
    } else if (d[3] == 'P' && n >= 20) {                 /* a joiner: punch towards its public and LAN endpoints */
        struct punch* p = NULL;
        for (int i = 0; i < 8 && !p; i++) if (!s->punches[i].used) p = &s->punches[i];
        if (!p) p = &s->punches[0];
        memset(p, 0, sizeof *p);
        p->used = 1;
        p->nonce = rd32(d + 4);
        sg_net_addr_from_ipv4(rd32(d + 8), rd16(d + 12), &p->to[0]);
        sg_net_addr_from_ipv4(rd32(d + 14), rd16(d + 18), &p->to[1]);
        p->until = s->clock + 4.0;
        p->next = 0;
    } else if (d[3] == 'Q') {
        send_probe(s->rv_bound, from, rd32(d + 4), 'A');
    } else if (d[3] == 'D' && s->hrelay && sg_net_addr_equal(from, &s->srv_udp)) {   /* a relayed datagram */
        relay_push(s->hrelay, rd32(d + 4), d + 8, n - 8);
    }
    return 1;
}

static void host_rv_update(sess* s, sg_netc* n)
{
    sg_net_udp* u = sg_netc_udp(n);
    if (!u || !s->server_url[0] || !s->srv_room[0] || !server_udp(s)) return;
    if (s->rv_bound != u) { sg_net_udp_set_filter(u, host_rv_filter, s); s->rv_bound = u; s->rv_acked = 0; s->rv_next = 0; }
    if (s->hrelay_netc != n) {                            /* relayed joiners arrive as a transport of their own */
        if (!s->hrelay) s->hrelay = (relay_tp*)calloc(1, sizeof *s->hrelay);
        if (s->hrelay) {
            s->hrelay->udp = u;
            s->hrelay->server = s->srv_udp;
            s->hrelay->head = s->hrelay->count = 0;
            sg_net_transport t;
            relay_transport(s->hrelay, &t);
            sg_netc_add_transport(n, &t);
            s->hrelay_netc = n;
        }
    }
    if (s->clock >= s->rv_next) {                         /* register / keep the NAT mapping open */
        uint8_t b[16] = { 'S', 'G', 'R', 'B' };
        memcpy(b + 4, s->srv_room, 6);
        be32(b + 10, sg_net_local_ipv4());
        be16(b + 14, sg_netc_port(n));
        sg_net_udp_send(u, &s->srv_udp, b, 16);
        s->rv_next = s->clock + (s->rv_acked ? 10.0 : 1.0);
    }
}

/* ---- two who found each other on Steam, without Steam between them: each tells the other over Steam where it is at home and in a VPN, both knock there at once
   (so that neither's firewall takes the other for a stranger), and what answers first is played over; nothing in two seconds: over Steam.
   The word: 'SGRW' '?' or '!' · how many · u32 nonce · so many times u32 ip, u16 port. */
#define DIRECT_FOR 2.0
#define TAILSCALE  0x64646464u             /* 100.100.100.100: only Tailscale has a way there */

/* addresses of a home network, of Tailscale: nobody is sent knocking at anybody else's */
static int is_near(uint32_t ip)
{
    return (ip & 0xFFC00000u) == 0x64400000u || (ip & 0xFF000000u) == 0x0A000000u || (ip & 0xFFF00000u) == 0xAC100000u || (ip & 0xFFFF0000u) == 0xC0A80000u;
}

static void tell_where(uint64_t to, char kind, uint32_t nonce, uint16_t port)
{
    uint8_t b[SG_NET_STEAM_WORD] = { 'S', 'G', 'R', 'W', (uint8_t)kind, 0 };
    const uint32_t ip[2] = { sg_net_local_ipv4_to(TAILSCALE), sg_net_local_ipv4() };
    uint32_t n = 10;
    be32(b + 6, nonce);
    for (int i = 0; i < 2; i++) {
        if (!is_near(ip[i]) || (i && ip[1] == ip[0])) continue;
        be32(b + n, ip[i]);
        be16(b + n + 4, port);
        n += 6;
        b[5]++;
    }
    sg_net_steam_word(to, b, n);
}

/* how many addresses are in the word; 0: none, or it isn't one */
static int where_they_are(const uint8_t* b, uint32_t len, char kind, uint32_t* nonce, sg_net_addr to[4])
{
    int n = 0;
    if (len < 10 || b[4] != (uint8_t)kind || b[5] > 4 || len < 10u + b[5] * 6u) return 0;
    *nonce = rd32(b + 6);
    for (int i = 0; i < b[5]; i++) if (is_near(rd32(b + 10 + i * 6)) && rd16(b + 14 + i * 6)) sg_net_addr_from_ipv4(rd32(b + 10 + i * 6), rd16(b + 14 + i * 6), &to[n++]);
    return n;
}

static void host_knocks(sess* s, sg_netc* n)
{
    sg_net_udp* u = sg_netc_udp(n);
    if (!u) return;
    uint64_t from;
    uint8_t b[SG_NET_STEAM_WORD];
    uint32_t len;
    while (s->cfg.steam_app && (len = sg_net_steam_heard(&from, b, 0)) > 0) {
        sg_net_addr to[4];
        uint32_t nonce = 0;
        if (!s->cfg.steam_direct) continue;
        int k = where_they_are(b, len, '?', &nonce, to);
        if (!k) continue;
        if (s->rv_bound != u) { sg_net_udp_set_filter(u, host_rv_filter, s); s->rv_bound = u; s->rv_acked = 0; s->rv_next = 0; }
        struct punch* p = NULL;                           /* (asked again: the same one) */
        for (int i = 0; i < 8 && !p; i++) if (s->punches[i].used && s->punches[i].nonce == nonce) p = &s->punches[i];
        for (int i = 0; i < 8 && !p; i++) if (!s->punches[i].used) p = &s->punches[i];
        if (!p) p = &s->punches[0];
        if (!p->used || p->nonce != nonce) { memset(p, 0, sizeof *p); p->used = 1; p->nonce = nonce; p->until = s->clock + DIRECT_FOR + 1.0; }
        memcpy(p->to, to, (size_t)k * sizeof *to);
        tell_where(from, '!', nonce, sg_netc_port(n));
    }
    for (int i = 0; i < 8; i++) {
        struct punch* p = &s->punches[i];
        if (!p->used) continue;
        if (s->clock > p->until) { p->used = 0; continue; }
        if (s->clock < p->next) continue;
        p->next = s->clock + 0.1;
        for (int k = 0; k < 4; k++) if (p->to[k].len) send_probe(u, &p->to[k], p->nonce, 'Q');
    }
}

/* joiner side, on its own socket (handed to net.c once a probe got through) */
static int join_rv_filter(void* user, const sg_net_addr* from, const uint8_t* d, uint32_t n)
{
    sess* s = (sess*)user;
    struct pjoin* j = &s->pj;
    if (n < 8 || d[0] != 'S' || d[1] != 'G' || d[2] != 'R') return 0;
    if (d[3] == 'E' && n >= 21 && rd32(d + 4) == j->nonce && j->phase == 1) {
        if (!d[8]) { j->phase = 0; return 1; }           /* no native host behind that room: WebRTC instead */
        j->native_host = 1;
        sg_net_addr_from_ipv4(rd32(d + 9), rd16(d + 13), &j->cand[0]);
        sg_net_addr_from_ipv4(rd32(d + 15), rd16(d + 19), &j->cand[1]);
        j->ncand = 2;
        j->phase = 2;
        j->next = 0;
    } else if (d[3] == 'r' && n >= 12 && rd32(d + 4) == j->nonce && j->phase == 4) {
        j->relay_sid = rd32(d + 8);
    } else if (d[3] == 'D' && j->relay && n >= 8) {
        relay_push(j->relay, rd32(d + 4), d + 8, n - 8);
    } else if ((d[3] == 'A' || d[3] == 'Q') && getenv("SGPU_NET_NO_PUNCH")) {
        /* tests: a symmetric NAT, where no probe ever arrives */
    } else if (d[3] == 'A' && rd32(d + 4) == j->nonce && !j->won) {
        j->winner = *from;
        j->won = 1;
    } else if (d[3] == 'Q') {
        send_probe(j->udp, from, rd32(d + 4), 'A');
        if (rd32(d + 4) == j->nonce && !j->won) { j->winner = *from; j->won = 1; }   /* their probe reached us: open */
    }
    return 1;
}

static int pj_handed(const struct pjoin* j) { return j->phase == 3 || j->phase == 5; }

static void pj_free(sess* s)
{
    sg_net_udp_close(s->pj.udp);
    free(s->pj.relay);
    memset(&s->pj, 0, sizeof s->pj);
}

static void pj_close(sess* s)
{
    if (!pj_handed(&s->pj)) pj_free(s);   /* handed over: freed once the endpoint is gone (pj_update) */
}

/* 1 = punching started (the WebRTC path waits), 0 = not possible */
static int pj_start(sess* s, const char* room)
{
    if (!s->server_url[0] || !server_udp(s)) return 0;
    if (s->pj.active) pj_free(s);
    if (sg_net_udp_open(NULL, 0, 4, &s->pj.udp) != SG_OK) return 0;
    sg_net_udp_set_filter(s->pj.udp, join_rv_filter, s);
    s->pj.active = 1;
    s->pj.phase = 1;
    s->pj.nonce = (uint32_t)rand() ^ (uint32_t)(s->clock * 1000.0) ^ 0x5347u;
    s->pj.t0 = s->clock;
    s->pj.next = 0;
    snprintf(s->pj.room, sizeof s->pj.room, "%s", room);
    return 1;
}

/* last resort for a native host: the server forwards our datagrams (symmetric NATs, strict firewalls) */
static void pj_relay(sess* s)
{
    struct pjoin* j = &s->pj;
    if (!j->udp && (sg_net_udp_open(NULL, 0, 4, &j->udp) != SG_OK)) return;
    sg_net_udp_set_filter(j->udp, join_rv_filter, s);
    j->active = 1;
    j->phase = 4;
    j->relay_sid = 0;
    j->t0 = s->clock;
    j->next = 0;
    sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: room %s: asking the server to relay", j->room);
}

static void jn_start(sess* s);
static void jn_reset(server_join* j);

/* returns 1 while this path is still trying */
static void st_join(sess* s, uint64_t host);

/* the host is found on Steam: is there a way to it without? 0: not tried, it goes over Steam */
static int st_direct(sess* s, uint64_t host)
{
    if (!s->cfg.steam_direct || s->pj.active || sg_net_udp_open(NULL, 0, 4, &s->pj.udp) != SG_OK) return 0;
    sg_net_udp_set_filter(s->pj.udp, join_rv_filter, s);
    s->pj.active = 1;
    s->pj.phase = 2;
    s->pj.over_steam = host;
    s->pj.nonce = (uint32_t)rand() ^ (uint32_t)(s->clock * 1000.0) ^ (uint32_t)host * 2654435761u;
    s->pj.t0 = s->clock;
    snprintf(s->pj.room, sizeof s->pj.room, "Steam");
    s->st.active = 3;
    s->st.host = host;
    s->st.lost = 0;
    return 1;
}

static void st_direct_update(sess* s)
{
    struct pjoin* j = &s->pj;
    uint64_t from;
    uint8_t b[SG_NET_STEAM_WORD];
    uint32_t len, nonce = 0;
    sg_net_addr to[4];
    while ((len = sg_net_steam_heard(&from, b, 1)) > 0) {
        int k = from == j->over_steam ? where_they_are(b, len, '!', &nonce, to) : 0;
        if (k && nonce == j->nonce) { memcpy(j->cand, to, (size_t)k * sizeof *to); j->ncand = k; }
    }
    if (s->clock - j->t0 > DIRECT_FOR) {
        uint64_t host = j->over_steam;
        sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: no way to them but Steam (%s)", j->ncand ? "nobody answers at their addresses" : "they don't say where they are");
        pj_free(s);
        st_join(s, host);
        return;
    }
    if (!j->ncand && s->clock >= j->word_next) { j->word_next = s->clock + 0.25; tell_where(j->over_steam, '?', j->nonce, sg_net_udp_port(j->udp)); }
    if (s->clock < j->next) return;
    j->next = s->clock + 0.1;
    if (!getenv("SGPU_NET_NO_PUNCH")) for (int i = 0; i < j->ncand; i++) send_probe(j->udp, &j->cand[i], j->nonce, 'Q');
}

static int pj_update(sess* s)
{
    struct pjoin* j = &s->pj;
    if (!j->active) return 0;
    if (pj_handed(j)) {                                   /* handed over: free the socket once the endpoint is gone */
        if (sg_game_net_role(s->game) == 0 && !net_module_netc(s->game)) pj_free(s);
        return 0;
    }
    if (sg_game_net_role(s->game) == 0) { pj_free(s); return 0; }
    if (j->phase == 6) return 0;
    uint8_t buf[1500];
    sg_net_addr from;
    while (j->udp && sg_net_udp_recv(j->udp, &from, buf, sizeof buf) >= 0) { }   /* the filter takes the rendezvous */
    if (j->phase == 4) {
        if (j->relay_sid) {                               /* relayed: net.c over the server */
            j->relay = (relay_tp*)calloc(1, sizeof *j->relay);
            if (!j->relay) return 0;
            j->relay->udp = j->udp;
            j->relay->server = s->srv_udp;
            sg_net_transport t;
            sg_net_addr a;
            relay_transport(j->relay, &t);
            relay_addr(j->relay_sid, &a);
            j->phase = 5;
            sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: room %s relayed by %s (session %08x)", j->room, s->server_url, j->relay_sid);
            s->jn.active = 0;
            jn_reset(&s->jn);
            net_module_join_via(s->game, &t, &a);
            return 0;
        }
        if (s->clock - j->t0 > 5.0) { j->t0 = s->clock; }   /* keep asking (joins never give up unless joinWait says so) */
        if (s->clock >= j->next) {
            j->next = s->clock + 0.3;
            uint8_t b[14] = { 'S', 'G', 'R', 'R' };
            memcpy(b + 4, j->room, 6);
            be32(b + 10, j->nonce);
            sg_net_udp_send(j->udp, &s->srv_udp, b, 14);
        }
        return 1;
    }
    if (j->over_steam && !j->won) { st_direct_update(s); return 0; }
    if (j->won) {
        sg_net_transport t;
        sg_net_udp_transport(j->udp, &t);
        j->phase = 3;
        if (j->over_steam) s->st.active = s->st.again = 0;
        char a[64];
        sg_net_addr_string(&j->winner, a, sizeof a);
        sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: punched through to %s (room %s), plain UDP", a, j->room);
        s->jn.active = 0;                                 /* the WebRTC attempt isn't needed */
        jn_reset(&s->jn);
        net_module_join_via(s->game, &t, &j->winner);
        return 0;
    }
    int no_punch = getenv("SGPU_NET_NO_PUNCH") != NULL;   /* tests: as if every NAT were symmetric */
    if (j->phase == 0 || s->clock - j->t0 > 4.0 || (no_punch && j->phase == 2)) {
        int native = j->native_host;
        sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: room %s: %s", j->room, j->phase == 0 ? "no native host, trying WebRTC" : "no direct path, trying WebRTC");
        if (native && getenv("SGPU_NET_NO_WEBRTC")) { pj_relay(s); return 1; }
        sg_net_udp_close(j->udp);
        j->udp = NULL;
        j->phase = 6;                                     /* dormant: WebRTC is trying; the relay is next if it fails */
        j->active = native;
        return 0;
    }
    if (s->clock < j->next) return 1;
    j->next = s->clock + (j->phase == 1 ? 0.3 : 0.1);
    if (j->phase == 1) {
        uint8_t b[20] = { 'S', 'G', 'R', 'J' };
        memcpy(b + 4, j->room, 6);
        be32(b + 10, j->nonce);
        be32(b + 14, sg_net_local_ipv4());
        be16(b + 18, sg_net_udp_port(j->udp));
        sg_net_udp_send(j->udp, &s->srv_udp, b, 20);
    } else if (!no_punch) {
        for (int i = 0; i < j->ncand; i++) send_probe(j->udp, &j->cand[i], j->nonce, 'Q');
    }
    return 1;
}

/* ------------------------------------------------------------------ joining a room on a signalling server */

static void jn_reset(server_join* j)
{
    sg_net_wsc_close(j->ws);
    if (!j->handed) sg_net_rtc_destroy(j->rtc);   /* once handed over, the endpoint holds it: freed after it is gone */
    j->ws = NULL;
    if (!j->handed) j->rtc = NULL;
    j->peer = -1;
    j->offered = 0;
}

static void jn_start(sess* s)
{
    server_join* j = &s->jn;
    jn_reset(j);
    char urls[SG_NET_CONFIG_MAX_ICE * 2][320];
    const char* ptrs[SG_NET_CONFIG_MAX_ICE * 2];
    int k = ice_urls(&s->cfg, urls, SG_NET_CONFIG_MAX_ICE * 2);
    for (int i = 0; i < k; i++) ptrs[i] = urls[i];
    if (!j->rtc) j->rtc = sg_net_rtc_create(ptrs, k);
    j->ws = sg_net_wsc_open(j->url);
    j->peer = j->rtc ? sg_net_rtc_offer(j->rtc) : -1;
    snprintf(j->id, sizeof j->id, "n%08x", (unsigned)rand());
    j->t0 = s->clock;
}

/* text → is it a room on a server? (a 6-letter room with sgpu.net.server, or ws://host:port/sgpu/ROOM) */
static int server_room(sess* s, const char* text, char* url, size_t ucap, char* room, size_t rcap)
{
    if (!strncmp(text, "ws://", 5)) {
        const char* slash = strrchr(text, '/');
        if (!slash || slash < text + 5 || strlen(slash + 1) != 6) return 0;
        snprintf(url, ucap, "%.*s", (int)(slash - text), text);
        if (!strchr(url + 5, '/')) snprintf(url + strlen(url), ucap - strlen(url), "/sgpu");
        snprintf(room, rcap, "%s", slash + 1);
        return 1;
    }
    const char* j = strstr(text, "join=");
    const char* code = j ? j + 5 : (strstr(text, "://") ? strrchr(text, '/') + 1 : text);
    char c[16];
    size_t n = 0;
    for (; *code && *code != '&' && *code != '#' && n < sizeof c - 1; code++) if (*code != ' ' && *code != '-') c[n++] = (char)(*code >= 'a' && *code <= 'z' ? *code - 32 : *code);
    c[n] = 0;
    if (n != 6 || strspn(c, SG_NET_CODE_ALPHABET) != 6 || !s->server_url[0]) return 0;
    snprintf(url, ucap, "%s", s->server_url);
    snprintf(room, rcap, "%s", c);
    return 1;
}

/* net_module.c hook_join: 1 = a server room, joining it here (WebRTC through the server's signalling) */
int net_session_join_server(sg_game* game, const char* text)
{
#if defined(SGPU_WEB)
    (void)game; (void)text;
    return 0;   /* the page does its own signalling (web/js/net.js) */
#else
    sess* s = get(game);
    if (!s || !text) return 0;
    char url[300], room[16];
    if (!server_room(s, text, url, sizeof url, room, sizeof room)) return 0;
    sg_net_leave(game);
    server_join* j = &s->jn;
    jn_reset(j);
    if (j->handed) { sg_net_rtc_destroy(j->rtc); j->rtc = NULL; j->handed = 0; }
    snprintf(j->url, sizeof j->url, "%s", url);
    snprintf(j->room, sizeof j->room, "%s", room);
    j->active = 1;
    j->offered = 0;
    if (!pj_start(s, room)) jn_start(s);   /* native host behind the room? plain UDP through a punched hole first */
    else { j->ws = NULL; j->peer = -1; j->t0 = s->clock; }
    sg_game_set_net_status(game, SG_NETC_ROLE_CLIENT, 1, 0, 0);
    sg_log(sg_game_context(game), SG_LOG_INFO, "net: joining room %s on %s", room, url);
    return 1;
#endif
}

static void jn_update(sess* s)
{
    server_join* j = &s->jn;
    int punching = pj_update(s);
    if (!j->active) return;
    if (punching || s->pj.phase == 4) return;
    if (!j->handed && !j->ws && j->peer < 0) jn_start(s);   /* punching gave up: WebRTC through the server */
    if (j->handed) {
        if (sg_game_net_role(s->game) == 0 && !net_module_netc(s->game)) { sg_net_rtc_destroy(j->rtc); j->rtc = NULL; j->handed = 0; j->active = 0; }
        return;
    }
    if (sg_game_net_role(s->game) == 0) { jn_reset(j); j->active = 0; return; }   /* left while signalling */
    int ws = j->ws ? sg_net_wsc_poll(j->ws) : SG_NET_WSC_FAILED;
    if (!j->offered && j->peer >= 0 && ws == SG_NET_WSC_OPEN) {
        const char* sdp = sg_net_rtc_local_sdp(j->rtc, j->peer);
        if (sdp) {
            cJSON* o = cJSON_CreateObject();
            cJSON_AddStringToObject(o, "type", "offer");
            cJSON_AddStringToObject(o, "room", j->room);
            cJSON_AddStringToObject(o, "id", j->id);
            cJSON_AddStringToObject(o, "sdp", sdp);
            const char* nm = sg_game_net_name(s->game);
            cJSON_AddStringToObject(o, "name", nm ? nm : "");
            cJSON_AddNumberToObject(o, "platform", net_session_platform(s->game));
            char* t = cJSON_PrintUnformatted(o);
            cJSON_Delete(o);
            if (t) sg_net_wsc_send(j->ws, t);
            free(t);
            j->offered = 1;
        }
    }
    char* msg;
    while (j->ws && (msg = sg_net_wsc_recv(j->ws)) != NULL) {
        cJSON* m = cJSON_Parse(msg);
        free(msg);
        const cJSON* t = cJSON_GetObjectItemCaseSensitive(m, "type");
        const cJSON* sdp = cJSON_GetObjectItemCaseSensitive(m, "sdp");
        const cJSON* reason = cJSON_GetObjectItemCaseSensitive(m, "reason");
        if (cJSON_IsString(t) && !strcmp(t->valuestring, "answer") && cJSON_IsString(sdp)) sg_net_rtc_set_answer(j->rtc, j->peer, sdp->valuestring);
        else if (cJSON_IsString(t) && !strcmp(t->valuestring, "error"))
            sg_log(sg_game_context(s->game), SG_LOG_WARN, "net: room %s: %s", j->room, cJSON_IsString(reason) ? reason->valuestring : "refused");
        cJSON_Delete(m);
    }
    if (j->peer >= 0 && sg_net_rtc_state(j->rtc, j->peer) == SG_NET_RTC_OPEN) {   /* hand the channel to net.c */
        sg_net_transport t;
        sg_net_addr a;
        sg_net_rtc_transport(j->rtc, &t);
        sg_net_rtc_addr(j->peer, &a);
        sg_net_wsc_close(j->ws);
        j->ws = NULL;
        j->handed = 1;
        net_module_join_via(s->game, &t, &a);
        return;
    }
    if (s->clock - j->t0 > (s->pj.native_host ? 8.0 : 15.0)) {
        /* no WebRTC either: for a native host the server relays (the last resort), else try again */
        if (s->pj.native_host) { jn_reset(j); pj_relay(s); }
        else jn_start(s);
    }
}

/* ------------------------------------------------------------------ joining through Steam */

static void st_join(sess* s, uint64_t host)
{
    sg_net_transport t;
    sg_net_addr a;
    sg_net_steam_transport(&t);
    sg_net_steam_addr(host, &a);
    s->st.active = s->st.again = 0;
    s->st.host = host;
    s->st.lost = 0;
    net_module_join_via(s->game, &t, &a);
}

/* joining has come to nothing, and here is why: it stays so for a screen to read */
static void join_failed(sess* s, uint32_t why)
{
    s->reason = why;
    sg_log(sg_game_context(s->game), SG_LOG_WARN, "net: joining failed (reason %u)", why);
    sg_net_leave(s->game);
    jn_reset(&s->jn);
    s->jn.active = 0;
    sg_net_steam_leave();
    memset(&s->st, 0, sizeof s->st);
    push(s, SG_NET_EV_FAILED, why, 0);
    s->state = SG_NET_STATE_FAILED;
    s->connecting_since = 0;
}

/* where the host's room is now, by what one was given to join with; 0 = it isn't known (a code is asked for: st.active 1) */
static uint64_t st_lobby(sess* s)
{
    if (!strncmp(s->st.text, "steam:", 6)) return sg_net_steam_lobby_of(strtoull(s->st.text + 6, NULL, 10));
    if (!strncmp(s->st.text, "lobby:", 6)) {
        /* (the host may have opened another one since: a friend's is found through them) */
        uint64_t l = s->st.host ? sg_net_steam_lobby_of(s->st.host) : 0;
        return l ? l : strtoull(s->st.text + 6, NULL, 10);
    }
    return 0;
}

/* net_module.c hook_join: 1 = taken care of here. "steam:<id>" is a friend's room, "lobby:<id>" one that one was invited to; a code is looked up on
   Steam first, and is the host's address on this network if nobody there has it. */
int net_session_join_steam(sg_game* game, const char* text)
{
    sess* s = get(game);
    if (!s || !text || !s->cfg.steam_app || s->st.plain) return 0;
    sg_net_steam_leave();
    memset(&s->st, 0, sizeof s->st);
    int direct = !strncmp(text, "steam:", 6) || !strncmp(text, "lobby:", 6);
    char ip[16], code[16] = "";
    uint16_t port = 0;
    if (!direct && (!sg_net_code_decode(text, ip, &port) || !sg_net_code_encode(ip, port, code))) return 0;
    int on = sg_net_steam_open(s->cfg.steam_app);
    if (!on && !direct) { s->st.missed = 2; return 0; }
    sg_net_leave(game);
    if (!on) { join_failed(s, SG_NETC_REASON_NO_STEAM); return 1; }
    snprintf(s->st.text, sizeof s->st.text, "%s", text);
    snprintf(s->st.code, sizeof s->st.code, "%s", code);
    if (direct) {
        uint64_t lobby = st_lobby(s);
        if (!lobby) { sg_log(sg_game_context(game), SG_LOG_WARN, "net: this friend has no room open on Steam"); join_failed(s, SG_NETC_REASON_NOT_FOUND); return 1; }
        s->st.active = 2;
        sg_net_steam_enter(lobby);
    } else {
        s->st.active = 1;
        sg_net_steam_find(code, net_content_hash(s->game));
        sg_log(sg_game_context(game), SG_LOG_INFO, "net: looking for room %s on Steam", code);
    }
    sg_game_set_net_status(game, SG_NETC_ROLE_CLIENT, 1, 0, 0);
    return 1;
}

/* A guest whose host doesn't answer any more. While the host is still in the lobby its datagrams find the way again by themselves; if it isn't, the
   host has perhaps started anew, and has a new lobby with the same code: one goes there. (net.c waits 20 s before it calls somebody on such a
   transport gone, they may only be busy. When Steam has seen them go, two seconds of silence are enough; five when Steam has lost this PC too.) */
static void st_watch(sess* s)
{
    sg_netc* n = net_module_netc(s->game);
    int there = sg_net_steam_host_there(), connected = n && sg_netc_state(n) == SG_NETC_STATE_CONNECTED;
    if (connected && (there > 0 || sg_netc_silence(n) < (there < 0 ? 5000 : 2000))) { s->st.lost = 0; return; }
    if (connected && s->st.lost <= 0) s->st.lost = s->clock - 3.0;
    if (s->st.lost <= 0) { s->st.lost = s->clock; return; }
    double gone = s->clock - s->st.lost;
    if (gone < 3.0 || (gone < 10.0 && there > 0)) return;      /* (one whose game broke off can stand in its old lobby for a while) */
    s->st.lost = s->clock;                              /* (again in three seconds, if this comes to nothing) */
    s->st.again = 1;
    if (s->st.code[0]) { s->st.active = 1; sg_net_steam_find(s->st.code, net_content_hash(s->game)); }
    else { uint64_t lobby = st_lobby(s); if (lobby) { s->st.active = 2; sg_net_steam_enter(lobby); } }
    if (s->st.active) sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: the host is gone from Steam, looking for its room again");
}

static void st_update(sess* s)
{
    if (!s->cfg.steam_app) return;
    uint32_t turns = sg_net_steam_overlay();
    sg_net_steam_poll();
    if (sg_net_steam_overlay() != turns) {
        sg_input_focus_lost(s->game);
        sg_log(NULL, SG_LOG_INFO, "net: Steam's window over the game opened or closed: every key is let go");
    }
    uint64_t lobby = sg_net_steam_invited();
    if (lobby) {
        char t[40];
        snprintf(t, sizeof t, "lobby:%llu", (unsigned long long)lobby);
        sg_net_join(s->game, t, 0);
        return;
    }
    if (!s->st.active && !s->st.host) return;
    if (sg_game_net_role(s->game) != SG_NETC_ROLE_CLIENT) {              /* left, or hosting now */
        sg_net_steam_leave();
        memset(&s->st, 0, sizeof s->st);
        return;
    }
    if (s->st.active == 1 && s->st.again && net_module_netc(s->game) && sg_netc_state(net_module_netc(s->game)) == SG_NETC_STATE_CONNECTED && sg_netc_silence(net_module_netc(s->game)) < 1000) s->st.active = 0;      /* there it is again */
    if (s->st.active == 1) {
        sg_net_steam_room r;
        int f = sg_net_steam_found(&r);
        if (f > 0) {
            if (r.content_hash != net_content_hash(s->game)) sg_log(sg_game_context(s->game), SG_LOG_WARN, "net: room %s runs another version of the game", s->st.code);
            sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: room %s found on Steam (%s)", s->st.code, r.name);
            s->st.active = 2;
            sg_net_steam_enter(r.lobby);
        } else if (f < 0 && s->st.again) s->st.active = 0;                /* not back yet: st_watch asks again */
        else if (f < 0) {
            char text[96];
            sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: room %s is not on Steam, trying this network", s->st.code);
            snprintf(text, sizeof text, "%s", s->st.text);
            s->st.active = 0;
            s->st.missed = 1;
            s->st.plain = 1;
            sg_net_join(s->game, text, 0);
            s->st.plain = 0;
        }
    } else if (s->st.active == 2) {
        uint64_t host;
        uint32_t why;
        int e = sg_net_steam_entered(&host, &why);
        if (e > 0) { if (!st_direct(s, host)) st_join(s, host); }
        else if (e < 0 && s->st.again) s->st.active = 0;
        else if (e < 0) join_failed(s, why);
    } else if (s->st.active != 3) st_watch(s);           /* (3: is there a way without Steam? st_direct) */
}

static void sess_update(sg_game* game, void* state, double dt)
{
    sess* s = (sess*)state;
    if (!s) return;
    s->clock += dt;
    sg_netc* n = net_module_netc(game);
    int role = sg_game_net_role(game);
    if (n != s->attached) {
        if (s->attached || s->role == SG_NETC_ROLE_HOST) teardown(s);
        if (s->seen_gen) memset(s->seen_gen, 0, s->seen_cap * sizeof *s->seen_gen);
        s->attached = n;
        s->role = n ? sg_netc_role(n) : 0;
        if (n && s->role == SG_NETC_ROLE_HOST) host_attach(s, n);
        if (n) s->sim_dirty = 1;
    }
    if (n && s->sim_dirty && s->sim_used) apply_sims(s, n);
    s->sim_dirty = 0;
    jn_update(s);
    st_update(s);
    n = net_module_netc(game);
    role = sg_game_net_role(game);
    /* status */
    int st = SG_NET_STATE_OFFLINE;
    uint32_t why = net_module_last_reason(game);
    if (role == SG_NETC_ROLE_HOST && n) st = SG_NET_STATE_CONNECTED;
    else if (role == SG_NETC_ROLE_CLIENT) {
        if (n && sg_netc_state(n) == SG_NETC_STATE_CONNECTED) st = SG_NET_STATE_CONNECTED;
        else st = SG_NET_STATE_CONNECTING;
    }
    /* joining keeps trying (the host may still be loading, or not started yet): an event per attempt, and a limit only
       when the project asks for one */
    if (st == SG_NET_STATE_CONNECTING) {
        if (s->connecting_since <= 0) { s->connecting_since = s->clock; s->attempts = 0; s->reason = 0; }
        if (n && n != s->last_try) { s->last_try = n; if (++s->attempts > 1) push(s, SG_NET_EV_CONNECTING, s->attempts, 0); }
        /* turned away: a full game stays full for a while, and another version doesn't become the same by asking (whoever can fetch the
           host's files does so within these four seconds: sg_net_turned_away) */
        int away = why == SG_NETC_REASON_REJECT_FULL || why == SG_NETC_REASON_REJECT_CONTENT || why == SG_NETC_REASON_REJECT_INPUT || why == SG_NETC_REASON_REJECT_VERSION;
        if (!away) s->turned_away = 0; else if (s->turned_away <= 0) s->turned_away = s->clock;
        if (away) s->reason = why;                          /* a screen may say so while it goes on */
        if (s->join_wait > 0 && (s->clock - s->connecting_since > s->join_wait || (away && s->clock - s->turned_away > 4.0))) {
            sg_log(sg_game_context(game), SG_LOG_WARN, "net: no host after %.0f s (%u attempts, reason %u), giving up", s->clock - s->connecting_since, s->attempts, why);
            join_failed(s, away ? why : s->st.missed == 2 ? SG_NETC_REASON_NO_STEAM : s->st.missed ? SG_NETC_REASON_NOT_FOUND : SG_NETC_REASON_CONNECT_TIMEOUT);
            return;
        }
    } else { s->connecting_since = 0; s->turned_away = 0; }
    /* pushed out by another window of the same player */
    if (st == SG_NET_STATE_OFFLINE && why == SG_NETC_REASON_REPLACED && (s->state == SG_NET_STATE_CONNECTED || s->state == SG_NET_STATE_CONNECTING)) {
        s->reason = why;
        push(s, SG_NET_EV_FAILED, why, 0);
        s->state = SG_NET_STATE_FAILED;
    }
    /* what failed stays so until something new is begun: a screen has to be able to read it */
    if (st == SG_NET_STATE_OFFLINE && s->state == SG_NET_STATE_FAILED) st = SG_NET_STATE_FAILED;
    if (st != s->state) {
        if (st == SG_NET_STATE_CONNECTING) push(s, SG_NET_EV_CONNECTING, 0, 0);
        else if (st == SG_NET_STATE_CONNECTED && role == SG_NETC_ROLE_CLIENT) push(s, SG_NET_EV_CONNECTED, sg_netc_local_slot(n), sg_netc_player_path(n, 0));
        else if (st == SG_NET_STATE_OFFLINE && s->state != SG_NET_STATE_OFFLINE && s->state != SG_NET_STATE_FAILED) push(s, SG_NET_EV_DISCONNECTED, s->reason, 0);
        if (s->state == SG_NET_STATE_CONNECTED && st == SG_NET_STATE_CONNECTING) push(s, SG_NET_EV_DISCONNECTED, s->reason, 0);
        s->state = st;
    }
    measure(s, game, n, role, st == SG_NET_STATE_CONNECTED);
    if (n) roster_events(s, n);
    if (n && s->role == SG_NETC_ROLE_HOST) {
        host_update(s);
        host_rv_update(s, n);
        host_steam(s, n);
        host_knocks(s, n);
        announce(s, n);
    }
    if (s->lan && sg_net_lan_poll(s->lan) && s->lan_listen) push(s, SG_NET_EV_LAN_CHANGED, 0, 0);
}

static const sg_module sess_module = {
    .name = "netsession",
    .order = 31,
    .create = sess_create,
    .destroy = sess_destroy,
    .update = sess_update,
};
SG_MODULE_REGISTER(sess_module)

/* ------------------------------------------------------------------ public API */

SG_API sg_result sg_net_host_room(sg_game* game, const sg_net_room_desc* desc)
{
    sess* s = get(game);
    if (!s) return sg_fail(SG_ERROR, "net: no session module for this game");
    sg_net_room_desc d;
    memset(&d, 0, sizeof d);
    if (desc) memcpy(&d, desc, desc->size && desc->size < sizeof d ? desc->size : sizeof d);
    s->room_flags = d.flags;
    snprintf(s->room_name, sizeof s->room_name, "%s", d.name ? d.name : "");
    uint16_t port = d.port ? d.port : (s->cfg.port ? s->cfg.port : SG_NETC_DEFAULT_PORT);
    sg_netc* cur = net_module_netc(game);
    if (cur && sg_netc_role(cur) == SG_NETC_ROLE_HOST && (!d.port || d.port == sg_netc_port(cur)))
    {
        sg_log(sg_game_context(game), SG_LOG_INFO, "net: already hosting room %s: session kept", s->code);
        return SG_OK;   /* already hosting this room: the players stay (the name / flags apply to the announcements) */
    }
    sg_result r = SG_ERROR;
    for (int i = 0; i < 16; i++) {          /* busy ports move up by one (several hosts on one machine) */
        r = sg_net_host(game, (uint16_t)(port + i));
        if (r == SG_OK) break;
    }
    return r;
}

SG_API sg_result sg_net_join_room(sg_game* game, const char* code) { return sg_net_join(game, code, 0); }

SG_API void sg_net_set_platform(sg_game* game, uint32_t platform)
{
    sess* s = get(game);
    if (s) { s->platform = platform; s->platform_set = 1; }
}

/* what this game reports (net_module.c make_config, announcements, signalling) */
uint32_t net_session_platform(sg_game* game)
{
    sess* s = get(game);
    return s && s->platform_set ? s->platform : sg_net_local_platform();
}

SG_API void sg_net_set_room_state(sg_game* game, uint32_t state)
{
    sess* s = get(game);
    if (s) s->room_state = state;
}

SG_API sg_result sg_net_get_info(sg_game* game, sg_net_info* out)
{
    if (!out) return sg_fail(SG_ERROR_INVALID_ARG, "net: out is NULL");
    uint32_t size = out->size && out->size < sizeof *out ? out->size : sizeof *out;
    sg_net_info i;
    memset(&i, 0, sizeof i);
    i.size = size;
    sess* s = get(game);
    sg_netc* n = net_module_netc(game);
    i.role = game ? sg_game_net_role(game) : 0;
    if (s) {
        i.state = s->state;
        i.reason = s->reason;
        i.flags = s->flags;
        i.room_state = s->room_state;
        snprintf(i.code, sizeof i.code, "%s", s->code);
        snprintf(i.address, sizeof i.address, "%s", s->address);
        if (i.role == SG_NETC_ROLE_CLIENT) net_join_address(game, i.address, sizeof i.address);
        snprintf(i.link, sizeof i.link, "%s", s->link);
        snprintf(i.room, sizeof i.room, "%s", s->srv_room);
    }
    if (n) {
        i.local_slot = sg_netc_local_slot(n);
        sg_netc_stats st;
        st.size = sizeof st;
        sg_netc_stats_get(n, &st);
        i.player_count = st.player_count;
    }
    rbm_replay_net_info(game, &i);   /* a rollback replay: the recorded seat's view */
    memcpy(out, &i, size);
    return SG_OK;
}

/* what this player is called: the name that was set (--name, sg_net_set_name), else the one on Steam. NULL: neither.
   ask: Steam may be started for it (a session begins) */
const char* net_session_name(sg_game* game, int ask)
{
    const char* n = game ? sg_game_net_name(game) : NULL;
    if (n && n[0]) return n;
#if !defined(SGPU_WEB)
    sess* s = get(game);
    if (s && s->cfg.steam_app) {
        if (ask) sg_net_steam_open(s->cfg.steam_app);
        return sg_net_steam_name();
    }
#endif
    return NULL;
}

SG_API uint64_t sg_net_steam_id(sg_game* game)
{
#if !defined(SGPU_WEB)
    sess* s = get(game);
    if (s && s->cfg.steam_app && sg_net_steam_open(s->cfg.steam_app)) return sg_net_steam_me();
#else
    (void)game;
#endif
    return 0;
}

SG_API sg_result sg_net_player_info_get(sg_game* game, uint32_t slot, sg_net_player_info* out)
{
    if (!out) return sg_fail(SG_ERROR_INVALID_ARG, "net: out is NULL");
    uint32_t size = out->size && out->size < sizeof *out ? out->size : sizeof *out;
    sg_net_player_info p;
    memset(&p, 0, sizeof p);
    p.size = size;
    sg_netc* n = net_module_netc(game);
    uint32_t gen = 0;
    char name[SG_NETC_NAME_MAX];
    if (n && sg_netc_player(n, slot, &gen, name)) {
        p.connected = 1;
        p.generation = gen;
        p.platform = sg_netc_player_platform(n, slot);
        int host = sg_netc_role(n) == SG_NETC_ROLE_HOST;
        p.transport = host ? (slot ? sg_netc_player_path(n, slot) : SG_NET_PATH_NONE)
                           : (slot == sg_netc_local_slot(n) || slot == 0 ? sg_netc_player_path(n, 0) : SG_NET_PATH_NONE);
        sg_netc_stats st;
        st.size = sizeof st;
        if (host ? (slot && sg_netc_peer_stats(n, slot, &st) == SG_OK) : (slot == 0 && sg_netc_peer_stats(n, 0, &st) == SG_OK)) p.rtt_ms = st.rtt_ms;
        snprintf(p.name, sizeof p.name, "%s", name);
        if (host && slot) sg_netc_player_address(n, slot, p.address, sizeof p.address);
#if !defined(SGPU_WEB)
        /* (the host knows who each client is, a client only who the host is: what somebody says about themselves counts for nothing) */
        sg_net_addr a;
        if (slot == sg_netc_local_slot(n)) p.steam_id = sg_net_steam_me();
        else if ((host || slot == 0) && sg_netc_player_addr(n, slot, &a)) p.steam_id = sg_net_steam_whose(&a);
#endif
    }
    /* offline: nobody is connected, but this player has a name */
    if (!n && slot == 0) { const char* mine = net_session_name(game, 0); if (mine) snprintf(p.name, sizeof p.name, "%s", mine); }
#if !defined(SGPU_WEB)
    if (!n && slot == 0) p.steam_id = sg_net_steam_me();
#endif
    rbm_replay_player_info(game, slot, &p);   /* a rollback replay: the recorded session's roster */
    memcpy(out, &p, size);
    return SG_OK;
}

#if !defined(SGPU_WEB)
/* "100.64.0.2:27015" -> its number in host order, 0 = something else ("steam:...", a name) */
static uint32_t ip_of(const char* address)
{
    unsigned v[4], port = 0;
    char more = 0;
    int k = sscanf(address, "%u.%u.%u.%u:%u%c", &v[0], &v[1], &v[2], &v[3], &port, &more);
    if (k < 4 || k > 5 || v[0] > 255 || v[1] > 255 || v[2] > 255 || v[3] > 255) return 0;
    return v[0] << 24 | v[1] << 16 | v[2] << 8 | v[3];
}

static void friends_known(sess* s)
{
    uint32_t ip[8], n = 0;
    for (uint32_t i = 0; i < s->friend_count; i++) { uint32_t v = ip_of(s->friends[i].address); if (v) ip[n++] = v; }
    sg_net_lan_set_friends(s->lan, ip, n);
}

/* those one has played with come first, in their order; who doesn't answer has no seats */
static uint32_t friends_first(sess* s, sg_net_lan_game* out, uint32_t n, uint32_t max)
{
    uint32_t at = 0;
    for (uint32_t i = 0; i < s->friend_count && at < max; i++) {
        uint32_t ip = ip_of(s->friends[i].address), k = at;
        for (; k < n; k++) if (ip && ip_of(out[k].address) == ip) break;
        sg_net_lan_game g;
        if (k < n) { g = out[k]; memmove(out + at + 1, out + at, (k - at) * sizeof *out); }
        else {
            memset(&g, 0, sizeof g);
            snprintf(g.name, sizeof g.name, "%s", s->friends[i].name);
            snprintf(g.address, sizeof g.address, "%s", s->friends[i].address);
            if (n < max) n++;
            memmove(out + at + 1, out + at, (n - at - 1) * sizeof *out);
        }
        out[at++] = g;
    }
    return n;
}
#endif

SG_API void sg_net_set_friends(sg_game* game, const sg_net_friend* friends, uint32_t count)
{
    sess* s = get(game);
    if (!s || (count && !friends)) return;
    s->friend_count = count < 8 ? count : 8;
    memcpy(s->friends, friends, s->friend_count * sizeof *friends);
#if !defined(SGPU_WEB)
    if (s->lan) friends_known(s);
#endif
}

SG_API void sg_net_set_join_wait(sg_game* game, double seconds)
{
    sess* s = get(game);
    if (s && !getenv("SGPU_NET_JOIN_WAIT")) s->join_wait = seconds > 0 ? seconds : 0;      /* (the player sets it at every start) */
}

SG_API uint32_t sg_net_lan_list(sg_game* game, sg_net_lan_game* out, uint32_t max)
{
#if defined(SGPU_WEB)
    (void)game; (void)out; (void)max;
    return 0;
#else
    sess* s = get(game);
    if (!s) return 0;
    if (!s->lan) s->lan = sg_net_lan_open();
    uint32_t n = 0;
    if (s->lan) {
        if (!s->lan_listen) { s->lan_listen = 1; sg_net_lan_query(s->lan); friends_known(s); }
        sg_net_lan_ask_friends(s->lan, sg_game_net_role(game) == 0);
        sg_net_lan_poll(s->lan);
        if (out && max) n = sg_net_lan_games(s->lan, out, max, net_content_hash(s->game));
    }
    if (out && max) n = friends_first(s, out, n, max);
    /* friends who host through Steam, wherever they are (one on this network is listed already) */
    if (s->cfg.steam_app && out && sg_net_steam_open(s->cfg.steam_app)) {
        sg_net_steam_room r[16];
        uint32_t k = sg_net_steam_friends(r, 16);
        for (uint32_t i = 0; i < k && n < max; i++) {
            int there = 0, known = -1;
            for (uint32_t j = 0; j < n; j++) { there |= !strcmp(out[j].code, r[i].code); if (!out[j].max_players && !strcmp(out[j].name, r[i].name)) known = (int)j; }
            if (there) continue;
            sg_net_lan_game* g = &out[known >= 0 ? (uint32_t)known : n++];      /* (somebody one has played with, found this way) */
            memset(g, 0, sizeof *g);
            snprintf(g->name, sizeof g->name, "%s", r[i].name);
            snprintf(g->address, sizeof g->address, "steam:%llu", (unsigned long long)r[i].host);
            snprintf(g->code, sizeof g->code, "%s", r[i].code);
            g->players = r[i].players;
            g->max_players = r[i].max_players;
            g->room_state = r[i].room_state;
            g->platform = r[i].platform;
            g->same_game = r[i].content_hash == net_content_hash(s->game);
        }
    }
    /* who answers first, in this order; friends who aren't there after them */
    for (uint32_t i = 1; out && i < n; i++) {
        if (!out[i].max_players) continue;
        sg_net_lan_game g = out[i];
        uint32_t k = i;
        for (; k && !out[k - 1].max_players; k--) out[k] = out[k - 1];
        out[k] = g;
    }
    return n;
#endif
}

SG_API void sg_net_set_sim(sg_game* game, int32_t slot, const sg_net_sim* sim)
{
    sess* s = get(game);
    if (!s || slot >= SESS_SIMS) return;
    int lo = slot < 0 ? 0 : slot, hi = slot < 0 ? SESS_SIMS : slot + 1;
    for (int i = lo; i < hi; i++) {
        s->sim_on[i] = sim != NULL;
        if (sim) { memset(&s->sim[i], 0, sizeof s->sim[i]); memcpy(&s->sim[i], sim, sim->size && sim->size < sizeof *sim ? sim->size : sizeof *sim); }
        if (slot < 0 && i) s->sim_on[i] = 0;   /* -1: the default for every link (index 0) */
    }
    s->sim_dirty = 1;
    s->sim_used = 1;
}

SG_API sg_result sg_net_host_add_transport(sg_game* game, const sg_net_transport* t)
{
    sess* s = get(game);
    if (!s || !t || !t->send || !t->recv) return sg_fail(SG_ERROR_INVALID_ARG, "net: bad transport");
    if (s->extra_count >= SESS_EXTRA) return sg_fail(SG_ERROR, "net: too many transports");
    memset(&s->extra[s->extra_count], 0, sizeof s->extra[0]);
    memcpy(&s->extra[s->extra_count], t, t->size && t->size < sizeof *t ? t->size : sizeof *t);
    s->extra_count++;
    sg_netc* n = net_module_netc(game);
    if (n && sg_netc_role(n) == SG_NETC_ROLE_HOST) return sg_netc_add_transport(n, &s->extra[s->extra_count - 1]);
    return SG_OK;
}

SG_API sg_result sg_net_join_transport(sg_game* game, const sg_net_transport* t, const sg_net_addr* host)
{
    return net_module_join_via(game, t, host);
}

static double mono_ms(void)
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

/* `sgpu-player --signal [PORT]`: the self-hostable signalling server (net_ws.c relay mode; tools/net/signal-server.mjs
   is the same in Node). Blocks for `seconds` (0 = until *stop becomes non-zero, or forever with stop NULL). */
SG_API sg_result sg_net_signal_serve(uint16_t port, const char* cert_pem, const char* key_pem, double seconds, volatile int* stop)
{
#if defined(SGPU_WEB)
    (void)port; (void)cert_pem; (void)key_pem; (void)seconds; (void)stop;
    return sg_fail(SG_ERROR, "net: a page can't serve");
#else
    sg_net_ws* w = sg_net_ws_listen(port ? port : 27100);
    if (!w) return sg_fail(SG_ERROR_IO, "net: can't listen on TCP port %u", port ? port : 27100);
    sg_net_ws_set_relay(w, 1);
    int tls = sg_net_ws_tls(w, cert_pem, key_pem);
    /* UDP on the same port number: STUN binding + the hole-punch rendezvous (see tools/net/signal-server.mjs) */
    sg_net_udp* u = NULL;
    sg_net_udp_open(NULL, port ? port : 27100, 4, &u);
    struct { char room[7]; sg_net_addr pub; uint32_t lan_ip; uint16_t lan_port; time_t t; } reg[256];
    memset(reg, 0, sizeof reg);
    /* relay sessions (SG_NET_PATH_RELAY): joiner end a, host end b, a token bucket each */
    enum { RELAYS = 1024 };
    static struct { uint32_t sid; sg_net_addr a, b; double tokens, at, last; } rl[RELAYS];
    memset(rl, 0, sizeof rl);
    const char* rr = getenv("SGPU_NET_RELAY_RATE");
    double relay_rate = rr ? atof(rr) : (double)(4 << 20);
    int relay_off = getenv("SGPU_NET_NO_RELAY") != NULL;
    double t_ms = 0;
    printf("SGPU_SIGNAL {\"port\":%u,\"tls\":%d,\"fingerprint\":\"%s\"}\n", port ? port : 27100, tls, sg_net_ws_tls_fingerprint(w));
    fflush(stdout);
    time_t start = time(NULL);
    while (!(stop && *stop) && (seconds <= 0 || difftime(time(NULL), start) < seconds)) {
        sg_net_ws_offer o;
        while (sg_net_ws_poll(w, &o)) { sg_net_ws_error(w, o.conn, o.id, "this is a signalling server: offers need a room"); free(o.sdp); }
        uint8_t d[1500];
        sg_net_addr from;
        int k;
        t_ms = mono_ms();
        while (u && (k = sg_net_udp_recv(u, &from, d, sizeof d)) >= 0) {
            uint32_t ip; uint16_t fport;
            if (!sg_net_addr_ipv4(&from, &ip, &fport)) continue;
            if (k >= 8 && d[0] == 'S' && d[1] == 'G' && d[2] == 'R' && d[3] == 'D') {   /* relayed datagram */
                uint32_t sid = rd32(d + 4);
                for (int i = 0; i < RELAYS; i++) {
                    if (rl[i].sid != sid) continue;
                    rl[i].tokens += (t_ms - rl[i].at) * relay_rate / 1000.0;
                    if (rl[i].tokens > relay_rate / 4) rl[i].tokens = relay_rate / 4;
                    rl[i].at = t_ms;
                    if (rl[i].tokens < k) break;            /* over the rate: dropped */
                    rl[i].tokens -= k;
                    rl[i].last = t_ms;
                    if (sg_net_addr_equal(&from, &rl[i].a)) sg_net_udp_send(u, &rl[i].b, d, (uint32_t)k);
                    else if (sg_net_addr_equal(&from, &rl[i].b)) sg_net_udp_send(u, &rl[i].a, d, (uint32_t)k);
                    break;
                }
                continue;
            }
            if (k >= 14 && d[0] == 'S' && d[1] == 'G' && d[2] == 'R' && d[3] == 'R' && !relay_off) {   /* allocate a relay */
                char room[7];
                memcpy(room, d + 4, 6); room[6] = 0;
                int h = -1;
                for (int i = 0; i < 256 && h < 0; i++) if (reg[i].room[0] && !strcmp(reg[i].room, room)) h = i;
                if (h < 0 || !sg_net_ws_has_room(w, room)) continue;
                int slot = -1;
                for (int i = 0; i < RELAYS && slot < 0; i++) if (!rl[i].sid || t_ms - rl[i].last > 60000.0) slot = i;
                if (slot < 0) continue;
                uint32_t sid;
                do sid = (uint32_t)rand() * 2654435761u ^ (uint32_t)rand(); while (!sid);
                rl[slot].sid = sid; rl[slot].a = from; rl[slot].b = reg[h].pub;
                rl[slot].tokens = relay_rate / 4; rl[slot].at = rl[slot].last = t_ms;
                uint8_t r[12] = { 'S', 'G', 'R', 'r' };
                memcpy(r + 4, d + 10, 4); be32(r + 8, sid);
                sg_net_udp_send(u, &from, r, 12);
                uint8_t t[8] = { 'S', 'G', 'R', 'T' };
                be32(t + 4, sid);
                sg_net_udp_send(u, &reg[h].pub, t, 8);
                continue;
            }
            if (k >= 20 && rd16(d) == 0x0001 && rd32(d + 4) == 0x2112A442u) {        /* STUN Binding Request */
                uint8_t r[32];
                be16(r, 0x0101); be16(r + 2, 12); memcpy(r + 4, d + 4, 16);
                be16(r + 20, 0x0020); be16(r + 22, 8); r[24] = 0; r[25] = 1;
                be16(r + 26, fport ^ 0x2112u); be32(r + 28, ip ^ 0x2112A442u);
                sg_net_udp_send(u, &from, r, 32);
                continue;
            }
            if (k < 10 || d[0] != 'S' || d[1] != 'G' || d[2] != 'R') continue;
            char room[7];
            memcpy(room, d + 4, 6); room[6] = 0;
            if (d[3] == 'B' && k >= 16) {
                int slot = -1;
                for (int i = 0; i < 256 && slot < 0; i++) if (!strcmp(reg[i].room, room)) slot = i;
                for (int i = 0; i < 256 && slot < 0; i++) if (!reg[i].room[0] || difftime(time(NULL), reg[i].t) > 60) slot = i;
                if (slot < 0) continue;
                snprintf(reg[slot].room, sizeof reg[slot].room, "%s", room);
                reg[slot].pub = from; reg[slot].lan_ip = rd32(d + 10); reg[slot].lan_port = rd16(d + 14); reg[slot].t = time(NULL);
                uint8_t r[10] = { 'S', 'G', 'R', 'b' };
                be32(r + 4, ip); be16(r + 8, fport);
                sg_net_udp_send(u, &from, r, 10);
            } else if (d[3] == 'J' && k >= 20) {
                int h = -1;
                for (int i = 0; i < 256 && h < 0; i++) if (reg[i].room[0] && !strcmp(reg[i].room, room)) h = i;
                int live = h >= 0 && sg_net_ws_has_room(w, room) && difftime(time(NULL), reg[h].t) < 30;
                uint8_t e[21] = { 'S', 'G', 'R', 'E' };
                memcpy(e + 4, d + 10, 4);
                e[8] = (uint8_t)live;
                uint32_t hip = 0; uint16_t hport = 0;
                if (live) {
                    sg_net_addr_ipv4(&reg[h].pub, &hip, &hport);
                    be32(e + 9, hip); be16(e + 13, hport); be32(e + 15, reg[h].lan_ip); be16(e + 19, reg[h].lan_port);
                }
                sg_net_udp_send(u, &from, e, 21);
                if (live) {
                    uint8_t pp[20] = { 'S', 'G', 'R', 'P' };
                    memcpy(pp + 4, d + 10, 4);
                    be32(pp + 8, ip); be16(pp + 12, fport);
                    memcpy(pp + 14, d + 14, 6);
                    sg_net_udp_send(u, &reg[h].pub, pp, 20);
                }
            }
        }
#if defined(_WIN32)
        Sleep(2);
#else
        usleep(2000);
#endif
    }
    sg_net_ws_close(w);
    sg_net_udp_close(u);
    return SG_OK;
#endif
}
