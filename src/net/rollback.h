/*
 * rollback.h — the rollback / prediction session core (src/net). Internal, not part of the public ABI (the public face
 * is sg_rollback_* in sgpu.h, implemented by rollback_module.c on top of this).
 *
 * Pure C, no Vulkan, no sockets, no threads, no fixed caps: input size, seat count, rollback window and history grow
 * with the configuration. The engine (or a test) drives it once per frame and per tick; packets go out through the
 * send callbacks (unreliable datagrams, reliable messages) and come in through rb_receive. It never interprets game
 * state: the engine owns the snapshot ring and the GPU hashes, the core only decides WHEN to save, restore, re-simulate,
 * compare hashes and ask for corrections.
 *
 * Model (host-authoritative star, every peer simulates every seat):
 *   - Seat s's input for tick t is `input_bytes` opaque bytes. Each machine captures its local seats' inputs once per
 *     new tick and schedules them `input_delay` ticks ahead. Clients send theirs to the host; the host relays every
 *     seat's inputs to every client (redundant runs of unacknowledged ticks, acked per seat, never resent by timer).
 *   - A tick whose remote input hasn't arrived uses a prediction (repeat the newest known input; game-overridable).
 *     When the real input arrives and differs from what was used, the core asks for a rewind to that tick.
 *   - Seats join and leave at ticks the host chooses (reliable roster messages), so connected / joined / left are part
 *     of the confirmed per-tick stream on every peer, re-simulation included.
 *   - Every simulated tick gets a state hash (computed by the engine on the GPU). The host sends the hashes of its
 *     confirmed ticks; a client compares them with its own confirmed ones. On a mismatch (and periodically when
 *     configured) it asks for a correction: the host sends a snapshot of a confirmed tick through the delta snapshot
 *     pipeline; the client loads it at that tick and re-simulates forward with buffered inputs (healing), so games that
 *     are not bit-identical across GPUs converge.
 *   - A client starts simulating only after its first correction (join = correction), so late joins need nothing else.
 *   - Time sync: clients run at the host's tick (estimated from ping/pong), speed up or slow down a little to stay
 *     aligned, and stall when they'd have to predict further than the rollback window.
 *
 * Ticks are 64-bit here, 32-bit on the wire (wrapping is handled by extending against the local tick).
 */
#ifndef SGPU_NET_ROLLBACK_H
#define SGPU_NET_ROLLBACK_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define RB_NONE UINT64_MAX

typedef struct rb_session rb_session;

enum { RB_ROLE_OFFLINE = 0, RB_ROLE_HOST = 1, RB_ROLE_CLIENT = 2 };

/* sgNetSlotFlags bits (one word per seat per tick) */
enum {
    RB_SLOT_CONNECTED = 1u << 0,
    RB_SLOT_PREDICTED = 1u << 1,   /* this tick's input is a prediction (not confirmed yet) */
    RB_SLOT_JOINED    = 1u << 2,   /* the seat joined at this tick */
    RB_SLOT_LEFT      = 1u << 3,   /* the seat left at this tick */
    RB_SLOT_LOCAL     = 1u << 4,   /* one of this machine's seats */
};

/* Game-overridable prediction: fill `out` (bytes) with the guess for seat `slot` at `tick`. `last` is the newest
   confirmed input of that seat before tick (zeros when none), `age` how many ticks old it is. Default: copy last. */
typedef void (*rb_predict_fn)(void* user, uint32_t slot, uint64_t tick, const void* last, uint64_t age, void* out, uint32_t bytes);

typedef struct rb_callbacks {
    void* user;
    /* unreliable datagram. host: slot = client seat (never 0); client: slot ignored (to the host). */
    void (*send)(void* user, uint32_t slot, const void* bytes, uint32_t len);
    /* reliable ordered message. host: slot = client seat or -1 (all clients); client: to the host. */
    void (*send_reliable)(void* user, int32_t slot, const void* bytes, uint32_t len);
    rb_predict_fn predict;          /* NULL = repeat last */
} rb_callbacks;

