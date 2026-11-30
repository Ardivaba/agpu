/*
 * physics.c — host side of the GPU rigid-body physics: buffers, kernel loading (precompiled SPIR-V next to sgpu.dll,
 * DXC fallback in dev), the per-step dispatch schedule, host command/query staging, async stats.
 * See README.md for the dispatch sequence and buffer layouts.
 *
 * Port of the s&box GPU Box3D solver; Box3D (c) 2026 Erin Catto, MIT License (shaders/physics/LICENSE-Box3D.txt).
 */
#include "physics.h"
#if defined(__APPLE__) || defined(__linux__)
#include <dlfcn.h>
#include <limits.h>
#endif
#include "physics_internal.h"
#include "core/core.h"   /* sg_time_seconds */

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32) || defined(__APPLE__) || defined(__ANDROID__)   /* macOS, Android: mac/compat */
#include <windows.h>
#endif

/* ------------------------------------------------------------------ kernels (order = enum, names = HLSL entries) */
#define SGP_KERNEL_LIST(X) \
    X(CmdAppendHost) X(QueryAppendHost) X(CmdPrep) X(CmdApply) X(CmdWakeRegions) X(CmdFinish) \
    X(ResetCounters) X(BroadCount) X(ScanBlocks) X(ScanSums) X(ScanAdd) X(BroadScatter) X(BroadPairs) X(PairArgs) \
    X(Narrowphase) X(IslandInit) X(IslandHook) X(IslandJump) X(IslandMinSleep) X(IslandApply) X(IntegrateVelocitiesK) X(IntegratePositionsK) X(CcdClamp) X(Finalize) X(HashClear) X(HashStoreK) \
    X(JacobiBodyList) X(JacobiPrepare) X(JacobiWarm) X(JacobiSolve) X(JacobiRestitution) X(JacobiApply) \
    X(ColorRound) X(ColorOverflow) X(ColorArgs) X(GsPrepare) X(GsWarm) X(GsSolve) X(GsRestitution) \
    X(GsOverflowClear) X(GsOverflowList) X(GsOverflowApply) X(ColorPropose) \
    X(JointRecolorClear) X(JointColorRound) X(JointColorFinish) X(JointArgs) X(JointWake) X(JointSolveColor) X(JointSolveOverflow) \
    X(QueryPrep) X(QueryRun) X(QueryFinish) X(ExportTransforms) X(QueryRunRay) X(QueryRunCast) X(QueryRunOverlap) \
    X(RagdollCommands) X(RagdollTick) X(RagdollTrack) X(RagdollExport) \
    X(NarrowphasePrim) X(NarrowphaseHull) X(NarrowphaseMesh) X(NarrowphaseVox) X(CcdClampWeb) \
    X(EventClear) X(EventContacts) X(EventStops) \
    X(GsFusedBias) X(GsFusedRelax) X(GsFusedRestitution) \
    X(PairSort) X(PairSortLocal) X(EventClaim) X(CmdApplyDet) X(HashPack) X(HashUnpack)

enum {
#define X(n) K_##n,
    SGP_KERNEL_LIST(X)
#undef X
    K_COUNT
};
const char* const sgp_kernel_names[] = {
#define X(n) #n,
    SGP_KERNEL_LIST(X)
#undef X
};
const uint32_t sgp_kernel_count = K_COUNT;

#define JOINT_COLOR_ROUNDS 12
#define SGP_JP_ROUNDS 12        /* graph colouring: most Jones-Plassmann rounds per step (round tags 1..63) */
#define SGP_OVF_SERIAL_MAX 16   /* graph colouring: an overflow colour up to this size is solved serially */
#define SGP_FUSED_MAX 96        /* a step with no more touching pairs and no more joints than this is solved fused (GsFused*) */
#define STATS_SLOTS (SG_FRAMES_IN_FLIGHT + 2)

/* std140 parameter block: keep in sync with PhysParams in physics_common.hlsli */
typedef struct sgp_params {
    uint32_t counts0[4], counts1[4], counts2[4], counts3[4];
    float    gravity[4], step[4], grid[4], contact_soft[4], static_soft[4], joint_soft[4], vox0[4];
    uint32_t vox1[4];
    float    misc[4];
} sgp_params;
_Static_assert(sizeof(sgp_params) == 13 * 16, "sgp_params must match PhysParams");

typedef struct sgp_push { uint32_t u[4]; uint32_t v[4]; } sgp_push;

struct sg_physics {
    sg_context*     ctx;
    sg_physics_desc desc;
    sg_physics_substep_fn substep_fn;   /* sg_physics_set_substep_hook */
    void*           substep_user;
    uint32_t pair_cap, hash_cap, grid_cap, entry_cap, max_tris, max_nodes, emap_cap;
    sg_pipeline k[K_COUNT];
    char shader_source[1200];
    /* SG_PHYSICS_ASYNC_KERNELS (load_kernels_async): the loader threads create the pipelines into k_staged; the first
       sg_physics_ready after they finished adopts them into k. k_state: 0 ready, 1 loading, 2 loaded (adopt), 3 failed */
    sg_pipeline   k_staged[K_COUNT];
    volatile LONG k_state, k_next, k_active, k_fail, k_precompiled, k_compiled;
    HANDLE        k_threads[4];
    uint32_t      k_thread_count;
    /* sg_physics_destroy while the loaders work: k_cancel stops them taking kernels, and the dxc child each one is
       waiting for (published in k_child, core.h sg_compile_thread_child) is killed */
    volatile LONG  k_cancel, k_thread_slot;
    void* volatile k_child[4];
    char          k_error[600];
    char          k_rag_error[600];   /* a ragdoll kernel failed to load: ragdolls off, the rest steps (logged once) */
    char          k_spv_dir[1100], k_hlsl[1100];
    bool          k_have_hlsl, k_prefer_source;
    double        k_t0;

    sg_buffer params, bodies, aabbs, grid_count, grid_start, grid_entries, pairs, counters, manifolds, constraints,
              color_list, contrib, body_mask, hash_keys, hash_data, body_list, mesh_tris, mesh_nodes, mesh_info,
              joints, joint_lists, cmds, cmd_results, queries, query_results, scratch, args, export_dummy, voxels,
              body_extra, cmd_stage, qry_stage, stats_rb, ed_queries, ed_results, ed_readback, hulls, islands;
    sg_bind binds[SGP_B_COUNT];

    /* convex hulls: table [max_hulls] float4 then records */
    uint32_t hull_count, hull_used;   /* used = float4s */
    sg_physics_hull_info* hull_info;
    uint32_t compound_count;
    sg_physics_compound_info* compound_info;

    /* voxel grid (static occupancy) */
    float    vox_origin[3], vox_size;
    uint32_t vox_dims[3];
    bool     vox_on;

    /* meshes (CPU bookkeeping) */
    uint32_t mesh_count, tri_used, node_used;

    /* host commands / queries pending for the next record */
    uint8_t* host_cmds;  uint32_t host_cmd_count;
    uint8_t* host_qrys;  uint32_t host_qry_count;

    /* ragdoll pool (physics_ragdoll.c) */
    uint32_t rag_body_base, rag_joint_base, rag_blocks, rag_bs, rag_slot_cap, reset_count;
    uint64_t rag_slots, rag_asset;
    bool     rag_reset_pending;
    bool     rag_off;            /* a ragdoll kernel is missing: no ragdoll work is recorded */

    /* stats ring */
    VkQueryPool ts_pool;
    /* a profiler's scope round every kernel (sg_physics_set_profile_hook): begin returns what end is given */
    sg_physics_profile_begin_fn profile_begin;
    sg_physics_profile_end_fn profile_end;
    void* profile_user;
    /* recent steps were small: the substeps' passes are recorded fused (physics.hlsl, GsFused*). SGPU_PHYSICS_FUSED=0: never. */
    bool fused;
    int fused_allowed;
    bool        ts_ok;
    uint32_t    stats_next;
    uint64_t    stats_step[STATS_SLOTS];
    uint64_t    recorded_steps;
    uint32_t    color_limit;      /* graph-colour slots recorded per pass (adaptive, last = overflow colour) */
    uint64_t    color_seen;       /* stats step the limit was last adapted from */
    uint32_t    color_calm;       /* adapted steps since the overflow colour last had contacts (the limit shrinks after 60) */
    uint32_t    jp_rounds;        /* Jones-Plassmann colouring rounds (adaptive, 2..SGP_JP_ROUNDS) */
    uint32_t    ovf_jacobi;       /* overflow colour mode: 1 Jacobi (piles), 0 serial; from recent steps */
    uint32_t    ovf_calm;         /* adapted steps since the overflow colour last needed Jacobi */

    /* contact events (sg_physics_set_contact_events): buffer layout in physics_layout.h; off = nothing recorded */
    sg_buffer   events;
    bool        ev_on;
    uint32_t    ev_parity;        /* the current pair table */
    uint32_t    ev_contact_cap, ev_stop_cap, ev_table_cap;
    uint64_t    ev_steps;         /* steps recorded with events on */
};

/* ------------------------------------------------------------------ defaults */
void sg_physics_desc_defaults(sg_physics_desc* d)
{
    memset(d, 0, sizeof *d);
    d->max_bodies = 4096;
    d->gravity[1] = -9.81f;
    d->substeps = 4;
    d->iterations = 2;
    d->relax_iterations = 1;
    d->tick_rate = 60.0f;
    d->cell_size = 2.0f;
}

void sg_physics_body_desc_defaults(sg_physics_body_desc* d)
{
    memset(d, 0, sizeof *d);
    d->type = SG_PHYSICS_DYNAMIC;
    d->shape = SG_PHYSICS_SPHERE;
    d->dims[0] = d->dims[1] = d->dims[2] = 0.5f;
    d->rotation[3] = 1.0f;
    d->entity_rotation[3] = 1.0f;
    d->friction = 0.6f;
    d->gravity_scale = 1.0f;
    d->user_id = SGP_NONE;
}

static uint32_t pow2_at_least(uint32_t v)
{
    uint32_t p = 1;
    while (p < v) p <<= 1;
    return p;
}

/* ------------------------------------------------------------------ kernel loading */
static void module_dir(char* out, size_t cap)
{
    out[0] = 0;
#ifdef _WIN32
    HMODULE mod = NULL;
    if (GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                           (LPCWSTR)(void*)&module_dir, &mod)) {
        wchar_t w[MAX_PATH];
        DWORD n = GetModuleFileNameW(mod, w, MAX_PATH);
        if (n > 0 && n < MAX_PATH) {
            char p[MAX_PATH * 3];
            WideCharToMultiByte(CP_UTF8, 0, w, -1, p, sizeof p, NULL, NULL);
            char* slash = strrchr(p, '\\');
            char* fslash = strrchr(p, '/');
            if (fslash > slash) slash = fslash;
            if (slash) *slash = 0;
            snprintf(out, cap, "%s", p);
        }
    }
#elif defined(__APPLE__) || defined(__linux__)
    /* the folder of libsgpu (a shipped game's precompiled kernels are in sgpu-shaders/physics next to it) */
    Dl_info info;
    if (dladdr((void*)&module_dir, &info) && info.dli_fname) {
        char p[PATH_MAX];
        if (!realpath(info.dli_fname, p)) snprintf(p, sizeof p, "%s", info.dli_fname);
        char* slash = strrchr(p, '/');
        if (slash) *slash = 0;
        snprintf(out, cap, "%s", p);
    }
#endif
}

static bool file_exists(const char* p)
{
    FILE* f = fopen(p, "rb");
    if (!f) return false;
    fclose(f);
    return true;
}

/* physics.hlsl for the dev fallback: env override, then next to this source file, then relative to the module */
static bool find_hlsl(char* out, size_t cap)
{
    const char* env = getenv("SGPU_PHYSICS_HLSL");
    if (env && file_exists(env)) { snprintf(out, cap, "%s", env); return true; }
    char here[1024];
    snprintf(here, sizeof here, "%s", __FILE__);
    for (char* c = here; *c; c++) if (*c == '\\') *c = '/';
    char* s = strrchr(here, '/');
    if (s) {
        *s = 0;
        snprintf(out, cap, "%s/../../shaders/physics/physics.hlsl", here);
        if (file_exists(out)) return true;
    }
    char dir[1024];
    module_dir(dir, sizeof dir);
    const char* rel[] = { "/../shaders/physics/physics.hlsl", "/../../shaders/physics/physics.hlsl" };
    for (int i = 0; i < 2; i++) {
        snprintf(out, cap, "%s%s", dir, rel[i]);
        if (file_exists(out)) return true;
    }
    return false;
}

/* the web build's physics kernels for browsers' shader compilers: the per-class narrowphase (dispatch_narrowphase) and
   CcdClampWeb (one call site for the shape casts); natively with SGPU_NARROW_VARIANTS=1 (tests compare them) */
static bool narrow_variants(void)
{
#ifdef __EMSCRIPTEN__
    return true;
#else
    static int env = -1;
    if (env < 0) env = getenv("SGPU_NARROW_VARIANTS") != NULL;
    return env != 0;
#endif
}

/* where the kernels come from: the precompiled SPIR-V next to the module (or SGPU_PHYSICS_SHADER_DIR), else physics.hlsl
   through dxc (the dev fallback; SGPU_PHYSICS_FROM_SOURCE=1 prefers it) */
static void kernels_prepare(sg_physics* p)
{
    const char* env_dir = getenv("SGPU_PHYSICS_SHADER_DIR");
    const char* from_source = getenv("SGPU_PHYSICS_FROM_SOURCE");
    p->k_prefer_source = from_source && from_source[0] == '1' && p->ctx->tool_dir[0];
    if (env_dir && env_dir[0]) snprintf(p->k_spv_dir, sizeof p->k_spv_dir, "%s", env_dir);
    else if (sg_vfs_kernel_dir()) snprintf(p->k_spv_dir, sizeof p->k_spv_dir, "%s", sg_vfs_kernel_dir());   /* sg_set_file_system */
    else {
        char dir[1024];
        module_dir(dir, sizeof dir);
        snprintf(p->k_spv_dir, sizeof p->k_spv_dir, "%s/sgpu-shaders/physics", dir);
    }
    p->k_hlsl[0] = 0;
    p->k_have_hlsl = false;
}

static bool kernel_wanted(uint32_t k)
{
#ifdef __EMSCRIPTEN__
    if (k == K_QueryRun) return false;   /* the web build runs the per-kind variants (dispatch_query_run) */
    if (k == K_Narrowphase || k == K_CcdClamp) return false;   /* and the per-class narrowphase, CcdClampWeb */
#else
    if (((k >= K_NarrowphasePrim && k <= K_NarrowphaseVox) || k == K_CcdClampWeb) && !narrow_variants()) return false;
#endif
    return true;
}

/* one kernel's pipeline into *out (any thread; the error text into err) */
static sg_result kernel_load_one(sg_physics* p, uint32_t k, sg_pipeline* out, char* err, size_t err_cap)
{
    sg_context* ctx = p->ctx;
    const char* name = sgp_kernel_names[k];
    sg_spirv spv = { 0 };
    sg_result r = SG_ERROR;
    if (!p->k_prefer_source) {
        char path[1300];
        snprintf(path, sizeof path, "%s/%s.spv", p->k_spv_dir, name);
        if (file_exists(path)) r = sg_spirv_load_file(path, &spv);
        if (r == SG_OK) InterlockedIncrement(&p->k_precompiled);
    }
    if (r != SG_OK) {
        if (!p->k_have_hlsl) {   /* (the loader threads start after kernels_prepare; the first miss finds the source) */
            char hlsl[1100];
            if (find_hlsl(hlsl, sizeof hlsl)) { snprintf(p->k_hlsl, sizeof p->k_hlsl, "%s", hlsl); p->k_have_hlsl = true; }
        }
        if (!p->k_have_hlsl) {
            snprintf(err, err_cap, "physics: no precompiled %s.spv in %s and physics.hlsl not found (run node shaders/physics/build.mjs)", name, p->k_spv_dir);
            return SG_ERROR_IO;
        }
        char* diag = NULL;
        r = sg_compile_hlsl(ctx, p->k_hlsl, name, "comp", NULL, &spv, &diag);
        if (r != SG_OK) {
            snprintf(err, err_cap, "physics: kernel %s failed to compile (%s): %.400s", name, p->k_hlsl, diag ? diag : "compile failed");
            free(diag);
            return SG_ERROR_COMPILE;
        }
        free(diag);
        InterlockedIncrement(&p->k_compiled);
    }
    sg_binding_layout layout[SGP_B_COUNT];
    for (uint32_t i = 0; i < SGP_B_COUNT; i++) {
        layout[i].binding = i;
        layout[i].kind = i == SGP_B_PARAMS ? SG_BIND_UNIFORM_BUFFER : SG_BIND_STORAGE_BUFFER;
    }
    r = sg_compute_pipeline_create(ctx, &spv, name, layout, SGP_B_COUNT, sizeof(sgp_push), out);
    sg_spirv_free(&spv);
    if (r != SG_OK) snprintf(err, err_cap, "physics: kernel %s pipeline: %s", name, sg_last_error());
    return r;
}

