/*
 * rollback.c — the rollback / prediction session core. See rollback.h for the model.
 *
 * Wire format (little endian). Datagrams (unreliable, unordered):
 *   1 INPUTS  u8 type · u8 0 · u16 nack · nack × u32 ack · u16 nblocks · per block: u16 seat · u32 first · u16 n · n × input
 *             ack[s] = the sender has every input of seat s below this tick (low 32 bits). Client → host: its local seats'
 *             unacknowledged ticks; host → client: every other seat's ticks that client hasn't acknowledged.
 *             Several a frame when they don't fit one; only the first carries acks (nack 0 in the others).
 *   2 PING    u8 type · u8 0 · u16 0 · u32 client ms                                   (client → host, every 100 ms)
 *   3 PONG    u8 type · u8 0 · u16 0 · u32 echoed ms · u32 host frontier tick          (host → client)
 *   4 HASHES  u8 type · u8 n · u16 forced · n × (u32 tick · u32 lo · u32 hi) · u32 who     (host → clients, newest settled; who: a number made of who sits where since when; forced: the
 *             FORCED messages this client was sent before: it compares nothing until it has heard them all)
 *   5 FRAG    u8 type · u8 0 · u16 seat · u32 tick · u16 index · u16 count · data      (an input bigger than a datagram:
 *             its pieces, sent like INPUTS blocks (unacknowledged ticks, oldest first, again every frame until acked);
 *             the acks still ride INPUTS packets with no blocks)
 * Reliable messages (ordered):
 *  16 ROSTER  u8 type · u8 0 · u16 n · n × (u16 seat · u16 flags(bit0 present) · u64 join · u64 leave)
 *  17 CORRECT u8 type · u8 why · u16 0 · u64 tick                                       (client → host: mismatch at tick)
 *  18 FORCED  u8 type · u8 0 · u16 seat · u64 first · u16 n · n × input                 (host → owner: inputs the host
 *             declared for a seat that fell further behind than the window)
 */
#include "rollback.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define RB_MAX_DESYNC 16
#define RB_HASH_SEND  6        /* hashes per HASHES packet (redundancy) */
#define RB_NEVER      UINT64_MAX

enum { PK_INPUTS = 1, PK_PING = 2, PK_PONG = 3, PK_HASHES = 4, PK_FRAG = 5, PK_ROSTER = 16, PK_CORRECT = 17, PK_FORCED = 18 };

#define RB_REASM 4             /* inputs of one seat being reassembled at once */
typedef struct rb_reasm { uint64_t tick; uint8_t* buf; uint8_t* got; uint32_t have, count; } rb_reasm;

typedef struct rb_seat {
    int       present;            /* in the roster */
    uint64_t  join, leave;        /* active in [join, leave) */
    uint64_t  next;               /* every input below this tick is known */
    uint8_t*  in;                 /* [hist * bytes] */
    uint64_t* in_tick;            /* [hist]: the tick each entry holds (RB_NEVER = empty) */
    uint8_t*  used;               /* what the last simulation of a tick used */
    uint64_t* used_tick;
    uint32_t* used_flags;
    uint64_t  host_ack;           /* client: the host has our (local) inputs below this tick */
    uint16_t  forced;             /* host: FORCED messages sent to this seat's owner */
    uint64_t* ack;                /* host: ack[c] = client c has this seat's inputs below this tick */
    uint32_t  ack_cap;
    rb_reasm  re[RB_REASM];       /* big inputs: pieces received so far */
} rb_seat;

struct rb_session {
    rb_config    cfg;
    rb_callbacks cb;
    uint64_t     hist;            /* power of two */
    uint64_t     frontier;        /* next new tick */
    uint64_t     pos;             /* next tick the engine simulates (< frontier while re-simulating) */
    uint64_t     rewind_req;      /* earliest tick whose inputs changed after it was simulated */
    rb_seat*     seats;
    uint32_t     seat_cap;
    /* local input scheduling */
    uint64_t     sched_next;      /* next tick a captured input goes to */
    uint64_t     cap_ahead;       /* captures for new ticks not simulated yet (an engine captures a frame's ticks at once) */
    uint8_t*     last_capture;
    uint32_t     delay;
    double       delay_changed_ms;
    /* per tick */
    uint32_t*    sim_gen;
    uint64_t*    sim_tick;
    uint64_t*    lh_tick; uint64_t* lh_hash; uint32_t* lh_gen;   /* local hashes */
    uint64_t*    hh_tick; uint64_t* hh_hash;                      /* host hashes (client) */
    uint64_t     newest_host_hash;
    uint64_t     settle_next;     /* next tick to settle (hash send / compare) */
    uint64_t     sent_hash[RB_HASH_SEND]; uint64_t sent_hash_v[RB_HASH_SEND]; uint32_t sent_n; int hash_dirty;
    /* time */
    double       now_ms;
    double       next_ping_ms;
    double       rtt, jitter; int rtt_known;
    double       est_tick, est_ms; int est_known;
    double       offset_s;        /* smoothed frontier - host estimate */
    uint32_t     frame_no;
    /* corrections */
    int          synchronized;
    uint64_t     corr_pending;    /* client: a correction arrived for this tick (RB_NONE: none) */
    uint64_t     corr_applied;    /* client: newest applied */
    int          mismatch_open;   /* client: a mismatch is waiting for a correction */
    int          open_why;        /* client: RB_WHY_ of that */
    int          roster_known;    /* client: the host has said who sits where */
    uint32_t     who_told;        /* client: who_sits as the host had it when it made its newest hashes, 0: it doesn't say */
    double       who_since;       /* since when it is another here (ms, 0: it isn't) */
    uint16_t     forced_told, forced_heard;   /* client: FORCED messages the host had sent when it made its newest hashes, and those that have come */
    double       corr_req_ms;
    uint64_t     last_corr_tick;  /* host: last correction recorded */
    uint64_t     conf_seen; uint32_t conf_still;   /* client: the confirmed tick last frame, frames it hasn't moved while stalled */
    int          corr_due;        /* host: a client asked or someone joined */
    /* stats */
    rb_stats     st;
    rb_desync    desync[RB_MAX_DESYNC];
    uint32_t     desync_n;
    uint64_t     dg_in, dg_out, rel_in, rel_out, stored;   /* traffic counters (debug json) */
    uint8_t*     scratch;         /* packet building */
    uint32_t     scratch_cap;
};

/* ------------------------------------------------------------------ helpers */

static void put16(uint8_t* p, uint32_t v) { p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); }
static void put32(uint8_t* p, uint32_t v) { for (int i = 0; i < 4; i++) p[i] = (uint8_t)(v >> (8 * i)); }
static void put64(uint8_t* p, uint64_t v) { for (int i = 0; i < 8; i++) p[i] = (uint8_t)(v >> (8 * i)); }
static uint32_t get16(const uint8_t* p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8); }
static uint32_t get32(const uint8_t* p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }
static uint64_t get64(const uint8_t* p) { return (uint64_t)get32(p) | ((uint64_t)get32(p + 4) << 32); }

/* a 32-bit wire tick back to 64 bits, nearest to `near` */
static uint64_t ext_tick(uint64_t near, uint32_t low)
{
    uint64_t t = (near & ~(uint64_t)0xFFFFFFFFu) | low;
    if (t > near + 0x80000000ull && t >= 0x100000000ull) t -= 0x100000000ull;
    else if (t + 0x80000000ull < near) t += 0x100000000ull;
    return t;
}

static uint64_t u64min(uint64_t a, uint64_t b) { return a < b ? a : b; }
static uint64_t u64max(uint64_t a, uint64_t b) { return a > b ? a : b; }

static void ask_for(rb_session* s, int why) { s->st.why[why] += !s->mismatch_open || s->open_why != why; s->mismatch_open = 1; s->open_why = why; s->corr_req_ms = -1e9; }
static int is_local(const rb_session* s, uint32_t slot)
{
    return s->cfg.role != RB_ROLE_OFFLINE ? (slot >= s->cfg.local_slot && slot < s->cfg.local_slot + s->cfg.local_seats)
                                          : slot < s->cfg.local_seats;
}

