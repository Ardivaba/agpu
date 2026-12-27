/*
 * net_test.c — tests for src/net (sgpu UDP transport). Built and run by tests/net/run.mjs.
 *
 *   net_test                  in-process tests: host + clients on loopback with simulated loss/latency
 *   net_test --host <port>    two-process test, host side (prints "PORT <n>" once bound)
 *   net_test --client <port>  two-process test, client side
 */
#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <mmsystem.h>
#define setenv(name, value, overwrite) _putenv_s(name, value)
#define unsetenv(name) _putenv_s(name, "")
#else
#include <time.h>
#include <unistd.h>
static void Sleep(unsigned ms) { usleep(ms * 1000u); }
#endif
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "net.h"

/* ------------------------------------------------------------------ helpers */

static int g_failures;
#define CHECK(cond, ...) do { if (!(cond)) { g_failures++; printf("  FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

static double now_ms(void)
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

static uint64_t g_rng = 0x1234567887654321ull;
static uint64_t rnd(void) { g_rng ^= g_rng << 13; g_rng ^= g_rng >> 7; g_rng ^= g_rng << 17; return g_rng; }
static void fill_random(uint8_t* p, size_t n) { for (size_t i = 0; i < n; i++) p[i] = (uint8_t)(rnd() >> 24); }

static uint64_t fnv(const void* d, size_t n)   /* independent of the module's hash */
{
    const uint8_t* p = (const uint8_t*)d;
    uint64_t h = 1469598103934665603ull;
    for (size_t i = 0; i < n; i++) { h ^= p[i]; h *= 1099511628211ull; }
    return h;
}

/* ------------------------------------------------------------------ recorder (one per endpoint) */

#define INPUT_SIZE 128
#define MAX_TICKS 4096

typedef struct rec {
    const char* label;
    sg_netc* net;
    int      polling;
    int      connected, disconnected;
    uint32_t slot, gen, disc_reason;
    int      joined[32], left[32];
    uint32_t joined_gen[32], left_reason[32];
    char     names[32][32];
    /* host: inputs */
    uint64_t last_input[32], input_count[32];
    int      input_order_err, input_content_err;
    /* client: snapshots */
    uint64_t snap_count, last_snap_tick;
    uint8_t* last_snap; uint32_t last_snap_len;
    int      snap_err;
    const uint64_t* expect_hash;    /* host's hash per tick */
    const uint32_t* expect_len;
    /* messages */
    uint32_t msg_next[32];
    int      msg_err;
    /* unreliable datagrams */
    uint32_t dgram_count[32];
    int      dgram_err;
} rec;

static void input_bytes(uint32_t slot, uint64_t tick, uint8_t* out)
{
    uint64_t s = (tick * 0x9E3779B97F4A7C15ull) ^ ((uint64_t)slot << 56);
    for (int i = 0; i < INPUT_SIZE; i++) { s = s * 6364136223846793005ull + 1442695040888963407ull; out[i] = (uint8_t)(s >> 56); }
    memcpy(out, &tick, 8);
}

static void cb_connected(void* u, uint32_t slot, uint32_t gen, uint32_t rate, uint64_t tick)
{
    rec* r = (rec*)u; (void)rate; (void)tick;
    r->connected = 1; r->slot = slot; r->gen = gen;
}
static void cb_joined(void* u, uint32_t slot, uint32_t gen, const char* name)
{
    rec* r = (rec*)u;
    r->joined[slot]++; r->joined_gen[slot] = gen; r->left[slot] = 0;
    snprintf(r->names[slot], 32, "%s", name);
}
static void cb_left(void* u, uint32_t slot, uint32_t reason)
{
    rec* r = (rec*)u;
    r->left[slot]++; r->left_reason[slot] = reason;
}
static void cb_input(void* u, uint32_t slot, uint64_t tick, const void* bytes, uint32_t len)
{
    rec* r = (rec*)u;
    if (r->input_count[slot] && tick <= r->last_input[slot]) r->input_order_err++;
    uint8_t want[INPUT_SIZE];
    input_bytes(slot, tick, want);
    if (len != INPUT_SIZE || memcmp(want, bytes, INPUT_SIZE) != 0) r->input_content_err++;
    r->last_input[slot] = tick;
    r->input_count[slot]++;
}
static void cb_snapshot(void* u, uint64_t tick, const void* bytes, uint32_t len)
{
    rec* r = (rec*)u;
    if (r->snap_count && tick <= r->last_snap_tick) { r->snap_err++; printf("  [%s] snapshot tick went backwards %llu <= %llu\n", r->label, (unsigned long long)tick, (unsigned long long)r->last_snap_tick); }
    if (r->expect_hash && tick < MAX_TICKS) {
        if (r->expect_len[tick] != len || r->expect_hash[tick] != fnv(bytes, len)) {
            r->snap_err++;
            printf("  [%s] snapshot tick %llu mismatch (len %u want %u)\n", r->label, (unsigned long long)tick, len, r->expect_len[tick]);
        }
    }
    r->snap_count++;
    r->last_snap_tick = tick;
    if (r->last_snap_len < len || !r->last_snap) r->last_snap = (uint8_t*)realloc(r->last_snap, len ? len : 1);
    memcpy(r->last_snap, bytes, len);
    r->last_snap_len = len;
}
/* every 10th message is big (5..7 KB: split into parts and reassembled) */
static uint32_t msg_len(uint32_t seq) { return seq % 10 == 9 ? 5000 + (seq * 211) % 2000 : 4 + (seq * 37) % 900; }
static void cb_message(void* u, uint32_t slot, const void* bytes, uint32_t len)
{
    rec* r = (rec*)u;
    uint32_t seq = 0;
    if (len < 4) { r->msg_err++; return; }
    memcpy(&seq, bytes, 4);
    if (seq != r->msg_next[slot]) { r->msg_err++; printf("  [%s] message from %u: got %u want %u\n", r->label, slot, seq, r->msg_next[slot]); }
    const uint8_t* b = (const uint8_t*)bytes;
    for (uint32_t i = 4; i < len; i++) if (b[i] != (uint8_t)(seq + i)) { r->msg_err++; break; }
    if (len != msg_len(seq)) r->msg_err++;
    r->msg_next[slot] = seq + 1;
}
static void cb_disconnected(void* u, uint32_t reason)
{
    rec* r = (rec*)u;
    r->disconnected++; r->disc_reason = reason; r->connected = 0;
}

static void cb_datagram(void* u, uint32_t slot, const void* bytes, uint32_t len)
{
    rec* r = (rec*)u;
    const uint8_t* b = (const uint8_t*)bytes;
    if (len < 2 || slot >= 32) { r->dgram_err++; return; }
    for (uint32_t i = 1; i < len; i++) if (b[i] != (uint8_t)(b[0] + i)) { r->dgram_err++; return; }
    r->dgram_count[slot]++;
}

static const sg_netc_callbacks CB = { cb_connected, cb_joined, cb_left, cb_input, cb_snapshot, cb_message, cb_disconnected, cb_datagram };

static void make_message(uint32_t seq, uint8_t* buf, uint32_t* len)
{
    *len = msg_len(seq);
    memcpy(buf, &seq, 4);
    for (uint32_t i = 4; i < *len; i++) buf[i] = (uint8_t)(seq + i);
}

static void poll_all(rec** rs, int count)
{
    for (int i = 0; i < count; i++) if (rs[i] && rs[i]->net && rs[i]->polling) sg_netc_poll(rs[i]->net, &CB, rs[i]);
}

static void pump(rec** rs, int count, double ms)
{
    double end = now_ms() + ms;
    do { poll_all(rs, count); Sleep(1); } while (now_ms() < end);
}

typedef int (*cond_fn)(rec** rs, int count);
static int pump_until(rec** rs, int count, double max_ms, cond_fn fn)
{
    double end = now_ms() + max_ms;
    while (now_ms() < end) {
        poll_all(rs, count);
        if (fn(rs, count)) return 1;
        Sleep(1);
    }
    return fn(rs, count);
}

static sg_netc_config base_config(void)
{
    sg_netc_config c;
    memset(&c, 0, sizeof c);
    c.size = sizeof c;
    c.input_size = INPUT_SIZE;
    c.content_hash = 0xC0FFEE1234ull;
    c.tick_rate = 60;
    return c;
}

static const sg_netc_sim LOSSY = { 0.20f, 0.02f, 25, 25, 0 };

/* ------------------------------------------------------------------ codec */

