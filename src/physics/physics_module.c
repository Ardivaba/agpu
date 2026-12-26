/*
 * physics_module.c — plugs the GPU physics into sg_game (src/game/module.h) and implements the exported editor API
 * (sgpu_physics_api.h).
 *
 * Active when project.json has "sgpu": { "physics": {...} } or a scene ("sgpu": { "scene": ... }). Per tick (module
 * order 10, after the tick passes): physics step (commands → broadphase → solve → queries), then the scene
 * instances of scene bodies get their transforms (SGP_EXPORT_FLAGGED → sg_instances[slot]). In edit mode
 * (iEditor = 1) nothing steps: only the query queue is answered.
 *
 * Bodies come from (a) the scene's entities with a "body" object, loaded at reset, or (b) bodies pushed through
 * sg_game_physics_set_bodies/update_bodies (the editor mirror), which then replace (a). Either way the module keeps
 * the source descs and re-uploads them when play starts and when edit mode resumes.
 *
 * "physics" block: { "maxBodies", "maxJoints", "maxPairs", "maxMeshTriangles", "maxMeshes", "maxCommands",
 *   "maxQueries", "gravity": [x,y,z], "substeps", "iterations", "relaxIterations", "solver": "graph"|"jacobi",
 *   "cellSize", "sleep": true|false|"island"|"body", "contactHertz", "jointHertz",
 *   "maxRagdolls" (32), "ragdollParts" (24), "deterministic": true|false (sorted pairs, fixed colouring: rollback) }   (tick rate = "sgpu"."tickRate"; ragdolls: physics_ragdoll.c)
 */
#include "physics.h"
#include "physics_internal.h"
#include "sgpu_physics_api.h"
#include "game/module.h"
#include "scene/scene.h"
#include "core/core.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

sg_scene* sg_scene_module_get(sg_game* game);   /* src/scene/scene_module.c */

typedef struct phys_entry {
    uint32_t entity_id;
    uint32_t slot;
    sg_physics_body_desc desc;   /* physics space, mesh_id resolved */
} phys_entry;

typedef struct hull_cache_entry { uint64_t key; uint32_t id; sg_physics_hull_info info; } hull_cache_entry;

typedef struct phys_module {
    sg_physics* phys;            /* created lazily for scene-only projects (see ensure_phys) */
    sg_context* ctx;
    sg_physics_desc desc;
    phys_entry* entries;         /* source bodies (scene or API), slot = index into the physics body array */
    uint32_t    entry_count, entry_cap;
    bool        api_bodies;      /* entries came from the editor API (scene bodies are not loaded) */
    bool        editing;         /* last tick's edit mode */
    uint32_t    rb_bodies;       /* rollback: body slots saved a tick (grows in powers of two, never shrinks) */
    bool        synced;
    bool        authoring_queries_dirty;
    char        last_error[256];
    hull_cache_entry* hulls;     /* point-set hash -> hull id (cleared with the hulls) */
    uint32_t    hull_count, hull_cap;
    struct { uint64_t key; uint32_t id; sg_physics_compound_info info; }* comps;   /* child-list hash -> compound */
    uint32_t    comp_count, comp_cap;
    sgp_ragdolls* rag;           /* ragdoll descriptions + registration (physics_ragdoll.c) */
    struct { uint64_t key; uint32_t id; }* meshes;
    uint32_t mesh_count, mesh_cap;
    uint32_t* edit_free; uint32_t edit_free_count, edit_free_cap;
    sg_game*    game;
    uint32_t    play_frames;     /* frames since play started (ragdollActive entities start at 2) */
} phys_module;

/* ------------------------------------------------------------------ space conversion */
#define SBOX_M 0.0254f
static void cv_point(uint32_t space, const float in[3], float out[3])
{
    if (space == SG_PHYSICS_SPACE_SBOX) { float x = in[0], y = in[1], z = in[2]; out[0] = -y * SBOX_M; out[1] = z * SBOX_M; out[2] = -x * SBOX_M; }
    else memcpy(out, in, 12);
}
static void cv_dir(uint32_t space, const float in[3], float out[3])   /* directions, angular velocities */
{
    if (space == SG_PHYSICS_SPACE_SBOX) { float x = in[0], y = in[1], z = in[2]; out[0] = -y; out[1] = z; out[2] = -x; }
    else memcpy(out, in, 12);
}
static void cv_quat(uint32_t space, const float in[4], float out[4])
{
    float q[4] = { in[0], in[1], in[2], in[3] };
    if (q[0] == 0 && q[1] == 0 && q[2] == 0 && q[3] == 0) q[3] = 1;
    if (space == SG_PHYSICS_SPACE_SBOX) { out[0] = -q[1]; out[1] = q[2]; out[2] = -q[0]; out[3] = q[3]; }
    else memcpy(out, q, 16);
}
static void cv_dims(uint32_t space, const float in[3], float out[3], float unit)   /* local extents: permute */
{
    if (space == SG_PHYSICS_SPACE_SBOX) { float x = in[0], y = in[1], z = in[2]; out[0] = y * unit; out[1] = z * unit; out[2] = x * unit; }
    else memcpy(out, in, 12);
}
static void back_point(uint32_t space, const float in[3], float out[3])
{
    if (space == SG_PHYSICS_SPACE_SBOX) { float x = in[0], y = in[1], z = in[2]; out[0] = -z / SBOX_M; out[1] = -x / SBOX_M; out[2] = y / SBOX_M; }
    else memcpy(out, in, 12);
}
static void back_dir(uint32_t space, const float in[3], float out[3])
{
    if (space == SG_PHYSICS_SPACE_SBOX) { float x = in[0], y = in[1], z = in[2]; out[0] = -z; out[1] = -x; out[2] = y; }
    else memcpy(out, in, 12);
}
static void back_quat(uint32_t space, const float in[4], float out[4])
{
    if (space == SG_PHYSICS_SPACE_SBOX) { float x = in[0], y = in[1], z = in[2]; out[0] = -z; out[1] = -x; out[2] = y; out[3] = in[3]; }
    else memcpy(out, in, 16);
}
/* lock flags of the given space -> physics-space SGP_BODY_LOCK_* (s&box X->phys Z, Y->phys X, Z->phys Y) */
static uint32_t cv_locks(uint32_t space, uint32_t f)
{
    uint32_t l[3] = { f & SG_PHYSICS_BODY_LOCK_X, f & SG_PHYSICS_BODY_LOCK_Y, f & SG_PHYSICS_BODY_LOCK_Z };
    uint32_t a[3] = { f & SG_PHYSICS_BODY_LOCK_ROT_X, f & SG_PHYSICS_BODY_LOCK_ROT_Y, f & SG_PHYSICS_BODY_LOCK_ROT_Z };
    int map[3] = { 0, 1, 2 };   /* physics axis of space axis i */
    if (space == SG_PHYSICS_SPACE_SBOX) { map[0] = 2; map[1] = 0; map[2] = 1; }
    const uint32_t LL[3] = { SGP_BODY_LOCK_LX, SGP_BODY_LOCK_LY, SGP_BODY_LOCK_LZ };
    const uint32_t LA[3] = { SGP_BODY_LOCK_AX, SGP_BODY_LOCK_AY, SGP_BODY_LOCK_AZ };
    uint32_t o = 0;
    for (int i = 0; i < 3; i++) { if (l[i]) o |= LL[map[i]]; if (a[i]) o |= LA[map[i]]; }
    return o;
}

static void qmul(const float a[4], const float b[4], float o[4])
{
    float r[4] = {
        a[3] * b[0] + b[3] * a[0] + (a[1] * b[2] - a[2] * b[1]),
        a[3] * b[1] + b[3] * a[1] + (a[2] * b[0] - a[0] * b[2]),
        a[3] * b[2] + b[3] * a[2] + (a[0] * b[1] - a[1] * b[0]),
        a[3] * b[3] - (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]),
    };
    memcpy(o, r, 16);
}
static void qrot(const float q[4], const float v[3], float o[3])
{
    float tx = 2 * (q[1] * v[2] - q[2] * v[1]), ty = 2 * (q[2] * v[0] - q[0] * v[2]), tz = 2 * (q[0] * v[1] - q[1] * v[0]);
    float r[3] = { v[0] + q[3] * tx + (q[1] * tz - q[2] * ty), v[1] + q[3] * ty + (q[2] * tx - q[0] * tz), v[2] + q[3] * tz + (q[0] * ty - q[1] * tx) };
    memcpy(o, r, 12);
}
/* shortest rotation taking +Y to unit vector d */
static void quat_from_y(const float d[3], float q[4])
{
    float c = d[1];
    if (c < -0.99999f) { q[0] = 1; q[1] = 0; q[2] = 0; q[3] = 0; return; }
    float ax = d[2], ay = 0, az = -d[0];   /* cross((0,1,0), d) */
    float w = 1 + c;
    float l = sqrtf(ax * ax + ay * ay + az * az + w * w);
    q[0] = ax / l; q[1] = ay / l; q[2] = az / l; q[3] = w / l;
}

/* ------------------------------------------------------------------ entries */
static phys_entry* entry_find(phys_module* m, uint32_t entity_id)
{
    for (uint32_t i = 0; i < m->entry_count; i++) if (m->entries[i].entity_id == entity_id) return &m->entries[i];
    return NULL;
}

static phys_entry* entry_add(phys_module* m)
{
    if (m->entry_count == m->entry_cap) {
        uint32_t cap = m->entry_cap ? m->entry_cap * 2 : 256;
        phys_entry* e = realloc(m->entries, (size_t)cap * sizeof *e);
        if (!e) return NULL;
        m->entries = e;
        m->entry_cap = cap;
    }
    phys_entry* e = &m->entries[m->entry_count++];
    memset(e, 0, sizeof *e);
    return e;
}

/* lowest slot not used by an entry */
static uint32_t free_slot(phys_module* m)
{
    uint32_t n = sg_physics_max_bodies(m->phys);
    uint8_t* used = calloc(n, 1);
    if (!used) return SGP_NONE;
    for (uint32_t i = 0; i < m->entry_count; i++) if (m->entries[i].slot < n) used[m->entries[i].slot] = 1;
    uint32_t s = SGP_NONE;
    for (uint32_t i = 0; i < n; i++) if (!used[i]) { s = i; break; }
    free(used);
    return s;
}

static sg_result upload_entity_map(phys_module* m)
{
    uint32_t n = m->entry_count;
    uint32_t* ids = malloc((size_t)(n ? n : 1) * 8);
    if (!ids) return sg_fail(SG_ERROR, "physics: out of memory");
    for (uint32_t i = 0; i < n; i++) { ids[i] = m->entries[i].entity_id; ids[n + i] = m->entries[i].slot; }
    sg_result r = sg_physics_set_entity_map(m->phys, ids, ids + n, n);
    free(ids);
    return r;
}

