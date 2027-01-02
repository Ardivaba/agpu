/*
 * core.h — core-internal helpers on top of gpu.h: queue submission on the context's timeline semaphore,
 * view (swapchain/offscreen) frame protocol, engine pipelines, process spawning and paths.
 * Modules may use these too; they are not part of the public ABI.
 */
#ifndef SGPU_CORE_CORE_H
#define SGPU_CORE_CORE_H

#include "gpu.h"

#include <stdarg.h>

#define SG_MAX_SAMPLERS 64

typedef struct sg_core_state {
    VkSemaphore     timeline;           /* every queue submission signals the next value */
    uint64_t        timeline_value;     /* last value submitted */
    VkPipelineCache pipeline_cache;
    struct sg_pipeline_cache_state* pipeline_cache_state;
    bool store_while_building;      /* sg_programs_store */
    struct { sg_sampler_desc desc; VkSampler sampler; } samplers[SG_MAX_SAMPLERS];
    uint32_t        sampler_count;
    uint32_t        validation_errors;
    uint32_t        max_push_descriptors;
    bool            emulate_indirect;    /* indirect draws read on the CPU and drawn plainly (indirect_emu.c: the iOS simulator) */
    bool            split_image_set;     /* set 0's images in a set of their own (pipeline.c: the iOS simulator) */
    bool            emulate_base;        /* draws' base instance / vertex through push constants (base_emu.c: the iOS simulator) */
    bool            trim_layouts;        /* pipeline layouts hold only the set-0 bindings the modules use (pipeline.c: iOS) */
    bool            has_push_descriptor; /* VK_KHR_push_descriptor enabled (optional: transient sets otherwise, pipeline.c) */
    bool            has_swapchain;
    bool            has_memory_budget, budget_there;      /* budget_there: the card can say how much of its memory this program holds */
    bool            no_exclusive;        /* VK_EXT_full_screen_exclusive enabled, to forbid it: the whole screen stays a borderless window (view.c) */
    struct sg_view* shown;               /* the view of the window (view.c), for a wait that finds the card standing (sg_view_stuck) */
    bool            has_debug_utils;
    bool            has_metal_objects;   /* VK_EXT_metal_objects (macOS): IOSurface-backed views, sg_view_create_shared */
    bool            shader_int64;
    bool            sampler_anisotropy;
    bool            ray_query;          /* VK_KHR_acceleration_structure + VK_KHR_ray_query enabled (sg_ray_query_supported) */
    uint32_t        as_scratch_align;   /* minAccelerationStructureScratchOffsetAlignment */
    bool            pipeline_stats;     /* VK_KHR_pipeline_executable_properties enabled (SGPU_SHADER_STATS or the -O autotune) */
    bool            sm_builtins;        /* VK_NV_shader_sm_builtins supported (SM count / warps per SM for the stats) */
    bool            conditional_rendering; /* VK_EXT_conditional_rendering enabled (sg_conditional_rendering_supported) */
    VkDescriptorSetLayout empty_set_layout;   /* placeholder set 1 of pipelines that only have a set 2 (created lazily) */
    bool            draw_indirect_count;
    /* macOS: a fence per submission, oldest first (see sg_submit in context.c) */
    struct sg_pending_submit { uint64_t value; VkFence fence; }* pending;
    uint32_t        pending_count, pending_cap;
    VkFence*        free_fences;
    uint32_t        free_fence_count, free_fence_cap;
    uint64_t        completed_value;    /* every submission up to this one has finished */
    /* macOS: buffers waiting to be destroyed (sg_defer_buffer_destroy in context.c) */
    struct sg_dead_buffer { VkBuffer buffer; VkDeviceMemory memory; uint64_t value; }* dead;
    uint32_t        dead_count, dead_cap;
    /* engine pipelines (created lazily) */
    sg_pipeline     present;            /* fullscreen: sample, clamp, vertical flip */
    bool            present_ready;
    char            pipeline_cache_path[1100];
    /* mobile capabilities (sgpu.h SG_FEATURE_*, sg_context_get_limits; docs/mobile.md) */
    bool            bc_textures;        /* textureCompressionBC (SGPU_NO_BC=1 turns it off: the phone path on a desktop) */
    bool            astc_textures, etc2_textures;
    uint32_t        features;           /* SG_FEATURE_* for sg_context_features */
    char            missing[512];       /* what the device lacks that the runtime would use (sg_context_limits.missing) */
    uint32_t        api;                /* the Vulkan version the device is driven at (1.2 or 1.3; SGPU_VULKAN_API=1.2 forces) */
    uint32_t        spirv_minor;        /* the newest SPIR-V 1.x it takes (6 at 1.3, 5 at 1.2): newer modules are rewritten */
} sg_core_state;

