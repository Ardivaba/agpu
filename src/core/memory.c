/* memory.c — buffers, images, samplers, blocking immediate helpers. */
#include "core.h"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint32_t find_memory_type(sg_context* ctx, uint32_t bits, VkMemoryPropertyFlags want, VkMemoryPropertyFlags fallback)
{
    VkPhysicalDeviceMemoryProperties mp;
    vkGetPhysicalDeviceMemoryProperties(ctx->physical, &mp);
    for (int pass = 0; pass < 2; pass++) {
        VkMemoryPropertyFlags flags = pass == 0 ? want : fallback;
        for (uint32_t i = 0; i < mp.memoryTypeCount; i++)
            if ((bits & (1u << i)) && (mp.memoryTypes[i].propertyFlags & flags) == flags) return i;
    }
    return UINT32_MAX;
}

/* ------------------------------------------------------------------ what takes the card's memory (SGPU_MEMORY) */

typedef struct mem_row { uint64_t handle, size; char who[150], whose[40], what[40]; bool card; } mem_row;
static mem_row* g_rows;
static uint32_t g_row_count, g_row_cap;
static SRWLOCK g_row_lock = SRWLOCK_INIT;
static _Thread_local char g_whose[40];

bool sg_mem_listed(void)
{
    static int on = -1;
    if (on < 0) { const char* e = getenv("SGPU_MEMORY"); on = e && e[0] && e[0] != '0'; }
    return on != 0;
}

void sg_mem_tag(const char* whose) { snprintf(g_whose, sizeof g_whose, "%s", whose ? whose : ""); }

static void mem_add(uint64_t handle, uint64_t size, const char* who, bool card, const char* what)
{
    if (!sg_mem_listed()) return;
    AcquireSRWLockExclusive(&g_row_lock);
    if (g_row_count == g_row_cap) {
        const uint32_t cap = g_row_cap ? g_row_cap * 2 : 1024;
        mem_row* p = realloc(g_rows, cap * sizeof *p);
        if (p) { g_rows = p; g_row_cap = cap; }
    }
    if (g_row_count < g_row_cap) {
        mem_row* r = &g_rows[g_row_count++];
        r->handle = handle; r->size = size; r->card = card;
        snprintf(r->who, sizeof r->who, "%s", who ? who : "?");
        snprintf(r->whose, sizeof r->whose, "%s", g_whose);
        snprintf(r->what, sizeof r->what, "%s", what);
    }
    ReleaseSRWLockExclusive(&g_row_lock);
}

static void mem_gone(uint64_t handle)
{
    if (!sg_mem_listed()) return;
    AcquireSRWLockExclusive(&g_row_lock);
    for (uint32_t i = g_row_count; i-- > 0;) if (g_rows[i].handle == handle) { g_rows[i] = g_rows[--g_row_count]; break; }
    ReleaseSRWLockExclusive(&g_row_lock);
}

static int mem_larger(const void* a, const void* b) { const uint64_t x = ((const mem_row*)a)->size, y = ((const mem_row*)b)->size; return x < y ? 1 : x > y ? -1 : 0; }

bool sg_mem_card(sg_context* ctx, uint64_t* used, uint64_t* own)
{
    *used = *own = 0;
    if (!ctx->core->budget_there) return false;
    VkPhysicalDeviceMemoryBudgetPropertiesEXT budget = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_MEMORY_BUDGET_PROPERTIES_EXT };
    VkPhysicalDeviceMemoryProperties2 mp = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_MEMORY_PROPERTIES_2, .pNext = &budget };
    vkGetPhysicalDeviceMemoryProperties2(ctx->physical, &mp);
    for (uint32_t i = 0; i < mp.memoryProperties.memoryHeapCount; i++)
        if (mp.memoryProperties.memoryHeaps[i].flags & VK_MEMORY_HEAP_DEVICE_LOCAL_BIT) { *used += budget.heapUsage[i]; *own += mp.memoryProperties.memoryHeaps[i].size; }
    return true;
}

