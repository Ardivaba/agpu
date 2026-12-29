/*
 * net_api.c — the game-facing side of multiplayer (docs/multiplayer.md): what GPU# / GSX code asks for and sees.
 *
 *   requests: GPU user events from Network.Host / Join / Leave / QuickMatch / JoinLan / RefreshLan / SetRoomState /
 *             SetName / SimulateLag (sgpu_net_ui.glsl sgEmit 1120..1128, never from a re-simulated tick) -> the session API
 *             (sg_net_host_room, sg_net_join_room, ... in sgpu.h: transport)
 *   display:  the UI buffer's net region (layout: shaders/components/sgpu_net.glsl), filled every frame by the ui
 *             module through sg_net_ui_fill: state, room code, share link, per-slot names / platforms / round trips,
 *             the LAN list. Sized from the project's player count: no fixed cap.
 *
 * The rollback contract (input words, slot flags, resimulation) is src/net/rollback*.c; the capture of the local
 * [NetInput] struct is sg_components_net_capture (comp_module.c).
 */
#include "game/module.h"
#include "net/net_config.h"
#include "net/net.h"
#include "net/net_qr.h"
#include "net/rollback.h"
#include "net/rollback_module.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* transport's session API (sgpu.h, src/net/net_session.c); 0 builds the fallback (sg_net_host / sg_net_join only) */
#ifndef SG_NET_HAVE_ROOMS
#define SG_NET_HAVE_ROOMS 1
#endif

enum { EV_HOST = 1120, EV_JOIN = 1121, EV_LEAVE = 1122, EV_QUICK = 1123, EV_JOIN_LAN = 1124, EV_REFRESH_LAN = 1125,
       EV_ROOM_STATE = 1126, EV_NAME = 1127, EV_SIMULATE = 1128 };

#define NET_UI_HEADER  64u
#define NET_UI_ROW     16u
#define NET_UI_LAN_MAX 32u
#define NET_UI_QR      (2u + (SG_NET_QR_MAX * SG_NET_QR_MAX + 31u) / 32u)   /* size, -, then one bit a module, row by row */

typedef struct netapi_state {
    sg_game*      game;
    sg_net_config cfg;
    bool          lan;              /* the game asked for the LAN list (RefreshLan / JoinLan / QuickMatch): keep listening */
    /* the last lists the screens were given: a press on one of its lines comes a few frames later, and the list may be another one by then */
    struct { uint32_t n; char address[NET_UI_LAN_MAX][64]; } shown[8];
    uint32_t      shown_at;
} netapi_state;

static uint32_t project_max_players(sg_game* game)
{
    sg_net_config c;
    sg_net_config_parse(sg_game_project(game), &c);
    uint32_t n = c.max_players ? c.max_players : sg_game_max_players(game);
    return n ? n : 1;
}

/* the net region's size (ui module, at activation) */
uint32_t sg_net_ui_words(sg_game* game)
{
    return NET_UI_HEADER + project_max_players(game) * (NET_UI_ROW + 4u) + NET_UI_LAN_MAX * NET_UI_ROW + NET_UI_QR;
}

/* where the CPU-written part of the region ends: the viewer rows after it are the GPU's (Network.SetViewer) */
uint32_t sg_net_ui_cpu_words(sg_game* game)
{
    return NET_UI_HEADER + project_max_players(game) * NET_UI_ROW + NET_UI_LAN_MAX * NET_UI_ROW + NET_UI_QR;
}

static void put_text(uint32_t* w, uint32_t words, const char* s)
{
    memset(w, 0, words * 4);
    size_t n = strlen(s);
    if (n > words * 4) n = words * 4;
    memcpy(w, s, n);   /* little endian: byte i of the string is byte i & 3 of word i >> 2 */
}

/* the code's GPU form (sg_net_code_pack: x chars 0..5, y chars 6..9 + length in bits 28..31) */
static void pack_code(const char* code, uint32_t* lo, uint32_t* hi)
{
    static const char alphabet[] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    uint32_t n = 0;
    *lo = *hi = 0;
    for (const char* p = code; *p && n < 10; p++) {
        char c = *p >= 'a' && *p <= 'z' ? (char)(*p - 32) : *p;
        const char* at = strchr(alphabet, c);
        if (!at || !c) continue;
        uint32_t k = (uint32_t)(at - alphabet);
        if (n < 6) *lo |= k << (n * 5); else *hi |= k << ((n - 6) * 5);
        n++;
    }
    if (n) *hi |= n << 28;
}

