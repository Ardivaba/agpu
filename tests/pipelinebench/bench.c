/* bench.c — replays pipelines recorded by SGPU_PIPELINE_DUMP (src/core/pipeline_dump.c) on a real device, timing only
 * vkCreate*Pipelines. Normally driven by run.mjs (which builds this against a native build's objects and defeats the
 * driver's disk cache); see README.md.
 *
 *   pipelinebench <dump-dir> [options]
 *     --seq 3,17,40 | --seq-file F   which records (default: all, in dump order)
 *     --match TEXT                   only records whose "name (variant)" contains TEXT (repeatable: any)
 *     --repeat N                     create each selected pipeline N times (default 1)
 *     --nonce MODE                   none | string | const (default const): make every create's SPIR-V unique so neither
 *                                    the driver's in-memory nor its disk cache can hit (see README "coldness")
 *     --run-id TEXT                  part of the nonce (default: time + pid), so separate runs differ too
 *     --jobs N                       N threads creating concurrently (default 1); reports wall time
 *     --from-glsl                    compile each stage from the dump's glsl/<hash>.<stage>.glsl instead of its SPIR-V
 *     --glsl STAGE=FILE              compile STAGE (vert|frag|comp) of every selected record from FILE (A/B experiments)
 *     --spv STAGE=FILE               use FILE's SPIR-V for STAGE (spirv-opt variants, patched modules...)
 *     --nonce-scope pipeline|module  pipeline (default): every stage of every create unique; module: the nonce follows the
 *                                    SPIR-V content, so stages shared by pipelines of one run stay identical to the driver
 *     --glslang-time                 also time glslang on each stage's dumped GLSL (sequential, before creation)
 *     --glslang-args "ARGS"          extra glslang options for the three above (e.g. "-O": SPIRV-Tools optimised SPIR-V)
 *     --tools DIR                    folder with glslang (default: SGPU_TOOL_DIR or ../../.toolchain next to the exe)
 *     --cache                        use one VkPipelineCache for the run (default: VK_NULL_HANDLE, no app cache)
 *     --out FILE                     result lines (JSON) to FILE as well as stdout
 */
#include "core.h"
#include "cJSON.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#define PSAPI_VERSION 2
#include <psapi.h>

typedef struct record {
    uint32_t seq;
    cJSON*   json;
    double   dump_ms;      /* in-process create time in the recording run (-1 = none) */
} record;

typedef struct options {
    const char* dump;
    const char* seqs;
    const char* seq_file;
    const char* match[16];
    uint32_t    match_count;
    uint32_t    repeat, jobs;
    int         nonce;     /* 0 none, 1 string, 2 const */
    char        run_id[96];
    bool        from_glsl, glslang_time, cache;
    const char* glsl_stage[3];
    const char* glsl_file[3];
    uint32_t    glsl_count;
    const char* spv_stage[3];
    const char* spv_file[3];
    uint32_t    spv_count;
    bool        nonce_per_module;   /* --nonce-scope module: identical SPIR-V gets the same nonce within the run */
    char        tools[1024];
    const char* out;
    const char* glslang_args;   /* extra glslang options for --from-glsl / --glsl / --glslang-time, e.g. "-O" */
} options;

static options g_opt;
static sg_context* g_ctx;
static VkPipelineCache g_cache;
static FILE* g_out;
static SRWLOCK g_out_lock = SRWLOCK_INIT;

static double now_ms(void)
{
    static LARGE_INTEGER f;
    if (!f.QuadPart) QueryPerformanceFrequency(&f);
    LARGE_INTEGER c;
    QueryPerformanceCounter(&c);
    return (double)c.QuadPart * 1000.0 / (double)f.QuadPart;
}

/* process private bytes, sampled every 20 ms: the peak during a create (meaningful with --jobs 1) */
static volatile LONG64 g_mem_peak;
static size_t private_bytes(void)
{
    PROCESS_MEMORY_COUNTERS_EX pm = { .cb = sizeof pm };
    return GetProcessMemoryInfo(GetCurrentProcess(), (PROCESS_MEMORY_COUNTERS*)&pm, sizeof pm) ? pm.PrivateUsage : 0;
}
static DWORD WINAPI mem_sampler(LPVOID arg)
{
    (void)arg;
    for (;;) {
        LONG64 now = (LONG64)private_bytes(), peak = g_mem_peak;
        while (now > peak && InterlockedCompareExchange64(&g_mem_peak, now, peak) != peak) peak = g_mem_peak;
        Sleep(20);
    }
}

static void emit(sg_str* s)
{
    AcquireSRWLockExclusive(&g_out_lock);
    fputs(s->data, stdout);
    fputc('\n', stdout);
    fflush(stdout);
    if (g_out) { fputs(s->data, g_out); fputc('\n', g_out); fflush(g_out); }
    ReleaseSRWLockExclusive(&g_out_lock);
}

static void json_str(sg_str* s, const char* text)
{
    sg_str_append(s, "\"");
    for (const unsigned char* p = (const unsigned char*)(text ? text : ""); *p; p++) {
        if (*p == '"' || *p == '\\') sg_str_appendf(s, "\\%c", *p);
        else if (*p < 0x20) sg_str_appendf(s, "\\u%04x", *p);
        else sg_str_appendn(s, (const char*)p, 1);
    }
    sg_str_append(s, "\"");
}

