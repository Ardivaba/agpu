/* pipeline.c — compute/graphics pipelines with push descriptors, command helpers, engine pipelines. */
#include "core.h"
#include "spv_access.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sg_engine_shaders.h"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

static VkDescriptorType descriptor_type(sg_binding_kind k)
{
    switch (k) {
    case SG_BIND_UNIFORM_BUFFER: return VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER;
    case SG_BIND_SAMPLED_IMAGE:  return VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
    case SG_BIND_STORAGE_IMAGE:  return VK_DESCRIPTOR_TYPE_STORAGE_IMAGE;
    default:                     return VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
    }
}

/* the create infos of a pipeline's layout, kept for the pipeline dump (pipeline_dump.c) */
typedef struct layout_info {
    VkDescriptorSetLayoutBinding b[32];
    VkDescriptorSetLayoutCreateInfo lci;
    VkPushConstantRange pr;
    VkDescriptorSetLayout sets[4];
    VkPipelineLayoutCreateInfo pci;
} layout_info;

/* the set the images of set 0 move to where core->split_image_set (see spirv_move_images) */
#define SG_IMAGE_SET 3

/* ------------------------------------------------------------------ descriptors without push descriptors (macOS)
 * MoltenVK binds every push descriptor to its own Metal slot, and Metal has 31 buffer slots per stage: the game-wide
 * binding table (state, events, physics, scene, components...) doesn't fit. Ordinary descriptor sets go into one Metal
 * argument buffer each, so here a bind allocates a set from a pool that belongs to the command buffer being recorded
 * and is reset when that command buffer is begun again (its last submission has finished by then). */
/* Also where the device has no push descriptors (or fewer than a binding table needs: some Android GPUs). Decided once
   per process by the device (context.c: sg_pipeline_set_transient_sets). */
static bool g_transient_sets;
#define SG_TRANSIENT_SETS g_transient_sets
void sg_pipeline_set_transient_sets(bool on) { g_transient_sets = on; }

#define SG_SET_POOL_SETS 256u
typedef struct set_arena {
    VkCommandBuffer   cmd;
    VkDevice          device;
    VkDescriptorPool* pools;
    uint32_t          pool_count, pool_used;   /* pools[pool_used] is the one being filled */
} set_arena;
static set_arena* g_set_arenas;
static uint32_t   g_set_arena_count;

static set_arena* arena_find(VkCommandBuffer cmd)
{
    for (uint32_t i = 0; i < g_set_arena_count; i++)
        if (g_set_arenas[i].cmd == cmd) return &g_set_arenas[i];
    return NULL;
}

void sg_cmd_sets_begin(sg_context* ctx, VkCommandBuffer cmd)
{
    if (!SG_TRANSIENT_SETS) return;
    set_arena* a = arena_find(cmd);
    if (!a) {
        set_arena* grown = realloc(g_set_arenas, (size_t)(g_set_arena_count + 1) * sizeof *grown);
        if (!grown) return;
        g_set_arenas = grown;
        a = &g_set_arenas[g_set_arena_count++];
        memset(a, 0, sizeof *a);
        a->cmd = cmd;
    }
    a->device = ctx->device;
    for (uint32_t i = 0; i < a->pool_count; i++) vkResetDescriptorPool(a->device, a->pools[i], 0);
    a->pool_used = 0;
}

void sg_cmd_sets_free(sg_context* ctx, VkCommandBuffer cmd)
{
    if (!SG_TRANSIENT_SETS) return;
    set_arena* a = arena_find(cmd);
    if (!a) return;
    for (uint32_t i = 0; i < a->pool_count; i++) vkDestroyDescriptorPool(ctx->device, a->pools[i], NULL);
    free(a->pools);
    *a = g_set_arenas[--g_set_arena_count];
}

static VkDescriptorSet arena_alloc(set_arena* a, VkDescriptorSetLayout layout)
{
    for (int attempt = 0; attempt < 2; attempt++) {
        if (a->pool_used < a->pool_count) {
            VkDescriptorSetAllocateInfo ai = {
                .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO, .descriptorPool = a->pools[a->pool_used],
                .descriptorSetCount = 1, .pSetLayouts = &layout,
            };
            VkDescriptorSet set = VK_NULL_HANDLE;
            if (vkAllocateDescriptorSets(a->device, &ai, &set) == VK_SUCCESS) return set;
            a->pool_used++;   /* full: the next one (kept from earlier frames, or new) */
            attempt = -1;
            continue;
        }
        VkDescriptorPoolSize sizes[4] = {
            { VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, SG_SET_POOL_SETS * 24 }, { VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, SG_SET_POOL_SETS * 2 },
            { VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, SG_SET_POOL_SETS * 12 }, { VK_DESCRIPTOR_TYPE_STORAGE_IMAGE, SG_SET_POOL_SETS * 4 },
        };
        VkDescriptorPoolCreateInfo pci = {
            .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO, .maxSets = SG_SET_POOL_SETS, .poolSizeCount = 4, .pPoolSizes = sizes,
        };
        VkDescriptorPool pool;
        if (vkCreateDescriptorPool(a->device, &pci, NULL, &pool) != VK_SUCCESS) return VK_NULL_HANDLE;
        VkDescriptorPool* grown = realloc(a->pools, (size_t)(a->pool_count + 1) * sizeof *grown);
        if (!grown) { vkDestroyDescriptorPool(a->device, pool, NULL); return VK_NULL_HANDLE; }
        a->pools = grown;
        a->pools[a->pool_count++] = pool;
        a->pool_used = a->pool_count - 1;
        attempt = -1;
    }
    return VK_NULL_HANDLE;
}

/* integer colour targets (entity ids) can't blend; a driver may still list the feature for them */
static bool format_blends(sg_context* ctx, VkFormat format)
{
    switch (format) {
    case VK_FORMAT_UNDEFINED:
    case VK_FORMAT_R8_UINT: case VK_FORMAT_R8_SINT: case VK_FORMAT_R16_UINT: case VK_FORMAT_R16_SINT:
    case VK_FORMAT_R32_UINT: case VK_FORMAT_R32_SINT: case VK_FORMAT_R32G32_UINT: case VK_FORMAT_R32G32_SINT:
    case VK_FORMAT_R32G32B32A32_UINT: case VK_FORMAT_R32G32B32A32_SINT:
    case VK_FORMAT_R8G8B8A8_UINT: case VK_FORMAT_R8G8B8A8_SINT: case VK_FORMAT_R16G16B16A16_UINT: case VK_FORMAT_R16G16B16A16_SINT:
        return false;
    default: break;
    }
    VkFormatProperties fp;
    vkGetPhysicalDeviceFormatProperties(ctx->physical, format, &fp);
    return (fp.optimalTilingFeatures & VK_FORMAT_FEATURE_COLOR_ATTACHMENT_BLEND_BIT) != 0;
}

void sg_cmd_draw_indexed_indirect_count(sg_context* ctx, VkCommandBuffer cmd, VkBuffer draws, VkDeviceSize offset, VkBuffer counts,
                                        VkDeviceSize count_offset, uint32_t max_draws, uint32_t stride)
{
    if (ctx->core->draw_indirect_count) vkCmdDrawIndexedIndirectCount(cmd, draws, offset, counts, count_offset, max_draws, stride);
    else vkCmdDrawIndexedIndirect(cmd, draws, offset, max_draws, stride);
}

bool sg_draw_lists_need_clear(sg_context* ctx) { return !ctx->core->draw_indirect_count; }

/* ------------------------------------------------------------------ trimmed layouts (Metal argument buffers tier 1)
 *
 * MoltenVK puts a descriptor set into one Metal argument buffer, except where the GPU's argument buffers are tier 1
 * (the iOS simulator, A11 / A12 iPhones) and the set holds a storage image: then every binding of the set takes its own
 * Metal slot, and the game-wide binding table (up to 32) runs past Metal's 31 buffers per stage. A trimmed layout holds
 * only the set-0 bindings the pipeline's modules use, which fits. Binds to bindings outside the layout are skipped by
 * sg_cmd_bind, so nothing else changes. On for iOS builds (core->trim_layouts, context.c; SGPU_TRIM_LAYOUTS=0/1). */

/* the set-0 bindings a module uses, as a mask (bit b = binding b; ~0 = can't tell: keep every binding). SPIR-V 1.4+
   lists every global an entry point references in its interface, unused declarations included only when used. */
static uint64_t spirv_set0_bindings(const sg_spirv* s)
{
    if (!s || !s->words || s->bytes < 20) return ~0ull;
    const uint32_t* w = s->words;
    const size_t n = s->bytes / 4;
    if (w[0] != 0x07230203u || w[1] < 0x00010400u) return ~0ull;
    uint32_t bound = w[3];
    if (!bound || bound > (1u << 24)) return ~0ull;
    uint8_t* in_iface = calloc(bound, 1);
    int32_t* set = malloc(bound * sizeof *set);
    int32_t* binding = malloc(bound * sizeof *binding);
    if (!in_iface || !set || !binding) { free(in_iface); free(set); free(binding); return ~0ull; }
    for (uint32_t i = 0; i < bound; i++) set[i] = binding[i] = -1;
    for (size_t i = 5; i < n;) {
        uint32_t op = w[i] & 0xffffu, len = w[i] >> 16;
        if (!len || i + len > n) break;
        if (op == 15 /* OpEntryPoint */ && len > 3) {
            size_t k = i + 3;   /* the name: a nul-terminated string in words */
            while (k < i + len) { uint32_t word = w[k++]; if (!(word & 0xff000000u) || !(word & 0xff0000u) || !(word & 0xff00u) || !(word & 0xffu)) break; }
            for (; k < i + len; k++) if (w[k] < bound) in_iface[w[k]] = 1;
        } else if (op == 71 /* OpDecorate */ && len >= 4 && w[i + 1] < bound) {
            if (w[i + 2] == 34 /* DescriptorSet */) set[w[i + 1]] = (int32_t)w[i + 3];
            else if (w[i + 2] == 33 /* Binding */) binding[w[i + 1]] = (int32_t)w[i + 3];
        }
        i += len;
    }
    uint64_t mask = 0;
    for (uint32_t id = 0; id < bound; id++) {
        if (!in_iface[id] || set[id] != 0 || binding[id] < 0) continue;
        if (binding[id] >= 64) { mask = ~0ull; break; }
        mask |= 1ull << binding[id];
    }
    free(in_iface); free(set); free(binding);
    return mask;
}

/* bindings[] without the ones no module uses (into out[]); returns the count */
static uint32_t trim_bindings(const sg_binding_layout* bindings, uint32_t count, uint64_t used, sg_binding_layout* out)
{
    uint32_t m = 0;
    for (uint32_t i = 0; i < count && i < 32; i++)
        if (used == ~0ull || bindings[i].binding >= 64 || (used >> bindings[i].binding) & 1u) out[m++] = bindings[i];
    return m;
}

static uint64_t module_set0_bindings(const sg_spirv* s)
{
    uint64_t used = spirv_set0_bindings(s);
    sg_spirv other = { 0 };
    if (used != ~0ull && sg_autotune_alternate(s, &other, NULL, NULL)) used |= spirv_set0_bindings(&other);   /* the -O twin */
    other = (sg_spirv){ 0 };
    if (used != ~0ull && sg_compile_plain_of(s, &other)) used |= spirv_set0_bindings(&other);                /* the plain one */
    return used;
}

/* the descriptor sets a module's entry point uses (bit n = set n; ~0 = can't tell) */
static uint32_t spirv_sets_used(const sg_spirv* s)
{
    if (!s || !s->words || s->bytes < 20) return ~0u;
    const uint32_t* w = s->words;
    const size_t n = s->bytes / 4;
    if (w[0] != 0x07230203u || w[1] < 0x00010400u) return ~0u;
    uint32_t bound = w[3];
    if (!bound || bound > (1u << 24)) return ~0u;
    uint8_t* in_iface = calloc(bound, 1);
    int32_t* set = malloc(bound * sizeof *set);
    if (!in_iface || !set) { free(in_iface); free(set); return ~0u; }
    for (uint32_t i = 0; i < bound; i++) set[i] = -1;
    for (size_t i = 5; i < n;) {
        uint32_t op = w[i] & 0xffffu, len = w[i] >> 16;
        if (!len || i + len > n) break;
        if (op == 15 && len > 3) {
            size_t k = i + 3;
            while (k < i + len) { uint32_t word = w[k++]; if (!(word & 0xff000000u) || !(word & 0xff0000u) || !(word & 0xff00u) || !(word & 0xffu)) break; }
            for (; k < i + len; k++) if (w[k] < bound) in_iface[w[k]] = 1;
        } else if (op == 71 && len >= 4 && w[i + 2] == 34 && w[i + 1] < bound) set[w[i + 1]] = (int32_t)w[i + 3];
        i += len;
    }
    uint32_t mask = 0;
    for (uint32_t id = 0; id < bound; id++) if (in_iface[id] && set[id] >= 0) mask |= set[id] < 32 ? 1u << set[id] : ~0u;
    free(in_iface); free(set);
    return mask;
}

