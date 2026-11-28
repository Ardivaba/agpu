/*
 * physics_ragdoll.c — ragdoll descriptions and registration (CPU, one-off), and the per-tick / per-frame recording
 * of the GPU ragdoll kernels (shaders/physics/physics_ragdoll.hlsli). No per-frame CPU work beyond a 80-byte header
 * update with the scene's current buffer addresses.
 *
 * Sources of a description, per skinned scene entity (highest first):
 *   1. sg_game_ragdoll_describe(entity, desc)            → an override for that entity's skeleton
 *   2. entity "ragdoll": { inline } | "<key>" (scene "ragdolls"[key]) | false (no ragdoll)
 *   3. scene "ragdolls"[<the entity's mesh name>]
 *   4. generated from the skeleton's bind pose (rg_generate)
 * A description compiles against a skeleton into GPU records: per part the skeleton joint, the body shape (via the
 * module's shape converter: sphere/capsule/box/hull/compound), mass, damping and the joint→body offset; per joint
 * the local anchors/frames in both bodies and the limits; per skeleton joint the part it maps to.
 *
 * Scene JSON (a description; angles in degrees, "space": "sgpu" (default) or "sbox"):
 *   { "space": "sbox", "selfCollision": false, "mass": 0,
 *     "parts": [ { "bone": "pelvis", "position": [x,y,z], "rotation": [x,y,z,w],      (model-space bind frame)
 *                  "mass": 0, "linearDamping": 0, "angularDamping": 0, "friction": 0,   (0 = defaults)
 *                  "shapes": [ { "shape": "capsule", "radius": r, "start": [..], "end": [..] }   (in the part frame)
 *                            | { "shape": "sphere", "radius": r, "center": [..] }
 *                            | { "shape": "box", "size": [..], "center": [..], "rotation": [..] }
 *                            | { "shape": "hull", "points": [x,y,z, ...] } ] } ],
 *     "joints": [ { "type": "ball"|"cone"|"hinge"|"fixed", "parent": <part index or bone>, "child": <part index or bone>,
 *                   "frame1": { "position": [..], "rotation": [..] }, "frame2": {...},   (in parent / child part)
 *                   "swing": 45, "twistMin": -30, "twistMax": 30, "swingLimit": true, "twistLimit": true,
 *                   "swingY": 45, "swingZ": 20,        (ball / cone: an elliptical cone, half angles about the frame's Y and Z)
 *                   "min": 0, "max": 120,              (hinge: the range about the frame's Z; same as twistMin / twistMax)
 *                   "friction": 4,                     (N m the joint resists rotation with)
 *                   "driveFrequency": 0, "driveDamping": 1, "driveMaxTorque": 0 } ],   (drive toward the animated pose)
 *     "noCollide": [ [partA, partB], ... ] }           (with selfCollision: pairs that still never collide; index or bone)
 * Limits are angles of frame2 relative to frame1: the pose where the two frames coincide is the joint's zero. With
 * selfCollision, jointed parts and parts whose shapes overlap in the bind pose never collide.
 * Entities: "ragdoll" as above, "ragdollActive": true = go limp when play starts.
 *
 * The pool: physics was created with ragdoll_blocks x ragdoll_block_size spare body/joint slots; a starting ragdoll
 * takes a free block on the GPU, so ragdolls cost nothing while animated.
 */
#include "physics.h"
#include "physics_internal.h"
#include "scene/scene.h"
#include "core/core.h"
#include "cJSON.h"

#include <ctype.h>
#include <stddef.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define RG_DEF_LIN_DAMP   0.05f
#define RG_DEF_ANG_DAMP   0.2f
#define RG_DEF_FRICTION   0.6f
#define RG_DENSITY        985.0f
#define SBOX_M            0.0254f
#define DEG               0.017453292519943295f
#define RG_GENERATED      0x80000000u   /* rg_src.flags: from the generator (masses get a ratio clamp) */

/* ------------------------------------------------------------------ source descriptions (deep copies) */
typedef struct rg_part_src {
    char             bone[128];
    float            pos[3], rot[4];
    sg_physics_child* shapes;      /* hull points deep-copied (hull_points owned) */
    uint32_t         shape_count;
    float            mass, lin, ang, fric;
} rg_part_src;

typedef struct rg_joint_src {
    uint32_t type, a, b, flags;
    float    fa_p[3], fa_q[4], fb_p[3], fb_q[4];
    float    swing, tmin, tmax;   /* degrees */
    float    swing_z, friction, drive_hz, drive_zeta, drive_max;
} rg_joint_src;

typedef struct rg_src {
    uint32_t     space, flags;
    float        total_mass;
    rg_part_src* parts;  uint32_t part_count;
    rg_joint_src* joints; uint32_t joint_count;
    uint32_t*    no_collide; uint32_t no_collide_count;   /* pairs of part indices */
    uint64_t     hash;
} rg_src;

/* compiled description (GPU records) */
typedef struct rg_desc {
    uint64_t  key;           /* hash(source, skeleton, block size) */
    uint32_t  skeleton, flags;
    uint32_t  part_count, joint_count, map_count;
    uint32_t* parts;         /* part_count * RGP_WORDS4 * 4 words */
    uint32_t* joints;        /* joint_count * RGJ_WORDS4 * 4 words */
    uint32_t* map;           /* map_count (skeleton joints) */
} rg_desc;

typedef struct rg_override { uint32_t skeleton; rg_src src; } rg_override;

struct sgp_ragdolls {
    sg_context* ctx;
    rg_desc*    descs;     uint32_t desc_count, desc_cap;
    rg_override* ovr;      uint32_t ovr_count, ovr_cap;
    uint32_t*   slot_desc; uint32_t slot_cap;     /* CPU mirror: desc per scene slot (SGP_NONE = none) */
    sg_buffer   asset, slots;
    bool        has_asset, has_slots;
    uint32_t    block_size;
    uint32_t    seen_entities, seen_capacity, seen_skeletons;   /* registration inputs (lazy rebuild) */
    const void* seen_root;
    uint32_t*   autostart; uint32_t autostart_count;   /* entities with "ragdollActive": true */
};

