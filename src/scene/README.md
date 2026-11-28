# src/scene — GPU scene + raster renderer

Replaces Source 2 scene rendering for A&GPU games. A scene is a JSON file (`"sgpu": { "scene": "scene.json" }` in
`project.json`) turned into GPU buffers that gameplay and physics compute passes read and write directly, plus a
forward renderer that draws them every frame without CPU involvement.

| File | What |
|---|---|
| `scene.h` | Module API (called by the game layer / editor hooks / tests) |
| `scene.c` | Load / update / serialize JSON, CPU mirror, GPU uploads, entity id → slot management |
| `scene_mesh.c` | Primitives, glTF 2.0 (cgltf), OBJ, material texture cache (private stb_image) |
| `scene_render.c` | Pipelines, per-view render targets, frame recording, frame history / G-buffer, picking, lines, gizmos, stats |
| `scene_ray.c` | The ray scene: BLAS per mesh, deformed-instance BLASes, the per-render TLAS (GPU-written instances) |
| `scene_live.c` | Live editing API for the editor's s&box mirror (exported from sgpu.dll, see `include/sgpu.h`) |
| `scene_shaders.gen.h` | SPIR-V of `shaders/scene/*` embedded in the DLL (generated, committed) |
| `gen_shaders.mjs` | Regenerates it: `node src/scene/gen_shaders.mjs` (run after editing any scene shader) |
| `scene_module.c` | `sg_module` + `sg_api_hooks` integration (scene channels, pick, scene JSON, editor camera) |
| `shaders/scene/sgpu_scene.glsl` | **Gameplay include**: structs, bindings 16..21, helpers |
| `tests/scene/run.mjs` | Headless tests (validation on), PNGs in `tests/scene/out/` |

## Conventions

* Units are **meters**, **+Y up**, **right-handed** (glTF convention). Rotations are unit quaternions `[x, y, z, w]`.
  Cameras look down their local **-Z** with **+Y** up. The editor exporter converts from s&box (inches, +Z up).
* Colors given as arrays are **linear** floats (`[r,g,b]` or `[r,g,b,a]`); `"#rrggbb(aa)"` hex strings are sRGB and
  get converted.
* Projection matrices are **reverse-Z** (near → depth 1, far → 0, `GREATER_OR_EQUAL`, as every core pipeline) with
  clip-space y up and column-major `float[16]`. `sg_scene_set_camera` detects a conventional [0,1] projection
  (`m[10] < 0`, e.g. `System.Numerics.Matrix4x4.CreatePerspectiveFieldOfView`) and converts it. OpenGL-style
  [-1,1] projections are not supported.
* Render targets are stored **bottom-up** (row 0 = bottom of the screen) like every Shadertoy buffer, so `scene`
  can be sampled with `fragCoord / iResolution`. Present them with the same vertical flip as the Image pass
  (the core present pipeline already flips).

## Scene file (`schema` 1)