static uint32_t module_sets_used(const sg_spirv* s)
{
    uint32_t used = spirv_sets_used(s);
    sg_spirv other = { 0 };
    if (used != ~0u && sg_autotune_alternate(s, &other, NULL, NULL)) used |= spirv_sets_used(&other);
    other = (sg_spirv){ 0 };
    if (used != ~0u && sg_compile_plain_of(s, &other)) used |= spirv_sets_used(&other);
    return used;
}

/* Sets 1 / 2 a pipeline's modules never use, left out of its layout where images can't go into argument buffers (the
   iOS simulator): the components' texture set alone (256 samplers and storage images) is more than Metal gives a
   stage. The caller still binds them: the binds of a left-out set are dropped (split_bind_sets). */
typedef struct dropped_sets { VkPipelineLayout layout; uint32_t mask; } dropped_sets;
static SRWLOCK            g_drop_lock = SRWLOCK_INIT;
static dropped_sets*      g_drops;
static uint32_t           g_drop_count, g_drop_cap;
static PFN_vkCmdBindDescriptorSets real_bind_sets;

static void drops_add(VkPipelineLayout layout, uint32_t mask)
{
    if (!layout || !mask) return;
    AcquireSRWLockExclusive(&g_drop_lock);
    if (g_drop_count == g_drop_cap) {
        uint32_t cap = g_drop_cap ? g_drop_cap * 2 : 64;
        dropped_sets* d = realloc(g_drops, cap * sizeof *d);
        if (d) { g_drops = d; g_drop_cap = cap; }
    }
    if (g_drop_count < g_drop_cap) g_drops[g_drop_count++] = (dropped_sets){ layout, mask };
    ReleaseSRWLockExclusive(&g_drop_lock);
}

static void drops_remove(VkPipelineLayout layout)
{
    if (!layout || !g_drop_count) return;
    AcquireSRWLockExclusive(&g_drop_lock);
    for (uint32_t i = 0; i < g_drop_count; i++) if (g_drops[i].layout == layout) { g_drops[i] = g_drops[--g_drop_count]; break; }
    ReleaseSRWLockExclusive(&g_drop_lock);
}

static void VKAPI_CALL split_bind_sets(VkCommandBuffer cmd, VkPipelineBindPoint bp, VkPipelineLayout layout, uint32_t first, uint32_t count,
                                       const VkDescriptorSet* sets, uint32_t dyn_count, const uint32_t* dyn)
{
    uint32_t mask = 0;
    AcquireSRWLockShared(&g_drop_lock);
    for (uint32_t i = 0; i < g_drop_count; i++) if (g_drops[i].layout == layout) { mask = g_drops[i].mask; break; }
    ReleaseSRWLockShared(&g_drop_lock);
    if (!mask) { real_bind_sets(cmd, bp, layout, first, count, sets, dyn_count, dyn); return; }
    for (uint32_t i = 0; i < count;) {
        if (first + i < 32 && ((mask >> (first + i)) & 1u)) { i++; continue; }
        uint32_t j = i;
        while (j < count && !(first + j < 32 && ((mask >> (first + j)) & 1u))) j++;
        real_bind_sets(cmd, bp, layout, first + i, j - i, sets + i, 0, NULL);
        i = j;
    }
}

void sg_pipeline_split_install(void)
{
    if (real_bind_sets) return;
    real_bind_sets = vkCmdBindDescriptorSets;
    vkCmdBindDescriptorSets = split_bind_sets;
}

static sg_result create_layout(sg_context* ctx, const sg_binding_layout* bindings, uint32_t count, uint32_t push_bytes,
                               VkShaderStageFlags stages, VkDescriptorSetLayout set1, VkDescriptorSetLayout set2, sg_pipeline* out,
                               layout_info* info)
{
    if (count > 32) return sg_fail(SG_ERROR_INVALID_ARG, "too many bindings (%u > 32)", count);
    if (push_bytes > ctx->props.limits.maxPushConstantsSize)   /* a phone's 128 bytes (docs/mobile.md) */
        return sg_fail(SG_ERROR_INVALID_ARG, "%u bytes of push constants exceed the device's %u (maxPushConstantsSize)",
                       push_bytes, ctx->props.limits.maxPushConstantsSize);
    if (!SG_TRANSIENT_SETS && ctx->core->max_push_descriptors && count > ctx->core->max_push_descriptors)
        return sg_fail(SG_ERROR_INVALID_ARG, "%u bindings exceed maxPushDescriptors (%u)", count, ctx->core->max_push_descriptors);
    VkDescriptorSetLayoutBinding* b = info->b;
    /* split (the iOS simulator): set 0 keeps the buffers (one Metal argument buffer), the images go to SG_IMAGE_SET */
    const bool split = ctx->core->split_image_set && SG_TRANSIENT_SETS;
    VkDescriptorSetLayoutBinding imgs[32];
    uint32_t nb = 0, ni = 0;
    for (uint32_t i = 0; i < count; i++) {
        VkDescriptorSetLayoutBinding lb = {
            .binding = bindings[i].binding, .descriptorType = descriptor_type(bindings[i].kind),
            .descriptorCount = 1, .stageFlags = stages,
        };
        bool image = bindings[i].kind == SG_BIND_SAMPLED_IMAGE || bindings[i].kind == SG_BIND_STORAGE_IMAGE;
        if (split && image) imgs[ni++] = lb; else b[nb++] = lb;
        out->bindings[i] = bindings[i];
    }
    out->binding_count = count;
    VkDescriptorSetLayoutCreateInfo* lci = &info->lci;
    *lci = (VkDescriptorSetLayoutCreateInfo){
        .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO,
        .flags = SG_TRANSIENT_SETS ? 0 : VK_DESCRIPTOR_SET_LAYOUT_CREATE_PUSH_DESCRIPTOR_BIT_KHR,
        .bindingCount = nb, .pBindings = b,
    };
    SG_VK(vkCreateDescriptorSetLayout(ctx->device, lci, NULL, &out->set_layout));
    if (split) {   /* every pipeline gets the image set (maybe empty): the modules' images were moved there (create_module) */
        VkDescriptorSetLayoutCreateInfo ici = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO, .bindingCount = ni, .pBindings = imgs };
        SG_VK(vkCreateDescriptorSetLayout(ctx->device, &ici, NULL, &out->image_set_layout));
    }
    /* base_emu.c: the vertex stage's base instance / vertex sit past the pipeline's own push constants */
    const bool bases = ctx->core->emulate_base && (stages & VK_SHADER_STAGE_VERTEX_BIT);
    info->pr = (VkPushConstantRange){ .stageFlags = stages, .offset = 0, .size = bases ? SG_BASE_EMU_OFFSET + 8 : push_bytes };
    if ((set2 || split) && !set1) {
        /* a pipeline layout can't skip set 1: an empty placeholder (one per context) */
        if (!ctx->core->empty_set_layout) {
            VkDescriptorSetLayoutCreateInfo eci = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO };
            SG_VK(vkCreateDescriptorSetLayout(ctx->device, &eci, NULL, &ctx->core->empty_set_layout));
        }
        set1 = ctx->core->empty_set_layout;
    }
    if (split && !set2) set2 = ctx->core->empty_set_layout;   /* set 3 needs sets 1 and 2 to exist */
    info->sets[0] = out->set_layout;   /* sets 1 and 2: the caller's (not owned by the pipeline) */
    info->sets[1] = set1;
    info->sets[2] = set2;
    info->sets[3] = out->image_set_layout;
    info->pci = (VkPipelineLayoutCreateInfo){
        .sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO,
        .setLayoutCount = split ? 4 : set2 ? 3 : set1 ? 2 : 1, .pSetLayouts = info->sets,
        .pushConstantRangeCount = info->pr.size ? 1 : 0, .pPushConstantRanges = &info->pr,
    };
    SG_VK(vkCreatePipelineLayout(ctx->device, &info->pci, NULL, &out->layout));
    out->push_bytes = push_bytes;
    return SG_OK;
}

#ifdef __APPLE__
/* Does the module write memory through a buffer address (a store or an atomic through a PhysicalStorageBuffer pointer)?
   MoltenVK's SPIRV-Cross keeps a value loaded through such a pointer as an expression and writes it out where it is
   used, also when a store through such a pointer lies in between: `uint head = heads.d[i]; heads.d[i] = NONE;` followed
   by a use of `head` reads NONE. glslang's plain output is safe (every load goes into a function variable at once, which
   becomes a statement); spirv-opt's (-O) turns those variables into SSA values and so makes the pattern. Every component
   message was lost that way on macOS (the message program takes its list's head and empties it: OnCollisionStart,
   [Message], [Rpc] never ran). */
static bool spirv_writes_through_addresses(const sg_spirv* s)
{
    const uint32_t* w = s->words;
    const size_t n = s->bytes / 4;
    if (n < 5 || w[3] == 0 || w[3] > (1u << 24)) return false;
    const uint32_t bound = w[3];
    uint8_t* psb = calloc(bound, 1);   /* 1: a pointer type into PhysicalStorageBuffer, 2: a value of such a type */
    if (!psb) return true;
    bool writes = false;
    for (size_t i = 5; i < n && !writes; ) {
        const uint32_t op = w[i] & 0xFFFFu, len = w[i] >> 16;
        if (!len || i + len > n) break;
        const uint32_t* a = w + i;
        uint32_t ptr = 0;
        switch (op) {
        case 32: /* OpTypePointer */ if (len >= 4 && a[1] < bound && a[2] == 5349u) psb[a[1]] = 1; break;
        case 1: case 46: case 55: case 57: case 59: case 61: case 65: case 66: case 67: case 70: case 81: case 83: case 120: case 124: case 169: case 245:
            /* results that can be pointers: (type, result, ...) */
            if (len >= 3 && a[1] < bound && a[2] < bound && psb[a[1]] == 1) psb[a[2]] = 2;
            break;
        case 62: case 63: case 228: /* OpStore, OpCopyMemory, OpAtomicStore */ if (len >= 2) ptr = a[1]; break;
        case 229: case 230: case 232: case 233: case 234: case 235: case 236: case 237: case 238: case 239: case 240: case 241: case 242:
            /* OpAtomicExchange .. OpAtomicXor: (type, result, pointer, ...) */
            if (len >= 4) ptr = a[3];
            break;
        default: break;
        }
        if (ptr && ptr < bound && psb[ptr] == 2) writes = true;
        i += len;
    }
    free(psb);
    return writes;
}
#endif

/* Images out of descriptor set 0 (into SG_IMAGE_SET): where MoltenVK can't put images into a Metal argument buffer
   (the iOS simulator: no native texture swizzle, tier-1 argument buffers), a set holding any image takes a Metal slot per
   binding, and the game's 20-odd buffers then overflow Metal's 31. With the images in a set of their own, set 0 is one
   argument buffer again. Returns true with a malloc'd copy when something moved. */
static bool spirv_move_images(const sg_spirv* s, sg_spirv* out)
{
    const uint32_t* w = s->words;
    const size_t n = s->bytes / 4;
    if (n < 5 || w[0] != 0x07230203u) return false;
    uint32_t bound = w[3];
    if (!bound || bound > (1u << 24)) return false;
    uint8_t* kind = calloc(bound, 1);      /* 1: an image / sampler / sampled image type (through arrays) */
    uint32_t* elem = calloc(bound, sizeof *elem);   /* array / pointer: what it holds (+1) */
    uint32_t* var_type = calloc(bound, sizeof *var_type);
    if (!kind || !elem || !var_type) { free(kind); free(elem); free(var_type); return false; }
    for (size_t i = 5; i < n;) {
        uint32_t op = w[i] & 0xffffu, len = w[i] >> 16;
        if (!len || i + len > n) break;
        if ((op == 25 || op == 26 || op == 27) && w[i + 1] < bound) kind[w[i + 1]] = 1;
        else if ((op == 28 || op == 29) && len >= 3 && w[i + 1] < bound) elem[w[i + 1]] = w[i + 2] + 1;
        else if (op == 32 && len >= 4 && w[i + 1] < bound) elem[w[i + 1]] = w[i + 3] + 1;
        else if (op == 59 && len >= 4 && w[i + 2] < bound) var_type[w[i + 2]] = w[i + 1] + 1;
        i += len;
    }
    uint32_t* copy = NULL;
    for (size_t i = 5; i < n;) {
        uint32_t op = w[i] & 0xffffu, len = w[i] >> 16;
        if (!len || i + len > n) break;
        if (op == 71 && len >= 4 && w[i + 2] == 34 /* DescriptorSet */ && w[i + 3] == 0 && w[i + 1] < bound && var_type[w[i + 1]]) {
            uint32_t t = var_type[w[i + 1]] - 1;
            for (int depth = 0; depth < 8 && t < bound && !kind[t] && elem[t]; depth++) t = elem[t] - 1;
            if (t < bound && kind[t]) {
                if (!copy) { copy = malloc(s->bytes); if (!copy) break; memcpy(copy, w, s->bytes); }
                copy[i + 3] = SG_IMAGE_SET;
            }
        }
        i += len;
    }
    free(kind); free(elem); free(var_type);
    if (!copy) return false;
    out->words = copy;
    out->bytes = s->bytes;
    return true;
}