static uint32_t jint(const cJSON* o, const char* k, uint32_t def)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, k);
    return cJSON_IsNumber(v) ? (uint32_t)v->valuedouble : def;
}
static float jfloat(const cJSON* o, const char* k)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, k);
    return cJSON_IsNumber(v) ? (float)v->valuedouble : 0.0f;
}
static const char* jstr(const cJSON* o, const char* k)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, k);
    return cJSON_IsString(v) ? v->valuestring : "";
}
static const cJSON* jobj(const cJSON* o, const char* k) { return cJSON_GetObjectItemCaseSensitive(o, k); }

/* ------------------------------------------------------------------ SPIR-V */

typedef struct spv_buf { uint32_t* w; size_t n; } spv_buf;

static bool spv_load(const char* path, spv_buf* out)
{
    size_t size = 0;
    char* data = sg_read_file(path, &size);
    if (!data || size < 20 || (size & 3) || *(uint32_t*)data != 0x07230203) { free(data); return false; }
    out->w = (uint32_t*)data;
    out->n = size / 4;
    return true;
}

/* Inserts `extra` words at word index `at`. */
static void spv_insert(spv_buf* s, size_t at, const uint32_t* extra, size_t count)
{
    uint32_t* w = malloc((s->n + count) * 4);
    memcpy(w, s->w, at * 4);
    memcpy(w + at, extra, count * 4);
    memcpy(w + at + count, s->w + at, (s->n - at) * 4);
    free(s->w);
    s->w = w;
    s->n += count;
}

/* A per-create nonce that changes the module bytes without changing what it computes.
   string: an OpString (debug section; some drivers may strip debug info before hashing)
   const:  an unused OpConstant of the module's 32-bit uint type (falls back to string when it has none) */
static void spv_nonce(spv_buf* s, int mode, const char* text)
{
    if (!mode) return;
    uint32_t bound = s->w[3];
    if (mode == 2) {
        for (size_t i = 5; i < s->n;) {
            uint32_t op = s->w[i] & 0xffff, len = s->w[i] >> 16;
            if (!len || i + len > s->n) break;
            if (op == 21 /* OpTypeInt */ && len == 4 && s->w[i + 2] == 32 && s->w[i + 3] == 0) {
                uint32_t value = (uint32_t)sg_hash64(text, strlen(text), 7) | 0x80000000u;
                uint32_t c[4] = { (4u << 16) | 43 /* OpConstant */, s->w[i + 1], bound, value };
                spv_insert(s, i + len, c, 4);
                s->w[3] = bound + 1;
                return;
            }
            i += len;
        }
    }
    /* OpString after the entry points / execution modes: the first instruction past layout sections 1-6 */
    size_t at = 5;
    for (size_t i = 5; i < s->n;) {
        uint32_t op = s->w[i] & 0xffff, len = s->w[i] >> 16;
        if (!len || i + len > s->n) break;
        if (op != 17 && op != 10 && op != 11 && op != 14 && op != 15 && op != 16 && op != 331) { at = i; break; }
        i += len;
    }
    size_t tl = strlen(text), sw = (tl + 4) / 4;
    uint32_t* ins = calloc(2 + sw, 4);
    ins[0] = (uint32_t)((2 + sw) << 16) | 7 /* OpString */;
    ins[1] = bound;
    memcpy(ins + 2, text, tl);
    spv_insert(s, at, ins, 2 + sw);
    free(ins);
    s->w[3] = bound + 1;
}

static const char* glslang_path(void)
{
    static char path[1100];
    if (!path[0] && !sg_find_tool(g_opt.tools, "glslang", path, sizeof path)) path[0] = 0;
    return path;
}

/* glslang the way the engine runs it (compile.c: -V --target-env vulkan1.3 -S stage), timed including process start */
static bool glsl_compile(const char* src_path, const char* stage, spv_buf* out, double* ms, char* err, size_t errcap)
{
    const char* glslang = glslang_path();
    if (!glslang[0]) { snprintf(err, errcap, "glslang not found under %s", g_opt.tools); return false; }
    char tmp[MAX_PATH], out_path[MAX_PATH + 64];
    GetTempPathA(MAX_PATH, tmp);
    static volatile LONG seq;
    snprintf(out_path, sizeof out_path, "%ssgpu_pipelinebench_%lu_%ld.spv", tmp, (unsigned long)GetCurrentProcessId(),
             (long)InterlockedIncrement(&seq));
    char cmd[4096];
    snprintf(cmd, sizeof cmd, "\"%s\" -V --target-env vulkan1.3 %s -S %s -o \"%s\" \"%s\"", glslang,
             g_opt.glslang_args ? g_opt.glslang_args : "", stage, out_path, src_path);
    char* output = NULL;
    double t0 = now_ms();
    int code = sg_run_process(cmd, &output);
    *ms = now_ms() - t0;
    bool ok = code == 0 && spv_load(out_path, out);
    if (!ok) snprintf(err, errcap, "glslang failed (%d): %.1500s", code, output ? output : "");
    free(output);
    sg_delete_file(out_path);
    return ok;
}

/* ------------------------------------------------------------------ layouts */

