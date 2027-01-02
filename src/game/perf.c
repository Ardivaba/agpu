/*
 * perf.c: what a frame costs, for a page of the game itself (GPU#: Perf, shaders/components/sgpu_perf.glsl).
 *
 * Always kept, for next to nothing: the last SG_PERF_RING frames, each with how long it was, what the GPU and the CPU
 * worked in it and how long the CPU waited (for the GPU, the display, its turn: sg_waited). Only while a game asks for it
 * (Perf.Watch( 2 )): the frame's parts, taken by the profiler's scopes (sg_game_profile_begin) of every tenth frame, each
 * scope without what lies inside it, so that they add up; the dearest SG_PERF_PARTS - 1 by name and the rest together,
 * anew every half second. A frame with scopes in it is a little slower than the others: it is marked.
 */
#include "game/game_internal.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define EVERY 10u        /* one frame in so many is measured part by part */
#define HOLD  0.5        /* seconds between two lists */
#define LEAST 4u         /* measured frames in a list: at 22 frames a second half of one has a single one, and its mean and its longest were the same */

typedef struct part { char name[96]; double sum, max, now; } part;
typedef struct frame { float whole, gpu, cpu, wait; uint32_t parts; } frame;

struct sg_perf {
    uint32_t watch;            /* 0 off, 1 the frames, 2 the parts too */
    uint64_t frames;           /* how many there were */
    frame    ring[SG_PERF_RING];
    double   last, waited;
    part*    parts;            /* SG_PROFILE_CAP of them, while they are being gathered */
    uint32_t count, taken;     /* parts so far, measured frames so far */
    double   since;
    /* the list as the game sees it */
    uint32_t shown, all, serial;
    float    total;
    struct { char name[SG_PERF_NAME * 4]; float ms, max; } list[SG_PERF_PARTS];
};

static struct sg_perf* perf_of(sg_game* g)
{
    if (!g->perf) g->perf = calloc(1, sizeof *g->perf);
    return g->perf;
}

void sg_perf_free(sg_game* g)
{
    if (g->perf) free(g->perf->parts);
    free(g->perf);
    g->perf = NULL;
}

void sg_perf_watch(sg_game* g, uint32_t what)
{
    struct sg_perf* p = perf_of(g);
    if (!p) return;
    p->watch = what > 2 ? 2 : what;
    if (p->watch < 2) { p->count = p->taken = p->shown = p->all = 0; p->total = 0; p->since = 0; }
}

/* at the start of a frame's recording. True: this one is to be measured part by part */
bool sg_perf_frame(sg_game* g)
{
    struct sg_perf* p = perf_of(g);
    if (!p) return false;
    double now = sg_time_seconds(), waited = sg_waited();
    if (p->last > 0) {
        frame* f = &p->ring[p->frames % SG_PERF_RING];   /* the frame that has just ended (its GPU time comes later) */
        double whole = now - p->last, wait = waited - p->waited;
        if (wait > whole) wait = whole;
        f->whole = (float)(whole * 1000.0);
        f->wait = (float)(wait * 1000.0);
        f->cpu = (float)((whole - wait) * 1000.0);
        p->frames++;
    }
    p->last = now;
    p->waited = waited;
    frame* next = &p->ring[p->frames % SG_PERF_RING];
    memset(next, 0, sizeof *next);
    bool parts = p->watch == 2 && g->can_profile && p->frames % EVERY == 0;
    next->parts = parts ? 1u : 0u;
    return parts;
}

bool sg_perf_ended(sg_game* g, float* whole, float* gpu, float* cpu, float* wait)
{
    struct sg_perf* p = g->perf;
    if (!p || p->frames < 6) return false;
    const frame* f = &p->ring[(p->frames - 1) % SG_PERF_RING];
    *whole = f->whole; *cpu = f->cpu; *wait = f->wait;
    *gpu = p->ring[(p->frames - 5) % SG_PERF_RING].gpu;
    return true;
}

/* the number of the frame being recorded now, for sg_perf_gpu */
uint64_t sg_perf_index(sg_game* g) { return g->perf ? g->perf->frames : 0; }

void sg_perf_gpu(sg_game* g, uint64_t index, double ms)
{
    struct sg_perf* p = g->perf;
    if (p && index <= p->frames && p->frames - index < SG_PERF_RING) p->ring[index % SG_PERF_RING].gpu = (float)ms;
}

