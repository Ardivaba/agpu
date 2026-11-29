/*
 * base_emu.c — draws with a base instance / base vertex on a device without them (the iOS simulator: Metal GPU family
 * Apple 2, where MoltenVK refuses a draw whose firstInstance or vertexOffset is not 0).
 *
 * The scene draws its instances with firstInstance = the instance's slot (and meshes share buffers through
 * vertexOffset), so those values reach the vertex shader another way: every vertex module gets two push constants at
 * SG_BASE_EMU_OFFSET (base instance, base vertex), added to gl_InstanceIndex / gl_VertexIndex where it reads them
 * (sg_spirv_patch_bases), and every draw pushes them and draws from 0 (the hooked vkCmdDraw / vkCmdDrawIndexed).
 * Graphics pipeline layouts cover the two values (pipeline.c create_layout).
 *
 * Only where core->emulate_base (the simulator; SGPU_EMULATE_BASE=1/0 forces it): real devices draw as they always did.
 */
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include "core.h"

#include <stdlib.h>
#include <string.h>

static PFN_vkCmdDraw        real_draw;
static PFN_vkCmdDrawIndexed real_draw_indexed;
static VkPipelineLayout     g_layout;   /* a layout whose push range covers the two values (any layout serves MoltenVK) */
static bool                 g_on;

static void push_bases(VkCommandBuffer cmd, uint32_t first_instance, int32_t vertex_offset)
{
    int32_t v[2] = { (int32_t)first_instance, vertex_offset };
    vkCmdPushConstants(cmd, g_layout, VK_SHADER_STAGE_VERTEX_BIT | VK_SHADER_STAGE_FRAGMENT_BIT, SG_BASE_EMU_OFFSET, sizeof v, v);
}

static void VKAPI_CALL emu_draw(VkCommandBuffer cmd, uint32_t vertices, uint32_t instances, uint32_t first_vertex, uint32_t first_instance)
{
    push_bases(cmd, first_instance, 0);
    real_draw(cmd, vertices, instances, first_vertex, 0);
}

static void VKAPI_CALL emu_draw_indexed(VkCommandBuffer cmd, uint32_t indices, uint32_t instances, uint32_t first_index, int32_t vertex_offset,
                                        uint32_t first_instance)
{
    push_bases(cmd, first_instance, vertex_offset);
    real_draw_indexed(cmd, indices, instances, first_index, 0, 0);
}

sg_result sg_base_emu_install(sg_context* ctx)
{
    VkPushConstantRange pr = { .stageFlags = VK_SHADER_STAGE_VERTEX_BIT | VK_SHADER_STAGE_FRAGMENT_BIT, .offset = 0, .size = SG_BASE_EMU_OFFSET + 8 };
    VkPipelineLayoutCreateInfo pci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO, .pushConstantRangeCount = 1, .pPushConstantRanges = &pr };
    if (vkCreatePipelineLayout(ctx->device, &pci, NULL, &g_layout) != VK_SUCCESS) return SG_ERROR;
    real_draw = vkCmdDraw;
    real_draw_indexed = vkCmdDrawIndexed;
    vkCmdDraw = emu_draw;
    vkCmdDrawIndexed = emu_draw_indexed;
    g_on = true;
    return SG_OK;
}

bool sg_base_emu_on(void) { return g_on; }

/* ------------------------------------------------------------------ the vertex module
 * Every OpLoad of the InstanceIndex / VertexIndex built-in becomes load + push constant + OpIAdd. The push constants
 * are two members appended to the module's push constant block (or a new block of two when it has none), at
 * SG_BASE_EMU_OFFSET and + 4. */

typedef struct words { uint32_t* w; size_t n, cap; } words;
static bool wput(words* o, const uint32_t* src, size_t n)
{
    if (o->n + n > o->cap) {
        size_t cap = (o->cap ? o->cap * 2 : 1024) + n;
        uint32_t* w = realloc(o->w, cap * 4);
        if (!w) return false;
        o->w = w; o->cap = cap;
    }
    memcpy(o->w + o->n, src, n * 4);
    o->n += n;
    return true;
}
#define OP(op, len) ((uint32_t)(op) | ((uint32_t)(len) << 16))

