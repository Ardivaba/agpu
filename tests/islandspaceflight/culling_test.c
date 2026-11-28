/* Curved GPU culling exercised through actual rasterized IDs, HDR and sun depth, not a mirrored formula test. */
#include "scene/scene_internal.h"
#include "sgpu.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

sg_scene *sg_scene_module_get(sg_game *game);
static int failures;
#define CHECK(ok, ...) do { bool pass = (ok); printf(pass ? "  ok   " : "  FAIL "); printf(__VA_ARGS__); puts(""); if (!pass) failures++; } while (0)

static void logfn(void *user, int32_t level, const char *message) {
    (void)user;
    if (level >= SG_LOG_WARN) printf("[%d] %s\n", level, message);
}

typedef struct sample {
    unsigned mesh_pixels;
    unsigned shadow_pixels;
    uint64_t hash;
} sample;

static bool frames(sg_game *game, sg_view *view) {
    for (int i = 0; i < 4; i++) {
        sg_game_update(game, 1.0 / 60.0);
        if (sg_game_render(game, view) != SG_OK) return false;
    }
    return true;
}

static bool property(sg_game *game, const char *field, const char *value) {
    return sg_game_set_component_property(game, 22, "CullingMesh", 0, field, value) == SG_OK;
}

static void check_sun_frame(sg_game *game, const char *label) {
    sg_scene *scene = sg_scene_module_get(game);
    gpu_camera camera;
    scene_frame frame;
    sg_immediate_download(scene->ctx, &scene->camera_gpu, 0, &camera, sizeof camera);
    sg_immediate_download(scene->ctx, &scene->frame_ubo, 0, &frame, sizeof frame);
    float magnitude = sqrtf(camera.sun_override[0] * camera.sun_override[0] +
        camera.sun_override[1] * camera.sun_override[1] + camera.sun_override[2] * camera.sun_override[2]);
    float error = 0;
    if (magnitude > 1e-6f) {
        for (int axis = 0; axis < 3; axis++)
            error = fmaxf(error, fabsf(frame.sun_dir[axis] - camera.sun_override[axis] / magnitude));
    }
    CHECK(camera.sun_override[3] > 0.5f && magnitude > 1e-6f && error < 2e-5f,
        "%s uses the rotated gameplay sun for shadow fitting (error %.8g)", label, error);
}

static sample read_pixels(sg_game *game) {
    sample result = {0};
    sg_scene *scene = sg_scene_module_get(game);
    gpu_camera camera;
    gpu_instance instance;
    sg_immediate_download(scene->ctx, &scene->camera_gpu, 0, &camera, sizeof camera);
    sg_immediate_download(scene->ctx, &scene->instances, 0, &instance, sizeof instance);
    printf("  state radius %.3f, camera enabled %.1f, instance flags %u at %.3f %.3f %.3f\n", camera.params[3], camera.position[3], instance.flags, instance.position[0], instance.position[1], instance.position[2]);
    scene_frame frame;
    uint32_t counts[6] = {0};
    sg_immediate_download(scene->ctx, &scene->frame_ubo, 0, &frame, sizeof frame);
    sg_immediate_download(scene->ctx, &scene->counts, 0, counts, sizeof counts);
    printf("  frame flags %u camera %.3f %.3f %.3f draws %u %u %u %u %u %u\n", frame.counts[3], frame.camera_pos[0], frame.camera_pos[1], frame.camera_pos[2], counts[0], counts[1], counts[2], counts[3], counts[4], counts[5]);
    check_sun_frame(game, "game camera");
    const sg_scene_targets *targets = sg_scene_get_targets(scene);
    if (!targets) return result;
    size_t count = (size_t)targets->width * targets->height;
    uint32_t *ids = malloc(count * 8);
    unsigned char *hdr = malloc(count * 8);
    size_t shadows = (size_t)scene->shadow.width * scene->shadow.height;
    float *depth = malloc(shadows * sizeof(float));
    bool ok = ids && hdr && depth && sg_scene_read_target(scene, targets->ids, ids, count * 8) == SG_OK &&
              sg_scene_read_target(scene, targets->hdr, hdr, count * 8) == SG_OK &&
              sg_scene_read_target(scene, &scene->shadow, depth, shadows * sizeof(float)) == SG_OK;
    CHECK(ok, "read native IDs, HDR and sun shadow depth");
    if (ok) {
        result.hash = UINT64_C(1469598103934665603);
        for (size_t i = 0; i < count; i++) if (ids[i * 2] == 22) result.mesh_pixels++;
        for (size_t i = 0; i < count * 8; i++) result.hash = (result.hash ^ hdr[i]) * UINT64_C(1099511628211);
        for (size_t i = 0; i < shadows; i++) if (isfinite(depth[i]) && depth[i] > 0) result.shadow_pixels++;
    }
    free(ids);
    free(hdr);
    free(depth);
    return result;
}

