/* frame.c — GPU resources of a game and the per-frame command recording:
 *
 *   [clears] → input upload (keyboard ×3, players) → due ticks: tick passes + module tick → frame passes → module
 *   frame → Image → events/sound-row copies for async readback → present (flip, clamp) into the view.
 *
 * Every image shared between passes rests in SHADER_READ_ONLY_OPTIMAL between passes. Readbacks are copied into
 * per-slot host-visible buffers and parsed once the context timeline passes the slot's value: no stalls. */
#include "game/game_internal.h"
#include "game/touch.h"

#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

/* from src/scene/scene_module.c: the scene's color (0) or depth (1) target, NULL when the project has no scene */
sg_image* sg_scene_module_channel(sg_game* game, int which);
int sg_scene_module_loading(sg_game* game, uint32_t* done, uint32_t* total);   /* scene_module.c */

static sg_result make_target(sg_context* ctx, sg_image* img, uint32_t w, uint32_t h, VkFormat f, bool mips)
{
    sg_image_desc d = {
        .width = w, .height = h, .depth = 1, .mips = mips ? 0 : 1, .layers = 1, .format = f,
        .usage = VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D,
    };
    return sg_image_create(ctx, &d, img);
}

static void wait_idle(sg_game* g)
{
    sg_timeline_wait(g->ctx, sg_timeline_last_submitted(g->ctx));
}

/* ------------------------------------------------------------------ static resources (per program layout) */

sg_result game_create_static_resources(sg_game* g)
{
    sg_context* ctx = g->ctx;
    const st_project* p = g->prog->proj;
    sg_result r;
    g->state_bytes = p->state_bytes < 16 ? 16 : (p->state_bytes + 15) & ~15u;
    if ((r = sg_buffer_create(ctx, g->state_bytes, 0, SG_MEM_GPU, &g->state))) return r;
    g->event_capacity = p->event_capacity;
    if ((r = sg_buffer_create(ctx, SG_EVENT_HEADER + (VkDeviceSize)g->event_capacity * SG_EVENT_RECORD, SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &g->events))) return r;
    if ((r = sg_buffer_create(ctx, 256, VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT, SG_MEM_GPU, &g->dummy_buffer))) return r;
    for (int i = 0; i < 3; i++) {
        sg_image_desc d = { .width = 256, .height = 3, .depth = 1, .mips = 1, .layers = 1, .format = VK_FORMAT_R8_UNORM, .view_type = VK_IMAGE_VIEW_TYPE_2D };
        if ((r = sg_image_create(ctx, &d, &g->keyboard[i]))) return r;
    }
    g->players_n = p->players;
    sg_image_desc pd = { .width = 256, .height = 4 * g->players_n, .depth = 1, .mips = 1, .layers = 1,
                         .format = VK_FORMAT_R32G32B32A32_SFLOAT, .view_type = VK_IMAGE_VIEW_TYPE_2D };
    for (int i = 0; i < 3; i++)
        if ((r = sg_image_create(ctx, &pd, &g->players[i]))) return r;
    bool state_channel = false;
    for (uint32_t i = 0; i < p->pass_count; i++)
        for (int c = 0; c < ST_CHANNELS; c++) if (p->passes[i].ch[c].source == ST_CH_STATE) state_channel = true;
    if (state_channel) {
        uint32_t texels = g->state_bytes / 16;
        sg_image_desc s = { .width = texels < 256 ? texels : 256, .height = (texels + 255) / 256, .depth = 1, .mips = 1, .layers = 1,
                            .format = VK_FORMAT_R32G32B32A32_SFLOAT, .view_type = VK_IMAGE_VIEW_TYPE_2D };
        if ((r = sg_image_create(ctx, &s, &g->state_image))) return r;
    }
    sg_image_desc sd = { .width = 1, .height = 1, .depth = 1, .mips = 1, .layers = 1, .format = VK_FORMAT_R32G32B32A32_SFLOAT,
                         .usage = VK_IMAGE_USAGE_STORAGE_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D };
    if ((r = sg_image_create(ctx, &sd, &g->dummy_storage))) return r;

    /* Initial ring capacity for authored passes and input rows. Module dispatches also upload uniforms;
       upload_alloc grows each fenced slot with reusable chunks when their demand exceeds this estimate. */
    VkDeviceSize uniforms = (VkDeviceSize)(p->pass_count + 1) * (SG_MAX_TICKS_PER_FRAME + 1) * 256;
    VkDeviceSize players = (VkDeviceSize)256 * 4 * g->players_n * 16;
    /* three variants each of keyboard and players rows (frame, first tick, later ticks), 256-byte aligned */
    g->upload_size = uniforms + 3 * 1024 + 3 * (players + 256) + 1024;
    VkDeviceSize sound = p->sound_rows ? (VkDeviceSize)p->sound_slots * 3 * 16 : 0;
    g->sound_offset = (SG_EVENT_HEADER + (VkDeviceSize)g->event_capacity * SG_EVENT_RECORD + sound + 255) & ~(VkDeviceSize)255;
    g->readback_size = g->sound_offset + (p->sound >= 0 ? (VkDeviceSize)SG_SOUND_BLOCKS_PER_FRAME * SG_SOUND_BLOCK * 8 : 0) + 16;
    if (p->sound >= 0) {
        sg_result rs = make_target(ctx, &g->sound_target, ST_SOUND_WIDTH, ST_SOUND_ROWS, VK_FORMAT_R32G32_SFLOAT, false);
        if (rs) return rs;
    }
    const char* profile = getenv("SGPU_GPU_PROFILE");
    g->profile_always = profile && strcmp(profile, "1") == 0;
    g->profile_enabled = g->profile_always;
    g->can_profile = false;
    const char* counters = getenv("SGPU_GPU_STATS");
    g->profile_counters = g->profile_enabled && counters && strcmp(counters, "1") == 0;
    { const char* parts = getenv("SGPU_PARTS"); g->parts = parts && parts[0] ? parts[0] == '1' : ctx->props.vendorID == 0x1002u && !ctx->core->ray_query; }
    if (g->profile_enabled || g->parts) {
        g->profile_stats = calloc(SG_PROFILE_CAP, sizeof *g->profile_stats);
        if (!g->profile_stats) return sg_fail(SG_ERROR, "out of memory (GPU profiler)");
    }
    for (int i = 0; i < SG_RING; i++) {
        if ((r = sg_buffer_create(ctx, g->upload_size, VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT, SG_MEM_UPLOAD, &g->ring[i].upload))) return r;
        if ((r = sg_buffer_create(ctx, g->readback_size, 0, SG_MEM_READBACK, &g->ring[i].readback))) return r;
        if (ctx->props.limits.timestampComputeAndGraphics && ctx->props.limits.timestampPeriod > 0) {
            VkQueryPoolCreateInfo qi = { .sType = VK_STRUCTURE_TYPE_QUERY_POOL_CREATE_INFO, .queryType = VK_QUERY_TYPE_TIMESTAMP,
                                        .queryCount = 2 + SG_PROFILE_CAP * 2 };   /* (the scopes' too: a game may ask for them while it runs, perf.c) */
            if (vkCreateQueryPool(ctx->device, &qi, NULL, &g->ring[i].timestamps) != VK_SUCCESS) g->ring[i].timestamps = VK_NULL_HANDLE;
        }
        g->ring[i].pipeline_stats = VK_NULL_HANDLE;
        if (g->profile_counters) {
            VkQueryPoolCreateInfo qi = { .sType = VK_STRUCTURE_TYPE_QUERY_POOL_CREATE_INFO, .queryType = VK_QUERY_TYPE_PIPELINE_STATISTICS,
                .queryCount = SG_PROFILE_CAP,
                .pipelineStatistics = VK_QUERY_PIPELINE_STATISTIC_VERTEX_SHADER_INVOCATIONS_BIT | VK_QUERY_PIPELINE_STATISTIC_CLIPPING_INVOCATIONS_BIT
                    | VK_QUERY_PIPELINE_STATISTIC_CLIPPING_PRIMITIVES_BIT | VK_QUERY_PIPELINE_STATISTIC_FRAGMENT_SHADER_INVOCATIONS_BIT };
            if (vkCreateQueryPool(ctx->device, &qi, NULL, &g->ring[i].pipeline_stats) != VK_SUCCESS) g->ring[i].pipeline_stats = VK_NULL_HANDLE;
        }
        g->ring[i].profile_spans = calloc(SG_PROFILE_CAP, sizeof *g->ring[i].profile_spans);
        if (!g->ring[i].profile_spans) return sg_fail(SG_ERROR, "out of memory (GPU profiler frame)");
        g->can_profile = g->ring[i].timestamps != VK_NULL_HANDLE;
        g->ring[i].pending_timestamps = false;
        g->ring[i].value = 0;
        g->ring[i].pending_events = g->ring[i].pending_sound = false;
    }
    free(g->sound_prev);
    g->sound_prev = p->sound_rows ? calloc((size_t)p->sound_slots, sizeof(float)) : NULL;
    g->sound_primed = false;

    VkFormatProperties fp;
    vkGetPhysicalDeviceFormatProperties(ctx->physical, VK_FORMAT_R32G32B32A32_SFLOAT, &fp);
    g->linear_float_ok = (fp.optimalTilingFeatures & VK_FORMAT_FEATURE_SAMPLED_IMAGE_FILTER_LINEAR_BIT) != 0;
    g->clear_state = true;
    return SG_OK;
}

