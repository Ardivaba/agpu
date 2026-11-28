/*
 * vkweb_cmd.c — vkCmd* recording and vkQueueSubmit2 replay into WebGPU.
 *
 * A submission is replayed in three steps: measure (upper bounds for the stream/scratch/map buffers), encode
 * (compute/render passes, copies, bind groups; the dispatch table and staging bytes go into a CPU arena), then
 * write the arena and the upload ranges the commands read, submit, and map the readback ranges.
 */
#include "vkweb_internal.h"

#include <emscripten.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define ALIGN(x, a) (((x) + ((a) - 1)) & ~(uint64_t)((a) - 1))

/* ------------------------------------------------------------------ recording */
void vw_cmd_reset(vw_cmdbuf* cb)
{
    cb->count = 0;
    for (uint32_t k = 1; k < cb->block_count; k++) free(cb->blocks[k]);
    if (cb->block_count > 1) cb->block_count = 1;
    cb->block_used = 0;
}

#define VW_BLOCK (64u << 10)
void* vw_cmd_alloc(vw_cmdbuf* cb, size_t bytes)
{
    bytes = ALIGN(bytes, 16);
    if (bytes > VW_BLOCK / 2) {
        /* big payloads get their own block (kept after the current one) */
        if (cb->block_count + 1 > cb->block_cap) { cb->block_cap = cb->block_cap ? cb->block_cap * 2 : 8; cb->blocks = realloc(cb->blocks, cb->block_cap * sizeof *cb->blocks); }
        /* [demolition, 27 Nov 2026] never smaller than a block: when this is the command buffer's first big payload it
           lands in blocks[0] (the insert below), which vw_cmd_reset keeps and the next recording fills as a whole
           VW_BLOCK. A payload of 32..64 KB there (the records of 76 to 152 CPU components of examples/demolition's
           tower) was a block too small: later commands wrote past its end and the heap broke ("memory access out of
           bounds" in malloc a few frames on). */
        void* p = malloc(bytes < VW_BLOCK ? VW_BLOCK : bytes);
        if (!cb->block_count) { cb->blocks[cb->block_count++] = malloc(VW_BLOCK); cb->block_used = 0; }
        /* insert before the current block so it stays current */
        cb->blocks[cb->block_count] = cb->blocks[cb->block_count - 1];
        cb->blocks[cb->block_count - 1] = p;
        cb->block_count++;
        return p;
    }
    if (!cb->block_count || cb->block_used + bytes > VW_BLOCK) {
        if (cb->block_count + 1 > cb->block_cap) { cb->block_cap = cb->block_cap ? cb->block_cap * 2 : 8; cb->blocks = realloc(cb->blocks, cb->block_cap * sizeof *cb->blocks); }
        cb->blocks[cb->block_count++] = malloc(VW_BLOCK);
        cb->block_used = 0;
    }
    void* p = cb->blocks[cb->block_count - 1] + cb->block_used;
    cb->block_used += bytes;
    return p;
}

vw_cmd* vw_cmd_push(vw_cmdbuf* cb, vw_cmd_kind kind)
{
    if (cb->count + 1 > cb->cap) { cb->cap = cb->cap ? cb->cap * 2 : 256; cb->cmds = realloc(cb->cmds, cb->cap * sizeof *cb->cmds); }
    vw_cmd* c = &cb->cmds[cb->count++];
    memset(c, 0, sizeof *c);
    c->kind = kind;
    return c;
}

#define CB(c) ((vw_cmdbuf*)(c))
static uint32_t bp(VkPipelineBindPoint b) { return b == VK_PIPELINE_BIND_POINT_COMPUTE ? 1 : 0; }

void VKAPI_CALL vw_CmdBindPipeline(VkCommandBuffer c, VkPipelineBindPoint b, VkPipeline p)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_BIND_PIPELINE);
    x->bind_point = bp(b);
    x->u.pipeline = VW_P(vw_pipeline, p);
}

void VKAPI_CALL vw_CmdPushDescriptorSetKHR(VkCommandBuffer c, VkPipelineBindPoint b, VkPipelineLayout l, uint32_t set, uint32_t n, const VkWriteDescriptorSet* w)
{
    (void)l;
    uint32_t total = 0;
    for (uint32_t i = 0; i < n; i++) total += w[i].descriptorCount;
    vw_cmd* x = vw_cmd_push(CB(c), VC_PUSH_DESC);
    x->bind_point = bp(b);
    x->u.pd.set = set;
    x->u.pd.count = total;
    x->u.pd.d = vw_cmd_alloc(CB(c), total * sizeof(vw_desc));
    x->u.pd.binding = vw_cmd_alloc(CB(c), total * sizeof(uint32_t));
    x->u.pd.element = vw_cmd_alloc(CB(c), total * sizeof(uint32_t));
    uint32_t k = 0;
    for (uint32_t i = 0; i < n; i++) {
        for (uint32_t e = 0; e < w[i].descriptorCount; e++, k++) {
            vw_desc* d = &x->u.pd.d[k];
            memset(d, 0, sizeof *d);
            d->type = w[i].descriptorType;
            if (d->type == VK_DESCRIPTOR_TYPE_STORAGE_BUFFER || d->type == VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER) {
                d->buf = VW_P(vw_buffer, w[i].pBufferInfo[e].buffer);
                d->off = w[i].pBufferInfo[e].offset;
                d->range = w[i].pBufferInfo[e].range;
            } else {
                d->view = VW_P(vw_view, w[i].pImageInfo[e].imageView);
                d->smp = VW_P(vw_sampler, w[i].pImageInfo[e].sampler);
            }
            x->u.pd.binding[k] = w[i].dstBinding;
            x->u.pd.element[k] = w[i].dstArrayElement + e;
        }
    }
}

void VKAPI_CALL vw_CmdPushConstants(VkCommandBuffer c, VkPipelineLayout l, VkShaderStageFlags s, uint32_t off, uint32_t size, const void* data)
{
    (void)l; (void)s;
    vw_cmd* x = vw_cmd_push(CB(c), VC_PUSH_CONST);
    x->u.pc.offset = off;
    x->u.pc.size = size;
    x->u.pc.data = vw_cmd_alloc(CB(c), size);
    memcpy(x->u.pc.data, data, size);
}

void VKAPI_CALL vw_CmdBindDescriptorSets(VkCommandBuffer c, VkPipelineBindPoint b, VkPipelineLayout l, uint32_t first, uint32_t n, const VkDescriptorSet* sets, uint32_t nd, const uint32_t* dyn)
{
    (void)l; (void)nd; (void)dyn;
    vw_cmd* x = vw_cmd_push(CB(c), VC_BIND_SETS);
    x->bind_point = bp(b);
    x->u.bs.first = first;
    x->u.bs.count = n < VW_MAX_SETS ? n : VW_MAX_SETS;
    for (uint32_t i = 0; i < x->u.bs.count; i++) x->u.bs.sets[i] = VW_P(vw_descset, sets[i]);
}

void VKAPI_CALL vw_CmdDispatch(VkCommandBuffer c, uint32_t gx, uint32_t gy, uint32_t gz)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_DISPATCH);
    x->u.dispatch.x = gx; x->u.dispatch.y = gy; x->u.dispatch.z = gz;
}
void VKAPI_CALL vw_CmdDispatchIndirect(VkCommandBuffer c, VkBuffer b, VkDeviceSize off)
{
    vw_cmdbuf* cb = CB(c);
    vw_cmd* x = vw_cmd_push(cb, VC_DISPATCH_INDIRECT);
    x->u.ind.buf = VW_P(vw_buffer, b); x->u.ind.off = off;
    memcpy(x->u.ind.bound, cb->bound, sizeof cb->bound);
    memset(cb->bound, 0, sizeof cb->bound);
}

/* The runtime (web build) may promise that the next indirect dispatch asks for at most gx x gy x gz workgroups: it then
   runs as a direct dispatch of that size whose workgroups past the real counts return at once (spvweb TABLE_IND_WORD).
   Browsers validate every indirect dispatch (~40 us of Chrome's GPU process each, against ~4 us for a direct one). */
void vkweb_dispatch_bound(VkCommandBuffer c, uint32_t gx, uint32_t gy, uint32_t gz)
{
    vw_cmdbuf* cb = CB(c);
    cb->bound[0] = gx; cb->bound[1] = gy; cb->bound[2] = gz;
}

void VKAPI_CALL vw_CmdBeginRendering(VkCommandBuffer c, const VkRenderingInfo* ri)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_BEGIN_RENDERING);
    vw_rendering* r = vw_cmd_alloc(CB(c), sizeof *r);
    memset(r, 0, sizeof *r);
    r->color_count = ri->colorAttachmentCount < 8 ? ri->colorAttachmentCount : 8;
    for (uint32_t i = 0; i < r->color_count; i++) {
        const VkRenderingAttachmentInfo* a = &ri->pColorAttachments[i];
        r->color[i].view = VW_P(vw_view, a->imageView);
        r->color[i].load = a->loadOp;
        r->color[i].store = a->storeOp;
        r->color[i].clear = a->clearValue.color;
    }
    if (ri->pDepthAttachment && ri->pDepthAttachment->imageView) {
        r->depth = VW_P(vw_view, ri->pDepthAttachment->imageView);
        r->dload = ri->pDepthAttachment->loadOp;
        r->dstore = ri->pDepthAttachment->storeOp;
        r->dclear = ri->pDepthAttachment->clearValue.depthStencil.depth;
    }
    x->u.rendering = r;
}
void VKAPI_CALL vw_CmdEndRendering(VkCommandBuffer c) { vw_cmd_push(CB(c), VC_END_RENDERING); }

void VKAPI_CALL vw_CmdSetViewport(VkCommandBuffer c, uint32_t first, uint32_t n, const VkViewport* v)
{
    (void)first; (void)n;
    vw_cmd* x = vw_cmd_push(CB(c), VC_VIEWPORT);
    x->u.vp.x = v->x; x->u.vp.y = v->y; x->u.vp.w = v->width; x->u.vp.h = v->height; x->u.vp.mind = v->minDepth; x->u.vp.maxd = v->maxDepth;
}
void VKAPI_CALL vw_CmdSetScissor(VkCommandBuffer c, uint32_t first, uint32_t n, const VkRect2D* r)
{
    (void)first; (void)n;
    vw_cmd* x = vw_cmd_push(CB(c), VC_SCISSOR);
    x->u.sc.x = r->offset.x; x->u.sc.y = r->offset.y; x->u.sc.w = r->extent.width; x->u.sc.h = r->extent.height;
}
void VKAPI_CALL vw_CmdDraw(VkCommandBuffer c, uint32_t vc, uint32_t ic, uint32_t fv, uint32_t fi)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_DRAW);
    x->u.draw.vcount = vc; x->u.draw.icount = ic; x->u.draw.first = fv; x->u.draw.first_inst = fi;
}
void VKAPI_CALL vw_CmdDrawIndexed(VkCommandBuffer c, uint32_t n, uint32_t ic, uint32_t first, int32_t vo, uint32_t fi)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_DRAW_INDEXED);
    x->u.draw.vcount = n; x->u.draw.icount = ic; x->u.draw.first = first; x->u.draw.vofs = vo; x->u.draw.first_inst = fi;
}
void VKAPI_CALL vw_CmdDrawIndirect(VkCommandBuffer c, VkBuffer b, VkDeviceSize off, uint32_t n, uint32_t stride)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_DRAW_INDIRECT);
    x->u.ind.buf = VW_P(vw_buffer, b); x->u.ind.off = off; x->u.ind.count = n; x->u.ind.stride = stride ? stride : 16;
}
void VKAPI_CALL vw_CmdDrawIndexedIndirect(VkCommandBuffer c, VkBuffer b, VkDeviceSize off, uint32_t n, uint32_t stride)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_DRAW_INDEXED_INDIRECT);
    x->u.ind.buf = VW_P(vw_buffer, b); x->u.ind.off = off; x->u.ind.count = n; x->u.ind.stride = stride ? stride : 20;
}
void VKAPI_CALL vw_CmdDrawIndexedIndirectCount(VkCommandBuffer c, VkBuffer b, VkDeviceSize off, VkBuffer cb, VkDeviceSize coff, uint32_t max, uint32_t stride)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_DRAW_INDEXED_INDIRECT_COUNT);
    x->u.ind.buf = VW_P(vw_buffer, b); x->u.ind.off = off; x->u.ind.count = max; x->u.ind.stride = stride ? stride : 20;
    x->u.ind.cbuf = VW_P(vw_buffer, cb); x->u.ind.coff = coff;
}
void VKAPI_CALL vw_CmdBindIndexBuffer(VkCommandBuffer c, VkBuffer b, VkDeviceSize off, VkIndexType t)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_BIND_INDEX);
    x->u.index.buf = VW_P(vw_buffer, b); x->u.index.off = off; x->u.index.type = t;
}
void VKAPI_CALL vw_CmdCopyBuffer(VkCommandBuffer c, VkBuffer s, VkBuffer d, uint32_t n, const VkBufferCopy* r)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_COPY_BUFFER);
    x->u.cb.src = VW_P(vw_buffer, s); x->u.cb.dst = VW_P(vw_buffer, d); x->u.cb.n = n;
    x->u.cb.r = vw_cmd_alloc(CB(c), n * sizeof *r);
    memcpy(x->u.cb.r, r, n * sizeof *r);
}
void VKAPI_CALL vw_CmdCopyBufferToImage(VkCommandBuffer c, VkBuffer b, VkImage i, VkImageLayout l, uint32_t n, const VkBufferImageCopy* r)
{
    (void)l;
    vw_cmd* x = vw_cmd_push(CB(c), VC_COPY_BUF_TO_IMG);
    x->u.bi.buf = VW_P(vw_buffer, b); x->u.bi.img = VW_P(vw_image, i); x->u.bi.n = n;
    x->u.bi.r = vw_cmd_alloc(CB(c), n * sizeof *r);
    memcpy(x->u.bi.r, r, n * sizeof *r);
}
void VKAPI_CALL vw_CmdCopyImageToBuffer(VkCommandBuffer c, VkImage i, VkImageLayout l, VkBuffer b, uint32_t n, const VkBufferImageCopy* r)
{
    (void)l;
    vw_cmd* x = vw_cmd_push(CB(c), VC_COPY_IMG_TO_BUF);
    x->u.bi.buf = VW_P(vw_buffer, b); x->u.bi.img = VW_P(vw_image, i); x->u.bi.n = n;
    x->u.bi.r = vw_cmd_alloc(CB(c), n * sizeof *r);
    memcpy(x->u.bi.r, r, n * sizeof *r);
}
void VKAPI_CALL vw_CmdCopyImage(VkCommandBuffer c, VkImage s, VkImageLayout sl, VkImage d, VkImageLayout dl, uint32_t n, const VkImageCopy* r)
{
    (void)sl; (void)dl;
    vw_cmd* x = vw_cmd_push(CB(c), VC_COPY_IMAGE);
    x->u.ci.src = VW_P(vw_image, s); x->u.ci.dst = VW_P(vw_image, d); x->u.ci.n = n;
    x->u.ci.r = vw_cmd_alloc(CB(c), n * sizeof *r);
    memcpy(x->u.ci.r, r, n * sizeof *r);
}
void VKAPI_CALL vw_CmdBlitImage(VkCommandBuffer c, VkImage s, VkImageLayout sl, VkImage d, VkImageLayout dl, uint32_t n, const VkImageBlit* r, VkFilter f)
{
    (void)sl; (void)dl;
    vw_cmd* x = vw_cmd_push(CB(c), VC_BLIT);
    x->u.blit.src = VW_P(vw_image, s); x->u.blit.dst = VW_P(vw_image, d); x->u.blit.n = n; x->u.blit.filter = f;
    x->u.blit.r = vw_cmd_alloc(CB(c), n * sizeof *r);
    memcpy(x->u.blit.r, r, n * sizeof *r);
}
void VKAPI_CALL vw_CmdBlitImage2(VkCommandBuffer c, const VkBlitImageInfo2* bi)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_BLIT);
    x->u.blit.src = VW_P(vw_image, bi->srcImage); x->u.blit.dst = VW_P(vw_image, bi->dstImage); x->u.blit.n = bi->regionCount;
    x->u.blit.filter = bi->filter;
    x->u.blit.r = vw_cmd_alloc(CB(c), bi->regionCount * sizeof(VkImageBlit));
    for (uint32_t i = 0; i < bi->regionCount; i++) {
        x->u.blit.r[i].srcSubresource = bi->pRegions[i].srcSubresource;
        x->u.blit.r[i].dstSubresource = bi->pRegions[i].dstSubresource;
        memcpy(x->u.blit.r[i].srcOffsets, bi->pRegions[i].srcOffsets, sizeof x->u.blit.r[i].srcOffsets);
        memcpy(x->u.blit.r[i].dstOffsets, bi->pRegions[i].dstOffsets, sizeof x->u.blit.r[i].dstOffsets);
    }
}
void VKAPI_CALL vw_CmdClearColorImage(VkCommandBuffer c, VkImage i, VkImageLayout l, const VkClearColorValue* col, uint32_t n, const VkImageSubresourceRange* r)
{
    (void)l;
    vw_cmd* x = vw_cmd_push(CB(c), VC_CLEAR_COLOR);
    x->u.clear.img = VW_P(vw_image, i); x->u.clear.color = *col; x->u.clear.n = n;
    x->u.clear.r = vw_cmd_alloc(CB(c), n * sizeof *r);
    memcpy(x->u.clear.r, r, n * sizeof *r);
}
/* a depth clear is the colour clear's command with the depth in its first float (do_clear looks at the image's format) */
void VKAPI_CALL vw_CmdClearDepthStencilImage(VkCommandBuffer c, VkImage i, VkImageLayout l, const VkClearDepthStencilValue* ds, uint32_t n, const VkImageSubresourceRange* r)
{
    VkClearColorValue col;
    memset(&col, 0, sizeof col);
    col.float32[0] = ds->depth;
    vw_CmdClearColorImage(c, i, l, &col, n, r);
}
void VKAPI_CALL vw_CmdBeginQuery(VkCommandBuffer c, VkQueryPool pool, uint32_t query, VkQueryControlFlags flags) { (void)c; (void)pool; (void)query; (void)flags; }
void VKAPI_CALL vw_CmdEndQuery(VkCommandBuffer c, VkQueryPool pool, uint32_t query) { (void)c; (void)pool; (void)query; }
/* The runtime (web build): the commands so far write readback memory through a buffer address (a shader storing to
   it), which vkweb can't see; the range is copied back after the submission like the ones commands write. */
void vkweb_cmd_wrote(VkCommandBuffer c, VkBuffer b, VkDeviceSize off, VkDeviceSize size)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_NOTE_WRITE);
    x->u.fill.buf = VW_P(vw_buffer, b); x->u.fill.off = off; x->u.fill.size = size;
}

