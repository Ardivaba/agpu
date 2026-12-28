/*
 * net_module.c — glue between the sgpu game layer (src/game/module.h) and the UDP transport (net.h).
 *
 *   sg_net_host / sg_net_join / sg_net_leave → api hooks below; sg_net_set_name sets the player name.
 *   update(dt), once per frame on the CPU:
 *     1. sg_netc_poll → callbacks (inputs → sg_game_set_player_input, newest snapshot → kept as pending)
 *     2. host: snapshots whose GPU readback finished are sent (never waits)
 *     3. client: send the local input record for this frame
 *     4. host: every 1/rate s, ask for a snapshot readback in the next frame
 *     5. sg_game_set_net_status
 *   begin_frame(cmd), client: the pending snapshot is copied into an UPLOAD ring slot and from there into the state
 *     buffer / buffer images, recorded before the frame's ticks (no immediate submits).
 *   frame(cmd), host: the replicated resources are copied into a READBACK ring slot; completion is checked on the
 *     context timeline in a later update (2-3 frames later).
 *
 * Snapshot blob (opaque to the transport, produced/consumed only here):
 *     u32 magic 'SGSN', u32 version 1, u32 section_count, then per section:
 *     u8 kind (0 = state SSBO, 1 = Buffer A..D image, 2 = module), u8 index, u16 reserved, u32 width, u32 height,
 *     u32 bytes, data, padded to 16 bytes. Module sections are produced/consumed by the module's snapshot hooks.
 */
#include "net/net.h"
#include "net/net_udp.h"
#include "net/rollback_module.h"
#include "net/net_config.h"
#include "game/module.h"
#include "core/core.h"

#include "components/comp.h"   /* sg_components_net_* (comp_module.c) */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define NETM_MAGIC   0x4E534753u   /* "SGSN" */
#define NETM_VERSION 2u   /* 2: sections 16-byte aligned, module sections */
#define NETM_MAX_MODULES 8
#define NETM_INPUT   128u
#define NETM_RING    3

enum { SEC_STATE = 0, SEC_BUFFER = 1, SEC_MODULE = 2 };   /* module sections: index = position in the replicate list */
enum { RING_FREE = 0, RING_RECORDED, RING_UPLOADING };

typedef struct net_input_record {   /* 128 bytes, little endian; see README "Input record" */
    uint8_t  held[32];              /* bit k = key code k held */
    uint8_t  pressed[32];           /* went down since the previous record */
    uint8_t  toggled[32];
    float    mouse[4];              /* iMouse */
    float    delta[2];              /* iMouseDelta accumulated since the previous record */
    uint32_t buttons;               /* bit0 left, bit1 right, bit2 middle */
    uint32_t reserved;
} net_input_record;
_Static_assert(sizeof(net_input_record) == NETM_INPUT, "input record must be 128 bytes");

typedef struct remote_accum {
    int      connected;
    uint32_t words[256];            /* state sync: the newest [NetInput] words of the slot (netapi; rollback has its own) */
    uint8_t  keys[768];             /* rows: held, pressed (OR since last apply), toggled */
    float    mouse[4], delta[2];
    uint32_t buttons;
} remote_accum;

typedef struct net_ring {
    sg_buffer buf;
    int       stage;
    uint64_t  value;                /* timeline value of the frame that used it (0 = not submitted yet) */
    uint64_t  tick;
    uint32_t  len;
} net_ring;

uint64_t comp_sources_hash(const char* code_dir, const char* but);          /* comp_gsharp.c */
const char* net_session_name(sg_game* game, int ask);                                    /* net_session.c */
/* a message of the host application, waiting for sg_net_app_recv */
typedef struct app_msg { struct app_msg* next; uint32_t from, len; uint8_t bytes[]; } app_msg;
#define APP_MAGIC 0x50414753u   /* "SGAP" */
#define APP_WAITING 256         /* messages kept for an application that doesn't ask; then the oldest go */

typedef struct net_state {
    app_msg   *app_first, *app_last;
    uint32_t  app_count;
    sg_game*  game;
    sg_netc*  net;
    int       role;                 /* 0 offline, SG_NETC_ROLE_* */
    uint64_t  content_hash;         /* 0 = not known yet (net_content_hash) */
    sg_net_foreign_fn foreign; void* foreign_user;     /* the player's file service (sg_net_set_foreign) */
    uint16_t  default_port;
    double    rate_hz;              /* snapshots per second */
    double    snap_acc;
    int       snap_due;             /* host: record a snapshot readback in the next frame */
    int       rep_state;            /* replicate the state SSBO */
    int       rep_buffer[4];        /* replicate Buffer A..D */
    char      rep_module[NETM_MAX_MODULES][32];   /* replicate modules by name ("physics") */
    uint32_t  rep_module_count;
    uint8_t*  pending; uint32_t pending_len, pending_cap; int has_pending;
    net_ring  readback[NETM_RING];  /* host: snapshot readbacks in flight */
    net_ring  upload[NETM_RING];    /* client: snapshot uploads in flight */
    uint64_t  input_seq;
    uint64_t  snapshots_applied;
    remote_accum remote[SG_NETC_MAX_PLAYERS];
    uint32_t  net_words;            /* state sync: [NetInput] words appended to each input record (0 = none / rollback) */
    /* state sync interest management: each client's last snapshot (instances it doesn't see, and fields not due by
       their [Sync( Rate )], keep these bytes: a zero delta), when each rate range was last sent, bytes sent */
    uint8_t*  client_blob[SG_NETC_MAX_PLAYERS];
    uint32_t  client_len[SG_NETC_MAX_PLAYERS], client_cap[SG_NETC_MAX_PLAYERS];
    double    client_sent[SG_NETC_MAX_PLAYERS][64][SG_NET_FILTER_RANGES];
    uint8_t*  scratch; uint32_t scratch_cap;
    uint64_t  snaps_made, snaps_bytes, snaps_to;   /* host: snapshots handed to the transport (SGPU_NET_REPORT) */
    uint64_t  wire_sum, wire_n;                    /* host: compressed bytes of the snapshot transfers started to clients */
    /* client: what we were asked to join. A client that can't reach the host (not up yet, still loading, gone) keeps
       retrying instead of falling back to an offline game of its own. */
    char      join_addr[256];
    uint16_t  join_port;
    int       rejoin;
    uint32_t  guest, knocks;        /* client: this game's own number and how often it has knocked (sg_netc_config) */
    uint32_t  machine;              /* this PC's own number (sg_net_set_machine), 0 = every program is its own guest */
    double    retry_in;
    double    load_wait;            /* client: seconds the join has waited for the game's load */
    int       host_loads;           /* host with rollback: nobody comes in before all of the game runs here */
    int       was_connected;        /* client: reconnects don't wait for loads (the game already runs) */
    uint32_t  attempts;
    uint32_t  last_reason;
    /* client over a transport other than UDP (sg_net_join_transport; transport teammate) */
    int       join_via;
    sg_net_transport join_tp;
    sg_net_addr join_tp_addr;
} net_state;

uint32_t net_session_platform(sg_game* game);   /* net_session.c: this game's SG_NET_PLATFORM_* */

/* ------------------------------------------------------------------ project config */

