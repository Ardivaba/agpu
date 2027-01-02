/* sched.c — dependency-aware recording of a batch of compute dispatches (sched.h). */
#include "sched.h"

#include "core/core.h"
#include "core/spv_access.h"
#include "module.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct node {
    sg_sched_record_fn record;
    void*    user;
    uint8_t  payload[SG_SCHED_PAYLOAD];
    char     name[96];
    bool     profile, opaque, direct;   /* direct: it reads no arguments of a start from memory (sg_sched_direct) */
    uint32_t res0, res_count;   /* into sg_sched.res, sorted by (kind, root) */
    uint32_t level;
    uint32_t dep;               /* trace: the node that set the level, and the two accesses */
    sg_sched_res dep_a, dep_b;
} node;

/* what a node touches at a glance: a bit for each (kind, root) it touches at all, and one for each it writes. Two nodes
   without a common bit of a write on one side and anything on the other have no conflict; with one they may have. */
typedef struct marks { uint64_t any[4], write[4], all; } marks;   /* all: opaque, in conflict with every other node, even one that touches nothing */

struct sg_sched {
    sg_game* game;
    VkCommandBuffer cmd;
    bool open;
    node* nodes; uint32_t count, cap;
    sg_sched_res* res; uint32_t res_count, res_cap;
    sg_sched_res* half; uint32_t half_cap;   /* sorting scratch */
    marks* mark;                /* each node's, in an array of their own: every node looks at all before it */
    uint32_t* order;            /* emission scratch */
    uint32_t* level;            /* flush scratch: each node's level, close together (every node looks at all before it) */
    uint64_t seen[64];          /* SGPU_SCHED_TRACE: batch shapes already logged */
    uint32_t seen_count;
    sg_sched_name_fn namer;
    void* namer_user;
    sg_sched_sets_fn sets;
    uint32_t last_levels;
    void* sets_user;
};

void sg_sched_set_sets(sg_sched* s, sg_sched_sets_fn fn, void* user) { if (s) { s->sets = fn; s->sets_user = user; } }

void sg_sched_set_namer(sg_sched* s, sg_sched_name_fn fn, void* user) { if (s) { s->namer = fn; s->namer_user = user; } }
static int g_enabled = -1, g_trace = -1;

bool sg_sched_tracing(void) { sg_sched_enabled(); return g_trace > 0; }
int  sg_sched_trace_level(void) { sg_sched_enabled(); return g_trace; }

bool sg_sched_enabled(void)
{
    if (g_enabled < 0) {
        const char* e = getenv("SGPU_SCHED");
        g_enabled = !(e && e[0] == '0');
        const char* t = getenv("SGPU_SCHED_TRACE");
        g_trace = t ? atoi(t) : 0;
    }
    return g_enabled != 0;
}

sg_sched* sg_sched_create(void)
{
    sg_sched_enabled();
    return calloc(1, sizeof(sg_sched));
}

void sg_sched_destroy(sg_sched* s)
{
    if (!s) return;
    free(s->nodes);
    free(s->res);
    free(s->half);
    free(s->mark);
    free(s->order);
    free(s->level);
    free(s);
}

/* indirect: among what follows is a start whose size a program has written. An AMD card before Vega reads such arguments past its large cache, so a barrier that announces them has all of that cache written out to
   memory: with one at each step of a picture every program cost an RX 580 about a third of a millisecond, even one that did nothing at all (2 January 2027, found by workflow in a player's log) */
static void step_barrier(VkCommandBuffer cmd, bool indirect)
{
    VkMemoryBarrier2 b = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_2_DRAW_INDIRECT_BIT,
        .srcAccessMask = VK_ACCESS_2_SHADER_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT | (indirect ? VK_PIPELINE_STAGE_2_DRAW_INDIRECT_BIT : 0),
        .dstAccessMask = VK_ACCESS_2_SHADER_READ_BIT | VK_ACCESS_2_SHADER_WRITE_BIT | (indirect ? VK_ACCESS_2_INDIRECT_COMMAND_READ_BIT : 0)
                       | VK_ACCESS_2_UNIFORM_READ_BIT,
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &b };
    vkCmdPipelineBarrier2(cmd, &di);
}

void sg_sched_barrier(VkCommandBuffer cmd) { step_barrier(cmd, true); }

/* the one just added reads no arguments from memory: a level with only such ones needs no barrier for them */
void sg_sched_direct(sg_sched* s) { if (s && s->open && s->count) s->nodes[s->count - 1].direct = true; }