/* ------------------------------------------------------------ submission */
/* Submits `cmd` (ended) on the queue. Optionally waits a binary semaphore at `wait_stage` and signals a binary
   semaphore. Always signals the context timeline; returns its value in *out_value (0 on failure). */
sg_result sg_submit(sg_context* ctx, VkCommandBuffer cmd, VkSemaphore wait, VkPipelineStageFlags2 wait_stage,
                    VkSemaphore signal, uint64_t* out_value);
bool      sg_timeline_reached(sg_context* ctx, uint64_t value);
/* pipeline.c: bind through descriptor sets from per-command-buffer pools (true) or push descriptors (false); chosen once
   by the device (context.c), before any pipeline exists */
void      sg_pipeline_set_transient_sets(bool on);
/* pipeline.c: the device's maxStorageBufferRange; bindings of larger buffers are clamped to it (context.c sets it) */
void      sg_pipeline_set_storage_range(uint64_t bytes);
/* macOS: takes over the destruction of a buffer (true) until every command buffer submitted while it existed has
   finished; false elsewhere (the caller destroys it now). See the comment at its definition. */
bool      sg_defer_buffer_destroy(sg_context* ctx, VkBuffer buffer, VkDeviceMemory memory);
sg_result sg_timeline_wait(sg_context* ctx, uint64_t value);
uint64_t  sg_timeline_last_submitted(sg_context* ctx);

/* ------------------------------------------------------------ views (frame protocol) */
/* Begins a frame on the view: waits for the frame slot, (re)creates the swapchain if needed, acquires an image
   and begins a command buffer. Returns SG_OK, 1 when there is nothing to render into (minimized), or an error. */
sg_result  sg_view_begin(sg_view* view, VkCommandBuffer* out_cmd);
/* The view's persistent RGBA8 UNORM color target (the frame to draw into; also what screenshots read). */
sg_image*  sg_view_color(sg_view* view);
/* Ends the frame: copies the color target to the swapchain image (if any), submits and presents. */
sg_result  sg_view_end(sg_view* view, uint64_t* out_value);
void       sg_view_size(sg_view* view, uint32_t* w, uint32_t* h);
sg_context* sg_view_context(sg_view* view);
bool       sg_view_offscreen(sg_view* view);
struct sg_recorder** sg_view_recorder(sg_view* view);   /* the view's recorder (src/recorder), NULL = none */

/* ------------------------------------------------------------ video recorder hooks (src/recorder/recorder.c) */
/* sg_view_end calls these while the view has a recorder. capture records the colour target → NV12 copy (the colour
   image may be in any layout; it is left in SHADER_READ_ONLY_OPTIMAL). overlay draws the REC badge / toast into the
   acquired swapchain image (in TRANSFER_DST_OPTIMAL) of frame slot `slot`. submitted gets the frame's timeline value
   (0 = the submission failed). */
void sg_recorder_capture(sg_view* view, VkCommandBuffer cmd);
void sg_recorder_overlay(sg_view* view, VkCommandBuffer cmd, VkImage image, VkFormat format, VkExtent2D extent, uint32_t slot);
void sg_recorder_submitted(sg_view* view, uint64_t value);
void sg_recorder_view_destroy(sg_view* view);

/* ------------------------------------------------------------ engine pipelines */
sg_pipeline* sg_engine_present_pipeline(sg_context* ctx);
/* After a successful pipeline create, mark the driver cache dirty; a saver thread snapshots it to disk at most every
   max(2 s, 20 x its last snapshot time). force asks for a snapshot of pending changes now (load/reload). Never blocks
   and never snapshots on the calling thread (context.c); sg_context_destroy saves what is left. */
void sg_pipeline_cache_checkpoint(sg_context* ctx, bool force);
/* Takes a VkPipelineCache another thread filled (background tuning): merged into the shared cache by the saver thread
   and destroyed. */
