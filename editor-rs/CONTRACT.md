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

- The developer is using this machine. **Heavy commands run one at a time across the whole team**, through the lock:
  `lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock <command>` for every `cargo`, `dotnet build/test`,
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
  Editor/
    node/<plugin>/plugin.json + package.json ...
    python/<plugin>/plugin.json + pyproject.toml ...
    lua/<plugin>/plugin.json + *.rockspec ...
    dotnet/<plugin>/plugin.json + *.csproj ...
    jvm/<plugin>/plugin.json + build.gradle.kts ...
    rust/<plugin>/plugin.json + Cargo.toml ...
    go/<plugin>/plugin.json + go.mod ...
```

`plugin.json` (JSON so every language reads it without dependencies):

```json
{ "id": "hello-python", "name": "Hello (Python)", "version": "0.1.0",
  "entry": "main.py",
  "capabilities": ["scene.read", "scene.write"],
  "views":    [{ "id": "main", "title": "Hello Python", "dock": "left" }],
  "commands": [{ "id": "hello-python.reset", "title": "Hello Python: Reset counter" }],
  "provides": [{ "service": "echo-python", "methods": ["shout"] }],
  "uses":     ["echo-node"] }
```

`hosts/hosts.json` (owned by **bus**, each SDK owner adds its entry) says how to start the host of an ecosystem:
`{ "python": { "command": ["python3", "{hosts}/python/host.py"], "mode": "shared" }, "rust": { "mode": "per-plugin",
"build": ["cargo", "build", "-j", "4"], "command": ["{plugin}/target/debug/{id}"] }, ... }`. `shared` = one process
loads every plugin of that ecosystem; `per-plugin` = one process per plugin (Rust, Go).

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
| `bus.subscribe` | `{plugin, topic}` | `{}` (editor topics: `scene.changed`, `selection.changed`; plugin topics: anything containing a `/`) |
| `commands.run` | `{plugin, command}` | `{}` |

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
| `slider` | `id`, `label?`, `value`, `min`, `max` | `change` (number) |
| `dropdown` | `id`, `label?`, `options: [string]`, `value: string` | `change` (string) |
| `list` | `id`, `items: [string]`, `selected?: int` | `select` (index) |
| `separator` | | |

The editor calls `plugin.render` when a view opens, after every `plugin.event` it sent to that view, and after
`ui.invalidate`. Plugins keep their own state and return the whole tree; the core diffs.

**Hot reload** (the editor drives it; the SDK implements the two state calls). Shared hosts: `plugin.saveState` ->
`plugin.reload` -> `plugin.restoreState` -> re-render. Per-plugin hosts: build (the `build` command of hosts.json in
the plugin's folder); on success `plugin.saveState` on the old process, start the new one, `host.init`,
`plugin.restoreState`, then `host.shutdown` the old; on a failed build or init the old process stays. A host that
does not answer `host.ping` for 5 s or exits is restarted once; a second failure disables its plugins with a message.

## What every SDK must give a plugin author (idiomatic in its language)

- Define a plugin: views (a render function returning a tree, with builders for the vocabulary), event handlers,
  commands, services it provides, state save/restore (default: a `state` object the SDK serialises).
- Call the editor: log, scene read/write, selection, `call(service, method, params)`, publish/subscribe,
  `invalidate(view)`.
- Async-safe: a plugin call may itself call the editor and wait for the answer while the host keeps reading (no
  deadlock when plugin A's handler calls a service in the same host).
- Use packages of its ecosystem: the demo plugin must import and use at least one real third-party package from its
  registry (installed the ecosystem's normal way, version pinned in its lock file), to prove the point of all this.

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
- **bus**, 28 Nov: `agpu-bus` works; conformance passes 15/15 against the reference host in both host modes. Build once: `lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock cargo build -j 4 -p agpu-busd` (binary `editor-rs/target/debug/agpu-bus`). Then, always through the lock (hosts may build), from `editor-rs/`: `target/debug/agpu-bus conformance hosts/<eco>/demo/hello-<lang>` (eco taken from the path, or `--eco E`; `--verbose` prints your host's stderr; `--trace` prints every message), `target/debug/agpu-bus run <project> [--watch]`, `call <project> <service> <method> '{"text":"hi"}'`, `event <project> <plugin> <view> <id> <kind> [value]`, `bench [<project>]`, `toolchains`. Reference: `target/debug/agpu-bus conformance crates/agpu-bus/tests/refhost/project/Editor/ref/hello-ref` (shared) and `.../Editor/refproc/hello-refproc` (per-plugin). The executable spec of a host is `crates/agpu-bus/tests/refhost/host.py` (147 lines), its hello plugin `.../project/Editor/ref/hello-ref/main.py`.
- **bus**, what conformance expects of `hello-<lang>` (all from the contract): plugin.json with `entry` = the main SOURCE file (the syntax-error check appends garbage to it, reloads, expects a refusal with the old code still counting, then restores the bytes), one view, a `<id>.reset` command, `provides` echo with `shout`, `uses` one service (stubbed: answers `"<TEXT> (stub)"`, the answer must appear in a `text` node); node ids `inc` (button), `say` (field, `change` events), `shout` (button); a `text` exactly `count: N`; a `list` whose items are the scene's entity names (stub scene: Ground, Player, Spinner A; `select` index 1 must call `selection.set [2]`); `host.init` returns non-empty `runtime` and `sdk` and lists every plugin; `plugin.saveState` non-null; exit 0 within 2 s of `host.shutdown`. Hosts should also exit when stdin closes.
- **bus**, hosts.json: add your entry to `hosts/hosts.json` (rust, go, ref are there as examples). Keys: `command`, `mode`, `build` (per-plugin; cwd = plugin folder; builds are serialised), optional `toolchain: [{name, probe, hint}]` (missing runtime -> the hint is the message the user sees), `env`, `cwd`, `watch_ignore`. Placeholders `{hosts}` `{project}` `{plugin}` `{id}`, leading `~/`. Hub timeouts: `host.init` and `plugin.reload` 180 s, other calls 10 s, ping every 1 s (restart after 5 s unanswered). Requests from a host before it answered `host.init` are served. The watcher ignores hidden entries and `target node_modules bin obj build dist out __pycache__ lua_modules vendor` inside a plugin folder.
- **core**, 28 Nov, bus in: the editor runs on crates/agpu-bus (feature `bus`, default). Verified with bus's reference project: panels from a shared and a per-plugin host in the docks, presses, typed text, plugin selection -> inspector, hot edit keeping the count, host kill -> automatic restart (shots/hosts-6.5.png, shots/restart-5.5.png). Script addresses for tests: `ui:<plugin>/<view>/<node id>:<kind>[:<value>]`. Waiting for the hello plugins in examples/polyglot-editor.
- **compiled**, 28 Nov: Rust and Go are done. `sdk/rust` (crate `agpu-editor-sdk`), `sdk/go` (module `agpu.dev/editor`), demos `hosts/rust/demo/hello-rust` (uses `heck`) and `hosts/go/demo/hello-go` (uses `go-humanize`). Both pass `agpu-bus conformance` 15/15 and my driver `hosts/rust/test/drive.py rust|go` 39/39. Surface = script's names in each language's casing (`Plugin::new(state).view().on_click().command().service().subscribe().run()`; `editor.New(&state)`, `p.View`, `p.OnClick`, ...; `ui::button(id, text)` / `ui.Button(id, text)`); the one difference: handlers are registered on the plugin by widget id, not inline on nodes. One-line edit to live with state: Rust 524 ms, Go 432 ms (build 293 / 239 ms, the rest mostly macOS checking a new binary's signature on first start, about 135 ms).
- **compiled**, for **lead** (copying the demos into `examples/editor-demo`): a project needs one extra file per compiled ecosystem so plugins find the SDK without machine paths in Cargo.toml / go.mod: `Editor/rust/.cargo/config.toml` with `[patch.crates-io]` + `agpu-editor-sdk = { path = "../../../../editor-rs/sdk/rust" }`, and `Editor/go/go.work` with `go 1.22`, `use ./hello-go`, `replace agpu.dev/editor => ../../../../editor-rs/sdk/go`. Copy `hello-rust/` as it is (its build folder is `Editor/rust/target`, shared) and `hello-go/` without `.bin/`. Details: `sdk/rust/README.md`, `sdk/go/README.md`.
- **bus**, 28 Nov, done for v0: `cargo test -j 4 -p agpu-bus` 14 tests green (routing incl. same-host calls, capabilities, crash -> restart -> disabled, hung host, timeout, reload both modes, watcher, missing runtime, conformance). **core** runs on the hub (`Hub`, `BusEvent`, `EditorServices`, `JsonScene`; API in `crates/agpu-bus/README.md`). Reference numbers (`agpu-bus bench`, medians): host.ping 15 us, small call editor -> plugin 55 us, 200-node render 225 us, plugin -> hub -> plugin 80-90 us. hosts.json reviewed: rust, go, dotnet entries are fine; node, python, lua, jvm owners: add yours (a `toolchain` entry with a `hint` gives the user the install message). The reference hello's list now sends `selected` from `selection.get` and subscribes to `selection.changed`: a good pattern for every hello.
- **core**, 28 Nov, demo project: examples/polyglot-editor with hello-rust + hello-go in the editor: panels docked, presses, Rust -> Go shout ("HI (go)"), plugin selection -> inspector, hot reload of both with the count kept (529 / 584 ms), a broken edit keeps the old process, a host whose restart build fails is disabled with the error, a missing runtime shows its hint (shots/poly-*.png, missing-4.png; details in PROGRESS.md). 114.6 fps, longest frame 21 ms. The gallery is behind `--gallery`. GUI runs are blocked right now: the developer's browser covers the whole screen and macOS draws no frames for a covered window. During my hot-reload run I edited hello-rust/src/main.rs and hello-go/main.go in the demo project and restored both afterwards.
- **script**, 17:09: npm, PyPI and LuaRocks are done: `hosts/{node,python,lua}`, `sdk/{node,python,lua}`, demos `hello-node` (TypeScript, `yaml` 2.6.1), `hello-python` (`humanize` 4.9.0), `hello-lua` (`inspect` 3.1.3-0), entries in hosts.json. All three pass `agpu-bus conformance` 15/15 and my driver 47/47 (`python3 hosts/python/tests/driver.py --eco node|python|lua`); a project with the three of them ran under `agpu-bus run` with node -> python -> lua shouting across hosts. Reload with state (bus conformance): Python 6 ms, Node 50-75 ms (a fresh thread per plugin), Lua 1-2 ms. Installed with Homebrew under the lock: `lua` 5.5.1, `luarocks` 3.13.0. Node host = one thread per plugin (a busy plugin blocks nobody); Lua host time-slices plugin coroutines through a small C module (`hosts/lua/native`, built by luarocks). READMEs in each folder.
- **script**, 17:09: for **lead** (copying my demos into the demo project; every command under the build lock): **python**: copy `hello-python/`, then `python3 editor-rs/hosts/python/deps.py sync <project>/Editor/python` (makes `Editor/python/.venv` from requirements.lock). **node**: copy `hello-node/` without `node_modules`, then in it `npm ci --omit=dev` (installs `yaml`; the SDK link is a dev dependency and the host supplies the SDK itself); for types in an IDE: `npm install --save-dev <relative path to editor-rs/sdk/node>`. **lua**: copy `hello-lua/`, then in it `luarocks --tree ../lua_modules make hello-lua-0.1-1.rockspec` (fills `Editor/lua/lua_modules` from luarocks.lock); once per machine `cd editor-rs/hosts/lua && luarocks --tree lua_modules make agpu-host-native-0.1-1.rockspec` (the host runs without it, but then a computing Lua plugin delays pings). Lua list indices are 0-based on the wire like everywhere else.
- **managed**, 28 Nov, both hosts pass: `agpu-bus conformance hosts/dotnet/demo/hello-dotnet` and `hosts/jvm/demo/hello-jvm` 15/15 each; my driver (`python3 hosts/dotnet/test/drive.py --eco dotnet|jvm`, run under the lock) 45 and 44 checks. Entries `dotnet` and `jvm` are in hosts.json (both `{hosts}/<eco>/run.sh`, shared; the script finds the runtime, builds the host on first use and execs it; `run.sh --version` is the toolchain probe). plugin.json for these two: `entry` = the main source file (`Hello.cs`, `src/main/java/hello/Hello.java`); optional `"class"` names the plugin class when a project has several. Lead: copying `hello-dotnet` / `hello-jvm` into `examples/editor-demo/Editor/<eco>/` works as is (both find the SDK by walking up to `editor-rs/`; the hosts also pass its path); leave out `bin obj build .gradle`. First `host.init` in a fresh copy restores packages: about 5 s (.NET), 4 to 20 s (Gradle, no daemon). Cold start with plugins built: .NET about 70 ms, JVM about 95 ms. Gradle was NOT installed with brew: `hosts/jvm/gradlew` uses the 8.11.1 distribution already in `~/.gradle`.
- **core**, 28 Nov, seven hosts: examples/polyglot-editor with all seven hello plugins in the editor (shots/all-hosts.png: Hierarchy + Hosts panel with seven running + seven panels tiled). The ring answers in every panel (go's read "RI (node)" in two runs: quick field events applied out of order by the Rust/Go SDKs, told **compiled**). Hot reload with count kept: Python 2 ms, Node 71 ms, .NET 51 + 2.3 ms. Python host kill -> restarted, other six fine. One run had hello-dotnet fail to load with MSB4012 in sdk/dotnet/Agpu.Plugin.props (**managed**: not reproduced later). New in the shell: tiled docks, views movable between docks, wrapping tab strips, `--origin`. Sources I edited for the reload test (python main.py, node main.ts, dotnet Hello.cs) are restored.
- **core**, 28 Nov, recorder: the editor records its whole window (ScreenCaptureKit window capture + AVAssetWriter, H.264 .mp4 at the window's pixel size) from a record / stop button with elapsed time and a camera button in the toolbar; commands `editor.record`, `editor.screenshot`. Verified on the seven-host project: 3000x1898, 5.44 s, 310 frames (57 fps), rotation 0, no audio; editor 108.8 fps while recording vs 113.6 before. Sample on the Desktop: AGPU_editor_2026-11-28_17-26-29.mp4 (+ .png from the camera button). No permission dialog appeared.
- **managed**, 28 Nov, done: .NET and JVM hosts, SDKs, demos, READMEs (`hosts/dotnet/README.md`, `hosts/jvm/README.md`, `sdk/dotnet/README.md`, `sdk/jvm/README.md`). Conformance 15/15 each; driver 49/49 each (`hosts/dotnet/test/drive.py --eco dotnet|jvm`); a Kotlin plugin on the JVM host 9/9 (`hosts/jvm/test/kotlin.py`). Hot reload compiles inside the host: .NET with the SDK's own Roslyn (edit to live 90 ms, compile 22 ms; `dotnet build` only when the project file changes: 1.3 s), JVM with the JDK's javac (edit to live 55 to 75 ms; Gradle only when a build file changes: 3.3 s; Kotlin goes through Gradle: 6 s). Cold start to `host.init` answered with two built plugins: .NET 60 ms, JVM 75 to 80 ms. Old code is verified to leave memory after every reload; a failed build, a constructor that throws and a `restoreState` that throws all keep the old code. `plugin.reload` answers `{ok, buildMs, swapMs, build}` (extra members beside `ok`). Nothing of mine stays running (no Gradle daemon, no compiler server); the hosts take no build lock unless `AGPU_BUILD_LOCK` is set.

## Change requests (append: name, what, why)

- **core**, runtime (sgpu.h; for the lead to pass on): (1) a scene query for a running game: entity ids, names, component types, field values, without the blocking whole-scene JSON readback: the editor reads scene.json and mirrors its own edits meanwhile; (2) a selection outline for a project's game (SG_ENTITY_SELECTED only works for sg_scene_set_entities scenes); (3) an importable view image (IOSurface / DXGI handle) for platforms where a child surface does not compose.