static VkDescriptorSetLayout make_set_layout(const cJSON* j, bool push)
{
    const cJSON* bs = jobj(j, "bindings");
    uint32_t n = (uint32_t)cJSON_GetArraySize(bs);
    VkDescriptorSetLayoutBinding b[64];
    VkDescriptorBindingFlags bf[64];
    bool any_flags = false;
    if (n > 64) n = 64;
    for (uint32_t i = 0; i < n; i++) {
        const cJSON* a = cJSON_GetArrayItem(bs, (int)i);
        b[i] = (VkDescriptorSetLayoutBinding){
            .binding = (uint32_t)cJSON_GetArrayItem(a, 0)->valuedouble,
            .descriptorType = (VkDescriptorType)cJSON_GetArrayItem(a, 1)->valuedouble,
            .descriptorCount = (uint32_t)cJSON_GetArrayItem(a, 2)->valuedouble,
            .stageFlags = (VkShaderStageFlags)cJSON_GetArrayItem(a, 3)->valuedouble,
        };
        bf[i] = (VkDescriptorBindingFlags)cJSON_GetArrayItem(a, 4)->valuedouble;
        any_flags |= bf[i] != 0;
    }
    VkDescriptorSetLayoutBindingFlagsCreateInfo bfi = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_BINDING_FLAGS_CREATE_INFO,
                                                       .bindingCount = n, .pBindingFlags = bf };
    VkDescriptorSetLayoutCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO, .pNext = any_flags ? &bfi : NULL,
                                           .flags = jint(j, "flags", push ? VK_DESCRIPTOR_SET_LAYOUT_CREATE_PUSH_DESCRIPTOR_BIT_KHR : 0),
                                           .bindingCount = n, .pBindings = b };
    VkDescriptorSetLayout l = VK_NULL_HANDLE;
    if (vkCreateDescriptorSetLayout(g_ctx->device, &ci, NULL, &l) != VK_SUCCESS) return VK_NULL_HANDLE;
    return l;
}

/* ------------------------------------------------------------------ one create */

typedef struct stage_src {
    char     stage[8];
    char     entry[64];
    char     spv_hash[24];
    spv_buf  spv;
    double   glslang_ms;    /* -1 = not run */
    size_t   glsl_bytes;
    int      glsl_matches;  /* --glslang-time: 1 = recompiled SPIR-V identical to the dump's, 0 = differs, -1 = n/a */
    char     error[1600];
    const char* source;     /* "dump", "glsl" or "spv-file" */
} stage_src;

static bool load_stages(const record* r, stage_src* st, uint32_t* count)
{
    const cJSON* stages = jobj(r->json, "stages");
    *count = (uint32_t)cJSON_GetArraySize(stages);
    if (*count > 2) *count = 2;
    for (uint32_t i = 0; i < *count; i++) {
        const cJSON* s = cJSON_GetArrayItem(stages, (int)i);
        stage_src* x = &st[i];
        memset(x, 0, sizeof *x);
        x->glslang_ms = -1.0;
        x->glsl_matches = -1;
        snprintf(x->stage, sizeof x->stage, "%s", jstr(s, "stage"));
        snprintf(x->entry, sizeof x->entry, "%s", jstr(s, "entry"));
        snprintf(x->spv_hash, sizeof x->spv_hash, "%s", jstr(s, "spv"));
        char rel[128], path[1200], glsl[1200];
        snprintf(rel, sizeof rel, "spv/%s.spv", x->spv_hash);
        sg_path_join(path, sizeof path, g_opt.dump, rel);
        snprintf(rel, sizeof rel, "glsl/%s.%s.glsl", x->spv_hash, x->stage);
        sg_path_join(glsl, sizeof glsl, g_opt.dump, rel);
        const char* override = NULL, *spv_override = NULL;
        for (uint32_t k = 0; k < g_opt.glsl_count; k++) if (strcmp(g_opt.glsl_stage[k], x->stage) == 0) override = g_opt.glsl_file[k];
        for (uint32_t k = 0; k < g_opt.spv_count; k++) if (strcmp(g_opt.spv_stage[k], x->stage) == 0) spv_override = g_opt.spv_file[k];
        bool have_glsl = sg_file_exists(glsl);
        if (have_glsl) { size_t n = 0; free(sg_read_file(glsl, &n)); x->glsl_bytes = n; }
        x->source = spv_override ? "spv-file" : (override || g_opt.from_glsl) ? "glsl" : "dump";
        if (spv_override) {
            if (!spv_load(spv_override, &x->spv)) { snprintf(x->error, sizeof x->error, "can't read SPIR-V %s", spv_override); return false; }
        } else if (override || g_opt.from_glsl) {
            const char* src = override ? override : glsl;
            if (!override && !have_glsl) { snprintf(x->error, sizeof x->error, "no dumped GLSL for %s %s", x->spv_hash, x->stage); return false; }
            if (!glsl_compile(src, x->stage, &x->spv, &x->glslang_ms, x->error, sizeof x->error)) return false;
            if (override) { size_t n = 0; free(sg_read_file(override, &n)); x->glsl_bytes = n; }
            else {
                spv_buf d = { 0 };
                if (spv_load(path, &d)) { x->glsl_matches = d.n == x->spv.n && memcmp(d.w, x->spv.w, d.n * 4) == 0; free(d.w); }
            }
        } else {
            if (!spv_load(path, &x->spv)) { snprintf(x->error, sizeof x->error, "can't read %s", path); return false; }
            if (g_opt.glslang_time && have_glsl) {
                spv_buf c = { 0 };
                if (glsl_compile(glsl, x->stage, &c, &x->glslang_ms, x->error, sizeof x->error)) {
                    x->glsl_matches = c.n == x->spv.n && memcmp(c.w, x->spv.w, c.n * 4) == 0;
                    free(c.w);
                }
                x->error[0] = 0;
            }
        }
    }
    return true;
}

