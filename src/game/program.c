/* program.c — a loaded project compiled into pipelines (parallel: one thread per pass for glslang and the driver). */
#include "game/game_internal.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

#include "sg_engine_shaders.h"

/* ------------------------------------------------------------------ modules registry */

static const sg_module* g_modules[SG_MAX_MODULES];
static uint32_t g_module_count;
static sg_api_hooks g_hooks;

void sg_module_register(const sg_module* m)
{
    if (!m || g_module_count >= SG_MAX_MODULES) return;
    for (uint32_t i = 0; i < g_module_count; i++) if (g_modules[i] == m) return;
    /* keep sorted by order */
    uint32_t at = g_module_count;
    while (at > 0 && g_modules[at - 1]->order > m->order) { g_modules[at] = g_modules[at - 1]; at--; }
    g_modules[at] = m;
    g_module_count++;
}

uint32_t sg_module_list(const sg_module** out, uint32_t max)
{
    uint32_t n = g_module_count < max ? g_module_count : max;
    for (uint32_t i = 0; i < n; i++) out[i] = g_modules[i];
    return n;
}

const sg_module* sg_module_find(const char* name)
{
    for (uint32_t i = 0; name && i < g_module_count; i++)
        if (g_modules[i]->name && strcmp(g_modules[i]->name, name) == 0) return g_modules[i];
    return NULL;
}

void sg_api_hooks_register(const sg_api_hooks* h)
{
    if (!h) return;
    if (h->net_host) g_hooks.net_host = h->net_host;
    if (h->net_join) g_hooks.net_join = h->net_join;
    if (h->net_leave) g_hooks.net_leave = h->net_leave;
    if (h->set_editor_camera) g_hooks.set_editor_camera = h->set_editor_camera;
    if (h->pick) g_hooks.pick = h->pick;
    if (h->set_scene_json) g_hooks.set_scene_json = h->set_scene_json;
    if (h->get_scene_json) g_hooks.get_scene_json = h->get_scene_json;
}

const sg_api_hooks* game_hooks(void);
const sg_api_hooks* game_hooks(void) { return &g_hooks; }

/* All modules' GLSL for a project (malloc'd, may be empty). */
char* game_module_glsl(const cJSON* project)
{
    return game_module_glsl_ex(project, NULL);
}

