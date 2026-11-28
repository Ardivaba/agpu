/* shader_stats.c — opt-in driver statistics of every pipeline (VK_KHR_pipeline_executable_properties).
 *
 *   SGPU_SHADER_STATS=<file>      enable the extension's pipelineExecutableInfo feature, create every pipeline with
 *                                 VK_PIPELINE_CREATE_CAPTURE_STATISTICS_BIT_KHR and append one JSON line per pipeline
 *                                 to <file>. Off when unset: one cached getenv, no flag, no extension.
 *   SGPU_SHADER_STATS_IR=1        also capture the driver's internal representations (when it offers any) into
 *                                 <file>.ir/<seq>.<label>.<variant>.<executable>.<ir>.txt
 *
 * Lines:
 *   {"event":"device", name, driver, vendor, sm_count, warps_per_sm, subgroup_size, max_regs_per_sm...}   once
 *   {"event":"stat", name, description}                once per statistic name the driver reports
 *   {"event":"pipeline", seq, label, variant, kind, create_ms, cache_hit, stages:[{stage, spv, spv_bytes, ms}],
 *    executables:[{name, description, stages, subgroup_size, stats:{name: value}, ir:[file...]}]}
 *
 * The label is whatever the creating thread named last through sg_pipeline_dump_label (component pass + variant). The
 * stages' "spv" is the same content hash as the pipeline dump's (sg_hash64), so stats join with a dump by SPIR-V.
 * tests/shaderstats/report.mjs turns this file + an SGPU_GPU_PROFILE log into occupancy and ranked findings.
 */
#include "core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

static INIT_ONCE g_once = INIT_ONCE_STATIC_INIT;
static SRWLOCK   g_lock = SRWLOCK_INIT;
static char      g_path[1024];
static bool      g_ir;
static bool      g_device_written;
static uint32_t  g_seq;
static FILE*     g_file;
static double    g_t0;
#define MAX_STAT_NAMES 64
static char      g_stat_names[MAX_STAT_NAMES][VK_MAX_DESCRIPTION_SIZE];
static uint32_t  g_stat_name_count;
static _Thread_local char g_label[192], g_variant[48];

static BOOL CALLBACK init_once(PINIT_ONCE once, PVOID param, PVOID* ctx)
{
    (void)once; (void)param; (void)ctx;
    const char* p = getenv("SGPU_SHADER_STATS");
    if (p && p[0]) {
        snprintf(g_path, sizeof g_path, "%s", p);
        char dir[1024];
        sg_path_dir(g_path, dir, sizeof dir);
        if (dir[0]) sg_mkdirs(dir);
        const char* ir = getenv("SGPU_SHADER_STATS_IR");
        g_ir = ir && ir[0] == '1';
        g_t0 = sg_time_seconds();
    }
    return TRUE;
}

bool sg_shader_stats_on(void)
{
    InitOnceExecuteOnce(&g_once, init_once, NULL, NULL);
    return g_path[0] != 0;
}

void sg_shader_stats_label(const char* name, const char* variant)
{
    /* always kept (two short copies per pipeline): the -O autotune names its decisions with it too */
    snprintf(g_label, sizeof g_label, "%s", name ? name : "");
    snprintf(g_variant, sizeof g_variant, "%s", variant ? variant : "");
}

const char* sg_shader_stats_current_label(void)
{
    static _Thread_local char both[256];
    snprintf(both, sizeof both, "%s (%s)", g_label[0] ? g_label : "unlabeled", g_variant);
    return both;
}