static VkShaderStageFlagBits stage_bit(const char* s)
{
    return strcmp(s, "vert") == 0 ? VK_SHADER_STAGE_VERTEX_BIT : strcmp(s, "frag") == 0 ? VK_SHADER_STAGE_FRAGMENT_BIT
                                                                                          : VK_SHADER_STAGE_COMPUTE_BIT;
}

static void replay(const record* r, uint32_t iter, uint32_t worker)
{
    const cJSON* j = r->json;
    stage_src st[2];
    memset(st, 0, sizeof st);
    uint32_t sc = 0;
    sg_str out = { 0 };
    sg_str_appendf(&out, "{\"seq\":%u,\"iter\":%u,\"worker\":%u,\"kind\":\"%s\",\"name\":", r->seq, iter, worker, jstr(j, "kind"));
    json_str(&out, jstr(j, "name"));
    sg_str_append(&out, ",\"variant\":");
    json_str(&out, jstr(j, "variant"));
    if (!load_stages(r, st, &sc)) {
        const char* error = "load failed";
        for (uint32_t i = 0; i < sc; i++) if (st[i].error[0]) { error = st[i].error; break; }
        sg_str_append(&out, ",\"error\":");
        json_str(&out, error);
        sg_str_append(&out, "}");
        emit(&out);
        sg_str_free(&out);
        for (uint32_t i = 0; i < sc; i++) free(st[i].spv.w);
        return;
    }
    char nonce[256];
    for (uint32_t i = 0; i < sc; i++) {
        if (g_opt.nonce_per_module)
            snprintf(nonce, sizeof nonce, "sgpu-pipelinebench %s module %016llx iter %u", g_opt.run_id,
                     (unsigned long long)sg_hash64(st[i].spv.w, st[i].spv.n * 4, 0), iter);
        else snprintf(nonce, sizeof nonce, "sgpu-pipelinebench %s seq %u iter %u stage %s", g_opt.run_id, r->seq, iter, st[i].stage);
        spv_nonce(&st[i].spv, g_opt.nonce, nonce);
    }
    VkDevice dev = g_ctx->device;
    VkDescriptorSetLayout set0 = make_set_layout(jobj(j, "set0"), true);
    const cJSON* s1 = jobj(j, "set1");
    VkDescriptorSetLayout set1 = cJSON_IsObject(s1) ? make_set_layout(s1, false) : VK_NULL_HANDLE;
    const cJSON* push = jobj(j, "push");
    VkPushConstantRange pr = { 0 };
    if (cJSON_IsObject(push)) pr = (VkPushConstantRange){ jint(push, "stages", 0), jint(push, "offset", 0), jint(push, "size", 0) };
    VkDescriptorSetLayout sets[2] = { set0, set1 };
    VkPipelineLayoutCreateInfo lci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO, .setLayoutCount = set1 ? 2 : 1,
                                       .pSetLayouts = sets, .pushConstantRangeCount = pr.size ? 1 : 0, .pPushConstantRanges = &pr };
    VkPipelineLayout layout = VK_NULL_HANDLE;
    vkCreatePipelineLayout(dev, &lci, NULL, &layout);
    VkShaderModule mods[2] = { 0 };
    VkPipelineShaderStageCreateInfo stages[2];
    for (uint32_t i = 0; i < sc; i++) {
        VkShaderModuleCreateInfo mci = { .sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO, .codeSize = st[i].spv.n * 4, .pCode = st[i].spv.w };
        vkCreateShaderModule(dev, &mci, NULL, &mods[i]);
        stages[i] = (VkPipelineShaderStageCreateInfo){ .sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO,
                                                       .stage = stage_bit(st[i].stage), .module = mods[i], .pName = st[i].entry };
    }
    VkPipelineCreationFeedback fb = { 0 }, sfb[2] = { 0 };
    VkPipelineCreationFeedbackCreateInfo fci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_CREATION_FEEDBACK_CREATE_INFO,
                                                 .pPipelineCreationFeedback = &fb, .pipelineStageCreationFeedbackCount = sc,
                                                 .pPipelineStageCreationFeedbacks = sfb };
    VkPipeline pipe = VK_NULL_HANDLE;
    VkResult vr;
    double t0, t1;
    size_t mem_before = private_bytes();
    InterlockedExchange64(&g_mem_peak, (LONG64)mem_before);
    if (strcmp(jstr(j, "kind"), "compute") == 0) {
        VkComputePipelineCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO, .pNext = &fci,
                                           .flags = jint(j, "flags", 0) | sg_shader_stats_flags(g_ctx), .stage = stages[0], .layout = layout };
        t0 = now_ms();
        vr = vkCreateComputePipelines(dev, g_cache, 1, &ci, NULL, &pipe);
        t1 = now_ms();
    } else {
        const cJSON* ia = jobj(j, "ia"), *vpj = jobj(j, "vp"), *rsj = jobj(j, "rs"), *msj = jobj(j, "ms"), *dsj = jobj(j, "ds"),
                   *cbj = jobj(j, "cb"), *dyj = jobj(j, "dyn"), *rj = jobj(j, "rendering");
        VkPipelineVertexInputStateCreateInfo vi = { .sType = VK_STRUCTURE_TYPE_PIPELINE_VERTEX_INPUT_STATE_CREATE_INFO };
        VkPipelineInputAssemblyStateCreateInfo ias = { .sType = VK_STRUCTURE_TYPE_PIPELINE_INPUT_ASSEMBLY_STATE_CREATE_INFO,
                                                       .topology = jint(ia, "topology", 3), .primitiveRestartEnable = jint(ia, "restart", 0) };
        VkPipelineViewportStateCreateInfo vp = { .sType = VK_STRUCTURE_TYPE_PIPELINE_VIEWPORT_STATE_CREATE_INFO,
                                                 .viewportCount = jint(vpj, "viewports", 1), .scissorCount = jint(vpj, "scissors", 1) };
        VkPipelineRasterizationStateCreateInfo rs = {
            .sType = VK_STRUCTURE_TYPE_PIPELINE_RASTERIZATION_STATE_CREATE_INFO,
            .depthClampEnable = jint(rsj, "depthClamp", 0), .rasterizerDiscardEnable = jint(rsj, "discard", 0),
            .polygonMode = jint(rsj, "polygon", 0), .cullMode = jint(rsj, "cull", 0), .frontFace = jint(rsj, "front", 0),
            .depthBiasEnable = jint(rsj, "depthBias", 0), .depthBiasConstantFactor = jfloat(rsj, "biasConstant"),
            .depthBiasClamp = jfloat(rsj, "biasClamp"), .depthBiasSlopeFactor = jfloat(rsj, "biasSlope"), .lineWidth = jfloat(rsj, "lineWidth"),
        };
        VkPipelineMultisampleStateCreateInfo ms = { .sType = VK_STRUCTURE_TYPE_PIPELINE_MULTISAMPLE_STATE_CREATE_INFO,
                                                    .rasterizationSamples = jint(msj, "samples", 1), .sampleShadingEnable = jint(msj, "sampleShading", 0),
                                                    .alphaToCoverageEnable = jint(msj, "alphaToCoverage", 0) };
        VkPipelineDepthStencilStateCreateInfo ds = { .sType = VK_STRUCTURE_TYPE_PIPELINE_DEPTH_STENCIL_STATE_CREATE_INFO,
                                                     .depthTestEnable = jint(dsj, "test", 0), .depthWriteEnable = jint(dsj, "write", 0),
                                                     .depthCompareOp = jint(dsj, "compare", 0), .depthBoundsTestEnable = jint(dsj, "bounds", 0),
                                                     .stencilTestEnable = jint(dsj, "stencil", 0) };
        VkPipelineColorBlendAttachmentState att[8];
        const cJSON* atts = jobj(cbj, "attachments");
        uint32_t na = (uint32_t)cJSON_GetArraySize(atts);
        if (na > 8) na = 8;
        for (uint32_t i = 0; i < na; i++) {
            const cJSON* a = cJSON_GetArrayItem(atts, (int)i);
#define A(k) (uint32_t)cJSON_GetArrayItem(a, k)->valuedouble
            att[i] = (VkPipelineColorBlendAttachmentState){ A(0), A(1), A(2), A(3), A(4), A(5), A(6), A(7) };
#undef A
        }
        VkPipelineColorBlendStateCreateInfo cb = { .sType = VK_STRUCTURE_TYPE_PIPELINE_COLOR_BLEND_STATE_CREATE_INFO,
                                                   .logicOpEnable = jint(cbj, "logicOpEnable", 0), .logicOp = jint(cbj, "logicOp", 0),
                                                   .attachmentCount = na, .pAttachments = att };
        VkDynamicState dyn[16];
        uint32_t nd = (uint32_t)cJSON_GetArraySize(dyj);
        if (nd > 16) nd = 16;
        for (uint32_t i = 0; i < nd; i++) dyn[i] = (VkDynamicState)cJSON_GetArrayItem(dyj, (int)i)->valuedouble;
        VkPipelineDynamicStateCreateInfo dy = { .sType = VK_STRUCTURE_TYPE_PIPELINE_DYNAMIC_STATE_CREATE_INFO, .dynamicStateCount = nd, .pDynamicStates = dyn };
        VkFormat colors[8];
        const cJSON* cj = jobj(rj, "colors");
        uint32_t nc = (uint32_t)cJSON_GetArraySize(cj);
        if (nc > 8) nc = 8;
        for (uint32_t i = 0; i < nc; i++) colors[i] = (VkFormat)cJSON_GetArrayItem(cj, (int)i)->valuedouble;
        VkPipelineRenderingCreateInfo rci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_RENDERING_CREATE_INFO, .pNext = &fci,
                                              .viewMask = jint(rj, "viewMask", 0), .colorAttachmentCount = nc, .pColorAttachmentFormats = colors,
                                              .depthAttachmentFormat = jint(rj, "depth", 0), .stencilAttachmentFormat = jint(rj, "stencil", 0) };
        VkGraphicsPipelineCreateInfo ci = {
            .sType = VK_STRUCTURE_TYPE_GRAPHICS_PIPELINE_CREATE_INFO, .pNext = &rci, .flags = jint(j, "flags", 0) | sg_shader_stats_flags(g_ctx),
            .stageCount = sc, .pStages = stages, .pVertexInputState = &vi, .pInputAssemblyState = &ias, .pViewportState = &vp,
            .pRasterizationState = &rs, .pMultisampleState = &ms, .pDepthStencilState = &ds, .pColorBlendState = &cb,
            .pDynamicState = &dy, .layout = layout,
        };
        t0 = now_ms();
        vr = vkCreateGraphicsPipelines(dev, g_cache, 1, &ci, NULL, &pipe);
        t1 = now_ms();
    }
    sg_str_appendf(&out, ",\"ms\":%.3f,\"result\":%d,\"dump_ms\":%.3f,\"peak_private_mb\":%.0f,\"private_before_mb\":%.0f", t1 - t0,
                   (int)vr, r->dump_ms, (double)g_mem_peak / 1048576.0, (double)mem_before / 1048576.0);
    if (fb.flags & VK_PIPELINE_CREATION_FEEDBACK_VALID_BIT) {
        sg_str_appendf(&out, ",\"feedback\":{\"flags\":%u,\"ms\":%.3f,\"stages\":[", (unsigned)fb.flags, (double)fb.duration / 1e6);
        for (uint32_t i = 0; i < sc; i++)
            sg_str_appendf(&out, "%s{\"stage\":\"%s\",\"flags\":%u,\"ms\":%.3f}", i ? "," : "", st[i].stage, (unsigned)sfb[i].flags,
                           (sfb[i].flags & VK_PIPELINE_CREATION_FEEDBACK_VALID_BIT) ? (double)sfb[i].duration / 1e6 : -1.0);
        sg_str_append(&out, "]}");
    }
    sg_str_append(&out, ",\"stages\":[");
    for (uint32_t i = 0; i < sc; i++) {
        sg_str_appendf(&out, "%s{\"stage\":\"%s\",\"spv\":\"%s\",\"source\":\"%s\",\"spv_bytes\":%zu,\"glsl_bytes\":%zu", i ? "," : "",
                       st[i].stage, st[i].spv_hash, st[i].source ? st[i].source : "dump", st[i].spv.n * 4, st[i].glsl_bytes);
        if (st[i].glslang_ms >= 0) sg_str_appendf(&out, ",\"glslang_ms\":%.3f", st[i].glslang_ms);
        if (st[i].glsl_matches >= 0) sg_str_appendf(&out, ",\"glsl_reproduces_spv\":%s", st[i].glsl_matches ? "true" : "false");
        sg_str_append(&out, "}");
    }
    sg_str_append(&out, "]");
    /* SGPU_SHADER_STATS set: the driver's per-executable statistics (registers, binary size, local memory...) */
    if (g_ctx->core->pipeline_stats && pipe) {
        sg_str_append(&out, ",\"stats\":");
        sg_shader_stats_json(g_ctx, pipe, &out);
    }
    sg_str_append(&out, "}");
    emit(&out);
    sg_str_free(&out);
    if (pipe) vkDestroyPipeline(dev, pipe, NULL);
    for (uint32_t i = 0; i < sc; i++) { if (mods[i]) vkDestroyShaderModule(dev, mods[i], NULL); free(st[i].spv.w); }
    vkDestroyPipelineLayout(dev, layout, NULL);
    vkDestroyDescriptorSetLayout(dev, set0, NULL);
    if (set1) vkDestroyDescriptorSetLayout(dev, set1, NULL);
}

