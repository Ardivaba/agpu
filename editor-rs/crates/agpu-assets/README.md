# agpu-assets: asset sources, importers, the lock and the export set

The central system of `docs/libraries-and-asset-sources.md` section 2, headless: a library (`agpu_assets`) used by the
editor and the command line `agpu-assets`. Owner: **sources**. The contract with plugins is in
`editor-rs/CONTRACT.md`, "Asset sources and importers (v0.1)".

A plugin in any of the seven languages offers a **source kind** (something to browse: a folder, a `.unitypackage`,
a website) or an **importer** (one foreign format into engine files). A project **mounts** sources in `agpu.json`.
Nothing enters the project until an item is imported; `assets.lock` records where every imported file came from;
`asset restore` makes them again; the export set ships only what the scenes use.

## Build, test, run

Through the team's build lock, from `editor-rs/`:

```sh
L="lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock"
$L cargo build -j 4 -p agpu-assets          # target/debug/agpu-assets
$L cargo test  -j 4 -p agpu-assets          # 1 s: unit tests, the pipeline in process, the pipeline on the real bus

$L target/debug/agpu-assets source kinds   <project>
$L target/debug/agpu-assets source add     <project> <kind> <location> [id] [--option k=v] [--license ID] [--no-check]
$L target/debug/agpu-assets source list    <project>
$L target/debug/agpu-assets source browse  <project> <id> [path] [query] [--types a,b] [--limit n] [--cursor c]
$L target/debug/agpu-assets source describe|thumbnail <project> <id> <item id>
$L target/debug/agpu-assets source remove  <project> <id> [--purge] [--force]
$L target/debug/agpu-assets asset import   <project> <source id> <item id>... [--option k=v] [--force]
$L target/debug/agpu-assets asset reimport <project> [path | source id] [--force]
$L target/debug/agpu-assets asset restore  <project> [--force]
$L target/debug/agpu-assets asset status   <project> [--check-sources]
$L target/debug/agpu-assets asset where    <project> <path>
$L target/debug/agpu-assets asset remove   <project> <path> | <source id> <item id> [--force]
   target/debug/agpu-assets export-set     <project> [--files | --left-out | --attribution]     # starts no host
$L target/debug/agpu-assets conformance    <plugin dir> [--location L] [--fixture dir] [--eco E] [--verbose]
```

Everywhere: `--json`, `--verbose`, `--trace`, `--hosts <hosts.json>`, `--cache <dir>`, `--offline` (no hosts: what the
files say). Exit codes: 0 fine, 1 something failed or is not ok, 2 bad usage. Commands that talk to a source start
the hosts of the plugins that declare `assetSources` or `importers` (the project's `Editor/` and its libraries'),
and only those: a project's other plugins stay down.

