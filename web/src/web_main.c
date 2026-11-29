/*
 * web_main.c — the browser's sgpu player: what sgpu-player.exe does, driven by the page (web/js/player.js).
 * Exports (called from JS; the async ones may wait for the GPU through JSPI):
 *   sgw_start(project, assets_root, canvas_selector, width, height)   async, 0 = ok
 *   sgw_frame(dt)                                                       async, 0 = ok
 *   sgw_resize, sgw_key, sgw_mouse_move, sgw_mouse_button, sgw_mouse_delta, sgw_pointer_lock, sgw_focus_lost
 *   sgw_touch(id, phase, x, y, pressure), sgw_motion(gx, gy, gz): raw fingers and gravity (docs/touch.md)
 *   sgw_display(scale, l, t, r, b, orientation), sgw_touch_screen(on): the page's display and pointer kind
 *   sgw_error() -> last error / diagnostics, sgw_name() -> game name, sgw_stat(i)
 */
#include "sgpu.h"

#include <emscripten.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "cJSON.h"

static sg_context* g_ctx;
static sg_game*    g_game;
static sg_view*    g_view;
static char        g_err[8192];
static char        g_canvas[128];
static uint64_t    g_frames;

/* Module.sgpuLog(level, text) (player.js startGame({ onLog })): the page gets every log line too (0 debug, 1 info,
   2 warning, 3 error: hot reload messages and compile errors come this way) */
EM_JS(void, js_log, (int level, const char* msg), {
    var m = UTF8ToString(msg);
    if (level >= 3) console.error("sgpu: " + m); else if (level == 2) console.warn("sgpu: " + m); else console.log("sgpu: " + m);
    if (Module.sgpuLog) { try { Module.sgpuLog(level, m); } catch (e) { console.error(e); } }
});
static void on_log(void* user, int32_t level, const char* msg) { (void)user; js_log(level, msg); }
/* a game's save (user events 1100..1107, as the native player keeps in .sgpu/save<slot>.txt): kept in the page's
   localStorage under the page's path; player.js hands it back to the scene before the next start (sgpu.saves) */
EM_JS(void, js_save, (int slot, const char* text), {
    try { localStorage.setItem("sgpu-save:" + location.pathname + ":" + slot, UTF8ToString(text)); } catch (e) { console.warn("sgpu: the save could not be kept: " + e.message); }
});

EMSCRIPTEN_KEEPALIVE const char* sgw_error(void) { return g_err; }
EMSCRIPTEN_KEEPALIVE const char* sgw_name(void) { return g_game ? sg_game_name(g_game) : ""; }

const char* sgw_tool_dir(void);   /* web/compat/tools_web.c: "" without Module.sgpuTools */
void vw_flush_pipelines(void);   /* vkweb: issue deferred pipeline creations */
void vkweb_set_arena_bytes(uint64_t bytes);
const char* vkweb_fatal(void);
void vkweb_frame_mark(uint32_t tag);
double vkweb_frame_gpu_ms(uint32_t tag, double* peak);
double vkweb_gpu_stat(int i);

/* ---- fixed ticks per frame from the GPU time they cost
   A frame runs the fixed ticks that came due since the last one. On a GPU that can't keep up, frames get longer, more
   ticks come due, and each frame costs more again: Terryball (8 physics substeps a tick, capacity-sized dispatches)
   reached seconds of GPU work per frame on weak GPUs, past Windows' 2 s limit, and the device was lost. The page keeps
   at most ~2 frames in flight (player.js), vkweb splits long submissions, and here a frame runs at most as many ticks
   as fit g_tick_budget_ms of GPU time (1..6, measured: frame GPU time = render + ticks x tick): the game slows down
   instead of spiralling. */
static double   g_tick_rate = 60.0;
static double   g_tick_budget_ms = 50.0;   /* Module.sgpuTickBudgetMs */
static double   g_render_ms = -1, g_tick_ms = -1, g_tick_peak = 0;
static double   g_frame_ms = -1;            /* GPU ms of a whole frame (rendering and its ticks), a moving average */
static uint32_t g_ticks_of[64];             /* ticks run by frame tag % 64 */
static uint64_t g_ticks_total, g_measured_upto;
static uint32_t g_tick_cap = 6, g_capped_frames;