static uint8_t* scratch(rb_session* s, uint32_t n)
{
    if (n > s->scratch_cap) {
        uint8_t* p = realloc(s->scratch, n);
        if (!p) return NULL;
        s->scratch = p;
        s->scratch_cap = n;
    }
    return s->scratch;
}

static int seat_alloc(rb_session* s, rb_seat* e)
{
    uint64_t h = s->hist, b = s->cfg.input_bytes;
    e->in = calloc(h, b); e->used = calloc(h, b);
    e->in_tick = malloc(h * sizeof *e->in_tick); e->used_tick = malloc(h * sizeof *e->used_tick);
    e->used_flags = calloc(h, sizeof *e->used_flags);
    if (!e->in || !e->used || !e->in_tick || !e->used_tick || !e->used_flags) return 0;
    for (uint64_t i = 0; i < h; i++) e->in_tick[i] = e->used_tick[i] = RB_NEVER;
    e->leave = RB_NEVER;
    return 1;
}

static void seat_free(rb_seat* e)
{
    for (int i = 0; i < RB_REASM; i++) { free(e->re[i].buf); free(e->re[i].got); }
    free(e->in); free(e->used); free(e->in_tick); free(e->used_tick); free(e->used_flags); free(e->ack);
    memset(e, 0, sizeof *e);
}

/* grows the seat table to hold `slot` */
static rb_seat* seat_get(rb_session* s, uint32_t slot)
{
    if (slot >= s->seat_cap) {
        uint32_t cap = s->seat_cap ? s->seat_cap : 8;
        while (cap <= slot) cap *= 2;
        rb_seat* n = realloc(s->seats, (size_t)cap * sizeof *n);
        if (!n) return NULL;
        memset(n + s->seat_cap, 0, (size_t)(cap - s->seat_cap) * sizeof *n);
        for (uint32_t i = s->seat_cap; i < cap; i++) if (!seat_alloc(s, &n[i])) { s->seats = n; return NULL; }
        s->seats = n;
        s->seat_cap = cap;
    }
    return &s->seats[slot];
}

static uint64_t* seat_ack(rb_session* s, rb_seat* e, uint32_t client)
{
    if (client >= e->ack_cap) {
        uint32_t cap = e->ack_cap ? e->ack_cap : 8;
        while (cap <= client) cap *= 2;
        uint64_t* n = realloc(e->ack, (size_t)cap * sizeof *n);
        if (!n) return NULL;
        for (uint32_t i = e->ack_cap; i < cap; i++) n[i] = 0;
        e->ack = n;
        e->ack_cap = cap;
    }
    (void)s;
    return &e->ack[client];
}

static int seat_active(const rb_seat* e, uint64_t t) { return e->present && t >= e->join && t < e->leave; }


static void request_rewind(rb_session* s, uint64_t t)
{
    /* the host's own state stands at the newest correction, with every input before it: what is told of those ticks later must not lead back behind it,
       to this machine's own saved tick, which is what the correction healed */
    if (s->corr_applied != RB_NONE && t < s->corr_applied) t = s->corr_applied;
    if (t < s->frontier && t < s->rewind_req) s->rewind_req = t;
}

/* stores a confirmed input; returns 1 when it was new */
static int store_input(rb_session* s, rb_seat* e, uint64_t t, const uint8_t* bytes, int overwrite)
{
    uint64_t h = s->hist, b = s->cfg.input_bytes, i = t & (h - 1);
    if (t + h <= s->frontier) return 0;   /* older than the history */
    if (e->in_tick[i] == t && !overwrite) return 0;
    if (e->in_tick[i] == t && memcmp(e->in + i * b, bytes, b) == 0) return 0;
    s->stored++;
    memcpy(e->in + i * b, bytes, b);
    e->in_tick[i] = t;
    /* simulated with something else: re-simulate from here */
    if (t < s->frontier && e->used_tick[i] == t && memcmp(e->used + i * b, bytes, b) != 0) request_rewind(s, t);
    while (e->in_tick[e->next & (h - 1)] == e->next) e->next++;
    return 1;
}

/* Host: this input is for a tick it can't re-simulate any more (several ticks ran in one frame since), and it had guessed another one. Taken in, it would
   stand beside a state made without it: its owner simulates with it, the host never did, and the two differ until a correction. So it isn't, and
   rb_frame_plan closes the tick with what the host used and tells the owner. */
static int too_late(const rb_session* s, const rb_seat* e, uint64_t t, const uint8_t* bytes)
{
    uint64_t k = t & (s->hist - 1), b = s->cfg.input_bytes;
    return s->cfg.role == RB_ROLE_HOST && t + s->cfg.window < s->frontier && (e->used_tick[k] != t || memcmp(e->used + k * b, bytes, b) != 0);
}

static uint64_t confirmed_next(const rb_session* s)
{
    uint64_t c = RB_NEVER;
    for (uint32_t i = 0; i < s->seat_cap; i++) {
        const rb_seat* e = &s->seats[i];
        if (!e->present) continue;
        uint64_t n = u64max(e->next, e->join);
        if (n >= e->leave) continue;
        c = u64min(c, n);
    }
    return c == RB_NEVER ? u64max(s->frontier, s->sched_next) : c;
}

/* ------------------------------------------------------------------ create / destroy */

rb_session* rb_create(const rb_config* cfg, const rb_callbacks* cb)
{
    rb_session* s = calloc(1, sizeof *s);
    if (!s) return NULL;
    s->cfg = *cfg;
    if (cb) s->cb = *cb;
    rb_config* c = &s->cfg;
    if (!c->input_bytes) c->input_bytes = 128;
    if (!c->local_seats) c->local_seats = 1;
    if (!c->seats) c->seats = 8;
    if (!c->window) c->window = 8;
    if (!c->max_input_delay) c->max_input_delay = 8;
    if (c->min_input_delay > c->max_input_delay) c->min_input_delay = c->max_input_delay;
    if (!(c->tick_rate > 0)) c->tick_rate = 60;
    if (!c->datagram_max) c->datagram_max = 1000;
    uint64_t need = 4ull * (c->window + c->max_input_delay) + 128, h = 256;
    while (h < need) h *= 2;
    s->hist = h;
    s->sim_gen = calloc(h, sizeof *s->sim_gen);
    s->sim_tick = malloc(h * sizeof *s->sim_tick);
    s->lh_tick = malloc(h * sizeof *s->lh_tick); s->lh_hash = calloc(h, sizeof *s->lh_hash); s->lh_gen = calloc(h, sizeof *s->lh_gen);
    s->hh_tick = malloc(h * sizeof *s->hh_tick); s->hh_hash = calloc(h, sizeof *s->hh_hash);
    s->last_capture = calloc(1, c->input_bytes);
    if (!s->sim_gen || !s->sim_tick || !s->lh_tick || !s->lh_hash || !s->lh_gen || !s->hh_tick || !s->hh_hash || !s->last_capture) { rb_destroy(s); return NULL; }
    for (uint64_t i = 0; i < h; i++) s->sim_tick[i] = s->lh_tick[i] = s->hh_tick[i] = RB_NEVER;
    if (!seat_get(s, c->seats - 1)) { rb_destroy(s); return NULL; }
    s->rewind_req = RB_NEVER;
    s->corr_pending = RB_NONE;
    s->corr_applied = RB_NONE;
    s->newest_host_hash = 0;
    s->delay = c->input_delay >= 0 ? (uint32_t)c->input_delay : (c->min_input_delay > 2 ? c->min_input_delay : 2);
    if (s->delay > c->max_input_delay && c->input_delay < 0) s->delay = c->max_input_delay;
    s->delay_changed_ms = -1e9;
    s->st.dilation = 1.0;
    /* this machine's seats are present from tick 0 (offline / host); a client learns its join tick from the roster */
    if (c->role != RB_ROLE_CLIENT)
        for (uint32_t k = 0; k < c->local_seats; k++) { rb_seat* e = seat_get(s, c->local_slot + k); if (e) { e->present = 1; e->join = 0; } }
    s->synchronized = c->role != RB_ROLE_CLIENT;
    return s;
}

