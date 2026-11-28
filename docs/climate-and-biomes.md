# Climate, biomes, ground and the vegetation field

The shared data layer every land reads (docs/one-world.md): the planet's climate, its biomes, the ground
shares the terrain material draws, and the vegetation field FieldInstances plants. Moved here from the retired
planet-ground.md (2026-11-05), whose "rest of the planet" systems were deleted.

## Climate

**Climate** (`PlanetGeography.Climate`, baked with the height into the fine and coarse maps, so every path reads it:
collision, kernels, pixels, the pre-bake fallback). On Earth-like bodies (kind 0) each geography sample carries
`y = humidity` (0..1) and `w = sea-level temperature` (degrees C); the ground temperature is
`Biome.Temperature( field ) = w - LapseRate (0.28 C/m) x height`.
- Temperature: latitude about the body's spin axis (`PlanetBody.Axis`; `SpinAxis`, `Latitude`), polar cooling beyond
  58 degrees, continental swing (interiors hotter in the tropics, colder at high latitude) and warm ocean currents
  that keep mid-latitude seas and their islands mild. The island (latitude 42.5) comes out tropical by this, like
  any island at its latitude: no place is special.
- Humidity: noise moisture + the equatorial rain belt - the subtropical highs (desert belts near 24 degrees) + the
  storm track near 52 degrees - continental interiors - rain shadow (3 upwind probes of the mountain uplift against
  the prevailing wind: trades from the east, westerlies, polar easterlies; `Upwind`).
- Dunes: hot deserts get crescent-ish dunes (2.6 m, a whole number of crests around the axis, so seamless) added
  to the height in the bake: they are real terrain (VG tiles, collision).
- CPU mirror for tuning: `C:/w/vegE-out/climate.mjs` (biome map, per-latitude table, spot finder `find.mjs`).

**Biomes** (`Code/Biome.gs`): `Biome.Weights( field, slope, direction, radius )` / `WeightsSeeded( ..., seed )` /
`At( body, direction )` -> `BiomeWeights` over 15 biomes summing to 1: Ice, Tundra, Boreal, Temperate, Grassland,
Desert, Savanna, Tropical, Wetland, Alpine, Beach, Mediterranean, Badlands, Oasis, Volcanic. Whittaker bands in
(ground temperature, humidity) with soft edges, cubed so each reads clearly, dithered by one 45 m noise
(`Biome.Dither`) so borders wander; spot fields for oases, marshes and volcanic fields. `SnowCover( t, slope, lee )`,
`SnowFall( t )`.

**Ground** (`Code/Ground.gs`): the splat layer of biomes.md's placement model, ONE query for the terrain material and
every scatterer. `Ground.At( body, direction )` / `Ground.Mix( field, point, normal, radius, seed, pole, authoredLand )` ->
`GroundWeights`: layer shares summing to 1 (Sand, Grass, Rock, Soil, Snow, Tundra, Needles, Dune, Cracked, Steppe,
Laterite, Ash) + Wet, Sulphur, Path, Slope, Height, Temperature, Biomes. The material (`SolidMaterialGrad`) draws
exactly these shares (`TerrainBiomeMaterial.gs`: textures, grading, ripples). Placement rules:
`Ground.Plantable / Sandy / Barren / Marsh / Clear`. On authored land its growth (baked by the land tile) supplies
its roads and clearings as Path.
- **Stages write into it** (`Code/GroundStages.gs`, F owns the bodies): `GroundStages.Terraform( value, direction,
  radius, seed )` is applied in the geography bake after the climate (POI pads, road beds, riverbeds: reaches VG
  tiles and collision), `GroundStages.Paint( ground, point, radius, seed )` is applied last in `Ground.Mix` (use
  `Ground.PaintDirt / PaintGravel / PaintSand / PaintSnow / PaintClearSnow / PaintMud`; they keep the shares
  normalised and mark Path).

