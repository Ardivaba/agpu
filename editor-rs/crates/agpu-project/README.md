# agpu-project: `agpu.json`, libraries, the resolver, the `agpu` command line

Section 1 of `docs/libraries-and-asset-sources.md`. A library is a folder many projects use: game code in `Code/`,
editor plugins in `Editor/`, assets in `Assets/`, described by an `agpu.json`. A project names the libraries it uses
in its own `agpu.json`; this crate finds their folders. One dependency (`serde_json`), no GUI, no network of its own
(`git` is run for `git:` libraries).

## Build, test, run

From `editor-rs/`, every command through the team's build lock:

```sh
L="lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock"
$L cargo build -j 4 -p agpu-project           # target/debug/agpu
$L cargo test  -j 4 -p agpu-project           # 7 unit + 9 integration tests, 4 s
$L node ../tests/libraries/run.mjs            # game code from a library in the real player: run, errors, reload, git (21 checks)
```

The tests never touch the per-user cache or the network: each one works in its own folder under `$TMPDIR` with its
own cache folder and local bare git repositories.

## The command line (for agents and scripts)

```
agpu library add <name | path:folder>   add to agpu.json and resolve
agpu library new <name>             make ~/.agpu/libraries/<name> and add it
agpu library move <name>            make the project's Editor/<name>/ a library of this machine
agpu library always <name> on|off   load its editor half in every project
agpu shelf                          every library of this machine, and where it comes from
agpu cache <part folder>            where that part's packages and build output are
agpu library remove <name>
agpu library update [name]          look up git revisions again, pin the newest
agpu library list                   every resolved library: source, revision, folder, components, plugins, sources, importers
agpu resolve                        fetch what is missing, write agpu.lock, .sgpu/libraries.json, Code/_libraries.gs
agpu resolve --watch                then follow the Code/ of path: libraries (hot reload of library game code)

--project <folder>   default: the current folder; a relative `path:` is relative to the project folder
--json               the state after the command as JSON ({ok, project, libraries: [...], errors, error?})
--offline            never run git
--cache <folder>     where git libraries are kept (default: AGPU_LIBRARIES_DIR, else the per-user folder)
```

Exit codes: 0 done, 1 failed (the reason on stderr, or in `errors` with `--json`), 2 bad usage.

## Files

| file | what | commit it? |
|---|---|---|
| `agpu.json` | the project or library: `name`, `version`, `description`, `license`, `libraries`, and for projects `sources` and `importers` (owned by the asset-source registry). Shape: the design document | yes |
| `agpu.lock` | every library of the project, direct and transitive: `name`, `source` (as written), `rev` (the commit of a `git:` library), `hash` (`sha256:` of its files), `version`, `requiredBy` | yes |
| `.sgpu/libraries.json` | generated on every resolve: the absolute `dir`, `code`, `editor`, `assets` folders of each library, for tools that are not Rust (the GPU# compiler reads it) | no |
| `Code/_libraries.gs` | generated: comments only, one line per library with the hash of its GPU# code (see "Game code") | no |

A project without `agpu.json` resolves to no libraries and nothing is written into it.

## Where a library is found

`"libraries": ["name", ...]`, or `{"name": "*"}`: by name, the nearest copy wins (src/shelf.rs):

1. `<project>/Editor/<name>/` with an agpu.json. What is in `Editor/` is on without being listed.
2. `<project>/Libraries/<name>/`
3. `<folder>/<name>/` for each of `libraryFolders` in `~/.agpu/settings.json`
4. `~/.agpu/libraries/<name>/`
5. the engine's `libraries/<name>/` (`AGPU_SHIPPED_LIBRARIES`)

`Editor/<name>/` holding only parts (no agpu.json) replaces just the library's editor half; its `Code/` and `Assets/`
still come from the library. `Library.place` says where it came from, `hides` which copies it hides. One that is nowhere
is in `Resolution.missing`, and the rest of the project works. `alwaysOn` of settings.json adds a library's editor half
to every project, never its game code: a game must not depend on one person's settings.

## Resolution

- `path:<folder>`: relative to the folder of the `agpu.json` that says it, absolute, or `~/`. Used in place.
- `git:<url>[#<tag | branch | commit>]`: cloned, the files (without `.git`) moved to `<cache>/<name>/<commit>/`.
  The cache is `AGPU_LIBRARIES_DIR`, else `~/Library/Application Support/agpu/libraries` (macOS),
  `%APPDATA%\agpu\libraries`, `$XDG_DATA_HOME/agpu/libraries`. A library in the lock with the same `source` text
  keeps its commit: no git is run when that commit is in the cache; an empty cache fetches the pinned commit again
  and checks it against the locked hash. `library update` ignores the pin.
- The key in `libraries` must be the `name` in the library's own `agpu.json` (lowercase letters, digits, `.`, `_`,
  `-`).
