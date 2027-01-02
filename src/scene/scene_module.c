/* scene_module.c — plugs the GPU scene into sg_game through src/game/module.h.
 *
 * PENDING: rename to scene_module.c once the game layer provides the two things marked NEEDS-CORE below:
 *   1. `void sg_game_render_size(sg_game* g, uint32_t* w, uint32_t* h)` (module.h accessor; g->render_w/h), and
 *      `int sg_game_is_editing(sg_game* g)` (1 while iEditor = 1, i.e. not playing).
 *   2. channel_image() in src/game/frame.c resolving ST_CH_SCENE / ST_CH_SCENE_DEPTH through
 *      sg_scene_module_channel(g, 0 = color | 1 = depth), falling back to black when it returns NULL.
 *
 * Per frame (module order 20 = after physics 10): frame passes → frame() renders the scene into its targets → the
 * Image pass samples `scene` (RGBA8 tonemapped) / `scene_depth` (R32F meters). Gameplay passes (tick and frame)
 * see the scene buffers at bindings 16..21 (shaders/scene/sgpu_scene.glsl), so writes to sg_instances / sg_camera
 * show up in the same frame's render.
 */
#include "scene_internal.h"
#include "game/module.h"
#include "core/core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* NEEDS-CORE (see header) */
void sg_game_render_size(sg_game* g, uint32_t* w, uint32_t* h);
int  sg_game_is_editing(sg_game* g);
float sg_game_render_scale(sg_game* g);

#define SCENE_BINDING_BASE SG_BINDING_SCENE   /* 16 */

typedef struct scene_module {
    sg_scene* scene;
    char      base_dir[1024];
    bool      editor_camera, authoring_overlay, camera_requested;
    sg_buffer camera_readback[3];
    uint64_t camera_value[3], camera_frame[3];
    uint32_t camera_next;
    sg_render_camera last_camera;
    sg_buffer pose_readback;
    /* sg_game_request_entity_poses: one request in flight, its own command buffer, never waited for */
    sg_buffer pose_async;
    uint32_t* pose_async_ids;
    uint32_t  pose_async_count, pose_async_cap;
    uint64_t  pose_async_value;
    VkCommandBuffer pose_async_cmd;
    char* preview_parts;
    uint32_t* preview_ids;
    uint32_t* preview_meshes;
    uint32_t preview_count, preview_material;
    float     editor_view[16], editor_proj[16];
} scene_module;

static const cJSON* scene_entry(const cJSON* project)
{
    /* the scene a game starts in: "sgpu.scene", or the one of "sgpu.scenes" it names (game.c) */
    return sg_project_scene_entry(project, -1, NULL, NULL);
}

static char* scene_glsl(const cJSON* project)
{
    if (!scene_entry(project)) return NULL;
    /* expanded by the shadertoy include resolver (engine includes embedded in sgpu.dll) */
    const char* text = "#include \"scene/sgpu_scene.glsl\"\n";
    char* s = malloc(strlen(text) + 1);
    if (s) strcpy(s, text);
    return s;
}

/* project passes: compile-time clip ids (GLSL has no strings) */
static char* scene_glsl_dir(const cJSON* project, const char* project_dir)
{
    if (!scene_entry(project)) return NULL;
    return sg_scene_clip_defines(project, project_dir);
}

static uint32_t scene_layout(const cJSON* project, sg_binding_layout* out, uint32_t max)
{
    if (!scene_entry(project) || max < 8) return 0;
    for (uint32_t i = 0; i < 8; i++) out[i] = (sg_binding_layout){ SCENE_BINDING_BASE + i, SG_BIND_STORAGE_BUFFER };
    return 8;
}

