/* context.c — errors, logging, Vulkan instance/device, timeline submission, sg_context_* API. */
#if defined(__APPLE__)
#include <TargetConditionals.h>
#endif
#include "core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

/* ------------------------------------------------------------------ errors */

static _Thread_local char g_last_error[4096];

SG_API const char* sg_last_error(void) { return g_last_error; }
SG_API uint32_t sg_api_version(void) { return SG_API_VERSION; }
SG_API void sg_free(void* p) { free(p); }

sg_result sg_failv(sg_result code, const char* fmt, va_list ap)
{
    vsnprintf(g_last_error, sizeof g_last_error, fmt, ap);
    return code;
}

sg_result sg_fail(sg_result code, const char* fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    sg_failv(code, fmt, ap);
    va_end(ap);
    return code;
}

/* ------------------------------------------------------------------ logging */

void sg_logv(sg_context* ctx, int level, const char* fmt, va_list ap)
{
    char buf[8192];
    vsnprintf(buf, sizeof buf, fmt, ap);
    if (ctx && ctx->log) {
        ctx->log(ctx->log_user, level, buf);
        return;
    }
    static const char* names[] = { "debug", "info", "warn", "error" };
    if (level < SG_LOG_DEBUG || level > SG_LOG_ERROR) level = SG_LOG_INFO;
    if (level == SG_LOG_DEBUG) return;
    fprintf(stderr, "[sgpu %s] %s\n", names[level], buf);
    fflush(stderr);
    OutputDebugStringA(buf);
    OutputDebugStringA("\n");
}

void sg_log(sg_context* ctx, int level, const char* fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    sg_logv(ctx, level, fmt, ap);
    va_end(ap);
}

/* ------------------------------------------------------------------ debug messenger */

static VKAPI_ATTR VkBool32 VKAPI_CALL debug_callback(VkDebugUtilsMessageSeverityFlagBitsEXT severity,
                                                     VkDebugUtilsMessageTypeFlagsEXT types,
                                                     const VkDebugUtilsMessengerCallbackDataEXT* data, void* user)
{
    sg_context* ctx = user;
    /* MoltenVK (1.4.2, MVKPipeline.mm addFragmentOutputToPipeline) warns for every attachment whose format can't blend,
       whether or not blendEnable is set. The runtime never enables blending on one (pipeline.c format_blends: integer
       targets such as the scene's R32G32_UINT entity ids), so this one says nothing: dropped. */
    if (severity & VK_DEBUG_UTILS_MESSAGE_SEVERITY_WARNING_BIT_EXT && data && data->pMessage &&
        strstr(data->pMessage, "Blending is enabled for attachment with format") && strstr(data->pMessage, "which does not support it"))
        return VK_FALSE;
    int level = SG_LOG_DEBUG;
    if (severity & VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT) level = SG_LOG_ERROR;
    else if (severity & VK_DEBUG_UTILS_MESSAGE_SEVERITY_WARNING_BIT_EXT) level = SG_LOG_WARN;
    else if (severity & VK_DEBUG_UTILS_MESSAGE_SEVERITY_INFO_BIT_EXT) level = SG_LOG_DEBUG;
    /* The loader complains about whatever is wrong on this PC, such as the entry of a removed overlay whose file is gone: worth
       a line, but no mistake of ours, and nothing a test should fail for. */
    if (level == SG_LOG_ERROR && !(types & VK_DEBUG_UTILS_MESSAGE_TYPE_VALIDATION_BIT_EXT) && data &&
        ((data->pMessageIdName && strcmp(data->pMessageIdName, "Loader Message") == 0) || (data->pMessage && strncmp(data->pMessage, "loader_", 7) == 0)))
        level = SG_LOG_WARN;
    if (level == SG_LOG_ERROR && ctx->core) ctx->core->validation_errors++;
    sg_log(ctx, level, "vulkan%s: %s", (types & VK_DEBUG_UTILS_MESSAGE_TYPE_VALIDATION_BIT_EXT) ? " validation" : "",
           data && data->pMessage ? data->pMessage : "(null)");
    return VK_FALSE;
}

/* ------------------------------------------------------------------ device selection */

static bool has_extension(const VkExtensionProperties* exts, uint32_t count, const char* name)
{
    for (uint32_t i = 0; i < count; i++)
        if (strcmp(exts[i].extensionName, name) == 0) return true;
    return false;
}
typedef struct ext_list { const VkExtensionProperties* exts; uint32_t count; } ext_list;
static bool ext_there(const char* name, void* list) { const ext_list* l = list; return has_extension(l->exts, l->count, name); }

typedef struct candidate {
    VkPhysicalDevice dev;
    VkPhysicalDeviceProperties props;
    uint32_t family;
    int score;
} candidate;

/* The Vulkan version the runtime drives devices at: 1.3, or 1.2 for SGPU_VULKAN_API=1.2 (a phone's older driver on a
   desktop: tests). Devices below 1.2 are not taken (dynamic rendering and synchronization2 came after their drivers). */
static uint32_t forced_api(void)
{
    const char* e = getenv("SGPU_VULKAN_API");
    return e && !strcmp(e, "1.2") ? VK_API_VERSION_1_2 : VK_API_VERSION_1_3;
}
static uint32_t device_api(const sg_context* ctx)
{
    uint32_t a = ctx->props.apiVersion, f = forced_api();
    a = VK_MAKE_API_VERSION(0, VK_API_VERSION_MAJOR(a), VK_API_VERSION_MINOR(a), 0);
    return a < f ? a : f;
}

static bool evaluate_device(VkPhysicalDevice dev, candidate* out, bool need_swapchain)
{
    VkPhysicalDeviceProperties props;
    vkGetPhysicalDeviceProperties(dev, &props);
    if (props.apiVersion < VK_API_VERSION_1_2) return false;

    uint32_t n = 0;
    vkEnumerateDeviceExtensionProperties(dev, NULL, &n, NULL);
    VkExtensionProperties* exts = calloc(n ? n : 1, sizeof *exts);
    vkEnumerateDeviceExtensionProperties(dev, NULL, &n, exts);
    /* push descriptors: optional (pipeline.c binds transient descriptor sets without them: macOS, many Android GPUs) */
    bool ok = !need_swapchain || has_extension(exts, n, VK_KHR_SWAPCHAIN_EXTENSION_NAME);
    free(exts);
    if (!ok) return false;

    uint32_t qn = 0;
    vkGetPhysicalDeviceQueueFamilyProperties(dev, &qn, NULL);
    VkQueueFamilyProperties* q = calloc(qn ? qn : 1, sizeof *q);
    vkGetPhysicalDeviceQueueFamilyProperties(dev, &qn, q);
    uint32_t family = UINT32_MAX;
    for (uint32_t i = 0; i < qn; i++) {
        VkQueueFlags need = VK_QUEUE_GRAPHICS_BIT | VK_QUEUE_COMPUTE_BIT;
        if ((q[i].queueFlags & need) == need) { family = i; break; }
    }
    uint32_t ts_bits = family != UINT32_MAX ? q[family].timestampValidBits : 0;
    free(q);
    if (family == UINT32_MAX) return false;
    (void)ts_bits;

    out->dev = dev;
    out->props = props;
    out->family = family;
    out->score = props.deviceType == VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU ? 1000
               : props.deviceType == VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU ? 500 : 10;
    return true;
}

/* ------------------------------------------------------------------ context */

/* ------------------------------------------------------------------ pipeline cache persistence
 * A big game's driver cache is hundreds of MB (the island's pipelines.bin: 590 MB), and a snapshot of it
 * (vkGetPipelineCacheData twice, then an atomic write) takes a second or more. It used to run on whichever thread had
 * just created a pipeline, under one lock every pipeline creation took: the background -O tuning thread
 * (THREAD_PRIORITY_LOWEST) checkpointed after each decision, starved inside the snapshot on a busy machine, and the
 * render thread, creating an on-demand pipeline (the F8 geometry debug view, components.Copy), waited on that lock: the
 * game froze for minutes with every thread waiting (2026-11-05). Now a checkpoint never blocks and never snapshots on
 * the calling thread: it marks the cache dirty and wakes one saver thread (normal priority; it holds nothing a pipeline
 * creation waits for). The saver snapshots at most every max(2 s, 20 x the last snapshot's time), so a 1 s snapshot
 * costs under 5 % of one core and stops competing with a cold start. force asks for the next snapshot now
 * (load / reload) without waiting for it; sg_context_destroy stops the saver and saves what is left synchronously.
 * Caches the tuning thread filled (sg_pipeline_cache_adopt) are merged in by the saver too, so that thread never
 * touches the shared cache. */
typedef struct sg_pipeline_cache_state {
    SRWLOCK lock;
    CONDITION_VARIABLE cv;
    HANDLE thread;
    bool stop, urgent, warned;
    uint64_t dirty, saved;           /* generations: marked dirty / covered by the last good snapshot */
    double last_save, interval;
    VkPipelineCache* merge;          /* adopted caches the saver hasn't taken yet */
    uint32_t merge_count, merge_cap;
    /* Adopted caches the saver holds (only the saver touches these, then shutdown once it has stopped). They are never
       merged INTO the live shared cache while the game runs: vkMergePipelineCaches needs its destination externally
       synchronized, and other threads create pipelines into the shared cache at any time (merging into it from the saver
       crashed the driver's own threads when entering the ship, 2026-11-05). A snapshot merges shared + held into a
       temporary cache the saver owns instead (sources need no synchronization); shutdown folds them in for good. */
    VkPipelineCache* held;
    uint32_t held_count, held_cap;
    /* Readers of the live shared cache vs the threads creating pipelines into it. Every creation into the shared cache
       holds use shared (sg_pipeline_cache_enter); a snapshot reads the live cache (it is a merge source, then
       vkGetPipelineCacheData) only while holding it exclusively. The NVIDIA driver crashed on its own worker threads
       (nvoglv64.dll+0x119ce5, five launches on 2026-11-05) when a ~600 MB snapshot read the cache during the
       cold-start compiles. The saver only ever TRIES the exclusive lock, so it never queues ahead of a creation (no
       render-thread stall, no deadlock with a creation waiting on its race thread): while pipelines are being compiled
       the snapshot just waits for a quiet moment. */
    SRWLOCK use;
} sg_pipeline_cache_state;

