# Polyglot editor demo

The project the editor team tests against: the four-component scene of `examples/cpu-components` (a CPU, a GPU and a
Mixed component, a walk-around camera) with editor plugins in seven languages under `Editor/`:

    Editor/node/hello-node       TypeScript, npm
    Editor/python/hello-python   Python, PyPI
    Editor/lua/hello-lua         Lua, LuaRocks
    Editor/dotnet/hello-dotnet   C#, NuGet
    Editor/jvm/hello-jvm         Java, Maven
    Editor/rust/hello-rust       Rust, crates.io
    Editor/go/hello-go           Go modules

Each shows a panel (a counter, a field whose text it sends to the next language's echo service, the scene's entities)
and provides an echo service itself: node -> python -> lua -> dotnet -> jvm -> rust -> go -> node. The plugins are
copies of `editor-rs/hosts/<eco>/demo/hello-<lang>`; `editor-rs/CONTRACT.md` has the protocol they speak.

    editor-rs/target/debug/agpu-bus run examples/polyglot-editor      # every host, headless: prints each view's tree
    editor-rs/target/debug/agpu-editor examples/polyglot-editor       # the editor

First time on a machine: `./setup.sh` installs what the Python, TypeScript and Lua plugins pin in their lock files
(`Editor/python/.venv`, `node_modules`, `Editor/lua/lua_modules`); the Rust, Go, C# and Java plugins fetch theirs on
their first build. Needs: Node 22.18+, Python 3.9+, Lua 5.4+ with LuaRocks, the .NET 10 SDK, a JDK 21+, Rust, Go.
`agpu-bus toolchains examples/polyglot-editor` says which are missing.