```jsonc
{
  "schema": 1,
  "camera": {                       // the "scene file camera" (lowest camera priority)
    "position": [0, 3, 8],
    "rotation": [0, 0, 0, 1],       // or "target": [x, y, z] (look-at, +Y up)
    "fov": 60, "near": 0.1, "far": 1000,     // vertical fov in degrees; far <= 0 = infinite
    "shift": [0, 0],                         // lens shift (a view camera's rise): the picture moves by this much of the half frame, +x right, +y up;
                                             //   a level camera with "shift": [0, 1.5] looks down on the ground while uprights stay vertical
    "type": "perspective"           // or "orthographic" with "size": half height in m (CPU camera only)
  },
  "environment": {
    "sky_top": [0.18, 0.36, 0.78], "sky_horizon": [0.62, 0.74, 0.88], "sky_ground": [0.3, 0.27, 0.25],
    "sun": { "direction": [-0.4, -0.8, -0.45],  // direction the light TRAVELS
             "color": [1, 0.9, 0.75], "intensity": 3, "size": 0.6 /* disk, deg */, "shadows": true },
    "ambient": [0.22, 0.26, 0.32],               // linear radiance (or { "color": [...], "intensity": f })
    "fog": { "color": [0.62, 0.74, 0.88], "density": 0.01, "start": 0, "heightFalloff": 0 },
    "shadows": { "distance": 60, "bias": 0.05, "normalBias": 0.04, "softness": 1, "strength": 1 },
    "exposure": 1,
    "bloom": { "enabled": false, "intensity": 0.08, "threshold": 1, "knee": 0.5 }
    // also accepted: "sky": { "zenith", "horizon", "ground", "color", "intensity" }
  },
  "materials": [
    { "name": "red", "color": [0.75, 0.08, 0.06, 1], "roughness": 0.45, "metallic": 0,
      "emissive": [0, 0, 0], "emissiveIntensity": 1, "texture": "textures/red.png", "unlit": false }
  ],
  "meshes": [
    { "name": "box",  "primitive": "box",      "size": [1, 1, 1] },            // full extents
    { "name": "ball", "primitive": "sphere",   "radius": 0.5, "segments": 32 },
    { "name": "pill", "primitive": "capsule",  "radius": 0.4, "height": 2 },   // total height, along Y
    { "name": "drum", "primitive": "cylinder", "radius": 0.5, "height": 1 },   // along Y
    { "name": "floor","primitive": "plane",    "size": [40, 40], "uvScale": [8, 8] },  // XZ, normal +Y; [x,z] or [x,y,z]
    { "name": "duck", "gltf": "models/Duck.glb", "node": "optional node name" },
    { "name": "rock", "obj": "models/rock.obj" }
  ],
  "entities": [
    { "id": 2,                       // nonzero u32, stable across edits (assigned + written back if missing)
      "name": "Red Box",
      "position": [0, 0.5, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1],
      "mesh": "box",                 // name or index; omit for a logic-only entity (no draw)
      "material": "red",             // optional: else the glTF mesh's material, else "default"
      "tint": [1, 1, 1, 1],          // optional per-entity color multiplier (linear)
      "visible": true, "castShadows": true,
      "body": { "type": "dynamic", "shape": "box", "size": [1, 1, 1], "mass": 1, "friction": 0.6, "restitution": 0.1 },
      "tags": ["crate"] }            // body / tags / any extra keys are kept verbatim (physics consumes "body")
  ],
  "lights": [                        // max 64
    { "type": "point", "position": [0, 2, 0], "color": [1, 0.6, 0.2], "intensity": 6, "range": 5 },
    { "type": "spot", "position": [3, 4, 2], "direction": [-0.5, -1, -0.5], "color": [0.4, 0.6, 1], "intensity": 30,
      "range": 12, "angle": 25 /* outer half-angle, deg */, "innerAngle": 20 /* default 0.8 * angle */ },
    { "type": "directional", "direction": [0, -1, 0], "color": [1, 1, 1], "intensity": 1 }   // unshadowed
  ]
}
```

glTF: static meshes only. All triangle primitives of all mesh nodes (or of `node` and its children, expressed in
that node's space) are merged with node transforms applied; POSITION, NORMAL (computed if missing), TEXCOORD_0,
indices. The **first** primitive's material gives base color factor, base color texture (embedded, data URI or
external), roughness/metallic factors. Textures are resampled to 512² RGBA8 sRGB layers of one 2D array (max 64).

Updating (`sg_scene_load_json` again, `sg_game_set_scene_json`): entities whose id already exists keep their GPU
slot; removed ids free theirs; geometry is rebuilt only when the `meshes` block (or base dir) changed; `sg_camera`
is re-initialised only when the `camera` block changed. All instance transforms are re-uploaded from the JSON.

## GPU layout (gameplay / physics compute)

`shaders/scene/sgpu_scene.glsl`, set 0 push descriptors, scene module range **16..23** of `shaders/include/sgpu.glsl`:

| binding | buffer | contents | access |
|---|---|---|---|
| 16 | `sg_instances[]` | `SgInstance` (64 B): position.xyz, rotation quat, scale.xyz (+ packed tint in `scale.w`), mesh, material, entityId, flags | **read/write** — the transform integration point |
| 17 | `sg_meshes[]` | `SgMesh` (64 B): index range, vertex offset, local bounding sphere + AABB | read |
| 18 | `sg_materials[]` | `SgMaterial` (48 B) | read/write |
| 19 | `sg_lights[]` | `SgLight` (64 B) | read/write |
| 20 | `sg_entity_map[]` | `(entityId, slot)` pairs, open addressing; use `sgSceneFindEntity(id)` | read |
| 21 | `sg_camera`, `sg_views[8]`, `sg_view_flags` | `SgCamera` (112 B): position.xyz + w enabled, rotation quat, params (fov°, near, far, render curvature radius), optional chartRight (xyz tangent right, w physical radius), chartUp, chartForward, sunOverride (xyz direction, w enabled); then 8 `SgViewCamera` (112 B: camera pose/params + flags, an oblique clip plane, a screen rectangle) and a uvec4 (bits: direct views marked this render) | read/write |
| 22 | `SgSceneAlloc` | GPU instance pool: top, size, base, stack of free slots | via `sgSceneAllocInstance` / `sgSceneFreeInstance` |