static void load_pipeline_cache(sg_context* ctx)
{
    sg_core_state* core = ctx->core;
    VkPipelineCacheCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO };
    size_t size = 0;
    char* data = NULL;
    if (ctx->cache_dir[0]) {
        /* where modules are rewritten on their way to the driver (the iOS simulator: pipeline.c, base_emu.c), the driver's
           cache holds what the rewrites made: its own file, renamed when they change, so an older build's entries (MSL
           that no longer compiles) are never loaded back */
        const bool rewritten = core->split_image_set || core->emulate_base || core->trim_layouts;
        snprintf(core->pipeline_cache_path, sizeof core->pipeline_cache_path, "%s/%s", ctx->cache_dir, rewritten ? "pipelines-rw2.bin" : "pipelines.bin");
        core->pipeline_cache_state = calloc(1, sizeof *core->pipeline_cache_state);
        if (core->pipeline_cache_state) {
            InitializeSRWLock(&core->pipeline_cache_state->lock);
            InitializeConditionVariable(&core->pipeline_cache_state->cv);
            InitializeSRWLock(&core->pipeline_cache_state->use);
            core->pipeline_cache_state->interval = 2.0;
        }
        else sg_log(ctx, SG_LOG_WARN, "pipeline cache: cannot allocate checkpoint state; persistence disabled");
        data = sg_read_file(core->pipeline_cache_path, &size);
        /* only use it if it was made by this device and driver */
        if (data && size >= sizeof(VkPipelineCacheHeaderVersionOne)) {
            const uint32_t* h = (const uint32_t*)data;
            if (h[0] == sizeof(VkPipelineCacheHeaderVersionOne) && h[1] == VK_PIPELINE_CACHE_HEADER_VERSION_ONE &&
                h[2] == ctx->props.vendorID && h[3] == ctx->props.deviceID &&
                memcmp(data + 16, ctx->props.pipelineCacheUUID, VK_UUID_SIZE) == 0) {
                ci.initialDataSize = size;
                ci.pInitialData = data;
            }
        }
    }
    if (vkCreatePipelineCache(ctx->device, &ci, NULL, &core->pipeline_cache) != VK_SUCCESS) {
        ci.initialDataSize = 0;
        ci.pInitialData = NULL;
        vkCreatePipelineCache(ctx->device, &ci, NULL, &core->pipeline_cache);
    }
    free(data);
}

/* A shipped game on Windows has no folder for the driver's cache: the driver keeps its own, and that serves. An old AMD card's hardly does (an RX 580, 2 January 2027: its second start was as slow as the
   first, after a crash in the middle), so there this program keeps one, and writes it while the programs are still being built. file: UTF-8. Before the game is loaded. */
SG_API void sg_programs_store(sg_context* ctx, const char* file)
{
    sg_core_state* core = ctx ? ctx->core : NULL;
    const char* e = getenv("SGPU_STORE");      /* (1: on any card, 0: on none) */
    if (!core || !file || !file[0] || core->pipeline_cache_path[0] || !core->pipeline_cache) return;
    if (e && e[0] ? e[0] == '0' : ctx->props.vendorID != 0x1002u || core->ray_query) return;
    sg_pipeline_cache_state* state = calloc(1, sizeof *state);
    if (!state) return;
    InitializeSRWLock(&state->lock);
    InitializeConditionVariable(&state->cv);
    InitializeSRWLock(&state->use);
    state->interval = 20.0;
    state->last_save = sg_time_seconds();
    size_t size = 0;
    char* data = sg_read_file(file, &size);
    bool good = false;
    if (data && size >= sizeof(VkPipelineCacheHeaderVersionOne)) {
        const uint32_t* h = (const uint32_t*)data;
        good = h[0] == sizeof(VkPipelineCacheHeaderVersionOne) && h[1] == VK_PIPELINE_CACHE_HEADER_VERSION_ONE && h[2] == ctx->props.vendorID && h[3] == ctx->props.deviceID &&
               memcmp(data + 16, ctx->props.pipelineCacheUUID, VK_UUID_SIZE) == 0;
    }
    if (good) {
        VkPipelineCacheCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO, .initialDataSize = size, .pInitialData = data };
        VkPipelineCache kept = VK_NULL_HANDLE;
        if (vkCreatePipelineCache(ctx->device, &ci, NULL, &kept) == VK_SUCCESS) {      /* (nothing has been built into the other yet but the few of the window's own) */
            vkDestroyPipelineCache(ctx->device, core->pipeline_cache, NULL);
            core->pipeline_cache = kept;
        }
    }
    free(data);
    snprintf(core->pipeline_cache_path, sizeof core->pipeline_cache_path, "%s", file);
    core->pipeline_cache_state = state;
    core->store_while_building = true;
    sg_log(ctx, SG_LOG_INFO, "programs: what is built is kept (%s, %zu MB found)", good ? "this card's" : size ? "another card's or driver's: begun anew" : "nothing yet", good ? size >> 20 : (size_t)0);
}

/* one snapshot of the shared cache to disk; true when a complete one was written */
static bool pipeline_cache_snapshot(sg_context* ctx, const VkPipelineCache* held, uint32_t held_count, size_t* bytes, bool wait)
{
    sg_core_state* core = ctx->core;
    sg_pipeline_cache_state* state = core->pipeline_cache_state;
    bool saved = false;
    *bytes = 0;
    /* No pipeline may be created into the live cache while it is read (see sg_pipeline_cache_state.use). The saver only
       tries: a quiet moment comes as soon as the cold-start compiles finish; give up for now after 2 s of trying. */
    const bool beside = core->store_while_building && !wait;      /* (Vulkan allows reading it beside a pipeline being built into it. The lock is for NVIDIA's driver, which crashed over that) */
    if (state && !beside) {
        if (wait) AcquireSRWLockExclusive(&state->use);
        else {
            bool got = false;
            for (int i = 0; i < 40 && !(got = TryAcquireSRWLockExclusive(&state->use)); i++) Sleep(50);
            if (!got) { *bytes = (size_t)-1; return false; }   /* busy: not a failure, retried soon */
        }
    }
    /* with held caches: shared + held merged into a temporary destination this thread owns (see sg_pipeline_cache_state) */
    VkPipelineCache source = core->pipeline_cache, temp = VK_NULL_HANDLE;
    if (held_count) {
        VkPipelineCacheCreateInfo tci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO };
        VkPipelineCache* all = malloc((held_count + 1) * sizeof *all);
        if (all && vkCreatePipelineCache(ctx->device, &tci, NULL, &temp) == VK_SUCCESS) {
            all[0] = core->pipeline_cache;
            memcpy(all + 1, held, held_count * sizeof *all);
            if (vkMergePipelineCaches(ctx->device, temp, held_count + 1, all) == VK_SUCCESS) source = temp;
        }
        free(all);
    }
    /* The default Vulkan cache synchronizes its own access. Other threads can finish pipelines between the
       size query and the read, so retry a growing snapshot; never replace a good disk cache with a partial one. */
    for (int attempt = 0; attempt < 3; attempt++) {
        size_t size = 0;
        VkResult r = vkGetPipelineCacheData(ctx->device, source, &size, NULL);
        if (r != VK_SUCCESS || size < sizeof(VkPipelineCacheHeaderVersionOne)) break;
        void* data = malloc(size);
        if (!data) break;
        r = vkGetPipelineCacheData(ctx->device, source, &size, data);
        if (r == VK_SUCCESS && size >= sizeof(VkPipelineCacheHeaderVersionOne)) {
            saved = sg_write_file_atomic(core->pipeline_cache_path, data, size) == SG_OK;
            *bytes = saved ? size : 0;
        }
        free(data);
        if (r != VK_INCOMPLETE) break;
    }
    if (state && !beside) ReleaseSRWLockExclusive(&state->use);
    if (temp) vkDestroyPipelineCache(ctx->device, temp, NULL);
    return saved;
}

/* the saver takes the adopted caches into its held list (saver thread only) */
static void pipeline_cache_hold(sg_pipeline_cache_state* state, VkPipelineCache* caches, uint32_t count)
{
    for (uint32_t i = 0; i < count; i++) {
        if (state->held_count == state->held_cap) {
            uint32_t cap = state->held_cap ? state->held_cap * 2 : 16;
            VkPipelineCache* h = realloc(state->held, cap * sizeof *h);
            if (!h) break;
            state->held = h; state->held_cap = cap;
        }
        state->held[state->held_count++] = caches[i];
        caches[i] = VK_NULL_HANDLE;
    }
}

/* merges the adopted caches into the shared one and destroys them (the saver, or destroy once it has stopped) */
static void pipeline_cache_merge(sg_context* ctx, VkPipelineCache* caches, uint32_t count)
{
    uint32_t live = 0;
    for (uint32_t i = 0; i < count; i++) if (caches[i]) caches[live++] = caches[i];
    if (live) vkMergePipelineCaches(ctx->device, ctx->core->pipeline_cache, live, caches);
    for (uint32_t i = 0; i < live; i++) vkDestroyPipelineCache(ctx->device, caches[i], NULL);
    free(caches);
}

/* the saver's bookkeeping after a snapshot of generation gen (state->lock held) */
static void pipeline_cache_saved(sg_context* ctx, sg_pipeline_cache_state* state, uint64_t gen, bool saved, size_t bytes, double took)
{
    if (saved && gen > state->saved) state->saved = gen;
    state->last_save = sg_time_seconds();
    if (bytes == (size_t)-1) { state->interval = 2.0; return; }   /* pipelines were being created: try again shortly */
    const double least = ctx->core->store_while_building ? 20.0 : 2.0;
    state->interval = took * 20.0 > least ? (took * 20.0 < 120.0 ? took * 20.0 : 120.0) : least;
    bool warn = !saved && !state->warned;
    state->warned = !saved;
    if (warn) sg_log(ctx, SG_LOG_WARN, "pipeline cache: checkpoint failed; previous disk cache preserved, will retry");
    if (saved) sg_log(ctx, SG_LOG_DEBUG, "pipeline cache: checkpoint saved (%zu bytes in %.0f ms)", bytes, took * 1000.0);
}

static DWORD WINAPI pipeline_cache_saver(void* arg)
{
    sg_context* ctx = arg;
    sg_pipeline_cache_state* state = ctx->core->pipeline_cache_state;
    AcquireSRWLockExclusive(&state->lock);
    while (!state->stop) {
        if (state->dirty == state->saved && !state->merge_count) {
            SleepConditionVariableSRW(&state->cv, &state->lock, INFINITE, 0);
            continue;
        }
        const double wait = state->urgent ? 0.0 : state->last_save + state->interval - sg_time_seconds();
        if (wait > 0.0) {
            SleepConditionVariableSRW(&state->cv, &state->lock, (DWORD)(wait * 1000.0) + 1, 0);
            continue;
        }
        const uint64_t gen = state->dirty;
        VkPipelineCache* merge = state->merge;
        uint32_t merge_count = state->merge_count;
        state->merge = NULL; state->merge_count = state->merge_cap = 0;
        state->urgent = false;
        ReleaseSRWLockExclusive(&state->lock);
        const double t0 = sg_time_seconds();
        pipeline_cache_hold(state, merge, merge_count);   /* held, never merged into the live cache (see the state) */
        for (uint32_t i = 0; i < merge_count; i++)        /* what couldn't be held (allocation failure): dropped, not merged */
            if (merge[i]) vkDestroyPipelineCache(ctx->device, merge[i], NULL);
        free(merge);
        size_t bytes = 0;
        bool saved = pipeline_cache_snapshot(ctx, state->held, state->held_count, &bytes, false);
        const double took = sg_time_seconds() - t0;
        AcquireSRWLockExclusive(&state->lock);
        pipeline_cache_saved(ctx, state, gen, saved, bytes, took);
    }
    ReleaseSRWLockExclusive(&state->lock);
    return 0;
}

