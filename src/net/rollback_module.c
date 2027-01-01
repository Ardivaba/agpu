/*
 * rollback_module.c — rollback and prediction in the engine ("sgpu.net.mode": "rollback"), on top of the session core
 * (rollback.c) and the net module's transport (net_module.c, net.c).
 *
 * Per frame (all on the game's thread, nothing waits for the GPU):
 *   update      hash readbacks that landed → rb_hash; the transport's RTT → adaptive delay
 *   begin_frame rb_frame_plan: a rewind (restore the snapshot ring's slot of that tick, load or record a correction,
 *               sg_game_rewind), time sync and stalls (sg_game_set_ticks_due), the local input captured for each new tick,
 *               then every tick's input rows (all seats, confirmed or predicted) written into one upload slot
 *   tick_input  per tick (re-simulated ones too): that tick's rows copied into sg_players / sg_keyboard (tick variants)
 *   post_tick   rb_simulated; the whole simulation state copied into the ring slot of the next tick (GPU copies only:
 *               the state SSBO, every module's rollback section, listed Buffer images); the GPU hash of its hashed
 *               ranges written into a host-visible record, read back a few frames later
 *   frame       rb_flush: this frame's inputs, relays and hashes go out
 *
 * The ring holds window + 2 ticks. Its layout follows what the modules report (rollback_size); when it changes (a
 * hot reload, clones that grow a component type) the saved ticks are dropped and a correction heals what can't be
 * rewound. Offline (rollback mode, no session) a session of one seat still runs, so Network.Input(0) reads the same
 * way, but nothing is saved or hashed.
 */
#include "net/rollback.h"
#include "net/rollback_module.h"
#include "net/net_config.h"
#include "core/core.h"
#include "sg_engine_shaders.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define RBM_IO_SLOTS   8
#define RBM_NET_TEXEL  64          /* sgpu.glsl SG_NET_TEXEL */
#ifdef __EMSCRIPTEN__
void vkweb_cmd_wrote(VkCommandBuffer cmd, VkBuffer buf, VkDeviceSize off, VkDeviceSize size);
#define RBM_WROTE(cmd, b, o, n) vkweb_cmd_wrote((cmd), (b), (o), (n))
#else
#define RBM_WROTE(cmd, b, o, n) ((void)0)
#endif
#define RBM_LOG_HASHES 8192u       /* ticks of landed hashes the log keeps (a log runs a window behind) */
#define RBM_ALIGN16(x) (((x) + 15u) & ~(VkDeviceSize)15u)
#define RBM_RAW_BYTES  128u        /* the raw key record (src/net/README.md "Input record") */

/* netapi: the game's [NetInput] capture (comp_module.c); weak so the engine links before it exists */
uint32_t sg_components_net_capture(sg_game* game, int seat, uint32_t* words, uint32_t max_words) __attribute__((weak));
uint32_t sg_components_net_input_words(sg_game* game) __attribute__((weak));
/* desync diagnosis: the first differing word of a module's saved tick against the host's correction (comp_module.c,
   physics_module.c) */
int sg_components_rollback_diff(sg_game* game, const uint8_t* mine, const uint8_t* host, uint32_t size, char* out, size_t cap);
int sg_physics_rollback_diff(sg_game* game, const uint8_t* mine, const uint8_t* host, uint32_t size, char* out, size_t cap);

enum { SEC_STATE = 0, SEC_MODULE = 1, SEC_BUFFER = 2 };
typedef struct rbm_section { int kind; int index; const sg_module* m; VkDeviceSize offset; uint32_t size, hashed; } rbm_section;

typedef struct rbm_io {            /* a host-visible buffer used by one recorded frame */
    sg_buffer buf;
    uint64_t  value;               /* timeline value of that frame (0 = not submitted yet) */
    int       pending;
    uint32_t  n;                   /* records (hash) */
    uint64_t* tick; uint32_t* gen; uint32_t cap;
} rbm_io;

typedef struct rbm_meta_seat { uint64_t tick; uint32_t slot, connected, platform, transport, rtt; char name[32]; } rbm_meta_seat;
typedef struct rbm_meta_info { uint64_t tick; uint32_t room_state, flags; char code[16]; char link[192]; } rbm_meta_info;

typedef struct rbm {
    sg_game*     g;
    sg_net_config cfg;
    int          enabled;
    rb_session*  rb;
    int          role;
    uint32_t     local_slot;
    sg_netc*     net;
    uint32_t     words;            /* input words a seat (raw record: 32) */
    int          raw;              /* the input is the raw key record */
    /* snapshot ring */
    sg_buffer    ring;
    uint32_t     slots;
    VkDeviceSize slot_bytes;
    uint64_t*    slot_tick;
    rbm_section* sec; uint32_t sec_n, sec_cap;
    uint64_t     layout_key;
    /* hash */
    sg_pipeline  hash_pipe;
    int          hash_failed;
    sg_buffer    partials;
    uint32_t     partial_n;
    rbm_io       hrb[RBM_IO_SLOTS];
    rbm_io*      hcur;
    /* per-tick input rows */
    rbm_io       up[RBM_IO_SLOTS];
    rbm_io*      ucur;
    uint64_t     up_first;          /* tick of the first block in ucur */
    uint32_t     up_count;
    VkDeviceSize block_bytes, kb_offset;
    /* corrections */
    uint8_t*     corr; uint32_t corr_len, corr_cap; uint64_t corr_tick; int has_corr;
    /* host app / tests */
    uint8_t*     local_override; uint32_t local_override_len; int has_override;
    uint32_t     perturb_word, perturb_xor; int perturb;
    uint64_t     frames;
    /* SGPU_ROLLBACK_SELFTEST=EVERY:DEPTH (offline): every EVERY frames rewind DEPTH ticks and re-simulate, comparing each
       re-simulated tick's GPU hash with its first run (restore exactness and the game's own determinism) */
    uint32_t     st_every, st_depth;
    uint64_t*    st_tick; uint64_t* st_hash; uint32_t st_cap;
    uint64_t     st_checks, st_mismatch;
    rbm_io       cio[RBM_IO_SLOTS];  /* host: corrections (ring slots) being read back */
    rbm_io       cup[RBM_IO_SLOTS];
    uint8_t*     block;              /* a tick's rows while they are made: the upload buffer is slow to read (often write-combined), and their hash reads all of them */
    size_t       block_cap;
    uint64_t*    block_sum;          /* this frame's blocks' hashes: a tick whose rows equal what the images hold copies nothing */
    uint64_t     img_sum[2];         /* the block each tick image (variants 1, 2) holds now (0 = unknown) */  /* client: staging for corrections' ring slots (never waited for) */
    /* desync diagnosis: this machine's saved tick (read back) next to the host's correction of the same tick */
    sg_buffer    diag_rb;
    uint64_t     diag_value; int diag_pending; uint64_t diag_tick;
    uint8_t*     diag_blob; uint32_t diag_len;
    int          trace;            /* SGPU_ROLLBACK_TRACE=1: log input changes, rewinds, corrections */
    uint32_t     tick_budget;
    uint64_t     shown, went_back;        /* the tick the last picture showed; how many showed an older one than the picture before */
    uint64_t     reported;                /* SGPU_ROLLBACK_REPORT: the tick at which a session's report was printed, + 1 */
    /* record / replay (SGPU_ROLLBACK_LOG, SGPU_ROLLBACK_REPLAY[_SEAT]): every confirmed tick's seats (flags + input words)
       and state hash as text; a replay runs offline as one seat of the recorded session, tick by tick from the log */
    FILE*        log_fp;
    char*        log_path;
    uint64_t     log_next; int log_started;
    uint64_t*    lg_tick;          /* the newest landed hash per tick (tick + 1 as tag), kept across sessions: the log's hashes */
    uint64_t*    lg_hash;
    int          replay; uint32_t rp_seat, rp_seats, rp_words; uint64_t rp_first, rp_count;
    /* the session around the inputs, for a replay's Network.* view: "R tick slot connected platform transport rtt name"
       when a seat changes (rtt at most once a second), "N tick code room_state flags link" when the room changes */
    rbm_meta_seat* lm_seat; uint32_t lm_seats; char lm_info[256];
    rbm_meta_seat* rp_meta; uint32_t rp_meta_n, rp_meta_cap;
    rbm_meta_info* rp_info; uint32_t rp_info_n, rp_info_cap;
    uint32_t*    rp_data;          /* per tick: hash lo, hash hi, then per seat flags + words */      /* ticks a frame at most (re-simulated + new): SGPU_ROLLBACK_TICK_BUDGET, default 4 */
    uint8_t*     trace_last;
    int64_t      env_perturb_frame; uint32_t env_perturb_word, env_perturb_value;
} rbm;

static rbm* get(sg_game* g) { return g ? (rbm*)sg_game_module_state(g, "rollback") : NULL; }
static uint32_t rb_local_slot(rbm* s) { return s->local_slot; }
static uint32_t rd32_(const uint8_t* p) { uint32_t v; memcpy(&v, p, 4); return v; }

/* ------------------------------------------------------------------ session */

static void send_dg(void* user, uint32_t slot, const void* bytes, uint32_t len)
{
    rbm* s = user;
    static int said;
    if (s->net && sg_netc_send_datagram(s->net, s->role == RB_ROLE_HOST ? (int32_t)slot : 0, bytes, len) != SG_OK && !said) {
        said = 1;
        sg_log(sg_game_context(s->g), SG_LOG_WARN, "rollback: a datagram of %u bytes wasn't sent: %s", len, sg_last_error());
    }
}

static void send_rel(void* user, int32_t slot, const void* bytes, uint32_t len)
{
    rbm* s = user;
    if (!s->net) return;
    uint8_t* m = malloc(4 + (size_t)len);
    if (!m) return;
    uint32_t magic = RBM_MSG_MAGIC;
    memcpy(m, &magic, 4);
    memcpy(m + 4, bytes, len);
    if (sg_netc_send_message(s->net, s->role == RB_ROLE_HOST ? slot : 0, m, 4 + len) != SG_OK)
        sg_log(sg_game_context(s->g), SG_LOG_WARN, "rollback: a reliable message was dropped (send queue full)");
    free(m);
}

static uint32_t input_words(rbm* s)
{
    uint32_t w = sg_components_net_input_words ? sg_components_net_input_words(s->g) : 0;
    s->raw = w == 0;
    return w ? w : RBM_RAW_BYTES / 4;
}