void rb_destroy(rb_session* s)
{
    if (!s) return;
    for (uint32_t i = 0; i < s->seat_cap; i++) seat_free(&s->seats[i]);
    free(s->seats);
    free(s->sim_gen); free(s->sim_tick);
    free(s->lh_tick); free(s->lh_hash); free(s->lh_gen);
    free(s->hh_tick); free(s->hh_hash);
    free(s->last_capture); free(s->scratch);
    free(s);
}

/* ------------------------------------------------------------------ roster */

/* who sits where since when, as one number: the same on the host and on a client that has heard of all of it */
static uint32_t who_sits(const rb_session* s)
{
    uint64_t h = 1469598103934665603ull;
    for (uint32_t i = 0; i < s->seat_cap; i++) {
        const rb_seat* e = &s->seats[i];
        if (!e->present && e->leave == RB_NEVER) continue;
        const uint64_t v[3] = { i, e->join, e->leave };
        for (int k = 0; k < 3; k++) { h ^= v[k]; h *= 1099511628211ull; h ^= h >> 29; }
    }
    uint32_t r = (uint32_t)(h ^ h >> 32);
    return r ? r : 1;
}

static void send_roster(rb_session* s, int32_t to, int only, uint32_t slot)
{
    uint32_t n = 0;
    for (uint32_t i = 0; i < s->seat_cap; i++) if ((only ? i == slot : s->seats[i].present || s->seats[i].leave != RB_NEVER)) n++;
    /* 20 bytes a seat: several messages when the roster is long */
    uint32_t per = 48, i = 0;
    while (n) {
        uint32_t k = n < per ? n : per;
        uint8_t* p = scratch(s, 4 + k * 20);
        if (!p) return;
        p[0] = PK_ROSTER; p[1] = 0; put16(p + 2, k);
        uint32_t w = 0;
        for (; i < s->seat_cap && w < k; i++) {
            rb_seat* e = &s->seats[i];
            if (!(only ? i == slot : e->present || e->leave != RB_NEVER)) continue;
            uint8_t* q = p + 4 + w * 20;
            put16(q, i); put16(q + 2, e->present ? 1u : 0u); put64(q + 4, e->join); put64(q + 12, e->leave);
            w++;
        }
        if (s->cb.send_reliable) s->cb.send_reliable(s->cb.user, to, p, 4 + w * 20);
        n -= k;
    }
}

uint64_t rb_host_seat_join(rb_session* s, uint32_t slot)
{
    rb_seat* e = seat_get(s, slot);
    if (!e || s->cfg.role != RB_ROLE_HOST) return RB_NONE;
    uint64_t t = s->frontier + 1;
    /* Somebody sat here until a moment ago, and their inputs reach a little into the future (up to e->leave). The others have those already and would take them for
       the new one's: so the new one begins where the old one ends. */
    if (e->leave != RB_NEVER && e->leave > t) t = e->leave;
    e->present = 1;
    e->join = t;
    e->leave = RB_NEVER;
    e->next = t;
    e->forced = 0;
    for (uint64_t i = 0; i < s->hist; i++) e->in_tick[i] = e->used_tick[i] = RB_NEVER;
    for (uint32_t c = 0; c < s->seat_cap; c++) { uint64_t* a = seat_ack(s, &s->seats[c], slot); if (a) *a = 0; }
    send_roster(s, (int32_t)slot, 0, 0);   /* first: the newcomer begins with the first roster it gets, and that has to be the whole one */
    send_roster(s, -1, 1, slot);
    s->corr_due = 1;   /* the new client starts from a correction */
    s->st.why[RB_WHY_JOINED]++;
    return t;
}

uint64_t rb_host_seat_leave(rb_session* s, uint32_t slot)
{
    if (slot >= s->seat_cap || s->cfg.role != RB_ROLE_HOST) return RB_NONE;
    rb_seat* e = &s->seats[slot];
    if (!e->present || e->leave != RB_NEVER) return RB_NONE;
    /* its inputs end where they're known: nobody waits for ticks that will never come */
    uint64_t t = u64max(e->next, e->join);
    e->leave = t;   /* stays in the roster: its ticks before `t` keep their inputs */
    request_rewind(s, t);
    send_roster(s, -1, 1, slot);
    return t;
}

void rb_client_set_local(rb_session* s, uint32_t slot, uint32_t seats)
{
    s->cfg.local_slot = slot;
    s->cfg.local_seats = seats ? seats : 1;
    seat_get(s, slot + s->cfg.local_seats - 1);
    s->synchronized = 0;
    s->corr_pending = RB_NONE;
}

/* ------------------------------------------------------------------ sending */

/* inputs bigger than a datagram: each unacknowledged tick in pieces (a few ticks a frame, oldest first) */
#define RB_FRAG_HEAD 14
static void send_frags(rb_session* s, uint32_t to, uint32_t seat, uint64_t lo, uint64_t hi)
{
    uint32_t b = s->cfg.input_bytes, piece = s->cfg.datagram_max - RB_FRAG_HEAD, count = (b + piece - 1) / piece;
    uint8_t* p = malloc(s->cfg.datagram_max);
    if (!p) return;
    rb_seat* e = &s->seats[seat];
    for (uint64_t t = lo; t < hi && t < lo + 8; t++) {
        uint64_t k = t & (s->hist - 1);
        if (e->in_tick[k] != t) continue;
        for (uint32_t i = 0; i < count; i++) {
            uint32_t n = i + 1 < count ? piece : b - piece * i;
            p[0] = PK_FRAG; p[1] = 0; put16(p + 2, seat); put32(p + 4, (uint32_t)t); put16(p + 8, i); put16(p + 10, count); put16(p + 12, n);
            memcpy(p + RB_FRAG_HEAD, e->in + k * b + (size_t)piece * i, n);
            if (s->cb.send) s->cb.send(s->cb.user, to, p, RB_FRAG_HEAD + n);
        }
    }
    free(p);
}

/* One frame's inputs for `to`: every tick it hasn't acknowledged, in as many datagrams as that takes. One was not enough:
   with the 128-byte raw record six ticks fill it, so past a round trip of six ticks (100 ms) a seat's inputs arrived
   slower than they were made, and the seats after it in the packet never went at all. At most RB_INPUT_PACKETS a frame;
   the seat that goes first changes every frame, so what a frame leaves out goes in the next one. */
#define RB_INPUT_PACKETS 8
static void send_inputs_to(rb_session* s, uint32_t to)
{
    uint32_t b = s->cfg.input_bytes, max = s->cfg.datagram_max;
    int frag = b + 8 + 6 > max;   /* an input doesn't fit a datagram: blocks go as FRAG pieces */
    uint32_t nack = s->seat_cap;
    uint32_t head = 4 + nack * 4 + 2;
    if (head + 8 > max) { head = 6; nack = 0; }   /* more seats than one packet holds acks for (TODO: split the ack vector) */
    uint8_t* p = scratch(s, max > head ? max : head);
    if (!p) return;
    p[0] = PK_INPUTS; p[1] = 0; put16(p + 2, nack);
    for (uint32_t i = 0; i < nack; i++) put32(p + 4 + i * 4, (uint32_t)u64max(s->seats[i].next, s->seats[i].join));
    uint32_t o = head, blocks = 0, packets = 1;
    for (uint32_t k0 = 0; k0 < s->seat_cap && packets <= RB_INPUT_PACKETS; k0++) {
        uint32_t i = (k0 + s->frame_no) % s->seat_cap;
        rb_seat* e = &s->seats[i];
        if (!e->present && e->leave == RB_NEVER) continue;
        uint64_t lo, hi = e->next;
        if (s->cfg.role == RB_ROLE_CLIENT) {
            if (!is_local(s, i)) continue;
            lo = e->host_ack;
        } else {
            if (i == to) continue;   /* the owner has its own (forced inputs go reliably) */
            uint64_t* a = seat_ack(s, e, to);
            lo = a ? *a : 0;
        }
        lo = u64max(lo, e->join);
        if (hi > e->leave) hi = e->leave;
        if (lo >= hi) continue;
        if (lo + s->hist <= s->frontier) {
            /* the receiver needs ticks the history no longer holds: it can't catch up from inputs; a correction (sent to
               everyone, throttled) puts it back on the host's state */
            lo = s->frontier - s->hist + 1;
            if (s->cfg.role == RB_ROLE_HOST && s->frontier > s->last_corr_tick + 30) { s->st.why[RB_WHY_GONE] += !s->corr_due; s->corr_due = 1; }
        }
        if (frag) { send_frags(s, to, i, lo, hi); continue; }
        /* oldest first: the receiver only moves on with contiguous ticks (a backlog after a join or a burst of loss
           drains over a few frames) */
        while (lo < hi) {
            uint32_t room = o + 8 < max ? (max - o - 8) / b : 0;
            if (!room) {
                /* full: it goes, and the next one starts (its acks went with the first) */
                put16(p + head - 2, blocks);
                s->dg_out++;
                if (s->cb.send) s->cb.send(s->cb.user, to, p, o);
                blocks = 0;
                if (++packets > RB_INPUT_PACKETS) return;
                put16(p + 2, 0);
                head = 6;
                o = head;
                continue;
            }
            uint64_t n = u64min(hi - lo, room);
            put16(p + o, i); put32(p + o + 2, (uint32_t)lo); put16(p + o + 6, (uint32_t)n);
            o += 8;
            for (uint64_t t = lo; t < lo + n; t++) {
                uint64_t k = t & (s->hist - 1);
                if (e->in_tick[k] == t) memcpy(p + o, e->in + k * b, b); else memset(p + o, 0, b);
                o += b;
            }
            lo += n;
            blocks++;
        }
    }
    put16(p + head - 2, blocks);
    s->dg_out++;
    if (s->cb.send) s->cb.send(s->cb.user, to, p, o);
}

