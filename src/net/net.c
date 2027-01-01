/*
 * net.c — sgpu session transport: handshake, sessions, reliable messages, redundant inputs, delta snapshots,
 * unreliable datagrams, over any number of datagram transports at once (net_udp.c, net_rtc.c, the developer's own).
 * See net.h for the API and README.md for the wire format.
 */
#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <windows.h>
#else
#  include <unistd.h>
#  include <time.h>
#  if !defined(SGPU_WEB)
#    include <pthread.h>
#  endif
#endif

#include "net.h"
#include "net_udp.h"

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------ constants */

#define NETC_MAGIC        0x4753u     /* bytes 'S' 'G' */
#define NETC_MTU          1200        /* max UDP payload we ever send */
#define NETC_FRAG         1100        /* snapshot bytes per fragment */
#define NETC_HDR          14          /* data packet header size */
#define NETC_REDUNDANCY   8           /* input records per packet */
#define NETC_MSG_PART     1000        /* reliable message bytes per part (bigger messages are split) */
#define NETC_MSG_WINDOW   64          /* in-flight / receive reorder window */
#define NETC_STATUS_MAXB  512         /* max fragment-ack bitmap bytes per status chunk */
#define NETC_HELLO_MS     200.0
#define NETC_HEARTBEAT_MS 100.0
#define NETC_PING_MS      250.0
#define NETC_MAX_FRAGS    65535u
#define NETC_INFLIGHT     4           /* snapshot transfers in flight per client */
#define NETC_ASSEMBLIES   4           /* client: snapshots being reassembled at once */
#define NETC_BASELINES    6           /* client: decoded snapshots kept as delta baselines */

enum { PT_DATA = 1, PT_HELLO = 2, PT_WELCOME = 3, PT_REJECT = 4, PT_DISCONNECT = 5, PT_KEEPALIVE = 6 };
enum { CH_MSG = 1, CH_INPUT = 2, CH_FRAG = 3, CH_STATUS = 4, CH_PING = 5, CH_PONG = 6, CH_INPUT_ACK = 7, CH_DGRAM = 8 };
enum { MK_MORE = 0x80 };                  /* message kind flag: more parts of this message follow */
enum { MK_USER = 0, MK_JOINED = 1, MK_LEFT = 2 };
enum { SF_BASE_MISSING = 1 };             /* status flags */
enum { FF_COMPRESSED = 1 };               /* fragment flags */

/* ------------------------------------------------------------------ errors */

static _Thread_local char g_err[256];

static sg_result fail(sg_result code, const char* fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(g_err, sizeof g_err, fmt, ap);
    va_end(ap);
    return code;
}

const char* sg_netc_last_error(void) { return g_err; }

/* SGPU_NET_DEBUG=1: handshake and session events on stderr (join problems in the field) */
static int g_debug = -1;
#define NDBG(...) do { if (g_debug < 0) g_debug = getenv("SGPU_NET_DEBUG") && getenv("SGPU_NET_DEBUG")[0] == '1'; \
                       if (g_debug) { fprintf(stderr, "[net] " __VA_ARGS__); fputc('\n', stderr); } } while (0)

/* ------------------------------------------------------------------ time / random */

static double clock_ms(void)
{
#if defined(_WIN32)
    static LARGE_INTEGER freq;
    LARGE_INTEGER t;
    if (!freq.QuadPart) QueryPerformanceFrequency(&freq);
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart * 1000.0 / (double)freq.QuadPart;
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1e6;
#endif
}

static uint64_t rng_next(uint64_t* s)
{
    uint64_t x = *s += 0x9E3779B97F4A7C15ull;   /* splitmix64 */
    x = (x ^ (x >> 30)) * 0xBF58476D1CE4E5B9ull;
    x = (x ^ (x >> 27)) * 0x94D049BB133111EBull;
    return x ^ (x >> 31);
}
static double rng_unit(uint64_t* s) { return (double)(rng_next(s) >> 11) * (1.0 / 9007199254740992.0); }

/* ------------------------------------------------------------------ byte writer / reader (little endian) */

typedef struct wbuf { uint8_t* p; uint32_t len, cap; } wbuf;
static void w8(wbuf* w, uint32_t v) { w->p[w->len++] = (uint8_t)v; }
static void w16(wbuf* w, uint32_t v) { w8(w, v); w8(w, v >> 8); }
static void w32(wbuf* w, uint32_t v) { w16(w, v); w16(w, v >> 16); }
static void w64(wbuf* w, uint64_t v) { w32(w, (uint32_t)v); w32(w, (uint32_t)(v >> 32)); }
static void wbytes(wbuf* w, const void* d, uint32_t n) { if (n) memcpy(w->p + w->len, d, n); w->len += n; }
static uint32_t wfree(const wbuf* w) { return w->cap - w->len; }

typedef struct rbuf { const uint8_t* p; uint32_t len, pos; int bad; } rbuf;
static int ravail(rbuf* r, uint32_t n) { if (r->bad || r->len - r->pos < n) { r->bad = 1; return 0; } return 1; }
static uint32_t r8(rbuf* r) { if (!ravail(r, 1)) return 0; return r->p[r->pos++]; }
static uint32_t r16(rbuf* r) { uint32_t a = r8(r); return a | (r8(r) << 8); }
static uint32_t r32(rbuf* r) { uint32_t a = r16(r); return a | (r16(r) << 16); }
static uint64_t r64(rbuf* r) { uint64_t a = r32(r); return a | ((uint64_t)r32(r) << 32); }
static const uint8_t* rbytes(rbuf* r, uint32_t n) { if (!ravail(r, n)) return NULL; const uint8_t* p = r->p + r->pos; r->pos += n; return p; }

static int seq16_gt(uint16_t a, uint16_t b) { return (int16_t)(uint16_t)(a - b) > 0; }

/* ------------------------------------------------------------------ types */

typedef struct netc_enc {          /* one encoded (delta + compressed) snapshot, shared between clients */
    int      refs;
    uint32_t snap_id, base_id;
    uint64_t tick, hash;
    uint32_t raw_len, comp_len;
    uint8_t  flags;
    uint32_t frag_count;
    uint8_t* data;
} netc_enc;

typedef struct netc_snap {         /* host snapshot (refcounted: history ring, client baselines, transfers) */
    int       refs;
    uint32_t  id;
    uint64_t  tick, hash;
    uint32_t  target;              /* 0 = every client, else the one slot it was made for (sg_netc_send_snapshot_to) */
    uint8_t*  data;
    uint32_t  len, cap;
    netc_enc* enc[4];              /* cached encodings against different baselines */
} netc_snap;

typedef struct netc_xfer {         /* host → one client snapshot transfer */
    netc_snap* snap;
    netc_enc* enc;
    uint8_t*  acked;               /* bit per fragment */
    double*   sent_at;             /* 0 = never sent, 1 = lost (resend now) */
    uint32_t  acked_count, cursor, unsent;
} netc_xfer;

typedef struct netc_asm {          /* client: one snapshot being reassembled */
    uint32_t id, base_id, raw_len, comp_len, frag_count, have_count, first_missing;
    uint64_t tick, hash;
    uint8_t  flags;
    int      failed, status_pending;
    uint8_t* data; size_t data_cap;
    uint8_t* have; size_t have_cap;
} netc_asm;

typedef struct netc_base { uint32_t id; uint64_t tick; uint8_t* data; uint32_t len, cap; } netc_base;

typedef struct netc_msg { uint16_t id; uint8_t kind; uint16_t len; double last_sent; uint8_t* data; } netc_msg;
typedef struct netc_inmsg { uint8_t present, kind; uint16_t len; uint8_t* data; } netc_inmsg;

typedef struct netc_peer {
    int      active;
    uint32_t tp;                          /* transport index */
    sg_net_addr addr;
    uint32_t platform;
    uint32_t token, nonce;
    uint32_t guest, knock;                /* host: whose try this is and which one (sg_netc_config) */
    uint16_t generation;
    uint32_t slot;
    char     name[SG_NETC_NAME_MAX];
    double   last_recv, last_send, last_ping;
    int      kick_pending;

    uint32_t send_seq, recv_highest;
    int      recv_any;
    uint32_t win_expected, win_received;  /* incoming loss window */
    double   win_start;
    float    loss_in, loss_out;
    float    rtt_ms;
    int      rtt_valid;
    int      pong_pending;
    uint32_t pong_value;
    double   pong_at;

    netc_msg*  out;                       /* growable ring: out_head .. out_head+out_count */
    uint32_t   out_head, out_count, out_cap;
    uint16_t   out_next_id;
    uint16_t   in_next_id;
    netc_inmsg in[NETC_MSG_WINDOW];
    int        ack_pending;
    uint8_t*   part_buf;                  /* a split message being reassembled */
    uint32_t   part_len, part_cap;
    int        part_bad;

    /* link simulation (what we send to this peer) */
    int        sim_on;
    sg_netc_sim sim;
    uint32_t   sim_bw;
    double     link_free_at;

    /* host side: inputs + snapshots for this client */
    uint64_t   last_input_tick;
    int        has_input;
    netc_snap* baseline;                  /* newest snapshot the client acknowledged (pinned) */
    netc_snap* own;                       /* newest snapshot made for this client alone (sg_netc_send_snapshot_to; pinned) */
    uint32_t   last_started_snap;
    netc_xfer* xfer[NETC_INFLIGHT];       /* oldest first */
    uint32_t   xfer_count;
    double     rack_time;                 /* send time of the newest fragment known delivered */
    double     tokens, tokens_at;

    /* stats */
    uint64_t bytes_in, bytes_out, packets_in, packets_out;
    uint64_t rate_in_mark, rate_out_mark;
    double   rate_at;
    float    rate_in, rate_out;
    uint64_t snaps_sent, snaps_skipped, frags_resent, inputs_received, inputs_dup, msgs_sent, msgs_received;
    uint32_t last_snap_bytes, last_snap_wire;
    uint64_t last_snap_tick;
} netc_peer;

typedef struct netc_delayed { double due; uint32_t tp; sg_net_addr addr; uint32_t len; uint8_t data[NETC_MTU]; } netc_delayed;

typedef struct netc_player { uint8_t connected; uint8_t platform; uint16_t generation; char name[SG_NETC_NAME_MAX]; } netc_player;

typedef struct netc_tp { sg_net_transport t; } netc_tp;

struct sg_netc {
    sg_netc_foreign_fn foreign; void* foreign_user;
    int         role, state;
    netc_tp     tps[SG_NETC_MAX_TRANSPORTS];
    uint32_t    tp_count;
    sg_net_udp* udp;                      /* our own UDP socket (owned), NULL with SG_NETC_NO_UDP */
    uint16_t    local_port;
    sg_netc_config cfg;
    char        name[SG_NETC_NAME_MAX];
    double      start, now;
    uint64_t    rng;
    const sg_netc_callbacks* cb;
    void*       user;

    uint32_t    cap;                      /* slots: host = max_players; client = the host's max_players (1 before WELCOME) */
    netc_peer*  peers;                    /* host: index = slot (0 unused); client: [0] = host */
    netc_player* players;
    uint16_t*   slot_gen;
    uint32_t    local_slot;
    uint64_t    server_tick;

    /* client handshake */
    uint32_t    nonce;
    double      connect_start, last_hello;
    uint32_t    disconnect_reason;
    int         disconnect_fired;

    /* client inputs: last NETC_REDUNDANCY records */
    uint8_t*    input_ring;
    uint64_t    input_ticks[NETC_REDUNDANCY];
    uint32_t    input_count, input_head;
    uint64_t    input_acked;              /* newest tick the host confirmed */
    int         input_acked_valid;
    double      last_input_send;

    /* client snapshot assembly */
    netc_asm    as[NETC_ASSEMBLIES];
    netc_base   base[NETC_BASELINES];
    uint32_t    latest_complete;
    int         status_pending;
    uint64_t    snaps_received;

    /* host snapshot history */
    netc_snap** hist;
    uint32_t    hist_count;
    uint32_t    snap_seq;

    /* simulation (defaults for new links; each peer has its own) */
    int           sim_on;
    sg_netc_sim   sim;
    uint32_t      sim_bw;
    uint64_t      sim_rng;
    netc_delayed* delayed;
    uint32_t      delayed_count, delayed_cap;

    /* totals */
    uint64_t bytes_in, bytes_out, packets_in, packets_out;
    uint64_t rate_in_mark, rate_out_mark;
    double   rate_at;
    float    rate_in, rate_out;

    double   last_poll;                   /* local stalls (a long load) don't count against peers */
    /* keepalive while the game thread is stuck (a load, a long re-simulation): a small thread sends PT_KEEPALIVE to
       every peer on a UDP transport when nothing was polled for 400 ms, so peers don't time us out. Native only. */
    struct netc_ka* ka;
    double   last_unknown_notice;         /* host: rate limit of DISCONNECTs to stale sessions */
    int      closed;                      /* host: newcomers get no answer (sg_netc_set_open) */
};

/* ------------------------------------------------------------------ raw send (+ simulation) */

static void tp_send(sg_netc* n, uint32_t tp, const sg_net_addr* addr, const uint8_t* data, uint32_t len)
{
    if (tp < n->tp_count && n->tps[tp].t.send) n->tps[tp].t.send(n->tps[tp].t.user, addr, data, len);
}