**Materials** (`textures/planet/biome-{cold,dry}-{albedo,normal}.png`, `tools/build-biome-materials.mjs`, CC0 Poly
Haven): cold = snow_02, snow_field_aerial, aerial_grass_rock (tundra), forrest_ground_03 (needles); dry =
sandy_gravel_02 (desert sand), mud_cracked_dry_03, withered_grass (steppe), red_laterite_soil_stones. Each scan is
graded onto its layer's target colour (the far average), so near and far agree. Wind ripples on dune sand, snow
drifts in the lee and scoured windward faces, patchy snow near the thaw line, sulphur in volcanic ash, wet ground in
wetlands and oases. Component textures: the engine's slot array is now 256 (was 128, full).

**Vegetation per biome** (`VegetationField`, announced to A): species are growth forms; the biome picks each plant's
mesh **family** and its `Variant` carries it (`Variant = (family + u) / Families( species )`, `FamilyOf`,
`FamilyShare`, `PickFamily`, `FamilyCrown / FamilyHeight / FamilyTint` for the far canopy). Palm slot: palm, flat-top,
dead, cactus, cypress. Broadleaf slot: broadleaf, pine, birch, swamp, snow pine. Bush: bush, bramble. Grass clump:
lush, wispy. Densities per biome in `DensityAtSite` (site.Biomes, site.Temperature; `VegetationField.SiteOf` builds a
site from a sample). Meshes (`tools/field-instances.mjs`): QT palms,
broadleaf, twisted tree (flat-top), wispy grass; Synty AM pines, ADV birch and snowy pine, SW swamp tree, AD dead tree,
cactus and bramble, EM cypress (`tools/synty-props.mjs --only-vegetation`). Cold meshes take `SnowDust`.

**Weather**: snow instead of rain where the ground under the camera is cold (slow drifting flakes in four depths),
frequent light snow under a grey sky in polar cold, ochre sand haze in deserts with wind (`Env.SnowAmount`,
`Env.DustAmount`; the climate under the camera is `PlanetGeography.EyeField`).

## The vegetation field (`Code/VegetationField.gs`)

A static G# class; every function is pure (no component state), so kernels, pixels and bounds hooks can call it.
Directions are body-fixed unit vectors from the body's centre (`normalize( canonical - body.Center )`); positions
are body-relative metres. An invalid `PlanetBody` means the scene body. Signatures below are stable.

- Species: `Palm 0, Broadleaf 1, Bush 2` (meshes, A), `Fern 3, GrassClump 4, Rock 5, Pebble 6, Flower 7` (ground cover, D).
- `VegetationSite Site( body, direction )`: one geography sample + normal (height, moisture, mountain, slope).
  `float DensityAtSite( site, species )`: plants per m² (pure; build the site yourself if you already have the biome).
  `float Density( body, direction, species )` = `DensityAtSite( Site( body, direction ), species )`.
- Planting tiles: `int PlantLevel( body, species )`, `int Candidates( species )` (= `Strata^2`),
  `uint TileAt( direction, level )`, `TileCode / TileLevel / TileX / TileY`, `float TileEdge( body, level )`.
  Tile codes are the virtual-grid terrain's (`level << 28 | y << 14 | x` over `PlanetGlobeTerrain.Direction( uv )`).
- `VegetationInstance Instance( body, tileCode, species, index )`: candidate `index` of a planting tile, deterministic.
  Fields: `Valid, SpeciesId, Direction, Position, Ground, Yaw, Scale (0.75..1.25), Rank (0..1), Variant (0..1), Seed,
  Moisture, Slope`. Kept with probability density x the stratum's true sphere area, so counts integrate `Density`.
- `VegetationCanopy CanopyAt( body, direction )` / `CanopyAtSite( site )`: expected `Cover` (0..1, crowns of species
  0..2), `TopHeight` (m above ground) and `Tint` (linear leaf albedo) of the same field.
- Per-species constants: `MaxDensity, TypicalHeight, CrownRadius, LeafTint( species, moisture )`.

FieldInstances plants and draws it on every land (placed-instances.md).

