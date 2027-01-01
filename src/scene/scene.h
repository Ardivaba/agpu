/*
 * scene.h — GPU scene + raster renderer (internal module API; the game layer wraps it for sgpu.h).
 *
 * A scene owns: one vertex + index buffer with every mesh, an instance SSBO (one 64-byte SgInstance per entity
 * slot — the integration point for gameplay/physics compute), mesh/material/light SSBOs, a material texture
 * array, an entity-id hash map SSBO, its render targets and pipelines. See src/scene/README.md for the JSON
 * format, the per-frame call order and the GLSL binding layout (shaders/scene/sgpu_scene.glsl).
 *
 * Conventions: meters, +Y up, right-handed. Camera matrices are column-major float[16]; view looks down -Z;
 * projection is REVERSE-Z with depth range [0,1] (near = 1, far = 0) and clip-space y up. A conventional
 * [0,1] projection (e.g. System.Numerics CreatePerspectiveFieldOfView, m[10] < 0) is detected and converted.
 * Render targets are stored bottom-up (row 0 = bottom of the screen), like every Shadertoy buffer; present them
 * with the same vertical flip as the Image pass.
 */
#ifndef SGPU_SCENE_H
#define SGPU_SCENE_H

#include "../core/gpu.h"
#include "sgpu.h"
#include "cJSON.h"   /* sg_scene_clip_defines takes the project document */

typedef struct sg_scene sg_scene;

typedef struct sg_scene_desc {
    uint32_t max_instances;     /* instance slot capacity; 0 = max(1024, 2 * entities in the first load) */
    uint32_t shadow_size;       /* directional shadow map resolution, 0 = 2048 */
    uint32_t flags;             /* SG_SCENE_* */
    uint32_t gpu_instances;     /* GPU instance pool size (sgSceneAllocInstance), 0 = none; scene.json "gpu_instances" too */
} sg_scene_desc;

enum {
    SG_SCENE_EDITOR_OVERLAYS = 1u << 0,   /* start with grid + selection outline on */
};

/* Overlay flags (sg_scene_set_overlays). */
enum {
    SG_SCENE_OVERLAY_GRID    = 1u << 0,
    SG_SCENE_OVERLAY_OUTLINE = 1u << 1,
    SG_SCENE_OVERLAY_LINES   = 1u << 2,
    SG_SCENE_OVERLAY_GIZMOS  = 1u << 3,
    SG_SCENE_OVERLAY_EDITOR  = 1u << 4,   /* sg_game_set_overlay batches */
};

/* ------------------------------------------------------------ lifetime / JSON */
sg_result   sg_scene_create(sg_context* ctx, const sg_scene_desc* desc, sg_scene** out);   /* empty scene */
void        sg_scene_destroy(sg_scene* scene);   /* waits for the device to be idle */
/* Load or update from a JSON file / string. Relative asset paths resolve against base_dir (file: its folder).
   Updating keeps the GPU slot of every entity whose id already exists (so slot indices held by gameplay /
   physics stay valid), frees slots of removed entities and allocates new ones. Blocking upload. */
sg_result   sg_scene_load_file(sg_scene* scene, const char* path);
sg_result   sg_scene_load_json(sg_scene* scene, const char* json, const char* base_dir);
/* Restores the GPU scene state to the loaded file: instance transforms from the CPU mirror and sg_camera from the
   file camera (enabled = 0). For sg_game_reset. Blocking. */
sg_result   sg_scene_reset_gpu(sg_scene* scene);
/* Serializes the scene, with entity transforms read back from the GPU instance buffer (so physics- or
   gameplay-driven motion is captured). Blocking. Returns malloc'd UTF-8 (free with free()/sg_free). */
char*       sg_scene_to_json(sg_scene* scene);
/* Increments on every JSON load/update (modules that mirror scene data rebuild when it changes). */
/* Changes whenever the scene is (re)loaded or a live entity's components change (sg_game_set_entity_components). */
uint32_t    sg_scene_generation(sg_scene* scene);
uint32_t    sg_scene_document_generation(sg_scene* scene);   /* sg_scene_generation without run-time clones */
/* sgpu.h sg_game_file_changed: a model that was on its way at load is there now (path NULL: the batch is complete) */
sg_result   sg_scene_file_changed(sg_scene* scene, const char* path);
/* Warnings of the last load ("scene: ..." lines), never NULL. */
const char* sg_scene_diagnostics(sg_scene* scene);

/* ------------------------------------------------------------ camera */
/* Editor camera override (highest priority: beats the GPU camera sg_camera and the scene file camera).
   NULL view or proj = no override. */
void sg_scene_set_camera(sg_scene* scene, const float* view16, const float* proj16);
/* Convenience: perspective camera looking from eye at target (+Y up), vertical fov in degrees. */
void sg_scene_set_camera_lookat(sg_scene* scene, const float eye[3], const float target[3], float fov_deg, float znear, float zfar);
/* The matrices used by the next/last render (aspect from the last render size). */
void sg_scene_get_camera(sg_scene* scene, float view16[16], float proj16[16]);