VkPipelineCreateFlags sg_shader_stats_flags(sg_context* ctx)
{
    if (!ctx->core->pipeline_stats) return 0;
    /* always the same flags while the extension is on, so VkPipelineCache entries stay valid across runs */
    return VK_PIPELINE_CREATE_CAPTURE_STATISTICS_BIT_KHR | (g_ir ? VK_PIPELINE_CREATE_CAPTURE_INTERNAL_REPRESENTATIONS_BIT_KHR : 0);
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

static void write_line_locked(sg_str* s)
{
    if (!g_file) g_file = fopen(g_path, "ab");
    if (!g_file) return;
    fwrite(s->data, 1, s->len, g_file);
    fputc('\n', g_file);
    fflush(g_file);
}

static const char* stage_name(VkShaderStageFlags st)
{
    switch (st) {
    case VK_SHADER_STAGE_VERTEX_BIT:   return "vert";
    case VK_SHADER_STAGE_FRAGMENT_BIT: return "frag";
    case VK_SHADER_STAGE_COMPUTE_BIT:  return "comp";
    case VK_SHADER_STAGE_TASK_BIT_EXT: return "task";
    case VK_SHADER_STAGE_MESH_BIT_EXT: return "mesh";
    default:                           return "other";
    }
}

static void stages_str(sg_str* s, VkShaderStageFlags st)
{
    sg_str_append(s, "[");
    bool first = true;
    for (uint32_t b = 0; b < 32; b++)
        if (st & (1u << b)) { sg_str_appendf(s, "%s\"%s\"", first ? "" : ",", stage_name(1u << b)); first = false; }
    sg_str_append(s, "]");
}

static void device_line_locked(sg_context* ctx)
{
    if (g_device_written) return;
    g_device_written = true;
    VkPhysicalDeviceShaderSMBuiltinsPropertiesNV sm = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_SHADER_SM_BUILTINS_PROPERTIES_NV };
    VkPhysicalDeviceSubgroupProperties sub = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_SUBGROUP_PROPERTIES,
                                               .pNext = ctx->core->sm_builtins ? &sm : NULL };
    VkPhysicalDeviceProperties2 p2 = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PROPERTIES_2, .pNext = &sub };
    vkGetPhysicalDeviceProperties2(ctx->physical, &p2);
    const VkPhysicalDeviceProperties* p = &p2.properties;
    sg_str s = { 0 };
    sg_str_append(&s, "{\"event\":\"device\",\"name\":");
    json_str(&s, p->deviceName);
    sg_str_appendf(&s, ",\"vendor\":%u,\"device_id\":%u,\"driver\":%u,\"api\":%u,\"subgroup_size\":%u,"
                   "\"sm_count\":%u,\"warps_per_sm\":%u,\"max_compute_shared\":%u,\"max_invocations\":%u}",
                   p->vendorID, p->deviceID, p->driverVersion, p->apiVersion, sub.subgroupSize,
                   ctx->core->sm_builtins ? sm.shaderSMCount : 0, ctx->core->sm_builtins ? sm.shaderWarpsPerSM : 0,
                   p->limits.maxComputeSharedMemorySize, p->limits.maxComputeWorkGroupInvocations);
    write_line_locked(&s);
    sg_str_free(&s);
}

static void stat_name_locked(const VkPipelineExecutableStatisticKHR* st)
{
    for (uint32_t i = 0; i < g_stat_name_count; i++) if (!strcmp(g_stat_names[i], st->name)) return;
    if (g_stat_name_count < MAX_STAT_NAMES) snprintf(g_stat_names[g_stat_name_count++], VK_MAX_DESCRIPTION_SIZE, "%s", st->name);
    sg_str s = { 0 };
    sg_str_append(&s, "{\"event\":\"stat\",\"name\":");
    json_str(&s, st->name);
    sg_str_append(&s, ",\"description\":");
    json_str(&s, st->description);
    sg_str_appendf(&s, ",\"format\":%u,\"raw\":\"%016llx\"}", (unsigned)st->format, (unsigned long long)st->value.u64);
    write_line_locked(&s);
    sg_str_free(&s);
}