/* ------------------------------------------------------------------ math */
static void q_mul(const float a[4], const float b[4], float o[4])
{
    float r[4];
    r[0] = a[3] * b[0] + b[3] * a[0] + (a[1] * b[2] - a[2] * b[1]);
    r[1] = a[3] * b[1] + b[3] * a[1] + (a[2] * b[0] - a[0] * b[2]);
    r[2] = a[3] * b[2] + b[3] * a[2] + (a[0] * b[1] - a[1] * b[0]);
    r[3] = a[3] * b[3] - (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
    memcpy(o, r, 16);
}
static void q_conj(const float q[4], float o[4]) { o[0] = -q[0]; o[1] = -q[1]; o[2] = -q[2]; o[3] = q[3]; }
static void q_norm(const float q[4], float o[4])
{
    float l = sqrtf(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    if (l < 1e-12f) { o[0] = o[1] = o[2] = 0; o[3] = 1; return; }
    for (int i = 0; i < 4; i++) o[i] = q[i] / l;
}
static void q_rot(const float q[4], const float v[3], float o[3])
{
    float t[3] = { 2 * (q[1] * v[2] - q[2] * v[1]), 2 * (q[2] * v[0] - q[0] * v[2]), 2 * (q[0] * v[1] - q[1] * v[0]) };
    float r[3] = { v[0] + q[3] * t[0] + (q[1] * t[2] - q[2] * t[1]), v[1] + q[3] * t[1] + (q[2] * t[0] - q[0] * t[2]),
                   v[2] + q[3] * t[2] + (q[0] * t[1] - q[1] * t[0]) };
    memcpy(o, r, 12);
}
static void q_invrot(const float q[4], const float v[3], float o[3]) { float c[4]; q_conj(q, c); q_rot(c, v, o); }
static float v_len(const float v[3]) { return sqrtf(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

/* rotation taking +X to unit d */
static void q_from_x(const float d[3], float q[4])
{
    float c = d[0];
    if (c > 0.99999f) { q[0] = q[1] = q[2] = 0; q[3] = 1; return; }
    if (c < -0.99999f) { q[0] = 0; q[1] = 1; q[2] = 0; q[3] = 0; return; }
    float ax[3] = { 0, -d[2], d[1] };   /* x × d */
    float s = sqrtf((1 + c) * 2);
    q[0] = ax[0] / s; q[1] = ax[1] / s; q[2] = ax[2] / s; q[3] = s * 0.5f;
    q_norm(q, q);
}

/* quaternion of the orthonormalised columns of a column-major 4x4 (matches RgQuatFromCols) */
static void m_rigid(const float m[16], float t[3], float q[4])
{
    float x[3] = { m[0], m[1], m[2] }, y[3] = { m[4], m[5], m[6] }, z[3] = { m[8], m[9], m[10] };
    float lx = v_len(x), ly = v_len(y), lz = v_len(z);
    for (int i = 0; i < 3; i++) { x[i] /= lx > 1e-12f ? lx : 1; y[i] /= ly > 1e-12f ? ly : 1; z[i] /= lz > 1e-12f ? lz : 1; }
    float tr = x[0] + y[1] + z[2], s;
    if (tr > 0) { s = sqrtf(tr + 1) * 2; q[0] = (y[2] - z[1]) / s; q[1] = (z[0] - x[2]) / s; q[2] = (x[1] - y[0]) / s; q[3] = 0.25f * s; }
    else if (x[0] > y[1] && x[0] > z[2]) { s = sqrtf(1 + x[0] - y[1] - z[2]) * 2; q[0] = 0.25f * s; q[1] = (y[0] + x[1]) / s; q[2] = (z[0] + x[2]) / s; q[3] = (y[2] - z[1]) / s; }
    else if (y[1] > z[2]) { s = sqrtf(1 + y[1] - x[0] - z[2]) * 2; q[0] = (y[0] + x[1]) / s; q[1] = 0.25f * s; q[2] = (z[1] + y[2]) / s; q[3] = (z[0] - x[2]) / s; }
    else { s = sqrtf(1 + z[2] - x[0] - y[1]) * 2; q[0] = (z[0] + x[2]) / s; q[1] = (z[1] + y[2]) / s; q[2] = 0.25f * s; q[3] = (x[1] - y[0]) / s; }
    q_norm(q, q);
    t[0] = m[12]; t[1] = m[13]; t[2] = m[14];
}

static bool m_inverse(const float m[16], float o[16])
{
    float inv[16];
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
    float det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    if (fabsf(det) < 1e-30f) return false;
    for (int i = 0; i < 16; i++) o[i] = inv[i] / det;
    return true;
}

/* s&box space → physics space (as physics_module.c) */
static void cv_p(uint32_t space, const float in[3], float o[3])
{
    if (space == SG_PHYSICS_SPACE_SBOX) { float t[3] = { -in[1] * SBOX_M, in[2] * SBOX_M, -in[0] * SBOX_M }; memcpy(o, t, 12); }
    else memcpy(o, in, 12);
}
static void cv_q(uint32_t space, const float in[4], float o[4])
{
    float q[4] = { in[0], in[1], in[2], in[3] };
    if (q[0] == 0 && q[1] == 0 && q[2] == 0 && q[3] == 0) q[3] = 1;
    if (space == SG_PHYSICS_SPACE_SBOX) { float t[4] = { -q[1], q[2], -q[0], q[3] }; memcpy(q, t, 16); }
    q_norm(q, o);
}

/* ------------------------------------------------------------------ source helpers */
static void src_free(rg_src* s)
{
    if (!s) return;
    for (uint32_t i = 0; i < s->part_count; i++) {
        for (uint32_t k = 0; k < s->parts[i].shape_count; k++) free((void*)s->parts[i].shapes[k].hull_points);
        free(s->parts[i].shapes);
    }
    free(s->parts);
    free(s->joints);
    free(s->no_collide);
    memset(s, 0, sizeof *s);
}

static void src_hash(rg_src* s)
{
    uint64_t h = sg_hash64(&s->space, 4, 0x5241474Full);
    h = sg_hash64(&s->flags, 4, h);
    h = sg_hash64(&s->total_mass, 4, h);
    for (uint32_t i = 0; i < s->part_count; i++) {
        const rg_part_src* p = &s->parts[i];
        h = sg_hash64(p->bone, strlen(p->bone), h);
        h = sg_hash64(p->pos, 28, h);
        h = sg_hash64(&p->mass, 16, h);
        for (uint32_t k = 0; k < p->shape_count; k++) {
            const sg_physics_child* c = &p->shapes[k];
            h = sg_hash64(&c->shape, 4, h);
            h = sg_hash64(c->center, 4 * (3 + 4 + 3 + 6), h);
            if (c->hull_points) h = sg_hash64(c->hull_points, (size_t)c->hull_point_count * 12, h);
        }
    }
    if (s->joint_count) h = sg_hash64(s->joints, (size_t)s->joint_count * sizeof *s->joints, h);
    if (s->no_collide_count) h = sg_hash64(s->no_collide, (size_t)s->no_collide_count * 8, h);
    s->hash = h ? h : 1;
}

/* deep copy of a caller's shape list (ABI-widened), hull points packed to stride 3 */
static sg_result copy_shapes(const sg_physics_child* in, uint32_t n, rg_part_src* p)
{
    if (!n || !in) return SG_OK;
    sg_physics_child* w = sg_abi_widen(in, n, sizeof *w, "sg_ragdoll_part.shapes");
    if (!w) return SG_ERROR_INVALID_ARG;
    p->shapes = w;
    p->shape_count = n;
    for (uint32_t k = 0; k < n; k++) {
        sg_physics_child* c = &w[k];
        c->size = sizeof *c;
        if (c->hull_points && c->hull_point_count) {
            uint32_t st = c->hull_point_stride ? c->hull_point_stride : 3;
            float* pts = malloc((size_t)c->hull_point_count * 12);
            if (!pts) return sg_fail(SG_ERROR, "ragdoll: out of memory");
            for (uint32_t i = 0; i < c->hull_point_count; i++) memcpy(&pts[i * 3], &c->hull_points[(size_t)i * st], 12);
            c->hull_points = pts;
            c->hull_point_stride = 3;
        } else {
            c->hull_points = NULL;
            c->hull_point_count = 0;
        }
    }
    return SG_OK;
}

static sg_result src_from_api(const sg_ragdoll_desc* d0, rg_src* out)
{
    memset(out, 0, sizeof *out);
    sg_ragdoll_desc* d = sg_abi_widen(d0, 1, sizeof *d, "sg_ragdoll_desc");
    if (!d) return SG_ERROR_INVALID_ARG;
    sg_result r = SG_OK;
    if (!d->part_count || d->part_count > SG_RAGDOLL_MAX_PARTS || !d->parts)
        r = sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: part_count %u (1..%d)", d->part_count, SG_RAGDOLL_MAX_PARTS);
    sg_ragdoll_part* parts = r == SG_OK ? sg_abi_widen(d->parts, d->part_count, sizeof *parts, "sg_ragdoll_desc.parts") : NULL;
    sg_ragdoll_joint* joints = (r == SG_OK && d->joint_count && d->joints) ? sg_abi_widen(d->joints, d->joint_count, sizeof *joints, "sg_ragdoll_desc.joints") : NULL;
    if (r == SG_OK && (!parts || (d->joint_count && d->joints && !joints))) r = SG_ERROR_INVALID_ARG;
    if (r == SG_OK) {
        out->space = d->space;
        out->flags = d->flags;
        out->total_mass = d->total_mass;
        out->parts = calloc(d->part_count, sizeof *out->parts);
        out->joints = calloc(d->joint_count ? d->joint_count : 1, sizeof *out->joints);
        if (!out->parts || !out->joints) r = sg_fail(SG_ERROR, "ragdoll: out of memory");
    }
    for (uint32_t i = 0; r == SG_OK && i < d->part_count; i++) {
        const sg_ragdoll_part* s = &parts[i];
        rg_part_src* p = &out->parts[out->part_count++];
        if (s->bone) snprintf(p->bone, sizeof p->bone, "%s", s->bone);
        memcpy(p->pos, s->position, 12);
        memcpy(p->rot, s->rotation, 16);
        p->mass = s->mass; p->lin = s->linear_damping; p->ang = s->angular_damping; p->fric = s->friction;
        r = copy_shapes(s->shapes, s->shape_count, p);
    }
    for (uint32_t i = 0; r == SG_OK && joints && i < d->joint_count; i++) {
        const sg_ragdoll_joint* s = &joints[i];
        rg_joint_src* j = &out->joints[out->joint_count++];
        j->type = s->type; j->a = s->part_a; j->b = s->part_b; j->flags = s->flags;
        memcpy(j->fa_p, s->frame_a_position, 12); memcpy(j->fa_q, s->frame_a_rotation, 16);
        memcpy(j->fb_p, s->frame_b_position, 12); memcpy(j->fb_q, s->frame_b_rotation, 16);
        j->swing = s->swing; j->tmin = s->twist_min; j->tmax = s->twist_max;
        j->swing_z = s->swing_z; j->friction = s->friction_torque;
        j->drive_hz = s->drive_frequency; j->drive_zeta = s->drive_damping; j->drive_max = s->drive_max_torque;
    }
    if (r == SG_OK && d->no_collide && d->no_collide_count) {
        out->no_collide = malloc((size_t)d->no_collide_count * 8);
        if (!out->no_collide) r = sg_fail(SG_ERROR, "ragdoll: out of memory");
        else { memcpy(out->no_collide, d->no_collide, (size_t)d->no_collide_count * 8); out->no_collide_count = d->no_collide_count; }
    }
    free(parts);
    free(joints);
    free(d);
    if (r != SG_OK) { src_free(out); return r; }
    src_hash(out);
    return SG_OK;
}

/* ------------------------------------------------------------------ scene JSON */
static float jf(const cJSON* o, const char* k, float d) { const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, k); return cJSON_IsNumber(v) ? (float)v->valuedouble : d; }
static void jv(const cJSON* o, const char* k, float* out, int n)
{
    const cJSON* a = cJSON_GetObjectItemCaseSensitive(o, k);
    if (!cJSON_IsArray(a)) return;
    for (int i = 0; i < n && i < cJSON_GetArraySize(a); i++) { const cJSON* e = cJSON_GetArrayItem(a, i); if (cJSON_IsNumber(e)) out[i] = (float)e->valuedouble; }
}
static bool jb(const cJSON* o, const char* k, bool d) { const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, k); return v ? cJSON_IsTrue(v) : d; }

static uint32_t json_part_ref(const cJSON* v, const rg_src* s)
{
    if (cJSON_IsNumber(v)) return (uint32_t)v->valuedouble;
    if (cJSON_IsString(v))
        for (uint32_t i = 0; i < s->part_count; i++) if (strcmp(s->parts[i].bone, v->valuestring) == 0) return i;
    return SGP_NONE;
}

static sg_result src_from_json(const cJSON* o, rg_src* out)
{
    memset(out, 0, sizeof *out);
    const cJSON* sp = cJSON_GetObjectItemCaseSensitive(o, "space");
    out->space = cJSON_IsString(sp) && strcmp(sp->valuestring, "sbox") == 0 ? SG_PHYSICS_SPACE_SBOX : SG_PHYSICS_SPACE_SGPU;
    out->flags = jb(o, "selfCollision", false) ? SG_RAGDOLL_SELF_COLLIDE : 0;
    out->total_mass = jf(o, "mass", 0);
    const cJSON* parts = cJSON_GetObjectItemCaseSensitive(o, "parts");
    const cJSON* joints = cJSON_GetObjectItemCaseSensitive(o, "joints");
    int np = cJSON_IsArray(parts) ? cJSON_GetArraySize(parts) : 0, nj = cJSON_IsArray(joints) ? cJSON_GetArraySize(joints) : 0;
    if (np <= 0 || np > SG_RAGDOLL_MAX_PARTS) return sg_fail(SG_ERROR_INVALID_ARG, "ragdoll JSON: %d parts (1..%d)", np, SG_RAGDOLL_MAX_PARTS);
    out->parts = calloc((size_t)np, sizeof *out->parts);
    out->joints = calloc((size_t)(nj > 0 ? nj : 1), sizeof *out->joints);
    if (!out->parts || !out->joints) { src_free(out); return sg_fail(SG_ERROR, "ragdoll: out of memory"); }
    for (int i = 0; i < np; i++) {
        const cJSON* pj = cJSON_GetArrayItem(parts, i);
        rg_part_src* p = &out->parts[out->part_count++];
        const cJSON* bone = cJSON_GetObjectItemCaseSensitive(pj, "bone");
        if (cJSON_IsString(bone)) snprintf(p->bone, sizeof p->bone, "%s", bone->valuestring);
        jv(pj, "position", p->pos, 3);
        jv(pj, "rotation", p->rot, 4);
        p->mass = jf(pj, "mass", 0); p->lin = jf(pj, "linearDamping", 0); p->ang = jf(pj, "angularDamping", 0); p->fric = jf(pj, "friction", 0);
        const cJSON* shapes = cJSON_GetObjectItemCaseSensitive(pj, "shapes");
        int ns = cJSON_IsArray(shapes) ? cJSON_GetArraySize(shapes) : 0;
        if (ns > SGP_COMPOUND_MAX_CHILDREN) ns = SGP_COMPOUND_MAX_CHILDREN;
        if (ns > 0) {
            p->shapes = calloc((size_t)ns, sizeof *p->shapes);
            if (!p->shapes) { src_free(out); return sg_fail(SG_ERROR, "ragdoll: out of memory"); }
        }
        for (int k = 0; k < ns; k++) {
            const cJSON* sj = cJSON_GetArrayItem(shapes, k);
            sg_physics_child* c = &p->shapes[p->shape_count++];
            c->size = sizeof *c;
            const cJSON* t = cJSON_GetObjectItemCaseSensitive(sj, "shape");
            const char* ts = cJSON_IsString(t) ? t->valuestring : "sphere";
            jv(sj, "center", c->center, 3);
            jv(sj, "rotation", c->rotation, 4);
            if (strcmp(ts, "box") == 0) { c->shape = SG_PHYSICS_SHAPE_BOX; jv(sj, "size", c->dims, 3); }
            else if (strcmp(ts, "capsule") == 0) {
                c->shape = SG_PHYSICS_SHAPE_CAPSULE; c->dims[0] = jf(sj, "radius", 0.1f);
                jv(sj, "start", c->capsule_a, 3); jv(sj, "end", c->capsule_b, 3);
            } else if (strcmp(ts, "hull") == 0) {
                c->shape = SG_PHYSICS_SHAPE_HULL;
                const cJSON* pts = cJSON_GetObjectItemCaseSensitive(sj, "points");
                int n = cJSON_IsArray(pts) ? cJSON_GetArraySize(pts) / 3 : 0;
                if (n >= 4) {
                    float* v = malloc((size_t)n * 12);
                    if (!v) { src_free(out); return sg_fail(SG_ERROR, "ragdoll: out of memory"); }
                    for (int q = 0; q < n * 3; q++) { const cJSON* e = cJSON_GetArrayItem(pts, q); v[q] = cJSON_IsNumber(e) ? (float)e->valuedouble : 0; }
                    c->hull_points = v; c->hull_point_count = (uint32_t)n; c->hull_point_stride = 3;
                }
            } else { c->shape = SG_PHYSICS_SHAPE_SPHERE; c->dims[0] = jf(sj, "radius", 0.1f); }
        }
    }
    for (int i = 0; i < nj; i++) {
        const cJSON* jj = cJSON_GetArrayItem(joints, i);
        rg_joint_src* j = &out->joints[out->joint_count];
        const cJSON* t = cJSON_GetObjectItemCaseSensitive(jj, "type");
        const char* ts = cJSON_IsString(t) ? t->valuestring : "ball";
        memset(j, 0, sizeof *j);
        j->type = strcmp(ts, "hinge") == 0 ? SG_RAGDOLL_JOINT_HINGE : (strcmp(ts, "fixed") == 0 || strcmp(ts, "slider") == 0) ? SG_RAGDOLL_JOINT_FIXED : SG_RAGDOLL_JOINT_BALL;
        j->a = json_part_ref(cJSON_GetObjectItemCaseSensitive(jj, "parent"), out);
        j->b = json_part_ref(cJSON_GetObjectItemCaseSensitive(jj, "child"), out);
        if (j->a >= out->part_count || j->b >= out->part_count || j->a == j->b) continue;
        const cJSON* f1 = cJSON_GetObjectItemCaseSensitive(jj, "frame1");
        const cJSON* f2 = cJSON_GetObjectItemCaseSensitive(jj, "frame2");
        jv(f1, "position", j->fa_p, 3); jv(f1, "rotation", j->fa_q, 4);
        jv(f2, "position", j->fb_p, 3); jv(f2, "rotation", j->fb_q, 4);
        j->swing = jf(jj, "swing", 45); j->tmin = jf(jj, "twistMin", -30); j->tmax = jf(jj, "twistMax", 30);
        if (j->type == SG_RAGDOLL_JOINT_HINGE) { j->tmin = jf(jj, "min", j->tmin); j->tmax = jf(jj, "max", j->tmax); }
        if (cJSON_GetObjectItemCaseSensitive(jj, "swingY")) { j->swing = jf(jj, "swingY", j->swing); j->swing_z = jf(jj, "swingZ", j->swing); }
        else j->swing_z = jf(jj, "swingZ", 0);
        j->friction = jf(jj, "friction", 0);
        j->drive_hz = jf(jj, "driveFrequency", 0); j->drive_zeta = jf(jj, "driveDamping", 0); j->drive_max = jf(jj, "driveMaxTorque", 0);
        j->flags = (jb(jj, "swingLimit", true) ? 0 : SG_RAGDOLL_JOINT_NO_SWING_LIMIT) | (jb(jj, "twistLimit", true) ? 0 : SG_RAGDOLL_JOINT_NO_TWIST_LIMIT) |
                   (jb(jj, "collide", false) ? SG_RAGDOLL_JOINT_COLLIDE : 0);
        out->joint_count++;
    }
    const cJSON* nc = cJSON_GetObjectItemCaseSensitive(o, "noCollide");
    int nn = cJSON_IsArray(nc) ? cJSON_GetArraySize(nc) : 0;
    if (nn > 0 && (out->no_collide = malloc((size_t)nn * 8)) != NULL) {
        for (int i = 0; i < nn; i++) {
            const cJSON* pr = cJSON_GetArrayItem(nc, i);
            uint32_t a = json_part_ref(cJSON_GetArrayItem(pr, 0), out), b = json_part_ref(cJSON_GetArrayItem(pr, 1), out);
            if (a >= out->part_count || b >= out->part_count || a == b) continue;
            out->no_collide[out->no_collide_count * 2] = a;
            out->no_collide[out->no_collide_count * 2 + 1] = b;
            out->no_collide_count++;
        }
    }
    src_hash(out);
    return SG_OK;
}

/* ------------------------------------------------------------------ generator */
static bool name_has(const char* name, const char* const* keys)
{
    char low[160];
    size_t n = strlen(name);
    if (n >= sizeof low) n = sizeof low - 1;
    for (size_t i = 0; i < n; i++) low[i] = (char)tolower((unsigned char)name[i]);
    low[n] = 0;
    for (int k = 0; keys[k]; k++) if (strstr(low, keys[k])) return true;
    return false;
}

static const char* const SKIP_KEYS[] = { "finger", "thumb", "index", "middle", "ring", "pinky", "toe", "eye", "jaw", "lip", "brow",
    "tongue", "teeth", "nub", "_end", "end_", "attach", "weapon", "prop", "twist", "roll", "ik_", "_ik", "helper", "hair", "ear",
    "tail_end", "clav", NULL };
static const char* const TORSO_KEYS[] = { "pelvis", "hips", "spine", "chest", "torso", "body", "root", "abdomen", "belly", NULL };
static const char* const HEAD_KEYS[] = { "head", "skull", NULL };
static const char* const KNEE_KEYS[] = { "knee", "calf", "shin", "lowerleg", "lower_leg", "leg_lower", "elbow", "forearm", "lowerarm", "lower_arm", "arm_lower", NULL };
static const char* const LIMB_KEYS[] = { "thigh", "upleg", "upperleg", "upper_leg", "hip", "upperarm", "upper_arm", "arm", "shoulder", NULL };
static const char* const NECK_KEYS[] = { "neck", NULL };

typedef struct rg_skel {
    uint32_t n;
    int32_t* parent;
    float*   bind;        /* n * 16: joint -> model (inverse of inverseBind) */
    float*   pos;         /* n * 3 */
    const char* names; uint32_t stride;
} rg_skel;

static void skel_free(rg_skel* k) { free(k->parent); free(k->bind); free(k->pos); memset(k, 0, sizeof *k); }

static sg_result skel_load(sg_scene* scene, uint32_t skeleton, rg_skel* k)
{
    memset(k, 0, sizeof *k);
    sg_scene_skeleton_info info;
    memset(&info, 0, sizeof info);
    sg_result r = sg_scene_get_skeleton_info(scene, skeleton, &info);
    if (r != SG_OK) return r;
    if (!info.joint_count || !info.joints) return sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: skeleton %u has no joints", skeleton);
    k->n = info.joint_count;
    k->parent = malloc((size_t)k->n * 4);
    k->bind = malloc((size_t)k->n * 64);
    k->pos = malloc((size_t)k->n * 12);
    if (!k->parent || !k->bind || !k->pos) { skel_free(k); return sg_fail(SG_ERROR, "ragdoll: out of memory"); }
    for (uint32_t j = 0; j < k->n; j++) {
        const uint8_t* rec = (const uint8_t*)info.joints + (size_t)j * 128;
        memcpy(&k->parent[j], rec, 4);
        float ib[16];
        memcpy(ib, rec + 16, 64);
        if (!m_inverse(ib, &k->bind[j * 16])) { memset(&k->bind[j * 16], 0, 64); k->bind[j * 16] = k->bind[j * 16 + 5] = k->bind[j * 16 + 10] = k->bind[j * 16 + 15] = 1; }
        memcpy(&k->pos[j * 3], &k->bind[j * 16 + 12], 12);
    }
    k->names = info.names;
    k->stride = info.name_stride;
    return SG_OK;
}

static const char* skel_name(const rg_skel* k, uint32_t j) { return k->names && k->stride ? k->names + (size_t)j * k->stride : ""; }

/* A reasonable ragdoll from the bind pose: a capsule per significant bone (joint → mean of its kept children), a sphere
   for branching torso joints and the head; joints at the child joint with the twist axis along the child bone. */
static sg_result rg_generate(const rg_skel* k, uint32_t max_parts, rg_src* out)
{
    memset(out, 0, sizeof *out);
    uint32_t n = k->n;
    float lo[3] = { 1e30f, 1e30f, 1e30f }, hi[3] = { -1e30f, -1e30f, -1e30f };
    for (uint32_t j = 0; j < n; j++) for (int a = 0; a < 3; a++) { lo[a] = fminf(lo[a], k->pos[j * 3 + a]); hi[a] = fmaxf(hi[a], k->pos[j * 3 + a]); }
    float H = fmaxf(hi[0] - lo[0], fmaxf(hi[1] - lo[1], hi[2] - lo[2]));
    if (!(H > 1e-6f)) return sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: degenerate skeleton");
    bool* skip = calloc(n, 1);
    float* end = calloc((size_t)n * 3, 4);
    int* kids = calloc(n, sizeof(int));
    float* len = calloc(n, 4);
    int* part_of = malloc((size_t)n * sizeof(int));
    if (!skip || !end || !kids || !len || !part_of) { free(skip); free(end); free(kids); free(len); free(part_of); return sg_fail(SG_ERROR, "ragdoll: out of memory"); }
    for (uint32_t j = 0; j < n; j++) {
        skip[j] = name_has(skel_name(k, j), SKIP_KEYS);
        if (k->parent[j] >= 0 && skip[k->parent[j]]) skip[j] = true;   /* below a skipped joint (fingers, ...) */
    }
    for (uint32_t j = 0; j < n; j++) {
        int p = k->parent[j];
        if (p < 0 || skip[j]) continue;
        for (int a = 0; a < 3; a++) end[p * 3 + a] += k->pos[j * 3 + a];
        kids[p]++;
    }
    for (uint32_t j = 0; j < n; j++) {
        if (kids[j]) for (int a = 0; a < 3; a++) end[j * 3 + a] /= (float)kids[j];
        float d[3] = { end[j * 3] - k->pos[j * 3], end[j * 3 + 1] - k->pos[j * 3 + 1], end[j * 3 + 2] - k->pos[j * 3 + 2] };
        len[j] = kids[j] ? v_len(d) : 0;
    }
    /* candidates: significant bones, branching torso joints, the head */
    typedef struct { uint32_t j; float score; int kind; } cand;   /* kind 0 capsule, 1 sphere (branch), 2 head sphere */
    cand* cs = malloc((size_t)n * sizeof *cs);
    uint32_t nc = 0;
    for (uint32_t j = 0; cs && j < n; j++) {
        if (skip[j]) continue;
        const char* nm = skel_name(k, j);
        bool torso = name_has(nm, TORSO_KEYS);
        if (k->parent[j] < 0 && kids[j] == 1) continue;   /* a carrier root (at the feet / origin): its child is the real root */
        if (kids[j] >= 3 || (kids[j] == 2 && (torso || k->parent[j] < 0 || len[j] < 0.05f * H))) {
            /* branch (pelvis, chest): significant if its children are spread out */
            float spread = 0;
            for (uint32_t c = 0; c < n; c++) if (k->parent[c] == (int)j && !skip[c]) {
                float d[3] = { k->pos[c * 3] - k->pos[j * 3], k->pos[c * 3 + 1] - k->pos[j * 3 + 1], k->pos[c * 3 + 2] - k->pos[j * 3 + 2] };
                spread = fmaxf(spread, v_len(d));
            }
            if (spread > 0.04f * H) cs[nc++] = (cand){ j, spread * 2, 1 };
        } else if (kids[j] >= 1 && len[j] >= 0.045f * H) {
            cs[nc++] = (cand){ j, len[j], 0 };
        } else if (kids[j] == 0 && name_has(nm, HEAD_KEYS) && k->parent[j] >= 0) {
            cs[nc++] = (cand){ j, 0.2f * H, 2 };
        } else if (name_has(nm, HEAD_KEYS) && k->parent[j] >= 0) {
            cs[nc++] = (cand){ j, 0.2f * H, 2 };
        }
    }
    /* keep the max_parts largest, in skeleton order (parents first) */
    while (nc > max_parts) {
        uint32_t worst = 0;
        for (uint32_t i = 1; i < nc; i++) if (cs[i].score < cs[worst].score) worst = i;
        memmove(&cs[worst], &cs[worst + 1], (nc - worst - 1) * sizeof *cs);
        nc--;
    }
    sg_result r = SG_OK;
    if (!nc) r = sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: no usable bones");
    out->space = SG_PHYSICS_SPACE_SGPU;
    out->flags = RG_GENERATED | SG_RAGDOLL_SELF_COLLIDE;
    out->parts = r == SG_OK ? calloc(nc, sizeof *out->parts) : NULL;
    out->joints = r == SG_OK ? calloc(nc, sizeof *out->joints) : NULL;
    if (r == SG_OK && (!out->parts || !out->joints)) r = sg_fail(SG_ERROR, "ragdoll: out of memory");
    for (uint32_t j = 0; j < n; j++) part_of[j] = -1;
    for (uint32_t i = 0; r == SG_OK && i < nc; i++) {
        uint32_t j = cs[i].j;
        rg_part_src* p = &out->parts[out->part_count];
        snprintf(p->bone, sizeof p->bone, "%s", skel_name(k, j));
        float bt[3], bq[4];
        m_rigid(&k->bind[j * 16], bt, bq);
        memcpy(p->pos, bt, 12);
        memcpy(p->rot, bq, 16);
        p->shapes = calloc(1, sizeof *p->shapes);
        if (!p->shapes) { r = sg_fail(SG_ERROR, "ragdoll: out of memory"); break; }
        p->shape_count = 1;
        sg_physics_child* c = &p->shapes[0];
        c->size = sizeof *c;
        const float* jp = &k->pos[j * 3];
        float a_m[3], b_m[3];   /* model-space segment / centre */
        float radius;
        if (cs[i].kind == 0) {
            memcpy(a_m, jp, 12);
            memcpy(b_m, &end[j * 3], 12);
            bool torso = name_has(p->bone, TORSO_KEYS) || name_has(p->bone, NECK_KEYS);
            radius = torso ? fminf(fmaxf(0.4f * len[j], 0.05f * H), 0.09f * H) : fminf(fmaxf(0.22f * len[j], 0.022f * H), 0.06f * H);
            /* pull the capsule ends in by the radius so neighbours do not overlap much */
            float d[3] = { b_m[0] - a_m[0], b_m[1] - a_m[1], b_m[2] - a_m[2] };
            float l = v_len(d);
            float inset = fminf(radius, 0.3f * l);
            for (int a = 0; a < 3; a++) { a_m[a] += d[a] / l * inset * 0.5f; b_m[a] -= d[a] / l * inset; }
            c->shape = SG_PHYSICS_SHAPE_CAPSULE;
        } else if (cs[i].kind == 1) {
            float ctr[3] = { 0, 0, 0 };
            int cnt = 1;
            memcpy(ctr, jp, 12);
            for (uint32_t q = 0; q < n; q++) if (k->parent[q] == (int)j && !skip[q]) { for (int a = 0; a < 3; a++) ctr[a] += k->pos[q * 3 + a]; cnt++; }
            for (int a = 0; a < 3; a++) ctr[a] /= (float)cnt;
            memcpy(a_m, ctr, 12);
            radius = fminf(fmaxf(0.5f * cs[i].score * 0.5f, 0.05f * H), 0.1f * H);
            c->shape = SG_PHYSICS_SHAPE_SPHERE;
        } else {
            int pj = k->parent[j];
            float d[3] = { jp[0] - k->pos[pj * 3], jp[1] - k->pos[pj * 3 + 1], jp[2] - k->pos[pj * 3 + 2] };
            float l = v_len(d);
            radius = fminf(fmaxf(0.6f * l, 0.045f * H), 0.075f * H);
            for (int a = 0; a < 3; a++) a_m[a] = jp[a] + (l > 1e-6f ? d[a] / l * radius * 0.8f : 0);
            c->shape = SG_PHYSICS_SHAPE_SPHERE;
        }
        /* into the part frame */
        float rel[3];
        float ra[3] = { a_m[0] - bt[0], a_m[1] - bt[1], a_m[2] - bt[2] };
        q_invrot(bq, ra, rel);
        c->dims[0] = radius;
        if (c->shape == SG_PHYSICS_SHAPE_CAPSULE) {
            float rb[3] = { b_m[0] - bt[0], b_m[1] - bt[1], b_m[2] - bt[2] }, relb[3];
            q_invrot(bq, rb, relb);
            memcpy(c->capsule_a, rel, 12);
            memcpy(c->capsule_b, relb, 12);
        } else {
            memcpy(c->center, rel, 12);
        }
        p->lin = RG_DEF_LIN_DAMP;
        p->ang = 0.4f;
        p->fric = RG_DEF_FRICTION;
        part_of[j] = (int)out->part_count;
        out->part_count++;
    }
    /* joints: each part to the nearest ancestor part */
    for (uint32_t i = 0; r == SG_OK && i < out->part_count; i++) {
        uint32_t j = cs[i].j;
        int a = k->parent[j];
        while (a >= 0 && part_of[a] < 0) a = k->parent[a];
        if (a < 0) continue;
        rg_joint_src* jt = &out->joints[out->joint_count++];
        jt->type = SG_RAGDOLL_JOINT_BALL;
        jt->a = (uint32_t)part_of[a];
        jt->b = i;
        /* world frame at the child joint, X along the child bone (or parent → child for leaves) */
        const float* jp = &k->pos[j * 3];
        float dir[3] = { end[j * 3] - jp[0], end[j * 3 + 1] - jp[1], end[j * 3 + 2] - jp[2] };
        if (!kids[j] || v_len(dir) < 1e-6f) { dir[0] = jp[0] - k->pos[a * 3]; dir[1] = jp[1] - k->pos[a * 3 + 1]; dir[2] = jp[2] - k->pos[a * 3 + 2]; }
        float l = v_len(dir);
        if (l < 1e-9f) { dir[0] = 1; dir[1] = dir[2] = 0; l = 1; }
        for (int q = 0; q < 3; q++) dir[q] /= l;
        float fq[4];
        q_from_x(dir, fq);
        const rg_part_src* PA = &out->parts[jt->a];
        const rg_part_src* PB = &out->parts[jt->b];
        float ra[3] = { jp[0] - PA->pos[0], jp[1] - PA->pos[1], jp[2] - PA->pos[2] };
        float rb[3] = { jp[0] - PB->pos[0], jp[1] - PB->pos[1], jp[2] - PB->pos[2] };
        q_invrot(PA->rot, ra, jt->fa_p);
        q_invrot(PB->rot, rb, jt->fb_p);
        float ca[4], cb[4];
        q_conj(PA->rot, ca);
        q_conj(PB->rot, cb);
        q_mul(ca, fq, jt->fa_q);
        q_mul(cb, fq, jt->fb_q);
        const char* nm = PB->bone;
        if (name_has(nm, KNEE_KEYS)) { jt->swing = 75; jt->tmin = -10; jt->tmax = 10; }
        else if (name_has(nm, HEAD_KEYS)) { jt->swing = 40; jt->tmin = -45; jt->tmax = 45; }
        else if (name_has(nm, NECK_KEYS) || name_has(nm, TORSO_KEYS)) { jt->swing = 25; jt->tmin = -20; jt->tmax = 20; }
        else if (name_has(nm, LIMB_KEYS)) { jt->swing = 65; jt->tmin = -35; jt->tmax = 35; }
        else { jt->swing = 40; jt->tmin = -25; jt->tmax = 25; }
    }
    if (getenv("SGPU_RAGDOLL_DEBUG")) {
        printf("ragdoll generator: %u joints, height %.3f, %u parts, %u joints\n", n, H, out->part_count, out->joint_count);
        for (uint32_t i = 0; i < out->part_count; i++) {
            const sg_physics_child* c = &out->parts[i].shapes[0];
            printf("  part %2u %-28s %s r %.3f a (%.2f %.2f %.2f) b (%.2f %.2f %.2f)\n", i, out->parts[i].bone,
                   c->shape == SG_PHYSICS_SHAPE_CAPSULE ? "capsule" : "sphere ", c->dims[0], c->capsule_a[0], c->capsule_a[1],
                   c->capsule_a[2], c->capsule_b[0], c->capsule_b[1], c->capsule_b[2]);
        }
        for (uint32_t i = 0; i < out->joint_count; i++)
            printf("  joint %2u -> %2u swing %.0f twist %.0f..%.0f\n", out->joints[i].a, out->joints[i].b, out->joints[i].swing,
                   out->joints[i].tmin, out->joints[i].tmax);
    }
    free(skip); free(end); free(kids); free(len); free(part_of); free(cs);
    if (r != SG_OK) { src_free(out); return r; }
    src_hash(out);
    return SG_OK;
}

/* ------------------------------------------------------------------ compile against a skeleton */
static float shape_volume(const sg_physics_body_desc* b, float hull_volume)
{
    const float* d = b->dims;
    switch (b->shape) {
    case SG_PHYSICS_SPHERE: return 4.18879f * d[0] * d[0] * d[0];
    case SG_PHYSICS_CAPSULE: return 3.14159265f * d[0] * d[0] * (2 * d[1] + 1.3333333f * d[0]);
    case SG_PHYSICS_BOX: return 8 * d[0] * d[1] * d[2];
    default: return hull_volume;
    }
}

/* a compiled part as a segment + radius in model space, for the bind-pose overlap test (sphere: a point; capsule: its
   axis; box: its longest axis with the mean of the two others; hull / compound: a sphere of the volume) */
typedef struct rg_seg { float a[3], b[3], r; } rg_seg;
static void part_seg(const sg_physics_body_desc* bd, float hull_volume, rg_seg* o)
{
    float q[4], ax[3] = { 0, 0, 0 }, half = 0;
    q_norm(bd->rotation, q);
    const float* d = bd->dims;
    if (bd->shape == SG_PHYSICS_CAPSULE) { ax[1] = 1; half = d[1]; o->r = d[0]; }
    else if (bd->shape == SG_PHYSICS_BOX) {
        int m = d[0] >= d[1] && d[0] >= d[2] ? 0 : (d[1] >= d[2] ? 1 : 2);
        float lo = fminf(d[0], fminf(d[1], d[2])), mid = d[0] + d[1] + d[2] - d[m] - lo;
        ax[m] = 1; o->r = 0.5f * (lo + mid); half = fmaxf(d[m] - o->r, 0);
    }
    else if (bd->shape == SG_PHYSICS_SPHERE) o->r = d[0];
    else o->r = cbrtf(fmaxf(hull_volume, 0) * 0.2387324f);
    float w[3];
    q_rot(q, ax, w);
    for (int i = 0; i < 3; i++) { o->a[i] = bd->position[i] - w[i] * half; o->b[i] = bd->position[i] + w[i] * half; }
}
static float seg_dist(const float p1[3], const float q1[3], const float p2[3], const float q2[3])
{
    float d1[3], d2[3], r[3];
    for (int i = 0; i < 3; i++) { d1[i] = q1[i] - p1[i]; d2[i] = q2[i] - p2[i]; r[i] = p1[i] - p2[i]; }
    float a = d1[0] * d1[0] + d1[1] * d1[1] + d1[2] * d1[2], e = d2[0] * d2[0] + d2[1] * d2[1] + d2[2] * d2[2];
    float f = d2[0] * r[0] + d2[1] * r[1] + d2[2] * r[2], c = d1[0] * r[0] + d1[1] * r[1] + d1[2] * r[2], s = 0, t = 0;
    if (a > 1e-12f && e > 1e-12f) {
        float b = d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2], den = a * e - b * b;
        s = den > 1e-12f ? fminf(fmaxf((b * f - c * e) / den, 0), 1) : 0;
        t = (b * s + f) / e;
        if (t < 0) { t = 0; s = fminf(fmaxf(-c / a, 0), 1); } else if (t > 1) { t = 1; s = fminf(fmaxf((b - c) / a, 0), 1); }
    } else if (a > 1e-12f) s = fminf(fmaxf(-c / a, 0), 1);
    else if (e > 1e-12f) t = fminf(fmaxf(f / e, 0), 1);
    float v[3];
    for (int i = 0; i < 3; i++) v[i] = (p1[i] + d1[i] * s) - (p2[i] + d2[i] * t);
    return v_len(v);
}

/* ------------------------------------------------------------------ humanoid generator (by structure)
   A skeleton is taken as a humanoid when its topology says so, whatever the bone names: the pelvis is the joint
   nearest the root with three long branches (two legs and the spine), the chest the first joint up the spine with two
   long branches (the arms), the neck the chest's remaining child that goes up, legs go the other way from the spine.
   Arms: the last three joints of the chain before the fingers (clavicles stay with the chest); legs: thigh, shank,
   foot, toe. Axes: up = pelvis -> chest, forward from heel to toe, left = up x forward. The ragdoll then follows
   docs/ragdolls.md: 16 parts (15 without a lower spine), Dempster's mass fractions, limb capsules and torso capsules
   lying across the body fitted to the skinned mesh when one is given (bind-pose vertices nearest to each part), foot
   boxes on the sole, hinge knees / elbows / ankles with axes from the limb plane (mirrored by construction), cones
   centred on the middle of each anatomical range, joint friction as muscle tone. Prototype: tests/ragdoll/humanoid_proto.py,
   authored counterpart: tools/ragdoll/humanoid-ragdoll.mjs (same tables). */
static const char* const HUM_SKIP[] = { "ik_", "_ik", "attach", "twist", "roll", "prop", "weapon", "eye", "jaw", "lip", "brow",
    "tongue", "teeth", "nub", "helper", "hair", "socket", NULL };

typedef struct rg_hum {
    int pelvis, spine0, chest, neck, head;
    int upper[2], lower[2], hand[2], tip[2];    /* [0] left, [1] right */
    int thigh[2], calf[2], foot[2], toe[2];
    float up[3], fwd[3], lat[3];                /* lat = the character's left */
} rg_hum;

static float v_dot(const float a[3], const float b[3]) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
static void v_cross(const float a[3], const float b[3], float o[3]) { float t[3] = { a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0] }; memcpy(o, t, 12); }
static void v_sub(const float a[3], const float b[3], float o[3]) { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; }
static bool v_normalize(float v[3]) { float l = v_len(v); if (l < 1e-9f) return false; v[0] /= l; v[1] /= l; v[2] /= l; return true; }
static float j_dist(const rg_skel* k, int a, int b) { float d[3]; v_sub(&k->pos[a * 3], &k->pos[b * 3], d); return v_len(d); }
static int j_depth(const rg_skel* k, int j) { int d = 0; while (j >= 0 && d < 1024) { j = k->parent[j]; d++; } return d; }

