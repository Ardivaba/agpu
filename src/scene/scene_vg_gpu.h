/* Runtime ABI for the GPU-selected SGVG cut. Disk structures are in scene_vg_format.h.
 * All addresses are device addresses. The directory stays immutable and retains package-local IDs.
 * Mesh descriptors are indexed by scene mesh ID. Per-view scratch must not alias another in-flight view.
 */
#ifndef SG_SCENE_VG_GPU_H
#define SG_SCENE_VG_GPU_H
#include <stdint.h>
#include <stddef.h>

#define SG_VG_SELECT_LOCAL 64u
#define SG_VG_HIZ_PREVIOUS_BINDING 27u
#define SG_VG_HIZ_CURRENT_BINDING 28u
#define SG_VG_REQUEST_CAPACITY 8192u

enum {
    SG_VG_SELECT_RESET = 0,       /* direct: ceil(max(instance_capacity, draw-list count)/64), variant 0 only */
    SG_VG_SELECT_SEED,            /* direct: ceil(instance_capacity/64), each draw variant */
    SG_VG_SELECT_SETUP,           /* one thread: write dispatch from queue[level&1], clear output queue; variant 0 */
    SG_VG_SELECT_TRAVERSE,        /* indirect: counters.dispatch, each draw variant */
    SG_VG_SELECT_POST_SEED,       /* indirect: actual rejects (at least one group), copy to queue0; variant 0 */
    SG_VG_SELECT_EMIT,            /* indirect: actual candidates, variant 0; complete accumulated cut */
    SG_VG_SELECT_FALLBACK,        /* indirect: instance capacity only on overflow, each variant; pinned forest */
    SG_VG_SELECT_COUNT,           /* indirect: actual candidates, variant 0; count before committing */
    SG_VG_SELECT_COMMIT,          /* one thread: capacity check, then clear output counts; variant 0 */
    SG_VG_SELECT_CLEAR_COUNTS,    /* direct: ceil(draw-list count/64), before EACH COUNT; variant 0 */
    SG_VG_SELECT_DISPATCH,        /* one thread: write indirect args for target stage in push.level; variant 0 */
    SG_VG_SELECT_TILE_EDGES,      /* indirect: 4 per candidate, each draw variant; procedural tiles' coarser-neighbour edges */
    SG_VG_SELECT_SORT_PREFIX,     /* direct: one thread per draw list after COMMIT; distance buckets -> scatter cursors */
    SG_VG_SELECT_SHADE,           /* indirect per draw variant, component programs only: its new vertex-cache tiles */
    SG_VG_SELECT_CUT_RESOLVE,     /* indirect (cut table header), native program only, between TRAVERSE rounds 0 and 1 */
    SG_VG_SELECT_GATE             /* one thread after EMIT: the gated draw counts (the lists' counts on overflow, else 0) */
};
enum {
    SG_VG_HISTORY_VALID = 1u,
    SG_VG_SHADOW_VIEW = 2u,       /* current shadow matrix/frustum; occlusion disabled */
    SG_VG_CULL_OCCLUSION = 4u,
    SG_VG_HIDE_EDITOR_ONLY = 8u,
    SG_VG_UNROLLED_VIEW = 16u,
    SG_VG_GRID_UNSTITCHED = 32u,  /* SGPU_VG_GRID_UNSTITCHED=1: procedural edges ignore coarser neighbours (crack control) */
    SG_VG_DUAL_VIEW = 64u,        /* camera initial + shadow in one traversal: work/candidates carry their view (kind bit 30, reserved0 bit 16) */
    SG_VG_FINAL_CUT = 128u        /* the camera's last selection of this render (occlusion off: no corrective pass); it records the stats */
};
enum {
    SG_VG_OVERFLOW_QUEUE = 1u,
    SG_VG_OVERFLOW_REJECT = 2u,
    SG_VG_OVERFLOW_CANDIDATE = 4u,
    SG_VG_OVERFLOW_DRAW = 8u,
    SG_VG_OVERFLOW_DEPTH = 16u
};
enum { SG_VG_WORK_NODE = 0, SG_VG_WORK_CLUSTER = 1, SG_VG_WORK_TILE = 2, SG_VG_WORK_TILE_DRAW = 3, SG_VG_WORK_TILE_SEED = 4 };