static void send_hashes(rb_session* s)
{
    if (!s->sent_n || !s->hash_dirty) return;
    uint8_t p[4 + RB_HASH_SEND * 12 + 4];
    put32(p + 4 + s->sent_n * 12, who_sits(s));
    p[0] = PK_HASHES; p[1] = (uint8_t)s->sent_n;
    for (uint32_t i = 0; i < s->sent_n; i++) {
        put32(p + 4 + i * 12, (uint32_t)s->sent_hash[i]);
        put32(p + 8 + i * 12, (uint32_t)s->sent_hash_v[i]);
        put32(p + 12 + i * 12, (uint32_t)(s->sent_hash_v[i] >> 32));
    }
    for (uint32_t c = 0; c < s->seat_cap; c++)
        if (s->seats[c].present && s->seats[c].leave == RB_NEVER && !is_local(s, c) && s->cb.send) {
            /* these hashes were made with the inputs the host has forced on this seat so far; its owner may not have heard of all of them yet */
            put16(p + 2, s->seats[c].forced);
            s->cb.send(s->cb.user, c, p, 4 + s->sent_n * 12 + 4);
        }
    s->hash_dirty = 0;
}

/* ------------------------------------------------------------------ receiving */

static void add_desync(rb_session* s, uint64_t tick, uint64_t local, uint64_t remote, uint32_t slot)
{
    if (s->desync_n == RB_MAX_DESYNC) { memmove(s->desync, s->desync + 1, sizeof s->desync[0] * (RB_MAX_DESYNC - 1)); s->desync_n--; }
    rb_desync* d = &s->desync[s->desync_n++];
    memset(d, 0, sizeof *d);
    d->tick = tick; d->local_hash = local; d->remote_hash = remote; d->slot = slot;
}

void rb_receive(rb_session* s, uint32_t slot, const void* bytes, uint32_t len)
{
    const uint8_t* p = bytes;
    if (len < 4) return;
    s->dg_in++;
    uint64_t near = s->frontier;
    switch (p[0]) {
    case PK_INPUTS: {
        uint32_t nack = get16(p + 2), b = s->cfg.input_bytes;
        if (4 + (uint64_t)nack * 4 + 2 > len) return;
        for (uint32_t i = 0; i < nack; i++) {
            uint64_t a = ext_tick(near, get32(p + 4 + i * 4));
            rb_seat* e = i < s->seat_cap ? &s->seats[i] : NULL;
            if (!e) break;
            if (s->cfg.role == RB_ROLE_HOST) { uint64_t* x = seat_ack(s, e, slot); if (x && a > *x) *x = a; }
            else if (is_local(s, i) && a > e->host_ack) e->host_ack = a;
        }
        uint32_t o = 4 + nack * 4, blocks = get16(p + o);
        o += 2;
        for (uint32_t k = 0; k < blocks; k++) {
            if (o + 8 > len) return;
            uint32_t seat = get16(p + o), n = get16(p + o + 6);
            uint64_t first = ext_tick(near, get32(p + o + 2));
            o += 8;
            if ((uint64_t)o + (uint64_t)n * b > len) return;
            /* host: only the sender's own seats; client: anything but our own seats (the host's forced ones come reliably) */
            int ok = s->cfg.role == RB_ROLE_HOST ? seat == slot : !is_local(s, seat);
            rb_seat* e = ok ? seat_get(s, seat) : NULL;
            if (e && s->cfg.role == RB_ROLE_HOST && !e->present) e = NULL;
            for (uint32_t i = 0; e && i < n; i++) {
                uint64_t t = first + i;
                if (t < e->next && s->cfg.role == RB_ROLE_HOST) continue;   /* known (or forced): the host's word stands */
                if (t < e->join || t >= e->leave) continue;
                if (!too_late(s, e, t, p + o + (size_t)i * b)) store_input(s, e, t, p + o + (size_t)i * b, 0);
            }
            o += n * b;
        }
        break;
    }
    case PK_FRAG: {
        if (len < RB_FRAG_HEAD) return;
        uint32_t seat = get16(p + 2), idx = get16(p + 8), count = get16(p + 10), n = get16(p + 12), b = s->cfg.input_bytes;
        uint32_t piece = s->cfg.datagram_max - RB_FRAG_HEAD;
        uint64_t t = ext_tick(near, get32(p + 4));
        if (RB_FRAG_HEAD + n > len || !count || idx >= count || (size_t)piece * idx + n > b) return;
        int ok = s->cfg.role == RB_ROLE_HOST ? seat == slot : !is_local(s, seat);
        rb_seat* e = ok ? seat_get(s, seat) : NULL;
        if (!e || (s->cfg.role == RB_ROLE_HOST && !e->present) || t < e->join || t >= e->leave || t < e->next) return;
        if (e->in_tick[t & (s->hist - 1)] == t) return;
        rb_reasm* r = NULL;
        for (int i = 0; i < RB_REASM && !r; i++) if (e->re[i].buf && e->re[i].tick == t) r = &e->re[i];
        if (!r) {   /* a new tick: take a free slot, else the oldest */
            for (int i = 0; i < RB_REASM && !r; i++) if (!e->re[i].buf) r = &e->re[i];
            if (!r) { r = &e->re[0]; for (int i = 1; i < RB_REASM; i++) if (e->re[i].tick < r->tick) r = &e->re[i]; }
            if (!r->buf) r->buf = malloc(b);
            uint8_t* g = realloc(r->got, count);
            if (g) r->got = g;
            if (!r->buf || !g) return;
            memset(r->got, 0, count);
            r->tick = t; r->have = 0; r->count = count;
        }
        if (count != r->count || r->got[idx]) return;
        memcpy(r->buf + (size_t)piece * idx, p + RB_FRAG_HEAD, n);
        r->got[idx] = 1;
        if (++r->have == r->count) { if (!too_late(s, e, t, r->buf)) store_input(s, e, t, r->buf, 0); r->tick = RB_NEVER; free(r->buf); r->buf = NULL; }
        break;
    }
    case PK_PING:
        if (s->cfg.role == RB_ROLE_HOST && len >= 8) {
            uint8_t q[12];
            q[0] = PK_PONG; q[1] = 0; q[2] = q[3] = 0;
            memcpy(q + 4, p + 4, 4);
            put32(q + 8, (uint32_t)s->frontier);
            if (s->cb.send) s->cb.send(s->cb.user, slot, q, sizeof q);
        }
        break;
    case PK_PONG:
        if (s->cfg.role == RB_ROLE_CLIENT && len >= 12) {
            uint32_t sent = get32(p + 4), nowlo = (uint32_t)(uint64_t)s->now_ms;
            double rtt = (double)(uint32_t)(nowlo - sent);
            if (rtt > 10000) break;
            if (!s->rtt_known) { s->rtt = rtt; s->jitter = rtt * 0.1; s->rtt_known = 1; }
            else { s->jitter += 0.125 * (fabs(rtt - s->rtt) - s->jitter); s->rtt += 0.125 * (rtt - s->rtt); }
            double tick_ms = 1000.0 / s->cfg.tick_rate;
            double sample = (double)ext_tick(near, get32(p + 8)) + 0.5 + (rtt * 0.5) / tick_ms;
            if (!s->est_known) { s->est_tick = sample; s->est_ms = s->now_ms; s->est_known = 1; }
            else {
                double cur = s->est_tick + (s->now_ms - s->est_ms) / tick_ms;
                double d = sample - cur;
                s->est_tick = fabs(d) > 30 ? sample : cur + 0.1 * d;
                s->est_ms = s->now_ms;
            }
        }
        break;
    case PK_HASHES:
        if (s->cfg.role == RB_ROLE_CLIENT) {
            uint32_t n = p[1];
            if (4 + n * 12 > len) return;
            if ((int16_t)(uint16_t)(get16(p + 2) - s->forced_told) > 0) s->forced_told = (uint16_t)get16(p + 2);
            s->who_told = 4 + n * 12 + 4 <= len ? get32(p + 4 + n * 12) : 0;
            for (uint32_t i = 0; i < n; i++) {
                uint64_t t = ext_tick(near, get32(p + 4 + i * 12));
                uint64_t h = (uint64_t)get32(p + 8 + i * 12) | ((uint64_t)get32(p + 12 + i * 12) << 32);
                uint64_t k = t & (s->hist - 1);
                s->hh_tick[k] = t; s->hh_hash[k] = h;
                if (t > s->newest_host_hash) s->newest_host_hash = t;
            }
        }
        break;
    default: break;
    }
}