static void kernels_loaded_log(sg_physics* p)
{
    if (p->k_compiled == 0) snprintf(p->shader_source, sizeof p->shader_source, "precompiled %s", p->k_spv_dir);
    else snprintf(p->shader_source, sizeof p->shader_source, "compiled %s (%ld precompiled)", p->k_hlsl, (long)p->k_precompiled);
    sg_log(p->ctx, SG_LOG_DEBUG, "physics: kernels %s", p->shader_source);
}

/* the ragdoll kernels are optional: without one (a driver or a SPIR-V to WGSL translation that rejects it) the world
   steps with ragdolls off instead of not at all */
static bool kernel_optional(uint32_t k) { return k == K_RagdollCommands || k == K_RagdollTick || k == K_RagdollTrack || k == K_RagdollExport; }

static sg_result load_kernels(sg_physics* p)
{
    kernels_prepare(p);
    for (uint32_t k = 0; k < K_COUNT; k++) {
        if (!kernel_wanted(k)) continue;
        char err[600];
        sg_result r = kernel_load_one(p, k, &p->k[k], err, sizeof err);
        if (r != SG_OK && kernel_optional(k)) {
            if (!p->rag_off) sg_log(p->ctx, SG_LOG_ERROR, "%s (ragdolls are off, the rest of physics runs)", err);
            p->rag_off = true;
            continue;
        }
        if (r != SG_OK) { sg_log(p->ctx, SG_LOG_ERROR, "%s", err); return sg_fail(r, "%s", err); }
    }
    kernels_loaded_log(p);
    return SG_OK;
}

/* ---- SG_PHYSICS_ASYNC_KERNELS: the pipelines on a few loader threads (each takes the next kernel: precompiled SPIR-V or a
   dxc compile, then the driver's pipeline creation), the world usable as soon as sg_physics_ready adopts them. The
   first frame of a fresh cache used to compile all 69 with dxc on the main thread (a minute under the components'
   driver compiles); now it starts at once and the step begins a few seconds later. */
static DWORD WINAPI kernels_thread(void* arg)
{
    sg_physics* p = arg;
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    LONG slot = InterlockedIncrement(&p->k_thread_slot) - 1;
    if (slot >= 0 && slot < 4) sg_compile_thread_child(&p->k_child[slot]);
    for (;;) {
        if (p->k_cancel) break;
        LONG k = InterlockedIncrement(&p->k_next) - 1;
        if (k >= (LONG)K_COUNT) break;
        if (!kernel_wanted((uint32_t)k)) continue;
        char err[600];
        if (kernel_load_one(p, (uint32_t)k, &p->k_staged[k], err, sizeof err) != SG_OK) {
            if (kernel_optional((uint32_t)k)) { if (!p->rag_off) snprintf(p->k_rag_error, sizeof p->k_rag_error, "%s", err); p->rag_off = true; }
            else if (InterlockedCompareExchange(&p->k_fail, 1, 0) == 0) snprintf(p->k_error, sizeof p->k_error, "%s", err);
        }
    }
    sg_compile_thread_child(NULL);
    if (InterlockedDecrement(&p->k_active) == 0) InterlockedExchange(&p->k_state, p->k_fail ? 3 : 2);
    return 0;
}

static sg_result load_kernels_async(sg_physics* p)
{
    kernels_prepare(p);
    p->k_t0 = sg_time_seconds();
    p->k_next = 0; p->k_fail = 0; p->k_active = 0;
    p->k_cancel = 0; p->k_thread_slot = 0;
    InterlockedExchange(&p->k_state, 1);
    uint32_t n = 4;
    for (uint32_t i = 0; i < n; i++) {
        InterlockedIncrement(&p->k_active);
        HANDLE th = CreateThread(NULL, 0, kernels_thread, p, 0, NULL);
        if (!th) { InterlockedDecrement(&p->k_active); break; }
        p->k_threads[p->k_thread_count++] = th;
    }
    if (!p->k_thread_count) { InterlockedExchange(&p->k_state, 0); return load_kernels(p); }   /* no thread: synchronous */
    return SG_OK;
}

static void kernels_join(sg_physics* p)
{
    for (uint32_t i = 0; i < p->k_thread_count; i++) { WaitForSingleObject(p->k_threads[i], INFINITE); CloseHandle(p->k_threads[i]); }
    p->k_thread_count = 0;
}

/* the world is going away while its kernels are still being compiled: the loaders take no further kernel, and the
   compiler each one waits for is killed (a kernel can be seconds of dxc; joining them all used to hold
   sg_game_destroy for 7 to 12 s). A killed compile fails like any other: its temporary file is deleted, the SPIR-V
   cache only ever receives finished files by rename. */
static void kernels_cancel(sg_physics* p)
{
    if (!p->k_thread_count) return;
    InterlockedExchange(&p->k_cancel, 1);
    for (uint32_t i = 0; i < p->k_thread_count; i++) {
        while (WaitForSingleObject(p->k_threads[i], 5) == WAIT_TIMEOUT)
            for (uint32_t c = 0; c < 4; c++) {
                void* proc = p->k_child[c];
                if (proc) TerminateProcess((HANDLE)proc, 1);
            }
        CloseHandle(p->k_threads[i]);
    }
    p->k_thread_count = 0;
}

bool sg_physics_ready(sg_physics* p)
{
    if (!p) return false;
    LONG s = p->k_state;
    if (s == 0) return true;
    if (s == 1) return false;
    kernels_join(p);
    if (s == 2) {
        for (uint32_t k = 0; k < K_COUNT; k++) { p->k[k] = p->k_staged[k]; memset(&p->k_staged[k], 0, sizeof p->k_staged[k]); }
        kernels_loaded_log(p);
        if (p->rag_off) sg_log(p->ctx, SG_LOG_ERROR, "%s (ragdolls are off, the rest of physics runs)", p->k_rag_error);
        sg_log(p->ctx, SG_LOG_INFO, "physics: kernels ready in %.1f s (%ld precompiled, %ld compiled); the world steps from here",
               sg_time_seconds() - p->k_t0, (long)p->k_precompiled, (long)p->k_compiled);
        InterlockedExchange(&p->k_state, 0);
        return true;
    }
    if (s == 3) {   /* failed: logged once, the world never steps */
        sg_log(p->ctx, SG_LOG_ERROR, "%s", p->k_error);
        InterlockedExchange(&p->k_state, 4);
    }
    return false;
}

static bool kernels_ready(sg_physics* p) { return p->k_state == 0; }

/* ------------------------------------------------------------------ buffers */
static sg_result make_buf(sg_physics* p, sg_buffer* b, VkDeviceSize size, VkBufferUsageFlags usage, sg_mem_kind kind)
{
    if (size < 16) size = 16;
    size = (size + 15) & ~(VkDeviceSize)15;
    return sg_buffer_create(p->ctx, size, usage, kind, b);
}

/* ------------------------------------------------------------------ contact events (physics_layout.h) */
/* blocking: header, both pair tables empty, no records, list heads empty */
static sg_result events_init(sg_physics* p)
{
    uint32_t hdr[SGP_EV_HEADER] = { 0 };
    hdr[EVH_CONTACT_CAP] = p->ev_contact_cap;
    hdr[EVH_STOP_CAP] = p->ev_stop_cap;
    hdr[EVH_TABLE_CAP] = p->ev_table_cap;
    hdr[EVH_BODY_CAP] = p->desc.max_bodies;
    hdr[EVH_O_TABLE] = SGP_EV_HEADER;
    hdr[EVH_O_CONTACTS] = hdr[EVH_O_TABLE] + 2 * p->ev_table_cap * SGP_EV_SLOT_WORDS;
    hdr[EVH_O_STOPS] = hdr[EVH_O_CONTACTS] + p->ev_contact_cap * SGP_EV_CONTACT_WORDS;
    hdr[EVH_O_HEADS] = hdr[EVH_O_STOPS] + p->ev_stop_cap * SGP_EV_STOP_WORDS;
    sg_result r = sg_immediate_fill(p->ctx, &p->events, 0, p->events.size, 0xFFFFFFFFu);
    if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->events, 0, hdr, sizeof hdr);
    p->ev_parity = 0;
    return r;
}

static uint64_t events_bytes(const sg_physics* p, uint32_t contacts, uint32_t table)
{
    return 4ull * (SGP_EV_HEADER + 2ull * table * SGP_EV_SLOT_WORDS + (uint64_t)contacts * (SGP_EV_CONTACT_WORDS + SGP_EV_STOP_WORDS) +
                   p->desc.max_bodies);
}

sg_result sg_physics_set_contact_events(sg_physics* p, uint32_t capacity)
{
    if (!p) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_set_contact_events: no world");
    if (!capacity) { p->ev_on = false; return SG_OK; }
    if (capacity > (1u << 20)) capacity = 1u << 20;
    if (p->events.buffer && capacity <= p->ev_contact_cap) { p->ev_on = true; return SG_OK; }
    uint32_t table = 64;
    while (table < 2 * capacity) table <<= 1;
    if (p->events.buffer) { vkDeviceWaitIdle(p->ctx->device); sg_buffer_destroy(p->ctx, &p->events); }
    sg_result r = make_buf(p, &p->events, events_bytes(p, capacity, table), VK_BUFFER_USAGE_STORAGE_BUFFER_BIT, SG_MEM_GPU);   /* plain heap on the web: gameplay only reads it (through its address), the kernels' atomics bind it as a slot */
    if (r != SG_OK) return r;
    p->ev_contact_cap = p->ev_stop_cap = capacity;
    p->ev_table_cap = table;
    r = events_init(p);
    p->ev_on = r == SG_OK;
    return r;
}

uint64_t sg_physics_contact_events_address(sg_physics* p) { return p && p->ev_on ? p->events.address : 0; }
uint64_t sg_physics_event_steps(sg_physics* p) { return p ? p->ev_steps : 0; }

sg_result sg_physics_read_contact_events(sg_physics* p, uint32_t* out, uint32_t max_words, uint32_t* words)
{
    if (words) *words = 0;
    if (!p || !p->events.buffer) return sg_fail(SG_ERROR_INVALID_ARG, "physics: contact events are off");
    uint32_t n = (uint32_t)(p->events.size / 4);
    if (n > max_words) n = max_words;
    vkDeviceWaitIdle(p->ctx->device);
    sg_result r = sg_immediate_download(p->ctx, &p->events, 0, out, (VkDeviceSize)n * 4);
    if (r == SG_OK && words) *words = n;
    return r;
}

/* after the solve: this step's touching pairs, starts and stops (see EventClear / EventContacts / EventStops) */
static void dispatch(sg_physics* p, VkCommandBuffer cmd, int k, const sgp_push* ps, uint32_t groups);
static void dispatch_ind(sg_physics* p, VkCommandBuffer cmd, int k, const sgp_push* ps, uint32_t slot);
static void record_events(sg_physics* p, VkCommandBuffer cmd)
{
    if (!p->ev_on || !p->events.buffer) return;
    p->binds[SGP_B_EXPORT].buffer = &p->events;
    p->binds[SGP_B_EXPORT].offset = 0;
    sgp_push ps;
    memset(&ps, 0, sizeof ps);
    ps.u[0] = p->ev_parity;
    ps.u[1] = (uint32_t)p->events.address;
    ps.u[2] = (uint32_t)(p->events.address >> 32);
    uint32_t n = p->ev_table_cap > p->desc.max_bodies ? p->ev_table_cap : p->desc.max_bodies;
    dispatch(p, cmd, K_EventClear, &ps, (n + 63) / 64);
    if (p->desc.flags & SG_PHYSICS_DETERMINISTIC) {   /* the same sub-manifold writes each pair's record every run */
        ps.u[3] = 1;
        dispatch_ind(p, cmd, K_EventClaim, &ps, SGA_PAIRS);
    }
    dispatch_ind(p, cmd, K_EventContacts, &ps, SGA_PAIRS);
    dispatch(p, cmd, K_EventStops, &ps, (p->ev_table_cap + 63) / 64);
    p->binds[SGP_B_EXPORT].buffer = &p->export_dummy;
    p->ev_parity ^= 1u;
    p->ev_steps++;
}

static sg_result create_buffers(sg_physics* p)
{
    const sg_physics_desc* d = &p->desc;
    uint32_t nb = d->max_bodies, pc = p->pair_cap, nj = d->max_joints ? d->max_joints : 1;
    VkBufferUsageFlags st = VK_BUFFER_USAGE_STORAGE_BUFFER_BIT;
    struct { sg_buffer* b; VkDeviceSize size; VkBufferUsageFlags usage; sg_mem_kind kind; } list[] = {
        { &p->params, sizeof(sgp_params), VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT, SG_MEM_GPU },
        { &p->bodies, (VkDeviceSize)nb * SGP_BODY_FLOATS * 4, st, SG_MEM_GPU },
        { &p->aabbs, (VkDeviceSize)nb * 24, st, SG_MEM_GPU },
        { &p->grid_count, (VkDeviceSize)p->grid_cap * 4, st, SG_MEM_GPU },
        { &p->grid_start, (VkDeviceSize)(p->grid_cap + 1) * 4, st, SG_MEM_GPU },
        { &p->grid_entries, (VkDeviceSize)p->entry_cap * 4, st, SG_MEM_GPU },
        { &p->pairs, (VkDeviceSize)pc * 8, st, SG_MEM_GPU },
        { &p->counters, ((VkDeviceSize)SGP_EMAP_PAIRS + 2 * (VkDeviceSize)p->emap_cap) * 4, st | SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU },
        { &p->manifolds, (VkDeviceSize)pc * MANIFOLD_STRIDE * 4, st, SG_MEM_GPU },
        { &p->constraints, (VkDeviceSize)pc * CON_STRIDE * 4, st, SG_MEM_GPU },
        { &p->color_list, d->solver == SG_PHYSICS_SOLVER_GRAPH_COLOR ? (VkDeviceSize)COLOR_SLOTS * pc * 4 : 16, st, SG_MEM_GPU },
        { &p->contrib, (VkDeviceSize)pc * WARM_STRIDE * 4, st, SG_MEM_GPU },
        { &p->body_mask, (VkDeviceSize)nb * 4, st, SG_MEM_GPU },
        { &p->hash_keys, (VkDeviceSize)p->hash_cap * 4, st, SG_MEM_GPU },
        { &p->hash_data, (VkDeviceSize)p->hash_cap * HASH_STRIDE * 4, st, SG_MEM_GPU },
        { &p->body_list, (VkDeviceSize)nb * BODY_LIST_CAP * 4, st, SG_MEM_GPU },   /* Jacobi, and graph colour's overflow colour */
        { &p->mesh_tris, (VkDeviceSize)p->max_tris * 36, st, SG_MEM_GPU },
        { &p->mesh_nodes, (VkDeviceSize)p->max_nodes * 32, st, SG_MEM_GPU },
        { &p->mesh_info, (VkDeviceSize)d->max_meshes * 16, st, SG_MEM_GPU },
        { &p->joints, (VkDeviceSize)nj * JOINT_FLOATS * 4, st, SG_MEM_GPU },
        { &p->joint_lists, ((VkDeviceSize)JOINT_COLORS * nj + nb + nj) * 4, st, SG_MEM_GPU },
        { &p->cmds, 16 + (VkDeviceSize)d->max_commands * SGP_CMD_WORDS4 * 16, st | SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU },
        { &p->cmd_results, (VkDeviceSize)d->max_commands * 16, st, SG_MEM_GPU },
        { &p->queries, 16 + (VkDeviceSize)d->max_queries * SGP_QUERY_WORDS4 * 16, st | SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU },
        { &p->query_results, (VkDeviceSize)d->max_queries * SGP_RESULT_WORDS4 * 16, st, SG_MEM_GPU },
        { &p->scratch, ((VkDeviceSize)SCR_FREE + 8 * (VkDeviceSize)nb) * 4, st, SG_MEM_GPU },   /* free stack, ragdoll stack, 6 set-winner words per body (physics_cmd.hlsli) */
        { &p->args, SGA_COUNT * 16, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT, SG_MEM_GPU },
        { &p->export_dummy, 256, st, SG_MEM_GPU },
        { &p->voxels, 16, st, SG_MEM_GPU },
        { &p->body_extra, (VkDeviceSize)nb * 32, st, SG_MEM_GPU },
        { &p->islands, (VkDeviceSize)nb * 8, st, SG_MEM_GPU },
        { &p->hulls, ((VkDeviceSize)d->max_hulls * (1 + SGP_HULL_RECORD_MAX) + (VkDeviceSize)d->max_compounds * (3 + 3 * SGP_COMPOUND_MAX_CHILDREN)) * 16, st, SG_MEM_GPU },
        { &p->cmd_stage, (VkDeviceSize)d->max_commands * SGP_CMD_WORDS4 * 16, st, SG_MEM_GPU },
        { &p->qry_stage, (VkDeviceSize)d->max_queries * SGP_QUERY_WORDS4 * 16, st, SG_MEM_GPU },
        { &p->ed_queries, 16 + 64 * SGP_QUERY_WORDS4 * 16, st | SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU },
        { &p->ed_results, 64 * SGP_RESULT_WORDS4 * 16, st, SG_MEM_GPU },
        { &p->ed_readback, 64 * SGP_RESULT_WORDS4 * 16, 0, SG_MEM_READBACK },
        { &p->stats_rb, (VkDeviceSize)STATS_SLOTS * SGC_COUNT * 4, st, SG_MEM_READBACK },
    };
    for (size_t i = 0; i < sizeof list / sizeof list[0]; i++) {
        sg_result r = make_buf(p, list[i].b, list[i].size, list[i].usage, list[i].kind);
        if (r != SG_OK) return r;
    }

    sg_buffer* table[SGP_B_COUNT] = {
        [SGP_B_PARAMS] = &p->params, [SGP_B_BODIES] = &p->bodies, [SGP_B_AABBS] = &p->aabbs,
        [SGP_B_GRID_COUNT] = &p->grid_count, [SGP_B_GRID_START] = &p->grid_start, [SGP_B_GRID_ENTRIES] = &p->grid_entries,
        [SGP_B_PAIRS] = &p->pairs, [SGP_B_COUNTERS] = &p->counters, [SGP_B_MANIFOLDS] = &p->manifolds,
        [SGP_B_CONSTRAINTS] = &p->constraints, [SGP_B_COLOR_LIST] = &p->color_list, [SGP_B_CONTRIB] = &p->contrib,
        [SGP_B_BODY_MASK] = &p->body_mask, [SGP_B_HASH_KEYS] = &p->hash_keys, [SGP_B_HASH_DATA] = &p->hash_data,
        [SGP_B_BODY_LIST] = &p->body_list, [SGP_B_MESH_TRIS] = &p->mesh_tris, [SGP_B_MESH_NODES] = &p->mesh_nodes,
        [SGP_B_MESH_INFO] = &p->mesh_info, [SGP_B_JOINTS] = &p->joints, [SGP_B_JOINT_LISTS] = &p->joint_lists,
        [SGP_B_CMDS] = &p->cmds, [SGP_B_CMD_RESULTS] = &p->cmd_results, [SGP_B_QUERIES] = &p->queries,
        [SGP_B_QUERY_RESULTS] = &p->query_results, [SGP_B_SCRATCH] = &p->scratch, [SGP_B_ARGS] = &p->args,
        [SGP_B_EXPORT] = &p->export_dummy, [SGP_B_VOXELS] = &p->voxels, [SGP_B_BODY_EXTRA] = &p->body_extra,
        [SGP_B_HULLS] = &p->hulls, [SGP_B_ISLANDS] = &p->islands,
    };
    for (uint32_t i = 0; i < SGP_B_COUNT; i++) p->binds[i] = (sg_bind){ .binding = i, .buffer = table[i] };
    return SG_OK;
}

