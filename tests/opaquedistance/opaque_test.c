/* Actual GPU distance queries, compared against independent inverse-matrix depth unprojection.
   One traced type, native/custom cutout meshes, HDR/depth/ID preservation, orthographic and resize. */
#include "scene/scene_internal.h"
#include "sgpu.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

sg_scene *sg_scene_module_get(sg_game *game);
static int failures;
static FILE *snapshot;
#define CHECK(ok, ...)                                                                                                 \
    do {                                                                                                               \
        bool passed = (ok);                                                                                            \
        printf(passed ? "  ok   " : "  FAIL ");                                                                        \
        printf(__VA_ARGS__);                                                                                           \
        puts("");                                                                                                      \
        if (!passed)                                                                                                   \
            failures++;                                                                                                \
    } while (0)
static void logfn(void *user, int32_t level, const char *message) {
    (void)user;
    if (level >= SG_LOG_WARN)
        printf("[%d] %s\n", level, message);
}
static float half(uint16_t h) {
    float value = (h & 0x7c00u) == 0 ? ldexpf((float)(h & 1023u), -24)
                                     : ldexpf(1.0f + (float)(h & 1023u) / 1024.0f, (int)((h >> 10) & 31u) - 15);
    return (h & 0x8000u) ? -value : value;
}
typedef struct pixels {
    uint16_t *hdr;
    uint32_t *ids;
    float *depth;
    uint32_t w, h;
} pixels;
static void release(pixels *p) {
    free(p->hdr);
    free(p->ids);
    free(p->depth);
    memset(p, 0, sizeof *p);
}
static bool read_pixels(sg_scene *scene, pixels *p) {
    const sg_scene_targets *targets = sg_scene_get_targets(scene);
    if (!targets)
        return false;
    p->w = targets->width;
    p->h = targets->height;
    size_t n = (size_t)p->w * p->h;
    p->hdr = malloc(n * 8);
    p->ids = malloc(n * 8);
    p->depth = malloc(n * 4);
    bool ok = p->hdr && p->ids && p->depth && sg_scene_read_target(scene, targets->hdr, p->hdr, n * 8) == SG_OK &&
              sg_scene_read_target(scene, targets->ids, p->ids, n * 8) == SG_OK &&
              sg_scene_read_target(scene, targets->depth, p->depth, n * 4) == SG_OK;
    if (ok && snapshot) {
        uint32_t size[2] = {p->w, p->h};
        ok = fwrite(size, sizeof size, 1, snapshot) == 1 && fwrite(p->hdr, 8, n, snapshot) == n &&
             fwrite(p->ids, 8, n, snapshot) == n && fwrite(p->depth, 4, n, snapshot) == n;
    }
    return ok;
}
static bool frames(sg_game *game, sg_view *view) {
    for (int i = 0; i < 3; i++) {
        sg_game_update(game, 1.0 / 60.0);
        if (sg_game_render(game, view) != SG_OK)
            return false;
    }
    return true;
}
static bool mode(sg_game *game, int value) {
    char text[16];
    snprintf(text, sizeof text, "%d", value);
    return sg_game_set_component_property(game, 33, "DepthProbe", 0, "Mode", text) == SG_OK;
}
static void unproject(const float *inverse, float x, float y, float z, float *world) {
    float v[4] = {x, y, z, 1}, w[4];
    m4_transform(inverse, v, w);
    for (int k = 0; k < 3; k++)
        world[k] = w[k] / w[3];
}
static bool interior_id(const pixels *p, uint32_t x, uint32_t y, uint32_t id) {
    for (int j = -1; j <= 1; j++)
        for (int i = -1; i <= 1; i++)
            if (p->ids[((size_t)(y + j) * p->w + x + i) * 2] != id)
                return false;
    return true;
}
static void verify_view(sg_game *game, sg_view *view, bool orthographic, uint32_t width, uint32_t height,
                        const char *out, const float anchor[3]) {
    sg_scene *scene = sg_scene_module_get(game);
    pixels reference = {0}, query = {0}, traced = {0};
    CHECK(sg_view_resize(view, width, height) == SG_OK, "resize %s to %ux%u",
          orthographic ? "orthographic" : "perspective", width, height);
    CHECK(mode(game, 2) && frames(game, view) && read_pixels(scene, &reference),
          "read opaque-only reference with single traced type returning false");
    if (!reference.hdr || !reference.ids || !reference.depth)
        goto done;
    unsigned native_count = 0, custom_count = 0, sky_count = 0;
    bool hdr_ok = true;
    for (size_t i = 0; i < (size_t)width * height; i++) {
        uint32_t id = reference.ids[i * 2];
        if (id == 11) {
            native_count++;
            hdr_ok &= half(reference.hdr[i * 4]) > 1.9f;
        }
        if (id == 22) {
            custom_count++;
            hdr_ok &=
                fabsf(half(reference.hdr[i * 4]) - 4.0f) < .01f && fabsf(half(reference.hdr[i * 4 + 1]) - .5f) < .01f;
        }
        if (!id && reference.depth[i] == 0)
            sky_count++;
    }
    CHECK(native_count > 40 && custom_count > 40 && sky_count > 500 && hdr_ok,
          "native/custom HDR and IDs survive trace accumulation (%u/%u opaque, %u sky)", native_count, custom_count,
          sky_count);
    CHECK(mode(game, 1) && frames(game, view) && read_pixels(scene, &query),
          "query opaque distance from a nearer traced surface");
    if (!query.hdr)
        goto done;
    float v[16], p[16], vp[16], inverse[16], inverse_projection[16], inverse_view[16];
    sg_scene_get_camera(scene, v, p);
    m4_mul(vp, p, v);
    CHECK(m4_invert(vp, inverse) && m4_invert(p, inverse_projection) && m4_invert(v, inverse_view),
          "invert camera matrices for independent distance oracle");
    float hole_world[4] = {anchor[0] + inverse_view[0] + inverse_view[8], anchor[1] + inverse_view[1] + inverse_view[9],
                           anchor[2] + inverse_view[2] + inverse_view[10], 1},
          hole_clip[4];
    m4_transform(vp, hole_world, hole_clip);
    uint32_t hole_x = (uint32_t)((hole_clip[0] / hole_clip[3] * .5f + .5f) * width);
    uint32_t hole_y = (uint32_t)((hole_clip[1] / hole_clip[3] * .5f + .5f) * height);
    size_t hole_index = (size_t)hole_y * width + hole_x;
    CHECK(hole_x < width && hole_y < height && reference.ids[hole_index * 2] == 0 && reference.depth[hole_index] == 0 &&
              half(query.hdr[hole_index * 4]) == 100.0f,
          "custom mesh alpha cutout leaves both opaque depth and distance empty");
    unsigned finite = 0, infinite = 0, bad = 0;
    float maximum = 0;
    for (uint32_t y = 1; y + 1 < height; y++)
        for (uint32_t x = 1; x + 1 < width; x++) {
            size_t index = (size_t)y * width + x;
            uint32_t id = reference.ids[index * 2];
            float actual = half(query.hdr[index * 4]);
            if ((id == 11 || id == 22) && interior_id(&reference, x, y, id)) {
                float nx = ((float)x + .5f) / (float)width * 2 - 1, ny = ((float)y + .5f) / (float)height * 2 - 1,
                      point[3], origin[3] = {0, 0, 0};
                /* View-space unprojection avoids subtracting large world translations in the independent oracle. */
                unproject(inverse_projection, nx, ny, reference.depth[index], point);
                if (orthographic)
                    unproject(inverse_projection, nx, ny, 1, origin);
                float dx = point[0] - origin[0], dy = point[1] - origin[1], dz = point[2] - origin[2],
                      expected = sqrtf(dx * dx + dy * dy + dz * dz), error = fabsf(actual - expected);
                if (error > maximum)
                    maximum = error;
                if (!isfinite(actual) || error > .008f)
                    bad++;
                finite++;
            } else if (!id && reference.depth[index] == 0) {
                infinite++;
                if (actual != 100.0f)
                    bad++;
            }
        }
    CHECK(finite > 60 && infinite > 500 && bad == 0,
          "opaque distance matches independent unprojection; sky is infinity (%u/%u samples, max %.6fm, %u bad)",
          finite, infinite, maximum, bad);
    CHECK(mode(game, 0) && frames(game, view) && read_pixels(scene, &traced),
          "trace behind opaque meshes using the distance bound");
    if (!traced.hdr)
        goto done;
    unsigned preserved = 0, trace_count = 0, trace_bad = 0, changed = 0;
    float max_plane_error = 0;
    for (uint32_t y = 1; y + 1 < height; y++)
        for (uint32_t x = 1; x + 1 < width; x++) {
            size_t i = (size_t)y * width + x;
            uint32_t id = reference.ids[i * 2];
            if ((id == 11 || id == 22) && interior_id(&reference, x, y, id)) {
                preserved++;
                if (memcmp(reference.hdr + i * 4, traced.hdr + i * 4, 8) || reference.ids[i * 2] != traced.ids[i * 2] ||
                    reference.depth[i] != traced.depth[i])
                    changed++;
            }
            if (traced.ids[i * 2] == 33) {
                trace_count++;
                float world[3];
                unproject(inverse, ((float)x + .5f) / width * 2 - 1, ((float)y + .5f) / height * 2 - 1, traced.depth[i],
                          world);
                float e = fabsf((world[0] - anchor[0]) * inverse_view[8] + (world[1] - anchor[1]) * inverse_view[9] +
                                (world[2] - anchor[2]) * inverse_view[10]);
                if (e > max_plane_error)
                    max_plane_error = e;
                /* Absolute world-position readback has millimetre granularity at the translated test site. */
                float plane_tolerance = anchor[0] != 0 ? .025f : .002f;
                if (e > plane_tolerance || fabsf(half(traced.hdr[i * 4]) - .25f) > .001f ||
                    fabsf(half(traced.hdr[i * 4 + 1]) - 2) > 0.001f || fabsf(half(traced.hdr[i * 4 + 2]) - 4) > .001f)
                    trace_bad++;
            }
        }
    CHECK(preserved > 60 && changed == 0,
          "opaque HDR/depth/IDs remain bit-identical under traced resolve (%u preserved, %u changed)", preserved,
          changed);
    CHECK(trace_count > 100 && trace_bad == 0,
          "traced HDR/depth/IDs survive between occluders (%u hits, max plane error %.6fm)", trace_count,
          max_plane_error);
    char screenshot[1400];
    snprintf(screenshot, sizeof screenshot, "%s/%s%s-%ux%u.png", out, anchor[0] != 0 ? "far-" : "",
             orthographic ? "ortho" : "perspective", width, height);
    sg_view_screenshot(view, screenshot);
done:
    release(&reference);
    release(&query);
    release(&traced);
}
static void run_fixture(sg_context *ctx, const char *fixture, const char *out) {
    sg_game *game = NULL;
    sg_game_desc gd = {.size = sizeof gd};
    sg_result r = sg_game_load(ctx, fixture, &gd, &game);
    CHECK(r == SG_OK, "load distance fixture: %s", r ? (game ? sg_game_diagnostics(game) : sg_last_error()) : "OK");
    if (r) {
        sg_game_destroy(game);
        return;
    }
    sg_view *view = NULL;
    CHECK(sg_view_create_offscreen(ctx, 160, 96, &view) == SG_OK, "create offscreen view");
    if (!view) {
        sg_game_destroy(game);
        return;
    }
    const float origin[3] = {0, 0, 0};
    verify_view(game, view, false, 160, 96, out, origin);
    verify_view(game, view, false, 257, 129, out, origin);
    char *json = NULL;
    CHECK(sg_game_get_scene_json(game, &json) == SG_OK, "read authored scene for orthographic camera");
    if (json) {
        cJSON *doc = cJSON_Parse(json);
        sg_free(json);
        cJSON *camera = cJSON_GetObjectItemCaseSensitive(doc, "camera");
        cJSON_AddStringToObject(camera, "type", "orthographic");
        cJSON_AddNumberToObject(camera, "size", 2);
        char *changed = cJSON_PrintUnformatted(doc);
        CHECK(changed && sg_game_set_scene_json(game, changed) == SG_OK,
              "switch to orthographic near-plane ray origins");
        free(changed);
        cJSON_Delete(doc);
        verify_view(game, view, true, 160, 96, out, origin);
        verify_view(game, view, true, 127, 97, out, origin);
    }
    json = NULL;
    sg_game_get_scene_json(game, &json);
    if (json) {
        cJSON *doc = cJSON_Parse(json);
        sg_free(json);
        cJSON *camera = cJSON_GetObjectItemCaseSensitive(doc, "camera");
        const float anchor[3] = {10000, 2000, -15000};
        const float angle = .63f, c = cosf(angle), s = sinf(angle);
        float eye[3] = {anchor[0] + 6 * s, anchor[1], anchor[2] + 6 * c};
        cJSON_ReplaceItemInObject(camera, "position", cJSON_CreateFloatArray(eye, 3));
        cJSON_ReplaceItemInObject(camera, "target", cJSON_CreateFloatArray(anchor, 3));
        cJSON_ReplaceItemInObject(camera, "type", cJSON_CreateString("perspective"));
        cJSON *entity = NULL;
        cJSON_ArrayForEach(entity, cJSON_GetObjectItemCaseSensitive(doc, "entities")) {
            cJSON *old = cJSON_GetObjectItemCaseSensitive(entity, "position");
            float local[3] = {0, 0, 0};
            for (int i = 0; i < 3; i++)
                if (old)
                    local[i] = (float)cJSON_GetNumberValue(cJSON_GetArrayItem(old, i));
            float position[3] = {anchor[0] + c * local[0] + s * local[2], anchor[1] + local[1],
                                 anchor[2] - s * local[0] + c * local[2]},
                  rotation[4] = {0, sinf(angle * .5f), 0, cosf(angle * .5f)};
            cJSON_DeleteItemFromObject(entity, "position");
            cJSON_AddItemToObject(entity, "position", cJSON_CreateFloatArray(position, 3));
            cJSON_DeleteItemFromObject(entity, "rotation");
            cJSON_AddItemToObject(entity, "rotation", cJSON_CreateFloatArray(rotation, 4));
        }
        char *changed = cJSON_PrintUnformatted(doc);
        CHECK(changed && sg_game_set_scene_json(game, changed) == SG_OK,
              "translate fixture 18km from origin and rotate camera/occluders together");
        free(changed);
        cJSON_Delete(doc);
        verify_view(game, view, false, 257, 129, out, anchor);
    }
    sg_view_destroy(view);
    sg_game_destroy(game);
}
static void continuation(sg_context *ctx, const char *fixture) {
    sg_game *game = NULL;
    sg_game_desc gd = {.size = sizeof gd};
    sg_result r = sg_game_load(ctx, fixture, &gd, &game);
    CHECK(r == SG_OK, "load continuation fixture");
    if (r) {
        sg_game_destroy(game);
        return;
    }
    sg_view *view = NULL;
    sg_view_create_offscreen(ctx, 160, 96, &view);
    pixels p = {0};
    CHECK(view && frames(game, view) && read_pixels(sg_scene_module_get(game), &p),
          "read primary plus continuation composite");
    unsigned bad = 0;
    if (p.hdr)
        for (size_t i = 0; i < (size_t)p.w * p.h; i++)
            if (fabsf(half(p.hdr[i * 4 + 1]) - .75f) > .001f || half(p.hdr[i * 4 + 2]) != 0)
                bad++;
    CHECK(p.hdr && bad == 0, "continuation rays always report infinity, including behind opaque pixels (%u bad)", bad);
    release(&p);
    sg_view_destroy(view);
    sg_game_destroy(game);
}
int main(int argc, char **argv) {
    if (argc == 4 && strcmp(argv[1], "--compile-only") == 0) {
        char *diagnostics = NULL;
        sg_result result = sg_compile_project(argv[2], argv[3], &diagnostics);
        if (diagnostics) { puts(diagnostics); sg_free(diagnostics); }
        return result == SG_OK ? 0 : 1;
    }
    if (argc != 5 && argc != 6) {
        fprintf(stderr, "usage: opaque_test <tools> <fixture> <continuation> <out> [snapshot.bin]\n");
        return 2;
    }
    if (argc == 6) {
        snapshot = fopen(argv[5], "wb");
        if (!snapshot) { fprintf(stderr, "cannot write snapshot\n"); return 2; }
    }
    sg_context *ctx = NULL;
    sg_context_desc d = {
        .size = sizeof d, .flags = SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS, .tool_dir = argv[1], .log = logfn};
    if (sg_context_create(&d, &ctx)) {
        fprintf(stderr, "context: %s\n", sg_last_error());
        return 1;
    }
    run_fixture(ctx, argv[2], argv[4]);
    continuation(ctx, argv[3]);
    uint32_t errors = sg_context_validation_error_count(ctx);
    CHECK(errors == 0, "validation errors: %u", errors);
    sg_context_destroy(ctx);
    if (snapshot) CHECK(fclose(snapshot) == 0, "close framebuffer snapshot");
    printf(failures ? "FAILED (%d)\n" : "PASS: opaque-distance regression\n", failures);
    return failures ? 1 : 0;
}