/* Image arrays longer than SG_SIM_IMAGE_ARRAY, shortened to it (the iOS simulator: Metal family Apple 2 gives a stage 16
   samplers, and a set holding images is never an argument buffer there, so the UI's 64-slot and the components'
   256-slot texture arrays can't be bound). The components module gives its texture set as many slots on such a device
   (comp_module.c comp_tex_slots). Returns true with a malloc'd copy when an array was shortened. */
static bool spirv_clamp_image_arrays(const sg_spirv* s, sg_spirv* out)
{
    const uint32_t* w = s->words;
    const size_t n = s->bytes / 4;
    if (n < 5 || w[0] != 0x07230203u) return false;
    uint32_t bound = w[3];
    if (!bound || bound > (1u << 24)) return false;
    uint8_t* image = calloc(bound, 1);
    uint32_t* const_value = calloc(bound, sizeof *const_value);
    uint32_t* const_type = calloc(bound, sizeof *const_type);
    if (!image || !const_value || !const_type) { free(image); free(const_value); free(const_type); return false; }
    bool any = false;
    for (size_t i = 5; i < n;) {
        uint32_t op = w[i] & 0xffffu, len = w[i] >> 16;
        if (!len || i + len > n) break;
        if ((op == 25 || op == 26 || op == 27) && w[i + 1] < bound) image[w[i + 1]] = 1;
        else if (op == 43 && len >= 4 && w[i + 2] < bound) { const_type[w[i + 2]] = w[i + 1]; const_value[w[i + 2]] = w[i + 3]; }
        else if (op == 28 && len >= 4 && w[i + 2] < bound && image[w[i + 2]] && w[i + 3] < bound && const_value[w[i + 3]] > SG_SIM_IMAGE_ARRAY) any = true;
        i += len;
    }
    if (!any) { free(image); free(const_value); free(const_type); return false; }
    uint32_t* o = malloc(s->bytes + 4 * 4 * 64);
    size_t m = 0, cap = s->bytes / 4 + 4 * 64;
    uint32_t next = bound;
    bool ok = o != NULL;
    for (size_t i = 0; ok && i < 5; i++) o[m++] = w[i];
    for (size_t i = 5; ok && i < n;) {
        uint32_t op = w[i] & 0xffffu, len = w[i] >> 16;
        if (!len || i + len > n) break;
        if (m + len + 4 > cap) { ok = false; break; }
        if (op == 28 && len >= 4 && w[i + 2] < bound && image[w[i + 2]] && w[i + 3] < bound && const_value[w[i + 3]] > SG_SIM_IMAGE_ARRAY) {
            uint32_t c = next++;
            o[m++] = 43u | (4u << 16); o[m++] = const_type[w[i + 3]]; o[m++] = c; o[m++] = SG_SIM_IMAGE_ARRAY;
            o[m++] = w[i]; o[m++] = w[i + 1]; o[m++] = w[i + 2]; o[m++] = c;
            for (uint32_t k = 4; k < len; k++) o[m++] = w[i + k];
        } else {
            memcpy(o + m, w + i, len * 4);
            m += len;
        }
        i += len;
    }
    free(image); free(const_value); free(const_type);
    if (!ok) { free(o); return false; }
    o[3] = next;
    out->words = o;
    out->bytes = m * 4;
    return true;
}

/* A -O module that is larger than its plain one is only kept because project.json names it (sgpu.optimised): plain, it
   spills into scratch memory. That is measured on AMD; another card takes the plain module, which lies beside it in the
   cache (and in a shipped game), until it has been measured there too. And of AMD's only those that can trace rays: an
   older one's driver (an RX 580, 2 January 2027) fell over a large program, and these are the most tangled ones there
   are; the optimised form was measured on an RX 9070 XT. SGPU_OPTIMISED=1 takes the optimised one on any
   card, 0 on none. */
static bool optimised_here(const sg_context* ctx)
{
    const char* e = getenv("SGPU_OPTIMISED");
    return e && e[0] ? e[0] != '0' : ctx->props.vendorID == 0x1002 && ctx->core->ray_query;
}

/* fell.c: the driver has fallen over this module before. Its other form, which create_module takes as it is: the one
   it wasn't given then, or the same one with its functions kept apart. false: there is none */
static _Thread_local bool t_as_it_is;
static bool other_form(const sg_context* ctx, const sg_spirv* s, sg_spirv* out, bool* owned)
{
    sg_spirv plain = { 0 };
    *owned = false;
    if (sg_compile_plain_of(s, &plain) && plain.words && plain.bytes >= 20) {
        const bool had_plain = !optimised_here(ctx) && plain.bytes < s->bytes;
        *out = had_plain ? *s : plain;
        return true;
    }
    uint32_t marked = 0;
    return *owned = sg_spirv_apart(s, out, &marked);
}

/* the module the driver is given for this one: itself, or its plain form (apart.c: the helper process doesn't know the other) */
const sg_spirv* sg_spirv_given(const sg_context* ctx, const sg_spirv* s, sg_spirv* storage)
{
    return !optimised_here(ctx) && sg_compile_plain_of(s, storage) && storage->words && storage->bytes >= 20 && !(storage->bytes & 3) && storage->bytes < s->bytes ? storage : s;
}

static sg_result create_module(sg_context* ctx, const sg_spirv* s, VkShaderModule* out)
{
    if (!s || !s->words || s->bytes < 20 || (s->bytes & 3)) return sg_fail(SG_ERROR_INVALID_ARG, "invalid SPIR-V");
    sg_spirv smaller = { 0 };
    if (!t_as_it_is && !optimised_here(ctx) && sg_compile_plain_of(s, &smaller) && smaller.words && smaller.bytes >= 20 && !(smaller.bytes & 3) && smaller.bytes < s->bytes) s = &smaller;
#ifdef __APPLE__
    /* a -O module that writes through buffer addresses: the plain module it was made from (see above) */
    sg_spirv plain = { 0 };
    if (sg_compile_plain_of(s, &plain) && plain.words && plain.bytes >= 20 && !(plain.bytes & 3) && spirv_writes_through_addresses(s)) s = &plain;
#endif
    /* the iOS simulator: set 0's images in SG_IMAGE_SET (create_layout) */
    sg_spirv moved = { 0 };
    if (ctx->core->split_image_set && SG_TRANSIENT_SETS && spirv_move_images(s, &moved)) s = &moved;
    sg_spirv clamped = { 0 };
    if (ctx->core->split_image_set && spirv_clamp_image_arrays(s, &clamped)) s = &clamped;
    /* no base instance / vertex (the iOS simulator): the vertex module reads them from push constants (base_emu.c) */
    sg_spirv based = { 0 };
    if (ctx->core->emulate_base && sg_spirv_patch_bases(s, &based)) s = &based;
    /* a Vulkan 1.2 device: the 1.6 module rewritten for it (spv_level.c) */
    sg_spirv lower = { 0 };
    if (ctx->core->spirv_minor && sg_spirv_minor(s) > ctx->core->spirv_minor && sg_spirv_downlevel(s, ctx->core->spirv_minor, &lower)) s = &lower;
    /* a big program: its shared functions stay functions (spv_level.c sg_spirv_noinline) */
    sg_spirv flat = { 0 };
    uint32_t marked = 0;
    if (sg_spirv_noinline(s, &flat, &marked)) s = &flat;
    sg_spirv salted = { 0 };
    const char* salt = getenv("SGPU_SPIRV_SALT");
    if (salt && s->bytes >= (salt[0] && salt[1] == 'a' ? 0u : 96u * 1024u)) {   /* (measurements: a cold compile of the big programs; "Xa": of all. Another X each time) */
        salted.words = malloc(s->bytes);
        if (salted.words) { memcpy(salted.words, s->words, s->bytes); salted.bytes = s->bytes; sg_spirv_salt(&salted); s = &salted; }
    }
    VkShaderModuleCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO, .codeSize = s->bytes, .pCode = s->words };
    VkResult r = vkCreateShaderModule(ctx->device, &ci, NULL, out);
    sg_spirv_free(&lower);   /* (plain is borrowed from compile.c's registry) */
    sg_spirv_free(&flat);
    sg_spirv_free(&salted);
    free((void*)moved.words);
    free((void*)clamped.words);
    free((void*)based.words);
    if (r != VK_SUCCESS) return sg_fail(SG_ERROR, "vkCreateShaderModule failed: %d", (int)r);
    return SG_OK;
}

/* ------------------------------------------------------------------ -O autotune (autotune.c)
 * A "-O" stage comes with two modules (plain and spirv-opt -O). Unless a decision is cached, both pipelines are created
 * (the -O one on a second thread), the driver's statistics of each are compared by sg_autotune_cost, the loser is
 * destroyed and the decision stored. */
/* The background -O tuning worker never compiles while the game does: the game's creations (the loader's threads, the
   render thread's on-demand pipelines) hold this lock shared, so they still run in parallel; the worker holds it
   exclusively. (Exclusive for everyone made a cold start 3.7 times slower, 60 to 224 s, and did not stop the driver
   crash below: see the graveyard.) */
static SRWLOCK g_compile_lock = SRWLOCK_INIT;

/* The graveyard: autotune's throwaway pipelines (a race's loser, the tuning worker's candidate) and the worker's finished
   jobs (layouts, modules) are destroyed only at shutdown, never moments after their creation. The NVIDIA driver kept
   crashing on one of its own threads (nvoglv64.dll+0x119ce5, reading 0x10) right after the worker's decisions, also
   with every compile serialized: work the driver still did in the background on a pipeline the worker had already
   destroyed. Ordinary applications keep their pipelines; so does this now. A few hundred pipelines at most. */
typedef struct grave { VkDevice dev; VkPipeline pipe; struct grave* next; } grave;
static SRWLOCK g_grave_lock = SRWLOCK_INIT;
static grave*  g_graves;
static void bury_pipeline(VkDevice dev, VkPipeline pipe)
{
    if (!pipe) return;
    grave* g = malloc(sizeof *g);
    if (!g) return;   /* leaked rather than destroyed early */
    g->dev = dev; g->pipe = pipe;
    AcquireSRWLockExclusive(&g_grave_lock);
    g->next = g_graves; g_graves = g;
    ReleaseSRWLockExclusive(&g_grave_lock);
}

typedef struct race_job {
    VkDevice dev; VkPipelineCache cache;
    const VkComputePipelineCreateInfo* cci; const VkGraphicsPipelineCreateInfo* gci;
    VkPipeline pipe; VkResult vr;
} race_job;

static DWORD WINAPI race_thread(void* arg)
{
    race_job* j = arg;
    j->vr = j->gci ? vkCreateGraphicsPipelines(j->dev, j->cache, 1, j->gci, NULL, &j->pipe)
                   : vkCreateComputePipelines(j->dev, j->cache, 1, j->cci, NULL, &j->pipe);
    return 0;
}

/* Creates the pipeline from create info A (plain) or B (-O) by `decision` (0 / 1), or races both (-1) and keeps the
   cheaper; *used_opt says which one *out is. */