static sg_result scene_create(sg_game* game, const cJSON* project, void** state)
{
    *state = NULL;
    const cJSON* entry = scene_entry(project);
    if (!entry) return SG_OK;
    scene_module* m = calloc(1, sizeof *m);
    if (!m) return sg_fail(SG_ERROR, "out of memory");
    sg_scene_desc desc = { 0 };
    if (sg_game_is_editing(game)) desc.flags |= SG_SCENE_EDITOR_OVERLAYS;
    /* "sgpu": { "maxInstances": N } reserves instance slots for instances gameplay creates on the GPU */
    const cJSON* sg = cJSON_GetObjectItemCaseSensitive(project, "sgpu");
    const cJSON* mi = sg ? cJSON_GetObjectItemCaseSensitive(sg, "maxInstances") : NULL;
    if (cJSON_IsNumber(mi) && mi->valuedouble > 0 && mi->valuedouble <= (double)(1 << 22)) desc.max_instances = (uint32_t)mi->valuedouble;
    /* "sgpu": { "gpuInstances": N } = a pool of N slots for sgSceneAllocInstance / sgSceneFreeInstance */
    const cJSON* gi = sg ? cJSON_GetObjectItemCaseSensitive(sg, "gpuInstances") : NULL;
    if (cJSON_IsNumber(gi) && gi->valuedouble > 0 && gi->valuedouble <= (double)(1 << 22)) desc.gpu_instances = (uint32_t)gi->valuedouble;
    sg_result r = sg_scene_create(sg_game_context(game), &desc, &m->scene);
    if (r) { free(m); return r; }
    sg_scene_set_profile_game(m->scene, game);
    /* "sgpu": { "lod": { "grid", "screen", "minVertices", "hysteresis", "force", "enabled" } } (scene_lod.c) */
    scene_lod_configure(m->scene, sg ? cJSON_GetObjectItemCaseSensitive(sg, "lod") : NULL);
    /* "sgpu": { "views": [ { "size": [w, h], "every": n }, ... ] }: texture views' size and update interval (frames) */
    const cJSON* views = sg ? cJSON_GetObjectItemCaseSensitive(sg, "views") : NULL;
    for (uint32_t k = 0; cJSON_IsArray(views) && k < SG_SCENE_VIEWS && k < (uint32_t)cJSON_GetArraySize(views); k++) {
        const cJSON* v = cJSON_GetArrayItem(views, (int)k);
        const cJSON* size = cJSON_GetObjectItemCaseSensitive(v, "size");
        const cJSON* every = cJSON_GetObjectItemCaseSensitive(v, "every");
        uint32_t w = 0, h = 0;
        if (cJSON_IsArray(size) && cJSON_GetArraySize(size) == 2) {
            w = (uint32_t)cJSON_GetArrayItem(size, 0)->valuedouble;
            h = (uint32_t)cJSON_GetArrayItem(size, 1)->valuedouble;
        }
        sg_scene_set_view_config(m->scene, k, w, h, cJSON_IsNumber(every) ? (uint32_t)every->valuedouble : 1);
    }
    const char* dir = sg_game_project_dir(game);
    if (cJSON_IsString(entry)) {
        char path[2048];
        const char* rel = entry->valuestring;
        bool abs = rel[0] == '/' || rel[0] == '\\' || (rel[0] && rel[1] == ':');
        if (abs) snprintf(path, sizeof path, "%s", rel); else snprintf(path, sizeof path, "%s/%s", dir, rel);
        r = sg_scene_load_file(m->scene, path);
        sg_path_dir(path, m->base_dir, sizeof m->base_dir);
    } else {
        char* text = cJSON_PrintUnformatted(entry);   /* inline scene object in project.json */
        snprintf(m->base_dir, sizeof m->base_dir, "%s", dir);
        r = text ? sg_scene_load_json(m->scene, text, m->base_dir) : SG_ERROR;
        cJSON_free(text);
    }
    if (r) { sg_scene_destroy(m->scene); free(m); return r; }
    *state = m;
    return SG_OK;
}

/* frees the async pose request's command buffer once its submission has finished (wait: block for it) */
static bool pose_async_release(sg_context* ctx, scene_module* m, bool wait)
{
    if (!m->pose_async_cmd) return true;
    if (wait) sg_timeline_wait(ctx, m->pose_async_value);
    else if (!sg_timeline_reached(ctx, m->pose_async_value)) return false;
    sg_cmd_sets_free(ctx, m->pose_async_cmd);
    vkFreeCommandBuffers(ctx->device, ctx->immediate_pool, 1, &m->pose_async_cmd);
    m->pose_async_cmd = VK_NULL_HANDLE;
    return true;
}

static void scene_destroy(sg_game* game, void* state)
{
    scene_module* m = state;
    if (!m) return;
    for (int i = 0; i < 3; i++) sg_buffer_destroy(sg_game_context(game), &m->camera_readback[i]);
    pose_async_release(sg_game_context(game), m, true);
    sg_buffer_destroy(sg_game_context(game), &m->pose_readback);
    sg_buffer_destroy(sg_game_context(game), &m->pose_async);
    free(m->pose_async_ids);
    sg_scene_destroy(m->scene);
    free(m->preview_parts); free(m->preview_ids); free(m->preview_meshes);
    free(m);
}

static void scene_file_changed(sg_game* game, void* state, const char* path)
{
    (void)game;
    scene_module* m = state;
    sg_scene_file_changed(m->scene, path);
}

static void scene_reset(sg_game* game, void* state, VkCommandBuffer cmd)
{
    scene_module* m = state;
    /* run-time clones go: the game starts over in its document (their bodies too: physics reset before us) */
    uint32_t cap = m->scene->entity_count ? m->scene->entity_count : 1;
    uint32_t* gone = malloc((size_t)cap * sizeof *gone);
    uint32_t n = scene_remove_clones(m->scene, gone, gone ? cap : 0);
    if (n && gone) sg_game_patch_scene_physics(game, gone, n < cap ? n : cap);
    free(gone);
    sg_scene_reset_gpu(m->scene);   /* blocking upload; runs before this frame's cmd is submitted */
    sg_scene_interp_invalidate(m->scene);
}

/* render interpolation: remember where every instance starts the tick (play only; edit mode draws what is there) */
static void scene_pre_tick(sg_game* game, void* state, VkCommandBuffer cmd, uint64_t tick)
{
    scene_module* m = state;
    if (!sg_game_is_editing(game)) sg_scene_interp_save(m->scene, cmd);
}

/* Preview callbacks such as lamp binning and water reflections read Camera.Main before
   scene_frame. Keep that GPU camera coherent with the CPU editor's render matrices. */
