/*
 * vkweb_internal.h — the Vulkan subset sgpu uses, implemented on WebGPU (webgpu.h / emdawnwebgpu).
 * See web/README.md. Object model:
 *   - every VkBuffer is a range of the heap (one GPUBuffer; addresses are byte offsets into it)
 *   - host-visible VkDeviceMemory has a CPU shadow; upload ranges are written before a submit, readback ranges
 *     are copied out and mapped after it
 *   - command buffers record into a list replayed into a GPUCommandEncoder at vkQueueSubmit2
 */
#ifndef SGPU_VKWEB_INTERNAL_H
#define SGPU_VKWEB_INTERNAL_H

#define VK_NO_PROTOTYPES
#define VK_USE_PLATFORM_WIN32_KHR
#include <windows.h>
#include <vulkan/vulkan.h>
#include <webgpu/webgpu.h>
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>

#define VW_H(T, p)  ((T)(uintptr_t)(p))
#define VW_P(T, h)  ((T*)(uintptr_t)(h))

#define VW_HEAP_BINDING 900u
#define VW_VERTEX_HEAP_BINDING 902u
#define VW_VAR_RW_PASS (1ull << 63)   /* pipeline variant: fragment heap writable (a render pass where some draw writes it) */
#define VW_TABLE_BINDING 901u
#define VW_TABLE_BYTES 1024u
#define VW_TABLE_SLOTS 112u      /* buffer slots a pipeline may name (lower.js: set 0 bindings < 96, set 1 < 13) */
/* the word of a dispatch table slot where buffer slot k's base lies (its size follows): lower.js slotWord */
#define VW_SLOT_WORD(k) ((k) < 45u ? 32u + 2u * (k) : 128u + 2u * ((k) - 45u))
#define VW_TABLE_PUSH_BYTES 128u
#define VW_MAX_BINDINGS 64u
#define VW_MAX_SETS 4u
#define VW_MEM_DEVICE 0u
#define VW_MEM_UPLOAD 1u
#define VW_MEM_READBACK 2u
#define VW_MEM_IMAGE 3u
#define VW_MEM_ATOMIC 4u

typedef struct vw_memory {
    VkDeviceSize size;
    uint32_t     type;          /* VW_MEM_* */
    uint8_t*     shadow;        /* host-visible: CPU copy */
    uint8_t*     sent;          /* small upload memory: the bytes last written to the GPU (vw_submit sends changes) */
    uint64_t     heap_off;      /* buffers: where this memory lives in the heap */
    bool         in_heap;
} vw_memory;

typedef struct vw_buffer {
    VkDeviceSize       size;
    VkBufferUsageFlags usage;
    vw_memory*         mem;
    VkDeviceSize       mem_off;
} vw_buffer;

typedef struct vw_image {
    WGPUTexture        tex;
    WGPUTextureFormat  wformat;
    VkFormat           format;
    uint32_t           width, height, depth, mips, layers;
    VkImageType        type;
    bool               cube_compatible;
    bool               swapchain;
    /* a block-compressed image on a device without BC textures (most phones): kept as plain texels, decoded at upload
       (vkweb_cmd.c do_copy_buf_to_img). mip_shift: the top mips are left out (a 1024 x 1024 chain is kept from 512 down:
       plain texels take 8 times a BC1 block's memory), every mip index is the Vulkan one minus this */
    bool               bc_soft;
    uint32_t           mip_shift;
    struct vw_swapchain* sc;
    uint32_t           generation;  /* bumped when tex changes (swapchain) */
    bool               acquire_pending;
} vw_image;

typedef struct vw_view {
    vw_image*        img;
    VkImageViewType  type;
    VkFormat         format;
    uint32_t         base_mip, mips, base_layer, layers;
    WGPUTextureView  sampled;       /* full view as Vulkan described it */
    WGPUTextureView  single;        /* base mip only (storage bindings, attachments) */
    uint32_t         generation;
} vw_view;

typedef struct vw_sampler { WGPUSampler s; WGPUSampler nearest; bool filtering; WGPUSamplerDescriptor desc; } vw_sampler;

/* one resource the WGSL declares (from its //@ lines) */
typedef enum { VW_RES_HEAP, VW_RES_TABLE, VW_RES_TEX, VW_RES_SMP, VW_RES_STOR } vw_res_kind;
typedef struct vw_res {
    vw_res_kind kind;
    uint32_t group, binding;
    uint32_t vkset, vkbinding, element;
    char     dim[12];        /* 2d, 2d-array, cube, cube-array, 3d */
    char     stype[20];      /* float, uint, sint, depth | filtering, comparison */
    char     format[24];     /* storage: rgba32float ... */
    char     access[12];     /* storage: write-only, read-only, read-write; heap: ro/rw */
    uint32_t visibility;     /* WGPUShaderStage bits */
    uint32_t part;           /* heap: VW_PART_* (which bytes of the heap the binding covers) */
    uint32_t slot;           /* VW_PART_SLOT: the buffer slot */
} vw_res;