static void delay_push(sg_netc* n, double due, uint32_t tp, const sg_net_addr* addr, const uint8_t* data, uint32_t len)
{
    if (n->delayed_count == n->delayed_cap) {
        uint32_t nc = n->delayed_cap ? n->delayed_cap * 2 : 256;
        netc_delayed* nd = (netc_delayed*)realloc(n->delayed, nc * sizeof *nd);
        if (!nd) return;
        n->delayed = nd;
        n->delayed_cap = nc;
    }
    netc_delayed* d = &n->delayed[n->delayed_count++];
    d->due = due;
    d->tp = tp;
    d->addr = *addr;
    d->len = len;
    memcpy(d->data, data, len);
}

static void raw_send(sg_netc* n, netc_peer* p, uint32_t tp, const sg_net_addr* addr, const uint8_t* data, uint32_t len, int immediate)
{
    n->bytes_out += len;
    n->packets_out++;
    if (p) { p->bytes_out += len; p->packets_out++; p->last_send = n->now; }
    int on = p ? p->sim_on : n->sim_on;
    if (!on) { tp_send(n, tp, addr, data, len); return; }
    const sg_netc_sim* sim = p ? &p->sim : &n->sim;
    uint32_t bw = p ? p->sim_bw : n->sim_bw;
    int copies = 1;
    if (sim->loss > 0 && rng_unit(&n->sim_rng) < sim->loss) copies = 0;
    else if (sim->duplicate > 0 && rng_unit(&n->sim_rng) < sim->duplicate) copies = 2;
    double queue_at = n->now;
    if (bw && p) {                                         /* a link queue: serialization delay, drops beyond 250 ms */
        if (p->link_free_at < n->now) p->link_free_at = n->now;
        if (p->link_free_at - n->now > 250.0) return;
        p->link_free_at += len * 1000.0 / bw;
        queue_at = p->link_free_at;
    }
    for (int c = 0; c < copies; c++) {
        double delay = (queue_at - n->now) + sim->latency_ms + (sim->jitter_ms ? rng_unit(&n->sim_rng) * sim->jitter_ms : 0.0);
        if (immediate || delay <= 0) { tp_send(n, tp, addr, data, len); continue; }
        delay_push(n, n->now + delay, tp, addr, data, len);
    }
}

static void flush_delayed(sg_netc* n)
{
    uint32_t w = 0;
    for (uint32_t i = 0; i < n->delayed_count; i++) {
        netc_delayed* d = &n->delayed[i];
        if (d->due <= n->now) tp_send(n, d->tp, &d->addr, d->data, d->len);
        else { if (w != i) n->delayed[w] = *d; w++; }
    }
    n->delayed_count = w;
}

/* ------------------------------------------------------------------ keepalive thread */

#define KA_MAX 64
typedef struct netc_ka {
    volatile int stop;
    volatile double last_poll;            /* the game thread's, copied each poll */
    int    count;
    struct { sg_net_transport t; sg_net_addr addr; uint32_t token; } to[KA_MAX];
#if defined(_WIN32)
    CRITICAL_SECTION mx;
    HANDLE thread;
#elif !defined(SGPU_WEB)
    pthread_mutex_t mx;
    pthread_t thread;
#endif
} netc_ka;

#if !defined(SGPU_WEB)
static void ka_lock(netc_ka* k)
{
#if defined(_WIN32)
    EnterCriticalSection(&k->mx);
#else
    pthread_mutex_lock(&k->mx);
#endif
}
static void ka_unlock(netc_ka* k)
{
#if defined(_WIN32)
    LeaveCriticalSection(&k->mx);
#else
    pthread_mutex_unlock(&k->mx);
#endif
}
static void ka_sleep_ms(int ms)
{
#if defined(_WIN32)
    Sleep((DWORD)ms);
#else
    usleep((useconds_t)ms * 1000u);
#endif
}

#if defined(_WIN32)
static DWORD WINAPI ka_main(LPVOID arg)
#else
static void* ka_main(void* arg)
#endif
{
    netc_ka* k = (netc_ka*)arg;
    while (!k->stop) {
        ka_sleep_ms(200);
        if (k->stop) break;
        if (clock_ms() - k->last_poll < 400.0) continue;   /* the game thread is polling: nothing to do */
        ka_lock(k);
        for (int i = 0; i < k->count; i++) {
            uint8_t b[8] = { (uint8_t)NETC_MAGIC, (uint8_t)(NETC_MAGIC >> 8), SG_NETC_PROTOCOL_VERSION, PT_KEEPALIVE };
            memcpy(b + 4, &k->to[i].token, 4);   /* little endian on every target we build */
            k->to[i].t.send(k->to[i].t.user, &k->to[i].addr, b, 8);
        }
        ka_unlock(k);
    }
#if defined(_WIN32)
    return 0;
#else
    return NULL;
#endif
}
#endif

static void ka_start(sg_netc* n)
{
#if !defined(SGPU_WEB)
    if (n->ka || getenv("SGPU_NET_NO_KEEPALIVE")) return;
    netc_ka* k = (netc_ka*)calloc(1, sizeof *k);
    if (!k) return;
    k->last_poll = clock_ms();
#if defined(_WIN32)
    InitializeCriticalSection(&k->mx);
    k->thread = CreateThread(NULL, 0, ka_main, k, 0, NULL);
    if (!k->thread) { DeleteCriticalSection(&k->mx); free(k); return; }
#else
    pthread_mutex_init(&k->mx, NULL);
    if (pthread_create(&k->thread, NULL, ka_main, k) != 0) { pthread_mutex_destroy(&k->mx); free(k); return; }
#endif
    n->ka = k;
#else
    (void)n;
#endif
}

static void ka_stop(sg_netc* n)
{
#if !defined(SGPU_WEB)
    netc_ka* k = n->ka;
    if (!k) return;
    k->stop = 1;
#if defined(_WIN32)
    WaitForSingleObject(k->thread, INFINITE);
    CloseHandle(k->thread);
    DeleteCriticalSection(&k->mx);
#else
    pthread_join(k->thread, NULL);
    pthread_mutex_destroy(&k->mx);
#endif
    free(k);
    n->ka = NULL;
#else
    (void)n;
#endif
}

/* end of every poll: who the thread would keep alive (peers on UDP-path transports: their send is thread safe) */
static void ka_refresh(sg_netc* n);

/* ------------------------------------------------------------------ helpers */

static uint32_t npeers(const sg_netc* n) { return n->role == SG_NETC_ROLE_HOST ? n->cap : 1; }

/* How long a peer may stay silent. Peers on UDP / relay paths have a keepalive thread on both ends, so their silence
   really means gone; a WebRTC peer is usually a browser tab, which has no thread to speak while its page is busy
   (pipeline compiles, a background tab): it gets at least 20 s before it counts as gone. */
static double peer_timeout(const sg_netc* n, const netc_peer* p)
{
    double t = n->cfg.timeout_ms;
    uint32_t path = p->tp < n->tp_count ? n->tps[p->tp].t.path : SG_NET_PATH_UDP;
    if (path != SG_NET_PATH_UDP && path != SG_NET_PATH_RELAY && t < 20000.0) t = 20000.0;
    return t;
}

static void ka_refresh(sg_netc* n)
{
#if !defined(SGPU_WEB)
    netc_ka* k = n->ka;
    if (!k) return;
    ka_lock(k);
    k->count = 0;
    int client_ok = n->role == SG_NETC_ROLE_HOST || n->state == SG_NETC_STATE_CONNECTED;
    for (uint32_t s = 0; client_ok && s < npeers(n) && k->count < KA_MAX; s++) {
        netc_peer* p = &n->peers[s];
        if (!p->active || p->tp >= n->tp_count) continue;
        uint32_t path = n->tps[p->tp].t.path;
        if (path != SG_NET_PATH_UDP && path != SG_NET_PATH_RELAY) continue;
        k->to[k->count].t = n->tps[p->tp].t;
        k->to[k->count].addr = p->addr;
        k->to[k->count].token = p->token;
        k->count++;
    }
    k->last_poll = n->last_poll;
    ka_unlock(k);
#else
    (void)n;
#endif
}

static uint32_t now32(const sg_netc* n) { return (uint32_t)(n->now - n->start); }

static void write_header(wbuf* w, uint32_t type)
{
    w16(w, NETC_MAGIC);
    w8(w, SG_NETC_PROTOCOL_VERSION);
    w8(w, type);
}

static double resend_ms(const netc_peer* p)
{
    double rtt = p->rtt_valid ? p->rtt_ms : 100.0;
    double t = rtt * 1.5 + 30.0;
    return t < 50.0 ? 50.0 : (t > 1000.0 ? 1000.0 : t);
}

static void enc_unref(netc_enc* e)
{
    if (e && --e->refs == 0) { free(e->data); free(e); }
}

static void snap_unref(netc_snap* s)
{
    if (!s || --s->refs > 0) return;
    for (int k = 0; k < 4; k++) enc_unref(s->enc[k]);
    free(s->data);
    free(s);
}

static void xfer_free(netc_xfer* x)
{
    if (!x) return;
    snap_unref(x->snap);
    enc_unref(x->enc);
    free(x->acked);
    free(x->sent_at);
    free(x);
}

static void peer_reset(netc_peer* p)
{
    for (uint32_t i = 0; i < p->out_count; i++) free(p->out[(p->out_head + i) % p->out_cap].data);
    free(p->out);
    for (uint32_t i = 0; i < NETC_MSG_WINDOW; i++) { free(p->in[i].data); p->in[i].data = NULL; }
    for (uint32_t i = 0; i < p->xfer_count; i++) xfer_free(p->xfer[i]);
    snap_unref(p->baseline);
    snap_unref(p->own);
    free(p->part_buf);
    /* the link simulation belongs to the slot, not the session */
    int sim_on = p->sim_on; sg_netc_sim sim = p->sim; uint32_t bw = p->sim_bw;
    memset(p, 0, sizeof *p);
    p->sim_on = sim_on; p->sim = sim; p->sim_bw = bw;
}

static void peer_init(sg_netc* n, netc_peer* p)
{
    p->active = 1;
    if (!p->sim_on && !p->sim_bw && (n->sim_on || n->sim_bw)) { p->sim = n->sim; p->sim_on = n->sim_on; p->sim_bw = n->sim_bw; }
    p->last_recv = p->last_send = p->win_start = p->rate_at = p->tokens_at = n->now;
    p->last_ping = n->now - NETC_PING_MS;
    p->rtt_ms = 100.0f;
    p->tokens = 0;
}

/* ------------------------------------------------------------------ reliable messages */

static int msg_reserve(netc_peer* p, uint32_t extra)
{
    if (p->out_count + extra <= p->out_cap) return 1;
    uint32_t nc = p->out_cap ? p->out_cap : 64;
    while (nc < p->out_count + extra) nc *= 2;
    netc_msg* no = (netc_msg*)calloc(nc, sizeof *no);
    if (!no) return 0;
    for (uint32_t i = 0; i < p->out_count; i++) no[i] = p->out[(p->out_head + i) % p->out_cap];
    free(p->out);
    p->out = no;
    p->out_cap = nc;
    p->out_head = 0;
    return 1;
}

/* One message, split into parts of NETC_MSG_PART bytes (kind | MK_MORE on all but the last). The queue grows. */
static sg_result msg_queue(netc_peer* p, uint8_t kind, const void* data, uint32_t len)
{
    uint32_t parts = len ? (len + NETC_MSG_PART - 1) / NETC_MSG_PART : 1;
    if (!msg_reserve(p, parts)) return fail(SG_ERROR, "net: out of memory");
    const uint8_t* d = (const uint8_t*)data;
    for (uint32_t k = 0; k < parts; k++) {
        uint32_t off = k * NETC_MSG_PART, pl = len - off < NETC_MSG_PART ? len - off : NETC_MSG_PART;
        netc_msg* m = &p->out[(p->out_head + p->out_count) % p->out_cap];
        m->data = (uint8_t*)malloc(pl ? pl : 1);
        if (!m->data) return fail(SG_ERROR, "net: out of memory");
        if (pl) memcpy(m->data, d + off, pl);
        m->id = p->out_next_id++;
        m->kind = (uint8_t)(kind | (k + 1 < parts ? MK_MORE : 0));
        m->len = (uint16_t)pl;
        m->last_sent = 0;
        p->out_count++;
    }
    p->msgs_sent++;
    return SG_OK;
}

static void msg_acked(netc_peer* p, uint16_t next_expected)
{
    while (p->out_count) {
        netc_msg* m = &p->out[p->out_head];
        if (!seq16_gt(next_expected, m->id)) break;
        free(m->data);
        m->data = NULL;
        p->out_head = (p->out_head + 1) % p->out_cap;
        p->out_count--;
    }
}

static int msg_due(const sg_netc* n, const netc_peer* p)
{
    double rto = resend_ms(p);
    uint32_t lim = p->out_count < NETC_MSG_WINDOW ? p->out_count : NETC_MSG_WINDOW;
    for (uint32_t i = 0; i < lim; i++) {
        const netc_msg* m = &p->out[(p->out_head + i) % p->out_cap];
        if (m->last_sent == 0 || n->now - m->last_sent >= rto) return 1;
    }
    return 0;
}