/* ------------------------------------------------------------ rendering */
typedef struct sg_scene_targets {
    sg_image* color;        /* RGBA8 UNORM, tonemapped + sRGB-encoded + overlays: Shadertoy `scene` channel / present */
    sg_image* hdr;          /* RGBA16F linear HDR before tonemapping */
    sg_image* depth;        /* D32 reverse-Z depth (1 = near, 0 = sky) */
    sg_image* linear_depth; /* R32F view-space depth in meters (far plane for sky): Shadertoy `scene_depth` channel */
    sg_image* ids;          /* RG32UI per pixel: r = entity id (0 = none), g = flags (bit 0 selected) */
    uint32_t  width, height;
    sg_image* normal;       /* G-buffer mode (sg_scene_gbuffer), else NULL: RGBA16 oct normal xy, roughness, metalness */
    sg_image* albedo;       /*   RGBA8 sRGB base colour, a = lit */
    sg_image* velocity;     /*   RG16F uv now - uv in the previous render */
} sg_scene_targets;

/* Records culling, shadow, forward, overlay and composite passes into `cmd` (outside any rendering scope).
   Recreates targets when the size changes (waits for the device idle first). Afterwards color, hdr, depth and
   linear_depth are in SHADER_READ_ONLY_OPTIMAL and ids in GENERAL. `time` (seconds) is passed to shaders. */
sg_result sg_scene_render(sg_scene* scene, VkCommandBuffer cmd, uint32_t width, uint32_t height, float time);
/* the share of its width and height the game's own picture (key NULL) is drawn with, 0.25 .. 1: a slower card. The screen UI stays sharp: it is drawn over the stretched picture */
void      sg_scene_set_render_scale(sg_scene* scene, float scale);
/* Weak owning game for optional named GPU timestamps; standalone scene renderers leave this unset. */
void sg_scene_set_profile_game(sg_scene* scene, sg_game* game);
const sg_scene_targets* sg_scene_get_targets(sg_scene* scene);

/* Render with explicit parameters: one target set per `key` (a view; NULL = the default set used by sg_scene_render
   and the `scene` channels), an optional camera in the live world space, per-render overlays. */
typedef struct sg_scene_render_params {
    const void*  key;          /* target set (e.g. the sg_view*), NULL = default */
    uint32_t     width, height;
    uint32_t     full_width, full_height;  /* larger than width x height: the finished picture is stretched to this, and what comes after it (screen UI) is drawn at that size; 0 = the same */
    const float* view16;       /* NULL = camera priority chain (editor override > sg_camera > scene file) */
    const float* proj16;
    uint32_t     overlays;     /* SG_SCENE_OVERLAY_* for this render */
    uint32_t     flags;        /* SG_SCENE_RENDER_* */
    float        time;
    uint32_t     camera_view;  /* 0 = the camera chain above; k + 1 = GPU view camera k (sg_views[k]: a texture view) */
} sg_scene_render_params;
enum { SG_SCENE_RENDER_HIDE_EDITOR_ONLY = 1u << 0, SG_SCENE_RENDER_UNROLLED = 1u << 1 /* for render hooks: sgViewUnrolled */,
       SG_SCENE_RENDER_VIEW = 1u << 2,  /* a secondary view: a texture view's render, or a direct view's draw_view hook */
       SG_SCENE_RENDER_OPAQUE_READY = 1u << 3, /* hook info only: opaque color/ids must be preserved; depth is readable in prepare_lit */
       SG_SCENE_RENDER_VG_SEEDED = 1u << 4, /* hook info, depth pre-pass: the camera depth already holds the virtual-geometry cut */
       SG_SCENE_RENDER_VG_ONLY = 1u << 5,   /* hook info, depth pre-pass: draw only virtual geometry (the overflow redraw) */
       SG_SCENE_RENDER_DEPTH_COMPLETE = 1u << 6 /* hook info, opaque pass: the camera depth holds the final virtual-geometry
                                               cut exactly, so virtual draws shade with an EQUAL test (no depth write:
                                               early depth rejection despite alpha discard, every pixel shaded once) */ };

/* ---- secondary views: GPU view cameras (shaders/scene/sgpu_scene.glsl sg_views[k], written by gameplay on the GPU)
   Direct: a surface marks its pixels (ids flag bits 8..11 = view + 1: the components' sgShowView) and every render
   with direct views draws the scene again from that view's camera into exactly those pixels (a mask pass into a
   scratch depth, an optional oblique clip plane; depth 1). Texture: the view renders into its own target set at its
   own size every `every` frames before the main render, and its HDR result is copied into a sampled image (anything
   inside the view itself sees the previous copy: a target is never sampled while it is rendered). */
#define SG_SCENE_VIEWS 8u
void      sg_scene_set_direct_views(sg_scene* scene, uint32_t view_mask);   /* bit k: view k may be shown directly */
void      sg_scene_set_view_config(sg_scene* scene, uint32_t view, uint32_t width, uint32_t height, uint32_t every);
/* The sampled image of texture view k (RGBA16F linear HDR, SHADER_READ_ONLY_OPTIMAL); makes view k a texture view.
   Created at the configured size (blocking, cleared to black), valid until the scene is destroyed; NULL if k >= 8. */
sg_image* sg_scene_view_texture(sg_scene* scene, uint32_t view);
sg_result sg_scene_render_ex(sg_scene* scene, VkCommandBuffer cmd, const sg_scene_render_params* params);
const sg_scene_targets* sg_scene_get_view_targets(sg_scene* scene, const void* key);
void      sg_scene_release_view(sg_scene* scene, const void* key);
/* Render hooks: other modules (the components module's OnRenderPixel programs) drawing inside the scene's own passes.
   The opaque pass has color attachments 0 = hdr (linear HDR) and 1 = ids (entity id, flags bit 0 = selected) and a
   reverse-Z depth attachment (GREATER_OR_EQUAL, cleared to 0 = far), in these formats: */
