/* scene_internal.h — private state of the scene module. */
#ifndef SGPU_SCENE_INTERNAL_H
#define SGPU_SCENE_INTERNAL_H

#include "scene.h"
#include "scene_vg.h"
#include "scene_bc.h"
#include "../core/core.h"
#include "../../third_party/cjson/cJSON.h"

#include <math.h>
#include <string.h>

#define SCENE_TEX_SIZE      1024u    /* every material texture is resampled to this square size and block-compressed (scene_bc.h) */
#define SCENE_MAX_TEXTURES  2048u    /* per map kind (SCENE_TEX_*): each kind is its own layer namespace / array */
#define SCENE_MAX_LIGHTS    256u
#define SCENE_MAX_LINES     262144u
#define SCENE_MAX_GIZMOS    4096u
#define SCENE_MAX_VIEWS     8u
#define SCENE_BLOOM_LEVELS  5u
#define SCENE_KEY_MAX       128
#define SCENE_NAME_MAX      96

/* GPU structs (must match shaders/scene/sgpu_scene.glsl) */
typedef struct gpu_instance { float position[4], rotation[4], scale[4]; uint32_t mesh, material, entity_id, flags; } gpu_instance;
typedef struct gpu_mesh {
    uint32_t first_index, index_count; int32_t vertex_offset; uint32_t vertex_count;
    float bounds[4], aabb_min[4], aabb_max[4];
    uint32_t submesh_first, submesh_count, pad0, pad1;
} gpu_mesh;
typedef struct gpu_submesh { uint32_t first_index, index_count, material, pad; } gpu_submesh;
typedef struct gpu_material { float color[4], emissive[4]; float roughness, metallic; int32_t texture; uint32_t flags; int32_t normal_texture, orm_texture, emissive_texture; uint32_t pad0; } gpu_material;   /* 64 bytes */
typedef struct gpu_camera { float position[4], rotation[4], params[4], chart_right[4], chart_up[4], chart_forward[4], sun_override[4]; } gpu_camera;
/* a GPU view camera (sg_views[k]): position.w = enabled, params = (fov, near, far, flags: 1 clip plane, 2 screen), clip = world
   plane, screen = world rectangle (centre, half right, half up) the image is fitted to (shaders/scene/sgpu_scene.glsl) */
typedef struct gpu_view_camera { float position[4], rotation[4], params[4], clip[4], screen[3][4]; } gpu_view_camera;
/* the camera buffer: sg_camera, sg_views[SG_SCENE_VIEWS], sg_view_flags (x = direct views with marked pixels, bits) */
#define SCENE_CAMERA_BYTES (sizeof(gpu_camera) + SG_SCENE_VIEWS * sizeof(gpu_view_camera) + 16)
#define SCENE_VIEW_FLAGS_OFFSET (sizeof(gpu_camera) + SG_SCENE_VIEWS * sizeof(gpu_view_camera))
typedef struct gpu_light { float position[4], color[4], direction[4], spot[4]; } gpu_light;
typedef struct gpu_gizmo { float model[16]; float color[4]; } gpu_gizmo;
/* skinning / animation (must match shaders/scene/sgpu_scene.glsl) */
typedef struct gpu_skin { uint32_t skeleton, palette, joint_count, flags; } gpu_skin;
/* rig: the first live skeleton with the same joints (names and parents in order): clips of one play on all of them */
typedef struct gpu_skeleton { uint32_t joint_first, joint_count, rig, pad1; float root[16]; } gpu_skeleton;
/* name_hash: FNV-1a 32 of the joint name. span = tin | tout << 16, the joint's interval in a depth-first walk: joint j
   is in the subtree of joint r exactly when tin[r] <= tin[j] < tout[r] (bone masks, sgpu_anim.glsl). mirror: the
   joint on the other side by name (hand_l <-> hand_r), itself for a centre joint. */
typedef struct gpu_joint_info { int32_t parent; uint32_t name_hash, span, mirror; float inverse_bind[16]; float rest_t[4], rest_r[4], rest_s[4]; } gpu_joint_info;
typedef struct gpu_pose { float t[4], r[4], s[4]; } gpu_pose;
typedef struct gpu_anim { uint32_t clip_a; float time_a, start_a, speed_a; uint32_t flags_a, clip_b; float time_b, start_b;
                          float speed_b; uint32_t flags_b; float fade_start, fade_duration; float layer; uint32_t pad[3]; } gpu_anim;
/* flags: 2 = step (no interpolation), 4 = open loop (SCENE_CLIP_OPEN: the last frame is not the first again, a loop's
   period is frame_count / fps); name_hash: FNV-1a 32 of the clip name */
typedef struct gpu_clip { uint32_t frame_first, frame_count, joint_count, flags; float fps, duration; uint32_t skeleton, name_hash; } gpu_clip;
#define SCENE_CLIP_STEP 2u
#define SCENE_CLIP_OPEN 4u
/* per palette entry: where the joint was in the world at the last animation commit and its velocity (sgpu_anim.glsl) */
typedef struct gpu_bone_motion { float position[4], velocity[4]; } gpu_bone_motion;
#define SCENE_SKIN_SKINNED  1u
#define SCENE_SKIN_EXTERNAL 2u
#define SCENE_SKIN_ANIMATED 4u
#define SCENE_ANIM_LOOP     1u

