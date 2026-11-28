/* scene_skin.c — skinned meshes and GPU animation: skeleton and clip registries (uploaded once), the bone palette
   allocator, per-instance skin/animation side tables, one-off pose uploads, and the binding-23 address table.
   Everything per frame (clip sampling, blending, pose → joints → skin matrices, skinning) runs on the GPU. */
#include "scene_internal.h"

#include <stdio.h>
#include <stdlib.h>

static bool grow_array(void** arr, uint32_t* cap, uint32_t need, size_t elem)
{
    if (need <= *cap) return true;
    uint32_t c = *cap ? *cap : 16;
    while (c < need) c *= 2;
    void* p = realloc(*arr, (size_t)c * elem);
    if (!p) return false;
    memset((uint8_t*)p + (size_t)*cap * elem, 0, (size_t)(c - *cap) * elem);
    *arr = p;
    *cap = c;
    return true;
}

static void update_buffer(VkCommandBuffer cmd, sg_buffer* b, VkDeviceSize offset, const void* data, VkDeviceSize bytes)
{
    const uint8_t* p = data;
    while (bytes) {
        VkDeviceSize n = bytes > 65536 ? 65536 : bytes;
        vkCmdUpdateBuffer(cmd, b->buffer, offset, n, p);
        offset += n; p += n; bytes -= n;
    }
}

static sg_result make(sg_scene* s, sg_buffer* b, VkDeviceSize bytes)
{
    sg_buffer nb;
    sg_result r = sg_buffer_create(s->ctx, bytes < 64 ? 64 : bytes, 0, SG_MEM_GPU, &nb);
    if (r) return r;
    scene_retire_buffer(s, b);
    *b = nb;
    return SG_OK;
}

/* ------------------------------------------------------------------ lifetime */

void scene_skin_init(sg_scene* s)
{
    s->epoch = sg_time_seconds();
    s->skel_dirty = s->clips_dirty = true;
}

void scene_skeleton_free_data(scene_skeleton* sk)
{
    free(sk->joints); free(sk->names); free(sk->to_internal); free(sk->to_caller);
    sk->joints = NULL; sk->names = NULL; sk->to_internal = sk->to_caller = NULL;
}
void scene_clip_free_data(scene_clip* c) { free(c->frames); c->frames = NULL; }

void scene_skin_destroy(sg_scene* s)
{
    scene_anim_destroy(s);
    for (uint32_t i = 0; i < s->skeleton_count; i++) scene_skeleton_free_data(&s->skeletons[i]);
    for (uint32_t i = 0; i < s->clip_count; i++) scene_clip_free_data(&s->clips[i]);
    for (uint32_t i = 0; i < s->upload_count; i++) free(s->uploads[i].data);
    free(s->skeletons); free(s->clips); free(s->skin_cpu); free(s->anim_cpu); free(s->palette_free); free(s->uploads);
    sg_buffer* b[] = { &s->skinverts, &s->skins_gpu, &s->anim_gpu, &s->pose_gpu, &s->joints_gpu, &s->skinmats_gpu, &s->skeletons_gpu,
                       &s->jointinfo_gpu, &s->clips_gpu, &s->frames_gpu, &s->skin_table, &s->motion_gpu, &s->ragdollpose_gpu, &s->animtarget_gpu };
    for (size_t i = 0; i < sizeof b / sizeof b[0]; i++) sg_buffer_destroy(s->ctx, b[i]);
}

/* ------------------------------------------------------------------ registries */

int32_t scene_skeleton_register(sg_scene* s, scene_skeleton* sk)
{
    int32_t id = -1;
    for (uint32_t i = 0; i < s->skeleton_count; i++) if (s->skeletons[i].alive && strcmp(s->skeletons[i].key, sk->key) == 0) { id = (int32_t)i; break; }
    if (id < 0) for (uint32_t i = 0; i < s->skeleton_count; i++) if (!s->skeletons[i].alive) { id = (int32_t)i; break; }
    if (id < 0) {
        if (!grow_array((void**)&s->skeletons, &s->skeleton_cap, s->skeleton_count + 1, sizeof *s->skeletons)) { scene_skeleton_free_data(sk); return -1; }
        id = (int32_t)s->skeleton_count++;
    }
    scene_skeleton_free_data(&s->skeletons[id]);
    s->skeletons[id] = *sk;
    s->skeletons[id].alive = true;
    s->skeletons[id].gen = s->load_gen;
    s->skel_dirty = true;
    /* entities using this skeleton may need a different palette size */
    for (uint32_t i = 0; i < s->entity_count; i++) if (s->entities[i].skin_skeleton == (uint32_t)id) { s->entities[i].skin_skeleton = UINT32_MAX; scene_entity_skin_update(s, &s->entities[i]); }
    return id;
}