void game_destroy_resources(sg_game* g)
{
    sg_context* ctx = g->ctx;
    wait_idle(g);
    for (int i = 0; i < ST_MAX_BUFFERS; i++) {
        for (int k = 0; k < 2; k++) {
            if (g->buffers[i].rt_view[k]) vkDestroyImageView(ctx->device, g->buffers[i].rt_view[k], NULL);
            sg_image_destroy(ctx, &g->buffers[i].img[k]);
        }
        memset(&g->buffers[i], 0, sizeof g->buffers[i]);
    }
    sg_image_destroy(ctx, &g->image_target);
    sg_image_destroy(ctx, &g->sound_target);
    g->render_w = g->render_h = 0;
    sg_buffer_destroy(ctx, &g->state);
    sg_buffer_destroy(ctx, &g->events);
    sg_buffer_destroy(ctx, &g->dummy_buffer);
    for (int i = 0; i < 3; i++) sg_image_destroy(ctx, &g->keyboard[i]);
    for (int i = 0; i < 3; i++) sg_image_destroy(ctx, &g->players[i]);
    sg_image_destroy(ctx, &g->state_image);
    sg_image_destroy(ctx, &g->dummy_storage);
    for (int i = 0; i < SG_RING; i++) {
        sg_buffer_destroy(ctx, &g->ring[i].upload);
        upload_chunk* chunk = g->ring[i].upload_chunks;
        while (chunk) {
            upload_chunk* next = chunk->next;
            sg_buffer_destroy(ctx, &chunk->buffer);
            free(chunk);
            chunk = next;
        }
        g->ring[i].upload_chunks = g->ring[i].upload_current = NULL;
        g->ring[i].upload_used = 0;
        g->ring[i].upload_error = SG_OK;
        sg_buffer_destroy(ctx, &g->ring[i].readback);
        if (g->ring[i].timestamps) vkDestroyQueryPool(ctx->device, g->ring[i].timestamps, NULL);
        g->ring[i].timestamps = VK_NULL_HANDLE;
        if (g->ring[i].pipeline_stats) vkDestroyQueryPool(ctx->device, g->ring[i].pipeline_stats, NULL);
        g->ring[i].pipeline_stats = VK_NULL_HANDLE;
        free(g->ring[i].profile_spans);
        g->ring[i].profile_spans = NULL;
        g->ring[i].profile_count = 0;
        g->ring[i].pending_timestamps = false;
        g->ring[i].pending_events = g->ring[i].pending_sound = false;
        g->ring[i].value = 0;
    }
    st_texture_cache_clear(ctx, &g->textures, false);
    free(g->sound_prev);
    g->sound_prev = NULL;
    sg_steps_end(g);
    free(g->profile_stats);
    g->profile_stats = NULL;
    g->profile_enabled = g->profile_always = g->can_profile = false;
    sg_perf_free(g);
    g->profile_stat_count = g->profile_frames = 0;
    g->profile_gpu_sum = 0;
}

/* Size-dependent targets: buffers (unless fixed size) and the Image target follow the render resolution. */
static sg_result ensure_targets(sg_game* g, uint32_t rw, uint32_t rh)
{
    sg_context* ctx = g->ctx;
    const st_project* p = g->prog->proj;
    bool waited = false;
    for (uint32_t i = 0; i < p->pass_count; i++) {
        const st_pass* s = &p->passes[i];
        if (s->kind != ST_PASS_BUFFER) continue;
        buffer_target* b = &g->buffers[s->buffer];
        uint32_t w = s->size[0] ? s->size[0] : rw, h = s->size[1] ? s->size[1] : rh;
        bool mips = s->wants_mips && g->linear_float_ok;
        if (b->exists && b->w == w && b->h == h && b->format == s->format && b->mips == mips) continue;
        if (b->exists && !waited) { wait_idle(g); waited = true; }
        for (int k = 0; k < 2; k++) {
            if (b->rt_view[k]) vkDestroyImageView(ctx->device, b->rt_view[k], NULL);
            b->rt_view[k] = VK_NULL_HANDLE;
            sg_image_destroy(ctx, &b->img[k]);
        }
        for (int k = 0; k < 2; k++) {
            sg_result r = make_target(ctx, &b->img[k], w, h, s->format, mips);
            if (r) return r;
            if (mips) {
                VkImageViewCreateInfo vci = {
                    .sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO, .image = b->img[k].image, .viewType = VK_IMAGE_VIEW_TYPE_2D,
                    .format = s->format, .subresourceRange = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 },
                };
                SG_VK(vkCreateImageView(ctx->device, &vci, NULL, &b->rt_view[k]));
            }
        }
        b->exists = true; b->w = w; b->h = h; b->format = s->format; b->mips = mips; b->front = 0; b->needs_clear = true;
    }
    if (!g->image_target.image || g->image_target.width != rw || g->image_target.height != rh) {
        if (g->image_target.image && !waited) { wait_idle(g); waited = true; }
        sg_image_destroy(ctx, &g->image_target);
        sg_result r = make_target(ctx, &g->image_target, rw, rh, SG_IMAGE_FORMAT, false);
        if (r) return r;
        g->image_needs_clear = true;
    }
    g->render_w = rw;
    g->render_h = rh;
    return SG_OK;
}

static void clear_image(VkCommandBuffer cmd, sg_image* img)
{
    sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    VkClearColorValue zero = { .float32 = { 0, 0, 0, 0 } };
    VkImageSubresourceRange range = { VK_IMAGE_ASPECT_COLOR_BIT, 0, img->mips, 0, img->layers };
    vkCmdClearColorImage(cmd, img->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &zero, 1, &range);
    sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
}

/* ------------------------------------------------------------------ uniforms */

static VkDeviceSize upload_alloc(sg_game* g, ring_slot* s, VkDeviceSize bytes, VkDeviceSize align, sg_buffer** buffer, void** out)
{
    *buffer = NULL;
    *out = NULL;
    if (s->upload_error) return 0;
    upload_chunk* chunk = s->upload_current;
    for (;;) {
        sg_buffer* target = chunk ? &chunk->buffer : &s->upload;
        VkDeviceSize* used = chunk ? &chunk->used : &s->upload_used;
        if (!target->mapped) {
            s->upload_error = sg_fail(SG_ERROR, "frame upload memory was not mapped");
            sg_log(g->ctx, SG_LOG_ERROR, "frame upload allocation failed: %s", sg_last_error());
            return 0;
        }
        VkDeviceSize at = (*used + align - 1) & ~(align - 1);
        if (at >= *used && at <= target->size && bytes <= target->size - at) {
            *used = at + bytes;
            *buffer = target;
            *out = (char*)target->mapped + at;
            return at;
        }
        upload_chunk** next = chunk ? &chunk->next : &s->upload_chunks;
        if (!*next) {
            upload_chunk* fresh = calloc(1, sizeof *fresh);
            if (!fresh) s->upload_error = sg_fail(SG_ERROR, "out of memory growing the frame upload ring");
            else {
                VkDeviceSize size = target->size;
                if (size <= UINT64_MAX / 2) size *= 2;
                if (size < bytes) size = bytes;
                s->upload_error = sg_buffer_create(g->ctx, size, VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT, SG_MEM_UPLOAD, &fresh->buffer);
                if (!s->upload_error && !fresh->buffer.mapped)
                    s->upload_error = sg_fail(SG_ERROR, "frame upload memory was not mapped");
                if (s->upload_error) { sg_buffer_destroy(g->ctx, &fresh->buffer); free(fresh); }
                else *next = fresh;
            }
            if (s->upload_error) {
                sg_log(g->ctx, SG_LOG_ERROR, "frame upload allocation failed: %s", sg_last_error());
                return 0;
            }
        }
        chunk = *next;
        s->upload_current = chunk;
    }
}

static void fill_date(float date[4])
{
    SYSTEMTIME t;
    GetLocalTime(&t);
    date[0] = (float)t.wYear;
    date[1] = (float)(t.wMonth - 1);
    date[2] = (float)t.wDay;
    date[3] = (float)(t.wHour * 3600 + t.wMinute * 60 + t.wSecond) + t.wMilliseconds / 1000.0f;
}

/* the screen the game is shown on (sgpu.h sg_view_set_display): iSafeArea, iScreenScale, iOrientation */
static void game_display_uniforms(const sg_game* g, sg_uniforms* u)
{
    /* the host gives view pixels; shaders work in the render target's (iResolution), which a render scale can make smaller */
    float sx = g->display.width && u->resolution[0] > 0 ? u->resolution[0] / (float)g->display.width : 1.0f;
    float sy = g->display.height && u->resolution[1] > 0 ? u->resolution[1] / (float)g->display.height : 1.0f;
    u->safe_area[0] = g->display.safe_left * sx;
    u->safe_area[1] = g->display.safe_top * sy;
    u->safe_area[2] = g->display.safe_right * sx;
    u->safe_area[3] = g->display.safe_bottom * sy;
    u->screen_scale = g->display.scale > 0 ? g->display.scale : 1.0f;
    u->orientation = (int32_t)g->display.orientation;
}

const sg_display_desc* sg_game_display(sg_game* g) { return &g->display; }

/* iLoadDone / iLoadTotal: the components' progressive load plus the scene's pipelines still being created */
static void load_progress(sg_game* g, float* done, float* total)
{
    uint32_t d = 0, t = 0;
    *done = g->load_done;
    *total = g->load_total;
    if (sg_scene_module_loading(g, &d, &t)) { *done += (float)d; *total += (float)t; }
}

SG_API int32_t sg_game_loading(sg_game* g, uint32_t* done, uint32_t* total)
{
    float d = 0, t = 0;
    if (g) load_progress(g, &d, &t);
    if (done) *done = (uint32_t)d;
    if (total) *total = (uint32_t)t;
    return t > 0 ? 1 : 0;
}

/* ------------------------------------------------------------------ channels and bindings */

static VkSampler channel_sampler(sg_game* g, const st_channel* ch, bool float32)
{
    sg_sampler_desc d = {
        .filter = VK_FILTER_LINEAR, .mip = VK_SAMPLER_MIPMAP_MODE_NEAREST,
        .wrap = ch->repeat ? VK_SAMPLER_ADDRESS_MODE_REPEAT : VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, .mipmaps = false,
    };
    if (ch->filter == ST_FILTER_NEAREST || (float32 && !g->linear_float_ok)) d.filter = VK_FILTER_NEAREST;
    else if (ch->filter == ST_FILTER_MIPMAP) { d.mip = VK_SAMPLER_MIPMAP_MODE_LINEAR; d.mipmaps = true; d.anisotropy = 16.0f; }
    return sg_sampler_get(g->ctx, &d);
}

typedef struct frame_ctx {
    VkCommandBuffer cmd;
    ring_slot*      slot;
    sg_uniforms     base;
    int             keyboard;   /* 0 frame, 1 first tick, 2 later ticks */
    bool            tick;
    uint32_t        tick_in_frame;
} frame_ctx;