static void tick_cost_update(void)
{
    /* frames whose GPU time is known now, oldest first (at most 60 behind) */
    if (g_frames > g_measured_upto + 60) g_measured_upto = g_frames - 60;
    while (g_measured_upto + 1 < g_frames) {
        uint32_t tag = (uint32_t)g_measured_upto;
        double peak = 0, ms = vkweb_frame_gpu_ms(tag, &peak);
        if (ms < 0) break;
        uint32_t n = g_ticks_of[tag % 64];
        g_frame_ms = g_frame_ms < 0 ? ms : g_frame_ms * 0.9 + ms * 0.1;
        if (n == 0) g_render_ms = g_render_ms < 0 ? ms : g_render_ms * 0.8 + ms * 0.2;
        else {
            /* a frame with ticks costs at least its rendering: an estimate above it was a slow frame without ticks
               (the first ones, while pipelines compile), and would call every tick free from then on */
            if (g_render_ms > ms) g_render_ms = ms;
            double per = (ms - (g_render_ms > 0 ? g_render_ms : 0)) / n;
            if (per < 0) per = 0;
            g_tick_ms = g_tick_ms < 0 ? per : g_tick_ms * 0.8 + per * 0.2;
            g_tick_peak = per > g_tick_peak * 0.98 ? per : g_tick_peak * 0.98;
        }
        g_measured_upto++;
    }
    if (g_tick_ms <= 0) { g_tick_cap = 6; return; }
    double est = g_tick_ms > g_tick_peak * 0.5 ? g_tick_ms : g_tick_peak * 0.5;
    double fit = g_tick_budget_ms / est;
    g_tick_cap = fit < 1 ? 1 : fit > 6 ? 6 : (uint32_t)fit;
}

/* project.json sgpu.web.arenaMB: the size of vkweb's atomic arena (buffers that shaders update with atomics: component
   messages, events, physics commands / queries / counters), fixed before the first GPU allocation */
static void arena_from_project(const char* project)
{
    char path[1024];
    size_t n = strlen(project);
    if (n > 5 && !strcmp(project + n - 5, ".json")) snprintf(path, sizeof path, "%s", project);
    else snprintf(path, sizeof path, "%s/project.json", project);
    FILE* fp = fopen(path, "rb");
    if (!fp) return;
    fseek(fp, 0, SEEK_END);
    long len = ftell(fp);
    fseek(fp, 0, SEEK_SET);
    char* text = len > 0 ? malloc((size_t)len + 1) : NULL;
    if (text && fread(text, 1, (size_t)len, fp) == (size_t)len) {
        text[len] = 0;
        cJSON* root = cJSON_Parse(text);
        const cJSON* mb = cJSON_GetObjectItem(cJSON_GetObjectItem(cJSON_GetObjectItem(root, "sgpu"), "web"), "arenaMB");
        if (cJSON_IsNumber(mb) && mb->valuedouble > 0) vkweb_set_arena_bytes((uint64_t)(mb->valuedouble * 1048576.0));
        cJSON_Delete(root);
    }
    free(text);
    fclose(fp);
}

/* an error vkweb can't recover from (the arena is full): the page shows it */
static int check_fatal(void)
{
    const char* f = vkweb_fatal();
    if (!f) return 0;
    snprintf(g_err, sizeof g_err, "%s", f);
    return 1;
}

EM_JS(double, js_num_opt, (const char* name, double def), { var v = Module[UTF8ToString(name)]; return typeof v === "number" && isFinite(v) ? v : def; });

/* project.json sgpu.tickRate (the tick cap's unit) */
static void tick_rate_from_project(const char* project)
{
    char path[1024];
    size_t n = strlen(project);
    if (n > 5 && !strcmp(project + n - 5, ".json")) snprintf(path, sizeof path, "%s", project);
    else snprintf(path, sizeof path, "%s/project.json", project);
    FILE* fp = fopen(path, "rb");
    if (!fp) return;
    fseek(fp, 0, SEEK_END);
    long len = ftell(fp);
    fseek(fp, 0, SEEK_SET);
    char* text = len > 0 ? malloc((size_t)len + 1) : NULL;
    if (text && fread(text, 1, (size_t)len, fp) == (size_t)len) {
        text[len] = 0;
        cJSON* root = cJSON_Parse(text);
        const cJSON* tr = cJSON_GetObjectItem(cJSON_GetObjectItem(root, "sgpu"), "tickRate");
        if (cJSON_IsNumber(tr) && tr->valuedouble >= 1) g_tick_rate = tr->valuedouble;
        cJSON_Delete(root);
    }
    free(text);
    fclose(fp);
}

