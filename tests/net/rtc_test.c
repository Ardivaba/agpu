/*
 * rtc_test.c — native ↔ native over WebRTC data channels on loopback (src/net/net_rtc.c + net.c), seconds:
 * a host accepting on the WebRTC transport only (no UDP), a client offering; SDPs are handed over in process (what
 * net_ws.c / web/js/net.js carry between machines). Then the session: handshake, inputs, reliable messages (one split
 * into parts), datagrams and a 300 KB snapshot, all over the unordered, unreliable channel.
 * Built and run by tests/net/run.mjs when .toolchain/datachannel/<host> exists.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include "net.h"
#include "net_rtc.h"

static int g_fail;
#define CHECK(c, ...) do { if (!(c)) { g_fail++; printf("  FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

static double now_ms(void) { struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6; }

typedef struct st { int connected, joined, inputs, msgs, big_ok, dgrams, snaps; uint32_t slot; uint64_t snap_hash; } st;

static void on_connected(void* u, uint32_t slot, uint32_t g, uint32_t r, uint64_t t) { (void)g; (void)r; (void)t; st* s = u; s->connected = 1; s->slot = slot; }
static void on_joined(void* u, uint32_t slot, uint32_t g, const char* n) { (void)slot; (void)g; (void)n; ((st*)u)->joined++; }
static void on_input(void* u, uint32_t slot, uint64_t t, const void* b, uint32_t l) { (void)slot; (void)t; (void)b; (void)l; ((st*)u)->inputs++; }
static void on_message(void* u, uint32_t slot, const void* b, uint32_t l)
{
    (void)slot;
    st* s = u;
    s->msgs++;
    if (l == 20000) { const uint8_t* p = b; int ok = 1; for (uint32_t i = 0; i < l; i++) if (p[i] != (uint8_t)(i * 7)) ok = 0; s->big_ok = ok; }
}
static void on_datagram(void* u, uint32_t slot, const void* b, uint32_t l) { (void)slot; (void)b; (void)l; ((st*)u)->dgrams++; }
static void on_snapshot(void* u, uint64_t t, const void* b, uint32_t l) { (void)t; st* s = u; s->snaps++; s->snap_hash = sg_netc_hash64(b, l); }
static const sg_netc_callbacks CB = { on_connected, on_joined, NULL, on_input, on_snapshot, on_message, NULL, on_datagram };

int main(void)
{
    setvbuf(stdout, NULL, _IONBF, 0);
    printf("webrtc loopback: native host (WebRTC only) <- native client\n");
    double t0 = now_ms();
    sg_net_rtc* hr = sg_net_rtc_create(NULL, 0);
    sg_net_rtc* cr = sg_net_rtc_create(NULL, 0);
    if (!hr || !cr) { printf("  libdatachannel not built in: skipped\n"); return 0; }
    sg_net_transport ht, ct;
    sg_net_rtc_transport(hr, &ht);
    sg_net_rtc_transport(cr, &ct);

    /* signalling, in process: offer → answer */
    int cp = sg_net_rtc_offer(cr);
    CHECK(cp >= 0, "offer");
    const char* offer = NULL;
    for (double end = now_ms() + 5000; !(offer = sg_net_rtc_local_sdp(cr, cp)) && now_ms() < end; ) usleep(2000);
    CHECK(offer != NULL, "offer gathered");
    if (!offer) return 1;
    int hp = sg_net_rtc_accept(hr, offer);
    CHECK(hp >= 0, "accept");
    const char* answer = NULL;
    for (double end = now_ms() + 5000; !(answer = sg_net_rtc_local_sdp(hr, hp)) && now_ms() < end; ) usleep(2000);
    CHECK(answer != NULL, "answer gathered");
    if (!answer) return 1;
    CHECK(sg_net_rtc_set_answer(cr, cp, answer), "set answer");
    double t_sig = now_ms();
    for (double end = now_ms() + 5000; sg_net_rtc_state(cr, cp) != SG_NET_RTC_OPEN && now_ms() < end; ) usleep(2000);
    CHECK(sg_net_rtc_state(cr, cp) == SG_NET_RTC_OPEN, "channel open (state %d)", sg_net_rtc_state(cr, cp));
    printf("  signalling %.0f ms, channel open after %.0f ms\n", t_sig - t0, now_ms() - t_sig);

    sg_netc_config c;
    memset(&c, 0, sizeof c);
    c.size = sizeof c;
    c.max_players = 4;
    c.input_size = 128;
    c.content_hash = 42;
    c.flags = SG_NETC_NO_UDP;
    c.transport_count = 1;
    c.transports = &ht;
    c.name = "host";
    sg_netc *host = NULL, *cl = NULL;
    CHECK(sg_netc_host(&c, &host) == SG_OK, "host: %s", sg_netc_last_error());
    c.transport_count = 0; c.transports = NULL; c.name = "web-ish"; c.platform = SG_NET_PLATFORM_WEB;
    sg_net_addr ha;
    sg_net_rtc_addr(cp, &ha);
    CHECK(sg_netc_join_via(&c, &ct, &ha, &cl) == SG_OK, "join_via: %s", sg_netc_last_error());
    if (!host || !cl) return 1;
    st hs = { 0 }, cs = { 0 };
    uint8_t in[128] = { 0 }, big[20000], dg[300] = { 1 };
    for (int i = 0; i < 20000; i++) big[i] = (uint8_t)(i * 7);
    uint8_t* snap = malloc(300000);
    for (int i = 0; i < 300000; i++) snap[i] = (uint8_t)(i * 31 + (i >> 9));
    int sent_big = 0;
    uint64_t tick = 0;
    for (double end = now_ms() + 6000; now_ms() < end; ) {
        sg_netc_poll(host, &CB, &hs);
        sg_netc_poll(cl, &CB, &cs);
        if (cs.connected) {
            sg_netc_send_input(cl, ++tick, in, sizeof in);
            sg_netc_send_datagram(cl, 0, dg, sizeof dg);
            sg_netc_send_datagram(host, -1, dg, sizeof dg);
            if (!sent_big) { sg_netc_send_message(cl, 0, big, sizeof big); sg_netc_send_message(host, -1, "hi", 2); sg_netc_send_snapshot(host, 1, snap, 300000); sent_big = 1; }
        }
        if (hs.big_ok && cs.msgs && cs.snaps && hs.inputs > 50 && hs.dgrams > 50 && cs.dgrams > 50) break;
        usleep(5000);
    }
    CHECK(cs.connected && cs.slot == 1, "connected (slot %u)", cs.slot);
    CHECK(sg_netc_player_platform(host, 1) == SG_NET_PLATFORM_WEB, "platform in HELLO (%u)", sg_netc_player_platform(host, 1));
    CHECK(sg_netc_player_path(host, 1) == SG_NET_PATH_WEBRTC, "path webrtc (%u)", sg_netc_player_path(host, 1));
    CHECK(hs.inputs > 50, "inputs %d", hs.inputs);
    CHECK(hs.big_ok, "20 KB message reassembled");
    CHECK(cs.msgs >= 1, "host message");
    CHECK(hs.dgrams > 50 && cs.dgrams > 50, "datagrams %d up %d down", hs.dgrams, cs.dgrams);
    CHECK(cs.snaps >= 1 && cs.snap_hash == sg_netc_hash64(snap, 300000), "snapshot verified");
    sg_netc_stats s;
    s.size = sizeof s;
    sg_netc_stats_get(cl, &s);
    printf("  session: %d inputs, %d/%d datagrams, 20 KB message %s, 300 KB snapshot %s, rtt %u ms\n", hs.inputs, hs.dgrams, cs.dgrams,
           hs.big_ok ? "ok" : "BAD", cs.snaps ? "ok" : "BAD", s.rtt_ms);
    sg_netc_destroy(cl);
    sg_netc_destroy(host);
    sg_net_rtc_destroy(cr);
    sg_net_rtc_destroy(hr);
    free(snap);
    printf("%s (%d failures, %.1f s)\n", g_fail ? "RTC FAILED" : "RTC PASSED", g_fail, (now_ms() - t0) / 1000);
    return g_fail ? 1 : 0;
}