/* ------------------------------------------------------------------ packet builder */


typedef struct send_opts { int frag; netc_xfer* xfer; int inputs; int force; const uint8_t* dgram; uint32_t dgram_len; } send_opts;

/* Fragment ack report for assembly a (NULL: only report the newest complete snapshot). */
static void write_status(sg_netc* n, wbuf* w, const netc_asm* a)
{
    uint32_t first = a ? a->first_missing : 0;
    uint32_t remaining = (a && a->frag_count > first) ? a->frag_count - first : 0;
    uint32_t nbytes = (remaining + 7) / 8;
    uint32_t room = wfree(w) > 18 ? wfree(w) - 18 : 0;
    if (nbytes > NETC_STATUS_MAXB) nbytes = NETC_STATUS_MAXB;
    if (nbytes > room) nbytes = room;
    if (a && a->failed) nbytes = 0;
    w8(w, CH_STATUS);
    w32(w, a ? a->id : 0);
    w32(w, n->latest_complete);
    w8(w, (a && a->failed) ? SF_BASE_MISSING : 0);
    w32(w, first);
    w16(w, nbytes);
    for (uint32_t b = 0; b < nbytes; b++) {
        uint32_t v = 0;
        for (uint32_t k = 0; k < 8; k++) {
            uint32_t f = first + b * 8 + k;
            if (f < a->frag_count && (a->have[f >> 3] >> (f & 7) & 1)) v |= 1u << k;
        }
        w8(w, v);
    }
}

/* Builds and sends one data packet to `p`. Returns bytes sent (0 if there was nothing to send). */
static uint32_t peer_send(sg_netc* n, netc_peer* p, send_opts o)
{
    uint8_t buf[NETC_MTU];
    wbuf w = { buf, 0, NETC_MTU };
    write_header(&w, PT_DATA);
    w32(&w, p->token);
    w32(&w, p->send_seq);
    w16(&w, p->in_next_id);
    int content = 0;

    if (o.dgram) {                                                  /* unreliable datagram: first, it is why we send */
        w8(&w, CH_DGRAM);
        w16(&w, o.dgram_len);
        wbytes(&w, o.dgram, o.dgram_len);
        content = 1;
    }
    if (o.frag >= 0 && o.xfer) {                                    /* host: snapshot fragment */
        netc_enc* e = o.xfer->enc;
        uint32_t f = (uint32_t)o.frag;
        uint32_t off = f * NETC_FRAG;
        uint32_t dl = e->comp_len - off < NETC_FRAG ? e->comp_len - off : NETC_FRAG;
        w8(&w, CH_FRAG);
        w32(&w, e->snap_id); w32(&w, e->base_id); w64(&w, e->tick);
        w32(&w, e->raw_len); w32(&w, e->comp_len); w64(&w, e->hash);
        w8(&w, e->flags);
        w32(&w, f); w32(&w, e->frag_count - 1); w16(&w, dl);
        wbytes(&w, e->data + off, dl);
        content = 1;
    }
    if (p->pong_pending && wfree(&w) >= 11) {
        uint32_t held = (uint32_t)(n->now - p->pong_at);
        w8(&w, CH_PONG);
        w32(&w, p->pong_value);
        w16(&w, held > 65535 ? 65535 : held);
        w16(&w, (uint32_t)(p->loss_in * 10000.0f));
        p->pong_pending = 0;
        content = 1;
    }
    if (n->now - p->last_ping >= NETC_PING_MS && wfree(&w) >= 5) {
        w8(&w, CH_PING);
        w32(&w, now32(n));
        p->last_ping = n->now;
        content = 1;
    }
    if (n->role == SG_NETC_ROLE_HOST && p->has_input && wfree(&w) >= 9) {
        w8(&w, CH_INPUT_ACK);
        w64(&w, p->last_input_tick);
    }
    if (o.inputs && n->input_count) {                               /* client: redundant inputs */
        uint32_t isz = n->cfg.input_size;
        uint32_t count = 0;
        while (count < n->input_count) {                            /* only records the host hasn't confirmed */
            uint32_t idx = (n->input_head + NETC_REDUNDANCY - 1 - count) % NETC_REDUNDANCY;
            if (n->input_acked_valid && n->input_ticks[idx] <= n->input_acked) break;
            count++;
        }
        while (count && 4 + count * (8 + isz) > wfree(&w)) count--;
        if (count) {
            w8(&w, CH_INPUT);
            w8(&w, count);
            w16(&w, isz);
            for (uint32_t i = 0; i < count; i++) {          /* newest first */
                uint32_t idx = (n->input_head + NETC_REDUNDANCY - 1 - i) % NETC_REDUNDANCY;
                w64(&w, n->input_ticks[idx]);
                wbytes(&w, n->input_ring + (size_t)idx * isz, isz);
            }
            n->last_input_send = n->now;
            content = 1;
        }
    }
    if (n->role == SG_NETC_ROLE_CLIENT && n->status_pending) {     /* client: snapshot acks */
        int wrote = 0, left = 0;
        for (int i = 0; i < NETC_ASSEMBLIES; i++) {
            netc_asm* a = &n->as[i];
            if (!a->id || !a->status_pending) continue;
            if (wfree(&w) < 19) { left = 1; continue; }
            write_status(n, &w, a);
            a->status_pending = 0;
            wrote = 1;
        }
        if (!wrote && !left && wfree(&w) >= 19) { write_status(n, &w, NULL); wrote = 1; }
        if (wrote) content = 1;
        n->status_pending = left || !wrote;
    }
    {                                                               /* reliable messages due */
        double rto = resend_ms(p);
        uint32_t lim = p->out_count < NETC_MSG_WINDOW ? p->out_count : NETC_MSG_WINDOW;
        for (uint32_t i = 0; i < lim; i++) {
            netc_msg* m = &p->out[(p->out_head + i) % p->out_cap];
            if (m->last_sent != 0 && n->now - m->last_sent < rto) continue;
            if (wfree(&w) < 6u + m->len) continue;
            w8(&w, CH_MSG);
            w16(&w, m->id);
            w8(&w, m->kind);
            w16(&w, m->len);
            wbytes(&w, m->data, m->len);
            m->last_sent = n->now;
            content = 1;
        }
    }
    if (!content && !o.force) return 0;
    p->send_seq++;
    p->ack_pending = 0;
    /* the snapshot bucket paces snapshot fragments only: datagrams (rollback inputs, small and time critical) are never
       held or charged */
    if (n->role == SG_NETC_ROLE_HOST && !o.dgram) p->tokens -= w.len;
    raw_send(n, p, p->tp, &p->addr, buf, w.len, 0);
    return w.len;
}

/* Sends whatever control traffic is due: acks, pongs, pings, status, messages, heartbeat. */
static void peer_flush(sg_netc* n, netc_peer* p)
{
    for (int iter = 0; iter < 64; iter++) {
        int inputs_due = 0;
        if (n->role == SG_NETC_ROLE_CLIENT && n->input_count && n->now - n->last_input_send >= 50.0) {
            uint32_t newest = (n->input_head + NETC_REDUNDANCY - 1) % NETC_REDUNDANCY;
            inputs_due = !n->input_acked_valid || n->input_ticks[newest] > n->input_acked;   /* resend unconfirmed */
        }
        int force = inputs_due || p->ack_pending || p->pong_pending || (n->role == SG_NETC_ROLE_CLIENT && n->status_pending) ||
                    n->now - p->last_send >= NETC_HEARTBEAT_MS || n->now - p->last_ping >= NETC_PING_MS;
        if (!force && !msg_due(n, p)) break;
        send_opts o = { -1, NULL, inputs_due, 1, NULL, 0 };
        peer_send(n, p, o);
    }
}

/* ------------------------------------------------------------------ callbacks */

#define EMIT(fn, ...) do { if (n->cb && n->cb->fn) n->cb->fn(n->user, __VA_ARGS__); } while (0)

/* client: slots grow as the roster names them */
static int slots_reserve(sg_netc* n, uint32_t cap)
{
    if (cap <= n->cap) return 1;
    netc_player* pl = (netc_player*)realloc(n->players, cap * sizeof *pl);
    if (!pl) return 0;
    memset(pl + n->cap, 0, (cap - n->cap) * sizeof *pl);
    n->players = pl;
    uint16_t* g = (uint16_t*)realloc(n->slot_gen, cap * sizeof *g);
    if (!g) return 0;
    memset(g + n->cap, 0, (cap - n->cap) * sizeof *g);
    n->slot_gen = g;
    n->cap = cap;
    return 1;
}

static void roster_set(sg_netc* n, uint32_t slot, uint16_t gen, const char* name, uint32_t platform)
{
    if (slot >= n->cap && !slots_reserve(n, slot + 1)) return;
    netc_player* pl = &n->players[slot];
    pl->connected = 1;
    pl->generation = gen;
    pl->platform = (uint8_t)platform;
    snprintf(pl->name, sizeof pl->name, "%s", name ? name : "");
}

/* MK_JOINED: u16 slot · u16 generation · u8 platform · u8 name length · name */
static void put_joined(uint8_t* buf, uint32_t* len, uint32_t slot, uint16_t gen, const char* name, uint32_t platform)
{
    size_t nl = strlen(name);
    if (nl > SG_NETC_NAME_MAX - 1) nl = SG_NETC_NAME_MAX - 1;
    buf[0] = (uint8_t)slot; buf[1] = (uint8_t)(slot >> 8);
    buf[2] = (uint8_t)gen; buf[3] = (uint8_t)(gen >> 8);
    buf[4] = (uint8_t)platform;
    buf[5] = (uint8_t)nl;
    memcpy(buf + 6, name, nl);
    *len = 6 + (uint32_t)nl;
}

static void send_disconnect(sg_netc* n, netc_peer* p, uint32_t reason);

/* host: remove client in `slot`, notify everyone. */
static void host_drop(sg_netc* n, uint32_t slot, uint32_t reason)
{
    netc_peer* p = &n->peers[slot];
    if (!p->active) return;
    NDBG("host: drop slot %u, reason %u (%.0f ms since its last packet)", slot, reason, n->now - p->last_recv);
    if (reason == SG_NETC_REASON_TIMEOUT || reason == SG_NETC_REASON_REPLACED) send_disconnect(n, p, reason); /* in case it is still alive */
    peer_reset(p);
    n->players[slot].connected = 0;
    uint8_t m[3] = { (uint8_t)slot, (uint8_t)(slot >> 8), (uint8_t)reason };   /* MK_LEFT: u16 slot · u8 reason */
    for (uint32_t s = 1; s < n->cap; s++)
        if (n->peers[s].active) msg_queue(&n->peers[s], MK_LEFT, m, 3);
    EMIT(on_player_left, slot, reason);
}

static void client_disconnect(sg_netc* n, uint32_t reason)
{
    NDBG("client: disconnected, reason %u (%.0f ms since the last packet, %.0f since connecting)", reason, n->now - n->peers[0].last_recv, n->now - n->connect_start);
    if (n->state == SG_NETC_STATE_DISCONNECTED) return;
    n->state = SG_NETC_STATE_DISCONNECTED;
    n->disconnect_reason = reason;
    if (!n->disconnect_fired) {
        n->disconnect_fired = 1;
        EMIT(on_disconnected, reason);
    }
}

static void send_disconnect(sg_netc* n, netc_peer* p, uint32_t reason)
{
    NDBG("%s: DISCONNECT (reason %u) to slot %u", n->role == SG_NETC_ROLE_HOST ? "host" : "client", reason, p->slot);
    uint8_t buf[16];
    wbuf w = { buf, 0, sizeof buf };
    write_header(&w, PT_DISCONNECT);
    w32(&w, p->token);
    w8(&w, reason);
    for (int i = 0; i < 3; i++) raw_send(n, p, p->tp, &p->addr, buf, w.len, 1);
}

/* ------------------------------------------------------------------ host: snapshots */

static netc_snap* hist_find(sg_netc* n, uint32_t id)
{
    if (!id) return NULL;
    netc_snap* s = n->hist[id % n->hist_count];
    return (s && s->id == id) ? s : NULL;
}