EMSCRIPTEN_KEEPALIVE int sgw_start(const char* project, const char* assets_root, const char* canvas, int width, int height)
{
    g_tick_budget_ms = js_num_opt("sgpuTickBudgetMs", 50);
    if (project) tick_rate_from_project(project);
    snprintf(g_canvas, sizeof g_canvas, "%s", canvas && *canvas ? canvas : "#canvas");
    if (project) arena_from_project(project);
    sg_context_desc cd = { .size = sizeof cd, .log = on_log };
    /* The page's tools (Module.sgpuTools, web/compat/tools_web.c): with them the runtime is in development mode, as the
       native player with --tools: hot reload polls the component files, changed sources are compiled in the page.
       No threads here, so the compile pool is off (a queued compile would have nobody to run it). */
    const char* tools = sgw_tool_dir();
    if (tools[0]) {
        cd.tool_dir = tools;
        setenv("SGPU_COMPILE_ASYNC", "0", 1);
        setenv("SGPU_SHARED_CACHE", "0", 1);
    }
    sg_result r = sg_context_create(&cd, &g_ctx);
    if (r != SG_OK) { if (!check_fatal()) snprintf(g_err, sizeof g_err, "%s", sg_last_error()); return r; }
    sg_game_desc gd = { .size = sizeof gd };
    r = sg_game_load_ex(g_ctx, project, &gd, assets_root && *assets_root ? assets_root : NULL, &g_game);
    if (r != SG_OK) {
        if (check_fatal()) return r;
        const char* diag = g_game ? sg_game_diagnostics(g_game) : "";
        snprintf(g_err, sizeof g_err, "%s%s%s", sg_last_error(), diag && *diag ? "\n" : "", diag ? diag : "");
        return r;
    }
    r = sg_view_create_hwnd(g_ctx, g_canvas, (uint32_t)width, (uint32_t)height, &g_view);
    if (r != SG_OK) { if (!check_fatal()) snprintf(g_err, sizeof g_err, "%s", sg_last_error()); return r; }
    vw_flush_pipelines();   /* everything loading created, the most expensive first */
    if (check_fatal()) return -2;
    return 0;
}

static uint64_t game_tick(void)
{
    sg_game_stats st;
    memset(&st, 0, sizeof st);
    st.size = sizeof st;
    return sg_game_get_stats(g_game, &st) == SG_OK ? st.tick : 0;
}

EMSCRIPTEN_KEEPALIVE int sgw_frame(double dt)
{
    if (!g_game || !g_view) return -1;
    vw_flush_pipelines();
    if (check_fatal()) return -2;
    tick_cost_update();
    vkweb_frame_mark((uint32_t)g_frames);
    /* at most g_tick_cap ticks come due this frame (the accumulator holds less than one tick) */
    double cap = g_tick_cap / g_tick_rate;
    if (dt > cap) { dt = cap; g_capped_frames++; }
    uint64_t t0 = game_tick();
    sg_game_update(g_game, dt);
    sg_result r = sg_game_render(g_game, g_view);
    uint64_t t1 = game_tick();
    g_ticks_of[g_frames % 64] = (uint32_t)(t1 - t0);
    g_ticks_total += t1 - t0;
    if (r != SG_OK) { if (!check_fatal()) snprintf(g_err, sizeof g_err, "%s", sg_last_error()); return r; }
    sg_event evs[64];
    uint32_t n;
    while (sg_game_poll_events(g_game, evs, 64, &n) == SG_OK && n) {
        for (uint32_t i = 0; i < n; i++) {
            if (evs[i].type >= 1100u && evs[i].type < 1108u) {
                char text[256];
                snprintf(text, sizeof text, "%u %u %u %g %g %g %g", evs[i].a, evs[i].b, evs[i].c, evs[i].x, evs[i].y, evs[i].z, evs[i].w);
                js_save((int)(evs[i].type - 1100u), text);
            } else if (evs[i].type == 1110u) sg_game_set_time_scale(g_game, evs[i].x);   /* the game holds or frees its own clock */
        }
    }
    g_frames++;
    return 0;
}

/* multiplayer (web/js/net.js carries the datagrams): host on a port, or join a room code */
EMSCRIPTEN_KEEPALIVE int sgw_net_host(int port)
{
    if (!g_game) return -1;
    sg_result r = sg_net_host(g_game, (uint16_t)port);
    if (r != SG_OK) snprintf(g_err, sizeof g_err, "%s", sg_last_error());
    return r;
}
EMSCRIPTEN_KEEPALIVE int sgw_net_join(const char* room, int port)
{
    if (!g_game) return -1;
    sg_result r = sg_net_join(g_game, room, (uint16_t)port);
    if (r != SG_OK) snprintf(g_err, sizeof g_err, "%s", sg_last_error());
    return r;
}
EMSCRIPTEN_KEEPALIVE void sgw_net_set_name(const char* name) { if (g_game) sg_net_set_name(g_game, name); }

