---
name: editor-tool
description: Make or change a tool for the A&GPU editor (a panel, generator, importer, asset source or helper service) in Python, TypeScript, C#, Lua, Rust, Go or Java, as part of a project's Editor/ or as a library many projects use. Use it whenever the task is an editor tool, plugin, panel, editor extension or library, adding a package to one, moving a tool between Editor/ and a library, or finding out why one doesn't load.
---

# Editor tools

A tool is a folder of **parts**. A part is one piece in one language; parts call each other over the editor's bus. Use
the best package for each job, whatever its ecosystem: that is the point of the system.

## Where it goes

| | Folder | Loads in |
|---|---|---|
| One game's own editor code | `<project>/Editor/<part>/` | that project |
| A whole tool in one project | `<project>/Editor/<tool>/<part>/`, or a library copied to `Editor/<tool>/` | that project, without being listed |
| A library | `~/.agpu/libraries/<name>/`, or `libraries/<name>/` here (shipped with the engine) | projects that list it |

A library is `agpu.json` + `Editor/<part>/` + `Code/` (game code) + `Assets/`, all optional but the first. A project
turns it on by name: `agpu.json` -> `"libraries": ["world-builder"]`. The nearest copy wins: the project's `Editor/`,
its `Libraries/`, the `libraryFolders` of `~/.agpu/settings.json`, `~/.agpu/libraries`, the shipped ones.

`agpu library new|add|remove|move|always`, `agpu library list`, `agpu shelf` (editor-rs/target/debug/agpu) do all of it
from a shell; the Libraries panel does it in the editor. `AGPU_HOME` moves `~/.agpu`: **set it in every test.**

## A part

`plugin.json` beside the code. `host` says what runs it (a key of `editor-rs/hosts/hosts.json`): python, node, dotnet,
lua, rust, go, jvm.

```json
{ "id": "panel", "host": "python", "name": "My Tool", "version": "0.1.0", "entry": "main.py",
  "capabilities": ["scene.read", "scene.write"],
  "views":    [{ "id": "main", "title": "My Tool", "dock": "right" }],
  "commands": [{ "id": "mytool.build", "title": "My Tool: Build" }],
  "provides": [{ "service": "shapes", "methods": ["make"], "export": true }],
  "uses":     ["other-tool/surfaces"] }
```

- `call("shapes", ...)` is always a part of the same tool and needs no `uses`. `call("other-tool/surfaces", ...)` is
  another tool's: list it in `uses`, and it has to say `"export": true`. Nothing is ever picked silently.
- On the bus a library's part is `<tool>/<id>`. Don't write that id into the code: `plugin.id` has it
  (`editor.commands.run("view.show.%s/main" % plugin.id)`).
- Every tool has its own process per language, so its packages and crashes are its own.
- Component types (`Code/`) and command ids are global. Two libraries that need the same component share a library
  (`walker` is one); they can't both declare it.

## Packages

Pin them in the ecosystem's own lock file. The editor installs them before the part first runs, and again when the lock
changes; there is no setup script.

| Host | Files | Change them with |
|---|---|---|
| python (3.9) | `pyproject.toml`, `requirements.lock` | `python3 editor-rs/hosts/python/deps.py lock <part>` |
| node | `package.json`, `package-lock.json` | `npm install <x>` (installed with `--ignore-scripts`) |
| lua | `*.rockspec`, `luarocks.lock` | `luarocks --tree <scratch folder> make --pin` (drop the `lua =` line it writes) |
| rust | `Cargo.toml` (`agpu-editor-sdk = "0.2"`, package name = part id, `[workspace]`), `Cargo.lock` | `cargo add` |
| go | `go.mod`, `go.sum` | `go get` |
| dotnet, jvm | `.csproj` + `packages.lock.json`, Gradle | the usual tools |

Before choosing a package, check that it exists, its licence, and that it runs on Python 3.9 / Node 24. npm packages made
for browsers often need `self` / `window` shims (libraries/world-builder/Editor/streets-and-roofs is an example). Run
`npm audit`. `agpu cache <part folder>` prints where a part's packages and build output are.

