/*
 * rollback_test.c — the rollback core (src/net/rollback.c) with a host and clients in one process, a simulated network
 * (latency, jitter, loss on datagrams; latency on reliable messages and snapshots) and a CPU stand-in for the GPU
 * simulation (state array, snapshot ring, hash readback a few frames late). Checks, in seconds of simulated time:
 *
 *   1. prediction + rollback: every peer's confirmed state equals the host's at the same tick (bit-identical sim)
 *   2. healing: one client whose simulation drifts (a "float" difference) is detected by hash compare and converges
 *      through corrections; after the drift stops, its confirmed hashes match the host's
 *   3. late join: a client joining mid-game synchronises from a correction
 *   4. a seat leaving: its seat stops at one tick on every peer
 *
 * And with --join: many joins into a running game over a link where a reliable message can come late (it was lost and sent
 * again), and a guest whose machine stands still now and then. The simulation is bit-identical, so not one hash may differ.
 *
 * With --slow [runs]: host and guest on a full PC, with frames as the engine makes them (its ring, its 4 ticks a frame): inputs come later than the window.
 * Again not one hash may differ. (A second argument names the ones that do.)
 *
 * With --why [runs]: what the host is told a correction is for; machines that compute the same never say "differed", however late the inputs come.
 *
 * OPEN: --big (inputs bigger than a datagram, FRAG pieces) fails: the guest's state isn't the host's at a tick both hold for confirmed, though no hash differs.
 * Older than December 31st: with other seeds the core of 530a8bb fails too (24 of 60). Not found out whether it is compare() here, which looks at a tick
 * too young, or the core. A game with inputs of up to about 880 bytes a tick never sends pieces. Before one does: find this first.
 *
 * Simulated time only (no sleeping): runs in well under a second.
 */
#include "rollback.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PEERS     4
#define WORDS     64
#define RING      64
#define IN_MAX    4096
static uint32_t IN_BYTES = 8;   /* --big: 3000, bigger than a datagram (FRAG pieces) */
static uint32_t DATAGRAM = 0;   /* --raw: the engine's 900 */

static int g_fail;
#define CHECK(c, ...) do { if (!(c)) { printf("  FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); g_fail++; } } while (0)

static uint32_t rng_state = 12345;
static uint32_t rnd(void) { rng_state ^= rng_state << 13; rng_state ^= rng_state >> 17; rng_state ^= rng_state << 5; return rng_state; }

/* ---------------------------------------------------------------- network */
typedef struct packet {
    double at;
    int from, to, kind;          /* kind 0 datagram, 1 reliable, 2 snapshot */
    uint64_t tick;
    uint32_t len;
    uint8_t* data;
} packet;
static packet* g_q; static int g_qn, g_qcap;
static double g_now;
static double g_latency = 40, g_jitter = 20, g_loss = 0.1, g_burst, g_stop;
static int g_snapshot_bytes;
static double g_rel_loss, g_snapshot_ms;            /* --join: reliable messages that have to be sent again; what a snapshot takes on the line */
static double g_hold; static int g_hold_from = -1;      /* --why: datagrams of this machine (-1: of all) don't arrive before then */
static double g_rel_at[8][8];                        /* they arrive in order */

static void enqueue(int from, int to, int kind, uint64_t tick, const void* b, uint32_t len)
{
    if (kind == 0 && (rnd() % 1000) < (uint32_t)(g_loss * 1000)) return;
    if (g_qn == g_qcap) { g_qcap = g_qcap ? g_qcap * 2 : 256; g_q = realloc(g_q, sizeof *g_q * g_qcap); }
    packet* p = &g_q[g_qn++];
    double j = kind == 0 ? (rnd() % 1000) / 1000.0 * g_jitter : 0;
    p->at = g_now + g_latency + j;
    if (g_burst > 0 && kind == 0) p->at = ceil(p->at / g_burst) * g_burst;       /* they come in handfuls */
    if (g_stop > 0 && kind == 0 && fmod(p->at, 1000.0) < g_stop) p->at += g_stop - fmod(p->at, 1000.0);       /* once a second nothing gets through for a while (a queue) */
    if (kind == 0 && p->at < g_hold && (g_hold_from < 0 || g_hold_from == from)) p->at = g_hold + (rnd() % 100) / 50.0;
    if (kind == 2) p->at += g_snapshot_ms;
    if (kind == 1) {
        while ((rnd() % 1000) < (uint32_t)(g_rel_loss * 1000)) p->at += 2 * g_latency + 30;
        if (p->at < g_rel_at[from][to]) p->at = g_rel_at[from][to];
        g_rel_at[from][to] = p->at;
    }
    p->from = from; p->to = to; p->kind = kind; p->tick = tick; p->len = len;
    p->data = malloc(len ? len : 1);
    memcpy(p->data, b, len);
    if (kind == 2) g_snapshot_bytes += len;
}

/* ---------------------------------------------------------------- peers */
typedef struct peer {
    int        id;               /* 0 host */
    int        on;
    rb_session* rb;
    int32_t    state[WORDS];
    int32_t    ring[RING][WORDS];
    uint64_t   ring_tick[RING];
    int        drift;            /* adds a "float" difference now and then */
    double     acc;
    struct { uint64_t tick; uint32_t gen; uint64_t hash; int frame; } hq[256];
    int        hqn;
    int        frame;
    double     asleep;           /* this machine stands still until then (a busy PC) */
    double     next_at;          /* --slow: when its next frame begins */
    uint64_t   gt;               /* --slow: the tick its state stands at (behind the frontier while a re-simulation is spread over frames) */
    uint32_t   named;            /* --slow: mismatches seen so far */
    int32_t    place[1024]; uint64_t place_at[1024];     /* --jumps: where its own player stood after each tick, as it was shown last */
    int        corrected;        /* --jumps: the state is a correction's until the newest tick is reached again */
    int32_t*   corr; uint64_t corr_tick; int has_corr;
    uint64_t   rollbacks_seen;
} peer;
static peer g_peers[PEERS];

static void send_dg(void* u, uint32_t slot, const void* b, uint32_t len)
{
    peer* p = u;
    enqueue(p->id, p->id == 0 ? (int)slot : 0, 0, 0, b, len);
}
static void send_rel(void* u, int32_t slot, const void* b, uint32_t len)
{
    peer* p = u;
    if (p->id != 0) { enqueue(p->id, 0, 1, 0, b, len); return; }
    for (int c = 1; c < PEERS; c++) if ((slot < 0 || slot == c) && g_peers[c].on) enqueue(0, c, 1, 0, b, len);
}

static uint64_t hash_state(const int32_t* s)
{
    uint64_t h = 1469598103934665603ull;
    for (int i = 0; i < WORDS; i++) { h ^= (uint32_t)s[i]; h *= 1099511628211ull; }
    return h;
}

