// The SDK's tests (a port of sdk/python/tests/test_sdk.py): builders, the editor wrappers' wire shapes, the asset
// source and importer helper (jobs, cancel, errors), and the README's C# blocks (compiled from readme/*.cs, checked
// to be exactly the README's text, then loaded and called). No host: a Recorder plays the editor.
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Agpu.Editor.Hosting;

/// <summary>Plays the editor: records every request and notification, answers from a table (method -> function).</summary>
sealed class Recorder : IBusLink
{
	public readonly List<(string Method, JsonObject Params)> Sent = new();
	public readonly Dictionary<string, Func<JsonObject, JsonNode?>> Answers = new();
	public string Project { get; set; } = "";

	public Task<JsonNode?> Request( string method, JsonObject p )
	{
		lock ( Sent ) Sent.Add( (method, p) );
		try { return Task.FromResult( Answers.TryGetValue( method, out var f ) ? f( p ) : new JsonObject() ); }
		catch ( Exception e ) { return Task.FromException<JsonNode?>( e ); }
	}

	public void Notify( string method, JsonObject p ) { lock ( Sent ) Sent.Add( (method, p) ); }

	public Recorder Answer( string method, string json ) { Answers[method] = _ => JsonNode.Parse( json ); return this; }

	public JsonObject Last( string method ) { lock ( Sent ) return Sent.Last( s => s.Method == method ).Params; }
	public int Count( string method ) { lock ( Sent ) return Sent.Count( s => s.Method == method ); }
}

public class Empty : Plugin { }

/// <summary>A pack of files on disk as a source; `slow` makes each fetch take a while (for jobs and cancel).</summary>
sealed class Pack : Source
{
	public int SlowMs;
	public override string Kind => "pack";
	public override string Title => "Pack";
	public override JsonObject? Conformance => new() { ["location"] = "fixture" };

	public override void Open( Session session )
	{
		if ( !Directory.Exists( session.Location ) ) throw new DirectoryNotFoundException( session.Location );
		session.License = new License( "CC-BY-4.0", Attribution: "the test" );
	}

	public override IEnumerable<Item> Items( Session session ) =>
		Directory.GetFiles( session.Location, "*", SearchOption.AllDirectories )
			.Select( f => new Item( Path.GetRelativePath( session.Location, f ).Replace( '\\', '/' ), size: new FileInfo( f ).Length, thumbnail: f.EndsWith( ".txt" ) ? false : null ) );

	public override Item Describe( Session session, Item item ) => item with { Metadata = new JsonObject { ["from"] = "the test" } };

	public override Fetched FetchItem( Session session, Item item, string into, Job job )
	{
		var target = job.Wrote( Path.Combine( into, item.Id ) );
		Directory.CreateDirectory( Path.GetDirectoryName( target )! );
		File.Copy( Path.Combine( session.Location, item.Id ), target, true );
		for ( var waited = 0; waited < SlowMs; waited += 20 ) { Thread.Sleep( 20 ); job.Check(); }
		return target;
	}
}

/// <summary>Writes outside `into`: the SDK must refuse it.</summary>
sealed class Escaping : Source
{
	public override string Kind => "escaping";
	public override IEnumerable<Item> Items( Session session ) => [new Item( "a.txt" )];
	public override Fetched FetchItem( Session session, Item item, string into, Job job )
	{
		var outside = Path.Combine( into, "..", "escaped.txt" );
		File.WriteAllText( outside, "x" );
		return outside;
	}
}

sealed class Shout : Importer
{
	public override string Id => "shout";
	public override IReadOnlyList<string> Formats => ["txt"];
	public override string Produces => "text";
	public override void ImportFile( ImportJob job )
	{
		job.Write( ".txt", File.ReadAllText( job.File ).ToUpperInvariant() + "!", main: true );
		job.Write( ".deps.txt", string.Join( " ", job.Dep( type: "texture" )?.Asset() ?? "", job.TargetPath( "x.png" ) ) );
		if ( job.Option( "loud", false ) ) job.Warn( "loud" );
	}
}

sealed class Nothing : Importer
{
	public override string Id => "nothing";
	public override IReadOnlyList<string> Formats => ["txt"];
	public override ProbeResult Probe( string file, string format ) => throw new InvalidDataException( "unreadable" );
	public override void ImportFile( ImportJob job ) { }
}

/// <summary>Builders, handlers in a section's header, the toggle event, a list's select mode.</summary>
public class Clicky : Plugin
{
	public readonly List<string> Seen = new();
	public override Node Render( string view ) => Column(
		Section( "s", "S", Number( "n", 1 ).OnChange( v => Seen.Add( $"n={v}" ) ) )
			.Header( Toggle( "h", "", true ).OnChange( on => Seen.Add( $"h={on}" ) ) )
			.OnToggle( open => Seen.Add( $"open={open}" ) ),
		List( "l", new ListItem[] { "a", "b" } ).Multi().OnSelect( ( i, mode ) => Seen.Add( $"l={i}:{mode}" ) ) );
}

static class Program
{
	static int _passed;
	static readonly List<string> Failed = new();
	static string _sdk = "";