static void parse_project(net_state* s, const cJSON* project)
{
    s->default_port = SG_NETC_DEFAULT_PORT;
    s->rate_hz = 20.0;
    s->rep_state = 1;
    const cJSON* sg = cJSON_GetObjectItemCaseSensitive(project, "sgpu");
    const cJSON* net = sg ? cJSON_GetObjectItemCaseSensitive(sg, "net") : NULL;
    if (!net) return;
    const cJSON* port = cJSON_GetObjectItemCaseSensitive(net, "port");
    const cJSON* rate = cJSON_GetObjectItemCaseSensitive(net, "rate");
    const cJSON* rep = cJSON_GetObjectItemCaseSensitive(net, "replicate");
    if (cJSON_IsNumber(port) && port->valuedouble > 0 && port->valuedouble < 65536) s->default_port = (uint16_t)port->valuedouble;
    if (cJSON_IsNumber(rate) && rate->valuedouble > 0) s->rate_hz = rate->valuedouble;
    if (cJSON_IsArray(rep)) {
        s->rep_state = 0;
        const cJSON* it;
        cJSON_ArrayForEach(it, rep) {
            if (!cJSON_IsString(it)) continue;
            const char* v = it->valuestring;
            if (strcmp(v, "state") == 0) s->rep_state = 1;
            else if (strncmp(v, "Buffer ", 7) == 0 && v[7] >= 'A' && v[7] <= 'D' && !v[8]) s->rep_buffer[v[7] - 'A'] = 1;
            else if (s->rep_module_count < NETM_MAX_MODULES && strlen(v) < sizeof s->rep_module[0])
                snprintf(s->rep_module[s->rep_module_count++], sizeof s->rep_module[0], "%s", v);   /* a module: "physics" */
        }
    }
    /* rollback corrections carry the whole rolled-back simulation unless the project lists what */
    const cJSON* mode = cJSON_GetObjectItemCaseSensitive(net, "mode");
    if (!cJSON_IsArray(rep) && cJSON_IsString(mode) && strcmp(mode->valuestring, "rollback") == 0) {
        snprintf(s->rep_module[s->rep_module_count++], sizeof s->rep_module[0], "%s", "components");
        snprintf(s->rep_module[s->rep_module_count++], sizeof s->rep_module[0], "%s", "physics");
    }
}

/* ------------------------------------------------------------------ GPU readback / upload (asynchronous) */

static uint32_t format_bytes(VkFormat f)
{
    switch (f) {
    case VK_FORMAT_R32G32B32A32_SFLOAT: return 16;
    case VK_FORMAT_R16G16B16A16_SFLOAT: case VK_FORMAT_R32G32_SFLOAT: return 8;
    case VK_FORMAT_R8G8B8A8_UNORM: case VK_FORMAT_R32_SFLOAT: case VK_FORMAT_R32_UINT: case VK_FORMAT_R16G16_SFLOAT: return 4;
    case VK_FORMAT_R16_SFLOAT: return 2;
    case VK_FORMAT_R8_UNORM: return 1;
    default: return 0;
    }
}

/* host-visible buffer of at least `bytes` for a slot the GPU is done with */
static sg_result ring_reserve(net_state* s, net_ring* r, VkDeviceSize bytes, sg_mem_kind kind)
{
    sg_context* ctx = sg_game_context(s->game);
    if (r->buf.buffer && r->buf.size >= bytes) return SG_OK;
    if (r->buf.buffer) sg_buffer_destroy(ctx, &r->buf);
    return sg_buffer_create(ctx, bytes, 0, kind, &r->buf);
}

static net_ring* ring_free_slot(net_state* s, net_ring* ring)
{
    sg_context* ctx = sg_game_context(s->game);
    for (int i = 0; i < NETM_RING; i++) {
        net_ring* r = &ring[i];
        if (r->stage == RING_UPLOADING && r->value && sg_timeline_reached(ctx, r->value)) r->stage = RING_FREE;
        if (r->stage == RING_FREE) return r;
    }
    return NULL;
}

/* Frames recorded since the last update have been submitted by now: stamp their slots with the value to wait for. */
static void ring_seal(net_state* s, net_ring* ring)
{
    uint64_t v = sg_timeline_last_submitted(sg_game_context(s->game));
    for (int i = 0; i < NETM_RING; i++)
        if (ring[i].stage != RING_FREE && !ring[i].value) ring[i].value = v;
}

static void ring_destroy(net_state* s, net_ring* ring)
{
    sg_context* ctx = sg_game_context(s->game);
    for (int i = 0; i < NETM_RING; i++) {
        if (ring[i].buf.buffer) sg_buffer_destroy(ctx, &ring[i].buf);
        memset(&ring[i], 0, sizeof ring[i]);
    }
}

#define ALIGN16(x) (((x) + 15) & ~(size_t)15)
static void put32(uint8_t* p, uint32_t v) { memcpy(p, &v, 4); }
static uint32_t get32(const uint8_t* p) { uint32_t v; memcpy(&v, p, 4); return v; }

/* host, frame(): record a snapshot readback; the ring buffer ends up holding the whole blob */
static net_ring* record_snapshot(net_state* s, VkCommandBuffer cmd)
{
    sg_game* g = s->game;
    net_ring* r = ring_free_slot(s, s->readback);
    if (!r) return NULL;   /* all in flight: try again next frame */
    size_t total = 12;
    uint32_t sections = 0;
    sg_buffer* st = s->rep_state ? sg_game_state_buffer(g) : NULL;
    if (st && st->size) { total += 16 + ALIGN16((size_t)st->size); sections++; }
    for (int i = 0; i < 4; i++) {
        sg_image* img = s->rep_buffer[i] ? sg_game_buffer_image(g, i) : NULL;
        uint32_t bpp = img ? format_bytes(img->format) : 0;
        if (bpp) { total += 16 + ALIGN16((size_t)img->width * img->height * bpp); sections++; }
    }
    uint32_t msize[NETM_MAX_MODULES] = { 0 };
    for (uint32_t i = 0; i < s->rep_module_count; i++) {
        const sg_module* mod = sg_module_find(s->rep_module[i]);
        void* ms = sg_game_module_state(g, s->rep_module[i]);
        if (!mod || !ms || !mod->snapshot_size || !mod->snapshot_record) continue;
        msize[i] = (uint32_t)ALIGN16(mod->snapshot_size(g, ms));
        if (msize[i]) { total += 16 + msize[i]; sections++; }
    }
    if (!sections || ring_reserve(s, r, total, SG_MEM_READBACK) != SG_OK) return NULL;
    uint8_t* p = (uint8_t*)r->buf.mapped;
    put32(p, NETM_MAGIC); put32(p + 4, NETM_VERSION); put32(p + 8, sections);
    size_t o = 12;
    if (st && st->size) {
        p[o] = SEC_STATE; p[o + 1] = 0; p[o + 2] = p[o + 3] = 0;
        put32(p + o + 4, 0); put32(p + o + 8, 0); put32(p + o + 12, (uint32_t)st->size);
        VkBufferCopy c = { 0, o + 16, st->size };
        vkCmdCopyBuffer(cmd, st->buffer, r->buf.buffer, 1, &c);
        o += 16 + ALIGN16((size_t)st->size);
    }
    for (int i = 0; i < 4; i++) {
        sg_image* img = s->rep_buffer[i] ? sg_game_buffer_image(g, i) : NULL;
        uint32_t bpp = img ? format_bytes(img->format) : 0;
        if (!bpp) continue;
        uint32_t bytes = img->width * img->height * bpp;
        p[o] = SEC_BUFFER; p[o + 1] = (uint8_t)i; p[o + 2] = p[o + 3] = 0;
        put32(p + o + 4, img->width); put32(p + o + 8, img->height); put32(p + o + 12, bytes);
        VkImageLayout prev = img->layout;
        sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
        VkBufferImageCopy region = { .bufferOffset = o + 16, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                                     .imageExtent = { img->width, img->height, 1 } };
        vkCmdCopyImageToBuffer(cmd, img->image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, r->buf.buffer, 1, &region);
        sg_cmd_image_barrier(cmd, img, prev == VK_IMAGE_LAYOUT_UNDEFINED ? VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL : prev);
        o += 16 + ALIGN16(bytes);
    }
    for (uint32_t i = 0; i < s->rep_module_count; i++) {
        if (!msize[i]) continue;
        const sg_module* mod = sg_module_find(s->rep_module[i]);
        p[o] = SEC_MODULE; p[o + 1] = (uint8_t)i; p[o + 2] = p[o + 3] = 0;
        put32(p + o + 4, 0); put32(p + o + 8, 0); put32(p + o + 12, msize[i]);
        mod->snapshot_record(g, sg_game_module_state(g, s->rep_module[i]), cmd, &r->buf, o + 16, msize[i]);
        o += 16 + msize[i];
    }
    sg_cmd_barrier(cmd);
    r->len = (uint32_t)o;
    r->tick = sg_game_tick_index(g);
    r->value = 0;
    r->stage = RING_RECORDED;
    s->snap_due = 0;
    return r;
}