/* Procedural grid ("virtualGrid" mesh): an implicit quadtree over the parameter square [0,1]^2, with no stored
 * hierarchy, pages or streaming. Level d has roots*2^d tiles per side, each tile*tile cells drawn from one shared
 * index template. The G# GeometryBounds hook supplies every tile's sphere/error (UvMin/UvMax = the tile, ElementId =
 * its code, SourceMin = level, SourceMax = finest level, MaxUvEdge = cell size). Selection refines a tile while its
 * projected error exceeds the target. Each drawn tile also records, per edge, how many levels coarser the
 * neighbouring cut is (the same refine predicate evaluated on the neighbour's ancestors); the vertex program snaps
 * that edge onto the coarse lattice, so both sides share bit-identical lattice points: crack-free without skirts.
 * Descriptor fields: flags has SG_VG_MESH_PROCEDURAL, level_count = levels, node_count = tile cells per side,
 * root_count = roots per side, cluster_count = template vertex-record base, fallback_ranges[0] = template indices.
 * Tile code: level << 28 | y << 14 | x. Draw aux: (tile code, SG_VG_MESH_PROCEDURAL | 3-bit coarser levels per edge:
 * bits 0-2 u=0, 3-5 u=1, 6-8 v=0, 9-11 v=1). Vertex.Index = effective level << 28 | gy << 14 | gx (lattice point),
 * Vertex.Uv = (gx, gy) / (roots*tile << level). */
#define SG_VG_MESH_PROCEDURAL 0x80000000u
#define SG_VG_GRID_CACHED 0x40000000u /* draw aux.y: aux.x is the tile's vertex-cache slot (pool word), not its code */
#define SG_VG_GRID_MAX_LEVELS 15u

/* Procedural tile vertex cache: each distinct (instance, tile code, edges) of one render (its shadow, provisional and
 * final camera cuts) runs its component's vertex hook once, in compute (SG_VG_SELECT_SHADE after COUNT), and every
 * pass's vertex program reads the result. COUNT inserts the key (32-bit hash, linear probing) and the winner takes a
 * slot and queues it on its variant's shade list; EMIT finds the slot again and verifies the full key in its header.
 * Control buffer (root.vcache): uvec4 args[SG_VG_VCACHE_VARIANTS] (VkDispatchIndirectCommand per draw variant,
 * x = SG_VG_VCACHE_GROUPS per queued tile; w = the variant has a shade program), then uint slot_count + 3 pad, then
 * root.vcache_keys: uint keys[buckets] (0 = empty), uint slots[buckets] (~0u: the cache was full), then
 * root.vcache_lists: uint lists[SG_VG_VCACHE_VARIANTS][capacity]. Slot s is SG_VG_VCACHE_SLOT_WORDS words at pool word
 * vcache_base + s * SG_VG_VCACHE_SLOT_WORDS: header (code, instance slot, edges, component index, key, tile, roots,
 * variant), then (tile + 1)^2 vertices of 8 floats (the hook's s&box position, normal, uv). Tiles of up to 16 cells. */
#define SG_VG_VCACHE_MAX_TILE 16u
#define SG_VG_VCACHE_SLOT_WORDS (8u + (SG_VG_VCACHE_MAX_TILE + 1u) * (SG_VG_VCACHE_MAX_TILE + 1u) * 8u)
#define SG_VG_VCACHE_GROUPS 5u       /* 64-thread groups per tile: 320 >= 17 * 17 */
#define SG_VG_VCACHE_VARIANTS 13u    /* native + the first 12 draw variants; later ones run their vertex hook in every pass instead */
#define SG_VG_VCACHE_PROBES 32u
#define SG_VG_GRID_MAX_SIDE 16383u

