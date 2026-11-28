/* autotune.c — per-program choice between the unoptimised and the spirv-opt -O module of a "-O" stage, by the driver's
 * own statistics (VK_KHR_pipeline_executable_properties).
 *
 * Neither module is reliably better: -O cuts Ocean's pixel shader from 2.19 to 1.75 ms but takes PlanetTerrainPatch from
 * 2.93 to 6.84 ms (RTX A4500, island at 720p). So for every "-O" stage compile.c keeps both (the -O one as
 * <key>.alt.spv next to <key>.spv) and registers the pair here; pipeline.c creates the pipeline from both, reads the
 * driver's register count, local memory (spills) and SASS size of the stage that does the work (FS / CS), keeps the
 * cheaper one by sg_autotune_cost and stores the decision in <cache>/autotune/<key>.txt (key: both modules' hashes,
 * driver version and device), so a warm start creates only the winner.
 *
 *   SGPU_O_AUTOTUNE=1           on. OFF by default: keep the old rule (the -O module when it is smaller), create one
 *                               pipeline, never enable the driver statistics. On the RTX A4500 cloud VM (driver 565.90) the
 *                               tuned choices crashed the driver on one of its own threads (nvoglv64.dll+0x119ce5) in most
 *                               windowed ship boardings: tuning off 0 of 5, tuned choices without statistics or tuning
 *                               thread (SGPU_AUTOTUNE_MODE=cached) 4 of 5. Which tuned pipeline does it is not known yet.
 *   SGPU_AUTOTUNE_MODE=background  (default) without a decision, create the old rule's module now and compile the other
 *                               one on a low-priority thread (pipeline.c): a cold start costs what it did without
 *                               autotune; the decision applies from the next launch.
 *   SGPU_AUTOTUNE_MODE=race     create both now and keep the winner in this run (twice the cold driver time).
 *   SGPU_AUTOTUNE_MODE=cached   use the stored decisions only (the old rule without one): never tune, never enable the
 *                               driver statistics (VK_KHR_pipeline_executable_properties) or capture them on a pipeline.
 *   SGPU_AUTOTUNE_FINISH=1      at shutdown, wait for every queued background decision (packaging / export runs).
 *   SGPU_AUTOTUNE_VERIFY=1      do not trust portable decisions made on another driver / GPU; re-tune them.
 * Without the extension the old rule applies too.
 *
 * Decisions are stored twice: <key>.txt (both module hashes + driver version + device: exact) and <portable>.txt (the
 * module hashes only), so a game shipped with its .sgpu/cache decides on any driver without a cold race.
 */
#include "core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

static INIT_ONCE g_once = INIT_ONCE_STATIC_INIT;
static bool      g_on;
static bool      g_trace;
static bool      g_verify;
static int       g_mode = SG_AUTOTUNE_BACKGROUND;

static BOOL CALLBACK init_once(PINIT_ONCE once, PVOID param, PVOID* ctx)
{
    (void)once; (void)param; (void)ctx;
    const char* v = getenv("SGPU_O_AUTOTUNE");
    g_on = v && v[0] == '1';
    const char* t = getenv("SGPU_AUTOTUNE_TRACE");
    g_trace = t && t[0] == '1';
    const char* m = getenv("SGPU_AUTOTUNE_MODE");
    if (m && !strcmp(m, "race")) g_mode = SG_AUTOTUNE_RACE;
    if (m && !strcmp(m, "cached")) g_mode = SG_AUTOTUNE_CACHED;
    const char* vf = getenv("SGPU_AUTOTUNE_VERIFY");
    g_verify = vf && vf[0] == '1';
    return TRUE;
}

bool sg_autotune_on(void)
{
    InitOnceExecuteOnce(&g_once, init_once, NULL, NULL);
    return g_on;
}

int sg_autotune_mode(void) { sg_autotune_on(); return g_mode; }
bool sg_autotune_verify(void) { sg_autotune_on(); return g_verify; }

/* ------------------------------------------------------------------ module pairs (plain -> -O), by content hash */
typedef struct pair { uint64_t plain; uint64_t opt_hash; uint32_t* words; size_t bytes; } pair;
static SRWLOCK g_lock = SRWLOCK_INIT;
static pair*   g_pairs;
static uint32_t g_count, g_cap;

static uint64_t spv_hash(const sg_spirv* s) { return sg_hash64(s->words, s->bytes, 0); }