int32_t scene_clip_register(sg_scene* s, scene_clip* c)
{
    int32_t id = -1;
    for (uint32_t i = 0; i < s->clip_count; i++) if (s->clips[i].alive && strcmp(s->clips[i].key, c->key) == 0) { id = (int32_t)i; break; }
    if (id < 0) for (uint32_t i = 0; i < s->clip_count; i++) if (!s->clips[i].alive) { id = (int32_t)i; break; }
    if (id < 0) {
        if (!grow_array((void**)&s->clips, &s->clip_cap, s->clip_count + 1, sizeof *s->clips)) { scene_clip_free_data(c); return -1; }
        id = (int32_t)s->clip_count++;
    }
    scene_clip_free_data(&s->clips[id]);
    s->clips[id] = *c;
    s->clips[id].alive = true;
    s->clips[id].gen = s->load_gen;
    s->clips_dirty = true;
    return id;
}

int32_t scene_clip_find(sg_scene* s, uint32_t skeleton, const char* name)
{
    for (uint32_t i = 0; i < s->clip_count; i++) {
        const scene_clip* c = &s->clips[i];
        if (!c->alive) continue;
        if (strcmp(c->key, name) == 0) return (int32_t)i;
        if ((skeleton == UINT32_MAX || c->skeleton == skeleton) && strcmp(c->name, name) == 0) return (int32_t)i;
    }
    return -1;
}

/* ------------------------------------------------------------------ palette allocator (first fit over a free list) */

static uint32_t palette_alloc(sg_scene* s, uint32_t n)
{
    for (uint32_t i = 0; i < s->palette_free_count; i++) {
        uint32_t first = s->palette_free[i * 2], count = s->palette_free[i * 2 + 1];
        if (count < n) continue;
        if (count == n) { s->palette_free[i * 2] = s->palette_free[(s->palette_free_count - 1) * 2]; s->palette_free[i * 2 + 1] = s->palette_free[(s->palette_free_count - 1) * 2 + 1]; s->palette_free_count--; }
        else { s->palette_free[i * 2] = first + n; s->palette_free[i * 2 + 1] = count - n; }
        return first;
    }
    uint32_t first = s->palette_used;
    s->palette_used += n;
    return first;
}

static void palette_free(sg_scene* s, uint32_t first, uint32_t n)
{
    if (!n) return;
    if (first + n == s->palette_used) { s->palette_used = first; return; }
    if (!grow_array((void**)&s->palette_free, &s->palette_free_cap, (s->palette_free_count + 1) * 2, 4)) return;
    s->palette_free[s->palette_free_count * 2] = first;
    s->palette_free[s->palette_free_count * 2 + 1] = n;
    s->palette_free_count++;
}

void scene_skin_queue_upload(sg_scene* s, uint32_t buffer, VkDeviceSize offset, const void* data, uint32_t bytes)
{
    if (!grow_array((void**)&s->uploads, &s->upload_cap, s->upload_count + 1, sizeof *s->uploads)) return;
    uint8_t* copy = malloc(bytes);
    if (!copy) return;
    memcpy(copy, data, bytes);
    s->uploads[s->upload_count++] = (scene_upload){ buffer, offset, bytes, copy };
}

/* ------------------------------------------------------------------ per-instance skin + animation */