static void unpack_code(uint32_t lo, uint32_t hi, uint32_t len, char* out /* >= 16 */)
{
    static const char alphabet[] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    if (len > 10) len = 10;
    for (uint32_t i = 0; i < len; i++) out[i] = alphabet[(i < 6 ? lo >> (i * 5) : hi >> ((i - 6) * 5)) & 31u];
    out[len] = 0;
}

/* SG_NETC_REASON_* as GPU#'s NetFailReason */
static uint32_t fail_reason(uint32_t r)
{
    switch (r) {
    case SG_NETC_REASON_REJECT_FULL: return 1;
    case SG_NETC_REASON_REJECT_VERSION: case SG_NETC_REASON_REJECT_CONTENT: case SG_NETC_REASON_REJECT_INPUT: return 2;
    case SG_NETC_REASON_LEFT: case SG_NETC_REASON_HOST_SHUTDOWN: return 4;
    case SG_NETC_REASON_TIMEOUT: case SG_NETC_REASON_CONNECT_TIMEOUT: return 5;
    case SG_NETC_REASON_KICKED: return 6;
    case SG_NETC_REASON_REPLACED: return 8;
    case SG_NETC_REASON_NOT_FOUND: return 3;
    case SG_NETC_REASON_REFUSED: return 7;
    case SG_NETC_REASON_NO_STEAM: return 9;
    default: return 0;
    }
}

/* the line, for the game's own page (src/game/perf.c): KB in and out a second, input delay in ticks, what gets lost (0..1) */
sg_netc* net_module_netc(sg_game* game);   /* net_module.c */
void sg_net_perf(sg_game* game, float out[4]);
void sg_net_perf(sg_game* game, float out[4])
{
    rb_stats rb = { 0 };
    sg_netc* net = net_module_netc(game);
    sg_netc_stats st = { .size = sizeof st };
    if (net && sg_netc_stats_get(net, &st) == SG_OK) {
        out[0] = st.bytes_in_per_sec / 1024.0f;
        out[1] = st.bytes_out_per_sec / 1024.0f;
        out[3] = st.loss_in > st.loss_out ? st.loss_in : st.loss_out;
    }
    if (net && rbm_stats(game, &rb)) out[2] = (float)rb.input_delay;
}