/* project_dir NULL: only the modules' glsl() text (module-internal programs); else also glsl_dir() (project passes) */
char* game_module_glsl_ex(const cJSON* project, const char* project_dir)
{
    sg_str s = { 0 };
    for (uint32_t i = 0; i < g_module_count; i++) {
        if (!g_modules[i]->glsl) continue;
        char* text = g_modules[i]->glsl(project);
        if (text && text[0]) {
            sg_str_appendf(&s, "// ---- module %s\n", g_modules[i]->name ? g_modules[i]->name : "?");
            sg_str_append(&s, text);
            if (s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
        }
        free(text);
    }
    for (uint32_t i = 0; project_dir && i < g_module_count; i++) {
        if (!g_modules[i]->glsl_dir) continue;
        char* text = g_modules[i]->glsl_dir(project, project_dir);
        if (text && text[0]) {
            sg_str_appendf(&s, "// ---- module %s (project files)\n", g_modules[i]->name ? g_modules[i]->name : "?");
            sg_str_append(&s, text);
            if (s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
        }
        free(text);
    }
    return sg_str_take(&s);
}

/* iChannel4..7 (only in projects that use them) take the first four binding numbers the project leaves free below 32:
   on NVIDIA, push descriptor bindings at 32 or more read back empty. A project with physics, the scene and modules
   uses all 32, so it can't have them. */
static bool uses_wide_channels(const cJSON* project)
{
    const cJSON* rps = cJSON_GetObjectItemCaseSensitive(project, "renderpass");
    const cJSON* rp;
    cJSON_ArrayForEach(rp, rps) {
        const cJSON* ins = cJSON_GetObjectItemCaseSensitive(rp, "inputs");
        const cJSON* in;
        cJSON_ArrayForEach(in, ins) {
            const cJSON* c = cJSON_GetObjectItemCaseSensitive(in, "channel");
            if (cJSON_IsNumber(c) && c->valuedouble >= 4) return true;
        }
    }
    return false;
}

static uint32_t base_layout(const cJSON* project, sg_binding_layout* out, uint32_t max);
static bool free_slots(const sg_binding_layout* b, uint32_t n, uint32_t slots[4])
{
    uint32_t k = 0;
    for (uint32_t s = 0; s < 32 && k < 4; s++) {
        bool used = false;
        for (uint32_t i = 0; i < n; i++) if (b[i].binding == s) used = true;
        if (!used) slots[k++] = s;
    }
    return k == 4;
}

/* where iChannel4..7 bind in this project (false: it has none, or no room for them) */
bool game_wide_bindings(const cJSON* project, uint32_t slots[4]);
bool game_wide_bindings(const cJSON* project, uint32_t slots[4])
{
    if (!uses_wide_channels(project)) return false;
    sg_binding_layout tmp[SG_BINDING_MAX];
    return free_slots(tmp, base_layout(project, tmp, SG_BINDING_MAX), slots);
}

/* The binding table every pass pipeline gets (see shaders/include/sgpu.glsl). */
uint32_t game_binding_layout(const cJSON* project, sg_binding_layout* out, uint32_t max);
uint32_t game_binding_layout(const cJSON* project, sg_binding_layout* out, uint32_t max)
{
    uint32_t n = base_layout(project, out, max);
    uint32_t slots[4];
    if (uses_wide_channels(project) && free_slots(out, n, slots))
        for (uint32_t c = 0; c < 4 && n < max; c++) out[n++] = (sg_binding_layout){ slots[c], SG_BIND_SAMPLED_IMAGE };
    return n;
}

static uint32_t base_layout(const cJSON* project, sg_binding_layout* out, uint32_t max)
{
    uint32_t n = 0;
    out[n++] = (sg_binding_layout){ SG_BINDING_UNIFORMS, SG_BIND_UNIFORM_BUFFER };
    for (uint32_t c = 0; c < 4; c++) out[n++] = (sg_binding_layout){ SG_BINDING_CHANNEL0 + c, SG_BIND_SAMPLED_IMAGE };
    out[n++] = (sg_binding_layout){ SG_BINDING_STATE, SG_BIND_STORAGE_BUFFER };
    out[n++] = (sg_binding_layout){ SG_BINDING_EVENTS, SG_BIND_STORAGE_BUFFER };
    out[n++] = (sg_binding_layout){ SG_BINDING_KEYBOARD, SG_BIND_SAMPLED_IMAGE };
    out[n++] = (sg_binding_layout){ SG_BINDING_PLAYERS, SG_BIND_SAMPLED_IMAGE };
    for (uint32_t i = 0; i < g_module_count && n < max; i++) {
        if (!g_modules[i]->layout) continue;
        sg_binding_layout tmp[SG_BINDING_MAX];
        uint32_t k = g_modules[i]->layout(project, tmp, SG_BINDING_MAX);
        for (uint32_t j = 0; j < k && n < max; j++) {
            bool dup = false;
            for (uint32_t q = 0; q < n; q++) if (out[q].binding == tmp[j].binding) dup = true;
            if (!dup && tmp[j].binding < SG_BINDING_MAX) out[n++] = tmp[j];
        }
    }
    return n;
}

/* ------------------------------------------------------------------ compiling */

typedef struct compile_job {
    sg_context*          ctx;          /* NULL: compile only (no pipeline) */
    const char*          tool_dir;
    const char*          cache_dir;
    const st_pass*       pass;
    char*                source;
    char                 name[ST_PATH];
    VkFormat             color_format;
    const sg_binding_layout* bindings;
    uint32_t             binding_count;
    sg_pipeline          pipe;
    sg_result            result;
    char*                raw_diag;
    char                 error[1024];
} compile_job;

static DWORD WINAPI compile_thread(void* arg)
{
    compile_job* j = arg;
    sg_spirv spv = { 0 };
    j->result = sg_compile_glsl_ex(j->tool_dir, j->cache_dir, j->source, st_pass_stage(j->pass), j->name, &spv, &j->raw_diag);
    if (j->result != SG_OK) {
        snprintf(j->error, sizeof j->error, "%s", sg_last_error());
        return 0;
    }
    if (j->ctx) {
        sg_pipeline_dump_label(j->name, j->pass->kind == ST_PASS_COMPUTE ? "pass-compute" : "pass-image");
        if (j->pass->kind == ST_PASS_COMPUTE) {
            j->result = sg_compute_pipeline_create(j->ctx, &spv, "main", j->bindings, j->binding_count, 0, &j->pipe);
        } else {
            sg_spirv vs = { (uint32_t*)sg_spv_fullscreen_vert, sizeof sg_spv_fullscreen_vert };
            sg_graphics_desc d = {
                .vs = &vs, .fs = &spv, .bindings = j->bindings, .binding_count = j->binding_count,
                .color_formats = { j->color_format }, .color_count = 1,
                .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
            };
            j->result = sg_graphics_pipeline_create(j->ctx, &d, &j->pipe);
        }
        if (j->result != SG_OK) snprintf(j->error, sizeof j->error, "%s: %s", j->name, sg_last_error());
    }
    sg_spirv_free(&spv);
    return 0;
}

/* Compiles every pass of p (in parallel). ctx NULL = SPIR-V only. Appends diagnostics. */
sg_result game_compile_passes(sg_context* ctx, const char* tool_dir, const char* cache_dir, const st_project* p,
                              const char* module_glsl, const sg_binding_layout* bindings, uint32_t binding_count,
                              sg_pipeline* out_pipes, sg_str* diag);
sg_result game_compile_passes(sg_context* ctx, const char* tool_dir, const char* cache_dir, const st_project* p,
                              const char* module_glsl, const sg_binding_layout* bindings, uint32_t binding_count,
                              sg_pipeline* out_pipes, sg_str* diag)
{
    compile_job* jobs = calloc(p->pass_count, sizeof *jobs);
    HANDLE threads[ST_MAX_PASSES];
    for (uint32_t i = 0; i < p->pass_count; i++) {
        compile_job* j = &jobs[i];
        const st_pass* pass = &p->passes[i];
        j->ctx = ctx;
        j->tool_dir = tool_dir;
        j->cache_dir = cache_dir;
        j->pass = pass;
        j->source = st_pass_source(p, pass, module_glsl);
        snprintf(j->name, sizeof j->name, "%s", pass->file);
        j->color_format = pass->kind == ST_PASS_IMAGE ? SG_IMAGE_FORMAT : pass->format;
        j->bindings = bindings;
        j->binding_count = binding_count;
        threads[i] = CreateThread(NULL, 4u << 20, compile_thread, j, 0, NULL);
        if (!threads[i]) compile_thread(j);
    }
    for (uint32_t i = 0; i < p->pass_count; i++) {
        if (!threads[i]) continue;
        const char* stall = sg_stall_in("programs are being built", SG_STALL_LONG);
        WaitForSingleObject(threads[i], INFINITE);
        sg_stall_out(stall);
        CloseHandle(threads[i]);
    }
    sg_result result = SG_OK;
    for (uint32_t i = 0; i < p->pass_count; i++) {
        compile_job* j = &jobs[i];
        if (j->raw_diag) st_format_diagnostics(j->raw_diag, diag);
        if (j->result != SG_OK) {
            if (!j->raw_diag || !j->raw_diag[0]) sg_str_appendf(diag, "%s:0: error: %s\n", j->name, j->error[0] ? j->error : "compile failed");
            if (result == SG_OK || j->result == SG_ERROR_COMPILE) result = j->result;
        }
        if (out_pipes) out_pipes[i] = j->pipe;
        else if (j->pipe.pipeline) sg_pipeline_destroy(ctx, &j->pipe);
        free(j->raw_diag);
        free(j->source);
    }
    if (result != SG_OK && out_pipes)
        for (uint32_t i = 0; i < p->pass_count; i++) if (out_pipes[i].layout) sg_pipeline_destroy(ctx, &out_pipes[i]);
    free(jobs);
    return result;
}

void game_default_cache_dir(const st_project* p, char* out, size_t cap);
void game_default_cache_dir(const st_project* p, char* out, size_t cap)
{
    sg_path_join(out, cap, p->dir, ".sgpu/cache");
}

program* game_program_load(sg_game* g, sg_str* diag, sg_result* out_result)
{
    double t0 = sg_time_seconds();
    program* prog = calloc(1, sizeof *prog);
    sg_result r = g->project_text ? st_project_load_text(g->project_text, g->project_path, g->assets_root, &prog->proj, diag)
                                  : st_project_load(g->project_path, g->assets_root, &prog->proj, diag);
    if (r != SG_OK) {
        *out_result = r;
        free(prog);
        return NULL;
    }
    st_project* p = prog->proj;
    if (g->ctx->cache_dir[0]) snprintf(g->cache_dir, sizeof g->cache_dir, "%s", g->ctx->cache_dir);
    else game_default_cache_dir(p, g->cache_dir, sizeof g->cache_dir);

    char* module_glsl = game_module_glsl_ex(p->json, p->dir);
    if (p->wide_channels && !game_wide_bindings(p->json, p->wide_binding)) {
        sg_str_append(diag, "project.json:0: error: iChannel4..7 need four free bindings, and this project modules use them all\n");
    }
    prog->binding_count = game_binding_layout(p->json, prog->bindings, SG_BINDING_MAX);
    sg_pipeline pipes[ST_MAX_PASSES];
    memset(pipes, 0, sizeof pipes);
    r = game_compile_passes(g->ctx, g->ctx->tool_dir, g->cache_dir, p, module_glsl, prog->bindings, prog->binding_count, pipes, diag);
    free(module_glsl);
    if (r != SG_OK) {
        *out_result = r;
        st_project_free(p);
        free(prog);
        return NULL;
    }
    for (uint32_t i = 0; i < p->pass_count; i++) { prog->passes[i].pipe = pipes[i]; prog->passes[i].ready = true; }
    prog->layout_hash = st_layout_hash(p);
    prog->compile_ms = (sg_time_seconds() - t0) * 1000.0;
    *out_result = SG_OK;
    return prog;
}

void game_program_free(sg_context* ctx, program* p)
{
    if (!p) return;
    if (p->proj)
        for (uint32_t i = 0; i < p->proj->pass_count; i++) sg_pipeline_destroy(ctx, &p->passes[i].pipe);
    st_project_free(p->proj);
    free(p);
}

/* ------------------------------------------------------------------ sg_compile_project */

SG_API sg_result sg_compile_project(const char* project_path, const char* tool_dir, char** out_diagnostics)
{
    if (out_diagnostics) *out_diagnostics = NULL;
    sg_str diag = { 0 };
    st_project* p = NULL;
    sg_result r = st_project_load(project_path, NULL, &p, &diag);
    if (r == SG_OK) {
        char cache[ST_PATH];
        game_default_cache_dir(p, cache, sizeof cache);
        sg_binding_layout bindings[SG_BINDING_MAX];
        if (p->wide_channels) game_wide_bindings(p->json, p->wide_binding);
        uint32_t n = game_binding_layout(p->json, bindings, SG_BINDING_MAX);
        /* Compile component sources first: ordinary passes can read their generated accessors. Cold GPU#
           projects have no such declarations until the components precompile callback has run. */
        for (uint32_t i = 0; i < g_module_count && r == SG_OK; i++) {
            if (!g_modules[i]->precompile) continue;
            char* md = NULL;
            r = g_modules[i]->precompile(p->json, p->dir, tool_dir, cache, &md);
            if (md) { sg_str_append(&diag, md); free(md); }
        }
        if (r == SG_OK) {
            char* module_glsl = game_module_glsl_ex(p->json, p->dir);
            r = game_compile_passes(NULL, tool_dir, cache, p, module_glsl, bindings, n, NULL, &diag);
            free(module_glsl);
        }
        st_project_free(p);
    }
    if (out_diagnostics) *out_diagnostics = sg_str_take(&diag);
    else sg_str_free(&diag);
    if (r != SG_OK && !sg_last_error()[0]) sg_fail(r, "compile failed");
    return r;
}