/* ------------------------------------------------------------------ driver warm-up and work queue */

/* The first pipeline of a process pays one-time compiler initialisation; spend it on a trivial module. */
static void warm_up(void)
{
    sg_spirv stub;
    sg_pipeline_dump_stub_spirv(VK_SHADER_STAGE_COMPUTE_BIT, &stub);
    spv_buf s = { malloc(stub.bytes), stub.bytes / 4 };
    memcpy(s.w, stub.words, stub.bytes);
    char nonce[160];
    snprintf(nonce, sizeof nonce, "sgpu-pipelinebench warm-up %s", g_opt.run_id);
    spv_nonce(&s, 1, nonce);
    VkShaderModuleCreateInfo mci = { .sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO, .codeSize = s.n * 4, .pCode = s.w };
    VkShaderModule m;
    vkCreateShaderModule(g_ctx->device, &mci, NULL, &m);
    VkPipelineLayoutCreateInfo lci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO };
    VkPipelineLayout l;
    vkCreatePipelineLayout(g_ctx->device, &lci, NULL, &l);
    VkComputePipelineCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO,
        .stage = { .sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO, .stage = VK_SHADER_STAGE_COMPUTE_BIT, .module = m, .pName = "main" },
        .layout = l };
    VkPipeline p = VK_NULL_HANDLE;
    double t0 = now_ms();
    vkCreateComputePipelines(g_ctx->device, VK_NULL_HANDLE, 1, &ci, NULL, &p);
    fprintf(stderr, "[pipelinebench] warm-up pipeline %.1f ms\n", now_ms() - t0);
    if (p) vkDestroyPipeline(g_ctx->device, p, NULL);
    vkDestroyPipelineLayout(g_ctx->device, l, NULL);
    vkDestroyShaderModule(g_ctx->device, m, NULL);
    free(s.w);
}

