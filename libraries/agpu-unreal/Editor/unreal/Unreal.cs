using System.Text.Json;
using System.Text.Json.Nodes;

/// <summary>
/// Unreal Engine assets as an asset source (contract: editor-rs/CONTRACT.md, "Asset sources and importers (v0.1)").
///
/// `source-unreal`: an UNCOOKED Unreal project, a content folder, or a .zip of one, browsed in place (Project.cs).
/// `import-unreal`: what can really be taken out of such packages (Convert.cs); everything else answers with the
/// reason. What works and what does not is written down, with numbers, in the library's README.
/// </summary>
public class Unreal : Plugin
{
	readonly Dictionary<string, (Project project, string cache)> _handles = new();
	readonly Jobs _jobs = new();

	/// <summary>The class of a package's asset -> the asset browser's type and the format an importer is picked by.</summary>
	public static (string type, string format) Kind( string cls ) => cls switch
	{
		"SkeletalMesh" => ("model", "unreal.skeletalmesh"),
		"StaticMesh" => ("model", "unreal.staticmesh"),
		"Texture2D" => ("texture", "unreal.texture"),
		"MaterialInstanceConstant" => ("material", "unreal.material"),
		"AnimSequence" => ("other", "unreal.animation"),
		"World" => ("scene", "unreal.umap"),
		"Blueprint" => ("model", "unreal.blueprint"),
		"SoundWave" or "SoundCue" => ("sound", "unreal.uasset"),
		"Material" or "MaterialFunction" => ("shader", "unreal.uasset"),
		_ => ("other", "unreal.uasset"),
	};

	// The licence must be shown, not hidden. A project does not say what licence its content came under, so the source
	// says "unknown: check your marketplace licence"; and what is recognisably Epic's own (the Mannequin, starter and
	// engine content) is marked per item as usable in Unreal Engine only.
	static readonly JsonObject PackLicense = new()
	{
		["id"] = "unknown",
		["name"] = "Unknown: an Unreal project carries no licence. Content from the Unreal Marketplace / Fab is under that listing's licence: check it before using the assets outside Unreal Engine, and set `license` on the mount.",
		["url"] = "https://www.fab.com/eula",
		["redistributable"] = false,
	};
	static readonly string[] EpicMarkers = ["/EpicContent/", "/Mannequin/", "/Mannequins/", "/Mannequin_UE4/", "/StarterContent/", "/Engine/", "/ThirdPerson/", "/FirstPerson/", "/LevelPrototyping/"];

	static JsonObject? ItemLicense( string path ) => EpicMarkers.Any( m => ("/" + path).Contains( m, StringComparison.OrdinalIgnoreCase ) )
		? new JsonObject
		{
			["id"] = "unreal-engine-eula",
			["name"] = "Epic Games content (Mannequin, starter or engine content): licensed for use in Unreal Engine only. Do not ship it in a game made with another engine.",
			["url"] = "https://www.unrealengine.com/eula",
			["redistributable"] = false,
		}
		: null;

	public override Task Start()
	{
		Service( "source-unreal", "open", p => _jobs.Run( job => Open( p, job ) ) );
		Service( "source-unreal", "list", p => Guard( () => List( p ) ) );
		Service( "source-unreal", "describe", p => Guard( () => Describe( p ) ) );
		Service( "source-unreal", "thumbnail", p => Guard( () => Thumbnail( p ) ) );
		Service( "source-unreal", "fetch", p => _jobs.Run( job => Fetch( p, job ) ) );
		Service( "source-unreal", "close", p => Guard( () => { if ( _handles.Remove( Text( p, "handle" ), out var h ) ) h.project.Dispose(); return new JsonObject(); } ) );
		Service( "source-unreal", "poll", p => Guard( () => _jobs.Poll( Text( p, "job" ) ) ) );
		Service( "source-unreal", "cancel", p => Guard( () => _jobs.Cancel( Text( p, "job" ) ) ) );

		var importer = new Convert( this );
		Service( "import-unreal", "probe", p => Guard( () => importer.Probe( p ) ) );
		Service( "import-unreal", "import", p => _jobs.RunAsync( job => importer.Import( p, job ) ) );
		Service( "import-unreal", "poll", p => Guard( () => _jobs.Poll( Text( p, "job" ) ) ) );
		Service( "import-unreal", "cancel", p => Guard( () => _jobs.Cancel( Text( p, "job" ) ) ) );
		return Task.CompletedTask;
	}