/* heap bindings (spvweb lower.js, atomic modes): the whole heap, the heap after the arena, the arena, one buffer */
#define VW_PART_WHOLE 0u
#define VW_PART_AFTER_ARENA 1u
#define VW_PART_ARENA 2u
#define VW_PART_SLOT 3u
#define VW_USAGE_ATOMICS 0x40000000u  /* SG_BUFFER_USAGE_WEB_ATOMICS: the buffer lives in the arena */

typedef struct vw_meta {
    vw_res   res[160];
    uint32_t res_count;
    struct { uint32_t vkset, vkbinding; bool used; bool own; int8_t arena; } bufs[VW_TABLE_SLOTS];   /* arena: -1 any, 0 heap, 1 arena */
    uint32_t buf_count;
    bool     indirect;   /* compute: honours indirect counts in the dispatch table (spvweb TABLE_IND_WORD) */
    bool     indirect_loop;   /* ... and loops over them, so any count is right whatever the dispatch size ("//@ indirect loop") */
} vw_meta;

typedef struct vw_shader {
    WGPUShaderModule mod;
    vw_meta          meta;
    char             stage[12];
    char*            wgsl;          /* kept for variants */
    char*            wgsl_nodepth;  /* fragment shaders writing gl_FragDepth: the same without it */
    bool             frag_depth;
} vw_shader;

typedef struct vw_set_layout {
    uint32_t count;
    struct { uint32_t binding; VkDescriptorType type; uint32_t count; } b[VW_MAX_BINDINGS];
    bool push;
} vw_set_layout;

typedef struct vw_pipeline_layout {
    vw_set_layout* sets[VW_MAX_SETS];
    uint32_t set_count;
    uint32_t push_bytes;
} vw_pipeline_layout;

/* a descriptor value */
typedef struct vw_desc {
    VkDescriptorType type;
    vw_buffer* buf; VkDeviceSize off, range;
    vw_view* view; vw_sampler* smp;
} vw_desc;

typedef struct vw_descset {
    vw_set_layout* layout;
    /* binding -> first element index in d */
    uint32_t start[VW_MAX_BINDINGS], count[VW_MAX_BINDINGS];
    vw_desc* d;
    uint32_t total;
} vw_descset;

typedef struct vw_pipeline {
    bool                compute;
    WGPUComputePipeline cp;
    WGPURenderPipeline  rp;
    WGPUBindGroupLayout bgl[VW_MAX_SETS];
    uint32_t            group_count;
    vw_meta             meta;           /* merged (graphics: vs + fs) */
    vw_pipeline_layout* layout;
    uint32_t            id;
    bool                pending;       /* created asynchronously, not ready yet */
    WGPUPipelineLayout  defer_pl;      /* compute: creation deferred to vw_flush_pipelines (cost order) */
    WGPUFuture          future;
    double              t_created;     /* ms (emscripten_get_now) when its compile started: loading profile */
    double              cost;          /* estimated compile cost (loading progress): WGSL KB, atomic heaps weigh more */
    char                tag[96];       /* profile label: stage, size, atomics */
    /* recipe, to make variants: depth textures bound where the WGSL samples a float texture need an
       unfilterable-float binding (and a non-filtering sampler) */
    WGPUShaderModule    vs_mod, fs_mod, cs_mod;
    char*               fs_wgsl;        /* the fragment WGSL the pipeline uses (for the writable-heap variant) */
    bool                frag_heap_ro;   /* the fragment shader reads the heap read-only */
    bool                frag_heap_rw;   /* ... or writes it */
    char                vs_entry[64], fs_entry[64], cs_entry[64];
    WGPUPrimitiveState  prim;
    bool                has_depth, has_fs;
    WGPUDepthStencilState ds;
    WGPUColorTargetState targets[8];
    WGPUBlendState      blends[8];
    bool                has_blend[8];
    uint32_t            target_count;
    struct { uint64_t mask; WGPUComputePipeline cp; WGPURenderPipeline rp; WGPUBindGroupLayout bgl[VW_MAX_SETS]; uint32_t group_count; vw_meta* meta; } var[4];
    uint32_t            var_count;
} vw_pipeline;