static void test_codec(void)
{
    printf("codec\n");
    size_t sizes[] = { 0, 1, 3, 4, 7, 100, 4096, 65536 + 13, 1 << 20 };
    for (int kind = 0; kind < 5; kind++) {
        for (size_t si = 0; si < sizeof sizes / sizeof sizes[0]; si++) {
            size_t n = sizes[si];
            uint8_t* src = (uint8_t*)malloc(n + 1);
            for (size_t i = 0; i < n; i++) {
                switch (kind) {
                case 0: src[i] = 0; break;
                case 1: src[i] = (uint8_t)(rnd() >> 24); break;
                case 2: src[i] = (uint8_t)(i * 7 + (i >> 9)); break;
                case 3: src[i] = (rnd() % 50 == 0) ? (uint8_t)rnd() : 0; break;   /* sparse delta */
                default: src[i] = "abcabcabd"[i % 9] ^ (uint8_t)((i % 1000 == 0) ? 1 : 0); break;
                }
            }
            size_t cap = n + n / 2 + 64;
            uint8_t* c = (uint8_t*)malloc(cap);
            uint8_t* d = (uint8_t*)malloc(n + 1);
            size_t cl = sg_netc_lz_compress(src, n, c, cap);
            CHECK(cl > 0, "compress kind %d n %zu failed", kind, n);
            int r = sg_netc_lz_decompress(c, cl, d, n);
            CHECK(r == 0 && memcmp(src, d, n) == 0, "roundtrip kind %d n %zu", kind, n);
            if (kind == 0 && n == (1 << 20)) CHECK(cl < 32, "1MB of zeros compressed to %zu bytes", cl);
            if (kind == 1 && n >= 4096) CHECK(cl < n + n / 100 + 16, "random expanded %zu -> %zu", n, cl);
            /* hostile input must not crash */
            for (int f = 0; f < 200 && cl > 0; f++) {
                uint8_t* bad = (uint8_t*)malloc(cl);
                memcpy(bad, c, cl);
                for (int k = 0; k < 4; k++) bad[rnd() % cl] = (uint8_t)rnd();
                (void)sg_netc_lz_decompress(bad, cl, d, n);
                (void)sg_netc_lz_decompress(bad, cl / 2, d, n);
                free(bad);
            }
            free(src); free(c); free(d);
        }
    }
    /* speed on a 4 MB sparse delta */
    size_t n = 4 << 20;
    uint8_t* src = (uint8_t*)calloc(n, 1);
    for (int i = 0; i < 2000; i++) src[rnd() % n] = (uint8_t)rnd();
    uint8_t* c = (uint8_t*)malloc(n);
    double t0 = now_ms();
    size_t cl = sg_netc_lz_compress(src, n, c, n);
    double t1 = now_ms();
    uint8_t* d = (uint8_t*)malloc(n);
    int r = sg_netc_lz_decompress(c, cl, d, n);
    double t2 = now_ms();
    CHECK(r == 0 && memcmp(src, d, n) == 0, "4MB sparse roundtrip");
    printf("  4 MB sparse delta: %zu bytes, compress %.1f ms, decompress %.1f ms\n", cl, t1 - t0, t2 - t1);
    fill_random(src, n);
    t0 = now_ms();
    cl = sg_netc_lz_compress(src, n, c, n);
    printf("  4 MB random: %s, %.1f ms\n", cl ? "compressed" : "stored raw", now_ms() - t0);
    free(src); free(c); free(d);
}

/* ------------------------------------------------------------------ in-process session */

static int all_connected(rec** rs, int count)
{
    for (int i = 1; i < count; i++) if (rs[i] && rs[i]->polling && !rs[i]->connected) return 0;
    return 1;
}

static rec* g_rs[8];
static int g_rc;
static int rejected(rec** rs, int count) { (void)count; return rs[g_rc - 1]->disconnected > 0; }

static void test_reject(sg_netc_config cfg, uint16_t port, uint32_t want, const char* what)
{
    rec r;
    memset(&r, 0, sizeof r);
    r.label = what;
    r.polling = 1;
    char addr[64];
    snprintf(addr, sizeof addr, "127.0.0.1:%u", port);
    CHECK(sg_netc_join(&cfg, addr, 0, &r.net) == SG_OK, "join %s: %s", what, sg_netc_last_error());
    g_rs[g_rc++] = &r;
    pump_until(g_rs, g_rc, 4000, rejected);
    CHECK(r.disconnected == 1 && r.disc_reason == want, "%s: disconnected %d reason %u want %u", what, r.disconnected, r.disc_reason, want);
    g_rc--;
    sg_netc_destroy(r.net);
}

static int roster_complete(rec** rs, int count)
{
    for (int i = 1; i < count; i++) {
        if (!rs[i] || !rs[i]->polling) continue;
        for (int s = 0; s < count; s++) if (!rs[i]->joined[s]) return 0;
    }
    return 1;
}

static uint64_t* g_hash;
static uint32_t* g_len;

static uint32_t g_watch_slot;
static int dave_has_snapshot(rec** rs, int count) { (void)count; return rs[4]->snap_count > 0; }
static int host_saw_left(rec** rs, int count) { (void)count; return rs[0]->left[g_watch_slot] > 0; }
/* rs[1] and rs[3] are the clients that stay connected while bob leaves */
static int clients_saw_left(rec** rs, int count) { (void)count; return rs[1]->left[g_watch_slot] == 1 && rs[3]->left[g_watch_slot] == 1; }