EMSCRIPTEN_KEEPALIVE void sgw_resize(int w, int h) { if (g_view) sg_view_resize(g_view, (uint32_t)w, (uint32_t)h); }
EMSCRIPTEN_KEEPALIVE void sgw_key(int code, int down) { if (g_game) sg_input_key(g_game, (uint32_t)code, down); }
EMSCRIPTEN_KEEPALIVE void sgw_mouse_move(float x, float y) { if (g_game) sg_input_mouse_move(g_game, x, y); }
EMSCRIPTEN_KEEPALIVE void sgw_mouse_button(int b, int down) { if (g_game) sg_input_mouse_button(g_game, b, down); }
EMSCRIPTEN_KEEPALIVE void sgw_mouse_delta(float dx, float dy) { if (g_game) sg_input_mouse_delta(g_game, dx, dy); }
EMSCRIPTEN_KEEPALIVE void sgw_pointer_lock(int locked) { if (g_game) sg_input_set_pointer_lock(g_game, locked); }
EMSCRIPTEN_KEEPALIVE void sgw_focus_lost(void) { if (g_game) sg_input_focus_lost(g_game); }
/* fingers (docs/touch.md): the page's touch.js keeps its own on-screen controls and its finger-as-mouse, so the engine
   only gets the raw fingers (GPU# Input.Touches and the gestures) and does no mouse emulation of its own */
void sg_touch_set_host_mouse(sg_game* game, _Bool host_does_it);   /* src/game/touch.h */
EMSCRIPTEN_KEEPALIVE void sgw_touch(int id, int phase, float x, float y, float pressure)
{
    if (!g_game) return;
    sg_touch_set_host_mouse(g_game, 1);
    sg_input_set_touch_screen(g_game, 1);   /* a finger arrived: Input.HasTouchScreen (the controls stay touch.js's) */
    sg_input_touch(g_game, (uint64_t)(uint32_t)id, phase, x, y, pressure, 0);
}
/* the page's display (player.js): the canvas's pixels per CSS pixel, the safe-area insets in canvas pixels, 1 portrait /
   2 landscape (sgpu.h sg_view_set_display: GPU# Screen.Scale / Insets / SafeArea, the touch controls' size) */
EMSCRIPTEN_KEEPALIVE void sgw_display(float scale, float l, float t, float r, float b, int orientation)
{
    if (!g_view) return;
    sg_display_desc d = { .size = sizeof d, .scale = scale, .safe_left = l, .safe_top = t, .safe_right = r, .safe_bottom = b, .orientation = (uint32_t)orientation };
    sg_view_set_display(g_view, &d);
}
/* the main pointer is a finger (matchMedia "(pointer: coarse)", live: devtools device mode flips it): Input.HasTouchScreen;
   the on-screen controls stay touch.js's */
EMSCRIPTEN_KEEPALIVE void sgw_touch_screen(int on)
{
    if (!g_game) return;
    sg_touch_set_host_mouse(g_game, 1);
    sg_input_set_touch_screen(g_game, on);
}
EMSCRIPTEN_KEEPALIVE void sgw_motion(float gx, float gy, float gz)
{
    if (!g_game) return;
    sg_motion m = { .size = sizeof m, .flags = SG_MOTION_GRAVITY, .gravity = { gx, gy, gz } };
    sg_input_motion(g_game, &m);
}

/* the page bridge (player.js): a new scene (the scene file's JSON) with the game started over in it, as a scene switch
   does (game.c scene_switch); the game started over; paused */
EMSCRIPTEN_KEEPALIVE int sgw_set_scene(const char* json)
{
    if (!g_game || !json) return -1;
    sg_result r = sg_game_set_scene_json(g_game, json);
    if (r != SG_OK) { snprintf(g_err, sizeof g_err, "%s", sg_last_error()); return r; }
    r = sg_game_reset(g_game);
    if (r != SG_OK) snprintf(g_err, sizeof g_err, "%s", sg_last_error());
    return r;
}
EMSCRIPTEN_KEEPALIVE int sgw_reset(void)
{
    if (!g_game) return -1;
    sg_result r = sg_game_reset(g_game);
    if (r != SG_OK) snprintf(g_err, sizeof g_err, "%s", sg_last_error());
    return r;
}
EMSCRIPTEN_KEEPALIVE void sgw_pause(int paused) { if (g_game) sg_game_set_paused(g_game, paused); }

/* streamed assets (js/stream.js): the page wrote a file that was empty ("on its way") when the game started; "" ends a
   batch of them. Called between two frames. */
