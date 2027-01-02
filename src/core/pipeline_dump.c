/* pipeline_dump.c — opt-in record of every pipeline creation, for replaying it in isolation (tests/pipelinebench).
 *
 *   SGPU_PIPELINE_DUMP=<dir>       record into <dir> (off when unset: one cached getenv, nothing else)
 *   SGPU_PIPELINE_DUMP_STUB=1      also create every pipeline from trivial stub shaders instead of the real ones, so a
 *                                  dump of a large project takes seconds instead of the driver's cold compile time.
 *                                  The game then renders nothing useful; use it only to collect a dump.
 *
 * <dir>/pipelines.jsonl  one {"event":"pipeline",...} line per creation, written BEFORE the driver call (a hang or
 *                        crash still leaves the pipeline that caused it), then {"event":"created","seq":N,"ms":..}.
 *                        Carries the label (component pass name + variant), every Vulkan create-info value pipeline.c
 *                        sets (set 0 / set 1 layouts, push range, stages, formats, raster/depth/blend state...).
 * <dir>/spv/<hash>.spv   the SPIR-V of every stage, content-addressed (sg_hash64 of the words).
 * <dir>/glsl/<hash>.<stage>.glsl  the assembled GLSL that produced that SPIR-V (from sg_compile_glsl_ex).
 * <dir>/glsl.jsonl       one line per GLSL compile request: name, stage, SPIR-V hash, cache hit, glslang ms.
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
static char      g_dir[1024];
static bool      g_stub;
static double    g_t0;
static uint32_t  g_seq;
static _Thread_local char g_label[192], g_variant[48];

/* set layouts the dump can describe (set 1 is created by its owner; pipeline.c only sees the handle) */
#define DUMP_LAYOUTS 32
static struct { VkDescriptorSetLayout handle; char* json; } g_layouts[DUMP_LAYOUTS];
static uint32_t g_layout_count;

static void build_stub(int k);

static BOOL CALLBACK init_once(PINIT_ONCE once, PVOID param, PVOID* ctx)
{
    (void)once; (void)param; (void)ctx;
    const char* dir = getenv("SGPU_PIPELINE_DUMP");
    if (dir && dir[0]) {
        snprintf(g_dir, sizeof g_dir, "%s", dir);
        char sub[1100];
        sg_path_join(sub, sizeof sub, g_dir, "spv");
        sg_mkdirs(sub);
        sg_path_join(sub, sizeof sub, g_dir, "glsl");
        sg_mkdirs(sub);
        const char* stub = getenv("SGPU_PIPELINE_DUMP_STUB");
        g_stub = stub && stub[0] == '1';
        g_t0 = sg_time_seconds();
    }
    for (int k = 0; k < 3; k++) build_stub(k);
    return TRUE;
}

bool sg_pipeline_dump_on(void)
{
    InitOnceExecuteOnce(&g_once, init_once, NULL, NULL);
    return g_dir[0] != 0;
}

bool sg_pipeline_dump_stub(void) { return sg_pipeline_dump_on() && g_stub; }