/* quaternion of the frame whose X is x and whose Z is as close to zHint as a right angle to x allows (tool's frame()) */
static void q_frame(const float x0[3], const float zh[3], float q[4])
{
    float x[3] = { x0[0], x0[1], x0[2] }, z[3], y[3];
    v_normalize(x);
    float d = v_dot(zh, x);
    for (int i = 0; i < 3; i++) z[i] = zh[i] - x[i] * d;
    if (!v_normalize(z)) { float a[3] = { 0, 1, 0 }; if (fabsf(x[1]) > 0.9f) { a[0] = 1; a[1] = 0; } v_cross(x, a, z); v_normalize(z); }
    v_cross(z, x, y);
    float m[16] = { x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1 }, t[3];
    m_rigid(m, t, q);
}

typedef struct { int n; int* kid; int* first; int* count; } rg_kids;

static bool rg_detect_humanoid(const rg_skel* k, rg_hum* h)
{
    int n = (int)k->n;
    memset(h, 0xff, offsetof(rg_hum, up));
    bool* skip = calloc((size_t)n, 1);
    float* reach = calloc((size_t)n, 4);
    int* order = malloc((size_t)n * sizeof(int));
    int* nk = calloc((size_t)n, sizeof(int));
    int* kids = malloc((size_t)n * 16 * sizeof(int));   /* up to 16 kept children per joint */
    bool ok = false;
    if (!skip || !reach || !order || !nk || !kids) goto done;
    for (int j = 0; j < n; j++) {
        skip[j] = name_has(skel_name(k, j), HUM_SKIP);
        if (k->parent[j] >= 0 && k->parent[j] < n && skip[k->parent[j]]) skip[j] = true;
    }
    for (int pass = 0; pass < 8; pass++)   /* parents need not come first: settle the inherited skips */
        for (int j = 0; j < n; j++) if (!skip[j] && k->parent[j] >= 0 && k->parent[j] < n && skip[k->parent[j]]) skip[j] = true;
    for (int j = 0; j < n; j++) {
        int p = k->parent[j];
        if (p < 0 || p >= n || skip[j] || nk[p] >= 16) continue;
        kids[p * 16 + nk[p]++] = j;
    }
    for (int j = 0; j < n; j++) order[j] = j;
    for (int a = 1; a < n; a++) {   /* deepest first */
        int v = order[a], dv = j_depth(k, v), b = a - 1;
        while (b >= 0 && j_depth(k, order[b]) < dv) { order[b + 1] = order[b]; b--; }
        order[b + 1] = v;
    }
    for (int i = 0; i < n; i++) {
        int j = order[i];
        for (int c = 0; c < nk[j]; c++) { int q = kids[j * 16 + c]; reach[j] = fmaxf(reach[j], reach[q] + j_dist(k, q, j)); }
    }
    float lo[3] = { 1e30f, 1e30f, 1e30f }, hi[3] = { -1e30f, -1e30f, -1e30f };
    for (int j = 0; j < n; j++) if (!skip[j]) for (int a = 0; a < 3; a++) { lo[a] = fminf(lo[a], k->pos[j * 3 + a]); hi[a] = fmaxf(hi[a], k->pos[j * 3 + a]); }
    float S = fmaxf(hi[0] - lo[0], fmaxf(hi[1] - lo[1], hi[2] - lo[2]));
    if (!(S > 1e-6f)) goto done;
#define BRANCH(j, c) (reach[c] + j_dist(k, c, j))
#define MAJOR(j, c) (BRANCH(j, c) > 0.12f * S)
    /* pelvis: the shallowest joint with three major children */
    int pelvis = -1, pd = 1 << 30;
    for (int j = 0; j < n; j++) {
        if (skip[j]) continue;
        int m = 0;
        for (int c = 0; c < nk[j]; c++) if (MAJOR(j, kids[j * 16 + c])) m++;
        int d = j_depth(k, j);
        if (m >= 3 && d < pd) { pd = d; pelvis = j; }
    }
    if (pelvis < 0) goto done;
    /* the first joint at or below j (breadth first) with two major children */
    int queue[256];
#define FIND_BRANCH(start, out) do { int qh = 0, qt = 0; out = -1; queue[qt++] = (start); \
        while (qh < qt && out < 0) { int q_ = queue[qh++], m_ = 0; for (int c = 0; c < nk[q_]; c++) if (MAJOR(q_, kids[q_ * 16 + c])) m_++; \
            if (m_ >= 2) { out = q_; break; } for (int c = 0; c < nk[q_] && qt < 256; c++) queue[qt++] = kids[q_ * 16 + c]; } } while (0)
    int spine0 = -1, chest = -1;
    for (int c = 0; c < nk[pelvis] && spine0 < 0; c++) {
        int q = kids[pelvis * 16 + c], b;
        if (!MAJOR(pelvis, q)) continue;
        FIND_BRANCH(q, b);
        if (b >= 0) { spine0 = q; chest = b; }
    }
    if (spine0 < 0) goto done;
    int legs[2] = { -1, -1 };
    for (int c = 0; c < nk[pelvis]; c++) {
        int q = kids[pelvis * 16 + c];
        if (q == spine0 || !MAJOR(pelvis, q)) continue;
        if (legs[0] < 0 || reach[q] > reach[legs[0]]) { legs[1] = legs[0]; legs[0] = q; }
        else if (legs[1] < 0 || reach[q] > reach[legs[1]]) legs[1] = q;
    }
    if (legs[1] < 0) goto done;
    float up[3];
    v_sub(&k->pos[chest * 3], &k->pos[pelvis * 3], up);
    if (!v_normalize(up)) goto done;
    int arms[2] = { -1, -1 };
    for (int c = 0; c < nk[chest]; c++) {
        int q = kids[chest * 16 + c];
        if (!MAJOR(chest, q)) continue;
        if (arms[0] < 0 || BRANCH(chest, q) > BRANCH(chest, arms[0])) { arms[1] = arms[0]; arms[0] = q; }
        else if (arms[1] < 0 || BRANCH(chest, q) > BRANCH(chest, arms[1])) arms[1] = q;
    }
    if (arms[1] < 0) goto done;
    int neck = -1;
    float nb = -1e30f;
    for (int c = 0; c < nk[chest]; c++) {
        int q = kids[chest * 16 + c];
        if (q == arms[0] || q == arms[1]) continue;
        float d[3];
        v_sub(&k->pos[q * 3], &k->pos[chest * 3], d);
        float s = v_dot(d, up) + reach[q];
        if (s > nb) { nb = s; neck = q; }
    }
    /* main child: the one with the longest branch */
