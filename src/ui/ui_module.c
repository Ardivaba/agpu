/* ui_module.c — the "ui" runtime module: the GPU UI kit's buffer, fonts, text kernel and drawing (src/ui/README.md).
 *
 * GPU UI code (shaders/components/sgpu_ui.glsl, GPU#'s Ui.*) runs in the components' OnUpdate and writes into one
 * storage buffer (binding 25, every pass's layout): draw records for the screen and for world panels, text runs,
 * world panel frames, and per-instance interaction contexts. This module owns that buffer and, per frame:
 *   pre_frame  rewrites the 128-byte header (counters to zero, the pointer, the render size, the frame number);
 *   prepare    (the scene's first render of the frame) runs ui_text.comp: text runs become glyph records;
 *   post       draws world records into the lit HDR image, depth tested (before tonemapping, colours un-tonemapped);
 *   final      draws screen records into the finished, tonemapped image (after the composite: exact sRGB).
 * The CPU never reads anything back. Fonts (the built-in Roboto and project.json "sgpu": {"ui": {"fonts": [...]}})
 * become a signed distance field atlas (an R8 array, one layer per font) and a glyph table, built once.
 *
 * The module is idle (no buffer, no passes) until the project's components use the UI: a .gs file calling Ui.* or a
 * .glsl file including sgpu_ui.glsl in the components folder. */
#include "game/module.h"
#include "game/game_internal.h"
#include "components/comp.h"
#include "shadertoy/project.h"
#include "scene/scene.h"
#include "sg_engine_shaders.h"
#include "stb_truetype.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>   /* FindFirstFileA (web: web/compat) */

sg_scene* sg_scene_module_get(sg_game* game);   /* scene_module.c */
const char* sg_components_dir(sg_game* game);   /* comp_module.c */
uint32_t    sg_net_ui_words(sg_game* game);                              /* src/net/net_api.c */
uint32_t    sg_net_ui_cpu_words(sg_game* game);
void        sg_net_ui_fill(sg_game* game, uint32_t* words, uint32_t n);  /* src/net/net_api.c */

#define UI_BINDING 25u   /* SG_BINDING_MODULES + 1: sgpu_ui.glsl; particles own binding 26 */

/* capacities (records of 16 words, runs of 64, contexts of 256, panels of 16) */
#define UI_FONTS_MAX 8u
#define UI_SCAP      16384u
#define UI_WCAP      8192u
#define UI_RUNCAP    4096u
#define UI_CTXCAP    64u
#define UI_PANELCAP  256u
#define UI_HEADER    160u  /* 64 words of header, then a spare GSX node (sgpu_gsx.glsl SG_GSX_SCRATCH) */
/* GSX arenas (sgpu_gsx.glsl SG_GSX_*): a header, the persistent records, a frame's nodes and its texts */
#define UI_GSX_ARENAS      16u
#define UI_GSX_ARENA_WORDS (96u + 1024u * 12u + 4097u * 80u + 1024u * 34u)

/* the net region (sgpu_net_ui.glsl): the session for screens, filled each frame by src/net/net_api.c; sized from the
   project's player count (no fixed cap) when the module activates */
#define OFF_NET    UI_HEADER
#define OFF_PERF   (UI_HEADER + st->net_words)   /* what a frame costs (sgpu_perf.glsl), filled by src/game/perf.c */
#define OFF_GLYPH  (OFF_PERF + SG_PERF_WORDS)
#define OFF_CTX    (OFF_GLYPH + UI_FONTS_MAX * 256u * 8u)
#define OFF_PANEL  (OFF_CTX + UI_CTXCAP * 256u)
#define OFF_SPRIM  (OFF_PANEL + UI_PANELCAP * 16u)
#define OFF_WPRIM  (OFF_SPRIM + UI_SCAP * 16u)
#define OFF_RUN    (OFF_WPRIM + UI_WCAP * 16u)
#define OFF_GSX    (OFF_RUN + UI_RUNCAP * 64u)
#define OFF_BLOCK  (OFF_GSX + UI_GSX_ARENAS * UI_GSX_ARENA_WORDS)   /* what each screen reserved, and the order of drawing (ui_order.comp) */
#define UI_BLOCKCAP 1024u
#define OFF_ORDER  (OFF_BLOCK + UI_BLOCKCAP * 3u)
#define UI_WORDS   (OFF_ORDER + UI_SCAP + UI_WCAP)

/* font atlas */
#define FONT_EM    48.0f
#define FONT_PAD   7
#define ATLAS_W    1024u
#define ATLAS_H    1024u

/* bytes 128..159 of GPU# text: these code points (the compiler maps them; keep in step with GSharp's Text table) */
static const uint32_t k_extra[] = { 0x2022, 0x2026, 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x20AC,
                                    0x2190, 0x2191, 0x2192, 0x2193, 0x2122, 0x2713, 0x2715, 0x25B2, 0x25BC,
                                    0x25B6, 0x25C0, 0x2605, 0x2665, 0x00D7 };