void VKAPI_CALL vw_CmdFillBuffer(VkCommandBuffer c, VkBuffer b, VkDeviceSize off, VkDeviceSize size, uint32_t v)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_FILL);
    vw_buffer* buf = VW_P(vw_buffer, b);
    if (size == VK_WHOLE_SIZE) size = (buf->size - off) & ~(VkDeviceSize)3;
    x->u.fill.buf = buf; x->u.fill.off = off; x->u.fill.size = size; x->u.fill.value = v;
}
void VKAPI_CALL vw_CmdUpdateBuffer(VkCommandBuffer c, VkBuffer b, VkDeviceSize off, VkDeviceSize size, const void* data)
{
    vw_cmd* x = vw_cmd_push(CB(c), VC_UPDATE);
    x->u.fill.buf = VW_P(vw_buffer, b); x->u.fill.off = off; x->u.fill.size = size;
    x->u.fill.data = vw_cmd_alloc(CB(c), (size_t)size);
    memcpy(x->u.fill.data, data, (size_t)size);
}
void VKAPI_CALL vw_CmdPipelineBarrier2(VkCommandBuffer c, const VkDependencyInfo* d) { (void)c; (void)d; }
void VKAPI_CALL vw_CmdPipelineBarrier(VkCommandBuffer c, VkPipelineStageFlags a, VkPipelineStageFlags b, VkDependencyFlags f, uint32_t n1, const VkMemoryBarrier* m, uint32_t n2, const VkBufferMemoryBarrier* bm, uint32_t n3, const VkImageMemoryBarrier* im)
{ (void)c; (void)a; (void)b; (void)f; (void)n1; (void)m; (void)n2; (void)bm; (void)n3; (void)im; }
void VKAPI_CALL vw_CmdWriteTimestamp2(VkCommandBuffer c, VkPipelineStageFlags2 s, VkQueryPool q, uint32_t i) { (void)c; (void)s; (void)q; (void)i; }
void VKAPI_CALL vw_CmdResetQueryPool(VkCommandBuffer c, VkQueryPool q, uint32_t f, uint32_t n) { (void)c; (void)q; (void)f; (void)n; }

/* ------------------------------------------------------------------ internal pipelines (blit, fill, indirect count) */
static WGPUShaderModule wgsl_module(const char* code)
{
    WGPUShaderSourceWGSL src = WGPU_SHADER_SOURCE_WGSL_INIT;
    src.code = (WGPUStringView){ code, strlen(code) };
    WGPUShaderModuleDescriptor md = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
    md.nextInChain = &src.chain;
    return wgpuDeviceCreateShaderModule(g_vw.device, &md);
}

static const char* BLIT_WGSL =
    "struct P { s0: vec2f, s1: vec2f, lod: f32, layer: f32, pad: vec2f };\n"
    "@group(0) @binding(0) var t: texture_2d<f32>;\n"
    "@group(0) @binding(1) var s: sampler;\n"
    "@group(0) @binding(2) var<uniform> p: P;\n"
    "struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f };\n"
    "@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {\n"
    "  let q = vec2f(f32((i << 1u) & 2u), f32(i & 2u));\n"
    "  var o: VO; o.pos = vec4f(q.x * 2.0 - 1.0, 1.0 - q.y * 2.0, 0.0, 1.0); o.uv = q; return o;\n"
    "}\n"
    "@fragment fn fs(v: VO) -> @location(0) vec4f { return textureSampleLevel(t, s, mix(p.s0, p.s1, v.uv), 0.0); }\n";

static const char* FILL_WGSL =
    "struct P { off: u32, count: u32, value: u32, pad: u32 };\n"
    "@group(0) @binding(0) var<storage, read_write> h: array<u32>;\n"
    "@group(0) @binding(1) var<uniform> p: P;\n"
    "@compute @workgroup_size(256) fn main(@builtin(global_invocation_id) g: vec3u) {\n"
    "  let i = g.x + g.y * 65535u * 256u; if (i < p.count) { h[p.off + i] = p.value; } }\n";

static const char* COUNT_WGSL =
    "struct P { args: u32, count: u32, max: u32, stride: u32 };\n"
    "@group(0) @binding(0) var<storage, read_write> s: array<u32>;\n"
    "@group(0) @binding(1) var<uniform> p: P;\n"
    "@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u) {\n"
    "  if (g.x < p.max && g.x >= s[p.count]) { s[p.args + g.x * p.stride + 1u] = 0u; } }\n";

/* an indirect dispatch's arguments, heap -> scratch, as a dispatch of its own in the current compute pass: a copy
   would end the pass and move the whole heap out of the storage state and back for every indirect dispatch (D3D12
   drains the GPU on each such transition). Each dispatch is its own usage scope, so the next one can read the
   scratch words as its indirect buffer while it writes the heap. */
static const char* ARGS_WGSL =
    "struct P { src: u32, dst: u32, n: u32, pad: u32 };\n"
    "@group(0) @binding(0) var<storage, read> h: array<u32>;\n"
    "@group(0) @binding(1) var<storage, read_write> s: array<u32>;\n"
    "@group(0) @binding(2) var<uniform> p: P;\n"
    "@compute @workgroup_size(4) fn main(@builtin(local_invocation_index) i: u32) { if (i < p.n) { s[p.dst + i] = h[p.src + i]; } }\n";

/* an emulated indirect dispatch's counts: from the heap into words 125..127 of its table slot (125 holds the source).
   Word 124 is 1, or 2 + k for an argument slot vkweb tracks: the x count then raises high-water mark k (see ind_bound). */
static const char* IND_WGSL =
    "@group(0) @binding(0) var<storage, read> h: array<u32>;\n"
    "@group(0) @binding(1) var<storage, read_write> t: array<u32, 128>;\n"
    "@group(0) @binding(2) var<storage, read_write> m: array<atomic<u32>, 256>;\n"
    "@compute @workgroup_size(1) fn main() { let s = t[125]; let x = h[s]; t[125] = x; t[126] = h[s + 1u]; t[127] = h[s + 2u];\n"
    "  let k = t[124]; if (k >= 2u) { atomicMax(&m[(k - 2u) & 255u], x); } }\n";

/* ?gpuslow=k (Module.sgpuGpuSlow): one invocation spinning p.iters dependent steps; it reads the heap, so it is ordered
   with the passes around it (a simulated slower GPU: see gt_spin) */
static const char* SPIN_WGSL =
    "struct P { iters: u32, a: u32, b: u32, c: u32 };\n"
    "@group(0) @binding(0) var<storage, read_write> sink: array<u32>;\n"
    "@group(0) @binding(1) var<storage, read> h: array<u32>;\n"
    "@group(0) @binding(2) var<uniform> p: P;\n"
    "@compute @workgroup_size(1) fn main() {\n"
    "  var x = bitcast<f32>((h[0] & 0x007fffffu) | 0x3f800000u);\n"
    "  for (var i = 0u; i < p.iters; i++) { x = fma(x, 0.99999994, 1e-7); x = sqrt(x * x + 1e-9); }\n"
    "  if (x == 12345.0) { sink[0] = 1u; } }\n";

static WGPUShaderModule g_blit_mod;

void vw_internal_pipelines(void)
{
    g_blit_mod = wgsl_module(BLIT_WGSL);
    WGPUSamplerDescriptor sd = WGPU_SAMPLER_DESCRIPTOR_INIT;
    g_vw.blit_nearest = wgpuDeviceCreateSampler(g_vw.device, &sd);
    sd.magFilter = sd.minFilter = WGPUFilterMode_Linear;
    g_vw.blit_linear = wgpuDeviceCreateSampler(g_vw.device, &sd);
    for (int k = 0; k < 2; k++) {
        WGPUBindGroupLayoutEntry e[2] = { WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT, WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT };
        e[0].binding = 0; e[0].visibility = WGPUShaderStage_Compute; e[0].buffer.type = WGPUBufferBindingType_Storage;
        e[1].binding = 1; e[1].visibility = WGPUShaderStage_Compute; e[1].buffer.type = WGPUBufferBindingType_Uniform;
        WGPUBindGroupLayoutDescriptor ld = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
        ld.entryCount = 2; ld.entries = e;
        WGPUBindGroupLayout bgl = wgpuDeviceCreateBindGroupLayout(g_vw.device, &ld);
        WGPUPipelineLayoutDescriptor pd = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
        pd.bindGroupLayoutCount = 1; pd.bindGroupLayouts = &bgl;
        WGPUPipelineLayout pl = wgpuDeviceCreatePipelineLayout(g_vw.device, &pd);
        WGPUComputePipelineDescriptor cd = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
        cd.layout = pl;
        cd.compute.module = wgsl_module(k == 0 ? FILL_WGSL : COUNT_WGSL);
        cd.compute.entryPoint = (WGPUStringView){ "main", 4 };
        WGPUComputePipeline p = wgpuDeviceCreateComputePipeline(g_vw.device, &cd);
        wgpuShaderModuleRelease(cd.compute.module);
        wgpuPipelineLayoutRelease(pl);
        if (k == 0) { g_vw.fill_pipe = p; g_vw.fill_bgl = bgl; } else { g_vw.count_pipe = p; g_vw.count_bgl = bgl; }
    }
    {
        WGPUBindGroupLayoutEntry e[3] = { WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT, WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT, WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT };
        e[0].binding = 0; e[0].visibility = WGPUShaderStage_Compute; e[0].buffer.type = WGPUBufferBindingType_ReadOnlyStorage;
        e[1].binding = 1; e[1].visibility = WGPUShaderStage_Compute; e[1].buffer.type = WGPUBufferBindingType_Storage;
        e[2].binding = 2; e[2].visibility = WGPUShaderStage_Compute; e[2].buffer.type = WGPUBufferBindingType_Uniform;
        e[2].buffer.hasDynamicOffset = true; e[2].buffer.minBindingSize = 16;
        WGPUBindGroupLayoutDescriptor ld = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
        ld.entryCount = 3; ld.entries = e;
        g_vw.args_bgl = wgpuDeviceCreateBindGroupLayout(g_vw.device, &ld);
        WGPUPipelineLayoutDescriptor pd = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
        pd.bindGroupLayoutCount = 1; pd.bindGroupLayouts = &g_vw.args_bgl;
        WGPUPipelineLayout pl = wgpuDeviceCreatePipelineLayout(g_vw.device, &pd);
        WGPUComputePipelineDescriptor cd = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
        cd.layout = pl;
        cd.compute.module = wgsl_module(ARGS_WGSL);
        cd.compute.entryPoint = (WGPUStringView){ "main", 4 };
        g_vw.args_pipe = wgpuDeviceCreateComputePipeline(g_vw.device, &cd);
        wgpuShaderModuleRelease(cd.compute.module);
        wgpuPipelineLayoutRelease(pl);
    }
    {
        WGPUBindGroupLayoutEntry e[3] = { WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT, WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT, WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT };
        e[0].binding = 0; e[0].visibility = WGPUShaderStage_Compute; e[0].buffer.type = WGPUBufferBindingType_ReadOnlyStorage;
        e[1].binding = 1; e[1].visibility = WGPUShaderStage_Compute; e[1].buffer.type = WGPUBufferBindingType_Storage;
        e[1].buffer.hasDynamicOffset = true; e[1].buffer.minBindingSize = VW_TABLE_BYTES;
        e[2].binding = 2; e[2].visibility = WGPUShaderStage_Compute; e[2].buffer.type = WGPUBufferBindingType_Storage;
        WGPUBindGroupLayoutDescriptor ld = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
        ld.entryCount = 3; ld.entries = e;
        g_vw.ind_bgl = wgpuDeviceCreateBindGroupLayout(g_vw.device, &ld);
        WGPUPipelineLayoutDescriptor pd = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
        pd.bindGroupLayoutCount = 1; pd.bindGroupLayouts = &g_vw.ind_bgl;
        WGPUPipelineLayout pl = wgpuDeviceCreatePipelineLayout(g_vw.device, &pd);
        WGPUComputePipelineDescriptor cd = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
        cd.layout = pl;
        cd.compute.module = wgsl_module(IND_WGSL);
        cd.compute.entryPoint = (WGPUStringView){ "main", 4 };
        g_vw.ind_pipe = wgpuDeviceCreateComputePipeline(g_vw.device, &cd);
        wgpuShaderModuleRelease(cd.compute.module);
        wgpuPipelineLayoutRelease(pl);
    }
    {
        WGPUBindGroupLayoutEntry e[3] = { WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT, WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT, WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT };
        e[0].binding = 0; e[0].visibility = WGPUShaderStage_Compute; e[0].buffer.type = WGPUBufferBindingType_Storage;
        e[1].binding = 1; e[1].visibility = WGPUShaderStage_Compute; e[1].buffer.type = WGPUBufferBindingType_ReadOnlyStorage;
        e[2].binding = 2; e[2].visibility = WGPUShaderStage_Compute; e[2].buffer.type = WGPUBufferBindingType_Uniform;
        e[2].buffer.hasDynamicOffset = true; e[2].buffer.minBindingSize = 16;
        WGPUBindGroupLayoutDescriptor ld = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
        ld.entryCount = 3; ld.entries = e;
        g_vw.spin_bgl = wgpuDeviceCreateBindGroupLayout(g_vw.device, &ld);
        WGPUPipelineLayoutDescriptor pd = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
        pd.bindGroupLayoutCount = 1; pd.bindGroupLayouts = &g_vw.spin_bgl;
        WGPUPipelineLayout pl = wgpuDeviceCreatePipelineLayout(g_vw.device, &pd);
        WGPUComputePipelineDescriptor cd = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
        cd.layout = pl;
        cd.compute.module = wgsl_module(SPIN_WGSL);
        cd.compute.entryPoint = (WGPUStringView){ "main", 4 };
        g_vw.spin_pipe = wgpuDeviceCreateComputePipeline(g_vw.device, &cd);
        wgpuShaderModuleRelease(cd.compute.module);
        wgpuPipelineLayoutRelease(pl);
    }
}

WGPURenderPipeline vw_blit_pipeline(WGPUTextureFormat fmt, WGPUBindGroupLayout* bgl)
{
    for (uint32_t i = 0; i < g_vw.blit_count; i++)
        if (g_vw.blit[i].fmt == fmt) { *bgl = g_vw.blit[i].bgl; return g_vw.blit[i].p; }
    if (g_vw.blit_count >= 16) return NULL;
    WGPUBindGroupLayoutEntry e[3] = { WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT, WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT, WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT };
    e[0].binding = 0; e[0].visibility = WGPUShaderStage_Fragment; e[0].texture.sampleType = WGPUTextureSampleType_Float; e[0].texture.viewDimension = WGPUTextureViewDimension_2D;
    e[1].binding = 1; e[1].visibility = WGPUShaderStage_Fragment; e[1].sampler.type = WGPUSamplerBindingType_Filtering;
    e[2].binding = 2; e[2].visibility = WGPUShaderStage_Fragment; e[2].buffer.type = WGPUBufferBindingType_Uniform;
    WGPUBindGroupLayoutDescriptor ld = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
    ld.entryCount = 3; ld.entries = e;
    WGPUBindGroupLayout l = wgpuDeviceCreateBindGroupLayout(g_vw.device, &ld);
    WGPUPipelineLayoutDescriptor pd = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
    pd.bindGroupLayoutCount = 1; pd.bindGroupLayouts = &l;
    WGPUPipelineLayout pl = wgpuDeviceCreatePipelineLayout(g_vw.device, &pd);
    WGPUColorTargetState ct = WGPU_COLOR_TARGET_STATE_INIT;
    ct.format = fmt;
    WGPUFragmentState fs = WGPU_FRAGMENT_STATE_INIT;
    fs.module = g_blit_mod; fs.entryPoint = (WGPUStringView){ "fs", 2 }; fs.targetCount = 1; fs.targets = &ct;
    WGPURenderPipelineDescriptor rd = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    rd.layout = pl;
    rd.vertex.module = g_blit_mod; rd.vertex.entryPoint = (WGPUStringView){ "vs", 2 };
    rd.fragment = &fs;
    WGPURenderPipeline p = wgpuDeviceCreateRenderPipeline(g_vw.device, &rd);
    wgpuPipelineLayoutRelease(pl);
    g_vw.blit[g_vw.blit_count].fmt = fmt;
    g_vw.blit[g_vw.blit_count].p = p;
    g_vw.blit[g_vw.blit_count].bgl = l;
    g_vw.blit_count++;
    *bgl = l;
    return p;
}

/* ------------------------------------------------------------------ host memory tracking */
typedef struct range_list { struct { vw_memory* m; uint64_t off, size; } *r; uint32_t n, cap; } range_list;
static void range_add(range_list* l, vw_memory* m, uint64_t off, uint64_t size)
{
    if (!m || !size) return;
    if (l->n + 1 > l->cap) { l->cap = l->cap ? l->cap * 2 : 64; l->r = realloc(l->r, l->cap * sizeof *l->r); }
    l->r[l->n].m = m; l->r[l->n].off = off; l->r[l->n].size = size; l->n++;
}

/* ------------------------------------------------------------------ GPU profile (Module.sgpuProfile = true) */
#define PROF_MAX 1024
static WGPUQuerySet g_prof_qs;
static WGPUBuffer g_prof_resolve;
static vw_memory g_prof_mem;
static struct { double ns; uint32_t n; } g_prof[8192];
static double g_prof_frame_ns;
static uint32_t g_prof_submits;
EM_JS(int, vw_js_profile_on, (void), { return Module.sgpuProfile ? 1 : 0; });
static bool g_prof_checked, g_prof_on;

static bool prof_enabled(void)
{
    if (!g_prof_checked) {
        g_prof_checked = true;
        g_prof_on = vw_js_profile_on() && wgpuDeviceHasFeature(g_vw.device, WGPUFeatureName_TimestampQuery);
        if (g_prof_on) {
            WGPUQuerySetDescriptor qd = WGPU_QUERY_SET_DESCRIPTOR_INIT;
            qd.type = WGPUQueryType_Timestamp;
            qd.count = PROF_MAX * 2;
            g_prof_qs = wgpuDeviceCreateQuerySet(g_vw.device, &qd);
            WGPUBufferDescriptor bd = WGPU_BUFFER_DESCRIPTOR_INIT;
            bd.size = PROF_MAX * 16;
            bd.usage = WGPUBufferUsage_QueryResolve | WGPUBufferUsage_CopySrc;
            g_prof_resolve = wgpuDeviceCreateBuffer(g_vw.device, &bd);
            g_prof_mem.size = PROF_MAX * 16;
            g_prof_mem.type = VW_MEM_READBACK;
            g_prof_mem.shadow = calloc(1, PROF_MAX * 16);
        }
    }
    return g_prof_on;
}

EM_JS(void, vw_js_profile_line, (const char* s), { (Module.sgpuProfileLines ||= []).push(UTF8ToString(s)); });
/* the top pipelines by GPU time so far (into Module.sgpuProfileLines), then reset */
EMSCRIPTEN_KEEPALIVE void sgw_profile_report(void)
{
    char line[256];
    snprintf(line, sizeof line, "GPU profile: %u submits, %.2f ms total", g_prof_submits, g_prof_frame_ns / 1e6);
    vw_js_profile_line(line);
    for (int k = 0; k < 20; k++) {
        int best = -1;
        for (int i = 0; i < 8192; i++) if (g_prof[i].n && (best < 0 || g_prof[i].ns > g_prof[best].ns)) best = i;
        if (best < 0) break;
        snprintf(line, sizeof line, "  pipeline %d: %.2f ms over %u passes (%.3f ms each) %s", best, g_prof[best].ns / 1e6, g_prof[best].n, g_prof[best].ns / 1e6 / g_prof[best].n,
                 g_vw_pipes[best] ? g_vw_pipes[best]->tag : "");
        vw_js_profile_line(line);
        g_prof[best].n = 0;
    }
    memset(g_prof, 0, sizeof g_prof);
    g_prof_frame_ns = 0;
    g_prof_submits = 0;
}