void sg_pipeline_cache_adopt(sg_context* ctx, VkPipelineCache cache);
/* held (shared) around every pipeline creation into the shared cache, so a snapshot never reads it mid-creation */
void sg_pipeline_cache_enter(sg_context* ctx);
void sg_pipeline_cache_leave(sg_context* ctx);

/* ------------------------------------------------------------ pipeline dump (pipeline_dump.c, SGPU_PIPELINE_DUMP=<dir>)
   Records every pipeline creation for replay in isolation (tests/pipelinebench). Off: one cached getenv. */
bool     sg_pipeline_dump_on(void);
bool     sg_pipeline_dump_stub(void);          /* SGPU_PIPELINE_DUMP_STUB=1: create from trivial stub shaders */
/* names the next pipeline this thread creates (a component pass name and its variant) */
void     sg_pipeline_dump_label(const char* name, const char* variant);
/* the GLSL behind a SPIR-V (sg_compile_glsl_ex), stored by the SPIR-V hash */
void     sg_pipeline_dump_glsl(const char* source, const char* stage, const char* debug_name, uint64_t key, bool cache_hit,
                               double glslang_ms, const sg_spirv* spv);
/* a set layout the caller owns (passed later as set1), so pipeline records can describe it */
void     sg_pipeline_dump_set_layout(VkDescriptorSetLayout handle, const VkDescriptorSetLayoutCreateInfo* ci);
/* pipeline.c, before / after the driver call; returns the record's sequence number (0 = off) */
uint32_t sg_pipeline_dump_begin(const VkDescriptorSetLayoutCreateInfo* set0, VkDescriptorSetLayout set1,
                                const VkPipelineLayoutCreateInfo* layout, const VkComputePipelineCreateInfo* cci,
                                const VkGraphicsPipelineCreateInfo* gci, const sg_spirv* const* spv);
void     sg_pipeline_dump_end(uint32_t seq, double ms, VkResult result);
const sg_spirv* sg_pipeline_dump_stub_spirv(VkShaderStageFlagBits stage, sg_spirv* storage);

/* ------------------------------------------------------------ shader statistics (shader_stats.c, SGPU_SHADER_STATS=<file>)
   Driver per-executable statistics (registers, spills, instructions...) of every pipeline, one JSON line each. */
bool     sg_shader_stats_on(void);                 /* env set (one cached getenv) */
void     sg_shader_stats_label(const char* name, const char* variant);   /* names this thread's next pipeline */
VkPipelineCreateFlags sg_shader_stats_flags(sg_context* ctx);           /* capture flags, 0 when off */
/* after a create: records the pipeline's executables under this thread's label (and clears it) */
void     sg_shader_stats_record(sg_context* ctx, VkPipeline pipeline, bool graphics, double create_ms,
                                const VkPipelineCreationFeedback* feedback, const VkPipelineCreationFeedback* stage_feedback,
                                const VkShaderStageFlagBits* stages, const sg_spirv* const* spv, uint32_t stage_count,
                                const uint32_t* local_size);   /* compute: LocalSize, else NULL */
/* appends a pipeline's statistics as one JSON object {"FS":{"Register Count":N,...},...} ("{}" when off) */
struct sg_str;
void     sg_shader_stats_json(sg_context* ctx, VkPipeline pipeline, struct sg_str* s);

/* ------------------------------------------------------------ -O autotune (autotune.c, SGPU_O_AUTOTUNE=0 to disable)
   compile.c registers the (plain, -O) pair of every "-O" stage; pipeline.c creates both, keeps the cheaper by the
   driver's statistics and caches the decision in <cache>/autotune. */
typedef struct sg_autotune_stats { uint32_t regs, warps, local_bytes, binary_bytes, stack_bytes; bool compute; } sg_autotune_stats;
bool     sg_autotune_on(void);
/* The unoptimised module of a "-O" stage whose -O module was the one kept (compile.c; a view, valid for the process
   lifetime): what pipeline.c creates the pipeline from when the driver refuses the -O one. False when there is none. */
