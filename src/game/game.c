/* game.c — sg_game lifecycle (load, reload, reset), clock, input, events and the module accessors. */
#include "game/game_internal.h"
#include "game/touch.h"
#include "web/web.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

const sg_api_hooks* game_hooks(void);

/* ------------------------------------------------------------------ helpers */

void game_push_event(sg_game* g, const sg_event* e)
{
    const uint32_t limit = 65536;
    if (g->queue_count >= limit) {
        if (!g->queue_overflow_warned) sg_log(g->ctx, SG_LOG_WARN, "event queue full: call sg_game_poll_events (dropping oldest)");
        g->queue_overflow_warned = true;
        /* the oldest quarter at once: a host that never polls (the player, the editor) filled the queue in seconds,
           and moving all 64K events up by one for every new event cost ~2.6 MB of copying per sound event */
        const uint32_t drop = limit / 4;
        memmove(g->queue, g->queue + drop, (g->queue_count - drop) * sizeof *g->queue);
        g->queue_count -= drop;
    }
    if (g->queue_count == g->queue_cap) {
        uint32_t cap = g->queue_cap ? g->queue_cap * 2 : 256;
        sg_event* q = realloc(g->queue, cap * sizeof *q);
        if (!q) return;
        g->queue = q;
        g->queue_cap = cap;
    }
    g->queue[g->queue_count++] = *e;
}

static void destroy_modules(sg_game* g)
{
    /* modules free GPU resources the last frames may still use */
    if (g->module_count) sg_timeline_wait(g->ctx, sg_timeline_last_submitted(g->ctx));
    /* reverse order: a module may still reach the ones it was created after (components unhook from the scene) */
    for (uint32_t i = g->module_count; i-- > 0;)
        if (g->modules[i].state && g->modules[i].m->destroy) g->modules[i].m->destroy(g, g->modules[i].state);
    memset(g->modules, 0, sizeof g->modules);
    g->module_count = 0;
}

static void create_modules(sg_game* g)
{
    const sg_module* list[SG_MAX_MODULES];
    uint32_t n = sg_module_list(list, SG_MAX_MODULES);
    g->module_count = 0;
    g->broken = false;
    for (uint32_t i = 0; i < n; i++) {
        module_inst* m = &g->modules[g->module_count];
        m->m = list[i];
        m->state = NULL;
        m->reset_pending = true;
        if (list[i]->create) {
            sg_result r = list[i]->create(g, g->prog->proj->json, &m->state);
            if (r != SG_OK) {
                sg_log(g->ctx, SG_LOG_ERROR, "module %s: %s", list[i]->name ? list[i]->name : "?", sg_last_error());
                sg_str_appendf(&g->diagnostics, "%s:0: error: module %s: %s\n", g->prog->proj->path,
                               list[i]->name ? list[i]->name : "?", sg_last_error());
                m->state = NULL;
                if (list[i]->name && !strcmp(list[i]->name, "components")) g->broken = true;
            }
        }
        g->module_count++;
    }
}

static void reset_clock(sg_game* g)
{
    g->sound_next = 0;
    g->sound_inflight = 0;
    g->sound_generation++;
    g->time = 0;
    g->frame_dt = 0;
    g->time_scale = 1.0;
    g->frame = 0;
    g->tick = 0;
    g->rewinding = g->resimulating = false;
    g->rewind_from = 0;
    g->tick_acc = 0;
    g->ticks_due = 0;
    g->step_ticks = 0;
    memset(g->pressed_frame, 0, sizeof g->pressed_frame);
    memset(g->pressed_tick, 0, sizeof g->pressed_tick);
    memset(g->toggled, 0, sizeof g->toggled);
    memset(g->mouse, 0, sizeof g->mouse);
    g->mouse_was_down = false;
    g->delta_frame[0] = g->delta_frame[1] = g->delta_tick[0] = g->delta_tick[1] = 0;
    g->sound_primed = false;
    g->queue_count = 0;
    g->clear_state = true;
}

/* Adopt a program with new resource layouts: everything GPU-side is recreated and cleared. */
static sg_result adopt_fresh(sg_game* g, program* prog)
{
    destroy_modules(g);
    game_destroy_resources(g);
    game_program_free(g->ctx, g->prog);
    g->prog = prog;
    sg_result r = game_create_static_resources(g);
    if (r != SG_OK) return r;
    reset_clock(g);
    create_modules(g);
    sg_pipeline_cache_checkpoint(g->ctx, true);
    return SG_OK;
}

static void set_diagnostics_error(sg_game* g, sg_result r)
{
    if (g->diagnostics.len) {
        /* keep the message short enough for sg_last_error; the full text is in sg_game_diagnostics */
        sg_fail(r, "%s", g->diagnostics.data);
    }
}

/* ------------------------------------------------------------------ lifecycle */

