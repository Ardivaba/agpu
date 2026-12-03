# A&GPU editor SDK for .NET (NuGet ecosystem)

What a C# editor plugin references: `Agpu.Editor.Sdk` 0.2.0 (namespace `Agpu.Editor`), .NET 10, no dependencies.
The host that loads plugins is in `../../hosts/dotnet` (how reload, start-up and tests work is written there).
Protocol and rules: `../../CONTRACT.md`.

## A complete plugin

A plugin is a folder in `<project>/Editor/` with three files.

`plugin.json` (`entry` is the main source file):

```json
{ "id": "counter", "host": "dotnet", "name": "Counter", "version": "0.1.0",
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

SDK 0.2.0: bus protocol v0 and its v0.1 additions (CONTRACT.md); `host.init` reports the version. Names are the
same words in every language's SDK (CONTRACT.md, "SDK 0.2"); here in C# casing.

| | |
|---|---|
| define | `class X : Plugin` or `Plugin<TState>`; `Start()`, `Stop()`, `Render( view )` / `RenderAsync( view )`, `OnEvent( view, id, kind, value )` (fallback) |
| where it lives | `Id` (a library's plugin: `<library>/<plugin.json id>`), `Library` (null for the project's own), `LocalId`, `Project`, `ProjectPath( "Assets", "a.png" )`, `CacheDir` (`<project>/.sgpu/plugins/<plugin id>/`, made on first use), `Directory`, `Manifest` |
| UI builders (`Ui`, named after the wire types) | `Column Row Scroll Text Button Toggle Field Number Slider Dropdown List Separator`; fluent props: `.Gap() .Title() .Dim() .Mono() .Label() .Min() .Max() .Step() .Selected()`, `.Prop( name, value )`; `Ui.Node( t, id )` / `Custom( t, id )` for vocabulary newer than the SDK |
| v0.1 nodes | `Section( id, title, children ).Open().Header( nodes ).OnToggle( fn )`, `Badge( text, color )`, `Vector( id, x, y, z ).Label().Labels().Step().Min().Max().Mixed()`, `Color( id, r, g, b )`, `Picker( id, text, options ).Label().Search().Placeholder().Wide()` with `Option( value, text, detail:, badge:, color: )`, `Value( label, text ).Live() / .Warn() / .Dim() / .Badge( text, color )`, `Spacer()` |
| v0.1 props of the v0 nodes | `Number(...).Slider().Integer().Mixed()`, `Slider(...).Width( points )` (v0.2), `Toggle(...).Mixed()`, `Field(...).Placeholder()`, `Button(...).Ghost() / .Danger()`, `List( id, [Item( text, detail:, badge:, color:, badges )] ).Selected( [indices] ).Multi()` and `.OnSelect( (index, mode) => ... )` |
| events | on the node: `.OnClick( fn )`, `.OnChange( fn )`, `.OnSelect( fn )`, `.OnSubmit( fn )`, `.OnToggle( fn )` (each takes a plain or an async function; also inside a section's header); or `On( nodeId, fn )` in `Start` |
| commands | `[Command( "id" )]` on a method, or `Command( id, fn )` |
| services | `[Service( "name" )]` on a method (parameters are read from the call's params by name; the return value is the answer; `Task<T>` allowed), or `Service( name, method, fn )` |
| state | `Plugin<TState>.State` (serialised by the SDK), or override `SaveState()` / `RestoreState( state )` |
| scene | `Editor.Scene.Entities() / Get( id ) / Set( id, name:, position:, component:, field:, value:, ordinal: ) / SetName / SetPosition / SetField`; v0.1: `Components( entity )` (`ComponentInfo`), `ComponentTypes()` (`ComponentType` with `FieldInfo`s), `AddComponent( entity, type, values?, index? )` (the new index), `RemoveComponent( entity, component )`, `SetComponent( entity, component, field, value )` / `( entity, component, new { Speed = 1 } )`, `MoveComponent( entity, index, to )`, `CreateEntity( name:, mesh:, material:, position:, rotation:, scale:, components: )` (the new id), `DeleteEntity( ids )`, `DuplicateEntity( id )`, `Save()` (`SaveResult`), `IsDirty()` (`DirtyState`). A `Component` is an `int` (the index), a `string` (the type), `Component.At( i )` or `Component.Of( type, ordinal )`. Every record has `Raw` (the JSON as it came) |
| editor | `Editor.Log.Info/Warn/Error`, `Editor.Selection.Get() / Set( ids )`, `Editor.Assets.List( type:, folder:, query:, limit:, hidden: )` (`AssetList` of `AssetEntry`) / `Get( path )` (needs `assets.read`), `Editor.Call( service, method, params )` and `Call<T>`, `Editor.CallJob( service, method, params, job )` (a call that may answer `{pending, job}`: polled to its result, progress passed on to `job`, cancel forwarded), `Editor.Publish( topic, data )`, `Editor.Subscribe( topic, fn )` / `Subscribe<T>`, `Editor.Invalidate( view )` / `InvalidateAll()`, `Editor.Commands.Run( id, args... )` (joined to the id with spaces: `Run( "component.set", 2, "Spinner", "Speed", 480 )`), `Editor.Request( method, params )` for anything newer |
| topics | `Topics.SceneChanged SelectionChanged SceneSaved AssetsChanged AssetsProgress`, payload records `SceneChanged SelectionChanged SceneSaved AssetsChanged AssetsProgress` for `Subscribe<T>` |
| assets | `Source( source )`, `Importer( importer )`, `Jobs`; `Assets.TypeOf / FormatOf / Browse / Page / Declarations / Missing`: see below |
| errors | `BusException` with `.Code` (`not-found`, `denied`, `unavailable`, `cancelled`, ...) and `.Message` |

Threading: all of a plugin's code runs on one thread of its own, one call at a time, and that thread is the
synchronization context, so after an `await` you are back on it. While a handler awaits the editor, other calls to
the plugin are served (also a call from the service you are waiting for). Blocking on a task (`.Result`) works too,
except on a call that comes back into the same plugin. `Console.WriteLine` goes to the editor's console (stderr).
The hooks of a source or an importer are the exception: they run on a task of their own (so a long import never
holds up the plugin), and may block.

## The v0.1 scene methods and nodes: a components panel

```csharp
using System.Text.Json;

