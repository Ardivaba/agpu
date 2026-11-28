# agpu-unitypackage

A `.unitypackage` as an asset source: mount the file, browse it with Unity's own folder tree and preview pictures,
import single items. Dependencies are exact, because Unity assets name each other by GUID: importing a prefab brings
its model, its materials and their textures, and nothing else leaves the package. Plus two importers for Unity's own
formats: materials and prefabs. One Python plugin, `Editor/python/unitypackage`
(contract: `editor-rs/CONTRACT.md`, "Asset sources and importers (v0.1)"). Uses `agpu-importers-common` for all model
work, over the bus.

```json
agpu.json of a project:
{ "libraries": { "agpu-unitypackage": "path:../../libraries/agpu-unitypackage" },
  "sources":   [ { "id": "city", "kind": "unitypackage", "location": "~/Downloads/CityPack.unitypackage" } ] }
```

## The source (`kind: unitypackage`, service `source-unitypackage`)

A .unitypackage is a gzip tar of folders named by GUID, each holding `pathname`, `asset`, `asset.meta` and often
`preview.png`. A gzip tar cannot be read at random, so:

- **open** reads the package front to back once and keeps an index in the mount's cache folder (paths, sizes,
  importer settings, the GUIDs every text asset names; previews are unpacked on the way). Later opens load the index.
- **list**: the package's own folders (`Assets/...`); `query` matches file names at any depth; `types`; paging.
- **Item id** = the asset's GUID. **Types** from the extension; Unity's formats are `unity.mat` (material),
  `unity.prefab` (model when it draws something, else other), `unity.unity` (scene), `unity.anim`, `unity.asset`...
- **describe**: `dependsOn` = everything the item needs, through other items too (prefab -> model + materials ->
  textures), limited to what an import uses (models, textures, materials, prefabs: not shader graphs, scripts,
  collider meshes). Metadata rows: Unity path, GUID, importer, rig type, what it uses.
- **thumbnail**: the `preview.png` Unity put into the package for that asset (most have one).
- **fetch**: one pass that writes only the asked assets (`<guid>/<file>` as `main`, `<guid>/<file>.meta` as `sidecar`,
  format `unity.meta`) and stops at the last one; unpacked assets stay in the cache for the next fetch.
- **Licence**: a .unitypackage carries none. The source answers `unknown, redistributable: false` with a note about the
  Unity Asset Store EULA, so the editor proposes to keep imported files out of git; set the mount's `license`.
- open and fetch of a big package answer `{pending, job}` and are polled (`poll` / `cancel`).

## The importers (service `import-unity`)

**`material`** (`unity.mat`) -> `<name>.material.json`, one scene material entry. Read: Built-in Standard, URP Lit /
Simple Lit, HDRP Lit, and the property names asset packs give custom shader graphs (`_Albedo_Map`, `_Normal_Map`,
`_Emission_Map`, `_Enable_Emission`, `_Alpha_Clip_Threshold`...).