#define SG_SCENE_FORMAT_HDR   VK_FORMAT_R16G16B16A16_SFLOAT
#define SG_SCENE_FORMAT_IDS   VK_FORMAT_R32G32_UINT
#define SG_SCENE_FORMAT_DEPTH VK_FORMAT_D32_SFLOAT
typedef struct sg_scene_hook_info {
    const void* key;              /* the target set being rendered (sg_scene_render_params.key) */
    uint32_t    width, height;
    sg_buffer*  frame;            /* this render's frame constants (std140 uniform, shaders/scene/scene_frame_fields.glsl):
                                     camera (internal space, reverse-Z), sun, sky, fog; final when prepare runs */
    uint32_t    flags;            /* SG_SCENE_RENDER_* of the render */
    sg_image*   hdr;              /* the opaque pass attachments (cleared by that pass; in prepare usable as write-masked */
    sg_image*   ids;              /*   attachments of a storage-only pass: sg_cmd_image_barrier to COLOR_ATTACHMENT_OPTIMAL) */
    sg_image*   depth;            /* SHADER_READ_ONLY_OPTIMAL in post, and prepare_lit when OPAQUE_READY is set */
    sg_image*   color;            /* final: the tonemapped colour (RGBA8, sRGB-encoded, bottom-up), SHADER_READ_ONLY_OPTIMAL */
    uint32_t    overlays;         /* SG_SCENE_OVERLAY_* of the render (final: editor views have grid / gizmos) */
    /* G-buffer mode only (sg_scene_gbuffer), else NULL: the opaque pass's attachments 2..4 (normal, albedo, velocity;
       COLOR_ATTACHMENT_OPTIMAL inside it, SHADER_READ_ONLY_OPTIMAL in after_opaque and post), the previous render's
       colour and depth (SHADER_READ_ONLY_OPTIMAL throughout), and the view's descriptor set (sg_scene_view_set_layout) */
    sg_image*   gnormal;
    sg_image*   galbedo;
    sg_image*   gvelocity;
    sg_image*   prev_color;
    sg_image*   prev_depth;
    VkDescriptorSet view_set;
} sg_scene_hook_info;

typedef struct sg_scene_geometry_dispatch {
    uint64_t root;
    uint32_t stage, pass, level, groups;
    sg_buffer* indirect; /* non-NULL: VkDispatchIndirectCommand at indirect_offset */
    VkDeviceSize indirect_offset;
    sg_image* previous_hiz;
    sg_image* current_hiz;
    VkSampler sampler;
    /* SG_VG_SELECT_SHADE (indirect: args of variant v at indirect_offset + 16 v): the vertex cache (scene_vg_gpu.h) */
    uint64_t vcache_lists, vcache_pool; /* lists[variant][capacity] of queued slots; slot 0 in the page pool */
    uint32_t vcache_capacity;
} sg_scene_geometry_dispatch;
typedef struct sg_scene_hook {
    /* outside any rendering scope, after the GPU camera and culling, before the shadow pass: uploads, own passes
       (that don't read the shadow map: those go in prepare_lit) */
    void (*prepare)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* inside the opaque pass after the opaque meshes (viewport and scissor set): bind and draw */
    void (*draw)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    void* user;
    /* outside rendering, before culling (after the scene's uploads, claims cleared to 0): write the draw claims */
    void (*pre_cull)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* inside the sun shadow pass (depth only, viewport set) after the scene's casters */
    void (*draw_shadow)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* outside rendering after the translucent pass, before the composite: hdr is SHADER_READ_ONLY_OPTIMAL (read it, write
       the result elsewhere and copy it back, or leave it), depth SHADER_READ_ONLY_OPTIMAL. Screen-space passes. */
    void (*post)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* outside rendering after the sun shadow pass (the shadow map is this render's, SHADER_READ_ONLY_OPTIMAL), before the
       opaque pass normally. With a draw_opaque hook it runs after opaque meshes: depth is readable, hdr/ids must be
       preserved (OPAQUE_READY). Own passes that light with the scene's lighting (traced draws accumulate here). */
    void (*prepare_lit)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* inside a direct view's opaque pass (attachments: the render's hdr, a scratch ids image, the view's mask depth;
       info->frame = the view camera's frame constants, SG_SCENE_RENDER_VIEW in info->flags): draw meshes again */
    void (*draw_view)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* outside rendering after the composite (main renders, not views): color is the finished, tonemapped image in
       SHADER_READ_ONLY_OPTIMAL (draw into it as an attachment and leave it there): screen UI */
    void (*final)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* Optional opaque-mesh phase. Its presence schedules opaque meshes before prepare_lit, making depth readable
       there; draw then runs in a resumed LOAD pass. No mesh is drawn twice. */
    void (*draw_opaque)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* like post, after every hook's post: what must sit over the screen-space passes (the particles: the water and the
       other screen passes would paint over sprites that carry no depth) */
    void (*post_late)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* G# conservative geometry bounds, evaluated only for traversed hierarchy nodes/clusters. */
    void (*select_geometry)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info, const sg_scene_geometry_dispatch* dispatch);
    /* select_geometry's pipeline count per dispatch (traversal levels advance when every program's groups finish) */
    uint32_t (*geometry_programs)(void* user);
    /* bit v: draw variant v has a SG_VG_SELECT_SHADE program (its vertex hook for cached procedural tiles) */
    uint32_t (*geometry_shade_mask)(void* user);
    /* Camera coverage only into a scratch depth attachment, before the final coherent virtual cut. */
    void (*draw_depth)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* G-buffer mode, main renders (not texture views): outside rendering after the opaque pass, the traced draws and the
       direct views, before the translucent pass. hdr, depth and the G-buffer are SHADER_READ_ONLY_OPTIMAL (the scene
       turns them back into attachments afterwards); info->view_set is valid. Compute over the opaque image (the
       components' [Kernel(Stage = AfterOpaque)]: screen probes, temporal filters). */
    void (*after_opaque)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* Depth pre-pass (depth only, viewport set, after the final virtual cut): the camera depth of the hook's opaque
       meshes with exactly the vertex positions of their draw pass, so the opaque pass shades only visible pixels. */
    void (*draw_prepass)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
    /* Right after the opaque pass (outside rendering; hdr, ids, G-buffer attachments in COLOR_ATTACHMENT_OPTIMAL, depth in
       DEPTH_ATTACHMENT_OPTIMAL, to be left so): own passes that depth test against it and write the opaque attachments
       (the components' deferred mesh pixels). */
    void (*draw_deferred)(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info);
} sg_scene_hook;

