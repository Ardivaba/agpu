# Libraries and asset sources: design

Status: agreed with the developer on 28 Nov 2026, being built. Owners: **libraries**, **sources**, **importers**
(team rules and roster in `editor-rs/CONTRACT.md`). This file is the shared design; change it when the design
changes, and say so in CONTRACT.md's Status.

## Why

- Plugins come only from a project's own `Editor/` today. Libraries let many projects share editor plugins AND game
  code, the way s&box libraries carry `Code/` and `Editor/`.
- Asset sources: a `.unitypackage`, an Unreal pack, a folder on disk, a website. Each is browsed where it is; nothing
  enters the project until an item is imported; the exported game holds only what its scenes use. Three Unity packs
  and one Unreal pack mounted, five models from one and three sounds from the others imported: the game ships eight
  assets.
- Official sources and importers are libraries, not core code. Anyone can write one in any of the seven plugin
  languages.

## 1. Libraries

> Since 30 Nov 2026 a project names its libraries (`"libraries": ["world-builder"]`) and they are found on the machine:
> `Editor/<name>/`, `Libraries/<name>/`, the user's folders, `~/.agpu/libraries`, the engine's `libraries/`. How it works
> now: `editor-rs/crates/agpu-project/README.md`. `path:` still works; `git:` is there but not developed further for now.

```
my-library/
  agpu.json        { "name", "version", "description", "license", "libraries": { dependencies } }
  Code/            GPU# game code, compiled into every project that uses the library
  Editor/<part>/plugin.json ...    editor plugins, exactly as in a project
  Assets/          optional
```

A project declares what it uses in its own `agpu.json` (a project without one keeps working):

```
{ "name": "my-game",
  "libraries": { "agpu-unitypackage": "path:../../libraries/agpu-unitypackage",
                 "some-lib":          "git:https://example.com/some-lib.git#v1.2.0" } }
```

- Resolution: `path:` is used in place (edits hot-reload, for developing a library next to a game); `git:` is
  fetched into a per-user cache (`~/Library/Application Support/agpu/libraries/<name>/<rev>`, override
  `AGPU_LIBRARIES_DIR`) and pinned in `agpu.lock` (name, source, resolved revision, content hash). Dependencies of
  libraries resolve transitively; one version of a library per project; a conflict is an error that names both
  requirers.
- Editor plugins: the bus scans `<project>/Editor` and every resolved library's `Editor`. A plugin's id on the bus is
  `<library>/<plugin id>` for library plugins and the bare id for project plugins; service and topic names are
  global as today. Hosts in `shared` mode load plugins from several roots in one process.
- Game code: the GPU# compiler takes several code roots (the project's `Code/` and each library's), with errors
  reported against the right file. Name clashes between roots are errors that name both files.
- Commands (palette, `--script`, agents): `library.add <spec>`, `library.remove <name>`, `library.update [name]`,
  `library.list`. A Libraries panel shows each library, its version, what it contributes (components, plugins,
  sources, importers) and any error.

### `agpu.json`: the file's shape (published by **libraries**, 28 Nov; one parser: `editor-rs/crates/agpu-project`)

One file name for both a project and a library, at the folder's root, UTF-8 JSON, every member optional in a project:

```
{
  "name": "my-game",            // [a-z0-9][a-z0-9._-]* ; required in a library (it is the library's name everywhere:
                                //   the key projects use, the plugin id prefix, the cache folder); a project without
                                //   one is named after its folder
  "version": "0.1.0",           // free text, shown in the Libraries panel; resolution pins revisions, not versions
  "description": "...",
  "license": "MIT",
  "libraries": {                // what this project or library uses; the key must equal the library's own "name"
    "hello-library": "path:../../libraries/hello-library",        // relative to THIS file's folder, absolute, or ~/
    "some-lib":      "git:https://example.com/some-lib.git#v1.2.0" // #<tag | branch | commit>; none = the default branch
  },
  "sources": [                  // projects only (ignored in a library); owner: **sources**
    { "id": "city-pack", "kind": "unitypackage", "location": "~/Downloads/CityPack.unitypackage", "options": { },
      "license": { "id": "CC0-1.0", "url": "...", "text": "...", "redistributable": true } }
  ],
  "importers": { "fbx": "<importer service name>" }   // projects only; per-format override; owner: **sources**
}
```