bool     sg_compile_plain_of(const sg_spirv* used, sg_spirv* plain);
/* project.json sgpu.optimised: the components whose programs keep their -O module, whatever its size (compile.c). NULL forgets all. */
void     sg_compile_optimised(const char* component);
void     sg_autotune_register(const sg_spirv* plain, const sg_spirv* opt);
bool     sg_autotune_alternate(const sg_spirv* plain, sg_spirv* alt, uint64_t* plain_hash, uint64_t* alt_hash);
uint32_t sg_autotune_warps(uint32_t regs, uint32_t local_size);   /* local_size 0 = fragment */
double   sg_autotune_cost(const sg_autotune_stats* s);
uint64_t sg_autotune_key(sg_context* ctx, const uint64_t* hashes, uint32_t count);
uint64_t sg_autotune_portable_key(const uint64_t* hashes, uint32_t count);   /* the same pair on any driver / GPU */
enum { SG_AUTOTUNE_BACKGROUND = 1, SG_AUTOTUNE_RACE = 2, SG_AUTOTUNE_CACHED = 3 };
int      sg_autotune_mode(void);       /* SGPU_AUTOTUNE_MODE: background (default) or race */
bool     sg_autotune_verify(void);     /* SGPU_AUTOTUNE_VERIFY=1: re-tune portable decisions */
void     sg_autotune_shutdown(sg_context* ctx);   /* pipeline.c: stop (or, SGPU_AUTOTUNE_FINISH=1, drain) background tuning */
int      sg_autotune_decision(sg_context* ctx, uint64_t key);       /* 1 = -O, 0 = plain, -1 = unknown */
void     sg_autotune_store(sg_context* ctx, uint64_t key, uint64_t portable, bool use_opt, const char* label,
                           const sg_autotune_stats* plain, const sg_autotune_stats* opt);
bool     sg_autotune_read(sg_context* ctx, VkPipeline pipeline, bool graphics, uint32_t local_size, sg_autotune_stats* out);
/* stall.c: what the main thread waits for, so that a hang says where it stood. sg_stall_in gives what sg_stall_out takes; other threads: nothing. LONG: it may take long and is healthy */
enum { SG_STALL_LONG = 1,
       SG_STALL_WINDOW = 2,      /* it waits for the driver and Windows to show or to give back a picture */
       SG_STALL_CARD = 4 };      /* it waits for the card, which may itself stand before a picture's work */
const char* sg_stall_in(const char* what, int flags);
void        sg_stall_out(const char* was);
void        sg_stall_tick(uint64_t tick);
void        sg_stall_context(struct sg_context* ctx);
void        sg_stall_hold(bool on);          /* what is waited for in pieces is one wait: no word of life in between */
bool        sg_stall_may(void);              /* may this wait be given up (the main thread of a player, long after the start, no programs being built)? */
void        sg_stall_go_window(void);        /* the player's own way out: a window (sg_stuck_set) */
void        sg_stall_say(const char* fmt, ...);      /* a line for the log and stood-still.txt, with the time, onto the disk at once */
bool        sg_stall_faked(void);            /* tests: SGPU_STUCK_AT */
/* view.c: a wait has lasted `seconds` whole seconds. step: what has been tried in this wait (0 at first). card: it waits for the card, not for a picture */
void        sg_view_stuck(struct sg_context* ctx, int seconds, int* step, bool card);
bool        sg_view_stands(struct sg_context* ctx, uint64_t done);      /* is the first work the card hasn't done a picture's? Then it waits for Windows to give back a picture of the window */
/* crumbs.c: which program was the card at when it was lost (SGPU_CRUMBS=1) */
struct sg_context;
void     sg_crumb_buffer(uint64_t address, uint64_t size, bool gone);
void     sg_crumbs_install(struct sg_context* ctx);
void     sg_crumbs_end(void);
void     sg_crumbs_lose(void);           /* tests: as if */
bool     sg_crumbs_lost(void);           /* has the driver said that the card is lost (VK_ERROR_DEVICE_LOST)? Then nothing of this context works any more */
uint32_t sg_crumbs_extensions(bool (*has)(const char*, void*), void* who, const char** out, bool* fault);
const char* sg_shader_stats_current_label(void);   /* this thread's pipeline label (name (variant)) or "" */

/* ------------------------------------------------------------ errors */
sg_result sg_failv(sg_result code, const char* fmt, va_list ap);
void      sg_logv(sg_context* ctx, int level, const char* fmt, va_list ap);