void sg_mem_held(sg_context* ctx, const char* when)
{
    if (!sg_mem_listed() || !ctx->core->has_memory_budget) return;
    VkPhysicalDeviceMemoryBudgetPropertiesEXT budget = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_MEMORY_BUDGET_PROPERTIES_EXT };
    VkPhysicalDeviceMemoryProperties2 mp = { .sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_MEMORY_PROPERTIES_2, .pNext = &budget };
    vkGetPhysicalDeviceMemoryProperties2(ctx->physical, &mp);
    uint64_t card = 0, shared = 0, listed = 0;
    for (uint32_t i = 0; i < mp.memoryProperties.memoryHeapCount; i++)
        if (mp.memoryProperties.memoryHeaps[i].flags & VK_MEMORY_HEAP_DEVICE_LOCAL_BIT) card += budget.heapUsage[i]; else shared += budget.heapUsage[i];
    AcquireSRWLockExclusive(&g_row_lock);
    for (uint32_t i = 0; i < g_row_count; i++) if (g_rows[i].card) listed += g_rows[i].size;
    ReleaseSRWLockExclusive(&g_row_lock);
    sg_log(ctx, SG_LOG_INFO, "memory held, %s: %.0f MB on the card (%.0f MB of it buffers and images of ours, the rest the driver's: programs and its own), %.0f MB shared", when, card / 1048576.0, listed / 1048576.0, shared / 1048576.0);
}

void sg_mem_report(sg_context* ctx)
{
    sg_mem_held(ctx, "in this picture");
    AcquireSRWLockExclusive(&g_row_lock);
    uint64_t card = 0, shared = 0;
    if (g_row_count) qsort(g_rows, g_row_count, sizeof *g_rows, mem_larger);
    for (uint32_t i = 0; i < g_row_count; i++) if (g_rows[i].card) card += g_rows[i].size; else shared += g_rows[i].size;
    sg_log(ctx, SG_LOG_INFO, "memory: %.1f MB on the card and %.1f MB the processor sees, in %u buffers and images", card / 1048576.0, shared / 1048576.0, g_row_count);
    for (uint32_t i = 0; i < g_row_count && (i < 80 || g_rows[i].size >= (4u << 20)); i++)
        sg_log(ctx, SG_LOG_INFO, "memory: %9.2f MB %s %-22s %-18s %s", g_rows[i].size / 1048576.0, g_rows[i].card ? "card  " : "shared", g_rows[i].what, g_rows[i].whose, g_rows[i].who);
    ReleaseSRWLockExclusive(&g_row_lock);
}

/* ------------------------------------------------------------------ buffers */

