/*
 * net_rtc.c — WebRTC data channels for peers where a browser is one end (see net_rtc.h). libdatachannel (ICE via
 * libjuice, DTLS via Mbed TLS, SCTP via usrsctp) built by tools/build-datachannel.mjs.
 */
#include "net_rtc.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(SGPU_HAVE_DATACHANNEL) && !defined(SGPU_WEB)

#include <rtc/rtc.h>

#if defined(_WIN32)
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <windows.h>
typedef CRITICAL_SECTION rtc_mutex;
static void mx_init(rtc_mutex* m) { InitializeCriticalSection(m); }
static void mx_free(rtc_mutex* m) { DeleteCriticalSection(m); }
static void mx_lock(rtc_mutex* m) { EnterCriticalSection(m); }
static void mx_unlock(rtc_mutex* m) { LeaveCriticalSection(m); }
static double rtc_now(void)
{
    static LARGE_INTEGER f;
    LARGE_INTEGER t;
    if (!f.QuadPart) QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart * 1000.0 / (double)f.QuadPart;
}
#else
#  include <pthread.h>
#  include <time.h>
typedef pthread_mutex_t rtc_mutex;
static void mx_init(rtc_mutex* m) { pthread_mutex_init(m, NULL); }
static void mx_free(rtc_mutex* m) { pthread_mutex_destroy(m); }
static void mx_lock(rtc_mutex* m) { pthread_mutex_lock(m); }
static void mx_unlock(rtc_mutex* m) { pthread_mutex_unlock(m); }
static double rtc_now(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1e6;
}
#endif

#define RTC_QUEUE 8192        /* datagrams waiting for the game thread (more are dropped, as a full UDP buffer would) */

typedef struct rtc_peer {
    sg_net_rtc* owner;
    int         id;
    int         pc, dc;
    volatile int state;       /* SG_NET_RTC_* */
    volatile int gathered;
    char*       sdp;          /* local description, filled on the game thread once gathered */
    volatile double last_recv;
} rtc_peer;

typedef struct rtc_msg { int peer; uint32_t len; uint8_t* data; } rtc_msg;

struct sg_net_rtc {
    rtc_mutex  mx;
    rtcConfiguration cfg;
    char**     ice;
    int        ice_count;
    rtc_peer** peers;
    int        peer_cap;
    rtc_msg    q[RTC_QUEUE];
    uint32_t   q_head, q_count;
    uint64_t   dropped;
};

static int g_logger;

int sg_net_rtc_available(void) { return 1; }

static void log_cb(rtcLogLevel level, const char* message)
{
    if (level <= RTC_LOG_WARNING) fprintf(stderr, "webrtc: %s\n", message);
}

sg_net_rtc* sg_net_rtc_create(const char* const* ice, int ice_count)
{
    if (!g_logger) { g_logger = 1; rtcInitLogger(getenv("SGPU_NET_RTC_LOG") ? RTC_LOG_DEBUG : RTC_LOG_ERROR, log_cb); }
    sg_net_rtc* r = (sg_net_rtc*)calloc(1, sizeof *r);
    if (!r) return NULL;
    mx_init(&r->mx);
    if (ice_count > 0) {
        r->ice = (char**)calloc((size_t)ice_count, sizeof *r->ice);
        for (int i = 0; r->ice && i < ice_count; i++) {
            size_t n = strlen(ice[i]) + 1;
            r->ice[r->ice_count] = (char*)malloc(n);
            if (r->ice[r->ice_count]) memcpy(r->ice[r->ice_count++], ice[i], n);
        }
    }
    r->cfg.iceServers = (const char**)r->ice;
    r->cfg.iceServersCount = r->ice_count;
    r->cfg.maxMessageSize = 0;
    return r;
}

static rtc_peer* peer_get(sg_net_rtc* r, int id)
{
    return id >= 0 && id < r->peer_cap ? r->peers[id] : NULL;
}