static void session_create(rbm* s, int role, uint32_t local_slot, uint64_t start_tick)
{
    if (s->rb) rb_destroy(s->rb);
    s->words = input_words(s);
    rb_config c = {
        .role = role, .local_slot = local_slot, .local_seats = 1, .input_bytes = s->words * 4,
        .seats = sg_game_max_players(s->g),
        .window = s->cfg.rollback_window > 0 ? (uint32_t)s->cfg.rollback_window : 8,
        .input_delay = role == RB_ROLE_OFFLINE ? 0 : s->cfg.input_delay,
        .max_input_delay = s->cfg.max_input_delay > 0 ? (uint32_t)s->cfg.max_input_delay : 8,
        .hash_interval = s->cfg.hash_interval >= 0 ? (uint32_t)s->cfg.hash_interval : 1,
        .correction_interval = s->cfg.correction_interval > 0 ? (uint32_t)s->cfg.correction_interval : 0,
        .tick_rate = 1.0 / sg_game_tick_delta(s->g),
        /* well under the transport's datagram cap: a full one plus the packet's acks / pings / headers was lost on the
           way (a client whose inputs piled up then sent only lost packets and never caught up) */
        .datagram_max = SG_NETC_MAX_DATAGRAM > 960 ? 900 : SG_NETC_MAX_DATAGRAM - 60,
    };
    rb_callbacks cb = { .user = s, .send = send_dg, .send_reliable = send_rel };
    s->rb = rb_create(&c, &cb);
    s->role = role;
    s->local_slot = local_slot;
    /* a client starts from the host's correction: ask for it (again every second until one lands), so a rejoin into a
       slot the host never saw leave still gets one */
    if (s->rb && role == RB_ROLE_CLIENT) rb_request_correction(s->rb);
    if (s->rb && role != RB_ROLE_CLIENT) rb_set_tick(s->rb, start_tick);
    for (uint32_t i = 0; i < s->slots; i++) s->slot_tick[i] = UINT64_MAX;
    s->has_corr = 0;
}

int rbm_active(sg_game* game) { rbm* s = get(game); return s && s->enabled; }

void rbm_session_start(sg_game* game, sg_netc* net, int role, uint32_t local_slot)
{
    rbm* s = get(game);
    if (!s || !s->enabled) return;
    s->net = net;
    session_create(s, role == SG_NETC_ROLE_HOST ? RB_ROLE_HOST : RB_ROLE_CLIENT, local_slot, sg_game_tick_index(game));
    if (role != SG_NETC_ROLE_HOST && s->log_fp && s->log_path) {
        /* a client's log is its session: the ticks it ran offline before joining are another timeline */
        fclose(s->log_fp);
        s->log_fp = fopen(s->log_path, "w");
        s->log_started = 0;
        if (s->lm_seat) memset(s->lm_seat, 0xff, s->lm_seats * sizeof *s->lm_seat);
        s->lm_info[0] = 0;
    }
    sg_log(sg_game_context(game), SG_LOG_INFO, "rollback: %s session, seat %u, %u input bytes, window %u, delay %s",
           role == SG_NETC_ROLE_HOST ? "host" : "client", local_slot, s->words * 4, rb_window(s->rb),
           s->cfg.input_delay < 0 ? "auto" : "fixed");
}

void rbm_session_stop(sg_game* game)
{
    rbm* s = get(game);
    if (!s || !s->enabled) return;
    const char* rep = getenv("SGPU_ROLLBACK_REPORT");
    if (rep && rep[0] == '1' && s->rb && s->role != RB_ROLE_OFFLINE) {   /* the session's numbers before they reset */
        size_t n = rb_debug_json(s->rb, NULL, 0);
        char* j = malloc(n + 1);
        if (j) { rb_debug_json(s->rb, j, n + 1); printf("SGPU_ROLLBACK {%s}\n", j); fflush(stdout); free(j); }
        s->reported = sg_game_tick_index(game) + 1;
    }
    s->net = NULL;
    session_create(s, RB_ROLE_OFFLINE, 0, sg_game_tick_index(game));
}

/* client: the host is gone for now and the net module retries: hold the simulation (a client session that waits for its
   first correction: no ticks, no free-running into another timeline) until the rejoin's correction lands */
void rbm_session_hold(sg_game* game)
{
    rbm* s = get(game);
    if (!s || !s->enabled || s->role != RB_ROLE_CLIENT) return;
    uint32_t slot = s->local_slot;
    s->net = NULL;
    session_create(s, RB_ROLE_CLIENT, slot, sg_game_tick_index(game));
    sg_log(sg_game_context(game), SG_LOG_INFO, "rollback: holding the simulation until the host is back");
}

void rbm_player_joined(sg_game* game, uint32_t slot) { rbm* s = get(game); if (s && s->rb && s->role == RB_ROLE_HOST) rb_host_seat_join(s->rb, slot); }
void rbm_player_left(sg_game* game, uint32_t slot) { rbm* s = get(game); if (s && s->rb && s->role == RB_ROLE_HOST) rb_host_seat_leave(s->rb, slot); }

int rbm_message(sg_game* game, uint32_t slot, const void* bytes, uint32_t len)
{
    rbm* s = get(game);
    uint32_t magic;
    if (len < 4) return 0;
    memcpy(&magic, bytes, 4);
    if (magic != RBM_MSG_MAGIC) return 0;
    if (s && s->rb) rb_receive_reliable(s->rb, slot, (const uint8_t*)bytes + 4, len - 4);
    return 1;
}

void rbm_datagram(sg_game* game, uint32_t slot, const void* bytes, uint32_t len)
{
    rbm* s = get(game);
    if (s && s->rb) { rb_set_now(s->rb, sg_time_seconds() * 1000.0); rb_receive(s->rb, slot, bytes, len); }
}

void rbm_snapshot(sg_game* game, uint64_t tick, const void* bytes, uint32_t len)
{
    rbm* s = get(game);
    if (!s || !s->rb) return;
    if (len > s->corr_cap) {
        uint8_t* p = realloc(s->corr, len);
        if (!p) return;
        s->corr = p;
        s->corr_cap = len;
    }
    memcpy(s->corr, bytes, len);
    s->corr_len = len;
    s->corr_tick = tick;
    s->has_corr = 1;
    rb_correction_arrived(s->rb, tick);
}

/* ------------------------------------------------------------------ io slots (upload rows, hash readbacks) */

static void io_seal(rbm* s, rbm_io* io)
{
    uint64_t v = sg_timeline_last_submitted(sg_game_context(s->g));
    for (int i = 0; i < RBM_IO_SLOTS; i++) if (io[i].pending && !io[i].value) io[i].value = v;
}

static rbm_io* io_free(rbm* s, rbm_io* io)
{
    sg_context* ctx = sg_game_context(s->g);
    for (int i = 0; i < RBM_IO_SLOTS; i++) if (!io[i].pending) return &io[i];
    for (int i = 0; i < RBM_IO_SLOTS; i++) if (io[i].value && sg_timeline_reached(ctx, io[i].value)) return &io[i];
    return NULL;
}

static int io_reserve(rbm* s, rbm_io* io, VkDeviceSize bytes, sg_mem_kind kind, uint32_t records)
{
    sg_context* ctx = sg_game_context(s->g);
    if (!io->buf.buffer || io->buf.size < bytes) {
        if (io->buf.buffer) sg_buffer_destroy(ctx, &io->buf);
        VkDeviceSize sz = bytes < 4096 ? 4096 : bytes * 3 / 2;
        if (sg_buffer_create(ctx, sz, 0, kind, &io->buf) != SG_OK) return 0;
    }
    if (records > io->cap) {
        uint64_t* t = realloc(io->tick, sizeof *t * records);
        uint32_t* g = t ? realloc(io->gen, sizeof *g * records) : NULL;
        if (t) io->tick = t;
        if (!g) return 0;
        io->gen = g;
        io->cap = records;
    }
    io->n = 0;
    io->value = 0;
    io->pending = 1;
    return 1;
}

static void io_destroy(rbm* s, rbm_io* io)
{
    for (int i = 0; i < RBM_IO_SLOTS; i++) {
        if (io[i].buf.buffer) sg_buffer_destroy(sg_game_context(s->g), &io[i].buf);
        free(io[i].tick); free(io[i].gen);
        memset(&io[i], 0, sizeof io[i]);
    }
}

/* hash records whose frame finished */
static void collect_hashes(rbm* s)
{
    sg_context* ctx = sg_game_context(s->g);
    for (int i = 0; i < RBM_IO_SLOTS; i++) {
        rbm_io* io = &s->hrb[i];
        if (!io->pending || !io->value || !sg_timeline_reached(ctx, io->value)) continue;
        const uint32_t* r = io->buf.mapped;
        for (uint32_t k = 0; k < io->n; k++) {
            if (r[k * 4 + 3] != 1u) continue;
            uint64_t h = (uint64_t)r[k * 4] | ((uint64_t)r[k * 4 + 1] << 32);
            if (s->st_every && s->st_tick) {
                uint32_t i = (uint32_t)(io->tick[k] % s->st_cap);
                if (io->gen[k] == 1) {
                    s->st_tick[i] = io->tick[k] + 1; s->st_hash[i] = h;
                    if (s->trace && io->tick[k] % 10 == 0 && io->tick[k] <= 100)
                        sg_log(sg_game_context(s->g), SG_LOG_INFO, "rollback selftest: tick %llu first run %016llx", (unsigned long long)io->tick[k], (unsigned long long)h);
                }
                else if (s->st_tick[i] == io->tick[k] + 1) {
                    s->st_checks++;
                    if (s->st_hash[i] != h && s->st_mismatch++ < 60)
                        sg_log(sg_game_context(s->g), SG_LOG_WARN, "rollback selftest: tick %llu re-simulated to another state (%016llx, first %016llx)",
                               (unsigned long long)io->tick[k], (unsigned long long)h, (unsigned long long)s->st_hash[i]);
                }
            }
            if (s->rb) rb_hash(s->rb, io->tick[k], io->gen[k], h);
            if (s->lg_tick) { uint32_t li = (uint32_t)(io->tick[k] % RBM_LOG_HASHES); s->lg_tick[li] = io->tick[k] + 1; s->lg_hash[li] = h; }
        }
        io->pending = 0;
        io->n = 0;
    }
}

/* ------------------------------------------------------------------ snapshot ring */

static void add_section(rbm* s, int kind, int index, const sg_module* m, uint32_t size, uint32_t hashed)
{
    if (!size) return;
    if (s->sec_n == s->sec_cap) {
        uint32_t cap = s->sec_cap ? s->sec_cap * 2 : 8;
        rbm_section* n = realloc(s->sec, sizeof *n * cap);
        if (!n) return;
        s->sec = n;
        s->sec_cap = cap;
    }
    s->sec[s->sec_n++] = (rbm_section){ kind, index, m, 0, (uint32_t)RBM_ALIGN16(size), hashed > size ? size : hashed };
}