static void scene_begin_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    scene_module* m = state;
    sg_scene* s = m->scene;
    s->anim_epoch++;   /* a game frame begins: gameplay may write poses before the next render (scene_render.c) */
    if (!sg_game_is_editing(game) || !m->editor_camera || !s->camera_gpu.buffer) return;
    float view[16], inverse[16], basis[9];
    scene_live_view_matrix(s, m->editor_view, view);
    if (!m4_invert(view, inverse)) return;
    gpu_camera camera = { .position = { inverse[12], inverse[13], inverse[14], 1.0f } };
    for (int col = 0; col < 3; col++) for (int row = 0; row < 3; row++) basis[col * 3 + row] = inverse[col * 4 + row];
    m3_to_quat(basis, camera.rotation);
    camera.params[0] = 2.0f * atanf(1.0f / fmaxf(fabsf(m->editor_proj[5]), 1e-6f)) * (180.0f / 3.14159265f);
    camera.params[1] = 0.03f;
    camera.params[2] = 0.0f;
    /* Leave chart and sun state intact; only position, orientation, FOV and clip range. */
    vkCmdUpdateBuffer(cmd, s->camera_gpu.buffer, 0, 11 * sizeof(float), &camera);
}

static uint32_t scene_bind(sg_game* game, void* state, sg_bind* out, uint32_t max)
{
    scene_module* m = state;
    if (max < 8) return 0;
    return sg_scene_gameplay_binds(m->scene, SCENE_BINDING_BASE, out);
}

static void scene_module_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    scene_module* m = state;
    uint32_t w = 0, h = 0;
    sg_game_render_size(game, &w, &h);
    if (!w || !h || !sg_game_draws(game)) return;   /* sg_game_simulate: the next view render draws the scene */
    bool editing = sg_game_is_editing(game) != 0;
    /* priority: editor camera (edit mode only) > GPU sg_camera (enabled) > scene file camera */
    if (editing && m->editor_camera) sg_scene_set_camera(m->scene, m->editor_view, m->editor_proj);
    else sg_scene_set_camera(m->scene, NULL, NULL);
    uint32_t ov = sg_scene_get_overlays(m->scene);
    ov = editing ? (ov | SG_SCENE_OVERLAY_GRID) : (ov & ~(uint32_t)SG_SCENE_OVERLAY_GRID);
    ov = (editing || m->authoring_overlay) ? (ov | SG_SCENE_OVERLAY_OUTLINE | SG_SCENE_OVERLAY_GIZMOS) : (ov & ~(uint32_t)(SG_SCENE_OVERLAY_OUTLINE | SG_SCENE_OVERLAY_GIZMOS));
    sg_scene_set_overlays(m->scene, ov);
    sg_scene_interp_set_alpha(m->scene, editing ? -1.0f : sg_game_tick_alpha(game));
    sg_game_stats st = { .size = sizeof st };
    sg_game_get_stats(game, &st);
    sg_scene_set_render_scale(m->scene, editing ? 1.0f : sg_game_render_scale(game));
    if (!editing && sg_game_covered(game)) return;      /* (as while its own programs are still being made: nothing of it is drawn, all the rest goes on) */
    sg_result r = sg_scene_render(m->scene, cmd, w, h, (float)st.time);
    if (r) sg_log(sg_game_context(game), SG_LOG_ERROR, "scene render: %s", sg_last_error());
    if (!r && m->camera_requested) {
        uint32_t i = m->camera_next++ % 3;
        sg_context* ctx = sg_game_context(game);
        if (m->camera_readback[i].buffer && (!m->camera_value[i] || sg_timeline_reached(ctx, m->camera_value[i]))) {
            sg_cmd_barrier(cmd);
            VkBufferCopy copy = { 0, 0, sizeof(scene_frame) };
            vkCmdCopyBuffer(cmd, m->scene->frame_ubo.buffer, m->camera_readback[i].buffer, 1, &copy);
            VkMemoryBarrier2 barrier = { .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2, .srcStageMask = VK_PIPELINE_STAGE_2_TRANSFER_BIT, .srcAccessMask = VK_ACCESS_2_TRANSFER_WRITE_BIT, .dstStageMask = VK_PIPELINE_STAGE_2_HOST_BIT, .dstAccessMask = VK_ACCESS_2_HOST_READ_BIT };
            VkDependencyInfo dependency = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &barrier };
            vkCmdPipelineBarrier2(cmd, &dependency);
            m->camera_value[i] = sg_timeline_last_submitted(ctx) + 1;
            m->camera_frame[i] = st.frame;
        }
    }
}

/* GPU events the scene answers: SG_EVENT_CLONE (GPU# GameObject.Clone, sgCloneEntity): a = source entity, b = count,
   c = tag, xyz = position in native metres when w = 1. Between frames (the frame's readbacks), like sgLoadScene. */