/* host, update(): send snapshots whose readback finished, oldest first (the transport keeps the newest) */
/* Interest management (docs/multiplayer.md "State sync"): one snapshot per client. An instance a client doesn't see
   (its SgNetRelevant bit is clear) and a field whose [Sync( Rate )] isn't due keep the bytes that client got last time,
   so the XOR delta against what it acknowledged is zero there and its bandwidth follows what it sees. Returns false
   when no type asks for it (then one shared snapshot goes to everyone). */
static bool send_interest(net_state* s, uint64_t tick, const uint8_t* blob, uint32_t len)
{
    static sg_net_type_filter filt[64];
    uint32_t nf = sg_components_net_filter(s->game, filt, 64);
    if (!nf || len < 12 || get32(blob) != NETM_MAGIC || getenv("SGPU_NET_NO_INTEREST")) return false;
    double now = sg_time_seconds();
    uint32_t maxp = sg_game_max_players(s->game);
    for (uint32_t c = 1; c < SG_NETC_MAX_PLAYERS && c < maxp; c++) {
        if (!s->remote[c].connected) continue;
        if (s->scratch_cap < len) {
            uint8_t* p = realloc(s->scratch, len);
            if (!p) return false;
            s->scratch = p; s->scratch_cap = len;
        }
        uint8_t* out = s->scratch;
        memcpy(out, blob, len);
        const uint8_t* prev = s->client_len[c] == len ? s->client_blob[c] : NULL;   /* same layout: filter against it */
        if (prev) {
            uint32_t sections = get32(blob + 8);
            size_t o = 12;
            for (uint32_t k = 0; k < sections && len - o >= 16; k++) {
                uint32_t kind = blob[o], bytes = get32(blob + o + 12);
                if (len - o - 16 < bytes) break;
                const uint8_t* sec = blob + o + 16;
                if (kind == SEC_MODULE && bytes >= 16 && get32(sec) == 0x4F434753u /* components: 'SGCO' */ &&
                    get32(prev + o + 12) == bytes && memcmp(prev + o + 16, sec, 16) == 0) {
                    uint32_t types = get32(sec + 4);
                    size_t d = 16 + 16 * (size_t)types;
                    for (uint32_t t = 0; t < types && 16 + 16 * (size_t)t + 16 <= bytes; t++) {
                        const uint8_t* e = sec + 16 + 16 * (size_t)t;
                        uint32_t id = get32(e), tb = get32(e + 4), size = get32(e + 8), count = get32(e + 12);
                        if (d + tb > bytes) break;
                        const sg_net_type_filter* f = NULL;
                        for (uint32_t i = 0; i < nf; i++) if (filt[i].type_id == id && filt[i].struct_size == size) f = &filt[i];
                        bool same = memcmp(prev + o + 16 + 16 + 16 * (size_t)t, e, 16) == 0;
                        if (f && same && size) {
                            uint8_t* rec = out + o + 16 + d;
                            const uint8_t* old = prev + o + 16 + d;
                            bool due[SG_NET_FILTER_RANGES];
                            for (uint32_t r = 0; r < f->range_count; r++) {
                                double* at = &s->client_sent[c][id & 63][r];
                                due[r] = now - *at >= 1.0 / f->ranges[r].rate;
                                if (due[r]) *at = now;
                            }
                            for (uint32_t i = 0; i < count; i++) {
                                uint8_t* r8 = rec + (size_t)i * size;
                                const uint8_t* o8 = old + (size_t)i * size;
                                if (f->relevant_word != UINT32_MAX && f->relevant_word * 4 + 32 <= size) {
                                    uint32_t mask = get32(r8 + f->relevant_word * 4 + (c >> 5) * 4);
                                    if (!((mask >> (c & 31)) & 1u) && get32(o8) == get32(r8)) {
                                        uint8_t keep[SG_NET_FILTER_RANGES][64];
                                        for (uint32_t a = 0; a < f->always_count; a++)   /* Reliable fields stay current */
                                            if ((f->always[a].word + f->always[a].words) * 4 <= size && f->always[a].words <= 16)
                                                memcpy(keep[a], r8 + f->always[a].word * 4, f->always[a].words * 4);
                                        memcpy(r8, o8, size);
                                        for (uint32_t a = 0; a < f->always_count; a++)
                                            if ((f->always[a].word + f->always[a].words) * 4 <= size && f->always[a].words <= 16)
                                                memcpy(r8 + f->always[a].word * 4, keep[a], f->always[a].words * 4);
                                        continue;
                                    }
                                }
                                for (uint32_t r = 0; r < f->range_count; r++)
                                    if (!due[r] && (f->ranges[r].word + f->ranges[r].words) * 4 <= size)
                                        memcpy(r8 + f->ranges[r].word * 4, o8 + f->ranges[r].word * 4, f->ranges[r].words * 4);
                            }
                        }
                        d += (tb + 15) & ~15u;
                    }
                }
                o += 16 + (((size_t)bytes + 15) & ~(size_t)15);
            }
        }
        if (sg_netc_send_snapshot_to(s->net, c, tick, out, len) != SG_OK) {
            static int said;
            if (!said++) sg_log(sg_game_context(s->game), SG_LOG_WARN, "net: snapshot for client %u: %s", c, sg_last_error());
            continue;
        }
        s->snaps_to++;
        if (s->client_cap[c] < len) {
            uint8_t* p = realloc(s->client_blob[c], len);
            if (!p) { s->client_len[c] = 0; continue; }
            s->client_blob[c] = p; s->client_cap[c] = len;
        }
        memcpy(s->client_blob[c], out, len);
        s->client_len[c] = len;
    }
    return true;
}

static void send_finished_snapshots(net_state* s)
{
    sg_context* ctx = sg_game_context(s->game);
    for (;;) {
        net_ring* best = NULL;
        for (int i = 0; i < NETM_RING; i++) {
            net_ring* r = &s->readback[i];
            if (r->stage == RING_RECORDED && r->value && sg_timeline_reached(ctx, r->value) && (!best || r->tick < best->tick)) best = r;
        }
        if (!best) return;
        s->snaps_made++; s->snaps_bytes += best->len;
        if (!send_interest(s, best->tick, best->buf.mapped, best->len)) sg_netc_send_snapshot(s->net, best->tick, best->buf.mapped, best->len);
        for (uint32_t c = 1; c < SG_NETC_MAX_PLAYERS && c < sg_game_max_players(s->game); c++) {
            sg_netc_stats ps = { .size = sizeof ps };
            if (!s->remote[c].connected || sg_netc_peer_stats(s->net, c, &ps) != SG_OK || ps.last_snapshot_tick != best->tick) continue;
            s->wire_sum += ps.last_snapshot_wire;
            s->wire_n++;
        }
        best->stage = RING_FREE;
        best->value = 0;
    }
}

/* client, begin_frame(): upload the newest received snapshot before this frame's ticks. Sections whose size no
   longer matches (resize, reload) are skipped. */
