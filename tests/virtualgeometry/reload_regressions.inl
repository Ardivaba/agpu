/* Included after runtime_test.c helpers. The fixture starts with ordinary dense-a
 * at x=-48 and virtual dense-b at x=48, with a 16 MiB pool and two uploads/frame. */
static void reload_regressions_case(sg_context* ctx, sg_view* view, const char* project, const char* out)
{
    char file[2048];
    snprintf(file, sizeof file, "%s/scene.json", project);
    char* original = read_source(file);
    CHECK(original != NULL, "read ordinary-to-virtual fixture");
    if (!original) return;
    capture baseline = { 0 };
    sg_game* reference = load(ctx, view, project, true);
    CHECK(reference != NULL, "load original ordinary conversion reference");
    if (!reference) { free(original); return; }
    camera(sg_scene_module_get(reference), -48, 26);
    CHECK(frames(reference, view, 8) && grab(sg_scene_module_get(reference), NULL, &baseline),
        "capture original conversion coverage");
    sg_game_destroy(reference);

    sg_game* game = load(ctx, view, project, false);
    CHECK(game != NULL, "load ordinary target beside virtual pressure asset");
    if (!game) { release(&baseline); free(original); return; }
    sg_scene* scene = sg_scene_module_get(game);
    uint32_t target = UINT32_MAX;
    for (uint32_t i = 0; i < scene->mesh_count; i++)
        if (!strcmp(scene->meshes[i].key, "dense-a")) target = i;
    CHECK(target != UINT32_MAX && scene->meshes[target].virtual_asset == 0,
        "conversion target really starts on ordinary renderer");
    camera(scene, 48, 26);
    CHECK(frames(game, view, 360), "fill physical pool from neighbouring virtual asset");
    scene_vg_stats before;
    scene_vg_get_stats(scene, &before);
    CHECK(before.pool_slots > 0 && before.resident_pages + before.retired_slots == before.pool_slots,
        "conversion starts under actual full-pool pressure (%u resident + %u retired / %u)",
        before.resident_pages, before.retired_slots, before.pool_slots);

    cJSON* doc = cJSON_Parse(original);
    cJSON* meshes = cJSON_GetObjectItemCaseSensitive(doc, "meshes");
    cJSON* descriptor;
    bool modified = false;
    cJSON_ArrayForEach(descriptor, meshes) {
        cJSON* name = cJSON_GetObjectItemCaseSensitive(descriptor, "name");
        if (cJSON_IsString(name) && !strcmp(name->valuestring, "dense-a")) {
            cJSON_DeleteItemFromObjectCaseSensitive(descriptor, "virtualGeometry");
            modified = cJSON_AddStringToObject(descriptor, "virtualGeometry", "../assets/dense-a.sgvg") != NULL;
        }
    }
    char* changed = modified ? cJSON_PrintUnformatted(doc) : NULL;
    bool written = changed && write_source(file, changed);
    CHECK(written, "convert ordinary mesh descriptor to SGVG");
    free(changed); cJSON_Delete(doc);
    if (written) {
        sg_result result = sg_scene_load_file(scene, file);
        CHECK(result == SG_OK, "stage ordinary-to-virtual replacement: %s", result ? sg_last_error() : "ok");
        if (result == SG_OK && target != UINT32_MAX) {
            bool pending = scene->meshes[target].legacy_fallback != NULL;
            CHECK(pending, "root upload pressure actually exercises retained legacy geometry");
            camera(scene, -48, 26);
            for (unsigned i = 0; i < 24; i++) {
                capture current = { 0 };
                CHECK(frames(game, view, 1) && grab(scene, NULL, &current), "conversion frame %u", i);
                if (baseline.hdr && current.hdr) compare(&baseline, &current, false, "conversion retains complete coverage");
                release(&current);
            }
            CHECK(frames(game, view, 120), "complete replacement and fence retirement");
            CHECK(scene->meshes[target].virtual_asset != 0 && scene->meshes[target].legacy_fallback == NULL,
                "replacement eventually switches to published virtual geometry");
            capture ready = { 0 };
            CHECK(grab(scene, NULL, &ready), "capture completed conversion");
            if (baseline.hdr && ready.hdr) compare(&baseline, &ready, false, "completed conversion remains covered");
            release(&ready);
            telemetry(scene, "ordinary-to-virtual");
            screenshot(view, out, "ordinary-to-virtual");
        }
    }
    CHECK(write_source(file, original), "restore ordinary conversion fixture");
    free(original); release(&baseline); sg_game_destroy(game);
}
