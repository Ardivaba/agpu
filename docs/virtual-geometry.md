# Virtual geometry implementation

Branch: `nanite`. Baseline checkpoint: `68f91cac7` (tested autopilot, orbital ocean,
upload-ring lifetime fix, and opt-in fixed-event profiling). Implementation is in
progress; the acceptance requirements below determine completion.

Reference checkouts live outside this repository in
`C:\Users\Shadow\Desktop\workspace\workshop`:

- `nanite-at-home`, commit `217053bb433bdafa829462aedf1fd00431cd55cc`:
  https://github.com/Firestar99/nanite-at-home (MIT).
- `vk_lod_clusters`, commit `20352f04a5bce46938ca63871c1389b0fac921fa`:
  https://github.com/nvpro-samples/vk_lod_clusters (Apache-2.0).

The asset builder uses a pinned MIT-licensed meshoptimizer release, including its
clustered simplification library. Reference engines are not runtime dependencies.

## Building and using the feature

```powershell
# Cook imported static geometry. The executable builds with the pinned toolchain.
node tools/virtual-geometry/build.mjs model.glb model.sgvg

# Cook the island's 48 imported Prop meshes (--terrain also cooks the two procedural terrain meshes; not recommended).
node examples/island-gs/tools/virtual-geometry.mjs

# Build privately; install only after acceptance has passed.
node build.mjs --no-copy --build-dir tests/out/virtualgeometry/runtime-build
```

The island packager retains original mesh/collision/material descriptors and adds
`virtualGeometry` paths. It writes 882 pages across 50 packages, approximately
56.2 MiB on disk; 860 terminal pages need approximately 53.8 MiB of raw geometry.
Generated packages live beside the existing ignored models, under `models/virtual`.
Run the packager after restoring source assets in a new checkout. Ship the cooked
packages with the game; players do not run the cooker or need Node.js. See the
[cooker documentation](../tools/virtual-geometry/README.md) for standalone assets,
material sidecars, validation, supported import formats, and collision proxies.

The field's placed instances (`FieldInstances`, docs/placed-instances.md) use their own *foliage* packages under
`models/virtual/foliage`, cooked with `--foliage` (no open-boundary locks; permissive simplification with a sloppy
fallback, so leaf cards merge and drop in coarse levels down to one cluster). Like every package they are generated
from the ignored prepared assets, not committed: after restoring the assets run

```powershell
node examples/island-gs/tools/field-instances.mjs   # cooks models/virtual/foliage/*.sgvg, rewrites the field_* scene entities
```

A missing package fails loudly at load ("virtual geometry: cannot open ... run ..."). A scene mesh with
`"virtualCopies": N` draws N independent copies of its package from one instance (scene_vg_gpu.h): each copy is
traversed, culled and LOD-selected on its own, and copy c's source indices (`GeometryBounds.SourceMin/Max`,
`Vertex.Index`) are offset by c x the package's source vertex count, so the component's hooks place it.

Optional settings live in the root of `scene.json`:

```json
"virtualGeometry": {
  "memoryMiB": 256,
  "pixelError": 1,
  "uploadPagesPerFrame": 16,
  "queueCapacity": 262144,
  "drawCapacity": 32768
}
```

The memory setting covers the geometry pool, original-ID map, and emergency index
storage. Hierarchy metadata, bounded traversal/draw work buffers, and per-view
depth pyramids are additional allocations; telemetry reports pool, work, and
history bytes separately. Device storage-buffer limits can lower pool capacity.
Pinned geometry must fit, and an explicit draw capacity must cover the complete
fallback for all instances/materials. An insufficient budget fails explicitly.
Omitting draw capacity lets the runtime raise its default to that required floor.

`pixelError: 0` requests original leaf geometry; missing refinements retain a
complete coarser cut until I/O finishes. `SGPU_VG_DISABLE=1`, set before launching
the process, runs retained source meshes through the existing renderer for
comparison. `SGPU_VG_STATS=1` enables completed-feedback telemetry. Neither mode
changes the project's materials, source shaders, or collision geometry.

The renderer uses indexed indirect hardware rasterization and the existing G#
material pipeline. It does not require mesh-shader extensions. Conventional
skeletal skinning is explicitly rejected by the cooker; custom G# deformation
uses the geometry-envelope contract below.

## Data and runtime contracts

`src/scene/scene_vg_format.h` defines SGVG v1, a little-endian, versioned file with
resident hierarchy metadata and independently addressable 64 KiB geometry pages.
Each replacement group fits completely in one page. Vertices retain their exact
float32 position, normal and UV, plus the original source vertex ID. Materials are
source submesh ordinals, resolved during scene import. The builder preserves
partition boundaries, monotonic error, all terminal roots, and the coarser
dependency closure; topology-preserving mode handles procedural index carriers.