static void record_apply_snapshot(net_state* s, VkCommandBuffer cmd)
{
    sg_game* g = s->game;
    const uint8_t* p = s->pending;
    uint32_t len = s->pending_len;
    if (len < 12 || get32(p) != NETM_MAGIC || get32(p + 4) != NETM_VERSION) { s->has_pending = 0; return; }
    net_ring* r = ring_free_slot(s, s->upload);
    if (!r) return;   /* stays pending for the next frame */
    if (ring_reserve(s, r, len, SG_MEM_UPLOAD) != SG_OK) return;
    memcpy(r->buf.mapped, p, len);
    uint32_t sections = get32(p + 8);
    size_t o = 12;
    for (uint32_t k = 0; k < sections; k++) {
        if (len - o < 16) break;
        uint32_t kind = p[o], index = p[o + 1], w = get32(p + o + 4), h = get32(p + o + 8), bytes = get32(p + o + 12);
        if (len - o - 16 < bytes) break;
        if (kind == SEC_STATE) {
            sg_buffer* st = sg_game_state_buffer(g);
            if (st && st->size == bytes) {
                VkBufferCopy c = { o + 16, 0, bytes };
                vkCmdCopyBuffer(cmd, r->buf.buffer, st->buffer, 1, &c);
            }
        } else if (kind == SEC_BUFFER && index < 4) {
            sg_image* img = sg_game_buffer_image(g, (int)index);
            uint32_t bpp = img ? format_bytes(img->format) : 0;
            if (img && img->width == w && img->height == h && w * h * bpp == bytes) {
                VkImageLayout prev = img->layout;
                sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
                VkBufferImageCopy region = { .bufferOffset = o + 16, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                                             .imageExtent = { w, h, 1 } };
                vkCmdCopyBufferToImage(cmd, r->buf.buffer, img->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &region);
                sg_cmd_image_barrier(cmd, img, prev == VK_IMAGE_LAYOUT_UNDEFINED ? VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL : prev);
            }
        } else if (kind == SEC_MODULE && index < s->rep_module_count) {
            const sg_module* mod = sg_module_find(s->rep_module[index]);
            void* ms = sg_game_module_state(g, s->rep_module[index]);
            if (mod && ms && mod->restore_record) {
                sg_cmd_barrier(cmd);
                mod->restore_record(g, ms, cmd, &r->buf, o + 16, bytes);
            }
        }
        o += 16 + ALIGN16(bytes);
    }
    sg_cmd_barrier(cmd);
    r->stage = RING_UPLOADING;
    r->value = 0;
    s->has_pending = 0;
    s->snapshots_applied++;
}

/* ------------------------------------------------------------------ input */

static void local_input(net_state* s, net_input_record* rec)
{
    uint8_t keys[768];
    float mouse[4], delta[2];
    uint32_t buttons = 0;
    sg_game_get_local_input(s->game, keys, mouse, delta, &buttons);
    memset(rec, 0, sizeof *rec);
    for (int k = 0; k < 256; k++) {
        if (keys[k]) rec->held[k >> 3] |= (uint8_t)(1u << (k & 7));
        if (keys[256 + k]) rec->pressed[k >> 3] |= (uint8_t)(1u << (k & 7));
        if (keys[512 + k]) rec->toggled[k >> 3] |= (uint8_t)(1u << (k & 7));
    }
    memcpy(rec->mouse, mouse, sizeof rec->mouse);
    rec->delta[0] = delta[0];
    rec->delta[1] = delta[1];
    rec->buttons = buttons;
}

static void on_input(void* user, uint32_t slot, uint64_t tick, const void* bytes, uint32_t len)
{
    net_state* s = (net_state*)user;
    (void)tick;
    if (slot >= SG_NETC_MAX_PLAYERS || len != NETM_INPUT + 4 * s->net_words) return;
    net_input_record rec;
    memcpy(&rec, bytes, sizeof rec);
    remote_accum* a = &s->remote[slot];
    if (s->net_words) memcpy(a->words, (const uint8_t*)bytes + NETM_INPUT, 4 * s->net_words);   /* newest wins */
    for (int k = 0; k < 256; k++) {
        a->keys[k] = (uint8_t)(rec.held[k >> 3] >> (k & 7) & 1);
        a->keys[256 + k] |= (uint8_t)(rec.pressed[k >> 3] >> (k & 7) & 1);   /* OR until applied */
        a->keys[512 + k] = (uint8_t)(rec.toggled[k >> 3] >> (k & 7) & 1);
    }
    memcpy(a->mouse, rec.mouse, sizeof a->mouse);
    a->delta[0] += rec.delta[0];
    a->delta[1] += rec.delta[1];
    a->buttons = rec.buttons;
}

/* ------------------------------------------------------------------ module records ([Rpc] calls of GPU components)
 *
 * Opaque SG_NET_RECORD_BYTES records (module.h net_outgoing / net_incoming); only word 2's routing bits are read.
 * Reliable messages carry 'SGRP' + up to RPC_PER_MSG records. Clients send everything to the host; the host delivers
 * records meant for it to its own module and forwards the rest (Owner: to that slot; Others/All: to every other client),
 * stamping the origin slot into bits 16-23. */
#define RPC_MAGIC   0x50524753u   /* "SGRP" */
#define RPC_MAGIC_U 0x55524753u   /* "SGRU": unreliable records ([Rpc(Reliable = false)]), one datagram per batch */
#define RPC_UNRELIABLE 0x1000000u /* w2 bit 24 (sgpu_components.glsl sgRpcSend) */
#define RPC_PER_DGRAM  16u        /* records per datagram (16 x 64 B: under the path MTU after fragmentation is avoided) */
#define RPC_PER_MSG ((SG_NETC_MAX_MESSAGE - 4) / SG_NET_RECORD_BYTES)

typedef struct rpc_box { uint8_t buf[4 + RPC_PER_MSG * SG_NET_RECORD_BYTES]; uint32_t n; uint8_t ubuf[4 + RPC_PER_DGRAM * SG_NET_RECORD_BYTES]; uint32_t un; } rpc_box;

static uint32_t rec_route(const uint8_t* r) { return get32(r + 8); }

static void rpc_flush_unreliable(net_state* s, int32_t slot, rpc_box* b)
{
    if (!b->un) return;
    put32(b->ubuf, RPC_MAGIC_U);
    sg_netc_send_datagram(s->net, slot, b->ubuf, 4 + b->un * SG_NET_RECORD_BYTES);   /* lost = lost */
    b->un = 0;
}

static void rpc_flush(net_state* s, int32_t slot, rpc_box* b)
{
    rpc_flush_unreliable(s, slot, b);
    if (!b->n) return;
    put32(b->buf, RPC_MAGIC);
    if (sg_netc_send_message(s->net, slot, b->buf, 4 + b->n * SG_NET_RECORD_BYTES) != SG_OK)
        sg_log(sg_game_context(s->game), SG_LOG_WARN, "net: %u RPC call(s) to slot %d dropped (send queue full)", b->n, slot);
    b->n = 0;
}

static void rpc_put(net_state* s, int32_t slot, rpc_box* b, const uint8_t* rec)
{
    if (rec_route(rec) & RPC_UNRELIABLE) {
        memcpy(b->ubuf + 4 + (size_t)b->un * SG_NET_RECORD_BYTES, rec, SG_NET_RECORD_BYTES);
        if (++b->un == RPC_PER_DGRAM) rpc_flush_unreliable(s, slot, b);
        return;
    }
    memcpy(b->buf + 4 + (size_t)b->n * SG_NET_RECORD_BYTES, rec, SG_NET_RECORD_BYTES);
    if (++b->n == RPC_PER_MSG) rpc_flush(s, slot, b);
}

static void rpc_deliver(net_state* s, uint32_t from, const uint8_t* recs, uint32_t n)
{
    const sg_module* m = sg_module_find("components");
    void* ms = sg_game_module_state(s->game, "components");
    if (m && m->net_incoming && ms && n) m->net_incoming(s->game, ms, from, recs, n);
}

/* host: route records that arrived from slot "from" (a client, or 0 = produced here) */
static void rpc_route_host(net_state* s, uint32_t from, const uint8_t* recs, uint32_t n, rpc_box* boxes)
{
    uint8_t local[RPC_PER_MSG * SG_NET_RECORD_BYTES];
    uint32_t nl = 0;
    for (uint32_t i = 0; i < n; i++) {
        uint8_t rec[SG_NET_RECORD_BYTES];
        memcpy(rec, recs + (size_t)i * SG_NET_RECORD_BYTES, sizeof rec);
        uint32_t w2 = rec_route(rec), mode = w2 & 0xFFu, dest = (w2 >> 8) & 0xFFu;
        if (from) { w2 = (w2 & ~0xFF0000u) | ((from & 0xFFu) << 16); put32(rec + 8, w2); }
        bool here = from && (mode == SG_NET_TO_HOST || mode == SG_NET_TO_ALL || mode == SG_NET_TO_OTHERS || (mode == SG_NET_TO_OWNER && dest == 0));
        if (here) {
            memcpy(local + (size_t)nl * SG_NET_RECORD_BYTES, rec, sizeof rec);
            if (++nl == RPC_PER_MSG) { rpc_deliver(s, from, local, nl); nl = 0; }
        }
        for (uint32_t c = 1; c < SG_NETC_MAX_PLAYERS; c++) {
            if (!s->remote[c].connected || c == from) continue;
            bool to = mode == SG_NET_TO_ALL || mode == SG_NET_TO_OTHERS || (mode == SG_NET_TO_OWNER && dest == c);
            if (to) rpc_put(s, (int32_t)c, &boxes[c], rec);
        }
    }
    rpc_deliver(s, from, local, nl);
}