typedef struct sg_vg_gpu_mesh {
    uint64_t groups, clusters, nodes, levels, roots, refs, material_map;
    uint64_t fallback_ranges;   /* uvec2[firstIndex,indexCount] per material, pinned forest only; absolute pool indices */
    uint32_t group_count, cluster_count, node_count, level_count;
    uint32_t root_count, material_count, group_base, flags;
    /* Copied SGVG mesh ("virtualCopies": N on the scene mesh): one instance draws N independent copies of the hierarchy,
       each traversed, culled and LOD-selected on its own. Copy c's source indices are offset by c * copy_stride (the
       SGVG's source vertex count) in GeometryBounds.SourceMin/SourceMax and Vertex.Index, so the component's bounds and
       vertex hooks place each copy (a G# variant is required). SGVG work items carry the copy in kind bits 8..29,
       candidates in reserved[1]; draw aux.z = c * copy_stride. 0 = an ordinary single mesh. */
    uint32_t copies, copy_stride, copy_pad[2];
} sg_vg_gpu_mesh; /* 112 bytes; zero groups means ordinary/nonvirtual mesh. */

typedef struct sg_vg_gpu_work {
    uint32_t instance_slot, element, kind, reserved;
} sg_vg_gpu_work;

typedef struct sg_vg_gpu_candidate {
    uint32_t instance_slot, cluster, reserved[2];
} sg_vg_gpu_candidate;

typedef struct sg_vg_gpu_counters {
    uint32_t queue_count[2], reject_count, candidate_count;
    uint32_t pass0_count, overflow, fallback_count, traverse_done; /* groups of all select programs finished this level */
    uint32_t dispatch[3], dispatch_pad; /* VkDispatchIndirectCommand at byte32: seed/traversal and POST_SEED. */
    uint32_t edges[4], count[4], fallback[4]; /* TILE_EDGES / COUNT+EMIT / FALLBACK args, written by CLEAR_COUNTS and COMMIT */
    uint32_t unseed[4]; /* VkDrawIndirectCommand: 3 vertices when this selection overflowed (its cut is the pinned fallback) */
    uint32_t tile_count[2], tile_pad[2]; /* procedural tile queue: queue_capacity / 4 entries after the cluster queue */
} sg_vg_gpu_counters;

typedef struct sg_vg_gpu_request_header {
    uint32_t count, overflow, reserved[2]; /* followed by request_capacity global group IDs */
} sg_vg_gpu_request_header;

