# Handover: importers (official libraries in `libraries/`)

**State of the tree (update this line first when you stop):** everything under `libraries/` builds and passes its tests; the Unreal plugin (`libraries/agpu-unreal/Editor/dotnet/unreal/`) COMPILES; its run against the real zip is in progress (see "Half-done").
`libraries/agpu-unreal/Editor/dotnet/unreal/` (new C# plugin, written, FIRST COMPILE NOT YET SEEN: see "Half-done").
Nothing else is mid-edit.

Read first: `libraries/README.md` (index), each library's README (what it does, limits, verified numbers),
`docs/libraries-and-asset-sources.md` ("What the engine loads"), `editor-rs/CONTRACT.md` (section "Asset sources and
importers (v0.1)", my Status entries, my change request at the end).

## Done and verified (all through `lockf -k editor-rs/.build.lock perl -e 'alarm 280; exec @ARGV' <command>`)

```sh
cd libraries
agpu-sources-folder/Editor/python/.venv/bin/python agpu-sources-folder/tests/test_folder_source.py        # 9 tests
agpu-importers-common/Editor/python/.venv/bin/python agpu-importers-common/tests/test_importers.py        # 32 tests
agpu-unitypackage/Editor/python/.venv/bin/python agpu-unitypackage/tests/test_unitypackage.py             # 16 tests (RealPackages reads ~/Downloads/*.unitypackage, skips when none)
python3 agpu-unitypackage/tests/pipeline.py [--shot out.png]                                              # 11 checks: registry + bus + both libs + engine
(cd agpu-web-sources && node --test tests/polyhaven.test.mjs)                                              # 13 tests, offline
cd ../editor-rs
target/debug/agpu-assets conformance ../libraries/agpu-sources-folder/Editor/python/folder-source          # 19/19
target/debug/agpu-assets conformance ../libraries/agpu-importers-common/Editor/python/common-importers     # 147 passed, 10 skipped
target/debug/agpu-assets conformance ../libraries/agpu-unitypackage/Editor/python/unitypackage             # 29 passed, 1 skipped
target/debug/agpu-assets conformance ../libraries/agpu-web-sources/Editor/node/web-sources --location https://polyhaven.com/models   # 20/20, needs network
```

Fresh machine setup: `python3 editor-rs/hosts/python/deps.py sync libraries/<lib>/Editor/python` per Python library;
`python3 libraries/agpu-importers-common/Editor/python/common-importers/native/build.py` (fetches ufbx by sha256,
`cc -O2`); `npm ci` in `libraries/agpu-web-sources/Editor/node/web-sources`; `cargo build -j 4 -p agpu-assets`.
The rigged fixture needs Blender: `/Applications/Blender.app/Contents/MacOS/Blender -b --python libraries/agpu-importers-common/tests/make_rig_fixture.py`.

Tools: `libraries/tools/drive.py` (script of calls against one plugin's host), `libraries/tools/shoot.py <project>
--out x.png a.glb "b.glb#Clip@0.4"` (headless engine picture; this is how every render proof was made).

## Half-done: `agpu-unreal` plugin (the lead's last round, steps 1-7)

Files: `libraries/agpu-unreal/Editor/dotnet/unreal/{plugin.json, Unreal.csproj, Project.cs, Unreal.cs, Convert.cs}`.
- `Project.cs`: reads a folder / .uproject / .zip of an UNCOOKED project in place (zip entries read at random), builds
  an index in the mount cache (class of each package via CUE4Parse `Package(name, bytes, ...)` header parse, imports,
  thumbnail flag). `Unreal.cs`: services `source-unreal` (open/list/describe/thumbnail/fetch/close/poll/cancel) and
  `import-unreal` (probe/import/poll/cancel), licence objects (pack = unknown, Epic paths = Unreal-only per item), jobs.
  `Convert.cs`: skeletal mesh -> "rig dump" (same files as `fbx_extract --rig`: meta.json, vertices.bin, skin.bin) ->
  `import-common.rig` (added to agpu-importers-common: `models.read_rig_dump`, `main.py: rig`) writes the .glb; texture
  (plain PNG source only; `TextureSource.Unpack` is a stub returning null = "needs Oodle"); material instance ->
  `<name>.material.json`.
- NOT YET COMPILED when this was written: run `cd libraries/agpu-unreal/Editor/dotnet/unreal && ~/.dotnet/dotnet build`
  and fix errors (CUE4Parse member names were taken from a reflection dump: `FPackageIndex.Index`,
  `FSoftVertex.Pos/Normal[2]/UVs/Infs.BoneIndex/BoneWeight`, `FSkelMeshSection.BoneMap/BaseIndex/BaseVertexIndex/NumTriangles`,
  `FReferenceSkeleton.FinalRefBoneInfo/FinalRefBonePose`, `FTransform.Rotation/Translation`, `Package.ExportMap[i].ClassName`,
  `Summary.ThumbnailTableOffset/TotalHeaderSize/PackageFlags`). `packages.lock.json` appears after the first restore:
  keep it (set `RestorePackagesWithLockFile` if the SDK props do not).
- Then test: project with `"libraries": {agpu-importers-common, agpu-unreal}` (path:), 
  `agpu-assets source add <project> unreal ~/Downloads/POLYGON_Apocalypse_Unreal_5_3_v1_21_1.zip ue`,
  `source browse`, `asset import <project> ue Content/Synty/PolygonApocalypse/Meshes/CharactersUE4Mannequin/SK_Chr_Soldier_Male_01.uasset`,
  `libraries/tools/shoot.py`. Expected from the probe: 2932 triangles, 50 bones (Mannequin names), ~1.8 m tall.
  Compare with the Unity route (table wanted by the lead: items listed, imported OK, textured, skinned, animated).
- Remaining steps in the lead's order: (3) textures: `UTexture.EditorData` (FEditorBulkData, `Payload` FCompressedBuffer)
  is parsed by CUE4Parse; 37 of 39 sampled sources are Oodle-compressed: add importer option `oodle` = path to the
  user's own Oodle library (`CUE4Parse.Compression.OodleHelper.Initialize(path)`), NEVER download or bundle it (do not
  call `DownloadOodleDll`); (4) static meshes: uncooked geometry is in `StaticMeshDescriptionBulkData` exports
  (MeshDescription), not parsed by CUE4Parse: time-boxed reader attempt; (5) animations: keys in
  `AnimationSequencerDataModel`: time-boxed; (6) cooked paks: code path only, untested; (7) materials: done as far
  as trivially mappable. Then README (replace the "finding only" text), conformance (no committable fixture: run on
  the developer's zip, skip when absent), Status line, message to the lead per step.
- `libraries/agpu-unreal/tools/UnrealProbe` (console tool, builds and works) and the README's finding are current
  for everything before this round.

## Decisions and why

- No cooked engine format exists; importers end in `.glb` (always self-contained), `.png`/`.jpg`, `.wav`/`.mp3`/`.flac`,
  `<name>.material.json` (one scene material entry). OGG is converted to WAV (runtime has no stb_vorbis).
- One glTF writer for every route: FBX (ufbx helper), Unity prefabs (`import-common.assemble` / `import` with options),
  Unreal (`import-common.rig`). Other plugins call it over the bus (`uses: ["import-common"]`).
- Clips are stored as local TRS; bones matched by PATH (Synty rigs repeat finger names per hand); cross-rig clips are
  retargeted in world space against the T-pose (clip file: zero-rotation pose = joint orients; character: bind pose).
- Item ids: folder = relative path; unitypackage = GUID; Poly Haven = `<kind>/<asset id>`; Unreal = path in the source.
- Python for folder / importers / unitypackage (stdlib + Pillow, trimesh, soundfile, PyYAML), TypeScript for the web
  source (fetch + p-queue), C# for Unreal (CUE4Parse is .NET).

## Traps

- trimesh 4.4.9 drops UVs of OBJ files with quads: the importer triangulates the text first.
- A glTF material without `metallicFactor` is fully metallic (renders near black): written explicitly.
- Animation FBX files have no bind pose and their stored pose is a clip frame; keys may start at frame 2 (time 0 = first key).
- Blender-made FBX has a scale-100 armature node: fine, but joints carry a scale (warning).
- Poly Haven's CDN sometimes answers a `.png` thumbnail URL with WebP: skipped, next size tried.
- The Unreal sample is an UNCOOKED editor project; CUE4Parse-Conversion's exporters throw on it; `Package.Summary.TotalHeaderSize`
  separates the thumbnail PNG (before) from source art (after).
- The Bash tool may move a locked command to the background when a message arrives: wait for its notification, never start a second one.
- `agpu-assets` options from the CLI are strings: list options accept "a, b".

## Scratch (may be wiped; nothing licensed is in the repo)

Pictures in `/private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/scratchpad/`:
`real-final.png` (Apocalypse pan, bumper, soldier with attachments in 4 clip poses), `sidekick.png`, `sidekick2.png`,
`rig.png`, `polyhaven.png`, `unityfix.png`. They show licensed Synty content: do not commit. Regenerate with shoot.py.
Extracted pack content under `$TMPDIR/agpu-real` was deleted; re-extract what a test needs (`unzip -j` for animation
FBX; the unitypackage source's cache for the rest).

## Who

lead `main`; sources `a189ec93d2c89528a` (contract, registry, conformance); libraries `a397a49bb108993e5`; assets
`a779994b885cd3101` (asset browser; knows `*.material.json`); anim-game `adcfdf8a99f0945e2` (uses `models.convert`
with `parts` / `clips`; keeps an 88-joint Sidekick rig of its own); anim-core `a6313bc72ea5ecb3a` (clips from separate
.glb: my change request); sdk `ad7b4d19a45b62072` (asked what an assets helper should take over: answered); engine
`a113902917ac52e0e` (may add OGG decoding: keep ogg -> wav until confirmed).