/* ---- thin G-buffer + frame history (README "G-buffer and frame history"). Off by default (zero cost); a module asks
   for it (sg_scene_set_gbuffer: the components module when a program reads the G-buffer, history or uses
   AfterOpaque kernels; SGPU_GBUFFER=1 / 0 in the environment forces it on / off). Then the opaque pass has 5 colour
   attachments: hdr, ids, normal (oct xy, roughness, metalness), albedo (base colour, a = lit), velocity (uv now - uv in
   the previous render), and every target set keeps its previous render's HDR colour and depth. Pipelines drawing in
   the opaque pass take their formats from sg_scene_opaque_formats (all of them must change with the mode). */
#define SG_SCENE_FORMAT_ALBEDO   VK_FORMAT_R8G8B8A8_SRGB
#define SG_SCENE_FORMAT_VELOCITY VK_FORMAT_R16G16_SFLOAT
void     sg_scene_set_gbuffer(sg_scene* scene, bool on);

/* ---- frame user words: SG_SCENE_FRAME_USER_BYTES after the frame constants in every render's frame uniform buffer
   (offset SG_SCENE_FRAME_USER_OFFSET, 16-byte aligned), copied from the module's buffer at every render. The
   components module puts GPU#'s frame invariants there (computed by its Prelude kernels): graphics programs read them
   from the uniform (constant) bank, which costs no registers on NVIDIA, unlike values loaded from storage buffers.
   The source holds two halves of SG_SCENE_FRAME_USER_BYTES: a render with SG_SCENE_RENDER_UNROLLED gets the second, so
   values that differ by the view's unrolled flag sit at the same constant offsets in both (no per-pixel select). */
#define SG_SCENE_FRAME_USER_BYTES 32768u
uint32_t sg_scene_frame_user_offset(void);
void     sg_scene_set_frame_user(sg_scene* scene, sg_buffer* source);
bool     sg_scene_gbuffer(sg_scene* scene);   /* the effective mode */
/* the opaque pass's colour attachment formats in the current mode (2, or 5 with the G-buffer); returns the count */
uint32_t sg_scene_opaque_formats(sg_scene* scene, VkFormat out[SG_MAX_COLOR_ATTACHMENTS]);
/* Per target set descriptor set (G-buffer mode; sg_scene_hook_info.view_set) of combined image samplers, for pipelines
   that read the G-buffer: its layout, created on first use and owned by the scene. All images SHADER_READ_ONLY_OPTIMAL. */
enum {
    SG_VIEW_SET_NORMAL = 0,      /* RGBA16: oct-encoded world normal xy (internal space), roughness, metalness (nearest) */
    SG_VIEW_SET_ALBEDO = 1,      /* RGBA8 sRGB: base colour, a = 1 lit surface, 0 sky / unlit (nearest) */
    SG_VIEW_SET_VELOCITY = 2,    /* RG16F: uv now - uv in the previous render (nearest) */
    SG_VIEW_SET_DEPTH = 3,       /* D32 reverse-Z (nearest) */
    SG_VIEW_SET_PREV_COLOR = 4,  /* RGBA16F: the previous render's final HDR (before tone mapping; linear filter) */
    SG_VIEW_SET_PREV_DEPTH = 5,  /* D32: the previous render's depth (nearest) */
    SG_VIEW_SET_COLOR = 6,       /* RGBA16F: this render's HDR (after_opaque: the lit opaque image; not in post) */
    SG_VIEW_SET_MATERIALS = 7,   /* the material texture array (sampler2DArray, SgMaterial.texture layers) */
    SG_VIEW_SET_BINDINGS = 8,
};
VkDescriptorSetLayout sg_scene_view_set_layout(sg_scene* scene);

/* ---- ray scene (README "Ray tracing"). Off by default; sg_scene_set_ray_tracing(true) (the components module when a
   program traces, SGPU_RAY_SCENE=1) builds, on devices with ray queries (sg_ray_query_supported), a BLAS per mesh
   (submeshes = geometries; virtual-geometry meshes from their retained source) and every render a TLAS whose
   instance records a compute pass writes from sg_instances (no CPU work per instance). Shaders reach it through the
   skin table (binding 23, sgpu_scene.glsl sg_ray_*; components/sgpu_raytrace.glsl). */