	public Task<JsonNode?> CallEditor( string service, string method, object parameters ) => Editor.Call( service, method, parameters );

	// ---- helpers -----------------------------------------------------------------------------------------------------

	public static string Text( JsonNode? p, string name, string fallback = "" ) => p?[name] is JsonValue v && v.TryGetValue<string>( out var s ) ? s : fallback;

	public static object? Guard( Func<object?> call )
	{
		try { return call(); }
		catch ( BusException ) { throw; }
		catch ( FileNotFoundException error ) { throw new BusException( "unavailable", error.Message ); }
		catch ( DirectoryNotFoundException error ) { throw new BusException( "unavailable", error.Message ); }
		catch ( InvalidDataException error ) { throw new BusException( "unavailable", "not a readable archive: " + error.Message ); }
	}

	(Project project, string cache) Source( JsonNode? p ) =>
		_handles.TryGetValue( Text( p, "handle" ), out var found ) ? found : throw new BusException( "not-found", "unknown handle (the source must be opened again)" );

	PackageInfo Item( Project project, JsonNode? p, string name = "id" ) =>
		project.Find( Text( p, name ) ) ?? throw new BusException( "not-found", $"no item '{Text( p, name )}' in this source" );

	static JsonObject ItemJson( Project project, PackageInfo package )
	{
		var (type, format) = Kind( package.Class );
		var slash = package.Path.LastIndexOf( '/' );
		var item = new JsonObject
		{
			["id"] = package.Path,
			["name"] = System.IO.Path.GetFileNameWithoutExtension( package.Path ),
			["path"] = slash < 0 ? "" : package.Path[..slash],
			["type"] = type,
			["format"] = format,
			["size"] = package.Size,
			["revision"] = package.Stamp,
		};
		if ( !package.Thumbnail ) item["thumbnail"] = false;
		if ( ItemLicense( package.Path ) is { } license ) item["license"] = license;
		return item;
	}

	/// <summary>The source paths of the textures a material instance's scene material uses (falls back to all it names).</summary>
	static List<string> TexturesOf( Project project, PackageInfo instance )
	{
		var named = project.References( instance ).Concat( ParentMaterials( project, instance ).SelectMany( m => project.References( project.Find( m )! ) ) )
			.Where( p => project.Find( p )?.Class == "Texture2D" ).Distinct().ToList();
		try
		{
			var package = project.Load( instance.Path, project.Read( instance.Path ) );
			var parents = ParentMaterials( project, instance ).Select( m => project.Load( m, project.Read( m ) ) ).ToList();
			var used = Convert.TexturesUsed( package, System.IO.Path.GetFileNameWithoutExtension( instance.Path ), parents );
			return named.Where( p => used.Contains( System.IO.Path.GetFileNameWithoutExtension( p ), StringComparer.OrdinalIgnoreCase ) ).ToList();
		}
		catch { return named; }
	}

	/// <summary>The Material at the top of an instance's parent chain (through parent instances), as source paths.</summary>
	static List<string> ParentMaterials( Project project, PackageInfo package )
	{
		var found = new List<string>();
		var seen = new HashSet<string>( StringComparer.OrdinalIgnoreCase ) { package.Path };
		var queue = new Queue<PackageInfo>( [package] );
		while ( queue.Count > 0 )
			foreach ( var path in project.References( queue.Dequeue() ) )
			{
				var other = project.Find( path );
				if ( other == null || !seen.Add( path ) ) continue;
				if ( other.Class == "Material" ) found.Add( path );
				else if ( other.Class == "MaterialInstanceConstant" ) queue.Enqueue( other );
			}
		return found;
	}

	/// <summary>What an import of this item needs: a mesh's material instances and their textures, each once.</summary>
	static List<string> Needs( Project project, PackageInfo package )
	{
		var result = new List<string>();
		var seen = new HashSet<string>( StringComparer.OrdinalIgnoreCase ) { package.Path };
		var queue = new Queue<PackageInfo>( [package] );
		while ( queue.Count > 0 )
		{
			var current = queue.Dequeue();
			var from = current.Class;
			foreach ( var path in project.References( current ) )
			{
				var other = project.Find( path )!;
				var wanted = (from == "Blueprint" && other.Class is "SkeletalMesh" or "StaticMesh")
					|| (from is "SkeletalMesh" or "StaticMesh" && other.Class == "MaterialInstanceConstant")
					|| (from == "MaterialInstanceConstant" && other.Class == "MaterialInstanceConstant");
				if ( wanted && seen.Add( path ) ) { result.Add( path ); queue.Enqueue( other ); }
			}
			// an instance needs exactly the textures its scene material uses: its own overrides or the parent's defaults
			if ( from == "MaterialInstanceConstant" )
			{
				foreach ( var path in TexturesOf( project, current ) )
					if ( seen.Add( path ) ) result.Add( path );
			}
		}
		return result;
	}