static netc_enc* encode_snapshot(sg_netc* n, netc_snap* s, netc_snap* base)
{
    uint32_t base_id = base ? base->id : 0;
    for (int i = 0; i < 4; i++)
        if (s->enc[i] && s->enc[i]->base_id == base_id) return s->enc[i];

    uint8_t* delta = NULL;
    const uint8_t* src = s->data;
    if (base) {
        delta = (uint8_t*)malloc(s->len ? s->len : 1);
        if (!delta) return NULL;
        uint32_t common = s->len < base->len ? s->len : base->len;
        const uint8_t* a = s->data;
        const uint8_t* b = base->data;
        uint32_t i = 0;
        for (; i + 8 <= common; i += 8) {
            uint64_t x, y;
            memcpy(&x, a + i, 8); memcpy(&y, b + i, 8);
            x ^= y;
            memcpy(delta + i, &x, 8);
        }
        for (; i < common; i++) delta[i] = a[i] ^ b[i];
        if (s->len > common) memcpy(delta + common, a + common, s->len - common);
        src = delta;
    }
    netc_enc* e = (netc_enc*)calloc(1, sizeof *e);
    uint8_t* out = (uint8_t*)malloc(s->len ? s->len : 1);
    if (!e || !out) { free(e); free(out); free(delta); return NULL; }
    size_t cl = s->len ? sg_netc_lz_compress(src, s->len, out, s->len) : 0;
    if (cl == 0 || cl >= s->len) {
        if (s->len) memcpy(out, src, s->len);
        e->comp_len = s->len;
        e->flags = 0;
    } else {
        e->comp_len = (uint32_t)cl;
        e->flags = FF_COMPRESSED;
    }
    free(delta);
    e->refs = 1;
    e->snap_id = s->id;
    e->base_id = base_id;
    e->tick = s->tick;
    e->hash = s->hash;
    e->raw_len = s->len;
    e->data = out;
    e->frag_count = e->comp_len ? (e->comp_len + NETC_FRAG - 1) / NETC_FRAG : 1;

    int slot = -1;
    for (int i = 0; i < 4 && slot < 0; i++) if (!s->enc[i]) slot = i;
    if (slot < 0) { slot = (int)(rng_next(&n->rng) & 3); enc_unref(s->enc[slot]); }
    s->enc[slot] = e;
    return e;
}

static void xfer_remove(netc_peer* p, uint32_t i)
{
    xfer_free(p->xfer[i]);
    for (uint32_t k = i + 1; k < p->xfer_count; k++) p->xfer[k - 1] = p->xfer[k];
    p->xfer[--p->xfer_count] = NULL;
}

static void xfer_clear(netc_peer* p)
{
    while (p->xfer_count) xfer_remove(p, p->xfer_count - 1);
}

/* Starts sending the newest snapshot to `p` if there is room in the pipeline. New transfers wait until every
   in-flight one has been sent once, so a bandwidth-limited client simply skips snapshots. */
static void host_start_transfer(sg_netc* n, netc_peer* p)
{
    if (p->xfer_count >= NETC_INFLIGHT || !n->snap_seq) return;
    for (uint32_t i = 0; i < p->xfer_count; i++) if (p->xfer[i]->unsent) return;
    netc_snap* s = hist_find(n, n->snap_seq);
    if (s && s->target) s = NULL;                          /* the newest is someone else's own snapshot */
    if (!s) for (uint32_t back = 1; back < n->hist_count && n->snap_seq > back; back++) {   /* the newest shared one */
        netc_snap* h = hist_find(n, n->snap_seq - back);
        if (h && !h->target) { s = h; break; }
    }
    if (p->own && (!s || p->own->id > s->id)) s = p->own;   /* this client's own (interest-managed) stream */
    if (!s || (p->baseline && s->id <= p->baseline->id) || s->id <= p->last_started_snap) return;
    netc_enc* e = encode_snapshot(n, s, p->baseline);
    if (!e) return;
    netc_xfer* x = (netc_xfer*)calloc(1, sizeof *x);
    if (!x) return;
    x->acked = (uint8_t*)calloc((e->frag_count + 7) / 8, 1);
    x->sent_at = (double*)calloc(e->frag_count, sizeof(double));
    if (!x->acked || !x->sent_at) { free(x->acked); free(x->sent_at); free(x); return; }
    e->refs++;
    x->enc = e;
    s->refs++;
    x->snap = s;
    x->unsent = e->frag_count;
    if (p->last_started_snap && s->id > p->last_started_snap + 1) p->snaps_skipped += s->id - p->last_started_snap - 1;
    p->last_started_snap = s->id;
    p->xfer[p->xfer_count++] = x;
    p->last_snap_bytes = e->raw_len;
    p->last_snap_wire = e->comp_len;
    p->last_snap_tick = e->tick;
}

/* The client completed snapshot `id`: it becomes the baseline; older transfers are obsolete. */
static void host_snapshot_complete(sg_netc* n, netc_peer* p, uint32_t id)
{
    if (p->baseline && id <= p->baseline->id) return;
    netc_snap* s = NULL;
    for (uint32_t i = 0; i < p->xfer_count; i++) if (p->xfer[i]->snap->id == id) s = p->xfer[i]->snap;
    if (!s) s = hist_find(n, id);
    if (!s) return;
    s->refs++;
    snap_unref(p->baseline);
    p->baseline = s;
    p->snaps_sent++;
    while (p->xfer_count && p->xfer[0]->snap->id <= id) xfer_remove(p, 0);
}

static int xfer_next(sg_netc* n, netc_peer* p, netc_xfer** which)
{
    double rto = resend_ms(p) + 20.0;
    for (uint32_t i = 0; i < p->xfer_count; i++) {      /* oldest transfer first */
        netc_xfer* x = p->xfer[i];
        uint32_t cnt = x->enc->frag_count;
        for (uint32_t k = 0; k < cnt; k++) {
            uint32_t f = (x->cursor + k) % cnt;
            if (x->acked[f >> 3] >> (f & 7) & 1) continue;
            if (x->sent_at[f] == 0 || n->now - x->sent_at[f] >= rto) {
                x->cursor = (f + 1) % cnt;
                *which = x;
                return (int)f;
            }
        }
    }
    return -1;
}

static void host_pump(sg_netc* n, netc_peer* p)
{
    double cap = (double)n->cfg.bandwidth;
    double burst = cap * 0.1;                 /* 100 ms worth: tolerates sparse polling */
    if (burst < 4.0 * NETC_MTU) burst = 4.0 * NETC_MTU;
    p->tokens += (n->now - p->tokens_at) * cap / 1000.0;
    p->tokens_at = n->now;
    if (p->tokens > burst) p->tokens = burst;
    while (p->tokens > 0) {
        host_start_transfer(n, p);
        netc_xfer* x = NULL;
        int f = xfer_next(n, p, &x);
        if (f < 0) break;
        if (x->sent_at[f] == 0) x->unsent--;
        else p->frags_resent++;
        x->sent_at[f] = n->now;
        send_opts o = { f, x, 0, 1, NULL, 0 };
        peer_send(n, p, o);
    }
}

static void host_status(sg_netc* n, netc_peer* p, rbuf* r)
{
    uint32_t id = r32(r), complete = r32(r), flags = r8(r);
    uint32_t first = r32(r), nbytes = r16(r);
    const uint8_t* bits = rbytes(r, nbytes);
    if (!bits) return;
    if (complete) host_snapshot_complete(n, p, complete);
    netc_xfer* x = NULL;
    for (uint32_t i = 0; i < p->xfer_count; i++) if (p->xfer[i]->snap->id == id) x = p->xfer[i];
    if (!x) return;
    if (flags & SF_BASE_MISSING) {                         /* client can't decode: restart from a full snapshot */
        snap_unref(p->baseline);
        p->baseline = NULL;
        xfer_clear(p);
        p->last_started_snap = 0;
        return;
    }
    uint32_t cnt = x->enc->frag_count;
    double newest_acked = 0;                              /* send time of the latest fragment now known delivered */
    if (first > cnt) first = cnt;
    for (uint32_t b = 0; b < first + nbytes * 8u; b++) {
        uint32_t f = b;
        int have = 1;
        if (b >= first) {
            uint32_t k = b - first;
            have = bits[k >> 3] >> (k & 7) & 1;
        }
        if (f >= cnt) break;
        if (!have || (x->acked[f >> 3] >> (f & 7) & 1)) continue;
        x->acked[f >> 3] |= (uint8_t)(1u << (f & 7));
        x->acked_count++;
        if (x->sent_at[f] > newest_acked) newest_acked = x->sent_at[f];
    }
    if (newest_acked > p->rack_time) p->rack_time = newest_acked;
    /* fast retransmit: fragments sent clearly before one that has been delivered are lost */
    double reorder = (p->rtt_valid ? p->rtt_ms * 0.25 : 25.0) + 5.0;
    for (uint32_t i = 0; i < p->xfer_count; i++) {
        netc_xfer* y = p->xfer[i];
        uint32_t c = y->enc->frag_count;
        for (uint32_t f = 0; f < c; f++) {
            if (y->sent_at[f] <= 1.0 || (y->acked[f >> 3] >> (f & 7) & 1)) continue;
            if (y->sent_at[f] + reorder < p->rack_time) y->sent_at[f] = 1.0;   /* due now */
        }
    }
}

/* ------------------------------------------------------------------ client: snapshots */

static void client_frag(sg_netc* n, rbuf* r)
{
    uint32_t id = r32(r), base_id = r32(r);
    uint64_t tick = r64(r);
    uint32_t raw_len = r32(r), comp_len = r32(r);
    uint64_t hash = r64(r);
    uint32_t flags = r8(r);
    uint32_t idx = r32(r), count = r32(r) + 1, dl = r16(r);
    const uint8_t* data = rbytes(r, dl);
    if (!data || !id) return;
    if (raw_len > n->cfg.max_snapshot_bytes || comp_len > raw_len || idx >= count || count == 0) { r->bad = 1; return; }
    if (!(flags & FF_COMPRESSED) && comp_len != raw_len) { r->bad = 1; return; }
    uint32_t want_count = comp_len ? (comp_len + NETC_FRAG - 1) / NETC_FRAG : 1;
    uint32_t want_dl = comp_len ? (idx + 1 < count ? NETC_FRAG : comp_len - idx * NETC_FRAG) : 0;
    if (count != want_count || dl != want_dl) { r->bad = 1; return; }

    n->status_pending = 1;
    if (id <= n->latest_complete) return;                 /* re-ack via `complete` */
    netc_asm* a = NULL;
    for (int i = 0; i < NETC_ASSEMBLIES; i++)
        if (n->as[i].id == id && n->as[i].base_id == base_id) a = &n->as[i];
    if (!a) {                                             /* new assembly: free slot, else evict the oldest */
        for (int i = 0; i < NETC_ASSEMBLIES; i++) {
            if (!n->as[i].id) { a = &n->as[i]; break; }
            if (!a || n->as[i].id < a->id) a = &n->as[i];
        }
        if (a->id && a->id > id) return;                  /* everything we assemble is newer */
        if (a->data_cap < comp_len) {
            uint8_t* d = (uint8_t*)realloc(a->data, comp_len);
            if (!d) return;
            a->data = d; a->data_cap = comp_len;
        }
        size_t hb = (count + 7) / 8;
        if (a->have_cap < hb) {
            uint8_t* h = (uint8_t*)realloc(a->have, hb);
            if (!h) return;
            a->have = h; a->have_cap = hb;
        }
        memset(a->have, 0, hb);
        a->id = id; a->base_id = base_id; a->tick = tick; a->hash = hash;
        a->raw_len = raw_len; a->comp_len = comp_len; a->flags = (uint8_t)flags;
        a->frag_count = count; a->have_count = 0; a->first_missing = 0; a->failed = 0;
    }
    a->status_pending = 1;
    if (a->failed) return;
    if (a->raw_len != raw_len || a->comp_len != comp_len || a->hash != hash) return;
    if (a->have[idx >> 3] >> (idx & 7) & 1) return;
    a->have[idx >> 3] |= (uint8_t)(1u << (idx & 7));
    if (dl) memcpy(a->data + (size_t)idx * NETC_FRAG, data, dl);
    a->have_count++;
    while (a->first_missing < count && (a->have[a->first_missing >> 3] >> (a->first_missing & 7) & 1)) a->first_missing++;
    if (a->have_count < count) return;

    /* complete: decode into the oldest baseline slot that isn't the one we need */
    const netc_base* need = NULL;
    if (base_id) {
        for (int i = 0; i < NETC_BASELINES; i++) if (n->base[i].id == base_id) need = &n->base[i];
        if (!need) { a->failed = 1; return; }             /* reported as SF_BASE_MISSING */
    }
    netc_base* outb = NULL;
    for (int i = 0; i < NETC_BASELINES; i++) {
        netc_base* b = &n->base[i];
        if (b == need) continue;
        if (!outb || b->id < outb->id) outb = b;
    }
    if (outb->cap < raw_len || !outb->data) {
        uint8_t* d = (uint8_t*)realloc(outb->data, raw_len ? raw_len : 1);
        if (!d) return;
        outb->data = d;
        outb->cap = raw_len;
    }
    uint8_t* out = outb->data;
    outb->id = 0;
    int ok = 1;
    if (flags & FF_COMPRESSED) ok = sg_netc_lz_decompress(a->data, comp_len, out, raw_len) == 0;
    else if (raw_len) memcpy(out, a->data, raw_len);
    if (ok && need) {
        uint32_t common = raw_len < need->len ? raw_len : need->len;
        const uint8_t* bd = need->data;
        uint32_t i = 0;
        for (; i + 8 <= common; i += 8) {
            uint64_t x, y;
            memcpy(&x, out + i, 8); memcpy(&y, bd + i, 8);
            x ^= y;
            memcpy(out + i, &x, 8);
        }
        for (; i < common; i++) out[i] ^= bd[i];
    }
    if (!ok || sg_netc_hash64(out, raw_len) != hash) { a->failed = 1; return; }   /* ask for a full snapshot */
    outb->id = id;
    outb->len = raw_len;
    outb->tick = tick;
    n->latest_complete = id;
    for (int i = 0; i < NETC_ASSEMBLIES; i++)            /* older assemblies are obsolete now */
        if (n->as[i].id && n->as[i].id <= id) { n->as[i].id = 0; n->as[i].status_pending = 0; }
    n->snaps_received++;
    netc_peer* p = &n->peers[0];
    p->last_snap_bytes = raw_len;
    p->last_snap_wire = comp_len;
    p->last_snap_tick = tick;
    if (tick > n->server_tick) n->server_tick = tick;
    EMIT(on_snapshot, tick, out, raw_len);
}

