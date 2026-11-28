/*
 * api_test.c — exercises the public C ABI the way the editor does: offscreen view, load, render, read pixels,
 * hot reload (state kept), incompatible reload (+ reset), compile errors mapped to the pass's own file and line,
 * events, pause/step, resize. Built and run by tests/run.mjs:
 *
 *   api_test.exe <scratch dir> <tool dir>
 *
 * Prints "PASS name" / "FAIL name: why" lines and exits non-zero if anything failed.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sgpu.h"

static int failures;
#define CHECK(cond, name, ...) do { if (cond) printf("PASS %s\n", name); else { failures++; printf("FAIL %s: ", name); printf(__VA_ARGS__); printf("\n"); } } while (0)

static void write_text(const char* dir, const char* name, const char* text)
{
    char path[1024];
    snprintf(path, sizeof path, "%s/%s", dir, name);
    FILE* f = fopen(path, "wb");
    if (!f) { printf("can't write %s\n", path); exit(2); }
    fputs(text, f);
    fclose(f);
}

static void log_cb(void* user, int32_t level, const char* msg)
{
    (void)user;
    if (level >= SG_LOG_WARN) printf("  [log %d] %s\n", level, msg);
}

static const char* PROJECT =
    "{ \"info\": { \"name\": \"API test\" },\n"
    "  \"sgpu\": { \"state\": { \"bytes\": 256 }, \"tickRate\": 60 },\n"
    "  \"renderpass\": [\n"
    "    { \"type\": \"common\", \"file\": \"common.glsl\" },\n"
    "    { \"type\": \"compute\", \"name\": \"Counter\", \"file\": \"counter.glsl\", \"sgpu\": { \"rate\": \"tick\", \"dispatch\": [1,1,1], \"local\": [1,1,1] } },\n"
    "    { \"type\": \"image\", \"file\": \"image.glsl\" }\n"
    "  ] }\n";

static const char* COMMON = "// common\nfloat brightness() { return 1.0; }\n";
static const char* COUNTER =
    "void mainCompute(uvec3 id)\n"
    "{\n"
    "    sgSetI(0, sgStateI(0) + 1);\n"
    "    if (iTick % 10 == 9) sgEmit(SG_EVENT_USER + 7u, uint(iTick), 0u);\n"
    "}\n";
/* red channel = ticks / 255 */
static const char* IMAGE_V1 =
    "void mainImage(out vec4 c, in vec2 f)\n"
    "{\n"
    "    c = vec4(float(sgStateI(0)) / 255.0, 0.0, 0.0, 1.0);\n"
    "}\n";
/* same layout, different look: green = ticks / 255 */
static const char* IMAGE_V2 =
    "void mainImage(out vec4 c, in vec2 f)\n"
    "{\n"
    "    c = vec4(0.0, float(sgStateI(0)) / 255.0, 0.0, 1.0);\n"
    "}\n";
/* an error on line 4 of image.glsl */
static const char* IMAGE_BROKEN =
    "void mainImage(out vec4 c, in vec2 f)\n"
    "{\n"
    "    c = vec4(1.0);\n"
    "    c.x = undefinedThing;\n"
    "}\n";

static uint8_t px[64 * 64 * 4];

static void frames(sg_game* g, sg_view* v, int n)
{
    for (int i = 0; i < n; i++) {
        sg_game_update(g, 1.0 / 60.0);
        sg_game_render(g, v);
    }
}