	// ---- the source --------------------------------------------------------------------------------------------------

	object? Open( JsonNode? p, Job job )
	{
		var location = Text( p, "location" );
		var cache = Text( p, "cache" );
		if ( location.Length == 0 ) throw new BusException( "bad-params", "location: a project folder, a content folder, a .uproject or a .zip of a project is needed" );
		if ( cache.Length == 0 ) throw new BusException( "bad-params", "cache: a folder to keep the index in is needed" );
		Project project;
		try
		{
			project = new Project( location, Text( p?["options"], "engine" ) );
			project.MountCooked( Text( p?["options"], "aes" ), Text( p?["options"], "oodle" ) );       // cooked containers: untested
		}
		catch ( FileNotFoundException error ) { throw new BusException( "unavailable", error.Message ); }
		catch ( InvalidDataException error ) { throw new BusException( "unavailable", $"not a readable zip: {error.Message}" ); }
		project.BuildIndex( cache, ( done, total ) => job.Progress( done, total, "reading package headers" ), job.Token );
		if ( project.Index.Packages.Count == 0 ) { project.Dispose(); throw new BusException( "unavailable", "no .uasset files there, and no cooked .pak / .utoc container that could be mounted (a wrong AES key? set the option `aes`)" ); }
		var handle = Guid.NewGuid().ToString( "N" );
		_handles[handle] = (project, cache);
		var byType = new SortedDictionary<string, int>();
		foreach ( var package in project.Index.Packages ) { var type = Kind( package.Class ).type; byType[type] = byType.GetValueOrDefault( type ) + 1; }
		var cooked = project.Index.Packages.Count( x => x.Cooked );
		var title = System.IO.Path.GetFileNameWithoutExtension( location.TrimEnd( '/' ) );
		return new JsonObject
		{
			["handle"] = handle,
			["title"] = title + (cooked > 0 ? $" ({cooked} cooked packages: geometry and textures of cooked packages are not converted yet)" : ""),
			["revision"] = project.Index.Revision,
			["license"] = PackLicense.DeepClone(),
			["counts"] = new JsonObject { ["items"] = project.Index.Packages.Count, ["byType"] = JsonSerializer.SerializeToNode( byType ) },
		};
	}

	object? List( JsonNode? p )
	{
		var project = Source( p ).project;
		var at = Text( p, "path" ).Trim( '/' );
		var words = Text( p, "query" ).ToLowerInvariant().Split( ' ', StringSplitOptions.RemoveEmptyEntries );
		var types = p?["types"] is JsonArray array && array.Count > 0 ? array.Select( t => t!.GetValue<string>() ).ToHashSet() : null;
		var start = int.TryParse( Text( p, "cursor", "0" ), out var c ) ? c : 0;
		var limit = p?["limit"] is JsonValue lv && lv.TryGetValue<int>( out var l ) && l > 0 ? l : 200;
		var prefix = at.Length > 0 ? at + "/" : "";
		var found = new List<PackageInfo>();
		var folders = new SortedDictionary<string, int>( StringComparer.OrdinalIgnoreCase );
		var known = at.Length == 0;
		foreach ( var package in project.Index.Packages )        // sorted by path when the index was made
		{
			if ( !package.Path.StartsWith( prefix, StringComparison.OrdinalIgnoreCase ) ) continue;
			known = true;
			var rest = package.Path[prefix.Length..];
			var slash = rest.IndexOf( '/' );
			var typed = types == null || types.Contains( Kind( package.Class ).type );
			if ( words.Length > 0 )
			{
				var name = System.IO.Path.GetFileNameWithoutExtension( package.Path ).ToLowerInvariant();
				if ( typed && words.All( name.Contains ) ) found.Add( package );
			}
			else if ( slash >= 0 )
			{
				var folder = prefix + rest[..slash];
				folders[folder] = folders.GetValueOrDefault( folder ) + (rest.IndexOf( '/', slash + 1 ) < 0 ? 1 : 0);
			}
			else if ( typed ) found.Add( package );
		}
		if ( !known ) throw new BusException( "not-found", $"no folder '{at}' in this source" );
		var result = new JsonObject
		{
			["items"] = new JsonArray( found.Skip( start ).Take( limit ).Select( x => (JsonNode)ItemJson( project, x ) ).ToArray() ),
			["folders"] = new JsonArray( (start == 0 ? folders : []).Select( f => (JsonNode)new JsonObject { ["path"] = f.Key, ["name"] = f.Key[(f.Key.LastIndexOf( '/' ) + 1)..], ["count"] = f.Value } ).ToArray() ),
		};
		if ( found.Count > start + limit ) result["next"] = (start + limit).ToString();
		return result;
	}