static bool scene_camera(sg_game *game, const float eye[3], const float target[3]) {
    char *text = NULL;
    if (sg_game_get_scene_json(game, &text) != SG_OK) return false;
    cJSON *doc = cJSON_Parse(text);
    sg_free(text);
    cJSON *camera = cJSON_GetObjectItemCaseSensitive(doc, "camera");
    cJSON_ReplaceItemInObject(camera, "position", cJSON_CreateFloatArray(eye, 3));
    cJSON_ReplaceItemInObject(camera, "target", cJSON_CreateFloatArray(target, 3));
    char *changed = cJSON_PrintUnformatted(doc);
    bool ok = changed && sg_game_set_scene_json(game, changed) == SG_OK;
    free(changed);
    cJSON_Delete(doc);
    return ok;
}

static bool flat_camera(sg_game *game) {
    const float eye[3] = {400, 8, 35}, target[3] = {400, 0, 0};
    return scene_camera(game, eye, target);
}

static bool view_has_mesh_at(sg_game *game, sg_view *view, uint32_t flags, const float eye[3], const float target[3]) {
    const float up[3] = {0, 1, 0};
    float view_matrix[16], projection[16];
    m4_look_at(view_matrix, eye, target, up);
    m4_perspective_rz(projection, 35.0f * 3.14159265f / 180.0f, 160.0f / 96.0f, .1f, 200);
    for (int i = 0; i < 3; i++)
        if (sg_game_render_view(game, view, view_matrix, projection, flags) != SG_OK) return false;
    check_sun_frame(game, "independent editor camera");
    uint32_t ids[8] = {0}, count = 0;
    if (sg_game_pick_rect(game, view, 0, 0, 160, 96, ids, 8, &count) != SG_OK) return false;
    for (uint32_t i = 0; i < count; i++) if (ids[i] == 22) return true;
    return false;
}

static bool view_has_mesh(sg_game *game, sg_view *view, uint32_t flags) {
    const float eye[3] = {400, 8, 35}, target[3] = {400, 0, 0};
    return view_has_mesh_at(game, view, flags, eye, target);
}

static void rebased_checks(sg_game *game, sg_view *view, sg_view *editor) {
    /* Observer moves 260 m along the physical sphere. The box is still authored at chart X=400,
       but its local rendered arc is now 140 m. Changing only the culling flag is the negative control. */
    const float radius = 300.0f;
    const float arc = 140.0f;
    const float target[3] = {radius * sinf(arc / radius), radius * (cosf(arc / radius) - 1.0f), 0};
    const float eye[3] = {target[0], target[1] + 8, 35};
    char observer[160];
    snprintf(observer, sizeof observer, "[%.9g,%.9g,0]", radius * sinf(260.0f / radius), radius * (cosf(260.0f / radius) - 1.0f));
    bool configured = property(game, "Curved", "true") && property(game, "Rebased", "true") &&
        sg_game_set_component_property(game, 20, "IslandPlayer", 0, "CanonicalFeet", observer) == SG_OK &&
        sg_game_set_component_property(game, 20, "IslandPlayer", 0, "CanonicalReady", "true") == SG_OK &&
        scene_camera(game, eye, target);
    CHECK(configured && frames(game, view), "move observer frame while leaving authored mesh transform unchanged");
    sample rebased = read_pixels(game);
    CHECK(rebased.mesh_pixels > 50, "rebased mesh survives camera culling (%u pixels)", rebased.mesh_pixels);
    CHECK(rebased.shadow_pixels > 10, "rebased mesh survives sun culling (%u samples)", rebased.shadow_pixels);
    CHECK(property(game, "Curved", "false") && frames(game, view), "disable rebased culling only");
    sample rejected = read_pixels(game);
    CHECK(rejected.mesh_pixels == 0 && rejected.shadow_pixels == 0,
        "negative control removes rebased camera and shadow geometry (%u/%u)", rejected.mesh_pixels, rejected.shadow_pixels);
    CHECK(property(game, "Curved", "true") && frames(game, view), "restore rebased culling");
    const float flat_eye[3] = {140, 8, 35}, flat_target[3] = {140, 0, 0};
    CHECK(view_has_mesh_at(game, editor, SG_RENDER_UNROLLED, flat_eye, flat_target),
        "rebased Unrolled editor view projects into the same moving tangent chart");
    CHECK(!view_has_mesh_at(game, editor, 0, flat_eye, flat_target),
        "rebased editor camera without Unrolled rejects the curved box");
    CHECK(frames(game, view), "restore rebased game view after editor override");
    sample restored = read_pixels(game);
    CHECK(restored.mesh_pixels == rebased.mesh_pixels && restored.hash == rebased.hash,
        "rebased per-view override preserves game projection and shading");
}