static uint32_t image_bytes(const sg_image* img)
{
    switch (img->format) {
    case VK_FORMAT_R32G32B32A32_SFLOAT: return img->width * img->height * 16;
    case VK_FORMAT_R16G16B16A16_SFLOAT: case VK_FORMAT_R32G32_SFLOAT: return img->width * img->height * 8;
    case VK_FORMAT_R8G8B8A8_UNORM: case VK_FORMAT_R32_SFLOAT: case VK_FORMAT_R32_UINT: case VK_FORMAT_R16G16_SFLOAT: return img->width * img->height * 4;
    default: return 0;
    }
}

/* What a tick's state is made of right now; (re)creates the ring when that changed. */
static int ring_layout(rbm* s)
{
    sg_game* g = s->g;
    s->sec_n = 0;
    sg_buffer* st = sg_game_state_buffer(g);
    if (st && st->buffer && st->size) add_section(s, SEC_STATE, 0, NULL, (uint32_t)st->size, (uint32_t)st->size);
    const sg_module* mods[SG_MAX_MODULES];
    uint32_t n = sg_module_list(mods, SG_MAX_MODULES);
    for (uint32_t i = 0; i < n; i++) {
        void* ms = mods[i]->name ? sg_game_module_state(g, mods[i]->name) : NULL;
        if (!ms || !mods[i]->rollback_size || !mods[i]->rollback_save || !mods[i]->rollback_load) continue;
        uint32_t hashed = 0, size = mods[i]->rollback_size(g, ms, &hashed);
        add_section(s, SEC_MODULE, (int)i, mods[i], size, hashed);
    }
    /* "sgpu.net.replicate": ["Buffer A", ...] lists the Shadertoy buffers that are simulation state */
    const cJSON* sg = cJSON_GetObjectItemCaseSensitive(sg_game_project(g), "sgpu");
    const cJSON* net = sg ? cJSON_GetObjectItemCaseSensitive(sg, "net") : NULL;
    const cJSON* rep = net ? cJSON_GetObjectItemCaseSensitive(net, "replicate") : NULL;
    const cJSON* it;
    cJSON_ArrayForEach(it, rep) {
        if (!cJSON_IsString(it) || strncmp(it->valuestring, "Buffer ", 7) || it->valuestring[7] < 'A' || it->valuestring[7] > 'D') continue;
        int b = it->valuestring[7] - 'A';
        sg_image* img = sg_game_buffer_image(g, b);
        uint32_t bytes = img ? image_bytes(img) : 0;
        add_section(s, SEC_BUFFER, b, NULL, bytes, bytes);
    }
    uint64_t key = 1469598103934665603ull;
    VkDeviceSize o = 0;
    for (uint32_t i = 0; i < s->sec_n; i++) {
        s->sec[i].offset = o;
        o += s->sec[i].size;
        key = (key ^ ((uint64_t)s->sec[i].kind << 56 ^ (uint64_t)s->sec[i].index << 48 ^ s->sec[i].size ^ (uint64_t)s->sec[i].hashed << 24)) * 1099511628211ull;
    }
    VkDeviceSize slot = RBM_ALIGN16(o ? o : 16);
    uint32_t slots = rb_window(s->rb) + 2;
    if (key == s->layout_key && slot == s->slot_bytes && slots == s->slots && s->ring.buffer) return 1;
    sg_context* ctx = sg_game_context(g);
    if (s->ring.buffer) {
        sg_timeline_wait(ctx, sg_timeline_last_submitted(ctx));
        sg_buffer_destroy(ctx, &s->ring);
        sg_log(ctx, SG_LOG_INFO, "rollback: the simulation state changed shape; saved ticks dropped");
    }
    free(s->slot_tick);
    s->slot_tick = malloc(sizeof *s->slot_tick * slots);
    if (!s->slot_tick) return 0;
    for (uint32_t i = 0; i < slots; i++) s->slot_tick[i] = UINT64_MAX;
    if (sg_buffer_create(ctx, slot * slots, 0, SG_MEM_GPU, &s->ring) != SG_OK) {
        sg_log(ctx, SG_LOG_ERROR, "rollback: snapshot ring of %llu bytes: %s", (unsigned long long)(slot * slots), sg_last_error());
        s->slots = 0;
        return 0;
    }
    s->slots = slots;
    s->slot_bytes = slot;
    s->layout_key = key;
    /* partials for the hash: one per chunk of every hashed range */
    uint32_t parts = 0;
    for (uint32_t i = 0; i < s->sec_n; i++) parts += (s->sec[i].hashed / 4 + 255) / 256;
    if (parts > s->partial_n) {
        if (s->partials.buffer) sg_buffer_destroy(ctx, &s->partials);
    if (s->diag_rb.buffer) sg_buffer_destroy(ctx, &s->diag_rb);
    free(s->diag_blob);
        if (sg_buffer_create(ctx, (VkDeviceSize)parts * 8 + 16, 0, SG_MEM_GPU, &s->partials) != SG_OK) { s->partial_n = 0; return 1; }
        s->partial_n = parts;
    }
    sg_log(ctx, SG_LOG_INFO, "rollback: snapshot ring %u ticks x %llu bytes (%u sections)", slots, (unsigned long long)slot, s->sec_n);
    return 1;
}