static VkResult autotune_create_locked(sg_context* ctx, uint64_t key, uint64_t portable, int decision, uint32_t local_size,
                                const VkComputePipelineCreateInfo* ca, const VkComputePipelineCreateInfo* cb,
                                const VkGraphicsPipelineCreateInfo* ga, const VkGraphicsPipelineCreateInfo* gb,
                                VkPipeline* out, bool* used_opt)
{
    VkDevice dev = ctx->device;
    VkPipelineCache cache = sg_apart_cache() ? sg_apart_cache() : ctx->core->pipeline_cache;
    const bool graphics = ga != NULL;
    *used_opt = decision == 1;
    if (decision >= 0) {
        return graphics ? vkCreateGraphicsPipelines(dev, cache, 1, decision ? gb : ga, NULL, out)
                        : vkCreateComputePipelines(dev, cache, 1, decision ? cb : ca, NULL, out);
    }
    char label[256];
    snprintf(label, sizeof label, "%s", sg_shader_stats_current_label());
    /* both candidates, one after the other */
    race_job job = { dev, cache, cb, gb, VK_NULL_HANDLE, VK_ERROR_UNKNOWN };
    race_thread(&job);
    VkPipeline a = VK_NULL_HANDLE;
    VkResult va = graphics ? vkCreateGraphicsPipelines(dev, cache, 1, ga, NULL, &a) : vkCreateComputePipelines(dev, cache, 1, ca, NULL, &a);
    if (va != VK_SUCCESS || job.vr != VK_SUCCESS) {
        /* one of them failed: keep the other, decide nothing */
        if (va == VK_SUCCESS) { bury_pipeline(dev, job.pipe); *out = a; *used_opt = false; return va; }
        bury_pipeline(dev, a);
        *out = job.pipe; *used_opt = job.vr == VK_SUCCESS;
        return job.vr;
    }
    sg_autotune_stats sa, sb;
    bool use_opt = false;
    if (sg_autotune_read(ctx, a, graphics, local_size, &sa) && sg_autotune_read(ctx, job.pipe, graphics, local_size, &sb)) {
        use_opt = sg_autotune_cost(&sb) < sg_autotune_cost(&sa);
        sg_autotune_store(ctx, key, portable, use_opt, label, &sa, &sb);
    }
    bury_pipeline(dev, use_opt ? a : job.pipe);
    *out = use_opt ? job.pipe : a;
    *used_opt = use_opt;
    return VK_SUCCESS;
}

/* Every creation into the shared pipeline cache (both of a race's) holds it shared: a snapshot never reads it meanwhile. */
static VkResult autotune_create(sg_context* ctx, uint64_t key, uint64_t portable, int decision, uint32_t local_size,
                                const VkComputePipelineCreateInfo* ca, const VkComputePipelineCreateInfo* cb,
                                const VkGraphicsPipelineCreateInfo* ga, const VkGraphicsPipelineCreateInfo* gb,
                                VkPipeline* out, bool* used_opt)
{
    sg_pipeline_cache_enter(ctx);
    AcquireSRWLockShared(&g_compile_lock);
    VkResult r = autotune_create_locked(ctx, key, portable, decision, local_size, ca, cb, ga, gb, out, used_opt);
    ReleaseSRWLockShared(&g_compile_lock);
    sg_pipeline_cache_leave(ctx);
    return r;
}

/* decision for a set of stages: -1 race, 0 plain, 1 -O (the old rule when the driver gives no statistics: -O when smaller) */
static int autotune_decide(sg_context* ctx, const sg_spirv* const* plain, const sg_spirv* alt, const bool* has, uint32_t n, uint64_t* key,
                           uint64_t* portable, bool* old_rule_opt)
{
    uint64_t hashes[8] = { 0 };
    bool any = false;
    size_t bytes_plain = 0, bytes_opt = 0;
    for (uint32_t i = 0; i < n; i++) {
        if (!plain[i]) continue;
        hashes[i * 2] = sg_hash64(plain[i]->words, plain[i]->bytes, 0);
        if (has[i]) { any = true; hashes[i * 2 + 1] = sg_hash64(alt[i].words, alt[i].bytes, 0); }
        bytes_plain += plain[i]->bytes;
        bytes_opt += has[i] ? alt[i].bytes : plain[i]->bytes;
    }
    if (!any) return 0;
    const bool cached = sg_autotune_mode() == SG_AUTOTUNE_CACHED;
    if (!sg_autotune_on() || (!ctx->core->pipeline_stats && !cached)) return bytes_opt < bytes_plain ? 1 : 0;
    *key = sg_autotune_key(ctx, hashes, n * 2);
    if (portable) *portable = sg_autotune_portable_key(hashes, n * 2);
    if (old_rule_opt) *old_rule_opt = bytes_opt < bytes_plain;
    int d = sg_autotune_decision(ctx, *key);
    uint64_t from = *key;
    /* a decision made on another driver / GPU (shipped with the game): trusted unless SGPU_AUTOTUNE_VERIFY=1 */
    if (d < 0 && !sg_autotune_verify()) { d = sg_autotune_decision(ctx, portable ? *portable : 0); from = portable ? *portable : 0; }
    /* SGPU_AUTOTUNE_TRACE=1: the stored decisions that override the old rule (bisecting a decision the driver fails on) */
    if (d >= 0 && d != (bytes_opt < bytes_plain ? 1 : 0)) {
        const char* t = getenv("SGPU_AUTOTUNE_TRACE");
        if (t && t[0] == '1') fprintf(stderr, "[autotune] override %016llx %s -> %s\n", (unsigned long long)from, sg_shader_stats_current_label(), d ? "-O" : "plain");
    }
    if (d < 0 && cached) d = bytes_opt < bytes_plain ? 1 : 0;   /* cached mode never races or tunes */
    return d;
}

/* ------------------------------------------------------------------ background tuning (SGPU_AUTOTUNE_MODE=background)
 * Without a cached decision the pipeline is created from the old rule's module (as fast as with autotune off) and the
 * other module is compiled later on one low-priority worker thread, with its own copy of every create info and its own
 * pipeline layout (so the caller's set layouts may go away meanwhile). The worker compares the two by their statistics
 * and stores the decision; the next launch creates the winner (already in the VkPipelineCache). */
typedef struct gfx_copy {
    VkPipelineShaderStageCreateInfo stages[2];
    char entries[2][64];
    VkPipelineVertexInputStateCreateInfo vi;
    VkPipelineInputAssemblyStateCreateInfo ia;
    VkPipelineViewportStateCreateInfo vp;
    VkPipelineRasterizationStateCreateInfo rs;
    VkPipelineMultisampleStateCreateInfo ms;
    VkPipelineDepthStencilStateCreateInfo ds;
    VkPipelineColorBlendAttachmentState att[SG_MAX_COLOR_ATTACHMENTS];
    VkPipelineColorBlendStateCreateInfo cb;
    VkDynamicState dyn[8];
    VkPipelineDynamicStateCreateInfo dy;
    VkFormat colors[SG_MAX_COLOR_ATTACHMENTS];
    VkPipelineRenderingCreateInfo rci;
    VkGraphicsPipelineCreateInfo ci;
} gfx_copy;

typedef struct tune_job {
    struct tune_job* next;
    sg_context* ctx;
    uint64_t key, portable;
    char label[256];
    bool graphics, a_is_opt;
    uint32_t local_size;
    sg_autotune_stats a;               /* the pipeline the caller got */
    VkDescriptorSetLayout set0;
    VkPipelineLayout layout;
    VkShaderModule mods[2];            /* candidate B's stages */
    char entry[64];
    VkComputePipelineCreateInfo cci;
    gfx_copy g;
} tune_job;

static SRWLOCK            g_tune_lock = SRWLOCK_INIT;
static CONDITION_VARIABLE g_tune_cv = CONDITION_VARIABLE_INIT;
static tune_job*          g_tune_head;
static tune_job*          g_tune_tail;
static HANDLE             g_tune_thread;
static bool               g_tune_stop;
static uint32_t           g_tune_pending, g_tune_done;
static tune_job*          g_tune_dead;   /* finished jobs, freed at shutdown */

static void tune_job_free(tune_job* j)
{
    VkDevice dev = j->ctx->device;
    for (int i = 0; i < 2; i++) if (j->mods[i]) vkDestroyShaderModule(dev, j->mods[i], NULL);
    if (j->layout) vkDestroyPipelineLayout(dev, j->layout, NULL);
    if (j->set0) vkDestroyDescriptorSetLayout(dev, j->set0, NULL);
    free(j);
}

/* The worker runs at the lowest priority and starves on a busy machine, so it must never hold anything the render
   thread waits for: it compiles into a cache of its own (the shared one is internally synchronized, a lock an
   on-demand pipeline would wait on), which the pipeline cache saver merges into the shared one (context.c). */
static void tune_job_run(tune_job* j)
{
    sg_context* ctx = j->ctx;
    VkPipeline b = VK_NULL_HANDLE;
    VkPipelineCache cache = VK_NULL_HANDLE;
    VkPipelineCacheCreateInfo pci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO };
    if (vkCreatePipelineCache(ctx->device, &pci, NULL, &cache) != VK_SUCCESS) cache = VK_NULL_HANDLE;
    /* The compile and the statistics read hold g_compile_lock exclusively, at normal priority meanwhile: the game
       may be waiting for the lock, and a starved holder would stall it. The candidate goes to the graveyard. */
    HANDLE self = GetCurrentThread();
    int priority = GetThreadPriority(self);
    SetThreadPriority(self, THREAD_PRIORITY_NORMAL);
    sg_pipeline_cache_enter(ctx);   /* the cache saver's snapshot never overlaps this compile either (same order as autotune_create) */
    AcquireSRWLockExclusive(&g_compile_lock);
    VkResult vr = j->graphics ? vkCreateGraphicsPipelines(ctx->device, cache, 1, &j->g.ci, NULL, &b)
                              : vkCreateComputePipelines(ctx->device, cache, 1, &j->cci, NULL, &b);
    sg_autotune_stats sb;
    if (vr == VK_SUCCESS && sg_autotune_read(ctx, b, j->graphics, j->local_size, &sb)) {
        const sg_autotune_stats* plain = j->a_is_opt ? &sb : &j->a;
        const sg_autotune_stats* opt = j->a_is_opt ? &j->a : &sb;
        bool use_opt = sg_autotune_cost(opt) < sg_autotune_cost(plain);
        sg_autotune_store(ctx, j->key, j->portable, use_opt, j->label, plain, opt);
    }
    bury_pipeline(ctx->device, b);
    ReleaseSRWLockExclusive(&g_compile_lock);
    sg_pipeline_cache_leave(ctx);
    SetThreadPriority(self, priority);
    sg_pipeline_cache_adopt(ctx, cache);   /* the next launch finds the winner in the shared cache */
}

static DWORD WINAPI tune_worker(void* arg)
{
    /* the in-game worker runs at the lowest priority; the extra drain workers of SGPU_AUTOTUNE_FINISH at normal */
    SetThreadPriority(GetCurrentThread(), arg ? THREAD_PRIORITY_NORMAL : THREAD_PRIORITY_LOWEST);
    for (;;) {
        AcquireSRWLockExclusive(&g_tune_lock);
        while (!g_tune_head && !g_tune_stop) SleepConditionVariableSRW(&g_tune_cv, &g_tune_lock, INFINITE, 0);
        tune_job* j = g_tune_head;
        if (j) { g_tune_head = j->next; if (!g_tune_head) g_tune_tail = NULL; }
        ReleaseSRWLockExclusive(&g_tune_lock);
        if (!j) return 0;   /* stopping and nothing left */
        tune_job_run(j);
        AcquireSRWLockExclusive(&g_tune_lock);
        j->next = g_tune_dead; g_tune_dead = j;   /* its layouts and modules go at shutdown (see the graveyard) */
        g_tune_pending--; g_tune_done++;
        ReleaseSRWLockExclusive(&g_tune_lock);
    }
}

static void tune_enqueue(tune_job* j)
{
    AcquireSRWLockExclusive(&g_tune_lock);
    j->next = NULL;
    if (g_tune_tail) g_tune_tail->next = j; else g_tune_head = j;
    g_tune_tail = j;
    g_tune_pending++;
    if (!g_tune_thread) { g_tune_stop = false; g_tune_thread = CreateThread(NULL, 0, tune_worker, NULL, 0, NULL); }
    ReleaseSRWLockExclusive(&g_tune_lock);
    WakeConditionVariable(&g_tune_cv);
    if (!g_tune_thread) { tune_job_free(j); }   /* no thread: drop it (decided next launch) */
}

/* Called by sg_context_destroy: SGPU_AUTOTUNE_FINISH=1 waits for every queued decision (export / packaging runs),
   otherwise the queue is dropped after the job in progress (its programs get decided on a later launch). */