void     sg_scene_set_ray_tracing(sg_scene* scene, bool on);
bool     sg_scene_ray_tracing(sg_scene* scene);   /* requested and supported */
/* Deformed instances (the components' [Draw(Trace = true)] vertex hooks): the caller writes the instance's mesh as
   world-space (internal space) 8-float vertices (position, normal, uv; the mesh's vertex order) at `vertices` (a buffer
   address, BUILD_INPUT usage) on the GPU; renders where sg_scene_ray_deformed_written marked a record build its BLAS
   (first) or refit it (topology fixed), and the slot then traces that geometry (identity transform). set_deformed
   replaces the list (records equal to old ones keep their BLAS). Variants in exclude_mask (bit v, v = 1..24: claims of
   sg_scene_set_draw_variants) are left out of the ray scene unless the slot has a built deformed record. */
typedef struct sg_scene_ray_deform { uint32_t slot, mesh; uint64_t vertices; } sg_scene_ray_deform;
void     sg_scene_ray_set_deformed(sg_scene* scene, const sg_scene_ray_deform* records, uint32_t count);
void     sg_scene_ray_deformed_written(sg_scene* scene, uint32_t first, uint32_t count);
void     sg_scene_ray_set_exclude_variants(sg_scene* scene, uint32_t mask);
/* CPU mirror of a slot's mesh (instances the CPU created; UINT32_MAX = none / unknown) and of a mesh's vertex count */
uint32_t sg_scene_slot_mesh(sg_scene* scene, uint32_t slot);
uint32_t sg_scene_mesh_vertex_count(sg_scene* scene, uint32_t mesh);
/* A virtual-geometry mesh's source vertices as the ray scene uploaded them for its BLAS (8 floats each, the order its
   traced indices use): their address and count, 0 while it has none (not virtual, a retained fallback, not uploaded yet).
   Deform programs read them in place of the scene vertex buffer, which holds no vertices for virtual meshes. */
uint64_t sg_scene_mesh_trace_source(sg_scene* scene, uint32_t mesh, uint32_t* vertex_count);
VkBuffer sg_scene_claims_buffer(sg_scene* scene);   /* the draw claim buffer (uint per slot), VK_NULL_HANDLE without variants */

/* ---- custom mesh draws (the components' [Draw] mesh hooks)
   A module that draws some instances with its own pipelines asks for draw variants (1..SG_SCENE_MAX_DRAW_VARIANTS).
   Every render then clears a per-slot claim buffer (uint per instance slot) before calling the pre_cull hooks, which
   write claims[slot] = variant << 24 | user index (user index < 2^24). Culling sends a claimed instance's submeshes to
   the variant's own lists instead of the scene's: camera list SG_SCENE_HOOK_LIST(v) and shadow list +1, drawn by the
   module (vkCmdDrawIndexedIndirectCount, sg_scene_draw_data) in its draw / draw_shadow hooks. Draw records are the
   scene's: firstInstance = draw index d, draw_info[d] = (instance slot, material); vertices are 8 floats (position,
   normal, uv); skinning data as the scene's forward.vert reads it. */
#define SG_SCENE_MAX_DRAW_VARIANTS 24      /* below 32: exclude_mask has a bit for each. Room is made for 12, for more only when more are asked for */
#define SG_SCENE_HOOK_LIST(v) (4u + 2u * ((v) - 1u))
typedef struct sg_scene_draw_data {
    VkBuffer   draws, counts, indices;   /* indirect records (20 bytes, list L at L * draw_cap * 20), counts (u32 per list), u32 indices */
    uint32_t   draw_cap, claims_cap;      /* records per list; slots in the claim buffer */
    uint32_t   mesh_parts_max;            /* the most draws one instance can take (submeshes of the largest mesh); ordinary draws only */
    VkDeviceSize counts_gated_offset;     /* virtual draws: the gated counts' row in counts (the lists' counts on a selection overflow, else 0); 0 = none */
    uint64_t   vertices, skinverts, skinmats, skins, draw_info, claims;   /* buffer device addresses */
    uint64_t   draw_aux; /* virtual draws: uvec4(source-ID word base, absolute vertex base, source-ID offset of a copied mesh, 0); zero for ordinary draws */
    uint64_t   source_ids; /* parallel original source IDs indexed by absolute pool vertex; pinned fallback draws */
    uint64_t   debug_draw_info; /* debug-only uvec2(instance slot, absolute draw index) */
    sg_buffer* debug_records; /* uvec4(material, stable cluster key, LOD, residency flags) per draw */
    uint32_t   debug_mode, debug_variant_mask;
    sg_image*  shadow;    VkSampler shadow_sampler;     /* sun shadow map (D32, reverse-Z), frame.shadowViewProj */
    sg_image*  textures;  VkSampler texture_sampler;    /* base colour array (BC1 sRGB sampler2DArray), SgMaterial.texture layer */
    sg_image*  normal_textures;                         /* normal map array (BC5 xy), SgMaterial.normalTexture layer */
    sg_image*  orm_textures;                            /* occlusion-roughness-metalness array (BC1 linear), SgMaterial.ormTexture layer */
} sg_scene_draw_data;
void sg_scene_set_draw_variants(sg_scene* scene, uint32_t count);
void sg_scene_get_draw_data(sg_scene* scene, sg_scene_draw_data* out);
/* Same draw/material ABI, with a bounded streamed geometry pool. Returns false when no virtual assets exist. */
bool sg_scene_get_virtual_draw_data(sg_scene* scene, sg_scene_draw_data* out);
/* The built-in font (Roboto Regular TrueType bytes, embedded; scene_text.c). */
const unsigned char* sg_builtin_font_ttf(uint32_t* size);
/* At most 4 hooks, called in the order added; adding one with the same user replaces it. */
sg_result sg_scene_add_hook(sg_scene* scene, const sg_scene_hook* hook);
void      sg_scene_remove_hook(sg_scene* scene, void* user);

