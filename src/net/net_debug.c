/*
 * net_debug.c — sg_net_debug_json: one JSON picture of a game's networking for the editor's net debugger
 * (editor-rs/crates/agpu-editor/src/multiplayer.rs, teammate editor-net). Transport numbers come from sg_netc_stats_get /
 * sg_netc_peer_stats; rollback's "rollback" + "desync" members from sg_rollback_debug_json when the library has it.
 *
 *   {"role":"host|client|offline","state":"connecting|connected|disconnected","slot":0,"tick":N,"port":27015,
 *    "players":N,"rtt_ms":..,"loss_in":..,"loss_out":..,"bps_in":..,"bps_out":..,"bytes_in":..,"bytes_out":..,
 *    "peers":[{"slot":1,"name":"..","generation":g,"rtt_ms":..,"loss_in":..,"loss_out":..,"bps_in":..,"bps_out":..,
 *              "bytes_in":..,"bytes_out":..,"path":"udp|webrtc|relay|custom","platform":"macos|web|android|ios|..."}],
 *    "room":"CODE","address":"192.168.1.5:27015","link":"agpu://join/CODE","lan_only":bool,"web":bool,
 *    "sync":{"snapshots_sent":..,"snapshots_received":..,"snapshots_skipped":..,"fragments_resent":..,
 *            "inputs_received":..,"inputs_duplicate":..,"messages_sent":..,"messages_received":..,
 *            "last_snapshot_bytes":..,"last_snapshot_wire":..,"last_snapshot_tick":..},
 *    "rollback":{...},"desync":[...]}
 *
 * Returns the length the whole text needs (without the NUL); writes it, NUL-terminated, when it fits in `cap`.
 */
#include "net/net.h"
#include "game/module.h"

#include <stdarg.h>
#include <stdio.h>
#include <string.h>

sg_netc* net_module_netc(sg_game* game);   /* net_module.c */

/* rollback's fragment ("rollback":{...},"desync":[...], no braces). This weak stand-in returns nothing; rollback's own
   definition (src/rollback) replaces it at link time once it exists. */
__attribute__((weak)) size_t sg_rollback_debug_json(sg_game* game, char* out, size_t cap)
{
    (void)game; (void)out; (void)cap;
    return 0;
}

typedef struct jout { char* p; size_t cap, len; } jout;

static void put(jout* o, const char* fmt, ...)
{
    va_list a;
    va_start(a, fmt);
    char* at = o->len < o->cap ? o->p + o->len : NULL;
    size_t room = o->len < o->cap ? o->cap - o->len : 0;
    int n = vsnprintf(at, room, fmt, a);
    va_end(a);
    if (n > 0) o->len += (size_t)n;
}

static void put_name(jout* o, const char* s)
{
    put(o, "\"");
    for (; *s; s++) {
        unsigned char c = (unsigned char)*s;
        if (c == '"' || c == '\\') put(o, "\\%c", c);
        else if (c < 0x20) put(o, "\\u%04x", c);
        else put(o, "%c", c);
    }
    put(o, "\"");
}

static const char* path_name(uint32_t p)
{
    switch (p) { case SG_NET_PATH_UDP: return "udp"; case SG_NET_PATH_WEBRTC: return "webrtc"; case SG_NET_PATH_RELAY: return "relay";
                 case SG_NET_PATH_CUSTOM: return "custom"; default: return ""; }
}
static const char* platform_name(uint32_t p)
{
    static const char* names[] = { "macos", "web", "android", "ios", "windows", "headless", "linux", "editor" };
    return p < sizeof names / sizeof names[0] ? names[p] : "";
}

static void put_link(jout* o, const sg_netc_stats* s)
{
    put(o, "\"rtt_ms\":%u,\"loss_in\":%.4f,\"loss_out\":%.4f,\"bps_in\":%.0f,\"bps_out\":%.0f,\"bytes_in\":%llu,\"bytes_out\":%llu",
        s->rtt_ms, s->loss_in, s->loss_out, s->bytes_in_per_sec, s->bytes_out_per_sec,
        (unsigned long long)s->bytes_in, (unsigned long long)s->bytes_out);
}

