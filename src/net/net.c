/*
 * net.c — sgpu UDP transport: handshake, sessions, reliable messages, redundant inputs, delta snapshots.
 * See net.h for the API and README.md for the wire format.
 */
#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <winsock2.h>
#  include <ws2tcpip.h>
#  include <windows.h>
#  ifdef _MSC_VER
#    pragma comment(lib, "ws2_32")
#  endif
typedef SOCKET netc_socket;
#  define NETC_BAD_SOCKET INVALID_SOCKET
#  define netc_closesocket closesocket
#  define netc_sockerr() WSAGetLastError()
#  define NETC_EWOULDBLOCK WSAEWOULDBLOCK
#  define NETC_ECONNRESET WSAECONNRESET
#  define NETC_EMSGSIZE WSAEMSGSIZE
#  ifndef SIO_UDP_CONNRESET
#    define SIO_UDP_CONNRESET _WSAIOW(IOC_VENDOR, 12)
#  endif
#else
#  include <sys/types.h>
#  include <sys/socket.h>
#  include <netinet/in.h>
#  include <arpa/inet.h>
#  include <netdb.h>
#  include <fcntl.h>
#  include <unistd.h>
#  include <errno.h>
#  include <time.h>
typedef int netc_socket;
#  define NETC_BAD_SOCKET (-1)
#  define netc_closesocket close
#  define netc_sockerr() errno
#  define NETC_EWOULDBLOCK EWOULDBLOCK
#  define NETC_ECONNRESET ECONNRESET
#  define NETC_EMSGSIZE EMSGSIZE
#endif

#include "net.h"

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
#define NETC_MSG_QUEUE    256         /* queued outgoing reliable messages per peer */
#define NETC_MSG_WINDOW   64          /* in-flight / receive reorder window */
#define NETC_STATUS_MAXB  512         /* max fragment-ack bitmap bytes per status chunk */
#define NETC_HELLO_MS     200.0
#define NETC_HEARTBEAT_MS 100.0
#define NETC_PING_MS      250.0
#define NETC_MAX_FRAGS    65535u
#define NETC_INFLIGHT     4           /* snapshot transfers in flight per client */
#define NETC_ASSEMBLIES   4           /* client: snapshots being reassembled at once */
#define NETC_BASELINES    6           /* client: decoded snapshots kept as delta baselines */

enum { PT_DATA = 1, PT_HELLO = 2, PT_WELCOME = 3, PT_REJECT = 4, PT_DISCONNECT = 5 };
enum { CH_MSG = 1, CH_INPUT = 2, CH_FRAG = 3, CH_STATUS = 4, CH_PING = 5, CH_PONG = 6, CH_INPUT_ACK = 7 };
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
    struct sockaddr_storage addr;
    int      addr_len;
    uint32_t token, nonce;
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

    netc_msg   out[NETC_MSG_QUEUE];       /* ring: out_head .. out_head+out_count */
    uint32_t   out_head, out_count;
    uint16_t   out_next_id;
    uint16_t   in_next_id;
    netc_inmsg in[NETC_MSG_WINDOW];
    int        ack_pending;

    /* host side: inputs + snapshots for this client */
    uint64_t   last_input_tick;
    int        has_input;
    netc_snap* baseline;                  /* newest snapshot the client acknowledged (pinned) */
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

typedef struct netc_delayed { double due; struct sockaddr_storage addr; int addr_len; uint32_t len; uint8_t data[NETC_MTU]; } netc_delayed;

typedef struct netc_player { uint8_t connected; uint16_t generation; char name[SG_NETC_NAME_MAX]; } netc_player;

struct sg_netc {
    int         role, state;
    netc_socket sock;
    uint16_t    local_port;
    sg_netc_config cfg;
    char        name[SG_NETC_NAME_MAX];
    double      start, now;
    uint64_t    rng;
    const sg_netc_callbacks* cb;
    void*       user;

    netc_peer   peers[SG_NETC_MAX_PLAYERS];   /* host: index = slot (0 unused); client: [0] = host */
    netc_player players[SG_NETC_MAX_PLAYERS];
    uint16_t    slot_gen[SG_NETC_MAX_PLAYERS];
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

    /* simulation */
    int           sim_on;
    sg_netc_sim   sim;
    uint64_t      sim_rng;
    netc_delayed* delayed;
    uint32_t      delayed_count, delayed_cap;

    /* totals */
    uint64_t bytes_in, bytes_out, packets_in, packets_out;
    uint64_t rate_in_mark, rate_out_mark;
    double   rate_at;
    float    rate_in, rate_out;
};

/* ------------------------------------------------------------------ sockets */

static int g_wsa_refs;

static int sock_startup(void)
{
#if defined(_WIN32)
    if (g_wsa_refs++ == 0) {
        WSADATA wsa;
        if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) { g_wsa_refs = 0; return 0; }
    }
#endif
    return 1;
}

static void sock_cleanup(void)
{
#if defined(_WIN32)
    if (g_wsa_refs > 0 && --g_wsa_refs == 0) WSACleanup();
#endif
}

static int sock_nonblocking(netc_socket s)
{
#if defined(_WIN32)
    u_long on = 1;
    if (ioctlsocket(s, FIONBIO, &on) != 0) return 0;
    BOOL off = FALSE;
    DWORD ret = 0;
    WSAIoctl(s, SIO_UDP_CONNRESET, &off, sizeof off, NULL, 0, &ret, NULL, NULL); /* ignore ICMP port unreachable */
    return 1;
#else
    int fl = fcntl(s, F_GETFL, 0);
    return fl >= 0 && fcntl(s, F_SETFL, fl | O_NONBLOCK) == 0;
#endif
}

