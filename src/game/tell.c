/* tell.c: what a log has to say when somebody writes "it is slow" (docs: src/game/perf.c has the numbers, frame.c the parts).
 *
 * Every half minute one short block: pictures a second with the slowest of a hundred, what the card and the processor worked and what the processor
 * waited, the steps of the game that were dropped, the card's memory, where one is, what is still being built. A picture of more than a tenth of a
 * second is told at once, with what was being built just then; a change of the settings with the pictures before it and ten seconds after.
 * The block is written only where it helps: on a card without ray tracing, or while there are fewer than 45 pictures a second, and once at the
 * beginning. From the first slow half minute on the parts are measured as well (g->parts). SGPU_TELL=1: always, 0: never.
 * It stays in the player's own log; nothing is sent. */
#include "game/game_internal.h"
#include "game/module.h"
#include "core/gpu.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define EVERY_S 30.0
#define MOST 8192u

static struct {
    bool ready, never, always;
    double since, slow_at;
    uint32_t n, blocks, slow;
    float whole[MOST];
    double gpu, cpu, wait;
    uint32_t gpus;
    uint64_t dropped, tick;
    char where[300];
    /* a change of the settings */
    char changed[160];
    double changed_at, before;
} T;

static int longer(const void* a, const void* b) { const float x = *(const float*)a, y = *(const float*)b; return x < y ? 1 : x > y ? -1 : 0; }

SG_API void sg_game_tell_where(sg_game* g, const char* text) { (void)g; snprintf(T.where, sizeof T.where, "%s", text ? text : ""); }

/* pictures a second over the last so many seconds */
static double lately(double seconds)
{
    double sum = 0;
    uint32_t k = 0;
    for (uint32_t i = T.n; i-- > 0 && sum < seconds * 1000.0; k++) sum += T.whole[i];
    return sum > 0 ? k * 1000.0 / sum : 0;
}

SG_API void sg_game_tell_change(sg_game* g, const char* what)
{
    if (!g || T.never) return;
    snprintf(T.changed, sizeof T.changed, "%s", what ? what : "");
    T.before = lately(10.0);
    T.changed_at = sg_time_seconds();
}

static void block(sg_game* g, double now)
{
    static float sorted[MOST];
    double sum = 0;
    for (uint32_t i = 0; i < T.n; i++) sum += T.whole[i];
    const double rate = sum > 0 ? T.n * 1000.0 / sum : 0;
    const bool slow = rate < 45.0 || !g->ctx->core->ray_query;
    if (!T.always && T.blocks && !slow) return;
    memcpy(sorted, T.whole, T.n * sizeof *sorted);
    qsort(sorted, T.n, sizeof *sorted, longer);
    const uint32_t few = T.n / 100 + 1;
    double worst = 0;
    for (uint32_t i = 0; i < few && i < T.n; i++) worst += sorted[i];
    worst /= few;
    uint64_t used = 0, own = 0;
    const bool mem = sg_mem_card(g->ctx, &used, &own);
    char built[300] = "";
    const uint32_t left = sg_components_to_build(g, built, sizeof built);
    sg_log(g->ctx, SG_LOG_INFO, "speed: %.1f pictures a second, the slowest of a hundred %.0f ms (%.1f a second); the card %.1f ms, the processor %.1f ms and %.1f ms waiting; %llu of %llu steps dropped; %llu of %llu MB on the card%s",
           rate, worst, worst > 0 ? 1000.0 / worst : 0, T.gpus ? T.gpu / T.gpus : 0, T.cpu / T.n, T.wait / T.n, (unsigned long long)(g->ticks_dropped - T.dropped),
           (unsigned long long)(g->ticks_dropped - T.dropped + g->tick - T.tick), (unsigned long long)(used >> 20), (unsigned long long)(own >> 20), mem ? "" : " (not known)");
    if (T.where[0]) sg_log(g->ctx, SG_LOG_INFO, "speed: there: %s", T.where);
    if (left) sg_log(g->ctx, SG_LOG_INFO, "speed: %u programs still to build, now: %s", left, built);
    if (slow && !g->parts) { g->parts = true; sg_game_parts_ask(g); }
    T.blocks++;
    (void)now;
}

/* at the start of a picture, after sg_perf_frame: about the one that has just ended */
void sg_tell_frame(sg_game* g)
{
    if (!T.ready) {
        const char* e = getenv("SGPU_TELL");
        T.ready = true;
        T.never = e && e[0] == '0';
        T.always = e && e[0] == '1';
        T.since = sg_time_seconds();
    }
    if (T.never) return;
    float whole, gpu, cpu, wait;
    if (!sg_perf_ended(g, &whole, &gpu, &cpu, &wait)) return;
    const double now = sg_time_seconds();
    if (T.n < MOST) T.whole[T.n++] = whole;
    if (gpu > 0) { T.gpu += gpu; T.gpus++; }
    T.cpu += cpu; T.wait += wait;
    if (whole > 100.0f && g->frame > 60) {
        T.slow++;
        if (now - T.slow_at > 5.0) {
            char built[300] = "";
            const uint32_t left = sg_components_to_build(g, built, sizeof built);
            sg_log(g->ctx, SG_LOG_INFO, "speed: a picture of %.0f ms (the processor %.0f, waiting %.0f; %u such since the last time)%s%s", whole, cpu, wait, T.slow, left ? ", being built: " : "", built);
            T.slow_at = now;
            T.slow = 0;
        }
    }
    if (T.changed[0] && now - T.changed_at >= 10.0) {
        sg_log(g->ctx, SG_LOG_INFO, "speed: %s: %.1f pictures a second before, %.1f after ten seconds", T.changed, T.before, lately(8.0));
        T.changed[0] = 0;
    }
    if (now - T.since >= EVERY_S || T.n == MOST) {
        if (T.n) block(g, now);
        T.since = now;
        T.n = T.gpus = 0;
        T.gpu = T.cpu = T.wait = 0;
        T.dropped = g->ticks_dropped;
        T.tick = g->tick;
    }
}
