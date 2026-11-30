/*
 * physics.h — GPU rigid-body physics (port of the s&box "GPU Box3D" solver; Box3D by Erin Catto, MIT). Internal
 * module API; the game layer wires it into the tick (see README.md). Everything is simulated on the GPU: the
 * host only records dispatches. Gameplay shaders drive it through the command / query queues declared in
 * shaders/physics/sgpu_physics.glsl.
 *
 * Units: meters, kilograms, seconds; +Y up, right-handed; quaternions (x, y, z, w).
 */
#ifndef SGPU_PHYSICS_H
#define SGPU_PHYSICS_H

#include "../core/gpu.h"

typedef struct sg_physics sg_physics;

typedef enum sg_physics_solver {
    SG_PHYSICS_SOLVER_GRAPH_COLOR = 0,   /* graph-coloured Gauss-Seidel (default): Box3D-quality stacking */
    SG_PHYSICS_SOLVER_JACOBI = 1,        /* Jacobi + mass splitting: fewer dispatches, tall stacks creep */
} sg_physics_solver;

enum {
    SG_PHYSICS_NO_SLEEP     = 1u << 0,   /* bodies never sleep */
    SG_PHYSICS_NO_QUERIES   = 1u << 1,   /* record_step doesn't run the query pass (call sg_physics_record_queries) */
    SG_PHYSICS_NO_TIMESTAMP = 1u << 2,   /* no GPU timestamps around the step */
    SG_PHYSICS_ISLAND_SLEEP = 1u << 3,   /* force island sleep on (default: on for graph colour, off for Jacobi) */
    SG_PHYSICS_BODY_SLEEP   = 1u << 4,   /* force per-body sleep (no islands) */
    SG_PHYSICS_ASYNC_KERNELS = 1u << 5,  /* load the kernels' pipelines on loader threads: sg_physics_create returns at once and
                                            nothing records until sg_physics_ready (physics_module.c: the progressive load's rule) */
    SG_PHYSICS_DETERMINISTIC = 1u << 6,  /* the same bits from the same state on every run and every re-simulation (rollback):
                                            the pair list is sorted after the broadphase, the colouring uses fixed limits and
                                            no speculative round, the overflow colour is solved serially in pair order; costs
                                            a sort (~log2(pairs)^2 / 2 dispatches) a step */
};

typedef struct sg_physics_desc {
    uint32_t max_bodies;          /* 0 = 4096 */
    uint32_t max_joints;          /* 0 = no joints (joint passes are not recorded) */
    uint32_t max_pairs;           /* broadphase pair capacity, 0 = 6 * max_bodies */
    uint32_t max_mesh_triangles;  /* 0 = 65536 */
    uint32_t max_meshes;          /* 0 = 64 */
    uint32_t max_hulls;           /* convex hull shapes, 0 = 256 */
    uint32_t max_compounds;       /* compound shapes, 0 = 256 */
    uint32_t max_commands;        /* per step, 0 = 8192 */
    uint32_t max_queries;         /* per query pass, 0 = 1024 */
    float    gravity[3];          /* applied as given (sg_physics_desc_defaults sets 0, -9.81, 0) */
    uint32_t substeps;            /* 0 = 4 */
    uint32_t iterations;          /* biased solve iterations per substep, 0 = 2 */
    uint32_t relax_iterations;    /* 0 = 1 */
    uint32_t solver;              /* sg_physics_solver */
    float    tick_rate;           /* default step rate (Hz) when record_step gets dt <= 0; 0 = 60 */
    float    cell_size;           /* broadphase hash grid cell (m), 0 = 2.0 (aim for ~2x a typical body size) */
    float    contact_hertz;       /* 0 = 30 (clamped to 0.125 / h) */
    float    joint_hertz;         /* 0 = 60 (clamped to 0.25 / h) */
    float    max_linear_speed;    /* 0 = 400 m/s */
    float    sleep_velocity;      /* 0 = 0.08 m/s */
    uint32_t sleep_steps;         /* 0 = 30 */
    uint32_t flags;               /* SG_PHYSICS_* */
    /* ragdoll pool (physics_ragdoll.c): ragdoll_blocks x ragdoll_block_size body and joint slots are added above
       max_bodies / max_joints; allocated spawns and joints never use them. 0 = no pool. */
    uint32_t ragdoll_blocks;
    uint32_t ragdoll_block_size;  /* parts per ragdoll, <= 64 */
} sg_physics_desc;

void sg_physics_desc_defaults(sg_physics_desc* d);