/* SGPU_SCHED_INDIRECT=1: every barrier announces an indirect start, as before; 0: only where one follows. By itself the second on AMD cards without ray tracing */
static bool announce_always(const sg_sched* s)
{
    static int always = -1;
    if (always < 0) { const char* e = getenv("SGPU_SCHED_INDIRECT"); const sg_context* c = sg_game_context(s->game); always = e && e[0] ? e[0] != '0' : !(c && c->props.vendorID == 0x1002u && !c->core->ray_query); }
    return always != 0;
}

static void record_node(sg_sched* s, const node* n)
{
    uint32_t profile = n->profile ? sg_game_profile_begin(s->game, s->cmd, "%s", n->name) : UINT32_MAX;
    n->record(n->user, s->cmd, n->payload);
    sg_game_profile_end(s->game, s->cmd, profile);
}

bool sg_sched_open(const sg_sched* s) { return s && s->open; }

void sg_sched_begin(sg_sched* s, sg_game* game, VkCommandBuffer cmd)
{
    if (!s) return;
    if (s->open) sg_sched_flush(s);
    s->game = game;
    s->cmd = cmd;
    s->open = true;
    s->count = 0;
    s->res_count = 0;
}

static inline bool before(const sg_sched_res* x, const sg_sched_res* y)
{
    if (x->kind != y->kind) return x->kind < y->kind;
    if (x->root != y->root) return x->root < y->root;
    if (x->l1 != y->l1) return x->l1 < y->l1;
    return x->l2 < y->l2;
}

/* sorted by (kind, root, l1, l2), equal ones in the order they came: short runs by insertion, then merged. (Not qsort:
   every dispatch of every frame comes through here, and its calls for each comparison were a sixth of the frame.) */
static void sort_res(sg_sched_res* a, uint32_t n, sg_sched_res* half)
{
    enum { RUN = 12 };
    for (uint32_t lo = 0; lo < n; lo += RUN) {
        uint32_t hi = lo + RUN < n ? lo + RUN : n;
        for (uint32_t i = lo + 1; i < hi; i++) {
            if (!before(&a[i], &a[i - 1])) continue;
            sg_sched_res x = a[i];
            uint32_t k = i;
            do { a[k] = a[k - 1]; k--; } while (k > lo && before(&x, &a[k - 1]));
            a[k] = x;
        }
    }
    for (uint32_t w = RUN; w < n; w *= 2)
        for (uint32_t lo = 0; lo + w < n; lo += 2 * w) {
            uint32_t mid = lo + w, hi = mid + w < n ? mid + w : n;
            if (!before(&a[mid], &a[mid - 1])) continue;   /* in order already */
            memcpy(half, a + lo, w * sizeof *a);
            uint32_t i = 0, j = mid, k = lo;
            while (i < w && j < hi) a[k++] = before(&a[j], &half[i]) ? a[j++] : half[i++];
            while (i < w) a[k++] = half[i++];
        }
}

static void mark_res(marks* m, const sg_sched_res* a, uint32_t n)
{
    memset(m, 0, sizeof *m);
    for (uint32_t i = 0; i < n; i++) {
        uint32_t h = (a[i].root * 2654435761u ^ a[i].kind * 0x9E3779u) * 2246822519u >> 24;
        m->any[h >> 6] |= 1ull << (h & 63);
        if (a[i].flags & SG_ACC_WRITE) m->write[h >> 6] |= 1ull << (h & 63);
    }
}

static inline bool may_conflict(const marks* a, const marks* b)
{
    uint64_t x = a->all | b->all;
    for (int i = 0; i < 4; i++) x |= (a->write[i] & b->any[i]) | (a->any[i] & b->write[i]);
    return x != 0;
}