/* full re-upload of the source bodies (start of play / back to edit mode / reset) */
static sg_result sync_all(phys_module* m)
{
    uint32_t n = 0;
    for (uint32_t i = 0; i < m->entry_count; i++) if (m->entries[i].slot + 1 > n) n = m->entries[i].slot + 1;
    sg_physics_body_desc* d = calloc(n ? n : 1, sizeof *d);
    if (!d) return sg_fail(SG_ERROR, "physics: out of memory");
    uint32_t* used = calloc(n ? n : 1, 4);
    for (uint32_t i = 0; i < m->entry_count; i++) { d[m->entries[i].slot] = m->entries[i].desc; used[m->entries[i].slot] = 1; }
    sg_result r = sg_physics_set_bodies(m->phys, d, n);
    /* holes become free slots */
    for (uint32_t s = 0; s < n && r == SG_OK; s++) if (!used[s]) r = sg_physics_free_bodies(m->phys, &s, 1);
    free(d);
    free(used);
    if (r == SG_OK) r = upload_entity_map(m);
    m->synced = r == SG_OK;
    if (r == SG_OK) m->authoring_queries_dirty = true;
    return r;
}

/* ------------------------------------------------------------------ body conversion (API / scene) */
/* hull of entity-local points (space units, before scale), deduplicated by the converted point set */
static sg_result get_hull(phys_module* m, const float* pts, uint32_t count, uint32_t stride, uint32_t space, const float scale[3], hull_cache_entry** out)
{
    if (!pts || count < 4) return sg_fail(SG_ERROR_INVALID_ARG, "physics: a hull needs >= 4 points");
    if (!stride) stride = 3;
    float unit = space == SG_PHYSICS_SPACE_SBOX ? SBOX_M : 1.0f;
    float* v = malloc((size_t)count * 12);
    if (!v) return sg_fail(SG_ERROR, "physics: out of memory");
    for (uint32_t i = 0; i < count; i++) {
        const float* s = &pts[(size_t)i * stride];
        float pp[3];
        if (space == SG_PHYSICS_SPACE_SBOX) { pp[0] = -s[1] * unit; pp[1] = s[2] * unit; pp[2] = -s[0] * unit; }
        else memcpy(pp, s, 12);
        for (int k = 0; k < 3; k++) v[i * 3 + k] = pp[k] * scale[k];
    }
    uint64_t key = sg_hash64(v, (size_t)count * 12, 0x48554C4Cull);
    for (uint32_t i = 0; i < m->hull_count; i++) if (m->hulls[i].key == key) { free(v); *out = &m->hulls[i]; return SG_OK; }
    if (m->hull_count == m->hull_cap) {
        uint32_t cap = m->hull_cap ? m->hull_cap * 2 : 64;
        hull_cache_entry* nh = realloc(m->hulls, (size_t)cap * sizeof *nh);
        if (!nh) { free(v); return sg_fail(SG_ERROR, "physics: out of memory"); }
        m->hulls = nh;
        m->hull_cap = cap;
    }
    hull_cache_entry* he = &m->hulls[m->hull_count];
    sg_result r = sg_physics_add_hull(m->phys, v, count, 3, &he->id, &he->info);
    free(v);
    if (r != SG_OK) return r;
    he->key = key;
    m->hull_count++;
    *out = he;
    return SG_OK;
}

static sg_result convert_body(phys_module* m, const sg_physics_body* in, uint32_t space, sg_physics_body_desc* out)
{
    sg_physics_body_desc_defaults(out);
    float pos[3], rot[4], scale[3] = { 1, 1, 1 }, center[3], dims[3];
    cv_point(space, in->position, pos);
    cv_quat(space, in->rotation, rot);
    if (in->scale[0] != 0 || in->scale[1] != 0 || in->scale[2] != 0) cv_dims(space, in->scale, scale, 1.0f);
    for (int i = 0; i < 3; i++) if (scale[i] == 0) scale[i] = 1;
    cv_point(space, in->center, center);   /* local offset: a point (axis change + units) */
    for (int i = 0; i < 3; i++) center[i] *= scale[i];
    float unit = space == SG_PHYSICS_SPACE_SBOX ? SBOX_M : 1.0f;
    float smax = fmaxf(fabsf(scale[0]), fmaxf(fabsf(scale[1]), fabsf(scale[2])));

    out->type = in->type;
    out->shape = in->shape;
    float offrot[4] = { 0, 0, 0, 1 };
    if (in->shape == SG_PHYSICS_SHAPE_BOX) {
        cv_dims(space, in->dims, dims, unit);
        for (int i = 0; i < 3; i++) out->dims[i] = fabsf(dims[i] * scale[i]) * 0.5f;
    } else if (in->shape == SG_PHYSICS_SHAPE_SPHERE) {
        out->dims[0] = out->dims[1] = out->dims[2] = in->dims[0] * unit * smax;
    } else if (in->shape == SG_PHYSICS_SHAPE_CAPSULE) {
        float a[3], b[3];
        cv_dims(space, in->capsule_a, a, unit);
        cv_dims(space, in->capsule_b, b, unit);
        if (space == SG_PHYSICS_SPACE_SBOX) {   /* endpoints are local points: proper axis change, not a permute */
            float t[3];
            t[0] = -in->capsule_a[1] * unit; t[1] = in->capsule_a[2] * unit; t[2] = -in->capsule_a[0] * unit; memcpy(a, t, 12);
            t[0] = -in->capsule_b[1] * unit; t[1] = in->capsule_b[2] * unit; t[2] = -in->capsule_b[0] * unit; memcpy(b, t, 12);
        }
        for (int i = 0; i < 3; i++) { a[i] *= scale[i]; b[i] *= scale[i]; }
        float ax[3] = { b[0] - a[0], b[1] - a[1], b[2] - a[2] };
        float len = sqrtf(ax[0] * ax[0] + ax[1] * ax[1] + ax[2] * ax[2]);
        float radius = in->dims[0] * unit * fmaxf(fabsf(scale[0]), fmaxf(fabsf(scale[1]), fabsf(scale[2])));
        if (len > 1e-6f) {
            for (int i = 0; i < 3; i++) { center[i] = 0.5f * (a[i] + b[i]); ax[i] /= len; }
            quat_from_y(ax, offrot);
        }
        out->dims[0] = radius;
        out->dims[1] = 0.5f * len;
    } else if (in->shape == SG_PHYSICS_SHAPE_HULL) {
        hull_cache_entry* he = NULL;
        sg_result r = get_hull(m, in->mesh_vertices, in->mesh_vertex_count, in->mesh_vertex_stride, space, scale, &he);
        if (r != SG_OK) return r;
        /* the collider centre is part of the points; the body sits at the hull's principal frame */
        memcpy(center, he->info.centroid, 12);
        memcpy(offrot, he->info.rotation, 16);
        out->mesh_id = he->id;
        out->shape = SG_PHYSICS_HULL;
    } else if (in->shape == SG_PHYSICS_SHAPE_COMPOUND) {
        if (!in->children || !in->child_count || in->child_count > SGP_COMPOUND_MAX_CHILDREN)
            return sg_fail(SG_ERROR_INVALID_ARG, "physics: compound body %u needs 1..%d children", in->entity_id, SGP_COMPOUND_MAX_CHILDREN);
        sg_physics_child* kids = sg_abi_widen(in->children, in->child_count, sizeof *kids, "sg_physics_body.children");
        if (!kids) return SG_ERROR_INVALID_ARG;
        sg_physics_compound_child cc[SGP_COMPOUND_MAX_CHILDREN];
        memset(cc, 0, sizeof cc);
        sg_result kr = SG_OK;
        for (uint32_t k = 0; k < in->child_count && kr == SG_OK; k++) {
            const sg_physics_child* c = &kids[k];
            sg_physics_compound_child* o = &cc[k];
            o->rotation[3] = 1;
            float cp[3];
            cv_point(space, c->center, cp);
            for (int a = 0; a < 3; a++) o->position[a] = cp[a] * scale[a];
            if (c->shape == SG_PHYSICS_SHAPE_BOX) {
                o->shape = SG_PHYSICS_BOX;
                float dd[3];
                cv_dims(space, c->dims, dd, unit);
                for (int a = 0; a < 3; a++) o->dims[a] = fabsf(dd[a] * scale[a]) * 0.5f;
                cv_quat(space, c->rotation, o->rotation);
            } else if (c->shape == SG_PHYSICS_SHAPE_SPHERE) {
                o->shape = SG_PHYSICS_SPHERE;
                o->dims[0] = o->dims[1] = o->dims[2] = c->dims[0] * unit * smax;
            } else if (c->shape == SG_PHYSICS_SHAPE_CAPSULE) {
                o->shape = SG_PHYSICS_CAPSULE;
                float a3[3], b3[3];
                cv_point(space, c->capsule_a, a3);
                cv_point(space, c->capsule_b, b3);
                for (int a = 0; a < 3; a++) { a3[a] *= scale[a]; b3[a] *= scale[a]; }
                float ax[3] = { b3[0] - a3[0], b3[1] - a3[1], b3[2] - a3[2] };
                float len = sqrtf(ax[0] * ax[0] + ax[1] * ax[1] + ax[2] * ax[2]);
                for (int a = 0; a < 3; a++) o->position[a] = 0.5f * (a3[a] + b3[a]);
                if (len > 1e-6f) { for (int a = 0; a < 3; a++) ax[a] /= len; quat_from_y(ax, o->rotation); }
                o->dims[0] = c->dims[0] * unit * smax;
                o->dims[1] = 0.5f * len;
            } else if (c->shape == SG_PHYSICS_SHAPE_HULL) {
                hull_cache_entry* he = NULL;
                kr = get_hull(m, c->hull_points, c->hull_point_count, c->hull_point_stride, space, scale, &he);
                if (kr != SG_OK) break;
                o->shape = SG_PHYSICS_HULL;
                o->hull_id = he->id;
                memcpy(o->position, he->info.centroid, 12);
                memcpy(o->rotation, he->info.rotation, 16);
            } else {
                kr = sg_fail(SG_ERROR_INVALID_ARG, "physics: compound body %u child %u has an unsupported shape", in->entity_id, k);
            }
        }
        free(kids);
        if (kr != SG_OK) return kr;
        uint64_t key = sg_hash64(cc, (size_t)in->child_count * sizeof cc[0], 0x434F4D50ull);
        uint32_t ci = UINT32_MAX;
        for (uint32_t i = 0; i < m->comp_count; i++) if (m->comps[i].key == key) { ci = i; break; }
        if (ci == UINT32_MAX) {
            if (m->comp_count == m->comp_cap) {
                uint32_t cap = m->comp_cap ? m->comp_cap * 2 : 32;
                void* nc = realloc(m->comps, (size_t)cap * sizeof m->comps[0]);
                if (!nc) return sg_fail(SG_ERROR, "physics: out of memory");
                m->comps = nc;
                m->comp_cap = cap;
            }
            ci = m->comp_count;
            sg_result r = sg_physics_add_compound(m->phys, cc, in->child_count, &m->comps[ci].id, &m->comps[ci].info);
            if (r != SG_OK) return r;
            m->comps[ci].key = key;
            m->comp_count++;
        }
        memcpy(center, m->comps[ci].info.centroid, 12);
        memcpy(offrot, m->comps[ci].info.rotation, 16);
        out->mesh_id = m->comps[ci].id;
        out->shape = SG_PHYSICS_COMPOUND;
    } else if (in->shape == SG_PHYSICS_SHAPE_MESH) {
        if (!in->mesh_vertices || !in->mesh_vertex_count) return sg_fail(SG_ERROR_INVALID_ARG, "physics: mesh body %u without vertices", in->entity_id);
        uint32_t stride = in->mesh_vertex_stride ? in->mesh_vertex_stride : 3;
        float* v = malloc((size_t)in->mesh_vertex_count * 12);
        if (!v) return sg_fail(SG_ERROR, "physics: out of memory");
        for (uint32_t i = 0; i < in->mesh_vertex_count; i++) {
            const float* s = &in->mesh_vertices[(size_t)i * stride];
            float pp[3];
            if (space == SG_PHYSICS_SPACE_SBOX) { pp[0] = -s[1] * unit; pp[1] = s[2] * unit; pp[2] = -s[0] * unit; }
            else memcpy(pp, s, 12);
            for (int k = 0; k < 3; k++) v[i * 3 + k] = pp[k] * scale[k];
        }
        uint32_t tris = in->mesh_indices ? in->mesh_index_count / 3 : in->mesh_vertex_count / 3;
        uint64_t key = sg_hash64(v, (size_t)in->mesh_vertex_count * 12, 0x4d455348ull);
        if (in->mesh_indices) key = sg_hash64(in->mesh_indices, (size_t)tris * 12, key);
        uint32_t id = UINT32_MAX;
        for (uint32_t k = 0; k < m->mesh_count; k++) if (m->meshes[k].key == key) { id = m->meshes[k].id; break; }
        sg_result r = SG_OK;
        if (id == UINT32_MAX) {
            r = sg_physics_add_mesh(m->phys, v, in->mesh_vertex_count, 3, in->mesh_indices, tris, &id);
            if (r == SG_OK) {
                if (m->mesh_count == m->mesh_cap) {
                    uint32_t cap = m->mesh_cap ? m->mesh_cap * 2 : 64;
                    void* grown = realloc(m->meshes, (size_t)cap * sizeof m->meshes[0]);
                    if (!grown) r = sg_fail(SG_ERROR, "physics: mesh cache allocation failed");
                    else { m->meshes = grown; m->mesh_cap = cap; }
                }
                if (r == SG_OK) { m->meshes[m->mesh_count].key = key; m->meshes[m->mesh_count++].id = id; }
            }
        }
        free(v);
        if (r != SG_OK) return r;
        out->mesh_id = id;
        out->type = SG_PHYSICS_STATIC;
    } else {
        return sg_fail(SG_ERROR_INVALID_ARG, "physics: body %u has unknown shape %u", in->entity_id, in->shape);
    }

    /* body = entity * (center, offrot) */
    float wc[3];
    qrot(rot, center, wc);
    for (int i = 0; i < 3; i++) out->position[i] = pos[i] + wc[i];
    qmul(rot, offrot, out->rotation);
    memcpy(out->entity_offset, center, 12);
    memcpy(out->entity_rotation, offrot, 16);

    float lv[3], av[3];
    cv_dir(space, in->linear_velocity, lv);
    cv_dir(space, in->angular_velocity, av);
    for (int i = 0; i < 3; i++) { out->linear_velocity[i] = lv[i] * unit; out->angular_velocity[i] = av[i]; }
    out->mass = in->mass;
    out->density = in->density;
    out->friction = in->friction;
    out->restitution = in->restitution;
    out->gravity_scale = in->gravity_scale;
    out->linear_damping = in->linear_damping;
    out->angular_damping = in->angular_damping;
    out->group = in->collision_group;
    out->filter = in->collision_filter;
    out->flags = cv_locks(space, in->flags) | ((in->flags & SG_PHYSICS_BODY_NO_SLEEP) ? SGP_BODY_NOSLEEP : 0) |
                 ((in->flags & SG_PHYSICS_BODY_HIDDEN) ? SGP_BODY_HIDDEN : 0);
    if (in->instance_slot != SG_PHYSICS_NONE) {
        out->user_id = in->instance_slot;
        out->flags |= SGP_BODY_EXPORT;
    } else {
        out->user_id = in->entity_id;
    }
    out->entity_id = in->entity_id;
    return SG_OK;
}

