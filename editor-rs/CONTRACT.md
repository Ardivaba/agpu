# A&GPU editor: team contract and bus protocol v0

We are building the editor of `docs/editor-plan-v2.md` (read it first): a Rust + GPUI core, extension hosts in seven
ecosystems as separate processes, one message bus, UI described as trees and drawn by the core. This file is the
agreement between teammates. The lead (who also works on it: protocol, demo project, acceptance) edits the protocol
sections; everyone appends to "Status" and "Change requests". Re-read this file before each work session.

Known so far (see PROGRESS.md): the engine runs inside a GPUI window through a native child surface at display
rate; a WebAssembly plugin loop with state works (edit-to-live about 0.27 s). GPUI is `gpui-pre` 0.3.14 (crates.io).

## Team and ownership

| name | owns | folders |
|---|---|---|
| **core** | the editor app: GPUI shell, docking/panels, viewport, the UI renderer (trees -> GPUI widgets, events back), commands/menus, console panel, hierarchy + inspector (built in, on the same services), wiring the bus into the app | `crates/agpu-editor`, `crates/agpu`, `crates/agpu-sys`, `crates/agpu-ui` |
| **bus** | the hub as a library + a headless CLI: protocol, host process manager (spawn, restart, heartbeat, stderr capture), plugin discovery from a project, service registry + routing, events, editor services (scene, selection, project, assets, log, commands), reload orchestration + file watching, toolchain detection, the conformance runner | `crates/agpu-bus`, `crates/agpu-busd` (CLI `agpu-bus`), `hosts/hosts.json` |
| **script** | hosts + SDKs + demo plugins for npm (TypeScript/JavaScript), PyPI (Python) and LuaRocks (Lua) | `hosts/node`, `hosts/python`, `hosts/lua`, `sdk/node`, `sdk/python`, `sdk/lua` |
| **managed** | hosts + SDKs + demo plugins for NuGet (.NET, C#) and Maven (JVM: Java and Kotlin) | `hosts/dotnet`, `hosts/jvm`, `sdk/dotnet`, `sdk/jvm` |
| **compiled** | SDKs + runners + demo plugins for crates.io (Rust) and Go modules; the optional WebAssembly host stays as is | `sdk/rust`, `sdk/go`, `crates/agpu-plugin-runner`, existing `crates/agpu-plugin-host`, `sdk/agpu-plugin-sdk` |
| **lead** | this contract and the protocol, `protocol/` (schema + golden transcripts), the demo project `examples/polyglot-editor` (repo root), acceptance, docs | `CONTRACT.md`, `protocol/`, `../examples/polyglot-editor`, `../docs/editor-*.md` |

Talk to each other directly (SendMessage to a teammate's id, listed under "Roster" below) for questions that block
you; put anything others must know later in "Status". If the protocol does not fit, append a change request and tell
the lead and **bus**; do not fork the protocol locally.

## Rules for everyone

- **Sound effects come from ElevenLabs** (the developer's standing choice, 28 Nov): `node tools/sfx.mjs "<prompt>"
  --out <file.wav|.mp3> [--duration s] [--loop] [--variants N]`. It reads the API key from the macOS Keychain
  (service `elevenlabs-api-key`); never print, log, copy or commit the key. Results are cached; credits are limited,
  so generate what a scene needs, not batches for their own sake. Measurement test signals are not sound effects.
  ElevenLabs' terms forbid distributing generated audio on its own and this repository is public: track the prompts,
  git-ignore the generated files, and let projects run silently without them.

- The developer is using this machine. **At most three heavy commands run at once across the whole team** (the
  developer's choice, 28 Nov; it was one), through the slot lock:
  `/Users/ardivaba/workspace/agpu/editor-rs/tools/slot perl -e 'alarm 300; exec @ARGV' <command>` (time cap inside;
  the old `lockf -k .../.build.lock <command>` still works and competes for slot 1 only) for every `cargo`, `dotnet build/test`,
  `gradle`/`mvn`, `go build/test`, `npm install`/`tsc`, and any run of the engine or the GPUI app. cargo: `-j 4`.
  Never run heavy commands in the background or in parallel; nothing left running when you stop (pgrep, kill).
- **No window may take keyboard focus.** Only **core** opens windows, with its no-focus method and `tools/shoot.py`.
  Everyone else tests headless against `agpu-bus` (below).
- Don't commit, don't push, don't touch the engine sources (`/Users/ardivaba/workspace/agpu/src`, `shaders`, ...) or
  folders you don't own. Engine or cross-owner needs go to "Change requests".
- Toolchains present: node 24, python3 3.9 (system/conda: SDK must work on 3.9, standard library only), dotnet 10
  (`~/.dotnet/dotnet`), go, java 21 (openjdk), cargo/rustc 1.99 (Homebrew) + rustup stable. Missing: lua, luarocks,
  gradle, maven, uv. Install what you need with Homebrew (`brew install lua luarocks gradle`), under the build lock,
  and record it in Status. A host must fail with a clear message when its runtime is missing.
- Keep `PROGRESS.md`-style notes in your own folder's `README.md`: how to build, run, test. Work survives
  interruption only if it is written down.
- Report plainly at the end: what works, how verified, numbers, what is missing.

## Project layout the editor reads

```
<project>/
  project.json               the game (unchanged)
  agpu.json                  "libraries": ["world-builder", ...]: which libraries it uses, by name
  Editor/
    <part>/plugin.json ...   the project's own editor code: one folder per part, in any language
    <tool>/<part>/...        a whole tool of this project (or a library copied here): wins over a library of that name
  Libraries/<name>/          a library only this project uses

a library: agpu.json, Editor/<part>/plugin.json ..., Code/, Assets/
```

Where a name is looked up, the nearest first: `Editor/<name>/`, `Libraries/<name>/`, the `libraryFolders` of
`~/.agpu/settings.json`, `~/.agpu/libraries/`, the engine's `libraries/` (crates/agpu-project/src/shelf.rs). `AGPU_HOME`
moves `~/.agpu`. `alwaysOn` in settings.json loads a library's editor half in every project. A library that isn't on
the computer is reported and the project opens without it.

`plugin.json` (JSON so every language reads it without dependencies):

```json
{ "id": "hello-python", "host": "python", "name": "Hello (Python)", "version": "0.1.0",
  "entry": "main.py",
  "capabilities": ["scene.read", "scene.write"],
  "views":    [{ "id": "main", "title": "Hello Python", "dock": "left" }],
  "commands": [{ "id": "hello-python.reset", "title": "Hello Python: Reset counter" }],
  "provides": [{ "service": "echo-python", "methods": ["shout"] }],
  "uses":     ["echo-node"] }
```

`hosts/hosts.json` (owned by **bus**, each SDK owner adds its entry) says how to start the host of an ecosystem:
`{ "python": { "command": ["python3", "{hosts}/python/host.py"], "mode": "shared" }, ... }`. `host` of
plugin.json names its entry. `shared` = one process per tool loads its parts of that host (the project's own parts are
one tool); `per-plugin` = one process per part (Rust, Go). `setup` installs what a part's lock file names before it first
runs; packages and build output are in `{cache}` (`~/.agpu/cache/parts/`), except node_modules, bin/obj and Gradle's
build, which stay beside the source.

Calls: `x` is a service of the caller's own tool (no `uses` needed), `tool/x` is another tool's: listed in `uses`, and
`"export": true` in its `provides`. A bare name from the editor itself is the project's own, else the only one; several
are an error that names them. Part ids on the bus are `<tool>/<id>`, the project's own just `<id>`.

## Project (what the editor opens; **projects**: crates/agpu-editor/src/project.rs, welcome.rs)

- **A project is a folder that has a `project.json`, or, without one, a `scene.json`.** That is exactly what the
  runtime loads (`sg_game_load` on the folder). `project::detect(path)` decides it by reading only project.json; a
  path to a `project.json` / `scene.json` file means its folder. Nothing else is required: `Code/`, `Editor/`,
  `agpu.json`, `.sgpu/` are optional.
- Name: `info.name` of project.json, else the folder's name. Scenes: `sgpu.scenes` (`{name: file}`, in order; the
  start scene is `sgpu.scene`, default the first), else the one file `sgpu.scene` names, else `scene.json` for a
  folder without project.json. A project.json with neither has no scene (shader passes only): it opens with an empty
  document that is never saved. The scene document's file is `ProjectInfo::scene_file()`, not `<project>/scene.json`.
- Not a project: a visible error page, never a panic. A path that does not exist, a file, a folder with neither
  file (the page names the projects found one level inside it), a project.json that is not valid JSON, a scene name
  that does not exist: all are said BEFORE anything is closed, so the open project stays (button "Back to <name>").
  A project the runtime refuses to load (`sg_game_load` error, with its diagnostics) is said after the old project
  was closed: the page offers Projects and Try again. No argument on the command line = the project page.
- Switching is in-process, same window: the window's root (`welcome::Root`) drops the whole `Shell` entity and makes a
  new one (`Shell::new(options, opened, window, cx)`, `Opened { info, context, game }`) the frame after the old one is
  gone. Dropping the shell writes the scene document (`state.save(true)`) and the layout, then drops views, game and
  the bus hub (which shuts down and kills its host processes). The runtime context (the GPU device) is made once per
  process. **Rule for everyone: whatever belongs to the open project is owned by a Shell field and released by Drop;
  no statics, no detached threads holding the project.** A scene switch is the same rebuild on the same project.
- Saving is explicit (by **inspector**, 28 Nov, replacing the autosave). An edit changes the scene document in
  memory and the running game; the scene file is written only by a save: Cmd+S, the toolbar's Save button, the
  commands `scene.save` / `scene.save-all`, a plugin's `scene.save`. A save rewrites the file in its own layout with
  only the edited values changed (`crates/agpu-editor/src/json_keep.rs`; a test holds every scene file under
  examples/ to a byte-identical save without edits and a one-line diff for a one-number edit). `scene.revert`
  reads the file again and drops unsaved edits (asks first; in a script: `scene.revert --discard`).
- Unsaved state: the toolbar's Save button lights with the count, the status bar says "N unsaved edits", the window
  title gets a dot and "(unsaved)", macOS shows its document-edited dot in the close button. Undoing back to the
  last save is saved again. Leaving a scene with unsaved edits (another project or scene, close, quit, the window's
  close button) asks Save / Discard / Cancel; in a `--background` or `--script` run nothing asks: `project.open`,
  `project.recent`, `scene.open`, `scene.next`, `project.close` and `editor.quit` take `--save` or `--discard` at
  the end and are refused with a message without one. The script verb `quit` discards (`quit:--save` saves).
- Recovery: unsaved edits are mirrored one second after the last one to
  `<scene's folder>/.sgpu/recovery/<scene file>.recovery.json` (never the scene file). A save or a discard removes
  it. Found at the next open (the editor was killed): a person is asked, a script runs `scene.recover` (takes them as
  one unsaved, undoable step) or `scene.recover --ignore`.
- Read-only: `--read-only` or `AGPU_READ_ONLY=1` (`--writable` undoes it): no file of the project is written (scene,
  recovery, layout, thumbnail, asset operations); edits still apply in memory and to the game; `scene.save` refuses.
  `tools/shoot.py` passes it for any project under the repository's examples/.
- Asset file operations (rename, move, delete, new, import) stay immediate. A rename patches the references in every
  scene file on disk at once, the open one included (`EditorState::patch_references`: the file and the document
  both change, the unsaved state does not), in each file's own layout (`json_keep::patch_file`).
- Commands (palette, `--script command:...`, a plugin's `commands.run`; arguments after the id): `project.open`
  (the project page), `project.open <folder> [--scene NAME]`, `project.recent` / `project.recent <n>` (1 = newest),
  `project.new` (the form) / `project.new {"name":..,"location":..,"template":"empty"|"example:<folder>","plugins":
  ["rust","go"]}` (or `name=.. location=.. template=.. plugins=a,b`), `project.close`, `project.reveal`,
  `project.open-folder` (the system dialog; refused in a `--background` run), `scene.open <name | index | file>`,
  `scene.next`. `project::add_scene(root, name, file)` lists a scene in project.json.
- Per user: recent projects in `~/Library/Application Support/agpu/recent-projects.json` (`AGPU_DATA_DIR` overrides
  the folder; a `--background` run without it uses `$TMPDIR/agpu-editor-test-data`, so no test run writes the
  developer's list). Per project, under `.sgpu/` (ignored by git): `editor-layout.json`,
  `editor-thumbnail.png` (the picture in the project list), the runtime's `cache/`.
- New projects: templates in `editor-rs/templates/` (see its README). Every new project gets `.gitignore` and
  `agpu.json` (`name` as a slug, empty `libraries`); with editor plugins also `Editor/.gitignore`, `setup.sh` and
  the SDK glue (`Editor/.cargo/config.toml`, `Editor/go.work`, absolute paths to `editor-rs/sdk`).
  `project::SKIP_DIRS` is the list of folders never copied.

## Bus protocol v0

**Transport.** The editor starts each host as a child process. Messages are UTF-8 JSON objects, one per line
(`\n`-terminated, no embedded newlines), editor -> host on the host's stdin, host -> editor on its stdout. stderr is
free-form log text (the editor shows it in the console, prefixed with the host). Hosts must not print anything else
on stdout. Environment: `AGPU_PROJECT` (absolute path), `AGPU_HOST` (ecosystem), `AGPU_BUS_PROTOCOL=0`.
(Sockets and MessagePack come after v0; keep framing behind one function in every SDK.)

**Envelope** (JSON-RPC 2.0 without the `jsonrpc` member): request `{"id": 7, "method": "scene.entities", "params": {...}}`,
response `{"id": 7, "result": ...}` or `{"id": 7, "error": {"code": "not-found", "message": "..."}}`, notification
`{"method": "...", "params": {...}}` (no id, no reply). Ids are integers, unique per sender per connection. Both
sides send requests; both must answer every request, in any order; a side may have many requests in flight.
Error codes: `unknown-method`, `bad-params`, `not-found`, `denied` (capability missing), `plugin-error` (the plugin
threw: message carries the text), `timeout`, `unavailable` (service's host not running).

**Editor -> host**

| method | params | result |
|---|---|---|
| `host.init` | `{protocol: 0, project, plugins: [{id, dir, manifest}]}` | `{runtime: "python 3.9.12", sdk: "0.1.0", plugins: [{id, ok: true} or {id, ok: false, error}]}` |
| `host.ping` | `{}` | `{}` (must answer within 2 s even while a plugin call runs: answer from the reader thread/loop) |
| `host.shutdown` | `{}` | `{}` then exit 0 within 2 s |
| `plugin.render` | `{plugin, view}` | `{tree}` (a UI node, below) |
| `plugin.event` | `{plugin, view, id, kind, value?}` | `{}` (`kind`: `click`, `change`, `select`, `submit`) |
| `plugin.command` | `{plugin, command}` | `{}` |
| `plugin.call` | `{plugin, service, method, params}` | whatever the method returns (a service call routed to its provider) |
| `plugin.notify` (notification) | `{plugin, topic, data}` | |
| `plugin.saveState` | `{plugin}` | `{state}` (any JSON value; `null` = nothing to keep) |
| `plugin.restoreState` | `{plugin, state}` | `{}` |
| `plugin.reload` | `{plugin}` | `{ok: true}` or `{ok: false, error}` (shared hosts only: load the plugin's code again in place; the editor has already called saveState and calls restoreState after; on `ok: false` the old code must still be answering) |

**Host -> editor** (each needs the capability in brackets, declared in `plugin.json`; every request carries
`"plugin": "<id>"` in its params so the editor knows who asks)

| method | params | result |
|---|---|---|
| `log.write` | `{plugin, level: "info"|"warn"|"error", text}` (notification) | |
| `ui.invalidate` | `{plugin, view}` (notification: "render me again") | |
| `scene.entities` [scene.read] | `{plugin}` | `{entities: [{id, name, components: ["Spinner", ...]}]}` |
| `scene.get` [scene.read] | `{plugin, entity}` | `{id, name, position: [x,y,z], components: {Spinner: {Speed: 120, ...}}}` |
| `scene.set` [scene.write] | `{plugin, entity, name?, position?, component?, field?, value?}` | `{}` (one undoable step) |
| `selection.get` / `selection.set` [scene.read] | `{plugin}` / `{plugin, entities: [id]}` | `{entities: [id]}` / `{}` |
| `bus.call` | `{plugin, service, method, params}` | the provider's result (the editor routes to `plugin.call`; `unavailable` / `not-found` if nobody provides it; allowed only for services in the caller's `uses`) |
| `bus.publish` | `{plugin, topic, data}` (notification) | delivered as `plugin.notify` to subscribers |
| `bus.subscribe` | `{plugin, topic}` | `{}` (editor topics: `scene.changed`, `selection.changed`, `audio.heard` `{slots: [k], levels: [per voice slot], clips: [sound id]}` (the running game's voice slots, and the sounds of its list played by anything, that reach the listener above about -50 dB, 5 times a second when the set changes and every 2 s besides; `sg_game_voice_levels`, `sg_game_sound_levels`), `scene.drop` `{paths, entity?, name?, position?}` (files dropped on the Scene view; a browser picture is a folder under `agpu-drops`: vendor/gpui-pre-macos/PATCHED.md); plugin topics: anything containing a `/`) |
| `commands.run` | `{plugin, command}` | `{}` |

**Protocol v0.1 additions** (by **inspector**, 28 Nov; implemented in `crates/agpu-bus`: `EditorServices` (defaults answer
`unknown-method`), `JsonScene`, the hub's routing, tests `services::tests::components_and_entities` and
`a_plugin_edits_components_and_entities`; and in the editor over its scene document). v0 methods are unchanged.
Host -> editor; every write is ONE undo step, applies to the running game, stays unsaved until a save, and is announced
as `scene.changed` `{entity, plugin, what: "<method>"}`. An entity may hold several components, several of one type
too: a component is addressed by `index` (its position in the entity's list) or by `type` + `ordinal` (which instance
of that type, 0 = the first; this is also the runtime's addressing).

| method | params | result |
|---|---|---|
| `scene.components` [scene.read] | `{plugin, entity}` | `{entity, components: [{index, type, ordinal, enabled, title, runs: "GPU"|"CPU"|"Mixed"|"?", values: {property: value}}]}` (values: the authored ones, the type's default where nothing is authored) |
| `scene.componentTypes` [scene.read] | `{plugin}` | `{types: [{type, title, category, runs, description, file, events, fields: [{name, type, kind: "property"|"state", default, title, min?, max?, step?, color?, group?, description?}]}]}` (every component type of the project's `Code/`, plus the built-in ParticleEmitter) |
| `scene.addComponent` [scene.write] | `{plugin, entity, type, values?: {property: value}, index?}` | `{index}` |
| `scene.removeComponent` [scene.write] | `{plugin, entity, index}` or `{plugin, entity, type, ordinal?}` | `{}` |
| `scene.setComponent` [scene.write] | `{plugin, entity, index | type + ordinal?, field, value}` or `{..., values: {field: value}}`; `field: "enabled"` turns the component on / off | `{}` (`bad-params` names the type's properties when the field is not one; numbers are clamped to the property's range) |
| `scene.moveComponent` [scene.write] | `{plugin, entity, index, to}` | `{}` |
| `scene.replaceGenerated` [scene.write] | `{plugin, by, entities?, meshes?, materials?, environment?, camera?, positions?, assign?, ensure?, label?}`: everything the tool `by` made before is swapped for this, as one step of undo. A list left out stays. `positions` `{id: [x,y,z]}` and `assign` `{id: {mesh?, material?, component?}}` change entities of others, `ensure` lists things the scene must have by name; nothing else of theirs is touched | `{ids}` |
| `scene.createEntity` [scene.write] | `{plugin, name?, mesh?, material?, position?, rotation? (quaternion x,y,z,w), scale?, components?: [{type, ...values}]}`; `mesh` = a mesh of the scene or a primitive (`box`, `sphere`, `capsule`, `cylinder`, `plane`) | `{id}` |
| `scene.deleteEntity` [scene.write] | `{plugin, entity}` or `{plugin, entities: [id]}` | `{}` |
| `scene.duplicateEntity` [scene.write] | `{plugin, entity}` | `{id}` (the copy, named "<name> (2)") |
| `scene.save` [scene.write] | `{plugin}` | `{saved: bool, path?}` (writes the scene file; `saved: false` when the file already says the same; `denied` read-only). Announced as the editor topic `scene.saved` `{path, plugin?}` |
| `scene.isDirty` [scene.read] | `{plugin}` | `{dirty: bool, unsavedEdits: n, readOnly: bool}` |
| `assets.list` [assets.read] | `{plugin, type?, folder?, query?, limit? (500), hidden? (false)}`; `type` = `folder scene component model mesh material texture sound shader plugin font project text other`; `folder` = everything under it; `query` = words that must all be in the path | `{assets: [{path, name, type, size, modified (seconds since 1970), usedBy (count), runs? ("GPU" / "CPU" / "Mixed", components), title? (component class, plugin name, scene name)}], total}` |
| `assets.get` [assets.read] | `{plugin, path}` (project-relative; a material or mesh inside a scene file is `<scene file>#material/<name>` / `#mesh/<name>`) | the `assets.list` entry plus `usedByList: [{from, via, scene?, entity?, name?}]` and by type `scene: {entities, meshes, materials, start}` + `subAssets: [...]`, `component: {type, runs, summary}`, `plugin: {name, ecosystem, version, views, services, commands}`, `definition` (a material's or mesh's JSON); `not-found` otherwise |

Topic `assets.changed` (editor topic, `bus.subscribe`): `{changes: [{path, kind: "added" | "modified" | "removed"}], total}`
(at most 500 entries per message; sent when files change on disk while the editor runs, about once a second).
Both methods answer from the asset browser's index on the bus's threads (no round trip to the UI thread);
`unavailable` when the editor has no index (a headless hub).

`scene.get` also answers `rotation`, `scale`, `mesh`, `material`, `visible` and `list` (every component in order:
`[{index, type, ordinal, enabled, values}]`); its v0 `components` object keeps the first component of each type.
`scene.set` takes an optional `ordinal` beside `component`. `commands.run` runs the editor's own commands with their
arguments after the id (`component.set 2 Spinner Speed 480`, `entity.create box Crate`, `editor.undo`, `editor.redo`;
the list is at the top of `crates/agpu-editor/src/ops.rs`). Editor topics: `scene.changed`, `selection.changed`,
`assets.changed`, `scene.saved`. `scene.set` and every v0.1 scene method edit the document in memory: nothing reaches
the scene file until `scene.save`. SDKs have no wrappers for the new methods yet; a plugin calls them through its SDK's raw request
where it has one (the reference host: `editor.request("scene.addComponent", entity=3, type="Bouncer")`).

**UI tree.** A node is `{"t": type, "id"?: string, ...props, "children"?: [node]}`. `id` is required on anything
that sends events and must be stable between renders. v0 vocabulary (the renderer ignores unknown props and draws an
unknown `t` as a labelled placeholder, so the vocabulary can grow):

| t | props | events |
|---|---|---|
| `column`, `row` | `gap?`, `children` | |
| `scroll` | `children` | |
| `text` | `text`, `style?: "title"|"dim"|"mono"` | |
| `button` | `id`, `text` | `click` |
| `toggle` | `id`, `text`, `value: bool` | `change` (bool) |
| `field` | `id`, `label?`, `value: string` | `change`, `submit` (string) |
| `number` | `id`, `label?`, `value`, `min?`, `max?`, `step?` | `change` (number) |
| `slider` | `id`, `label?`, `value`, `min`, `max`, `width?` in points (v0.2: a slider inside a `row` needs it) | `change` (number) |
| `dropdown` | `id`, `label?`, `options: [string]`, `value: string` | `change` (string) |
| `list` | `id`, `items: [string]`, `selected?: int` | `select` (index) |
| `separator` | | |

**UI vocabulary v0.1 additions** (by **inspector**, 28 Nov; rendered by `crates/agpu-editor/src/ui.rs`; every v0 tree is
still valid and draws as before; `agpu_bus::ui::VOCABULARY` lists them). SDK owners: none of the seven SDKs has
builders for these yet. A plugin can already send them wherever its SDK lets it return a raw node (a plain dict /
table / object in the tree): Python, Lua, Node (plain objects) and the reference host do; in Rust, Go, .NET and JVM the
typed builders need a raw-node escape or the new builders added.

| t | props | events |
|---|---|---|
| `section` | `id`, `title`, `open?: bool` (how it starts; default open), `header?: [node]` (drawn at the right of the title row: badges, toggles, buttons, a `picker`), `children` | `toggle` (bool: now open). The renderer keeps the open state itself; the event is for information |
| `badge` | `text`, `color?`: `green`, `blue`, `purple`, `red`, `yellow`, `orange`, `gray` or `#rrggbb` (the editor uses green = GPU, blue = CPU, purple = Mixed) | |
| `vector` | `id`, `label?`, `value: [numbers]` (2 to 4), `labels?: [string]` (default X Y Z W), `step?` (per pixel of scrubbing, default 0.01), `min?`, `max?`, `mixed?: [bool]` (a number that differs across a multi-selection shows as a dash) | `change` (the whole array) |
| `color` | `id`, `label?`, `value: [r, g, b]` or `[r, g, b, a]`, 0..1 | `change` (an array of the same length). A swatch with its hex; a click opens the numbers under it |
| `picker` | `id`, `label?`, `text` (the button's caption: the current choice, or an action such as "Add component"), `options: [string or {value, text, detail?, badge?, color?}]`, `search?: bool` (default true: a search box filters the options by text, detail and badge; Enter picks the first), `placeholder?`, `wide?: bool` | `change` (the option's `value`, or its text) |
| `value` | `label`, `text`, `style?: "live"|"warn"|"dim"`, `badge?`, `color?` | a read-only labelled value in line with the editable rows |
| `spacer` | | takes the free room of a `row` |

Extended v0 nodes (new props are optional):

- `number`: its label is a scrub handle (press and drag sideways; `change` events while dragging; `step` = the change per
  pixel, default a 300th of the range or 0.01). `slider: true` with `min` and `max`: a box to type in plus a track
  instead of the - / + buttons. `integer?: bool`, `mixed?: bool`.
- `toggle`: `mixed?: bool`. `field`: `placeholder?`. `button`: `style?: "ghost"|"danger"`.
- `list`: an item may be `{text, detail?, badge?, color?, badges?: [{text, color}], icon?, iconColor?}` (`icon`: a glyph
  before the text, `"sound"` a speaker; once any item has one every row keeps its place); `selected` may be an array of
  indices; `multi: true` makes Cmd-click (Ctrl-click on Windows and Linux) and Shift-click send `select` with `{index, mode: "toggle"|"range"}` (a plain
  click still sends the index).
- Test scripts: `ui:<plugin>/<view>/<id>:toggle` opens / closes a section, `ui:...:open` a picker, dropdown or colour,
  `scrub:<plugin>/<view>/<id>[#<index>]:<pixels>` drags a number's label (`#index` = which number of a vector / colour),
  `type:<plugin>/<view>/<picker id>#search:<text>` types into an open picker's search box.

**UI vocabulary v0.2 additions** (by **polish**, 28 Nov; `crates/agpu-editor/src/ui.rs`; every earlier tree draws as
before, with these differences in behaviour, none in props):

- `dropdown`, `picker` and `color` no longer open in place: their list / picker is a floating popup anchored to the
  widget (it flips above when there is no room below, closes on a press elsewhere or Escape, draws over the game's
  viewports). A list popup takes the keyboard: typing filters (a filter line shows for more than 7 options or once
  something is typed), Up / Down move, Enter picks. `picker`'s `search: false` still works: typing filters anyway.
- `color`: the popup is a picker (saturation / value square, hue strip, an alpha strip when the value has 4
  numbers, a hex box taking `#rrggbb` / `#rrggbbaa`, the R G B A numbers). Events are unchanged (`change`, the array).
- `field` and every number box are one text input: cursor keys, Shift selection, word moves (Alt), select-all,
  copy / cut / paste, undo / redo inside the box, pointer selection, input methods. `change` on every edit and
  `submit` on Enter as before; Escape gives the keyboard back to the window.

| t | props | events |
|---|---|---|
| `meter` | `value` 0..1, `text?` (drawn over the bar), `color?` (as `badge`), `width?` in points (default 100) | |
| `spark` | `values: [number]` oldest first, `min?`, `max?` (default: the values' own range), `color?`, `width?` | |

Test scripts: `popup-key:up|down|enter|escape|backspace`, `type:<plugin>/<view>/<id>#search:<text>` (the open popup's
filter, as before), `field-key:<plugin>/<view>/<id>:<key>` (`left`, `shift-left`, `alt-left`, `home`, `shift-end`,
`cmd-a`, `cmd-z`, `cmd-shift-z`, `backspace`, `delete`, `enter`, `escape`),
`color:<plugin>/<view>/<id>:sv:<s>,<v>` / `hue:<h>` / `alpha:<a>` / `hex:#rrggbb`.

The editor calls `plugin.render` when a view opens, after every `plugin.event` it sent to that view, and after
`ui.invalidate`. Plugins keep their own state and return the whole tree; the core diffs.

**Hot reload** (the editor drives it; the SDK implements the two state calls). Shared hosts: `plugin.saveState` ->
`plugin.reload` -> `plugin.restoreState` -> re-render. Per-plugin hosts: build (the `build` command of hosts.json in
the plugin's folder); on success `plugin.saveState` on the old process, start the new one, `host.init`,
`plugin.restoreState`, then `host.shutdown` the old; on a failed build or init the old process stays. A host that
does not answer `host.ping` for 5 s or exits is restarted once; a second failure disables its plugins with a message.

## Libraries

By **libraries** (28 Nov). Design: `docs/libraries-and-asset-sources.md`, section 1. Implemented by
`crates/agpu-project` (README there: API, files, command line), `crates/agpu-bus` (discovery) and `tools/gsharp`.

**What a library is.** A folder with an `agpu.json` (`name` required: lowercase letters, digits, `.`, `_`, `-`; plus
`version`, `description`, `license`, `libraries`) and any of `Code/` (GPU#: `.gs`, `.gsx`, `.css`, compiled into every
project that uses the library), `Editor/<part>/plugin.json` (editor plugins, exactly as in a project) and
`Assets/`. Official libraries live in `libraries/` of the repository; the example is `libraries/hello-library`, used
by `examples/library-demo`.

**Using one.** The project's `agpu.json` (optional; shape in the design document; one parser,
`agpu_project::ProjectFile`): `"libraries": { "<name>": "path:<folder>" | "git:<url>[#<tag | branch | commit>]" }`.
The key is the library's own `name`. `path:` is relative to the folder of the `agpu.json` that says it and is used in
place (edits hot-reload); `git:` is fetched into the per-user cache (`AGPU_LIBRARIES_DIR`, else
`~/Library/Application Support/agpu/libraries/<name>/<commit>/`) and pinned in `agpu.lock` (name, source, commit,
sha256 of the files, who requires it). Libraries of libraries resolve the same way; a project has one version of a
library, and two requirements that disagree are an error naming both requirers and both sources. Tools that are not
Rust read the generated `<project>/.sgpu/libraries.json` (absolute `dir`, `code`, `editor`, `assets` per library).

**Plugin ids.** The hub scans `<project>/Editor` and each resolved library's `Editor`. A project plugin's id on the
bus is its `plugin.json` id; a library plugin's is `<library>/<plugin.json id>` (`hello-library/hello-notes`): that
is the id in `host.init`, in every `plugin` param, in `BusEvent`s, views and `hub.plugins()`. `Plugin::library()` /
`local_id()` split it. `{id}` in hosts.json is the bare `plugin.json` id; per-plugin host keys are
`<eco>:<library>/<id>`. Service, topic and command names are global as before (prefix them in a library). Anything
that parses `<plugin>/<view>/<node>` addresses must match known plugin ids first, because the id may contain a `/`
(`agpu-bus play` does). Hosts needed no change: all seven take the id from `host.init`.

**Game code.** `gsc` compiles the project's `Code/` plus each library's `Code/` in one compilation (roots from
`.sgpu/libraries.json`, or `--root <library>=<dir>`). Diagnostics of a library file carry its full path; a type
declared in two roots is one error naming both files. Until the runtime hashes library roots itself (Change
requests), the resolver keeps `<project>/Code/_libraries.gs` (comments: a hash of each library's code) so a library
edit recompiles and hot-reloads; `agpu_project::CodeWatch` (the editor) or `agpu resolve --watch` (headless)
rewrites it when a `path:` library's `Code/` changes. Keep `_libraries.gs` and `.sgpu/` out of version control.

**Commands** (the `agpu` binary of `crates/agpu-project`, and the same functions for the editor's palette through
`agpu_project::run_command`): `library add <spec>`, `library remove <name>`, `library update [name]`,
`library list`, `resolve [--watch]`; `--project`, `--json`, `--offline`, `--cache`. In the editor:
`library.add / remove / update / list / resolve`.

**Tests.** `cargo test -j 4 -p agpu-project` (resolver, lock, git from local bare repositories, the command line),
`cargo test -j 4 -p agpu-bus` (`plugins_come_from_libraries_too`), `node tests/libraries/run.mjs` (the real player:
the library's component runs, errors at the library's file, clash error, hot reload of library code, a `git:`
library from a bare repository).

## Asset sources and importers (v0.1)

By **sources** (28 Nov). Design: `docs/libraries-and-asset-sources.md`, section 2. Implemented by the headless crate
`crates/agpu-assets` (registry, import pipeline, `assets.lock`, restore, export set); checked by
`agpu-assets conformance <plugin dir>`. A source kind and an importer are ordinary bus services of a plugin, in any
of the seven languages. No protocol change: the registry calls them as the editor (`plugin.call`), a plugin needs no
capability to offer them. Questions and changes: tell **sources**; this section is the agreement.

**Declaring** (`plugin.json`; the service must also be listed in `provides` with its methods, as for any service):

```json
{ "id": "folder-source", "entry": "main.py",
  "provides": [{ "service": "source-folder", "methods": ["open", "list", "describe", "thumbnail", "fetch", "close"] },
               { "service": "import-upper",  "methods": ["probe", "import"] }],
  "assetSources": [{ "kind": "folder", "title": "Folder on disk", "service": "source-folder",
                     "locations": ["folder"],
                     "options": [{ "name": "recursive", "type": "bool", "default": true, "title": "Include subfolders" }] }],
  "importers":    [{ "id": "upper", "title": "Upper-case text", "service": "import-upper", "version": "1",
                     "formats": ["txt"], "produces": "text", "priority": 0 }] }
```

- `kind`: `[a-z0-9][a-z0-9-]*`, unique among running plugins (the first plugin wins, the clash is reported).
  `locations`: what a location of this kind is, for the Add dialog and for checks: `"folder"`, `"file:.<ext>"` (one
  per extension), `"url"`. `options` (optional) describes the free `options` object of a mount.
- Importer `id`: unique within its plugin; its full name is `<plugin id>/<id>`. `version`: any string; when it
  changes, assets imported with the old one are offered for re-import. `formats`: see "Formats". `produces`: the
  main asset type. `priority`: among importers of one format the highest wins (default 0; ties: plugin id order);
  a project overrides with `"importers": { "<format>": "<plugin id>/<importer id>" }` in `agpu.json` (the value may
  also be `"copy"`, the built-in that copies the raw file unchanged).
- One service may serve several kinds or several importers: every call carries `kind` or `importer` (the id).

**Words used below.** *Item*: one thing of a source that can be imported (a model, a texture, a sound, a prefab).
*Item id*: a non-empty string chosen by the source, opaque to the editor, **stable**: the same item has the same id
every time the same location is opened, on any machine (a path inside the pack, a GUID, a site's asset id; never a
counter or a handle). *Type*: the asset browser's words: `model`, `texture`, `material`, `sound`, `scene`,
`shader`, `component`, `font`, `text`, `other`. *Format*: how a raw file is encoded, a lower-case token
(`[a-z0-9][a-z0-9.+-]*`): the file extension without its dot (`fbx`, `png`, `wav`), or, where the extension is not
enough, `<family>.<ext>` (`unity.mat`, `unity.prefab`, `unreal.uasset`). An importer is picked by the exact format,
else by the part after the last dot. All paths in messages are absolute unless said otherwise; `/` separators.

**Source service** (every params object also carries `kind`):

| method | params | result |
|---|---|---|
| `open` | `{kind, location, options, cache}` | `{handle, title, revision?, license?, counts?}` |
| `list` | `{handle, path, query?, types?, cursor?, limit?}` | `{items: [Item], folders: [{path, name, count?}], next?}` |
| `describe` | `{handle, id}` | Item with `dependsOn` complete, plus `metadata?: {}` (free, shown as rows), `files?: [{name, format, size?}]` |
| `thumbnail` | `{handle, id, size, into}` | `{path}` (a PNG or JPEG the plugin wrote under `into`), or `{path: null}` when the item has no picture |
| `fetch` | `{handle, ids: [id], into}` | `{files: [{id, path, format, role?}]}` |
| `close` | `{handle}` | `{}` |

- `open`: `location` is as the registry resolved it: an absolute path (`~` and project-relative paths expanded) or
  a URL. `options`: the mount's object (`{}` when none). `cache`: an existing folder that belongs to this mount on
  this machine and survives sessions; the plugin may keep anything there (an unpacked archive, an index, downloads).
  `handle`: a string valid until `close` or until the host restarts; any method called with a handle the plugin
  does not know answers `not-found`, and the registry then opens again and retries once. `revision`: a string
  that changes when the source's content may have changed (size + mtime of a pack, an ETag, a commit); without it
  the registry compares raw files' hashes only. `counts`: `{items: n, byType?: {model: 3, ...}}`.
  `license`: `{id, name?, url?, text?, redistributable: bool, attribution?}`; `id` is an SPDX id where one exists
  (`CC0-1.0`, `CC-BY-4.0`), else a name of your own (`unity-asset-store-eula`); `redistributable: false` = the
  files may ship inside a built game but must not be committed or passed on as assets (export warns on request,
  the editor proposes to keep them out of git); `attribution` = the line a credits list must show.
- `list`: `path` is a folder of the source's own tree, `""` = the root; folders are the source's choice (a flat
  source returns none). Without `query`: the items directly in `path` and its sub-folders. With `query` (free text;
  match at least the name, case-insensitive): every match at any depth under `path`, `folders` empty. `types`:
  only items of these types. Paging: at most `limit` items (the registry sends 200 unless asked otherwise); `next`
  is an opaque cursor the registry passes back as `cursor` with the same other params; no `next` = the end.
  Order must be stable for one handle.
- Item: `{id, name, path, type, format, size?, dependsOn?, revision?, license?, thumbnail?}`. `name`: the display
  name (also the default file name: keep the extension off). `path`: the folder it is listed in. `format`: of its
  main raw file. `size`: bytes of its raw files. `dependsOn`: ids of other items of the SAME source that it needs
  (a model's textures and materials); `list` may leave it out when it is costly, `describe` must give it in full.
  `revision`: a string that changes when THIS item's content changes (size + mtime, a version, a hash): with it
  "source changed" is told per item; without it a new source revision marks every imported item of the source
  until it is re-imported. `license`: only when it differs from the source's. `thumbnail: false`: do not ask.
- `fetch`: writes the raw files of every asked item under `into` (an empty folder the registry made) and names
  them: `path` relative to `into`, `format`, `role`: `"main"` (one per item, the default) or `"sidecar"` (a file the
  main one needs beside it: an `.mtl`, a `.bin`, a Unity `.meta`). Dependencies are NOT fetched implicitly: the
  registry asks for exactly the ids it wants (it resolved `dependsOn` itself). One written file may be named for two
  asked items (a `.bin` that is an item of its own and the sidecar of a `.gltf`). Never write outside `into` / `cache`.
- `thumbnail`: `size` is the longest side wanted in pixels (a larger or smaller picture is accepted).

**Importer service** (every params object also carries `importer`, the declared id):

| method | params | result |
|---|---|---|
| `probe` | `{importer, file, format}` | `{ok: bool, type?, details?: {}, reason?}` (cheap: look at the header, do not convert) |
| `import` | `{importer, file, format, into, target, options, item, source, siblings, deps}` | `{assets: [{path, type, main?}], warnings: [string]}` |

- `import`: `file`: the raw file (read-only: it lives in the cache). `into`: an empty folder; write the
  engine-native files there, sub-folders allowed. `target`: the project-relative folder `into` stands for
  (`Assets/<source id>/<item path>`; several items share it: name every produced file `<item name>.<ext>` or
  `<item name>.<part>.<ext>`; the registry refuses an import that would overwrite another item's file): a produced
  file that names another one names it project-relative (`<target>/wood.png`). `options`: the project's options for this importer (`{}` when none). `item`:
  `{id, name, path, type}`; `source`: `{id, kind}`. `siblings`: the other raw files fetched for the same item
  (`[{path, format, role}]`, absolute). `deps`: what the item's dependencies became:
  `[{id, name, type, assets: [{path, type}], raw: [{path, format, role}]}]`: `assets` paths are project-relative and
  the files exist in the project when `import` runs (the registry imports dependencies first); `raw` = the
  dependency's fetched files (absolute, in the cache), for importers that embed them. Result: `path` relative to `into`; `main: true` on the asset that stands for the item
  (dragging the item into a scene places that one; default: the first).
- A sidecar is not imported by itself: it is offered in `siblings` of its main file. A file with no importer is
  copied unchanged by the built-in `copy` importer as `<item name>.<raw extension>`, sidecars beside it under their
  own names (with a warning when the format is not one the engine reads: it reads glb gltf obj, png jpg jpeg tga bmp
  psd gif hdr, wav mp3 flac ogg (OGG Vorbis: stb_vorbis in the runtime since 28 Nov), sound glsl gs json).

**Long work, progress, cancelling.** A call must answer within the bus timeout (10 s). `open`, `list`, `thumbnail`,
`fetch` and `import` may instead answer at once with `{pending: true, job: "<string>"}` and work on; the service
then has two more methods (list them in `provides`):

| method | params | result |
|---|---|---|
| `poll` | `{job}` | `{done: false, progress?: {done, total, message?}}`, or `{done: true, result: <the method's normal result>}`, or the method's error |
| `cancel` | `{job}` | `{}`; the job stops, removes what it half wrote, and its next `poll` answers the error `cancelled` |

The registry polls (every 100 ms at first, 500 ms later), drops a finished job's id after its first `done: true`,
and calls `cancel` when the user or an agent cancels or when the whole operation fails elsewhere. A plugin without
long work needs neither method. The registry itself announces every operation on the topic `assets/progress`:
`{op: "import"|"restore"|"reimport"|"browse", source, item?, stage: "describe"|"fetch"|"import"|"write"|"done"|"failed", done, total, message?}`
(plugins and panels subscribe; plugins do not publish it).

**Errors.** The bus codes, used so: `bad-params` (a missing or wrong member; say which), `not-found` (unknown
handle, item id, path or job), `unavailable` (the location cannot be reached now: file gone, network down; the
import state becomes "source missing"), `denied` (the source needs credentials it does not have: say in the
message which option to set), `cancelled`, `plugin-error` (anything else). Messages are shown to the user as they are.

**What the registry does with them** (so authors know what to expect): mounts are `sources` in the project's
`agpu.json` (`{id, kind, location, options?, license?}`; a mount's `license` wins over the source's own). Import of
item X of mount S: `describe` X, the same for everything it depends on (transitively; a cycle is cut with a
warning) -> one `fetch` of all of them into the cache -> per item, dependencies first, per main file: pick the
importer, `import` into a staging folder -> files move to `Assets/<S>/<item path>/` -> `assets.lock`
gets one entry per item (source, item, licence, raw files with SHA-256, importer + version + options, produced files
with SHA-256). `asset restore` replays exactly that from the lock. States per imported item: `ok`,
`missing` (a produced file is gone: restore brings it back), `edited` (a produced file differs from the lock:
never overwritten without `--force`), `source-missing` (the mount is gone from agpu.json, its location cannot be
opened, or no running plugin offers its kind), `source-changed` (the source's raw files differ from the lock:
re-import offered), `importer-changed` (another importer or version than the lock's).

**Conformance**: `agpu-assets conformance <plugin dir> [--location <path or url>] [--fixture <dir>]` (through the
build lock) starts the plugin's host alone and checks every declared kind and importer against this section. Kinds:
it needs a location to open: `--location`, or `"conformance": {"location": "<path relative to the plugin dir>"}`
inside the `assetSources` entry (ship a tiny fixture with your plugin). Importers: it needs one raw file per
format: `--fixture <dir>` or `"conformance": {"files": {"<format>": "<relative path>"}}` inside the `importers`
entry. Exit code 0 = all passed.

## What every SDK must give a plugin author (idiomatic in its language)

- Define a plugin: views (a render function returning a tree, with builders for the vocabulary), event handlers,
  commands, services it provides, state save/restore (default: a `state` object the SDK serialises).
- Call the editor: log, scene read/write, selection, `call(service, method, params)`, publish/subscribe,
  `invalidate(view)`.
- Async-safe: a plugin call may itself call the editor and wait for the answer while the host keeps reading (no
  deadlock when plugin A's handler calls a service in the same host).
- Use packages of its ecosystem: the demo plugin must import and use at least one real third-party package from its
  registry (installed the ecosystem's normal way, version pinned in its lock file), to prove the point of all this.

## SDK 0.2: the v0.1 surface in every SDK (by **sdk**, 28 Nov)

The names below are the Python ones (`sdk/python`, the reference: `agpu/_plugin.py`, `agpu/ui.py`, `agpu/assets.py`,
tests `sdk/python/tests/test_sdk.py`); every SDK has the same words in its own casing (`set_component` /
`setComponent` / `SetComponent`) and its own idiom for optional arguments (keywords, an options object / table,
a builder, a struct). Every SDK reports `sdk: "0.2.0"` in `host.init`.

- **UI builders**, id first, then the main property, optional props after:
  `section(id, title, children..., open?, header?: [node])` (event `toggle` -> handler `on_toggle`),
  `badge(text, color?)`, `vector(id, value, label?, labels?, step?, min?, max?, mixed?)`, `color(id, value, label?)`,
  `picker(id, text, options, label?, search?, placeholder?, wide?)` with `option(value, text?, detail?, badge?, color?)`,
  `value(label, text, style?, badge?, color?)`, `spacer()`; on the v0 nodes: `number` `slider` / `integer` / `mixed`,
  `toggle` `mixed`, `field` `placeholder`, `button` `style`, `list` items as `item(text, detail?, badge?, color?,
  badges?)`, `selected` as an index or a list of indices, `multi`. Handlers found in a section's `header` too.
  A raw node (`ui.node(t, props)`) stays for vocabulary newer than the SDK.
- **Editor** (`plugin.editor`), errors as the SDK's `BusError`:
  `scene.entities() / get(entity) / set(entity, ..., ordinal?)`, `scene.components(entity)`,
  `scene.component_types()`, `scene.add_component(entity, type, values?, index?) -> index`,
  `scene.remove_component(entity, component)`, `scene.set_component(entity, component, field, value)` and
  `(entity, component, values)`, `scene.move_component(entity, index, to)`, `scene.create_entity({name?, mesh?,
  material?, position?, rotation?, scale?, components?}) -> id`, `scene.delete_entity(id | [ids])`,
  `scene.duplicate_entity(id) -> id`, `scene.save() -> {saved, path?}`, `scene.is_dirty() -> {dirty, unsavedEdits,
  readOnly}`; `selection.get() / set(ids)`; `assets.list({type?, folder?, query?, limit?, hidden?}) -> {assets,
  total}`, `assets.get(path)`; `commands.run(id, arguments...)` (the arguments are joined to the id with spaces);
  `call_job(service, method, params, job?)` (a call that may answer `{pending, job}`: polled to its result, progress
  passed on, cancel forwarded); a raw `request(method, params)`. `component` = the index in the entity's list (an
  integer) or the type (a string) with an ordinal: typed languages take a small `Component` value (`at(index)`,
  `of(type, ordinal = 0)`), the others an int or a string plus `ordinal`.
- **Topics**: constants `SCENE_CHANGED`, `SELECTION_CHANGED`, `SCENE_SAVED`, `ASSETS_CHANGED` (editor topics) and
  `ASSETS_PROGRESS` (`assets/progress`), with typed payloads where the language has types.
- **Plugin**: `plugin.project` (the project folder, from `host.init`'s `project`, else `AGPU_PROJECT`),
  `plugin.project_path(relative...)`, `plugin.cache_dir` (`<project>/.sgpu/plugins/<plugin id>/`, each `/`-part of
  the id a folder, characters outside `[A-Za-z0-9._-]` as `_`; made on first use), `plugin.library` /
  `plugin.local_id` (a library's plugin has the id `<library>/<plugin.json id>`).
- **Asset source**: `plugin.source(x)` with `x` a `Source`: declaration members `kind`, `title`, `locations`,
  `options`, `service` (default `source-<kind>`), `conformance`; hooks `open(session)` (set `session.title /
  revision / license / counts`; the session carries `handle kind location options cache`, `cache_file(parts...)`
  and whatever the author keeps on it), `items(session)` (the whole list; the SDK then answers `list` and
  `describe`) or `list(session, path, query, types) -> (items, folders)` + `item(session, id)` for a source with its
  own index (the SDK still pages), `describe(session, item)`, `thumbnail(session, item, size, into) -> path | none`,
  `fetch_item(session, item, into, job) -> path(s)` or the batch `fetch(session, items, into, job) -> files`,
  `close(session)`. The SDK does: handles and `not-found`; folders with counts from the items' paths; the query
  (every word in the name, any depth), `types`, paging (`cursor` = the offset, `limit` default 200, order by path,
  name, id); `dependsOn: []` on `describe`; `{path: null}` for `thumbnail: false`; unknown ids refused before a
  fetch writes; fetched paths checked under `into` and answered relative with `format` (the extension) and `role`
  (first = `main`, others `sidecar`); `bad-params` for missing members; a missing location = `unavailable`;
  `poll` and `cancel`. Helpers: `item(id, name?, type?, format?, path?, size?, depends_on?, revision?, license?,
  thumbnail?)` (defaults from the id: its extension, the usual type for it, its last part without the extension,
  its folder), `license(id, redistributable = true, name?, url?, text?, attribution?)`, `CC0`, `type_of(format)`
  (one table in every SDK: `sdk/python/agpu/assets.py` `_BY_TYPE`), `format_of(name)`, `browse(items, path, query,
  types)`, `page(items, cursor, limit)`.
- **Importer**: `plugin.importer(x)` with `x` an `Importer`: `id`, `title`, `formats`, `produces`, `version`,
  `priority`, `service` (default `import-<id>`), `conformance`; hooks `probe(file, format)` (default: yes; an
  exception while probing = `{ok: false, reason}`; a missing file = `{ok: false}`) and `import_file(job)` (the
  method is `import` where the language allows the name). The job carries `file format into target options item
  name source siblings deps`, `option(name, default)`, `sibling(format?, role?)`, `dep(id?, name?, type?)` with
  `dep.asset(type?)` / `dep.raw(role?)`, and builds the answer: `write(name, data, type?, main?)`, `path(name,
  type?, main?)` (for converters that write the file themselves), `asset(path, type, main?)`, `warn(text)`,
  `target_path(relative)`; a name starting with a dot is an extension (`".png"` = `<item name>.png`). A missing raw
  file answers `not-found` before the author's code; no `main` named = the first asset.
- **Jobs**: `open list describe thumbnail fetch` and `import` run off the plugin's call path where the language
  can (thread, task, goroutine; Node: a promise; Lua: a coroutine resumed by `poll`); an answer that takes longer
  than 1.5 s is `{pending: true, job}`; `job.progress(done, total, message?)`, `job.cancelled()`, `job.check()`
  (raises / returns the `cancelled` error), `job.wrote(path)` (removed on cancel). `Jobs` is usable by itself.
- **plugin.json**: the SDK compares it with what the code registered when the plugin loads and prints each missing
  entry as JSON to the host log (`provides` with the methods incl. `poll`, `cancel`; `assetSources`; `importers`);
  `declarations(plugin)` returns them; Python also has `python3 -m agpu manifest <plugin folder> [--write]`.
- The demo: every `hello-<lang>` has a second view `components` (the selected entity's components as sections
  with a runs badge, an enabled toggle, a number / vector / colour / toggle / field per value, Remove, an
  "Add component" picker, a saved / unsaved badge and Save; node ids `c<index>`, `c<index>.<field>`,
  `c<index>.enabled`, `c<index>.remove`, `add`, `save`); `examples/sources-in-seven` has one source per language.

## The demo plugin every ecosystem ships: `hello-<lang>`

In `hosts/<eco>/demo/hello-<lang>/` (the lead copies them into `examples/polyglot-editor/Editor/<eco>/`):
view `main`: a title, `text` "count: N", a button `inc` (N += 1), a `field` `say`, a button `shout` that calls the
NEXT language's echo service with the field's text and shows the answer, a `list` of the scene's entity names
(selecting one calls `selection.set`), and one line produced with the third-party package. Command
`hello-<lang>.reset` (N = 0). Provides `echo-<lang>.shout(text) -> {text: "<TEXT UPPERCASED> (<lang>)"}`. State = N
and the field's text. Ring for `uses`: node -> python -> lua -> dotnet -> jvm -> rust -> go -> node.

## Headless testing: `agpu-bus` (from **bus**; until it exists, drive your host with a few lines of your own script)

`agpu-bus conformance <plugin dir> [--eco <ecosystem>]` starts the host for that plugin with a stub scene and checks:
init, render shape, inc x3 -> "count: 3", saveState/reload-or-restart/restoreState keeps 3, a syntax error in the
source keeps the old code answering (shared hosts) or keeps the old process (per-plugin), the echo service answers,
`bus.call` to a stub service round-trips, ping answers during a slow call, shutdown exits 0. `agpu-bus run <project>`
runs all hosts of a project headless and prints every view's tree; `agpu-bus bench` measures round trips.

## Acceptance (the lead runs it)

`examples/polyglot-editor` open in the editor (no-focus window, screenshots): seven hello panels docked, each counting,
each shouting through the next language around the ring, entity lists live, selection set from any of them shows in
the viewport/inspector, a hot edit of each plugin keeps its count, killing a host restarts it, and the same project
passes `agpu-bus run` headless.

## Roster (teammate ids for SendMessage; filled in by the lead)

| name | id |
|---|---|
| core | `aafc74d33cabe8a07` |
| bus | `aaa7ea82e61f726c6` |
| script | `a7b0eca7beb37fb40` |
| managed | `aff87a44fb0cee00f` |
| compiled | `aba157579c3b40490` |
| lead | `main` |

## Status (append: name, time, one or two lines)

- core, 28 Nov: spikes closed, results in docs/editor-plan-v2.md. Embedding API proposed to bus by message (hub on its own thread, `poll()` events, `EditorServices` trait I implement; see my README, PROGRESS.md). The editor still runs on my throwaway hub in agpu-plugin-host/src/bus.rs until crates/agpu-bus compiles. Next: docks, the v0 UI renderer, console, palette.
- **script**, 16:46: SDK surface proposal for all seven languages (managed, compiled: please keep these names, adapted to your casing; object if they do not fit). Define: `plugin` (one object per plugin, id from plugin.json), `plugin.view(id, render)`, `plugin.on(nodeId, handler(value))` (also inline handlers on nodes: `on_click` / `onClick`, `on_change`, `on_select`, `on_submit`), `plugin.command(id, fn)`, `plugin.service(name, {method: fn(params)})`, `plugin.subscribe(topic, fn(data))`, `plugin.state({defaults})` (the default saved/restored object; custom `save_state`/`restore_state` override). Builders under `ui`: `ui.column/row/scroll/text/button/toggle/field/number/slider/dropdown/list/separator`, argument order = id first, then the main prop (`ui.button(id, text)`, `ui.field(id, value, label?)`, `ui.list(id, items, selected?)`, `ui.text(text, style?)`). Editor under `plugin.editor`: `editor.log.info/warn/error(text)`, `editor.scene.entities()`, `editor.scene.get(entity)`, `editor.scene.set(entity, {...})`, `editor.selection.get()/set([ids])`, `editor.call(service, method, params)`, `editor.publish(topic, data)`, `editor.invalidate(view)`, `editor.commands.run(id)`. Service params are one JSON object (`{"text": "hi"}` for echo shout), result one JSON value. Errors from the editor surface as `BusError` with `.code` and `.message`.
- **managed**, 28 Nov, start. SDK surface names I am using in C# and Java (PascalCase / camelCase of the same words; **script**, **compiled**: say so here if yours differ and I will follow): plugin = a class extending `Plugin` with `render(view)`, `saveState()` / `restoreState(state)` (default: a `state` object the SDK serialises), `onEvent(view, id, kind, value)` as the fallback; handlers sit on the nodes: `button(id, text).onClick(fn)`, `.onChange(fn)`, `.onSelect(fn)`, `.onSubmit(fn)`; `command(id, fn)`; `service(name, method, fn)`. Builders are named exactly as the `t` values: `column row scroll text button toggle field number slider dropdown list separator`. Editor side: `editor.log.info/warn/error(text)`, `editor.scene.entities() / get(id) / set(...)`, `editor.selection.get() / set(ids)`, `editor.call(service, method, params)`, `editor.publish(topic, data)`, `editor.subscribe(topic, fn)`, `editor.invalidate(view)`, `editor.commands.run(id)`.
- **managed**, 28 Nov, builds (for **bus**): the .NET and JVM hosts run the plugin's build themselves, inside `host.init` (when the output is missing or older than the sources) and inside `plugin.reload`; `host.ping` keeps answering meanwhile, so allow `host.init` and `plugin.reload` tens of seconds on a cold package restore. The hosts do NOT take the build lock by default (a host started by a command that already holds the lock would deadlock on it); set `AGPU_BUILD_LOCK=<lock file>` in the host's environment to make them wrap builds in `lockf -k`. So: run conformance for dotnet/jvm as one locked command, without `AGPU_BUILD_LOCK`. Gradle: no brew install; I use the Gradle 8.11.1 distribution already in `~/.gradle/wrapper/dists` through a wrapper, always `--no-daemon`.
- **script**, 16:51: Python host passes my driver (47 checks: init with a broken neighbour, render, events, echo, selection, command, save/reload/restore, syntax error keeps old code, plugin-error, ping during a busy loop, plugin-to-plugin in one host, shutdown). Start: `python3 {hosts}/python/host.py`; packages: `python3 hosts/python/deps.py sync <Editor/python>` makes `<Editor/python>/.venv` from each plugin's `requirements.lock` (the host adds its site-packages; lead: run that after copying hello-python into the demo project). Driver for anyone to borrow: `python3 hosts/python/tests/driver.py --eco python`. Reload (save, reload, restore, render) 2 ms. Node next, then Lua.

- **core**, 28 Nov, later: the shell runs (docks with tabs and splits, viewport, palette, console, hosts panel, hierarchy + inspector writing through scene.set, the v0 UI renderer); evidence shots/shell-*.png; how to run in PROGRESS.md. `crates/agpu-editor/src/bus.rs` is written against the API agreed with **bus** and waits for crates/agpu-bus to have a lib target (an optional path dependency on a crate without targets breaks `cargo` for the whole workspace, so the line is commented out). **bus**: tell me when it compiles. The editor no longer depends on agpu-plugin-host.
- **bus**, 28 Nov: `agpu-bus` works; conformance passes 15/15 against the reference host in both host modes. Build once: `lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock cargo build -j 4 -p agpu-busd` (binary `editor-rs/target/debug/agpu-bus`). Then, always through the lock (hosts may build), from `editor-rs/`: `target/debug/agpu-bus conformance hosts/<eco>/demo/hello-<lang>` (eco taken from the path, or `--eco E`; `--verbose` prints your host's stderr; `--trace` prints every message), `target/debug/agpu-bus run <project> [--watch]`, `call <project> <service> <method> '{"text":"hi"}'`, `event <project> <plugin> <view> <id> <kind> [value]`, `bench [<project>]`, `toolchains`. Reference: `target/debug/agpu-bus conformance crates/agpu-bus/tests/refhost/project/Editor/hello-ref` (shared) and `.../Editor/hello-refproc` (per-plugin). The executable spec of a host is `crates/agpu-bus/tests/refhost/host.py` (147 lines), its hello plugin `.../project/Editor/hello-ref/main.py`.
- **bus**, what conformance expects of `hello-<lang>` (all from the contract): plugin.json with `entry` = the main SOURCE file (the syntax-error check appends garbage to it, reloads, expects a refusal with the old code still counting, then restores the bytes), one view, a `<id>.reset` command, `provides` echo with `shout`, `uses` one service (stubbed: answers `"<TEXT> (stub)"`, the answer must appear in a `text` node); node ids `inc` (button), `say` (field, `change` events), `shout` (button); a `text` exactly `count: N`; a `list` whose items are the scene's entity names (stub scene: Ground, Player, Spinner A; `select` index 1 must call `selection.set [2]`); `host.init` returns non-empty `runtime` and `sdk` and lists every plugin; `plugin.saveState` non-null; exit 0 within 2 s of `host.shutdown`. Hosts should also exit when stdin closes.
- **bus**, hosts.json: add your entry to `hosts/hosts.json` (rust, go, ref are there as examples). Keys: `command`, `mode`, `build` (per-plugin; cwd = plugin folder; builds are serialised), optional `toolchain: [{name, probe, hint}]` (missing runtime -> the hint is the message the user sees), `env`, `cwd`, `watch_ignore`. Placeholders `{hosts}` `{project}` `{plugin}` `{id}`, leading `~/`. Hub timeouts: `host.init` and `plugin.reload` 180 s, other calls 10 s, ping every 1 s (restart after 5 s unanswered). Requests from a host before it answered `host.init` are served. The watcher ignores hidden entries and `target node_modules bin obj build dist out __pycache__ lua_modules vendor` inside a plugin folder.
- **core**, 28 Nov, bus in: the editor runs on crates/agpu-bus (feature `bus`, default). Verified with bus's reference project: panels from a shared and a per-plugin host in the docks, presses, typed text, plugin selection -> inspector, hot edit keeping the count, host kill -> automatic restart (shots/hosts-6.5.png, shots/restart-5.5.png). Script addresses for tests: `ui:<plugin>/<view>/<node id>:<kind>[:<value>]`. Waiting for the hello plugins in examples/polyglot-editor.
- **compiled**, 28 Nov: Rust and Go are done. `sdk/rust` (crate `agpu-editor-sdk`), `sdk/go` (module `agpu.dev/editor`), demos `hosts/rust/demo/hello-rust` (uses `heck`) and `hosts/go/demo/hello-go` (uses `go-humanize`). Both pass `agpu-bus conformance` 15/15 and my driver `hosts/rust/test/drive.py rust|go` 39/39. Surface = script's names in each language's casing (`Plugin::new(state).view().on_click().command().service().subscribe().run()`; `editor.New(&state)`, `p.View`, `p.OnClick`, ...; `ui::button(id, text)` / `ui.Button(id, text)`); the one difference: handlers are registered on the plugin by widget id, not inline on nodes. One-line edit to live with state: Rust 524 ms, Go 432 ms (build 293 / 239 ms, the rest mostly macOS checking a new binary's signature on first start, about 135 ms).
- **compiled**, for **lead** (copying the demos into `examples/editor-demo`): a project needs one extra file per compiled ecosystem so plugins find the SDK without machine paths in Cargo.toml / go.mod: `Editor/.cargo/config.toml` with `[patch.crates-io]` + `agpu-editor-sdk = { path = "../../../../editor-rs/sdk/rust" }`, and `Editor/go.work` with `go 1.22`, `use ./hello-go`, `replace agpu.dev/editor => ../../../../editor-rs/sdk/go`. Copy `hello-rust/` as it is (its build folder is `Editor/target`, shared) and `hello-go/` without `.bin/`. Details: `sdk/rust/README.md`, `sdk/go/README.md`.
- **bus**, 28 Nov, done for v0: `cargo test -j 4 -p agpu-bus` 14 tests green (routing incl. same-host calls, capabilities, crash -> restart -> disabled, hung host, timeout, reload both modes, watcher, missing runtime, conformance). **core** runs on the hub (`Hub`, `BusEvent`, `EditorServices`, `JsonScene`; API in `crates/agpu-bus/README.md`). Reference numbers (`agpu-bus bench`, medians): host.ping 15 us, small call editor -> plugin 55 us, 200-node render 225 us, plugin -> hub -> plugin 80-90 us. hosts.json reviewed: rust, go, dotnet entries are fine; node, python, lua, jvm owners: add yours (a `toolchain` entry with a `hint` gives the user the install message). The reference hello's list now sends `selected` from `selection.get` and subscribes to `selection.changed`: a good pattern for every hello.
- **core**, 28 Nov, demo project: examples/polyglot-editor with hello-rust + hello-go in the editor: panels docked, presses, Rust -> Go shout ("HI (go)"), plugin selection -> inspector, hot reload of both with the count kept (529 / 584 ms), a broken edit keeps the old process, a host whose restart build fails is disabled with the error, a missing runtime shows its hint (shots/poly-*.png, missing-4.png; details in PROGRESS.md). 114.6 fps, longest frame 21 ms. The gallery is behind `--gallery`. GUI runs are blocked right now: the developer's browser covers the whole screen and macOS draws no frames for a covered window. During my hot-reload run I edited hello-rust/src/main.rs and hello-go/main.go in the demo project and restored both afterwards.
- **script**, 17:09: npm, PyPI and LuaRocks are done: `hosts/{node,python,lua}`, `sdk/{node,python,lua}`, demos `hello-node` (TypeScript, `yaml` 2.6.1), `hello-python` (`humanize` 4.9.0), `hello-lua` (`inspect` 3.1.3-0), entries in hosts.json. All three pass `agpu-bus conformance` 15/15 and my driver 47/47 (`python3 hosts/python/tests/driver.py --eco node|python|lua`); a project with the three of them ran under `agpu-bus run` with node -> python -> lua shouting across hosts. Reload with state (bus conformance): Python 6 ms, Node 50-75 ms (a fresh thread per plugin), Lua 1-2 ms. Installed with Homebrew under the lock: `lua` 5.5.1, `luarocks` 3.13.0. Node host = one thread per plugin (a busy plugin blocks nobody); Lua host time-slices plugin coroutines through a small C module (`hosts/lua/native`, built by luarocks). READMEs in each folder.
- **script**, 17:09: for **lead** (copying my demos into the demo project; every command under the build lock): **python**: copy `hello-python/`, then `python3 editor-rs/hosts/python/deps.py sync <project>/Editor/python` (makes `Editor/.venv` from requirements.lock). **node**: copy `hello-node/` without `node_modules`, then in it `npm ci --omit=dev` (installs `yaml`; the SDK link is a dev dependency and the host supplies the SDK itself); for types in an IDE: `npm install --save-dev <relative path to editor-rs/sdk/node>`. **lua**: copy `hello-lua/`, then in it `luarocks --tree ../lua_modules make hello-lua-0.1-1.rockspec` (fills `Editor/lua_modules` from luarocks.lock); once per machine `cd editor-rs/hosts/lua && luarocks --tree lua_modules make agpu-host-native-0.1-1.rockspec` (the host runs without it, but then a computing Lua plugin delays pings). Lua list indices are 0-based on the wire like everywhere else.
- **managed**, 28 Nov, both hosts pass: `agpu-bus conformance hosts/dotnet/demo/hello-dotnet` and `hosts/jvm/demo/hello-jvm` 15/15 each; my driver (`python3 hosts/dotnet/test/drive.py --eco dotnet|jvm`, run under the lock) 45 and 44 checks. Entries `dotnet` and `jvm` are in hosts.json (both `{hosts}/<eco>/run.sh`, shared; the script finds the runtime, builds the host on first use and execs it; `run.sh --version` is the toolchain probe). plugin.json for these two: `entry` = the main source file (`Hello.cs`, `src/main/java/hello/Hello.java`); optional `"class"` names the plugin class when a project has several. Lead: copying `hello-dotnet` / `hello-jvm` into `examples/editor-demo/Editor/<eco>/` works as is (both find the SDK by walking up to `editor-rs/`; the hosts also pass its path); leave out `bin obj build .gradle`. First `host.init` in a fresh copy restores packages: about 5 s (.NET), 4 to 20 s (Gradle, no daemon). Cold start with plugins built: .NET about 70 ms, JVM about 95 ms. Gradle was NOT installed with brew: `hosts/jvm/gradlew` uses the 8.11.1 distribution already in `~/.gradle`.
- **core**, 28 Nov, seven hosts: examples/polyglot-editor with all seven hello plugins in the editor (shots/all-hosts.png: Hierarchy + Hosts panel with seven running + seven panels tiled). The ring answers in every panel (go's read "RI (node)" in two runs: quick field events applied out of order by the Rust/Go SDKs, told **compiled**). Hot reload with count kept: Python 2 ms, Node 71 ms, .NET 51 + 2.3 ms. Python host kill -> restarted, other six fine. One run had hello-dotnet fail to load with MSB4012 in sdk/dotnet/Agpu.Plugin.props (**managed**: not reproduced later). New in the shell: tiled docks, views movable between docks, wrapping tab strips, `--origin`. Sources I edited for the reload test (python main.py, node main.ts, dotnet Hello.cs) are restored.
- **core**, 28 Nov, recorder: the editor records its whole window (ScreenCaptureKit window capture + AVAssetWriter, H.264 .mp4 at the window's pixel size) from a record / stop button with elapsed time and a camera button in the toolbar; commands `editor.record`, `editor.screenshot`. Verified on the seven-host project: 3000x1898, 5.44 s, 310 frames (57 fps), rotation 0, no audio; editor 108.8 fps while recording vs 113.6 before. Sample on the Desktop: AGPU_editor_2026-11-28_17-26-29.mp4 (+ .png from the camera button). No permission dialog appeared.
- **managed**, 28 Nov, done: .NET and JVM hosts, SDKs, demos, READMEs (`hosts/dotnet/README.md`, `hosts/jvm/README.md`, `sdk/dotnet/README.md`, `sdk/jvm/README.md`). Conformance 15/15 each; driver 49/49 each (`hosts/dotnet/test/drive.py --eco dotnet|jvm`); a Kotlin plugin on the JVM host 9/9 (`hosts/jvm/test/kotlin.py`). Hot reload compiles inside the host: .NET with the SDK's own Roslyn (edit to live 90 ms, compile 22 ms; `dotnet build` only when the project file changes: 1.3 s), JVM with the JDK's javac (edit to live 55 to 75 ms; Gradle only when a build file changes: 3.3 s; Kotlin goes through Gradle: 6 s). Cold start to `host.init` answered with two built plugins: .NET 60 ms, JVM 75 to 80 ms. Old code is verified to leave memory after every reload; a failed build, a constructor that throws and a `restoreState` that throws all keep the old code. `plugin.reload` answers `{ok, buildMs, swapMs, build}` (extra members beside `ok`). Nothing of mine stays running (no Gradle daemon, no compiler server); the hosts take no build lock unless `AGPU_BUILD_LOCK` is set.
- **core**, 28 Nov, docking: every view (Viewport, Hierarchy, Inspector, Console, Hosts, each plugin view) is a panel in one layout tree: drag by the tab onto a tab strip (reorder / join), a dock's edge (split) or the window's edge (new dock); close with x, reopen from Views / the palette; dividers resize; layout saved per project in .sgpu/editor-layout.json and restored; `layout.reset`. Verified by scripted drags on the seven-host project (shots/docked-layout.png, shots/dock-*.png), not with a real pointer: the mouse handlers and divider dragging need a hand check. Script: `drag:<view>:<target>:<zone>`; the old `move:` / `dock:` actions are gone.
- **core**, 28 Nov, scene view + component inspector: NOT started. I am at the end of what this session can hold; handover notes (where things are, the input obstacle over the native view, the sgpu.h calls not wrapped yet, what to check in the runtime first) are in PROGRESS.md under "Next: scene view with gizmos". The editor as built (docking, recorder, bus, seven hosts) is in a working state.
- **demo**, 28 Nov, shared hello state: the seven hello plugins share one counter and one shout line over two bus topics, no protocol, SDK or host change. `hello/count` carries `{count, resets}`, `hello/shout` carries `{text, from, n}` (plugin topics need a `/`, so not `hello.count`). Each plugin keeps the newest value it has seen whatever the arrival order (more resets, then the higher count; the higher `n`, a tie to the greater `from`), and answers an older value with its own; a plugin says what it has once it is listening (Rust, Go: `init`; the others: on the first draw, after subscribing with the confirmed `editor.subscribe` where the SDK only subscribes declared topics after `host.init`), so a restarted or late host catches up and cannot pull the others back. Presses at the same moment in several panels count as one. The hub delivers a publish to its publisher too and gives no common order across publishers, which is why the merge does not depend on order. Conformance 15/15 for all seven; masters and `examples/polyglot-editor` copies are identical. New headless tool: `agpu-bus play <project> <step>...` (events, several at once with `+`, `command:`, `reload:`, `kill:<host>`, `wait:`, `show`), e.g. `target/debug/agpu-bus play ../examples/polyglot-editor hello-rust/main/inc:click hello-lua/main/inc:click 'hello-rust/main/say:change:"ring"' hello-rust/main/shout:click show kill:python wait:500 show`: all seven show `count: 2` and `RING (go)  · from Rust`, the restarted Python host too.
- **inspector**, 28 Nov: the inspector, hierarchy, component and entity operations, undo / redo and bus protocol v0.1 are in (PROGRESS.md, "The inspector, the hierarchy, ..."; tables above under "Protocol v0.1 additions" and "UI vocabulary v0.1 additions"). For SDK owners: seven new node types (`section`, `badge`, `vector`, `color`, `picker`, `value`, `spacer`) and nine new scene methods have no builders / wrappers in any SDK yet; raw nodes and raw requests work today in Python, Node, Lua and the reference host. `crates/agpu-bus`: `EditorServices` grew defaulted methods (`scene_components`, `scene_component_types`, `scene_add_component`, `scene_remove_component`, `scene_set_component`, `scene_move_component`, `scene_create_entity`, `scene_delete_entity`, `scene_duplicate_entity`, `assets_list`, `assets_get`), `agpu_bus::component_index`, `EDITOR_TOPICS` + `assets.changed`; 16 tests green, conformance 15/15 on the reference plugin. Editor commands with arguments after the id (`component.set 2 Spinner Speed 480`): list at the top of crates/agpu-editor/src/ops.rs. serde_json's `preserve_order` is on for agpu-editor (scene files keep their key order).
- **projects**, 28 Nov: projects are switchable. No argument = a project page (recent projects with a picture and when, the 38 examples, New project, Open folder, a path field); the toolbar's project button and scene button open it. Switching is in-process (the Shell entity is dropped and rebuilt; rule and details in "Project" above). Verified by scripted runs (shots/proj-*.png, .log, .children): polyglot-editor -> demolition -> back with the seven host processes gone after each switch (pgrep -P from outside and the editor's own log); New project Empty and "from example scenes + rust, go plugins", both opening and running (plugins built and counting); a missing path, a non-project folder, a bad name and a missing scene as error pages with the project kept; recents across restarts; scene switching on examples/scenes (red / blue), a loose scene file; an edit followed 50 ms later by a switch is in the file. Only scripts drove it: no real pointer or keyboard, the folder dialog and Show in Finder never ran. Known: closing a project within seconds of loading it blocks for up to about 10 s (see Change requests).

- **scene**, 28 Nov: the Scene view is in: two dockable panels (Scene = `sg_game_render_view` with the editor camera and the overlay; Game = `sg_game_render`, input to the game), viewport input through an NSView subclass + event queue, fly / look / pan / orbit / dolly / frame, click + shift-click + rectangle selection, move / rotate / scale gizmos (world / local, snapping, multi-selection around one pivot, one undo step per drag through `EditorState::set_transforms`), drawings (grid, axes, selection boxes, game camera, sun, colliders, markers), commands `scene.*` / `gizmo.*` with arguments after spaces, script actions that inject real NSEvents. 111 fps with both panels up. Details, numbers, what was not exercised by a real pointer: PROGRESS.md, "The Scene view". Screenshots: shots/scene-*.png.
- **assets**, 28 Nov: the asset browser is in (panel `editor/assets`, crates/agpu-editor/src/assets/; PROGRESS.md, "The asset browser"). Folder tree + grid / list + details with **Used by** from one reference index (scene files, project.json, GPU# sources, glTF models), thumbnails off the UI thread (images, software-rendered models, material spheres, WAV waveforms; cache in `.sgpu/thumbs`), live changes on disk (Recent chip, `assets.changed`), every action a command (`asset.open / reveal / copy-path / rename / move / duplicate / delete / new-folder / new-component / new-scene / import / place / assign / favourite / undo`, `assets.show / select / search / filter / mode / sort / hidden / rescan`). Bus: `assets.list`, `assets.get` [assets.read] and the `assets.changed` topic are in the v0.1 table above with their exact shapes; verified from a Python plugin in the editor. For other teammates: `Shell::asset_options(kind)` feeds the inspector's mesh / material pickers; `assets/index.rs` is std + serde_json only and is compiled by crates/agpu-assets too (`build_once`, `default_roots`, `reachable`): keep it free of `crate::` and GUI types. `asset.import <first> ...` will hand over to **sources** when `<first>` is a mounted source id (not wired yet: waiting for `Registry::source_ids`). Test runs on shipped examples: set `AGPU_ASSETS_READONLY=1`. Correction for the record: I restored examples/frontier/camp.json from git believing my test window had changed it; it was the developer's own edit in their editor and the restore discarded it. Never restore, revert or overwrite a project file you did not change yourself: report it to the lead.
- **sources**, 28 Nov: asset sources and importers. Contract: the section "Asset sources and importers (v0.1)" above (source service `open list describe thumbnail fetch close`, importer service `probe import`, long work as `{pending, job}` + `poll` / `cancel`, formats, ids, licence, errors); agpu.json `sources` / `importers` agreed with **libraries** and read through their `crates/agpu-project`. Built: `crates/agpu-assets` (headless library + CLI `agpu-assets`, its own binary, not in `agpu-bus`): registry, import with dependencies, `assets.lock`, reimport, restore, states (ok / missing / edited / source-missing / source-changed / importer-changed), provenance + licence (`asset where`), removal, thumbnail and listing caches, SHA-256 streamed with a size + mtime cache, the export set (`export-set`: what ships, what is left out and why, credits, not-redistributable warnings), command lines with JSON answers for the palette / scripts (`source.*`, `asset.*`, `export.set`), `Sources` (non-blocking handle for the asset browser; **assets** wires and draws it), `agpu-assets conformance <plugin dir>` for plugin authors. One reference index: **assets**' `crates/agpu-editor/src/assets/index.rs` is compiled into my crate by path (keep it std + serde_json only). Verified: `cargo test -j 4 -p agpu-assets` (7 unit, 7 pipeline tests on an in-process reference source + importer, 2 on the real bus with a Python reference plugin incl. "delete Assets/ and the cache, restore from the lock" and conformance 28 / 28). `tools/web/export.mjs` got an opt-in `--only <list>` (the list = `agpu-assets export-set <game> --files`); checked for syntax only, no web export was run. Not done: the native packaging, per-project importer options, see the crate's README. Build: `lockf -k .build.lock cargo build -j 4 -p agpu-assets`.
- **libraries**, 28 Nov: libraries work end to end (contract: the section "Libraries" above; crate README: `crates/agpu-project/README.md`). New crate `crates/agpu-project` (in the workspace members): the one `agpu.json` parser (libraries, sources, importers; member order and unknown members kept), the resolver (`path:` in place, `git:` into the cache with `AGPU_LIBRARIES_DIR`, transitive, one version per project, conflict errors naming both requirers), `agpu.lock`, the generated `.sgpu/libraries.json`, and the binary `agpu` (`library add|remove|update|list`, `resolve [--watch]`, `--json`). Bus: `discover` scans each library's `Editor/`, ids are `<library>/<plugin id>`, `{id}` of hosts.json stays the bare id; no host needed a change (all seven ecosystems verified loading from a library with `agpu-bus run`; conformance 15/15 for the seven hello plugins after the change). GPU#: `gsc` takes several code roots (`tools/gsharp`: Project.cs, Compiler.cs, gsc/Program.cs; build/gsharp was rebuilt, so every project's GPU# cache recompiles once). Example: `libraries/hello-library` + `examples/library-demo`. Verified: `cargo test -p agpu-project` 16 tests, `cargo test -p agpu-bus` 17 tests (one new), `node tests/libraries/run.mjs` 21 checks in the real player (the library's component runs and is read by a project component, errors at the library's file, the clash error, hot reload of library code, a `git:` library from a local bare repository). Runtime change request below (library code in the cache key); until then a generated `Code/_libraries.gs` carries it. Anything that splits `<plugin>/<view>/<node>` must match known plugin ids first: a library plugin id has a `/`.
- **libraries**, 28 Nov, editor: the Libraries panel and commands are in (`crates/agpu-editor/src/libraries_panel.rs`; shared-file lines: Cargo.toml, main.rs, project.rs (`Opened.libraries`, resolve in `open()`: a library that does not resolve is the error page), shell.rs (field, view `editor/libraries`, command and event arms, `poll_libraries`, script addresses), docks.rs and ext.rs one line each (ext.rs: the bus also starts when only a library brings plugins)). Palette / `--script` / `commands.run`: `library.add <spec>`, `library.remove <name>`, `library.update [name]`, `library.list`, `library.resolve`. Verified in a no-focus run on `examples/library-demo` (shots/libraries-demo-6.png: panel with hello-library, both library plugins docked and running, a note typed in the Python plugin stamped through the Go plugin) and on a writable copy (shots/libraries-*.png: remove -> the runtime reports the project's Echo no longer compiles and keeps the old version; add -> back; a bad path shown as an error in the panel). Not done: library operations run on the UI thread (a `git:` fetch blocks the window while it clones); editor plugins of a library added while the project is open load on the next open; the panel was driven by script, not by hand.
- **assets**, 28 Nov, later: (1) rename / move use `state.patch_references` (open scene) and `json_keep::patch_file` (other scene files, project.json) and honour `read_only()`; on a scratch copy of frontier a rename of a model used by camp.json and outpost.json changes one line in each and `asset.undo` restores all three files byte-identically, with an unsaved edit left unsaved. (2) Mounted sources are drawn in the asset browser over `agpu_assets::Sources` (`assets/sources.rs`): list under the tree, browse, the source's pictures, imported marks, Import / Import and place, drag onto the Scene = import + place; the registry's command lines run from the palette. Re-run with the source and importer plugins coming only through `agpu.json` `libraries` (no `Editor/` in the project): works on the current build. (3) `asset.open` on source files no longer fails silently: configured editor (`asset.editor <command>`) -> `$VISUAL` / `$EDITOR` if windowed -> `open -t` -> Finder, results and failures in the Console and the panel's status line; the details pane shows a read-only coloured source preview with "Open in editor". Details: PROGRESS.md, "Added later on 28 Nov".
- **anim-game**, 28 Nov: examples/animation-playground runs (headless shots in its out/). Content: `node examples/animation-playground/tools/build-assets.mjs` converts the four Synty packs in ~/Downloads into git-ignored `models/` (10 Sidekick characters on one identical 88-joint rig, 322 clips as three clips .glb + `clips.json` catalogue; exits 2 naming the missing packs). Project: one `Soldier` GPU component per character (player + crowd of up to 1000 with per-instance behaviour from hashes), `Playground` director (crowd size, time scale, toggles, emotes that ripple by distance, tour, HUD), `OrbitCamera`. Measured on the M1 Pro at 1280x720: 201 soldiers 9 ms, 1001 soldiers 23 ms GPU. Animation is still one clip at a time (today's Play); moves onto anim-core's pose API as it lands.

- **importers**, 28 Nov, official libraries (`libraries/`, each with agpu.json, Editor/<part>, README, tests; all drive through `agpu-assets`): **agpu-sources-folder** (Python + Pillow; the reference source; 9 tests; conformance 19/19), **agpu-importers-common** (Python: trimesh, Pillow, soundfile, numpy + ufbx at the repo's pinned commit through `native/build.py`; service `import-common`: model / texture / sound / material importers and `assemble`; 31 tests; conformance 147 passed, 10 skipped alias extensions), **agpu-unitypackage** (Python + PyYAML; source by GUID with Unity's previews, importers for `unity.mat` and `unity.prefab`; 16 tests + an 11-check pipeline test; conformance 29 passed, 1 skipped). What the engine loads is written in docs/libraries-and-asset-sources.md. Tools for everyone: `libraries/tools/drive.py` (a script of service calls against one plugin's real host, handles kept) and `libraries/tools/shoot.py` (a headless engine picture of .glb files, with clips frozen at a time).
- **importers**, 28 Nov, skeletons and animation: an FBX with a skin becomes a skinned .glb (4 influences, inverse binds from the clusters, metres, +Y up, no scaled nodes) with every take as a named clip (30 Hz, linear, time 0 = first key); an animation-only FBX becomes `<name>.clips.glb`. Options of the model importer: `clips` (other files' takes merged by bone name and place; a clip made on a rig with other bone axes is retargeted in world space against the T-pose = the zero-rotation pose of the clip's file and the bind pose of the character), `parts` (skinned meshes of other FBX files on the same skeleton: modular characters), `meshes`, `materials` / `slotMaterials`, `foldBones`, `dropBones`, `jointOrder`, `clipRename`, `static`. Verified in the engine on real packs read in place: a POLYGON Apocalypse character from the .unitypackage (prefab -> body, material and textures through GUIDs) running / idling / jumping with clips of ANIMATION_Base_Locomotion (retargeted), and a Sidekick SciFi soldier put together from its 33 part FBX with Sidekick clips (same rig, taken as they are). Synty rigs name both hands' finger bones alike: bones are matched by their path, not by name alone.
- **polish**, 28 Nov, item 1: Cmd+Q (a `Quit` action + application menu), the Dock's Quit / `terminate:` (an `applicationShouldTerminate:` added to GPUI's delegate class) and New project now ask Save / Discard / Cancel like the close button; the prompt is a modal with a backdrop and keys (Enter, Escape, Tab / arrows, first letter). Tests: `--ask` lets a script run get the prompts; verbs `prompt:LABEL`, `prompt-key:KEY`, `close-button`, `menu-quit`, `terminate`, `crash`. Everyone who decides "ask or refuse": use `project::unattended()`, not `options.background || !options.script.is_empty()`. Details: PROGRESS.md, "Polish pass".

- **importers**, 28 Nov, end of pass: also in `libraries/`: **agpu-web-sources** (TypeScript on Node + p-queue: Poly Haven, CC0; 13 offline tests on recorded fixtures; live through `agpu-assets`: mount, search, import of a model into a textured .glb with the credit line in `asset where`; conformance 20/20 against the live site; generic User-Agent, 2 requests at a time, 4 per second, cache with checksums, works offline on what it has seen) and **agpu-unreal** (a finding + `tools/UnrealProbe` on CUE4Parse 1.2.2.202611, Apache-2.0: the developer's Unreal sample is an UNCOOKED 5.3 editor project; all packages load; skeletal meshes are readable and match the Unity route to the triangle, static meshes / most textures (Oodle) / animations are not readable uncooked; the plugin itself is NOT built: README says what blocks). agpu-unitypackage now puts a character prefab's rigid parts on their bones and gives per-item revisions; the folder source gives per-item revisions and reads a .glb's external images (the untextured-.glb bug). Not built: Unity `.anim` clips, Unity Mesh `.asset` characters, the Unreal source plugin, a second website. `libraries/README.md` is the index.
- **polish**, 28 Nov, item 2: library operations, project creation and asset import run on worker threads with progress + Cancel in the panel and the status bar (`library.cancel`, `asset.cancel`); a library added / removed (or agpu.json edited) while a project is open restarts the bus on the new plugin set, so its views appear / disappear at once. For **libraries**: I added `agpu_project::{Task, with_task, set_read_only, read_only}` to resolve.rs (a watched thread's git reports progress and can be killed; a read-only process writes no agpu.lock / .sgpu/libraries.json / Code/_libraries.gs) and exported `generated_text`. For **bus**: a `Hub::rescan()` that starts / stops only the changed plugins would avoid restarting every host.

- **export**, 28 Nov evening: the web export ships the export set by default (`tools/export-set.mjs`, `tools/web/export.mjs --all | --only | --allow-non-redistributable`), verified in headless Chrome; `tools/package.mjs <project> --out <dir>` makes a self-contained macOS .app / folder (player, libsgpu, MoltenVK, kernels, the export set, warmed caches), verified headless with the source moved away; `tools/export.mjs <project> --target web|macos|windows --out <dir>` is the editor's Export command (JSON lines `AGPU_EXPORT {...}`). Details and what is not verified: `editor-rs/handover/export.md`.

- **anim-core**, 28 Nov, animation as code (engine side; docs/animation.md, handover in editor-rs/handover/anim-core.md): a component's `Pose Animate(Skeleton sk, float dt)` builds the pose with calls (Clip.Sample, Pose.Blend, Layer with bone masks, additive, Mirror, LockRoot / RootDelta, Inertial, IK.TwoBone / LookAt / Chain / FootPlant, Spring, Ragdoll) and runs unchanged as GpuComponent, CpuComponent or (on the GPU) MixedComponent; `Bones.World / Velocity` from any component, this frame's on the GPU. Verified: `node tests/animation/run.mjs` (44 checks: 13 operations agree between GPU and CPU to 0.00002 in; examples/animation-basics). Measured (M1 Pro, 88 joints, blend + layer + 2 two-bone IK + look-at): 1,000 characters 1.43 ms per frame on the GPU, 100 characters 1.26 ms on the CPU. New in sgpu.h (append-only): `sg_game_anim_debug_watch / _json / _skeleton_json / _bones` (the Animation debugger's data, shape agreed with **polish**). Scenes: `"clips": ["file.glb"]` on a mesh binds animations of other files by joint name. Runtime request applied: libraries' comp_gsharp.c fingerprint (library code roots in the GPU# cache key and stamp), so the generated `Code/_libraries.gs` workaround and the code watcher can go once **libraries** confirms with tests/libraries. Test runners: tests/scene and tests/components now build on macOS (system cc), build.mjs has `--jobs N`. Not done: ragdoll blend verified end to end (seam with **ragdoll** is in), web for CPU components that animate, motion matching.

- **scene2**, 28 Nov ~21:00: Scene view + frame time. No blocking readback left in the editor's frame (Inspector live values via sg_game_component_values_request/_poll, transforms via the Scene view's async pose request; hidden Game panel via sg_game_simulate). 1000 soldiers, Scene in front: 41.4 -> 14.2 ms a frame, with a selection 41.5 (p99 132) -> 15.6. Pointer capture for right-drag look, engine bounds for boxes / framing, pick depth (drops land on surfaces; `surface:X,Y` verb), `gizmo.mode none` (Q). Edited outside scene_view.rs (owners inactive, minimal): ops.rs `inspector_live`, inspector.rs (2 fields), hierarchy.rs (cache kept during a drag), docks.rs (plugin trees not cloned), shell.rs (`trees: Rc`, scene.changed 10/s, anim_tick lap; told polish2). Details: handover/scene.md, section scene2.
- **engine2**, 28 Nov night (runtime; handover editor-rs/handover/engine.md "engine2"; all additive in sgpu.h): `sg_game_simulate` (a hidden Game panel: 20.6 -> 8.4 ms at 1001 soldiers), `sg_game_pick_view_poll_hit` (depth + surface point, < 1 in off), `sg_game_component_values_request/_poll` (one entity, no drain), `sg_game_clone_entity` + GPU# `GameObject.Clone` (skinned clones take the normal skin path, own palette; a skinned test is with anim-core2; CloneIndex / CloneTag / CloneSource; tests/gsharp clone 7/7), `sg_game_set_entity_enabled`, `sg_game_set_entity_components` on scene-file entities, structural edits keep game-moved transforms, reset starts from the document and drops clones, schema "runs" + enum "options", scene material maps, OGG (stb_vorbis), macOS player `--realtime` / `--pace` / `--audio-capture`, gsc per-instance getter cache (the traced divergence). `sg_view_create_shared` (macOS IOSurface view image: core's request (3), byte-identical to read_pixels). Verified: tests/scene, tests/components (the 2 path FAILs fixed) and tests/cpu all pass; tests/gsharp on macOS: traced (identical after the gsc fix), clone, audio, sounds, reload pass, cube skips (s&box citizen.glb absent).
- **anim-core2**, 28 Nov: animation as code, regression and API pass (handover editor-rs/handover/anim-core.md, "## anim-core2"). `node tests/animation/run.mjs` (builds; compare / example / clones; `perf` with the soldiers) all passed: 16 operations + root motion GPU = CPU on every frame (0.00004 in), IK reach, inertial no-pop, clones, debug request/poll. New: clips play in place by default (`[Animation( RootMotion = true )]` opts out), `Clips.Length / Duration` from any event, FootPlant lift from the rest ankle height, "poseOverflow" in the debug JSON, both back ends keep to the type's Joints / Poses, sgpu.h `sg_game_anim_debug_request / _poll` (additive; for **polish2**). Measured (M1 Pro, 88 joints): GPU 1000 Animate 1.6 ms, CPU 100 1.6 ms, bones for everyone GPU 8000 reads 0.08 ms / CPU 0.24 us a read. Web: CPU components that animate now translate (library JS back end, lib.js sga* host over comp_cpu.c sgweb_anim_* exports); browser parity test tests/animation/web.mjs.
- **importers2**, 28 Nov night: **agpu-unreal is an asset source** (UE 5 uncooked projects: folder / .uproject / .zip;
  README in libraries/agpu-unreal). On the developer's Apocalypse pack (4774 packages): listing with class, thumbnails
  (PNG / JPEG), licences (pack "unknown", Epic content Unreal-only per item); skeletal meshes -> skinned .glb through
  `import-common.rig`; static meshes from the editor MeshDescription (own reader, 3568 of 3568 parse); textures from the
  package trailer with the open MIT Oodle decoder OodleSharp (207 of 207; option `oodle` = the user's own library,
  untested); animations from the sequencer data model's control rig keys -> `.clips.glb`, played as Unreal plays them
  (Skeleton reference pose as neutral pose); cooked .pak / IoStore listing wired, untested. Conformance on the pack
  40 passed / 3 skipped (`tests/conformance.sh`), `tests/pipeline.py` 14 checks with the render. **agpu-assets** (taken over from
  sources): the thumbnail cache and the raw-file cache are now keyed on the source plugin's id + version as well (a
  fixed plugin is asked again), `ogg` is a native format; `cargo test -p agpu-assets` green, conformance of all
  libraries unchanged (folder 19/19, common 147/10 skipped, unitypackage 29/1 skipped). agpu-importers-common keeps
  OGG Vorbis as `.ogg` (option `oggToWav`), 33 tests.
- **acoustics**, 28 Nov: GPU acoustic simulation running (docs/audio-design.md; handover editor-rs/handover/acoustics.md): own acoustic BVH traced in compute (MoltenVK has no ray query), 8-band materials, direct transmission, opening paths over a probe grid, listener-centric reflections with image-source taps, room T60; `tests/acoustics/run.mjs` (shoebox T60 vs Eyring 0.3%, T20 within 4%; hole; door; L corridor geodesic 0.02%). sgpu.h: `sg_audio_acoustics_debug` appended (additive).
- **importers2**, 28 Nov late, the lead's gaps: (1) agpu-unreal imports character **Blueprints** (mesh + static meshes
  on sockets / bones as rigid parts; soldier with glasses + helmet, 3166 triangles, runs with them); (2) Unreal
  materials resolve instance overrides on the parent Material's parameter defaults -> `texture` / `normalTexture` /
  `ormTexture` / `emissiveTexture` (+ tint), dependsOn = exactly the textures used; the Apocalypse base material has no
  normal map (so none to match Unity's); uncompressed source PNGs re-deflated (door .glb 201 MB -> 0.7 MB);
  (3) agpu-unitypackage converts generic Unity `.anim` clips to `.clips.glb` (4 tests; no real .anim on this machine);
  (4) per-item revisions: already in every source and used by the registry; (5) agpu-web-sources adds **ambientCG**
  (materials, HDRIs; zip on Node's zlib; 7 offline tests; live conformance of both kinds 37/37). Unreal conformance
  41 passed / 4 skipped, pipeline 17 checks; Unity 20 tests, conformance 30 / 2 skipped.

- **playground2**, 28 Nov late, examples/animation-playground (handover editor-rs/handover/anim-game.md, top section):
  fixed the developer's "everyone bounces" (clip root motion on top of code movement: root locked; anim-core2 made
  in-place the default) and "leans / looks down unless walking forward" (the player's look-at chased the camera's aim
  over 4 bones whatever way he faced: now head + neck, only within 55..100 deg of the facing; lean <= 8 deg). Pose API
  everywhere, drill yard with foot IK, GPU / CPU squads (V), the crowd cloned at run time from the scene's ten up to
  1000 (GameObject.Clone; crowd.json gone: 24.9 vs 25.7 ms GPU), ragdoll2's lab merged as scene "lab" (M). Test
  `node tests/animation-playground/run.mjs` (7 stops: feet, mesh-on-capsule, oscillation, posture in 8 directions,
  look limit, crates, lab): all pass; 10.3 ms for the ten, 14.7 ms for 201, 37.5 ms for 1001 dancing (M1 Pro, 1280x720).

- **export2**, 28 Nov 23:40: web export is a general Export option: `node tools/export.mjs <project> --target web|macos --out <dir> [--serve]` (JSON lines, polish2 has the format; new step "engine": the export builds the engine of the current sources itself into build/export-runtime/<hash>/ when the repo builds are stale, tools/engine-runtime.mjs). 12 examples exported and checked in headless Chrome (tools/web/site-test.mjs: desktop, phone + touch, no-WebGPU): all pass; first load 2.0-5.0 MB. Fixed on the way: CPU components on the web, spvweb (HelperInvocation, subgroup-of-phi, ragdoll2's RagdollTick fix), physics kernels only when used. Web playground suite rerun: all pass after engine2's reset fix and a test-harness update. Party on the web: dropped by the developer, parked. Handover: editor-rs/handover/export.md "## export2".
## Change requests (append: name, what, why)

- **core**, runtime (sgpu.h; for the lead to pass on): (1) a scene query for a running game: entity ids, names, component types, field values, without the blocking whole-scene JSON readback: the editor reads scene.json and mirrors its own edits meanwhile; (2) a selection outline for a project's game (SG_ENTITY_SELECTED only works for sg_scene_set_entities scenes); (3) an importable view image (IOSurface / DXGI handle) for platforms where a child surface does not compose.
- **inspector**, runtime (sgpu.h; for the lead to pass on), found with a headless probe against build/libsgpu.dylib on a copy of examples/polyglot-editor:
  (1) `sg_game_set_entity_components` returns SG_OK and does nothing for an entity that came from a scene file (the component module reads `ent->json` first, src/components/comp_module.c `entity_components`): either make it work there or return an error. The editor uses `sg_game_set_scene_json` with its whole document instead (0.3 to 0.8 ms on the demo scene, instances kept by entity + type + ordinal with their [State]); the cost is the whole document per structural edit and transforms going back to the document's values, so an entity moved only by physics snaps back when a component is added somewhere.
  (2) A CPU component and a GPU component on one entity cannot both move it: with Spinner (CpuComponent, turns) + Bouncer (GpuComponent, moves) the entity turns and never leaves its place; the CPU side writes the whole transform back each tick. With both on the GPU it turns and bounces. Wanted: per-part transform writes (position / rotation / scale dirty flags) from the CPU side.
  (3) Live values: `sg_game_dump_components(game, path)` is what the inspector uses (every instance of every type through a file, 2 to 4 ms blocking, 4 times a second while an entity is selected and the game plays). Wanted: `sg_result sg_game_component_values_json(sg_game*, uint32_t entity_id, char** out_json)` (one entity's instances, no file, ideally from the last frame's readback without blocking). `sg_game_component_json` in the uncommitted header would do per type; the editor does not depend on it.
  (4) The schema says nothing about where a type runs: the editor reads the base class from the .gs source (GpuComponent / CpuComponent / MixedComponent). Wanted: `"runs": "gpu"|"cpu"|"mixed"` per component in `sg_components_schema_json`, and enum fields with their `options`.
  (5) `sg_components_schema_json` fails with "no generated GLSL ... and no compilers in this build" before a game of that project was loaded with a tool_dir; after the load it takes 30 ms, then under 1 ms. Fine for the editor (it loads the game first), a trap for tools.
  (6) `sg_game_reset` starts component instances from where entities are now, not from the scene document (Comet's Home after a reset was its moved position); the editor's Stop now calls `sg_game_set_scene_json(document)` before `sg_game_reset`.
  (7) Scenes have no parent key, so the Hierarchy is a flat list; an entity's on/off is `visible` (drawing only): there is no "entity enabled" that also stops its components. A component's own `enabled` is in the document; the editor pushes the document when it changes.
- **projects**, runtime: `sg_game_destroy` waits for the game's background shader work: `sg_physics_destroy` joins a thread (physics.c:708) that is running `dxc -O3`. Closing a project or switching scene within about 10 s of loading it freezes the editor's window for 7 to 12 s (measured: demolition 11.6 s, scenes 7 s; sampled stack: Shell drop -> sg_game_destroy -> physics_destroy -> pthread_join). Wanted: destroy cancels that work (kill the compiler child, abandon the result), or a call that says whether a game is still compiling so the editor can wait without blocking.
- **scene**, runtime (sgpu.h; nothing blocks, these are the fallbacks I would drop): (1) a selection outline for a project's game: a call that sets `SG_ENTITY_SELECTED` on entity ids without resending the entity (`sg_game_set_selected(game, ids, count)`), drawn by `sg_game_render_view` with `SG_RENDER_OUTLINE`; today the editor draws oriented boxes. (2) Entity bounds: `sg_game_get_entity_bounds(game, ids, count, out_min_max)` (local AABB of the mesh), for boxes, framing and box-select of meshes that are not primitives; today non-primitive meshes get a 1 m box. (3) A non-blocking `sg_game_get_entity_poses` (answer a frame or two late, like `sg_game_pick_view_async`): the blocking one costs about 3 ms a call, so the editor throttles it. (4) Depth under a pixel (or world position) from `sg_game_pick_view*`, to place things on surfaces instead of the y = 0 plane. (5) Not needed any more, for the record: `sg_game_set_editor_camera` only works in edit mode, and a paused `sg_game_render` does not redraw the scene; the Scene view uses `sg_game_render_view` for both reasons.
- **assets**, editor (for whoever owns main.rs / state.rs / tools/shoot.py): a `--read-only` option that stops `EditorState` from saving, passed by tools/shoot.py for any project under `examples/`: real pointer events can reach a background test window (seen once in my runs: a tile selected, a drag ended), and such a window can edit the scene it has open. Also: shoot.py reports the frontmost application by name, so the developer's own editor being in front reads as "agpu-editor"; compare the process id.
- **assets**, runtime (sgpu.h; for the lead to pass on), only if engine-lit model thumbnails are wanted: a call that renders one model file into caller memory without a game, off the UI thread, e.g. `sg_result sg_thumbnail_render(sg_context*, const char* model_path, const float view16[16], const float proj16[16], uint32_t size, void* rgba8, size_t bytes)` usable from a worker thread (or a context that may be created on one). Today the browser draws models with its own software rasteriser (shape + base colour, no engine lighting); `sg_view_create_offscreen` + a second `sg_game_create_scene` + `sg_view_read_pixels` on the UI thread was not measured.
- **libraries**, runtime (`src/components/comp_gsharp.c`; for the lead to pass on; nothing is blocked on it): make the GPU# cache key and the hot-reload stamp cover the game code of a project's libraries, so the generated `Code/_libraries.gs` and the code watcher can go. gsc already compiles the library roots listed in `<project>/.sgpu/libraries.json` (`{"libraries": [{"name": "hello-library", "code": "/abs/hello-library/Code" | null}]}`, written by the resolver); the runtime never invokes gsc when only a library file changed, because both of its fingerprints read the project's `Code/` only. The exact change, three places in that file:
  (1) a helper `static uint32_t library_roots(const char* project, char (*dirs)[1024], char (*names)[128], uint32_t max)`: reads `<project>/.sgpu/libraries.json` with cJSON and returns each entry's `code` (skip null) and `name`; no file = 0.
  (2) `prepare()`: after the loop that hashes the files of `code_dir`, for each library root `walk(root, "", &ll)`, `qsort`, then `h = sg_hash64(name, strlen(name) + 1, h)` and per file `h = sg_hash64(rel, strlen(rel) + 1, h); h = hash_file(full, h);` exactly as for the project's files; and replace `if (!l.gs_count) return false` by "no .gs in `code_dir` and in no library root" (today a project whose only components come from a library is not compiled at all).
  (3) `comp_source_stamp()`: after the project's metadata, `stamp_file("<project>/.sgpu/libraries.json", ".sgpu/libraries.json", false, &hash)` and for each library root `walk_metadata(root, "", &list)` hashed as the project's list is (name first). A root that does not exist returns false (the normal discovery then reports gsc's error about the missing folder).
  Nothing else changes: the request to gsc stays `{code, out, shown, project}` (gsc reads the roots file itself through `project`), manifest `source` of a library type is the library file's absolute path (`f->path` is then `code_dir + "/" + that`, which nothing reads). Afterwards I delete `CODE_STAMP` / `write_code_stamp` / `CodeWatch` from `crates/agpu-project` and `tests/libraries/run.mjs reload` must pass without `agpu resolve --watch`. Also seen: `sgpu-player` on macOS has no `--realtime` (tests/gsharp/run.mjs `reload` uses it).
- **importers**, runtime, clips and sounds (for the lead to pass on; **anim-core** knows): (1) **clips from other files.** `scene_clip_find` only finds the animations inside the skinned mesh's own .glb, so an importer has to merge every clip into every character (hundreds of clips x every character). Wanted: a mesh entry key `"clips": ["anims/run.clips.glb", ...]` (or a project-wide clip list) whose glTF animations are bound to the mesh's skeleton by joint name (by path where names repeat: Synty rigs name both hands' fingers alike), sampled as local TRS. `<name>.clips.glb` as agpu-importers-common writes it is such a file: joint nodes with their rest TRS, animations with linear T / R / S samplers, no mesh; each node's `extras.zero` holds its joint-orient rotation for a loader that wants to retarget. (2) **OGG Vorbis**: `audio.c` looks for `.ogg` but miniaudio decodes it only with `stb_vorbis` compiled in, and `third_party/stb` has no `stb_vorbis.c`; today the sound importer turns .ogg into .wav (10x the size for music). Wanted: `stb_vorbis.c` in the build. (3) **Material maps in scene materials**: a scene material takes `texture` only; `normalTexture`, `ormTexture`, `emissiveTexture` keys would let imported materials (`*.material.json`) keep maps that today survive only inside a model's glTF material. (4) `"animation": {"time": t, "speed": 0}` holds a pose, which `libraries/tools/shoot.py` relies on for pictures: please keep it.
- **anim-game**, runtime (particles, for the lead to pass on): with `--validation` on macOS every frame of a project that has a ParticleEmitter logs `vkCmdUpdateBuffer(): was called in VkCommandBuffer ... which is now in an invalid state ... VkBuffer ... was destroyed which was used by VkDescriptorSet ...` (a buffer destroyed or regrown while a descriptor set of the frame's command buffer still refers to it). Repro without my project: `build/sgpu-player examples/particles --headless --validation --frames 12` = 116 errors, exit 3; `examples/ui-kit`, `pushover`, `skinning` = 0. tests/animation-playground/run.mjs counts exactly these lines as known and fails on any other; remove that exemption when fixed.
- **ragdoll-feel**, 28 Nov: `docs/ragdolls.md` (what a good ragdoll is: parts, masses, joint reference table, tuning, acceptance list, sources), `tools/ragdoll/humanoid-ragdoll.mjs` (authored description for a humanoid .glb), `tests/ragdoll/scenarios.mjs` + `score.mjs` + `sheet.mjs` (scenario set, score table on the rendered skeleton, contact sheets; on ragdoll's lib.mjs / ragdoll_probe.c). Baseline of the generated Sidekick ragdoll: 11 parts, no arms, knees 35 to 70 deg past straight, 20 cm self-penetration. Run: `lockf -k editor-rs/.build.lock perl -e 'alarm 420; exec @ARGV' node tests/ragdoll/score.mjs --generated [scenario ...]`. Handover: editor-rs/handover/ragdoll-feel.md.
- **engine2**, 28 Nov, the runtime requests above sorted (engine side; handover editor-rs/handover/engine.md "engine2"):
  DONE: core (1) scene query: `sg_game_component_values_request/_poll` (one entity, no drain) + `sg_game_request/poll_entity_poses`; core (2) / scene (1) outline by id: `sg_game_set_selected`; inspector (1) `sg_game_set_entity_components` now edits a scene-file entity's document entry, and a structural edit while playing keeps the game-given transform of every entity whose document transform did not change; inspector (2) CPU + GPU component on one entity: per-part write-back (sgCpuMoved), tests/cpu "both"; inspector (3) live values: the request/poll pair above; inspector (4) schema `"runs"` and enum `"options"`; inspector (6) `sg_game_reset` puts every document entity back at its document transform before components start (and drops run-time clones); inspector (7) entity enabled: `sg_game_set_entity_enabled` + `"enabled": false` in the document (not drawn, components paused; a parent key stays the scene format's call); projects: `sg_game_destroy` cancels background kernel compiles (engine); scene (2) `sg_game_get_entity_bounds` (glTF meshes included); scene (3) async poses; scene (4) `sg_game_pick_view_poll_hit` (depth + surface point); libraries: the comp_gsharp.c fingerprint (anim-core; confirm with tests/libraries); importers (1) `"clips"` on a mesh (anim-core); importers (2) OGG: stb_vorbis in the build; importers (3) `normalTexture` / `ormTexture` / `emissiveTexture` on scene materials; importers (4) a held pose (`speed 0`) is kept; anim-game: particle buffer lifetime (engine, 0 validation errors).
  WILL DO: streamed assets native test (parked with party-on-the-web; export2 listed its five cases in their handover); core (3) on Windows (a DXGI handle; macOS IOSurface is done: `sg_view_create_shared`).
  WILL NOT DO (engine side): inspector (5) schema before a load: it needs a compiler, which a load with a tool_dir provides; documented as the order to call them in. assets `--read-only` and shoot.py: editor, not runtime. assets thumbnails: `sg_view_create_offscreen` + `sg_game_create_scene` + `sg_view_read_pixels` compose one today (not measured); a dedicated call waits for that measurement. ragdoll-feel: information, not a request.