/* ------------------------------------------------------------------ incoming data */

static void deliver_msg(sg_netc* n, netc_peer* p, uint8_t kind, const uint8_t* d, uint32_t len)
{
    if (kind == MK_USER) {
        p->msgs_received++;
        EMIT(on_message, n->role == SG_NETC_ROLE_HOST ? p->slot : 0u, d, len);
        return;
    }
    if (n->role != SG_NETC_ROLE_CLIENT) return;            /* system messages only flow host → client */
    if (kind == MK_JOINED && len >= 6) {
        uint32_t slot = d[0] | (uint32_t)d[1] << 8;
        uint16_t gen = (uint16_t)(d[2] | (d[3] << 8));
        uint32_t platform = d[4], nl = d[5];
        if (6 + nl > len || nl >= SG_NETC_NAME_MAX) return;
        char name[SG_NETC_NAME_MAX];
        memcpy(name, d + 6, nl);
        name[nl] = 0;
        roster_set(n, slot, gen, name, platform);
        EMIT(on_player_joined, slot, gen, name);
    } else if (kind == MK_LEFT && len >= 3) {
        uint32_t slot = d[0] | (uint32_t)d[1] << 8;
        if (slot >= n->cap || !n->players[slot].connected) return;
        n->players[slot].connected = 0;
        EMIT(on_player_left, slot, (uint32_t)d[2]);
    }
}

/* in order: parts (MK_MORE) are appended until the last one, then the whole message is delivered */
static void deliver_part(sg_netc* n, netc_peer* p, uint8_t kind, const uint8_t* d, uint32_t len)
{
    if (!(kind & MK_MORE) && !p->part_len && !p->part_bad) { deliver_msg(n, p, kind, d, len); return; }
    if (!p->part_bad) {
        if ((uint64_t)p->part_len + len > n->cfg.max_message) p->part_bad = 1;
        else {
            if (p->part_len + len > p->part_cap) {
                uint32_t nc = p->part_cap ? p->part_cap : 4096;
                while (nc < p->part_len + len) nc *= 2;
                uint8_t* nb = (uint8_t*)realloc(p->part_buf, nc);
                if (!nb) p->part_bad = 1;
                else { p->part_buf = nb; p->part_cap = nc; }
            }
            if (!p->part_bad) { memcpy(p->part_buf + p->part_len, d, len); p->part_len += len; }
        }
    }
    if (kind & MK_MORE) return;
    uint32_t total = p->part_len;
    int bad = p->part_bad;
    p->part_len = 0;
    p->part_bad = 0;
    if (!bad) deliver_msg(n, p, (uint8_t)(kind & ~MK_MORE), p->part_buf, total);   /* too big: dropped whole */
}

static void recv_msg(sg_netc* n, netc_peer* p, rbuf* r)
{
    uint16_t id = (uint16_t)r16(r);
    uint8_t kind = (uint8_t)r8(r);
    uint32_t len = r16(r);
    const uint8_t* d = rbytes(r, len);
    if (!d || len > NETC_MSG_PART) { r->bad = 1; return; }
    p->ack_pending = 1;
    if (id == p->in_next_id) {
        p->in_next_id++;
        deliver_part(n, p, kind, d, len);
        if (!p->active) return;
        for (;;) {                                           /* drain buffered successors */
            netc_inmsg* m = &p->in[p->in_next_id % NETC_MSG_WINDOW];
            if (!m->present) break;
            p->in_next_id++;
            m->present = 0;
            uint8_t* md = m->data;
            m->data = NULL;
            deliver_part(n, p, m->kind, md, m->len);
            free(md);
            if (!p->active) return;
        }
    } else if (seq16_gt(id, p->in_next_id) && (uint16_t)(id - p->in_next_id) < NETC_MSG_WINDOW) {
        netc_inmsg* m = &p->in[id % NETC_MSG_WINDOW];
        if (m->present) return;
        m->data = (uint8_t*)malloc(len ? len : 1);
        if (!m->data) return;
        memcpy(m->data, d, len);
        m->len = (uint16_t)len;
        m->kind = kind;
        m->present = 1;
    }
}

static void host_inputs(sg_netc* n, netc_peer* p, rbuf* r)
{
    uint32_t count = r8(r), isz = r16(r);
    if (r->bad || isz != n->cfg.input_size || count == 0 || count > NETC_REDUNDANCY) { r->bad = 1; return; }
    uint64_t ticks[NETC_REDUNDANCY];
    const uint8_t* data[NETC_REDUNDANCY];
    for (uint32_t i = 0; i < count; i++) {
        ticks[i] = r64(r);
        data[i] = rbytes(r, isz);
        if (!data[i]) return;
    }
    for (uint32_t i = 1; i < count; i++) {                   /* insertion sort ascending by tick */
        uint64_t t = ticks[i];
        const uint8_t* dp = data[i];
        uint32_t j = i;
        while (j > 0 && ticks[j - 1] > t) { ticks[j] = ticks[j - 1]; data[j] = data[j - 1]; j--; }
        ticks[j] = t;
        data[j] = dp;
    }
    for (uint32_t i = 0; i < count; i++) {
        if (p->has_input && ticks[i] <= p->last_input_tick) { p->inputs_dup++; continue; }
        p->has_input = 1;
        p->last_input_tick = ticks[i];
        p->inputs_received++;
        EMIT(on_input, p->slot, ticks[i], data[i], isz);
        if (!p->active) return;
    }
}

static void recv_data(sg_netc* n, netc_peer* p, rbuf* r)
{
    uint32_t seq = r32(r);
    uint16_t msg_ack = (uint16_t)r16(r);
    if (r->bad) return;
    p->last_recv = n->now;
    if (!p->recv_any) { p->recv_any = 1; p->recv_highest = seq; p->win_expected = 1; p->win_received = 1; }
    else {
        if ((int32_t)(seq - p->recv_highest) > 0) { p->win_expected += seq - p->recv_highest; p->recv_highest = seq; }
        if (p->win_received < p->win_expected) p->win_received++;
    }
    if (n->now - p->win_start >= 1000.0 && p->win_expected >= 16) {
        float l = 1.0f - (float)p->win_received / (float)p->win_expected;
        p->loss_in = p->loss_in * 0.5f + l * 0.5f;
        p->win_expected = p->win_received = 0;
        p->win_start = n->now;
    }
    msg_acked(p, msg_ack);
    while (!r->bad && r->pos < r->len && p->active) {
        uint32_t ch = r8(r);
        switch (ch) {
        case CH_MSG: recv_msg(n, p, r); break;
        case CH_INPUT:
            if (n->role != SG_NETC_ROLE_HOST) { r->bad = 1; break; }
            host_inputs(n, p, r);
            break;
        case CH_FRAG:
            if (n->role != SG_NETC_ROLE_CLIENT) { r->bad = 1; break; }
            client_frag(n, r);
            break;
        case CH_STATUS:
            if (n->role != SG_NETC_ROLE_HOST) { r->bad = 1; break; }
            host_status(n, p, r);
            break;
        case CH_INPUT_ACK: {
            uint64_t t = r64(r);
            if (r->bad || n->role != SG_NETC_ROLE_CLIENT) { r->bad = 1; break; }
            if (!n->input_acked_valid || t > n->input_acked) { n->input_acked = t; n->input_acked_valid = 1; }
            break;
        }
        case CH_DGRAM: {
            uint32_t dl = r16(r);
            const uint8_t* dd = rbytes(r, dl);
            if (!dd) break;
            EMIT(on_datagram, n->role == SG_NETC_ROLE_HOST ? p->slot : 0u, dd, dl);
            break;
        }
        case CH_PING:
            p->pong_value = r32(r);
            p->pong_pending = 1;
            p->pong_at = n->now;
            break;
        case CH_PONG: {
            uint32_t v = r32(r), held = r16(r), loss = r16(r);
            if (r->bad) break;
            double rtt = (double)(uint32_t)(now32(n) - v) - (double)held;
            if (rtt < 0) rtt = 0;
            if (rtt < 60000.0) {
                p->rtt_ms = p->rtt_valid ? (float)(p->rtt_ms * 0.8 + rtt * 0.2) : (float)rtt;
                p->rtt_valid = 1;
            }
            p->loss_out = (float)loss / 10000.0f;
            break;
        }
        default: r->bad = 1; break;
        }
    }
}

/* ------------------------------------------------------------------ handshake */

static void send_reject(sg_netc* n, uint32_t tp, const sg_net_addr* addr, uint32_t nonce, uint32_t reason)
{
    uint8_t buf[16];
    wbuf w = { buf, 0, sizeof buf };
    write_header(&w, PT_REJECT);
    w32(&w, nonce);
    w8(&w, reason);
    raw_send(n, NULL, tp, addr, buf, w.len, 0);
}

/* WELCOME: u32 nonce · u32 token · u16 slot · u16 generation · u16 tick_rate · u16 max_players · u64 server_tick */
static void send_welcome(sg_netc* n, netc_peer* p)
{
    uint8_t buf[40];
    wbuf w = { buf, 0, sizeof buf };
    write_header(&w, PT_WELCOME);
    w32(&w, p->nonce);
    w32(&w, p->token);
    w16(&w, p->slot);
    w16(&w, p->generation);
    w16(&w, n->cfg.tick_rate);
    w16(&w, n->cfg.max_players);
    w64(&w, n->server_tick);
    raw_send(n, p, p->tp, &p->addr, buf, w.len, 0);
}

static netc_peer* host_find(sg_netc* n, uint32_t tp, const sg_net_addr* addr)
{
    for (uint32_t s = 1; s < n->cap; s++) {
        netc_peer* p = &n->peers[s];
        if (p->active && p->tp == tp && sg_net_addr_equal(&p->addr, addr)) return p;
    }
    return NULL;
}

static char g_seat[SG_NETC_MAX_PLAYERS][SG_NETC_NAME_MAX];
static uint32_t g_seats;               /* the highest one that was ever taken */
void sg_netc_expect(uint32_t slot, const char* name)
{
    if (!slot || slot >= SG_NETC_MAX_PLAYERS) return;
    snprintf(g_seat[slot], sizeof g_seat[slot], "%s", name ? name : "");
    if (slot > g_seats) g_seats = slot;
}
const char* sg_netc_expected(uint32_t slot) { return slot && slot <= g_seats ? g_seat[slot] : NULL; }

/* their own seat again, else one that is nobody's, else any */
static uint32_t free_seat(const sg_netc* n, const char* name)
{
    for (int how = 0; how < 3; how++)
        for (uint32_t s = 1; s < n->cap; s++) {
            if (n->peers[s].active) continue;
            const char* was = s < SG_NETC_MAX_PLAYERS ? g_seat[s] : "";
            if (how == 0 ? name[0] && !strcmp(was, name) : how == 1 ? !was[0] : 1) return s;
        }
    return 0;
}

