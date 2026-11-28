/* scene_live.c — live scene editing (the editor's s&box scene mirror): keyed resource upserts, batched entity upserts,
   lights/environment, lines, gizmos, per-view rendering and picking. The SG_API functions at the bottom are the sgpu.h
   surface; they find the scene through the game's scene module. */
#include "scene_internal.h"
#include "game/module.h"

#include <ctype.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>

sg_scene* sg_scene_module_get(sg_game* game);   /* scene_module.c */

#define STRIDE(arr, i) ((const void*)((const uint8_t*)(arr) + (size_t)(i) * (arr)[0].size))

/* ------------------------------------------------------------------ world space conversion */

static void conv_point(const sg_scene* s, const float* in, float* out)
{
    if (s->space == SG_SCENE_SPACE_SGPU) { memcpy(out, in, 12); return; }
    float t[3];
    m3_mul_v(s->w_basis, in, t);
    for (int k = 0; k < 3; k++) out[k] = t[k] * s->w_scale;
}
static void conv_dir(const sg_scene* s, const float* in, float* out)
{
    if (s->space == SG_SCENE_SPACE_SGPU) { memcpy(out, in, 12); return; }
    m3_mul_v(s->w_basis, in, out);
}
static void conv_quat(const sg_scene* s, const float* in, float* out)
{
    float q[4] = { in[0], in[1], in[2], in[3] };
    float l = sqrtf(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    if (l < 1e-12f) { q[0] = q[1] = q[2] = 0; q[3] = 1; l = 1; }
    for (int k = 0; k < 4; k++) q[k] /= l;
    if (s->space == SG_SCENE_SPACE_SGPU) { memcpy(out, q, 16); return; }
    /* basis change: q' = qB q qB^-1, i.e. the rotation axis is converted like a direction */
    float axis[3];
    conv_dir(s, q, axis);
    out[0] = axis[0]; out[1] = axis[1]; out[2] = axis[2]; out[3] = q[3];
}
static void conv_scale(const sg_scene* s, const float* in, float* out)
{
    if (s->space == SG_SCENE_SPACE_SGPU) { memcpy(out, in, 12); return; }
    float t[3];
    m3_mul_v(s->w_perm_abs, in, t);
    for (int k = 0; k < 3; k++) out[k] = t[k] * s->w_scale;
}

/* model-space matrices: M' = B M B^T (axes only; model space keeps the mesh's units) */
static void conv_mat(const sg_scene* s, const float* in, float* out)
{
    if (s->space == SG_SCENE_SPACE_SGPU) { memcpy(out, in, 64); return; }
    float b4[16], bt[16], tmp[16];
    m4_identity(b4); m4_identity(bt);
    for (int c = 0; c < 3; c++) for (int r = 0; r < 3; r++) { b4[c * 4 + r] = s->w_basis[c * 3 + r]; bt[r * 4 + c] = s->w_basis[c * 3 + r]; }
    m4_mul(tmp, b4, in);
    m4_mul(out, tmp, bt);
}
static void conv_trs(const sg_scene* s, const float* in10, float* t4, float* r4, float* s4)
{
    conv_dir(s, in10, t4); t4[3] = 0;
    conv_quat(s, in10 + 3, r4);
    if (s->space == SG_SCENE_SPACE_SGPU) memcpy(s4, in10 + 7, 12); else m3_mul_v(s->w_perm_abs, in10 + 7, s4);
    s4[3] = 0;
}

/* The name of the joint on the other side: a left / right marker swapped (hand_l, hand_L, Hand.L, LeftHand, l_hand,
   thigh_twist_01_l ...). false when the name has no marker. */
static bool mirror_name(const char* name, char out[64])
{
    static const char* const ends[][2] = { { "_l", "_r" }, { "_L", "_R" }, { ".l", ".r" }, { ".L", ".R" }, { " L", " R" }, { "Left", "Right" }, { "left", "right" } };
    static const char* const starts[][2] = { { "l_", "r_" }, { "L_", "R_" }, { "Left", "Right" }, { "left", "right" } };
    static const char* const mids[][2] = { { "_l_", "_r_" }, { "_L_", "_R_" }, { "Left", "Right" }, { "left", "right" } };
    size_t n = strlen(name);
    if (n >= 60) return false;
    for (int side = 0; side < 2; side++) {
        for (size_t k = 0; k < sizeof ends / sizeof ends[0]; k++) {
            size_t e = strlen(ends[k][side]);
            if (n > e && strcmp(name + n - e, ends[k][side]) == 0) { snprintf(out, 64, "%.*s%s", (int)(n - e), name, ends[k][1 - side]); return true; }
        }
        for (size_t k = 0; k < sizeof starts / sizeof starts[0]; k++) {
            size_t e = strlen(starts[k][side]);
            if (n > e && strncmp(name, starts[k][side], e) == 0) { snprintf(out, 64, "%s%s", starts[k][1 - side], name + e); return true; }
        }
        for (size_t k = 0; k < sizeof mids / sizeof mids[0]; k++) {
            const char* at = strstr(name, mids[k][side]);
            if (at) { snprintf(out, 64, "%.*s%s%s", (int)(at - name), name, mids[k][1 - side], at + strlen(mids[k][side])); return true; }
        }
    }
    return false;
}

/* FNV-1a 32: what GPU# writes for a bone or clip name (gsc's {0:hash}) */
uint32_t scene_name_hash(const char* name)
{
    uint32_t h = 2166136261u;
    for (const unsigned char* p = (const unsigned char*)(name ? name : ""); *p; p++) { h ^= *p; h *= 16777619u; }
    return h;
}

sg_result scene_skeleton_build(sg_scene* s, const char* key, uint32_t n, const int32_t* parents, const float* rest10,
                               const float* inv_bind16, const char* const* names, bool live, scene_skeleton* sk)
{
    memset(sk, 0, sizeof *sk);
    snprintf(sk->key, sizeof sk->key, "%s", key);
    if (!n || n > 65535 || !parents) return sg_fail(SG_ERROR_INVALID_ARG, "skeleton '%s': bad joint data", key);
    uint32_t* depth = calloc(n, 4);
    sk->joints = calloc(n, sizeof *sk->joints);
    sk->names = calloc(n, 64);
    sk->to_internal = calloc(n, 4);
    sk->to_caller = calloc(n, 4);
    if (!depth || !sk->joints || !sk->names || !sk->to_internal || !sk->to_caller) { free(depth); scene_skeleton_free_data(sk); return sg_fail(SG_ERROR, "out of memory"); }
    for (uint32_t j = 0; j < n; j++) {
        uint32_t d = 0;
        int32_t p = parents[j];
        while (p >= 0 && (uint32_t)p < n && d <= n) { d++; p = parents[p]; }
        if (d > n) { free(depth); scene_skeleton_free_data(sk); return sg_fail(SG_ERROR_INVALID_ARG, "skeleton '%s': parent cycle", key); }
        depth[j] = d;
    }
    /* stable order by depth: parents first */
    uint32_t k = 0;
    for (uint32_t d = 0; k < n; d++)
        for (uint32_t j = 0; j < n; j++) if (depth[j] == d) { sk->to_internal[j] = k; sk->to_caller[k] = j; k++; }
    free(depth);
    sk->joint_count = n;
    m4_identity(sk->root);
    for (uint32_t i = 0; i < n; i++) {
        uint32_t j = sk->to_caller[i];
        gpu_joint_info* ji = &sk->joints[i];
        ji->parent = parents[j] >= 0 && (uint32_t)parents[j] < n ? (int32_t)sk->to_internal[parents[j]] : -1;
        float rest[10] = { 0, 0, 0, 0, 0, 0, 1, 1, 1, 1 };
        if (rest10) memcpy(rest, rest10 + (size_t)j * 10, 40);
        if (live) conv_trs(s, rest, ji->rest_t, ji->rest_r, ji->rest_s);
        else { memcpy(ji->rest_t, rest, 12); memcpy(ji->rest_r, rest + 3, 16); memcpy(ji->rest_s, rest + 7, 12); }
        if (inv_bind16) { if (live) conv_mat(s, inv_bind16 + (size_t)j * 16, ji->inverse_bind); else memcpy(ji->inverse_bind, inv_bind16 + (size_t)j * 16, 64); }
        else m4_identity(ji->inverse_bind);
        if (names && names[j]) snprintf(sk->names[i], 64, "%s", names[j]);
        ji->name_hash = scene_name_hash(sk->names[i]);
    }
    /* subtree intervals: a depth-first walk numbers the joints (children in internal order); tout is one past the
       last number in the joint's subtree. Parents come first, so sizes add up in one backwards pass. */
    uint32_t* size = calloc(n, 4);
    uint32_t* next = calloc(n, 4);
    if (size && next) {
        for (uint32_t i = n; i-- > 0;) { size[i] += 1; if (sk->joints[i].parent >= 0) size[sk->joints[i].parent] += size[i]; }
        uint32_t roots = 0;
        for (uint32_t i = 0; i < n; i++) {
            int32_t p = sk->joints[i].parent;
            uint32_t at = p < 0 ? roots : next[p];
            if (p < 0) roots += size[i]; else next[p] += size[i];
            sk->joints[i].span = (at & 0xFFFFu) | ((at + size[i]) & 0xFFFFu) << 16;
            next[i] = at + 1;
        }
    }
    free(size); free(next);
    for (uint32_t i = 0; i < n; i++) sk->joints[i].mirror = i;
    for (uint32_t i = 0; i < n; i++) {
        char other[64];
        if (!mirror_name(sk->names[i], other)) continue;
        bool found = false;
        for (uint32_t k = 0; k < n && !found; k++) if (strcmp(sk->names[k], other) == 0) { sk->joints[i].mirror = k; found = true; }
        /* exporters that number their joints (b_LeftHand_011 / b_RightHand_08): the names without their digits */
        char a[64], b[64];
        size_t na = 0;
        for (const char* p = other; *p; p++) if (*p < '0' || *p > '9') a[na++] = *p;
        a[na] = 0;
        for (uint32_t k = 0; k < n && !found; k++) {
            size_t nb = 0;
            for (const char* p = sk->names[k]; *p; p++) if (*p < '0' || *p > '9') b[nb++] = *p;
            b[nb] = 0;
            if (k != i && strcmp(a, b) == 0) { sk->joints[i].mirror = k; found = true; }
        }
    }
    uint32_t h = 2166136261u;
    for (uint32_t i = 0; i < n; i++) {
        h = (h ^ sk->joints[i].name_hash) * 16777619u;
        h = (h ^ (uint32_t)sk->joints[i].parent) * 16777619u;
    }
    sk->rig_hash = h;
    return SG_OK;
}

sg_result scene_live_set_space(sg_scene* s, uint32_t space)
{
    if (space > SG_SCENE_SPACE_SBOX) return sg_fail(SG_ERROR_INVALID_ARG, "unknown world space %u", space);
    scene_set_space(s, space);
    return SG_OK;
}

/* ------------------------------------------------------------------ resources */

sg_result scene_live_upsert_texture(sg_scene* s, const char* key, uint32_t w, uint32_t h, const void* rgba, uint32_t* out_id)
{
    if (!key || !rgba || !w || !h) return sg_fail(SG_ERROR_INVALID_ARG, "upsert_texture: bad arguments");
    char k[600];
    snprintf(k, sizeof k, "live:%s", key);
    int32_t id = scene_texture_add_rgba(s, SCENE_TEX_BASE, k, rgba, (int)w, (int)h, false);
    if (id < 0) return sg_fail(SG_ERROR, "too many textures (max %u) or out of memory", SCENE_MAX_TEXTURES);
    sg_result r = scene_textures_sync(s);
    if (r) return r;
    s->materials_dirty = true;
    if (out_id) *out_id = (uint32_t)id;
    return SG_OK;
}

sg_result scene_live_upsert_material(sg_scene* s, const char* key, const sg_material_desc* d, uint32_t* out_id)
{
    if (!key || !d) return sg_fail(SG_ERROR_INVALID_ARG, "upsert_material: bad arguments");
    char k[SCENE_KEY_MAX];
    snprintf(k, sizeof k, "live:%s", key);
    int32_t id = scene_material_add(s, k, false);
    if (id < 0) return sg_fail(SG_ERROR, "out of memory");
    gpu_material* g = &s->materials[id].gpu;
    memset(g, 0, sizeof *g);
    g->normal_texture = g->orm_texture = g->emissive_texture = -1;
    memcpy(g->color, d->color, 16);
    memcpy(g->emissive, d->emissive, 12);
    g->roughness = d->roughness;
    g->metallic = d->metallic;
    g->texture = d->texture;
    g->flags = d->flags;
    if (out_id) *out_id = (uint32_t)id;
    return SG_OK;
}

sg_result scene_live_upsert_mesh(sg_scene* s, const char* key, const sg_mesh_desc* d, uint32_t* out_id)
{
    if (!key || !d || (d->vertex_count && !d->vertices) || (d->index_count && !d->indices) || d->index_count % 3)
        return sg_fail(SG_ERROR_INVALID_ARG, "upsert_mesh: bad arguments");
    for (uint32_t i = 0; i < d->index_count; i++)
        if (d->indices[i] >= d->vertex_count) return sg_fail(SG_ERROR_INVALID_ARG, "upsert_mesh '%s': index %u out of range", key, d->indices[i]);
    char k[SCENE_KEY_MAX];
    snprintf(k, sizeof k, "live:%s", key);
    int32_t id = scene_mesh_add(s, k, false);
    if (id < 0) return sg_fail(SG_ERROR, "out of memory");
    scene_mesh* m = &s->meshes[id];
    m->vertices = malloc((size_t)(d->vertex_count ? d->vertex_count : 1) * 32);
    m->indices = malloc((size_t)(d->index_count ? d->index_count : 1) * 4);
    if (!m->vertices || !m->indices) return sg_fail(SG_ERROR, "out of memory");
    m->vertex_count = d->vertex_count;
    m->index_count = d->index_count;
    for (uint32_t v = 0; v < d->vertex_count; v++) {
        const float* src = d->vertices + (size_t)v * 8;
        float* dst = m->vertices + (size_t)v * 8;
        conv_dir(s, src, dst);          /* model space: basis only (the unit scale goes into the entity scale) */
        conv_dir(s, src + 3, dst + 3);
        dst[6] = src[6]; dst[7] = src[7];
    }
    memcpy(m->indices, d->indices, (size_t)d->index_count * 4);
    if (d->submesh_count && d->submeshes) {
        m->submeshes = calloc(d->submesh_count, sizeof *m->submeshes);
        if (!m->submeshes) return sg_fail(SG_ERROR, "out of memory");
        for (uint32_t i = 0; i < d->submesh_count; i++) {
            const sg_submesh_desc* sd = STRIDE(d->submeshes, i);
            uint32_t first = sd->first_index, count = sd->index_count;
            if (first > d->index_count) first = d->index_count;
            if (count > d->index_count - first) count = d->index_count - first;
            m->submeshes[m->submesh_count++] = (scene_submesh){ first, count - count % 3, sd->material, -1 };
        }
    }
    /* skinning (appended fields: honour the caller's struct size) */
    if (d->size >= offsetof(sg_mesh_desc, skeleton) + sizeof(uint32_t) && d->skeleton != UINT32_MAX && d->joints && d->weights) {
        if (d->skeleton >= s->skeleton_count || !s->skeletons[d->skeleton].alive) return sg_fail(SG_ERROR_INVALID_ARG, "upsert_mesh '%s': no skeleton %u", key, d->skeleton);
        const scene_skeleton* sk = &s->skeletons[d->skeleton];
        m->skin = malloc((size_t)(d->vertex_count ? d->vertex_count : 1) * 16);
        if (!m->skin) return sg_fail(SG_ERROR, "out of memory");
        for (uint32_t v = 0; v < d->vertex_count; v++) {
            uint32_t j[4];
            float w[4], sum = 0;
            for (int q = 0; q < 4; q++) {
                uint32_t cj = d->joints[(size_t)v * 4 + q];
                j[q] = cj < sk->joint_count ? sk->to_internal[cj] : 0;
                w[q] = d->weights[(size_t)v * 4 + q] > 0 ? d->weights[(size_t)v * 4 + q] : 0;
                sum += w[q];
            }
            if (sum <= 0) { w[0] = 1; sum = 1; }
            uint32_t* o = m->skin + (size_t)v * 4;
            o[0] = j[0] | (j[1] << 16);
            o[1] = j[2] | (j[3] << 16);
            uint32_t qw[4];
            for (int q = 0; q < 4; q++) qw[q] = (uint32_t)(w[q] / sum * 65535.0f + 0.5f);
            o[2] = qw[0] | (qw[1] << 16);
            o[3] = qw[2] | (qw[3] << 16);
        }
        m->skeleton = d->skeleton;
    }
    scene_mesh_finalize(m);
    sg_result r = scene_mesh_upload(s, (uint32_t)id);
    if (r) return r;
    if (out_id) *out_id = (uint32_t)id;
    return SG_OK;
}

sg_result scene_live_remove(sg_scene* s, int what, uint32_t id)
{
    if (what == 0) {
        if (id >= s->mesh_count || !s->meshes[id].alive || s->meshes[id].internal) return sg_fail(SG_ERROR_INVALID_ARG, "no mesh %u", id);
        scene_mesh_release(s, id);
    } else if (what == 1) {
        if (id == 0 || id >= s->material_count || !s->materials[id].alive) return sg_fail(SG_ERROR_INVALID_ARG, "no material %u", id);
        scene_material_release(s, id);
    } else {
        if (id >= s->tex[SCENE_TEX_BASE].count || !s->tex[SCENE_TEX_BASE].items[id].alive) return sg_fail(SG_ERROR_INVALID_ARG, "no texture %u", id);
        scene_texture_release(s, SCENE_TEX_BASE, id);
    }
    return SG_OK;
}

/* ------------------------------------------------------------------ entities */

sg_result scene_live_set_entities(sg_scene* s, const sg_entity_desc* descs, uint32_t count)
{
    if (!count) return SG_OK;
    if (!descs || descs[0].size < 8) return sg_fail(SG_ERROR_INVALID_ARG, "set_entities: bad descs");
    uint32_t newcount = 0;
    for (uint32_t i = 0; i < count; i++) {
        const sg_entity_desc* d = STRIDE(descs, i);
        if (!scene_entity_get(s, d->id)) newcount++;
    }
    sg_result r = scene_ensure_capacity(s, s->entity_count + newcount);
    if (r) return r;
    for (uint32_t i = 0; i < count; i++) {
        const sg_entity_desc* d = STRIDE(descs, i);
        if (!d->id) return sg_fail(SG_ERROR_INVALID_ARG, "entity id 0 is reserved (none)");
        bool created = false;
        scene_entity_rec* e = scene_entity_upsert(s, d->id, &created);
        if (!e) return sg_fail(SG_ERROR, "out of memory");
        sg_scene_entity* p = &e->pub;
        uint32_t old_mesh = created ? UINT32_MAX : p->mesh;
        p->mesh = d->mesh < s->mesh_count && s->meshes[d->mesh].alive ? d->mesh : UINT32_MAX;
        p->material = d->material_override < s->material_count && s->materials[d->material_override].alive ? d->material_override : UINT32_MAX;
        conv_point(s, d->position, p->position);
        conv_quat(s, d->rotation, p->rotation);
        if (e->unit_scale && s->space != SG_SCENE_SPACE_SGPU) m3_mul_v(s->w_perm_abs, d->scale, p->scale);
        else conv_scale(s, d->scale, p->scale);
        bool tint = d->tint[0] != 0 || d->tint[1] != 0 || d->tint[2] != 0 || d->tint[3] != 0;
        e->tint = tint ? pack_unorm4(d->tint) : 0;
        if (tint && !e->tint) e->tint = 0x01000000u;
        uint32_t f = SG_INSTANCE_ALIVE;
        if ((d->flags & SG_ENTITY_VISIBLE) && p->mesh != UINT32_MAX) f |= SG_INSTANCE_VISIBLE;
        if (d->flags & SG_ENTITY_CAST_SHADOWS) f |= SG_INSTANCE_SHADOW;
        if (d->flags & SG_ENTITY_EDITOR_ONLY) f |= SG_INSTANCE_EDITOR_ONLY;
        if (d->flags & SG_ENTITY_SELECTED) f |= SG_INSTANCE_SELECTED;
        p->flags = f;
        if (old_mesh != p->mesh) s->draw_cap_dirty = true;
        scene_entity_write(s, e);
    }
    return SG_OK;
}

sg_result scene_live_remove_entities(sg_scene* s, const uint32_t* ids, uint32_t count)
{
    if (count && !ids) return sg_fail(SG_ERROR_INVALID_ARG, "remove_entities: null ids");
    for (uint32_t i = 0; i < count; i++) scene_entity_remove(s, ids[i]);
    return SG_OK;
}

sg_result scene_live_clear(sg_scene* s)
{
    scene_entities_clear(s, false);
    s->light_count = 0;
    s->lights_dirty = true;
    s->line_count = 0;
    s->lines_dirty = true;
    s->gizmo_count = 0;
    s->gizmos_dirty = true;
    if (s->env_sun_from_light) { s->env = s->env_base; s->env_sun_from_light = false; }
    return SG_OK;
}

/* ------------------------------------------------------------------ lights / environment */

sg_result scene_live_set_lights(sg_scene* s, const sg_light_desc* descs, uint32_t count)
{
    if (count && (!descs || descs[0].size < 8)) return sg_fail(SG_ERROR_INVALID_ARG, "set_lights: bad descs");
    scene_env base = s->env_sun_from_light ? s->env_base : s->env;
    s->env = base;
    s->env_base = base;
    s->env_sun_from_light = false;
    s->light_count = 0;
    for (uint32_t i = 0; i < count; i++) {
        const sg_light_desc* d = STRIDE(descs, i);
        float dir[3];
        conv_dir(s, d->direction, dir);
        if (v3_len(dir) < 1e-6f) { dir[0] = 0; dir[1] = -1; dir[2] = 0; }
        v3_norm(dir);
        if (d->type == SG_LIGHT_TYPE_DIRECTIONAL && (d->flags & SG_LIGHT_SHADOWS) && !s->env_sun_from_light) {
            /* the sun: shadow map + sky disk */
            for (int k = 0; k < 3; k++) { s->env.sun_dir[k] = -dir[k]; s->env.sun_color[k] = d->color[k] * d->intensity; }
            s->env.shadows = true;
            s->env_sun_from_light = true;
            continue;
        }
        if (s->light_count >= SCENE_MAX_LIGHTS) continue;
        gpu_light* l = &s->lights[s->light_count++];
        memset(l, 0, sizeof *l);
        conv_point(s, d->position, l->position);
        l->position[3] = d->range * (s->space == SG_SCENE_SPACE_SGPU ? 1.0f : s->w_scale);
        for (int k = 0; k < 3; k++) l->color[k] = d->color[k] * d->intensity;
        l->color[3] = d->intensity;
        memcpy(l->direction, dir, 12);
        l->direction[3] = (float)(d->type <= SG_LIGHT_TYPE_DIRECTIONAL ? d->type : 0);
        float outer = d->outer_angle > 0 ? d->outer_angle : 30.0f;
        float inner = d->inner_angle > 0 && d->inner_angle <= outer ? d->inner_angle : outer * 0.8f;
        l->spot[0] = cosf(inner * 3.14159265f / 180.0f);
        l->spot[1] = cosf(outer * 3.14159265f / 180.0f);
    }
    s->lights_dirty = true;
    return SG_OK;
}

sg_result scene_live_set_environment(sg_scene* s, const char* json)
{
    cJSON* env = cJSON_Parse(json ? json : "{}");
    if (!env || !cJSON_IsObject(env)) { cJSON_Delete(env); return sg_fail(SG_ERROR_INVALID_ARG, "set_environment: invalid JSON"); }
    /* keep a sun that came from a shadowed directional light */
    bool from_light = s->env_sun_from_light;
    scene_env lit = s->env;
    scene_apply_environment(s, env, true);
    if (from_light) {
        memcpy(s->env.sun_dir, lit.sun_dir, 12);
        memcpy(s->env.sun_color, lit.sun_color, 12);
        s->env.shadows = lit.shadows;
        s->env_sun_from_light = true;
    }
    cJSON_Delete(env);
    return SG_OK;
}

/* ------------------------------------------------------------------ lines / gizmos */

sg_result scene_live_set_lines(sg_scene* s, const sg_line* lines, uint32_t count)
{
    if (count && !lines) return sg_fail(SG_ERROR_INVALID_ARG, "set_lines: null lines");
    if (count > SCENE_MAX_LINES) count = SCENE_MAX_LINES;
    if (count) {
        sg_scene_line* p = realloc(s->lines, (size_t)count * sizeof *p);
        if (!p) return sg_fail(SG_ERROR, "out of memory");
        s->lines = p;
        for (uint32_t i = 0; i < count; i++) {
            conv_point(s, lines[i].a, p[i].a);
            conv_point(s, lines[i].b, p[i].b);
            p[i].color_a = lines[i].color_a;
            p[i].color_b = lines[i].color_b;
        }
    }
    s->line_count = count;
    s->lines_dirty = true;
    return SG_OK;
}

sg_result scene_live_set_gizmos(sg_scene* s, const sg_gizmo_desc* g, uint32_t count)
{
    if (count && (!g || g[0].size < 8)) return sg_fail(SG_ERROR_INVALID_ARG, "set_gizmos: bad descs");
    if (count > SCENE_MAX_GIZMOS) count = SCENE_MAX_GIZMOS;
    if (count) {
        gpu_gizmo* p = realloc(s->gizmos, (size_t)count * sizeof *p);
        uint32_t* sh = realloc(s->gizmo_shape, (size_t)count * 4);
        uint8_t* top = realloc(s->gizmo_top, count);
        if (p) s->gizmos = p;
        if (sh) s->gizmo_shape = sh;
        if (top) s->gizmo_top = top;
        if (!p || !sh || !top) return sg_fail(SG_ERROR, "out of memory");
        for (uint32_t i = 0; i < count; i++) {
            const sg_gizmo_desc* d = STRIDE(g, i);
            if (s->space == SG_SCENE_SPACE_SGPU) memcpy(p[i].model, d->transform, 64);
            else m4_mul(p[i].model, s->w_matrix, d->transform);
            memcpy(p[i].color, d->color, 16);
            sh[i] = d->shape & 3;
            top[i] = (d->flags & SG_GIZMO_ON_TOP) ? 1 : 0;
        }
    }
    s->gizmo_count = count;
    s->gizmos_dirty = true;
    return SG_OK;
}

sg_result scene_live_set_overlay(sg_scene* s, const sg_overlay_vertex* verts, uint32_t vcount, const sg_overlay_batch* batches, uint32_t bcount)
{
    if ((vcount && !verts) || (bcount && (!batches || batches[0].size < 8))) return sg_fail(SG_ERROR_INVALID_ARG, "set_overlay: bad arguments");
    if (vcount > (1u << 22)) return sg_fail(SG_ERROR_INVALID_ARG, "set_overlay: too many vertices (%u)", vcount);
    gpu_overlay_vertex* v = vcount ? realloc(s->overlay_verts, (size_t)vcount * sizeof *v) : s->overlay_verts;
    scene_overlay_batch* b = bcount ? realloc(s->overlay_batches, (size_t)bcount * sizeof *b) : s->overlay_batches;
    if (vcount && v) s->overlay_verts = v;
    if (bcount && b) s->overlay_batches = b;
    if ((vcount && !v) || (bcount && !b)) return sg_fail(SG_ERROR, "out of memory");
    for (uint32_t i = 0; i < vcount; i++) { conv_point(s, verts[i].position, v[i].position); v[i].color = verts[i].color; }
    uint32_t n = 0;
    float unit = s->space == SG_SCENE_SPACE_SGPU ? 1.0f : s->w_scale;
    for (uint32_t i = 0; i < bcount; i++) {
        const sg_overlay_batch* d = STRIDE(batches, i);
        if (d->primitive > SG_OVERLAY_SPRITES || d->first >= vcount) continue;
        uint32_t count = d->count > vcount - d->first ? vcount - d->first : d->count;
        b[n++] = (scene_overlay_batch){
            d->primitive, d->first, count, d->flags, d->line_width > 1.0f ? d->line_width : 1.0f,
            d->depth_bias * unit,
            d->texture >= 0 && (uint32_t)d->texture < s->tex[SCENE_TEX_BASE].count && s->tex[SCENE_TEX_BASE].items[d->texture].alive ? d->texture : -1,
            d->sprite_size,   /* world sizes stay in caller units: they scale eye-space offsets, which keep caller units */
        };
    }
    s->overlay_vcount = vcount;
    s->overlay_bcount = n;
    s->overlay_dirty = true;
    return SG_OK;
}

sg_result scene_live_set_entity_transform(sg_scene* s, uint32_t id, const float* pos, const float* rot, const float* scale)
{
    scene_entity_rec* e = scene_entity_get(s, id);
    if (!e) return sg_fail(SG_ERROR_INVALID_ARG, "no entity %u", id);
    float p[3], q[4], sc[3];
    if (pos) conv_point(s, pos, p);
    if (rot) conv_quat(s, rot, q);
    if (scale) {
        /* scene-file entities use meter meshes (exporter): only the axes change; live meshes are in caller units */
        if ((e->pub.json || e->unit_scale) && s->space != SG_SCENE_SPACE_SGPU) m3_mul_v(s->w_perm_abs, scale, sc);
        else conv_scale(s, scale, sc);
    }
    return sg_scene_set_transform(s, id, pos ? p : NULL, rot ? q : NULL, scale ? sc : NULL);
}

/* ------------------------------------------------------------------ skinning / animation */

sg_result scene_live_upsert_skeleton(sg_scene* s, const char* key, const sg_skeleton_desc* d, uint32_t* out_id)
{
    if (!key || !d || d->size < 16) return sg_fail(SG_ERROR_INVALID_ARG, "upsert_skeleton: bad arguments");
    char k[SCENE_KEY_MAX];
    snprintf(k, sizeof k, "live:%s", key);
    scene_skeleton sk;
    const char* const* names = d->size >= offsetof(sg_skeleton_desc, names) + sizeof(void*) ? d->names : NULL;
    sg_result r = scene_skeleton_build(s, k, d->joint_count, d->parents, d->rest_local, d->inverse_bind, names, true, &sk);
    if (r) return r;
    int32_t id = scene_skeleton_register(s, &sk);
    if (id < 0) return sg_fail(SG_ERROR, "out of memory");
    if (out_id) *out_id = (uint32_t)id;
    return SG_OK;
}

sg_result scene_live_upsert_clip(sg_scene* s, const char* key, const sg_clip_desc* d, uint32_t* out_id)
{
    if (!key || !d || d->size < sizeof(sg_clip_desc) || !d->local_trs || !d->frame_count || d->fps <= 0)
        return sg_fail(SG_ERROR_INVALID_ARG, "upsert_clip: bad arguments");
    if (d->skeleton >= s->skeleton_count || !s->skeletons[d->skeleton].alive) return sg_fail(SG_ERROR_INVALID_ARG, "upsert_clip '%s': no skeleton %u", key, d->skeleton);
    const scene_skeleton* sk = &s->skeletons[d->skeleton];
    scene_clip c;
    memset(&c, 0, sizeof c);
    snprintf(c.key, sizeof c.key, "live:%s", key);
    snprintf(c.name, sizeof c.name, "%s", key);
    c.skeleton = d->skeleton;
    c.frame_count = d->frame_count;
    c.fps = d->fps;
    c.flags = d->flags & 3u;
    c.frames = calloc((size_t)d->frame_count * sk->joint_count, sizeof *c.frames);
    if (!c.frames) return sg_fail(SG_ERROR, "out of memory");
    for (uint32_t f = 0; f < d->frame_count; f++)
        for (uint32_t i = 0; i < sk->joint_count; i++) {
            const float* src = d->local_trs + ((size_t)f * sk->joint_count + sk->to_caller[i]) * 10;
            gpu_pose* p = &c.frames[(size_t)f * sk->joint_count + i];
            conv_trs(s, src, p->t, p->r, p->s);
        }
    int32_t id = scene_clip_register(s, &c);
    if (id < 0) return sg_fail(SG_ERROR, "out of memory");
    if (out_id) *out_id = (uint32_t)id;
    return SG_OK;
}

sg_result scene_live_set_entity_pose(sg_scene* s, uint32_t entity_id, const float* data, uint32_t count, uint32_t format)
{
    scene_entity_rec* e = scene_entity_get(s, entity_id);
    if (!e || !e->palette_count || !data) return sg_fail(SG_ERROR_INVALID_ARG, "entity %u is not skinned", entity_id);
    const scene_skeleton* sk = &s->skeletons[e->skin_skeleton];
    uint32_t n = count < sk->joint_count ? count : sk->joint_count;
    uint32_t slot = e->pub.slot;
    if (format == SG_POSE_MODEL_MATRIX) {
        float* m = calloc(sk->joint_count, 64);
        if (!m) return sg_fail(SG_ERROR, "out of memory");
        for (uint32_t i = 0; i < sk->joint_count; i++) {
            uint32_t j = sk->to_caller[i];
            if (j < n) conv_mat(s, data + (size_t)j * 16, m + (size_t)i * 16); else m4_identity(m + (size_t)i * 16);
        }
        scene_skin_queue_upload(s, SCENE_UP_JOINTS, (VkDeviceSize)e->palette * 64, m, sk->joint_count * 64);
        free(m);
        s->skin_cpu[slot].flags |= SCENE_SKIN_EXTERNAL;
        s->anim_cpu[slot].clip_a = UINT32_MAX;
        scene_mark(&s->anim_dirty, slot, slot + 1);
    } else {
        gpu_pose* p = calloc(sk->joint_count, sizeof *p);
        if (!p) return sg_fail(SG_ERROR, "out of memory");
        for (uint32_t i = 0; i < sk->joint_count; i++) {
            uint32_t j = sk->to_caller[i];
            if (j < n) conv_trs(s, data + (size_t)j * 10, p[i].t, p[i].r, p[i].s);
            else { memcpy(p[i].t, sk->joints[i].rest_t, 16); memcpy(p[i].r, sk->joints[i].rest_r, 16); memcpy(p[i].s, sk->joints[i].rest_s, 16); }
        }
        scene_skin_queue_upload(s, SCENE_UP_POSE, (VkDeviceSize)e->palette * sizeof(gpu_pose), p, sk->joint_count * (uint32_t)sizeof *p);
        free(p);
        s->skin_cpu[slot].flags &= ~SCENE_SKIN_EXTERNAL;
        s->anim_cpu[slot].clip_a = UINT32_MAX;
        scene_mark(&s->anim_dirty, slot, slot + 1);
    }
    scene_mark(&s->skin_dirty, slot, slot + 1);
    return SG_OK;
}

/* ================================================================== sgpu.h exports */

static sg_scene* game_scene(sg_game* g)
{
    sg_scene* s = g ? sg_scene_module_get(g) : NULL;
    if (!s) sg_fail(SG_ERROR_INVALID_ARG, "game has no scene (use sg_game_create_scene or \"sgpu\":{\"scene\":...})");
    return s;
}
#define SCENE_OR_FAIL(g) sg_scene* s = game_scene(g); if (!s) return SG_ERROR_INVALID_ARG

SG_API sg_result sg_game_set_world_space(sg_game* g, uint32_t space) { SCENE_OR_FAIL(g); return scene_live_set_space(s, space); }

SG_API sg_result sg_scene_upsert_texture(sg_game* g, const char* key, uint32_t w, uint32_t h, const void* rgba, uint32_t* out_id)
{ SCENE_OR_FAIL(g); return scene_live_upsert_texture(s, key, w, h, rgba, out_id); }
/* ABI: caller structs may come from an older or newer sgpu.h (size field first): widen them to this build's layout
   (sg_abi_widen) before reading any field, and walk arrays with the caller's stride. */
SG_API sg_result sg_scene_upsert_material(sg_game* g, const char* key, const sg_material_desc* d, uint32_t* out_id)
{
    SCENE_OR_FAIL(g);
    sg_material_desc* w = sg_abi_widen(d, 1, sizeof *w, "sg_scene_upsert_material: desc");
    if (!w) return SG_ERROR_INVALID_ARG;
    sg_result r = scene_live_upsert_material(s, key, w, out_id);
    free(w);
    return r;
}
SG_API sg_result sg_scene_upsert_mesh(sg_game* g, const char* key, const sg_mesh_desc* d, uint32_t* out_id)
{
    SCENE_OR_FAIL(g);
    sg_mesh_desc* w = sg_abi_widen(d, 1, sizeof *w, "sg_scene_upsert_mesh: desc");
    if (!w) return SG_ERROR_INVALID_ARG;
    sg_submesh_desc* sub = NULL;
    if (w->submesh_count && w->submeshes) {
        sub = sg_abi_widen(w->submeshes, w->submesh_count, sizeof *sub, "sg_scene_upsert_mesh: submeshes");
        if (!sub) { free(w); return SG_ERROR_INVALID_ARG; }
        w->submeshes = sub;
    }
    sg_result r = scene_live_upsert_mesh(s, key, w, out_id);
    free(sub);
    free(w);
    return r;
}
SG_API sg_result sg_scene_remove_mesh(sg_game* g, uint32_t id) { SCENE_OR_FAIL(g); return scene_live_remove(s, 0, id); }
SG_API sg_result sg_scene_remove_material(sg_game* g, uint32_t id) { SCENE_OR_FAIL(g); return scene_live_remove(s, 1, id); }
SG_API sg_result sg_scene_remove_texture(sg_game* g, uint32_t id) { SCENE_OR_FAIL(g); return scene_live_remove(s, 2, id); }
SG_API sg_result sg_scene_set_entities(sg_game* g, const sg_entity_desc* d, uint32_t n)
{
    SCENE_OR_FAIL(g);
    if (!n) return SG_OK;
    sg_entity_desc* w = sg_abi_widen(d, n, sizeof *w, "sg_scene_set_entities: descs");
    if (!w) return SG_ERROR_INVALID_ARG;
    sg_result r = scene_live_set_entities(s, w, n);
    free(w);
    return r;
}
SG_API sg_result sg_scene_remove_entities(sg_game* g, const uint32_t* ids, uint32_t n) { SCENE_OR_FAIL(g); return scene_live_remove_entities(s, ids, n); }
SG_API sg_result sg_scene_clear(sg_game* g) { SCENE_OR_FAIL(g); return scene_live_clear(s); }
SG_API sg_result sg_scene_set_lights(sg_game* g, const sg_light_desc* d, uint32_t n)
{
    SCENE_OR_FAIL(g);
    if (!n) return scene_live_set_lights(s, NULL, 0);
    sg_light_desc* w = sg_abi_widen(d, n, sizeof *w, "sg_scene_set_lights: descs");
    if (!w) return SG_ERROR_INVALID_ARG;
    sg_result r = scene_live_set_lights(s, w, n);
    free(w);
    return r;
}
SG_API sg_result sg_scene_set_environment(sg_game* g, const char* json) { SCENE_OR_FAIL(g); return scene_live_set_environment(s, json); }
SG_API sg_result sg_game_set_lines(sg_game* g, const sg_line* l, uint32_t n) { SCENE_OR_FAIL(g); return scene_live_set_lines(s, l, n); }
SG_API sg_result sg_game_set_gizmos(sg_game* g, const sg_gizmo_desc* d, uint32_t n)
{
    SCENE_OR_FAIL(g);
    if (!n) return scene_live_set_gizmos(s, NULL, 0);
    sg_gizmo_desc* w = sg_abi_widen(d, n, sizeof *w, "sg_game_set_gizmos: descs");
    if (!w) return SG_ERROR_INVALID_ARG;
    sg_result r = scene_live_set_gizmos(s, w, n);
    free(w);
    return r;
}
SG_API sg_result sg_scene_upsert_skeleton(sg_game* g, const char* key, const sg_skeleton_desc* d, uint32_t* out_id)
{ SCENE_OR_FAIL(g); return scene_live_upsert_skeleton(s, key, d, out_id); }
SG_API int32_t sg_scene_skeleton_joint(sg_game* g, uint32_t skeleton, const char* name)
{
    sg_scene* s = g ? sg_scene_module_get(g) : NULL;
    int32_t i = s ? sg_scene_skeleton_joint_find(s, skeleton, name) : -1;
    return i < 0 ? -1 : (int32_t)s->skeletons[skeleton].to_caller[i];
}
SG_API sg_result sg_scene_upsert_clip(sg_game* g, const char* key, const sg_clip_desc* d, uint32_t* out_id)
{ SCENE_OR_FAIL(g); return scene_live_upsert_clip(s, key, d, out_id); }
SG_API int32_t sg_scene_find_clip(sg_game* g, const char* name)
{
    sg_scene* s = g ? sg_scene_module_get(g) : NULL;
    if (!s || !name) return -1;
    char k[SCENE_KEY_MAX];
    snprintf(k, sizeof k, "live:%s", name);
    int32_t i = scene_clip_find(s, UINT32_MAX, k);
    return i >= 0 ? i : scene_clip_find(s, UINT32_MAX, name);
}
SG_API sg_result sg_scene_set_entity_animation(sg_game* g, uint32_t entity_id, const sg_animation_desc* d)
{
    SCENE_OR_FAIL(g);
    if (!d || d->size < 8) return sg_fail(SG_ERROR_INVALID_ARG, "set_entity_animation: bad desc");
    return sg_scene_play(s, entity_id, d->clip, d->time, d->speed, d->flags, d->fade, d->weight);
}
SG_API sg_result sg_scene_set_entity_pose(sg_game* g, uint32_t entity_id, const float* data, uint32_t joint_count, uint32_t format)
{ SCENE_OR_FAIL(g); return scene_live_set_entity_pose(s, entity_id, data, joint_count, format); }
SG_API sg_result sg_game_set_overlay(sg_game* g, const sg_overlay_vertex* v, uint32_t vn, const sg_overlay_batch* b, uint32_t bn)
{
    SCENE_OR_FAIL(g);
    if (!bn) return scene_live_set_overlay(s, v, vn, NULL, 0);
    sg_overlay_batch* w = sg_abi_widen(b, bn, sizeof *w, "sg_game_set_overlay: batches");
    if (!w) return SG_ERROR_INVALID_ARG;
    sg_result r = scene_live_set_overlay(s, v, vn, w, bn);
    free(w);
    return r;
}

char* sg_scene_live_joint_defines(sg_game* g)
{
    sg_scene* s = g ? sg_scene_module_get(g) : NULL;
    if (!s) return NULL;
    sg_str out = { 0 };
    for (uint32_t i = 0; i < s->skeleton_count; i++) {
        const scene_skeleton* sk = &s->skeletons[i];
        if (!sk->alive || sk->from_json || !sk->names) continue;
        /* the key's file stem, sanitized like sg_scene_clip_defines */
        const char* k = sk->key;
        for (const char* p = sk->key; *p; p++) if (*p == '/' || *p == '\\' || *p == ':') k = p + 1;
        char a[SCENE_NAME_MAX], b[64];
        size_t n = 0;
        for (const char* p = k; *p && *p != '.' && n + 1 < sizeof a; p++) a[n++] = isalnum((unsigned char)*p) ? *p : '_';
        a[n] = 0;
        if (!n) continue;
        sg_str_appendf(&out, "#ifndef SG_JOINT_COUNT_%s\n#define SG_JOINT_COUNT_%s %uu\n#endif\n", a, a, sk->joint_count);
        for (uint32_t j = 0; j < sk->joint_count; j++) {
            if (!sk->names[j][0]) continue;
            size_t m2 = 0;
            for (const char* p = sk->names[j]; *p && m2 + 1 < sizeof b; p++) b[m2++] = isalnum((unsigned char)*p) ? *p : '_';
            b[m2] = 0;
            sg_str_appendf(&out, "#ifndef SG_JOINT_%s_%s\n#define SG_JOINT_%s_%s %uu\n#endif\n", a, b, a, b, j);
        }
    }
    if (!out.len) { sg_str_free(&out); return NULL; }
    return sg_str_take(&out);
}

/* Overlay text: positions / axes into internal space, sizes into internal units for world-plane text, then laid out
   by scene_text.c */
SG_API sg_result sg_game_set_overlay_text(sg_game* g, const sg_overlay_text* texts, uint32_t count)
{
    SCENE_OR_FAIL(g);
    if (!count) return scene_text_set(s, NULL, 0);
    if (!texts || texts[0].size < 8) return sg_fail(SG_ERROR_INVALID_ARG, "set_overlay_text: bad arguments");
    sg_overlay_text* w = sg_abi_widen(texts, count, sizeof *w, "sg_game_set_overlay_text");
    if (!w) return SG_ERROR_INVALID_ARG;
    scene_text_item* items = calloc(count, sizeof *items);
    if (!items) { free(w); return sg_fail(SG_ERROR, "out of memory"); }
    float unit = s->space == SG_SCENE_SPACE_SGPU ? 1.0f : s->w_scale;
    for (uint32_t i = 0; i < count; i++) {
        const sg_overlay_text* t = &w[i];
        scene_text_item* it = &items[i];
        it->text = t->text;
        it->flags = t->flags;
        it->color = t->color;
        it->outline_color = t->outline_color;
        it->offset[0] = t->offset[0];
        it->offset[1] = t->offset[1];
        it->size = t->font_size;
        it->outline = t->outline;
        it->angle = t->angle;
        it->weight = t->weight;
        if (t->flags & SG_TEXT_SCREEN) memcpy(it->position, t->position, 12);
        else conv_point(s, t->position, it->position);
        if (t->flags & SG_TEXT_WORLD_PLANE) {
            /* world-plane layout runs in caller units along unit axes: scale the axes into internal units */
            conv_dir(s, t->axis_x, it->axis_x);
            conv_dir(s, t->axis_y, it->axis_y);
            for (int k = 0; k < 3; k++) { it->axis_x[k] *= unit; it->axis_y[k] *= unit; }
        }
    }
    sg_result r = scene_text_set(s, items, count);
    free(items);
    free(w);
    return r;
}

SG_API sg_result sg_game_set_runtime_overlay_text(sg_game* g, const sg_overlay_text* texts, uint32_t count)
{
    SCENE_OR_FAIL(g);
    sg_result r = sg_game_set_overlay_text(g, texts, count);
    if (r == SG_OK) s->runtime_overlay_text = count != 0;
    return r;
}
/* Editor edit mode: GPU component instances on a live entity (the scene document's "components" array of that entity).
   Its scale becomes the caller's own scale (as for scene-file entities), which is what component code reads. */
SG_API sg_result sg_game_set_entity_components(sg_game* g, uint32_t id, const char* json)
{
    SCENE_OR_FAIL(g);
    scene_entity_rec* e = scene_entity_get(s, id);
    if (!e) return sg_fail(SG_ERROR_INVALID_ARG, "set_entity_components: no entity %u", id);
    cJSON* arr = NULL;
    if (json && json[0]) {
        arr = cJSON_Parse(json);
        if (!cJSON_IsArray(arr)) { cJSON_Delete(arr); return sg_fail(SG_ERROR_INVALID_ARG, "set_entity_components: not a JSON array"); }
        if (!cJSON_GetArraySize(arr)) { cJSON_Delete(arr); arr = NULL; }
    }
    /* an entity of the scene document (a project's game): its components are the document entry's "components", which
       the component module reads first: the list goes there (engine2; it used to be ignored for these entities) */
    if (e->pub.json) {
        cJSON* doc_e = (cJSON*)e->pub.json;
        cJSON* old = cJSON_GetObjectItemCaseSensitive(doc_e, "components");
        if (old && arr) {
            char* a = cJSON_PrintUnformatted(old);
            char* b = cJSON_PrintUnformatted(arr);
            bool same = a && b && strcmp(a, b) == 0;
            cJSON_free(a);
            cJSON_free(b);
            if (same) { cJSON_Delete(arr); return SG_OK; }
        }
        if (!old && !arr) return SG_OK;
        cJSON_DeleteItemFromObjectCaseSensitive(doc_e, "components");
        if (arr) cJSON_AddItemToObject(doc_e, "components", arr);
        s->comp_gen++;
        return SG_OK;
    }
    if (!arr && !e->pub.components) return SG_OK;
    if (arr && e->pub.components) {
        char* old = cJSON_PrintUnformatted((const cJSON*)e->pub.components);
        char* now = cJSON_PrintUnformatted(arr);
        bool same = old && now && strcmp(old, now) == 0;
        cJSON_free(old);
        cJSON_free(now);
        if (same) { cJSON_Delete(arr); return SG_OK; }
    }
    cJSON_Delete((cJSON*)e->pub.components);
    e->pub.components = arr;
    if (arr && !e->unit_scale && s->space != SG_SCENE_SPACE_SGPU && s->w_scale > 0) {
        for (int k = 0; k < 3; k++) e->pub.scale[k] /= s->w_scale;
        e->unit_scale = true;
        scene_entity_write(s, e);
    }
    s->comp_gen++;
    return SG_OK;
}

/* Clones a scene-document entity at run time (engine2; GPU#: GameObject.Clone, an SG_EVENT_CLONE event): the scene
   entity (mesh, skin with its own palette, animation), its body and, through the next frame's rebuild, its components. */
sg_result scene_live_clone(sg_game* g, uint32_t source, uint32_t count, uint32_t tag, const float* native_pos, uint32_t* ids)
{
    SCENE_OR_FAIL(g);
    const sg_scene_entity* src = sg_scene_find_entity(s, source);
    bool body = src && src->body;
    sg_result r = scene_clone_entity(s, source, count, tag, native_pos, ids);
    if (r) return r;
    /* on the GPU now: the frame's ticks run the clones' OnStart (which may move them) before the render's flush, and
       that flush would otherwise put every clone back on its document place */
    r = scene_flush_now(s);
    if (r) return r;
    if (body) {
        sg_result pr = sg_game_patch_scene_physics(g, ids, count);
        if (pr) sg_log(sg_game_context(g), SG_LOG_WARN, "clone: the clones' bodies: %s", sg_last_error());
    }
    return SG_OK;
}

SG_API sg_result sg_game_set_lod_force(sg_game* g, int32_t level)
{
    SCENE_OR_FAIL(g);
    s->lod.force = level < 0 ? -1 : level;
    return SG_OK;
}

SG_API sg_result sg_game_set_entity_enabled(sg_game* g, uint32_t id, int32_t enabled)
{
    SCENE_OR_FAIL(g);
    scene_entity_rec* e = scene_entity_get(s, id);
    if (!e) return sg_fail(SG_ERROR_INVALID_ARG, "set_entity_enabled: no entity %u", id);
    bool on = enabled != 0;
    cJSON* doc_e = (cJSON*)e->pub.json;
    uint32_t visible_bits = SG_INSTANCE_VISIBLE | SG_INSTANCE_SHADOW;
    if (doc_e) {
        const cJSON* was = cJSON_GetObjectItemCaseSensitive(doc_e, "enabled");
        bool was_on = !cJSON_IsFalse(was);
        if (was_on == on) return SG_OK;
        cJSON_DeleteItemFromObjectCaseSensitive(doc_e, "enabled");
        if (!on) cJSON_AddFalseToObject(doc_e, "enabled");
        const cJSON* vis = cJSON_GetObjectItemCaseSensitive(doc_e, "visible");
        const cJSON* cast = cJSON_GetObjectItemCaseSensitive(doc_e, "castShadows");
        e->pub.flags &= ~visible_bits;
        if (on && !cJSON_IsFalse(vis) && e->pub.mesh != UINT32_MAX) e->pub.flags |= SG_INSTANCE_VISIBLE;
        if (on && !cJSON_IsFalse(cast)) e->pub.flags |= SG_INSTANCE_SHADOW;
        s->comp_gen++;   /* the component module rebuilds: the entity's instances keep their state, enabled follows */
    } else {
        /* a live entity (sg_scene_set_entities): drawing only; its components follow its own list */
        if (on) e->pub.flags |= SG_INSTANCE_VISIBLE; else e->pub.flags &= ~visible_bits;
    }
    scene_entity_write(s, e);
    return SG_OK;
}

SG_API sg_result sg_game_clone_entity(sg_game* g, uint32_t source, uint32_t count, uint32_t tag, const float* position, uint32_t* out_ids)
{
    SCENE_OR_FAIL(g);
    if (!count || !out_ids) return sg_fail(SG_ERROR_INVALID_ARG, "clone_entity: invalid arguments");
    float p[3];
    if (position) conv_point(s, position, p);
    return scene_live_clone(g, source, count, tag, position ? p : NULL, out_ids);
}

SG_API sg_result sg_game_set_entity_transform(sg_game* g, uint32_t id, const float* p, const float* r, const float* sc)
{ SCENE_OR_FAIL(g); return scene_live_set_entity_transform(s, id, p, r, sc); }

SG_API sg_result sg_game_render_view(sg_game* g, sg_view* view, const float* view16, const float* proj16, uint32_t flags)
{
    SCENE_OR_FAIL(g);
    if (!view) return sg_fail(SG_ERROR_INVALID_ARG, "render_view: null view");
    VkCommandBuffer cmd;
    sg_result r = sg_view_begin(view, &cmd);
    if (r == 1) return SG_OK;   /* minimized */
    if (r) return r;
    sg_image* color = sg_view_color(view);
    uint32_t w = color->width, h = color->height;
    sg_game_stats st = { .size = sizeof st };
    sg_game_get_stats(g, &st);
    bool game_camera = (flags & SG_RENDER_GAME_CAMERA) != 0 || !view16 || !proj16;
    sg_scene_render_params p = {
        .key = view, .width = w, .height = h,
        .view16 = game_camera ? NULL : view16, .proj16 = game_camera ? NULL : proj16,
        .overlays = (flags & (SG_RENDER_GRID | SG_RENDER_OUTLINE | SG_RENDER_LINES | SG_RENDER_GIZMOS)) |
                    ((flags & SG_RENDER_OVERLAY) ? SG_SCENE_OVERLAY_EDITOR : 0u),
        .flags = ((flags & SG_RENDER_HIDE_EDITOR_ONLY) ? SG_SCENE_RENDER_HIDE_EDITOR_ONLY : 0u) |
                 ((flags & SG_RENDER_UNROLLED) ? SG_SCENE_RENDER_UNROLLED : 0u),
        /* animation clock: game time while playing, a wall clock in edit mode (the editor previews animations) */
        .time = sg_game_is_editing(g) ? (float)(sg_time_seconds() - s->epoch) : (float)st.time,
    };
    /* the game camera chain must not see a stale editor override from another view */
    bool saved_override = s->camera_override;
    if (game_camera) s->camera_override = false;
    r = sg_scene_render_ex(s, cmd, &p);
    s->camera_override = saved_override;
    if (r == SG_OK) {
        /* present: the scene color (bottom-up) drawn flipped into the view's color target */
        const sg_scene_targets* t = sg_scene_get_view_targets(s, view);
        sg_pipeline* pipe = sg_engine_present_pipeline(s->ctx);
        sg_cmd_image_barrier(cmd, color, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
        VkRenderingAttachmentInfo att = {
            .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = color->view,
            .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
            .loadOp = VK_ATTACHMENT_LOAD_OP_DONT_CARE, .storeOp = VK_ATTACHMENT_STORE_OP_STORE,
        };
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { w, h } },
                               .layerCount = 1, .colorAttachmentCount = 1, .pColorAttachments = &att };
        vkCmdBeginRendering(cmd, &ri);
        if (pipe && t) {
            VkViewport vp = { 0, 0, (float)w, (float)h, 0, 1 };
            VkRect2D sc = { { 0, 0 }, { w, h } };
            vkCmdSetViewport(cmd, 0, 1, &vp);
            vkCmdSetScissor(cmd, 0, 1, &sc);
            sg_bind b = { .binding = 0, .image = t->color, .sampler = s->samp_nearest };
            float push[4] = { (float)w, (float)h, 0, 0 };
            sg_cmd_bind(cmd, pipe, &b, 1, push, sizeof push);
            vkCmdDraw(cmd, 3, 1, 0, 0);
        }
        vkCmdEndRendering(cmd);
    }
    sg_result e = sg_view_end(view, NULL);
    return r ? r : e;
}