static netc_socket sock_open(int family, const struct sockaddr* bind_addr, int bind_len)
{
    netc_socket s = socket(family, SOCK_DGRAM, IPPROTO_UDP);
    if (s == NETC_BAD_SOCKET) return s;
    if (family == AF_INET6) {
        int v6only = 0;
        setsockopt(s, IPPROTO_IPV6, IPV6_V6ONLY, (const char*)&v6only, sizeof v6only);
    }
    int buf = 8 << 20;
    setsockopt(s, SOL_SOCKET, SO_RCVBUF, (const char*)&buf, sizeof buf);
    setsockopt(s, SOL_SOCKET, SO_SNDBUF, (const char*)&buf, sizeof buf);
    if (bind(s, bind_addr, bind_len) != 0 || !sock_nonblocking(s)) {
        netc_closesocket(s);
        return NETC_BAD_SOCKET;
    }
    return s;
}

static uint16_t sock_port(netc_socket s)
{
    struct sockaddr_storage ss;
    socklen_t len = sizeof ss;
    if (getsockname(s, (struct sockaddr*)&ss, &len) != 0) return 0;
    if (ss.ss_family == AF_INET) return ntohs(((struct sockaddr_in*)&ss)->sin_port);
    if (ss.ss_family == AF_INET6) return ntohs(((struct sockaddr_in6*)&ss)->sin6_port);
    return 0;
}

static int addr_equal(const struct sockaddr_storage* a, const struct sockaddr_storage* b)
{
    if (a->ss_family != b->ss_family) return 0;
    if (a->ss_family == AF_INET) {
        const struct sockaddr_in *x = (const struct sockaddr_in*)a, *y = (const struct sockaddr_in*)b;
        return x->sin_port == y->sin_port && x->sin_addr.s_addr == y->sin_addr.s_addr;
    }
    if (a->ss_family == AF_INET6) {
        const struct sockaddr_in6 *x = (const struct sockaddr_in6*)a, *y = (const struct sockaddr_in6*)b;
        return x->sin6_port == y->sin6_port && memcmp(&x->sin6_addr, &y->sin6_addr, sizeof x->sin6_addr) == 0;
    }
    return 0;
}

/* Splits "host", "host:port", "[v6]:port", "v6" into host + port. */
static int parse_address(const char* address, uint16_t def_port, char* host, size_t host_cap, uint16_t* port)
{
    *port = def_port ? def_port : SG_NETC_DEFAULT_PORT;
    const char* p = address;
    while (*p == ' ') p++;
    const char* port_str = NULL;
    size_t hl;
    if (*p == '[') {
        const char* e = strchr(p, ']');
        if (!e) return 0;
        hl = (size_t)(e - p - 1);
        if (hl >= host_cap) return 0;
        memcpy(host, p + 1, hl);
        if (e[1] == ':') port_str = e + 2;
    } else {
        const char* c = strchr(p, ':');
        if (c && !strchr(c + 1, ':')) { hl = (size_t)(c - p); port_str = c + 1; }
        else hl = strlen(p);
        if (hl >= host_cap) return 0;
        memcpy(host, p, hl);
    }
    host[hl] = 0;
    while (hl && host[hl - 1] == ' ') host[--hl] = 0;
    if (!hl) return 0;
    if (port_str) {
        char* end;
        long v = strtol(port_str, &end, 10);
        if (end == port_str || v <= 0 || v > 65535) return 0;
        *port = (uint16_t)v;
    }
    return 1;
}

/* ------------------------------------------------------------------ raw send (+ simulation) */

static void sock_sendto(sg_netc* n, const struct sockaddr_storage* addr, int addr_len, const uint8_t* data, uint32_t len)
{
    sendto(n->sock, (const char*)data, (int)len, 0, (const struct sockaddr*)addr, addr_len);
}

static void raw_send(sg_netc* n, netc_peer* p, const struct sockaddr_storage* addr, int addr_len, const uint8_t* data, uint32_t len, int immediate)
{
    n->bytes_out += len;
    n->packets_out++;
    if (p) { p->bytes_out += len; p->packets_out++; p->last_send = n->now; }
    if (!n->sim_on) { sock_sendto(n, addr, addr_len, data, len); return; }
    int copies = 1;
    if (n->sim.loss > 0 && rng_unit(&n->sim_rng) < n->sim.loss) copies = 0;
    else if (n->sim.duplicate > 0 && rng_unit(&n->sim_rng) < n->sim.duplicate) copies = 2;
    for (int c = 0; c < copies; c++) {
        double delay = n->sim.latency_ms + (n->sim.jitter_ms ? rng_unit(&n->sim_rng) * n->sim.jitter_ms : 0.0);
        if (immediate || delay <= 0) { sock_sendto(n, addr, addr_len, data, len); continue; }
        if (n->delayed_count == n->delayed_cap) {
            uint32_t nc = n->delayed_cap ? n->delayed_cap * 2 : 256;
            netc_delayed* nd = (netc_delayed*)realloc(n->delayed, nc * sizeof *nd);
            if (!nd) return;
            n->delayed = nd;
            n->delayed_cap = nc;
        }
        netc_delayed* d = &n->delayed[n->delayed_count++];
        d->due = n->now + delay;
        d->addr = *addr;
        d->addr_len = addr_len;
        d->len = len;
        memcpy(d->data, data, len);
    }
}