/* the "game": every seat's input moves its counter, the world mixes them */
static void step(peer* p, uint64_t tick)
{
    int32_t* s = p->state;
    uint32_t seats = rb_seats(p->rb);
    for (uint32_t k = 0; k < seats && k < 8; k++) {
        uint8_t in[IN_MAX];
        uint32_t f = rb_input(p->rb, k, tick, in);
        int32_t v; memcpy(&v, in, 4);
        if (f & RB_SLOT_CONNECTED) { s[1 + k] += v; s[16 + k] += 1; }
        if (f & RB_SLOT_JOINED) s[24 + k] = (int32_t)tick;
        if (f & RB_SLOT_LEFT) s[32 + k] = (int32_t)tick;
    }
    uint32_t* u = (uint32_t*)s;
    u[0] = u[0] * 31u + u[1] - u[2] + u[3] * 7u + (uint32_t)tick;
    for (int i = 40; i < WORDS; i++) u[i] = u[i] ^ (u[i - 1] * 3u + u[0]);
    if (p->drift && tick % 37 == 0) s[50] += 1;   /* not bit-identical on this "GPU" */
}

static void save(peer* p, uint64_t tick) { memcpy(p->ring[tick % RING], p->state, sizeof p->state); p->ring_tick[tick % RING] = tick; }

static void sim_tick(peer* p, uint64_t t, int resim)
{
    step(p, t);
    rb_simulated(p->rb, t, resim);
    save(p, t + 1);
    if (p->hqn < 256) { p->hq[p->hqn].tick = t; p->hq[p->hqn].gen = rb_sim_generation(p->rb, t); p->hq[p->hqn].hash = hash_state(p->state); p->hq[p->hqn].frame = p->frame + 2; p->hqn++; }
}

static int hold_for;             /* --jumps: a direction is held for so many ticks, as people do (0: the pattern of the other checks) */
static int32_t local_input(peer* p, uint64_t frame) { if (hold_for) return (int32_t)(((frame / (uint64_t)hold_for + (uint64_t)p->id) * 5 % 7) % 3 - 1) * 2; return (int32_t)(((frame / 7 + p->id * 3) % 5) - 2); }

static void peer_frame(peer* p, double dt)
{
    if (!p->on) return;
    if (g_now < p->asleep) { p->acc += dt; return; }
    p->frame++;
    /* hashes "read back" two frames late */
    int w = 0;
    for (int i = 0; i < p->hqn; i++) {
        if (p->hq[i].frame <= p->frame) rb_hash(p->rb, p->hq[i].tick, p->hq[i].gen, p->hq[i].hash);
        else p->hq[w++] = p->hq[i];
    }
    p->hqn = w;
    p->acc += dt;
    uint32_t due = 0;
    while (p->acc >= 1000.0 / 60) { p->acc -= 1000.0 / 60; due++; }
    rb_plan plan;
    rb_frame_plan(p->rb, g_now, due, &plan);
    if (plan.rewind_to != RB_NONE) {
        uint64_t r = plan.rewind_to, target = rb_frontier(p->rb);
        if (p->ring_tick[r % RING] == r) memcpy(p->state, p->ring[r % RING], sizeof p->state);
        if (plan.apply_correction && p->has_corr) { memcpy(p->state, p->corr, sizeof p->state); p->has_corr = 0; }
        if (plan.record_correction) {
            for (int c = 1; c < PEERS; c++) if (g_peers[c].on) enqueue(0, c, 2, r, p->state, sizeof p->state);
            rb_correction_sent(p->rb, r);
        }
        save(p, r);
        rb_rewound(p->rb, r);
        for (uint64_t t = r; t < target; t++) sim_tick(p, t, 1);
        if (target > r) p->rollbacks_seen++;
    }
    int32_t n = plan.stall ? 0 : (int32_t)due + plan.tick_adjust;
    /* like the engine: the frame's inputs are captured first, then its ticks run */
    for (int32_t i = 0; i < n; i++) {
        uint8_t rec[IN_MAX] = { 0 };
        int32_t v = local_input(p, (uint64_t)p->frame + (uint64_t)i);
        memcpy(rec, &v, 4);
        for (uint32_t k = 4; k < IN_BYTES; k++) rec[k] = (uint8_t)(v * 7 + (int32_t)k);   /* the whole record travels */
        rb_capture(p->rb, rec, IN_BYTES);
    }
    for (int32_t i = 0; i < n; i++) sim_tick(p, rb_tick(p->rb), 0);
    rb_flush(p->rb);
}

/* A frame as the engine makes it (rollback_module.c): a ring of window + 2 saved ticks, and at most 4 ticks a frame, so that a long re-simulation is
   spread over several. due: what the machine's clock says, which is one tick a frame for a headless run that can't keep up. */