bool sg_spirv_patch_bases(const sg_spirv* s, sg_spirv* out)
{
    const uint32_t* w = s->words;
    const size_t n = s->bytes / 4;
    if (n < 5 || w[0] != 0x07230203u) return false;
    uint32_t bound = w[3];
    /* pass 1: what the module has */
    bool vertex = false;
    uint32_t inst_var = 0, vert_var = 0, pc_var = 0, pc_ptr = 0, pc_struct = 0;
    size_t pc_struct_at = 0, first_fn = 0, first_global = 0, entry_at = 0;
    uint32_t* ptr_pointee = calloc(bound, sizeof *ptr_pointee);
    uint32_t* var_ptr = calloc(bound, sizeof *var_ptr);
    size_t* def_at = calloc(bound, sizeof *def_at);
    if (!ptr_pointee || !var_ptr || !def_at) { free(ptr_pointee); free(var_ptr); free(def_at); return false; }
    uint32_t member_count = 0;
    for (size_t i = 5; i < n;) {
        uint32_t op = w[i] & 0xffffu, len = w[i] >> 16;
        if (!len || i + len > n) break;
        if (op == 15 && w[i + 1] == 0 /* Vertex */) { vertex = true; if (!entry_at) entry_at = i; }
        else if (op == 71 && len >= 4 && w[i + 2] == 11 /* BuiltIn */) {
            if (w[i + 3] == 43) inst_var = w[i + 1];
            else if (w[i + 3] == 42) vert_var = w[i + 1];
        } else if (op == 32 && len >= 4 && w[i + 1] < bound) { ptr_pointee[w[i + 1]] = w[i + 3]; def_at[w[i + 1]] = i; }
        else if (op == 30 && w[i + 1] < bound) def_at[w[i + 1]] = i;   /* OpTypeStruct */
        else if (op == 21 && w[i + 1] < bound) def_at[w[i + 1]] = i;   /* OpTypeInt */
        else if (op == 59 && len >= 4 && w[i + 2] < bound) {
            var_ptr[w[i + 2]] = w[i + 1];
            if (w[i + 3] == 9 /* PushConstant */) { pc_var = w[i + 2]; pc_ptr = w[i + 1]; }
            if (!first_global) first_global = i;
        } else if (op == 54 && !first_fn) first_fn = i;
        if ((op >= 19 && op <= 39) && !first_global) first_global = i;
        i += len;
    }
    bool ok = vertex && (inst_var || vert_var) && first_fn && entry_at;
    uint32_t T = 0;   /* the built-ins' type (int) */
    if (ok) {
        uint32_t v = inst_var ? inst_var : vert_var;
        T = var_ptr[v] < bound ? ptr_pointee[var_ptr[v]] : 0;
        ok = T && T < bound;
    }
    if (ok && pc_var) {
        pc_struct = pc_ptr < bound ? ptr_pointee[pc_ptr] : 0;
        pc_struct_at = pc_struct < bound ? def_at[pc_struct] : 0;
        ok = pc_struct_at && def_at[T] && def_at[T] < pc_struct_at;   /* the struct can take members of type T */
        if (ok) member_count = (w[pc_struct_at] >> 16) - 2;
    }
    free(var_ptr);
    if (!ok) { free(ptr_pointee); free(def_at); return false; }

    uint32_t next = bound;
    const uint32_t t_ptr_pc = next++, c_m0 = next++, c_m1 = next++;
    uint32_t new_struct = 0, new_ptr = 0;
    if (!pc_var) { new_struct = next++; new_ptr = next++; pc_var = next++; pc_struct = new_struct; member_count = 0; }
    const uint32_t m0 = member_count, m1 = member_count + 1;

    words o = { 0 };
    bool good = wput(&o, w, 5);
    for (size_t i = 5; good && i < n;) {
        uint32_t op = w[i] & 0xffffu, len = w[i] >> 16;
        if (i == entry_at && new_struct && w[1] >= 0x00010400u) {
            /* SPIR-V 1.4+: the new push constant variable joins the entry point's interface */
            uint32_t* e = malloc((len + 1) * 4);
            if (!e) { good = false; break; }
            memcpy(e, w + i, len * 4);
            e[0] = OP(15, len + 1);
            e[len] = pc_var;
            good = wput(&o, e, len + 1);
            free(e);
            i += len;
            continue;
        }
        if (i == first_global) {
            /* annotations of what is added, just before the first type (annotations end there) */
            uint32_t d[] = { OP(72, 5), pc_struct, m0, 35 /* Offset */, SG_BASE_EMU_OFFSET,
                             OP(72, 5), pc_struct, m1, 35, SG_BASE_EMU_OFFSET + 4 };
            good = wput(&o, d, 10);
            if (good && new_struct) { uint32_t b[] = { OP(71, 3), new_struct, 2 /* Block */ }; good = wput(&o, b, 3); }
            if (!good) break;
        }
        if (i == pc_struct_at && !new_struct) {   /* the existing block, two members longer */
            uint32_t* st = malloc((len + 2) * 4);
            if (!st) { good = false; break; }
            memcpy(st, w + i, len * 4);
            st[0] = OP(30, len + 2);
            st[len] = T; st[len + 1] = T;
            good = wput(&o, st, len + 2);
            free(st);
            i += len;
            continue;
        }
        if (i == first_fn) {   /* the new types, constants and variable, at the end of the globals */
            uint32_t g[] = { OP(32, 4), t_ptr_pc, 9, T, OP(43, 4), T, c_m0, m0, OP(43, 4), T, c_m1, m1 };
            good = wput(&o, g, 12);
            if (good && new_struct) {
                uint32_t ns[] = { OP(30, 4), new_struct, T, T, OP(32, 4), new_ptr, 9, new_struct, OP(59, 4), new_ptr, pc_var, 9 };
                good = wput(&o, ns, 12);
            }
            if (!good) break;
        }
        if (op == 61 && len >= 4 && (w[i + 3] == inst_var || w[i + 3] == vert_var) && w[i + 3]) {
            /* %r = OpLoad %T %builtin  ->  %raw = OpLoad; %p = OpAccessChain pc[m]; %b = OpLoad %p; %r = OpIAdd %raw %b */
            uint32_t raw = next++, p = next++, b = next++, r = w[i + 2];
            uint32_t ins[] = { OP(61, 4), w[i + 1], raw, w[i + 3],
                               OP(65, 5), t_ptr_pc, p, pc_var, w[i + 3] == inst_var ? c_m0 : c_m1,
                               OP(61, 4), T, b, p,
                               OP(128, 5), w[i + 1], r, raw, b };
            good = wput(&o, ins, sizeof ins / 4);
            i += len;
            continue;
        }
        good = wput(&o, w + i, len);
        i += len;
    }
    free(ptr_pointee); free(def_at);
    if (!good) { free(o.w); return false; }
    o.w[3] = next;
    out->words = o.w;
    out->bytes = o.n * 4;
    return true;
}