Helpers: `sgSceneFindEntity`, `sgSceneSetTransform`, `sgInstancePoint/Normal/Matrix`, `sgQuatRotate/Mul/AxisAngle`,
`sgSetCamera(eye, rot, fovDeg, near, far)`, `sgReleaseCamera()`, `sgQuatLookAt(eye, target)`. Define
`SG_SCENE_BINDING_*` before including to move bindings, `SG_SCENE_NO_BUFFERS` for structs only.
Slots are stable per entity id; free slots have `flags == 0`; capacity = `max(1024, 2 × entities)` (grows on load).
Instance `flags`: 1 alive, 2 visible, 4 casts shadow, 8 dynamic/kinematic body, bits 8+ free for gameplay.

Host side: `sg_scene_gameplay_binds(scene, 16, binds)` fills the 6 `sg_bind`s; `sg_scene_get_gpu` returns the
buffers (also vertices/indices) for the physics module; `sg_scene_entity_at` gives each entity's slot and `body`
JSON; `sg_scene_mesh_get` gives CPU geometry for mesh colliders.

**GPU-created instances.** `"gpu_instances": N` in scene.json (or `"sgpu": { "gpuInstances": N }` in project.json)
reserves a contiguous pool of N instance slots the CPU never hands out. Gameplay takes one with
`sgSceneAllocInstance()` (SG_NONE when empty; the slot comes back alive, visible, shadow-casting, at the origin, no
mesh, entity id 0 = not pickable) and returns it with `sgSceneFreeInstance(slot)`. Don't allocate and free in the same
dispatch. Draw lists are sized for every slot, so pool instances render like any other. The pool resets to all free
when the instance buffer is recreated (scene growth, `sg_game_reset`). `"max_instances"` / `"maxInstances"` (fixed
slot ranges managed by gameplay itself, as in examples/landslide) still work.

**Camera priority**: editor override (`sg_scene_set_camera`, edit mode) > `sg_camera` when `position.w == 1` >
scene file camera. `sg_camera` starts as the file camera with enabled = 0. The GPU camera is turned into
view/proj/frustum/shadow matrices by `camera.comp` at the start of every render (no readback; perspective only;
`sg_scene_get_camera` reports the CPU-side camera only).