typedef struct ui_state {
    sg_game*    game;
    sg_context* ctx;
    bool        active, failed, checked;
    char        checked_dir[1024];
    bool        world_used;
    uint32_t    net_words;          /* the net region's size (OFF_NET) */
    uint32_t    net_cpu_words;      /* its CPU-written part (the rest: GPU-written viewer rows) */
    uint32_t    net_pending[8];     /* its GPU-written words, read back (Network.SetInputWord) */
    uint32_t*   net_fill;           /* CPU copy written each frame */
    sg_buffer   buf;
    sg_buffer   upload;          /* the glyph table, copied in once */
    bool        need_init;
    sg_image    atlas;
    VkSampler   sampler;
    uint32_t    fonts;
    sg_pipeline text_pipe, order_pipe, screen_pipe, world_pipe;
    sg_pipeline gsx_pipe[3];        /* a deferred tree's layout, the reserve, the paint (shaders/engine/ui_gsx.glsl) */
    bool        deferred;           /* project.json "sgpu": {"ui": {"deferred": true}} */
    bool        pipes_ok;
    VkDescriptorSetLayout tex_layout;
    bool        hooked, expanded;
    uint32_t    frame;
    /* the header and the contexts copied for the host each frame (sg_game_ui_modal), two slots in flight */
    sg_buffer   ctx_rb[2];
    uint64_t    ctx_rb_value[2];
    uint32_t    ctx_rb_frame[2];    /* the frame each copy was recorded in: three frames on it has run, whatever the timeline says */
    bool        ctx_rb_pending[2];
    int         ctx_rb_next;
    int32_t     modal;
    int32_t     typing;             /* a text field has the focus (sg_ui_text_focus) */
    uint32_t    snap_frame, hot_frame;   /* the newest copy's UI frame, and the frame screen UI was last under the pointer */
    /* SGPU_UI_PROFILE=1: GPU time of the text kernel, the world pass and the screen pass, logged every 120 frames */
    VkQueryPool prof_pool;
    bool        prof_written[8];
    double      prof_sum[4];
    uint32_t    prof_n;
} ui_state;

static void prof_stamp(ui_state* st, VkCommandBuffer cmd, uint32_t q)
{
    if (!st->prof_pool) return;
    if (q % 2 == 0) vkCmdResetQueryPool(cmd, st->prof_pool, q, 2);
    vkCmdWriteTimestamp2(cmd, q % 2 ? VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT : VK_PIPELINE_STAGE_2_TOP_OF_PIPE_BIT, st->prof_pool, q);
    st->prof_written[q] = true;
}

/* the last finished frame's stamps (no wait), averaged and logged */
static void prof_collect(ui_state* st)
{
    if (!st->prof_pool) return;
    uint64_t t[16];
    if (vkGetQueryPoolResults(st->ctx->device, st->prof_pool, 0, 8, sizeof t, t, 16, VK_QUERY_RESULT_64_BIT | VK_QUERY_RESULT_WITH_AVAILABILITY_BIT) < 0) return;
    double period = st->ctx->props.limits.timestampPeriod / 1e6;
    for (int k = 0; k < 4; k++)
        if (st->prof_written[2 * k] && t[4 * k + 1] && t[4 * k + 3]) st->prof_sum[k] += (double)(t[4 * k + 2] - t[4 * k]) * period;
    if (++st->prof_n % 120 == 0) {
        sg_log(st->ctx, SG_LOG_INFO, "ui profile: text kernel %.4f ms, world pass %.4f ms, screen pass %.4f ms, components' OnUpdate to "
               "the scene's prepare %.4f ms (avg of 120 frames)", st->prof_sum[0] / 120.0, st->prof_sum[1] / 120.0, st->prof_sum[2] / 120.0, st->prof_sum[3] / 120.0);
        st->prof_sum[0] = st->prof_sum[1] = st->prof_sum[2] = st->prof_sum[3] = 0;
    }
}

/* ------------------------------------------------------------------ usage scan */

static bool file_uses_ui(const char* path, bool gs)
{
    size_t n = 0;
    char* text = sg_read_file(path, &n);
    if (!text) return false;
    /* Network's session members (names, room code, LAN list, SetInputWord) read the UI buffer's net region */
    static const char* const net_gs[] = { "Network.State", "Network.FailReason", "Network.RoomCode", "Network.JoinLink", "Network.Lan",
                                          "Network.IsLanOnly", "Network.SetInputWord", "Network.Player(", "Network.Join(", "Network.SetName",
                                          "Network.SetViewer", "Radius =", "Perf." };
    bool uses = gs ? (strstr(text, "Ui.") != NULL) : (strstr(text, "sgpu_ui.glsl") != NULL || strstr(text, "sgpu_gsx.glsl") != NULL || strstr(text, "sgpu_net_ui.glsl") != NULL || strstr(text, "sgpu_perf.glsl") != NULL);
    if (gs && !uses) for (size_t i = 0; i < sizeof net_gs / sizeof *net_gs && !uses; i++) uses = strstr(text, net_gs[i]) != NULL;
    free(text);
    return uses;
}

static void scan_dir(const char* dir, int depth, bool* uses, bool* world)
{
    if (depth > 8 || (*uses && *world)) return;
    char pattern[1100];
    snprintf(pattern, sizeof pattern, "%s\\*", dir);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pattern, &fd);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        if (fd.cFileName[0] == '.') continue;
        char full[1100];
        snprintf(full, sizeof full, "%s/%s", dir, fd.cFileName);
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) { scan_dir(full, depth + 1, uses, world); continue; }
        size_t L = strlen(fd.cFileName);
        bool gs = L > 3 && _stricmp(fd.cFileName + L - 3, ".gs") == 0;
        bool glsl = L > 5 && _stricmp(fd.cFileName + L - 5, ".glsl") == 0;
        bool gsx = L > 4 && _stricmp(fd.cFileName + L - 4, ".gsx") == 0;   /* GSX is UI */
        if (!gs && !glsl && !gsx) continue;
        if (gsx || file_uses_ui(full, gs)) {
            *uses = true;
            size_t n = 0;
            char* text = sg_read_file(full, &n);
            if (text && (strstr(text, "BeginWorld") || strstr(text, "sgUiBeginWorld"))) *world = true;
            free(text);
        }
    } while (FindNextFileA(h, &fd));
    FindClose(h);
}

