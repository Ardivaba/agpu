/* project.c — Shadertoy JSON (+ "sgpu" extensions) → st_project, and per-pass GLSL assembly. */
#include "shadertoy/project.h"

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sg_engine_shaders.h"

/* ------------------------------------------------------------------ JSON helpers */

/* String value of a member: strings as they are, numbers and booleans as text (Shadertoy ids can be numbers). */
static bool jstr(const cJSON* o, const char* name, char* out, size_t cap)
{
    out[0] = 0;
    const cJSON* v = o ? cJSON_GetObjectItemCaseSensitive(o, name) : NULL;
    if (!v) return false;
    if (cJSON_IsString(v) && v->valuestring) { snprintf(out, cap, "%s", v->valuestring); return true; }
    if (cJSON_IsNumber(v)) {
        if (v->valuedouble == (double)(long long)v->valuedouble) snprintf(out, cap, "%lld", (long long)v->valuedouble);
        else snprintf(out, cap, "%g", v->valuedouble);
        return true;
    }
    if (cJSON_IsBool(v)) { snprintf(out, cap, "%s", cJSON_IsTrue(v) ? "true" : "false"); return true; }
    return false;
}

static bool jnum(const cJSON* o, const char* name, double* out)
{
    const cJSON* v = o ? cJSON_GetObjectItemCaseSensitive(o, name) : NULL;
    if (!cJSON_IsNumber(v)) return false;
    *out = v->valuedouble;
    return true;
}

/* [a, b, c] of up to n non-negative integers; returns how many were read. */
static int juints(const cJSON* o, const char* name, uint32_t* out, int n)
{
    const cJSON* v = o ? cJSON_GetObjectItemCaseSensitive(o, name) : NULL;
    if (!cJSON_IsArray(v)) return 0;
    int i = 0;
    const cJSON* e;
    cJSON_ArrayForEach(e, v) {
        if (i >= n || !cJSON_IsNumber(e) || e->valuedouble < 0 || e->valuedouble > 1e9) break;
        out[i++] = (uint32_t)e->valuedouble;
    }
    return i;
}

static void diag(sg_str* d, const char* file, int line, const char* level, const char* fmt, ...)
{
    if (!d) return;
    char msg[1024];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(msg, sizeof msg, fmt, ap);
    va_end(ap);
    sg_str_appendf(d, "%s:%d: %s: %s\n", file, line, level, msg);
}

static const char* base_name(const char* path)
{
    const char* a = strrchr(path, '/');
    const char* b = strrchr(path, '\\');
    const char* s = a > b ? a : b;
    return s ? s + 1 : path;
}

/* Shadertoy's output ids of Buffer A..D, and the older numeric ones */
static int known_buffer_id(const char* id)
{
    static const char* ids[] = { "4dXGR8", "XsXGR8", "4sXGR8", "XdfGR8" };
    static const char* nums[] = { "257", "258", "259", "260" };
    for (int i = 0; i < 4; i++)
        if (strcmp(id, ids[i]) == 0 || strcmp(id, nums[i]) == 0) return i;
    return -1;
}

typedef struct output_map { char id[64]; int buffer; } output_map;

/* ------------------------------------------------------------------ formats */

static const struct { const char* name; VkFormat format; } k_formats[] = {
    { "rgba32f", VK_FORMAT_R32G32B32A32_SFLOAT },
    { "rgba16f", VK_FORMAT_R16G16B16A16_SFLOAT },
    { "rgba8",   VK_FORMAT_R8G8B8A8_UNORM },
    { "rg32f",   VK_FORMAT_R32G32_SFLOAT },
    { "rg16f",   VK_FORMAT_R16G16_SFLOAT },
    { "r32f",    VK_FORMAT_R32_SFLOAT },
    { "r16f",    VK_FORMAT_R16_SFLOAT },
    { "r8",      VK_FORMAT_R8_UNORM },
};

const char* st_format_name(VkFormat f)
{
    for (size_t i = 0; i < sizeof k_formats / sizeof *k_formats; i++)
        if (k_formats[i].format == f) return k_formats[i].name;
    return "?";
}

/* ------------------------------------------------------------------ paths */

bool st_resolve_path(const st_project* p, const char* rel, char* out, size_t cap)
{
    if (!rel || !rel[0]) { out[0] = 0; return false; }
    bool absolute = rel[0] == '/' || rel[0] == '\\' || (rel[0] && rel[1] == ':');
    if (absolute) { snprintf(out, cap, "%s", rel); return sg_file_exists(out); }
    char first[ST_PATH];
    sg_path_join(first, sizeof first, p->dir, rel);
    if (sg_file_exists(first)) { snprintf(out, cap, "%s", first); return true; }
    if (p->assets_root[0]) {
        sg_path_join(out, cap, p->assets_root, rel);
        if (sg_file_exists(out)) return true;
    }
    /* exports from an s&box project name files relative to Assets/, and the JSON usually lives below it */
    char dir[ST_PATH];
    snprintf(dir, sizeof dir, "%s", p->dir);
    for (int up = 0; up < 4; up++) {
        char parent[ST_PATH];
        sg_path_dir(dir, parent, sizeof parent);
        if (!parent[0] || strcmp(parent, dir) == 0) break;
        sg_path_join(out, cap, parent, rel);
        if (sg_file_exists(out)) return true;
        snprintf(dir, sizeof dir, "%s", parent);
    }
    snprintf(out, cap, "%s", first);
    return false;
}

/* ------------------------------------------------------------------ parsing */

static char* read_code(st_project* p, const cJSON* rp, const char* what, char* file_out, size_t file_cap, sg_str* d)
{
    char file[ST_PATH];
    if (jstr(rp, "file", file, sizeof file) && file[0]) {
        char full[ST_PATH];
        sg_path_join(full, sizeof full, p->dir, file);
        size_t size = 0;
        char* code = sg_read_file(full, &size);
        snprintf(file_out, file_cap, "%s", file);
        if (!code) {
            diag(d, base_name(p->path), 0, "error", "%s: can't read \"%s\"", what, full);
            return NULL;
        }
        return code;
    }
    const cJSON* c = cJSON_GetObjectItemCaseSensitive(rp, "code");
    snprintf(file_out, file_cap, "%s", what);
    if (cJSON_IsString(c) && c->valuestring) return sg_strdup(c->valuestring);
    return sg_strdup("");
}

