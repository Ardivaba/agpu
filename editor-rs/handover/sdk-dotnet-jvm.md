# Handover: SDK 0.2.0 for C# / .NET and Java + Kotlin / JVM (agent "sdk-managed")

Brief: `handover/sdk-brief.md` (follow it exactly). Spec: CONTRACT.md, "SDK 0.2: the v0.1 surface in every SDK".
Reference to port: `sdk/python/agpu/{assets,_plugin,ui}.py`, tests `sdk/python/tests/test_sdk.py`.
Coordinate with sdk = `ad7b4d19a45b62072` (one short message when a language reaches the new surface).
Rules that bite: every heavy command through `lockf -k .build.lock perl -e 'alarm 300; exec @ARGV' ...`; no agents;
no Gradle daemon; never `scene.save` on examples/polyglot-editor; deploy hello files by temp name + rename.

## State (update after each milestone)

**TOP: the tree is mid-step for .NET. `sdk/dotnet/Ui.cs` is rewritten (v0.1 builders) but NOT YET COMPILED.**
Nothing else is changed yet. JVM: untouched.

### Done
- Read everything the brief lists for .NET (SDK, host, hello-dotnet, drive.py, READMEs).
- `sdk/dotnet/Ui.cs`: all v0.1 nodes and props written: `Section(id, title, children).Open().Header(nodes).OnToggle`,
  `Badge`, `Vector`, `Color`, `Picker` + `Option`, `Value`, `Spacer`, `Item` (list rows), `Node(t, id)` raw;
  `.Slider() .Integer() .Mixed()` on number, `.Mixed()` on toggle, `.Placeholder()` on field, `.Ghost() .Danger()`
  on button, `List(id, IEnumerable<ListItem>)`, `.Selected(IEnumerable<int>)`, `.Multi()`,
  `OnSelect((index, mode) => ...)`. `Node.Head` holds a section's header; `CollectHandlers` walks it.

### Next, in order (.NET)
1. Compile the SDK: `lockf -k .build.lock perl -e 'alarm 300; exec @ARGV' ~/.dotnet/dotnet build sdk/dotnet/Agpu.Editor.Sdk.csproj -nologo -nodeReuse:false -p:UseSharedCompilation=false`.
   Check one thing: with `using static Agpu.Editor.Ui`, do `Ui.Item(...)` / `Ui.Node(...)` clash with the types
   `Item` (planned asset record) / `Node`? If the compiler calls it ambiguous, rename the Ui ones (`ListItem(...)`,
   keep `Custom`).
2. `sdk/dotnet/Editor.cs`: wrappers. Plan: `readonly struct Component` (implicit from int / string, `At(i)`,
   `Of(type, ordinal = 0)`); records `ComponentInfo`, `ComponentType`, `FieldInfo`, `AssetEntry`, `AssetList`,
   `DirtyState`, `SaveResult`, each with `Raw` (JsonObject); `Scene.Components / ComponentTypes / AddComponent /
   RemoveComponent / SetComponent (field, value | values) / MoveComponent / CreateEntity(named optionals) /
   DeleteEntity(params EntityId[]) / DuplicateEntity / Save / IsDirty`, `Set(..., ordinal)`; `Editor.Assets.List /
   Get`; `Commands.Run(id, params object?[] arguments)`; `CallJob(service, method, params, job, timeout)`;
   `Topics.SceneChanged ...` constants + typed payload records and `Subscribe<T>`; `InvalidateAll()`.
3. `sdk/dotnet/Plugin.cs`: `Project`, `ProjectPath(parts)`, `CacheDir`, `Library`, `LocalId`, `Source(x)`, `Importer(x)`.
4. New `sdk/dotnet/Assets.cs`: port of assets.py: `abstract class Source` / `Importer` with virtual hooks, records
   `Item`, `License` (+ `License.CC0`), `Folder`, `SourceFile`; `Session`, `Job` (`Token`, `Check()`, `Progress`,
   `Wrote`), `ImportJob`, `Dep`, `Jobs` (work on `Task.Run`, answer `{pending, job}` after 1.5 s), static `Assets`
   (`TypeOf`, `FormatOf`, `Browse`, `Page`, `Declarations(plugin)`, `Missing(plugin)`). Cancel = `OperationCanceledException`
   mapped to the code `cancelled`. `Hosting.cs`: after `Start()` print each missing plugin.json entry to stderr.
5. Host: `hosts/dotnet/Agpu.Host/Program.cs` `SdkVersion` -> "0.2.0"; csproj versions -> 0.2.0. Checked so far for
   `/` in plugin ids: the host keys slots by id, names threads and load contexts with it, builds in the plugin's
   `dir`: no file name is made from the id. Only `CacheDir` (new) must map `/` to folders.
6. Tests: a test project `sdk/dotnet/tests/` (plain console runner, no NuGet test framework needed) porting
   test_sdk.py, extracting ```csharp blocks of the README and compiling them; one command in the README.
7. hello-dotnet `components` view (must keep the strings drive.py edits: title "Hello from .NET", `Separator(),`,
   `public class Hello : Plugin<HelloState>\n{`), plugin.json second view "Components (.NET)" dock right;
   conformance 15/15 (`lockf ... perl -e 'alarm 600; exec @ARGV' target/debug/agpu-bus conformance hosts/dotnet/demo/hello-dotnet`,
   without AGPU_BUILD_LOCK); deploy to `examples/polyglot-editor/Editor/dotnet/hello-dotnet/` (the deployed
   Hello.cs / plugin.json / csproj / lock were identical to the master when I started).
8. drive.py cases (v0.1 node + toggle, a scene call, a source service call, an id with `/`): add to
   `hosts/dotnet/test/probe-dotnet` and load it a second time as `testlib/probe-dotnet`.
9. Example `examples/sources-in-seven/Editor/dotnet/nupkg-source/` (kind `nupkg`, `file:.nupkg`), fixture .nupkg,
   `e2e.json`, `agpu-assets conformance`, end to end on a scratch copy.
10. READMEs (`sdk/dotnet/README.md`, `hosts/dotnet/README.md`), then message sdk, then the JVM the same way
    (plus Kotlin: `hosts/jvm/test/hello-kotlin` + `kotlin.py` with a `section` + `badge` + `vector` and one v0.1 scene call).

## Decisions and why
- .NET hooks of a source / importer are synchronous virtual methods: they run on a thread-pool task, not on the
  plugin's thread, so `poll` / `probe` are served meanwhile (the plugin thread is a single-threaded sync context).
- Optional props stay fluent methods on the node (the SDK's existing idiom), not optional arguments.

## Traps
- drive.py copies the demo to `hosts/<eco>/test/work/` and edits it by string replace: keep its anchors.
- The Write / Edit tools need the file read first; long shell heredocs are refused by a hook.

## Scratch
`/private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/scratchpad/sdk-managed/`
(empty so far; nothing worth keeping).
