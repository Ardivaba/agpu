/*
 * physics_internal.h — shared between the physics module's C files (not for other modules).
 */
#ifndef SGPU_PHYSICS_INTERNAL_H
#define SGPU_PHYSICS_INTERNAL_H

#include "physics.h"
#include "../../shaders/physics/physics_layout.h"

/* static triangle mesh BVH (built on the CPU at upload; GPU node = 2 float4: lo.xyz|first, hi.xyz|count) */
typedef struct sgp_bvh {
    float*   nodes;       /* node_count * 8 floats */
    uint32_t node_count;
    float*   tris;        /* tri_count * 9 floats, reordered to match the leaves */
    uint32_t tri_count;
    uint32_t depth;
} sgp_bvh;

sg_result sgp_bvh_build(const float* vertices, uint32_t vertex_count, uint32_t stride_floats,
                        const uint32_t* indices, uint32_t tri_count, sgp_bvh* out);
void      sgp_bvh_free(sgp_bvh* bvh);

/* convex hull in its principal frame (origin = centroid, axes = principal inertia axes) */
typedef struct sgp_hull {
    float    verts[SGP_HULL_MAX_VERTS * 3];
    uint32_t vert_count;
    float    planes[SGP_HULL_MAX_FACES * 4];      /* n.xyz, d (outward, n.p = d on the face) */
    uint32_t face_first[SGP_HULL_MAX_FACES], face_count[SGP_HULL_MAX_FACES];
    uint32_t face_count_total;
    uint32_t indices[SGP_HULL_MAX_INDICES];
    uint32_t index_count;
    uint32_t edges[SGP_HULL_MAX_EDGES * 4];       /* v0, v1, face0, face1 */
    uint32_t edge_count;
    float    volume, inertia[3];                  /* unit density, principal */
    float    inner_radius, bound_radius;
    float    centroid[3], rotation[4];            /* input frame: principal frame placement */
} sgp_hull;
sg_result sgp_hull_build(const float* points, uint32_t count, uint32_t stride, sgp_hull* out);

/* Box2D v3 b2MakeSoft: (bias rate, mass scale, impulse scale) */
void sgp_make_soft(float hertz, float zeta, float h, float out[4]);
/* body record from a desc (mass properties as physics_cmd.hlsli); extra = 8 floats (offset pos+mode, offset rot) */
void sgp_body_from_desc(sg_physics* phys, const sg_physics_body_desc* desc, float* body, float* extra);

/* debug/tests: the buffer bound at SGP_B_* binding */
sg_buffer* sgp_debug_buffer(sg_physics* phys, uint32_t binding);
/* the contact events buffer (NULL while events are off): rollback saves it (components read last step's events) */
sg_buffer* sgp_events_buffer(sg_physics* phys);
/* rollback: the warm-start table packed (used slots only) into buf at offset, or unpacked back (save = 0) */
VkDeviceSize sgp_hash_pack_bytes(sg_physics* phys);
void sgp_hash_pack(sg_physics* phys, VkCommandBuffer cmd, sg_buffer* buf, VkDeviceSize offset, int save);

/* ---- ragdolls (physics_ragdoll.c; the module owns one registry) */
#include "sgpu.h"
typedef struct sg_scene sg_scene;
typedef struct sgp_ragdolls sgp_ragdolls;
/* the module's body converter (physics_module.c convert_body): physics-space desc + volume (hull / compound) */
typedef sg_result (*sgp_rag_shape_fn)(void* user, const sg_physics_body* in, uint32_t space, sg_physics_body_desc* out, float* volume);
sgp_ragdolls* sgp_ragdolls_create(sg_context* ctx);
void      sgp_ragdolls_destroy(sgp_ragdolls* r);
/* per-skeleton override from sg_game_ragdoll_describe (NULL = remove); *changed when it differs */
sg_result sgp_ragdolls_set_override(sgp_ragdolls* r, uint32_t skeleton, const sg_ragdoll_desc* desc, bool* changed);
/* blocking, one-off: (re)compile descriptions for every skinned entity of the scene and upload them */
sg_result sgp_ragdolls_rebuild(sgp_ragdolls* r, sg_physics* phys, sg_scene* scene, sgp_rag_shape_fn fn, void* user);
bool      sgp_ragdolls_stale(sgp_ragdolls* r, sg_scene* scene);        /* entities / capacity / skeletons changed */
bool      sgp_ragdolls_scene_wants(sg_scene* scene);                    /* any skinned entity */
uint32_t  sgp_ragdolls_autostart(sgp_ragdolls* r, const uint32_t** entity_ids);   /* "ragdollActive": true */
/* before sg_physics_record_step (play): header with the scene's buffers, arms the tick kernels */
void      sgp_ragdolls_tick(sgp_ragdolls* r, sg_physics* phys, sg_scene* scene, VkCommandBuffer cmd, float time);
/* per frame before the scene renders (play): pose tracking + export into the palette */
void      sgp_ragdolls_frame(sgp_ragdolls* r, sg_physics* phys, sg_scene* scene, VkCommandBuffer cmd, float time);
/* host command (SGP_RAGDOLL_START / STOP / BLEND) for an entity */
sg_result sgp_ragdolls_command(sgp_ragdolls* r, sg_physics* phys, sg_scene* scene, uint32_t entity, uint32_t op,
                               const float impulse[3], const float point[3], float x, uint32_t space);

extern const char* const sgp_kernel_names[];
extern const uint32_t sgp_kernel_count;

#endif
