/*
 * gpu.h — internal GPU helper contract shared by all sgpu modules (core, shadertoy, game, physics,
 * scene, net, audio). Implemented in the src/core sources. Not part of the public ABI (see include/sgpu.h).
 *
 * Conventions
 *   - Vulkan 1.3 with dynamic rendering, synchronization2, buffer device address, timeline semaphores,
 *     and VK_KHR_push_descriptor (required). Descriptors are pushed per dispatch/draw: no pools.
 *   - Memory: one VkDeviceMemory per resource (simple, fine for our resource counts).
 *   - Every module records into a command buffer it is handed; modules never submit on their own except
 *     through the blocking sg_immediate_* helpers (init/upload/readback/debug only).
 */
#ifndef SGPU_CORE_GPU_H
#define SGPU_CORE_GPU_H

#define VK_NO_PROTOTYPES
#include "volk.h"
#include "sgpu.h"

#include <stdbool.h>

#define SG_FRAMES_IN_FLIGHT 2

struct sg_context {
    VkInstance               instance;
    VkDebugUtilsMessengerEXT messenger;
    VkPhysicalDevice         physical;
    VkPhysicalDeviceProperties props;
    VkDevice                 device;
    VkQueue                  queue;          /* graphics + compute + transfer */
    uint32_t                 queue_family;
    VkCommandPool            immediate_pool;  /* for sg_immediate_* */
    uint32_t                 flags;           /* SG_CONTEXT_* */
    float                    timestamp_period;
    sg_log_fn                log;
    void*                    log_user;
    char                     tool_dir[1024];  /* empty = shipped mode */
    char                     cache_dir[1024];
    char                     device_name[256];
    struct sg_core_state*    core;            /* core-private (timeline, caches); see core/core.h */
};

/* ------------------------------------------------------------ logging / errors */
void sg_log(sg_context* ctx, int level, const char* fmt, ...);
sg_result sg_fail(sg_result code, const char* fmt, ...);   /* sets sg_last_error, returns code */
#define SG_VK(call) do { VkResult _r = (call); if (_r != VK_SUCCESS) return sg_fail(SG_ERROR, "%s failed: %d (%s:%d)", #call, (int)_r, __FILE__, __LINE__); } while (0)

void sg_crumb_name(VkPipeline p, const char* name);   /* crumbs.c */

/* ------------------------------------------------------------ buffers */
typedef enum sg_mem_kind {
    SG_MEM_GPU = 0,      /* device local */
    SG_MEM_UPLOAD = 1,   /* host visible + coherent, persistently mapped (CPU writes) */
    SG_MEM_READBACK = 2, /* host visible + cached, persistently mapped (CPU reads) */
} sg_mem_kind;

/* Usage bit for buffers that shaders update with atomics and that GPU component / scene shaders reach next to plain
   buffer-address memory (component messages, events, the scene pool, physics commands / queries / counters). The web
   build keeps them in a separate arena so those shaders access everything else plainly (web/spvweb lower.js
   ARENA_NAMES lists the shader-side names); 0 natively. */
#ifdef __EMSCRIPTEN__
#define SG_BUFFER_USAGE_WEB_ATOMICS 0x40000000u
#else
#define SG_BUFFER_USAGE_WEB_ATOMICS 0u
#endif

typedef struct sg_buffer {
    VkBuffer        buffer;
    VkDeviceMemory  memory;
    VkDeviceSize    size;
    void*           mapped;   /* non-NULL for UPLOAD/READBACK */
    VkDeviceAddress address;  /* buffer device address (always enabled) */
} sg_buffer;

/* usage gets STORAGE | TRANSFER_SRC | TRANSFER_DST | SHADER_DEVICE_ADDRESS added automatically. */
/* (who: where it is asked for, for the list of what takes the card's memory: sg_mem_report) */
sg_result sg_buffer_create_at(const char* who, sg_context* ctx, VkDeviceSize size, VkBufferUsageFlags usage, sg_mem_kind kind, sg_buffer* out);
#define SG_WHO_2(line) #line
#define SG_WHO_1(line) SG_WHO_2(line)
#define SG_WHO(...) __FILE__ ":" SG_WHO_1(__LINE__) " " #__VA_ARGS__
#define sg_buffer_create(...) sg_buffer_create_at(SG_WHO(__VA_ARGS__), __VA_ARGS__)
/* SGPU_MEMORY=N: in picture N, a list in the log of all that is alive, the largest first. sg_mem_tag: whose the next ones are (a component's name), NULL: nobody's */
void sg_mem_report(sg_context* ctx);
void sg_mem_held(sg_context* ctx, const char* when);   /* one line: what the card says this program holds by now */
bool sg_mem_listed(void);
void sg_mem_tag(const char* whose);
void      sg_buffer_destroy(sg_context* ctx, sg_buffer* buf);