int main(int argc, char **argv) {
    if (argc != 5) return 2;
    sg_context *ctx = NULL;
    sg_context_desc desc = {.size = sizeof desc, .flags = SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS, .tool_dir = argv[1], .log = logfn};
    if (sg_context_create(&desc, &ctx) != SG_OK) { fprintf(stderr, "%s\n", sg_last_error()); return 1; }
    sg_game *game = NULL;
    sg_game_desc gd = {.size = sizeof gd};
    sg_result loaded = sg_game_load(ctx, argv[2], &gd, &game);
    CHECK(loaded == SG_OK, "load culling fixture: %s", loaded ? (game ? sg_game_diagnostics(game) : sg_last_error()) : "OK");
    sg_view *view = NULL, *editor = NULL;
    if (loaded == SG_OK) {
        sg_view_create_offscreen(ctx, 160, 96, &view);
        sg_view_create_offscreen(ctx, 160, 96, &editor);
        CHECK(view && editor && frames(game, view), "render projected mesh from curved camera");
        sample curved = read_pixels(game);
        CHECK(curved.mesh_pixels > 50, "projected mesh visible although authored bound is outside camera (%u pixels)", curved.mesh_pixels);
        CHECK(curved.shadow_pixels > 10, "projected mesh casts sun depth (%u samples)", curved.shadow_pixels);
        CHECK(property(game, "Curved", "false") && frames(game, view), "disable only curved culling bounds");
        sample wrong = read_pixels(game);
        CHECK(wrong.mesh_pixels == 0, "negative control: authored bounds incorrectly cull projected geometry (%u)", wrong.mesh_pixels);
        CHECK(wrong.shadow_pixels == 0, "negative control: authored bounds miss the sun frustum (%u)", wrong.shadow_pixels);
        CHECK(property(game, "Curved", "true") && frames(game, view), "restore curved bounds");
        CHECK(view_has_mesh(game, editor, SG_RENDER_UNROLLED), "editor Unrolled view uses flat vertices AND flat culling bounds");
        CHECK(!view_has_mesh(game, editor, 0), "same editor camera without Unrolled cannot see the distant projected mesh");
        CHECK(frames(game, view), "return to game's curved view after editor override");
        sample restored = read_pixels(game);
        CHECK(restored.mesh_pixels == curved.mesh_pixels && restored.hash == curved.hash, "editor override does not leak into game camera");
        CHECK(property(game, "Radius", "0") && flat_camera(game) && frames(game, view), "radius zero with flat camera");
        sample flat_flag = read_pixels(game);
        CHECK(property(game, "Curved", "false") && frames(game, view), "ordinary flat culling reference");
        sample flat_reference = read_pixels(game);
        CHECK(flat_flag.mesh_pixels > 50 && flat_flag.hash == flat_reference.hash && flat_flag.mesh_pixels == flat_reference.mesh_pixels,
              "radius-zero CurvedBounds is pixel-identical to ordinary flat culling (%u pixels)", flat_flag.mesh_pixels);
        char screenshot[1400];
        snprintf(screenshot, sizeof screenshot, "%s/flat-reference.png", argv[3]);
        sg_view_screenshot(view, screenshot);
        rebased_checks(game, view, editor);
        sg_game_release_view(game, editor);
        sg_view_destroy(editor);
        sg_view_destroy(view);
    }
    sg_game_destroy(game);
    game = NULL;
    loaded = sg_game_load(ctx, argv[4], &gd, &game);
    CHECK(loaded == SG_OK, "load actual traced ship fixture: %s", loaded ? (game ? sg_game_diagnostics(game) : sg_last_error()) : "OK");
    if (loaded == SG_OK) {
        view = NULL;
        editor = NULL;
        sg_view_create_offscreen(ctx, 160, 96, &view);
        sg_view_create_offscreen(ctx, 160, 96, &editor);
        CHECK(view && editor && frames(game, view), "initialise the actual parked ship's simulation and display pose");
        sample ship_before = read_pixels(game);
        CHECK(ship_before.mesh_pixels > 30, "actual BVH ship is visible in the game projection (%u pixels)", ship_before.mesh_pixels);
        CHECK(view_has_mesh(game, editor, SG_RENDER_UNROLLED), "traced ship remaps its cached pose in an independent Unrolled view");
        CHECK(!view_has_mesh(game, editor, 0), "same editor camera cannot see the curved ship without the view override");
        CHECK(frames(game, view), "restore game view after viewing the flat ship");
        sample ship_after = read_pixels(game);
        CHECK(ship_before.mesh_pixels == ship_after.mesh_pixels && ship_before.hash == ship_after.hash,
              "traced ship view override does not modify its game display pose");
        sg_game_release_view(game, editor);
        sg_view_destroy(editor);
        sg_view_destroy(view);
    }
    sg_game_destroy(game);
    CHECK(sg_context_validation_error_count(ctx) == 0, "Vulkan validation errors: %u", sg_context_validation_error_count(ctx));
    sg_context_destroy(ctx);
    printf(failures ? "FAILED: %d checks\n" : "PASS: curved camera/shadow culling and per-view Unrolled regression\n", failures);
    return failures ? 1 : 0;
}
