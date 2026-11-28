# Placed instances: everything as Nanite instances, one path for all land

Status: built, 2026-11-05. Part of docs/one-world.md: every land is built the way the island was built, and
placed things (trees, rocks, set pieces, site parts) are Nanite instances with one shading.

## The developer's direction
- "No such thing as remote vegetation, just like the home island doesn't."
- "What's the point of Nanite if we don't use it."
- "We should never ever allow pop in pop out at all."

## The model (UE5's, without its caps)
Studied in UE5 (main): Nanite keeps every placed instance in the GPU scene and culls a cell/chunk hierarchy
(NaniteInstanceHierarchyCulling.usf), then instances, then clusters (two-pass HZB). No instance is capped or dropped by
distance. Far foliage stays dense through voxelized coarse cluster levels, and PCG's hierarchical generation grids
give large things large generation radii. Ours:
- **Persistent instances.** Instances are placed once (per body, per geography bake) and then stay: the same instance
  keeps its place in its mesh's list until the next placement. Nothing is chosen by a camera window or a distance.
- **Nanite decides detail.** Each instance's cluster hierarchy simplifies continuously with screen size. An instance
  only stops drawing below a pixel on screen (a dither over 2 -> 1 px, invisible at that size).
- **No copy budget.** The engine seeds Nanite only with the live copies a component publishes
  (`GameObject.VirtualCopies`, instance flag bits 16..31; scene_vg_select.glsl `sgVgLiveCopies`). A mesh's declared
  copies are a ceiling, never a budget.
- **Sizes in body space.** `Render.PixelAngle` reads 0 in update and kernel programs, so each component derives its
  pixel angle and frustum from the camera's field of view, and measures distance over the body (the render bends the
  planet around the observer).

## The systems
- **`FieldInstances`** plants VegetationField's species (trees, palms, bushes, rocks, ferns, grass clumps, pebbles; on
  airless worlds the regolith field's boulders and stones, `RegolithStones`) as copies of their VG meshes. Species whose
  tile map fits (up to 768 x 768 tiles) are planted for the whole body once per bake, time-sliced 4096 tiles a frame.
  Each tile slot keeps its plants' bounding sphere; `CullSlots` tests tiles, then instances are ranked by projected
  size (`CountSizes`, `Threshold`, `Select`). Small species (grass, flowers, pebbles) keep a window of tiles around the
  camera instead; its size comes from the walker's 72-degree view, never the current one, and is sticky (it shrinks only
  once it is half again too large), so a change of view (boarding the ship: 72 to 64 degrees) never remaps and replants
  the window.
- **`PlacedSites` + `Prop` (site parts).** The composed sites are placed offline (tools/bake-sites.mjs: every site of
  the body, its roads and every kept part, sorted by mesh, in sites/placed.bin). At load each part is seated on the
  ground once (as an authored Prop plants itself); each site mesh's `Prop` entity draws the parts of its run that
  cover a pixel in view as copies (up to 1024 at once).
- **Authored props** (`Prop` entities in scene.json: the pier, the boat, palms, rocks) are the same component with one
  placement each.

## One shading: `PlacedLight`
`Prop` (authored and site parts) and `FieldInstances` share one material model (the atlases: albedo + alpha, normal
xy, roughness, ambient occlusion) and one lighting: the sun through the clouds, the meshes' and the hills' shadows, a
GGX highlight, light through leaves, and the same indirect light the ground under them receives: the land tile's
radiance probes where the tile reaches, beyond it the planet probes and the body's sky (PlanetTerrain's far ladder).
- **Haze** follows the body-relative ray, not the bent render-world direction (far trees were pale blue).
- **Atlas mips**: `MaterialDetail` and the `Far*` functions fade coarse mips' cut-out background (tilted normals,
  glossy roughness, black albedo) to the material's averages.

## What was removed
- `RemoteVegetation` (rebuilt as FieldInstances), `VegetationImpostors` and `ImpostorSource` (a far field for trees
  only), the mesh ranges (`FullRange` / `MeshRange` / `MeshWeight`) and the island exclusion footprint.
- `GroundCover` and the procedural `Grass` blades: grass is the field's Nanite clumps (`field_grass`, `field_grass_tall`,
  lush; `field_wispygrass`, dry) and flowers (`field_flowers*`), up to 7 clumps per m², on every land.
- Rocks drew with 4 px of Nanite error and trees with 6: their silhouettes swapped as the camera moved. Rocks and
  pebbles now refine at 1 px like authored props, plants at 2.
- The site parts' camera window, their per-part draw ranges (300 to 3200 m) and their per-frame re-seating in atomic
  order: copies swapped between instances every frame and overflowed the 16 to 512 copy caps (the shaking site props).

## Assets
Site meshes are converted from the owned Synty packs by `tools/synty-set.mjs --set tools/biome-assets.json`. Material
lists often name a texture by an older name than the file the pack ships (or the parent pack's, for map packs); the
converter resolves those names (exact, same stem, ordered name tokens, shared prefix and ending), splits Synty tree
slots into their leaf and trunk triangles, and prints every substitution. An unresolved albedo used to become a flat
white atlas: 57 of the 157 site meshes drew untextured. `tools/composition.mjs` turns sites/*.json into BiomeKits.gs
and the site meshes' scene entities.

## Next, past UE5
A coverage-preserving far LOD for foliage (UE5 voxelizes; our foliage cooker's root cluster becomes an opaque coverage
hull), two-pass HZB occlusion at the tile level, and the ocean on the same path.