typedef enum sg_physics_body_type { SG_PHYSICS_STATIC = 0, SG_PHYSICS_KINEMATIC = 1, SG_PHYSICS_DYNAMIC = 2 } sg_physics_body_type;
typedef enum sg_physics_shape {
    SG_PHYSICS_SPHERE = 0,    /* dims[0] = radius */
    SG_PHYSICS_CAPSULE = 1,   /* along local Y: dims = (radius, half height of the segment) */
    SG_PHYSICS_BOX = 2,       /* dims = half extents */
    SG_PHYSICS_MESH = 3,      /* static triangle mesh: mesh_id from sg_physics_add_mesh */
    SG_PHYSICS_VOXEL = 4,     /* static voxel grid (sg_physics_set_voxels); body at the origin */
    SG_PHYSICS_HULL = 5,      /* convex hull (any type): mesh_id = hull id from sg_physics_add_hull; position/rotation =
                                 the hull's principal frame (see sg_physics_hull_info) */
    SG_PHYSICS_COMPOUND = 6,  /* several shapes (any type): mesh_id = compound id from sg_physics_add_compound; position /
                                 rotation = the compound's principal frame (sg_physics_compound_info) */
} sg_physics_shape;

typedef struct sg_physics_body_desc {
    int32_t  type;                /* sg_physics_body_type; mesh shapes are always static */
    uint32_t shape;               /* sg_physics_shape */
    float    dims[3];
    float    position[3];         /* centre of mass (shapes are centred on it) */
    float    rotation[4];
    float    linear_velocity[3];
    float    angular_velocity[3];
    float    density;             /* kg/m^3, 0 = 1000 */
    float    mass;                /* > 0 overrides density */
    float    friction;            /* combined sqrt(a*b) */
    float    restitution;         /* combined max(a, b) */
    float    gravity_scale;
    float    linear_damping, angular_damping;
    uint32_t user_id;             /* gameplay tag; also the export destination with SGP_EXPORT_BY_USER (SGP_NONE = none) */
    uint32_t entity_id;           /* scene / editor entity id (0 = none); see sg_physics_set_entity_map */
    uint32_t mesh_id;
    uint32_t flags;               /* SGP_BODY_* (hidden, no-sleep) */
    uint32_t group;               /* same nonzero group = no collision (ragdolls) */
    uint32_t filter;              /* category (low 16) | mask (high 16); 0 = SGP_FILTER_DEFAULT */
    float    entity_offset[3];    /* body = entity * offset: entity-space shape centre ... */
    float    entity_rotation[4];  /* ... and orientation (export reconstructs the entity transform); 0,0,0,0 = identity */
} sg_physics_body_desc;

void sg_physics_body_desc_defaults(sg_physics_body_desc* d);   /* dynamic unit-radius sphere at the origin */

typedef struct sg_physics_joint_desc {
    uint32_t body_a, body_b;
    float    anchor[3];           /* world anchor at the bodies' upload transforms */
    float    frame[4];            /* world joint frame (x = twist axis); 0,0,0,0 = identity */
    float    swing;               /* cone half angle (rad), 0 = free */
    int32_t  twist_enable;
    float    twist_min, twist_max;
    float    break_speed;         /* 0 = unbreakable */
    uint32_t user_id;
} sg_physics_joint_desc;

sg_result sg_physics_create(sg_context* ctx, const sg_physics_desc* desc, sg_physics** out);
void      sg_physics_destroy(sg_physics* phys);   /* waits for the device to be idle */
/* SG_PHYSICS_ASYNC_KERNELS: true once every kernel pipeline exists (the loader's set is adopted here, on the calling
   thread, in one step); false while they load, or for good when one failed (logged once). Every record_* and the
   immediate queries do nothing before it. Without the flag: always true. */
bool      sg_physics_ready(sg_physics* phys);

/* Blocking (init/editor): clears all simulation state; bodies [0, count) are set from descs (count <= max_bodies),
   all other slots are free. Joints are cleared. Meshes are kept. */
sg_result sg_physics_set_bodies(sg_physics* phys, const sg_physics_body_desc* descs, uint32_t count);
/* Blocking: joints [0, count) from descs (world anchors evaluated with the bodies as last set by set_bodies). */
sg_result sg_physics_set_joints(sg_physics* phys, const sg_physics_joint_desc* descs, uint32_t count);
/* Blocking: adds a static triangle mesh (BVH built on the CPU). vertices: vertex_count * stride_floats floats, xyz
   first. indices: 3 * tri_count (NULL = consecutive). Returns the mesh id for SG_PHYSICS_MESH bodies. */