static void test_session(void)
{
    printf("session: host + 3 clients, 20%% loss, 25+-25 ms latency, 2%% duplicates\n");
    rec host, c1, c2, c3;
    memset(&host, 0, sizeof host); memset(&c1, 0, sizeof c1); memset(&c2, 0, sizeof c2); memset(&c3, 0, sizeof c3);
    host.label = "host"; c1.label = "alice"; c2.label = "bob"; c3.label = "carol";
    sg_netc_config hc = base_config();
    hc.max_players = 4;
    hc.name = "host";
    hc.timeout_ms = 1500;
    hc.bind_address = "127.0.0.1";   /* first try binding a specific address */
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host: %s", sg_netc_last_error());
    sg_netc_destroy(host.net);
    hc.bind_address = NULL;          /* dual-stack wildcard */
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host: %s", sg_netc_last_error());
    uint16_t port = sg_netc_port(host.net);
    CHECK(port != 0, "host port");
    host.polling = 1;
    sg_netc_set_tick(host.net, 1000);

    sg_netc_config cc = base_config();
    cc.timeout_ms = 1500;
    char addr[64];
    rec* cl[3] = { &c1, &c2, &c3 };
    const char* names[3] = { "alice", "bob", "carol" };
    for (int i = 0; i < 3; i++) {
        cc.name = names[i];
        if (i == 0) snprintf(addr, sizeof addr, "localhost:%u", port);
        else if (i == 1) snprintf(addr, sizeof addr, "127.0.0.1:%u", port);
        else snprintf(addr, sizeof addr, "127.0.0.1");
        CHECK(sg_netc_join(&cc, addr, i == 2 ? port : 0, &cl[i]->net) == SG_OK, "join %s: %s", addr, sg_netc_last_error());
        sg_netc_set_sim(cl[i]->net, &LOSSY);
        cl[i]->polling = 1;
    }
    sg_netc_set_sim(host.net, &LOSSY);
    rec* rs[5] = { &host, &c1, &c2, &c3, NULL };
    memcpy(g_rs, rs, sizeof rs);
    g_rc = 4;

    /* --- handshake */
    int ok = pump_until(rs, 4, 6000, all_connected);
    CHECK(ok, "all clients connected");
    CHECK(c1.slot && c2.slot && c3.slot && c1.slot != c2.slot && c2.slot != c3.slot && c1.slot != c3.slot,
          "distinct slots %u %u %u", c1.slot, c2.slot, c3.slot);
    ok = pump_until(rs, 4, 4000, roster_complete);
    CHECK(ok, "rosters complete");
    CHECK(host.joined[c1.slot] == 1 && host.joined[c2.slot] == 1 && host.joined[c3.slot] == 1, "host saw joins");
    CHECK(strcmp(c2.names[c1.slot], "alice") == 0 && strcmp(c1.names[0], "host") == 0 && strcmp(host.names[c3.slot], "carol") == 0, "names");
    sg_netc_stats st;
    sg_netc_stats_get(host.net, &st);
    CHECK(st.player_count == 4, "host player_count %u", st.player_count);
    printf("  handshake ok: slots %u %u %u\n", c1.slot, c2.slot, c3.slot);

    /* --- rejects: wrong content, wrong input size, full */
    {
        sg_netc_config bad = base_config();
        bad.content_hash = 1;
        test_reject(bad, port, SG_NETC_REASON_REJECT_CONTENT, "bad-content");
        bad = base_config();
        bad.input_size = 64;
        test_reject(bad, port, SG_NETC_REASON_REJECT_INPUT, "bad-input");
        test_reject(base_config(), port, SG_NETC_REASON_REJECT_FULL, "full");
        printf("  rejects ok\n");
    }

    /* --- inputs + reliable messages under loss */
    {
        const int TICKS = 600, MSGS = 150;
        uint8_t in[INPUT_SIZE], mb[8192], dg[600];
        uint32_t ml;
        uint32_t sent_host = 0, sent_cl[3] = { 0, 0, 0 };
        for (int t = 1; t <= TICKS; t++) {
            uint32_t dl = 2 + (uint32_t)(t * 13) % 590;
            for (uint32_t k = 0; k < dl; k++) dg[k] = (uint8_t)(t + k);
            CHECK(sg_netc_send_datagram(host.net, -1, dg, dl) == SG_OK, "host send_datagram");
            for (int i = 0; i < 3; i++) {
                CHECK(sg_netc_send_datagram(cl[i]->net, 0, dg, dl) == SG_OK, "client send_datagram");
                input_bytes(cl[i]->slot, (uint64_t)t, in);
                CHECK(sg_netc_send_input(cl[i]->net, (uint64_t)t, in, INPUT_SIZE) == SG_OK, "send_input");
                if (sent_cl[i] < (uint32_t)MSGS && (t % 3) == 0) {
                    make_message(sent_cl[i], mb, &ml);
                    if (sg_netc_send_message(cl[i]->net, 0, mb, ml) == SG_OK) sent_cl[i]++;
                }
            }
            if (sent_host < (uint32_t)MSGS && (t % 3) == 1) {
                make_message(sent_host, mb, &ml);
                if (sg_netc_send_message(host.net, -1, mb, ml) == SG_OK) sent_host++;
            }
            pump(rs, 4, 4);
        }
        pump(rs, 4, 1500);
        sg_netc_stats_get(host.net, &st);
        for (int i = 0; i < 3; i++) {
            uint32_t s = cl[i]->slot;
            CHECK(host.input_count[s] >= (uint64_t)TICKS * 995 / 1000, "slot %u delivered %llu/%d inputs", s, (unsigned long long)host.input_count[s], TICKS);
            CHECK(host.last_input[s] == (uint64_t)TICKS, "slot %u last input %llu", s, (unsigned long long)host.last_input[s]);
            CHECK(host.msg_next[s] == sent_cl[i], "host got %u/%u messages from slot %u", host.msg_next[s], sent_cl[i], s);
            CHECK(cl[i]->msg_next[0] == sent_host, "%s got %u/%u messages from host", cl[i]->label, cl[i]->msg_next[0], sent_host);
            printf("  slot %u: %llu/%d inputs delivered\n", s, (unsigned long long)host.input_count[s], TICKS);
        }
        CHECK(host.input_order_err == 0, "input order errors %d", host.input_order_err);
        CHECK(host.input_content_err == 0, "input content errors %d", host.input_content_err);
        CHECK(st.inputs_duplicate > 0, "redundant inputs were deduplicated (%llu)", (unsigned long long)st.inputs_duplicate);
        CHECK(host.msg_err == 0 && c1.msg_err == 0 && c2.msg_err == 0 && c3.msg_err == 0, "message order/content errors");
        for (int i = 0; i < 3; i++) {   /* 20% loss each way: most datagrams arrive, intact, none twice too often */
            uint32_t up = host.dgram_count[cl[i]->slot], down = cl[i]->dgram_count[0];
            CHECK(up > TICKS * 6 / 10 && up < TICKS * 11 / 10 && down > TICKS * 6 / 10 && down < TICKS * 11 / 10,
                  "datagrams slot %u: %u up, %u down of %d", cl[i]->slot, up, down, TICKS);
        }
        CHECK(host.dgram_err == 0 && c1.dgram_err == 0 && c2.dgram_err == 0 && c3.dgram_err == 0, "datagram content errors");
        printf("  datagrams ok (slot %u: %u up, %u down of %d)\n", c1.slot, host.dgram_count[c1.slot], c1.dgram_count[0], TICKS);
        printf("  inputs ok (dupes dropped %llu), messages ok (%u each way per client)\n", (unsigned long long)st.inputs_duplicate, sent_host);
        sg_netc_stats cs;
        sg_netc_stats_get(c1.net, &cs);
        printf("  client rtt %u ms, loss in %.1f%% out %.1f%%\n", cs.rtt_ms, cs.loss_in * 100, cs.loss_out * 100);
        CHECK(cs.rtt_ms >= 20 && cs.rtt_ms < 400, "rtt estimate %u", cs.rtt_ms);
        CHECK(cs.loss_in > 0.08f && cs.loss_in < 0.35f, "loss_in estimate %.3f", cs.loss_in);
    }

    /* --- 4 MB snapshots with random mutations, delta + reassembly under loss */
    {
        g_hash = (uint64_t*)calloc(MAX_TICKS, sizeof *g_hash);
        g_len = (uint32_t*)calloc(MAX_TICKS, sizeof *g_len);
        for (int i = 0; i < 3; i++) { cl[i]->expect_hash = g_hash; cl[i]->expect_len = g_len; }
        uint32_t cap = (4 << 20) + 65536;
        uint32_t len = 4 << 20;
        uint8_t* state = (uint8_t*)malloc(cap);
        fill_random(state, 1 << 20);                                       /* 1 MB incompressible */
        for (uint32_t i = 1 << 20; i < cap; i++) state[i] = (uint8_t)((i * 2654435761u) >> 13 & 0x0f);
        uint64_t tick = 2000;
        double t0 = now_ms();
        uint64_t raw_total = 0;
        for (int step = 0; step < 70; step++, tick++) {
            int muts = (int)(rnd() % 300);
            for (int m = 0; m < muts; m++) state[rnd() % len] = (uint8_t)rnd();
            uint32_t blk = (uint32_t)(rnd() % (len - 8192));
            fill_random(state + blk, 4096);
            if (step == 30) len += 12345;                                  /* resize: grows */
            if (step == 50) len -= 40000;                                  /* shrinks */
            g_hash[tick - 2000] = fnv(state, len);
            g_len[tick - 2000] = len;
            CHECK(sg_netc_send_snapshot(host.net, tick - 2000, state, len) == SG_OK, "send_snapshot");
            raw_total += len;
            pump(rs, 4, 50);
        }
        /* settle: keep publishing the final state */
        for (int step = 0; step < 50; step++, tick++) {
            g_hash[tick - 2000] = fnv(state, len);
            g_len[tick - 2000] = len;
            sg_netc_send_snapshot(host.net, tick - 2000, state, len);
            pump(rs, 4, 50);
        }
        double secs = (now_ms() - t0) / 1000.0;
        sg_netc_stats_get(host.net, &st);
        for (int i = 0; i < 3; i++) {
            sg_netc_stats ps;
            sg_netc_peer_stats(host.net, cl[i]->slot, &ps);
            CHECK(cl[i]->snap_err == 0, "%s snapshot errors %d", cl[i]->label, cl[i]->snap_err);
            CHECK(cl[i]->snap_count >= 30, "%s received only %llu snapshots", cl[i]->label, (unsigned long long)cl[i]->snap_count);
            CHECK(cl[i]->last_snap_len == len && memcmp(cl[i]->last_snap, state, len) == 0, "%s final state byte-exact", cl[i]->label);
            printf("  %s: %llu snapshots, final byte-exact %s, host->client %.0f KB in %.1fs (raw %.0f MB), resent frags %llu, skipped %llu\n",
                   cl[i]->label, (unsigned long long)cl[i]->snap_count,
                   (cl[i]->last_snap_len == len && memcmp(cl[i]->last_snap, state, len) == 0) ? "yes" : "NO",
                   ps.bytes_out / 1024.0, secs, raw_total / 1048576.0, (unsigned long long)ps.fragments_resent, (unsigned long long)ps.snapshots_skipped);
            CHECK(ps.bytes_out < raw_total / 8, "delta encoding effective (%llu wire vs %llu raw)", (unsigned long long)ps.bytes_out, (unsigned long long)raw_total);
        }
        printf("  last snapshot: %u raw -> %u wire bytes\n", st.last_snapshot_bytes, st.last_snapshot_wire);
        for (int i = 0; i < 3; i++) cl[i]->expect_hash = NULL;
        free(state);
    }

    /* --- reconnect: graceful leave + slot reuse with a new generation */
    {
        uint32_t old_slot = c2.slot, old_gen = c2.gen;
        sg_netc_set_sim(c2.net, NULL);
        sg_netc_destroy(c2.net);
        c2.net = NULL; c2.polling = 0;
        g_watch_slot = old_slot;
        CHECK(pump_until(rs, 4, 3000, host_saw_left), "host saw bob leave");
        CHECK(host.left_reason[old_slot] == SG_NETC_REASON_LEFT, "leave reason %u", host.left_reason[old_slot]);
        /* the leave notice is a reliable message: under 20% simulated loss it can take a few resends */
        pump_until(rs, 4, 4000, clients_saw_left);
        CHECK(c1.left[old_slot] == 1 && c3.left[old_slot] == 1, "clients saw bob leave");

        rec c4;
        memset(&c4, 0, sizeof c4);
        c4.label = "dave";
        sg_netc_config cc4 = base_config();
        cc4.name = "dave";
        cc4.timeout_ms = 1500;
        snprintf(addr, sizeof addr, "127.0.0.1:%u", port);
        CHECK(sg_netc_join(&cc4, addr, 0, &c4.net) == SG_OK, "join dave");
        sg_netc_set_sim(c4.net, &LOSSY);
        c4.polling = 1;
        rs[4] = &c4;
        CHECK(pump_until(rs, 5, 5000, all_connected), "dave connected");
        CHECK(pump_until(rs, 5, 5000, dave_has_snapshot), "dave got a snapshot");
        CHECK(c4.slot == old_slot && c4.gen == old_gen + 1, "slot reuse: slot %u gen %u (old %u gen %u)", c4.slot, c4.gen, old_slot, old_gen);
        pump(rs, 5, 1000);
        CHECK(c1.joined[old_slot] == 2 && c1.joined_gen[old_slot] == old_gen + 1, "alice saw dave in bob's slot");
        CHECK(c4.joined[0] && c4.joined[c1.slot] && c4.joined[c3.slot] && c4.joined[c4.slot], "dave roster");
        CHECK(c4.snap_count > 0 && c4.last_snap_len > 0, "dave got the latest snapshot (%llu)", (unsigned long long)c4.snap_count);
        printf("  reconnect ok: slot %u generation %u -> %u\n", old_slot, old_gen, c4.gen);

        /* --- timeout: carol stops polling (crash); host drops her after timeout_ms */
        uint32_t carol = c3.slot;
        c3.polling = 0;
        double t0 = now_ms();
        g_watch_slot = carol;
        CHECK(pump_until(rs, 5, 4000, host_saw_left), "host timed carol out");
        double took = now_ms() - t0;
        CHECK(host.left_reason[carol] == SG_NETC_REASON_TIMEOUT, "timeout reason %u", host.left_reason[carol]);
        CHECK(took > 1300 && took < 3500, "timeout after %.0f ms (timeout_ms 1500)", took);
        c3.polling = 1;
        rec* only3[1] = { &c3 };
        double end3 = now_ms() + 2500;
        while (!c3.disconnected && now_ms() < end3) pump(only3, 1, 5);
        CHECK(c3.disconnected == 1 && c3.disc_reason == SG_NETC_REASON_TIMEOUT, "carol detects timeout (%d, %u)", c3.disconnected, c3.disc_reason);
        printf("  timeout ok: host dropped slot %u after %.0f ms\n", carol, took);

        /* --- kick */
        sg_netc_set_sim(host.net, NULL);
        uint32_t alice = c1.slot;
        CHECK(sg_netc_kick(host.net, alice) == SG_OK, "kick");
        pump(rs, 5, 500);
        CHECK(c1.disconnected == 1 && c1.disc_reason == SG_NETC_REASON_KICKED, "alice kicked (%d, %u)", c1.disconnected, c1.disc_reason);
        CHECK(host.left[alice] == 1 && host.left_reason[alice] == SG_NETC_REASON_KICKED, "host left event for kick");
        printf("  kick ok\n");

        /* --- client side timeout: host goes silent */
        sg_netc_sim mute = { 1.0f, 0, 0, 0, 0 };
        sg_netc_set_sim(host.net, &mute);
        t0 = now_ms();
        rec* only[2] = { &host, &c4 };
        double end = now_ms() + 4000;
        while (!c4.disconnected && now_ms() < end) { pump(only, 2, 5); }
        took = now_ms() - t0;
        CHECK(c4.disconnected == 1 && c4.disc_reason == SG_NETC_REASON_TIMEOUT, "dave detects silent host (%d, %u)", c4.disconnected, c4.disc_reason);
        CHECK(took > 1300 && took < 3500, "client timeout after %.0f ms", took);
        printf("  client-side timeout ok (%.0f ms)\n", took);
        sg_netc_destroy(c4.net);
        rs[4] = NULL;
    }
    sg_netc_destroy(c1.net);
    sg_netc_destroy(c3.net);
    sg_netc_destroy(host.net);
    free(c1.last_snap); free(c2.last_snap); free(c3.last_snap);
    free(g_hash); free(g_len);
}

