# agpu-importers-common

Importers from the formats assets usually arrive in to the files the A&GPU runtime loads. One Python plugin,
`Editor/common-importers`, one bus service `import-common`, four importers
(contract: `editor-rs/CONTRACT.md`, "Asset sources and importers (v0.1)").

| importer | reads | writes | with |
|---|---|---|---|
| `model` | `gltf` `glb` | `<name>.glb`: one self-contained file, buffers merged, images embedded | `glb.py` (own code, standard library) |
| | `obj` (+ `.mtl` + textures) `ply` `stl` `off` | same | **trimesh** (PyPI) |
| | `fbx` (binary and ASCII): static meshes, and characters with skeleton, skin and animation takes | same; an animation-only FBX becomes `<name>.clips.glb` | **ufbx** (C, MIT) through `native/fbx_extract`, the reader the repository's Synty converters already use, at the same pinned commit |
| `texture` | `png` `jpg` `jpeg` `tga` `bmp` `gif` `psd` `tif` `tiff` `webp` `dds` | `<name>.png` (or `.jpg`) | **Pillow** (PyPI) |
| `sound` | `wav` `mp3` `flac` `ogg` `oga` `opus` `aiff` `aif` `caf` `au` `w64` | `<name>.wav` / `.mp3` / `.flac` / `.ogg` | **soundfile** = libsndfile (PyPI) |
| `material` | `mtl` | `<name>.material.json` (one per material: `<name>.<material>.material.json`) | own code |

What "engine-native" means is written down in `docs/libraries-and-asset-sources.md`, "What the engine loads". In
short: the runtime reads glTF, PNG / JPEG and WAV / MP3 / FLAC directly and cooks textures into its own cache at load,
so there is no cooked format to produce; these importers make sure the file is one the loader really reads.

## What each does

**Models.** The result is always ONE `.glb` in metres, +Y up, with its textures inside, because the scene loader
resolves image URIs relative to the model and normal / roughness / emissive maps reach the renderer only through the
glTF material.
- glTF / GLB: geometry is not touched (skins and animation clips stay). External buffers and images are found beside
  the file or among the `siblings` by name; images that are not PNG / JPEG (WebP, TGA...) are converted to PNG.
  Refused with a clear message: Draco, meshopt, Basis / KTX2 (required extensions the loader does not decode), a file
  without triangles. Warned: morph targets, cameras, lights (ignored by the loader), a missing texture (replaced by white).
- OBJ / PLY / STL / OFF: polygons are triangulated; an OBJ's `.mtl` and its `map_Kd` texture become the glTF material
  (metallic 0 written explicitly). PLY / STL / OFF carry no material.
- FBX: every mesh node baked with its transform, converted to metres and +Y up by ufbx, vertices welded, one primitive
  per material; materials take base colour (or the texture, with a white factor), roughness, metallic, opacity,
  emissive, normal map. Textures are taken from the file when embedded, else found by name among the siblings, the
  dependencies' raw files or beside the FBX, also when the FBX names another extension or a Windows path. Nodes named
  `_LOD1..5`, `UCX_`, `UBX_`, `Collision` are skipped (option `lods`).
- Options: `scale` (number), `upAxis` (`"y"` or `"z"`: the file's up axis), `lods` (FBX), and for FBX the ones under
  "Characters" below.

**Characters (FBX with a skeleton or animation).** What the runtime wants is one skin per model, four influences
per vertex, the joints as nodes with their rest pose and inverse bind matrices, and every clip as a glTF animation
in the SAME file (`"animation": { "clip": "Walk" }` on an entity finds it by name). `rig.py` writes that:
- **Skeleton and skin** from ufbx (`native/fbx_extract --rig`): units and axes are baked into geometry and
  translations (metres, +Y up, no scale left on bones unless authored), the four strongest weights normalised,
  inverse binds from the skin clusters. A mesh without a skin rides its own node. Checked in the tests: the rest pose
  through the skin gives the bind positions back to 1e-4.
- **Clips**: every take baked at 30 Hz with linear keys; time 0 is the take's first key; root motion as authored. A
  take with a name nobody chose (`Take 001`, `mixamo.com`...) is named after the file. An animation-only FBX
  imported alone becomes `<name>.clips.glb` (skeleton + animations, no mesh; type `other`).
- `clips: [files]`: takes of other FBX files or `.clips.glb` merged into the character (absolute, project-relative,
  or the name of a file that came along; also one comma-separated string). Bones are found by name and place: asset
  packs name both hands' fingers alike, and exporters rename repeats (`Finger_01_1`). **When the clip's rig holds its
  bones differently** (other joint orients: found by comparing them), the clip is **retargeted** in world space
  against the T-pose: for the clip's file every joint at zero rotation (animation files carry no bind pose, but
  their joint orients are the T-pose), for the character its bind pose; hips and root translations are scaled by the
  two skeletons' heights. Same rig: the keys are taken as they are.