/* every update after the poll: what this machine's GPU produced since the last readback */
static void rpc_ship(net_state* s)
{
    const sg_module* m = sg_module_find("components");
    void* ms = sg_game_module_state(s->game, "components");
    if (!m || !m->net_outgoing || !ms) return;
    static rpc_box boxes[SG_NETC_MAX_PLAYERS];
    uint8_t recs[RPC_PER_MSG * SG_NET_RECORD_BYTES];
    uint32_t n;
    while ((n = m->net_outgoing(s->game, ms, recs, RPC_PER_MSG)) > 0) {
        if (s->role == SG_NETC_ROLE_CLIENT) for (uint32_t i = 0; i < n; i++) rpc_put(s, -1, &boxes[0], recs + (size_t)i * SG_NET_RECORD_BYTES);
        else rpc_route_host(s, 0, recs, n, boxes);
    }
    for (uint32_t c = 0; c < SG_NETC_MAX_PLAYERS; c++) rpc_flush(s, s->role == SG_NETC_ROLE_CLIENT ? -1 : (int32_t)c, &boxes[c]);
}

/* ------------------------------------------------------------------ transport callbacks */

static void on_connected(void* user, uint32_t slot, uint32_t generation, uint32_t tick_rate, uint64_t server_tick)
{
    net_state* s = (net_state*)user;
    (void)generation; (void)tick_rate; (void)server_tick;
    if (rbm_active(s->game)) rbm_session_start(s->game, s->net, SG_NETC_ROLE_CLIENT, slot);
}

static void on_datagram(void* user, uint32_t slot, const void* bytes, uint32_t len)
{
    net_state* s = (net_state*)user;
    if (len >= 4 && get32((const uint8_t*)bytes) == RPC_MAGIC_U) {   /* unreliable RPC records */
        const uint8_t* recs = (const uint8_t*)bytes + 4;
        uint32_t n = (len - 4) / SG_NET_RECORD_BYTES;
        if (s->role == SG_NETC_ROLE_HOST) {
            static rpc_box boxes[SG_NETC_MAX_PLAYERS];
            rpc_route_host(s, slot, recs, n, boxes);
            for (uint32_t c = 1; c < SG_NETC_MAX_PLAYERS; c++) rpc_flush(s, (int32_t)c, &boxes[c]);
        } else rpc_deliver(s, slot, recs, n);
        return;
    }
    rbm_datagram(s->game, slot, bytes, len);
}

static void on_player_joined(void* user, uint32_t slot, uint32_t gen, const char* name)
{
    net_state* s = (net_state*)user;
    (void)gen;
    if (slot >= SG_NETC_MAX_PLAYERS) return;
    if (s->role == SG_NETC_ROLE_HOST && slot != 0 && rbm_active(s->game)) rbm_player_joined(s->game, slot);
    memset(&s->remote[slot], 0, sizeof s->remote[slot]);
    s->remote[slot].connected = 1;
    s->client_len[slot] = 0;   /* a new client starts from a full snapshot */
    if (s->role == SG_NETC_ROLE_HOST && slot < sg_game_max_players(s->game))
        sg_game_set_player_input(s->game, slot, s->remote[slot].keys, s->remote[slot].mouse, s->remote[slot].delta, 0, 1);
    if (!rbm_active(s->game) && slot < sg_game_max_players(s->game)) {
        if (s->net_words && slot != sg_game_local_slot(s->game))
            sg_game_set_player_net_input(s->game, slot, 1u /* connected (state sync: the roster) */, NULL, s->net_words);
        sg_game_net_player_event(s->game, slot, 4u);   /* OnPlayerJoined at the next tick */
    }
    sg_event ev = { SG_EVENT_LOG, 0, slot, 0, 0, 0, 0, 0 };
    sg_game_push_event(s->game, &ev);
    sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: player %u (%s) joined", slot, name);
}

static void on_player_left(void* user, uint32_t slot, uint32_t reason)
{
    net_state* s = (net_state*)user;
    if (slot >= SG_NETC_MAX_PLAYERS) return;
    if (s->role == SG_NETC_ROLE_HOST && slot != 0 && rbm_active(s->game)) rbm_player_left(s->game, slot);
    memset(&s->remote[slot], 0, sizeof s->remote[slot]);
    if (s->role == SG_NETC_ROLE_HOST && slot < sg_game_max_players(s->game))
        sg_game_set_player_input(s->game, slot, s->remote[slot].keys, s->remote[slot].mouse, s->remote[slot].delta, 0, 0);
    if (!rbm_active(s->game) && slot < sg_game_max_players(s->game)) {
        if (s->net_words && slot != sg_game_local_slot(s->game)) sg_game_set_player_net_input(s->game, slot, 0u, NULL, 0);
        sg_game_net_player_event(s->game, slot, 8u);   /* OnPlayerLeft at the next tick */
    }
    sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: player %u left (reason %u)", slot, reason);
}

static void on_snapshot(void* user, uint64_t tick, const void* bytes, uint32_t len)
{
    net_state* s = (net_state*)user;
    if (rbm_active(s->game)) { rbm_snapshot(s->game, tick, bytes, len); return; }   /* a rollback correction */
    if (len > s->pending_cap || !s->pending) {
        uint8_t* p = (uint8_t*)realloc(s->pending, len ? len : 1);
        if (!p) return;
        s->pending = p;
        s->pending_cap = len;
    }
    memcpy(s->pending, bytes, len);
    s->pending_len = len;
    s->has_pending = 1;          /* newest wins: uploaded at the start of the next frame */
}

static void app_drop(net_state* s)
{
    app_msg* m = s->app_first;
    if (!m) return;
    s->app_first = m->next;
    if (!s->app_first) s->app_last = NULL;
    s->app_count--;
    free(m);
}

static void on_message(void* user, uint32_t slot, const void* bytes, uint32_t len)
{
    net_state* s = (net_state*)user;
    if (rbm_message(s->game, slot, bytes, len)) return;
    if (len > 4 && get32((const uint8_t*)bytes) == APP_MAGIC) {
        app_msg* m = (app_msg*)malloc(sizeof *m + len - 4);
        if (!m) return;
        m->next = NULL; m->from = slot; m->len = len - 4;
        memcpy(m->bytes, (const uint8_t*)bytes + 4, len - 4);
        if (s->app_last) s->app_last->next = m; else s->app_first = m;
        s->app_last = m;
        if (++s->app_count > APP_WAITING) app_drop(s);
        return;
    }
    if (len >= 4 && get32((const uint8_t*)bytes) == RPC_MAGIC) {
        const uint8_t* recs = (const uint8_t*)bytes + 4;
        uint32_t n = (len - 4) / SG_NET_RECORD_BYTES;
        if (s->role == SG_NETC_ROLE_HOST) {
            static rpc_box boxes[SG_NETC_MAX_PLAYERS];
            rpc_route_host(s, slot, recs, n, boxes);
            for (uint32_t c = 1; c < SG_NETC_MAX_PLAYERS; c++) rpc_flush(s, (int32_t)c, &boxes[c]);
        } else {
            rpc_deliver(s, slot, recs, n);
        }
        return;
    }
    sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: message from %u: %.*s", slot, (int)len, (const char*)bytes);
}

static void on_disconnected(void* user, uint32_t reason)
{
    net_state* s = (net_state*)user;
    s->last_reason = reason;
    if (!s->rejoin || s->attempts == 0 || s->attempts % 10 == 0)
        sg_log(sg_game_context(s->game), SG_LOG_WARN, "net: disconnected (reason %u)%s", reason, s->rejoin ? ", retrying" : "");
}

static const sg_netc_callbacks g_callbacks = {
    .on_player_joined = on_player_joined, .on_player_left = on_player_left, .on_input = on_input,
    .on_snapshot = on_snapshot, .on_message = on_message, .on_disconnected = on_disconnected,
    .on_connected = on_connected, .on_datagram = on_datagram,
};