#define SLOTS 14
#define BUDGET 4
static int32_t g_budget = BUDGET;
/* --back: a picture must never show an older tick than the one before it did */
static struct { int on; uint64_t shown, pictures, back, deepest, behind; } g_back[2];
static void engine_save(peer* p) { memcpy(p->ring[p->gt % SLOTS], p->state, sizeof p->state); p->ring_tick[p->gt % SLOTS] = p->gt; }
/* --jumps: a machine's own player is somewhere else at the newest tick, after the past was played again, than it was shown there before */
static struct { int on, hold; uint64_t by_correction, again, small, middle, large, away, frames, held; double sum; int32_t longest; } g_jumps;
static void jumped(peer* p, uint64_t t)
{
    uint32_t k = (uint32_t)(t & 1023);
    int32_t now = p->state[1 + p->id], d = p->place_at[k] == t ? abs(now - p->place[k]) : 0;
    if (g_jumps.on && p->id == 1 && g_now > 3000 && g_now < 11000 && d) {
        if (p->corrected) g_jumps.by_correction++; else g_jumps.again++;
        if (d <= 3 * 2) g_jumps.small++; else if (d < 10 * 2) g_jumps.middle++; else g_jumps.large++;      /* (two is what one walks in a tick) */
        g_jumps.sum += d / 2.0;
        if (d > g_jumps.longest) g_jumps.longest = d;
    }
}
static void stood(peer* p, uint64_t t) { p->place[t & 1023] = p->state[1 + p->id]; p->place_at[t & 1023] = t; }
static void engine_tick(peer* p, int resim)
{
    uint64_t t = p->gt;
    step(p, t);
    rb_simulated(p->rb, t, resim);
    p->gt = t + 1;
    if (resim && t + 1 == rb_frontier(p->rb)) { jumped(p, t); p->corrected = 0; }
    stood(p, t);
    engine_save(p);
    if (p->hqn < 256) { p->hq[p->hqn].tick = t; p->hq[p->hqn].gen = rb_sim_generation(p->rb, t); p->hq[p->hqn].hash = hash_state(p->state); p->hq[p->hqn].frame = p->frame + 2; p->hqn++; }
}
static void engine_frame(peer* p, uint32_t due)
{
    int w = 0;
    p->frame++;
    for (int i = 0; i < p->hqn; i++) {
        if (p->hq[i].frame <= p->frame) rb_hash(p->rb, p->hq[i].tick, p->hq[i].gen, p->hq[i].hash);
        else p->hq[w++] = p->hq[i];
    }
    p->hqn = w;
    rb_plan plan;
    rb_frame_plan(p->rb, g_now, due, &plan);
    if (plan.rewind_to != RB_NONE && p->gt < rb_frontier(p->rb) && plan.rewind_to >= p->gt && !plan.apply_correction) {
        if (plan.record_correction) rb_request_correction(p->rb);
        plan.rewind_to = RB_NONE; plan.record_correction = 0;
    }
    if (plan.rewind_to != RB_NONE) {
        uint64_t r = plan.rewind_to;
        int have = p->ring_tick[r % SLOTS] == r;
        if (plan.apply_correction && p->has_corr) {
            memcpy(p->state, p->corr, sizeof p->state); p->has_corr = 0; have = 1; p->corrected = 1;
            if (r && rb_frontier(p->rb) <= r) {      /* (set to that very tick, nothing is played again) */
                if (p->place_at[(r - 1) & 1023] == r - 1) jumped(p, r - 1);
                else if (g_jumps.on && p->id == 1 && g_now > 3000 && g_now < 11000) g_jumps.away++;
                stood(p, r - 1); p->corrected = 0;
            }
        }
        else if (have) memcpy(p->state, p->ring[r % SLOTS], sizeof p->state);
        if (plan.record_correction && have) {
            for (int c = 1; c < PEERS; c++) if (g_peers[c].on) enqueue(0, c, 2, r, p->state, sizeof p->state);
            rb_correction_sent(p->rb, r);
        }
        if (have) { p->gt = r; engine_save(p); rb_rewound(p->rb, r); }
        else if (r < p->gt) rb_rewound(p->rb, p->gt);
    }
    int32_t n = plan.stall ? 0 : (int32_t)due + plan.tick_adjust;
    if (n < 0) n = 0;
    uint64_t front = rb_frontier(p->rb);
    int32_t pending = front > p->gt ? (int32_t)(front - p->gt) : 0, again = pending < g_budget ? pending : g_budget;
    if (again < pending) n = 0;
    if (g_jumps.on && p->id == 1 && g_now > 3000 && g_now < 11000) { g_jumps.frames++; g_jumps.held += plan.stall != 0; }
    if (n > g_budget - again) n = g_budget - again;
    for (int32_t i = 0; i < n; i++) {
        uint8_t rec[IN_MAX] = { 0 };
        int32_t v = local_input(p, (uint64_t)p->frame + (uint64_t)i);
        memcpy(rec, &v, 4);
        if (IN_BYTES > 8) for (uint32_t k = 4; k < IN_BYTES; k++) rec[k] = (uint8_t)(v * 7 + (int32_t)k);
        rb_capture(p->rb, rec, IN_BYTES);
    }
    for (int32_t i = 0; i < again; i++) engine_tick(p, 1);
    for (int32_t i = 0; i < n; i++) engine_tick(p, 0);
    if (p->id < 2 && g_back[p->id].on) {
        uint64_t lag = g_back[p->id].shown > p->gt ? g_back[p->id].shown - p->gt : 0;
        g_back[p->id].pictures++;
        if (lag) { g_back[p->id].back++; if (lag > g_back[p->id].deepest) g_back[p->id].deepest = lag; }
        if (rb_frontier(p->rb) > p->gt) g_back[p->id].behind++;
        g_back[p->id].shown = p->gt;
    }
    rb_flush(p->rb);
}

static void deliver(void)
{
    int w = 0;
    for (int i = 0; i < g_qn; i++) {
        packet* q = &g_q[i];
        peer* p = &g_peers[q->to];
        if (q->at > g_now || g_now < p->asleep) { g_q[w++] = *q; continue; }
        if (p->on) {
            uint32_t from = p->id == 0 ? (uint32_t)q->from : 0;
            if (q->kind == 0) rb_receive(p->rb, from, q->data, q->len);
            else if (q->kind == 1) rb_receive_reliable(p->rb, from, q->data, q->len);
            else {   /* snapshot: newest wins */
                if (!p->corr) p->corr = malloc(sizeof p->state);
                if (!p->has_corr || q->tick >= p->corr_tick) { memcpy(p->corr, q->data, sizeof p->state); p->corr_tick = q->tick; p->has_corr = 1; rb_correction_arrived(p->rb, q->tick); }
            }
        }
        free(q->data);
    }
    g_qn = w;
}

static void peer_start(int id, int drift)
{
    peer* p = &g_peers[id];
    memset(p, 0, sizeof *p);
    p->id = id; p->on = 1; p->drift = drift;
    for (int i = 0; i < RING; i++) p->ring_tick[i] = RB_NONE;
    rb_config c = { .role = id == 0 ? RB_ROLE_HOST : RB_ROLE_CLIENT, .local_slot = (uint32_t)id, .input_bytes = IN_BYTES,
                    .seats = 2, .window = 12, .input_delay = -1, .max_input_delay = 6, .hash_interval = 1, .tick_rate = 60, .datagram_max = DATAGRAM };
    rb_callbacks cb = { .user = p, .send = send_dg, .send_reliable = send_rel };
    p->rb = rb_create(&c, &cb);
    if (id == 0) save(p, 0);
    else rb_host_seat_join(g_peers[0].rb, (uint32_t)id);
}

static void run_ms(double ms)
{
    double end = g_now + ms;
    while (g_now < end) {
        g_now += 1000.0 / 60;
        rb_set_link(g_peers[0].rb, (uint32_t)(2 * g_latency), (uint32_t)g_jitter);
        deliver();
        for (int i = 0; i < PEERS; i++) {
            double dt = 1000.0 / 60 * (i == 2 ? 1.004 : 1.0);   /* one clock runs a little fast */
            peer_frame(&g_peers[i], dt);
        }
    }
}

/* compare a client's saved state with the host's at the newest tick both have confirmed */
static int compare(int c, uint64_t* at)
{
    peer* h = &g_peers[0]; peer* p = &g_peers[c];
    uint64_t t = rb_confirmed_tick(h->rb), tc = rb_confirmed_tick(p->rb);
    if (tc < t) t = tc;
    t = t + 1;   /* ring slot t = state after tick t-1 */
    t = t > 13 ? t - 13 : t;   /* a window behind the confirmed edge: inputs that arrived this frame re-simulate next frame */
    for (int back = 0; back < RING / 2; back++, t--) {
        if (h->ring_tick[t % RING] == t && p->ring_tick[t % RING] == t) {
            *at = t;
            return memcmp(h->ring[t % RING], p->ring[t % RING], sizeof h->state) == 0 ? 1 : 0;
        }
    }
    *at = 0;
    return -1;
}