sg_result sg_buffer_create_at(const char* who, sg_context* ctx, VkDeviceSize size, VkBufferUsageFlags usage, sg_mem_kind kind, sg_buffer* out)
{
    memset(out, 0, sizeof *out);
    if (size == 0) size = 16;
    size = (size + 15) & ~(VkDeviceSize)15;
    VkBufferCreateInfo bci = {
        .sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO, .size = size,
        .usage = usage | VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_SRC_BIT |
                 VK_BUFFER_USAGE_TRANSFER_DST_BIT | VK_BUFFER_USAGE_SHADER_DEVICE_ADDRESS_BIT,
        .sharingMode = VK_SHARING_MODE_EXCLUSIVE,
    };
    SG_VK(vkCreateBuffer(ctx->device, &bci, NULL, &out->buffer));
    VkMemoryRequirements req;
    vkGetBufferMemoryRequirements(ctx->device, out->buffer, &req);

    VkMemoryPropertyFlags want, fallback;
    switch (kind) {
    case SG_MEM_UPLOAD:
        want = fallback = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
        break;
    case SG_MEM_READBACK:
        want = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT | VK_MEMORY_PROPERTY_HOST_CACHED_BIT;
        fallback = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
        break;
    default:
        want = fallback = VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT;
        break;
    }
    /* indirect_emu.c reads the draw arguments on the CPU: they live where the CPU sees them */
    const bool emu = kind == SG_MEM_GPU && (usage & VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT) && ctx->core->emulate_indirect;
    if (emu) { want = VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT | VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
               fallback = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT; }
    /* Every memory type that fits, in preference order: an upload can land in the small device-local host-visible
       heap (256 MiB without resizable BAR) and fail there while the host heap would take it, so a failed allocation
       moves on to the next type. */
    VkMemoryAllocateFlagsInfo flags = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_FLAGS_INFO, .flags = VK_MEMORY_ALLOCATE_DEVICE_ADDRESS_BIT,
    };
    VkMemoryAllocateInfo ai = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, .pNext = &flags, .allocationSize = req.size,
    };
    VkPhysicalDeviceMemoryProperties mp;
    vkGetPhysicalDeviceMemoryProperties(ctx->physical, &mp);
    VkResult r = VK_ERROR_OUT_OF_DEVICE_MEMORY;
    bool any_type = false;
    for (int pass = 0; pass < 2 && r != VK_SUCCESS; pass++) {
        VkMemoryPropertyFlags need = pass == 0 ? want : fallback;
        for (uint32_t i = 0; i < mp.memoryTypeCount && r != VK_SUCCESS; i++) {
            if (!(req.memoryTypeBits & (1u << i)) || (mp.memoryTypes[i].propertyFlags & need) != need) continue;
            any_type = true;
            ai.memoryTypeIndex = i;
            r = vkAllocateMemory(ctx->device, &ai, NULL, &out->memory);
        }
    }
    if (!any_type) {
        vkDestroyBuffer(ctx->device, out->buffer, NULL);
        out->buffer = VK_NULL_HANDLE;
        return sg_fail(SG_ERROR, "no memory type for buffer (kind %d)", (int)kind);
    }
    if (r != VK_SUCCESS) {
        vkDestroyBuffer(ctx->device, out->buffer, NULL);
        memset(out, 0, sizeof *out);
        return sg_fail(SG_ERROR, "vkAllocateMemory(%llu bytes, kind %d, usage 0x%x) failed: %d", (unsigned long long)req.size, (int)kind, (unsigned)usage, (int)r);
    }
    /* SGPU_MEM_LOG: every allocation of 8 MiB or more, to account for a device's memory */
    if (req.size >= (8u << 20) && getenv("SGPU_MEM_LOG")) fprintf(stderr, "[mem] buffer %llu MiB kind %d usage 0x%x type %u\n", (unsigned long long)(req.size >> 20), (int)kind, (unsigned)usage, ai.memoryTypeIndex);
    vkBindBufferMemory(ctx->device, out->buffer, out->memory, 0);
    if (kind != SG_MEM_GPU) vkMapMemory(ctx->device, out->memory, 0, VK_WHOLE_SIZE, 0, &out->mapped);
    if (emu) {
        void* p = NULL;
        if (vkMapMemory(ctx->device, out->memory, 0, VK_WHOLE_SIZE, 0, &p) == VK_SUCCESS) sg_indirect_emu_register(out->buffer, p, size);
    }
    VkBufferDeviceAddressInfo bda = { .sType = VK_STRUCTURE_TYPE_BUFFER_DEVICE_ADDRESS_INFO, .buffer = out->buffer };
    out->address = vkGetBufferDeviceAddress(ctx->device, &bda);
    out->size = size;
    sg_crumb_buffer(out->address, size, false);
    mem_add((uint64_t)(uintptr_t)out->buffer, req.size, who, kind == SG_MEM_GPU, "buffer");
    return SG_OK;
}

#if defined(__APPLE__) || defined(__linux__) || defined(__ANDROID__)
#include <dlfcn.h>
#define SG_TRACE_DESTROY 1
#endif
void sg_buffer_destroy(sg_context* ctx, sg_buffer* buf)
{
    if (!buf) return;
#ifdef SG_TRACE_DESTROY
    {   /* SGPU_TRACE_DESTROY=1: who destroys GPU buffers (debugging churn) */
        static int tr = -1;
        if (tr < 0) { const char* e = getenv("SGPU_TRACE_DESTROY"); tr = e && e[0] == '1'; }
        if (tr && buf->buffer) {
            Dl_info di; void* ra = __builtin_return_address(0);
            const char* fn = dladdr(ra, &di) && di.dli_sname ? di.dli_sname : "?";
            fprintf(stderr, "[destroy] %llu bytes from %s\n", (unsigned long long)buf->size, fn);
        }
    }
#endif
    if (buf->buffer) { sg_crumb_buffer(buf->address, buf->size, true); mem_gone((uint64_t)(uintptr_t)buf->buffer); }
    if (buf->buffer && sg_indirect_emu_on()) sg_indirect_emu_unregister(buf->buffer);
    if (buf->buffer && sg_defer_buffer_destroy(ctx, buf->buffer, buf->memory)) { memset(buf, 0, sizeof *buf); return; }
    if (buf->buffer) vkDestroyBuffer(ctx->device, buf->buffer, NULL);
    if (buf->memory) vkFreeMemory(ctx->device, buf->memory, NULL);
    memset(buf, 0, sizeof *buf);
}