/* ------------------------------------------------------------ strings, paths, processes */
/* Growable string. */
typedef struct sg_str { char* data; size_t len, cap; } sg_str;
void  sg_str_append(sg_str* s, const char* text);
void  sg_str_appendn(sg_str* s, const char* text, size_t n);
void  sg_str_appendf(sg_str* s, const char* fmt, ...);
void  sg_str_free(sg_str* s);
char* sg_str_take(sg_str* s);          /* returns the buffer (never NULL), resets s */

char*     sg_strdup(const char* s);
bool      sg_file_exists(const char* path);
bool      sg_dir_exists(const char* path);
/* A file of the cache was read or written: what this run needs of it (sg_cache_used). Any thread. */
void      sg_cache_note(const char* path);
/* Flushes a uniquely created sibling temp file before replacing path; failures leave the previous file intact. */
sg_result sg_write_file_atomic(const char* path, const void* data, size_t size);
sg_result sg_mkdirs(const char* path);  /* creates every missing directory of path */
void      sg_path_dir(const char* path, char* out, size_t cap);   /* parent folder, no trailing slash */
void      sg_path_join(char* out, size_t cap, const char* a, const char* b);
uint64_t  sg_file_mtime(const char* path);
/* a file's size, its first and its last bytes (a file shorter than either: false), without reading what lies between */
bool      sg_file_ends(const char* path, void* head, size_t head_bytes, void* tail, size_t tail_bytes, uint64_t* size);
void      sg_delete_file(const char* path);
/* Runs a command line (UTF-8), merges stdout+stderr into *output (malloc'd), returns the exit code (-1 = could not start). */
int       sg_run_process(const char* cmdline, char** output);
/* sg_run_process that also publishes the child's process handle in *process while it runs (NULL before and after),
   so another thread can TerminateProcess it */
int       sg_run_process_ex(const char* cmdline, char** output, void* volatile* process);
/* The calling thread's sg_compile_hlsl runs publish their dxc child's process handle in *slot while it runs (NULL
   otherwise), so the owner of a loader thread can TerminateProcess it when the work is no longer wanted: the compile
   then fails, its temporary output is deleted and nothing reaches the cache (entries are written to a temporary file
   and renamed). slot NULL: stop publishing. */
void      sg_compile_thread_child(void* volatile* slot);
double    sg_time_seconds(void);   /* monotonic */
/* seconds this thread has spent waiting so far: for the GPU, for the display, for its turn (src/game/perf.c takes the
   difference from one frame to the next) */
double    sg_waited(void);
void      sg_wait_add(double seconds);

/* ------------------------------------------------------------ ABI (sgpu.h structs that start with uint32_t size) */
/* Copies count caller records into a malloc'd array of full-size records: the caller's stride and valid bytes are the
   first record's size (an older header has a smaller struct, a newer one a larger), bytes past it are zero, and every
   copy's size is set to full. Fails (NULL + sg_last_error) when size < 8, not a multiple of 4, or records is NULL. */
void*     sg_abi_widen(const void* records, uint32_t count, size_t full, const char* what);
/* Bytes an output struct may receive: min(caller size, full); 0 (+ sg_last_error) when out is NULL or size < 8. */
uint32_t  sg_abi_out_bytes(const void* out, size_t full, const char* what);

/* Compile helpers that don't need a context (used by sg_compile_project). tool_dir may be empty (cache only). */
sg_result sg_compile_glsl_ex(const char* tool_dir, const char* cache_dir, const char* source, const char* stage,
                             const char* debug_name, sg_spirv* out, char** diagnostics);
sg_result sg_compile_hlsl_ex(const char* tool_dir, const char* cache_dir, const char* source_path, const char* entry,
                             const char* stage, const char* const* defines, sg_spirv* out, char** diagnostics);
/* Asynchronous GLSL compiles (compile.c). Between begin and end, a cache miss of sg_compile_glsl_ex on this thread is
   queued to a pool of glslang workers (the longest source first) and returns SG_OK with a pending module: a marker
   naming the cache entry. Pipeline creation resolves it (sg_spirv_resolve: waits for the compile, or runs it when no
   worker has started it). A failed compile resolves to an error; sg_compile_async_failures counts them since begin,
   so the caller can rerun synchronously for the diagnostics. */