/* ------------------------------------------------------------------ host shutdown notification + IPv6 */

static void test_shutdown_and_ipv6(void)
{
    printf("shutdown notification + IPv6 loopback\n");
    rec host, c;
    memset(&host, 0, sizeof host); memset(&c, 0, sizeof c);
    host.label = "host"; c.label = "v6";
    sg_netc_config hc = base_config();
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host");
    host.polling = 1;
    char addr[64];
    snprintf(addr, sizeof addr, "[::1]:%u", sg_netc_port(host.net));
    sg_netc_config cc = base_config();
    if (sg_netc_join(&cc, addr, 0, &c.net) != SG_OK) { printf("  (IPv6 unavailable: %s) skipped\n", sg_netc_last_error()); sg_netc_destroy(host.net); return; }
    c.polling = 1;
    rec* rs[2] = { &host, &c };
    if (!pump_until(rs, 2, 2000, all_connected)) {
        printf("  (IPv6 loopback did not connect) skipped\n");
        sg_netc_destroy(c.net);
        sg_netc_destroy(host.net);
        return;
    }
    sg_netc_destroy(host.net);
    host.polling = 0;
    pump(rs, 2, 300);
    CHECK(c.disconnected == 1 && c.disc_reason == SG_NETC_REASON_HOST_SHUTDOWN, "host shutdown seen (%d, %u)", c.disconnected, c.disc_reason);
    printf("  ok\n");
    sg_netc_destroy(c.net);
}

/* ------------------------------------------------------------------ stalls (a slow first load) */

/* A client that stops polling past the timeout (its game was loading) is dropped by the host; when it polls again it is
   told at once (DISCONNECT, reason TIMEOUT) instead of waiting out its own timeout, and a fresh join gets back in.
   A host that stalls doesn't drop anyone for its own silence. */
static void test_stalls(void)
{
    printf("stalls: client loading 2.5 s past the timeout, then rejoin; host stall\n");
    rec host, c;
    memset(&host, 0, sizeof host); memset(&c, 0, sizeof c);
    host.label = "host"; c.label = "slow";
    sg_netc_config hc = base_config();
    hc.max_players = 2;
    hc.timeout_ms = 1500;
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host");
    host.polling = 1;
    char addr[64];
    snprintf(addr, sizeof addr, "127.0.0.1:%u", sg_netc_port(host.net));
    sg_netc_config cc = base_config();
    cc.timeout_ms = 1500;
    CHECK(sg_netc_join(&cc, addr, 0, &c.net) == SG_OK, "join");
    c.polling = 1;
    rec* rs[2] = { &host, &c };
    CHECK(pump_until(rs, 2, 5000, all_connected), "connected");   /* (a loaded machine: generous) */
    uint32_t slot = c.slot;
    c.polling = 0;
    pump(rs, 2, 2500);                                     /* the client "loads": the host drops it */
    CHECK(host.left[slot] == 1 && host.left_reason[slot] == SG_NETC_REASON_TIMEOUT, "host dropped the silent client (%d, %u)", host.left[slot], host.left_reason[slot]);
    c.polling = 1;
    double t0 = now_ms();
    while (!c.disconnected && now_ms() - t0 < 1000) { poll_all(rs, 2); Sleep(1); }
    CHECK(c.disconnected && c.disc_reason == SG_NETC_REASON_TIMEOUT && now_ms() - t0 < 500, "client told within %.0f ms (reason %u)", now_ms() - t0, c.disc_reason);
    sg_netc_destroy(c.net);                                /* what net_module's retry does */
    c.net = NULL; c.connected = 0; c.disconnected = 0;
    CHECK(sg_netc_join(&cc, addr, 0, &c.net) == SG_OK, "rejoin");
    CHECK(pump_until(rs, 2, 2000, all_connected), "rejoined (slot %u)", c.slot);
    /* the host stalls past the timeout: the client times it out (it can't know), but the host keeps the client */
    host.polling = 0;
    Sleep(2000);
    host.polling = 1;
    int left_before = host.left[c.slot];
    pump(rs, 1, 50);                                        /* only the host polls: its stall must not drop the client */
    CHECK(host.left[c.slot] == left_before, "a host stall dropped nobody");
    printf("  ok (rejoined into slot %u)\n", c.slot);
    sg_netc_destroy(c.net);
    sg_netc_destroy(host.net);
}