static void peer_free(sg_net_rtc* r, rtc_peer* p)
{
    if (!p) return;
    if (p->dc >= 0) rtcDeleteDataChannel(p->dc);
    if (p->pc >= 0) rtcDeletePeerConnection(p->pc);       /* no callbacks run after this returns */
    mx_lock(&r->mx);
    if (p->id < r->peer_cap && r->peers[p->id] == p) r->peers[p->id] = NULL;
    mx_unlock(&r->mx);
    free(p->sdp);
    free(p);
}

void sg_net_rtc_destroy(sg_net_rtc* r)
{
    if (!r) return;
    for (int i = 0; i < r->peer_cap; i++) peer_free(r, r->peers[i]);
    free(r->peers);
    for (uint32_t i = 0; i < r->q_count; i++) free(r->q[(r->q_head + i) % RTC_QUEUE].data);
    for (int i = 0; i < r->ice_count; i++) free(r->ice[i]);
    free(r->ice);
    mx_free(&r->mx);
    free(r);
}

/* ------------------------------------------------------------------ libdatachannel callbacks (its threads) */

static void RTC_API on_dc_open(int id, void* user) { (void)id; rtc_peer* p = (rtc_peer*)user; if (p) { p->state = SG_NET_RTC_OPEN; p->last_recv = rtc_now(); } }
static void RTC_API on_dc_closed(int id, void* user) { (void)id; rtc_peer* p = (rtc_peer*)user; if (p) p->state = SG_NET_RTC_FAILED; }
static void RTC_API on_dc_error(int id, const char* err, void* user) { (void)id; (void)err; rtc_peer* p = (rtc_peer*)user; if (p) p->state = SG_NET_RTC_FAILED; }

static void RTC_API on_dc_message(int id, const char* data, int size, void* user)
{
    (void)id;
    rtc_peer* p = (rtc_peer*)user;
    if (!p || size < 0 || size > 2048) return;            /* text messages (size < 0) are not ours */
    sg_net_rtc* r = p->owner;
    p->last_recv = rtc_now();
    uint8_t* copy = (uint8_t*)malloc((size_t)size ? (size_t)size : 1);
    if (!copy) return;
    memcpy(copy, data, (size_t)size);
    mx_lock(&r->mx);
    if (r->q_count < RTC_QUEUE) {
        rtc_msg* m = &r->q[(r->q_head + r->q_count++) % RTC_QUEUE];
        m->peer = p->id; m->len = (uint32_t)size; m->data = copy;
        copy = NULL;
    } else r->dropped++;
    mx_unlock(&r->mx);
    free(copy);
}

static void wire_dc(rtc_peer* p, int dc)
{
    p->dc = dc;
    rtcSetUserPointer(dc, p);
    rtcSetOpenCallback(dc, on_dc_open);
    rtcSetClosedCallback(dc, on_dc_closed);
    rtcSetErrorCallback(dc, on_dc_error);
    rtcSetMessageCallback(dc, on_dc_message);
    if (rtcIsOpen(dc)) on_dc_open(dc, p);
}

static void RTC_API on_datachannel(int pc, int dc, void* user)
{
    (void)pc;
    rtc_peer* p = (rtc_peer*)user;
    if (!p || p->dc >= 0) { rtcDeleteDataChannel(dc); return; }
    wire_dc(p, dc);
}

static void RTC_API on_state(int pc, rtcState state, void* user)
{
    (void)pc;
    rtc_peer* p = (rtc_peer*)user;
    if (p && (state == RTC_FAILED || state == RTC_CLOSED || state == RTC_DISCONNECTED)) p->state = SG_NET_RTC_FAILED;
}

static void RTC_API on_gathering(int pc, rtcGatheringState state, void* user)
{
    (void)pc;
    rtc_peer* p = (rtc_peer*)user;
    if (p && state == RTC_GATHERING_COMPLETE) p->gathered = 1;
}

/* ------------------------------------------------------------------ game thread */