/* ---------------------------------------------------------------- command recording */
typedef enum {
    VC_BIND_PIPELINE, VC_PUSH_DESC, VC_PUSH_CONST, VC_BIND_SETS, VC_DISPATCH, VC_DISPATCH_INDIRECT,
    VC_BEGIN_RENDERING, VC_END_RENDERING, VC_VIEWPORT, VC_SCISSOR, VC_DRAW, VC_DRAW_INDEXED, VC_DRAW_INDIRECT,
    VC_DRAW_INDEXED_INDIRECT, VC_DRAW_INDEXED_INDIRECT_COUNT, VC_BIND_INDEX, VC_COPY_BUFFER, VC_COPY_BUF_TO_IMG,
    VC_COPY_IMG_TO_BUF, VC_COPY_IMAGE, VC_BLIT, VC_CLEAR_COLOR, VC_FILL, VC_UPDATE, VC_NOTE_WRITE,
} vw_cmd_kind;

typedef struct vw_rendering {
    uint32_t color_count;
    struct { vw_view* view; VkAttachmentLoadOp load; VkAttachmentStoreOp store; VkClearColorValue clear; } color[8];
    vw_view* depth; VkAttachmentLoadOp dload; VkAttachmentStoreOp dstore; float dclear;
} vw_rendering;

typedef struct vw_cmd {
    vw_cmd_kind kind;
    uint32_t    bind_point;            /* 0 graphics, 1 compute */
    union {
        vw_pipeline* pipeline;
        struct { uint32_t set, count; vw_desc* d; uint32_t* binding; uint32_t* element; } pd;
        struct { uint32_t offset, size; uint8_t* data; } pc;
        struct { uint32_t first, count; vw_descset* sets[VW_MAX_SETS]; } bs;
        struct { uint32_t x, y, z; } dispatch;
        struct { vw_buffer* buf; VkDeviceSize off; uint32_t count, stride; vw_buffer* cbuf; VkDeviceSize coff; uint32_t bound[3]; } ind;
        vw_rendering* rendering;
        struct { float x, y, w, h, mind, maxd; } vp;
        struct { int32_t x, y; uint32_t w, h; } sc;
        struct { uint32_t vcount, icount, first, first_inst; int32_t vofs; } draw;
        struct { vw_buffer* buf; VkDeviceSize off; VkIndexType type; } index;
        struct { vw_buffer* src; vw_buffer* dst; uint32_t n; VkBufferCopy* r; } cb;
        struct { vw_buffer* buf; vw_image* img; uint32_t n; VkBufferImageCopy* r; } bi;
        struct { vw_image* src; vw_image* dst; uint32_t n; VkImageCopy* r; } ci;
        struct { vw_image* src; vw_image* dst; uint32_t n; VkImageBlit* r; VkFilter filter; } blit;
        struct { vw_image* img; VkClearColorValue color; uint32_t n; VkImageSubresourceRange* r; } clear;
        struct { vw_buffer* buf; VkDeviceSize off, size; uint32_t value; uint8_t* data; } fill;
    } u;
} vw_cmd;

typedef struct vw_cmdbuf {
    vw_cmd*  cmds;
    uint32_t count, cap;
    /* arena for command payloads */
    uint8_t** blocks;
    uint32_t block_count, block_cap;
    size_t   block_used;
    uint32_t bound[3];   /* vkweb_dispatch_bound for the next indirect dispatch */
} vw_cmdbuf;

/* ---------------------------------------------------------------- swapchain */
/* current: the swapchain the surface is configured for (a resize creates the new one before destroying the old) */
typedef struct vw_surface { WGPUSurface s; char selector[128]; struct vw_swapchain* current; } vw_surface;
typedef struct vw_swapchain {
    vw_surface* surface;
    vw_image    images[2];
    uint32_t    width, height;
    WGPUTextureFormat wformat;
    VkFormat    format;
    uint32_t    next;
} vw_swapchain;

/* ---------------------------------------------------------------- device-wide state */
typedef struct vw_submit_rec {
    uint64_t    signal_value;   /* timeline value to signal when done (0 = none) */
    bool        work_done, map_done, used;
    WGPUFuture  f_work, f_map;
    bool        has_map;
    WGPUBuffer  mapbuf;
    uint64_t    mapbuf_size;
    struct vw_rb_region* regions;
    uint32_t    region_count;
    uint32_t*   prof_labels;     /* GPU profile: pipeline id per pass (timestamps in the last region) */
    uint32_t    prof_n;
} vw_submit_rec;

typedef struct vw_rb_region {
    vw_memory* mem; uint64_t mem_off;    /* destination in the shadow */
    uint64_t   map_off;                  /* source in the map buffer */
    uint32_t   row_bytes, rows, pitch;   /* rows of row_bytes; pitch in the map buffer (tight when rows == 1) */
    uint32_t   dst_pitch;                /* pitch in the shadow */
} vw_rb_region;