/* --join: joins into a running game, each with another run of luck on the line */
static int joining(int sleepy)
{
    int runs = 2000, bad = 0, differ = 0, unsynced = 0;
    uint64_t mism = 0, corr = 0, stalls = 0, checks = 0;
    g_latency = 35; g_jitter = 16; g_loss = 0.03; g_rel_loss = 0.05;
    for (int run = 0; run < runs; run++) {
        rng_state = 1000003u * (uint32_t)(run + 1);
        g_now = 0; g_snapshot_ms = 40 + (double)(run % 8) * 60;
        memset(g_rel_at, 0, sizeof g_rel_at);
        for (int i = 0; i < g_qn; i++) free(g_q[i].data);
        g_qn = 0;
        for (int i = 0; i < PEERS; i++) g_peers[i].on = 0;
        peer_start(0, 0);
        run_ms(1500);
        peer_start(1, 0);
        for (int i = 0; i < 40; i++) {
            if (sleepy && i > 10 && i % 7 == 0) g_peers[1].asleep = g_now + 100 + (double)(rnd() % 250);
            run_ms(100);
        }
        run_ms(1500);
        rb_stats s;
        rb_stats_get(g_peers[1].rb, &s);
        uint64_t at;
        if (compare(1, &at) != 1) differ++;
        if (!s.synchronized) unsynced++;
        if (s.hash_mismatches) bad++;
        mism += s.hash_mismatches; corr += s.corrections; stalls += s.stalls; checks += s.hash_checks;
        rb_destroy(g_peers[0].rb); rb_destroy(g_peers[1].rb);
    }
    printf("joining%s: %d runs, %d with a mismatch (%llu in all), corrections %.2f a run, stalls %.1f, checks %.0f\n", sleepy ? " with a guest that stands still now and then" : "",
           runs, bad, (unsigned long long)mism, (double)corr / runs, (double)stalls / runs, (double)checks / runs);
    CHECK(bad == 0, "%d of %d runs had a mismatch, though every machine computes the same", bad, runs);
    CHECK(differ == 0 && unsynced == 0, "%d runs ended with another state, %d never synchronised", differ, unsynced);
    CHECK(checks / (uint64_t)runs > (sleepy ? 100u : 200u), "only %.0f hashes compared a run", (double)checks / runs);
    return g_fail;
}

/* --slow: two machines on a full PC. Their frames take longer than a tick for a while, now one's, now the other's, now both; inputs come later than the
   window, so the host closes ticks of the guest's with its own guess. All compute the same: not one hash may differ. */
/* who: whose machine is full: 3 both (--slow), 1 the host's, 2 the guest's, 0 nobody's */
static uint32_t load_state;
static uint32_t load(void) { if (!g_jumps.on) return rnd(); load_state ^= load_state << 13; load_state ^= load_state >> 17; load_state ^= load_state << 5; return load_state; }
static int slow(int runs, int talk, int who)
{
    int bad = 0, differ = 0;
    uint64_t mism = 0, corr = 0, checks = 0, inputs = 0, late = 0, by = 0;
    g_latency = 35; g_jitter = 16; g_loss = 0.03; g_rel_loss = 0.05; g_snapshot_ms = 80;
    for (int run = 0; run < runs; run++) {
        rng_state = 7919u * (uint32_t)(run + 1);
        load_state = 104729u * (uint32_t)(run + 1);
        g_now = 0;
        memset(g_rel_at, 0, sizeof g_rel_at);
        for (int i = 0; i < g_qn; i++) free(g_q[i].data);
        g_qn = 0;
        for (int i = 0; i < PEERS; i++) g_peers[i].on = 0;
        peer_start(0, 0);
        double takes[2] = { 16.7, 16.7 }, until = 3000;
        int wall = run & 1;                              /* half of them go by the clock on the wall, the others make one tick a frame (headless, --dt) */
        while (g_now < 14000) {
            g_now += 1;
            rb_set_link(g_peers[0].rb, (uint32_t)(2 * g_latency), (uint32_t)(g_jitter / 2));
            if (g_now == 1000) peer_start(1, 0);
            if (g_now >= until && g_now < 10000) {
                until = g_now + 100 + load() % 900;
                for (int i = 0; i < 2; i++) { takes[i] = load() % 3 ? 16.7 : 17 + load() % 70; if (!(who >> i & 1)) takes[i] = 16.7; }
                if (load() % 6 == 0) { uint32_t which = load() % 2, stands = 100 + load() % 300; if (who >> which & 1) g_peers[which].next_at = g_now + stands; }
            } else if (g_now >= 10000) takes[0] = takes[1] = 16.7;
            for (int i = 0; i < 2; i++) {
                peer* p = &g_peers[i];
                if (!p->on || g_now < p->next_at) continue;
                if (p->next_at == 0) p->next_at = g_now;
                double dt = takes[i] + (load() % 30) / 10.0 - 1.5;
                if (g_now - p->next_at > 50) p->acc += g_now - p->next_at;
                p->next_at = g_now + dt;
                /* what has come for this machine, all at once, at the start of its frame */
                int w = 0;
                for (int k = 0; k < g_qn; k++) {
                    packet* q = &g_q[k];
                    if (q->to != i || q->at > g_now) { g_q[w++] = *q; continue; }
                    if (q->kind == 0) rb_receive(p->rb, (uint32_t)q->from, q->data, q->len);
                    else if (q->kind == 1) rb_receive_reliable(p->rb, (uint32_t)q->from, q->data, q->len);
                    else {
                        if (!p->corr) p->corr = malloc(sizeof p->state);
                        if (!p->has_corr || q->tick >= p->corr_tick) { memcpy(p->corr, q->data, sizeof p->state); p->corr_tick = q->tick; p->has_corr = 1; rb_correction_arrived(p->rb, q->tick); }
                    }
                    free(q->data);
                }
                g_qn = w;
                uint32_t due = 1;
                if (wall) { p->acc += dt; for (due = 0; p->acc >= 1000.0 / 60 && due < 4; due++) p->acc -= 1000.0 / 60; if (p->acc > 100) p->acc = 0; }
                engine_frame(p, due);
                if (i == 1) {
                    rb_stats s;
                    rb_stats_get(p->rb, &s);
                    if (talk && s.hash_mismatches > p->named) {
                        char j[2048];
                        rb_debug_json(p->rb, j, sizeof j);
                        printf("run %d at %.0f ms: mismatch %llu, frontier %llu, host's %llu; %.700s\n", run, g_now, (unsigned long long)s.hash_mismatches, (unsigned long long)rb_frontier(p->rb), (unsigned long long)rb_frontier(g_peers[0].rb), strstr(j, "players"));
                    }
                    p->named = (uint32_t)s.hash_mismatches;
                }
            }
        }
        rb_stats s;
        rb_stats_get(g_peers[1].rb, &s);
        if (s.hash_mismatches) bad++;
        mism += s.hash_mismatches; corr += s.corrections; checks += s.hash_checks;
        inputs += s.inputs; late += s.late_inputs; by += s.late_ticks;
        uint64_t t = rb_confirmed_tick(g_peers[0].rb), tc = rb_confirmed_tick(g_peers[1].rb);
        t = (t < tc ? t : tc) - 1;
        int same = -1;
        for (int back = 0; back < SLOTS; back++, t--) if (g_peers[0].ring_tick[t % SLOTS] == t && g_peers[1].ring_tick[t % SLOTS] == t) { same = !memcmp(g_peers[0].ring[t % SLOTS], g_peers[1].ring[t % SLOTS], sizeof g_peers[0].state); break; }
        if (same != 1) differ++;
        rb_destroy(g_peers[0].rb); rb_destroy(g_peers[1].rb);
    }
    if (g_jumps.on) {
        double minutes = runs * 8 / 60.0;
        printf("JUMPS %d %d %.3f %.3f %.3f %.3f %.3f %.3f %.3f %.1f %.1f %.2f %.3f %.3f %.2f\n", who, runs, (double)(g_jumps.by_correction + g_jumps.again) / minutes, (double)g_jumps.by_correction / minutes, (double)g_jumps.small / minutes,
               (double)g_jumps.middle / minutes, (double)g_jumps.large / minutes, (double)g_jumps.away / minutes, (double)mism / minutes, g_jumps.sum / (double)(g_jumps.by_correction + g_jumps.again + !(g_jumps.by_correction + g_jumps.again)),
               g_jumps.longest / 2.0, 100.0 * (double)g_jumps.held / (double)(g_jumps.frames + !g_jumps.frames), (double)corr / minutes,
               100.0 * (double)late / (double)(inputs + !inputs), (double)by / (double)(late + !late));
        return 0;
    }
    printf("slow machines: %d runs, %d with a mismatch (%llu in all), %d that end with another state, corrections %.2f a run, checks %.0f\n",
           runs, bad, (unsigned long long)mism, differ, (double)corr / runs, (double)checks / runs);
    CHECK(bad == 0, "%d of %d runs had a mismatch, though both machines compute the same", bad, runs);
    CHECK(differ == 0, "%d runs ended with another state", differ);
    return g_fail;
}