**Secondary views** (`SG_SCENE_VIEWS` = 8 GPU view cameras `sg_views[k]`, written by gameplay: `sgSetViewCamera`,
`sgSetViewClipPlane`, `sgSetViewScreen`, `sgReleaseViewCamera`; GPU# `Camera.View( k )`, docs/gsharp.md "Views"):

* **Direct** (`sg_scene_set_direct_views(mask)`; the components module sets it from the files that call `sgShowView`):
  a surface marks its pixels in the ids target (flag bits 8..11 = k + 1). After the opaque pass of every render that
  isn't itself a view, per view in the mask: `viewmask.frag` turns the marks into a scratch depth (0 where marked, 1 =
  near elsewhere, so nothing else passes and early depth rejects it) and sets bit k of `sg_view_flags`; `camera.comp`
  (mode 1) rebuilds the camera fields of a copy of the frame constants from `sg_views[k]` (the main render's shadow fit
  stays; an unmarked or disabled view gets an all-rejecting frustum and draws nothing); culling again; the sky (depth
  tested), opaque meshes, the hooks' `draw_view` and translucent meshes go into the render's hdr, with a scratch ids
  target (picking keeps the surface). The main lists are culled again for the translucent pass. Projection: a window
  (the view camera at the render's aspect, pixel for pixel), or with `SG_VIEW_SCREEN` fitted to a world rectangle (the
  view's clip space mapped projectively onto the rectangle as the main camera sees it; depth order kept per pixel).
  `SG_VIEW_CLIP` makes the near plane oblique (Lengyel, reverse-Z) at a world plane: portals. Depth 1: views inside
  views stay black.
* **Texture** (`sg_scene_view_texture(k)`: the components' `"view:k"` texture properties): before the main render (key
  NULL), every `every`-th frame, view k renders as a full render of its own (key = its record, `camera_view` = k + 1:
  `camera.comp` mode 2 with its own shadow fit; `SG_SCENE_RENDER_VIEW` / `SCENE_FLAG_VIEW`) at its configured size
  (`project.json` `sgpu.views[k]` = `{ "size": [w, h], "every": n }`, default 512x288 every frame), and its hdr is copied
  into a sampled RGBA16F image; what samples it inside the view sees the previous copy (no feedback loop).
* Views nobody shows cost nothing (no mask bit, no texture user).
* Test: `node tests/views/run.mjs` (examples/views).

## Light units

Point and spot lights use s&box-style, non-physical units (scene.json, live API and exporter alike): radiance =
color × intensity × π × (1 − (d/r)²)², i.e. intensity 1 fully lights a facing white surface next to the light and the
light reaches exactly 0 at its range (no inverse-square term). Spot cones are half angles in degrees (inner, outer).
The sun / directional lights keep color × intensity as before.

## Editor overlay

`sg_game_set_overlay(game, vertices, n, batches, m)` (include/sgpu.h) draws gizmo geometry per view when rendered with
`SG_RENDER_OVERLAY`: line lists with a pixel width (expanded to screen-space quads), triangle lists, and
camera-facing sprites (pixel or world size, optional texture), unlit, alpha blended, two-sided, each batch depth
tested (with an optional bias towards the camera) or on top. `sg_game_set_entity_transform` and
`sg_game_set_component_property` (components module) edit a playing game without resending the scene.

## Rendering (`sg_scene_render(scene, cmd, w, h, time)`)

Recorded into the caller's command buffer, outside any rendering scope, after a global barrier (so compute writes
to the scene buffers recorded earlier are visible):

1. frame constants (`vkCmdUpdateBuffer`), debug lines upload, draw counters cleared
2. `camera.comp` — GPU camera → frame constants (skipped when the editor overrides)
   then, with draw variants on (`sg_scene_set_draw_variants`, custom mesh draws), the claim buffer is cleared and the
   render hooks' `pre_cull` write it (`claims[slot] = variant << 24 | index`)
3. `cull.comp` — per slot frustum test of the world bounding sphere → compacted `VkDrawIndexedIndirectCommand`s
   (`firstInstance` = slot) for the camera and the sun shadow (`vkCmdDrawIndexedIndirectCount`); claimed instances go to
   their variant's lists (`SG_SCENE_HOOK_LIST(v)`, camera + shadow), drawn by the claiming module (`sg_scene_get_draw_data`)
   then render hooks' `prepare` (`sg_scene_add_hook`, scene.h): their own passes, with the final frame constants
4. shadow map (2048² D32, ortho fitted to the view frustum slice up to `shadows.distance`, texel snapped), then render
   hooks' `draw_shadow` in the same pass; then render hooks' `prepare_lit` (own passes that read this render's shadow
   map: the components' traced draws accumulate there)
5. sky gradient + sun disk, then forward PBR-lite (GGX + Lambert, bilinear 3×3 PCF sun shadow, ≤ 64 point/spot/
   directional lights, hemispherical ambient + sky reflection, emissive, distance/height fog) → HDR + entity ids
   then render hooks' `draw` in the same pass (the components module's `[Draw]` mesh variants, then its `OnRenderPixel`
   programs: ray traced surfaces with `gl_FragDepth` and entity ids, depth tested against the meshes). The lighting
   lives in `shaders/scene/scene_lighting.glsl` (`sceneShade`, `sceneSky`, `sceneApplyFog`), shared with the
   components' `sgLightingStandard` (mesh pixel hooks and traced draws)
   then the direct views ("Secondary views" above), each into the pixels marked for it
6. overlays into HDR: editor grid (y = 0, depth tested) and debug lines (depth tested + 25 % x-ray)
   then render hooks' `post` (hdr and depth readable: the components' `[Draw(AfterLighting)]` screen passes)
7. Optional HDR bloom after all post hooks (including particles): five filtered half-resolution levels down to 1/32,
   then progressive tent upsampling. `composite.comp` adds the result before ACES (fitted), sRGB encode and selection
   outline → LDR; it also writes linear depth (meters). Screen UI is drawn afterwards and does not bloom.