/* ragdoll parts go through the same converter; volume for hull / compound mass */
static sg_result rag_shape(void* user, const sg_physics_body* in, uint32_t space, sg_physics_body_desc* out, float* volume)
{
    phys_module* m = user;
    sg_result r = convert_body(m, in, space, out);
    *volume = 0;
    if (r != SG_OK) return r;
    if (out->shape == SG_PHYSICS_HULL)
        for (uint32_t i = 0; i < m->hull_count; i++) if (m->hulls[i].id == out->mesh_id) *volume = m->hulls[i].info.volume;
    if (out->shape == SG_PHYSICS_COMPOUND)
        for (uint32_t i = 0; i < m->comp_count; i++) if (m->comps[i].id == out->mesh_id) *volume = m->comps[i].info.volume;
    return SG_OK;
}

static void rag_rebuild(phys_module* m)
{
    if (!m->phys || !m->rag) return;
    sg_scene* scene = sg_scene_module_get(m->game);
    if (sgp_ragdolls_rebuild(m->rag, m->phys, scene, rag_shape, m) != SG_OK)
        sg_log(m->ctx, SG_LOG_ERROR, "ragdolls: %s", sg_last_error());
}

/* scene entity "body" JSON -> sg_physics_body (scene space = physics space) */
static float jnum(const cJSON* o, const char* k, float d)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, k);
    return cJSON_IsNumber(v) ? (float)v->valuedouble : d;
}
static void jvec(const cJSON* o, const char* k, float* out, int n)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, k);
    if (!cJSON_IsArray(v)) return;
    for (int i = 0; i < n && i < cJSON_GetArraySize(v); i++) {
        const cJSON* e = cJSON_GetArrayItem(v, i);
        if (cJSON_IsNumber(e)) out[i] = (float)e->valuedouble;
    }
}
static bool jbool(const cJSON* o, const char* k)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, k);
    return cJSON_IsTrue(v);
}