/* ------------------------------------------------------------------ replay state */
typedef struct replay {
    WGPUCommandEncoder enc;
    WGPUComputePassEncoder cpass;
    WGPURenderPassEncoder rpass;
    /* bound state per bind point (0 graphics, 1 compute) */
    vw_pipeline* pipe[2];
    uint8_t      push[VW_TABLE_PUSH_BYTES];
    const vw_desc* pdesc[2][VW_MAX_SETS][VW_MAX_BINDINGS];       /* pushed (element 0 .. ) */
    vw_desc      pstore[2][VW_MAX_SETS][VW_MAX_BINDINGS][4];     /* pushed copies (up to 4 elements) */
    vw_descset*  sets[2][VW_MAX_SETS];
    vw_buffer*   index_buf; VkDeviceSize index_off; VkIndexType index_type;
    /* the render pass's attachments (for viewport defaults) */
    uint32_t     rp_w, rp_h;
    bool         pass_rw;       /* this render pass writes the heap from fragment shaders: vertex reads the mirror */
    uint32_t     pass_label;    /* profile label: the first draw's pipeline */
    WGPURenderPipeline cur_rp; WGPUComputePipeline cur_cp;
    /* CPU arena written into the stream buffer before the submit */
    uint8_t*     arena; uint64_t arena_used, arena_cap;
    WGPUBuffer   stream;
    /* scratch buffer bump allocator (GPU only) */
    WGPUBuffer   scratch; uint64_t scratch_used, scratch_cap;
    /* readback regions: scratch -> map buffer at the end */
    struct { vw_memory* mem; uint64_t mem_off; uint64_t src_off; bool from_heap; uint32_t row_bytes, rows, pitch, dst_pitch; } *rb;
    uint32_t     rb_n, rb_cap;
    range_list   upload;
    /* pre-pass results for render passes: scratch offsets per command */
    uint64_t*    patch;        /* per command: scratch offset for index/indirect data (or UINT64_MAX) */
    uint64_t*    patch2;       /* per command: scratch offset of the count (indirect count) */
    uint64_t*    patch3;       /* per command: scratch offset of the index data (indexed indirect draws) */
    uint32_t     prof_n;       /* timestamp pairs used */
    uint32_t     prof_labels[PROF_MAX];
    bool         prof;
    WGPUBindGroup args_bg;     /* heap, scratch, stream (dynamic offset): ARGS_WGSL, made at first use per command buffer */
    WGPUBindGroup ind_bg;      /* heap, stream (storage, dynamic offset): IND_WGSL */
    uint32_t ind_src;          /* table_slot: an emulated indirect dispatch's arguments (heap word index + 1, 0 = none) */
    uint32_t disp[3];          /* table_slot: the workgroups of the dispatch being made (0: an indirect one) */
    bool     disp_direct;      /* table_slot: a direct dispatch: its counts go where an indirect one's do */
    uint32_t ind_track;        /* table_slot: its high-water mark (k + 1, 0 = untracked) */
    /* chunks: a long submission goes to the GPU in several (see "GPU time and long submissions") */
    uint32_t     chunk_units;  /* commands (dispatches, draws, copies) in the current chunk */
    uint32_t     split_units;  /* split after this many (0 = never) */
    int          gt_slot;      /* the current chunk's timer slot (-1 = not timed) */
    uint32_t     upload_sent;  /* r->upload ranges already written */
    uint64_t     arena_sent;   /* arena bytes already written */
    uint32_t     chunk_index;
} replay;

static uint64_t arena_put(replay* r, const void* data, uint64_t bytes, uint64_t align)
{
    uint64_t off = ALIGN(r->arena_used, align);
    if (off + bytes > r->arena_cap) {
        while (off + bytes > r->arena_cap) r->arena_cap = r->arena_cap ? r->arena_cap * 2 : 1u << 20;
        r->arena = realloc(r->arena, (size_t)r->arena_cap);
    }
    if (data) memcpy(r->arena + off, data, (size_t)bytes);
    else memset(r->arena + off, 0, (size_t)bytes);
    r->arena_used = off + bytes;
    return off;
}

static uint64_t scratch_take(replay* r, uint64_t bytes)
{
    uint64_t off = ALIGN(r->scratch_used, 256);
    r->scratch_used = off + ALIGN(bytes, 4);
    if (r->scratch_used > r->scratch_cap) {
        if (!(g_vw.warned & 1)) { vw_log("scratch overflow (%llu > %llu)", (unsigned long long)r->scratch_used, (unsigned long long)r->scratch_cap); g_vw.warned |= 1; }
        return 0;
    }
    return off;
}

static void end_passes(replay* r)
{
    if (r->cpass) { wgpuComputePassEncoderEnd(r->cpass); wgpuComputePassEncoderRelease(r->cpass); r->cpass = NULL; r->cur_cp = NULL; }
}

static WGPUPassTimestampWrites g_tsw;
static const WGPUPassTimestampWrites* prof_writes(replay* r, uint32_t label)
{
    if (!r->prof || r->prof_n >= PROF_MAX) return NULL;
    g_tsw.querySet = g_prof_qs;
    g_tsw.beginningOfPassWriteIndex = r->prof_n * 2;
    g_tsw.endOfPassWriteIndex = r->prof_n * 2 + 1;
    r->prof_labels[r->prof_n++] = label;
    return &g_tsw;
}

static void ensure_cpass_for(replay* r, uint32_t label)
{
    if (r->cpass) return;
    WGPUComputePassDescriptor d = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
    d.timestampWrites = prof_writes(r, label);
    r->cpass = wgpuCommandEncoderBeginComputePass(r->enc, &d);
    r->cur_cp = NULL;
}
static void ensure_cpass(replay* r) { ensure_cpass_for(r, 0); }

/* host-visible bookkeeping for a buffer range the GPU reads / writes */
static void note_read(replay* r, vw_buffer* b, uint64_t off, uint64_t size)
{
    if (!b || !b->mem || b->mem->type != VW_MEM_UPLOAD) return;
    if (size == VK_WHOLE_SIZE || off + size > b->size) size = b->size > off ? b->size - off : 0;
    range_add(&r->upload, b->mem, b->mem_off + off, size);
}
static void note_write(replay* r, vw_buffer* b, uint64_t off, uint64_t size)
{
    if (!b || !b->mem || b->mem->type != VW_MEM_READBACK) return;
    if (size == VK_WHOLE_SIZE || off + size > b->size) size = b->size > off ? b->size - off : 0;
    if (!size) return;
    if (r->rb_n + 1 > r->rb_cap) { r->rb_cap = r->rb_cap ? r->rb_cap * 2 : 32; r->rb = realloc(r->rb, r->rb_cap * sizeof *r->rb); }
    r->rb[r->rb_n].mem = b->mem;
    r->rb[r->rb_n].mem_off = b->mem_off + off;
    r->rb[r->rb_n].src_off = vw_buffer_heap(b) + off;
    r->rb[r->rb_n].from_heap = true;
    r->rb[r->rb_n].row_bytes = (uint32_t)size;
    r->rb[r->rb_n].rows = 1;
    r->rb[r->rb_n].pitch = (uint32_t)size;
    r->rb[r->rb_n].dst_pitch = (uint32_t)size;
    r->rb_n++;
}

/* ------------------------------------------------------------------ bind groups */
typedef struct bg_entry { uint64_t key[200]; uint32_t nkey; WGPUBindGroup bg; uint32_t gen; } bg_entry;
#define BG_CACHE 2048
static bg_entry* g_bg;

static uint64_t hash_key(const uint64_t* k, uint32_t n)
{
    uint64_t h = 1469598103934665603ull;
    for (uint32_t i = 0; i < n; i++) { h ^= k[i]; h *= 1099511628211ull; }
    return h;
}

static const vw_desc* lookup_desc(replay* r, uint32_t bpi, uint32_t set, uint32_t binding, uint32_t element)
{
    if (set >= VW_MAX_SETS || binding >= VW_MAX_BINDINGS) return NULL;
    vw_descset* s = r->sets[bpi][set];
    vw_pipeline_layout* pl = r->pipe[bpi] ? r->pipe[bpi]->layout : NULL;
    bool push = pl && set < pl->set_count && pl->sets[set] && pl->sets[set]->push;
    if (push || !s) {
        if (element >= 4) return NULL;
        return r->pdesc[bpi][set][binding] ? &r->pstore[bpi][set][binding][element] : NULL;
    }
    if (element >= s->count[binding]) return NULL;
    return &s->d[s->start[binding] + element];
}

/* which float textures have a depth image bound (bit = resource index) */
static uint64_t depth_mask(replay* r, uint32_t bpi, vw_pipeline* p)
{
    uint64_t mask = 0;
    for (uint32_t i = 0; i < p->meta.res_count && i < 63; i++) {
        const vw_res* res = &p->meta.res[i];
        if (res->kind != VW_RES_TEX || strcmp(res->stype, "float")) continue;
        const vw_desc* d = lookup_desc(r, bpi, res->vkset, res->vkbinding, res->element);
        if (d && d->view && vw_format_is_depth(d->view->img->format)) mask |= 1ull << i;
    }
    return mask;
}

/* a zeroed 1x1 texture: what a pipeline samples in place of an image it also writes (Vulkan lets one image sit in the
   sampled table and a storage binding at once; WebGPU lets a texture be written or sampled within a pass, not both) */
static WGPUTextureView blank_view(void)
{
    static WGPUTextureView view;
    if (view) return view;
    WGPUTextureDescriptor td = WGPU_TEXTURE_DESCRIPTOR_INIT;
    td.usage = WGPUTextureUsage_TextureBinding;
    td.dimension = WGPUTextureDimension_2D;
    td.size = (WGPUExtent3D){ 1, 1, 1 };
    td.format = WGPUTextureFormat_RGBA16Float;
    td.mipLevelCount = 1;
    td.sampleCount = 1;
    view = wgpuTextureCreateView(wgpuDeviceCreateTexture(g_vw.device, &td), NULL);
    return view;
}

static WGPUBindGroup make_bind_group(replay* r, uint32_t bpi, vw_pipeline* p, uint32_t g, int variant)
{
    const vw_meta* meta = variant >= 0 ? p->var[variant].meta : &p->meta;
    WGPUBindGroupLayout layout = variant >= 0 ? p->var[variant].bgl[g] : p->bgl[g];
    uint64_t key[200];
    uint32_t nk = 0;
    key[nk++] = p->id; key[nk++] = g; key[nk++] = g_vw.heap_generation; key[nk++] = (uint64_t)(variant + 1); key[nk++] = r->pass_rw;
    WGPUBindGroupEntry e[160];
    uint32_t n = 0;
    const void* written[64];
    uint32_t nwritten = 0;
    for (uint32_t i = 0; i < meta->res_count && nwritten < 64; i++) {
        const vw_res* res = &meta->res[i];
        if (res->kind != VW_RES_STOR || !strcmp(res->access, "read-only")) continue;
        const vw_desc* d = lookup_desc(r, bpi, res->vkset, res->vkbinding, res->element);
        if (d && d->view) written[nwritten++] = d->view->img;
    }
    for (uint32_t i = 0; i < meta->res_count; i++) {
        const vw_res* res = &meta->res[i];
        if (res->group != g) continue;
        WGPUBindGroupEntry x = WGPU_BIND_GROUP_ENTRY_INIT;
        x.binding = res->binding;
        if (res->kind == VW_RES_HEAP && res->part == VW_PART_SLOT) {
            /* a buffer slot on its own: its range, from the 256-byte boundary below it (table_slot writes the rest) */
            const vw_desc* d = lookup_desc(r, bpi, meta->bufs[res->slot].vkset, meta->bufs[res->slot].vkbinding, 0);
            if (!d || !d->buf) { if (!(g_vw.warned & 8)) { vw_log("pipeline %u: no buffer bound at set %u binding %u", p->id, meta->bufs[res->slot].vkset, meta->bufs[res->slot].vkbinding); g_vw.warned |= 8; } return NULL; }
            uint64_t base = vw_buffer_heap(d->buf) + d->off;
            uint64_t size = d->range == VK_WHOLE_SIZE ? d->buf->size - d->off : d->range;
            uint64_t at = base & ~(uint64_t)255;
            x.buffer = g_vw.heap; x.offset = at; x.size = ALIGN(base + size - at, 4);
            key[nk++] = at; key[nk++] = x.size;
        } else if (res->kind == VW_RES_HEAP && res->part == VW_PART_ARENA) {
            x.buffer = g_vw.heap; x.offset = 0; x.size = g_vw.arena_bytes;
        } else if (res->kind == VW_RES_HEAP && res->part == VW_PART_AFTER_ARENA) {
            x.buffer = g_vw.heap; x.offset = g_vw.arena_bytes; x.size = g_vw.heap_size - g_vw.arena_bytes;
        } else if (res->kind == VW_RES_HEAP) {
            bool mirror = res->binding == VW_VERTEX_HEAP_BINDING && r->pass_rw && !bpi;
            x.buffer = mirror ? g_vw.mirror : g_vw.heap; x.offset = 0; x.size = g_vw.heap_size;
        } else if (res->kind == VW_RES_TABLE) {
            x.buffer = r->stream; x.offset = 0; x.size = VW_TABLE_BYTES;
        } else {
            const vw_desc* d = lookup_desc(r, bpi, res->vkset, res->vkbinding, res->element);
            if (res->kind == VW_RES_SMP) {
                if (!d || !d->smp) { if (!(g_vw.warned & 2)) { vw_log("pipeline %u: no sampler bound at set %u binding %u", p->id, res->vkset, res->vkbinding); g_vw.warned |= 2; } return NULL; }
                x.sampler = !strcmp(res->stype, "non-filtering") || (!g_vw.f32_filterable && strcmp(res->stype, "comparison")) ? vw_sampler_nearest(d->smp) : d->smp->s;
                key[nk++] = (uintptr_t)d->smp;
            } else {
                if (!d || !d->view) { if (!(g_vw.warned & 4)) { vw_log("pipeline %u: no image bound at set %u binding %u", p->id, res->vkset, res->vkbinding); g_vw.warned |= 4; } return NULL; }
                bool also_written = false;
                if (res->kind == VW_RES_TEX && !strcmp(res->dim, "2d") && !strcmp(res->stype, "float"))
                    for (uint32_t k = 0; k < nwritten && !also_written; k++) also_written = written[k] == (const void*)d->view->img;
                x.textureView = also_written ? blank_view() : vw_view_get(d->view, res->kind == VW_RES_STOR);
                key[nk++] = also_written ? 1 : (uintptr_t)d->view;
                key[nk++] = d->view->img->generation;
            }
        }
        e[n++] = x;
        if (nk > 190) break;
    }
    uint64_t h = hash_key(key, nk);
    if (!g_bg) g_bg = calloc(BG_CACHE, sizeof *g_bg);
    bg_entry* slot = &g_bg[h % BG_CACHE];
    if (slot->bg && slot->nkey == nk && !memcmp(slot->key, key, nk * sizeof key[0])) return slot->bg;
    WGPUBindGroupDescriptor bd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    bd.layout = layout;
    bd.entryCount = n;
    bd.entries = e;
    WGPUBindGroup bg = wgpuDeviceCreateBindGroup(g_vw.device, &bd);
    if (slot->bg) wgpuBindGroupRelease(slot->bg);
    slot->bg = bg;
    slot->nkey = nk;
    memcpy(slot->key, key, nk * sizeof key[0]);
    return bg;
}

/* the dispatch table slot for the current draw/dispatch; returns its offset in the stream */
static uint32_t table_slot(replay* r, uint32_t bpi, vw_pipeline* p)
{
    uint8_t slot[VW_TABLE_BYTES];
    memset(slot, 0, sizeof slot);
    memcpy(slot, r->push, VW_TABLE_PUSH_BYTES);
    uint32_t* w = (uint32_t*)(slot + VW_TABLE_PUSH_BYTES);
    for (uint32_t k = 0; k < p->meta.buf_count; k++) {
        if (!p->meta.bufs[k].used) continue;
        const vw_desc* d = lookup_desc(r, bpi, p->meta.bufs[k].vkset, p->meta.bufs[k].vkbinding, 0);
        if (!d || !d->buf) continue;
        uint64_t base = vw_buffer_heap(d->buf) + d->off;
        uint64_t size = d->range == VK_WHOLE_SIZE ? d->buf->size - d->off : d->range;
        if (p->meta.bufs[k].arena >= 0 && (base < g_vw.arena_bytes) != (p->meta.bufs[k].arena == 1) && !(g_vw.warned & 16)) {
            vw_log("pipeline %u: the buffer at set %u binding %u must %sbe arena memory (SG_BUFFER_USAGE_WEB_ATOMICS)", p->id,
                   p->meta.bufs[k].vkset, p->meta.bufs[k].vkbinding, p->meta.bufs[k].arena == 1 ? "" : "not ");
            g_vw.warned |= 16;
        }
        if (p->meta.bufs[k].own) base -= base & ~(uint64_t)255;   /* the offset into its own binding (make_bind_group) */
        ((uint32_t*)slot)[VW_SLOT_WORD(k)] = (uint32_t)base;
        ((uint32_t*)slot)[VW_SLOT_WORD(k) + 1] = (uint32_t)size;
        note_read(r, d->buf, d->off, size);
        note_write(r, d->buf, d->off, size);
    }
    w[123 - 32] = (uint32_t)g_vw.arena_bytes;   /* lower.js TABLE_ARENA_WORD */
    w[122 - 32] = r->disp[0];                   /* lower.js TABLE_STEP_WORD */
    if (r->disp_direct) { w[124 - 32] = 1; w[125 - 32] = r->disp[0]; w[126 - 32] = r->disp[1]; w[127 - 32] = r->disp[2]; }
    if (r->ind_src) {   /* lower.js TABLE_IND_WORD (IND_WGSL: 2 + k raises high-water mark k) */
        w[124 - 32] = r->ind_track ? 1 + r->ind_track : 1;
        w[125 - 32] = r->ind_src - 1;
    }
    return (uint32_t)arena_put(r, slot, VW_TABLE_BYTES, 256);
}

/* table_off: a table slot already made (>= 0) */
static bool bind_all_at(replay* r, uint32_t bpi, vw_pipeline* p, int variant, int64_t table_off)
{
    bool has_table = false;
    for (uint32_t i = 0; i < p->meta.res_count; i++) if (p->meta.res[i].kind == VW_RES_TABLE) has_table = true;
    uint32_t dyn = table_off >= 0 ? (uint32_t)table_off : has_table ? table_slot(r, bpi, p) : 0;
    uint32_t groups = variant >= 0 ? p->var[variant].group_count : p->group_count;
    for (uint32_t g = 0; g < groups; g++) {
        WGPUBindGroup bg = make_bind_group(r, bpi, p, g, variant);
        if (!bg) return false;
        bool tg = false;
        for (uint32_t i = 0; i < p->meta.res_count; i++) if (p->meta.res[i].kind == VW_RES_TABLE && p->meta.res[i].group == g) tg = true;
        if (bpi) wgpuComputePassEncoderSetBindGroup(r->cpass, g, bg, tg ? 1 : 0, &dyn);
        else wgpuRenderPassEncoderSetBindGroup(r->rpass, g, bg, tg ? 1 : 0, &dyn);
    }
    return true;
}

static bool bind_all(replay* r, uint32_t bpi, vw_pipeline* p, int variant) { return bind_all_at(r, bpi, p, variant, -1); }