/* ------------------------------------------------------------------ module */

/* What makes two copies of a game the same one: project.json, the scene it starts in and all game code (Code/). Only those
   can play together. Kept until a session begins or the code was reloaded. */
uint64_t net_content_hash(sg_game* game)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (s && s->content_hash) return s->content_hash;
    const cJSON* project = sg_game_project(game);
    char* text = project ? cJSON_PrintUnformatted(project) : NULL;
    uint64_t h = text ? sg_hash64(text, strlen(text), 0x5347504eull) : 0;
    free(text);
    char path[1200], scene[512];
    const char* dir = sg_game_project_dir(game);
    if (dir && dir[0]) {
        if (sg_game_project_value(game, "sgpu.scene", scene, sizeof scene) > 0 && scene[0]) {
            size_t n = 0;
            sg_path_join(path, sizeof path, dir, scene);
            char* bytes = sg_read_file(path, &n);
            if (bytes) h = sg_hash64(bytes, n, h);
            free(bytes);
        }
        sg_path_join(path, sizeof path, dir, "Code");
        /* ("sgpu.sync.may_differ": what may differ, a line of news for example) */
        char* own = calloc(1, 520);
        size_t at = 0;
        const cJSON *sync = cJSON_GetObjectItemCaseSensitive(cJSON_GetObjectItemCaseSensitive(project, "sgpu"), "sync"), *one;
        cJSON_ArrayForEach(one, cJSON_GetObjectItemCaseSensitive(sync, "may_differ"))
            if (own && cJSON_IsString(one) && at + strlen(one->valuestring) + 2 < 520) at += (size_t)snprintf(own + at, 520 - at, "%s\n", one->valuestring);
        uint64_t code = comp_sources_hash(path, own);
        free(own);
        h = sg_hash64(&code, sizeof code, h);
    }
    if (!h) h = 1;
    if (s) s->content_hash = h;
    return h;
}

/* the game's code was reloaded (comp_module.c): a host lets in who has the same */
void net_content_changed(sg_game* game)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (!s) return;
    s->content_hash = 0;
    if (s->net) sg_netc_set_content_hash(s->net, net_content_hash(game));
}

static void foreign_datagram(void* user, const sg_net_addr* from, const void* bytes, uint32_t len)
{
    net_state* s = (net_state*)user;
    uint32_t ip = 0;
    uint16_t port = 0;
    if (s->foreign && sg_net_addr_ipv4(from, &ip, &port)) s->foreign(s->foreign_user, ip, port, bytes, len);
}

/* client: the host's address, "" over Steam or another transport */
void net_join_address(sg_game* game, char* out, size_t cap)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (cap) out[0] = 0;
    if (!s || s->role != SG_NETC_ROLE_CLIENT || s->join_via || !s->join_addr[0]) return;
    if (strchr(s->join_addr, ':')) snprintf(out, cap, "%s", s->join_addr);          /* (it was given with its port) */
    else snprintf(out, cap, "%s:%u", s->join_addr, s->join_port);
}

SG_API int32_t sg_net_turned_away(sg_game* game, char* address, uint32_t cap)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (address && cap) address[0] = 0;
    if (!s || s->role != SG_NETC_ROLE_CLIENT || (s->last_reason != SG_NETC_REASON_REJECT_CONTENT && s->last_reason != SG_NETC_REASON_REJECT_INPUT)) return 0;
    if (address) net_join_address(game, address, cap);
    return 1;
}

SG_API void sg_net_set_machine(sg_game* game, uint32_t number)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (s && s->machine != number) { s->machine = number; s->guest = 0; }
}

/* client: why its last session ended or its last try came to nothing (SG_NETC_REASON_*) */
uint32_t net_module_last_reason(sg_game* game)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    return s ? s->last_reason : 0;
}

SG_API sg_result sg_net_set_foreign(sg_game* game, sg_net_foreign_fn fn, void* user)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (!s) return sg_fail(SG_ERROR, "net: module not active for this game");
    s->foreign = fn;
    s->foreign_user = user;
    if (s->net) sg_netc_set_foreign(s->net, fn ? foreign_datagram : NULL, s);
    return SG_OK;
}

SG_API sg_result sg_net_foreign_send(sg_game* game, uint32_t ip, uint16_t port, const void* bytes, uint32_t len)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (!s || !s->net || !bytes) return SG_ERROR;
    sg_net_addr to;
    if (!sg_net_addr_from_ipv4(ip, port, &to)) return SG_ERROR;
    return sg_netc_foreign_send(s->net, &to, bytes, len) < 0 ? SG_ERROR : SG_OK;
}

static sg_result net_create(sg_game* game, const cJSON* project, void** state)
{
    net_state* s = (net_state*)calloc(1, sizeof *s);
    if (!s) return sg_fail(SG_ERROR, "net: out of memory");
    s->game = game;
    parse_project(s, project);
    *state = s;
    return SG_OK;
}

static void net_stop(net_state* s)
{
    if (s->net && getenv("SGPU_NET_REPORT")) {   /* totals of the session (tests, bandwidth checks) */
        sg_netc_stats st = { .size = sizeof st };
        if (sg_netc_stats_get(s->net, &st) == SG_OK)
            printf("SGPU_NET {\"role\":%d,\"bytes_in\":%llu,\"bytes_out\":%llu,\"snapshots_made\":%llu,\"snapshot_bytes\":%llu,\"per_client\":%llu,\"wire_per_snapshot\":%.0f,\"snapshots_received\":%llu}\n",
                   st.role, (unsigned long long)st.bytes_in, (unsigned long long)st.bytes_out, (unsigned long long)s->snaps_made,
                   (unsigned long long)s->snaps_bytes, (unsigned long long)s->snaps_to, s->wire_n ? (double)s->wire_sum / (double)s->wire_n : 0.0, (unsigned long long)st.snapshots_received);
        fflush(stdout);
    }
    /* (the goodbye goes out before anything else that can hang, and be it a report nobody reads) */
    int rollback = s->net && rbm_active(s->game);
    if (s->net) sg_netc_destroy(s->net);
    if (rollback) rbm_session_stop(s->game);
    s->net = NULL;
    s->role = 0;
    s->has_pending = 0;
    s->snap_due = 0;
    memset(s->remote, 0, sizeof s->remote);
    sg_game_set_net_status(s->game, 0, 1, 0, 0);
}

static void net_destroy(sg_game* game, void* state)
{
    net_state* s = (net_state*)state;
    (void)game;
    if (!s) return;
    net_stop(s);
    /* the game waits for the GPU before destroying modules */
    ring_destroy(s, s->readback);
    ring_destroy(s, s->upload);
    free(s->pending);
    for (int c = 0; c < SG_NETC_MAX_PLAYERS; c++) free(s->client_blob[c]);
    free(s->scratch);
    while (s->app_first) app_drop(s);
    free(s);
}

SG_API sg_result sg_net_app_send(sg_game* game, int32_t slot, const void* bytes, uint32_t len)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (!bytes || !len) return sg_fail(SG_ERROR_INVALID_ARG, "sg_net_app_send: nothing to send");
    if (!s || !s->net) return sg_fail(SG_ERROR, "sg_net_app_send: not in a session");
    uint8_t* m = (uint8_t*)malloc(4 + (size_t)len);
    if (!m) return sg_fail(SG_ERROR, "sg_net_app_send: out of memory");
    put32(m, APP_MAGIC);
    memcpy(m + 4, bytes, len);
    sg_result r = sg_netc_send_message(s->net, s->role == SG_NETC_ROLE_HOST ? slot : 0, m, 4 + len);
    free(m);
    return r;
}

SG_API uint32_t sg_net_app_recv(sg_game* game, uint32_t* from, void* buf, uint32_t cap)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (!s || !s->app_first) return 0;
    uint32_t len = s->app_first->len;
    if (from) *from = s->app_first->from;
    if (!buf || cap < len) return len;
    memcpy(buf, s->app_first->bytes, len);
    app_drop(s);
    return len;
}

static sg_result client_connect(net_state* s);

