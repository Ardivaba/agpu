/* acoustics_module.c — the GPU acoustic simulation as a game module (docs/audio-design.md). Owner: acoustics.
 *
 * Every frame (frame(), after the frame passes, before the readback copy of the event ring):
 *   acoustics_events.comp   sound records -> source table, acoustic indices written back into the records
 * Every simulation update (rate from the quality):
 *   acoustics_tlas.comp     top level of the acoustic BVH from sg_instances
 *   acoustics_direct.comp   direct paths (transmission per band, partial occlusion)
 *   acoustics_reflect.comp  listener rays: histograms per source, early specular taps, room statistics
 *   copy of the results into a host-visible ring slot; read SG_RING frames later in update().
 * The CPU accumulates, fits the late reverb and posts to the spatial renderer (spatial.h) and the report. */
#include "acoustics.h"
#include "audio.h"
#include "spatial.h"
#include "game/module.h"
#include "core/core.h"
#include "scene/scene.h"
#include "scene/scene_internal.h"
#include "sg_engine_shaders.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* audio-dsp's renderer: called once spatial.c exists in the tree (set to 1 then) */
#ifndef AC_HAVE_SPATIAL
#define AC_HAVE_SPATIAL 1
#endif

sg_audio* sg_audio_module_get(sg_game* game, int open);   /* audio_module.c */
sg_scene* sg_scene_module_get(sg_game* game);             /* scene_module.c */

enum { B_EVENTS, B_CAMERA, B_INST, B_MESHES, B_NODES, B_TRIS, B_TLAS, B_LEAVES, B_SOURCES, B_HIST, B_OUT, B_INSTMAT,
       B_INSTGPU, B_MATS, B_SCRATCH, B_STATS, B_RECORDS, B_RAYS, B_COUNT };

typedef struct ac_push {
    uint32_t frame, seed, rays, bounces;
    uint32_t rain, bins, voices, flags;
    float    bin_s, unit, range, time;
    uint32_t inst_cap, mesh_count, direct_samples, hold;
    uint32_t event_cap, ray_base, budget, pad2;
    uint32_t update_index, pad3, pad4, pad5;
} ac_push;
_Static_assert(sizeof(ac_push) == 96, "AcPush");

typedef struct ac_source_gpu { float pos[4], orient[4], params[4]; uint32_t state[4]; } ac_source_gpu;
typedef struct ac_tap_gpu { uint32_t key[4]; float geo[4], g[8]; } ac_tap_gpu;
typedef struct ac_out_gpu {
    float direct[8], info[4];
    struct { float g[8], info[4], c0[4], c1[4]; } path[3];   /* AcPathOut */
    ac_tap_gpu taps[AC_TAPS];
} ac_out_gpu;
_Static_assert(sizeof(ac_out_gpu) == 288 + 64 * AC_TAPS, "AcOut");
typedef struct ac_mat_gpu { float a[8], s[8], t[8]; } ac_mat_gpu;

#define AC_STATS_WORDS 32
#define AC_RB_SLOTS 3
#define AC_DEBUG_RAYS 48
#define AC_OPEN_PATHS 3
#define AC_STATIC_BIT 0x10000u   /* instmat.x: this slot's geometry is in the static world BVH */

typedef struct ac_quality { uint32_t rays, bounces, rain, sources, direct; float hz, path_hz; } ac_quality;
static const ac_quality k_quality[] = {
    { 1024, 6, 8, 32, 8, 10, 20 },     /* low */
    { 2048, 10, 16, 64, 8, 15, 30 },   /* medium */
    { 4096, 16, 24, 64, 16, 20, 30 },  /* high */
    { 8192, 24, 32, 64, 32, 30, 30 },  /* ultra */
};

typedef struct ac_mesh_cache {
    const void* src; uint32_t vc, ic, gen; int built, wanted;
    ac_blas blas;
} ac_mesh_cache;

typedef struct ac_tap_cpu {   /* an early specular path kept across updates */
    uint32_t key, misses;
    float len, dir[3], gain[8];
} ac_tap_cpu;

typedef struct ac_src_cpu {
    uint32_t gen, updates;
    float    hist[AC_MAX_BINS * AC_BANDS * 4];
    float    direct[8], visible, dist;
    struct ac_open { float len, dir[3], gain[8], corners[2][3]; int ncorners; } op[AC_OPEN_PATHS];   /* opening paths, shortest first */
    float    energy[8], edt[8], t20[8], drr, arrival[3];
    float    pos[3];
    ac_tap_cpu taps[AC_TAPS];
    int      live;
} ac_src_cpu;

typedef struct ac_state {
    sg_game*    game;
    sg_context* ctx;
    ac_quality  q;
    uint32_t    bins, voices, event_cap;
    float       unit, range, hold, beta;
    float       bin_s;
    int         failed;
    int         probes;          /* opening paths ("probes": false = off) */
    uint32_t    probe_slices;    /* probes re-tested per update: 1 / probe_slices of them ("probeSlices") */
    float       box_below, weld_div;   /* geometry: meshes smaller than this become their box; weld cell = extent / weld_div */
    sg_pipeline p_events, p_tlas, p_direct, p_reflect, p_gather, p_probes, p_sssp, p_paths;
    sg_buffer   meshes, nodes, tris, tlas, leaves, sources, hist, outs, instmat, instgpu, mats, scratch, stats, dummy, records, rayrecs;
    uint32_t    inst_cap;           /* instmat / instgpu sized for */
    uint32_t    mesh_count;         /* in the meshes table */
    ac_mesh_cache* cache; uint32_t cache_count;
    uint64_t    geom_sig, inst_sig;
    uint32_t    geom_tris, geom_source_tris, static_tris;
    double      geom_ms;
    int         pools_dirty;
    uint32_t*   moved; uint32_t moved_count, moved_cap;   /* entities GPU# re-materialled: never baked static */
    ac_material_table mt;
    /* readback ring */
    sg_buffer   rb[AC_RB_SLOTS];
    uint64_t    rb_frame[AC_RB_SLOTS];
    int         rb_pending[AC_RB_SLOTS];
    double      rb_time[AC_RB_SLOTS];
    uint32_t    rb_next;
    size_t      hist_bytes, out_bytes, stats_bytes, src_bytes, dbg_bytes;
    float       dbg_rays[AC_DEBUG_RAYS][8][3]; uint32_t dbg_points[AC_DEBUG_RAYS]; float dbg_energy[AC_DEBUG_RAYS][8];
    /* clock */
    uint64_t    frame;
    double      time, next_update;
    uint32_t    updates;
    uint32_t    batch, batches, max_batches;   /* the update in progress: its frame, of how many */
    double      frame_dt;
    int         geom_logged;
    /* results */
    uint8_t*    wanted;             /* per scene mesh: some entity has it in the acoustic scene (sync_geometry) */
    uint64_t    want_sig;
    uint32_t    want_n;
    ac_src_cpu* src;                /* AC_SLOTS */
    float       t60[8], t60_smooth[8], lfree, escape, sabine[8], eyring[8], late_dir[4], mixing;
    int         room_valid;
    uint32_t    live_count;      /* live sources of the last processed update, the listener included */
    double      last_reverb_post;
    float       listener[3], listener_q[4], listener_prev[3];
    FILE*       report;
    float       post[AC_MAX_BINS * AC_BANDS * 4];   /* a source's histogram as posted (accumulated + taps not sent as paths) */
    double      gpu_ms_last;
    /* live control (GPU# Acoustics.SetEnabled / SetQuality, event 11) and what GPU# reads back (binding 29) */
    int         bypass;          /* 1: the simulation runs, but every source is posted free field (dry, no occlusion) */
    int         quality;         /* preset index 0..3 */
    int         asleep;          /* 1: nothing is simulated and nothing dispatched (Acoustics.SetActive( false ), "start": "off") */
    float       closed;          /* how closed the room is, smoothed (sg_audio_set_closed) */
    float       bands[8];        /* "bands": how much of the room each octave keeps, as amplitude */
    int         banded;          /* 1: not all of them are 1 */
    int         woke;            /* it was just woken: forget the sources of before */
    int         marked;          /* "scene": "marked": only entities with an "acoustic" key are in the acoustic scene */
    sg_buffer   info;            /* AC_INFO_BINDING: vec4[4] */
} ac_state;

static const cJSON* obj(const cJSON* o, const char* name) { return o ? cJSON_GetObjectItemCaseSensitive(o, name) : NULL; }
static double num(const cJSON* o, const char* name, double def) { const cJSON* v = obj(o, name); return cJSON_IsNumber(v) ? v->valuedouble : def; }

static const char* env(const char* name)
{
    const char* v = getenv(name);
    return v && v[0] ? v : NULL;
}

/* ------------------------------------------------------------------ GLSL for every pass (GPU# helpers) */
/* What GPU# reads back of the simulation (Acoustics.ReverbTime, Enabled, Quality, ActiveSources): a small storage buffer
   at binding 29 (module range 24..31: 24 components, 25 UI, 26 particles), written every frame. vec4 [0] T60 of bands
   0..3, [1] bands 4..7 (seconds, the listener's room, smoothed), [2] (module present, simulation on, quality 0..3, live
   sources), [3] (updates, mean free path m, escape fraction, sources budget). Declared only for projects the module
   is on for (a pure function of project.json, as the module contract asks); elsewhere the accessors are stubs. */
#define AC_INFO_BINDING 29u
static const char k_glsl[] =
    "// ---- acoustics module (src/audio/acoustics_module.c, docs/audio-design.md)\n"
    "#define SG_EVENT_ACOUSTIC_MATERIAL 8u\n"
    "#define SG_EVENT_ACOUSTIC_SOURCE 9u\n"
    "#define SG_EVENT_ACOUSTIC_ORIENT 10u\n"
    "#define SG_EVENT_ACOUSTIC_CONTROL 11u\n"
    "void sgSoundSource(int slot, float radius, float directivity, float sharpness, bool simulate, int priority) {\n"
    "    uint b = (simulate ? 1u : 0u) | (uint(clamp(priority, 0, 255)) << 8) | (uint(clamp(directivity, 0.0, 1.0) * 255.0 + 0.5) << 16)\n"
    "           | (uint(clamp(sharpness * 16.0 + 0.5, 0.0, 255.0)) << 24);\n"
    "    sgEmit(SG_EVENT_ACOUSTIC_SOURCE, uint(slot), b, 0u, vec4(radius, 0.0, 0.0, 0.0));\n"
    "}\n"
    "void sgSoundOrient(int slot, vec4 q) { sgEmit(SG_EVENT_ACOUSTIC_ORIENT, uint(slot), 0u, 0u, q); }\n"
    "#ifdef SGPU_SCENE_GLSL\n"   /* with its slot + 1, so that the kernel has nothing to search */
    "void sgAcousticMaterial(uint entity, int material) { uint s = sgSceneFindEntity(entity); sgEmit(SG_EVENT_ACOUSTIC_MATERIAL, entity, uint(max(material, 0)), s == SG_NONE ? 0u : s + 1u, vec4(0.0)); }\n"
    "#else\n"
    "void sgAcousticMaterial(uint entity, int material) { sgEmit(SG_EVENT_ACOUSTIC_MATERIAL, entity, uint(max(material, 0)), 0u, vec4(0.0)); }\n"
    "#endif\n"
    "// on: 1 simulate, 0 free field (A/B), -1 keep; quality 0..3 (low .. ultra), -1 keep\n"
    "// on: 3 awake, 2 asleep (nothing simulated, every sound on the plain path, no cost)\n"
    "void sgAcousticActive(bool on) { sgEmit(SG_EVENT_ACOUSTIC_CONTROL, on ? 3u : 2u, 0xFFFFFFFFu, 0u, vec4(0.0)); }\n"
    "void sgAcousticStrength(float s) { sgEmit(SG_EVENT_ACOUSTIC_CONTROL, 4u, 0xFFFFFFFFu, 0u, vec4(0.0, 0.0, 0.0, s)); }\n"
    "#define SG_EVENT_ACOUSTIC_EAR 12u\n"
    "void sgAcousticControl(int on, int quality) { sgEmit(SG_EVENT_ACOUSTIC_CONTROL, uint(on), uint(quality), 0u, vec4(0.0)); }\n";