static void flush_delayed(sg_netc* n)
{
    uint32_t w = 0;
    for (uint32_t i = 0; i < n->delayed_count; i++) {
        netc_delayed* d = &n->delayed[i];
        if (d->due <= n->now) sock_sendto(n, &d->addr, d->addr_len, d->data, d->len);
        else { if (w != i) n->delayed[w] = *d; w++; }
    }
    n->delayed_count = w;
}

/* ------------------------------------------------------------------ helpers */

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
    for (uint32_t i = 0; i < NETC_MSG_QUEUE; i++) { free(p->out[i].data); p->out[i].data = NULL; }
    for (uint32_t i = 0; i < NETC_MSG_WINDOW; i++) { free(p->in[i].data); p->in[i].data = NULL; }
    for (uint32_t i = 0; i < p->xfer_count; i++) xfer_free(p->xfer[i]);
    snap_unref(p->baseline);
    memset(p, 0, sizeof *p);
}

static void peer_init(sg_netc* n, netc_peer* p)
{
    p->active = 1;
    p->last_recv = p->last_send = p->win_start = p->rate_at = p->tokens_at = n->now;
    p->last_ping = n->now - NETC_PING_MS;
    p->rtt_ms = 100.0f;
    p->tokens = 0;
}

/* ------------------------------------------------------------------ reliable messages */

static sg_result msg_queue(netc_peer* p, uint8_t kind, const void* data, uint32_t len)
{
    if (p->out_count >= NETC_MSG_QUEUE) return fail(SG_ERROR, "net: reliable send queue full for slot %u", p->slot);
    netc_msg* m = &p->out[(p->out_head + p->out_count) % NETC_MSG_QUEUE];
    m->data = (uint8_t*)malloc(len ? len : 1);
    if (!m->data) return fail(SG_ERROR, "net: out of memory");
    if (len) memcpy(m->data, data, len);
    m->id = p->out_next_id++;
    m->kind = kind;
    m->len = (uint16_t)len;
    m->last_sent = 0;
    p->out_count++;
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
        p->out_head = (p->out_head + 1) % NETC_MSG_QUEUE;
        p->out_count--;
    }
}

static int msg_due(const sg_netc* n, const netc_peer* p)
{
    double rto = resend_ms(p);
    uint32_t lim = p->out_count < NETC_MSG_WINDOW ? p->out_count : NETC_MSG_WINDOW;
    for (uint32_t i = 0; i < lim; i++) {
        const netc_msg* m = &p->out[(p->out_head + i) % NETC_MSG_QUEUE];
        if (m->last_sent == 0 || n->now - m->last_sent >= rto) return 1;
    }
    return 0;
}

/* ------------------------------------------------------------------ packet builder */


typedef struct send_opts { int frag; netc_xfer* xfer; int inputs; int force; } send_opts;

/* Fragment ack report for assembly a (NULL: only report the newest complete snapshot). */
static void write_status(sg_netc* n, wbuf* w, const netc_asm* a)
{
    uint32_t first = a ? a->first_missing : 0;
    uint32_t remaining = (a && a->frag_count > first) ? a->frag_count - first : 0;
    uint32_t nbytes = (remaining + 7) / 8;
    uint32_t room = wfree(w) > 16 ? wfree(w) - 16 : 0;
    if (nbytes > NETC_STATUS_MAXB) nbytes = NETC_STATUS_MAXB;
    if (nbytes > room) nbytes = room;
    if (a && a->failed) nbytes = 0;
    w8(w, CH_STATUS);
    w32(w, a ? a->id : 0);
    w32(w, n->latest_complete);
    w8(w, (a && a->failed) ? SF_BASE_MISSING : 0);
    w16(w, first);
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

    if (o.frag >= 0 && o.xfer) {                                    /* host: snapshot fragment */
        netc_enc* e = o.xfer->enc;
        uint32_t f = (uint32_t)o.frag;
        uint32_t off = f * NETC_FRAG;
        uint32_t dl = e->comp_len - off < NETC_FRAG ? e->comp_len - off : NETC_FRAG;
        w8(&w, CH_FRAG);
        w32(&w, e->snap_id); w32(&w, e->base_id); w64(&w, e->tick);
        w32(&w, e->raw_len); w32(&w, e->comp_len); w64(&w, e->hash);
        w8(&w, e->flags);
        w16(&w, f); w16(&w, e->frag_count - 1); w16(&w, dl);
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
            if (wfree(&w) < 17) { left = 1; continue; }
            write_status(n, &w, a);
            a->status_pending = 0;
            wrote = 1;
        }
        if (!wrote && !left && wfree(&w) >= 17) { write_status(n, &w, NULL); wrote = 1; }
        if (wrote) content = 1;
        n->status_pending = left || !wrote;
    }
    {                                                               /* reliable messages due */
        double rto = resend_ms(p);
        uint32_t lim = p->out_count < NETC_MSG_WINDOW ? p->out_count : NETC_MSG_WINDOW;
        for (uint32_t i = 0; i < lim; i++) {
            netc_msg* m = &p->out[(p->out_head + i) % NETC_MSG_QUEUE];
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
    if (n->role == SG_NETC_ROLE_HOST) p->tokens -= w.len;
    raw_send(n, p, &p->addr, p->addr_len, buf, w.len, 0);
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
        send_opts o = { -1, NULL, inputs_due, 1 };
        peer_send(n, p, o);
    }
}

/* ------------------------------------------------------------------ callbacks */

#define EMIT(fn, ...) do { if (n->cb && n->cb->fn) n->cb->fn(n->user, __VA_ARGS__); } while (0)