static void sanitize_line_name(char* s)
{
    for (; *s; s++) if (*s == '"' || *s == '\\' || *s == '\n' || *s == '\r') *s = '/';
}

static void parse_sgpu_block(st_project* p, const cJSON* sg, sg_str* d)
{
    const char* f = base_name(p->path);
    if (!sg) return;
    if (!cJSON_IsObject(sg)) { diag(d, f, 0, "warning", "\"sgpu\" should be an object; ignored"); return; }
    p->extended = true;
    double v;
    if (jnum(sg, "tickRate", &v)) {
        if (v < 1 || v > 1000) diag(d, f, 0, "warning", "sgpu.tickRate %g out of range 1..1000; clamped", v);
        p->tick_rate = v < 1 ? 1 : v > 1000 ? 1000 : v;
    }
    if (jnum(sg, "tickCatchup", &v)) p->tick_catchup = v < 1 ? 1 : v > 64 ? 64 : (uint32_t)v;
    if (jnum(sg, "tickBacklog", &v)) p->tick_backlog = v < 0 ? 0 : v > 64 ? 64 : (uint32_t)v;
    if (jnum(sg, "players", &v)) p->players = v < 1 ? 1 : v > 64 ? 64 : (uint32_t)v;
    const cJSON* st = cJSON_GetObjectItemCaseSensitive(sg, "state");
    if (st) {
        if (jnum(st, "bytes", &v)) {
            if (v < 0 || v > 256.0 * 1024 * 1024) diag(d, f, 0, "error", "sgpu.state.bytes must be 0..268435456");
            else p->state_bytes = (uint32_t)v;
        } else {
            diag(d, f, 0, "warning", "sgpu.state has no \"bytes\"");
        }
    }
    const cJSON* ev = cJSON_GetObjectItemCaseSensitive(sg, "events");
    if (ev && jnum(ev, "capacity", &v)) p->event_capacity = v < 16 ? 16 : v > 65536 ? 65536 : (uint32_t)v;
}

static void parse_pass_sgpu(st_project* p, st_pass* pass, const cJSON* sg, sg_str* d)
{
    const char* f = base_name(p->path);
    if (!sg) return;
    if (!cJSON_IsObject(sg)) { diag(d, f, 0, "warning", "%s: \"sgpu\" should be an object", pass->name); return; }
    p->extended = true;
    char s[64];
    if (jstr(sg, "rate", s, sizeof s)) {
        if (strcmp(s, "tick") == 0) pass->tick = true;
        else if (strcmp(s, "frame") != 0) diag(d, f, 0, "warning", "%s: rate \"%s\" is not \"tick\" or \"frame\"", pass->name, s);
    }
    uint32_t sz[2];
    int n = juints(sg, "size", sz, 2);
    if (n == 2 && sz[0] >= 1 && sz[1] >= 1 && sz[0] <= 16384 && sz[1] <= 16384) { pass->size[0] = sz[0]; pass->size[1] = sz[1]; }
    else if (cJSON_GetObjectItemCaseSensitive(sg, "size")) diag(d, f, 0, "error", "%s: size must be [w, h] within 1..16384", pass->name);
    if (jstr(sg, "format", s, sizeof s)) {
        bool found = false;
        for (size_t i = 0; i < sizeof k_formats / sizeof *k_formats; i++)
            if (strcmp(s, k_formats[i].name) == 0) { pass->format = k_formats[i].format; found = true; }
        if (!found) diag(d, f, 0, "error", "%s: unknown format \"%s\" (rgba32f, rgba16f, rgba8, rg32f, rg16f, r32f, r16f, r8)", pass->name, s);
    }
    uint32_t v3[3] = { 1, 1, 1 };
    if ((n = juints(sg, "local", v3, 3)) > 0) {
        for (int i = n; i < 3; i++) v3[i] = 1;
        memcpy(pass->local, v3, sizeof v3);
    }
    v3[0] = v3[1] = v3[2] = 1;
    if ((n = juints(sg, "dispatch", v3, 3)) > 0) {
        for (int i = n; i < 3; i++) v3[i] = 1;
        memcpy(pass->dispatch, v3, sizeof v3);
        pass->dispatch_auto = false;
    }
    v3[0] = v3[1] = v3[2] = 1;
    if ((n = juints(sg, "threads", v3, 3)) > 0) {
        for (int i = n; i < 3; i++) v3[i] = 1;
        memcpy(pass->threads, v3, sizeof v3);
        pass->dispatch_auto = false;
    }
    if (jstr(sg, "dispatch", s, sizeof s) && strcmp(s, "pixels") == 0) pass->dispatch_auto = true;
}

