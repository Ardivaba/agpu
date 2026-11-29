# assets (Synty audio showcase): handover

Owner: **assets** on the audio-town team (brief: `synty-audio-brief.md`). Converts the Synty pieces
`examples/audio-town` uses. Status 29 Nov: 248 models in (buildings, kits, props, nature, 11 characters with 29 named clips, Church_01_Clean); lighting pass v1 done, all textured; contact sheets looked at.

## Rebuild

```sh
editor-rs/tools/slot perl -e 'alarm 1200; exec @ARGV' node examples/audio-town/tools/build-assets.mjs [--only <regex>] [--force]
```

- Source: `~/Downloads/POLYGON_Apocalypse_Unity_2022_3_v1_19_4.unitypackage` (or `SYNTY_SOURCE_DIR`). It also carries
  the PolygonGeneric kit (`SM_Gen_*`, `SM_Bld_Base_*`, `SM_Generic_*`). Missing pack: the script says which one and
  where to buy it, and changes nothing.
- Path: the repository's own importers (`agpu-unitypackage` prefab importer + `agpu-importers-common`, through
  `editor-rs/target/debug/agpu-assets`) in a work project `examples/audio-town/.assets-work/` (ignored), then the script
  post-processes into `examples/audio-town/models/` (ignored). About 30 s for everything; cached after that.
- The model list is `MODELS` at the top of the script (level's list + workshop / tunnel / bunker extras). Add a
  prefab name there and rerun; names not in the package are reported.

## What models/ holds

- `<name>.glb`: the prefab with its child pieces where Unity puts them, LOD0 only, Unity materials (atlas, normal map,
  glass material). Images moved out to `models/textures/` (16 shared files for all 134 models: 14 MB in all).
- Materials renamed `<Unity material> <acoustic class>` (e.g. `PolygonApocalypse_01_A metal`, glass always `glass`), so
  the engine's material-name keyword rule (docs/audio.md) gives every triangle its acoustic material with no scene work.
  The class comes from the model name (`ACOUSTIC` table in the script); `models.json` lists it per model and per material.
- `<name>_Collision.glb`: the pack's own collision hull(s) for the prefab (the `*_Collision.fbx` its MeshColliders
  use), merged, positions only, material `collision <class>`. 11 models have one (Diner 804 tris vs 7628 visual,
  Motel 948 vs 23633, Church 672 vs 7071, House_03 240, AutoRepair 276, WaterTower 476...). Use them as acoustic /
  physics proxies: they keep doorways and rooms. Props have no hull: `models.json` `proxy` is their bounding box.