/* --raw: a game without a [NetInput] struct sends the 128-byte key record, and six of them fill a datagram. Four players
   on a round trip of about nine ticks: more is always unacknowledged than one datagram holds, and the host relays three
   seats to each client. Everybody has to keep up all the same: no seat starves behind another one. */
static int raw_records(void)
{
    IN_BYTES = 128; DATAGRAM = 900;
    g_latency = 65; g_jitter = 20; g_loss = 0.05;
    printf("rollback core: 4 players, 128-byte inputs, %.0f+-%.0f ms one way, %.0f%% datagram loss\n", g_latency, g_jitter / 2, g_loss * 100);
    for (int i = 0; i < PEERS; i++) peer_start(i, 0);
    run_ms(2000);   /* everybody joined and in step */
    rb_stats a[PEERS], b[PEERS];
    for (int i = 0; i < PEERS; i++) rb_stats_get(g_peers[i].rb, &a[i]);
    uint64_t behind[PEERS] = { 0 };
    const int frames = 360;
    for (int f = 0; f < frames; f++) {
        run_ms(1);
        for (int i = 0; i < PEERS; i++) { rb_stats x; rb_stats_get(g_peers[i].rb, &x); behind[i] += x.predicted_ticks; }
    }
    for (int i = 0; i < PEERS; i++) {
        rb_stats_get(g_peers[i].rb, &b[i]);
        uint64_t stalls = b[i].stalls - a[i].stalls, bad = b[i].hash_mismatches - a[i].hash_mismatches, checks = b[i].hash_checks - a[i].hash_checks;
        double mean = (double)behind[i] / frames;
        printf("  %s %d: %.1f ticks predicted on average, %llu stalled frames of %d, %llu hash checks, %llu mismatches\n", i ? "client" : "host  ", i, mean,
               (unsigned long long)stalls, frames, (unsigned long long)checks, (unsigned long long)bad);
        CHECK(stalls < 36, "peer %d stalled %llu frames of %d: inputs don't arrive as fast as they are made", i, (unsigned long long)stalls, frames);
        CHECK(!i || checks > 250, "client %d compared %llu ticks of %d", i, (unsigned long long)checks, frames);
    }
    for (int i = 0; i < PEERS; i++) rb_destroy(g_peers[i].rb);
    printf(g_fail ? "rollback core (raw records): %d FAILED\n" : "rollback core (raw records): ok\n", g_fail);
    return g_fail ? 1 : 0;
}

/* --back: a host and a guest whose machines keep up easily, over lines of all kinds: does the picture of either ever go back? */
static int back(int budget, int say)
{
    static const struct { const char* what; double latency, jitter, loss, burst, stop, host, guest; } line[] = {       /* host, guest: pictures a second, 0: 150 */
        { "close by", 5, 2, 0, 0, 0, 0, 0 }, { "24 ms there and back", 12, 4, 0, 0, 0, 0, 0 }, { "the same, uneven", 12, 40, 0.01, 0, 0, 0, 0 }, { "the same, in handfuls every 50 ms", 12, 4, 0, 50, 0, 0, 0 },
        { "the same, 100 ms of nothing each second", 12, 4, 0, 0, 100, 0, 0 }, { "the same, 250 ms of nothing each second", 12, 4, 0, 0, 250, 0, 0 }, { "far away", 60, 20, 0.02, 0, 0, 0, 0 },
        { "far, uneven, a tenth lost", 60, 60, 0.1, 0, 0, 0, 0 },
        { "24 ms, the host has 25 pictures a second", 12, 4, 0, 0, 0, 25, 0 }, { "24 ms, the host has 15 pictures a second", 12, 4, 0, 0, 0, 15, 0 }, { "24 ms, the guest has 8 pictures a second", 12, 4, 0, 0, 0, 0, 8 } };
    uint64_t all = 0;
    g_budget = budget; hold_for = 1;              /* (a mouse moves all the time: nearly every input that comes late was guessed wrong) */
    for (int k = 0; k < (int)(sizeof line / sizeof *line); k++) {
        rng_state = 4711 + (uint32_t)k * 7919u; g_now = 0;
        for (int i = 0; i < g_qn; i++) free(g_q[i].data);
        g_qn = 0; memset(g_rel_at, 0, sizeof g_rel_at); memset(g_back, 0, sizeof g_back); memset(&g_jumps, 0, sizeof g_jumps);
        g_latency = line[k].latency; g_jitter = line[k].jitter; g_loss = line[k].loss; g_burst = line[k].burst; g_stop = line[k].stop;
        for (int i = 0; i < PEERS; i++) g_peers[i].on = 0;
        peer_start(0, 0); peer_start(1, 0);
        double at[2] = { 0, 3 }, acc[2] = { 0, 0 };           /* 150 pictures a second, 60 ticks */
        while (g_now < 62000) {
            g_now += 1.0;
            rb_set_link(g_peers[0].rb, (uint32_t)(2 * g_latency), (uint32_t)(g_jitter / 2));
            if (g_now > 2000 && !g_back[0].on) for (int i = 0; i < 2; i++) { g_back[i].on = 1; g_back[i].shown = g_peers[i].gt; }
            for (int i = 0; i < 2; i++) {
                if (g_now < at[i]) continue;
                double took = 1000.0 / ((i ? line[k].guest : line[k].host) > 0 ? (i ? line[k].guest : line[k].host) : 150);
                at[i] += took; acc[i] += took;
                uint32_t due = 0;
                while (acc[i] >= 1000.0 / 60) { acc[i] -= 1000.0 / 60; if (due < 16) due++; }
                deliver();
                engine_frame(&g_peers[i], due);
            }
        }
        rb_stats h, c; rb_stats_get(g_peers[0].rb, &h); rb_stats_get(g_peers[1].rb, &c);
        if (say) printf("  %-42s host: back %5.2f %% of the pictures, by %2llu ticks at most (set back %.1f ticks on average, %u at most, delay %u)   guest: %5.2f %%, by %2llu   ticks a second %.0f and %.0f\n", line[k].what,
                        100.0 * (double)g_back[0].back / (double)g_back[0].pictures, (unsigned long long)g_back[0].deepest, h.rollbacks ? (double)h.resim_ticks / (double)h.rollbacks : 0.0, h.max_depth,
                        h.input_delay, 100.0 * (double)g_back[1].back / (double)g_back[1].pictures, (unsigned long long)g_back[1].deepest,
                        (double)g_peers[0].gt / 62.0, (double)g_peers[1].gt / 62.0);
        all += g_back[0].back + g_back[1].back;
    }
    return all != 0;
}