/* Records the pending CPU-side changes (entities, materials, meshes table, lights, lines, gizmos) into cmd. Gameplay /
   physics passes that read the scene buffers should run after it; sg_scene_render does it itself. */
sg_result sg_scene_flush(sg_scene* scene, VkCommandBuffer cmd);

/* Render interpolation of physics-driven instances (instances with a body move once per tick). Call
   sg_scene_interp_save before each tick (it records the transforms the tick starts from); renders then draw those
   instances at mix(start of the last tick, now, alpha) and put the real transforms back afterwards. alpha < 0 or >= 1
   turns it off (edit mode); invalidate after the CPU rewrites instances wholesale (load, reset). */
void sg_scene_interp_save(sg_scene* scene, VkCommandBuffer cmd);
void sg_scene_interp_set_alpha(sg_scene* scene, float alpha);
void sg_scene_interp_invalidate(sg_scene* scene);

/* ------------------------------------------------------------ picking / editor */
/* Entity id at pixel (x, y_from_top) of the last render (top-left origin, window convention). Blocking: submits a
   tiny copy and waits; call between frames. 0 = nothing / sky / out of range. */
sg_result sg_scene_pick(sg_scene* scene, uint32_t x, uint32_t y_from_top, uint32_t* entity_id);
sg_result sg_scene_pick_view(sg_scene* scene, const void* key, uint32_t x, uint32_t y_from_top, uint32_t* entity_id);
void      sg_scene_pick_view_async(sg_scene* scene, const void* key, uint32_t x, uint32_t y_from_top);
sg_result sg_scene_pick_view_poll(sg_scene* scene, const void* key, uint32_t* entity_id);
/* The same plus the depth under the pixel (reverse-Z, 0 = nothing drawn) and its position in internal space (hit). */
sg_result sg_scene_pick_view_poll_hit(sg_scene* scene, const void* key, uint32_t* entity_id, float* depth, float position[3], bool* hit);
/* Unique entity ids inside the pixel rectangle [x0, x1) x [y0, y1) (top-left origin) of the last render. */
sg_result sg_scene_pick_rect(sg_scene* scene, const void* key, uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1,
                             uint32_t* ids, uint32_t max_ids, uint32_t* count);
/* Async picking: the copy is recorded into the next sg_scene_render; poll returns SG_OK with the id once the
   frame has had SG_FRAMES_IN_FLIGHT renders to complete (1 = not ready yet). */
void      sg_scene_pick_async(sg_scene* scene, uint32_t x, uint32_t y_from_top);
sg_result sg_scene_pick_poll(sg_scene* scene, uint32_t* entity_id);

void sg_scene_set_selection(sg_scene* scene, const uint32_t* ids, uint32_t count);   /* up to 8 ids */
void sg_scene_set_overlays(sg_scene* scene, uint32_t overlay_flags);
uint32_t sg_scene_get_overlays(sg_scene* scene);

typedef struct sg_scene_line {
    float    a[3]; uint32_t color_a;   /* color: RGBA8 sRGB packed as 0xAABBGGRR (little-endian r,g,b,a bytes) */
    float    b[3]; uint32_t color_b;
} sg_scene_line;
/* Replaces the debug/gizmo line list (copied; uploaded with the next render). Lines are depth tested, and the
   hidden part is drawn at 25% alpha. Max 65536 lines. */
sg_result sg_scene_set_lines(sg_scene* scene, const sg_scene_line* lines, uint32_t count);

/* ------------------------------------------------------------ live editing (editor mirror; sgpu.h wraps these) */
/* World space of everything submitted through the live functions below (not the JSON path). */
enum { SG_SCENE_SPACE_SGPU = 0, SG_SCENE_SPACE_SBOX = 1 };
sg_result scene_live_set_space(sg_scene* s, uint32_t space);
sg_result scene_live_upsert_texture(sg_scene* s, const char* key, uint32_t w, uint32_t h, const void* rgba8_srgb, uint32_t* out_id);
sg_result scene_live_upsert_material(sg_scene* s, const char* key, const sg_material_desc* desc, uint32_t* out_id);
sg_result scene_live_upsert_mesh(sg_scene* s, const char* key, const sg_mesh_desc* desc, uint32_t* out_id);
sg_result scene_live_remove(sg_scene* s, int what /* 0 mesh 1 material 2 texture */, uint32_t id);
sg_result scene_live_set_entities(sg_scene* s, const sg_entity_desc* descs, uint32_t count);
sg_result scene_live_remove_entities(sg_scene* s, const uint32_t* ids, uint32_t count);
sg_result scene_live_clear(sg_scene* s);
sg_result scene_live_set_lights(sg_scene* s, const sg_light_desc* descs, uint32_t count);
sg_result scene_live_set_environment(sg_scene* s, const char* json);
sg_result scene_live_set_lines(sg_scene* s, const sg_line* lines, uint32_t count);
sg_result scene_live_set_gizmos(sg_scene* s, const sg_gizmo_desc* descs, uint32_t count);
sg_result scene_live_set_overlay(sg_scene* s, const sg_overlay_vertex* verts, uint32_t vcount, const sg_overlay_batch* batches, uint32_t bcount);
sg_result scene_live_set_entity_transform(sg_scene* s, uint32_t id, const float* position3, const float* rotation4, const float* scale3);
/* Converts a caller-space view matrix to the internal space (view * W^-1). */
void      scene_live_view_matrix(sg_scene* s, const float* view16, float* out16);

