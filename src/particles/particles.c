/* particles.c — the "particles" runtime module: GPU particle systems (see src/particles/README.md).
 *
 * Emitters are the built-in ParticleEmitter component (entries of an entity's "components" array, s&box space, the same
 * as GPU component values; the editor maps s&box ParticleEffect / ParticleEmitter / ParticleSpriteRenderer to it), and
 * gameplay emits through sgpu_particles.glsl (binding 26 of every scene pass; GPU# Sandbox.Gpu.Particles). Everything
 * per frame runs on the GPU inside the scene render, through its hooks:
 *
 *   prepare      (first render of a frame: the simulation) emitters → spawn requests, spawn, collider grid, simulate
 *   prepare_lit  (every render) depth bins + rank (one atomic), bin offsets, sorted lit draw records, indirect draw
 *   post         (every render) the sorted quads blended into the HDR target, depth tested and soft against the depth;
 *                main renders also keep their camera + a half-res depth copy for the next frame's depth collisions
 *
 * The CPU builds the emitter table when the scene changes (load, live edits), and records dispatches; it never reads
 * anything back (sg_game_particle_stats is a blocking debug readback for tests). A game without emitters and without
 * code that emits has a 64-byte queue whose header says "off" and records nothing. */
#include "particles.h"
#include "game/module.h"
#include "core/core.h"
#include "scene/scene.h"
#include "physics/physics.h"
#include "components/comp.h"
#include "particles_shaders.gen.h"
#include "stb_image.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define WIN32_LEAN_AND_MEAN
#include <windows.h>

sg_scene*   sg_scene_module_get(sg_game* game);     /* scene_module.c */
sg_physics* sg_physics_module_get(sg_game* game);   /* physics_module.c */

/* ------------------------------------------------------------------ layout (pt_common.glsl, sgpu_particles.glsl) */

enum {
    B_QUEUE = 0, B_PARTS, B_DEAD, B_COUNTERS, B_EMITTERS, B_INSTANCES, B_FRAME, B_LIGHTS, B_SHADOW, B_KEYS, B_DRAWS,
    B_BINS, B_DEPTH, B_TEX, B_BODIES, B_PHYSCNT, B_GRID, B_COLDEPTH, B_FLOCK, B_COUNT
};
#define PT_BINS        65536u
#define PT_NONE        0xFFFFFFFFu
#define PT_PART_BYTES  64u
#define PT_DRAW_BYTES  64u
#define PT_C_WORDS     16u
#define PT_C_DEAD      0u
#define PT_C_DRAWN     1u
#define PT_C_SPAWNED   2u
#define PT_C_STARVED   3u
#define PT_C_SPAWN_ARGS 4u
#define PT_C_DRAW_ARGS 8u
#define PT_C_COLLISIONS 12u
#define PQ_HEADER      16u
#define PQ_REQ_WORDS   16u
#define PQ_STATE_WORDS 32u
#define PT_FLOCK_CELLS 65536u
#define PT_EMITTERS_MAX 1024u
#define PT_GRID_CELLS  16384u
#define PT_GRID_ENTRIES 65536u
#define PT_GRID_HEADER (8u + 64u)
#define PT_TEX_SIZE    512u
#define PT_TEX_LAYERS  16u
#define PT_TEX_BUILTIN 3u
#define PT_LOG_NEAR    (-4.321928f)   /* log2(0.05 m) */
#define PT_LOG_FAR     (11.965784f)   /* log2(4000 m) */

/* emitter flags (pt_common.glsl PT_F_*) */
enum {
    F_LOOP = 1, F_ADDITIVE = 2, F_LIT = 4, F_SOFT = 8, F_VELOCITY = 16, F_FLAT = 32, F_COL_PLANE = 64, F_COL_PHYS = 128,
    F_COL_DEPTH = 256, F_DIE = 512, F_SURFACE = 1024, F_ENABLED = 2048, F_RANDOM_FRAME = 4096, F_LOCAL_DIR = 8192,
    F_ALONG_PATH = 16384, F_NEIGHBOURS = 32768,
};

/* PtEmitter: 23 vec4 (keep in step with pt_common.glsl) */
enum {
    E_SPAWN = 0, E_LIFE = 4, E_SHAPE = 8, E_BOX = 12, E_DIR = 16, E_SPEED = 20, E_GRAVITY = 24, E_TURB = 28, E_ROT = 32,
    E_SIZE_T = 36, E_SIZE_V = 40, E_COLOR0 = 44, E_COLOR_T = 60, E_COLOR_ALT = 64, E_SHEET = 68, E_RENDER = 72,
    E_PLANE = 76, E_COLLIDE = 80, E_COLLIDE2 = 84, E_ENTITY = 88, E_FLOATS = 92
};
typedef struct pt_emitter { float v[E_FLOATS]; } pt_emitter;

typedef struct pt_src {          /* CPU side of an emitter record */
    uint32_t entity, slot;
    uint32_t sub_entity;         /* CollisionEmitter (entity id), resolved to an emitter index */
    float    pos[3], rot[4];     /* internal space, for entities without a GPU slot */
} pt_src;

typedef struct pt_state {
    sg_game*    game;
    sg_context* ctx;
    bool        hooked, active, uses_code, pipes_ok, pipes_failed;
    char        project_dir[1024];
    uint32_t    scene_gen;
    bool        built_once;
    /* emitters */
    pt_emitter* em;      pt_src* src;
    uint32_t    em_count, em_cap;
    uint32_t*   map;     uint32_t map_pairs;
    bool        upload_pending, states_pending, want_phys, want_depth, want_flock;
    float       flock_cell;   /* m: the largest Neighbours radius */
    bool        hooks;        /* some component type has OnParticle */
    uint32_t    capacity_wanted, queue_wanted;
    /* textures: sprite paths of layers PT_TEX_BUILTIN.. */
    char        tex_paths[PT_TEX_LAYERS][512];
    uint32_t    tex_count;
    sg_image    tex;
    bool        tex_ok;
    /* GPU */
    sg_buffer   queue;   uint32_t q_cap, q_words;
    sg_buffer*  retired; uint32_t retired_count, retired_cap;   /* replaced mid-frame: destroyed at the next frame's start */
    sg_buffer   parts, dead, counters, keys, draws, bins, emitters, grid, coldepth, dummy, flock;
    uint32_t    capacity;
    uint32_t    cd_w, cd_h;
    bool        cd_valid, need_init;
    sg_pipeline p_flock, p_init, p_emit, p_args, p_spawn, p_grid, p_sim, p_bin, p_scan, p_scatter, p_depth, p_draw;
    uint32_t    scan_wg;          /* pt_scan's workgroup size: 1024, or 512 (scan512_comp) */
    /* clock */
    uint64_t    last_frame;
    double      last_time, last_wall, sim_time;
    bool        first_sim;
    uint32_t    seed;
    /* per render */
    bool        drawable;
    uint32_t    skip;     /* SGPU_PARTICLES_SKIP (profiling): 1 sim, 2 bin+scatter, 4 draw */
    /* SGPU_PARTICLES_PROFILE=1: GPU timestamps around simulate / sort / draw, averaged, logged every 120 frames */
    VkQueryPool prof_pool;
    uint32_t    prof_slot;
    bool        prof_written[4];
    double      prof_sum[3], prof_sub[3];
    uint32_t    prof_n;
} pt_state;

/* ------------------------------------------------------------------ the built-in ParticleEmitter component */

/* Declared like a GLSL component so the schema (inspector), defaults and value checks are the components' own. Values
   are in s&box space (inches, degrees, Z up). Curves: Size / Color0..3 at SizeTimes / ColorTimes (4 keys); the
   exporter may give "SizeCurve": [[t, v], ...] and "Gradient": [[t, r, g, b, a], ...] instead (up to 4 keys). */