/* --gone: three players, and the third drops out and comes back every two and a half seconds: is anybody's state ever another than the host's? (Two ways it was: a guest
   compared before it had heard who came, and it kept the old one's inputs for the new one.) */
static int gone(int runs)
{
    static const struct { const char* what; double latency, jitter, loss, stop, guest; } line[] = {
        { "30 ms", 30, 4, 0.005, 0, 0 }, { "30 ms, the third at 6 pictures a second", 30, 4, 0.005, 0, 6 }, { "500 ms, uneven", 500, 100, 0.01, 0, 0 }, { "30 ms, 900 ms of nothing each second", 30, 4, 0.005, 900, 0 } };
    uint64_t all = 0;
    g_budget = 16; hold_for = 1; g_burst = 0; g_rel_loss = 0.05;
    for (int k = 0; k < 4; k++) {
        uint64_t wrong = 0, checks = 0;
        g_latency = line[k].latency; g_jitter = line[k].jitter; g_loss = line[k].loss; g_stop = line[k].stop;
        for (int run = 0; run < runs; run++) {
            double at[3] = { 0, 3, 5 }, acc[3] = { 0, 0, 0 };
            rng_state = 99 + (uint32_t)(run * 31 + k) * 7919u; g_now = 0;
            for (int i = 0; i < g_qn; i++) free(g_q[i].data);
            g_qn = 0; memset(g_rel_at, 0, sizeof g_rel_at); memset(g_back, 0, sizeof g_back); memset(&g_jumps, 0, sizeof g_jumps);
            for (int i = 0; i < PEERS; i++) g_peers[i].on = 0;
            for (int i = 0; i < 3; i++) peer_start(i, 0);
            while (g_now < 20000) {
                g_now += 1.0;
                rb_set_link(g_peers[0].rb, (uint32_t)(2 * g_latency), (uint32_t)(g_jitter / 2));
                if ((int)g_now % 2500 == 1200) { rb_stats c; rb_stats_get(g_peers[2].rb, &c); wrong += c.hash_mismatches; checks += c.hash_checks; rb_host_seat_leave(g_peers[0].rb, 2); g_peers[2].on = 0; }
                if ((int)g_now % 2500 == 1500) {      /* (what was meant for the one who went doesn't reach the one who comes: the session's token) */
                    int w = 0;
                    for (int q = 0; q < g_qn; q++) if (g_q[q].to == 2 || g_q[q].from == 2) free(g_q[q].data); else g_q[w++] = g_q[q];
                    g_qn = w; peer_start(2, 0); at[2] = g_now; acc[2] = 0;
                }
                for (int i = 0; i < 3; i++) {
                    if (g_now < at[i] || !g_peers[i].on) continue;
                    double took = 1000.0 / (i == 2 && line[k].guest > 0 && g_now < 10000 ? line[k].guest : 100);
                    uint32_t due = 0;
                    at[i] += took; acc[i] += took;
                    while (acc[i] >= 1000.0 / 60) { acc[i] -= 1000.0 / 60; if (due < 16) due++; }
                    deliver();
                    engine_frame(&g_peers[i], due);
                }
            }
            for (int i = 1; i < 3; i++) { rb_stats c; rb_stats_get(g_peers[i].rb, &c); wrong += c.hash_mismatches; checks += c.hash_checks; }
        }
        printf("  %-42s %llu differences in %llu checks\n", line[k].what, (unsigned long long)wrong, (unsigned long long)checks);
        all += wrong;
    }
    printf(all ? "rollback core (one drops out and comes back): DIFFERENT\n" : "rollback core (one drops out and comes back): ok\n");
    return all != 0;
}

/* --why: what the host is told a correction is for (rb_stats.why, the session's line about the network), with a player's 32 bytes a tick. Two machines that compute the same
   never say "differed", however late the inputs come; one that computes something else does. */
static void why(int runs)
{
    static const struct { const char* what; int from, drift; double most; } line[] = {
        { "a usual line", -1, 0, 0 }, { "the guest's inputs come up to 0.6 s late", 1, 0, 600 }, { "nothing comes either way for up to 0.6 s", -1, 0, 600 },
        { "nothing comes either way for up to 2.5 s", -1, 0, 2500 }, { "a guest that computes something else", -1, 1, 0 } };
    IN_BYTES = 32; DATAGRAM = 900; g_budget = 4; hold_for = 20;
    g_latency = 35; g_jitter = 16; g_loss = 0.03; g_rel_loss = 0.05; g_snapshot_ms = 80; g_burst = 0; g_stop = 0;
    for (int k = 0; k < 5; k++) {
        uint64_t host[RB_WHY_COUNT] = { 0 }, guest[RB_WHY_COUNT] = { 0 }, forced = 0, sent = 0, wrong = 0, checks = 0;
        int late_runs = 0, named = 0;
        for (int run = 0; run < runs; run++) {
            double acc[2] = { 0, 0 }, next = 5000;
            rng_state = 6151u * (uint32_t)(run * 5 + k + 1); g_now = 0; g_hold = 0; g_hold_from = line[k].from;
            for (int i = 0; i < g_qn; i++) free(g_q[i].data);
            g_qn = 0; memset(g_rel_at, 0, sizeof g_rel_at); memset(g_back, 0, sizeof g_back); memset(&g_jumps, 0, sizeof g_jumps);
            for (int i = 0; i < PEERS; i++) g_peers[i].on = 0;
            peer_start(0, 0);
            while (g_now < 25000) {
                g_now += 1000.0 / 120;
                rb_set_link(g_peers[0].rb, (uint32_t)(2 * g_latency), (uint32_t)(g_jitter / 2));
                if (!g_peers[1].on && g_now > 1000) peer_start(1, line[k].drift);
                if (line[k].most > 0 && g_now > next && g_now < 21000) { g_hold = g_now + 50 + rnd() % (uint32_t)line[k].most; next = g_now + 3000 + rnd() % 1500; }
                deliver();
                for (int i = 0; i < 2; i++) {
                    uint32_t due = 0;
                    if (!g_peers[i].on) continue;
                    for (acc[i] += 1000.0 / 120 * (i ? 1.0005 : 1.0); acc[i] >= 1000.0 / 60; acc[i] -= 1000.0 / 60) due++;
                    if (due) engine_frame(&g_peers[i], due);
                }
            }
            rb_stats h, g;
            rb_stats_get(g_peers[0].rb, &h); rb_stats_get(g_peers[1].rb, &g);
            for (int i = 0; i < RB_WHY_COUNT; i++) { host[i] += h.why[i]; guest[i] += g.why[i]; }
            forced += h.forced; sent += h.corrections; wrong += g.hash_mismatches; checks += g.hash_checks;
            late_runs += h.why[RB_WHY_LATE] > 0; named += h.why[RB_WHY_DIFFERS] > 0 && h.why_tick > 0;
            rb_destroy(g_peers[0].rb); rb_destroy(g_peers[1].rb);
        }
        printf("  %-42s host is told: start %llu, differed %llu, too late %llu, far behind %llu, nothing came %llu, too old %llu; ticks decided for the guest %llu, corrections %llu; %llu hashes differ of %llu; %d of %d runs say \"too late\"\n", line[k].what,
               (unsigned long long)host[1], (unsigned long long)host[2], (unsigned long long)host[3], (unsigned long long)host[4], (unsigned long long)host[5], (unsigned long long)host[6],
               (unsigned long long)forced, (unsigned long long)sent, (unsigned long long)wrong, (unsigned long long)checks, late_runs, runs);
        CHECK(checks > (uint64_t)runs * 100, "only %llu hashes compared", (unsigned long long)checks);
        CHECK(host[RB_WHY_UNSAID] == 0, "%llu requests without a reason", (unsigned long long)host[RB_WHY_UNSAID]);
        if (!line[k].drift) CHECK(host[RB_WHY_DIFFERS] == 0 && guest[RB_WHY_DIFFERS] == 0 && wrong == 0, "%s: \"differed\", though both compute the same", line[k].what);
        else CHECK(named == runs && wrong > 0, "a guest that computes something else is named in %d of %d runs only", named, runs);
        if (k == 1) CHECK(forced > 0, "no input came so late that the host had to decide it");
    }
    g_hold = 0;
}