sg_result scene_skin_ensure_capacity(sg_scene* s, uint32_t capacity)
{
    gpu_skin* k = realloc(s->skin_cpu, (size_t)capacity * sizeof *k);
    gpu_anim* a = realloc(s->anim_cpu, (size_t)capacity * sizeof *a);
    if (k) s->skin_cpu = k;
    if (a) s->anim_cpu = a;
    if (!k || !a) return sg_fail(SG_ERROR, "out of memory");
    uint32_t old = s->skins_gpu_cap < capacity ? s->skins_gpu_cap : capacity;
    for (uint32_t i = old; i < capacity; i++) {
        s->skin_cpu[i] = (gpu_skin){ UINT32_MAX, 0, 0, 0 };
        s->anim_cpu[i] = (gpu_anim){ .clip_a = UINT32_MAX, .clip_b = UINT32_MAX, .layer = 1.0f };
    }
    s->skin_dirty = (scene_dirty){ 0, capacity };
    s->anim_dirty = (scene_dirty){ 0, capacity };
    return SG_OK;
}

void scene_entity_skin_release(sg_scene* s, scene_entity_rec* e)
{
    if (!e->palette_count) { e->skin_skeleton = UINT32_MAX; return; }
    palette_free(s, e->palette, e->palette_count);
    e->palette = e->palette_count = 0;
    e->skin_skeleton = UINT32_MAX;
    uint32_t slot = e->pub.slot;
    if (s->skin_cpu && slot < s->capacity) {
        s->skin_cpu[slot] = (gpu_skin){ UINT32_MAX, 0, 0, 0 };
        scene_mark(&s->skin_dirty, slot, slot + 1);
    }
}

void scene_entity_skin_update(sg_scene* s, scene_entity_rec* e)
{
    uint32_t want = UINT32_MAX;
    uint32_t m = e->pub.mesh;
    if (m < s->mesh_count && s->meshes[m].alive && s->meshes[m].skin && s->meshes[m].skeleton < s->skeleton_count &&
        s->skeletons[s->meshes[m].skeleton].alive)
        want = s->meshes[m].skeleton;
    if (want == e->skin_skeleton && (want == UINT32_MAX || e->palette_count)) return;
    scene_entity_skin_release(s, e);
    if (want == UINT32_MAX || !s->skin_cpu) return;
    const scene_skeleton* sk = &s->skeletons[want];
    uint32_t n = sk->joint_count;
    e->palette = palette_alloc(s, n);
    e->palette_count = n;
    e->skin_skeleton = want;
    uint32_t slot = e->pub.slot;
    s->skin_cpu[slot] = (gpu_skin){ want, e->palette, n, SCENE_SKIN_SKINNED };
    s->anim_cpu[slot] = (gpu_anim){ .clip_a = UINT32_MAX, .clip_b = UINT32_MAX, .layer = 1.0f };
    scene_mark(&s->skin_dirty, slot, slot + 1);
    scene_mark(&s->anim_dirty, slot, slot + 1);
    /* start from the rest pose */
    gpu_pose* rest = malloc((size_t)n * sizeof *rest);
    if (rest) {
        for (uint32_t j = 0; j < n; j++) {
            memcpy(rest[j].t, sk->joints[j].rest_t, 16);
            memcpy(rest[j].r, sk->joints[j].rest_r, 16);
            memcpy(rest[j].s, sk->joints[j].rest_s, 16);
        }
        scene_skin_queue_upload(s, SCENE_UP_POSE, (VkDeviceSize)e->palette * sizeof(gpu_pose), rest, n * (uint32_t)sizeof *rest);
        free(rest);
    }
}