typedef struct vw_device {
    WGPUInstance instance;
    WGPUDevice   device;
    WGPUQueue    queue;
    WGPUBuffer   heap;
    uint64_t     heap_size, heap_max, heap_hwm;
    uint64_t     arena_bytes;   /* heap bytes [0, arena_bytes): the atomic arena (vkweb_set_arena_bytes, else per device) */
    char         fatal[256];    /* an error the page must show (vkweb_fatal) */
    WGPUBuffer   mirror; uint64_t mirror_size;   /* vertex shaders' copy of the heap in passes that write it */
    uint32_t     heap_generation;
    /* first-fit allocator over the heap: sorted free list */
    struct { uint64_t off, size; } *free_list;
    uint32_t     free_count, free_cap;
    WGPUBuffer   pending_old_heap;   /* to copy into the new heap at the next submit */
    uint64_t     pending_old_size;
    /* per-submit stream (table slots + staging), scratch (index/indirect copies), map buffers */
    WGPUBuffer   stream; uint64_t stream_size;
    WGPUBuffer   scratch; uint64_t scratch_size;
    WGPUBuffer   mappool[16]; uint64_t mappool_size[16]; uint32_t mappool_count;
    vw_submit_rec* subs; uint32_t sub_count, sub_cap;
    uint64_t     timeline_completed;
    bool         multi_draw, timestamp;
    bool         has_bc;          /* texture-compression-bc: else block-compressed images are decoded (vw_image.bc_soft) */
    bool         f32_filterable;  /* float32-filterable: else every sampled texture binding is unfilterable + nearest */
    WGPULimits   limits;
    char         name[256];
    /* internal pipelines */
    struct { WGPUTextureFormat fmt; bool linear; WGPURenderPipeline p; WGPUBindGroupLayout bgl; } blit[16];
    uint32_t     blit_count;
    WGPUComputePipeline fill_pipe; WGPUBindGroupLayout fill_bgl;
    WGPUComputePipeline count_pipe; WGPUBindGroupLayout count_bgl;
    WGPUComputePipeline args_pipe; WGPUBindGroupLayout args_bgl;   /* indirect arguments heap -> scratch inside a pass */
    WGPUComputePipeline ind_pipe; WGPUBindGroupLayout ind_bgl;     /* indirect arguments heap -> the next dispatch's table */
    WGPUComputePipeline spin_pipe; WGPUBindGroupLayout spin_bgl;   /* ?gpuslow: a simulated slower GPU */
    WGPUSampler  blit_linear, blit_nearest;
    uint32_t     pipeline_ids;
    uint32_t     warned;
} vw_device;

extern vw_device g_vw;

/* vkweb.c */
void  vw_log(const char* fmt, ...);
WGPUTextureFormat vw_format(VkFormat f);
uint32_t vw_texel_bytes(VkFormat f);
uint32_t vw_block_bytes(VkFormat f);
bool  vw_format_is_depth(VkFormat f);
bool  vw_format_has_stencil(VkFormat f);
bool  vw_format_is_int(VkFormat f, bool* is_signed);
WGPUTextureView vw_view_get(vw_view* v, bool single);
WGPUTextureView vw_attachment_view(vw_view* v);
uint64_t vw_buffer_heap(vw_buffer* b);
void  vw_upload_track(vw_memory* m, bool add);
uint32_t vw_uploads(vw_memory*** out);
void  vw_heap_flush_growth(WGPUCommandEncoder enc);
WGPUBuffer vw_get_stream(uint64_t bytes);
WGPUBuffer vw_get_mirror(uint64_t bytes);
WGPUBuffer vw_get_scratch(uint64_t bytes);
WGPUBuffer vw_get_mapbuf(uint64_t bytes);
void  vw_put_mapbuf(WGPUBuffer b, uint64_t size);
WGPUBindGroup vw_bind_group(vw_pipeline* p, uint32_t group, const vw_desc* push[VW_MAX_SETS][VW_MAX_BINDINGS], vw_descset* const* sets);
int   vw_pipeline_variant(vw_pipeline* p, uint64_t mask);
WGPUSampler vw_sampler_nearest(vw_sampler* s);
WGPURenderPipeline vw_blit_pipeline(WGPUTextureFormat fmt, WGPUBindGroupLayout* bgl);
void  vw_internal_pipelines(void);
void  vw_wait_submit_index(uint32_t i);
extern vw_pipeline* g_vw_pipes[8192];
extern uint8_t g_vw_invalid[65536];
bool  vw_swapchain_resolve(vw_image* im);
void  vw_pipeline_ready(vw_pipeline* p);
void  vw_flush_pipelines(void);

/* vkweb_cmd.c */
void  vw_cmd_reset(vw_cmdbuf* cb);
void* vw_cmd_alloc(vw_cmdbuf* cb, size_t bytes);
vw_cmd* vw_cmd_push(vw_cmdbuf* cb, vw_cmd_kind kind);
VkResult vw_submit(uint32_t count, const VkSubmitInfo2* submits);
void  vw_wait_all(void);
void  vw_poll(void);

#endif
