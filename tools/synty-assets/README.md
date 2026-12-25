# Owned Synty asset catalog

Start here before making a custom prop or importing a model. The catalog records
owned source assets across projects; it does not copy, convert or extract them.
Use suitable Synty assets when available. If a needed asset is missing, tell
Shadow what is needed so another pack can be downloaded.

For editor UI artwork, see the inspected
[INTERFACE Modern Menus source guide](../../editor/MODERN_MENUS.md) and its
[selected runtime sprites](../../editor/assets/modern-menus/manifest.json).
This interface pack is cataloged separately from the model scanner below.

From the repository root:

```powershell
node tools/synty-assets/catalog.mjs packs
node tools/synty-assets/catalog.mjs search kitchen --pack office
node tools/synty-assets/catalog.mjs search bed --pack casino --paths
node tools/synty-assets/catalog.mjs search --category furniture.storage --limit 50
node tools/synty-assets/catalog.mjs search shower --json
node tools/synty-assets/catalog.mjs categories
```

Search defaults to models and excludes collision-only models. Words match token
prefixes as an AND query against names, packs, categories and room tags (`bed`
finds `bedside`; `oven` does not find `governor`). Use `--kind all` to
include textures, materials, Unity prefabs/resources, animations, audio and
documents. `--offset` and `--limit` page results. `show ASSET_ID` prints all source
variants plus the pack's material lists and texture directories. `--paths` prefers
standard FBX over Unreal FBX, GLB and OBJ; inspect alternate sources when necessary.

## Refresh after downloading packs

Extract each source ZIP into its own directory named after the archive, then run:

```powershell
node tools/synty-assets/catalog.mjs build
node tools/synty-assets/catalog.mjs verify
```

The source root defaults to `SYNTY_SOURCE_DIR`, then the current account's
`Downloads`. Override it with `--root DIRECTORY`; use the same root when querying
absolute paths. `--catalog FILE` allows a separate inventory. The generated JSON
contains only paths relative to that source root, not account-specific home paths.

Packs are identified by top-level `POLYGON_`, `SIDEKICK_`, `SIMPLE_` or `Synty_`
directories. Nested legacy pack directories remain part of the source path.
Named assets are grouped within a pack and resource kind; their `sources` retain
every format/path variant, including duplicate FBX/OBJ and Unreal exports.
Three-dimensional model names are not assumed unique across packs.

Unity packages are read as streaming gzip/tar archives. Their source records name
the archive, original Unity asset path and exact tar member. They are indexed
without extraction; `--paths` returns an archive/member reference for these.

Unextracted source ZIPs are listed in `unresolvedArchives`. Loose generic
`FBX`, `Textures`, `SourceFiles` and `Unsupported` directories are listed in
`ambiguousRoots`, but are not mixed into a pack: different Synty ZIPs reuse those
names and can overwrite each other. Extract into dedicated directories to retain
reliable provenance. Archives plus extracted copies are not counted twice.

`verify` checks unique IDs, safe relative paths, file existence and current file
sizes. Archive members were checked while reading the package during `build`;
verification checks that their archive exists and their stored member references
are complete. Rebuild to reread changed archive contents.

## Converting packs into models the engine loads

`import.py` does a whole folder of packs at once: it unpacks the source ZIPs, converts every model, and writes the
catalog with sizes and pictures into that folder (licensed content: keep it outside the repository).

```powershell
python -m venv .toolchain/importers
.toolchain/importers/Scripts/python -m pip install trimesh==4.4.9 numpy pillow pyyaml
python libraries/agpu-importers-common/Editor/common-importers/native/build.py    # the FBX reader, once
.toolchain/importers/Scripts/python tools/synty-assets/import.py --root ../Synty
```

It writes `models/<pack>/*.glb` (metres, +Y up, one shared `textures/` a pack), `models.json` (the converted models, one a
line: category, file, size, triangles, where its picture is), `previews/*.png` (labelled sheets rendered by the engine) and
`catalog.json` (everything, for the commands above: `--root ../Synty --catalog ../Synty/catalog.json`). Models already there
are kept: `--force` converts them again, `--only TEXT` tries a few without touching the catalog.

- POLYGON source packs: textures come from the pack's `MaterialList`. Props of older packs are in metres in files that say
  centimetres; a pack like that is noticed by its middle size and corrected. Effect materials (water, glass, flames,
  ghosts) are approximations of Synty's shaders.
- SIDEKICK Unity packages: each ready character is put together from its `.sk` recipe. Parts that belong to a pack which
  isn't there are replaced by the plain human ones or left out (its `notes` say so); body shape sliders are not applied, and
  bones for swinging cloth are folded into the body's. No clips come with these packs. Other Unity packages are catalogued only.
- The engine's automatic level of detail mixes the colours of swatch textures: detailed models crumple once they are under
  30% of the screen's height. Set `"sgpu": { "lod": { "enabled": false } }`, or lower its `screen` heights, in games that use these.

## The second source root

Packs also live in `D:/Survival` (the Apocalypse, Wasteland, Woodland, City, Construction, Nightclubs and Snow Kit
packs, among others). They have an inventory of their own; pass both options when building, verifying or searching it:

```powershell
node tools/synty-assets/catalog.mjs build --root D:/Survival --catalog tools/synty-assets/catalog-survival.json
node tools/synty-assets/catalog.mjs search disco --root D:/Survival --catalog tools/synty-assets/catalog-survival.json
```

A build writes its summary beside its catalog under the matching name (`summary-survival.json`).

## Everything in one file

`all-assets.json` lists every asset of both roots: `node tools/synty-assets/all.mjs` merges the two inventories
(a pack downloaded twice is one pack; paths are `<root name>:<path under that root>`, the roots named at the top of the
file). Run it after rebuilding either inventory.

## The index to read

`all-assets-condensed.md` (written by `all.mjs` too) is every model by name, short enough to read a pack at a time: no
collision or LOD copies, numbered variants as one entry with their count (`Bar_Glass*12`), a line per pack and type.
Read the packs a job draws on before choosing props; look the chosen ones up in `all-assets.json` for their paths.

## Files and limits

- `catalog.json`: compact complete asset records and pack import context.
- `summary.json`: readable pack counts, categories and extraction warnings.
- `catalog.mjs`: dependency-free Node generator and search CLI.

Categories and room tags are filename heuristics, not visual approval. For example,
a military bed, a hospital bed and a hotel bed may all match `bed`; inspect the
model and its dimensions before choosing it. Source bounds, material appearance,
collision quality and licensing terms are not inferred by this catalog. Material
lists/texture directories are supplied as import context, not a claim that every
texture in that directory belongs to each model. Rebuild after new downloads;
search reads the saved inventory rather than silently rescanning the disk.
FBX scenes can also contain detached doors, drawers or inserts in exploded poses;
inspect their nodes and assembly intent instead of treating the full-file bounds
as the dimensions of one assembled furnishing.