void rb_receive_reliable(rb_session* s, uint32_t slot, const void* bytes, uint32_t len)
{
    const uint8_t* p = bytes;
    if (len < 4) return;
    s->rel_in++;
    switch (p[0]) {
    case PK_ROSTER: {
        if (s->cfg.role != RB_ROLE_CLIENT) return;
        uint32_t n = get16(p + 2);
        if (4 + n * 20 > len) return;
        s->roster_known = 1;
        for (uint32_t i = 0; i < n; i++) {
            const uint8_t* q = p + 4 + i * 20;
            uint32_t seat = get16(q);
            rb_seat* e = seat_get(s, seat);
            if (!e) continue;
            int present = get16(q + 2) & 1;
            uint64_t join = get64(q + 4), leave = get64(q + 12);
            int changed = e->present != present || e->join != join || e->leave != leave;
            if (!changed) continue;
            uint64_t from = u64min(e->present ? e->join : RB_NEVER, join);
            if (e->leave != leave) from = u64min(from, u64min(e->leave, leave));
            if (e->join != join || !e->present) {
                /* a new occupant: its inputs start over */
                for (uint64_t k = 0; k < s->hist; k++) if (e->in_tick[k] != RB_NEVER && e->in_tick[k] < join) e->in_tick[k] = RB_NEVER;
                e->next = join;
                if (is_local(s, seat)) { s->sched_next = u64max(s->sched_next, join); e->host_ack = join; }
            }
            e->present = present || leave != RB_NEVER;   /* a seat that left stays known (inactive past leave) */
            e->join = join; e->leave = leave;
            while (e->in_tick[e->next & (s->hist - 1)] == e->next) e->next++;
            request_rewind(s, from);
        }
        break;
    }
    case PK_CORRECT:
        if (s->cfg.role == RB_ROLE_HOST) {
            const int why = len >= 12 && p[1] < RB_WHY_COUNT ? p[1] : RB_WHY_UNSAID;
            s->corr_due = 1;
            s->st.why[why]++;
            if (why == RB_WHY_DIFFERS) s->st.why_tick = get64(p + 4);
        }
        (void)slot;
        break;
    case PK_FORCED: {
        if (s->cfg.role != RB_ROLE_CLIENT || len < 14) return;
        uint32_t seat = get16(p + 2), n = get16(p + 12), b = s->cfg.input_bytes;
        uint64_t first = get64(p + 4);
        if (14 + (uint64_t)n * b > len) return;
        rb_seat* e = seat_get(s, seat);
        if (is_local(s, seat)) s->forced_heard++;
        for (uint32_t i = 0; e && i < n; i++) store_input(s, e, first + i, p + 14 + (size_t)i * b, 1);
        break;
    }
    default: break;
    }
}

/* ------------------------------------------------------------------ settling: hashes */

static int hash_valid(const rb_session* s, uint64_t t)
{
    uint64_t k = t & (s->hist - 1);
    return s->lh_tick[k] == t && s->sim_tick[k] == t && s->lh_gen[k] == s->sim_gen[k];
}

static void settle(rb_session* s)
{
    uint64_t conf = confirmed_next(s);
    /* (pos: a re-simulation spread over frames hasn't redone [pos, frontier) yet: those hashes are the old timeline's) */
    uint64_t limit = u64min(u64min(conf, u64min(s->frontier, s->pos)), s->rewind_req);
    if (s->settle_next + s->hist / 2 < s->frontier) s->settle_next = s->frontier - s->hist / 2;   /* hashes that never came */
    /* The host has closed ticks of ours whose inputs came too late, and its word on them (reliable, so perhaps sent again) is still
       on its way, while its hashes (datagrams) are here already. Until then our own inputs stand in those ticks: nothing to compare. */
    if (s->cfg.role == RB_ROLE_CLIENT && (int16_t)(uint16_t)(s->forced_told - s->forced_heard) > 0) return;
    /* The same with who came and went: the host's word on it is reliable and may be late, its hashes know of it already. (Two seconds at most: should the
       two never agree, a real difference must still be seen.) */
    if (s->cfg.role == RB_ROLE_CLIENT) {
        if (!s->who_told || s->who_told == who_sits(s)) s->who_since = 0;
        else if (s->who_since <= 0) { s->who_since = s->now_ms > 0 ? s->now_ms : 1; return; }
        else if (s->now_ms - s->who_since < 2000.0) return;
    }
    while (s->settle_next < limit) {
        uint64_t t = s->settle_next, k = t & (s->hist - 1);
        if (!hash_valid(s, t)) {
            if (t + s->hist / 4 < s->frontier) { s->settle_next++; continue; }   /* the engine didn't hash it */
            break;
        }
        if (s->cfg.role == RB_ROLE_HOST) {
            if (s->cfg.hash_interval && t % s->cfg.hash_interval == 0) {
                if (s->sent_n == RB_HASH_SEND) { memmove(s->sent_hash, s->sent_hash + 1, sizeof s->sent_hash[0] * (RB_HASH_SEND - 1));
                                                  memmove(s->sent_hash_v, s->sent_hash_v + 1, sizeof s->sent_hash_v[0] * (RB_HASH_SEND - 1)); s->sent_n--; }
                s->sent_hash[s->sent_n] = t; s->sent_hash_v[s->sent_n] = s->lh_hash[k]; s->sent_n++;
                s->hash_dirty = 1;
            }
        } else if (s->cfg.role == RB_ROLE_CLIENT) {
            if (s->hh_tick[k] != t) {
                /* the host's hash may still be on its way; skip it once newer ones have come */
                if (s->newest_host_hash > t + 32 || !s->cfg.hash_interval || t % s->cfg.hash_interval) { s->settle_next++; continue; }
                break;
            }
            if (!s->mismatch_open) {
                s->st.hash_checks++;
                if (s->hh_hash[k] != s->lh_hash[k]) {
                    s->st.hash_mismatches++;
                    add_desync(s, t, s->lh_hash[k], s->hh_hash[k], 0);
                    s->st.why_tick = t;
                    ask_for(s, RB_WHY_DIFFERS);
                } else if (s->corr_applied != RB_NONE && t >= s->corr_applied) {
                    for (uint32_t i = 0; i < s->desync_n; i++) s->desync[i].healed = 1;
                }
            }
        }
        s->settle_next++;
    }
}

/* ------------------------------------------------------------------ the frame */