static const char k_emitter_decl[] =
    "//@ title \"Particle Emitter\"\n"
    "//@ category \"Particles\"\n"
    "//@ icon \"grain\"\n"
    "//@ description \"GPU particles: spawned, simulated, sorted, lit and drawn on the GPU\"\n"
    "[Property, Group(\"Emission\"), Range(0, 100000), Description(\"particles per second\")] float Rate = 50.0;\n"
    "[Property, Group(\"Emission\"), Range(0, 100000), Description(\"particles at the start (and every interval)\")] int Burst = 0;\n"
    "[Property, Group(\"Emission\"), Range(0, 60), Description(\"seconds between bursts, 0 = once\")] float BurstInterval = 0.0;\n"
    "[Property, Group(\"Emission\"), Range(0, 600), Description(\"seconds of emission, 0 = forever\")] float Duration = 0.0;\n"
    "[Property, Group(\"Emission\"), Range(0, 60)] float Delay = 0.0;\n"
    "[Property, Group(\"Emission\"), Description(\"start over after Duration\")] bool Loop = true;\n"
    "[Property, Group(\"Emission\"), Description(\"spread rate spawns along the emitter's motion\")] bool AlongPath = true;\n"
    "[Property, Group(\"Lifetime\"), Description(\"seconds (min, max)\")] vec2 Lifetime = vec2(1.0, 2.0);\n"
    "[Property, Group(\"Shape\"), Range(0, 4), Description(\"0 point, 1 sphere, 2 box, 3 cone, 4 ring\")] int Shape = 0;\n"
    "[Property, Group(\"Shape\")] float Radius = 0.0;\n"
    "[Property, Group(\"Shape\")] vec3 BoxSize = vec3(16.0, 16.0, 16.0);\n"
    "[Property, Group(\"Shape\"), Range(0, 180), Description(\"half angle of the velocity cone (degrees)\")] float ConeAngle = 15.0;\n"
    "[Property, Group(\"Shape\")] bool OnSurface = false;\n"
    "[Property, Group(\"Shape\"), Range(0, 1)] float RingThickness = 0.0;\n"
    "[Property, Group(\"Velocity\"), Description(\"0 = outwards from the shape\")] vec3 Direction = vec3(0.0, 0.0, 1.0);\n"
    "[Property, Group(\"Velocity\"), Description(\"direction and shape turn with the GameObject\")] bool LocalSpace = true;\n"
    "[Property, Group(\"Velocity\"), Description(\"inches per second (min, max)\")] vec2 Speed = vec2(50.0, 100.0);\n"
    "[Property, Group(\"Velocity\")] float VelocityRandom = 0.0;\n"
    "[Property, Group(\"Velocity\"), Range(0, 1)] float InheritVelocity = 0.0;\n"
    "[Property, Group(\"Forces\"), Description(\"inches per second squared (s&box gravity: 0 0 -800)\")] vec3 Gravity = vec3(0.0, 0.0, 0.0);\n"
    "[Property, Group(\"Forces\"), Range(0, 20)] float Drag = 0.0;\n"
    "[Property, Group(\"Forces\"), Description(\"curl noise acceleration, inches per second squared\")] float Turbulence = 0.0;\n"
    "[Property, Group(\"Forces\"), Description(\"curl noise feature size, inches\")] float TurbulenceSize = 64.0;\n"
    "[Property, Group(\"Forces\")] float TurbulenceSpeed = 1.0;\n"
    "[Property, Group(\"Size\"), Description(\"diameter (inches) at SizeTimes\")] vec4 Size = vec4(8.0, 8.0, 8.0, 8.0);\n"
    "[Property, Group(\"Size\")] vec4 SizeTimes = vec4(0.0, 0.333, 0.667, 1.0);\n"
    "[Property, Group(\"Size\"), Range(0, 1)] float SizeRandom = 0.0;\n"
    "[Property, Group(\"Color\"), Color] vec4 Color0 = vec4(1.0, 1.0, 1.0, 1.0);\n"
    "[Property, Group(\"Color\"), Color] vec4 Color1 = vec4(1.0, 1.0, 1.0, 1.0);\n"
    "[Property, Group(\"Color\"), Color] vec4 Color2 = vec4(1.0, 1.0, 1.0, 1.0);\n"
    "[Property, Group(\"Color\"), Color] vec4 Color3 = vec4(1.0, 1.0, 1.0, 0.0);\n"
    "[Property, Group(\"Color\")] vec4 ColorTimes = vec4(0.0, 0.333, 0.667, 1.0);\n"
    "[Property, Group(\"Color\"), Color, Description(\"each particle's colour is multiplied by a random mix of white and this\")] vec4 ColorRandom = vec4(1.0, 1.0, 1.0, 1.0);\n"
    "[Property, Group(\"Color\"), Range(0, 64), Description(\"HDR multiplier (glow)\")] float Brightness = 1.0;\n"
    "[Property, Group(\"Rotation\"), Description(\"degrees (min, max)\")] vec2 StartRotation = vec2(0.0, 360.0);\n"
    "[Property, Group(\"Rotation\"), Description(\"degrees per second (min, max)\")] vec2 Spin = vec2(0.0, 0.0);\n"
    "[Property, Group(\"Render\"), Description(\"png/jpg/tga, or builtin:soft, builtin:smoke, builtin:spark\")] Texture Sprite = \"\";\n"
    "[Property, Group(\"Render\"), Description(\"flipbook columns, rows\")] ivec2 Sheet = ivec2(1, 1);\n"
    "[Property, Group(\"Render\"), Description(\"0 = columns x rows\")] int Frames = 0;\n"
    "[Property, Group(\"Render\"), Description(\"frames per second, 0 = the sheet spans the lifetime\")] float FrameRate = 0.0;\n"
    "[Property, Group(\"Render\")] bool RandomFrame = false;\n"
    "[Property, Group(\"Render\"), Range(0, 1), Description(\"0 alpha blended, 1 additive\")] int Blend = 0;\n"
    "[Property, Group(\"Render\"), Range(0, 2), Description(\"0 camera facing, 1 along the velocity, 2 flat\")] int Orientation = 0;\n"
    "[Property, Group(\"Render\"), Description(\"velocity stretch (seconds of motion)\")] float Stretch = 0.0;\n"
    "[Property, Group(\"Render\"), Range(0, 1), Description(\"how much the scene's light colours it\")] float Lighting = 1.0;\n"
    "[Property, Group(\"Render\"), Range(0, 1)] float Shadows = 1.0;\n"
    "[Property, Group(\"Render\"), Description(\"soft particles: fade over this distance in front of surfaces (inches)\")] float Softness = 8.0;\n"
    "[Property, Group(\"Collision\")] bool CollidePlane = false;\n"
    "[Property, Group(\"Collision\"), Description(\"world height of the plane (inches)\")] float PlaneHeight = 0.0;\n"
    "[Property, Group(\"Collision\"), Description(\"spheres, capsules and boxes of the GPU physics world\")] bool CollidePhysics = false;\n"
    "[Property, Group(\"Collision\"), Description(\"what the camera saw last frame\")] bool CollideDepth = false;\n"
    "[Property, Group(\"Collision\"), Range(0, 1)] float Bounce = 0.4;\n"
    "[Property, Group(\"Collision\"), Range(0, 1)] float Friction = 0.2;\n"
    "[Property, Group(\"Collision\")] float CollisionRadius = 1.0;\n"
    "[Property, Group(\"Collision\")] bool DieOnCollision = false;\n"
    "[Property, Group(\"Collision\"), Description(\"a GameObject with a ParticleEmitter: bursts where particles hit\")] Entity CollisionEmitter;\n"
    "[Property, Group(\"Collision\")] int CollisionBurst = 4;\n"
    "[Property, Group(\"Collision\"), Description(\"inches per second\")] float CollisionMinSpeed = 50.0;\n"
    "[Property, Group(\"Collision\"), Range(0, 1)] float CollisionChance = 1.0;\n"
    "[Property, Group(\"Collision\"), Description(\"how far behind a surface a particle still collides (inches)\")] float DepthThickness = 24.0;\n"
    "[Property, Group(\"Behaviour\"), Description(\"particles see their neighbours within this radius (inches) in OnParticle (Particles.Flock); 0 = off\")] float Neighbours = 0.0;\n"
    "[Property, Group(\"Behaviour\"), Description(\"pool room kept for bursts from code (Particles.Burst): the pool is sized for Rate x Lifetime + Burst + this\")] int Reserve = 0;\n";

static comp_file g_decl;
static bool      g_decl_ok, g_decl_tried;
static SRWLOCK   g_decl_lock = SRWLOCK_INIT;

static const comp_file* emitter_decl(void)
{
    AcquireSRWLockExclusive(&g_decl_lock);
    if (!g_decl_tried) {
        g_decl_tried = true;
        sg_str diag = { 0 };
        g_decl_ok = comp_parse_text(k_emitter_decl, SG_PARTICLES_EMITTER_TYPE, "ParticleEmitter (built in)", &g_decl, &diag) == SG_OK;
        if (diag.len) fprintf(stderr, "particles: %s\n", diag.data);
        sg_str_free(&diag);
    }
    ReleaseSRWLockExclusive(&g_decl_lock);
    return g_decl_ok ? &g_decl : NULL;
}

bool sg_particles_is_builtin_type(const char* type)
{
    return type && strcmp(type, SG_PARTICLES_EMITTER_TYPE) == 0;
}

/* a value of a component entry: the JSON's (number, bool, array, {x y z w} / {r g b a} object) or the declared default */
static void val(const cJSON* c, const char* name, double* out, uint32_t n)
{
    const comp_file* d = emitter_decl();
    for (uint32_t i = 0; i < n; i++) out[i] = 0;
    if (d)
        for (uint32_t f = 0; f < d->field_count; f++)
            if (strcmp(d->fields[f].name, name) == 0) {
                for (uint32_t i = 0; i < n && i < d->fields[f].def_count; i++) out[i] = d->fields[f].def[i];
                break;
            }
    const cJSON* v = c ? cJSON_GetObjectItemCaseSensitive(c, name) : NULL;
    if (!v) return;
    if (cJSON_IsNumber(v)) { for (uint32_t i = 0; i < n; i++) out[i] = v->valuedouble; return; }
    if (cJSON_IsBool(v)) { out[0] = cJSON_IsTrue(v) ? 1 : 0; return; }
    if (cJSON_IsArray(v)) {
        uint32_t k = 0;
        for (const cJSON* e = v->child; e && k < n; e = e->next) if (cJSON_IsNumber(e)) out[k++] = e->valuedouble;
        if (k == 1) for (uint32_t i = 1; i < n; i++) out[i] = out[0];
        return;
    }
    if (cJSON_IsObject(v)) {
        static const char* xyz[4] = { "x", "y", "z", "w" };
        static const char* rgb[4] = { "r", "g", "b", "a" };
        for (uint32_t i = 0; i < n && i < 4; i++) {
            const cJSON* e = cJSON_GetObjectItemCaseSensitive(v, xyz[i]);
            if (!e) e = cJSON_GetObjectItemCaseSensitive(v, rgb[i]);
            if (cJSON_IsNumber(e)) out[i] = e->valuedouble;
        }
    }
}
static float val1(const cJSON* c, const char* name) { double v; val(c, name, &v, 1); return (float)v; }

/* enums written as names by hand ("Shape": "Sphere") */
static int enum_val(const cJSON* c, const char* name, const char* const* names, int count)
{
    const cJSON* v = c ? cJSON_GetObjectItemCaseSensitive(c, name) : NULL;
    if (cJSON_IsString(v))
        for (int i = 0; i < count; i++) if (_stricmp(v->valuestring, names[i]) == 0) return i;
    return (int)val1(c, name);
}

#define SB 0.0254f
static void sbox_dir(const double* s, float* o) { o[0] = (float)-s[1]; o[1] = (float)s[2]; o[2] = (float)-s[0]; }
static void sbox_vec(const double* s, float* o) { sbox_dir(s, o); for (int k = 0; k < 3; k++) o[k] *= SB; }
static float deg(double d) { return (float)(d * 3.14159265358979 / 180.0); }

static void sort_keys(float* t, float* v, int stride, int n)
{
    for (int i = 1; i < n; i++)
        for (int j = i; j > 0 && t[j - 1] > t[j]; j--) {
            float tt = t[j]; t[j] = t[j - 1]; t[j - 1] = tt;
            for (int k = 0; k < stride; k++) { float x = v[j * stride + k]; v[j * stride + k] = v[(j - 1) * stride + k]; v[(j - 1) * stride + k] = x; }
        }
}

/* curves given as key lists ("SizeCurve": [[t, v], ...], "Gradient": [[t, r, g, b, a], ...]): up to 4 keys, the last
   repeated to fill */
static bool key_list(const cJSON* c, const char* name, int comps, float* t, float* v)
{
    const cJSON* a = c ? cJSON_GetObjectItemCaseSensitive(c, name) : NULL;
    if (!cJSON_IsArray(a) || !cJSON_GetArraySize(a)) return false;
    int n = 0;
    for (const cJSON* k = a->child; k && n < 4; k = k->next) {
        if (!cJSON_IsArray(k) || cJSON_GetArraySize(k) < 1 + comps) continue;
        t[n] = (float)cJSON_GetArrayItem(k, 0)->valuedouble;
        for (int q = 0; q < comps; q++) v[n * comps + q] = (float)cJSON_GetArrayItem(k, 1 + q)->valuedouble;
        n++;
    }
    if (!n) return false;
    sort_keys(t, v, comps, n);
    for (int i = n; i < 4; i++) { t[i] = i == n ? fmaxf(t[n - 1], 1.0f) : t[i - 1]; memcpy(v + i * comps, v + (n - 1) * comps, sizeof(float) * comps); }
    if (n == 1) t[0] = 0;
    return true;
}