/* ------------------------------------------------------------------ fonts */

static uint32_t pack_unorm16x2(float a, float b)
{
    uint32_t x = (uint32_t)lroundf(fminf(fmaxf(a, 0.0f), 1.0f) * 65535.0f);
    uint32_t y = (uint32_t)lroundf(fminf(fmaxf(b, 0.0f), 1.0f) * 65535.0f);
    return x | (y << 16);
}
static uint32_t fbits(float f) { uint32_t u; memcpy(&u, &f, 4); return u; }

static uint32_t codepoint_of(uint32_t c)
{
    if (c >= 128 && c < 128 + sizeof k_extra / sizeof k_extra[0]) return k_extra[c - 128];
    if (c < 32 || (c >= 127 && c < 160)) return 0;
    return c;
}

/* one font into layer `layer` of pixels (ATLAS_W x ATLAS_H) and its 256 x 8 words of glyph table */
static bool font_build(const unsigned char* ttf, uint32_t layer, uint8_t* pixels, uint32_t* table, char* err, size_t errcap)
{
    stbtt_fontinfo info;
    if (!stbtt_InitFont(&info, ttf, stbtt_GetFontOffsetForIndex(ttf, 0))) { snprintf(err, errcap, "not a TrueType font"); return false; }
    float scale = stbtt_ScaleForMappingEmToPixels(&info, FONT_EM);
    int asc, desc, gap;
    stbtt_GetFontVMetrics(&info, &asc, &desc, &gap);
    uint32_t* m = table;
    m[0] = fbits((float)asc * scale / FONT_EM);
    m[1] = fbits((float)-desc * scale / FONT_EM);
    m[2] = fbits((float)gap * scale / FONT_EM);
    m[3] = layer;
    m[4] = fbits((float)FONT_PAD / FONT_EM);
    uint8_t* img = pixels + (size_t)layer * ATLAS_W * ATLAS_H;
    uint32_t x = 1, y = 1, row = 0;
    int qgl = stbtt_FindGlyphIndex(&info, '?');
    for (uint32_t c = 1; c < 256; c++) {
        uint32_t* g = table + c * 8;
        uint32_t cp = codepoint_of(c);
        if (!cp) continue;
        int gi = stbtt_FindGlyphIndex(&info, (int)cp);
        if (!gi && cp != 32) gi = qgl;
        int adv, lsb;
        stbtt_GetGlyphHMetrics(&info, gi, &adv, &lsb);
        g[6] = fbits((float)adv * scale / FONT_EM);
        if (cp == 32) continue;
        int w = 0, h = 0, xo = 0, yo = 0;
        unsigned char* sdf = stbtt_GetGlyphSDF(&info, scale, gi, FONT_PAD, 128, 128.0f / (float)FONT_PAD, &w, &h, &xo, &yo);
        if (!sdf) continue;
        if (x + (uint32_t)w + 1 > ATLAS_W) { x = 1; y += row + 1; row = 0; }
        if (y + (uint32_t)h + 1 > ATLAS_H) { stbtt_FreeSDF(sdf, NULL); snprintf(err, errcap, "atlas full at character %u", c); return false; }
        for (int r = 0; r < h; r++) memcpy(img + (size_t)(y + (uint32_t)r) * ATLAS_W + x, sdf + (size_t)r * (size_t)w, (size_t)w);
        stbtt_FreeSDF(sdf, NULL);
        g[0] = fbits((float)xo / FONT_EM);
        g[1] = fbits((float)yo / FONT_EM);
        g[2] = fbits((float)(xo + w) / FONT_EM);
        g[3] = fbits((float)(yo + h) / FONT_EM);
        g[4] = pack_unorm16x2((float)x / ATLAS_W, (float)y / ATLAS_H);
        g[5] = pack_unorm16x2((float)(x + (uint32_t)w) / ATLAS_W, (float)(y + (uint32_t)h) / ATLAS_H);
        g[7] = 1;
        x += (uint32_t)w + 1;
        if ((uint32_t)h > row) row = (uint32_t)h;
    }
    return true;
}

static bool resolve_font(ui_state* st, const char* rel, char* out, size_t cap)
{
    const st_project* proj = sg_game_st_project(st->game);
    if (proj && st_resolve_path(proj, rel, out, cap)) return true;
    const char* code = sg_components_dir(st->game);
    if (code && code[0]) {
        char parent[1024];
        sg_path_dir(code, parent, sizeof parent);
        sg_path_join(out, cap, parent, rel);
        FILE* f = fopen(out, "rb");
        if (f) { fclose(f); return true; }
    }
    return false;
}