/* clears all simulation state; bodies free; meshes untouched */
static sg_result reset_state(sg_physics* p)
{
    sg_context* ctx = p->ctx;
    uint32_t nb = p->desc.max_bodies;
    float* bodies = calloc((size_t)nb * SGP_BODY_FLOATS, 4);
    float* extra = calloc((size_t)nb * 8, 4);
    if (!bodies || !extra) { free(bodies); free(extra); return sg_fail(SG_ERROR, "physics: out of memory"); }
    for (uint32_t b = 0; b < nb; b++) {
        bodies[b * SGP_BODY_FLOATS + BO_TYPE] = -1.0f;
        bodies[b * SGP_BODY_FLOATS + BO_ROT + 3] = 1.0f;
        bodies[b * SGP_BODY_FLOATS + BO_DROT + 3] = 1.0f;
        extra[b * 8 + 7] = 1.0f;
    }
    sg_result r = sg_immediate_upload(ctx, &p->bodies, 0, bodies, (VkDeviceSize)nb * SGP_BODY_FLOATS * 4);
    if (r == SG_OK) r = sg_immediate_upload(ctx, &p->body_extra, 0, extra, (VkDeviceSize)nb * 32);
    free(bodies);
    free(extra);
    if (r != SG_OK) return r;

    sg_buffer* zero[] = { &p->aabbs, &p->grid_count, &p->grid_start, &p->pairs, &p->counters, &p->manifolds,
                          &p->constraints, &p->contrib, &p->body_mask, &p->body_list, &p->joints, &p->joint_lists,
                          &p->cmd_results, &p->query_results, &p->scratch, &p->args, &p->hash_data, &p->color_list,
                          &p->grid_entries };
    for (size_t i = 0; i < sizeof zero / sizeof zero[0]; i++)
        if ((r = sg_immediate_fill(ctx, zero[i], 0, zero[i]->size, 0)) != SG_OK) return r;
    if ((r = sg_immediate_fill(ctx, &p->hash_keys, 0, p->hash_keys.size, 0xFFFFFFFFu)) != SG_OK) return r;
    if ((r = sg_immediate_upload(ctx, &p->counters, SGP_EMAP * 4, &p->emap_cap, 4)) != SG_OK) return r;
    uint32_t ch[4] = { 0, p->desc.max_commands, 0, 0 };
    uint32_t qh[4] = { 0, p->desc.max_queries, 0, 0 };
    if ((r = sg_immediate_upload(ctx, &p->cmds, 0, ch, 16)) != SG_OK) return r;
    if ((r = sg_immediate_upload(ctx, &p->queries, 0, qh, 16)) != SG_OK) return r;
    p->host_cmd_count = p->host_qry_count = 0;
    p->reset_count++;
    p->rag_reset_pending = true;
    if (p->events.buffer && (r = events_init(p)) != SG_OK) return r;   /* no stale pairs across a reset */
    if (p->rag_blocks) {
        /* pool above the allocator limits (stored + 1; 0 = no limit), fresh bump counters, every block free */
        uint32_t lim[5] = { p->rag_body_base + 1, p->rag_joint_base + 1, 0, 0, p->rag_blocks };
        if ((r = sg_immediate_upload(ctx, &p->counters, SGC_ALLOC_LIMIT * 4, lim, sizeof lim)) != SG_OK) return r;
        uint32_t geom[2] = { p->rag_blocks, p->rag_bs };   /* CmdFinish shrinks SGC_RAG_HWM to the blocks in use */
        if ((r = sg_immediate_upload(ctx, &p->counters, SGC_RAG_BLOCKS * 4, geom, sizeof geom)) != SG_OK) return r;
        uint32_t* stack = malloc((size_t)p->rag_blocks * 4);
        if (!stack) return sg_fail(SG_ERROR, "physics: out of memory");
        for (uint32_t i = 0; i < p->rag_blocks; i++) stack[i] = p->rag_blocks - 1 - i;   /* pops hand out block 0 first */
        r = sg_immediate_upload(ctx, &p->scratch, ((VkDeviceSize)SCR_FREE + nb) * 4, stack, (VkDeviceSize)p->rag_blocks * 4);
        free(stack);
        if (r != SG_OK) return r;
    }
    return SG_OK;
}

static void params_for(sg_physics* p, float dt, sgp_params* o);

/* parameters are rewritten by every record_step; this makes export/query passes valid before the first step */
static sg_result upload_params(sg_physics* p)
{
    sgp_params prm;
    params_for(p, 1.0f / p->desc.tick_rate, &prm);
    return sg_immediate_upload(p->ctx, &p->params, 0, &prm, sizeof prm);
}

sg_result sg_physics_create(sg_context* ctx, const sg_physics_desc* desc, sg_physics** out)
{
    if (!ctx || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_create: null argument");
    *out = NULL;
    sg_physics* p = calloc(1, sizeof *p);
    if (!p) return sg_fail(SG_ERROR, "physics: out of memory");
    p->ctx = ctx;
    if (desc) p->desc = *desc;
    else sg_physics_desc_defaults(&p->desc);
    sg_physics_desc* d = &p->desc;
    if (!d->max_bodies) d->max_bodies = 4096;
    if (d->max_bodies > 262144) d->max_bodies = 262144;
    if (!d->max_mesh_triangles) d->max_mesh_triangles = 65536;
    if (!d->max_meshes) d->max_meshes = 64;
    if (!d->max_hulls) d->max_hulls = 256;
    if (!d->max_compounds) d->max_compounds = 256;
    if (!d->max_commands) d->max_commands = 8192;
    if (!d->max_queries) d->max_queries = 1024;
    if (!d->substeps) d->substeps = 4;
    if (!d->iterations) d->iterations = 2;
    if (!d->relax_iterations) d->relax_iterations = 1;
    if (d->tick_rate <= 0) d->tick_rate = 60.0f;
    if (d->cell_size <= 0) d->cell_size = 2.0f;
    if (d->max_linear_speed <= 0) d->max_linear_speed = 400.0f;
    if (d->sleep_velocity <= 0) d->sleep_velocity = 0.08f;
    if (!d->sleep_steps) d->sleep_steps = 30;
    if (d->solver > SG_PHYSICS_SOLVER_JACOBI) d->solver = SG_PHYSICS_SOLVER_GRAPH_COLOR;
    if (d->ragdoll_block_size > 64) d->ragdoll_block_size = 64;
    if (!d->ragdoll_block_size) d->ragdoll_blocks = 0;
    if (d->ragdoll_blocks && d->max_bodies + d->ragdoll_blocks * d->ragdoll_block_size > 262144)
        d->ragdoll_blocks = (262144 - d->max_bodies) / d->ragdoll_block_size;
    p->rag_body_base = d->max_bodies;
    p->rag_joint_base = d->max_joints;
    p->rag_blocks = d->ragdoll_blocks;
    p->rag_bs = d->ragdoll_blocks ? d->ragdoll_block_size : 0;
    d->max_bodies += p->rag_blocks * p->rag_bs;
    d->max_joints += p->rag_blocks * p->rag_bs;

    p->pair_cap = d->max_pairs ? d->max_pairs : 6 * d->max_bodies;
    p->hash_cap = pow2_at_least(2 * p->pair_cap);
    p->grid_cap = pow2_at_least(2 * d->max_bodies);
    if (p->grid_cap < 1024) p->grid_cap = 1024;
    if (p->grid_cap > SGP_SCAN_BLOCK * 1024) p->grid_cap = SGP_SCAN_BLOCK * 1024;
    /* a body under SGP_LARGE_CELLS cells inserts at most that many entries; with cell_size >= 2x the body (the
       default 2 m cell for ~1 m bodies) it is <= 8, so 32 per body leaves room for mixed sizes */
    p->entry_cap = 32 * d->max_bodies + 4096;
    p->emap_cap = pow2_at_least(2 * d->max_bodies);
    p->max_tris = d->max_mesh_triangles;
    p->max_nodes = 2 * d->max_mesh_triangles + 2 * d->max_meshes;

    p->color_limit = COLOR_SLOTS;
    p->jp_rounds = SGP_JP_ROUNDS;
    p->color_calm = 60;   /* a scene that starts calm sheds the unused colours at once */
    p->hull_info = calloc(d->max_hulls, sizeof(sg_physics_hull_info));
    p->compound_info = calloc(d->max_compounds, sizeof(sg_physics_compound_info));
    p->hull_used = d->max_hulls + d->max_compounds;   /* records start after the hull + compound tables */
    p->host_cmds = malloc((size_t)d->max_commands * SGP_CMD_WORDS4 * 16);
    p->host_qrys = malloc((size_t)d->max_queries * SGP_QUERY_WORDS4 * 16);
    sg_result r = (p->host_cmds && p->host_qrys) ? SG_OK : sg_fail(SG_ERROR, "physics: out of memory");
    if (r == SG_OK) r = create_buffers(p);
    if (r == SG_OK) r = (d->flags & SG_PHYSICS_ASYNC_KERNELS) ? load_kernels_async(p) : load_kernels(p);
    if (r == SG_OK) r = reset_state(p);
    if (r == SG_OK) r = sg_immediate_fill(ctx, &p->mesh_info, 0, p->mesh_info.size, 0);
    if (r == SG_OK) r = sg_immediate_fill(ctx, &p->hulls, 0, p->hulls.size, 0);
    if (r == SG_OK) r = upload_params(p);
    if (r == SG_OK && !(d->flags & SG_PHYSICS_NO_TIMESTAMP)) {
        VkQueryPoolCreateInfo qi = { .sType = VK_STRUCTURE_TYPE_QUERY_POOL_CREATE_INFO, .queryType = VK_QUERY_TYPE_TIMESTAMP,
                                     .queryCount = STATS_SLOTS * 2 };
        p->ts_ok = ctx->timestamp_period > 0 && vkCreateQueryPool(ctx->device, &qi, NULL, &p->ts_pool) == VK_SUCCESS;
        if (p->ts_ok) {
            VkCommandBuffer cmd;
            if (sg_immediate_begin(ctx, &cmd) == SG_OK) {
                vkCmdResetQueryPool(cmd, p->ts_pool, 0, STATS_SLOTS * 2);
                sg_immediate_end(ctx, cmd);
            }
        }
    }
    if (r != SG_OK) {
        sg_physics_destroy(p);
        return r;
    }
    *out = p;
    return SG_OK;
}

void sg_physics_destroy(sg_physics* p)
{
    if (!p) return;
    sg_context* ctx = p->ctx;
    kernels_cancel(p);   /* loader threads still compiling / creating pipelines: stop them, then drop what they made */
    vkDeviceWaitIdle(ctx->device);
    for (uint32_t k = 0; k < K_COUNT; k++) if (p->k[k].pipeline) sg_pipeline_destroy(ctx, &p->k[k]);
    for (uint32_t k = 0; k < K_COUNT; k++) if (p->k_staged[k].pipeline) sg_pipeline_destroy(ctx, &p->k_staged[k]);
    sg_buffer* bufs[] = { &p->params, &p->bodies, &p->aabbs, &p->grid_count, &p->grid_start, &p->grid_entries, &p->pairs,
                          &p->counters, &p->manifolds, &p->constraints, &p->color_list, &p->contrib, &p->body_mask,
                          &p->hash_keys, &p->hash_data, &p->body_list, &p->mesh_tris, &p->mesh_nodes, &p->mesh_info,
                          &p->joints, &p->joint_lists, &p->cmds, &p->cmd_results, &p->queries, &p->query_results,
                          &p->scratch, &p->args, &p->export_dummy, &p->voxels, &p->body_extra, &p->cmd_stage, &p->qry_stage, &p->stats_rb, &p->ed_queries, &p->ed_results, &p->ed_readback, &p->hulls, &p->islands,
                          &p->events };
    for (size_t i = 0; i < sizeof bufs / sizeof bufs[0]; i++) if (bufs[i]->buffer) sg_buffer_destroy(ctx, bufs[i]);
    if (p->ts_pool) vkDestroyQueryPool(ctx->device, p->ts_pool, NULL);
    free(p->host_cmds);
    free(p->host_qrys);
    free(p->hull_info);
    free(p->compound_info);
    free(p);
}

const char* sg_physics_shader_source(sg_physics* p) { return p ? p->shader_source : ""; }

/* ------------------------------------------------------------------ mass properties (mirrors physics_cmd.hlsli) */
static void quat_rotate(const float q[4], const float v[3], float out[3])
{
    float tx = 2.0f * (q[1] * v[2] - q[2] * v[1]);
    float ty = 2.0f * (q[2] * v[0] - q[0] * v[2]);
    float tz = 2.0f * (q[0] * v[1] - q[1] * v[0]);
    out[0] = v[0] + q[3] * tx + (q[1] * tz - q[2] * ty);
    out[1] = v[1] + q[3] * ty + (q[2] * tx - q[0] * tz);
    out[2] = v[2] + q[3] * tz + (q[0] * ty - q[1] * tx);
}

static void quat_normalize(const float in[4], float out[4])
{
    float l = sqrtf(in[0] * in[0] + in[1] * in[1] + in[2] * in[2] + in[3] * in[3]);
    if (l < 1e-12f) { out[0] = out[1] = out[2] = 0; out[3] = 1; return; }
    for (int i = 0; i < 4; i++) out[i] = in[i] / l;
}

static void shape_mass(uint32_t shape, const float d[3], float* volume, float inertia[3])
{
    const float pi = 3.14159265f;
    if (shape == SG_PHYSICS_BOX) {
        float m = 8.0f * d[0] * d[1] * d[2];
        *volume = m;
        inertia[0] = m / 3.0f * (d[1] * d[1] + d[2] * d[2]);
        inertia[1] = m / 3.0f * (d[0] * d[0] + d[2] * d[2]);
        inertia[2] = m / 3.0f * (d[0] * d[0] + d[1] * d[1]);
    } else if (shape == SG_PHYSICS_CAPSULE) {
        float r = d[0], hh = d[1], len = 2.0f * hh;
        float mCyl = pi * r * r * len, mSph = 4.0f / 3.0f * pi * r * r * r;
        *volume = mCyl + mSph;
        float perp = mCyl * (len * len / 12.0f + r * r / 4.0f) + mSph * (0.4f * r * r + hh * hh + 0.375f * len * r);
        inertia[0] = inertia[2] = perp;
        inertia[1] = mCyl * (r * r / 2.0f) + mSph * (0.4f * r * r);
    } else {
        float m = 4.0f / 3.0f * pi * d[0] * d[0] * d[0];
        *volume = m;
        inertia[0] = inertia[1] = inertia[2] = 0.4f * m * d[0] * d[0];
    }
}

void sgp_body_from_desc(sg_physics* p, const sg_physics_body_desc* s, float* b /* SGP_BODY_FLOATS */, float* extra /* 8 */)
{
    memset(b, 0, SGP_BODY_FLOATS * 4);
    int32_t type = s->type < 0 ? 0 : s->type > 2 ? 2 : s->type;
    uint32_t shape = s->shape > SG_PHYSICS_COMPOUND ? SG_PHYSICS_SPHERE : s->shape;
    if (shape == SG_PHYSICS_MESH || shape == SG_PHYSICS_VOXEL) type = SG_PHYSICS_STATIC;
    const sg_physics_hull_info* hi = shape == SG_PHYSICS_HULL && p && s->mesh_id < p->hull_count ? &p->hull_info[s->mesh_id] : NULL;
    if (shape == SG_PHYSICS_HULL && !hi) shape = SG_PHYSICS_SPHERE;   /* unknown hull id */
    const sg_physics_compound_info* ci = shape == SG_PHYSICS_COMPOUND && p && s->mesh_id < p->compound_count ? &p->compound_info[s->mesh_id] : NULL;
    if (shape == SG_PHYSICS_COMPOUND && !ci) shape = SG_PHYSICS_SPHERE;
    sg_physics_hull_info cfake;
    if (ci) { memset(&cfake, 0, sizeof cfake); cfake.volume = ci->volume; memcpy(cfake.inertia, ci->inertia, 12); cfake.inner_radius = ci->inner_radius; cfake.bound_radius = ci->bound_radius; hi = &cfake; }
    float q[4];
    quat_normalize(s->rotation, q);
    memcpy(&b[BO_POS], s->position, 12);
    b[BO_TYPE] = (float)type;
    memcpy(&b[BO_ROT], q, 16);
    b[BO_SHAPE] = (float)shape;
    if (type != SG_PHYSICS_STATIC) {
        memcpy(&b[BO_VEL], s->linear_velocity, 12);
        memcpy(&b[BO_ANGVEL], s->angular_velocity, 12);
    }
    if (shape == SG_PHYSICS_MESH) b[BO_DIMS] = (float)s->mesh_id;
    else if (shape == SG_PHYSICS_HULL || shape == SG_PHYSICS_COMPOUND) { b[BO_DIMS] = hi->bound_radius; b[BO_DIMS + 1] = hi->inner_radius; b[BO_DIMS + 2] = 0; }
    else for (int i = 0; i < 3; i++) b[BO_DIMS + i] = s->dims[i] > 1e-4f ? s->dims[i] : 1e-4f;
    uint32_t flags = s->flags & ~SGP_BODY_KTARGET;
    memcpy(&b[BO_FLAGS], &flags, 4);
    b[BO_DROT + 3] = 1.0f;
    b[BO_GRAVSCALE] = s->gravity_scale;
    b[BO_LINDAMP] = s->linear_damping;
    b[BO_ANGDAMP] = s->angular_damping;
    b[BO_FRICTION] = s->friction;
    b[BO_RESTITUTION] = s->restitution;
    memcpy(&b[BO_USER], &s->user_id, 4);
    memcpy(&b[BO_ENTITY], &s->entity_id, 4);
    uint32_t gen = 1, mesh = s->mesh_id, group = s->group, filter = s->filter ? s->filter : SGP_FILTER_DEFAULT;
    memcpy(&b[BO_GEN], &gen, 4);
    memcpy(&b[BO_MESH], &mesh, 4);
    memcpy(&b[BO_GROUP], &group, 4);
    memcpy(&b[BO_FILTER], &filter, 4);

    uint32_t all_ang = SGP_BODY_LOCK_AX | SGP_BODY_LOCK_AY | SGP_BODY_LOCK_AZ;
    if (type == SG_PHYSICS_DYNAMIC) {
        float vol, inertia[3];
        if (hi) { vol = hi->volume; memcpy(inertia, hi->inertia, 12); }
        else shape_mass(shape, &b[BO_DIMS], &vol, inertia);
        if (vol < 1e-12f) vol = 1e-12f;
        float density = s->mass > 0 ? s->mass / vol : s->density > 0 ? s->density : 1000.0f;
        float mass = density * vol;
        b[BO_INVMASS] = 1.0f / mass;
        float inv[3];
        for (int i = 0; i < 3; i++) {
            float I = density * inertia[i];
            inv[i] = (flags & all_ang) == all_ang ? 0.0f : 1.0f / (I > 1e-20f ? I : 1e-20f);   /* rotation locked: infinite inertia */
            b[BO_INVI + i] = inv[i];
        }
        /* world inverse inertia R diag(inv) R^T, columns at BO_INVIW0/1/2 */
        float R[3][3];   /* R[row][col] */
        for (int c = 0; c < 3; c++) {
            float e[3] = { c == 0, c == 1, c == 2 }, col[3];
            quat_rotate(q, e, col);
            for (int r = 0; r < 3; r++) R[r][c] = col[r];
        }
        int cols[3] = { BO_INVIW0, BO_INVIW1, BO_INVIW2 };
        for (int c = 0; c < 3; c++)
            for (int r = 0; r < 3; r++) {
                float sum = 0;
                for (int k = 0; k < 3; k++) sum += R[r][k] * inv[k] * R[c][k];
                b[cols[c] + r] = sum;
            }
    }
    if (extra) {
        memset(extra, 0, 32);
        memcpy(extra, s->entity_offset, 12);
        float er[4] = { s->entity_rotation[0], s->entity_rotation[1], s->entity_rotation[2], s->entity_rotation[3] };
        quat_normalize(er, &extra[4]);
    }
}

/* ------------------------------------------------------------------ uploads */
sg_result sg_physics_set_bodies(sg_physics* p, const sg_physics_body_desc* descs, uint32_t count)
{
    if (!p || (count && !descs)) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_set_bodies: bad argument");
    if (count > sg_physics_max_bodies(p)) return sg_fail(SG_ERROR_INVALID_ARG, "physics: %u bodies > max_bodies %u", count, sg_physics_max_bodies(p));
    sg_result r = reset_state(p);
    if (r != SG_OK || !count) return r;
    float* bodies = malloc((size_t)count * SGP_BODY_FLOATS * 4);
    float* extra = malloc((size_t)count * 32);
    if (!bodies || !extra) { free(bodies); free(extra); return sg_fail(SG_ERROR, "physics: out of memory"); }
    for (uint32_t i = 0; i < count; i++) sgp_body_from_desc(p, &descs[i], &bodies[i * SGP_BODY_FLOATS], &extra[i * 8]);
    r = sg_immediate_upload(p->ctx, &p->bodies, 0, bodies, (VkDeviceSize)count * SGP_BODY_FLOATS * 4);
    if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->body_extra, 0, extra, (VkDeviceSize)count * 32);
    free(bodies);
    free(extra);
    if (r != SG_OK) return r;
    uint32_t hwm = count;
    r = sg_immediate_upload(p->ctx, &p->counters, SGC_HWM * 4, &hwm, 4);
    if (r == SG_OK && p->rag_blocks) r = sg_immediate_upload(p->ctx, &p->counters, SGC_BUMP * 4, &hwm, 4);
    return r;
}

