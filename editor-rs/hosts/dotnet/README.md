# The .NET extension host (NuGet ecosystem)

One process that loads every plugin under `<project>/Editor/dotnet/` and speaks bus protocol v0 (`../../CONTRACT.md`)
on its stdio. The SDK plugins reference is `../../sdk/dotnet` (how to write a plugin and add a NuGet package is
written there). Owner: **managed** (SDK 0.2: **sdk2**). State on 28 Nov 2026: SDK 0.2.0, `agpu-bus conformance` 15/15, own driver 66/66 with `--no-dependency` (protocol v0.1 included: the hello plugin's `components` view, a library plugin id with a `/`, the nupkg asset source of `examples/sources-in-seven` called as the registry calls it).

## Layout

| | |
|---|---|
| `run.sh` | what `hosts.json` starts: finds `dotnet` (`AGPU_DOTNET`, `DOTNET_ROOT`, `PATH`, `~/.dotnet`), builds the host when missing or older than its sources, then `exec`s it. `run.sh --version` is the toolchain probe. Exit 127 with a clear message when .NET is missing |
| `Agpu.Host/Program.cs` | the reader loop, `host.*`, routing of `plugin.*`, our requests to the editor |
| `Agpu.Host/Wire.cs` | framing (one JSON object per line), the only place that knows the transport |
| `Agpu.Host/Slot.cs` | one plugin: its thread (`PluginLoop`), its collectible `AssemblyLoadContext`, load, reload, dispatch |
| `Agpu.Host/Builder.cs`, `FastCompiler.cs` | building a plugin: `dotnet build`, or Roslyn inside the host |
| `demo/hello-dotnet/` | the contract's demo plugin, with `Humanizer.Core` 2.14.1 from NuGet (pinned in `packages.lock.json`) |
| `test/drive.py` | the driver (also drives the JVM host), `test/probe-dotnet/` a plugin with slow, failing and relaying services |

## Build, run, test

Heavy commands go through the team's build lock, from `editor-rs/`:

```sh
lockf -k .build.lock ~/.dotnet/dotnet build hosts/dotnet/Agpu.Host/Agpu.Host.csproj -nologo -nodeReuse:false -p:UseSharedCompilation=false   # run.sh does this itself when needed
lockf -k .build.lock python3 hosts/dotnet/test/drive.py --eco dotnet            # 66+ checks; --cold wipes the work copies' bin/obj first
lockf -k .build.lock python3 hosts/dotnet/test/drive.py --eco dotnet --no-dependency --env AGPU_DOTNET_FAST=0   # the dotnet-build-only path
lockf -k .build.lock target/debug/agpu-bus conformance hosts/dotnet/demo/hello-dotnet
```

By hand: `hosts/dotnet/run.sh` and type messages, e.g. `{"id":1,"method":"host.ping","params":{}}`.
`AGPU_BUS_TRACE=1` logs every message on stderr. `DRIVE_VERBOSE=1` makes the driver print the host's stderr.
The driver works on copies under `test/work/` (ignored by git) and edits those, never the checked-in demo.
Nothing stays running after either: builds use `-nodeReuse:false` and no compiler server.

## Threads, and why nothing deadlocks

- The **reader** (main thread) reads lines, answers `host.ping` itself, completes the answers to our own requests
  and hands everything else on. It never runs plugin code, so ping answers in well under a millisecond whatever
  plugins do (measured 0.1 to 1 ms during a blocked plugin call).
- Each plugin has **one thread** (`PluginLoop`) that is also its `SynchronizationContext`. Calls run there one at a
  time in arrival order; `await Editor...` gives the thread back, the continuation is queued to it. So a handler
  waiting for the editor does not block its plugin: `saveState`, a render, or a `plugin.call` from the very service
  it is waiting for are served meanwhile. A plugin that blocks (a long computation, `Thread.Sleep`) holds up only
  itself.
- A plugin that throws answers `plugin-error` with the exception's type and message; the stack trace goes to
  stderr. `BusException` from plugin code is passed on with its own code.
- `Console.Out` is redirected to stderr at start, so a plugin's `Console.WriteLine` cannot corrupt the protocol.

## Hot reload

`plugin.reload` builds, loads the new assembly beside the old one in a new collectible `AssemblyLoadContext`, creates
and starts the new instance, then switches; the editor's `saveState` before and `restoreState` after carry the state.

- **The build runs off the plugin's thread**: the old code keeps answering while it runs.
- **Any failure keeps the old code**: a compile error (`{ok: false, error: <the compiler's lines>}`), a constructor
  or `Start` that throws, and also a `restoreState` that throws: the previous load is kept until the new one has
  taken the state, and comes back (with its state) if it cannot.
- **Unloading is verified**: after a switch the host unloads the old context and logs `the old code is unloaded`
  once the GC has collected it (the driver requires that line for every retired load). Two things were needed for
  it: the plugin's thread must not keep the last delegate it ran, and System.Text.Json's static accessor caches are
  cleared through the runtime's own hot-reload handler (`JsonSerializerOptionsUpdateHandler.ClearCache`, called by
  reflection: if a future runtime renames it, the host logs it and old assemblies stay in memory, nothing else
  breaks). Assemblies are loaded from memory, so builds can overwrite the files.
