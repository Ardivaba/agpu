/* scene_anim.c — the CPU side of animation as code (shaders/components/sgpu_anim.glsl, docs/animation.md).
 *
 * A CpuComponent's Animate runs the same library as a GpuComponent's, over host memory: this file is that host. It
 * hands the library an instance's skeleton, clips and kept state (inertial offsets, springs), takes the finished local
 * pose, builds the model-space joints on the CPU and queues the pose, the joints and each bone's world position and
 * velocity for upload (the GPU sees them at this frame's render; GPU components reading bones in OnUpdate see them a
 * frame late). The joints it built stay here, so CPU components read bones of CPU-animated entities without a
 * readback (sg_scene_anim_bone). It also answers the debugger's questions for either back end's records.
 */
#include "scene_internal.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>

#define ANIM_KEEP_HEAD 4u
#define ANIM_KEEP_JOINT 10u

struct scene_anim_cpu {
    uint32_t  entity, joint_count, skeleton;
    float*    keep;        /* (ANIM_KEEP_HEAD + joints * ANIM_KEEP_JOINT) vec4, zero at first */
    float*    local;       /* joints * 12: the last committed pose (gpu_pose) */
    float*    model;       /* joints * 16: model-space joint matrices of that pose */
    float*    motion;      /* joints * 8: world position (m) + 1, velocity (m/s) + 0 */
    uint32_t* dbg;         /* SG_SCENE_ANIM_DBG_WORDS */
    bool      started;
    float     world[16];   /* the entity's world matrix at the last commit */
};

static void qrot(const float* q, const float* v, float* o)
{
    float tx = 2 * (q[1] * v[2] - q[2] * v[1]), ty = 2 * (q[2] * v[0] - q[0] * v[2]), tz = 2 * (q[0] * v[1] - q[1] * v[0]);
    o[0] = v[0] + q[3] * tx + (q[1] * tz - q[2] * ty);
    o[1] = v[1] + q[3] * ty + (q[2] * tx - q[0] * tz);
    o[2] = v[2] + q[3] * tz + (q[0] * ty - q[1] * tx);
}

static void trs_matrix(const float* t, const float* q, const float* s, float* m)
{
    static const float ax[3][3] = { { 1, 0, 0 }, { 0, 1, 0 }, { 0, 0, 1 } };
    for (int c = 0; c < 3; c++) {
        float v[3];
        qrot(q, ax[c], v);
        m[c * 4] = v[0] * s[c]; m[c * 4 + 1] = v[1] * s[c]; m[c * 4 + 2] = v[2] * s[c]; m[c * 4 + 3] = 0;
    }
    m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
}

static void mat_mul(const float* a, const float* b, float* o)
{
    float r[16];
    for (int c = 0; c < 4; c++)
        for (int k = 0; k < 4; k++)
            r[c * 4 + k] = a[k] * b[c * 4] + a[4 + k] * b[c * 4 + 1] + a[8 + k] * b[c * 4 + 2] + a[12 + k] * b[c * 4 + 3];
    memcpy(o, r, sizeof r);
}

