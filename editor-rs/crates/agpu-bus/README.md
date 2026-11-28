# agpu-bus: the editor's message hub

The hub of bus protocol v0 (`editor-rs/CONTRACT.md`): it starts the extension hosts of a project, routes every
message between the editor and the plugins and between plugins, drives hot reload, and tells the application what to
draw. A library without GUI dependencies (`serde`, `serde_json`, `libc`; threads and channels) plus the headless
command line `agpu-bus` (crate `agpu-busd`).

## Build, test, run

Every command through the team's build lock, from `editor-rs/`:

```sh
L="lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock"
$L cargo build -j 4 -p agpu-busd            # target/debug/agpu-bus
$L cargo test  -j 4 -p agpu-bus             # 7 unit tests, 7 integration tests against the reference host (3 s)

$L target/debug/agpu-bus run <project> [--watch]     # start all hosts, print every view's tree; --watch stays up
$L target/debug/agpu-bus conformance <plugin dir> [--eco E] [--verbose]
$L target/debug/agpu-bus call <project> <service> <method> '{"text":"hi"}'
$L target/debug/agpu-bus event <project> <plugin> <view> <id> <kind> ['"value"']
$L target/debug/agpu-bus play <project> <step>...      # one run, every view open: events, command:, reload:, kill:, show
$L target/debug/agpu-bus bench [<project>] [--n 1000]
$L target/debug/agpu-bus toolchains [<project>]
```

Options everywhere: `--hosts <hosts.json>` (default `AGPU_HOSTS_JSON`, else `editor-rs/hosts/hosts.json` of the
source tree the binary was built from), `--trace` or `AGPU_BUS_TRACE=1` (every message on stderr).
Exit codes: 0 = fine, 1 = a check, host or view failed, 2 = bad usage. Ctrl-C kills every host and puts back a
source file the conformance run had changed.

A project to try without any SDK: `crates/agpu-bus/tests/refhost/project` (the default of `bench`).

## Files

| file | what |
|---|---|
| `src/protocol.rs` | the envelope, error codes, `encode` / `decode` (the only place that knows the framing) |
| `src/manifest.rs` | `plugin.json`, discovery under `<project>/Editor/<eco>/<plugin>/`, `hosts.json`, toolchain detection |
| `src/host.rs` | one host process: pipes, its four threads, waiting requests, kill and reap |
| `src/hub.rs` | `Hub`: registry, routing, capabilities, publish/subscribe, views, restart, reload, watcher |
| `src/services.rs` | `EditorServices` (what the app implements) and `JsonScene` (the default over `scene.json`) |
| `src/ui.rs` | UI tree helpers: typed `Node`, `validate`, `find`, `texts`, `outline` |
| `src/conformance.rs` | the conformance run |
| `tests/refhost/host.py` | the reference host: 147 lines of Python, the executable specification of the host side |
| `tests/refhost/project/` | two hello plugins (shared and per-plugin host) and two measuring plugins |
| `tests/hub.rs` | integration tests: routing, capabilities, crash, hang, timeout, reload, watcher, conformance |

## The API for the application (core)

```rust
let scene = Arc::new(MyServices::new(..));                 // implements agpu_bus::EditorServices
let hub = agpu_bus::Hub::start(agpu_bus::HubConfig::new(project_dir, scene))?;   // returns at once
hub.watch(true);                                           // edits under a plugin's folder reload it

// once per frame, on the UI thread:
for event in hub.poll() { match event {
    BusEvent::HostStatus { host, status, runtime, pid } => ..,   // Starting Running Restarting Failed(msg) Disabled(msg) Stopped
    BusEvent::Views(views) => ..,                              // the whole list, after init and after a reload
    BusEvent::Commands(commands) => ..,
    BusEvent::Tree { plugin, view, tree } => ..,               // a fresh tree of an OPEN view
    BusEvent::RenderError { plugin, view, code, message } => ..,
    BusEvent::Log { source, level, text } => ..,               // log.write, host stderr, the hub ("bus")
    BusEvent::Reload { plugin, ok, ms, error } => ..,
}}

hub.open_view("hello-python", "main");                     // render now and after every change, until close_view
hub.ui_event("hello-python", "main", "inc", "click", Value::Null);   // plugin.event, then plugin.render -> Tree
hub.run_command("hello-python.reset");
hub.publish("selection.changed", json!({"entities": [3]}));    // a change made by the editor itself
hub.restart_host("python"); hub.kill_host("python"); hub.reload("hello-python");
hub.hosts(); hub.views(); hub.commands(); hub.plugins(); hub.problems();   // snapshots
hub.shutdown();                                            // also on Drop
```