typedef struct scene_skeleton {
    char      key[SCENE_KEY_MAX];
    bool      alive, from_json;
    uint32_t  gen;
    uint32_t  joint_count;
    gpu_joint_info* joints;        /* internal (parents-first) order */
    char      (*names)[64];        /* internal order */
    uint32_t* to_internal;         /* caller index -> internal */
    uint32_t* to_caller;
    float     root[16];
    uint32_t  joint_first;         /* in the GPU joint-info table (assigned on upload) */
    uint32_t  rig_hash;            /* of the joint names and parents in internal order */
} scene_skeleton;

typedef struct scene_clip {
    char      key[SCENE_KEY_MAX];
    char      name[SCENE_NAME_MAX];
    bool      alive, from_json;
    uint32_t  gen;
    uint32_t  skeleton;
    uint32_t  frame_count, flags;
    float     fps;
    gpu_pose* frames;              /* [frame][joint] internal joint order */
    uint32_t  frame_first;         /* in the GPU frame table */
} scene_clip;

typedef struct scene_upload { uint32_t buffer; VkDeviceSize offset; uint32_t bytes; uint8_t* data; } scene_upload;   /* one-off GPU writes */
enum { SCENE_UP_POSE = 0, SCENE_UP_JOINTS = 1, SCENE_UP_MOTION = 2 };
typedef struct scene_anim_cpu scene_anim_cpu;   /* scene_anim.c: an entity animated by a CPU component */

typedef struct gpu_overlay_vertex { float position[3]; uint32_t color; } gpu_overlay_vertex;
typedef struct scene_overlay_batch { uint32_t primitive, first, count, flags; float width, bias; int32_t texture; float sprite_size; } scene_overlay_batch;
/* one text label (sg_overlay_text) with position / axes already in internal space (scene_text.c lays it out) */
typedef struct scene_text_item {
    const char* text;
    uint32_t    flags, color, outline_color;
    float       position[3], offset[2], size, outline, angle, weight;
    float       axis_x[3], axis_y[3];
} scene_text_item;

#define SG_INSTANCE_ALIVE       1u
#define SG_INSTANCE_VISIBLE     2u
#define SG_INSTANCE_SHADOW      4u
#define SG_INSTANCE_DYNAMIC     8u
#define SG_INSTANCE_SELECTED    16u
#define SG_INSTANCE_EDITOR_ONLY 32u
#define SG_INSTANCE_CURVED_BOUNDS 64u

#define SCENE_MAT_UNLIT       1u
#define SCENE_MAT_ALPHA_TEST  2u
#define SCENE_MAT_TRANSLUCENT 4u
#define SCENE_MAT_TWO_SIDED   8u
#define SCENE_MAT_BILLBOARD   16u
#define SCENE_MAT_BILLBOARD_Y 32u
#define SCENE_MAT_ADDITIVE    64u

/* Frame constants (std140, must match shaders/scene/scene_frame_fields.glsl). */
typedef struct scene_frame {
    float    view[16], proj[16], view_proj[16], inv_view_proj[16], shadow_view_proj[16];
    float    camera_pos[4];
    float    sun_dir[4];
    float    sun_color[4];
    float    sky_zenith[4], sky_horizon[4], sky_ground[4];
    float    ambient[4];
    float    fog_color[4];
    float    fog_params[4];
    float    frustum[6][4];
    float    shadow_frustum[6][4];
    uint32_t counts[4];
    uint32_t selection[8];
    float    viewport[4];
    float    grid[4];
    float    outline[4];
    float    shadow_params[4];
    float    camera_params[4];   /* x shadow distance, y shadow back distance, z shadow size, w GPU camera used */
    float    shadow_config[4];   /* x bias (m), y normal bias (m) */
    float    sky_params[4];      /* x skybox texture layer (-1 none), y skybox intensity */
    /* frame history of this view (scene_render.c "frame history") */
    float    prev_view_proj[16], prev_inv_view_proj[16];
    float    prev_camera_pos[4]; /* xyz, w = previous render's time */
    float    history[4];         /* x 1 = history valid, y seconds since the previous render, z render index, w 1 = G-buffer */
    uint32_t history_addr[4];    /* previous instances (xy), previous skin matrices (zw): buffer addresses, 0 = none */
} scene_frame;
/* the camera history record (scene_rt.cam_hist): viewProj, invViewProj, cameraPos of a render, the same order and
   spacing as the frame's prev_* fields */
#define SCENE_CAM_HIST_BYTES (16u * 4u * 2u + 16u)

#define SCENE_FLAG_GRID             1u
#define SCENE_FLAG_OUTLINE          2u
#define SCENE_FLAG_SHADOWS          4u
#define SCENE_FLAG_FOG              8u
#define SCENE_FLAG_HIDE_EDITOR_ONLY 16u
#define SCENE_FLAG_VIEW             32u   /* a direct view's frame (no further views) */
#define SCENE_FLAG_UNROLLED         64u   /* flat authored bounds for projected meshes */
#define SCENE_FLAG_GBUFFER          128u  /* the opaque pass writes the thin G-buffer + frame history */

/* ------------------------------------------------------------ registries */

typedef struct scene_submesh {
    uint32_t first_index;      /* local to the mesh's index array */
    uint32_t index_count;
    uint32_t material;         /* material id, UINT32_MAX = default (or the asset material, see asset_material) */
    int32_t  asset_material;   /* glTF: index into the mesh's asset materials (resolved to `material` on load) */
} scene_submesh;

typedef struct scene_asset_material {
    float color[4];
    float roughness, metallic;
    char  texture[600];        /* texture key, "" = none */
    char  normal_texture[600]; /* tangent-space normal map key, "" = none */
    char  orm_texture[600];    /* occlusion-roughness-metalness key (g roughness, b metalness), "" = none */
    float emissive[3];         /* linear emissive factor (x strength); 1 when only an emissive texture is given */
    char  emissive_texture[600]; /* emissive (self-illumination) map key (a base-array layer), "" = none */
} scene_asset_material;