void      sg_compile_async_begin(void);
uint32_t  sg_compile_async_end(void);       /* the number of compiles queued since begin (they keep running) */
uint32_t  sg_compile_async_failures(void);
void      sg_compile_async_wait(void);      /* until the pool is idle */
bool      sg_spirv_pending(const sg_spirv* s);
bool      sg_spirv_ready(const sg_spirv* s);   /* not pending, or its compile has finished */
size_t    sg_spirv_cost(const sg_spirv* s);    /* bytes (a pending module: its source length) */
sg_result sg_spirv_resolve(const sg_spirv* pending, sg_spirv* out);   /* the words of a pending module (out: owned) */
/* Finds glslang.exe / dxc.exe in tool_dir (or tool_dir/glslang/bin, tool_dir/dxc/bin/x64). */
bool      sg_find_tool(const char* tool_dir, const char* name, char* out, size_t cap);
/* The tool folder of the most recently created context ("" = none: shipped mode). For code without a context at hand
   (module glsl_dir hooks, schema queries) that may need a compiler, e.g. GPU#. */
const char* sg_process_tool_dir(void);

/* ------------------------------------------------------------ mobile: files (vfs.c), baked-only, display, lifecycle */
/* SG_CONTEXT_BAKED_ONLY (process-wide once a context asked for it): nothing spawns a compiler. */
bool      sg_baked_only(void);
#define SG_SIM_IMAGE_ARRAY 12u   /* image arrays on the iOS simulator (pipeline.c, comp_module.c) */
void      sg_pipeline_split_install(void);   /* pipeline.c: binds of left-out sets dropped (split_image_set) */
/* base_emu.c: base instance / base vertex on a device without them (core->emulate_base) */
#define SG_BASE_EMU_OFFSET 256u
sg_result sg_base_emu_install(sg_context* ctx);
bool      sg_base_emu_on(void);
bool      sg_spirv_patch_bases(const sg_spirv* s, sg_spirv* out);
/* indirect_emu.c: indirect draws on a device without them (core->emulate_indirect) */
void      sg_indirect_emu_install(void);
bool      sg_indirect_emu_on(void);
void      sg_indirect_emu_register(VkBuffer buffer, const void* mapped, VkDeviceSize size);
void      sg_indirect_emu_unregister(VkBuffer buffer);
void      sg_set_baked_only(bool on);
/* sg_set_file_system's map of a path under the game root (see vfs.c): SG_VFS_READ the overlay copy when there is one
   (callbacks: fetched into it), SG_VFS_WRITE always the overlay (parent folders made), SG_VFS_OVERLAY the overlay path
   without side effects, SG_VFS_LIST a folder about to be listed (callbacks: its entries fetched). Returns 1 when the
   path is under the root (out = the mapped path), 0 otherwise (out = path). out may be path itself only when 0 is
   certain; pass a buffer of its own. */
enum { SG_VFS_READ = 0, SG_VFS_WRITE = 1, SG_VFS_OVERLAY = 2, SG_VFS_LIST = 3 };
int       sg_vfs_map(const char* path, char* out, size_t cap, int mode);
bool      sg_vfs_active(void);
const char* sg_vfs_kernel_dir(void);   /* the physics kernels' folder of sg_set_file_system, NULL = the usual places */
/* The display of a view (sg_view_set_display): 1 when the host set it, 0 for the defaults (scale 1, no insets,
   orientation from the aspect); out is filled either way, width/height = the view's colour target. */
int       sg_view_get_display(const sg_view* v, sg_display_desc* out);
/* BC textures where the device can't sample them (texfmt.c): the same blocks decoded to RGBA8 / RG8 / R8 texels. */
bool      sg_bc_supported(sg_context* ctx);
bool      sg_format_is_bc(VkFormat f);
VkFormat  sg_bc_fallback_format(VkFormat f);
uint32_t  sg_bc_fallback_texel_bytes(VkFormat f);
bool      sg_bc_decode(VkFormat f, const void* blocks, uint32_t w, uint32_t h, void* out);   /* w*h*texel bytes into out */
/* ... or, where the device samples ASTC, BC1 blocks rewritten as ASTC 4x4 blocks (16 bytes each, same block count) */
bool      sg_astc_supported(sg_context* ctx);
VkFormat  sg_bc_astc_format(VkFormat bc);   /* the ASTC format a BC format becomes, VK_FORMAT_UNDEFINED = decode instead */
bool      sg_bc1_to_astc(const void* blocks, uint32_t w, uint32_t h, void* out);
/* SPIR-V for an older device (spv_level.c): a copy of `in` at 1.<target_minor> (>= 4) in *out (free with sg_spirv_free);
   false when nothing needs changing or the module is not SPIR-V. */