static sg_result fonts_build(ui_state* st, uint32_t* table)
{
    const cJSON* list = cJSON_GetObjectItemCaseSensitive(cJSON_GetObjectItemCaseSensitive(cJSON_GetObjectItemCaseSensitive(
        sg_game_project(st->game), "sgpu"), "ui"), "fonts");
    uint32_t want = 1 + (cJSON_IsArray(list) ? (uint32_t)cJSON_GetArraySize(list) : 0u);
    if (want > UI_FONTS_MAX) want = UI_FONTS_MAX;
    uint8_t* pixels = calloc((size_t)want * ATLAS_W * ATLAS_H, 1);
    if (!pixels) return sg_fail(SG_ERROR, "ui: out of memory");
    char err[256];
    uint32_t size;
    const unsigned char* builtin = sg_builtin_font_ttf(&size);
    uint32_t n = 0;
    if (font_build(builtin, n, pixels, table + n * 256u * 8u, err, sizeof err)) n++;
    for (uint32_t i = 1; i < want; i++) {
        const cJSON* e = cJSON_GetArrayItem(list, (int)(i - 1));
        const char* rel = cJSON_IsString(e) ? e->valuestring : "";
        char path[1024];
        unsigned char* ttf = NULL;
        size_t bytes = 0;
        if (rel[0] && resolve_font(st, rel, path, sizeof path)) ttf = (unsigned char*)sg_read_file(path, &bytes);
        /* a missing font keeps its index (the built-in font stands in), so later indices still match the compiler's */
        if (!ttf || !font_build(ttf, n, pixels, table + n * 256u * 8u, err, sizeof err)) {
            sg_log(st->ctx, SG_LOG_WARN, "ui: font %u \"%s\": %s (the built-in font stands in)", i, rel, ttf ? err : "not found");
            memcpy(table + n * 256u * 8u, table, 256u * 8u * 4u);
            table[n * 256u * 8u + 3u] = 0;
        }
        free(ttf);
        n++;
    }
    st->fonts = n;
    /* mipmapped: world panels seen from afar minify the field (an averaged distance field still has its edge at 0.5) */
    sg_image_desc d = { ATLAS_W, ATLAS_H, 1, 0, n, VK_FORMAT_R8_UNORM, 0, VK_IMAGE_VIEW_TYPE_2D_ARRAY };
    sg_result r = sg_image_create(st->ctx, &d, &st->atlas);
    if (r == SG_OK) r = sg_immediate_image_upload(st->ctx, &st->atlas, pixels, (VkDeviceSize)n * ATLAS_W * ATLAS_H, true);
    free(pixels);
    st->sampler = sg_sampler_get(st->ctx, &(sg_sampler_desc){ VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_LINEAR, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, true });
    return r;
}

/* ------------------------------------------------------------------ activation */

static void ui_render_hook(ui_state* st);

static sg_result ui_activate(ui_state* st)
{
    double t0 = sg_time_seconds();
    st->net_words = sg_net_ui_words(st->game);
    st->net_cpu_words = sg_net_ui_cpu_words(st->game);
    free(st->net_fill);
    st->net_fill = calloc(st->net_words, 4);
    if (!st->net_fill) return SG_ERROR;
    sg_result r = sg_buffer_create(st->ctx, (VkDeviceSize)UI_WORDS * 4u, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT | SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &st->buf);
    if (r) return r;
    size_t table_bytes = (size_t)UI_FONTS_MAX * 256u * 8u * 4u;
    if ((r = sg_buffer_create(st->ctx, table_bytes, 0, SG_MEM_UPLOAD, &st->upload))) return r;
    memset(st->upload.mapped, 0, table_bytes);
    if ((r = fonts_build(st, (uint32_t*)st->upload.mapped))) return r;
    sg_spirv cs = { (uint32_t*)sg_spv_ui_text_comp, sizeof sg_spv_ui_text_comp };
    sg_binding_layout b0 = { 0, SG_BIND_STORAGE_BUFFER };
    if ((r = sg_compute_pipeline_create(st->ctx, &cs, "main", &b0, 1, 0, &st->text_pipe))) return r;
    sg_spirv os = { (uint32_t*)sg_spv_ui_order_comp, sizeof sg_spv_ui_order_comp };
    if ((r = sg_compute_pipeline_create(st->ctx, &os, "main", &b0, 1, 0, &st->order_pipe))) return r;
    if (st->deferred) sg_log(st->ctx, SG_LOG_INFO, "ui: GSX trees are laid out and painted by the engine (sgpu.ui.deferred)");
    if (st->deferred) {
        sg_spirv gs[3] = { { (uint32_t*)sg_spv_ui_gsx_layout_comp, sizeof sg_spv_ui_gsx_layout_comp }, { (uint32_t*)sg_spv_ui_gsx_reserve_comp, sizeof sg_spv_ui_gsx_reserve_comp },
                           { (uint32_t*)sg_spv_ui_gsx_paint_comp, sizeof sg_spv_ui_gsx_paint_comp } };
        for (int i = 0; i < 3; i++) if ((r = sg_compute_pipeline_create(st->ctx, &gs[i], "main", &b0, 1, 0, &st->gsx_pipe[i]))) return r;
    }
    if (getenv("SGPU_UI_PROFILE")) {
        VkQueryPoolCreateInfo qi = { .sType = VK_STRUCTURE_TYPE_QUERY_POOL_CREATE_INFO, .queryType = VK_QUERY_TYPE_TIMESTAMP, .queryCount = 8 };
        if (vkCreateQueryPool(st->ctx->device, &qi, NULL, &st->prof_pool) != VK_SUCCESS) st->prof_pool = VK_NULL_HANDLE;
    }
    st->need_init = true;
    st->active = true;
    sg_log(st->ctx, SG_LOG_INFO, "ui: on (%u font%s, %.1f MB, %.0f ms)", st->fonts, st->fonts == 1 ? "" : "s",
           (double)UI_WORDS * 4.0 / 1048576.0, (sg_time_seconds() - t0) * 1000.0);
    return SG_OK;
}