static void roster_set(sg_netc* n, uint32_t slot, uint16_t gen, const char* name)
{
    netc_player* pl = &n->players[slot];
    pl->connected = 1;
    pl->generation = gen;
    snprintf(pl->name, sizeof pl->name, "%s", name ? name : "");
}

static void put_joined(uint8_t* buf, uint32_t* len, uint32_t slot, uint16_t gen, const char* name)
{
    size_t nl = strlen(name);
    if (nl > SG_NETC_NAME_MAX - 1) nl = SG_NETC_NAME_MAX - 1;
    buf[0] = (uint8_t)slot;
    buf[1] = (uint8_t)gen; buf[2] = (uint8_t)(gen >> 8);
    buf[3] = (uint8_t)nl;
    memcpy(buf + 4, name, nl);
    *len = 4 + (uint32_t)nl;
}

static void send_disconnect(sg_netc* n, netc_peer* p, uint32_t reason);

/* host: remove client in `slot`, notify everyone. */
static void host_drop(sg_netc* n, uint32_t slot, uint32_t reason)
{
    netc_peer* p = &n->peers[slot];
    if (!p->active) return;
    if (reason == SG_NETC_REASON_TIMEOUT || reason == SG_NETC_REASON_REPLACED) send_disconnect(n, p, reason); /* in case it is still alive */
    peer_reset(p);
    n->players[slot].connected = 0;
    uint8_t m[2] = { (uint8_t)slot, (uint8_t)reason };
    for (uint32_t s = 1; s < SG_NETC_MAX_PLAYERS; s++)
        if (n->peers[s].active) msg_queue(&n->peers[s], MK_LEFT, m, 2);
    EMIT(on_player_left, slot, reason);
}

static void client_disconnect(sg_netc* n, uint32_t reason)
{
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
    uint8_t buf[16];
    wbuf w = { buf, 0, sizeof buf };
    write_header(&w, PT_DISCONNECT);
    w32(&w, p->token);
    w8(&w, reason);
    for (int i = 0; i < 3; i++) raw_send(n, p, &p->addr, p->addr_len, buf, w.len, 1);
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
        send_opts o = { f, x, 0, 1 };
        peer_send(n, p, o);
    }
}

static void host_status(sg_netc* n, netc_peer* p, rbuf* r)
{
    uint32_t id = r32(r), complete = r32(r), flags = r8(r);
    uint32_t first = r16(r), nbytes = r16(r);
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
    uint32_t idx = r16(r), count = r16(r) + 1, dl = r16(r);
    const uint8_t* data = rbytes(r, dl);
    if (!data || !id) return;
    if (raw_len > n->cfg.max_snapshot_bytes || comp_len > raw_len || idx >= count) { r->bad = 1; return; }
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
    if (kind == MK_JOINED && len >= 4) {
        uint32_t slot = d[0];
        uint16_t gen = (uint16_t)(d[1] | (d[2] << 8));
        uint32_t nl = d[3];
        if (slot >= SG_NETC_MAX_PLAYERS || 4 + nl > len || nl >= SG_NETC_NAME_MAX) return;
        char name[SG_NETC_NAME_MAX];
        memcpy(name, d + 4, nl);
        name[nl] = 0;
        roster_set(n, slot, gen, name);
        EMIT(on_player_joined, slot, gen, name);
    } else if (kind == MK_LEFT && len >= 2) {
        uint32_t slot = d[0];
        if (slot >= SG_NETC_MAX_PLAYERS || !n->players[slot].connected) return;
        n->players[slot].connected = 0;
        EMIT(on_player_left, slot, (uint32_t)d[1]);
    }
}