static const char k_glsl_info[] =
    "layout(std430, set = 0, binding = 29) readonly buffer SG_AcousticsInfo { vec4 sg_acoustics_info[4]; };\n"
    "float sgAcousticsT60(int band) { int b = clamp(band, 0, 7); return sg_acoustics_info[b >> 2][b & 3]; }\n"
    "float sgAcousticsReverbTime() { return 0.5 * (sg_acoustics_info[0].w + sg_acoustics_info[1].x); }\n"
    "bool  sgAcousticsOn() { return sg_acoustics_info[2].x > 0.5 && sg_acoustics_info[2].y > 0.5; }\n"
    "int   sgAcousticsQuality() { return int(sg_acoustics_info[2].z + 0.5); }\n"
    "int   sgAcousticsSources() { return int(sg_acoustics_info[2].w + 0.5); }\n"
    "float sgAcousticsMeanFreePath() { return sg_acoustics_info[3].y; }\n";
static const char k_glsl_stub[] =
    "float sgAcousticsT60(int band) { return 0.0; }\n"
    "float sgAcousticsReverbTime() { return 0.0; }\n"
    "bool  sgAcousticsOn() { return false; }\n"
    "int   sgAcousticsQuality() { return 0; }\n"
    "int   sgAcousticsSources() { return 0; }\n"
    "float sgAcousticsMeanFreePath() { return 0.0; }\n";

/* on by default for a project with sounds (zero setup); "acoustics": false off: what the project asks, before env */
static int ac_project_on(const cJSON* project)
{
    const cJSON* cfg = obj(obj(obj(project, "sgpu"), "audio"), "acoustics");
    if (cJSON_IsFalse(cfg)) return 0;
    return cJSON_IsObject(cfg) || cJSON_IsTrue(cfg) || cJSON_IsString(cfg) || cJSON_IsArray(obj(obj(obj(project, "sgpu"), "events"), "sounds"));
}

static char* ac_glsl(const cJSON* project)
{
    const char* extra = ac_project_on(project) ? k_glsl_info : k_glsl_stub;
    size_t a = sizeof k_glsl - 1, b = strlen(extra);
    char* s = (char*)malloc(a + b + 1);
    if (s) { memcpy(s, k_glsl, a); memcpy(s + a, extra, b + 1); }
    return s;
}

static uint32_t ac_layout(const cJSON* project, sg_binding_layout* out, uint32_t max)
{
    if (max < 1 || !ac_project_on(project)) return 0;
    out[0] = (sg_binding_layout){ AC_INFO_BINDING, SG_BIND_STORAGE_BUFFER };
    return 1;
}

/* ------------------------------------------------------------------ setup */
static sg_result make_pipe(ac_state* st, const uint32_t* words, size_t bytes, sg_pipeline* out)
{
    sg_binding_layout l[B_COUNT];
    for (uint32_t i = 0; i < B_COUNT; i++) l[i] = (sg_binding_layout){ i, SG_BIND_STORAGE_BUFFER };
    sg_spirv s = { (uint32_t*)words, bytes };
    return sg_compute_pipeline_create(st->ctx, &s, "main", l, B_COUNT, sizeof(ac_push), out);
}

static sg_result buf(ac_state* st, VkDeviceSize bytes, sg_mem_kind kind, sg_buffer* b)
{
    /* (the web's atomics arena is GPU memory: a host-visible readback can't be in it, and no shader touches one) */
    return sg_buffer_create(st->ctx, bytes < 16 ? 16 : bytes, kind == SG_MEM_GPU ? SG_BUFFER_USAGE_WEB_ATOMICS : 0u, kind, b);
}

static void ac_destroy(sg_game* game, void* state);

static sg_result ac_create(sg_game* game, const cJSON* project, void** out)
{
    *out = NULL;
    const cJSON* audio = obj(obj(project, "sgpu"), "audio");
    const cJSON* cfg = obj(audio, "acoustics");
    const char* force = env("SGPU_ACOUSTICS");
    if (!force) force = env("SGPU_AUDIO_ACOUSTICS");   /* audio-dsp's name for the same switch */
    /* on by default for a project with sounds (zero setup); "acoustics": false or SGPU_ACOUSTICS=0 off, an object / true
       / a quality name or SGPU_ACOUSTICS=1 on */
    int on = cJSON_IsObject(cfg) || cJSON_IsTrue(cfg) || cJSON_IsString(cfg) || cJSON_IsArray(obj(obj(obj(project, "sgpu"), "events"), "sounds"));
    if (force) on = force[0] != '0';
    if (cJSON_IsFalse(cfg)) on = 0;
    if (!on) return SG_OK;
    if (!sg_scene_module_get(game)) return SG_OK;   /* no geometry */

    ac_state* st = (ac_state*)calloc(1, sizeof *st);
    if (!st) return SG_ERROR;
    st->game = game;
    st->ctx = sg_game_context(game);
    const cJSON* qn = cJSON_IsObject(cfg) ? obj(cfg, "quality") : cfg;
    int qi = 1;
    const char* qs = cJSON_IsString(qn) ? qn->valuestring : env("SGPU_ACOUSTICS_QUALITY");
    if (qs) qi = !strcmp(qs, "low") ? 0 : !strcmp(qs, "high") ? 2 : !strcmp(qs, "ultra") ? 3 : 1;
    st->q = k_quality[qi];
    st->quality = qi;
    st->asleep = cJSON_IsString(obj(cfg, "start")) && !strcmp(obj(cfg, "start")->valuestring, "off");
    st->marked = cJSON_IsString(obj(cfg, "scene")) && !strcmp(obj(cfg, "scene")->valuestring, "marked");
    st->q.rays = (uint32_t)num(cfg, "rays", st->q.rays);
    st->q.bounces = (uint32_t)num(cfg, "bounces", st->q.bounces);
    st->q.rain = (uint32_t)num(cfg, "rain", st->q.rain);
    st->q.sources = (uint32_t)num(cfg, "sources", st->q.sources);
    st->q.direct = (uint32_t)num(cfg, "directSamples", st->q.direct);
    st->q.hz = (float)num(cfg, "updateHz", st->q.hz);
    if (st->q.rays < 64) st->q.rays = 64;
    if (st->q.rays > 1u << 20) st->q.rays = 1u << 20;
    if (st->q.bounces > 256) st->q.bounces = 256;
    float ir = (float)num(cfg, "irSeconds", qi == 0 ? 0.2 : 0.32);
    st->bin_s = 0.005f;
    st->bins = (uint32_t)ceilf(ir / st->bin_s);
    if (st->bins < 8) st->bins = 8;
    if (st->bins > AC_MAX_BINS) st->bins = AC_MAX_BINS;
    st->range = (float)num(cfg, "range", 120.0);
    st->unit = (float)num(cfg, "unit", 0.0254);
    st->hold = (float)num(cfg, "hold", 3.0);
    st->beta = (float)num(cfg, "smoothing", 0.35);
    for (int b = 0; b < 8; b++) {
        const cJSON* share = cJSON_GetArrayItem(obj(cfg, "bands"), b);
        const float w = cJSON_IsNumber(share) ? (float)share->valuedouble : 1.0f;
        st->bands[b] = w >= 0.0f && w < 1.0f ? w : 1.0f;
        if (st->bands[b] < 1.0f) st->banded = 1;
    }
    st->probes = !cJSON_IsFalse(obj(cfg, "probes"));
    st->box_below = (float)num(cfg, "boxBelow", 1.5);
    st->probe_slices = (uint32_t)num(cfg, "probeSlices", 4);
    if (st->probe_slices < 1) st->probe_slices = 1;
    if (st->probe_slices > 255) st->probe_slices = 255;
    st->weld_div = (float)num(cfg, "weld", 40.0);
    st->max_batches = (uint32_t)num(cfg, "spread", 8);   /* frames an update may be spread over (1 = all in one frame) */
    if (st->max_batches < 1) st->max_batches = 1;
    const cJSON* ev = obj(obj(project, "sgpu"), "events");
    st->voices = cJSON_IsNumber(obj(ev, "voices")) ? (uint32_t)obj(ev, "voices")->valueint : 32;
    if (st->voices > AC_MAX_SOURCES) st->voices = AC_MAX_SOURCES;
    st->event_cap = sg_game_events_buffer(game) && sg_game_events_buffer(game)->size > 16
                        ? (uint32_t)((sg_game_events_buffer(game)->size - 16) / 32) : 0;
    ac_materials_defaults(&st->mt);
    ac_materials_from_project(&st->mt, obj(audio, "materials"));

    sg_result r = SG_OK;
#define PIPE(field, name) if (!r) r = make_pipe(st, sg_spv_##name, sizeof sg_spv_##name, &st->field)
    PIPE(p_events, acoustics_events_comp);
    /* acoustics_tlas / _sssp run one 1024-thread workgroup; 512 where the device's workgroups are smaller (older Mali;
       SGPU_WG_512=1 tests it) */
    const char* wg512 = getenv("SGPU_WG_512");
    const bool small_wg = sg_game_context(game)->props.limits.maxComputeWorkGroupInvocations < 1024 || (wg512 && wg512[0] == '1');
    if (small_wg) { PIPE(p_tlas, acoustics_tlas_comp_wg512); }   /* (braces: PIPE is an if, an else would bind to it) */
    else { PIPE(p_tlas, acoustics_tlas_comp); }
    PIPE(p_direct, acoustics_direct_comp);
    PIPE(p_reflect, acoustics_reflect_comp);
    PIPE(p_gather, acoustics_gather_comp);
    PIPE(p_probes, acoustics_probes_comp);
    if (small_wg) { PIPE(p_sssp, acoustics_sssp_comp_wg512); }
    else { PIPE(p_sssp, acoustics_sssp_comp); }
    PIPE(p_paths, acoustics_paths_comp);
#undef PIPE
    st->hist_bytes = (size_t)AC_SLOTS * st->bins * AC_BANDS * 4 * 4;
    st->out_bytes = (size_t)AC_SLOTS * sizeof(ac_out_gpu);
    st->stats_bytes = AC_STATS_WORDS * 4;
    st->src_bytes = (size_t)(AC_SLOTS + 1) * sizeof(ac_source_gpu);
    st->dbg_bytes = (size_t)AC_DEBUG_RAYS * (st->q.bounces + 1) * 112;   /* the records of a few listener rays (overlay) */
    if (!r) r = buf(st, (VkDeviceSize)(2 * AC_MAX_TLAS) * 32, SG_MEM_GPU, &st->tlas);
    if (!r) r = buf(st, (VkDeviceSize)AC_MAX_TLAS * 64, SG_MEM_GPU, &st->leaves);
    if (!r) r = buf(st, st->src_bytes, SG_MEM_GPU, &st->sources);
    if (!r) r = buf(st, st->hist_bytes, SG_MEM_GPU, &st->hist);
    if (!r) r = buf(st, st->out_bytes, SG_MEM_GPU, &st->outs);
    if (!r) r = buf(st, sizeof(ac_mat_gpu) * AC_MAX_MATERIALS, SG_MEM_GPU, &st->mats);
    if (!r) r = buf(st, (8192 + 32768 + 96) * 4, SG_MEM_GPU, &st->scratch);   /* acoustics_probes_common.glsl AC_SCRATCH_WORDS */
    if (!r) r = buf(st, (VkDeviceSize)st->q.rays * (st->q.bounces + 1) * 112, SG_MEM_GPU, &st->records);   /* AcRec */
    if (!r) r = buf(st, (VkDeviceSize)st->q.rays * 64, SG_MEM_GPU, &st->rayrecs);   /* AcRayRec */
    if (!r) r = buf(st, st->stats_bytes, SG_MEM_GPU, &st->stats);
    if (!r) r = buf(st, 64, SG_MEM_GPU, &st->dummy);
    if (!r) r = buf(st, 64, SG_MEM_GPU, &st->info);
    for (int k = 0; k < AC_RB_SLOTS && !r; k++)
        r = buf(st, st->hist_bytes + st->out_bytes + st->stats_bytes + st->src_bytes + st->dbg_bytes, SG_MEM_READBACK, &st->rb[k]);
    if (!r) {
        ac_mat_gpu m[AC_MAX_MATERIALS];
        memset(m, 0, sizeof m);
        for (uint32_t i = 0; i < st->mt.count; i++) {
            memcpy(m[i].a, st->mt.m[i].absorption, 32);
            memcpy(m[i].s, st->mt.m[i].scattering, 32);
            memcpy(m[i].t, st->mt.m[i].transmission, 32);
        }
        r = sg_immediate_upload(st->ctx, &st->mats, 0, m, sizeof m);
        ac_source_gpu src[AC_SLOTS + 1];
        memset(src, 0, sizeof src);
        for (int i = 0; i < AC_SLOTS; i++) { src[i].orient[3] = 1; src[i].params[0] = 1; src[i].params[2] = 1; }
        if (!r) r = sg_immediate_upload(st->ctx, &st->sources, 0, src, sizeof src);
        if (!r) r = sg_immediate_fill(st->ctx, &st->tlas, 0, 32, 0);
    }
    st->src = (ac_src_cpu*)calloc(AC_SLOTS, sizeof(ac_src_cpu));
    if (r || !st->src) {
        sg_log(st->ctx, SG_LOG_ERROR, "acoustics: setup failed: %s", sg_last_error());
        ac_destroy(game, st);
        return SG_OK;   /* the game runs without acoustics */
    }
    const char* rep = env("SGPU_AUDIO_REPORT");
    if (rep) st->report = fopen(rep, "w");
    sg_log(st->ctx, SG_LOG_INFO, "acoustics: %u rays x %u bounces, rain %u, %u bins, %.0f Hz, %u voices", st->q.rays, st->q.bounces,
           st->q.rain, st->bins, st->q.hz, st->voices);
    *out = st;
    return SG_OK;
}

