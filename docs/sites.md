# Sites: landmarks, monuments and points of interest

Status: design, 2026-11-05. Part of biomes.md (layer 1–2, stage 1 of the placement model). Owner: workstream F.
The bar: Rust's monuments: places you see from far away, want to reach, recognise, and remember.

## What makes a site good

1. **A silhouette readable from a kilometre.** Every major site has one tall or unusual element (a pyramid, a lookout
   tower, a rock arch, a crashed hull, a temple on a ridge) that reads against the sky or the horizon. Players
   navigate by them.
2. **An approach.** A path, road, river or ridge leads to it. The first view is framed: the site appears from the
   path's crest, not from inside a forest at 10 m.
3. **A story told by objects.** An abandoned camp: a cold campfire, a half-collapsed tent, a dropped backpack, a
   canoe pulled up on the shore. A desert survey: a sun-bleached sign, a solar panel, tracks of tumbleweed against
   the mast. Arrangement is deliberate and asymmetric, never grid-like, never "props spread evenly".
4. **Layered detail.** Large forms (structures, rocks) → medium (furniture, carts, crates) → small (pots, scrolls,
   bones, coins). Each layer is about three times denser than the one above, clustered at activity points (hearth,
   doorway, dock, altar).
5. **Grounded in its land.** Terraformed onto level, trodden ground with a blended skirt. It weathers by biome (sand
   drifts against desert walls, ivy on temperate ruins, snow on alpine roofs, moss in the boreal) and by age (a
   fresh camp vs. a millennium-old temple: broken pillars, collapsed roofs, half-buried stairs).
6. **Alive at night.** Inhabited-feeling sites burn braziers, lanterns or campfires that light their surroundings
   through the shared lamp path. Ruins stay dark. Either way the site reads differently at night than by day.
7. **Somewhere to land.** A flat, clear landing pad (≥ 20 m, slope < 4°) within 30–60 m, on the approach side, so
   arriving by ship frames the site.
8. **A reason to visit.** Every site is discoverable (a HUD marker with a generated name once seen). Major sites can
   host gameplay hooks later (interactables, collectibles, lore objects). The data model reserves slots for them.

## Tiers

| Tier | Examples | Footprint | Spacing | Frequency (land) |
|---|---|---|---|---|
| **Major landmark** | pyramid complex, hilltop temple, amphitheatre, crashed ship, ice cave mouth | 120–400 m | ≥ 6 km apart, one per region | ~1 per 40–80 km² |
| **Site** | village, lake camp, survey station, oasis, villa ruin, lookout tower, research outpost | 40–120 m | ≥ 1.5 km | ~1 per 4–8 km² |
| **Minor POI** | campfire glade, bone field, broken cart, lone shrine, fishing spot, fossil dig | 10–40 m | ≥ 400 m | ~1 per 0.5–1 km² |
| **Natural landmark** | rock arch, mesa, spire, crater lake, waterfall cliff, giant tree | terrain-scale | ≥ 3 km | ~1 per 20–40 km² |

**Uniqueness:** the same template never appears twice within its tier's spacing × 2, and variants rotate.

## Generation (GPU-first, deterministic)