static sg_result patch_scene_bodies(phys_module* m, sg_scene* scene, const uint32_t* ids, uint32_t count, bool reset)
{
    if (reset) {
        m->entry_count = 0; m->mesh_count = 0; m->edit_free_count = 0;
        sg_physics_clear_meshes(m->phys);
        sg_physics_clear_hulls(m->phys);
        m->hull_count = 0;
        m->comp_count = 0;
    }
    uint32_t n = reset ? sg_scene_entity_count(scene) : count;
    sg_result result = SG_OK;
    float* hull_pts = NULL;
    float* kid_pts = NULL;
    sg_physics_child kid[SGP_COMPOUND_MAX_CHILDREN];
    for (uint32_t i = 0; i < n && result == SG_OK; i++) {
        const sg_scene_entity* e = reset ? sg_scene_entity_at(scene, i) : sg_scene_find_entity(scene, ids[i]);
        const cJSON* b = e ? e->body : NULL;
        if (!cJSON_IsObject(b)) {
            phys_entry* old = reset ? NULL : entry_find(m, ids[i]);
            if (old) {
                result = sg_physics_free_bodies(m->phys, &old->slot, 1);
                if (m->edit_free_count == m->edit_free_cap) {
                    uint32_t cap = m->edit_free_cap ? m->edit_free_cap * 2 : 32;
                    uint32_t* slots = realloc(m->edit_free, (size_t)cap * 4);
                    if (slots) { m->edit_free = slots; m->edit_free_cap = cap; }
                }
                if (m->edit_free_count < m->edit_free_cap) m->edit_free[m->edit_free_count++] = old->slot;
                *old = m->entries[--m->entry_count];
            }
            continue;
        }
        sg_physics_body in;
        in.size = (uint32_t)sizeof in;   /* defaults respect the declared size */
        sg_physics_body_defaults(&in);
        in.entity_id = e->id;
        memcpy(in.position, e->position, 12);
        memcpy(in.rotation, e->rotation, 16);
        memcpy(in.scale, e->scale, 12);
        const cJSON* t = cJSON_GetObjectItemCaseSensitive(b, "type");
        const char* ts = cJSON_IsString(t) ? t->valuestring : "dynamic";
        in.type = strcmp(ts, "static") == 0 ? SG_PHYSICS_TYPE_STATIC : strcmp(ts, "kinematic") == 0 ? SG_PHYSICS_TYPE_KINEMATIC : SG_PHYSICS_TYPE_DYNAMIC;
        const cJSON* s = cJSON_GetObjectItemCaseSensitive(b, "shape");
        const char* ss = cJSON_IsString(s) ? s->valuestring : "box";
        jvec(b, "center", in.center, 3);
        if (strcmp(ss, "sphere") == 0) {
            in.shape = SG_PHYSICS_SHAPE_SPHERE;
            in.dims[0] = jnum(b, "radius", 0.5f);
        } else if (strcmp(ss, "capsule") == 0) {
            in.shape = SG_PHYSICS_SHAPE_CAPSULE;
            in.dims[0] = jnum(b, "radius", 0.5f);
            float hgt = jnum(b, "height", 2.0f);
            float half = fmaxf(0.0f, 0.5f * hgt - in.dims[0]);
            float a[3] = { in.center[0], in.center[1] - half, in.center[2] }, c[3] = { in.center[0], in.center[1] + half, in.center[2] };
            jvec(b, "start", a, 3);
            jvec(b, "end", c, 3);
            memcpy(in.capsule_a, a, 12);
            memcpy(in.capsule_b, c, 12);
        } else if (strcmp(ss, "compound") == 0) {
            /* "children": [{ "shape": box|sphere|capsule|hull, "size", "center", "rotation", "radius", "start", "end", "points" }] */
            const cJSON* kids = cJSON_GetObjectItemCaseSensitive(b, "children");
            int nk = cJSON_IsArray(kids) ? cJSON_GetArraySize(kids) : 0;
            if (nk <= 0 || nk > SGP_COMPOUND_MAX_CHILDREN) { sg_log(NULL, SG_LOG_WARN, "physics: entity %u: compound needs 1..64 children", e->id); continue; }
            in.shape = SG_PHYSICS_SHAPE_COMPOUND;
            memset(kid, 0, sizeof kid);
            uint32_t pts_used = 0;
            for (int k = 0; k < nk; k++) {
                const cJSON* kj = cJSON_GetArrayItem(kids, k);
                sg_physics_child* c = &kid[k];
                c->size = (uint32_t)sizeof *c;
                const cJSON* ks = cJSON_GetObjectItemCaseSensitive(kj, "shape");
                const char* kss = cJSON_IsString(ks) ? ks->valuestring : "box";
                jvec(kj, "center", c->center, 3);
                c->rotation[3] = 1;
                jvec(kj, "rotation", c->rotation, 4);
                if (strcmp(kss, "sphere") == 0) { c->shape = SG_PHYSICS_SHAPE_SPHERE; c->dims[0] = jnum(kj, "radius", 0.5f); }
                else if (strcmp(kss, "capsule") == 0) {
                    c->shape = SG_PHYSICS_SHAPE_CAPSULE;
                    c->dims[0] = jnum(kj, "radius", 0.5f);
                    float half = fmaxf(0.0f, 0.5f * jnum(kj, "height", 2.0f) - c->dims[0]);
                    float a[3] = { c->center[0], c->center[1] - half, c->center[2] }, z[3] = { c->center[0], c->center[1] + half, c->center[2] };
                    jvec(kj, "start", a, 3);
                    jvec(kj, "end", z, 3);
                    memcpy(c->capsule_a, a, 12);
                    memcpy(c->capsule_b, z, 12);
                } else if (strcmp(kss, "hull") == 0) {
                    c->shape = SG_PHYSICS_SHAPE_HULL;
                    const cJSON* pts = cJSON_GetObjectItemCaseSensitive(kj, "points");
                    int np = cJSON_IsArray(pts) ? cJSON_GetArraySize(pts) : 0;
                    bool nested = np > 0 && cJSON_IsArray(cJSON_GetArrayItem(pts, 0));
                    uint32_t cnt = nested ? (uint32_t)np : (uint32_t)np / 3;
                    kid_pts = realloc(kid_pts, (size_t)(pts_used + cnt) * 12);
                    for (uint32_t q2 = 0; q2 < cnt; q2++) for (int c2 = 0; c2 < 3; c2++) {
                        const cJSON* e2 = nested ? cJSON_GetArrayItem(cJSON_GetArrayItem(pts, (int)q2), c2) : cJSON_GetArrayItem(pts, (int)(q2 * 3 + c2));
                        kid_pts[(pts_used + q2) * 3 + c2] = cJSON_IsNumber(e2) ? (float)e2->valuedouble : 0.0f;
                    }
                    c->hull_point_count = cnt;
                    c->hull_point_stride = 3;
                    c->hull_points = (const float*)(uintptr_t)pts_used;   /* offset, patched below */
                    pts_used += cnt;
                } else { c->shape = SG_PHYSICS_SHAPE_BOX; c->dims[0] = c->dims[1] = c->dims[2] = 1; jvec(kj, "size", c->dims, 3); }
            }
            for (int k = 0; k < nk; k++) if (kid[k].shape == SG_PHYSICS_SHAPE_HULL) kid[k].hull_points = kid_pts + 3 * (uintptr_t)kid[k].hull_points;
            in.children = kid;
            in.child_count = (uint32_t)nk;
        } else if (strcmp(ss, "hull") == 0) {
            /* "points": [[x,y,z], ...] or flat [x,y,z,...]; else the entity's mesh vertices */
            in.shape = SG_PHYSICS_SHAPE_HULL;
            const cJSON* pts = cJSON_GetObjectItemCaseSensitive(b, "points");
            int np = cJSON_IsArray(pts) ? cJSON_GetArraySize(pts) : 0;
            if (np > 0) {
                bool nested = cJSON_IsArray(cJSON_GetArrayItem(pts, 0));
                uint32_t cnt = nested ? (uint32_t)np : (uint32_t)np / 3;
                hull_pts = realloc(hull_pts, (size_t)cnt * 12);
                for (uint32_t k = 0; k < cnt; k++) for (int c2 = 0; c2 < 3; c2++) {
                    const cJSON* e2 = nested ? cJSON_GetArrayItem(cJSON_GetArrayItem(pts, (int)k), c2) : cJSON_GetArrayItem(pts, (int)(k * 3 + c2));
                    hull_pts[k * 3 + c2] = cJSON_IsNumber(e2) ? (float)e2->valuedouble : 0.0f;
                }
                in.mesh_vertices = hull_pts;
                in.mesh_vertex_count = cnt;
                in.mesh_vertex_stride = 3;
            } else {
                sg_scene_mesh_data md;
                if (e->mesh == UINT32_MAX || sg_scene_mesh_get(scene, e->mesh, &md) != SG_OK || md.vertex_count < 4) {
                    sg_log(NULL, SG_LOG_WARN, "physics: entity %u has a hull body without points or mesh", e->id);
                    continue;
                }
                in.mesh_vertices = md.vertices;
                in.mesh_vertex_count = md.vertex_count;
                in.mesh_vertex_stride = 8;
            }
        } else if (strcmp(ss, "mesh") == 0) {
            in.shape = SG_PHYSICS_SHAPE_MESH;
            in.type = SG_PHYSICS_TYPE_STATIC;
            sg_scene_mesh_data md;
            if (e->mesh == UINT32_MAX || sg_scene_mesh_get(scene, e->mesh, &md) != SG_OK || !md.vertex_count) {
                sg_log(NULL, SG_LOG_WARN, "physics: entity %u has a mesh body but no mesh", e->id);
                continue;
            }
            in.mesh_vertices = md.vertices;
            in.mesh_vertex_count = md.vertex_count;
            in.mesh_vertex_stride = 8;
            in.mesh_indices = md.indices;
            in.mesh_index_count = md.index_count;
        } else {
            in.shape = SG_PHYSICS_SHAPE_BOX;
            in.dims[0] = in.dims[1] = in.dims[2] = 1;
            jvec(b, "size", in.dims, 3);
        }
        in.friction = jnum(b, "friction", 0.6f);
        in.restitution = jnum(b, "restitution", 0.0f);
        in.mass = jnum(b, "mass", 0.0f);
        in.density = jnum(b, "density", 0.0f);
        in.gravity_scale = jnum(b, "gravity_scale", 1.0f);
        in.linear_damping = jnum(b, "linear_damping", 0.0f);
        in.angular_damping = jnum(b, "angular_damping", 0.0f);
        jvec(b, "velocity", in.linear_velocity, 3);
        jvec(b, "angular_velocity", in.angular_velocity, 3);
        if (jbool(b, "lock_x")) in.flags |= SG_PHYSICS_BODY_LOCK_X;
        if (jbool(b, "lock_y")) in.flags |= SG_PHYSICS_BODY_LOCK_Y;
        if (jbool(b, "lock_z")) in.flags |= SG_PHYSICS_BODY_LOCK_Z;
        if (jbool(b, "lock_rotation")) in.flags |= SG_PHYSICS_BODY_LOCK_ROT_X | SG_PHYSICS_BODY_LOCK_ROT_Y | SG_PHYSICS_BODY_LOCK_ROT_Z;
        /* collision filtering: "group" (bodies sharing a nonzero group never collide), "category" / "mask" (16 bits
           each; a pair collides when each one's category is in the other's mask; "mask": 0 = collides with nothing) */
        in.collision_group = (uint32_t)jnum(b, "group", 0.0f);
        if (cJSON_GetObjectItemCaseSensitive(b, "category") || cJSON_GetObjectItemCaseSensitive(b, "mask"))
            in.collision_filter = ((uint32_t)jnum(b, "category", 1.0f) & 0xFFFFu) | (((uint32_t)jnum(b, "mask", 65535.0f) & 0xFFFFu) << 16);
        in.instance_slot = e->slot;
        phys_entry* pe = reset ? NULL : entry_find(m, e->id);
        if (!pe) {
            uint32_t slot = m->entry_count;
            if (!reset) {
                if (m->edit_free_count) slot = m->edit_free[--m->edit_free_count];
                else {
                    sg_physics_buffers buffers; sg_physics_get_buffers(m->phys, &buffers);
                    uint32_t hwm = 0, bump = 0;
                    result = sg_immediate_download(m->ctx, buffers.counters, SGC_HWM * 4, &hwm, 4);
                    if (result == SG_OK) result = sg_immediate_download(m->ctx, buffers.counters, SGC_BUMP * 4, &bump, 4);
                    slot = hwm > bump ? hwm : bump;
                }
            }
            if (result != SG_OK) break;
            if (slot >= sg_physics_max_bodies(m->phys)) { result = sg_fail(SG_ERROR, "physics: no free scene body slots"); break; }
            pe = entry_add(m);
            if (!pe) { result = sg_fail(SG_ERROR, "physics: out of memory"); break; }
            pe->entity_id = e->id; pe->slot = slot;
        }
        result = convert_body(m, &in, SG_PHYSICS_SPACE_SGPU, &pe->desc);
        if (result == SG_OK && !reset) result = sg_physics_write_bodies(m->phys, &pe->slot, &pe->desc, 1);
    }
    free(hull_pts);
    free(kid_pts);
    if (result != SG_OK) return result;
    return reset ? sync_all(m) : upload_entity_map(m);
}

static sg_result load_scene_bodies(phys_module* m, sg_scene* scene)
{
    return patch_scene_bodies(m, scene, NULL, 0, true);
}

/* ------------------------------------------------------------------ module callbacks */
static const cJSON* physics_entry(const cJSON* project)
{
    const cJSON* sg = cJSON_GetObjectItemCaseSensitive(project, "sgpu");
    if (!sg) return NULL;
    const cJSON* ph = cJSON_GetObjectItemCaseSensitive(sg, "physics");
    /* "physics": false: a game without any. A scene with characters would get a world for their ragdolls otherwise. (Its
       narrow phase alone wants 13.8 KB of scratch a lane: 1.6 GB of video memory on a card of 114,688 lanes, for good.) */
    if (cJSON_IsFalse(ph)) return NULL;
    if (ph) return ph;
    return cJSON_GetObjectItemCaseSensitive(sg, "scene");   /* scenes carry bodies */
}

static char* physics_glsl(const cJSON* project)
{
    if (!physics_entry(project)) return NULL;
    const char* text = "#include \"physics/sgpu_physics.glsl\"\n";   /* embedded engine include */
    char* s = malloc(strlen(text) + 1);
    if (s) strcpy(s, text);
    return s;
}

static uint32_t physics_layout(const cJSON* project, sg_binding_layout* out, uint32_t max)
{
    if (!physics_entry(project) || max < 7) return 0;
    return sg_physics_gameplay_layout(SG_BINDING_PHYSICS, out);
}

/* every kernel of a step in the game's profiler (SGPU_GPU_PROFILE=1), as phys:<kernel> */
static uint32_t profile_kernel_begin(void* user, VkCommandBuffer cmd, const char* kernel)
{
    return sg_game_profile_begin((sg_game*)user, cmd, "phys:%s", kernel);
}
static void profile_kernel_end(void* user, VkCommandBuffer cmd, uint32_t scope)
{
    sg_game_profile_end((sg_game*)user, cmd, scope);
}