static void ac_destroy(sg_game* game, void* state)
{
    (void)game;
    ac_state* st = (ac_state*)state;
    if (!st) return;
    vkDeviceWaitIdle(st->ctx->device);
    sg_pipeline* ps[] = { &st->p_events, &st->p_tlas, &st->p_direct, &st->p_reflect, &st->p_gather, &st->p_probes, &st->p_sssp, &st->p_paths };
    for (size_t i = 0; i < sizeof ps / sizeof ps[0]; i++) if (ps[i]->pipeline) sg_pipeline_destroy(st->ctx, ps[i]);
    sg_buffer* bs[] = { &st->meshes, &st->nodes, &st->tris, &st->tlas, &st->leaves, &st->sources, &st->hist, &st->outs, &st->instmat,
                        &st->instgpu, &st->mats, &st->scratch, &st->stats, &st->dummy, &st->info, &st->records, &st->rayrecs, &st->rb[0], &st->rb[1], &st->rb[2] };
    for (size_t i = 0; i < sizeof bs / sizeof bs[0]; i++) if (bs[i]->buffer) sg_buffer_destroy(st->ctx, bs[i]);
    for (uint32_t i = 0; i < st->cache_count; i++) ac_blas_free(&st->cache[i].blas);
    free(st->cache);
    free(st->wanted);
    free(st->moved);
    free(st->src);
    if (st->report) fclose(st->report);
    free(st);
}

/* ------------------------------------------------------------------ geometry */
static uint64_t mix64(uint64_t h, uint64_t v) { h ^= v + 0x9E3779B97F4A7C15ull + (h << 6) + (h >> 2); return h; }

/* acoustic material of a render material id (its scene JSON "acoustic", else a keyword of its name) */
static uint32_t material_of(ac_state* st, sg_scene* s, uint32_t mat)
{
    if (mat >= s->material_count || !s->materials[mat].alive) return AC_MAT_NONE;
    const char* key = s->materials[mat].key;
    const cJSON* e;
    cJSON_ArrayForEach(e, obj(s->doc, "materials")) {
        const cJSON* n = obj(e, "name");
        if (cJSON_IsString(n) && !strcmp(n->valuestring, key)) {
            const cJSON* a = obj(e, "acoustic");
            if (cJSON_IsString(a)) { uint32_t m = ac_material_find(&st->mt, a->valuestring); if (m != AC_MAT_NONE) return m; }
            break;
        }
    }
    return ac_material_keyword(&st->mt, key);
}

static int upload_buffer(ac_state* st, sg_buffer* b, const void* data, size_t bytes)
{
    if (b->buffer && b->size >= bytes && bytes) return sg_immediate_upload(st->ctx, b, 0, data, bytes) == SG_OK;
    if (b->buffer) { vkDeviceWaitIdle(st->ctx->device); sg_buffer_destroy(st->ctx, b); }
    if (buf(st, bytes ? bytes : 16, SG_MEM_GPU, b)) return 0;
    return bytes ? sg_immediate_upload(st->ctx, b, 0, data, bytes) == SG_OK : 1;
}

/* per scene mesh: acoustic BLAS (built once per geometry), pooled into the node / triangle buffers */
static void sync_geometry(ac_state* st, sg_scene* s)
{
    uint32_t n = s->mesh_count;
    uint64_t sig = n;
    /* only meshes some entity has in the acoustic scene get a BLAS: a mesh drawn only by "acoustic": "none" entities
       (a Synty building with proxies) costs nothing (audio-town: ~180 such models) */
    uint64_t esig = mix64(n, s->entity_count);
    for (uint32_t i = 0; i < s->entity_count; i++) {
        const sg_scene_entity* e = &s->entities[i].pub;
        esig = mix64(esig, ((uint64_t)e->mesh << 32) ^ (uint64_t)(uintptr_t)e->json);
    }
    if (esig != st->want_sig || st->want_n != n) {   /* the JSON is read only when the entities changed */
        st->want_sig = esig;
        st->want_n = n;
        st->wanted = (uint8_t*)realloc(st->wanted, n ? n : 1);
        memset(st->wanted, 0, n ? n : 1);
        for (uint32_t i = 0; i < s->entity_count; i++) {
            const sg_scene_entity* e = &s->entities[i].pub;
            if (e->mesh >= n) continue;
            const cJSON* a = obj((const cJSON*)e->json, "acoustic");
            if (!a && st->marked) continue;
            if (cJSON_IsFalse(a) || (cJSON_IsString(a) && !strcmp(a->valuestring, "none"))) continue;
            st->wanted[e->mesh] = 1;
        }
    }
    const uint8_t* wanted = st->wanted;
    for (uint32_t i = 0; i < n; i++) {
        scene_mesh* m = &s->meshes[i];
        sig = mix64(sig, wanted[i]);
        sig = mix64(sig, (uint64_t)(uintptr_t)(m->alive ? (m->trace_vertices ? (void*)m->trace_vertices : (void*)m->vertices) : NULL));
        sig = mix64(sig, m->alive ? (uint64_t)m->index_count << 32 | m->vertex_count : 0);
        sig = mix64(sig, m->gen);
    }
    for (uint32_t i = 0; i < s->material_count; i++) sig = mix64(sig, s->materials[i].alive ? i + 1 : 0);
    if (sig == st->geom_sig && st->meshes.buffer) return;
    st->geom_sig = sig;
    if (st->cache_count < n) {
        st->cache = (ac_mesh_cache*)realloc(st->cache, sizeof(ac_mesh_cache) * n);
        memset(st->cache + st->cache_count, 0, sizeof(ac_mesh_cache) * (n - st->cache_count));
        st->cache_count = n;
    }
    double t0 = sg_time_seconds();
    uint32_t total_nodes = 0, total_tris = 0, source_tris = 0;
    for (uint32_t i = 0; i < n; i++) {
        scene_mesh* m = &s->meshes[i];
        ac_mesh_cache* c = &st->cache[i];
        const float* v = m->trace_vertices ? m->trace_vertices : m->vertices;
        const uint32_t* idx = m->trace_vertices ? m->trace_indices : m->indices;
        uint32_t vc = m->trace_vertices ? m->trace_vertex_count : m->vertex_count;
        uint32_t ic = m->trace_vertices ? m->trace_index_count : m->index_count;
        int usable = m->alive && !m->internal && v && idx && vc && ic >= 3 && m->skeleton == UINT32_MAX && wanted[i];
        if (c->built && c->src == v && c->vc == vc && c->ic == ic && c->gen == m->gen && c->wanted == wanted[i]) {
            total_nodes += c->blas.node_count; total_tris += c->blas.tri_count; source_tris += c->blas.source_tris;
            continue;
        }
        ac_blas_free(&c->blas);
        c->src = v; c->vc = vc; c->ic = ic; c->gen = m->gen; c->built = 1; c->wanted = wanted[i];
        if (!usable) continue;
        /* per triangle: the acoustic material of its submesh's render material */
        uint32_t tri_n = ic / 3;
        uint16_t* tm = (uint16_t*)malloc(sizeof(uint16_t) * tri_n);
        for (uint32_t t = 0; t < tri_n; t++) tm[t] = AC_MAT_NONE;
        scene_submesh* subs = m->trace_vertices ? m->trace_submeshes : m->submeshes;
        uint32_t sub_n = m->trace_vertices ? m->trace_submesh_count : m->submesh_count;
        for (uint32_t k = 0; k < sub_n; k++) {
            uint32_t am = material_of(st, s, subs[k].material);
            for (uint32_t t = subs[k].first_index / 3; t < (subs[k].first_index + subs[k].index_count) / 3 && t < tri_n; t++) tm[t] = (uint16_t)am;
        }
        float ext = 0;
        for (int k = 0; k < 3; k++) ext = fmaxf(ext, m->bmax[k] - m->bmin[k]);
        if (ext < st->box_below && tri_n > 12) {
            /* a small prop: its box (sound at 1 kHz has a 34 cm wavelength: what a barrel's shape does to it is not heard
               as shape), with the material most of its triangles have */
            uint32_t count[AC_MAX_MATERIALS + 1] = { 0 }, best = AC_MAT_NONE, bc = 0;
            for (uint32_t t = 0; t < tri_n; t++) { uint32_t k2 = tm[t] < AC_MAX_MATERIALS ? tm[t] : AC_MAX_MATERIALS; if (++count[k2] > bc) { bc = count[k2]; best = k2 == AC_MAX_MATERIALS ? AC_MAT_NONE : k2; } }
            float bv[8 * 8];
            memset(bv, 0, sizeof bv);
            for (int k = 0; k < 8; k++) {
                bv[k * 8 + 0] = (k & 1) ? m->bmax[0] : m->bmin[0];
                bv[k * 8 + 1] = (k & 2) ? m->bmax[1] : m->bmin[1];
                bv[k * 8 + 2] = (k & 4) ? m->bmax[2] : m->bmin[2];
            }
            static const uint32_t bi[36] = { 0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5 };
            uint16_t bm[12];
            for (int k = 0; k < 12; k++) bm[k] = (uint16_t)best;
            ac_blas_build(bv, 8, 8, bi, 36, bm, 0.0f, &c->blas);
            c->blas.source_tris = tri_n;
        } else {
            ac_blas_build(v, 8, vc, idx, ic, tm, ext / st->weld_div, &c->blas);
        }
        free(tm);
        total_nodes += c->blas.node_count; total_tris += c->blas.tri_count; source_tris += c->blas.source_tris;
    }
    st->mesh_count = n;
    st->geom_source_tris = source_tris;
    st->geom_ms = (sg_time_seconds() - t0) * 1000.0;
    st->pools_dirty = 1;
    (void)total_nodes; (void)total_tris;
}

/* Is an entity's geometry still from load on? No components (they may move it), no dynamic / kinematic body, not
   re-materialled at run time by GPU# (Acoustics.SetMaterial): then it is baked into the static world BVH. */
static int entity_static(ac_state* st, const sg_scene_entity* e)
{
    if ((e->flags & (8u | 32u)) || (e->flags & 3u) != 3u) return 0;   /* dynamic body, editor only; alive + visible */
    if (e->components) return 0;
    const cJSON* comps = obj((const cJSON*)e->json, "components");
    if (cJSON_GetArraySize(comps) > 0) return 0;
    for (uint32_t k = 0; k < st->moved_count; k++) if (st->moved[k] == e->id) return 0;
    return 1;
}

static void quat_rotate(const float q[4], const float v[3], float out[3])
{
    float tx = 2 * (q[1] * v[2] - q[2] * v[1]), ty = 2 * (q[2] * v[0] - q[0] * v[2]), tz = 2 * (q[0] * v[1] - q[1] * v[0]);
    out[0] = v[0] + q[3] * tx + (q[1] * tz - q[2] * ty);
    out[1] = v[1] + q[3] * ty + (q[2] * tx - q[0] * tz);
    out[2] = v[2] + q[3] * tz + (q[0] * ty - q[1] * tx);
}