typedef struct scene_mesh {
    char      key[SCENE_KEY_MAX];
    bool      alive, from_json, internal;
    uint32_t  gen;          /* load generation (mark and sweep of JSON content) */
    float*    vertices;     /* 8 floats per vertex */
    uint32_t  vertex_count;
    uint32_t* indices;
    uint32_t  index_count;
    /* "trace": a lighter mesh the ray scene traces in place of the asset's source (a virtual asset's collision proxy):
       8 floats a vertex like vertices, NULL = trace the source itself */
    float*    trace_vertices;
    uint32_t  trace_vertex_count;
    uint32_t* trace_indices;
    uint32_t  trace_index_count;
    scene_submesh* trace_submeshes;   /* the proxy's primitives: asset_material is the real mesh's material ordinal */
    uint32_t  trace_submesh_count;
    scene_submesh* submeshes; uint32_t submesh_count;
    scene_asset_material* asset_mats; uint32_t asset_mat_count;
    /* GPU geometry allocation */
    uint32_t  vtx_offset, vtx_alloc, idx_offset, idx_alloc;
    bool      uploaded;
    uint32_t  skeleton;      /* skinned: skeleton id (UINT32_MAX = rigid) */
    uint32_t* skin;          /* 4 uints per vertex (joints 2x u16 pairs, weights 2x unorm16 pairs) or NULL */
    /* glTF import: skeleton + clips found in the asset (registered by the loader) */
    scene_skeleton* import_skeleton;
    scene_clip*     import_clips; uint32_t import_clip_count;
    uint32_t  submesh_offset;  /* in the submesh table (assigned when the tables are rebuilt) */
    float     bmin[3], bmax[3], center[3], radius;
    /* Optional streamed render geometry; CPU vertices/indices remain an independent collision proxy. */
    char*     virtual_file;
    uint32_t* virtual_materials;
    uint32_t  virtual_material_count;
    uint32_t  virtual_copies;   /* "virtualCopies": N independent copies of the SGVG hierarchy per instance (scene_vg_gpu.h) */
    uint32_t  virtual_asset; /* asset index + 1; zero means the ordinary geometry path */
    uint32_t  virtual_vertex_count; /* authored count, including unreferenced vertices; no CPU collision allocation */
    uint32_t  virtual_published_asset; /* complete descriptor currently visible to the GPU */
    struct scene_mesh* legacy_fallback; /* retained ordinary render mesh while first virtual roots upload */
    uint32_t  virtual_grid_tile, virtual_grid_levels, virtual_grid_roots; /* "virtualGrid": procedural, no file */
    bool      pending;       /* its file was there but empty at load: on its way (sg_scene_file_changed), empty until then */
    /* level of detail (engine2, scene_lod.c): coarser index sets of the same vertices (skinning, palette unchanged), stored
       after the mesh's own indices in `indices` (index_count stays the mesh's own: collision, picking, export); the
       GPU holds gpu_index_count. lod_submeshes[(level - 1) * submesh_count + j], first_index local like submeshes. */
    uint32_t  gpu_index_count;       /* 0 = index_count */
    uint32_t  lod_levels;            /* coarser levels built (0 = none) */
    bool      lod_built;             /* tried (a mesh too small for levels stays at 0) */
    scene_submesh* lod_submeshes;
} scene_mesh;
static inline uint32_t scene_mesh_gpu_indices(const scene_mesh* m) { return m->gpu_index_count ? m->gpu_index_count : m->index_count; }

void scene_mesh_gltf_path(sg_scene* s, const cJSON* d, char* out, size_t cap);
bool scene_mesh_file_pending(sg_scene* s, const cJSON* d);

static inline scene_mesh* scene_mesh_render_source(scene_mesh* mesh)
{
    return mesh->legacy_fallback ? mesh->legacy_fallback : mesh;
}

typedef struct scene_material {
    char         key[SCENE_KEY_MAX];
    bool         alive, from_json;
    uint32_t     gen;
    gpu_material gpu;          /* gpu.texture = texture id (= array layer) or -1 */
} scene_material;

/* material map kinds: base colour (BC1 sRGB; emissive maps share this array and format), tangent-space normals (BC5),
   occlusion-roughness-metalness (BC1 linear). The mesh pixel programs' push descriptor set is at the device's 32: no
   fourth array. */
enum { SCENE_TEX_BASE = 0, SCENE_TEX_NORMAL = 1, SCENE_TEX_ORM = 2, SCENE_TEX_KINDS = 3 };

typedef struct scene_texture {
    char     key[600];
    bool     alive, from_json;
    uint8_t* blocks;           /* the encoded mip chain (scene_bc_chain_bytes(kind, SCENE_TEX_SIZE)); freed once uploaded */
    char*    source_path;      /* pending: an image file decoded + encoded at the next scene_textures_sync (scene_mesh.c) */
    uint8_t* source_data;      /* pending: an image file's bytes (owned) */
    size_t   source_bytes;
    bool     uploaded;
} scene_texture;

typedef struct scene_tex_set {
    scene_texture* items; uint32_t count, cap;
    sg_image gpu; uint32_t gpu_cap;   /* 2D array, SCENE_TEX_SIZE square, full mip chain; grows by bands (layers copied on the GPU) */
    size_t   pending_bytes;           /* source copies waiting for an encode */
} scene_tex_set;