void scene_anim_play(sg_scene* s, uint32_t slot, uint32_t clip, float time, float speed, uint32_t flags, float fade, float weight)
{
    if (!s->skin_cpu || slot >= s->capacity || !(s->skin_cpu[slot].flags & SCENE_SKIN_SKINNED)) return;
    gpu_anim* a = &s->anim_cpu[slot];
    gpu_skin* k = &s->skin_cpu[slot];
    float now = s->anim_now;
    /* playback state lives in anim[] only: skins[] (GPU-owned flags: ragdoll, external) is not rewritten, except to
       take back an instance whose joints the CPU itself set (sg_scene_set_entity_pose MODEL_MATRIX) */
    if (k->flags & SCENE_SKIN_EXTERNAL) { k->flags &= ~SCENE_SKIN_EXTERNAL; scene_mark(&s->skin_dirty, slot, slot + 1); }
    if (clip == UINT32_MAX || clip >= s->clip_count || !s->clips[clip].alive) {
        a->clip_a = UINT32_MAX;
        a->fade_duration = 0.0f;
    } else {
        bool playing = a->clip_a != UINT32_MAX;
        bool keep = (flags & 2u) && a->clip_a == clip;
        float cur_time = a->time_a + (now - a->start_a) * a->speed_a;
        if (!keep) {
            a->clip_b = a->clip_a; a->time_b = a->time_a; a->start_b = a->start_a; a->speed_b = a->speed_a; a->flags_b = a->flags_a;
            a->fade_start = now;
            a->fade_duration = (playing && fade > 0.0f) ? fade : 0.0f;
        }
        float t = keep ? cur_time : time;
        a->clip_a = clip;
        a->speed_a = speed;
        a->time_a = t;
        a->start_a = now;
        a->flags_a = (flags & 1u) ? SCENE_ANIM_LOOP : 0u;
        a->layer = weight > 0.0f ? weight : 1.0f;
    }
    scene_mark(&s->anim_dirty, slot, slot + 1);
}

/* ------------------------------------------------------------------ geometry: skin vertices next to the vertices */

sg_result scene_skin_geo_upload(sg_scene* s, uint32_t mesh_id)
{
    VkDeviceSize need = (VkDeviceSize)(s->geo_vcap ? s->geo_vcap : 1) * 16;
    bool all = mesh_id == UINT32_MAX || !s->skinverts.buffer || s->skinverts.size < need;
    if (!s->skinverts.buffer || s->skinverts.size < need) {
        sg_result r = make(s, &s->skinverts, need);
        if (r) return r;
    }
    for (uint32_t i = 0; i < s->mesh_count; i++) {
        if (!all && i != mesh_id) continue;
        scene_mesh* m = &s->meshes[i];
        if (!m->alive || !m->uploaded || !m->skin || !m->vertex_count) continue;
        sg_result r = sg_immediate_upload(s->ctx, &s->skinverts, (VkDeviceSize)m->vtx_offset * 16, m->skin, (VkDeviceSize)m->vertex_count * 16);
        if (r) return r;
    }
    return SG_OK;
}

/* skinned bounds: the rest-pose sphere doesn't cover animated limbs; grow it */
void scene_skin_bounds(scene_mesh* m)
{
    if (m->skin) m->radius *= 1.6f;
}

/* ------------------------------------------------------------------ flush */

static sg_result ensure(sg_scene* s, sg_buffer* b, uint32_t* cap, uint32_t need, size_t elem, bool copy_old, VkCommandBuffer cmd)
{
    if (b->buffer && need <= *cap) return SG_OK;
    uint32_t c = *cap ? *cap : 64;
    while (c < need) c *= 2;
    sg_buffer nb;
    sg_result r = sg_buffer_create(s->ctx, (VkDeviceSize)c * elem, 0, SG_MEM_GPU, &nb);
    if (r) return r;
    if (copy_old && b->buffer && cmd) {
        VkBufferCopy cp = { 0, 0, b->size < nb.size ? b->size : nb.size };
        vkCmdCopyBuffer(cmd, b->buffer, nb.buffer, 1, &cp);
    }
    scene_retire_buffer(s, b);
    *b = nb;
    *cap = c;
    return SG_OK;
}