What the application must do from its side:

- **Drain the events**: `hub.poll()` each frame, or take the queue once with `hub.events()` (an
  `Option<mpsc::Receiver<BusEvent>>`) and block on it from a thread of its own. One of the two, not both.
- **Implement `EditorServices`** (`Send + Sync`): `scene_entities`, `scene_get`, `scene_set`, `selection_get`,
  `selection_set`, optional `command_run` and `log`. The hub calls it on its own threads: one worker thread per
  host, never the thread that reads the host's pipe, so a slow service delays only that host's later service
  requests and never its pings. An implementation must not wait for a plugin. A panic inside becomes a
  `plugin-error` answer. `JsonScene::open(project)` is the ready-made implementation over `<project>/scene.json`
  (in-memory edits with `undo()`, `document()`, an in-memory selection): wrap it to apply edits to the real game.
- **Publish its own changes**: after the editor changes the scene or the selection, `hub.publish("scene.changed", data)`
  or `hub.publish("selection.changed", data)`. When a plugin's `scene.set` / `selection.set` succeeded the hub
  publishes by itself.
- **Call `shutdown()`** on exit (it waits at most about 4 s: `host.shutdown`, 2 s of grace, then a kill).

Everything listed in the code block returns at once. These wait for the answer and are for tools and tests, not the
UI thread: `wait_started()`, `render(plugin, view)`, `event(..)`, `command(id)`, `call_service(service, method,
params)`, `request(plugin, method, params)`, `ping(plugin)`, `reload_plugin(plugin)`, `toolchains()`.
`register_service(name, Arc<closure>)` offers a service of the editor process to plugins (`bus.call`); a local
service wins over a plugin providing the same name (the conformance stubs use this).

## How it works

- **Threads.** Per host: a reader (stdout: answers resolve callbacks, requests are routed), a writer (stdin: nobody
  blocks on a host that stopped reading), a worker (editor services and local services asked for by that host), a
  stderr reader (each line becomes a `Log` with the host as source). One timer thread fails overdue requests with
  `timeout` and sends `host.ping` every second. Process starts, builds and reloads run on their own threads.
- **Routing never waits.** `bus.call` from plugin A becomes `plugin.call` to the provider's host with a callback that
  writes the answer to A's host; no thread is held, so caller and provider in one host cannot deadlock (the host
  must keep reading while its plugin waits, which conformance checks with a ping during a slow call).
- **Checks before routing.** Every host request must name a plugin that lives in that host (`denied` otherwise);
  `scene.entities`, `scene.get`, `selection.get`, `selection.set` need `scene.read`; `scene.set` needs
  `scene.write`; `bus.call` only to services in the caller's `uses`; a method missing from the provider's `methods`
  or a service nobody provides is `not-found`; a provider whose host is down is `unavailable`. `bus.publish` and
  plugin topics must contain a `/`; `scene.changed` and `selection.changed` are published by the editor only.
- **Views.** Renders of one open view never overlap; a request during a render in flight causes exactly one more.
- **Failures.** A host that exits or leaves a ping unanswered for 5 s is killed (its whole process group) and
  started again: `Restarting`, then `Running`, its open views render again, its state is lost. A second failure
  within 30 s gives `Disabled(message)`; `restart_host` or a reload of one of its plugins brings it back. A host
  that never started is `Failed(message)`: a missing runtime (the message names the program and the `hint` of
  hosts.json), a failed build (the last 40 lines of its output), a failed `host.init`. Other hosts are not affected.