typedef struct scene_entity_rec {
    sg_scene_entity pub;
    uint32_t        tint;      /* packed RGBA8 linear, 0 = none */
    uint32_t        palette, palette_count, skin_skeleton;   /* skinned: palette range (palette_count 0 = none) */
    char            name[SCENE_NAME_MAX];
    bool            unit_scale;   /* live entity with components: scale is the caller's (s&box) scale, like scene-file entities */
} scene_entity_rec;

typedef struct scene_env {
    float sky_zenith[3], sky_horizon[3], sky_ground[3], sky_intensity;
    float sun_dir[3];          /* towards the sun, normalized */
    float sun_color[3];        /* linear * intensity */
    float sun_size_deg;
    bool  shadows;
    float shadow_distance, shadow_bias, shadow_normal_bias, shadow_softness, shadow_strength;
    float ambient[3];          /* linear * intensity */
    bool  fog;
    float fog_color[3], fog_density, fog_start, fog_height_falloff;
    float exposure;
    int   tonemap;             /* 0 = ACES fit, 1 = AgX */
    float tonemap_saturation;  /* AgX: saturation around the luma after the curve */
    bool  auto_exposure;       /* meter each view's HDR and adapt (exposure stays the authored offset) */
    float ae_key, ae_min_ev, ae_max_ev, ae_speed_up, ae_speed_down, ae_dark_adapt;
    bool  bloom;
    float bloom_intensity, bloom_threshold, bloom_knee;
    int32_t skybox;            /* texture id (equirect), -1 none */
    float skybox_intensity;
} scene_env;

typedef struct scene_camera_desc {
    float position[3], target[3], rotation[4];
    bool  has_rotation;
    bool  ortho;
    float fov_deg, znear, zfar, ortho_size;
    float shift[2];   /* lens shift (a view camera's rise / shift): the picture moves by this much of the half frame, +x right, +y up */
} scene_camera_desc;

/* One render target set (a view). key NULL = the default set (module channel / sg_scene_render). */
typedef struct scene_rt {
    const void* key;
    bool        used, valid, rendered;
    sg_image    color, hdr, depth, linear_depth, ids;
    sg_image    full;                 /* a render scale below 1: the finished picture at the size of the view (ensure_full) */
    sg_image    bloom_down[SCENE_BLOOM_LEVELS]; /* upsample replaces each level in-place */
    uint32_t    bloom_levels;            /* allocated lazily, main views only */
    sg_image    vids, vdepth;             /* direct views: scratch ids + mask depth (created on first use) */
    uint32_t    width, height;
    sg_scene_targets targets;
    uint64_t    last_render;
    float       view[16], proj[16];   /* matrices of the last render (internal space) */
    /* async pick */
    bool        pick_pending, pick_recorded;
    uint32_t    pick_x, pick_y;
    uint64_t    pick_frame;
    float       pick_inv_vp[16];     /* clip -> internal space of the render that recorded the pick (engine2: pick depth) */
    uint32_t    pick_w, pick_h;
    uint32_t    readback_slot;       /* 16-byte slot in s->readback: id, ids.y, depth, 0 */
    /* frame history (always: the previous camera) and, in G-buffer mode, the thin G-buffer, the previous render's colour,
       depth, drawn instances and skin matrices, and the view's descriptor set (scene.h sg_scene_view_set_layout) */
    sg_buffer   cam_hist;            /* SCENE_CAM_HIST_BYTES */
    bool        hist_ok;             /* the previous render of this target set exists (same size) */
    float       last_time;
    uint64_t    renders;             /* renders of this target set */
    bool        gbuffer;             /* the targets below exist */
    sg_image    gnormal, galbedo, gvelocity, prev_hdr, prev_depth;
    sg_image    taa;                 /* taa.comp's output (G-buffer main views), copied back into hdr */
    bool        taa_history;         /* the previous render of this target set was resolved by taa.comp */
    bool        prev_images_ok;      /* prev_hdr / prev_depth hold a render */
    sg_buffer   prev_inst;           /* SgInstance[prev_inst_cap] as drawn by the last render */
    uint32_t    prev_inst_cap;
    bool        prev_inst_ok;
    sg_buffer   prev_skin;           /* skin matrices of the last render */
    bool        prev_skin_ok;
    sg_buffer   lod_state;           /* per instance slot: the level of detail this view drew last (cull.comp hysteresis) */
    uint32_t    lod_state_cap;
    VkDescriptorSet view_set;
    VkImageView view_set_views[8];   /* what view_set was written with */
    /* auto-exposure: histogram + adapted scale (shaders/scene/exposure_*.comp), zeroed before its first use */
    sg_buffer   exposure;
    bool        exposure_cleared;
    float       exposure_time;
} scene_rt;

#define SCENE_MAX_HOOKS 4

typedef struct scene_garbage { sg_buffer buf; sg_image img; VkImageView view; VkAccelerationStructureKHR as; VkDescriptorSet set; uint64_t value; bool armed; } scene_garbage;

typedef struct scene_dirty { uint32_t lo, hi; } scene_dirty;   /* element range [lo, hi), empty when lo >= hi */

struct sg_scene {
    sg_context*   ctx;
    sg_game*      profile_game; /* weak owner, only for opt-in timestamps; standalone scenes leave NULL */
    struct scene_vg* virtual_geometry;
    sg_scene_desc desc;
    cJSON*        doc;               /* last loaded document (JSON entities keep pointers into it) */
    char          base_dir[1024];
    char*         diagnostics;
    size_t        diag_len, diag_cap;