static sg_image* channel_image(sg_game* g, const st_channel* ch, int keyboard, sg_str* diag)
{
    switch (ch->source) {
    case ST_CH_BUFFER: {
        buffer_target* b = &g->buffers[ch->buffer];
        return b->exists ? &b->img[b->front] : st_texture_black(g->ctx, &g->textures, ST_CH_TEXTURE);
    }
    case ST_CH_KEYBOARD: return &g->keyboard[keyboard];
    case ST_CH_PLAYERS: return &g->players[keyboard];
    case ST_CH_STATE: return g->state_image.image ? &g->state_image : st_texture_black(g->ctx, &g->textures, ST_CH_TEXTURE);
    case ST_CH_SCENE: case ST_CH_SCENE_DEPTH: {
        sg_image* img = sg_scene_module_channel(g, ch->source == ST_CH_SCENE ? 0 : 1);
        return img ? img : st_texture_black(g->ctx, &g->textures, ST_CH_TEXTURE);
    }
    case ST_CH_TEXTURE: case ST_CH_VOLUME: case ST_CH_CUBEMAP:
        return st_texture_get(g->ctx, &g->textures, g->prog->proj, ch, diag);
    default:
        return st_texture_black(g->ctx, &g->textures, ch->source);
    }
}

/* ubo != NULL: the uniforms are already in ubo (sg_game_external_binds), nothing goes through the frame's upload ring */
static uint32_t build_binds_ex(sg_game* g, frame_ctx* f, const st_pass* pass, uint32_t pass_index, sg_buffer* ubo, sg_bind* binds)
{
    uint32_t n = 0;
    sg_uniforms u = f->base;
    u.internal[0] = pass_index;
    u.internal[1] = (f->tick ? 1u : 0u) | (sg_game_scene_index(g) << 8);   /* sgIsTick, iScene (sgpu.glsl) */
    u.internal[2] = f->tick_in_frame;
    sg_str diag = { 0 };
    for (int c = 0; c < ST_CHANNELS; c++) {
        if (c >= 4 && !g->prog->proj->wide_channels) break;
        const st_channel* ch = &pass->ch[c];
        sg_image* img = channel_image(g, ch, f->keyboard, &diag);
        bool float32 = img->format == VK_FORMAT_R32G32B32A32_SFLOAT || img->format == VK_FORMAT_R32G32_SFLOAT || img->format == VK_FORMAT_R32_SFLOAT;
        binds[n++] = (sg_bind){ .binding = c < 4 ? SG_BINDING_CHANNEL0 + c : g->prog->proj->wide_binding[c - 4], .image = img, .sampler = channel_sampler(g, ch, float32) };
        if (c >= 4) continue;   /* iChannelResolution has 4 entries */
        u.channel_res[c][0] = (float)img->width;
        u.channel_res[c][1] = (float)img->height;
        u.channel_res[c][2] = ch->source == ST_CH_VOLUME ? (float)img->depth : 1.0f;
        u.channel_res[c][3] = 0;
    }
    if (diag.len) {
        sg_log(g->ctx, SG_LOG_WARN, "%s", diag.data);
        sg_str_append(&g->diagnostics, diag.data);
    }
    sg_str_free(&diag);
    if (ubo) {
        binds[n++] = (sg_bind){ .binding = SG_BINDING_UNIFORMS, .buffer = ubo, .range = sizeof u };
    } else {
        void* dst;
        sg_buffer* upload;
        VkDeviceSize at = upload_alloc(g, f->slot, sizeof u, 256, &upload, &dst);
        if (!dst) return 0;   /* Never substitute undefined dummy uniforms after allocation failure. */
        memcpy(dst, &u, sizeof u);
        binds[n++] = (sg_bind){ .binding = SG_BINDING_UNIFORMS, .buffer = upload, .offset = at, .range = sizeof u };
    }
    binds[n++] = (sg_bind){ .binding = SG_BINDING_STATE, .buffer = &g->state };
    binds[n++] = (sg_bind){ .binding = SG_BINDING_EVENTS, .buffer = &g->events };
    VkSampler nearest = sg_sampler_get(g->ctx, &(sg_sampler_desc){ VK_FILTER_NEAREST, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
    binds[n++] = (sg_bind){ .binding = SG_BINDING_KEYBOARD, .image = &g->keyboard[f->keyboard], .sampler = nearest };
    binds[n++] = (sg_bind){ .binding = SG_BINDING_PLAYERS, .image = &g->players[f->keyboard], .sampler = nearest };

    /* module bindings; anything a module declared but didn't bind gets a dummy */
    const program* prog = g->prog;
    sg_bind mod[SG_BINDING_MAX];
    uint32_t mn = 0;
    for (uint32_t i = 0; i < g->module_count; i++) {
        module_inst* m = &g->modules[i];
        if (!m->state || !m->m->bind) continue;
        mn += m->m->bind(g, m->state, mod + mn, SG_BINDING_MAX - mn);
    }
    const uint32_t game_n = n;   /* everything bound so far: the game's own bindings, iChannel0..7 included */
    for (uint32_t b = 0; b < prog->binding_count; b++) {
        const sg_binding_layout* l = &prog->bindings[b];
        bool bound = false;
        for (uint32_t k = 0; k < game_n; k++) if (binds[k].binding == l->binding) bound = true;
        if (bound) continue;
        const sg_bind* found = NULL;
        for (uint32_t k = 0; k < mn; k++) if (mod[k].binding == l->binding) found = &mod[k];
        if (found) { binds[n++] = *found; continue; }
        if (l->kind == SG_BIND_SAMPLED_IMAGE) binds[n++] = (sg_bind){ .binding = l->binding, .image = st_texture_black(g->ctx, &g->textures, ST_CH_TEXTURE), .sampler = nearest };
        else if (l->kind == SG_BIND_STORAGE_IMAGE) binds[n++] = (sg_bind){ .binding = l->binding, .image = &g->dummy_storage };
        else binds[n++] = (sg_bind){ .binding = l->binding, .buffer = &g->dummy_buffer };
    }
    return n;
}

static uint32_t build_binds(sg_game* g, frame_ctx* f, const st_pass* pass, uint32_t pass_index, sg_bind* binds)
{
    return build_binds_ex(g, f, pass, pass_index, NULL, binds);
}

/* ------------------------------------------------------------------ passes */

static void record_pass(sg_game* g, frame_ctx* f, uint32_t index)
{
    const st_pass* pass = &g->prog->proj->passes[index];
    gpass* gp = &g->prog->passes[index];
    VkCommandBuffer cmd = f->cmd;
    sg_bind binds[SG_BINDING_MAX];

    if (pass->kind == ST_PASS_COMPUTE) {
        uint32_t n = build_binds(g, f, pass, index, binds);
        if (!n) return;
        uint32_t gx, gy, gz;
        const uint32_t* l = gp->pipe.local_size;
        if (pass->dispatch_auto) { gx = (g->render_w + l[0] - 1) / l[0]; gy = (g->render_h + l[1] - 1) / l[1]; gz = 1; }
        else if (pass->threads[0]) {
            gx = (pass->threads[0] + l[0] - 1) / l[0]; gy = (pass->threads[1] + l[1] - 1) / l[1]; gz = (pass->threads[2] + l[2] - 1) / l[2];
        } else { gx = pass->dispatch[0]; gy = pass->dispatch[1]; gz = pass->dispatch[2]; }
        sg_cmd_dispatch(cmd, &gp->pipe, binds, n, NULL, 0, gx, gy, gz);
        sg_cmd_barrier(cmd);
        return;
    }

    sg_image* target;
    buffer_target* b = NULL;
    if (pass->kind == ST_PASS_BUFFER) {
        b = &g->buffers[pass->buffer];
        target = &b->img[1 - b->front];
    } else if (pass->kind == ST_PASS_SOUND) {
        target = &g->sound_target;
    } else {
        target = &g->image_target;
    }
    /* the pass's resolution */
    f->base.resolution[0] = (float)target->width;
    f->base.resolution[1] = (float)target->height;
    f->base.resolution[2] = 1.0f;
    uint32_t n = build_binds(g, f, pass, index, binds);
    f->base.resolution[0] = (float)g->render_w;
    f->base.resolution[1] = (float)g->render_h;
    if (!n) return;

    sg_cmd_image_barrier(cmd, target, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
    VkRenderingAttachmentInfo att = {
        .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = target->view,
        .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
        .loadOp = VK_ATTACHMENT_LOAD_OP_LOAD, .storeOp = VK_ATTACHMENT_STORE_OP_STORE,
    };
    if (b && b->rt_view[1 - b->front]) att.imageView = b->rt_view[1 - b->front];
    VkRenderingInfo ri = {
        .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { target->width, target->height } },
        .layerCount = 1, .colorAttachmentCount = 1, .pColorAttachments = &att,
    };
    vkCmdBeginRendering(cmd, &ri);
    VkViewport vp = { 0, 0, (float)target->width, (float)target->height, 0, 1 };
    VkRect2D sc = { { 0, 0 }, { target->width, target->height } };
    vkCmdSetViewport(cmd, 0, 1, &vp);
    vkCmdSetScissor(cmd, 0, 1, &sc);
    sg_cmd_bind(cmd, &gp->pipe, binds, n, NULL, 0);
    vkCmdDraw(cmd, 3, 1, 0, 0);
    vkCmdEndRendering(cmd);
    if (target->mips > 1) sg_cmd_generate_mips(cmd, target);
    else sg_cmd_image_barrier(cmd, target, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_barrier(cmd);
    if (b) b->front = 1 - b->front;
}

/* ------------------------------------------------------------------ input upload */

static void update_mouse(sg_game* g)
{
    float rw = (float)g->render_w, rh = (float)g->render_h;
    float vw = g->view_w ? (float)g->view_w : rw, vh = g->view_h ? (float)g->view_h : rh;
    float* m = g->mouse;
    if (g->pointer_lock) {
        /* the endless drag: z > 0 while "held", w < 0 after its first frame (s&box fullscreen mouse look) */
        float scale = rw / vw;
        if (!g->mouse_was_down) {
            m[2] = m[0] > 1.0f ? m[0] : 1.0f;
            m[3] = m[1] > 1.0f ? m[1] : 1.0f;
        } else {
            m[0] += g->drag_dx * scale;
            m[1] -= g->drag_dy * scale;
            m[2] = fabsf(m[2]);
            m[3] = -fabsf(m[3]);
        }
        g->mouse_was_down = true;
        g->drag_dx = g->drag_dy = 0;
        return;
    }
    g->drag_dx = g->drag_dy = 0;
    bool down = g->mouse_down && g->mouse_seen;
    if (down) {
        float px = g->mouse_x * rw / vw, py = g->mouse_y * rh / vh;
        if (!g->mouse_was_down) { m[0] = px; m[1] = py; m[2] = px; m[3] = py; }
        else { m[0] = px; m[1] = py; m[2] = fabsf(m[2]); m[3] = -fabsf(m[3]); }
    } else {
        m[2] = -fabsf(m[2]);
        m[3] = -fabsf(m[3]);
    }
    g->mouse_was_down = down;
}

static void upload_rows(sg_game* g, frame_ctx* f, sg_image* img, const void* data, VkDeviceSize bytes, uint32_t w, uint32_t h)
{
    void* dst;
    sg_buffer* upload;
    VkDeviceSize at = upload_alloc(g, f->slot, bytes, 256, &upload, &dst);
    if (!dst) {
        /* The frame returns the allocation error after submitting any already-recorded commands. */
        if (img->layout != VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL) sg_cmd_image_barrier(f->cmd, img, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        return;
    }
    memcpy(dst, data, bytes);
    sg_cmd_image_barrier(f->cmd, img, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    VkBufferImageCopy c = { .bufferOffset = at, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .imageExtent = { w, h, 1 } };
    vkCmdCopyBufferToImage(f->cmd, upload->buffer, img->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &c);
    sg_cmd_image_barrier(f->cmd, img, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
}

static void upload_input(sg_game* g, frame_ctx* f)
{
    uint8_t rows[3][768];
    for (int k = 0; k < 256; k++) {
        uint8_t held = g->held[k] ? 255 : 0, tog = g->toggled[k] ? 255 : 0;
        rows[0][k] = held; rows[0][256 + k] = g->pressed_frame[k] ? 255 : 0; rows[0][512 + k] = tog;
        rows[1][k] = held; rows[1][256 + k] = g->pressed_tick[k] ? 255 : 0; rows[1][512 + k] = tog;
        rows[2][k] = held; rows[2][256 + k] = 0; rows[2][512 + k] = tog;
    }
    for (int i = 0; i < 3; i++) upload_rows(g, f, &g->keyboard[i], rows[i], 768, 256, 3);

    /* sg_players in the same three variants as the keyboard: "pressed" and the mouse delta are per frame in frame
       passes, and in tick passes per tick, delivered exactly once (the first tick of a frame gets everything since the
       previous tick, later ticks of the same frame get nothing) */
    size_t bytes = (size_t)256 * 4 * g->players_n * 16;
    float* px = calloc(1, bytes);
    for (int variant = 0; variant < 3; variant++) {
        for (uint32_t p = 0; p < g->players_n; p++) {
            float* base = px + (size_t)p * 4 * 256 * 4;
            bool local = p == g->player_slot;
            const remote_input* r = &g->remote[p < 64 ? p : 63];
            for (int k = 0; k < 256; k++) {
                float held, pressed, toggled;
                if (local) {
                    held = rows[variant][k] / 255.0f;
                    pressed = rows[variant][256 + k] / 255.0f;
                    toggled = rows[variant][512 + k] / 255.0f;
                } else {
                    held = r->held[k] ? 1.0f : 0.0f;
                    toggled = r->toggled[k] ? 1.0f : 0.0f;
                    pressed = variant == 0 ? (r->pressed_frame[k] ? 1.0f : 0.0f) : variant == 1 ? (r->pressed_tick[k] ? 1.0f : 0.0f) : 0.0f;
                }
                float vals[3] = { held, pressed, toggled };
                for (int row = 0; row < 3; row++) {
                    float* t = base + ((size_t)row * 256 + k) * 4;
                    t[0] = t[1] = t[2] = vals[row]; t[3] = 1.0f;
                }
            }
            /* input row: iMouse, then (delta x, delta y up, buttons, connected) */
            float* in = base + (size_t)3 * 256 * 4;
            const float* d;
            static const float zero[2] = { 0, 0 };
            if (local) {
                memcpy(in, g->mouse, 16);
                d = variant == 0 ? g->delta_frame : variant == 1 ? g->delta_tick : zero;
                in[6] = (float)((g->held[1] ? 1 : 0) | (g->held[2] ? 2 : 0) | (g->held[4] ? 4 : 0));
                in[7] = 1.0f;
                sg_touch_block(g, variant, in + SG_TOUCH_TEXEL0 * 4);   /* fingers, gestures, motion (touch.h) */
            } else {
                memcpy(in, r->mouse, 16);
                d = variant == 0 ? r->delta_frame : variant == 1 ? r->delta_tick : zero;
                in[6] = (float)r->buttons;
                in[7] = r->connected ? 1.0f : 0.0f;
            }
            in[4] = d[0];
            in[5] = -d[1];
            /* state sync's [NetInput] words (rollback writes its own block per tick): texel 64 = (flags, 0, 0, 0),
               65 = (0, 0, 0, networked), 68.. = the words as exact 16-bit halves (sgpu.glsl sgNetInputWord) */
            if (r->net_flags || r->net_events) {
                float* t = in + 64 * 4;
                t[0] = (float)(r->net_flags | (variant == 1 ? r->net_events : 0u)); t[1] = t[2] = t[3] = 0.0f;
                t[4] = t[5] = t[6] = 0.0f; t[7] = 1.0f;
                for (uint32_t w = 0; w < r->net_count && 68 + w / 2 < 256; w++) {
                    float* h = in + (size_t)(68 + w / 2) * 4 + (w & 1) * 2;
                    h[0] = (float)(r->net_words[w] & 0xFFFFu);
                    h[1] = (float)(r->net_words[w] >> 16);
                }
            }
        }
        upload_rows(g, f, &g->players[variant], px, bytes, 256, 4 * g->players_n);
    }
    free(px);
}

/* ------------------------------------------------------------------ readbacks */

static void handle_events(sg_game* g, const uint8_t* data)
{
    uint32_t header[4];
    memcpy(header, data, 16);
    uint32_t count = header[0] < g->event_capacity ? header[0] : g->event_capacity;
    if (header[2]) sg_log(g->ctx, SG_LOG_WARN, "%u GPU events dropped (sgpu.events.capacity is %u)", header[2], g->event_capacity);
    if (!count) return;
    sg_event* evs = malloc(count * sizeof *evs);
    for (uint32_t i = 0; i < count; i++) {
        memcpy(&evs[i], data + SG_EVENT_HEADER + (size_t)i * SG_EVENT_RECORD, sizeof(sg_event));
        if (evs[i].type == SG_EVENT_SCENE) g->scene_pending = (int32_t)evs[i].a;
        if (evs[i].type == 34) sg_touch_keyboard_event(g, evs[i].a);   /* sgShowKeyboard (SG_EVENT_KEYBOARD) */
        if (evs[i].type == 35) sg_touch_controls_event(g, evs[i].a, evs[i].b);   /* sgSetTouchControls (SG_EVENT_TOUCH_CONTROLS) */   /* sgLoadScene: the next update loads it */
        if (evs[i].type == SG_EVENT_LOG)
            sg_log(g->ctx, SG_LOG_INFO, "shader log: %u %u %u (%g, %g, %g, %g)", evs[i].a, evs[i].b, evs[i].c, evs[i].x, evs[i].y, evs[i].z, evs[i].w);
        game_push_event(g, &evs[i]);
    }
    for (uint32_t i = 0; i < g->module_count; i++)
        if (g->modules[i].state && g->modules[i].m->events) g->modules[i].m->events(g, g->modules[i].state, evs, count);
    free(evs);
}

static void handle_sound_rows(sg_game* g, const float* d)
{
    const st_project* p = g->prog->proj;
    int slots = p->sound_slots;
    for (int k = 0; k < slots; k++) {
        const float* s = d + k * 12;
        int sound = (int)lroundf(s[0]), mode = (int)lroundf(s[1]);
        float stamp = s[7];
        /* one-shots play whenever the slot's time changes (not on the first look, which only learns what's there) */
        if ((mode == 1 || mode == 2) && g->sound_primed && stamp != g->sound_prev[k] && sound > 0) {
            uint32_t pitch_bits;
            memcpy(&pitch_bits, &s[3], 4);
            sg_event e = { .type = SG_EVENT_SOUND, .a = (uint32_t)sound, .b = (mode == 2 ? 1u : 0u) | ((uint32_t)k << 8) | 0x80u,
                           .c = pitch_bits, .x = s[4], .y = s[5], .z = s[6], .w = s[2] };
            game_push_event(g, &e);
            for (uint32_t i = 0; i < g->module_count; i++)
                if (g->modules[i].state && g->modules[i].m->events) g->modules[i].m->events(g, g->modules[i].state, &e, 1);
        }
        g->sound_prev[k] = stamp;
    }
    g->sound_primed = true;
    for (uint32_t i = 0; i < g->module_count; i++)
        if (g->modules[i].state && g->modules[i].m->sound_slots) g->modules[i].m->sound_slots(g, g->modules[i].state, d, (uint32_t)slots);
}

/* the module that plays the Sound pass (the audio module), if any is active */
static module_inst* sound_consumer(sg_game* g)
{
    for (uint32_t i = 0; i < g->module_count; i++)
        if (g->modules[i].state && g->modules[i].m->sound_pcm) return &g->modules[i];
    return NULL;
}

#define PARTS_PICTURES 40u
float sg_game_part_ms(sg_game* g, const char* name)
{
    float ms = 0;
    for (uint32_t i = 0; g && i < g->parts_n; i++) if (strstr(g->parts_ms[i].name, name)) ms += g->parts_ms[i].ms;
    return ms;
}
uint32_t sg_game_parts_seq(sg_game* g) { return g ? g->parts_seq : 0; }
void sg_game_parts_ask(sg_game* g) { if (g) { g->parts_next = 0; g->parts_left = 0; g->profile_frames = 0; g->profile_stat_count = 0; g->profile_gpu_sum = 0; if (g->profile_stats) memset(g->profile_stats, 0, sizeof *g->profile_stats * SG_PROFILE_CAP); } }

static void parts_told(sg_game* g)
{
    char line[1400];
    int n = snprintf(line, sizeof line, "parts: %.1f ms of the card for a picture (*: a program built without optimising):", g->profile_gpu_sum / g->profile_frames);
    g->parts_n = 0;
    for (uint32_t k = 0; k < 64; k++) {
        uint32_t best = UINT32_MAX;
        for (uint32_t i = 0; i < g->profile_stat_count; i++) if (g->profile_stats[i].self > 0 && (best == UINT32_MAX || g->profile_stats[i].self > g->profile_stats[best].self)) best = i;
        if (best == UINT32_MAX) break;
        gpu_profile_stat* s = &g->profile_stats[best];
        const double ms = s->self / g->profile_frames;
        snprintf(g->parts_ms[k].name, sizeof g->parts_ms[k].name, "%s", s->name);
        g->parts_ms[k].ms = (float)ms;
        g->parts_n = k + 1;
        if (k < 22 && n > 0 && n < (int)sizeof line - 120) n += snprintf(line + n, sizeof line - (size_t)n, "%s %s%s %.2f (x%.1f)", k ? "," : "", s->name, sg_components_plain(g, s->name) ? "*" : "", ms, (double)s->calls / g->profile_frames);
        s->self = 0;
    }
    g->parts_seq++;
    sg_log(g->ctx, SG_LOG_INFO, "%s", line);
    memset(g->profile_stats, 0, sizeof *g->profile_stats * SG_PROFILE_CAP);
    g->profile_stat_count = g->profile_frames = 0;
    g->profile_gpu_sum = 0;
}

/* t: (value, availability) pairs per query (VK_QUERY_RESULT_WITH_AVAILABILITY_BIT); a scope whose begin or end query is
   unavailable, or that was never closed, is skipped instead of taking the whole frame with it */
static void profile_collect(sg_game* g, ring_slot* slot, const uint64_t* t, const uint64_t* counters)
{
    if (!slot->profiled) return;
    double scale = g->ctx->props.limits.timestampPeriod / 1e6;
    /* inclusive ms per span, then each span's time comes off its parent's self time (-1: not measured) */
    static double span_ms[SG_PROFILE_CAP], span_self[SG_PROFILE_CAP];
    for (uint32_t i = 0; i < slot->profile_count; i++) {
        const uint64_t* b = t + (2 + i * 2) * 2;   /* begin: value, available; end follows */
        span_ms[i] = -1;
        if (!slot->profile_spans[i].ended) {
            static bool warned;
            if (!warned) { warned = true; sg_log(g->ctx, SG_LOG_WARN, "profile: GPU scope '%s' was never ended (closed at frame end, not reported)", slot->profile_spans[i].name); }
            continue;
        }
        if (!b[1] || !b[3] || b[2] < b[0]) continue;
        span_ms[i] = span_self[i] = (double)(b[2] - b[0]) * scale;
    }
    for (uint32_t i = 0; i < slot->profile_count; i++) {
        int32_t p = slot->profile_spans[i].parent;
        if (span_ms[i] >= 0 && p >= 0 && span_ms[p] >= 0) span_self[p] -= span_ms[i];
    }
    for (uint32_t i = 0; i < slot->profile_count; i++)
        if (span_ms[i] >= 0) sg_perf_part(g, slot->profile_spans[i].name, span_self[i] > 0 ? span_self[i] : 0);
    sg_perf_parts_done(g, (double)(t[2] - t[0]) * scale);
    if ((!g->profile_always && !g->parts) || !g->profile_stats) return;
    g->profile_gpu_sum += (double)(t[2] - t[0]) * scale;
    for (uint32_t i = 0; i < slot->profile_count; i++) {
        if (span_ms[i] < 0) continue;
        uint32_t k = 0;
        while (k < g->profile_stat_count && strcmp(g->profile_stats[k].name, slot->profile_spans[i].name)) k++;
        if (k == SG_PROFILE_CAP) continue;
        gpu_profile_stat* stat = &g->profile_stats[k];
        if (k == g->profile_stat_count) {
            snprintf(stat->name, sizeof stat->name, "%s", slot->profile_spans[i].name);
            g->profile_stat_count++;
        }
        double ms = span_ms[i];
        stat->sum += ms;
        stat->self += span_self[i] > 0 ? span_self[i] : 0;
        if (ms > stat->max) stat->max = ms;
        stat->calls++;
        if (slot->profile_spans[i].stats >= 0 && counters) {
            for (uint32_t c = 0; c < SG_PROFILE_STATS; c++) stat->counters[c] += (double)counters[slot->profile_spans[i].stats * SG_PROFILE_STATS + c];
            stat->has_counters = true;
        }
    }
    static int every = -1;   /* SGPU_GPU_PROFILE_EVERY: frames per report (default 120) */
    if (every < 0) { const char* e = getenv("SGPU_GPU_PROFILE_EVERY"); every = e && atoi(e) > 0 ? atoi(e) : 120; }
    if (++g->profile_frames < (g->profile_always ? (uint32_t)every : PARTS_PICTURES)) return;
    if (!g->profile_always) { parts_told(g); return; }
    sg_log(g->ctx, SG_LOG_INFO, "SGPU_PROFILE {\"frame_end\":%llu,\"frames\":%u,\"gpu_ms\":%.5f,\"scopes\":%u}",
           (unsigned long long)slot->profile_frame, g->profile_frames, g->profile_gpu_sum / g->profile_frames, g->profile_stat_count);
    for (uint32_t i = 0; i < g->profile_stat_count; i++) {
        gpu_profile_stat* stat = &g->profile_stats[i];
        sg_log(g->ctx, SG_LOG_INFO, "SGPU_PROFILE {\"frame_end\":%llu,\"scope\":\"%s\",\"mean_ms\":%.5f,\"self_ms\":%.5f,\"calls_per_frame\":%.3f,\"max_call_ms\":%.5f}",
               (unsigned long long)slot->profile_frame, stat->name, stat->sum / g->profile_frames, stat->self / g->profile_frames,
               (double)stat->calls / g->profile_frames, stat->max);
        if (stat->has_counters)
            sg_log(g->ctx, SG_LOG_INFO, "SGPU_PROFILE_STATS {\"frame_end\":%llu,\"scope\":\"%s\",\"vs\":%.0f,\"clip_in\":%.0f,\"clip_out\":%.0f,\"fs\":%.0f}",
                   (unsigned long long)slot->profile_frame, stat->name, stat->counters[0] / g->profile_frames, stat->counters[1] / g->profile_frames,
                   stat->counters[2] / g->profile_frames, stat->counters[3] / g->profile_frames);
    }
    memset(g->profile_stats, 0, sizeof *g->profile_stats * SG_PROFILE_CAP);
    g->profile_stat_count = g->profile_frames = 0;
    g->profile_gpu_sum = 0;
}

void game_collect_readbacks(sg_game* g, bool wait)
{
    if (!g->prog) return;
    /* oldest first: the slot after the current one was submitted longest ago */
    for (uint32_t n = 0; n < SG_RING; n++) {
        ring_slot* s = &g->ring[(g->ring_index + n) % SG_RING];
        if (!s->pending_events && !s->pending_sound && !s->sound_chunks && !s->pending_timestamps) continue;
        if (!sg_timeline_reached(g->ctx, s->value)) {
            if (!wait) break;   /* keep order: later slots aren't done either */
            sg_timeline_wait(g->ctx, s->value);
        }
        const uint8_t* data = s->readback.mapped;
        if (s->pending_events) handle_events(g, data);
        if (s->pending_sound && g->sound_prev)
            handle_sound_rows(g, (const float*)(data + SG_EVENT_HEADER + (size_t)g->event_capacity * SG_EVENT_RECORD));
        if (s->pending_timestamps) {
            /* (value, availability) per query, 32 KB: off the stack. Without WAIT the call returns VK_NOT_READY when
               any query in the range is unavailable, but the available values and every availability word are still
               written: the frame and each scope are taken on their own availability. */
            static uint64_t t[(2 + SG_PROFILE_CAP * 2) * 2];
            uint32_t count = 2 + s->profile_count * 2;
            VkResult qr = vkGetQueryPoolResults(g->ctx->device, s->timestamps, 0, count, count * 2 * sizeof t[0], t, 2 * sizeof t[0],
                                                VK_QUERY_RESULT_64_BIT | VK_QUERY_RESULT_WITH_AVAILABILITY_BIT);
            if ((qr == VK_SUCCESS || qr == VK_NOT_READY) && t[1] && t[3] && t[2] >= t[0]) {
                g->gpu_ms = (double)(t[2] - t[0]) * g->ctx->props.limits.timestampPeriod / 1e6;
                sg_perf_gpu(g, s->perf_index, g->gpu_ms);
                {
                    /* SGPU_GPU_FRAMES=1: the mean and the worst GPU frame of every 120, with no scopes in the frame
                       (the scopes of SGPU_GPU_PROFILE cost time themselves: this is what a frame costs without them) */
                    static int frames_on = -1;
                    static double sum, worst;
                    static uint32_t counted;
                    if (frames_on < 0) { const char* e = getenv("SGPU_GPU_FRAMES"); frames_on = e && strcmp(e, "1") == 0; }
                    if (frames_on) {
                        sum += g->gpu_ms; if (g->gpu_ms > worst) worst = g->gpu_ms;
                        if (++counted == 120) {
                            sg_log(g->ctx, SG_LOG_INFO, "SGPU_FRAMES {\"frame_end\":%llu,\"mean_ms\":%.4f,\"worst_ms\":%.4f}", (unsigned long long)s->profile_frame, sum / counted, worst);
                            sum = worst = 0; counted = 0;
                        }
                    }
                }
                static uint64_t counters[SG_PROFILE_CAP * SG_PROFILE_STATS];
                bool have = s->pipeline_stats && s->stats_count &&
                    vkGetQueryPoolResults(g->ctx->device, s->pipeline_stats, 0, s->stats_count, s->stats_count * SG_PROFILE_STATS * sizeof counters[0],
                                          counters, SG_PROFILE_STATS * sizeof counters[0], VK_QUERY_RESULT_64_BIT) == VK_SUCCESS;
                profile_collect(g, s, t, have ? counters : NULL);
            }
            s->pending_timestamps = false;
        }
        if (s->sound_chunks) {
            if (s->sound_generation == g->sound_generation) {
                module_inst* m = sound_consumer(g);
                for (uint32_t c = 0; c < s->sound_chunks; c++) {
                    const float* pcm = (const float*)(data + g->sound_offset + (size_t)c * SG_SOUND_BLOCK * 8);
                    if (m) m->m->sound_pcm(g, m->state, pcm, SG_SOUND_BLOCK, ST_SOUND_RATE);
                    g->sound_frames += SG_SOUND_BLOCK;
                }
                g->sound_inflight -= s->sound_chunks < g->sound_inflight ? s->sound_chunks : g->sound_inflight;
            }
            s->sound_chunks = 0;
        }
        s->pending_events = s->pending_sound = false;
    }
}

/* Render the next blocks of the Sound pass while less than SG_SOUND_AHEAD samples are queued or in flight, and copy
   them into this frame's readback slot (pushed in order once the GPU is done, see game_collect_readbacks). */
static void record_sound(sg_game* g, frame_ctx* f)
{
    const st_project* p = g->prog->proj;
    module_inst* m = sound_consumer(g);
    if (p->sound < 0 || !m || !g->sound_target.image) return;
    uint32_t queued = m->m->sound_queued ? m->m->sound_queued(g, m->state) : 0;
    f->slot->sound_generation = g->sound_generation;
    for (uint32_t k = 0; k < SG_SOUND_BLOCKS_PER_FRAME; k++) {
        if ((uint64_t)queued + (uint64_t)g->sound_inflight * SG_SOUND_BLOCK >= SG_SOUND_AHEAD) break;
        f->base.internal[3] = (uint32_t)g->sound_next;
        f->base.sample_rate = (float)ST_SOUND_RATE;
        record_pass(g, f, (uint32_t)p->sound);
        f->base.internal[3] = 0;
        sg_cmd_image_barrier(f->cmd, &g->sound_target, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
        VkBufferImageCopy c = {
            .bufferOffset = g->sound_offset + (VkDeviceSize)f->slot->sound_chunks * SG_SOUND_BLOCK * 8,
            .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
            .imageExtent = { ST_SOUND_WIDTH, ST_SOUND_ROWS, 1 },
        };
        vkCmdCopyImageToBuffer(f->cmd, g->sound_target.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, f->slot->readback.buffer, 1, &c);
        sg_cmd_image_barrier(f->cmd, &g->sound_target, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        sg_cmd_barrier(f->cmd);
        f->slot->sound_chunks++;
        g->sound_next += SG_SOUND_BLOCK;
        g->sound_inflight++;
    }
}

static void record_readbacks(sg_game* g, frame_ctx* f)
{
    VkCommandBuffer cmd = f->cmd;
    const st_project* p = g->prog->proj;
    VkDeviceSize ev_bytes = SG_EVENT_HEADER + (VkDeviceSize)g->event_capacity * SG_EVENT_RECORD;
    VkBufferCopy c = { 0, 0, ev_bytes };
    vkCmdCopyBuffer(cmd, g->events.buffer, f->slot->readback.buffer, 1, &c);
    sg_cmd_barrier(cmd);
    vkCmdFillBuffer(cmd, g->events.buffer, 0, 4, 0);   /* count */
    vkCmdFillBuffer(cmd, g->events.buffer, 8, 4, 0);   /* dropped */
    f->slot->pending_events = true;
    if (p->sound_rows) {
        buffer_target* b = &g->buffers[p->sound_buffer];
        uint32_t width = (uint32_t)p->sound_slots * 3;
        if (b->exists && b->w >= width && b->h > (uint32_t)p->sound_row) {
            sg_image* img = &b->img[b->front];
            sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
            /* row y counted from the bottom is our memory row y (GL convention) */
            VkBufferImageCopy r = {
                .bufferOffset = ev_bytes, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                .imageOffset = { 0, p->sound_row, 0 }, .imageExtent = { width, 1, 1 },
            };
            vkCmdCopyImageToBuffer(cmd, img->image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, f->slot->readback.buffer, 1, &r);
            sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
            f->slot->pending_sound = true;
        }
    }
    sg_cmd_barrier(cmd);
}

/* refresh the "state" channel image from sg_state (before the ticks and again before the frame passes) */
static void copy_state_image(sg_game* g, VkCommandBuffer cmd)
{
    sg_image* img = &g->state_image;
    if (!img->image) return;
    uint32_t texels = g->state_bytes / 16, full = texels / img->width, rest = texels % img->width;
    sg_cmd_barrier(cmd);
    sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    VkBufferImageCopy c[2];
    uint32_t n = 0;
    if (full) c[n++] = (VkBufferImageCopy){ .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .imageExtent = { img->width, full, 1 } };
    if (rest) c[n++] = (VkBufferImageCopy){ .bufferOffset = (VkDeviceSize)full * img->width * 16, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                                            .imageOffset = { 0, (int32_t)full, 0 }, .imageExtent = { rest, 1, 1 } };
    if (n) vkCmdCopyBufferToImage(cmd, g->state.buffer, img->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, n, c);
    sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
}

/* ------------------------------------------------------------------ the frame */

static void present(sg_game* g, sg_view* view, VkCommandBuffer cmd, ring_slot* slot)
{
    sg_image* color = sg_view_color(view);
    sg_pipeline* pipe = sg_engine_present_pipeline(g->ctx);
    /* a scene project without an Image pass presents the scene's color target (bottom-up like every buffer) */
    sg_image* source = &g->image_target;
    if (g->prog->proj->image < 0) {
        sg_image* scene = sg_scene_module_channel(g, 0);
        if (scene) source = scene;
    }
    sg_cmd_image_barrier(cmd, source, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, color, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
    VkRenderingAttachmentInfo att = {
        .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = color->view,
        .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
        .loadOp = VK_ATTACHMENT_LOAD_OP_DONT_CARE, .storeOp = VK_ATTACHMENT_STORE_OP_STORE,
    };
    VkRenderingInfo ri = {
        .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { color->width, color->height } },
        .layerCount = 1, .colorAttachmentCount = 1, .pColorAttachments = &att,
    };
    vkCmdBeginRendering(cmd, &ri);
    if (pipe) {
        VkViewport vp = { 0, 0, (float)color->width, (float)color->height, 0, 1 };
        VkRect2D sc = { { 0, 0 }, { color->width, color->height } };
        vkCmdSetViewport(cmd, 0, 1, &vp);
        vkCmdSetScissor(cmd, 0, 1, &sc);
        VkSampler linear = sg_sampler_get(g->ctx, &(sg_sampler_desc){ VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
        sg_bind b = { .binding = 0, .image = source, .sampler = linear };
        float push[4] = { (float)color->width, (float)color->height, 0, 0 };
        sg_cmd_bind(cmd, pipe, &b, 1, push, sizeof push);
        vkCmdDraw(cmd, 3, 1, 0, 0);
        /* the on-screen touch controls (touch.c), over the picture */
        if (g->touch) {
            void* dst;
            sg_buffer* upload;
            uint32_t bytes = sg_touch_overlay_bytes();
            VkDeviceSize at = upload_alloc(g, slot, bytes, 256, &upload, &dst);
            sg_pipeline* tp = dst && sg_touch_overlay(g, dst) ? sg_touch_pipeline(g) : NULL;
            if (tp) {
                sg_bind ub = { .binding = 0, .buffer = upload, .offset = at, .range = bytes };
                sg_cmd_bind(cmd, tp, &ub, 1, push, sizeof push);
                vkCmdDraw(cmd, 3, 1, 0, 0);
            }
        }
    }
    vkCmdEndRendering(cmd);
}

sg_result game_render(sg_game* g, sg_view* view)
{
    if (g->suspended) return SG_OK;   /* sg_game_set_suspended: in the background */
    VkCommandBuffer cmd;
    sg_result r = sg_view_begin(view, &cmd);
    if (r == 1) return SG_OK;   /* minimized */
    if (r) return r;
    uint32_t vw, vh;
    sg_view_size(view, &vw, &vh);
    g->view_w = vw;
    g->view_h = vh;
    sg_view_get_display(view, &g->display);

    ring_slot* slot = &g->ring[g->ring_index];
    if (g->prog) {
        r = sg_timeline_wait(g->ctx, slot->value);
        if (r) { sg_view_end(view, NULL); return r; }
        game_collect_readbacks(g, false);
    }

    if (!g->prog) {
        /* nothing loaded (failed compile): present black */
        sg_image* color = sg_view_color(view);
        sg_cmd_image_barrier(cmd, color, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
        VkClearColorValue black = { .float32 = { 0, 0, 0, 1 } };
        VkImageSubresourceRange range = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
        vkCmdClearColorImage(cmd, color->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &black, 1, &range);
        return sg_view_end(view, NULL);
    }

    const st_project* p = g->prog->proj;
    float scale = p->resolution_scale;
    uint32_t rw = (uint32_t)((float)vw * scale), rh = (uint32_t)((float)vh * scale);
    if (rw < 1) rw = 1;
    if (rh < 1) rh = 1;
    r = ensure_targets(g, rw, rh);
    if (r) { sg_view_end(view, NULL); return r; }

    frame_ctx f = { .cmd = cmd, .slot = slot };
    slot->profile_count = 0;
    slot->profile_open = -1;
    slot->profile_frame = g->frame;
    if (sg_mem_listed()) { static uint64_t at; static bool told; if (!at) at = strtoull(getenv("SGPU_MEMORY"), NULL, 10); if (!told && (g->frame <= 1 || g->frame % 50 == 0)) { char when[40]; snprintf(when, sizeof when, "picture %llu", (unsigned long long)g->frame); sg_mem_held(g->ctx, when); } if (!told && g->frame >= at) { told = true; sg_mem_report(g->ctx); } }
    const double parts_now = g->parts ? sg_time_seconds() : 0;
    if (g->parts && !g->profile_stats && !(g->profile_stats = calloc(SG_PROFILE_CAP, sizeof *g->profile_stats))) g->parts = false;
    if (g->parts && !g->parts_left && g->frame > 60 && parts_now >= g->parts_next) { g->parts_left = PARTS_PICTURES; g->parts_next = parts_now + 30.0; }
    g->profile_enabled = sg_perf_frame(g) || g->profile_always || g->parts_left > 0;
    sg_tell_frame(g);
    if (g->parts_left) g->parts_left--;
    slot->profiled = g->profile_enabled;
    slot->perf_index = sg_perf_index(g);
    slot->stats_count = 0;
    slot->stats_open = false;
    if (slot->pipeline_stats) vkCmdResetQueryPool(cmd, slot->pipeline_stats, 0, SG_PROFILE_CAP);
    if (slot->timestamps) {
        vkCmdResetQueryPool(cmd, slot->timestamps, 0, 2 + (slot->profiled ? SG_PROFILE_CAP * 2 : 0));
        vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_NONE, slot->timestamps, 0);
    }
    sg_steps_frame(g, cmd);
    slot->upload_used = 0;
    slot->upload_current = NULL;
    slot->upload_error = SG_OK;
    for (upload_chunk* chunk = slot->upload_chunks; chunk; chunk = chunk->next) chunk->used = 0;

    /* clears: new targets, and everything after a reset */
    for (int i = 0; i < ST_MAX_BUFFERS; i++) {
        buffer_target* b = &g->buffers[i];
        if (!b->exists || !(b->needs_clear || g->clear_state)) continue;
        clear_image(cmd, &b->img[0]);
        clear_image(cmd, &b->img[1]);
        b->needs_clear = false;
    }
    if (g->image_needs_clear || g->clear_state) { clear_image(cmd, &g->image_target); g->image_needs_clear = false; }
    if (g->clear_state) {
        vkCmdFillBuffer(cmd, g->state.buffer, 0, VK_WHOLE_SIZE, 0);
        vkCmdFillBuffer(cmd, g->events.buffer, 0, VK_WHOLE_SIZE, 0);
        sg_cmd_barrier(cmd);
        vkCmdUpdateBuffer(cmd, g->events.buffer, 4, 4, &g->event_capacity);
        g->clear_state = false;
    }
    sg_cmd_barrier(cmd);
    for (uint32_t i = 0; i < g->module_count; i++) {
        module_inst* m = &g->modules[i];
        if (m->state && m->reset_pending && m->m->reset) { m->m->reset(g, m->state, cmd); sg_cmd_barrier(cmd); }
        m->reset_pending = false;
    }

    sg_touch_frame(g, view);
    update_mouse(g);
    upload_input(g, &f);
    for (uint32_t i = 0; i < g->module_count; i++)
        if (g->modules[i].state && g->modules[i].m->begin_frame) {
                /* (a scope of its own for each module's part of the frame: what it records outside any scope of its own is seen as its self time) */
                uint32_t scope = g->profile_enabled ? sg_game_profile_begin(g, cmd, "module:%s.begin_frame", g->modules[i].m->name ? g->modules[i].m->name : "?") : UINT32_MAX;
                g->modules[i].m->begin_frame(g, g->modules[i].state, cmd); sg_cmd_barrier(cmd);
                if (scope != UINT32_MAX) sg_game_profile_end(g, cmd, scope);
            }

    /* rollback (sg_game_rewind in a begin_frame): the ticks from the restored one up to where the game was run again first */
    uint32_t resim = 0;
    if (g->rewinding) {
        uint64_t n = g->rewind_from > g->tick ? g->rewind_from - g->tick : 0;
        resim = n > UINT32_MAX / 2 ? UINT32_MAX / 2 : (uint32_t)n;
        if (g->resim_limit && resim > g->resim_limit) resim = g->resim_limit;   /* the rest in later frames */
        g->resim_limit = 0;
        g->rewinding = false;
    }
    uint32_t ticks = g->ticks_due + (g->paused ? g->step_ticks : 0);
    bool run = !g->paused || g->step_ticks > 0 || resim > 0;
    if (ticks > SG_MAX_TICKS_PER_FRAME) {
        if (g->paused) g->step_ticks = ticks - SG_MAX_TICKS_PER_FRAME;
        ticks = SG_MAX_TICKS_PER_FRAME;
    } else if (g->paused) {
        g->step_ticks = 0;
    }
    g->ticks_due = 0;
    ticks += resim;   /* re-simulated ticks never count against the catch-up bound */

    if (run) {
        g->recording = &f;
        copy_state_image(g, cmd);
        sg_uniforms* u = &f.base;
        memset(u, 0, sizeof *u);
        u->resolution[0] = (float)rw; u->resolution[1] = (float)rh; u->resolution[2] = 1.0f;
        u->sample_rate = 44100.0f;
        memcpy(u->mouse, g->mouse, sizeof u->mouse);
        fill_date(u->date);
        u->tick_delta = (float)(1.0 / p->tick_rate);
        u->player = (int32_t)g->player_slot;
        u->player_count = (int32_t)(g->player_count ? g->player_count : 1);
        u->net_role = g->net_role;
        u->editor = (g->flags & SG_GAME_EDITOR) && !g->playing ? 1 : 0;
        u->platform = SG_GAME_PLATFORM;
        load_progress(g, &u->load_done, &u->load_total);
        game_display_uniforms(g, u);
        u->frame = (int32_t)g->frame;

        /* fixed ticks */
        for (uint32_t t = 0; t < ticks; t++) {
            f.tick = true;
            f.tick_in_frame = t;
            f.keyboard = t == 0 ? 1 : 2;
            u->tick = (int32_t)g->tick;
            u->time = (float)((double)g->tick / p->tick_rate);
            u->time_delta = u->tick_delta;
            u->tick_alpha = 0.0f;
            u->frame_rate = (float)p->tick_rate;
            u->mouse_delta[0] = t == 0 ? g->delta_tick[0] : 0.0f;
            u->mouse_delta[1] = t == 0 ? -g->delta_tick[1] : 0.0f;
            for (int c = 0; c < 4; c++) u->channel_time[c] = u->time;
            g->resimulating = t < resim;
            u->internal[3] = g->resimulating ? 1u : 0u;   /* sgNetResimulating(): sgEmit drops events (fire once) */
            for (uint32_t i = 0; i < g->module_count; i++)
                if (g->modules[i].state && g->modules[i].m->tick_input) {
                    uint32_t scope = g->profile_enabled ? sg_game_profile_begin(g, cmd, "module:%s.tick_input", g->modules[i].m->name ? g->modules[i].m->name : "?") : UINT32_MAX;
                    g->modules[i].m->tick_input(g, g->modules[i].state, cmd, g->tick); sg_cmd_barrier(cmd);
                    if (scope != UINT32_MAX) sg_game_profile_end(g, cmd, scope);
                }
            for (uint32_t i = 0; i < g->module_count; i++)
                if (g->modules[i].state && g->modules[i].m->pre_tick) {
                /* (a scope of its own for each module's part of the frame: what it records outside any scope of its own is seen as its self time) */
                uint32_t scope = g->profile_enabled ? sg_game_profile_begin(g, cmd, "module:%s.pre_tick", g->modules[i].m->name ? g->modules[i].m->name : "?") : UINT32_MAX;
                g->modules[i].m->pre_tick(g, g->modules[i].state, cmd, g->tick); sg_cmd_barrier(cmd);
                if (scope != UINT32_MAX) sg_game_profile_end(g, cmd, scope);
            }
            for (uint32_t k = 0; k < p->order_count; k++)
                if (p->passes[p->order[k]].tick) record_pass(g, &f, (uint32_t)p->order[k]);
            for (uint32_t i = 0; i < g->module_count; i++)
                if (g->modules[i].state && g->modules[i].m->tick) {
                /* (a scope of its own for each module's part of the frame: what it records outside any scope of its own is seen as its self time) */
                uint32_t scope = g->profile_enabled ? sg_game_profile_begin(g, cmd, "module:%s.tick", g->modules[i].m->name ? g->modules[i].m->name : "?") : UINT32_MAX;
                g->modules[i].m->tick(g, g->modules[i].state, cmd, g->tick); sg_cmd_barrier(cmd);
                if (scope != UINT32_MAX) sg_game_profile_end(g, cmd, scope);
            }
            for (uint32_t i = 0; i < g->module_count; i++)
                if (g->modules[i].state && g->modules[i].m->post_tick) {
                    uint32_t scope = g->profile_enabled ? sg_game_profile_begin(g, cmd, "module:%s.post_tick", g->modules[i].m->name ? g->modules[i].m->name : "?") : UINT32_MAX;
                    g->modules[i].m->post_tick(g, g->modules[i].state, cmd, g->tick); sg_cmd_barrier(cmd);
                    if (scope != UINT32_MAX) sg_game_profile_end(g, cmd, scope);
                }
            g->tick++;
            sg_stall_tick(g->tick);
        }
        g->resimulating = false;
        u->internal[3] = 0;
        if (ticks) {
            memset(g->pressed_tick, 0, sizeof g->pressed_tick);
            g->delta_tick[0] = g->delta_tick[1] = 0;
            for (int i = 0; i < 64; i++) {
                memset(g->remote[i].pressed_tick, 0, sizeof g->remote[i].pressed_tick);
                g->remote[i].net_events = 0;   /* a state-sync join / leave: seen by exactly one tick */
                g->remote[i].delta_tick[0] = g->remote[i].delta_tick[1] = 0;
            }
        }

        /* frame passes */
        if (ticks) copy_state_image(g, cmd);
        f.tick = false;
        f.tick_in_frame = 0;
        f.keyboard = 0;
        double dt = g->paused ? (double)ticks / p->tick_rate : g->frame_dt;
        u->tick = (int32_t)g->tick;
        u->time = (float)g->time;
        u->time_delta = (float)dt;
        u->frame_rate = dt > 0 ? (float)(1.0 / dt) : 60.0f;
        u->tick_alpha = sg_game_tick_alpha(g);
        u->mouse_delta[0] = g->delta_frame[0];
        u->mouse_delta[1] = -g->delta_frame[1];
        for (int c = 0; c < 4; c++) u->channel_time[c] = (float)g->time;
        for (uint32_t i = 0; i < g->module_count; i++)
            if (g->modules[i].state && g->modules[i].m->pre_frame) {
                /* (a scope of its own for each module's part of the frame: what it records outside any scope of its own is seen as its self time) */
                uint32_t scope = g->profile_enabled ? sg_game_profile_begin(g, cmd, "module:%s.pre_frame", g->modules[i].m->name ? g->modules[i].m->name : "?") : UINT32_MAX;
                g->modules[i].m->pre_frame(g, g->modules[i].state, cmd); sg_cmd_barrier(cmd);
                if (scope != UINT32_MAX) sg_game_profile_end(g, cmd, scope);
            }
        for (uint32_t k = 0; k < p->order_count; k++)
            if (!p->passes[p->order[k]].tick) record_pass(g, &f, (uint32_t)p->order[k]);
        for (uint32_t i = 0; i < g->module_count; i++)
            if (g->modules[i].state && g->modules[i].m->frame) {
                /* (a scope of its own for each module's part of the frame: what it records outside any scope of its own is seen as its self time) */
                uint32_t scope = g->profile_enabled ? sg_game_profile_begin(g, cmd, "module:%s.frame", g->modules[i].m->name ? g->modules[i].m->name : "?") : UINT32_MAX;
                g->modules[i].m->frame(g, g->modules[i].state, cmd); sg_cmd_barrier(cmd);
                if (scope != UINT32_MAX) sg_game_profile_end(g, cmd, scope);
            }
        if (p->image >= 0 && !g->no_draw) record_pass(g, &f, (uint32_t)p->image);
        record_sound(g, &f);
        record_readbacks(g, &f);
        g->frame++;
        sg_touch_consumed(g, ticks > 0);
        memset(g->pressed_frame, 0, sizeof g->pressed_frame);
        g->wheel = 0;
        g->delta_frame[0] = g->delta_frame[1] = 0;
        for (int i = 0; i < 64; i++) {
            memset(g->remote[i].pressed_frame, 0, sizeof g->remote[i].pressed_frame);
            g->remote[i].delta_frame[0] = g->remote[i].delta_frame[1] = 0;
        }
        g->frame_dt = 0;
        g->recording = NULL;
    }

    if (!slot->upload_error && !g->no_draw) present(g, view, cmd, slot);   /* sg_game_simulate: the view is only cleared */
    else clear_image(cmd, sg_view_color(view));
    if (slot->timestamps) {
        /* close scopes a caller never ended: every query of the readback range must be written (profile_collect skips them) */
        if (slot->pipeline_stats && slot->stats_open) { vkCmdEndQuery(cmd, slot->pipeline_stats, slot->stats_count - 1); slot->stats_open = false; }
        for (uint32_t i = 0; i < slot->profile_count; i++)
            if (!slot->profile_spans[i].ended) vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, slot->timestamps, 3 + i * 2);
        vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, slot->timestamps, 1);
        slot->pending_timestamps = true;
    }
    uint64_t value = 0;
    r = sg_view_end(view, &value);
    slot->value = value;
    g->ring_index = (g->ring_index + 1) % SG_RING;
    return r ? r : slot->upload_error;
}

/* ------------------------------------------------------------------ dispatch for modules (components) */

uint32_t sg_game_profile_begin(sg_game* g, VkCommandBuffer cmd, const char* format, ...)
{
    if (!g || !g->profile_enabled || !g->recording) return UINT32_MAX;
    frame_ctx* f = g->recording;
    ring_slot* slot = f->slot;
    if (cmd != f->cmd || !slot->timestamps || !slot->profile_spans) return UINT32_MAX;
    if (slot->profile_count >= SG_PROFILE_CAP) {
        static bool warned;
        if (!warned) { warned = true; sg_log(g->ctx, SG_LOG_WARN, "profile: more than %u GPU scopes in a frame, the rest are dropped (game_internal.h SG_PROFILE_CAP)", SG_PROFILE_CAP); }
        return UINT32_MAX;
    }
    uint32_t token = slot->profile_count++;
    va_list args;
    va_start(args, format);
    vsnprintf(slot->profile_spans[token].name, sizeof slot->profile_spans[token].name, format, args);
    va_end(args);
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, slot->timestamps, 2 + token * 2);
    /* Draw scopes are recorded inside one rendering instance and never nest: one statistics query each. */
    const char* n = slot->profile_spans[token].name;
    slot->profile_spans[token].stats = -1;
    slot->profile_spans[token].ended = false;
    slot->profile_spans[token].parent = slot->profile_open;
    slot->profile_open = (int32_t)token;
    if (slot->pipeline_stats && !slot->stats_open && slot->stats_count < SG_PROFILE_CAP
        && (!strncmp(n, "mesh:", 5) || !strncmp(n, "depth:", 6) || !strncmp(n, "shadow:", 7) || !strncmp(n, "draw:", 5) || !strncmp(n, "prepass:", 8) || !strncmp(n, "capture:", 8) || !strncmp(n, "resolve:", 8))) {
        slot->profile_spans[token].stats = (int32_t)slot->stats_count;
        vkCmdBeginQuery(cmd, slot->pipeline_stats, slot->stats_count++, 0);
        slot->stats_open = true;
    }
    return token;
}

void sg_game_profile_end(sg_game* g, VkCommandBuffer cmd, uint32_t token)
{
    if (!g || !g->profile_enabled || !g->recording || token == UINT32_MAX) return;
    frame_ctx* f = g->recording;
    if (cmd == f->cmd && token < f->slot->profile_count) {
        gpu_profile_span* span = &f->slot->profile_spans[token];
        if (span->ended) {   /* a token ended twice (a caller reused its variable): a second timestamp write is invalid */
            static bool warned;
            if (!warned) { warned = true; sg_log(g->ctx, SG_LOG_WARN, "profile: GPU scope '%s' ended twice", span->name); }
            return;
        }
        if (span->stats >= 0 && f->slot->stats_open) {
            vkCmdEndQuery(cmd, f->slot->pipeline_stats, (uint32_t)span->stats);
            f->slot->stats_open = false;
        }
        vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, f->slot->timestamps, 3 + token * 2);
        span->ended = true;
        /* back to the enclosing scope (past any inner scope that was left open) */
        int32_t open = f->slot->profile_open;
        while (open >= 0 && open != (int32_t)token) open = f->slot->profile_spans[open].parent;
        f->slot->profile_open = open >= 0 ? span->parent : f->slot->profile_open;
    }
}

void sg_game_dispatch(sg_game* g, VkCommandBuffer cmd, sg_pipeline* pipe, const void* push, uint32_t push_bytes,
                      uint32_t gx, uint32_t gy, uint32_t gz)
{
    sg_game_dispatch_ex(g, cmd, pipe, push, push_bytes, gx, gy, gz, NULL, 0, true);
}

void sg_game_dispatch_indirect(sg_game* g, VkCommandBuffer cmd, sg_pipeline* pipe, const void* push, uint32_t push_bytes,
                               sg_buffer* args, VkDeviceSize offset)
{
    if (!args || !args->buffer) return;
    sg_game_dispatch_ex(g, cmd, pipe, push, push_bytes, 0, 0, 0, args, offset, true);
}

bool sg_game_dispatch_ex(sg_game* g, VkCommandBuffer cmd, sg_pipeline* pipe, const void* push, uint32_t push_bytes,
                         uint32_t gx, uint32_t gy, uint32_t gz, sg_buffer* args, VkDeviceSize offset, bool barrier)
{
    frame_ctx* f = g->recording;
    if (!f || !pipe || !pipe->pipeline) return false;
    /* a compute pass with no channels: black textures, everything else exactly as the project's passes get it */
    st_pass pass;
    memset(&pass, 0, sizeof pass);
    pass.kind = ST_PASS_COMPUTE;
    sg_bind binds[SG_BINDING_MAX];
    uint32_t n = build_binds(g, f, &pass, 0xFFFFu, binds);
    if (!n) return false;
    if (args) sg_cmd_dispatch_indirect(cmd, pipe, binds, n, push, push_bytes, args, offset);
    else sg_cmd_dispatch(cmd, pipe, binds, n, push, push_bytes, gx, gy, gz);
    if (barrier) sg_cmd_barrier(cmd);
    return true;
}

uint32_t sg_game_dispatch_binds(sg_game* g, sg_bind* out)
{
    frame_ctx* f = g ? g->recording : NULL;
    if (!f) return 0;
    st_pass pass;
    memset(&pass, 0, sizeof pass);
    pass.kind = ST_PASS_COMPUTE;
    return build_binds(g, f, &pass, 0xFFFFu, out);
}

/* Binds for programs that run outside the game's passes (scene render hooks): like sg_game_dispatch, with the uniforms
   written into ubo. Inside a recorded frame they are that frame's (frame variant); outside one (an editor view render)
   they are made from the game's clock and input state. */
uint32_t sg_game_external_binds(sg_game* g, VkCommandBuffer cmd, sg_buffer* ubo, uint32_t width, uint32_t height, sg_bind* out)
{
    if (!g || !g->prog || !ubo) return 0;
    frame_ctx* rec = g->recording;
    frame_ctx f = { .cmd = cmd, .slot = &g->ring[g->ring_index] };
    if (rec) f.base = rec->base;
    else {
        sg_uniforms* u = &f.base;
        const st_project* p = g->prog->proj;
        memcpy(u->mouse, g->mouse, sizeof u->mouse);
        fill_date(u->date);
        u->sample_rate = 44100.0f;
        u->tick_delta = (float)(1.0 / p->tick_rate);
        u->player = (int32_t)g->player_slot;
        u->player_count = (int32_t)(g->player_count ? g->player_count : 1);
        u->net_role = g->net_role;
        u->editor = (g->flags & SG_GAME_EDITOR) && !g->playing ? 1 : 0;
        u->platform = SG_GAME_PLATFORM;
        load_progress(g, &u->load_done, &u->load_total);
        game_display_uniforms(g, u);
        u->frame = (int32_t)g->frame;
        u->tick = (int32_t)g->tick;
        u->time = (float)g->time;
        u->time_delta = (float)g->frame_dt;
        if (u->editor) {
            /* edit mode: the game isn't updated, but rendering components still animate (iTime = wall clock) */
            double now = sg_time_seconds();
            if (g->edit_epoch <= 0) g->edit_epoch = now;
            u->time = (float)(now - g->edit_epoch);
            u->time_delta = 1.0f / 60.0f;
        }
        u->frame_rate = 60.0f;
        u->tick_alpha = sg_game_tick_alpha(g);
        for (int c = 0; c < 4; c++) u->channel_time[c] = (float)g->time;
    }
    f.base.resolution[0] = (float)width; f.base.resolution[1] = (float)height; f.base.resolution[2] = 1.0f;
    game_display_uniforms(g, &f.base);
    f.tick = false;
    f.keyboard = 0;
    st_pass pass;
    memset(&pass, 0, sizeof pass);
    pass.kind = ST_PASS_COMPUTE;
    uint32_t n = build_binds_ex(g, &f, &pass, 0xFFFFu, ubo, out);
    sg_uniforms u = f.base;
    u.internal[0] = 0xFFFFu;
    vkCmdUpdateBuffer(cmd, ubo->buffer, 0, sizeof u, &u);
    sg_cmd_barrier(cmd);
    return n;
}