int main(int argc, char** argv)
{
    if (argc < 3) { printf("usage: api_test <scratch dir> <tool dir>\n"); return 2; }
    const char* dir = argv[1];
    write_text(dir, "project.json", PROJECT);
    write_text(dir, "common.glsl", COMMON);
    write_text(dir, "counter.glsl", COUNTER);
    write_text(dir, "image.glsl", IMAGE_V1);

    CHECK(sg_api_version() == SG_API_VERSION, "api_version", "%u", sg_api_version());
    sg_context_desc cd = { sizeof cd, SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS, log_cb, NULL, argv[2], NULL };
    sg_context* ctx = NULL;
    sg_result r = sg_context_create(&cd, &ctx);
    CHECK(r == SG_OK, "context_create", "%s", sg_last_error());
    if (r) return 1;

    sg_view* view = NULL;
    r = sg_view_create_offscreen(ctx, 64, 64, &view);
    CHECK(r == SG_OK, "view_create_offscreen", "%s", sg_last_error());

    sg_game_desc gd = { sizeof gd, 0, 0, 0 };
    sg_game* game = NULL;
    r = sg_game_load(ctx, dir, &gd, &game);
    CHECK(r == SG_OK && game, "game_load", "%d %s", r, sg_last_error());
    CHECK(strcmp(sg_game_name(game), "API test") == 0, "game_name", "%s", sg_game_name(game));

    frames(game, view, 20);
    sg_view_read_pixels(view, px, sizeof px);
    CHECK(px[0] == 20 && px[1] == 0, "state_counts_ticks", "red %u green %u (want 20, 0)", px[0], px[1]);

    sg_event ev[64];
    uint32_t n = 0, user = 0;
    frames(game, view, 3);   /* let readbacks of the first frames land */
    sg_game_poll_events(game, ev, 64, &n);
    for (uint32_t i = 0; i < n; i++) if (ev[i].type == SG_EVENT_USER + 7) user++;
    CHECK(user >= 2, "events_polled", "%u user events (want >= 2 after 23 ticks)", user);

    /* hot reload with the same layout keeps the state */
    write_text(dir, "image.glsl", IMAGE_V2);
    r = sg_game_reload(game);
    CHECK(r == SG_OK, "reload_compatible", "%d %s", r, sg_last_error());
    frames(game, view, 1);
    sg_view_read_pixels(view, px, sizeof px);
    CHECK(px[0] == 0 && px[1] == 24, "reload_keeps_state", "red %u green %u (want 0, 24)", px[0], px[1]);

    /* a compile error: previous version keeps running, diagnostics name image.glsl line 4 */
    write_text(dir, "image.glsl", IMAGE_BROKEN);
    r = sg_game_reload(game);
    const char* d = sg_game_diagnostics(game);
    CHECK(r == SG_ERROR_COMPILE, "reload_compile_error", "%d", r);
    CHECK(strstr(d, "image.glsl:4:") != NULL, "diagnostics_line_mapping", "got: %s", d);
    frames(game, view, 1);
    sg_view_read_pixels(view, px, sizeof px);
    CHECK(px[1] == 25, "old_version_keeps_running", "green %u (want 25)", px[1]);

    /* pause + step */
    write_text(dir, "image.glsl", IMAGE_V2);
    sg_game_reload(game);
    sg_game_set_paused(game, 1);
    frames(game, view, 5);
    sg_view_read_pixels(view, px, sizeof px);
    CHECK(px[1] == 25, "paused_holds", "green %u (want 25)", px[1]);
    sg_game_step(game, 3);
    frames(game, view, 1);
    sg_view_read_pixels(view, px, sizeof px);
    CHECK(px[1] == 28, "step_runs_ticks", "green %u (want 28)", px[1]);
    sg_game_set_paused(game, 0);

    /* incompatible reload (state size changed) → SG_ERROR_INCOMPATIBLE, keeps running; reset adopts it */
    char changed[2048];
    snprintf(changed, sizeof changed, "%s", PROJECT);
    char* at = strstr(changed, "256");
    memcpy(at, "512", 3);
    write_text(dir, "project.json", changed);
    r = sg_game_reload(game);
    CHECK(r == SG_ERROR_INCOMPATIBLE, "reload_incompatible", "%d %s", r, sg_last_error());
    frames(game, view, 1);
    sg_view_read_pixels(view, px, sizeof px);
    CHECK(px[1] == 29, "incompatible_keeps_old", "green %u (want 29)", px[1]);
    r = sg_game_reset(game);
    CHECK(r == SG_OK, "reset_adopts", "%d %s", r, sg_last_error());
    frames(game, view, 2);
    sg_view_read_pixels(view, px, sizeof px);
    CHECK(px[1] == 2, "reset_clears_state", "green %u (want 2)", px[1]);

    sg_game_stats st = { sizeof st };
    sg_game_get_stats(game, &st);
    CHECK(st.tick == 2 && st.frame == 2, "stats_after_reset", "tick %llu frame %llu", (unsigned long long)st.tick, (unsigned long long)st.frame);

    /* resize: state survives (resolution independent) */
    r = sg_view_resize(view, 32, 16);
    frames(game, view, 1);
    uint8_t small[32 * 16 * 4];
    CHECK(r == SG_OK && sg_view_read_pixels(view, small, sizeof small) == SG_OK && small[1] == 3, "resize_keeps_state", "green %u", small[1]);
    CHECK(sg_view_read_pixels(view, small, 10) == SG_ERROR_INVALID_ARG, "read_pixels_checks_size", "no error");

    /* not-yet-implemented module APIs fail cleanly when no module provides them */
    uint32_t entity = 99;
    r = sg_game_pick(game, view, 0, 0, &entity);
    CHECK(r == SG_OK || (r == SG_ERROR && entity == 0), "pick_defined", "%d", r);

    /* video recorder (tests/recorder checks the files): a fixed clock, and a resize stops and finalizes the file */
    {
        char mp4[1100];
        snprintf(mp4, sizeof mp4, "%s/rec/api.mp4", dir);
        sg_view_resize(view, 160, 96);
        frames(game, view, 1);
        sg_record_desc rd = { .size = sizeof rd, .flags = SG_RECORD_NO_DROP | SG_RECORD_NO_AUDIO, .path = mp4, .fixed_dt = 1.0 / 60.0 };
        r = sg_view_record_start(view, &rd);
        CHECK(r == SG_OK, "record_start", "%d %s", r, sg_last_error());
        frames(game, view, 30);
        sg_record_status st = { .size = sizeof st };
        r = sg_view_record_status(view, &st);
        CHECK(r == SG_OK && st.recording == 1 && st.seconds > 0.49 && st.seconds < 0.51, "record_running", "recording %d, %.3f s", st.recording, st.seconds);
        sg_view_resize(view, 176, 96);
        frames(game, view, 1);
        sg_view_record_stop(view, 1);   /* waits for the finalize the resize started */
        sg_view_record_status(view, &st);
        CHECK(!st.recording && !st.finalizing && st.stop_reason == 1 && st.frames == 30 && st.bytes > 500 && !st.error[0],
              "record_stops_on_resize", "recording %d, reason %d, %llu frames, %llu bytes, %s", st.recording, st.stop_reason,
              (unsigned long long)st.frames, (unsigned long long)st.bytes, st.error);
        sg_record_status old = { .size = 8 };
        CHECK(sg_view_record_status(view, &old) == SG_OK && old.size == 8, "record_status_old_size", "size %u", old.size);
    }

    /* a project that doesn't exist */
    sg_game* bad = NULL;
    r = sg_game_load(ctx, "Z:/no/such/project", &gd, &bad);
    CHECK(r != SG_OK, "load_missing_fails", "%d", r);
    sg_game_destroy(bad);

    /* publish-time compile without a device */
    char* cdiag = NULL;
    r = sg_compile_project(dir, argv[2], &cdiag);
    CHECK(r == SG_OK, "compile_project", "%d %s", r, cdiag ? cdiag : "");
    sg_free(cdiag);
    write_text(dir, "image.glsl", IMAGE_BROKEN);
    cdiag = NULL;
    r = sg_compile_project(dir, argv[2], &cdiag);
    CHECK(r == SG_ERROR_COMPILE && cdiag && strstr(cdiag, "image.glsl:4:"), "compile_project_errors", "%d %s", r, cdiag ? cdiag : "");
    sg_free(cdiag);
    write_text(dir, "image.glsl", IMAGE_V2);

    sg_game_destroy(game);
    sg_view_destroy(view);
    uint32_t verr = sg_context_validation_error_count(ctx);
    CHECK(verr == 0, "validation_clean", "%u validation errors", verr);
    sg_context_destroy(ctx);
    printf("%s (%d failure%s)\n", failures ? "FAILED" : "ALL PASSED", failures, failures == 1 ? "" : "s");
    return failures ? 1 : 0;
}