static void quat_mul(const float a[4], const float b[4], float o[4])
{
    o[0] = a[3] * b[0] + b[3] * a[0] + (a[1] * b[2] - a[2] * b[1]);
    o[1] = a[3] * b[1] + b[3] * a[1] + (a[2] * b[0] - a[0] * b[2]);
    o[2] = a[3] * b[2] + b[3] * a[2] + (a[0] * b[1] - a[1] * b[0]);
    o[3] = a[3] * b[3] - (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
}

sg_result sg_physics_set_joints(sg_physics* p, const sg_physics_joint_desc* descs, uint32_t count)
{
    if (!p || (count && !descs)) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_set_joints: bad argument");
    if (count > p->desc.max_joints) return sg_fail(SG_ERROR_INVALID_ARG, "physics: %u joints > max_joints %u", count, p->desc.max_joints);
    sg_result r = sg_immediate_fill(p->ctx, &p->joints, 0, p->joints.size, 0);
    if (r != SG_OK) return r;
    if (count) {
        float* jd = calloc((size_t)count * JOINT_FLOATS, 4);
        float* body = malloc(SGP_BODY_FLOATS * 4);
        if (!jd || !body) { free(jd); free(body); return sg_fail(SG_ERROR, "physics: out of memory"); }
        for (uint32_t i = 0; i < count && r == SG_OK; i++) {
            const sg_physics_joint_desc* s = &descs[i];
            float* j = &jd[i * JOINT_FLOATS];
            if (s->body_a >= p->desc.max_bodies || s->body_b >= p->desc.max_bodies || s->body_a == s->body_b) continue;
            float frame[4];
            quat_normalize(s->frame, frame);
            uint32_t ids[2] = { s->body_a, s->body_b };
            for (int side = 0; side < 2; side++) {
                r = sg_immediate_download(p->ctx, &p->bodies, (VkDeviceSize)ids[side] * SGP_BODY_FLOATS * 4, body, SGP_BODY_FLOATS * 4);
                if (r != SG_OK) break;
                float* bq = &body[BO_ROT];
                float inv[4] = { -bq[0], -bq[1], -bq[2], bq[3] };
                float rel[3] = { s->anchor[0] - body[BO_POS], s->anchor[1] - body[BO_POS + 1], s->anchor[2] - body[BO_POS + 2] };
                quat_rotate(inv, rel, &j[side ? JO_LOCALB : JO_LOCALA]);
                quat_mul(inv, frame, &j[side ? JO_FRAMEB : JO_FRAMEA]);
                memcpy(&j[side ? JO_GENB : JO_GENA], &body[BO_GEN], 4);
            }
            memcpy(&j[JO_BODYA], &s->body_a, 4);
            memcpy(&j[JO_BODYB], &s->body_b, 4);
            j[JO_SWING] = s->swing;
            j[JO_TWISTMIN] = s->twist_min;
            j[JO_TWISTMAX] = s->twist_max;
            j[JO_TWISTON] = s->twist_enable ? 1.0f : 0.0f;
            j[JO_ACTIVE] = 1.0f;
            j[JO_DRIVE_SCALE] = 1.0f;
            j[JO_TARGET + 3] = 1.0f;
            j[JO_BREAK] = s->break_speed;
            memcpy(&j[JO_USER], &s->user_id, 4);
            uint32_t none = SGP_NONE;
            memcpy(&j[JO_COLOR], &none, 4);
        }
        if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->joints, 0, jd, (VkDeviceSize)count * JOINT_FLOATS * 4);
        free(jd);
        free(body);
    }
    uint32_t hw[2] = { count, 1 };   /* SGC_JOINT_DIRTY follows SGC_STEP+1: write HWM and dirty separately */
    if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->counters, SGC_JOINT_HWM * 4, &hw[0], 4);
    if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->counters, SGC_JOINT_DIRTY * 4, &hw[1], 4);
    if (r == SG_OK && p->rag_blocks) r = sg_immediate_upload(p->ctx, &p->counters, SGC_JOINT_BUMP * 4, &hw[0], 4);
    return r;
}

sg_result sg_physics_add_mesh(sg_physics* p, const float* vertices, uint32_t vertex_count, uint32_t stride_floats,
                              const uint32_t* indices, uint32_t tri_count, uint32_t* out_mesh_id)
{
    if (!p || !vertices || !tri_count || !out_mesh_id) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_add_mesh: bad argument");
    if (p->mesh_count >= p->desc.max_meshes) return sg_fail(SG_ERROR_INVALID_ARG, "physics: max_meshes (%u) reached", p->desc.max_meshes);
    if (p->tri_used + tri_count > p->max_tris)
        return sg_fail(SG_ERROR_INVALID_ARG, "physics: mesh triangles exceed max_mesh_triangles (%u)", p->max_tris);
    if (stride_floats < 3) stride_floats = 3;

    sgp_bvh bvh;
    sg_result r = sgp_bvh_build(vertices, vertex_count, stride_floats, indices, tri_count, &bvh);
    if (r != SG_OK) return r;
    if (p->node_used + bvh.node_count > p->max_nodes) {
        sgp_bvh_free(&bvh);
        return sg_fail(SG_ERROR_INVALID_ARG, "physics: mesh BVH nodes exceed capacity");
    }
    r = sg_immediate_upload(p->ctx, &p->mesh_tris, (VkDeviceSize)p->tri_used * 36, bvh.tris, (VkDeviceSize)tri_count * 36);
    if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->mesh_nodes, (VkDeviceSize)p->node_used * 32, bvh.nodes, (VkDeviceSize)bvh.node_count * 32);
    uint32_t info[4] = { p->node_used, p->tri_used, tri_count, bvh.node_count };
    if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->mesh_info, (VkDeviceSize)p->mesh_count * 16, info, 16);
    sgp_bvh_free(&bvh);
    if (r != SG_OK) return r;
    *out_mesh_id = p->mesh_count++;
    p->tri_used += tri_count;
    p->node_used += info[3];
    return upload_params(p);
}

sg_result sg_physics_write_bodies(sg_physics* p, const uint32_t* slots, const sg_physics_body_desc* descs, uint32_t count)
{
    if (!p || (count && (!slots || !descs))) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_write_bodies: bad argument");
    vkDeviceWaitIdle(p->ctx->device);
    uint32_t hwm = 0;
    sg_result r = sg_immediate_download(p->ctx, &p->counters, SGC_HWM * 4, &hwm, 4);
    float body[SGP_BODY_FLOATS], extra[8], old[SGP_BODY_FLOATS];
    uint32_t bump = 0;
    if (r == SG_OK && p->rag_blocks) r = sg_immediate_download(p->ctx, &p->counters, SGC_BUMP * 4, &bump, 4);
    for (uint32_t i = 0; i < count && r == SG_OK; i++) {
        uint32_t s = slots[i];
        if (s >= p->desc.max_bodies) return sg_fail(SG_ERROR_INVALID_ARG, "physics: slot %u >= max_bodies", s);
        sgp_body_from_desc(p, &descs[i], body, extra);
        /* keep the generation monotonic so joints made for the previous occupant detach */
        r = sg_immediate_download(p->ctx, &p->bodies, (VkDeviceSize)s * SGP_BODY_FLOATS * 4, old, sizeof old);
        uint32_t gen;
        memcpy(&gen, &old[BO_GEN], 4);
        gen += 1;
        memcpy(&body[BO_GEN], &gen, 4);
        if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->bodies, (VkDeviceSize)s * SGP_BODY_FLOATS * 4, body, sizeof body);
        if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->body_extra, (VkDeviceSize)s * 32, extra, 32);
        if (p->rag_blocks && s >= p->rag_body_base) {
            /* a ragdoll pool slot: its own high-water mark (the GPU keeps it to the blocks in use) */
            uint32_t rh = 0;
            if (r == SG_OK) r = sg_immediate_download(p->ctx, &p->counters, SGC_RAG_HWM * 4, &rh, 4);
            if (s - p->rag_body_base + 1 > rh) rh = s - p->rag_body_base + 1;
            if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->counters, SGC_RAG_HWM * 4, &rh, 4);
            continue;
        }
        if (s + 1 > hwm) hwm = s + 1;
        if (s + 1 > bump) bump = s + 1;
    }
    if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->counters, SGC_HWM * 4, &hwm, 4);
    if (r == SG_OK && p->rag_blocks) r = sg_immediate_upload(p->ctx, &p->counters, SGC_BUMP * 4, &bump, 4);
    return r;
}