typedef struct work { const record* r; uint32_t iter; } work;
static work* g_work;
static uint32_t g_work_count;
static volatile LONG g_next = -1;

static DWORD WINAPI worker_main(LPVOID arg)
{
    uint32_t id = (uint32_t)(uintptr_t)arg;
    for (;;) {
        LONG i = InterlockedIncrement(&g_next);
        if (i >= (LONG)g_work_count) return 0;
        replay(g_work[i].r, g_work[i].iter, id);
    }
}

/* ------------------------------------------------------------------ main */

static bool selected(const record* r, const uint32_t* seqs, uint32_t nseq)
{
    if (nseq) {
        bool hit = false;
        for (uint32_t i = 0; i < nseq && !hit; i++) hit = seqs[i] == r->seq;
        if (!hit) return false;
    }
    if (!g_opt.match_count) return true;
    char label[400];
    snprintf(label, sizeof label, "%s (%s)", jstr(r->json, "name"), jstr(r->json, "variant"));
    for (uint32_t i = 0; i < g_opt.match_count; i++) if (strstr(label, g_opt.match[i])) return true;
    return false;
}

static uint32_t parse_seqs(const char* text, uint32_t* out, uint32_t cap)
{
    uint32_t n = 0;
    for (const char* p = text; p && *p && n < cap;) {
        while (*p && (*p < '0' || *p > '9')) p++;
        if (!*p) break;
        out[n++] = (uint32_t)strtoul(p, (char**)&p, 10);
    }
    return n;
}