sg_result scene_skin_flush(sg_scene* s, VkCommandBuffer cmd)
{
    sg_result r;
    /* per-slot tables follow the instance capacity (CPU-mirrored: re-uploaded on growth) */
    if (!s->skins_gpu.buffer || s->skins_gpu_cap < s->capacity) {
        uint32_t cap = s->skins_gpu_cap;
        r = ensure(s, &s->skins_gpu, &cap, s->capacity, sizeof(gpu_skin), false, NULL);
        if (!r) { uint32_t cap2 = s->skins_gpu_cap; r = ensure(s, &s->anim_gpu, &cap2, s->capacity, sizeof(gpu_anim), false, NULL); }
        if (r) return r;
        s->skins_gpu_cap = cap;
        s->skin_dirty = (scene_dirty){ 0, s->capacity };
        s->anim_dirty = (scene_dirty){ 0, s->capacity };
    }
    /* palette buffers: GPU state (pose written by the sampler and gameplay): copy on growth */
    uint32_t pal = s->palette_used ? s->palette_used : 1;
    if (!s->pose_gpu.buffer || s->palette_gpu_cap < pal) {
        uint32_t c1 = s->palette_gpu_cap, c2 = s->palette_gpu_cap, c3 = s->palette_gpu_cap;
        r = ensure(s, &s->pose_gpu, &c1, pal, sizeof(gpu_pose), true, cmd);
        if (!r) r = ensure(s, &s->joints_gpu, &c2, pal, 64, true, cmd);
        if (!r) r = ensure(s, &s->skinmats_gpu, &c3, pal, 64, false, NULL);
        uint32_t c4 = s->palette_gpu_cap;
        bool motion_new = !s->motion_gpu.buffer;
        if (!r) r = ensure(s, &s->motion_gpu, &c4, pal, sizeof(gpu_bone_motion), true, cmd);
        if (!r && motion_new) vkCmdFillBuffer(cmd, s->motion_gpu.buffer, 0, VK_WHOLE_SIZE, 0);
        /* the seam with the ragdoll (sgpu_scene.glsl SgRagdollBone, sg_skin_animTarget): zero = "no simulated part" */
        uint32_t c5 = s->palette_gpu_cap, c6 = s->palette_gpu_cap;
        if (!r) r = ensure(s, &s->ragdollpose_gpu, &c5, pal, 32, false, NULL);
        if (!r) r = ensure(s, &s->animtarget_gpu, &c6, pal, 64, true, cmd);
        if (!r) vkCmdFillBuffer(cmd, s->ragdollpose_gpu.buffer, 0, VK_WHOLE_SIZE, 0);
        if (r) return r;
        s->palette_gpu_cap = c1;
        VkMemoryBarrier2 mb = { .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2, .srcStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT,
                                .srcAccessMask = VK_ACCESS_2_MEMORY_WRITE_BIT, .dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT,
                                .dstAccessMask = VK_ACCESS_2_MEMORY_READ_BIT | VK_ACCESS_2_MEMORY_WRITE_BIT };
        VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &mb };
        vkCmdPipelineBarrier2(cmd, &di);
    }
    /* skeleton + joint tables (assets: uploaded when they change) */
    if (s->skel_dirty) {
        uint32_t nj = 0, ns = s->skeleton_count ? s->skeleton_count : 1;
        for (uint32_t i = 0; i < s->skeleton_count; i++) if (s->skeletons[i].alive) { s->skeletons[i].joint_first = nj; nj += s->skeletons[i].joint_count; }
        r = ensure(s, &s->skeletons_gpu, &s->skeletons_gpu_cap, ns, sizeof(gpu_skeleton), false, NULL);
        if (!r) r = ensure(s, &s->jointinfo_gpu, &s->jointinfo_gpu_cap, nj ? nj : 1, sizeof(gpu_joint_info), false, NULL);
        if (r) return r;
        gpu_skeleton* gs = calloc(ns, sizeof *gs);
        gpu_joint_info* gj = calloc(nj ? nj : 1, sizeof *gj);
        if (!gs || !gj) { free(gs); free(gj); return sg_fail(SG_ERROR, "out of memory"); }
        for (uint32_t i = 0; i < s->skeleton_count; i++) {
            const scene_skeleton* sk = &s->skeletons[i];
            if (!sk->alive) continue;
            gs[i].joint_first = sk->joint_first;
            gs[i].joint_count = sk->joint_count;
            gs[i].rig = i;
            for (uint32_t k = 0; k < i; k++)
                if (s->skeletons[k].alive && s->skeletons[k].rig_hash == sk->rig_hash && s->skeletons[k].joint_count == sk->joint_count) { gs[i].rig = k; break; }
            memcpy(gs[i].root, sk->root, 64);
            memcpy(gj + sk->joint_first, sk->joints, (size_t)sk->joint_count * sizeof *gj);
        }
        update_buffer(cmd, &s->skeletons_gpu, 0, gs, (VkDeviceSize)ns * sizeof *gs);
        update_buffer(cmd, &s->jointinfo_gpu, 0, gj, (VkDeviceSize)(nj ? nj : 1) * sizeof *gj);
        free(gs);
        free(gj);
        s->skel_dirty = false;
    }
    if (s->clips_dirty) {
        uint32_t nf = 0, nc = s->clip_count ? s->clip_count : 1;
        for (uint32_t i = 0; i < s->clip_count; i++) {
            scene_clip* c = &s->clips[i];
            if (!c->alive || c->skeleton >= s->skeleton_count) continue;
            c->frame_first = nf;
            nf += c->frame_count * s->skeletons[c->skeleton].joint_count;
        }
        r = ensure(s, &s->clips_gpu, &s->clips_gpu_cap, nc, sizeof(gpu_clip), false, NULL);
        if (!r) r = ensure(s, &s->frames_gpu, &s->frames_gpu_cap, nf ? nf : 1, sizeof(gpu_pose), false, NULL);
        if (r) return r;
        gpu_clip* gc = calloc(nc, sizeof *gc);
        if (!gc) return sg_fail(SG_ERROR, "out of memory");
        for (uint32_t i = 0; i < s->clip_count; i++) {
            const scene_clip* c = &s->clips[i];
            if (!c->alive || c->skeleton >= s->skeleton_count) continue;
            uint32_t nj = s->skeletons[c->skeleton].joint_count;
            gc[i] = (gpu_clip){ c->frame_first, c->frame_count, nj, c->flags, c->fps,
                                c->frame_count > 1 && c->fps > 0 ? (float)(c->frame_count - 1) / c->fps : 0.0f, c->skeleton, scene_name_hash(c->name) };
            if (c->frame_count) update_buffer(cmd, &s->frames_gpu, (VkDeviceSize)c->frame_first * sizeof(gpu_pose), c->frames,
                                              (VkDeviceSize)c->frame_count * nj * sizeof(gpu_pose));
        }
        update_buffer(cmd, &s->clips_gpu, 0, gc, (VkDeviceSize)nc * sizeof *gc);
        free(gc);
        s->clips_dirty = false;
    }
    if (s->skin_dirty.lo < s->skin_dirty.hi && s->skin_cpu) {
        update_buffer(cmd, &s->skins_gpu, (VkDeviceSize)s->skin_dirty.lo * sizeof(gpu_skin), s->skin_cpu + s->skin_dirty.lo,
                      (VkDeviceSize)(s->skin_dirty.hi - s->skin_dirty.lo) * sizeof(gpu_skin));
        s->skin_dirty = (scene_dirty){ 0, 0 };
    }
    if (s->anim_dirty.lo < s->anim_dirty.hi && s->anim_cpu) {
        update_buffer(cmd, &s->anim_gpu, (VkDeviceSize)s->anim_dirty.lo * sizeof(gpu_anim), s->anim_cpu + s->anim_dirty.lo,
                      (VkDeviceSize)(s->anim_dirty.hi - s->anim_dirty.lo) * sizeof(gpu_anim));
        s->anim_dirty = (scene_dirty){ 0, 0 };
    }
    for (uint32_t i = 0; i < s->upload_count; i++) {
        scene_upload* u = &s->uploads[i];
        sg_buffer* b = u->buffer == SCENE_UP_POSE ? &s->pose_gpu : u->buffer == SCENE_UP_MOTION ? &s->motion_gpu : &s->joints_gpu;
        if (u->offset + u->bytes <= b->size) update_buffer(cmd, b, u->offset, u->data, u->bytes);
        free(u->data);
    }
    s->upload_count = 0;
    if (!s->skinverts.buffer) { r = make(s, &s->skinverts, 64); if (r) return r; }
    /* binding 23: addresses of everything (cheap, rewritten every flush) */
    if (!s->skin_table.buffer) { r = make(s, &s->skin_table, 192); if (r) return r; }   /* + the ray scene fields (scene_ray.c) */
    struct { uint64_t a[8]; uint32_t n[4]; float now; uint32_t pad[3]; uint64_t ray[3]; uint32_t ray_flags, ray_meshes; uint64_t motion, ragdoll_pose, anim_target, pad3; } table = {
        { s->skins_gpu.address, s->joints_gpu.address, s->pose_gpu.address, s->anim_gpu.address,
          s->skeletons_gpu.address, s->jointinfo_gpu.address, s->clips_gpu.address, s->frames_gpu.address },
        { s->capacity, s->palette_gpu_cap, s->skeleton_count, s->clip_count },
        s->anim_now, { 0, 0, 0 }, { 0, 0, 0 }, 0, 0, s->motion_gpu.address, s->ragdollpose_gpu.address, s->animtarget_gpu.address, 0,
    };
    _Static_assert(sizeof table == 160, "sgpu_scene.glsl SgSceneSkinTable");
    scene_ray_table(s, table.ray, &table.ray_flags, &table.ray_meshes);   /* the last built ray scene (scene_ray.c) */
    vkCmdUpdateBuffer(cmd, s->skin_table.buffer, 0, sizeof table, &table);
    return SG_OK;
}