/* client lost the host or never reached it: drop the session, stay a client, try again shortly */
static void client_retry_later(net_state* s)
{
    if (s->net && rbm_active(s->game)) rbm_session_hold(s->game);   /* rollback lets go of the endpoint and waits */
    if (s->net) sg_netc_destroy(s->net);
    s->net = NULL;
    s->has_pending = 0;
    int rejected = s->last_reason >= SG_NETC_REASON_REJECT_FULL && s->last_reason <= SG_NETC_REASON_REJECT_INPUT;
    s->retry_in = rejected ? 5.0 : 1.0;
    s->attempts++;
    sg_game_set_net_status(s->game, SG_NETC_ROLE_CLIENT, 1, 0, 0);
}

static void net_update(sg_game* game, void* state, double dt)
{
    net_state* s = (net_state*)state;
    if (!s) return;
    ring_seal(s, s->readback);
    ring_seal(s, s->upload);
    if (!s->net && s->rejoin && s->role == SG_NETC_ROLE_CLIENT) {
        s->retry_in -= dt;
        /* (re)connect only once the game has loaded; after 30 s of loading anyway. With rollback never before: a type
           whose programs are still being created doesn't run (comp_module.c, progressive first load), so this machine
           would stand still between the host's corrections, for minutes where the driver is slow */
        uint32_t done = 0, total = 0;
        int loading = !s->was_connected && sg_game_loading(game, &done, &total) && (s->load_wait < 30.0 || rbm_active(game));
        if (loading) {
            if (s->load_wait < 30.0 && s->load_wait + dt >= 30.0)
                sg_log(sg_game_context(game), SG_LOG_INFO, "net: still loading (%u of %u programs), connecting when all of the game runs", done, total);
            s->load_wait += dt;
        }
        if (s->retry_in <= 0 && !loading && client_connect(s) != SG_OK) { s->retry_in = 2.0; s->attempts++; }
        if (!s->net) return;
    }
    if (!s->net) return;
    if (s->host_loads && !sg_game_loading(game, NULL, NULL)) {
        s->host_loads = 0;
        if (s->role == SG_NETC_ROLE_HOST) {
            sg_netc_set_open(s->net, 1);
            sg_log(sg_game_context(game), SG_LOG_INFO, "net: the game has loaded, others can join");
        }
    }
    sg_netc_poll(s->net, &g_callbacks, s);

    if (s->role == SG_NETC_ROLE_CLIENT) {
        if (sg_netc_state(s->net) == SG_NETC_STATE_DISCONNECTED) {
            /* the same player has come in with another window: this one doesn't push it out again */
            if (s->last_reason == SG_NETC_REASON_REPLACED && s->machine) s->rejoin = 0;
            if (s->rejoin) client_retry_later(s); else net_stop(s);
            return;
        }
        if (sg_netc_state(s->net) == SG_NETC_STATE_CONNECTED) s->was_connected = 1;
        if (sg_netc_state(s->net) == SG_NETC_STATE_CONNECTED && s->attempts) {
            sg_log(sg_game_context(game), SG_LOG_INFO, "net: connected to %s after %u retries", s->join_addr, s->attempts);
            s->attempts = 0;
        }
        if (sg_netc_state(s->net) == SG_NETC_STATE_CONNECTED) {
            net_input_record rec;
            local_input(s, &rec);
            uint64_t t = sg_game_tick_index(game);
            s->input_seq = t > s->input_seq ? t : s->input_seq + 1;     /* strictly increasing */
            if (!rbm_active(game)) {   /* rollback sends its own */
                uint8_t buf[NETM_INPUT + 4 * 256];
                memcpy(buf, &rec, sizeof rec);
                if (s->net_words) {
                    uint32_t w[256] = { 0 };
                    sg_components_net_capture(game, 0, w, s->net_words);
                    memcpy(buf + NETM_INPUT, w, 4 * s->net_words);
                }
                sg_netc_send_input(s->net, s->input_seq, buf, NETM_INPUT + 4 * s->net_words);
            }
            rpc_ship(s);
        }
    } else {
        for (uint32_t slot = 1; slot < SG_NETC_MAX_PLAYERS && slot < sg_game_max_players(game); slot++) {
            remote_accum* a = &s->remote[slot];
            if (!a->connected) continue;
            sg_game_set_player_input(game, slot, a->keys, a->mouse, a->delta, a->buttons, 1);
            if (s->net_words) sg_game_set_player_net_input(game, slot, 1u /* connected */, a->words, s->net_words);
            memset(a->keys + 256, 0, 256);            /* pressed edges and mouse delta are consumed */
            a->delta[0] = a->delta[1] = 0;
        }
        send_finished_snapshots(s);
        sg_netc_set_tick(s->net, sg_game_tick_index(game));
        rpc_ship(s);
        s->snap_acc += dt;
        if (s->snap_acc >= 1.0 / s->rate_hz && !rbm_active(game)) {   /* rollback: corrections only */
            s->snap_acc = 0;
            s->snap_due = 1;
        }
    }
    sg_netc_stats st;
    st.size = sizeof st;
    sg_netc_stats_get(s->net, &st);
    sg_game_set_net_status(game, s->role, st.player_count ? st.player_count : 1, sg_netc_local_slot(s->net), st.rtt_ms);
}

static void net_begin_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    net_state* s = (net_state*)state;
    (void)game;
    if (s && s->role == SG_NETC_ROLE_CLIENT && s->has_pending) record_apply_snapshot(s, cmd);
}

static void net_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    net_state* s = (net_state*)state;
    (void)game;
    if (s && s->role == SG_NETC_ROLE_HOST && s->snap_due) record_snapshot(s, cmd);
}

static const sg_module net_module = {
    .name = "net",
    .order = 30,
    .create = net_create,
    .destroy = net_destroy,
    .update = net_update,
    .begin_frame = net_begin_frame,
    .frame = net_frame,
};
SG_MODULE_REGISTER(net_module)

/* ------------------------------------------------------------------ public API hooks */

/* Debug/tests: SGPU_NET_SIM_LATENCY_MS (one-way delay on what this endpoint sends), SGPU_NET_SIM_JITTER_MS and
   SGPU_NET_SIM_LOSS (0..1) simulate a real network on localhost (sg_netc_set_sim). */
static void apply_sim_env(net_state* s)
{
    const char* lat = getenv("SGPU_NET_SIM_LATENCY_MS");
    const char* jit = getenv("SGPU_NET_SIM_JITTER_MS");
    const char* loss = getenv("SGPU_NET_SIM_LOSS");
    if (!s->net || (!lat && !jit && !loss)) return;
    sg_netc_sim sim;
    memset(&sim, 0, sizeof sim);
    sim.latency_ms = lat ? (uint32_t)atoi(lat) : 0;
    sim.jitter_ms = jit ? (uint32_t)atoi(jit) : 0;
    sim.loss = loss ? (float)atof(loss) : 0.0f;
    sg_netc_set_sim(s->net, &sim);
    sg_log(sg_game_context(s->game), SG_LOG_INFO, "net: simulating %u ms latency, %u ms jitter, %.0f%% loss", sim.latency_ms, sim.jitter_ms, sim.loss * 100.0f);
}

static sg_netc_config make_config(net_state* s, uint16_t port)
{
    sg_netc_config c;
    memset(&c, 0, sizeof c);
    c.size = sizeof c;
    c.port = port;
    c.max_players = (uint16_t)sg_game_max_players(s->game);
    if (c.max_players < 2) c.max_players = 2;
    double td = sg_game_tick_delta(s->game);
    c.tick_rate = (uint16_t)(td > 0 ? 1.0 / td + 0.5 : 60);
    /* state sync with a [NetInput] struct: its words ride after the raw key record (docs/multiplayer.md); rollback
       exchanges its own */
    sg_net_config nc;
    sg_net_config_parse(sg_game_project(s->game), &nc);
    s->net_words = nc.mode == SG_NET_MODE_ROLLBACK ? 0 : sg_components_net_input_words(s->game);
    if (s->net_words > 224) s->net_words = 224;   /* the record stays within net.c's input size */
    c.input_size = NETM_INPUT + 4 * s->net_words;
    s->content_hash = 0;                      /* (a session begins: what the files say now) */
    c.content_hash = net_content_hash(s->game);
    c.name = net_session_name(s->game, 1);
    c.platform = net_session_platform(s->game);
    return c;
}