/* marks the cache dirty (or, force, asks for a snapshot now) and wakes the saver; state->lock held */
/* Runtime snapshots are off unless SGPU_PIPELINE_CHECKPOINT=1: the cache is saved once, at shutdown, when no other
   thread touches it. A snapshot while the game runs (merge the live cache and the adopted ones into a temporary, read
   it out, destroy it) crashed the NVIDIA driver on its own worker thread (nvoglv64.dll+0x119ce5) seconds after an
   889 MB pipelines.bin was written, also with every pipeline creation locked out (2026-11-05: 7 launches). Losing a
   crashed session's new pipelines is the cheaper failure; the driver's own disk cache still keeps their machine code. */
static bool pipeline_cache_runtime_snapshots(void)
{
    static int on = -1;
    if (on < 0) { const char* e = getenv("SGPU_PIPELINE_CHECKPOINT"); on = e && e[0] == '1'; }
    return on != 0;
}

static void pipeline_cache_wake(sg_context* ctx, sg_pipeline_cache_state* state)
{
    if (!ctx->core->store_while_building && !pipeline_cache_runtime_snapshots()) return;   /* saved at shutdown (pipeline_cache_shutdown) */
    if (!state->thread && !state->stop) state->thread = CreateThread(NULL, 0, pipeline_cache_saver, ctx, 0, NULL);
    WakeConditionVariable(&state->cv);
}

void sg_pipeline_cache_checkpoint(sg_context* ctx, bool force)
{
    if (!ctx || !ctx->core) return;
    sg_core_state* core = ctx->core;
    sg_pipeline_cache_state* state = core->pipeline_cache_state;
    if (!state || !core->pipeline_cache || !core->pipeline_cache_path[0]) return;
    AcquireSRWLockExclusive(&state->lock);   /* held for a few instructions by anyone (never across a snapshot) */
    if (force) state->urgent = true;
    else state->dirty++;
    if (state->dirty != state->saved || state->merge_count) pipeline_cache_wake(ctx, state);
    ReleaseSRWLockExclusive(&state->lock);
}

/* Around every pipeline creation into the shared cache (pipeline.c): see sg_pipeline_cache_state.use. */
void sg_pipeline_cache_enter(sg_context* ctx)
{
    sg_pipeline_cache_state* state = ctx && ctx->core ? ctx->core->pipeline_cache_state : NULL;
    if (state) AcquireSRWLockShared(&state->use);
}
void sg_pipeline_cache_leave(sg_context* ctx)
{
    sg_pipeline_cache_state* state = ctx && ctx->core ? ctx->core->pipeline_cache_state : NULL;
    if (state) ReleaseSRWLockShared(&state->use);
}

void sg_pipeline_cache_adopt(sg_context* ctx, VkPipelineCache cache)
{
    if (!cache) return;
    sg_pipeline_cache_state* state = ctx && ctx->core ? ctx->core->pipeline_cache_state : NULL;
    bool queued = false;
    if (state && ctx->core->pipeline_cache && ctx->core->pipeline_cache_path[0]) {
        AcquireSRWLockExclusive(&state->lock);
        if (!state->stop && state->merge_count == state->merge_cap) {
            uint32_t cap = state->merge_cap ? state->merge_cap * 2 : 16;
            VkPipelineCache* m = realloc(state->merge, cap * sizeof *m);
            if (m) { state->merge = m; state->merge_cap = cap; }
        }
        if (!state->stop && state->merge_count < state->merge_cap) {
            state->merge[state->merge_count++] = cache;
            state->dirty++;
            pipeline_cache_wake(ctx, state);
            queued = true;
        }
        ReleaseSRWLockExclusive(&state->lock);
    }
    /* not persisted: what it holds would only matter to the next launch */
    if (!queued) vkDestroyPipelineCache(ctx->device, cache, NULL);
}

/* Now, on this thread, when anything new is in the cache (an app going to the background may never come back: phones
   end suspended apps without a word). Skipped while the saver thread runs (it is woken instead). */
void sg_pipeline_cache_save_now(sg_context* ctx)
{
    sg_pipeline_cache_state* state = ctx && ctx->core ? ctx->core->pipeline_cache_state : NULL;
    if (!state || !ctx->core->pipeline_cache || !ctx->core->pipeline_cache_path[0]) return;
    AcquireSRWLockExclusive(&state->lock);
    bool saver = state->thread != NULL;
    const uint64_t gen = state->dirty;
    bool due = gen != state->saved || gen == 0;
    if (saver) { state->urgent = true; WakeConditionVariable(&state->cv); }
    ReleaseSRWLockExclusive(&state->lock);
    if (saver || !due) return;
    const double t0 = sg_time_seconds();
    size_t bytes = 0;
    bool saved = pipeline_cache_snapshot(ctx, NULL, 0, &bytes, true);
    AcquireSRWLockExclusive(&state->lock);
    pipeline_cache_saved(ctx, state, gen, saved, bytes, sg_time_seconds() - t0);
    ReleaseSRWLockExclusive(&state->lock);
}

/* sg_context_destroy: stop the saver, then merge and save what is left on this thread */
static void pipeline_cache_shutdown(sg_context* ctx)
{
    sg_pipeline_cache_state* state = ctx->core->pipeline_cache_state;
    if (!state) return;
    AcquireSRWLockExclusive(&state->lock);
    state->stop = true;
    HANDLE th = state->thread;
    state->thread = NULL;
    ReleaseSRWLockExclusive(&state->lock);
    WakeAllConditionVariable(&state->cv);
    if (th) { WaitForSingleObject(th, INFINITE); CloseHandle(th); }
    /* every other thread has stopped: now the held caches can be folded into the shared one */
    pipeline_cache_merge(ctx, state->held, state->held_count);
    state->held = NULL; state->held_count = state->held_cap = 0;
    pipeline_cache_merge(ctx, state->merge, state->merge_count);
    state->merge = NULL; state->merge_count = state->merge_cap = 0;
    if (state->dirty != state->saved && ctx->core->pipeline_cache && ctx->core->pipeline_cache_path[0]) {
        const uint64_t gen = state->dirty;
        const double t0 = sg_time_seconds();
        size_t bytes = 0;
        bool saved = pipeline_cache_snapshot(ctx, NULL, 0, &bytes, true);
        pipeline_cache_saved(ctx, state, gen, saved, bytes, sg_time_seconds() - t0);
    }
}

static void install_fenced_waits(sg_context* ctx);   /* below, with the submission fences */
static void forget_fenced_waits(sg_context* ctx);
static bool pending_done(sg_context* ctx, uint64_t value, bool wait);
static void dead_buffers_flush(sg_context* ctx, bool all);

/* What a phone's GPU may lack (docs/mobile.md has the matrix): each is either optional with a fallback taken here or
   later (BC: decoded to RGBA8, texfmt.c; drawIndirectCount: plain indirect draws, pipeline.c), or a limit the runtime
   checks and logs. SGPU_NO_BC=1 / SGPU_MOBILE_LIMITS=1 make a desktop take the phone paths (tests). */
static void mobile_capabilities(sg_context* ctx, VkPhysicalDeviceFeatures2* f2, VkPhysicalDeviceVulkan12Features* f12)
{
    sg_core_state* core = ctx->core;
    const VkPhysicalDeviceLimits* L = &ctx->props.limits;
    const char* nobc = getenv("SGPU_NO_BC");
    core->bc_textures = f2->features.textureCompressionBC && !(nobc && nobc[0] == '1');
    if (!core->bc_textures) f2->features.textureCompressionBC = VK_FALSE;
    core->astc_textures = f2->features.textureCompressionASTC_LDR != 0;
    core->etc2_textures = f2->features.textureCompressionETC2 != 0;
    uint32_t f = 0;
    if (core->bc_textures) f |= SG_FEATURE_BC_TEXTURES;
    if (core->astc_textures) f |= SG_FEATURE_ASTC_TEXTURES;
    if (core->etc2_textures) f |= SG_FEATURE_ETC2_TEXTURES;
    if (f2->features.shaderInt64) f |= SG_FEATURE_INT64;
    if (f2->features.shaderFloat64) f |= SG_FEATURE_FLOAT64;
    if (f12->shaderBufferInt64Atomics) f |= SG_FEATURE_ATOMIC_INT64;
    if (f12->drawIndirectCount) f |= SG_FEATURE_DRAW_INDIRECT_COUNT;
    /* the desktop numbers the engine's programs were written against (docs/mobile.md, "what the runtime uses") */
    char* m = core->missing;
    size_t cap = sizeof core->missing;
    m[0] = 0;
#define MISS(...) do { size_t _n = strlen(m); snprintf(m + _n, cap - _n, "%s", _n ? ", " : ""); _n = strlen(m); snprintf(m + _n, cap - _n, __VA_ARGS__); } while (0)
    const char* ml = getenv("SGPU_MOBILE_LIMITS");
    bool sim = ml && ml[0] == '1';
    if (!core->bc_textures) MISS("BC textures (decoded to RGBA8)");
    if (!f12->drawIndirectCount) MISS("drawIndirectCount (plain indirect draws)");
    if (!f2->features.shaderInt64) MISS("shaderInt64");
    if (!f12->shaderFloat16) MISS("shaderFloat16");
    if (!f2->features.multiDrawIndirect) MISS("multiDrawIndirect");
    if (sim || L->maxStorageBufferRange < 0x40000000u) MISS("maxStorageBufferRange %u MB (< 1 GB)", L->maxStorageBufferRange >> 20);
    if (sim || L->maxPerStageDescriptorStorageBuffers < 32) MISS("maxPerStageDescriptorStorageBuffers %u (< 32)", L->maxPerStageDescriptorStorageBuffers);
    if (sim || L->maxPushConstantsSize < 256) MISS("maxPushConstantsSize %u (< 256)", L->maxPushConstantsSize);
    if (sim || L->maxComputeSharedMemorySize < 32768) MISS("maxComputeSharedMemorySize %u (< 32 KB)", L->maxComputeSharedMemorySize);
    if (sim || L->maxComputeWorkGroupInvocations < 1024) MISS("maxComputeWorkGroupInvocations %u (< 1024)", L->maxComputeWorkGroupInvocations);
#undef MISS
    /* (MoltenVK on a Mac reports 31 storage buffers a stage and no drawIndirectCount: desktop all the same) */
    if (sim || L->maxStorageBufferRange < 0x40000000u || L->maxPushConstantsSize < 256 ||
        L->maxComputeWorkGroupInvocations < 1024 || !core->bc_textures)
        f |= SG_FEATURE_MOBILE_LIMITS;
    core->features = f;
    if (m[0]) sg_log(ctx, (f & SG_FEATURE_MOBILE_LIMITS) ? SG_LOG_INFO : SG_LOG_DEBUG, "device: without %s", m);
}