- **Site cells per tier:** a hashed grid over the body's octahedral map. Each cell proposes one candidate at a jittered
  point (Poisson-disc by rejection against neighbouring cells' accepted sites, higher tiers first).
- **Suitability:** each template declares requirements, scored from the layers. The fields are:
  - biome weights;
  - ground (`Ground.At`);
  - topology (coast, river or lake edge, ridge, valley);
  - flatness over its footprint (max height deviation after allowed terraforming);
  - slope at the landing pad;
  - altitude band;
  - distance to water and to coast.
- **Selection:** a cell accepts its best-scoring template above a threshold (the seed picks among ties), or nothing.
  So sites appear where they make sense, not on a grid.
- **Orientation:** the site faces its approach (downhill, toward water, toward the nearest path). It is never randomly
  rotated against the terrain.
- **Variants:** the seed picks sub-kits (which tent, which statue), damage and age state, and decoration intensity.
- **Order:** sites are stage 1 of the placement model. They terraform first: height flatten with a smooth skirt;
  ground paint (trodden dirt, flagstone, cleared snow, sand drift); topology (`site`, `clearing`, `landing pad`,
  `no-decor` cores). Then stage 2 routes paths and roads between sites and to the nearest coast or river.

## Authoring: templates as data, authored in the editor

- **One template per site:** a JSON document committed under `examples/island-gs/sites/`. It holds:
  - **parts:** asset id, local transform, jitter ranges, required ground/topology, "optional" and "variant group"
    tags, weathering hooks;
  - **footprint:** core radius (no-decor), clearing radius, flatten radius and skirt width, max terraform height;
  - **paint recipe:** a ground-type map relative to the footprint (a path to the door, a trodden circle at the hearth);
  - **anchors:** landing pad, entrances (where paths attach), light sources (lamp params), ambient sound emitters,
    gameplay slots;
  - **requirements and weights** for suitability; **name grammar** for the discovery HUD
    (e.g. "{Adjective} {Feature} of {Name}").
- **Authoring flow:** a template is laid out as a scene in the A&GPU editor (the s&box editor with the A&GPU addon, which stayed in the fork this engine came from) and exported
  to JSON by a tool, so composition is designed by eye and instanced by the GPU. Converted Synty/Quaternius assets
  are referenced by id (synty-props.mjs, field-instances.mjs; converted data is committed).
- **Rendering:** parts render as ordinary props through the shared paths (Prop shading, GI, shadows, wetness, snow
  and sand weathering terms), exactly like the island's pier and boat. The island's authored set pieces become
  templates too. There is no special site renderer.

## Catalogue per biome (from the packs; see biomes.md for pack abbreviations)

**Desert**
- Major: **Pyramid complex**: EG Pyramid ×1–3, Sphinx, Obelisks, Temple, stone road (Road_Stone) from a river dock;
  half-buried, sand drifts against the faces; braziers at the temple door.
- Site: **Oasis village**: EG Tree_Palm ring, Papyrus/Reeds/Lotus pads around the pool (AD Pool_Water as the
  water body, our water shading), EG Tents, Baskets, Pots, Crop_Wheat/Lettuce patches, Rugs, a Dock; lamps at night.
- Site: **Desert temple ruin**: EG Pillars (broken), Walls, Archway, Stairs, Statues, Plinths, sand drift, Ivy (dry).
- Site: **Survey station**: AD Survey, Solar, Satellite, Tent, Sign, Marker, Hose/Pipe run to a sulphur pool,
  Tumbleweed caught against the mast, AD DirtRoad leading in.
- Minor: **Bone field**: AD Bones around a Tree_Dead, vultures circling. **Crater**: AD Crater with a Marker.
- Natural: AD Rock_Arch, mesas (Rock_Cliff stacks), Rocks_Spikes_Large fields.

**Temperate / Mediterranean**
- Major: **Hilltop temple**: EM Temple base, Pillars, Statues, Stairs up the slope, Ivy_Pillar, olive/cypress trees
  (EM Tree_Thin/Tree_Large) around; ruined (fallen pillars, roofless).
- Major: **Amphitheatre**: EM Amphitheatre set into a hillside (needs a slope: one of the rare sites that wants slope).
- Site: **Village**: ADV Bld_Village houses around a square, Stalls, Carts, Washingline, Fence, Barrels/Sacks, a road
  to the next site; lit windows and lanterns at night.
- Site: **Villa ruin**: EM walls, mosaic floor (Floor), Fountain, Garden_Plants, Trellis, Ivy_Draped.
- Site: **Farmstead**: EM Crop_Rows, Straw_Field, Fence_Wood + Gate, Cart, a small house.
- Minor: **Shrine**: EM Statue on a Plinth with Brazier at a crossroads. **Campfire glade**: ADV CampFire, logs, Pot.

**Boreal / alpine**
- Site: **Lake camp**: AM Cabin, Jetty into a lake (needs a lake edge), Canoe + Oar, Fishing_Hole, Tent, Campfire,
  Backpack, Thermos, Bench, Chair, Sleeping bag; smoke and firelight at night.
- Site: **Lookout tower**: AM Lookout on a ridge (the silhouette), a path switchbacking up.
- Site: **Mountain hut**: AM Cabin with snow (weathering), Wood pile, Bench, at a pass.
- Major: **Ice cave**: AM Ice_Sheet walls + Stalactite ceiling in a cliff face, a frozen pool, aurora above at night.
- Minor: **Fossil dig**: AM Fossil, tools, Tent. **Fishing spot**: Rock_River stones, a canoe.

**Arctic / tundra**
- Site: **Research outpost**: SF outpost kit pieces (snow-dusted), antenna as silhouette, lit windows, a drifted path.
- Major (rare, any biome): **Crashed ship**: SF Space hull pieces in a gouged trench (terraform: a furrow and
  ejecta), debris field.

**Tropical / coast** (the island's biome)
- Site: **Pirate cove**: PI wreck on the beach, camp, chests, ropes, lanterns.
- Site: **Landing**: the island's pier, boat and crates become this template.
- Minor: **Driftwood beach camp**, **lagoon shrine**.

**Wetland**
- Site: **Stilt village**: wood huts on posts over water (PI/ADV wood kit), ADV Bridge walkways, Swamp_Log.
- Minor: **Sunken ruin**: EG/EM pillar pieces half-submerged among mangroves.

**Volcanic** (also Io)
- Site: **Geothermal rig**: AD Hose/Pipe, Survey, SF pieces at a Sulphur_Pool; Lava_River overlook.

## Integration
- **Discovery:** WorldNavigationHud marks a site once it enters view, with its generated name. The ship's
  "autopilot to target" can target it.
- **Lights:** the shared lamp path (IslandLamp generalized) for braziers, lanterns, fires and windows.
- **Audio:** ambience emitters per template (fire crackle, wind on the tower, water lapping at the jetty).
- **Performance:** sites are budgeted by tier. Parts are VG meshes, so distant sites cost their silhouettes only;
  small parts drop beyond 150 m.

## Acceptance
- From any high point, a landmark is visible.
- Flying a straight line across a continent passes a site every few minutes, and each is recognisably different.
- On foot, every site looks composed: terraformed, weathered, lit at night, with a landing pad and an approach.
- Nothing intersects anything: no trees through roofs, no grass on flagstones, no props floating or buried by
  accident.

## Built (F, first pass)

**Template format** (`examples/island-gs/sites/<id>.json`; the JSON is the source):
- `id`, `name`, `tier` (`major` | `natural` | `site` | `minor` | `formation`), `biomes` (E's biome names), `story`.
- `requirements`: `height` [min, max] above sea, `slope` (max, 1 - cos), `shore` (water within 34 m ahead, dry land
  behind), `ridge` (stands 3 m proud of a 55 m ring), `wantsSlope`, `weight` (selection score).
- `footprint`: `clearing` (vegetation and decor cleared), `core` (no-decor), `flatten` (levelled radius; 0 = none),
  `skirt` (blend width), `maxTerraform` (the most the flatten ring may move the ground; else the site is rejected).
- `anchors`: `landing` [x, z] or `"auto"` (the flattest of three spots on the approach side), `entrances`, `lights`
  [{at [x,y,z], color, range}] (the shared lamp path, next step).
- `paint`: strokes in the site frame: `{type: trodden | path | flagstone | sand | snow, at [x,z], radius}` or
  `{type, from, to, width}`.
- `names`: `feature` words for the discovery grammar ("{Adjective} {Feature} of {Name}").
- `parts`: `{asset, at [x, y, z], yaw, scale, optional (keep probability), group (variant group: one survives per
  site), seat (ground | sea | flat), tilt, jitter {at, yaw, scale}, range}`. Local frame: x right, z forward = the
  approach (downhill, towards the water on a shore), y above the seat.

**Authoring:** lay a site out in the A&GPU editor under a GameObject named `Site: ...` (children with ModelRenderers of
converted assets; `Landing`, `Entrance*`, `Light*` children become anchors) and run
`node tools/site-export.mjs <scene> --out sites/<id>.json`; it keeps every other field of the template, so a site
can be re-laid out and re-exported any time. scene.json layouts export the same way (`--ids`, `--origin`,
`--forward`): `sites/island_landing.json` is the island's Tidewatch landing, exported from scene.json.
Then `node tools/composition.mjs` regenerates `Code/BiomeKits.gs` and the `compose_*` entities, and
`node tools/bake-sites.mjs --player <sgpu-player.exe>` places the sites: it runs the offline site judgement
(`tools/site-bake`: SiteJudge, SiteBake) once, headless, on the game's own planet code, and writes `sites/placed.bin`
(every site, its roads, and every part, sorted by mesh). The game reads that file (`PlacedSites`): nothing about a
site is decided at runtime. Its parts are seated on the ground once when the land loads, as a Prop plants itself, and
drawn by their mesh's `compose_*` Prop entity like the island's set pieces (docs/one-world.md).

**Catalogue:** 40 templates: majors (pyramid complex, hilltop temple), sites (lake camp, survey station, village,
oasis, fishing shack, research outpost, the garrison compound, lookout tower, villa ruin, pirate cove, the island landing), minors (campfire
glade, bone field, broken cart, fossil dig, ritual ground), naturals (desert arch, mesa, spire field, ice arch,
glacier, peak, sea stack, stone circle, giant mangroves, lava field) and 12 formations (outcrops per biome, fallen
log, dead pine, cactus stand, dead tree, swamp deadwood, cypress pair, snow deadwood).

**The garrison compound** (`sites/outpost_compound.json`; the SciFi Outpost map kit converted as `sfo_*`) is the first
site designed as a level rather than a scatter: an octagonal perimeter of 20 m plated walls and 33.7 m diagonal walls on
corner towers (the octagon's apothem is 33.8 m, so the pieces meet exactly), a 6 m gate of two half walls between
bastions with a searchlight, a chicane of barricades on the approach under low floodlights, a container yard with a
loading plate and a searchlight on the top box, fuel tanks and a holding cage at the back, a canopy over the vehicle
bay with a trailer parked beside it, three smokestacks and a floodlight mast for the silhouette, four lamps at night,
a trodden pad and a path to the landing. Pack meshes whose atlases are not in the owned packs (the chain fences, the
map's rocks and glowing undergrowth) were left out; the site uses the biome rocks. Review it with
`node C:/w/findsite.cjs sites/placed.bin <kit>` (the kit index is the template's position in the sorted sites folder)
and a chart review camera at the eye it prints.

**Discovery:** `SiteDiscovery` names every catalogued site from its seed, marks it once seen (distance shown while on
screen) and shows a "DISCOVERED" card. The first `PlacedSites.CatalogueCount` sites of the file are every major /
natural / site / minor on the body, for the HUD and, next, the autopilot's targets.