- The plugin's NuGet dependencies load into the same context through its `.deps.json`
  (`AssemblyDependencyResolver`); `Agpu.Editor.Sdk` always resolves to the host's copy.

**Two ways to build**, same output (`bin/agpu/<AssemblyName>.dll`):

1. `dotnet build` (MSBuild): first build, and whenever a project file changed (`.csproj`, `.props`, `.targets`,
   `packages.lock.json`). Restores packages, copies dependencies, writes the `.deps.json`. `Agpu.Plugin.props` adds
   a target that records what the compiler was given in `obj/agpu.compile.txt` (references, generated sources,
   defines, language version, analyzers).
2. **Roslyn in the host**: for a source edit, the .NET SDK's own compiler (`sdk/<version>/Roslyn/bincore`, loaded
   into the host on first use, not shipped with it) compiles the current `**/*.cs` against those recorded inputs,
   runs the same source generators, and the result is loaded from memory and also written to `bin/agpu/`. After
   `host.init` a low-priority thread compiles each plugin once and discards the result, so the compiler is warm for
   the first edit. Not used (MSBuild every time) when the project has embedded resources, a `Compile` item list that
   is not the default glob, or with `AGPU_DOTNET_FAST=0`.

Measured on this machine (M-series, hello-dotnet, `drive.py`; edit to live = saveState + reload + restoreState + render):

| | edit to live | of which build | swap |
|---|---|---|---|
| Roslyn in the host, steady state (median) | **90 ms** | 22 ms | 1 to 2 ms |
| Roslyn in the host, first reload after start (warmed up) | 153 ms | 83 ms | 2 ms |
| the same without the warm-up (`AGPU_WARM=0`) | 511 ms | 438 ms | 2 ms |
| `dotnet build` only (`AGPU_DOTNET_FAST=0`) | 1350 ms | 1290 ms | 2 ms |
| after adding a NuGet package (restore + `dotnet build`) | 1820 ms | | |

## Start-up time

Cold start to `host.init` answered, both plugins already built: **60 ms** median through `run.sh` (46 ms with no
plugins; the bare runtime starting and exiting is 37 ms). A fresh copy of a plugin costs one `dotnet build` at init
(about 1.5 s; about 5 s for two plugins from nothing including the restore), during which `host.ping` answers.

What keeps it down:
- **No build tool on the start path.** `run.sh` starts no other process when the host is built (its staleness check
  is shell built-ins; that took the script from 11 ms to 6 ms), and `exec`s `dotnet Agpu.Host.dll` (no `dotnet run`,
  no app host).
- **Nothing is built or checked through MSBuild when outputs are fresh**: init compares file times and loads.
- **Only precompiled framework code on the path**: `System.Text.Json` nodes (no reflection serialisation in the
  host), no LINQ-heavy or regex code at start. Running with the framework's ReadyToRun code ignored takes 163 ms,
  which is what the JIT would cost.
- **The compiler is not loaded at start**: Roslyn is resolved from the SDK lazily, on a background thread after
  init has been answered.
- Runtime settings in the project: workstation non-concurrent GC (no background GC thread to create), tiered PGO
  off (no instrumentation overhead in the first tier). Tiered compilation stays on: off costs 4 ms more.
- Tried and not kept: nothing else moved the number; ReadyToRun-compiling the host itself would save at most the
  9 ms that are ours and needs the runtime pack from NuGet.

## Environment

| variable | effect |
|---|---|
| `AGPU_DOTNET` | the `dotnet` executable to use |
| `AGPU_SDK_DOTNET` | where `sdk/dotnet` is (default: `../../sdk/dotnet` from the host) |
| `AGPU_BUILD_LOCK` | a lock file: builds are wrapped in `lockf -k <file>`. Not set by default, because a host started by a command that already holds the lock (the driver, conformance) would wait for itself |
| `AGPU_DOTNET_FAST=0` | always build with `dotnet build` |
| `AGPU_WARM=0` | no compiler warm-up after init |
| `AGPU_DOTNET_BUILD_SERVER=1` | let `dotnet build` use the compiler server (faster MSBuild builds of project-file changes; source edits compile in the host either way). The host then runs `dotnet build-server shutdown --msbuild --vbcscompiler` on `host.shutdown` and when its stdin closes (at most 1.5 s), so no server outlives the editor. Without it every build passes `-nodeReuse:false -p:UseSharedCompilation=false` and nothing .NET is left after a session (checked with pgrep, 28 Nov) |
| `AGPU_BUS_TRACE=1` | log every message on stderr |

plugin.json keys this host reads besides the contract's: `project` (the `.csproj` when the folder has several),
`class` (the plugin class when the assembly has several).

## Not done yet

- F# projects are found (`.fsproj`) and built with `dotnet build`, but never tried.
- The in-process compiler does not run analyzers (only source generators), so analyzer warnings appear only in
  MSBuild builds; errors are the same compiler's.
- A dependency's static state is loaded again with every reload (the whole context is replaced); keeping the
  dependencies' context across source-only reloads would save about 20 ms of JIT per reload.
- Windows and Linux: `run.sh` is POSIX shell and `lockf` is BSD; nothing here was run outside macOS.
- Debugger attach works as for any .NET process (portable PDBs are loaded with the assembly) but was not tried.
