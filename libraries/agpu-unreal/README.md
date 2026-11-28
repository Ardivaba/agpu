# agpu-unreal

**Status: a finding and a working probe tool, not an asset source yet.** This file says exactly what was tried, on
what, what is readable, what blocks, and what the licence situation is. Nothing here is loaded by the editor.

## The question

Can Unreal content (`.pak` / `.utoc` / `.ucas` packs, loose `.uasset` / `.uexp`) be an asset source through an
existing parser from the .NET ecosystem, as a C# plugin?

## The parser: CUE4Parse

| | |
|---|---|
| package | `CUE4Parse` on NuGet, version `1.2.2.202611` (monthly releases; this one November 2026), and `CUE4Parse-Conversion` (exporters: glTF, textures, animations) |
| source | https://github.com/FabianFG/CUE4Parse (the library FModel is built on) |
| licence | **Apache-2.0** (the package's own licence expression): free to use and ship |
| runtime | `net10.0`: runs in the editor's .NET host on macOS as it is (built and run here on an M1, no native step) |
| reads | pak v1-v11, IoStore (`.utoc` / `.ucas`), loose packages; UE4 and UE5 versions selected by an `EGame` value; static and skeletal meshes, textures, sounds, animations, materials' parameters (material GRAPHS are not convertible to anything, by any tool) |
| caveat | compressed containers and some bulk data use **Oodle**, RAD / Epic's proprietary codec: CUE4Parse loads the Oodle library at run time, it is not redistributable, and a user must supply it (it ships with every Unreal Engine install) |

## What was tested, and on what

The developer's machine has one Unreal sample: `POLYGON_Apocalypse_Unreal_5_3_v1_21_1.zip` (640 MB, the same Synty pack
that was imported through its `.unitypackage` in agpu-unitypackage). It is **not a cooked pack**: it is an Unreal 5.3
**editor project** (`PolygonApocalypse.uproject`, `Config/`, `Content/` with 4768 loose `.uasset` and 6 `.umap`, no
`.pak`, no `.utoc`, no `.uexp`). So IoStore, pak reading, Nanite and virtual textures in cooked form were **not
tested**: the machine has no cooked Unreal content, and none was downloaded.

293 packages were unpacked into a scratch folder (characters, textures, materials, a few static meshes, the Mannequin
animations; 99 MB; read in place, deleted afterwards) and read with `tools/UnrealProbe`:

| class | packages | read by CUE4Parse 1.2.2.202611 as UE 5.3 |
|---|---|---|
| every package | 293 | **all load**: names, imports, exports, properties (0 unreadable, 0.5 s for all 293) |
| SkeletalMesh | 30 | **yes**: the editor's LOD model: every vertex with position, tangents, UVs, up to 5 bone influences; index buffer; sections; the reference skeleton (50 bones); material slots. But `CUE4Parse-Conversion`'s glTF export fails on it (`NullReferenceException` in `MeshLodDto.FromSkeletalMesh`): it expects the cooked render buffers. A plugin has to write the glTF itself from the LOD model |
| StaticMesh | 126 | **no geometry**: `RenderData` is null. An uncooked static mesh keeps its geometry in `StaticMeshDescriptionBulkData` (the editor's MeshDescription), which CUE4Parse loads as an opaque object |
| Texture2D | 39 | **no pixels** through the library: `PlatformData` is empty (that is cooked data). The source art is inside the package: for 2 of 39 as a plain PNG stream (extracted by the probe: 2048 x 2048), for the other 37 as an editor bulk payload **compressed with Oodle** (the PNG signature is visible, the stream is not a valid PNG until decompressed) |
| package thumbnails | 39 of 39 textures | **yes**: every package carries the editor's 256 px PNG preview in its header: a source can show thumbnails without decoding anything |
| MaterialInstanceConstant | 48 | **yes**: parent, texture parameters (by object path), scalar and vector parameters: enough for base colour / normal / emissive assignment as done for Unity materials |
| Material | 8 | properties only; the node graph is not convertible |
| AnimSequence | 7 | **no keys**: frame count and length are read, but an uncooked UE5 sequence keeps its keys in the `AnimationSequencerDataModel` (a control-rig movie scene); the cooked compressed tracks that `CUE4Parse-Conversion` exports are not there |
| PhysicsAsset, Skeleton, Blueprint, AnimBlueprint, BlendSpace | 35 | properties |

**Cross-check against the Unity route** (same pack, same character, `SM_Chr_Soldier_Male_01`):

| | Unity route (agpu-unitypackage, imported and rendered) | Unreal route (read, not exported) |
|---|---|---|
| triangles | 2932 | 2932 |
| vertices | 6098 after welding position / normal / UV / weights | 6081 in the editor's LOD model |
| bones | 50, Synty's names (`Hips`, `Spine_01`, `UpperLeg_L`...) | 50, re-rigged to Epic's Mannequin names (`pelvis`, `spine_01`, `thigh_l`, `ik_foot_root`...) |
| influences | 4 strongest kept | up to 4 on this mesh (5 on others) |
| base texture | 2048 x 2048 PNG, through the material's GUID | the same picture, Oodle-compressed inside `T_PolygonApocalypse_01_A.uasset`: not decoded |

The geometry agrees to the triangle. The Unreal project is a re-rig of the same meshes onto the UE4 Mannequin skeleton.

## What blocks a working source, exactly

1. **Uncooked static meshes** (126 of the 293 here, most of any environment pack): the MeshDescription bulk format is
   not parsed by CUE4Parse. Writing that parser (attribute arrays of vertex positions, vertex instances, polygon
   groups, compressed in UE5) is the missing piece; it is specified only by Unreal's source, which is under Epic's
   licence (readable, not copyable).
2. **Oodle** for most texture sources (and for IoStore / pak containers of shipped games): needs the user's own Oodle
   library; the plugin could ask for its path as a mount option. Without it: only textures whose source is a plain PNG.
3. **Uncooked animations**: keys live in the sequencer data model; not parsed.
4. **Skeletal meshes** are the part that is ready: a glTF writer over the parsed LOD model (positions and normals from
   Unreal's left-handed Z-up centimetres to metres, +Y up: `(x, z, y) / 100` with the triangle winding turned over;
   bone transforms likewise) is a few hundred lines of C#. It was not written in this pass.
5. **Cooked packs** (`.pak`, `.utoc` / `.ucas`): this is what CUE4Parse and `CUE4Parse-Conversion` are made for
   (FModel exports meshes, textures and animations from shipped games with them), and there the conversion
   library's glTF and PNG export should work as it is. **Untested here**: no sample. A cooked pack also needs the
   exact engine version, sometimes a game-specific mappings file (`.usmap`) for unversioned properties, and an AES
   key when encrypted.

So for an Unreal **editor project**, as marketplace / Fab asset packs are delivered: skeletal meshes, material
parameters and thumbnails are within reach; static meshes, most textures and animations are not, with this parser.
The practical road for such a pack today is the one the same vendor offers beside it: its `.unitypackage`, its source
FBX files (agpu-importers-common), or an FBX / glTF export from the Unreal editor itself.

## The licence question (it must be shown to the user, not hidden)

- Content bought on the Unreal Engine Marketplace / Fab comes under the Fab or Marketplace licence of that listing.
  Content **made by Epic** (the Mannequin and its animations, included in this very project under
  `Content/Synty/EpicContent/`) is licensed for use **in Unreal Engine only**. Third-party packs are usually usable in
  other engines, but that is per listing.
- An Unreal source must therefore report, per mount, `license: { id: "unreal-marketplace", redistributable: false,
  name: "... check this pack's listing: Epic's own content may only be used in Unreal Engine" }`, mark items under
  `EpicContent/` / `Engine/` paths as Unreal-only, and let the editor warn before import. The mount's `license` in
  `agpu.json` is where the user records what the listing says.
- Oodle (point 2) is licensed with Unreal Engine; a plugin must not ship or download it for the user.

## The probe tool

`tools/UnrealProbe` (C#, `net10.0`, `CUE4Parse` pinned in `packages.lock.json`), through the team's build lock:

```sh
cd tools/UnrealProbe
~/.dotnet/dotnet build -c Release
~/.dotnet/dotnet bin/Release/net10.0/UnrealProbe.dll list     <project or Content folder> [--game GAME_UE5_3] [--json]
~/.dotnet/dotnet bin/Release/net10.0/UnrealProbe.dll meshes   <folder> [name filter]         # skeletal meshes as the editor stores them
~/.dotnet/dotnet bin/Release/net10.0/UnrealProbe.dll textures <folder> <out folder> [filter]  # PNG sources and package thumbnails
```

`list` prints, per class, how many packages there are and what of each is readable (the table above is its output);
`--json` gives one row per package. There are no committed tests: no Unreal asset may be put into this repository
(the parser's NuGet package ships no sample data either), so the tool was run on the developer's pack only.

## Why C#

CUE4Parse is the maintained parser the modding community uses, and it is a .NET library; the editor's .NET host loads
NuGet packages per plugin. No other ecosystem has a comparable Unreal reader (the Python and Rust ones are partial or
tied to single games).

## Next steps, in order

1. A C# source plugin `Editor/dotnet/unreal-project` on the asset source contract: location = a project or `Content`
   folder; items by class with the package thumbnail; dependencies from each package's import table; the licence
   object above; `fetch` = the `.uasset` files.
2. An importer for skeletal meshes (glTF writer over the LOD model, materials from MaterialInstance parameters),
   cross-checked against the Unity route's .glb of the same character (same triangles, bone count, bind positions).
3. Textures: plain-PNG sources at once; Oodle sources when the user points the mount at their Oodle library.
4. A cooked sample (a small `.pak` cooked from own content with the user's Unreal install) to test
   `CUE4Parse-Conversion`'s glTF / PNG / animation export, IoStore, Nanite fallbacks and virtual textures.
5. MeshDescription and sequencer-data-model parsers for uncooked static meshes and animations: the large item.