public class ComponentsPanel : Plugin
{
    static readonly Dictionary<string, string> Runs = new() { ["GPU"] = "green", ["CPU"] = "blue", ["Mixed"] = "purple" };

    public override async Task Start()
    {
        foreach ( var topic in new[] { Topics.SceneChanged, Topics.SelectionChanged, Topics.SceneSaved } )
            await Subscribe( topic, _ => Editor.Invalidate( "components" ) );
    }

    public override async Task<Node> RenderAsync( string view )
    {
        var scene = Editor.Scene;
        var dirty = await scene.IsDirty();
        var rows = new List<Node?> { Row(
            Text( "Components" ).Title(),
            Spacer(),
            dirty.Dirty ? Badge( $"{dirty.UnsavedEdits} unsaved", "yellow" ) : Badge( "saved", "green" ),
            Button( "save", "Save" ).Ghost().OnClick( async () => { await scene.Save(); } ) ).Gap( 6 ) };
        var selected = await Editor.Selection.Get();
        if ( selected.Count == 0 )
        {
            rows.Add( Value( "Entity", "none selected" ).Dim() );
            return Column( rows ).Gap( 6 );
        }
        var entity = selected[0];
        foreach ( var c in await scene.Components( entity ) )
        {
            var fields = new List<Node?>();
            foreach ( var (field, value) in c.Values )
                fields.Add( value?.GetValueKind() == JsonValueKind.Number
                    ? Number( $"c{c.Index}.{field}", value.GetValue<double>() ).Label( field ).OnChange( v => scene.SetComponent( entity, c.Index, field, v ) )
                    : Value( field, value?.ToJsonString() ?? "null" ) );
            fields.Add( Button( $"c{c.Index}.remove", "Remove" ).Danger().OnClick( () => scene.RemoveComponent( entity, c.Index ) ) );
            rows.Add( Section( $"c{c.Index}", c.Title, fields ).Header(
                Badge( c.Runs, Runs.GetValueOrDefault( c.Runs, "gray" ) ),
                Toggle( $"c{c.Index}.enabled", "", c.Enabled ).OnChange( on => scene.SetComponent( entity, c.Index, "enabled", on ) ) ) );
        }
        var types = await scene.ComponentTypes();
        rows.Add( Picker( "add", "Add component", types.Select( t => Option( t.Type, t.Title, detail: t.Category, badge: t.Runs ) ) )
            .OnChange( async type => { await scene.AddComponent( entity, type ); } ) );
        return Column( rows ).Gap( 6 );
    }
}
```

plugin.json needs `"capabilities": ["scene.read", "scene.write"]` and the view. `hosts/dotnet/demo/hello-dotnet` has
this view beside its `main` one (a toggle, number, vector / colour or field per value).

## Write an asset source in 20 lines

A source is something to browse and import from: a folder, an archive, a website (CONTRACT.md, "Asset sources and
importers (v0.1)"). Derive from `Source`, say what the items are and how to get one, and offer it in `Start`:

```csharp
public class NotesPlugin : Plugin
{
    public override Task Start() { Source( new Notes() ); return Task.CompletedTask; }
}

