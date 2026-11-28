# GPU# — progress notes (resume here)

GPU# = `.gs` (C# syntax) → A&GPU component GLSL. Compiler front end only; the engine features it uses are GLSL features.
Reference: docs/gsharp.md. Tests: `node tests/gsharp/run.mjs` (39 checks, all passing).

## Layout
- `GSharp.Api/` stub API (GpuComponent, math types, attributes, [Glsl("template")] mappings). `Glsl.cs`/`Swizzles.cs`
  were generated once by scratch scripts; edit by hand now.
- `GSharp.Compiler/` Roslyn front end: Compiler.cs (driver, float-literal rewrite, GLSL interop decls), Translator.cs
  (types, collection), Unit.cs (one component → GLSL, roots, helpers, #line writer), FuncEmitter*.cs (IOperation →
  GLSL), Rules.cs (recursion, draw read-only), Project.cs (inputs, Input.config actions, sounds, GLSL field scanner).
- `gsc/` CLI → build/gsharp/gsc.exe (one-shot, --server, --check, --api).
- `GSharp.Analyzer/` IDE analyzer + GLSL-interop source generator (netstandard2.0; links GSharp.Compiler/*.cs with
  GSHARP_ANALYZER, Polyfills.cs) → build/gsharp/GSharp.Analyzer.dll, built with gsc. Runs GsCompiler.Compile over the
  IDE compilation's .gs texts (gsc's reference subset) and reports GS0001/2/3 at the same spans. Compiler code must stay
  netstandard2.0-compatible (no System.Text.Json: Json.cs; file loading is #if !GSHARP_ANALYZER).
- Native: src/components/comp_gsharp.c/.h (cache <project>/.sgpu/cache/gsharp/<hash>/, gsc server client,
  compiler stamp, schema for .gs paths, sg_game_dump_components); hooks in comp_parse.c (comp_discover tail),
  comp_module.c (sg_component_schema_json), core sg_process_tool_dir(), scene_mesh.c (SG_CLIP_NAME_HASHES), player
  --dump-components. Engine GLSL helpers: shaders/components/sgpu_gsharp.glsl.
- Example: examples/gsharp. Tests + fixtures: tests/gsharp (citizen port, Player sketch, errors).

## Agreed with the engine agent (a67161c36982c425b) — all landed; OnAudio by a4e0a809bc6af660d (exposed: Audio.* , read-only hook, WAV-identical test)
[Local]; [Message] + T_Send_M(entity, ...); [Rpc(Owner|Host|All|Others)]; [Draw(Field)] SgVertexOut F(SgVertex) /
vec4 F(SgSurface); [Draw(AfterLighting)] vec4 F(SgScreenPixel); OnPhysicsStep (sgStep*); field named Body shadows Body.

## Status
- [x] API, compiler, native integration, cache/shipped, hot reload, errors with .gs lines
- [x] TracedSphere.gs pixel-identical; CitizenController.gs identical (screenshot + all 40 fields) vs GLSL
- [x] BlackHole/Wormhole/Player sketches compile and run (sketch changes documented in fixtures/README)
- [x] docs docs/gsharp.md
- [x] editor integration: GpuComponentLibrary reads .gs through sg_component_schema_json (keeps last good schemas on
      errors), New Component → .gs (Templates/Component.gs; "GPU Component (GLSL)" for .glsl), GSharpIdeFiles writes
      .vscode/settings.json + gsharp.csproj, publisher (texture fields of .gs types, skips csproj/obj/bin), diagnostics
      parser handles file:line:col. Compile-checked with dotnet build (not yet exercised in a running editor).
- [x] pushover: PushoverRound.gs + PushoverCrate.gs (scores via [Message]; GLSL components' [Message]s are visible to
      GPU#) — identical component state vs GLSL in a scripted run
- [x] managed unit tests: engine/Tests/Sandbox.Test.Unit/GSharp (13 tests; verified in a scratch MSTest project)
- [x] docs linked from writing-games.md, ARCHITECTURE.md, components README, addon README
- [x] Roslyn analyzer for IDE squiggles of GPU# rules (GSharp.Analyzer; gsharp.csproj <Analyzer>, AdditionalFiles)
- [x] float literals follow C#: unsuffixed 1.0 is a double (CS0664/CS0266/CS1503 + "write 1.0f"; the old gsc
      FloatLiterals rewrite is gone). GSharp.CodeFixes/ (netstandard2.0 + Workspaces) = "Add f suffix" code fix, fix-all.
- [x] field declarations carry #line (inspector go-to-source), native comp_parse honours #line; `gpu` MCP toolset
      (game/addons/sgpu/Code/Components/GpuComponentTools.cs)
- [x] unit tests run in engine/Tests/Sandbox.Test.Unit (GSharp.Api referenced with alias gsapi: its Sandbox.* stubs
      clash with the engine's; analyzer with alias analyzer)
- gsc --server exits after 60 s idle so build/gsharp/*.dll aren't held locked against rebuilds.
- [x] (weapons agent) [Include] on a helper class reaches every component using its members (Unit.IncludeFrom);
      [GlslBuiltins] user classes: static props/fields emit their name (macros), not their stub bodies; struct names
      colliding with implicit member macros (Body, Position...) are an error. Test: tests/gsharp interop.