static sg_result hook_host(sg_game* game, uint16_t port)
{
    net_state* s = (net_state*)sg_game_module_state(game, "net");
    if (!s) return sg_fail(SG_ERROR, "net: module not active for this game");
    /* already hosting (a lobby asking again, a match that starts): keep the session and its players (transport) */
    if (s->role == SG_NETC_ROLE_HOST && s->net && (!port || port == sg_netc_port(s->net))) {
        sg_log(sg_game_context(game), SG_LOG_INFO, "net: already hosting on port %u: session kept", sg_netc_port(s->net));
        return SG_OK;
    }
    s->rejoin = 0;
    net_stop(s);
    sg_netc_config c = make_config(s, port ? port : s->default_port);
    if (!c.name) c.name = "host";
    if (sg_netc_host(&c, &s->net) != SG_OK) return sg_fail(SG_ERROR_IO, "%s", sg_netc_last_error());
    s->role = SG_NETC_ROLE_HOST;
    if (s->foreign) sg_netc_set_foreign(s->net, foreign_datagram, s);
    apply_sim_env(s);
    s->host_loads = rbm_active(game) && sg_game_loading(game, NULL, NULL);
    sg_netc_set_open(s->net, !s->host_loads);
    if (rbm_active(game)) rbm_session_start(game, s->net, SG_NETC_ROLE_HOST, 0);
    s->snap_acc = 1e9;   /* first snapshot right away */
    sg_game_set_net_status(game, SG_NETC_ROLE_HOST, 1, 0, 0);
    sg_log(sg_game_context(game), SG_LOG_INFO, "net: hosting on UDP port %u", sg_netc_port(s->net));
    return SG_OK;
}

static sg_result client_connect(net_state* s)
{
    sg_netc_config c = make_config(s, 0);
    if (!c.name) c.name = "player";
    /* (with a number of the PC: a program begun later counts as the newer try, hence the clock) */
    if (!s->guest) { s->guest = s->machine ? s->machine : sg_netc_guest_number(); if (s->machine) s->knocks = (uint32_t)time(NULL); }
    c.guest = s->guest;
    c.knock = ++s->knocks;
    sg_result r = s->join_via ? sg_netc_join_via(&c, &s->join_tp, &s->join_tp_addr, &s->net) : sg_netc_join(&c, s->join_addr, s->join_port, &s->net);
    if (r != SG_OK) { s->net = NULL; return sg_fail(SG_ERROR_IO, "%s", sg_netc_last_error()); }
    apply_sim_env(s);
    s->input_seq = 0;
    return SG_OK;
}

static sg_result hook_join(sg_game* game, const char* address, uint16_t port)
{
    net_state* s = (net_state*)sg_game_module_state(game, "net");
    if (!s) return sg_fail(SG_ERROR, "net: module not active for this game");
    if (!address || !address[0] || strlen(address) >= sizeof s->join_addr) return sg_fail(SG_ERROR_INVALID_ARG, "net: bad host address");
#if !defined(SGPU_WEB)   /* a room on the developer's signalling server: WebRTC through it (net_session.c) */
    { int net_session_join_server(sg_game*, const char*); if (net_session_join_server(game, address)) return SG_OK; }
    /* a code may be a room on Steam, a friend's room always is */
    { int net_session_join_steam(sg_game*, const char*); if (net_session_join_steam(game, address)) return SG_OK; }
#endif
    s->rejoin = 0;
    net_stop(s);
    snprintf(s->join_addr, sizeof s->join_addr, "%s", address);
    s->join_port = port ? port : s->default_port;
    s->join_via = 0;
#if !defined(SGPU_WEB)   /* a join code / link is the host's address (net_code.c); on the web the page resolves it */
    {
        char ip[16];
        uint16_t cport = 0;
        if (sg_net_code_decode(address, ip, &cport)) {
            snprintf(s->join_addr, sizeof s->join_addr, "%s", ip);
            s->join_port = cport;
        }
    }
#endif
    s->attempts = 0;
    s->last_reason = 0;
    s->role = SG_NETC_ROLE_CLIENT;
    s->rejoin = 1;
    sg_game_set_net_status(game, SG_NETC_ROLE_CLIENT, 1, 0, 0);
    sg_log(sg_game_context(game), SG_LOG_INFO, "net: joining %s", address);
    s->load_wait = 0;
    s->was_connected = 0;
    if (sg_game_loading(game, NULL, NULL)) {
        /* still creating pipelines / building components: connect on the first update after the load, so the session
           doesn't start with a client that can't poll for seconds (transport) */
        s->retry_in = 0;
        sg_log(sg_game_context(game), SG_LOG_INFO, "net: connecting once the game has loaded");
    } else if (client_connect(s) != SG_OK) {   /* e.g. the name doesn't resolve yet: keep trying */
        sg_log(sg_game_context(game), SG_LOG_WARN, "net: %s, retrying", sg_last_error());
        s->retry_in = 2.0;
    }
    return SG_OK;
}

static void hook_leave(sg_game* game)
{
    net_state* s = (net_state*)sg_game_module_state(game, "net");
    if (s) { s->rejoin = 0; net_stop(s); }
}

static const sg_api_hooks net_hooks = { .net_host = hook_host, .net_join = hook_join, .net_leave = hook_leave };

__attribute__((constructor)) static void net_register_hooks(void) { sg_api_hooks_register(&net_hooks); }

/* net_debug.c (sg_net_debug_json, teammate editor-net): this game's transport endpoint, NULL when offline */
sg_netc* net_module_netc(sg_game* game)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    return s ? s->net : NULL;
}

/* sg_net_join_transport (net_session.c): join a host over the developer's own datagram transport */
sg_result net_module_join_via(sg_game* game, const sg_net_transport* t, const sg_net_addr* host)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (!s) return sg_fail(SG_ERROR, "net: module not active for this game");
    if (!t || !t->send || !t->recv || !host) return sg_fail(SG_ERROR_INVALID_ARG, "net: bad transport");
    s->rejoin = 0;
    net_stop(s);
    memset(&s->join_tp, 0, sizeof s->join_tp);
    memcpy(&s->join_tp, t, t->size && t->size < sizeof s->join_tp ? t->size : sizeof s->join_tp);
    s->join_tp_addr = *host;
    s->join_via = 1;
    snprintf(s->join_addr, sizeof s->join_addr, "%s", t->name ? t->name : "transport");
    s->attempts = 0;
    s->last_reason = 0;
    s->role = SG_NETC_ROLE_CLIENT;
    s->rejoin = 1;
    sg_game_set_net_status(game, SG_NETC_ROLE_CLIENT, 1, 0, 0);
    if (client_connect(s) != SG_OK) s->retry_in = 2.0;
    return SG_OK;
}

/* ------------------------------------------------------------------ for rollback (rollback_module.h) */

void net_module_record_snapshot(sg_game* game, VkCommandBuffer cmd, uint64_t tick)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (!s || !s->net || s->role != SG_NETC_ROLE_HOST) return;
    net_ring* r = record_snapshot(s, cmd);
    if (r) r->tick = tick;   /* the tick whose start this state is (rollback restored it) */
    else sg_log(sg_game_context(game), SG_LOG_WARN, "net: correction snapshot of tick %llu skipped (readbacks in flight)", (unsigned long long)tick);
}

void net_module_apply_snapshot(sg_game* game, VkCommandBuffer cmd, const void* bytes, uint32_t len)
{
    net_state* s = game ? (net_state*)sg_game_module_state(game, "net") : NULL;
    if (!s || !bytes || !len) return;
    if (len > s->pending_cap || !s->pending) {
        uint8_t* p = (uint8_t*)realloc(s->pending, len);
        if (!p) return;
        s->pending = p;
        s->pending_cap = len;
    }
    memcpy(s->pending, bytes, len);
    s->pending_len = len;
    s->has_pending = 1;
    record_apply_snapshot(s, cmd);
}