    /* world space of live-API input (sg_scene_space): p' = scale * B p, q' = qB q qB^-1, s' = scale * |B| s */
    uint32_t      space;
    float         w_scale, w_basis[9], w_quat[4], w_perm_abs[9];
    float         w_matrix[16], w_inverse[16];

    /* registries (ids = indices, stable; removed entries are reused) */
    scene_mesh*     meshes;    uint32_t mesh_count, mesh_cap;
    scene_material* materials; uint32_t material_count, material_cap;
    scene_tex_set   tex[SCENE_TEX_KINDS];   /* material maps by kind; gpu_material indexes each kind's own array */
    char*           mesh_signature;    /* printed "meshes" JSON + base dir */
    uint32_t        pending_meshes;    /* meshes whose file is on its way (scene_mesh.pending) */
    bool            late_textures;     /* a late mesh brought textures: encode and upload them when the batch ends */
    uint32_t        gizmo_mesh[4];     /* built-in gizmo shapes */

    /* skinning / animation */
    scene_skeleton* skeletons; uint32_t skeleton_count, skeleton_cap;
    scene_clip*     clips;     uint32_t clip_count, clip_cap;
    bool            skel_dirty, clips_dirty;
    gpu_skin*       skin_cpu;   scene_dirty skin_dirty;     /* per slot */
    gpu_anim*       anim_cpu;   scene_dirty anim_dirty;     /* per slot */
    uint32_t        palette_used, palette_cap;              /* bump allocator + free list */
    uint32_t*       palette_free; uint32_t palette_free_count, palette_free_cap;   /* (first, count) pairs */
    scene_upload*   uploads; uint32_t upload_count, upload_cap;
    sg_buffer       motion_gpu;    /* gpu_bone_motion per palette entry (animation commits write it) */
    sg_buffer       ragdollpose_gpu;   /* per palette entry: vec4 position (w = 1: a simulated part), vec4 rotation, model space: the physics module writes it, saRagdoll reads it */
    sg_buffer       animtarget_gpu;    /* mat4 per palette entry: the model-space joints animation alone gives (ragdoll drive / kinematic targets) */
    scene_anim_cpu* anim_cpus;     /* scene_anim.c */
    uint32_t        anim_cpu_count, anim_cpu_cap, anim_cpu_last;
    sg_buffer       skinverts, skins_gpu, anim_gpu, pose_gpu, joints_gpu, skinmats_gpu, skeletons_gpu, jointinfo_gpu,
                    clips_gpu, frames_gpu, skin_table;
    uint32_t        skins_gpu_cap, palette_gpu_cap, skeletons_gpu_cap, jointinfo_gpu_cap, clips_gpu_cap, frames_gpu_cap;
    double          epoch;
    float           anim_now;
    /* the animation + pose passes of a render, done once per game frame (engine2): a view render (rp->key) skips them
       when the last run had the same clock, no animation input was uploaded since and no game frame began since
       (anim_epoch: bumped by the scene module's begin_frame) */
    /* level of detail ("sgpu": { "lod": { ... } }, scene_lod.c) */
    struct { bool on; uint32_t levels, min_vertices; float grid[3], screen[3], hysteresis; int32_t force; } lod;
    uint64_t        anim_epoch, anim_done_epoch;
    float           anim_done_time;
    bool            anim_done;

    /* entities: dense records + id hash (CPU) + slots */
    scene_entity_rec* entities; uint32_t entity_count, entity_cap;
    uint32_t*         ent_hash; uint32_t ent_hash_cap;          /* pairs (id, dense index + 1) */
    uint32_t*         slot_entity;                               /* per slot: entity id or 0 */
    uint32_t*         free_slots; uint32_t free_count;
    uint32_t          capacity;                                  /* instance slots */
    gpu_instance*     inst;                                      /* CPU mirror of the instance SSBO */
    uint32_t          pool_base, pool_size;                      /* GPU instance pool: slots the CPU never hands out */
    bool              pool_dirty;
    scene_dirty       inst_dirty;
    uint32_t*         emap; uint32_t emap_pairs, emap_used;      /* GPU entity map mirror (id, slot); tombstone id = ~0 */
    scene_dirty       emap_dirty;
    bool              tables_dirty, materials_dirty, lights_dirty, gizmos_dirty, draw_cap_dirty;

    gpu_light         lights[SCENE_MAX_LIGHTS]; uint32_t light_count;
    gpu_gizmo*        gizmos; uint32_t gizmo_count; uint32_t* gizmo_shape; uint8_t* gizmo_top;
    gpu_overlay_vertex* overlay_verts; uint32_t overlay_vcount;
    scene_overlay_batch* overlay_batches; uint32_t overlay_bcount;
    bool              overlay_dirty;
    gpu_overlay_vertex* text_verts; uint32_t text_vcount, text_vcap;          /* overlay text glyphs (scene_text.c) */
    scene_overlay_batch* text_batches; uint32_t text_bcount, text_bcap;
    sg_image          font_img;          /* the font's SDF atlas (1x1 placeholder until the first text) */
    bool              font_ready;
    scene_env         env;
    bool              env_sun_from_light;
    scene_env         env_base;          /* environment before a SUN light overrode it */
    scene_camera_desc camera;
    bool              camera_override;
    float             override_view[16], override_proj[16];
    float             cur_view[16], cur_proj[16];

