# A&GPU editor SDK for .NET (NuGet ecosystem)

What a C# editor plugin references: `Agpu.Editor.Sdk` (namespace `Agpu.Editor`), .NET 10, no dependencies.
The host that loads plugins is in `../../hosts/dotnet` (how reload, start-up and tests work is written there).
Protocol and rules: `../../CONTRACT.md`.

## A complete plugin

A plugin is a folder in `<project>/Editor/dotnet/` with three files.

`plugin.json` (`entry` is the main source file):

```json
{ "id": "counter", "name": "Counter", "version": "0.1.0",
  "entry": "Counter.cs",
  "capabilities": ["scene.read"],
  "views":    [{ "id": "main", "title": "Counter", "dock": "left" }],
  "commands": [{ "id": "counter.reset", "title": "Counter: Reset" }],
  "provides": [{ "service": "counter", "methods": ["add"] }],
  "uses":     [] }
```

`Counter.csproj` (the import brings the target framework, the SDK reference by project path, `using Agpu.Editor;`
and `using static Agpu.Editor.Ui;`):

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <AgpuSdk Condition="'$(AgpuSdk)' == ''">$([MSBuild]::GetDirectoryNameOfFileAbove($(MSBuildProjectDirectory), 'editor-rs/sdk/dotnet/Agpu.Plugin.props'))/editor-rs/sdk/dotnet</AgpuSdk>
  </PropertyGroup>
  <Import Project="$(AgpuSdk)/Agpu.Plugin.props" />
</Project>
```

`Counter.cs`:

```csharp
public class CounterState { public int Count; public string Note = ""; }

public class Counter : Plugin<CounterState>          // State survives a hot reload: the SDK serialises it
{
    public override async Task Start()               // Editor is available from here on
    {
        await Subscribe( "scene.changed", _ => Editor.Invalidate( "main" ) );
    }

    public override async Task<Node> RenderAsync( string view )   // or the synchronous Render( view )
    {
        var entities = await Editor.Scene.Entities();
        return Column(
            Text( "Counter" ).Title(),
            Text( $"count: {State.Count}" ),
            Button( "inc", "+1" ).OnClick( () => State.Count++ ),
            Field( "note", State.Note ).Label( "note" ).OnChange( text => State.Note = text ),
            List( "entities", entities.Select( e => e.Name ) )
                .OnSelect( async i => await Editor.Selection.Set( entities[i].Id ) ) );
    }

    [Command( "counter.reset" )]
    void Reset() { State.Count = 0; Editor.Invalidate( "main" ); }

    [Service( "counter" )]                           // counter.add {by: 2} -> {count: N}
    object Add( int by ) => new { count = State.Count += by };
}
```

The real demo is `../../hosts/dotnet/demo/hello-dotnet`.

## Adding a NuGet package

Add the reference to the `.csproj`, with an exact version:

```xml
<ItemGroup>
  <PackageReference Include="Humanizer.Core" Version="2.14.1" />
</ItemGroup>
```

or `dotnet add package Humanizer.Core --version 2.14.1` in the plugin's folder. The next reload sees that the project
file changed and runs `dotnet build`, which restores the package the normal way (`~/.nuget/packages`), copies its
assemblies next to the plugin and updates `packages.lock.json` (commit it: it pins the exact version and hash of
every package, direct and transitive). Each plugin gets its dependencies in its own load context, so two plugins can
use different versions of one package.

## The surface

Names are the same words in every language's SDK (see CONTRACT.md, Status); here in C# casing.

| | |
|---|---|
| define | `class X : Plugin` or `Plugin<TState>`; `Start()`, `Stop()`, `Render( view )` / `RenderAsync( view )`, `OnEvent( view, id, kind, value )` (fallback) |
| UI builders (`Ui`, named after the wire types) | `Column Row Scroll Text Button Toggle Field Number Slider Dropdown List Separator`, `Custom( t, id )`; fluent props: `.Gap() .Title() .Dim() .Mono() .Label() .Min() .Max() .Step() .Selected()`, `.Prop( name, value )` |
| events | on the node: `.OnClick( fn )`, `.OnChange( fn )`, `.OnSelect( fn )`, `.OnSubmit( fn )` (each takes a plain or an async function); or `On( nodeId, fn )` in `Start` |
| commands | `[Command( "id" )]` on a method, or `Command( id, fn )` |
| services | `[Service( "name" )]` on a method (parameters are read from the call's params by name; the return value is the answer; `Task<T>` allowed), or `Service( name, method, fn )` |
| state | `Plugin<TState>.State` (serialised by the SDK), or override `SaveState()` / `RestoreState( state )` |
| editor | `Editor.Log.Info/Warn/Error`, `Editor.Scene.Entities() / Get( id ) / Set( id, ... ) / SetName / SetPosition / SetField`, `Editor.Selection.Get() / Set( ids )`, `Editor.Call( service, method, params )` and `Call<T>`, `Editor.Publish( topic, data )`, `Editor.Subscribe( topic, fn )`, `Editor.Invalidate( view )`, `Editor.Commands.Run( id )`, `Editor.Request( method, params )` for anything newer |
| errors | `BusException` with `.Code` (`not-found`, `denied`, `unavailable`, ...) and `.Message` |

Threading: all of a plugin's code runs on one thread of its own, one call at a time, and that thread is the
synchronization context, so after an `await` you are back on it. While a handler awaits the editor, other calls to
the plugin are served (also a call from the service you are waiting for). Blocking on a task (`.Result`) works too,
except on a call that comes back into the same plugin. `Console.WriteLine` goes to the editor's console (stderr).

## Files

- `Agpu.Editor.Sdk.csproj`: the library. `Ui.cs` (builders), `Plugin.cs` (base classes, attributes), `Editor.cs`
  (the editor's services), `Hosting.cs` (what the host uses: `IBusLink`, `PluginBinding`; not for plugin authors).
- `Agpu.Plugin.props`: imported by every plugin project. Sets the output folder to `bin/agpu/`, dynamic loading,
  the lock file, the SDK reference (not copied: the host's copy is used at run time), and a target that records the
  compiler's inputs in `obj/agpu.compile.txt` for the host's in-process compiler.

Build it alone: `lockf -k ../../.build.lock ~/.dotnet/dotnet build Agpu.Editor.Sdk.csproj` (the host's build does it too).