/* Blocking helpers (staging + submit + wait). Init/editor/debug use only. */
sg_result sg_immediate_upload(sg_context* ctx, sg_buffer* dst, VkDeviceSize offset, const void* data, VkDeviceSize bytes);
sg_result sg_immediate_download(sg_context* ctx, sg_buffer* src, VkDeviceSize offset, void* data, VkDeviceSize bytes);
sg_result sg_immediate_fill(sg_context* ctx, sg_buffer* dst, VkDeviceSize offset, VkDeviceSize bytes, uint32_t value);
/* Begin/end a one-shot command buffer; end submits and waits. */
sg_result sg_immediate_begin(sg_context* ctx, VkCommandBuffer* out);
sg_result sg_immediate_end(sg_context* ctx, VkCommandBuffer cmd);

/* ------------------------------------------------------------ images */
typedef struct sg_image {
    VkImage        image;
    VkDeviceMemory memory;
    VkImageView    view;       /* full mip chain view */
    VkFormat       format;
    uint32_t       width, height, depth, mips, layers;
    VkImageLayout  layout;     /* tracked current layout (for sg_cmd_image_barrier) */
    VkImageViewType view_type;
} sg_image;

typedef struct sg_image_desc {
    uint32_t width, height, depth;  /* depth 1 for 2D */
    uint32_t mips;                  /* 0 = full chain */
    uint32_t layers;                /* 6 for cubemaps, else 1 */
    VkFormat format;
    VkImageUsageFlags usage;        /* SAMPLED | TRANSFER_SRC | TRANSFER_DST are added automatically */
    VkImageViewType view_type;      /* 2D, 3D, CUBE */
    const void*     pnext;          /* chained into VkImageCreateInfo (an imported IOSurface: sg_view_create_shared) */
} sg_image_desc;

sg_result sg_image_create_at(const char* who, sg_context* ctx, const sg_image_desc* desc, sg_image* out);
#define sg_image_create(...) sg_image_create_at(SG_WHO(__VA_ARGS__), __VA_ARGS__)
void      sg_image_destroy(sg_context* ctx, sg_image* img);
/* Blocking upload of mip 0 (all layers packed), leaves image in SHADER_READ_ONLY_OPTIMAL. Generates
   mips with blits when gen_mips. BC7 (which no blit writes): all of the image's mips, packed one after the other. */
sg_result sg_immediate_image_upload(sg_context* ctx, sg_image* img, const void* pixels, VkDeviceSize bytes, bool gen_mips);
VkDeviceSize sg_bc7_level_bytes(uint32_t w, uint32_t h, uint32_t level);
void      sg_cmd_image_barrier(VkCommandBuffer cmd, sg_image* img, VkImageLayout new_layout);
void      sg_cmd_generate_mips(VkCommandBuffer cmd, sg_image* img); /* leaves SHADER_READ_ONLY_OPTIMAL */

typedef struct sg_sampler_desc { VkFilter filter; VkSamplerMipmapMode mip; VkSamplerAddressMode wrap; bool mipmaps; float anisotropy; /* > 1: anisotropic, up to the device max */ } sg_sampler_desc;
VkSampler sg_sampler_get(sg_context* ctx, const sg_sampler_desc* desc); /* cached, owned by ctx */

/* ------------------------------------------------------------ shaders */
typedef struct sg_spirv { uint32_t* words; size_t bytes; } sg_spirv;
void sg_spirv_free(sg_spirv* s);

/* Compile GLSL/HLSL source text to SPIR-V via the tool_dir compilers with a content-hash cache in
   cache_dir. `stage` is "comp", "frag", "vert". For HLSL `entry` names the entry point; `defines` is a
   NULL-terminated list of "NAME=VALUE" strings. On failure returns SG_ERROR_COMPILE and appends
   compiler output to *diagnostics (malloc'd, caller frees; may be NULL). In shipped mode (empty
   tool_dir) only the cache is consulted.
   HLSL: the cache key covers the source file and its whole #include closure. dxc runs with
   -spirv -fspv-target-env=vulkan1.3 -HV 2021 -T <cs|ps|vs>_6_6 -E <entry> -I <source dir>; `defines`
   entries that start with '-' are passed to dxc verbatim (e.g. "-fvk-use-scalar-layout"). */