sg_result sg_physics_free_bodies(sg_physics* p, const uint32_t* slots, uint32_t count)
{
    if (!p || (count && !slots)) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_free_bodies: bad argument");
    vkDeviceWaitIdle(p->ctx->device);
    sg_result r = SG_OK;
    float b[SGP_BODY_FLOATS];
    for (uint32_t i = 0; i < count && r == SG_OK; i++) {
        uint32_t s = slots[i];
        if (s >= p->desc.max_bodies) continue;
        r = sg_immediate_download(p->ctx, &p->bodies, (VkDeviceSize)s * SGP_BODY_FLOATS * 4, b, sizeof b);
        uint32_t gen;
        memcpy(&gen, &b[BO_GEN], 4);
        gen += 1;
        memset(b, 0, sizeof b);
        b[BO_TYPE] = -1.0f;
        b[BO_ROT + 3] = 1.0f;
        b[BO_DROT + 3] = 1.0f;
        memcpy(&b[BO_GEN], &gen, 4);
        if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->bodies, (VkDeviceSize)s * SGP_BODY_FLOATS * 4, b, sizeof b);
    }
    return r;
}

sg_result sg_physics_clear_meshes(sg_physics* p)
{
    if (!p) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_clear_meshes: null");
    vkDeviceWaitIdle(p->ctx->device);
    p->mesh_count = p->tri_used = p->node_used = 0;
    sg_result r = sg_immediate_fill(p->ctx, &p->mesh_info, 0, p->mesh_info.size, 0);
    return r == SG_OK ? upload_params(p) : r;
}

sg_result sg_physics_set_voxels(sg_physics* p, const float origin[3], float voxel_size, const uint32_t dims[3], const uint32_t* bits)
{
    if (!p || !origin || !dims || voxel_size <= 0) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_set_voxels: bad argument");
    vkDeviceWaitIdle(p->ctx->device);
    uint64_t cells = (uint64_t)dims[0] * dims[1] * dims[2];
    VkDeviceSize bytes = ((cells + 31) / 32) * 4;
    if (!bits || !cells) {
        p->vox_on = false;
        return upload_params(p);
    }
    if (p->voxels.size < bytes) {
        sg_buffer_destroy(p->ctx, &p->voxels);
        sg_result r = make_buf(p, &p->voxels, bytes, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT, SG_MEM_GPU);
        if (r != SG_OK) return r;
        p->binds[SGP_B_VOXELS].buffer = &p->voxels;
    }
    sg_result r = sg_immediate_upload(p->ctx, &p->voxels, 0, bits, bytes);
    if (r != SG_OK) return r;
    memcpy(p->vox_origin, origin, 12);
    memcpy(p->vox_dims, dims, 12);
    p->vox_size = voxel_size;
    p->vox_on = true;
    return upload_params(p);
}

sg_result sg_physics_set_entity_map(sg_physics* p, const uint32_t* entity_ids, const uint32_t* bodies, uint32_t count)
{
    if (!p || (count && (!entity_ids || !bodies))) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_set_entity_map: bad argument");
    uint32_t cap = p->emap_cap, mask = cap - 1;
    uint32_t* pairs = calloc((size_t)cap * 2, 4);
    if (!pairs) return sg_fail(SG_ERROR, "physics: out of memory");
    for (uint32_t i = 0; i < count; i++) {
        uint32_t id = entity_ids[i];
        if (!id) continue;
        for (uint32_t k = 0, h = (id * 2654435761u) & mask; k < cap; k++, h = (h + 1) & mask) {
            if (pairs[h * 2] == 0 || pairs[h * 2] == id) { pairs[h * 2] = id; pairs[h * 2 + 1] = bodies[i]; break; }
        }
    }
    vkDeviceWaitIdle(p->ctx->device);
    sg_result r = sg_immediate_upload(p->ctx, &p->counters, SGP_EMAP_PAIRS * 4, pairs, (VkDeviceSize)cap * 8);
    free(pairs);
    return r;
}

sg_result sg_physics_add_hull(sg_physics* p, const float* points, uint32_t count, uint32_t stride, uint32_t* out_id, sg_physics_hull_info* info)
{
    if (!p || !points || !out_id) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_add_hull: bad argument");
    if (p->hull_count >= p->desc.max_hulls) return sg_fail(SG_ERROR_INVALID_ARG, "physics: max_hulls (%u) reached", p->desc.max_hulls);
    sgp_hull* h = malloc(sizeof *h);
    if (!h) return sg_fail(SG_ERROR, "physics: out of memory");
    sg_result r = sgp_hull_build(points, count, stride, h);
    if (r != SG_OK) { free(h); return r; }
    uint32_t nv = h->vert_count, nf = h->face_count_total, ne = h->edge_count, ni = h->index_count;
    uint32_t words4 = 2 + nv + nf + nf + (ni + 3) / 4 + ne;
    if ((VkDeviceSize)(p->hull_used + words4) * 16 > p->hulls.size) { free(h); return sg_fail(SG_ERROR, "physics: hull storage full"); }
    float* rec = calloc((size_t)words4 * 4, 4);
    uint32_t* ru = (uint32_t*)rec;
    rec[0] = h->volume; rec[1] = h->inner_radius; rec[2] = h->bound_radius; ru[3] = ni;
    rec[4] = h->inertia[0]; rec[5] = h->inertia[1]; rec[6] = h->inertia[2];
    uint32_t o = 2;
    for (uint32_t i = 0; i < nv; i++, o++) memcpy(&rec[o * 4], &h->verts[i * 3], 12);
    for (uint32_t f = 0; f < nf; f++, o++) memcpy(&rec[o * 4], &h->planes[f * 4], 16);
    for (uint32_t f = 0; f < nf; f++, o++) { ru[o * 4] = h->face_first[f]; ru[o * 4 + 1] = h->face_count[f]; }
    for (uint32_t k = 0; k < ni; k++) ru[o * 4 + k] = h->indices[k];
    o += (ni + 3) / 4;
    for (uint32_t e = 0; e < ne; e++, o++) memcpy(&ru[o * 4], &h->edges[e * 4], 16);
    uint32_t id = p->hull_count;
    uint32_t table[4] = { p->hull_used, nv, nf, ne };
    vkDeviceWaitIdle(p->ctx->device);
    r = sg_immediate_upload(p->ctx, &p->hulls, (VkDeviceSize)p->hull_used * 16, rec, (VkDeviceSize)words4 * 16);
    if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->hulls, (VkDeviceSize)id * 16, table, 16);
    free(rec);
    if (r == SG_OK) {
        sg_physics_hull_info* hi = &p->hull_info[id];
        memcpy(hi->centroid, h->centroid, 12);
        memcpy(hi->rotation, h->rotation, 16);
        hi->volume = h->volume;
        memcpy(hi->inertia, h->inertia, 12);
        hi->inner_radius = h->inner_radius;
        hi->bound_radius = h->bound_radius;
        hi->vertex_count = nv; hi->face_count = nf; hi->edge_count = ne;
        if (info) *info = *hi;
        p->hull_used += words4;
        p->hull_count++;
        *out_id = id;
    }
    free(h);
    return r;
}

/* unit-density volume and principal inertia of a child (hull: from its info) */
static void child_mass(sg_physics* p, const sg_physics_compound_child* c, float* vol, float I[3], float* inner, float* bound)
{
    if (c->shape == SG_PHYSICS_HULL && c->hull_id < p->hull_count) {
        const sg_physics_hull_info* h = &p->hull_info[c->hull_id];
        *vol = h->volume; memcpy(I, h->inertia, 12); *inner = h->inner_radius; *bound = h->bound_radius;
        return;
    }
    float d[3] = { c->dims[0] > 1e-4f ? c->dims[0] : 1e-4f, c->dims[1] > 1e-4f ? c->dims[1] : 1e-4f, c->dims[2] > 1e-4f ? c->dims[2] : 1e-4f };
    shape_mass(c->shape, d, vol, I);
    if (c->shape == SG_PHYSICS_BOX) { *inner = fminf(d[0], fminf(d[1], d[2])); *bound = sqrtf(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]); }
    else if (c->shape == SG_PHYSICS_CAPSULE) { *inner = d[0]; *bound = d[0] + d[1]; }
    else { *inner = d[0]; *bound = d[0]; }
}

static void sym_eigen3(double a[3][3], double w[3], double V[3][3])
{
    for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) V[i][j] = i == j;
    for (int sweep = 0; sweep < 50; sweep++) {
        if (fabs(a[0][1]) + fabs(a[0][2]) + fabs(a[1][2]) < 1e-18) break;
        for (int pp = 0; pp < 2; pp++) for (int r = pp + 1; r < 3; r++) {
            if (fabs(a[pp][r]) < 1e-300) continue;
            double th = 0.5 * atan2(2 * a[pp][r], a[r][r] - a[pp][pp]), c = cos(th), s = sin(th);
            for (int k = 0; k < 3; k++) { double x = a[k][pp], y = a[k][r]; a[k][pp] = c * x - s * y; a[k][r] = s * x + c * y; }
            for (int k = 0; k < 3; k++) { double x = a[pp][k], y = a[r][k]; a[pp][k] = c * x - s * y; a[r][k] = s * x + c * y; }
            for (int k = 0; k < 3; k++) { double x = V[k][pp], y = V[k][r]; V[k][pp] = c * x - s * y; V[k][r] = s * x + c * y; }
        }
    }
    for (int i = 0; i < 3; i++) w[i] = a[i][i];
}

sg_result sg_physics_add_compound(sg_physics* p, const sg_physics_compound_child* ch, uint32_t n, uint32_t* out_id, sg_physics_compound_info* info)
{
    if (!p || !ch || !n || !out_id) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_add_compound: bad argument");
    if (n > SGP_COMPOUND_MAX_CHILDREN) return sg_fail(SG_ERROR_INVALID_ARG, "physics: compound has %u children (max %d)", n, SGP_COMPOUND_MAX_CHILDREN);
    if (p->compound_count >= p->desc.max_compounds) return sg_fail(SG_ERROR_INVALID_ARG, "physics: max_compounds (%u) reached", p->desc.max_compounds);
    /* mass properties about the input origin, then the centre of mass and the principal frame */
    double vol = 0, com[3] = { 0, 0, 0 }, I[3][3] = { { 0 } };
    float inner = 1e30f;
    for (uint32_t i = 0; i < n; i++) {
        if (ch[i].shape > SG_PHYSICS_BOX && ch[i].shape != SG_PHYSICS_HULL) return sg_fail(SG_ERROR_INVALID_ARG, "physics: compound child %u has an unsupported shape", i);
        float v, Ii[3], in, bd;
        child_mass(p, &ch[i], &v, Ii, &in, &bd);
        inner = fminf(inner, in);
        float q[4];
        quat_normalize(ch[i].rotation, q);
        double R[3][3];
        for (int c = 0; c < 3; c++) { float e[3] = { c == 0, c == 1, c == 2 }, col[3]; quat_rotate(q, e, col); for (int r = 0; r < 3; r++) R[r][c] = col[r]; }
        const float* c3 = ch[i].position;
        double cc = (double)c3[0] * c3[0] + (double)c3[1] * c3[1] + (double)c3[2] * c3[2];
        for (int r = 0; r < 3; r++) for (int c = 0; c < 3; c++) {
            double rot = 0;
            for (int k = 0; k < 3; k++) rot += R[r][k] * Ii[k] * R[c][k];
            I[r][c] += rot + v * ((r == c ? cc : 0) - (double)c3[r] * c3[c]);
        }
        vol += v;
        for (int k = 0; k < 3; k++) com[k] += v * c3[k];
    }
    for (int k = 0; k < 3; k++) com[k] /= vol;
    double CC = com[0] * com[0] + com[1] * com[1] + com[2] * com[2];
    for (int r = 0; r < 3; r++) for (int c = 0; c < 3; c++) I[r][c] -= vol * ((r == c ? CC : 0) - com[r] * com[c]);
    double w[3], V[3][3];
    sym_eigen3(I, w, V);
    /* right-handed */
    double x0 = V[0][0], y0 = V[1][0], z0 = V[2][0], x1 = V[0][1], y1 = V[1][1], z1 = V[2][1];
    V[0][2] = y0 * z1 - z0 * y1; V[1][2] = z0 * x1 - x0 * z1; V[2][2] = x0 * y1 - y0 * x1;
    float qp[4];
    {
        double tr = V[0][0] + V[1][1] + V[2][2], x, y, z, ww;
        if (tr > 0) { double s = sqrt(tr + 1.0) * 2; ww = 0.25 * s; x = (V[2][1] - V[1][2]) / s; y = (V[0][2] - V[2][0]) / s; z = (V[1][0] - V[0][1]) / s; }
        else if (V[0][0] > V[1][1] && V[0][0] > V[2][2]) { double s = sqrt(1.0 + V[0][0] - V[1][1] - V[2][2]) * 2; ww = (V[2][1] - V[1][2]) / s; x = 0.25 * s; y = (V[0][1] + V[1][0]) / s; z = (V[0][2] + V[2][0]) / s; }
        else if (V[1][1] > V[2][2]) { double s = sqrt(1.0 + V[1][1] - V[0][0] - V[2][2]) * 2; ww = (V[0][2] - V[2][0]) / s; x = (V[0][1] + V[1][0]) / s; y = 0.25 * s; z = (V[1][2] + V[2][1]) / s; }
        else { double s = sqrt(1.0 + V[2][2] - V[0][0] - V[1][1]) * 2; ww = (V[1][0] - V[0][1]) / s; x = (V[0][2] + V[2][0]) / s; y = (V[1][2] + V[2][1]) / s; z = 0.25 * s; }
        double l = sqrt(x * x + y * y + z * z + ww * ww);
        qp[0] = (float)(x / l); qp[1] = (float)(y / l); qp[2] = (float)(z / l); qp[3] = (float)(ww / l);
    }
    float qpi[4] = { -qp[0], -qp[1], -qp[2], qp[3] };
    /* record: header, inertia, children re-expressed in the principal frame */
    uint32_t words4 = 2 + 3 * n;
    if ((VkDeviceSize)(p->hull_used + words4) * 16 > p->hulls.size) return sg_fail(SG_ERROR, "physics: hull/compound storage full");
    float* rec = calloc((size_t)words4 * 4, 4);
    if (!rec) return sg_fail(SG_ERROR, "physics: out of memory");
    float bound = 0;
    for (uint32_t i = 0; i < n; i++) {
        float d[3] = { (float)(ch[i].position[0] - com[0]), (float)(ch[i].position[1] - com[1]), (float)(ch[i].position[2] - com[2]) }, lp[3];
        quat_rotate(qpi, d, lp);
        float q[4], lq[4];
        quat_normalize(ch[i].rotation, q);
        quat_mul(qpi, q, lq);
        float v, Ii[3], in, bd;
        child_mass(p, &ch[i], &v, Ii, &in, &bd);
        bound = fmaxf(bound, sqrtf(lp[0] * lp[0] + lp[1] * lp[1] + lp[2] * lp[2]) + bd);
        float* r = &rec[(2 + 3 * i) * 4];
        memcpy(r, lp, 12);
        uint32_t kind = ch[i].shape;
        memcpy(&r[3], &kind, 4);
        memcpy(&r[4], lq, 16);
        for (int k = 0; k < 3; k++) r[8 + k] = ch[i].shape == SG_PHYSICS_HULL ? 0.0f : (ch[i].dims[k] > 1e-4f ? ch[i].dims[k] : 1e-4f);
        memcpy(&r[11], &ch[i].hull_id, 4);
    }
    rec[0] = (float)vol; rec[1] = bound; rec[2] = inner;
    for (int k = 0; k < 3; k++) rec[4 + k] = (float)fmax(w[k], 1e-12);
    uint32_t id = p->compound_count;
    uint32_t table[4] = { p->hull_used, n, 0, 0 };
    vkDeviceWaitIdle(p->ctx->device);
    sg_result r = sg_immediate_upload(p->ctx, &p->hulls, (VkDeviceSize)p->hull_used * 16, rec, (VkDeviceSize)words4 * 16);
    if (r == SG_OK) r = sg_immediate_upload(p->ctx, &p->hulls, (VkDeviceSize)(p->desc.max_hulls + id) * 16, table, 16);
    free(rec);
    if (r != SG_OK) return r;
    sg_physics_compound_info* ci = &p->compound_info[id];
    for (int k = 0; k < 3; k++) ci->centroid[k] = (float)com[k];
    memcpy(ci->rotation, qp, 16);
    ci->volume = (float)vol;
    for (int k = 0; k < 3; k++) ci->inertia[k] = (float)fmax(w[k], 1e-12);
    ci->inner_radius = inner;
    ci->bound_radius = bound;
    ci->child_count = n;
    if (info) *info = *ci;
    p->hull_used += words4;
    p->compound_count++;
    *out_id = id;
    return SG_OK;
}