	static async Task<int> Main( string[] args )
	{
		_sdk = FindSdk();
		if ( args.Contains( "--sync-readme" ) ) return SyncReadme();
		var tests = new (string, Func<Task>)[]
		{
			("v0.1 nodes and the extended v0 nodes", Nodes),
			("handlers in a section's header, the toggle event, a list's select mode", Handlers),
			("scene wrappers: the wire shapes and typed answers", Scene),
			("assets, selection, commands, topics, a typed subscription", AssetsAndTopics),
			("library, project and cache folder of a plugin whose id has a slash", Library),
			("CallJob polls to the result; passes progress on and forwards a cancel", CallJob),
			("helpers: Item, formats, types, licence, Browse, Page", Helpers),
			("declarations and what plugin.json lacks", Declarations),
			("source: open, list (folders, query, types, paging), describe, thumbnail, fetch", SourceCalls),
			("source: errors", SourceErrors),
			("source: a fetch outside `into` is refused", Escape),
			("source: a long fetch is a job; cancel removes its files", LongFetch),
			("importer: probe, import, the job's helpers, errors", ImporterCalls),
			("README: the C# blocks are readme/*.cs, and they load and answer", Readme),
		};
		foreach ( var (name, run) in tests )
		{
			try { await run(); _passed++; Console.WriteLine( $"ok    {name}" ); }
			catch ( Exception e ) { Failed.Add( name ); Console.WriteLine( $"FAIL  {name}\n      {e.GetType().Name}: {e.Message}\n{e.StackTrace}" ); }
		}
		Console.WriteLine( $"\n{_passed}/{tests.Length} tests passed" );
		return Failed.Count == 0 ? 0 : 1;
	}

	// ---- helpers ----

	static string FindSdk()
	{
		for ( var d = new DirectoryInfo( AppContext.BaseDirectory ); d != null; d = d.Parent )
			if ( File.Exists( Path.Combine( d.FullName, "Agpu.Editor.Sdk.csproj" ) ) ) return d.FullName;
		throw new InvalidOperationException( "sdk/dotnet not found above " + AppContext.BaseDirectory );
	}

	/// <summary>JSON equality that ignores member order and number spelling (480 = 480.0).</summary>
	static bool Same( JsonNode? a, JsonNode? b ) => (a, b) switch
	{
		(null, null) => true,
		(JsonObject x, JsonObject y) => x.Count == y.Count && x.All( kv => y.ContainsKey( kv.Key ) && Same( kv.Value, y[kv.Key] ) ),
		(JsonArray x, JsonArray y) => x.Count == y.Count && x.Zip( y ).All( p => Same( p.First, p.Second ) ),
		(JsonValue x, JsonValue y) when x.GetValueKind() == JsonValueKind.Number && y.GetValueKind() == JsonValueKind.Number => double.Parse( x.ToJsonString(), System.Globalization.CultureInfo.InvariantCulture ) == double.Parse( y.ToJsonString(), System.Globalization.CultureInfo.InvariantCulture ),
		(JsonValue x, JsonValue y) => x.ToJsonString() == y.ToJsonString(),
		_ => false,
	};

	static void Eq( JsonNode? actual, string expected, string what )
	{
		var want = JsonNode.Parse( expected );
		if ( !Same( actual, want ) ) throw new Exception( $"{what}:\n        expected {want?.ToJsonString()}\n        got      {actual?.ToJsonString()}" );
	}

	static void Eq<T>( T actual, T expected, string what )
	{
		if ( !EqualityComparer<T>.Default.Equals( actual, expected ) ) throw new Exception( $"{what}: expected {expected}, got {actual}" );
	}

	static void True( bool condition, string what ) { if ( !condition ) throw new Exception( what ); }

	static async Task<string> Code( Func<Task> run )
	{
		try { await run(); }
		catch ( BusException e ) { return e.Code; }
		return "no error";
	}

	static PluginBinding Bind<T>( Recorder? wire = null, string id = "t", JsonObject? manifest = null, string dir = "" ) where T : Plugin =>
		PluginBinding.Create( typeof( T ), id, dir, manifest ?? new JsonObject { ["id"] = id }, wire ?? new Recorder() );

	static string Temp()
	{
		var path = Path.Combine( Path.GetTempPath(), "agpu-dotnet-sdk-" + Guid.NewGuid().ToString( "N" )[..8] );
		Directory.CreateDirectory( path );
		return path;
	}

	/// <summary>A pack on disk, a cache and an `into` folder, a plugin serving it; removed afterwards.</summary>
	static async Task WithPack( Func<string, PluginBinding, Pack, Task> run )
	{
		var root = Temp();
		try
		{
			var pack = Path.Combine( root, "pack" );
			foreach ( var (file, text) in new[] { ("crate.obj", "o crate"), ("readme.txt", "hello"), ("textures/wood.png", "\x89PNG"), ("textures/old/wood dark.png", "\x89PNG"), ("sounds/hit.wav", "RIFF") } )
			{
				Directory.CreateDirectory( Path.GetDirectoryName( Path.Combine( pack, file ) )! );
				File.WriteAllText( Path.Combine( pack, file ), text );
			}
			Directory.CreateDirectory( Path.Combine( root, "cache" ) );
			Directory.CreateDirectory( Path.Combine( root, "into" ) );
			var binding = Bind<Empty>();
			var source = new Pack();
			binding.Plugin.Source( source );
			binding.Plugin.Importer( new Shout() );
			await run( root, binding, source );
		}
		finally { Directory.Delete( root, true ); }
	}

	static Task<JsonNode?> Call( PluginBinding b, string service, string method, string json ) => b.Call( service, method, JsonNode.Parse( json ) );

	static string J( string s ) => JsonSerializer.Serialize( s );

	// ---- builders ----

