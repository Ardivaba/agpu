/* Reuse the established native capture helpers, without changing the nine-case acceptance runner. */
#define main vg_original_acceptance_main
#include "runtime_test.c"
#undef main

static size_t color_changes(const capture* a, const capture* b, uint32_t entity)
{
    if (!a->hdr || !b->hdr || a->w != b->w || a->h != b->h) return 0;
    size_t changed = 0;
    for (size_t i = 0; i < (size_t)a->w * a->h; i++) {
        if (entity && a->ids[i * 2] != entity) continue;
        bool different = false;
        for (unsigned k = 0; k < 3; k++) {
            float value = half(b->hdr[i * 4 + k]);
            if (!isfinite(value) || fabsf(half(a->hdr[i * 4 + k]) - value) > .01f) different = true;
        }
        changed += different;
    }
    return changed;
}

static void same_coverage(const capture* a, const capture* b, const char* label)
{
    CHECK(a->hdr && b->hdr && a->w == b->w && a->h == b->h, "%s captures exist", label);
    if (!a->hdr || !b->hdr || a->w != b->w || a->h != b->h) return;
    size_t ids = 0, depth = 0, shadow = 0, nonfinite = 0;
    for (size_t i = 0; i < (size_t)a->w * a->h; i++) {
        ids += a->ids[i * 2] != b->ids[i * 2] || a->ids[i * 2 + 1] != b->ids[i * 2 + 1];
        depth += !isfinite(b->depth[i]) || fabsf(a->depth[i] - b->depth[i]) > 1e-6f;
        for (unsigned k = 0; k < 3; k++) nonfinite += !isfinite(half(b->hdr[i * 4 + k]));
    }
    bool matching_shadow = a->shadow && b->shadow && a->shadow_count == b->shadow_count;
    if (matching_shadow) for (size_t i = 0; i < a->shadow_count; i++)
        shadow += !isfinite(b->shadow[i]) || fabsf(a->shadow[i] - b->shadow[i]) > 1e-6f;
    CHECK(ids == 0 && depth == 0 && matching_shadow && shadow == 0 && nonfinite == 0,
        "%s preserves picking/depth/shadows with finite color (%llu/%llu/%llu differences)", label,
        (unsigned long long)ids, (unsigned long long)depth, (unsigned long long)shadow);
}