typedef struct rb_config {
    int32_t  role;                  /* RB_ROLE_* */
    uint32_t local_slot;            /* this machine's first seat (host: 0) */
    uint32_t local_seats;           /* seats this machine feeds, consecutive from local_slot (default 1) */
    uint32_t input_bytes;           /* per seat per tick (any size; default 128) */
    uint32_t seats;                 /* initial seat capacity (grows when a higher seat joins; default 8) */
    uint32_t window;                /* max ticks of prediction / rollback (default 8) */
    int32_t  input_delay;           /* ticks; -1 = adaptive (default -1) */
    uint32_t min_input_delay;       /* adaptive floor (default 0) */
    uint32_t max_input_delay;       /* adaptive ceiling (default 8) */
    uint32_t hash_interval;         /* host sends every Nth confirmed tick's hash (default 1; 0 = never) */
    uint32_t correction_interval;   /* host: a correction to every client every N ticks (0 = only on mismatch) */
    double   tick_rate;             /* Hz (default 60) */
    uint32_t datagram_max;          /* largest datagram the transport takes (default 1000) */
} rb_config;

/* What the engine has to do before this frame's due ticks (rb_frame_plan). */
typedef struct rb_plan {
    uint64_t rewind_to;             /* RB_NONE, or: restore the saved state of the start of this tick and re-simulate up
                                       to the current tick (the engine's tick goes back to rewind_to) */
    int      apply_correction;      /* client: after restoring, load the pending correction snapshot (rb_correction_*) */
    int      record_correction;     /* host: after restoring, record a correction snapshot of tick rewind_to and send it */
    int32_t  tick_adjust;           /* add this many ticks to the frame's due ticks (time sync; negative = hold) */
    int      stall;                 /* 1: run no new ticks this frame (too far ahead of the confirmed tick) */
} rb_plan;

typedef struct rb_desync {
    uint64_t tick;
    uint64_t local_hash, remote_hash;
    uint32_t slot;                  /* the peer that disagreed (host: 0) */
    int      healed;                /* a later compare matched after a correction */
    char     detail[160];           /* engine-filled diagnosis: "Player#12.Velocity[1] 1.5 vs 1.25" */
} rb_desync;

/* Why a machine starts anew from the host's saved tick. Only RB_WHY_DIFFERS says that two of them computed something else; the others are a bad line or a slow picture */
enum { RB_WHY_UNSAID = 0, RB_WHY_JOINED = 1, RB_WHY_DIFFERS = 2, RB_WHY_LATE = 3, RB_WHY_BEHIND = 4, RB_WHY_SILENT = 5, RB_WHY_GONE = 6, RB_WHY_COUNT = 7 };
typedef struct rb_stats {
    int32_t  role;
    uint64_t tick;                  /* next tick to simulate */
    uint64_t confirmed_tick;        /* every seat's input is known up to and including this tick (RB_NONE: none) */
    uint32_t predicted_ticks;       /* ticks simulated past the confirmed tick */
    uint32_t input_delay;
    uint64_t rollbacks, resim_ticks;
    uint32_t last_depth, max_depth;
    uint64_t corrections;           /* corrections applied (client) / sent (host) */
    uint32_t why[RB_WHY_COUNT];     /* what they were asked for, RB_WHY_: a guest's own, at the host everybody's (a guest asks again each second until it has one) */
    uint64_t why_tick;              /* the newest tick two machines really differed in */
    uint64_t forced;                /* host: ticks it had to decide for a guest whose inputs came too late */
    uint64_t hash_checks, hash_mismatches;
    uint64_t stalls;                /* frames held because too far ahead */
    uint64_t inputs, late_inputs;   /* client: inputs captured, and those that went to a later tick because the host would have closed theirs already */
    uint64_t late_ticks;            /* ... by how many ticks in all */
    double   time_offset_ticks;     /* client: local tick - estimated host tick (+ = ahead) */
    double   dilation;              /* tick rate scale requested last */
    uint32_t rtt_ms, jitter_ms;
    uint32_t window;
    int      synchronized;          /* client: the first correction arrived and simulation runs */
    uint64_t pictures_back;         /* pictures that showed an older tick than the one before (the engine's to count: rbm_stats) */
} rb_stats;

rb_session* rb_create(const rb_config* cfg, const rb_callbacks* cb);
void        rb_destroy(rb_session* s);

/* ---- session roster (host decides; clients learn it through reliable roster messages) */
/* host: a seat (re)joins / leaves; the core picks the tick it takes effect and tells every client. Returns that tick. */
uint64_t rb_host_seat_join(rb_session* s, uint32_t slot);
uint64_t rb_host_seat_leave(rb_session* s, uint32_t slot);
/* client: our seat changed (WELCOME); also resets synchronization */
void     rb_client_set_local(rb_session* s, uint32_t slot, uint32_t seats);