static void adapt_delay(rb_session* s, uint32_t rtt_ms, uint32_t jitter_ms)
{
    if (s->cfg.input_delay >= 0) { s->delay = (uint32_t)s->cfg.input_delay; return; }
    double tick_ms = 1000.0 / s->cfg.tick_rate;
    /* the remote inputs arrive half a round trip late (a client's other clients' a whole one, through the host) */
    double one_way = s->cfg.role == RB_ROLE_CLIENT ? rtt_ms : rtt_ms * 0.5;
    double want = ceil((one_way + 2.0 * jitter_ms) / tick_ms * 0.5);   /* half of it hidden by delay, half predicted */
    uint32_t w = (uint32_t)(want < 0 ? 0 : want);
    if (w < s->cfg.min_input_delay) w = s->cfg.min_input_delay;
    if (w > s->cfg.max_input_delay) w = s->cfg.max_input_delay;
    if (w != s->delay && s->now_ms - s->delay_changed_ms > 1000.0) {
        s->delay += w > s->delay ? 1 : (uint32_t)-1;
        s->delay_changed_ms = s->now_ms;
    }
}

void rb_frame_plan(rb_session* s, double now_ms, uint32_t due_ticks, rb_plan* out)
{
    memset(out, 0, sizeof *out);
    out->rewind_to = RB_NONE;
    s->now_ms = now_ms;
    s->frame_no++;
    s->cap_ahead = 0;   /* last frame's captures were consumed by its ticks */
    uint32_t window = s->cfg.window;

    if (s->cfg.role == RB_ROLE_CLIENT && now_ms >= s->next_ping_ms) {
        uint8_t q[8] = { PK_PING, 0, 0, 0 };
        put32(q + 4, (uint32_t)(uint64_t)now_ms);
        if (s->cb.send) s->cb.send(s->cb.user, 0, q, sizeof q);
        s->next_ping_ms = now_ms + (s->synchronized ? 100.0 : 50.0);
    }

    /* host: a seat further behind than the window gets the host's predictions as its inputs (one slow client never
       stalls the room); its owner learns them reliably and re-simulates */
    if (s->cfg.role == RB_ROLE_HOST && s->frontier > window) {
        uint64_t edge = s->frontier + 1 - window;
        for (uint32_t i = 0; i < s->seat_cap; i++) {
            rb_seat* e = &s->seats[i];
            if (!e->present || e->leave != RB_NEVER || is_local(s, i) || e->next >= edge || e->next < e->join) continue;
            uint64_t first = e->next, b = s->cfg.input_bytes;
            uint32_t n = (uint32_t)(edge - first);
            s->st.forced += n;
            uint8_t* tmp = malloc(b);
            for (uint64_t t = first; t < edge && tmp; t++) {
                uint64_t k = t & (s->hist - 1);
                if (e->used_tick[k] == t) memcpy(tmp, e->used + k * b, b); else rb_input(s, i, t, tmp);
                store_input(s, e, t, tmp, 1);
            }
            free(tmp);
            /* tell the owner, in messages that fit */
            uint32_t per = (uint32_t)((1000 - 14) / b);
            if (!per) per = 1;
            for (uint32_t o = 0; o < n; o += per) {
                uint32_t k = n - o < per ? n - o : per;
                uint8_t* p = scratch(s, 14 + k * (uint32_t)b);
                if (!p) break;
                p[0] = PK_FORCED; p[1] = 0; put16(p + 2, i); put64(p + 4, first + o); put16(p + 12, k);
                for (uint32_t j = 0; j < k; j++) { uint64_t t = first + o + j; memcpy(p + 14 + (size_t)j * b, e->in + (t & (s->hist - 1)) * b, b); }
                if (s->cb.send_reliable) { s->cb.send_reliable(s->cb.user, (int32_t)i, p, 14 + k * (uint32_t)b); e->forced++; }
            }
        }
    }

    if (s->cfg.role == RB_ROLE_CLIENT) adapt_delay(s, (uint32_t)s->rtt, (uint32_t)s->jitter);
    else if (s->cfg.role == RB_ROLE_HOST) adapt_delay(s, s->st.rtt_ms, s->st.jitter_ms);

    settle(s);

    /* corrections */
    if (s->cfg.role == RB_ROLE_CLIENT) {
        if (s->mismatch_open && now_ms - s->corr_req_ms > 1000.0) {
            uint8_t q[12] = { PK_CORRECT, (uint8_t)s->open_why, 0, 0 };
            put64(q + 4, s->open_why == RB_WHY_DIFFERS ? s->st.why_tick : s->settle_next);
            if (s->cb.send_reliable) s->cb.send_reliable(s->cb.user, 0, q, sizeof q);
            s->corr_req_ms = now_ms;
        }
        /* (not before the roster: a state without knowing who is there would go on with nobody in it) */
        if (s->corr_pending != RB_NONE && s->roster_known) {
            uint64_t c = s->corr_pending;
            s->corr_pending = RB_NONE;
            if (!s->synchronized || c + 4ull * window + 120 < s->frontier || c > s->frontier) {
                /* first sync, a correction too old to re-simulate in one frame, or from our future: jump there and let
                   time sync catch up */
                s->frontier = c;
                s->pos = c;
                s->sched_next = u64max(s->sched_next, c);
                s->synchronized = 1;
            }
            /* the corrected state already holds every input before c: nobody's earlier inputs are needed any more */
            for (uint32_t i = 0; i < s->seat_cap; i++) {
                rb_seat* e = &s->seats[i];
                if (e->next < c) e->next = c;
                while (e->in_tick[e->next & (s->hist - 1)] == e->next) e->next++;
            }
            out->rewind_to = c;
            out->apply_correction = 1;
            s->rewind_req = RB_NEVER;
            s->corr_applied = c;
            s->mismatch_open = 0;
            s->settle_next = c;
            s->st.corrections++;
        }
    } else if (s->cfg.role == RB_ROLE_HOST) {
        int periodic = s->cfg.correction_interval && s->frontier >= s->last_corr_tick + s->cfg.correction_interval;
        /* at most two a second: a correction is a whole saved tick through the snapshot pipeline, and back to back ones
           starve the link of the inputs the clients are waiting for (which makes them ask for more) */
        int may = s->last_corr_tick == 0 || s->frontier >= s->last_corr_tick + (uint64_t)((s->cfg.tick_rate > 0 ? s->cfg.tick_rate : 60) / 2);
        if ((s->corr_due && may) || periodic) {
            uint64_t c = u64min(confirmed_next(s), s->frontier);
            if (s->rewind_req < c) c = s->rewind_req;   /* a re-simulation is due anyway: the snapshot comes from its start */
            if (c + window < s->frontier) c = s->frontier - window;
            out->rewind_to = c;
            out->record_correction = 1;
            s->corr_due = 0;
            s->last_corr_tick = s->frontier;
        }
    }

    /* rewinds for inputs that changed */
    if (s->rewind_req < s->frontier) {
        uint64_t r = s->rewind_req;
        uint64_t oldest = s->frontier > window ? s->frontier - window : 0;
        if (r < oldest) {
            /* beyond the ring: re-simulate what we can, a correction heals the rest */
            r = oldest;
            if (s->cfg.role == RB_ROLE_CLIENT && !s->mismatch_open) ask_for(s, RB_WHY_LATE);
        }
        if (out->rewind_to == RB_NONE || r < out->rewind_to) {
            if (out->rewind_to == RB_NONE || !out->apply_correction) out->rewind_to = r;
        }
    }
    s->rewind_req = RB_NEVER;
    if (out->rewind_to != RB_NONE && out->rewind_to < s->frontier) {
        uint32_t depth = (uint32_t)(s->frontier - out->rewind_to);
        s->st.rollbacks++;
        s->st.resim_ticks += depth;
        s->st.last_depth = depth;
        if (depth > s->st.max_depth) s->st.max_depth = depth;
    }

    /* time sync (clients): run at the host's tick */
    if (s->cfg.role == RB_ROLE_CLIENT) {
        if (!s->synchronized) { out->stall = 1; out->tick_adjust = -(int32_t)due_ticks; }
        else if (s->est_known) {
            double est = rb_host_tick_estimate(s, now_ms);
            double off = (double)s->frontier - est;
            s->offset_s += 0.1 * (off - s->offset_s);
            if (fabs(off) > 20) s->offset_s = off;
            s->st.time_offset_ticks = s->offset_s;
            s->st.dilation = 1.0;
            if (s->offset_s < -2.0 * window && now_ms - s->corr_req_ms > 500.0) {
                /* hundreds of ticks behind (a rejoin, a long stall): a fresh correction from the host's present is cheaper
                   than re-simulating the gap; the client jumps to it when it lands */
                ask_for(s, RB_WHY_BEHIND);
                out->tick_adjust = 0;
            } else if (s->offset_s < -3 && due_ticks <= 1) {
                /* behind: one extra tick a frame, and only while this machine keeps up with the clock (due <= 1): extra
                   ticks on a machine that can't keep up only make its frames longer (further behind); a gap that grows
                   past 2 x the window is closed by a correction instead (above) */
                out->tick_adjust = 1;
                s->offset_s += 1;
            } else if (s->offset_s > 8) {   /* far ahead: hold */
                out->tick_adjust = -(int32_t)due_ticks;
                s->st.dilation = 0.0;
            } else if (s->offset_s > 1.0 && s->frame_no % 4 == 0 && due_ticks) {
                out->tick_adjust = -1; s->st.dilation = 0.75;
            } else if (s->offset_s < -1.0 && s->frame_no % 4 == 0) {
                out->tick_adjust = 1; s->st.dilation = 1.25;
            }
        }
    }

    /* never predict further than the window */
    uint64_t conf = confirmed_next(s);
    if (s->frontier >= conf + window && s->cfg.role != RB_ROLE_OFFLINE) {
        out->stall = 1;
        s->st.stalls++;
        /* a client stalled on inputs that don't come (the host can't relay them any more, or they're lost for good) asks
           for a correction after a second */
        if (s->cfg.role == RB_ROLE_CLIENT && s->synchronized) {
            if (conf == s->conf_seen) {
                if (++s->conf_still == 60 && !s->mismatch_open) ask_for(s, RB_WHY_SILENT);
            } else s->conf_still = 0;
        }
    } else s->conf_still = 0;
    s->conf_seen = conf;
}

