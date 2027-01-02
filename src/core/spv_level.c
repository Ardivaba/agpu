/* spv_level.c — SPIR-V for a device older than the compilers' target. Every shader is compiled for Vulkan 1.3 (SPIR-V
 * 1.6: glslang --target-env vulkan1.3, dxc -fspv-target-env=vulkan1.3) and the baked caches hold those modules. A
 * Vulkan 1.2 device takes SPIR-V up to 1.5; one with VK_KHR_spirv_1_4 up to 1.4. What changed between those versions is
 * small and mechanical, so the module is rewritten on its way to vkCreateShaderModule instead of compiling twice:
 *
 *   1.6 -> 1.5   OpTerminateInvocation (GLSL discard) becomes OpKill; capabilities that 1.6 made core get their
 *                extension back (DemoteToHelperInvocation, the integer dot products)
 *   1.5 -> 1.4   the same for what 1.5 made core: physical storage buffers (buffer device address), descriptor
 *                indexing / non-uniform, the Vulkan memory model, 8-bit storage
 *
 * and the version word says the target. Everything else (opcodes, storage classes, decorations) kept its number when it
 * became core, which is why this is enough; the validation layer checks the result against the device's version
 * (SGPU_VULKAN_API=1.2 with --validation on a desktop: docs/mobile.md). */
#include "core.h"

#include <stdlib.h>
#include <string.h>

enum { OP_EXTENSION = 10, OP_CAPABILITY = 17, OP_KILL = 252, OP_TERMINATE_INVOCATION = 4416 };

typedef struct cap_ext { uint32_t cap; uint32_t below; const char* ext; } cap_ext;
/* capability -> the extension a module of version < below must declare for it */
static const cap_ext k_cap_ext[] = {
    { 5379, 6, "SPV_EXT_demote_to_helper_invocation" },        /* DemoteToHelperInvocation */
    { 6016, 6, "SPV_KHR_integer_dot_product" }, { 6017, 6, "SPV_KHR_integer_dot_product" },
    { 6018, 6, "SPV_KHR_integer_dot_product" }, { 6019, 6, "SPV_KHR_integer_dot_product" },
    { 5347, 5, "SPV_KHR_physical_storage_buffer" },            /* PhysicalStorageBufferAddresses */
    { 5345, 5, "SPV_KHR_vulkan_memory_model" },                /* VulkanMemoryModel */
    { 5346, 5, "SPV_KHR_vulkan_memory_model" },                /* VulkanMemoryModelDeviceScope */
    { 4448, 5, "SPV_KHR_8bit_storage" }, { 4449, 5, "SPV_KHR_8bit_storage" }, { 4450, 5, "SPV_KHR_8bit_storage" },
    { 5301, 5, "SPV_EXT_descriptor_indexing" }, { 5302, 5, "SPV_EXT_descriptor_indexing" },   /* ShaderNonUniform, RuntimeDescriptorArray */
    { 5303, 5, "SPV_EXT_descriptor_indexing" }, { 5304, 5, "SPV_EXT_descriptor_indexing" },
    { 5305, 5, "SPV_EXT_descriptor_indexing" }, { 5306, 5, "SPV_EXT_descriptor_indexing" },
    { 5307, 5, "SPV_EXT_descriptor_indexing" }, { 5308, 5, "SPV_EXT_descriptor_indexing" },
    { 5309, 5, "SPV_EXT_descriptor_indexing" }, { 5310, 5, "SPV_EXT_descriptor_indexing" },
    { 5311, 5, "SPV_EXT_descriptor_indexing" }, { 5312, 5, "SPV_EXT_descriptor_indexing" },
};

static bool has_ext(const uint32_t* w, size_t n, const char* name)
{
    for (size_t i = 5; i < n;) {
        uint32_t len = w[i] >> 16, op = w[i] & 0xffff;
        if (!len || i + len > n) return false;
        if (op == OP_EXTENSION && strncmp((const char*)(w + i + 1), name, (len - 1) * 4) == 0) return true;
        i += len;
    }
    return false;
}