static void mat_to_trs(const float* m, float* t, float* q, float* s)
{
    t[0] = m[12]; t[1] = m[13]; t[2] = m[14];
    float r[9];
    for (int c = 0; c < 3; c++) {
        float l = sqrtf(m[c * 4] * m[c * 4] + m[c * 4 + 1] * m[c * 4 + 1] + m[c * 4 + 2] * m[c * 4 + 2]);
        s[c] = l;
        for (int k = 0; k < 3; k++) r[c * 3 + k] = l > 1e-12f ? m[c * 4 + k] / l : (c == k ? 1.0f : 0.0f);
    }
    /* r[c * 3 + k] = column c, row k */
    float tr = r[0] + r[4] + r[8];
    if (tr > 0) { float w = sqrtf(tr + 1) * 2; q[0] = (r[5] - r[7]) / w; q[1] = (r[6] - r[2]) / w; q[2] = (r[1] - r[3]) / w; q[3] = 0.25f * w; }
    else if (r[0] > r[4] && r[0] > r[8]) { float w = sqrtf(1 + r[0] - r[4] - r[8]) * 2; q[0] = 0.25f * w; q[1] = (r[3] + r[1]) / w; q[2] = (r[6] + r[2]) / w; q[3] = (r[5] - r[7]) / w; }
    else if (r[4] > r[8]) { float w = sqrtf(1 + r[4] - r[0] - r[8]) * 2; q[0] = (r[3] + r[1]) / w; q[1] = 0.25f * w; q[2] = (r[7] + r[5]) / w; q[3] = (r[6] - r[2]) / w; }
    else { float w = sqrtf(1 + r[8] - r[0] - r[4]) * 2; q[0] = (r[6] + r[2]) / w; q[1] = (r[7] + r[5]) / w; q[2] = 0.25f * w; q[3] = (r[1] - r[3]) / w; }
    float l = sqrtf(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    if (l > 1e-12f) for (int k = 0; k < 4; k++) q[k] /= l; else { q[0] = q[1] = q[2] = 0; q[3] = 1; }
}

static void anim_cpu_free(scene_anim_cpu* a) { free(a->keep); free(a->local); free(a->model); free(a->motion); free(a->dbg); }

void scene_anim_destroy(sg_scene* s)
{
    for (uint32_t i = 0; i < s->anim_cpu_count; i++) anim_cpu_free(&s->anim_cpus[i]);
    free(s->anim_cpus);
    s->anim_cpus = NULL;
    s->anim_cpu_count = s->anim_cpu_cap = 0;
}

static scene_anim_cpu* anim_cpu_find(sg_scene* s, uint32_t entity)
{
    if (s->anim_cpu_last < s->anim_cpu_count && s->anim_cpus[s->anim_cpu_last].entity == entity) return &s->anim_cpus[s->anim_cpu_last];
    for (uint32_t i = 0; i < s->anim_cpu_count; i++) if (s->anim_cpus[i].entity == entity) { s->anim_cpu_last = i; return &s->anim_cpus[i]; }
    return NULL;
}

static scene_anim_cpu* anim_cpu_get(sg_scene* s, uint32_t entity, uint32_t skeleton, uint32_t joints)
{
    scene_anim_cpu* a = anim_cpu_find(s, entity);
    if (a && a->joint_count == joints && a->skeleton == skeleton) return a;
    if (a) { anim_cpu_free(a); memset(a, 0, sizeof *a); }
    else {
        if (s->anim_cpu_count == s->anim_cpu_cap) {
            uint32_t cap = s->anim_cpu_cap ? s->anim_cpu_cap * 2 : 16;
            scene_anim_cpu* p = realloc(s->anim_cpus, (size_t)cap * sizeof *p);
            if (!p) return NULL;
            s->anim_cpus = p;
            s->anim_cpu_cap = cap;
        }
        a = &s->anim_cpus[s->anim_cpu_count++];
        memset(a, 0, sizeof *a);
    }
    a->entity = entity; a->joint_count = joints; a->skeleton = skeleton;
    a->keep = calloc((size_t)(ANIM_KEEP_HEAD + joints * ANIM_KEEP_JOINT) * 4, sizeof(float));
    a->local = calloc((size_t)joints * 12, sizeof(float));
    a->model = calloc((size_t)joints * 16, sizeof(float));
    a->motion = calloc((size_t)joints * 8, sizeof(float));
    a->dbg = calloc(SG_SCENE_ANIM_DBG_WORDS, 4);
    if (!a->keep || !a->local || !a->model || !a->motion || !a->dbg) { anim_cpu_free(a); *a = s->anim_cpus[--s->anim_cpu_count]; return NULL; }
    const scene_skeleton* sk = &s->skeletons[skeleton];
    for (uint32_t j = 0; j < joints; j++) {
        memcpy(a->local + j * 12, sk->joints[j].rest_t, 16);
        memcpy(a->local + j * 12 + 4, sk->joints[j].rest_r, 16);
        memcpy(a->local + j * 12 + 8, sk->joints[j].rest_s, 16);
    }
    return a;
}

bool sg_scene_anim_begin(sg_scene* s, uint32_t entity_id, sg_scene_anim_inst* out)
{
    memset(out, 0, sizeof *out);
    scene_entity_rec* e = s ? scene_entity_get(s, entity_id) : NULL;
    if (!e || !e->palette_count || e->skin_skeleton >= s->skeleton_count || !s->skeletons[e->skin_skeleton].alive) return false;
    const scene_skeleton* sk = &s->skeletons[e->skin_skeleton];
    scene_anim_cpu* a = anim_cpu_get(s, entity_id, e->skin_skeleton, sk->joint_count);
    if (!a) return false;
    out->joint_count = sk->joint_count;
    out->skeleton = e->skin_skeleton;
    out->rig = sg_scene_anim_rig(s, e->skin_skeleton);
    out->clip_count = s->clip_count;
    out->joints = sk->joints;
    mat_to_trs(sk->root, out->root_t, out->root_r, out->root_s);
    out->keep = a->keep;
    out->current = a->local;
    out->dbg = a->dbg;
    return true;
}

uint32_t sg_scene_anim_rig(sg_scene* s, uint32_t skeleton)
{
    if (!s || skeleton >= s->skeleton_count || !s->skeletons[skeleton].alive) return UINT32_MAX;
    const scene_skeleton* sk = &s->skeletons[skeleton];
    for (uint32_t k = 0; k < skeleton; k++)
        if (s->skeletons[k].alive && s->skeletons[k].rig_hash == sk->rig_hash && s->skeletons[k].joint_count == sk->joint_count) return k;
    return skeleton;
}

bool sg_scene_anim_clip_info(sg_scene* s, uint32_t clip, sg_scene_anim_clip* out)
{
    memset(out, 0, sizeof *out);
    if (!s || clip >= s->clip_count || !s->clips[clip].alive || s->clips[clip].skeleton >= s->skeleton_count) return false;
    const scene_clip* c = &s->clips[clip];
    out->frame_count = c->frame_count;
    out->joint_count = s->skeletons[c->skeleton].joint_count;
    out->flags = c->flags;
    out->fps = c->fps;
    out->duration = c->frame_count > 1 && c->fps > 0 ? (float)(c->frame_count - 1) / c->fps : 0.0f;
    out->skeleton = c->skeleton;
    out->name_hash = scene_name_hash(c->name);
    out->frames = (const float*)c->frames;
    out->name = c->name;
    return true;
}

void sg_scene_anim_commit(sg_scene* s, uint32_t entity_id, const float* local12, uint32_t joints, const float* entity_trs10, float dt)
{
    scene_entity_rec* e = s ? scene_entity_get(s, entity_id) : NULL;
    scene_anim_cpu* a = e ? anim_cpu_find(s, entity_id) : NULL;
    if (!a || !e->palette_count || e->skin_skeleton != a->skeleton || !local12) return;
    const scene_skeleton* sk = &s->skeletons[a->skeleton];
    uint32_t n = joints < a->joint_count ? joints : a->joint_count;
    memcpy(a->local, local12, (size_t)n * 48);
    float* entity = a->world;
    if (entity_trs10) trs_matrix(entity_trs10, entity_trs10 + 3, entity_trs10 + 7, entity);
    else trs_matrix(e->pub.position, e->pub.rotation, e->pub.scale, entity);
    float inv = dt > 1e-6f ? 1.0f / dt : 0.0f;
    for (uint32_t j = 0; j < a->joint_count; j++) {
        float m[16];
        trs_matrix(a->local + j * 12, a->local + j * 12 + 4, a->local + j * 12 + 8, m);
        int32_t p = sk->joints[j].parent;
        mat_mul(p < 0 ? sk->root : a->model + (size_t)p * 16, m, a->model + (size_t)j * 16);
        const float* mj = a->model + (size_t)j * 16;
        float w[3];
        for (int k = 0; k < 3; k++) w[k] = entity[k] * mj[12] + entity[4 + k] * mj[13] + entity[8 + k] * mj[14] + entity[12 + k];
        float* mo = a->motion + (size_t)j * 8;
        for (int k = 0; k < 3; k++) { mo[4 + k] = a->started ? (w[k] - mo[k]) * inv : 0.0f; mo[k] = w[k]; }
        mo[3] = 1; mo[7] = 0;
    }
    a->started = true;
    uint32_t slot = e->pub.slot;
    /* the engine's clip player would write over the pose: this entity is animated by code now */
    if (s->anim_cpu && slot < s->capacity && s->anim_cpu[slot].clip_a != UINT32_MAX) scene_anim_play(s, slot, UINT32_MAX, 0, 1, 0, 0, 1);
    bool external = s->skin_cpu && slot < s->capacity && (s->skin_cpu[slot].flags & SCENE_SKIN_EXTERNAL);
    scene_skin_queue_upload(s, SCENE_UP_POSE, (VkDeviceSize)e->palette * sizeof(gpu_pose), a->local, a->joint_count * (uint32_t)sizeof(gpu_pose));
    if (!external) scene_skin_queue_upload(s, SCENE_UP_JOINTS, (VkDeviceSize)e->palette * 64, a->model, a->joint_count * 64);
    scene_skin_queue_upload(s, SCENE_UP_MOTION, (VkDeviceSize)e->palette * sizeof(gpu_bone_motion), a->motion, a->joint_count * (uint32_t)sizeof(gpu_bone_motion));
}

bool sg_scene_anim_bone(sg_scene* s, uint32_t entity_id, uint32_t name_hash, float* position3, float* rotation4, float* velocity3)
{
    scene_entity_rec* e = s ? scene_entity_get(s, entity_id) : NULL;
    scene_anim_cpu* a = e ? anim_cpu_find(s, entity_id) : NULL;
    if (!a || !a->started || a->skeleton >= s->skeleton_count) return false;
    const scene_skeleton* sk = &s->skeletons[a->skeleton];
    for (uint32_t j = 0; j < a->joint_count; j++) {
        if (sk->joints[j].name_hash != name_hash) continue;
        float world[16], t[3], q[4], sc[3];
        mat_mul(a->world, a->model + (size_t)j * 16, world);
        mat_to_trs(world, t, q, sc);
        if (position3) memcpy(position3, t, 12);
        if (rotation4) memcpy(rotation4, q, 16);
        if (velocity3) memcpy(velocity3, a->motion + (size_t)j * 8 + 4, 12);
        return true;
    }
    return false;
}

const uint32_t* sg_scene_anim_cpu_debug(sg_scene* s, uint32_t entity_id, const float** model16, uint32_t* joints)
{
    scene_anim_cpu* a = s ? anim_cpu_find(s, entity_id) : NULL;
    if (!a || !a->started) return NULL;
    if (model16) *model16 = a->model;
    if (joints) *joints = a->joint_count;
    return a->dbg;
}

bool sg_scene_anim_palette(sg_scene* s, uint32_t entity_id, uint32_t* first, uint32_t* count)
{
    scene_entity_rec* e = s ? scene_entity_get(s, entity_id) : NULL;
    if (!e || !e->palette_count) return false;
    if (first) *first = e->palette;
    if (count) *count = e->palette_count;
    return true;
}