void sg_sched_add(sg_sched* s, sg_sched_record_fn record, void* user, const void* payload, uint32_t payload_bytes,
                  const char* name, bool profile, const sg_sched_res* res, uint32_t res_count, bool opaque)
{
    if (!s || !record || payload_bytes > SG_SCHED_PAYLOAD) return;
    if (!s->open) {
        /* no batch: as before, record and complete */
        node n = { .record = record, .user = user, .profile = profile };
        if (payload_bytes) memcpy(n.payload, payload, payload_bytes);
        snprintf(n.name, sizeof n.name, "%s", name ? name : "");
        record_node(s, &n);
        sg_cmd_barrier(s->cmd);
        return;
    }
    bool fail = false;
    if (s->count == s->cap) {
        uint32_t cap = s->cap ? s->cap * 2 : 64;
        node* p = realloc(s->nodes, cap * sizeof *p);
        uint32_t* o = realloc(s->order, cap * sizeof *o);
        uint32_t* l = realloc(s->level, cap * sizeof *l);
        marks* m = realloc(s->mark, cap * sizeof *m);
        if (p) s->nodes = p;
        if (o) s->order = o;
        if (l) s->level = l;
        if (m) s->mark = m;
        if (p && o && l && m) s->cap = cap; else fail = true;
    }
    if (!fail && s->res_count + res_count > s->res_cap) {
        uint32_t cap = s->res_cap ? s->res_cap : 256;
        while (cap < s->res_count + res_count) cap *= 2;
        sg_sched_res* p = realloc(s->res, cap * sizeof *p);
        if (p) { s->res = p; s->res_cap = cap; } else fail = true;
    }
    if (!fail && res_count > s->half_cap) {
        sg_sched_res* p = realloc(s->half, res_count * sizeof *p);
        if (p) { s->half = p; s->half_cap = res_count; } else fail = true;
    }
    if (fail) {
        /* out of memory: keep correctness, record everything so far and this node in order */
        sg_sched_flush(s);
        sg_sched_add(s, record, user, payload, payload_bytes, name, profile, res, res_count, opaque);
        s->open = true;
        s->count = 0;
        s->res_count = 0;
        return;
    }
    node* n = &s->nodes[s->count++];
    memset(n, 0, offsetof(node, payload));
    n->record = record;
    n->user = user;
    if (payload_bytes) memcpy(n->payload, payload, payload_bytes);
    snprintf(n->name, sizeof n->name, "%s", name ? name : "");
    n->profile = profile;
    n->opaque = opaque;
    n->res0 = s->res_count;
    n->res_count = res_count;
    if (res_count) memcpy(s->res + s->res_count, res, res_count * sizeof *res);
    sort_res(s->res + n->res0, res_count, s->half);
    mark_res(&s->mark[s->count - 1], s->res + n->res0, res_count);
    s->mark[s->count - 1].all = opaque;
    s->res_count += res_count;
}

static bool overlap(const sg_sched* s, const sg_sched_res* a, const sg_sched_res* b)
{
    if (!((a->flags | b->flags) & SG_ACC_WRITE)) return false;   /* read / read */
    if (a->flags & b->flags & SG_SCHED_ADDS) return false;       /* both only add */
    if (a->kind == SG_SCHED_KIND_SETS) {
        if (a->l1 && b->l1 && a->l1 != b->l1) return false;
        return !a->l2 || !b->l2 || a->l2 == b->l2 || !s->sets || s->sets(s->sets_user, a->l2, b->l2);
    }
    if (!a->l1 || !b->l1) return true;
    if (a->l1 != b->l1) return false;
    return !a->l2 || !b->l2 || a->l2 == b->l2;
}

/* two sorted resource lists: any pair on the same (kind, root) whose parts overlap with a write on either side */
static bool conflict(const sg_sched* s, const node* a, const node* b, sg_sched_res* why_a, sg_sched_res* why_b)
{
    if (a->opaque || b->opaque) { memset(why_a, 0, sizeof *why_a); memset(why_b, 0, sizeof *why_b); return true; }
    const sg_sched_res* x = s->res + a->res0, *xe = x + a->res_count;
    const sg_sched_res* y = s->res + b->res0, *ye = y + b->res_count;
    while (x < xe && y < ye) {
        if (x->kind != y->kind || x->root != y->root) {
            if (x->kind < y->kind || (x->kind == y->kind && x->root < y->root)) x++; else y++;
            continue;
        }
        /* the runs of this (kind, root) on both sides */
        const sg_sched_res* xr = x, *yr = y;
        uint8_t xf = 0, yf = 0;
        while (xr < xe && xr->kind == x->kind && xr->root == x->root) xf |= xr++->flags;
        while (yr < ye && yr->kind == y->kind && yr->root == y->root) yf |= yr++->flags;
        if ((xf | yf) & SG_ACC_WRITE) {
            /* both runs are sorted by l1, and two parts overlap only when they are the same one or either is all (0, at the
               front): each of x is held against y's 0s and against its own l1, not against every other */
            const sg_sched_res* all = y, *same;
            while (all < yr && !all->l1) all++;
            same = all;
            for (const sg_sched_res* p = x; p < xr; p++) {
                if (!((p->flags | yf) & SG_ACC_WRITE)) continue;
                const sg_sched_res* end = p->l1 ? all : yr;
                for (const sg_sched_res* q = y; q < end; q++)
                    if (overlap(s, p, q)) { *why_a = *p; *why_b = *q; return true; }
                if (!p->l1) continue;
                while (same < yr && same->l1 < p->l1) same++;
                for (const sg_sched_res* q = same; q < yr && q->l1 == p->l1; q++)
                    if (overlap(s, p, q)) { *why_a = *p; *why_b = *q; return true; }
            }
        }
        x = xr;
        y = yr;
    }
    return false;
}