SG_API void sg_game_release_view(sg_game* g, sg_view* view)
{
    sg_scene* s = g ? sg_scene_module_get(g) : NULL;
    if (s && view) scene_rt_release(s, view);
}

SG_API sg_result sg_game_pick_view(sg_game* g, sg_view* view, uint32_t x, uint32_t y, uint32_t* id)
{ SCENE_OR_FAIL(g); return sg_scene_pick_view(s, view, x, y, id); }
SG_API sg_result sg_game_pick_view_async(sg_game* g, sg_view* view, uint32_t x, uint32_t y)
{ SCENE_OR_FAIL(g); sg_scene_pick_view_async(s, view, x, y); return SG_OK; }
SG_API sg_result sg_game_pick_view_poll(sg_game* g, sg_view* view, uint32_t* id)
{ SCENE_OR_FAIL(g); return sg_scene_pick_view_poll(s, view, id); }
SG_API sg_result sg_game_pick_view_poll_hit(sg_game* g, sg_view* view, sg_pick_hit* out)
{
    SCENE_OR_FAIL(g);
    if (!out || out->size < sizeof(uint32_t)) return sg_fail(SG_ERROR_INVALID_ARG, "pick_view_poll_hit: invalid output");
    uint32_t stride = out->size;
    sg_pick_hit h = { .size = stride };
    bool hit = false;
    sg_result r = sg_scene_pick_view_poll_hit(s, view, &h.id, &h.depth, h.position, &hit);
    if (r) return r;
    h.hit = hit ? 1u : 0u;
    if (hit) {
        if (s->space == SG_SCENE_SPACE_SGPU) memcpy(h.world, h.position, 12);
        else {
            const float* m = s->w_inverse;   /* native -> the caller's world space (sg_game_set_world_space) */
            for (int i = 0; i < 3; i++) h.world[i] = m[i] * h.position[0] + m[4 + i] * h.position[1] + m[8 + i] * h.position[2] + m[12 + i];
        }
    }
    memcpy(out, &h, stride < sizeof h ? stride : sizeof h);
    return SG_OK;
}
SG_API sg_result sg_game_pick_rect(sg_game* g, sg_view* view, uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1,
                                   uint32_t* ids, uint32_t max_ids, uint32_t* count)
{ SCENE_OR_FAIL(g); return sg_scene_pick_rect(s, view, x0, y0, x1, y1, ids, max_ids, count); }