sg_result scene_live_clone(sg_game* g, uint32_t source, uint32_t count, uint32_t tag, const float* native_pos, uint32_t* ids);
static void scene_events(sg_game* game, void* state, const sg_event* evs, uint32_t count)
{
    (void)state;
    for (uint32_t i = 0; i < count; i++) {
        if (evs[i].type != SG_EVENT_CLONE) continue;
        uint32_t n = evs[i].b ? evs[i].b : 1;
        if (n > 4096) { sg_log(sg_game_context(game), SG_LOG_WARN, "clone: %u clones of entity %u asked for; at most 4096 per call", n, evs[i].a); n = 4096; }
        uint32_t* ids = malloc((size_t)n * sizeof *ids);
        if (!ids) continue;
        float pos[3] = { evs[i].x, evs[i].y, evs[i].z };
        sg_result r = scene_live_clone(game, evs[i].a, n, evs[i].c, evs[i].w == 1.0f ? pos : NULL, ids);
        if (r) sg_log(sg_game_context(game), SG_LOG_WARN, "clone of entity %u: %s", evs[i].a, sg_last_error());
        free(ids);
    }
}

/* ------------------------------------------------------------------ rollback (module.h rollback_*, src/net/rollback_module.c)
 * The entities' instance records (transforms components write and read: a re-simulated tick must see the positions of
 * its own tick, not the newest frame's) and the GPU spawn pool's allocator. Saved, not hashed (the components' and the
 * bodies' state is what the hash compares). */
static uint32_t scene_rollback_size(sg_game* game, void* state, uint32_t* hashed)
{
    scene_module* m = state;
    (void)game;
    if (hashed) *hashed = 0;
    if (!m || !m->scene || getenv("SGPU_RB_NOSCENE")) return 0;
    sg_scene_gpu g;
    sg_scene_get_gpu(m->scene, &g);
    VkDeviceSize n = 0;
    if (g.instances && g.instances->buffer) n += (g.instances->size + 15) & ~(VkDeviceSize)15;
    if (g.alloc && g.alloc->buffer && !getenv("SGPU_RB_SCENE_NOALLOC")) n += (g.alloc->size + 15) & ~(VkDeviceSize)15;
    return n > UINT32_MAX ? 0 : (uint32_t)n;
}

static void scene_rollback_copy(scene_module* m, VkCommandBuffer cmd, sg_buffer* buf, VkDeviceSize offset, uint32_t size, bool save)
{
    sg_scene_gpu g;
    sg_scene_get_gpu(m->scene, &g);
    sg_buffer* parts[2] = { g.instances, getenv("SGPU_RB_SCENE_NOALLOC") ? NULL : g.alloc };
    VkDeviceSize o = offset, end = offset + size;
    for (int i = 0; i < 2; i++) {
        sg_buffer* b = parts[i];
        if (!b || !b->buffer) continue;
        if (o + b->size > end) break;
        VkBufferCopy c = save ? (VkBufferCopy){ 0, o, b->size } : (VkBufferCopy){ o, 0, b->size };
        if (save) vkCmdCopyBuffer(cmd, b->buffer, buf->buffer, 1, &c); else vkCmdCopyBuffer(cmd, buf->buffer, b->buffer, 1, &c);
        o += (b->size + 15) & ~(VkDeviceSize)15;
    }
    sg_cmd_barrier(cmd);
}

static void scene_rollback_save(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* dst, VkDeviceSize offset, uint32_t size)
{
    (void)game;
    scene_module* m = state;
    if (m && m->scene) scene_rollback_copy(m, cmd, dst, offset, size, true);
}

static void scene_rollback_load(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* src, VkDeviceSize offset, uint32_t size)
{
    (void)game;
    scene_module* m = state;
    if (m && m->scene) scene_rollback_copy(m, cmd, src, offset, size, false);
}

static const sg_module scene_module_desc = {
    .name = "scene", .order = 20,
    .glsl = scene_glsl, .glsl_dir = scene_glsl_dir, .layout = scene_layout,
    .create = scene_create, .destroy = scene_destroy, .reset = scene_reset, .begin_frame = scene_begin_frame, .pre_tick = scene_pre_tick, .bind = scene_bind, .frame = scene_module_frame,
    .file_changed = scene_file_changed, .events = scene_events,
    .rollback_size = scene_rollback_size, .rollback_save = scene_rollback_save, .rollback_load = scene_rollback_load,
};
SG_MODULE_REGISTER(scene_module_desc)

/* ------------------------------------------------------------------ channels (called by frame.c, NEEDS-CORE) */

sg_image* sg_scene_module_channel(sg_game* game, int which)
{
    scene_module* m = sg_game_module_state(game, "scene");
    const sg_scene_targets* t = m ? sg_scene_get_targets(m->scene) : NULL;
    if (!t) return NULL;
    return which == 0 ? t->color : t->linear_depth;
}

/* the scene's progressive load (sg_scene_loading_poll): 1 while its pipelines are being created (done / total) */
int sg_scene_module_loading(sg_game* game, uint32_t* done, uint32_t* total)
{
    scene_module* m = sg_game_module_state(game, "scene");
    if (done) *done = 0;
    if (total) *total = 0;
    return m && sg_scene_loading_poll(m->scene, done, total) == 0 ? 1 : 0;
}

sg_scene* sg_scene_module_get(sg_game* game)
{
    scene_module* m = sg_game_module_state(game, "scene");
    return m ? m->scene : NULL;
}