static sg_result ensure_phys(phys_module* m)
{
    if (m->phys) return SG_OK;
    sg_result made = sg_physics_create(m->ctx, &m->desc, &m->phys);
    if (made == SG_OK && getenv("SGPU_GPU_PROFILE")) sg_physics_set_profile_hook(m->phys, profile_kernel_begin, profile_kernel_end, m->game);
    return made;
}

static bool scene_has_bodies(sg_scene* scene)
{
    uint32_t n = scene ? sg_scene_entity_count(scene) : 0;
    for (uint32_t i = 0; i < n; i++) {
        const sg_scene_entity* e = sg_scene_entity_at(scene, i);
        if (e && cJSON_IsObject((const cJSON*)e->body)) return true;
    }
    return false;
}

static sg_result physics_create(sg_game* game, const cJSON* project, void** state)
{
    *state = NULL;
    if (!physics_entry(project)) return SG_OK;
    const cJSON* sg = cJSON_GetObjectItemCaseSensitive(project, "sgpu");
    const cJSON* ph = cJSON_GetObjectItemCaseSensitive(sg, "physics");
    sg_physics_desc d;
    sg_physics_desc_defaults(&d);
    double tdt = sg_game_tick_delta(game);
    d.tick_rate = tdt > 0 ? (float)(1.0 / tdt) : 60.0f;
    const cJSON* tr = cJSON_GetObjectItemCaseSensitive(sg, "tickRate");
    if (cJSON_IsNumber(tr) && tr->valuedouble > 0) d.tick_rate = (float)tr->valuedouble;
    d.ragdoll_blocks = 32;        /* simultaneously limp characters ("maxRagdolls") */
    d.ragdoll_block_size = 24;    /* parts per ragdoll ("ragdollParts") */
    if (cJSON_IsObject(ph)) {
        d.max_bodies = (uint32_t)jnum(ph, "maxBodies", (float)d.max_bodies);
        d.max_joints = (uint32_t)jnum(ph, "maxJoints", 0);
        d.max_pairs = (uint32_t)jnum(ph, "maxPairs", 0);
        d.max_mesh_triangles = (uint32_t)jnum(ph, "maxMeshTriangles", 0);
        d.max_meshes = (uint32_t)jnum(ph, "maxMeshes", 0);
        d.max_commands = (uint32_t)jnum(ph, "maxCommands", 0);
        d.max_queries = (uint32_t)jnum(ph, "maxQueries", 0);
        jvec(ph, "gravity", d.gravity, 3);
        d.substeps = (uint32_t)jnum(ph, "substeps", (float)d.substeps);
        d.iterations = (uint32_t)jnum(ph, "iterations", (float)d.iterations);
        d.relax_iterations = (uint32_t)jnum(ph, "relaxIterations", (float)d.relax_iterations);
        d.cell_size = jnum(ph, "cellSize", d.cell_size);
        d.contact_hertz = jnum(ph, "contactHertz", 0);
        d.joint_hertz = jnum(ph, "jointHertz", 0);
        const cJSON* so = cJSON_GetObjectItemCaseSensitive(ph, "solver");
        if (cJSON_IsString(so) && strcmp(so->valuestring, "jacobi") == 0) d.solver = SG_PHYSICS_SOLVER_JACOBI;
        /* "deterministic": true — bit-identical steps (rollback games: exact re-simulation, and the same bits on every
           peer with the same GPU); the Jacobi solver is never deterministic (atomic float sums) */
        const cJSON* det = cJSON_GetObjectItemCaseSensitive(ph, "deterministic");
        if (cJSON_IsTrue(det)) { d.flags |= SG_PHYSICS_DETERMINISTIC; d.solver = SG_PHYSICS_SOLVER_GRAPH_COLOR; }
        d.ragdoll_blocks = (uint32_t)jnum(ph, "maxRagdolls", (float)d.ragdoll_blocks);
        d.ragdoll_block_size = (uint32_t)jnum(ph, "ragdollParts", (float)d.ragdoll_block_size);
        const cJSON* sl = cJSON_GetObjectItemCaseSensitive(ph, "sleep");   /* true | false | "island" | "body" */
        if (cJSON_IsFalse(sl)) d.flags |= SG_PHYSICS_NO_SLEEP;
        if (cJSON_IsString(sl) && strcmp(sl->valuestring, "body") == 0) d.flags |= SG_PHYSICS_BODY_SLEEP;
        if (cJSON_IsString(sl) && strcmp(sl->valuestring, "island") == 0) d.flags |= SG_PHYSICS_ISLAND_SLEEP;
    }
    phys_module* m = calloc(1, sizeof *m);
    if (!m) return sg_fail(SG_ERROR, "physics: out of memory");
    m->ctx = sg_game_context(game);
    m->game = game;
    m->rag = sgp_ragdolls_create(m->ctx);
    m->desc = d;
    /* the kernels' pipelines load on loader threads and the world steps once they exist (sg_physics_ready), under the
       components' progressive-load rule: SGPU_PROGRESSIVE=1 on, =0 off, unset = on with a window, off headless (tests
       and recordings deterministic). The first frame no longer waits for 69 pipeline creations (or dxc compiles). */
    {
        const char* e = getenv("SGPU_PROGRESSIVE");
        bool async = e && e[0] == '1' ? true : e && e[0] == '0' ? false : !(m->ctx->flags & SG_CONTEXT_HEADLESS);
        if (async) m->desc.flags |= SG_PHYSICS_ASYNC_KERNELS;
    }
    m->editing = sg_game_is_editing(game) != 0;
    /* An explicit "physics" block means gameplay may spawn bodies from shaders: create the world now. Scene-only
       projects (editor scene views, asset previews) get it on the first reset that finds a "body", or on the first
       editor call that pushes bodies, so they cost nothing otherwise. */
    if (cJSON_IsObject(ph)) {
        sg_result r = ensure_phys(m);
        if (r != SG_OK) { free(m); return r; }
    }
    *state = m;
    return SG_OK;
}

static void physics_destroy(sg_game* game, void* state)
{
    phys_module* m = state;
    if (!m) return;
    sgp_ragdolls_destroy(m->rag);
    sg_physics_destroy(m->phys);
    free(m->entries);
    free(m->hulls);
    free(m->comps);
    free(m->meshes);
    free(m->edit_free);
    free(m);
}

static void physics_reset(sg_game* game, void* state, VkCommandBuffer cmd)
{
    phys_module* m = state;
    (void)cmd;
    sg_result r;
    sg_scene* scene = m->api_bodies ? NULL : sg_scene_module_get(game);
    sg_scene* rscene = sg_scene_module_get(game);
    if (!m->phys && !m->api_bodies && !scene_has_bodies(scene) && !sgp_ragdolls_scene_wants(rscene)) return;   /* nothing to simulate: stay unallocated */
    r = ensure_phys(m);
    if (r == SG_OK) {
        if (m->api_bodies) r = sync_all(m);
        else r = scene ? load_scene_bodies(m, scene) : sg_physics_set_bodies(m->phys, NULL, 0);
    }
    if (r != SG_OK) sg_log(sg_game_context(game), SG_LOG_ERROR, "physics reset: %s", sg_last_error());
    if (r == SG_OK) rag_rebuild(m);
    m->play_frames = 0;
}

SG_API sg_result sg_game_sync_scene_physics(sg_game* game)
{
    if (!game) return sg_fail(SG_ERROR_INVALID_ARG, "sync_scene_physics: game is NULL");
    phys_module* m = sg_game_module_state(game, "physics");
    if (!m) return SG_OK;
    if (!sg_game_is_editing(game)) return sg_fail(SG_ERROR_INVALID_ARG, "sync_scene_physics requires edit mode");
    if (m->api_bodies) return sg_fail(SG_ERROR_INVALID_ARG, "sync_scene_physics cannot replace API-owned bodies");
    sg_scene* scene = sg_scene_module_get(game);
    sg_result r = ensure_phys(m);
    if (r == SG_OK) r = scene ? load_scene_bodies(m, scene) : sg_physics_set_bodies(m->phys, NULL, 0);
    if (r == SG_OK) { rag_rebuild(m); m->play_frames = 0; m->editing = true; }
    return r;
}

SG_API sg_result sg_game_patch_scene_physics(sg_game* game, const uint32_t* ids, uint32_t count)
{
    if (!game || (count && !ids)) return sg_fail(SG_ERROR_INVALID_ARG, "patch_scene_physics: invalid arguments");
    phys_module* m = sg_game_module_state(game, "physics");
    if (!m || !count) return SG_OK;
    if (m->api_bodies) return sg_fail(SG_ERROR_INVALID_ARG, "patch_scene_physics requires scene-authored bodies");
    sg_scene* scene = sg_scene_module_get(game);
    sg_result r = ensure_phys(m);
    if (r == SG_OK) r = patch_scene_bodies(m, scene, ids, count, false);
    if (r == SG_OK) m->authoring_queries_dirty = true;
    return r;
}

static uint32_t physics_bind(sg_game* game, void* state, sg_bind* out, uint32_t max)
{
    phys_module* m = state;
    if (max < 7 || !m->phys) return 0;   /* no world yet: the game binds dummies */
    return sg_physics_gameplay_binds(m->phys, SG_BINDING_PHYSICS, out);
}

static void physics_tick(sg_game* game, void* state, VkCommandBuffer cmd, uint64_t tick)
{
    phys_module* m = state;
    bool editing = sg_game_is_editing(game) != 0;
    if (!m->phys) { m->editing = editing; return; }
    if (!sg_physics_ready(m->phys)) return;   /* kernels still loading: nothing records (the edit / play sync waits too) */
    if (editing != m->editing) {
        /* play starts from the edit state, and edit mode gets the edit state back */
        m->editing = editing;
        if (sync_all(m) != SG_OK) sg_log(sg_game_context(game), SG_LOG_ERROR, "physics sync: %s", sg_last_error());
    }
    sg_scene* rscene = sg_scene_module_get(game);
    /* the ragdoll clock is the tick clock (+1 so 0 means "never tracked") */
    sgp_ragdolls_tick(m->rag, m->phys, rscene, cmd, (float)(1.0 + (double)tick * sg_game_tick_delta(game)));
    if (editing) sg_physics_record_ragdoll_reset(m->phys, cmd);
    if (editing) {
        sg_physics_record_refresh(m->phys, cmd);
        sg_physics_record_queries(m->phys, cmd);
    } else {
        sg_physics_record_step(m->phys, cmd, (float)sg_game_tick_delta(game));
    }
    m->authoring_queries_dirty = false;
    /* scene instances: transforms in play; in edit mode only the instance -> body link (position.w) */
    sg_scene* scene = sg_scene_module_get(game);
    if (scene) {
        sg_scene_gpu gpu;
        sg_scene_get_gpu(scene, &gpu);
        if (gpu.instances)
            sg_physics_record_export(m->phys, cmd, gpu.instances, 0, 64,
                                     SGP_EXPORT_POS_QUAT | SGP_EXPORT_FLAGGED | (editing ? SGP_EXPORT_ID_ONLY : 0u),
                                     0, sg_physics_max_bodies(m->phys), 0, gpu.instance_capacity);
    }
}