In the editor the same operations are command lines (`commands.rs`): `source.kinds`, `source.list`,
`source.add <kind> <location> [id]`, `source.remove <id> [purge]`, `source.browse <id> [path] [query]`,
`asset.import <source id> <item id>...`, `asset.reimport [path | source id] [force]`, `asset.restore [force]`,
`asset.status [check]`, `asset.where <path>`, `asset.unimport <path> [force]`, `export.set`; each answers JSON.
(`asset.import <file paths>` is the asset browser's own; `commands::handles` tells them apart by the first argument.)

## Files

| file | what |
|---|---|
| `src/contract.rs` | the contract's words as types (`Item`, `Listing`, `License`, `KindDecl`, `ImporterDecl`) and `Backend`: plugins + `call(service, method, params)` |
| `src/registry.rs` | `Registry`: offers, mounts, browse, thumbnails, import, reimport, restore, status, provenance, removal; pending jobs, progress, cancel |
| `src/lock.rs` | `assets.lock` |
| `src/hash.rs` | SHA-256 streamed in 1 MiB pieces; `HashCache` by size + modified time (`<project>/.sgpu/assets/hashes.json`) |
| `src/project_file.rs` | the only place that touches `agpu.json` (through `crates/agpu-project`, owned by **libraries**): `sources`, `importers`, `export` |
| `src/export.rs` | the export set |
| `src/index.rs` | NOT here: the reference index is `crates/agpu-editor/src/assets/index.rs` (owner: **assets**), compiled into this crate by path. One index for the browser's "Used by" and for the export set |
| `src/hub.rs` | `Backend` for `agpu_bus::Hub`; `start_hub` for tools |
| `src/sources.rs` | `Sources`: the registry for a UI thread (requests return at once, `poll()` once a frame) |
| `src/commands.rs` | the operations as command lines with JSON answers |
| `src/conformance.rs` | the conformance run for plugin authors |
| `tests/common/mod.rs` | the reference source + importer in process (a folder of text files; an importer that upper-cases them) |
| `tests/refplugin/` | the same two as a bus plugin (Python, the hub's reference host), with its fixture: the example to copy |
| `tests/pipeline.rs`, `tests/bus.rs` | the whole pipeline in process / over the real bus, and conformance of the reference plugin |

## What is where on disk

- `<project>/agpu.json`: `"sources": [{id, kind, location, options?, license?}]`, `"importers": {"<format>":
  "<plugin id>/<importer id>" | "copy"}`, `"export": {"include": [pattern], "exclude": [pattern]}`.
- `<project>/assets.lock`: one entry per imported item: the mount (id, kind, location as written), the item (id,
  name, path, type), `requested` (false = came in as a dependency), `dependsOn`, the source's `revision`, the
  licence, the raw files (path, format, role, SHA-256, size, importer + version), the importer options, the produced
  files (project path, type, SHA-256, size, `main`). Sorted, pretty JSON: it diffs. Commit it; the imported files
  under `Assets/<source id>/` may stay out of git.
- `<project>/Assets/<source id>/<item path>/<files>`: what importers produced.
- `<project>/.sgpu/assets/`: the hash cache; a staging folder while an import runs.
- The per-user cache (`AGPU_CACHE_DIR`, else `~/Library/Caches/agpu`; `Config::with_cache` in tests), per mount
  `sources/<hash of kind + location>/`: `raw/<item>/` (the fetched files, kept: a restore whose raw files are still
  there asks the source nothing), `thumbs/`, `listings/` (the last answer of every listing, served with
  `cached: true` when the source cannot be reached), `plugin/` (the plugin's own scratch: the `cache` of `open`).
  A new `revision` of the source empties `thumbs` and `listings`. Safe to delete.

## How an import runs

`describe` the asked items and everything they depend on (dependencies first; a cycle is cut with a warning) ->
skip what is already imported and intact -> ONE `fetch` of the rest into the cache -> per item: pick the importer
of each main raw file (the project's override, else the highest `priority` for the exact format, else for the part
after the format's last dot, else the built-in `copy`), `import` into a staging folder with `siblings` and `deps`
-> refuse to overwrite another item's file, a file no import made, or an edited file (unless `--force`) -> move
into `Assets/<source id>/<item path>/` -> hash -> the lock entry, saved item by item. One item failing does not stop
the others; whatever depends on it fails with it.

States (`asset status`, `Status.state`): `ok`; `missing` (a produced file is gone: restore brings it back);
`edited` (a produced file differs from the lock: restore and reimport keep it unless forced); `source-missing` (the
mount is gone from agpu.json, its path does not exist, or no running plugin offers its kind); `source-changed`
(`--check-sources`: the source's revision differs from the lock's; or at restore: the fetched raw files differ);
`importer-changed` (another importer or version would handle the raw file now). Restore replays the lock: the same
raw files (by hash), the same importers by name, nothing recorded; a changed source is NOT restored silently
(`source-changed`: reimport takes the new content), and a restored file that is not byte-identical to the lock is
reported under `differs`.

## The export set

`export_set(project)`: the reference index followed forward from `project.json`, the scene the game starts in (every
scene file when there is no project.json) and every GPU# source; plus the other files of an imported item that
ships; plus `export.include` patterns; minus `export.exclude`. `left_out` lists the rest with a reason: `unused`
(an asset or an imported file nothing reaches), `not-game` (editor plugins, notes, agpu.json, assets.lock),
`excluded`. `attribution`: per source and licence, the items that ship (the credits). Warnings: a shipped asset
whose licence says `redistributable: false`; an imported file that is not in the project (run restore first); a
referenced file an exclude pattern removes.

Wired into the web export as an opt-in: `node tools/web/export.mjs --game <dir> --only <list>` ships only the listed
game files plus the game's dot folders (`.sgpu/cache`); the list is `agpu-assets export-set <dir> --files`.
Without `--only` the export is unchanged (everything in the folder).

## Embedding (the editor)

```rust
let sources = agpu_assets::Sources::start(agpu_assets::Config::new(project), hub /* Arc<agpu_bus::Hub> */);
let request = sources.browse("city-pack", "Models", None, None);      // also refresh, thumbnail, import, status,
for event in sources.poll() { .. }                                    // reimport, restore, command(line), cancel
```

`SourceEvent`: `Sources`, `Listing`, `Thumbnail`, `Progress`, `Imported`, `Restored`, `Status`, `Command`, `Failed`.
Progress objects also go to the bus topic `assets/progress`. A tool without a UI uses `Registry` directly (blocking).

## Conformance for plugin authors

`agpu-assets conformance <plugin dir>` starts the plugin's host alone on a scratch project and checks each declared
kind (open, licence shape, the whole listing: ids unique, types, formats; paging with `limit: 1`; query; types;
describe and its dependencies; unknown id -> `not-found`; thumbnail is a PNG / JPEG under `into`; fetch: only the
asked ids, one `main` per item, files under `into`; a closed handle -> `not-found`; ids and revision stable after
opening again; a missing location -> `unavailable`) and each importer per format (declaration; probe accepts the
fixture; probe answers `{ok}` for noise; import writes under `into` and names types; the raw folder is untouched; a
missing file is an error). Warnings, not failures: output that differs between two runs, files not named after the
item. The fixture comes from `--location` / `--fixture`, or from `"conformance"` members in plugin.json (see
CONTRACT.md). The reference plugin passes 28 / 28.

## Not done

- Importer options have no per-project home yet: they are per import call (`--option`), recorded in the lock and
  reused by reimport / restore.
- `source-changed` without a `revision` from the source is only found at restore / reimport (raw hashes), not by
  `status`. With a source revision but no per-item revision, a change anywhere in the source marks all its
  imported items until they are re-imported.
- Verified with real plugins (28 Nov, scratch project, `libraries/agpu-sources-folder` + `agpu-importers-common`
  through agpu.json `libraries`): mount, browse, describe, thumbnail, import of a .gltf with its .bin, an .obj with
  .mtl + texture, a .wav, a .png and a 300 MB file; where; status; export set (the scene's one .glb ships, seven
  imported files are left out); delete `Assets/` + the cache and restore (8 items, 2.8 s); change detection;
  reimport; unmount. Hashing: 300 MB in 0.97 s cold, under 10 ms warm.
- Removing a dependency does not offer to remove now-orphaned dependencies (`requested: false` with no dependents).
- The export set follows the index, then adds what the runtime reads by itself (the GPU# cache key's inputs: every
  `.gs` / `.gsx` / `.glsl` / `.css` of the components folder, `ProjectSettings/Input.config`;
  `component-ids.json`) and what shipped files name outside the index (`#include` of a `.glsl`; strings of a
  `.json` / `.scene` / `.gltf` / `.sound`, so also a `.material.json`'s texture and `data:` channels; a `.glb`'s
  external images and buffers; a sound under another of wav / mp3 / flac / ogg). `why` says which rule shipped a
  file. Not seen: paths built at run time, and files the runtime finds by convention beside another one (for
  example `<x>.sgvg.materials.json`, if it reads those): use `export.include`.
- The native (Windows builder) packaging is not wired; the web export is, opt-in.
- A watcher: nothing re-checks states by itself; the editor asks (`status`) when it wants.