/* A host whose game still loads lets nobody in: a newcomer gets no answer, tries again after its timeout, and is in as
   soon as the host opens. Who is in already stays in when it closes. */
static void test_closed(void)
{
    printf("a closed host: no answer, then in at once; who is in stays in\n");
    rec host, a, b;
    memset(&host, 0, sizeof host); memset(&a, 0, sizeof a); memset(&b, 0, sizeof b);
    host.label = "host"; a.label = "early"; b.label = "late";
    sg_netc_config hc = base_config();
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host");
    sg_netc_set_open(host.net, 0);
    host.polling = a.polling = b.polling = 1;
    char addr[64];
    snprintf(addr, sizeof addr, "127.0.0.1:%u", sg_netc_port(host.net));
    sg_netc_config cc = base_config();
    cc.timeout_ms = 1000;
    CHECK(sg_netc_join(&cc, addr, 0, &a.net) == SG_OK, "join");
    rec* two[2] = { &host, &a };
    double t0 = now_ms();
    while (!a.disconnected && now_ms() - t0 < 3000) { poll_all(two, 2); Sleep(1); }
    CHECK(!a.connected && a.disc_reason == SG_NETC_REASON_CONNECT_TIMEOUT, "no answer from a closed host (connected %d, reason %u)", a.connected, a.disc_reason);
    sg_netc_destroy(a.net);                                /* what net_module's retry does */
    a.net = NULL; a.disconnected = 0;
    cc.timeout_ms = 5000;
    CHECK(sg_netc_join(&cc, addr, 0, &a.net) == SG_OK, "join again");
    pump(two, 2, 500);
    CHECK(!a.connected, "still closed");
    sg_netc_set_open(host.net, 1);
    t0 = now_ms();
    CHECK(pump_until(two, 2, 2000, all_connected), "in once the host is open");
    double took = now_ms() - t0;
    sg_netc_set_open(host.net, 0);
    CHECK(sg_netc_join(&cc, addr, 0, &b.net) == SG_OK, "another");
    rec* three[3] = { &host, &a, &b };
    pump(three, 3, 700);
    CHECK(a.connected && !a.disconnected && !b.connected, "closed again: the first stays, nobody new");
    printf("  ok (in %.0f ms after it opened)\n", took);
    sg_netc_destroy(b.net);
    sg_netc_destroy(a.net);
    sg_netc_destroy(host.net);
}

/* A guest knocks before the host answers, gives up and knocks again from another port. The host finds both tries at once:
   one guest, one seat. And a try that comes late takes nobody's seat away. */
static uint32_t seats_taken(const rec* host) { uint32_t n = 0; for (uint32_t s = 1; s < 32; s++) if (host->joined[s] > host->left[s]) n++; return n; }
static void test_two_knocks(void)
{
    printf("a guest that knocks twice before the host answers: one seat\n");
    rec host, a, b, c;
    memset(&host, 0, sizeof host); memset(&a, 0, sizeof a); memset(&b, 0, sizeof b); memset(&c, 0, sizeof c);
    host.label = "host"; a.label = "first try"; b.label = "second try"; c.label = "another";
    sg_netc_config hc = base_config();
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host");
    host.polling = 1;
    char addr[64];
    snprintf(addr, sizeof addr, "127.0.0.1:%u", sg_netc_port(host.net));
    sg_netc_config cc = base_config();
    cc.name = "bo";
    cc.guest = sg_netc_guest_number(); cc.knock = 1;
    CHECK(sg_netc_join(&cc, addr, 0, &a.net) == SG_OK, "first try");
    Sleep(20);
    sg_netc_destroy(a.net);                                /* (no answer in time: what net_module's retry does) */
    cc.knock = 2;
    CHECK(sg_netc_join(&cc, addr, 0, &b.net) == SG_OK, "second try");
    b.polling = 1;
    Sleep(20);
    rec* two[2] = { &host, &b };                            /* only now the host looks */
    CHECK(pump_until(two, 2, 3000, all_connected), "in");
    pump(two, 2, 200);
    CHECK(seats_taken(&host) == 1 && host.joined[b.slot] > host.left[b.slot], "one guest, one seat (%u taken, the guest on %u)", seats_taken(&host), b.slot);
    sg_netc_config late = cc;
    late.knock = 1;
    CHECK(sg_netc_join(&late, addr, 0, &a.net) == SG_OK, "the first try again, late");
    pump(two, 2, 300);
    CHECK(!b.disconnected && seats_taken(&host) == 1 && host.joined[b.slot] > host.left[b.slot], "an old try takes no seat away");
    sg_netc_destroy(a.net);
    sg_netc_config oc = base_config();
    oc.name = "bo";                                        /* the same name, another guest */
    oc.guest = sg_netc_guest_number(); oc.knock = 1;
    CHECK(sg_netc_join(&oc, addr, 0, &c.net) == SG_OK, "another guest");
    c.polling = 1;
    rec* three[3] = { &host, &b, &c };
    CHECK(pump_until(three, 3, 3000, all_connected) && c.slot != b.slot && !b.disconnected && seats_taken(&host) == 2, "somebody else of that name gets a seat of their own (%u)", c.slot);
    printf("  ok (seat %u; the other one %u)\n", b.slot, c.slot);
    sg_netc_destroy(c.net);
    sg_netc_destroy(b.net);
    sg_netc_destroy(host.net);
}

/* A client stuck for 3 s (twice the timeout: a load, a long re-simulation) stays in: its keepalive thread keeps telling
   the host it's alive. The same for a stuck host. */
static void test_keepalive(void)
{
    printf("keepalive: client and host stuck 3 s each (timeout 1.5 s)\n");
    rec host, c;
    memset(&host, 0, sizeof host); memset(&c, 0, sizeof c);
    host.label = "host"; c.label = "stuck";
    sg_netc_config hc = base_config();
    hc.timeout_ms = 1500;
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host");
    host.polling = 1;
    char addr[64];
    snprintf(addr, sizeof addr, "127.0.0.1:%u", sg_netc_port(host.net));
    sg_netc_config cc = base_config();
    cc.timeout_ms = 1500;
    CHECK(sg_netc_join(&cc, addr, 0, &c.net) == SG_OK, "join");
    c.polling = 1;
    rec* rs[2] = { &host, &c };
    CHECK(pump_until(rs, 2, 5000, all_connected), "connected");   /* (a loaded machine: generous) */
    uint32_t slot = c.slot;
    c.polling = 0;
    pump(rs, 2, 3000);                                    /* client stuck, host polling */
    CHECK(host.left[slot] == 0, "host kept the stuck client");
    c.polling = 1;
    host.polling = 0;
    pump(rs, 2, 3000);                                    /* host stuck, client polling */
    CHECK(!c.disconnected, "client kept the stuck host");
    host.polling = 1;
    pump(rs, 2, 300);
    CHECK(host.left[slot] == 0 && !c.disconnected && c.connected, "still one session");
    printf("  ok\n");
    sg_netc_destroy(c.net);
    sg_netc_destroy(host.net);
}

/* Rollback's traffic beside a correction stream: 60 datagrams/s (900 B) each way while the host sends 800 KB snapshots
   twice a second (2 MB/s cap). Every datagram must arrive within the second it was sent (none held behind fragments). */