/* ------------------------------------------------------------------ copies */
static void copy_heap(replay* r, uint64_t src, uint64_t dst, uint64_t size)
{
    /* WebGPU can't copy a buffer onto itself: through the scratch buffer */
    size = ALIGN(size, 4);
    uint64_t s = scratch_take(r, size);
    if (r->scratch_used > r->scratch_cap) return;
    wgpuCommandEncoderCopyBufferToBuffer(r->enc, g_vw.heap, src, r->scratch, s, size);
    wgpuCommandEncoderCopyBufferToBuffer(r->enc, r->scratch, s, g_vw.heap, dst, size);
}

static WGPUTexelCopyTextureInfo tex_info(vw_image* img, const VkImageSubresourceLayers* sub, VkOffset3D off)
{
    WGPUTexelCopyTextureInfo t = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
    t.texture = img->tex;
    t.mipLevel = sub->mipLevel >= img->mip_shift ? sub->mipLevel - img->mip_shift : 0;
    t.origin.x = (uint32_t)off.x; t.origin.y = (uint32_t)off.y;
    t.origin.z = img->type == VK_IMAGE_TYPE_3D ? (uint32_t)off.z : sub->baseArrayLayer;
    t.aspect = vw_format_is_depth(img->format) ? WGPUTextureAspect_DepthOnly : WGPUTextureAspect_All;
    return t;
}

/* one 4x4 block of BC1 (colour, 4 bytes a texel out) or BC4 (one channel, written every `step` bytes) */
static void bc1_block(const uint8_t* b, uint8_t out[16][4])
{
    const uint32_t c0 = b[0] | (b[1] << 8), c1 = b[2] | (b[3] << 8);
    uint8_t p[4][4];
    const uint32_t cs[2] = { c0, c1 };
    for (int k = 0; k < 2; k++) {
        const uint32_t r5 = cs[k] >> 11, g6 = (cs[k] >> 5) & 63, b5 = cs[k] & 31;
        p[k][0] = (uint8_t)((r5 << 3) | (r5 >> 2)); p[k][1] = (uint8_t)((g6 << 2) | (g6 >> 4)); p[k][2] = (uint8_t)((b5 << 3) | (b5 >> 2)); p[k][3] = 255;
    }
    for (int ch = 0; ch < 3; ch++) {
        if (c0 > c1) { p[2][ch] = (uint8_t)((2 * p[0][ch] + p[1][ch] + 1) / 3); p[3][ch] = (uint8_t)((p[0][ch] + 2 * p[1][ch] + 1) / 3); }
        else { p[2][ch] = (uint8_t)((p[0][ch] + p[1][ch]) / 2); p[3][ch] = 0; }
    }
    p[2][3] = 255; p[3][3] = c0 > c1 ? 255 : 0;
    const uint32_t bits = b[4] | (b[5] << 8) | (b[6] << 16) | ((uint32_t)b[7] << 24);
    for (int t = 0; t < 16; t++) memcpy(out[t], p[(bits >> (2 * t)) & 3], 4);
}
static void bc4_block(const uint8_t* b, uint8_t* out, int step)
{
    uint8_t a[8] = { b[0], b[1] };
    if (a[0] > a[1]) for (int k = 1; k < 7; k++) a[k + 1] = (uint8_t)(((7 - k) * a[0] + k * a[1] + 3) / 7);
    else { for (int k = 1; k < 5; k++) a[k + 1] = (uint8_t)(((5 - k) * a[0] + k * a[1] + 2) / 5); a[6] = 0; a[7] = 255; }
    uint64_t bits = 0;
    for (int k = 0; k < 6; k++) bits |= (uint64_t)b[2 + k] << (8 * k);
    for (int t = 0; t < 16; t++) out[t * step] = a[(bits >> (3 * t)) & 7];
}
/* A block-compressed image kept as plain texels (vw_image.bc_soft: no BC textures on this device): the blocks are decoded
   from the CPU shadow and written through the queue, a region at a time (a 1024 x 1024 layer is 4 MB of texels: never
   a whole scene's textures in memory at once). The write lands before this submission's commands, which is right for
   what the engine does with such images: it uploads into layers nothing has read yet. */
static void copy_blocks_decoded(vw_cmd* c)
{
    vw_image* img = c->u.bi.img;
    vw_buffer* b = c->u.bi.buf;
    const uint32_t bb = vw_block_bytes(img->format);
    const uint32_t ob = img->wformat == WGPUTextureFormat_R8Unorm ? 1 : img->wformat == WGPUTextureFormat_RG8Unorm ? 2 : 4;
    if (!b->mem || !b->mem->shadow) { if (!(g_vw.warned & 8)) { vw_log("block-compressed uploads from GPU memory can't be decoded"); g_vw.warned |= 8; } return; }
    for (uint32_t i = 0; i < c->u.bi.n; i++) {
        const VkBufferImageCopy* g = &c->u.bi.r[i];
        if (g->imageSubresource.mipLevel < img->mip_shift) continue;   /* a mip this device doesn't keep */
        const uint32_t w = g->imageExtent.width, h = g->imageExtent.height, layers = g->imageSubresource.layerCount;
        const uint32_t bw = (w + 3u) / 4u, bh = (h + 3u) / 4u;
        const uint32_t row_blocks = ((g->bufferRowLength ? g->bufferRowLength : w) + 3u) / 4u, img_blocks = ((g->bufferImageHeight ? g->bufferImageHeight : h) + 3u) / 4u;
        const uint8_t* s = b->mem->shadow + b->mem_off + g->bufferOffset;
        uint8_t* texels = malloc((size_t)w * h * ob);
        if (!texels) return;
        for (uint32_t l = 0; l < layers; l++) {
            for (uint32_t by = 0; by < bh; by++) for (uint32_t bx = 0; bx < bw; bx++) {
                const uint8_t* blk = s + (((uint64_t)l * img_blocks + by) * row_blocks + bx) * bb;
                uint8_t px[16][4];
                memset(px, 0, sizeof px);
                if (ob == 4) bc1_block(blk, px);
                else if (ob == 2) { bc4_block(blk, &px[0][0], 4); bc4_block(blk + 8, &px[0][1], 4); }
                else bc4_block(blk, &px[0][0], 4);
                for (uint32_t y = 0; y < 4 && by * 4 + y < h; y++) for (uint32_t x = 0; x < 4 && bx * 4 + x < w; x++)
                    memcpy(texels + ((size_t)(by * 4 + y) * w + bx * 4 + x) * ob, px[y * 4 + x], ob);
            }
            VkImageSubresourceLayers sub = g->imageSubresource;
            sub.baseArrayLayer += l;
            WGPUTexelCopyTextureInfo dst = tex_info(img, &sub, g->imageOffset);
            WGPUTexelCopyBufferLayout layout = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
            layout.bytesPerRow = w * ob; layout.rowsPerImage = h;
            WGPUExtent3D ext = { w, h, 1 };
            wgpuQueueWriteTexture(g_vw.queue, &dst, texels, (size_t)w * h * ob, &layout, &ext);
        }
        free(texels);
    }
}

static void do_copy_buf_to_img(replay* r, vw_cmd* c)
{
    vw_image* img = c->u.bi.img;
    if (img->bc_soft) { copy_blocks_decoded(c); return; }
    uint32_t tb = vw_texel_bytes(img->format);
    for (uint32_t i = 0; i < c->u.bi.n; i++) {
        const VkBufferImageCopy* g = &c->u.bi.r[i];
        uint32_t w = g->imageExtent.width, h = g->imageExtent.height;
        uint32_t layers = img->type == VK_IMAGE_TYPE_3D ? g->imageExtent.depth : g->imageSubresource.layerCount;
        uint32_t row_len = g->bufferRowLength ? g->bufferRowLength : w;
        uint32_t img_h = g->bufferImageHeight ? g->bufferImageHeight : h;
        WGPUExtent3D ext = { w, h, layers };
        /* a block-compressed image: rows of 4x4 blocks (the copy covers whole blocks, a small mip's last one included) */
        const uint32_t bb = vw_block_bytes(img->format);
        if (bb) {
            ext.width = (w + 3u) & ~3u; ext.height = (h + 3u) & ~3u;
            w = (w + 3u) / 4u; h = (h + 3u) / 4u; row_len = (row_len + 3u) / 4u; img_h = (img_h + 3u) / 4u;
            tb = bb;
        }
        uint32_t pitch = row_len * tb;
        WGPUTexelCopyTextureInfo dst = tex_info(img, &g->imageSubresource, g->imageOffset);
        vw_buffer* b = c->u.bi.buf;
        if (pitch % 256 == 0 && ((vw_buffer_heap(b) + g->bufferOffset) % 4) == 0) {
            note_read(r, b, g->bufferOffset, (uint64_t)pitch * img_h * layers);
            WGPUTexelCopyBufferInfo src = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
            src.buffer = g_vw.heap;
            src.layout.offset = vw_buffer_heap(b) + g->bufferOffset;
            src.layout.bytesPerRow = pitch;
            src.layout.rowsPerImage = img_h;
            wgpuCommandEncoderCopyBufferToTexture(r->enc, &src, &dst, &ext);
        } else if (b->mem && b->mem->shadow) {
            /* repack rows from the CPU shadow into the stream at a 256-byte pitch */
            uint32_t ap = (uint32_t)ALIGN(w * tb, 256);
            uint64_t off = arena_put(r, NULL, (uint64_t)ap * h * layers, 256);
            const uint8_t* s = b->mem->shadow + b->mem_off + g->bufferOffset;
            for (uint32_t l = 0; l < layers; l++)
                for (uint32_t y = 0; y < h; y++)
                    memcpy(r->arena + off + ((uint64_t)l * h + y) * ap, s + ((uint64_t)l * img_h + y) * pitch, (size_t)w * tb);
            WGPUTexelCopyBufferInfo src = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
            src.buffer = r->stream;
            src.layout.offset = off;
            src.layout.bytesPerRow = ap;
            src.layout.rowsPerImage = h;
            wgpuCommandEncoderCopyBufferToTexture(r->enc, &src, &dst, &ext);
        } else if (!(g_vw.warned & 8)) {
            vw_log("buffer->image copy with a %u-byte row pitch from GPU memory is not supported yet", pitch);
            g_vw.warned |= 8;
        }
    }
}

static void do_copy_img_to_buf(replay* r, vw_cmd* c)
{
    vw_image* img = c->u.bi.img;
    uint32_t tb = vw_texel_bytes(img->format);
    vw_buffer* b = c->u.bi.buf;
    for (uint32_t i = 0; i < c->u.bi.n; i++) {
        const VkBufferImageCopy* g = &c->u.bi.r[i];
        uint32_t w = g->imageExtent.width, h = g->imageExtent.height;
        uint32_t layers = img->type == VK_IMAGE_TYPE_3D ? g->imageExtent.depth : g->imageSubresource.layerCount;
        uint32_t row_len = g->bufferRowLength ? g->bufferRowLength : w;
        uint32_t pitch = row_len * tb;
        uint32_t ap = (uint32_t)ALIGN(w * tb, 256);
        WGPUExtent3D ext = { w, h, layers };
        WGPUTexelCopyTextureInfo src = tex_info(img, &g->imageSubresource, g->imageOffset);
        if (b->mem && b->mem->type == VW_MEM_READBACK) {
            uint64_t s = scratch_take(r, (uint64_t)ap * h * layers);
            if (r->scratch_used > r->scratch_cap) continue;
            WGPUTexelCopyBufferInfo dst = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
            dst.buffer = r->scratch; dst.layout.offset = s; dst.layout.bytesPerRow = ap; dst.layout.rowsPerImage = h;
            wgpuCommandEncoderCopyTextureToBuffer(r->enc, &src, &dst, &ext);
            if (r->rb_n + 1 > r->rb_cap) { r->rb_cap = r->rb_cap ? r->rb_cap * 2 : 32; r->rb = realloc(r->rb, r->rb_cap * sizeof *r->rb); }
            r->rb[r->rb_n].mem = b->mem;
            r->rb[r->rb_n].mem_off = b->mem_off + g->bufferOffset;
            r->rb[r->rb_n].src_off = s;
            r->rb[r->rb_n].from_heap = false;
            r->rb[r->rb_n].row_bytes = w * tb;
            r->rb[r->rb_n].rows = h * layers;
            r->rb[r->rb_n].pitch = ap;
            r->rb[r->rb_n].dst_pitch = pitch;
            r->rb_n++;
        } else if (pitch == ap) {
            WGPUTexelCopyBufferInfo dst = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
            dst.buffer = g_vw.heap; dst.layout.offset = vw_buffer_heap(b) + g->bufferOffset; dst.layout.bytesPerRow = ap; dst.layout.rowsPerImage = h;
            wgpuCommandEncoderCopyTextureToBuffer(r->enc, &src, &dst, &ext);
        } else if (!(g_vw.warned & 16)) {
            vw_log("image->buffer copy with a %u-byte row pitch into GPU memory is not supported yet", pitch);
            g_vw.warned |= 16;
        }
    }
}

static void do_blit(replay* r, vw_cmd* c)
{
    vw_image* src = c->u.blit.src;
    vw_image* dst = c->u.blit.dst;
    if (dst->type == VK_IMAGE_TYPE_3D || src->type == VK_IMAGE_TYPE_3D) {
        if (!(g_vw.warned & 32)) { vw_log("3D blits (mips of 3D textures) are not supported"); g_vw.warned |= 32; }
        return;
    }
    WGPUBindGroupLayout bgl;
    WGPURenderPipeline pipe = vw_blit_pipeline(dst->wformat, &bgl);
    if (!pipe) return;
    for (uint32_t i = 0; i < c->u.blit.n; i++) {
        const VkImageBlit* g = &c->u.blit.r[i];
        for (uint32_t l = 0; l < g->dstSubresource.layerCount; l++) {
            uint32_t sm = g->srcSubresource.mipLevel, dm = g->dstSubresource.mipLevel;
            uint32_t sw = src->width >> sm, sh = src->height >> sm;
            if (!sw) sw = 1;
            if (!sh) sh = 1;
            int32_t dx0 = g->dstOffsets[0].x, dx1 = g->dstOffsets[1].x, dy0 = g->dstOffsets[0].y, dy1 = g->dstOffsets[1].y;
            float s0x = (float)g->srcOffsets[0].x / sw, s1x = (float)g->srcOffsets[1].x / sw;
            float s0y = (float)g->srcOffsets[0].y / sh, s1y = (float)g->srcOffsets[1].y / sh;
            if (dx1 < dx0) { int32_t t = dx0; dx0 = dx1; dx1 = t; float f = s0x; s0x = s1x; s1x = f; }
            if (dy1 < dy0) { int32_t t = dy0; dy0 = dy1; dy1 = t; float f = s0y; s0y = s1y; s1y = f; }
            if (dx1 <= dx0 || dy1 <= dy0) continue;
            float params[8] = { s0x, s0y, s1x, s1y, 0, 0, 0, 0 };
            uint64_t po = arena_put(r, params, sizeof params, 256);
            WGPUTextureViewDescriptor vd = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
            vd.format = src->wformat; vd.dimension = WGPUTextureViewDimension_2D;
            vd.baseMipLevel = sm; vd.mipLevelCount = 1; vd.baseArrayLayer = g->srcSubresource.baseArrayLayer + l; vd.arrayLayerCount = 1;
            WGPUTextureView sv = wgpuTextureCreateView(src->tex, &vd);
            vd.format = dst->wformat; vd.baseMipLevel = dm; vd.baseArrayLayer = g->dstSubresource.baseArrayLayer + l;
            WGPUTextureView dv = wgpuTextureCreateView(dst->tex, &vd);
            WGPUBindGroupEntry e[3] = { WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT };
            e[0].binding = 0; e[0].textureView = sv;
            e[1].binding = 1; e[1].sampler = c->u.blit.filter == VK_FILTER_LINEAR ? g_vw.blit_linear : g_vw.blit_nearest;
            e[2].binding = 2; e[2].buffer = r->stream; e[2].offset = po; e[2].size = 32;
            WGPUBindGroupDescriptor bd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
            bd.layout = bgl; bd.entryCount = 3; bd.entries = e;
            WGPUBindGroup bg = wgpuDeviceCreateBindGroup(g_vw.device, &bd);
            WGPURenderPassColorAttachment ca = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
            ca.view = dv; ca.loadOp = WGPULoadOp_Load; ca.storeOp = WGPUStoreOp_Store;
            WGPURenderPassDescriptor rp = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
            rp.colorAttachmentCount = 1; rp.colorAttachments = &ca;
            WGPURenderPassEncoder pe = wgpuCommandEncoderBeginRenderPass(r->enc, &rp);
            wgpuRenderPassEncoderSetPipeline(pe, pipe);
            wgpuRenderPassEncoderSetBindGroup(pe, 0, bg, 0, NULL);
            wgpuRenderPassEncoderSetViewport(pe, (float)dx0, (float)dy0, (float)(dx1 - dx0), (float)(dy1 - dy0), 0, 1);
            wgpuRenderPassEncoderDraw(pe, 3, 1, 0, 0);
            wgpuRenderPassEncoderEnd(pe);
            wgpuRenderPassEncoderRelease(pe);
            wgpuBindGroupRelease(bg);
            wgpuTextureViewRelease(sv);
            wgpuTextureViewRelease(dv);
        }
    }
}

static WGPUColor clear_color(VkFormat f, const VkClearColorValue* c)
{
    bool sgn;
    WGPUColor w;
    if (vw_format_is_int(f, &sgn)) {
        if (sgn) { w.r = c->int32[0]; w.g = c->int32[1]; w.b = c->int32[2]; w.a = c->int32[3]; }
        else { w.r = c->uint32[0]; w.g = c->uint32[1]; w.b = c->uint32[2]; w.a = c->uint32[3]; }
    } else { w.r = c->float32[0]; w.g = c->float32[1]; w.b = c->float32[2]; w.a = c->float32[3]; }
    return w;
}

static void do_clear(replay* r, vw_cmd* c)
{
    vw_image* img = c->u.clear.img;
    for (uint32_t i = 0; i < c->u.clear.n; i++) {
        const VkImageSubresourceRange* g = &c->u.clear.r[i];
        uint32_t mips = g->levelCount == VK_REMAINING_MIP_LEVELS ? img->mips - g->baseMipLevel : g->levelCount;
        uint32_t layers = g->layerCount == VK_REMAINING_ARRAY_LAYERS ? img->layers - g->baseArrayLayer : g->layerCount;
        if (img->type == VK_IMAGE_TYPE_3D) layers = 1;
        for (uint32_t m = 0; m < mips; m++) {
            uint32_t slices = img->type == VK_IMAGE_TYPE_3D ? (img->depth >> (g->baseMipLevel + m) ? img->depth >> (g->baseMipLevel + m) : 1) : layers;
            for (uint32_t l = 0; l < slices; l++) {
                WGPUTextureViewDescriptor vd = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
                vd.format = img->wformat;
                vd.dimension = img->type == VK_IMAGE_TYPE_3D ? WGPUTextureViewDimension_3D : WGPUTextureViewDimension_2D;
                vd.baseMipLevel = g->baseMipLevel + m; vd.mipLevelCount = 1;
                vd.baseArrayLayer = img->type == VK_IMAGE_TYPE_3D ? 0 : g->baseArrayLayer + l; vd.arrayLayerCount = 1;
                if (img->type == VK_IMAGE_TYPE_3D) {
                    /* 3D textures can't be render attachments here: write zeros/colour with writeTexture-like copy */
                    if (!(g_vw.warned & 64)) { vw_log("clearing 3D images is not supported"); g_vw.warned |= 64; }
                    break;
                }
                WGPUTextureView v = wgpuTextureCreateView(img->tex, &vd);
                if (vw_format_is_depth(img->format)) {
                    WGPURenderPassDepthStencilAttachment da = WGPU_RENDER_PASS_DEPTH_STENCIL_ATTACHMENT_INIT;
                    da.view = v; da.depthLoadOp = WGPULoadOp_Clear; da.depthStoreOp = WGPUStoreOp_Store; da.depthClearValue = c->u.clear.color.float32[0];
                    WGPURenderPassDescriptor dp = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                    dp.depthStencilAttachment = &da;
                    WGPURenderPassEncoder de = wgpuCommandEncoderBeginRenderPass(r->enc, &dp);
                    wgpuRenderPassEncoderEnd(de);
                    wgpuRenderPassEncoderRelease(de);
                    wgpuTextureViewRelease(v);
                    continue;
                }
                WGPURenderPassColorAttachment ca = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                ca.view = v; ca.loadOp = WGPULoadOp_Clear; ca.storeOp = WGPUStoreOp_Store;
                ca.clearValue = clear_color(img->format, &c->u.clear.color);
                WGPURenderPassDescriptor rp = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                rp.colorAttachmentCount = 1; rp.colorAttachments = &ca;
                WGPURenderPassEncoder pe = wgpuCommandEncoderBeginRenderPass(r->enc, &rp);
                wgpuRenderPassEncoderEnd(pe);
                wgpuRenderPassEncoderRelease(pe);
                wgpuTextureViewRelease(v);
            }
        }
    }
}

