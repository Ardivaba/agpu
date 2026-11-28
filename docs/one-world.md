# One world: every land is built the way the island was built

Status: built, 2026-11-05. This is the architecture of land in A&GPU. It supersedes every earlier "rest of the planet"
design; those systems are deleted.

## The rule (the developer, 2026-11-05)
- "Island shouldn't become planet, planet should become island, so we keep the beautiful rendering of the island but
  it becomes not special and is everywhere."
- "All the biomes etc. should be built exactly the same way the island was built, so we hand place probes and stuff,
  maybe through external procedural scripts, but in terms of code there should be no difference."
- "Island terrain etc. IS THE REFERENCE: let's not accidentally nerf island rendering, let's just make sure that it's THE
  rendering."
- "Get rid of home island as some special thing in code", and delete the code that made the split, so that nobody
  makes this mistake again.

The mistake this replaces: the rest of the planet got its own runtime systems, each assuming the island was special
(GPU-planted remote vegetation, a camera-centred radiance clipmap as "the" lighting of other land, ground-cover blades
for other land, runtime site windows), and shared code branched on "is this the home island". A rule for every change:
if a feature only exists "for the rest of the world", it is the wrong design.

## What a land is (the island's format)
- **Ground data.** Heights and growth come from the land's data: inside authored land (the island) its authored
  functions (`Isl.Height`, `Isl.VegMask`: content, like a hand-made heightmap); elsewhere the body's geography and the
  shared climate, biome and ground layers (climate-and-biomes.md). Which body carries authored land is data
  (`PlanetBody.AuthoredLand`), and it only says where content is: the scene's placed entities are positioned in that
  body's chart, and its heights within 450 m of the chart's pole are authored. No code path depends on it.