`environment.bloom` is disabled by default. `intensity` is an additive scale (0–2); `threshold` and the soft-knee
half-width `knee` are exposed linear radiance (0–64), so exposure changes extraction consistently. The first filter
caps each channel at 64 to limit isolated fireflies. No bloom images or compute pipelines are allocated until an
enabled main view needs them; disabling bloom or setting intensity to zero retires that view's images. Texture
views skip bloom and keep their published HDR unchanged, avoiding a second bloom when displayed in the main view.
Each main view uses one RGBA16F pyramid (about 5.3 MiB at 1920×1080), with dimensions rounded up and a 1×1 minimum.
Upsampling replaces each detail texel in-place, sampling only a distinct coarser level. This is spatial light
scatter, not indirect illumination or temporal antialiasing. Focused validation:
`node tests/scene/run.mjs --bloom-only`.

Set `SGPU_GPU_PROFILE=1` before launching a native player to record named GPU timings. Every 120 completed
frames, `SGPU_PROFILE` JSON records report mean milliseconds per frame, calls per frame and the largest call
for scene stages, component kernels, mesh draws, shadow draws and traced draws. Scopes are **inclusive**:
`scene.prepare_lit` includes its `trace:*` draws, for example; do not sum parents and children. Results use the
existing completed-frame readback ring and add no synchronous readback wait. Up to 128 scopes are recorded
per frame. With profiling disabled, no extra query slots or profiler metadata are allocated. Timestamp
commands can affect scheduling, so use these timings to locate work and measure final frame budgets again
with profiling disabled. `--gpu-times` reports the most recently completed GPU frame, not a synchronized
measurement of the current CPU frame; omit warmup and record the validation setting and competing GPU work.

Outputs (`sg_scene_get_targets`), recreated on resize (with a device wait):

| target | format | final layout | use |
|---|---|---|---|
| `color` | RGBA8 UNORM, sRGB-encoded | SHADER_READ_ONLY_OPTIMAL | **`scene` channel**; present directly when there is no Image pass |
| `linear_depth` | R32F, view depth in m (far for sky) | SHADER_READ_ONLY_OPTIMAL | **`scene_depth` channel** |
| `hdr` | RGBA16F linear | SHADER_READ_ONLY_OPTIMAL | custom post |
| `depth` | D32 reverse-Z | SHADER_READ_ONLY_OPTIMAL | custom post |
| `ids` | R32UI entity id (0 = none) | GENERAL | picking |

MSAA is not implemented. In G-buffer mode (below) `sg_scene_targets` also has `normal`, `albedo` and `velocity`.

## Frame history and the thin G-buffer

Phase 0 of `docs/global-illumination-plan.md`. Every target set (view) keeps a record of its previous render's
camera (`scene_rt.cam_hist`: viewProj, invViewProj, cameraPos). Right after the GPU camera stage (`camera.comp`) the
render copies that record into the frame constants' `prevViewProj`, `prevInvViewProj`, `prevCameraPos` (w = its time)
and then its own camera into the record, so GPU-driven cameras get exact history without readback. `history` = (valid,
seconds since the previous render, render index, G-buffer on); without history (first render, resize, mode change) the
prev* fields equal this render's. This is always on (two 144-byte copies per render).

**G-buffer mode** (`sg_scene_set_gbuffer`; the components module asks for it when a program reads the G-buffer or has
an AfterOpaque kernel; `SGPU_GBUFFER=1` / `0` forces it): the opaque pass gets three more colour attachments
(`sg_scene_opaque_formats`): normal (RGBA16: octahedral world normal xy in [0,1], roughness, metalness), albedo (RGBA8
sRGB: base colour, a = 1 lit / 0 sky or unlit) and velocity (RG16F: uv now − uv in the previous render, uv = bottom-up
target coordinates). Written by `forward.vert/frag` (G-buffer variants: the vertex also projects where it was, from a
per-view copy of the previous render's drawn instances and skin matrices, `frame.historyAddr`), the sky (rotation-only
velocity), the components' mesh draws (vertex hooks run a second time with the previous inputs) and traced draws
(camera velocity from the hit). The opaque-pass pipelines (forward, two-sided, sky, view sky, debug) are recreated when
the mode changes (device idle; rare) and so are the target sets. Per target set the mode adds the three images, a copy
of the previous render's final HDR and depth (copied after the post hooks, before the composite), the previous drawn
instances (capacity × 64 B) and skin matrices: at 1920×1080 about 33 MB of images plus two full-screen copies per render.