/* HELLO: u32 nonce · u64 content_hash · u16 input_size · u8 name_len · name · u8 platform · u32 guest · u32 knock */
static void host_hello(sg_netc* n, uint32_t tp, const sg_net_addr* addr, uint32_t version, rbuf* r)
{
    uint32_t nonce = r32(r);
    uint64_t hash = r64(r);
    uint32_t isz = r16(r);
    uint32_t nl = r8(r);
    const uint8_t* nm = rbytes(r, nl);
    if (r->bad || !nm) return;
    uint32_t platform = r->pos < r->len ? r8(r) : SG_NET_PLATFORM_MACOS;
    uint32_t guest = r->pos + 8 <= r->len ? r32(r) : 0, knock = guest ? r32(r) : 0;
    { char a[64]; sg_net_addr_string(addr, a, sizeof a); NDBG("host: HELLO from %s (tp %u, nonce %08x, version %u)", a, tp, nonce, version); }
    if (version != SG_NETC_PROTOCOL_VERSION) { send_reject(n, tp, addr, nonce, SG_NETC_REASON_REJECT_VERSION); return; }

    netc_peer* old = host_find(n, tp, addr);
    if (old) {
        if (old->nonce == nonce) { send_welcome(n, old); return; }  /* WELCOME was lost */
        host_drop(n, old->slot, SG_NETC_REASON_REPLACED);            /* same endpoint, new session */
    }
    if (n->closed) { NDBG("host: closed, no answer"); return; }
    if (hash != n->cfg.content_hash) { send_reject(n, tp, addr, nonce, SG_NETC_REASON_REJECT_CONTENT); return; }
    if (isz != n->cfg.input_size) { send_reject(n, tp, addr, nonce, SG_NETC_REASON_REJECT_INPUT); return; }
    /* A guest that got no answer in time tries again from another port: a host that was late finds both tries waiting. The
       older one is nobody any more (it would keep a second seat until it times out); one that comes after the newer is stale */
    for (uint32_t s = 1; guest && s < n->cap; s++) {
        netc_peer* q = &n->peers[s];
        if (!q->active || q->guest != guest || q->knock == knock) continue;
        if ((int32_t)(knock - q->knock) < 0) { NDBG("host: an older try of the guest in slot %u, no answer", s); return; }
        host_drop(n, s, SG_NETC_REASON_REPLACED);
    }
    char name[SG_NETC_NAME_MAX];
    if (nl >= sizeof name) nl = (uint32_t)sizeof name - 1;
    memcpy(name, nm, nl);
    name[nl] = 0;
    uint32_t slot = free_seat(n, name);
    if (!slot) { NDBG("host: full"); send_reject(n, tp, addr, nonce, SG_NETC_REASON_REJECT_FULL); return; }

    netc_peer* p = &n->peers[slot];
    peer_reset(p);
    peer_init(n, p);
    p->tp = tp;
    p->addr = *addr;
    p->nonce = nonce;
    p->guest = guest;
    p->knock = knock;
    p->platform = platform;
    do p->token = (uint32_t)rng_next(&n->rng); while (!p->token);
    p->slot = slot;
    if (++n->slot_gen[slot] == 0) n->slot_gen[slot] = 1;
    p->generation = n->slot_gen[slot];
    snprintf(p->name, sizeof p->name, "%s", name);
    sg_netc_expect(slot, name);
    roster_set(n, slot, p->generation, p->name, platform);
    send_welcome(n, p);

    /* roster to the newcomer (host, others, itself), join notice to everyone else */
    uint8_t m[6 + SG_NETC_NAME_MAX];
    uint32_t ml;
    for (uint32_t s = 0; s < n->cap; s++) {
        if (!n->players[s].connected) continue;
        put_joined(m, &ml, s, n->players[s].generation, n->players[s].name, n->players[s].platform);
        msg_queue(p, MK_JOINED, m, ml);
    }
    put_joined(m, &ml, slot, p->generation, p->name, platform);
    for (uint32_t s = 1; s < n->cap; s++)
        if (s != slot && n->peers[s].active) msg_queue(&n->peers[s], MK_JOINED, m, ml);
    EMIT(on_player_joined, slot, p->generation, p->name);
}

static void send_hello(sg_netc* n)
{
    uint8_t buf[80];
    wbuf w = { buf, 0, sizeof buf };
    write_header(&w, PT_HELLO);
    w32(&w, n->nonce);
    w64(&w, n->cfg.content_hash);
    w16(&w, n->cfg.input_size);
    uint32_t nl = (uint32_t)strlen(n->name);
    w8(&w, nl);
    wbytes(&w, n->name, nl);
    w8(&w, n->cfg.platform);
    if (n->cfg.guest) { w32(&w, n->cfg.guest); w32(&w, n->cfg.knock); }
    n->last_hello = n->now;
    { char a[64]; sg_net_addr_string(&n->peers[0].addr, a, sizeof a); NDBG("client: HELLO to %s (nonce %08x)", a, n->nonce); }
    raw_send(n, &n->peers[0], n->peers[0].tp, &n->peers[0].addr, buf, w.len, 0);
}

static void client_packet(sg_netc* n, uint32_t type, rbuf* r)
{
    netc_peer* p = &n->peers[0];
    if (n->state == SG_NETC_STATE_DISCONNECTED) return;
    if (type == PT_WELCOME) {
        uint32_t nonce = r32(r), token = r32(r), slot = r16(r), gen = r16(r), rate = r16(r), maxp = r16(r);
        uint64_t tick = r64(r);
        if (r->bad || nonce != n->nonce || n->state != SG_NETC_STATE_CONNECTING) return;
        if (slot == 0 || slot >= maxp || !slots_reserve(n, maxp)) return;
        n->state = SG_NETC_STATE_CONNECTED;
        p->token = token;
        p->generation = (uint16_t)gen;
        p->last_recv = n->now;
        n->local_slot = slot;
        n->server_tick = tick;
        EMIT(on_connected, slot, gen, rate, tick);
    } else if (type == PT_REJECT) {
        uint32_t nonce = r32(r), reason = r8(r);
        if (r->bad || nonce != n->nonce || n->state != SG_NETC_STATE_CONNECTING) return;
        client_disconnect(n, reason);
    } else if (type == PT_DISCONNECT) {
        uint32_t token = r32(r), reason = r8(r);
        NDBG("client: DISCONNECT received (reason %u, token %s)", reason, token == p->token ? "ours" : "stale");
        if (r->bad || n->state != SG_NETC_STATE_CONNECTED || token != p->token) return;
        client_disconnect(n, reason ? reason : SG_NETC_REASON_HOST_SHUTDOWN);
    } else if (type == PT_DATA) {
        if (n->state != SG_NETC_STATE_CONNECTED) return;
        uint32_t token = r32(r);
        if (r->bad || token != p->token) return;
        recv_data(n, p, r);
    } else if (type == PT_KEEPALIVE) {                    /* the host is stuck, not gone */
        uint32_t token = r32(r);
        if (!r->bad && n->state == SG_NETC_STATE_CONNECTED && token == p->token) p->last_recv = n->now;
    }
}

static void host_packet(sg_netc* n, uint32_t tp, const sg_net_addr* from, uint32_t version, uint32_t type, rbuf* r)
{
    if (type == PT_HELLO) { host_hello(n, tp, from, version, r); return; }
    if (version != SG_NETC_PROTOCOL_VERSION) return;
    if (type != PT_DATA && type != PT_DISCONNECT && type != PT_KEEPALIVE) return;
    uint32_t token = r32(r);
    if (r->bad) return;
    netc_peer* p = host_find(n, tp, from);
    if (type == PT_KEEPALIVE) { if (p && p->token == token) p->last_recv = n->now; return; }   /* the client is stuck, not gone */
    if (!p || p->token != token) {
        /* a session we dropped (it went quiet past the timeout) still talking: tell it at once, so it rejoins now
           instead of timing out on its own 5 s later */
        if (type == PT_DATA && token && n->now - n->last_unknown_notice > 50.0) {
            n->last_unknown_notice = n->now;
            uint8_t buf[16];
            wbuf w = { buf, 0, sizeof buf };
            write_header(&w, PT_DISCONNECT);
            w32(&w, token);
            w8(&w, SG_NETC_REASON_TIMEOUT);
            NDBG("host: DISCONNECT (reason 2) to a dropped session's packets");
            raw_send(n, NULL, tp, from, buf, w.len, 1);
        }
        return;
    }
    if (type == PT_DISCONNECT) host_drop(n, p->slot, SG_NETC_REASON_LEFT);
    else recv_data(n, p, r);
}

/* our own UDP socket: not Steam's, not a data channel's */
static int udp_tp(const sg_netc* n, uint32_t tp)
{
    return n->udp && n->tps[tp].t.path == SG_NET_PATH_UDP && n->tps[tp].t.name && !strcmp(n->tps[tp].t.name, "udp");
}

void sg_netc_set_foreign(sg_netc* n, sg_netc_foreign_fn fn, void* user) { if (n) { n->foreign = fn; n->foreign_user = user; } }
void sg_netc_set_open(sg_netc* n, int open) { if (n) n->closed = !open; }

void sg_netc_set_content_hash(sg_netc* n, uint64_t hash) { if (n) n->cfg.content_hash = hash; }

int sg_netc_player_address(const sg_netc* n, uint32_t slot, char* out, size_t cap)
{
    if (cap) out[0] = 0;
    if (!n || !slot || slot >= n->cap || !n->peers[slot].active || !udp_tp(n, n->peers[slot].tp)) return 0;
    sg_net_addr_string(&n->peers[slot].addr, out, cap);
    return 1;
}

int sg_netc_player_addr(const sg_netc* n, uint32_t slot, sg_net_addr* out)
{
    memset(out, 0, sizeof *out);
    if (!n || slot >= n->cap || !n->peers[slot].active) return 0;
    *out = n->peers[slot].addr;
    return 1;
}

int sg_netc_foreign_send(sg_netc* n, const sg_net_addr* to, const void* bytes, uint32_t len)
{
    if (!n || !to || len > NETC_MTU) return -1;
    for (uint32_t tp = 0; tp < n->tp_count; tp++) if (udp_tp(n, tp)) return n->tps[tp].t.send(n->tps[tp].t.user, to, bytes, len);
    return -1;
}

static void receive_all(sg_netc* n)
{
    uint8_t buf[2048];
    for (uint32_t tp = 0; tp < n->tp_count; tp++) {
        sg_net_transport* t = &n->tps[tp].t;
        if (!t->recv) continue;
        for (int i = 0; i < 1000000; i++) {
            sg_net_addr from;
            memset(&from, 0, sizeof from);
            int len = (int)t->recv(t->user, &from, buf, sizeof buf);
            if (len < 0) break;
            n->bytes_in += (uint32_t)len;
            n->packets_in++;
            if (len < 4 || len > NETC_MTU) continue;
            rbuf r = { buf, (uint32_t)len, 0, 0 };
            uint32_t magic = r16(&r), version = r8(&r), type = r8(&r);
            if (magic != NETC_MAGIC) {
                if (n->foreign && n->role == SG_NETC_ROLE_HOST && udp_tp(n, tp)) n->foreign(n->foreign_user, &from, buf, (uint32_t)len);
                continue;
            }
            if (n->role == SG_NETC_ROLE_HOST) {
                host_packet(n, tp, &from, version, type, &r);
                netc_peer* p = host_find(n, tp, &from);
                if (p) { p->bytes_in += (uint32_t)len; p->packets_in++; }
            } else {
                if (tp != n->peers[0].tp || !sg_net_addr_equal(&from, &n->peers[0].addr) || version != SG_NETC_PROTOCOL_VERSION) continue;
                n->peers[0].bytes_in += (uint32_t)len;
                n->peers[0].packets_in++;
                client_packet(n, type, &r);
            }
            if (!n->tps[tp].t.recv) break;
        }
    }
}

/* ------------------------------------------------------------------ lifetime */

static void apply_defaults(sg_netc_config* c, const sg_netc_config* in)
{
    memset(c, 0, sizeof *c);
    if (in) memcpy(c, in, in->size && in->size < sizeof *c ? in->size : sizeof *c);
    c->size = sizeof *c;
    if (!c->max_players) c->max_players = 8;
    if (c->max_players < 2) c->max_players = 2;
    if (!c->tick_rate) c->tick_rate = 60;
    if (!c->input_size) c->input_size = 128;
    if (!c->bandwidth) c->bandwidth = 2u << 20;
    if (!c->timeout_ms && getenv("SGPU_NET_TIMEOUT_MS")) c->timeout_ms = (uint32_t)atoi(getenv("SGPU_NET_TIMEOUT_MS"));
    if (!c->timeout_ms) c->timeout_ms = 5000;
    if (!c->snapshot_history) c->snapshot_history = 8;
    if (c->snapshot_history < 2) c->snapshot_history = 2;
    if (c->snapshot_history > 64) c->snapshot_history = 64;
    if (!c->max_snapshot_bytes) c->max_snapshot_bytes = 64u << 20;
    if (!c->max_message) c->max_message = 1u << 20;
}

uint32_t sg_netc_guest_number(void)
{
    static uint64_t calls;
    uint64_t rng = (uint64_t)(clock_ms() * 1000.0) ^ ((uint64_t)(uintptr_t)&rng << 16) ^ (++calls << 32);
#if defined(_WIN32)
    rng ^= (uint64_t)GetCurrentProcessId() << 40;
#elif !defined(SGPU_WEB)
    rng ^= (uint64_t)getpid() << 40;
#endif
    uint32_t v;
    do v = (uint32_t)rng_next(&rng); while (!v);
    return v;
}

static sg_netc* netc_alloc(const sg_netc_config* cfg, int role)
{
    sg_netc* n = (sg_netc*)calloc(1, sizeof *n);
    if (!n) return NULL;
    apply_defaults(&n->cfg, cfg);
    n->role = role;
    n->start = n->now = clock_ms();
    n->rate_at = n->now;
    n->last_poll = n->now;   /* a long load between creating and the first poll is a stall too */
    snprintf(n->name, sizeof n->name, "%s", (cfg && cfg->name) ? cfg->name : (role == SG_NETC_ROLE_HOST ? "host" : "player"));
    n->cfg.name = n->name;
    n->cfg.bind_address = NULL;
    n->cfg.transports = NULL;
    n->cfg.transport_count = 0;
    n->rng = (uint64_t)(n->now * 1000.0) ^ ((uint64_t)(uintptr_t)n << 16);
#if defined(_WIN32)
    n->rng ^= (uint64_t)GetCurrentProcessId() << 40;
#else
    n->rng ^= (uint64_t)getpid() << 40;
#endif
    rng_next(&n->rng);
    n->sim_rng = n->rng ^ 0xA5A5A5A5ull;
    uint32_t cap = role == SG_NETC_ROLE_HOST ? n->cfg.max_players : 1;
    n->peers = (netc_peer*)calloc(cap, sizeof *n->peers);
    if (!n->peers || !slots_reserve(n, cap)) { free(n->peers); free(n->players); free(n->slot_gen); free(n); return NULL; }
    return n;
}

