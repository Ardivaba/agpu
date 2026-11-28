#ifndef SG_SCENE_VG_TYPES_GLSL
#define SG_SCENE_VG_TYPES_GLSL
#extension GL_EXT_buffer_reference : require
#extension GL_EXT_buffer_reference_uvec2 : require

#ifndef SG_GEOMETRY_BOUNDS_DEFINED
#define SG_GEOMETRY_BOUNDS_DEFINED
struct SgGeometryBounds {
    vec3 center; float radius; float error; vec2 uvMin; vec2 uvMax;
    uint geometryId; uint elementId; bool isCluster; uint sourceMin; uint sourceMax; float maxUvEdge; bool valid; bool visible;
    float cullPad;   /* culling only (frustum, occlusion): motion the LOD must not see (UE5: WPO grows the bounds, never the LOD) */
};
#endif

struct SgVgGroup {
    vec4 sphere; float error; uint depth; uint flags; uint first_cluster;
    uint cluster_count; uint first_page; uint page_count; uint parent_first;
    uint parent_count; uint dependency_first; uint dependency_count; uint reserved;
    vec4 uv_bounds; uint source_min; uint source_max; float max_uv_edge; uint reserved_tail;
};
struct SgVgCluster {
    vec4 sphere; vec4 cone;
    uint group; uint refined_group; uint page; uint vertex_offset;
    uint index_offset; uint original_id_offset; uint vertex_count; uint index_count;
    uint material_slot; uint flags; uint reserved[6];
    vec4 uv_bounds; uint source_min; uint source_max; float max_uv_edge; uint reserved_tail;
};
struct SgVgNode {
    vec4 sphere; float error; uint group; uint first_child; uint child_count;
    uint flags; uint level; uint reserved[2];
    vec4 uv_bounds; uint source_min; uint source_max; float max_uv_edge; uint reserved_tail;
};
struct SgVgLevel { uint root_node; uint depth; uint first_group; uint group_count; };
struct SgVgMesh {
    uvec2 groups; uvec2 clusters; uvec2 nodes; uvec2 levels; uvec2 roots; uvec2 refs; uvec2 material_map; uvec2 fallback_ranges;
    uint group_count; uint cluster_count; uint node_count; uint level_count;
    uint root_count; uint material_count; uint group_base; uint flags;
    uint copies; uint copy_stride; uint copy_pad0; uint copy_pad1;   /* copied SGVG mesh (scene_vg_gpu.h) */
};
struct SgVgInstance { vec4 position; vec4 rotation; vec4 scale; uint mesh; uint material; uint entity_id; uint flags; };
struct SgVgMaterial { vec4 color; vec4 emissive; float roughness; float metallic; int texture_index; uint flags; };
struct SgVgWork { uint instance_slot; uint element; uint kind; uint reserved; };
struct SgVgCandidate { uint instance_slot; uint cluster; uint reserved0; uint reserved1; };
struct SgVgCounters {
    uint queue_count[2]; uint reject_count; uint candidate_count;
    uint pass0_count; uint overflow; uint fallback_count; uint traverse_done;
    uint dispatch_x; uint dispatch_y; uint dispatch_z; uint dispatch_pad;
    uvec4 edges_args; uvec4 count_args; uvec4 fallback_args; uvec4 unseed_args;
    uint tile_count[2]; uint tile_pad[2];   /* procedural tile queue, after the cluster queue in each queue buffer */
};
struct SgVgRoot {
    uvec2 meshes; uvec2 instances; uvec2 materials; uvec2 claims;
    uvec2 frame; uvec2 camera; uvec2 group_resident; uvec2 slot_used_epoch;
    uvec2 requests; uvec2 request_bits; uvec2 queue0; uvec2 queue1;
    uvec2 counters; uvec2 rejects; uvec2 candidates; uvec2 fallbacks;
    uvec2 draws; uvec2 draw_info; uvec2 draw_aux; uvec2 draw_counts;
    uint mesh_count; uint instance_capacity; uint group_count; uint slot_count;
    uint queue_capacity; uint reject_capacity; uint candidate_capacity; uint draw_capacity;
    uint request_capacity; uint variant_count; uint epoch; uint flags;
    uint width; uint height; uint hiz_mips; uint max_depth;
    float error_pixels; float occlusion_bias; float near_clip; uint select_programs;
    mat4 previous_view_proj;
    uvec2 stats; uvec2 reserved_address;
    uvec2 sort_buckets; uint shadow_width; uint shadow_height;
    uvec2 vcache; uvec2 vcache_keys; uvec2 vcache_lists; uvec2 vcache_pool;
    uint vcache_base; uint vcache_capacity; uint vcache_buckets; uint vcache_pad;
    uvec2 cut_read[2]; uvec2 cut_write[2];   /* incremental cut per view kind (scene_vg_gpu.h) */
    uvec2 cut_table; uint cut_capacity; uint cut_stride; uint cut_stamp; uint cut_hash; uint cut_pad0; uint cut_pad1;
};
struct SgVgFrame {
#include "scene_frame_fields.glsl"
};
layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgVgU { uint d[]; };
layout(buffer_reference, std430, buffer_reference_align = 8) buffer SgVgU2 { uvec2 d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgVgGroups { SgVgGroup d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgVgClusters { SgVgCluster d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgVgNodes { SgVgNode d[]; };
layout(buffer_reference, std430, buffer_reference_align = 4) readonly buffer SgVgLevels { SgVgLevel d[]; };
layout(buffer_reference, std430, buffer_reference_align = 8) readonly buffer SgVgMeshes { SgVgMesh d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgVgInstances { SgVgInstance d[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgVgMaterials { SgVgMaterial d[]; };
layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgVgWorks { SgVgWork d[]; };
layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgVgCandidates { SgVgCandidate d[]; };
layout(buffer_reference, std430, buffer_reference_align = 4) buffer SgVgCounterBuffer { SgVgCounters d; };
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgVgRootBuffer { SgVgRoot d; };
layout(buffer_reference, std430, buffer_reference_align = 16) readonly buffer SgVgFrameBuffer { SgVgFrame d; };

layout(push_constant) uniform SgVgPush { uvec2 root; uint stage; uint pass; uint level; uint variant; } sg_vgp;
layout(set = 0, binding = 27) uniform sampler2D sgVgHizPrevious;
layout(set = 0, binding = 28) uniform sampler2D sgVgHizCurrent;
SgVgRoot sg_vg;
const uint SG_VG_INVALID = 0xffffffffu;
const uint SG_VG_SORT_BUCKETS = 32u;
const uint SG_VG_PROCEDURAL = 0x80000000u; /* SG_VG_MESH_PROCEDURAL: implicit grid mesh, tagged candidate, draw aux */
const float SG_VG_INCH = 0.0254;
const uint SG_VG_GRID_CACHED = 0x40000000u; /* draw aux.y: aux.x is a vertex-cache slot (scene_vg_gpu.h) */
const uint SG_VG_VCACHE_MAX_TILE = 16u, SG_VG_VCACHE_SLOT_WORDS = 8u + 17u * 17u * 8u, SG_VG_VCACHE_GROUPS = 5u;
const uint SG_VG_VCACHE_VARIANTS = 13u, SG_VG_VCACHE_PROBES = 32u;
const uint SG_VG_COPY_SHIFT = 8u, SG_VG_COPY_MASK = 0x3FFFFFu; /* SGVG work kind bits 8..29: the copy */
const uint SG_VG_CUT_HEADER = 16u, SG_VG_WORK_TILE_SEED = 4u; /* incremental cut (scene_vg_gpu.h) */

/* A component variant defines this callback after its G# code; a rigid native variant passes input through. */
SgGeometryBounds sgVgDeformBounds(uint instanceSlot, SgGeometryBounds source);
#endif