Per target set a descriptor set (`sg_scene_view_set_layout`, `sg_scene_hook_info.view_set`) holds combined image
samplers of normal, albedo, velocity, depth, previous colour, previous depth, this render's HDR and the material texture
array (`SG_VIEW_SET_*`); it is rewritten (old one retired) when an image changes. Pipelines that read the G-buffer take
it as set 2 (core `sg_graphics_desc.set2`, `sg_compute_pipeline_create_sets`).

Render order with the mode on: … opaque pass (5 attachments) → traced resolve → direct views (they write the G-buffer
where they show) → the G-buffer becomes SHADER_READ_ONLY → **`after_opaque` hooks** (main renders only: hdr and depth
readable; the components' `[Kernel(Stage = AfterOpaque)]`) → translucent → post hooks (screen passes read the view set)
→ bloom → history copy → composite.

## Ray tracing (the ray scene)

On devices with `VK_KHR_acceleration_structure` + `VK_KHR_ray_query` (+ deferred host operations), enabled at device
creation (`sg_ray_query_supported`, public `sg_context_features() & SG_FEATURE_RAY_QUERY`; `SGPU_RAY_QUERY=0` turns
them off) and while requested (`sg_scene_set_ray_tracing`: the components module when a program traces;
`SGPU_RAY_SCENE=1`), every main render (not texture views) after culling (`scene.ray_scene` profile scope):

1. **BLAS per mesh** (`scene_ray.c` `update_blas`), one geometry per submesh, straight from the scene's vertex/index
   buffers (they get `ACCELERATION_STRUCTURE_BUILD_INPUT` usage); virtual-geometry meshes from their retained ordinary
   mesh, else their CPU source mesh uploaded once into a private buffer. Rebuilt when the geometry signature (buffer
   addresses, counts, submesh ranges) changes; at most 64 builds / 4M triangles per render (the rest the next render;
   their instances are inactive meanwhile). PREFER_FAST_TRACE, no compaction.
2. **Deformed instances** (`sg_scene_ray_set_deformed`): a module writes world-space vertices of an instance's mesh on the
   GPU and marks them (`sg_scene_ray_deformed_written`); the scene builds the record's BLAS (ALLOW_UPDATE) the first time
   and refits it afterwards. The components' `[Draw(Trace)]` vertex hooks use this (deform compute pass before culling).
3. **Instance records** (`rt_instances.comp`, one thread per slot): from `sg_instances` as this render draws them
   (after render interpolation): transform 3×4, `instanceCustomIndex` = slot, mask 1 = visible rigid, 2 = shadow
   caster, 4 = skinned (bind pose), FORCE_OPAQUE unless a material alpha tests or blends (FORCE_NO_OPAQUE: the GLSL
   candidate loop tests it), back faces never culled, SBT offset = the ray mesh record (the mesh, or a deformed
   record). Inactive (reference 0): not alive / visible, editor-only in game views, no BLAS, or claimed by a draw
   variant in the exclude mask (`sg_scene_ray_set_exclude_variants`: G# vertex hooks without Trace) without a deformed
   record. The CPU records one fixed-size dispatch and one TLAS build of `capacity` records: no per-instance CPU work.
4. **TLAS** full build (PREFER_FAST_TRACE) every render, then the skin table (binding 23) gets `sg_ray_tlas`,
   `sg_ray_meshes` (SgRayMesh: vertex / index addresses, geometry range, flags 2 = world space, vertex count),
   `sg_ray_geoms` (SgRayGeom: local first index, count, submesh material) and `sg_ray_flags` = 1.

Gameplay / component programs reach it through `components/sgpu_raytrace.glsl` (GPU# `Scene.Trace`, docs/gsharp.md):
`sgSceneTrace(origin, dir, maxDist)` (s&box space), `sgSceneOccluded`, `sgSceneHitSurface`; compiled with
`GL_EXT_ray_query` (#version 460) only when the device has ray queries, else every trace misses. Programs that run
before the render (tick / frame kernels) see the previous render's TLAS. Limits: skinned meshes in bind pose only;
G# traced draws (OnRenderPixel), particles and translucent surfaces are not in it; the TLAS is rebuilt per main render
(two editor views build it twice).

## Editor

* `sg_scene_pick(scene, x, y_from_top, &id)` — blocking 1-texel readback of the last render (window pixels,
  top-left origin). `sg_scene_pick_async` + `sg_scene_pick_poll` record the copy into the next render.
* `sg_scene_set_selection(ids, n ≤ 8)` — orange outline; `sg_scene_set_overlays(GRID | OUTLINE | LINES)`.
* `sg_scene_set_lines(lines, n)` — gizmo/debug line list (`sg_scene_line`: two points + RGBA8 sRGB colors).
* `sg_scene_set_transform(id, pos, rot, scale)` — gizmo drags (CPU mirror + GPU slot + JSON).
* `sg_scene_to_json` — the document with transforms read back from the GPU (physics/gameplay motion included).

## Integration into sg_game

`scene_module.c` is an `sg_module` (order 20) + `sg_api_hooks` (`set_editor_camera`, `pick`, `set_scene_json`,
`get_scene_json`). Per frame: tick passes + physics (may write `sg_instances` / `sg_camera`) → frame passes →
`frame()` = `sg_scene_render` at the render size (editor camera and grid/outline only in edit mode) → the Image pass
samples `scene` / `scene_depth` (frame.c resolves them through `sg_scene_module_channel`); a scene project without
an Image pass presents the scene colour target. Gameplay passes get bindings 16..21 through `bind()`, declared by the
module's `glsl` (`#include "scene/sgpu_scene.glsl"`) and `layout`. `sg_game_reset` re-uploads the file's
transforms and camera (`sg_scene_reset_gpu`). `sg_game_create_scene` (core) makes a game whose project is just an
inline empty scene; `sg_game_render_view` renders any view of it with its own camera and targets.

## Live editing API (editor mirror)

Declared at the end of `include/sgpu.h` ("live scene editing"), implemented in `scene_live.c` on top of the same
registries the JSON loader uses. Typical use: `sg_game_create_scene` → `sg_game_set_world_space(SG_WORLD_SBOX)` →
upsert textures / materials / meshes (keyed, stable ids) → `sg_scene_set_entities` every frame for what changed →
`sg_game_render_view(game, view, view16, proj16, flags)` per editor view → `sg_game_pick_view` / `sg_game_pick_rect`.

* **Registries**: meshes (with submeshes = one draw each), materials, textures are keyed by caller strings; re-upserting
  a key replaces the content in place and keeps the id; removing detaches users (mesh → nothing drawn, material →
  default, texture → none). JSON-loaded resources live in the same registries (keys = names; live keys are prefixed
  internally so they never collide).
* **Entities**: dense records + id hash; GPU slots come from a free list; a CPU mirror of the instance SSBO with a
  dirty range is uploaded by the next render with `vkCmdUpdateBuffer` (5000 moved entities ≈ 0.4 ms CPU / frame).
  The GPU entity map (binding 20) is maintained incrementally (linear probing, backward-shift deletes).
* **Rendering**: culling emits one indirect draw per visible submesh into 4 lists (opaque, two-sided, translucent,
  shadow) with a draw → (slot, material) table; translucent materials are blended unsorted after opaques (not
  pickable, no shadows); alpha-test discards below 0.5. Each view (`key` = sg_view*) has its own targets; resizes and
  buffer growth retire old GPU objects through a deferred-free list (no device idle).
* **World space**: `SG_WORLD_SBOX` converts everything submitted (mesh vertices, transforms, lights, lines, gizmos,
  view matrices) from s&box (inches, X fwd, Y left, Z up) with p' = (-y, z, -x)·0.0254, q' = (-y, z, -x, w),
  s' = (y, z, x)·0.0254 (unit scale applied through the entity scale; mesh vertices only get the axis change). The grid
  then uses 16-inch cells and s&box axis colours.
* **Selection**: entities flagged selected write bit 31 into the id target (ids must be < 2^31); the composite pass
  outlines those pixels (plus the 8-id list of `sg_scene_set_selection`).

## Skinned meshes and GPU animation

Assets are uploaded once; every frame the GPU samples clips, blends, builds joint and skin matrices and skins
vertices (forward and shadow passes). The CPU only sends event-style commands.

* **Data.** A skinned mesh has 4 joint indices (u16) + 4 weights (unorm16) per vertex in a buffer parallel to the
  vertex buffer, and a skeleton (parent per joint, inverse bind matrices, rest TRS, a root transform; stored
  parents-first). Each entity whose mesh is skinned gets a range of the shared **bone palette** automatically:
  `pose[]` (local TRS), `joints[]` (model-space joint matrices) and internal skin matrices. A per-slot side table
  `skins[slot] = { skeleton, palette, jointCount, flags }` keeps `SgInstance` at 64 bytes; `anim[slot]` holds
  playback state. Flags: 1 SKINNED, 2 EXTERNAL (joints written directly: ragdolls, `sgSetJointModel`), 8 RAGDOLL
  (physics). An instance plays while `anim[slot].clipA != SG_NONE`.
* **Per frame** (start of `sg_scene_render`, after all gameplay / physics passes): `anim.comp` samples clip A (and
  B during a crossfade) at `time + (now - start) * speed` (stateless, so several views per frame agree), blends by
  the layer weight into `pose[]`; `pose.comp` builds `joints[]` through the parent chain (unless EXTERNAL) and the
  skin matrices `joints * inverseBind`. Culling inflates skinned meshes' bounds ×1.6.
* **Clips** are fixed-rate samples (`[frame][joint]` local TRS, linear or step, nlerp rotations). glTF animations are
  resampled at 30 Hz on import.
* **glTF.** A `"gltf"` mesh whose nodes use a skin imports skinned (JOINTS_0 / WEIGHTS_0, inverseBindMatrices, joint
  node TRS, the transform above the root joints); its animations become clips named by the animation name (or
  `anim<i>`), also findable as `"<mesh>/<name>"`. Entities start one with
  `"animation": { "clip": "Walk", "speed": 1, "loop": true, "time": 0, "weight": 1 }`.
* **Joint ids.** Like the clip ids, every skinned glTF mesh of the project's scene defines `SG_JOINT_<mesh>_<joint>`
  (the joint's index in the runtime skeleton: the skin's joints stable-sorted by depth, parents first) and
  `SG_JOINT_COUNT_<mesh>` for component programs (`sg_scene_clip_defines`). `sgpu_gsharp.glsl` adds
  `sgJointPositionSbox(slot, joint)` and `sgCopyPose(from, to)` (copy every joint's local TRS, stop `to`'s playback).
* **Gameplay GLSL** (binding 23, a table of buffer device addresses): `sgSkinOf`, `sgIsSkinned`, `sgJointCount`,
  `sgJointParent`, `sgJointModel`, `sgJointLocal`, `sgSetJointLocal`, `sgSetJointModel`, `sgReleaseJoints`,
  `sgAnimPlay(slot, clip, speed, loop, fade)`, `sgAnimPlayAt`, `sgAnimStop`, `sgAnimPlaying`, `sgAnimSetLayer`,
  `sgClipCount`, `sgClipDuration`.
* **Live API** (include/sgpu.h): `sg_mesh_desc.joints/weights/skeleton`, `sg_scene_upsert_skeleton`,
  `sg_scene_skeleton_joint`, `sg_scene_upsert_clip`, `sg_scene_find_clip`, `sg_scene_set_entity_animation`,
  `sg_scene_set_entity_pose` (one-off). **Module / physics** (scene.h): `sg_scene_get_skin_gpu`,
  `sg_scene_get_skeleton_info`, `sg_scene_skeleton_joint_find`, `sg_scene_entity_skeleton`, `sg_scene_clip_find`,
  `sg_scene_play`.
* Example: `examples/skinning` (Khronos CesiumMan, Fox, RiggedFigure). 1000 animated CesiumMan render in ~3.4 ms per
  frame (1280×720, RTX A4500).

## Tests

`node tests/scene/run.mjs` regenerates the embedded SPIR-V, compiles `tests/scene/scene_test.c` with the
scene + core sources, and runs headless with `VK_LAYER_KHRONOS_validation` (fails on any validation error). It
covers: example scene shading, per-entity visibility, color, picking (sync + async, sky = 0), linear depth,
culling counts, selection outline, `to_json` round trip + slot stability on reload, depth ordering, frustum culling
of off-screen entities, glTF (Khronos Duck + Box, texture), a gameplay compute pass moving an entity through
`sgpu_scene.glsl`, the GPU camera (+ tint, editor override priority), `examples/pushover/scene.json`, and the live API
(`live_test.c`: scene-only game lifecycle incl. the offscreen-view crash repro, s&box-space scene with 2-submesh meshes,
textures, translucent/selected/editor-only entities, two views with different cameras, pick/async/rect picking,
remove/re-add, 5000 entities moved per frame).