/* ------------------------------------------------------------------ immediate */

sg_result sg_immediate_begin(sg_context* ctx, VkCommandBuffer* out)
{
    VkCommandBufferAllocateInfo ai = {
        .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, .commandPool = ctx->immediate_pool,
        .level = VK_COMMAND_BUFFER_LEVEL_PRIMARY, .commandBufferCount = 1,
    };
    SG_VK(vkAllocateCommandBuffers(ctx->device, &ai, out));
    VkCommandBufferBeginInfo bi = { .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, .flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT };
    SG_VK(vkBeginCommandBuffer(*out, &bi));
    sg_cmd_sets_begin(ctx, *out);
    return SG_OK;
}

sg_result sg_immediate_end(sg_context* ctx, VkCommandBuffer cmd)
{
    sg_result r = SG_OK;
    uint64_t value = 0;
    VkResult vr = vkEndCommandBuffer(cmd);
    if (vr != VK_SUCCESS) r = sg_fail(SG_ERROR, "vkEndCommandBuffer failed: %d", (int)vr);
    if (r == SG_OK) r = sg_submit(ctx, cmd, VK_NULL_HANDLE, 0, VK_NULL_HANDLE, &value);
    if (r == SG_OK) r = sg_timeline_wait(ctx, value);
    sg_cmd_sets_free(ctx, cmd);
    vkFreeCommandBuffers(ctx->device, ctx->immediate_pool, 1, &cmd);
    return r;
}

sg_result sg_immediate_upload(sg_context* ctx, sg_buffer* dst, VkDeviceSize offset, const void* data, VkDeviceSize bytes)
{
    if (!bytes) return SG_OK;
    if (offset + bytes > dst->size) return sg_fail(SG_ERROR_INVALID_ARG, "upload out of range");
    if (dst->mapped) {
        memcpy((char*)dst->mapped + offset, data, bytes);
        return SG_OK;
    }
    sg_buffer staging;
    sg_result r = sg_buffer_create(ctx, bytes, 0, SG_MEM_UPLOAD, &staging);
    if (r) return r;
    memcpy(staging.mapped, data, bytes);
    VkCommandBuffer cmd;
    r = sg_immediate_begin(ctx, &cmd);
    if (r == SG_OK) {
        VkBufferCopy c = { 0, offset, bytes };
        vkCmdCopyBuffer(cmd, staging.buffer, dst->buffer, 1, &c);
        r = sg_immediate_end(ctx, cmd);
    }
    sg_buffer_destroy(ctx, &staging);
    return r;
}

sg_result sg_immediate_download(sg_context* ctx, sg_buffer* src, VkDeviceSize offset, void* data, VkDeviceSize bytes)
{
    if (!bytes) return SG_OK;
    if (offset + bytes > src->size) return sg_fail(SG_ERROR_INVALID_ARG, "download out of range");
    if (src->mapped) {
        /* make sure GPU writes in flight are done */
        sg_result r = sg_timeline_wait(ctx, sg_timeline_last_submitted(ctx));
        if (r) return r;
        memcpy(data, (char*)src->mapped + offset, bytes);
        return SG_OK;
    }
    sg_buffer staging;
    sg_result r = sg_buffer_create(ctx, bytes, 0, SG_MEM_READBACK, &staging);
    if (r) return r;
    VkCommandBuffer cmd;
    r = sg_immediate_begin(ctx, &cmd);
    if (r == SG_OK) {
        sg_cmd_barrier(cmd);
        VkBufferCopy c = { offset, 0, bytes };
        vkCmdCopyBuffer(cmd, src->buffer, staging.buffer, 1, &c);
        r = sg_immediate_end(ctx, cmd);
    }
    if (r == SG_OK) memcpy(data, staging.mapped, bytes);
    sg_buffer_destroy(ctx, &staging);
    return r;
}