static void recv_msg(sg_netc* n, netc_peer* p, rbuf* r)
{
    uint16_t id = (uint16_t)r16(r);
    uint8_t kind = (uint8_t)r8(r);
    uint32_t len = r16(r);
    const uint8_t* d = rbytes(r, len);
    if (!d || len > SG_NETC_MAX_MESSAGE) { r->bad = 1; return; }
    p->ack_pending = 1;
    if (id == p->in_next_id) {
        p->in_next_id++;
        deliver_msg(n, p, kind, d, len);
        if (!p->active) return;
        for (;;) {                                           /* drain buffered successors */
            netc_inmsg* m = &p->in[p->in_next_id % NETC_MSG_WINDOW];
            if (!m->present) break;
            p->in_next_id++;
            m->present = 0;
            uint8_t* md = m->data;
            m->data = NULL;
            deliver_msg(n, p, m->kind, md, m->len);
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

static void send_reject(sg_netc* n, const struct sockaddr_storage* addr, int addr_len, uint32_t nonce, uint32_t reason)
{
    uint8_t buf[16];
    wbuf w = { buf, 0, sizeof buf };
    write_header(&w, PT_REJECT);
    w32(&w, nonce);
    w8(&w, reason);
    raw_send(n, NULL, addr, addr_len, buf, w.len, 0);
}

static void send_welcome(sg_netc* n, netc_peer* p)
{
    uint8_t buf[32];
    wbuf w = { buf, 0, sizeof buf };
    write_header(&w, PT_WELCOME);
    w32(&w, p->nonce);
    w32(&w, p->token);
    w8(&w, p->slot);
    w16(&w, p->generation);
    w16(&w, n->cfg.tick_rate);
    w8(&w, n->cfg.max_players);
    w64(&w, n->server_tick);
    raw_send(n, p, &p->addr, p->addr_len, buf, w.len, 0);
}

static void host_hello(sg_netc* n, const struct sockaddr_storage* addr, int addr_len, uint32_t version, rbuf* r)
{
    uint32_t nonce = r32(r);
    uint64_t hash = r64(r);
    uint32_t isz = r16(r);
    uint32_t nl = r8(r);
    const uint8_t* nm = rbytes(r, nl);
    if (r->bad || !nm) return;
    if (version != SG_NETC_PROTOCOL_VERSION) { send_reject(n, addr, addr_len, nonce, SG_NETC_REASON_REJECT_VERSION); return; }

    for (uint32_t s = 1; s < SG_NETC_MAX_PLAYERS; s++) {
        netc_peer* p = &n->peers[s];
        if (!p->active || !addr_equal(&p->addr, addr)) continue;
        if (p->nonce == nonce) { send_welcome(n, p); return; }  /* WELCOME was lost */
        host_drop(n, s, SG_NETC_REASON_REPLACED);               /* same endpoint, new session */
        break;
    }
    if (hash != n->cfg.content_hash) { send_reject(n, addr, addr_len, nonce, SG_NETC_REASON_REJECT_CONTENT); return; }
    if (isz != n->cfg.input_size) { send_reject(n, addr, addr_len, nonce, SG_NETC_REASON_REJECT_INPUT); return; }
    uint32_t slot = 0;
    for (uint32_t s = 1; s < n->cfg.max_players; s++) if (!n->peers[s].active) { slot = s; break; }
    if (!slot) { send_reject(n, addr, addr_len, nonce, SG_NETC_REASON_REJECT_FULL); return; }

    netc_peer* p = &n->peers[slot];
    peer_reset(p);
    peer_init(n, p);
    p->addr = *addr;
    p->addr_len = addr_len;
    p->nonce = nonce;
    do p->token = (uint32_t)rng_next(&n->rng); while (!p->token);
    p->slot = slot;
    if (++n->slot_gen[slot] == 0) n->slot_gen[slot] = 1;
    p->generation = n->slot_gen[slot];
    if (nl >= SG_NETC_NAME_MAX) nl = SG_NETC_NAME_MAX - 1;
    memcpy(p->name, nm, nl);
    p->name[nl] = 0;
    roster_set(n, slot, p->generation, p->name);
    send_welcome(n, p);

    /* roster to the newcomer (host, others, itself), join notice to everyone else */
    uint8_t m[4 + SG_NETC_NAME_MAX];
    uint32_t ml;
    for (uint32_t s = 0; s < SG_NETC_MAX_PLAYERS; s++) {
        if (!n->players[s].connected) continue;
        put_joined(m, &ml, s, n->players[s].generation, n->players[s].name);
        msg_queue(p, MK_JOINED, m, ml);
    }
    put_joined(m, &ml, slot, p->generation, p->name);
    for (uint32_t s = 1; s < SG_NETC_MAX_PLAYERS; s++)
        if (s != slot && n->peers[s].active) msg_queue(&n->peers[s], MK_JOINED, m, ml);
    EMIT(on_player_joined, slot, p->generation, p->name);
}

static void send_hello(sg_netc* n)
{
    uint8_t buf[64];
    wbuf w = { buf, 0, sizeof buf };
    write_header(&w, PT_HELLO);
    w32(&w, n->nonce);
    w64(&w, n->cfg.content_hash);
    w16(&w, n->cfg.input_size);
    uint32_t nl = (uint32_t)strlen(n->name);
    w8(&w, nl);
    wbytes(&w, n->name, nl);
    n->last_hello = n->now;
    raw_send(n, &n->peers[0], &n->peers[0].addr, n->peers[0].addr_len, buf, w.len, 0);
}

static void client_packet(sg_netc* n, uint32_t type, rbuf* r)
{
    netc_peer* p = &n->peers[0];
    if (n->state == SG_NETC_STATE_DISCONNECTED) return;
    if (type == PT_WELCOME) {
        uint32_t nonce = r32(r), token = r32(r), slot = r8(r), gen = r16(r), rate = r16(r);
        r8(r);
        uint64_t tick = r64(r);
        if (r->bad || nonce != n->nonce || n->state != SG_NETC_STATE_CONNECTING) return;
        if (slot == 0 || slot >= SG_NETC_MAX_PLAYERS) return;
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
        if (r->bad || n->state != SG_NETC_STATE_CONNECTED || token != p->token) return;
        client_disconnect(n, reason ? reason : SG_NETC_REASON_HOST_SHUTDOWN);
    } else if (type == PT_DATA) {
        if (n->state != SG_NETC_STATE_CONNECTED) return;
        uint32_t token = r32(r);
        if (r->bad || token != p->token) return;
        recv_data(n, p, r);
    }
}

static void host_packet(sg_netc* n, const struct sockaddr_storage* from, int from_len, uint32_t version, uint32_t type, rbuf* r)
{
    if (type == PT_HELLO) { host_hello(n, from, from_len, version, r); return; }
    if (version != SG_NETC_PROTOCOL_VERSION) return;
    if (type != PT_DATA && type != PT_DISCONNECT) return;
    uint32_t token = r32(r);
    if (r->bad) return;
    for (uint32_t s = 1; s < SG_NETC_MAX_PLAYERS; s++) {
        netc_peer* p = &n->peers[s];
        if (!p->active || p->token != token || !addr_equal(&p->addr, from)) continue;
        if (type == PT_DISCONNECT) host_drop(n, s, SG_NETC_REASON_LEFT);
        else recv_data(n, p, r);
        return;
    }
}

static void receive_all(sg_netc* n)
{
    uint8_t buf[2048];
    for (int i = 0; i < 1000000; i++) {
        struct sockaddr_storage from;
        socklen_t fl = sizeof from;
        int len = (int)recvfrom(n->sock, (char*)buf, sizeof buf, 0, (struct sockaddr*)&from, &fl);
        if (len < 0) {
            int e = netc_sockerr();
            if (e == NETC_ECONNRESET || e == NETC_EMSGSIZE) continue;
            break;   /* would block (or a real error: try again next poll) */
        }
        n->bytes_in += (uint32_t)len;
        n->packets_in++;
        if (len < 4 || len > NETC_MTU) continue;
        rbuf r = { buf, (uint32_t)len, 0, 0 };
        uint32_t magic = r16(&r), version = r8(&r), type = r8(&r);
        if (magic != NETC_MAGIC) continue;
        if (n->role == SG_NETC_ROLE_HOST) {
            host_packet(n, &from, (int)fl, version, type, &r);
            for (uint32_t s = 1; s < SG_NETC_MAX_PLAYERS; s++)
                if (n->peers[s].active && addr_equal(&n->peers[s].addr, &from)) { n->peers[s].bytes_in += (uint32_t)len; n->peers[s].packets_in++; break; }
        } else {
            if (!addr_equal(&from, &n->peers[0].addr) || version != SG_NETC_PROTOCOL_VERSION) continue;
            n->peers[0].bytes_in += (uint32_t)len;
            n->peers[0].packets_in++;
            client_packet(n, type, &r);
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
    if (c->max_players > SG_NETC_MAX_PLAYERS) c->max_players = SG_NETC_MAX_PLAYERS;
    if (c->max_players < 2) c->max_players = 2;
    if (!c->tick_rate) c->tick_rate = 60;
    if (!c->input_size) c->input_size = 128;
    if (!c->bandwidth) c->bandwidth = 2u << 20;
    if (!c->timeout_ms) c->timeout_ms = 5000;
    if (!c->snapshot_history) c->snapshot_history = 8;
    if (c->snapshot_history < 2) c->snapshot_history = 2;
    if (c->snapshot_history > 64) c->snapshot_history = 64;
    if (!c->max_snapshot_bytes) c->max_snapshot_bytes = 64u << 20;
    if (c->max_snapshot_bytes > (uint32_t)NETC_FRAG * NETC_MAX_FRAGS) c->max_snapshot_bytes = (uint32_t)NETC_FRAG * NETC_MAX_FRAGS;
}

static sg_netc* netc_alloc(const sg_netc_config* cfg, int role)
{
    sg_netc* n = (sg_netc*)calloc(1, sizeof *n);
    if (!n) return NULL;
    apply_defaults(&n->cfg, cfg);
    n->role = role;
    n->sock = NETC_BAD_SOCKET;
    n->start = n->now = clock_ms();
    n->rate_at = n->now;
    snprintf(n->name, sizeof n->name, "%s", (cfg && cfg->name) ? cfg->name : (role == SG_NETC_ROLE_HOST ? "host" : "player"));
    n->cfg.name = n->name;
    n->cfg.bind_address = NULL;
    n->rng = (uint64_t)(n->now * 1000.0) ^ ((uint64_t)(uintptr_t)n << 16);
#if defined(_WIN32)
    n->rng ^= (uint64_t)GetCurrentProcessId() << 40;
#else
    n->rng ^= (uint64_t)getpid() << 40;
#endif
    rng_next(&n->rng);
    n->sim_rng = n->rng ^ 0xA5A5A5A5ull;
    return n;
}

sg_result sg_netc_host(const sg_netc_config* cfg, sg_netc** out)
{
    if (!out) return fail(SG_ERROR_INVALID_ARG, "net: out is NULL");
    *out = NULL;
    if (cfg && cfg->input_size > SG_NETC_MAX_INPUT) return fail(SG_ERROR_INVALID_ARG, "net: input_size %u > %u", cfg->input_size, SG_NETC_MAX_INPUT);
    if (!sock_startup()) return fail(SG_ERROR_IO, "net: WSAStartup failed");
    sg_netc* n = netc_alloc(cfg, SG_NETC_ROLE_HOST);
    if (!n) { sock_cleanup(); return fail(SG_ERROR, "net: out of memory"); }
    n->hist_count = n->cfg.snapshot_history;
    n->hist = (netc_snap**)calloc(n->hist_count, sizeof *n->hist);
    if (!n->hist) { sg_netc_destroy(n); return fail(SG_ERROR, "net: out of memory"); }

    const char* bind_addr = cfg ? cfg->bind_address : NULL;
    if (bind_addr && *bind_addr) {
        struct addrinfo hints, *res = NULL;
        memset(&hints, 0, sizeof hints);
        hints.ai_family = AF_UNSPEC;
        hints.ai_socktype = SOCK_DGRAM;
        hints.ai_flags = AI_PASSIVE | AI_NUMERICHOST;
        char ps[8];
        snprintf(ps, sizeof ps, "%u", (unsigned)n->cfg.port);
        if (getaddrinfo(bind_addr, ps, &hints, &res) != 0 || !res) { sg_netc_destroy(n); return fail(SG_ERROR_INVALID_ARG, "net: bad bind address '%s'", bind_addr); }
        n->sock = sock_open(res->ai_family, res->ai_addr, (int)res->ai_addrlen);
        freeaddrinfo(res);
    } else {
        struct sockaddr_in6 a6;
        memset(&a6, 0, sizeof a6);
        a6.sin6_family = AF_INET6;
        a6.sin6_port = htons(n->cfg.port);
       
        n->sock = sock_open(AF_INET6, (struct sockaddr*)&a6, sizeof a6);      /* dual stack */
        if (n->sock == NETC_BAD_SOCKET) {
            struct sockaddr_in a4;
            memset(&a4, 0, sizeof a4);
            a4.sin_family = AF_INET;
            a4.sin_port = htons(n->cfg.port);
            a4.sin_addr.s_addr = htonl(INADDR_ANY);
            n->sock = sock_open(AF_INET, (struct sockaddr*)&a4, sizeof a4);
        }
    }
    if (n->sock == NETC_BAD_SOCKET) {
        int e = netc_sockerr();
        sg_netc_destroy(n);
        return fail(SG_ERROR_IO, "net: cannot bind UDP port %u (error %d)", cfg ? cfg->port : 0, e);
    }
    n->local_port = sock_port(n->sock);
    n->state = SG_NETC_STATE_CONNECTED;
    n->local_slot = 0;
    n->slot_gen[0] = 1;
    roster_set(n, 0, 1, n->name);
    *out = n;
    return SG_OK;
}

sg_result sg_netc_join(const sg_netc_config* cfg, const char* address, uint16_t port, sg_netc** out)
{
    if (!out || !address) return fail(SG_ERROR_INVALID_ARG, "net: NULL argument");
    *out = NULL;
    if (cfg && cfg->input_size > SG_NETC_MAX_INPUT) return fail(SG_ERROR_INVALID_ARG, "net: input_size %u > %u", cfg->input_size, SG_NETC_MAX_INPUT);
    char host[256];
    uint16_t hport;
    if (!parse_address(address, port, host, sizeof host, &hport)) return fail(SG_ERROR_INVALID_ARG, "net: bad address '%s'", address);
    if (!sock_startup()) return fail(SG_ERROR_IO, "net: WSAStartup failed");
    sg_netc* n = netc_alloc(cfg, SG_NETC_ROLE_CLIENT);
    if (!n) { sock_cleanup(); return fail(SG_ERROR, "net: out of memory"); }

    struct addrinfo hints, *res = NULL;
    memset(&hints, 0, sizeof hints);
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_DGRAM;
    hints.ai_protocol = IPPROTO_UDP;
    char ps[8];
    snprintf(ps, sizeof ps, "%u", (unsigned)hport);
    if (getaddrinfo(host, ps, &hints, &res) != 0 || !res) { sg_netc_destroy(n); return fail(SG_ERROR_IO, "net: cannot resolve '%s'", host); }
    struct addrinfo* pick = res;               /* prefer IPv4 (works with any host socket) */
    for (struct addrinfo* a = res; a; a = a->ai_next) if (a->ai_family == AF_INET) { pick = a; break; }
    netc_peer* p = &n->peers[0];
    memcpy(&p->addr, pick->ai_addr, pick->ai_addrlen);
    p->addr_len = (int)pick->ai_addrlen;
    int family = pick->ai_family;
    freeaddrinfo(res);

    struct sockaddr_storage local;
    memset(&local, 0, sizeof local);
    int local_len;
    if (family == AF_INET6) {
        struct sockaddr_in6* a6 = (struct sockaddr_in6*)&local;
        a6->sin6_family = AF_INET6; a6->sin6_port = htons(n->cfg.port);
        local_len = sizeof *a6;
    } else {
        struct sockaddr_in* a4 = (struct sockaddr_in*)&local;
        a4->sin_family = AF_INET; a4->sin_port = htons(n->cfg.port); a4->sin_addr.s_addr = htonl(INADDR_ANY);
        local_len = sizeof *a4;
    }
    n->sock = sock_open(family, (struct sockaddr*)&local, local_len);
    if (n->sock == NETC_BAD_SOCKET) { sg_netc_destroy(n); return fail(SG_ERROR_IO, "net: cannot open UDP socket"); }
    n->local_port = sock_port(n->sock);
    n->input_ring = (uint8_t*)calloc(NETC_REDUNDANCY, n->cfg.input_size);
    if (!n->input_ring) { sg_netc_destroy(n); return fail(SG_ERROR, "net: out of memory"); }

    peer_init(n, p);
    do n->nonce = (uint32_t)rng_next(&n->rng); while (!n->nonce);
    n->state = SG_NETC_STATE_CONNECTING;
    n->connect_start = n->now;
    send_hello(n);
    *out = n;
    return SG_OK;
}

void sg_netc_destroy(sg_netc* n)
{
    if (!n) return;
    n->now = clock_ms();
    if (n->sock != NETC_BAD_SOCKET) {
        flush_delayed(n);
        if (n->role == SG_NETC_ROLE_HOST) {
            for (uint32_t s = 1; s < SG_NETC_MAX_PLAYERS; s++)
                if (n->peers[s].active) send_disconnect(n, &n->peers[s], SG_NETC_REASON_HOST_SHUTDOWN);
        } else if (n->state == SG_NETC_STATE_CONNECTED) {
            send_disconnect(n, &n->peers[0], SG_NETC_REASON_LEFT);
        }
        netc_closesocket(n->sock);
    }
    for (uint32_t s = 0; s < SG_NETC_MAX_PLAYERS; s++) peer_reset(&n->peers[s]);
    if (n->hist) {
        for (uint32_t i = 0; i < n->hist_count; i++) snap_unref(n->hist[i]);
        free(n->hist);
    }
    free(n->input_ring);
    for (int i = 0; i < NETC_ASSEMBLIES; i++) { free(n->as[i].data); free(n->as[i].have); }
    for (int i = 0; i < NETC_BASELINES; i++) free(n->base[i].data);
    free(n->delayed);
    free(n);
    sock_cleanup();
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
    for (uint32_t s = 0; s < SG_NETC_MAX_PLAYERS; s++) {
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
    flush_delayed(n);
    receive_all(n);
    n->now = clock_ms();

    if (n->role == SG_NETC_ROLE_HOST) {
        for (uint32_t s = 1; s < SG_NETC_MAX_PLAYERS; s++) {
            netc_peer* p = &n->peers[s];
            if (!p->active) continue;
            if (p->kick_pending) { host_drop(n, s, SG_NETC_REASON_KICKED); continue; }
            if (n->now - p->last_recv > n->cfg.timeout_ms) { host_drop(n, s, SG_NETC_REASON_TIMEOUT); continue; }
            host_pump(n, p);
            peer_flush(n, p);
        }
    } else if (n->state == SG_NETC_STATE_CONNECTING) {
        if (n->now - n->connect_start > n->cfg.timeout_ms) client_disconnect(n, SG_NETC_REASON_CONNECT_TIMEOUT);
        else if (n->now - n->last_hello >= NETC_HELLO_MS) send_hello(n);
    } else if (n->state == SG_NETC_STATE_CONNECTED) {
        netc_peer* p = &n->peers[0];
        if (n->now - p->last_recv > n->cfg.timeout_ms) client_disconnect(n, SG_NETC_REASON_TIMEOUT);
        else peer_flush(n, p);
    }
    flush_delayed(n);
    update_rates(n);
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
    send_opts o = { -1, NULL, 1, 1 };
    peer_send(n, &n->peers[0], o);
    flush_delayed(n);
    return SG_OK;
}

sg_result sg_netc_send_snapshot(sg_netc* n, uint64_t tick, const void* bytes, uint32_t len)
{
    if (!n || (!bytes && len)) return fail(SG_ERROR_INVALID_ARG, "net: NULL argument");
    if (n->role != SG_NETC_ROLE_HOST) return fail(SG_ERROR_INVALID_ARG, "net: send_snapshot is host only");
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
    n->snap_seq = id;
    if (tick > n->server_tick) n->server_tick = tick;
    /* clients that are idle start right away; busy ones pick the newest when their transfer completes */
    n->now = clock_ms();
    for (uint32_t c = 1; c < SG_NETC_MAX_PLAYERS; c++) {
        netc_peer* p = &n->peers[c];
        if (!p->active) continue;
        host_start_transfer(n, p);
    }
    return SG_OK;
}

sg_result sg_netc_send_message(sg_netc* n, int32_t slot, const void* bytes, uint32_t len)
{
    if (!n || (!bytes && len)) return fail(SG_ERROR_INVALID_ARG, "net: NULL argument");
    if (len > SG_NETC_MAX_MESSAGE) return fail(SG_ERROR_INVALID_ARG, "net: message %u bytes > %u", len, SG_NETC_MAX_MESSAGE);
    if (n->role == SG_NETC_ROLE_CLIENT) {
        if (n->state != SG_NETC_STATE_CONNECTED) return fail(SG_ERROR, "net: not connected");
        return msg_queue(&n->peers[0], MK_USER, bytes, len);
    }
    if (slot < 0) {
        sg_result r = SG_OK;
        for (uint32_t s = 1; s < SG_NETC_MAX_PLAYERS; s++)
            if (n->peers[s].active && msg_queue(&n->peers[s], MK_USER, bytes, len) != SG_OK) r = SG_ERROR;
        return r;
    }
    if (slot == 0 || slot >= SG_NETC_MAX_PLAYERS || !n->peers[slot].active) return fail(SG_ERROR_INVALID_ARG, "net: slot %d not connected", slot);
    return msg_queue(&n->peers[slot], MK_USER, bytes, len);
}

void sg_netc_set_tick(sg_netc* n, uint64_t tick) { if (n) n->server_tick = tick; }

sg_result sg_netc_kick(sg_netc* n, uint32_t slot)
{
    if (!n || n->role != SG_NETC_ROLE_HOST || slot == 0 || slot >= SG_NETC_MAX_PLAYERS || !n->peers[slot].active)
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
    if (!n || slot >= SG_NETC_MAX_PLAYERS || !n->players[slot].connected) return 0;
    if (generation) *generation = n->players[slot].generation;
    if (name) memcpy(name, n->players[slot].name, SG_NETC_NAME_MAX);
    return 1;
}

static void fill_peer(const netc_peer* p, sg_netc_stats* s)
{
    s->rtt_ms = (uint32_t)(p->rtt_ms + 0.5f);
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
    for (uint32_t i = 0; i < SG_NETC_MAX_PLAYERS; i++) s->player_count += n->players[i].connected;
}

sg_result sg_netc_peer_stats(const sg_netc* n, uint32_t slot, sg_netc_stats* out)
{
    if (!n || !out || slot >= SG_NETC_MAX_PLAYERS) return fail(SG_ERROR_INVALID_ARG, "net: bad argument");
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
        for (uint32_t s = 1; s < SG_NETC_MAX_PLAYERS; s++) {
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

void sg_netc_set_sim(sg_netc* n, const sg_netc_sim* sim)
{
    if (!n) return;
    if (!sim) { n->sim_on = 0; memset(&n->sim, 0, sizeof n->sim); return; }
    n->sim = *sim;
    if (sim->seed) n->sim_rng = sim->seed;
    n->sim_on = sim->loss > 0 || sim->duplicate > 0 || sim->latency_ms || sim->jitter_ms;
}
