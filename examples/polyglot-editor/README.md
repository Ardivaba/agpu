# Polyglot editor demo

The project the editor team tests against: the four-component scene of `examples/cpu-components` (a CPU, a GPU and a
Mixed component, a walk-around camera) with editor plugins in seven languages under `Editor/`:

    Editor/hello-node       TypeScript, npm
    Editor/hello-python   Python, PyPI
    Editor/hello-lua         Lua, LuaRocks
    Editor/hello-dotnet   C#, NuGet
    Editor/hello-jvm         Java, Maven
    Editor/hello-rust       Rust, crates.io
    Editor/hello-go           Go modules

Each shows a panel (a counter, a field whose text it sends to the next language's echo service, the scene's entities)
and provides an echo service itself: node -> python -> lua -> dotnet -> jvm -> rust -> go -> node. The plugins are
copies of `editor-rs/hosts/<eco>/demo/hello-<lang>`; `editor-rs/CONTRACT.md` has the protocol they speak.

    editor-rs/target/debug/agpu-bus run examples/polyglot-editor      # every host, headless: prints each view's tree
    editor-rs/target/debug/agpu-editor examples/polyglot-editor       # the editor

The editor installs what each part pins in its lock file before it first runs. Needs: Node 22.18+, Python 3.9+, Lua 5.4+ with LuaRocks, the .NET 10 SDK, a JDK 21+, Rust, Go.
`agpu-bus toolchains examples/polyglot-editor` says which are missing.