/* ------------------------------------------------------------------ accessors */

uint32_t sg_scene_skeleton_count(sg_scene* s) { return s ? s->skeleton_count : 0; }

uint32_t sg_scene_entity_skeleton(sg_scene* s, uint32_t entity_id)
{
    scene_entity_rec* e = s ? scene_entity_get(s, entity_id) : NULL;
    return e && e->palette_count ? e->skin_skeleton : UINT32_MAX;
}

int32_t sg_scene_skeleton_joint_find(sg_scene* s, uint32_t skeleton, const char* name)
{
    if (!s || skeleton >= s->skeleton_count || !s->skeletons[skeleton].alive || !name) return -1;
    const scene_skeleton* sk = &s->skeletons[skeleton];
    for (uint32_t j = 0; j < sk->joint_count; j++) if (sk->names && strcmp(sk->names[j], name) == 0) return (int32_t)j;
    return -1;
}

sg_result sg_scene_get_skeleton_info(sg_scene* s, uint32_t skeleton, sg_scene_skeleton_info* out)
{
    if (!s || !out || skeleton >= s->skeleton_count || !s->skeletons[skeleton].alive) return sg_fail(SG_ERROR_INVALID_ARG, "no skeleton %u", skeleton);
    const scene_skeleton* sk = &s->skeletons[skeleton];
    memset(out, 0, sizeof *out);
    out->joint_count = sk->joint_count;
    out->joints = (const void*)sk->joints;
    out->names = (const char*)sk->names;
    out->name_stride = 64;
    memcpy(out->root, sk->root, 64);
    return SG_OK;
}