/* The GPU pools: every mesh's BLAS (for the instances that may move, in the top level built every update), and one
   more "mesh" at index mesh_count: the static world, every static instance's triangles in world space with their
   materials resolved, under one SAH BVH (Morton-ordered top levels over hundreds of overlapping cliffs, rocks and a
   ground plane cull badly: frontier town traced 5 Mrays/s through one, against 800 on simple geometry). */
static void upload_pools(ac_state* st, sg_scene* s, const uint32_t* instmat, uint32_t cap)
{
    double t0 = sg_time_seconds();
    uint32_t n = st->mesh_count;
    /* the static world */
    size_t wcap = 0, wn = 0;
    float* wv = NULL; uint16_t* wm = NULL;
    uint32_t baked = 0;
    for (uint32_t i = 0; i < s->entity_count; i++) {
        const sg_scene_entity* e = &s->entities[i].pub;
        if (e->slot >= cap || e->mesh >= n || !(instmat[e->slot * 2] & AC_STATIC_BIT)) continue;
        const ac_blas* bl = &st->cache[e->mesh].blas;
        if (!bl->tri_count) continue;
        const gpu_instance* in = &s->inst[e->slot];
        uint32_t over = instmat[e->slot * 2] & 0xFFFFu, fall = instmat[e->slot * 2 + 1];
        if (wn + bl->tri_count > wcap) {
            wcap = (wn + bl->tri_count) * 2;
            wv = (float*)realloc(wv, wcap * 9 * sizeof(float));
            wm = (uint16_t*)realloc(wm, wcap * sizeof(uint16_t));
        }
        for (uint32_t t = 0; t < bl->tri_count; t++) {
            const ac_tri* tr = &bl->tris[t];
            float loc[3][3];
            for (int k = 0; k < 3; k++) {
                loc[0][k] = tr->v0[k];
                loc[1][k] = tr->v0[k] + tr->e1[k];
                loc[2][k] = tr->v0[k] + tr->e2[k];
            }
            for (int v = 0; v < 3; v++) {
                float sv[3] = { loc[v][0] * in->scale[0], loc[v][1] * in->scale[1], loc[v][2] * in->scale[2] }, r[3];
                quat_rotate(in->rotation, sv, r);
                for (int k = 0; k < 3; k++) wv[(wn * 3 + v) * 3 + k] = in->position[k] + r[k];
            }
            uint32_t tm = tr->material & 0xFFFFu;
            uint32_t m = over != AC_MAT_NONE ? over : tm != AC_MAT_NONE ? tm : fall != AC_MAT_NONE ? fall : 0;
            wm[wn++] = (uint16_t)m;
        }
        baked++;
    }
    /* acoustic proxies: "acousticProxy": true on an entity (visible or not, usually invisible) with a static
       "body": its box, or its compound's boxes, go into the static world with the entity's "acoustic" material
       (12 triangles a box: what acoustics and physics both want instead of a detailed Synty building) */
    uint32_t proxies = 0;
    for (uint32_t i = 0; i < s->entity_count; i++) {
        const sg_scene_entity* e = &s->entities[i].pub;
        const cJSON* ej = (const cJSON*)e->json;
        if (!cJSON_IsTrue(obj(ej, "acousticProxy")) || !(e->flags & 1u) || (e->flags & 32u)) continue;
        const cJSON* b = obj(ej, "body");
        if (!cJSON_IsObject(b)) continue;
        const cJSON* a = obj(ej, "acoustic");
        uint32_t m = cJSON_IsString(a) ? ac_material_find(&st->mt, a->valuestring) : AC_MAT_NONE;
        if (m == AC_MAT_NONE) m = ac_material_keyword(&st->mt, e->name);
        if (m == AC_MAT_NONE) m = 0;
        const cJSON* shape = obj(b, "shape");
        const int compound = cJSON_IsString(shape) && !strcmp(shape->valuestring, "compound");
        if (cJSON_IsString(shape) && !compound && strcmp(shape->valuestring, "box")) continue;   /* boxes only */
        const cJSON* kids = compound ? obj(b, "children") : NULL;
        const int nk = compound ? cJSON_GetArraySize(kids) : 1;
        for (int k = 0; k < nk; k++) {
            const cJSON* bx = compound ? cJSON_GetArrayItem(kids, k) : b;
            const cJSON* ks = obj(bx, "shape");
            if (compound && cJSON_IsString(ks) && strcmp(ks->valuestring, "box")) continue;
            float size[3] = { 1, 1, 1 }, c[3] = { 0, 0, 0 }, q[4] = { 0, 0, 0, 1 };
            const cJSON* v;
            if (cJSON_IsArray(v = obj(bx, "size"))) for (int j = 0; j < 3 && j < cJSON_GetArraySize(v); j++) size[j] = (float)cJSON_GetArrayItem(v, j)->valuedouble;
            if (cJSON_IsArray(v = obj(bx, "center"))) for (int j = 0; j < 3 && j < cJSON_GetArraySize(v); j++) c[j] = (float)cJSON_GetArrayItem(v, j)->valuedouble;
            if (compound && cJSON_IsArray(v = obj(bx, "rotation"))) for (int j = 0; j < 4 && j < cJSON_GetArraySize(v); j++) q[j] = (float)cJSON_GetArrayItem(v, j)->valuedouble;
            if (wn + 12 > wcap) {
                wcap = (wn + 12) * 2;
                wv = (float*)realloc(wv, wcap * 9 * sizeof(float));
                wm = (uint16_t*)realloc(wm, wcap * sizeof(uint16_t));
            }
            /* corners: local box (child rotation about its centre), then entity scale, rotation, position */
            float cw[8][3];
            for (int ci = 0; ci < 8; ci++) {
                float l[3] = { (ci & 1 ? 0.5f : -0.5f) * size[0], (ci & 2 ? 0.5f : -0.5f) * size[1], (ci & 4 ? 0.5f : -0.5f) * size[2] }, r[3], sv[3];
                quat_rotate(q, l, r);
                for (int j = 0; j < 3; j++) sv[j] = (r[j] + c[j]) * e->scale[j];
                quat_rotate(e->rotation, sv, r);
                for (int j = 0; j < 3; j++) cw[ci][j] = e->position[j] + r[j];
            }
            static const uint8_t faces[12][3] = { {0,2,3},{0,3,1},{4,5,7},{4,7,6},{0,1,5},{0,5,4},{2,6,7},{2,7,3},{0,4,6},{0,6,2},{1,3,7},{1,7,5} };
            for (int f = 0; f < 12; f++) {
                for (int vv = 0; vv < 3; vv++) memcpy(&wv[(wn * 3 + vv) * 3], cw[faces[f][vv]], 12);
                wm[wn++] = (uint16_t)m;
            }
        }
        proxies++;
    }
    ac_blas world;
    memset(&world, 0, sizeof world);
    if (wn) {
        uint32_t* idx = (uint32_t*)malloc(sizeof(uint32_t) * wn * 3);
        for (size_t i = 0; i < wn * 3; i++) idx[i] = (uint32_t)i;
        ac_blas_build(wv, 3, (uint32_t)(wn * 3), idx, (uint32_t)(wn * 3), wm, 0.0f, &world);
        free(idx);
    }
    free(wv); free(wm);
    uint32_t total_nodes = world.node_count, total_tris = world.tri_count;
    for (uint32_t i = 0; i < n; i++) { total_nodes += st->cache[i].blas.node_count; total_tris += st->cache[i].blas.tri_count; }
    ac_node* nodes = (ac_node*)malloc(sizeof(ac_node) * (total_nodes ? total_nodes : 1));
    ac_tri* tris = (ac_tri*)malloc(sizeof(ac_tri) * (total_tris ? total_tris : 1));
    ac_mesh_gpu* mg = (ac_mesh_gpu*)calloc(n + 1, sizeof(ac_mesh_gpu));
    uint32_t no = 0, to = 0;
    for (uint32_t i = 0; i <= n; i++) {
        const ac_blas* b = i < n ? &st->cache[i].blas : &world;
        mg[i].root = 0xFFFFFFFFu;
        if (!b->node_count) continue;
        mg[i].root = no; mg[i].nodes = b->node_count; mg[i].first_tri = to; mg[i].tris = b->tri_count;
        memcpy(mg[i].bmin, b->bmin, 12); memcpy(mg[i].bmax, b->bmax, 12);
        for (uint32_t k = 0; k < b->node_count; k++) {
            ac_node nd = b->nodes[k];
            if (nd.count) nd.left_first += to; else nd.left_first += no;
            nodes[no + k] = nd;
        }
        memcpy(tris + to, b->tris, sizeof(ac_tri) * b->tri_count);
        no += b->node_count; to += b->tri_count;
    }
    vkDeviceWaitIdle(st->ctx->device);
    upload_buffer(st, &st->meshes, mg, sizeof(ac_mesh_gpu) * (n + 1));
    upload_buffer(st, &st->nodes, nodes, sizeof(ac_node) * (no ? no : 1));
    upload_buffer(st, &st->tris, tris, sizeof(ac_tri) * (to ? to : 1));
    free(nodes); free(tris); free(mg);
    st->geom_tris = to;
    st->static_tris = world.tri_count;
    ac_blas_free(&world);
    st->pools_dirty = 0;
    sg_log(st->ctx, SG_LOG_INFO, "acoustics: geometry %u meshes, %u -> %u triangles (static world: %u instances + %u proxies, %u triangles), %u nodes, %.1f ms",
           n, st->geom_source_tris, to, baked, proxies, st->static_tris, no, st->geom_ms + (sg_time_seconds() - t0) * 1000.0);
}

/* per instance slot: (override, fallback) acoustic materials. Override: the entity's "acoustic", else its render
   material override's; fallback (triangles without a material of their own): keyword of the mesh name, then the
   entity name. */
static void sync_instances(ac_state* st, sg_scene* s, uint32_t cap)
{
    uint64_t sig = mix64(cap, s->entity_count);
    for (uint32_t i = 0; i < s->entity_count; i++) {
        const sg_scene_entity* e = &s->entities[i].pub;
        sig = mix64(sig, ((uint64_t)e->id << 32) ^ e->slot ^ ((uint64_t)e->mesh << 16) ^ ((uint64_t)e->material << 40));
    }
    for (uint32_t k = 0; k < st->moved_count; k++) sig = mix64(sig, st->moved[k]);
    if (sig == st->inst_sig && st->instmat.buffer && st->inst_cap == cap && !st->pools_dirty) return;
    st->inst_sig = sig;
    uint32_t* w = (uint32_t*)malloc((size_t)cap * 8);
    for (uint32_t i = 0; i < cap * 2; i++) w[i] = AC_MAT_NONE;
    for (uint32_t i = 0; i < s->entity_count; i++) {
        const sg_scene_entity* e = &s->entities[i].pub;
        if (e->slot >= cap) continue;
        uint32_t over = AC_MAT_NONE, fall = AC_MAT_NONE;
        const cJSON* a = obj((const cJSON*)e->json, "acoustic");
        /* "acoustic": "none" (or false): drawn, but not in the acoustic scene (a detailed mesh with a simple proxy) */
        if ((!a && st->marked) || cJSON_IsFalse(a) || (cJSON_IsString(a) && !strcmp(a->valuestring, "none"))) { w[e->slot * 2] = AC_MAT_NONE | AC_SKIP_BIT; continue; }
        if (cJSON_IsString(a)) over = ac_material_find(&st->mt, a->valuestring);
        if (over == AC_MAT_NONE && e->material != UINT32_MAX) over = material_of(st, s, e->material);
        if (e->mesh < s->mesh_count) fall = ac_material_keyword(&st->mt, s->meshes[e->mesh].key);
        if (fall == AC_MAT_NONE) fall = ac_material_keyword(&st->mt, e->name);
        w[e->slot * 2] = over | (e->mesh < st->mesh_count && entity_static(st, e) ? AC_STATIC_BIT : 0u) | (cJSON_IsTrue(obj((const cJSON*)e->json, "acousticOnly")) ? AC_MARKED_BIT : 0u);
        w[e->slot * 2 + 1] = fall;
    }
    upload_pools(st, s, w, cap);
    if (st->inst_cap != cap || !st->instgpu.buffer) {
        vkDeviceWaitIdle(st->ctx->device);
        if (st->instgpu.buffer) sg_buffer_destroy(st->ctx, &st->instgpu);
        buf(st, (VkDeviceSize)cap * 4, SG_MEM_GPU, &st->instgpu);
        sg_immediate_fill(st->ctx, &st->instgpu, 0, (VkDeviceSize)cap * 4, AC_MAT_NONE);
    }
    upload_buffer(st, &st->instmat, w, (size_t)cap * 8);
    free(w);
    st->inst_cap = cap;
}