/* start of a frame: registration follows scene changes (one-off, blocking) */
static void physics_begin_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    phys_module* m = state;
    (void)cmd;
    if (m->phys && !sg_physics_ready(m->phys)) return;
    if (m->phys && m->rag && sgp_ragdolls_stale(m->rag, sg_scene_module_get(game))) rag_rebuild(m);
}

/* every frame before the scene renders: ragdoll pose tracking and export into the bone palette (play only) */
static void physics_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    phys_module* m = state;
    if (!m->phys || !m->rag) return;
    if (!sg_physics_ready(m->phys)) return;   /* (play_frames starts counting once the world steps: the autostart waits) */
    if (sg_game_is_editing(game)) { m->play_frames = 0; return; }
    sg_scene* scene = sg_scene_module_get(game);
    sgp_ragdolls_frame(m->rag, m->phys, scene, cmd, (float)(1.0 + (double)sg_game_tick_index(game) * sg_game_tick_delta(game)));
    if (++m->play_frames == 3) {
        const uint32_t* ids = NULL;
        uint32_t n = sgp_ragdolls_autostart(m->rag, &ids);
        for (uint32_t i = 0; i < n; i++) sgp_ragdolls_command(m->rag, m->phys, scene, ids[i], SGP_RAGDOLL_START, NULL, NULL, 0, 0);
    }
}

static void physics_update(sg_game* game, void* state, double dt)
{
    phys_module* m = state;
    sg_physics_stats st;
    if (m->phys && sg_physics_get_stats(m->phys, &st) == SG_OK) {
        sg_game_set_body_count(game, st.bodies_alive);
        /* debugging: SGPU_PHYSICS_STATS=N logs the step stats every N steps */
        static int every = -1;
        if (every < 0) every = getenv("SGPU_PHYSICS_STATS") ? atoi(getenv("SGPU_PHYSICS_STATS")) : 0;
        static uint64_t last;
        if (every > 0 && st.step >= last + (uint64_t)every) {
            last = st.step;
            sg_log(sg_game_context(game), SG_LOG_INFO, "physics: step %llu %.2f ms, bodies %u (awake %u), pairs %u, touching %u, colours %u, overflow colour %u, late %u, flags 0x%x",
                   (unsigned long long)st.step, st.gpu_ms, st.bodies_alive, st.bodies_awake, st.pairs, st.contacts, st.colors_used, st.color_serial, st.colors_late, st.overflow);
        }
    }
}

/* ------------------------------------------------------------------ network replication (src/net, module.h)
 *
 * Snapshot section (GPU copies only, no CPU reads):
 *   [counters words 0..63] [free-slot stack: max_bodies uints] [joints: max_joints x JOINT_FLOATS] [bodies 0..n)
 * n = body slot high-water mark from the (a few steps old) stats + 64 headroom, rounded to 64, clamped to max_bodies;
 * the client derives n from the section size. Contact manifolds / warm-start data are not replicated: the client's
 * solver warm-starts from its own cache and converges within a step. After a restore the joint graph is recoloured. */
static VkDeviceSize snap_fixed_bytes(phys_module* m)
{
    const sg_physics_desc* d = sg_physics_get_desc(m->phys);
    return (VkDeviceSize)SGC_COUNT * 4 + (VkDeviceSize)sg_physics_max_bodies(m->phys) * 4 + (VkDeviceSize)d->max_joints * JOINT_FLOATS * 4;
}

static uint32_t physics_snapshot_size(sg_game* game, void* state)
{
    phys_module* m = state;
    (void)game;
    if (!m || !m->phys) return 0;
    uint32_t max = sg_physics_max_bodies(m->phys), n = max;
    sg_physics_stats st;
    if (sg_physics_get_stats(m->phys, &st) == SG_OK && st.body_slots) n = (st.body_slots + 64 + 63) & ~63u;
    if (n > max) n = max;
    return (uint32_t)(snap_fixed_bytes(m) + (VkDeviceSize)n * SGP_BODY_FLOATS * 4);
}

/* copies the section layout between the physics buffers and buf (to_buf = snapshot, else restore) */
static void snap_copy(phys_module* m, VkCommandBuffer cmd, sg_buffer* buf, VkDeviceSize offset, uint32_t size, bool to_buf)
{
    const sg_physics_desc* d = sg_physics_get_desc(m->phys);
    VkDeviceSize fixed = snap_fixed_bytes(m), body_bytes = (VkDeviceSize)SGP_BODY_FLOATS * 4;
    if (size < fixed || (size - fixed) % body_bytes) return;
    uint32_t n = (uint32_t)((size - fixed) / body_bytes), max = sg_physics_max_bodies(m->phys);
    if (n > max) return;
    struct { sg_buffer* b; VkDeviceSize at, bytes; } parts[4] = {
        { sgp_debug_buffer(m->phys, SGP_B_COUNTERS), 0, (VkDeviceSize)SGC_COUNT * 4 },
        { sgp_debug_buffer(m->phys, SGP_B_SCRATCH), (VkDeviceSize)SCR_FREE * 4, (VkDeviceSize)max * 4 },
        { sgp_debug_buffer(m->phys, SGP_B_JOINTS), 0, (VkDeviceSize)d->max_joints * JOINT_FLOATS * 4 },
        { sgp_debug_buffer(m->phys, SGP_B_BODIES), 0, (VkDeviceSize)n * body_bytes },
    };
    VkDeviceSize o = offset;
    for (int i = 0; i < 4; i++) {
        if (!parts[i].bytes) continue;
        if (parts[i].b && parts[i].b->buffer && parts[i].at + parts[i].bytes <= parts[i].b->size) {
            VkBufferCopy c = to_buf ? (VkBufferCopy){ parts[i].at, o, parts[i].bytes } : (VkBufferCopy){ o, parts[i].at, parts[i].bytes };
            if (to_buf) vkCmdCopyBuffer(cmd, parts[i].b->buffer, buf->buffer, 1, &c);
            else vkCmdCopyBuffer(cmd, buf->buffer, parts[i].b->buffer, 1, &c);
        }
        o += parts[i].bytes;
    }
    if (!to_buf) {
        /* the joint graph is recoloured from the restored joints at the next step */
        sg_cmd_barrier(cmd);
        sg_buffer* counters = sgp_debug_buffer(m->phys, SGP_B_COUNTERS);
        if (counters && counters->buffer) vkCmdFillBuffer(cmd, counters->buffer, (VkDeviceSize)SGC_JOINT_DIRTY * 4, 4, 1);
        /* islands are rebuilt from the restored bodies: drop the links sleeping bodies keep across steps */
        sg_buffer* islands = sgp_debug_buffer(m->phys, SGP_B_ISLANDS);
        if (islands && islands->buffer) vkCmdFillBuffer(cmd, islands->buffer, 0, VK_WHOLE_SIZE, 0xFFFFFFFFu);
    }
    sg_cmd_barrier(cmd);
}

static void physics_snapshot_record(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* dst, VkDeviceSize offset, uint32_t size)
{
    phys_module* m = state;
    (void)game;
    if (m && m->phys) snap_copy(m, cmd, dst, offset, size, true);
}

static void physics_restore_record(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* src, VkDeviceSize offset, uint32_t size)
{
    phys_module* m = state;
    (void)game;
    if (m && m->phys && !m->editing) snap_copy(m, cmd, src, offset, size, false);
}

/* ------------------------------------------------------------------ rollback (module.h rollback_*, src/net/rollback_module.c)
 *
 * Everything a step reads from the previous one, so a re-simulated step gives the same bits as the first run:
 *   [bodies 0..n) (hashed: positions, velocities, sleep)] [counters] [scratch: free-slot stacks] [joints] [body extras]
 *   [islands] [warm-start hash keys] [warm-start hash data]
 * n = the body slot high-water mark + 64, as for net snapshots. Whole buffers otherwise (GPU copies; no recolour or island
 * reset on load: the saved islands and warm starts are the ones the step expects). */
static const uint32_t RB_PARTS[] = { SGP_B_COUNTERS, SGP_B_SCRATCH, SGP_B_JOINTS, SGP_B_BODY_EXTRA, SGP_B_ISLANDS };   /* + the warm-start table, packed */

static VkDeviceSize rb_body_bytes(phys_module* m)
{
    uint32_t max = sg_physics_max_bodies(m->phys), n = 64;
    sg_physics_stats st;
    if (sg_physics_get_stats(m->phys, &st) == SG_OK) while (n < st.body_slots + 64) n *= 2;
    if (n < m->rb_bodies) n = m->rb_bodies;   /* a stable size: the ring keeps its saved ticks */
    if (n > max) n = max;
    m->rb_bodies = n;
    return (VkDeviceSize)n * SGP_BODY_FLOATS * 4;
}

static uint32_t physics_rollback_size(sg_game* game, void* state, uint32_t* hashed)
{
    phys_module* m = state;
    if (!m || !m->phys || m->editing) return 0;
    /* a world without bodies has nothing to roll back (the ring re-forms once, when the first body appears) */
    sg_physics_stats ps;
    if (!m->rb_bodies && (sg_physics_get_stats(m->phys, &ps) != SG_OK || !ps.body_slots)) return 0;
    VkDeviceSize total = rb_body_bytes(m);
    if (hashed) *hashed = (uint32_t)total;
    for (size_t i = 0; i < sizeof RB_PARTS / sizeof RB_PARTS[0]; i++) {
        sg_buffer* b = sgp_debug_buffer(m->phys, RB_PARTS[i]);
        if (b && b->buffer) total += (b->size + 15) & ~(VkDeviceSize)15;
    }
    sg_buffer* ev = sgp_events_buffer(m->phys);
    if (ev) total += (ev->size + 15) & ~(VkDeviceSize)15;
    total += (sgp_hash_pack_bytes(m->phys) + 15) & ~(VkDeviceSize)15;
    return total > UINT32_MAX ? 0 : (uint32_t)total;
}