static void debug_case(sg_context* ctx, sg_view* view, const char* project, const char* out, bool alpha)
{
    sg_game* game = load(ctx, view, project, false);
    CHECK(game != NULL, "load %s debug fixture", alpha ? "G# cutout" : "native");
    if (!game) return;
    sg_scene* scene = sg_scene_module_get(game);
    camera(scene, 0, 80);
    capture baseline = { 0 }, previous = { 0 };
    CHECK(frames(game, view, 320) && grab(scene, NULL, &baseline), "settle shaded finest cut");
    if (!baseline.hdr) goto finish;
    screenshot(view, out, "shaded");
    sg_virtual_geometry_stats stats = { .size = sizeof stats };
    CHECK(sg_game_get_virtual_geometry_stats(game, &stats) == SG_OK && stats.active && stats.gpu_valid &&
        stats.selected_triangles == 131072 && stats.draw_calls > 0 && stats.active_variant_mask != 0,
        "nonblocking HUD receives completed triangles/draws/variant mask without logging");
    CHECK(alpha ? (stats.active_variant_mask & ~1u) != 0 : (stats.active_variant_mask & 1u) != 0,
        "fixture exercises the intended native/custom debug pipeline (mask%u)", stats.active_variant_mask);
    CHECK(stats.pool_bytes > 0 && stats.history_bytes > 0 && stats.metadata_bytes > 0 && stats.staging_bytes > 0,
        "HUD memory snapshot includes allocated pool/history/metadata/feedback");
    for (unsigned cycle = 0; cycle < 2; cycle++) {
        for (uint32_t mode = 1; mode <= 3; mode++) {
            CHECK(sg_game_set_geometry_debug(game, mode) == SG_OK && frames(game, view, 8), "enable debug mode%u cycle%u", mode, cycle);
            capture debug = { 0 };
            CHECK(grab(scene, NULL, &debug), "capture mode%u", mode);
            same_coverage(&baseline, &debug, "debug mode");
            CHECK(color_changes(&baseline, &debug, 11) > 100, "mode%u visibly replaces terrain shading", mode);
            if (previous.hdr) CHECK(color_changes(&previous, &debug, 11) > 100, "mode%u differs visibly from previous mode", mode);
            if (!cycle) { char name[32]; snprintf(name, sizeof name, "mode-%u", mode); screenshot(view, out, name); }
            release(&previous); previous = debug;
        }
        CHECK(sg_game_set_geometry_debug(game, 0) == SG_OK && frames(game, view, 8), "disable debug cycle%u", cycle);
        capture restored = { 0 };
        CHECK(grab(scene, NULL, &restored), "capture restored material shading");
        if (restored.hdr) compare(&baseline, &restored, true, "debug off restores original shaded output");
        release(&restored); release(&previous);
    }
    if (alpha) {
        capture filled = { 0 }, debug_filled = { 0 }, debug_cutout = { 0 };
        CHECK(sg_game_set_component_property(game, 11, "FixtureShade", 0, "Cutout", "false") == SG_OK &&
            frames(game, view, 8) && grab(scene, NULL, &filled), "capture filled custom material");
        size_t holes = 0, shadow_holes = 0;
        if (filled.ids) for (size_t i = 0; i < (size_t)baseline.w * baseline.h; i++) holes += baseline.ids[i * 2] != filled.ids[i * 2];
        if (filled.shadow) for (size_t i = 0; i < baseline.shadow_count; i++) shadow_holes += fabsf(baseline.shadow[i] - filled.shadow[i]) > 1e-6f;
        CHECK(holes > 100 && shadow_holes > 8, "custom alpha really creates visible/shadow holes (%llu/%llu)",
            (unsigned long long)holes, (unsigned long long)shadow_holes);
        CHECK(sg_game_set_geometry_debug(game, 1) == SG_OK && frames(game, view, 8) && grab(scene, NULL, &debug_filled),
            "capture filled debug material");
        same_coverage(&filled, &debug_filled, "filled custom debug");
        CHECK(sg_game_set_component_property(game, 11, "FixtureShade", 0, "Cutout", "true") == SG_OK &&
            frames(game, view, 8) && grab(scene, NULL, &debug_cutout), "restore cutout while debug is enabled");
        same_coverage(&baseline, &debug_cutout, "live cutout debug");
        screenshot(view, out, "debug-cutout");
        release(&filled); release(&debug_filled); release(&debug_cutout);
    }
    CHECK(sg_game_set_geometry_debug(game, 1) == SG_OK && frames(game, view, 8), "prepare runtime HUD over debug");
    capture without_text = { 0 }, with_text = { 0 };
    CHECK(grab(scene, NULL, &without_text), "capture debug without runtime HUD");
    sg_overlay_text text = { .size = sizeof text, .flags = SG_TEXT_SCREEN | SG_OVERLAY_ON_TOP,
        .text = "120.0 FPS  |  VG CLUSTERS", .position = { 14, 14, 0 }, .font_size = 24,
        .color = 0xffffffff, .outline_color = 0xff000000, .outline = 1 };
    CHECK(sg_game_set_runtime_overlay_text(game, &text, 1) == SG_OK && frames(game, view, 8) && grab(scene, NULL, &with_text),
        "runtime HUD renders while geometry debug is active");
    CHECK(color_changes(&without_text, &with_text, 0) > 30, "debug does not erase runtime HUD text");
    same_coverage(&without_text, &with_text, "runtime HUD");
    screenshot(view, out, "debug-with-hud");
    CHECK(sg_game_set_runtime_overlay_text(game, NULL, 0) == SG_OK, "clear runtime HUD");
    release(&without_text); release(&with_text);
finish:
    release(&baseline); release(&previous); sg_game_destroy(game);
}

int main(int argc, char** argv)
{
    if (argc != 5) { fprintf(stderr, "usage: debug_runtime tools project output native|alpha\n"); return 2; }
    sg_context* ctx = NULL;
    sg_context_desc desc = { .size = sizeof desc, .flags = SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS,
        .tool_dir = argv[1], .log = logfn };
    if (sg_context_create(&desc, &ctx)) { fprintf(stderr, "context: %s\n", sg_last_error()); return 1; }
    sg_view* view = NULL;
    CHECK(sg_view_create_offscreen(ctx, 640, 360, &view) == SG_OK, "create debug validation view");
    if (view) { debug_case(ctx, view, argv[2], argv[3], !strcmp(argv[4], "alpha")); sg_view_destroy(view); }
    uint32_t validation = sg_context_validation_error_count(ctx);
    CHECK(validation == 0 && component_errors == 0, "debug validation/component errors %u/%u", validation, component_errors);
    sg_context_destroy(ctx);
    printf("VG_TEST_RESULT {\"ok\":%s,\"failures\":%u,\"validationErrors\":%u,\"componentErrors\":%u}\n",
        failures ? "false" : "true", failures, validation, component_errors);
    return failures ? 1 : 0;
}