static rtc_peer* peer_new(sg_net_rtc* r)
{
    int id = -1;
    for (int i = 0; i < r->peer_cap; i++) if (!r->peers[i]) { id = i; break; }
    if (id < 0) {
        int nc = r->peer_cap ? r->peer_cap * 2 : 16;
        rtc_peer** np = (rtc_peer**)realloc(r->peers, (size_t)nc * sizeof *np);
        if (!np) return NULL;
        memset(np + r->peer_cap, 0, (size_t)(nc - r->peer_cap) * sizeof *np);
        mx_lock(&r->mx);
        r->peers = np;
        id = r->peer_cap;
        r->peer_cap = nc;
        mx_unlock(&r->mx);
    }
    rtc_peer* p = (rtc_peer*)calloc(1, sizeof *p);
    if (!p) return NULL;
    p->owner = r;
    p->id = id;
    p->dc = -1;
    p->state = SG_NET_RTC_PENDING;
    p->last_recv = rtc_now();
    p->pc = rtcCreatePeerConnection(&r->cfg);
    if (p->pc < 0) { free(p); return NULL; }
    rtcSetUserPointer(p->pc, p);
    rtcSetStateChangeCallback(p->pc, on_state);
    rtcSetGatheringStateChangeCallback(p->pc, on_gathering);
    rtcSetDataChannelCallback(p->pc, on_datachannel);
    mx_lock(&r->mx);
    r->peers[id] = p;
    mx_unlock(&r->mx);
    return p;
}

int sg_net_rtc_accept(sg_net_rtc* r, const char* offer_sdp)
{
    if (!r || !offer_sdp) return -1;
    rtc_peer* p = peer_new(r);
    if (!p) return -1;
    if (rtcSetRemoteDescription(p->pc, offer_sdp, "offer") < 0) { peer_free(r, p); return -1; }
    return p->id;
}

int sg_net_rtc_offer(sg_net_rtc* r)
{
    if (!r) return -1;
    rtc_peer* p = peer_new(r);
    if (!p) return -1;
    rtcDataChannelInit init;
    memset(&init, 0, sizeof init);
    init.reliability.unordered = true;
    init.reliability.unreliable = true;
    init.reliability.maxRetransmits = 0;
    int dc = rtcCreateDataChannelEx(p->pc, "sgpu", &init);
    if (dc < 0) { peer_free(r, p); return -1; }
    wire_dc(p, dc);
    return p->id;
}

int sg_net_rtc_set_answer(sg_net_rtc* r, int peer, const char* answer_sdp)
{
    rtc_peer* p = r ? peer_get(r, peer) : NULL;
    if (!p || !answer_sdp) return 0;
    return rtcSetRemoteDescription(p->pc, answer_sdp, "answer") >= 0;
}

const char* sg_net_rtc_local_sdp(sg_net_rtc* r, int peer)
{
    rtc_peer* p = r ? peer_get(r, peer) : NULL;
    if (!p || !p->gathered) return NULL;
    if (!p->sdp) {
        int n = rtcGetLocalDescription(p->pc, NULL, 0);
        if (n <= 0) return NULL;
        p->sdp = (char*)malloc((size_t)n + 1);
        if (!p->sdp || rtcGetLocalDescription(p->pc, p->sdp, n + 1) < 0) { free(p->sdp); p->sdp = NULL; return NULL; }
    }
    return p->sdp;
}

int sg_net_rtc_state(sg_net_rtc* r, int peer)
{
    rtc_peer* p = r ? peer_get(r, peer) : NULL;
    return p ? p->state : SG_NET_RTC_FAILED;
}

void sg_net_rtc_addr(int peer, sg_net_addr* out)
{
    memset(out, 0, sizeof *out);
    out->data[0] = 'R';
    out->data[1] = (uint8_t)peer; out->data[2] = (uint8_t)(peer >> 8); out->data[3] = (uint8_t)(peer >> 16); out->data[4] = (uint8_t)(peer >> 24);
    out->len = 8;
}

static int addr_peer(const sg_net_addr* a)
{
    if (!a || a->len != 8 || a->data[0] != 'R') return -1;
    return (int)(a->data[1] | a->data[2] << 8 | a->data[3] << 16 | (uint32_t)a->data[4] << 24);
}