static void test_datagrams_beside_snapshots(void)
{
    printf("datagrams beside 800 KB snapshots: 60/s each way for 3 s\n");
    rec host, c;
    memset(&host, 0, sizeof host); memset(&c, 0, sizeof c);
    host.label = "host"; c.label = "dg";
    sg_netc_config hc = base_config();
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host");
    host.polling = 1;
    char addr[64];
    snprintf(addr, sizeof addr, "127.0.0.1:%u", sg_netc_port(host.net));
    sg_netc_config cc = base_config();
    CHECK(sg_netc_join(&cc, addr, 0, &c.net) == SG_OK, "join");
    c.polling = 1;
    rec* rs[2] = { &host, &c };
    CHECK(pump_until(rs, 2, 5000, all_connected), "connected");
    uint8_t* snap = (uint8_t*)malloc(800 * 1024);
    uint8_t dg[900];
    for (int i = 0; i < 900; i++) dg[i] = (uint8_t)(7 + i);
    double t0 = now_ms(), next = t0, nsnap = t0;
    int frames = 0, worst = 1000;
    uint32_t last_up = 0, last_down = 0;
    while (now_ms() - t0 < 3000) {
        while (now_ms() < next) Sleep(1);
        next += 1000.0 / 60;
        poll_all(rs, 2);
        sg_netc_send_datagram(c.net, 0, dg, sizeof dg);
        sg_netc_send_datagram(host.net, -1, dg, sizeof dg);
        if (now_ms() >= nsnap) { nsnap += 500; fill_random(snap, 800 * 1024); sg_netc_send_snapshot(host.net, (uint64_t)frames, snap, 800 * 1024); }
        if (++frames % 60 == 0) {
            uint32_t up = host.dgram_count[c.slot] - last_up, down = c.dgram_count[0] - last_down;
            if ((int)up < worst) worst = (int)up;
            if ((int)down < worst) worst = (int)down;
            last_up = host.dgram_count[c.slot]; last_down = c.dgram_count[0];
        }
    }
    pump(rs, 2, 100);
    CHECK(worst >= 55, "worst second: %d of 60 datagrams", worst);
    CHECK(c.snap_count >= 4, "snapshots kept flowing (%llu)", (unsigned long long)c.snap_count);
    printf("  ok (worst second %d/60, %llu snapshots)\n", worst, (unsigned long long)c.snap_count);
    free(snap);
    sg_netc_destroy(c.net);
    sg_netc_destroy(host.net);
}

/* A client that was stuck 2.5 s (past half the timeout) and then catches up: 1500 frames back to back, one input record and
   one 900 B datagram each, polling the host only now and then. Nobody leaves; afterwards both directions keep working. */
static void test_catchup_burst(void)
{
    printf("catch-up burst: client stuck 2.5 s, then 1500 inputs + 1500 datagrams at once\n");
    rec host, c;
    memset(&host, 0, sizeof host); memset(&c, 0, sizeof c);
    host.label = "host"; c.label = "burst";
    sg_netc_config hc = base_config();
    hc.timeout_ms = 2000;
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host");
    host.polling = 1;
    char addr[64];
    snprintf(addr, sizeof addr, "127.0.0.1:%u", sg_netc_port(host.net));
    sg_netc_config cc = base_config();
    cc.timeout_ms = 2000;
    CHECK(sg_netc_join(&cc, addr, 0, &c.net) == SG_OK, "join");
    c.polling = 1;
    rec* rs[2] = { &host, &c };
    CHECK(pump_until(rs, 2, 5000, all_connected), "connected");
    uint32_t slot = c.slot;
    c.polling = 0;
    pump(rs, 2, 2500);
    c.polling = 1;
    uint8_t in[INPUT_SIZE], dg[900];
    for (int i = 0; i < 900; i++) dg[i] = (uint8_t)(3 + i);
    for (uint64_t t = 1; t <= 1500; t++) {
        sg_netc_poll(c.net, &CB, &c);
        input_bytes(slot, t, in);
        sg_netc_send_input(c.net, t, in, INPUT_SIZE);
        sg_netc_send_datagram(c.net, 0, dg, sizeof dg);
        if (t % 50 == 0) sg_netc_poll(host.net, &CB, &host);
    }
    uint32_t down0 = c.dgram_count[0];
    for (int i = 0; i < 60; i++) { sg_netc_send_datagram(host.net, -1, dg, sizeof dg); pump(rs, 2, 16); }
    CHECK(host.left[slot] == 0 && !c.disconnected, "still one session (left %d, disconnected %d)", host.left[slot], c.disconnected);
    CHECK(host.last_input[slot] == 1500, "the newest input arrived (%llu)", (unsigned long long)host.last_input[slot]);
    CHECK(host.dgram_count[slot] >= 1300, "burst datagrams delivered: %u of 1500", host.dgram_count[slot]);
    CHECK(c.dgram_count[0] - down0 >= 55, "host -> client after the burst: %u of 60", c.dgram_count[0] - down0);
    printf("  ok (%u of 1500 burst datagrams, newest input %llu, %u/60 back)\n", host.dgram_count[slot],
           (unsigned long long)host.last_input[slot], c.dgram_count[0] - down0);
    sg_netc_destroy(c.net);
    sg_netc_destroy(host.net);
}

/* ------------------------------------------------------------------ bandwidth cap */

static void test_bandwidth(void)
{
    printf("bandwidth cap: 300 KB/s, 400 KB incompressible snapshots at 20 Hz\n");
    rec host, c;
    memset(&host, 0, sizeof host); memset(&c, 0, sizeof c);
    host.label = "host"; c.label = "bw";
    sg_netc_config hc = base_config();
    hc.bandwidth = 300000;
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host");
    host.polling = 1;
    char addr[64];
    snprintf(addr, sizeof addr, "127.0.0.1:%u", sg_netc_port(host.net));
    sg_netc_config cc = base_config();
    CHECK(sg_netc_join(&cc, addr, 0, &c.net) == SG_OK, "join");
    c.polling = 1;
    rec* rs[2] = { &host, &c };
    CHECK(pump_until(rs, 2, 5000, all_connected), "connected");   /* (a loaded machine: generous) */
    uint32_t len = 400000;
    uint8_t* snap = (uint8_t*)malloc(len);
    sg_netc_stats a, b;
    double t_start = now_ms(), t_a = 0;
    uint64_t tick = 1;
    a.bytes_in = 0;
    while (now_ms() - t_start < 5000) {
        fill_random(snap, len);
        sg_netc_send_snapshot(host.net, tick++, snap, len);
        pump(rs, 2, 50);
        if (!t_a && now_ms() - t_start > 1000) { sg_netc_stats_get(c.net, &a); t_a = now_ms(); }
    }
    sg_netc_stats_get(c.net, &b);
    double rate = (double)(b.bytes_in - a.bytes_in) * 1000.0 / (now_ms() - t_a);
    sg_netc_stats hs;
    sg_netc_peer_stats(host.net, c.slot, &hs);
    printf("  measured %.0f B/s (cap 300000), %llu snapshots received, %llu skipped by host, reported rate %.0f B/s\n",
           rate, (unsigned long long)c.snap_count, (unsigned long long)hs.snapshots_skipped, hs.bytes_out_per_sec);
    CHECK(rate <= 300000 * 1.08, "rate %.0f exceeds cap", rate);
    CHECK(rate >= 300000 * 0.6, "rate %.0f far below cap (pacing too conservative)", rate);
    CHECK(hs.snapshots_skipped > 20, "snapshots skipped %llu", (unsigned long long)hs.snapshots_skipped);
    CHECK(c.snap_count >= 2 && c.snap_err == 0, "snapshots delivered %llu", (unsigned long long)c.snap_count);
    free(snap);
    sg_netc_destroy(c.net);
    sg_netc_destroy(host.net);
    free(c.last_snap);
}

/* per-client snapshots (interest management, sg_netc_send_snapshot_to): two clients get different streams, each
   delta'd against its own baseline, and a shared snapshot still reaches both */