    /* GPU */
    sg_buffer vertices, indices;  uint32_t geo_vcap, geo_icap, geo_vused, geo_iused, geo_waste;
    sg_buffer instances, meshes_gpu, submeshes_gpu, materials_gpu, lights_gpu, entity_map, gizmos_gpu;
    uint32_t  meshes_gpu_cap, submeshes_gpu_cap, materials_gpu_cap, gizmos_gpu_cap, submesh_total;
    sg_buffer overlay_gpu; uint32_t overlay_gpu_cap;
    sg_buffer frame_ubo;
    sg_buffer* frame_user;   /* sg_scene_set_frame_user: copied after the frame constants at every render */
    sg_buffer camera_gpu;                 /* SgCamera (112 bytes), GPU-driven game camera and optional chart frame */
    sg_buffer pool_gpu;                   /* SgSceneAlloc: top, size, base, pad, stack[size] */
    char*     camera_signature;
    sg_buffer draws, counts, draw_info;   /* draw_lists lists x draw_cap (4 + 2 per draw variant when variants are on) */
    sg_buffer draw_info_prev;   /* indirect draws read on the CPU (core indirect_emu.c: the iOS simulator) draw last frame's
                                   lists: the draws read last frame's draw_info too (copied before the cull), else 0 */
    uint32_t  draw_lists, draw_variants;  /* allocated lists; variants requested (sg_scene_set_draw_variants) */
    sg_buffer claims;  uint32_t claims_cap;   /* per instance slot: variant << 24 | user index, 0 = the scene draws it */
    uint32_t  draw_cap;
    uint32_t  mesh_parts_max;   /* the most submeshes any mesh has: draws one instance can take */
    sg_buffer lines_gpu;  uint32_t lines_gpu_cap;
    sg_buffer readback;                   /* host-visible: 16-byte slots per view (async picks), [0] sync */
    sg_image  shadow;
    scene_rt  rts[SCENE_MAX_VIEWS];
    scene_garbage* garbage; uint32_t garbage_count, garbage_cap;

    /* secondary views (sg_scene_set_direct_views / sg_scene_view_texture) */
    uint32_t  direct_views;               /* bit k: view k may be shown directly */
    sg_buffer view_ubo;                   /* a direct view's frame constants */
    sg_pipeline viewmask_pipe, sky_view;  /* mask depth from the ids flags; sky drawn only where the mask lets it */
    struct scene_tex_view {
        uint32_t width, height, every;    /* configured (project.json sgpu.views[k]) */
        bool     used;                    /* a texture view (someone sampled it) */
        uint64_t renders;                 /* main renders seen (cadence) */
        sg_image published;               /* RGBA16F, sampled */
    } tex_views[SG_SCENE_VIEWS];

    sg_pipeline interp_pipe;
    /* render interpolation (sg_scene_interp_*): instance transforms at the start of the last tick, and the real
       transforms while a render draws the interpolated ones */
    sg_buffer   interp_prev, interp_stash;
    uint32_t    interp_cap;
    bool        interp_valid;
    float       interp_alpha;
    sg_pipeline anim_pipe, pose_pipe, camera_pipe, cull, forward, forward_2s, forward_blend, shadow_pipe, sky, grid, lines_pipe, lines_xray,
                gizmo_depth_pipe, gizmo_top_pipe, overlay_depth_pipe, overlay_top_pipe, composite, taa_pipe;
    sg_pipeline bloom_down_pipe, bloom_up_pipe;
    sg_pipeline exposure_hist_pipe, exposure_adapt_pipe;
    sg_pipeline vg_depth, vg_depth_two_sided; /* provisional camera depth; no colour/ID attachments */
    sg_pipeline vg_unseed;   /* depth-only full-screen far-depth overwrite: drops a seeded cut after selection overflow */
    bool        vg_seeded;   /* this render's camera depth already holds the provisional virtual-geometry cut */
    sg_pipeline vg_debug, vg_debug_two_sided, vg_debug_blend; /* created only when geometry debugging is enabled */
    uint32_t    vg_debug_failed;
    bool        pipelines_ready;
    struct sg_pipe_batch* pipe_batch;   /* a progressive load: the pipelines still being created on workers (core.h) */
    bool        pipe_failed;       /* one of them failed (logged once): the scene stays empty */
    VkSampler   samp_linear, samp_nearest;
    VkSampler   samp_bloom;
    VkSampler   samp_clamp;       /* linear, clamp to edge, no mips (history colour) */

    uint32_t       selection[8];
    uint32_t       overlays;
    float          render_scale;      /* sg_scene_set_render_scale; 0 = 1 */
    uint32_t       geometry_debug;
    bool           runtime_overlay_text; /* standalone text visibility, independent of the editor overlay mask */
    sg_scene_line* lines; uint32_t line_count; bool lines_dirty;

    sg_scene_hook hooks[SCENE_MAX_HOOKS]; uint32_t hook_count;   /* render hooks (sg_scene_add_hook) */

    /* G-buffer mode (sg_scene_set_gbuffer, SGPU_GBUFFER): the opaque pipelines' attachment set */
    bool          gbuffer_requested;
    int           gbuffer_env;           /* -1 unset, 0 forced off, 1 forced on (SGPU_GBUFFER) */
    bool          gbuffer_built;         /* forward / forward_2s / sky / sky_view were created for the G-buffer */
    VkFormat      gnormal_format;
    VkDescriptorSetLayout view_set_layout;
    VkDescriptorPool view_pool;
    /* ray scene (scene_ray.c): BLAS per mesh, TLAS of the instances built on the GPU every render */
    struct scene_ray* ray;
    bool          ray_requested;
    bool          ray_env;               /* SGPU_RAY_SCENE=1 */
    sg_pipeline   ray_pipe;              /* shaders/scene/rt_instances.comp */