static void do_fill(replay* r, vw_buffer* b, uint64_t off, uint64_t size, uint32_t value)
{
    uint64_t h = vw_buffer_heap(b) + off;
    size &= ~(uint64_t)3;
    if (!size) return;
    if (value == 0) {
        wgpuCommandEncoderClearBuffer(r->enc, g_vw.heap, h, size);
    } else {
        uint32_t params[4] = { (uint32_t)(h >> 2), (uint32_t)(size >> 2), value, 0 };
        uint64_t po = arena_put(r, params, sizeof params, 256);
        WGPUBindGroupEntry e[2] = { WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT };
        e[0].binding = 0; e[0].buffer = g_vw.heap; e[0].offset = 0; e[0].size = g_vw.heap_size;
        e[1].binding = 1; e[1].buffer = r->stream; e[1].offset = po; e[1].size = 16;
        WGPUBindGroupDescriptor bd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        bd.layout = g_vw.fill_bgl; bd.entryCount = 2; bd.entries = e;
        WGPUBindGroup bg = wgpuDeviceCreateBindGroup(g_vw.device, &bd);
        WGPUComputePassDescriptor cd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
        WGPUComputePassEncoder pe = wgpuCommandEncoderBeginComputePass(r->enc, &cd);
        wgpuComputePassEncoderSetPipeline(pe, g_vw.fill_pipe);
        wgpuComputePassEncoderSetBindGroup(pe, 0, bg, 0, NULL);
        uint32_t groups = (uint32_t)(((size >> 2) + 255) / 256);
        uint32_t gx = groups < 65535 ? groups : 65535, gy = (groups + 65534) / 65535;
        wgpuComputePassEncoderDispatchWorkgroups(pe, gx, gy, 1);
        wgpuComputePassEncoderEnd(pe);
        wgpuComputePassEncoderRelease(pe);
        wgpuBindGroupRelease(bg);
    }
    note_write(r, b, off, size);
}

/* ------------------------------------------------------------------ render passes */

/* Before a render pass: copy every index/indirect range its draws use from the heap into the scratch buffer
   (a buffer can't be index/indirect and writable storage in one usage scope). */
static void prepare_render_pass(replay* r, vw_cmd* cmds, uint32_t begin, uint32_t end)
{
    vw_buffer* ib = r->index_buf; VkDeviceSize ioff = r->index_off; VkIndexType it = r->index_type;
    /* does a draw of this pass write the heap from its fragment shader? */
    r->pass_rw = false;
    r->pass_label = 0;
    vw_pipeline* gp = r->pipe[0];
    for (uint32_t i = begin; i < end; i++) {
        if (!r->pass_label && cmds[i].kind >= VC_DRAW && cmds[i].kind <= VC_DRAW_INDEXED_INDIRECT_COUNT && gp) r->pass_label = gp->id;
        if (cmds[i].kind == VC_BIND_PIPELINE && cmds[i].bind_point == 0) gp = cmds[i].u.pipeline;
        bool draw = cmds[i].kind == VC_DRAW || cmds[i].kind == VC_DRAW_INDEXED || cmds[i].kind == VC_DRAW_INDIRECT ||
                    cmds[i].kind == VC_DRAW_INDEXED_INDIRECT || cmds[i].kind == VC_DRAW_INDEXED_INDIRECT_COUNT;
        if (draw && gp && gp->frag_heap_rw) { r->pass_rw = true; break; }
    }
    if (r->pass_rw && g_vw.heap_hwm) {
        WGPUBuffer m = vw_get_mirror(g_vw.heap_size);
        wgpuCommandEncoderCopyBufferToBuffer(r->enc, g_vw.heap, 0, m, 0, (g_vw.heap_hwm + 3) & ~(uint64_t)3);
    }
    struct { uint64_t src, size, dst; } seen[64];
    uint32_t nseen = 0;
    for (uint32_t i = begin; i < end; i++) {
        vw_cmd* c = &cmds[i];
        r->patch[i] = UINT64_MAX;
        uint64_t src = 0, size = 0;
        switch (c->kind) {
        case VC_BIND_INDEX: ib = c->u.index.buf; ioff = c->u.index.off; it = c->u.index.type; continue;
        case VC_DRAW_INDEXED:
            if (!ib) continue;
            src = vw_buffer_heap(ib) + ioff;
            size = ib->size - ioff;
            break;
        case VC_DRAW_INDIRECT: case VC_DRAW_INDEXED_INDIRECT: case VC_DRAW_INDEXED_INDIRECT_COUNT:
            src = vw_buffer_heap(c->u.ind.buf) + c->u.ind.off;
            size = (uint64_t)c->u.ind.stride * (c->u.ind.count ? c->u.ind.count - 1 : 0) + (c->kind == VC_DRAW_INDIRECT ? 16 : 20);
            break;
        default: continue;
        }
        size = ALIGN(size, 4);
        uint64_t dst = UINT64_MAX;
        for (uint32_t k = 0; k < nseen; k++) if (seen[k].src == src && seen[k].size >= size) { dst = seen[k].dst; break; }
        if (dst == UINT64_MAX) {
            dst = scratch_take(r, size);
            if (r->scratch_used > r->scratch_cap) continue;
            wgpuCommandEncoderCopyBufferToBuffer(r->enc, g_vw.heap, src, r->scratch, dst, size);
            if (nseen < 64) { seen[nseen].src = src; seen[nseen].size = size; seen[nseen].dst = dst; nseen++; }
        }
        r->patch[i] = dst;
        r->patch3[i] = UINT64_MAX;
        if ((c->kind == VC_DRAW_INDEXED_INDIRECT || c->kind == VC_DRAW_INDEXED_INDIRECT_COUNT) && ib) {
            uint64_t isrc = vw_buffer_heap(ib) + ioff, isz = ALIGN(ib->size - ioff, 4), idst = UINT64_MAX;
            for (uint32_t k = 0; k < nseen; k++) if (seen[k].src == isrc && seen[k].size >= isz) { idst = seen[k].dst; break; }
            if (idst == UINT64_MAX) {
                idst = scratch_take(r, isz);
                if (r->scratch_used <= r->scratch_cap) {
                    wgpuCommandEncoderCopyBufferToBuffer(r->enc, g_vw.heap, isrc, r->scratch, idst, isz);
                    if (nseen < 64) { seen[nseen].src = isrc; seen[nseen].size = isz; seen[nseen].dst = idst; nseen++; }
                } else idst = UINT64_MAX;
            }
            r->patch3[i] = idst;
        }
        if (c->kind == VC_DRAW_INDEXED_INDIRECT_COUNT) {
            uint64_t cs = scratch_take(r, 4);
            wgpuCommandEncoderCopyBufferToBuffer(r->enc, g_vw.heap, vw_buffer_heap(c->u.ind.cbuf) + c->u.ind.coff, r->scratch, cs, 4);
            r->patch2[i] = cs;
            if (!g_vw.multi_draw) {
                /* zero the instance count of the draws past the GPU count */
                uint32_t params[4] = { (uint32_t)(dst >> 2), (uint32_t)(cs >> 2), c->u.ind.count, c->u.ind.stride >> 2 };
                uint64_t po = arena_put(r, params, sizeof params, 256);
                WGPUBindGroupEntry e[2] = { WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT };
                e[0].binding = 0; e[0].buffer = r->scratch; e[0].offset = 0; e[0].size = r->scratch_cap;
                e[1].binding = 1; e[1].buffer = r->stream; e[1].offset = po; e[1].size = 16;
                WGPUBindGroupDescriptor bd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
                bd.layout = g_vw.count_bgl; bd.entryCount = 2; bd.entries = e;
                WGPUBindGroup bg = wgpuDeviceCreateBindGroup(g_vw.device, &bd);
                WGPUComputePassDescriptor cd = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
                WGPUComputePassEncoder pe = wgpuCommandEncoderBeginComputePass(r->enc, &cd);
                wgpuComputePassEncoderSetPipeline(pe, g_vw.count_pipe);
                wgpuComputePassEncoderSetBindGroup(pe, 0, bg, 0, NULL);
                wgpuComputePassEncoderDispatchWorkgroups(pe, (c->u.ind.count + 63) / 64, 1, 1);
                wgpuComputePassEncoderEnd(pe);
                wgpuComputePassEncoderRelease(pe);
                wgpuBindGroupRelease(bg);
            }
        }
    }
    (void)it;
}

static void begin_render_pass(replay* r, vw_rendering* rd)
{
    WGPURenderPassColorAttachment ca[8];
    WGPURenderPassDepthStencilAttachment da = WGPU_RENDER_PASS_DEPTH_STENCIL_ATTACHMENT_INIT;
    r->rp_w = r->rp_h = 0;
    for (uint32_t i = 0; i < rd->color_count; i++) {
        ca[i] = (WGPURenderPassColorAttachment)WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
        vw_view* v = rd->color[i].view;
        if (!v) continue;
        ca[i].view = vw_attachment_view(v);
        ca[i].loadOp = rd->color[i].load == VK_ATTACHMENT_LOAD_OP_LOAD ? WGPULoadOp_Load : WGPULoadOp_Clear;
        ca[i].storeOp = WGPUStoreOp_Store;
        ca[i].clearValue = rd->color[i].load == VK_ATTACHMENT_LOAD_OP_CLEAR ? clear_color(v->img->format, &rd->color[i].clear) : (WGPUColor){ 0, 0, 0, 0 };
        r->rp_w = v->img->width >> v->base_mip; r->rp_h = v->img->height >> v->base_mip;
    }
    WGPURenderPassDescriptor rp = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
    rp.colorAttachmentCount = rd->color_count;
    rp.colorAttachments = ca;
    if (rd->depth) {
        da.view = vw_attachment_view(rd->depth);
        da.depthLoadOp = rd->dload == VK_ATTACHMENT_LOAD_OP_LOAD ? WGPULoadOp_Load : WGPULoadOp_Clear;
        da.depthStoreOp = WGPUStoreOp_Store;
        da.depthClearValue = rd->dclear < 0 ? 0 : rd->dclear > 1 ? 1 : rd->dclear;
        if (vw_format_has_stencil(rd->depth->img->format)) { da.stencilLoadOp = WGPULoadOp_Clear; da.stencilStoreOp = WGPUStoreOp_Store; }
        rp.depthStencilAttachment = &da;
        if (!r->rp_w) { r->rp_w = rd->depth->img->width >> rd->depth->base_mip; r->rp_h = rd->depth->img->height >> rd->depth->base_mip; }
    }
    rp.timestampWrites = prof_writes(r, r->pass_label);
    r->rpass = wgpuCommandEncoderBeginRenderPass(r->enc, &rp);
    r->cur_rp = NULL;
}

static bool set_render_pipeline(replay* r)
{
    vw_pipeline* p = r->pipe[0];
    if (p && p->pending) vw_pipeline_ready(p);
    if (!p || !p->rp || g_vw_invalid[p->id & 0xffff]) return false;
    uint64_t mask = depth_mask(r, 0, p) | (r->pass_rw && p->frag_heap_ro ? VW_VAR_RW_PASS : 0);
    int v = vw_pipeline_variant(p, mask);
    WGPURenderPipeline rp = v >= 0 ? p->var[v].rp : p->rp;
    if (r->cur_rp != rp) { wgpuRenderPassEncoderSetPipeline(r->rpass, rp); r->cur_rp = rp; }
    return bind_all(r, 0, p, v);
}

/* ------------------------------------------------------------------ replay of one command buffer */
/* ------------------------------------------------------------------ GPU time and long submissions
   Windows resets the GPU when one submission runs longer than ~2 s (TDR); Chrome then restarts its GPU process and
   every page loses its WebGPU device ("device lost: unknown A valid external Instance reference no longer exists").
   Many short dispatches don't help: the limit is per submission (measured: 2.4 s in one submit is lost, the same work
   in 40 submits is not). vkweb measures the GPU time of what it submits (timestamp queries, read back without
   waiting; without them the time between submit and done) and splits a submission into chunks of about
   g_gt.chunk_ms, estimated from the measured GPU time per command; the runtime keeps fewer ticks per frame on top
   (web_main.c). Module.sgpuGpuSlow = k (?gpuslow=k) simulates a GPU k times slower: after each chunk's work one
   invocation spins for (k - 1) times its estimated GPU time. */
#define GT_SLOTS 64
#define GT_FRAMES 64
typedef struct gt_slot {
    WGPUBuffer map;          /* 48 bytes: the chunk's 6 timestamps */
    bool       busy, spun;
    uint32_t   tag, units, spin_iters;
    double     t_submit;     /* wall clock (no timestamp queries) */
} gt_slot;
static struct {
    bool     checked, ts;
    bool     marker_work;    /* passes without commands get no timestamps here (Metal): the markers dispatch a workgroup */
    WGPUComputePipeline nop_pipe;
    WGPUQuerySet qs;
    WGPUBuffer resolve;      /* GT_SLOTS x 256 bytes */
    gt_slot  s[GT_SLOTS];
    double   ms_per_unit;    /* moving average: real GPU ms per command */
    double   unit_peak;      /* recent largest ms per command of a chunk (decays) */
    double   chunk_ms;       /* chunk target (Module.sgpuChunkMs, default 40; 0 = one chunk per submission) */
    double   slow;           /* Module.sgpuGpuSlow (1 = off) */
    double   spin_ns;        /* ns per spin step (calibrated) */
    WGPUBuffer spin_params, spin_sink;
    WGPUBindGroup spin_bg; uint32_t spin_gen;
    uint32_t tag;            /* frame of the chunks submitted now (vkweb_frame_mark) */
    double   last_done;      /* wall clock of the last chunk done (no timestamp queries) */
    struct { uint32_t tag, pending, chunks; double ms, real, peak; } fr[GT_FRAMES];
    double   chunk_peak;     /* recent largest chunk (ms, decays) */
    double   frame_peak;     /* recent largest frame (ms, decays) */
    uint64_t chunks, splits, timed;
} g_gt;

EM_JS(double, vw_js_num_opt, (const char* name, double def), { var v = Module[UTF8ToString(name)]; return typeof v === "number" && isFinite(v) ? v : def; });

static void gt_init(void)
{
    if (g_gt.checked) return;
    g_gt.checked = true;
    g_gt.ms_per_unit = 0.02;
    g_gt.spin_ns = 20;
    g_gt.chunk_ms = vw_js_num_opt("sgpuChunkMs", 40);
    g_gt.slow = vw_js_num_opt("sgpuGpuSlow", 1);
    if (g_gt.slow < 1) g_gt.slow = 1;
    g_gt.ts = wgpuDeviceHasFeature(g_vw.device, WGPUFeatureName_TimestampQuery);
    if (g_gt.ts) {
        WGPUQuerySetDescriptor qd = WGPU_QUERY_SET_DESCRIPTOR_INIT;
        qd.type = WGPUQueryType_Timestamp;
        qd.count = GT_SLOTS * 6;
        g_gt.qs = wgpuDeviceCreateQuerySet(g_vw.device, &qd);
        WGPUBufferDescriptor bd = WGPU_BUFFER_DESCRIPTOR_INIT;
        bd.size = GT_SLOTS * 256;
        bd.usage = WGPUBufferUsage_QueryResolve | WGPUBufferUsage_CopySrc;
        g_gt.resolve = wgpuDeviceCreateBuffer(g_vw.device, &bd);
        g_gt.ts = g_gt.qs && g_gt.resolve;
    }
    if (g_gt.slow > 1) {
        WGPUBufferDescriptor bd = WGPU_BUFFER_DESCRIPTOR_INIT;
        bd.size = GT_SLOTS * 256;
        bd.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        g_gt.spin_params = wgpuDeviceCreateBuffer(g_vw.device, &bd);
        bd.size = 256;
        bd.usage = WGPUBufferUsage_Storage;
        g_gt.spin_sink = wgpuDeviceCreateBuffer(g_vw.device, &bd);
        vw_log("simulating a GPU %.0fx slower (?gpuslow)", g_gt.slow);
    }
}

static int gt_take(void)
{
    for (int i = 0; i < GT_SLOTS; i++) if (!g_gt.s[i].busy) { g_gt.s[i].busy = true; return i; }
    return -1;
}

/* a chunk's GPU time is known: real = its commands, total = with the simulated slowdown */
static void gt_result(gt_slot* s, double real, double total, double spin)
{
    g_gt.timed++;
    if (s->units && real >= 0) {
        double per = real / s->units;
        g_gt.ms_per_unit = g_gt.timed < 4 ? per : g_gt.ms_per_unit * 0.9 + per * 0.1;
        if (s->units >= 8) g_gt.unit_peak = per > g_gt.unit_peak * 0.995 ? per : g_gt.unit_peak * 0.995;
    }
    if (s->spin_iters && spin > 0.05) g_gt.spin_ns = g_gt.spin_ns * 0.7 + spin * 1e6 / s->spin_iters * 0.3;
    g_gt.chunk_peak = total > g_gt.chunk_peak * 0.995 ? total : g_gt.chunk_peak * 0.995;
    if (total > 1000) vw_log("one submission took %.0f ms of GPU time (%u commands)", total, s->units);
    uint32_t f = s->tag % GT_FRAMES;
    if (g_gt.fr[f].tag == s->tag && g_gt.fr[f].pending) {
        g_gt.fr[f].ms += total;
        g_gt.fr[f].real += real;
        if (total > g_gt.fr[f].peak) g_gt.fr[f].peak = total;
        if (!--g_gt.fr[f].pending) {
            double ms = g_gt.fr[f].ms;
            g_gt.frame_peak = ms > g_gt.frame_peak * 0.99 ? ms : g_gt.frame_peak * 0.99;
        }
    }
}

/* a chunk whose time is not known: its frame is not left waiting for it */
static void gt_unmeasured(gt_slot* s)
{
    uint32_t f = s->tag % GT_FRAMES;
    if (g_gt.fr[f].tag == s->tag && g_gt.fr[f].pending) { g_gt.fr[f].pending--; if (g_gt.fr[f].chunks) g_gt.fr[f].chunks--; }
}