static sg_result create_device(sg_context* ctx, const candidate* c)
{
    sg_core_state* core = ctx->core;
    ctx->physical = c->dev;
    ctx->props = c->props;
    ctx->queue_family = c->family;
    ctx->timestamp_period = c->props.limits.timestampPeriod;
    snprintf(ctx->device_name, sizeof ctx->device_name, "%s", c->props.deviceName);

    /* Features: everything the device supports except robustness (it costs performance and hides bugs). The
       required ones are checked explicitly. A Vulkan 1.2 device (phones on older drivers; SGPU_VULKAN_API=1.2 on a
       desktop) gets the 1.3 features it needs from their KHR extensions (dynamic rendering, synchronization2, copy
       commands 2), volk's core entry points pointed at the KHR ones, and its SPIR-V rewritten to 1.5 (spv_level.c). */
    const uint32_t api = device_api(ctx);
    core->api = api;
    core->spirv_minor = api >= VK_API_VERSION_1_3 ? 6 : 5;
    VkPhysicalDeviceDynamicRenderingFeaturesKHR dynr = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_DYNAMIC_RENDERING_FEATURES_KHR };
    VkPhysicalDeviceSynchronization2FeaturesKHR sync2 = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_SYNCHRONIZATION_2_FEATURES_KHR, .pNext = &dynr };
    VkPhysicalDeviceShaderDemoteToHelperInvocationFeaturesEXT demote = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_SHADER_DEMOTE_TO_HELPER_INVOCATION_FEATURES_EXT };
    VkPhysicalDeviceMaintenance4FeaturesKHR maint4 = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_MAINTENANCE_4_FEATURES_KHR };
    VkPhysicalDeviceVulkan13Features f13 = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_3_FEATURES };
    VkPhysicalDeviceVulkan12Features f12 = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_2_FEATURES,
                                             .pNext = api >= VK_API_VERSION_1_3 ? (void*)&f13 : (void*)&sync2 };
    VkPhysicalDeviceVulkan11Features f11 = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_1_FEATURES, .pNext = &f12 };
    VkPhysicalDeviceFeatures2 f2 = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FEATURES_2, .pNext = &f11 };
    const char* legacy_exts[6];
    uint32_t legacy_count = 0;
    void** legacy_end = &dynr.pNext;
    if (api < VK_API_VERSION_1_3) {
        uint32_t en = 0;
        vkEnumerateDeviceExtensionProperties(ctx->physical, NULL, &en, NULL);
        VkExtensionProperties* ex = calloc(en ? en : 1, sizeof *ex);
        vkEnumerateDeviceExtensionProperties(ctx->physical, NULL, &en, ex);
        const char* need[] = { VK_KHR_DYNAMIC_RENDERING_EXTENSION_NAME, VK_KHR_SYNCHRONIZATION_2_EXTENSION_NAME, VK_KHR_COPY_COMMANDS_2_EXTENSION_NAME };
        char lacks[256] = { 0 };
        for (int i = 0; i < 3; i++) {
            if (has_extension(ex, en, need[i])) legacy_exts[legacy_count++] = need[i];
            else snprintf(lacks + strlen(lacks), sizeof lacks - strlen(lacks), "%s%s", lacks[0] ? ", " : "", need[i]);
        }
        /* optional ones the 1.3 modules may lean on: demote (GLSL demote), maintenance4 (vector size mismatches) */
        void** at = &dynr.pNext;
        if (has_extension(ex, en, VK_EXT_SHADER_DEMOTE_TO_HELPER_INVOCATION_EXTENSION_NAME)) {
            legacy_exts[legacy_count++] = VK_EXT_SHADER_DEMOTE_TO_HELPER_INVOCATION_EXTENSION_NAME;
            *at = &demote; at = &demote.pNext;
        }
        if (has_extension(ex, en, VK_KHR_MAINTENANCE_4_EXTENSION_NAME)) {
            legacy_exts[legacy_count++] = VK_KHR_MAINTENANCE_4_EXTENSION_NAME;
            *at = &maint4; at = &maint4.pNext;
        }
        legacy_end = at;
        free(ex);
        if (lacks[0]) return sg_fail(SG_ERROR_NO_DEVICE, "%s (Vulkan %u.%u) lacks %s", ctx->device_name,
                                     VK_API_VERSION_MAJOR(ctx->props.apiVersion), VK_API_VERSION_MINOR(ctx->props.apiVersion), lacks);
    }
    vkGetPhysicalDeviceFeatures2(ctx->physical, &f2);
    const bool has_dynr = api >= VK_API_VERSION_1_3 ? f13.dynamicRendering : dynr.dynamicRendering;
    const bool has_sync2 = api >= VK_API_VERSION_1_3 ? f13.synchronization2 : sync2.synchronization2;
    /* where later feature structs are appended: the end of the chain */
    void** chain_end = api >= VK_API_VERSION_1_3 ? &f13.pNext : legacy_end;

    if (!has_dynr || !has_sync2 || !f12.bufferDeviceAddress || !f12.timelineSemaphore ||
        !f2.features.fragmentStoresAndAtomics)
        return sg_fail(SG_ERROR_NO_DEVICE, "%s lacks a required feature (dynamicRendering, synchronization2, "
                       "bufferDeviceAddress, timelineSemaphore, fragmentStoresAndAtomics)", ctx->device_name);

    f2.features.robustBufferAccess = VK_FALSE;
    f13.robustImageAccess = VK_FALSE;
    f12.bufferDeviceAddressCaptureReplay = VK_FALSE;
    f12.bufferDeviceAddressMultiDevice = VK_FALSE;
    core->shader_int64 = f2.features.shaderInt64 != 0;
    core->sampler_anisotropy = f2.features.samplerAnisotropy != 0;
    core->draw_indirect_count = f12.drawIndirectCount != 0;
    mobile_capabilities(ctx, &f2, &f12);
    sg_pipeline_set_storage_range(ctx->props.limits.maxStorageBufferRange);

    uint32_t n = 0;
    vkEnumerateDeviceExtensionProperties(ctx->physical, NULL, &n, NULL);
    VkExtensionProperties* exts = calloc(n ? n : 1, sizeof *exts);
    vkEnumerateDeviceExtensionProperties(ctx->physical, NULL, &n, exts);
    const char* enabled[24];
    uint32_t enabled_count = 0;
    for (uint32_t i = 0; i < legacy_count; i++) enabled[enabled_count++] = legacy_exts[i];
    core->has_push_descriptor = has_extension(exts, n, VK_KHR_PUSH_DESCRIPTOR_EXTENSION_NAME);
    if (core->has_push_descriptor) enabled[enabled_count++] = VK_KHR_PUSH_DESCRIPTOR_EXTENSION_NAME;
    core->has_swapchain = !(ctx->flags & SG_CONTEXT_HEADLESS) && has_extension(exts, n, VK_KHR_SWAPCHAIN_EXTENSION_NAME);
    if (core->has_swapchain) enabled[enabled_count++] = VK_KHR_SWAPCHAIN_EXTENSION_NAME;
    /* (SGPU_MEMORY: what the card says this program holds, with what the driver keeps for it) */
    core->budget_there = has_extension(exts, n, VK_EXT_MEMORY_BUDGET_EXTENSION_NAME);
    core->has_memory_budget = sg_mem_listed() && has_extension(exts, n, VK_EXT_MEMORY_BUDGET_EXTENSION_NAME);
    if (core->has_memory_budget) enabled[enabled_count++] = VK_EXT_MEMORY_BUDGET_EXTENSION_NAME;
    /* AMD's driver may take the screen for itself (exclusive) when a borderless window covers it, and gives it back whenever another window comes over it. On one PC the picture stood still for good three times
       within a minute of that (30 and 31 December 2026), waiting for a picture Windows never gave back. So there it is forbidden. SGPU_EXCLUSIVE=1: the driver decides, as before; 0: forbidden on every card */
    {
        const char* e = getenv("SGPU_EXCLUSIVE");
        bool forbid = e && e[0] ? e[0] == '0' : ctx->props.vendorID == 0x1002;
        core->no_exclusive = core->no_exclusive && core->has_swapchain && forbid && has_extension(exts, n, "VK_EXT_full_screen_exclusive");
        if (core->no_exclusive) enabled[enabled_count++] = "VK_EXT_full_screen_exclusive";
    }
    /* must be enabled where it exists (MoltenVK): the device is a subset of Vulkan */
    if (has_extension(exts, n, "VK_KHR_portability_subset")) enabled[enabled_count++] = "VK_KHR_portability_subset";
#ifdef __APPLE__
    if (has_extension(exts, n, "VK_EXT_metal_objects")) { enabled[enabled_count++] = "VK_EXT_metal_objects"; core->has_metal_objects = true; }