void rb_flush(rb_session* s)
{
    if (s->cfg.role == RB_ROLE_CLIENT) { if (s->synchronized || s->seats[s->cfg.local_slot].present) send_inputs_to(s, 0); }
    else if (s->cfg.role == RB_ROLE_HOST) {
        for (uint32_t c = 0; c < s->seat_cap; c++) if (s->seats[c].present && s->seats[c].leave == RB_NEVER && !is_local(s, c)) send_inputs_to(s, c);
        send_hashes(s);
    }
}

void rb_rewound(rb_session* s, uint64_t tick)
{
    s->pos = tick;
    if (s->frontier < tick) s->frontier = tick;
}

/* ------------------------------------------------------------------ per tick */

void rb_capture(rb_session* s, const void* bytes, uint32_t len)
{
    uint32_t b = s->cfg.input_bytes;
    if (len > b) len = b;
    uint8_t* cur = scratch(s, b);
    if (!cur) return;
    memset(cur, 0, b);
    if (bytes && len) memcpy(cur, bytes, len);
    uint64_t target = s->frontier + s->cap_ahead + s->delay;
    s->cap_ahead++;
    /* A client that fell behind: the host will have closed this tick with its own guess (the last input again) before what is captured now gets
       there. Simulated here all the same, it would be taken back a round trip later, and this machine's own player would jump. So it goes to the first
       tick the host still takes it for, and the gap repeats the last input, which is what the host guesses there. */
    s->st.inputs++;
    if (s->cfg.role == RB_ROLE_CLIENT && s->synchronized && s->est_known) {
        double tick_ms = 1000.0 / s->cfg.tick_rate;
        double open = rb_host_tick_estimate(s, s->now_ms) + (s->rtt * 0.5 + 2.0 * s->jitter) / tick_ms + 2.0 - s->cfg.window;
        if (open > (double)target && open < (double)target + (double)s->hist / 4) {
            uint64_t to = (uint64_t)ceil(open);
            s->st.late_inputs++;
            s->st.late_ticks += to - target;
            target = to;
        }
    }
    if (target < s->sched_next) return;   /* the delay shrank: this tick's slot is taken already */
    for (uint32_t k = 0; k < s->cfg.local_seats; k++) {
        uint32_t slot = s->cfg.local_slot + k;
        rb_seat* e = seat_get(s, slot);
        if (!e || !e->present) continue;
        /* the delay grew (or we just joined): repeat the previous input over the gap */
        uint64_t from = u64max(s->sched_next, e->join);
        for (uint64_t t = from; t < target; t++) store_input(s, e, t, s->last_capture, 0);
        if (target >= e->join && target < e->leave) store_input(s, e, target, cur, 0);
    }
    memcpy(s->last_capture, cur, b);
    s->sched_next = target + 1;
}

uint32_t rb_input(rb_session* s, uint32_t slot, uint64_t tick, void* out)
{
    uint32_t b = s->cfg.input_bytes;
    if (slot >= s->seat_cap) { if (out) memset(out, 0, b); return 0; }
    rb_seat* e = &s->seats[slot];
    uint32_t flags = is_local(s, slot) ? RB_SLOT_LOCAL : 0;
    if (e->leave == tick && (e->present || e->leave != RB_NEVER)) flags |= RB_SLOT_LEFT;
    if (!seat_active(e, tick)) { if (out) memset(out, 0, b); return flags; }
    flags |= RB_SLOT_CONNECTED;
    if (tick == e->join) flags |= RB_SLOT_JOINED;
    uint64_t k = tick & (s->hist - 1);
    if (e->in_tick[k] == tick) { if (out) memcpy(out, e->in + k * b, b); return flags; }
    flags |= RB_SLOT_PREDICTED;
    if (!out) return flags;
    /* the newest known input before this tick */
    uint64_t last = e->next > e->join ? e->next - 1 : RB_NEVER;
    if (last != RB_NEVER && last > tick) {
        last = RB_NEVER;
        for (uint64_t t = tick; t > e->join && t + s->hist > tick + 1; t--) if (e->in_tick[(t - 1) & (s->hist - 1)] == t - 1) { last = t - 1; break; }
    }
    const uint8_t* src = NULL;
    if (last != RB_NEVER && e->in_tick[last & (s->hist - 1)] == last) src = e->in + (last & (s->hist - 1)) * b;
    uint8_t* zero = NULL;
    if (!src) { zero = calloc(1, b); src = zero; }
    if (s->cb.predict) s->cb.predict(s->cb.user, slot, tick, src, last == RB_NEVER ? tick - e->join : tick - last, out, b);
    else memcpy(out, src, b);
    free(zero);
    return flags;
}

void rb_simulated(rb_session* s, uint64_t tick, int resim)
{
    uint32_t b = s->cfg.input_bytes;
    uint64_t k = tick & (s->hist - 1);
    /* remember what this simulation used, to notice when the real inputs differ */
    for (uint32_t i = 0; i < s->seat_cap; i++) {
        rb_seat* e = &s->seats[i];
        if (!e->present && e->leave == RB_NEVER) continue;
        e->used_flags[k] = rb_input(s, i, tick, e->used + k * b);
        e->used_tick[k] = tick;
    }
    if (s->sim_tick[k] != tick) { s->sim_tick[k] = tick; s->sim_gen[k] = 0; }
    s->sim_gen[k]++;
    s->pos = tick + 1;
    if (!resim && tick + 1 > s->frontier) { s->frontier = tick + 1; if (s->cap_ahead) s->cap_ahead--; }
    if (resim) s->frontier = u64max(s->frontier, tick + 1);
}

uint32_t rb_sim_generation(rb_session* s, uint64_t tick)
{
    uint64_t k = tick & (s->hist - 1);
    return s->sim_tick[k] == tick ? s->sim_gen[k] : 0;
}

void rb_hash(rb_session* s, uint64_t tick, uint32_t gen, uint64_t hash)
{
    uint64_t k = tick & (s->hist - 1);
    if (s->sim_tick[k] != tick || s->sim_gen[k] != gen) return;   /* simulated again since */
    s->lh_tick[k] = tick; s->lh_gen[k] = gen; s->lh_hash[k] = hash;
}

/* ------------------------------------------------------------------ corrections */