/* the screen / world pipelines need the components' texture set layout (images): built at the first render */
static bool ui_pipelines(ui_state* st)
{
    VkDescriptorSetLayout tl = VK_NULL_HANDLE;
    VkDescriptorSet ts = VK_NULL_HANDLE;
    sg_components_textures(st->game, &tl, &ts);
    if (st->pipes_ok && tl == st->tex_layout) return true;
    if (st->pipes_ok) { sg_pipeline_destroy(st->ctx, &st->screen_pipe); sg_pipeline_destroy(st->ctx, &st->world_pipe); st->pipes_ok = false; }
    if (st->failed || !tl) return false;
    sg_spirv vs = { (uint32_t*)sg_spv_ui_vert, sizeof sg_spv_ui_vert }, fs = { (uint32_t*)sg_spv_ui_frag, sizeof sg_spv_ui_frag };
    sg_binding_layout b[] = { { 0, SG_BIND_STORAGE_BUFFER }, { 1, SG_BIND_UNIFORM_BUFFER }, { 2, SG_BIND_SAMPLED_IMAGE } };
    sg_graphics_desc d = {
        .vs = &vs, .fs = &fs, .bindings = b, .binding_count = 3, .push_bytes = 16,
        .color_formats = { VK_FORMAT_R8G8B8A8_UNORM }, .color_count = 1, .depth_format = VK_FORMAT_UNDEFINED,
        .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
        .depth_test = false, .depth_write = false, .blend_alpha = true, .blend_premultiplied = true, .set1 = tl,
    };
    sg_result r = sg_graphics_pipeline_create(st->ctx, &d, &st->screen_pipe);
    if (r == SG_OK) {
        d.color_formats[0] = SG_SCENE_FORMAT_HDR;
        d.depth_format = SG_SCENE_FORMAT_DEPTH;
        d.depth_test = true;
        r = sg_graphics_pipeline_create(st->ctx, &d, &st->world_pipe);
    }
    if (r) { sg_log(st->ctx, SG_LOG_ERROR, "ui: pipelines: %s", sg_last_error()); st->failed = true; return false; }
    st->tex_layout = tl;
    st->pipes_ok = true;
    return true;
}

/* ------------------------------------------------------------------ scene hooks */

static void ui_draw(ui_state* st, VkCommandBuffer cmd, const sg_scene_hook_info* info, sg_image* target, bool world)
{
    VkDescriptorSetLayout tl;
    VkDescriptorSet ts = VK_NULL_HANDLE;
    if (!sg_components_textures(st->game, &tl, &ts)) return;
    sg_pipeline* p = world ? &st->world_pipe : &st->screen_pipe;
    sg_cmd_image_barrier(cmd, target, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
    if (world) sg_cmd_image_barrier(cmd, info->depth, VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL);
    VkRenderingAttachmentInfo att = { .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = target->view,
                                      .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
                                      .loadOp = VK_ATTACHMENT_LOAD_OP_LOAD, .storeOp = VK_ATTACHMENT_STORE_OP_STORE };
    VkRenderingAttachmentInfo datt = { .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = world ? info->depth->view : VK_NULL_HANDLE,
                                       .imageLayout = VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL,
                                       .loadOp = VK_ATTACHMENT_LOAD_OP_LOAD, .storeOp = VK_ATTACHMENT_STORE_OP_STORE };
    VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { info->width, info->height } },
                           .layerCount = 1, .colorAttachmentCount = 1, .pColorAttachments = &att, .pDepthAttachment = world ? &datt : NULL };
    vkCmdBeginRendering(cmd, &ri);
    VkViewport vp = { 0, 0, (float)info->width, (float)info->height, 0.0f, 1.0f };
    VkRect2D sc = { { 0, 0 }, { info->width, info->height } };
    vkCmdSetViewport(cmd, 0, 1, &vp);
    vkCmdSetScissor(cmd, 0, 1, &sc);
    sg_bind binds[3] = {
        { .binding = 0, .buffer = &st->buf },
        { .binding = 1, .buffer = info->frame },
        { .binding = 2, .image = &st->atlas, .sampler = st->sampler },
    };
    struct { uint32_t world; float exposure, flip_y, pad; } push = { world ? 1u : 0u, 1.0f, 1.0f, 0.0f };
    sg_cmd_bind(cmd, p, binds, 3, &push, sizeof push);
    vkCmdBindDescriptorSets(cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, p->layout, 1, 1, &ts, 0, NULL);
    vkCmdDrawIndirect(cmd, st->buf.buffer, world ? 16u : 0u, 1, 16);
    vkCmdEndRendering(cmd);
}

/* a copy for the host has run: its submission's timeline value is reached, or (a frame's commands are not always the
   next submission: a windowed view's are not) it was recorded three frames ago */
static bool ctx_rb_ready(const ui_state* st, int slot)
{
    return sg_timeline_reached(st->ctx, st->ctx_rb_value[slot]) || st->frame - st->ctx_rb_frame[slot] >= 3u;
}