static sg_result game_load(sg_context* ctx, const char* project_path, const char* project_text, const sg_game_desc* desc,
                           const char* assets_root, sg_game** out)
{
    if (!ctx || !project_path || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_load: bad arguments");
    *out = NULL;
    sg_game_desc d = { 0 };
    if (desc) {
        uint32_t n = sg_abi_out_bytes(desc, sizeof d, "sg_game_load: desc");
        if (!n) return SG_ERROR_INVALID_ARG;
        memcpy(&d, desc, n);
    }
    sg_game* g = calloc(1, sizeof *g);
    g->ctx = ctx;
    snprintf(g->project_path, sizeof g->project_path, "%s", project_path);
    if (project_text) g->project_text = sg_strdup(project_text);
    if (assets_root) snprintf(g->assets_root, sizeof g->assets_root, "%s", assets_root);
    g->flags = d.flags;
    g->player_slot = d.player_slot;
    g->paused = (d.flags & SG_GAME_PAUSED) != 0;

    sg_result r;
    program* prog = game_program_load(g, &g->diagnostics, &r);
    if (!prog) {
        /* the game object stays usable: diagnostics can be read and sg_game_reload retried after a fix */
        sg_log(ctx, SG_LOG_ERROR, "%s: load failed:\n%s", project_path, g->diagnostics.data ? g->diagnostics.data : sg_last_error());
        set_diagnostics_error(g, r);
        *out = g;
        return r;
    }
    if (g->diagnostics.len) sg_log(ctx, SG_LOG_WARN, "%s", g->diagnostics.data);
    r = adopt_fresh(g, prog);
    if (r != SG_OK) {
        char msg[1024];
        snprintf(msg, sizeof msg, "%s", sg_last_error());
        sg_game_destroy(g);
        return sg_fail(r, "%s", msg);
    }
    sg_log(ctx, SG_LOG_INFO, "loaded \"%s\" (%u passes) in %.0f ms", prog->proj->name, prog->proj->pass_count, prog->compile_ms);
    *out = g;
    return SG_OK;
}

SG_API sg_result sg_game_load_ex(sg_context* ctx, const char* project_path, const sg_game_desc* desc,
                                 const char* assets_root, sg_game** out)
{
    return game_load(ctx, project_path, NULL, desc, assets_root, out);
}

SG_API sg_result sg_game_create_scene(sg_context* ctx, uint32_t flags, sg_game** out)
{
    static const char* text = "{\"info\":{\"name\":\"scene\"},\"renderpass\":[],\"sgpu\":{\"scene\":{\"schema\":1}}}";
    sg_game_desc d = { sizeof d, flags, 0, 0 };
    return game_load(ctx, "./project.json", text, &d, NULL, out);
}

SG_API sg_result sg_game_load(sg_context* ctx, const char* project_path, const sg_game_desc* desc, sg_game** out)
{
    return sg_game_load_ex(ctx, project_path, desc, NULL, out);
}

SG_API const char* sg_game_name(sg_game* g) { return g && g->prog ? g->prog->proj->name : ""; }

static int32_t json_value(const cJSON* o, const char* dotted_path, char* out, uint32_t cap)
{
    if (out && cap) out[0] = 0;
    if (!o || !dotted_path || !out || !cap) return 0;
    for (const char* p = dotted_path; o && *p;) {
        const char* dot = strchr(p, '.');
        size_t n = dot ? (size_t)(dot - p) : strlen(p);
        char key[128];
        if (n == 0 || n >= sizeof key) return 0;
        memcpy(key, p, n);
        key[n] = 0;
        /* (a number in the path is a place in a list) */
        o = cJSON_IsObject(o) ? cJSON_GetObjectItemCaseSensitive(o, key) : cJSON_IsArray(o) && key[0] >= '0' && key[0] <= '9' ? cJSON_GetArrayItem(o, atoi(key)) : NULL;
        p += n + (dot ? 1 : 0);
    }
    if (cJSON_IsString(o)) snprintf(out, cap, "%s", o->valuestring);
    else if (cJSON_IsNumber(o)) snprintf(out, cap, "%g", o->valuedouble);
    else if (cJSON_IsBool(o)) snprintf(out, cap, "%s", cJSON_IsTrue(o) ? "true" : "false");
    else if (cJSON_IsArray(o)) {
        const cJSON* e;
        size_t n = 0;
        cJSON_ArrayForEach(e, o) if (cJSON_IsString(e) && n < cap) n += (size_t)snprintf(out + n, cap - n, "%s\n", e->valuestring);
        if (!n) return 0;
    }
    else return 0;
    return 1;
}

SG_API int32_t sg_game_project_value(sg_game* g, const char* dotted_path, char* out, uint32_t cap)
{
    return json_value(g && g->prog ? g->prog->proj->json : NULL, dotted_path, out, cap);
}

SG_API int32_t sg_json_value(const char* json, const char* dotted_path, char* out, uint32_t cap)
{
    cJSON* o = json ? cJSON_Parse(json) : NULL;
    int32_t r = json_value(o, dotted_path, out, cap);
    cJSON_Delete(o);
    return r;
}

SG_API void sg_game_set_assets_root(sg_game* g, const char* path)
{
    if (!g) return;
    snprintf(g->assets_root, sizeof g->assets_root, "%s", path ? path : "");
}

SG_API void sg_game_destroy(sg_game* g)
{
    if (!g) return;
    if (g->prog) game_collect_readbacks(g, true);
    destroy_modules(g);
    game_destroy_resources(g);
    game_program_free(g->ctx, g->prog);
    game_program_free(g->ctx, g->pending);
    sg_str_free(&g->diagnostics);
    free(g->project_text);
    free(g->diag_copy);
    free(g->queue);
    for (int i = 0; i < 64; i++) free(g->remote[i].net_words);
    free(g->sound_prev);
    sg_touch_free(g);
    free(g);
}

SG_API sg_result sg_game_reload(sg_game* g)
{
    if (!g) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_reload: game is NULL");
    sg_str_free(&g->diagnostics);
    sg_result r;
    program* prog = game_program_load(g, &g->diagnostics, &r);
    if (!prog) {
        set_diagnostics_error(g, r);
        return r;   /* the previous version keeps running */
    }
    sg_pipeline_cache_checkpoint(g->ctx, true);
    game_program_free(g->ctx, g->pending);
    g->pending = NULL;
    if (!g->prog) return adopt_fresh(g, prog);
    if (prog->layout_hash != g->prog->layout_hash) {
        g->pending = prog;
        return sg_fail(SG_ERROR_INCOMPATIBLE, "resource layout changed (buffers, sizes, formats, state or module config): "
                       "call sg_game_reset to switch to the new version");
    }
    /* same layouts: swap pipelines, keep every buffer, the state and the clock */
    sg_timeline_wait(g->ctx, sg_timeline_last_submitted(g->ctx));
    game_collect_readbacks(g, true);
    program* old = g->prog;
    g->prog = prog;
    game_program_free(g->ctx, old);
    st_texture_cache_clear(g->ctx, &g->textures, true);   /* data/image files may have changed */
    sg_log(g->ctx, SG_LOG_INFO, "reloaded \"%s\" (state kept) in %.0f ms", prog->proj->name, prog->compile_ms);
    return SG_OK;
}

SG_API sg_result sg_game_reset(sg_game* g)
{
    if (!g) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_reset: game is NULL");
    if (g->pending) {
        program* p = g->pending;
        g->pending = NULL;
        return adopt_fresh(g, p);
    }
    if (!g->prog) return sg_fail(SG_ERROR, "nothing loaded (fix the errors and call sg_game_reload)");
    game_collect_readbacks(g, true);
    reset_clock(g);
    for (int i = 0; i < ST_MAX_BUFFERS; i++) { g->buffers[i].needs_clear = true; g->buffers[i].front = 0; }
    for (uint32_t i = 0; i < g->module_count; i++) g->modules[i].reset_pending = true;
    return SG_OK;
}

SG_API int32_t sg_game_broken(sg_game* g) { return g && g->broken ? 1 : 0; }

void sg_game_set_broken(sg_game* g, const char* why)
{
    if (!g) return;
    g->broken = why != NULL;
    if (why) sg_str_appendf(&g->diagnostics, "error: components: %s\n", why);
}

SG_API const char* sg_game_diagnostics(sg_game* g)
{
    if (!g) return "";
    free(g->diag_copy);
    g->diag_copy = sg_strdup(g->diagnostics.data ? g->diagnostics.data : "");
    return g->diag_copy;
}

SG_API void sg_game_set_paused(sg_game* g, int32_t paused) { if (g) g->paused = paused != 0; }
void sg_game_set_load_progress(sg_game* g, uint32_t done, uint32_t total) { if (g) { g->load_done = (float)done; g->load_total = (float)total; } }
SG_API void sg_game_set_time_scale(sg_game* g, double scale) { if (g) g->time_scale = scale >= 0 && scale <= 8 ? scale : 1.0; }
/* (only while the first programs are still being made: whatever a game forgets, its scene comes when it has loaded) */
SG_API void sg_game_cover_scene(sg_game* g, int32_t on) { if (g) g->covered = on != 0; }
bool sg_game_covered(sg_game* g) { return g && g->covered && sg_game_loading(g, NULL, NULL); }

SG_API void sg_game_set_render_scale(sg_game* g, float scale) { if (g) g->render_scale = scale >= 0.25f && scale < 1 ? scale : scale > 0 && scale < 0.25f ? 0.25f : 0; }
float sg_game_render_scale(sg_game* g)
{
    static float said = -1;
    if (said < 0) { const char* e = getenv("SGPU_RENDER_SCALE"); said = e ? (float)atof(e) : 0; if (!(said > 0) || said > 1) said = 0; }
    return said > 0 ? said : g && g->render_scale > 0 ? g->render_scale : 1.0f;
}
SG_API void sg_game_set_playing(sg_game* g, int32_t playing) { if (g) g->playing = playing != 0; }

SG_API sg_result sg_game_step(sg_game* g, uint32_t ticks)
{
    if (!g) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_step: game is NULL");
    if (g->paused) g->step_ticks += ticks;
    else g->ticks_due += ticks;
    return SG_OK;
}

/* ------------------------------------------------------------------ scenes (sgpu.h) */

static const cJSON* project_scenes(const cJSON* project)
{
    const cJSON* sc = cJSON_GetObjectItemCaseSensitive(cJSON_GetObjectItemCaseSensitive(project, "sgpu"), "scenes");
    return cJSON_IsObject(sc) && sc->child ? sc : NULL;
}

uint32_t sg_project_scene_count(const cJSON* project)
{
    const cJSON* scenes = project_scenes(project);
    if (scenes) return (uint32_t)cJSON_GetArraySize(scenes);
    return sg_project_scene_entry(project, -1, NULL, NULL) ? 1 : 0;
}

const cJSON* sg_project_scene_entry(const cJSON* project, int index, int* out_index, const char** out_name)
{
    if (out_index) *out_index = 0;
    if (out_name) *out_name = "";
    const cJSON* scenes = project_scenes(project);
    const cJSON* start = cJSON_GetObjectItemCaseSensitive(cJSON_GetObjectItemCaseSensitive(project, "sgpu"), "scene");
    if (!scenes) {
        /* one unnamed scene: a file or an inline object */
        if (index > 0) return NULL;
        return (cJSON_IsString(start) && start->valuestring[0]) || cJSON_IsObject(start) ? start : NULL;
    }
    int at = 0;
    const cJSON* found = NULL;
    for (const cJSON* c = scenes->child; c; c = c->next, at++) {
        bool hit = index >= 0 ? at == index : (cJSON_IsString(start) && c->string && strcmp(c->string, start->valuestring) == 0);
        if (!hit) continue;
        found = c;
        break;
    }
    if (!found && index < 0) { found = scenes->child; at = 0; }   /* no (or an unknown) "scene": the first */
    if (!found || !((cJSON_IsString(found) && found->valuestring[0]) || cJSON_IsObject(found))) return NULL;
    if (out_index) *out_index = at;
    if (out_name) *out_name = found->string ? found->string : "";
    return found;
}

uint32_t sg_game_scene_index(sg_game* g)
{
    if (!g->scene_known && g->prog) {
        int at = 0;
        sg_project_scene_entry(g->prog->proj->json, -1, &at, NULL);
        g->scene_index = (uint32_t)at;
        g->scene_pending = -1;
        g->scene_known = true;
    }
    return g->scene_index;
}

SG_API int32_t sg_game_scene(sg_game* g) { return g ? (int32_t)sg_game_scene_index(g) : 0; }
SG_API uint32_t sg_game_scene_count(sg_game* g) { return g && g->prog ? sg_project_scene_count(g->prog->proj->json) : 0; }

SG_API const char* sg_game_scene_name(sg_game* g, uint32_t index)
{
    const char* name = "";
    if (g && g->prog) sg_project_scene_entry(g->prog->proj->json, (int)index, NULL, &name);
    return name;
}

SG_API sg_result sg_game_load_scene(sg_game* g, const char* name)
{
    if (!g || !name || !g->prog) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_load_scene: no game or no name");
    sg_game_scene_index(g);
    const cJSON* scenes = project_scenes(g->prog->proj->json);
    int at = 0, found = -1;
    for (const cJSON* c = scenes ? scenes->child : NULL; c && found < 0; c = c->next, at++) if (c->string && strcmp(c->string, name) == 0) found = at;
    if (found < 0 && name[0] >= '0' && name[0] <= '9') found = atoi(name);
    if (found < 0 || !sg_project_scene_entry(g->prog->proj->json, found, NULL, NULL))
        return sg_fail(SG_ERROR_INVALID_ARG, "no scene '%s' in project.json sgpu.scenes", name);
    g->scene_pending = found;
    return SG_OK;
}

/* the pending scene replaces the loaded one and the game starts over in it */
static void scene_switch(sg_game* g)
{
    int index = g->scene_pending;
    g->scene_pending = -1;
    const cJSON* project = g->prog->proj->json;
    const char* name = "";
    const cJSON* entry = sg_project_scene_entry(project, index, NULL, &name);
    if (!entry) { sg_log(g->ctx, SG_LOG_WARN, "scene %d asked for, but project.json sgpu.scenes has %u", index, sg_project_scene_count(project)); return; }
    char* text = NULL;
    char path[2048] = "";
    if (cJSON_IsString(entry)) {
        const char* rel = entry->valuestring;
        bool abs = rel[0] == '/' || rel[0] == '\\' || (rel[0] && rel[1] == ':');
        if (abs) snprintf(path, sizeof path, "%s", rel); else snprintf(path, sizeof path, "%s/%s", g->prog->proj->dir, rel);
        text = sg_read_file(path, NULL);
        if (!text) { sg_log(g->ctx, SG_LOG_ERROR, "scene '%s': can't read %s", name, path); return; }
    } else text = cJSON_PrintUnformatted(entry);
    const double t0 = sg_time_seconds();
    sg_result r = text ? sg_game_set_scene_json(g, text) : SG_ERROR;
    free(text);
    if (r) { sg_log(g->ctx, SG_LOG_ERROR, "scene '%s' didn't load: %s", name, sg_last_error()); return; }
    g->scene_index = (uint32_t)index;
    sg_game_reset(g);
    sg_log(g->ctx, SG_LOG_INFO, "scene %d '%s' loaded in %.0f ms", index, name, (sg_time_seconds() - t0) * 1000.0);
}

SG_API sg_result sg_game_update(sg_game* g, double dt)
{
    if (!g) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_update: game is NULL");
    if (g->suspended) return SG_OK;   /* the clock holds while the app is in the background */
    if (g->prog) { sg_game_scene_index(g); if (g->scene_pending >= 0) scene_switch(g); }
    if (!(dt >= 0)) dt = 0;          /* also catches NaN */
    if (dt > 0.25) dt = 0.25;
    dt *= g->time_scale;
    if (g->prog) game_collect_readbacks(g, false);
    if (!g->paused && g->prog) {
        g->time += dt;
        g->frame_dt += dt;
        double step = 1.0 / g->prog->proj->tick_rate;
        g->tick_acc += dt;
        uint32_t limit = g->prog->proj->tick_catchup;
        uint32_t before = g->ticks_due;
        while (g->tick_acc >= step) {
            g->tick_acc -= step;
            if (g->ticks_due < limit) g->ticks_due++;
        }
        /* bounded catch-up: never carry more than one tick of backlog past the limit */
        if (g->ticks_due >= limit && g->tick_acc > step) g->tick_acc = 0;
        /* backlog guard ("sgpu.tickBacklog", default 4): a frame that fell more than that many ticks behind runs one tick
           and drops the rest. Catching up runs those ticks in the next frame, which makes it slower still: one slow frame
           would otherwise spiral into tickCatchup ticks every frame and a frame rate that never recovers. Networked games
           keep every tick (their peers count them); ticks queued by sg_game_step are never dropped. */
        uint32_t backlog = g->prog->proj->tick_backlog;
        if (backlog && g->net_role == 0 && g->ticks_due - before > backlog) {
            if (!g->ticks_dropped)
                sg_log(g->ctx, SG_LOG_INFO, "frame %llu fell %u ticks behind: ran one, dropped the rest (sgpu.tickBacklog %u)",
                       (unsigned long long)g->frame, g->ticks_due - before, backlog);
            g->ticks_dropped += g->ticks_due - before - 1;
            {   /* (a game that always does is played in slow motion, and nobody is told: once a minute, how many) */
                static uint64_t told;
                static double when;
                const double now = sg_time_seconds();
                if (!when) when = now;
                if (now - when >= 60.0) {
                    if (g->ticks_dropped > told) sg_log(g->ctx, SG_LOG_INFO, "%llu ticks were dropped in the last %.0f s: the pictures come too slowly, so the game runs slower than it should", (unsigned long long)(g->ticks_dropped - told), now - when);
                    told = g->ticks_dropped;
                    when = now;
                }
            }
            g->ticks_due = before + 1;
            g->tick_acc = 0;
        }
    }
    for (uint32_t i = 0; i < g->module_count; i++)
        if (g->modules[i].state && g->modules[i].m->update) g->modules[i].m->update(g, g->modules[i].state, dt);
    return SG_OK;
}

/* The app goes to the background / comes back (sgpu.h). Suspend: keys released, every module told (audio stops its
   device, acoustics its GPU work), the GPU drained (the host may destroy its surface next), the pipeline cache written
   (a phone ends a background app without a word). Resume: modules start again; the first update's dt is the host's,
   clamped to 0.25 s as always, so no burst of ticks catches up the time spent away. */
SG_API sg_result sg_game_set_suspended(sg_game* g, int32_t suspended)
{
    if (!g) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_set_suspended: game is NULL");
    bool on = suspended != 0;
    if (on == g->suspended) return SG_OK;
    if (on) {
        sg_input_focus_lost(g);
        g->suspended = true;
        sg_timeline_wait(g->ctx, sg_timeline_last_submitted(g->ctx));
        for (uint32_t i = 0; i < g->module_count; i++)
            if (g->modules[i].state && g->modules[i].m->suspend) g->modules[i].m->suspend(g, g->modules[i].state, 1);
        sg_timeline_wait(g->ctx, sg_timeline_last_submitted(g->ctx));
        vkQueueWaitIdle(g->ctx->queue);
        sg_pipeline_cache_save_now(g->ctx);
        g->tick_acc = 0;
        sg_log(g->ctx, SG_LOG_INFO, "suspended at frame %llu", (unsigned long long)g->frame);
    } else {
        for (uint32_t i = 0; i < g->module_count; i++)
            if (g->modules[i].state && g->modules[i].m->suspend) g->modules[i].m->suspend(g, g->modules[i].state, 0);
        g->suspended = false;
        g->tick_acc = 0;
        sg_log(g->ctx, SG_LOG_INFO, "resumed at frame %llu", (unsigned long long)g->frame);
    }
    return SG_OK;
}

SG_API int32_t sg_game_suspended(sg_game* g) { return g && g->suspended ? 1 : 0; }

SG_API sg_result sg_game_render(sg_game* g, sg_view* view)
{
    if (!g || !view) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_render: bad arguments");
    return game_render(g, view);
}

SG_API sg_result sg_game_simulate(sg_game* g, sg_view* view)
{
    if (!g || !view) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_simulate: bad arguments");
    g->no_draw = true;
    sg_result r = game_render(g, view);
    g->no_draw = false;
    return r;
}

int sg_game_draws(sg_game* g) { return g && !g->no_draw; }

SG_API sg_result sg_game_get_stats(sg_game* g, sg_game_stats* out)
{
    if (!g || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_get_stats: bad arguments");
    sg_game_stats s = { 0 };
    s.size = sizeof s;
    s.frame = g->frame;
    s.tick = g->tick;
    s.time = g->time;
    s.gpu_ms = g->gpu_ms;
    s.body_count = g->body_count;
    s.player_count = g->player_count ? g->player_count : 1;
    s.net_role = g->net_role;
    s.net_rtt_ms = g->rtt_ms;
    s.sound_frames = g->sound_frames;
    uint32_t caller = out->size;
    uint32_t n = sg_abi_out_bytes(out, sizeof s, "sg_game_get_stats");
    if (!n) return SG_ERROR_INVALID_ARG;
    memcpy(out, &s, n);
    out->size = caller;   /* the caller's struct size stays as it was */
    return SG_OK;
}

/* ------------------------------------------------------------------ input */

static void key_event(sg_game* g, uint32_t code, bool down)
{
    code &= 255;
    if (down && !g->held[code]) {
        g->pressed_frame[code] = 1;
        g->pressed_tick[code] = 1;
        g->toggled[code] ^= 1;
    }
    g->held[code] = down ? 1 : 0;
}

/* (a web page that has the keyboard takes the keys: src/web) */
SG_API void sg_input_key(sg_game* g, uint32_t key_code, int32_t down) { if (g && !sg_web_key(g, key_code, down)) key_event(g, key_code, down != 0); }

SG_API void sg_input_mouse_move(sg_game* g, float x, float y)
{
    if (!g) return;
    g->mouse_x = x;
    g->mouse_y = y;
    g->mouse_seen = true;
}

SG_API void sg_input_mouse_wheel(sg_game* g, float notches) { if (g) g->wheel += notches; }

SG_API void sg_input_mouse_button(sg_game* g, int32_t button, int32_t down)
{
    if (!g || button < 0 || button > 2) return;
    static const uint32_t codes[3] = { 1, 2, 4 };
    key_event(g, codes[button], down != 0);
    if (button == 0) g->mouse_down = down != 0;
}

SG_API void sg_input_mouse_delta(sg_game* g, float dx, float dy)
{
    if (!g) return;
    g->delta_frame[0] += dx; g->delta_frame[1] += dy;
    g->delta_tick[0] += dx;  g->delta_tick[1] += dy;
    if (g->pointer_lock) { g->drag_dx += dx; g->drag_dy += dy; }
}

SG_API void sg_input_set_pointer_lock(sg_game* g, int32_t locked)
{
    if (!g) return;
    bool l = locked != 0;
    if (l == g->pointer_lock) return;
    g->pointer_lock = l;
    g->mouse_was_down = false;
    g->drag_dx = g->drag_dy = 0;
    if (!l) { key_event(g, 1, false); key_event(g, 2, false); key_event(g, 4, false); g->mouse_down = false; }
}

SG_API void sg_input_set_soft_cursor(sg_game* g, int32_t on) { if (g) g->soft_cursor = on != 0; }

SG_API void sg_input_focus_lost(sg_game* g)
{
    if (!g) return;
    /* (239 and up no keyboard has: by them the program says how something stands, src/player/signals.h. That is as true in another window; let go for
       one picture alone, a game would take it for a change, and F10's page closed by itself at once) */
    for (int i = 0; i < SG_KEY_SAID; i++) g->held[i] = 0;
    g->mouse_down = false;
    sg_touch_cancel_all(g);
    sg_web_focus_lost(g);
}

/* ------------------------------------------------------------------ events */

SG_API sg_result sg_game_poll_events(sg_game* g, sg_event* out, uint32_t max, uint32_t* count)
{
    if (!g || !count || (max && !out)) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_poll_events: bad arguments");
    if (g->prog) game_collect_readbacks(g, false);
    uint32_t n = g->queue_count < max ? g->queue_count : max;
    if (n) memcpy(out, g->queue, n * sizeof *out);
    memmove(g->queue, g->queue + n, (g->queue_count - n) * sizeof *g->queue);
    g->queue_count -= n;
    *count = n;
    return SG_OK;
}

/* ------------------------------------------------------------------ module-provided API */

static sg_result not_implemented(const char* what) { return sg_fail(SG_ERROR, "%s: not implemented yet", what); }

SG_API sg_result sg_net_host(sg_game* g, uint16_t port)
{
    return game_hooks()->net_host ? game_hooks()->net_host(g, port) : not_implemented("sg_net_host");
}
SG_API sg_result sg_net_join(sg_game* g, const char* address, uint16_t port)
{
    return game_hooks()->net_join ? game_hooks()->net_join(g, address, port) : not_implemented("sg_net_join");
}
SG_API void sg_net_leave(sg_game* g) { if (game_hooks()->net_leave) game_hooks()->net_leave(g); }
SG_API void sg_game_set_editor_camera(sg_game* g, const float* view16, const float* proj16)
{
    if (game_hooks()->set_editor_camera) game_hooks()->set_editor_camera(g, view16, proj16);
}
SG_API sg_result sg_game_pick(sg_game* g, sg_view* view, uint32_t x, uint32_t y, uint32_t* entity_id)
{
    if (entity_id) *entity_id = 0;
    return game_hooks()->pick ? game_hooks()->pick(g, view, x, y, entity_id) : not_implemented("sg_game_pick");
}
SG_API sg_result sg_game_set_scene_json(sg_game* g, const char* json)
{
    return game_hooks()->set_scene_json ? game_hooks()->set_scene_json(g, json) : not_implemented("sg_game_set_scene_json");
}
SG_API sg_result sg_game_get_scene_json(sg_game* g, char** out_json)
{
    if (out_json) *out_json = NULL;
    return game_hooks()->get_scene_json ? game_hooks()->get_scene_json(g, out_json) : not_implemented("sg_game_get_scene_json");
}

/* ------------------------------------------------------------------ module accessors */

sg_context*  sg_game_context(sg_game* g) { return g->ctx; }
const cJSON* sg_game_project(sg_game* g) { return g->prog ? g->prog->proj->json : NULL; }
const char*  sg_game_project_dir(sg_game* g) { return g->prog ? g->prog->proj->dir : ""; }
const char*  sg_game_assets_root(sg_game* g) { return g->assets_root; }
sg_buffer*   sg_game_state_buffer(sg_game* g) { return &g->state; }
sg_buffer*   sg_game_events_buffer(sg_game* g) { return &g->events; }
uint64_t     sg_game_tick_index(sg_game* g) { return g->tick; }
double       sg_game_tick_delta(sg_game* g) { return g->prog ? 1.0 / g->prog->proj->tick_rate : 1.0 / 60.0; }
uint32_t     sg_game_max_players(sg_game* g) { return g->players_n ? g->players_n : 1; }
void         sg_game_push_event(sg_game* g, const sg_event* ev) { if (g && ev) game_push_event(g, ev); }
void         sg_game_set_body_count(sg_game* g, uint32_t bodies) { g->body_count = bodies; }
void sg_game_rewind(sg_game* g, uint64_t tick)
{
    if (!g) return;
    if (tick > g->tick) {   /* a jump forward (a client loading a correction from the host's present): nothing re-runs */
        if (g->rewinding && tick < g->rewind_from) g->tick = tick;
        else { g->tick = tick; g->rewinding = false; }
        return;
    }
    if (!g->rewinding) g->rewind_from = g->tick;
    g->rewinding = true;
    g->tick = tick;
}
/* rollback: the game goes on from `tick`, which may lie far back (a client whose own clock was ahead of the host's when it joined):
   nothing re-runs up to where it was */
void sg_game_jump(sg_game* g, uint64_t tick)
{
    if (!g) return;
    g->tick = tick;
    g->rewind_from = tick;
    g->rewinding = false;
}
/* rollback: re-simulate the ticks from the game's tick up to `until` (the state of the game's tick is in place already),
   at most `limit` of them this frame (0 = all); the rest continue in later frames */
void sg_game_resimulate(sg_game* g, uint64_t until, uint32_t limit)
{
    if (!g) return;
    if (until > g->tick) { g->rewind_from = until; g->rewinding = true; }
    g->resim_limit = limit;
}
/* paused games run the ticks sg_game_step asked for */
uint32_t  sg_game_ticks_due(sg_game* g) { return g ? g->ticks_due + (g->paused ? g->step_ticks : 0) : 0; }
void      sg_game_set_ticks_due(sg_game* g, uint32_t ticks)
{
    if (!g) return;
    if (g->paused) { g->step_ticks = ticks; g->ticks_due = 0; }
    else g->ticks_due = ticks;
}
int       sg_game_resimulating(sg_game* g) { return g && g->resimulating ? 1 : 0; }
SG_API int32_t sg_game_is_resimulating(sg_game* g) { return sg_game_resimulating(g); }
sg_image* sg_game_keyboard_image(sg_game* g, int variant) { return g && variant >= 0 && variant < 3 ? &g->keyboard[variant] : NULL; }
sg_image* sg_game_players_image(sg_game* g, int variant) { return g && variant >= 0 && variant < 3 ? &g->players[variant] : NULL; }

SG_API sg_result sg_game_file_changed(sg_game* g, const char* path)
{
    if (!g) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_file_changed: null game");
    char full[2048];
    if (path && path[0]) {
        /* as the game opens it: an absolute path, else under the project folder */
        bool abs = path[0] == '/' || path[0] == '\\' || (path[0] && path[1] == ':');
        if (abs) snprintf(full, sizeof full, "%s", path);
        else snprintf(full, sizeof full, "%s/%s", sg_game_project_dir(g), path);
        for (char* p = full; *p; p++) if (*p == '\\') *p = '/';
    }
    for (uint32_t i = 0; i < g->module_count; i++)
        if (g->modules[i].state && g->modules[i].m->file_changed) g->modules[i].m->file_changed(g, g->modules[i].state, path && path[0] ? full : NULL);
    return SG_OK;
}

void* sg_game_module_state(sg_game* g, const char* name)
{
    for (uint32_t i = 0; i < g->module_count; i++)
        if (g->modules[i].m->name && name && strcmp(g->modules[i].m->name, name) == 0) return g->modules[i].state;
    return NULL;
}

sg_image* sg_game_buffer_image(sg_game* g, int index)
{
    if (index < 0 || index >= ST_MAX_BUFFERS || !g->buffers[index].exists) return NULL;
    return &g->buffers[index].img[g->buffers[index].front];
}

void sg_game_set_player_net_input(sg_game* g, uint32_t slot, uint32_t flags, const uint32_t* words, uint32_t n)
{
    if (!g || slot >= 64) return;
    remote_input* r = &g->remote[slot];
    if (n > 376) n = 376;   /* the input row's texels 68..255, two words a texel (rollback adds rows beyond) */
    if (n > r->net_count) {
        uint32_t* w = realloc(r->net_words, n * sizeof *w);
        if (!w) return;
        r->net_words = w;
    }
    if (n && words) memcpy(r->net_words, words, n * sizeof *words);
    else if (n) memset(r->net_words, 0, n * sizeof *words);
    r->net_count = n;
    r->net_flags = flags;
}

void sg_game_net_player_event(sg_game* g, uint32_t slot, uint32_t event_bits)
{
    if (g && slot < 64) g->remote[slot].net_events |= event_bits;
}

void sg_game_set_player_input(sg_game* g, uint32_t slot, const uint8_t* keys768, const float mouse[4],
                              const float delta[2], uint32_t buttons, int32_t connected)
{
    if (!g || slot >= 64) return;
    remote_input* r = &g->remote[slot];
    if (keys768)
        for (int k = 0; k < 256; k++) {
            r->held[k] = keys768[k] ? 1 : 0;
            if (keys768[256 + k]) r->pressed_frame[k] = r->pressed_tick[k] = 1;
            r->toggled[k] = keys768[512 + k] ? 1 : 0;
        }
    if (mouse) memcpy(r->mouse, mouse, sizeof r->mouse);
    if (delta) {
        r->delta_frame[0] += delta[0]; r->delta_frame[1] += delta[1];
        r->delta_tick[0] += delta[0];  r->delta_tick[1] += delta[1];
    }
    r->buttons = buttons;
    r->connected = connected != 0;
    if (!r->connected) memset(r, 0, sizeof *r);
}

void sg_game_set_net_status(sg_game* g, int32_t role, uint32_t player_count, uint32_t local_slot, uint32_t rtt_ms)
{
    if (!g) return;
    g->net_role = role;
    g->player_count = player_count;
    g->player_slot = local_slot;
    g->rtt_ms = rtt_ms;
}

void sg_game_get_local_input(sg_game* g, uint8_t* keys768, float mouse[4], float delta[2], uint32_t* buttons)
{
    if (!g) return;
    if (keys768)
        for (int k = 0; k < 256; k++) {
            keys768[k] = g->held[k] ? 1 : 0;
            keys768[256 + k] = g->pressed_frame[k] ? 1 : 0;
            keys768[512 + k] = g->toggled[k] ? 1 : 0;
        }
    if (mouse) memcpy(mouse, g->mouse, 4 * sizeof(float));
    if (delta) { delta[0] = g->delta_frame[0]; delta[1] = g->delta_frame[1]; }
    if (buttons) *buttons = (g->held[1] ? 1u : 0u) | (g->held[2] ? 2u : 0u) | (g->held[4] ? 4u : 0u);
}

void sg_game_render_size(sg_game* g, uint32_t* w, uint32_t* h) { *w = g->render_w; *h = g->render_h; }
int  sg_game_is_editing(sg_game* g) { return (g->flags & SG_GAME_EDITOR) && !g->playing; }
float sg_game_tick_alpha(sg_game* g)
{
    if (!g || !g->prog || g->prog->proj->tick_rate <= 0) return 1.0f;
    double a = g->tick_acc * g->prog->proj->tick_rate;
    return a < 0 ? 0.0f : a > 1 ? 1.0f : (float)a;
}

SG_API void sg_net_set_name(sg_game* g, const char* name) { if (g) snprintf(g->net_name, sizeof g->net_name, "%s", name ? name : ""); }
const char* sg_game_net_name(sg_game* g) { return g ? g->net_name : ""; }

const struct st_project* sg_game_st_project(sg_game* g) { return g && g->prog ? g->prog->proj : NULL; }

uint32_t sg_game_local_slot(sg_game* g) { return g ? g->player_slot : 0; }
int32_t  sg_game_net_role(sg_game* g) { return g ? g->net_role : 0; }

/* Module state set after the game was made (sg_game_set_components_dir gives an editor scene game its components). */
void sg_game_set_module_state(sg_game* g, const char* name, void* state)
{
    for (uint32_t i = 0; i < g->module_count; i++)
        if (g->modules[i].m->name && name && strcmp(g->modules[i].m->name, name) == 0) { g->modules[i].state = state; g->modules[i].reset_pending = false; }
}