EMSCRIPTEN_KEEPALIVE int sgw_file_changed(const char* path)
{
    if (!g_game) return -1;
    sg_result r = sg_game_file_changed(g_game, path && path[0] ? path : NULL);
    if (r != SG_OK) snprintf(g_err, sizeof g_err, "%s", sg_last_error());
    return r;
}
/* one component type's instances as JSON, for a page that follows the game's state (which level it is on); NULL when
   it fails. The text is the runtime's until the next call. */
EMSCRIPTEN_KEEPALIVE const char* sgw_component_json(const char* type)
{
    static char* last;
    if (last) { sg_free(last); last = NULL; }
    if (!g_game || !type) return NULL;
    if (sg_game_component_json(g_game, type, &last) != SG_OK) { snprintf(g_err, sizeof g_err, "%s", sg_last_error()); last = NULL; }
    return last;
}

/* debugging: every component instance's values into a file of the virtual file system (as sgpu-player --dump-components) */
EMSCRIPTEN_KEEPALIVE int sgw_dump_components(const char* path) { return g_game ? sg_game_dump_components(g_game, path) : -1; }

extern unsigned g_vw_pipelines_started, g_vw_pipelines_done;   /* vkweb: background pipeline compiles */
extern double g_vw_cost_started, g_vw_cost_done;
extern double g_vw_ms_translate, g_vw_ms_module, g_vw_ms_wait, g_vw_ms_slowest, g_vw_t_last_done, g_vw_ms_fence;

/* stat i: 0 iFrame, 1 iTick, 2 GPU ms, 3 frames run, 4 sound frames, 5 bodies (or -1), 6 players, 7 net role,
   8 RTT ms, 9 pipelines created, 10 pipelines compiled (9-15 also before the game exists: loading progress) */
EMSCRIPTEN_KEEPALIVE double sgw_stat(int i)
{
    if (i == 9) return (double)g_vw_pipelines_started;
    if (i == 10) return (double)g_vw_pipelines_done;
    /* loading profile, ms: 11 translating SPIR-V in the page, 12 createShaderModule, 13 frames waiting for compiles,
       14 the slowest compile, 15 when the last compile finished (performance.now) */
    if (i == 11) return g_vw_ms_translate;
    if (i == 12) return g_vw_ms_module;
    if (i == 13) return g_vw_ms_wait;
    if (i == 14) return g_vw_ms_slowest;
    if (i == 15) return g_vw_t_last_done;
    if (i == 16) return g_vw_cost_started;   /* estimated compile cost started / finished (loading bar) */
    if (i == 17) return g_vw_cost_done;
    if (i == 18) return g_vw_ms_fence;    /* ms waiting for submissions (fences, semaphores) */
    /* GPU time (vkweb, measured without waiting): 19 ms per frame (render), 20 ms per tick, 21 tick cap per frame,
       22 frames whose dt was capped, 23 longest recent submission chunk (ms), 24 longest recent frame (ms), 25 chunks,
       26 extra chunks from splitting, 27 timestamp queries (1/0), 28 simulated slowdown (?gpuslow),
       29 GPU ms per frame: rendering and ticks together, a moving average (what a page shows as "GPU time") */
    if (i == 19) return g_render_ms;
    if (i == 20) return g_tick_ms;
    if (i == 21) return (double)g_tick_cap;
    if (i == 22) return (double)g_capped_frames;
    if (i == 23) return vkweb_gpu_stat(1);
    if (i == 24) return vkweb_gpu_stat(6);
    if (i == 25) return vkweb_gpu_stat(2);
    if (i == 26) return vkweb_gpu_stat(3);
    if (i == 27) return vkweb_gpu_stat(4);
    if (i == 28) return vkweb_gpu_stat(5);
    if (i == 29) return g_frame_ms;   /* GPU ms per frame, everything in it (-1: not measured yet) */
    if (!g_game) return -1;
    sg_game_stats st;
    memset(&st, 0, sizeof st);
    st.size = sizeof st;
    if (sg_game_get_stats(g_game, &st) != SG_OK) return -1;
    switch (i) {
    case 0: return (double)st.frame;
    case 1: return (double)st.tick;
    case 2: return st.gpu_ms;
    case 3: return (double)g_frames;
    case 4: return (double)st.sound_frames;
    case 5: return (double)st.body_count;
    case 6: return (double)st.player_count;
    case 7: return (double)st.net_role;
    case 8: return (double)st.net_rtt_ms;
    default: return -1;
    }
}

int main(void) { return 0; }