	static Task Nodes()
	{
		var section = Section( "s", "Spinner",
				Vector( "v", 1, 2, 3 ).Label( "Axis" ).Labels( "A", "B", "C" ).Step( 0.1 ).Min( -1 ).Max( 1 ).Mixed( false, true, false ),
				Color( "c", 1, 0.5, 0 ).Label( "Tint" ),
				Picker( "p", "Add", Option( "Spinner", "Spinner", detail: "Motion", badge: "GPU", color: "green" ), "Bouncer" )
					.Label( "Type" ).Search( false ).Placeholder( "Find" ).Wide(),
				Value( "Entity", "Cube" ).Live().Badge( "GPU", "green" ),
				Spacer(),
				Ui.Node( "meter" ).Prop( "value", 0.5 ) )
			.Open( false ).Header( Badge( "GPU", "green" ), Toggle( "s.enabled", "", true ) );
		Eq( section.ToJson(), """
			{"t":"section","id":"s","title":"Spinner","open":false,
			 "header":[{"t":"badge","text":"GPU","color":"green"},{"t":"toggle","id":"s.enabled","text":"","value":true}],
			 "children":[
			  {"t":"vector","id":"v","value":[1,2,3],"label":"Axis","labels":["A","B","C"],"step":0.1,"min":-1,"max":1,"mixed":[false,true,false]},
			  {"t":"color","id":"c","value":[1,0.5,0],"label":"Tint"},
			  {"t":"picker","id":"p","text":"Add","options":[{"value":"Spinner","text":"Spinner","detail":"Motion","badge":"GPU","color":"green"},"Bouncer"],
			   "label":"Type","search":false,"placeholder":"Find","wide":true},
			  {"t":"value","label":"Entity","text":"Cube","style":"live","badge":"GPU","color":"green"},
			  {"t":"spacer"},
			  {"t":"meter","value":0.5}]}
			""", "section with every v0.1 node" );
		var v0 = Column(
			Number( "n", 2 ).Slider().Integer().Mixed().Min( 0 ).Max( 9 ),
			Slider( "w", 0.5, 0, 1 ).Width( 120 ),
			Toggle( "t", "On", false ).Mixed(),
			Field( "f", "" ).Placeholder( "type here" ),
			Button( "g", "Ghost" ).Ghost(), Button( "d", "Delete" ).Danger(),
			List( "l", new[] { Item( "Cube", detail: "box", badge: "GPU", color: "green", Badge( "2", "blue" ) ), (ListItem)"Sun" } ).Selected( new[] { 0, 1 } ).Multi() );
		Eq( v0.ToJson()["children"], """
			[{"t":"number","id":"n","value":2,"slider":true,"integer":true,"mixed":true,"min":0,"max":9},
			 {"t":"slider","id":"w","value":0.5,"min":0,"max":1,"width":120},
			 {"t":"toggle","id":"t","text":"On","value":false,"mixed":true},
			 {"t":"field","id":"f","value":"","placeholder":"type here"},
			 {"t":"button","id":"g","text":"Ghost","style":"ghost"},{"t":"button","id":"d","text":"Delete","style":"danger"},
			 {"t":"list","id":"l","items":[{"text":"Cube","detail":"box","badge":"GPU","color":"green","badges":[{"text":"2","color":"blue"}]},"Sun"],"selected":[0,1],"multi":true}]
			""", "the v0.1 props of the v0 nodes" );
		return Task.CompletedTask;
	}

	static async Task Handlers()
	{
		var b = Bind<Clicky>();
		var plugin = (Clicky)b.Plugin;
		Eq( ( await b.Render( "main" ) )["children"]![0]!["header"]![0]!["id"], "\"h\"", "the header's toggle is in the tree" );
		await b.Event( "main", "h", "change", false );
		await b.Event( "main", "s", "toggle", true );
		await b.Event( "main", "n", "change", 3 );
		await b.Event( "main", "l", "select", 1 );
		await b.Event( "main", "l", "select", JsonNode.Parse( """{"index":0,"mode":"toggle"}""" ) );
		Eq( string.Join( " ", plugin.Seen ), "h=False open=True n=3 l=1: l=0:toggle", "what the handlers saw" );
	}

	// ---- editor wrappers ----