/* a chunk's marker pass: where passes without commands get no timestamps (marker_work), one workgroup of nothing */
static void gt_marker(replay* r, uint32_t first)
{
    WGPUPassTimestampWrites tw = { .querySet = g_gt.qs, .beginningOfPassWriteIndex = first, .endOfPassWriteIndex = first + 1 };
    WGPUComputePassDescriptor d = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
    d.timestampWrites = &tw;
    WGPUComputePassEncoder cp = wgpuCommandEncoderBeginComputePass(r->enc, &d);
    if (g_gt.marker_work) {
        if (!g_gt.nop_pipe) {
            WGPUPipelineLayoutDescriptor pd = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
            WGPUPipelineLayout pl = wgpuDeviceCreatePipelineLayout(g_vw.device, &pd);
            WGPUComputePipelineDescriptor cd = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
            cd.layout = pl;
            cd.compute.module = wgsl_module("@compute @workgroup_size(1) fn main() { }\n");
            cd.compute.entryPoint = (WGPUStringView){ "main", 4 };
            g_gt.nop_pipe = wgpuDeviceCreateComputePipeline(g_vw.device, &cd);
            wgpuShaderModuleRelease(cd.compute.module);
            wgpuPipelineLayoutRelease(pl);
        }
        if (g_gt.nop_pipe) {
            wgpuComputePassEncoderSetPipeline(cp, g_gt.nop_pipe);
            wgpuComputePassEncoderDispatchWorkgroups(cp, 1, 1, 1);
        }
    }
    wgpuComputePassEncoderEnd(cp);
    wgpuComputePassEncoderRelease(cp);
}

static void gt_on_mapped(WGPUMapAsyncStatus st, WGPUStringView msg, void* u1, void* u2)
{
    (void)msg; (void)u2;
    gt_slot* s = &g_gt.s[(uintptr_t)u1];
    if (st == WGPUMapAsyncStatus_Success) {
        const uint64_t* t = wgpuBufferGetConstMappedRange(s->map, 0, 48);
        if (t) {
            /* 0: the chunk's start, 3: the end of its commands, 4..5: the spin (1, 2: the empty passes' other ends) */
            /* Nothing written at all: a backend that leaves out passes without commands (Metal: the chunk's two marker
               passes got no timestamps, and every GPU time read 0). From now on they dispatch one empty workgroup. */
            if (!t[0] && !t[3]) {
                if (!g_gt.marker_work) { g_gt.marker_work = true; vw_log("timestamps of empty passes are not written here: timing with one-workgroup passes"); }
                wgpuBufferUnmap(s->map);
                gt_unmeasured(s);
                s->busy = false;
                return;
            }
            double real = t[3] >= t[0] ? (double)(t[3] - t[0]) / 1e6 : -1;
            double spin = s->spun && t[5] >= t[4] ? (double)(t[5] - t[4]) / 1e6 : 0;
            double total = s->spun && t[5] >= t[0] ? (double)(t[5] - t[0]) / 1e6 : real;
            if (real < 0 || real > 60000) real = total = -1;   /* nonsense from the driver */
            if (real >= 0) gt_result(s, real, total, spin);
        }
        wgpuBufferUnmap(s->map);
    }
    s->busy = false;
}

static void gt_on_done(WGPUQueueWorkDoneStatus st, WGPUStringView msg, void* u1, void* u2)
{
    (void)st; (void)msg; (void)u2;
    gt_slot* s = &g_gt.s[(uintptr_t)u1];
    double now = emscripten_get_now();
    double start = s->t_submit > g_gt.last_done ? s->t_submit : g_gt.last_done;
    g_gt.last_done = now;
    gt_result(s, now - start, now - start, 0);
    s->busy = false;
}

/* the runtime's frame number for what is submitted from now on (web_main.c) */
void vkweb_frame_mark(uint32_t tag) { g_gt.tag = tag; }
/* the GPU time of a frame's submissions in ms once all are measured, else -1; *peak = its longest chunk */
double vkweb_frame_gpu_ms(uint32_t tag, double* peak)
{
    uint32_t f = tag % GT_FRAMES;
    if (g_gt.fr[f].tag != tag || g_gt.fr[f].pending || !g_gt.fr[f].chunks || tag == g_gt.tag) return -1;
    if (peak) *peak = g_gt.fr[f].peak;
    return g_gt.fr[f].ms;
}
/* 0 ms per command, 1 recent longest chunk (ms), 2 chunks, 3 splits, 4 timestamp queries, 5 simulated slowdown,
   6 recent longest frame (ms), 7 commands per chunk now */
static uint32_t gt_split_units(void);
double vkweb_gpu_stat(int i)
{
    switch (i) {
    case 0: return g_gt.ms_per_unit;
    case 1: return g_gt.chunk_peak;
    case 2: return (double)g_gt.chunks;
    case 3: return (double)g_gt.splits;
    case 4: return g_gt.ts ? 1 : 0;
    case 5: return g_gt.slow;
    case 6: return g_gt.frame_peak;
    case 7: return (double)gt_split_units();
    default: return 0;
    }
}

/* commands per chunk for about chunk_ms of GPU time (at the recent peak cost per command: heavy commands cluster) */
static uint32_t gt_split_units(void)
{
    if (g_gt.chunk_ms <= 0) return 0;
    double per = g_gt.ms_per_unit > g_gt.unit_peak * 0.5 ? g_gt.ms_per_unit : g_gt.unit_peak * 0.5;
    per *= g_gt.slow;
    if (per <= 0) per = 0.02;
    double n = g_gt.chunk_ms / per;
    if (g_gt.timed < 8) n = n < 512 ? n : 512;   /* nothing measured yet */
    return n < 16 ? 16 : n > 100000 ? 100000 : (uint32_t)n;
}

/* the start of a chunk: a fresh encoder; its first timestamp */
static void chunk_begin(replay* r)
{
    r->enc = wgpuDeviceCreateCommandEncoder(g_vw.device, NULL);
    r->chunk_units = 0;
    r->gt_slot = -1;
    gt_init();
    r->split_units = gt_split_units();
    int k = gt_take();
    if (k < 0) return;
    r->gt_slot = k;
    gt_slot* s = &g_gt.s[k];
    s->tag = g_gt.tag; s->units = 0; s->spun = false; s->spin_iters = 0;
    if (g_gt.ts) {
        /* both ends written: the web's webgpu.h bridge passes WGPU_QUERY_SET_INDEX_UNDEFINED on as an index */
        gt_marker(r, (uint32_t)k * 6);
    }
}

/* the end of a chunk's commands: its second timestamp, the simulated slowdown, the timestamps' copy out */
static void chunk_end_commands(replay* r)
{
    int k = r->gt_slot;
    if (k < 0) return;
    gt_slot* s = &g_gt.s[k];
    s->units = r->chunk_units;
    if (g_gt.ts) {
        gt_marker(r, (uint32_t)k * 6 + 2);
    }
    if (g_gt.slow > 1 && g_vw.spin_pipe && g_gt.spin_params && g_vw.heap && r->chunk_units) {
        double ms = (g_gt.slow - 1) * r->chunk_units * g_gt.ms_per_unit;
        double iters = ms * 1e6 / (g_gt.spin_ns > 1 ? g_gt.spin_ns : 1);
        /* dispatches of at most ~20 ms each, as a real GPU's commands are short */
        uint32_t n = (uint32_t)(ms / 20) + 1;
        uint32_t per = (uint32_t)(iters / n);
        if (per >= 16) {
            if (!g_gt.spin_bg || g_gt.spin_gen != g_vw.heap_generation) {
                if (g_gt.spin_bg) wgpuBindGroupRelease(g_gt.spin_bg);
                WGPUBindGroupEntry e[3] = { WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT };
                e[0].binding = 0; e[0].buffer = g_gt.spin_sink; e[0].size = 256;
                e[1].binding = 1; e[1].buffer = g_vw.heap; e[1].size = 256;
                e[2].binding = 2; e[2].buffer = g_gt.spin_params; e[2].size = 16;
                WGPUBindGroupDescriptor bgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
                bgd.layout = g_vw.spin_bgl; bgd.entryCount = 3; bgd.entries = e;
                g_gt.spin_bg = wgpuDeviceCreateBindGroup(g_vw.device, &bgd);
                g_gt.spin_gen = g_vw.heap_generation;
            }
            uint32_t p[4] = { per, 0, 0, 0 };
            wgpuQueueWriteBuffer(g_vw.queue, g_gt.spin_params, (uint64_t)k * 256, p, sizeof p);
            WGPUPassTimestampWrites tw = { .querySet = g_gt.qs, .beginningOfPassWriteIndex = (uint32_t)k * 6 + 4, .endOfPassWriteIndex = (uint32_t)k * 6 + 5 };
            WGPUComputePassDescriptor d = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
            if (g_gt.ts) d.timestampWrites = &tw;
            WGPUComputePassEncoder cp = wgpuCommandEncoderBeginComputePass(r->enc, &d);
            wgpuComputePassEncoderSetPipeline(cp, g_vw.spin_pipe);
            uint32_t dyn = (uint32_t)k * 256;
            wgpuComputePassEncoderSetBindGroup(cp, 0, g_gt.spin_bg, 1, &dyn);
            for (uint32_t i = 0; i < n; i++) wgpuComputePassEncoderDispatchWorkgroups(cp, 1, 1, 1);
            wgpuComputePassEncoderEnd(cp);
            wgpuComputePassEncoderRelease(cp);
            s->spun = true;
            s->spin_iters = per * n;
        }
    }
    if (g_gt.ts) {
        if (!s->map) {
            WGPUBufferDescriptor bd = WGPU_BUFFER_DESCRIPTOR_INIT;
            bd.size = 48;
            bd.usage = WGPUBufferUsage_MapRead | WGPUBufferUsage_CopyDst;
            s->map = wgpuDeviceCreateBuffer(g_vw.device, &bd);
        }
        wgpuCommandEncoderResolveQuerySet(r->enc, g_gt.qs, (uint32_t)k * 6, 6, g_gt.resolve, (uint64_t)k * 256);
        wgpuCommandEncoderCopyBufferToBuffer(r->enc, g_gt.resolve, (uint64_t)k * 256, s->map, 0, 48);
    }
}

/* after the chunk's submit: wait (without blocking) for its time */
static void chunk_after_submit(replay* r)
{
    g_gt.chunks++;
    int k = r->gt_slot;
    if (k < 0) return;
    gt_slot* s = &g_gt.s[k];
    uint32_t f = s->tag % GT_FRAMES;
    if (g_gt.fr[f].tag != s->tag) { memset(&g_gt.fr[f], 0, sizeof g_gt.fr[f]); g_gt.fr[f].tag = s->tag; }
    g_gt.fr[f].pending++;
    g_gt.fr[f].chunks++;
    if (g_gt.ts) {
        WGPUBufferMapCallbackInfo mi = WGPU_BUFFER_MAP_CALLBACK_INFO_INIT;
        mi.mode = WGPUCallbackMode_AllowSpontaneous;
        mi.callback = gt_on_mapped;
        mi.userdata1 = (void*)(uintptr_t)k;
        wgpuBufferMapAsync(s->map, WGPUMapMode_Read, 0, 48, mi);
    } else {
        s->t_submit = emscripten_get_now();
        WGPUQueueWorkDoneCallbackInfo wi = WGPU_QUEUE_WORK_DONE_CALLBACK_INFO_INIT;
        wi.mode = WGPUCallbackMode_AllowSpontaneous;
        wi.callback = gt_on_done;
        wi.userdata1 = (void*)(uintptr_t)k;
        wgpuQueueOnSubmittedWorkDone(g_vw.queue, wi);
    }
    r->gt_slot = -1;
}

/* the host memory a chunk reads goes to the GPU before it: small upload allocations (the changed span, all of them
   before the first chunk), the ranges of large ones the chunk's commands named, the arena (dispatch tables) */
static void upload_changes(vw_memory* m);
static void chunk_write_host(replay* r)
{
    if (r->chunk_index == 0) {
        vw_memory** ups;
        uint32_t nup = vw_uploads(&ups);
        for (uint32_t i = 0; i < nup; i++)
            if (ups[i]->size <= (1u << 20)) upload_changes(ups[i]);
    }
    for (uint32_t i = r->upload_sent; i < r->upload.n; i++) {
        if (r->upload.r[i].m->size <= (1u << 20)) continue;
        vw_memory* m = r->upload.r[i].m;
        uint64_t a = r->upload.r[i].off & ~(uint64_t)3;
        uint64_t e = ALIGN(r->upload.r[i].off + r->upload.r[i].size, 4);
        if (e > m->size) e = m->size & ~(uint64_t)3;
        if (e > a) wgpuQueueWriteBuffer(g_vw.queue, g_vw.heap, m->heap_off + a, m->shadow + a, (size_t)(e - a));
    }
    r->upload_sent = r->upload.n;
    uint64_t from = r->arena_sent & ~(uint64_t)3, to = ALIGN(r->arena_used, 4);
    if (to > from) wgpuQueueWriteBuffer(g_vw.queue, r->stream, from, r->arena + from, (size_t)(to - from));
    r->arena_sent = r->arena_used;
}

/* a long submission: what is recorded so far goes to the GPU now, the rest in a new chunk */
static void chunk_split(replay* r);

/* ?solo (Module.sgpuSolo): every compute dispatch is its own submission, named when it goes and when the GPU is done
   with it: the one that never comes back is the one that hangs the device */
EM_JS(int, vw_js_solo, (void), { return Module.sgpuSolo ? 1 : 0; });
static bool g_solo_done;
static void solo_done(WGPUQueueWorkDoneStatus st, WGPUStringView msg, void* u1, void* u2)
{
    (void)st; (void)msg; (void)u1; (void)u2;
    g_solo_done = true;
}
static void solo_after(replay* r, const vw_pipeline* p, uint32_t x, uint32_t y, uint32_t z)
{
    static int on = -1;
    static uint32_t n;
    if (on < 0) on = vw_js_solo();
    if (!on) return;
    chunk_split(r);
    r->cur_cp = NULL;
    vw_log("solo sent %u pipeline %u %s (%u %u %u)", ++n, p ? p->id : 0, p ? p->tag : "-", x, y, z);
    double t0 = emscripten_get_now();
    WGPUQueueWorkDoneCallbackInfo wi = WGPU_QUEUE_WORK_DONE_CALLBACK_INFO_INIT;
    wi.mode = WGPUCallbackMode_AllowSpontaneous;
    wi.callback = solo_done;
    g_solo_done = false;
    WGPUFutureWaitInfo f = { wgpuQueueOnSubmittedWorkDone(g_vw.queue, wi), 0 };
    while (!g_solo_done && wgpuInstanceWaitAny(g_vw.instance, 1, &f, UINT64_MAX) == WGPUWaitStatus_Success && !f.completed) { }
    if (emscripten_get_now() - t0 > 20) vw_log("solo slow %u: %.0f ms", n, emscripten_get_now() - t0);
}

static void chunk_split(replay* r)
{
    end_passes(r);
    chunk_end_commands(r);
    WGPUCommandBuffer cb = wgpuCommandEncoderFinish(r->enc, NULL);
    wgpuCommandEncoderRelease(r->enc);
    chunk_write_host(r);
    wgpuQueueSubmit(g_vw.queue, 1, &cb);
    wgpuCommandBufferRelease(cb);
    chunk_after_submit(r);
    g_gt.splits++;
    r->chunk_index++;
    chunk_begin(r);
}

/* ------------------------------------------------------------------ indirect bounds from what the GPU asked for
   An emulated indirect dispatch (vkweb_dispatch_bound) used to run the runtime's bound, its capacity (Terryball:
   2048 workgroups per pair kernel for 131072 pairs, ~160 dispatches a tick, whatever the real counts). Shaders made by
   spvweb now loop over the indirect count ("//@ indirect loop"), so any dispatch size is right; IND_WGSL keeps a
   high-water mark of the x count per tracked argument slot, read back every few submissions without waiting, and the
   dispatch runs about that many workgroups (a power of two, at least IND_MIN, at most the bound). A sudden rise only
   costs speed until the next read back. Module.sgpuIndBound: "cap" = always the bound, a number = that many. */
#define IND_TRACK 256
#define IND_MIN 64
static struct {
    bool     checked;
    int      mode;            /* 0 high-water marks, 1 always the bound, 2 fixed */
    uint32_t fixed;
    uint32_t key[IND_TRACK];  /* heap word of the arguments + 1 */
    uint32_t hist[IND_TRACK][4];
    uint32_t seen[IND_TRACK]; /* read backs that saw it */
    uint32_t n, reads, submits;
    WGPUBuffer hwm, map;
    bool     pending;
} g_ind;

EM_JS(double, vw_js_ind_mode, (void), { var v = Module.sgpuIndBound; return v === "cap" ? -1 : typeof v === "number" && v > 0 ? v : 0; });

static void ind_init(void)
{
    if (g_ind.checked) return;
    g_ind.checked = true;
    double m = vw_js_ind_mode();
    g_ind.mode = m < 0 ? 1 : m > 0 ? 2 : 0;
    g_ind.fixed = m > 0 ? (uint32_t)m : 0;
    WGPUBufferDescriptor bd = WGPU_BUFFER_DESCRIPTOR_INIT;
    bd.size = IND_TRACK * 4;
    bd.usage = WGPUBufferUsage_Storage | WGPUBufferUsage_CopySrc | WGPUBufferUsage_CopyDst;
    g_ind.hwm = wgpuDeviceCreateBuffer(g_vw.device, &bd);
    bd.usage = WGPUBufferUsage_MapRead | WGPUBufferUsage_CopyDst;
    g_ind.map = wgpuDeviceCreateBuffer(g_vw.device, &bd);
}

/* the tracked slot of an argument address (-1: table full) */
static int ind_track_of(uint32_t word)
{
    uint32_t h = (word * 2654435761u) % IND_TRACK;
    for (uint32_t i = 0; i < IND_TRACK; i++) {
        uint32_t k = (h + i) % IND_TRACK;
        if (g_ind.key[k] == word + 1) return (int)k;
        if (!g_ind.key[k]) { if (g_ind.n >= IND_TRACK * 3 / 4) return -1; g_ind.key[k] = word + 1; g_ind.n++; return (int)k; }
    }
    return -1;
}

static uint32_t ind_bound(int k, uint32_t cap)
{
    if (g_ind.mode == 1) return cap;
    if (g_ind.mode == 2) return g_ind.fixed < cap ? g_ind.fixed : cap;
    uint32_t want = cap < 256 ? cap : 256;   /* not seen yet */
    if (k >= 0 && g_ind.seen[k]) {
        uint32_t h = 0;
        for (int i = 0; i < 4; i++) if (g_ind.hist[k][i] > h) h = g_ind.hist[k][i];
        h += h / 4;
        want = IND_MIN;
        while (want < h && want < 0x80000000u) want <<= 1;
    }
    return want < cap ? want : cap;
}

static void ind_on_mapped(WGPUMapAsyncStatus st, WGPUStringView msg, void* u1, void* u2)
{
    (void)msg; (void)u1; (void)u2;
    if (st == WGPUMapAsyncStatus_Success) {
        const uint32_t* m = wgpuBufferGetConstMappedRange(g_ind.map, 0, IND_TRACK * 4);
        if (m) {
            uint32_t slot = g_ind.reads++ % 4;
            for (int k = 0; k < IND_TRACK; k++) if (g_ind.key[k]) { g_ind.hist[k][slot] = m[k]; if (g_ind.seen[k] < 1000000) g_ind.seen[k]++; }
        }
        wgpuBufferUnmap(g_ind.map);
    }
    g_ind.pending = false;
}