static void copy_image(VkCommandBuffer cmd, sg_image* img, sg_buffer* buf, VkDeviceSize offset, int to_buf)
{
    VkImageLayout prev = img->layout == VK_IMAGE_LAYOUT_UNDEFINED ? VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL : img->layout;
    sg_cmd_image_barrier(cmd, img, to_buf ? VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL : VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    VkBufferImageCopy r = { .bufferOffset = offset, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .imageExtent = { img->width, img->height, 1 } };
    if (to_buf) vkCmdCopyImageToBuffer(cmd, img->image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, buf->buffer, 1, &r);
    else vkCmdCopyBufferToImage(cmd, buf->buffer, img->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &r);
    sg_cmd_image_barrier(cmd, img, prev);
}

/* save (to_ring) or restore the whole simulation state of ring slot `tick` */
static void ring_copy(rbm* s, VkCommandBuffer cmd, uint64_t tick, int to_ring)
{
    sg_game* g = s->g;
    uint32_t k = (uint32_t)(tick % s->slots);
    VkDeviceSize base = (VkDeviceSize)k * s->slot_bytes;
    sg_cmd_barrier(cmd);
    for (uint32_t i = 0; i < s->sec_n; i++) {
        rbm_section* sec = &s->sec[i];
        VkDeviceSize o = base + sec->offset;
        if (sec->kind == SEC_STATE) {
            sg_buffer* st = sg_game_state_buffer(g);
            VkDeviceSize n = st->size < sec->size ? st->size : sec->size;
            VkBufferCopy c = to_ring ? (VkBufferCopy){ 0, o, n } : (VkBufferCopy){ o, 0, n };
            if (to_ring) vkCmdCopyBuffer(cmd, st->buffer, s->ring.buffer, 1, &c);
            else vkCmdCopyBuffer(cmd, s->ring.buffer, st->buffer, 1, &c);
        } else if (sec->kind == SEC_MODULE) {
            void* ms = sg_game_module_state(g, sec->m->name);
            if (!ms) continue;
            if (to_ring) sec->m->rollback_save(g, ms, cmd, &s->ring, o, sec->size);
            else sec->m->rollback_load(g, ms, cmd, &s->ring, o, sec->size);
        } else {
            sg_image* img = sg_game_buffer_image(g, sec->index);
            if (img && image_bytes(img) <= sec->size) copy_image(cmd, img, &s->ring, o, to_ring);
        }
    }
    sg_cmd_barrier(cmd);
    s->slot_tick[k] = to_ring ? tick : s->slot_tick[k];
}

static int ring_has(rbm* s, uint64_t tick) { return s->slots && s->slot_tick[tick % s->slots] == tick; }

/* the GPU hash of ring slot `tick + 1` (the state after `tick`) into the frame's record slot */
static void record_hash(rbm* s, VkCommandBuffer cmd, uint64_t tick)
{
    if (s->hash_failed || !s->partial_n || !s->hcur) return;
    sg_context* ctx = sg_game_context(s->g);
    if (!s->hash_pipe.pipeline) {
        sg_spirv spv = { (uint32_t*)sg_spv_net_hash_comp, sizeof sg_spv_net_hash_comp };
        if (sg_compute_pipeline_create(ctx, &spv, "main", NULL, 0, 32, &s->hash_pipe) != SG_OK) {
            sg_log(ctx, SG_LOG_ERROR, "rollback: hash kernel: %s", sg_last_error());
            s->hash_failed = 1;
            return;
        }
    }
    rbm_io* io = s->hcur;
    if (io->n >= io->cap || (VkDeviceSize)(io->n + 1) * 16 > io->buf.size) return;
    VkDeviceSize base = (VkDeviceSize)((tick + 1) % s->slots) * s->slot_bytes;
    struct { uint64_t src, dst; uint32_t words, chunk, base, mode; } p;
    uint32_t part = 0;
    for (uint32_t i = 0; i < s->sec_n; i++) {
        uint32_t words = s->sec[i].hashed / 4;
        if (!words) continue;
        p.src = s->ring.address + base + s->sec[i].offset;
        p.dst = s->partials.address;
        p.words = words; p.chunk = 256; p.base = part; p.mode = 0;
        uint32_t chunks = (words + 255) / 256;
        sg_cmd_dispatch(cmd, &s->hash_pipe, NULL, 0, &p, sizeof p, (chunks + 63) / 64, 1, 1);
        part += chunks;
    }
    sg_cmd_barrier(cmd);
    p.src = s->partials.address;
    p.dst = io->buf.address + (VkDeviceSize)io->n * 16;
    p.words = part; p.chunk = 0; p.base = 0; p.mode = 1;
    sg_cmd_dispatch(cmd, &s->hash_pipe, NULL, 0, &p, sizeof p, 1, 1, 1);
    RBM_WROTE(cmd, io->buf.buffer, (VkDeviceSize)io->n * 16, 16);   /* the web build sees address stores only when told */
    sg_cmd_barrier(cmd);
    io->tick[io->n] = tick;
    io->gen[io->n] = rb_sim_generation(s->rb, tick);
    io->n++;
}

/* ------------------------------------------------------------------ corrections: the host's whole saved tick
 *
 * Blob: u32 'SGRL' · u32 1 · u64 layout key · u64 tick · u32 slot bytes · u32 0 · u64 0 · the ring slot. Sent through
 * the net module's delta snapshot pipeline (XOR against the last one the client has, LZ, paced). Same build and the
 * same state shape on both machines: the client loads it into its own ring slot and restores from there, warm starts,
 * message inboxes and all, so the corrected state is bit-identical to the host's. Another shape: the replicated
 * subset (net_module's snapshot) instead. */
#define RBM_SLOT_MAGIC 0x4C524753u   /* "SGRL" */
#define RBM_SLOT_HEAD  32u

static int corr_is_slot(rbm* s)
{
    if (s->corr_len < RBM_SLOT_HEAD || rd32_(s->corr) != RBM_SLOT_MAGIC) return 0;
    uint64_t key; uint32_t bytes;
    memcpy(&key, s->corr + 8, 8);
    memcpy(&bytes, s->corr + 24, 4);
    if (key != s->layout_key || bytes != s->slot_bytes || s->corr_len < RBM_SLOT_HEAD + bytes) {
        sg_log(sg_game_context(s->g), SG_LOG_INFO, "rollback: the host's state has another shape (%u bytes, here %llu): the replicated part now, an exact correction next",
               bytes, (unsigned long long)s->slot_bytes);
        rb_request_correction(s->rb);   /* once this machine's state has the host's shape (a scene still loading), the next one is exact */
        return 0;
    }
    return 1;
}

/* client: the host's slot into our ring slot r, through a staging slot the GPU is done with (never a wait: with none
   free the correction waits for the next frame). Returns 1 when recorded. */
static int upload_slot(rbm* s, VkCommandBuffer cmd, uint64_t r)
{
    rbm_io* io = io_free(s, s->cup);
    if (!io || !io_reserve(s, io, s->slot_bytes, SG_MEM_UPLOAD, 0)) { if (io) io->pending = 0; return 0; }
    memcpy(io->buf.mapped, s->corr + RBM_SLOT_HEAD, (size_t)s->slot_bytes);
    sg_cmd_barrier(cmd);
    VkBufferCopy c = { 0, (VkDeviceSize)(r % s->slots) * s->slot_bytes, s->slot_bytes };
    vkCmdCopyBuffer(cmd, io->buf.buffer, s->ring.buffer, 1, &c);
    sg_cmd_barrier(cmd);
    s->slot_tick[r % s->slots] = r;
    return 1;
}

/* host: ring slot r into a readback; sent from update once it landed */
static void record_slot(rbm* s, VkCommandBuffer cmd, uint64_t r)
{
    rbm_io* io = io_free(s, s->cio);
    if (!io || !io_reserve(s, io, RBM_SLOT_HEAD + s->slot_bytes, SG_MEM_READBACK, 1)) {
        sg_log(sg_game_context(s->g), SG_LOG_WARN, "rollback: correction of tick %llu skipped (readbacks in flight)", (unsigned long long)r);
        if (io) io->pending = 0;
        return;
    }
    sg_cmd_barrier(cmd);
    VkBufferCopy c = { (VkDeviceSize)(r % s->slots) * s->slot_bytes, RBM_SLOT_HEAD, s->slot_bytes };
    vkCmdCopyBuffer(cmd, s->ring.buffer, io->buf.buffer, 1, &c);
    sg_cmd_barrier(cmd);
    uint8_t* h = io->buf.mapped;
    uint32_t magic = RBM_SLOT_MAGIC, ver = 1, bytes = (uint32_t)s->slot_bytes, zero = 0;
    uint64_t z64 = 0;
    memcpy(h, &magic, 4); memcpy(h + 4, &ver, 4); memcpy(h + 8, &s->layout_key, 8); memcpy(h + 16, &r, 8);
    memcpy(h + 24, &bytes, 4); memcpy(h + 28, &zero, 4); (void)z64;
    io->tick[0] = r;
    io->n = 1;
}

static void send_slots(rbm* s)
{
    sg_context* ctx = sg_game_context(s->g);
    for (int i = 0; i < RBM_IO_SLOTS; i++) {
        rbm_io* io = &s->cio[i];
        if (!io->pending || !io->value || !sg_timeline_reached(ctx, io->value)) continue;
        if (s->net && io->n) sg_netc_send_snapshot(s->net, io->tick[0], io->buf.mapped, (uint32_t)(RBM_SLOT_HEAD + s->slot_bytes));
        io->pending = 0;
        io->n = 0;
    }
}

/* ------------------------------------------------------------------ desync diagnosis */


/* A desync without a diagnosis is open and the host's correction of tick r arrived: read back our own saved tick r
   (before the correction overwrites it) to compare the two on the CPU. */
static void diag_record(rbm* s, VkCommandBuffer cmd, uint64_t r)
{
    const rb_desync* d;
    uint32_t n = rb_desyncs(s->rb, &d);
    if (!n || d[n - 1].detail[0] || !ring_has(s, r)) return;
    sg_context* ctx = sg_game_context(s->g);
    if (!s->diag_rb.buffer || s->diag_rb.size < s->slot_bytes) {
        if (s->diag_rb.buffer) sg_buffer_destroy(ctx, &s->diag_rb);
        if (sg_buffer_create(ctx, s->slot_bytes, 0, SG_MEM_READBACK, &s->diag_rb) != SG_OK) return;
    }
    uint8_t* blob = realloc(s->diag_blob, s->corr_len);
    if (!blob) return;
    s->diag_blob = blob;
    memcpy(blob, s->corr, s->corr_len);
    s->diag_len = s->corr_len;
    sg_cmd_barrier(cmd);
    VkBufferCopy c = { (VkDeviceSize)(r % s->slots) * s->slot_bytes, 0, s->slot_bytes };
    vkCmdCopyBuffer(cmd, s->ring.buffer, s->diag_rb.buffer, 1, &c);
    sg_cmd_barrier(cmd);
    s->diag_tick = r;
    s->diag_value = 0;
    s->diag_pending = 1;
}


/* the readback landed: our saved tick next to the host's (same layout), section by section */
static void diag_compare(rbm* s)
{
    const uint8_t* mine = s->diag_rb.mapped;
    char text[160] = "";
    if (s->diag_len >= RBM_SLOT_HEAD + s->slot_bytes && rd32_(s->diag_blob) == RBM_SLOT_MAGIC) {
        const uint8_t* host = s->diag_blob + RBM_SLOT_HEAD;
        /* first what the hash covers; the rest (transforms, ...) may differ between machines and only says something
           when nothing hashed does */
        for (uint32_t q = 0; q < s->sec_n * 2 && !text[0]; q++) {
            const rbm_section* sec = &s->sec[q % s->sec_n];
            if ((q < s->sec_n) != (sec->hashed != 0)) continue;
            const uint8_t* a = mine + sec->offset, *b = host + sec->offset;
            if (!memcmp(a, b, sec->size)) continue;
            if (sec->kind == SEC_MODULE && sec->m->name && !strcmp(sec->m->name, "components"))
                sg_components_rollback_diff(s->g, a, b, sec->size, text, sizeof text);
            else if (sec->kind == SEC_MODULE && sec->m->name && !strcmp(sec->m->name, "physics"))
                sg_physics_rollback_diff(s->g, a, b, sec->size, text, sizeof text);
            if (!text[0])
                for (uint32_t i = 0; i < sec->size / 4; i++) {
                    uint32_t x = rd32_(a + i * 4), y = rd32_(b + i * 4);
                    if (x == y) continue;
                    float fx, fy; memcpy(&fx, &x, 4); memcpy(&fy, &y, 4);
                    snprintf(text, sizeof text, "%s word %u: %d / %g here, %d / %g on the host",
                             sec->kind == SEC_STATE ? "state" : sec->kind == SEC_BUFFER ? "Buffer" : sec->m->name, i, (int32_t)x, fx, (int32_t)y, fy);
                    break;
                }
        }
        if (!text[0]) snprintf(text, sizeof text, "tick %llu is identical here and on the host (the difference was before it)", (unsigned long long)s->diag_tick);
    } else snprintf(text, sizeof text, "the host's state has another shape: no word-level diagnosis");
    rb_desync_detail(s->rb, RB_NONE, text);
    sg_log(sg_game_context(s->g), SG_LOG_WARN, "rollback: desync diagnosis (tick %llu): %s", (unsigned long long)s->diag_tick, text);
}

/* ------------------------------------------------------------------ input rows */

static void local_record(rbm* s, uint8_t* out, int first)
{
    uint32_t bytes = s->words * 4;
    memset(out, 0, bytes);
    if (s->has_override) { memcpy(out, s->local_override, s->local_override_len < bytes ? s->local_override_len : bytes); return; }
    if (!s->raw && sg_components_net_capture) {
        sg_components_net_capture(s->g, 0, (uint32_t*)out, s->words);
        return;
    }
    /* the raw key record: held / pressed / toggled bits, iMouse, mouse delta, buttons */
    uint8_t keys[768];
    float mouse[4], delta[2];
    uint32_t buttons = 0;
    sg_game_get_local_input(s->g, keys, mouse, delta, &buttons);
    for (int k = 0; k < 256; k++) {
        if (keys[k]) out[k >> 3] |= (uint8_t)(1u << (k & 7));
        if (keys[256 + k] && first) out[32 + (k >> 3)] |= (uint8_t)(1u << (k & 7));
        if (keys[512 + k]) out[64 + (k >> 3)] |= (uint8_t)(1u << (k & 7));
    }
    memcpy(out + 96, mouse, 16);
    if (!first) delta[0] = delta[1] = 0;
    memcpy(out + 112, delta, 8);
    memcpy(out + 120, &buttons, 4);
}

/* every seat's rows for `tick` into block (players image, then keyboard image) */
static uint32_t rp_stride(const rbm* s) { return 2 + s->rp_seats * (1 + s->rp_words); }

/* a seat's input at tick as the simulation sees it: the replay's log, else the session (confirmed or predicted) */
static uint32_t seat_input(rbm* s, uint32_t seat, uint64_t tick, uint8_t* out)
{
    uint32_t bytes = s->words * 4;
    if (!s->replay) return rb_input(s->rb, seat, tick, out);
    memset(out, 0, bytes);
    if (tick < s->rp_first || tick >= s->rp_first + s->rp_count || seat >= s->rp_seats) return 0;
    const uint32_t* r = s->rp_data + (size_t)(tick - s->rp_first) * rp_stride(s) + 2 + (size_t)seat * (1 + s->rp_words);
    uint32_t n = s->rp_words < s->words ? s->rp_words : s->words;
    memcpy(out, r + 1, (size_t)n * 4);
    uint32_t f = r[0] & ~(uint32_t)RB_SLOT_LOCAL;
    return f | (seat == s->rp_seat ? RB_SLOT_LOCAL : 0u);
}

static void meta_word(const char** c, char* out, size_t cap)
{
    while (**c == ' ') (*c)++;
    size_t n = 0;
    while (**c && **c != ' ' && **c != '\n' && **c != '\r') { if (n + 1 < cap) out[n++] = **c; (*c)++; }
    out[n] = 0;
    if (!strcmp(out, "-")) out[0] = 0;
}

static void replay_meta_line(rbm* s, const char* line)
{
    unsigned long long t; int used = 0;
    if (line[0] == 'R') {
        rbm_meta_seat m; memset(&m, 0, sizeof m);
        if (sscanf(line, "R %llu %u %u %u %u %u%n", &t, &m.slot, &m.connected, &m.platform, &m.transport, &m.rtt, &used) != 6) return;
        m.tick = t;
        const char* c = line + used;
        if (*c == ' ') c++;
        size_t n = strcspn(c, "\r\n");
        if (n >= sizeof m.name) n = sizeof m.name - 1;
        memcpy(m.name, c, n); m.name[n] = 0;
        if (s->rp_meta_n == s->rp_meta_cap) {
            uint32_t cap = s->rp_meta_cap ? s->rp_meta_cap * 2 : 64;
            rbm_meta_seat* d = realloc(s->rp_meta, cap * sizeof *d);
            if (!d) return;
            s->rp_meta = d; s->rp_meta_cap = cap;
        }
        s->rp_meta[s->rp_meta_n++] = m;
    } else {
        rbm_meta_info m; memset(&m, 0, sizeof m);
        if (sscanf(line, "N %llu%n", &t, &used) != 1) return;
        m.tick = t;
        const char* c = line + used;
        char w[192];
        meta_word(&c, m.code, sizeof m.code);
        meta_word(&c, w, sizeof w); m.room_state = (uint32_t)strtoul(w, NULL, 10);
        meta_word(&c, w, sizeof w); m.flags = (uint32_t)strtoul(w, NULL, 10);
        meta_word(&c, m.link, sizeof m.link);
        if (s->rp_info_n == s->rp_info_cap) {
            uint32_t cap = s->rp_info_cap ? s->rp_info_cap * 2 : 16;
            rbm_meta_info* d = realloc(s->rp_info, cap * sizeof *d);
            if (!d) return;
            s->rp_info = d; s->rp_info_cap = cap;
        }
        s->rp_info[s->rp_info_n++] = m;
    }
}

/* the live side: what the net session says now, logged when it changes */
static void log_meta(rbm* s)
{
    uint32_t np = sg_game_max_players(s->g);
    uint64_t t = sg_game_tick_index(s->g);
    if (s->lm_seats < np) {
        rbm_meta_seat* d = realloc(s->lm_seat, np * sizeof *d);
        if (!d) return;
        memset(d + s->lm_seats, 0xff, (np - s->lm_seats) * sizeof *d);   /* never logged: differs from anything */
        s->lm_seat = d; s->lm_seats = np;
    }
    for (uint32_t k = 0; k < np; k++) {
        sg_net_player_info p = { .size = sizeof p };
        if (sg_net_player_info_get(s->g, k, &p) != SG_OK) continue;
        rbm_meta_seat* o = &s->lm_seat[k];
        int changed = o->connected != p.connected || o->platform != p.platform || o->transport != p.transport ||
                      strncmp(o->name, p.name, sizeof o->name) != 0;
        int rtt = o->rtt != p.rtt_ms && t >= o->tick + 60;
        if (!changed && !rtt) continue;
        o->tick = t; o->slot = k; o->connected = p.connected; o->platform = p.platform; o->transport = p.transport; o->rtt = p.rtt_ms;
        snprintf(o->name, sizeof o->name, "%s", p.name);
        for (char* c = o->name; *c; c++) if (*c == '\n' || *c == '\r') *c = ' ';
        fprintf(s->log_fp, "R %llu %u %u %u %u %u %s\n", (unsigned long long)t, k, o->connected, o->platform, o->transport, o->rtt, o->name);
    }
    sg_net_info i = { .size = sizeof i };
    if (sg_net_get_info(s->g, &i) == SG_OK) {
        char b[256];
        snprintf(b, sizeof b, "%s %u %u %s", i.code[0] ? i.code : "-", i.room_state, i.flags, i.link[0] ? i.link : "-");
        for (char* c = b; *c; c++) if (*c == '\n' || *c == '\r') *c = ' ';
        if (strcmp(b, s->lm_info)) {
            snprintf(s->lm_info, sizeof s->lm_info, "%s", b);
            fprintf(s->log_fp, "N %llu %s\n", (unsigned long long)t, b);
        }
    }
}

/* net_session.c: a replay answers the session queries from its log (the recorded seat's view) */
int rbm_replay_player_info(sg_game* game, uint32_t slot, sg_net_player_info* p)
{
    rbm* s = get(game);
    if (!s || !s->replay || !s->rp_meta_n) return 0;
    uint64_t t = sg_game_tick_index(game);
    const rbm_meta_seat* m = NULL;
    for (uint32_t i = 0; i < s->rp_meta_n; i++)
        if (s->rp_meta[i].slot == slot && s->rp_meta[i].tick <= t) m = &s->rp_meta[i];
    if (!m) return 1;
    p->connected = m->connected;
    p->platform = m->platform;
    p->transport = m->transport;
    p->rtt_ms = m->rtt;
    snprintf(p->name, sizeof p->name, "%s", m->name);
    if (slot == 0 && s->rp_seat != 0) {
        /* a client sees the host at its own round trip, over its own path */
        for (uint32_t i = 0; i < s->rp_meta_n; i++)
            if (s->rp_meta[i].slot == s->rp_seat && s->rp_meta[i].tick <= t) { p->rtt_ms = s->rp_meta[i].rtt; p->transport = s->rp_meta[i].transport; }
    }
    return 1;
}

int rbm_replay_net_info(sg_game* game, sg_net_info* i)
{
    rbm* s = get(game);
    if (!s || !s->replay) return 0;
    uint64_t t = sg_game_tick_index(game);
    i->role = s->rp_seat == 0 ? 1 : 2;
    i->state = SG_NET_STATE_CONNECTED;
    i->local_slot = s->rp_seat;
    uint32_t players = 0;
    if (t >= s->rp_first && t < s->rp_first + s->rp_count)
        for (uint32_t k = 0; k < s->rp_seats; k++) players += (s->rp_data[(size_t)(t - s->rp_first) * rp_stride(s) + 2 + (size_t)k * (1 + s->rp_words)] & RB_SLOT_CONNECTED) ? 1 : 0;
    i->player_count = players ? players : 1;
    const rbm_meta_info* m = NULL;
    for (uint32_t k = 0; k < s->rp_info_n; k++) if (s->rp_info[k].tick <= t) m = &s->rp_info[k];
    if (m) {
        i->room_state = m->room_state;
        i->flags = m->flags;
        if (s->rp_seat == 0) {   /* the code and link are the host's to show */
            snprintf(i->code, sizeof i->code, "%s", m->code);
            snprintf(i->link, sizeof i->link, "%s", m->link);
        }
    }
    return 1;
}

static int replay_load(rbm* s, const char* path)
{
    FILE* f = fopen(path, "rb");
    if (!f) return 0;
    char line[8192];
    uint32_t words = 0, seats = 0;
    if (!fgets(line, sizeof line, f) || sscanf(line, "SGRB-LOG 1 words=%u seats=%u", &words, &seats) != 2 || !words || !seats) { fclose(f); return 0; }
    s->rp_words = words; s->rp_seats = seats;
    size_t cap = 0;
    uint64_t prev = 0;
    while (fgets(line, sizeof line, f)) {
        unsigned long long t, h;
        int used = 0;
        if (line[0] == 'R' || line[0] == 'N') { replay_meta_line(s, line); continue; }
        if (sscanf(line, "%llu %llx%n", &t, &h, &used) != 2) continue;
        if (s->rp_count && t != prev + 1) break;   /* a gap ends the usable log */
        if (!s->rp_count) s->rp_first = t;
        if (s->rp_count == cap) {
            cap = cap ? cap * 2 : 4096;
            uint32_t* d = realloc(s->rp_data, cap * rp_stride(s) * sizeof *d);
            if (!d) break;
            s->rp_data = d;
        }
        uint32_t* r = s->rp_data + s->rp_count * rp_stride(s);
        memset(r, 0, rp_stride(s) * sizeof *r);
        r[0] = (uint32_t)h; r[1] = (uint32_t)(h >> 32);
        const char* c = line + used;
        for (uint32_t k = 0; k < seats; k++) {
            unsigned fl = 0; int u = 0;
            if (sscanf(c, " %x:%n", &fl, &u) != 1) break;
            c += u;
            uint32_t* sr = r + 2 + k * (1 + words);
            sr[0] = fl;
            for (uint32_t w = 0; w < words; w++) { unsigned v = 0; int u2 = 0; if (sscanf(c, "%x%n", &v, &u2) != 1) break; sr[1 + w] = v; c += u2; if (*c == ',') c++; }
        }
        prev = t;
        s->rp_count++;
    }
    fclose(f);
    return s->rp_count > 0;
}

/* the log: every tick that is final here (confirmed, and simulated), with its hash once the GPU's readback landed (0 for
   a tick whose hash never came) */
static void log_write(rbm* s, uint64_t limit)
{
    if (!s->log_fp || !s->rb) return;
    uint32_t seats = s->replay ? s->rp_seats : (rb_seats(s->rb) ? rb_seats(s->rb) : 1);
    if (!s->log_started) {
        fprintf(s->log_fp, "SGRB-LOG 1 words=%u seats=%u\n", s->words, sg_game_max_players(s->g));
        s->log_started = 1;
    }
    uint32_t bytes = s->words * 4, np = sg_game_max_players(s->g);
    uint8_t* in = malloc(bytes);
    if (!in) return;
    (void)seats;
    while (s->log_next < limit) {
        uint64_t t = s->log_next, h = 0;
        uint32_t li = (uint32_t)(t % RBM_LOG_HASHES);
        int have = s->lg_tick && s->lg_tick[li] == t + 1;
        if (have) h = s->lg_hash[li];
        if (!have && t + 30 > limit) break;   /* its hash is still on its way */
        if (!have && s->role == RB_ROLE_CLIENT) { s->log_next++; continue; }   /* jumped over (a correction): never simulated here */
        fprintf(s->log_fp, "%llu %016llx", (unsigned long long)t, (unsigned long long)h);
        for (uint32_t k = 0; k < np; k++) {
            uint32_t f = seat_input(s, k, t, in) & ~(uint32_t)RB_SLOT_LOCAL;
            fprintf(s->log_fp, " %x:", f);
            for (uint32_t w = 0; w < s->words; w++) { uint32_t v; memcpy(&v, in + w * 4, 4); fprintf(s->log_fp, w ? ",%x" : "%x", v); }
        }
        fputc('\n', s->log_fp);
        s->log_next++;
    }
    fflush(s->log_fp);
    free(in);
}

static void build_block(rbm* s, uint64_t tick, uint8_t* block, const rb_stats* frame_st, uint32_t desyncs)
{
    uint32_t np = sg_game_max_players(s->g), bytes = s->words * 4;
    float* px = (float*)block;
    memset(block, 0, (size_t)s->block_bytes);
    uint8_t* in = malloc(bytes);
    if (!in) return;
    const rb_stats st = *frame_st;   /* the frame's numbers (the same for each of its ticks: equal blocks stay equal) */
    uint64_t conf = st.confirmed_tick == RB_NONE ? 0 : st.confirmed_tick;
    uint8_t* kb = block + s->kb_offset;
    for (uint32_t p = 0; p < np; p++) {
        uint32_t f = seat_input(s, p, tick, in);
        float* base = px + (size_t)p * 4 * 256 * 4;
        if (s->raw && (f & RB_SLOT_CONNECTED)) {
            for (int k = 0; k < 256; k++) {
                float v[3] = { (float)(in[k >> 3] >> (k & 7) & 1), (float)(in[32 + (k >> 3)] >> (k & 7) & 1), (float)(in[64 + (k >> 3)] >> (k & 7) & 1) };
                for (int row = 0; row < 3; row++) { float* t = base + ((size_t)row * 256 + k) * 4; t[0] = t[1] = t[2] = v[row]; t[3] = 1.0f; }
                if (f & RB_SLOT_LOCAL) for (int row = 0; row < 3; row++) kb[row * 256 + k] = v[row] > 0 ? 255 : 0;
            }
        }
        float* row3 = base + (size_t)3 * 256 * 4;
        if (s->raw) {
            float m[4], dl[2]; uint32_t buttons;
            memcpy(m, in + 96, 16); memcpy(dl, in + 112, 8); memcpy(&buttons, in + 120, 4);
            memcpy(row3, m, 16);
            row3[4] = dl[0]; row3[5] = -dl[1]; row3[6] = (float)buttons;
        }
        row3[7] = (f & RB_SLOT_CONNECTED) ? 1.0f : 0.0f;
        float* net = row3 + RBM_NET_TEXEL * 4;
        net[0] = (float)f; net[1] = 0; net[2] = (float)st.predicted_ticks; net[3] = (float)st.input_delay;
        net[4] = (float)(conf & 0xFFFF); net[5] = (float)((conf >> 16) & 0xFFFF); net[6] = (float)desyncs; net[7] = s->role != RB_ROLE_OFFLINE || s->replay ? 1.0f : 0.0f;
        uint32_t room = (256 - RBM_NET_TEXEL - 4) * 2;
        for (uint32_t w = 0; w < s->words && w < room; w++) {
            uint32_t v;
            memcpy(&v, in + w * 4, 4);
            float* t = net + 16 + (w >> 1) * 4 + (w & 1) * 2;
            t[0] = (float)(v & 0xFFFF); t[1] = (float)(v >> 16);
        }
    }
    free(in);
}

/* ------------------------------------------------------------------ module callbacks */

static sg_result rbm_create(sg_game* game, const cJSON* project, void** state)
{
    *state = NULL;
    sg_net_config cfg;
    sg_net_config_parse(project, &cfg);
    if (cfg.mode != SG_NET_MODE_ROLLBACK) return SG_OK;   /* stays out of the project */
    rbm* s = calloc(1, sizeof *s);
    if (!s) return sg_fail(SG_ERROR, "rollback: out of memory");
    s->g = game;
    s->cfg = cfg;
    s->enabled = 1;
    /* tests: SGPU_ROLLBACK_PERTURB=FRAME:WORD:VALUE (sg_rollback_debug_perturb at that frame), SGPU_ROLLBACK_REPORT=1
       (a "SGPU_ROLLBACK {json}" line when the game ends) */
    s->env_perturb_frame = -1;
    const char* stt = getenv("SGPU_ROLLBACK_SELFTEST");
    if (stt && sscanf(stt, "%u:%u", &s->st_every, &s->st_depth) == 2 && s->st_every && s->st_depth) {
        s->st_cap = 1024;
        s->st_tick = calloc(s->st_cap, sizeof *s->st_tick);
        s->st_hash = calloc(s->st_cap, sizeof *s->st_hash);
    } else s->st_every = 0;
    const char* lg = getenv("SGPU_ROLLBACK_LOG");
    if (lg && lg[0] && (s->log_fp = fopen(lg, "w"))) {
        /* logging hashes every tick, offline ones too (a host's lobby before it hosts is part of the session) */
        s->log_path = strdup(lg);
        s->lg_tick = calloc(RBM_LOG_HASHES, sizeof *s->lg_tick);
        s->lg_hash = calloc(RBM_LOG_HASHES, sizeof *s->lg_hash);
    }
    const char* rp = getenv("SGPU_ROLLBACK_REPLAY");
    if (rp && rp[0]) {
        const char* seat = getenv("SGPU_ROLLBACK_REPLAY_SEAT");
        s->rp_seat = seat ? (uint32_t)atoi(seat) : 0;
        s->replay = replay_load(s, rp);
        if (s->replay) sg_log(sg_game_context(game), SG_LOG_INFO, "rollback: replaying %s as seat %u: ticks %llu..%llu, %u seats, %u words",
                              rp, s->rp_seat, (unsigned long long)s->rp_first, (unsigned long long)(s->rp_first + s->rp_count - 1), s->rp_seats, s->rp_words);
        else sg_log(sg_game_context(game), SG_LOG_ERROR, "rollback: can't read the replay log %s", rp);
    }
    const char* tb = getenv("SGPU_ROLLBACK_TICK_BUDGET");
    s->tick_budget = tb && atoi(tb) > 0 ? (uint32_t)atoi(tb) : 0;
    const char* tr = getenv("SGPU_ROLLBACK_TRACE");
    s->trace = tr && tr[0] == '1';
    const char* pe = getenv("SGPU_ROLLBACK_PERTURB");
    unsigned long long pf; unsigned pw, pv;
    if (pe && sscanf(pe, "%llu:%u:%u", &pf, &pw, &pv) == 3) { s->env_perturb_frame = (int64_t)pf; s->env_perturb_word = pw; s->env_perturb_value = pv; }
    *state = s;
    return SG_OK;
}

static void rbm_destroy(sg_game* game, void* state)
{
    rbm* s = state;
    if (!s) return;
    sg_game_set_module_state(game, "rollback", NULL);   /* the net module (destroyed later) must not reach us any more */
    sg_context* ctx = sg_game_context(s->g);
    if (s->st_every) { printf("SGPU_ROLLBACK_SELFTEST {\"checks\":%llu,\"mismatches\":%llu}\n", (unsigned long long)s->st_checks, (unsigned long long)s->st_mismatch); fflush(stdout); }
    free(s->st_tick); free(s->st_hash);
    if (s->log_fp) { log_write(s, s->log_next); fclose(s->log_fp); }
    free(s->log_path); free(s->lg_tick); free(s->lg_hash); free(s->lm_seat); free(s->rp_meta); free(s->rp_info);
    free(s->rp_data);
    const char* rep = getenv("SGPU_ROLLBACK_REPORT");
    if (rep && rep[0] == '1' && s->rb && s->reported != sg_game_tick_index(game) + 1) {   /* (not once more when the game ends with its session) */
        size_t n = rb_debug_json(s->rb, NULL, 0);
        char* j = malloc(n + 1);
        if (j) { rb_debug_json(s->rb, j, n + 1); printf("SGPU_ROLLBACK {%s}\n", j); fflush(stdout); free(j); }
    }
    if (s->rb) rb_destroy(s->rb);
    if (s->ring.buffer) sg_buffer_destroy(ctx, &s->ring);
    if (s->partials.buffer) sg_buffer_destroy(ctx, &s->partials);
    if (s->hash_pipe.pipeline) sg_pipeline_destroy(ctx, &s->hash_pipe);
    io_destroy(s, s->hrb);
    io_destroy(s, s->cio);
    io_destroy(s, s->cup);
    io_destroy(s, s->up);
    free(s->slot_tick); free(s->sec); free(s->corr); free(s->local_override); free(s->trace_last); free(s->block_sum); free(s->block);
    free(s);
}

static void rbm_reset(sg_game* game, void* state, VkCommandBuffer cmd)
{
    rbm* s = state;
    (void)cmd;
    if (!s) return;
    /* a fresh game (scene load, reset): the session keeps going from the game's tick; old ticks are gone */
    if (s->slot_tick) for (uint32_t i = 0; i < s->slots; i++) s->slot_tick[i] = UINT64_MAX;
    /* (alone there is nobody to keep the session for, and it has to begin anew: rb_set_tick never goes back, so a game
       that began at tick 0 again took no key until it had run as long as the one before it) */
    if (s->rb && s->role == RB_ROLE_OFFLINE) session_create(s, RB_ROLE_OFFLINE, 0, sg_game_tick_index(game));
    else if (s->rb && s->role != RB_ROLE_CLIENT) rb_set_tick(s->rb, sg_game_tick_index(game));
}

static void rbm_update(sg_game* game, void* state, double dt)
{
    rbm* s = state;
    (void)dt;
    if (!s) return;
    if (!s->rb) session_create(s, RB_ROLE_OFFLINE, 0, sg_game_tick_index(game));
    if (s->log_fp && !s->log_started) s->log_next = sg_game_tick_index(game);
    if (s->log_fp) {
        uint64_t conf = rb_confirmed_tick(s->rb);
        uint64_t lim = s->replay || s->role == RB_ROLE_OFFLINE ? sg_game_tick_index(game) : (conf == RB_NONE ? 0 : conf + 1);
        if (lim > sg_game_tick_index(game)) lim = sg_game_tick_index(game);
        /* a window behind as well: no rewind reaches further back, so a logged tick never changes afterwards (a leave
           stamped at a seat's last input, inputs the host declared for a slow seat) */
        if (!s->replay && s->role != RB_ROLE_OFFLINE) {
            uint64_t w = (uint64_t)rb_window(s->rb) + 2, gt = sg_game_tick_index(game);
            if (lim + w > gt) lim = gt > w ? gt - w : 0;
        }
        log_write(s, lim);
        if (!s->replay) log_meta(s);
    }
    if (s->replay) {
        /* the recorded session's view for the replayed seat: host or client, its slot, the players connected */
        uint64_t t = sg_game_tick_index(game);
        uint32_t players = 0;
        if (t >= s->rp_first && t < s->rp_first + s->rp_count)
            for (uint32_t k = 0; k < s->rp_seats; k++) players += (s->rp_data[(size_t)(t - s->rp_first) * rp_stride(s) + 2 + (size_t)k * (1 + s->rp_words)] & RB_SLOT_CONNECTED) ? 1 : 0;
        sg_game_set_net_status(game, s->rp_seat == 0 ? 1 : 2, players ? players : 1, s->rp_seat, 0);
    }
    if (s->env_perturb_frame >= 0 && s->frames == (uint64_t)s->env_perturb_frame) {
        s->perturb = 1; s->perturb_word = s->env_perturb_word; s->perturb_xor = s->env_perturb_value;
        sg_log(sg_game_context(game), SG_LOG_INFO, "rollback: debug perturb of state word %u at frame %llu", s->perturb_word, (unsigned long long)s->frames);
    }
    s->frames++;
    io_seal(s, s->hrb);
    io_seal(s, s->up);
    io_seal(s, s->cio);
    collect_hashes(s);
    send_slots(s);
    io_seal(s, s->cup);
    if (s->diag_pending) {
        sg_context* ctx = sg_game_context(game);
        if (!s->diag_value) s->diag_value = sg_timeline_last_submitted(ctx);
        else if (sg_timeline_reached(ctx, s->diag_value)) { s->diag_pending = 0; diag_compare(s); }
    }
    if (s->net && s->role == RB_ROLE_HOST) {
        sg_netc_stats st;
        st.size = sizeof st;
        if (sg_netc_stats_get(s->net, &st) == SG_OK) rb_set_link(s->rb, st.rtt_ms, st.rtt_ms / 8);
    }
}

static void rbm_begin_frame_(sg_game* game, rbm* s, VkCommandBuffer cmd);
static void rbm_begin_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    rbm* s = state;
    if (!s || !s->rb || sg_game_is_editing(game)) return;
    double t0 = sg_time_seconds();
    static double last;
    if (s->trace && last > 0 && t0 - last > 0.25) sg_log(sg_game_context(game), SG_LOG_INFO, "rollback trace: %.0f ms between frames", (t0 - last) * 1000.0);
    rbm_begin_frame_(game, s, cmd);
    double t1 = sg_time_seconds();
    if (s->trace && t1 - t0 > 0.05) sg_log(sg_game_context(game), SG_LOG_INFO, "rollback trace: begin_frame took %.0f ms", (t1 - t0) * 1000.0);
    last = t1;
}

