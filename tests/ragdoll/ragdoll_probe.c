/*
 * ragdoll_probe.c — the driver of the ragdoll harness (tests/ragdoll/run.mjs builds and calls it).
 *
 * Loads a project headless through libsgpu, runs it for a number of 60 Hz ticks, and writes every GPU event of a
 * user type (>= SG_EVENT_USER) as one line "type,a,b,c,x,y,z,w" (floats with 9 digits), so a probe pass in the
 * project (tests/ragdoll/lib.mjs writes one) can report anything per tick: joint angles, gaps, penetration, energy.
 * Screenshots at given ticks. Timing of the GPU frames (mean / max ms) on the SUMMARY line.
 *
 *   ragdoll_probe <project dir> --ticks N --events out.csv [--shots "tick:file.png,tick:file.png"]
 *                 [--tools DIR] [--width W --height H] [--validation] [--frame-rate HZ]
 *
 * --frame-rate: frames rendered per second of game time (default 60 = one frame per tick; 144 exercises the
 * pose tracking between ticks).
 * Exit: 0 ok, 1 load / render error, 3 validation errors.
 */
#include "sgpu.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int g_validation, g_errors;

static void log_cb(void* u, int32_t level, const char* msg)
{
    (void)u;
    if (level >= SG_LOG_WARN) fprintf(stderr, "[%s] %s\n", level >= SG_LOG_ERROR ? "sgpu error" : "sgpu warn", msg);
    if (level >= SG_LOG_ERROR) g_errors++;
    if (strstr(msg, "alidation") || strstr(msg, "VUID")) g_validation++;
}

typedef struct shot { long tick; char file[1024]; int done; } shot;

int main(int argc, char** argv)
{
    const char* project = NULL;
    const char* tools = getenv("SGPU_TOOL_DIR");
    const char* events = NULL;
    const char* shots_arg = NULL;
    long ticks = 300;
    int width = 960, height = 540, validation = 0;
    double rate = 60.0;
    for (int i = 1; i < argc; i++) {
        const char* a = argv[i];
        const char* n = i + 1 < argc ? argv[i + 1] : NULL;
        if (!strcmp(a, "--ticks") && n) { ticks = atol(n); i++; }
        else if (!strcmp(a, "--events") && n) { events = n; i++; }
        else if (!strcmp(a, "--shots") && n) { shots_arg = n; i++; }
        else if (!strcmp(a, "--tools") && n) { tools = n; i++; }
        else if (!strcmp(a, "--width") && n) { width = atoi(n); i++; }
        else if (!strcmp(a, "--height") && n) { height = atoi(n); i++; }
        else if (!strcmp(a, "--frame-rate") && n) { rate = atof(n); i++; }
        else if (!strcmp(a, "--validation")) validation = 1;
        else if (a[0] != '-') project = a;
        else { fprintf(stderr, "ragdoll_probe: unknown option %s\n", a); return 2; }
    }
    if (!project) { fprintf(stderr, "usage: ragdoll_probe <project dir> --ticks N --events out.csv [--shots \"tick:file,...\"] [--tools DIR] [--validation]\n"); return 2; }

    shot shots[64];
    int shot_count = 0;
    if (shots_arg) {
        char* copy = strdup(shots_arg);
        for (char* tok = strtok(copy, ","); tok && shot_count < 64; tok = strtok(NULL, ",")) {
            char* colon = strchr(tok, ':');
            if (!colon) continue;
            *colon = 0;
            shots[shot_count].tick = atol(tok);
            snprintf(shots[shot_count].file, sizeof shots[shot_count].file, "%s", colon + 1);
            shots[shot_count].done = 0;
            shot_count++;
        }
        free(copy);
    }

    sg_context_desc cd = { .size = sizeof cd, .flags = SG_CONTEXT_HEADLESS | (validation ? SG_CONTEXT_VALIDATION : 0), .log = log_cb, .tool_dir = tools };
    sg_context* ctx = NULL;
    if (sg_context_create(&cd, &ctx) != SG_OK) { fprintf(stderr, "ragdoll_probe: context: %s\n", sg_last_error()); return 1; }
    sg_view* view = NULL;
    if (sg_view_create_offscreen(ctx, (uint32_t)width, (uint32_t)height, &view) != SG_OK) { fprintf(stderr, "ragdoll_probe: view: %s\n", sg_last_error()); return 1; }
    sg_game_desc gd = { .size = sizeof gd };
    sg_game* game = NULL;
    if (sg_game_load(ctx, project, &gd, &game) != SG_OK || !game) { fprintf(stderr, "ragdoll_probe: load %s: %s\n", project, sg_last_error()); return 1; }

    FILE* out = events ? fopen(events, "wb") : NULL;
    if (events && !out) { fprintf(stderr, "ragdoll_probe: cannot write %s\n", events); return 1; }
    if (out) fprintf(out, "type,a,b,c,x,y,z,w\n");

    int code = 0;
    uint64_t frames = 0, event_count = 0;
    double gpu_sum = 0, gpu_max = 0;
    uint64_t gpu_n = 0;
    for (;;) {
        sg_game_stats st = { .size = sizeof st };
        sg_game_get_stats(game, &st);
        for (int k = 0; k < shot_count; k++) {
            if (shots[k].done || (long)st.tick < shots[k].tick) continue;
            shots[k].done = 1;
            if (sg_view_screenshot(view, shots[k].file) != SG_OK) fprintf(stderr, "ragdoll_probe: screenshot %s: %s\n", shots[k].file, sg_last_error());
        }
        if ((long)st.tick >= ticks) break;
        sg_game_update(game, 1.0 / rate);
        if (sg_game_render(game, view) != SG_OK) { fprintf(stderr, "ragdoll_probe: render: %s\n", sg_last_error()); code = 1; break; }
        frames++;
        sg_game_get_stats(game, &st);
        if (st.gpu_ms > 0 && frames > 30) { gpu_sum += st.gpu_ms; gpu_n++; if (st.gpu_ms > gpu_max) gpu_max = st.gpu_ms; }
        for (;;) {
            sg_event ev[256];
            uint32_t ne = 0;
            if (sg_game_poll_events(game, ev, 256, &ne) != SG_OK || !ne) break;
            for (uint32_t k = 0; k < ne; k++) {
                if (ev[k].type < SG_EVENT_USER) continue;
                event_count++;
                if (out) fprintf(out, "%u,%u,%u,%u,%.9g,%.9g,%.9g,%.9g\n", ev[k].type, ev[k].a, ev[k].b, ev[k].c, ev[k].x, ev[k].y, ev[k].z, ev[k].w);
            }
            if (ne < 256) break;
        }
        if (frames > (uint64_t)(ticks * (rate / 60.0) * 4 + 1000)) { fprintf(stderr, "ragdoll_probe: the tick counter does not advance\n"); code = 1; break; }
    }
    if (out) fclose(out);
    printf("SUMMARY {\"frames\":%llu,\"ticks\":%ld,\"events\":%llu,\"gpu_ms\":%.3f,\"gpu_ms_max\":%.3f,\"errors\":%d,\"validation\":%d}\n",
           (unsigned long long)frames, ticks, (unsigned long long)event_count, gpu_n ? gpu_sum / (double)gpu_n : 0.0, gpu_max, g_errors, g_validation);
    fflush(stdout);
    sg_game_destroy(game);
    sg_view_destroy(view);
    sg_context_destroy(ctx);
    if (!code && validation && g_validation) code = 3;
    return code;
}