void sg_net_rtc_close(sg_net_rtc* r, int peer)
{
    rtc_peer* p = r ? peer_get(r, peer) : NULL;
    if (p) peer_free(r, p);
}

int sg_net_rtc_poll(sg_net_rtc* r, double idle_ms)
{
    if (!r) return 0;
    double now = rtc_now();
    int open = 0;
    for (int i = 0; i < r->peer_cap; i++) {
        rtc_peer* p = r->peers[i];
        if (!p) continue;
        if (p->state == SG_NET_RTC_FAILED || (idle_ms > 0 && now - p->last_recv > idle_ms)) { peer_free(r, p); continue; }
        if (p->state == SG_NET_RTC_OPEN) open++;
    }
    return open;
}

static int32_t tp_send(void* user, const sg_net_addr* to, const void* data, uint32_t len)
{
    sg_net_rtc* r = (sg_net_rtc*)user;
    rtc_peer* p = peer_get(r, addr_peer(to));
    if (!p || p->state != SG_NET_RTC_OPEN || p->dc < 0) return -1;
    if (rtcGetBufferedAmount(p->dc) > (1 << 20)) return -1;   /* congested: drop, like UDP */
    return rtcSendMessage(p->dc, (const char*)data, (int)len) < 0 ? -1 : (int32_t)len;
}

static int32_t tp_recv(void* user, sg_net_addr* from, void* buf, uint32_t cap)
{
    sg_net_rtc* r = (sg_net_rtc*)user;
    rtc_msg m = { -1, 0, NULL };
    mx_lock(&r->mx);
    if (r->q_count) { m = r->q[r->q_head]; r->q_head = (r->q_head + 1) % RTC_QUEUE; r->q_count--; }
    mx_unlock(&r->mx);
    if (!m.data) return -1;
    uint32_t n = m.len < cap ? m.len : cap;
    memcpy(buf, m.data, n);
    free(m.data);
    sg_net_rtc_addr(m.peer, from);
    return (int32_t)n;
}

void sg_net_rtc_transport(sg_net_rtc* r, sg_net_transport* out)
{
    memset(out, 0, sizeof *out);
    out->size = sizeof *out;
    out->mtu = 1200;
    out->user = r;
    out->name = "webrtc";
    out->path = SG_NET_PATH_WEBRTC;
    out->send = tp_send;
    out->recv = tp_recv;
}

#else   /* no libdatachannel for this target (or the web, where web/js/net.js is the WebRTC side) */

int sg_net_rtc_available(void) { return 0; }
sg_net_rtc* sg_net_rtc_create(const char* const* ice, int ice_count) { (void)ice; (void)ice_count; return NULL; }
void sg_net_rtc_destroy(sg_net_rtc* r) { (void)r; }
void sg_net_rtc_transport(sg_net_rtc* r, sg_net_transport* out) { (void)r; memset(out, 0, sizeof *out); }
int sg_net_rtc_accept(sg_net_rtc* r, const char* sdp) { (void)r; (void)sdp; return -1; }
int sg_net_rtc_offer(sg_net_rtc* r) { (void)r; return -1; }
int sg_net_rtc_set_answer(sg_net_rtc* r, int peer, const char* sdp) { (void)r; (void)peer; (void)sdp; return 0; }
const char* sg_net_rtc_local_sdp(sg_net_rtc* r, int peer) { (void)r; (void)peer; return NULL; }
int sg_net_rtc_state(sg_net_rtc* r, int peer) { (void)r; (void)peer; return SG_NET_RTC_FAILED; }
void sg_net_rtc_addr(int peer, sg_net_addr* out) { memset(out, 0, sizeof *out); out->data[0] = 'R'; out->data[1] = (uint8_t)peer; out->len = 8; }
void sg_net_rtc_close(sg_net_rtc* r, int peer) { (void)r; (void)peer; }
int sg_net_rtc_poll(sg_net_rtc* r, double idle_ms) { (void)r; (void)idle_ms; return 0; }

#endif