- **Reload**, as the contract says. Shared host: `plugin.saveState`, `plugin.reload`, on `ok: true`
  `plugin.restoreState`, then the open views render again; on `ok: false` nothing else is sent and the old code
  keeps its state. Per-plugin host: the `build` command in the plugin's folder (builds run one at a time); on
  success `plugin.saveState` on the old process, the new process, `host.init`, `plugin.restoreState`, the swap, then
  `host.shutdown` to the old one; on a failed build, init or restore the old process stays. `plugin.json` is read
  again on every successful reload (views, commands, services, capabilities may change; the id may not).
- **Watcher.** Polls modification time and size of the files under each plugin's folder every 250 ms, skipping
  hidden entries, `target node_modules bin obj build dist out __pycache__ lua_modules vendor` and the `watch_ignore`
  of hosts.json; an edit followed by one quiet interval reloads that plugin; what the build wrote is not an edit.
- **Timeouts** (fields of `HubConfig`): calls 10 s, `host.init` and `plugin.reload` 180 s, ping every 1 s with 5 s
  of patience, 2 s of grace after `host.shutdown`.

## hosts.json

`editor-rs/hosts/hosts.json`, one entry per ecosystem (the name of the folder under `Editor/`):

```json
"go": { "mode": "per-plugin",
        "build": ["go", "build", "-o", "{plugin}/.bin/{id}", "."],
        "command": ["{plugin}/.bin/{id}"],
        "toolchain": [{ "name": "go", "probe": ["go", "version"], "hint": "`brew install go`" }] }
```

`command` (required), `mode` (`shared` default, or `per-plugin`), `build` (per-plugin: run in the plugin's folder
before the first start and before every reload), `toolchain` (programs to look for, a `probe` that prints the
version, a `hint` shown when missing; default: `command[0]` and `build[0]` on PATH), `env`, `cwd` (default: the
plugin's folder for per-plugin hosts), `watch_ignore`. Placeholders: `{hosts}` (the folder of hosts.json),
`{project}`, `{plugin}`, `{id}`; a leading `~/` is the home folder. Keys starting with `$` or `_` are comments. A bad
entry is reported as a problem and skipped. Hosts get `AGPU_PROJECT`, `AGPU_HOST`, `AGPU_BUS_PROTOCOL=0`.

## Conformance

`agpu-bus conformance <plugin dir>` runs one `hello-<lang>` plugin alone, with a stub scene (entities Ground,
Player, Spinner A with ids 1, 2, 3) and a stub for every service in its `uses` (`shout` answers `"<TEXT> (stub)"`,
after 1.2 s when the text is `slow`). The 15 checks: toolchain; init (`runtime`, `sdk`, the plugin reported `ok`);
ping; render shape (valid tree, button `inc`, field `say`, button `shout`, text `count: 0`, a list of the entity
names, ids stable between renders); inc x3 gives `count: 3`; the `.reset` command; field change; list select calls
`selection.set`; the echo service answers `HELLO (<lang>)`; the click on `shout` reaches the stub through `bus.call`
and shows `HELLO (stub)`; `host.ping` answers while that call is slow; reload keeps count and text; a syntax error
appended to the `entry` file is refused and the old code still counts (the file is restored); reload after the fix;
`host.shutdown` exits 0 within 2 s. `--verbose` prints the log, which is printed anyway when a check fails.

## Measured (28 Nov 2026, M-series Mac, debug build with the workspace's opt-level, reference host in Python 3.9)

`agpu-bus bench`, median of 1000 round trips: `host.ping` 15 us (the hub's own cost: two thread hops and two pipe
writes); a small service call editor -> plugin 55 us; a 200-node tree render 225 us; plugin -> hub -> plugin
(`bus.call`, timed inside the caller) 80 us in the same host, 88 us across hosts, 380 us with a 200-node tree as the
answer. The Python host starts a thread per request, which is most of the time above the ping figure.

## Not done

- Lazy host start (all hosts start when the project opens, in parallel) and dependency installs before a start.
- A restart loses plugin state (there is no periodic `saveState`).
- New or removed plugin folders are seen only when the project is opened again.
- A lock file change does not restart a shared host; hosts.json is read once.
- `assets`, `project`, `tasks`, `process`, `viewport` services; sockets and MessagePack; Windows (process groups,
  signals and pipes here are Unix).
- Cancelling a request; the hub answers `timeout` to the caller but does not tell the provider.