sg_result sg_physics_add_mesh(sg_physics* phys, const float* vertices, uint32_t vertex_count, uint32_t stride_floats,
                              const uint32_t* indices, uint32_t tri_count, uint32_t* out_mesh_id);

/* Blocking (editor): writes bodies into explicit slots (others untouched; the slot high-water mark grows to cover
   them), or frees slots. Waits for the device to be idle first. */
sg_result sg_physics_write_bodies(sg_physics* phys, const uint32_t* slots, const sg_physics_body_desc* descs, uint32_t count);
sg_result sg_physics_free_bodies(sg_physics* phys, const uint32_t* slots, uint32_t count);
/* Blocking: adds a convex hull built from a point cloud (quickhull, <= SGP_HULL_MAX_VERTS vertices). The hull is
   stored in its principal frame; info (optional) returns where that frame sits in the input frame (centroid,
   rotation) plus volume and unit-density inertia, so a body placed at input-frame transform T must use
   position = T * centroid, rotation = T.rot * rotation (sg_physics_body_desc.entity_offset / entity_rotation can
   hold centroid / rotation so transform export gives back T). */
typedef struct sg_physics_hull_info {
    float    centroid[3];
    float    rotation[4];
    float    volume;
    float    inertia[3];       /* unit density, principal */
    float    inner_radius, bound_radius;
    uint32_t vertex_count, face_count, edge_count;
} sg_physics_hull_info;
sg_result sg_physics_add_hull(sg_physics* phys, const float* points, uint32_t count, uint32_t stride_floats,
                              uint32_t* out_hull_id, sg_physics_hull_info* info);
/* Blocking: a compound of up to SGP_COMPOUND_MAX_CHILDREN child shapes (sphere, capsule, box, hull), poses in a common
   input frame. Mass properties assume one density for all children (the body desc's density / mass). The compound
   is stored in its principal frame (origin = centre of mass); info returns that frame's placement in the input
   frame (use it like sg_physics_hull_info). */
typedef struct sg_physics_compound_child {
    uint32_t shape;            /* SG_PHYSICS_SPHERE / CAPSULE / BOX / HULL */
    float    position[3];      /* child centre (hull: of the hull's principal frame, i.e. input pos * hull centroid) */
    float    rotation[4];      /* 0,0,0,0 = identity (capsule: local Y = axis; hull: input rot * hull rotation) */
    float    dims[3];          /* as sg_physics_body_desc.dims */
    uint32_t hull_id;          /* SG_PHYSICS_HULL children */
} sg_physics_compound_child;
typedef struct sg_physics_compound_info {
    float centroid[3], rotation[4], volume, inertia[3], inner_radius, bound_radius;
    uint32_t child_count;
} sg_physics_compound_info;
sg_result sg_physics_add_compound(sg_physics* phys, const sg_physics_compound_child* children, uint32_t count,
                                  uint32_t* out_compound_id, sg_physics_compound_info* info);

/* Blocking: drops every hull and compound (bodies referencing them must be replaced too). */
sg_result sg_physics_clear_hulls(sg_physics* phys);

/* Blocking: static voxel occupancy grid (one per world). bits: 1 bit per cell, index (z * dims[1] + y) * dims[0] + x,
   bit (index & 31) of word (index >> 5). Collides with a body of shape SG_PHYSICS_VOXEL (static, place it at the
   origin with identity rotation; one such body). bits = NULL removes the grid. */
sg_result sg_physics_set_voxels(sg_physics* phys, const float origin[3], float voxel_size, const uint32_t dims[3], const uint32_t* bits);
/* Blocking: drops every mesh (bodies referencing them must be replaced too). */
sg_result sg_physics_clear_meshes(sg_physics* phys);
/* Blocking: the GPU entity id -> body map read by sgFindBody() (replaces the previous map). */
sg_result sg_physics_set_entity_map(sg_physics* phys, const uint32_t* entity_ids, const uint32_t* bodies, uint32_t count);
uint32_t  sg_physics_max_bodies(sg_physics* phys);
const sg_physics_desc* sg_physics_get_desc(sg_physics* phys);

/* Records one fixed step into `cmd` (outside any rendering scope): host commands → GPU commands → broadphase →
   narrowphase → substepped solve → sleep → queries (unless SG_PHYSICS_NO_QUERIES) → stats copy. No CPU readback;
   every count stays on the GPU (indirect dispatch). dt <= 0 uses 1 / tick_rate. */