	static async Task Scene()
	{
		var wire = new Recorder()
			.Answer( "scene.addComponent", """{"index":1}""" ).Answer( "scene.createEntity", """{"id":7}""" ).Answer( "scene.duplicateEntity", """{"id":8}""" )
			.Answer( "scene.save", """{"saved":true,"path":"/p/scene.json"}""" ).Answer( "scene.isDirty", """{"dirty":true,"unsavedEdits":2,"readOnly":false}""" )
			.Answer( "scene.components", """{"entity":2,"components":[{"index":0,"type":"Spinner","ordinal":0,"enabled":true,"title":"Spinner","runs":"GPU","values":{"Speed":120}}]}""" )
			.Answer( "scene.componentTypes", """{"types":[{"type":"Spinner","title":"Spinner","category":"Motion","runs":"GPU","description":"","file":"Code/Spinner.gs","events":[],"fields":[{"name":"Speed","type":"float","kind":"property","default":90,"title":"Speed","min":0,"max":720}]}]}""" );
		var s = Bind<Empty>( wire ).Plugin.Editor.Scene;
		await s.SetComponent( 3, "Spinner", "Speed", 480 );
		Eq( wire.Last( "scene.setComponent" ), """{"plugin":"t","entity":3,"type":"Spinner","field":"Speed","value":480}""", "setComponent by type" );
		await s.SetComponent( 3, Component.Of( "Spinner", 1 ), new { Speed = 1, enabled = false } );
		Eq( wire.Last( "scene.setComponent" ), """{"plugin":"t","entity":3,"type":"Spinner","ordinal":1,"values":{"Speed":1,"enabled":false}}""", "setComponent with values" );
		await s.SetComponent( 3, 0, "enabled", false );
		Eq( wire.Last( "scene.setComponent" ), """{"plugin":"t","entity":3,"index":0,"field":"enabled","value":false}""", "setComponent by index" );
		await s.RemoveComponent( 3, Component.At( 2 ) );
		Eq( wire.Last( "scene.removeComponent" ), """{"plugin":"t","entity":3,"index":2}""", "removeComponent" );
		Eq( await s.AddComponent( 3, "Bouncer", new { Height = 2 }, 1 ), 1, "addComponent's index" );
		Eq( wire.Last( "scene.addComponent" ), """{"plugin":"t","entity":3,"type":"Bouncer","values":{"Height":2},"index":1}""", "addComponent" );
		await s.MoveComponent( 3, 0, 2 );
		Eq( wire.Last( "scene.moveComponent" ), """{"plugin":"t","entity":3,"index":0,"to":2}""", "moveComponent" );
		Eq( ( await s.CreateEntity( name: "Crate", mesh: "box", position: [0, 1, 0], components: [new { type = "Spinner", Speed = 90 }] ) ).ToString(), "7", "createEntity's id" );
		Eq( wire.Last( "scene.createEntity" ), """{"plugin":"t","name":"Crate","mesh":"box","position":[0,1,0],"components":[{"type":"Spinner","Speed":90}]}""", "createEntity" );
		await s.DeleteEntity( 4 );
		Eq( wire.Last( "scene.deleteEntity" ), """{"plugin":"t","entity":4}""", "deleteEntity one" );
		await s.DeleteEntity( 4, 5 );
		Eq( wire.Last( "scene.deleteEntity" ), """{"plugin":"t","entities":[4,5]}""", "deleteEntity several" );
		Eq( ( await s.DuplicateEntity( 4 ) ).ToString(), "8", "duplicateEntity's id" );
		var saved = await s.Save();
		True( saved.Saved && saved.Path == "/p/scene.json", "save's answer" );
		var dirty = await s.IsDirty();
		True( dirty.Dirty && dirty.UnsavedEdits == 2 && !dirty.ReadOnly, "isDirty's answer" );
		await s.Set( 2, component: "Spinner", field: "Speed", value: 3, ordinal: 1 );
		Eq( wire.Last( "scene.set" ), """{"plugin":"t","entity":2,"component":"Spinner","ordinal":1,"field":"Speed","value":3}""", "set with an ordinal" );
		var c = ( await s.Components( 2 ) )[0];
		True( c.Index == 0 && c.Type == "Spinner" && c.Runs == "GPU" && c.Enabled && (double)c.Values["Speed"]! == 120, "a typed component" );
		var t = ( await s.ComponentTypes() )[0];
		True( t.Category == "Motion" && t.Fields[0].Name == "Speed" && t.Fields[0].Max == 720 && t.Raw["file"]!.ToString() == "Code/Spinner.gs", "a typed component type" );
		Eq( await Code( () => s.RemoveComponent( 3, default ) ), "bad-params", "a component that is neither index nor type" );
	}

	static async Task AssetsAndTopics()
	{
		var wire = new Recorder()
			.Answer( "assets.list", """{"assets":[{"path":"Assets/a.png","name":"a","type":"texture","size":12,"modified":1.5,"usedBy":2}],"total":40}""" )
			.Answer( "assets.get", """{"path":"Assets/a.png","name":"a","type":"texture","size":12,"modified":1.5,"usedBy":2,"usedByList":[]}""" )
			.Answer( "selection.get", """{"entities":[3,"x"]}""" );
		wire.Answers["commands.run"] = _ => throw new BusException( "not-found", "no command" );
		var b = Bind<Empty>( wire );
		var e = b.Plugin.Editor;
		var list = await e.Assets.List( type: "texture", limit: 10 );
		Eq( wire.Last( "assets.list" ), """{"plugin":"t","type":"texture","limit":10}""", "assets.list" );
		True( list.Total == 40 && list.Assets[0].Path == "Assets/a.png" && list.Assets[0].UsedBy == 2, "a typed asset list" );
		True( ( await e.Assets.Get( "Assets/a.png" ) ).Raw.ContainsKey( "usedByList" ), "assets.get keeps the details in Raw" );
		var selected = await e.Selection.Get();
		True( selected.Count == 2 && selected[0] == 3 && selected[1] == "x", "selection keeps the ids as they came" );
		Eq( await Code( () => e.Commands.Run( "component.set", 2, "Spinner", "Speed", 480, true, 0.5 ) ), "not-found", "an editor error is a BusException with its code" );
		Eq( wire.Last( "commands.run" ), """{"plugin":"t","command":"component.set 2 Spinner Speed 480 true 0.5"}""", "commands.run joins the arguments" );
		True( Topics.SceneChanged == "scene.changed" && Topics.SelectionChanged == "selection.changed" && Topics.SceneSaved == "scene.saved"
			&& Topics.AssetsChanged == "assets.changed" && Topics.AssetsProgress == "assets/progress", "topic names" );
		SceneChanged? seen = null;
		await e.Subscribe<SceneChanged>( Topics.SceneChanged, changed => seen = changed );
		Eq( wire.Last( "bus.subscribe" ), """{"plugin":"t","topic":"scene.changed"}""", "subscribe" );
		await b.Notify( Topics.SceneChanged, JsonNode.Parse( """{"entity":2,"plugin":"other","what":"scene.setComponent"}""" ) );
		True( seen != null && seen.Entity == 2 && seen.What == "scene.setComponent", "a typed payload: " + seen );
	}