void sg_scene_get_skin_gpu(sg_scene* s, sg_scene_skin_gpu* o)
{
    memset(o, 0, sizeof *o);
    if (!s) return;
    o->skins = &s->skins_gpu; o->joints = &s->joints_gpu; o->pose = &s->pose_gpu; o->anim = &s->anim_gpu;
    o->skeletons = &s->skeletons_gpu; o->joint_info = &s->jointinfo_gpu; o->clips = &s->clips_gpu; o->table = &s->skin_table;
    o->instance_capacity = s->capacity; o->palette_size = s->palette_gpu_cap; o->skeleton_count = s->skeleton_count;
    o->motion = &s->motion_gpu; o->ragdoll_pose = &s->ragdollpose_gpu; o->anim_target = &s->animtarget_gpu;
}

int32_t sg_scene_clip_find(sg_scene* s, uint32_t skeleton, const char* name) { return s && name ? scene_clip_find(s, skeleton, name) : -1; }

sg_result sg_scene_play(sg_scene* s, uint32_t entity_id, uint32_t clip, float time, float speed, uint32_t flags, float fade, float weight)
{
    scene_entity_rec* e = s ? scene_entity_get(s, entity_id) : NULL;
    if (!e) return sg_fail(SG_ERROR_INVALID_ARG, "no entity %u", entity_id);
    if (!e->palette_count) return sg_fail(SG_ERROR_INVALID_ARG, "entity %u is not skinned", entity_id);
    scene_anim_play(s, e->pub.slot, clip, time, speed, flags, fade, weight);
    return SG_OK;
}