static void physics_rollback_copy(phys_module* m, VkCommandBuffer cmd, sg_buffer* buf, VkDeviceSize offset, uint32_t size, bool save)
{
    VkDeviceSize o = offset, end = offset + size, body = (VkDeviceSize)m->rb_bodies * SGP_BODY_FLOATS * 4;   /* as rollback_size measured it */
    sg_buffer* bodies = sgp_debug_buffer(m->phys, SGP_B_BODIES);
    if (bodies && bodies->buffer && body <= bodies->size && o + body <= end) {
        VkBufferCopy c = save ? (VkBufferCopy){ 0, o, body } : (VkBufferCopy){ o, 0, body };
        if (save) vkCmdCopyBuffer(cmd, bodies->buffer, buf->buffer, 1, &c); else vkCmdCopyBuffer(cmd, buf->buffer, bodies->buffer, 1, &c);
    }
    o += body;
    for (size_t i = 0; i < sizeof RB_PARTS / sizeof RB_PARTS[0]; i++) {
        sg_buffer* b = sgp_debug_buffer(m->phys, RB_PARTS[i]);
        if (!b || !b->buffer) continue;
        if (o + b->size > end) break;
        VkBufferCopy c = save ? (VkBufferCopy){ 0, o, b->size } : (VkBufferCopy){ o, 0, b->size };
        if (save) vkCmdCopyBuffer(cmd, b->buffer, buf->buffer, 1, &c); else vkCmdCopyBuffer(cmd, buf->buffer, b->buffer, 1, &c);
        o += (b->size + 15) & ~(VkDeviceSize)15;
    }
    sg_buffer* ev = sgp_events_buffer(m->phys);
    if (ev && o + ev->size <= end) {
        VkBufferCopy c = save ? (VkBufferCopy){ 0, o, ev->size } : (VkBufferCopy){ o, 0, ev->size };
        if (save) vkCmdCopyBuffer(cmd, ev->buffer, buf->buffer, 1, &c); else vkCmdCopyBuffer(cmd, buf->buffer, ev->buffer, 1, &c);
        o += (ev->size + 15) & ~(VkDeviceSize)15;
    }
    /* the warm-start table: its used slots only, packed (sgp_hash_pack) */
    VkDeviceSize hp = sgp_hash_pack_bytes(m->phys);
    if (hp && o + hp <= end) { sg_cmd_barrier(cmd); sgp_hash_pack(m->phys, cmd, buf, o, save); }
    sg_cmd_barrier(cmd);
}

static void physics_rollback_save(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* dst, VkDeviceSize offset, uint32_t size)
{
    phys_module* m = state;
    (void)game;
    if (m && m->phys && !m->editing) physics_rollback_copy(m, cmd, dst, offset, size, true);
}

static void physics_rollback_load(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* src, VkDeviceSize offset, uint32_t size)
{
    phys_module* m = state;
    (void)game;
    if (m && m->phys && !m->editing) physics_rollback_copy(m, cmd, src, offset, size, false);
}

/* Desync diagnosis (rollback_module.c): the first body word that differs between this machine's saved tick and the
   host's (both physics_rollback_save layouts: bodies first). */
int sg_physics_rollback_diff(sg_game* game, const uint8_t* mine, const uint8_t* host, uint32_t size, char* out, size_t cap);
int sg_physics_rollback_diff(sg_game* game, const uint8_t* mine, const uint8_t* host, uint32_t size, char* out, size_t cap)
{
    phys_module* m = game ? sg_game_module_state(game, "physics") : NULL;
    if (!m || !m->phys) return 0;
    uint64_t body = (uint64_t)m->rb_bodies * SGP_BODY_FLOATS * 4, words = (body < size ? body : size) / 4;
    const uint32_t* a = (const uint32_t*)mine;
    const uint32_t* b = (const uint32_t*)host;
    for (uint64_t i = 0; i < words; i++) {
        if (a[i] == b[i]) continue;
        float x, y;
        memcpy(&x, &a[i], 4); memcpy(&y, &b[i], 4);
        snprintf(out, cap, "physics body %llu float %llu: %g here, %g on the host", (unsigned long long)(i / SGP_BODY_FLOATS),
                 (unsigned long long)(i % SGP_BODY_FLOATS), x, y);
        return 1;
    }
    for (uint64_t i = words; i < size / 4; i++)
        if (a[i] != b[i]) { snprintf(out, cap, "physics solver state byte %llu (warm starts, islands, joints)", (unsigned long long)(i * 4 - body)); return 1; }
    return 0;
}

static const sg_module physics_module_desc = {
    .name = "physics", .order = 10,
    .glsl = physics_glsl, .layout = physics_layout,
    .create = physics_create, .destroy = physics_destroy, .reset = physics_reset, .bind = physics_bind,
    .tick = physics_tick, .update = physics_update, .begin_frame = physics_begin_frame, .frame = physics_frame,
    .snapshot_size = physics_snapshot_size, .snapshot_record = physics_snapshot_record, .restore_record = physics_restore_record,
    .rollback_size = physics_rollback_size, .rollback_save = physics_rollback_save, .rollback_load = physics_rollback_load,
};
SG_MODULE_REGISTER(physics_module_desc)

sg_physics* sg_physics_module_get(sg_game* game)
{
    phys_module* m = game ? sg_game_module_state(game, "physics") : NULL;
    return m ? m->phys : NULL;
}

/* ------------------------------------------------------------------ exported API
   ABI rule (core.h sg_abi_*): the leading `size` field must be set (>= 8, else SG_ERROR_INVALID_ARG); a caller's
   struct is never touched beyond that size, arrays are walked with it as the stride, and fields past an older
   caller's size read as 0 (new fields are always appended and 0 means their default). */

static void body_defaults_full(sg_physics_body* b)
{
    memset(b, 0, sizeof *b);
    b->size = sizeof *b;
    b->type = SG_PHYSICS_TYPE_DYNAMIC;
    b->shape = SG_PHYSICS_SHAPE_BOX;
    b->rotation[3] = 1;
    b->scale[0] = b->scale[1] = b->scale[2] = 1;
    b->dims[0] = b->dims[1] = b->dims[2] = 1;
    b->friction = 0.6f;
    b->gravity_scale = 1;
    b->instance_slot = SG_PHYSICS_NONE;
}

/* Fills defaults into the caller's struct: b->size must be sizeof(sg_physics_body) as the caller compiled it; only
   that many bytes are written and size is kept. Invalid size: nothing is written (sg_last_error says why). */
SG_API void sg_physics_body_defaults(sg_physics_body* b)
{
    uint32_t n = sg_abi_out_bytes(b, sizeof *b, "sg_physics_body_defaults: body");
    if (!n) return;
    sg_physics_body full;
    body_defaults_full(&full);
    full.size = b->size;
    memcpy(b, &full, n);
}

static phys_module* api_module(sg_game* game)
{
    phys_module* m = game ? sg_game_module_state(game, "physics") : NULL;
    if (!m) sg_fail(SG_ERROR, "physics: this game has no physics (add \"sgpu\":{\"physics\":{}} to project.json)");
    return m;
}



SG_API sg_result sg_game_physics_set_bodies(sg_game* game, const sg_physics_body* bodies, uint32_t count, uint32_t space)
{
    phys_module* m = api_module(game);
    if (!m) return SG_ERROR;
    if (count && !bodies) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_physics_set_bodies: bodies is NULL");
    if (!m->phys && !count) { m->entry_count = 0; m->api_bodies = true; return SG_OK; }
    sg_physics_body* wide = count ? sg_abi_widen(bodies, count, sizeof *wide, "sg_game_physics_set_bodies: bodies") : NULL;
    if (count && !wide) return SG_ERROR_INVALID_ARG;
    sg_result er = ensure_phys(m);
    if (er != SG_OK) { free(wide); return er; }
    if (count > sg_physics_max_bodies(m->phys)) { free(wide); return sg_fail(SG_ERROR_INVALID_ARG, "physics: %u bodies > maxBodies %u", count, sg_physics_max_bodies(m->phys)); }
    vkDeviceWaitIdle(sg_game_context(game)->device);
    sg_physics_clear_meshes(m->phys);
    sg_physics_clear_hulls(m->phys);
    m->hull_count = 0;
    m->comp_count = 0;
    m->entry_count = 0;
    m->api_bodies = true;
    sg_result r = SG_OK;
    for (uint32_t i = 0; i < count && r == SG_OK; i++) {
        const sg_physics_body* bp = &wide[i];
        phys_entry* e = entry_add(m);
        if (!e) { free(wide); return sg_fail(SG_ERROR, "physics: out of memory"); }
        e->entity_id = bp->entity_id;
        e->slot = i;
        r = convert_body(m, bp, space, &e->desc);
    }
    free(wide);
    if (r != SG_OK) { m->entry_count = 0; return r; }
    r = sync_all(m);
    if (r == SG_OK) rag_rebuild(m);   /* hull / compound ids were cleared with the old bodies */
    return r;
}

SG_API sg_result sg_game_physics_update_bodies(sg_game* game, const sg_physics_body* bodies, uint32_t count, uint32_t space)
{
    phys_module* m = api_module(game);
    if (!m) return SG_ERROR;
    if (count && !bodies) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_physics_update_bodies: bodies is NULL");
    if (!count) return SG_OK;
    sg_physics_body* wide = sg_abi_widen(bodies, count, sizeof *wide, "sg_game_physics_update_bodies: bodies");
    if (!wide) return SG_ERROR_INVALID_ARG;
    sg_result er = ensure_phys(m);
    if (er != SG_OK) { free(wide); return er; }
    m->api_bodies = true;
    sg_result r = SG_OK;
    for (uint32_t i = 0; i < count && r == SG_OK; i++) {
        sg_physics_body b = wide[i];
        phys_entry* e = entry_find(m, b.entity_id);
        if (!e) {
            uint32_t slot = free_slot(m);
            if (slot == SGP_NONE) { free(wide); return sg_fail(SG_ERROR, "physics: maxBodies reached"); }
            e = entry_add(m);
            if (!e) { free(wide); return sg_fail(SG_ERROR, "physics: out of memory"); }
            e->entity_id = b.entity_id;
            e->slot = slot;
        }
        r = convert_body(m, &b, space, &e->desc);   /* (a replaced mesh body leaves its old mesh until the next set_bodies) */
        if (r == SG_OK) r = sg_physics_write_bodies(m->phys, &e->slot, &e->desc, 1);
    }
    free(wide);
    return r == SG_OK ? upload_entity_map(m) : r;
}

SG_API sg_result sg_game_physics_remove_bodies(sg_game* game, const uint32_t* ids, uint32_t count)
{
    phys_module* m = api_module(game);
    if (!m) return SG_ERROR;
    if (count && !ids) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_physics_remove_bodies: ids is NULL");
    if (!m->phys) return SG_OK;
    sg_result r = SG_OK;
    for (uint32_t i = 0; i < count && r == SG_OK; i++) {
        phys_entry* e = entry_find(m, ids[i]);
        if (!e) continue;
        r = sg_physics_free_bodies(m->phys, &e->slot, 1);
        *e = m->entries[--m->entry_count];
    }
    return r == SG_OK ? upload_entity_map(m) : r;
}