#endif
    /* float atomics are handy for GPU physics/gameplay; enable when present */
    VkPhysicalDeviceShaderAtomicFloatFeaturesEXT atomic_float = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_SHADER_ATOMIC_FLOAT_FEATURES_EXT };
    if (has_extension(exts, n, VK_EXT_SHADER_ATOMIC_FLOAT_EXTENSION_NAME)) {
        VkPhysicalDeviceFeatures2 q = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FEATURES_2, .pNext = &atomic_float };
        vkGetPhysicalDeviceFeatures2(ctx->physical, &q);
        atomic_float.pNext = NULL;
        enabled[enabled_count++] = VK_EXT_SHADER_ATOMIC_FLOAT_EXTENSION_NAME;
        *chain_end = &atomic_float;
    }
    /* Hardware ray queries (the GI ray scene: scene.h "ray tracing"): acceleration structures + ray queries in any
       shader stage, enabled when the device has them. SGPU_RAY_QUERY=0 turns them off (A/B, the fallback path). */
    VkPhysicalDeviceAccelerationStructureFeaturesKHR as_features = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_ACCELERATION_STRUCTURE_FEATURES_KHR };
    VkPhysicalDeviceRayQueryFeaturesKHR rq_features = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_RAY_QUERY_FEATURES_KHR };
    const char* rq_env = getenv("SGPU_RAY_QUERY");
    bool rq_wanted = !(rq_env && rq_env[0] == '0');
    /* NVIDIA's driver offers ray queries on cards without the hardware for it, too (GTX 10 and 16), and works them out in ordinary programs there: just the slowest cards would get the dearest light. All
       that have it are called RTX. SGPU_RAY_QUERY=1: all the same */
    if (rq_wanted && !(rq_env && rq_env[0] == '1') && ctx->props.vendorID == 0x10DE && strstr(ctx->props.deviceName, "GeForce") && !strstr(ctx->props.deviceName, "RTX")) {
        rq_wanted = false;
        sg_log(ctx, SG_LOG_INFO, "device: %s has no hardware for ray tracing: it stays off", ctx->props.deviceName);
    }
    core->ray_query = false;
    if (rq_wanted && has_extension(exts, n, VK_KHR_ACCELERATION_STRUCTURE_EXTENSION_NAME) &&
        has_extension(exts, n, VK_KHR_RAY_QUERY_EXTENSION_NAME) &&
        has_extension(exts, n, VK_KHR_DEFERRED_HOST_OPERATIONS_EXTENSION_NAME)) {
        as_features.pNext = &rq_features;
        VkPhysicalDeviceFeatures2 q = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FEATURES_2, .pNext = &as_features };
        vkGetPhysicalDeviceFeatures2(ctx->physical, &q);
        if (as_features.accelerationStructure && rq_features.rayQuery) {
            as_features.accelerationStructureCaptureReplay = VK_FALSE;
            as_features.accelerationStructureHostCommands = VK_FALSE;
            as_features.accelerationStructureIndirectBuild = VK_FALSE;
            rq_features.pNext = NULL;
            /* appended at the end of the feature chain (after atomic floats when present) */
            void** tail = chain_end;
            while (*tail) tail = (void**)&((VkBaseOutStructure*)*tail)->pNext;
            *tail = &as_features;
            enabled[enabled_count++] = VK_KHR_ACCELERATION_STRUCTURE_EXTENSION_NAME;
            enabled[enabled_count++] = VK_KHR_RAY_QUERY_EXTENSION_NAME;
            enabled[enabled_count++] = VK_KHR_DEFERRED_HOST_OPERATIONS_EXTENSION_NAME;
            core->ray_query = true;
        }
    }
    /* Driver statistics of every pipeline: SGPU_SHADER_STATS (shader_stats.c) and the -O autotune (autotune.c, on unless
       SGPU_O_AUTOTUNE=1; off by default). With both off the extension stays disabled. */
    VkPhysicalDevicePipelineExecutablePropertiesFeaturesKHR exec_features = {
        .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PIPELINE_EXECUTABLE_PROPERTIES_FEATURES_KHR };
    core->pipeline_stats = false;
    core->sm_builtins = has_extension(exts, n, VK_NV_SHADER_SM_BUILTINS_EXTENSION_NAME);
    if ((sg_shader_stats_on() || (sg_autotune_on() && sg_autotune_mode() != SG_AUTOTUNE_CACHED)) && has_extension(exts, n, VK_KHR_PIPELINE_EXECUTABLE_PROPERTIES_EXTENSION_NAME)) {
        VkPhysicalDeviceFeatures2 q = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FEATURES_2, .pNext = &exec_features };
        vkGetPhysicalDeviceFeatures2(ctx->physical, &q);
        if (exec_features.pipelineExecutableInfo) {
            exec_features.pNext = NULL;
            void** tail = chain_end;
            while (*tail) tail = (void**)&((VkBaseOutStructure*)*tail)->pNext;
            *tail = &exec_features;
            enabled[enabled_count++] = VK_KHR_PIPELINE_EXECUTABLE_PROPERTIES_EXTENSION_NAME;
            core->pipeline_stats = true;
        }
    }
    /* Conditional rendering: draws skipped on a GPU-decided word (the depth pre-pass redraws virtual geometry only when
       its selection overflowed, so the opaque pass can shade the pre-pass's exact surfaces with an EQUAL test). */
    VkPhysicalDeviceConditionalRenderingFeaturesEXT cond_features = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_CONDITIONAL_RENDERING_FEATURES_EXT };
    core->conditional_rendering = false;
    if (has_extension(exts, n, VK_EXT_CONDITIONAL_RENDERING_EXTENSION_NAME)) {
        VkPhysicalDeviceFeatures2 q = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FEATURES_2, .pNext = &cond_features };
        vkGetPhysicalDeviceFeatures2(ctx->physical, &q);
        if (cond_features.conditionalRendering) {
            cond_features.pNext = NULL;
            cond_features.inheritedConditionalRendering = VK_FALSE;
            void** tail = chain_end;
            while (*tail) tail = (void**)&((VkBaseOutStructure*)*tail)->pNext;
            *tail = &cond_features;
            enabled[enabled_count++] = VK_EXT_CONDITIONAL_RENDERING_EXTENSION_NAME;
            core->conditional_rendering = true;
        }
    }

    VkPhysicalDeviceAccelerationStructurePropertiesKHR as_props = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_ACCELERATION_STRUCTURE_PROPERTIES_KHR };
    VkPhysicalDevicePushDescriptorPropertiesKHR push_props = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PUSH_DESCRIPTOR_PROPERTIES_KHR,
                                                               .pNext = core->ray_query ? &as_props : NULL };
    VkPhysicalDeviceProperties2 p2 = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PROPERTIES_2,
                                       .pNext = core->has_push_descriptor ? (void*)&push_props : core->ray_query ? (void*)&as_props : NULL };
    vkGetPhysicalDeviceProperties2(ctx->physical, &p2);
    core->max_push_descriptors = core->has_push_descriptor ? push_props.maxPushDescriptors : 0;
    /* How bindings reach shaders (pipeline.c): push descriptors where the device has them for a whole binding table
       (32), else descriptor sets from per-command-buffer pools. macOS always takes the sets (MoltenVK's push descriptors
       each take one of Metal's 31 buffer slots). SGPU_TRANSIENT_SETS=1/0 forces either (A/B). */
#ifdef __APPLE__
    bool transient = true;
#else
    bool transient = !core->has_push_descriptor || core->max_push_descriptors < 32;
#endif
    const char* ts_env = getenv("SGPU_TRANSIENT_SETS");
    if (ts_env && ts_env[0]) transient = ts_env[0] == '1' || !core->has_push_descriptor;
    sg_pipeline_set_transient_sets(transient);
    /* trimmed layouts (pipeline.c): iOS, where tier-1 argument buffers (the simulator, A11 / A12) give a set holding a
       storage image a Metal slot per binding; SGPU_TRIM_LAYOUTS=0/1 forces */
#if defined(__APPLE__) && TARGET_OS_IPHONE
    core->trim_layouts = true;
#endif
    const char* trim_env = getenv("SGPU_TRIM_LAYOUTS");
    if (trim_env && trim_env[0]) core->trim_layouts = trim_env[0] == '1';
    core->as_scratch_align = core->ray_query && as_props.minAccelerationStructureScratchOffsetAlignment
                           ? as_props.minAccelerationStructureScratchOffsetAlignment : 256;

    float priority = 1.0f;
    VkPhysicalDeviceFaultFeaturesEXT fault_features = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FAULT_FEATURES_EXT };
    {
        ext_list all = { exts, n };
        bool fault = false;
        enabled_count += sg_crumbs_extensions(ext_there, &all, enabled + enabled_count, &fault);
        if (fault) {
            fault_features.deviceFault = VK_TRUE;
            void** tail = chain_end;
            while (*tail) tail = (void**)&((VkBaseOutStructure*)*tail)->pNext;
            *tail = &fault_features;
        }
    }
    free(exts);
    VkDeviceQueueCreateInfo qci = {
        .sType = VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO,
        .queueFamilyIndex = ctx->queue_family, .queueCount = 1, .pQueuePriorities = &priority,
    };
    VkDeviceCreateInfo dci = {
        .sType = VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO, .pNext = &f2,
        .queueCreateInfoCount = 1, .pQueueCreateInfos = &qci,
        .enabledExtensionCount = enabled_count, .ppEnabledExtensionNames = enabled,
    };
    SG_VK(vkCreateDevice(ctx->physical, &dci, NULL, &ctx->device));
    volkLoadDevice(ctx->device);
    sg_crumbs_install(ctx);
    /* no indirect draws (the iOS simulator's Metal, GPU family Apple 2): read on the CPU, one frame late (indirect_emu.c);
       SGPU_EMULATE_INDIRECT=1/0 forces it on (a test on macOS) or off */
#if defined(__APPLE__) && TARGET_OS_SIMULATOR
    core->emulate_indirect = true;
#endif
    {
        const char* e = getenv("SGPU_EMULATE_INDIRECT");
        if (e && e[0]) core->emulate_indirect = e[0] == '1';
#if defined(__APPLE__) && TARGET_OS_SIMULATOR
        core->emulate_base = true;   /* no base instance / vertex either (base_emu.c) */
#endif
        const char* eb = getenv("SGPU_EMULATE_BASE");
        if (eb && eb[0]) core->emulate_base = eb[0] == '1';
        if (core->emulate_base && sg_base_emu_install(ctx) != SG_OK) core->emulate_base = false;
#if defined(__APPLE__) && TARGET_OS_SIMULATOR
        core->split_image_set = true;   /* pipeline.c: no native texture swizzle, so a set with images is never an argument buffer */
#endif
        const char* sp = getenv("SGPU_SPLIT_IMAGES");
        if (sp && sp[0]) core->split_image_set = sp[0] == '1';
        if (core->split_image_set) sg_pipeline_split_install();
        if (core->emulate_indirect) { if (!getenv("SGPU_EMU_NOHOOK")) sg_indirect_emu_install(); sg_log(ctx, SG_LOG_INFO, "device: indirect draws emulated (arguments read on the CPU, a frame late)"); }
    }
    if (api < VK_API_VERSION_1_3) {
        /* Vulkan 1.2: the runtime calls the 1.3 names; the KHR extensions' functions are the same functions */
        if (!vkCmdBeginRendering) vkCmdBeginRendering = vkCmdBeginRenderingKHR;
        if (!vkCmdEndRendering) vkCmdEndRendering = vkCmdEndRenderingKHR;
        if (!vkCmdPipelineBarrier2) vkCmdPipelineBarrier2 = vkCmdPipelineBarrier2KHR;
        if (!vkQueueSubmit2) vkQueueSubmit2 = vkQueueSubmit2KHR;
        if (!vkCmdWriteTimestamp2) vkCmdWriteTimestamp2 = vkCmdWriteTimestamp2KHR;
        if (!vkCmdBlitImage2) vkCmdBlitImage2 = vkCmdBlitImage2KHR;
        if (!vkCmdBeginRendering || !vkCmdPipelineBarrier2 || !vkQueueSubmit2 || !vkCmdBlitImage2)
            return sg_fail(SG_ERROR_NO_DEVICE, "%s: the Vulkan 1.3 functions are missing (KHR extensions not loaded)", ctx->device_name);
        sg_log(ctx, SG_LOG_INFO, "device: Vulkan 1.2 with the 1.3 extensions; SPIR-V rewritten to 1.5");
    }
    install_fenced_waits(ctx);
    vkGetDeviceQueue(ctx->device, ctx->queue_family, 0, &ctx->queue);

    VkCommandPoolCreateInfo pci = {
        .sType = VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO,
        .flags = VK_COMMAND_POOL_CREATE_TRANSIENT_BIT | VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT,
        .queueFamilyIndex = ctx->queue_family,
    };
    SG_VK(vkCreateCommandPool(ctx->device, &pci, NULL, &ctx->immediate_pool));

    VkSemaphoreTypeCreateInfo tci = { .sType = VK_STRUCTURE_TYPE_SEMAPHORE_TYPE_CREATE_INFO, .semaphoreType = VK_SEMAPHORE_TYPE_TIMELINE };
    VkSemaphoreCreateInfo sci = { .sType = VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO, .pNext = &tci };
    SG_VK(vkCreateSemaphore(ctx->device, &sci, NULL, &core->timeline));

    load_pipeline_cache(ctx);
    return SG_OK;
}