static int add_transport(sg_netc* n, const sg_net_transport* t)
{
    if (!t || n->tp_count >= SG_NETC_MAX_TRANSPORTS) return -1;
    netc_tp* x = &n->tps[n->tp_count];
    memset(x, 0, sizeof *x);
    memcpy(&x->t, t, t->size && t->size < sizeof x->t ? t->size : sizeof x->t);
    x->t.size = sizeof x->t;
    if (!x->t.path) x->t.path = SG_NET_PATH_CUSTOM;
    return (int)n->tp_count++;
}

sg_result sg_netc_add_transport(sg_netc* n, const sg_net_transport* t)
{
    if (!n || !t || !t->send || !t->recv) return fail(SG_ERROR_INVALID_ARG, "net: bad transport");
    int i = add_transport(n, t);
    return i < 0 ? fail(SG_ERROR, "net: too many transports (%u)", SG_NETC_MAX_TRANSPORTS) : SG_OK;
}

struct sg_net_udp* sg_netc_udp(sg_netc* n) { return n ? n->udp : NULL; }

sg_result sg_netc_host(const sg_netc_config* cfg, sg_netc** out)
{
    if (!out) return fail(SG_ERROR_INVALID_ARG, "net: out is NULL");
    *out = NULL;
    if (cfg && cfg->input_size > SG_NETC_MAX_INPUT) return fail(SG_ERROR_INVALID_ARG, "net: input_size %u > %u", cfg->input_size, SG_NETC_MAX_INPUT);
    sg_netc* n = netc_alloc(cfg, SG_NETC_ROLE_HOST);
    if (!n) return fail(SG_ERROR, "net: out of memory");
    n->hist_count = n->cfg.snapshot_history;
    n->hist = (netc_snap**)calloc(n->hist_count, sizeof *n->hist);
    if (!n->hist) { sg_netc_destroy(n); return fail(SG_ERROR, "net: out of memory"); }

    if (!(n->cfg.flags & SG_NETC_NO_UDP)) {
        const char* bind_addr = cfg ? cfg->bind_address : NULL;
        sg_result r = sg_net_udp_open(bind_addr, n->cfg.port, 0, &n->udp);
        if (r != SG_OK) {
            sg_netc_destroy(n);
            if (r == SG_ERROR_INVALID_ARG) return fail(r, "net: bad bind address '%s'", bind_addr);
            return fail(SG_ERROR_IO, "net: cannot bind UDP port %u", cfg ? cfg->port : 0);
        }
        sg_net_transport t;
        sg_net_udp_transport(n->udp, &t);
        add_transport(n, &t);
        n->local_port = sg_net_udp_port(n->udp);
    }
    for (uint32_t i = 0; cfg && cfg->size >= offsetof(sg_netc_config, transports) + sizeof cfg->transports && i < cfg->transport_count; i++)
        add_transport(n, &cfg->transports[i]);
    if (!n->tp_count) { sg_netc_destroy(n); return fail(SG_ERROR_INVALID_ARG, "net: no transport to host on"); }
    n->state = SG_NETC_STATE_CONNECTED;
    ka_start(n);
    n->local_slot = 0;
    n->slot_gen[0] = 1;
    roster_set(n, 0, 1, n->name, n->cfg.platform);
    *out = n;
    return SG_OK;
}

static sg_result client_start(sg_netc* n, sg_netc** out)
{
    n->input_ring = (uint8_t*)calloc(NETC_REDUNDANCY, n->cfg.input_size);
    if (!n->input_ring) { sg_netc_destroy(n); return fail(SG_ERROR, "net: out of memory"); }
    peer_init(n, &n->peers[0]);
    do n->nonce = (uint32_t)rng_next(&n->rng); while (!n->nonce);
    n->state = SG_NETC_STATE_CONNECTING;
    n->connect_start = n->now;
    ka_start(n);
    send_hello(n);
    *out = n;
    return SG_OK;
}

sg_result sg_netc_join(const sg_netc_config* cfg, const char* address, uint16_t port, sg_netc** out)
{
    if (!out || !address) return fail(SG_ERROR_INVALID_ARG, "net: NULL argument");
    *out = NULL;
    if (cfg && cfg->input_size > SG_NETC_MAX_INPUT) return fail(SG_ERROR_INVALID_ARG, "net: input_size %u > %u", cfg->input_size, SG_NETC_MAX_INPUT);
    sg_net_addr host;
    if (!sg_net_udp_resolve(address, port ? port : SG_NETC_DEFAULT_PORT, &host)) return fail(SG_ERROR_IO, "net: cannot resolve '%s'", address);
    sg_netc* n = netc_alloc(cfg, SG_NETC_ROLE_CLIENT);
    if (!n) return fail(SG_ERROR, "net: out of memory");
    int family = host.data[1] == 6 ? 6 : 4;
    if (sg_net_udp_open(NULL, n->cfg.port, family, &n->udp) != SG_OK) { sg_netc_destroy(n); return fail(SG_ERROR_IO, "net: cannot open UDP socket"); }
    sg_net_transport t;
    sg_net_udp_transport(n->udp, &t);
    n->peers[0].tp = (uint32_t)add_transport(n, &t);
    n->peers[0].addr = host;
    n->local_port = sg_net_udp_port(n->udp);
    return client_start(n, out);
}

sg_result sg_netc_join_via(const sg_netc_config* cfg, const sg_net_transport* transport, const sg_net_addr* host, sg_netc** out)
{
    if (!out || !transport || !host || !transport->send || !transport->recv) return fail(SG_ERROR_INVALID_ARG, "net: NULL argument");
    *out = NULL;
    if (cfg && cfg->input_size > SG_NETC_MAX_INPUT) return fail(SG_ERROR_INVALID_ARG, "net: input_size %u > %u", cfg->input_size, SG_NETC_MAX_INPUT);
    sg_netc* n = netc_alloc(cfg, SG_NETC_ROLE_CLIENT);
    if (!n) return fail(SG_ERROR, "net: out of memory");
    n->peers[0].tp = (uint32_t)add_transport(n, transport);
    n->peers[0].addr = *host;
    return client_start(n, out);
}

void sg_netc_destroy(sg_netc* n)
{
    if (!n) return;
    ka_stop(n);
    n->now = clock_ms();
    if (n->tp_count) {
        flush_delayed(n);
        if (n->role == SG_NETC_ROLE_HOST) {
            for (uint32_t s = 1; s < n->cap; s++)
                if (n->peers[s].active) send_disconnect(n, &n->peers[s], SG_NETC_REASON_HOST_SHUTDOWN);
        } else if (n->state == SG_NETC_STATE_CONNECTED) {
            send_disconnect(n, &n->peers[0], SG_NETC_REASON_LEFT);
        }
    }
    sg_net_udp_close(n->udp);
    if (n->peers) for (uint32_t s = 0; s < (n->role == SG_NETC_ROLE_HOST ? n->cap : 1); s++) peer_reset(&n->peers[s]);
    if (n->hist) {
        for (uint32_t i = 0; i < n->hist_count; i++) snap_unref(n->hist[i]);
        free(n->hist);
    }
    free(n->input_ring);
    for (int i = 0; i < NETC_ASSEMBLIES; i++) { free(n->as[i].data); free(n->as[i].have); }
    for (int i = 0; i < NETC_BASELINES; i++) free(n->base[i].data);
    free(n->delayed);
    free(n->peers);
    free(n->players);
    free(n->slot_gen);
    free(n);
}

/* ------------------------------------------------------------------ poll */

static void update_rates(sg_netc* n)
{
    double dt = n->now - n->rate_at;
    if (dt < 500.0) return;
    n->rate_in = (float)((n->bytes_in - n->rate_in_mark) * 1000.0 / dt);
    n->rate_out = (float)((n->bytes_out - n->rate_out_mark) * 1000.0 / dt);
    n->rate_in_mark = n->bytes_in;
    n->rate_out_mark = n->bytes_out;
    n->rate_at = n->now;
    for (uint32_t s = 0; s < npeers(n); s++) {
        netc_peer* p = &n->peers[s];
        if (!p->active) continue;
        double pdt = n->now - p->rate_at;
        if (pdt <= 0) continue;
        p->rate_in = (float)((p->bytes_in - p->rate_in_mark) * 1000.0 / pdt);
        p->rate_out = (float)((p->bytes_out - p->rate_out_mark) * 1000.0 / pdt);
        p->rate_in_mark = p->bytes_in;
        p->rate_out_mark = p->bytes_out;
        p->rate_at = n->now;
    }
}

void sg_netc_poll(sg_netc* n, const sg_netc_callbacks* cb, void* user)
{
    if (!n) return;
    const sg_netc_callbacks* prev_cb = n->cb;
    void* prev_user = n->user;
    n->cb = cb;
    n->user = user;
    n->now = clock_ms();
    /* this endpoint wasn't polled for a long time (the game was loading, a debugger stopped it): that silence is ours,
       not the peers'. Shift their clocks so nobody is timed out for it; real silence still times out. */
    if (n->last_poll > 0 && n->now - n->last_poll > n->cfg.timeout_ms * 0.5) {
        double gap = n->now - n->last_poll;
        NDBG("%s: not polled for %.0f ms: not counted against peers", n->role == SG_NETC_ROLE_HOST ? "host" : "client", gap);
        for (uint32_t s = 0; s < npeers(n); s++) if (n->peers[s].active) n->peers[s].last_recv += gap;
        n->connect_start += gap;
    }
    n->last_poll = n->now;
    flush_delayed(n);
    receive_all(n);
    n->now = clock_ms();

    if (n->role == SG_NETC_ROLE_HOST) {
        for (uint32_t s = 1; s < n->cap; s++) {
            netc_peer* p = &n->peers[s];
            if (!p->active) continue;
            if (p->kick_pending) { host_drop(n, s, SG_NETC_REASON_KICKED); continue; }
            if (n->now - p->last_recv > peer_timeout(n, p)) { host_drop(n, s, SG_NETC_REASON_TIMEOUT); continue; }
            host_pump(n, p);
            peer_flush(n, p);
        }
    } else if (n->state == SG_NETC_STATE_CONNECTING) {
        if (n->now - n->connect_start > n->cfg.timeout_ms) client_disconnect(n, SG_NETC_REASON_CONNECT_TIMEOUT);
        else if (n->now - n->last_hello >= NETC_HELLO_MS) send_hello(n);
    } else if (n->state == SG_NETC_STATE_CONNECTED) {
        netc_peer* p = &n->peers[0];
        if (n->now - p->last_recv > peer_timeout(n, p)) client_disconnect(n, SG_NETC_REASON_TIMEOUT);
        else peer_flush(n, p);
    }
    flush_delayed(n);
    update_rates(n);
    ka_refresh(n);
    n->cb = prev_cb;
    n->user = prev_user;
}

/* ------------------------------------------------------------------ sends */

sg_result sg_netc_send_input(sg_netc* n, uint64_t tick, const void* bytes, uint32_t len)
{
    if (!n || !bytes) return fail(SG_ERROR_INVALID_ARG, "net: NULL argument");
    if (n->role != SG_NETC_ROLE_CLIENT) return fail(SG_ERROR_INVALID_ARG, "net: send_input is client only");
    if (len != n->cfg.input_size) return fail(SG_ERROR_INVALID_ARG, "net: input is %u bytes, expected %u", len, n->cfg.input_size);
    if (n->state != SG_NETC_STATE_CONNECTED) return SG_OK;
    if (n->input_count) {
        uint32_t last = (n->input_head + NETC_REDUNDANCY - 1) % NETC_REDUNDANCY;
        if (tick <= n->input_ticks[last]) return fail(SG_ERROR_INVALID_ARG, "net: input ticks must increase");
    }
    uint32_t idx = n->input_head;
    n->input_ticks[idx] = tick;
    memcpy(n->input_ring + (size_t)idx * len, bytes, len);
    n->input_head = (n->input_head + 1) % NETC_REDUNDANCY;
    if (n->input_count < NETC_REDUNDANCY) n->input_count++;
    n->now = clock_ms();
    send_opts o = { -1, NULL, 1, 1, NULL, 0 };
    peer_send(n, &n->peers[0], o);
    flush_delayed(n);
    return SG_OK;
}

static sg_result snapshot_store(sg_netc* n, uint32_t target, uint64_t tick, const void* bytes, uint32_t len);

/* Interest management: a snapshot for one client only (the host builds what that client should see). It takes the
   next id of the shared sequence, so baselines, the (snapshot, baseline) encoding cache and acks work unchanged; the
   client gets the newer of its own newest and the newest shared one. */
sg_result sg_netc_send_snapshot_to(sg_netc* n, uint32_t slot, uint64_t tick, const void* bytes, uint32_t len)
{
    if (!n || (!bytes && len)) return fail(SG_ERROR_INVALID_ARG, "net: NULL argument");
    if (n->role != SG_NETC_ROLE_HOST) return fail(SG_ERROR_INVALID_ARG, "net: send_snapshot_to is host only");
    if (slot == 0 || slot >= n->cap || !n->peers[slot].active) return fail(SG_ERROR_INVALID_ARG, "net: slot %u not connected", slot);
    return snapshot_store(n, slot, tick, bytes, len);
}