/* file-name-safe copy */
static void safe_name(char* out, size_t cap, const char* in)
{
    size_t n = 0;
    for (const char* p = in ? in : ""; *p && n + 1 < cap; p++)
        out[n++] = (*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') || (*p >= '0' && *p <= '9') || *p == '.' || *p == '-' ? *p : '_';
    out[n] = 0;
}

static void capture_ir(sg_context* ctx, const VkPipelineExecutableInfoKHR* ei, uint32_t seq, const char* exe_name, sg_str* s)
{
    uint32_t n = 0;
    if (vkGetPipelineExecutableInternalRepresentationsKHR(ctx->device, ei, &n, NULL) != VK_SUCCESS || !n) {
        sg_str_append(s, ",\"ir\":[]");
        return;
    }
    VkPipelineExecutableInternalRepresentationKHR* ir = calloc(n, sizeof *ir);
    for (uint32_t i = 0; i < n; i++) ir[i].sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_INTERNAL_REPRESENTATION_KHR;
    vkGetPipelineExecutableInternalRepresentationsKHR(ctx->device, ei, &n, ir);
    for (uint32_t i = 0; i < n; i++) ir[i].pData = ir[i].dataSize ? malloc(ir[i].dataSize) : NULL;
    VkResult r = vkGetPipelineExecutableInternalRepresentationsKHR(ctx->device, ei, &n, ir);
    char dir[1100], lab[96], var[48], exe[64], irn[64], file[256], path[1400];
    snprintf(dir, sizeof dir, "%s.ir", g_path);
    sg_mkdirs(dir);
    safe_name(lab, sizeof lab, g_label[0] ? g_label : "unlabeled");
    safe_name(var, sizeof var, g_variant);
    safe_name(exe, sizeof exe, exe_name);
    sg_str_append(s, ",\"ir\":[");
    for (uint32_t i = 0; i < n; i++) {
        safe_name(irn, sizeof irn, ir[i].name);
        snprintf(file, sizeof file, "%u.%s.%s.%s.%s.%s", seq, lab, var, exe, irn, ir[i].isText ? "txt" : "bin");
        sg_path_join(path, sizeof path, dir, file);
        size_t bytes = ir[i].dataSize;
        if (ir[i].isText && bytes && ((char*)ir[i].pData)[bytes - 1] == 0) bytes--;
        if (ir[i].pData && (r == VK_SUCCESS || r == VK_INCOMPLETE)) (void)sg_write_file(path, ir[i].pData, bytes);
        sg_str_appendf(s, "%s{\"name\":", i ? "," : "");
        json_str(s, ir[i].name);
        sg_str_append(s, ",\"file\":");
        json_str(s, file);
        sg_str_appendf(s, ",\"bytes\":%zu}", bytes);
        free(ir[i].pData);
    }
    sg_str_append(s, "]");
    free(ir);
}

void sg_shader_stats_record(sg_context* ctx, VkPipeline pipeline, bool graphics, double create_ms,
                            const VkPipelineCreationFeedback* feedback, const VkPipelineCreationFeedback* stage_feedback,
                            const VkShaderStageFlagBits* stages, const sg_spirv* const* spv, uint32_t stage_count,
                            const uint32_t* local_size)
{
    if (!sg_shader_stats_on() || !ctx->core->pipeline_stats || !pipeline) { g_label[0] = g_variant[0] = 0; return; }
    VkPipelineInfoKHR pi = { .sType = VK_STRUCTURE_TYPE_PIPELINE_INFO_KHR, .pipeline = pipeline };
    uint32_t ne = 0;
    vkGetPipelineExecutablePropertiesKHR(ctx->device, &pi, &ne, NULL);
    VkPipelineExecutablePropertiesKHR* props = calloc(ne ? ne : 1, sizeof *props);
    for (uint32_t i = 0; i < ne; i++) props[i].sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_PROPERTIES_KHR;
    if (ne) vkGetPipelineExecutablePropertiesKHR(ctx->device, &pi, &ne, props);

    uint32_t seq = (uint32_t)InterlockedIncrement((volatile LONG*)&g_seq);
    sg_str s = { 0 };
    sg_str_appendf(&s, "{\"event\":\"pipeline\",\"seq\":%u,\"t\":%.3f,\"label\":", seq, sg_time_seconds() - g_t0);
    json_str(&s, g_label[0] ? g_label : "unlabeled");
    sg_str_append(&s, ",\"variant\":");
    json_str(&s, g_label[0] ? g_variant : (graphics ? "graphics" : "compute"));
    sg_str_appendf(&s, ",\"kind\":\"%s\",\"create_ms\":%.3f", graphics ? "graphics" : "compute", create_ms);
    if (local_size) sg_str_appendf(&s, ",\"local_size\":%u", local_size[0] * local_size[1] * local_size[2]);
    if (feedback && (feedback->flags & VK_PIPELINE_CREATION_FEEDBACK_VALID_BIT))
        sg_str_appendf(&s, ",\"cache_hit\":%s,\"feedback_ms\":%.3f",
                       feedback->flags & VK_PIPELINE_CREATION_FEEDBACK_APPLICATION_PIPELINE_CACHE_HIT_BIT ? "true" : "false",
                       feedback->duration / 1e6);
    sg_str_append(&s, ",\"stages\":[");
    for (uint32_t i = 0; i < stage_count; i++) {
        const sg_spirv* sp = spv[i];
        sg_str_appendf(&s, "%s{\"stage\":\"%s\"", i ? "," : "", stage_name(stages[i]));
        if (sp && sp->words)
            sg_str_appendf(&s, ",\"spv\":\"%016llx\",\"spv_bytes\":%zu", (unsigned long long)sg_hash64(sp->words, sp->bytes, 0), sp->bytes);
        if (stage_feedback && (stage_feedback[i].flags & VK_PIPELINE_CREATION_FEEDBACK_VALID_BIT))
            sg_str_appendf(&s, ",\"ms\":%.3f", stage_feedback[i].duration / 1e6);
        sg_str_append(&s, "}");
    }
    sg_str_append(&s, "],\"executables\":[");

    AcquireSRWLockExclusive(&g_lock);
    device_line_locked(ctx);
    for (uint32_t e = 0; e < ne; e++) {
        VkPipelineExecutableInfoKHR ei = { .sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_INFO_KHR, .pipeline = pipeline, .executableIndex = e };
        sg_str_appendf(&s, "%s{\"index\":%u,\"name\":", e ? "," : "", e);
        json_str(&s, props[e].name);
        sg_str_append(&s, ",\"description\":");
        json_str(&s, props[e].description);
        sg_str_append(&s, ",\"stages\":");
        stages_str(&s, props[e].stages);
        sg_str_appendf(&s, ",\"subgroup_size\":%u,\"stats\":{", props[e].subgroupSize);
        uint32_t ns = 0;
        vkGetPipelineExecutableStatisticsKHR(ctx->device, &ei, &ns, NULL);
        VkPipelineExecutableStatisticKHR* st = calloc(ns ? ns : 1, sizeof *st);
        for (uint32_t i = 0; i < ns; i++) st[i].sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_STATISTIC_KHR;
        if (ns) vkGetPipelineExecutableStatisticsKHR(ctx->device, &ei, &ns, st);
        for (uint32_t i = 0; i < ns; i++) {
            stat_name_locked(&st[i]);
            sg_str_append(&s, i ? "," : "");
            json_str(&s, st[i].name);
            switch (st[i].format) {
            case VK_PIPELINE_EXECUTABLE_STATISTIC_FORMAT_BOOL32_KHR:  sg_str_appendf(&s, ":%s", st[i].value.b32 ? "true" : "false"); break;
            case VK_PIPELINE_EXECUTABLE_STATISTIC_FORMAT_INT64_KHR:   sg_str_appendf(&s, ":%lld", (long long)st[i].value.i64); break;
            case VK_PIPELINE_EXECUTABLE_STATISTIC_FORMAT_UINT64_KHR:  sg_str_appendf(&s, ":%llu", (unsigned long long)st[i].value.u64); break;
            default:                                                  sg_str_appendf(&s, ":%.17g", st[i].value.f64); break;
            }
        }
        free(st);
        sg_str_append(&s, "}");
        if (g_ir) capture_ir(ctx, &ei, seq, props[e].name, &s);
        sg_str_append(&s, "}");
    }
    sg_str_append(&s, "]}");
    write_line_locked(&s);
    ReleaseSRWLockExclusive(&g_lock);
    sg_str_free(&s);
    free(props);
    g_label[0] = g_variant[0] = 0;
}

/* {"FS":{"Register Count":168,...},"VS":{...}}: a pipeline's statistics as one JSON object (pipelinebench results) */
void sg_shader_stats_json(sg_context* ctx, VkPipeline pipeline, sg_str* s)
{
    sg_str_append(s, "{");
    if (ctx->core->pipeline_stats && pipeline) {
        VkPipelineInfoKHR pi = { .sType = VK_STRUCTURE_TYPE_PIPELINE_INFO_KHR, .pipeline = pipeline };
        uint32_t ne = 0;
        vkGetPipelineExecutablePropertiesKHR(ctx->device, &pi, &ne, NULL);
        VkPipelineExecutablePropertiesKHR* props = calloc(ne ? ne : 1, sizeof *props);
        for (uint32_t i = 0; i < ne; i++) props[i].sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_PROPERTIES_KHR;
        if (ne) vkGetPipelineExecutablePropertiesKHR(ctx->device, &pi, &ne, props);
        for (uint32_t e = 0; e < ne; e++) {
            VkPipelineExecutableInfoKHR ei = { .sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_INFO_KHR, .pipeline = pipeline, .executableIndex = e };
            sg_str_append(s, e ? "," : "");
            json_str(s, props[e].name);
            sg_str_append(s, ":{");
            uint32_t ns = 0;
            vkGetPipelineExecutableStatisticsKHR(ctx->device, &ei, &ns, NULL);
            VkPipelineExecutableStatisticKHR* st = calloc(ns ? ns : 1, sizeof *st);
            for (uint32_t i = 0; i < ns; i++) st[i].sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_STATISTIC_KHR;
            if (ns) vkGetPipelineExecutableStatisticsKHR(ctx->device, &ei, &ns, st);
            for (uint32_t i = 0; i < ns; i++) {
                sg_str_append(s, i ? "," : "");
                json_str(s, st[i].name);
                if (st[i].format == VK_PIPELINE_EXECUTABLE_STATISTIC_FORMAT_FLOAT64_KHR) sg_str_appendf(s, ":%.17g", st[i].value.f64);
                else if (st[i].format == VK_PIPELINE_EXECUTABLE_STATISTIC_FORMAT_BOOL32_KHR) sg_str_appendf(s, ":%s", st[i].value.b32 ? "true" : "false");
                else sg_str_appendf(s, ":%llu", (unsigned long long)st[i].value.u64);
            }
            free(st);
            sg_str_append(s, "}");
        }
        free(props);
    }
    sg_str_append(s, "}");
}