#define MAIN(j, out) do { out = -1; float b_ = -1; for (int c = 0; c < nk[j]; c++) { int q_ = kids[(j) * 16 + c]; if (BRANCH(j, q_) > b_) { b_ = BRANCH(j, q_); out = q_; } } } while (0)
    int head = -1;
    if (neck >= 0) {
        int q = neck;
        while (nk[q]) { int m; MAIN(q, m); if (m < 0 || BRANCH(q, m) < 0.03f * S) break; q = m; }
        head = q != neck ? q : -1;
        if (head < 0) { head = neck; neck = -1; }   /* no neck bone: the head pivots on the chest */
        else {   /* the head is the first joint of the neck chain named so, else the chain's second joint */
            int c = neck, nm = -1, steps = 0;
            while (c >= 0 && steps++ < 8) { if (name_has(skel_name(k, c), HEAD_KEYS)) { nm = c; break; } if (c == q) break; int m; MAIN(c, m); c = m; }
            if (nm < 0) { MAIN(neck, nm); }
            head = nm;
        }
    }
    /* chains */
    int chain[2][8], cl[2];
    int legch[2][8], ll[2];
    for (int s = 0; s < 2; s++) {
        int* ch = chain[s];
        cl[s] = 0;
        ch[cl[s]++] = arms[s];
        while (nk[ch[cl[s] - 1]] && cl[s] < 8) { if (nk[ch[cl[s] - 1]] >= 3 && cl[s] >= 2) break; int m; MAIN(ch[cl[s] - 1], m); ch[cl[s]++] = m; }
        int hi_ = cl[s] - 1;
        for (int i = 0; i < cl[s]; i++) { const char* nm = skel_name(k, ch[i]); if (nk[ch[i]] >= 3 || name_has(nm, (const char* const[]){ "hand", "wrist", NULL })) { hi_ = i; break; } }
        cl[s] = hi_ + 1;
        int* lc = legch[s];
        ll[s] = 0;
        lc[ll[s]++] = legs[s];
        while (nk[lc[ll[s] - 1]] && ll[s] < 4) { int m; MAIN(lc[ll[s] - 1], m); lc[ll[s]++] = m; }
    }
    if (cl[0] < 3 || cl[1] < 3 || ll[0] < 3 || ll[1] < 3) goto done;   /* upper arm, forearm, hand; thigh, shank, foot */
    float ld[3] = { 0, 0, 0 };
    for (int s = 0; s < 2; s++) for (int a = 0; a < 3; a++) ld[a] += k->pos[legch[s][ll[s] - 1] * 3 + a] - k->pos[pelvis * 3 + a];
    if (!v_normalize(ld) || v_dot(ld, up) > -0.5f) goto done;
    float fwd[3] = { 0, 0, 0 }, lat0[3];
    for (int s = 0; s < 2; s++) if (ll[s] >= 4) for (int a = 0; a < 3; a++) fwd[a] += k->pos[legch[s][3] * 3 + a] - k->pos[legch[s][2] * 3 + a];
    float du = v_dot(fwd, up);
    for (int a = 0; a < 3; a++) fwd[a] -= up[a] * du;
    v_sub(&k->pos[legs[0] * 3], &k->pos[legs[1] * 3], lat0);
    du = v_dot(lat0, up);
    for (int a = 0; a < 3; a++) lat0[a] -= up[a] * du;
    if (!v_normalize(lat0)) goto done;
    if (v_len(fwd) < 1e-4f * S) { fwd[0] = 0; fwd[1] = 0; fwd[2] = 1; du = v_dot(fwd, up); for (int a = 0; a < 3; a++) fwd[a] -= up[a] * du; }   /* glTF faces +Z */
    du = v_dot(fwd, lat0);
    for (int a = 0; a < 3; a++) fwd[a] -= lat0[a] * du;
    if (!v_normalize(fwd)) goto done;
    float lat[3];
    v_cross(up, fwd, lat);
    v_normalize(lat);
    /* a rig whose body axes are within 15 degrees of its model axes (Y up / Z forward and the like: nearly every rig)
       gets exactly the model axes, so the joint frames are the same as the authored tool's (one table, one set of
       frames): a pelvis-to-chest line leaning 5 degrees forward is posture, not the body's up */
    {
        float* ax3[2] = { up, fwd };
        for (int i = 0; i < 2; i++) {
            int best = 0;
            for (int a = 1; a < 3; a++) if (fabsf(ax3[i][a]) > fabsf(ax3[i][best])) best = a;
            if (fabsf(ax3[i][best]) > 0.9659f) { float sgn = ax3[i][best] > 0 ? 1.0f : -1.0f; ax3[i][0] = ax3[i][1] = ax3[i][2] = 0; ax3[i][best] = sgn; }
        }
        if (fabsf(v_dot(up, fwd)) > 0.5f) goto done;
        float d = v_dot(fwd, up);
        for (int a = 0; a < 3; a++) fwd[a] -= up[a] * d;
        v_normalize(fwd);
        v_cross(up, fwd, lat);
        v_normalize(lat);
    }
    memcpy(h->up, up, 12); memcpy(h->fwd, fwd, 12); memcpy(h->lat, lat, 12);
    h->pelvis = pelvis; h->spine0 = spine0 != chest ? spine0 : -1; h->chest = chest; h->neck = neck >= 0 ? neck : head; h->head = neck >= 0 ? head : -1;
    for (int s = 0; s < 2; s++) {
        float d[3];
        v_sub(&k->pos[arms[s] * 3], &k->pos[pelvis * 3], d);
        int side = v_dot(d, lat) > 0 ? 0 : 1;
        const int* ch = chain[s];
        int c0 = cl[s] >= 3 ? cl[s] - 3 : 0;
        h->upper[side] = ch[c0];
        h->lower[side] = ch[c0 + 1];
        h->hand[side] = c0 + 2 < cl[s] ? ch[c0 + 2] : -1;
        int t = -1;
        if (h->hand[side] >= 0) {
            MAIN(h->hand[side], t);
            for (int c = 0; c < nk[h->hand[side]]; c++) { int q = kids[h->hand[side] * 16 + c]; if (name_has(skel_name(k, q), (const char* const[]){ "middle", NULL })) t = q; }   /* the hand's line: to the middle finger, as the table measures it */
        }
        h->tip[side] = t;
        v_sub(&k->pos[legs[s] * 3], &k->pos[pelvis * 3], d);
        side = v_dot(d, lat) > 0 ? 0 : 1;
        h->thigh[side] = legch[s][0]; h->calf[side] = legch[s][1]; h->foot[side] = legch[s][2]; h->toe[side] = ll[s] >= 4 ? legch[s][3] : -1;
    }
    ok = h->upper[0] >= 0 && h->upper[1] >= 0 && h->thigh[0] >= 0 && h->thigh[1] >= 0;
#undef BRANCH
#undef MAJOR
#undef FIND_BRANCH
#undef MAIN
done:
    free(skip); free(reach); free(order); free(nk); free(kids);
    return ok;
}

enum { HR_PELVIS, HR_SPINE, HR_CHEST, HR_NECK, HR_UPPERARM, HR_LOWERARM, HR_HAND, HR_THIGH, HR_CALF, HR_FOOT, HR_COUNT };
/* Dempster via Winter (docs/ragdolls.md section 2); no part under 1.25 % of the total */
static const float HUM_FRACTION[HR_COUNT] = { 0.142f, 0.139f, 0.216f, 0.081f, 0.028f, 0.016f, 0.006f, 0.100f, 0.0465f, 0.0145f };
/* joint table (docs/ragdolls.md section 3; the same numbers as tools/ragdoll/humanoid-ragdoll.mjs JOINTS):
   cone: centre as (out, up, fwd) or bone (all 0), flex axis (out, up, fwd), swingZ, swingY, twist min / max;
   hinge: min, max; friction torque N m for an 80 kg, 1.8 m body */
typedef struct { int hinge; float centre[3], flex[3], swing_z, swing_y, tmin, tmax, friction; } hum_joint;
static const hum_joint HUM_JOINT[HR_COUNT] = {
    [HR_SPINE]    = { 0, { 0, 1, 0.09f },  { 1, 0, 0 }, 20, 12, -10, 10, 12 },
    [HR_CHEST]    = { 0, { 0, 1, 0.12f },  { 1, 0, 0 }, 22, 15, -18, 18, 12 },
    [HR_NECK]     = { 0, { 0, 1, 0.09f },  { 1, 0, 0 }, 35, 30, -50, 50, 4 },
    [HR_UPPERARM] = { 0, { 0.87f, 0, 0.5f }, { 0, 1, 0 }, 75, 85, -60, 60, 4 },
    [HR_LOWERARM] = { 1, { 0 }, { 0 }, 0, 0, 0, 135, 3 },
    [HR_HAND]     = { 0, { 0, 0, 0 },      { 0, 0, 1 }, 55, 20, -40, 40, 0.8f },
    [HR_THIGH]    = { 0, { 0.09f, -0.77f, 0.64f }, { 1, 0, 0 }, 60, 35, -25, 25, 9 },
    [HR_CALF]     = { 1, { 0 }, { 0 }, 0, 0, 0, 120, 6 },
    [HR_FOOT]     = { 1, { 0 }, { 0 }, 0, 0, -20, 40, 2 },
};

/* feet carry the whole body at a feet-first landing: 2 % (1.6 kg of 80), so the ankle's mass ratio stays near 2:1 */
static float hum_fraction(int role) { return role == HR_FOOT ? 0.02f : fmaxf(HUM_FRACTION[role], 0.0125f); }
static int cmp_float(const void* a, const void* b) { float x = *(const float*)a, y = *(const float*)b; return x < y ? -1 : x > y; }
static float percentile(float* v, uint32_t n, float p)
{
    if (!n) return 0;
    qsort(v, n, 4, cmp_float);
    uint32_t i = (uint32_t)(p * (float)n);
    return v[i < n ? i : n - 1];
}

typedef struct { float a[3], b[3]; } hum_seg;