static int g_volk_ready = 0;

#if defined(SGPU_STATIC_VULKAN)
/* iOS (build.mjs --ios / --ios-sim): MoltenVK is linked into the app, there is no loader and no dlopen of it. Its ICD
   entry point is the way in: the plain vkGetInstanceProcAddr name is volk's function pointer in this library (the
   build hides volk's symbols, so MoltenVK's own vk* functions don't clash with them). */
VKAPI_ATTR PFN_vkVoidFunction VKAPI_CALL vk_icdGetInstanceProcAddr(VkInstance instance, const char* name);
static VkResult init_vulkan_loader(void) { volkInitializeCustom(vk_icdGetInstanceProcAddr); return VK_SUCCESS; }
#define SG_VULKAN_LOADER_HINT "MoltenVK is not linked in"
#define SG_SURFACE_EXTENSION "VK_EXT_metal_surface"
#elif defined(__APPLE__)
#include <dlfcn.h>
/* macOS has no system Vulkan: the loader (or MoltenVK itself) comes from $SGPU_VULKAN_LIB, next to the runtime (a
   shipped game), Homebrew or the Vulkan SDK. dlopen doesn't search Homebrew's folder by itself. */
static VkResult init_vulkan_loader(void)
{
    char beside[2][1200] = { { 0 }, { 0 } };
    Dl_info info;
    if (dladdr((void*)&init_vulkan_loader, &info) && info.dli_fname) {
        char dir[1024];
        sg_path_dir(info.dli_fname, dir, sizeof dir);
        snprintf(beside[0], sizeof beside[0], "%s/libvulkan.1.dylib", dir);
        snprintf(beside[1], sizeof beside[1], "%s/libMoltenVK.dylib", dir);
    }
    const char* names[] = {
        getenv("SGPU_VULKAN_LIB"), beside[0], beside[1], "libvulkan.1.dylib", "/opt/homebrew/lib/libvulkan.1.dylib",
        "/usr/local/lib/libvulkan.1.dylib", "libMoltenVK.dylib", "/opt/homebrew/lib/libMoltenVK.dylib",
        "/usr/local/lib/libMoltenVK.dylib",
    };
    for (size_t i = 0; i < sizeof names / sizeof *names; i++) {
        if (!names[i] || !names[i][0]) continue;
        void* lib = dlopen(names[i], RTLD_NOW | RTLD_LOCAL);
        if (!lib) continue;
        PFN_vkGetInstanceProcAddr gipa = (PFN_vkGetInstanceProcAddr)dlsym(lib, "vkGetInstanceProcAddr");
        if (gipa) { volkInitializeCustom(gipa); return VK_SUCCESS; }
        dlclose(lib);
    }
    return VK_ERROR_INITIALIZATION_FAILED;
}
#define SG_VULKAN_LOADER_HINT "Vulkan loader not found (brew install molten-vk vulkan-loader, or set SGPU_VULKAN_LIB)"
#define SG_SURFACE_EXTENSION "VK_EXT_metal_surface"
#elif defined(__ANDROID__)
/* Android: the platform's libvulkan.so (volk opens it), surfaces from an ANativeWindow */
static VkResult init_vulkan_loader(void) { return volkInitialize(); }
#define SG_VULKAN_LOADER_HINT "libvulkan.so not found (the device has no Vulkan)"
#define SG_SURFACE_EXTENSION "VK_KHR_android_surface"
#else
static VkResult init_vulkan_loader(void) { return volkInitialize(); }
#define SG_VULKAN_LOADER_HINT "Vulkan loader (vulkan-1.dll) not found"
#define SG_SURFACE_EXTENSION "VK_KHR_win32_surface"
#endif

static char g_process_tool_dir[1024];
const char* sg_process_tool_dir(void) { return g_process_tool_dir; }

#if defined(__APPLE__)
void sg_metal_keep_calls(void);   /* metal_calls.m: before the first program, the stored ones included */
#endif