void sg_autotune_shutdown(sg_context* ctx)
{
    AcquireSRWLockExclusive(&g_tune_lock);
    HANDLE th = g_tune_thread;
    const char* fin = getenv("SGPU_AUTOTUNE_FINISH");
    bool finish = fin && fin[0] == '1';
    tune_job* drop = NULL;
    if (!finish) {
        /* drop this context's queued jobs */
        tune_job** p = &g_tune_head;
        g_tune_tail = NULL;
        while (*p) {
            tune_job* j = *p;
            if (j->ctx == ctx) { *p = j->next; j->next = drop; drop = j; g_tune_pending--; }
            else { g_tune_tail = j; p = &j->next; }
        }
    }
    if (finish && g_tune_pending)
        fprintf(stderr, "[autotune] finishing %u queued decision(s)\n", g_tune_pending);
    g_tune_stop = true;
    g_tune_thread = NULL;
    ReleaseSRWLockExclusive(&g_tune_lock);
    WakeAllConditionVariable(&g_tune_cv);
    /* draining: help the worker with one normal-priority thread per core (driver compiles are single threaded) */
    HANDLE helpers[32];
    uint32_t nh = 0;
    /* the job in progress is waited for: at the lowest priority a busy machine starves it (minutes at exit) */
    if (th) SetThreadPriority(th, THREAD_PRIORITY_NORMAL);
    if (finish && th) {
        SYSTEM_INFO si;
        GetSystemInfo(&si);
        uint32_t want = si.dwNumberOfProcessors > 1 ? si.dwNumberOfProcessors - 1 : 0;
        if (want > 32) want = 32;
        for (uint32_t i = 0; i < want; i++) if ((helpers[nh] = CreateThread(NULL, 0, tune_worker, (void*)1, 0, NULL)) != NULL) nh++;
    }
    if (th) { WaitForSingleObject(th, INFINITE); CloseHandle(th); }
    for (uint32_t i = 0; i < nh; i++) { WaitForSingleObject(helpers[i], INFINITE); CloseHandle(helpers[i]); }
    while (drop) { tune_job* n = drop->next; tune_job_free(drop); drop = n; }
    /* the graveyard, once the device is idle: every finished job of this context and every buried pipeline */
    vkDeviceWaitIdle(ctx->device);
    AcquireSRWLockExclusive(&g_tune_lock);
    tune_job** dp = &g_tune_dead;
    tune_job* dead = NULL;
    while (*dp) { tune_job* j = *dp; if (j->ctx == ctx) { *dp = j->next; j->next = dead; dead = j; } else dp = &j->next; }
    ReleaseSRWLockExclusive(&g_tune_lock);
    while (dead) { tune_job* n = dead->next; tune_job_free(dead); dead = n; }
    AcquireSRWLockExclusive(&g_grave_lock);
    grave** gp = &g_graves;
    grave* gone = NULL;
    while (*gp) { grave* g = *gp; if (g->dev == ctx->device) { *gp = g->next; g->next = gone; gone = g; } else gp = &g->next; }
    ReleaseSRWLockExclusive(&g_grave_lock);
    while (gone) { grave* n = gone->next; vkDestroyPipeline(gone->dev, gone->pipe, NULL); free(gone); gone = n; }
    if (g_tune_done && (getenv("SGPU_AUTOTUNE_TRACE") || getenv("SGPU_COMPILE_TRACE")))
        fprintf(stderr, "[autotune] %u background decision(s) this run\n", g_tune_done);
}

/* the job's own set 0 + pipeline layout, equal to the caller's (set 1 / set 2 handles are only read now) */
static bool tune_job_layout(sg_context* ctx, tune_job* j, const VkDescriptorSetLayoutCreateInfo* lci, const VkPipelineLayoutCreateInfo* pci)
{
    if (vkCreateDescriptorSetLayout(ctx->device, lci, NULL, &j->set0) != VK_SUCCESS) return false;
    VkDescriptorSetLayout sets[3] = { j->set0, VK_NULL_HANDLE, VK_NULL_HANDLE };
    for (uint32_t i = 1; i < pci->setLayoutCount && i < 3; i++) sets[i] = pci->pSetLayouts[i];
    VkPipelineLayoutCreateInfo p = *pci;
    p.pSetLayouts = sets;
    return vkCreatePipelineLayout(ctx->device, &p, NULL, &j->layout) == VK_SUCCESS;
}

static tune_job* tune_job_new(sg_context* ctx, const char* label, uint64_t key, uint64_t portable, bool graphics, bool a_is_opt,
                              VkPipeline a, uint32_t local_size)
{
    tune_job* j = calloc(1, sizeof *j);
    if (!j) return NULL;
    j->ctx = ctx; j->key = key; j->portable = portable; j->graphics = graphics; j->a_is_opt = a_is_opt;
    j->local_size = local_size;
    snprintf(j->label, sizeof j->label, "%s", label);
    if (!sg_autotune_read(ctx, a, graphics, local_size, &j->a)) { free(j); return NULL; }
    return j;
}

static void tune_compute(sg_context* ctx, const char* label, uint64_t key, uint64_t portable, bool a_is_opt, VkPipeline a, uint32_t local_size,
                         const sg_spirv* b_spv, const VkComputePipelineCreateInfo* ci, const layout_info* li)
{
    tune_job* j = tune_job_new(ctx, label, key, portable, false, a_is_opt, a, local_size);
    if (!j) return;
    if (!tune_job_layout(ctx, j, &li->lci, &li->pci) || create_module(ctx, b_spv, &j->mods[0]) != SG_OK) { tune_job_free(j); return; }
    snprintf(j->entry, sizeof j->entry, "%s", ci->stage.pName);
    j->cci = *ci;
    j->cci.pNext = NULL;
    j->cci.stage.module = j->mods[0];
    j->cci.stage.pName = j->entry;
    j->cci.layout = j->layout;
    tune_enqueue(j);
}

static void tune_graphics(sg_context* ctx, const char* label, uint64_t key, uint64_t portable, bool a_is_opt, VkPipeline a,
                          const sg_spirv* const* b_spv, const VkGraphicsPipelineCreateInfo* ci, const layout_info* li)
{
    tune_job* j = tune_job_new(ctx, label, key, portable, true, a_is_opt, a, 0);
    if (!j) return;
    if (!tune_job_layout(ctx, j, &li->lci, &li->pci)) { tune_job_free(j); return; }
    gfx_copy* g = &j->g;
    for (uint32_t i = 0; i < ci->stageCount && i < 2; i++) {
        if (create_module(ctx, b_spv[i], &j->mods[i]) != SG_OK) { tune_job_free(j); return; }
        g->stages[i] = ci->pStages[i];
        g->stages[i].module = j->mods[i];
        snprintf(g->entries[i], sizeof g->entries[i], "%s", ci->pStages[i].pName);
        g->stages[i].pName = g->entries[i];
    }
    g->vi = *ci->pVertexInputState; g->ia = *ci->pInputAssemblyState; g->vp = *ci->pViewportState;
    g->rs = *ci->pRasterizationState; g->ms = *ci->pMultisampleState; g->ds = *ci->pDepthStencilState;
    g->cb = *ci->pColorBlendState;
    for (uint32_t i = 0; i < g->cb.attachmentCount && i < SG_MAX_COLOR_ATTACHMENTS; i++) g->att[i] = ci->pColorBlendState->pAttachments[i];
    g->cb.pAttachments = g->att;
    g->dy = *ci->pDynamicState;
    for (uint32_t i = 0; i < g->dy.dynamicStateCount && i < 8; i++) g->dyn[i] = ci->pDynamicState->pDynamicStates[i];
    g->dy.pDynamicStates = g->dyn;
    g->rci = *(const VkPipelineRenderingCreateInfo*)ci->pNext;
    g->rci.pNext = NULL;
    for (uint32_t i = 0; i < g->rci.colorAttachmentCount && i < SG_MAX_COLOR_ATTACHMENTS; i++) g->colors[i] = g->rci.pColorAttachmentFormats[i];
    g->rci.pColorAttachmentFormats = g->colors;
    g->ci = *ci;
    g->ci.pNext = &g->rci;
    g->ci.pStages = g->stages;
    g->ci.pVertexInputState = &g->vi; g->ci.pInputAssemblyState = &g->ia; g->ci.pViewportState = &g->vp;
    g->ci.pRasterizationState = &g->rs; g->ci.pMultisampleState = &g->ms; g->ci.pDepthStencilState = &g->ds;
    g->ci.pColorBlendState = &g->cb; g->ci.pDynamicState = &g->dy;
    g->ci.layout = j->layout;
    tune_enqueue(j);
}

/* LocalSize from OpExecutionMode (or OpExecutionModeId + OpConstant). */
static void reflect_local_size(const sg_spirv* s, const char* entry, uint32_t out[3])
{
    out[0] = out[1] = out[2] = 1;
    const uint32_t* w = s->words;
    size_t n = s->bytes / 4;
    if (n < 5 || w[0] != 0x07230203) return;
    uint32_t entry_id = UINT32_MAX;
    /* first pass: entry point id */
    for (size_t i = 5; i < n;) {
        uint32_t op = w[i] & 0xffff, len = w[i] >> 16;
        if (!len || i + len > n) break;
        if (op == 15 /* OpEntryPoint */ && len >= 4 && w[i + 1] == 5 /* GLCompute */) {
            const char* name = (const char*)&w[i + 3];
            if (!entry || strcmp(name, entry) == 0) { entry_id = w[i + 2]; break; }
        }
        i += len;
    }
    uint32_t ids[3] = { 0, 0, 0 };
    bool by_id = false;
    for (size_t i = 5; i < n;) {
        uint32_t op = w[i] & 0xffff, len = w[i] >> 16;
        if (!len || i + len > n) break;
        if ((op == 16 || op == 331) && len >= 6 && (entry_id == UINT32_MAX || w[i + 1] == entry_id)) {
            uint32_t mode = w[i + 2];
            if (op == 16 && mode == 17 /* LocalSize */) { out[0] = w[i + 3]; out[1] = w[i + 4]; out[2] = w[i + 5]; return; }
            if (op == 331 && mode == 38 /* LocalSizeId */) { ids[0] = w[i + 3]; ids[1] = w[i + 4]; ids[2] = w[i + 5]; by_id = true; }
        }
        i += len;
    }
    if (!by_id) return;
    for (size_t i = 5; i < n;) {
        uint32_t op = w[i] & 0xffff, len = w[i] >> 16;
        if (!len || i + len > n) break;
        if ((op == 43 /* OpConstant */ || op == 50 /* OpSpecConstant */) && len >= 4)
            for (int k = 0; k < 3; k++) if (w[i + 2] == ids[k]) out[k] = w[i + 3];
        i += len;
    }
}

sg_result sg_compute_pipeline_create(sg_context* ctx, const sg_spirv* spirv, const char* entry,
                                     const sg_binding_layout* bindings, uint32_t binding_count,
                                     uint32_t push_bytes, sg_pipeline* out)
{
    return sg_compute_pipeline_create_ex(ctx, spirv, entry, bindings, binding_count, push_bytes, VK_NULL_HANDLE, out);
}

sg_result sg_compute_pipeline_create_ex(sg_context* ctx, const sg_spirv* spirv, const char* entry,
                                        const sg_binding_layout* bindings, uint32_t binding_count,
                                        uint32_t push_bytes, VkDescriptorSetLayout set1, sg_pipeline* out)
{
    return sg_compute_pipeline_create_sets(ctx, spirv, entry, bindings, binding_count, push_bytes, set1, VK_NULL_HANDLE, out);
}

static sg_result compute_pipeline_create(sg_context* ctx, const sg_spirv* spirv, const char* entry,
                                         const sg_binding_layout* bindings, uint32_t binding_count,
                                         uint32_t push_bytes, VkDescriptorSetLayout set1, VkDescriptorSetLayout set2,
                                         sg_pipeline* out);

/* a pending module (an asynchronous compile, compile.c) is resolved here, so every pipeline creation accepts one */
/* The large programs of an old AMD card (no ray tracing) are built without the driver's optimising. Its compiler takes minutes for a single one, and it falls over one in the end
   (an RX 580, 2 January 2027: 196 programs in 2,100 s of its work, one page 188 s, then an access violation in amdvlk64.dll, three times at the same place).
   SGPU_QUICK=0: none; 1: on any card, those that are this machine's alone (pages, sounds, effects); 2: all large ones on any card. */
#define QUICK_BYTES (80u * 1024u)      /* (below that it took ten seconds at most on the RX 580, optimised, and never fell: 141 programs in 222 s of its work) */
static _Thread_local bool t_quick;
static bool quick_here(const sg_context* ctx, size_t bytes)
{
    const char* e = getenv("SGPU_QUICK");
    const int how = e && e[0] ? atoi(e) : ctx->props.vendorID == 0x1002u && !ctx->core->ray_query ? 2 : 0;
    return bytes >= QUICK_BYTES && sg_fell_named() && (how == 2 || (how == 1 && sg_fell_is_own()));      /* (the engine's own were never the trouble, and they are in every picture) */
}