static sg_result rg_generate_humanoid(const rg_skel* k, const rg_hum* h, const sg_scene_mesh_data* mesh, uint32_t max_parts, rg_src* out)
{
    memset(out, 0, sizeof *out);
    const float* U = h->up; const float* F = h->fwd; const float* L = h->lat;
#define JP(j) (&k->pos[(j) * 3])
    /* parts: role, bone, parent part, side (0 none / left, 1 right), segment end joint */
    typedef struct { int role, bone, parent, side, to; } hp;
    hp ps[16];
    int np = 0;
    ps[np++] = (hp){ HR_PELVIS, h->pelvis, -1, 0, -1 };
    int spine = -1;
    if (h->spine0 >= 0) { spine = np; ps[np++] = (hp){ HR_SPINE, h->spine0, 0, 0, h->chest }; }
    int chest = np;
    ps[np++] = (hp){ HR_CHEST, h->chest, spine >= 0 ? spine : 0, 0, h->neck };
    int neck = np;
    ps[np++] = (hp){ HR_NECK, h->neck, chest, 0, h->head };
    for (int s = 0; s < 2; s++) {
        int up_ = np;
        ps[np++] = (hp){ HR_UPPERARM, h->upper[s], chest, s, h->lower[s] };
        int lo_ = np;
        ps[np++] = (hp){ HR_LOWERARM, h->lower[s], up_, s, h->hand[s] };
        if (h->hand[s] >= 0) ps[np++] = (hp){ HR_HAND, h->hand[s], lo_, s, h->tip[s] };
    }
    for (int s = 0; s < 2; s++) {
        int th = np;
        ps[np++] = (hp){ HR_THIGH, h->thigh[s], 0, s, h->calf[s] };
        int ca = np;
        ps[np++] = (hp){ HR_CALF, h->calf[s], th, s, h->foot[s] };
        ps[np++] = (hp){ HR_FOOT, h->foot[s], ca, s, h->toe[s] };
    }
    if ((uint32_t)np > max_parts) return sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: the humanoid needs %d parts, the pool's ragdollParts is %u", np, max_parts);
    (void)neck;
    /* the mesh, if it is in the skeleton's bind space (most joints inside its box) */
    bool use_mesh = false;
    if (mesh && mesh->vertices && mesh->vertex_count >= 64) {
        uint32_t in = 0, tot = 0;
        float pad[3];
        for (int a = 0; a < 3; a++) pad[a] = 0.1f * (mesh->aabb_max[a] - mesh->aabb_min[a]);
        for (int i = 0; i < np; i++) {
            const float* p = JP(ps[i].bone);
            tot++;
            if (p[0] >= mesh->aabb_min[0] - pad[0] && p[0] <= mesh->aabb_max[0] + pad[0] && p[1] >= mesh->aabb_min[1] - pad[1] &&
                p[1] <= mesh->aabb_max[1] + pad[1] && p[2] >= mesh->aabb_min[2] - pad[2] && p[2] <= mesh->aabb_max[2] + pad[2]) in++;
        }
        use_mesh = in * 10 >= tot * 9;
    }
    /* height: the mesh's extent along up, else from the legs (thigh + shank = 0.49 of the body height) */
    float H;
    float bottom, top;
    if (use_mesh) {
        bottom = 1e30f; top = -1e30f;
        for (uint32_t i = 0; i < mesh->vertex_count; i++) { float y = v_dot(&mesh->vertices[i * 8], U); bottom = fminf(bottom, y); top = fmaxf(top, y); }
        H = top - bottom;
    } else {
        float legl = 0.5f * (j_dist(k, h->thigh[0], h->calf[0]) + j_dist(k, h->calf[0], h->foot[0]) + j_dist(k, h->thigh[1], h->calf[1]) + j_dist(k, h->calf[1], h->foot[1]));
        H = legl / 0.49f;
        bottom = fminf(v_dot(JP(h->foot[0]), U), v_dot(JP(h->foot[1]), U)) - 0.045f * H;
        top = bottom + H;
    }
    if (!(H > 1e-4f)) return sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: degenerate humanoid");
    float hs = H / 1.8f;   /* size relative to the 1.8 m body the tables are for */
    /* bind-pose vertices per part: nearest of the parts' bone segments (limb parts, torso, head) */
    hum_seg seg[16];
    for (int i = 0; i < np; i++) {
        memcpy(seg[i].a, JP(ps[i].bone), 12);
        if (ps[i].to >= 0) memcpy(seg[i].b, JP(ps[i].to), 12);
        else if (ps[i].role == HR_NECK) { for (int a = 0; a < 3; a++) seg[i].b[a] = seg[i].a[a] + U[a] * 0.12f * H; }
        else if (ps[i].role == HR_HAND) { for (int a = 0; a < 3; a++) seg[i].b[a] = seg[i].a[a]; }
        else if (ps[i].role == HR_FOOT) { for (int a = 0; a < 3; a++) seg[i].b[a] = seg[i].a[a] + F[a] * 0.1f * H; }
        else memcpy(seg[i].b, seg[i].a, 12);
    }
    /* torso segments for the vertex ownership lie across the body (pelvis: hip to hip; chest: most of the shoulder
       span; lower spine: between), so flanks and shoulders are torso and not the nearest limb's */
    {
        float hip = 0.5f * fabsf(v_dot(JP(h->thigh[0]), L) - v_dot(JP(h->thigh[1]), L));
        float sho = 0.5f * fabsf(v_dot(JP(h->upper[0]), L) - v_dot(JP(h->upper[1]), L));
        for (int i = 0; i < np; i++) {
            if (ps[i].role != HR_PELVIS && ps[i].role != HR_SPINE && ps[i].role != HR_CHEST) continue;
            const float* o = JP(ps[i].bone);
            float yb = ps[i].to >= 0 ? v_dot(JP(ps[i].to), U) : v_dot(o, U) + 0.1f * H, y = 0.5f * (v_dot(o, U) + yb);
            float hw = ps[i].role == HR_PELVIS ? hip : ps[i].role == HR_CHEST ? 0.8f * sho : 0.5f * (hip + 0.8f * sho);
            if (ps[i].role == HR_PELVIS) y = 0.5f * (v_dot(JP(h->thigh[0]), U) + v_dot(o, U));
            for (int a = 0; a < 3; a++) {
                float c = o[a] + U[a] * (y - v_dot(o, U));
                seg[i].a[a] = c - L[a] * hw;
                seg[i].b[a] = c + L[a] * hw;
            }
        }
    }
    uint32_t nv = use_mesh ? mesh->vertex_count : 0;
    int* own = nv ? malloc((size_t)nv * sizeof(int)) : NULL;
    float* tmp = nv ? malloc((size_t)nv * 4) : NULL;
    if (nv && (!own || !tmp)) { free(own); free(tmp); return sg_fail(SG_ERROR, "ragdoll: out of memory"); }
    for (uint32_t v = 0; v < nv; v++) {
        const float* p = &mesh->vertices[v * 8];
        float best = 1e30f;
        own[v] = -1;
        for (int i = 0; i < np; i++) { float d = seg_dist(p, p, seg[i].a, seg[i].b); if (d < best) { best = d; own[v] = i; } }
    }
    out->space = SG_PHYSICS_SPACE_SGPU;
    out->flags = SG_RAGDOLL_SELF_COLLIDE;
    out->parts = calloc((size_t)np, sizeof *out->parts);
    out->joints = calloc((size_t)np, sizeof *out->joints);
    if (!out->parts || !out->joints) { free(own); free(tmp); src_free(out); return sg_fail(SG_ERROR, "ragdoll: out of memory"); }
    float M = 80.0f * hs * hs * hs, fsum = 0;
    for (int i = 0; i < np; i++) fsum += hum_fraction(ps[i].role);
    out->total_mass = M;
    sg_result r = SG_OK;
    for (int i = 0; i < np && r == SG_OK; i++) {
        const hp* P = &ps[i];
        rg_part_src* p = &out->parts[out->part_count++];
        snprintf(p->bone, sizeof p->bone, "%s", skel_name(k, P->bone));
        memcpy(p->pos, JP(P->bone), 12);
        p->rot[3] = 1;   /* part frame: at the bone's joint, model axes */
        p->mass = M * hum_fraction(P->role) / fsum;
        p->lin = 0.05f; p->ang = P->role == HR_HAND || P->role == HR_FOOT ? 2.0f : P->role == HR_LOWERARM ? 1.0f : 0.5f; p->fric = 0.8f;   /* the light ends whip least with some air drag */
        bool head = P->role == HR_NECK;
        p->shapes = calloc(head ? 2 : 1, sizeof *p->shapes);
        if (!p->shapes) { r = sg_fail(SG_ERROR, "ragdoll: out of memory"); break; }
        p->shape_count = head ? 2 : 1;
        sg_physics_child* c = &p->shapes[0];
        c->size = sizeof *c;
        const float* o = p->pos;
        /* this part's vertices relative to the part origin */
        uint32_t cnt = 0;
#define FOR_OWN(body) for (uint32_t v = 0; v < nv; v++) if (own[v] == i) { float q[3]; v_sub(&mesh->vertices[v * 8], o, q); body }
        FOR_OWN(cnt++;)
        bool fit = cnt >= 24;
        if (P->role == HR_UPPERARM || P->role == HR_LOWERARM || P->role == HR_THIGH || P->role == HR_CALF) {
            float d[3];
            v_sub(JP(P->to), o, d);
            float len = v_len(d);
            v_normalize(d);
            static const float DEF_R[HR_COUNT] = { [HR_UPPERARM] = 0.05f, [HR_LOWERARM] = 0.042f, [HR_THIGH] = 0.075f, [HR_CALF] = 0.055f };
            float off[3] = { 0, 0, 0 }, rad = DEF_R[P->role] * hs;
            if (fit) {
                /* the line through the middle of the flesh, radius = 75th percentile of the distance to it */
                uint32_t m = 0;
                FOR_OWN({ float t = v_dot(q, d) / len; if (t > 0.15f && t < 0.85f) { for (int a = 0; a < 3; a++) off[a] += q[a] - d[a] * v_dot(q, d); m++; } })
                if (m >= 12) {
                    for (int a = 0; a < 3; a++) off[a] /= (float)m;
                    uint32_t w = 0;
                    FOR_OWN({ float t = v_dot(q, d) / len; if (t > 0.15f && t < 0.85f) { float e[3]; for (int a = 0; a < 3; a++) e[a] = q[a] - d[a] * v_dot(q, d) - off[a]; if (v_len(e) < 0.6f * len) tmp[w++] = v_len(e); } })
                    rad = percentile(tmp, w, 0.5f) + 0.01f * hs;   /* the median: armour plates and pouches near a limb do not set its size */
                } else memset(off, 0, 12);
            }
            rad = fminf(fmaxf(rad, 0.12f * len), 0.45f * len);
            if (P->role == HR_THIGH) {   /* the thighs must not overlap at the crotch: overlapping parts never collide, and
                                            legs that cannot collide pass through each other */
                float hip = fabsf(v_dot(JP(h->thigh[0]), L) - v_dot(JP(h->thigh[1]), L));
                rad = fminf(rad, 0.47f * hip);
            }
            float inset = 0.75f * rad;
            c->shape = SG_PHYSICS_SHAPE_CAPSULE;
            c->dims[0] = rad;
            for (int a = 0; a < 3; a++) { c->capsule_a[a] = off[a] + d[a] * inset; c->capsule_b[a] = off[a] + d[a] * (len - inset); }
        } else if (P->role == HR_PELVIS || P->role == HR_SPINE || P->role == HR_CHEST) {
            /* a capsule lying across the body over the part's vertical band */
            float y0 = v_dot(o, U), lo, hi;
            if (P->role == HR_PELVIS) { float hc = 0.5f * (v_dot(JP(h->thigh[0]), U) + v_dot(JP(h->thigh[1]), U)); lo = hc - 0.05f * H; hi = h->spine0 >= 0 ? v_dot(JP(h->spine0), U) : v_dot(JP(h->chest), U); }
            else if (P->role == HR_SPINE) { lo = y0; hi = v_dot(JP(h->chest), U); }
            else { lo = y0; hi = fmaxf(v_dot(JP(h->neck), U), lo + 0.1f * H); hi = fminf(hi, lo + 0.2f * H); }
            if (hi < lo + 0.04f * H) hi = lo + 0.04f * H;
            float span = hi - lo, cy = 0.5f * (lo + hi);
            float cz = 0, depth = (P->role == HR_CHEST ? 0.11f : 0.10f) * hs, halfw = (P->role == HR_PELVIS ? 0.17f : P->role == HR_SPINE ? 0.15f : 0.18f) * hs;
            float cx = v_dot(o, L);   /* the midline */
            if (use_mesh) {
                uint32_t m = 0;
                for (uint32_t v = 0; v < nv; v++) { const float* q = &mesh->vertices[v * 8]; float y = v_dot(q, U); if (y > lo && y < hi) { cz += v_dot(q, F); m++; } }
                if (m >= 24) {
                    cz /= (float)m;
                    uint32_t w = 0;
                    for (uint32_t v = 0; v < nv; v++) { const float* q = &mesh->vertices[v * 8]; float y = v_dot(q, U); if (y > lo && y < hi) tmp[w++] = fabsf(v_dot(q, F) - cz); }
                    depth = percentile(tmp, w, 0.75f) + 0.01f * hs;
                    w = 0;
                    for (uint32_t v = 0; v < nv; v++) { const float* q = &mesh->vertices[v * 8]; float y = v_dot(q, U); if (y > lo && y < hi) tmp[w++] = fabsf(v_dot(q, L) - cx); }
                    halfw = percentile(tmp, w, 0.9f);
                } else cz = v_dot(o, F);
            } else cz = v_dot(o, F);
            float rad = fminf(fmaxf(0.5f * span, depth), 0.56f * span) * 0.98f;
            if (P->role == HR_CHEST) { float sh = 0.5f * fabsf(v_dot(JP(h->upper[0]), L) - v_dot(JP(h->upper[1]), L)); halfw = fminf(halfw, 0.95f * sh); }
            if (P->role == HR_PELVIS) { float hip = 0.5f * fabsf(v_dot(JP(h->thigh[0]), L) - v_dot(JP(h->thigh[1]), L)); halfw = fminf(fmaxf(halfw, hip), 2.2f * hip); }
            float w = fmaxf(halfw - rad, 0.01f * hs);
            float ctr[3];
            for (int a = 0; a < 3; a++) ctr[a] = L[a] * cx + U[a] * cy + F[a] * cz - o[a];
            c->shape = SG_PHYSICS_SHAPE_CAPSULE;
            c->dims[0] = rad;
            for (int a = 0; a < 3; a++) { c->capsule_a[a] = ctr[a] - L[a] * w; c->capsule_b[a] = ctr[a] + L[a] * w; }
        } else if (head) {
            /* a sphere for the skull and a capsule for the neck */
            const float* hp_ = h->head >= 0 ? JP(h->head) : o;
            float hy = v_dot(hp_, U), topY = fminf(top, hy + 0.14f * H), rad = 0.062f * H, cz = v_dot(hp_, F) + 0.01f * H;
            if (use_mesh) {
                uint32_t w = 0;
                float zs = 0;
                for (uint32_t v = 0; v < nv; v++) { const float* q = &mesh->vertices[v * 8]; if (own[v] == i && v_dot(q, U) > hy) { tmp[w++] = v_dot(q, U); zs += v_dot(q, F); } }
                if (w >= 24) {
                    cz = zs / (float)w;
                    topY = percentile(tmp, w, 0.9f);
                    uint32_t m = 0;
                    for (uint32_t v = 0; v < nv; v++) { const float* q = &mesh->vertices[v * 8]; if (own[v] == i && v_dot(q, U) > hy) { float dx = v_dot(q, L) - v_dot(hp_, L), dz = v_dot(q, F) - cz; tmp[m++] = sqrtf(dx * dx + dz * dz); } }
                    rad = percentile(tmp, m, 0.75f);
                }
            }
            rad = fminf(fmaxf(fminf(rad, 0.55f * (topY - hy)), 0.045f * H), 0.07f * H);
            float ctr[3], hc[3];
            for (int a = 0; a < 3; a++) { ctr[a] = hp_[a] + U[a] * (topY - rad - hy) + F[a] * (cz - v_dot(hp_, F)) - o[a]; hc[a] = hp_[a] - o[a]; }
            c->shape = SG_PHYSICS_SHAPE_SPHERE;
            c->dims[0] = rad;
            memcpy(c->center, ctr, 12);
            sg_physics_child* c2 = &p->shapes[1];
            c2->size = sizeof *c2;
            c2->shape = SG_PHYSICS_SHAPE_CAPSULE;
            c2->dims[0] = 0.55f * rad;
            for (int a = 0; a < 3; a++) { c2->capsule_a[a] = U[a] * 0.3f * rad; c2->capsule_b[a] = hc[a]; }
            if (v_len(hc) < 0.4f * rad) for (int a = 0; a < 3; a++) c2->capsule_b[a] = U[a] * 0.4f * rad;
        } else if (P->role == HR_HAND) {
            float d[3];
            if (P->to >= 0) v_sub(JP(P->to), o, d); else v_sub(o, JP(h->lower[P->side]), d);
            v_normalize(d);
            float far = 0.1f * H * 0.5f;
            if (fit) { uint32_t w = 0; FOR_OWN(tmp[w++] = v_dot(q, d);) far = fmaxf(percentile(tmp, w, 0.9f), 0.02f * H); }
            else if (P->to >= 0) far = 1.9f * j_dist(k, P->to, P->bone);
            float rad = fmaxf(fminf(far * 0.3f, 0.05f * hs), 0.025f * hs);
            c->shape = SG_PHYSICS_SHAPE_CAPSULE;
            c->dims[0] = rad;
            for (int a = 0; a < 3; a++) { c->capsule_a[a] = d[a] * rad * 0.6f; c->capsule_b[a] = d[a] * fmaxf(far - rad, rad); }
        } else {   /* foot: a box from the heel to the toes, its bottom on the sole, in the body's axes */
            float sole = bottom, ay = v_dot(o, U), toeF = P->to >= 0 ? v_dot(JP(P->to), F) - v_dot(o, F) : 0.13f * hs;
            float lo3[3] = { -0.05f * hs, sole - ay, -0.07f * hs }, hi3[3] = { 0.05f * hs, 0.0f, toeF + 0.06f * hs };   /* (lat, up, fwd) */
            if (fit) {
                uint32_t w;
                w = 0; FOR_OWN(tmp[w++] = v_dot(q, L);) lo3[0] = percentile(tmp, w, 0.05f); w = 0; FOR_OWN(tmp[w++] = v_dot(q, L);) hi3[0] = percentile(tmp, w, 0.95f);
                w = 0; FOR_OWN(tmp[w++] = v_dot(q, U);) lo3[1] = fminf(percentile(tmp, w, 0.02f), sole - ay + 0.01f * hs); w = 0; FOR_OWN(tmp[w++] = v_dot(q, U);) hi3[1] = fminf(percentile(tmp, w, 0.9f), 0.02f * hs);
                w = 0; FOR_OWN(tmp[w++] = v_dot(q, F);) lo3[2] = percentile(tmp, w, 0.03f); w = 0; FOR_OWN(tmp[w++] = v_dot(q, F);) hi3[2] = percentile(tmp, w, 0.97f);
            }
            hi3[1] = fmaxf(hi3[1], lo3[1] + 0.03f * hs);
            float size[3], ctr[3];
            for (int a = 0; a < 3; a++) size[a] = fmaxf(hi3[a] - lo3[a], 0.02f * hs);
            for (int a = 0; a < 3; a++) ctr[a] = L[a] * 0.5f * (lo3[0] + hi3[0]) + U[a] * 0.5f * (lo3[1] + hi3[1]) + F[a] * 0.5f * (lo3[2] + hi3[2]);
            float m[16] = { L[0], L[1], L[2], 0, U[0], U[1], U[2], 0, F[0], F[1], F[2], 0, 0, 0, 0, 1 }, t3[3], bq[4];
            m_rigid(m, t3, bq);
            c->shape = SG_PHYSICS_SHAPE_BOX;
            memcpy(c->dims, size, 12);
            memcpy(c->center, ctr, 12);
            bool ident = fabsf(bq[3]) > 0.99999f;
            if (!ident) memcpy(c->rotation, bq, 16); else { c->rotation[0] = c->rotation[1] = c->rotation[2] = 0; c->rotation[3] = 1; }
        }
#undef FOR_OWN
    }
    /* joints */
    for (int i = 1; i < np && r == SG_OK; i++) {
        const hp* P = &ps[i];
        const hum_joint* T = &HUM_JOINT[P->role];
        rg_joint_src* j = &out->joints[out->joint_count++];
        j->a = (uint32_t)P->parent;
        j->b = (uint32_t)i;
        const float* at = JP(P->bone);
        const float* pat = out->parts[P->parent].pos;
        float cd[3], pd[3];
        if (P->to >= 0) v_sub(JP(P->to), at, cd);
        else if (P->role == HR_HAND) v_sub(at, JP(h->lower[P->side]), cd);
        else memcpy(cd, U, 12);
        if (P->role == HR_SPINE || P->role == HR_CHEST) memcpy(cd, U, 12);
        if (P->role == HR_FOOT && P->to < 0) memcpy(cd, F, 12);
        v_normalize(cd);
        v_sub(at, pat, pd);
        if (!v_normalize(pd)) memcpy(pd, cd, 12);
        float f1[4], f2[4];
        if (T->hinge) {
            float axis[3];
            if (P->role == HR_LOWERARM) {
                /* the elbow bends forward: axis = upper arm x forward, or the bind pose's own bend when there is one */
                float ua[3]; memcpy(ua, pd, 12);
                /* the elbow's axis is not square to the body: measured on the Sidekick rig's run clip it is tipped 13
                   degrees (left arm, T-pose: 0.15 out, -0.96 up, -0.22 forward; mirrored on the right), squared to
                   the upper arm */
                float sg = P->side ? -1.0f : 1.0f;
                for (int a = 0; a < 3; a++) axis[a] = 0.15f * L[a] - 0.96f * U[a] * sg - 0.22f * F[a] * sg;
                /* exactly the table's axis (tools/ragdoll/humanoid-ragdoll.mjs JOINTS.lowerarm, mirrored as a rotation
                   axis: (x, -y, -z)); the frames below square the bone to it. Only an arm bound along that axis (no
                   plane to bend in) falls back to upper arm x forward */
                float da = v_dot(axis, ua);
                if (fabsf(da) > 0.95f * v_len(axis)) v_cross(ua, F, axis);
                if (!v_normalize(axis)) { memcpy(axis, U, 12); if (P->side) for (int a = 0; a < 3; a++) axis[a] = -axis[a]; }
            } else memcpy(axis, L, 12);   /* knees and ankles: about the body's left axis, flexion positive */
            float x2[3], x1[3], t[3];
            v_cross(axis, cd, t); v_cross(t, axis, x2);
            v_cross(axis, pd, t); v_cross(t, axis, x1);
            q_frame(x2, axis, f2);
            if (P->role == HR_FOOT || v_len(x1) < 1e-4f) memcpy(f1, f2, 16); else q_frame(x1, axis, f1);
            j->type = SG_RAGDOLL_JOINT_HINGE;
            j->tmin = T->tmin; j->tmax = T->tmax;
        } else {
            float side = P->side ? -1.0f : 1.0f, centre[3], flex[3];
            bool bone = T->centre[0] == 0 && T->centre[1] == 0 && T->centre[2] == 0;
            for (int a = 0; a < 3; a++) {
                centre[a] = bone ? cd[a] : L[a] * T->centre[0] * side + U[a] * T->centre[1] + F[a] * T->centre[2];
                flex[a] = L[a] * T->flex[0] + U[a] * T->flex[1] + F[a] * T->flex[2];
            }
            v_normalize(centre);
            q_frame(centre, flex, f1);
            q_frame(cd, flex, f2);
            j->type = SG_RAGDOLL_JOINT_BALL;
            j->swing = T->swing_y; j->swing_z = T->swing_z; j->tmin = T->tmin; j->tmax = T->tmax;
        }
        /* frames: positions in the part frames (model axes at the part's bone) */
        for (int a = 0; a < 3; a++) { j->fa_p[a] = at[a] - pat[a]; j->fb_p[a] = 0; }
        memcpy(j->fa_q, f1, 16);
        memcpy(j->fb_q, f2, 16);
        j->friction = T->friction * hs * hs * hs * hs * hs;
        /* a drive toward the animated pose, off (strength 0) until animation as code turns it on (pose.Ragdoll(mask,
           weight, drive)): 8 Hz, critically damped, at most 12x the friction torque (docs/ragdolls.md section 4) */
        j->drive_hz = 8.0f; j->drive_zeta = 1.0f; j->drive_max = 12.0f * j->friction;
    }
    free(own); free(tmp);
#undef JP
    if (r != SG_OK) { src_free(out); return r; }
    if (getenv("SGPU_RAGDOLL_DEBUG")) {
        printf("ragdoll generator: humanoid, height %.3f m (%s), %u parts, %u joints, %.1f kg; up (%.2f %.2f %.2f) forward (%.2f %.2f %.2f)\n",
               H, use_mesh ? "mesh" : "legs", out->part_count, out->joint_count, M, U[0], U[1], U[2], F[0], F[1], F[2]);
        for (uint32_t i = 0; i < out->part_count; i++) {
            const sg_physics_child* c = &out->parts[i].shapes[0];
            printf("  part %2u %-20s %5.2f kg %s r %.3f\n", i, out->parts[i].bone, out->parts[i].mass,
                   c->shape == SG_PHYSICS_SHAPE_CAPSULE ? "capsule" : c->shape == SG_PHYSICS_SHAPE_BOX ? "box    " : "sphere ", c->dims[0]);
        }
        for (uint32_t i = 0; i < out->joint_count; i++) {
            const rg_joint_src* j = &out->joints[i];
            printf("  joint %2u -> %2u %s %.0f..%.0f swing %.0f / %.0f friction %.2f\n", j->a, j->b, j->type == SG_RAGDOLL_JOINT_HINGE ? "hinge" : "cone ",
                   j->tmin, j->tmax, j->swing, j->swing_z, j->friction);
        }
    }
    src_hash(out);
    return SG_OK;
}

