/*
 * indirect_emu.c — indirect draws on a device that has none (the iOS simulator: Metal GPU family Apple 2, where
 * MoltenVK refuses vkCmdDrawIndirect / vkCmdDrawIndexedIndirect).
 *
 * The draw arguments the GPU writes (culling, particles, the UI, components) are read on the CPU when the draw is
 * recorded and issued as plain draws. Every buffer made for indirect use (VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT) lives in
 * host-visible memory on such a device and is registered here with its mapping (memory.c), so the arguments are
 * whatever the GPU last wrote there: the previous frame's, one frame late. Records with no instances cost nothing.
 *
 * Off on real devices (every iOS 16 device has indirect draws): core->emulate_indirect is set for the simulator, or
 * with SGPU_EMULATE_INDIRECT=1 anywhere (a test of this path on macOS), and =0 turns it off.
 */
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include "core.h"

#include <stdlib.h>
#include <string.h>

typedef struct emu_buffer { VkBuffer buffer; const uint8_t* mapped; VkDeviceSize size; } emu_buffer;

static SRWLOCK     g_lock = SRWLOCK_INIT;
static emu_buffer* g_buffers;
static uint32_t    g_count, g_cap;
static bool        g_installed;

void sg_indirect_emu_register(VkBuffer buffer, const void* mapped, VkDeviceSize size)
{
    if (!buffer || !mapped) return;
    AcquireSRWLockExclusive(&g_lock);
    if (g_count == g_cap) {
        uint32_t cap = g_cap ? g_cap * 2 : 64;
        emu_buffer* b = realloc(g_buffers, cap * sizeof *b);
        if (b) { g_buffers = b; g_cap = cap; }
    }
    if (g_count < g_cap) g_buffers[g_count++] = (emu_buffer){ buffer, mapped, size };
    ReleaseSRWLockExclusive(&g_lock);
}

void sg_indirect_emu_unregister(VkBuffer buffer)
{
    if (!buffer) return;
    AcquireSRWLockExclusive(&g_lock);
    for (uint32_t i = 0; i < g_count; i++)
        if (g_buffers[i].buffer == buffer) { g_buffers[i] = g_buffers[--g_count]; break; }
    ReleaseSRWLockExclusive(&g_lock);
}

/* `bytes` from `offset` of a registered buffer, copied out (NULL: not registered or out of range) */
static bool emu_read(VkBuffer buffer, VkDeviceSize offset, void* out, size_t bytes)
{
    bool ok = false;
    AcquireSRWLockShared(&g_lock);
    for (uint32_t i = 0; i < g_count; i++)
        if (g_buffers[i].buffer == buffer) {
            if (offset + bytes <= g_buffers[i].size) { memcpy(out, g_buffers[i].mapped + offset, bytes); ok = true; }
            break;
        }
    ReleaseSRWLockShared(&g_lock);
    return ok;
}

/* a record the GPU never finished writing (or garbage) is not drawn */
#define EMU_SANE(n) ((n) <= (1u << 26))

/* the mapping of a registered buffer (one lookup per call: lists hold thousands of records) */
static const uint8_t* emu_find(VkBuffer buffer, VkDeviceSize* size)
{
    const uint8_t* p = NULL;
    AcquireSRWLockShared(&g_lock);
    for (uint32_t i = 0; i < g_count; i++)
        if (g_buffers[i].buffer == buffer) { p = g_buffers[i].mapped; *size = g_buffers[i].size; break; }
    ReleaseSRWLockShared(&g_lock);
    return p;
}

static void VKAPI_CALL emu_draw_indirect(VkCommandBuffer cmd, VkBuffer buffer, VkDeviceSize offset, uint32_t draws, uint32_t stride)
{
    if (!stride) stride = sizeof(VkDrawIndirectCommand);
    VkDeviceSize size = 0;
    const uint8_t* base = emu_find(buffer, &size);
    if (!base) return;
    for (uint32_t i = 0; i < draws; i++) {
        VkDeviceSize at = offset + (VkDeviceSize)i * stride;
        if (at + sizeof(VkDrawIndirectCommand) > size) break;
        VkDrawIndirectCommand c;
        memcpy(&c, base + at, sizeof c);
        if (c.vertexCount && c.instanceCount && EMU_SANE(c.vertexCount) && EMU_SANE(c.instanceCount))
            vkCmdDraw(cmd, c.vertexCount, c.instanceCount, c.firstVertex, c.firstInstance);
    }
}

static void VKAPI_CALL emu_draw_indexed_indirect(VkCommandBuffer cmd, VkBuffer buffer, VkDeviceSize offset, uint32_t draws, uint32_t stride)
{
    if (!stride) stride = sizeof(VkDrawIndexedIndirectCommand);
    VkDeviceSize size = 0;
    const uint8_t* base = emu_find(buffer, &size);
    if (!base) return;
    for (uint32_t i = 0; i < draws; i++) {
        VkDeviceSize at = offset + (VkDeviceSize)i * stride;
        if (at + sizeof(VkDrawIndexedIndirectCommand) > size) break;
        VkDrawIndexedIndirectCommand c;
        memcpy(&c, base + at, sizeof c);
        if (c.indexCount && c.instanceCount && EMU_SANE(c.indexCount) && EMU_SANE(c.instanceCount))
            vkCmdDrawIndexed(cmd, c.indexCount, c.instanceCount, c.firstIndex, c.vertexOffset, c.firstInstance);
    }
}

static void VKAPI_CALL emu_draw_indirect_count(VkCommandBuffer cmd, VkBuffer buffer, VkDeviceSize offset, VkBuffer counts,
                                               VkDeviceSize count_offset, uint32_t max_draws, uint32_t stride)
{
    uint32_t n = max_draws;
    if (emu_read(counts, count_offset, &n, 4) && n > max_draws) n = max_draws;
    emu_draw_indirect(cmd, buffer, offset, n, stride);
}

static void VKAPI_CALL emu_draw_indexed_indirect_count(VkCommandBuffer cmd, VkBuffer buffer, VkDeviceSize offset, VkBuffer counts,
                                                       VkDeviceSize count_offset, uint32_t max_draws, uint32_t stride)
{
    uint32_t n = max_draws;
    if (emu_read(counts, count_offset, &n, 4) && n > max_draws) n = max_draws;
    emu_draw_indexed_indirect(cmd, buffer, offset, n, stride);
}

/* after volkLoadDevice: the indirect draw commands become the emulation (volk's pointers are the runtime's calls) */
void sg_indirect_emu_install(void)
{
    const char* skip = getenv("SGPU_EMU_SKIP");   /* debugging on macOS: "plain" / "indexed" keep the real ones */
    if (!(skip && strstr(skip, "plain"))) vkCmdDrawIndirect = emu_draw_indirect;
    if (!(skip && strstr(skip, "indexed"))) vkCmdDrawIndexedIndirect = emu_draw_indexed_indirect;
    vkCmdDrawIndirectCount = emu_draw_indirect_count;
    vkCmdDrawIndexedIndirectCount = emu_draw_indexed_indirect_count;
    g_installed = true;
}

bool sg_indirect_emu_on(void) { return g_installed; }