	static Task Library()
	{
		var project = Temp();
		try
		{
			var p = Bind<Empty>( new Recorder { Project = project }, id: "hello-library/hello notes" ).Plugin;
			True( p.Library == "hello-library" && p.LocalId == "hello notes", $"library {p.Library}, local id {p.LocalId}" );
			Eq( p.CacheDir, Path.Combine( project, ".sgpu", "plugins", "hello-library", "hello_notes" ), "cache folder" );
			True( Directory.Exists( p.CacheDir ), "the cache folder is made" );
			Eq( p.ProjectPath( "Assets", "a.png" ), Path.Combine( project, "Assets", "a.png" ), "project path" );
			Eq( p.ProjectPath( "/abs" ), "/abs", "an absolute path stays" );
			var own = Bind<Empty>( new Recorder { Project = project }, id: "mine" ).Plugin;
			True( own.Library == null && own.LocalId == "mine" && own.Project == project, "a project's own plugin" );
		}
		finally { Directory.Delete( project, true ); }
		return Task.CompletedTask;
	}

	static async Task CallJob()
	{
		var polls = 0;
		var wire = new Recorder();
		wire.Answers["bus.call"] = p => (string?)p["method"] switch
		{
			"fetch" => JsonNode.Parse( """{"pending":true,"job":"j1"}""" ),
			"poll" => ++polls < 2 ? JsonNode.Parse( """{"done":false,"progress":{"done":1,"total":2}}""" ) : JsonNode.Parse( """{"done":true,"result":{"files":[]}}""" ),
			_ => new JsonObject(),
		};
		var e = Bind<Empty>( wire ).Plugin.Editor;
		Eq( await e.CallJob( "source-x", "fetch", new { ids = new[] { "a" } } ), """{"files":[]}""", "polled to the result" );
		Eq( polls, 2, "polls" );

		// inside a job of our own: their progress becomes ours, our cancel is forwarded
		wire.Answers["bus.call"] = p => (string?)p["method"] switch
		{
			"fetch" => JsonNode.Parse( """{"pending":true,"job":"j2"}""" ),
			"poll" => JsonNode.Parse( """{"done":false,"progress":{"done":1,"total":2,"message":"half"}}""" ),
			_ => new JsonObject(),
		};
		var jobs = new Jobs { Quick = TimeSpan.FromMilliseconds( 50 ) };
		var pending = (JsonObject)( await jobs.Run( job => e.CallJob( "source-x", "fetch", null, job ).GetAwaiter().GetResult() ) )!;
		var id = (string)pending["job"]!;
		await Task.Delay( 400 );
		Eq( jobs.Poll( new JsonObject { ["job"] = id } ), """{"done":false,"progress":{"done":1,"total":2,"message":"half"}}""", "their progress is ours" );
		jobs.Cancel( new JsonObject { ["job"] = id } );
		await Task.Delay( 400 );
		True( wire.Sent.Any( s => s.Method == "bus.call" && (string?)s.Params["method"] == "cancel" && (string?)s.Params["params"]?["job"] == "j2" ), "the cancel is forwarded" );
		Eq( await Code( () => Task.FromResult( jobs.Poll( new JsonObject { ["job"] = id } ) ) ), "cancelled", "our job ends cancelled" );
	}

	// ---- the asset helper ----

	static Task Helpers()
	{
		Eq( Assets.FormatOf( "a/B.PNG" ), "png", "format" );
		Eq( Assets.FormatOf( "Makefile" ), "bin", "no extension" );
		Eq( Assets.FormatOf( ".txt" ), "bin", "a dot file" );
		Eq( Assets.TypeOf( "png" ), "texture", "type of png" );
		Eq( Assets.TypeOf( "unity.mat" ), "material", "type of a family format" );
		Eq( Assets.TypeOf( "xyz" ), "other", "unknown type" );
		Eq( new Item( "models/crate.glb" ).ToJson(), """{"id":"models/crate.glb","name":"crate","path":"models","type":"model","format":"glb"}""", "Item defaults" );
		Eq( new Item( "a.txt", size: 5, dependsOn: ["b"], revision: "1", thumbnail: false, license: License.CC0 ).ToJson()["dependsOn"], """["b"]""", "Item members" );
		Eq( new License( "CC-BY-4.0", Attribution: "me" ).ToJson(), """{"id":"CC-BY-4.0","redistributable":true,"attribution":"me"}""", "licence" );
		Eq( License.CC0.ToJson()["id"], "\"CC0-1.0\"", "CC0" );
		var items = new[] { new Item( "a.txt" ), new Item( "t/wood.png" ), new Item( "t/old/wood dark.png" ), new Item( "s/hit.wav" ) };
		var (here, folders) = Assets.Browse( items, "" );
		True( here.Select( i => i.Id ).SequenceEqual( ["a.txt"] ) && folders.Select( f => $"{f.Path}:{f.Count}" ).SequenceEqual( ["s:1", "t:2"] ), "browse the root" );
		var (found, none) = Assets.Browse( items, "t", "WOOD" );
		True( found.Count == 2 && none.Count == 0, "a query at any depth" );
		True( Assets.Browse( items, "t", types: ["sound"] ).Items.Count == 0, "types" );
		var (page, next) = Assets.Page( items, 1, 2 );
		True( page.Count == 2 && next == "3", $"a page, next {next}" );
		True( Assets.Page( items, 2, 2 ).Next == null, "the last page" );
		return Task.CompletedTask;
	}