sg_result sg_compile_glsl(sg_context* ctx, const char* source, const char* stage, const char* debug_name, sg_spirv* out, char** diagnostics);
sg_result sg_compile_hlsl(sg_context* ctx, const char* source_path, const char* entry, const char* stage, const char* const* defines, sg_spirv* out, char** diagnostics);
sg_result sg_spirv_load_file(const char* path, sg_spirv* out);

/* ------------------------------------------------------------ pipelines */
typedef enum sg_binding_kind {
    SG_BIND_STORAGE_BUFFER = 0,
    SG_BIND_UNIFORM_BUFFER = 1,
    SG_BIND_SAMPLED_IMAGE = 2,   /* combined image sampler */
    SG_BIND_STORAGE_IMAGE = 3,
} sg_binding_kind;

typedef struct sg_binding_layout { uint32_t binding; sg_binding_kind kind; } sg_binding_layout;

typedef struct sg_pipeline {
    VkPipeline            pipeline;
    VkPipelineLayout      layout;
    VkDescriptorSetLayout set_layout;   /* set 0, push descriptor */
    VkDescriptorSetLayout image_set_layout; /* set 3: set 0's images where core->split_image_set (the iOS simulator), else 0 */
    VkPipelineBindPoint   bind_point;
    uint32_t              push_bytes;
    uint32_t              local_size[3];/* compute: reflected from SPIR-V */
    sg_binding_layout     bindings[32];
    uint32_t              binding_count;
    struct sg_access*     access;       /* compute: what its SPIR-V reads and writes (spv_access.h; NULL = unknown) */
} sg_pipeline;

sg_result sg_compute_pipeline_create(sg_context* ctx, const sg_spirv* spirv, const char* entry,
                                     const sg_binding_layout* bindings, uint32_t binding_count,
                                     uint32_t push_bytes, sg_pipeline* out);
/* Same with an ordinary (non-push) descriptor set layout as set 1 (e.g. a texture array bound with
   vkCmdBindDescriptorSets after sg_cmd_bind). The layout stays owned by the caller and must outlive the pipeline. */
sg_result sg_compute_pipeline_create_ex(sg_context* ctx, const sg_spirv* spirv, const char* entry,
                                        const sg_binding_layout* bindings, uint32_t binding_count,
                                        uint32_t push_bytes, VkDescriptorSetLayout set1, sg_pipeline* out);
/* Same with an optional set 2 as well (e.g. the scene's per-view G-buffer set, scene.h sg_scene_view_set_layout). A
   NULL set1 with a set2 gets an empty set 1 layout owned by the context. Both stay owned by the caller. */
sg_result sg_compute_pipeline_create_sets(sg_context* ctx, const sg_spirv* spirv, const char* entry,
                                          const sg_binding_layout* bindings, uint32_t binding_count,
                                          uint32_t push_bytes, VkDescriptorSetLayout set1, VkDescriptorSetLayout set2,
                                          sg_pipeline* out);

#define SG_MAX_COLOR_ATTACHMENTS 8
typedef struct sg_graphics_desc {
    const sg_spirv* vs; const char* vs_entry;
    const sg_spirv* fs; const char* fs_entry;
    const sg_binding_layout* bindings; uint32_t binding_count;
    uint32_t push_bytes;
    VkFormat color_formats[SG_MAX_COLOR_ATTACHMENTS]; uint32_t color_count;
    VkFormat depth_format;              /* VK_FORMAT_UNDEFINED = none */
    VkPrimitiveTopology topology;
    VkCullModeFlags cull;
    bool depth_test, depth_write, blend_alpha;
    VkDescriptorSetLayout set1;         /* optional set 1 (see sg_compute_pipeline_create_ex), caller-owned */
    bool no_color_writes;               /* color write mask 0 (passes that only write storage) */
    bool blend_premultiplied;           /* with blend_alpha: colour is premultiplied (ONE, ONE_MINUS_SRC_ALPHA) */
    VkDescriptorSetLayout set2;         /* optional set 2 (see sg_compute_pipeline_create_sets), caller-owned */
    uint32_t blend_mask;                /* with blend_alpha: bit i = attachment i blends (0 = all of them) */
    bool depth_always;                  /* depth compare ALWAYS (a depth overwrite), else GREATER_OR_EQUAL */
    bool depth_equal;                   /* depth compare EQUAL (shading a depth pre-pass's exact surfaces; no write) */
    /* vertex input: none (vertex pulling from storage buffers is the convention) */
} sg_graphics_desc;
sg_result sg_graphics_pipeline_create(sg_context* ctx, const sg_graphics_desc* desc, sg_pipeline* out);
void      sg_pipeline_destroy(sg_context* ctx, sg_pipeline* p);