	object? Describe( JsonNode? p )
	{
		var project = Source( p ).project;
		var package = Item( project, p );
		var item = ItemJson( project, package );
		item["dependsOn"] = new JsonArray( Needs( project, package ).Select( x => (JsonNode)x ).ToArray() );
		item["files"] = new JsonArray( new JsonObject { ["name"] = System.IO.Path.GetFileName( package.Path ), ["format"] = Kind( package.Class ).format, ["size"] = package.Size } );
		var metadata = new JsonObject
		{
			["class"] = package.Class.Length > 0 ? package.Class : "?",
			["package"] = package.Path,
			["engine"] = project.Game.ToString().Replace( "GAME_UE", "" ).Replace( '_', '.' ),
			["state"] = package.Cooked ? "cooked" : "uncooked (editor asset)",
			["importable"] = Convert.Reachable( package.Class, package.Cooked ),
		};
		if ( package.Error != null ) metadata["error"] = package.Error;
		var uses = project.References( package ).Select( x => System.IO.Path.GetFileNameWithoutExtension( x ) ).ToList();
		if ( uses.Count > 0 ) metadata["references"] = string.Join( ", ", uses.Take( 10 ) ) + (uses.Count > 10 ? $" (+{uses.Count - 10})" : "");
		item["metadata"] = metadata;
		return item;
	}

	object? Thumbnail( JsonNode? p )
	{
		var project = Source( p ).project;
		var package = Item( project, p );
		var into = Text( p, "into" );
		if ( into.Length == 0 || !package.Thumbnail ) return new JsonObject { ["path"] = null };
		var stem = System.IO.Path.Combine( into, Convert.Hash( package.Path + package.Stamp ) );
		foreach ( var extension in new[] { ".png", ".jpg" } )
			if ( File.Exists( stem + extension ) ) return new JsonObject { ["path"] = stem + extension };
		var data = project.Read( package.Path );
		int header;
		try { header = project.Load( package.Path, data ).Summary.TotalHeaderSize; } catch { header = data.Length; }
		if ( global::Project.ThumbnailOf( data, header ) is not { } picture ) return new JsonObject { ["path"] = null };
		System.IO.Directory.CreateDirectory( into );
		var target = stem + "." + picture.extension;
		File.WriteAllBytes( target + ".tmp", picture.data );
		File.Move( target + ".tmp", target, true );
		return new JsonObject { ["path"] = target };
	}

	object? Fetch( JsonNode? p, Job job )
	{
		var project = Source( p ).project;
		var into = Text( p, "into" );
		if ( p?["ids"] is not JsonArray ids || into.Length == 0 ) throw new BusException( "bad-params", "fetch needs ids (a list) and into (a folder)" );
		var packages = ids.Select( id => project.Find( id?.GetValue<string>() ?? "" ) ?? throw new BusException( "not-found", $"no item '{id}' in this source" ) ).ToList();
		var files = new JsonArray();
		var done = 0;
		foreach ( var package in packages )
		{
			job.Token.ThrowIfCancellationRequested();
			job.Progress( done++, packages.Count, System.IO.Path.GetFileName( package.Path ) );
			var target = System.IO.Path.Combine( into, package.Path );
			System.IO.Directory.CreateDirectory( System.IO.Path.GetDirectoryName( target )! );
			File.WriteAllBytes( job.Wrote( target ), project.Read( package.Path ) );
			// what the importer cannot see in a lone file: the engine version, and where the package sat
			File.WriteAllText( job.Wrote( target + ".agpu.json" ), new JsonObject { ["game"] = project.Game.ToString(), ["class"] = package.Class, ["package"] = package.Path }.ToJsonString() );
			files.Add( new JsonObject { ["id"] = package.Path, ["path"] = package.Path, ["format"] = Kind( package.Class ).format, ["role"] = "main" } );
			files.Add( new JsonObject { ["id"] = package.Path, ["path"] = package.Path + ".agpu.json", ["format"] = "unreal.info", ["role"] = "sidecar" } );
			// an animation needs its skeleton's bones, a skeletal mesh its skeleton's reference pose; a Skeleton has no engine form of its own
			// a material instance's parent material: its parameter defaults (a material graph is no item to import)
			if ( package.Class == "MaterialInstanceConstant" )
				foreach ( var path in ParentMaterials( project, package ) )
				{
					var parent = System.IO.Path.Combine( into, path );
					System.IO.Directory.CreateDirectory( System.IO.Path.GetDirectoryName( parent )! );
					File.WriteAllBytes( job.Wrote( parent ), project.Read( path ) );
					files.Add( new JsonObject { ["id"] = package.Path, ["path"] = path, ["format"] = "unreal.material-graph", ["role"] = "sidecar" } );
				}
			if ( package.Class is "AnimSequence" or "SkeletalMesh" )
				foreach ( var path in project.References( package ).Where( x => project.Find( x )?.Class == "Skeleton" ).Take( 1 ) )
				{
					var skeleton = System.IO.Path.Combine( into, path );
					System.IO.Directory.CreateDirectory( System.IO.Path.GetDirectoryName( skeleton )! );
					File.WriteAllBytes( job.Wrote( skeleton ), project.Read( path ) );
					files.Add( new JsonObject { ["id"] = package.Path, ["path"] = path, ["format"] = "unreal.skeleton", ["role"] = "sidecar" } );
				}
		}
		return new JsonObject { ["files"] = files };
	}
}