sealed class Notes : Source
{
    public override string Kind => "notes";                          // unique among running plugins
    public override string Title => "Folder of notes";
    public override IReadOnlyList<string> Locations => ["folder"];   // what a location is: "folder", "file:.zip", "url"

    public override void Open( Session session )                     // optional: check the location, say what it is
    {
        if ( !Directory.Exists( session.Location ) ) throw new BusException( "unavailable", $"{session.Location} is not a folder" );
        session.License = License.CC0;                               // or new License( "CC-BY-4.0", Attribution: "..." )
    }

    public override IEnumerable<Item> Items( Session session ) =>    // every item; the id must be stable across opens and machines
        Directory.GetFiles( session.Location, "*.txt" ).Order()
            .Select( file => new Item( Path.GetFileName( file ), size: new FileInfo( file ).Length, thumbnail: false ) );

    public override Fetched FetchItem( Session session, Item item, string into, Job job )   // write the raw file under `into`
    {
        var target = job.Wrote( Path.Combine( into, item.Id ) );
        File.Copy( Path.Combine( session.Location, item.Id ), target, overwrite: true );
        return target;
    }
}
```

That is the whole source. The SDK answers the contract's eight methods from it:

- **handles**: `open` makes one per call; a method called with one the plugin does not know answers `not-found`
  (after a hot reload or a host restart the registry opens again by itself);
- **`list`**: folders (with counts) come from the items' `Path`s (`new Item( "models/crate.glb" )` is listed in
  `models`), a query matches every word in the name at any depth, `types` filters, paging is by `cursor` / `limit`
  (200 by default) in a stable order;
- **`describe`**, **`thumbnail`**, **`close`**: defaults (the item as listed, no picture, nothing); override
  `Describe( session, item )` to add `Metadata`, `Files` or a complete `DependsOn` (`item with { ... }`),
  `Thumbnail( session, item, size, into )` to write a PNG or JPEG under `into` and return its path;
- **`fetch`**: unknown ids fail before anything is written; paths are checked to be under `into` and answered
  relative to it with `format` and `role` (`FetchItem` may return several files: the first is the main file, the
  others sidecars);
- **errors**: `BusException( code, message )` goes out as it is; a `FileNotFoundException` /
  `DirectoryNotFoundException` in `Open` is `unavailable`, elsewhere `not-found`; a missing member of the params is
  `bad-params`;
- **long work**: every hook runs as a job on a task of its own. One that takes more than 1.5 s (`Jobs.Quick`)
  answers `{pending: true, job}` and is polled; `job.Progress( done, total, message )` reports, `job.Check()` throws
  once the job was cancelled (`job.Token` is a `CancellationToken` for anything that takes one), files named with
  `job.Wrote( path )` are removed on a cancel. In `Open`, the job is `session.Job`.

A source with an index of its own (thousands of items, a website) overrides `List( session, path, query, types )`
(return `(items, folders)` unpaged, the SDK pages; `Assets.Browse( items, path, query, types )` is the default) and
`Item( session, id )`; one that must see a whole batch at once overrides `Fetch( session, items, into, job )`. Keep
per-mount files in `session.Cache` (`session.CacheFile( "index.json" )`): that folder survives sessions; anything
else for one mount goes in `session.State`.

plugin.json must list what the code offers; the host prints the exact entries that are missing when the plugin
loads (`Assets.Declarations( plugin )` returns them all):

```json
{ "provides":     [{ "service": "source-notes", "methods": ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"] }],
  "assetSources": [{ "kind": "notes", "title": "Folder of notes", "service": "source-notes", "locations": ["folder"],
                     "conformance": { "location": "fixture" } }] }
```

Check it: `agpu-assets conformance <plugin folder>` (the `conformance` member names a small fixture shipped with the
plugin; override `Conformance` to have it in the declarations too). A working one with a NuGet package:
`examples/sources-in-seven/Editor/nupkg-source` (NuGet packages, read with `NuGet.Packaging`).

## Write an importer

An importer turns one foreign format into files the engine reads:

```csharp
public class UpperPlugin : Plugin
{
    public override Task Start() { Importer( new Upper() ); return Task.CompletedTask; }
}

sealed class Upper : Importer
{
    public override string Id => "upper";                            // its full name is "<plugin id>/upper"
    public override string Title => "Upper-case text";
    public override IReadOnlyList<string> Formats => ["txt"];        // file extensions, or "<family>.<ext>"
    public override string Produces => "text";                       // the main asset type
    public override string Version => "1";                           // change it and old imports are offered again

    public override ProbeResult Probe( string file, string format ) =>   // optional and cheap: is this a file for me?
        !File.ReadAllBytes( file ).Take( 512 ).Contains( (byte)0 );

    public override void ImportFile( ImportJob job )
    {
        var text = File.ReadAllText( job.File );
        job.Write( ".txt", text.ToUpperInvariant(), type: "text", main: true );   // <into>/<item name>.txt, named in the answer
        if ( text.Length == 0 ) job.Warn( "the file is empty" );
    }
}
```

`job` (an `ImportJob`) carries the call: `job.File`, `job.Format`, `job.Into`, `job.Target` (the project folder
`Into` stands for), `job.Options` / `job.Option( name, fallback )`, `job.Item`, `job.Name`, `job.Source`,
`job.Siblings` / `job.Sibling( format:, role: )` (the item's sidecar files), `job.Deps` / `job.Dep( id:, name:, type: )`
(what its dependencies became: `dep.Asset( "texture" )` is the imported file's project path, `dep.Raw()` the
fetched raw file). It builds the answer: `job.Write( name, text or bytes, type:, main: )`; `job.Path( name, type:,
main: )` for a converter that writes the file itself (the path is removed if the job is cancelled);
`job.Asset( path, type, main )` to name a file written some other way; `job.Warn( text )`;
`job.TargetPath( "wood.png" )` for a produced file that names another one. A name that starts with a dot is an
extension: `".png"` is `<item name>.png`. `Probe` answers a `ProbeResult` (`true` / `false` convert, or
`ProbeResult.No( reason )`); one that throws is a "no". Long work is the same as for a source; a missing raw file
answers `not-found` before your code runs.

The declaration:

```json
{ "provides":  [{ "service": "import-upper", "methods": ["probe", "import", "poll", "cancel"] }],
  "importers": [{ "id": "upper", "title": "Upper-case text", "service": "import-upper", "version": "1",
                  "formats": ["txt"], "produces": "text", "priority": 0,
                  "conformance": { "files": { "txt": "fixture/hello.txt" } } }] }
```

## Tests

From `editor-rs/`: `lockf -k .build.lock ~/.dotnet/dotnet run --project sdk/dotnet/tests -nodeReuse:false
-p:UseSharedCompilation=false`: the builders, every editor wrapper's wire shape, a source and an importer through the
helper (jobs, cancel, errors), and every `csharp` block of this file: they are the files `tests/readme/Block<n>.cs`,
compiled into the tests, checked to be exactly this text, then loaded and called, so they cannot rot. After editing a
block here: `... run --project sdk/dotnet/tests -- --sync-readme`, then run again. The host's own test:
`hosts/dotnet/test/drive.py --eco dotnet`.

## Files

- `Agpu.Editor.Sdk.csproj`: the library. `Ui.cs` (builders), `Plugin.cs` (base classes, attributes), `Editor.cs`
  (the editor's services, typed records, topics), `Assets.cs` (sources, importers, jobs), `Hosting.cs` (what the host uses: `IBusLink`, `PluginBinding`; not for plugin authors).
- `Agpu.Plugin.props`: imported by every plugin project. Sets the output folder to `bin/agpu/`, dynamic loading,
  the lock file, the SDK reference (not copied: the host's copy is used at run time), and a target that records the
  compiler's inputs in `obj/agpu.compile.txt` for the host's in-process compiler.

Build it alone: `lockf -k ../../.build.lock ~/.dotnet/dotnet build Agpu.Editor.Sdk.csproj` (the host's build does it too).