static void desc_free(rg_desc* d) { free(d->parts); free(d->joints); free(d->map); memset(d, 0, sizeof *d); }

static sg_result rg_compile(const rg_src* s, sg_scene* scene, uint32_t skeleton, const rg_skel* k, uint32_t block_size,
                            sgp_rag_shape_fn fn, void* user, rg_desc* out)
{
    memset(out, 0, sizeof *out);
    uint32_t np = s->part_count < block_size ? s->part_count : block_size;
    if (s->part_count > block_size)
        sg_log(NULL, SG_LOG_WARN, "ragdoll: %u parts, the pool's ragdollParts is %u: extra parts dropped", s->part_count, block_size);
    out->skeleton = skeleton;
    out->flags = (s->flags & SG_RAGDOLL_SELF_COLLIDE) ? RGD_SELF : 0;
    out->map_count = k->n;
    out->parts = calloc((size_t)(np ? np : 1) * RGP_WORDS4 * 4, 4);
    out->joints = calloc((size_t)(s->joint_count ? s->joint_count : 1) * RGJ_WORDS4 * 4, 4);
    out->map = malloc((size_t)k->n * 4);
    int* idx = malloc((size_t)(s->part_count ? s->part_count : 1) * sizeof(int));     /* source part → compiled part */
    float* body = malloc((size_t)(s->part_count ? s->part_count : 1) * 7 * 4);       /* body frame, model space */
    float* mass = calloc(s->part_count ? s->part_count : 1, 4);
    rg_seg* seg = calloc(s->part_count ? s->part_count : 1, sizeof *seg);   /* by compiled part */
    if (!out->parts || !out->joints || !out->map || !idx || !body || !mass || !seg) { free(idx); free(body); free(mass); free(seg); desc_free(out); return sg_fail(SG_ERROR, "ragdoll: out of memory"); }
    for (uint32_t j = 0; j < k->n; j++) out->map[j] = SGP_NONE;

    /* parent part of each source part (from the joints), for ordering and filtering */
    int* par = malloc((size_t)(s->part_count ? s->part_count : 1) * sizeof(int));
    if (!par) { free(idx); free(body); free(mass); free(seg); desc_free(out); return sg_fail(SG_ERROR, "ragdoll: out of memory"); }
    for (uint32_t i = 0; i < s->part_count; i++) { par[i] = -1; idx[i] = -1; }
    for (uint32_t i = 0; i < s->joint_count; i++) if (s->joints[i].b < s->part_count && s->joints[i].a < s->part_count && par[s->joints[i].b] < 0) par[s->joints[i].b] = (int)s->joints[i].a;
    /* order: roots first (the first root becomes part 0, the one the instance follows), then breadth first */
    uint32_t* order = malloc((size_t)(s->part_count ? s->part_count : 1) * 4);
    uint32_t no = 0;
    for (uint32_t i = 0; order && i < s->part_count; i++) if (par[i] < 0) order[no++] = i;
    for (uint32_t h = 0; order && h < no; h++)
        for (uint32_t i = 0; i < s->part_count; i++) if (par[i] == (int)order[h]) order[no++] = i;
    for (uint32_t i = 0; order && i < s->part_count && no < s->part_count; i++) {   /* cycles: append the rest */
        bool in = false;
        for (uint32_t q = 0; q < no; q++) if (order[q] == i) { in = true; break; }
        if (!in) order[no++] = i;
    }

    sg_result r = order ? SG_OK : sg_fail(SG_ERROR, "ragdoll: out of memory");
    uint32_t pc = 0;
    float total = 0;
    for (uint32_t oi = 0; r == SG_OK && oi < no && pc < np; oi++) {
        uint32_t i = order[oi];
        const rg_part_src* p = &s->parts[i];
        int32_t jn = p->bone[0] ? sg_scene_skeleton_joint_find(scene, skeleton, p->bone) : -1;
        if (jn < 0 || (uint32_t)jn >= k->n) { sg_log(NULL, SG_LOG_WARN, "ragdoll: bone '%s' not in skeleton %u (part skipped)", p->bone, skeleton); continue; }
        if (!p->shape_count) { sg_log(NULL, SG_LOG_WARN, "ragdoll: part '%s' has no shapes (skipped)", p->bone); continue; }
        /* the part's body through the module's converter: a plain shape, or a compound */
        sg_physics_body in;
        memset(&in, 0, sizeof in);
        in.size = sizeof in;
        in.type = SG_PHYSICS_TYPE_DYNAMIC;
        memcpy(in.position, p->pos, 12);
        memcpy(in.rotation, p->rot, 16);
        in.instance_slot = SG_PHYSICS_NONE;
        const sg_physics_child* c0 = &p->shapes[0];
        bool rotated_box = c0->shape == SG_PHYSICS_SHAPE_BOX && (c0->rotation[0] != 0 || c0->rotation[1] != 0 || c0->rotation[2] != 0);
        if (p->shape_count == 1 && !rotated_box) {
            in.shape = c0->shape;
            memcpy(in.center, c0->center, 12);
            memcpy(in.dims, c0->dims, 12);
            memcpy(in.capsule_a, c0->capsule_a, 12);
            memcpy(in.capsule_b, c0->capsule_b, 12);
            in.mesh_vertices = c0->hull_points;
            in.mesh_vertex_count = c0->hull_point_count;
            in.mesh_vertex_stride = 3;
        } else {
            in.shape = SG_PHYSICS_SHAPE_COMPOUND;
            in.children = p->shapes;
            in.child_count = p->shape_count;
        }
        sg_physics_body_desc bd;
        float hv = 0;
        r = fn(user, &in, s->space, &bd, &hv);
        if (r != SG_OK) break;
        /* body in the joint's bind frame (rigid part of the bind matrix; model units) */
        float jt[3], jq[4], cj[4];
        m_rigid(&k->bind[jn * 16], jt, jq);
        q_conj(jq, cj);
        if (getenv("SGPU_RAGDOLL_DEBUG")) {
            float pp[3], pq[4];
            cv_p(s->space, p->pos, pp);
            cv_q(s->space, p->rot, pq);
            printf("  compile %-20s part (%.3f %.3f %.3f | %.2f %.2f %.2f %.2f) bind (%.3f %.3f %.3f | %.2f %.2f %.2f %.2f) body (%.3f %.3f %.3f)\n",
                   p->bone, pp[0], pp[1], pp[2], pq[0], pq[1], pq[2], pq[3], jt[0], jt[1], jt[2], jq[0], jq[1], jq[2], jq[3],
                   bd.position[0], bd.position[1], bd.position[2]);
        }
        float rel[3] = { bd.position[0] - jt[0], bd.position[1] - jt[1], bd.position[2] - jt[2] }, lp[3], lq[4], bq[4];
        q_invrot(jq, rel, lp);
        q_norm(bd.rotation, bq);
        q_mul(cj, bq, lq);
        float vol = shape_volume(&bd, hv);
        float m = p->mass > 0 ? p->mass : RG_DENSITY * vol;
        bool fixed = bd.shape == SG_PHYSICS_HULL || bd.shape == SG_PHYSICS_COMPOUND;
        float* w = (float*)&out->parts[(size_t)pc * RGP_WORDS4 * 4];
        uint32_t* u = &out->parts[(size_t)pc * RGP_WORDS4 * 4];
        u[0] = (uint32_t)jn;
        u[1] = 127;   /* parent part: filled below */
        u[2] = bd.shape;
        w[3] = m > 0 ? m : -RG_DENSITY;
        if (fixed) { w[4] = (float)bd.mesh_id; w[5] = 0; w[6] = 0; } else memcpy(&w[4], bd.dims, 12);
        w[7] = p->fric > 0 ? p->fric : RG_DEF_FRICTION;
        memcpy(&w[8], lp, 12);
        w[11] = p->lin > 0 ? p->lin : RG_DEF_LIN_DAMP;
        memcpy(&w[12], lq, 16);
        w[16] = p->ang > 0 ? p->ang : RG_DEF_ANG_DAMP;
        w[17] = 0.0f;   /* restitution */
        w[18] = 1.0f;   /* gravity scale */
        u[19] = fixed ? RGP_FIXED_SIZE : 0;
        memcpy(&body[i * 7], bd.position, 12);
        memcpy(&body[i * 7 + 3], bq, 16);
        mass[i] = m;
        total += m > 0 ? m : 0;
        part_seg(&bd, hv, &seg[pc]);
        idx[i] = (int)pc;
        if (out->map[jn] == SGP_NONE) out->map[jn] = pc;
        pc++;
    }
    out->part_count = pc;
    if (r == SG_OK && !pc) r = sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: no part matched skeleton %u", skeleton);
    /* generated: no part lighter than 1/8 of the heaviest (light links between heavy ones converge poorly) */
    if (r == SG_OK && (s->flags & RG_GENERATED)) {
        float mx = 0;
        for (uint32_t q = 0; q < pc; q++) mx = fmaxf(mx, ((float*)&out->parts[(size_t)q * RGP_WORDS4 * 4])[3]);
        for (uint32_t q = 0; q < pc; q++) { float* w = (float*)&out->parts[(size_t)q * RGP_WORDS4 * 4]; if (w[3] > 0 && w[3] < mx / 8) w[3] = mx / 8; }
    }
    /* total mass */
    if (r == SG_OK && s->total_mass > 0 && total > 0) {
        float f = s->total_mass / total;
        for (uint32_t q = 0; q < pc; q++) { float* w = (float*)&out->parts[(size_t)q * RGP_WORDS4 * 4]; if (w[3] > 0) w[3] *= f; }
        total = s->total_mass;
    }
    /* light parts get more rotational inertia (up to 4x below 5 % of the body's mass): an iterative solver cannot hold a
       light, low-inertia hand or foot at its limits against the heavy chain behind it (Strunk: inertia can be raised 2 to
       4 times before anyone notices; Jolt's Ragdoll::Stabilize does the same) */
    for (uint32_t q = 0; r == SG_OK && q < pc; q++) {
        float* w = (float*)&out->parts[(size_t)q * RGP_WORDS4 * 4];
        w[22] = w[3] > 0 && total > 0 ? fminf(fmaxf(0.05f * total / w[3], 1.0f), 4.0f) : 1.0f;
    }
    /* joints */
    uint32_t jc = 0;
    for (uint32_t i = 0; r == SG_OK && i < s->joint_count; i++) {
        const rg_joint_src* j = &s->joints[i];
        if (j->a >= s->part_count || j->b >= s->part_count || idx[j->a] < 0 || idx[j->b] < 0 || j->a == j->b) continue;
        if (jc >= block_size) break;
        uint32_t A = (uint32_t)idx[j->a], B = (uint32_t)idx[j->b];
        uint32_t* ub = &out->parts[(size_t)B * RGP_WORDS4 * 4];
        if (ub[1] == 127 && A < 127) ub[1] = A;
        /* joint frames: part frame (model) ∘ frame ∘ axis → body local. The solver twists about its frame's local +X;
           the description's twist axis is the frame's X (ball) and its hinge axis the frame's Z, in the description's
           own space. After the s&box → physics axis change those are physics (0,0,-1) and (0,1,0) locally (sgpu: +X,
           +Z), so a fixed rotation taking +X there is appended to both frames (the relative rotation is unchanged). */
        const float H = 0.70710678f;
        float axis[4] = { 0, 0, 0, 1 };
        if (s->space == SG_PHYSICS_SPACE_SBOX) {
            if (j->type == SG_RAGDOLL_JOINT_HINGE) { axis[2] = H; axis[3] = H; }   /* +X → +Y: about Z by +90 */
            else { axis[1] = H; axis[3] = H; }                                      /* +X → -Z: about Y by +90 */
        } else if (j->type == SG_RAGDOLL_JOINT_HINGE) { axis[1] = -H; axis[3] = H; } /* +X → +Z: about Y by -90 */
        const uint32_t ids[2] = { j->a, j->b };
        const float* fp[2] = { j->fa_p, j->fb_p };
        const float* fq[2] = { j->fa_q, j->fb_q };
        float la[2][3], lf[2][4], dbg_p[2][3], dbg_q[2][4];
        for (int side = 0; side < 2; side++) {
            const rg_part_src* P = &s->parts[ids[side]];
            float ppos[3], prot[4], f_p[3], f_q[4];
            cv_p(s->space, P->pos, ppos);
            cv_q(s->space, P->rot, prot);
            cv_p(s->space, fp[side], f_p);
            cv_q(s->space, fq[side], f_q);
            q_mul(f_q, axis, f_q);
            float wp[3], wq[4];
            q_rot(prot, f_p, wp);
            for (int a = 0; a < 3; a++) wp[a] += ppos[a];
            q_mul(prot, f_q, wq);
            const float* bp = &body[ids[side] * 7];
            const float* bq = &body[ids[side] * 7 + 3];
            float rel[3] = { wp[0] - bp[0], wp[1] - bp[1], wp[2] - bp[2] }, cbq[4];
            q_invrot(bq, rel, la[side]);
            q_conj(bq, cbq);
            q_mul(cbq, wq, lf[side]);
            q_norm(lf[side], lf[side]);
            memcpy(dbg_p[side], wp, 12);
            memcpy(dbg_q[side], wq, 16);
        }
        if (getenv("SGPU_RAGDOLL_DEBUG")) {
            float gap[3] = { dbg_p[1][0] - dbg_p[0][0], dbg_p[1][1] - dbg_p[0][1], dbg_p[1][2] - dbg_p[0][2] }, ca[4], rq[4];
            q_conj(dbg_q[0], ca);
            q_mul(ca, dbg_q[1], rq);
            if (rq[3] < 0) for (int q = 0; q < 4; q++) rq[q] = -rq[q];
            float ex[3] = { 1, 0, 0 }, xa[3], xb[3];
            q_rot(dbg_q[0], ex, xa);
            q_rot(dbg_q[1], ex, xb);
            float c = xa[0] * xb[0] + xa[1] * xb[1] + xa[2] * xb[2];
            printf("  joint %-14s -> %-14s type %u bind gap %.4f m, swing at bind %.1f deg (limit %.0f), twist at bind %.1f deg (%.0f..%.0f)\n",
                   s->parts[j->a].bone, s->parts[j->b].bone, j->type, v_len(gap), acosf(fmaxf(-1, fminf(1, c))) / DEG, j->swing,
                   2 * atan2f(rq[0], rq[3]) / DEG, j->tmin, j->tmax);
            printf("      relative rotation in frame A: (%.3f %.3f %.3f %.3f)\n", rq[0], rq[1], rq[2], rq[3]);
        }
        float swing, tmin, tmax;
        uint32_t mode = 1;   /* twist limit on */
        uint32_t jflags = 0;
        if (j->type == SG_RAGDOLL_JOINT_HINGE) { swing = 0; jflags = SGP_JOINT_HINGE; tmin = j->tmin * DEG; tmax = j->tmax * DEG; }
        else if (j->type == SG_RAGDOLL_JOINT_FIXED) { swing = 0; jflags = SGP_JOINT_HINGE; tmin = 0; tmax = 0; }
        else {
            swing = (j->flags & SG_RAGDOLL_JOINT_NO_SWING_LIMIT) ? 0.0f : fmaxf(j->swing * DEG, 0.01f);
            tmin = j->tmin * DEG; tmax = j->tmax * DEG;
            if (j->flags & SG_RAGDOLL_JOINT_NO_TWIST_LIMIT) mode = 0;
        }
        if (tmin > tmax) { float t = tmin; tmin = tmax; tmax = t; }
        uint32_t* u = &out->joints[(size_t)jc * RGJ_WORDS4 * 4];
        float* w = (float*)u;
        u[0] = A; u[1] = B; u[2] = mode; w[3] = swing;
        memcpy(&w[4], la[0], 12); w[7] = tmin;
        memcpy(&w[8], la[1], 12); w[11] = tmax;
        memcpy(&w[12], lf[0], 16);
        memcpy(&w[16], lf[1], 16);
        u[20] = jflags;
        w[21] = j->type == SG_RAGDOLL_JOINT_BALL && j->swing_z > 0 && swing > 0 ? fmaxf(j->swing_z * DEG, 0.01f) : 0.0f;
        w[22] = j->friction > 0 ? j->friction : 0.0f;
        w[23] = 0.0f;                                   /* drive strength at the start: off until something turns it on */
        w[24] = j->drive_hz > 0 ? j->drive_hz : 0.0f;
        w[25] = j->drive_zeta > 0 ? j->drive_zeta : 1.0f;
        w[26] = j->drive_max > 0 ? j->drive_max : 0.0f;
        w[28] = w[29] = w[30] = 0.0f; w[31] = 1.0f;     /* target: the frames coincide (the joint's zero) until an animation sets it */
        /* jointed parts never collide */
        if (A < 64 && B < 64) {
            out->parts[(size_t)A * RGP_WORDS4 * 4 + 20 + (B >> 5)] |= 1u << (B & 31);
            out->parts[(size_t)B * RGP_WORDS4 * 4 + 20 + (A >> 5)] |= 1u << (A & 31);
        }
        jc++;
    }
    out->joint_count = jc;
    /* self collision: parts that overlap in the bind pose never collide (they would fight from the first step: thighs at
       the crotch, upper arms in the chest, a neck in the head), nor do the pairs the description lists */
    uint32_t masked = 0;
    for (uint32_t a = 0; r == SG_OK && a < pc && a < 64; a++)
        for (uint32_t b = a + 1; b < pc && b < 64; b++) {
            float d = seg_dist(seg[a].a, seg[a].b, seg[b].a, seg[b].b) - seg[a].r - seg[b].r;
            if (d >= 0.0f) continue;
            if (!(out->parts[(size_t)a * RGP_WORDS4 * 4 + 20 + (b >> 5)] & (1u << (b & 31)))) masked++;
            out->parts[(size_t)a * RGP_WORDS4 * 4 + 20 + (b >> 5)] |= 1u << (b & 31);
            out->parts[(size_t)b * RGP_WORDS4 * 4 + 20 + (a >> 5)] |= 1u << (a & 31);
        }
    for (uint32_t i = 0; r == SG_OK && i < s->no_collide_count; i++) {
        uint32_t sa = s->no_collide[i * 2], sb = s->no_collide[i * 2 + 1];
        if (sa >= s->part_count || sb >= s->part_count || idx[sa] < 0 || idx[sb] < 0) continue;
        uint32_t a = (uint32_t)idx[sa], b = (uint32_t)idx[sb];
        if (a >= 64 || b >= 64 || a == b) continue;
        out->parts[(size_t)a * RGP_WORDS4 * 4 + 20 + (b >> 5)] |= 1u << (b & 31);
        out->parts[(size_t)b * RGP_WORDS4 * 4 + 20 + (a >> 5)] |= 1u << (a & 31);
    }
    if (getenv("SGPU_RAGDOLL_DEBUG")) printf("  self collision %s, %u pair(s) left out for overlapping in the bind pose\n", (out->flags & RGD_SELF) ? "on" : "off", masked);
    free(idx); free(body); free(mass); free(par); free(order); free(seg);
    if (r != SG_OK) { desc_free(out); return r; }
    out->key = sg_hash64(&skeleton, 4, s->hash ^ ((uint64_t)block_size << 48));
    return SG_OK;
}