| Unity | engine |
|---|---|
| `_BaseColor` / `_Color` (sRGB) | `color` (linear) + alpha |
| `_BaseMap` / `_MainTex` / `_Albedo_Map`... | `texture` (the imported dependency's project path) |
| `_Smoothness` / `_Glossiness` | `roughness` = 1 - smoothness |
| `_Metallic` | `metallic` |
| `_EmissionColor` when emission is on (the shader's own switch, else the `_EMISSION` keyword) | `emissive`, `emissiveIntensity` |
| cutout (`_Mode` 1, `_AlphaClip`, `_ALPHATEST_ON`, queue 2450) / transparent (`_Mode` 2-3, `_Surface` 1, queue 3000) | `alphaTest` / `translucent` |
| `_Cull` 0, double-sided | `twoSided` |

Dropped, and named in the import's warnings: tiling and offset, normal strength, occlusion / height / detail /
specular maps, the metallic-smoothness map (Unity packs it in R and A), every other texture property, and the custom
shader itself. A scene material has a base colour texture only: the **normal and emission maps are kept when the
material is used by a prefab import**, which embeds them in the model.

**`prefab`** (`unity.prefab`) -> one `<name>.glb`. `unity_prefab.py` reads the prefab's objects and transforms, its
MeshFilter + MeshRenderer pairs and SkinnedMeshRenderers, LOD groups (first level only), instances of model files and
of other prefabs with their position and material overrides; inactive objects and disabled renderers are left out. A
mesh reference (`fileID` + GUID) becomes a mesh node of the FBX through the model's `.meta`
(`fileIDToRecycleName` / `internalIDToNameTable`), else by the object's name. Unity is left-handed: placements are
mirrored (`S * M * S`, `S = diag(-1, 1, 1)`).
- A static prefab: `import-common.assemble` bakes every piece where the prefab puts it, with the Unity materials.
- A prefab with skinned renderers (a character): the FBX importer of `agpu-importers-common` with the skeleton, the
  chosen bodies (a pack's `Characters.fbx` holds dozens: the prefab says which), the Unity materials, and the
  prefab's **rigid parts on bones** (a helmet under `Head`, armour under `Shoulder_R`): each static piece below a
  bone rides that bone (`attachments`); the importer's options go through (`clips`, `parts`, `foldBones`, `clipRename`...: see that library's README).

Not converted (named in the warnings): scripts, colliders, lights, particle systems, animators, Unity's built-in
meshes, meshes stored as Unity `.asset` files (Sidekick's ready characters: use their part FBX files with the
model importer's `parts` option), Humanoid muscle clips (not convertible without Unity's retargeter: probe and
import say so; convert the takes of the FBX files instead, which the model importer does, retargeting across rigs).
Terrain, scenes.

**Clips** (importer `anim`, format `unity.anim`; `unity_anim.py`): a generic `.anim` (transform curves by path:
rotation quaternions, Euler degrees in Unity's Z-X-Y order, positions, scales, and the same as float curves) becomes
`<name>.clips.glb` through `import-common.rig`: sampled at 30 Hz with Unity's Hermite tangents (stepped keys held),
mirrored into the engine's axes (position x negated, rotation (x, -y, -z, w)). Its bones are named by path, so the
`clips` option of a character's import binds it by path. Tested on a hand-made clip on the worm fixture (unit tests,
including the binding through the common importers); the developer's Apocalypse and Sidekick packages hold no
`.anim` file, so no real clip was converted.

## Limits

- Text-serialised assets only (`%YAML`): a package exported from a project with binary serialisation lists and
  fetches fine, but its materials and prefabs cannot be read (probe says so).
- A model file imported by itself (not through a prefab) knows nothing of Unity's materials: FBX files name their
  textures by file name, which the model importer looks for among the item's dependencies; the `.meta`'s material
  remaps are listed as dependencies but only a prefab applies materials. Import the prefab.
- No thumbnail for an asset without Unity's `preview.png`.
- The index is rebuilt when the package file changes (size or modification time); each item's `revision` is its
  size and time inside the package, so a re-exported package marks only the assets that changed.

## Why Python

A .unitypackage is `tarfile` + `gzip`, both in the standard library and both streaming; Unity's YAML needs a real YAML
parser, and PyYAML (PyPI, pinned in `requirements.lock`, with libyaml when available) reads it once the document
headers (`--- !u!21 &2100000`) are cut off, which `unity_yaml.py` does. The model work lives in
`agpu-importers-common` (also Python) and is called over the bus, so this plugin stays small: 5 files.

## Build, test

Through the team's build lock (`lockf -k editor-rs/.build.lock <command>`), from this folder:

```sh
python3 ../../editor-rs/hosts/python/deps.py sync Editor/python       # once: Editor/python/.venv from requirements.lock
Editor/python/.venv/bin/python tests/test_unitypackage.py             # 16 tests, plain functions
python3 tests/pipeline.py [--shot out.png]                            # registry + bus + both libraries, 11 checks
python3 tests/make_fixture.py                                         # rebuilds fixture/demo.unitypackage
../../editor-rs/target/debug/agpu-assets conformance Editor/python/unitypackage
```

`fixture/demo.unitypackage` (20 KB, built by `tests/make_fixture.py` from content made in this repository: three
textures, an FBX cube and the rigged worm of agpu-importers-common's fixture, three materials for three shaders, a
static prefab of two crates plus things that must not appear, a skinned prefab, a sound, previews).

## Verified (28 Nov 2026, macOS, Apple M1 Pro)

- `tests/test_unitypackage.py`: 16 pass (source: counts, folders, search, paging, dependencies through GUIDs, previews,
  fetch extracts only what is asked; materials of three shaders and Unity's old property layout; prefab plans with
  the mirrored transform math; a prefab instance of a model with overrides).
- `tests/pipeline.py`: 11 pass: through `agpu-assets` and the bus, two prefabs and their 8 dependencies imported,
  the .glb files checked (materials, embedded base / normal / emission maps, placement, skin, clips) and rendered by
  the engine without a mesh error.
- `agpu-assets conformance`: 29 passed, 0 failed, 1 skipped (the prefab importer needs an item's dependencies, which
  a single-file conformance run cannot give; `tests/pipeline.py` covers it).
- Real packages on the developer's machine, read in place, nothing copied into the repository (the test
  `RealPackages` repeats the first part wherever a `~/Downloads/*.unitypackage` exists and skips otherwise):
  - POLYGON Apocalypse (Unity 2022.3, 251 MB): 6455 items (4741 model = 2466 FBX + 2275 drawing prefabs, 178
    material, 162 texture, 22 shader, 9 text, 6 scene, 1337 other of which 1290 collider meshes); first open 3.5 to
    4.1 s (one pass, peak 310 MB resident), later opens 0.6 s; 6362 items have a preview; 199 of the first 200
    drawing prefabs reach a texture through GUIDs. Import of three prefabs with their closure (17 items) 4.0 s.
    Rendered in the engine with their textures: a pan, a vehicle bumper, and the character
    `SM_Chr_Soldier_Male_01` (the right body of the 31 in `Characters.fbx`, 50 joints, 1.79 m, feet on the ground;
    2932 triangles + 842 of its five attachments: helmet, goggles, shoulder and thigh armour, magazines, each on
    its bone; the custom shader's `_Albedo_Map` and `_Normal_Map` found), idling, running and jumping with clips
    of the ANIMATION_Base_Locomotion pack given as `--option clips=...` (retargeted: the rigs differ).
  - SIDEKICK SciFi Soldiers (Unity 2021.3, 60 MB): 494 items, open 1.2 s.