sg_result sg_immediate_fill(sg_context* ctx, sg_buffer* dst, VkDeviceSize offset, VkDeviceSize bytes, uint32_t value)
{
    VkCommandBuffer cmd;
    sg_result r = sg_immediate_begin(ctx, &cmd);
    if (r) return r;
    sg_cmd_barrier(cmd);
    vkCmdFillBuffer(cmd, dst->buffer, offset, bytes ? bytes : VK_WHOLE_SIZE, value);
    sg_cmd_barrier(cmd);
    return sg_immediate_end(ctx, cmd);
}

/* ------------------------------------------------------------------ images */

static VkImageAspectFlags aspect_of(VkFormat f)
{
    switch (f) {
    case VK_FORMAT_D16_UNORM: case VK_FORMAT_D32_SFLOAT: case VK_FORMAT_X8_D24_UNORM_PACK32:
        return VK_IMAGE_ASPECT_DEPTH_BIT;
    case VK_FORMAT_D24_UNORM_S8_UINT: case VK_FORMAT_D32_SFLOAT_S8_UINT: case VK_FORMAT_D16_UNORM_S8_UINT:
        return VK_IMAGE_ASPECT_DEPTH_BIT | VK_IMAGE_ASPECT_STENCIL_BIT;
    default:
        return VK_IMAGE_ASPECT_COLOR_BIT;
    }
}

static uint32_t format_texel_bytes(VkFormat f)
{
    switch (f) {
    case VK_FORMAT_R8_UNORM: case VK_FORMAT_R8_UINT: case VK_FORMAT_R8_SNORM: return 1;
    case VK_FORMAT_R8G8_UNORM: case VK_FORMAT_R16_SFLOAT: case VK_FORMAT_R16_UINT: case VK_FORMAT_D16_UNORM: return 2;
    case VK_FORMAT_R8G8B8A8_UNORM: case VK_FORMAT_R8G8B8A8_SRGB: case VK_FORMAT_B8G8R8A8_UNORM: case VK_FORMAT_B8G8R8A8_SRGB:
    case VK_FORMAT_R32_SFLOAT: case VK_FORMAT_R32_UINT: case VK_FORMAT_R32_SINT: case VK_FORMAT_R16G16_SFLOAT:
    case VK_FORMAT_A2B10G10R10_UNORM_PACK32: case VK_FORMAT_B10G11R11_UFLOAT_PACK32: case VK_FORMAT_D32_SFLOAT: return 4;
    case VK_FORMAT_R16G16B16A16_SFLOAT: case VK_FORMAT_R32G32_SFLOAT: case VK_FORMAT_R32G32_UINT: return 8;
    case VK_FORMAT_R32G32B32A32_SFLOAT: case VK_FORMAT_R32G32B32A32_UINT: case VK_FORMAT_R32G32B32A32_SINT: return 16;
    default: return 4;
    }
}

static uint32_t full_mips(uint32_t w, uint32_t h, uint32_t d)
{
    uint32_t m = w > h ? w : h;
    if (d > m) m = d;
    uint32_t n = 1;
    while (m > 1) { m >>= 1; n++; }
    return n;
}