static void test_per_client(void)
{
    printf("per-client snapshots: two clients, own streams, then a shared one\n");
    rec host, a, b;
    memset(&host, 0, sizeof host); memset(&a, 0, sizeof a); memset(&b, 0, sizeof b);
    host.label = "host"; a.label = "pa"; b.label = "pb";
    sg_netc_config hc = base_config();
    CHECK(sg_netc_host(&hc, &host.net) == SG_OK, "host");
    host.polling = 1;
    char addr[64];
    snprintf(addr, sizeof addr, "127.0.0.1:%u", sg_netc_port(host.net));
    sg_netc_config cc = base_config();
    CHECK(sg_netc_join(&cc, addr, 0, &a.net) == SG_OK && sg_netc_join(&cc, addr, 0, &b.net) == SG_OK, "join");
    a.polling = b.polling = 1;
    rec* rs[3] = { &host, &a, &b };
    CHECK(pump_until(rs, 3, 2000, all_connected), "connected");
    const uint32_t len = 200000;
    uint8_t* sa = (uint8_t*)calloc(len, 1);
    uint8_t* sb = (uint8_t*)calloc(len, 1);
    for (uint64_t tick = 1; tick <= 40; tick++) {
        for (uint32_t i = 0; i < 64; i++) { sa[(tick * 977 + i) % len] = (uint8_t)(tick + i); sb[(tick * 131 + i) % len] = (uint8_t)(200 - tick); }
        sa[0] = 'A'; sb[0] = 'B';
        CHECK(sg_netc_send_snapshot_to(host.net, a.slot, tick, sa, len) == SG_OK, "send to a");
        CHECK(sg_netc_send_snapshot_to(host.net, b.slot, tick, sb, len) == SG_OK, "send to b");
        pump(rs, 3, 30);
    }
    pump(rs, 3, 500);
    CHECK(a.snap_count > 5 && b.snap_count > 5, "own snapshots received a %llu b %llu", (unsigned long long)a.snap_count, (unsigned long long)b.snap_count);
    CHECK(a.last_snap && a.last_snap_len == len && memcmp(a.last_snap, sa, len) == 0, "client a's newest is its own, byte for byte");
    CHECK(b.last_snap && b.last_snap_len == len && memcmp(b.last_snap, sb, len) == 0, "client b's newest is its own, byte for byte");
    memset(sa, 7, len);
    CHECK(sg_netc_send_snapshot(host.net, 41, sa, len) == SG_OK, "shared");
    pump(rs, 3, 600);
    CHECK(a.last_snap_tick == 41 && b.last_snap_tick == 41 && memcmp(a.last_snap, sa, len) == 0 && memcmp(b.last_snap, sa, len) == 0, "the shared snapshot reaches both");
    CHECK(a.snap_err == 0 && b.snap_err == 0, "no snapshot errors");
    free(sa); free(sb);
    sg_netc_destroy(a.net); sg_netc_destroy(b.net); sg_netc_destroy(host.net);
    free(a.last_snap); free(b.last_snap);
}

/* ------------------------------------------------------------------ two-process test */

#define TP_SNAP 300000
static void tp_snapshot(uint64_t tick, uint8_t* out, uint32_t* len)
{
    *len = TP_SNAP + (uint32_t)(tick % 7) * 1000;
    for (uint32_t i = 0; i < *len; i++) out[i] = (uint8_t)(i * 31 >> 4);
    uint64_t s = 99;
    for (uint64_t t = 1; t <= tick; t++) {           /* deterministic cumulative mutations */
        for (int k = 0; k < 20; k++) {
            s = s * 6364136223846793005ull + t;
            uint32_t at = (uint32_t)(s >> 33) % *len;
            out[at] = (uint8_t)(s >> 20);
        }
    }
}

static int tp_host(uint16_t port)
{
    rec host;
    memset(&host, 0, sizeof host);
    host.label = "tp-host";
    sg_netc_config hc = base_config();
    hc.port = port;
    hc.name = "tp-host";
    if (sg_netc_host(&hc, &host.net) != SG_OK) { printf("host failed: %s\n", sg_netc_last_error()); return 1; }
    printf("PORT %u\n", sg_netc_port(host.net));
    fflush(stdout);
    uint8_t* snap = (uint8_t*)malloc(TP_SNAP + 8000);
    uint32_t len;
    double start = now_ms(), last_snap = 0;
    uint64_t tick = 0;
    int said_ok = 0;
    while (now_ms() - start < 30000) {
        sg_netc_poll(host.net, &CB, &host);
        int slot = -1;
        for (int s = 1; s < 32; s++) if (host.joined[s] && !host.left[s]) slot = s;
        if (slot > 0 && now_ms() - last_snap >= 50) {
            last_snap = now_ms();
            tick++;
            tp_snapshot(tick, snap, &len);
            sg_netc_send_snapshot(host.net, tick, snap, len);
        }
        if (slot > 0 && !said_ok && host.input_count[slot] >= 200 && host.last_input[slot] == 200) {
            uint8_t mb[1024]; uint32_t ml;
            make_message(0, mb, &ml);
            sg_netc_send_message(host.net, slot, mb, ml);
            said_ok = 1;
        }
        for (int s = 1; s < 32; s++) {
            if (host.left[s]) {
                int ok = host.left_reason[s] == SG_NETC_REASON_LEFT && said_ok && host.input_order_err == 0 &&
                         host.input_content_err == 0 && host.msg_err == 0 && host.msg_next[s] == 1;
                printf("host: client left (reason %u), inputs %llu, messages %u -> %s\n", host.left_reason[s],
                       (unsigned long long)host.input_count[s], host.msg_next[s], ok ? "OK" : "FAIL");
                sg_netc_destroy(host.net);
                return ok ? 0 : 1;
            }
        }
        Sleep(1);
    }
    printf("host: timed out\n");
    sg_netc_destroy(host.net);
    return 1;
}

static uint8_t* g_tp_expect;
static int g_tp_bad, g_tp_good;
static void tp_on_snapshot(void* u, uint64_t tick, const void* bytes, uint32_t len)
{
    (void)u;
    uint32_t el;
    tp_snapshot(tick, g_tp_expect, &el);
    if (el != len || memcmp(g_tp_expect, bytes, len) != 0) g_tp_bad++; else g_tp_good++;
    cb_snapshot(u, tick, bytes, len);
}

static int tp_client(uint16_t port)
{
    rec c;
    memset(&c, 0, sizeof c);
    c.label = "tp-client";
    sg_netc_config cc = base_config();
    cc.name = "tp-client";
    char addr[64];
    snprintf(addr, sizeof addr, "localhost:%u", port);
    if (sg_netc_join(&cc, addr, 0, &c.net) != SG_OK) { printf("join failed: %s\n", sg_netc_last_error()); return 1; }
    g_tp_expect = (uint8_t*)malloc(TP_SNAP + 8000);
    sg_netc_callbacks cb = CB;
    cb.on_snapshot = tp_on_snapshot;
    double start = now_ms(), last_input = 0;
    uint64_t tick = 0;
    uint8_t in[INPUT_SIZE];
    while (now_ms() - start < 30000) {
        sg_netc_poll(c.net, &cb, &c);
        if (c.disconnected) break;
        if (c.connected && tick < 200 && now_ms() - last_input >= 16) {
            last_input = now_ms();
            tick++;
            input_bytes(c.slot, tick, in);
            sg_netc_send_input(c.net, tick, in, INPUT_SIZE);
        }
        if (c.msg_next[0] >= 1 && g_tp_good >= 10) {
            uint8_t mb[1024]; uint32_t ml;
            make_message(0, mb, &ml);
            sg_netc_send_message(c.net, 0, mb, ml);
            double t = now_ms();
            while (now_ms() - t < 300) { sg_netc_poll(c.net, &cb, &c); Sleep(1); }   /* let the message go out */
            sg_netc_stats st;
            sg_netc_stats_get(c.net, &st);
            int ok = g_tp_bad == 0 && c.msg_err == 0;
            printf("client: slot %u, %d snapshots verified, %d bad, rtt %u ms, %llu bytes in -> %s\n", c.slot, g_tp_good, g_tp_bad,
                   st.rtt_ms, (unsigned long long)st.bytes_in, ok ? "OK" : "FAIL");
            sg_netc_destroy(c.net);
            return ok ? 0 : 1;
        }
        Sleep(1);
    }
    printf("client: timed out (connected %d, good %d, msgs %u, disconnected %d)\n", c.connected, g_tp_good, c.msg_next[0], c.disconnected);
    sg_netc_destroy(c.net);
    return 1;
}

/* ------------------------------------------------------------------ join codes + LAN discovery */

#include "net_lan.h"
#include "net_udp.h"

