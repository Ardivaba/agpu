/* Actual native HDR bloom: inject known linear radiance through a post hook, inspect the final image and targets.
   This isolates ordering, extraction and resource lifetime from any particular game's materials. */
#include "scene/scene_internal.h"
#include <stdio.h>
#include <stdlib.h>

static int failures;
#define BCHECK(ok, ...) do { bool passed = (ok); printf(passed ? "  ok   " : "  FAIL "); printf(__VA_ARGS__); printf("\n"); if (!passed) failures++; } while (0)

typedef struct bloom_source { float base; bool impulse, ui; } bloom_source;

static void clear_rect(VkCommandBuffer cmd, sg_image* image, uint32_t x, uint32_t y, uint32_t w, uint32_t h, VkClearColorValue color)
{
    sg_cmd_image_barrier(cmd, image, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
    VkRenderingAttachmentInfo a = { .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = image->view,
        .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL, .loadOp = VK_ATTACHMENT_LOAD_OP_LOAD, .storeOp = VK_ATTACHMENT_STORE_OP_STORE };
    VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { {0, 0}, { image->width, image->height } },
        .layerCount = 1, .colorAttachmentCount = 1, .pColorAttachments = &a };
    vkCmdBeginRendering(cmd, &ri);
    VkClearAttachment ca = { .aspectMask = VK_IMAGE_ASPECT_COLOR_BIT, .colorAttachment = 0, .clearValue = { .color = color } };
    VkClearRect rect = { .rect = { { (int32_t)x, (int32_t)y }, { w, h } }, .layerCount = 1 };
    vkCmdClearAttachments(cmd, 1, &ca, 1, &rect);
    vkCmdEndRendering(cmd);
    sg_cmd_image_barrier(cmd, image, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
}

static void source_post(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    bloom_source* source = user;
    sg_cmd_image_barrier(cmd, info->hdr, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    VkClearColorValue value = { .float32 = { source->base, source->base, source->base, 1 } };
    VkImageSubresourceRange range = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
    vkCmdClearColorImage(cmd, info->hdr->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &value, 1, &range);
    if (source->impulse) {
        uint32_t w = info->width < 8 ? info->width : 8, h = info->height < 8 ? info->height : 8;
        clear_rect(cmd, info->hdr, (info->width - w) / 2, (info->height - h) / 2, w, h,
                   (VkClearColorValue){ .float32 = { 4, 2, 1, 1 } });
    } else sg_cmd_image_barrier(cmd, info->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
}

static void source_final(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    if (!((bloom_source*)user)->ui) return;
    uint32_t w = info->width < 2 ? info->width : 2, h = info->height < 2 ? info->height : 2;
    clear_rect(cmd, info->color, 0, 0, w, h, (VkClearColorValue){ .float32 = { 1, 0, 0, 1 } });
}

static sg_result bloom_render(sg_scene* s, uint32_t w, uint32_t h, const void* key, uint32_t flags)
{
    VkCommandBuffer cmd;
    sg_result r = sg_immediate_begin(s->ctx, &cmd);
    if (r) return r;
    r = sg_scene_render_ex(s, cmd, &(sg_scene_render_params){ .key = key, .width = w, .height = h, .flags = flags });
    sg_result end = sg_immediate_end(s->ctx, cmd);
    return r ? r : end;
}

static uint8_t* bloom_pixels(sg_scene* s)
{
    const sg_scene_targets* t = sg_scene_get_targets(s);
    size_t bytes = (size_t)t->width * t->height * 4;
    uint8_t* p = malloc(bytes);
    if (!p || sg_scene_read_target(s, t->color, p, bytes)) { free(p); return NULL; }
    return p;
}

static bool bloom_finite(sg_scene* s, scene_rt* rt)
{
    for (uint32_t i = 0; i < rt->bloom_levels; i++) {
        sg_image* image = &rt->bloom_down[i];
        size_t n = (size_t)image->width * image->height * 4;
        uint16_t* data = malloc(n * 2);
        bool ok = data && sg_scene_read_target(s, image, data, n * 2) == SG_OK;
        if (ok) for (size_t j = 0; j < n; j++) if ((data[j] & 0x7c00u) == 0x7c00u) { ok = false; break; }
        free(data);
        if (!ok) return false;
    }
    return true;
}

int run_bloom_tests(sg_context* ctx)
{
    printf("HDR bloom (post-hook radiance, extraction, views and target lifetime)\n");
    failures = 0;
    sg_scene* s = NULL;
    sg_result r = sg_scene_create(ctx, NULL, &s);
    BCHECK(r == SG_OK, "create bloom fixture");
    if (r) return failures;
    r = sg_scene_load_json(s, "{\"schema\":1,\"environment\":{\"sun\":{\"shadows\":false}},\"entities\":[]}", ".");
    BCHECK(r == SG_OK, "load empty scene");
    bloom_source source = { .impulse = true };
    sg_scene_hook hook = { .user = &source, .post = source_post, .final = source_final };
    BCHECK(sg_scene_add_hook(s, &hook) == SG_OK, "attach known HDR source after scene lighting");
    const uint32_t w = 257, h = 129;
    const size_t ldr_bytes = (size_t)w * h * 4, hdr_bytes = ldr_bytes * 2;
    BCHECK(bloom_render(s, w, h, NULL, 0) == SG_OK, "render default disabled path");
    scene_rt* rt = scene_rt_get(s, NULL, false);
    BCHECK(rt && !rt->bloom_levels && !rt->bloom_down[0].image && !s->bloom_down_pipe.pipeline,
           "default disabled bloom creates neither images nor bloom pipelines");
    uint8_t* disabled = bloom_pixels(s);
    uint16_t* hdr_before = malloc(hdr_bytes), *hdr_after = malloc(hdr_bytes);
    bool hdr_ok = hdr_before && hdr_after && sg_scene_read_target(s, &rt->hdr, hdr_before, hdr_bytes) == SG_OK;
    const char* enabled = "{\"sun\":{\"shadows\":false},\"bloom\":{\"enabled\":true,\"intensity\":0.7,\"threshold\":1,\"knee\":0.5}}";
    BCHECK(scene_live_set_environment(s, enabled) == SG_OK && bloom_render(s, w, h, NULL, 0) == SG_OK, "enable bloom via environment API");
    uint8_t* lit = bloom_pixels(s);
    BCHECK(disabled && lit, "read disabled and enabled output");
    size_t halo = ((size_t)(h / 2) * w + w / 2 + 10) * 4;
    if (disabled && lit) {
        BCHECK(disabled[halo] == 0 && lit[halo] > 3 && lit[halo] > lit[halo + 1] && lit[halo + 1] > lit[halo + 2],
               "HDR source gains a color-preserving halo outside its original footprint (%u,%u,%u)", lit[halo], lit[halo + 1], lit[halo + 2]);
        BCHECK(lit[0] <= 2 && lit[(w - 1) * 4] <= 2, "pyramid edges do not wrap bright radiance across the image");
    }
    hdr_ok = hdr_ok && sg_scene_read_target(s, &rt->hdr, hdr_after, hdr_bytes) == SG_OK;
    BCHECK(hdr_ok && memcmp(hdr_before, hdr_after, hdr_bytes) == 0, "bloom leaves published linear HDR unchanged");
    BCHECK(rt->bloom_levels == 5 && rt->bloom_down[0].width == 129 && rt->bloom_down[0].height == 65 && bloom_finite(s, rt),
           "odd dimensions use ceil-sized levels with finite half-float radiance");

    BCHECK(scene_live_set_environment(s, "{\"sun\":{\"shadows\":false},\"bloom\":{\"enabled\":false}}") == SG_OK
           && bloom_render(s, w, h, NULL, 0) == SG_OK, "disable after an enabled render");
    uint8_t* again = bloom_pixels(s);
    BCHECK(disabled && again && memcmp(disabled, again, ldr_bytes) == 0 && !rt->bloom_levels && !rt->bloom_down[0].image,
           "disabled output is byte-identical and releases bloom images");
    free(again);

    source.impulse = false; source.base = 0.2f;
    bloom_render(s, w, h, NULL, 0);
    uint8_t* dim = bloom_pixels(s);
    scene_live_set_environment(s, enabled);
    bloom_render(s, w, h, NULL, 0);
    uint8_t* dim_bloom = bloom_pixels(s);
    BCHECK(dim && dim_bloom && memcmp(dim, dim_bloom, ldr_bytes) == 0, "radiance below the soft knee remains unchanged");
    free(dim); free(dim_bloom);

    source.base = 0; source.impulse = true;
    scene_live_set_environment(s, "{\"sun\":{\"shadows\":false},\"exposure\":0.01,\"bloom\":{\"enabled\":true,\"intensity\":0.7}}");
    bloom_render(s, w, h, NULL, 0);
    uint8_t* low_exposure = bloom_pixels(s);
    BCHECK(low_exposure && low_exposure[halo] == 0, "threshold is evaluated after exposure, before tone mapping");
    free(low_exposure);

    source.impulse = false; source.ui = true;
    scene_live_set_environment(s, enabled);
    bloom_render(s, w, h, NULL, 0);
    uint8_t* ui = bloom_pixels(s);
    BCHECK(ui && ui[0] == 255 && ui[1] == 0 && ui[3 * 4] == 0, "final screen UI is sharp and never enters bloom");
    free(ui); source.ui = false;

    static const char secondary;
    BCHECK(bloom_render(s, 127, 63, &secondary, SG_SCENE_RENDER_VIEW) == SG_OK, "render secondary view");
    scene_rt* view = scene_rt_get(s, &secondary, false);
    BCHECK(view && !view->bloom_levels && !view->bloom_down[0].image && rt->width == w, "secondary views skip bloom and preserve main-view targets");
    sg_scene_release_view(s, &secondary);
    BCHECK(bloom_render(s, 3, 1, NULL, 0) == SG_OK && rt->bloom_levels == 2 && rt->bloom_down[0].width == 2,
           "resize to 3x1 retires the old chain and stops at 1x1");
    BCHECK(bloom_render(s, 1, 1, NULL, 0) == SG_OK && rt->bloom_levels == 1 && bloom_finite(s, rt), "1x1 target needs no upsample image");
    scene_live_set_environment(s, "{\"bloom\":{\"enabled\":true,\"intensity\":0}}");
    BCHECK(bloom_render(s, 1, 1, NULL, 0) == SG_OK && !rt->bloom_levels, "zero intensity skips work and releases the chain");
    free(disabled); free(lit); free(hdr_before); free(hdr_after);
    sg_scene_destroy(s);
    return failures;
}