void sg_autotune_register(const sg_spirv* plain, const sg_spirv* opt)
{
    if (!plain || !plain->words || !opt || !opt->words) return;
    if (plain->bytes == opt->bytes && memcmp(plain->words, opt->words, plain->bytes) == 0) return;
    uint64_t h = spv_hash(plain);
    AcquireSRWLockExclusive(&g_lock);
    for (uint32_t i = 0; i < g_count; i++)
        if (g_pairs[i].plain == h) { ReleaseSRWLockExclusive(&g_lock); return; }
    if (g_count == g_cap) {
        uint32_t cap = g_cap ? g_cap * 2 : 64;
        pair* p = realloc(g_pairs, cap * sizeof *p);
        if (!p) { ReleaseSRWLockExclusive(&g_lock); return; }
        g_pairs = p; g_cap = cap;
    }
    uint32_t* w = malloc(opt->bytes);
    if (w) {
        memcpy(w, opt->words, opt->bytes);
        g_pairs[g_count++] = (pair){ h, spv_hash(opt), w, opt->bytes };
    }
    ReleaseSRWLockExclusive(&g_lock);
}

/* the -O alternative of a module (a view: valid for the process lifetime), false when it has none */
bool sg_autotune_alternate(const sg_spirv* plain, sg_spirv* alt, uint64_t* plain_hash, uint64_t* alt_hash)
{
    if (!plain || !plain->words) return false;
    uint64_t h = spv_hash(plain);
    bool found = false;
    AcquireSRWLockShared(&g_lock);
    for (uint32_t i = 0; i < g_count && !found; i++)
        if (g_pairs[i].plain == h) {
            alt->words = g_pairs[i].words; alt->bytes = g_pairs[i].bytes;
            if (plain_hash) *plain_hash = h;
            if (alt_hash) *alt_hash = g_pairs[i].opt_hash;
            found = true;
        }
    ReleaseSRWLockShared(&g_lock);
    return found;
}

/* ------------------------------------------------------------------ cost model
 * Relative time of the executable that does the work, from the driver's statistics:
 *   cost = SASS instructions x max(1, W / warps) x (1 + 0.003 x local bytes per thread)
 * warps = theoretical warps/SM from the register count (sm_86: 4 x 16384 registers, 12 warps per sub-partition; compute
 * also by whole 64-thread workgroups); W = 24 for fragment shaders, 16 for compute (latency hiding saturates there).
 * Fitted on the island's plain vs -O pairs at 720p (tests/shaderstats/README.md, "Autotune"): -O wins where it removes
 * instructions at equal occupancy (Ocean 2.15 -> 1.69 ms, PlanetTerrainPatch 2.96 -> 2.62, TerrainRadiance.TraceRays
 * 0.96 -> 0.88, BakeGlow 0.136 -> 0.093) and loses where it costs an occupancy step even if it removes a small spill
 * (Prop 96 regs + 64 B spill 0.69 ms vs 124 regs 0.92; PlanetBodiesDraw 168 + 64 B 0.41 vs 239 regs 0.49) or adds one
 * (IslandShip 159 regs 0.23 vs 168 + 48 B 0.27). */
uint32_t sg_autotune_warps(uint32_t regs, uint32_t local_size)
{
    if (!regs) regs = 1;
    uint32_t per_warp = ((regs + 7u) / 8u) * 8u * 32u;
    if (!local_size) {
        uint32_t w = 16384u / per_warp;
        return 4u * (w > 12u ? 12u : w);
    }
    uint32_t wg = (local_size + 31u) / 32u;
    uint32_t blocks = 65536u / (wg * per_warp);
    if (blocks > 16u) blocks = 16u;
    if (blocks * wg > 48u) blocks = 48u / wg;
    return blocks * wg;
}

double sg_autotune_cost(const sg_autotune_stats* s)
{
    double instr = s->binary_bytes / 16.0;
    double warps = (double)(s->warps ? s->warps : 1u);
    double saturate = s->compute ? 16.0 : 24.0;
    double occupancy = warps >= saturate ? 1.0 : saturate / warps;
    return instr * occupancy * (1.0 + 0.003 * (double)s->local_bytes);
}

/* ------------------------------------------------------------------ decisions */
static void decision_path(sg_context* ctx, uint64_t key, char* out, size_t cap)
{
    char dir[1100], name[64];
    sg_path_join(dir, sizeof dir, ctx->cache_dir, "autotune");
    snprintf(name, sizeof name, "%016llx.txt", (unsigned long long)key);
    sg_path_join(out, cap, dir, name);
}

uint64_t sg_autotune_key(sg_context* ctx, const uint64_t* hashes, uint32_t count)
{
    uint64_t k = sg_hash64("sgpu-autotune-1", 15, 0);
    k = sg_hash64(hashes, count * sizeof *hashes, k);
    uint32_t dev[3] = { ctx->props.driverVersion, ctx->props.deviceID, ctx->props.vendorID };
    return sg_hash64(dev, sizeof dev, k);
}

uint64_t sg_autotune_portable_key(const uint64_t* hashes, uint32_t count)
{
    uint64_t k = sg_hash64("sgpu-autotune-portable-1", 24, 0);
    return sg_hash64(hashes, count * sizeof *hashes, k);
}