void sg_net_ui_fill(sg_game* game, uint32_t* w, uint32_t n)
{
    if (!w || n < NET_UI_HEADER) return;
    memset(w, 0, n * 4);
    uint32_t rows = (n - NET_UI_HEADER - NET_UI_LAN_MAX * NET_UI_ROW - NET_UI_QR) / (NET_UI_ROW + 4u);
    w[4] = rows;
    w[5] = rows;
    w[10] = NET_UI_HEADER;
    w[11] = NET_UI_HEADER + rows * NET_UI_ROW;
    w[15] = w[11] + NET_UI_LAN_MAX * NET_UI_ROW;   /* the join link's QR code */
    w[14] = w[15] + NET_UI_QR;                      /* the viewer rows (GPU-written) */
    sg_game_stats stats = { .size = sizeof stats };
    sg_game_get_stats(game, &stats);
    w[2] = (uint32_t)stats.net_role;
    w[3] = sg_game_local_slot(game);
    w[0] = stats.net_role ? 2u : 0u;   /* connected while hosting / joined (refined by the session API) */
#if SG_NET_HAVE_ROOMS
    sg_net_info info = { .size = sizeof info };
    if (sg_net_get_info(game, &info) == SG_OK) {
        w[0] = (uint32_t)info.state;
        w[1] = fail_reason(info.reason);
        w[2] = (uint32_t)info.role;
        w[3] = info.local_slot;
        pack_code(info.code, &w[6], &w[7]);
        w[8] = info.flags;
        w[13] = info.room_state;
        size_t L = strlen(info.link);
        w[12] = (uint32_t)(L > 128 ? 128 : L);
        put_text(w + 16, 32, info.link);
        /* the link's QR code (encoded when the link changes) */
        static char qr_text[192];
        static uint8_t qr[SG_NET_QR_MAX * SG_NET_QR_MAX];
        static int qr_size;
        if (strcmp(qr_text, info.link) != 0) {
            snprintf(qr_text, sizeof qr_text, "%s", info.link);
            qr_size = info.link[0] ? sg_net_qr_encode(info.link, qr) : 0;
        }
        uint32_t* q = w + w[15];
        q[0] = (uint32_t)qr_size;
        for (int k = 0; k < qr_size * qr_size; k++) if (qr[k]) q[2 + k / 32] |= 1u << (k % 32);
    }
    for (uint32_t s = 0; s < rows; s++) {
        uint32_t* r = w + NET_UI_HEADER + s * NET_UI_ROW;
        sg_net_player_info pi = { .size = sizeof pi };
        if (sg_net_player_info_get(game, s, &pi) != SG_OK) continue;
        r[0] = pi.connected;
        r[1] = pi.platform;
        r[2] = pi.rtt_ms;
        r[4] = pi.generation;
        r[5] = pi.transport;
        size_t L = strnlen(pi.name, sizeof pi.name);
        r[6] = (uint32_t)L;
        put_text(r + 8, 8, pi.name);
    }
    /* how the line does, counted since the session began (Network.Measured); w[56..63] are the GPU's own */
    rb_stats rb = { 0 };
    if (stats.net_role && rbm_stats(game, &rb)) {
        w[48] = (uint32_t)rb.tick;
        w[49] = (uint32_t)rb.rollbacks;
        w[50] = (uint32_t)rb.resim_ticks;
        w[51] = (uint32_t)rb.corrections;
        w[52] = (uint32_t)rb.pictures_back;
        w[53] = (uint32_t)rb.stalls;
        w[54] = rb.max_depth;
        w[55] = rb.jitter_ms;
    }
    netapi_state* st = sg_game_module_state(game, "netapi");
    sg_net_lan_game lan[NET_UI_LAN_MAX];
    uint32_t count = st && st->lan ? sg_net_lan_list(game, lan, NET_UI_LAN_MAX) : 0;   /* (the first call starts listening) */
    w[9] = count;
    if (st) {
        uint32_t k = ++st->shown_at & 7u;
        st->shown[k].n = count;
        for (uint32_t i = 0; i < count; i++) memcpy(st->shown[k].address[i], lan[i].address, sizeof lan[i].address);
    }
    for (uint32_t i = 0; i < count; i++) {
        uint32_t* r = w + w[11] + i * NET_UI_ROW;
        r[0] = lan[i].players;
        r[1] = lan[i].max_players;
        r[2] = lan[i].platform;
        pack_code(lan[i].code, &r[3], &r[4]);
        r[5] = lan[i].room_state;
        size_t L = strnlen(lan[i].name, sizeof lan[i].name);
        r[6] = (uint32_t)L;
        r[7] = lan[i].same_game;
        put_text(r + 8, 8, lan[i].name);
    }
#else
    (void)pack_code;
    (void)put_text;
#endif
}

/* ------------------------------------------------------------------ requests from game code */