sg_result sg_image_create_at(const char* who, sg_context* ctx, const sg_image_desc* desc, sg_image* out)
{
    memset(out, 0, sizeof *out);
    uint32_t w = desc->width ? desc->width : 1, h = desc->height ? desc->height : 1, d = desc->depth ? desc->depth : 1;
    uint32_t layers = desc->layers ? desc->layers : 1;
    VkImageViewType vt = desc->view_type;
    /* VK_IMAGE_VIEW_TYPE_1D (0) means "auto" here: 3D when depth > 1, cube when 6 layers were asked for as CUBE,
       else 2D. 1D images aren't used by sgpu. */
    if (vt == VK_IMAGE_VIEW_TYPE_1D) vt = d > 1 ? VK_IMAGE_VIEW_TYPE_3D : VK_IMAGE_VIEW_TYPE_2D;
    uint32_t mips = desc->mips ? desc->mips : full_mips(w, h, vt == VK_IMAGE_VIEW_TYPE_3D ? d : 1);
    VkImageCreateInfo ici = {
        .sType = VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO, .pNext = desc->pnext,
        .flags = vt == VK_IMAGE_VIEW_TYPE_CUBE || vt == VK_IMAGE_VIEW_TYPE_CUBE_ARRAY ? VK_IMAGE_CREATE_CUBE_COMPATIBLE_BIT : 0,
        .imageType = vt == VK_IMAGE_VIEW_TYPE_3D ? VK_IMAGE_TYPE_3D : VK_IMAGE_TYPE_2D,
        .format = desc->format,
        .extent = { w, h, vt == VK_IMAGE_VIEW_TYPE_3D ? d : 1 },
        .mipLevels = mips, .arrayLayers = vt == VK_IMAGE_VIEW_TYPE_3D ? 1 : layers,
        .samples = VK_SAMPLE_COUNT_1_BIT, .tiling = VK_IMAGE_TILING_OPTIMAL,
        .usage = desc->usage | VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT,
        .sharingMode = VK_SHARING_MODE_EXCLUSIVE, .initialLayout = VK_IMAGE_LAYOUT_UNDEFINED,
    };
    SG_VK(vkCreateImage(ctx->device, &ici, NULL, &out->image));
    VkMemoryRequirements req;
    vkGetImageMemoryRequirements(ctx->device, out->image, &req);
    uint32_t type = find_memory_type(ctx, req.memoryTypeBits, VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT, 0);
    VkMemoryAllocateInfo ai = { .sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, .allocationSize = req.size, .memoryTypeIndex = type };
    VkResult r = vkAllocateMemory(ctx->device, &ai, NULL, &out->memory);
    if (r != VK_SUCCESS) {
        vkDestroyImage(ctx->device, out->image, NULL);
        memset(out, 0, sizeof *out);
        return sg_fail(SG_ERROR, "vkAllocateMemory(image %ux%u) failed: %d", w, h, (int)r);
    }
    if (req.size >= (8u << 20) && getenv("SGPU_MEM_LOG")) fprintf(stderr, "[mem] image %llu MiB %ux%u layers %u mips %u\n", (unsigned long long)(req.size >> 20), w, h, (unsigned)layers, (unsigned)mips);
    vkBindImageMemory(ctx->device, out->image, out->memory, 0);
    VkImageViewCreateInfo vci = {
        .sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO, .image = out->image, .viewType = vt, .format = desc->format,
        .subresourceRange = { aspect_of(desc->format), 0, mips, 0, ici.arrayLayers },
    };
    r = vkCreateImageView(ctx->device, &vci, NULL, &out->view);
    if (r != VK_SUCCESS) {
        sg_image_destroy(ctx, out);
        return sg_fail(SG_ERROR, "vkCreateImageView failed: %d", (int)r);
    }
    out->format = desc->format;
    out->width = w; out->height = h; out->depth = vt == VK_IMAGE_VIEW_TYPE_3D ? d : 1;
    out->mips = mips; out->layers = ici.arrayLayers;
    out->layout = VK_IMAGE_LAYOUT_UNDEFINED;
    out->view_type = vt;
    if (sg_mem_listed()) { char what[40]; snprintf(what, sizeof what, "%ux%ux%u f%d m%u", w, h, layers * d, (int)desc->format, mips); mem_add((uint64_t)(uintptr_t)out->image, req.size, who, true, what); }
    return SG_OK;
}

void sg_image_destroy(sg_context* ctx, sg_image* img)
{
    if (!img) return;
    if (img->image) mem_gone((uint64_t)(uintptr_t)img->image);
    if (img->view) vkDestroyImageView(ctx->device, img->view, NULL);
    if (img->image) vkDestroyImage(ctx->device, img->image, NULL);
    if (img->memory) vkFreeMemory(ctx->device, img->memory, NULL);
    memset(img, 0, sizeof *img);
}