	static Task Declarations()
	{
		var b = Bind<Empty>( manifest: new JsonObject { ["id"] = "t" } );
		b.Plugin.Source( new Pack() );
		b.Plugin.Importer( new Shout() );
		var wanted = Assets.Declarations( b.Plugin );
		Eq( wanted["provides"], """[{"service":"source-pack","methods":["open","list","describe","thumbnail","fetch","close","poll","cancel"]},{"service":"import-shout","methods":["probe","import","poll","cancel"]}]""", "provides" );
		Eq( wanted["assetSources"], """[{"kind":"pack","title":"Pack","service":"source-pack","locations":["folder"],"conformance":{"location":"fixture"}}]""", "assetSources" );
		Eq( wanted["importers"]![0]!["id"], "\"shout\"", "importers" );
		var lacking = Assets.Missing( b.Plugin );
		True( lacking.Count == 4 && lacking.Any( l => l.Contains( "\"provides\"" ) ) && lacking.Any( l => l.Contains( "assetSources" ) ) && lacking.Any( l => l.Contains( "importers" ) ), string.Join( "\n", lacking ) );
		True( Assets.Missing( b.Plugin, wanted ).Count == 0, "the declarations satisfy themselves: " + string.Join( "; ", Assets.Missing( b.Plugin, wanted ) ) );
		return Task.CompletedTask;
	}

	static Task SourceCalls() => WithPack( async ( root, b, _ ) =>
	{
		var opened = await Call( b, "source-pack", "open", $$"""{"kind":"pack","location":{{J( Path.Combine( root, "pack" ) )}},"options":{},"cache":{{J( Path.Combine( root, "cache" ) )}}}""" );
		var handle = (string)opened!["handle"]!;
		True( (string?)opened["title"] == "pack" && (string?)opened["license"]?["id"] == "CC-BY-4.0", "open: title and licence " + opened.ToJsonString() );
		var rootList = await Call( b, "source-pack", "list", $$"""{"handle":{{J( handle )}},"path":""}""" );
		Eq( rootList!["folders"], """[{"path":"sounds","name":"sounds","count":1},{"path":"textures","name":"textures","count":2}]""", "folders with counts" );
		True( rootList["items"]!.AsArray().Select( i => (string)i!["id"]! ).SequenceEqual( ["crate.obj", "readme.txt"] ), "the root's items" );
		var query = await Call( b, "source-pack", "list", $$"""{"handle":{{J( handle )}},"path":"","query":"WOOD"}""" );
		True( query!["items"]!.AsArray().Count == 2 && query["folders"]!.AsArray().Count == 0, "query: any depth, no folders" );
		var typed = await Call( b, "source-pack", "list", $$"""{"handle":{{J( handle )}},"path":"textures","types":["sound"]}""" );
		True( typed!["items"]!.AsArray().Count == 0, "types" );
		var first = await Call( b, "source-pack", "list", $$"""{"handle":{{J( handle )}},"path":"","limit":1}""" );
		var second = await Call( b, "source-pack", "list", $$"""{"handle":{{J( handle )}},"path":"","limit":1,"cursor":{{first!["next"]!.ToJsonString()}}}""" );
		True( (string?)first["items"]![0]!["id"] == "crate.obj" && (string?)second!["items"]![0]!["id"] == "readme.txt" && second["next"] == null, "paging" );
		var described = await Call( b, "source-pack", "describe", $$"""{"handle":{{J( handle )}},"id":"readme.txt"}""" );
		True( described!["dependsOn"]!.AsArray().Count == 0 && (string?)described["metadata"]?["from"] == "the test", "describe: dependsOn [] and metadata" );
		var into = Path.Combine( root, "into" );
		Eq( await Call( b, "source-pack", "thumbnail", $$"""{"handle":{{J( handle )}},"id":"readme.txt","size":64,"into":{{J( into )}}}""" ), """{"path":null}""", "thumbnail: false" );
		Eq( await Call( b, "source-pack", "fetch", $$"""{"handle":{{J( handle )}},"ids":["textures/wood.png"],"into":{{J( into )}}}""" ),
			"""{"files":[{"id":"textures/wood.png","path":"textures/wood.png","format":"png","role":"main"}]}""", "fetch" );
		True( File.Exists( Path.Combine( into, "textures", "wood.png" ) ), "the fetched file" );
		Eq( await Call( b, "source-pack", "close", $$"""{"handle":{{J( handle )}}}""" ), "{}", "close" );
	} );

	static Task SourceErrors() => WithPack( async ( root, b, _ ) =>
	{
		var cache = J( Path.Combine( root, "cache" ) );
		var into = Path.Combine( root, "into" );
		var handle = (string)( await Call( b, "source-pack", "open", $$"""{"kind":"pack","location":{{J( Path.Combine( root, "pack" ) )}},"options":{},"cache":{{cache}}}""" ) )!["handle"]!;
		foreach ( var (code, method, json) in new[]
		{
			("not-found", "list", """{"handle":"nope","path":""}"""),
			("not-found", "describe", $$"""{"handle":{{J( handle )}},"id":"nope"}"""),
			("not-found", "fetch", $$"""{"handle":{{J( handle )}},"ids":["readme.txt","nope"],"into":{{J( into )}}}"""),
			("not-found", "poll", """{"job":"nope"}"""),
			("bad-params", "list", "{}"),
			("bad-params", "open", $$"""{"kind":"pack","options":{},"cache":{{cache}}}"""),
			("bad-params", "open", $$"""{"kind":"pack","location":"x","options":{},"cache":"/no/such/folder"}"""),
			("bad-params", "open", $$"""{"kind":"other","location":"x","options":{},"cache":{{cache}}}"""),
			("unavailable", "open", $$"""{"kind":"pack","location":{{J( Path.Combine( root, "gone" ) )}},"options":{},"cache":{{cache}}}"""),
		} )
			Eq( await Code( () => Call( b, "source-pack", method, json ) ), code, $"{method} {json}" );
		True( !File.Exists( Path.Combine( into, "readme.txt" ) ), "an unknown id fails before anything is written" );
	} );