void sg_pipeline_dump_label(const char* name, const char* variant)
{
    sg_shader_stats_label(name, variant);   /* SGPU_SHADER_STATS tags its records with the same label */
    if (!sg_pipeline_dump_on()) return;
    snprintf(g_label, sizeof g_label, "%s", name ? name : "");
    snprintf(g_variant, sizeof g_variant, "%s", variant ? variant : "");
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

static void append_line(const char* file, sg_str* s)
{
    char path[1100];
    sg_path_join(path, sizeof path, g_dir, file);
    sg_str_append(s, "\n");
    AcquireSRWLockExclusive(&g_lock);
    FILE* f = fopen(path, "ab");
    if (f) { fwrite(s->data, 1, s->len, f); fclose(f); }
    ReleaseSRWLockExclusive(&g_lock);
}

/* writes <dir>/<sub>/<hash><ext> once; returns the hash */
static uint64_t store_blob(const char* sub, const char* ext, const void* data, size_t bytes, uint64_t hash)
{
    char name[128], rel[160], path[1300];
    snprintf(name, sizeof name, "%016llx%s", (unsigned long long)hash, ext);
    snprintf(rel, sizeof rel, "%s/%s", sub, name);
    sg_path_join(path, sizeof path, g_dir, rel);
    AcquireSRWLockExclusive(&g_lock);
    if (!sg_file_exists(path)) (void)sg_write_file(path, data, bytes);
    ReleaseSRWLockExclusive(&g_lock);
    return hash;
}

static uint64_t spv_hash(const sg_spirv* s) { return sg_hash64(s->words, s->bytes, 0); }

void sg_pipeline_dump_glsl(const char* source, const char* stage, const char* debug_name, uint64_t key, bool cache_hit,
                           double glslang_ms, const sg_spirv* spv)
{
    if (!sg_pipeline_dump_on() || !spv || !spv->words) return;
    uint64_t h = spv_hash(spv);
    store_blob("spv", ".spv", spv->words, spv->bytes, h);
    char ext[16];
    snprintf(ext, sizeof ext, ".%s.glsl", stage);
    store_blob("glsl", ext, source, strlen(source), h);
    sg_str s = { 0 };
    sg_str_append(&s, "{\"name\":");
    json_str(&s, debug_name);
    sg_str_appendf(&s, ",\"stage\":\"%s\",\"spv\":\"%016llx\",\"key\":\"%016llx\",\"cache_hit\":%s,\"glslang_ms\":%.3f,"
                   "\"glsl_bytes\":%zu,\"spv_bytes\":%zu,\"tid\":%lu,\"t\":%.3f}",
                   stage, (unsigned long long)h, (unsigned long long)key, cache_hit ? "true" : "false", glslang_ms,
                   strlen(source), spv->bytes, (unsigned long)GetCurrentThreadId(), sg_time_seconds() - g_t0);
    append_line("glsl.jsonl", &s);
    sg_str_free(&s);
}

static void layout_json(sg_str* s, const VkDescriptorSetLayoutCreateInfo* ci)
{
    const VkDescriptorBindingFlags* bf = NULL;
    for (const VkBaseInStructure* p = ci->pNext; p; p = p->pNext)
        if (p->sType == VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_BINDING_FLAGS_CREATE_INFO) {
            const VkDescriptorSetLayoutBindingFlagsCreateInfo* f = (const VkDescriptorSetLayoutBindingFlagsCreateInfo*)p;
            if (f->bindingCount == ci->bindingCount) bf = f->pBindingFlags;
        }
    /* bindings: [binding, descriptorType, descriptorCount, stageFlags, bindingFlags] */
    sg_str_appendf(s, "{\"flags\":%u,\"bindings\":[", (unsigned)ci->flags);
    for (uint32_t i = 0; i < ci->bindingCount; i++) {
        const VkDescriptorSetLayoutBinding* b = &ci->pBindings[i];
        sg_str_appendf(s, "%s[%u,%u,%u,%u,%u]", i ? "," : "", b->binding, (unsigned)b->descriptorType, b->descriptorCount,
                       (unsigned)b->stageFlags, bf ? (unsigned)bf[i] : 0u);
    }
    sg_str_append(s, "]}");
}

void sg_pipeline_dump_set_layout(VkDescriptorSetLayout handle, const VkDescriptorSetLayoutCreateInfo* ci)
{
    sg_apart_layout(handle, ci);
    if (!sg_pipeline_dump_on() || !handle || !ci) return;
    sg_str s = { 0 };
    layout_json(&s, ci);
    AcquireSRWLockExclusive(&g_lock);
    uint32_t slot = g_layout_count;
    for (uint32_t i = 0; i < g_layout_count; i++) if (g_layouts[i].handle == handle) slot = i;
    if (slot < DUMP_LAYOUTS) {
        if (slot == g_layout_count) g_layout_count++;
        free(g_layouts[slot].json);
        g_layouts[slot].handle = handle;
        g_layouts[slot].json = sg_str_take(&s);
    }
    ReleaseSRWLockExclusive(&g_lock);
    sg_str_free(&s);
}

static void set1_json(sg_str* s, VkDescriptorSetLayout set1)
{
    if (!set1) { sg_str_append(s, "null"); return; }
    bool found = false;
    AcquireSRWLockShared(&g_lock);
    for (uint32_t i = 0; i < g_layout_count && !found; i++)
        if (g_layouts[i].handle == set1) { sg_str_append(s, g_layouts[i].json); found = true; }
    ReleaseSRWLockShared(&g_lock);
    if (!found) sg_str_append(s, "\"unregistered\"");
}

static const char* stage_name(VkShaderStageFlagBits st)
{
    return st == VK_SHADER_STAGE_VERTEX_BIT ? "vert" : st == VK_SHADER_STAGE_FRAGMENT_BIT ? "frag"
         : st == VK_SHADER_STAGE_COMPUTE_BIT ? "comp" : "other";
}

static void stage_json(sg_str* s, const VkPipelineShaderStageCreateInfo* st, const sg_spirv* spv, bool first)
{
    uint64_t h = spv_hash(spv);
    store_blob("spv", ".spv", spv->words, spv->bytes, h);
    sg_str_appendf(s, "%s{\"stage\":\"%s\",\"entry\":", first ? "" : ",", stage_name(st->stage));
    json_str(s, st->pName);
    sg_str_appendf(s, ",\"spv\":\"%016llx\",\"spv_bytes\":%zu,\"flags\":%u,\"specialization\":%s}", (unsigned long long)h,
                   spv->bytes, (unsigned)st->flags, st->pSpecializationInfo ? "true" : "false");
}

uint32_t sg_pipeline_dump_begin(const VkDescriptorSetLayoutCreateInfo* set0, VkDescriptorSetLayout set1,
                                const VkPipelineLayoutCreateInfo* layout, const VkComputePipelineCreateInfo* cci,
                                const VkGraphicsPipelineCreateInfo* gci, const sg_spirv* const* spv)
{
    if (!sg_pipeline_dump_on()) return 0;
    uint32_t seq = (uint32_t)InterlockedIncrement((volatile LONG*)&g_seq);
    sg_str s = { 0 };
    sg_str_appendf(&s, "{\"event\":\"pipeline\",\"seq\":%u,\"t\":%.3f,\"tid\":%lu,\"kind\":\"%s\",\"name\":", seq,
                   sg_time_seconds() - g_t0, (unsigned long)GetCurrentThreadId(), cci ? "compute" : "graphics");
    json_str(&s, g_label[0] ? g_label : "unlabeled");
    sg_str_append(&s, ",\"variant\":");
    json_str(&s, g_label[0] ? g_variant : (cci ? "compute" : "graphics"));
    g_label[0] = g_variant[0] = 0;
    sg_str_appendf(&s, ",\"stub\":%s,\"set0\":", g_stub ? "true" : "false");
    layout_json(&s, set0);
    sg_str_append(&s, ",\"set1\":");
    set1_json(&s, layout->setLayoutCount > 1 ? set1 : VK_NULL_HANDLE);
    if (layout->pushConstantRangeCount)
        sg_str_appendf(&s, ",\"push\":{\"stages\":%u,\"offset\":%u,\"size\":%u}", (unsigned)layout->pPushConstantRanges[0].stageFlags,
                       layout->pPushConstantRanges[0].offset, layout->pPushConstantRanges[0].size);
    else sg_str_append(&s, ",\"push\":null");
    sg_str_append(&s, ",\"stages\":[");
    if (cci) {
        stage_json(&s, &cci->stage, spv[0], true);
        sg_str_appendf(&s, "],\"flags\":%u", (unsigned)cci->flags);
    } else {
        for (uint32_t i = 0; i < gci->stageCount; i++) stage_json(&s, &gci->pStages[i], spv[i], i == 0);
        sg_str_appendf(&s, "],\"flags\":%u", (unsigned)gci->flags);
        const VkPipelineInputAssemblyStateCreateInfo* ia = gci->pInputAssemblyState;
        sg_str_appendf(&s, ",\"ia\":{\"topology\":%u,\"restart\":%u}", (unsigned)ia->topology, (unsigned)ia->primitiveRestartEnable);
        const VkPipelineViewportStateCreateInfo* vp = gci->pViewportState;
        sg_str_appendf(&s, ",\"vp\":{\"viewports\":%u,\"scissors\":%u}", vp->viewportCount, vp->scissorCount);
        const VkPipelineRasterizationStateCreateInfo* rs = gci->pRasterizationState;
        sg_str_appendf(&s, ",\"rs\":{\"depthClamp\":%u,\"discard\":%u,\"polygon\":%u,\"cull\":%u,\"front\":%u,\"depthBias\":%u,"
                       "\"biasConstant\":%g,\"biasClamp\":%g,\"biasSlope\":%g,\"lineWidth\":%g}",
                       (unsigned)rs->depthClampEnable, (unsigned)rs->rasterizerDiscardEnable, (unsigned)rs->polygonMode,
                       (unsigned)rs->cullMode, (unsigned)rs->frontFace, (unsigned)rs->depthBiasEnable, rs->depthBiasConstantFactor,
                       rs->depthBiasClamp, rs->depthBiasSlopeFactor, rs->lineWidth);
        const VkPipelineMultisampleStateCreateInfo* ms = gci->pMultisampleState;
        sg_str_appendf(&s, ",\"ms\":{\"samples\":%u,\"sampleShading\":%u,\"alphaToCoverage\":%u}", (unsigned)ms->rasterizationSamples,
                       (unsigned)ms->sampleShadingEnable, (unsigned)ms->alphaToCoverageEnable);
        const VkPipelineDepthStencilStateCreateInfo* ds = gci->pDepthStencilState;
        sg_str_appendf(&s, ",\"ds\":{\"test\":%u,\"write\":%u,\"compare\":%u,\"bounds\":%u,\"stencil\":%u}", (unsigned)ds->depthTestEnable,
                       (unsigned)ds->depthWriteEnable, (unsigned)ds->depthCompareOp, (unsigned)ds->depthBoundsTestEnable,
                       (unsigned)ds->stencilTestEnable);
        const VkPipelineColorBlendStateCreateInfo* cb = gci->pColorBlendState;
        /* attachments: [blendEnable, srcColor, dstColor, colorOp, srcAlpha, dstAlpha, alphaOp, writeMask] */
        sg_str_appendf(&s, ",\"cb\":{\"logicOpEnable\":%u,\"logicOp\":%u,\"attachments\":[", (unsigned)cb->logicOpEnable, (unsigned)cb->logicOp);
        for (uint32_t i = 0; i < cb->attachmentCount; i++) {
            const VkPipelineColorBlendAttachmentState* a = &cb->pAttachments[i];
            sg_str_appendf(&s, "%s[%u,%u,%u,%u,%u,%u,%u,%u]", i ? "," : "", (unsigned)a->blendEnable, (unsigned)a->srcColorBlendFactor,
                           (unsigned)a->dstColorBlendFactor, (unsigned)a->colorBlendOp, (unsigned)a->srcAlphaBlendFactor,
                           (unsigned)a->dstAlphaBlendFactor, (unsigned)a->alphaBlendOp, (unsigned)a->colorWriteMask);
        }
        sg_str_append(&s, "]},\"dyn\":[");
        for (uint32_t i = 0; gci->pDynamicState && i < gci->pDynamicState->dynamicStateCount; i++)
            sg_str_appendf(&s, "%s%u", i ? "," : "", (unsigned)gci->pDynamicState->pDynamicStates[i]);
        sg_str_append(&s, "]");
        for (const VkBaseInStructure* p = gci->pNext; p; p = p->pNext) {
            if (p->sType != VK_STRUCTURE_TYPE_PIPELINE_RENDERING_CREATE_INFO) continue;
            const VkPipelineRenderingCreateInfo* r = (const VkPipelineRenderingCreateInfo*)p;
            sg_str_appendf(&s, ",\"rendering\":{\"viewMask\":%u,\"colors\":[", r->viewMask);
            for (uint32_t i = 0; i < r->colorAttachmentCount; i++) sg_str_appendf(&s, "%s%u", i ? "," : "", (unsigned)r->pColorAttachmentFormats[i]);
            sg_str_appendf(&s, "],\"depth\":%u,\"stencil\":%u}", (unsigned)r->depthAttachmentFormat, (unsigned)r->stencilAttachmentFormat);
        }
    }
    sg_str_append(&s, "}");
    append_line("pipelines.jsonl", &s);
    sg_str_free(&s);
    return seq;
}

void sg_pipeline_dump_end(uint32_t seq, double ms, VkResult result)
{
    if (!seq) return;
    sg_str s = { 0 };
    sg_str_appendf(&s, "{\"event\":\"created\",\"seq\":%u,\"ms\":%.3f,\"result\":%d}", seq, ms, (int)result);
    append_line("pipelines.jsonl", &s);
    sg_str_free(&s);
}

/* Smallest valid modules: void main() {} as GLCompute (LocalSize 1 1 1), Vertex or Fragment (OriginUpperLeft). */
static const uint32_t g_stub_head[] = {
    0x07230203, 0x00010000, 0, 5, 0,
    (2u << 16) | 17, 1,                 /* OpCapability Shader */
    (3u << 16) | 14, 0, 1,              /* OpMemoryModel Logical GLSL450 */
};
static const uint32_t g_stub_tail[] = {
    (2u << 16) | 19, 2,                 /* %2 = OpTypeVoid */
    (3u << 16) | 33, 3, 2,              /* %3 = OpTypeFunction %2 */
    (5u << 16) | 54, 2, 1, 0, 3,        /* %1 = OpFunction %2 None %3 */
    (2u << 16) | 248, 4,                /* OpLabel */
    (1u << 16) | 253,                   /* OpReturn */
    (1u << 16) | 56,                    /* OpFunctionEnd */
};
static uint32_t g_stub_words[3][64], g_stub_count[3];

static void build_stub(int k)
{
    uint32_t* w = g_stub_words[k];
    uint32_t n = sizeof g_stub_head / 4;
    memcpy(w, g_stub_head, sizeof g_stub_head);
    uint32_t model = k == 0 ? 5 : k == 1 ? 0 : 4;
    w[n++] = (5u << 16) | 15; w[n++] = model; w[n++] = 1; w[n++] = 0x6E69616D; w[n++] = 0;   /* OpEntryPoint "main" */
    if (k == 0) { w[n++] = (6u << 16) | 16; w[n++] = 1; w[n++] = 17; w[n++] = 1; w[n++] = 1; w[n++] = 1; }
    if (k == 2) { w[n++] = (3u << 16) | 16; w[n++] = 1; w[n++] = 7; }
    memcpy(w + n, g_stub_tail, sizeof g_stub_tail);
    g_stub_count[k] = n + (uint32_t)(sizeof g_stub_tail / 4);
}

const sg_spirv* sg_pipeline_dump_stub_spirv(VkShaderStageFlagBits stage, sg_spirv* storage)
{
    (void)sg_pipeline_dump_on();   /* builds the stubs */
    int k = stage == VK_SHADER_STAGE_COMPUTE_BIT ? 0 : stage == VK_SHADER_STAGE_VERTEX_BIT ? 1 : 2;
    storage->words = g_stub_words[k];
    storage->bytes = g_stub_count[k] * 4;
    return storage;
}