SG_API sg_result sg_game_physics_get_bodies(sg_game* game, sg_physics_body_state* out, uint32_t max, uint32_t* count, uint32_t space)
{
    phys_module* m = api_module(game);
    if (!m) return SG_ERROR;
    if (count) *count = m->phys ? m->entry_count : 0;
    if (!out || !max || !m->phys) return SG_OK;
    uint32_t n = 0;
    for (uint32_t i = 0; i < m->entry_count; i++) if (m->entries[i].slot + 1 > n) n = m->entries[i].slot + 1;
    if (!n) return SG_OK;
    vkDeviceWaitIdle(sg_game_context(game)->device);
    float* all = malloc((size_t)n * SGP_BODY_FLOATS * 4);
    if (!all) return sg_fail(SG_ERROR, "physics: out of memory");
    sg_result r = sg_physics_read_bodies(m->phys, 0, n, all);
    for (uint32_t i = 0; i < m->entry_count && i < max && r == SG_OK; i++) {
        const phys_entry* e = &m->entries[i];
        const float* b = &all[(size_t)e->slot * SGP_BODY_FLOATS];
        sg_physics_body_state* o = &out[i];
        o->entity_id = e->entity_id;
        o->awake = b[BO_TYPE] == 2.0f && b[BO_SLEEP] < 30.0f;
        /* entity = body * inverse(offset) */
        const float* br = &b[BO_ROT];
        float inv_off[4] = { -e->desc.entity_rotation[0], -e->desc.entity_rotation[1], -e->desc.entity_rotation[2], e->desc.entity_rotation[3] };
        float er[4], wc[3], ep[3];
        qmul(br, inv_off, er);
        qrot(er, e->desc.entity_offset, wc);
        for (int k = 0; k < 3; k++) ep[k] = b[BO_POS + k] - wc[k];
        back_point(space, ep, o->position);
        back_quat(space, er, o->rotation);
        float lv[3] = { b[BO_VEL], b[BO_VEL + 1], b[BO_VEL + 2] };
        if (space == SG_PHYSICS_SPACE_SBOX) for (int k = 0; k < 3; k++) lv[k] /= SBOX_M;
        back_dir(space, lv, o->linear_velocity);
        back_dir(space, &b[BO_ANGVEL], o->angular_velocity);
    }
    free(all);
    return r;
}

static uint32_t entity_of_slot(phys_module* m, uint32_t slot)
{
    for (uint32_t i = 0; i < m->entry_count; i++) if (m->entries[i].slot == slot) return m->entries[i].entity_id;
    return 0;
}

SG_API sg_result sg_game_raycast_batch(sg_game* game, const sg_physics_cast* casts, uint32_t count, uint32_t space, sg_physics_hit* hits)
{
    phys_module* m = api_module(game);
    if (!m) return SG_ERROR;
    if (!count) return SG_OK;
    if (!casts || !hits || count > 4096 || casts[0].size < sizeof(sg_physics_cast) || hits[0].size < sizeof(sg_physics_hit))
        return sg_fail(SG_ERROR_INVALID_ARG, "raycast_batch: invalid arguments");
    typedef struct { uint32_t head[4]; float a[4], b[4], c[4]; } query;
    typedef struct { uint32_t head[4]; float a[4], b[4]; uint32_t ids[8]; } result;
    query* requests = calloc(count, sizeof *requests);
    result* responses = calloc(count, sizeof *responses);
    if (!requests || !responses) { free(requests); free(responses); return sg_fail(SG_ERROR, "raycast_batch: out of memory"); }
    uint32_t input_stride = casts[0].size, output_stride = hits[0].size;
    float unit = space == SG_PHYSICS_SPACE_SBOX ? SBOX_M : 1.f;
    for (uint32_t i = 0; i < count; i++) {
        const sg_physics_cast* cast = (const sg_physics_cast*)((const char*)casts + (size_t)i * input_stride);
        query* q = &requests[i]; q->head[0] = cast->radius > 0 ? SGP_QUERY_SPHERE_CAST : SGP_QUERY_RAYCAST; q->head[1] = SGP_NONE;
        if (cast->ignore_entity) { phys_entry* entry = entry_find(m, cast->ignore_entity); if (entry) q->head[1] = entry->slot; }
        cv_point(space, cast->origin, q->a); q->a[3] = cast->distance * unit;
        cv_dir(space, cast->direction, q->b); q->b[3] = cast->radius * unit;
    }
    sg_result r = m->phys ? sg_physics_query_immediate_ex(m->phys, requests, count, responses, m->authoring_queries_dirty) : SG_OK;
    if (r == SG_OK) {
        m->authoring_queries_dirty = false;
        for (uint32_t i = 0; i < count; i++) {
            sg_physics_hit hit = { .size = output_stride, .body = SG_PHYSICS_NONE };
            result* response = &responses[i]; hit.hit = response->head[0] != 0;
            if (hit.hit) {
                hit.body = response->head[1]; hit.user = response->head[2]; hit.feature = response->head[3];
                hit.entity_id = entity_of_slot(m, hit.body);
                back_point(space, response->a, hit.point); back_dir(space, response->b, hit.normal);
                hit.distance = response->b[3] / unit; hit.fraction = response->a[3];
            }
            memcpy((char*)hits + (size_t)i * output_stride, &hit, sizeof hit);
        }
    }
    free(requests); free(responses); return r;
}

SG_API sg_result sg_game_raycast_ex(sg_game* game, const float origin[3], const float dir[3], float max_dist, float radius,
                                    uint32_t ignore_entity, uint32_t space, sg_physics_hit* out)
{
    phys_module* m = api_module(game);
    if (!m) return SG_ERROR;
    if (!origin || !dir || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_raycast: null argument");
    uint32_t size = out->size;
    uint32_t cs = sg_abi_out_bytes(out, sizeof *out, "sg_game_raycast: hit");   /* bytes we may write */
    if (!cs) return SG_ERROR_INVALID_ARG;
    if (!m->phys) {   /* no bodies anywhere: a miss, without creating the world */
        sg_physics_hit miss;
        memset(&miss, 0, sizeof miss);
        miss.size = size;
        miss.body = SG_PHYSICS_NONE;
        memcpy(out, &miss, cs < sizeof miss ? cs : sizeof miss);
        return SG_OK;
    }
    float unit = space == SG_PHYSICS_SPACE_SBOX ? SBOX_M : 1.0f;
    struct { uint32_t head[4]; float a[4], b[4], c[4]; } q;
    memset(&q, 0, sizeof q);
    q.head[0] = radius > 0 ? SGP_QUERY_SPHERE_CAST : SGP_QUERY_RAYCAST;
    q.head[1] = SGP_NONE;
    if (ignore_entity) { phys_entry* e = entry_find(m, ignore_entity); if (e) q.head[1] = e->slot; }
    cv_point(space, origin, q.a);
    q.a[3] = max_dist * unit;
    cv_dir(space, dir, q.b);
    q.b[3] = radius * unit;
    struct { uint32_t head[4]; float a[4], b[4]; uint32_t ids[8]; } res;
    sg_result r = sg_physics_query_immediate_ex(m->phys, &q, 1, &res, m->editing || sg_game_is_editing(game) || m->authoring_queries_dirty);
    if (r != SG_OK) return r;
    m->authoring_queries_dirty = false;
    sg_physics_hit h;
    memset(&h, 0, sizeof h);
    h.size = sizeof h;
    h.hit = res.head[0] != 0;
    h.body = res.head[1];
    h.user = res.head[2];
    h.feature = res.head[3];
    h.entity_id = h.hit ? entity_of_slot(m, h.body) : 0;
    back_point(space, res.a, h.point);
    back_dir(space, res.b, h.normal);
    h.distance = res.b[3] / unit;
    h.fraction = res.a[3];
    h.size = size;   /* the caller's declared size is kept */
    memcpy(out, &h, cs < sizeof h ? cs : sizeof h);
    return SG_OK;
}

SG_API sg_result sg_game_raycast(sg_game* game, const float origin[3], const float dir[3], float max_dist, uint32_t space, sg_physics_hit* out)
{
    return sg_game_raycast_ex(game, origin, dir, max_dist, 0.0f, 0, space, out);
}

SG_API sg_result sg_game_physics_set_gravity(sg_game* game, const float gravity[3], uint32_t space)
{
    phys_module* m = api_module(game);
    if (!m) return SG_ERROR;
    if (!gravity) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_physics_set_gravity: null");
    float g[3];
    cv_dir(space, gravity, g);
    if (space == SG_PHYSICS_SPACE_SBOX) for (int i = 0; i < 3; i++) g[i] *= SBOX_M;
    memcpy(m->desc.gravity, g, 12);
    if (m->phys) sg_physics_set_gravity(m->phys, g);
    return SG_OK;
}

/* ------------------------------------------------------------------ ragdolls (exported; see physics_ragdoll.c) */
static phys_module* rag_module(sg_game* game, uint32_t entity_id, sg_scene** scene)
{
    phys_module* m = api_module(game);
    if (!m) return NULL;
    *scene = sg_scene_module_get(game);
    if (!*scene) { sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: the game has no scene"); return NULL; }
    if (!sg_scene_find_entity(*scene, entity_id)) { sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: no entity %u", entity_id); return NULL; }
    if (ensure_phys(m) != SG_OK) return NULL;
    if (!m->rag) { sg_fail(SG_ERROR, "ragdoll: out of memory"); return NULL; }
    return m;
}

SG_API sg_result sg_game_ragdoll_describe(sg_game* game, uint32_t entity_id, const sg_ragdoll_desc* desc)
{
    sg_scene* scene = NULL;
    phys_module* m = rag_module(game, entity_id, &scene);
    if (!m) return SG_ERROR_INVALID_ARG;
    uint32_t skel = sg_scene_entity_skeleton(scene, entity_id);
    if (skel == UINT32_MAX) return sg_fail(SG_ERROR_INVALID_ARG, "ragdoll: entity %u is not skinned", entity_id);
    bool changed = false;
    sg_result r = sgp_ragdolls_set_override(m->rag, skel, desc, &changed);
    if (r == SG_OK && (changed || sgp_ragdolls_stale(m->rag, scene))) rag_rebuild(m);
    return r;
}

static sg_result rag_cmd(sg_game* game, uint32_t entity_id, uint32_t op, const float* imp, const float* pt, float x, uint32_t space)
{
    sg_scene* scene = NULL;
    phys_module* m = rag_module(game, entity_id, &scene);
    if (!m) return SG_ERROR_INVALID_ARG;
    if (sgp_ragdolls_stale(m->rag, scene)) rag_rebuild(m);
    return sgp_ragdolls_command(m->rag, m->phys, scene, entity_id, op, imp, pt, x, space);
}

SG_API sg_result sg_game_ragdoll_start(sg_game* game, uint32_t entity_id, const float impulse[3], const float point[3], uint32_t space)
{
    return rag_cmd(game, entity_id, SGP_RAGDOLL_START, impulse, point, 0, space);
}

SG_API sg_result sg_game_ragdoll_stop(sg_game* game, uint32_t entity_id, float fade_seconds)
{
    return rag_cmd(game, entity_id, SGP_RAGDOLL_STOP, NULL, NULL, fade_seconds > 0 ? fade_seconds : 0, 0);
}

SG_API sg_result sg_game_ragdoll_blend(sg_game* game, uint32_t entity_id, float weight)
{
    return rag_cmd(game, entity_id, SGP_RAGDOLL_BLEND, NULL, NULL, weight < 0 ? 0 : weight > 1 ? 1 : weight, 0);
}