/* --keys: the round trip jumps, and with it the input delay (1 to 5 ticks and back), while eight keys are pressed and let go as hands do it. What the game
   gets for each tick has to be what the hands did: every press once, none torn in two, nothing held that nobody holds. */
static uint8_t g_hand[65536], g_got[65536];
static void keys(void)
{
    enum { TICKS = 60 * 600 };
    rb_config c = { .role = RB_ROLE_HOST, .local_slot = 0, .input_bytes = 8, .seats = 2, .window = 12, .input_delay = -1, .max_input_delay = 6, .hash_interval = 0, .tick_rate = 60 };
    rb_callbacks cb = { .send = send_dg, .send_reliable = send_rel };
    peer p = { 0 };
    cb.user = &p;
    p.rb = rb_create(&c, &cb);
    int left[8] = { 0 }, n = 0, m = 0, jumps = 0, least = 99, most = 0;
    uint32_t was = 0;
    uint8_t now = 0;
    int down[8] = { 0 }, up[8] = { 0 };
    for (int f = 0; f < TICKS; f++) {
        g_now += 1000.0 / 60;
        int part = f / 400 % 4;
        rb_set_link(p.rb, part == 0 ? 40 : part == 1 ? 250 : part == 2 ? 120 : 330, part == 1 ? 25 : 4);
        rb_plan plan;
        rb_frame_plan(p.rb, g_now, 1, &plan);
        if (plan.stall) continue;
        for (int k = 0; k < 8; k++) if (--left[k] <= 0) { now ^= (uint8_t)(1 << k); left[k] = 2 + (int)(rnd() % 40); }      /* (two ticks at least: 33 ms) */
        uint8_t in[8] = { now }, out[8];
        in[1] = (uint8_t)f;                                     /* the pointer, never the same */
        g_hand[n++] = now;
        rb_capture(p.rb, in, 8);
        uint64_t t = rb_tick(p.rb);
        uint32_t flags = rb_input(p.rb, 0, t, out);
        CHECK(!(flags & RB_SLOT_PREDICTED) || t < 8, "tick %llu: one's own input is guessed", (unsigned long long)t);
        g_got[m++] = out[0];
        rb_simulated(p.rb, t, 0);
        rb_stats s;
        rb_stats_get(p.rb, &s);
        if (s.input_delay != was) { jumps++; was = s.input_delay; }
        if ((int)was < least) least = (int)was;
        if ((int)was > most) most = (int)was;
        rb_flush(p.rb);
    }
    for (int k = 0; k < 8; k++) {
        for (int i = 1; i < n - 20; i++) if ((g_hand[i] >> k & 1) && !(g_hand[i - 1] >> k & 1)) down[k]++;
        for (int i = 1; i < m; i++) if ((g_got[i] >> k & 1) && !(g_got[i - 1] >> k & 1)) up[k]++;
        CHECK(abs(down[k] - up[k]) <= 2, "key %d: pressed %d times, the game heard %d", k, down[k], up[k]);
        /* never longer than the hand held it, but for the one tick a growing delay repeats */
        int held = 0, longest = 0;
        for (int i = 0; i < m; i++) { held = g_got[i] >> k & 1 ? held + 1 : 0; if (held > longest) longest = held; }
        CHECK(longest <= 41 + 2, "key %d is held for %d ticks, the hand never did longer than 41", k, longest);
    }
    CHECK(least <= 1 && most >= 5, "the delay went from %d to %d only", least, most);
    printf("  %d ticks, the delay changed %d times between %d and %d; key 0 pressed %d times, heard %d times\n", n, jumps, least, most, down[0], up[0]);
    rb_destroy(p.rb);
}