void rb_correction_arrived(rb_session* s, uint64_t tick)
{
    if (s->cfg.role != RB_ROLE_CLIENT) return;
    s->corr_pending = tick;
}

void rb_correction_sent(rb_session* s, uint64_t tick)
{
    (void)tick;
    s->st.corrections++;
}

void rb_desync_detail(rb_session* s, uint64_t tick, const char* detail)
{
    for (uint32_t i = s->desync_n; i-- > 0;)
        if (s->desync[i].tick == tick || tick == RB_NONE) { snprintf(s->desync[i].detail, sizeof s->desync[i].detail, "%s", detail ? detail : ""); return; }
}

/* ------------------------------------------------------------------ queries */

void rb_set_now(rb_session* s, double now_ms) { s->now_ms = now_ms; }
int rb_hash_of(const rb_session* s, uint64_t tick, uint64_t* out)
{
    if (!hash_valid(s, tick)) return 0;
    *out = s->lh_hash[tick & (s->hist - 1)];
    return 1;
}
void rb_request_correction(rb_session* s)
{
    if (s->cfg.role == RB_ROLE_CLIENT) ask_for(s, RB_WHY_JOINED);
    else if (s->cfg.role == RB_ROLE_HOST) s->corr_due = 1;
}
uint64_t rb_tick(const rb_session* s) { return s->pos; }
uint64_t rb_frontier(const rb_session* s) { return s->frontier; }
void rb_set_tick(rb_session* s, uint64_t tick)
{
    s->pos = s->frontier = tick;
    s->sched_next = u64max(s->sched_next, tick);
    s->settle_next = tick;
    for (uint32_t i = 0; i < s->seat_cap; i++) {
        rb_seat* e = &s->seats[i];
        if (e->present && e->next < tick && e->join <= tick && is_local(s, i)) e->next = tick;
    }
}
uint64_t rb_confirmed_tick(const rb_session* s) { uint64_t c = confirmed_next(s); return c ? c - 1 : RB_NONE; }
uint32_t rb_input_bytes(const rb_session* s) { return s->cfg.input_bytes; }
uint32_t rb_seats(const rb_session* s)
{
    uint32_t n = 0;
    for (uint32_t i = 0; i < s->seat_cap; i++) if (s->seats[i].present || s->seats[i].leave != RB_NEVER) n = i + 1;
    return n;
}
uint32_t rb_window(const rb_session* s) { return s->cfg.window; }
uint64_t rb_history(const rb_session* s) { return s->hist; }
int      rb_synchronized(const rb_session* s) { return s->synchronized; }
int      rb_is_local(const rb_session* s, uint32_t slot) { return is_local(s, slot); }

double rb_host_tick_estimate(const rb_session* s, double now_ms)
{
    if (s->cfg.role != RB_ROLE_CLIENT) return (double)s->frontier;
    if (!s->est_known) return (double)RB_NONE;
    return s->est_tick + (now_ms - s->est_ms) * s->cfg.tick_rate / 1000.0;
}

void rb_stats_get(const rb_session* s, rb_stats* out)
{
    *out = s->st;
    out->role = s->cfg.role;
    out->tick = s->pos;
    uint64_t c = confirmed_next(s);
    out->confirmed_tick = c ? c - 1 : RB_NONE;
    out->predicted_ticks = s->frontier > c ? (uint32_t)(s->frontier - c) : 0;
    out->input_delay = s->delay;
    out->window = s->cfg.window;
    out->synchronized = s->synchronized;
    if (s->cfg.role == RB_ROLE_CLIENT) { out->rtt_ms = (uint32_t)s->rtt; out->jitter_ms = (uint32_t)s->jitter; }
}

/* the host's RTT / jitter to its clients comes from the transport */
void rb_set_link(rb_session* s, uint32_t rtt_ms, uint32_t jitter_ms) { s->st.rtt_ms = rtt_ms; s->st.jitter_ms = jitter_ms; }

uint32_t rb_desyncs(const rb_session* s, const rb_desync** out) { *out = s->desync; return s->desync_n; }

static void json_str(char* buf, size_t cap, size_t* n, const char* fmt, ...) __attribute__((format(printf, 4, 5)));
#include <stdarg.h>
static void json_str(char* buf, size_t cap, size_t* n, const char* fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    int k = vsnprintf(*n < cap ? buf + *n : NULL, *n < cap ? cap - *n : 0, fmt, ap);
    va_end(ap);
    if (k > 0) *n += (size_t)k;
}

size_t rb_debug_json(const rb_session* s, char* out, size_t cap)
{
    rb_stats st;
    rb_stats_get(s, &st);
    size_t n = 0;
    if (!out) cap = 0;
    json_str(out, cap, &n,
        "\"rollback\":{\"enabled\":true,\"role\":%d,\"local_slot\":%u,\"tick\":%llu,\"confirmed_tick\":%lld,\"predicted_ticks\":%u,"
        "\"input_delay\":%u,\"rollbacks\":%llu,\"resim_ticks\":%llu,\"last_depth\":%u,\"max_depth\":%u,\"corrections\":%llu,"
        "\"hash_checks\":%llu,\"hash_mismatches\":%llu,\"stalls\":%llu,\"inputs\":%llu,\"late_inputs\":%llu,\"late_ticks\":%llu,\"time_offset_ms\":%.1f,\"dilation\":%.2f,\"rtt_ms\":%u,"
        "\"jitter_ms\":%u,\"ring_ticks\":%u,\"synchronized\":%s,\"dg_in\":%llu,\"dg_out\":%llu,\"rel_in\":%llu,\"stored\":%llu,\"players\":[",
        st.role, s->cfg.local_slot, (unsigned long long)st.tick, st.confirmed_tick == RB_NONE ? -1LL : (long long)st.confirmed_tick,
        st.predicted_ticks, st.input_delay, (unsigned long long)st.rollbacks, (unsigned long long)st.resim_ticks, st.last_depth,
        st.max_depth, (unsigned long long)st.corrections, (unsigned long long)st.hash_checks, (unsigned long long)st.hash_mismatches,
        (unsigned long long)st.stalls, (unsigned long long)st.inputs, (unsigned long long)st.late_inputs, (unsigned long long)st.late_ticks, st.time_offset_ticks * 1000.0 / s->cfg.tick_rate, st.dilation, st.rtt_ms, st.jitter_ms,
        st.window, st.synchronized ? "true" : "false", (unsigned long long)s->dg_in, (unsigned long long)s->dg_out,
        (unsigned long long)s->rel_in, (unsigned long long)s->stored);
    int first = 1;
    for (uint32_t i = 0; i < s->seat_cap; i++) {
        const rb_seat* e = &s->seats[i];
        if (!e->present && e->leave == RB_NEVER) continue;
        json_str(out, cap, &n, "%s{\"slot\":%u,\"acked1\":%lld,\"connected\":%s,\"last_confirmed\":%lld,\"predicted\":%llu}", first ? "" : ",", i,
                 e->ack_cap > 1 ? (long long)e->ack[1] : -1LL,
                 seat_active(e, s->frontier) ? "true" : "false", e->next ? (long long)e->next - 1 : -1LL,
                 (unsigned long long)(s->frontier > e->next && seat_active(e, s->frontier) ? s->frontier - e->next : 0));
        first = 0;
    }
    json_str(out, cap, &n, "]},\"desync\":[");
    for (uint32_t i = 0; i < s->desync_n; i++) {
        const rb_desync* d = &s->desync[i];
        char detail[200];
        size_t m = 0;
        for (const char* c = d->detail; *c && m + 2 < sizeof detail; c++) { if (*c == '"' || *c == '\\') detail[m++] = '\\'; detail[m++] = *c; }
        detail[m] = 0;
        json_str(out, cap, &n, "%s{\"tick\":%llu,\"local_hash\":\"%016llx\",\"remote_hash\":\"%016llx\",\"slot\":%u,\"detail\":\"%s\",\"healed\":%s}",
                 i ? "," : "", (unsigned long long)d->tick, (unsigned long long)d->local_hash, (unsigned long long)d->remote_hash, d->slot,
                 detail, d->healed ? "true" : "false");
    }
    json_str(out, cap, &n, "]");
    return n;
}
