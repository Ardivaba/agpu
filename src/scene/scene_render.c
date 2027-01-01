/* scene_render.c — pipelines, per-view render targets, frame recording (flush → GPU camera → cull → shadow →
   sky + opaque → translucent + overlays → composite), picking, stats, target readback. */
#include "scene_internal.h"
#include "../game/module.h"
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>   /* Sleep (mac/compat on macOS / Android / iOS, web/compat on the web) */

#include <stdio.h>
#include <stdlib.h>
#include <stddef.h>

#include "scene_shaders.gen.h"

/* engine-internal bindings (shaders/scene/scene_common.glsl) */
enum {
    B_FRAME = 0, B_INSTANCES = 1, B_MESHES = 2, B_MATERIALS = 3, B_LIGHTS = 4, B_VERTICES = 5, B_TEXTURES = 6,
    B_SHADOW = 7, B_LINES = 8, B_DRAWS = 9, B_COUNTS = 10, B_HDR = 11, B_DEPTH = 12, B_IDS = 13, B_OUT_LDR = 14, B_OUT_LIN = 15,
    B_CAMERA = 16, B_SUBMESHES = 17, B_DRAWINFO = 18, B_GIZMOS = 19, B_OVERLAY = 20,
    B_SKINS = 21, B_SKINVERTS = 22, B_SKINMATS = 23, B_JOINTS = 24, B_POSE = 25, B_ANIM = 26, B_SKELETONS = 27,
    B_JOINTINFO = 28, B_CLIPS = 29, B_FRAMES = 30, B_PREV = 31, B_FONT = 32, B_BLOOM = 33, B_EXPOSURE = 34,
    B_VELOCITY = 35, B_PREVHDR = 36, B_TAA = 37, B_NORMALTEX = 38, B_ORMTEX = 39,
};

#define FMT_HDR   VK_FORMAT_R16G16B16A16_SFLOAT
#define FMT_ID    VK_FORMAT_R32G32_UINT   /* (entity id, flags: bit 0 selected) */
#define FMT_DEPTH VK_FORMAT_D32_SFLOAT
#define FMT_LDR   VK_FORMAT_R8G8B8A8_UNORM
#define FMT_LIN   VK_FORMAT_R32_SFLOAT
#define FMT_GALBEDO SG_SCENE_FORMAT_ALBEDO
#define FMT_GVEL    SG_SCENE_FORMAT_VELOCITY

#define LIST_OPAQUE 0u
#define LIST_TWO_SIDED 1u
#define LIST_TRANSLUCENT 2u
#define LIST_SHADOW 3u
#define DRAW_STRIDE 20u

#define SPV(name) (sg_spirv){ (uint32_t*)scene_spv_##name, sizeof scene_spv_##name }
#define SB SG_BIND_STORAGE_BUFFER
#define UB SG_BIND_UNIFORM_BUFFER
#define SI SG_BIND_SAMPLED_IMAGE
#define ST SG_BIND_STORAGE_IMAGE

/* ------------------------------------------------------------------ pipelines */

/* the opaque pass's colour attachments: hdr + ids, and in G-buffer mode normal, albedo, velocity */
static uint32_t opaque_formats(sg_scene* s, bool gbuffer, VkFormat* f)
{
    f[0] = FMT_HDR; f[1] = FMT_ID;
    if (!gbuffer) return 2;
    f[2] = s->gnormal_format; f[3] = FMT_GALBEDO; f[4] = FMT_GVEL;
    return 5;
}

/* the TLAS instance writer (scene_ray.c), only on devices with ray queries */
sg_result scene_ray_init_pipeline(sg_scene* s)
{
    if (!sg_ray_query_supported(s->ctx)) return SG_OK;
    sg_spirv cs = SPV(rt_instances_comp);
    sg_binding_layout b[] = { { 0, SB }, { 1, SB }, { 2, SB }, { 3, SB }, { 4, SB }, { 5, SB }, { 6, SB }, { 7, SB } };
    sg_binding_layout b9[] = { { 0, SB }, { 1, SB }, { 2, SB }, { 3, SB }, { 4, SB }, { 5, SB }, { 6, SB }, { 7, SB }, { 8, SB } };
    (void)b;
    return sg_compute_pipeline_create(s->ctx, &cs, "main", b9, 9, 32, &s->ray_pipe);
}

bool scene_gbuffer_mode(sg_scene* s) { return s->gbuffer_env >= 0 ? s->gbuffer_env != 0 : s->gbuffer_requested; }
void sg_scene_set_gbuffer(sg_scene* s, bool on) { if (s) s->gbuffer_requested = on; }
_Static_assert(sizeof(scene_frame) % 16 == 0, "the frame user words start right after the std140 frame constants");
uint32_t sg_scene_frame_user_offset(void) { return (uint32_t)sizeof(scene_frame); }
void sg_scene_set_frame_user(sg_scene* s, sg_buffer* source) { if (s) s->frame_user = source; }
bool sg_scene_gbuffer(sg_scene* s) { return s && scene_gbuffer_mode(s); }
uint32_t sg_scene_opaque_formats(sg_scene* s, VkFormat out[SG_MAX_COLOR_ATTACHMENTS])
{
    if (!s) { out[0] = FMT_HDR; out[1] = FMT_ID; return 2; }
    return opaque_formats(s, scene_gbuffer_mode(s), out);
}

/* The pipelines that draw into the opaque pass (their attachment set follows the G-buffer mode): forward, two-sided
   forward, sky, the direct views' sky. The G-buffer variants also write normal / albedo / velocity. */
static sg_result create_opaque_pipelines(sg_scene* s, bool gbuffer)
{
    sg_context* ctx = s->ctx;
    sg_result r;
    sg_binding_layout fwd[] = { { B_FRAME, UB }, { B_INSTANCES, SB }, { B_MATERIALS, SB }, { B_LIGHTS, SB }, { B_VERTICES, SB },
                                { B_TEXTURES, SI }, { B_SHADOW, SI }, { B_DRAWINFO, SB }, { B_SKINS, SB }, { B_SKINVERTS, SB }, { B_SKINMATS, SB },
                                { B_NORMALTEX, SI }, { B_ORMTEX, SI } };
    {
        sg_spirv vs = gbuffer ? SPV(forward_gbuffer_vert) : SPV(forward_vert), fs = gbuffer ? SPV(forward_gbuffer_frag) : SPV(forward_frag);
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = fwd, .binding_count = 13, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST,
            /* the core pipeline uses frontFace = CCW with an unflipped viewport and y-up clip space, so CCW
               triangles of a y-up projection rasterize as "clockwise": culling FRONT removes our back faces */
            .cull = VK_CULL_MODE_FRONT_BIT,
            .depth_test = true, .depth_write = true,
        };
        d.color_count = opaque_formats(s, gbuffer, d.color_formats);
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->forward))) return r;
        d.cull = VK_CULL_MODE_NONE;
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->forward_2s))) return r;
    }
    {
        sg_spirv vs = SPV(fullscreen_vert), fs = gbuffer ? SPV(sky_gbuffer_frag) : SPV(sky_frag);
        sg_binding_layout b[] = { { B_FRAME, UB }, { B_TEXTURES, SI } };
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = b, .binding_count = 2, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
        };
        d.color_count = opaque_formats(s, gbuffer, d.color_formats);
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->sky))) return r;
        d.depth_test = true;   /* direct views: only where the mask depth lets it (sky at z = 0 >= 0) */
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->sky_view))) return r;
    }
    s->gbuffer_built = gbuffer;
    return SG_OK;
}

/* The G-buffer mode changed (a module asked for it, hot reload): the opaque-pass pipelines again (rare: waits idle).
   Target sets follow in ensure_targets. */
static sg_result ensure_opaque_mode(sg_scene* s)
{
    bool want = scene_gbuffer_mode(s);
    if (want == s->gbuffer_built && s->forward.pipeline) return SG_OK;
    vkDeviceWaitIdle(s->ctx->device);
    sg_pipeline* pipes[] = { &s->forward, &s->forward_2s, &s->sky, &s->sky_view, &s->vg_debug, &s->vg_debug_two_sided, &s->vg_debug_blend };
    for (size_t i = 0; i < sizeof pipes / sizeof pipes[0]; i++) sg_pipeline_destroy(s->ctx, pipes[i]);
    s->vg_debug_failed = 0;
    sg_log(s->ctx, SG_LOG_INFO, "scene: G-buffer %s", want ? "on" : "off");
    return create_opaque_pipelines(s, want);
}

static sg_result create_pipelines(sg_scene* s)
{
    sg_context* ctx = s->ctx;
    sg_result r;
    {
        sg_spirv cs = SPV(anim_comp);
        sg_binding_layout b[] = { { B_SKINS, SB }, { B_ANIM, SB }, { B_CLIPS, SB }, { B_FRAMES, SB }, { B_POSE, SB } };
        if ((r = sg_compute_pipeline_create(ctx, &cs, "main", b, 5, 16, &s->anim_pipe))) return r;
    }
    {
        sg_spirv cs = SPV(pose_comp);
        sg_binding_layout b[] = { { B_SKINS, SB }, { B_SKELETONS, SB }, { B_JOINTINFO, SB }, { B_POSE, SB }, { B_JOINTS, SB }, { B_SKINMATS, SB } };
        if ((r = sg_compute_pipeline_create(ctx, &cs, "main", b, 6, 16, &s->pose_pipe))) return r;
    }
    {
        sg_spirv cs = SPV(camera_comp);
        sg_binding_layout b[] = { { B_FRAME, SB }, { B_CAMERA, SB } };
        if ((r = sg_compute_pipeline_create(ctx, &cs, "main", b, 2, 16, &s->camera_pipe))) return r;
    }
    {
        sg_spirv cs = SPV(interp_comp);
        sg_binding_layout b[] = { { B_INSTANCES, SB }, { B_PREV, SB } };
        if ((r = sg_compute_pipeline_create(ctx, &cs, "main", b, 2, 16, &s->interp_pipe))) return r;
    }
    {
        sg_spirv cs = SPV(cull_comp);
        sg_binding_layout b[] = { { B_FRAME, UB }, { B_INSTANCES, SB }, { B_MESHES, SB }, { B_MATERIALS, SB },
                                  { B_SUBMESHES, SB }, { B_DRAWS, SB }, { B_COUNTS, SB }, { B_DRAWINFO, SB }, { B_CAMERA, SB } };
        if ((r = sg_compute_pipeline_create(ctx, &cs, "main", b, 9, 64, &s->cull))) return r;
    }
    {
        sg_spirv cs = SPV(composite_comp);
        sg_binding_layout b[] = { { B_FRAME, UB }, { B_HDR, SI }, { B_DEPTH, SI }, { B_IDS, SI }, { B_OUT_LDR, ST }, { B_OUT_LIN, ST }, { B_BLOOM, SI },
                                  { B_EXPOSURE, SB } };
        if ((r = sg_compute_pipeline_create(ctx, &cs, "main", b, 8, 16, &s->composite))) return r;
    }
    {
        sg_spirv cs = SPV(taa_comp);
        sg_binding_layout b[] = { { B_FRAME, UB }, { B_HDR, SI }, { B_DEPTH, SI }, { B_VELOCITY, SI }, { B_PREVHDR, SI }, { B_TAA, ST } };
        if ((r = sg_compute_pipeline_create(ctx, &cs, "main", b, 6, 16, &s->taa_pipe))) return r;
    }
    {
        sg_spirv cs = SPV(exposure_histogram_comp);
        sg_binding_layout b[] = { { B_FRAME, UB }, { B_HDR, SI }, { B_EXPOSURE, SB } };
        if ((r = sg_compute_pipeline_create(ctx, &cs, "main", b, 3, 16, &s->exposure_hist_pipe))) return r;
    }
    {
        sg_spirv cs = SPV(exposure_adapt_comp);
        sg_binding_layout b[] = { { B_EXPOSURE, SB } };
        if ((r = sg_compute_pipeline_create(ctx, &cs, "main", b, 1, 44, &s->exposure_adapt_pipe))) return r;
    }
    sg_binding_layout fwd[] = { { B_FRAME, UB }, { B_INSTANCES, SB }, { B_MATERIALS, SB }, { B_LIGHTS, SB }, { B_VERTICES, SB },
                                { B_TEXTURES, SI }, { B_SHADOW, SI }, { B_DRAWINFO, SB }, { B_SKINS, SB }, { B_SKINVERTS, SB }, { B_SKINMATS, SB },
                                { B_NORMALTEX, SI }, { B_ORMTEX, SI } };
    if ((r = create_opaque_pipelines(s, scene_gbuffer_mode(s)))) return r;
    {
        sg_spirv vs = SPV(forward_vert), fs = SPV(scene_vg_depth_frag);
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = fwd, .binding_count = 13,
            .color_count = 0, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_FRONT_BIT,
            .depth_test = true, .depth_write = true,
        };
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->vg_depth))) return r;
        d.cull = VK_CULL_MODE_NONE;
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->vg_depth_two_sided))) return r;
    }
    {
        sg_spirv vs = SPV(fullscreen_vert), fs = SPV(scene_vg_unseed_frag);
        sg_graphics_desc d = { .vs = &vs, .fs = &fs, .color_count = 0, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
            .depth_test = true, .depth_write = true, .depth_always = true };
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->vg_unseed))) return r;
    }
    {
        sg_spirv vs = SPV(forward_vert), fs = SPV(forward_blend_frag);
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = fwd, .binding_count = 13,
            .color_formats = { FMT_HDR }, .color_count = 1, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
            .depth_test = true, .depth_write = false, .blend_alpha = true, .blend_premultiplied = true,   /* additive = alpha 0 */
        };
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->forward_blend))) return r;
    }
    {
        sg_spirv vs = SPV(shadow_vert), fs = SPV(shadow_frag);
        sg_binding_layout b[] = { { B_FRAME, UB }, { B_INSTANCES, SB }, { B_VERTICES, SB }, { B_DRAWINFO, SB }, { B_SKINS, SB }, { B_SKINVERTS, SB }, { B_SKINMATS, SB } };
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = b, .binding_count = 7,
            .color_count = 0, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
            .depth_test = true, .depth_write = true,
        };
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->shadow_pipe))) return r;
    }
    {
        sg_spirv vs = SPV(fullscreen_vert), fs = SPV(viewmask_frag);
        sg_binding_layout b[] = { { B_IDS, SI }, { B_CAMERA, SB } };
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = b, .binding_count = 2, .push_bytes = 4,
            .color_count = 0, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
            .depth_test = true, .depth_write = true,
        };
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->viewmask_pipe))) return r;
    }
    {
        sg_spirv vs = SPV(fullscreen_vert), fs = SPV(grid_frag);
        sg_binding_layout b[] = { { B_FRAME, UB } };
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = b, .binding_count = 1,
            .color_formats = { FMT_HDR }, .color_count = 1, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
            .depth_test = true, .depth_write = false, .blend_alpha = true,
        };
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->grid))) return r;
    }
    {
        sg_spirv vs = SPV(lines_vert), fs = SPV(lines_frag);
        sg_binding_layout b[] = { { B_FRAME, UB }, { B_LINES, SB } };
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = b, .binding_count = 2, .push_bytes = 4,
            .color_formats = { FMT_HDR }, .color_count = 1, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_LINE_LIST, .cull = VK_CULL_MODE_NONE,
            .depth_test = true, .depth_write = false, .blend_alpha = true,
        };
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->lines_pipe))) return r;
        d.depth_test = false;
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->lines_xray))) return r;
    }
    {
        sg_spirv vs = SPV(gizmo_vert), fs = SPV(gizmo_frag);
        sg_binding_layout b[] = { { B_FRAME, UB }, { B_VERTICES, SB }, { B_GIZMOS, SB } };
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = b, .binding_count = 3,
            .color_formats = { FMT_HDR }, .color_count = 1, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_FRONT_BIT,
            .depth_test = true, .depth_write = false, .blend_alpha = true,
        };
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->gizmo_depth_pipe))) return r;
        d.depth_test = false;
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->gizmo_top_pipe))) return r;
    }
    {
        sg_spirv vs = SPV(overlay_vert), fs = SPV(overlay_frag);
        sg_binding_layout b[] = { { B_FRAME, UB }, { B_OVERLAY, SB }, { B_TEXTURES, SI }, { B_FONT, SI } };
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = b, .binding_count = 4, .push_bytes = 32,
            .color_formats = { FMT_HDR }, .color_count = 1, .depth_format = FMT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
            .depth_test = true, .depth_write = false, .blend_alpha = true,
        };
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->overlay_depth_pipe))) return r;
        d.depth_test = false;
        if ((r = sg_graphics_pipeline_create(ctx, &d, &s->overlay_top_pipe))) return r;
    }
    return SG_OK;
}