/* ------------------------------------------------------------------ public API hooks (sgpu.h) */

static void hook_set_editor_camera(sg_game* game, const float* view16, const float* proj16)
{
    scene_module* m = sg_game_module_state(game, "scene");
    if (!m) return;
    m->editor_camera = view16 && proj16;
    if (m->editor_camera) { memcpy(m->editor_view, view16, 64); memcpy(m->editor_proj, proj16, 64); }
}

/* x, y: view pixels, top-left origin (window convention); scaled when the scene renders at another size */
static sg_result hook_pick(sg_game* game, sg_view* view, uint32_t x, uint32_t y, uint32_t* entity_id)
{
    scene_module* m = sg_game_module_state(game, "scene");
    if (!entity_id) return sg_fail(SG_ERROR_INVALID_ARG, "null entity_id");
    *entity_id = 0;
    if (!m) return SG_OK;
    const sg_scene_targets* t = sg_scene_get_targets(m->scene);
    if (!t) return SG_OK;
    uint32_t vw = 0, vh = 0;
    if (view) sg_view_size(view, &vw, &vh);
    if (vw && vh && (vw != t->width || vh != t->height)) {
        x = (uint32_t)((uint64_t)x * t->width / vw);
        y = (uint32_t)((uint64_t)y * t->height / vh);
    }
    return sg_scene_pick(m->scene, x, y, entity_id);
}

static sg_result hook_set_scene_json(sg_game* game, const char* json)
{
    scene_module* m = sg_game_module_state(game, "scene");
    if (!m) return sg_fail(SG_ERROR, "project has no \"sgpu\":{\"scene\":...}");
    return sg_scene_load_json(m->scene, json, m->base_dir);
}

static sg_result hook_get_scene_json(sg_game* game, char** out_json)
{
    scene_module* m = sg_game_module_state(game, "scene");
    if (!out_json) return sg_fail(SG_ERROR_INVALID_ARG, "null out_json");
    *out_json = NULL;
    if (!m) return sg_fail(SG_ERROR, "project has no \"sgpu\":{\"scene\":...}");
    *out_json = sg_scene_to_json(m->scene);   /* malloc'd: sg_free() works */
    return *out_json ? SG_OK : sg_fail(SG_ERROR, "scene serialization failed");
}

static const sg_api_hooks scene_hooks = {
    .set_editor_camera = hook_set_editor_camera,
    .pick = hook_pick,
    .set_scene_json = hook_set_scene_json,
    .get_scene_json = hook_get_scene_json,
};
__attribute__((constructor)) static void scene_hooks_register(void) { sg_api_hooks_register(&scene_hooks); }

SG_API void sg_game_set_authoring_overlay(sg_game* game, int32_t enabled)
{
    scene_module* m = game ? sg_game_module_state(game, "scene") : NULL;
    if (m) m->authoring_overlay = enabled != 0;
}

SG_API sg_result sg_game_get_entity_poses(sg_game* game, const uint32_t* ids, uint32_t count, sg_entity_pose* poses)
{
    if (!game || (count && (!ids || !poses)) || count > (1u << 20)) return sg_fail(SG_ERROR_INVALID_ARG, "entity_poses: invalid arguments");
    if (!count) return SG_OK;
    uint32_t stride = poses[0].size;
    if (stride < sizeof(uint32_t)) return sg_fail(SG_ERROR_INVALID_ARG, "entity_poses: invalid output size");
    scene_module* m = sg_game_module_state(game, "scene");
    if (!m) return sg_fail(SG_ERROR_INVALID_ARG, "entity_poses: no scene");
    sg_scene* s = m->scene;
    VkDeviceSize bytes = (VkDeviceSize)count * sizeof(gpu_instance);
    if (m->pose_readback.size < bytes) {
        sg_buffer_destroy(s->ctx, &m->pose_readback);
        sg_result r = sg_buffer_create(s->ctx, bytes, 0, SG_MEM_READBACK, &m->pose_readback);
        if (r != SG_OK) return r;
    }
    VkBufferCopy* copies = malloc((size_t)count * sizeof *copies);
    if (!copies) return sg_fail(SG_ERROR, "entity_poses: out of memory");
    uint32_t copy_count = 0;
    for (uint32_t i = 0; i < count; i++) {
        const sg_scene_entity* entity = sg_scene_find_entity(s, ids[i]);
        if (entity) copies[copy_count++] = (VkBufferCopy){ (VkDeviceSize)entity->slot * sizeof(gpu_instance), (VkDeviceSize)i * sizeof(gpu_instance), sizeof(gpu_instance) };
    }
    sg_result result = SG_OK;
    if (copy_count) {
        VkCommandBuffer cmd;
        result = sg_immediate_begin(s->ctx, &cmd);
        if (result == SG_OK) {
            if (s->inst_dirty.lo < s->inst_dirty.hi) result = sg_scene_flush(s, cmd);
            sg_cmd_barrier(cmd);
            if (result == SG_OK) vkCmdCopyBuffer(cmd, s->instances.buffer, m->pose_readback.buffer, copy_count, copies);
            sg_result ended = sg_immediate_end(s->ctx, cmd);
            if (result == SG_OK) result = ended;
        }
    }
    free(copies);
    if (result != SG_OK) return result;
    for (uint32_t i = 0; i < count; i++) {
        sg_entity_pose out = { .size = stride, .id = ids[i] };
        const sg_scene_entity* entity = sg_scene_find_entity(s, ids[i]);
        const gpu_instance* instance = (const gpu_instance*)m->pose_readback.mapped + i;
        if (entity && instance->entity_id == ids[i]) {
            out.valid = 1;
            memcpy(out.position, instance->position, sizeof out.position);
            memcpy(out.rotation, instance->rotation, sizeof out.rotation);
            memcpy(out.scale, instance->scale, sizeof out.scale);
        }
        memcpy((char*)poses + (size_t)i * stride, &out, stride < sizeof out ? stride : sizeof out);
    }
    return SG_OK;
}