/* ------------------------------------------------------------------ per frame */
static uint32_t binds(ac_state* st, sg_scene_gpu* g, sg_bind* b)
{
    sg_buffer* list[B_COUNT] = { sg_game_events_buffer(st->game), g->camera, g->instances, &st->meshes, &st->nodes, &st->tris,
                                 &st->tlas, &st->leaves, &st->sources, &st->hist, &st->outs, &st->instmat, &st->instgpu,
                                 &st->mats, &st->scratch, &st->stats, &st->records, &st->rayrecs };
    for (uint32_t i = 0; i < B_COUNT; i++) b[i] = (sg_bind){ .binding = i, .buffer = list[i] && list[i]->buffer ? list[i] : &st->dummy };
    return B_COUNT;
}

static void ac_reset(sg_game* game, void* state, VkCommandBuffer cmd);

static void ac_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    ac_state* st = (ac_state*)state;
    if (!st || st->failed) return;
    sg_scene* s = sg_scene_module_get(game);
    if (!s) return;
    sg_scene_gpu g;
    sg_scene_get_gpu(s, &g);
    if (!g.instances || !g.camera) return;
    if (st->asleep) {   /* only what GPU# reads back: not on */
        float info[16] = { 0 };
        info[8] = 1.0f; info[10] = (float)st->quality; info[15] = (float)st->q.sources;
        vkCmdUpdateBuffer(cmd, st->info.buffer, 0, sizeof info, info);
        sg_cmd_barrier(cmd);
        return;
    }
    if (st->woke) { st->woke = 0; ac_reset(game, st, cmd); sg_cmd_barrier(cmd); }
    sync_geometry(st, s);
    sync_instances(st, s, g.instance_capacity);
    {   /* what GPU# reads back this frame (binding 29): the room's decay, on / off, quality, sources */
        float info[16];
        for (int i = 0; i < 8; i++) info[i] = st->t60_smooth[i];
        info[8] = 1.0f; info[9] = st->bypass ? 0.0f : 1.0f; info[10] = (float)st->quality;
        info[11] = (float)(st->live_count > 0 ? st->live_count - 1 : 0);
        info[12] = (float)st->updates; info[13] = st->lfree; info[14] = st->escape; info[15] = (float)st->q.sources;
        vkCmdUpdateBuffer(cmd, st->info.buffer, 0, sizeof info, info);
        sg_cmd_barrier(cmd);
    }
    sg_bind b[B_COUNT];
    binds(st, &g, b);
    ac_push pc = { 0 };
    pc.frame = (uint32_t)st->frame;
    pc.seed = (uint32_t)(st->updates * 2654435761u + 12345u);
    pc.rays = st->q.rays; pc.bounces = st->q.bounces; pc.rain = st->q.rain; pc.bins = st->bins; pc.voices = st->voices;
    pc.bin_s = st->bin_s; pc.unit = st->unit; pc.range = st->range; pc.time = (float)st->time;
    pc.inst_cap = g.instance_capacity; pc.mesh_count = st->mesh_count; pc.direct_samples = st->q.direct;
    memcpy(&pc.hold, &st->hold, 4);
    pc.event_cap = st->event_cap;
    pc.budget = st->q.sources;
    pc.update_index = st->updates;
    pc.pad2 = st->probe_slices | ((st->updates % (st->probe_slices ? st->probe_slices : 1)) << 8);
    uint32_t prof = sg_game_profile_begin(game, cmd, "acoustics.events");
    sg_cmd_dispatch(cmd, &st->p_events, b, B_COUNT, &pc, sizeof pc, 1, 1, 1);
    sg_cmd_barrier(cmd);
    if (prof != UINT32_MAX) sg_game_profile_end(game, cmd, prof);
    st->frame++;

    /* an update is spread over the frames of its period: frame 0 the top level and direct paths, frame 1 the probe
       grid, frame 2 the shortest and opening paths (fewer frames: sooner), the listener rays in equal batches over all;
       the last batch copies the results out */
    uint32_t k = st->rb_next;
    if (!st->batches) {
        if (st->time < st->next_update || st->rb_pending[k]) return;
        double period = 1.0 / (st->q.hz > 0.5f ? st->q.hz : 0.5f);
        st->next_update = st->time + period;
        double fdt = st->frame_dt > 1e-4 ? st->frame_dt : 1.0 / 60.0;
        uint32_t n = (uint32_t)floor(period / fdt + 1e-3);
        st->batches = n < 1 ? 1 : n > st->max_batches ? st->max_batches : n;
        st->batch = 0;
    }
    uint32_t per = ((st->q.rays + st->batches - 1) / st->batches + 63) / 64 * 64;
    pc.ray_base = st->batch * per;
    prof = sg_game_profile_begin(game, cmd, "acoustics.update");
#define STAGE(label, pipe, gx) do { uint32_t sc_ = sg_game_profile_begin(game, cmd, "acoustics." label); \
        sg_cmd_dispatch(cmd, &st->pipe, b, B_COUNT, &pc, sizeof pc, gx, 1, 1); sg_cmd_barrier(cmd); \
        if (sc_ != UINT32_MAX) sg_game_profile_end(game, cmd, sc_); } while (0)
    if (st->batch == 0) {
        vkCmdFillBuffer(cmd, st->hist.buffer, 0, VK_WHOLE_SIZE, 0);
        vkCmdFillBuffer(cmd, st->outs.buffer, 0, VK_WHOLE_SIZE, 0);
        vkCmdFillBuffer(cmd, st->stats.buffer, 0, VK_WHOLE_SIZE, 0);
        sg_cmd_barrier(cmd);
        STAGE("tlas", p_tlas, 1);
        STAGE("direct", p_direct, AC_MAX_SOURCES);
    }
    /* the probe grid, the shortest paths and the opening paths each in a frame of their own when the update spans
       three or more (worst frames, not the mean: they were one 6-9 ms frame together with the direct paths) */
    uint32_t b_probes = st->batches > 2 ? 1u : 0u, b_paths = st->batches > 2 ? 2u : st->batches > 1 ? 1u : 0u;
    if (st->probes && st->batch == b_probes) STAGE("probes", p_probes, 8192 / 64);
    if (st->probes && st->batch == b_paths) {
        STAGE("sssp", p_sssp, 1);
        STAGE("paths", p_paths, AC_MAX_SOURCES);
    }
    if (pc.ray_base < st->q.rays) {
        STAGE("reflect", p_reflect, per / 64);
        /* gather: a thread per segment record and source pick (K <= min(65, rain)); 2D when over 65535 groups */
        uint32_t kmax = st->q.rain < AC_SLOTS ? (st->q.rain ? st->q.rain : 1) : AC_SLOTS;
        uint64_t threads = (uint64_t)per * (st->q.bounces + 1) * kmax;
        uint32_t groups = (uint32_t)((threads + 63) / 64), gy = (groups + 65534) / 65535, gx = (groups + gy - 1) / gy;
        pc.flags = per;
        uint32_t sc = sg_game_profile_begin(game, cmd, "acoustics.gather");
        sg_cmd_dispatch(cmd, &st->p_gather, b, B_COUNT, &pc, sizeof pc, gx, gy, 1);
        sg_cmd_barrier(cmd);
        if (sc != UINT32_MAX) sg_game_profile_end(game, cmd, sc);
    }
#undef STAGE
    st->batch++;
    if (st->batch >= st->batches) {
        VkBufferCopy c[4] = {
            { 0, 0, st->hist_bytes },
            { 0, st->hist_bytes, st->out_bytes },
            { 0, st->hist_bytes + st->out_bytes, st->stats_bytes },
            { 0, st->hist_bytes + st->out_bytes + st->stats_bytes, st->src_bytes },
        };
        vkCmdCopyBuffer(cmd, st->hist.buffer, st->rb[k].buffer, 1, &c[0]);
        vkCmdCopyBuffer(cmd, st->outs.buffer, st->rb[k].buffer, 1, &c[1]);
        vkCmdCopyBuffer(cmd, st->stats.buffer, st->rb[k].buffer, 1, &c[2]);
        vkCmdCopyBuffer(cmd, st->sources.buffer, st->rb[k].buffer, 1, &c[3]);
        VkBufferCopy dc[AC_DEBUG_RAYS];
        VkDeviceSize rec = (VkDeviceSize)(st->q.bounces + 1) * 112, base = st->hist_bytes + st->out_bytes + st->stats_bytes + st->src_bytes;
        for (uint32_t i = 0; i < AC_DEBUG_RAYS; i++) dc[i] = (VkBufferCopy){ (VkDeviceSize)(i * (st->q.rays / AC_DEBUG_RAYS)) * rec, base + i * rec, rec };
        vkCmdCopyBuffer(cmd, st->records.buffer, st->rb[k].buffer, AC_DEBUG_RAYS, dc);
        sg_cmd_barrier(cmd);
        st->rb_pending[k] = 1;
        st->rb_frame[k] = st->frame;
        st->rb_time[k] = st->time;
        st->rb_next = (k + 1) % AC_RB_SLOTS;
        st->updates++;
        st->batches = 0;
    }
    if (prof != UINT32_MAX) sg_game_profile_end(game, cmd, prof);
}

/* ------------------------------------------------------------------ results */
static const float k_air_dbkm[8] = { 0.1f, 0.4f, 1.0f, 1.9f, 3.7f, 9.7f, 32.8f, 117.0f };

static void room_from_stats(ac_state* st, const int32_t* w)
{
    int32_t rays = w[0], esc = w[1], segs = w[2], hits = w[12], firstesc = w[13];
    double len = (double)w[3] / 100.0;
    if (rays <= 0) return;
    st->room_valid = segs > 16;
    st->escape = segs + esc > 0 ? (float)esc / (float)(segs + esc) : 1.0f;
    float first_open = (float)firstesc / (float)rays;
    st->lfree = segs > 0 ? (float)(len / segs) : 0.0f;
    for (int b = 0; b < 8; b++) {
        double mu = hits > 0 ? (double)w[4 + b] / 1e4 / hits : 0.0;
        double abar = 1.0 - exp(-mu);
        double m = k_air_dbkm[b] * 1e-3 * 0.2302585;
        double loss_esc = st->escape < 0.999 ? -log(1.0 - st->escape) : 7.0;
        double rate = st->lfree > 0.01 ? (AC_SPEED / st->lfree) * (mu + loss_esc) + m * AC_SPEED : 1e3;
        st->t60[b] = st->room_valid ? (float)fmin(fmax(13.8155 / rate, 0.05), 20.0) : 0.05f;
        /* the same statistics in Sabine's and Eyring's closed forms (V/S = l / 4) */
        double vs = st->lfree / 4.0;
        st->sabine[b] = abar > 1e-6 ? (float)(0.161 * vs / (abar + 4 * m * vs)) : 0.0f;
        st->eyring[b] = abar > 1e-6 ? (float)(0.161 * vs / (-log(1.0 - abar) + 4 * m * vs)) : 0.0f;
    }
    double e = (double)w[16];
    for (int i = 0; i < 4; i++) st->late_dir[i] = e > 0 ? (float)(w[16 + i] / e) : (i == 0 ? 1.0f : 0.0f);
    double V = 4.4 * st->lfree * st->lfree * st->lfree;
    st->mixing = (float)fmin(fmax(0.002 * sqrt(V), 0.01), 0.15);
    (void)first_open;
}

/* EDT and T20 of a decay (energy per bin, direct included at bin 0..): Schroeder backward integration */
static void decay_fit(const float* e, uint32_t bins, float bin_s, float* edt, float* t20)
{
    double total = 0;
    for (uint32_t i = 0; i < bins; i++) total += e[i];
    *edt = *t20 = 0;
    if (total <= 0) return;
    double rest = total, t10 = -1, t5 = -1, t25 = -1;
    for (uint32_t i = 0; i < bins; i++) {
        double db = 10.0 * log10(rest / total);
        double t = i * bin_s;
        if (t10 < 0 && db <= -10) t10 = t;
        if (t5 < 0 && db <= -5) t5 = t;
        if (t25 < 0 && db <= -25) t25 = t;
        rest -= e[i];
        if (rest <= 0) break;
    }
    if (t10 > 0) *edt = (float)(t10 * 6.0);
    if (t5 >= 0 && t25 > t5) *t20 = (float)((t25 - t5) * 3.0);
}

