# agpu-unreal

**Unreal Engine 5 projects as an asset source.** A folder, a `.uproject` or a `.zip` of an UNCOOKED Unreal editor
project (what Fab / Marketplace packs are delivered as) is browsed in place, and its skeletal meshes, static meshes,
textures, material instances and animations are imported into engine-native files. C# plugin on
[CUE4Parse](https://github.com/FabianFG/CUE4Parse) (Apache-2.0), plus readers of our own for what CUE4Parse leaves
opaque in uncooked packages. Verified on the developer's `POLYGON_Apocalypse_Unreal_5_3_v1_21_1.zip` (UE 5.3, 4774
packages); numbers below. No Unreal asset is in this repository.

| | |
|---|---|
| plugin | `Editor/dotnet/unreal` (`plugin.json`, `Unreal.cs` services, `Project.cs` source, `Convert.cs` importers, `Payloads.cs` package trailer + Oodle, `MeshDescription.cs` static mesh reader) |
| source kind | `unreal`: locations folder, `.zip`, `.uproject`; options `engine` (default from the .uproject, else 5.3), `aes` and `oodle` (cooked containers, untested) |
| importers | `skeletal-mesh`, `static-mesh`, `texture` (3), `material`, `animation`, `blueprint` (version 2 unless noted); option `oodle` on every importer |
| uses | `import-common` (agpu-importers-common): one glTF writer, clip merging, retargeting, attachments for every route |
| packages | CUE4Parse 1.2.2.202611 and what it brings (pinned in `packages.lock.json`), among them OodleSharp (MIT) |

## What works, on the real pack