static void parse_inputs(st_project* p, st_pass* pass, const cJSON* rp, const output_map* outs, int out_count, sg_str* d)
{
    const char* f = base_name(p->path);
    const cJSON* inputs = cJSON_GetObjectItemCaseSensitive(rp, "inputs");
    if (!inputs) return;
    if (!cJSON_IsArray(inputs)) { diag(d, f, 0, "warning", "%s: \"inputs\" is not an array", pass->name); return; }
    const cJSON* in;
    cJSON_ArrayForEach(in, inputs) {
        double chd;
        if (!jnum(in, "channel", &chd) || chd < 0 || chd > ST_CHANNELS - 1) {
            diag(d, f, 0, "warning", "%s: input without a channel 0..7 ignored", pass->name);
            continue;
        }
        int channel = (int)chd;
        if (channel >= 4) { p->wide_channels = true; p->extended = true; }
        char ctype[64], src[ST_PATH], id[64];
        if (!jstr(in, "type", ctype, sizeof ctype)) jstr(in, "ctype", ctype, sizeof ctype);
        if (!jstr(in, "src", src, sizeof src)) jstr(in, "filepath", src, sizeof src);
        bool has_id = jstr(in, "id", id, sizeof id);
        st_channel ci = { .source = ST_CH_NONE, .filter = ST_FILTER_LINEAR, .vflip = true };
        const cJSON* smp = cJSON_GetObjectItemCaseSensitive(in, "sampler");
        if (cJSON_IsObject(smp)) {
            char s[32];
            jstr(smp, "filter", s, sizeof s);
            ci.filter = strcmp(s, "nearest") == 0 ? ST_FILTER_NEAREST : strcmp(s, "mipmap") == 0 ? ST_FILTER_MIPMAP : ST_FILTER_LINEAR;
            jstr(smp, "wrap", s, sizeof s);
            ci.repeat = strcmp(s, "repeat") == 0;
            jstr(smp, "vflip", s, sizeof s);
            ci.vflip = strcmp(s, "false") != 0;
        }
        if (strcmp(ctype, "buffer") == 0) {
            ci.source = ST_CH_BUFFER;
            int bi = -1;
            if (has_id) {
                for (int i = 0; i < out_count && bi < 0; i++) if (strcmp(outs[i].id, id) == 0) bi = outs[i].buffer;
                if (bi < 0) bi = known_buffer_id(id);
            }
            if (bi < 0) {
                /* /media/previz/buffer00.png */
                const char* b = strstr(src, "buffer0");
                bi = b && isdigit((unsigned char)b[7]) ? (b[7] - '0' > 3 ? 3 : b[7] - '0') : 0;
            }
            ci.buffer = bi;
        } else if (strcmp(ctype, "keyboard") == 0) {
            ci.source = ST_CH_KEYBOARD;
            ci.filter = ST_FILTER_NEAREST;
        } else if (strcmp(ctype, "cubemap") == 0) {
            ci.source = ST_CH_CUBEMAP;
            if (!cJSON_IsObject(smp)) ci.vflip = false;
            snprintf(ci.path, sizeof ci.path, "%s", src);
        } else if (strcmp(ctype, "volume") == 0) {
            ci.source = ST_CH_VOLUME;
            snprintf(ci.path, sizeof ci.path, "%s", src);
        } else if (strcmp(ctype, "texture") == 0) {
            ci.source = ST_CH_TEXTURE;
            snprintf(ci.path, sizeof ci.path, "%s", src[0] ? src : "noise:rgba:256");
        } else if (strcmp(ctype, "players") == 0) {
            ci.source = ST_CH_PLAYERS; ci.filter = ST_FILTER_NEAREST; p->extended = true;
        } else if (strcmp(ctype, "scene") == 0 || strcmp(ctype, "scene_depth") == 0) {
            ci.source = strcmp(ctype, "scene") == 0 ? ST_CH_SCENE : ST_CH_SCENE_DEPTH; p->extended = true;
        } else if (strcmp(ctype, "state") == 0) {
            ci.source = ST_CH_STATE; p->extended = true;
        } else {
            /* music, webcam, video, mic: nothing to feed it; noise keeps the shader running (as s&box does) */
            diag(d, f, 0, "warning", "%s: iChannel%d is a %s input, using noise instead", pass->name, channel, ctype[0] ? ctype : "(untyped)");
            ci.source = ST_CH_TEXTURE;
            snprintf(ci.path, sizeof ci.path, "noise:rgba:256");
        }
        pass->ch[channel] = ci;
    }
}

static cJSON* parse_json_text(const char* text, const char* file, sg_str* d)
{
    const char* end = NULL;
    cJSON* doc = cJSON_ParseWithOpts(text, &end, 0);
    if (doc) return doc;
    /* JSON with comments (project files are often hand-written): strip them and try again */
    const char* err = cJSON_GetErrorPtr();
    int line = 1;
    for (const char* c = text; err && c < err && *c; c++) if (*c == '\n') line++;
    char* copy = sg_strdup(text);
    cJSON_Minify(copy);
    doc = cJSON_Parse(copy);
    free(copy);
    if (doc) return doc;
    char near[48] = { 0 };
    if (err) { snprintf(near, sizeof near, "%s", err); for (char* c = near; *c; c++) if (*c == '\n' || *c == '\r') *c = ' '; }
    diag(d, file, line, "error", "invalid JSON near \"%s\"", near);
    return NULL;
}

static sg_result project_from_text(st_project* p, const char* text, st_project** out, sg_str* d);

/* "sgpu.scene" or "sgpu.components" present: the project may have no hand-written passes at all */
static bool has_runtime_content(const cJSON* root)
{
    const cJSON* sg = root ? cJSON_GetObjectItemCaseSensitive(root, "sgpu") : NULL;
    return sg && (cJSON_GetObjectItemCaseSensitive(sg, "scene") || cJSON_GetObjectItemCaseSensitive(sg, "components"));
}

static st_project* project_alloc(const char* json_path, const char* assets_root)
{
    st_project* p = calloc(1, sizeof *p);
    snprintf(p->path, sizeof p->path, "%s", json_path);
    for (char* c = p->path; *c; c++) if (*c == '\\') *c = '/';
    sg_path_dir(p->path, p->dir, sizeof p->dir);
    if (!p->dir[0]) snprintf(p->dir, sizeof p->dir, ".");
    if (assets_root) snprintf(p->assets_root, sizeof p->assets_root, "%s", assets_root);
    p->resolution_scale = 1.0f;
    p->tick_rate = 60.0;
    p->tick_catchup = 8;
    p->tick_backlog = 4;
    p->players = 1;
    p->event_capacity = 256;
    p->image = -1;
    p->sound = -1;
    return p;
}