- **The land tile** (`Terrain`): a 640 m square in the azimuthal chart about its centre, baked from the ground data
  (height, growth, slope, the biome masks and the hills' sun shadow). It follows the camera on every land of every
  body over a lattice of octahedral cells (odd count per side, so the body's +Y pole is a cell centre: the first
  island is an ordinary tile). The camera stays on a tile while within 0.85 x 200 m of its centre.
- **The tile systems**, one code path on every tile: GI probes (`TerrainRadiance`: traced probes, canopy, ground glow),
  `CoastalOcclusion`, `BioTide` (the shore's glow), `Sand`, the screen
  space GI and reflections, the volumetric light, the sea's fine seabed. Their grids live in tile
  coordinates; public queries take the body's chart and convert at the boundary (`Terrain.ToTile` / `FromTile`), the
  identity at the pole.
- **Placed content** (placed-instances.md): `Prop` entities (the pier, the boat, palms, rocks), the composed sites'
  parts (`PlacedSites`: placed offline into sites/placed.bin, seated on the ground once at load), and the vegetation
  field's instances (`FieldInstances`: trees, bushes, rocks, ferns, the grass and the flowers). All are Nanite
  instances shaded by `PlacedLight`: nothing is drawn outside Nanite but the sea and the sky.
- **Precision:** everything placed on a body is kept relative to the body's centre and rendered through
  `PlanetSpace.BodyRelativeToWorldIn`; a body's solar-system position is never added to a placed point (at Earth's
  orbital distance that sum keeps centimetres at best and changes every physics tick: it made copies shake).
- **Day and night** come from the sun alone: `Weather.NightAt` is the sun's elevation over the ground, every placed
  surface has the terminator, and the Moon and the other bodies light the night side (planetshine). The day is
  the body's real spin: every `PlanetBody` turns about its IAU pole (`Axis`) at its signed sidereal rate (the
  orbit bake's track header; moons without one turn synchronously), `SolarSystem.SpinTurn`. Body-fixed space
  (the maps, the chart, placed content, the walker, the sea) turns with it: `PlanetBody.ToRelative / FromRelative`
  and the frame's `SpinX..Z` (`PlanetSpace.BodyRelativeToWorldIn`, `RelativeSunDirection`) carry inertial
  (canonical) points and the Sun into those axes. There is no sun override and no clock of its own: the Sun is
  the solar system's, the ship flies inertially and takes the ground's velocity off with it, and holding 9 runs
  the orbits, the spin and the weather 100x.
- **Beyond the tile** (the far view): the globe terrain with its material cache, the planet probes (`PlanetRadiance`)
  and the baked sky visibility. They are the island's own far view, fed by the same data, never a second look for near
  land.

## What was deleted
- `RadianceClipmap` (the camera-centred GI for "other land", with its `HomeIsland` switch, prop canopy and lamp paths).
- `GroundCover` (blades and scatter for "other land"; the island's `Grass` runs on every tile). Its regolith stones
  moved to `RegolithStones` for FieldInstances.
- `RemoteVegetation`, `VegetationImpostors`, the vegetation mesh ranges and the island exclusion footprint
  (`HomeFootprint`).
- Every `IsHome` / `HomeBody` / `body.Home` / `OnHome` / `OnIsland` gate:
  - screen-space GI, screen-space reflections, the volumetric light and the sky's ground glow run wherever the land
    tile's data is (`Terrain.CameraOnTile`), the volume wherever there is marine air (`PlanetSpace.MarineAir`);
  - the weather's lamps, tide light and coastal visibility follow the tile; placed lamps light the body they stand on;
  - the sea's waves are one body-fixed field (no tile wave domain) and its seabed takes the tile's floor where it reaches;
  - geography heights take one path for every body (authored data in its region, the cache triangle elsewhere); the
    near terrain lattice resolves authored data near it and aligns to the map elsewhere;
  - the walker is one sphere walker with the decks, caves, solid props and footprints of the body they stand on.
- The retired island-only material helpers (`Terrain.DrawGround`, `TerrainMaterial.ShadeMaterial`, the parallax
  footprint and carved-rock helpers), and "remote" names (`ShadeRemote`, `RemoteTriplanar`, `RemoteTileLevels`).
- The site parts' camera window, per-part draw ranges and per-frame re-seating, then all runtime site decisions
  (`BiomeSites`, `SiteAt` at runtime): the sites are placed content now.
- `Grass` (the procedural blade field, the last vegetation outside Nanite): the grass is the field's Nanite clumps.
- The N key's night preset (`Weather.NightMode`, `StartAtNight`).

## Generators (content in the island's format)
- `tools/place.mjs`: the island's props (a CPU port of `Isl.Height`); every Prop seats itself on the ground at load.
- `tools/composition.mjs`: site templates (sites/*.json, authored in the editor and exported by `site-export.mjs`)
  into BiomeKits.gs and the site meshes' entities.
- `tools/bake-sites.mjs`: the sites themselves: the offline site judgement (tools/site-bake) run once, headless, on the
  game's planet code, into sites/placed.bin. The game never decides a site.
- `tools/field-instances.mjs`: the vegetation field's meshes and entities.
- `tools/synty-set.mjs`: the owned Synty packs into the island's prop format (atlas, normal, tree slots split into
  leaf and trunk).

## The sea (one Nanite sea)
- **Geometry.** The observed body's sea is one surface, procedural virtual geometry (`OceanGlobe`): the globe's
  `virtualGrid` tiles at sea level, displaced at every body-fixed lattice point by the waves (`Ocean.GlobePoint`), from
  the horizon to the camera. The amplitude of the waves a tile's cells cannot carry is in its LOD error
  (`PlanetVirtualBounds.SeaTileCore`), so the mesh refines where the waves need vertices. There is no camera patch, no
  switch distance and no second sea (the traced `DrawFarOcean` only stands in before the geography is ready).
- **Waves.** One body-fixed field (`Ocean.BodyWave`): the swell and chop cascades laid along the body's three axes,
  blended variance-preserving, the island's own domain at the +Y pole. The mesh, its pixels and everything that floats
  (`WaterHeight`, `SurfaceHeight`) read it. A band leaves the geometry once the pixel footprint outgrows it
  (`Ocean.MeshBands`); its slopes stay in the pixel normal, differentiated across the pixel's footprint.
- **Shore.** Buried, not cut: the sea is drawn wherever the ground is below the swash's reach, and the depth test draws
  the shoreline.
- **Light.** One model at every distance (`Ocean.ShadeSurface` through `GlobeColor`, shaded once per visible pixel),
  with the land's laws: the sun ends at each point's terminator (`smoothstep(-0.04, 0.02, elevation)`) and the night is
  each point's own (`Weather.NightAt`'s law), for the land too (`PlanetTerrain.ShadeSolidRelative`).

## Verification
The island keeps its rendering: at the island the tile is the identity, the tile
probes, grass, shore and placed lighting are the code it always ran. Captures: island spawn, inland, night, from the
air, and far land through the review fixture (`C:/w/mkfixture.sh`, a ReviewCamera eye anywhere on the body).