/* ------------------------------------------------------------ entities (CPU side mirror) */
typedef struct sg_scene_entity {
    uint32_t    id;          /* stable nonzero id */
    uint32_t    slot;        /* index into the instance SSBO */
    const char* name;
    float       position[3], rotation[4], scale[3];   /* as loaded / last set from the CPU (not GPU motion) */
    uint32_t    mesh;        /* mesh index or UINT32_MAX */
    uint32_t    material;
    uint32_t    flags;       /* SG_INSTANCE_* (shaders/scene/sgpu_scene.glsl) */
    const void* json;        /* the entity's cJSON object (body, tags, custom fields), owned by the scene */
    const void* body;        /* cJSON "body" object or NULL — the physics module consumes it */
    const void* components;  /* live entities: cJSON "components" array (sg_game_set_entity_components), else NULL */
} sg_scene_entity;

uint32_t               sg_scene_entity_count(sg_scene* scene);
const sg_scene_entity* sg_scene_entity_at(sg_scene* scene, uint32_t index);
const sg_scene_entity* sg_scene_find_entity(sg_scene* scene, uint32_t id);
/* Sets an entity's transform on the CPU mirror and the GPU instance (blocking upload; editor gizmos). Any of
   position/rotation/scale may be NULL to keep the current value. */
sg_result sg_scene_set_transform(sg_scene* scene, uint32_t id, const float* position3, const float* rotation4, const float* scale3);

/* CPU copy of a mesh's geometry (for physics mesh shapes). Vertices are 8 floats: px py pz nx ny nz u v. */
typedef struct sg_scene_mesh_data {
    const char*     name;
    const float*    vertices;  uint32_t vertex_count;
    const uint32_t* indices;   uint32_t index_count;   /* local to this mesh (0-based) */
    float           aabb_min[3], aabb_max[3];
} sg_scene_mesh_data;
uint32_t  sg_scene_mesh_count(sg_scene* scene);
sg_result sg_scene_mesh_get(sg_scene* scene, uint32_t mesh, sg_scene_mesh_data* out);
int32_t   sg_scene_mesh_find(sg_scene* scene, const char* name);   /* -1 if absent */

/* ------------------------------------------------------------ GPU resources for other passes */
typedef struct sg_scene_gpu {
    sg_buffer* instances;      uint32_t instance_capacity;   /* SgInstance[capacity], read/write */
    sg_buffer* meshes;         uint32_t mesh_count;          /* SgMesh[] */
    sg_buffer* materials;      uint32_t material_count;      /* SgMaterial[] */
    sg_buffer* lights;         uint32_t light_count;         /* SgLight[] (>= 1 element allocated) */
    sg_buffer* entity_map;     uint32_t entity_map_pairs;    /* uint[2*pairs] (id, slot), pairs = power of two */
    sg_buffer* camera;                                       /* SgCamera (112 bytes), read/write */
    sg_buffer* alloc;          uint32_t pool_base, pool_size; /* SgSceneAlloc (GPU instance pool) */
    sg_buffer* vertices;       sg_buffer* indices;
} sg_scene_gpu;
/* Bind these at the bindings of sgpu_scene.glsl (SG_SCENE_BINDING_*, default 16..21) for gameplay compute. */
void sg_scene_get_gpu(sg_scene* scene, sg_scene_gpu* out);
/* Writes sg_bind entries for the gameplay layout (instances, meshes, materials, lights, entity map, camera, instance
   pool) at base_binding..base_binding+6 into binds[7]; returns the number written (7). */
uint32_t sg_scene_gameplay_binds(sg_scene* scene, uint32_t base_binding, sg_bind* binds);

/* ------------------------------------------------------------ skinning / animation (assets once, everything else on the GPU) */
/* GPU buffers of the skinning system (for physics ragdolls and tools; addresses via sg_buffer.address). See
   shaders/scene/sgpu_scene.glsl for the layouts. joints = model-space joint matrices, pose = local TRS. */
typedef struct sg_scene_skin_gpu {
    sg_buffer *skins, *joints, *pose, *anim, *skeletons, *joint_info, *clips, *table;
    uint32_t instance_capacity, palette_size, skeleton_count;
    /* animation as code and its seam with the ragdoll (sgpu_scene.glsl): SgBoneMotion, SgRagdollBone and mat4 per
       palette entry; a buffer that does not exist yet has a NULL handle inside */
    sg_buffer *motion, *ragdoll_pose, *anim_target;
} sg_scene_skin_gpu;
void      sg_scene_get_skin_gpu(sg_scene* scene, sg_scene_skin_gpu* out);
/* CPU copy of a skeleton (one-off use, e.g. building a ragdoll description). joints: joint_count records laid out like
   the GPU SgJointInfo (128 bytes: int parent, 3 pad, mat4 inverseBind, vec4 restT, restR, restS), internal order. */
typedef struct sg_scene_skeleton_info {
    uint32_t    joint_count;
    const void* joints;
    const char* names;        /* joint_count * name_stride chars, NUL terminated each */
    uint32_t    name_stride;
    float       root[16];     /* transform above the root joints (model space) */
} sg_scene_skeleton_info;
sg_result sg_scene_get_skeleton_info(sg_scene* scene, uint32_t skeleton, sg_scene_skeleton_info* out);
uint32_t  sg_scene_skeleton_count(sg_scene* scene);
int32_t   sg_scene_skeleton_joint_find(sg_scene* scene, uint32_t skeleton, const char* name);   /* internal index or -1 */
/* The loaded scene document (root cJSON object of the last sg_scene_load_json / set_scene_json; a minimal {"schema":1}
   document for scenes built only through the live API). Read-only; valid until the next load. */