sg_result scene_render_init(sg_scene* s)
{
    sg_context* ctx = s->ctx;
    const char* genv = getenv("SGPU_GBUFFER");
    s->gbuffer_env = genv && genv[0] == '1' ? 1 : genv && genv[0] == '0' ? 0 : -1;
    const char* renv = getenv("SGPU_RAY_SCENE");
    if (renv && renv[0] == '1') s->ray_requested = s->ray_env = true;
    /* the G-buffer normal: RGBA16 UNORM where it can be a colour attachment (desktop GPUs), else RGBA16F (same values) */
    VkFormatProperties fp;
    vkGetPhysicalDeviceFormatProperties(ctx->physical, VK_FORMAT_R16G16B16A16_UNORM, &fp);
    s->gnormal_format = (fp.optimalTilingFeatures & VK_FORMAT_FEATURE_COLOR_ATTACHMENT_BIT) ? VK_FORMAT_R16G16B16A16_UNORM : VK_FORMAT_R16G16B16A16_SFLOAT;
    /* Progressive (the default): the pipelines are created on worker threads while the game starts; the scene draws
       nothing until they are all there (sg_scene_loading; a cold driver can take minutes on a phone). SGPU_SCENE_SYNC=1:
       created here, before the load returns, as before. */
    const char* sync = getenv("SGPU_SCENE_SYNC");
    s->pipe_batch = sync && sync[0] == '1' ? NULL : sg_pipe_batch_begin(ctx);
    sg_result r = create_pipelines(s);
    if (s->pipe_batch) sg_pipe_batch_end(s->pipe_batch);
    if (r) return r;
    s->samp_linear = sg_sampler_get(ctx, &(sg_sampler_desc){ VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_LINEAR, VK_SAMPLER_ADDRESS_MODE_REPEAT, true });
    s->samp_nearest = sg_sampler_get(ctx, &(sg_sampler_desc){ VK_FILTER_NEAREST, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
    s->samp_clamp = sg_sampler_get(ctx, &(sg_sampler_desc){ VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
    if (!s->samp_linear || !s->samp_nearest || !s->samp_clamp) return sg_fail(SG_ERROR, "scene: sampler creation failed");
    if ((r = scene_ray_init_pipeline(s))) return r;
    if ((r = sg_buffer_create(ctx, sizeof(scene_frame) + SG_SCENE_FRAME_USER_BYTES, VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT, SG_MEM_GPU, &s->frame_ubo))) return r;
    if ((r = sg_buffer_create(ctx, sizeof(scene_frame) + SG_SCENE_FRAME_USER_BYTES, VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT, SG_MEM_GPU, &s->view_ubo))) return r;
    for (uint32_t k = 0; k < SG_SCENE_VIEWS; k++) s->tex_views[k] = (struct scene_tex_view){ .width = 512, .height = 288, .every = 1 };
    if ((r = sg_buffer_create(ctx, 16 * (SCENE_MAX_VIEWS + 2), 0, SG_MEM_READBACK, &s->readback))) return r;
    s->lines_gpu_cap = 1024;
    if ((r = sg_buffer_create(ctx, (VkDeviceSize)s->lines_gpu_cap * sizeof(sg_scene_line), 0, SG_MEM_GPU, &s->lines_gpu))) return r;
    sg_image_desc sd = { .width = s->desc.shadow_size, .height = s->desc.shadow_size, .depth = 1, .mips = 1, .layers = 1,
                         .format = FMT_DEPTH, .usage = VK_IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D };
    if ((r = sg_image_create(ctx, &sd, &s->shadow))) return r;
    s->gizmos_dirty = true;
    s->tables_dirty = true;
    s->materials_dirty = true;
    s->lights_dirty = true;
    s->pipelines_ready = s->pipe_batch == NULL;
    return SG_OK;
}

/* 1 when the scene can draw; 0 while its pipelines are still being created (done / total), -1 when one failed */
int sg_scene_loading_poll(sg_scene* s, uint32_t* done, uint32_t* total)
{
    if (done) *done = 0;
    if (total) *total = 0;
    if (!s) return 1;
    if (s->pipelines_ready) return 1;
    if (s->pipe_failed) return -1;
    int st = sg_pipe_batch_poll(s->pipe_batch, done, total);
    if (st == 0) return 0;
    if (st < 0) {
        sg_log(s->ctx, SG_LOG_ERROR, "scene: pipelines: %s", sg_last_error());
        sg_pipe_batch_free(s->pipe_batch);
        s->pipe_batch = NULL;
        s->pipe_failed = true;
        return -1;
    }
    sg_log(s->ctx, SG_LOG_INFO, "scene: %u pipelines ready in %.0f ms (created while the game started)", total ? *total : 0, sg_pipe_batch_ms(s->pipe_batch));
    sg_pipe_batch_free(s->pipe_batch);
    s->pipe_batch = NULL;
    s->pipelines_ready = true;
    return 1;
}

static void rt_destroy_bloom(sg_scene* s, scene_rt* rt, bool deferred)
{
    for (uint32_t i = 0; i < SCENE_BLOOM_LEVELS; i++) {
        if (deferred) scene_retire_image(s, &rt->bloom_down[i]);
        else sg_image_destroy(s->ctx, &rt->bloom_down[i]);
    }
    rt->bloom_levels = 0;
}

static void rt_destroy_images(sg_scene* s, scene_rt* rt, bool deferred)
{
    scene_vg_release_view(s, rt);
    rt_destroy_bloom(s, rt, deferred);
    sg_image* imgs[] = { &rt->color, &rt->full, &rt->hdr, &rt->depth, &rt->linear_depth, &rt->ids, &rt->vids, &rt->vdepth,
                         &rt->gnormal, &rt->galbedo, &rt->gvelocity, &rt->prev_hdr, &rt->prev_depth, &rt->taa };
    for (size_t i = 0; i < sizeof imgs / sizeof imgs[0]; i++) {
        if (deferred) scene_retire_image(s, imgs[i]);
        else sg_image_destroy(s->ctx, imgs[i]);
    }
    sg_buffer* bufs[] = { &rt->cam_hist, &rt->prev_inst, &rt->prev_skin, &rt->exposure, &rt->lod_state };
    for (size_t i = 0; i < sizeof bufs / sizeof bufs[0]; i++) {
        if (deferred) scene_retire_buffer(s, bufs[i]);
        else sg_buffer_destroy(s->ctx, bufs[i]);
    }
    if (rt->view_set) {
        if (deferred) scene_retire_set(s, rt->view_set);
        else if (s->view_pool) vkFreeDescriptorSets(s->ctx->device, s->view_pool, 1, &rt->view_set);
        rt->view_set = VK_NULL_HANDLE;
    }
    memset(rt->view_set_views, 0, sizeof rt->view_set_views);
    rt->gbuffer = rt->hist_ok = rt->prev_images_ok = rt->prev_inst_ok = rt->prev_skin_ok = false;
    rt->prev_inst_cap = 0;
    rt->lod_state_cap = 0;
    rt->valid = rt->rendered = false;
    memset(&rt->targets, 0, sizeof rt->targets);
}

void scene_render_destroy(sg_scene* s)
{
    sg_context* ctx = s->ctx;
    sg_pipe_batch_free(s->pipe_batch);   /* (a load still creating pipelines: the running ones finish first) */
    s->pipe_batch = NULL;
    for (uint32_t i = 0; i < SCENE_MAX_VIEWS; i++) rt_destroy_images(s, &s->rts[i], false);
    sg_pipeline* pipes[] = { &s->camera_pipe, &s->cull, &s->composite, &s->taa_pipe, &s->forward, &s->forward_2s, &s->forward_blend, &s->shadow_pipe,
                             &s->sky, &s->grid, &s->lines_pipe, &s->lines_xray, &s->gizmo_depth_pipe, &s->gizmo_top_pipe,
                             &s->overlay_depth_pipe, &s->overlay_top_pipe, &s->anim_pipe, &s->pose_pipe, &s->interp_pipe,
                             &s->sky_view, &s->viewmask_pipe, &s->bloom_down_pipe, &s->bloom_up_pipe, &s->exposure_hist_pipe, &s->exposure_adapt_pipe,
                             &s->vg_depth, &s->vg_depth_two_sided, &s->vg_unseed,
                             &s->vg_debug, &s->vg_debug_two_sided, &s->vg_debug_blend, &s->ray_pipe };
    for (size_t i = 0; i < sizeof pipes / sizeof pipes[0]; i++) sg_pipeline_destroy(ctx, pipes[i]);
    scene_ray_destroy(s);
    if (s->view_pool) vkDestroyDescriptorPool(ctx->device, s->view_pool, NULL);
    if (s->view_set_layout) vkDestroyDescriptorSetLayout(ctx->device, s->view_set_layout, NULL);
    s->view_pool = VK_NULL_HANDLE; s->view_set_layout = VK_NULL_HANDLE;
    sg_buffer_destroy(ctx, &s->frame_ubo);
    sg_buffer_destroy(ctx, &s->view_ubo);
    for (uint32_t k = 0; k < SG_SCENE_VIEWS; k++) sg_image_destroy(ctx, &s->tex_views[k].published);
    sg_buffer_destroy(ctx, &s->interp_prev);
    sg_buffer_destroy(ctx, &s->interp_stash);
    sg_buffer_destroy(ctx, &s->readback);
    sg_buffer_destroy(ctx, &s->lines_gpu);
    sg_image_destroy(ctx, &s->shadow);
}

scene_rt* scene_rt_get(sg_scene* s, const void* key, bool create)
{
    for (uint32_t i = 0; i < SCENE_MAX_VIEWS; i++) if (s->rts[i].used && s->rts[i].key == key) return &s->rts[i];
    if (!create) return NULL;
    scene_rt* pick = NULL;
    for (uint32_t i = 0; i < SCENE_MAX_VIEWS && !pick; i++) if (!s->rts[i].used) pick = &s->rts[i];
    if (!pick) {   /* evict the least recently rendered (never the default set) */
        for (uint32_t i = 0; i < SCENE_MAX_VIEWS; i++)
            if (s->rts[i].key && (!pick || s->rts[i].last_render < pick->last_render)) pick = &s->rts[i];
        if (!pick) return NULL;
        rt_destroy_images(s, pick, true);
    }
    uint32_t slot = (uint32_t)(pick - s->rts);
    memset(pick, 0, sizeof *pick);
    pick->used = true;
    pick->key = key;
    pick->readback_slot = slot + 1;
    return pick;
}

void scene_rt_release(sg_scene* s, const void* key)
{
    scene_rt* rt = scene_rt_get(s, key, false);
    if (!rt) return;
    rt_destroy_images(s, rt, true);
    rt->used = false;
    rt->key = NULL;
}

void sg_scene_release_view(sg_scene* s, const void* key) { if (s) scene_rt_release(s, key); }

static sg_result ensure_targets(sg_scene* s, scene_rt* rt, uint32_t w, uint32_t h)
{
    bool gb = s->gbuffer_built;
    if (rt->valid && rt->width == w && rt->height == h && rt->gbuffer == gb) return SG_OK;
    rt_destroy_images(s, rt, true);
    struct { sg_image* img; VkFormat f; VkImageUsageFlags u; } t[] = {
        { &rt->color, FMT_LDR, VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT },
        { &rt->hdr, FMT_HDR, VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT | VK_IMAGE_USAGE_STORAGE_BIT },
        { &rt->depth, FMT_DEPTH, VK_IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT },
        { &rt->linear_depth, FMT_LIN, VK_IMAGE_USAGE_STORAGE_BIT },
        { &rt->ids, FMT_ID, VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT | VK_IMAGE_USAGE_STORAGE_BIT },
    };
    for (size_t i = 0; i < sizeof t / sizeof t[0]; i++) {
        sg_image_desc d = { .width = w, .height = h, .depth = 1, .mips = 1, .layers = 1, .format = t[i].f, .usage = t[i].u,
                            .view_type = VK_IMAGE_VIEW_TYPE_2D };
        sg_result r = sg_image_create(s->ctx, &d, t[i].img);
        if (r) { rt_destroy_images(s, rt, true); return r; }
    }
    /* G-buffer mode: the thin G-buffer (opaque pass attachments 2..4) and the previous render's colour / depth */
    if (gb) {
        struct { sg_image* img; VkFormat f; VkImageUsageFlags u; } g[] = {
            { &rt->gnormal, s->gnormal_format, VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT },
            { &rt->galbedo, FMT_GALBEDO, VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT },
            { &rt->gvelocity, FMT_GVEL, VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT },
            { &rt->prev_hdr, FMT_HDR, 0 },
            { &rt->prev_depth, FMT_DEPTH, 0 },
            { &rt->taa, FMT_HDR, VK_IMAGE_USAGE_STORAGE_BIT },
        };
        for (size_t i = 0; i < sizeof g / sizeof g[0]; i++) {
            sg_image_desc d = { .width = w, .height = h, .depth = 1, .mips = 1, .layers = 1, .format = g[i].f, .usage = g[i].u,
                                .view_type = VK_IMAGE_VIEW_TYPE_2D };
            sg_result r = sg_image_create(s->ctx, &d, g[i].img);
            if (r) { rt_destroy_images(s, rt, true); return r; }
        }
    }
    sg_result hr = sg_buffer_create(s->ctx, SCENE_CAM_HIST_BYTES, 0, SG_MEM_GPU, &rt->cam_hist);
    if (!hr) hr = sg_buffer_create(s->ctx, 256 * 4 + 16, 0, SG_MEM_GPU, &rt->exposure);
    if (hr) { rt_destroy_images(s, rt, true); return hr; }
    rt->exposure_cleared = false;
    rt->gbuffer = gb;
    rt->hist_ok = rt->prev_images_ok = rt->prev_inst_ok = rt->prev_skin_ok = rt->taa_history = false;
    rt->width = w;
    rt->height = h;
    rt->valid = true;
    rt->targets = (sg_scene_targets){ &rt->color, &rt->hdr, &rt->depth, &rt->linear_depth, &rt->ids, w, h,
                                      gb ? &rt->gnormal : NULL, gb ? &rt->galbedo : NULL, gb ? &rt->gvelocity : NULL };
    return SG_OK;
}

/* A render scale: the finished picture (tonemapped, sRGB-encoded) stretched to the size of the view, for the screen UI to be drawn over at full sharpness. NULL: no memory for it. */
static sg_image* stretch(sg_scene* s, scene_rt* rt, VkCommandBuffer cmd, uint32_t w, uint32_t h)
{
    if (rt->full.image && (rt->full.width != w || rt->full.height != h)) scene_retire_image(s, &rt->full);
    if (!rt->full.image) {
        sg_image_desc d = { .width = w, .height = h, .depth = 1, .mips = 1, .layers = 1, .format = FMT_LDR,
                            .usage = VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D };
        if (sg_image_create(s->ctx, &d, &rt->full) != SG_OK) return NULL;
    }
    uint32_t profile = sg_game_profile_begin(s->profile_game, cmd, "scene.stretch");
    sg_cmd_image_barrier(cmd, &rt->color, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->full, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    VkImageBlit b = { .srcSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .srcOffsets = { { 0, 0, 0 }, { (int32_t)rt->width, (int32_t)rt->height, 1 } },
                      .dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .dstOffsets = { { 0, 0, 0 }, { (int32_t)w, (int32_t)h, 1 } } };
    vkCmdBlitImage(cmd, rt->color.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, rt->full.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &b, VK_FILTER_LINEAR);
    sg_cmd_image_barrier(cmd, &rt->color, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->full, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_game_profile_end(s->profile_game, cmd, profile);
    return &rt->full;
}

/* Bloom is opt-in. A disabled view owns no bloom images; pipelines are created on first use and shared by views.
   Separate, single-mip images keep the core image-layout tracking accurate at every downsample/upsample barrier. */
static sg_result ensure_bloom(sg_scene* s, scene_rt* rt, bool enabled)
{
    if (!enabled) {
        if (rt->bloom_levels) rt_destroy_bloom(s, rt, true);
        return SG_OK;
    }
    if (rt->bloom_levels) return SG_OK;
    sg_result r;
    if (!s->bloom_down_pipe.pipeline) {
        sg_binding_layout down[] = { { 0, SI }, { 2, ST } };
        sg_binding_layout up[] = { { 0, SI }, { 2, ST } };
        sg_spirv ds = SPV(bloom_down_comp), us = SPV(bloom_up_comp);
        if ((r = sg_compute_pipeline_create(s->ctx, &ds, "main", down, 2, 16, &s->bloom_down_pipe))) return r;
        if ((r = sg_compute_pipeline_create(s->ctx, &us, "main", up, 2, 0, &s->bloom_up_pipe))) {
            sg_pipeline_destroy(s->ctx, &s->bloom_down_pipe);
            return r;
        }
        s->samp_bloom = sg_sampler_get(s->ctx, &(sg_sampler_desc){ VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
        if (!s->samp_bloom) {
            sg_pipeline_destroy(s->ctx, &s->bloom_down_pipe);
            sg_pipeline_destroy(s->ctx, &s->bloom_up_pipe);
            return sg_fail(SG_ERROR, "scene: bloom sampler creation failed");
        }
    }
    uint32_t w = rt->width, h = rt->height;
    for (uint32_t i = 0; i < SCENE_BLOOM_LEVELS; i++) {
        w = (w + 1) / 2; h = (h + 1) / 2;
        sg_image_desc d = { .width = w, .height = h, .depth = 1, .mips = 1, .layers = 1, .format = FMT_HDR,
                            .usage = VK_IMAGE_USAGE_STORAGE_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D };
        if ((r = sg_image_create(s->ctx, &d, &rt->bloom_down[i]))) goto fail;
        rt->bloom_levels = i + 1;
        if ((w == 1 && h == 1) || i + 1 == SCENE_BLOOM_LEVELS) break;
    }
    return SG_OK;
fail:
    rt_destroy_bloom(s, rt, true);
    return r;
}

static sg_image* record_bloom(sg_scene* s, scene_rt* rt, VkCommandBuffer cmd)
{
    sg_image* src = &rt->hdr;
    struct { float exposure, threshold, knee; uint32_t first; } p = {
        fmaxf(s->env.exposure, 0.0f), s->env.bloom_threshold, s->env.bloom_knee, 1 };
    for (uint32_t i = 0; i < rt->bloom_levels; i++) {
        sg_image* dst = &rt->bloom_down[i];
        sg_cmd_image_barrier(cmd, dst, VK_IMAGE_LAYOUT_GENERAL);
        sg_bind b[] = { { .binding = 0, .image = src, .sampler = s->samp_bloom }, { .binding = 2, .image = dst } };
        sg_cmd_dispatch(cmd, &s->bloom_down_pipe, b, 2, &p, sizeof p, (dst->width + 7) / 8, (dst->height + 7) / 8, 1);
        sg_cmd_image_barrier(cmd, dst, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        src = dst;
        p.first = 0;
    }
    for (int i = (int)rt->bloom_levels - 2; i >= 0; i--) {
        sg_image* dst = &rt->bloom_down[i];
        sg_cmd_image_barrier(cmd, dst, VK_IMAGE_LAYOUT_GENERAL);
        sg_bind b[] = { { .binding = 0, .image = src, .sampler = s->samp_bloom },
                        { .binding = 2, .image = dst } };
        sg_cmd_dispatch(cmd, &s->bloom_up_pipe, b, 2, NULL, 0, (dst->width + 7) / 8, (dst->height + 7) / 8, 1);
        sg_cmd_image_barrier(cmd, dst, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        src = dst;
    }
    return src;
}

const sg_scene_targets* sg_scene_get_view_targets(sg_scene* s, const void* key)
{
    scene_rt* rt = s ? scene_rt_get(s, key, false) : NULL;
    return rt && rt->valid ? &rt->targets : NULL;
}
const sg_scene_targets* sg_scene_get_targets(sg_scene* s) { return sg_scene_get_view_targets(s, NULL); }

/* ------------------------------------------------------------------ camera */

/* conventional [0,1] depth (m[10] < 0) -> reverse-Z: new z row = w row - z row */
static void to_reverse_z(float* p) { if (p[10] < 0.0f) for (int c = 0; c < 4; c++) p[c * 4 + 2] = p[c * 4 + 3] - p[c * 4 + 2]; }

void scene_live_view_matrix(sg_scene* s, const float* view16, float* out16)
{
    if (s->space == SG_SCENE_SPACE_SGPU) memcpy(out16, view16, 64);
    else m4_mul(out16, view16, s->w_inverse);
}

void sg_scene_set_camera(sg_scene* s, const float* view, const float* proj)
{
    if (!s) return;
    if (!view || !proj) { s->camera_override = false; return; }
    scene_live_view_matrix(s, view, s->override_view);
    memcpy(s->override_proj, proj, 64);
    to_reverse_z(s->override_proj);
    s->camera_override = true;
}

void sg_scene_set_camera_lookat(sg_scene* s, const float eye[3], const float target[3], float fov_deg, float zn, float zf)
{
    if (!s) return;
    float v[16], p[16];
    static const float up[3] = { 0, 1, 0 };
    m4_look_at(v, eye, target, up);
    scene_rt* rt = scene_rt_get(s, NULL, false);
    float aspect = rt && rt->valid ? (float)rt->width / (float)rt->height : 16.0f / 9.0f;
    m4_perspective_rz(p, fov_deg * 3.14159265f / 180.0f, aspect, zn, zf);
    memcpy(s->override_view, v, 64);
    memcpy(s->override_proj, p, 64);
    s->camera_override = true;
}

void sg_scene_get_camera(sg_scene* s, float* view, float* proj)
{
    if (view) memcpy(view, s->cur_view, 64);
    if (proj) memcpy(proj, s->cur_proj, 64);
}

static void scene_camera_matrices(sg_scene* s, float aspect, float* view, float* proj)
{
    if (s->camera_override) {
        memcpy(view, s->override_view, 64);
        memcpy(proj, s->override_proj, 64);
        return;
    }
    const scene_camera_desc* c = &s->camera;
    if (c->has_rotation) {
        /* camera-local frame: forward -Z, up +Y (glTF camera convention); view = inverse(T * R) */
        float world[16], one[3] = { 1, 1, 1 };
        m4_from_trs(world, c->position, c->rotation, one);
        m4_invert(world, view);
    } else {
        static const float up[3] = { 0, 1, 0 };
        float tgt[3];
        memcpy(tgt, c->target, 12);
        float d[3];
        v3_sub(tgt, c->position, d);
        if (v3_len(d) < 1e-6f) tgt[2] -= 1.0f;
        m4_look_at(view, c->position, tgt, up);
    }
    if (c->ortho) {
        float h = c->ortho_size, w = h * aspect;
        m4_ortho_rz(proj, -w, w, -h, h, c->znear, c->zfar);
    } else {
        m4_perspective_rz(proj, c->fov_deg * 3.14159265f / 180.0f, aspect, c->znear > 0 ? c->znear : 0.1f, c->zfar);
        proj[8] = -c->shift[0];   /* lens shift: clip x += shift * w (w = -z) */
        proj[9] = -c->shift[1];
    }
}

/* Gribb-Hartmann planes for clip 0 <= z <= w (reverse-Z: z = w near, z = 0 far). Normals point inside. */
static void extract_planes(const float* m, float planes[6][4])
{
    float row[4][4];
    for (int r = 0; r < 4; r++) for (int c = 0; c < 4; c++) row[r][c] = m[c * 4 + r];
    for (int k = 0; k < 4; k++) {
        planes[0][k] = row[3][k] + row[0][k];
        planes[1][k] = row[3][k] - row[0][k];
        planes[2][k] = row[3][k] + row[1][k];
        planes[3][k] = row[3][k] - row[1][k];
        planes[4][k] = row[2][k];               /* far (z >= 0) */
        planes[5][k] = row[3][k] - row[2][k];   /* near (z <= w) */
    }
    for (int i = 0; i < 6; i++) {
        float l = sqrtf(planes[i][0] * planes[i][0] + planes[i][1] * planes[i][1] + planes[i][2] * planes[i][2]);
        if (l < 1e-12f) { planes[i][0] = planes[i][1] = planes[i][2] = 0; planes[i][3] = 1; continue; }   /* infinite far */
        for (int k = 0; k < 4; k++) planes[i][k] /= l;
    }
}

static void unproject(const float* inv, float x, float y, float z, float* out)
{
    float v[4] = { x, y, z, 1 }, r[4];
    m4_transform(inv, v, r);
    float w = fabsf(r[3]) > 1e-20f ? r[3] : 1e-20f;
    out[0] = r[0] / w; out[1] = r[1] / w; out[2] = r[2] / w;
}

static void build_frame(sg_scene* s, const sg_scene_render_params* rp, scene_frame* f, bool* explicit_camera)
{
    memset(f, 0, sizeof *f);
    const scene_env* e = &s->env;
    uint32_t w = rp->width, h = rp->height;
    float aspect = (float)w / (float)h;
    *explicit_camera = rp->view16 && rp->proj16;
    if (*explicit_camera) {
        scene_live_view_matrix(s, rp->view16, f->view);
        memcpy(f->proj, rp->proj16, 64);
        to_reverse_z(f->proj);
    } else {
        scene_camera_matrices(s, aspect, f->view, f->proj);
        *explicit_camera = s->camera_override;
    }
    memcpy(s->cur_view, f->view, 64);
    memcpy(s->cur_proj, f->proj, 64);
    m4_mul(f->view_proj, f->proj, f->view);
    m4_invert(f->view_proj, f->inv_view_proj);
    float inv_view[16];
    m4_invert(f->view, inv_view);
    f->camera_pos[0] = inv_view[12]; f->camera_pos[1] = inv_view[13]; f->camera_pos[2] = inv_view[14]; f->camera_pos[3] = s->time;

    /* near / far from the reverse-Z projection */
    bool ortho = fabsf(f->proj[11]) < 1e-6f;
    float zn, zf;
    if (ortho) { zf = f->proj[14] / f->proj[10]; zn = zf - 1.0f / f->proj[10]; }
    else {
        zn = f->proj[14] / (1.0f + f->proj[10]);
        zf = f->proj[10] > 1e-9f ? f->proj[14] / f->proj[10] : 1e6f;
    }

    memcpy(f->sun_dir, e->sun_dir, 12);
    f->sun_dir[3] = e->shadows ? 1.0f : 0.0f;
    memcpy(f->sun_color, e->sun_color, 12);
    f->sun_color[3] = cosf(e->sun_size_deg * 0.5f * 3.14159265f / 180.0f);
    memcpy(f->sky_zenith, e->sky_zenith, 12); f->sky_zenith[3] = e->sky_intensity;
    memcpy(f->sky_horizon, e->sky_horizon, 12);
    memcpy(f->sky_ground, e->sky_ground, 12);
    memcpy(f->ambient, e->ambient, 12);
    memcpy(f->fog_color, e->fog_color, 12); f->fog_color[3] = e->fog_density;
    f->fog_params[0] = e->fog_start; f->fog_params[1] = e->fog_height_falloff; f->fog_params[2] = e->exposure;
    f->fog_params[3] = 1.0f / (float)s->desc.shadow_size;
    bool sky_ok = e->skybox >= 0 && (uint32_t)e->skybox < s->tex[SCENE_TEX_BASE].count && s->tex[SCENE_TEX_BASE].items[e->skybox].alive;
    f->sky_params[0] = sky_ok ? (float)e->skybox : -1.0f;
    f->sky_params[1] = e->skybox_intensity;
    extract_planes(f->view_proj, f->frustum);

    /* directional shadow: ortho box around the bounding sphere of the view frustum slice [near, distance] */
    float dist = e->shadow_distance > 1.0f ? e->shadow_distance : 1.0f;
    float corners[8][3];
    static const float nx[4] = { -1, 1, -1, 1 }, ny[4] = { -1, -1, 1, 1 };
    float zn_m = zn * (s->space == SG_SCENE_SPACE_SGPU ? 1.0f : s->w_scale);
    for (int i = 0; i < 4; i++) {
        float pn[3];
        unproject(f->inv_view_proj, nx[i], ny[i], 1.0f, pn);
        memcpy(corners[i], pn, 12);
        if (ortho) {
            float far_z = zf - zn > dist ? 1.0f - dist / (zf - zn) : 0.0f;
            unproject(f->inv_view_proj, nx[i], ny[i], far_z, corners[4 + i]);
        } else {
            float d[3];
            v3_sub(pn, f->camera_pos, d);
            float scale = dist / (zn_m > 1e-6f ? zn_m : 1e-6f);
            for (int k = 0; k < 3; k++) corners[4 + i][k] = f->camera_pos[k] + d[k] * scale;
        }
    }
    float center[3] = { 0, 0, 0 };
    for (int i = 0; i < 8; i++) for (int k = 0; k < 3; k++) center[k] += corners[i][k] / 8.0f;
    float radius = 0;
    for (int i = 0; i < 8; i++) { float d[3]; v3_sub(corners[i], center, d); float l = v3_len(d); if (l > radius) radius = l; }
    radius = ceilf(radius * 0.5f) * 2.0f;   /* coarse steps: small fov/aspect changes keep the texel size (no shimmer) */
    float lv[16];
    float origin[3] = { 0, 0, 0 }, travel[3] = { -e->sun_dir[0], -e->sun_dir[1], -e->sun_dir[2] };
    float up[3] = { 0, 1, 0 };
    if (fabsf(travel[1]) > 0.99f) { up[1] = 0; up[2] = 1; }
    m4_look_at(lv, origin, travel, up);
    float c4[4] = { center[0], center[1], center[2], 1 }, cl[4];
    m4_transform(lv, c4, cl);
    float texel = 2.0f * radius / (float)s->desc.shadow_size;
    cl[0] = floorf(cl[0] / texel) * texel;
    cl[1] = floorf(cl[1] / texel) * texel;
    const float back = 200.0f;   /* casters behind the slice (towards the sun) */
    float tc = -cl[2];
    float sn = tc - radius - back, sf = tc + radius;
    float lp[16];
    m4_ortho_rz(lp, cl[0] - radius, cl[0] + radius, cl[1] - radius, cl[1] + radius, sn, sf);
    m4_mul(f->shadow_view_proj, lp, lv);
    extract_planes(f->shadow_view_proj, f->shadow_frustum);
    f->shadow_params[0] = e->shadow_bias / (sf - sn);        /* bias in meters -> depth units */
    f->shadow_params[1] = e->shadow_normal_bias + texel;
    f->shadow_params[2] = e->shadow_softness;
    f->shadow_params[3] = e->shadow_strength;
    f->camera_params[0] = dist; f->camera_params[1] = back; f->camera_params[2] = (float)s->desc.shadow_size;
    f->shadow_config[0] = e->shadow_bias; f->shadow_config[1] = e->shadow_normal_bias;

    uint32_t flags = 0;
    if (rp->overlays & SG_SCENE_OVERLAY_GRID) flags |= SCENE_FLAG_GRID;
    if (rp->overlays & SG_SCENE_OVERLAY_OUTLINE) flags |= SCENE_FLAG_OUTLINE;
    if (e->shadows) flags |= SCENE_FLAG_SHADOWS;
    if (e->fog) flags |= SCENE_FLAG_FOG;
    if (rp->flags & SG_SCENE_RENDER_HIDE_EDITOR_ONLY) flags |= SCENE_FLAG_HIDE_EDITOR_ONLY;
    if (rp->flags & SG_SCENE_RENDER_VIEW) flags |= SCENE_FLAG_VIEW;   /* a texture view (components: sgInView) */
    if (rp->flags & SG_SCENE_RENDER_UNROLLED) flags |= SCENE_FLAG_UNROLLED;
    f->counts[0] = s->capacity;
    f->counts[1] = s->light_count;
    f->counts[2] = s->line_count;
    f->counts[3] = flags;
    memcpy(f->selection, s->selection, sizeof f->selection);
    f->viewport[0] = (float)w; f->viewport[1] = (float)h; f->viewport[2] = 1.0f / (float)w; f->viewport[3] = 1.0f / (float)h;
    /* grid cell: 1 m (s&box space: 16 in ≈ 0.4 m, majors every 10 cells) */
    float cell = s->space == SG_SCENE_SPACE_SBOX ? 16.0f * 0.0254f : 1.0f;
    f->grid[0] = cell; f->grid[1] = s->space == SG_SCENE_SPACE_SBOX ? -10.0f : 10.0f;   /* sign = axis colour scheme */ f->grid[2] = 150.0f * (cell < 1.0f ? 1.0f : cell); f->grid[3] = zn;
    f->outline[0] = 1.0f; f->outline[1] = 0.6f; f->outline[2] = 0.1f; f->outline[3] = zf;
}

/* ------------------------------------------------------------------ recording helpers */

static void global_barrier(VkCommandBuffer cmd)
{
    VkMemoryBarrier2 b = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .srcAccessMask = VK_ACCESS_2_MEMORY_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .dstAccessMask = VK_ACCESS_2_MEMORY_READ_BIT | VK_ACCESS_2_MEMORY_WRITE_BIT,
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &b };
    vkCmdPipelineBarrier2(cmd, &di);
}

static void set_viewport(VkCommandBuffer cmd, uint32_t w, uint32_t h)
{
    VkViewport vp = { 0, 0, (float)w, (float)h, 0.0f, 1.0f };
    VkRect2D sc = { { 0, 0 }, { w, h } };
    vkCmdSetViewport(cmd, 0, 1, &vp);
    vkCmdSetScissor(cmd, 0, 1, &sc);
}

static VkRenderingAttachmentInfo color_att(sg_image* img, bool clear, VkClearColorValue cv)
{
    return (VkRenderingAttachmentInfo){
        .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = img->view,
        .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
        .loadOp = clear ? VK_ATTACHMENT_LOAD_OP_CLEAR : VK_ATTACHMENT_LOAD_OP_LOAD, .storeOp = VK_ATTACHMENT_STORE_OP_STORE,
        .clearValue = { .color = cv },
    };
}
static VkRenderingAttachmentInfo depth_att(sg_image* img, bool clear)
{
    return (VkRenderingAttachmentInfo){
        .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = img->view,
        .imageLayout = VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL,
        .loadOp = clear ? VK_ATTACHMENT_LOAD_OP_CLEAR : VK_ATTACHMENT_LOAD_OP_LOAD, .storeOp = VK_ATTACHMENT_STORE_OP_STORE,
        .clearValue = { .depthStencil = { 0.0f, 0 } },   /* reverse-Z: far = 0 */
    };
}

/* the cull writes the live draw_info, where the draws read last frame's (draw_info_prev: the iOS simulator) */
static void cull_dispatch(sg_scene* s, VkCommandBuffer cmd, const sg_bind* binds, uint32_t nb, const void* push, uint32_t push_bytes)
{
    sg_bind b[64];
    if (s->draw_info_prev.buffer && nb <= 64) {
        memcpy(b, binds, nb * sizeof *b);
        for (uint32_t i = 0; i < nb; i++) if (b[i].binding == B_DRAWINFO) b[i].buffer = &s->draw_info;
        binds = b;
    }
    sg_cmd_dispatch(cmd, &s->cull, binds, nb, push, push_bytes, (s->capacity + 63) / 64, 1, 1);
}

/* The most records a general list can hold: one per submesh of every slot in use (GPU pool slots count as used), and
   none where no material has the list's flag. Where draws take no GPU count (Metal), every record up to the maximum
   is walked, empty or not, about 50 ns each, so the whole capacity is not a harmless upper limit there. */
static uint32_t list_max(const sg_scene* s, uint32_t list)
{
    if (list == LIST_TWO_SIDED || list == LIST_TRANSLUCENT) {
        uint32_t flag = list == LIST_TRANSLUCENT ? SG_MATERIAL_TRANSLUCENT : SG_MATERIAL_TWO_SIDED;
        bool any = false;
        for (uint32_t i = 0; i < s->material_count && !any; i++) any = (s->materials[i].gpu.flags & flag) != 0;
        if (!any) return 0;
    }
    uint64_t most = (uint64_t)(s->capacity - s->free_count) * (s->mesh_parts_max ? s->mesh_parts_max : 1);
    return most < s->draw_cap ? (uint32_t)most : s->draw_cap;
}

static void draw_list(sg_scene* s, VkCommandBuffer cmd, uint32_t list)
{
    uint32_t max_draws = list_max(s, list);
    if (!max_draws) return;
    sg_cmd_draw_indexed_indirect_count(s->ctx, cmd, s->draws.buffer, (VkDeviceSize)list * s->draw_cap * DRAW_STRIDE, s->counts.buffer,
                                       (VkDeviceSize)list * 4, max_draws, DRAW_STRIDE);
}

/* empties the draw lists before a cull (and the records themselves where draws can't take a GPU count) */
static void reset_lists(sg_scene* s, VkCommandBuffer cmd)
{
    vkCmdFillBuffer(cmd, s->counts.buffer, 0, VK_WHOLE_SIZE, 0);
    if (sg_draw_lists_need_clear(s->ctx)) vkCmdFillBuffer(cmd, s->draws.buffer, 0, VK_WHOLE_SIZE, 0);
}

/* Diagnostic pipelines are separate cache entries and never alter normal scene/material shader bytes. Preserve
   each camera list's culling, blending, depth and alpha coverage; shadows and provisional depth keep their paths. */
static sg_pipeline* virtual_debug_pipeline(sg_scene* s, sg_pipeline* ordinary)
{
    bool blend = ordinary == &s->forward_blend;
    uint32_t bit = ordinary == &s->forward ? 1u : ordinary == &s->forward_2s ? 2u : blend ? 4u : 0u;
    if (!bit || (s->vg_debug_failed & bit)) return NULL;
    sg_pipeline* out = bit == 1u ? &s->vg_debug : bit == 2u ? &s->vg_debug_two_sided : &s->vg_debug_blend;
    if (out->pipeline) return out;
    sg_spirv vs = SPV(scene_vg_debug_vert), fs = blend ? SPV(scene_vg_debug_blend_frag) : SPV(scene_vg_debug_frag);
    sg_binding_layout bindings[] = {
        { B_FRAME, UB }, { B_INSTANCES, SB }, { B_MATERIALS, SB }, { B_VERTICES, SB },
        { B_TEXTURES, SI }, { B_DRAWINFO, SB }, { 27, SB },
    };
    sg_graphics_desc desc = {
        .vs = &vs, .fs = &fs, .bindings = bindings, .binding_count = 7, .push_bytes = 4,
        .depth_format = FMT_DEPTH,
        .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST,
        .cull = bit == 1u ? VK_CULL_MODE_FRONT_BIT : VK_CULL_MODE_NONE,
        .depth_test = true, .depth_write = !blend, .blend_alpha = blend, .blend_premultiplied = blend,
    };
    desc.color_count = opaque_formats(s, s->gbuffer_built, desc.color_formats);
    if (blend) desc.color_count = 1;
    if (sg_graphics_pipeline_create(s->ctx, &desc, out) != SG_OK) {
        sg_log(s->ctx, SG_LOG_ERROR, "virtual geometry debug pipeline failed; retaining normal shading: %s", sg_last_error());
        sg_pipeline_destroy(s->ctx, out);
        s->vg_debug_failed |= bit;
        return NULL;
    }
    return out;
}

static void draw_mesh_list_ex3(sg_scene* s, VkCommandBuffer cmd, sg_pipeline* pipeline,
                               const sg_bind* binds, uint32_t nb, uint32_t list, bool ordinary, bool virtual_lists, bool gated)
{
    sg_cmd_bind(cmd, pipeline, binds, nb, NULL, 0);
    vkCmdBindIndexBuffer(cmd, s->indices.buffer, 0, VK_INDEX_TYPE_UINT32);
    if (ordinary) draw_list(s, cmd, list);
    sg_scene_draw_data virtual_draw;
    if (virtual_lists && nb <= 64 && sg_scene_get_virtual_draw_data(s, &virtual_draw)) {
        sg_bind virtual_binds[64]; memcpy(virtual_binds, binds, nb * sizeof *binds);
        scene_vg_bindings(s, virtual_binds, nb);
        sg_pipeline* debug = virtual_draw.debug_mode && virtual_draw.debug_records && virtual_draw.debug_draw_info && nb < 64
            ? virtual_debug_pipeline(s, pipeline) : NULL;
        if (debug) {
            uint32_t debug_nb = scene_vg_debug_bindings(s, virtual_binds, nb);
            sg_cmd_bind(cmd, debug, virtual_binds, debug_nb, &virtual_draw.debug_mode, sizeof virtual_draw.debug_mode);
        } else sg_cmd_bind(cmd, pipeline, virtual_binds, nb, NULL, 0);
        vkCmdBindIndexBuffer(cmd, virtual_draw.indices, 0, VK_INDEX_TYPE_UINT32);
        sg_cmd_draw_indexed_indirect_count(s->ctx, cmd, virtual_draw.draws, (VkDeviceSize)list * virtual_draw.draw_cap * DRAW_STRIDE,
            virtual_draw.counts, (gated ? virtual_draw.counts_gated_offset : 0) + (VkDeviceSize)list * 4, virtual_draw.draw_cap, DRAW_STRIDE);
        vkCmdBindIndexBuffer(cmd, s->indices.buffer, 0, VK_INDEX_TYPE_UINT32);
    }
}

static void draw_mesh_list_ex2(sg_scene* s, VkCommandBuffer cmd, sg_pipeline* pipeline,
                               const sg_bind* binds, uint32_t nb, uint32_t list, bool ordinary, bool virtual_lists)
{
    draw_mesh_list_ex3(s, cmd, pipeline, binds, nb, list, ordinary, virtual_lists, false);
}

/* SGPU_DEPTH_PREPASS=0 turns the camera depth pre-pass off (A/B comparisons) */
static bool scene_depth_prepass_enabled(void)
{
    static int on = -1;
    if (on < 0) { const char* e = getenv("SGPU_DEPTH_PREPASS"); on = !(e && e[0] == '0'); }
    return on != 0;
}

static void draw_mesh_list_ex(sg_scene* s, VkCommandBuffer cmd, sg_pipeline* pipeline,
                              const sg_bind* binds, uint32_t nb, uint32_t list, bool ordinary)
{
    draw_mesh_list_ex2(s, cmd, pipeline, binds, nb, list, ordinary, true);
}

static void draw_mesh_list(sg_scene* s, VkCommandBuffer cmd, sg_pipeline* pipeline,
                          const sg_bind* binds, uint32_t nb, uint32_t list)
{
    draw_mesh_list_ex(s, cmd, pipeline, binds, nb, list, true);
}

static sg_result prepare_virtual_camera(sg_scene* s, VkCommandBuffer cmd, scene_rt* rt, uint32_t subview,
    const sg_scene_hook_info* info, const sg_bind* binds, uint32_t nb)
{
    sg_result r = scene_vg_select(s, cmd, info, rt, subview, false, false);
    if (r) return r;
    sg_image* depth = scene_vg_scratch(s);
    s->vg_seeded = false;
    if (!depth) return SG_OK;
    /* The main camera with a depth pre-pass: the provisional cut is part of the final cut (the corrective pass only
       adds candidates), drawn by the same depth pipelines the pre-pass would use. Write it into the camera depth
       directly; the pre-pass then loads it and adds only meshes outside virtual geometry. */
    s->vg_seeded = scene_depth_prepass_enabled() && !subview && !(info->flags & SG_SCENE_RENDER_VIEW)
        && rt->depth.image && rt->depth.width == info->width && rt->depth.height == info->height;
    if (s->vg_seeded) depth = &rt->depth;
    uint32_t profile = sg_game_profile_begin(s->profile_game, cmd, "scene.vg.depth");
    sg_cmd_image_barrier(cmd, depth, VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL);
    VkRenderingAttachmentInfo d = depth_att(depth, true);
    VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { info->width, info->height } },
        .layerCount = 1, .pDepthAttachment = &d };
    vkCmdBeginRendering(cmd, &ri); set_viewport(cmd, info->width, info->height);
    draw_mesh_list_ex(s, cmd, &s->vg_depth, binds, nb, LIST_OPAQUE, false);
    draw_mesh_list_ex(s, cmd, &s->vg_depth_two_sided, binds, nb, LIST_TWO_SIDED, false);
    for (uint32_t i = 0; i < s->hook_count; i++) if (s->hooks[i].draw_depth) {
        set_viewport(cmd, info->width, info->height);
        s->hooks[i].draw_depth(s->hooks[i].user, cmd, info);
    }
    vkCmdEndRendering(cmd);
    sg_game_profile_end(s->profile_game, cmd, profile);
    profile = sg_game_profile_begin(s->profile_game, cmd, "scene.vg.hiz");
    scene_vg_hiz(s, cmd, depth, info->frame, false);
    sg_game_profile_end(s->profile_game, cmd, profile);
    return scene_vg_select(s, cmd, info, rt, subview, false, true);
}

/* ------------------------------------------------------------------ G-buffer and frame history
 *
 * Every target set keeps the previous render's camera (cam_hist: viewProj, invViewProj, cameraPos; copied into the
 * frame constants' prev* fields right after the GPU camera stage, so GPU-driven cameras get exact history). In G-buffer
 * mode the opaque pass also writes normal / albedo / velocity, and each target set keeps the previous render's final
 * HDR, depth, drawn instance transforms and skin matrices (velocity of moving and skinned meshes; G# vertex hooks run a
 * second time with the previous inputs: comp_codegen.c). The per-view descriptor set (sg_scene_view_set_layout)
 * exposes all of it to compute and screen programs. */

VkDescriptorSetLayout sg_scene_view_set_layout(sg_scene* s)
{
    if (!s) return VK_NULL_HANDLE;
    if (s->view_set_layout) return s->view_set_layout;
    VkDescriptorSetLayoutBinding b[SG_VIEW_SET_BINDINGS];
    for (uint32_t i = 0; i < SG_VIEW_SET_BINDINGS; i++)
        b[i] = (VkDescriptorSetLayoutBinding){ .binding = i, .descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, .descriptorCount = 1,
            .stageFlags = VK_SHADER_STAGE_VERTEX_BIT | VK_SHADER_STAGE_FRAGMENT_BIT | VK_SHADER_STAGE_COMPUTE_BIT };
    VkDescriptorSetLayoutCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO, .bindingCount = SG_VIEW_SET_BINDINGS, .pBindings = b };
    if (vkCreateDescriptorSetLayout(s->ctx->device, &ci, NULL, &s->view_set_layout) != VK_SUCCESS) s->view_set_layout = VK_NULL_HANDLE;
    return s->view_set_layout;
}

/* the target set's view set, (re)written when any of its images changed (resize, material texture array growth) */
static VkDescriptorSet ensure_view_set(sg_scene* s, scene_rt* rt)
{
    if (!rt->gbuffer || !s->tex[SCENE_TEX_BASE].gpu.view) return VK_NULL_HANDLE;
    VkImageView v[SG_VIEW_SET_BINDINGS] = { rt->gnormal.view, rt->galbedo.view, rt->gvelocity.view, rt->depth.view,
                                            rt->prev_hdr.view, rt->prev_depth.view, rt->hdr.view, s->tex[SCENE_TEX_BASE].gpu.view };
    if (rt->view_set && memcmp(v, rt->view_set_views, sizeof v) == 0) return rt->view_set;
    VkDescriptorSetLayout layout = sg_scene_view_set_layout(s);
    if (!layout) return VK_NULL_HANDLE;
    if (!s->view_pool) {
        VkDescriptorPoolSize ps = { VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, 128 * SG_VIEW_SET_BINDINGS };
        VkDescriptorPoolCreateInfo pci = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO,
            .flags = VK_DESCRIPTOR_POOL_CREATE_FREE_DESCRIPTOR_SET_BIT, .maxSets = 128, .poolSizeCount = 1, .pPoolSizes = &ps };
        if (vkCreateDescriptorPool(s->ctx->device, &pci, NULL, &s->view_pool) != VK_SUCCESS) { s->view_pool = VK_NULL_HANDLE; return VK_NULL_HANDLE; }
    }
    if (rt->view_set) scene_retire_set(s, rt->view_set);   /* may still be used by frames in flight */
    rt->view_set = VK_NULL_HANDLE;
    VkDescriptorSetAllocateInfo ai = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO, .descriptorPool = s->view_pool,
                                       .descriptorSetCount = 1, .pSetLayouts = &layout };
    if (vkAllocateDescriptorSets(s->ctx->device, &ai, &rt->view_set) != VK_SUCCESS) {
        rt->view_set = VK_NULL_HANDLE;
        sg_log(s->ctx, SG_LOG_WARN, "scene: view descriptor set allocation failed");
        return VK_NULL_HANDLE;
    }
    VkSampler samp[SG_VIEW_SET_BINDINGS] = { s->samp_nearest, s->samp_nearest, s->samp_nearest, s->samp_nearest,
                                             s->samp_clamp, s->samp_nearest, s->samp_clamp, s->samp_linear };
    VkDescriptorImageInfo ii[SG_VIEW_SET_BINDINGS];
    VkWriteDescriptorSet w[SG_VIEW_SET_BINDINGS];
    for (uint32_t i = 0; i < SG_VIEW_SET_BINDINGS; i++) {
        ii[i] = (VkDescriptorImageInfo){ samp[i], v[i], VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL };
        w[i] = (VkWriteDescriptorSet){ .sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstSet = rt->view_set, .dstBinding = i,
            .descriptorCount = 1, .descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, .pImageInfo = &ii[i] };
    }
    vkUpdateDescriptorSets(s->ctx->device, SG_VIEW_SET_BINDINGS, w, 0, NULL);
    memcpy(rt->view_set_views, v, sizeof v);
    return rt->view_set;
}

/* the opaque pass's colour attachments (barriers to COLOR_ATTACHMENT_OPTIMAL): hdr, ids (or a direct view's scratch
   ids), and in G-buffer mode normal, albedo, velocity. clear_hdr / clear_ids / clear_g per group. Returns the count. */
static uint32_t opaque_attachments(scene_rt* rt, VkCommandBuffer cmd, sg_image* ids, bool clear_hdr, bool clear_ids, bool clear_g,
                                   VkRenderingAttachmentInfo* c)
{
    sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
    sg_cmd_image_barrier(cmd, ids, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
    c[0] = color_att(&rt->hdr, clear_hdr, (VkClearColorValue){ .float32 = { 0, 0, 0, 1 } });
    c[1] = color_att(ids, clear_ids, (VkClearColorValue){ .uint32 = { 0, 0, 0, 0 } });
    if (!rt->gbuffer) return 2;
    sg_image* g[3] = { &rt->gnormal, &rt->galbedo, &rt->gvelocity };
    VkClearColorValue gc[3] = { { .float32 = { 0.5f, 0.5f, 1.0f, 0.0f } }, { .float32 = { 0, 0, 0, 0 } }, { .float32 = { 0, 0, 0, 0 } } };
    for (int i = 0; i < 3; i++) {
        sg_cmd_image_barrier(cmd, g[i], VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
        c[2 + i] = color_att(g[i], clear_g, gc[i]);
    }
    return 5;
}

static void gbuffer_readable(scene_rt* rt, VkCommandBuffer cmd)
{
    if (!rt->gbuffer) return;
    sg_cmd_image_barrier(cmd, &rt->gnormal, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->galbedo, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->gvelocity, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
}

/* CPU side of the frame history: default prev* = this render (the GPU copy replaces it when the history is valid), the
   history record, the previous instances / skin matrices (buffers sized here, filled at the end of the render). */
static void history_frame(sg_scene* s, scene_rt* rt, scene_frame* f, float time)
{
    memcpy(f->prev_view_proj, f->view_proj, 64);
    memcpy(f->prev_inv_view_proj, f->inv_view_proj, 64);
    memcpy(f->prev_camera_pos, f->camera_pos, 16);
    f->history[0] = rt->hist_ok ? 1.0f : 0.0f;
    f->history[1] = rt->hist_ok ? time - rt->last_time : 0.0f;
    f->history[2] = (float)rt->renders;
    f->history[3] = rt->gbuffer ? 1.0f : 0.0f;
    memset(f->history_addr, 0, sizeof f->history_addr);
    if (!rt->gbuffer) return;
    f->counts[3] |= SCENE_FLAG_GBUFFER;
    if (rt->prev_inst_cap != s->capacity || !rt->prev_inst.buffer) {
        scene_retire_buffer(s, &rt->prev_inst);
        rt->prev_inst_cap = 0;
        rt->prev_inst_ok = false;
        if (s->capacity && sg_buffer_create(s->ctx, (VkDeviceSize)s->capacity * sizeof(gpu_instance), 0, SG_MEM_GPU, &rt->prev_inst) == SG_OK)
            rt->prev_inst_cap = s->capacity;
    }
    if (rt->prev_inst.buffer) { f->history_addr[0] = (uint32_t)rt->prev_inst.address; f->history_addr[1] = (uint32_t)(rt->prev_inst.address >> 32); }
    if (s->palette_used && s->skinmats_gpu.buffer) {
        if (rt->prev_skin.size != s->skinmats_gpu.size) {
            scene_retire_buffer(s, &rt->prev_skin);
            rt->prev_skin_ok = false;
            if (sg_buffer_create(s->ctx, s->skinmats_gpu.size, 0, SG_MEM_GPU, &rt->prev_skin)) memset(&rt->prev_skin, 0, sizeof rt->prev_skin);
        }
        if (rt->prev_skin.buffer) { f->history_addr[2] = (uint32_t)rt->prev_skin.address; f->history_addr[3] = (uint32_t)(rt->prev_skin.address >> 32); }
    }
}

/* after the GPU camera stage: the previous camera into the frame (when valid), then this render's camera into the record */
static void history_camera(sg_scene* s, scene_rt* rt, VkCommandBuffer cmd)
{
    const VkDeviceSize prev = offsetof(scene_frame, prev_view_proj), vp = offsetof(scene_frame, view_proj), cam = offsetof(scene_frame, camera_pos);
    _Static_assert(offsetof(scene_frame, prev_camera_pos) == offsetof(scene_frame, prev_view_proj) + 128, "prev* layout (SCENE_CAM_HIST_BYTES)");
    _Static_assert(offsetof(scene_frame, inv_view_proj) == offsetof(scene_frame, view_proj) + 64, "viewProj / invViewProj adjacent");
    if (!rt->cam_hist.buffer) return;
    if (rt->hist_ok) {
        VkBufferCopy c = { 0, prev, SCENE_CAM_HIST_BYTES };
        vkCmdCopyBuffer(cmd, rt->cam_hist.buffer, s->frame_ubo.buffer, 1, &c);
    } else {
        VkBufferCopy c[2] = { { vp, prev, 128 }, { cam, prev + 128, 16 } };
        vkCmdCopyBuffer(cmd, s->frame_ubo.buffer, s->frame_ubo.buffer, 2, c);
    }
    global_barrier(cmd);
    VkBufferCopy c[2] = { { vp, 0, 128 }, { cam, 128, 16 } };
    vkCmdCopyBuffer(cmd, s->frame_ubo.buffer, rt->cam_hist.buffer, 2, c);
    global_barrier(cmd);
}

/* first render of a G-buffer target set: the previous colour / depth start black / far, readable; and the drawn
   transforms / skin matrices of this render stand in for the previous ones (no motion) */
static void history_begin(sg_scene* s, scene_rt* rt, VkCommandBuffer cmd)
{
    if (!rt->gbuffer) return;
    if (!rt->prev_images_ok) {
        VkImageSubresourceRange cr = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 }, dr = { VK_IMAGE_ASPECT_DEPTH_BIT, 0, 1, 0, 1 };
        sg_cmd_image_barrier(cmd, &rt->prev_hdr, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
        sg_cmd_image_barrier(cmd, &rt->prev_depth, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
        VkClearColorValue black = { .float32 = { 0, 0, 0, 1 } };
        VkClearDepthStencilValue far_depth = { 0.0f, 0 };   /* not `far`: windows.h defines it away */
        vkCmdClearColorImage(cmd, rt->prev_hdr.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &black, 1, &cr);
        vkCmdClearDepthStencilImage(cmd, rt->prev_depth.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &far_depth, 1, &dr);
        sg_cmd_image_barrier(cmd, &rt->prev_hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        sg_cmd_image_barrier(cmd, &rt->prev_depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        rt->prev_images_ok = true;
        /* the G-buffer images are sampled (view set) before the first opaque pass of a texture view never happens, but
           post of the very first render reads them after the opaque pass: nothing to do here */
    }
    if (!rt->prev_inst_ok && rt->prev_inst.buffer && s->instances.buffer) {
        VkBufferCopy c = { 0, 0, (VkDeviceSize)rt->prev_inst_cap * sizeof(gpu_instance) };
        vkCmdCopyBuffer(cmd, s->instances.buffer, rt->prev_inst.buffer, 1, &c);
    }
    if (!rt->prev_skin_ok && rt->prev_skin.buffer && s->skinmats_gpu.buffer && s->skinmats_gpu.size == rt->prev_skin.size) {
        VkBufferCopy c = { 0, 0, rt->prev_skin.size };
        vkCmdCopyBuffer(cmd, s->skinmats_gpu.buffer, rt->prev_skin.buffer, 1, &c);
    }
    global_barrier(cmd);
}

/* the end of a G-buffer render: this render's final HDR and depth become the previous ones (before the composite) */
static void history_images(scene_rt* rt, VkCommandBuffer cmd)
{
    if (!rt->gbuffer) return;
    VkImageCopy cc = { .srcSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                       .extent = { rt->width, rt->height, 1 } };
    VkImageCopy dc = { .srcSubresource = { VK_IMAGE_ASPECT_DEPTH_BIT, 0, 0, 1 }, .dstSubresource = { VK_IMAGE_ASPECT_DEPTH_BIT, 0, 0, 1 },
                       .extent = { rt->width, rt->height, 1 } };
    sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->prev_hdr, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->prev_depth, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    vkCmdCopyImage(cmd, rt->hdr.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, rt->prev_hdr.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &cc);
    vkCmdCopyImage(cmd, rt->depth.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, rt->prev_depth.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &dc);
    sg_cmd_image_barrier(cmd, &rt->prev_hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->prev_depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
}

/* the end of the render (instances still as drawn): drawn transforms / skin matrices for the next render's motion */
static void history_end(sg_scene* s, scene_rt* rt, VkCommandBuffer cmd, float time)
{
    if (rt->gbuffer) {
        if (rt->prev_inst.buffer && rt->prev_inst_cap == s->capacity && s->instances.buffer) {
            VkBufferCopy c = { 0, 0, (VkDeviceSize)rt->prev_inst_cap * sizeof(gpu_instance) };
            vkCmdCopyBuffer(cmd, s->instances.buffer, rt->prev_inst.buffer, 1, &c);
            rt->prev_inst_ok = true;
        }
        if (rt->prev_skin.buffer && s->skinmats_gpu.buffer && s->skinmats_gpu.size == rt->prev_skin.size) {
            VkBufferCopy c = { 0, 0, rt->prev_skin.size };
            vkCmdCopyBuffer(cmd, s->skinmats_gpu.buffer, rt->prev_skin.buffer, 1, &c);
            rt->prev_skin_ok = true;
        }
        global_barrier(cmd);
    }
    rt->hist_ok = true;
    rt->last_time = time;
    rt->renders++;
}

/* ------------------------------------------------------------------ render interpolation */

void sg_scene_interp_save(sg_scene* s, VkCommandBuffer cmd)
{
    if (!s || !cmd || !s->instances.buffer || !s->capacity) return;
    VkDeviceSize bytes = (VkDeviceSize)s->capacity * sizeof(gpu_instance);
    if (s->interp_cap != s->capacity) {
        scene_retire_buffer(s, &s->interp_prev);
        scene_retire_buffer(s, &s->interp_stash);
        s->interp_cap = 0;
        s->interp_valid = false;
        if (sg_buffer_create(s->ctx, bytes, 0, SG_MEM_GPU, &s->interp_prev)) return;
        if (sg_buffer_create(s->ctx, bytes, 0, SG_MEM_GPU, &s->interp_stash)) { scene_retire_buffer(s, &s->interp_prev); return; }
        s->interp_cap = s->capacity;
    }
    global_barrier(cmd);
    VkBufferCopy c = { 0, 0, bytes };
    vkCmdCopyBuffer(cmd, s->instances.buffer, s->interp_prev.buffer, 1, &c);
    global_barrier(cmd);
    s->interp_valid = true;
}

void sg_scene_interp_set_alpha(sg_scene* s, float alpha) { if (s) s->interp_alpha = alpha; }
void sg_scene_interp_invalidate(sg_scene* s) { if (s) s->interp_valid = false; }

/* ------------------------------------------------------------------ render */
void sg_scene_set_profile_game(sg_scene* s, sg_game* game) { if (s) s->profile_game = game; }

/* ------------------------------------------------------------------ secondary views */

void sg_scene_set_direct_views(sg_scene* s, uint32_t mask) { if (s) s->direct_views = mask & ((1u << SG_SCENE_VIEWS) - 1u); }

void sg_scene_set_view_config(sg_scene* s, uint32_t k, uint32_t w, uint32_t h, uint32_t every)
{
    if (!s || k >= SG_SCENE_VIEWS) return;
    struct scene_tex_view* v = &s->tex_views[k];
    if (v->published.image) return;   /* fixed once sampled */
    v->width = w ? (w > 4096 ? 4096 : w) : 512;
    v->height = h ? (h > 4096 ? 4096 : h) : 288;
    v->every = every ? every : 1;
}

sg_image* sg_scene_view_texture(sg_scene* s, uint32_t k)
{
    if (!s || k >= SG_SCENE_VIEWS) return NULL;
    struct scene_tex_view* v = &s->tex_views[k];
    if (!v->published.image) {
        sg_image_desc d = { .width = v->width, .height = v->height, .depth = 1, .mips = 1, .layers = 1, .format = FMT_HDR,
                            .usage = 0, .view_type = VK_IMAGE_VIEW_TYPE_2D };
        if (sg_image_create(s->ctx, &d, &v->published)) return NULL;
        VkCommandBuffer cmd;
        if (sg_immediate_begin(s->ctx, &cmd)) { sg_image_destroy(s->ctx, &v->published); return NULL; }
        sg_cmd_image_barrier(cmd, &v->published, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
        VkClearColorValue black = { .float32 = { 0, 0, 0, 1 } };
        VkImageSubresourceRange range = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
        vkCmdClearColorImage(cmd, v->published.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &black, 1, &range);
        sg_cmd_image_barrier(cmd, &v->published, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        if (sg_immediate_end(s->ctx, cmd)) { sg_image_destroy(s->ctx, &v->published); return NULL; }
        v->renders = 0;
    }
    v->used = true;
    return &v->published;
}

/* texture views due this frame: each renders into its own target set (key = its record) from view camera k, and its HDR
   result is copied into the sampled image */
static void render_texture_views(sg_scene* s, VkCommandBuffer cmd, const sg_scene_render_params* rp)
{
    for (uint32_t k = 0; k < SG_SCENE_VIEWS; k++) {
        struct scene_tex_view* v = &s->tex_views[k];
        if (!v->used || !v->published.image) continue;
        if (v->renders++ % v->every != 0) continue;
        sg_scene_render_params vp = { .key = v, .width = v->width, .height = v->height,
                                      .flags = SG_SCENE_RENDER_VIEW | (rp->flags & SG_SCENE_RENDER_HIDE_EDITOR_ONLY),
                                      .time = rp->time, .camera_view = k + 1 };
        if (sg_scene_render_ex(s, cmd, &vp) != SG_OK) continue;
        scene_rt* vrt = scene_rt_get(s, v, false);
        if (!vrt || !vrt->valid) continue;
        sg_cmd_image_barrier(cmd, &vrt->hdr, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
        sg_cmd_image_barrier(cmd, &v->published, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
        VkImageCopy c = { .srcSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                          .extent = { v->width, v->height, 1 } };
        vkCmdCopyImage(cmd, vrt->hdr.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, v->published.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &c);
        sg_cmd_image_barrier(cmd, &v->published, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        sg_cmd_image_barrier(cmd, &vrt->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    }
}

static sg_result ensure_view_targets(sg_scene* s, scene_rt* rt)
{
    if (rt->vids.image && rt->vdepth.image) return SG_OK;
    sg_image_desc a = { .width = rt->width, .height = rt->height, .depth = 1, .mips = 1, .layers = 1, .format = FMT_ID,
                        .usage = VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D };
    sg_image_desc b = a;
    b.format = FMT_DEPTH;
    b.usage = VK_IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT;
    sg_result r = sg_image_create(s->ctx, &a, &rt->vids);
    if (!r) r = sg_image_create(s->ctx, &b, &rt->vdepth);
    if (r) { sg_image_destroy(s->ctx, &rt->vids); sg_image_destroy(s->ctx, &rt->vdepth); }
    return r;
}

/* Direct views (after the main opaque pass): for each view a surface may show, a mask pass turns the ids flags into a
   depth that only lets that view's pixels through, the GPU camera stage builds the view's frame constants (a copy of
   the main ones with the view camera; nothing culls in when no pixel was marked), culling fills the lists from it, and
   the sky, the opaque meshes, the hooks' draw_view and the translucent meshes are drawn into the render's hdr. The
   main camera's lists are culled again afterwards (translucent pass). */
static sg_result render_direct_views(sg_scene* s, VkCommandBuffer cmd, scene_rt* rt, const sg_scene_render_params* rp, const sg_bind* binds,
                                uint32_t nb, const void* cull_push, uint32_t cull_push_bytes, uint32_t frame_flags)
{
    if (nb > 64) return sg_fail(SG_ERROR, "scene: too many direct-view bindings");
    sg_result result = ensure_view_targets(s, rt);
    if (result) return result;
    uint32_t w = rt->width, h = rt->height;
    sg_bind vb[64];
    memcpy(vb, binds, nb * sizeof *vb);
    for (uint32_t i = 0; i < nb; i++) if (vb[i].binding == B_FRAME) vb[i].buffer = &s->view_ubo;
    sg_cmd_image_barrier(cmd, &rt->ids, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    vkCmdFillBuffer(cmd, s->camera_gpu.buffer, SCENE_VIEW_FLAGS_OFFSET, 16, 0);
    global_barrier(cmd);
    sg_scene_hook_info info = { rp->key, w, h, &s->view_ubo, rp->flags | SG_SCENE_RENDER_VIEW, &rt->hdr, &rt->vids, &rt->vdepth };
    if (rt->gbuffer) { info.gnormal = &rt->gnormal; info.galbedo = &rt->galbedo; info.gvelocity = &rt->gvelocity;
                       info.prev_color = &rt->prev_hdr; info.prev_depth = &rt->prev_depth; info.view_set = rt->view_set; }
    for (uint32_t k = 0; k < SG_SCENE_VIEWS; k++) {
        if (!(s->direct_views & (1u << k))) continue;
        uint32_t view = k + 1;
        /* a. mask depth: 0 (everything passes) where the view is shown, 1 (near: nothing passes) elsewhere */
        sg_cmd_image_barrier(cmd, &rt->vdepth, VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL);
        {
            VkRenderingAttachmentInfo d = depth_att(&rt->vdepth, true);
            VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { w, h } }, .layerCount = 1,
                                   .pDepthAttachment = &d };
            vkCmdBeginRendering(cmd, &ri);
            set_viewport(cmd, w, h);
            sg_cmd_bind(cmd, &s->viewmask_pipe, binds, nb, &view, 4);
            vkCmdDraw(cmd, 3, 1, 0, 0);
            vkCmdEndRendering(cmd);
        }
        /* b. the view's frame constants: the main ones (lights, sun shadow fit), then the view camera */
        VkBufferCopy fc = { 0, 0, sizeof(scene_frame) + SG_SCENE_FRAME_USER_BYTES };
        vkCmdCopyBuffer(cmd, s->frame_ubo.buffer, s->view_ubo.buffer, 1, &fc);
        global_barrier(cmd);
        uint32_t vflags = frame_flags | SCENE_FLAG_VIEW;
        vkCmdUpdateBuffer(cmd, s->view_ubo.buffer, offsetof(scene_frame, counts) + 12, 4, &vflags);
        global_barrier(cmd);
        uint32_t cp[4] = { 0, view, 1, 0 };
        sg_cmd_dispatch(cmd, &s->camera_pipe, vb, nb, cp, sizeof cp, 1, 1, 1);
        global_barrier(cmd);
        /* c. cull from the view camera */
        reset_lists(s, cmd);
        global_barrier(cmd);
        cull_dispatch(s, cmd, vb, nb, cull_push, cull_push_bytes);
        global_barrier(cmd);
        if ((result = prepare_virtual_camera(s, cmd, rt, k + 1, &info, vb, nb))) return result;
        /* d. sky + opaque (+ the hooks' meshes), then translucent */
        {
            /* G-buffer mode: the view's surfaces write the render's G-buffer where they show (velocity: the view camera's) */
            VkRenderingAttachmentInfo c[5];
            uint32_t nc = opaque_attachments(rt, cmd, &rt->vids, false, true, false, c);
            VkRenderingAttachmentInfo d = depth_att(&rt->vdepth, false);
            VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { w, h } }, .layerCount = 1,
                                   .colorAttachmentCount = nc, .pColorAttachments = c, .pDepthAttachment = &d };
            vkCmdBeginRendering(cmd, &ri);
            set_viewport(cmd, w, h);
            sg_cmd_bind(cmd, &s->sky_view, vb, nb, NULL, 0);
            vkCmdDraw(cmd, 3, 1, 0, 0);
            vkCmdBindIndexBuffer(cmd, s->indices.buffer, 0, VK_INDEX_TYPE_UINT32);
            draw_mesh_list(s, cmd, &s->forward, vb, nb, LIST_OPAQUE);
            draw_mesh_list(s, cmd, &s->forward_2s, vb, nb, LIST_TWO_SIDED);
            for (uint32_t i = 0; i < s->hook_count; i++)
                if (s->hooks[i].draw_view) { set_viewport(cmd, w, h); s->hooks[i].draw_view(s->hooks[i].user, cmd, &info); }
            vkCmdEndRendering(cmd);
        }
        scene_vg_hiz(s, cmd, &rt->vdepth, &s->view_ubo, true);
        sg_cmd_image_barrier(cmd, &rt->vdepth, VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL);
        {
            VkRenderingAttachmentInfo c = color_att(&rt->hdr, false, (VkClearColorValue){ .float32 = { 0 } });
            VkRenderingAttachmentInfo d = depth_att(&rt->vdepth, false);
            VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { w, h } }, .layerCount = 1,
                                   .colorAttachmentCount = 1, .pColorAttachments = &c, .pDepthAttachment = &d };
            vkCmdBeginRendering(cmd, &ri);
            set_viewport(cmd, w, h);
            vkCmdBindIndexBuffer(cmd, s->indices.buffer, 0, VK_INDEX_TYPE_UINT32);
            draw_mesh_list(s, cmd, &s->forward_blend, vb, nb, LIST_TRANSLUCENT);
            vkCmdEndRendering(cmd);
        }
        global_barrier(cmd);
    }
    /* the main camera's lists again (translucent pass, overlays) */
    reset_lists(s, cmd);
    global_barrier(cmd);
    cull_dispatch(s, cmd, binds, nb, cull_push, cull_push_bytes);
    global_barrier(cmd);
    /* Shared indirect lists now belong to the last portal. Rebuild the main camera's translucent cut;
       VIEW suppresses duplicate primary telemetry without changing its camera or draw ownership. */
    info.frame = &s->frame_ubo; info.depth = &rt->depth; info.ids = &rt->ids;
    return prepare_virtual_camera(s, cmd, rt, 0, &info, binds, nb);
}

static sg_result scene_render_inner(sg_scene* s, VkCommandBuffer cmd, const sg_scene_render_params* rp)
{
    if (!rp->key && !(rp->flags & SG_SCENE_RENDER_VIEW)) render_texture_views(s, cmd, rp);   /* first: their own target sets */
    scene_rt* rt = scene_rt_get(s, rp->key, true);
    if (!rt) return sg_fail(SG_ERROR, "scene: no render target slot");
    uint32_t w = rp->width, h = rp->height;
    sg_result r = ensure_opaque_mode(s);
    if (r) return r;
    r = ensure_targets(s, rt, w, h);
    if (r) return r;
    bool bloom = s->env.bloom && s->env.bloom_intensity > 0.0f && !(rp->flags & SG_SCENE_RENDER_VIEW);
    if ((r = ensure_bloom(s, rt, bloom))) return r;
    s->time = rp->time;
    s->anim_now = rp->time;
    scene_frame frame;
    bool explicit_camera = false;
    build_frame(s, rp, &frame, &explicit_camera);
    history_frame(s, rt, &frame, rp->time);

    /* everything before us (gameplay/physics writing sg_instances, last frame's reads) completes first */
    uint32_t profile = sg_game_profile_begin(s->profile_game, cmd, "scene.setup");
    global_barrier(cmd);
    /* animation inputs this flush uploads (clips, skins, per-slot animation, CPU poses, regrown tables): the
       animation passes must run again even in a view render of the same frame */
    bool anim_inputs = s->clips_dirty || s->skel_dirty || s->skin_dirty.lo < s->skin_dirty.hi || s->anim_dirty.lo < s->anim_dirty.hi ||
                       s->upload_count || s->skins_gpu_cap < s->capacity || s->palette_gpu_cap < s->palette_used;
    if (anim_inputs) s->anim_epoch++;
    r = scene_flush(s, cmd);
    if (r) return r;
    ensure_view_set(s, rt);   /* after the flush: the material texture array may have been recreated */
    vkCmdUpdateBuffer(cmd, s->frame_ubo.buffer, 0, sizeof frame, &frame);
    if (s->frame_user && s->frame_user->buffer && s->frame_user->size >= 2u * SG_SCENE_FRAME_USER_BYTES) {
        VkBufferCopy uc = { (rp->flags & SG_SCENE_RENDER_UNROLLED) ? SG_SCENE_FRAME_USER_BYTES : 0u, sizeof(scene_frame), SG_SCENE_FRAME_USER_BYTES };
        vkCmdCopyBuffer(cmd, s->frame_user->buffer, s->frame_ubo.buffer, 1, &uc);
    }
    reset_lists(s, cmd);
    bool variants = s->draw_variants && s->claims.buffer;
    if (variants) vkCmdFillBuffer(cmd, s->claims.buffer, 0, VK_WHOLE_SIZE, 0);
    global_barrier(cmd);

    sg_bind binds[] = {
        { .binding = B_FRAME, .buffer = &s->frame_ubo },
        { .binding = B_INSTANCES, .buffer = &s->instances },
        { .binding = B_MESHES, .buffer = &s->meshes_gpu, .range = (VkDeviceSize)(s->mesh_count ? s->mesh_count : 1) * sizeof(gpu_mesh) },
        { .binding = B_MATERIALS, .buffer = &s->materials_gpu, .range = (VkDeviceSize)(s->material_count ? s->material_count : 1) * sizeof(gpu_material) },
        { .binding = B_LIGHTS, .buffer = &s->lights_gpu },
        { .binding = B_VERTICES, .buffer = &s->vertices },
        { .binding = B_TEXTURES, .image = &s->tex[SCENE_TEX_BASE].gpu, .sampler = s->samp_linear },
        { .binding = B_NORMALTEX, .image = &s->tex[SCENE_TEX_NORMAL].gpu, .sampler = s->samp_linear },
        { .binding = B_ORMTEX, .image = &s->tex[SCENE_TEX_ORM].gpu, .sampler = s->samp_linear },
        { .binding = B_SHADOW, .image = &s->shadow, .sampler = s->samp_nearest },
        { .binding = B_LINES, .buffer = &s->lines_gpu },
        { .binding = B_DRAWS, .buffer = &s->draws },
        { .binding = B_COUNTS, .buffer = &s->counts },
        { .binding = B_HDR, .image = &rt->hdr, .sampler = s->samp_nearest },
        { .binding = B_DEPTH, .image = &rt->depth, .sampler = s->samp_nearest },
        { .binding = B_IDS, .image = &rt->ids, .sampler = s->samp_nearest },
        { .binding = B_OUT_LDR, .image = &rt->color },
        { .binding = B_OUT_LIN, .image = &rt->linear_depth },
        { .binding = B_CAMERA, .buffer = &s->camera_gpu },
        { .binding = B_SUBMESHES, .buffer = &s->submeshes_gpu },
        { .binding = B_DRAWINFO, .buffer = s->draw_info_prev.buffer ? &s->draw_info_prev : &s->draw_info },   /* the cull: cull_dispatch */
        { .binding = B_GIZMOS, .buffer = &s->gizmos_gpu },
        { .binding = B_OVERLAY, .buffer = &s->overlay_gpu },
        { .binding = B_SKINS, .buffer = &s->skins_gpu },
        { .binding = B_SKINVERTS, .buffer = &s->skinverts },
        { .binding = B_SKINMATS, .buffer = &s->skinmats_gpu },
        { .binding = B_JOINTS, .buffer = &s->joints_gpu },
        { .binding = B_POSE, .buffer = &s->pose_gpu },
        { .binding = B_ANIM, .buffer = &s->anim_gpu },
        { .binding = B_SKELETONS, .buffer = &s->skeletons_gpu },
        { .binding = B_JOINTINFO, .buffer = &s->jointinfo_gpu },
        { .binding = B_CLIPS, .buffer = &s->clips_gpu },
        { .binding = B_FRAMES, .buffer = &s->frames_gpu },
        { .binding = B_PREV, .buffer = &s->interp_prev },
        { .binding = B_FONT, .image = &s->font_img, .sampler = s->samp_linear },
        { .binding = B_BLOOM, .image = &rt->hdr, .sampler = s->samp_nearest }, /* valid fallback, unsampled when off */
        { .binding = B_EXPOSURE, .buffer = &rt->exposure },
        /* TAA (G-buffer main views); the HDR stands in elsewhere (valid, unsampled) */
        { .binding = B_VELOCITY, .image = rt->gbuffer ? &rt->gvelocity : &rt->hdr, .sampler = s->samp_nearest },
        { .binding = B_PREVHDR, .image = rt->gbuffer ? &rt->prev_hdr : &rt->hdr, .sampler = s->samp_clamp },
        { .binding = B_TAA, .image = rt->gbuffer ? &rt->taa : &rt->hdr },
    };
    const uint32_t nb = sizeof binds / sizeof binds[0];

    /* -2. render interpolation: draw physics-driven instances between the last two ticks (restored at the end) */
    VkDeviceSize inst_bytes = (VkDeviceSize)s->capacity * sizeof(gpu_instance);
    bool interp = s->interp_valid && s->interp_cap == s->capacity && s->interp_alpha >= 0.0f && s->interp_alpha < 0.999f;
    if (interp) {
        VkBufferCopy c = { 0, 0, inst_bytes };
        vkCmdCopyBuffer(cmd, s->instances.buffer, s->interp_stash.buffer, 1, &c);
        global_barrier(cmd);
        struct { uint32_t capacity; float alpha, snap; uint32_t pad; } ip = { s->capacity, s->interp_alpha, 2.0f, 0 };
        sg_cmd_dispatch(cmd, &s->interp_pipe, binds, nb, &ip, sizeof ip, (s->capacity + 63) / 64, 1, 1);
        global_barrier(cmd);
    }

    /* -1. animation: sample clips into local poses, then joints + skin matrices (only when something is skinned) */
    /* A view render (the editor's Scene view, sg_game_render_view) in the same game frame as the main render, at the
       same clock and with no animation input uploaded since, would compute the same local poses, joints and skin
       matrices again: they are still in their buffers, so it skips both passes (1000 skinned characters: the second
       render's sampling + skinning). SGPU_ANIM_ONCE=0 runs them in every render. */
    static int anim_once_env = -1;
    if (anim_once_env < 0) { const char* e = getenv("SGPU_ANIM_ONCE"); anim_once_env = !(e && e[0] == '0'); }
    bool anim_again = !rp->key || !anim_once_env || !s->anim_done || s->anim_done_epoch != s->anim_epoch || s->anim_done_time != s->anim_now;
    if (s->palette_used && anim_again) {
        s->anim_done = true;
        s->anim_done_epoch = s->anim_epoch;
        s->anim_done_time = s->anim_now;
        struct { float now; uint32_t capacity, clips, pad; } ap = { s->anim_now, s->capacity, s->clip_count, 0 };
        sg_cmd_dispatch(cmd, &s->anim_pipe, binds, nb, &ap, sizeof ap, (s->capacity + 63) / 64, 1, 1);
        global_barrier(cmd);
        uint32_t pp[4] = { s->capacity, s->skeleton_count, 0, 0 };
        sg_cmd_dispatch(cmd, &s->pose_pipe, binds, nb, pp, sizeof pp, (s->capacity + 63) / 64, 1, 1);
        global_barrier(cmd);
    }

    /* 0. GPU camera (sg_camera) -> camera fields of the frame constants, unless an explicit camera is given */
    /* TAA on the main G-buffer view (SGPU_TAA=0 turns it off); an explicit (editor) camera keeps a still projection */
    const char* taa_env = getenv("SGPU_TAA");
    bool taa = rt->gbuffer && !rp->camera_view && !explicit_camera && !(taa_env && taa_env[0] == '0');
    uint32_t cam_push[4] = { explicit_camera && !rp->camera_view ? 1u : 0u, rp->camera_view, rp->camera_view ? 2u : 0u, taa ? 1u : 0u };
    sg_cmd_dispatch(cmd, &s->camera_pipe, binds, nb, cam_push, sizeof cam_push, 1, 1, 1);
    global_barrier(cmd);
    history_camera(s, rt, cmd);
    history_begin(s, rt, cmd);

    /* render hooks: draw claims (custom mesh draws) before culling */
    sg_scene_hook_info hook_info = { rp->key, w, h, &s->frame_ubo, rp->flags, &rt->hdr, &rt->ids, &rt->depth };
    if (rt->gbuffer) { hook_info.gnormal = &rt->gnormal; hook_info.galbedo = &rt->galbedo; hook_info.gvelocity = &rt->gvelocity;
                       hook_info.prev_color = &rt->prev_hdr; hook_info.prev_depth = &rt->prev_depth; hook_info.view_set = rt->view_set; }
    if (variants)
        for (uint32_t i = 0; i < s->hook_count; i++)
            if (s->hooks[i].pre_cull) { s->hooks[i].pre_cull(s->hooks[i].user, cmd, &hook_info); global_barrier(cmd); }

    /* 1. cull */
    sg_game_profile_end(s->profile_game, cmd, profile);
    profile = sg_game_profile_begin(s->profile_game, cmd, "scene.cull");
    bool shadows = s->env.shadows;
    /* level of detail (scene_lod.c): this view's level per slot, for the hysteresis (cull.comp) */
    if (s->lod.on && rt->lod_state_cap < s->capacity) {
        scene_retire_buffer(s, &rt->lod_state);
        rt->lod_state_cap = 0;
        if (sg_buffer_create(s->ctx, (VkDeviceSize)s->capacity * 4, 0, SG_MEM_GPU, &rt->lod_state) == SG_OK) {
            vkCmdFillBuffer(cmd, rt->lod_state.buffer, 0, VK_WHOLE_SIZE, 0);
            global_barrier(cmd);
            rt->lod_state_cap = s->capacity;
        } else memset(&rt->lod_state, 0, sizeof rt->lod_state);
    }
    struct { uint32_t capacity, draw_cap, shadows, flags; uint64_t claims; uint32_t variants; int32_t lod_force;
             uint64_t lod_state; float screen[3], hysteresis; uint32_t lod_on, pad; } push = {
        s->capacity, s->draw_cap, shadows ? 1u : 0u, frame.counts[3], variants ? s->claims.address : 0, variants ? s->draw_variants : 0u,
        s->lod.force, rt->lod_state.buffer ? rt->lod_state.address : 0, { s->lod.screen[0], s->lod.screen[1], s->lod.screen[2] },
        s->lod.hysteresis, s->lod.on ? 1u : 0u, 0 };
    _Static_assert(sizeof push == 64, "cull.comp Push");
    if (s->draw_info_prev.buffer) {   /* last frame's draw_info, before this frame's cull rewrites it (draw_info_prev) */
        VkBufferCopy c = { 0, 0, s->draw_info.size < s->draw_info_prev.size ? s->draw_info.size : s->draw_info_prev.size };
        vkCmdCopyBuffer(cmd, s->draw_info.buffer, s->draw_info_prev.buffer, 1, &c);
        global_barrier(cmd);
    }
    cull_dispatch(s, cmd, binds, nb, &push, sizeof push);
    global_barrier(cmd);

    /* the ray scene (BLAS / TLAS) for this render's drawn transforms; texture views keep the last main render's */
    if (s->ray_requested && !(rp->flags & SG_SCENE_RENDER_VIEW)) {
        sg_game_profile_end(s->profile_game, cmd, profile);
        profile = sg_game_profile_begin(s->profile_game, cmd, "scene.ray_scene");
        scene_ray_update(s, cmd, frame.counts[3]);   /* ends with a full barrier of its own on every path */
    }

    /* render hooks: their uploads and own passes (the frame constants are final now) */
    sg_game_profile_end(s->profile_game, cmd, profile);
    profile = sg_game_profile_begin(s->profile_game, cmd, "scene.prepare");
    for (uint32_t i = 0; i < s->hook_count; i++)
        if (s->hooks[i].prepare) { s->hooks[i].prepare(s->hooks[i].user, cmd, &hook_info); global_barrier(cmd); }
    if (shadows && (r = scene_vg_select(s, cmd, &hook_info, rt, 0, true, false))) return r;

    /* 2. shadow map */
    sg_game_profile_end(s->profile_game, cmd, profile);
    profile = sg_game_profile_begin(s->profile_game, cmd, "scene.shadows");
    sg_cmd_image_barrier(cmd, &s->shadow, VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL);
    {
        VkRenderingAttachmentInfo d = depth_att(&s->shadow, true);
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { s->shadow.width, s->shadow.height } },
                               .layerCount = 1, .pDepthAttachment = &d };
        vkCmdBeginRendering(cmd, &ri);
        if (shadows) {
            set_viewport(cmd, s->shadow.width, s->shadow.height);
            uint32_t draw_profile = sg_game_profile_begin(s->profile_game, cmd, "draw:shadow");
            draw_mesh_list(s, cmd, &s->shadow_pipe, binds, nb, LIST_SHADOW);
            sg_game_profile_end(s->profile_game, cmd, draw_profile);
            for (uint32_t i = 0; i < s->hook_count; i++)
                if (s->hooks[i].draw_shadow) { set_viewport(cmd, s->shadow.width, s->shadow.height); s->hooks[i].draw_shadow(s->hooks[i].user, cmd, &hook_info); }
        }
        vkCmdEndRendering(cmd);
    }
    sg_cmd_image_barrier(cmd, &s->shadow, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    /* the camera's virtual-geometry cut (provisional depth, HiZ, final selection) is its own scope: it isn't shadow work */
    sg_game_profile_end(s->profile_game, cmd, profile);
    profile = sg_game_profile_begin(s->profile_game, cmd, "scene.vg.camera");
    if ((r = prepare_virtual_camera(s, cmd, rt, 0, &hook_info, binds, nb))) return r;

    /* render hooks: own passes that read this render's shadow map (traced draws lit like meshes) */
    bool opaque_first = false;
    for (uint32_t i = 0; i < s->hook_count; i++) opaque_first |= s->hooks[i].draw_opaque != NULL;
    sg_game_profile_end(s->profile_game, cmd, profile);
    profile = sg_game_profile_begin(s->profile_game, cmd, "scene.prepare_lit");
    for (uint32_t i = 0; i < s->hook_count; i++)
        if (!opaque_first && s->hooks[i].prepare_lit) { s->hooks[i].prepare_lit(s->hooks[i].user, cmd, &hook_info); global_barrier(cmd); }

    /* 2b. depth pre-pass: the final camera depth of the opaque meshes, so the opaque pass shades only what is visible.
       The opaque pipelines keep their GREATER_OR_EQUAL test and depth writes: a pre-passed surface passes exactly
       where it is in front (bit-identical positions: the same vertex program), anything it hides is rejected before
       its pixel shader runs, and meshes left out of the pre-pass still depth test and write as before. */
    sg_game_profile_end(s->profile_game, cmd, profile);
    bool prepass = scene_depth_prepass_enabled();
    /* Depth complete: after the pre-pass the camera depth holds the final virtual-geometry cut exactly, so the opaque
       pass shades virtual draws with an EQUAL test and no depth write (alpha-tested leaves get early depth rejection:
       every pixel is shaded once). Unseeded, the pre-pass draws the final cut itself. Seeded, the provisional cut is
       the final one unless a corrective selection added to it (CPU-known: the pre-pass then redraws the cut) or the
       selection overflowed (GPU-decided: the unseed clears the depth and a conditional redraw draws the fallback cut).
       Without conditional rendering a seeded depth is not complete.
       SGPU_DEPTH_EQUAL=0 keeps GREATER_OR_EQUAL. (It was off while the driver crash on boarding was hunted: that crash
       follows the -O autotune's choices, now off by default, autotune.c; with it off this path did not crash.) */
    static int depth_equal_env = -1;
    if (depth_equal_env < 0) { const char* e = getenv("SGPU_DEPTH_EQUAL"); depth_equal_env = !(e && e[0] == '0'); }
    bool depth_complete = false;
    sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL);
    if (prepass) {
        profile = sg_game_profile_begin(s->profile_game, cmd, "scene.depth_prepass");
        bool seeded = s->vg_seeded;
        bool redraw = seeded && depth_equal_env && scene_vg_corrective(s);
        /* The fallback redraw after a selection overflow is gated on the GPU by its draw counts (SG_VG_SELECT_GATE: the
           lists' counts on overflow, else 0), so without an overflow it walks no draws. (Conditional rendering predicated
           the same draws off, but the command processor still walked every predicated list, ~0.5 ms a frame.) */
        bool overflow = seeded && !redraw && depth_equal_env;
        depth_complete = depth_equal_env && (!seeded || redraw || overflow);
        VkRenderingAttachmentInfo d = depth_att(&rt->depth, !seeded);
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { w, h } }, .layerCount = 1,
                               .pDepthAttachment = &d };
        vkCmdBeginRendering(cmd, &ri);
        set_viewport(cmd, w, h);
        VkDeviceSize unseed_offset = 0;
        sg_buffer* unseed = seeded ? scene_vg_unseed_args(s, &unseed_offset) : NULL;
        if (unseed) {
            /* A corrective-pass overflow replaced the cut with the pinned fallback: drop the seeded depth (GPU-decided). */
            sg_cmd_bind(cmd, &s->vg_unseed, NULL, 0, NULL, 0);
            vkCmdDrawIndirect(cmd, unseed->buffer, unseed_offset, 1, 16);
        }
        draw_mesh_list_ex2(s, cmd, &s->vg_depth, binds, nb, LIST_OPAQUE, true, !seeded || redraw);
        draw_mesh_list_ex2(s, cmd, &s->vg_depth_two_sided, binds, nb, LIST_TWO_SIDED, true, !seeded || redraw);
        sg_scene_hook_info prepass_info = hook_info;
        if (seeded && !redraw) prepass_info.flags |= SG_SCENE_RENDER_VG_SEEDED;
        for (uint32_t i = 0; i < s->hook_count; i++) if (s->hooks[i].draw_prepass) {
            set_viewport(cmd, w, h);
            s->hooks[i].draw_prepass(s->hooks[i].user, cmd, &prepass_info);
        }
        if (overflow) {
            /* Only when the selection overflowed (gated counts): the unseed cleared the provisional cut, draw the fallback cut. */
            draw_mesh_list_ex3(s, cmd, &s->vg_depth, binds, nb, LIST_OPAQUE, false, true, true);
            draw_mesh_list_ex3(s, cmd, &s->vg_depth_two_sided, binds, nb, LIST_TWO_SIDED, false, true, true);
            sg_scene_hook_info overflow_info = hook_info;
            overflow_info.flags |= SG_SCENE_RENDER_VG_ONLY;
            for (uint32_t i = 0; i < s->hook_count; i++) if (s->hooks[i].draw_prepass) {
                set_viewport(cmd, w, h);
                s->hooks[i].draw_prepass(s->hooks[i].user, cmd, &overflow_info);
            }
        }
        vkCmdEndRendering(cmd);
        global_barrier(cmd);
        sg_game_profile_end(s->profile_game, cmd, profile);
    }

    /* 3. sky + opaque */
    profile = sg_game_profile_begin(s->profile_game, cmd, "scene.opaque");
    {
        VkRenderingAttachmentInfo c[5];
        uint32_t nc = opaque_attachments(rt, cmd, &rt->ids, true, true, true, c);
        VkRenderingAttachmentInfo d = depth_att(&rt->depth, !prepass);
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { w, h } }, .layerCount = 1,
                               .colorAttachmentCount = nc, .pColorAttachments = c, .pDepthAttachment = &d };
        vkCmdBeginRendering(cmd, &ri);
        set_viewport(cmd, w, h);
        uint32_t draw_profile = sg_game_profile_begin(s->profile_game, cmd, "draw:sky");
        sg_cmd_bind(cmd, &s->sky, binds, nb, NULL, 0);
        vkCmdDraw(cmd, 3, 1, 0, 0);
        sg_game_profile_end(s->profile_game, cmd, draw_profile);
        draw_profile = sg_game_profile_begin(s->profile_game, cmd, "draw:forward");
        vkCmdBindIndexBuffer(cmd, s->indices.buffer, 0, VK_INDEX_TYPE_UINT32);
        draw_mesh_list(s, cmd, &s->forward, binds, nb, LIST_OPAQUE);
        draw_mesh_list(s, cmd, &s->forward_2s, binds, nb, LIST_TWO_SIDED);
        sg_game_profile_end(s->profile_game, cmd, draw_profile);
        sg_scene_hook_info opaque_info = hook_info;
        if (depth_complete) opaque_info.flags |= SG_SCENE_RENDER_DEPTH_COMPLETE;
        for (uint32_t i = 0; i < s->hook_count; i++) {
            void (*draw)(void*, VkCommandBuffer, const sg_scene_hook_info*) = opaque_first ? s->hooks[i].draw_opaque : s->hooks[i].draw;
            if (draw) { set_viewport(cmd, w, h); draw(s->hooks[i].user, cmd, &opaque_info); }
        }
        vkCmdEndRendering(cmd);
    }
    /* deferred mesh pixels: their capture (depth tested against the opaque pass) and fullscreen resolve */
    for (uint32_t i = 0; i < s->hook_count; i++)
        if (s->hooks[i].draw_deferred) s->hooks[i].draw_deferred(s->hooks[i].user, cmd, &hook_info);

    if (opaque_first) {
        sg_game_profile_end(s->profile_game, cmd, profile);
        profile = sg_game_profile_begin(s->profile_game, cmd, "scene.prepare_lit");
        sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        hook_info.flags |= SG_SCENE_RENDER_OPAQUE_READY;
        for (uint32_t i = 0; i < s->hook_count; i++)
            if (s->hooks[i].prepare_lit) { s->hooks[i].prepare_lit(s->hooks[i].user, cmd, &hook_info); global_barrier(cmd); }
        sg_game_profile_end(s->profile_game, cmd, profile);
        profile = sg_game_profile_begin(s->profile_game, cmd, "scene.trace_resolve");
        sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL);
        VkRenderingAttachmentInfo c[5];
        uint32_t nc = opaque_attachments(rt, cmd, &rt->ids, false, false, false, c);
        VkRenderingAttachmentInfo d = depth_att(&rt->depth, false);
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { w, h } }, .layerCount = 1,
                               .colorAttachmentCount = nc, .pColorAttachments = c, .pDepthAttachment = &d };
        vkCmdBeginRendering(cmd, &ri);
        for (uint32_t i = 0; i < s->hook_count; i++)
            if (s->hooks[i].draw) { set_viewport(cmd, w, h); s->hooks[i].draw(s->hooks[i].user, cmd, &hook_info); }
        vkCmdEndRendering(cmd);
        hook_info.flags &= ~SG_SCENE_RENDER_OPAQUE_READY;
    }

    /* 3b. direct views: the scene again from each view camera, into the pixels marked for it (depth 1) */
    scene_vg_hiz(s, cmd, &rt->depth, &s->frame_ubo, true);
    sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL);
    sg_game_profile_end(s->profile_game, cmd, profile);
    if (s->direct_views && !(rp->flags & SG_SCENE_RENDER_VIEW)) {
        global_barrier(cmd);
        if ((r = render_direct_views(s, cmd, rt, rp, binds, nb, &push, sizeof push, frame.counts[3]))) return r;
    }

    /* 3c. G-buffer mode: the G-buffer is complete (opaque, traced, direct views); the hooks' after_opaque compute
       passes read it with hdr and depth (AfterOpaque kernels), then everything goes back to attachments */
    gbuffer_readable(rt, cmd);
    if (rt->gbuffer && !(rp->flags & SG_SCENE_RENDER_VIEW)) {
        bool any = false;
        for (uint32_t i = 0; i < s->hook_count; i++) any |= s->hooks[i].after_opaque != NULL;
        if (any) {
            profile = sg_game_profile_begin(s->profile_game, cmd, "scene.after_opaque");
            sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
            sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
            global_barrier(cmd);
            for (uint32_t i = 0; i < s->hook_count; i++)
                if (s->hooks[i].after_opaque) { s->hooks[i].after_opaque(s->hooks[i].user, cmd, &hook_info); global_barrier(cmd); }
            sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
            sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL);
            sg_game_profile_end(s->profile_game, cmd, profile);
        }
    }

    /* 4. translucent + overlays (blended into HDR, depth tested, no depth write) */
    profile = sg_game_profile_begin(s->profile_game, cmd, "scene.translucent");
    {
        VkRenderingAttachmentInfo c = color_att(&rt->hdr, false, (VkClearColorValue){ .float32 = { 0 } });
        VkRenderingAttachmentInfo d = depth_att(&rt->depth, false);
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { w, h } }, .layerCount = 1,
                               .colorAttachmentCount = 1, .pColorAttachments = &c, .pDepthAttachment = &d };
        vkCmdBeginRendering(cmd, &ri);
        set_viewport(cmd, w, h);
        vkCmdBindIndexBuffer(cmd, s->indices.buffer, 0, VK_INDEX_TYPE_UINT32);
        draw_mesh_list(s, cmd, &s->forward_blend, binds, nb, LIST_TRANSLUCENT);
        if (rp->overlays & SG_SCENE_OVERLAY_GRID) {
            sg_cmd_bind(cmd, &s->grid, binds, nb, NULL, 0);
            vkCmdDraw(cmd, 3, 1, 0, 0);
        }
        if ((rp->overlays & SG_SCENE_OVERLAY_LINES) && s->line_count) {
            float xray = 0.25f, full = 1.0f;
            sg_cmd_bind(cmd, &s->lines_xray, binds, nb, &xray, 4);
            vkCmdDraw(cmd, s->line_count * 2, 1, 0, 0);
            sg_cmd_bind(cmd, &s->lines_pipe, binds, nb, &full, 4);
            vkCmdDraw(cmd, s->line_count * 2, 1, 0, 0);
        }
        if ((rp->overlays & SG_SCENE_OVERLAY_GIZMOS) && s->gizmo_count) {
            sg_cmd_bind(cmd, &s->gizmo_depth_pipe, binds, nb, NULL, 0);
            for (uint32_t i = 0; i < s->gizmo_count; i++) {
                if (s->gizmo_top[i]) continue;
                uint32_t mi = s->gizmo_mesh[s->gizmo_shape[i] & 3];
                if (mi >= s->mesh_count || !s->meshes[mi].uploaded) continue;
                const scene_mesh* m = &s->meshes[mi];
                vkCmdDrawIndexed(cmd, m->index_count, 1, m->idx_offset, (int32_t)m->vtx_offset, i);
            }
        }
        if ((rp->overlays & SG_SCENE_OVERLAY_EDITOR) && (s->overlay_bcount || s->text_bcount) && s->overlay_gpu.buffer) {
            /* batches in submission order, then the text (glyph records after the overlay's vertices); each is depth
               tested or on top */
            for (uint32_t i = 0; i < s->overlay_bcount + s->text_bcount; i++) {
                bool text = i >= s->overlay_bcount;
                const scene_overlay_batch* ob = text ? &s->text_batches[i - s->overlay_bcount] : &s->overlay_batches[i];
                uint32_t verts = ob->primitive == 1 ? ob->count : ob->primitive == 0 ? (ob->count / 2) * 6
                               : ob->primitive == 3 ? (ob->count / 4) * 6 : ob->count * 6;
                if (!verts) continue;
                struct { uint32_t primitive, first, flags; float width, bias; int32_t texture; float sprite; uint32_t pad; } push = {
                    ob->primitive, ob->first + (text ? s->overlay_vcount : 0), ob->flags, ob->width, ob->bias, ob->texture, ob->sprite_size, 0 };
                sg_cmd_bind(cmd, (ob->flags & SG_OVERLAY_ON_TOP) ? &s->overlay_top_pipe : &s->overlay_depth_pipe, binds, nb, &push, sizeof push);
                vkCmdDraw(cmd, verts, 1, 0, 0);
            }
        }
        vkCmdEndRendering(cmd);
    }

    /* 5. composite (after the post hooks: screen-space passes over the lit HDR) */
    sg_game_profile_end(s->profile_game, cmd, profile);
    profile = sg_game_profile_begin(s->profile_game, cmd, "scene.post");
    sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    for (uint32_t i = 0; i < s->hook_count; i++)
        if (s->hooks[i].post) {
            global_barrier(cmd);
            s->hooks[i].post(s->hooks[i].user, cmd, &hook_info);
            global_barrier(cmd);
            sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
            sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        }
    for (uint32_t i = 0; i < s->hook_count; i++)
        if (s->hooks[i].post_late) {
            global_barrier(cmd);
            s->hooks[i].post_late(s->hooks[i].user, cmd, &hook_info);
            global_barrier(cmd);
            sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
            sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        }
    /* TAA: the jittered render into the reprojected history, back into the HDR (bloom, the history copy and the
       composite then see the resolved image; the copy makes it the next render's history). */
    if (taa) {
        uint32_t taa_profile = sg_game_profile_begin(s->profile_game, cmd, "scene.taa");   /* its own token: scene.post stays open */
        global_barrier(cmd);
        sg_cmd_image_barrier(cmd, &rt->gvelocity, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        sg_cmd_image_barrier(cmd, &rt->prev_hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        sg_cmd_image_barrier(cmd, &rt->taa, VK_IMAGE_LAYOUT_GENERAL);
        uint32_t tp[4] = { rt->prev_images_ok && rt->taa_history ? 1u : 0u, 0, 0, 0 };
        sg_cmd_dispatch(cmd, &s->taa_pipe, binds, nb, tp, sizeof tp, (w + 7) / 8, (h + 7) / 8, 1);
        VkImageCopy tc = { .srcSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                           .extent = { rt->width, rt->height, 1 } };
        sg_cmd_image_barrier(cmd, &rt->taa, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
        sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
        vkCmdCopyImage(cmd, rt->taa.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, rt->hdr.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &tc);
        sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        rt->taa_history = true;
        sg_game_profile_end(s->profile_game, cmd, taa_profile);
    } else rt->taa_history = false;
    /* All post hooks have finished, including particles. Bloom reads the completed HDR but never rewrites it;
       published texture-view HDR remains unbloomed, and screen UI is added after the final composite. */
    float bloom_intensity = bloom ? s->env.bloom_intensity : 0.0f;
    sg_game_profile_end(s->profile_game, cmd, profile);
    if (bloom) {
        profile = sg_game_profile_begin(s->profile_game, cmd, "scene.bloom");
        sg_image* result = record_bloom(s, rt, cmd);
        for (uint32_t i = 0; i < nb; i++)
            if (binds[i].binding == B_BLOOM) { binds[i].image = result; binds[i].sampler = s->samp_bloom; }
        sg_game_profile_end(s->profile_game, cmd, profile);
    }
    history_images(rt, cmd);   /* G-buffer mode: the final HDR / depth become the previous ones */
    /* On-top editor handles belong above water/particles and outside TAA/history.
       Draw after bloom and history capture, so moving handles leave no trails. */
    if ((rp->overlays & SG_SCENE_OVERLAY_GIZMOS) && s->gizmo_count) {
        sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
        sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL);
        VkRenderingAttachmentInfo c = color_att(&rt->hdr, false, (VkClearColorValue){ .float32 = { 0 } });
        VkRenderingAttachmentInfo d = depth_att(&rt->depth, false);
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { w, h } }, .layerCount = 1,
            .colorAttachmentCount = 1, .pColorAttachments = &c, .pDepthAttachment = &d };
        vkCmdBeginRendering(cmd, &ri);
        set_viewport(cmd, w, h);
        vkCmdBindIndexBuffer(cmd, s->indices.buffer, 0, VK_INDEX_TYPE_UINT32);
        sg_cmd_bind(cmd, &s->gizmo_top_pipe, binds, nb, NULL, 0);
        for (uint32_t i = 0; i < s->gizmo_count; i++) {
            if (!s->gizmo_top[i]) continue;
            uint32_t mi = s->gizmo_mesh[s->gizmo_shape[i] & 3];
            if (mi >= s->mesh_count || !s->meshes[mi].uploaded) continue;
            const scene_mesh* m = &s->meshes[mi];
            vkCmdDrawIndexed(cmd, m->index_count, 1, m->idx_offset, (int32_t)m->vtx_offset, i);
        }
        vkCmdEndRendering(cmd);
        sg_cmd_image_barrier(cmd, &rt->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    }

    profile = sg_game_profile_begin(s->profile_game, cmd, "scene.composite");
    sg_cmd_image_barrier(cmd, &rt->ids, VK_IMAGE_LAYOUT_GENERAL);
    sg_cmd_image_barrier(cmd, &rt->color, VK_IMAGE_LAYOUT_GENERAL);
    sg_cmd_image_barrier(cmd, &rt->linear_depth, VK_IMAGE_LAYOUT_GENERAL);
    /* auto-exposure: meter this render's finished HDR (every 4th pixel each way) and adapt the view's scale */
    bool auto_exposure = s->env.auto_exposure;
    if (auto_exposure) {
        if (!rt->exposure_cleared) {
            vkCmdFillBuffer(cmd, rt->exposure.buffer, 0, VK_WHOLE_SIZE, 0);
            rt->exposure_cleared = true;
            rt->exposure_time = rp->time;
            global_barrier(cmd);
        }
        const float min_ev = -14.0f, ev_range = 20.0f;
        struct { float pre, min_ev, ev_range; uint32_t step; } hp = { fmaxf(s->env.exposure, 0.0f), min_ev, ev_range, 4 };
        sg_cmd_dispatch(cmd, &s->exposure_hist_pipe, binds, nb, &hp, sizeof hp, (w / 4 + 16) / 16, (h / 4 + 16) / 16, 1);
        global_barrier(cmd);
        float dt = fminf(fmaxf(rp->time - rt->exposure_time, 0.0f), 0.25f);
        rt->exposure_time = rp->time;
        struct { float min_ev, ev_range, key, dt, min_adapt, max_adapt, up, down, low, high, dark_adapt; } ap = {
            min_ev, ev_range, s->env.ae_key, dt, s->env.ae_min_ev, s->env.ae_max_ev, s->env.ae_speed_up, s->env.ae_speed_down,
            0.5f, 0.95f, s->env.ae_dark_adapt };
        sg_cmd_dispatch(cmd, &s->exposure_adapt_pipe, binds, nb, &ap, sizeof ap, 1, 1, 1);
        global_barrier(cmd);
    }
    struct { float intensity; uint32_t tonemap, auto_exposure; float saturation; } cp = {
        bloom_intensity, (uint32_t)s->env.tonemap, auto_exposure ? 1u : 0u, s->env.tonemap_saturation };
    sg_cmd_dispatch(cmd, &s->composite, binds, nb, &cp, sizeof cp, (w + 7) / 8, (h + 7) / 8, 1);
    sg_cmd_image_barrier(cmd, &rt->color, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, &rt->linear_depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_game_profile_end(s->profile_game, cmd, profile);
    /* render hooks: drawing over the finished image (screen UI) */
    sg_image* shown = &rt->color;
    if (rp->full_width > w || rp->full_height > h) {
        sg_image* full = stretch(s, rt, cmd, rp->full_width, rp->full_height);
        if (full) { shown = full; hook_info.width = full->width; hook_info.height = full->height; }
    } else if (rt->full.image) scene_retire_image(s, &rt->full);
    rt->targets.color = shown;
    hook_info.color = shown;
    hook_info.overlays = rp->overlays;
    for (uint32_t i = 0; i < s->hook_count; i++)
        if (s->hooks[i].final) {
            global_barrier(cmd);
            s->hooks[i].final(s->hooks[i].user, cmd, &hook_info);
            sg_cmd_image_barrier(cmd, shown, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        }

    /* 6. async pick */
    if (rt->pick_pending) {
        rt->pick_pending = false;
        VkDeviceSize off = (VkDeviceSize)rt->readback_slot * 16;
        if (rt->pick_x < w && rt->pick_y < h) {
            VkBufferImageCopy c = { .bufferOffset = off, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                                    .imageOffset = { (int32_t)rt->pick_x, (int32_t)(h - 1 - rt->pick_y), 0 }, .imageExtent = { 1, 1, 1 } };
            vkCmdCopyImageToBuffer(cmd, rt->ids.image, VK_IMAGE_LAYOUT_GENERAL, s->readback.buffer, 1, &c);
            /* the depth under the pixel (word 2): world position for placing things on surfaces */
            VkImageLayout keep = rt->depth.layout;
            sg_cmd_image_barrier(cmd, &rt->depth, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
            VkBufferImageCopy dc = c;
            dc.bufferOffset = off + 8;
            dc.imageSubresource.aspectMask = VK_IMAGE_ASPECT_DEPTH_BIT;
            vkCmdCopyImageToBuffer(cmd, rt->depth.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, s->readback.buffer, 1, &dc);
            if (keep != VK_IMAGE_LAYOUT_UNDEFINED) sg_cmd_image_barrier(cmd, &rt->depth, keep);
        } else {
            uint32_t zero[4] = { 0 };
            vkCmdUpdateBuffer(cmd, s->readback.buffer, off, 16, zero);
        }
        {
            float vp[16];
            m4_mul(vp, frame.proj, frame.view);
            if (!m4_invert(vp, rt->pick_inv_vp)) memset(rt->pick_inv_vp, 0, sizeof rt->pick_inv_vp);
            rt->pick_w = w;
            rt->pick_h = h;
        }
        rt->pick_recorded = true;
        rt->pick_frame = s->frame_index;
    }
    global_barrier(cmd);
    history_end(s, rt, cmd, rp->time);   /* before the real transforms come back: the drawn ones are the history */
    if (interp) {   /* gameplay and physics see the real transforms again */
        VkBufferCopy c = { 0, 0, inst_bytes };
        vkCmdCopyBuffer(cmd, s->interp_stash.buffer, s->instances.buffer, 1, &c);
        global_barrier(cmd);
    }
    memcpy(rt->view, frame.view, 64);
    memcpy(rt->proj, frame.proj, 64);
    rt->last_render = ++s->frame_index;
    rt->rendered = true;
    return SG_OK;
}

sg_result sg_scene_render_ex(sg_scene* s, VkCommandBuffer cmd, const sg_scene_render_params* rp)
{
    if (!s || !cmd || !rp || !rp->width || !rp->height) return sg_fail(SG_ERROR_INVALID_ARG, "sg_scene_render: bad arguments");
    /* a progressive load: nothing is drawn until every pipeline is there (the game's own passes, its loading screen
       through iLoadDone / iLoadTotal, go on); a failure is logged once and the scene stays empty */
    if (!s->pipelines_ready) {
        int st = sg_scene_loading_poll(s, NULL, NULL);
        /* headless (tests, recordings: a frame count is a promise of pictures) waits for them at the first render
           instead; SGPU_SCENE_WAIT=1 / 0 says so either way */
        const char* we = getenv("SGPU_SCENE_WAIT");
        bool wait = we && we[0] ? we[0] == '1' : (s->ctx->flags & SG_CONTEXT_HEADLESS) != 0;
        while (st == 0 && wait) { Sleep(1); st = sg_scene_loading_poll(s, NULL, NULL); }
        if (st <= 0) return SG_OK;
    }
    bool outer = !scene_vg_frame_active(s);
    if (outer) {
        scene_collect_garbage(s, false);
        sg_result r = scene_vg_flush(s, cmd);
        if (r) return r;
        scene_vg_begin_frame(s, cmd);
    }
    sg_result result = scene_render_inner(s, cmd, rp);
    if (outer) {
        if (result) scene_vg_abort_frame(s);
        else scene_vg_end_frame(s, cmd);
    }
    return result;
}

sg_result sg_scene_render(sg_scene* s, VkCommandBuffer cmd, uint32_t w, uint32_t h, float time)
{
    if (!s) return sg_fail(SG_ERROR_INVALID_ARG, "null scene");
    uint32_t overlays = s->overlays | (s->runtime_overlay_text ? SG_SCENE_OVERLAY_EDITOR : 0u);
    sg_scene_render_params p = { .key = NULL, .width = w, .height = h, .overlays = overlays, .time = time };
    if (s->render_scale > 0 && s->render_scale < 1) {
        p.full_width = w; p.full_height = h;
        p.width = (uint32_t)((float)w * s->render_scale + 0.5f); p.height = (uint32_t)((float)h * s->render_scale + 0.5f);
        if (p.width < 16) p.width = w < 16 ? w : 16;
        if (p.height < 16) p.height = h < 16 ? h : 16;
    }
    return sg_scene_render_ex(s, cmd, &p);
}
void sg_scene_set_render_scale(sg_scene* s, float scale) { if (s) s->render_scale = scale >= 1 || !(scale > 0) ? 0 : scale < 0.25f ? 0.25f : scale; }

/* ------------------------------------------------------------------ render hooks */

sg_result sg_scene_add_hook(sg_scene* s, const sg_scene_hook* hook)
{
    if (!s || !hook) return sg_fail(SG_ERROR_INVALID_ARG, "sg_scene_add_hook: null argument");
    for (uint32_t i = 0; i < s->hook_count; i++) if (s->hooks[i].user == hook->user) { s->hooks[i] = *hook; return SG_OK; }
    if (s->hook_count >= SCENE_MAX_HOOKS) return sg_fail(SG_ERROR, "scene: too many render hooks");
    s->hooks[s->hook_count++] = *hook;
    return SG_OK;
}

void sg_scene_remove_hook(sg_scene* s, void* user)
{
    if (!s) return;
    uint32_t n = 0;
    for (uint32_t i = 0; i < s->hook_count; i++) if (s->hooks[i].user != user) s->hooks[n++] = s->hooks[i];
    s->hook_count = n;
}

/* ------------------------------------------------------------------ picking / editor state */

static void invalidate_readback(sg_scene* s)
{
    VkMappedMemoryRange range = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = s->readback.memory, .offset = 0, .size = VK_WHOLE_SIZE };
    vkInvalidateMappedMemoryRanges(s->ctx->device, 1, &range);
}

/* copies the id rectangle (top-left origin, clamped) of a target into a host buffer; ids bottom-up rows */
static sg_result read_ids(sg_scene* s, scene_rt* rt, uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1, sg_buffer* out,
                          uint32_t* w_out, uint32_t* h_out)
{
    if (x1 > rt->width) x1 = rt->width;
    if (y1 > rt->height) y1 = rt->height;
    if (x0 >= x1 || y0 >= y1) { *w_out = *h_out = 0; return SG_OK; }
    uint32_t w = x1 - x0, h = y1 - y0;
    sg_result r = sg_buffer_create(s->ctx, (VkDeviceSize)w * h * 8, 0, SG_MEM_READBACK, out);
    if (r) return r;
    VkCommandBuffer cmd;
    r = sg_immediate_begin(s->ctx, &cmd);
    if (r) { sg_buffer_destroy(s->ctx, out); return r; }
    global_barrier(cmd);
    if (rt->ids.layout != VK_IMAGE_LAYOUT_GENERAL) sg_cmd_image_barrier(cmd, &rt->ids, VK_IMAGE_LAYOUT_GENERAL);
    VkBufferImageCopy c = { .bufferOffset = 0, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                            .imageOffset = { (int32_t)x0, (int32_t)(rt->height - y1), 0 }, .imageExtent = { w, h, 1 } };
    vkCmdCopyImageToBuffer(cmd, rt->ids.image, VK_IMAGE_LAYOUT_GENERAL, out->buffer, 1, &c);
    global_barrier(cmd);
    r = sg_immediate_end(s->ctx, cmd);
    if (r) { sg_buffer_destroy(s->ctx, out); return r; }
    VkMappedMemoryRange range = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = out->memory, .offset = 0, .size = VK_WHOLE_SIZE };
    vkInvalidateMappedMemoryRanges(s->ctx->device, 1, &range);
    *w_out = w; *h_out = h;
    return SG_OK;
}

sg_result sg_scene_pick_view(sg_scene* s, const void* key, uint32_t x, uint32_t y, uint32_t* id)
{
    if (!s || !id) return sg_fail(SG_ERROR_INVALID_ARG, "sg_scene_pick: null argument");
    *id = 0;
    scene_rt* rt = scene_rt_get(s, key, false);
    if (!rt || !rt->rendered || x >= rt->width || y >= rt->height) return SG_OK;
    sg_buffer b;
    uint32_t w, h;
    sg_result r = read_ids(s, rt, x, y, x + 1, y + 1, &b, &w, &h);
    if (r || !w) return r;
    *id = ((const uint32_t*)b.mapped)[0];
    sg_buffer_destroy(s->ctx, &b);
    return SG_OK;
}
sg_result sg_scene_pick(sg_scene* s, uint32_t x, uint32_t y, uint32_t* id) { return sg_scene_pick_view(s, NULL, x, y, id); }

sg_result sg_scene_pick_rect(sg_scene* s, const void* key, uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1,
                             uint32_t* ids, uint32_t max_ids, uint32_t* count)
{
    if (!s || !count) return sg_fail(SG_ERROR_INVALID_ARG, "null argument");
    *count = 0;
    scene_rt* rt = scene_rt_get(s, key, false);
    if (!rt || !rt->rendered) return SG_OK;
    if (x1 < x0) { uint32_t t = x0; x0 = x1; x1 = t; }
    if (y1 < y0) { uint32_t t = y0; y0 = y1; y1 = t; }
    sg_buffer b;
    uint32_t w, h;
    sg_result r = read_ids(s, rt, x0, y0, x1, y1, &b, &w, &h);
    if (r || !w) return r;
    /* unique ids via a small open-addressing set */
    uint32_t cap = 256;
    while (cap < w * h * 2 && cap < (1u << 22)) cap *= 2;
    uint32_t* set = calloc(cap, 4);
    if (!set) { sg_buffer_destroy(s->ctx, &b); return sg_fail(SG_ERROR, "out of memory"); }
    const uint32_t* px = b.mapped;
    uint32_t n = 0;
    for (size_t i = 0; i < (size_t)w * h; i++) {
        uint32_t v = px[i * 2];
        if (!v) continue;
        uint32_t k = (v * 2654435761u) & (cap - 1);
        while (set[k] && set[k] != v) k = (k + 1) & (cap - 1);
        if (set[k]) continue;
        set[k] = v;
        if (ids && n < max_ids) ids[n] = v;
        n++;
    }
    *count = ids ? (n < max_ids ? n : max_ids) : n;
    free(set);
    sg_buffer_destroy(s->ctx, &b);
    return SG_OK;
}

void sg_scene_pick_view_async(sg_scene* s, const void* key, uint32_t x, uint32_t y)
{
    scene_rt* rt = s ? scene_rt_get(s, key, true) : NULL;
    if (!rt) return;
    rt->pick_pending = true;
    rt->pick_x = x;
    rt->pick_y = y;
}
void sg_scene_pick_async(sg_scene* s, uint32_t x, uint32_t y) { sg_scene_pick_view_async(s, NULL, x, y); }

sg_result sg_scene_pick_view_poll(sg_scene* s, const void* key, uint32_t* id)
{
    if (!s || !id) return sg_fail(SG_ERROR_INVALID_ARG, "null argument");
    scene_rt* rt = scene_rt_get(s, key, false);
    if (!rt || !rt->pick_recorded || s->frame_index < rt->pick_frame + 1 + SG_FRAMES_IN_FLIGHT) return 1;
    invalidate_readback(s);
    *id = ((const uint32_t*)s->readback.mapped)[rt->readback_slot * 4];
    rt->pick_recorded = false;
    return SG_OK;
}
sg_result sg_scene_pick_poll(sg_scene* s, uint32_t* id) { return sg_scene_pick_view_poll(s, NULL, id); }

sg_result sg_scene_pick_view_poll_hit(sg_scene* s, const void* key, uint32_t* id, float* depth, float position[3], bool* hit)
{
    if (!s || !id || !depth || !position || !hit) return sg_fail(SG_ERROR_INVALID_ARG, "null argument");
    scene_rt* rt = scene_rt_get(s, key, false);
    if (!rt || !rt->pick_recorded || s->frame_index < rt->pick_frame + 1 + SG_FRAMES_IN_FLIGHT) return 1;
    invalidate_readback(s);
    const uint32_t* w = (const uint32_t*)s->readback.mapped + rt->readback_slot * 4;
    *id = w[0];
    memcpy(depth, &w[2], 4);
    rt->pick_recorded = false;
    *hit = false;
    memset(position, 0, 12);
    /* reverse-Z: 0 = nothing drawn (sky, far plane) */
    if (!(*depth > 0.0f) || rt->pick_x >= rt->pick_w || rt->pick_y >= rt->pick_h) return SG_OK;
    float x = ((float)rt->pick_x + 0.5f) / (float)rt->pick_w * 2.0f - 1.0f;
    float y = 1.0f - ((float)rt->pick_y + 0.5f) / (float)rt->pick_h * 2.0f;
    const float* m = rt->pick_inv_vp;
    float c[4] = { x, y, *depth, 1.0f }, o[4];
    for (int i = 0; i < 4; i++) o[i] = m[i] * c[0] + m[4 + i] * c[1] + m[8 + i] * c[2] + m[12 + i] * c[3];
    if (fabsf(o[3]) < 1e-20f) return SG_OK;
    for (int i = 0; i < 3; i++) position[i] = o[i] / o[3];
    *hit = true;
    return SG_OK;
}

void sg_scene_set_selection(sg_scene* s, const uint32_t* ids, uint32_t count)
{
    if (!s) return;
    memset(s->selection, 0, sizeof s->selection);
    for (uint32_t i = 0; i < count && i < 8; i++) s->selection[i] = ids[i];
}

void sg_scene_set_overlays(sg_scene* s, uint32_t flags) { if (s) s->overlays = flags; }
uint32_t sg_scene_get_overlays(sg_scene* s) { return s ? s->overlays : 0; }

sg_result sg_scene_set_lines(sg_scene* s, const sg_scene_line* lines, uint32_t count)
{
    if (!s) return sg_fail(SG_ERROR_INVALID_ARG, "null scene");
    if (count > SCENE_MAX_LINES) count = SCENE_MAX_LINES;
    if (count) {
        sg_scene_line* p = realloc(s->lines, (size_t)count * sizeof *p);
        if (!p) return sg_fail(SG_ERROR, "out of memory");
        memcpy(p, lines, (size_t)count * sizeof *p);
        s->lines = p;
    }
    s->line_count = count;
    s->lines_dirty = true;
    return SG_OK;
}

/* ------------------------------------------------------------------ stats / readback */

sg_result sg_scene_get_stats(sg_scene* s, sg_scene_stats* o)
{
    if (!s || !o) return sg_fail(SG_ERROR_INVALID_ARG, "null argument");
    memset(o, 0, sizeof *o);
    o->entities = s->entity_count;
    o->instance_capacity = s->capacity;
    for (uint32_t i = 0; i < s->mesh_count; i++)
        if (s->meshes[i].alive && !s->meshes[i].internal) { o->meshes++; o->vertices += s->meshes[i].vertex_count; o->indices += s->meshes[i].index_count; }
    for (uint32_t i = 0; i < s->material_count; i++) if (s->materials[i].alive) o->materials++;
    o->lights = s->light_count;
    for (int k = 0; k < SCENE_TEX_KINDS; k++)
        for (uint32_t i = 0; i < s->tex[k].count; i++) if (s->tex[k].items[i].alive) o->textures++;
    uint32_t c[4] = { 0 };
    sg_result r = sg_immediate_download(s->ctx, &s->counts, 0, c, 16);
    if (r) return r;
    o->drawn = c[0] + c[1] + c[2];
    o->shadow_drawn = c[3];
    return SG_OK;
}

static uint32_t texel_bytes(VkFormat f)
{
    return f == FMT_HDR || f == FMT_ID || f == VK_FORMAT_R16G16B16A16_UNORM ? 8 : 4;
}

sg_result sg_scene_read_target(sg_scene* s, const sg_image* target, void* dst, size_t bytes)
{
    if (!s || !target || !dst) return sg_fail(SG_ERROR_INVALID_ARG, "null argument");
    sg_image* img = (sg_image*)target;
    size_t need = (size_t)img->width * img->height * texel_bytes(img->format);
    if (bytes < need) return sg_fail(SG_ERROR_INVALID_ARG, "read_target: %zu bytes given, %zu needed", bytes, need);
    sg_buffer staging;
    sg_result r = sg_buffer_create(s->ctx, need, 0, SG_MEM_READBACK, &staging);
    if (r) return r;
    VkCommandBuffer cmd;
    r = sg_immediate_begin(s->ctx, &cmd);
    if (!r) {
        VkImageLayout prev = img->layout;
        global_barrier(cmd);
        sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
        VkImageAspectFlags aspect = img->format == FMT_DEPTH ? VK_IMAGE_ASPECT_DEPTH_BIT : VK_IMAGE_ASPECT_COLOR_BIT;
        VkBufferImageCopy c = { .imageSubresource = { aspect, 0, 0, 1 }, .imageExtent = { img->width, img->height, 1 } };
        vkCmdCopyImageToBuffer(cmd, img->image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, staging.buffer, 1, &c);
        if (prev != VK_IMAGE_LAYOUT_UNDEFINED) sg_cmd_image_barrier(cmd, img, prev);
        global_barrier(cmd);
        r = sg_immediate_end(s->ctx, cmd);
    }
    if (!r) {
        VkMappedMemoryRange range = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = staging.memory, .offset = 0, .size = VK_WHOLE_SIZE };
        vkInvalidateMappedMemoryRanges(s->ctx->device, 1, &range);
        memcpy(dst, staging.mapped, need);
    }
    sg_buffer_destroy(s->ctx, &staging);
    return r;
}