void sg_sched_flush(sg_sched* s)
{
    if (!s || !s->open) return;
    s->open = false;
    uint32_t n = s->count;
    if (!n) return;
    uint32_t levels = 0;
    for (uint32_t i = 0; i < n; i++) {
        node* a = &s->nodes[i];
        uint32_t level = 0;
        a->dep = UINT32_MAX;
        if (!g_enabled) level = i;
        else
            for (uint32_t j = i; j-- > 0;) {
                sg_sched_res x, y;
                if (s->level[j] + 1 > level && may_conflict(&s->mark[j], &s->mark[i]) && conflict(s, &s->nodes[j], a, &x, &y)) { level = s->level[j] + 1; a->dep = j; a->dep_a = x; a->dep_b = y; }
            }
        a->level = s->level[i] = level;
        if (level + 1 > levels) levels = level + 1;
    }
    /* counting sort by level, program order inside a level */
    uint32_t k = 0;
    for (uint32_t l = 0; l < levels; l++)
        for (uint32_t i = 0; i < n; i++) if (s->level[i] == l) s->order[k++] = i;
    uint32_t prev = 0;
    for (uint32_t i = 0; i < n; i++) {
        const node* a = &s->nodes[s->order[i]];
        if (i && a->level != prev && s->cmd) {
            bool indirect = announce_always(s);
            for (uint32_t j = i; j < n && !indirect && s->nodes[s->order[j]].level == a->level; j++) indirect = !s->nodes[s->order[j]].direct;
            step_barrier(s->cmd, indirect);
        }
        prev = a->level;
        record_node(s, a);
    }
    if (s->cmd) sg_cmd_barrier(s->cmd);
    s->last_levels = levels;
    if (g_trace) {
        uint64_t h = 1469598103934665603ull;
        for (uint32_t i = 0; i < n; i++) {
            for (const char* c = s->nodes[i].name; *c; c++) h = (h ^ (uint8_t)*c) * 1099511628211ull;
            h = (h ^ s->nodes[i].level) * 1099511628211ull;
        }
        bool seen = false;
        for (uint32_t i = 0; i < s->seen_count; i++) seen |= s->seen[i] == h;
        if (!seen && s->seen_count < 64) {
            s->seen[s->seen_count++] = h;
            sg_context* ctx = sg_game_context(s->game);
            sg_log(ctx, SG_LOG_INFO, "sched: %u dispatches in %u levels:", n, levels);
            for (uint32_t l = 0; l < levels; l++) {
                sg_log(ctx, SG_LOG_INFO, "  [%u]", l);
                for (uint32_t i = 0; i < n; i++) {
                    const node* a = &s->nodes[i];
                    if (a->level != l) continue;
                    sg_str msg = { 0 };
                    sg_str_appendf(&msg, "      %s%s", a->name, a->opaque ? "(opaque)" : "");
                    if (a->dep != UINT32_MAX && g_trace) {
                        char x[128] = "*", y[128] = "*";
                        if (s->namer && !s->nodes[a->dep].opaque && !a->opaque) {
                            s->namer(s->namer_user, &a->dep_a, x, sizeof x);
                            s->namer(s->namer_user, &a->dep_b, y, sizeof y);
                        }
                        sg_str_appendf(&msg, " <- %s (%s%s %s / %s%s %s)", s->nodes[a->dep].name,
                                       a->dep_a.flags & SG_ACC_READ ? "R" : "", a->dep_a.flags & SG_ACC_WRITE ? "W" : "", x,
                                       a->dep_b.flags & SG_ACC_READ ? "R" : "", a->dep_b.flags & SG_ACC_WRITE ? "W" : "", y);
                    }
                    sg_log(ctx, SG_LOG_INFO, "%s", msg.data ? msg.data : "");
                    sg_str_free(&msg);
                }
            }
        }
    }
}

uint32_t sg_sched_levels(const sg_sched* s) { return s ? s->last_levels : 0; }