const void* sg_scene_root_json(sg_scene* scene);
/* Skeleton an entity is skinned with (its mesh's), UINT32_MAX if it isn't skinned. */
uint32_t  sg_scene_entity_skeleton(sg_scene* scene, uint32_t entity_id);
/* GLSL #defines of every clip of the project's scene: SG_CLIP_<mesh>_<clip> (and SG_CLIP_<clip> when the clip name is
   unique) = the runtime clip id, SG_CLIP_COUNT. Pure function of the project JSON + files (no device). malloc'd. */
char*     sg_scene_clip_defines(const cJSON* project, const char* project_dir);
/* A scene-only (editor) game has no scene document: SG_JOINT_<name>_<joint> / SG_JOINT_COUNT_<name> from the live
   scene's skeletons instead, <name> = the skeleton key's file stem ("skel:models/citizen/citizen.vmdl" -> citizen), the
   name the scene exporter gives the model's mesh. NULL when there are none. Free with free(). */
char* sg_scene_live_joint_defines(sg_game* game);
int32_t   sg_scene_clip_find(sg_scene* scene, uint32_t skeleton /* UINT32_MAX = any */, const char* name);
/* ---- animation as code on the CPU (scene_anim.c; shaders/components/sgpu_anim.glsl is the library, sgpu_cpu.hpp its
   CPU back end). All of it is internal units: metres, +Y up. */
#define SG_SCENE_ANIM_DBG_WORDS 512
typedef struct sg_scene_anim_inst {
    uint32_t    joint_count, skeleton, rig, clip_count;
    const void* joints;                               /* SgJointInfo[joint_count] (128 bytes each) */
    float       root_t[3], root_r[4], root_s[3];      /* the transform above the root joints */
    float*      keep;                                 /* kept state: (4 + joints * 10) vec4, zero at first */
    const float* current;                             /* the last committed local pose: joints * 12 floats (t4 r4 s4) */
    uint32_t*   dbg;                                  /* SG_SCENE_ANIM_DBG_WORDS words of the last Animate */
} sg_scene_anim_inst;
typedef struct sg_scene_anim_clip {
    uint32_t     frame_count, joint_count, flags;
    float        fps, duration;
    uint32_t     skeleton, name_hash;
    const float* frames;                              /* [frame][joint] 12 floats (t4 r4 s4) */
    const char*  name;
} sg_scene_anim_clip;
/* false: the entity has no skin. Creates the entity's CPU animation state on first use. */
bool      sg_scene_anim_begin(sg_scene* scene, uint32_t entity_id, sg_scene_anim_inst* out);
bool      sg_scene_anim_clip_info(sg_scene* scene, uint32_t clip, sg_scene_anim_clip* out);
uint32_t  sg_scene_anim_rig(sg_scene* scene, uint32_t skeleton);   /* the first skeleton with the same joints */
/* The finished local pose (joints * 12 floats): builds the joints, queues pose / joints / bone motion for the GPU.
   entity_trs10: the entity's transform now (position 3, rotation 4, scale 3; NULL: the scene's CPU copy). */
void      sg_scene_anim_commit(sg_scene* scene, uint32_t entity_id, const float* local12, uint32_t joints, const float* entity_trs10, float dt);
/* A bone of an entity a CPU component animated, from the CPU's own copy (no readback): world position (m), rotation,
   velocity (m/s); any of them NULL. false: not animated on the CPU, or no such bone (name_hash: FNV-1a 32). */
bool      sg_scene_anim_bone(sg_scene* scene, uint32_t entity_id, uint32_t name_hash, float* position3, float* rotation4, float* velocity3);
/* The debug words and model-space joint matrices of a CPU-animated entity (NULL: none). */
const uint32_t* sg_scene_anim_cpu_debug(sg_scene* scene, uint32_t entity_id, const float** model16, uint32_t* joints);
/* The entity's range of palette entries (joints[], pose[], motion ...): false for an entity without a skin. */
bool      sg_scene_anim_palette(sg_scene* scene, uint32_t entity_id, uint32_t* first, uint32_t* count);

/* Event-style playback command (CPU): crossfade to clip over fade seconds. flags: 1 loop, 2 keep time if same clip. */
sg_result sg_scene_play(sg_scene* scene, uint32_t entity_id, uint32_t clip, float time, float speed, uint32_t flags, float fade, float weight);

/* ------------------------------------------------------------ stats / debug */
typedef struct sg_scene_stats {
    uint32_t entities, instance_capacity, meshes, materials, lights, textures;
    uint32_t vertices, indices;
    uint32_t drawn, shadow_drawn;   /* last frame's culled draw counts (read back; may lag a frame) */
} sg_scene_stats;
/* Blocking: reads the draw counters of the last submitted render. */
sg_result sg_scene_get_stats(sg_scene* scene, sg_scene_stats* out);
/* A progressive load (scene_render_init): 1 when the scene's pipelines are all created (it draws), 0 while workers still
   create them (done / total; the scene draws nothing meanwhile), -1 when one failed (logged; the scene stays empty). */
int       sg_scene_loading_poll(sg_scene* scene, uint32_t* done, uint32_t* total);
/* Blocking copy of a target to CPU memory, tightly packed rows, bottom-up as stored. */
sg_result sg_scene_read_target(sg_scene* scene, const sg_image* target, void* dst, size_t bytes);

#endif