static uint32_t texture_layer(pt_state* st, const char* path)
{
    if (!path || !path[0] || _stricmp(path, "builtin:soft") == 0) return 0;
    if (_stricmp(path, "builtin:smoke") == 0) return 1;
    if (_stricmp(path, "builtin:spark") == 0) return 2;
    for (uint32_t i = 0; i < st->tex_count; i++) if (strcmp(st->tex_paths[i], path) == 0) return PT_TEX_BUILTIN + i;
    if (PT_TEX_BUILTIN + st->tex_count >= PT_TEX_LAYERS) return 0;
    snprintf(st->tex_paths[st->tex_count], sizeof st->tex_paths[0], "%s", path);
    return PT_TEX_BUILTIN + st->tex_count++;
}

static void set4(float* d, float a, float b, float c, float e) { d[0] = a; d[1] = b; d[2] = c; d[3] = e; }
static uint32_t fbits(float f) { uint32_t u; memcpy(&u, &f, 4); return u; }
static float ubits(uint32_t u) { float f; memcpy(&f, &u, 4); return f; }

/* the default style of sgParticlesEmit / Particles.Emit: a soft dot, alpha blended, fading out, size = the request's */
static void default_emitter(pt_emitter* e)
{
    memset(e, 0, sizeof *e);
    float* v = e->v;
    set4(v + E_LIFE, 1, 1, 0, ubits(F_SOFT | F_ENABLED));
    set4(v + E_SPEED, 0, 0, 0, 0.01f);
    set4(v + E_TURB, 1, 1, 0, 0);
    set4(v + E_SIZE_T, 0, 0.333f, 0.667f, 1);
    set4(v + E_SIZE_V, 1, 1, 1, 1);
    set4(v + E_COLOR0, 1, 1, 1, 1); set4(v + E_COLOR0 + 4, 1, 1, 1, 1); set4(v + E_COLOR0 + 8, 1, 1, 1, 0.6f); set4(v + E_COLOR0 + 12, 1, 1, 1, 0);
    set4(v + E_COLOR_T, 0, 0.5f, 0.8f, 1);
    set4(v + E_COLOR_ALT, 1, 1, 1, 1);
    set4(v + E_SHEET, 0, 1, 1, 0);
    set4(v + E_RENDER, 1, 0.1f, 1, 0);
    set4(v + E_PLANE, 0, 1, 0, 0);
    set4(v + E_COLLIDE, 0.4f, 0.2f, ubits(PT_NONE), 0);
    set4(v + E_ENTITY, 0, ubits(PT_NONE), 0, 0);
}

/* one ParticleEmitter component entry (s&box space) → a GPU record (internal space) */
static void build_emitter(pt_state* st, pt_emitter* out, pt_src* src, const cJSON* c, const sg_scene_entity* ent, float* budget)
{
    memset(out, 0, sizeof *out);
    float* v = out->v;
    double d[4];
    uint32_t flags = F_ENABLED;
    const cJSON* en = cJSON_GetObjectItemCaseSensitive(c, "enabled");
    if (cJSON_IsFalse(en)) flags &= ~(uint32_t)F_ENABLED;
    if (val1(c, "Loop") != 0) flags |= F_LOOP;
    if (val1(c, "AlongPath") != 0) flags |= F_ALONG_PATH;
    if (val1(c, "OnSurface") != 0) flags |= F_SURFACE;
    if (val1(c, "LocalSpace") != 0) flags |= F_LOCAL_DIR;
    if (val1(c, "RandomFrame") != 0) flags |= F_RANDOM_FRAME;
    if (val1(c, "DieOnCollision") != 0) flags |= F_DIE;
    if (val1(c, "CollidePlane") != 0) flags |= F_COL_PLANE;
    if (val1(c, "CollidePhysics") != 0) flags |= F_COL_PHYS;
    if (val1(c, "CollideDepth") != 0) flags |= F_COL_DEPTH;
    static const char* blends[] = { "Alpha", "Additive" };
    if (enum_val(c, "Blend", blends, 2) == 1) flags |= F_ADDITIVE;
    static const char* orients[] = { "Billboard", "Velocity", "Flat" };
    int orient = enum_val(c, "Orientation", orients, 3);
    if (orient == 1) flags |= F_VELOCITY;
    if (orient == 2) flags |= F_FLAT;
    float lighting = val1(c, "Lighting");
    if (lighting > 0) flags |= F_LIT;
    float soft = val1(c, "Softness") * SB;
    if (soft > 0) flags |= F_SOFT;

    float rate = fmaxf(val1(c, "Rate"), 0), burst = fmaxf(val1(c, "Burst"), 0), interval = fmaxf(val1(c, "BurstInterval"), 0);
    set4(v + E_SPAWN, rate, burst, interval, fmaxf(val1(c, "Duration"), 0));
    val(c, "Lifetime", d, 2);
    /* a lifetime of 0 (or less) lives until killed: OnParticle setting Lifetime, Particles.Clear */
    bool forever = d[0] <= 0 && d[1] <= 0;
    float lmin = forever ? 1e30f : (float)fmax(d[0], 0.01), lmax = forever ? 1e30f : (float)fmax(d[1], lmin);
    float nb = fmaxf(val1(c, "Neighbours"), 0) * SB;
    if (nb > 0) { flags |= F_NEIGHBOURS; st->want_flock = true; if (nb > st->flock_cell) st->flock_cell = nb; }
    set4(v + E_LIFE, lmin, lmax, fmaxf(val1(c, "Delay"), 0), ubits(flags));
    static const char* shapes[] = { "Point", "Sphere", "Box", "Cone", "Ring" };
    int shape = enum_val(c, "Shape", shapes, 5);
    if (shape < 0 || shape > 4) shape = 0;
    set4(v + E_SHAPE, ubits((uint32_t)shape), fmaxf(val1(c, "Radius"), 0) * SB, deg(val1(c, "ConeAngle")), fminf(fmaxf(val1(c, "RingThickness"), 0), 1));
    val(c, "BoxSize", d, 3);
    float half[3];
    sbox_vec(d, half);
    for (int k = 0; k < 3; k++) v[E_BOX + k] = fabsf(half[k]) * 0.5f;
    v[E_BOX + 3] = val1(c, "InheritVelocity");
    val(c, "Direction", d, 3);
    sbox_dir(d, v + E_DIR);
    float dl = sqrtf(v[E_DIR] * v[E_DIR] + v[E_DIR + 1] * v[E_DIR + 1] + v[E_DIR + 2] * v[E_DIR + 2]);
    for (int k = 0; k < 3; k++) v[E_DIR + k] = dl > 1e-6f ? v[E_DIR + k] / dl : 0;
    val(c, "Speed", d, 2);
    v[E_DIR + 3] = (float)d[0] * SB;
    set4(v + E_SPEED, (float)d[1] * SB, fmaxf(val1(c, "VelocityRandom"), 0) * SB, fmaxf(val1(c, "Drag"), 0), fmaxf(val1(c, "CollisionRadius"), 0) * SB);
    val(c, "Gravity", d, 3);
    sbox_vec(d, v + E_GRAVITY);
    v[E_GRAVITY + 3] = fmaxf(val1(c, "Turbulence"), 0) * SB;
    float tsize = fmaxf(val1(c, "TurbulenceSize"), 0.1f) * SB;
    set4(v + E_TURB, 1.0f / tsize, val1(c, "TurbulenceSpeed"), fminf(fmaxf(val1(c, "SizeRandom"), 0), 1), fmaxf(val1(c, "Stretch"), 0));
    double r[2], s[2];
    val(c, "StartRotation", r, 2);
    val(c, "Spin", s, 2);
    set4(v + E_ROT, deg(r[0]), deg(r[1]), deg(s[0]), deg(s[1]));
    /* size curve */
    float st4[4], sv4[4];
    if (!key_list(c, "SizeCurve", 1, st4, sv4)) {
        double t[4], z[4];
        val(c, "SizeTimes", t, 4);
        val(c, "Size", z, 4);
        for (int k = 0; k < 4; k++) { st4[k] = (float)t[k]; sv4[k] = (float)z[k]; }
        sort_keys(st4, sv4, 1, 4);
    }
    for (int k = 0; k < 4; k++) { v[E_SIZE_T + k] = st4[k]; v[E_SIZE_V + k] = fmaxf(sv4[k], 0) * SB; }
    /* colour gradient */
    float ct[4], cv[16];
    if (!key_list(c, "Gradient", 4, ct, cv)) {
        double t[4];
        val(c, "ColorTimes", t, 4);
        for (int k = 0; k < 4; k++) {
            char name[16];
            snprintf(name, sizeof name, "Color%d", k);
            double col[4];
            val(c, name, col, 4);
            ct[k] = (float)t[k];
            for (int q = 0; q < 4; q++) cv[k * 4 + q] = (float)col[q];
        }
        sort_keys(ct, cv, 4, 4);
    }
    for (int k = 0; k < 4; k++) { v[E_COLOR_T + k] = ct[k]; memcpy(v + E_COLOR0 + k * 4, cv + k * 4, 16); }
    double alt[4];
    val(c, "ColorRandom", alt, 4);
    for (int q = 0; q < 4; q++) v[E_COLOR_ALT + q] = (float)alt[q];
    /* sprite sheet */
    const cJSON* sp = cJSON_GetObjectItemCaseSensitive(c, "Sprite");
    uint32_t layer = texture_layer(st, cJSON_IsString(sp) ? sp->valuestring : "");
    val(c, "Sheet", d, 2);
    float cols = (float)fmax(floor(d[0]), 1), rows = (float)fmax(floor(d[1]), 1);
    float frames = val1(c, "Frames");
    if (frames <= 0 || frames > cols * rows) frames = cols * rows;
    set4(v + E_SHEET, (float)layer, cols, rows, fmaxf(val1(c, "FrameRate"), 0));
    set4(v + E_RENDER, frames, soft, fmaxf(val1(c, "Brightness"), 0), fminf(fmaxf(lighting, 0), 1));
    /* collision */
    float height = val1(c, "PlaneHeight") * SB;
    set4(v + E_PLANE, 0, 1, 0, height);
    set4(v + E_COLLIDE, fminf(fmaxf(val1(c, "Bounce"), 0), 1), fminf(fmaxf(val1(c, "Friction"), 0), 1), ubits(PT_NONE), fmaxf(val1(c, "CollisionBurst"), 0));
    set4(v + E_COLLIDE2, val1(c, "CollisionMinSpeed") * SB, fminf(fmaxf(val1(c, "CollisionChance"), 0), 1), fmaxf(val1(c, "DepthThickness"), 0) * SB, 1);
    set4(v + E_ENTITY, ubits(ent ? ent->id : 0), ubits(ent ? ent->slot : PT_NONE), fminf(fmaxf(val1(c, "Shadows"), 0), 1), 0);
    double sub;
    val(c, "CollisionEmitter", &sub, 1);
    src->entity = ent ? ent->id : 0;
    src->slot = ent ? ent->slot : PT_NONE;
    src->sub_entity = (uint32_t)fmax(sub, 0);
    if (ent) { memcpy(src->pos, ent->position, 12); memcpy(src->rot, ent->rotation, 16); }
    else { memset(src->pos, 0, 12); set4(src->rot, 0, 0, 0, 1); }
    /* pool budget: what this emitter can keep alive at once */
    float alive = fmaxf(val1(c, "Reserve"), 0) + rate * (forever ? 60.0f : lmax) + (burst > 0 ? burst * (interval > 0 ? ceilf(fminf(lmax, 600.0f) / interval) + 1 : 1) : 0);
    if (src->sub_entity) alive += 2048;
    *budget += alive;
}