typedef struct sg_vg_gpu_root {
    uint64_t meshes, instances, materials, claims;
    uint64_t frame, camera, group_resident, slot_used_epoch;
    uint64_t requests, request_bits, queue0, queue1;
    uint64_t counters, rejects, candidates, fallbacks;
    uint64_t draws, draw_info, draw_aux, draw_counts;
    uint32_t mesh_count, instance_capacity, group_count, slot_count;
    uint32_t queue_capacity, reject_capacity, candidate_capacity, draw_capacity;
    uint32_t request_capacity, variant_count, epoch, flags;
    uint32_t width, height, hiz_mips, max_depth;
    float error_pixels, occlusion_bias, near_clip;
    uint32_t select_programs; /* native + component select pipelines dispatched per TRAVERSE level */
    float previous_view_proj[16];
    uint64_t stats, reserved_address; /* u32[16], reset once per outer frame by native; final camera pass only */
    uint64_t sort_buckets; /* u32[lists * SG_VG_SORT_BUCKETS]: per-list distance-bucket counts, then cursors */
    uint32_t shadow_width, shadow_height; /* SG_VG_DUAL_VIEW: the shadow map (width/height stay the camera's) */
    uint64_t vcache, vcache_keys, vcache_lists, vcache_pool; /* vertex cache (0 = off); vcache_pool = its slot 0 */
    uint32_t vcache_base, vcache_capacity, vcache_buckets, vcache_pad; /* pool word of slot 0; slots; power of two */
    /* Incremental cut, per view kind (0 camera, 1 shadow): the previous render's leaf partition of every procedural
       grid, and the one this selection records (0 = none). SG_VG_CUT_HEADER words, a tag per instance slot (cut_stride
       words), then cut_capacity uvec2 entries (instance slot, tile code). */
    uint64_t cut_read[2], cut_write[2];
    uint64_t cut_table; /* this selection's decisions: SG_VG_CUT_HEADER words (CUT_RESOLVE args), cut_hash+1 hashed (stamp, key, code, value), a word per seeded entry */
    uint32_t cut_capacity, cut_stride, cut_stamp, cut_hash, cut_pad[2];
} sg_vg_gpu_root;
/* Cut header words: [0] entries, [1] 1 = a complete partition, [2..4] camera position, [5..7] camera forward. */
#define SG_VG_CUT_HEADER 16u
#define SG_VG_SORT_BUCKETS 32u
enum { SG_VG_STAT_TRIANGLES, SG_VG_STAT_CANDIDATES, SG_VG_STAT_FALLBACK_INSTANCES,
       SG_VG_STAT_OVERFLOW, SG_VG_STAT_DRAWS, SG_VG_STAT_PASS0_CANDIDATES,
       SG_VG_STAT_REVEALED_CANDIDATES, SG_VG_STAT_OCCLUSION_REJECTS,
       SG_VG_STAT_ACTIVE_VARIANT_MASK, SG_VG_STAT_TILE_BOUNDS, SG_VG_STAT_EDGE_BOUNDS, SG_VG_STAT_TILES, SG_VG_STAT_STITCHED_EDGES,
       SG_VG_STAT_VCACHE_SHADED, SG_VG_STAT_VCACHE_DRAWS, /* tiles shaded into the vertex cache, tile draws reading it */
       SG_VG_STAT_CUT_SEEDS, /* camera leaves seeded from the previous render's cut */
       SG_VG_STAT_WORDS = 16 }; /* tile words: procedural traversal bounds, edge-walk bounds, drawn tiles */

/* Root pointer is uvec2 in GLSL: no shaderInt64 requirement. Native resources use 64-bit VkDeviceAddress. */
typedef struct sg_vg_select_push {
    uint64_t root;
    uint32_t stage, pass, level, variant;
} sg_vg_select_push;

#ifdef __cplusplus
#define SG_VG_GPU_ASSERT static_assert
#else
#define SG_VG_GPU_ASSERT _Static_assert
#endif
SG_VG_GPU_ASSERT(sizeof(sg_vg_gpu_mesh) == 112, "SGVG runtime mesh ABI");
SG_VG_GPU_ASSERT(sizeof(sg_vg_gpu_work) == 16 && sizeof(sg_vg_gpu_candidate) == 16, "SGVG work ABI");
SG_VG_GPU_ASSERT(sizeof(sg_vg_gpu_counters) == 128 && offsetof(sg_vg_gpu_counters, unseed) == 96 && offsetof(sg_vg_gpu_counters, dispatch) == 32 && offsetof(sg_vg_gpu_counters, edges) == 48
    && offsetof(sg_vg_gpu_counters, count) == 64 && offsetof(sg_vg_gpu_counters, fallback) == 80, "SGVG counters ABI");
SG_VG_GPU_ASSERT(sizeof(sg_vg_gpu_request_header) == 16, "SGVG request ABI");
SG_VG_GPU_ASSERT(sizeof(sg_vg_gpu_root) == 448 && offsetof(sg_vg_gpu_root, previous_view_proj) == 240 && offsetof(sg_vg_gpu_root, stats) == 304, "SGVG root ABI");
SG_VG_GPU_ASSERT(sizeof(sg_vg_select_push) == 24, "SGVG selection push ABI");
#undef SG_VG_GPU_ASSERT
#endif