	static async Task Escape()
	{
		var root = Temp();
		try
		{
			var into = Path.Combine( root, "into" );
			Directory.CreateDirectory( into );
			var b = Bind<Empty>();
			b.Plugin.Source( new Escaping() );
			var handle = (string)( await Call( b, "source-escaping", "open", $$"""{"kind":"escaping","location":{{J( root )}},"options":{},"cache":{{J( root )}}}""" ) )!["handle"]!;
			Eq( await Code( () => Call( b, "source-escaping", "fetch", $$"""{"handle":{{J( handle )}},"ids":["a.txt"],"into":{{J( into )}}}""" ) ), "plugin-error", "a fetch outside into" );
		}
		finally { Directory.Delete( root, true ); }
	}

	static Task LongFetch() => WithPack( async ( root, b, pack ) =>
	{
		pack.SlowMs = 400;
		b.Plugin.Jobs.Quick = TimeSpan.FromMilliseconds( 100 );
		var into = Path.Combine( root, "into" );
		var handle = (string)( await Call( b, "source-pack", "open", $$"""{"kind":"pack","location":{{J( Path.Combine( root, "pack" ) )}},"options":{},"cache":{{J( Path.Combine( root, "cache" ) )}}}""" ) )!["handle"]!;
		var pending = await Call( b, "source-pack", "fetch", $$"""{"handle":{{J( handle )}},"ids":["crate.obj","readme.txt"],"into":{{J( into )}}}""" );
		True( pending!["pending"]?.GetValue<bool>() == true, "a slow fetch answers pending: " + pending.ToJsonString() );
		var job = J( (string)pending["job"]! );
		await Task.Delay( 500 );
		var polled = await Call( b, "source-pack", "poll", $$"""{"job":{{job}}}""" );
		Eq( polled, """{"done":false,"progress":{"done":1,"total":2,"message":"readme"}}""", "progress while it runs" );
		Eq( await Call( b, "source-pack", "cancel", $$"""{"job":{{job}}}""" ), "{}", "cancel" );
		await Task.Delay( 300 );
		Eq( await Code( () => Call( b, "source-pack", "poll", $$"""{"job":{{job}}}""" ) ), "cancelled", "the next poll" );
		True( !File.Exists( Path.Combine( into, "crate.obj" ) ) && !File.Exists( Path.Combine( into, "readme.txt" ) ), "what it wrote is removed" );

		pack.SlowMs = 0;        // a quick one is answered in place, and its job is not kept
		var quick = await Call( b, "source-pack", "fetch", $$"""{"handle":{{J( handle )}},"ids":["crate.obj"],"into":{{J( into )}}}""" );
		True( quick!["files"] != null, "a quick fetch answers in place" );
	} );

	static Task ImporterCalls() => WithPack( async ( root, b, _ ) =>
	{
		var raw = Path.Combine( root, "pack", "readme.txt" );
		var into = Path.Combine( root, "into" );
		Eq( await Call( b, "import-shout", "probe", $$"""{"importer":"shout","file":{{J( raw )}},"format":"txt"}""" ), """{"ok":true,"type":"text"}""", "probe" );
		Eq( ( await Call( b, "import-shout", "probe", $$"""{"importer":"shout","file":{{J( raw + ".gone" )}},"format":"txt"}""" ) )!["ok"], "false", "probe of a missing file" );
		var result = await Call( b, "import-shout", "import", $$"""
			{"importer":"shout","file":{{J( raw )}},"format":"txt","into":{{J( into )}},"target":"Assets/pack","options":{"loud":true},
			 "item":{"id":"readme.txt","name":"readme","path":"","type":"text"},"source":{"id":"pack","kind":"pack"},"siblings":[],
			 "deps":[{"id":"textures/wood.png","name":"wood","type":"texture","assets":[{"path":"Assets/pack/textures/wood.png","type":"texture"}],"raw":[]}]}
			""" );
		Eq( result, """{"assets":[{"path":"readme.txt","type":"text","main":true},{"path":"readme.deps.txt","type":"text"}],"warnings":["loud"]}""", "import's answer" );
		Eq( File.ReadAllText( Path.Combine( into, "readme.txt" ) ), "HELLO!", "the produced file" );
		Eq( File.ReadAllText( Path.Combine( into, "readme.deps.txt" ) ), "Assets/pack/textures/wood.png Assets/pack/x.png", "Dep and TargetPath" );
		Eq( await Code( () => Call( b, "import-shout", "import", $$"""{"importer":"shout","file":{{J( raw + ".gone" )}},"into":{{J( into )}}}""" ) ), "not-found", "a missing raw file" );
		Eq( await Code( () => Call( b, "import-shout", "import", $$"""{"importer":"nope","file":{{J( raw )}},"into":{{J( into )}}}""" ) ), "bad-params", "an unknown importer" );

		b.Plugin.Importer( new Nothing() );
		Eq( await Code( () => Call( b, "import-nothing", "import", $$"""{"importer":"nothing","file":{{J( raw )}},"into":{{J( into )}},"item":{"name":"r"} }""" ) ), "plugin-error", "an import that produced nothing" );
		Eq( ( await Call( b, "import-nothing", "probe", $$"""{"importer":"nothing","file":{{J( raw )}}}""" ) )!["ok"], "false", "a probe that throws is a no" );
	} );