/* (fell.c) */
static sg_result compute_or_other(sg_context* ctx, const sg_spirv* spirv, const char* entry,
                                  const sg_binding_layout* bindings, uint32_t binding_count,
                                  uint32_t push_bytes, VkDescriptorSetLayout set1, VkDescriptorSetLayout set2,
                                  sg_pipeline* out)
{
    const uint64_t key = spirv && spirv->words ? sg_hash64(spirv->words, spirv->bytes, 0) : 0;
    if (sg_fell_is_second()) {      /* (optimised, as any other card gets it. Falls it, that is written down for good: 10, fell.c) */
        if (!key || sg_fell_quick_only(key)) { memset(out, 0, sizeof *out); return sg_fail(SG_ERROR, "it stays as it is"); }
        sg_fell_begin(key, 10);
        sg_result r2 = compute_pipeline_create(ctx, spirv, entry, bindings, binding_count, push_bytes, set1, set2, out);
        sg_fell_end();
        return r2;
    }
    const uint32_t times = key ? sg_fell_times(key) : 0;
    sg_spirv other = { 0 };
    bool owned = false;
    const bool quick = key && quick_here(ctx, spirv->bytes);
    /* in this order: as the card gets it; then the other way about optimising; then the other form without it. A card that gets them without: the other form without, then optimised */
    const bool form = times == (quick ? 1u : 2u), has = form && other_form(ctx, spirv, &other, &owned);
    if (times >= 3) {
        memset(out, 0, sizeof *out);
        sg_fell_leave_out();
        return sg_fail(SG_ERROR, "left out: this card's driver falls over it");
    }
    if (has) { spirv = &other; t_as_it_is = true; }
    t_quick = quick ? times == 0 || has : times > 0;
    sg_fell_note_quick(t_quick);
    sg_fell_begin(key, times);
    sg_result r = compute_pipeline_create(ctx, spirv, entry, bindings, binding_count, push_bytes, set1, set2, out);
    sg_fell_end();
    t_as_it_is = t_quick = false;
    if (owned) sg_spirv_free(&other);
    return r;
}

sg_result sg_compute_pipeline_create_sets(sg_context* ctx, const sg_spirv* spirv, const char* entry,
                                          const sg_binding_layout* bindings, uint32_t binding_count,
                                          uint32_t push_bytes, VkDescriptorSetLayout set1, VkDescriptorSetLayout set2,
                                          sg_pipeline* out)
{
    sg_pipe_batch* batch = sg_pipe_batch_current();   /* a progressive load (pipeline_batch.c): a worker creates it */
    if (batch) return sg_pipe_batch_add_compute(batch, spirv, entry, bindings, binding_count, push_bytes, set1, set2, out);
    if (!sg_spirv_pending(spirv)) return compute_or_other(ctx, spirv, entry, bindings, binding_count, push_bytes, set1, set2, out);
    sg_spirv real;
    sg_result r = sg_spirv_resolve(spirv, &real);
    if (r) { memset(out, 0, sizeof *out); return r; }
    r = compute_or_other(ctx, &real, entry, bindings, binding_count, push_bytes, set1, set2, out);
    sg_spirv_free(&real);
    return r;
}

static sg_result compute_pipeline_create(sg_context* ctx, const sg_spirv* spirv, const char* entry,
                                         const sg_binding_layout* bindings, uint32_t binding_count,
                                         uint32_t push_bytes, VkDescriptorSetLayout set1, VkDescriptorSetLayout set2,
                                         sg_pipeline* out)
{
    memset(out, 0, sizeof *out);
    out->bind_point = VK_PIPELINE_BIND_POINT_COMPUTE;
    layout_info li;
    sg_binding_layout trimmed[32];
    if (ctx->core->trim_layouts && binding_count <= 32) {
        binding_count = trim_bindings(bindings, binding_count, module_set0_bindings(spirv), trimmed);
        bindings = trimmed;
    }
    uint32_t dropped = 0;
    if (ctx->core->split_image_set && (set1 || set2)) {
        uint32_t used = module_sets_used(spirv);
        if (set1 && !(used & 2u)) { set1 = VK_NULL_HANDLE; dropped |= 2u; }
        if (set2 && !(used & 4u)) { set2 = VK_NULL_HANDLE; dropped |= 4u; }
    }
    sg_result r = create_layout(ctx, bindings, binding_count, push_bytes, VK_SHADER_STAGE_COMPUTE_BIT, set1, set2, out, &li);
    if (!r) drops_add(out->layout, dropped);
    if (r) { sg_pipeline_destroy(ctx, out); return r; }
    const bool stub = sg_pipeline_dump_stub();
    sg_spirv stub_spv;
    VkShaderModule mod;
    r = create_module(ctx, stub ? sg_pipeline_dump_stub_spirv(VK_SHADER_STAGE_COMPUTE_BIT, &stub_spv) : spirv, &mod);
    if (r) { sg_pipeline_destroy(ctx, out); return r; }
    reflect_local_size(spirv, entry ? entry : "main", out->local_size);
    out->access = sg_spv_access(spirv->words, spirv->bytes / 4);
    VkComputePipelineCreateInfo ci = {
        .sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO,
        .stage = { .sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO, .stage = VK_SHADER_STAGE_COMPUTE_BIT,
                   .module = mod, .pName = entry ? entry : "main" },
        .layout = out->layout,
        .flags = (t_quick ? VK_PIPELINE_CREATE_DISABLE_OPTIMIZATION_BIT : 0) | (sg_apart_cache() ? VK_PIPELINE_CREATE_FAIL_ON_PIPELINE_COMPILE_REQUIRED_BIT : 0),      /* (apart.c: it was compiled elsewhere, and isn't here) */
    };
    VkPipelineCreationFeedback fb = { 0 }, stage_fb[1] = { 0 };
    VkPipelineCreationFeedbackCreateInfo fbi = { .sType = VK_STRUCTURE_TYPE_PIPELINE_CREATION_FEEDBACK_CREATE_INFO,
                                                 .pPipelineCreationFeedback = &fb, .pipelineStageCreationFeedbackCount = 1,
                                                 .pPipelineStageCreationFeedbacks = stage_fb };
    const bool stats = ctx->core->pipeline_stats;
    if (stats) { ci.flags |= sg_shader_stats_flags(ctx); ci.pNext = &fbi; }
    const double stats_t0 = stats ? sg_time_seconds() : 0.0;
    /* -O autotune: the -O twin of this module, when compile.c made one */
    sg_spirv alt = { 0 };
    bool has_alt = !stub && sg_autotune_alternate(spirv, &alt, NULL, NULL);
    uint64_t tune_key = 0, tune_portable = 0;
    bool old_rule_opt = false;
    const sg_spirv* plains[1] = { spirv };
    int decision = has_alt ? autotune_decide(ctx, plains, &alt, &has_alt, 1, &tune_key, &tune_portable, &old_rule_opt) : 0;
    /* background mode: no decision yet -> the old rule's module now, the other one on the tuning thread */
    const bool tune_later = decision < 0 && sg_autotune_mode() == SG_AUTOTUNE_BACKGROUND;
    char crumb[256];        /* (as below) */
    snprintf(crumb, sizeof crumb, "%s", sg_shader_stats_current_label());
    if (!strncmp(crumb, "unlabeled", 9)) snprintf(crumb, sizeof crumb, "engine step %u bytes #%08x", (unsigned)spirv->bytes, (unsigned)sg_hash64(spirv->words, spirv->bytes, 0));
    char tune_label[256];   /* the stats record clears this thread's label before the job is queued */
    snprintf(tune_label, sizeof tune_label, "%s", tune_later ? sg_shader_stats_current_label() : "");
    if (tune_later) decision = old_rule_opt ? 1 : 0;
    VkShaderModule mod_alt = VK_NULL_HANDLE;
    if (decision != 0 && create_module(ctx, &alt, &mod_alt) != SG_OK) decision = 0;
    VkComputePipelineCreateInfo ci_alt = ci;
    ci_alt.stage.module = mod_alt;
    ci_alt.pNext = NULL;
    uint32_t dump = 0;
    double dump_t0 = 0.0;
    if (sg_pipeline_dump_on()) {
        const sg_spirv* spvs[1] = { spirv };
        dump = sg_pipeline_dump_begin(&li.lci, set1, &li.pci, &ci, NULL, spvs);
        if (stub) ci.stage.pName = "main";
        dump_t0 = sg_time_seconds();
    }
    bool used_opt = false;
    VkResult vr = autotune_create(ctx, tune_key, tune_portable, decision, out->local_size[0] * out->local_size[1] * out->local_size[2],
                                  &ci, &ci_alt, NULL, NULL, &out->pipeline, &used_opt);
    if (dump) sg_pipeline_dump_end(dump, (sg_time_seconds() - dump_t0) * 1000.0, vr);
    if (stats) {
        const VkShaderStageFlagBits st[1] = { VK_SHADER_STAGE_COMPUTE_BIT };
        const sg_spirv* spvs[1] = { used_opt ? &alt : spirv };
        sg_shader_stats_record(ctx, vr == VK_SUCCESS ? out->pipeline : VK_NULL_HANDLE, false,
                               (sg_time_seconds() - stats_t0) * 1000.0, &fb, stage_fb, st, spvs, 1, out->local_size);
    }
    if (tune_later && vr == VK_SUCCESS)
        tune_compute(ctx, tune_label, tune_key, tune_portable, used_opt, out->pipeline, out->local_size[0] * out->local_size[1] * out->local_size[2],
                     used_opt ? spirv : &alt, &ci, &li);
    if (vr == VK_SUCCESS) sg_crumb_name(out->pipeline, crumb);
    sg_shader_stats_label("", "");
    /* the driver refused a -O module: the plain one it was made from (compile.c keeps it) */
    sg_spirv plain = { 0 };
    if (vr != VK_SUCCESS && !stub && !sg_apart_cache() && sg_compile_plain_of(spirv, &plain)) {
        VkShaderModule mod_plain = VK_NULL_HANDLE;
        if (create_module(ctx, &plain, &mod_plain) == SG_OK) {
            VkComputePipelineCreateInfo ci_plain = ci;
            ci_plain.stage.module = mod_plain;
            ci_plain.pNext = NULL;
            const VkResult refused = vr;
            bool unused = false;
            vr = autotune_create(ctx, 0, 0, 0, 0, &ci_plain, &ci_plain, NULL, NULL, &out->pipeline, &unused);
            vkDestroyShaderModule(ctx->device, mod_plain, NULL);
            fprintf(stderr, "[pipeline] the driver refused a -O compute module (%d): the plain module %s\n", (int)refused, vr == VK_SUCCESS ? "is used" : "is refused too");
        }
    } else if (vr != VK_SUCCESS && !stub) {
        /* nothing else to try (the module is glslang's plain output): say which and how big, the usual reason on a phone
           being a program its driver can't build (android: a 226 KB UI program, 12.5 min on the emulator, then -1000012000) */
        fprintf(stderr, "[pipeline] the driver refused a compute module (%d, %zu KB of SPIR-V, no other module to fall back to)\n",
                (int)vr, spirv->bytes / 1024);
    }
    vkDestroyShaderModule(ctx->device, mod, NULL);
    if (mod_alt) vkDestroyShaderModule(ctx->device, mod_alt, NULL);
    if (vr != VK_SUCCESS) {
        sg_pipeline_destroy(ctx, out);
        return sg_fail(SG_ERROR, "vkCreateComputePipelines failed: %d", (int)vr);
    }
    sg_pipeline_cache_checkpoint(ctx, false);
    return SG_OK;
}

static sg_result graphics_pipeline_create(sg_context* ctx, const sg_graphics_desc* d, sg_pipeline* out);
/* (fell.c; a pair of modules: one that has fallen gets its plain ones, where there are any) */
static sg_result graphics_or_out(sg_context* ctx, const sg_graphics_desc* d, sg_pipeline* out)
{
    uint64_t key = d->vs && d->vs->words ? sg_hash64(d->vs->words, d->vs->bytes, 0) : 0;
    if (d->fs && d->fs->words) key = sg_hash64(d->fs->words, d->fs->bytes, key);
    const uint32_t times = key ? sg_fell_times(key) : 0;
    sg_graphics_desc copy = *d;
    sg_spirv v = { 0 }, f = { 0 };
    bool ov = false, of = false;
    if (times == 1) {
        const bool a = d->vs && other_form(ctx, d->vs, &v, &ov), b = d->fs && other_form(ctx, d->fs, &f, &of);
        if (a) copy.vs = &v;
        if (b) copy.fs = &f;
        if (!a && !b) { memset(out, 0, sizeof *out); sg_fell_leave_out(); return sg_fail(SG_ERROR, "left out: this card's driver falls over it"); }
    }
    if (times >= 2) { memset(out, 0, sizeof *out); sg_fell_leave_out(); return sg_fail(SG_ERROR, "left out: this card's driver falls over it"); }
    t_as_it_is = times == 1;
    sg_fell_begin(key, times);
    sg_result r = graphics_pipeline_create(ctx, &copy, out);
    sg_fell_end();
    t_as_it_is = false;
    if (ov) sg_spirv_free(&v);
    if (of) sg_spirv_free(&f);
    return r;
}