The native runtime owns bounded page memory, asynchronous file transfers, page
publication and fence-safe retirement. The GPU owns LOD decisions, conservative
deformed bounds, visibility, requests and indirect draw generation. Streaming I/O
is asynchronous host work, not a synchronous readback in the gameplay loop.
The header retains the authored source vertex count, including unused trailing
vertices, so `Mesh.VertexCount` remains correct without uploading source geometry.
CPU collision arrays remain separate from this GPU-facing count.

Explicit scene reload notices atomically replaced SGVG files at the same path.
New roots and fallback indices must be ready before replacing the old descriptor.
Invalid replacements keep the previous mesh; repeated successful replacements
reuse retired metadata ranges after both GPU references and worker I/O drain.
An ordinary mesh stays available until its first virtual replacement is published,
including under a full page pool. Streaming retains the original file generation
so an atomic replacement cannot mix new page bytes with an old directory.
This is an explicit scene-reload operation, not a background filesystem watcher.

The rendering interface keeps the existing G# vertex/pixel hooks, alpha coverage,
materials, picking, shadows and secondary views. A separate paged pool supplies
vertex-pulled indexed draws. Source-ID remapping keeps `Vertex.Index` stable after
clustering and page movement. Pinned terminal geometry has a compact fallback
index list per material so overflow cannot drop part of a visible surface.

Previous-depth occlusion is provisional. A depth-only pass builds current-frame
HiZ; rejected candidates are tested again before a coherent final cut is drawn.
The new `Render.IsDepthPass` preserves coverage while allowing expensive lighting
to be skipped. If late capacity fallback invalidates provisional occluders, the
GPU must use a global conservative cut ignoring HiZ, or rebuild and retest; a
partial coarse/fine mixture is not an acceptable fallback.