/* ---- per frame */
/* The clock (ms, monotonic) packets are stamped with when they arrive between plans (RTT measurement). */
void     rb_set_now(rb_session* s, double now_ms);
/* Packets from the transport. host: slot = sender; client: slot = 0. */
void     rb_receive(rb_session* s, uint32_t slot, const void* bytes, uint32_t len);
void     rb_receive_reliable(rb_session* s, uint32_t slot, const void* bytes, uint32_t len);
/* Once per frame before the ticks: timers (pings, resends of hashes / acks), time sync, adaptive delay, and what the
   engine must do (rewind, corrections, stall). now_ms: a monotonic clock. due_ticks: what the game clock wants to run. */
void     rb_frame_plan(rb_session* s, double now_ms, uint32_t due_ticks, rb_plan* out);
/* After the frame's ticks: sends this frame's inputs (and the host's relays and hashes). */
void     rb_flush(rb_session* s);
/* The engine applied a plan's rewind (state of rewind_to restored, tick set back). */
void     rb_rewound(rb_session* s, uint64_t tick);

/* ---- per tick (in order: input for tick, simulate, simulated) */
/* Local input captured for the NEXT new tick (call once before each new, non-resim tick; never during resim). The
   bytes are scheduled at tick + input_delay. len may be shorter than input_bytes (zero-filled). */
void     rb_capture(rb_session* s, const void* bytes, uint32_t len);
/* The input of seat `slot` for `tick` as the simulation must use it now (confirmed or predicted). Returns the
   RB_SLOT_* flags. out: input_bytes, may be NULL. */
uint32_t rb_input(rb_session* s, uint32_t slot, uint64_t tick, void* out);
/* tick was simulated with the inputs rb_input returned (resim: 1 when it was a re-simulation). */
void     rb_simulated(rb_session* s, uint64_t tick, int resim);
/* The engine's hash of the state after `tick` (GPU readback, any number of frames late). gen: rb_sim_generation(tick)
   at the time the tick was simulated (stale results of a tick simulated again since are ignored). */
void     rb_hash(rb_session* s, uint64_t tick, uint32_t gen, uint64_t hash);
uint32_t rb_sim_generation(rb_session* s, uint64_t tick);

/* ---- corrections */
/* client: a correction snapshot for `tick` arrived (the engine keeps the bytes); the next plan rewinds to it with
   apply_correction = 1 when the tick is still loadable (>= tick - history). */
void     rb_correction_arrived(rb_session* s, uint64_t tick);
/* host: a correction snapshot of `tick` was recorded and handed to the transport. */
void     rb_correction_sent(rb_session* s, uint64_t tick);
/* the engine's hash of the state after `tick` when the newest simulation of it has one (1), else 0 */
int      rb_hash_of(const rb_session* s, uint64_t tick, uint64_t* out);
/* ask for a correction now (client: from the host; host: send one to everyone at the next frame) */
void     rb_request_correction(rb_session* s);
/* client: fills the desync detail of the newest report for `tick` (engine-side diagnosis). */
void     rb_desync_detail(rb_session* s, uint64_t tick, const char* detail);

/* ---- queries */
uint64_t rb_tick(const rb_session* s);              /* next tick to simulate */
uint64_t rb_frontier(const rb_session* s);          /* next NEW tick (the engine re-simulates rb_tick .. rb_frontier - 1) */
/* host: the transport's RTT / jitter to its clients (adaptive input delay) */
void     rb_set_link(rb_session* s, uint32_t rtt_ms, uint32_t jitter_ms);
void     rb_set_tick(rb_session* s, uint64_t tick);  /* host at start, client on its first correction */
uint64_t rb_confirmed_tick(const rb_session* s);
uint32_t rb_input_bytes(const rb_session* s);
uint32_t rb_seats(const rb_session* s);              /* seat capacity (highest seat + 1) */
uint32_t rb_window(const rb_session* s);
uint64_t rb_history(const rb_session* s);            /* ticks of input history kept (>= window) */
int      rb_synchronized(const rb_session* s);
int      rb_is_local(const rb_session* s, uint32_t slot);
void     rb_stats_get(const rb_session* s, rb_stats* out);
uint32_t rb_desyncs(const rb_session* s, const rb_desync** out);   /* oldest first, up to 16 */
/* client: the time sync's view of the host's tick right now (fractional), RB_NONE before the first pong */
double   rb_host_tick_estimate(const rb_session* s, double now_ms);
/* "rollback":{...},"desync":[...] (no outer braces). Returns the length it needed (writes at most cap - 1 + NUL). */
size_t   rb_debug_json(const rb_session* s, char* out, size_t cap);

#ifdef __cplusplus
}
#endif
#endif