SG_API sg_result sg_game_set_selected(sg_game* game, const uint32_t* ids, uint32_t count)
{
    if (!game || (count && !ids)) return sg_fail(SG_ERROR_INVALID_ARG, "set_selected: invalid arguments");
    scene_module* m = sg_game_module_state(game, "scene");
    if (!m) return sg_fail(SG_ERROR_INVALID_ARG, "set_selected: no scene");
    sg_scene_set_selection(m->scene, ids, count);
    return SG_OK;
}

SG_API sg_result sg_game_get_entity_bounds(sg_game* game, const uint32_t* ids, uint32_t count, sg_entity_bounds* bounds)
{
    if (!game || (count && (!ids || !bounds)) || count > (1u << 20)) return sg_fail(SG_ERROR_INVALID_ARG, "entity_bounds: invalid arguments");
    if (!count) return SG_OK;
    uint32_t stride = bounds[0].size;
    if (stride < sizeof(uint32_t)) return sg_fail(SG_ERROR_INVALID_ARG, "entity_bounds: invalid output size");
    scene_module* m = sg_game_module_state(game, "scene");
    if (!m) return sg_fail(SG_ERROR_INVALID_ARG, "entity_bounds: no scene");
    for (uint32_t i = 0; i < count; i++) {
        sg_entity_bounds out = { .size = stride, .id = ids[i] };
        const sg_scene_entity* entity = sg_scene_find_entity(m->scene, ids[i]);
        sg_scene_mesh_data md;
        if (entity && entity->mesh != UINT32_MAX && sg_scene_mesh_get(m->scene, entity->mesh, &md) == SG_OK) {
            memcpy(out.min, md.aabb_min, sizeof out.min);
            memcpy(out.max, md.aabb_max, sizeof out.max);
            out.valid = out.max[0] >= out.min[0] && out.max[1] >= out.min[1] && out.max[2] >= out.min[2] &&
                        (out.max[0] > out.min[0] || out.max[1] > out.min[1] || out.max[2] > out.min[2]);
        }
        memcpy((char*)bounds + (size_t)i * stride, &out, stride < sizeof out ? stride : sizeof out);
    }
    return SG_OK;
}

SG_API sg_result sg_game_request_entity_poses(sg_game* game, const uint32_t* ids, uint32_t count)
{
    if (!game || !ids || !count || count > (1u << 20)) return sg_fail(SG_ERROR_INVALID_ARG, "request_entity_poses: invalid arguments");
    scene_module* m = sg_game_module_state(game, "scene");
    if (!m) return sg_fail(SG_ERROR_INVALID_ARG, "request_entity_poses: no scene");
    sg_scene* s = m->scene;
    if (!pose_async_release(s->ctx, m, false)) return 1;   /* the earlier request is still on the GPU */
    VkDeviceSize bytes = (VkDeviceSize)count * sizeof(gpu_instance);
    if (m->pose_async.size < bytes) {
        sg_buffer_destroy(s->ctx, &m->pose_async);
        sg_result r = sg_buffer_create(s->ctx, bytes, 0, SG_MEM_READBACK, &m->pose_async);
        if (r != SG_OK) return r;
    }
    if (m->pose_async_cap < count) {
        uint32_t* grown = realloc(m->pose_async_ids, (size_t)count * sizeof *grown);
        if (!grown) return sg_fail(SG_ERROR, "request_entity_poses: out of memory");
        m->pose_async_ids = grown;
        m->pose_async_cap = count;
    }
    VkBufferCopy* copies = malloc((size_t)count * sizeof *copies);
    if (!copies) return sg_fail(SG_ERROR, "request_entity_poses: out of memory");
    uint32_t copy_count = 0;
    gpu_instance* rows = m->pose_async.mapped;
    for (uint32_t i = 0; i < count; i++) {
        const sg_scene_entity* entity = sg_scene_find_entity(s, ids[i]);
        m->pose_async_ids[i] = ids[i];
        rows[i].entity_id = 0;   /* an id that is not copied must not match what an earlier request left here */
        if (entity) copies[copy_count++] = (VkBufferCopy){ (VkDeviceSize)entity->slot * sizeof(gpu_instance), (VkDeviceSize)i * sizeof(gpu_instance), sizeof(gpu_instance) };
    }
    m->pose_async_count = count;
    m->pose_async_value = 0;
    sg_result result = SG_OK;
    if (copy_count) {
        VkCommandBufferAllocateInfo ai = {
            .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, .commandPool = s->ctx->immediate_pool,
            .level = VK_COMMAND_BUFFER_LEVEL_PRIMARY, .commandBufferCount = 1,
        };
        VkCommandBufferBeginInfo bi = { .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, .flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT };
        VkCommandBuffer cmd = VK_NULL_HANDLE;
        if (vkAllocateCommandBuffers(s->ctx->device, &ai, &cmd) != VK_SUCCESS || vkBeginCommandBuffer(cmd, &bi) != VK_SUCCESS) {
            if (cmd) vkFreeCommandBuffers(s->ctx->device, s->ctx->immediate_pool, 1, &cmd);
            free(copies);
            m->pose_async_count = 0;
            return sg_fail(SG_ERROR, "request_entity_poses: no command buffer");
        }
        sg_cmd_sets_begin(s->ctx, cmd);
        if (s->inst_dirty.lo < s->inst_dirty.hi) result = sg_scene_flush(s, cmd);
        sg_cmd_barrier(cmd);
        vkCmdCopyBuffer(cmd, s->instances.buffer, m->pose_async.buffer, copy_count, copies);
        if (vkEndCommandBuffer(cmd) != VK_SUCCESS && result == SG_OK) result = sg_fail(SG_ERROR, "request_entity_poses: vkEndCommandBuffer failed");
        if (result == SG_OK) result = sg_submit(s->ctx, cmd, VK_NULL_HANDLE, 0, VK_NULL_HANDLE, &m->pose_async_value);
        if (result == SG_OK) m->pose_async_cmd = cmd;
        else {
            sg_cmd_sets_free(s->ctx, cmd);
            vkFreeCommandBuffers(s->ctx->device, s->ctx->immediate_pool, 1, &cmd);
            m->pose_async_count = 0;
        }
    }
    free(copies);
    return result;
}