- `parts: [files]`: skinned meshes of other FBX files made on the same skeleton join the character (modular
  characters sold as body and outfit parts). The first file gives the skeleton; it may be an animation FBX with
  every bone of the rig, the parts' skin clusters then give the bind pose.
- `attachments: [{file, node, matrix, bones: [...], materials}]`: rigid models riding one bone (a helmet).
- `meshes: [patterns]` picks skinned bodies by node name (a pack's `Characters.fbx` holds dozens);
  `materials: {"<FBX material>" | "*": {color, roughness, metallic, texture: <file>, normal: <file>...}}` and
  `slotMaterials: {"<mesh node>": [material per slot]}` replace the file's materials;
  `foldBones: [patterns]` (the bone goes, its vertices follow the bone above), `dropBones: [patterns]` (helper bones
  nothing hangs on), `jointOrder: "name"` (depth, then name: the same joints in the same order for every character
  of a rig), `clipRename: [[regex, replacement]]`, `static: true` (ignore the rig).

**Textures.** A PNG or JPEG that stb_image decodes is kept byte for byte; everything else is decoded by Pillow and
written as PNG (alpha kept, 16-bit and float greys scaled to 8 bits, palettes expanded, the first frame of an
animation or layered file). Options: `maxSize` (scale down; the runtime resamples material textures to 1024 x 1024
anyway and the importer says so for larger ones), `minSize` (enlarge by a whole factor without smoothing: palette
textures of a few swatches), `format` (`auto` | `png` | `jpg`), `flipY`.

**Sounds.** WAV, MP3, FLAC and OGG Vorbis are kept byte for byte (the runtime decodes OGG Vorbis with `stb_vorbis`
since 28 Nov). Everything else (Opus in an Ogg file, AIFF, CAF, AU, W64) is decoded and written as 16-bit PCM WAV.
Options: `mono` (mix down), `normalize` (peak to -1 dB), `oggToWav` (decode OGG Vorbis to WAV anyway, as before).

**Materials.** `.mtl` to one scene material entry per `newmtl`: `Kd` (to linear) and `d` to `color`, `Ns` to
`roughness` (`sqrt(2 / (Ns + 2))`), `Pr` / `Pm`, `Ke` to `emissive`, `map_Kd` to `texture` (the project path of the
imported dependency). Dropped, and said so in the warnings: bump, normal, specular, roughness, metallic and emissive
maps, `Ks`, `Ni`, `illum`: a scene material has a base colour texture only.

**`assemble`** (a service method for other plugins, not an importer): one .glb from pieces of several model files,
each placed by a matrix and dressed in given materials; agpu-unitypackage's prefab importer calls it.

Long imports answer `{pending: true, job}` after 2 s and are polled (`poll`, `cancel`; `jobs.py`); a cancel removes
what was half written.

## Limits

- FBX: blend shapes are dropped (the runtime has no morph targets); vertex colours are not written (the runtime's
  meshes are position / normal / UV). One skin per model: the meshes of a file share one skeleton.
- Retargeting needs both rigs to share a T-pose shape and bone names (as one vendor's rigs do); it is not a
  general humanoid retargeter (no bone-name mapping between vendors, no IK, no foot locking). Translations other
  than hips and root follow the character's own proportions.
- The runtime plays only the clips inside the character's own .glb, so clips are merged per character (a change
  request asks for clips from separate files: editor-rs/CONTRACT.md).
- FBX materials whose texture names do not match any file that came along stay untextured, with a warning naming the
  texture (Synty source packs do this: their FBX files carry working-title texture names; their `MaterialList` text
  file is the truth, which this importer does not read).
- glTF geometry is passed through, not validated accessor by accessor; `scale` / `upAxis` on a skinned glTF is applied
  as a root node and warned about.
- Not read: `.blend`, `.dae`, `.3ds`, `.usd*`, `.abc`; EXR and HDR pictures (HDR is read by the runtime as it is);
  `.m4a` / AAC (libsndfile has no decoder). KTX2 / Basis and Draco / meshopt inside glTF.
- No virtual-geometry cooking: a model over 500 000 triangles gets a hint to `tools/virtual-geometry`.

## Why Python

Three mature libraries cover the three asset families with wheels that need no compiler: trimesh (mesh formats and a
glTF writer), Pillow (every picture format, including TGA, PSD, DDS, WebP, TIFF) and soundfile (libsndfile: OGG
Vorbis / Opus, AIFF, CAF, MP3, FLAC). numpy does the vertex welding for FBX in one call. The one thing PyPI has no
solid answer for is FBX, where the best reader is a single C file (ufbx), so the plugin compiles a 150-line helper
against it: the same reader, commit and checksums as `examples/island-gs/tools/synty-set.mjs`.

## Build, test

Everything through the team's build lock (`lockf -k editor-rs/.build.lock <command>`), from this folder:

```sh
# packages: the editor installs them; `agpu cache Editor/<part>` (editor-rs/target/debug/agpu) prints where
python3 Editor/common-importers/native/build.py                   # once: fetches ufbx (sha256-checked), cc -O2
$(agpu cache <part>)/python/bin/python tests/test_importers.py                   # 32 tests, plain functions (1.8 s)
$(agpu cache <part>)/python/bin/python tests/render_rig_proof.py --out rig.png   # a character at five times of a clip, in the engine
/Applications/Blender.app/Contents/MacOS/Blender -b --python tests/make_rig_fixture.py   # regenerates worm.fbx (needs Blender)
$(agpu cache <part>)/python/bin/python tests/render_proof.py --out shot.png      # imports over the bus, renders in the engine
$(agpu cache <part>)/python/bin/python tests/make_fixture.py                     # regenerates the fixture files
```

Pinned packages (`requirements.lock`): trimesh 4.4.9, numpy 1.26.4, pillow 10.4.0, soundfile 0.12.1, cffi 2.0.0,
pycparser 2.23. ufbx: commit `26a482ae` with SHA-256 per file (`native/build.py`); needs a C compiler (`cc` or `$CC`).
Without the helper, FBX `probe` answers `ok: false` with the command to run; the other formats work.

`fixture/` holds one small file per format, all generated by `tests/make_fixture.py` (no third-party content): a
glTF triangle with external buffer and image, a two-material GLB pyramid, an OBJ quad with `.mtl` and texture, a
tetrahedron as PLY / STL / OFF, a hand-written ASCII FBX cube in centimetres that names `wood.tga` by a Windows path
and has a `_LOD1` node; `worm.fbx` (made with Blender by `tests/make_rig_fixture.py`: a 1.5 m column skinned to three
bones with two takes) and `worm_nod.fbx` (the armature alone with a third take); a GLB naming an external texture; PNG, JPEG, TGA with alpha, BMP, lossless WebP, 16-bit TIFF, animated GIF; WAV, OGG Vorbis
stereo, FLAC, AIFF, MP3.

## Verified (28 Nov 2026, macOS, Apple M1 Pro)

- `tests/test_importers.py`: 32 tests pass (every format above; self-contained GLB read back; units, welding, LOD
  skipping and texture lookup for FBX; characters: skin against bind pose, a clip's pose, clips from other files
  and from `.clips.glb`, parts, attachments, bone folding and joint order; `assemble`; byte-for-byte pass-through;
  options; refusals; jobs with poll and cancel). `agpu-assets conformance`: 147 passed, 0 failed, 10 skipped.
- Characters in the engine (`tests/render_rig_proof.py`, `libraries/tools/shoot.py`; pictures of licensed content
  are not in the repository): the fixture worm bending through a clip; a POLYGON Apocalypse character (50 joints,
  2932 triangles + attachments) idling, running and jumping with three clips of ANIMATION_Base_Locomotion's Polygon
  rig, retargeted (without retargeting the body lay flat: the rigs' bone axes differ); a Sidekick SciFi soldier put
  together from its 33 part FBX files (16 031 triangles; 81 joints from a part file, 95 from an animation file as
  the skeleton) with Sidekick clips taken as they are. Conversion: 0.25 to 0.5 s per character.
- `tests/render_proof.py`: the five fixture models (GLB, FBX, OBJ, PLY, glTF) and a texture imported through the real
  Python host over the bus protocol, placed in a scratch project's scene and run with
  `build/sgpu-player <project> --headless --frames 8 --screenshot`: the engine reports no mesh or texture error and
  0 validation errors, and each model's part of the picture differs from the same scene without models.
  The picture: `docs/render-proof.png`.
- A real pack's FBX read in place (POLYGON Sci-Fi Frontier, `SM_Veh_Tractor_01.fbx`, 13 716 triangles; nothing copied
  into the repository): converted in under a second and rendered at the right size, untextured, with the two
  warnings naming the textures the FBX asks for (`PolygonSciFiColony_01_A.png`: the pack ships
  `PolygonSciFiFrontier_01_A.png`).