static void image_barrier_range(VkCommandBuffer cmd, sg_image* img, VkImageLayout from, VkImageLayout to,
                                uint32_t base_mip, uint32_t mips)
{
    VkImageMemoryBarrier2 b = {
        .sType = VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .srcAccessMask = VK_ACCESS_2_MEMORY_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .dstAccessMask = VK_ACCESS_2_MEMORY_READ_BIT | VK_ACCESS_2_MEMORY_WRITE_BIT,
        .oldLayout = from, .newLayout = to,
        .srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED, .dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED,
        .image = img->image,
        .subresourceRange = { aspect_of(img->format), base_mip, mips, 0, img->layers },
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .imageMemoryBarrierCount = 1, .pImageMemoryBarriers = &b };
    vkCmdPipelineBarrier2(cmd, &di);
}

void sg_cmd_image_barrier(VkCommandBuffer cmd, sg_image* img, VkImageLayout new_layout)
{
    image_barrier_range(cmd, img, img->layout, new_layout, 0, img->mips);
    img->layout = new_layout;
}

void sg_cmd_generate_mips(VkCommandBuffer cmd, sg_image* img)
{
    /* mip 0 is expected to hold the data; everything ends in SHADER_READ_ONLY_OPTIMAL */
    if (img->mips <= 1) {
        sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        return;
    }
    /* filter: linear when the format supports it (checked once per format and cached on the stack is not
       possible without a context; mip generation for float formats on desktop GPUs supports linear) */
    image_barrier_range(cmd, img, img->layout, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, 0, 1);
    image_barrier_range(cmd, img, img->layout == VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL ? VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL
                                                                                      : VK_IMAGE_LAYOUT_UNDEFINED,
                        VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, img->mips - 1);
    int32_t w = (int32_t)img->width, h = (int32_t)img->height, d = (int32_t)img->depth;
    for (uint32_t m = 1; m < img->mips; m++) {
        int32_t nw = w > 1 ? w / 2 : 1, nh = h > 1 ? h / 2 : 1, nd = d > 1 ? d / 2 : 1;
        VkImageBlit2 region = {
            .sType = VK_STRUCTURE_TYPE_IMAGE_BLIT_2,
            .srcSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, m - 1, 0, img->layers },
            .srcOffsets = { { 0, 0, 0 }, { w, h, d } },
            .dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, m, 0, img->layers },
            .dstOffsets = { { 0, 0, 0 }, { nw, nh, nd } },
        };
        VkBlitImageInfo2 bi = {
            .sType = VK_STRUCTURE_TYPE_BLIT_IMAGE_INFO_2,
            .srcImage = img->image, .srcImageLayout = VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
            .dstImage = img->image, .dstImageLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
            .regionCount = 1, .pRegions = &region, .filter = VK_FILTER_LINEAR,
        };
        vkCmdBlitImage2(cmd, &bi);
        image_barrier_range(cmd, img, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, m, 1);
        w = nw; h = nh; d = nd;
    }
    image_barrier_range(cmd, img, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, 0, img->mips);
    img->layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
}

VkDeviceSize sg_bc7_level_bytes(uint32_t w, uint32_t h, uint32_t level)
{
    w = w >> level ? w >> level : 1;
    h = h >> level ? h >> level : 1;
    return (VkDeviceSize)((w + 3) / 4) * ((h + 3) / 4) * 16;
}