/* ------------------------------------------------------------------ registry */
sgp_ragdolls* sgp_ragdolls_create(sg_context* ctx)
{
    sgp_ragdolls* r = calloc(1, sizeof *r);
    if (r) r->ctx = ctx;
    return r;
}

static void release_buffers(sgp_ragdolls* r)
{
    if (r->has_asset) sg_buffer_destroy(r->ctx, &r->asset);
    if (r->has_slots) sg_buffer_destroy(r->ctx, &r->slots);
    r->has_asset = r->has_slots = false;
}

void sgp_ragdolls_destroy(sgp_ragdolls* r)
{
    if (!r) return;
    vkDeviceWaitIdle(r->ctx->device);
    release_buffers(r);
    for (uint32_t i = 0; i < r->desc_count; i++) desc_free(&r->descs[i]);
    for (uint32_t i = 0; i < r->ovr_count; i++) src_free(&r->ovr[i].src);
    free(r->descs);
    free(r->ovr);
    free(r->slot_desc);
    free(r->autostart);
    free(r);
}

uint32_t sgp_ragdolls_autostart(sgp_ragdolls* r, const uint32_t** ids)
{
    *ids = r ? r->autostart : NULL;
    return r ? r->autostart_count : 0;
}

sg_result sgp_ragdolls_set_override(sgp_ragdolls* r, uint32_t skeleton, const sg_ragdoll_desc* desc, bool* changed)
{
    *changed = false;
    rg_override* o = NULL;
    for (uint32_t i = 0; i < r->ovr_count; i++) if (r->ovr[i].skeleton == skeleton) o = &r->ovr[i];
    if (!desc) {
        if (o) { src_free(&o->src); *o = r->ovr[--r->ovr_count]; *changed = true; }
        return SG_OK;
    }
    rg_src s;
    sg_result res = src_from_api(desc, &s);
    if (res != SG_OK) return res;
    if (o && o->src.hash == s.hash) { src_free(&s); return SG_OK; }
    if (!o) {
        if (r->ovr_count == r->ovr_cap) {
            uint32_t cap = r->ovr_cap ? r->ovr_cap * 2 : 8;
            rg_override* n = realloc(r->ovr, cap * sizeof *n);
            if (!n) { src_free(&s); return sg_fail(SG_ERROR, "ragdoll: out of memory"); }
            r->ovr = n;
            r->ovr_cap = cap;
        }
        o = &r->ovr[r->ovr_count++];
        memset(o, 0, sizeof *o);
        o->skeleton = skeleton;
    } else {
        src_free(&o->src);
    }
    o->src = s;
    *changed = true;
    return SG_OK;
}

/* index of the compiled description of (source, skeleton), compiling it on first use */
static uint32_t desc_for(sgp_ragdolls* r, const rg_src* s, sg_scene* scene, uint32_t skeleton, const rg_skel* k, sgp_rag_shape_fn fn, void* user)
{
    uint64_t key = sg_hash64(&skeleton, 4, s->hash ^ ((uint64_t)r->block_size << 48));
    for (uint32_t i = 0; i < r->desc_count; i++) if (r->descs[i].key == key) return i;
    if (r->desc_count == r->desc_cap) {
        uint32_t cap = r->desc_cap ? r->desc_cap * 2 : 16;
        rg_desc* n = realloc(r->descs, cap * sizeof *n);
        if (!n) return SGP_NONE;
        r->descs = n;
        r->desc_cap = cap;
    }
    rg_desc d;
    if (rg_compile(s, scene, skeleton, k, r->block_size, fn, user, &d) != SG_OK) {
        sg_log(NULL, SG_LOG_WARN, "ragdoll (skeleton %u): %s", skeleton, sg_last_error());
        return SGP_NONE;
    }
    r->descs[r->desc_count] = d;
    return r->desc_count++;
}