	// ---- README ----

	static List<string> ReadmeBlocks() =>
		Regex.Matches( File.ReadAllText( Path.Combine( _sdk, "README.md" ) ), "```csharp\n(.*?)```", RegexOptions.Singleline ).Select( m => m.Groups[1].Value ).ToList();

	static int SyncReadme()
	{
		var blocks = ReadmeBlocks();
		var folder = Path.Combine( _sdk, "tests", "readme" );
		foreach ( var old in Directory.GetFiles( folder, "Block*.cs" ) ) File.Delete( old );
		for ( var i = 0; i < blocks.Count; i++ ) File.WriteAllText( Path.Combine( folder, $"Block{i + 1}.cs" ), blocks[i] );
		Console.WriteLine( $"wrote {blocks.Count} blocks to {folder}: build and run again" );
		return 0;
	}

	static async Task Readme()
	{
		var blocks = ReadmeBlocks();
		var folder = Path.Combine( _sdk, "tests", "readme" );
		var files = Directory.GetFiles( folder, "Block*.cs" ).OrderBy( f => int.Parse( Regex.Match( Path.GetFileName( f ), @"\d+" ).Value ) ).ToList();
		True( blocks.Count >= 4, $"only {blocks.Count} csharp blocks" );
		True( files.Count == blocks.Count, $"{blocks.Count} blocks in the README, {files.Count} files in tests/readme: run with --sync-readme" );
		for ( var i = 0; i < blocks.Count; i++ )
			True( File.ReadAllText( files[i] ) == blocks[i], $"README block {i + 1} differs from {Path.GetFileName( files[i] )}: run with --sync-readme" );

		var root = Temp();
		try
		{
			// the components panel
			var wire = new Recorder()
				.Answer( "selection.get", """{"entities":[1]}""" ).Answer( "scene.isDirty", """{"dirty":false,"unsavedEdits":0,"readOnly":false}""" )
				.Answer( "scene.components", """{"entity":1,"components":[{"index":0,"type":"Spinner","ordinal":0,"enabled":true,"title":"Spinner","runs":"GPU","values":{"Speed":2,"Axis":[0,1,0]}}]}""" )
				.Answer( "scene.componentTypes", """{"types":[{"type":"Spinner","title":"Spinner","category":"Motion","runs":"GPU"}]}""" );
			var panel = Bind<ComponentsPanel>( wire );
			await panel.Start();
			await panel.Render( "components" );
			await panel.Event( "components", "c0.Speed", "change", 9 );
			Eq( wire.Last( "scene.setComponent" ), """{"plugin":"t","entity":1,"index":0,"field":"Speed","value":9}""", "the panel's number" );
			await panel.Event( "components", "add", "change", "Spinner" );
			Eq( wire.Last( "scene.addComponent" ), """{"plugin":"t","entity":1,"type":"Spinner"}""", "the panel's picker" );
			await panel.Event( "components", "c0.enabled", "change", false );
			Eq( wire.Last( "scene.setComponent" )["field"], "\"enabled\"", "the header's toggle" );

			// the source
			File.WriteAllText( Path.Combine( root, "a.txt" ), "hi" );
			Directory.CreateDirectory( Path.Combine( root, "c" ) );
			Directory.CreateDirectory( Path.Combine( root, "out" ) );
			var notes = Bind<NotesPlugin>();
			await notes.Start();
			var handle = (string)( await Call( notes, "source-notes", "open", $$"""{"kind":"notes","location":{{J( root )}},"options":{},"cache":{{J( Path.Combine( root, "c" ) )}}}""" ) )!["handle"]!;
			True( ( await Call( notes, "source-notes", "list", $$"""{"handle":{{J( handle )}},"path":""}""" ) )!["items"]!.AsArray().Select( i => (string)i!["id"]! ).SequenceEqual( ["a.txt"] ), "the source lists" );
			Eq( await Call( notes, "source-notes", "fetch", $$"""{"handle":{{J( handle )}},"ids":["a.txt"],"into":{{J( Path.Combine( root, "out" ) )}}}""" ),
				"""{"files":[{"id":"a.txt","path":"a.txt","format":"txt","role":"main"}]}""", "the source fetches" );

			// the importer
			var upper = Bind<UpperPlugin>();
			await upper.Start();
			Eq( await Call( upper, "import-upper", "import", $$"""{"importer":"upper","file":{{J( Path.Combine( root, "a.txt" ) )}},"format":"txt","into":{{J( Path.Combine( root, "out" ) )}},"item":{"name":"a"} }""" ),
				"""{"assets":[{"path":"a.txt","type":"text","main":true}],"warnings":[]}""", "the importer imports" );
			Eq( File.ReadAllText( Path.Combine( root, "out", "a.txt" ) ), "HI", "what the importer wrote" );
			Eq( ( await Call( upper, "import-upper", "probe", $$"""{"importer":"upper","file":{{J( Path.Combine( root, "a.txt" ) )}},"format":"txt"}""" ) )!["ok"], "true", "the importer probes" );

			// the complete plugin of the first section
			var counter = Bind<Counter>( new Recorder().Answer( "scene.entities", """{"entities":[{"id":1,"name":"A","components":[]}]}""" ) );
			await counter.Start();
			await counter.Event( "main", "inc", "click", null );
			True( ( await counter.Render( "main" ) ).ToJsonString().Contains( "count: 1" ), "the counter counts" );
			Eq( await counter.Call( "counter", "add", JsonNode.Parse( """{"by":2}""" ) ), """{"count":3}""", "its service" );
		}
		finally { Directory.Delete( root, true ); }
	}
}