SG_API sg_result sg_game_poll_entity_poses(sg_game* game, sg_entity_pose* poses, uint32_t max, uint32_t* count)
{
    if (!game || !count || (max && !poses)) return sg_fail(SG_ERROR_INVALID_ARG, "poll_entity_poses: invalid arguments");
    *count = 0;
    scene_module* m = sg_game_module_state(game, "scene");
    if (!m) return sg_fail(SG_ERROR_INVALID_ARG, "poll_entity_poses: no scene");
    if (!m->pose_async_count) return 1;   /* nothing asked for (or already taken) */
    if (!pose_async_release(m->scene->ctx, m, false)) return 1;
    uint32_t stride = max ? poses[0].size : 0;
    if (max && stride < sizeof(uint32_t)) return sg_fail(SG_ERROR_INVALID_ARG, "poll_entity_poses: invalid output size");
    uint32_t n = m->pose_async_count < max ? m->pose_async_count : max;
    const gpu_instance* rows = m->pose_async.mapped;
    for (uint32_t i = 0; i < n; i++) {
        sg_entity_pose out = { .size = stride, .id = m->pose_async_ids[i] };
        if (out.id && rows[i].entity_id == out.id) {
            out.valid = 1;
            memcpy(out.position, rows[i].position, sizeof out.position);
            memcpy(out.rotation, rows[i].rotation, sizeof out.rotation);
            memcpy(out.scale, rows[i].scale, sizeof out.scale);
        }
        memcpy((char*)poses + (size_t)i * stride, &out, stride < sizeof out ? stride : sizeof out);
    }
    *count = n;
    m->pose_async_count = 0;
    return SG_OK;
}

static void clear_asset_preview(scene_module* m)
{
    scene_live_remove_entities(m->scene, m->preview_ids, m->preview_count);
    for (uint32_t i = 0; i < m->preview_count; i++) scene_mesh_release(m->scene, m->preview_meshes[i]);
    free(m->preview_parts); m->preview_parts = NULL;
    free(m->preview_ids); m->preview_ids = NULL;
    free(m->preview_meshes); m->preview_meshes = NULL;
    m->preview_count = 0;
}