bool      sg_spirv_downlevel(const sg_spirv* in, uint32_t target_minor, sg_spirv* out);
uint32_t  sg_spirv_minor(const sg_spirv* s);
/* A big module (spv_level.c): DontInline on its functions called from several places, so a driver's compiler doesn't
   multiply it; a copy in *out, *marked = how many. false when nothing changes. */
bool      sg_spirv_noinline(const sg_spirv* in, sg_spirv* out, uint32_t* marked);
bool      sg_spirv_apart(const sg_spirv* in, sg_spirv* out, uint32_t* marked);      /* the same whatever SGPU_NOINLINE says */
/* fell.c: programs the card's driver has fallen over. Per thread: what it is about to give to the driver, and that it was left out */
void      sg_fell_name(const char* name, const char* variant);
void      sg_fell_own(bool own);      /* the program is this machine's alone (NetMode.Local): no rule that others reckon, too */
bool      sg_fell_is_own(void);
bool      sg_fell_named(void);               /* it is a component's (sg_fell_name), not one of the engine's own */
void      sg_fell_note_quick(bool quick);    /* was it built without optimising? (pipeline.c says it, comp_module.c asks) */
bool      sg_fell_was_quick(void);
void      sg_fell_second(bool on);           /* what this thread builds now is built a second time, optimised */
bool      sg_fell_is_second(void);
bool      sg_fell_quick_only(uint64_t key);  /* the driver falls when it optimises this one */
void      sg_fell_begin(uint64_t key, uint32_t times);
void      sg_fell_end(void);
uint32_t  sg_fell_times(uint64_t key);
const char* sg_fell_folder(void);            /* beside the file of the falls; "": nothing is remembered */
void      sg_fell_write_second(uint64_t key, const char* name);      /* it fell in the helper (apart.c): written down for good */
/* apart.c: a program is optimised in a process of its own */
void      sg_apart_layout(VkDescriptorSetLayout handle, const VkDescriptorSetLayoutCreateInfo* ci);
VkPipelineCache sg_apart_cache(void);
const sg_spirv* sg_spirv_given(const sg_context* ctx, const sg_spirv* s, sg_spirv* storage);
bool      sg_fell_any(void);
void      sg_fell_leave_out(void);
bool      sg_fell_left_out(void);
void      sg_spirv_salt(sg_spirv* s);   /* SGPU_SPIRV_SALT: measurements of cold driver compiles */
/* Pipelines on worker threads (pipeline_batch.c): between begin and end, this thread's pipeline creations are queued
   (SG_OK, *out zeroed) and created by workers after end; nothing may use them before poll returns 1. */
typedef struct sg_pipe_batch sg_pipe_batch;
sg_pipe_batch* sg_pipe_batch_begin(sg_context* ctx);
void      sg_pipe_batch_end(sg_pipe_batch* b);
int       sg_pipe_batch_poll(sg_pipe_batch* b, uint32_t* done, uint32_t* total);   /* 1 done, 0 going, -1 failed */
double    sg_pipe_batch_ms(sg_pipe_batch* b);   /* begin to finished, once poll saw it finish */
void      sg_pipe_batch_free(sg_pipe_batch* b);   /* waits for the running jobs; drops the others */
sg_pipe_batch* sg_pipe_batch_current(void);
sg_result sg_pipe_batch_add_compute(sg_pipe_batch* b, const sg_spirv* spirv, const char* entry, const sg_binding_layout* bindings,
                                    uint32_t binding_count, uint32_t push_bytes, VkDescriptorSetLayout set1,
                                    VkDescriptorSetLayout set2, sg_pipeline* out);
sg_result sg_pipe_batch_add_graphics(sg_pipe_batch* b, const sg_graphics_desc* d, sg_pipeline* out);
/* Writes the driver's pipeline cache now (suspend, low memory) unless the saver thread is running (then it is woken). */
void      sg_pipeline_cache_save_now(sg_context* ctx);
/* Frame pacing (sg_view_set_frame_rate): sleeps until the view's next frame is due; called by sg_view_begin. */
void      sg_view_pace(sg_view* v);

#endif