static void hook_prepare(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    (void)info;
    ui_state* st = user;
    if (!st->active || st->expanded) return;
    st->expanded = true;
    sg_bind b = { .binding = 0, .buffer = &st->buf };
    prof_stamp(st, cmd, 7);
    prof_stamp(st, cmd, 0);
    if (st->deferred) {
        /* the trees the components left this frame: laid out, given their records in the order they were mounted, painted */
        sg_cmd_barrier(cmd);
        sg_cmd_dispatch(cmd, &st->gsx_pipe[0], &b, 1, NULL, 0, UI_GSX_ARENAS, 1, 1);
        sg_cmd_barrier(cmd);
        sg_cmd_dispatch(cmd, &st->gsx_pipe[1], &b, 1, NULL, 0, 1, 1, 1);
        sg_cmd_barrier(cmd);
        sg_cmd_dispatch(cmd, &st->gsx_pipe[2], &b, 1, NULL, 0, UI_GSX_ARENAS, 1, 1);
        sg_cmd_barrier(cmd);
    }
    /* (the glyph records and the order of drawing: neither touches what the other writes) */
    sg_cmd_dispatch(cmd, &st->order_pipe, &b, 1, NULL, 0, UI_BLOCKCAP / 64u, 1, 1);
    sg_cmd_dispatch(cmd, &st->text_pipe, &b, 1, NULL, 0, UI_RUNCAP / 64u, 1, 1);
    prof_stamp(st, cmd, 1);
    int slot = st->ctx_rb_next;
    /* a copy waits to be read (sg_game_ui_modal); one nobody reads for half a second is taken again */
    if (!st->ctx_rb_pending[slot] || st->frame - st->ctx_rb_frame[slot] > 30u) {
        VkDeviceSize bytes = (VkDeviceSize)OFF_PANEL * 4u;
        if (!st->ctx_rb[slot].buffer) sg_buffer_create(st->ctx, bytes, 0, SG_MEM_READBACK, &st->ctx_rb[slot]);
        if (st->ctx_rb[slot].buffer) {
            sg_cmd_barrier(cmd);
            VkBufferCopy region = { .srcOffset = 0, .dstOffset = 0, .size = bytes };
            vkCmdCopyBuffer(cmd, st->buf.buffer, st->ctx_rb[slot].buffer, 1, &region);
            sg_cmd_barrier(cmd);
            st->ctx_rb_value[slot] = sg_timeline_last_submitted(st->ctx) + 1;
            st->ctx_rb_frame[slot] = st->frame;
            st->ctx_rb_pending[slot] = true;
            st->ctx_rb_next = slot ^ 1;
        }
    }
}

/* The newest finished copy of the header and the contexts: whether a modal ran within the last frames, and whether a
   text field has the keyboard focus (src/game/touch.c asks the host for the on-screen keyboard while it does). */
static void ui_poll(ui_state* st)
{
    int best = -1;
    for (int i = 0; i < 2; i++) {
        if (!st->ctx_rb_pending[i] || !ctx_rb_ready(st, i)) continue;
        if (best < 0 || (int32_t)(st->ctx_rb_frame[i] - st->ctx_rb_frame[best]) > 0) best = i;
    }
    if (best >= 0) {
        VkMappedMemoryRange range = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = st->ctx_rb[best].memory, .offset = 0, .size = VK_WHOLE_SIZE };
        vkInvalidateMappedMemoryRanges(st->ctx->device, 1, &range);
        const uint32_t* w = st->ctx_rb[best].mapped;
        uint32_t frame = w[13];
        int32_t modal = 0, typing = 0;
        for (uint32_t k = 0; k < UI_CTXCAP; k++) {
            const uint32_t* c = w + OFF_CTX + k * 256u;
            if (c[0] == 0u || frame - c[1] > 2u) continue;
            if ((c[6] & 4u) != 0u) modal = 1;
            if ((c[6] & 2u) != 0u) typing = 1;
        }
        st->modal = modal;
        st->typing = typing;
        st->snap_frame = frame;
        st->hot_frame = w[32];   /* SG_UI_SCREEN_HOT */
        memcpy(st->net_pending, w + OFF_NET + 56u, sizeof st->net_pending);
        uint32_t read = st->ctx_rb_frame[best];
        for (int i = 0; i < 2; i++) if (st->ctx_rb_pending[i] && (int32_t)(st->ctx_rb_frame[i] - read) <= 0) st->ctx_rb_pending[i] = false;
    }
}

SG_API int32_t sg_game_ui_modal(sg_game* game)
{
    ui_state* st = game ? sg_game_module_state(game, "ui") : NULL;
    if (!st || !st->active) return 0;
    ui_poll(st);
    return st->modal;
}

SG_API int32_t sg_game_ui_typing(sg_game* game)
{
    ui_state* st = game ? sg_game_module_state(game, "ui") : NULL;
    if (!st || !st->active) return 0;
    ui_poll(st);
    return st->typing;
}

/* The words GPU code last gave Network.SetInputWord (read back a frame or two late; zeros without UI). */
void sg_ui_net_pending(sg_game* game, uint32_t out[8])
{
    ui_state* st = game ? sg_game_module_state(game, "ui") : NULL;
    if (!st || !st->active) { memset(out, 0, 8 * sizeof *out); return; }
    ui_poll(st);
    memcpy(out, st->net_pending, 8 * sizeof *out);
}

/* Whether interactive screen UI is under the pointer, for src/game/touch.c (does a finger belong to the UI or to the
   floating stick): 0 when the UI is off; else 1 with *now = the UI frame last recorded, *snap = the UI frame of the newest
   finished copy and *hot = the UI frame screen UI was last under the pointer (so hot == snap: under it then). */