sg_result sg_physics_clear_hulls(sg_physics* p)
{
    if (!p) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_clear_hulls: null");
    vkDeviceWaitIdle(p->ctx->device);
    p->hull_count = 0;
    p->compound_count = 0;
    p->hull_used = p->desc.max_hulls + p->desc.max_compounds;
    return sg_immediate_fill(p->ctx, &p->hulls, 0, (VkDeviceSize)(p->desc.max_hulls + p->desc.max_compounds) * 16, 0);
}

uint32_t sg_physics_max_bodies(sg_physics* p) { return p ? (p->rag_blocks ? p->rag_body_base : p->desc.max_bodies) : 0; }

void sg_physics_ragdoll_pool(sg_physics* p, uint32_t* body_base, uint32_t* joint_base, uint32_t* blocks, uint32_t* block_size)
{
    if (body_base) *body_base = p ? p->rag_body_base : 0;
    if (joint_base) *joint_base = p ? p->rag_joint_base : 0;
    if (blocks) *blocks = p ? p->rag_blocks : 0;
    if (block_size) *block_size = p ? p->rag_bs : 0;
}

void sg_physics_set_ragdolls(sg_physics* p, uint64_t slots, uint64_t asset, uint32_t slot_capacity)
{
    if (!p) return;
    p->rag_slots = p->rag_blocks ? slots : 0;
    p->rag_asset = p->rag_blocks ? asset : 0;
    p->rag_slot_cap = slot_capacity;
}

uint32_t sg_physics_reset_count(sg_physics* p) { return p ? p->reset_count : 0; }
const sg_physics_desc* sg_physics_get_desc(sg_physics* p) { return p ? &p->desc : NULL; }

/* ------------------------------------------------------------------ host commands / queries */
sg_result sg_physics_push_commands(sg_physics* p, const void* records, uint32_t count)
{
    if (!p || (count && !records)) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_push_commands: bad argument");
    uint32_t room = p->desc.max_commands - p->host_cmd_count;
    if (count > room) count = room;
    memcpy(p->host_cmds + (size_t)p->host_cmd_count * SGP_CMD_WORDS4 * 16, records, (size_t)count * SGP_CMD_WORDS4 * 16);
    p->host_cmd_count += count;
    return SG_OK;
}

sg_result sg_physics_push_queries(sg_physics* p, const void* records, uint32_t count)
{
    if (!p || (count && !records)) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_push_queries: bad argument");
    uint32_t room = p->desc.max_queries - p->host_qry_count;
    if (count > room) count = room;
    memcpy(p->host_qrys + (size_t)p->host_qry_count * SGP_QUERY_WORDS4 * 16, records, (size_t)count * SGP_QUERY_WORDS4 * 16);
    p->host_qry_count += count;
    return SG_OK;
}

/* ------------------------------------------------------------------ recording */
static void params_for(sg_physics* p, float dt, sgp_params* o)
{
    const sg_physics_desc* d = &p->desc;
    memset(o, 0, sizeof *o);
    float h = dt / (float)d->substeps, invH = 1.0f / h;
    o->counts0[0] = d->max_bodies; o->counts0[1] = p->pair_cap; o->counts0[2] = p->hash_cap; o->counts0[3] = p->grid_cap;
    o->counts1[0] = p->entry_cap; o->counts1[1] = d->max_joints; o->counts1[2] = d->max_commands; o->counts1[3] = d->max_queries;
    o->counts2[0] = (d->flags & SG_PHYSICS_NO_SLEEP) ? 0 : 1; o->counts2[1] = d->sleep_steps; o->counts2[2] = p->mesh_count; o->counts2[3] = d->solver == SG_PHYSICS_SOLVER_JACOBI ? 0u : 1u;
    o->counts3[0] = p->max_tris; o->counts3[1] = d->max_hulls;   /* y = hull table size (compound table follows) */ o->counts3[2] = 0; o->counts3[3] = d->substeps;
    o->gravity[0] = d->gravity[0]; o->gravity[1] = d->gravity[1]; o->gravity[2] = d->gravity[2]; o->gravity[3] = h;
    o->step[0] = invH; o->step[1] = dt; o->step[2] = d->max_linear_speed; o->step[3] = 0.25f * 3.14159265f / dt;
    o->grid[0] = d->cell_size; o->grid[1] = 1.0f / d->cell_size; o->grid[2] = 4.0f * 0.005f + 0.05f; o->grid[3] = d->sleep_velocity;
    float ch = d->contact_hertz > 0 ? d->contact_hertz : 30.0f;
    if (ch > 0.125f * invH) ch = 0.125f * invH;
    float jh = d->joint_hertz > 0 ? d->joint_hertz : 60.0f;
    if (jh > 0.25f * invH) jh = 0.25f * invH;
    sgp_make_soft(ch, 10.0f, h, o->contact_soft);
    o->contact_soft[3] = 5.0f;   /* max push-out velocity (m/s) */
    sgp_make_soft(2.0f * ch, 5.0f, h, o->static_soft);
    o->static_soft[3] = 1.0f;    /* restitution threshold (m/s) */
    sgp_make_soft(jh, 2.0f, h, o->joint_soft);
    o->vox0[3] = 1.0f;
    o->vox1[0] = o->vox1[1] = o->vox1[2] = 1;
    if (p->vox_on) {
        o->counts3[2] = 1;
        memcpy(o->vox0, p->vox_origin, 12);
        o->vox0[3] = p->vox_size;
        memcpy(o->vox1, p->vox_dims, 12);
    }
    o->misc[0] = 0.005f; o->misc[1] = 4.0f * 0.005f;
}

void sgp_make_soft(float hertz, float zeta, float h, float out[4])
{
    out[0] = out[1] = out[2] = 0;
    if (hertz == 0.0f) return;
    float omega = 2.0f * 3.14159265f * hertz;
    float a1 = 2.0f * zeta + h * omega;
    float a2 = h * omega * a1;
    float a3 = 1.0f / (1.0f + a2);
    out[0] = omega / a1;   /* bias rate */
    out[1] = a2 * a3;      /* mass scale */
    out[2] = a3;           /* impulse scale */
}

static void push_u(sgp_push* ps, uint32_t x, uint32_t y, uint32_t z, uint32_t w)
{
    memset(ps, 0, sizeof *ps);
    ps->u[0] = x; ps->u[1] = y; ps->u[2] = z; ps->u[3] = w;
}

static void dispatch(sg_physics* p, VkCommandBuffer cmd, int k, const sgp_push* ps, uint32_t groups)
{
    sgp_push zero = { 0 };
    uint32_t scope = p->profile_begin ? p->profile_begin(p->profile_user, cmd, sgp_kernel_names[k]) : UINT32_MAX;
    sg_cmd_dispatch(cmd, &p->k[k], p->binds, SGP_B_COUNT, ps ? ps : &zero, sizeof(sgp_push), groups, 1, 1);
    sg_cmd_barrier(cmd);
    if (p->profile_end && scope != UINT32_MAX) p->profile_end(p->profile_user, cmd, scope);
}

#ifdef __EMSCRIPTEN__
/* the most workgroups the GPU can write into indirect argument slot `slot` (physics.hlsl: CmdPrep, PairArgs, ColorArgs,
   JointArgs, QueryPrep; TG = 64 threads): vkweb then runs the dispatch as a direct one of that size (vkweb_dispatch_bound) */
extern void vkweb_dispatch_bound(VkCommandBuffer cmd, uint32_t gx, uint32_t gy, uint32_t gz);
static uint32_t ind_bound(const sg_physics* p, uint32_t slot)
{
    const uint32_t tg = 64;   /* counts of 0 still dispatch one workgroup, which returns */
    uint32_t nb = p->desc.max_bodies ? p->desc.max_bodies : 1, nj = p->desc.max_joints ? p->desc.max_joints : 1, pc = p->pair_cap ? p->pair_cap : 1;
    uint32_t nq = p->desc.max_queries > 64 ? p->desc.max_queries : 64;   /* the editor batch is 64 */
    if (slot >= SGA_COLOR && slot < SGA_COLOR + COLOR_SLOTS) return (pc + tg - 1) / tg;
    if (slot >= SGA_JOINT_COLOR && slot < SGA_JOINT_COLOR + JOINT_COLORS) return (nj + tg - 1) / tg;
    switch (slot) {
    case SGA_PAIRS: return (pc + tg - 1) / tg;
    case SGA_CMDS: return (p->desc.max_commands + tg - 1) / tg;
    case SGA_QUERIES: return nq;
    case SGA_JOINTS: case SGA_RECOLOR_J: return (nj + tg - 1) / tg;
    case SGA_BODIES: return (nb + tg - 1) / tg;
    case SGA_RECOLOR_B: return ((nb > nj ? nb : nj) + tg - 1) / tg;
    case SGA_JOINT_OVF: return 1;
    case SGA_OVF_BODIES: return (nb + tg - 1) / tg;
    default: return 0;   /* unknown: a real indirect dispatch */
    }
}
#endif

static void dispatch_ind(sg_physics* p, VkCommandBuffer cmd, int k, const sgp_push* ps, uint32_t slot)
{
    sgp_push zero = { 0 };
#ifdef __EMSCRIPTEN__
    uint32_t gx = ind_bound(p, slot);
    if (gx) vkweb_dispatch_bound(cmd, gx, 1, 1);
#endif
    uint32_t scope = p->profile_begin ? p->profile_begin(p->profile_user, cmd, sgp_kernel_names[k]) : UINT32_MAX;
    sg_cmd_dispatch_indirect(cmd, &p->k[k], p->binds, SGP_B_COUNT, ps ? ps : &zero, sizeof(sgp_push), &p->args, (VkDeviceSize)slot * 16);
    sg_cmd_barrier(cmd);
    if (p->profile_end && scope != UINT32_MAX) p->profile_end(p->profile_user, cmd, scope);
}

/* host records go into the command buffer itself (vkCmdUpdateBuffer, 64 KiB chunks) so several steps recorded
   into one command buffer each see their own batch; a kernel then appends them to the GPU queue */
static uint32_t record_host_queue(sg_physics* p, VkCommandBuffer cmd, uint8_t* data, uint32_t* count, uint32_t words4,
                                  sg_buffer* stage, int kernel)
{
    if (!*count) return 0;
    uint32_t n = *count;
    VkDeviceSize bytes = (VkDeviceSize)n * words4 * 16;
    for (VkDeviceSize off = 0; off < bytes; off += 65536) {
        VkDeviceSize chunk = bytes - off < 65536 ? bytes - off : 65536;
        vkCmdUpdateBuffer(cmd, stage->buffer, off, chunk, data + off);
    }
    sg_cmd_barrier(cmd);
    p->binds[SGP_B_EXPORT].buffer = stage;
    sgp_push ps;
    push_u(&ps, 0, 0, n, 0);
    dispatch(p, cmd, kernel, &ps, (n + 63) / 64);
    p->binds[SGP_B_EXPORT].buffer = &p->export_dummy;
    *count = 0;
    return n;
}

/* the narrowphase: one all-in-one kernel, or (web build) one per pair class (physics_collide.hlsli NP_*), which
   browsers' shader compilers can handle (Narrowphase is ~0.7 MB of SPIR-V: 40 s in Chrome/D3D12, the four classes
   together under 20 s); each class kernel runs over all pairs and takes the pairs of its class */
static void dispatch_narrowphase(sg_physics* p, VkCommandBuffer cmd)
{
    if (narrow_variants()) {
        for (uint32_t k = K_NarrowphasePrim; k <= K_NarrowphaseVox; k++) dispatch_ind(p, cmd, k, NULL, SGA_PAIRS);
    } else {
        dispatch_ind(p, cmd, K_Narrowphase, NULL, SGA_PAIRS);
    }
}

/* the query kernel: one all-in-one QueryRun, or (web build) the per-kind variants, which browsers' shader compilers
   can handle (QueryRun is one ~1.5 MB SPIR-V function) */
static void dispatch_query_run(sg_physics* p, VkCommandBuffer cmd)
{
#ifdef __EMSCRIPTEN__
    const bool variants = true;
#else
    static int env = -1;   /* SGPU_QUERY_VARIANTS=1: the web build's variants natively (tests) */
    if (env < 0) env = getenv("SGPU_QUERY_VARIANTS") != NULL;
    const bool variants = env != 0;
#endif
    if (variants) {
        /* overlap first: it also answers the empty slots (type 0), and every variant marks the queries it answered
           consumed (type 0), so after the others it took their answers for empty slots and overwrote them */
#ifdef __EMSCRIPTEN__
        /* a browser compiles the cast and overlap kernels for a while on a first visit: frames don't wait for them, and
           shape casts / overlaps find nothing until they're ready (rays always run) */
        extern bool vkweb_pipeline_pending(VkPipeline pipe);
        if (!vkweb_pipeline_pending(p->k[K_QueryRunOverlap].pipeline)) dispatch_ind(p, cmd, K_QueryRunOverlap, NULL, SGA_QUERIES);
        dispatch_ind(p, cmd, K_QueryRunRay, NULL, SGA_QUERIES);
        if (!vkweb_pipeline_pending(p->k[K_QueryRunCast].pipeline)) dispatch_ind(p, cmd, K_QueryRunCast, NULL, SGA_QUERIES);
#else
        dispatch_ind(p, cmd, K_QueryRunOverlap, NULL, SGA_QUERIES);
        dispatch_ind(p, cmd, K_QueryRunRay, NULL, SGA_QUERIES);
        dispatch_ind(p, cmd, K_QueryRunCast, NULL, SGA_QUERIES);
#endif
    } else {
        dispatch_ind(p, cmd, K_QueryRun, NULL, SGA_QUERIES);
    }
}

static void record_queries(sg_physics* p, VkCommandBuffer cmd)
{
    uint32_t hq = record_host_queue(p, cmd, p->host_qrys, &p->host_qry_count, SGP_QUERY_WORDS4, &p->qry_stage, K_QueryAppendHost);
    sgp_push qp;
    push_u(&qp, 0, 0, hq, 0);
    dispatch(p, cmd, K_QueryPrep, &qp, 1);
    dispatch_query_run(p, cmd);
    dispatch(p, cmd, K_QueryFinish, NULL, 1);
}

/* bounds + grid of the current state without stepping (edit mode, immediate queries) */
static void record_refresh(sg_physics* p, VkCommandBuffer cmd)
{
    dispatch(p, cmd, K_CmdFinish, NULL, 1);   /* body / joint dispatch args from the high-water marks */
    dispatch(p, cmd, K_ResetCounters, NULL, 1);
    dispatch_ind(p, cmd, K_BroadCount, NULL, SGA_BODIES);
    dispatch(p, cmd, K_ScanBlocks, NULL, (p->grid_cap + SGP_SCAN_BLOCK - 1) / SGP_SCAN_BLOCK);
    dispatch(p, cmd, K_ScanSums, NULL, 1);
    dispatch(p, cmd, K_ScanAdd, NULL, (p->grid_cap + 255) / 256);
    dispatch_ind(p, cmd, K_BroadScatter, NULL, SGA_BODIES);
}

void sg_physics_record_refresh(sg_physics* p, VkCommandBuffer cmd)
{
    if (p && cmd && kernels_ready(p)) record_refresh(p, cmd);
}

sg_result sg_physics_query_immediate_ex(sg_physics* p, const void* records, uint32_t count, void* results, bool refresh)
{
    if (!p || !records || !results) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_query_immediate: bad argument");
    if (!kernels_ready(p)) return sg_fail(SG_ERROR, "physics: the kernels are still loading (sg_physics_ready)");
    sg_result r = SG_OK;
    for (uint32_t done = 0; done < count && r == SG_OK; ) {
        uint32_t n = count - done > 64 ? 64 : count - done;
        uint32_t head[4] = { n, 64, 0, 0 };
        VkCommandBuffer cmd;
        r = sg_immediate_begin(p->ctx, &cmd);
        if (r != SG_OK) break;
        sg_cmd_barrier(cmd);
        vkCmdUpdateBuffer(cmd, p->ed_queries.buffer, 0, 16, head);
        vkCmdUpdateBuffer(cmd, p->ed_queries.buffer, 16, (VkDeviceSize)n * SGP_QUERY_WORDS4 * 16, (const uint8_t*)records + (size_t)done * SGP_QUERY_WORDS4 * 16);
        sg_cmd_barrier(cmd);
        if (refresh) record_refresh(p, cmd);
        p->binds[SGP_B_QUERIES].buffer = &p->ed_queries;
        p->binds[SGP_B_QUERY_RESULTS].buffer = &p->ed_results;
        dispatch(p, cmd, K_QueryPrep, NULL, 1);
        dispatch_query_run(p, cmd);
        p->binds[SGP_B_QUERIES].buffer = &p->queries;
        p->binds[SGP_B_QUERY_RESULTS].buffer = &p->query_results;
        VkBufferCopy copy = { 0, 0, (VkDeviceSize)n * SGP_RESULT_WORDS4 * 16 };
        vkCmdCopyBuffer(cmd, p->ed_results.buffer, p->ed_readback.buffer, 1, &copy);
        r = sg_immediate_end(p->ctx, cmd);
        if (r == SG_OK) memcpy((uint8_t*)results + (size_t)done * SGP_RESULT_WORDS4 * 16, p->ed_readback.mapped, (size_t)n * SGP_RESULT_WORDS4 * 16);
        done += n;
    }
    return r;
}