sg_result sg_immediate_image_upload(sg_context* ctx, sg_image* img, const void* pixels, VkDeviceSize bytes, bool gen_mips)
{
    bool blocks = img->format == VK_FORMAT_BC1_RGB_UNORM_BLOCK || img->format == VK_FORMAT_BC1_RGB_SRGB_BLOCK;   /* 4x4 texels in 8 bytes */
    bool astc = img->format == VK_FORMAT_ASTC_4x4_UNORM_BLOCK || img->format == VK_FORMAT_ASTC_4x4_SRGB_BLOCK;      /* 4x4 texels in 16 */
    bool bc7 = img->format == VK_FORMAT_BC7_UNORM_BLOCK;      /* 4x4 texels in 16, and all levels one after the other */
    uint32_t levels = bc7 && !gen_mips ? img->mips : 1;
    VkDeviceSize expect = blocks || astc ? (VkDeviceSize)((img->width + 3) / 4) * ((img->height + 3) / 4) * img->depth * img->layers * (astc ? 16 : 8)
                                 : (VkDeviceSize)img->width * img->height * img->depth * img->layers * format_texel_bytes(img->format);
    if (bc7) { expect = 0; for (uint32_t m = 0; m < levels; m++) expect += sg_bc7_level_bytes(img->width, img->height, m) * img->depth * img->layers; }
    if (bytes < expect) return sg_fail(SG_ERROR_INVALID_ARG, "image upload: %llu bytes given, %llu needed",
                                       (unsigned long long)bytes, (unsigned long long)expect);
    sg_buffer staging;
    sg_result r = sg_buffer_create(ctx, expect, 0, SG_MEM_UPLOAD, &staging);
    if (r) return r;
    memcpy(staging.mapped, pixels, expect);
    VkCommandBuffer cmd;
    r = sg_immediate_begin(ctx, &cmd);
    if (r == SG_OK) {
        sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
        VkDeviceSize at = 0;
        for (uint32_t m = 0; m < levels; m++) {
            VkBufferImageCopy c = {
                .bufferOffset = at,
                .imageSubresource = { aspect_of(img->format), m, 0, img->layers },
                .imageExtent = { img->width >> m ? img->width >> m : 1, img->height >> m ? img->height >> m : 1, img->depth },
            };
            vkCmdCopyBufferToImage(cmd, staging.buffer, img->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &c);
            if (bc7) at += sg_bc7_level_bytes(img->width, img->height, m) * img->depth * img->layers;
        }
        if (gen_mips && img->mips > 1) {
            VkFormatProperties fp;
            vkGetPhysicalDeviceFormatProperties(ctx->physical, img->format, &fp);
            if (fp.optimalTilingFeatures & VK_FORMAT_FEATURE_SAMPLED_IMAGE_FILTER_LINEAR_BIT) sg_cmd_generate_mips(cmd, img);
            else sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        } else {
            sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        }
        r = sg_immediate_end(ctx, cmd);
    }
    sg_buffer_destroy(ctx, &staging);
    return r;
}

/* ------------------------------------------------------------------ samplers */

VkSampler sg_sampler_get(sg_context* ctx, const sg_sampler_desc* desc)
{
    sg_core_state* core = ctx->core;
    for (uint32_t i = 0; i < core->sampler_count; i++) {
        const sg_sampler_desc* d = &core->samplers[i].desc;
        if (d->filter == desc->filter && d->mip == desc->mip && d->wrap == desc->wrap && d->mipmaps == desc->mipmaps && d->anisotropy == desc->anisotropy)
            return core->samplers[i].sampler;
    }
    VkSamplerCreateInfo sci = {
        .sType = VK_STRUCTURE_TYPE_SAMPLER_CREATE_INFO,
        .magFilter = desc->filter, .minFilter = desc->filter, .mipmapMode = desc->mip,
        .addressModeU = desc->wrap, .addressModeV = desc->wrap, .addressModeW = desc->wrap,
        .minLod = 0.0f, .maxLod = desc->mipmaps ? VK_LOD_CLAMP_NONE : 0.0f,
        .borderColor = VK_BORDER_COLOR_FLOAT_TRANSPARENT_BLACK,
    };
    if (desc->anisotropy > 1.0f && core->sampler_anisotropy) {
        float m = ctx->props.limits.maxSamplerAnisotropy;
        sci.anisotropyEnable = VK_TRUE;
        sci.maxAnisotropy = desc->anisotropy < m ? desc->anisotropy : m;
    }
    VkSampler s = VK_NULL_HANDLE;
    if (vkCreateSampler(ctx->device, &sci, NULL, &s) != VK_SUCCESS) return VK_NULL_HANDLE;
    if (core->sampler_count < SG_MAX_SAMPLERS) {
        core->samplers[core->sampler_count].desc = *desc;
        core->samplers[core->sampler_count].sampler = s;
        core->sampler_count++;
    } else {
        sg_log(ctx, SG_LOG_ERROR, "sampler cache full");
    }
    return s;
}