    uint64_t frame_index;
    uint32_t load_gen;
    uint32_t comp_gen;         /* live entities' components changed (sg_game_set_entity_components) */
    uint32_t clone_gen;        /* entities cloned at run time (scene_clone_entity): part of sg_scene_generation */
    float    time;
};

/* ------------------------------------------------------------ scene.c internals */
void      scene_diag(sg_scene* s, const char* fmt, ...);
/* retire GPU objects: destroyed once every command buffer recorded before now has completed */
void      scene_retire_buffer(sg_scene* s, sg_buffer* b);
void      scene_retire_image(sg_scene* s, sg_image* img);
void      scene_retire_view(sg_scene* s, VkImageView view);
void      scene_collect_garbage(sg_scene* s, bool force);
/* registries */
int32_t   scene_mesh_add(sg_scene* s, const char* key, bool from_json);         /* new or existing id; frees old content */
void      scene_mesh_release(sg_scene* s, uint32_t id);
void      scene_material_release(sg_scene* s, uint32_t id);
void      scene_texture_release(sg_scene* s, int kind, uint32_t id);
int32_t   scene_material_find(sg_scene* s, const char* key);
int32_t   scene_material_add(sg_scene* s, const char* key, bool from_json);
int32_t   scene_texture_find(sg_scene* s, int kind, const char* key);
/* registers a texture of a kind under key (new or replaced): an image file (path, or its bytes: copied) decoded and
   encoded in parallel at the next scene_textures_sync, or rgba pixels encoded now */
int32_t   scene_texture_add_source(sg_scene* s, int kind, const char* key, const char* path, const void* data, size_t bytes, bool from_json);
int32_t   scene_texture_add_rgba(sg_scene* s, int kind, const char* key, const uint8_t* rgba, int w, int h, bool from_json);
VkFormat  scene_texture_format(int kind);
uint32_t  scene_texture_flags(sg_scene* s, int kind);   /* SCENE_BC_* encode flags of a kind (normal maps: the y flip) */
/* geometry + tables */
sg_result scene_mesh_upload(sg_scene* s, uint32_t id);   /* allocates + immediate copy into the geometry buffers */
sg_result scene_textures_sync(sg_scene* s);               /* encodes pending sources, uploads new/changed layers (immediate) */
/* entities */
scene_entity_rec* scene_entity_get(sg_scene* s, uint32_t id);
scene_entity_rec* scene_entity_upsert(sg_scene* s, uint32_t id, bool* created);
void      scene_entity_remove(sg_scene* s, uint32_t id);
void      scene_entities_clear(sg_scene* s, bool json_only);
void      scene_entity_write(sg_scene* s, scene_entity_rec* e);   /* CPU mirror + dirty */
sg_result scene_ensure_capacity(sg_scene* s, uint32_t needed);
void      scene_lod_defaults(sg_scene* s);                        /* scene_lod.c */
void      scene_lod_configure(sg_scene* s, const cJSON* lod);    /* "sgpu": { "lod": {...} } */
void      scene_mesh_build_lod(sg_scene* s, scene_mesh* m);
/* Clones a document entity `count` times at run time (engine2): each clone is a copy of the source's document entry
   (mesh, material, skin, animation, body, components) with a new id, appended to the document with
   "clone": {"source", "index", "tag"}. position (native metres, may be NULL) places every clone there instead of the
   source's place. ids receives the new ids (count of them). */
sg_result scene_clone_entity(sg_scene* s, uint32_t source, uint32_t count, uint32_t tag, const float* position, uint32_t* ids);
uint32_t  scene_remove_clones(sg_scene* s, uint32_t* ids, uint32_t max);   /* (a reset) the clones' ids, how many */
sg_result scene_set_gpu_pool(sg_scene* s, uint32_t size);
void      scene_mark(scene_dirty* d, uint32_t lo, uint32_t hi);
/* uploads every dirty CPU mirror into cmd (vkCmdUpdateBuffer); sg_scene_render calls it first */
sg_result scene_flush(sg_scene* s, VkCommandBuffer cmd);
sg_result scene_flush_now(sg_scene* s);
void      scene_set_space(sg_scene* s, uint32_t space);
void      scene_apply_environment(sg_scene* s, const cJSON* env, bool live);

/* ------------------------------------------------------------ scene_skin.c */
void      scene_skin_init(sg_scene* s);
void      scene_skin_destroy(sg_scene* s);
int32_t   scene_skeleton_register(sg_scene* s, scene_skeleton* sk);   /* takes ownership of the arrays; returns id */
int32_t   scene_clip_register(sg_scene* s, scene_clip* c);
void      scene_skeleton_free_data(scene_skeleton* sk);
void      scene_clip_free_data(scene_clip* c);
void      scene_entity_skin_update(sg_scene* s, scene_entity_rec* e);  /* (re)assigns the palette after a mesh change */
void      scene_entity_skin_release(sg_scene* s, scene_entity_rec* e);
sg_result scene_skin_flush(sg_scene* s, VkCommandBuffer cmd);
sg_result scene_skin_ensure_capacity(sg_scene* s, uint32_t instance_capacity);
int32_t   scene_clip_find(sg_scene* s, uint32_t skeleton, const char* name);
void      scene_anim_play(sg_scene* s, uint32_t slot, uint32_t clip, float time, float speed, uint32_t flags, float fade, float weight);
sg_result scene_skin_geo_upload(sg_scene* s, uint32_t mesh_id);   /* skin vertex data next to the geometry */
void      scene_skin_bounds(scene_mesh* m);
void      scene_skin_queue_upload(sg_scene* s, uint32_t buffer, VkDeviceSize offset, const void* data, uint32_t bytes);
/* builds the internal (parents-first) skeleton from caller arrays; live = convert from the live world space */
uint32_t scene_name_hash(const char* name);
void     scene_anim_destroy(sg_scene* s);   /* scene_anim.c */
sg_result scene_skeleton_build(sg_scene* s, const char* key, uint32_t n, const int32_t* parents, const float* rest10,
                               const float* inv_bind16, const char* const* names, bool live, scene_skeleton* out);