SG_API sg_result sg_game_set_asset_preview(sg_game* game, const char* parts_json,
    const float position[3], const float rotation[4], const float scale[3], int32_t valid)
{
    scene_module* m = game ? sg_game_module_state(game, "scene") : NULL;
    if (!m) return sg_fail(SG_ERROR_INVALID_ARG, "asset_preview: no scene");
    if (!parts_json || !parts_json[0]) { clear_asset_preview(m); return SG_OK; }
    if (!position || !rotation || !scale) return sg_fail(SG_ERROR_INVALID_ARG, "asset_preview: null pose");
    if (!m->preview_parts || strcmp(parts_json, m->preview_parts)) {
        clear_asset_preview(m);
        cJSON* parts = cJSON_Parse(parts_json);
        int count = cJSON_GetArraySize(parts);
        if (!cJSON_IsArray(parts) || count < 1 || count > 256) {
            cJSON_Delete(parts); return sg_fail(SG_ERROR_INVALID_ARG, "asset_preview: invalid parts");
        }
        m->preview_ids = calloc((size_t)count, sizeof(uint32_t));
        m->preview_meshes = calloc((size_t)count, sizeof(uint32_t));
        m->preview_parts = malloc(strlen(parts_json) + 1);
        if (!m->preview_ids || !m->preview_meshes || !m->preview_parts) {
            cJSON_Delete(parts); clear_asset_preview(m); return sg_fail(SG_ERROR, "asset_preview: out of memory");
        }
        strcpy(m->preview_parts, parts_json);
        uint32_t next_id = UINT32_MAX - 1;
        sg_result result = SG_OK;
        for (int i = 0; i < count; i++) {
            const cJSON* path = cJSON_GetObjectItemCaseSensitive(cJSON_GetArrayItem(parts, i), "glb");
            if (!cJSON_IsString(path) || !path->valuestring[0]) { result = sg_fail(SG_ERROR_INVALID_ARG, "asset_preview: part missing glb"); break; }
            char key[64]; snprintf(key, sizeof key, "live:editor_asset_preview_%d", i);
            int32_t mesh = scene_mesh_add(m->scene, key, false);
            if (mesh < 0) { result = sg_fail(SG_ERROR, "asset_preview: out of memory"); break; }
            while (next_id && scene_entity_get(m->scene, next_id)) --next_id;
            m->preview_ids[i] = next_id--;
            m->preview_meshes[i] = (uint32_t)mesh;
            m->preview_count++;
            cJSON* descriptor = cJSON_CreateObject();
            cJSON_AddStringToObject(descriptor, "gltf", path->valuestring);
            result = scene_mesh_build(m->scene, descriptor, &m->scene->meshes[mesh]);
            cJSON_Delete(descriptor);
            if (result != SG_OK) break;
            result = scene_mesh_upload(m->scene, (uint32_t)mesh);
            if (result != SG_OK) break;
        }
        cJSON_Delete(parts);
        if (result != SG_OK) { clear_asset_preview(m); return result; }
    }
    sg_material_desc material = { 0 }; material.size = sizeof material;
    material.color[0] = valid ? .24f : 1.f; material.color[1] = valid ? .94f : .12f;
    material.color[2] = valid ? .68f : .18f; material.color[3] = .48f;
    material.roughness = .8f; material.texture = -1;
    material.flags = SG_MATERIAL_TRANSLUCENT | SG_MATERIAL_TWO_SIDED;
    sg_result result = scene_live_upsert_material(m->scene, "editor_asset_preview", &material, &m->preview_material);
    if (result != SG_OK) return result;
    for (uint32_t i = 0; i < m->preview_count; i++) {
        sg_entity_desc entity = { 0 }; entity.size = sizeof entity;
        entity.id = m->preview_ids[i]; entity.mesh = m->preview_meshes[i];
        entity.material_override = m->preview_material; entity.flags = SG_ENTITY_VISIBLE;
        memcpy(entity.position, position, sizeof entity.position);
        memcpy(entity.rotation, rotation, sizeof entity.rotation);
        memcpy(entity.scale, scale, sizeof entity.scale);
        result = scene_live_set_entities(m->scene, &entity, 1);
        if (result != SG_OK) return result;
    }
    return SG_OK;
}

SG_API sg_result sg_game_get_render_camera(sg_game* game, sg_render_camera* out)
{
    if (!game || !out) return sg_fail(SG_ERROR_INVALID_ARG, "get_render_camera: null argument");
    uint32_t size = out->size, bytes = sg_abi_out_bytes(out, sizeof *out, "get_render_camera");
    if (!bytes) return SG_ERROR_INVALID_ARG;
    scene_module* m = sg_game_module_state(game, "scene");
    if (!m) return sg_fail(SG_ERROR_INVALID_ARG, "get_render_camera: no scene");
    sg_context* ctx = sg_game_context(game);
    if (!m->camera_requested) {
        for (int i = 0; i < 3; i++) if (!m->camera_readback[i].buffer) {
            sg_result r = sg_buffer_create(ctx, sizeof(scene_frame), 0, SG_MEM_READBACK, &m->camera_readback[i]);
            if (r != SG_OK) return r;
        }
        m->camera_requested = true;
    }
    uint64_t newest = 0; int chosen = -1;
    for (int i = 0; i < 3; i++) if (m->camera_value[i] > newest && sg_timeline_reached(ctx, m->camera_value[i])) { newest = m->camera_value[i]; chosen = i; }
    if (chosen >= 0) {
        const scene_frame* frame = m->camera_readback[chosen].mapped;
        m->last_camera.valid = 1; m->last_camera.frame = m->camera_frame[chosen];
        memcpy(m->last_camera.view, frame->view, sizeof frame->view);
        memcpy(m->last_camera.projection, frame->proj, sizeof frame->proj);
        memcpy(m->last_camera.position, frame->camera_pos, 12);
        m->last_camera.field_of_view = 2 * atanf(1 / fmaxf(fabsf(frame->proj[5]), 1e-6f)) * (180 / 3.14159265f);
    }
    m->last_camera.size = size;
    memcpy(out, &m->last_camera, bytes);
    return SG_OK;
}