int sg_ui_pointer_state(sg_game* game, uint32_t* now, uint32_t* snap, uint32_t* hot)
{
    ui_state* st = game ? sg_game_module_state(game, "ui") : NULL;
    if (!st || !st->active) return 0;
    ui_poll(st);
    *now = st->frame;   /* the UI frame last recorded: the next one sees a pointer moved now */
    *snap = st->snap_frame;
    *hot = st->hot_frame;
    return 1;
}

/* 1 while a UI text field has the keyboard focus (read a frame or two late) */
int sg_ui_text_focus(sg_game* game)
{
    ui_state* st = game ? sg_game_module_state(game, "ui") : NULL;
    if (!st || !st->active) return 0;
    ui_poll(st);
    return st->typing;
}

static void hook_post(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    ui_state* st = user;
    if (!st->active || !st->world_used || !info->depth || !ui_pipelines(st)) return;
    bool main = !info->key;
    if (main) prof_stamp(st, cmd, 2);
    ui_draw(st, cmd, info, info->hdr, true);
    if (main) prof_stamp(st, cmd, 3);
}

static void hook_final(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    ui_state* st = user;
    if (!st->active || !info->color || (info->flags & SG_SCENE_RENDER_VIEW)) return;
    /* screen UI goes on the game's own frame (player, key NULL) and on game views (the editor's Game view renders with
       SG_RENDER_HIDE_EDITOR_ONLY); the editor's Scene view shows the world, not the game's HUD */
    if (info->key && !(info->flags & SG_SCENE_RENDER_HIDE_EDITOR_ONLY)) return;
    if (!ui_pipelines(st)) return;
    bool main = !info->key;
    if (main) prof_stamp(st, cmd, 4);
    ui_draw(st, cmd, info, info->color, false);
    if (main) prof_stamp(st, cmd, 5);
}

static void ui_render_hook(ui_state* st)
{
    if (st->hooked) return;
    sg_scene* scene = sg_scene_module_get(st->game);
    if (!scene) return;
    sg_scene_hook h = { .prepare = hook_prepare, .user = st, .post = hook_post, .final = hook_final };
    st->hooked = sg_scene_add_hook(scene, &h) == SG_OK;
}

/* ------------------------------------------------------------------ module callbacks */

static uint32_t ui_layout(const cJSON* project, sg_binding_layout* out, uint32_t max)
{
    (void)project;
    if (max < 1) return 0;
    out[0] = (sg_binding_layout){ UI_BINDING, SG_BIND_STORAGE_BUFFER };
    return 1;
}

void comp_codegen_ui_deferred(bool on);   /* comp_codegen.c */

static sg_result ui_create(sg_game* game, const cJSON* project, void** state)
{
    *state = NULL;
    if (!sg_scene_module_get(game)) return SG_OK;   /* the UI draws inside the scene's renders */
    ui_state* st = calloc(1, sizeof *st);
    if (!st) return sg_fail(SG_ERROR, "out of memory");
    st->game = game;
    st->ctx = sg_game_context(game);
    st->deferred = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(cJSON_GetObjectItemCaseSensitive(cJSON_GetObjectItemCaseSensitive(project, "sgpu"), "ui"), "deferred"));
    comp_codegen_ui_deferred(st->deferred);
    *state = st;
    return SG_OK;
}

static void ui_destroy(sg_game* game, void* state)
{
    ui_state* st = state;
    if (!st) return;
    sg_scene* scene = sg_scene_module_get(game);
    if (scene && st->hooked) sg_scene_remove_hook(scene, st);
    if (st->active) vkDeviceWaitIdle(st->ctx->device);
    if (st->pipes_ok) { sg_pipeline_destroy(st->ctx, &st->screen_pipe); sg_pipeline_destroy(st->ctx, &st->world_pipe); }
    if (st->text_pipe.pipeline) sg_pipeline_destroy(st->ctx, &st->text_pipe);
    if (st->order_pipe.pipeline) sg_pipeline_destroy(st->ctx, &st->order_pipe);
    for (int i = 0; i < 3; i++) if (st->gsx_pipe[i].pipeline) sg_pipeline_destroy(st->ctx, &st->gsx_pipe[i]);
    if (st->atlas.image) sg_image_destroy(st->ctx, &st->atlas);
    if (st->upload.buffer) sg_buffer_destroy(st->ctx, &st->upload);
    if (st->buf.buffer) sg_buffer_destroy(st->ctx, &st->buf);
    for (int i = 0; i < 2; i++) if (st->ctx_rb[i].buffer) sg_buffer_destroy(st->ctx, &st->ctx_rb[i]);
    if (st->prof_pool) vkDestroyQueryPool(st->ctx->device, st->prof_pool, NULL);
    free(st->net_fill);
    free(st);
}

/* CPU, once per components folder: does the project's code use the UI? */
static void ui_update(sg_game* game, void* state, double dt)
{
    (void)dt;
    ui_state* st = state;
    if (st->active || st->failed) return;
    const char* dir = sg_components_dir(game);
    if (!dir || !dir[0] || (st->checked && strcmp(dir, st->checked_dir) == 0)) return;
    st->checked = true;
    snprintf(st->checked_dir, sizeof st->checked_dir, "%s", dir);
    bool uses = false, world = false;
    scan_dir(dir, 0, &uses, &world);
    if (!uses) return;
    st->world_used = world;
    if (ui_activate(st) != SG_OK) {
        sg_log(st->ctx, SG_LOG_ERROR, "ui: %s", sg_last_error());
        st->failed = true;
        st->active = false;
    }
}