/* "bands": what is posted (st->post, late: energies) by each octave's share */
static void share_bands(ac_state* st, uint32_t bins, float late[8])
{
    for (int b = 0; b < 8; b++) {
        const float e = st->bands[b] * st->bands[b];
        for (uint32_t i = 0; i < bins; i++) for (int k = 0; k < 4; k++) st->post[(i * 8 + b) * 4 + k] *= e;
        late[b] *= e;
    }
}

static void process(ac_state* st, uint32_t k)
{
    const uint8_t* base = (const uint8_t*)st->rb[k].mapped;
    const int32_t* hist = (const int32_t*)base;
    const ac_out_gpu* outs = (const ac_out_gpu*)(base + st->hist_bytes);
    const int32_t* stats = (const int32_t*)(base + st->hist_bytes + st->out_bytes);
    const ac_source_gpu* srcs = (const ac_source_gpu*)(base + st->hist_bytes + st->out_bytes + st->stats_bytes);
    double sim_time = st->rb_time[k];
    room_from_stats(st, stats);
    st->closed += 0.25f * ((st->room_valid ? 1.0f - st->escape : 0.0f) - st->closed);
    sg_audio_set_closed(sg_audio_module_get(st->game, 0), st->closed);
    {   /* sample rays for the overlay: the listener, then where each segment ends (AcRec: o, p, n, t0, t1, g0, g1) */
        const float* recs = (const float*)(base + st->hist_bytes + st->out_bytes + st->stats_bytes + st->src_bytes);
        uint32_t B = st->q.bounces + 1;
        float w = 4.0f * 3.14159265f / (float)st->q.rays;
        for (uint32_t i = 0; i < AC_DEBUG_RAYS; i++) {
            uint32_t n = 0;
            for (uint32_t k2 = 0; k2 < B && n < 8; k2++) {
                const float* r = recs + ((size_t)i * B + k2) * 28;
                uint32_t flags; memcpy(&flags, &r[3], 4);
                if (!(flags & 1u)) break;
                if (n == 0) { memcpy(st->dbg_rays[i][n++], r, 12); }
                memcpy(st->dbg_rays[i][n++], r + 4, 12);
                for (int b = 0; b < 8; b++) st->dbg_energy[i][b] = r[12 + b] / w;   /* throughput along the last segment kept */
                if (!(flags & 2u)) break;
            }
            st->dbg_points[i] = n;
        }
    }
    const ac_source_gpu* L = &srcs[AC_MAX_SOURCES];
    memcpy(st->listener_prev, st->listener, 12);
    memcpy(st->listener, L->pos, 12);
    memcpy(st->listener_q, L->orient, 16);
    float a = 1.0f - expf(-1.0f / (st->q.hz * 0.5f));   /* reverb smoothing, tau 0.5 s */
    for (int b = 0; b < 8; b++) st->t60_smooth[b] = st->t60_smooth[b] > 0 ? st->t60_smooth[b] + a * (st->t60[b] - st->t60_smooth[b]) : st->t60[b];

#if AC_HAVE_SPATIAL
    sg_audio* au = sg_audio_module_get(st->game, 0);
    sg_spatial* sp = au ? sg_audio_spatial(au) : NULL;
    if (sp) {
        float fwd[3], up[3], vel[3];
        const float* q = st->listener_q;
        /* rotate (0,0,-1) and (0,1,0) by q */
        float x = q[0], y = q[1], z = q[2], w = q[3];
        fwd[0] = -(2 * (x * z + w * y)); fwd[1] = -(2 * (y * z - w * x)); fwd[2] = -(1 - 2 * (x * x + y * y));
        up[0] = 2 * (x * y - w * z); up[1] = 1 - 2 * (x * x + z * z); up[2] = 2 * (y * z + w * x);
        float dt = 1.0f / st->q.hz;
        for (int i = 0; i < 3; i++) vel[i] = (st->listener[i] - st->listener_prev[i]) / dt;
        sg_spatial_set_listener(sp, st->listener, fwd, up, vel);
    }
#endif
    uint32_t bins = st->bins;
    st->live_count = 1;
    for (uint32_t s = 0; s < AC_MAX_SOURCES; s++) if (outs[s].info[2] > 0.5f) st->live_count++;
    for (uint32_t s = 0; s < AC_SLOTS; s++) {
        ac_src_cpu* c = &st->src[s];
        const ac_source_gpu* g = &srcs[s];
        int live = s == AC_MAX_SOURCES ? 1 : (s < AC_MAX_SOURCES && outs[s].info[2] > 0.5f);
        c->live = live;
        if (!live) { c->updates = 0; continue; }
        float dx = g->pos[0] - c->pos[0], dy = g->pos[1] - c->pos[1], dz = g->pos[2] - c->pos[2];
        int jump = c->updates == 0 || c->gen != g->state[1] || dx * dx + dy * dy + dz * dz > 4.0f;
        c->gen = g->state[1];
        memcpy(c->pos, g->pos, 12);
        float beta = jump ? 1.0f : st->beta;
        float sc;
        if (s == AC_MAX_SOURCES) sc = 1.0f;
        else {
            float vx = g->pos[0] - L->pos[0], vy = g->pos[1] - L->pos[1], vz = g->pos[2] - L->pos[2];
            sc = fmaxf(vx * vx + vy * vy + vz * vz, 0.25f);
        }
        const int32_t* h = hist + (size_t)s * bins * 32;
        for (uint32_t i = 0; i < bins * 32; i++) {
            float v = (float)h[i] / AC_FIX / sc;
            c->hist[i] += beta * (v - c->hist[i]);
        }
        if (s < AC_MAX_SOURCES) {
            const ac_out_gpu* o = &outs[s];
            for (int b = 0; b < 8; b++) c->direct[b] = jump ? o->direct[b] : c->direct[b] + beta * (o->direct[b] - c->direct[b]);
            c->visible = o->info[0];
            for (int pi = 0; pi < AC_OPEN_PATHS; pi++) {
                struct ac_open* op = &c->op[pi];
                const float* oi = o->path[pi].info;
                if (oi[0] <= 0) { op->len = 0; continue; }
                int fresh = jump || op->len <= 0;
                float pb = fresh ? 1.0f : 0.5f;
                op->len = fresh ? oi[0] : op->len + pb * (oi[0] - op->len);
                float dl = 0;
                for (int i = 0; i < 3; i++) { op->dir[i] = fresh ? oi[1 + i] : op->dir[i] + pb * (oi[1 + i] - op->dir[i]); dl += op->dir[i] * op->dir[i]; }
                dl = sqrtf(dl);
                for (int i = 0; i < 3; i++) op->dir[i] = dl > 1e-6f ? op->dir[i] / dl : 0;
                for (int b = 0; b < 8; b++) op->gain[b] = fresh ? o->path[pi].g[b] : op->gain[b] + pb * (o->path[pi].g[b] - op->gain[b]);
                op->ncorners = (int)o->path[pi].c0[3];
                memcpy(op->corners[0], o->path[pi].c0, 12);
                memcpy(op->corners[1], o->path[pi].c1, 12);
            }
            c->dist = o->info[1];
        }
        {   /* taps (sources and the listener's own slot): merge this update's into the kept list by key */
            const ac_out_gpu* o = &outs[s];
            for (int t = 0; t < AC_TAPS; t++) c->taps[t].misses++;
            for (int t = 0; t < AC_TAPS; t++) {
                const ac_tap_gpu* gt = &o->taps[t];
                if (!gt->key[0] || gt->geo[0] <= 0) continue;
                int slot = -1, empty = -1, worst = -1;
                for (int u = 0; u < AC_TAPS; u++) {
                    if (c->taps[u].key == gt->key[0]) { slot = u; break; }
                    if (!c->taps[u].key && empty < 0) empty = u;
                    if (c->taps[u].key && (worst < 0 || c->taps[u].misses > c->taps[worst].misses)) worst = u;
                }
                if (slot < 0) slot = empty >= 0 ? empty : worst;
                ac_tap_cpu* ct = &c->taps[slot];
                int fresh = ct->key != gt->key[0];
                ct->key = gt->key[0];
                ct->misses = 0;
                ct->len = gt->geo[0];
                memcpy(ct->dir, gt->geo + 1, 12);
                for (int b = 0; b < 8; b++) ct->gain[b] = fresh ? gt->g[b] : ct->gain[b] + 0.5f * (gt->g[b] - ct->gain[b]);
            }
            for (int t = 0; t < AC_TAPS; t++) if (c->taps[t].key && c->taps[t].misses > 6) c->taps[t].key = 0;
        }
        c->updates++;
    }

    /* post */
    for (uint32_t s = 0; s < AC_MAX_SOURCES; s++) {
        ac_src_cpu* c = &st->src[s];
        if (!c->live) continue;
        sg_spatial_path paths[AC_MAX_PATHS];
        uint32_t np = 0;
        sg_spatial_path* p = &paths[np++];
        memset(p, 0, sizeof *p);
        p->kind = SG_SPATIAL_PATH_DIRECT;
        p->length_m = c->dist;
        for (int i = 0; i < 3; i++) p->dir[i] = c->dist > 1e-4f ? (c->pos[i] - st->listener[i]) / c->dist : 0;
        memcpy(p->gain, c->direct, 32);
        for (int pi = 0; pi < AC_OPEN_PATHS; pi++) {
            if (c->op[pi].len <= 0) continue;
            sg_spatial_path* q = &paths[np++];
            q->kind = SG_SPATIAL_PATH_OPENING;
            q->length_m = c->op[pi].len;
            memcpy(q->dir, c->op[pi].dir, 12);
            memcpy(q->gain, c->op[pi].gain, 32);
        }
        /* the 8 strongest early specular paths */
        memcpy(st->post, c->hist, sizeof(float) * bins * 32);
        int order[AC_TAPS], m = 0;
        for (int t = 0; t < AC_TAPS; t++) if (c->taps[t].key) order[m++] = t;
        for (int i = 1; i < m; i++)
            for (int j = i; j > 0; j--) {
                const ac_tap_cpu *x = &c->taps[order[j]], *y = &c->taps[order[j - 1]];
                float ex = x->gain[4] * x->gain[4] / (x->len * x->len), ey = y->gain[4] * y->gain[4] / (y->len * y->len);
                if (ex > ey || (ex == ey && x->key < y->key)) { int tmp = order[j]; order[j] = order[j - 1]; order[j - 1] = tmp; } else break;
            }
        for (int i = 0; i < m && np < AC_MAX_PATHS; i++) {
            const ac_tap_cpu* t = &c->taps[order[i]];
            if (i >= 8) {   /* the rest back into the histogram, at their exact times */
                uint32_t bin = (uint32_t)(t->len / AC_SPEED / st->bin_s);
                if (bin < bins)
                    for (int b = 0; b < 8; b++) {
                        float e = t->gain[b] * t->gain[b] / (t->len * t->len);
                        float* hb = &st->post[(bin * 8 + b) * 4];
                        hb[0] += e; hb[1] += e * t->dir[1]; hb[2] += e * t->dir[2]; hb[3] += e * t->dir[0];
                    }
                continue;
            }
            sg_spatial_path* q = &paths[np++];
            q->kind = SG_SPATIAL_PATH_SPECULAR;
            q->length_m = t->len;
            memcpy(q->dir, t->dir, 12);
            memcpy(q->gain, t->gain, 32);
        }
        uint32_t send_bins = bins < SG_SPATIAL_MAX_BINS ? bins : SG_SPATIAL_MAX_BINS;
        float late[8];
        for (int b = 0; b < 8; b++) {
            /* tail beyond the posted bins: what the simulation has there, then the geometric series with the room's T60 */
            double e = 0, tail = 0;
            for (uint32_t i = send_bins; i < bins; i++) e += st->post[(i * 8 + b) * 4];
            uint32_t n0 = bins >= 4 ? bins - 4 : 0;
            for (uint32_t i = n0; i < bins; i++) tail += st->post[(i * 8 + b) * 4];
            tail /= (bins - n0);
            double T = st->t60_smooth[b] > 0.05f ? st->t60_smooth[b] : 0.05;
            double r = exp(-13.8155 * st->bin_s / T);
            late[b] = (float)(e + tail * r / (1.0 - r));
        }
        (void)late; (void)sim_time; (void)np;
        if (st->banded) {
            share_bands(st, send_bins, late);
            for (uint32_t i = 1; i < np; i++) for (int b = 0; b < 8; b++) paths[i].gain[b] *= st->bands[b];      /* (0: the direct sound) */
        }
        if (st->bypass) {
            /* A/B (Acoustics.SetEnabled(false)): free field, what the engine did before the simulation on this Mac:
               the direct sound only, panned and by distance, nothing in the way, no openings, echoes or room */
            for (int b = 0; b < 8; b++) paths[0].gain[b] = 1.0f;
            np = 1;
            memset(st->post, 0, sizeof(float) * send_bins * 32);
            memset(late, 0, sizeof late);
        }
#if AC_HAVE_SPATIAL
        if (sp) {
            sg_spatial_set_paths(sp, s, c->gen & 7u, paths, np);
            sg_spatial_set_reflections(sp, s, c->gen & 7u, st->post, send_bins, st->bin_s, late, sim_time);
        }
#endif
    }
#if AC_HAVE_SPATIAL
    /* the listener's own response (slot 64): new voices with no results near them start from it (spatial.c) */
    if (sp && st->src[AC_MAX_SOURCES].live && st->src[AC_MAX_SOURCES].updates > 0) {
        const float* h = st->src[AC_MAX_SOURCES].hist;
        uint32_t send_bins = bins < SG_SPATIAL_MAX_BINS ? bins : SG_SPATIAL_MAX_BINS;
        float late[8];
        for (int b = 0; b < 8; b++) {
            double e = 0, tail = 0;
            for (uint32_t i = send_bins; i < bins; i++) e += h[(i * 8 + b) * 4];
            uint32_t n0 = bins >= 4 ? bins - 4 : 0;
            for (uint32_t i = n0; i < bins; i++) tail += h[(i * 8 + b) * 4];
            tail /= (bins - n0);
            double T = st->t60_smooth[b] > 0.05f ? st->t60_smooth[b] : 0.05;
            double r = exp(-13.8155 * st->bin_s / T);
            late[b] = (float)(e + tail * r / (1.0 - r));
        }
        /* its 8 strongest early echoes as discrete paths; their energy out of the histogram (the gather keeps it in
           the listener's bins as well, for the room's statistics), so the start is not twice as loud there */
        const ac_src_cpu* lc = &st->src[AC_MAX_SOURCES];
        sg_spatial_path spec[8];
        uint32_t ns = 0;
        memcpy(st->post, h, sizeof(float) * bins * 32);
        int order[AC_TAPS], m = 0;
        for (int t = 0; t < AC_TAPS; t++) if (lc->taps[t].key && lc->taps[t].len > 0) order[m++] = t;
        for (int i = 1; i < m; i++)
            for (int j = i; j > 0; j--) {
                const ac_tap_cpu *x = &lc->taps[order[j]], *y = &lc->taps[order[j - 1]];
                float ex = x->gain[4] * x->gain[4] / (x->len * x->len), ey = y->gain[4] * y->gain[4] / (y->len * y->len);
                if (ex > ey || (ex == ey && x->key < y->key)) { int tmp = order[j]; order[j] = order[j - 1]; order[j - 1] = tmp; } else break;
            }
        for (int i = 0; i < m && ns < 8; i++) {
            const ac_tap_cpu* t = &lc->taps[order[i]];
            sg_spatial_path* q = &spec[ns++];
            q->kind = SG_SPATIAL_PATH_SPECULAR;
            q->length_m = t->len;
            memcpy(q->dir, t->dir, 12);
            memcpy(q->gain, t->gain, 32);
            uint32_t bin = (uint32_t)(t->len / AC_SPEED / st->bin_s);
            if (bin < bins)
                for (int b = 0; b < 8; b++) {
                    float* hb = &st->post[(bin * 8 + b) * 4];
                    float e = t->gain[b] * t->gain[b] / (t->len * t->len);
                    float k = hb[0] > 0 ? fmaxf(0.0f, (hb[0] - e) / hb[0]) : 0.0f;
                    for (int c4 = 0; c4 < 4; c4++) hb[c4] *= k;
                }
        }
        h = st->post;
        if (st->banded) {
            share_bands(st, send_bins, late);
            for (uint32_t i = 0; i < ns; i++) for (int b = 0; b < 8; b++) spec[i].gain[b] *= st->bands[b];
        }
        if (st->bypass) {   /* A/B off: no room for anyone (all zeros: spatial.c forgets it) */
            memset(st->post, 0, sizeof(float) * send_bins * 32);
            memset(late, 0, sizeof late);
            ns = 0;
        }
        sg_spatial_set_room(sp, h, send_bins, st->bin_s, late, spec, ns);
    }
    if (sp && st->room_valid && sim_time - st->last_reverb_post >= 0.25) {
        static const float dry[8] = { 0.05f, 0.05f, 0.05f, 0.05f, 0.05f, 0.05f, 0.05f, 0.05f };
        sg_spatial_set_reverb(sp, st->bypass ? dry : st->t60_smooth, st->late_dir, st->mixing);
        st->last_reverb_post = sim_time;
    }
#endif

    /* per source: energy, decay, DRR, strongest arrival (debug API and report) */
    for (uint32_t s = 0; s < AC_SLOTS; s++) {
        ac_src_cpu* c = &st->src[s];
        if (!c->live) continue;
        float e[AC_MAX_BINS];
        double dd = c->dist > 0.05f ? c->dist : 0.05f;
        for (int b = 0; b < 8; b++) {
            double sum = 0;
            for (uint32_t i = 0; i < bins; i++) { e[i] = c->hist[(i * 8 + b) * 4]; sum += e[i]; }
            c->energy[b] = (float)sum;
            if (s < AC_MAX_SOURCES) {
                uint32_t db = (uint32_t)(dd / AC_SPEED / st->bin_s);
                if (db < bins) e[db] += (float)(c->direct[b] * c->direct[b] / (dd * dd));
            }
            decay_fit(e, bins, st->bin_s, &c->edt[b], &c->t20[b]);
        }
        double de = c->direct[4] * c->direct[4] / (dd * dd);
        c->drr = c->energy[4] > 0 && de > 0 ? (float)(10.0 * log10(de / c->energy[4])) : -99.0f;
        /* strongest arrival: the direct path if it carries most, else the opening path, else the reflections' mean */
        double pe = c->op[0].len > 0 ? c->op[0].gain[4] * c->op[0].gain[4] / (c->op[0].len * c->op[0].len) : 0;
        if (s < AC_MAX_SOURCES && de >= pe && c->dist > 1e-4f) for (int i = 0; i < 3; i++) c->arrival[i] = (c->pos[i] - st->listener[i]) / c->dist;
        else if (pe > 0) memcpy(c->arrival, c->op[0].dir, 12);
        else {
            double v[3] = { 0, 0, 0 };
            for (uint32_t i = 0; i < bins; i++) { v[0] += c->hist[(i * 8 + 4) * 4 + 3]; v[1] += c->hist[(i * 8 + 4) * 4 + 1]; v[2] += c->hist[(i * 8 + 4) * 4 + 2]; }
            double l = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
            for (int i = 0; i < 3; i++) c->arrival[i] = l > 0 ? (float)(v[i] / l) : 0;
        }
    }

    /* the report: one JSON line per update */
    if (st->report) {
        FILE* f = st->report;
        fprintf(f, "{\"t\":%.4f,\"update\":%u,\"geometry\":{\"tris\":%u,\"source_tris\":%u},", sim_time, st->updates, st->geom_tris, st->geom_source_tris);
        fprintf(f, "\"listener\":{\"pos\":[%.3f,%.3f,%.3f],\"lfree\":%.4f,\"escape\":%.4f,\"rays\":%d,\"segments\":%d,\"traces\":%d,\"shadows\":%d,\"mixing\":%.4f,", st->listener[0],
                st->listener[1], st->listener[2], st->lfree, st->escape, stats[0], stats[2], stats[14], stats[12] * (int)(st->q.rain < st->live_count ? st->q.rain : st->live_count), st->mixing);
        const char* names[3] = { "t60", "sabine", "eyring" };
        const float* arr[3] = { st->t60, st->sabine, st->eyring };
        for (int k2 = 0; k2 < 3; k2++) {
            fprintf(f, "\"%s\":[", names[k2]);
            for (int b = 0; b < 8; b++) fprintf(f, "%s%.4f", b ? "," : "", arr[k2][b]);
            fprintf(f, "],");
        }
        float e[AC_MAX_BINS], edt[8], t20[8];
        for (int b = 0; b < 8; b++) {
            for (uint32_t i = 0; i < bins; i++) e[i] = st->src[AC_MAX_SOURCES].hist[(i * 8 + b) * 4];
            decay_fit(e, bins, st->bin_s, &edt[b], &t20[b]);
        }
        float own = 0;   /* the strongest of the listener's own echoes: an amplitude, so at most 1 */
        for (int t = 0; t < AC_TAPS; t++) if (st->src[AC_MAX_SOURCES].taps[t].key) for (int b = 0; b < 8; b++) own = fmaxf(own, st->src[AC_MAX_SOURCES].taps[t].gain[b]);
        fprintf(f, "\"echo\":%.4f,\"edt\":[", own);
        for (int b = 0; b < 8; b++) fprintf(f, "%s%.4f", b ? "," : "", edt[b]);
        fprintf(f, "],\"t20\":[");
        for (int b = 0; b < 8; b++) fprintf(f, "%s%.4f", b ? "," : "", t20[b]);
        fprintf(f, "]},\"sources\":[");
        int first = 1;
        for (uint32_t s = 0; s < AC_MAX_SOURCES; s++) {
            ac_src_cpu* c = &st->src[s];
            if (!c->live) continue;
            fprintf(f, "%s{\"index\":%u,\"gen\":%u,\"pos\":[%.3f,%.3f,%.3f],\"dist\":%.4f,\"visible\":%.3f,\"direct\":[", first ? "" : ",", s, c->gen,
                    c->pos[0], c->pos[1], c->pos[2], c->dist, c->visible);
            first = 0;
            for (int b = 0; b < 8; b++) fprintf(f, "%s%.5g", b ? "," : "", c->direct[b]);
            fprintf(f, "],\"energy\":[");
            double tot_mid = 0;
            for (int b = 0; b < 8; b++) {
                double sum = 0;
                for (uint32_t i = 0; i < bins; i++) sum += c->hist[(i * 8 + b) * 4];
                if (b == 4) tot_mid = sum;
                fprintf(f, "%s%.5g", b ? "," : "", sum);
            }
            /* direct-to-reverberant ratio at 1 kHz: direct energy 1/d^2 x gain^2 against the reflections */
            double dd = c->dist > 0.05f ? c->dist : 0.05f;
            double de = c->direct[4] * c->direct[4] / (dd * dd);
            fprintf(f, "],\"drr\":%.3f,\"edt\":[", tot_mid > 0 && de > 0 ? 10.0 * log10(de / tot_mid) : -99.0);
            for (int b = 0; b < 8; b++) {
                for (uint32_t i = 0; i < bins; i++) e[i] = c->hist[(i * 8 + b) * 4];
                uint32_t db = (uint32_t)(dd / AC_SPEED / st->bin_s);
                if (db < bins) e[db] += (float)(c->direct[b] * c->direct[b] / (dd * dd));
                decay_fit(e, bins, st->bin_s, &edt[b], &t20[b]);
                fprintf(f, "%s%.4f", b ? "," : "", edt[b]);
            }
            int nop = 0;
            for (int pi = 0; pi < AC_OPEN_PATHS; pi++) if (c->op[pi].len > 0) nop++;
            fprintf(f, "],\"openings\":[");
            for (int pi = 0, first2 = 1; pi < AC_OPEN_PATHS; pi++) {
                if (c->op[pi].len <= 0) continue;
                fprintf(f, "%s{\"len\":%.4f,\"dir\":[%.3f,%.3f,%.3f],\"gain\":%.4g}", first2 ? "" : ",", c->op[pi].len, c->op[pi].dir[0], c->op[pi].dir[1], c->op[pi].dir[2], c->op[pi].gain[4]);
                first2 = 0;
            }
            (void)nop;
            fprintf(f, "],\"path\":{\"len\":%.4f,\"dir\":[%.4f,%.4f,%.4f],\"corners\":%d,\"c0\":[%.3f,%.3f,%.3f],\"c1\":[%.3f,%.3f,%.3f],\"gain\":[",
                    c->op[0].len, c->op[0].dir[0], c->op[0].dir[1], c->op[0].dir[2], c->op[0].len > 0 ? c->op[0].ncorners : 0, c->op[0].corners[0][0],
                    c->op[0].corners[0][1], c->op[0].corners[0][2], c->op[0].corners[1][0], c->op[0].corners[1][1], c->op[0].corners[1][2]);
            for (int b = 0; b < 8; b++) fprintf(f, "%s%.5g", b ? "," : "", c->op[0].len > 0 ? c->op[0].gain[b] : 0.0f);
            fprintf(f, "]},\"taps\":[");
            int ft = 1;
            int ord[AC_TAPS], no = 0;
            for (int t = 0; t < AC_TAPS; t++) if (c->taps[t].key) ord[no++] = t;
            for (int i = 1; i < no; i++)
                for (int j = i; j > 0 && (c->taps[ord[j]].len < c->taps[ord[j - 1]].len ||
                                          (c->taps[ord[j]].len == c->taps[ord[j - 1]].len && c->taps[ord[j]].key < c->taps[ord[j - 1]].key)); j--) {
                    int tmp = ord[j]; ord[j] = ord[j - 1]; ord[j - 1] = tmp;
                }
            for (int i = 0; i < no; i++) {
                const ac_tap_cpu* tp = &c->taps[ord[i]];
                fprintf(f, "%s{\"len\":%.4f,\"dir\":[%.3f,%.3f,%.3f],\"gain\":%.4f}", ft ? "" : ",", tp->len, tp->dir[0], tp->dir[1], tp->dir[2], tp->gain[4]);
                ft = 0;
            }
            fprintf(f, "],\"hist\":[");
            uint32_t nb = bins < 128 ? bins : 128;
            for (uint32_t i = 0; i < nb; i++) fprintf(f, "%s%.4g", i ? "," : "", c->hist[(i * 8 + 4) * 4]);
            fprintf(f, "]}");
        }
        fprintf(f, "]}\n");
        fflush(f);
    }
}