- Libraries of libraries resolve the same way. A library required twice is one library when both requirements mean
  the same thing (the same folder for `path:`, the same text for `git:`); otherwise the resolve fails with
  ``library `x` is required in two versions: `git:u#v1` by `game` and `git:u#v2` by `top` ``.
- A failed resolve writes no lock (the old pins stay) and reports every problem, not the first one.

## The API

```rust
let resolution = agpu_project::resolve(project_dir);             // default options; never panics
resolution.libraries                                              // Vec<Library {name, version, dir, spec, rev, hash, required_by, direct, uses}>
resolution.errors                                                 // Vec<String>; into_result() joins them
resolution.editor_roots()                                         // [(library, <dir>/Editor)]: what the bus scans
resolution.code_roots()                                           // [(library, <dir>/Code)]: what the GPU# compiler adds

agpu_project::resolve_with(dir, &Options { cache_dir, update, offline, write })

let mut file = agpu_project::ProjectFile::load(dir)?;             // a missing file is an empty document
file.libraries(); file.set_library(name, &spec); file.remove_library(name);
file.sources(); file.add_source(mount)?; file.set_source(mount); file.remove_source(id);
file.importers(); file.set_importer("fbx", Some("service"));
file.save()?;                                                     // member order and unknown members are kept

// what the editor's palette commands and its Libraries panel call
agpu_project::run_command(dir, "library.add", &["path:../lib"], &options) -> Result<String, String>
agpu_project::COMMANDS                                            // [(id, title)]: library.add remove update list resolve
agpu_project::list(dir, &options) -> Listing { rows: [Row { library, contributions: {components, plugins, assets} }], errors }
agpu_project::CodeWatch::start(dir, &options, interval)           // follows path: libraries' Code/; poll() -> [WatchEvent]
```

## Editor parts

`agpu_bus::discover(project)` (so `Hub::start`, `agpu-bus run / play / call`, the editor) reads the parts of
`<project>/Editor`, then those of every tool: the resolved libraries and the whole tools in `Editor/<tool>/`. A part is
a folder with a `plugin.json` that says its `host`. A tool's part is `<tool>/<plugin.json id>` on the bus; `{id}` in
hosts.json stays the bare id. Each tool has its own host processes; services are its own unless exported.

Packages and build output of a tool are in `shelf::part_cache` (`~/.agpu/cache/parts/<owner>-<hash>`, one per `Editor/`
folder; `agpu cache <part>` prints it). hosts.json says what is installed (`setup`) and when.

## Game code

The GPU# compiler (`tools/gsharp`) compiles the project's `Code/` and every library's `Code/` as one compilation:
`gsc <Code> --out <dir> --project <project>` reads `<project>/.sgpu/libraries.json` (or takes `--root
<library>=<dir>`, `--no-libraries`; the server request takes `"roots"`). A library file is shown by its full path in
diagnostics; a type declared in two roots is one error naming both files. A library's `Code/` holds GPU# (`.gs`,
`.gsx`, `.css`); a hand-written `.glsl` component in a library is skipped with a warning.

The runtime (`src/components/comp_gsharp.c`) decides when to compile from a hash of the project's `Code/` only.
Until it hashes the library roots too (change request in `CONTRACT.md`), the resolver writes
`<project>/Code/_libraries.gs`: comments with the hash of each library's code. A library edit changes that file, the
runtime sees a changed `Code/` and recompiles, and gsc compiles the library with it. Who rewrites it: every resolve,
and `CodeWatch` (the editor starts one per open project; headless: `agpu resolve --watch`). It also makes a project
whose only components come from a library compile at all (the runtime skips GPU# when `Code/` has no `.gs`).

## Example

`libraries/hello-library` (component `Pulse` + shared `HelloMath`, a Python plugin `hello-notes`, a Go plugin
`hello-stamp`, an asset) and `examples/library-demo` (uses it by `path:`; its own `Echo` component reads the
library's `Pulse`):

```sh
$L target/debug/agpu library list --project ../examples/library-demo
$L target/debug/agpu-bus run ../examples/library-demo           # both library plugins, as hello-library/<id>
$L ../build/sgpu-player ../examples/library-demo --headless --frames 120 --tools ../.toolchain --dump-components /tmp/d.json
```