static const cJSON* entity_components(const sg_scene_entity* e)
{
    return e->json ? cJSON_GetObjectItemCaseSensitive((const cJSON*)e->json, "components") : (const cJSON*)e->components;
}

/* does the project's code emit particles (GPU#: Particles., GLSL: sgParticle)? Then the system runs without emitters. */
static bool scan_code(const char* dir, int depth)
{
    if (!dir || !dir[0] || depth > 6) return false;
    char pattern[1100];
    snprintf(pattern, sizeof pattern, "%s/*", dir);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pattern, &fd);
    if (h == INVALID_HANDLE_VALUE) return false;
    bool found = false;
    do {
        const char* n = fd.cFileName;
        if (n[0] == '.') continue;
        char path[1100];
        snprintf(path, sizeof path, "%s/%s", dir, n);
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            if (_stricmp(n, "bin") && _stricmp(n, "obj") && _stricmp(n, "node_modules") && _stricmp(n, "Assets") &&
                _stricmp(n, "Libraries") && _stricmp(n, "models") && _stricmp(n, "textures") && _stricmp(n, "sounds"))
                found = scan_code(path, depth + 1);
            continue;
        }
        size_t l = strlen(n);
        bool gs = (l > 3 && _stricmp(n + l - 3, ".gs") == 0) || (l > 4 && _stricmp(n + l - 4, ".gsx") == 0), gl = l > 5 && _stricmp(n + l - 5, ".glsl") == 0;
        if (!gs && !gl) continue;
        char* text = sg_read_file(path, NULL);
        if (text && (strstr(text, "Particles.") || strstr(text, "sgParticle") || strstr(text, "ParticleEmitter"))) found = true;
        free(text);
    } while (!found && FindNextFileA(h, &fd));
    FindClose(h);
    return found;
}

/* (re)builds the emitter table from the scene's entities. CPU, on scene changes only. */
static void build_emitters(pt_state* st, sg_scene* scene)
{
    uint32_t n = sg_scene_entity_count(scene);
    uint32_t count = 1;   /* [0] = the default style */
    for (uint32_t i = 0; i < n; i++) {
        const cJSON* comps = entity_components(sg_scene_entity_at(scene, i));
        for (const cJSON* c = cJSON_IsArray(comps) ? comps->child : NULL; c; c = c->next) {
            const cJSON* ty = cJSON_GetObjectItemCaseSensitive(c, "type");
            if (cJSON_IsString(ty) && sg_particles_is_builtin_type(ty->valuestring)) count++;
        }
    }
    if (count > PT_EMITTERS_MAX) {
        sg_log(st->ctx, SG_LOG_WARN, "particles: %u emitters, only the first %u are used", count, PT_EMITTERS_MAX);
        count = PT_EMITTERS_MAX;
    }
    if (count > st->em_cap) {
        free(st->em); free(st->src);
        st->em_cap = count < 64 ? 64 : count;
        st->em = calloc(st->em_cap, sizeof *st->em);
        st->src = calloc(st->em_cap, sizeof *st->src);
    }
    char old_tex[PT_TEX_LAYERS][512];
    uint32_t old_tex_count = st->tex_count;
    memcpy(old_tex, st->tex_paths, sizeof old_tex);
    st->tex_count = 0;
    default_emitter(&st->em[0]);
    memset(&st->src[0], 0, sizeof st->src[0]);
    st->src[0].slot = PT_NONE;
    st->src[0].rot[3] = 1;
    float budget = 0;
    uint32_t k = 1;
    st->want_phys = st->want_depth = st->want_flock = false;
    st->flock_cell = 0;
    for (uint32_t i = 0; i < n && k < count; i++) {
        const sg_scene_entity* ent = sg_scene_entity_at(scene, i);
        const cJSON* comps = entity_components(ent);
        for (const cJSON* c = cJSON_IsArray(comps) ? comps->child : NULL; c && k < count; c = c->next) {
            const cJSON* ty = cJSON_GetObjectItemCaseSensitive(c, "type");
            if (!cJSON_IsString(ty) || !sg_particles_is_builtin_type(ty->valuestring)) continue;
            build_emitter(st, &st->em[k], &st->src[k], c, ent, &budget);
            uint32_t f = fbits(st->em[k].v[E_LIFE + 3]);
            st->want_phys |= (f & F_COL_PHYS) != 0;
            st->want_depth |= (f & F_COL_DEPTH) != 0;
            k++;
        }
    }
    st->em_count = count;
    /* entity map: entity -> first | count << 16 (an entity's emitters are consecutive) */
    uint32_t pairs = 16;
    while (pairs < count * 2) pairs <<= 1;
    free(st->map);
    st->map = calloc(pairs * 2, 4);
    st->map_pairs = pairs;
    for (uint32_t e = 1; e < count; e++) {
        uint32_t id = st->src[e].entity;
        if (!id) continue;
        uint32_t h = (id * 2654435761u) & (pairs - 1);
        while (st->map[2 * h] && st->map[2 * h] != id) h = (h + 1) & (pairs - 1);
        if (!st->map[2 * h]) { st->map[2 * h] = id; st->map[2 * h + 1] = e | (1u << 16); }
        else st->map[2 * h + 1] += 1u << 16;
    }
    /* collision sub-emitters: entity ids -> emitter indices */
    for (uint32_t e = 1; e < count; e++) {
        uint32_t sub = st->src[e].sub_entity, idx = PT_NONE;
        for (uint32_t q = 1; sub && q < count; q++) if (st->src[q].entity == sub) { idx = q; break; }
        st->em[e].v[E_COLLIDE + 2] = ubits(idx);
    }
    st->tex_ok = st->tex_ok && old_tex_count == st->tex_count && memcmp(old_tex, st->tex_paths, sizeof old_tex) == 0;
    /* pool size: project.json sgpu.particles.capacity, else what the emitters keep alive (+ room for gameplay emits) */
    const cJSON* sg = cJSON_GetObjectItemCaseSensitive(sg_game_project(st->game), "sgpu");
    const cJSON* pc = sg ? cJSON_GetObjectItemCaseSensitive(sg, "particles") : NULL;
    const cJSON* cap = pc ? cJSON_GetObjectItemCaseSensitive(pc, "capacity") : NULL;
    const cJSON* qc = pc ? cJSON_GetObjectItemCaseSensitive(pc, "requests") : NULL;
    double want = budget * 1.25 + (st->uses_code ? 65536 : 0);
    if (cJSON_IsNumber(cap) && cap->valuedouble > 0) want = cap->valuedouble;
    if (want < 4096) want = 4096;
    if (want > 16 * 1024 * 1024) want = 16 * 1024 * 1024;
    st->capacity_wanted = ((uint32_t)want + 255u) & ~255u;
    st->queue_wanted = cJSON_IsNumber(qc) && qc->valuedouble >= 64 ? (uint32_t)fmin(qc->valuedouble, 1 << 20) : 8192;
    st->active = count > 1 || st->uses_code;
    st->upload_pending = st->states_pending = true;
}

/* ------------------------------------------------------------------ textures */

static void tex_soft(uint8_t* px, uint32_t n)
{
    for (uint32_t y = 0; y < n; y++)
        for (uint32_t x = 0; x < n; x++) {
            float u = (x + 0.5f) / n * 2 - 1, v = (y + 0.5f) / n * 2 - 1;
            float r = sqrtf(u * u + v * v);
            float a = r >= 1 ? 0 : (1 - r * r) * (1 - r * r);
            uint8_t* p = px + 4 * (y * n + x);
            p[0] = p[1] = p[2] = 255;
            p[3] = (uint8_t)(a * 255 + 0.5f);
        }
}

static float vnoise(float x, float y, uint32_t seed)
{
    int xi = (int)floorf(x), yi = (int)floorf(y);
    float fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    float c[4];
    for (int k = 0; k < 4; k++) {
        uint32_t h = (uint32_t)(xi + (k & 1)) * 374761393u + (uint32_t)(yi + (k >> 1)) * 668265263u + seed * 2246822519u;
        h = (h ^ (h >> 13)) * 1274126177u;
        c[k] = ((h ^ (h >> 16)) & 0xFFFF) / 65535.0f;
    }
    return (c[0] * (1 - fx) + c[1] * fx) * (1 - fy) + (c[2] * (1 - fx) + c[3] * fx) * fy;
}

static void tex_smoke(uint8_t* px, uint32_t n)
{
    for (uint32_t y = 0; y < n; y++)
        for (uint32_t x = 0; x < n; x++) {
            float u = (x + 0.5f) / n * 2 - 1, v = (y + 0.5f) / n * 2 - 1;
            float r = sqrtf(u * u + v * v);
            float f = 0, amp = 0.5f, fr = 4;
            for (int o = 0; o < 5; o++) { f += amp * vnoise(u * fr + 7, v * fr + 3, (uint32_t)o); amp *= 0.5f; fr *= 2; }
            float fall = r >= 1 ? 0 : (1 - r) * (1 - r);
            float a = fminf(fmaxf((f * 1.6f - 0.35f) * fall * 2.2f, 0), 1);
            float shade = 0.75f + 0.25f * f;
            uint8_t* p = px + 4 * (y * n + x);
            p[0] = p[1] = p[2] = (uint8_t)(shade * 255);
            p[3] = (uint8_t)(a * 255 + 0.5f);
        }
}