sg_result st_project_load(const char* path, const char* assets_root, st_project** out, sg_str* d)
{
    *out = NULL;
    if (!path || !path[0]) return sg_fail(SG_ERROR_INVALID_ARG, "no project path");
    char json_path[ST_PATH];
    char* synthesized = NULL;
    if (sg_dir_exists(path)) {
        sg_path_join(json_path, sizeof json_path, path, "project.json");
        char scene[ST_PATH];
        sg_path_join(scene, sizeof scene, path, "scene.json");
        if (!sg_file_exists(json_path) && sg_file_exists(scene)) {
            /* a folder that is only scene.json (+ components): {"info":{"name":<folder>},"renderpass":[],"sgpu":{"scene":"scene.json"}} */
            char folder[ST_PATH];
            snprintf(folder, sizeof folder, "%s", path);
            size_t n = strlen(folder);
            while (n && (folder[n - 1] == '/' || folder[n - 1] == '\\')) folder[--n] = 0;
            cJSON* doc = cJSON_CreateObject();
            cJSON* info = cJSON_AddObjectToObject(doc, "info");
            cJSON_AddStringToObject(info, "name", base_name(folder));
            cJSON_AddArrayToObject(doc, "renderpass");
            cJSON* sg = cJSON_AddObjectToObject(doc, "sgpu");
            cJSON_AddStringToObject(sg, "scene", "scene.json");
            synthesized = cJSON_PrintUnformatted(doc);
            cJSON_Delete(doc);
        }
    } else {
        snprintf(json_path, sizeof json_path, "%s", path);
    }
    st_project* p = project_alloc(json_path, assets_root);
    if (synthesized) {
        sg_result r = project_from_text(p, synthesized, out, d);
        cJSON_free(synthesized);
        return r;
    }
    size_t size = 0;
    char* text = sg_read_file(p->path, &size);
    if (!text) {
        diag(d, p->path, 0, "error", "can't read the project file");
        st_project_free(p);
        return sg_fail(SG_ERROR_IO, "can't read %s", p->path);
    }
    sg_result r = project_from_text(p, text, out, d);
    free(text);
    return r;
}

sg_result st_project_load_text(const char* json, const char* virtual_path, const char* assets_root, st_project** out, sg_str* d)
{
    *out = NULL;
    if (!json) return sg_fail(SG_ERROR_INVALID_ARG, "no project text");
    st_project* p = project_alloc(virtual_path && virtual_path[0] ? virtual_path : "./project.json", assets_root);
    return project_from_text(p, json, out, d);
}