int main(int argc, char** argv)
{
    if (argc > 1 && strcmp(argv[1], "--keys") == 0) {
        keys();
        printf(g_fail ? "rollback core (keys): %d FAILED\n" : "rollback core (keys): ok\n", g_fail);
        return g_fail ? 1 : 0;
    }
    if (argc > 1 && strcmp(argv[1], "--why") == 0) {
        why(argc > 2 ? atoi(argv[2]) : 40);
        printf(g_fail ? "rollback core (what a correction is for): %d FAILED\n" : "rollback core (what a correction is for): ok\n", g_fail);
        return g_fail ? 1 : 0;
    }
    if (argc > 1 && strcmp(argv[1], "--gone") == 0) return gone(argc > 2 ? atoi(argv[2]) : 10);
    if (argc > 1 && strcmp(argv[1], "--back") == 0) {
        int budget = argc > 2 ? atoi(argv[2]) : 16, was = back(budget, 1);
        printf(was ? "rollback core (%d ticks a picture): THE PICTURE GOES BACK\n" : "rollback core (%d ticks a picture): no picture ever goes back\n", budget);
        return was;
    }
    if (argc > 1 && strcmp(argv[1], "--raw") == 0) return raw_records();
    if (argc > 1 && strcmp(argv[1], "--jumps") == 0) {
        int only = argc > 4 ? atoi(argv[4]) : -1;       /* (one of the four kinds: they can run beside each other) */
        for (int who = 0; who < 4; who++) if (only < 0 || who == only) { memset(&g_jumps, 0, sizeof g_jumps); g_jumps.on = 1; hold_for = argc > 3 ? atoi(argv[3]) : 20; slow(argc > 2 ? atoi(argv[2]) : 600, 0, who); }
        return 0;
    }
    if (argc > 1 && strcmp(argv[1], "--slow") == 0) {
        slow(argc > 2 ? atoi(argv[2]) : 600, argc > 3, 3);
        printf(g_fail ? "rollback core (slow machines): %d FAILED\n" : "rollback core (slow machines): ok\n", g_fail);
        return g_fail ? 1 : 0;
    }
    if (argc > 1 && strcmp(argv[1], "--join") == 0) {
        joining(0);
        joining(1);
        printf(g_fail ? "rollback core (joining): %d FAILED\n" : "rollback core (joining): ok\n", g_fail);
        return g_fail ? 1 : 0;
    }
    int big = argc > 1 && strcmp(argv[1], "--big") == 0;
    if (big) IN_BYTES = 3000;
    printf("rollback core: host + clients, %.0f+-%.0f ms one way, %.0f%% datagram loss\n", g_latency, g_jitter / 2, g_loss * 100);
    peer_start(0, 0);
    peer_start(1, 0);
    run_ms(200);
    peer_start(2, 1);   /* drifts */
    run_ms(4000);

    rb_stats s1, s2, sh;
    rb_stats_get(g_peers[1].rb, &s1);
    rb_stats_get(g_peers[2].rb, &s2);
    rb_stats_get(g_peers[0].rb, &sh);
    printf("  host:     tick %llu confirmed %lld delay %u rollbacks %llu (resim %llu, max depth %u) corrections sent %llu stalls %llu\n",
           (unsigned long long)sh.tick, (long long)sh.confirmed_tick, sh.input_delay, (unsigned long long)sh.rollbacks,
           (unsigned long long)sh.resim_ticks, sh.max_depth, (unsigned long long)sh.corrections, (unsigned long long)sh.stalls);
    printf("  client 1: tick %llu confirmed %lld delay %u rtt %u rollbacks %llu (max depth %u) checks %llu mismatches %llu offset %.2f\n",
           (unsigned long long)s1.tick, (long long)s1.confirmed_tick, s1.input_delay, s1.rtt_ms, (unsigned long long)s1.rollbacks,
           s1.max_depth, (unsigned long long)s1.hash_checks, (unsigned long long)s1.hash_mismatches, s1.time_offset_ticks);
    printf("  client 2: tick %llu confirmed %lld rollbacks %llu checks %llu mismatches %llu corrections %llu (drifting)\n",
           (unsigned long long)s2.tick, (long long)s2.confirmed_tick, (unsigned long long)s2.rollbacks,
           (unsigned long long)s2.hash_checks, (unsigned long long)s2.hash_mismatches, (unsigned long long)s2.corrections);

    uint64_t at;
    int eq = compare(1, &at);
    CHECK(eq == 1, "client 1 (deterministic) state differs from the host at tick %llu (%d)", (unsigned long long)at, eq);
    CHECK(s1.rollbacks > 10, "client 1 should have rolled back (got %llu)", (unsigned long long)s1.rollbacks);
    CHECK(sh.rollbacks > 10, "host should have rolled back (got %llu)", (unsigned long long)sh.rollbacks);
    CHECK(s1.hash_checks > (big ? 20u : 100u) && s1.hash_mismatches == 0, "client 1 hash checks %llu mismatches %llu", (unsigned long long)s1.hash_checks, (unsigned long long)s1.hash_mismatches);
    CHECK(s2.hash_mismatches > 0 && s2.corrections > 1, "client 2 drift should be detected and corrected (mismatches %llu corrections %llu)",
          (unsigned long long)s2.hash_mismatches, (unsigned long long)s2.corrections);
    CHECK(sh.tick > 200 && s1.tick + 20 > sh.tick && s1.tick < sh.tick + 20, "client 1 tick %llu not aligned with host %llu", (unsigned long long)s1.tick, (unsigned long long)sh.tick);

    if (big) {
        for (int i = 0; i < PEERS; i++) rb_destroy(g_peers[i].rb);
        printf(g_fail ? "rollback core (%u-byte inputs): %d FAILED\n" : "rollback core (%u-byte inputs): ok\n", IN_BYTES, g_fail);
        return g_fail ? 1 : 0;
    }
    /* healing: the drift stops, the next correction makes it converge */
    g_peers[2].drift = 0;
    uint64_t mism = s2.hash_mismatches;
    run_ms(2500);
    rb_stats_get(g_peers[2].rb, &s2);
    eq = compare(2, &at);
    CHECK(eq == 1, "client 2 did not converge after the drift stopped (tick %llu, %d)", (unsigned long long)at, eq);
    const rb_desync* d;
    uint32_t nd = rb_desyncs(g_peers[2].rb, &d);
    CHECK(nd > 0 && d[nd - 1].healed, "client 2's last desync should be marked healed (%u reports)", nd);
    printf("  client 2 after the drift stopped: mismatches %llu -> %llu, converged at tick %llu, %u desync reports, last healed %d\n",
           (unsigned long long)mism, (unsigned long long)s2.hash_mismatches, (unsigned long long)at, nd, nd ? d[nd - 1].healed : 0);

    /* late join + leave */
    peer_start(3, 0);
    run_ms(1500);
    eq = compare(3, &at);
    CHECK(eq == 1, "late joiner differs at tick %llu (%d)", (unsigned long long)at, eq);
    uint64_t left = rb_host_seat_leave(g_peers[0].rb, 1);
    printf("  seat 1 leaves at tick %llu (host frontier %llu)\n", (unsigned long long)left, (unsigned long long)rb_frontier(g_peers[0].rb));
    g_peers[1].on = 0;
    run_ms(1500);
    for (int i = 0; i < PEERS; i++) if (g_peers[i].on) { rb_stats x; rb_stats_get(g_peers[i].rb, &x);
        printf("  peer %d: tick %llu confirmed %lld stalls %llu offset %.1f synced %d\n", i, (unsigned long long)x.tick, (long long)x.confirmed_tick, (unsigned long long)x.stalls, x.time_offset_ticks, x.synchronized); }
    { char j[2048]; rb_debug_json(g_peers[3].rb, j, sizeof j); printf("%s\n", strstr(j, "players")); }
    CHECK(g_peers[0].state[32 + 1] == (int32_t)left && g_peers[3].state[32 + 1] == (int32_t)left,
          "seat 1 left at %llu: host saw %d, client 3 saw %d", (unsigned long long)left, g_peers[0].state[33], g_peers[3].state[33]);
    eq = compare(3, &at);
    CHECK(eq == 1, "after the leave client 3 differs at tick %llu (%d)", (unsigned long long)at, eq);
    eq = compare(2, &at);
    CHECK(eq == 1, "after the leave client 2 differs at tick %llu (%d)", (unsigned long long)at, eq);

    char json[4096];
    size_t jn = rb_debug_json(g_peers[2].rb, json, sizeof json);
    CHECK(jn > 0 && jn < sizeof json && strstr(json, "\"desync\":["), "debug json");
    printf("  snapshot bytes sent for corrections: %d\n", g_snapshot_bytes);
    printf("  json: %.300s...\n", json);
    for (int i = 0; i < PEERS; i++) rb_destroy(g_peers[i].rb);
    printf(g_fail ? "rollback core: %d FAILED\n" : "rollback core: ok\n", g_fail);
    return g_fail ? 1 : 0;
}