static uint32_t ui_bind(sg_game* game, void* state, sg_bind* out, uint32_t max)
{
    (void)game;
    ui_state* st = state;
    if (!st->active || max < 1) return 0;
    out[0] = (sg_bind){ .binding = UI_BINDING, .buffer = &st->buf };
    return 1;
}

/* before the components' OnUpdate: a fresh header (empty lists, this frame's pointer and size) */
static void ui_pre_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    ui_state* st = state;
    if (!st->active) return;
    ui_render_hook(st);
    prof_collect(st);
    if (st->need_init) {
        vkCmdFillBuffer(cmd, st->buf.buffer, 0, VK_WHOLE_SIZE, 0);
        sg_cmd_barrier(cmd);
        VkBufferCopy c = { 0, (VkDeviceSize)OFF_GLYPH * 4u, (VkDeviceSize)UI_FONTS_MAX * 256u * 8u * 4u };
        vkCmdCopyBuffer(cmd, st->upload.buffer, st->buf.buffer, 1, &c);
        st->need_init = false;
    }
    uint32_t w = 0, h = 0;
    sg_game_render_size(game, &w, &h);
    float mx = -1e6f, my = -1e6f;
    uint32_t flags = 0;
    {
        float rw = (float)game->render_w, rh = (float)game->render_h;
        float vw = game->view_w ? (float)game->view_w : rw, vh = game->view_h ? (float)game->view_h : rh;
        if (vw > 0 && vh > 0) { mx = game->mouse_x * rw / vw; my = (vh - game->mouse_y) * rh / vh; }
        if (game->pointer_lock) flags |= 1u;
        if (game->mouse_seen) flags |= 2u;
        if (game->soft_cursor) flags |= 4u;
    }
    uint32_t hdr[32] = {
        0, 1, 0, 0,  0, 1, 0, 0,
        UI_SCAP, UI_WCAP, UI_CTXCAP, 0, UI_PANELCAP, ++st->frame, st->fonts, 0,
        fbits(mx), fbits(my), flags, fbits(game->wheel), fbits((float)w), fbits((float)h), 0, UI_RUNCAP,
        OFF_GLYPH, OFF_CTX, OFF_PANEL, OFF_SPRIM, OFF_WPRIM, OFF_RUN, OFF_GSX, 0,
    };
    vkCmdUpdateBuffer(cmd, st->buf.buffer, 0, sizeof hdr, hdr);
    uint32_t order_hdr[7] = { 0, 0, OFF_BLOCK, OFF_ORDER, UI_BLOCKCAP, 0, 0 };   /* SG_UI_BLOCKS .. */
    vkCmdUpdateBuffer(cmd, st->buf.buffer, 40u * 4u, sizeof order_hdr, order_hdr);
    /* the net region: words 0..55 and the rows from 64 (56..63 are the GPU's: Network.SetInputWord) */
    uint32_t net_hdr[2] = { OFF_NET, st->net_words };
    vkCmdUpdateBuffer(cmd, st->buf.buffer, 35u * 4u, sizeof net_hdr, net_hdr);
    sg_net_ui_fill(game, st->net_fill, st->net_words);
    vkCmdUpdateBuffer(cmd, st->buf.buffer, (VkDeviceSize)OFF_NET * 4u, 56u * 4u, st->net_fill);
    uint32_t cpu_end = st->net_cpu_words;   /* the viewer rows after it are the GPU's (Network.SetViewer) */
    if (cpu_end > st->net_words) cpu_end = st->net_words;
    for (uint32_t at = 64u; at < cpu_end; at += 16384u) {   /* vkCmdUpdateBuffer takes up to 64 KB */
        uint32_t n = cpu_end - at < 16384u ? cpu_end - at : 16384u;
        vkCmdUpdateBuffer(cmd, st->buf.buffer, (VkDeviceSize)(OFF_NET + at) * 4u, (VkDeviceSize)n * 4u, st->net_fill + at);
    }
    static uint32_t perf_words[SG_PERF_WORDS];
    uint32_t perf_hdr[2] = { OFF_PERF, SG_PERF_WORDS };
    uint32_t perf_n = sg_perf_fill(game, perf_words);   /* (only its header while no game asks for it) */
    vkCmdUpdateBuffer(cmd, st->buf.buffer, 37u * 4u, sizeof perf_hdr, perf_hdr);
    vkCmdUpdateBuffer(cmd, st->buf.buffer, (VkDeviceSize)OFF_PERF * 4u, (VkDeviceSize)perf_n * 4u, perf_words);
    prof_stamp(st, cmd, 6);
    st->expanded = false;
}

static void ui_events(sg_game* game, void* state, const sg_event* events, uint32_t count)
{
    (void)state;
    for (uint32_t i = 0; i < count; i++) if (events[i].type == 1129u) sg_perf_watch(game, events[i].a);   /* Perf.Watch */
}

static const sg_module ui_module_desc = {
    .name = "ui", .order = 24,   /* before the components (25): the header is fresh when their OnUpdate runs */
    .layout = ui_layout, .create = ui_create, .destroy = ui_destroy, .update = ui_update, .bind = ui_bind,
    .pre_frame = ui_pre_frame, .events = ui_events,
};
SG_MODULE_REGISTER(ui_module_desc)