static sg_result project_from_text(st_project* p, const char* text, st_project** out, sg_str* d)
{
    const char* f = base_name(p->path);
    p->json_doc = parse_json_text(text, f, d);
    if (!p->json_doc) { st_project_free(p); return sg_fail(SG_ERROR, "%s: invalid JSON", p->path); }

    cJSON* root = p->json_doc;
    if (cJSON_IsArray(root)) root = cJSON_GetArrayItem(root, 0);
    cJSON* inner = root ? cJSON_GetObjectItemCaseSensitive(root, "Shader") : NULL;
    if (cJSON_IsObject(inner)) root = inner;
    const cJSON* passes = root ? cJSON_GetObjectItemCaseSensitive(root, "renderpass") : NULL;
    if (cJSON_IsObject(root) && !passes && has_runtime_content(root)) passes = cJSON_AddArrayToObject(root, "renderpass");
    if (!cJSON_IsObject(root) || !cJSON_IsArray(passes)) {
        diag(d, f, 0, "error", "not a Shadertoy project: no \"renderpass\" array");
        st_project_free(p);
        return sg_fail(SG_ERROR, "%s: no renderpass array", p->path);
    }
    p->json = root;

    const cJSON* info = cJSON_GetObjectItemCaseSensitive(root, "info");
    snprintf(p->name, sizeof p->name, "Untitled");
    if (info) {
        jstr(info, "name", p->name, sizeof p->name);
        if (!p->name[0]) snprintf(p->name, sizeof p->name, "Untitled");
        const cJSON* desc = cJSON_GetObjectItemCaseSensitive(info, "description");
        if (cJSON_IsString(desc)) p->description = sg_strdup(desc->valuestring);
    }
    double v;
    if (jnum(root, "resolutionScale", &v)) p->resolution_scale = v < 0.1 ? 0.1f : v > 1.0 ? 1.0f : (float)v;

    /* legacy sound rows: "events": { "buffer": "A", "row": 2, "slots": 1, "sounds": [...] } */
    const cJSON* ev = cJSON_GetObjectItemCaseSensitive(root, "events");
    if (cJSON_IsObject(ev)) {
        char b[16] = "A";
        jstr(ev, "buffer", b, sizeof b);
        p->sound_buffer = (strlen(b) == 1 && isalpha((unsigned char)b[0])) ? toupper((unsigned char)b[0]) - 'A' : atoi(b);
        if (p->sound_buffer < 0) p->sound_buffer = 0;
        if (p->sound_buffer > 3) p->sound_buffer = 3;
        if (jnum(ev, "row", &v)) p->sound_row = (int)v;
        if (jnum(ev, "slots", &v)) p->sound_slots = (int)v;
        p->sound_rows = p->sound_slots > 0 && p->sound_row >= 0;
    }
    parse_sgpu_block(p, cJSON_GetObjectItemCaseSensitive(root, "sgpu"), d);

    /* first: passes and output ids → buffer index */
    output_map outs[64];
    int out_count = 0, next_buffer = 0;
    const cJSON* rps[ST_MAX_PASSES];
    const cJSON* rp;
    bool have_common = false;
    cJSON_ArrayForEach(rp, passes) {
        char type[32] = "image", name[128];
        jstr(rp, "type", type, sizeof type);
        if (!type[0]) snprintf(type, sizeof type, "image");
        if (!jstr(rp, "name", name, sizeof name) || !name[0]) snprintf(name, sizeof name, "%s", type);
        if (strcmp(type, "common") == 0) {
            if (have_common) diag(d, f, 0, "warning", "more than one Common pass; the last one wins");
            free(p->common);
            p->common = read_code(p, rp, "Common", p->common_file, sizeof p->common_file, d);
            if (!p->common) { st_project_free(p); return sg_fail(SG_ERROR_IO, "can't read Common"); }
            have_common = true;
            continue;
        }
        st_kind kind;
        if (strcmp(type, "image") == 0) kind = ST_PASS_IMAGE;
        else if (strcmp(type, "buffer") == 0) kind = ST_PASS_BUFFER;
        else if (strcmp(type, "compute") == 0) kind = ST_PASS_COMPUTE;
        else if (strcmp(type, "sound") == 0) kind = ST_PASS_SOUND;
        else { diag(d, f, 0, "warning", "skipping unsupported %s pass \"%s\"", type, name); continue; }
        if (kind == ST_PASS_SOUND && p->sound >= 0) { diag(d, f, 0, "warning", "more than one Sound pass; \"%s\" ignored", name); continue; }
        if (kind == ST_PASS_IMAGE && p->image >= 0) { diag(d, f, 0, "warning", "more than one Image pass; \"%s\" ignored", name); continue; }
        if (p->pass_count >= ST_MAX_PASSES) { diag(d, f, 0, "error", "too many passes (max %d)", ST_MAX_PASSES); break; }

        st_pass* pass = &p->passes[p->pass_count];
        memset(pass, 0, sizeof *pass);
        pass->kind = kind;
        snprintf(pass->name, sizeof pass->name, "%s", name);
        pass->format = VK_FORMAT_R32G32B32A32_SFLOAT;
        pass->local[0] = 64; pass->local[1] = pass->local[2] = 1;
        pass->dispatch[0] = pass->dispatch[1] = pass->dispatch[2] = 1;
        pass->dispatch_auto = kind == ST_PASS_COMPUTE;
        for (int c = 0; c < ST_CHANNELS; c++) pass->ch[c] = (st_channel){ .source = ST_CH_NONE, .filter = ST_FILTER_LINEAR, .vflip = true };

        if (kind == ST_PASS_BUFFER) {
            int idx = -1;
            if (_strnicmp(name, "Buffer ", 7) == 0 && strlen(name) >= 8) idx = toupper((unsigned char)name[7]) - 'A';
            const cJSON* outputs = cJSON_GetObjectItemCaseSensitive(rp, "outputs");
            const cJSON* o;
            if (cJSON_IsArray(outputs)) {
                cJSON_ArrayForEach(o, outputs) {
                    char id[64];
                    if (idx < 0 && jstr(o, "id", id, sizeof id)) idx = known_buffer_id(id);
                }
            }
            if (idx < 0 || idx > 3) idx = next_buffer;
            if (idx > 3) { diag(d, f, 0, "error", "more than four buffers (\"%s\")", name); continue; }
            pass->buffer = idx;
            if (next_buffer < idx + 1) next_buffer = idx + 1;
            if (cJSON_IsArray(outputs)) {
                cJSON_ArrayForEach(o, outputs) {
                    char id[64];
                    if (jstr(o, "id", id, sizeof id) && out_count < 64) {
                        snprintf(outs[out_count].id, sizeof outs[out_count].id, "%s", id);
                        outs[out_count++].buffer = idx;
                    }
                }
            }
            for (uint32_t i = 0; i < p->pass_count; i++)
                if (p->passes[i].kind == ST_PASS_BUFFER && p->passes[i].buffer == idx) {
                    diag(d, f, 0, "error", "\"%s\" and \"%s\" are both Buffer %c", p->passes[i].name, name, 'A' + idx);
                    st_project_free(p);
                    return sg_fail(SG_ERROR, "duplicate buffer");
                }
        }
        char what[160];
        if (kind == ST_PASS_BUFFER) snprintf(what, sizeof what, "Buffer %c", 'A' + pass->buffer);
        else if (kind == ST_PASS_IMAGE) snprintf(what, sizeof what, "Image");
        else snprintf(what, sizeof what, "%s", name);
        pass->code = read_code(p, rp, what, pass->file, sizeof pass->file, d);
        if (!pass->code) { st_project_free(p); return sg_fail(SG_ERROR_IO, "can't read the code of %s", name); }
        sanitize_line_name(pass->file);
        parse_pass_sgpu(p, pass, cJSON_GetObjectItemCaseSensitive(rp, "sgpu"), d);
        if (kind == ST_PASS_SOUND) {
            /* GPU-rendered audio: RG32F blocks of samples, read back and streamed (see src/game/frame.c) */
            pass->tick = false;
            pass->size[0] = ST_SOUND_WIDTH;
            pass->size[1] = ST_SOUND_ROWS;
            pass->format = VK_FORMAT_R32G32_SFLOAT;
            const char* m = strstr(pass->code, "mainSound");
            while (m && (m = strchr(m, '(')) != NULL) {
                const char* q = m + 1;
                while (*q == ' ' || *q == '\t' || *q == '\n' || *q == '\r') q++;
                pass->sound_time_only = strncmp(q, "float", 5) == 0;
                break;
            }
            p->sound = (int)p->pass_count;
        }
        if (kind == ST_PASS_IMAGE && (pass->tick || pass->size[0]))
            diag(d, f, 0, "warning", "the Image pass always runs per frame at the view's resolution; its sgpu rate/size are ignored");
        if (kind == ST_PASS_IMAGE) { pass->tick = false; pass->size[0] = pass->size[1] = 0; p->image = (int)p->pass_count; }
        if (kind == ST_PASS_COMPUTE && pass->local[0] * pass->local[1] * pass->local[2] > 1024)
            diag(d, f, 0, "error", "%s: local size %ux%ux%u exceeds 1024 threads", name, pass->local[0], pass->local[1], pass->local[2]);
        rps[p->pass_count] = rp;
        p->pass_count++;
    }
    if (!p->common) { p->common = sg_strdup(""); snprintf(p->common_file, sizeof p->common_file, "Common"); }
    sanitize_line_name(p->common_file);

    if (p->image < 0 && !has_runtime_content(root)) {
        diag(d, f, 0, "error", "no Image pass");
        st_project_free(p);
        return sg_fail(SG_ERROR, "%s: no Image pass", p->path);
    }

    /* second: inputs (they can name buffers declared later) */
    for (uint32_t i = 0; i < p->pass_count; i++) parse_inputs(p, &p->passes[i], rps[i], outs, out_count, d);

    /* channels reading a buffer that doesn't exist → black; buffers sampled with "mipmap" need mips */
    for (uint32_t i = 0; i < p->pass_count; i++) {
        for (int c = 0; c < ST_CHANNELS; c++) {
            st_channel* ch = &p->passes[i].ch[c];
            if (ch->source != ST_CH_BUFFER) continue;
            int found = -1;
            for (uint32_t k = 0; k < p->pass_count; k++)
                if (p->passes[k].kind == ST_PASS_BUFFER && p->passes[k].buffer == ch->buffer) found = (int)k;
            if (found < 0) {
                diag(d, f, 0, "warning", "%s: iChannel%d reads Buffer %c, which the project doesn't have (black)",
                     p->passes[i].name, c, 'A' + ch->buffer);
                ch->source = ST_CH_NONE;
            } else if (ch->filter == ST_FILTER_MIPMAP) {
                p->passes[found].wants_mips = true;
            }
        }
    }

    /* execution order: passes in JSON order, Image last, the buffers among them sorted A..D in place (Shadertoy
       always runs A, B, C, D) */
    int buffer_slots[ST_MAX_PASSES], nb = 0;
    for (uint32_t i = 0; i < p->pass_count; i++) {
        if ((int)i == p->image || (int)i == p->sound) continue;
        p->order[p->order_count] = (int)i;
        if (p->passes[i].kind == ST_PASS_BUFFER) buffer_slots[nb++] = (int)p->order_count;
        p->order_count++;
    }
    for (int a = 0; a < nb; a++)
        for (int b = a + 1; b < nb; b++) {
            int* x = &p->order[buffer_slots[a]];
            int* y = &p->order[buffer_slots[b]];
            if (p->passes[*y].buffer < p->passes[*x].buffer) { int t = *x; *x = *y; *y = t; }
        }

    if (p->sound_rows) {
        bool ok = false;
        for (uint32_t i = 0; i < p->pass_count; i++)
            if (p->passes[i].kind == ST_PASS_BUFFER && p->passes[i].buffer == p->sound_buffer &&
                p->passes[i].format == VK_FORMAT_R32G32B32A32_SFLOAT) ok = true;
        if (!ok) {
            diag(d, f, 0, "warning", "\"events\" names Buffer %c, which isn't an rgba32f buffer of this project", 'A' + p->sound_buffer);
            p->sound_rows = false;
        }
    }
    *out = p;
    return SG_OK;
}