static void tex_spark(uint8_t* px, uint32_t n)
{
    for (uint32_t y = 0; y < n; y++)
        for (uint32_t x = 0; x < n; x++) {
            float u = (x + 0.5f) / n * 2 - 1, v = (y + 0.5f) / n * 2 - 1;
            float r = sqrtf(u * u + v * v);
            float core = expf(-r * r * 18), glow = r >= 1 ? 0 : (1 - r) * (1 - r) * 0.5f;
            float a = fminf(core + glow, 1);
            uint8_t* p = px + 4 * (y * n + x);
            p[0] = p[1] = p[2] = 255;
            p[3] = (uint8_t)(a * 255 + 0.5f);
        }
}

static bool resolve(pt_state* st, const char* rel, char* out, size_t cap)
{
    if (sg_file_exists(rel)) { snprintf(out, cap, "%s", rel); return true; }
    const char* bases[2] = { st->project_dir, sg_game_assets_root(st->game) };
    for (int i = 0; i < 2; i++) {
        if (!bases[i] || !bases[i][0]) continue;
        sg_path_join(out, cap, bases[i], rel);
        if (sg_file_exists(out)) return true;
    }
    return false;
}

/* the sprite array: builtins + every Sprite file, resampled to PT_TEX_SIZE² (CPU, when the set changes) */
static void build_textures(pt_state* st)
{
    if (st->tex_ok) return;
    uint32_t layers = PT_TEX_BUILTIN + st->tex_count;
    uint32_t n = PT_TEX_SIZE;
    size_t layer_bytes = (size_t)n * n * 4;
    uint8_t* px = calloc(layers, layer_bytes);
    if (!px) return;
    tex_soft(px, n);
    tex_smoke(px + layer_bytes, n);
    tex_spark(px + 2 * layer_bytes, n);
    for (uint32_t i = 0; i < st->tex_count; i++) {
        uint8_t* dst = px + (PT_TEX_BUILTIN + i) * layer_bytes;
        char path[1100];
        size_t bytes = 0;
        char* data = resolve(st, st->tex_paths[i], path, sizeof path) ? sg_read_file(path, &bytes) : NULL;
        int w = 0, h = 0, comp = 0;
        stbi_uc* img = data ? stbi_load_from_memory((const stbi_uc*)data, (int)bytes, &w, &h, &comp, 4) : NULL;
        free(data);
        if (!img) {
            sg_log(st->ctx, SG_LOG_WARN, "particles: sprite '%s' not found or unreadable: the soft dot is used", st->tex_paths[i]);
            memcpy(dst, px, layer_bytes);
            continue;
        }
        for (uint32_t y = 0; y < n; y++)
            for (uint32_t x = 0; x < n; x++) {
                /* box filter over the source texels this one covers */
                uint32_t x0 = x * (uint32_t)w / n, x1 = (x + 1) * (uint32_t)w / n, y0 = y * (uint32_t)h / n, y1 = (y + 1) * (uint32_t)h / n;
                if (x1 <= x0) x1 = x0 + 1;
                if (y1 <= y0) y1 = y0 + 1;
                uint32_t acc[4] = { 0 }, cnt = 0;
                for (uint32_t sy = y0; sy < y1 && sy < (uint32_t)h; sy++)
                    for (uint32_t sx = x0; sx < x1 && sx < (uint32_t)w; sx++, cnt++)
                        for (int k = 0; k < 4; k++) acc[k] += img[4 * (sy * (uint32_t)w + sx) + k];
                for (int k = 0; k < 4; k++) dst[4 * (y * n + x) + k] = (uint8_t)(cnt ? acc[k] / cnt : 0);
            }
        stbi_image_free(img);
    }
    if (st->tex.image) { vkDeviceWaitIdle(st->ctx->device); sg_image_destroy(st->ctx, &st->tex); }
    sg_image_desc d = { n, n, 1, 0, layers, VK_FORMAT_R8G8B8A8_SRGB, 0, VK_IMAGE_VIEW_TYPE_2D_ARRAY };
    if (sg_image_create(st->ctx, &d, &st->tex) == SG_OK && sg_immediate_image_upload(st->ctx, &st->tex, px, layer_bytes * layers, true) == SG_OK)
        st->tex_ok = true;
    else
        sg_log(st->ctx, SG_LOG_ERROR, "particles: sprite array: %s", sg_last_error());
    free(px);
}

/* ------------------------------------------------------------------ pipelines */

