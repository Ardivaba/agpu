# The Lua extension host

One process for every Lua plugin of a project. Lua 5.4+ (developed on 5.5.1 from Homebrew, with LuaRocks 3.13.0:
`brew install lua luarocks`).

| file | what |
|---|---|
| `host.lua` | the host: `lua host.lua`, bus protocol v0 on stdin/stdout, logs on stderr |
| `json.lua` | the host's JSON (pure Lua; arrays and objects told apart the dkjson way, `__jsontype`) |
| `native/agpu_host_native.c`, `agpu-host-native-0.1-1.rockspec` | the native module: a non-blocking read of stdin and a count hook that yields. Built into `lua_modules/` here |
| `demo/hello-lua/` | the contract's demo plugin; uses the `inspect` rock 3.1.3-0 |
| `tests/probe-lua/` | a plugin for the driver, with a second module: throws, computes for 1.5 s, calls its neighbour's service |

The SDK is `../../sdk/lua` (`require("agpu")`, SDK 0.2.0); `AGPU_LUA_SDK` overrides. The driver is shared:
`hosts/python/tests/driver.py --eco lua` (with the v0.1 cases: hello-lua's `components` view, a library plugin id with
a `/`, and the `swatches` source of `examples/sources-in-seven` called as the registry calls it). `host.init`'s
`project` reaches every plugin (`plugin.project`, `plugin.cache_dir()`), and after a load the host prints what
plugin.json lacks for the plugin's sources and importers. `json.lua` writes any table marked `__jsontype = "null"`
(the SDK's `agpu.null`) as `null`.

## Build (once, under the build lock)

```
cd hosts/lua && luarocks --tree lua_modules make agpu-host-native-0.1-1.rockspec        # needs a C compiler
cd hosts/lua/demo/hello-lua && luarocks --tree ../lua_modules make hello-lua-0.1-1.rockspec   # the demo's rock
```

Without the native module the host still runs (it says so in its log): every check of the driver passes except
the two about a plugin that computes for a long time. `AGPU_LUA_NO_NATIVE=1` forces that mode for testing.

## How it works

- Every request of the editor runs in its own coroutine. `editor.*` calls yield until the answer arrives; the main
  loop keeps reading, so the answer may involve a call back into this host.
- The reader answers `host.ping` and `host.shutdown` itself, the moment the line is read.
- Time slices: the native module puts a count hook on each of the host's coroutines. After 20 ms of computing
  (`AGPU_LUA_SLICE_MS`) the hook makes the coroutine yield; the host reads and serves what has arrived (pings, other
  plugins), then resumes it. Handlers that finish in less than a slice are never cut. While a plugin's handler is
  cut off in the middle, the plugin's other calls and answers wait in its queue: one piece of a plugin's code at a
  time. Where a coroutine cannot yield (inside `table.sort`, `string.gsub` calling back into Lua) the hook reads
  the wire instead, so pings are still answered.
- A plugin's entry file is compiled under a short name (`hello-lua/main.lua`) and run in a fresh environment
  (`_ENV` with `_G` behind it) with its own `require`: `agpu` is the SDK bound to this plugin, files of the plugin's
  folder are loaded fresh into the same environment, everything else is the global `require` (rocks). `print`,
  `io.write` and `io.stdout` of plugins go to stderr.
- A plugin that raises answers `plugin-error` with the message (traceback in the log). A result that cannot be
  encoded (a function in a tree) is a `plugin-error` too.
- `plugin.reload` loads the new chunk; a compile error or an error while it runs leaves the old plugin in place.
- Rock trees on `package.path` / `package.cpath`: `<plugin>/lua_modules`, `<folder holding the plugins>/lua_modules`,
  `$AGPU_PROJECT/Editor/lua/lua_modules`, and the host's own `lua_modules` (the native module).
- Exits 0 on `host.shutdown` and when stdin closes; exits 1 with a clear message on Lua older than 5.4.

## Test

```
python3 hosts/python/tests/driver.py --eco lua                      # 47 checks, timings
target/debug/agpu-bus conformance hosts/lua/demo/hello-lua          # 15 checks from the bus
```

Measured here (28 Nov 2026, Lua 5.5.1): driver 47/47, conformance 15/15. Start to init answered 4 ms (bus) to
200 ms (driver, first start after a build); save state + reload + restore + render 1.5 ms; ping while a plugin is in
a busy loop 19 ms (one slice), and the other plugins keep rendering; ping round trip 20 to 130 us; render 200 us
(bus bench, 10 nodes).

## Not done

- Requests to the editor have no timeout inside the host (there are no timers): the editor answers or times out.
- A plugin blocked inside one long C call (a blocking socket read, `os.execute`) cannot be sliced.
- Rocks are shared by the plugins of a project and are not reloaded with a plugin; a rock that keeps state between
  calls could be cut by a time slice in the middle of a call of one plugin and entered by another.
- Windows: the native module is POSIX (`poll`, `read`).
- The plan's bundled Lua (no system Lua needed) is not started.