- `models.json`: `{ name: { file, min, max, tris, materials, acoustic, acousticParts, collision: {file, tris, min, max} | null, proxy: {min, max} } }`.
- Scene use: `"meshes": [{ "name": "SM_Bld_Diner_01", "gltf": "models/SM_Bld_Diner_01.glb" }]`, `"mesh"` on an entity.
- Pivots: the authored Unity prefab origin (kit pieces snap on Synty's grid). Axes: glTF +Y up, +X = the FBX's +X.

## Fixes made in the shared libraries (for the lead to review / commit)

1. `libraries/agpu-unitypackage/.../unity_package.py` `needed()`: Synty's collision FBX (`Models/Collision/*_Collision.fbx`)
   were treated as model dependencies of every building prefab, and their import fails ("the FBX holds no mesh"), so
   no building prefab imported. They are now left out of the closure (import them on their own with `--option lods=true`).
2. `libraries/agpu-importers-common/.../native/fbx_extract.c`: in `--local` mode (what prefab pieces use) ufbx now
   adjusts node origins to their pivots (`UFBX_PIVOT_HANDLING_ADJUST_TO_PIVOT`), as Unity bakes pivots into meshes.
   Without it Church_01 landed 127 m off its origin and House_03's glass 20 m away from the house. Pieces without
   pivots are unchanged (Diner, Motel, kit pieces: identical bounds). The helper rebuilt by `native/build.py`.

## What the pack has (inventory, 29 Nov)

POLYGON Apocalypse (2275 drawing prefabs) + PolygonGeneric (503). Enterable interiors checked from inside: **Diner_01**
(counter, checkered floor, ceiling lights), **Church_01** (nave, arched windows; NB a big hole in the roof and debris on
the floor), **House_03** (rooms, wood), **AutoRepair_01** (open bays, broken windows), **Motel_01** (rooms are closed
boxes behind baked doors, dark), Trailer_01/02 (interior collision ships), HighRise *_Interior_* variants. Modular:
62 bunker pieces (concrete / container / slab walls, curved walls, doors, floors, ceilings, stairs, ladders, hatches),
PolygonGeneric Base kit (walls, windows, doors, floors, ceilings, stairs, roofs), 43 junk / quarantine / wire walls,
roads (25), sidewalks (40), storm canal (24), motorway (27). Props: ~600 (furniture, bathroom, kitchen, workshop: anvil,
vice, drill, workbench; music: piano, gramophone, stereo speakers, radio). Nature: trees, dead trees, bushes,
grass blobs, rocks, cliffs, mountains, dirt slopes. Vehicles: 20 + 89 attachments. Characters: 31 + zombies.
Sci-Fi Frontier (FBX, ~/Downloads) is the frontier examples' sci-fi desert set: not used here.

Missing for the design, with the catalogued pack that has it (`native/tools/synty-assets`, not on this machine):
- Greenhouse: POLYGON Farm (`sm_bld_greenhouse_01`, `_large_01`). Until then: Base kit glass walls / windows.
- Jukebox for the diner: POLYGON Office (`sm_prop_jukebox_01`). Apocalypse's gramophone / radio / stereo work now.
- Church bell / organ: in no catalogued pack (none matched "bell", "organ", "harmonium"): a sound source without a model.
- Road tunnel: Apocalypse has the portal (`SM_Env_Tunnel_Entrance_01`, converted); the tube itself from bunker curved walls.

## Notes for placement

- House_01 (the room-2 suite shell): its three door openings are real gaps, open from the raised floor (y 0.50) to
  the lintel (y 2.74); the ceiling inside is at y 3.40.
- SM_Prop_Chair_Metal_01 has its pivot at the seat (its feet are at y -0.57).

- Look-pass substitutes: Car_01..03 -> SM_Prop_Car_Wrecked_*; Barrier_01 -> Road_Barrier_01; Billboard_01 ->
  Billboard_Sign_01; Bench_01 -> ParkBench_Broken_01 / Plank_Bench_01; no hand pump or trough in the pack (WaterTank_01 converted).
- Heavy scenery: Veh_Ute_01 19k tris, Veh_Camper_01 15.7k.

## Graphics (assets owns it since 29 Nov; agreed with level)

- Mine: the `environment` block in `tools/make-scene.mjs`, any image pass, the light colours / intensities / ranges of
  `light(...)` in `tools/town.mjs` (level keeps positions and which lights exist), `Code/Look.gs`.
- Engine facts (read 29 Nov): sun + one shadow map, punctual lights without shadows (s&box falloff), a FLAT ambient
  colour (same in a cellar as in the meadow: the flat look), hemisphere sky only in reflections, fog with height
  falloff, ACES / AgX, auto exposure (`darkAdapt`), bloom, equirect skybox. No GI; ray queries do not exist on this
  Mac (MoltenVK), so `Scene.Trace` GI is out here.
- `Code/Look.gs`: a screen pass after lighting (thin G-buffer) adding the indirect light the engine lacks: sky from
  above + warm ground bounce from below, a dim warm fill inside the indoor places of `Places.gs` (soft box edges at
  doorways), all under screen-space AO (8 samples), plus a little AO on the direct light. Engine ambient set ~0.
- Converter: lamps and signs glow (`GLOW` in build-assets.mjs): signs with their own colour, lamps with the
  near-white texels of the atlas (the pack's own emissive map lights only one LED sign).
- ENGINE BUG FIXED 29 Nov: `COMP_BINDING_FRAME` (src/components/comp.h) and the acoustics module's info buffer both
  used binding 29: in projects with acoustics every GPU# render program read the acoustics buffer as its frame
  (camera, projection, viewport 0: px.Uv, Scene.Resolution, WorldToScreen all dead). Frame moved to 35. Found with
  `SGPU_DUMP_SOURCES=<dir>` (the composed GLSL of each program).
- Characters: `CHARACTERS` + `CLIPS` in build-assets.mjs; clips from ~/Downloads/ANIMATION_Idles / Emotes zips (Polygon
  Masc / Femn by character), named by file order after the character's own take (the takes' own names are messy).
  The kneel clip keeps the hips up: kneelers sit ~0.6 m high (level lowers the entity).
- `VARIANTS`: models made by dropping connected pieces by bounds (SM_Bld_Church_01_Clean: no pews / rubble / beams).
- Review shots: scratchpad looks.mjs (copies the scene, sets a camera, 90 frames at 1080p, --tools).
- GPU# needs `sgpu-player --tools .toolchain` to compile a changed `.gs`; without it the old cache runs.
- Fixed in the importer: Synty's shader-graph emission colour (_Emission_Color) wins over Unity's stale _EmissionColor.

## Next

- Convert whatever level adds; per-triangle acoustic split inside buildings (atlas regions -> classes) if the
  acoustics team wants the visual meshes as acoustic geometry instead of the hulls.