static sg_result upload_asset(sgp_ragdolls* r)
{
    uint32_t parts = 0, joints = 0, maps = 0;
    for (uint32_t i = 0; i < r->desc_count; i++) { parts += r->descs[i].part_count; joints += r->descs[i].joint_count; maps += r->descs[i].map_count; }
    uint32_t part_base = 1 + 2 * r->desc_count;
    uint32_t joint_base = part_base + parts * RGP_WORDS4;
    uint32_t map_base = joint_base + joints * RGJ_WORDS4;
    uint32_t words = map_base * 4 + maps + 4;
    uint32_t* a = calloc(words, 4);
    if (!a) return sg_fail(SG_ERROR, "ragdoll: out of memory");
    a[0] = r->desc_count; a[1] = part_base; a[2] = joint_base; a[3] = map_base;
    uint32_t pf = 0, jf = 0, mf = 0;
    for (uint32_t i = 0; i < r->desc_count; i++) {
        const rg_desc* d = &r->descs[i];
        uint32_t* h = &a[(1 + 2 * i) * 4];
        h[0] = pf; h[1] = d->part_count; h[2] = jf; h[3] = d->joint_count;
        h[4] = mf; h[5] = d->map_count; h[6] = d->flags; h[7] = d->skeleton;
        memcpy(&a[(part_base + pf * RGP_WORDS4) * 4], d->parts, (size_t)d->part_count * RGP_WORDS4 * 16);
        memcpy(&a[(joint_base + jf * RGJ_WORDS4) * 4], d->joints, (size_t)d->joint_count * RGJ_WORDS4 * 16);
        memcpy(&a[map_base * 4 + mf], d->map, (size_t)d->map_count * 4);
        pf += d->part_count; jf += d->joint_count; mf += d->map_count;
    }
    if (r->has_asset) { sg_buffer_destroy(r->ctx, &r->asset); r->has_asset = false; }
    VkDeviceSize bytes = ((VkDeviceSize)words * 4 + 15) & ~(VkDeviceSize)15;
    sg_result res = sg_buffer_create(r->ctx, bytes, 0, SG_MEM_GPU, &r->asset);
    if (res == SG_OK) { r->has_asset = true; res = sg_immediate_upload(r->ctx, &r->asset, 0, a, (VkDeviceSize)words * 4); }
    free(a);
    return res;
}

static uint32_t slot_stride4(const sgp_ragdolls* r) { return RGS_WORDS4 + RGT_WORDS4 * r->block_size; }

/* slot buffer: keeps the GPU state of slots whose description is unchanged (blocking download, one-off) */
static sg_result upload_slots(sgp_ragdolls* r, const uint32_t* desc, uint32_t cap)
{
    uint32_t stride = slot_stride4(r);
    VkDeviceSize bytes = ((VkDeviceSize)RGH_WORDS4 + (VkDeviceSize)cap * stride) * 16;
    uint32_t* data = calloc((size_t)(bytes / 4), 4);
    if (!data) return sg_fail(SG_ERROR, "ragdoll: out of memory");
    sg_result res = SG_OK;
    uint32_t keep = r->has_slots && r->slot_desc ? (r->slot_cap < cap ? r->slot_cap : cap) : 0;
    if (keep) res = sg_immediate_download(r->ctx, &r->slots, 0, data, ((VkDeviceSize)RGH_WORDS4 + (VkDeviceSize)keep * stride) * 16);
    for (uint32_t s = 0; s < cap && res == SG_OK; s++) {
        uint32_t* rec = &data[(RGH_WORDS4 + (size_t)s * stride) * 4];
        bool same = s < keep && r->slot_desc[s] == desc[s];
        if (same) continue;
        bool was_active = s < keep && rec[1] != SGP_NONE && (rec[2] & RGS_ACTIVE);
        if (was_active && desc[s] != SGP_NONE) { rec[0] = desc[s]; continue; }   /* re-described while limp: keep its block */
        memset(rec, 0, (size_t)stride * 16);
        rec[0] = desc[s];
        rec[1] = SGP_NONE;
        float* w = (float*)rec;
        w[RGS_WORDS4 * 0 + 4 * 4 + 3] = 1.0f;   /* req weight */
    }
    if (res == SG_OK) {
        if (r->has_slots) { sg_buffer_destroy(r->ctx, &r->slots); r->has_slots = false; }
        res = sg_buffer_create(r->ctx, bytes, 0, SG_MEM_GPU, &r->slots);
        if (res == SG_OK) { r->has_slots = true; res = sg_immediate_upload(r->ctx, &r->slots, 0, data, bytes); }
    }
    free(data);
    if (res == SG_OK) {
        free(r->slot_desc);
        r->slot_desc = malloc((size_t)(cap ? cap : 1) * 4);
        if (r->slot_desc) memcpy(r->slot_desc, desc, (size_t)cap * 4);
        r->slot_cap = r->slot_desc ? cap : 0;
    }
    return res;
}

static const cJSON* scene_ragdolls(sg_scene* scene)
{
    const cJSON* root = sg_scene_root_json(scene);
    return root ? cJSON_GetObjectItemCaseSensitive(root, "ragdolls") : NULL;
}

bool sgp_ragdolls_scene_wants(sg_scene* scene)
{
    uint32_t n = scene ? sg_scene_entity_count(scene) : 0;
    for (uint32_t i = 0; i < n; i++) {
        const sg_scene_entity* e = sg_scene_entity_at(scene, i);
        if (e && sg_scene_entity_skeleton(scene, e->id) != UINT32_MAX) return true;
    }
    return false;
}

bool sgp_ragdolls_stale(sgp_ragdolls* r, sg_scene* scene)
{
    if (!r || !scene) return false;
    sg_scene_gpu gpu;
    sg_scene_get_gpu(scene, &gpu);
    return sg_scene_entity_count(scene) != r->seen_entities || gpu.instance_capacity != r->seen_capacity ||
           sg_scene_skeleton_count(scene) != r->seen_skeletons || sg_scene_root_json(scene) != r->seen_root;
}

sg_result sgp_ragdolls_rebuild(sgp_ragdolls* r, sg_physics* phys, sg_scene* scene, sgp_rag_shape_fn fn, void* user)
{
    if (!r || !phys) return SG_OK;
    uint32_t blocks = 0, bs = 0;
    sg_physics_ragdoll_pool(phys, NULL, NULL, &blocks, &bs);
    sg_physics_set_ragdolls(phys, 0, 0, 0);
    if (!scene || !blocks || !bs) return SG_OK;
    vkDeviceWaitIdle(r->ctx->device);
    sg_scene_gpu gpu;
    sg_scene_get_gpu(scene, &gpu);
    r->seen_entities = sg_scene_entity_count(scene);
    r->seen_capacity = gpu.instance_capacity;
    r->seen_skeletons = sg_scene_skeleton_count(scene);
    r->seen_root = sg_scene_root_json(scene);
    /* hull / compound ids die with every body reload, and the pool's block size may differ: recompile everything */
    if (r->block_size != bs) {
        r->block_size = bs;
        free(r->slot_desc);
        r->slot_desc = NULL;
        r->slot_cap = 0;
        if (r->has_slots) { sg_buffer_destroy(r->ctx, &r->slots); r->has_slots = false; }
    }
    for (uint32_t i = 0; i < r->desc_count; i++) desc_free(&r->descs[i]);
    r->desc_count = 0;

    uint32_t cap = gpu.instance_capacity;
    uint32_t* desc = malloc((size_t)(cap ? cap : 1) * 4);
    if (!desc) return sg_fail(SG_ERROR, "ragdoll: out of memory");
    for (uint32_t s = 0; s < cap; s++) desc[s] = SGP_NONE;
    const cJSON* lib = scene_ragdolls(scene);
    uint32_t nsk = sg_scene_skeleton_count(scene);
    rg_skel* sk = calloc(nsk ? nsk : 1, sizeof *sk);
    rg_src* gen = calloc(nsk ? nsk : 1, sizeof *gen);
    uint8_t* tried = calloc(nsk ? nsk : 1, 1);
    uint32_t n = sg_scene_entity_count(scene), registered = 0;
    free(r->autostart);
    r->autostart = calloc(n ? n : 1, 4);
    r->autostart_count = 0;
    for (uint32_t i = 0; sk && gen && tried && i < n; i++) {
        const sg_scene_entity* e = sg_scene_entity_at(scene, i);
        if (!e || e->slot >= cap) continue;
        uint32_t skel = sg_scene_entity_skeleton(scene, e->id);
        if (skel >= nsk) continue;
        const cJSON* ej = e->json;
        const cJSON* rj = ej ? cJSON_GetObjectItemCaseSensitive(ej, "ragdoll") : NULL;
        if (cJSON_IsFalse(rj)) continue;
        if (!(tried[skel] & 1)) {
            tried[skel] |= 1;
            if (skel_load(scene, skel, &sk[skel]) != SG_OK) sg_log(NULL, SG_LOG_WARN, "ragdoll: skeleton %u: %s", skel, sg_last_error());
        }
        if (!sk[skel].n) continue;
        /* pick the source */
        const rg_src* src = NULL;
        rg_src tmp;
        memset(&tmp, 0, sizeof tmp);
        for (uint32_t o = 0; o < r->ovr_count; o++) if (r->ovr[o].skeleton == skel) src = &r->ovr[o].src;
        if (!src) {
            const cJSON* dj = NULL;
            if (cJSON_IsObject(rj)) dj = rj;
            else if (cJSON_IsString(rj) && lib) dj = cJSON_GetObjectItemCaseSensitive(lib, rj->valuestring);
            if (!dj && lib && e->mesh != UINT32_MAX) {
                sg_scene_mesh_data md;
                memset(&md, 0, sizeof md);
                if (sg_scene_mesh_get(scene, e->mesh, &md) == SG_OK && md.name) dj = cJSON_GetObjectItemCaseSensitive(lib, md.name);
            }
            if (dj) {
                if (src_from_json(dj, &tmp) == SG_OK) src = &tmp;
                else sg_log(NULL, SG_LOG_WARN, "ragdoll (entity %u): %s", e->id, sg_last_error());
            }
        }
        if (!src) {
            if (!(tried[skel] & 2)) {
                tried[skel] |= 2;
                /* a humanoid by structure (16 parts, fitted to the entity's mesh), else the generic generator;
                   SGPU_RAGDOLL_GENERATOR=generic forces the generic one (before / after comparisons) */
                rg_hum hm;
                sg_scene_mesh_data md;
                memset(&md, 0, sizeof md);
                bool has_mesh = e->mesh != UINT32_MAX && sg_scene_mesh_get(scene, e->mesh, &md) == SG_OK;
                const char* gsel = getenv("SGPU_RAGDOLL_GENERATOR");
                bool generic = gsel && strcmp(gsel, "generic") == 0;
                sg_result gr = SG_ERROR;
                if (!generic && rg_detect_humanoid(&sk[skel], &hm)) {
                    gr = rg_generate_humanoid(&sk[skel], &hm, has_mesh ? &md : NULL, bs, &gen[skel]);
                    if (gr != SG_OK) sg_log(NULL, SG_LOG_WARN, "ragdoll: skeleton %u: %s (generic ragdoll instead)", skel, sg_last_error());
                }
                if (gr != SG_OK && rg_generate(&sk[skel], bs, &gen[skel]) != SG_OK) sg_log(NULL, SG_LOG_WARN, "ragdoll: skeleton %u: %s", skel, sg_last_error());
            }
            if (gen[skel].part_count) src = &gen[skel];
        }
        if (src) {
            desc[e->slot] = desc_for(r, src, scene, skel, &sk[skel], fn, user);
            if (desc[e->slot] != SGP_NONE) {
                registered++;
                if (r->autostart && ej && cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(ej, "ragdollActive"))) r->autostart[r->autostart_count++] = e->id;
            }
        }
        src_free(&tmp);
    }
    for (uint32_t i = 0; sk && i < nsk; i++) skel_free(&sk[i]);
    for (uint32_t i = 0; gen && i < nsk; i++) src_free(&gen[i]);
    free(sk); free(gen); free(tried);
    sg_result res = SG_OK;
    if (registered) {
        res = upload_asset(r);
        if (res == SG_OK) res = upload_slots(r, desc, cap);
    }
    free(desc);
    return res;
}

/* the 80-byte header with the scene's current buffers; true when ragdolls can run */
static bool write_header(sgp_ragdolls* r, sg_physics* phys, sg_scene* scene, VkCommandBuffer cmd, float time)
{
    if (!r || !phys || !scene || !r->has_slots || !r->has_asset) return false;
    sg_scene_gpu gpu;
    sg_scene_get_gpu(scene, &gpu);
    sg_scene_skin_gpu sk;
    memset(&sk, 0, sizeof sk);
    sg_scene_get_skin_gpu(scene, &sk);
    if (!gpu.instances || !sk.skins || !sk.joints || !sk.pose || !sk.skeletons || !sk.joint_info || !sk.skeleton_count) {
        sg_physics_set_ragdolls(phys, 0, 0, 0);
        return false;
    }
    uint32_t slot_cap = r->slot_cap < gpu.instance_capacity ? r->slot_cap : gpu.instance_capacity;
    if (slot_cap > sk.instance_capacity) slot_cap = sk.instance_capacity;
    uint32_t body_base = 0, joint_base = 0, blocks = 0, bs = 0;
    sg_physics_ragdoll_pool(phys, &body_base, &joint_base, &blocks, &bs);
    uint64_t a[6] = { gpu.instances->address, sk.skins->address, sk.joints->address, sk.pose->address, sk.skeletons->address, sk.joint_info->address };
    uint32_t h[28];
    memset(h, 0, sizeof h);
    memcpy(h, a, 48);
    h[12] = r->slot_cap; h[13] = slot_cap; h[14] = sk.skeleton_count; memcpy(&h[15], &time, 4);
    h[16] = body_base; h[17] = joint_base; h[18] = bs; h[19] = blocks;
    /* RGH_ADDR3 / RGH_ADDR4: the seam with animation as code (0 while those buffers do not exist) */
    uint64_t b3[3] = { sk.ragdoll_pose && sk.ragdoll_pose->buffer ? sk.ragdoll_pose->address : 0,
                       sk.anim_target && sk.anim_target->buffer ? sk.anim_target->address : 0,
                       sk.motion && sk.motion->buffer ? sk.motion->address : 0 };
    memcpy(&h[20], b3, 24);
    vkCmdUpdateBuffer(cmd, r->slots.buffer, 0, sizeof h, h);
    sg_cmd_barrier(cmd);
    sg_physics_set_ragdolls(phys, r->slots.address, r->asset.address, r->slot_cap);
    return true;
}

void sgp_ragdolls_tick(sgp_ragdolls* r, sg_physics* phys, sg_scene* scene, VkCommandBuffer cmd, float time)
{
    if (!write_header(r, phys, scene, cmd, time) && phys) sg_physics_set_ragdolls(phys, 0, 0, 0);
}

void sgp_ragdolls_frame(sgp_ragdolls* r, sg_physics* phys, sg_scene* scene, VkCommandBuffer cmd, float time)
{
    if (write_header(r, phys, scene, cmd, time)) sg_physics_record_ragdoll_frame(phys, cmd);
}

sg_result sgp_ragdolls_command(sgp_ragdolls* r, sg_physics* phys, sg_scene* scene, uint32_t entity, uint32_t op,
                               const float impulse[3], const float point[3], float x, uint32_t space)
{
    if (!phys || !scene) return sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: no physics / scene");
    const sg_scene_entity* e = sg_scene_find_entity(scene, entity);
    if (!e) return sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: no entity %u", entity);
    if (!r || !r->slot_desc || e->slot >= r->slot_cap || r->slot_desc[e->slot] == SGP_NONE)
        return sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: entity %u has no ragdoll (not skinned, \"ragdoll\": false, or maxRagdolls 0)", entity);
    uint32_t rec[24];
    memset(rec, 0, sizeof rec);
    rec[0] = SGP_CMD_RAGDOLL; rec[1] = e->slot; rec[2] = op;
    float* f = (float*)rec;
    if (impulse) {
        float v[3];
        cv_p(space, impulse, v);   /* a linear vector: same conversion as a point */
        memcpy(&f[4], v, 12); f[7] = 1;
    }
    if (point) {
        float v[3];
        cv_p(space, point, v);
        memcpy(&f[8], v, 12); f[11] = 1;
    }
    f[12] = x;
    return sg_physics_push_commands(phys, rec, 1);
}