void st_project_free(st_project* p)
{
    if (!p) return;
    for (uint32_t i = 0; i < p->pass_count; i++) free(p->passes[i].code);
    free(p->common);
    free(p->description);
    if (p->json_doc) cJSON_Delete(p->json_doc);
    free(p);
}

/* ------------------------------------------------------------------ GLSL assembly */

/* Words that are identifiers in GLSL ES 3.00 (Shadertoy) or rarely used but keywords in desktop/Vulkan GLSL 4.50.
   Renamed with macros around user code so valid Shadertoy code compiles unchanged. `buffer` only in fragment passes:
   compute passes use it to declare their own SSBOs. */
static const char* k_renames[] = {
    "sample", "filter", "input", "output", "common", "partition", "active", "resource", "superp", "sampler", "precise",
    NULL,
};

static void append_renames(sg_str* s, bool define, bool fragment)
{
    for (const char** w = k_renames; *w; w++) {
        if (define) sg_str_appendf(s, "#define %s sg_kw_%s\n", *w, *w);
        else sg_str_appendf(s, "#undef %s\n", *w);
    }
    if (fragment) {
        if (define) sg_str_append(s, "#define buffer sg_kw_buffer\n");
        else sg_str_append(s, "#undef buffer\n");
    }
}

const char* st_pass_stage(const st_pass* pass) { return pass->kind == ST_PASS_COMPUTE ? "comp" : "frag"; }

static void append_code(sg_str* s, const char* code)
{
    sg_str_append(s, code ? code : "");
    if (!s->len || s->data[s->len - 1] != '\n') sg_str_append(s, "\n");
}

/* ------------------------------------------------------------------ #include */

/* #include "x" / <x> is expanded here rather than by glslang, so (1) the SPIR-V cache key, a hash of the final
   source, covers every included file, and (2) shipped games without a shader folder still produce the same text
   (engine includes are embedded in sgpu.dll). Search order: the including file's folder (on disk), the project
   folder, then the engine includes (shaders/include/x, or shaders/x for module folders like "scene/..."). Each file
   is included once per pass (implicit include guard). */
typedef struct include_ctx {
    const st_project* p;
    char  seen[64][ST_PATH];
    int   seen_count;
    bool  renames;     /* keyword renames are active at this point of the source */
    bool  fragment;
} include_ctx;

static const char* embedded_include(const char* name)
{
    for (const sg_embedded_file* f = sg_engine_includes; f->name; f++)
        if (strcmp(f->name, name) == 0) return f->text;
    /* "include/sgpu_text.glsl" or a bare basename of something in a module folder */
    const char* base = base_name(name);
    for (const sg_embedded_file* f = sg_engine_includes; f->name; f++)
        if (strcmp(base_name(f->name), base) == 0) return f->text;
    return NULL;
}

const char* st_embedded_include(const char* name) { return embedded_include(name); }

static bool include_seen(include_ctx* ic, const char* key)
{
    for (int i = 0; i < ic->seen_count; i++) if (_stricmp(ic->seen[i], key) == 0) return true;
    if (ic->seen_count < 64) snprintf(ic->seen[ic->seen_count++], ST_PATH, "%s", key);
    return false;
}