uint32_t sg_spirv_minor(const sg_spirv* s) { return s && s->words && s->bytes >= 20 ? (s->words[1] >> 8) & 0xff : 0; }

bool sg_spirv_downlevel(const sg_spirv* in, uint32_t target_minor, sg_spirv* out)
{
    memset(out, 0, sizeof *out);
    if (!in || !in->words || in->bytes < 20 || (in->bytes & 3) || in->words[0] != 0x07230203u) return false;
    const size_t n = in->bytes / 4;
    const uint32_t version = in->words[1], minor = (version >> 8) & 0xff;
    if ((version >> 16) != 1 || minor <= target_minor || target_minor < 4) return false;
    /* which extensions to declare, and where the capabilities end */
    const char* need[8];
    uint32_t need_count = 0;
    size_t after_caps = 5;
    for (size_t i = 5; i < n;) {
        uint32_t len = in->words[i] >> 16, op = in->words[i] & 0xffff;
        if (!len || i + len > n) return false;
        if (op == OP_CAPABILITY && len >= 2) {
            for (size_t k = 0; k < sizeof k_cap_ext / sizeof *k_cap_ext; k++) {
                if (k_cap_ext[k].cap != in->words[i + 1] || target_minor >= k_cap_ext[k].below) continue;
                bool dup = has_ext(in->words, n, k_cap_ext[k].ext);
                for (uint32_t j = 0; j < need_count && !dup; j++) dup = strcmp(need[j], k_cap_ext[k].ext) == 0;
                if (!dup && need_count < 8) need[need_count++] = k_cap_ext[k].ext;
            }
            after_caps = i + len;
        }
        i += len;
    }
    size_t extra = 0;
    for (uint32_t j = 0; j < need_count; j++) extra += 1 + (strlen(need[j]) + 4) / 4;
    uint32_t* w = malloc((n + extra) * 4);
    if (!w) return false;
    memcpy(w, in->words, after_caps * 4);
    size_t o = after_caps;
    for (uint32_t j = 0; j < need_count; j++) {
        size_t words = 1 + (strlen(need[j]) + 4) / 4;   /* the string with its terminating zero, padded */
        memset(w + o, 0, words * 4);
        w[o] = (uint32_t)(words << 16) | OP_EXTENSION;
        memcpy(w + o + 1, need[j], strlen(need[j]));
        o += words;
    }
    memcpy(w + o, in->words + after_caps, (n - after_caps) * 4);
    o += n - after_caps;
    w[1] = (1u << 16) | (target_minor << 8);
    if (target_minor < 6)   /* discard: OpTerminateInvocation (1.6) -> OpKill (same shape, a block terminator) */
        for (size_t i = 5; i < o;) {
            uint32_t len = w[i] >> 16;
            if ((w[i] & 0xffff) == OP_TERMINATE_INVOCATION && len == 1) w[i] = (1u << 16) | OP_KILL;
            i += len ? len : 1;
        }
    out->words = w;
    out->bytes = o * 4;
    return true;
}

/* ------------------------------------------------------------------ big programs: functions not to inline
 * A GPU# UI program is ~150 functions called from ~500 places (226 KB of SPIR-V for UI Kit's GameUi.OnUpdate). Shader
 * compilers inline everything (MoltenVK's MSL marks every function inline; spirv-opt -O makes the same program 611 KB
 * in one function), and a phone's compiler then spends minutes on it (android: 12.5 min on the emulator's host Metal,
 * then a failure). DontInline on the functions that are both called from several places and not tiny keeps the
 * program the size it was written. SGPU_NOINLINE=1: modules of SG_NOINLINE_MIN_BYTES and more; =1a: every module. */
#define SG_NOINLINE_MIN_BYTES (96 * 1024)
enum { OP_NAME = 5, OP_FUNCTION = 54, OP_FUNCTION_END = 56, OP_FUNCTION_CALL = 57, OP_ENTRY_POINT = 15 };