/// <summary>One piece of long work (the contract's {pending, job} / poll / cancel).</summary>
public sealed class Job
{
	public readonly CancellationTokenSource Cancel = new();
	public CancellationToken Token => Cancel.Token;
	public volatile JsonObject? State;
	public readonly List<string> Files = [];
	public Task<object?> Work = Task.FromResult<object?>( null );
	public void Progress( int done, int total, string? message = null ) => State = new JsonObject { ["done"] = done, ["total"] = total, ["message"] = message };
	public string Wrote( string path ) { lock ( Files ) Files.Add( path ); return path; }
}

public sealed class Jobs
{
	readonly Dictionary<string, Job> _jobs = new();
	int _next;

	/// <summary>Quick work answers in place; work that takes longer than 1.5 s answers {pending, job}.</summary>
	public Task<object?> Run( Func<Job, object?> work ) => RunAsync( job => Task.Run( () => work( job ) ) );

	public async Task<object?> RunAsync( Func<Job, Task<object?>> work )
	{
		var job = new Job();
		job.Work = Guarded( job, work );
		if ( await Task.WhenAny( job.Work, Task.Delay( 1500 ) ) == job.Work ) return await job.Work;
		var id = $"job-{++_next}";
		lock ( _jobs ) _jobs[id] = job;
		return new JsonObject { ["pending"] = true, ["job"] = id };
	}

	static async Task<object?> Guarded( Job job, Func<Job, Task<object?>> work )
	{
		try { return await work( job ); }
		catch ( OperationCanceledException )
		{
			lock ( job.Files ) foreach ( var file in job.Files ) try { File.Delete( file ); } catch { /* best effort */ }
			throw new BusException( "cancelled", "the job was cancelled" );
		}
		catch ( BusException ) { throw; }
		catch ( FileNotFoundException error ) { throw new BusException( "unavailable", error.Message ); }
		catch ( Exception error ) { throw new BusException( "plugin-error", $"{error.GetType().Name}: {error.Message.Split( '\n' )[0]}" ); }
	}

	public object? Poll( string id )
	{
		Job? job;
		lock ( _jobs ) _jobs.TryGetValue( id, out job );
		if ( job == null ) throw new BusException( "not-found", $"unknown job '{id}'" );
		if ( !job.Work.IsCompleted )
		{
			var answer = new JsonObject { ["done"] = false };
			if ( job.State is { } state ) answer["progress"] = state.DeepClone();
			return answer;
		}
		lock ( _jobs ) _jobs.Remove( id );
		if ( job.Work.IsFaulted ) throw job.Work.Exception!.InnerException!;
		return new JsonObject { ["done"] = true, ["result"] = JsonSerializer.SerializeToNode( job.Work.Result ) };
	}

	public object? Cancel( string id )
	{
		Job? job;
		lock ( _jobs ) _jobs.TryGetValue( id, out job );
		if ( job == null ) throw new BusException( "not-found", $"unknown job '{id}'" );
		job.Cancel.Cancel();
		return new JsonObject();
	}
}