/* every few submissions (last chunk): the marks to the map buffer, then zero (a new window) */
static void ind_read_back(replay* r, bool* map_after)
{
    *map_after = false;
    if (!g_ind.hwm || g_ind.pending || g_ind.mode != 0 || (g_ind.submits++ % 4)) return;
    wgpuCommandEncoderCopyBufferToBuffer(r->enc, g_ind.hwm, 0, g_ind.map, 0, IND_TRACK * 4);
    wgpuCommandEncoderClearBuffer(r->enc, g_ind.hwm, 0, IND_TRACK * 4);
    g_ind.pending = true;
    *map_after = true;
}

static void ind_map(void)
{
    WGPUBufferMapCallbackInfo mi = WGPU_BUFFER_MAP_CALLBACK_INFO_INIT;
    mi.mode = WGPUCallbackMode_AllowSpontaneous;
    mi.callback = ind_on_mapped;
    wgpuBufferMapAsync(g_ind.map, WGPUMapMode_Read, 0, IND_TRACK * 4, mi);
}

static void replay_cmds(replay* r, vw_cmdbuf* cb)
{
    vw_cmd* cmds = cb->cmds;
    r->patch = realloc(r->patch, (cb->count + 1) * sizeof *r->patch);
    r->patch2 = realloc(r->patch2, (cb->count + 1) * sizeof *r->patch2);
    r->patch3 = realloc(r->patch3, (cb->count + 1) * sizeof *r->patch3);
    for (uint32_t i = 0; i < cb->count; i++) {
        vw_cmd* c = &cmds[i];
        /* a long submission: split between passes */
        if (r->split_units && r->chunk_units >= r->split_units && !r->rpass) chunk_split(r);
        switch (c->kind) {
        case VC_DISPATCH: case VC_DISPATCH_INDIRECT: case VC_DRAW: case VC_DRAW_INDEXED: case VC_DRAW_INDIRECT:
        case VC_DRAW_INDEXED_INDIRECT: case VC_DRAW_INDEXED_INDIRECT_COUNT: case VC_COPY_BUFFER: case VC_COPY_BUF_TO_IMG:
        case VC_COPY_IMG_TO_BUF: case VC_COPY_IMAGE: case VC_BLIT: case VC_CLEAR_COLOR: case VC_FILL:
            r->chunk_units++;
            break;
        default: break;
        }
        switch (c->kind) {
        case VC_BIND_PIPELINE:
            r->pipe[c->bind_point] = c->u.pipeline;
            break;
        case VC_PUSH_DESC: {
            uint32_t set = c->u.pd.set;
            if (set >= VW_MAX_SETS) break;
            for (uint32_t k = 0; k < c->u.pd.count; k++) {
                uint32_t b = c->u.pd.binding[k], e = c->u.pd.element[k];
                if (b >= VW_MAX_BINDINGS || e >= 4) continue;
                r->pstore[c->bind_point][set][b][e] = c->u.pd.d[k];
                r->pdesc[c->bind_point][set][b] = &r->pstore[c->bind_point][set][b][0];
            }
            break;
        }
        case VC_PUSH_CONST:
            if (c->u.pc.offset < VW_TABLE_PUSH_BYTES) {
                uint32_t n = c->u.pc.size;
                if (c->u.pc.offset + n > VW_TABLE_PUSH_BYTES) n = VW_TABLE_PUSH_BYTES - c->u.pc.offset;
                memcpy(r->push + c->u.pc.offset, c->u.pc.data, n);
            }
            break;
        case VC_BIND_SETS:
            for (uint32_t k = 0; k < c->u.bs.count && c->u.bs.first + k < VW_MAX_SETS; k++) r->sets[c->bind_point][c->u.bs.first + k] = c->u.bs.sets[k];
            break;
        case VC_DISPATCH: case VC_DISPATCH_INDIRECT: {
            vw_pipeline* p = r->pipe[1];
            if (p && p->pending) vw_pipeline_ready(p);
            if (!p || !p->cp || g_vw_invalid[p->id & 0xffff]) break;
            uint64_t ind = 0;
            if (r->prof) end_passes(r);
            const uint32_t* bd = c->u.ind.bound;
            if (c->kind == VC_DISPATCH_INDIRECT && bd[0] && bd[1] && bd[2] && p->meta.indirect) {
                /* emulated (vkweb_dispatch_bound): the counts into the table slot, then a direct dispatch of the bound */
                uint64_t src = vw_buffer_heap(c->u.ind.buf) + c->u.ind.off;
                ind_init();
                int track = ind_track_of((uint32_t)(src >> 2));
                r->ind_src = (uint32_t)(src >> 2) + 1;
                r->ind_track = track >= 0 ? (uint32_t)track + 1 : 0;
                uint32_t mx = g_vw.limits.maxComputeWorkgroupsPerDimension;
                uint32_t gx = p->meta.indirect_loop ? ind_bound(track, bd[0]) : bd[0];
                if (gx > mx) gx = mx;
                r->disp[0] = gx;
                uint32_t dyn = table_slot(r, 1, p);
                r->disp[0] = 0;
                r->ind_src = 0;
                r->ind_track = 0;
                if (!r->ind_bg) {
                    WGPUBindGroupEntry e[3] = { WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT };
                    e[0].binding = 0; e[0].buffer = g_vw.heap; e[0].offset = 0; e[0].size = g_vw.heap_size;
                    e[1].binding = 1; e[1].buffer = r->stream; e[1].offset = 0; e[1].size = VW_TABLE_BYTES;
                    e[2].binding = 2; e[2].buffer = g_ind.hwm; e[2].offset = 0; e[2].size = IND_TRACK * 4;
                    WGPUBindGroupDescriptor bgd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
                    bgd.layout = g_vw.ind_bgl; bgd.entryCount = 3; bgd.entries = e;
                    r->ind_bg = wgpuDeviceCreateBindGroup(g_vw.device, &bgd);
                }
                ensure_cpass_for(r, p->id);
                wgpuComputePassEncoderSetPipeline(r->cpass, g_vw.ind_pipe);
                wgpuComputePassEncoderSetBindGroup(r->cpass, 0, r->ind_bg, 1, &dyn);
                wgpuComputePassEncoderDispatchWorkgroups(r->cpass, 1, 1, 1);
                int v = vw_pipeline_variant(p, depth_mask(r, 1, p));
                WGPUComputePipeline cp = v >= 0 ? p->var[v].cp : p->cp;
                wgpuComputePassEncoderSetPipeline(r->cpass, cp);
                r->cur_cp = cp;
                if (!bind_all_at(r, 1, p, v, dyn)) break;
                wgpuComputePassEncoderDispatchWorkgroups(r->cpass, gx, bd[1] < mx ? bd[1] : mx, bd[2] < mx ? bd[2] : mx);
                break;
            }
            if (c->kind == VC_DISPATCH_INDIRECT) {
                uint64_t src = vw_buffer_heap(c->u.ind.buf) + c->u.ind.off;
                ind = scratch_take(r, 12);
                if (r->scratch_used > r->scratch_cap) break;
                if (!r->args_bg) {
                    WGPUBindGroupEntry e[3] = { WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT, WGPU_BIND_GROUP_ENTRY_INIT };
                    e[0].binding = 0; e[0].buffer = g_vw.heap; e[0].offset = 0; e[0].size = g_vw.heap_size;
                    e[1].binding = 1; e[1].buffer = r->scratch; e[1].offset = 0; e[1].size = r->scratch_cap;
                    e[2].binding = 2; e[2].buffer = r->stream; e[2].offset = 0; e[2].size = 16;
                    WGPUBindGroupDescriptor bd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
                    bd.layout = g_vw.args_bgl; bd.entryCount = 3; bd.entries = e;
                    r->args_bg = wgpuDeviceCreateBindGroup(g_vw.device, &bd);
                }
                uint32_t params[4] = { (uint32_t)(src >> 2), (uint32_t)(ind >> 2), 3, 0 };
                uint32_t po = (uint32_t)arena_put(r, params, sizeof params, 256);
                ensure_cpass_for(r, p->id);
                wgpuComputePassEncoderSetPipeline(r->cpass, g_vw.args_pipe);
                wgpuComputePassEncoderSetBindGroup(r->cpass, 0, r->args_bg, 1, &po);
                wgpuComputePassEncoderDispatchWorkgroups(r->cpass, 1, 1, 1);
                r->cur_cp = NULL;
            }
            ensure_cpass_for(r, p->id);
            int v = vw_pipeline_variant(p, depth_mask(r, 1, p));
            WGPUComputePipeline cp = v >= 0 ? p->var[v].cp : p->cp;
            if (r->cur_cp != cp) { wgpuComputePassEncoderSetPipeline(r->cpass, cp); r->cur_cp = cp; }
            if (c->kind == VC_DISPATCH) { r->disp[0] = c->u.dispatch.x; r->disp[1] = c->u.dispatch.y; r->disp[2] = c->u.dispatch.z; r->disp_direct = true; }
            bool bound = bind_all(r, 1, p, v);
            r->disp[0] = r->disp[1] = r->disp[2] = 0;
            r->disp_direct = false;
            if (!bound) break;
            if (c->kind == VC_DISPATCH) wgpuComputePassEncoderDispatchWorkgroups(r->cpass, c->u.dispatch.x, c->u.dispatch.y, c->u.dispatch.z);
            else wgpuComputePassEncoderDispatchWorkgroupsIndirect(r->cpass, r->scratch, ind);
            solo_after(r, p, c->kind == VC_DISPATCH ? c->u.dispatch.x : 0, c->kind == VC_DISPATCH ? c->u.dispatch.y : 0, c->kind == VC_DISPATCH ? c->u.dispatch.z : 0);
            break;
        }
        case VC_BEGIN_RENDERING: {
            end_passes(r);
            uint32_t e = i + 1;
            while (e < cb->count && cmds[e].kind != VC_END_RENDERING) e++;
            prepare_render_pass(r, cmds, i + 1, e);
            begin_render_pass(r, c->u.rendering);
            break;
        }
        case VC_END_RENDERING:
            if (r->rpass) { wgpuRenderPassEncoderEnd(r->rpass); wgpuRenderPassEncoderRelease(r->rpass); r->rpass = NULL; }
            r->pass_rw = false;
            solo_after(r, r->pipe[0], 9999, 0, 0);
            break;
        case VC_VIEWPORT:
            if (r->rpass) {
                float x = c->u.vp.x, y = c->u.vp.y, w = c->u.vp.w, h = c->u.vp.h;
                if (x + w > (float)r->rp_w) w = (float)r->rp_w - x;
                if (y + h > (float)r->rp_h) h = (float)r->rp_h - y;
                if (w > 0 && h > 0) wgpuRenderPassEncoderSetViewport(r->rpass, x, y, w, h, c->u.vp.mind, c->u.vp.maxd);
            }
            break;
        case VC_SCISSOR:
            if (r->rpass) {
                uint32_t x = (uint32_t)(c->u.sc.x < 0 ? 0 : c->u.sc.x), y = (uint32_t)(c->u.sc.y < 0 ? 0 : c->u.sc.y);
                uint32_t w = c->u.sc.w, h = c->u.sc.h;
                if (x > r->rp_w) x = r->rp_w;
                if (y > r->rp_h) y = r->rp_h;
                if (x + w > r->rp_w) w = r->rp_w - x;
                if (y + h > r->rp_h) h = r->rp_h - y;
                wgpuRenderPassEncoderSetScissorRect(r->rpass, x, y, w, h);
            }
            break;
        case VC_BIND_INDEX:
            r->index_buf = c->u.index.buf; r->index_off = c->u.index.off; r->index_type = c->u.index.type;
            break;
        case VC_DRAW:
            if (r->rpass && set_render_pipeline(r)) wgpuRenderPassEncoderDraw(r->rpass, c->u.draw.vcount, c->u.draw.icount, c->u.draw.first, c->u.draw.first_inst);
            break;
        case VC_DRAW_INDEXED:
            if (r->rpass && r->patch[i] != UINT64_MAX && set_render_pipeline(r)) {
                wgpuRenderPassEncoderSetIndexBuffer(r->rpass, r->scratch, r->index_type == VK_INDEX_TYPE_UINT16 ? WGPUIndexFormat_Uint16 : WGPUIndexFormat_Uint32,
                                                    r->patch[i], (r->index_buf->size - r->index_off + 3) & ~(uint64_t)3);
                wgpuRenderPassEncoderDrawIndexed(r->rpass, c->u.draw.vcount, c->u.draw.icount, c->u.draw.first, c->u.draw.vofs, c->u.draw.first_inst);
            }
            break;
        case VC_DRAW_INDIRECT:
            if (r->rpass && r->patch[i] != UINT64_MAX && set_render_pipeline(r))
                for (uint32_t k = 0; k < c->u.ind.count; k++) wgpuRenderPassEncoderDrawIndirect(r->rpass, r->scratch, r->patch[i] + (uint64_t)k * c->u.ind.stride);
            break;
        case VC_DRAW_INDEXED_INDIRECT: case VC_DRAW_INDEXED_INDIRECT_COUNT:
            if (r->rpass && r->patch[i] != UINT64_MAX && r->patch3[i] != UINT64_MAX && r->index_buf && set_render_pipeline(r)) {
                wgpuRenderPassEncoderSetIndexBuffer(r->rpass, r->scratch, r->index_type == VK_INDEX_TYPE_UINT16 ? WGPUIndexFormat_Uint16 : WGPUIndexFormat_Uint32,
                                                    r->patch3[i], ALIGN(r->index_buf->size - r->index_off, 4));
                if (c->kind == VC_DRAW_INDEXED_INDIRECT_COUNT && g_vw.multi_draw)
                    wgpuRenderPassEncoderMultiDrawIndexedIndirect(r->rpass, r->scratch, r->patch[i], c->u.ind.count, r->scratch, r->patch2[i]);
                else
                    for (uint32_t k = 0; k < c->u.ind.count; k++) wgpuRenderPassEncoderDrawIndexedIndirect(r->rpass, r->scratch, r->patch[i] + (uint64_t)k * c->u.ind.stride);
            }
            break;
        case VC_COPY_BUFFER:
            end_passes(r);
            for (uint32_t k = 0; k < c->u.cb.n; k++) {
                const VkBufferCopy* g = &c->u.cb.r[k];
                note_read(r, c->u.cb.src, g->srcOffset, g->size);
                if (c->u.cb.dst->mem && c->u.cb.dst->mem->type == VW_MEM_READBACK) {
                    /* into the readback region without a round trip through the destination's heap range, but as the
                       source is NOW: the regions are gathered after the submission's last command, and what follows
                       this copy may write the source again (the game zeroes the event ring's count right after
                       copying the ring: read at the end, every frame's events came back as none). So the bytes
                       are put aside in the scratch buffer here. */
                    uint64_t src = vw_buffer_heap(c->u.cb.src) + g->srcOffset, shift = src & 3;
                    uint64_t bytes = ALIGN(g->size + shift, 4);
                    uint64_t at = scratch_take(r, bytes);
                    uint32_t before = r->rb_n;
                    note_write(r, c->u.cb.dst, g->dstOffset, g->size);
                    if (r->rb_n == before) continue;
                    if (r->scratch_used > r->scratch_cap) { r->rb[r->rb_n - 1].src_off = src; continue; }   /* (logged) as it will be at the end */
                    wgpuCommandEncoderCopyBufferToBuffer(r->enc, g_vw.heap, src - shift, r->scratch, at, bytes);
                    r->rb[r->rb_n - 1].src_off = at + shift;
                    r->rb[r->rb_n - 1].from_heap = false;
                } else {
                    copy_heap(r, vw_buffer_heap(c->u.cb.src) + g->srcOffset, vw_buffer_heap(c->u.cb.dst) + g->dstOffset, g->size);
                }
            }
            break;
        case VC_COPY_BUF_TO_IMG: end_passes(r); do_copy_buf_to_img(r, c); break;
        case VC_COPY_IMG_TO_BUF: end_passes(r); do_copy_img_to_buf(r, c); break;
        case VC_COPY_IMAGE:
            end_passes(r);
            for (uint32_t k = 0; k < c->u.ci.n; k++) {
                const VkImageCopy* g = &c->u.ci.r[k];
                WGPUTexelCopyTextureInfo s = tex_info(c->u.ci.src, &g->srcSubresource, g->srcOffset);
                WGPUTexelCopyTextureInfo d = tex_info(c->u.ci.dst, &g->dstSubresource, g->dstOffset);
                WGPUExtent3D ext = { g->extent.width, g->extent.height, c->u.ci.src->type == VK_IMAGE_TYPE_3D ? g->extent.depth : g->srcSubresource.layerCount };
                /* block-compressed: whole 4x4 blocks (a small mip's one block is wider than the mip) */
                if (c->u.ci.src->bc_soft) { if (g->srcSubresource.mipLevel < c->u.ci.src->mip_shift || !c->u.ci.dst->bc_soft) continue; }   /* decoded: plain texels, the mips this device keeps */
                else if (vw_block_bytes(c->u.ci.src->format)) { ext.width = (ext.width + 3u) & ~3u; ext.height = (ext.height + 3u) & ~3u; }
                wgpuCommandEncoderCopyTextureToTexture(r->enc, &s, &d, &ext);
            }
            break;
        case VC_BLIT: end_passes(r); do_blit(r, c); break;
        case VC_CLEAR_COLOR: end_passes(r); do_clear(r, c); break;
        case VC_FILL: end_passes(r); do_fill(r, c->u.fill.buf, c->u.fill.off, c->u.fill.size, c->u.fill.value); break;
        case VC_NOTE_WRITE: note_write(r, c->u.fill.buf, c->u.fill.off, c->u.fill.size); break;
        case VC_UPDATE: {
            end_passes(r);
            uint64_t sz = ALIGN(c->u.fill.size, 4);
            uint64_t off = arena_put(r, c->u.fill.data, c->u.fill.size, 256);
            if (sz > c->u.fill.size) arena_put(r, NULL, 0, 1), r->arena_used = off + sz;
            wgpuCommandEncoderCopyBufferToBuffer(r->enc, r->stream, off, g_vw.heap, vw_buffer_heap(c->u.fill.buf) + c->u.fill.off, sz);
            note_write(r, c->u.fill.buf, c->u.fill.off, c->u.fill.size);
            break;
        }
        }
    }
    end_passes(r);
    if (r->rpass) { wgpuRenderPassEncoderEnd(r->rpass); wgpuRenderPassEncoderRelease(r->rpass); r->rpass = NULL; }
    if (r->args_bg) { wgpuBindGroupRelease(r->args_bg); r->args_bg = NULL; }
    if (r->ind_bg) { wgpuBindGroupRelease(r->ind_bg); r->ind_bg = NULL; }
}