sg_result sg_physics_query_immediate(sg_physics* p, const void* records, uint32_t count, void* results)
{
    return sg_physics_query_immediate_ex(p, records, count, results, false);
}

void sg_physics_set_gravity(sg_physics* p, const float g[3])
{
    if (!p || !g) return;
    memcpy(p->desc.gravity, g, 12);
    upload_params(p);
}

void sg_physics_record_ragdoll_reset(sg_physics* p, VkCommandBuffer cmd)
{
    if (!p || !cmd || p->rag_off || !p->rag_reset_pending || !p->rag_slots || !p->rag_asset || !p->rag_slot_cap || !kernels_ready(p)) return;
    sgp_push rp;
    push_u(&rp, (uint32_t)p->rag_slots, (uint32_t)(p->rag_slots >> 32), (uint32_t)p->rag_asset, (uint32_t)(p->rag_asset >> 32));
    rp.v[0] = 2;
    dispatch(p, cmd, K_RagdollTick, &rp, (p->rag_slot_cap + 63) / 64);
    p->rag_reset_pending = false;
}

void sg_physics_record_ragdoll_frame(sg_physics* p, VkCommandBuffer cmd)
{
    if (!p || !cmd || p->rag_off || !p->rag_slots || !p->rag_asset || !p->rag_slot_cap || !kernels_ready(p)) return;
    sgp_push rp;
    push_u(&rp, (uint32_t)p->rag_slots, (uint32_t)(p->rag_slots >> 32), (uint32_t)p->rag_asset, (uint32_t)(p->rag_asset >> 32));
    uint32_t groups = (p->rag_slot_cap + 63) / 64;
    dispatch(p, cmd, K_RagdollExport, &rp, groups);
}

void sg_physics_record_queries(sg_physics* p, VkCommandBuffer cmd)
{
    if (!p || !cmd || !kernels_ready(p)) return;
    record_queries(p, cmd);
}

/* one pass of a graph-colour kernel over colours 0..L-1; the last colour is the overflow colour, serial or (jacobi) one
   thread per pair, whose contributions GsOverflowApply then sums per body (0 groups while it is empty) */
static void gs_colors(sg_physics* p, VkCommandBuffer cmd, int k, uint32_t use_bias, uint32_t L, uint32_t jacobi)
{
    sgp_push ps;
    for (uint32_t c = 0; c < L; c++) {
        push_u(&ps, use_bias, c, L, jacobi);
        dispatch_ind(p, cmd, k, &ps, SGA_COLOR + c);
    }
    if (!jacobi) return;
    push_u(&ps, 0, L - 1, L, 1);
    dispatch_ind(p, cmd, K_GsOverflowApply, &ps, SGA_OVF_BODIES);
}

/* One pass over the joints, before the contacts of the same iteration. use_bias 1: soft joints with position
   correction (before IntegratePositions); 0: relax, a rigid velocity projection after it, so the correction velocity
   does not stay in the bodies. warm 1: the substep's warm-start pass (applies the rows' accumulated impulses, solves
   nothing), before the first solving pass. */
/* joint passes per biased iteration: joints are few next to contacts, and chains of light parts (a ragdoll's forearm
   and hand) need more than one pass to hold their limits through an impact */
#define JOINT_PASSES 2u
static void record_joints(sg_physics* p, VkCommandBuffer cmd, uint32_t use_bias, uint32_t warm)
{
    if (!p->desc.max_joints) return;
    sgp_push ps;
    for (uint32_t c = 0; c < JOINT_COLORS; c++) {
        push_u(&ps, use_bias, c, warm, 0);
        dispatch_ind(p, cmd, K_JointSolveColor, &ps, SGA_JOINT_COLOR + c);
    }
    push_u(&ps, use_bias, 0, warm, 0);
    dispatch_ind(p, cmd, K_JointSolveOverflow, &ps, SGA_JOINT_OVF);
}

void sg_physics_set_substep_hook(sg_physics* p, sg_physics_substep_fn fn, void* user)
{
    if (!p) return;
    p->substep_fn = fn;
    p->substep_user = fn ? user : NULL;
}

void sg_physics_record_step(sg_physics* p, VkCommandBuffer cmd, float dt)
{
    if (!p || !cmd || !kernels_ready(p)) return;
    const sg_physics_desc* d = &p->desc;
    if (dt <= 0) dt = 1.0f / d->tick_rate;
    uint32_t slot = p->stats_next;
    p->stats_next = (p->stats_next + 1) % STATS_SLOTS;
    p->recorded_steps++;
    p->stats_step[slot] = p->recorded_steps;

    if (p->ts_ok) {
        vkCmdResetQueryPool(cmd, p->ts_pool, slot * 2, 2);
        vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, p->ts_pool, slot * 2);
    }

    sgp_params prm;
    params_for(p, dt, &prm);
    vkCmdUpdateBuffer(cmd, p->params.buffer, 0, sizeof prm, &prm);
    sg_cmd_barrier(cmd);

    uint32_t bodies_groups = (d->max_bodies + 63) / 64;
    (void)bodies_groups;
    sgp_push ps;

    /* ---- commands */
    uint32_t hc = record_host_queue(p, cmd, p->host_cmds, &p->host_cmd_count, SGP_CMD_WORDS4, &p->cmd_stage, K_CmdAppendHost);
    push_u(&ps, 0, 0, hc, 0);
    dispatch(p, cmd, K_CmdPrep, &ps, 1);
    if (!p->rag_off && p->rag_slots && p->rag_asset && p->rag_slot_cap) {
        /* ragdoll requests → per-slot state; stops/fades, then starts append their commands; re-prep the queue */
        sgp_push rp;
        push_u(&rp, (uint32_t)p->rag_slots, (uint32_t)(p->rag_slots >> 32), (uint32_t)p->rag_asset, (uint32_t)(p->rag_asset >> 32));
        uint32_t groups = (p->rag_slot_cap + 63) / 64;
        if (p->rag_reset_pending) {
            rp.v[0] = 2;
            dispatch(p, cmd, K_RagdollTick, &rp, groups);
            p->rag_reset_pending = false;
        }
        dispatch(p, cmd, K_RagdollTrack, &rp, groups);   /* tick clock: spawn velocities */
        dispatch_ind(p, cmd, K_RagdollCommands, &rp, SGA_CMDS);
        rp.v[0] = 0;
        dispatch(p, cmd, K_RagdollTick, &rp, groups);
        rp.v[0] = 1;
        dispatch(p, cmd, K_RagdollTick, &rp, groups);
        push_u(&ps, 0, 0, 0, 0);
        dispatch(p, cmd, K_CmdPrep, &ps, 1);
    }
    for (uint32_t phase = 1; phase <= 5; phase++) {
        push_u(&ps, 0, 0, phase, 0);
        /* deterministic steps: sorted by record and applied by one thread (spawns take the same slots every run) */
        if (d->flags & SG_PHYSICS_DETERMINISTIC) dispatch(p, cmd, K_CmdApplyDet, &ps, 1);
        else dispatch_ind(p, cmd, K_CmdApply, &ps, SGA_CMDS);
    }
    dispatch(p, cmd, K_CmdFinish, NULL, 1);
    dispatch_ind(p, cmd, K_CmdWakeRegions, NULL, SGA_BODIES);

    /* an empty world (no body slot ever used, no joints, no ragdolls: the newest stats, a few steps old) only applies its
       commands and answers its queries: the ~150-300 dispatches of a full step cost ~10 ms on some GPUs for nothing. The
       first spawn shows up in the stats a few steps later, and from then on every step is a full one. Never in
       deterministic mode (the stats' lag differs run to run). */
    {
        sg_physics_stats ist;
        static int idle_off = -1;
        if (idle_off < 0) { const char* e = getenv("SGPU_PHYSICS_IDLE"); idle_off = e && strcmp(e, "0") == 0; }
        if (!idle_off && !(d->flags & SG_PHYSICS_DETERMINISTIC) && p->recorded_steps > STATS_SLOTS + 2 &&
            sg_physics_get_stats(p, &ist) == SG_OK && ist.body_slots == 0 && ist.bodies_alive == 0 && ist.joints == 0 &&
            hc == 0) {   /* (ragdoll parts count as alive bodies) */
            if (!(d->flags & SG_PHYSICS_NO_QUERIES)) record_queries(p, cmd);
            VkBufferCopy icp = { 0, (VkDeviceSize)slot * SGC_COUNT * 4, SGC_COUNT * 4 };
            vkCmdCopyBuffer(cmd, p->counters.buffer, p->stats_rb.buffer, 1, &icp);
            sg_cmd_barrier(cmd);
            if (p->ts_ok) vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, p->ts_pool, slot * 2 + 1);
            return;
        }
    }

    /* ---- joint colouring (only when joints changed: indirect args are 0 otherwise) */
    if (d->max_joints) {
        dispatch_ind(p, cmd, K_JointRecolorClear, NULL, SGA_RECOLOR_B);
        for (int r = 0; r < JOINT_COLOR_ROUNDS; r++) dispatch_ind(p, cmd, K_JointColorRound, NULL, SGA_RECOLOR_J);
        dispatch_ind(p, cmd, K_JointColorFinish, NULL, SGA_RECOLOR_J);
        dispatch(p, cmd, K_JointArgs, NULL, 1);
    }

    /* ---- broadphase */
    dispatch(p, cmd, K_ResetCounters, NULL, 1);
    dispatch_ind(p, cmd, K_BroadCount, NULL, SGA_BODIES);
    dispatch(p, cmd, K_ScanBlocks, NULL, (p->grid_cap + SGP_SCAN_BLOCK - 1) / SGP_SCAN_BLOCK);
    dispatch(p, cmd, K_ScanSums, NULL, 1);
    dispatch(p, cmd, K_ScanAdd, NULL, (p->grid_cap + 255) / 256);
    dispatch_ind(p, cmd, K_BroadScatter, NULL, SGA_BODIES);
    dispatch_ind(p, cmd, K_BroadPairs, NULL, SGA_BODIES);
    if (d->flags & SG_PHYSICS_DETERMINISTIC) {
        /* the broadphase appends pairs in whatever order its atomics land: sort them (ascending bitonic network over the
           capacity rounded up to a power of two; the slots past the pair count are +infinity and never move), so pair p
           is the same pair on every run and everything indexed by it (colours, manifolds, warm starts) follows */
        /* blocks of 512 sorted in groupshared memory in one dispatch, then per larger k: its masks >= 512 as global
           passes and the rest in groupshared again (21 dispatches for 16K pairs instead of 105) */
        const uint32_t block = 512;
        uint32_t n2 = block;
        while (n2 < p->pair_cap) n2 <<= 1;
        sgp_push sp;
        push_u(&sp, 0, 0, 0, 0);
        dispatch(p, cmd, K_PairSortLocal, &sp, n2 / block);
        for (uint32_t k = block * 2; k <= n2; k <<= 1) {
            for (uint32_t j = k; j > block; j >>= 1) {
                push_u(&sp, j == k ? k - 1 : j >> 1, 0, 0, 0);   /* partner = i ^ mask: the flip first, then the halves */
                dispatch(p, cmd, K_PairSort, &sp, (n2 + 63) / 64);
            }
            push_u(&sp, k, 0, 0, 0);
            dispatch(p, cmd, K_PairSortLocal, &sp, n2 / block);
        }
    }
    dispatch(p, cmd, K_PairArgs, NULL, 1);

    /* ---- narrowphase */
    dispatch_narrowphase(p, cmd);
    if (d->max_joints) dispatch_ind(p, cmd, K_JointWake, NULL, SGA_JOINTS);

    /* ---- islands: connected bodies share one sleep counter (the minimum) */
    bool islands = (d->flags & SG_PHYSICS_ISLAND_SLEEP) || (!(d->flags & SG_PHYSICS_BODY_SLEEP) && d->solver == SG_PHYSICS_SOLVER_GRAPH_COLOR);
    if (!(d->flags & SG_PHYSICS_NO_SLEEP) && islands) {
        dispatch_ind(p, cmd, K_IslandInit, NULL, SGA_BODIES);
        for (int r = 0; r < 4; r++) {
            dispatch(p, cmd, K_IslandHook, NULL, (p->pair_cap > d->max_joints ? p->pair_cap : d->max_joints + 63) / 64 + 1);
            dispatch_ind(p, cmd, K_IslandJump, NULL, SGA_BODIES);
        }
        dispatch_ind(p, cmd, K_IslandMinSleep, NULL, SGA_BODIES);
        dispatch_ind(p, cmd, K_IslandApply, NULL, SGA_BODIES);
    }

    /* ---- solve */
    if (d->solver == SG_PHYSICS_SOLVER_JACOBI) {
        dispatch_ind(p, cmd, K_JacobiBodyList, NULL, SGA_PAIRS);
        dispatch_ind(p, cmd, K_JacobiPrepare, NULL, SGA_PAIRS);
        for (uint32_t sub = 0; sub < d->substeps; sub++) {
            if (p->substep_fn) { p->substep_fn(p->substep_user, cmd, sub, dt / (float)d->substeps); sg_cmd_barrier(cmd); }
            dispatch_ind(p, cmd, K_IntegrateVelocitiesK, NULL, SGA_BODIES);
            dispatch_ind(p, cmd, K_JacobiWarm, NULL, SGA_PAIRS);
            dispatch_ind(p, cmd, K_JacobiApply, NULL, SGA_BODIES);
            record_joints(p, cmd, 1, 1);
            for (uint32_t it = 0; it < d->iterations; it++) {
                push_u(&ps, 1, 0, 0, 0);
                dispatch_ind(p, cmd, K_JacobiSolve, &ps, SGA_PAIRS);
                dispatch_ind(p, cmd, K_JacobiApply, NULL, SGA_BODIES);
                for (uint32_t jp = 0; jp < JOINT_PASSES; jp++) record_joints(p, cmd, 1, 0);
            }
            dispatch_ind(p, cmd, K_IntegratePositionsK, NULL, SGA_BODIES);
            for (uint32_t it = 0; it < d->relax_iterations; it++) {
                push_u(&ps, 0, 0, 0, 0);
                dispatch_ind(p, cmd, K_JacobiSolve, &ps, SGA_PAIRS);
                dispatch_ind(p, cmd, K_JacobiApply, NULL, SGA_BODIES);
                record_joints(p, cmd, 0, 0);
            }
        }
        dispatch_ind(p, cmd, K_JacobiRestitution, NULL, SGA_PAIRS);
        dispatch_ind(p, cmd, K_JacobiApply, NULL, SGA_BODIES);
    } else {
        /* adapt the colour count to what recent steps needed (stats lag a few steps). The last slot is the overflow
           colour (serial, or Jacobi for piles): a too-small limit costs speed or stiffness, never contacts, so the limit grows
           as soon as anything overflows and shrinks (a colour per step) only after a calm second. */
        sg_physics_stats st;
        uint32_t L = p->color_limit;
        const bool det = (d->flags & SG_PHYSICS_DETERMINISTIC) != 0;
        if (det) {
            /* fixed limits: the adaptive ones follow stats that arrive a few steps late, a different step each run */
            /* 8 slots (7 parallel colours + the serial overflow, which is in pair order here): every slot is a dispatch per
               pass, and most scenes colour in 4-6; SGPU_PHYSICS_DET_COLORS overrides (2..COLOR_SLOTS) */
            static uint32_t det_colors;
            if (!det_colors) {
                const char* e = getenv("SGPU_PHYSICS_DET_COLORS");
                det_colors = e ? (uint32_t)atoi(e) : 8;
                if (det_colors < 2) det_colors = 2;
                if (det_colors > COLOR_SLOTS) det_colors = COLOR_SLOTS;
            }
            L = p->color_limit = det_colors;
            p->jp_rounds = 8;
            p->ovf_jacobi = 0;
            /* the fused substep records the same passes in the same order (two dispatches instead of ~40): its on/off
               choice may follow the late stats without changing a bit of the result */
            if (sg_physics_get_stats(p, &st) == SG_OK && st.step > p->color_seen) {
                p->color_seen = st.step;
                if (!p->fused_allowed) { const char* e = getenv("SGPU_PHYSICS_FUSED"); p->fused_allowed = e && strcmp(e, "0") == 0 ? -1 : 1; }
                p->fused = p->fused_allowed > 0 && st.contacts <= SGP_FUSED_MAX && st.joints <= SGP_FUSED_MAX;
            }
        } else if (sg_physics_get_stats(p, &st) == SG_OK && st.step > p->color_seen) {
            p->color_seen = st.step;
            /* (the colours in use and the overflow's slot: every slot is dispatched every pass, and a colour more than this
               step has goes to the overflow until the limit has grown) */
            uint32_t want = st.colors_used + 1 > 2 ? st.colors_used + 1 : 2;
            if (st.color_serial) { want = want > L + 4 ? want : L + 4; p->color_calm = 0; }
            else p->color_calm++;
            if (want > COLOR_SLOTS) want = COLOR_SLOTS;
            if (want > L) L = want;
            else if (want < L && p->color_calm >= 60) L--;   /* calm: one colour per step down to what is used */
            p->color_limit = L;
            /* Jones-Plassmann rounds: more while pairs are left for the speculative round, fewer while none are */
            if (st.colors_late > 0) p->jp_rounds = p->jp_rounds + 2 < SGP_JP_ROUNDS ? p->jp_rounds + 2 : SGP_JP_ROUNDS;
            else if (p->jp_rounds > 2) p->jp_rounds--;
            /* overflow mode: Jacobi once the overflow colour outgrows a serial pass, serial again after a calm second */
            if (st.color_serial > SGP_OVF_SERIAL_MAX) { p->ovf_jacobi = 1; p->ovf_calm = 0; }
            else if (p->ovf_jacobi && ++p->ovf_calm >= 60) p->ovf_jacobi = 0;
            if (!p->fused_allowed) { const char* e = getenv("SGPU_PHYSICS_FUSED"); p->fused_allowed = e && strcmp(e, "0") == 0 ? -1 : 1; }
            p->fused = p->fused_allowed > 0 && !p->ovf_jacobi && st.contacts <= SGP_FUSED_MAX && st.joints <= SGP_FUSED_MAX;
        }
        uint32_t J = p->ovf_jacobi;
        /* Jones-Plassmann rounds (compact colours), then one speculative round for the rest (ColoringRound) */
        push_u(&ps, 0, 0, L, 1);
        dispatch_ind(p, cmd, K_ColorPropose, &ps, SGA_PAIRS);
        for (uint32_t r = 1; r <= p->jp_rounds; r++) {
            push_u(&ps, 0, 0, L, r);
            dispatch_ind(p, cmd, K_ColorRound, &ps, SGA_PAIRS);
        }
        if (!det) {   /* the speculative round races (atomics): deterministic steps send what's left to the overflow colour */
            push_u(&ps, 0, 1, L, 0);
            dispatch_ind(p, cmd, K_ColorRound, &ps, SGA_PAIRS);
        }
        push_u(&ps, 0, 0, L, J);
        dispatch_ind(p, cmd, K_ColorOverflow, &ps, SGA_PAIRS);
        push_u(&ps, det ? 1u : 0u, 0, L, J);   /* x = 1: ColorArgs puts the overflow colour in pair order (serial solve) */
        dispatch(p, cmd, K_ColorArgs, &ps, 1);
        if (J) {   /* the overflow colour's per-body lists (0 groups while it is empty) */
            dispatch_ind(p, cmd, K_GsOverflowClear, &ps, SGA_OVF_BODIES);
            dispatch_ind(p, cmd, K_GsOverflowList, &ps, SGA_COLOR + L - 1);
        }
        dispatch_ind(p, cmd, K_GsPrepare, &ps, SGA_PAIRS);
        if (p->fused && !J) {
            /* a small world: each substep's passes in two dispatches (the same passes, in the same order) */
            for (uint32_t sub = 0; sub < d->substeps; sub++) {
                if (p->substep_fn) { p->substep_fn(p->substep_user, cmd, sub, dt / (float)d->substeps); sg_cmd_barrier(cmd); }
                dispatch_ind(p, cmd, K_IntegrateVelocitiesK, NULL, SGA_BODIES);
                push_u(&ps, d->iterations, d->max_joints ? JOINT_PASSES : 0, L, 0);
                dispatch(p, cmd, K_GsFusedBias, &ps, 1);
                dispatch_ind(p, cmd, K_IntegratePositionsK, NULL, SGA_BODIES);
                push_u(&ps, d->relax_iterations, d->max_joints ? 1 : 0, L, 0);
                dispatch(p, cmd, K_GsFusedRelax, &ps, 1);
            }
            push_u(&ps, 0, 0, L, 0);
            dispatch(p, cmd, K_GsFusedRestitution, &ps, 1);
        } else {
        for (uint32_t sub = 0; sub < d->substeps; sub++) {
            if (p->substep_fn) { p->substep_fn(p->substep_user, cmd, sub, dt / (float)d->substeps); sg_cmd_barrier(cmd); }
            dispatch_ind(p, cmd, K_IntegrateVelocitiesK, NULL, SGA_BODIES);
            gs_colors(p, cmd, K_GsWarm, 0, L, J);
            record_joints(p, cmd, 1, 1);
            for (uint32_t it = 0; it < d->iterations; it++) { gs_colors(p, cmd, K_GsSolve, 1, L, J); for (uint32_t jp = 0; jp < JOINT_PASSES; jp++) record_joints(p, cmd, 1, 0); }
            dispatch_ind(p, cmd, K_IntegratePositionsK, NULL, SGA_BODIES);
            for (uint32_t it = 0; it < d->relax_iterations; it++) { gs_colors(p, cmd, K_GsSolve, 0, L, J); record_joints(p, cmd, 0, 0); }
        }
        gs_colors(p, cmd, K_GsRestitution, 0, L, J);
        }
    }

    /* ---- contact events (before Finalize: the sleep state is the one this step's broadphase saw) */
    record_events(p, cmd);

    /* ---- warm-start persistence, finalize + sleep */
    dispatch(p, cmd, K_HashClear, NULL, (p->hash_cap + 255) / 256);
    dispatch_ind(p, cmd, K_HashStoreK, NULL, SGA_PAIRS);
    dispatch_ind(p, cmd, narrow_variants() ? K_CcdClampWeb : K_CcdClamp, NULL, SGA_BODIES);   /* the same casts */
    dispatch_ind(p, cmd, K_Finalize, NULL, SGA_BODIES);

    /* ---- queries */
    if (!(d->flags & SG_PHYSICS_NO_QUERIES)) record_queries(p, cmd);

    /* ---- stats */
    VkBufferCopy cp = { 0, (VkDeviceSize)slot * SGC_COUNT * 4, SGC_COUNT * 4 };
    vkCmdCopyBuffer(cmd, p->counters.buffer, p->stats_rb.buffer, 1, &cp);
    sg_cmd_barrier(cmd);
    if (p->ts_ok) vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, p->ts_pool, slot * 2 + 1);
}