static void test_codes_lan(void)
{
    printf("join codes + LAN discovery\n");
    static const struct { const char* addr; uint16_t port; uint32_t len; } cases[] = {
        { "192.168.1.5", 27015, 4 }, { "192.168.255.254", 27030, 4 }, { "192.168.0.1", 27031, 10 }, { "10.0.0.7", 27015, 7 },
        { "172.20.10.2", 27022, 7 }, { "8.8.4.4", 27023, 10 }, { "127.0.0.1", 9000, 10 }, { "255.255.255.255", 65535, 10 },
    };
    for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
        char code[16], ip[16];
        uint16_t port = 0;
        uint32_t n = sg_net_code_encode(cases[i].addr, cases[i].port, code);
        CHECK(n == cases[i].len, "%s:%u -> %u letters (%s)", cases[i].addr, cases[i].port, n, code);
        CHECK(sg_net_code_decode(code, ip, &port) && !strcmp(ip, cases[i].addr) && port == cases[i].port, "%s decodes to %s:%u", code, ip, port);
        char link[64];
        snprintf(link, sizeof link, "https://x.example/play?join=%s&name=a", code);
        CHECK(sg_net_code_decode(link, ip, &port) && port == cases[i].port, "link %s", link);
        uint32_t packed[2]; char back[16];
        CHECK(sg_net_code_pack(code, packed) && sg_net_code_unpack(packed, back) == n && !strcmp(back, code), "pack %s", code);
    }
    char ip[16];
    CHECK(!sg_net_code_decode("1.2.3.4:5", ip, NULL) && !sg_net_code_decode("HELLO0", ip, NULL), "non-codes rejected");
    CHECK(sg_net_code_decode("k7qp", ip, NULL) && sg_net_code_decode("K7-QP", ip, NULL), "case and dashes ignored");

    /* two hosts and a listener on this machine, all on the shared discovery port */
    sg_net_lan *h1 = sg_net_lan_open(), *h2 = sg_net_lan_open(), *l = sg_net_lan_open();
    CHECK(h1 && h2 && l, "discovery port shared");
    if (!h1 || !h2 || !l) { sg_net_lan_close(h1); sg_net_lan_close(h2); sg_net_lan_close(l); return; }
    sg_net_lan_announce a;
    memset(&a, 0, sizeof a);
    snprintf(a.name, sizeof a.name, "alpha"); a.port = 27015; a.players = 1; a.max_players = 8; a.content_hash = 77;
    sg_net_lan_set_announce(h1, &a);
    snprintf(a.name, sizeof a.name, "beta"); a.port = 27016; a.players = 3; a.content_hash = 78; a.room_state = 1;
    sg_net_lan_set_announce(h2, &a);
    sg_net_lan_query(l);
    sg_net_lan_game g[8];
    uint32_t n = 0;
    double end = now_ms() + 2500;
    while (now_ms() < end) {
        sg_net_lan_poll(h1); sg_net_lan_poll(h2); sg_net_lan_poll(l);
        n = sg_net_lan_games(l, g, 8, 77);
        if (n >= 2) break;
        Sleep(5);
    }
    int alpha = 0, beta = 0;
    for (uint32_t i = 0; i < n; i++) {
        if (!strcmp(g[i].name, "alpha")) alpha = g[i].same_game && g[i].max_players == 8 && strstr(g[i].address, ":27015");
        if (!strcmp(g[i].name, "beta")) beta = !g[i].same_game && g[i].players == 3 && g[i].room_state == 1;
    }
    CHECK(alpha && beta, "listener saw %u games (alpha %d, beta %d)", n, alpha, beta);
    /* whoever asks hears it at their own address, too: broadcast doesn't reach a friend on another network */
    sg_net_udp* asker = NULL;
    int heard = 0;
    if (sg_net_udp_open(NULL, 0, 4, &asker) == SG_OK) {
        sg_net_addr to, from;
        uint8_t q[5] = { 'S', 'G', 'L', 'Q', 1 }, b[256];
        sg_net_addr_from_ipv4(0x7F000001u, SG_NET_LAN_PORT, &to);
        for (double e2 = now_ms() + 3000, ask = 0; now_ms() < e2 && !heard;) {
            if (now_ms() > ask) { sg_net_udp_send(asker, &to, q, sizeof q); ask = now_ms() + 100; }
            sg_net_lan_poll(h1); sg_net_lan_poll(h2);
            for (int k; (k = sg_net_udp_recv(asker, &from, b, sizeof b)) >= 0;) heard |= k > 25 && !memcmp(b, "SGLA", 4);
            Sleep(5);
        }
        sg_net_udp_close(asker);
    }
    CHECK(heard, "a host answers whoever asks directly");
    printf("  codes ok, LAN: %u games seen (%s)\n", n, n ? g[0].address : "-");
    sg_net_lan_close(h1); sg_net_lan_close(h2); sg_net_lan_close(l);
#if defined(__APPLE__)
    /* Bonjour alone (no broadcast), as an iOS app without the multicast entitlement */
    setenv("SGPU_NET_LAN_NO_BROADCAST", "1", 1);
    h1 = sg_net_lan_open(); l = sg_net_lan_open();
    unsetenv("SGPU_NET_LAN_NO_BROADCAST");
    CHECK(h1 && l, "Bonjour-only discovery opens");
    if (!h1 || !l) { sg_net_lan_close(h1); sg_net_lan_close(l); return; }
    snprintf(a.name, sizeof a.name, "gamma"); a.port = 27019; a.players = 2; a.content_hash = 77; a.room_state = 0;
    snprintf(a.code, sizeof a.code, "K7QP");
    sg_net_lan_set_announce(h1, &a);
    sg_net_lan_query(l);
    int gamma = 0;
    double t0 = now_ms();
    end = t0 + 5000;
    while (now_ms() < end && !gamma) {
        sg_net_lan_poll(h1); sg_net_lan_poll(l);
        n = sg_net_lan_games(l, g, 8, 77);
        for (uint32_t i = 0; i < n; i++)
            if (!strcmp(g[i].name, "gamma")) gamma = g[i].same_game && g[i].players == 2 && !strcmp(g[i].code, "K7QP") && strstr(g[i].address, ":27019") != NULL;
        Sleep(5);
    }
    CHECK(gamma, "Bonjour: the listener saw gamma (%u games)", n);
    printf("  Bonjour: gamma seen after %.0f ms\n", now_ms() - t0);
    sg_net_lan_close(h1); sg_net_lan_close(l);

    /* our own mDNS (what Android, Linux, Windows use) against Apple's Bonjour, both ways: no broadcast anywhere */
    for (int dir = 0; dir < 2; dir++) {
        setenv("SGPU_NET_LAN_NO_BROADCAST", "1", 1);
        if (dir == 0) setenv("SGPU_NET_LAN_MDNS", "1", 1);
        h1 = sg_net_lan_open();                            /* dir 0: host on our mDNS, dir 1: host on Bonjour */
        if (dir == 0) unsetenv("SGPU_NET_LAN_MDNS"); else setenv("SGPU_NET_LAN_MDNS", "1", 1);
        l = sg_net_lan_open();
        unsetenv("SGPU_NET_LAN_MDNS");
        unsetenv("SGPU_NET_LAN_NO_BROADCAST");
        CHECK(h1 && l, "mDNS interop %d opens", dir);
        if (!h1 || !l) { sg_net_lan_close(h1); sg_net_lan_close(l); continue; }
        snprintf(a.name, sizeof a.name, dir ? "bonjour-host" : "mdns-host"); a.port = (uint16_t)(27020 + dir); a.players = 3;
        sg_net_lan_set_announce(h1, &a);
        sg_net_lan_query(l);
        int seen = 0;
        t0 = now_ms();
        while (now_ms() < t0 + 6000 && !seen) {
            sg_net_lan_poll(h1); sg_net_lan_poll(l);
            n = sg_net_lan_games(l, g, 8, 77);
            for (uint32_t i = 0; i < n; i++) if (!strcmp(g[i].name, a.name) && g[i].players == 3 && g[i].same_game) seen = 1;
            Sleep(5);
        }
        CHECK(seen, "%s seen by %s", a.name, dir ? "our mDNS" : "Bonjour");
        printf("  %s -> %s: seen after %.0f ms\n", dir ? "Bonjour host" : "our mDNS host", dir ? "our mDNS listener" : "Bonjour listener", now_ms() - t0);
        sg_net_lan_close(h1); sg_net_lan_close(l);
    }
#endif
}

/* ------------------------------------------------------------------ main */

int main(int argc, char** argv)
{
#if defined(_WIN32)
    timeBeginPeriod(1);
#endif
    setvbuf(stdout, NULL, _IONBF, 0);
    if (argc >= 3 && strcmp(argv[1], "--host") == 0) return tp_host((uint16_t)atoi(argv[2]));
    if (argc >= 3 && strcmp(argv[1], "--client") == 0) return tp_client((uint16_t)atoi(argv[2]));
    double t0 = now_ms();
    /* the timeout tests model a vanished peer by not polling it: without the keepalive thread (that's a stuck peer,
       which test_keepalive covers) */
    setenv("SGPU_NET_NO_KEEPALIVE", "1", 1);
    test_codec();
    test_codes_lan();
    test_session();
    test_shutdown_and_ipv6();
    test_closed();
    test_two_knocks();
    test_stalls();
    test_datagrams_beside_snapshots();
    unsetenv("SGPU_NET_NO_KEEPALIVE");
    test_keepalive();
    test_catchup_burst();   /* with the keepalive thread, as players run */
    test_bandwidth();
    test_per_client();
    printf("%s (%d failures, %.1f s)\n", g_failures ? "FAILED" : "ALL PASSED", g_failures, (now_ms() - t0) / 1000.0);
    return g_failures ? 1 : 0;
}
