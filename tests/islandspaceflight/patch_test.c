#include "scene/scene_internal.h"
#include "sgpu.h"
#include <stdio.h>
#include <stdlib.h>

sg_scene *sg_scene_module_get(sg_game *game);

static void log_message(void *user, int32_t level, const char *message) {
    (void)user;
    if (level >= SG_LOG_WARN) printf("[%d] %s\n", level, message);
}

static bool render_frames(sg_game *game, sg_view *view, int count) {
    for (int i = 0; i < count; i++) {
        sg_game_update(game, 1.0 / 60.0);
        if (sg_game_render(game, view) != SG_OK) return false;
    }
    return true;
}

static unsigned count_ground(sg_game *game) {
    sg_scene *scene = sg_scene_module_get(game);
    const sg_scene_targets *targets = sg_scene_get_targets(scene);
    if (!targets) return 0;
    size_t pixels = (size_t)targets->width * targets->height;
    uint32_t *ids = malloc(pixels * 8);
    unsigned count = 0;
    if (ids && sg_scene_read_target(scene, targets->ids, ids, pixels * 8) == SG_OK)
        for (size_t i = 0; i < pixels; i++) if (ids[i * 2] == 29) count++;
    free(ids);
    return count;
}

int main(int argc, char **argv) {
    if (argc != 4) return 2;
    sg_context *context = NULL;
    sg_context_desc context_desc = {.size = sizeof context_desc, .flags = SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS,
                                   .tool_dir = argv[1], .log = log_message};
    if (sg_context_create(&context_desc, &context) != SG_OK) return 1;
    sg_game *game = NULL;
    sg_game_desc game_desc = {.size = sizeof game_desc};
    sg_result loaded = sg_game_load(context, argv[2], &game_desc, &game);
    if (loaded != SG_OK) {
        fprintf(stderr, "%s\n", game ? sg_game_diagnostics(game) : sg_last_error());
        sg_game_destroy(game);
        sg_context_destroy(context);
        return 1;
    }
    sg_view *view = NULL;
    sg_view_create_offscreen(context, 192, 108, &view);
    bool ok = view && render_frames(game, view, 4);
    unsigned visible = ok ? count_ground(game) : 0;
    printf("Near terrain actual rasterized entity pixels: %u\n", visible);
    ok = ok && visible > 1500;
    char path[1400];
    snprintf(path, sizeof path, "%s/patch.json", argv[3]);
    ok = sg_game_dump_components(game, path) == SG_OK && ok;
    snprintf(path, sizeof path, "%s/patch.png", argv[3]);
    sg_view_screenshot(view, path);
    ok = sg_game_set_component_property(game, 29, "PlanetTerrainPatch", 0, "Active", "false") == SG_OK && ok;
    ok = render_frames(game, view, 2) && ok;
    unsigned disabled = count_ground(game);
    printf("Disabled patch negative control: %u pixels\n", disabled);
    ok = ok && disabled == 0 && sg_context_validation_error_count(context) == 0;
    printf("Validation errors: %u\n", sg_context_validation_error_count(context));
    sg_view_destroy(view);
    sg_game_destroy(game);
    sg_context_destroy(context);
    return ok ? 0 : 1;
}