static void on_events(sg_game* game, void* state, const sg_event* ev, uint32_t count)
{
    netapi_state* st = state;
    for (uint32_t i = 0; i < count; i++) {
        const sg_event* e = &ev[i];
        if (e->type < EV_HOST || e->type > EV_SIMULATE) continue;
        if (e->type == EV_QUICK || e->type == EV_JOIN_LAN || e->type == EV_REFRESH_LAN) st->lan = true;
        switch (e->type) {
        case EV_HOST: {
#if SG_NET_HAVE_ROOMS
            sg_net_room_desc d = { .size = sizeof d, .max_players = e->a };
            if (sg_net_host_room(game, &d) != SG_OK) sg_log(NULL, SG_LOG_WARN, "Network.Host: %s", sg_last_error());
#else
            if (sg_net_host(game, st->cfg.port) != SG_OK) sg_log(NULL, SG_LOG_WARN, "Network.Host: %s", sg_last_error());
#endif
            break;
        }
        case EV_JOIN: {
            char code[16];
            uint32_t len = e->c ? e->c : (e->b >> 28) & 15u;
            unpack_code(e->a, e->b & 0x0FFFFFFFu, len, code);
#if SG_NET_HAVE_ROOMS
            if (sg_net_join_room(game, code) != SG_OK) sg_log(NULL, SG_LOG_WARN, "Network.Join(%s): %s", code, sg_last_error());
#else
            if (sg_net_join(game, code, 0) != SG_OK) sg_log(NULL, SG_LOG_WARN, "Network.Join(%s): %s", code, sg_last_error());
#endif
            break;
        }
        case EV_LEAVE: sg_net_leave(game); break;
#if SG_NET_HAVE_ROOMS
        case EV_QUICK: {
            /* LAN quick match: the first joinable room in the lobby with a free seat, else host one */
            sg_net_lan_game lan[NET_UI_LAN_MAX];
            uint32_t n = sg_net_lan_list(game, lan, NET_UI_LAN_MAX), pick = n;
            for (uint32_t k = 0; k < n && pick == n; k++)
                if (lan[k].same_game && lan[k].room_state == SG_NET_ROOM_STATE_LOBBY && lan[k].players < lan[k].max_players) pick = k;
            if (pick < n) sg_net_join(game, lan[pick].address, 0);
            else { sg_net_room_desc d = { .size = sizeof d }; sg_net_host_room(game, &d); }
            break;
        }
        case EV_JOIN_LAN: {
            /* (three frames ago is what somebody saw when they pressed) */
            uint32_t k = (st->shown_at - 3u) & 7u;
            if (e->a >= st->shown[k].n) k = st->shown_at & 7u;
            if (e->a < st->shown[k].n) sg_net_join(game, st->shown[k].address[e->a], 0);
            break;
        }
        case EV_REFRESH_LAN: { sg_net_lan_game one; sg_net_lan_list(game, &one, 1); break; }   /* (listening starts with the first call) */
        case EV_ROOM_STATE: sg_net_set_room_state(game, e->a); break;
#else
        case EV_QUICK: case EV_JOIN_LAN: case EV_REFRESH_LAN: case EV_ROOM_STATE:
            sg_log(NULL, SG_LOG_WARN, "Network: rooms and LAN lists need the session layer (net_lobby), not in this build");
            break;
#endif
        /* a: 0 every link, else 1 + the seat (a guest has one link, to the host: 0); b: ms on what this machine sends, << 16 up to so many more
           by chance; c: how many of 1000 packets are lost. Nothing at all: as the line is */
        case EV_SIMULATE: {
            sg_net_sim sim = { .size = sizeof sim, .latency_ms = e->b & 0xFFFFu, .jitter_ms = e->b >> 16, .loss = (float)(e->c > 1000u ? 1000u : e->c) / 1000.0f };
            if (sim.latency_ms > 2000u) sim.latency_ms = 2000u;
            if (sim.jitter_ms > 2000u) sim.jitter_ms = 2000u;
            sg_net_set_sim(game, (int32_t)e->a - 1, e->b || e->c ? &sim : NULL);
            sg_log(NULL, SG_LOG_INFO, "net: the game simulates %u ms, up to %u more, %.1f %% lost on what is sent to %s", sim.latency_ms, sim.jitter_ms, sim.loss * 100.0f, e->a ? "one player" : "everybody");
            break;
        }
        case EV_NAME: {
            char name[13] = { 0 };
            uint32_t words[3] = { e->a, e->b, e->c };
            uint32_t n = e->x > 0 && e->x <= 12 ? (uint32_t)e->x : 12;
            memcpy(name, words, n);
            sg_net_set_name(game, name);
            break;
        }
        }
    }
}

/* ------------------------------------------------------------------ the local seat's input outside rollback
 * (rollback captures and places every seat's words itself): state sync and single player run the [NetInput] Capture()
 * once a frame for this machine's slot; the host gets the others' words from net_module.c */
uint32_t sg_components_net_input_words(sg_game* game);
uint32_t sg_components_net_capture(sg_game* game, int32_t seat, uint32_t* words, uint32_t max_words);

static void netapi_update(sg_game* game, void* state, double dt)
{
    netapi_state* st = state;
    (void)dt;
    if (st->cfg.mode == SG_NET_MODE_ROLLBACK) return;
    uint32_t n = sg_components_net_input_words(game);
    if (!n) return;
    uint32_t words[256] = { 0 };
    if (n > 256) n = 256;
    sg_components_net_capture(game, 0, words, n);
    sg_game_set_player_net_input(game, sg_game_local_slot(game), 1u /* connected */ | 16u /* local */, words, n);
}

static sg_result netapi_create(sg_game* game, const cJSON* project, void** state)
{
    netapi_state* st = calloc(1, sizeof *st);
    if (!st) return SG_ERROR;
    st->game = game;
    sg_net_config_parse(project, &st->cfg);
    *state = st;
    return SG_OK;
}

static void netapi_destroy(sg_game* game, void* state)
{
    (void)game;
    free(state);
}

static const sg_module netapi_module_desc = {
    .name = "netapi", .order = 31,   /* after the transport module ("net", 30) */
    .create = netapi_create, .destroy = netapi_destroy, .events = on_events, .update = netapi_update,
};
SG_MODULE_REGISTER(netapi_module_desc)