SG_API sg_result sg_context_create(const sg_context_desc* desc, sg_context** out)
{
#if defined(__APPLE__)
    sg_metal_keep_calls();
#endif
    if (!out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_context_create: out is NULL");
    *out = NULL;
    sg_context_desc d = { 0 };
    if (desc) {
        uint32_t n = sg_abi_out_bytes(desc, sizeof d, "sg_context_create: desc");
        if (!n) return SG_ERROR_INVALID_ARG;
        memcpy(&d, desc, n);
    }

    if (!g_volk_ready) {
        if (init_vulkan_loader() != VK_SUCCESS) return sg_fail(SG_ERROR_NO_DEVICE, SG_VULKAN_LOADER_HINT);
        g_volk_ready = 1;
    }
    if (volkGetInstanceVersion() < VK_API_VERSION_1_1)   /* a 1.1+ loader takes any apiVersion; the devices decide */
        return sg_fail(SG_ERROR_NO_DEVICE, "the Vulkan loader is older than 1.1");

    sg_context* ctx = calloc(1, sizeof *ctx);
    ctx->core = calloc(1, sizeof *ctx->core);
    ctx->flags = d.flags;
    ctx->log = d.log;
    ctx->log_user = d.log_user;
    if (d.tool_dir) snprintf(ctx->tool_dir, sizeof ctx->tool_dir, "%s", d.tool_dir);
    /* baked-only (phones): no compiler runs, whatever tool_dir says (core.h sg_baked_only: process-wide) */
    if (d.flags & SG_CONTEXT_BAKED_ONLY) { ctx->tool_dir[0] = 0; sg_set_baked_only(true); }
    snprintf(g_process_tool_dir, sizeof g_process_tool_dir, "%s", ctx->tool_dir);
    if (d.cache_dir) snprintf(ctx->cache_dir, sizeof ctx->cache_dir, "%s", d.cache_dir);

    /* instance */
    uint32_t n = 0;
    vkEnumerateInstanceExtensionProperties(NULL, &n, NULL);
    VkExtensionProperties* iexts = calloc(n ? n : 1, sizeof *iexts);
    vkEnumerateInstanceExtensionProperties(NULL, &n, iexts);
    const char* exts[10];
    uint32_t ext_count = 0;
    bool headless = (d.flags & SG_CONTEXT_HEADLESS) != 0;
    if (!headless) {
        if (has_extension(iexts, n, VK_KHR_SURFACE_EXTENSION_NAME) && has_extension(iexts, n, SG_SURFACE_EXTENSION)) {
            exts[ext_count++] = VK_KHR_SURFACE_EXTENSION_NAME;
            exts[ext_count++] = SG_SURFACE_EXTENSION;
            if (has_extension(iexts, n, "VK_KHR_get_surface_capabilities2")) { exts[ext_count++] = "VK_KHR_get_surface_capabilities2"; ctx->core->no_exclusive = true; }      /* (what forbidding exclusive needs: below, with the device) */
        } else {
            sg_log(ctx, SG_LOG_WARN, "no " SG_SURFACE_EXTENSION " support in the Vulkan loader; offscreen views only");
            ctx->flags |= SG_CONTEXT_HEADLESS;
        }
    }
    /* a layered driver (MoltenVK on Metal) is only listed by the loader when the application asks for it */
    bool portability = has_extension(iexts, n, "VK_KHR_portability_enumeration");
    if (portability) exts[ext_count++] = "VK_KHR_portability_enumeration";
    ctx->core->has_debug_utils = has_extension(iexts, n, VK_EXT_DEBUG_UTILS_EXTENSION_NAME);
    if (ctx->core->has_debug_utils) exts[ext_count++] = VK_EXT_DEBUG_UTILS_EXTENSION_NAME;
    free(iexts);

    const char* layers[1];
    uint32_t layer_count = 0;
    if (d.flags & SG_CONTEXT_VALIDATION) {
        uint32_t ln = 0;
        vkEnumerateInstanceLayerProperties(&ln, NULL);
        VkLayerProperties* lp = calloc(ln ? ln : 1, sizeof *lp);
        vkEnumerateInstanceLayerProperties(&ln, lp);
        for (uint32_t i = 0; i < ln; i++)
            if (strcmp(lp[i].layerName, "VK_LAYER_KHRONOS_validation") == 0) layers[layer_count++] = "VK_LAYER_KHRONOS_validation";
        free(lp);
        if (!layer_count) sg_log(ctx, SG_LOG_WARN, "validation requested but VK_LAYER_KHRONOS_validation is not installed "
                                 "(set VK_ADD_LAYER_PATH to the folder with its .json)");
    }

    VkApplicationInfo app = {
        .sType = VK_STRUCTURE_TYPE_APPLICATION_INFO, .pApplicationName = "sgpu", .applicationVersion = 1,
        .pEngineName = "A&GPU", .engineVersion = SG_API_VERSION, .apiVersion = forced_api(),
    };
    VkDebugUtilsMessengerCreateInfoEXT mci = {
        .sType = VK_STRUCTURE_TYPE_DEBUG_UTILS_MESSENGER_CREATE_INFO_EXT,
        .messageSeverity = VK_DEBUG_UTILS_MESSAGE_SEVERITY_WARNING_BIT_EXT | VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT,
        .messageType = VK_DEBUG_UTILS_MESSAGE_TYPE_GENERAL_BIT_EXT | VK_DEBUG_UTILS_MESSAGE_TYPE_VALIDATION_BIT_EXT |
                       VK_DEBUG_UTILS_MESSAGE_TYPE_PERFORMANCE_BIT_EXT,
        .pfnUserCallback = debug_callback, .pUserData = ctx,
    };
    VkInstanceCreateInfo ici = {
        .sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO,
        .flags = portability ? 0x00000001u /* VK_INSTANCE_CREATE_ENUMERATE_PORTABILITY_BIT_KHR */ : 0,
        .pNext = layer_count && ctx->core->has_debug_utils ? &mci : NULL,
        .pApplicationInfo = &app,
        .enabledLayerCount = layer_count, .ppEnabledLayerNames = layers,
        .enabledExtensionCount = ext_count, .ppEnabledExtensionNames = exts,
    };
    VkResult vr = vkCreateInstance(&ici, NULL, &ctx->instance);
    if (vr != VK_SUCCESS) {
        sg_context_destroy(ctx);
        return sg_fail(SG_ERROR_NO_DEVICE, "vkCreateInstance failed (%d)", (int)vr);
    }
    volkLoadInstanceOnly(ctx->instance);
    if (layer_count && ctx->core->has_debug_utils)
        vkCreateDebugUtilsMessengerEXT(ctx->instance, &mci, NULL, &ctx->messenger);

    /* device */
    uint32_t dn = 0;
    vkEnumeratePhysicalDevices(ctx->instance, &dn, NULL);
    VkPhysicalDevice* devs = calloc(dn ? dn : 1, sizeof *devs);
    vkEnumeratePhysicalDevices(ctx->instance, &dn, devs);
    candidate best = { 0 };
    best.score = -1;
    const char* force = getenv("SGPU_DEVICE");
    for (uint32_t i = 0; i < dn; i++) {
        candidate c;
        if (!evaluate_device(devs[i], &c, !(ctx->flags & SG_CONTEXT_HEADLESS))) continue;
        if (force && *force && (atoi(force) == (int)i || strstr(c.props.deviceName, force))) c.score += 100000;
        if (c.score > best.score) best = c;
    }
    free(devs);
    if (best.score < 0) {
        sg_context_destroy(ctx);
        return sg_fail(SG_ERROR_NO_DEVICE, "no Vulkan 1.3 device with graphics+compute%s", (ctx->flags & SG_CONTEXT_HEADLESS) ? "" : " and a swapchain");
    }
    sg_result r = create_device(ctx, &best);
    if (r != SG_OK) {
        char msg[4096];
        snprintf(msg, sizeof msg, "%s", sg_last_error());
        sg_context_destroy(ctx);
        return sg_fail(r, "%s", msg);
    }
    sg_log(ctx, SG_LOG_INFO, "device: %s (Vulkan %u.%u.%u)%s%s", ctx->device_name, VK_API_VERSION_MAJOR(best.props.apiVersion),
           VK_API_VERSION_MINOR(best.props.apiVersion), VK_API_VERSION_PATCH(best.props.apiVersion),
           layer_count ? ", validation on" : "", ctx->core->ray_query ? ", ray query" : "");
    {   /* (what one asks for first when it doesn't run somewhere) */
        VkPhysicalDeviceMemoryProperties mp;
        vkGetPhysicalDeviceMemoryProperties(ctx->physical, &mp);
        uint64_t own = 0;
        for (uint32_t i = 0; i < mp.memoryHeapCount; i++) if (mp.memoryHeaps[i].flags & VK_MEMORY_HEAP_DEVICE_LOCAL_BIT && mp.memoryHeaps[i].size > own) own = mp.memoryHeaps[i].size;
        const uint32_t v = ctx->props.driverVersion;
        const bool nv = ctx->props.vendorID == 0x10DEu;
        sg_log(ctx, SG_LOG_INFO, "device: driver %u.%u.%u, %llu MB of its own memory", nv ? v >> 22 : VK_API_VERSION_MAJOR(v), nv ? v >> 14 & 255u : VK_API_VERSION_MINOR(v),
               nv ? v >> 6 & 255u : VK_API_VERSION_PATCH(v), (unsigned long long)(own >> 20));
    }
    *out = ctx;
    return SG_OK;
}

SG_API void sg_context_destroy(sg_context* ctx)
{
    if (!ctx) return;
    sg_core_state* core = ctx->core;
    if (ctx->device) {
        sg_crumbs_end();
        sg_autotune_shutdown(ctx);   /* background -O tuning holds its own pipeline layouts and modules */
        vkDeviceWaitIdle(ctx->device);
        if (core->present_ready) sg_pipeline_destroy(ctx, &core->present);
        if (core->empty_set_layout) vkDestroyDescriptorSetLayout(ctx->device, core->empty_set_layout, NULL);
        for (uint32_t i = 0; i < core->sampler_count; i++) vkDestroySampler(ctx->device, core->samplers[i].sampler, NULL);
        pipeline_cache_shutdown(ctx);   /* the saver stopped: what is left is saved here */
        if (core->pipeline_cache) vkDestroyPipelineCache(ctx->device, core->pipeline_cache, NULL);
        if (core->timeline) vkDestroySemaphore(ctx->device, core->timeline, NULL);
        forget_fenced_waits(ctx);
        pending_done(ctx, UINT64_MAX, true);
        dead_buffers_flush(ctx, true);
        free(core->dead);
        for (uint32_t i = 0; i < core->pending_count; i++) vkDestroyFence(ctx->device, core->pending[i].fence, NULL);
        for (uint32_t i = 0; i < core->free_fence_count; i++) vkDestroyFence(ctx->device, core->free_fences[i], NULL);
        free(core->pending);
        free(core->free_fences);
        if (ctx->immediate_pool) vkDestroyCommandPool(ctx->device, ctx->immediate_pool, NULL);
        vkDestroyDevice(ctx->device, NULL);
    }
    if (ctx->messenger) vkDestroyDebugUtilsMessengerEXT(ctx->instance, ctx->messenger, NULL);
    if (ctx->instance) vkDestroyInstance(ctx->instance, NULL);
    if (core) free(core->pipeline_cache_state);
    free(core);
    free(ctx);
}

SG_API const char* sg_context_device_name(sg_context* ctx) { return ctx ? ctx->device_name : ""; }

bool sg_ray_query_supported(sg_context* ctx) { return ctx && ctx->core && ctx->core->ray_query; }
bool sg_conditional_rendering_supported(sg_context* ctx) { return ctx && ctx->core && ctx->core->conditional_rendering; }

SG_API uint32_t sg_context_features(sg_context* ctx)
{
    uint32_t f = ctx && ctx->core ? ctx->core->features : 0;
    if (sg_ray_query_supported(ctx)) f |= SG_FEATURE_RAY_QUERY;
    return f;
}

SG_API sg_result sg_context_get_limits(sg_context* ctx, sg_context_limits* out)
{
    if (!ctx || !ctx->core) return sg_fail(SG_ERROR_INVALID_ARG, "sg_context_get_limits: context is NULL");
    uint32_t n = sg_abi_out_bytes(out, sizeof(sg_context_limits), "sg_context_get_limits");
    if (!n) return SG_ERROR_INVALID_ARG;
    sg_context_limits l = { 0 };
    const VkPhysicalDeviceLimits* L = &ctx->props.limits;
    l.size = out->size;
    l.api_version = ctx->props.apiVersion;
    l.max_storage_buffer_range = L->maxStorageBufferRange;
    l.max_push_constants = L->maxPushConstantsSize;
    l.max_per_stage_storage_buffers = L->maxPerStageDescriptorStorageBuffers;
    l.max_per_stage_sampled_images = L->maxPerStageDescriptorSampledImages;
    l.max_per_stage_storage_images = L->maxPerStageDescriptorStorageImages;
    l.max_bound_sets = L->maxBoundDescriptorSets;
    l.max_compute_invocations = L->maxComputeWorkGroupInvocations;
    l.max_compute_shared = L->maxComputeSharedMemorySize;
    l.max_image_2d = L->maxImageDimension2D;
    VkPhysicalDeviceSubgroupProperties sp = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_SUBGROUP_PROPERTIES };
    VkPhysicalDeviceProperties2 p2 = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PROPERTIES_2, .pNext = &sp };
    vkGetPhysicalDeviceProperties2(ctx->physical, &p2);
    l.subgroup_size = sp.subgroupSize;
    l.subgroup_ops = (sp.supportedStages & VK_SHADER_STAGE_COMPUTE_BIT) ? sp.supportedOperations : 0;
    VkPhysicalDeviceMemoryProperties mp;
    vkGetPhysicalDeviceMemoryProperties(ctx->physical, &mp);
    for (uint32_t i = 0; i < mp.memoryHeapCount; i++)
        if ((mp.memoryHeaps[i].flags & VK_MEMORY_HEAP_DEVICE_LOCAL_BIT) && mp.memoryHeaps[i].size > l.device_local_bytes) l.device_local_bytes = mp.memoryHeaps[i].size;
    l.vendor_id = ctx->props.vendorID;
    l.device_id = ctx->props.deviceID;
    snprintf(l.missing, sizeof l.missing, "%s", ctx->core->missing);
    memcpy(out, &l, n);
    return SG_OK;
}

/* Low memory: what can be rebuilt goes. The pipeline cache is written out (the next launch keeps it) and, when
   critical, the GPU is drained so deferred destroys and recycled descriptor pools are freed now. */
SG_API sg_result sg_context_trim_memory(sg_context* ctx, int32_t level)
{
    if (!ctx || !ctx->device) return sg_fail(SG_ERROR_INVALID_ARG, "sg_context_trim_memory: context is NULL");
    sg_log(ctx, SG_LOG_INFO, "low memory (%s): trimming", level >= 1 ? "critical" : "warning");
    sg_pipeline_cache_save_now(ctx);
    if (level >= 1) {
        sg_timeline_wait(ctx, sg_timeline_last_submitted(ctx));
        vkQueueWaitIdle(ctx->queue);
        dead_buffers_flush(ctx, true);
    }
    return SG_OK;
}

SG_API int32_t sg_context_lost(sg_context* ctx) { return ctx && sg_crumbs_lost() ? 1 : 0; }
SG_API uint32_t sg_context_validation_error_count(sg_context* ctx) { return ctx && ctx->core ? ctx->core->validation_errors : 0; }

/* ------------------------------------------------------------------ submission / timeline */

/* MoltenVK signals a timeline semaphore from inside the Metal command buffer (an MTLSharedEvent), a moment before Metal
   lets go of that command buffer's resources: destroying a buffer right after the wait is "Invalid Resource" and a lost
   device. A fence is signalled from the command buffer's completion handler, so on macOS "the timeline reached a
   value" means the fences of every submission up to it are signalled. */