void sg_physics_record_export(sg_physics* p, VkCommandBuffer cmd, sg_buffer* dst, VkDeviceSize offset,
                              uint32_t stride_bytes, uint32_t format_flags, uint32_t first, uint32_t count, uint32_t dst_base,
                              uint32_t dst_capacity)
{
    if (!p || !cmd || !dst || !count || !kernels_ready(p)) return;
    if (first >= p->desc.max_bodies) return;
    if (count > p->desc.max_bodies - first) count = p->desc.max_bodies - first;
    /* bind from the 64-byte aligned part of the offset, pass the remainder in words */
    VkDeviceSize align = p->ctx->props.limits.minStorageBufferOffsetAlignment;
    if (align < 4) align = 4;
    VkDeviceSize base = offset / align * align;
    p->binds[SGP_B_EXPORT].buffer = dst;
    p->binds[SGP_B_EXPORT].offset = base;
    sgp_push ps;
    memset(&ps, 0, sizeof ps);
    ps.u[0] = first; ps.u[1] = count; ps.u[2] = format_flags; ps.u[3] = stride_bytes / 4;
    ps.v[0] = (uint32_t)((offset - base) / 4); ps.v[1] = dst_base; ps.v[2] = dst_capacity;
    dispatch(p, cmd, K_ExportTransforms, &ps, (count + 63) / 64);
    p->binds[SGP_B_EXPORT].buffer = &p->export_dummy;
    p->binds[SGP_B_EXPORT].offset = 0;
}

/* ------------------------------------------------------------------ accessors */
void sg_physics_get_buffers(sg_physics* p, sg_physics_buffers* out)
{
    memset(out, 0, sizeof *out);
    if (!p) return;
    out->bodies = &p->bodies; out->counters = &p->counters; out->commands = &p->cmds; out->command_results = &p->cmd_results;
    out->queries = &p->queries; out->query_results = &p->query_results; out->joints = &p->joints;
    out->manifolds = &p->manifolds; out->pairs = &p->pairs; out->constraints = &p->constraints;
    out->events = p->ev_on ? &p->events : NULL;
    out->max_bodies = p->desc.max_bodies; out->max_commands = p->desc.max_commands; out->max_queries = p->desc.max_queries;
    out->max_joints = p->desc.max_joints; out->max_pairs = p->pair_cap;
}

uint32_t sg_physics_gameplay_binds(sg_physics* p, uint32_t base, sg_bind* out)
{
    sg_buffer* b[7] = { &p->bodies, &p->counters, &p->cmds, &p->cmd_results, &p->queries, &p->query_results, &p->joints };
    for (uint32_t i = 0; i < 7; i++) out[i] = (sg_bind){ .binding = base + i, .buffer = b[i] };
    return 7;
}

uint32_t sg_physics_gameplay_layout(uint32_t base, sg_binding_layout* out)
{
    for (uint32_t i = 0; i < 7; i++) out[i] = (sg_binding_layout){ base + i, SG_BIND_STORAGE_BUFFER };
    return 7;
}

sg_result sg_physics_get_stats(sg_physics* p, sg_physics_stats* out)
{
    if (!p || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_get_stats: bad argument");
    memset(out, 0, sizeof *out);
    /* newest slot whose end timestamp is available (the counters copy precedes it) */
    for (uint32_t back = 1; back <= STATS_SLOTS; back++) {
        uint32_t slot = (p->stats_next + STATS_SLOTS - back) % STATS_SLOTS;
        if (!p->stats_step[slot]) continue;
        uint64_t ts[4] = { 0 };
        bool ready = false;
        if (p->ts_ok) {
            VkResult vr = vkGetQueryPoolResults(p->ctx->device, p->ts_pool, slot * 2, 2, sizeof ts, ts, 16,
                                                VK_QUERY_RESULT_64_BIT | VK_QUERY_RESULT_WITH_AVAILABILITY_BIT);
            ready = (vr == VK_SUCCESS || vr == VK_NOT_READY) && ts[1] && ts[3];
        } else {
            ready = back >= STATS_SLOTS - 1;   /* no timestamps: assume frames in flight have completed */
        }
        if (!ready) continue;
        VkMappedMemoryRange mr = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = p->stats_rb.memory, .size = VK_WHOLE_SIZE };
        vkInvalidateMappedMemoryRanges(p->ctx->device, 1, &mr);
        const uint32_t* c = (const uint32_t*)p->stats_rb.mapped + (size_t)slot * SGC_COUNT;
        out->step = p->stats_step[slot];
        out->bodies_alive = c[SGC_ALIVE]; out->bodies_awake = c[SGC_AWAKE]; out->body_slots = c[SGC_HWM];
        out->pairs = c[SGC_PAIRS]; out->contacts = c[SGC_CONTACTS]; out->joints = c[SGC_JOINTS];
        out->commands = c[SGC_CMDS]; out->queries = c[SGC_QUERIES]; out->commands_dropped = c[SGC_CMD_DROPPED];
        out->queries_dropped = c[SGC_QUERY_DROPPED]; out->spawn_failed = c[SGC_SPAWN_FAILED];
        out->grid_entries = c[SGC_GRID_ENTRIES]; out->large_bodies = c[SGC_LARGE_COUNT];
        /* colours: highest parallel colour in use (+1) and the overflow colour's size, for the limit that step used */
        uint32_t lim = c[SGC_COLOR_LIMIT] >= 2 && c[SGC_COLOR_LIMIT] <= COLOR_SLOTS ? c[SGC_COLOR_LIMIT] : (p->color_limit ? p->color_limit : COLOR_SLOTS);
        out->colors_late = c[SGC_COLOR_LATE];
        out->colors_used = 0;
        for (uint32_t k = 0; k + 1 < lim; k++) if (c[SGC_COLOR_COUNT + k]) out->colors_used = k + 1;
        out->color_serial = c[SGC_COLOR_COUNT + lim - 1];
        out->overflow = (c[SGC_GRID_OVERFLOW] ? 1u : 0u) | (c[SGC_PAIR_OVERFLOW] ? 2u : 0u) | (c[SGC_COLOR_OVERFLOW] ? 4u : 0u) |
                        (c[SGC_LARGE_OVERFLOW] ? 8u : 0u) | (c[SGC_LIST_OVERFLOW] ? 16u : 0u);
        if (p->ts_ok && ts[2] >= ts[0]) out->gpu_ms = (double)(ts[2] - ts[0]) * p->ctx->timestamp_period * 1e-6;
        return SG_OK;
    }
    return 1;
}

sg_result sg_physics_read_bodies(sg_physics* p, uint32_t first, uint32_t count, float* out)
{
    if (!p || !out || first + count > p->desc.max_bodies) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_read_bodies: bad range");
    return sg_immediate_download(p->ctx, &p->bodies, (VkDeviceSize)first * SGP_BODY_FLOATS * 4, out, (VkDeviceSize)count * SGP_BODY_FLOATS * 4);
}

sg_result sg_physics_read_query_results(sg_physics* p, uint32_t first, uint32_t count, void* out)
{
    if (!p || !out || first + count > p->desc.max_queries) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_read_query_results: bad range");
    return sg_immediate_download(p->ctx, &p->query_results, (VkDeviceSize)first * SGP_RESULT_WORDS4 * 16, out, (VkDeviceSize)count * SGP_RESULT_WORDS4 * 16);
}

sg_result sg_physics_read_command_results(sg_physics* p, uint32_t first, uint32_t count, void* out)
{
    if (!p || !out || first + count > p->desc.max_commands) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_read_command_results: bad range");
    return sg_immediate_download(p->ctx, &p->cmd_results, (VkDeviceSize)first * 16, out, (VkDeviceSize)count * 16);
}

sg_result sg_physics_read_counters(sg_physics* p, uint32_t* out)
{
    if (!p || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_physics_read_counters: bad argument");
    return sg_immediate_download(p->ctx, &p->counters, 0, out, SGC_COUNT * 4);
}

sg_buffer* sgp_events_buffer(sg_physics* p) { return p && p->ev_on && p->events.buffer ? &p->events : NULL; }

/* rollback: the warm-start table as packed records at dst + offset (16-byte header with the count, then up to pair_cap
   records of 18 words), or back. */
VkDeviceSize sgp_hash_pack_bytes(sg_physics* p) { return p ? 16 + (VkDeviceSize)p->pair_cap * 18 * 4 : 0; }
void sgp_hash_pack(sg_physics* p, VkCommandBuffer cmd, sg_buffer* buf, VkDeviceSize offset, int save)
{
    if (!p || !buf || !buf->buffer || (offset & 3)) return;
    sgp_push ps;
    memset(&ps, 0, sizeof ps);
    ps.v[0] = (uint32_t)(offset / 4);
    ps.v[1] = p->pair_cap;
    p->binds[SGP_B_EXPORT].buffer = buf;
    p->binds[SGP_B_EXPORT].offset = 0;
    if (save) {
        vkCmdFillBuffer(cmd, buf->buffer, offset, 16, 0);
        sg_cmd_barrier(cmd);
        dispatch(p, cmd, K_HashPack, &ps, (p->hash_cap + 63) / 64);
    } else {
        dispatch(p, cmd, K_HashClear, NULL, (p->hash_cap + 255) / 256);
        dispatch(p, cmd, K_HashUnpack, &ps, (p->pair_cap + 63) / 64);
    }
    p->binds[SGP_B_EXPORT].buffer = &p->export_dummy;
}

sg_buffer* sgp_debug_buffer(sg_physics* p, uint32_t binding)
{
    return p && binding < SGP_B_COUNT ? p->binds[binding].buffer : NULL;
}

void sg_physics_set_profile_hook(sg_physics* phys, sg_physics_profile_begin_fn begin, sg_physics_profile_end_fn end, void* user)
{
    if (!phys) return;
    phys->profile_begin = begin; phys->profile_end = end; phys->profile_user = user;
}