void sg_physics_record_step(sg_physics* phys, VkCommandBuffer cmd, float dt);
/* Called by record_step at the start of every substep, before velocities are integrated (outside rendering, after a
   barrier; the callee's dispatches must end with one): gameplay that changes body velocities in the solver's own
   loop (the components' OnPhysicsStep). h = substep length in seconds. NULL fn removes it. */
typedef void (*sg_physics_substep_fn)(void* user, VkCommandBuffer cmd, uint32_t substep, float h);
void sg_physics_set_substep_hook(sg_physics* phys, sg_physics_substep_fn fn, void* user);
/* A profiler's scope round every kernel of a step: begin is given the kernel's name and returns what end is given
   (UINT32_MAX: no scope was opened). */
typedef uint32_t (*sg_physics_profile_begin_fn)(void* user, VkCommandBuffer cmd, const char* kernel);
typedef void (*sg_physics_profile_end_fn)(void* user, VkCommandBuffer cmd, uint32_t scope);
void sg_physics_set_profile_hook(sg_physics* phys, sg_physics_profile_begin_fn begin, sg_physics_profile_end_fn end, void* user);

/* ---- ragdoll pool hooks (physics_ragdoll.c). Body slots [body_base, body_base + blocks * block_size) and joint slots
   [joint_base, ...) belong to the pool; sg_physics_max_bodies returns body_base (the slots other code may use). */
void     sg_physics_ragdoll_pool(sg_physics* phys, uint32_t* body_base, uint32_t* joint_base, uint32_t* blocks, uint32_t* block_size);
/* Device addresses of the ragdoll slot and asset buffers (0 = no ragdolls: nothing is recorded); slot_capacity = slots
   in the slot buffer. record_step then runs the ragdoll command/tick kernels before applying commands. */
void     sg_physics_set_ragdolls(sg_physics* phys, uint64_t slots, uint64_t asset, uint32_t slot_capacity);
/* Per frame (outside rendering): track poses of instances that may ragdoll, export active ragdolls into the palette. */
void     sg_physics_record_ragdoll_frame(sg_physics* phys, VkCommandBuffer cmd);
/* Incremented whenever all bodies were reset (set_bodies): ragdoll state must be dropped (done by the next step). */
uint32_t sg_physics_reset_count(sg_physics* phys);
/* Edit mode: drops ragdoll state after a reset (hands EXTERNAL palettes back to animation) without stepping. */
void     sg_physics_record_ragdoll_reset(sg_physics* phys, VkCommandBuffer cmd);
/* Blocking (editor/tests): answers `count` query records (64 bytes each) against the current state through private
   buffers (the gameplay query queue is not touched) and copies the result records (80 bytes each) to results. */
sg_result sg_physics_query_immediate(sg_physics* phys, const void* records, uint32_t count, void* results);
/* refresh = rebuild bounds + grid first (needed when bodies changed without a step, e.g. in edit mode) */
sg_result sg_physics_query_immediate_ex(sg_physics* phys, const void* records, uint32_t count, void* results, bool refresh);
/* Records the bounds/grid rebuild alone (edit mode: makes queries see the bodies as they are, nothing moves). */
void      sg_physics_record_refresh(sg_physics* phys, VkCommandBuffer cmd);
void      sg_physics_set_gravity(sg_physics* phys, const float gravity[3]);

/* Records only the query pass (answers queued queries against the current state, empties the queue). */
void sg_physics_record_queries(sg_physics* phys, VkCommandBuffer cmd);
/* Writes body transforms [first, first + count) into dst (byte offset, stride bytes) as SGP_EXPORT_* format | flags.
   Destination index = dst_base + i, or the body's user id with SGP_EXPORT_BY_USER (SGP_EXPORT_FLAGGED: only bodies
   flagged SGP_BODY_EXPORT, e.g. scene bodies, whose user id is their scene instance slot). The SGP_EXPORT_POS_QUAT format
   matches the scene's SgInstance (position at word 0, rotation at word 4, stride 64). */
void sg_physics_record_export(sg_physics* phys, VkCommandBuffer cmd, sg_buffer* dst, VkDeviceSize offset,
                              uint32_t stride_bytes, uint32_t format_flags, uint32_t first, uint32_t count, uint32_t dst_base,
                              uint32_t dst_capacity /* destination elements, 0 = unchecked */);

/* Host-side commands / queries (same records as the GLSL helpers, 96 / 64 bytes each), appended to the GPU queues by
   the next record_step / record_queries. Copied; up to max_commands / max_queries per step. */
sg_result sg_physics_push_commands(sg_physics* phys, const void* records, uint32_t count);
sg_result sg_physics_push_queries(sg_physics* phys, const void* records, uint32_t count);