sg_result sg_netc_send_snapshot(sg_netc* n, uint64_t tick, const void* bytes, uint32_t len)
{
    if (!n || (!bytes && len)) return fail(SG_ERROR_INVALID_ARG, "net: NULL argument");
    if (n->role != SG_NETC_ROLE_HOST) return fail(SG_ERROR_INVALID_ARG, "net: send_snapshot is host only");
    return snapshot_store(n, 0, tick, bytes, len);
}

static sg_result snapshot_store(sg_netc* n, uint32_t target, uint64_t tick, const void* bytes, uint32_t len)
{
    if (len > n->cfg.max_snapshot_bytes) return fail(SG_ERROR_INVALID_ARG, "net: snapshot %u bytes > max %u", len, n->cfg.max_snapshot_bytes);
    uint32_t id = n->snap_seq + 1;
    netc_snap** ring = &n->hist[id % n->hist_count];
    netc_snap* s = *ring;
    if (s && s->refs == 1) {                     /* only the ring holds it: reuse the buffer */
        for (int k = 0; k < 4; k++) { enc_unref(s->enc[k]); s->enc[k] = NULL; }
    } else {
        snap_unref(s);                           /* still a baseline / in flight for someone */
        s = *ring = (netc_snap*)calloc(1, sizeof *s);
        if (!s) return fail(SG_ERROR, "net: out of memory");
        s->refs = 1;
    }
    if (s->cap < len || !s->data) {
        uint8_t* d = (uint8_t*)realloc(s->data, len ? len : 1);
        if (!d) { s->id = 0; return fail(SG_ERROR, "net: out of memory (%u byte snapshot)", len); }
        s->data = d;
        s->cap = len;
    }
    if (len) memcpy(s->data, bytes, len);
    s->len = len;
    s->tick = tick;
    s->hash = sg_netc_hash64(bytes, len);
    s->id = id;
    s->target = target;
    n->snap_seq = id;
    if (tick > n->server_tick) n->server_tick = tick;
    if (target) { s->refs++; snap_unref(n->peers[target].own); n->peers[target].own = s; }
    /* clients that are idle start right away; busy ones pick the newest when their transfer completes */
    n->now = clock_ms();
    for (uint32_t c = 1; c < n->cap; c++) {
        netc_peer* p = &n->peers[c];
        if (!p->active || (target && c != target)) continue;
        host_start_transfer(n, p);
    }
    return SG_OK;
}

sg_result sg_netc_send_message(sg_netc* n, int32_t slot, const void* bytes, uint32_t len)
{
    if (!n || (!bytes && len)) return fail(SG_ERROR_INVALID_ARG, "net: NULL argument");
    if (len > n->cfg.max_message) return fail(SG_ERROR_INVALID_ARG, "net: message %u bytes > max_message %u", len, n->cfg.max_message);
    if (n->role == SG_NETC_ROLE_CLIENT) {
        if (n->state != SG_NETC_STATE_CONNECTED) return fail(SG_ERROR, "net: not connected");
        return msg_queue(&n->peers[0], MK_USER, bytes, len);
    }
    if (slot < 0) {
        sg_result r = SG_OK;
        for (uint32_t s = 1; s < n->cap; s++)
            if (n->peers[s].active && msg_queue(&n->peers[s], MK_USER, bytes, len) != SG_OK) r = SG_ERROR;
        return r;
    }
    if (slot == 0 || (uint32_t)slot >= n->cap || !n->peers[slot].active) return fail(SG_ERROR_INVALID_ARG, "net: slot %d not connected", slot);
    return msg_queue(&n->peers[slot], MK_USER, bytes, len);
}

static void send_dgram(sg_netc* n, netc_peer* p, const void* bytes, uint32_t len)
{
    send_opts o = { -1, NULL, 0, 1, (const uint8_t*)bytes, len };
    uint32_t sent = peer_send(n, p, o);
    if (n->role == SG_NETC_ROLE_HOST) (void)sent;   /* peer_send charged the bucket */
}

sg_result sg_netc_send_datagram(sg_netc* n, int32_t slot, const void* bytes, uint32_t len)
{
    if (!n || (!bytes && len)) return fail(SG_ERROR_INVALID_ARG, "net: NULL argument");
    if (len > SG_NETC_MAX_DATAGRAM) return fail(SG_ERROR_INVALID_ARG, "net: datagram %u bytes > %u", len, SG_NETC_MAX_DATAGRAM);
    n->now = clock_ms();
    if (n->role == SG_NETC_ROLE_CLIENT) {
        if (n->state != SG_NETC_STATE_CONNECTED) return fail(SG_ERROR, "net: not connected");
        send_dgram(n, &n->peers[0], bytes, len);
    } else if (slot < 0) {
        for (uint32_t s = 1; s < n->cap; s++) if (n->peers[s].active) send_dgram(n, &n->peers[s], bytes, len);
    } else {
        if (slot == 0 || (uint32_t)slot >= n->cap || !n->peers[slot].active) return fail(SG_ERROR_INVALID_ARG, "net: slot %d not connected", slot);
        send_dgram(n, &n->peers[slot], bytes, len);
    }
    flush_delayed(n);
    return SG_OK;
}

void sg_netc_set_tick(sg_netc* n, uint64_t tick) { if (n) n->server_tick = tick; }

sg_result sg_netc_kick(sg_netc* n, uint32_t slot)
{
    if (!n || n->role != SG_NETC_ROLE_HOST || slot == 0 || slot >= n->cap || !n->peers[slot].active)
        return fail(SG_ERROR_INVALID_ARG, "net: cannot kick slot %u", slot);
    n->now = clock_ms();
    send_disconnect(n, &n->peers[slot], SG_NETC_REASON_KICKED);
    n->peers[slot].kick_pending = 1;
    return SG_OK;
}

/* ------------------------------------------------------------------ queries */

int32_t  sg_netc_role(const sg_netc* n) { return n ? n->role : 0; }
int32_t  sg_netc_state(const sg_netc* n) { return n ? n->state : SG_NETC_STATE_DISCONNECTED; }
uint32_t sg_netc_local_slot(const sg_netc* n) { return n ? n->local_slot : 0; }
uint16_t sg_netc_port(const sg_netc* n) { return n ? n->local_port : 0; }

int32_t sg_netc_player(const sg_netc* n, uint32_t slot, uint32_t* generation, char* name)
{
    if (!n || slot >= n->cap || !n->players[slot].connected) return 0;
    if (generation) *generation = n->players[slot].generation;
    if (name) memcpy(name, n->players[slot].name, SG_NETC_NAME_MAX);
    return 1;
}

uint32_t sg_netc_player_platform(const sg_netc* n, uint32_t slot)
{
    return n && slot < n->cap && n->players[slot].connected ? n->players[slot].platform : 0;
}

uint32_t sg_netc_player_path(const sg_netc* n, uint32_t slot)
{
    if (!n) return SG_NET_PATH_NONE;
    const netc_peer* p = NULL;
    if (n->role == SG_NETC_ROLE_CLIENT) p = &n->peers[0];
    else if (slot > 0 && slot < n->cap && n->peers[slot].active) p = &n->peers[slot];
    if (!p || p->tp >= n->tp_count) return SG_NET_PATH_NONE;
    return n->tps[p->tp].t.path;
}

uint32_t sg_netc_max_players(const sg_netc* n) { return n ? n->cap : 0; }

static void fill_peer(const netc_peer* p, sg_netc_stats* s)
{
    s->rtt_ms = (uint32_t)(p->rtt_ms + 0.5f);
    s->rtt_known = p->rtt_valid != 0;
    s->loss_in = p->loss_in;
    s->loss_out = p->loss_out;
    s->bytes_in_per_sec = p->rate_in;
    s->bytes_out_per_sec = p->rate_out;
    s->bytes_in = p->bytes_in; s->bytes_out = p->bytes_out;
    s->packets_in = p->packets_in; s->packets_out = p->packets_out;
    s->snapshots_sent = p->snaps_sent;
    s->snapshots_skipped = p->snaps_skipped;
    s->fragments_resent = p->frags_resent;
    s->inputs_received = p->inputs_received;
    s->inputs_duplicate = p->inputs_dup;
    s->messages_sent = p->msgs_sent;
    s->messages_received = p->msgs_received;
    s->last_snapshot_bytes = p->last_snap_bytes;
    s->last_snapshot_wire = p->last_snap_wire;
    s->last_snapshot_tick = p->last_snap_tick;
}

static void stats_begin(const sg_netc* n, sg_netc_stats* s)
{
    memset(s, 0, sizeof *s);
    s->size = sizeof *s;
    s->role = n->role;
    s->state = n->state;
    s->local_slot = n->local_slot;
    for (uint32_t i = 0; i < n->cap; i++) s->player_count += n->players[i].connected;
}

double sg_netc_silence(const sg_netc* n)
{
    return n && n->role == SG_NETC_ROLE_CLIENT && n->state == SG_NETC_STATE_CONNECTED ? n->now - n->peers[0].last_recv : 0;
}

sg_result sg_netc_peer_stats(const sg_netc* n, uint32_t slot, sg_netc_stats* out)
{
    if (!n || !out || slot >= n->cap) return fail(SG_ERROR_INVALID_ARG, "net: bad argument");
    const netc_peer* p = &n->peers[n->role == SG_NETC_ROLE_CLIENT ? 0 : slot];
    if (!p->active || (n->role == SG_NETC_ROLE_HOST && slot == 0)) return fail(SG_ERROR_INVALID_ARG, "net: slot %u not connected", slot);
    stats_begin(n, out);
    fill_peer(p, out);
    if (n->role == SG_NETC_ROLE_CLIENT) out->snapshots_received = n->snaps_received;
    return SG_OK;
}

sg_result sg_netc_stats_get(const sg_netc* n, sg_netc_stats* out)
{
    if (!n || !out) return fail(SG_ERROR_INVALID_ARG, "net: bad argument");
    stats_begin(n, out);
    if (n->role == SG_NETC_ROLE_CLIENT) {
        fill_peer(&n->peers[0], out);
        out->snapshots_received = n->snaps_received;
    } else {
        uint32_t peers = 0;
        double rtt = 0, lin = 0, lout = 0;
        for (uint32_t s = 1; s < n->cap; s++) {
            const netc_peer* p = &n->peers[s];
            if (!p->active) continue;
            peers++;
            rtt += p->rtt_ms; lin += p->loss_in; lout += p->loss_out;
            out->snapshots_sent += p->snaps_sent;
            out->snapshots_skipped += p->snaps_skipped;
            out->fragments_resent += p->frags_resent;
            out->inputs_received += p->inputs_received;
            out->inputs_duplicate += p->inputs_dup;
            out->messages_sent += p->msgs_sent;
            out->messages_received += p->msgs_received;
            if (p->last_snap_tick >= out->last_snapshot_tick) {
                out->last_snapshot_tick = p->last_snap_tick;
                out->last_snapshot_bytes = p->last_snap_bytes;
                out->last_snapshot_wire = p->last_snap_wire;
            }
        }
        if (peers) { out->rtt_ms = (uint32_t)(rtt / peers + 0.5); out->loss_in = (float)(lin / peers); out->loss_out = (float)(lout / peers); }
    }
    out->bytes_in = n->bytes_in; out->bytes_out = n->bytes_out;
    out->packets_in = n->packets_in; out->packets_out = n->packets_out;
    out->bytes_in_per_sec = n->rate_in; out->bytes_out_per_sec = n->rate_out;
    return SG_OK;
}

static void sim_set(int* on, sg_netc_sim* dst, uint32_t* bw_dst, const sg_netc_sim* sim, uint32_t bw)
{
    if (!sim) { *on = 0; memset(dst, 0, sizeof *dst); *bw_dst = 0; return; }
    *dst = *sim;
    *bw_dst = bw;
    *on = sim->loss > 0 || sim->duplicate > 0 || sim->latency_ms || sim->jitter_ms || bw;
}

void sg_netc_set_sim(sg_netc* n, const sg_netc_sim* sim)
{
    if (!n) return;
    if (sim && sim->seed) n->sim_rng = sim->seed;
    sim_set(&n->sim_on, &n->sim, &n->sim_bw, sim, 0);
    for (uint32_t s = 0; s < npeers(n); s++) sim_set(&n->peers[s].sim_on, &n->peers[s].sim, &n->peers[s].sim_bw, sim, 0);
}

void sg_netc_set_link_sim(sg_netc* n, int32_t slot, const sg_netc_sim* sim, uint32_t bandwidth)
{
    if (!n) return;
    if (sim && sim->seed) n->sim_rng = sim->seed;
    if (n->role == SG_NETC_ROLE_CLIENT) { sim_set(&n->peers[0].sim_on, &n->peers[0].sim, &n->peers[0].sim_bw, sim, bandwidth); return; }
    if (slot < 0) {
        sim_set(&n->sim_on, &n->sim, &n->sim_bw, sim, bandwidth);
        for (uint32_t s = 1; s < n->cap; s++) sim_set(&n->peers[s].sim_on, &n->peers[s].sim, &n->peers[s].sim_bw, sim, bandwidth);
    } else if ((uint32_t)slot < n->cap && slot > 0) {
        sim_set(&n->peers[slot].sim_on, &n->peers[slot].sim, &n->peers[slot].sim_bw, sim, bandwidth);
    }
}