sg_result sg_graphics_pipeline_create(sg_context* ctx, const sg_graphics_desc* d, sg_pipeline* out)
{
    sg_pipe_batch* batch = sg_pipe_batch_current();   /* a progressive load (pipeline_batch.c): a worker creates it */
    if (batch) return sg_pipe_batch_add_graphics(batch, d, out);
    const bool pv = sg_spirv_pending(d->vs), pf = d->fs && sg_spirv_pending(d->fs);
    if (!pv && !pf) return graphics_or_out(ctx, d, out);
    sg_graphics_desc copy = *d;
    sg_spirv vs = { 0 }, fs = { 0 };
    sg_result r = pv ? sg_spirv_resolve(d->vs, &vs) : SG_OK;
    if (r == SG_OK && pf) r = sg_spirv_resolve(d->fs, &fs);
    if (r == SG_OK) {
        if (pv) copy.vs = &vs;
        if (pf) copy.fs = &fs;
        r = graphics_or_out(ctx, &copy, out);
    } else memset(out, 0, sizeof *out);
    sg_spirv_free(&vs);
    sg_spirv_free(&fs);
    return r;
}

static sg_result graphics_pipeline_create(sg_context* ctx, const sg_graphics_desc* d, sg_pipeline* out)
{
    memset(out, 0, sizeof *out);
    out->bind_point = VK_PIPELINE_BIND_POINT_GRAPHICS;
    layout_info li;
    const sg_binding_layout* gb = d->bindings;
    uint32_t gcount = d->binding_count;
    sg_binding_layout trimmed[32];
    if (ctx->core->trim_layouts && gcount <= 32) {
        uint64_t used = module_set0_bindings(d->vs);
        if (used != ~0ull && d->fs) used |= module_set0_bindings(d->fs);
        gcount = trim_bindings(gb, gcount, used, trimmed);
        gb = trimmed;
    }
    VkDescriptorSetLayout gset1 = d->set1, gset2 = d->set2;
    uint32_t dropped = 0;
    if (ctx->core->split_image_set && (gset1 || gset2)) {
        uint32_t used = module_sets_used(d->vs);
        if (used != ~0u && d->fs) used |= module_sets_used(d->fs);
        if (gset1 && !(used & 2u)) { gset1 = VK_NULL_HANDLE; dropped |= 2u; }
        if (gset2 && !(used & 4u)) { gset2 = VK_NULL_HANDLE; dropped |= 4u; }
    }
    sg_result r = create_layout(ctx, gb, gcount, d->push_bytes,
                                VK_SHADER_STAGE_VERTEX_BIT | VK_SHADER_STAGE_FRAGMENT_BIT, gset1, gset2, out, &li);
    if (r) { sg_pipeline_destroy(ctx, out); return r; }
    drops_add(out->layout, dropped);
    const bool stub = sg_pipeline_dump_stub();
    sg_spirv stub_vs, stub_fs;
    VkShaderModule vs = VK_NULL_HANDLE, fs = VK_NULL_HANDLE;
    r = create_module(ctx, stub ? sg_pipeline_dump_stub_spirv(VK_SHADER_STAGE_VERTEX_BIT, &stub_vs) : d->vs, &vs);
    if (r == SG_OK && d->fs) r = create_module(ctx, stub ? sg_pipeline_dump_stub_spirv(VK_SHADER_STAGE_FRAGMENT_BIT, &stub_fs) : d->fs, &fs);
    if (r) {
        if (vs) vkDestroyShaderModule(ctx->device, vs, NULL);
        sg_pipeline_destroy(ctx, out);
        return r;
    }
    VkPipelineShaderStageCreateInfo stages[2] = {
        { .sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO, .stage = VK_SHADER_STAGE_VERTEX_BIT,
          .module = vs, .pName = d->vs_entry ? d->vs_entry : "main" },
        { .sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO, .stage = VK_SHADER_STAGE_FRAGMENT_BIT,
          .module = fs, .pName = d->fs_entry ? d->fs_entry : "main" },
    };
    VkPipelineVertexInputStateCreateInfo vi = { .sType = VK_STRUCTURE_TYPE_PIPELINE_VERTEX_INPUT_STATE_CREATE_INFO };
    VkPipelineInputAssemblyStateCreateInfo ia = {
        .sType = VK_STRUCTURE_TYPE_PIPELINE_INPUT_ASSEMBLY_STATE_CREATE_INFO,
        .topology = d->topology,
    };
    VkPipelineViewportStateCreateInfo vp = { .sType = VK_STRUCTURE_TYPE_PIPELINE_VIEWPORT_STATE_CREATE_INFO, .viewportCount = 1, .scissorCount = 1 };
    VkPipelineRasterizationStateCreateInfo rs = {
        .sType = VK_STRUCTURE_TYPE_PIPELINE_RASTERIZATION_STATE_CREATE_INFO,
        .polygonMode = VK_POLYGON_MODE_FILL, .cullMode = d->cull, .frontFace = VK_FRONT_FACE_COUNTER_CLOCKWISE, .lineWidth = 1.0f,
    };
    VkPipelineMultisampleStateCreateInfo ms = { .sType = VK_STRUCTURE_TYPE_PIPELINE_MULTISAMPLE_STATE_CREATE_INFO, .rasterizationSamples = VK_SAMPLE_COUNT_1_BIT };
    VkPipelineDepthStencilStateCreateInfo ds = {
        .sType = VK_STRUCTURE_TYPE_PIPELINE_DEPTH_STENCIL_STATE_CREATE_INFO,
        .depthTestEnable = d->depth_test, .depthWriteEnable = d->depth_write, .depthCompareOp = d->depth_always ? VK_COMPARE_OP_ALWAYS : d->depth_equal ? VK_COMPARE_OP_EQUAL : VK_COMPARE_OP_GREATER_OR_EQUAL,
    };
    if (d->color_count > SG_MAX_COLOR_ATTACHMENTS) {
        vkDestroyShaderModule(ctx->device, vs, NULL);
        if (fs) vkDestroyShaderModule(ctx->device, fs, NULL);
        sg_pipeline_destroy(ctx, out);
        return sg_fail(SG_ERROR_INVALID_ARG, "too many color attachments (%u > %u)", d->color_count, SG_MAX_COLOR_ATTACHMENTS);
    }
    VkPipelineColorBlendAttachmentState att[SG_MAX_COLOR_ATTACHMENTS];
    for (uint32_t i = 0; i < SG_MAX_COLOR_ATTACHMENTS; i++) {
        att[i] = (VkPipelineColorBlendAttachmentState){
            /* integer targets (entity ids) never blend; Metal rejects asking for it */
            .blendEnable = d->blend_alpha && (!d->blend_mask || (d->blend_mask & (1u << i))) && i < d->color_count && format_blends(ctx, d->color_formats[i]),
            .srcColorBlendFactor = d->blend_premultiplied ? VK_BLEND_FACTOR_ONE : VK_BLEND_FACTOR_SRC_ALPHA,
            .dstColorBlendFactor = VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA,
            .colorBlendOp = VK_BLEND_OP_ADD,
            .srcAlphaBlendFactor = VK_BLEND_FACTOR_ONE, .dstAlphaBlendFactor = VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA,
            .alphaBlendOp = VK_BLEND_OP_ADD,
            .colorWriteMask = d->no_color_writes ? 0 : 0xf,
        };
    }
    VkPipelineColorBlendStateCreateInfo cb = {
        .sType = VK_STRUCTURE_TYPE_PIPELINE_COLOR_BLEND_STATE_CREATE_INFO, .attachmentCount = d->color_count, .pAttachments = att,
    };
    VkDynamicState dyn[2] = { VK_DYNAMIC_STATE_VIEWPORT, VK_DYNAMIC_STATE_SCISSOR };
    VkPipelineDynamicStateCreateInfo dy = { .sType = VK_STRUCTURE_TYPE_PIPELINE_DYNAMIC_STATE_CREATE_INFO, .dynamicStateCount = 2, .pDynamicStates = dyn };
    VkPipelineRenderingCreateInfo rci = {
        .sType = VK_STRUCTURE_TYPE_PIPELINE_RENDERING_CREATE_INFO,
        .colorAttachmentCount = d->color_count, .pColorAttachmentFormats = d->color_formats,
        .depthAttachmentFormat = d->depth_format,
    };
    VkGraphicsPipelineCreateInfo ci = {
        .sType = VK_STRUCTURE_TYPE_GRAPHICS_PIPELINE_CREATE_INFO, .pNext = &rci,
        .stageCount = fs ? 2 : 1, .pStages = stages,
        .pVertexInputState = &vi, .pInputAssemblyState = &ia, .pViewportState = &vp, .pRasterizationState = &rs,
        .pMultisampleState = &ms, .pDepthStencilState = &ds, .pColorBlendState = &cb, .pDynamicState = &dy,
        .layout = out->layout,
    };
    VkPipelineCreationFeedback fb = { 0 }, stage_fb[2] = { 0 };
    VkPipelineCreationFeedbackCreateInfo fbi = { .sType = VK_STRUCTURE_TYPE_PIPELINE_CREATION_FEEDBACK_CREATE_INFO,
                                                 .pPipelineCreationFeedback = &fb, .pipelineStageCreationFeedbackCount = ci.stageCount,
                                                 .pPipelineStageCreationFeedbacks = stage_fb };
    const bool stats = ctx->core->pipeline_stats;
    if (stats) { ci.flags |= sg_shader_stats_flags(ctx); rci.pNext = &fbi; }
    const double stats_t0 = stats ? sg_time_seconds() : 0.0;
    uint32_t dump = 0;
    double dump_t0 = 0.0;
    if (sg_pipeline_dump_on()) {
        const sg_spirv* spvs[2] = { d->vs, d->fs };
        dump = sg_pipeline_dump_begin(&li.lci, d->set1, &li.pci, NULL, &ci, spvs);
        if (stub) stages[0].pName = stages[1].pName = "main";
        dump_t0 = sg_time_seconds();
    }
    /* -O autotune: the -O twins of the stages that have one; candidate B uses them, the plain module elsewhere */
    sg_spirv alts[2] = { 0 };
    bool has[2] = { false, false };
    const sg_spirv* plains[2] = { d->vs, d->fs };
    if (!stub) for (uint32_t i = 0; i < 2; i++) has[i] = plains[i] && sg_autotune_alternate(plains[i], &alts[i], NULL, NULL);
    uint64_t tune_key = 0, tune_portable = 0;
    bool old_rule_opt = false;
    int decision = (has[0] || has[1]) ? autotune_decide(ctx, plains, alts, has, 2, &tune_key, &tune_portable, &old_rule_opt) : 0;
    const bool tune_later = decision < 0 && sg_autotune_mode() == SG_AUTOTUNE_BACKGROUND;
    char crumb[256];        /* (as below) */
    snprintf(crumb, sizeof crumb, "%s", sg_shader_stats_current_label());
    if (!strncmp(crumb, "unlabeled", 9)) snprintf(crumb, sizeof crumb, "engine step %u bytes #%08x", (unsigned)d->vs->bytes, (unsigned)sg_hash64(d->vs->words, d->vs->bytes, 0));
    char tune_label[256];   /* the stats record clears this thread's label before the job is queued */
    snprintf(tune_label, sizeof tune_label, "%s", tune_later ? sg_shader_stats_current_label() : "");
    if (tune_later) decision = old_rule_opt ? 1 : 0;
    VkShaderModule alt_mods[2] = { VK_NULL_HANDLE, VK_NULL_HANDLE };
    VkPipelineShaderStageCreateInfo stages_alt[2] = { stages[0], stages[1] };
    if (decision != 0)
        for (uint32_t i = 0; i < 2; i++)
            if (has[i]) {
                if (create_module(ctx, &alts[i], &alt_mods[i]) != SG_OK) { decision = 0; break; }
                stages_alt[i].module = alt_mods[i];
            }
    VkPipelineRenderingCreateInfo rci_alt = rci;
    rci_alt.pNext = NULL;   /* its own chain: the creation feedback belongs to candidate A */
    VkGraphicsPipelineCreateInfo ci_alt = ci;
    ci_alt.pStages = stages_alt;
    ci_alt.pNext = &rci_alt;
    bool used_opt = false;
    VkResult vr = autotune_create(ctx, tune_key, tune_portable, decision, 0, NULL, NULL, &ci, &ci_alt, &out->pipeline, &used_opt);
    if (dump) sg_pipeline_dump_end(dump, (sg_time_seconds() - dump_t0) * 1000.0, vr);
    if (stats) {
        const VkShaderStageFlagBits st[2] = { VK_SHADER_STAGE_VERTEX_BIT, VK_SHADER_STAGE_FRAGMENT_BIT };
        const sg_spirv* spvs[2] = { used_opt && has[0] ? &alts[0] : d->vs, used_opt && has[1] ? &alts[1] : d->fs };
        sg_shader_stats_record(ctx, vr == VK_SUCCESS ? out->pipeline : VK_NULL_HANDLE, true,
                               (sg_time_seconds() - stats_t0) * 1000.0, &fb, stage_fb, st, spvs, ci.stageCount, NULL);
    }
    if (tune_later && vr == VK_SUCCESS) {
        /* candidate B: the other module of every stage that has two */
        const sg_spirv* b[2] = { d->vs, d->fs };
        for (uint32_t i = 0; i < 2; i++) if (has[i]) b[i] = used_opt ? plains[i] : &alts[i];
        tune_graphics(ctx, tune_label, tune_key, tune_portable, used_opt, out->pipeline, b, &ci, &li);
    }
    if (vr == VK_SUCCESS) sg_crumb_name(out->pipeline, crumb);
    sg_shader_stats_label("", "");
    vkDestroyShaderModule(ctx->device, vs, NULL);
    if (fs) vkDestroyShaderModule(ctx->device, fs, NULL);
    for (uint32_t i = 0; i < 2; i++) if (alt_mods[i]) vkDestroyShaderModule(ctx->device, alt_mods[i], NULL);
    if (vr != VK_SUCCESS) {
        sg_pipeline_destroy(ctx, out);
        return sg_fail(SG_ERROR, "vkCreateGraphicsPipelines failed: %d", (int)vr);
    }
    sg_pipeline_cache_checkpoint(ctx, false);
    return SG_OK;
}