static int usage(void)
{
    fprintf(stderr, "usage: pipelinebench <dump-dir> [--seq LIST|--seq-file F] [--match TEXT]... [--repeat N] [--nonce none|string|const]\n"
                    "       [--run-id TEXT] [--jobs N] [--from-glsl] [--glsl STAGE=FILE] [--spv STAGE=FILE] [--nonce-scope pipeline|module] [--glslang-time] [--glslang-args ARGS] [--tools DIR] [--cache] [--out FILE]\n");
    return 2;
}

int main(int argc, char** argv)
{
    if (argc < 2) return usage();
    g_opt.dump = argv[1];
    g_opt.repeat = 1;
    g_opt.jobs = 1;
    g_opt.nonce = 2;
    snprintf(g_opt.run_id, sizeof g_opt.run_id, "%llu-%lu", (unsigned long long)GetTickCount64(), (unsigned long)GetCurrentProcessId());
    const char* env_tools = getenv("SGPU_TOOL_DIR");
    if (env_tools && env_tools[0]) snprintf(g_opt.tools, sizeof g_opt.tools, "%s", env_tools);
    else {
        char exe[1024], dir[1024];
        GetModuleFileNameA(NULL, exe, sizeof exe);
        sg_path_dir(exe, dir, sizeof dir);
        snprintf(g_opt.tools, sizeof g_opt.tools, "%s/../../../.toolchain", dir);   /* tests/out/pipelinebench/x.exe */
    }
    for (int i = 2; i < argc; i++) {
        const char* a = argv[i];
        const char* v = i + 1 < argc ? argv[i + 1] : NULL;
#define NEED() do { if (!v) return usage(); i++; } while (0)
        if (!strcmp(a, "--seq")) { NEED(); g_opt.seqs = v; }
        else if (!strcmp(a, "--seq-file")) { NEED(); g_opt.seq_file = v; }
        else if (!strcmp(a, "--match")) { NEED(); if (g_opt.match_count < 16) g_opt.match[g_opt.match_count++] = v; }
        else if (!strcmp(a, "--repeat")) { NEED(); g_opt.repeat = (uint32_t)atoi(v); }
        else if (!strcmp(a, "--jobs")) { NEED(); g_opt.jobs = (uint32_t)atoi(v); }
        else if (!strcmp(a, "--nonce")) { NEED(); g_opt.nonce = !strcmp(v, "none") ? 0 : !strcmp(v, "string") ? 1 : 2; }
        else if (!strcmp(a, "--run-id")) { NEED(); snprintf(g_opt.run_id, sizeof g_opt.run_id, "%s", v); }
        else if (!strcmp(a, "--from-glsl")) g_opt.from_glsl = true;
        else if (!strcmp(a, "--glslang-time")) g_opt.glslang_time = true;
        else if (!strcmp(a, "--cache")) g_opt.cache = true;
        else if (!strcmp(a, "--tools")) { NEED(); snprintf(g_opt.tools, sizeof g_opt.tools, "%s", v); }
        else if (!strcmp(a, "--out")) { NEED(); g_opt.out = v; }
        else if (!strcmp(a, "--glslang-args")) { NEED(); g_opt.glslang_args = v; }
        else if (!strcmp(a, "--nonce-scope")) { NEED(); g_opt.nonce_per_module = !strcmp(v, "module"); }
        else if (!strcmp(a, "--spv")) {
            NEED();
            const char* eq = strchr(v, '=');
            if (!eq || eq - v > 4 || g_opt.spv_count >= 3) return usage();
            static char sstages[3][8];
            snprintf(sstages[g_opt.spv_count], 8, "%.*s", (int)(eq - v), v);
            g_opt.spv_stage[g_opt.spv_count] = sstages[g_opt.spv_count];
            g_opt.spv_file[g_opt.spv_count++] = eq + 1;
        }
        else if (!strcmp(a, "--glsl")) {
            NEED();
            const char* eq = strchr(v, '=');
            if (!eq || eq - v > 4 || g_opt.glsl_count >= 3) return usage();
            static char stages[3][8];
            snprintf(stages[g_opt.glsl_count], 8, "%.*s", (int)(eq - v), v);
            g_opt.glsl_stage[g_opt.glsl_count] = stages[g_opt.glsl_count];
            g_opt.glsl_file[g_opt.glsl_count++] = eq + 1;
        } else return usage();
#undef NEED
    }
    if (g_opt.repeat < 1) g_opt.repeat = 1;
    if (g_opt.jobs < 1) g_opt.jobs = 1;

    char path[1200];
    sg_path_join(path, sizeof path, g_opt.dump, "pipelines.jsonl");
    size_t size = 0;
    char* text = sg_read_file(path, &size);
    if (!text) { fprintf(stderr, "can't read %s\n", path); return 1; }
    uint32_t cap = 1024, count = 0;
    record* recs = calloc(cap, sizeof *recs);
    for (char* line = text; line && *line;) {
        char* nl = strchr(line, '\n');
        if (nl) *nl = 0;
        cJSON* j = cJSON_Parse(line);
        if (j) {
            const char* ev = jstr(j, "event");
            if (!strcmp(ev, "pipeline")) {
                if (count == cap) { cap *= 2; recs = realloc(recs, cap * sizeof *recs); }
                recs[count++] = (record){ jint(j, "seq", 0), j, -1.0 };
                j = NULL;
            } else if (!strcmp(ev, "created")) {
                uint32_t seq = jint(j, "seq", 0);
                for (uint32_t i = count; i-- > 0;) if (recs[i].seq == seq) { recs[i].dump_ms = cJSON_GetObjectItem(j, "ms")->valuedouble; break; }
            }
            cJSON_Delete(j);
        }
        line = nl ? nl + 1 : NULL;
    }
    static uint32_t seqs[65536];
    uint32_t nseq = 0;
    if (g_opt.seqs) nseq = parse_seqs(g_opt.seqs, seqs, 65536);
    if (g_opt.seq_file) {
        char* st = sg_read_file(g_opt.seq_file, NULL);
        if (!st) { fprintf(stderr, "can't read %s\n", g_opt.seq_file); return 1; }
        nseq += parse_seqs(st, seqs + nseq, 65536 - nseq);
        free(st);
    }
    /* order: as listed in --seq (so a caller can sort), else dump order */
    g_work = calloc((size_t)count * g_opt.repeat + 1, sizeof *g_work);
    if (nseq) {
        for (uint32_t k = 0; k < nseq; k++)
            for (uint32_t i = 0; i < count; i++)
                if (recs[i].seq == seqs[k] && selected(&recs[i], NULL, 0) && selected(&recs[i], seqs + k, 1))
                    for (uint32_t it = 0; it < g_opt.repeat; it++) g_work[g_work_count++] = (work){ &recs[i], it };
    } else {
        for (uint32_t i = 0; i < count; i++)
            if (selected(&recs[i], NULL, 0))
                for (uint32_t it = 0; it < g_opt.repeat; it++) g_work[g_work_count++] = (work){ &recs[i], it };
    }
    /* repeats of one record back to back (a warm second create shows up right next to the cold first) */
    fprintf(stderr, "[pipelinebench] %u records in dump, %u creates selected, nonce %s, jobs %u, run %s\n", count, g_work_count,
            g_opt.nonce == 0 ? "none" : g_opt.nonce == 1 ? "string" : "const", g_opt.jobs, g_opt.run_id);

    sg_context_desc cd = { .size = sizeof cd, .flags = SG_CONTEXT_HEADLESS };
    if (sg_context_create(&cd, &g_ctx) != SG_OK) { fprintf(stderr, "context: %s\n", sg_last_error()); return 1; }
    fprintf(stderr, "[pipelinebench] device %s, driver %u.%u (raw 0x%08x)\n", g_ctx->device_name,
            (g_ctx->props.driverVersion >> 22) & 0x3ff, (g_ctx->props.driverVersion >> 14) & 0xff, g_ctx->props.driverVersion);
    if (g_opt.cache) {
        VkPipelineCacheCreateInfo pci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO };
        vkCreatePipelineCache(g_ctx->device, &pci, NULL, &g_cache);
    }
    if (g_opt.out) g_out = fopen(g_opt.out, "ab");
    warm_up();
    CloseHandle(CreateThread(NULL, 0, mem_sampler, NULL, 0, NULL));

    double t0 = now_ms();
    if (g_opt.jobs == 1) worker_main((LPVOID)0);
    else {
        HANDLE th[64];
        uint32_t n = g_opt.jobs > 64 ? 64 : g_opt.jobs;
        for (uint32_t i = 0; i < n; i++) th[i] = CreateThread(NULL, 0, worker_main, (LPVOID)(uintptr_t)i, 0, NULL);
        WaitForMultipleObjects(n, th, TRUE, INFINITE);
        for (uint32_t i = 0; i < n; i++) CloseHandle(th[i]);
    }
    double wall = now_ms() - t0;
    sg_str s = { 0 };
    sg_str_appendf(&s, "{\"summary\":true,\"creates\":%u,\"jobs\":%u,\"wall_ms\":%.3f,\"nonce\":\"%s\",\"run_id\":\"%s\",\"device\":", g_work_count,
                   g_opt.jobs, wall, g_opt.nonce == 0 ? "none" : g_opt.nonce == 1 ? "string" : "const", g_opt.run_id);
    json_str(&s, g_ctx->device_name);
    sg_str_appendf(&s, ",\"driver\":%u}", g_ctx->props.driverVersion);
    emit(&s);
    sg_str_free(&s);
    if (g_out) fclose(g_out);
    if (g_cache) vkDestroyPipelineCache(g_ctx->device, g_cache, NULL);
    sg_context_destroy(g_ctx);
    for (uint32_t i = 0; i < count; i++) cJSON_Delete(recs[i].json);
    free(recs);
    free(text);
    free(g_work);
    return 0;
}