## Writing it

- **Conduct from one part.** Usually Python holds the panel and calls the others. Read
  `libraries/material-lab/Editor/panel/main.py` first; `world-builder` is the five-language one.
- **A bus call may take 10 s.** Longer work: return at once, work on a thread, write a file or publish a topic when done.
  Big data goes through files, not messages.
- **Compiled parts may still be building** the first time: retry on `unavailable` (see `call()` in the panels).
- **Change the scene with `scene.replace_generated`**: one step of undo, replaces only what your tool made (`by`), leaves
  the rest. `ensure` adds a thing that is nobody's (a player), `assign` gives other things a mesh, material or component.
  Never rewrite scene.json.
- **The scene is the only record of what is in the scene.** A list kept beside it comes back after undo and after closing
  without saving. Keep only what can't be read from the scene, and give each version its own name so undo finds it.
- **New content, new file name.** The engine keeps textures and meshes by name. Keep the last few builds' files: undo
  brings them back. Write under `generated/<tool>/`, and prune only there.
- **Write only into the project.** The tool's own folder is shared by every project. Ship a default (`Town.rules`), read
  the project's own when there is one. `plugin.cache_dir` is for downloads.
- **Bumps and roughness show only on things a component draws** (`Lighting.Standard`, see `Matter.gs`).
- Cap triangles: a tree of 20,000 in a forest of 2,000 is a slideshow. LOD is per project (`sgpu.lod`).
- Outside services: say what is sent, send nothing personal, use a generic client name, keep every answer, show the
  credit their licence asks for.

## How it should feel

One panel that a person understands without reading. Show the thing being made, large. Few options, only those that
apply now, named for what they do to the result. A live preview while a slider moves, one button for the slow part, undo
for everything. Plain words in errors. No labels about the technology.

## Testing

1. `agpu-bus run <project>` starts every host and prints each panel; build errors show here. `agpu-bus play <project>
   "<plugin>/<view>/<id>:<kind>:<json>" wait:2000 show` presses things without a window. It has no `scene.camera` and
   doesn't save. Rebuild it with `cargo build -p agpu-busd` (not `-p agpu-bus`, which is only the library).
2. In the editor, in the background: `editor-rs/tools/shoot.py OUT 20,40 -- <project> --writable --background --size
   1500x930 --script "6:ui:<plugin>/main/<id>:change:1;12:drop:50%,40%:<file>;30:command:editor.undo;45:quit"`, with
   `AGPU_HOME`, `AGPU_DATA_DIR` in a scratch folder and `SGPU_AUDIO_BACKEND=null SGPU_AUDIO_SILENT=1`. **Look at the
   picture.** `quit` must come within 8 s of the last shot.
3. Test on a **copy** of the project, never on one a person may have open (`pgrep -f debug/agpu-editor`). Copy without
   `bin/` and `obj/`: they point back at the original.
4. Check that the build succeeded before trusting a run: a failed build leaves the old program in place.
5. Test through the real path. A test that calls your handler directly proves nothing about what comes before it.
6. Always: undo; an empty project; two tools in one project; the thing pressed twice quickly; no network; bad input.
7. Measure what you claim (heights against the source, triangles, ms) and say what you did not try.

## When it doesn't load

- Not in the panel list: `agpu library list --project <p>` (is it on, which copy, what it hides), then the Hosts panel.
- "`host` is missing": plugin.json needs `host`.
- "no part of this tool provides ...": it is another tool's; call it by `<tool>/<service>` and list it in `uses`.
- "setting up ... failed": the package manager's own message follows. Delete the folder `agpu cache <part>` names to
  start over.
- A type declared in two roots: two libraries bring the same component.

Reference: `editor-rs/CONTRACT.md` (protocol, methods, widgets), `editor-rs/sdk/<language>/README.md`,
`editor-rs/crates/agpu-project/README.md` (libraries).