static void expand_code(sg_str* s, include_ctx* ic, const char* code, const char* name, const char* dir, int depth)
{
    const char* p = code ? code : "";
    int line = 1;
    while (*p) {
        const char* e = strchr(p, '\n');
        size_t n = e ? (size_t)(e - p) + 1 : strlen(p);
        const char* q = p;
        while (*q == ' ' || *q == '\t') q++;
        bool handled = false;
        if (*q == '#') {
            q++;
            while (*q == ' ' || *q == '\t') q++;
            if (strncmp(q, "include", 7) == 0) {
                q += 7;
                while (*q == ' ' || *q == '\t') q++;
                char close = *q == '"' ? '"' : *q == '<' ? '>' : 0;
                const char* end = close ? strchr(q + 1, close) : NULL;
                if (end && (!e || end < e) && (size_t)(end - q - 1) < ST_PATH) {
                    char rel[ST_PATH];
                    memcpy(rel, q + 1, (size_t)(end - q - 1));
                    rel[end - q - 1] = 0;
                    handled = true;
                    char path[ST_PATH] = { 0 }, key[ST_PATH];
                    char* text = NULL;
                    const char* emb = NULL;
                    if (dir && dir[0]) {
                        sg_path_join(path, sizeof path, dir, rel);
                        text = sg_read_file(path, NULL);
                    }
                    if (!text && ic->p) {
                        sg_path_join(path, sizeof path, ic->p->dir, rel);
                        text = sg_read_file(path, NULL);
                    }
                    if (!text) emb = embedded_include(rel);
                    snprintf(key, sizeof key, "%s", text ? path : rel);
                    if (!text && !emb) {
                        sg_str_appendf(s, "#error include \"%s\" not found (looked next to %s, in the project folder and the engine includes)\n", rel, name);
                    } else if (depth > 32) {
                        sg_str_appendf(s, "#error includes nested too deeply at \"%s\"\n", rel);
                    } else if (include_seen(ic, emb ? base_name(rel) : key)) {
                        sg_str_append(s, "\n");
                    } else {
                        char shown[ST_PATH];
                        snprintf(shown, sizeof shown, "%s", rel);
                        sanitize_line_name(shown);
                        char sub_dir[ST_PATH] = { 0 };
                        if (text) sg_path_dir(path, sub_dir, sizeof sub_dir);
                        bool engine = !text && ic->renames;   /* engine code uses real GLSL keywords */
                        if (engine) { append_renames(s, false, ic->fragment); ic->renames = false; }
                        sg_str_appendf(s, "#line 1 \"%s\"\n", shown);
                        expand_code(s, ic, text ? text : emb, shown, sub_dir, depth + 1);
                        if (engine) { append_renames(s, true, ic->fragment); ic->renames = true; }
                        sg_str_appendf(s, "#line %d \"%s\"\n", line + 1, name);
                    }
                    free(text);
                }
            }
        }
        if (!handled) {
            sg_str_appendn(s, p, n);
            if (!e) sg_str_append(s, "\n");
        }
        p += n;
        line++;
    }
}

char* st_pass_source(const st_project* p, const st_pass* pass, const char* module_glsl)
{
    bool compute = pass->kind == ST_PASS_COMPUTE;
    sg_str s = { 0 };
    sg_str_append(&s,
        "#version 450\n"
        "#extension GL_GOOGLE_cpp_style_line_directive : require\n"
        "#define SGPU 1\n"
        "#define SGPU_PLATFORM 1\n"   /* iPlatform exists: 0 native, 1 the web build (GPU# Platform.IsWeb) */
        "#define SGPU_SAFE_AREA 1\n"  /* iSafeArea, iScreenScale, iOrientation exist (sgpu.h sg_view_set_display) */
        "#define HW_PERFORMANCE 1\n");
    sg_str_append(&s, compute ? "#define SGPU_COMPUTE 1\n" : "#define SGPU_FRAGMENT 1\n");
    sg_str_append(&s,
        "layout(set = 0, binding = 0, std140) uniform SG_Uniforms {\n"
        "    vec3  iResolution;\n"
        "    float iTime;\n"
        "    float iTimeDelta;\n"
        "    float iFrameRate;\n"
        "    int   iFrame;\n"
        "    float iSampleRate;\n"
        "    vec4  iMouse;\n"
        "    vec4  iDate;\n"
        "    vec4  sg_ChannelTime;\n"
        "    vec4  sg_ChannelRes[4];\n"
        "    vec2  iMouseDelta;\n"
        "    float iTickDelta;\n"
        "    int   iTick;\n"
        "    int   iPlayer;\n"
        "    int   iPlayerCount;\n"
        "    int   iNetRole;\n"
        "    int   iEditor;\n"
        "    uvec4 sg_internal;\n"
        "    float iTickAlpha;\n"
        "    int   iPlatform;\n"
        "    float iLoadDone, iLoadTotal;\n"   /* the first load's programs: created / all, both 0 once everything runs */
        "    vec4  iSafeArea;\n"      /* the screen's safe area: insets left, top, right, bottom in pixels (sgpu.h sg_view_set_display) */
        "    float iScreenScale;\n"   /* pixels per point (DPI) */
        "    int   iOrientation;\n"   /* 0 unknown, 1 portrait, 2 landscape, 3 portrait upside down, 4 landscape right */
        "};\n"
        "#define iChannelTime float[4](sg_ChannelTime.x, sg_ChannelTime.y, sg_ChannelTime.z, sg_ChannelTime.w)\n"
        "#define iChannelResolution vec3[4](sg_ChannelRes[0].xyz, sg_ChannelRes[1].xyz, sg_ChannelRes[2].xyz, sg_ChannelRes[3].xyz)\n");
    for (int c = 0; c < ST_CHANNELS; c++) {
        if (c >= 4 && !p->wide_channels) break;
        const char* type = pass->ch[c].source == ST_CH_CUBEMAP ? "samplerCube"
                         : pass->ch[c].source == ST_CH_VOLUME ? "sampler3D" : "sampler2D";
        sg_str_appendf(&s, "layout(set = 0, binding = %d) uniform %s iChannel%d;\n", c < 4 ? 1 + c : (int)p->wide_binding[c - 4], type, c);
    }
    include_ctx* ic = calloc(1, sizeof *ic);
    ic->p = p;
    ic->fragment = !compute;
    include_seen(ic, "sgpu.glsl");   /* always included below */
    char common_dir[ST_PATH], pass_dir[ST_PATH];
    sg_path_join(common_dir, sizeof common_dir, p->dir, p->common_file);
    sg_path_dir(common_dir, common_dir, sizeof common_dir);
    sg_path_join(pass_dir, sizeof pass_dir, p->dir, pass->file);
    sg_path_dir(pass_dir, pass_dir, sizeof pass_dir);

    append_renames(&s, true, !compute);
    sg_str_appendf(&s, "#line 1 \"%s\"\n", p->common_file);
    ic->renames = true;
    expand_code(&s, ic, p->common, p->common_file, common_dir, 0);
    ic->renames = false;
    append_renames(&s, false, !compute);
    sg_str_append(&s, "#line 1 \"sgpu.glsl\"\n");
    append_code(&s, sg_sgpu_glsl);
    if (module_glsl && module_glsl[0]) {
        sg_str_append(&s, "#line 1 \"sgpu modules\"\n");
        expand_code(&s, ic, module_glsl, "sgpu modules", NULL, 0);
    }
    append_renames(&s, true, !compute);
    sg_str_appendf(&s, "#line 1 \"%s\"\n", pass->file);
    ic->renames = true;
    expand_code(&s, ic, pass->code, pass->file, pass_dir, 0);
    ic->renames = false;
    append_renames(&s, false, !compute);
    free(ic);
    sg_str_append(&s, "#line 1 \"sgpu entry\"\n");
    if (pass->custom_main) {
        /* generated program (components' OnRenderPixel): the code has its own main() */
    } else if (pass->kind == ST_PASS_SOUND) {
        /* one pixel per sample, row by row from the block's first sample (sg_internal.w) */
        sg_str_append(&s,
            "layout(location = 0) out vec4 sg_FragColor;\n"
            "void main()\n"
            "{\n"
            "    ivec2 px = ivec2(gl_FragCoord.xy);\n"
            "    int samp = int(sg_internal.w) + px.y * int(iResolution.x) + px.x;\n");
        sg_str_append(&s, pass->sound_time_only ? "    vec2 v = mainSound(float(samp) / iSampleRate);\n"
                                                : "    vec2 v = mainSound(samp, float(samp) / iSampleRate);\n");
        sg_str_append(&s,
            "    sg_FragColor = vec4(v, 0.0, 1.0);\n"
            "}\n");
    } else if (compute) {
        sg_str_appendf(&s, "layout(local_size_x = %u, local_size_y = %u, local_size_z = %u) in;\n",
                       pass->local[0], pass->local[1], pass->local[2]);
        sg_str_append(&s, "void main() { mainCompute(gl_GlobalInvocationID); }\n");
    } else {
        sg_str_append(&s,
            "layout(location = 0) out vec4 sg_FragColor;\n"
            "void main()\n"
            "{\n"
            "    vec4 c = vec4(0.0);\n"
            "    mainImage(c, gl_FragCoord.xy);\n"
            "    sg_FragColor = c;\n"
            "}\n");
    }
    return sg_str_take(&s);
}