/* A value bound at dispatch time. Exactly one of buffer/image is set according to the layout kind. */
typedef struct sg_bind {
    uint32_t     binding;
    sg_buffer*   buffer; VkDeviceSize offset; VkDeviceSize range; /* range 0 = whole */
    sg_image*    image;  VkSampler sampler;   VkImageView view;   /* view 0 = image->view */
} sg_bind;

/* vkCmdDrawIndexedIndirectCount, or where the device has no drawIndirectCount (MoltenVK) max_draws plain indirect draws:
   then the records past the GPU's count must be zero, so whoever resets the counts also zeroes the records when
   sg_draw_lists_need_clear says so. */
void sg_cmd_draw_indexed_indirect_count(sg_context* ctx, VkCommandBuffer cmd, VkBuffer draws, VkDeviceSize offset, VkBuffer counts,
                                        VkDeviceSize count_offset, uint32_t max_draws, uint32_t stride);
bool sg_draw_lists_need_clear(sg_context* ctx);
/* Called by whoever begins / frees a command buffer that sg_cmd_bind records into (views, sg_immediate_*): where sets
   replace push descriptors (macOS), the sets of its previous recording are recycled. No-ops elsewhere. */
void sg_cmd_sets_begin(sg_context* ctx, VkCommandBuffer cmd);
void sg_cmd_sets_free(sg_context* ctx, VkCommandBuffer cmd);

void sg_cmd_bind(VkCommandBuffer cmd, sg_pipeline* p, const sg_bind* binds, uint32_t count, const void* push, uint32_t push_bytes);
void sg_cmd_dispatch(VkCommandBuffer cmd, sg_pipeline* p, const sg_bind* binds, uint32_t count,
                     const void* push, uint32_t push_bytes, uint32_t gx, uint32_t gy, uint32_t gz);
void sg_cmd_dispatch_indirect(VkCommandBuffer cmd, sg_pipeline* p, const sg_bind* binds, uint32_t count,
                              const void* push, uint32_t push_bytes, sg_buffer* args, VkDeviceSize offset);
/* Full compute/fragment/transfer → compute/fragment/transfer/indirect memory barrier. Coarse but correct. */
void sg_cmd_barrier(VkCommandBuffer cmd);

/* ------------------------------------------------------------ capabilities */
/* Hardware ray queries (VK_KHR_acceleration_structure + VK_KHR_ray_query, enabled at device creation when the device has
   them; SGPU_RAY_QUERY=0 in the environment turns them off). Shaders using GL_EXT_ray_query must only be created when
   this is true. */
bool sg_ray_query_supported(sg_context* ctx);
/* VK_EXT_conditional_rendering enabled: vkCmdBeginConditionalRenderingEXT skips draws on a GPU-written word */
bool sg_conditional_rendering_supported(sg_context* ctx);

/* ------------------------------------------------------------ files */
/* Reads a whole file (NUL terminated for convenience). Returns NULL on failure. Caller frees. */
char* sg_read_file(const char* path, size_t* out_size);
/* The file exists and is empty: an asset that is on its way (sgpu.h sg_game_file_changed). */
bool sg_file_pending(const char* path);
sg_result sg_write_file(const char* path, const void* data, size_t size);
uint64_t sg_hash64(const void* data, size_t size, uint64_t seed);
/* (apart.c) As above, but the driver compiles it in a helper process: a fall there costs nothing. dir: for its files; stop: give up; *fell: the driver fell over it */
sg_result sg_compute_pipeline_create_apart(sg_context* ctx, const char* dir, const char* name, const sg_spirv* spirv, const sg_binding_layout* bindings, uint32_t binding_count, uint32_t push_bytes,
                                           VkDescriptorSetLayout set1, VkDescriptorSetLayout set2, volatile bool* stop, bool* fell, sg_pipeline* out);
bool sg_mem_card(sg_context* ctx, uint64_t* used, uint64_t* own);      /* what this program holds of the card's own memory, and how much there is. false: the card doesn't say */

#endif