SG_API sg_result sg_audio_acoustics_debug(sg_game* game, uint32_t index, sg_acoustics_debug* out)
{
    if (!game || !out || out->size < sizeof *out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_audio_acoustics_debug: bad arguments");
    ac_state* st = (ac_state*)sg_game_module_state(game, "acoustics");
    if (!st) return sg_fail(SG_ERROR, "acoustics are off for this project");
    uint32_t size = out->size;
    memset(out, 0, sizeof *out);
    out->size = size;
    out->index = index;
    out->updates = st->updates;
    out->triangles = st->geom_tris;
    memcpy(out->listener, st->listener, 12);
    memcpy(out->room_t60, st->t60_smooth, 32);
    memcpy(out->room_sabine, st->sabine, 32);
    memcpy(out->room_eyring, st->eyring, 32);
    out->mean_free_path = st->lfree;
    out->escape = st->escape;
    if (index >= AC_SLOTS) return SG_OK;
    const ac_src_cpu* c = &st->src[index];
    if (!c->live) return SG_OK;
    out->valid = 1;
    out->gen = c->gen;
    memcpy(out->source, c->pos, 12);
    out->visible = c->visible;
    memcpy(out->transmission, c->direct, 32);
    memcpy(out->energy, c->energy, 32);
    memcpy(out->edt, c->edt, 32);
    memcpy(out->t20, c->t20, 32);
    out->drr_db = c->drr;
    memcpy(out->arrival, c->arrival, 12);
    for (uint32_t i = 0; i < AC_DEBUG_RAYS && index == AC_MAX_SOURCES; i++) {
        if (st->dbg_points[i] < 2) continue;
        sg_acoustics_debug_path* q = &out->paths[out->path_count++];
        q->kind = 3; q->points = st->dbg_points[i];
        memcpy(q->p, st->dbg_rays[i], sizeof(float) * 3 * q->points);
        for (int b = 0; b < 8; b++) q->gain[b] = sqrtf(fmaxf(st->dbg_energy[i][b], 0.0f));
        for (uint32_t k = 1; k < q->points; k++) {
            float dx = q->p[k][0] - q->p[k - 1][0], dy = q->p[k][1] - q->p[k - 1][1], dz = q->p[k][2] - q->p[k - 1][2];
            q->length += sqrtf(dx * dx + dy * dy + dz * dz);
        }
    }
    if (index == AC_MAX_SOURCES) return SG_OK;
    sg_acoustics_debug_path* p = &out->paths[out->path_count++];
    p->kind = 0; p->points = 2; p->length = c->dist;
    memcpy(p->p[0], st->listener, 12); memcpy(p->p[1], c->pos, 12); memcpy(p->gain, c->direct, 32);
    for (int pi = 0; pi < AC_OPEN_PATHS; pi++) {
        const struct ac_open* op = &c->op[pi];
        if (op->len <= 0) continue;
        p = &out->paths[out->path_count++];
        p->kind = 1; p->length = op->len;
        memcpy(p->p[p->points++], st->listener, 12);
        for (int k = 0; k < op->ncorners && k < 2; k++) memcpy(p->p[p->points++], op->corners[k], 12);
        memcpy(p->p[p->points++], c->pos, 12);
        memcpy(p->gain, op->gain, 32);
    }
    for (int t = 0; t < AC_TAPS && out->path_count < SG_ACOUSTICS_DEBUG_PATHS; t++) {
        const ac_tap_cpu* tp = &c->taps[t];
        if (!tp->key) continue;
        p = &out->paths[out->path_count++];
        p->kind = 2; p->length = tp->len; p->points = 2;
        memcpy(p->p[0], st->listener, 12);
        for (int i = 0; i < 3; i++) p->p[1][i] = st->listener[i] + tp->dir[i] * tp->len;   /* the image source */
        memcpy(p->gain, tp->gain, 32);
    }
    return SG_OK;
}

static void ac_update(sg_game* game, void* state, double dt)
{
    (void)game;
    ac_state* st = (ac_state*)state;
    if (!st) return;
    st->time += dt > 0 ? dt : 0;
    if (dt > 0) st->frame_dt = st->frame_dt > 0 ? st->frame_dt + 0.1 * (dt - st->frame_dt) : dt;
    for (uint32_t n = 0; n < AC_RB_SLOTS; n++) {
        uint32_t k = (st->rb_next + n) % AC_RB_SLOTS;   /* oldest first */
        if (!st->rb_pending[k] || st->frame < st->rb_frame[k] + AC_RB_SLOTS) continue;
        process(st, k);
        st->rb_pending[k] = 0;
    }
}

/* A live change of quality preset (GPU# Acoustics.SetQuality): the ray buffers and the readback ring are sized by
   rays x bounces, so they are made again when they grow (a one-off wait for the GPU, on a key press); the histogram
   length (irSeconds) and the overrides of project.json stay as they were. */
static void set_quality(ac_state* st, int qi)
{
    ac_quality nq = k_quality[qi];
    size_t rec = (size_t)nq.rays * (nq.bounces + 1) * 112, rays = (size_t)nq.rays * 64;
    size_t dbg = (size_t)AC_DEBUG_RAYS * (nq.bounces + 1) * 112;
    size_t rb = st->hist_bytes + st->out_bytes + st->stats_bytes + st->src_bytes + dbg;
    vkDeviceWaitIdle(st->ctx->device);
    int ok = 1;
    if (st->records.size < rec) { sg_buffer_destroy(st->ctx, &st->records); ok &= buf(st, rec, SG_MEM_GPU, &st->records) == SG_OK; }
    if (st->rayrecs.size < rays) { sg_buffer_destroy(st->ctx, &st->rayrecs); ok &= buf(st, rays, SG_MEM_GPU, &st->rayrecs) == SG_OK; }
    for (int k = 0; k < AC_RB_SLOTS; k++)
        if (st->rb[k].size < rb) { sg_buffer_destroy(st->ctx, &st->rb[k]); ok &= buf(st, rb, SG_MEM_READBACK, &st->rb[k]) == SG_OK; }
    if (!ok) { sg_log(st->ctx, SG_LOG_ERROR, "acoustics: quality %d: out of memory", qi); st->failed = 1; return; }
    st->q = nq;
    st->quality = qi;
    st->dbg_bytes = dbg;
    st->batches = 0;
    for (int k = 0; k < AC_RB_SLOTS; k++) st->rb_pending[k] = 0;
    sg_log(st->ctx, SG_LOG_INFO, "acoustics: quality %d: %u rays x %u bounces, rain %u, %u sources, %.0f Hz", qi, nq.rays, nq.bounces, nq.rain,
           nq.sources, nq.hz);
}

static uint32_t ac_bind(sg_game* game, void* state, sg_bind* out, uint32_t max)
{
    (void)game;
    ac_state* st = (ac_state*)state;
    if (!st || max < 1 || !st->info.buffer) return 0;
    out[0] = (sg_bind){ .binding = AC_INFO_BINDING, .buffer = &st->info };
    return 1;
}

static void ac_events(sg_game* game, void* state, const sg_event* events, uint32_t count)
{
    (void)game;
    ac_state* st = (ac_state*)state;
    if (!st) return;
    for (uint32_t i = 0; i < count; i++) {
        if (events[i].type == SG_AUDIO_EVENT_ACOUSTIC_CONTROL) {
            if (events[i].a == 4u) continue;      /* (how strong the room is: the renderer's, audio.c) */
            if (events[i].a == 2u || events[i].a == 3u) {   /* (a game may say it again and again: only a change does anything) */
                int asleep = events[i].a == 2u;
                if (asleep == st->asleep) continue;
                st->asleep = asleep;
                st->woke = !asleep;
                if (asleep) { for (int k = 0; k < AC_RB_SLOTS; k++) st->rb_pending[k] = 0; st->live_count = 0; }
                sg_log(st->ctx, SG_LOG_INFO, "acoustics: %s", asleep ? "asleep" : "awake");
                continue;
            }
            if (events[i].a <= 1u) st->bypass = events[i].a == 0u;
            sg_log(st->ctx, SG_LOG_INFO, "acoustics: control %d %d -> %s", (int)events[i].a, (int)events[i].b, st->bypass ? "free field" : "simulated");
            if (events[i].b <= 3u && (int)events[i].b != st->quality) set_quality(st, (int)events[i].b);
            continue;
        }
        if (events[i].type != SG_AUDIO_EVENT_ACOUSTIC_MATERIAL) continue;
        uint32_t id = events[i].a, k = 0;
        while (k < st->moved_count && st->moved[k] != id) k++;
        if (k < st->moved_count) continue;
        if (st->moved_count == st->moved_cap) {
            st->moved_cap = st->moved_cap ? st->moved_cap * 2 : 16;
            st->moved = (uint32_t*)realloc(st->moved, sizeof(uint32_t) * st->moved_cap);
        }
        st->moved[st->moved_count++] = id;   /* out of the static world at the next sync (its material changes live) */
    }
}

static void ac_reset(sg_game* game, void* state, VkCommandBuffer cmd)
{
    (void)game;
    ac_state* st = (ac_state*)state;
    if (!st) return;
    for (int k = 0; k < AC_RB_SLOTS; k++) st->rb_pending[k] = 0;
    st->batches = 0;
    for (uint32_t s = 0; s < AC_SLOTS; s++) { st->src[s].updates = 0; st->src[s].live = 0; memset(st->src[s].taps, 0, sizeof st->src[s].taps); }
    /* sources: clear active flags (records restart them) */
    vkCmdFillBuffer(cmd, st->sources.buffer, 0, VK_WHOLE_SIZE, 0);
}

static const sg_module acoustics_module = {
    .name = "acoustics",
    .order = 45,
    .glsl = ac_glsl,
    .layout = ac_layout,
    .bind = ac_bind,
    .create = ac_create,
    .destroy = ac_destroy,
    .reset = ac_reset,
    .frame = ac_frame,
    .update = ac_update,
    .events = ac_events,
};
SG_MODULE_REGISTER(acoustics_module)