/* ------------------------------------------------------------ scene_mesh.c */
/* Builds a mesh from its JSON description (primitive / gltf / obj) into m (vertices, indices, submeshes). */
sg_result scene_mesh_build(sg_scene* s, const cJSON* desc, scene_mesh* m);
void      scene_mesh_free_data(scene_mesh* m);
void      scene_mesh_finalize(scene_mesh* m);   /* normals if missing, bounds, default submesh */
void      scene_build_gizmo_meshes(sg_scene* s);
/* Texture cache: a file or memory image under `key` as a map of kind (decoded + encoded at the next sync). Returns id or -1. */
int32_t   scene_texture_from_file(sg_scene* s, int kind, const char* path);
int32_t   scene_texture_from_memory(sg_scene* s, int kind, const char* key, const void* data, size_t bytes);
/* decodes + block-compresses every pending texture source (parallel, disk cache next to the shader cache) */
sg_result scene_textures_encode_pending(sg_scene* s);

/* ------------------------------------------------------------ scene_render.c */
sg_result scene_render_init(sg_scene* s);
bool      scene_gbuffer_mode(sg_scene* s);   /* the effective G-buffer mode (request, SGPU_GBUFFER) */
void      scene_retire_as(sg_scene* s, VkAccelerationStructureKHR as);
void      scene_retire_set(sg_scene* s, VkDescriptorSet set);
/* ------------------------------------------------------------ scene_ray.c */
/* Builds new / changed BLASes and the TLAS of every instance (GPU-written records) into cmd; writes the ray fields of
   the skin table (binding 23). No-op unless ray tracing is requested and supported. frame_flags: SCENE_FLAG_*. */
void      scene_ray_update(sg_scene* s, VkCommandBuffer cmd, uint32_t frame_flags);
void      scene_ray_destroy(sg_scene* s);
/* the ray fields of the skin table: TLAS, mesh table and geometry table addresses, flags (1 = built), mesh count */
void      scene_ray_table(sg_scene* s, uint64_t addr[3], uint32_t* flags, uint32_t* mesh_count);
sg_result scene_ray_init_pipeline(sg_scene* s);
/* scene_text.c */
sg_result scene_text_init(sg_scene* s);
void      scene_text_destroy(sg_scene* s);
sg_result scene_text_set(sg_scene* s, const scene_text_item* items, uint32_t count);
sg_result scene_text_font_upload(sg_scene* s);
void      scene_render_destroy(sg_scene* s);
scene_rt* scene_rt_get(sg_scene* s, const void* key, bool create);
void      scene_rt_release(sg_scene* s, const void* key);

/* ------------------------------------------------------------ math (column-major, m[col*4 + row]) */
static inline void m4_identity(float* m) { memset(m, 0, 64); m[0] = m[5] = m[10] = m[15] = 1.0f; }
static inline void m4_mul(float* out, const float* a, const float* b) {
    float r[16];
    for (int c = 0; c < 4; c++)
        for (int rr = 0; rr < 4; rr++)
            r[c * 4 + rr] = a[0 * 4 + rr] * b[c * 4 + 0] + a[1 * 4 + rr] * b[c * 4 + 1] + a[2 * 4 + rr] * b[c * 4 + 2] + a[3 * 4 + rr] * b[c * 4 + 3];
    memcpy(out, r, 64);
}
static inline void m4_transform(const float* m, const float* v4, float* out4) {
    float r[4];
    for (int i = 0; i < 4; i++) r[i] = m[0 + i] * v4[0] + m[4 + i] * v4[1] + m[8 + i] * v4[2] + m[12 + i] * v4[3];
    memcpy(out4, r, 16);
}
static inline float v3_dot(const float* a, const float* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
static inline void v3_cross(const float* a, const float* b, float* o) {
    float r[3] = { a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0] };
    memcpy(o, r, 12);
}
static inline float v3_len(const float* a) { return sqrtf(v3_dot(a, a)); }
static inline void v3_norm(float* a) { float l = v3_len(a); if (l > 1e-20f) { a[0] /= l; a[1] /= l; a[2] /= l; } }
static inline void v3_sub(const float* a, const float* b, float* o) { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; }
static inline void m3_mul_v(const float* m /* col-major */, const float* v, float* o) {
    float r[3] = { m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2] };
    memcpy(o, r, 12);
}

bool m4_invert(const float* m, float* out);
void m4_look_at(float* m, const float* eye, const float* target, const float* up);
void m4_perspective_rz(float* m, float fovy_rad, float aspect, float znear, float zfar);   /* reverse-Z, zfar <= 0: infinite */
void m4_ortho_rz(float* m, float l, float r, float b, float t, float n, float f);
void m4_from_trs(float* m, const float* pos, const float* quat, const float* scale);
void quat_to_m3(const float* q, float* m3 /* column-major 3x3 */);
void m3_to_quat(const float* m3 /* column-major */, float* q);
void quat_mul(const float* a, const float* b, float* out);
uint32_t pack_unorm4(const float* rgba);
void srgb_to_linear3(const float* in, float* out);

#endif