static sg_result compute(pt_state* st, const uint32_t* words, size_t bytes, const uint32_t* binds, uint32_t nb, uint32_t push, sg_pipeline* out)
{
    sg_binding_layout l[B_COUNT];
    for (uint32_t i = 0; i < nb; i++) {
        uint32_t b = binds[i];
        l[i] = (sg_binding_layout){ b, b == B_FRAME ? SG_BIND_UNIFORM_BUFFER : (b == B_SHADOW || b == B_DEPTH || b == B_TEX) ? SG_BIND_SAMPLED_IMAGE : SG_BIND_STORAGE_BUFFER };
    }
    sg_spirv s = { (uint32_t*)words, bytes };
    return sg_compute_pipeline_create(st->ctx, &s, "main", l, nb, push, out);
}
#define COMPUTE(field, name, push, ...) do { static const uint32_t b_[] = { __VA_ARGS__ }; \
    if (compute(st, particles_spv_##name, sizeof particles_spv_##name, b_, sizeof b_ / 4, push, &st->field)) return sg_fail(SG_ERROR, "particles: pipeline " #name ": %s", sg_last_error()); } while (0)

static sg_result create_pipelines(pt_state* st)
{
    COMPUTE(p_init, init_comp, 4, B_PARTS, B_DEAD, B_COUNTERS);
    COMPUTE(p_emit, emit_comp, 24, B_QUEUE, B_EMITTERS, B_INSTANCES);
    COMPUTE(p_args, args_comp, 0, B_QUEUE, B_COUNTERS);
    COMPUTE(p_spawn, spawn_comp, 24, B_QUEUE, B_PARTS, B_DEAD, B_COUNTERS, B_EMITTERS);
    COMPUTE(p_grid, grid_comp, 24, B_BODIES, B_PHYSCNT, B_GRID);
    COMPUTE(p_sim, sim_comp, 32, B_QUEUE, B_PARTS, B_DEAD, B_COUNTERS, B_EMITTERS, B_BODIES, B_GRID, B_COLDEPTH, B_FRAME);
    COMPUTE(p_flock, flock_comp, 16, B_PARTS, B_EMITTERS, B_FLOCK);
    COMPUTE(p_bin, bin_comp, 16, B_FRAME, B_PARTS, B_EMITTERS, B_KEYS, B_BINS);
    if (st->scan_wg == 1024) { COMPUTE(p_scan, scan_comp, 4, B_BINS, B_COUNTERS); }
    else { COMPUTE(p_scan, scan512_comp, 4, B_BINS, B_COUNTERS); }   /* older Mali: 512-thread workgroups */
    COMPUTE(p_scatter, scatter_comp, 16, B_FRAME, B_LIGHTS, B_SHADOW, B_PARTS, B_EMITTERS, B_KEYS, B_BINS, B_DRAWS);
    COMPUTE(p_depth, depth_comp, 8, B_FRAME, B_DEPTH, B_COLDEPTH);
    sg_binding_layout dl[] = { { B_FRAME, SG_BIND_UNIFORM_BUFFER }, { B_DRAWS, SG_BIND_STORAGE_BUFFER },
                               { B_DEPTH, SG_BIND_SAMPLED_IMAGE }, { B_TEX, SG_BIND_SAMPLED_IMAGE } };
    sg_spirv vs = { (uint32_t*)particles_spv_draw_vert, sizeof particles_spv_draw_vert };
    sg_spirv fs = { (uint32_t*)particles_spv_draw_frag, sizeof particles_spv_draw_frag };
    sg_graphics_desc gd = { .vs = &vs, .vs_entry = "main", .fs = &fs, .fs_entry = "main", .bindings = dl, .binding_count = 4,
                            .color_formats = { SG_SCENE_FORMAT_HDR }, .color_count = 1, .depth_format = VK_FORMAT_UNDEFINED,
                            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
                            .blend_alpha = true, .blend_premultiplied = true };
    if (sg_graphics_pipeline_create(st->ctx, &gd, &st->p_draw)) return sg_fail(SG_ERROR, "particles: draw pipeline: %s", sg_last_error());
    return SG_OK;
}

static void destroy_pipelines(pt_state* st)
{
    sg_pipeline* ps[] = { &st->p_flock, &st->p_init, &st->p_emit, &st->p_args, &st->p_spawn, &st->p_grid, &st->p_sim, &st->p_bin, &st->p_scan,
                          &st->p_scatter, &st->p_depth, &st->p_draw };
    for (size_t i = 0; i < sizeof ps / sizeof ps[0]; i++) if (ps[i]->pipeline) sg_pipeline_destroy(st->ctx, ps[i]);
}

/* ------------------------------------------------------------------ GPU buffers */

static void free_buf(pt_state* st, sg_buffer* b) { if (b->buffer) sg_buffer_destroy(st->ctx, b); memset(b, 0, sizeof *b); }

/* A buffer replaced while a frame is being recorded (the queue growing when the system turns on, the pool growing with
   the scene, the depth copy following the view's size) may already be named by that command buffer: the game's passes
   bind the queue (pt_bind) before the scene's prepare hook runs, and where descriptor sets replace push descriptors
   (macOS) destroying it invalidates the whole recording. So a replaced buffer is kept until the start of the next
   frame (pt_begin_frame) or the module's end. */
static void retire_buf(pt_state* st, sg_buffer* b)
{
    if (!b->buffer) { memset(b, 0, sizeof *b); return; }
    if (st->retired_count == st->retired_cap) {
        uint32_t cap = st->retired_cap ? st->retired_cap * 2 : 8;
        sg_buffer* grown = realloc(st->retired, (size_t)cap * sizeof *grown);
        if (!grown) { memset(b, 0, sizeof *b); return; }   /* leaked rather than destroyed under the recording */
        st->retired = grown;
        st->retired_cap = cap;
    }
    st->retired[st->retired_count++] = *b;
    memset(b, 0, sizeof *b);
}

static void flush_retired(pt_state* st)
{
    if (!st->retired_count) return;
    vkDeviceWaitIdle(st->ctx->device);
    for (uint32_t i = 0; i < st->retired_count; i++) sg_buffer_destroy(st->ctx, &st->retired[i]);
    st->retired_count = 0;
}

static sg_result make(pt_state* st, sg_buffer* b, VkDeviceSize bytes, VkBufferUsageFlags extra)
{
    return sg_buffer_create(st->ctx, bytes < 16 ? 16 : bytes, extra, SG_MEM_GPU, b);
}

/* the request queue + emitter states + entity map (binding 26): small and "off" until the system is active */
static sg_result ensure_queue(pt_state* st, bool full)
{
    uint32_t cap = full ? st->queue_wanted : 0;
    uint32_t words = full ? PQ_HEADER + 2 * 4096 + PQ_STATE_WORDS * PT_EMITTERS_MAX + PQ_REQ_WORDS * cap : PQ_HEADER;
    if (st->queue.buffer && st->q_cap == cap && st->q_words == words) return SG_OK;
    retire_buf(st, &st->queue);
    sg_result r = sg_buffer_create(st->ctx, (VkDeviceSize)words * 4, SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &st->queue);
    if (r) return r;
    st->q_cap = cap;
    st->q_words = words;
    uint32_t head[PQ_HEADER] = { 0 };
    head[1] = cap;
    head[4] = 0;
    head[5] = PQ_HEADER;
    head[6] = PQ_HEADER + 2 * 4096;
    head[7] = head[6] + PQ_STATE_WORDS * PT_EMITTERS_MAX;
    r = sg_immediate_upload(st->ctx, &st->queue, 0, head, sizeof head);
    st->states_pending = true;
    return r;
}

static void free_pool(pt_state* st, bool retire)
{
    sg_buffer* bs[] = { &st->parts, &st->dead, &st->counters, &st->keys, &st->draws, &st->bins };
    for (size_t i = 0; i < sizeof bs / sizeof bs[0]; i++) { if (retire) retire_buf(st, bs[i]); else free_buf(st, bs[i]); }
    st->capacity = 0;
}

static sg_result ensure_pool(pt_state* st)
{
    sg_result r = SG_OK;
    if (!st->emitters.buffer) r |= make(st, &st->emitters, (VkDeviceSize)PT_EMITTERS_MAX * sizeof(pt_emitter), 0);
    if (!st->dummy.buffer) {
        r |= make(st, &st->dummy, 4096, 0);
        if (!r) r = sg_immediate_fill(st->ctx, &st->dummy, 0, 4096, 0);
    }
    if (r) return r;
    if (st->capacity >= st->capacity_wanted && st->parts.buffer) return SG_OK;
    free_pool(st, true);
    uint32_t cap = st->capacity_wanted;
    r = make(st, &st->parts, (VkDeviceSize)cap * PT_PART_BYTES, 0);
    if (!r) r = make(st, &st->dead, (VkDeviceSize)cap * 4, 0);
    if (!r) r = make(st, &st->counters, PT_C_WORDS * 4, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT);
    if (!r) r = make(st, &st->keys, (VkDeviceSize)cap * 8, 0);
    if (!r) r = make(st, &st->draws, (VkDeviceSize)cap * PT_DRAW_BYTES, 0);
    if (!r) r = make(st, &st->bins, (PT_BINS * 2 + 2 * (PT_BINS / 512)) * 4, 0);   /* the block sums of either scan */
    if (r) { free_pool(st, true); return r; }
    st->capacity = cap;
    st->need_init = true;
    sg_log(st->ctx, SG_LOG_INFO, "particles: pool of %u particles (%.1f MB), %u emitter(s)", cap,
           (double)cap * (PT_PART_BYTES + 4 + 8 + PT_DRAW_BYTES) / (1024.0 * 1024.0), st->em_count - 1);
    return SG_OK;
}

static sg_result ensure_extras(pt_state* st, uint32_t w, uint32_t h)
{
    sg_result r = SG_OK;
    if (st->want_phys && !st->grid.buffer) r = make(st, &st->grid, (VkDeviceSize)(PT_GRID_HEADER + 2 * PT_GRID_CELLS + PT_GRID_ENTRIES) * 4, 0);
    if (r) return r;
    if (st->want_depth && w && h) {
        uint32_t cw = w / 2, ch = h / 2;
        if (cw > 1280) { ch = ch * 1280 / cw; cw = 1280; }
        if (cw < 4) cw = 4;
        if (ch < 4) ch = 4;
        if (cw != st->cd_w || ch != st->cd_h || !st->coldepth.buffer) {
            VkDeviceSize need = 64 * 4 + (VkDeviceSize)cw * ch * 4;
            if (!st->coldepth.buffer || st->coldepth.size < need) {
                retire_buf(st, &st->coldepth);
                r = make(st, &st->coldepth, need, 0);
                if (r) return r;
            }
            st->cd_w = cw;
            st->cd_h = ch;
            st->cd_valid = false;
        }
    }
    return SG_OK;
}

/* records the CPU-built tables (emitters, map, emitter states) with vkCmdUpdateBuffer (64 KB per call) */
static void update_buffer(VkCommandBuffer cmd, sg_buffer* b, VkDeviceSize off, const void* data, VkDeviceSize bytes)
{
    const uint8_t* p = data;
    while (bytes) {
        VkDeviceSize n = bytes > 65536 ? 65536 : bytes;
        vkCmdUpdateBuffer(cmd, b->buffer, off, n, p);
        off += n; p += n; bytes -= n;
    }
}

static void upload_tables(pt_state* st, VkCommandBuffer cmd)
{
    if (st->upload_pending && st->emitters.buffer) {
        update_buffer(cmd, &st->emitters, 0, st->em, (VkDeviceSize)st->em_count * sizeof(pt_emitter));
        /* header words 3..8: emitter count, map, active (count / capacity / dropped stay) */
        uint32_t head[6] = { st->em_count, st->map_pairs, PQ_HEADER, PQ_HEADER + 2 * 4096, PQ_HEADER + 2 * 4096 + PQ_STATE_WORDS * PT_EMITTERS_MAX, st->active && st->q_cap ? 1u : 0u };
        if (st->map_pairs > 4096) head[1] = 0;
        vkCmdUpdateBuffer(cmd, st->queue.buffer, 3 * 4, sizeof head, head);
        if (head[1] && st->q_words > PQ_HEADER) update_buffer(cmd, &st->queue, PQ_HEADER * 4, st->map, (VkDeviceSize)st->map_pairs * 8);
        st->upload_pending = false;
    }
    if (st->states_pending && st->q_words > PQ_HEADER) {
        uint32_t* s = calloc((size_t)st->em_count * PQ_STATE_WORDS, 4);
        if (s) {
            for (uint32_t e = 0; e < st->em_count; e++) {
                uint32_t* w = s + e * PQ_STATE_WORDS;
                for (int k = 0; k < 3; k++) w[k] = fbits(st->src[e].pos[k]);
                for (int k = 0; k < 4; k++) w[4 + k] = fbits(st->src[e].rot[k]);
                for (int k = 0; k < 3; k++) w[8 + k] = w[k];
                w[14] = fbits(1.0f);
                w[15] = 0xFFFFFFFFu;
            }
            update_buffer(cmd, &st->queue, (VkDeviceSize)(PQ_HEADER + 2 * 4096) * 4, s, (VkDeviceSize)st->em_count * PQ_STATE_WORDS * 4);
            free(s);
        }
        st->states_pending = false;
        st->first_sim = true;
    }
    sg_cmd_barrier(cmd);
}

/* ------------------------------------------------------------------ profiling (debug: timestamps read back) */

static void prof_begin_frame(pt_state* st, VkCommandBuffer cmd)
{
    if (!st->prof_pool) return;
    st->prof_slot = (st->prof_slot + 1) % 4;
    uint32_t q = st->prof_slot * 8;
    if (st->prof_written[st->prof_slot]) {
        uint64_t t[8];
        if (vkGetQueryPoolResults(st->ctx->device, st->prof_pool, q, 8, sizeof t, t, 8, VK_QUERY_RESULT_64_BIT) == VK_SUCCESS) {
            double ms = st->ctx->props.limits.timestampPeriod / 1e6;
            st->prof_sum[0] += (double)(t[1] - t[0]) * ms;
            st->prof_sum[1] += (double)(t[5] - t[2]) * ms;
            st->prof_sum[2] += (double)(t[7] - t[6]) * ms;
            st->prof_sub[0] += (double)(t[3] - t[2]) * ms;
            st->prof_sub[1] += (double)(t[4] - t[3]) * ms;
            st->prof_sub[2] += (double)(t[5] - t[4]) * ms;
            if (++st->prof_n == 120) {
                sg_log(st->ctx, SG_LOG_INFO, "particles: GPU ms (avg of 120 frames): simulate %.3f, sort+light %.3f (bin %.3f, scan %.3f, scatter %.3f), draw %.3f, total %.3f",
                       st->prof_sum[0] / 120, st->prof_sum[1] / 120, st->prof_sub[0] / 120, st->prof_sub[1] / 120, st->prof_sub[2] / 120, st->prof_sum[2] / 120, (st->prof_sum[0] + st->prof_sum[1] + st->prof_sum[2]) / 120);
                st->prof_sub[0] = st->prof_sub[1] = st->prof_sub[2] = 0;
                st->prof_sum[0] = st->prof_sum[1] = st->prof_sum[2] = 0;
                st->prof_n = 0;
            }
        }
    }
    vkCmdResetQueryPool(cmd, st->prof_pool, q, 8);
    st->prof_written[st->prof_slot] = true;
}
static void prof_mark(pt_state* st, VkCommandBuffer cmd, uint32_t k)
{
    if (st->prof_pool) vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, st->prof_pool, st->prof_slot * 8 + k);
}

/* ------------------------------------------------------------------ per frame / per render */

static uint32_t pool_binds(pt_state* st, sg_bind* b)
{
    uint32_t n = 0;
    b[n++] = (sg_bind){ .binding = B_QUEUE, .buffer = &st->queue };
    b[n++] = (sg_bind){ .binding = B_PARTS, .buffer = &st->parts };
    b[n++] = (sg_bind){ .binding = B_DEAD, .buffer = &st->dead };
    b[n++] = (sg_bind){ .binding = B_COUNTERS, .buffer = &st->counters };
    b[n++] = (sg_bind){ .binding = B_EMITTERS, .buffer = &st->emitters };
    b[n++] = (sg_bind){ .binding = B_KEYS, .buffer = &st->keys };
    b[n++] = (sg_bind){ .binding = B_DRAWS, .buffer = &st->draws };
    b[n++] = (sg_bind){ .binding = B_BINS, .buffer = &st->bins };
    /* an unused writable slot gets its own quarter of the dummy: WebGPU rejects two writable bindings of one range */
    b[n++] = st->grid.buffer ? (sg_bind){ .binding = B_GRID, .buffer = &st->grid } : (sg_bind){ .binding = B_GRID, .buffer = &st->dummy, .offset = 0, .range = 1024 };
    b[n++] = st->coldepth.buffer ? (sg_bind){ .binding = B_COLDEPTH, .buffer = &st->coldepth } : (sg_bind){ .binding = B_COLDEPTH, .buffer = &st->dummy, .offset = 1024, .range = 1024 };
    return n;
}

static void simulate(pt_state* st, VkCommandBuffer cmd, float dt, const sg_scene_hook_info* info)
{
    sg_scene* scene = sg_scene_module_get(st->game);
    sg_scene_gpu sgpu;
    sg_scene_get_gpu(scene, &sgpu);
    sg_bind b[B_COUNT + 4];
    uint32_t n = pool_binds(st, b);
    b[n++] = (sg_bind){ .binding = B_INSTANCES, .buffer = sgpu.instances };
    sg_physics* phys = st->want_phys ? sg_physics_module_get(st->game) : NULL;
    sg_bind pb[8];
    bool grid = false;
    uint32_t body_cap = 0;
    if (phys && st->grid.buffer && sg_physics_gameplay_binds(phys, 0, pb) >= 2 && pb[0].buffer && pb[1].buffer && pb[0].buffer->buffer) {
        b[n++] = (sg_bind){ .binding = B_BODIES, .buffer = pb[0].buffer };
        b[n++] = (sg_bind){ .binding = B_PHYSCNT, .buffer = pb[1].buffer };
        body_cap = (uint32_t)(pb[0].buffer->size / 256);
        grid = body_cap > 0;
    } else {
        b[n++] = (sg_bind){ .binding = B_BODIES, .buffer = &st->dummy, .offset = 2048, .range = 1024 };
        b[n++] = (sg_bind){ .binding = B_PHYSCNT, .buffer = &st->dummy, .offset = 3072, .range = 1024 };
    }
    st->seed = st->seed * 1664525u + 1013904223u;
    struct { float dt, time; uint32_t emitters, instances, first, seed; } ep = { dt, (float)st->sim_time, st->em_count, sgpu.instance_capacity, st->first_sim ? 1u : 0u, st->seed };
    sg_cmd_dispatch(cmd, &st->p_emit, b, n, &ep, sizeof ep, (st->em_count + 63) / 64, 1, 1);
    sg_cmd_barrier(cmd);
    sg_cmd_dispatch(cmd, &st->p_args, b, n, NULL, 0, 1, 1, 1);
    sg_cmd_barrier(cmd);
    sg_cmd_dispatch_indirect(cmd, &st->p_spawn, b, n, &ep, sizeof ep, &st->counters, PT_C_SPAWN_ARGS * 4);
    sg_cmd_barrier(cmd);
    vkCmdFillBuffer(cmd, st->queue.buffer, 0, 4, 0);       /* the requests are spawned: the queue starts over */
    vkCmdFillBuffer(cmd, st->queue.buffer, 9 * 4, 4, 0);   /* and its largest count */
    if (grid) {
        struct { uint32_t mode, cells, entry_cap; float cell; uint32_t body_cap, hwm; } gp = { 0, PT_GRID_CELLS, PT_GRID_ENTRIES, 1.0f, body_cap, 40 };
        sg_cmd_dispatch(cmd, &st->p_grid, b, n, &gp, sizeof gp, PT_GRID_CELLS / 256, 1, 1);
        sg_cmd_barrier(cmd);
        gp.mode = 1;
        sg_cmd_dispatch(cmd, &st->p_grid, b, n, &gp, sizeof gp, (body_cap + 255) / 256, 1, 1);
        sg_cmd_barrier(cmd);
        gp.mode = 2;
        sg_cmd_dispatch(cmd, &st->p_grid, b, n, &gp, sizeof gp, 1, 1, 1);
        sg_cmd_barrier(cmd);
        gp.mode = 3;
        sg_cmd_dispatch(cmd, &st->p_grid, b, n, &gp, sizeof gp, (body_cap + 255) / 256, 1, 1);
    }
    sg_cmd_barrier(cmd);
    /* the flock grid (emitters with Neighbours), then the components' OnParticle hooks (they steer before integration) */
    bool flock = st->want_flock && st->flock.buffer;
    if (flock) {
        vkCmdFillBuffer(cmd, st->flock.buffer, 0, VK_WHOLE_SIZE, 0);
        sg_cmd_barrier(cmd);
        struct { uint32_t capacity, emitters; float cell; uint32_t cells; } fp = { st->capacity, st->em_count, st->flock_cell, PT_FLOCK_CELLS };
        sg_bind fb = { .binding = B_FLOCK, .buffer = &st->flock };
        b[n] = fb;
        sg_cmd_dispatch(cmd, &st->p_flock, b, n + 1, &fp, sizeof fp, (st->capacity + 255) / 256, 1, 1);
        sg_cmd_barrier(cmd);
    }
    if (st->hooks) {
        struct { uint64_t parts, emitters, flock; uint32_t capacity, emitters_n; float dt, cell; uint32_t cells, pad; } hp = {
            st->parts.address, st->emitters.address, flock ? st->flock.address : 0, st->capacity, st->em_count, dt,
            flock ? st->flock_cell : 1.0f, flock ? PT_FLOCK_CELLS : 0u, 0 };
        _Static_assert(sizeof hp == COMP_PARTICLE_PUSH_BYTES, "sgpu_particle_hook.glsl SgParticleHookPush");
        sg_components_particle_hooks(st->game, cmd, info->width, info->height, &hp, (st->capacity + 255) / 256);
        sg_cmd_barrier(cmd);
    }
    b[n++] = (sg_bind){ .binding = B_FRAME, .buffer = info->frame };
    struct { float dt, time; uint32_t capacity, flags, cells; float cell; uint32_t entry_cap, emitters; } sp = {
        dt, (float)st->sim_time, st->capacity, (grid ? 1u : 0u) | (st->cd_valid && st->want_depth ? 2u : 0u), PT_GRID_CELLS, 1.0f, PT_GRID_ENTRIES, st->em_count };
    sg_cmd_dispatch(cmd, &st->p_sim, b, n, &sp, sizeof sp, (st->capacity + 255) / 256, 1, 1);
    sg_cmd_barrier(cmd);
    st->first_sim = false;
}

static void hook_prepare(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    pt_state* st = user;
    st->drawable = false;
    sg_scene* scene = sg_scene_module_get(st->game);
    if (!scene) return;
    uint32_t gen = sg_scene_generation(scene);
    if (!st->built_once || gen != st->scene_gen) {
        st->scene_gen = gen;
        st->built_once = true;
        build_emitters(st, scene);
    }
    if (!st->active || st->pipes_failed) {
        if (st->upload_pending && st->queue.buffer) {
            uint32_t off = 0;
            vkCmdUpdateBuffer(cmd, st->queue.buffer, 8 * 4, 4, &off);   /* ACTIVE = 0 */
            st->upload_pending = false;
        }
        return;
    }
    if (!st->pipes_ok) {
        if (create_pipelines(st)) {
            sg_log(st->ctx, SG_LOG_ERROR, "%s", sg_last_error());
            st->pipes_failed = true;
            return;
        }
        st->pipes_ok = true;
    }
    if (ensure_queue(st, true) || ensure_pool(st) || ensure_extras(st, info->width, info->height)) {
        sg_log(st->ctx, SG_LOG_ERROR, "particles: out of GPU memory: %s", sg_last_error());
        st->active = false;
        return;
    }
    if (st->want_flock && !st->flock.buffer && make(st, &st->flock, (VkDeviceSize)PT_FLOCK_CELLS * 32, 0)) st->want_flock = false;
    st->hooks = sg_components_has_particle_hooks(st->game);
    build_textures(st);
    if (!st->tex_ok) return;
    upload_tables(st, cmd);
    if (st->need_init) {
        uint32_t cap = st->capacity;
        sg_bind b[B_COUNT];
        uint32_t n = pool_binds(st, b);
        sg_cmd_dispatch(cmd, &st->p_init, b, n, &cap, 4, (cap + 255) / 256, 1, 1);
        sg_cmd_barrier(cmd);
        st->need_init = false;
    }
    /* simulate once per frame: the game's clock while playing, the wall clock in the editor's edit mode */
    float dt = -1;
    if (!sg_game_is_editing(st->game)) {
        sg_game_stats gs = { .size = sizeof gs };
        sg_game_get_stats(st->game, &gs);
        if (gs.frame != st->last_frame || st->first_sim) {
            dt = st->first_sim ? 0.0f : (float)(gs.time - st->last_time);
            st->last_frame = gs.frame;
            st->last_time = gs.time;
        }
    } else {
        double now = sg_time_seconds();
        if (st->first_sim || now - st->last_wall >= 0.004) {
            dt = st->first_sim ? 0.0f : (float)(now - st->last_wall);
            st->last_wall = now;
        }
    }
    if (dt >= 0 && !(st->skip & 1)) {
        if (dt > 0.1f) dt = 0.1f;
        st->sim_time += dt;
        prof_begin_frame(st, cmd);
        prof_mark(st, cmd, 0);
        simulate(st, cmd, dt, info);
        prof_mark(st, cmd, 1);
    }
    st->drawable = true;
}

static void hook_prepare_lit(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    pt_state* st = user;
    if (!st->drawable || (st->skip & 2)) return;
    sg_scene* scene = sg_scene_module_get(st->game);
    sg_scene_gpu sgpu;
    sg_scene_get_gpu(scene, &sgpu);
    sg_scene_draw_data dd;
    sg_scene_get_draw_data(scene, &dd);
    sg_bind b[B_COUNT + 4];
    uint32_t n = pool_binds(st, b);
    b[n++] = (sg_bind){ .binding = B_FRAME, .buffer = info->frame };
    b[n++] = (sg_bind){ .binding = B_LIGHTS, .buffer = sgpu.lights };
    b[n++] = (sg_bind){ .binding = B_SHADOW, .image = dd.shadow, .sampler = dd.shadow_sampler };
    prof_mark(st, cmd, 2);
    vkCmdFillBuffer(cmd, st->bins.buffer, 0, PT_BINS * 4, 0);
    sg_cmd_barrier(cmd);
    struct { uint32_t capacity, emitters; float log_near, log_scale; } bp = { st->capacity, st->em_count, PT_LOG_NEAR, (float)PT_BINS / (PT_LOG_FAR - PT_LOG_NEAR) };
    sg_cmd_dispatch(cmd, &st->p_bin, b, n, &bp, sizeof bp, (st->capacity + 255) / 256, 1, 1);
    sg_cmd_barrier(cmd);
    prof_mark(st, cmd, 3);
    for (uint32_t mode = 0; mode < 3; mode++) {
        sg_cmd_dispatch(cmd, &st->p_scan, b, n, &mode, 4, mode == 1 ? 1 : PT_BINS / st->scan_wg, 1, 1);
        sg_cmd_barrier(cmd);
    }
    prof_mark(st, cmd, 4);
    sg_cmd_dispatch(cmd, &st->p_scatter, b, n, &bp, sizeof bp, (st->capacity + 255) / 256, 1, 1);
    sg_cmd_barrier(cmd);
    prof_mark(st, cmd, 5);
}

static void hook_post(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    pt_state* st = user;
    if (!st->drawable || (st->skip & 4)) return;
    VkSampler nearest = sg_sampler_get(st->ctx, &(sg_sampler_desc){ VK_FILTER_NEAREST, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
    VkSampler linear = sg_sampler_get(st->ctx, &(sg_sampler_desc){ VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_LINEAR, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, true });
    sg_bind b[B_COUNT + 4];
    uint32_t n = pool_binds(st, b);
    b[n++] = (sg_bind){ .binding = B_FRAME, .buffer = info->frame };
    b[n++] = (sg_bind){ .binding = B_DEPTH, .image = info->depth, .sampler = nearest };
    b[n++] = (sg_bind){ .binding = B_TEX, .image = &st->tex, .sampler = linear };
    prof_mark(st, cmd, 6);
    sg_cmd_image_barrier(cmd, info->hdr, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
    VkRenderingAttachmentInfo att = { .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = info->hdr->view,
                                      .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
                                      .loadOp = VK_ATTACHMENT_LOAD_OP_LOAD, .storeOp = VK_ATTACHMENT_STORE_OP_STORE };
    VkRect2D sc = { { 0, 0 }, { info->width, info->height } };
    VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = sc, .layerCount = 1, .colorAttachmentCount = 1, .pColorAttachments = &att };
    vkCmdBeginRendering(cmd, &ri);
    VkViewport vp = { 0, 0, (float)info->width, (float)info->height, 0, 1 };
    vkCmdSetViewport(cmd, 0, 1, &vp);
    vkCmdSetScissor(cmd, 0, 1, &sc);
    sg_cmd_bind(cmd, &st->p_draw, b, n, NULL, 0);
    vkCmdDrawIndirect(cmd, st->counters.buffer, PT_C_DRAW_ARGS * 4, 1, 16);
    vkCmdEndRendering(cmd);
    sg_cmd_image_barrier(cmd, info->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    prof_mark(st, cmd, 7);
    /* a main render: its camera and depth for the next frame's depth collisions */
    if (st->want_depth && st->coldepth.buffer && !(info->flags & SG_SCENE_RENDER_VIEW)) {
        sg_cmd_barrier(cmd);
        struct { uint32_t w, h; } dp = { st->cd_w, st->cd_h };
        sg_cmd_dispatch(cmd, &st->p_depth, b, n, &dp, sizeof dp, (st->cd_w + 7) / 8, (st->cd_h + 7) / 8, 1);
        st->cd_valid = true;
    }
}

/* ------------------------------------------------------------------ module */

static const cJSON* scene_entry(const cJSON* project)
{
    const cJSON* sg = cJSON_GetObjectItemCaseSensitive(project, "sgpu");
    const cJSON* sc = sg ? cJSON_GetObjectItemCaseSensitive(sg, "scene") : NULL;
    return (cJSON_IsString(sc) && sc->valuestring[0]) || cJSON_IsObject(sc) ? sc : NULL;
}

static char* pt_glsl(const cJSON* project)
{
    if (!scene_entry(project)) return NULL;
    return sg_strdup("#include \"particles/sgpu_particles.glsl\"\n");
}

static uint32_t pt_layout(const cJSON* project, sg_binding_layout* out, uint32_t max)
{
    if (!scene_entry(project) || max < 1) return 0;
    out[0] = (sg_binding_layout){ SG_PARTICLES_BINDING, SG_BIND_STORAGE_BUFFER };
    return 1;
}

static void pt_destroy(sg_game* game, void* state);

static sg_result pt_create(sg_game* game, const cJSON* project, void** state)
{
    *state = NULL;
    sg_scene* scene = sg_scene_module_get(game);
    if (!scene || !scene_entry(project)) return SG_OK;
    pt_state* st = calloc(1, sizeof *st);
    if (!st) return sg_fail(SG_ERROR, "out of memory");
    st->game = game;
    st->ctx = sg_game_context(game);
    /* pt_scan's workgroup: 1024 threads, 512 where the device's workgroups are smaller (older Mali; SGPU_WG_512=1 tests it) */
    {
        const char* e = getenv("SGPU_WG_512");
        st->scan_wg = st->ctx->props.limits.maxComputeWorkGroupInvocations >= 1024 && !(e && e[0] == '1') ? 1024u : 512u;
    }
    snprintf(st->project_dir, sizeof st->project_dir, "%s", sg_game_project_dir(game));
    {
        /* the components folder (sgpu.components, default Code/) and the passes' files next to project.json; only the
           top level of the project folder itself (the editor's scene-only games have no project folder of their own) */
        const cJSON* sgj = cJSON_GetObjectItemCaseSensitive(project, "sgpu");
        const cJSON* cd = sgj ? cJSON_GetObjectItemCaseSensitive(sgj, "components") : NULL;
        char code[1100];
        snprintf(code, sizeof code, "%s/%s", st->project_dir, cJSON_IsString(cd) ? cd->valuestring : "Code");
        st->uses_code = st->project_dir[0] && (scan_code(code, 0) || scan_code(st->project_dir, 6));
    }
    st->first_sim = true;
    st->seed = 0x2545F491u;
    st->queue_wanted = 8192;
    const char* skip = getenv("SGPU_PARTICLES_SKIP");
    st->skip = skip ? (uint32_t)atoi(skip) : 0;
    const char* prof = getenv("SGPU_PARTICLES_PROFILE");
    if (prof && prof[0] == '1') {
        VkQueryPoolCreateInfo qi = { .sType = VK_STRUCTURE_TYPE_QUERY_POOL_CREATE_INFO, .queryType = VK_QUERY_TYPE_TIMESTAMP, .queryCount = 32 };
        if (vkCreateQueryPool(st->ctx->device, &qi, NULL, &st->prof_pool) != VK_SUCCESS) st->prof_pool = VK_NULL_HANDLE;
    }
    sg_result r = ensure_queue(st, false);
    if (r) { free(st); return r; }
    sg_scene_hook h = { .prepare = hook_prepare, .prepare_lit = hook_prepare_lit, .post_late = hook_post, .user = st };
    st->hooked = sg_scene_add_hook(scene, &h) == SG_OK;
    if (!st->hooked) sg_log(st->ctx, SG_LOG_WARN, "particles: no free scene render hook: %s", sg_last_error());
    *state = st;
    return SG_OK;
}

static void pt_destroy(sg_game* game, void* state)
{
    pt_state* st = state;
    if (!st) return;
    vkDeviceWaitIdle(st->ctx->device);
    sg_scene* scene = sg_scene_module_get(game);
    if (scene && st->hooked) sg_scene_remove_hook(scene, st);
    destroy_pipelines(st);
    flush_retired(st);
    free(st->retired);
    free_pool(st, false);
    free_buf(st, &st->queue);
    free_buf(st, &st->emitters);
    free_buf(st, &st->grid);
    free_buf(st, &st->coldepth);
    free_buf(st, &st->flock);
    free_buf(st, &st->dummy);
    if (st->tex.image) sg_image_destroy(st->ctx, &st->tex);
    if (st->prof_pool) vkDestroyQueryPool(st->ctx->device, st->prof_pool, NULL);
    free(st->em);
    free(st->src);
    free(st->map);
    free(st);
}

/* sg_game_reset: the pool empties and every emitter starts over */
static void pt_reset(sg_game* game, void* state, VkCommandBuffer cmd)
{
    pt_state* st = state;
    if (!st) return;
    st->need_init = st->capacity > 0;
    st->states_pending = true;
    st->sim_time = 0;
    st->cd_valid = false;
}

/* the start of a frame: nothing recorded so far names the buffers replaced during earlier frames */
static void pt_begin_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    pt_state* st = state;
    if (st) flush_retired(st);
}

static uint32_t pt_bind(sg_game* game, void* state, sg_bind* out, uint32_t max)
{
    pt_state* st = state;
    if (!st || !st->queue.buffer || max < 1) return 0;
    out[0] = (sg_bind){ .binding = SG_PARTICLES_BINDING, .buffer = &st->queue };
    return 1;
}

static const sg_module particles_module = {
    .name = "particles", .order = 22,
    .glsl = pt_glsl, .layout = pt_layout,
    .create = pt_create, .destroy = pt_destroy, .reset = pt_reset, .bind = pt_bind, .begin_frame = pt_begin_frame,
};
SG_MODULE_REGISTER(particles_module)

/* ------------------------------------------------------------------ exported API */

SG_API sg_result sg_particles_schema_json(char** out_json)
{
    if (!out_json) return sg_fail(SG_ERROR_INVALID_ARG, "sg_particles_schema_json: null argument");
    *out_json = NULL;
    const comp_file* d = emitter_decl();
    if (!d) return sg_fail(SG_ERROR, "sg_particles_schema_json: the built-in declaration doesn't parse");
    cJSON* o = comp_schema(d);
    cJSON_AddBoolToObject(o, "isComponent", true);
    cJSON_AddBoolToObject(o, "builtin", true);
    cJSON_AddStringToObject(o, "diagnostics", "");
    cJSON_AddBoolToObject(o, "ok", true);
    *out_json = cJSON_Print(o);
    cJSON_Delete(o);
    return SG_OK;
}

SG_API sg_result sg_game_particle_stats(sg_game* game, sg_particle_stats* out)
{
    uint32_t bytes = sg_abi_out_bytes(out, sizeof *out, "sg_game_particle_stats");
    if (!bytes || !game) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_particle_stats: bad arguments");
    sg_particle_stats s = { .size = out->size };
    pt_state* st = sg_game_module_state(game, "particles");
    if (st) {
        s.active = st->active ? 1 : 0;
        s.capacity = st->capacity;
        s.emitters = st->em_count ? st->em_count - 1 : 0;
        if (st->counters.buffer) {
            uint32_t c[PT_C_WORDS] = { 0 };
            vkDeviceWaitIdle(st->ctx->device);
            if (sg_immediate_download(st->ctx, &st->counters, 0, c, sizeof c) == SG_OK) {
                s.alive = st->capacity > c[PT_C_DEAD] ? st->capacity - c[PT_C_DEAD] : 0;
                s.drawn = c[PT_C_DRAWN];
                s.spawned = c[PT_C_SPAWNED];
                s.starved = c[PT_C_STARVED];
                s.collisions = c[PT_C_COLLISIONS];
            }
            uint32_t q[3] = { 0 };
            if (st->queue.buffer && sg_immediate_download(st->ctx, &st->queue, 0, q, sizeof q) == SG_OK) s.requests_dropped = q[2];
        }
    }
    memcpy(out, &s, bytes);
    return SG_OK;
}