void st_format_diagnostics(const char* raw, sg_str* out)
{
    const char* p = raw ? raw : "";
    while (*p) {
        const char* e = strchr(p, '\n');
        size_t n = e ? (size_t)(e - p) : strlen(p);
        char line[2048];
        size_t m = n < sizeof line - 1 ? n : sizeof line - 1;
        memcpy(line, p, m);
        line[m] = 0;
        while (m && (line[m - 1] == '\r' || line[m - 1] == ' ')) line[--m] = 0;
        p = e ? e + 1 : p + n;
        if (!m) continue;
        const char* level = NULL;
        const char* rest = line;
        if (strncmp(line, "ERROR: ", 7) == 0) { level = "error"; rest = line + 7; }
        else if (strncmp(line, "WARNING: ", 9) == 0) { level = "warning"; rest = line + 9; }
        if (level) {
            if (strstr(rest, "compilation errors.") || strstr(rest, "compilation terminated")) continue;
            /* "file:line: msg" → "file:line: level: msg" */
            const char* c1 = strchr(rest, ':');
            const char* c2 = c1 ? strchr(c1 + 1, ':') : NULL;
            bool located = c1 && c2 && c2 > c1 + 1;
            for (const char* q = c1 ? c1 + 1 : NULL; located && q < c2; q++) if (!isdigit((unsigned char)*q)) located = false;
            if (located) {
                sg_str_appendn(out, rest, (size_t)(c2 - rest));
                sg_str_appendf(out, ": %s:%s\n", level, c2 + 1);
            } else {
                sg_str_appendf(out, "%s: %s\n", level, rest);
            }
        } else {
            sg_str_appendf(out, "%s\n", line);
        }
    }
}

uint64_t st_layout_hash(const st_project* p)
{
    uint64_t h = sg_hash64("layout-1", 8, 0);
    for (uint32_t i = 0; i < p->pass_count; i++) {
        const st_pass* s = &p->passes[i];
        if (s->kind != ST_PASS_BUFFER) continue;
        uint32_t v[6] = { (uint32_t)s->buffer, s->size[0], s->size[1], (uint32_t)s->format, s->wants_mips, s->tick };
        h = sg_hash64(v, sizeof v, h);
    }
    uint32_t g[3] = { p->state_bytes, p->event_capacity, p->players };
    h = sg_hash64(g, sizeof g, h);
    const cJSON* sg = cJSON_GetObjectItemCaseSensitive(p->json, "sgpu");
    static const char* modules[] = { "physics", "scene", "net", "events", "components" };
    for (int i = 0; i < 5; i++) {
        const cJSON* m = sg ? cJSON_GetObjectItemCaseSensitive(sg, modules[i]) : NULL;
        if (!m) continue;
        char* txt = cJSON_PrintUnformatted(m);
        if (txt) { h = sg_hash64(txt, strlen(txt), h); cJSON_free(txt); }
    }
    return h;
}