| class | packages | imported as | verified |
|---|---|---|---|
| every package | 4774 | listed with class, type, size, revision; 0 unreadable; index built once in 64 s, then about 0.8 s per call | `source add`, `browse`, `describe` |
| thumbnails | 4768 | the editor's own preview from the package header: PNG for textures, JPEG for meshes and materials (record: width, height < 0 = JPEG, size, bytes) | `source thumbnail` |
| SkeletalMesh | 215 | skinned `.glb`: the editor LOD model (positions, normals, UV 0, the 4 strongest of up to 5 influences, sections per material slot), reference skeleton; material slot's instance -> embedded base colour texture | soldier: 2932 triangles, 50 joints, 1.793 m, textured; rendered |
| StaticMesh | 3568 | `.glb` from the editor's MeshDescription (LOD 0, UV channel 0, polygon groups -> material slots -> instances -> textures) | sweep: **3568 of 3568 parse**, 2.2 M triangles, 3.7 s for all; 3 imported and rendered |
| Texture2D | 207 | `<name>.png` (the source art as imported into Unreal; raw BGRA8 / G8 / RGBA16 / G16 sources are encoded as PNG, a JPEG source stays `.jpg`; a source PNG stored without compression, as Synty's 4096 x 4096 Generic atlases are (67 MB each), is deflated again: same pixels, 250 KB) | sweep: **207 of 207 decode** (191 Oodle Kraken, 16 stored), all PNG sources; T_PolygonApocalypse_01_A 4096 x 4096 in 19 ms |
| MaterialInstanceConstant | 158 | `<name>.material.json` (`texture`, `normalTexture`, `ormTexture`, `emissiveTexture` + `emissive` tint, `roughness`, `metallic`), from the instance's parameters on top of the **parent material's parameter defaults** (the parent Material comes along as a sidecar); a mesh import embeds the same maps | MI_Generic_01_A: base + normal + emissive (tint yellow); MI_PolygonApocalypse_Chr_01_A: base (parent default) + emissive; MI_Female_Body: normal |
| Blueprint (character) | 118 Blueprints | `<Blueprint>.glb`: the SkeletalMeshComponent's mesh with every StaticMeshComponent of the construction script that hangs on it (socket or bone) as rigid parts on that bone, placed bone x socket x component at the bind pose (negative socket scale turns the triangles over) | BP_Chr_Soldier_Male_01: body + glasses + helmet on `SOC_head`, 3166 triangles, runs with the helmet on; rendered |
| AnimSequence | 14 | `<name>.clips.glb` for a character's `clips` option | ThirdPersonRun on the soldier, rendered at 4 times: a correct run cycle |
| Material, MaterialFunction, World, Blueprint, PhysicsAsset, Skeleton, Niagara | 600 | listed; not importable (graphs, levels and logic have no engine counterpart). A Skeleton comes along as a sidecar of meshes and animations | |

Through `agpu-assets`, each import (fetch from the zip, convert, write, lock) takes about 1 s.

## How the uncooked data is read (layouts read off the developer's packages, not taken from Epic's sources)

- **Package trailer (UE 5.2+).** Editor bulk payloads (texture source art, mesh descriptions) are not in the
  export data but in a trailer at the end of the `.uasset`: header tag `0xD1C43B2E80A5F697`, version, header length,
  payload bytes, count, then per payload a 20-byte IoHash, offset, compressed size, raw size, flags. CUE4Parse reports
  `StoredInPackageTrailer` and leaves the payload empty; `Payloads.cs` reads it.
- **FCompressedBuffer.** Each payload: 64-byte big-endian header (magic `0xB7756362`, CRC, method 0 none / 3 Oodle /
  4 LZ4, compressor, level, block size exponent, block count, raw size, compressed size, hash), block sizes, blocks
  (a block that did not shrink is stored).
- **Oodle without the proprietary library.** Oodle blocks are decoded by **OodleSharp** (MIT, NuGet, a managed
  Kraken / Mermaid / Selkie / Leviathan / Hydra decoder; it already comes with CUE4Parse). Nothing proprietary is
  shipped or downloaded (`OodleHelper.DownloadOodleDll` is never called). The importer option `oodle` may name the
  Oodle library of the user's own Unreal install instead (macOS: `Engine/Binaries/ThirdParty/Oodle/...
  /liboo2coremac64.*.dylib`; Windows: `oo2core_*_win64.dll`); it is then used for every Oodle block. That path is
  wired but untested (no Unreal install on the development machine). If the open decoder fails on a block, the item
  answers `unavailable` with "needs Oodle: ... set the importer option `oodle`", and a mesh that needs that texture is
  imported untextured with a warning.
- **MeshDescription** (`MeshDescription.cs`): int32 container count; per container an FString name (`Vertices`,
  `VertexInstances`, `UVs`, `Edges`, `Triangles`, `Polygons`, `PolygonGroups`) and a channel count; per channel the
  sparse array's bit array, 0, element count, attribute count; per attribute FString name, type (0 Vector4f,
  1 Vector3f, 2 Vector2f, 3 float, 4 int32 / element id, 5 bool, 6 FName), extent, elements, index channels, per
  index channel extent, stride, value count, values (FName: one FString each), then the default value (bool: 4 bytes,
  FName: an FString) and int32 flags. The whole payload parses to its last byte on every mesh of the pack.
- **Animations.** An uncooked UE 5 sequence keeps its keys in the `AnimationSequencerDataModel`'s movie scene: a
  `MovieSceneControlRigParameterSection` with one transform control per bone (`<bone>_CONTROL`), nine float channels
  (translation cm, rotation Euler degrees, scale), keyed every frame at the tick resolution. CUE4Parse parses the
  channels. FK control rig in Direct mode: the values are the bone's local transform. Rotation order: roll about X,
  then pitch about Y, then yaw about Z, roll and pitch turning against the right-hand rule. That was established from
  the data (the best of all 48 axis orders and signs against the Mannequin's reference pose) and matches FRotator's
  public behaviour; the render confirms it.
- **Clips play as Unreal plays them.** Unreal applies an animation's local rotations unchanged to every mesh of its
  Skeleton asset. So the skeletal mesh and the clip both give the Skeleton's reference pose as their neutral pose,
  and the common retargeter copies rotations as they are. Bones whose translation retargeting mode is `Skeleton` (66
  of 68 in the Mannequin run) keep the mesh's own bone length. Without this, the Synty T-pose body ran with its arms
  up (the Mannequin's reference is an A-pose).
- Axes: Unreal is left-handed, +Z up, centimetres; the engine is right-handed, +Y up, metres: `(x, y, z) -> (x, z, y)
  / 100`, triangles turned over, quaternions `(x, y, z, w) -> (-x, -z, -y, w)`.

## Unity route vs Unreal route (same Synty pack, same items; developer's machine, 28 Nov)

| | Unity route (`agpu-unitypackage`, v1.19.4) | Unreal route (`agpu-unreal`, v1.21.1) |
|---|---|---|
| listed | 6455 items | 4774 items |
| soldier | prefab with its attachments (helmet, glasses, mags, thigh and shoulder armour): 3774 triangles, 50 joints (Synty names), 1.839 m | skeletal mesh body: 2932 triangles (= the Unity body), 50 joints (Mannequin names), 1.793 m; **its Blueprint** `BP_Chr_Soldier_Male_01`: body + glasses + helmet (the only attachments the Unreal Blueprint has), 3166 triangles, 1.84 m |
| SM_Prop_Trailer_Dish_01 | 196 triangles, 0.569 x 1.163 x 0.585 m | 196 triangles, 0.569 x 1.163 x 0.585 m |
| SM_Prop_BarrelStack_01 | 2684 triangles, 2.952 x 1.280 x 1.456 m | 2684 triangles, 2.952 x 1.280 x 1.456 m |
| SM_Prop_Car_Wrecked_01 | 3164 triangles, 2.42 x 1.68 x 5.38 m | 2660 triangles, 2.17 x 1.27 x 5.16 m (a different model in the newer pack: see below) |
| textured | yes: base colour + normal map (Unity material) | yes: base colour, and normal / ORM / emissive wherever the Unreal materials have them. The Apocalypse base material (`M_PolygonApocalypse_Base_01`) has **no normal map at all** (its texture parameters: BaseTexture, EmissiveTexture, grunge maps defaulting to the engine's Black), so the Unreal route cannot match Unity's normal map on these props: the Unreal pack does not use one. Note the two packs also differ in colour: the Unreal soldier's atlas is blue-grey, as Unreal's own previews show, the Unity one brown-green |
| skinned | yes | yes |
| animated | Synty takes in the FBX (no Mannequin clips in the Unity pack; Unity `.anim` clips not converted yet) | yes: the pack's 14 Mannequin sequences (Epic content: licensed for Unreal Engine only) |
| licence shown | "unknown" with a note on the Asset Store EULA (a .unitypackage carries none) | the pack's "unknown: check your marketplace licence"; Epic content marked Unreal-only per item |

The wrecked car: the Unreal pack is two minor versions newer; its single mesh description payload (LOD 0) is the
2660-triangle model, and the editor's own thumbnail of it (a blue sedan without wheels) shows the same car as our render.

## Not done, and exactly why

- **Cooked `.pak` / IoStore**: a folder containing `.pak` or `.utoc` is mounted through CUE4Parse's provider
  (`Project.MountCooked`, options `aes` and `oodle`): its packages are listed, their import answers that cooked data is
  not converted. **Untested**: there is no cooked content on this machine, and none was downloaded. Cooked meshes
  and textures live in render data that `CUE4Parse-Conversion` exports; that package is not referenced yet. Games
  with unversioned properties also need a `.usmap` mappings file, which is not wired.
- **Sequences saved before UE 5.2** keep raw tracks instead of the sequencer data model, and **static meshes saved
  before UE 5.2** keep their mesh description outside the trailer. Both answer with that reason; this pack has none.
- **Material graphs** (only their parameter defaults are read), levels, Blueprints other than characters (logic,
  static-mesh sets), Niagara and physics assets have no engine counterpart. A parent instance's own overrides in a
  chain instance -> instance -> material are not read (the top Material's defaults are).
- Skeletal mesh **morph targets** and LODs above 0, static mesh LODs above 0 and lightmap UVs are left out (with a
  warning for the UVs).

## The licence question (shown to the user, never hidden)

- An Unreal project carries no licence. The source reports for the mount `license: { id: "unknown", name: "Unknown:
  ... check that listing's licence before using the assets outside Unreal Engine, and set `license` on the mount",
  url: https://www.fab.com/eula, redistributable: false }`. The mount's `license` in `agpu.json` is where the user
  records what the listing says.
- Content **made by Epic** (paths with `EpicContent`, `Mannequin`, `StarterContent`, `Engine`, `ThirdPerson`,
  `FirstPerson`, `LevelPrototyping`) carries a per-item licence `unreal-engine-eula`: usable **in Unreal Engine only**.
  In this pack that covers all 14 animations, the Mannequin skeleton and its meshes.
- Oodle is licensed with Unreal Engine: the plugin never ships or downloads it; it decodes with the open MIT decoder
  or the user's own library.

## Tests

No Unreal asset may be committed, so both run on the developer's own pack and print `skipped` (exit 0) without it.
Through the team's build lock:

```sh
sh libraries/agpu-unreal/tests/conformance.sh [pack.zip]        # 41 passed, 4 skipped: conformance on the pack; texture + material importers on two of its packages
python3 libraries/agpu-unreal/tests/pipeline.py [pack.zip] [--shot out.png]   # 17 checks with the render, 10 s: mount, search, licences, thumbnail, imports (incl. the Blueprint and a material's maps), numbers
```

Build: `cd Editor/dotnet/unreal && ~/.dotnet/dotnet build` (the editor's .NET host also builds it when stale).

## The probe tool

`tools/UnrealProbe` (C#, the same CUE4Parse) prints, per class, what of a project is readable (`list`, `--json`),
the skeletal meshes as stored (`meshes`) and PNG sources and thumbnails (`textures`). It predates the plugin and was
used for the first finding.
