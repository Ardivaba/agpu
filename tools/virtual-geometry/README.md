# SGVG virtual geometry cooker

This CPU tool produces the paged cluster hierarchy consumed by the native virtual
geometry renderer. It does not start Vulkan, a player, or the shader compiler.
It builds a small C++ executable with the repository's Zig toolchain on first use.
Meshoptimizer v1.3 and its `clusterlod.h` are pinned to commit
`9e1f07b159d3cb777f1c67ed31fc11fd117986f4`; both retain their upstream MIT license.

```powershell
node tools/virtual-geometry/build.mjs model.glb model.sgvg
node tools/virtual-geometry/build.mjs normalized.json model.sgvg
node tools/virtual-geometry/build.mjs --validate model.sgvg
node tests/virtualgeometry/builder.mjs

# Exact index-driven procedural meshes: keep the authored clipmap topology.
node tools/virtual-geometry/export-strips.mjs scene.json planet-ground ground.json
node tools/virtual-geometry/build.mjs ground.json ground.sgvg --preserve-topology
```

Normalized JSON contains flat `vertices` (eight float values per vertex: position,
normal, UV), triangle `indices`, and ordered `submeshes` with `firstIndex`,
`indexCount`, and integer `material`. Submeshes must cover every triangle exactly
once. `materials` contains scene material descriptions or existing material names.
`preserveTopology: true` has the same effect as the command-line option. Vertex
IDs always refer to the original canonical vertex array, before clustering.
The header also retains the full source vertex count, including unreferenced
trailing vertices, so shader `Mesh.VertexCount` stays stable for virtual-only assets.

glTF 2.0/GLB import supports rigid triangle primitives, node hierarchy/TRS/matrix
transforms, mirrored winding, nonuniform normal transforms, indexed/unindexed
geometry, interleaved and sparse accessors, normalized attributes, external/data
buffers, base-color materials, and extracted embedded textures. Unsupported
compression, skinning, morph targets, network URIs, and required extensions fail
explicitly. Plain OBJ supports positions/normals/UVs and polygon triangulation;
OBJ material libraries require conversion to glTF or an explicit normalized JSON
material mapping. Current engine geometry uses P3/N3/UV2; additional glTF vertex
attributes are outside this ABI.

Import order follows the native glTF importer: mesh nodes in original node-array
order, including nodes outside the default scene, then primitive order. Ancestor
transforms still apply. This preserves original vertex IDs and submesh ordinals.
Node-filtered scene descriptors currently require canonical JSON export first.

The cooker emits `model.sgvg.materials.json`: merge its `materials` into the scene
material list and use its `slotNames` as the virtual mesh's `materials`. Extracted
textures live in `model.sgvg.textures/` and paths are relative to the cooked file.
Ship these files; render geometry does not require the original glTF. Keep a
separate collision source/proxy when gameplay needs CPU collision triangles.

```json
{"name":"statue","virtualGeometry":"models/statue.sgvg","materials":["statue-material-0"]}
```

The cache identity covers canonical geometry, source dependency bytes, material
definitions, builder/settings, schema, and vendored implementation. A cache hit
still validates the complete cooked file. Files are written under a temporary
name, validated, and atomically renamed. This format is portable source data;
driver shader caches are unrelated.

## Hierarchy and page contract

`src/scene/scene_vg_format.h` is authoritative. Records are little endian,
with fixed-width IDs and 64-bit file offsets. Strides are header 256, group 96,
cluster 128, page 32, BVH node 80, level 16, and material slot 16 bytes. Tables
begin on 32-byte boundaries. All page-local vertex blocks are 32-byte aligned,
and triangle/original-ID streams are 4-byte aligned. Each page is 64 KiB and
contains one complete group, with at most eight clusters of 128 vertices/128
triangles. Raw float32 attributes and u32 local indices permit direct upload to
a shared vertex/index pool. No cross-page geometry references or position
quantization can introduce cracks. The initial codec is raw, with page CRC32.

Normal geometry uses material-separated, attribute-aware clustered simplification.
All identical positions shared between material slots are locked. Clusterlod
locks boundaries between partition groups. Original open and nonmanifold geometric
boundary vertices are locked through the terminal forest too: a coarse emergency
fallback must retain the complete silhouette. Boundary detection welds positions
without conflating normal/UV splits with actual holes. Permissive/sloppy simplification and
border dilation are disabled. Errors accumulate monotonically with the configured
`max(previous, local) + local` rule. Original vertex IDs and all copied vertex
attributes survive every level. Conservative UV/source-ID intervals and maximum
UV edge length propagate through refined descendants and the BVH.

A cluster's `group` owns it; its `refined_group` identifies the finer replacement
group, or `UINT32_MAX` for an original leaf. Every finer group depends on **all**
coarser owner groups that replace it. Parent/group refs and dependency/page refs
are explicit. Terminal groups form a complete forest and are pinned. The BVH has
one root per depth level; these traversal roots are distinct from terminal group
IDs. Use the common group sphere/error for LOD decisions; tight cluster spheres
are for visibility only.

With the coarser dependency closure resident, render a cluster when its owner's
simplification metric exceeds the target error (terminal is always over), and
its finer group is absent, below the target error, or unavailable. Refine a group
only after its whole page is available. Eviction must maintain a complete resident
coarser replacement and wait for in-flight GPU readers before recycling a slot.
The native streamer owns these transitions; the asset itself records no physical
GPU addresses or runtime material IDs.

Preserve-topology mode keeps ordered source triangles and makes all resulting
groups terminal. It provides exact cluster culling/paging input for existing
procedural clipmap LOD, not a simplified replacement for arbitrary deformed
triangles. Its resident root budget can be larger. The runtime must account for
all required roots or report a budget failure; omitting pages would create holes.

## CPU acceptance coverage

The builder test cooks the real implementation and verifies deterministic bytes,
cache reuse, exact original leaf triangles/winding/material slots, lossless
position/normal/UV copies at every LOD, original source IDs, a multi-root
irreducible hierarchy, preserved strips, glTF import, and rejection of corrupted
headers/ranges/refs/materials/nonfinite errors/page checksums. These tests do not
establish GPU traversal correctness or runtime performance; those require the
native renderer's separate tests.