static _Thread_local bool t_apart;      /* (sg_spirv_apart: whatever the environment says) */
bool sg_spirv_noinline(const sg_spirv* in, sg_spirv* out, uint32_t* marked);
bool sg_spirv_apart(const sg_spirv* in, sg_spirv* out, uint32_t* marked)
{
    t_apart = true;
    const bool done = sg_spirv_noinline(in, out, marked);
    t_apart = false;
    return done;
}
bool sg_spirv_noinline(const sg_spirv* in, sg_spirv* out, uint32_t* marked)
{
    memset(out, 0, sizeof *out);
    if (marked) *marked = 0;
    if (!in || !in->words || in->bytes < 20 || (in->bytes & 3) || in->words[0] != 0x07230203u) return false;
    /* opt-in (SGPU_NOINLINE=1): measured on MoltenVK, a cold compile of UI Kit's GameUi.OnUpdate took 2.05 s without and
       2.26 s with it (MoltenVK / Metal don't keep the functions apart), so it stays off until a driver shows a gain */
    const char* env = t_apart ? "1a" : getenv("SGPU_NOINLINE");
    if (!(env && env[0] == '1')) return false;
    if (in->bytes < SG_NOINLINE_MIN_BYTES && !(env[1] == 'a')) return false;   /* "1a": every module */
    const size_t n = in->bytes / 4;
    const uint32_t bound = in->words[3];
    if (bound > (1u << 24)) return false;
    uint32_t* calls = calloc(bound, sizeof *calls);
    uint32_t* size = calloc(bound, sizeof *size);
    uint8_t* entry = calloc(bound, 1);
    if (!calls || !size || !entry) { free(calls); free(size); free(entry); return false; }
    uint32_t cur = 0;
    for (size_t i = 5; i < n;) {
        uint32_t len = in->words[i] >> 16, op = in->words[i] & 0xffff;
        if (!len || i + len > n) { free(calls); free(size); free(entry); return false; }
        if (op == OP_ENTRY_POINT && len >= 3 && in->words[i + 2] < bound) entry[in->words[i + 2]] = 1;
        else if (op == OP_FUNCTION && len >= 5) cur = in->words[i + 2] < bound ? in->words[i + 2] : 0;
        else if (op == OP_FUNCTION_END) cur = 0;
        else if (op == OP_FUNCTION_CALL && len >= 4 && in->words[i + 3] < bound) calls[in->words[i + 3]]++;
        if (cur) size[cur] += len;
        i += len;
    }
    uint32_t* w = malloc(in->bytes);
    if (!w) { free(calls); free(size); free(entry); return false; }
    memcpy(w, in->words, in->bytes);
    uint32_t count = 0;
    for (size_t i = 5; i < n;) {
        uint32_t len = w[i] >> 16, op = w[i] & 0xffff;
        if (op == OP_FUNCTION && len >= 5) {
            uint32_t id = w[i + 2];
            if (id < bound && !entry[id] && calls[id] >= 2 && size[id] >= 48) {
                w[i + 3] = (w[i + 3] & ~1u) | 2u;   /* FunctionControl: DontInline (not Inline) */
                count++;
            }
        }
        i += len;
    }
    free(calls); free(size); free(entry);
    if (!count) { free(w); return false; }
    out->words = w;
    out->bytes = in->bytes;
    if (marked) *marked = count;
    return true;
}

/* SGPU_SPIRV_SALT=c (measurements only): the first function name's first letter becomes c, so a driver that caches
   compiled shaders by their text (Metal) compiles the module again: a cold compile on demand. In place. */
void sg_spirv_salt(sg_spirv* s)
{
    const char* salt = getenv("SGPU_SPIRV_SALT");
    if (!salt || !salt[0] || !s || !s->words || s->bytes < 20) return;
    const size_t n = s->bytes / 4;
    for (size_t i = 5; i < n;) {
        uint32_t len = s->words[i] >> 16, op = s->words[i] & 0xffff;
        if (!len || i + len > n) return;
        if (op == OP_NAME && len >= 3) {
            char* str = (char*)(s->words + i + 2);
            if (str[0] && strchr(str, '(')) { str[0] = salt[0]; return; }   /* a function's mangled name: "f(u1;" */
        }
        i += len;
    }
}