void sg_pipeline_destroy(sg_context* ctx, sg_pipeline* p)
{
    if (!p) return;
    if (p->pipeline) vkDestroyPipeline(ctx->device, p->pipeline, NULL);
    if (p->layout) { drops_remove(p->layout); vkDestroyPipelineLayout(ctx->device, p->layout, NULL); }
    if (p->set_layout) vkDestroyDescriptorSetLayout(ctx->device, p->set_layout, NULL);
    if (p->image_set_layout) vkDestroyDescriptorSetLayout(ctx->device, p->image_set_layout, NULL);
    free(p->access);
    memset(p, 0, sizeof *p);
}

/* ------------------------------------------------------------------ command helpers */

/* The device's maxStorageBufferRange (a phone's can be 128 MB): a binding of a larger buffer is clamped to it, so the
   descriptor stays valid; what lies past it is reached through the buffer's device address (sg_buffer.address), which
   has no such limit. The first few clamps are logged (SGPU_MAX_STORAGE_RANGE=bytes simulates a phone's limit). */
static uint64_t g_max_storage_range = 0xFFFFFFFFull;
void sg_pipeline_set_storage_range(uint64_t bytes)
{
    const char* e = getenv("SGPU_MAX_STORAGE_RANGE");
    if (e && e[0]) { uint64_t v = strtoull(e, NULL, 10); if (v && v < bytes) bytes = v; }
    g_max_storage_range = bytes ? bytes : 0xFFFFFFFFull;
}
static VkDeviceSize storage_range(const sg_bind* b, sg_binding_kind kind)
{
    VkDeviceSize whole = b->buffer->size > b->offset ? b->buffer->size - b->offset : 0;
    VkDeviceSize want = b->range ? b->range : whole;
    if (kind != SG_BIND_STORAGE_BUFFER || want <= g_max_storage_range) return b->range ? b->range : VK_WHOLE_SIZE;
    static volatile LONG logged;   /* the first eight different ones */
    static uint64_t seen[8];
    const uint64_t key = ((uint64_t)b->binding << 48) ^ want;
    bool again = false;
    for (int i = 0; i < 8; i++) again |= seen[i] == key;
    LONG k = again ? 9 : InterlockedIncrement(&logged);
    if (k <= 8) seen[k - 1] = key;
    if (k <= 8)
        fprintf(stderr, "[sgpu warn] a %llu MB storage buffer is bound with the device's limit of %llu MB (binding %u): "
                        "shaders reach the rest through its address\n", (unsigned long long)(want >> 20),
                (unsigned long long)(g_max_storage_range >> 20), b->binding);
    return g_max_storage_range & ~(VkDeviceSize)15;
}

void sg_cmd_bind(VkCommandBuffer cmd, sg_pipeline* p, const sg_bind* binds, uint32_t count, const void* push, uint32_t push_bytes)
{
    vkCmdBindPipeline(cmd, p->bind_point, p->pipeline);
    if (count) {
        VkWriteDescriptorSet writes[32];
        VkDescriptorBufferInfo bufs[32];
        VkDescriptorImageInfo imgs[32];
        uint32_t n = 0;
        for (uint32_t i = 0; i < count && n < 32; i++) {
            const sg_bind* b = &binds[i];
            sg_binding_kind kind = SG_BIND_STORAGE_BUFFER;
            bool found = false;
            for (uint32_t k = 0; k < p->binding_count; k++)
                if (p->bindings[k].binding == b->binding) { kind = p->bindings[k].kind; found = true; break; }
            if (!found) continue;
            VkWriteDescriptorSet* w = &writes[n];
            *w = (VkWriteDescriptorSet){
                .sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstBinding = b->binding, .descriptorCount = 1,
                .descriptorType = descriptor_type(kind),
            };
            if (kind == SG_BIND_STORAGE_BUFFER || kind == SG_BIND_UNIFORM_BUFFER) {
                if (!b->buffer) continue;
                bufs[n] = (VkDescriptorBufferInfo){ b->buffer->buffer, b->offset, storage_range(b, kind) };
                w->pBufferInfo = &bufs[n];
            } else {
                if (!b->image) continue;
                VkImageLayout layout = kind == SG_BIND_STORAGE_IMAGE ? VK_IMAGE_LAYOUT_GENERAL
                                     : (b->image->layout == VK_IMAGE_LAYOUT_GENERAL ? VK_IMAGE_LAYOUT_GENERAL
                                                                                    : VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
                imgs[n] = (VkDescriptorImageInfo){ b->sampler, b->view ? b->view : b->image->view, layout };
                w->pImageInfo = &imgs[n];
            }
            n++;
        }
        if (n && SG_TRANSIENT_SETS && p->image_set_layout) {
            /* split (the iOS simulator): the buffers in set 0, the images in SG_IMAGE_SET */
            set_arena* a = arena_find(cmd);
            VkDescriptorSet set = a ? arena_alloc(a, p->set_layout) : VK_NULL_HANDLE;
            VkDescriptorSet iset = a ? arena_alloc(a, p->image_set_layout) : VK_NULL_HANDLE;
            if (set && iset) {
                for (uint32_t i = 0; i < n; i++)
                    writes[i].dstSet = writes[i].descriptorType == VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER ||
                                       writes[i].descriptorType == VK_DESCRIPTOR_TYPE_STORAGE_IMAGE ? iset : set;
                vkUpdateDescriptorSets(a->device, n, writes, 0, NULL);
                vkCmdBindDescriptorSets(cmd, p->bind_point, p->layout, 0, 1, &set, 0, NULL);
                vkCmdBindDescriptorSets(cmd, p->bind_point, p->layout, SG_IMAGE_SET, 1, &iset, 0, NULL);
            }
        } else if (n && SG_TRANSIENT_SETS) {
            set_arena* a = arena_find(cmd);
            VkDescriptorSet set = a ? arena_alloc(a, p->set_layout) : VK_NULL_HANDLE;
            if (set) {
                for (uint32_t i = 0; i < n; i++) writes[i].dstSet = set;
                vkUpdateDescriptorSets(a->device, n, writes, 0, NULL);
                vkCmdBindDescriptorSets(cmd, p->bind_point, p->layout, 0, 1, &set, 0, NULL);
            }
        } else if (n) vkCmdPushDescriptorSetKHR(cmd, p->bind_point, p->layout, 0, n, writes);
    }
    if (push && push_bytes && p->push_bytes) {
        VkShaderStageFlags stages = p->bind_point == VK_PIPELINE_BIND_POINT_COMPUTE ? VK_SHADER_STAGE_COMPUTE_BIT
                                                                                    : VK_SHADER_STAGE_VERTEX_BIT | VK_SHADER_STAGE_FRAGMENT_BIT;
        vkCmdPushConstants(cmd, p->layout, stages, 0, push_bytes < p->push_bytes ? push_bytes : p->push_bytes, push);
    }
}

void sg_cmd_dispatch(VkCommandBuffer cmd, sg_pipeline* p, const sg_bind* binds, uint32_t count,
                     const void* push, uint32_t push_bytes, uint32_t gx, uint32_t gy, uint32_t gz)
{
    if (!gx || !gy || !gz) return;
    sg_cmd_bind(cmd, p, binds, count, push, push_bytes);
    vkCmdDispatch(cmd, gx, gy, gz);
}

void sg_cmd_dispatch_indirect(VkCommandBuffer cmd, sg_pipeline* p, const sg_bind* binds, uint32_t count,
                              const void* push, uint32_t push_bytes, sg_buffer* args, VkDeviceSize offset)
{
    sg_cmd_bind(cmd, p, binds, count, push, push_bytes);
    vkCmdDispatchIndirect(cmd, args->buffer, offset);
}

void sg_cmd_barrier(VkCommandBuffer cmd)
{
    VkMemoryBarrier2 b = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_2_FRAGMENT_SHADER_BIT |
                        VK_PIPELINE_STAGE_2_VERTEX_SHADER_BIT | VK_PIPELINE_STAGE_2_ALL_TRANSFER_BIT |
                        VK_PIPELINE_STAGE_2_COLOR_ATTACHMENT_OUTPUT_BIT,
        .srcAccessMask = VK_ACCESS_2_SHADER_WRITE_BIT | VK_ACCESS_2_TRANSFER_WRITE_BIT | VK_ACCESS_2_COLOR_ATTACHMENT_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_2_FRAGMENT_SHADER_BIT |
                        VK_PIPELINE_STAGE_2_VERTEX_SHADER_BIT | VK_PIPELINE_STAGE_2_ALL_TRANSFER_BIT |
                        VK_PIPELINE_STAGE_2_DRAW_INDIRECT_BIT | VK_PIPELINE_STAGE_2_HOST_BIT,
        .dstAccessMask = VK_ACCESS_2_SHADER_READ_BIT | VK_ACCESS_2_SHADER_WRITE_BIT | VK_ACCESS_2_TRANSFER_READ_BIT |
                         VK_ACCESS_2_TRANSFER_WRITE_BIT | VK_ACCESS_2_INDIRECT_COMMAND_READ_BIT | VK_ACCESS_2_UNIFORM_READ_BIT |
                         VK_ACCESS_2_HOST_READ_BIT,
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &b };
    vkCmdPipelineBarrier2(cmd, &di);
}

/* ------------------------------------------------------------------ engine pipelines */

sg_pipeline* sg_engine_present_pipeline(sg_context* ctx)
{
    sg_core_state* core = ctx->core;
    if (core->present_ready) return &core->present;
    sg_spirv vs = { (uint32_t*)sg_spv_fullscreen_vert, sizeof sg_spv_fullscreen_vert };
    sg_spirv fs = { (uint32_t*)sg_spv_present_frag, sizeof sg_spv_present_frag };
    sg_binding_layout b = { 0, SG_BIND_SAMPLED_IMAGE };
    sg_graphics_desc d = {
        .vs = &vs, .fs = &fs, .bindings = &b, .binding_count = 1, .push_bytes = 16,
        .color_formats = { VK_FORMAT_R8G8B8A8_UNORM }, .color_count = 1,
        .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
    };
    if (sg_graphics_pipeline_create(ctx, &d, &core->present) != SG_OK) {
        sg_log(ctx, SG_LOG_ERROR, "present pipeline: %s", sg_last_error());
        return NULL;
    }
    core->present_ready = true;
    return &core->present;
}