/* one scope of a measured frame, without what lies inside it */
void sg_perf_part(sg_game* g, const char* name, double self_ms)
{
    struct sg_perf* p = g->perf;
    if (!p || p->watch < 2) return;
    if (!p->parts) p->parts = calloc(SG_PROFILE_CAP, sizeof *p->parts);
    if (!p->parts) return;
    uint32_t k = 0;
    while (k < p->count && strcmp(p->parts[k].name, name)) k++;
    if (k == SG_PROFILE_CAP) return;
    if (k == p->count) { memset(&p->parts[k], 0, sizeof p->parts[k]); snprintf(p->parts[k].name, sizeof p->parts[k].name, "%s", name); p->count++; }
    p->parts[k].now += self_ms;
}

static int dearer(const void* a, const void* b)
{
    double x = ((const part*)a)->sum, y = ((const part*)b)->sum;
    return x < y ? 1 : x > y ? -1 : strcmp(((const part*)a)->name, ((const part*)b)->name);
}

/* the scopes of a measured frame are all in; whole: what the GPU worked in it */
void sg_perf_parts_done(sg_game* g, double whole_ms)
{
    struct sg_perf* p = g->perf;
    if (!p || p->watch < 2) return;
    double inside = 0;
    for (uint32_t k = 0; k < p->count; k++) inside += p->parts[k].now;
    if (whole_ms > inside) sg_perf_part(g, "frame", whole_ms - inside);   /* what no scope has: so the list adds up to the frame */
    if (!p->parts) return;
    for (uint32_t k = 0; k < p->count; k++) {
        part* q = &p->parts[k];
        q->sum += q->now;
        if (q->now > q->max) q->max = q->now;
        q->now = 0;
    }
    p->taken++;
    double now = sg_time_seconds();
    if (p->since <= 0) p->since = now;
    if ((now - p->since < HOLD || p->taken < LEAST) && p->serial) return;
    qsort(p->parts, p->count, sizeof *p->parts, dearer);
    memset(p->list, 0, sizeof p->list);
    p->all = p->count;
    p->shown = p->count < SG_PERF_PARTS ? p->count : SG_PERF_PARTS;
    p->total = 0;
    for (uint32_t k = 0; k < p->count; k++) {
        const part* q = &p->parts[k];
        float ms = (float)(q->sum / p->taken);
        p->total += ms;
        if (p->count > SG_PERF_PARTS && k >= SG_PERF_PARTS - 1) {   /* the rest, together */
            p->list[SG_PERF_PARTS - 1].ms += ms;
            if ((float)q->max > p->list[SG_PERF_PARTS - 1].max) p->list[SG_PERF_PARTS - 1].max = (float)q->max;
            continue;
        }
        snprintf(p->list[k].name, sizeof p->list[k].name, "%s", q->name);
        p->list[k].ms = ms;
        p->list[k].max = (float)q->max;
    }
    p->serial++;
    p->count = p->taken = 0;
    p->since = now;
}

/* what the shaders read (sgpu_perf.glsl keeps in step): SG_PERF_WORDS words. Returns how many of them are of use now */
uint32_t sg_perf_fill(sg_game* g, uint32_t* w)
{
    struct sg_perf* p = g->perf;
    memset(w, 0, SG_PERF_WORDS * 4u);
    if (!p || !p->watch) return SG_PERF_HEADER;
    w[0] = p->watch;
    w[1] = (uint32_t)p->frames;
    w[2] = p->frames < SG_PERF_RING - 4u ? (uint32_t)p->frames : SG_PERF_RING - 4u;   /* so many are there */
    w[3] = p->shown;
    w[4] = p->all;
    memcpy(&w[5], &p->total, 4);
    w[6] = p->serial;
    float net[4] = { 0 };
    sg_net_perf(g, net);
    memcpy(&w[8], net, sizeof net);
    for (uint32_t i = 0; i < SG_PERF_RING; i++) memcpy(w + SG_PERF_HEADER + i * SG_PERF_FRAME, &p->ring[i], SG_PERF_FRAME * 4u);
    for (uint32_t i = 0; i < SG_PERF_PARTS; i++) {
        uint32_t* r = w + SG_PERF_HEADER + SG_PERF_RING * SG_PERF_FRAME + i * SG_PERF_PART;
        size_t len = strnlen(p->list[i].name, sizeof p->list[i].name);
        r[0] = (uint32_t)len;
        memcpy(&r[1], &p->list[i].ms, 4);
        memcpy(&r[2], &p->list[i].max, 4);
        memcpy(&r[4], p->list[i].name, len);
    }
    return SG_PERF_WORDS;
}