SG_API size_t sg_net_debug_json(sg_game* game, char* out, size_t cap)
{
    jout o = { out, out ? cap : 0, 0 };
    sg_netc* net = game ? net_module_netc(game) : NULL;
    sg_netc_stats st;
    memset(&st, 0, sizeof st);
    st.size = sizeof st;
    int ok = net && sg_netc_stats_get(net, &st) == SG_OK;
    const char* role = !ok ? "offline" : st.role == SG_NETC_ROLE_HOST ? "host" : "client";
    const char* state = !ok ? "offline" : st.state == SG_NETC_STATE_CONNECTED ? "connected" : st.state == SG_NETC_STATE_CONNECTING ? "connecting" : "disconnected";
    put(&o, "{\"role\":\"%s\",\"state\":\"%s\",\"tick\":%llu", role, state, game ? (unsigned long long)sg_game_tick_index(game) : 0ull);
    if (ok) {
        sg_net_info info;
        memset(&info, 0, sizeof info);
        info.size = sizeof info;
        if (sg_net_get_info(game, &info) == SG_OK) {
            put(&o, ",\"room\":"); put_name(&o, info.code);
            put(&o, ",\"address\":"); put_name(&o, info.address);
            put(&o, ",\"link\":"); put_name(&o, info.link);
            put(&o, ",\"lan_only\":%s,\"web\":%s", (info.flags & SG_NET_INFO_LAN_ONLY) ? "true" : "false", (info.flags & SG_NET_INFO_WEB) ? "true" : "false");
        }
        put(&o, ",\"slot\":%u,\"port\":%u,\"players\":%u,", st.local_slot, (unsigned)sg_netc_port(net), st.player_count);
        put_link(&o, &st);
        put(&o, ",\"peers\":[");
        int first = 1;
        for (uint32_t slot = 0; slot < SG_NETC_MAX_PLAYERS; slot++) {
            if (slot == st.local_slot) continue;
            uint32_t gen = 0;
            char name[SG_NETC_NAME_MAX] = { 0 };
            if (!sg_netc_player(net, slot, &gen, name)) continue;
            sg_netc_stats ps;
            memset(&ps, 0, sizeof ps);
            ps.size = sizeof ps;
            /* a client measures only its link to the host (slot 0); other clients are listed without numbers */
            int linked = (st.role == SG_NETC_ROLE_HOST || slot == 0) && sg_netc_peer_stats(net, st.role == SG_NETC_ROLE_HOST ? slot : 0, &ps) == SG_OK;
            put(&o, "%s{\"slot\":%u,\"generation\":%u,\"name\":", first ? "" : ",", slot, gen);
            put_name(&o, name);
            sg_net_player_info pi;
            memset(&pi, 0, sizeof pi);
            pi.size = sizeof pi;
            int have = sg_net_player_info_get(game, slot, &pi) == SG_OK;
            if (have && platform_name(pi.platform)[0]) put(&o, ",\"platform\":\"%s\"", platform_name(pi.platform));
            if (linked) {
                put(&o, ",\"linked\":true,");
                put_link(&o, &ps);
                /* the path: the host knows each client's; a client reports its own (its link to the host) */
                uint32_t path = SG_NET_PATH_UDP;
                if (st.role == SG_NETC_ROLE_HOST && have && pi.transport) path = pi.transport;
                else if (st.role != SG_NETC_ROLE_HOST) {
                    sg_net_player_info me;
                    memset(&me, 0, sizeof me);
                    me.size = sizeof me;
                    if (sg_net_player_info_get(game, st.local_slot, &me) == SG_OK && me.transport) path = me.transport;
                }
                put(&o, ",\"path\":\"%s\"", path_name(path));
            }
            else put(&o, ",\"linked\":false");
            put(&o, "}");
            first = 0;
        }
        put(&o, "],\"sync\":{\"snapshots_sent\":%llu,\"snapshots_received\":%llu,\"snapshots_skipped\":%llu,\"fragments_resent\":%llu,"
                "\"inputs_received\":%llu,\"inputs_duplicate\":%llu,\"messages_sent\":%llu,\"messages_received\":%llu,"
                "\"last_snapshot_bytes\":%u,\"last_snapshot_wire\":%u,\"last_snapshot_tick\":%llu}",
            (unsigned long long)st.snapshots_sent, (unsigned long long)st.snapshots_received, (unsigned long long)st.snapshots_skipped,
            (unsigned long long)st.fragments_resent, (unsigned long long)st.inputs_received, (unsigned long long)st.inputs_duplicate,
            (unsigned long long)st.messages_sent, (unsigned long long)st.messages_received,
            st.last_snapshot_bytes, st.last_snapshot_wire, (unsigned long long)st.last_snapshot_tick);
    }
    if (game) {
        put(&o, ",");
        size_t room = o.len < o.cap ? o.cap - o.len : 0;
        size_t n = sg_rollback_debug_json(game, room ? o.p + o.len : NULL, room);
        if (n == 0) o.len--;   /* nothing from rollback: take the comma back */
        else o.len += n;
    }
    put(&o, "}");
    if (out && cap) out[o.len < cap ? o.len : cap - 1] = 0;
    return o.len;
}