/* Buffers for gameplay passes (bind at sgpu_physics.glsl's SG_PHYS_BINDING_*, default 9..15). */
typedef struct sg_physics_buffers {
    sg_buffer* bodies;          /* SgBody[max_bodies] */
    sg_buffer* counters;        /* uint[SGC_COUNT] */
    sg_buffer* commands;        /* header + SgPhysCmd[max_commands] */
    sg_buffer* command_results; /* uvec4[max_commands] */
    sg_buffer* queries;         /* header + SgPhysQuery[max_queries] */
    sg_buffer* query_results;   /* SgPhysResult[max_queries] */
    sg_buffer* joints;          /* float[32 * max_joints] */
    sg_buffer* manifolds;       /* contact data (MANIFOLD_STRIDE floats per pair) */
    sg_buffer* pairs;           /* uint2 per pair */
    sg_buffer* constraints;     /* CON_STRIDE floats per pair (debug) */
    sg_buffer* events;          /* contact events (physics_layout.h), NULL while they are off */
    uint32_t   max_bodies, max_commands, max_queries, max_joints, max_pairs;
} sg_physics_buffers;
void     sg_physics_get_buffers(sg_physics* phys, sg_physics_buffers* out);
/* Appends the 7 gameplay binds (bodies, counters, commands, command results, queries, query results, joints) at
   base_binding..base_binding+6. Returns 7. */
uint32_t sg_physics_gameplay_binds(sg_physics* phys, uint32_t base_binding, sg_bind* out);
/* Kinds for a pipeline layout of the gameplay binds (all storage buffers). */
uint32_t sg_physics_gameplay_layout(uint32_t base_binding, sg_binding_layout* out);

typedef struct sg_physics_stats {
    uint64_t step;             /* step index the numbers belong to (0 = nothing available yet) */
    uint32_t bodies_alive, bodies_awake, body_slots;
    uint32_t pairs, contacts, joints;
    uint32_t commands, queries, commands_dropped, queries_dropped, spawn_failed;
    uint32_t grid_entries, large_bodies;
    uint32_t colors_used, color_serial;  /* graph-colour solver: parallel colours used, pairs in the overflow colour */
    uint32_t overflow;         /* bit 0 grid entries, 1 pairs, 2 colours, 3 large list, 4 body contact lists */
    double   gpu_ms;           /* step GPU time from timestamps, 0 if unavailable */
    uint32_t colors_late;      /* graph-colour solver: pairs the Jones-Plassmann rounds didn't colour */
} sg_physics_stats;
/* Non-blocking: newest stats whose step has completed on the GPU (a few steps old). SG_OK, or 1 if none yet. */
sg_result sg_physics_get_stats(sg_physics* phys, sg_physics_stats* out);

/* Blocking (tests/editor): copies SGP_BODY_FLOATS floats per body for [first, first + count). */
sg_result sg_physics_read_bodies(sg_physics* phys, uint32_t first, uint32_t count, float* out);
/* Blocking: SGP_RESULT_WORDS4 uvec4 per query result for [first, first + count). */
sg_result sg_physics_read_query_results(sg_physics* phys, uint32_t first, uint32_t count, void* out);
sg_result sg_physics_read_command_results(sg_physics* phys, uint32_t first, uint32_t count, void* out);
sg_result sg_physics_read_counters(sg_physics* phys, uint32_t* out /* SGC_COUNT */);

/* ---- contact events (physics_layout.h "contact events"). With a capacity > 0, every step ends (after the solve, before
   Finalize) with three small kernels that list the step's touching body pairs (one record each, at most `capacity`),
   flag the pairs that started touching, list the pairs that stopped (both against the previous step's pairs) and
   link a contact list per body. Nothing is recorded while they are off (0). Blocking the first time (creates the
   buffer); a reset clears them. The buffer's device address is also in the counters (SGC_EV_ADDR_*), which is how
   gameplay GLSL finds it (sgpu_components.glsl sgContact*). */
sg_result sg_physics_set_contact_events(sg_physics* phys, uint32_t capacity);
uint64_t  sg_physics_contact_events_address(sg_physics* phys);   /* 0 while off */
uint64_t  sg_physics_event_steps(sg_physics* phys);              /* steps recorded with events on (host count) */
/* Blocking (tests): copies the whole events buffer (at most max_words words). */
sg_result sg_physics_read_contact_events(sg_physics* phys, uint32_t* out, uint32_t max_words, uint32_t* words);

/* Where the kernels came from ("precompiled <dir>" or "compiled <hlsl>"). */
const char* sg_physics_shader_source(sg_physics* phys);

#endif