static void rbm_begin_frame_(sg_game* game, rbm* s, VkCommandBuffer cmd)
{
    int online = s->role != RB_ROLE_OFFLINE || s->st_every || s->replay || s->log_fp;
    uint32_t due = sg_game_ticks_due(game);
    rb_plan plan;
    rb_frame_plan(s->rb, sg_time_seconds() * 1000.0, due, &plan);
    if (s->st_every && s->role == RB_ROLE_OFFLINE && s->frames % s->st_every == 0 && rb_frontier(s->rb) > s->st_depth + 2)
        plan.rewind_to = rb_frontier(s->rb) - s->st_depth;
    if (online && !ring_layout(s)) online = 0;
    uint64_t gtick = sg_game_tick_index(game);

    /* a re-simulation still under way (spread over frames): a rewind to a tick it hasn't reached yet needs no restore,
       it simply re-simulates with the new inputs when it gets there (a host correction there waits for the next frame) */
    if (online && plan.rewind_to != RB_NONE && gtick < rb_frontier(s->rb) && plan.rewind_to >= gtick && !plan.apply_correction) {
        if (plan.record_correction) rb_request_correction(s->rb);
        plan.rewind_to = RB_NONE;
        plan.record_correction = 0;
    }

    if (online && plan.rewind_to != RB_NONE) {
        uint64_t r = plan.rewind_to;
        if (plan.apply_correction && s->has_corr && s->corr_tick == r && !s->diag_pending) diag_record(s, cmd, r);
        if (s->trace) sg_log(sg_game_context(game), SG_LOG_INFO, "rollback trace: frame %llu rewind %llu -> %llu%s%s (ring %d)", (unsigned long long)s->frames,
                             (unsigned long long)gtick, (unsigned long long)r, plan.apply_correction ? " +correction" : "", plan.record_correction ? " +record" : "", ring_has(s, r));
        int have = ring_has(s, r);
        int exact = plan.apply_correction && s->has_corr && corr_is_slot(s);
        if (exact && !upload_slot(s, cmd, r)) {
            /* every staging slot still in flight: take it next frame */
            rb_correction_arrived(s->rb, r);
            goto rewind_done;
        }
        if (exact) have = 1;   /* the host's whole saved tick: bit-identical state */
        if (have) ring_copy(s, cmd, r, 0);
        if (plan.apply_correction && s->has_corr) {
            if (!exact) net_module_apply_snapshot(game, cmd, s->corr, s->corr_len);   /* another layout: the replicated subset */
            s->has_corr = 0;
        }
        if (plan.record_correction) {
            if (!have && r == gtick) { ring_copy(s, cmd, r, 1); have = 1; }   /* the present: save it first */
            if (have) { record_slot(s, cmd, r); rb_correction_sent(s->rb, r); }
            else net_module_record_snapshot(game, cmd, r);
        }
        if (have || plan.apply_correction) {
            /* back (re-simulate up to gtick) or, when the plan has set the frontier to r (a client that joins, or is far from the
               host), there without anything in between: a guest that had run for longer than the host re-simulated the whole
               difference in one frame, stood ahead of the host again and stalled until the next correction */
            if (rb_frontier(s->rb) <= r) { sg_game_jump(game, r); s->shown = 0; }      /* (a correction's, and counted as one) */
            else sg_game_rewind(game, r);
            ring_copy(s, cmd, r, 1);
            rb_rewound(s->rb, r);
        } else if (r < gtick) {
            /* not in the ring any more: nothing to restore from; the next correction heals it */
            rb_rewound(s->rb, gtick);
        }
    }
rewind_done:
    if (s->perturb && online) {
        sg_buffer* st = sg_game_state_buffer(game);
        if (st && st->buffer && (VkDeviceSize)s->perturb_word * 4 + 4 <= st->size) {
            /* debug: one word flipped outside the simulation (vkCmdFillBuffer writes a constant: read-modify-write
               isn't possible on the CPU side, so the word is set to perturb_xor) */
            vkCmdFillBuffer(cmd, st->buffer, (VkDeviceSize)s->perturb_word * 4, 4, s->perturb_xor);
            sg_cmd_barrier(cmd);
        }
        s->perturb = 0;
    }

    if (s->trace && (s->frames % 60 == 0 || s->frames < 8)) {
        char j[1024];
        rb_debug_json(s->rb, j, sizeof j);
        char* pl = strstr(j, "\"dg_in\"");
        sg_netc_stats ns; memset(&ns, 0, sizeof ns); ns.size = sizeof ns;
        if (s->net) sg_netc_stats_get(s->net, &ns);
        sg_log(sg_game_context(game), SG_LOG_INFO, "rollback trace: %.0f ms frame %llu game tick %llu frontier %llu due %u adjust %d stall %d net pk in %llu out %llu B in %llu out %llu %.300s",
               sg_time_seconds() * 1000.0, (unsigned long long)s->frames, (unsigned long long)sg_game_tick_index(game), (unsigned long long)rb_frontier(s->rb), due,
               plan.tick_adjust, plan.stall, (unsigned long long)ns.packets_in, (unsigned long long)ns.packets_out, (unsigned long long)ns.bytes_in, (unsigned long long)ns.bytes_out, pl ? pl : "");
    }
    int32_t n = plan.stall ? 0 : (int32_t)due + plan.tick_adjust;
    if (n < 0) n = 0;
    if (s->replay) {   /* a replay runs to the end of its log, then holds */
        uint64_t end = s->rp_first + s->rp_count, t = sg_game_tick_index(game);
        n = t >= end ? 0 : (int32_t)((uint64_t)n < end - t ? (uint64_t)n : end - t);
    }
    /* GPU work per frame is bounded: at most `budget` ticks a frame, re-simulated ones first; a longer re-simulation
       continues next frame (one huge command buffer starves every other GPU client on the machine for seconds). The bound lies above the
       deepest set back there is, the window: with 4, a guest whose inputs came more than 4 ticks late (its programs were still being built,
       the line stood still for a moment) made the host's own picture show an older tick than the one before it, three times a second */
    uint64_t gnow = sg_game_tick_index(game), front = rb_frontier(s->rb);
    uint32_t pending = online && front > gnow ? (uint32_t)(front - gnow) : 0;
    uint32_t budget = s->tick_budget ? s->tick_budget : (s->cfg.rollback_window > 0 ? (uint32_t)s->cfg.rollback_window : 8) + 4;
    uint32_t resim_run = pending < budget ? pending : budget;
    if (pending) {
        sg_game_resimulate(game, front, resim_run);
        n = resim_run < pending ? 0 : (int32_t)((uint32_t)n < budget - resim_run ? (uint32_t)n : budget - resim_run);
    } else if ((uint32_t)n > budget) n = (int32_t)budget;
    sg_game_set_ticks_due(game, (uint32_t)n);
    uint32_t bytes = s->words * 4;
    uint8_t* rec = malloc(bytes);
    for (int32_t i = 0; i < n && rec; i++) {
        local_record(s, rec, i == 0);
        if (s->trace) {
            if (!s->trace_last) s->trace_last = calloc(1, bytes);
            if (s->trace_last && memcmp(s->trace_last, rec, bytes)) {
                sg_log(sg_game_context(game), SG_LOG_INFO, "rollback trace: frame %llu tick %llu local input changed (word0 %08x)",
                       (unsigned long long)s->frames, (unsigned long long)rb_frontier(s->rb), ((uint32_t*)rec)[0]);
                memcpy(s->trace_last, rec, bytes);
            }
        }
        rb_capture(s->rb, rec, bytes);
    }
    free(rec);
    s->has_override = 0;

    /* every tick of this frame (re-simulated + new) gets its rows now */
    uint64_t first = sg_game_tick_index(game);
    uint64_t last = first + resim_run + (uint64_t)n;
    if (first > last) first = last;
    if (s->role != RB_ROLE_OFFLINE && last < s->shown) s->went_back++;
    s->shown = last;
    uint32_t count = (uint32_t)(last - first);
    uint32_t np = sg_game_max_players(game);
    s->kb_offset = (VkDeviceSize)256 * 4 * np * 16;
    s->block_bytes = (s->kb_offset + 768 + 255) & ~(VkDeviceSize)255;
    if (s->trace && count > 8) sg_log(sg_game_context(game), SG_LOG_INFO, "rollback trace: frame %llu runs ticks %llu..%llu (%u new)", (unsigned long long)s->frames,
                                      (unsigned long long)first, (unsigned long long)last, n);
    /* a frame without a tick (a 165 Hz screen, 60 ticks a second) still gets the newest tick's rows for its frame passes: the
       game's own upload just rewrote them with this machine's seat alone, and Network.PlayerCount flickered */
    uint32_t blocks = count ? count : first > 0 ? 1 : 0;
    uint64_t base = count ? first : first - 1;
    if (blocks && s->block_cap < s->block_bytes) {
        free(s->block);
        s->block = malloc((size_t)s->block_bytes);
        s->block_cap = s->block ? (size_t)s->block_bytes : 0;
    }
    s->ucur = blocks && s->block ? io_free(s, s->up) : NULL;
    if (s->ucur && io_reserve(s, s->ucur, s->block_bytes * blocks, SG_MEM_UPLOAD, 0)) {
        rb_stats fst;
        rb_stats_get(s->rb, &fst);
        const rb_desync* dd;
        uint32_t nd = rb_desyncs(s->rb, &dd);
        free(s->block_sum);
        s->block_sum = calloc(blocks, sizeof *s->block_sum);
        for (uint32_t k = 0; k < blocks; k++) {
            uint8_t* b = s->block;
            build_block(s, base + k, b, &fst, nd);
            /* shown once already: who came and went is news only on the tick's own frame */
            if (!count)
                for (uint32_t p = 0; p < np; p++) {
                    float* f = (float*)b + (((size_t)p * 4 + 3) * 256 + RBM_NET_TEXEL) * 4;
                    *f = (float)((uint32_t)*f & ~(uint32_t)(RB_SLOT_JOINED | RB_SLOT_LEFT));
                }
            if (s->block_sum) s->block_sum[k] = sg_hash64(b, (size_t)s->block_bytes, 0x5247u);
            memcpy((uint8_t*)s->ucur->buf.mapped + s->block_bytes * k, b, (size_t)s->block_bytes);
        }
        s->img_sum[0] = s->img_sum[1] = 0;   /* the game's own upload rewrote both tick images this frame */
        s->up_first = first;
        s->up_count = count;
    } else {
        if (s->ucur) s->ucur->pending = 0;
        s->ucur = NULL;
        s->up_count = 0;
    }
    /* frame passes see the newest tick's net block (Network.Input in OnUpdate); their keys and mouse stay live */
    if (s->ucur) {
        sg_image* pl = sg_game_players_image(game, 0);
        VkDeviceSize o = s->block_bytes * (blocks - 1);
        if (pl && pl->height >= 4 * np) {
            VkBufferImageCopy* regs = malloc(sizeof *regs * np);
            for (uint32_t p = 0; regs && p < np; p++)
                regs[p] = (VkBufferImageCopy){ .bufferOffset = o + ((VkDeviceSize)(4 * p + 3) * 256 + RBM_NET_TEXEL) * 16,
                                               .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                                               .imageOffset = { RBM_NET_TEXEL, (int32_t)(4 * p + 3), 0 }, .imageExtent = { 256 - RBM_NET_TEXEL, 1, 1 } };
            if (regs) {
                sg_cmd_image_barrier(cmd, pl, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
                vkCmdCopyBufferToImage(cmd, s->ucur->buf.buffer, pl->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, np, regs);
                sg_cmd_image_barrier(cmd, pl, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
            }
            free(regs);
        }
    }
    s->hcur = NULL;
    if (online && count && s->rb) {
        s->hcur = io_free(s, s->hrb);
        if (s->hcur) {
            if (s->hcur->pending && s->hcur->value) { /* landed but not yet collected */ collect_hashes(s); }
            if (!io_reserve(s, s->hcur, (VkDeviceSize)count * 16, SG_MEM_READBACK, count)) { s->hcur->pending = 0; s->hcur = NULL; }
        }
    }
}


static void rbm_tick_input(sg_game* game, void* state, VkCommandBuffer cmd, uint64_t tick)
{
    rbm* s = state;
    if (!s || !s->ucur || tick < s->up_first || tick >= s->up_first + s->up_count) return;
    VkDeviceSize o = s->block_bytes * (tick - s->up_first);
    uint32_t np = sg_game_max_players(game);
    uint64_t sum = s->block_sum ? s->block_sum[tick - s->up_first] : 0;
    for (int v = 1; v <= 2; v++) {
        /* most ticks' rows equal the previous tick's (inputs change now and then): no copy, no barriers */
        if (sum && s->img_sum[v - 1] == sum) continue;
        s->img_sum[v - 1] = sum;
        sg_image* pl = sg_game_players_image(game, v);
        sg_image* kb = sg_game_keyboard_image(game, v);
        VkBufferImageCopy c = { .bufferOffset = o, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .imageExtent = { 256, 4 * np, 1 } };
        if (pl && pl->height >= 4 * np) {
            sg_cmd_image_barrier(cmd, pl, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
            vkCmdCopyBufferToImage(cmd, s->ucur->buf.buffer, pl->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &c);
            sg_cmd_image_barrier(cmd, pl, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        }
        if (kb) {
            VkBufferImageCopy k = { .bufferOffset = o + s->kb_offset, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .imageExtent = { 256, 3, 1 } };
            sg_cmd_image_barrier(cmd, kb, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
            vkCmdCopyBufferToImage(cmd, s->ucur->buf.buffer, kb->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &k);
            sg_cmd_image_barrier(cmd, kb, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        }
    }
}

static void rbm_post_tick(sg_game* game, void* state, VkCommandBuffer cmd, uint64_t tick)
{
    rbm* s = state;
    if (!s || !s->rb || sg_game_is_editing(game)) return;
    rb_simulated(s->rb, tick, sg_game_resimulating(game));
    if ((s->role == RB_ROLE_OFFLINE && !s->st_every && !s->replay && !s->log_fp) || !s->slots || !s->ring.buffer) return;
    ring_copy(s, cmd, tick + 1, 1);
    record_hash(s, cmd, tick);
}

static void rbm_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    rbm* s = state;
    (void)game; (void)cmd;
    if (s && s->rb && s->role != RB_ROLE_OFFLINE) rb_flush(s->rb);
}

static const sg_module rollback_module = {
    .name = "rollback",
    .order = 32,
    .create = rbm_create,
    .destroy = rbm_destroy,
    .reset = rbm_reset,
    .update = rbm_update,
    .begin_frame = rbm_begin_frame,
    .frame = rbm_frame,
    .tick_input = rbm_tick_input,
    .post_tick = rbm_post_tick,
};
SG_MODULE_REGISTER(rollback_module)

/* ------------------------------------------------------------------ public API (sgpu.h) */

SG_API sg_result sg_rollback_set_local_input(sg_game* game, const void* bytes, uint32_t len)
{
    rbm* s = get(game);
    if (!s) return sg_fail(SG_ERROR, "sg_rollback_set_local_input: the game isn't in rollback mode");
    if (len > s->local_override_len || !s->local_override) {
        uint8_t* p = realloc(s->local_override, len ? len : 1);
        if (!p) return sg_fail(SG_ERROR, "out of memory");
        s->local_override = p;
    }
    if (len) memcpy(s->local_override, bytes, len);
    s->local_override_len = len;
    s->has_override = 1;
    return SG_OK;
}

int rbm_stats(sg_game* game, struct rb_stats* out)
{
    rbm* s = get(game);
    if (!s || !s->rb) return 0;
    rb_stats_get(s->rb, out);
    out->pictures_back = s->went_back;
    return 1;
}

SG_API sg_result sg_rollback_status(sg_game* game, sg_rollback_info* out)
{
    rbm* s = get(game);
    if (!out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_rollback_status: out is NULL");
    uint32_t size = out->size;
    memset(out, 0, sizeof *out);
    out->size = size;
    if (!s || !s->rb) return sg_fail(SG_ERROR, "sg_rollback_status: the game isn't in rollback mode");
    rb_stats st;
    rb_stats_get(s->rb, &st);
    const rb_desync* d;
    out->active = s->role != RB_ROLE_OFFLINE;
    out->role = s->role;
    out->resimulating = sg_game_resimulating(game);
    out->tick = sg_game_tick_index(game);
    out->confirmed_tick = st.confirmed_tick == RB_NONE ? -1 : (int64_t)st.confirmed_tick;
    out->predicted_ticks = st.predicted_ticks;
    out->input_delay = st.input_delay;
    out->window = st.window;
    out->input_bytes = s->words * 4;
    out->desyncs = rb_desyncs(s->rb, &d);
    out->rollbacks = st.rollbacks;
    out->resim_ticks = st.resim_ticks;
    out->last_depth = st.last_depth;
    out->max_depth = st.max_depth;
    out->corrections = st.corrections;
    out->hash_checks = st.hash_checks;
    out->hash_mismatches = st.hash_mismatches;
    out->stalls = st.stalls;
    out->rtt_ms = st.rtt_ms;
    out->time_offset_ms = (float)(st.time_offset_ticks * sg_game_tick_delta(game) * 1000.0);
    out->synchronized = st.synchronized;
    out->ring_bytes = (uint64_t)s->slot_bytes * s->slots;
    return SG_OK;
}

SG_API uint32_t sg_rollback_input(sg_game* game, uint32_t slot, uint64_t tick, void* out, uint32_t cap)
{
    rbm* s = get(game);
    if (!s || !s->rb) return 0;
    uint32_t bytes = s->words * 4;
    uint8_t* tmp = malloc(bytes);
    if (!tmp) return 0;
    uint32_t f = rb_input(s->rb, slot, tick, tmp);
    if (out) memcpy(out, tmp, cap < bytes ? cap : bytes);
    free(tmp);
    return f;
}

SG_API size_t sg_rollback_debug_json(sg_game* game, char* out, size_t cap)
{
    rbm* s = get(game);
    if (!s || !s->rb || s->role == RB_ROLE_OFFLINE) { if (out && cap) out[0] = 0; return 0; }
    return rb_debug_json(s->rb, out, cap);
}

/* CPU components' ticks (comp_module.c cpu_run): the local seat's keys / mouse of `tick` from its scheduled raw record,
   so CPU code reading keys in OnFixedUpdate sees what every peer simulates. 0 = not rolling back (or a [NetInput]
   struct: CPU code reads Network.Input). */
int sg_rollback_tick_keys(sg_game* game, uint64_t tick, uint8_t* keys768, float mouse[4], float delta[2]);
int sg_rollback_tick_keys(sg_game* game, uint64_t tick, uint8_t* keys768, float mouse[4], float delta[2])
{
    rbm* s = get(game);
    if (!s || !s->rb || !s->raw) return 0;
    uint8_t in[RBM_RAW_BYTES];
    uint32_t f = rb_input(s->rb, s->role == RB_ROLE_CLIENT ? rb_local_slot(s) : 0, tick, in);
    if (!(f & RB_SLOT_CONNECTED)) return 0;
    for (int k = 0; k < 256; k++) {
        keys768[k] = in[k >> 3] >> (k & 7) & 1;
        keys768[256 + k] = in[32 + (k >> 3)] >> (k & 7) & 1;
        keys768[512 + k] = in[64 + (k >> 3)] >> (k & 7) & 1;
    }
    if (mouse) memcpy(mouse, in + 96, 16);
    if (delta) memcpy(delta, in + 112, 8);
    return 1;
}

SG_API sg_result sg_rollback_debug_perturb(sg_game* game, uint32_t word, uint32_t value)
{
    rbm* s = get(game);
    if (!s) return sg_fail(SG_ERROR, "sg_rollback_debug_perturb: the game isn't in rollback mode");
    s->perturb_word = word;
    s->perturb_xor = value;
    s->perturb = 1;
    return SG_OK;
}