#ifdef __APPLE__
#define SG_FENCE_TIMELINE 1
#else
#define SG_FENCE_TIMELINE 0
#endif

static void pending_retire_front(sg_context* ctx)
{
    sg_core_state* core = ctx->core;
    VkFence fence = core->pending[0].fence;
    core->completed_value = core->pending[0].value;
    memmove(core->pending, core->pending + 1, (size_t)(core->pending_count - 1) * sizeof *core->pending);
    core->pending_count--;
    vkResetFences(ctx->device, 1, &fence);
    if (core->free_fence_count == core->free_fence_cap) {
        uint32_t cap = core->free_fence_cap ? core->free_fence_cap * 2 : 16;
        VkFence* grown = realloc(core->free_fences, (size_t)cap * sizeof *grown);
        if (!grown) { vkDestroyFence(ctx->device, fence, NULL); return; }
        core->free_fences = grown;
        core->free_fence_cap = cap;
    }
    core->free_fences[core->free_fence_count++] = fence;
}

/* the submissions up to value are finished (wait: block until they are) */
static bool pending_done(sg_context* ctx, uint64_t value, bool wait)
{
    sg_core_state* core = ctx->core;
    while (core->pending_count && core->pending[0].value <= value) {
        VkFence fence = core->pending[0].fence;
        if (wait) { if (vkWaitForFences(ctx->device, 1, &fence, VK_TRUE, UINT64_MAX) != VK_SUCCESS) return false; }
        else if (vkGetFenceStatus(ctx->device, fence) != VK_SUCCESS) return false;
        pending_retire_front(ctx);
    }
    return true;
}

/* vkDeviceWaitIdle / vkQueueWaitIdle are followed by destroys all over the modules, and MoltenVK's return before Metal
   has let go of the last command buffers' resources: on macOS they wait for our own fences first (volk's entry points
   are plain function pointers, so the modules need no change). One device per process is assumed here. */
static sg_context* g_wait_ctx;
static VkResult (VKAPI_PTR *g_real_device_wait_idle)(VkDevice);
static VkResult (VKAPI_PTR *g_real_queue_wait_idle)(VkQueue);
static VKAPI_ATTR VkResult VKAPI_CALL fenced_device_wait_idle(VkDevice device)
{
    if (g_wait_ctx && g_wait_ctx->device == device) pending_done(g_wait_ctx, UINT64_MAX, true);
    return g_real_device_wait_idle(device);
}
static VKAPI_ATTR VkResult VKAPI_CALL fenced_queue_wait_idle(VkQueue queue)
{
    if (g_wait_ctx && g_wait_ctx->queue == queue) pending_done(g_wait_ctx, UINT64_MAX, true);
    return g_real_queue_wait_idle(queue);
}
static void install_fenced_waits(sg_context* ctx)
{
    if (!SG_FENCE_TIMELINE) return;
    g_wait_ctx = ctx;
    if (vkDeviceWaitIdle != fenced_device_wait_idle) { g_real_device_wait_idle = vkDeviceWaitIdle; vkDeviceWaitIdle = fenced_device_wait_idle; }
    if (vkQueueWaitIdle != fenced_queue_wait_idle) { g_real_queue_wait_idle = vkQueueWaitIdle; vkQueueWaitIdle = fenced_queue_wait_idle; }
}

static void forget_fenced_waits(sg_context* ctx) { if (g_wait_ctx == ctx) g_wait_ctx = NULL; }

/* Every buffer here has a device address, and MoltenVK marks every such buffer that exists as used by each Metal pass
   whose shader takes addresses (that is how Metal lets a shader reach a buffer through a pointer). So a command buffer
   holds buffers it never names: destroying one while any command buffer encoded during its life is still running is
   "Invalid Resource" and a lost device, whatever the module knew about who used it. And a buffer that merely waits to be
   destroyed is picked up again by every later submission. So on macOS destroyed buffers collect here, and before the
   next submission the queue is drained once and they all go: a short stall on the frames that free buffers (loads,
   resizes, reloads), none on the others. */
static void dead_buffers_flush(sg_context* ctx, bool all)
{
    sg_core_state* core = ctx->core;
    if (!core->dead_count) return;
    (void)all;
    pending_done(ctx, UINT64_MAX, true);
    for (uint32_t i = 0; i < core->dead_count; i++) {
        vkDestroyBuffer(ctx->device, core->dead[i].buffer, NULL);
        if (core->dead[i].memory) vkFreeMemory(ctx->device, core->dead[i].memory, NULL);
    }
    core->dead_count = 0;
}

bool sg_defer_buffer_destroy(sg_context* ctx, VkBuffer buffer, VkDeviceMemory memory)
{
    sg_core_state* core = ctx->core;
    if (!SG_FENCE_TIMELINE || !core || !core->pending_count) return false;   /* nothing in flight: now is fine */
    if (core->dead_count == core->dead_cap) {
        uint32_t cap = core->dead_cap ? core->dead_cap * 2 : 64;
        void* grown = realloc(core->dead, (size_t)cap * sizeof *core->dead);
        if (!grown) { pending_done(ctx, UINT64_MAX, true); return false; }
        core->dead = grown;
        core->dead_cap = cap;
    }
    core->dead[core->dead_count++] = (struct sg_dead_buffer){ buffer, memory, core->timeline_value };
    return true;
}

static VkFence pending_fence(sg_context* ctx)
{
    sg_core_state* core = ctx->core;
    if (!SG_FENCE_TIMELINE) return VK_NULL_HANDLE;
    while (core->pending_count && vkGetFenceStatus(ctx->device, core->pending[0].fence) == VK_SUCCESS) pending_retire_front(ctx);
    if (core->dead_count) dead_buffers_flush(ctx, false);
    if (core->pending_count == core->pending_cap) {
        uint32_t cap = core->pending_cap ? core->pending_cap * 2 : 16;
        void* grown = realloc(core->pending, (size_t)cap * sizeof *core->pending);
        if (!grown) return VK_NULL_HANDLE;
        core->pending = grown;
        core->pending_cap = cap;
    }
    if (core->free_fence_count) return core->free_fences[--core->free_fence_count];
    VkFenceCreateInfo fci = { .sType = VK_STRUCTURE_TYPE_FENCE_CREATE_INFO };
    VkFence fence = VK_NULL_HANDLE;
    vkCreateFence(ctx->device, &fci, NULL, &fence);
    return fence;
}

sg_result sg_submit(sg_context* ctx, VkCommandBuffer cmd, VkSemaphore wait, VkPipelineStageFlags2 wait_stage,
                    VkSemaphore signal, uint64_t* out_value)
{
    sg_core_state* core = ctx->core;
    uint64_t value = core->timeline_value + 1;
    if (out_value) *out_value = 0;
    VkCommandBufferSubmitInfo cbi = { .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_SUBMIT_INFO, .commandBuffer = cmd };
    VkSemaphoreSubmitInfo waits = {
        .sType = VK_STRUCTURE_TYPE_SEMAPHORE_SUBMIT_INFO, .semaphore = wait, .stageMask = wait_stage,
    };
    VkSemaphoreSubmitInfo signals[2] = {
        { .sType = VK_STRUCTURE_TYPE_SEMAPHORE_SUBMIT_INFO, .semaphore = core->timeline, .value = value,
          .stageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT },
        { .sType = VK_STRUCTURE_TYPE_SEMAPHORE_SUBMIT_INFO, .semaphore = signal,
          .stageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT },
    };
    VkSubmitInfo2 si = {
        .sType = VK_STRUCTURE_TYPE_SUBMIT_INFO_2,
        .waitSemaphoreInfoCount = wait ? 1 : 0, .pWaitSemaphoreInfos = &waits,
        .commandBufferInfoCount = cmd ? 1 : 0, .pCommandBufferInfos = &cbi,
        .signalSemaphoreInfoCount = signal ? 2 : 1, .pSignalSemaphoreInfos = signals,
    };
    VkFence fence = pending_fence(ctx);
    VkResult sr = vkQueueSubmit2(ctx->queue, 1, &si, fence);
    if (sr != VK_SUCCESS) {
        if (fence) vkDestroyFence(ctx->device, fence, NULL);
        return sg_fail(SG_ERROR, "vkQueueSubmit2 failed: %d", (int)sr);
    }
    if (fence) core->pending[core->pending_count++] = (struct sg_pending_submit){ value, fence };
    core->timeline_value = value;
    if (out_value) *out_value = value;
    return SG_OK;
}

bool sg_timeline_reached(sg_context* ctx, uint64_t value)
{
    if (!value) return true;
    if (SG_FENCE_TIMELINE) return pending_done(ctx, value, false);
    uint64_t v = 0;
    vkGetSemaphoreCounterValue(ctx->device, ctx->core->timeline, &v);
    return v >= value;
}

static _Thread_local double tls_waited;
double sg_waited(void) { return tls_waited; }
void   sg_wait_add(double seconds) { if (seconds > 0) tls_waited += seconds; }

sg_result sg_timeline_wait(sg_context* ctx, uint64_t value)
{
    if (!value) return SG_OK;
    double t0 = sg_time_seconds();
    if (SG_FENCE_TIMELINE) {
        bool done = pending_done(ctx, value, true);
        sg_wait_add(sg_time_seconds() - t0);
        return done ? SG_OK : sg_fail(SG_ERROR, "vkWaitForFences failed (device lost?)");
    }
    VkSemaphoreWaitInfo wi = {
        .sType = VK_STRUCTURE_TYPE_SEMAPHORE_WAIT_INFO, .semaphoreCount = 1,
        .pSemaphores = &ctx->core->timeline, .pValues = &value,
    };
    VkResult wr;
    if (!sg_stall_may()) wr = vkWaitSemaphores(ctx->device, &wi, UINT64_MAX);
    else {
        /* (a second at a time: the card may stand before a picture's work that waits for Windows, and then nobody but us gets it going: view.c) */
        const char* was = sg_stall_in("waiting for the graphics card to finish", SG_STALL_CARD);
        int step = 0;
        sg_stall_hold(true);
        for (int seconds = 1; (wr = vkWaitSemaphores(ctx->device, &wi, 1000000000ull)) == VK_TIMEOUT; seconds++) sg_view_stuck(ctx, seconds, &step, true);
        sg_stall_hold(false);
        sg_stall_out(was);
        if (step) sg_stall_say("it helped, the card goes on");
    }
    sg_wait_add(sg_time_seconds() - t0);
    if (wr != VK_SUCCESS) return sg_fail(SG_ERROR, "vkWaitSemaphores failed: %d", (int)wr);
    return SG_OK;
}

uint64_t sg_timeline_last_submitted(sg_context* ctx) { return ctx->core->timeline_value; }