- Writers keep what they do not know: the parser round-trips the whole document (member order and unknown members
  kept), so `library add` does not disturb `sources` and the other way round. Nobody else writes the file by hand in
  code: Rust uses `agpu_project::ProjectFile` (`load`, `libraries`, `sources`, `set_sources`, `save`); other languages
  go through the CLI (`agpu library add ...`, `agpu source ...` when **sources** adds it) or the editor's commands.
- `sources[]` entries: `id` (unique in the project, `[a-z0-9][a-z0-9._-]*`, the folder under `Assets/`), `kind`,
  `location` (as the user gave it; `~/` and paths relative to the project are resolved by the reader), optional
  `options` (an object passed to the source's `open`), optional `license` (overrides what the source declares).
  Unknown members of an entry are kept.
- Files beside it: `agpu.lock` (written by the resolver: every library of the project, direct and transitive, with
  its source, resolved revision and content hash; commit it), `assets.lock` (**sources**), and the generated
  `.sgpu/libraries.json` (absolute folders of every resolved library for tools that are not Rust: the GPU# compiler
  and scripts; never committed, rewritten on every resolve).
- A library's plugins are found at `<library>/Editor/<part>/plugin.json`; on the bus their id is
  `<library name>/<plugin.json id>` (the host gets that id in `host.init` and uses it in every message). `assetSources`
  and `importers` in a library's `plugin.json` are read exactly as in a project plugin.

## 2. Asset sources and importers

Built (28 Nov, **sources**): the headless crate `editor-rs/crates/agpu-assets` (library + the command line
`agpu-assets`; its README has the API, the files on disk and what is not done). The exact messages are the
contract: `editor-rs/CONTRACT.md`, "Asset sources and importers (v0.1)". This section is the summary.

Two roles, offered by plugins as bus services declared in `plugin.json` (and listed in `provides`):

- **Source kind**: something that can be browsed. `"assetSources": [{ "kind": "unitypackage", "title": "Unity
  package", "service": "<service name>", "locations": ["file:.unitypackage"] | ["folder"] | ["url"], "options"? }]`.
  Methods: `open({kind, location, options, cache}) -> {handle, title, revision?, license?, counts?}`,
  `list({handle, path, query?, types?, cursor?, limit?}) -> {items[], folders[], next?}` (item: id, name, path,
  type, format, size?, dependsOn?), `describe({handle, id})` (the item with `dependsOn` complete and `metadata`),
  `thumbnail({handle, id, size, into}) -> {path | null}`, `fetch({handle, ids[], into}) -> {files: [{id, path,
  format, role: main | sidecar}]}`, `close({handle})`. Item ids are the source's own and stable across opens.
- **Importer**: turns one foreign format into engine-native files. `"importers": [{ "id", "title", "service",
  "version", "formats": ["fbx", "obj"], "produces": "model", "priority"? }]`. Methods: `probe({importer, file,
  format}) -> {ok, type?, details?, reason?}`, `import({importer, file, format, into, target, options, item,
  source, siblings[], deps[]}) -> {assets: [{path, type, main?}], warnings[]}`. It writes into the staging folder
  `into`; `target` is the project folder that becomes; `deps` says what the item's dependencies became.
- A format is a lower-case token: the extension (`fbx`), or `<family>.<ext>` where the extension is not enough
  (`unity.mat`). A file no importer claims is copied unchanged by the built-in `copy`.

Rules: big data never crosses the bus (files in a cache directory, paths in messages). Calls time out after 10 s,
so long work answers `{pending: true, job}` at once and the registry polls `poll({job})` (progress, then the
result) and may `cancel({job})`. The registry announces every operation on the topic `assets/progress`.

The registry knows which kinds and importers exist (from the running plugins' `plugin.json`) and which sources a
project has **mounted** (`agpu.json`, parsed by `crates/agpu-project`):

```
agpu.json:   "sources":   [ { "id": "city-pack", "kind": "unitypackage", "location": "~/Downloads/CityPack.unitypackage",
                              "options": {}, "license": { "id": "...", "redistributable": false } } ],
             "importers": { "fbx": "<plugin id>/<importer id>" },          per-project choice of importer; "copy" = as is
             "export":    { "include": ["Data/"], "exclude": ["*.psd"] }   what the export set cannot see / must not ship
```

Importing item X from source S:
1. `describe` gives X and what it depends on (a model's textures and materials), transitively; dependencies are
   imported first, and one that is already imported and intact is used as it is.
2. One `fetch` writes the raw files of all of them into the per-user cache (`AGPU_CACHE_DIR`, else
   `~/Library/Caches/agpu`), where they stay.
3. Per main raw file the registry picks an importer by format (the project's override, else the highest priority)
   and runs `import` into a staging folder; the files then move to `Assets/<source id>/<item path>/`. It never
   overwrites another item's file, a file no import made, or a file edited in the project (unless forced).
4. `assets.lock` gets one entry per item: source id + kind + location, the item, whether it was asked for or came as
   a dependency, the source's revision and licence, the raw files with SHA-256 and the importer + version that
   handled each, the options, and the produced files with SHA-256.

What the lock gives: `asset reimport` when a source or importer changes; `asset restore` re-creates every missing
imported file from the mounted sources, with the same raw files (checked by hash) and the same importers (so
licensed assets can stay out of git: commit the lock, ignore `Assets/<source id>/`); provenance and licence per
file (`asset where`); an agent can reproduce a project's assets from the lock alone. Restore reports what it could
not do and why: `source-missing` (not mounted, path gone, no plugin for the kind), `source-changed` (the source no
longer gives the recorded bytes: never restored silently), `importer-missing`; an edited file is kept.

States of an imported item: `ok`, `missing`, `edited`, `source-missing`, `source-changed`, `importer-changed`.

Export ships only what scenes reference: `agpu-assets export-set <project>` follows the asset browser's reference
index (one index: `crates/agpu-editor/src/assets/index.rs`, compiled into both crates) forward from project.json,
the start scene and the GPU# sources, adds what the runtime reads by itself (every input of the GPU# cache key in
the components folder, `component-ids.json`, `ProjectSettings/Input.config`) and what shipped files name outside
the index (`#include`, strings of JSON files, a `.glb`'s external files), lists what ships and what is left out (`unused`, `not-game`, `excluded`),
prints the credits (per source and licence) and warns on shipped assets whose source says not redistributable. The
web export takes the list: `node tools/web/export.mjs --game <dir> --only <list>` (opt-in; without it the export is
as before). The native packaging is not wired yet.

Licence: a source declares `{id, name?, url?, text?, redistributable, attribution?}` in `open` (an item may
override, the mount in agpu.json overrides both); the lock keeps it per item.

Commands, as editor command lines (palette, `--script`, agents; JSON answers) and as `agpu-assets <group> <verb>
<project> ...`: `source.kinds`, `source.add <kind> <location> [id]`, `source.remove <id> [purge]`, `source.list`,
`source.browse <id> [path] [query]`, `asset.import <source id> <item id>...`, `asset.reimport [path | source id]`,
`asset.restore`, `asset.status`, `asset.where <path>` (provenance), `asset.unimport <path>`, `export.set`. The asset
browser (owner: **assets**) shows mounted sources beside the project's folders through `agpu_assets::Sources`
(non-blocking requests, `poll()` per frame); items already imported are marked; dragging a source item into the
scene imports and places it.

Plugin authors check their work with `agpu-assets conformance <plugin dir>`; the smallest complete example of both
roles is `editor-rs/crates/agpu-assets/tests/refplugin/Editor/ref-assets/main.py`.

## 3. Official libraries (in `libraries/` of this repository)

- `agpu-sources-folder`: a directory on disk as a source. The reference implementation of the contract.
- `agpu-unitypackage`: `.unitypackage` as a source (a gzip tar of GUID folders: `asset`, `asset.meta`, `pathname`),
  plus conversion of Unity materials / prefabs where it is meaningful.
- `agpu-importers-common`: FBX / OBJ / glTF models, PNG / JPG / TGA textures, WAV / OGG sounds into engine formats,
  using the converters the repository already has where they exist.
- `agpu-web-sources`: at least one real website with a public API and free-licence assets.
- `agpu-unreal`: Unreal packs. Hard (binary, version-dependent formats); route to investigate: an existing parser
  library from the .NET ecosystem through a C# plugin. Licence of marketplace content is per pack.

## Open questions (answer here as they are settled)

- Engine-native model / texture / sound formats and which converters exist: **answered by importers, 28 Nov**, see
  "What the engine loads" below.
- Multi-root GPU# compile: SETTLED (libraries). `GsProject.Load` takes extra roots (from `<project>/.sgpu/libraries.json`
  or `gsc --root <library>=<dir>`); library files are shown by full path; a type in two roots is one error naming both
  files. Hot reload: the runtime fingerprints the project's `Code/` only, so the resolver keeps a generated
  `Code/_libraries.gs` (hashes of the libraries' code) that a watcher rewrites on a library edit; the runtime change
  that removes the need is in CONTRACT.md, "Change requests". Details: `editor-rs/crates/agpu-project/README.md`.
- Whether `assets.lock` restore is fast enough to run on project open: yes for the check, measured 28 Nov on a
  scratch project with the folder source and the common importers (8 imported items, one of 300 MB; debug build):
  `asset status --offline` 0.97 s the first time (SHA-256 of 300 MB), under 10 ms after (the size + mtime cache);
  a full restore with an empty cache (fetch, import through two Python plugins, hash) 2.8 s, of which host start
  is about 0.3 s. So: check on open always, restore missing files on open in the background.

## What the engine loads (importers, 28 Nov; read from `src/scene`, `src/audio`, the examples and their tools)

There is no cooked asset format an importer must produce: the runtime reads interchange files directly and cooks into
its own cache at load. "Engine-native" therefore means the files below, referenced from `scene.json` / `project.json`
by a path relative to the scene file's folder.

| type | native file | how a scene refers to it | loader |
|---|---|---|---|
| model | **glTF 2.0: `.glb` or `.gltf`** (cgltf). Metres, +Y up, right-handed. Static meshes with one submesh per primitive (its material: base colour factor + texture, roughness / metallic factors, normal map, metallic-roughness (ORM) map, emissive factor + map, `KHR_materials_emissive_strength`); skins and animations (resampled into clips; entity key `"animation": { "clip", "speed", "loop" }`). Images embedded, data URI or external. No Draco / meshopt compression, no morph targets | `"meshes": [{ "name": "duck", "gltf": "models/Duck.glb", "node": "optional" }]`, then `"mesh": "duck"` on an entity | `src/scene/scene_mesh.c` |
| model | **Wavefront `.obj`**: positions, normals, UVs, polygons triangulated; **no `.mtl`** (one submesh, the entity's material) | `{ "name": "rock", "obj": "models/rock.obj" }` | same |
| model | **`.sgvg`** virtual geometry (paged cluster hierarchy) cooked from a GLB or OBJ by `tools/virtual-geometry/build.mjs` (rigid meshes only); optional, for very dense meshes | `"virtualGeometry"` block + mesh entry (see `tools/virtual-geometry/README.md`) | `src/scene/scene_vg.c` |
| texture | anything **stb_image** decodes: **PNG, JPG, TGA**, BMP, PSD (flat), GIF, HDR, PIC. Every material texture is resampled to 1024 x 1024 and block-compressed (BC1 / BC5) at load, cached under `<scene>/.sgpu/cache` by content hash. There is no compressed on-disk texture format to target (no KTX / DDS / Basis loader): an importer's job is "make it a PNG the loader reads", not compression | `"materials": [{ "name", "texture": "textures/red.png", ... }]`, or the images of a glTF material | `scene_mesh.c`, `scene_bc.c` |
| material | no file format: an entry of the scene's `"materials"` array: `color` (linear `[r,g,b,a]` or sRGB `"#rrggbb"`), `opacity`, `roughness`, `metallic`, `emissive`, `emissiveIntensity`, `texture` (base colour only), `unlit`, `alphaTest`, `translucent`, `twoSided`, `billboard`, `additive`. **Normal / ORM / emissive maps reach the renderer only through a glTF material**, not through a scene material | `"material": "red"` on an entity (overrides the glTF's) | `scene.c` `load_materials` |
| sound | **WAV, MP3, FLAC** (miniaudio's built-in decoders) and **OGG Vorbis** (`third_party/stb/stb_vorbis.c`, compiled into `audio.c` since 28 Nov by engine2; checked on chirp.ogg: 2 channels, 22050 Hz, 8820 frames). Opus in an Ogg file is not decoded: an importer turns it into `.wav`. `.sound` = an s&box-style JSON definition (files, volume, pitch, distance) | `project.json`: `"sgpu": { "events": { "sounds": ["sounds/a.wav", ...] } }`; GPU# `Sound.Play(index, ...)` | `src/audio/audio.c`, `audio_module.c` |

Converters that already exist in the repository (all are per-project scripts, none is a general tool):

- **FBX to GLB with ufbx** (C, MIT, pinned by commit and sha256, fetched and compiled on first use with the toolchain's
  `zig cc`): `examples/island-gs/tools/synty-set.mjs` holds the extractor source (`EXTRACT_SOURCE`: LOD0 static nodes,
  axis and unit conversion to metres +Y up, transforms baked, per-material parts, UVs, vertex colours, material names
  and texture file names as JSON on stdout) and a GLB writer; `examples/synty/tools/palm-city.mjs`,
  `examples/party/tools/synty-convert.mjs`, `examples/basedefense/tools/synty-convert.mjs` and
  `examples/palm-island/tools/import-assets.mjs` reuse that extractor. Static meshes only.
- **FBX to GLB with Blender** (`/Applications/Blender.app`, bpy, headless `-b --python`):
  `examples/frontier/tools/convert.py` (static), `examples/synty/tools/blender-character.py` and `blender-clip.py`
  (skinned characters and animation clips). Needs Blender installed; slow to start (seconds per run).
- **GLB / OBJ to `.sgvg`**: `tools/virtual-geometry/build.mjs` (C++ built with zig, meshoptimizer pinned).
- **Textures**: no tool; the Synty scripts copy TGA to PNG at 1024 px with their own code. **Sounds**: no converter;
  `examples/synty/tools/make-*.mjs` synthesise WAV files.
- The web export (`tools/web/export.mjs`) ships the same glb / png / wav files; nothing is transcoded for the web.

Running a project without a window (what the tests do): `build/sgpu-player <project dir> --headless --frames N
--screenshot out.png [--width W --height H]` (macOS: Metal through MoltenVK; under the build lock). A project that
only shows a scene needs `project.json` with an image pass that samples the `scene` channel plus
`"sgpu": { "scene": "scene.json" }` (`examples/scene-basic`, `examples/scene-gltf`).

Consequences for the importers (`libraries/agpu-importers-common`): a model import ends in a `.glb` (glTF passes
through after validation, with external images gathered beside it; FBX / OBJ / others are converted); a texture import
ends in a `.png` (PNG / JPG pass through; TGA and formats stb does not read are converted); a sound import ends in
`.wav` / `.mp3` / `.flac` / OGG Vorbis `.ogg` as they are (option `oggToWav`), Opus and others decoded to `.wav`; a material import ends in a small
`<name>.material.json` holding one scene material entry, which the editor merges into `scene.json` when it is used.