/* upper bounds of what a submission needs in the stream / scratch / map buffers */
static void measure(const VkSubmitInfo2* si, uint32_t n, uint64_t* stream, uint64_t* scratch)
{
    uint64_t st = 0, sc = 0;
    vw_buffer* ib = NULL; VkDeviceSize ioff = 0;
    for (uint32_t s = 0; s < n; s++) {
        for (uint32_t k = 0; k < si[s].commandBufferInfoCount; k++) {
            vw_cmdbuf* cb = (vw_cmdbuf*)si[s].pCommandBufferInfos[k].commandBuffer;
            for (uint32_t i = 0; i < cb->count; i++) {
                vw_cmd* c = &cb->cmds[i];
                switch (c->kind) {
                case VC_DISPATCH: case VC_DRAW: case VC_DRAW_INDEXED: case VC_DRAW_INDIRECT: case VC_DRAW_INDEXED_INDIRECT:
                case VC_DRAW_INDEXED_INDIRECT_COUNT: case VC_DISPATCH_INDIRECT:
                    st += VW_TABLE_BYTES + 256;
                    break;
                default: break;
                }
                switch (c->kind) {
                case VC_BIND_INDEX: ib = c->u.index.buf; ioff = c->u.index.off; break;
                case VC_DISPATCH_INDIRECT: sc += 256; st += 256; break;   /* + the ARGS_WGSL parameters */
                case VC_DRAW_INDEXED: if (ib) sc += ALIGN(ib->size - ioff, 256); break;
                case VC_DRAW_INDIRECT: case VC_DRAW_INDEXED_INDIRECT: case VC_DRAW_INDEXED_INDIRECT_COUNT:
                    sc += ALIGN((uint64_t)c->u.ind.stride * c->u.ind.count + 20, 256) + 256;
                    if (ib) sc += ALIGN(ib->size - ioff, 256);
                    break;
                case VC_COPY_BUFFER: for (uint32_t g = 0; g < c->u.cb.n; g++) sc += ALIGN(c->u.cb.r[g].size + 4, 256); break;
                case VC_COPY_BUF_TO_IMG: case VC_COPY_IMG_TO_BUF: {
                    uint32_t tb = vw_texel_bytes(c->u.bi.img->format);
                    for (uint32_t g = 0; g < c->u.bi.n; g++) {
                        const VkBufferImageCopy* x = &c->u.bi.r[g];
                        uint64_t layers = c->u.bi.img->type == VK_IMAGE_TYPE_3D ? x->imageExtent.depth : x->imageSubresource.layerCount;
                        uint64_t b = ALIGN((uint64_t)x->imageExtent.width * tb, 256) * x->imageExtent.height * layers + 256;
                        if (c->kind == VC_COPY_BUF_TO_IMG) st += b; else sc += b;
                    }
                    break;
                }
                case VC_BLIT: st += 256 * (uint64_t)c->u.blit.n * 8; break;
                case VC_FILL: st += 256; break;
                case VC_UPDATE: st += ALIGN(c->u.fill.size, 256) + 256; break;
                default: break;
                }
            }
        }
    }
    *stream = st + 256;
    *scratch = sc + 256;
}

/* ------------------------------------------------------------------ submission */
static vw_submit_rec* new_submit(void)
{
    vw_device* d = &g_vw;
    for (uint32_t i = 0; i < d->sub_count; i++) if (!d->subs[i].used) { memset(&d->subs[i], 0, sizeof d->subs[i]); d->subs[i].used = true; return &d->subs[i]; }
    if (d->sub_count + 1 > d->sub_cap) {
        d->sub_cap = d->sub_cap ? d->sub_cap * 2 : 16;
        d->subs = realloc(d->subs, d->sub_cap * sizeof *d->subs);
    }
    vw_submit_rec* r = &d->subs[d->sub_count++];
    memset(r, 0, sizeof *r);
    r->used = true;
    return r;
}

static void retire(vw_submit_rec* s)
{
    if (!s->used || !s->work_done || (s->has_map && !s->map_done)) return;
    if (s->signal_value > g_vw.timeline_completed) {
        /* timeline values complete in order */
        bool older_pending = false;
        for (uint32_t i = 0; i < g_vw.sub_count; i++) {
            vw_submit_rec* o = &g_vw.subs[i];
            if (o != s && o->used && o->signal_value && o->signal_value < s->signal_value) older_pending = true;
        }
        if (!older_pending) g_vw.timeline_completed = s->signal_value;
        else return;
    }
    free(s->regions);
    s->regions = NULL;
    s->used = false;
    /* newer finished submissions may retire now */
    for (uint32_t i = 0; i < g_vw.sub_count; i++) {
        vw_submit_rec* o = &g_vw.subs[i];
        if (o->used && o->work_done && (!o->has_map || o->map_done)) { retire(o); break; }
    }
}

static void on_work_done(WGPUQueueWorkDoneStatus st, WGPUStringView msg, void* u1, void* u2)
{
    (void)st; (void)msg; (void)u2;
    vw_submit_rec* s = &g_vw.subs[(uintptr_t)u1];
    s->work_done = true;
    retire(s);
}

static void on_mapped(WGPUMapAsyncStatus st, WGPUStringView msg, void* u1, void* u2)
{
    (void)msg; (void)u2;
    vw_submit_rec* s = &g_vw.subs[(uintptr_t)u1];
    if (st == WGPUMapAsyncStatus_Success) {
        const uint8_t* src = wgpuBufferGetConstMappedRange(s->mapbuf, 0, (size_t)s->mapbuf_size);
        for (uint32_t i = 0; src && i < s->region_count; i++) {
            vw_rb_region* g = &s->regions[i];
            if (!g->mem || !g->mem->shadow) continue;
            for (uint32_t y = 0; y < g->rows; y++) {
                uint64_t d = g->mem_off + (uint64_t)y * g->dst_pitch;
                if (d + g->row_bytes > g->mem->size) break;
                memcpy(g->mem->shadow + d, src + g->map_off + (uint64_t)y * g->pitch, g->row_bytes);
            }
        }
        if (s->prof_n) {
            const uint64_t* t = (const uint64_t*)g_prof_mem.shadow;
            for (uint32_t i = 0; i < s->prof_n; i++) {
                double ns = t[2 * i + 1] > t[2 * i] ? (double)(t[2 * i + 1] - t[2 * i]) : 0;
                uint32_t l = s->prof_labels[i] < 8192 ? s->prof_labels[i] : 0;
                g_prof[l].ns += ns; g_prof[l].n++;
                g_prof_frame_ns += ns;
            }
            g_prof_submits++;
            free(s->prof_labels); s->prof_labels = NULL; s->prof_n = 0;
        }
        wgpuBufferUnmap(s->mapbuf);
        vw_put_mapbuf(s->mapbuf, s->mapbuf_size);
    } else {
        wgpuBufferRelease(s->mapbuf);
    }
    s->mapbuf = NULL;
    s->map_done = true;
    retire(s);
}

/* memory being freed: pending readbacks into it are dropped */
void vw_forget_memory(vw_memory* m)
{
    for (uint32_t i = 0; i < g_vw.sub_count; i++) {
        vw_submit_rec* s = &g_vw.subs[i];
        if (!s->used) continue;
        for (uint32_t k = 0; k < s->region_count; k++) if (s->regions[k].mem == m) s->regions[k].mem = NULL;
    }
}

static replay g_r;
static range_list g_hostmem_dummy;

/* swapchain images a submission uses get their canvas texture now (same task as the submit) */
static void resolve_swapchains(const VkSubmitInfo2* si, uint32_t n)
{
    for (uint32_t s = 0; s < n; s++)
        for (uint32_t k = 0; k < si[s].commandBufferInfoCount; k++) {
            vw_cmdbuf* cb = (vw_cmdbuf*)si[s].pCommandBufferInfos[k].commandBuffer;
            for (uint32_t i = 0; i < cb->count; i++) {
                vw_cmd* c = &cb->cmds[i];
                switch (c->kind) {
                case VC_BLIT: vw_swapchain_resolve(c->u.blit.dst); vw_swapchain_resolve(c->u.blit.src); break;
                case VC_COPY_IMAGE: vw_swapchain_resolve(c->u.ci.dst); vw_swapchain_resolve(c->u.ci.src); break;
                case VC_CLEAR_COLOR: vw_swapchain_resolve(c->u.clear.img); break;
                case VC_COPY_BUF_TO_IMG: case VC_COPY_IMG_TO_BUF: vw_swapchain_resolve(c->u.bi.img); break;
                case VC_BEGIN_RENDERING:
                    for (uint32_t a = 0; a < c->u.rendering->color_count; a++)
                        if (c->u.rendering->color[a].view) vw_swapchain_resolve(c->u.rendering->color[a].view->img);
                    break;
                default: break;
                }
            }
        }
}

/* a small upload allocation: the span of words that changed since it was last sent (whole the first time). Sending
   every small allocation whole before every submission cost seconds while loading (thousands of submissions) and
   bandwidth every frame. */
static void upload_changes(vw_memory* m)
{
    size_t n = (size_t)(m->size & ~(uint64_t)3);
    if (!n) return;
    if (!m->sent) {
        m->sent = malloc(n);
        if (!m->sent) { wgpuQueueWriteBuffer(g_vw.queue, g_vw.heap, m->heap_off, m->shadow, n); return; }
        memcpy(m->sent, m->shadow, n);
        wgpuQueueWriteBuffer(g_vw.queue, g_vw.heap, m->heap_off, m->shadow, n);
        return;
    }
    const uint32_t* a = (const uint32_t*)m->shadow;
    const uint32_t* b = (const uint32_t*)m->sent;
    size_t w = n / 4, lo = 0, hi = w;
    while (lo < w && a[lo] == b[lo]) lo++;
    if (lo == w) return;
    while (hi > lo && a[hi - 1] == b[hi - 1]) hi--;
    memcpy(m->sent + lo * 4, m->shadow + lo * 4, (hi - lo) * 4);
    wgpuQueueWriteBuffer(g_vw.queue, g_vw.heap, m->heap_off + lo * 4, m->shadow + lo * 4, (hi - lo) * 4);
}

VkResult vw_submit(uint32_t count, const VkSubmitInfo2* si)
{
    replay* r = &g_r;
    /* pipelines still compiling: wait now, before taking the canvas texture (which expires when the page yields) */
    for (uint32_t s = 0; s < count; s++)
        for (uint32_t k = 0; k < si[s].commandBufferInfoCount; k++) {
            vw_cmdbuf* cb = (vw_cmdbuf*)si[s].pCommandBufferInfos[k].commandBuffer;
            for (uint32_t i = 0; i < cb->count; i++)
                if (cb->cmds[i].kind == VC_BIND_PIPELINE && cb->cmds[i].u.pipeline && cb->cmds[i].u.pipeline->pending) vw_pipeline_ready(cb->cmds[i].u.pipeline);
        }
    resolve_swapchains(si, count);
    uint64_t stream_need, scratch_need;
    measure(si, count, &stream_need, &scratch_need);
    r->stream = vw_get_stream(stream_need);
    r->scratch = vw_get_scratch(scratch_need);
    r->scratch_cap = g_vw.scratch_size;
    r->scratch_used = 0;
    r->arena_used = 0;
    r->rb_n = 0;
    r->upload.n = 0;
    r->prof = prof_enabled();
    r->prof_n = 0;
    r->upload_sent = 0;
    r->arena_sent = 0;
    r->chunk_index = 0;
    chunk_begin(r);
    /* fresh binding state per submission (Vulkan state doesn't cross command buffers anyway) */
    memset(r->pipe, 0, sizeof r->pipe);
    memset(r->pdesc, 0, sizeof r->pdesc);
    memset(r->sets, 0, sizeof r->sets);
    r->index_buf = NULL;
    uint64_t signal = 0;
    for (uint32_t s = 0; s < count; s++) {
        for (uint32_t k = 0; k < si[s].commandBufferInfoCount; k++) {
            replay_cmds(r, (vw_cmdbuf*)si[s].pCommandBufferInfos[k].commandBuffer);
            memset(r->pipe, 0, sizeof r->pipe);
            memset(r->pdesc, 0, sizeof r->pdesc);
            memset(r->sets, 0, sizeof r->sets);
            r->index_buf = NULL;
        }
        for (uint32_t k = 0; k < si[s].signalSemaphoreInfoCount; k++)
            if (si[s].pSignalSemaphoreInfos[k].value > signal) signal = si[s].pSignalSemaphoreInfos[k].value;
    }
    chunk_end_commands(r);
    bool ind_map_after;
    ind_read_back(r, &ind_map_after);
    if (r->prof && r->prof_n) {
        /* the timestamps go back like any readback (last region) */
        wgpuCommandEncoderResolveQuerySet(r->enc, g_prof_qs, 0, r->prof_n * 2, g_prof_resolve, 0);
        uint64_t s = scratch_take(r, (uint64_t)r->prof_n * 16);
        if (r->scratch_used <= r->scratch_cap) {
            wgpuCommandEncoderCopyBufferToBuffer(r->enc, g_prof_resolve, 0, r->scratch, s, (uint64_t)r->prof_n * 16);
            if (r->rb_n + 1 > r->rb_cap) { r->rb_cap = r->rb_cap ? r->rb_cap * 2 : 32; r->rb = realloc(r->rb, r->rb_cap * sizeof *r->rb); }
            r->rb[r->rb_n].mem = &g_prof_mem; r->rb[r->rb_n].mem_off = 0; r->rb[r->rb_n].src_off = s; r->rb[r->rb_n].from_heap = false;
            r->rb[r->rb_n].row_bytes = r->prof_n * 16; r->rb[r->rb_n].rows = 1; r->rb[r->rb_n].pitch = r->prof_n * 16; r->rb[r->rb_n].dst_pitch = r->prof_n * 16;
            r->rb_n++;
        } else r->prof_n = 0;
    }
    /* readback: gather into one mappable buffer */
    vw_submit_rec* rec = new_submit();
    if (r->prof && r->prof_n) {
        rec->prof_n = r->prof_n;
        rec->prof_labels = malloc(r->prof_n * sizeof *rec->prof_labels);
        memcpy(rec->prof_labels, r->prof_labels, r->prof_n * sizeof *rec->prof_labels);
    }
    uint32_t idx = (uint32_t)(rec - g_vw.subs);
    rec->signal_value = signal;
    if (r->rb_n) {
        uint64_t total = 0;
        rec->regions = calloc(r->rb_n, sizeof *rec->regions);
        rec->region_count = r->rb_n;
        for (uint32_t i = 0; i < r->rb_n; i++) total += ALIGN((uint64_t)r->rb[i].pitch * r->rb[i].rows, 256);
        WGPUBuffer mb = vw_get_mapbuf(total);
        uint64_t mo = 0;
        for (uint32_t i = 0; i < r->rb_n; i++) {
            uint64_t bytes = (uint64_t)r->rb[i].pitch * r->rb[i].rows;
            uint64_t b4 = ALIGN(bytes, 4);
            uint64_t src = r->rb[i].src_off;
            /* copies need 4-byte aligned offsets: round the source down and remember the shift */
            uint64_t shift = src & 3;
            wgpuCommandEncoderCopyBufferToBuffer(r->enc, r->rb[i].from_heap ? g_vw.heap : r->scratch, src - shift, mb, mo, ALIGN(b4 + shift, 4));
            rec->regions[i].mem = r->rb[i].mem;
            rec->regions[i].mem_off = r->rb[i].mem_off;
            rec->regions[i].map_off = mo + shift;
            rec->regions[i].row_bytes = r->rb[i].row_bytes;
            rec->regions[i].rows = r->rb[i].rows;
            rec->regions[i].pitch = r->rb[i].pitch;
            rec->regions[i].dst_pitch = r->rb[i].dst_pitch;
            mo += ALIGN(ALIGN(b4 + shift, 4), 256);
        }
        rec->mapbuf = mb;
        rec->mapbuf_size = wgpuBufferGetSize(mb);
        rec->has_map = true;
    }
    WGPUCommandBuffer cmdbuf = wgpuCommandEncoderFinish(r->enc, NULL);
    wgpuCommandEncoderRelease(r->enc);
    r->enc = NULL;
    /* the bytes the commands read from host memory (small upload allocations whole: a shader may read them through
       an address), then the arena */
    chunk_write_host(r);
    wgpuQueueSubmit(g_vw.queue, 1, &cmdbuf);
    wgpuCommandBufferRelease(cmdbuf);
    chunk_after_submit(r);
    if (ind_map_after) ind_map();
    WGPUQueueWorkDoneCallbackInfo wi = WGPU_QUEUE_WORK_DONE_CALLBACK_INFO_INIT;
    wi.mode = WGPUCallbackMode_AllowSpontaneous;
    wi.callback = on_work_done;
    wi.userdata1 = (void*)(uintptr_t)idx;
    rec->f_work = wgpuQueueOnSubmittedWorkDone(g_vw.queue, wi);
    if (rec->has_map) {
        WGPUBufferMapCallbackInfo mi = WGPU_BUFFER_MAP_CALLBACK_INFO_INIT;
        mi.mode = WGPUCallbackMode_AllowSpontaneous;
        mi.callback = on_mapped;
        mi.userdata1 = (void*)(uintptr_t)idx;
        rec->f_map = wgpuBufferMapAsync(rec->mapbuf, WGPUMapMode_Read, 0, (size_t)rec->mapbuf_size, mi);
    }
    (void)g_hostmem_dummy;
    return VK_SUCCESS;
}

static void vw_wait_submit_loop(vw_submit_rec* s);
double g_vw_ms_fence;   /* time spent waiting for submissions (fences, semaphores, idle) */
void vw_wait_submit_index(uint32_t i)
{
    vw_submit_rec* s = &g_vw.subs[i];
    double t0 = emscripten_get_now();
    vw_wait_submit_loop(s);
    g_vw_ms_fence += emscripten_get_now() - t0;
    if (getenv("SGPU_DEBUG_WAITS") && emscripten_get_now() - t0 > 200) emscripten_log(EM_LOG_CONSOLE | EM_LOG_C_STACK, "DEBUGWAIT %.0f ms", emscripten_get_now() - t0);
}
static void vw_wait_submit_loop(vw_submit_rec* s)
{
    while (s->used && !(s->work_done && (!s->has_map || s->map_done))) {
        WGPUFutureWaitInfo f[2];
        uint32_t n = 0;
        if (!s->work_done) { f[n].future = s->f_work; f[n].completed = 0; n++; }
        if (s->has_map && !s->map_done) { f[n].future = s->f_map; f[n].completed = 0; n++; }
        if (!n) break;
        WGPUWaitStatus ws = wgpuInstanceWaitAny(g_vw.instance, n, f, UINT64_MAX);
        if (ws != WGPUWaitStatus_Success) { vw_log("wait failed (%d)", (int)ws); break; }
    }
}

/* vkDeviceWaitIdle / vkQueueWaitIdle: only submissions that read back need waiting for (see w_WaitSemaphores; WebGPU
   keeps destroyed objects alive for queued work). Waiting for everything stalled loading by seconds (the swapchain
   setup waits idle while the browser is busy compiling pipelines). */
void vw_wait_all(void)
{
    for (int pass = 0; pass < 4; pass++) {
        bool any = false;
        for (uint32_t i = 0; i < g_vw.sub_count; i++)
            if (g_vw.subs[i].used && g_vw.subs[i].has_map && !(g_vw.subs[i].work_done && g_vw.subs[i].map_done)) { any = true; vw_wait_submit_index(i); }
        if (!any) break;
    }
    for (uint32_t i = 0; i < g_vw.sub_count; i++)   /* the rest counts as done, as in w_WaitSemaphores */
        if (g_vw.subs[i].used && g_vw.subs[i].signal_value > g_vw.timeline_completed) g_vw.timeline_completed = g_vw.subs[i].signal_value;
}

void vw_poll(void) { /* callbacks are spontaneous (they run from the browser's event loop) */ }