After the final cut, the same depth programs draw a depth pre-pass into the camera's own
depth (`scene.depth_prepass`): virtual geometry and hookless ordinary meshes. The opaque
pass keeps its GREATER_OR_EQUAL test and depth writes, so pre-passed surfaces pass exactly
where they are in front (G# vertex programs declare `invariant gl_Position`), everything
they hide is rejected before its pixel shader, and meshes left out of the pre-pass depth
test and write as before; the image is bit-identical. On the island at 1280x720 it costs
0.05 ms and removes the terrain shaded under props and the props' own overdraw.
`SGPU_DEPTH_PREPASS=0` turns it off.

## G# and planetary integration

`[Draw] GeometryBounds Method(in GeometryBounds bounds)` provides a conservative
envelope for arbitrary custom vertex deformation. Input includes source UV bounds,
source-index interval, geometry/element identity and simplification error.
`Visible=false` intentionally excludes an element. `Valid=false` means the bound
cannot be trusted, so the renderer must fail open rather than remove geometry.

### Procedural virtual geometry: planets

Planet surfaces are virtual geometry without any stored geometry. A `"primitive": "virtualGrid"` mesh
(`"tile": 16, "levels": 10, "roots": 1`) is an implicit quadtree over a parameter square: level *d* has
`roots * 2^d` tiles per side, each `tile x tile` cells, all drawn from one shared index template in the pinned
region of the page pool. There is no file, page, group or streaming; the same GPU selection traverses it
(`SG_VG_WORK_TILE`), with the same frustum test, two-pass HiZ occlusion, count-before-commit, indirect
emission, depth pre-pass, shadow selection and debug views as SGVG meshes. Overflow draws the level-0 cut.

The component's `GeometryBounds` hook supplies each tile's sphere and LOD error (`UvMin/UvMax` = the tile,
`ElementId` = its code, `SourceMin` = level, `SourceMax` = finest level, `MaxUvEdge` = cell size). A tile is
refined while its projected error exceeds `pixelError`. Each drawn tile also records, per edge, how many levels
coarser the neighbouring cut is: selection re-evaluates the identical refine predicate on the neighbour's ancestors
below their deepest shared ancestor (neighbours across the square's border are found through the octahedral mirror).
The vertex program snaps that edge onto the coarse lattice (nearest lattice point; a tie goes to the multiple of
2^(k+1), which the border mirror preserves) and names the coarse lattice point, so both tiles evaluate the vertex
hook at a bit-identical `Vertex.Uv` and `Vertex.Index` (`level << 28 | gy << 14 | gx`). The result is
crack-free and T-junction-free without skirts, for level jumps up to log2(tile).
`node tests/virtualgeometry/procedural-grid.mjs` replays selection, stitching and snapping on the whole
octahedral sphere and checks that every boundary segment is shared by exactly two tiles.

`PlanetGlobeTerrain` draws every solid body this way, orbit to ground; the former near clipmap
(`PlanetTerrainPatch`, `WorldTerrainPatchCache`) is inactive. Level 3 is the former 128-cell globe lattice,
level 7 the 2048-cell geography map nodes, level 9 the 0.32 m authored home tile. `PlanetGeography` builds a
tile pyramid on the GPU after each bake (one level per frame, finest first): for every tile, the exact height
range of all rendered lattice points and the accumulated distance of its triangles from the finest cut, measured in
physical body space (height, curvature and the bilinear twist). The authored home cap is scanned at the level-9
lattice. `PlanetVirtualBounds.Tile` turns the range into a sphere: a spherical cap over the tile corners and its
octahedral-fold crossings, a height shell over the cap, then the planet projection's stretch. Tiles entirely below
the sea's -0.65 m discard level are invisible. In the bent observer chart, tiles beyond the antipodal cut are
dropped and tiles straddling it are refined until small, replacing the former per-triangle cut. Other bodies,
and the observed one until its pyramid is ready, use the map's slope envelope.

Selection details that matter for speed:

- Dual-view selection: the main view's shadow selection also produces the camera's initial cut. Work items and
  candidates carry their view, so one traversal (one set of per-level dispatch rounds) serves both; the camera's
  own initial call becomes a no-op and the corrective pass re-emits only camera candidates (`SGPU_VG_DUAL=0`
  restores separate selections). Traversal levels advance without SETUP dispatches: the last workgroup of a level,
  across every select program, writes the next level's arguments; the overflow sentinel level is folded into it.
- One depth pass: the provisional camera cut (a subset of the final cut, drawn by the pre-pass's own depth
  pipelines) renders straight into the camera depth. HiZ is built from it and the depth pre-pass only adds meshes
  outside virtual geometry. A corrective-pass overflow (pinned fallback) drops the seeded depth with a GPU-decided
  depth-ALWAYS full-screen draw.
- Adaptive occlusion: HiZ culling of the main view costs the provisional HiZ, the corrective selection and the final
  HiZ (~0.26 ms on the Moon and Mars on foot) for the work it removes, and a rejected item would be hidden behind the
  depth pre-pass anyway: culling it saves only its vertex and raster work. While a measured frame rejected at most
  one item per 8 camera draws it is off: the dual pass is the camera's final cut (`SG_VG_FINAL_CUT`, which also
  records the stats) and no HiZ is built. Every 32 frames it is on again; the first frame rebuilds the history and
  the read-back stats of the next decide. Mars on foot rejects nothing, the Moon 46 items of 492 draws, the island
  arrival 2 of 1246; forced off vs on, the Moon on foot measured 5.85 vs 6.50 ms per frame. Images are unchanged.
  `SGPU_VG_OCCLUSION=0` keeps it off, `1` on; `vg.stats` reports `"occlusion"`.

- Incremental cut. Which tiles a view draws is a pure function of tile and camera, so each view kind (camera,
  shadow) of each render target seeds its traversal from its previous render's leaf partition (every tile where
  the first pass stopped: drawn, culled or rejected; `vg_view.cut`, double-buffered, a tag per instance slot for
  mesh and grid shape). SEED queues one lane per decision: each previous leaf decides itself and the ancestors of
  which it is the low-corner leaf (each internal tile has exactly one), so every tile of the previous tree is
  decided once, in round 0 (a decision table keyed by view, slot and tile, stamped per selection and never
  cleared). `SG_VG_SELECT_CUT_RESOLVE` (native program only, between rounds 0 and 1) then reads each leaf's chain:
  it merges into its first stopping ancestor (emitted by that ancestor's low-corner leaf), stays, or splits (its
  children continue as ordinary traversal from round 1). Any partition seeds exactly the full traversal's cut
  (`procedural-grid.mjs` replays 208 transitions), so stitching is unchanged. An incomplete previous cut
  (overflow, capacity), a changed instance tag, a resized or new view, or a camera jump (over 64 m or 60 degrees)
  seeds the roots. `TILE_EDGES` reads the same table: an edge walk's neighbour tiles were decided by this render's
  traversal, so it no longer bounds them (the corrective pass reuses its first pass's table). `SGPU_VG_CUT=0`
  traverses from the roots; `vg.stats` reports the seeded camera leaves as `"cut"`.
- Edge walks run after traversal (`SG_VG_SELECT_TILE_EDGES`, one thread per candidate edge), so a walk never
  lengthens a traversal level.
- Three quadtree levels per traversal dispatch. Procedural tiles have their own queue (a quarter of the cluster
  queue's capacity, after it in each queue buffer), and 16 lanes take one tile: lane j decides the tile, child j/4
  and grandchild j in one loop (the lanes sharing a tile or child decide it identically and one of them writes), then
  queues the grandchild's four children. A round lasts as long as its longest lane, and a lane runs one inlined copy
  of the bounds hook and the tests instead of six (the geometry programs are ~10k instructions; each copy a lane
  executes cold costs several microseconds). Levels 0..9 take 4 rounds, as many as the deepest SGVG BVH.
  `SGPU_VG_LEVEL_PROFILE=1` (with `SGPU_GPU_PROFILE=1`) times every traversal round as `scene.vg.lvl.<d|s|c><level>`.
- One bounds call site. The G# `[Draw]` bounds hook is inlined wherever `sgVgBounds` is called, so every stage that
  bounds anything (TRAVERSE, TILE_EDGES, FALLBACK) runs as a small state machine around one `sgVgRequestBounds`
  (`sgVgRunBounds`): each step names the next tile, group, cluster or node to bound, the loop bounds it, the step
  consumes the result. Before, the hook was inlined nine times per geometry program.
- Emission is front-to-back for every VG list (procedural or SGVG): candidates carry a log-distance bucket (32 per
  list, 1.5 per octave from 5 cm); COUNT fills per-list bucket histograms, `SG_VG_SELECT_SORT_PREFIX` scans them
  into cursors and EMIT scatters. Breadth-first order had drawn distant fine tiles before near coarse ones.
- Tiles measure LOD error against the camera in the shadow view too, so shadows cast from the very cut the camera
  draws (only the frustum differs) and a surface never self-shadows from a different LOD.
- The observed body's tiles of levels 0..7 are bounded once per frame by `PlanetGlobeTerrain.BuildTileBounds`
  (21,845 tiles in one parallel kernel, after the cameras moved); traversal and neighbour walks read those spheres.
  Deeper tiles and other bodies evaluate `PlanetVirtualBounds.TileCore` directly. A tile always uses one source,
  so every decision about it agrees.
- Vertex cache: the vertex hook runs once per tile vertex per render, not once per pass. COUNT hashes each
  procedural candidate's (instance, tile code, edges); the first one takes a slot in a cache appended to the page
  pool and queues it on its variant's list, and `SG_VG_SELECT_SHADE` runs the type's generated
  `DrawVertexCache` program (the vertex hook in compute, the draw program's lattice text) for every queued tile, 17x17
  vertices of 8 floats. EMIT points the draw at the slot (`SG_VG_GRID_CACHED`), and the shadow, provisional depth and
  final camera vertex programs read the result. The keys live for one render, so a tile shared by the shadow and
  camera cuts, or by the provisional and corrective cuts, is shaded once. Types with both a vertex hook and a
  `GeometryBounds` hook get the program. `SGPU_VG_VCACHE=N` sets the capacity in tiles (default 4096, 38 MB;
  0 runs the hook in every pass); a full cache draws the remaining tiles uncached. Measured 2026-11-05 (720p,
  shared A4500, median of 5 alternating runs): Moon on foot 7.63 -> 7.46 ms, Mars on foot 8.24 -> 8.02 ms (951
  tiles shaded per render, every camera tile drawn from the cache; shade 0.10 ms replaces 0.3 ms of hook runs in
  the shadow, depth and G-buffer passes). Captures differ from the uncached path only in the last bits
  (max channel delta 2 on the island, 12 / 17 on Moon / Mars near-ground speckle).

**Handover: other bodies on foot (2026-11-05, second pass).** Landed: three quadtree levels per traversal round
(16 lanes per procedural tile, own tile queue), adaptive occlusion, one bounds-hook call site, and gsc passing
`this` without `C_Find`. Measured (720p, shared A4500, median of 3 alternating runs, frame GPU ms; "before" = the
same tree with these four commits reverted, "old terrain" = `planetvg-base8` on the new engine and compiler):

| View | Before | Now | Old terrain (same engine) |
|---|---:|---:|---:|
| Mars on foot | 8.32 | **7.57** | 7.55 |
| Moon on foot | 7.51 (1 clean run) | **6.75** (1 run) | 8.22 (1 run) |

The batch was cut short by session restarts and a full drive: Mars has 3 runs per column, the Moon one, the island
none (rerun `ab5.sh g2 5 marsfoot moonfoot arrival` with `C:/w/planetvg-b7` / `planetvg-pre3` and `planetvg-gsc5` /
`planetvg-gsc-pre3`). Single-feature measurements: adaptive occlusion forced off vs on, island arrival 7.62 vs 8.21
ms and the Moon 5.85 vs 6.50 ms; Mars dual-view traversal 0.245 -> 0.136 ms (rounds 36+27+36+37+23 -> 26+21+20+12 us);
Mars selection (dual + corrective) 0.579 -> 0.309 ms, `scene.vg.camera` 0.434 -> 0.098 ms. The old terrain gains from
adaptive occlusion too (its camera pass is 0.04 ms now), so Mars is at parity rather than ahead.

Findings that steer the next work:
- `PlanetGlobeTerrain.Bake` / `Bound` do not rebake: at steady state each is an empty indirect dispatch (~0.003 ms).
  The 0.07-0.26 ms means came from the first 120-frame profile window, which holds the startup bake. Likewise
  `scene.prepare` contains `scene.vg.select.dual`: the two +0.26 ms in the earlier gap list were one cost.
- A traversal round's time was its longest lane's *code path*, not memory or barriers: removing the grandchild
  batch cut a round from ~48 to ~26 us, removing `C_Find` changed nothing, an empty round costs ~9 us. Keep the
  per-lane path short and the bounds hook at one call site.
- Occlusion culling rarely pays on terrain: the depth pre-pass already hides what it would reject, so it only
  saves vertex and raster work, while HiZ + corrective pass cost ~0.26 ms. Mars rejects nothing, the Moon 46 of 492
  draws, the island 2 of 1246.
- Measuring: `SGPU_VG_LEVEL_PROFILE=1` times each round; `C:/w/planetvg-out/ab5.sh` (alternating pre/new/base),
  `ab4table.mjs`, `cold.sh` (cold-start compile of the DrawBounds programs). `build.mjs` does not regenerate
  `scene_shaders.gen.h`: run `node src/scene/gen_shaders.mjs` after editing `shaders/scene/*`.

Other notes:
- The hook caps density: a tile does not refine when its children's cells would project below 6 pixels.
  Flat ground stays coarser through its measured error; rough distant ground never splits into 1-2 pixel triangles.
- `PlanetGlobeTerrain` is `Order( 29 )`, before the ocean (30), so ocean fragments under land fail the early depth
  test, as they did when the near patch drew first.

**Handover: incremental cut (2026-11-05, third pass).** Landed (`db40927ae`): the incremental cut above, with edge
walks answered from the same decision table. Verified: captures byte-identical to the previous engine on Mars, the
Moon and the island arrival (still views), and to `SGPU_VG_CUT=0` with a moving camera (scripted walk and mouse turn,
Mars and the arrival), with occlusion forced on (`SGPU_VG_OCCLUSION=1`, Mars and the Moon) and with `SGPU_VG_DUAL=0`;
selection counters (triangles, candidates, draws, drawn tiles, stitched edges) identical; 0 validation errors;
`procedural-grid.mjs` watertight plus 208 incremental transitions equal to the full traversal. (One cold-cache
arrival capture differed in 3.5 % of pixels from every other run, cut on or off: a background pipeline decision.)

Measured (720p, shared A4500, median of 5 alternating runs, frame GPU ms; "before" = `f8e508c18`, the same tree
without the cut; "old terrain" = `planetvg-base8` on the new engine):

| View | Before | Cut | Old terrain | dual selection before -> cut | traverse | edges |
|---|---:|---:|---:|---:|---:|---:|
| Mars on foot | 6.46 | **6.46** | 7.95 | 0.306 -> 0.277 | 0.085 -> 0.066 | 0.030 -> 0.020 |
| Moon on foot | 6.07 | **6.04** | 6.91 | 0.308 -> 0.283 | 0.079 -> 0.062 | 0.030 -> 0.019 |
| Island arrival | 8.96 | **8.95** | 10.32 | 0.464 -> 0.515 | 0.272 -> 0.338 | 0.034 -> 0.022 |

VG is ahead of the old terrain on every view (Mars -1.49 ms, Moon -0.87, arrival -1.37). Mars on foot, tile
bounds per render: 1381 traversal + 2310 edge -> 1381 + 0. Rounds (`SGPU_VG_LEVEL_PROFILE=1`, Mars): before
26 + 21 + 18 + 12 us; cut: round 0 (one decision per lane) 24 us, CUT_RESOLVE 11 us, rounds 1-3 empty, 8-9 us each.
On the island the rounds are the props' SGVG BVH (~90 us each, cut or not), so the resolve is an extra ~0.015 ms there.

Findings that steer the next work:
- A round's floor is one bounds evaluation's latency chain (work item, claim, instance, mesh, G# state, table), about
  15-20 us; the first version (16 lanes per seed) ran 2-3 waves of the 168-register bounds program and cost 40-65 us.
  Pack decisions one per lane.
- An empty round still costs 8.5 us: every select stage dispatches all 8 select programs (engine + 7 G# DrawBounds:
  Grass, Ocean, Palms, PlanetGlobeTerrain, PlanetTerrainPatch, Prop, FieldInstances), 0.7 us per zero-group
  hook dispatch; without the hooks an empty round is 3.6 us. Only Terrain and Prop have VG instances.

Next steps, in order of expected win:
1. Dispatch only the select programs that have VG instances. SEED (all programs) records the mask of variants with
   ready VG instances; the host reads it back (hysteresis) and dispatches the others only for SEED and FALLBACK; an
   instance whose variant is outside the host's mask overflows into FALLBACK (complete, coarse) until the mask
   catches up. Saves ~5 us per empty round and per stage (TRAVERSE x4, TILE_EDGES) in every selection.
2. Vertex cache across renders: the cut is now stable from frame to frame, yet `scene.vg.part.shade` (0.09 ms)
   re-shades every tile each render. Keep the slots keyed by (instance, tile, edges) while the body's inputs are
   unchanged and shade only tiles that entered the cut.
3. An incremental cut for SGVG BVH nodes (the island's rounds are the props' traversal, ~0.35 ms).
4. Fold `BuildTileBounds` (0.023 ms) and the empty Bake/Bound dispatches into the selection's first round.

Measured 2026-11-04, RTX A4500 shared with other agents, 1280x720, `SGPU_GPU_PROFILE=1`, same player for both:
median GPU ms per frame after the first third of 360 frames (480 on foot); terrain and selection are the minimum
120-frame window means of their scopes (terrain = mesh, shadow and depth programs of the patch/globe, plus the
retired point cache). Baseline = the branch point (clipmap patch + strip globes).

| View | Baseline | Virtual planet | Terrain raster | VG selection (3 views) |
|---|---:|---:|---:|---:|
| Island arrival (ground) | 21.13 | **19.62** | 4.42 -> 2.88 | 1.13 -> 1.52 |
| 520 m above home | 13.89 | **13.68** | 1.72 -> 1.18 | 0.91 -> 1.11 |
| 1,900 m orbit | 14.63 | 14.90 | 2.49 -> 2.33 | 0.63 -> 1.00 |
| Moon, on foot | 13.02 | 14.42 | 5.23 -> 5.62 | 0.64 -> 1.31 |
| Mars, on foot | 13.10 | 14.39 | 4.96 -> 5.29 | 0.66 -> 1.29 |

On foot on other bodies the remaining cost is the selection's fixed per-level work (every traversal level is a
barrier'd round of every draw variant's select program; the baseline's three selections already cost ~0.2 ms each
with almost no geometry) and the terrain's share of the VG depth pre-pass (~0.27 ms). Screenshots differ from the
baseline in 0.6-2.1 % of pixels except Mars (12 %: a higher, more accurate far-dune silhouette than the old
128-cell globe chords, and faint near-ground shading noise). With stitching disabled
(`SGPU_VG_GRID_UNSTITCHED=1`) T-junction pinholes show sky or space through the ground, even at a 1-pixel target;
stitched captures have none. Vulkan validation reports zero errors.

`PlanetTerrainPatch` and its strip carriers remain in the sources for reference; `PlanetVirtualBounds.Patch` and
`Globe` describe their former topology-preserving packages. Imported props additionally bound wind and drape.

Ordinary imported Prop meshes use the full simplification hierarchy. Ocean,
particle/grass generators and other custom draw paths are not implicitly converted
without a valid geometry contract. This preserves their existing behavior while
the virtual renderer is integrated and tested.

### The ground's runtime virtual texture (`PlanetMaterialCache.gs`)

The observed body's ground material is shaded into a body-fixed texture once, not per pixel per frame.
`PlanetGeography` (the singleton that already owns the observed body's surface caches) keeps a clipmap of
`CacheLevels` = 10 toroidal windows of 1024² texels over the same octahedral parameterisation the virtual-grid
tiles use; level k has texels of 2^(k-n) uv, with n chosen per body for ~5 mm at level 0 (5 mm .. 2.5 m on the
1300 m home world). Every window is centred on the camera's nadir in an unfolded copy of the octahedral map: the
map tiles the plane by 180° turns about its edge midpoints, so the cache (and the pixels reading it) see one
continuous chart across the folds, and a texel is simply evaluated at `Direction( fold( p ) )`.

- **Work proportional to change.** `PlanMaterialCache` (one thread, Frame stage, after every OnUpdate) moves each
  window in 8-texel steps with 12-texel hysteresis and lists only the texels that entered it (an L of two strips);
  `ShadeMaterialCache` (one thread per listed texel) runs the full scanned chain
  (`Terrain.SolidMaterialGrad( ..., detailed: true )`) with the texel's own axes as derivatives, so the scans are
  prefiltered to the texel. Coarse levels move first; a frame shades at most 384K texels or one whole level, and a
  level whose update did not fit keeps its previous, still exact window. A still camera shades nothing; levels finer
  than the altitude's footprint are not moved or read. Inputs that change the material (body, geography bake,
  detail blend, coarse map, authored tile) invalidate every level.
- **Storage.** Two `image:` atlases (`rgba16f`, anisotropic; the levels stacked, each with a 10-texel gutter that
  repeats the opposite edge so bilinear and 16x anisotropic taps wrap the torus seamlessly): albedo + roughness, and
  the finished normal (the geometric normal at the texel's footprint with the scans' detail on it) + occlusion.
  F0 and the untextured averages come from `SolidMaterialGrad( detailed: false )`, which every pixel still runs.
- **Pixels.** `PlanetGeography.CacheSample` picks the level from the material's own footprint (the vegetated chain's
  isotropic one, the geological chain's max( minor, major / 8 ) with anisotropic fetches), blends two levels
  trilinearly and fades softly into the next coarser level, then the untextured average, over the last 32 texels of
  a window (no seams, no popping). `GroundPixel` uses the pages' normal as its fine normal, so the authored home's
  tetrahedron and `Resolve`'s cache taps run only where the pages don't fully cover the pixel; coarse mesh cells still
  blend towards their lattice normal. Other bodies (always beyond the scanned detail's footprint) get the average.
- **Engine.** `"image:<name>:<w>x<h>[:rgba16f][:aniso]"`: half-float images and anisotropic sampling for kernel-written
  textures; the storage-image binding is declared without a format (`shaderStorageImageWriteWithoutFormat`).

Measured 2026-11-05 on origin/nanite 815ed8f07, RTX A4500 shared with other agents, 1280x720, `SGPU_GPU_PROFILE=1`:
medians of the 120-frame windows from frame 239 of 360, base and cache alternating, two rounds for the first three
views (one for the rest). Terrain = `mesh:PlanetGlobeTerrain`; Mars and Moon are the review camera 90 m above them.

| View | Terrain ms base -> cache | scene.opaque ms | GPU frame ms | Pixels changed |
|---|---:|---:|---:|---:|
| Island arrival | 1.67, 1.52 -> 1.25, 1.32 | 3.16, 2.86 -> 2.66, 2.73 | 9.38, 9.33 -> 9.04, 9.38 | 0.3 % |
| Mars on foot | 2.07, 2.06 -> 1.75, 1.68 | 2.23, 2.22 -> 1.90, 1.83 | 6.96, 6.83 -> 7.37, 6.77 | 0.0 % |
| Moon on foot | 2.47, 2.60 -> 1.97, 1.65 | 2.62, 2.77 -> 2.12, 1.80 | 7.28, 7.32 -> 6.97, 6.27 | 6.5 % (see below) |
| North globe, 1,900 m | 0.95 -> 0.89 | 1.15 -> 1.07 | 7.16 -> 6.57 | 0.1 % |
| Far coast, 6 m | 1.33 -> 1.31 | 3.18 -> 3.16 | 8.68 -> 8.63 | 0.1 % |
| Transition, 520 m | 0.59 -> 0.49 | 0.83 -> 0.74 | 7.42 -> 6.72 | (re-run; the first, contended run read 0.40 -> 0.49) |

Driver statistics of the ground pixel program (`PlanetGlobeTerrain.Draw3`): 37,712 -> 35,304 SASS instructions,
128 registers both, 32 B/thread spill -> none. The cache itself: the cold fill of all ten levels is ~4.4 ms of kernel
time spread over ~10 frames (0.6-1.0 ms for a whole 1M-texel level, ~0.6 ns per texel of the full chain); a still
camera on the island shades nothing (0.002-0.004 ms of empty dispatch, 0.02 ms planning); views whose camera drifts
against the body (the review cameras on the Moon and the coast) shade a strip per frame for 0.03-0.04 ms.
The material chain alone is a small part of the pixel (the first version, which kept the pixel's own normal
reconstruction, measured 1.19 -> 1.18 ms on the island); the win comes from the pages carrying the finished normal, so
the authored tetrahedron and Resolve's cache taps no longer run per pixel. Vulkan validation: 0 errors on the island, Mars and the Moon.
Re-run on 1f550b0a8 + this change: Moon 2.69, 2.81 -> 2.09, 2.18 ms terrain; Mars 2.02 -> 1.85 ms.

Handover / next steps:
- Moon near ground (6.5 % of pixels differ): the fine diagonal grain of the scans' normal detail is lost where
  `GroundPixel` blends to the mesh's lattice normal (coarse cells, `MeshWeight` > 0): the pages hold the finished
  normal only, so on those cells the scans' detail is dropped together with the cache's geometric normal. Reading
  geological pages half a level finer does not bring it back (measured: same picture, same cost). The fix: also store
  the geometric normal the texel was shaded with (a third rgba16f atlas, or pack it), and on mesh-weighted pixels use
  `normalize( mix( geometric, mesh, w ) + (finished - geometric) )`; the extra fetch runs only where w > 0.
- Next lever, cached irradiance: the remaining ground pixel is the lighting (probes, traced reflection, sun shadow,
  atmosphere). Its diffuse part is view-independent and slow-changing, so it can live in the same pages:
  - A third atlas (rgba16f) holds diffuse irradiance per texel: sun x shadow x cloud shadow, probe/sky ambient x AO,
    ground bounce, planetshine, lamps. Shade it with the material in ShadeMaterialCache when a texel enters a window,
    plus a refresh pass that re-lights a rotating 1/N of each level's texels per frame (N about 8-16), and all texels
    on a lighting event (sun jump, weather change, lamp toggle). Sun motion is slow; cloud shadows move ~1 texel per
    frame at fine levels, so keep the cloud shadow per pixel (one cheap texture read) and cache the rest.
  - The pixel then reads albedo, normal and irradiance and adds only view-dependent terms: sun specular, the probe
    and traced reflections, fog and atmosphere. Most of the probe reads, the planet probes and GroundBounce leave the
    pixel, which should also bring registers below 128 (occupancy 16 -> 20+ warps/SM).
  - Refresh only levels that are on screen and only up to the frame budget, same as the material. The sun shadow map
    covers 160 m near the camera; texels outside it use the unshadowed far term, matching the pixel path today.
  - Risks to measure: lag of moving shadows (props, ship, player) on cached texels. Keep a per-pixel shadow term
    for dynamic casters, or cache only the static-caster shadow.
- Other bodies always take the untextured average (their footprints are beyond the scans' detail); a body close
  enough to need detail is the observed one.


## Required acceptance

- Deterministic offline output, protected boundaries/material seams, complete
  terminal forests and original-index identity.
- Corrupt/truncated directories, pages, indices and dependencies rejected before
  GPU publication; atomic asset replacement.
- Real page requests, eviction, bounded resident memory, pinned fallback and no
  reuse of in-flight payloads. Small-budget stress must show a complete surface.
- GPU-only LOD/culling/indirect selection, current-frame occlusion recovery,
  conservative overflow, resize/reset/hot reload, shadows and secondary views.
- G# bounds/depth hooks compile and execute; custom material and alpha coverage
  match the existing renderer. No falsely culled deformed or projected geometry.
- Island orbit/ground/projection-transition captures on Earth, Moon, Mars and
  Ganymede, including fast traversal and alternate camera directions.
- GPU validation clean, visual comparisons inspected, and measured 1600x900
  frame costs reported separately from low-resolution correctness tests.

CPU checks currently available: `tests/virtualgeometry/builder.mjs` and
`tests/virtualgeometry/planet-bounds.mjs`. The latter checks 576,000 sampled points
against the geometric envelopes; it is not a substitute for GPU integration tests.

The full island passed CPU shader precompilation, including its bounds and depth
variants. The first corrected GPU exact-detail fixture passed at 131,072 source
triangles: entity IDs, camera depth, and shadow depth were bit-identical to the
ordinary renderer; maximum HDR difference was 0.000244 from normal normalization
rounding. Vulkan validation and component compilation reported zero errors.
The corrected cooker preserves original open-boundary edges through every LOD.
Streaming-pressure acceptance passed with a full 195-page pool, 26 evictions and
fence-safe reuse; every interior coverage sample remained complete. Forced
traversal overflow also retained complete coverage using pinned coarse geometry.
Both runs reported zero Vulkan validation or component compilation errors.
All nine focused GPU acceptance cases pass on the combined snapshot, with zero
Vulkan validation and component compilation errors. These include source-index
and alpha coverage, same-frame occlusion recovery, resize/reset/secondary views,
actual G# source reload, rejected corrupt replacements, repeated successful
replacements, same-path new file generations, and 24 consecutive complete frames
during ordinary-to-virtual conversion under a full pool. The complete report is
generated at `tests/out/virtualgeometry/gpu/results.json`.

## Measured island result (2026-11-04)

Earth arrival view, RTX A4500, 1600x900, 720 headless frames, GPU profiler (`SGPU_GPU_PROFILE=1`), mean of the
last 120 frames. The island is shading-bound (ocean and terrain materials), not triangle-bound: the whole camera
cut is about 220k triangles, so virtual geometry has little to save there.

| Configuration | GPU ms/frame |
|---|---:|
| `SGPU_VG_DISABLE=1` (ordinary meshes) | 24.9 |
| Props + terrain virtual, as first committed | 34.9 |
| Props virtual, terrain ordinary | 31.5 |
| Props virtual, depth pre-pass draws virtual geometry only | 26.5 |

Two defects caused most of the regression:

1. The provisional depth pass (which only builds the HiZ for virtual-geometry occlusion) redrew every G# mesh
   variant, including ordinary meshes: the ocean grid alone cost 4.3 ms there. It now draws virtual geometry only;
   fewer occluders only make the second-pass test more conservative, and the final pass draws everything.
   The exact, alpha and occlusion GPU acceptance cases still pass.
2. The procedural terrain strip carriers have placeholder positions, so preserve-topology clustering can only follow
   source order: 128 unique vertices = 42 triangles = a 21x1-cell row stripe per cluster (the stripes in the
   Clusters debug view). With roughly 5000 such draws, G# bounds per node and no LOD (the clipmap has its own),
   terrain cost ~3.5 ms more than its ordinary draw. Terrain is now opt-in (`virtual-geometry.mjs --terrain`).

The remaining ~1.6 ms is selection (shadow, initial and corrective passes) for 48 props totalling ~80k triangles.
Virtual geometry pays off for dense meshes (millions of triangles); for this island, `SGPU_VG_DISABLE=1` or removing
the props' `virtualGeometry` descriptors is currently faster.