/* 1 = use the -O module, 0 = the plain one, -1 = unknown (race both) */
int sg_autotune_decision(sg_context* ctx, uint64_t key)
{
    if (!ctx->cache_dir[0] || !key) return -1;
    char path[1200];
    decision_path(ctx, key, path, sizeof path);
    size_t n = 0;
    char* text = sg_read_file(path, &n);
    if (!text) return -1;
    int d = n >= 1 ? (text[0] == 'O' ? 1 : text[0] == 'p' ? 0 : -1) : -1;
    free(text);
    return d;
}

void sg_autotune_store(sg_context* ctx, uint64_t key, uint64_t portable, bool use_opt, const char* label,
                       const sg_autotune_stats* plain, const sg_autotune_stats* opt)
{
    double cp = sg_autotune_cost(plain), co = sg_autotune_cost(opt);
    if (g_trace || getenv("SGPU_COMPILE_TRACE"))
        fprintf(stderr, "[autotune] %s: plain %ur %uw %uB %u instr (cost %.0f) vs -O %ur %uw %uB %u instr (cost %.0f) -> %s\n",
                label, plain->regs, plain->warps, plain->local_bytes, plain->binary_bytes / 16u, cp,
                opt->regs, opt->warps, opt->local_bytes, opt->binary_bytes / 16u, co, use_opt ? "-O" : "plain");
    if (!ctx->cache_dir[0]) return;
    char path[1200], dir[1100];
    decision_path(ctx, key, path, sizeof path);
    sg_path_dir(path, dir, sizeof dir);
    sg_mkdirs(dir);
    char text[512];
    int n = snprintf(text, sizeof text, "%s\n%s\nplain regs=%u warps=%u local=%u binary=%u cost=%.0f\n-O regs=%u warps=%u local=%u binary=%u cost=%.0f\n",
                     use_opt ? "O" : "plain", label, plain->regs, plain->warps, plain->local_bytes, plain->binary_bytes, cp,
                     opt->regs, opt->warps, opt->local_bytes, opt->binary_bytes, co);
    (void)sg_write_file_atomic(path, text, (size_t)n);
    if (portable) {
        decision_path(ctx, portable, path, sizeof path);
        (void)sg_write_file_atomic(path, text, (size_t)n);
    }
}

/* the statistics of the executable that does a pipeline's work: FS for graphics (VS when there is none), CS */
bool sg_autotune_read(sg_context* ctx, VkPipeline pipeline, bool graphics, uint32_t local_size, sg_autotune_stats* out)
{
    memset(out, 0, sizeof *out);
    VkPipelineInfoKHR pi = { .sType = VK_STRUCTURE_TYPE_PIPELINE_INFO_KHR, .pipeline = pipeline };
    uint32_t ne = 0;
    if (vkGetPipelineExecutablePropertiesKHR(ctx->device, &pi, &ne, NULL) != VK_SUCCESS || !ne) return false;
    VkPipelineExecutablePropertiesKHR props[8];
    if (ne > 8) ne = 8;
    for (uint32_t i = 0; i < ne; i++) props[i] = (VkPipelineExecutablePropertiesKHR){ .sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_PROPERTIES_KHR };
    vkGetPipelineExecutablePropertiesKHR(ctx->device, &pi, &ne, props);
    uint32_t pick = 0;
    VkShaderStageFlags want = graphics ? VK_SHADER_STAGE_FRAGMENT_BIT : VK_SHADER_STAGE_COMPUTE_BIT;
    for (uint32_t i = 0; i < ne; i++) if (props[i].stages & want) { pick = i; break; }
    VkPipelineExecutableInfoKHR ei = { .sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_INFO_KHR, .pipeline = pipeline, .executableIndex = pick };
    uint32_t ns = 0;
    vkGetPipelineExecutableStatisticsKHR(ctx->device, &ei, &ns, NULL);
    VkPipelineExecutableStatisticKHR st[32];
    if (ns > 32) ns = 32;
    for (uint32_t i = 0; i < ns; i++) st[i] = (VkPipelineExecutableStatisticKHR){ .sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_STATISTIC_KHR };
    if (ns) vkGetPipelineExecutableStatisticsKHR(ctx->device, &ei, &ns, st);
    for (uint32_t i = 0; i < ns; i++) {
        uint64_t v = st[i].format == VK_PIPELINE_EXECUTABLE_STATISTIC_FORMAT_FLOAT64_KHR ? (uint64_t)st[i].value.f64 : st[i].value.u64;
        if (!strcmp(st[i].name, "Register Count")) out->regs = (uint32_t)v;
        else if (!strcmp(st[i].name, "Binary Size")) out->binary_bytes = (uint32_t)v;
        else if (!strcmp(st[i].name, "Local Memory Size")) out->local_bytes = (uint32_t)(v & 0xffffffffu);   /* high word: garbage */
        else if (!strcmp(st[i].name, "Stack Size")) out->stack_bytes = (uint32_t)v;
    }
    out->compute = !graphics;
    out->warps = sg_autotune_warps(out->regs, graphics ? 0u : (local_size ? local_size : 64u));
    return out->regs != 0;
}
