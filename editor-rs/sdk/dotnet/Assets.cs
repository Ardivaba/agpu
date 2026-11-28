// Asset sources and importers (CONTRACT.md, "Asset sources and importers (v0.1)"): write only your logic.
//
//     public class Notes : Source
//     {
//         public override string Kind => "notes";
//         public override IEnumerable<Item> Items( Session session ) =>
//             Directory.GetFiles( session.Location, "*.txt" ).Select( f => new Item( Path.GetFileName( f ) ) );
//         public override Fetched FetchItem( Session session, Item item, string into, Job job )
//         {
//             var target = Path.Combine( into, item.Id );
//             File.Copy( Path.Combine( session.Location, item.Id ), target );
//             return target;
//         }
//     }
//
// and `Source( new Notes() )` in the plugin's Start. The SDK does the rest of the contract: handles (`not-found` for
// one it does not know), `list` with folders derived from the items' paths, the query, the `types` filter and paging,
// `describe`, the shape of `fetch`'s answer, the licence object, params checks (`bad-params`), a missing location
// (`unavailable`), and long work: every call runs as a job on a task of its own that answers in place when it is
// quick and `{pending, job}` when it is not, with `poll` and `cancel`. This file is a port of sdk/python/agpu/assets.py.

using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using IOFile = System.IO.File;
using IOPath = System.IO.Path;

namespace Agpu.Editor;

/// <summary>
/// A licence. <see cref="Id"/>: an SPDX id where one exists (<c>CC0-1.0</c>, <c>CC-BY-4.0</c>), else a name of your
/// own. <see cref="Redistributable"/> false: the files may ship inside a built game but must not be passed on as
/// assets. <see cref="Attribution"/>: the line a credits list must show.
/// </summary>
public sealed record License( string Id, bool Redistributable = true, string? Name = null, string? Url = null, string? Text = null, string? Attribution = null )
{
	public static readonly License CC0 = new( "CC0-1.0", true, "Creative Commons Zero 1.0", "https://creativecommons.org/publicdomain/zero/1.0/" );

	public JsonObject ToJson()
	{
		var o = new JsonObject { ["id"] = Id };
		if ( Name != null ) o["name"] = Name;
		if ( Url != null ) o["url"] = Url;
		if ( Text != null ) o["text"] = Text;
		o["redistributable"] = Redistributable;
		if ( Attribution != null ) o["attribution"] = Attribution;
		return o;
	}
}

/// <summary>A folder of a source's own tree, as <c>list</c> answers it. <see cref="Name"/> defaults to the path's last part.</summary>
public sealed record Folder( string Path, string? Name = null, int? Count = null )
{
	public JsonObject ToJson()
	{
		var o = new JsonObject { ["path"] = Path, ["name"] = Name ?? Path[( Path.LastIndexOf( '/' ) + 1 )..] };
		if ( Count is { } c ) o["count"] = c;
		return o;
	}
}

/// <summary>One file of an item's description (<c>describe</c>'s <c>files</c>).</summary>
public sealed record ItemFile( string Name, string Format, long? Size = null );

/// <summary>
/// One item of a source. Only the id is required (stable: a path inside the pack, a GUID; never a counter). Left out:
/// <c>format</c> = the id's extension, <c>type</c> = the usual one for that format, <c>name</c> = the id's last part
/// without its extension, <c>path</c> (the folder it is listed in) = the id's folder. <c>thumbnail: false</c>: do not
/// ask for one.
/// </summary>
public sealed record Item
{
	public string Id { get; init; }
	public string Name { get; init; }
	public string Path { get; init; }
	public string Type { get; init; }
	public string Format { get; init; }
	public long? Size { get; init; }
	public IReadOnlyList<string>? DependsOn { get; init; }
	public string? Revision { get; init; }
	public License? License { get; init; }
	public bool? Thumbnail { get; init; }
	/// <summary>For <c>describe</c>: free rows shown to the user.</summary>
	public JsonObject? Metadata { get; init; }
	/// <summary>For <c>describe</c>: the item's raw files.</summary>
	public IReadOnlyList<ItemFile>? Files { get; init; }
	/// <summary>Any other members to send with the item.</summary>
	public JsonObject? More { get; init; }

	public Item( string id, string? name = null, string? type = null, string? format = null, string? path = null, long? size = null,
		IEnumerable<string>? dependsOn = null, string? revision = null, License? license = null, bool? thumbnail = null )
	{
		Id = id;
		var slashed = id.Replace( '\\', '/' );
		var last = slashed[( slashed.LastIndexOf( '/' ) + 1 )..];
		Format = string.IsNullOrEmpty( format ) ? Assets.FormatOf( last ) : format;
		Name = name ?? ( last.Trim( '.' ).Contains( '.' ) ? last[..last.LastIndexOf( '.' )] : last );
		Path = path ?? ( slashed.Contains( '/' ) ? slashed[..slashed.LastIndexOf( '/' )] : "" );
		Type = string.IsNullOrEmpty( type ) ? Assets.TypeOf( Format ) : type;
		Size = size;
		DependsOn = dependsOn?.ToList();
		Revision = revision;
		License = license;
		Thumbnail = thumbnail;
	}

	public JsonObject ToJson()
	{
		var o = new JsonObject { ["id"] = Id, ["name"] = Name, ["path"] = Path, ["type"] = Type, ["format"] = Format };
		if ( Size is { } s ) o["size"] = s;
		if ( DependsOn != null ) o["dependsOn"] = Wire.Strings( DependsOn );
		if ( Revision != null ) o["revision"] = Revision;
		if ( License != null ) o["license"] = License.ToJson();
		if ( Thumbnail is { } t ) o["thumbnail"] = t;
		if ( Metadata != null ) o["metadata"] = Metadata.DeepClone();
		if ( Files != null )
		{
			var a = new JsonArray();
			foreach ( var f in Files )
			{
				var one = new JsonObject { ["name"] = f.Name, ["format"] = f.Format };
				if ( f.Size is { } fs ) one["size"] = fs;
				a.Add( one );
			}
			o["files"] = a;
		}
		if ( More != null ) foreach ( var (k, v) in More ) o[k] = v?.DeepClone();
		return o;
	}
}

/// <summary>A raw file a source wrote for an item. <see cref="Format"/> defaults to the extension, <see cref="Role"/>
/// to <c>main</c> for an item's first file and <c>sidecar</c> for its others, <see cref="Id"/> to the item's.
/// A path (a string) converts by itself.</summary>
public sealed record SourceFile( string Path, string? Format = null, string? Role = null, string? Id = null )
{
	public static implicit operator SourceFile( string path ) => new( path );
}

/// <summary>What <c>FetchItem</c> returns: one path, or several files (the first is the main file, the others sidecars).</summary>
public sealed class Fetched : List<SourceFile>
{
	public Fetched() { }
	public Fetched( IEnumerable<SourceFile> files ) : base( files ) { }
	public static implicit operator Fetched( string path ) => new() { path };
	public static implicit operator Fetched( SourceFile file ) => new() { file };
	public static implicit operator Fetched( string[] paths ) => new( paths.Select( p => new SourceFile( p ) ) );
	public static implicit operator Fetched( SourceFile[] files ) => new( files );
	public static implicit operator Fetched( List<string> paths ) => new( paths.Select( p => new SourceFile( p ) ) );
}

// ---- long work: {pending, job}, poll, cancel ----

/// <summary>
/// What long work is given: report with <see cref="Progress"/>, look at <see cref="Cancelled"/> (or let
/// <see cref="Check"/> / <see cref="Progress"/> throw, or pass <see cref="Token"/> on) between steps, and name the
/// files it writes with <see cref="Wrote"/> so that a cancel removes them.
/// </summary>
public class Job
{
	readonly CancellationTokenSource _stop = new();
	internal Task? Work;
	internal object? Result;
	internal (string code, string message)? Error;
	internal volatile JsonObject? State;
	internal readonly List<string> Files = new();

	public string Id { get; } = Guid.NewGuid().ToString( "N" )[..12];

	/// <summary>Cancelled when the job is: pass it to anything that takes one.</summary>
	public CancellationToken Token => _stop.Token;

	public bool Cancelled => _stop.IsCancellationRequested;

	/// <summary>Reports where the work is; throws once the job was cancelled.</summary>
	public void Progress( double done, double total, string? message = null )
	{
		Report( done, total, message );
		Check();
	}

	internal void Report( double done, double total, string? message )
	{
		var state = new JsonObject { ["done"] = done, ["total"] = total };
		if ( !string.IsNullOrEmpty( message ) ) state["message"] = message;
		State = state;
	}

	/// <summary>Throws <see cref="OperationCanceledException"/> once the job was cancelled (answered as the error <c>cancelled</c>).</summary>
	public void Check() => _stop.Token.ThrowIfCancellationRequested();

	/// <summary>Names a file this job wrote: it is removed if the job is cancelled. Returns the path.</summary>
	public string Wrote( string path )
	{
		lock ( Files ) Files.Add( path );
		return path;
	}

	internal void Stop() => _stop.Cancel();
}

/// <summary>
/// Runs work on a task of its own (so a long import never blocks <c>probe</c> or <c>poll</c> of the same plugin).
/// <see cref="Run"/> answers the work's result when it finishes within <see cref="Quick"/>, else <c>{pending, job}</c>.
/// Usable by itself for a service of your own with long work: expose <see cref="Poll"/> and <see cref="Cancel"/> as its
/// <c>poll</c> and <c>cancel</c> methods.
/// </summary>
public sealed class Jobs
{
	readonly Dictionary<string, Job> _jobs = new();

	/// <summary>A call that takes longer answers <c>{pending, job}</c>. 1.5 s: well under the bus timeout (10 s).</summary>
	public TimeSpan Quick { get; set; } = TimeSpan.FromSeconds( 1.5 );

	public async Task<object?> Run( Func<Job, object?> work, Job? job = null, string missing = "not-found", TimeSpan? quick = null )
	{
		var mine = job ?? new Job();
		mine.Work = Task.Run( () =>
		{
			try
			{
				var result = work( mine );
				mine.Check();
				mine.Result = result;
			}
			catch ( Exception error )           // the caller gets the message as it is
			{
				var failure = Failure( error, missing );
				if ( failure.code == "cancelled" )
				{
					string[] files;
					lock ( mine.Files ) files = mine.Files.ToArray();
					foreach ( var path in files )   // remove what was half written
						try { IOFile.Delete( path ); } catch ( Exception ) { }
				}
				else if ( failure.code == "plugin-error" ) Console.Error.WriteLine( error );
				mine.Error = failure;
			}
		} );
		using ( var timer = new CancellationTokenSource() )
		{
			var first = await Task.WhenAny( mine.Work, Task.Delay( quick ?? Quick, timer.Token ) );
			timer.Cancel();
			if ( first == mine.Work ) return Finish( mine );
		}
		lock ( _jobs ) _jobs[mine.Id] = mine;
		return new JsonObject { ["pending"] = true, ["job"] = mine.Id };
	}

	static object? Finish( Job job ) => job.Error is { } e ? throw new BusException( e.code, e.message ) : job.Result;

	Job Find( JsonNode? @params )
	{
		var id = Wire.StrOrNull( @params is JsonObject o ? o["job"] : @params );
		lock ( _jobs )
			if ( id != null && _jobs.TryGetValue( id, out var job ) ) return job;
		throw new BusException( "not-found", $"unknown job '{id}'" );
	}

	/// <summary>The contract's <c>poll</c>: <c>{done: false, progress?}</c>, or <c>{done: true, result}</c> (the job is then forgotten), or the job's error.</summary>
	public JsonObject Poll( JsonNode? @params )
	{
		var job = Find( @params );
		if ( job.Work is not { IsCompleted: true } )
		{
			var answer = new JsonObject { ["done"] = false };
			if ( job.State is { } progress ) answer["progress"] = progress.DeepClone();
			return answer;
		}
		lock ( _jobs ) _jobs.Remove( job.Id );
		var result = Finish( job );
		var node = result switch
		{
			null => null,
			JsonNode n => n.Parent == null ? n : n.DeepClone(),
			_ => JsonSerializer.SerializeToNode( result, result.GetType(), s_web ),
		};
		return new JsonObject { ["done"] = true, ["result"] = node };
	}
	static readonly JsonSerializerOptions s_web = new( JsonSerializerDefaults.Web ) { IncludeFields = true };

	/// <summary>The contract's <c>cancel</c>: the job stops at its next <c>Check</c>, removes what it wrote, and its next poll answers <c>cancelled</c>.</summary>
	public JsonObject Cancel( JsonNode? @params )
	{
		Find( @params ).Stop();
		return new JsonObject();
	}

	internal static (string code, string message) Failure( Exception error, string missing = "not-found" )
	{
		if ( error is AggregateException { InnerException: { } inner } ) error = inner;
		return error switch
		{
			BusException b => (b.Code, b.Message),
			OperationCanceledException => ("cancelled", "the job was cancelled"),
			FileNotFoundException or DirectoryNotFoundException => (missing, error.Message),
			_ => ("plugin-error", string.IsNullOrEmpty( error.Message ) ? error.GetType().Name : $"{error.GetType().Name}: {error.Message}"),
		};
	}
}

// ---- sources ----

/// <summary>One opened location: what <c>open</c> was given, what it answers, and anything your source keeps for it
/// (<see cref="State"/>: an index, an archive, a client).</summary>
public sealed class Session
{
	internal Session( string handle, string kind, string location, JsonObject options, string cache )
	{
		Handle = handle; Kind = kind; Location = location; Options = options; Cache = cache;
	}

	public string Handle { get; }
	public string Kind { get; }
	/// <summary>As the registry resolved it: an absolute path or a URL.</summary>
	public string Location { get; }
	/// <summary>The mount's options (empty when none).</summary>
	public JsonObject Options { get; }
	/// <summary>A folder that belongs to this mount on this machine and survives sessions.</summary>
	public string Cache { get; }

	/// <summary>Default: the location's last part.</summary>
	public string? Title { get; set; }
	/// <summary>Changes when the source's content may have changed.</summary>
	public string? Revision { get; set; }
	public License? License { get; set; }
	/// <summary><c>{items: n, byType?: {model: 3}}</c>; filled in by the SDK when the items were listed during <c>Open</c>.</summary>
	public JsonObject? Counts { get; set; }
	/// <summary>Set while <c>Open</c> runs: progress for a long open.</summary>
	public Job? Job { get; internal set; }
	/// <summary>Whatever the source keeps for this session.</summary>
	public object? State { get; set; }

	internal List<Item>? All;
	internal Dictionary<string, Item> Index = new();
	internal readonly object Lock = new();

	/// <summary>An option of the mount, or the default: <c>session.Option( "recursive", true )</c>.</summary>
	public T Option<T>( string name, T fallback )
	{
		if ( Options[name] is not { } value ) return fallback;
		try { return value.Deserialize<T>() ?? fallback; }
		catch ( JsonException ) { return fallback; }
	}

	/// <summary>A path inside this mount's cache folder; its folders are made.</summary>
	public string CacheFile( params string[] parts )
	{
		var path = IOPath.Combine( [Cache, .. parts] );
		Directory.CreateDirectory( IOPath.GetDirectoryName( path )! );
		return path;
	}
}

/// <summary>
/// An asset source kind. Derive, say the <see cref="Kind"/>, and override what your source needs:
/// <list type="bullet">
/// <item><see cref="Open"/>: check the location, set <c>session.Title / Revision / License / Counts</c>, keep what you
/// need in <c>session.State</c>. Throw <c>BusException( "unavailable", ... )</c> when the location cannot be reached (a
/// <see cref="FileNotFoundException"/> becomes that by itself) and <c>BusException( "denied", ... )</c> when credentials are missing.</item>
/// <item><see cref="Items"/>: every item, for sources small enough to list whole; the SDK keeps the list for the session
/// and answers <c>list</c> and <c>describe</c> from it. A source with an index of its own overrides <see cref="List"/>
/// and <see cref="Item"/> instead and still gets the SDK's paging.</item>
/// <item><see cref="Describe"/>: the item in full (<c>DependsOn</c> complete, <c>Metadata</c>, <c>Files</c>); default: as listed.</item>
/// <item><see cref="Thumbnail"/>: write a PNG or JPEG under <c>into</c>, return its path; default: none.</item>
/// <item><see cref="FetchItem"/>: write the item's raw files under <c>into</c>; return a path, or several files (the
/// first is the main file, the others sidecars). A source that must see the whole batch at once overrides <see cref="Fetch"/>.</item>
/// <item><see cref="Close"/>.</item>
/// </list>
/// The hooks run on a task of their own, never on the plugin's thread: they may block.
/// </summary>
public abstract class Source
{
	/// <summary><c>[a-z0-9][a-z0-9-]*</c>, unique among running plugins.</summary>
	public abstract string Kind { get; }
	public virtual string Title => "";
	/// <summary>What a location is: <c>folder</c>, <c>file:.&lt;ext&gt;</c>, <c>url</c>.</summary>
	public virtual IReadOnlyList<string> Locations => ["folder"];
	/// <summary>The mount's options: <c>[{name, type, default, title}]</c>.</summary>
	public virtual JsonArray? Options => null;
	/// <summary>Default: <c>source-&lt;kind&gt;</c>. Several kinds may share one service.</summary>
	public virtual string? Service => null;
	/// <summary><c>{"location": "&lt;relative to the plugin folder&gt;"}</c> for <c>agpu-assets conformance</c>.</summary>
	public virtual JsonObject? Conformance => null;

	public virtual void Open( Session session )
	{
		if ( !Locations.Contains( "url" ) && !IOFile.Exists( session.Location ) && !Directory.Exists( session.Location ) )
			throw new BusException( "unavailable", $"{session.Location} does not exist" );
	}

	public virtual IEnumerable<Item> Items( Session session ) =>
		throw new NotSupportedException( $"{GetType().Name}: write Items( session ), or List( session, path, query, types ) and Item( session, id )" );

	/// <summary>
	/// (items, folders) for one folder of the source, unpaged, in a stable order. Without <paramref name="query"/>: the
	/// items directly in <paramref name="path"/> and its sub-folders; with it: every match at any depth under the path, no folders.
	/// </summary>
	public virtual (IReadOnlyList<Item> Items, IReadOnlyList<Folder> Folders) List( Session session, string path, string? query, IReadOnlyList<string>? types ) =>
		Assets.Browse( Everything( session ), path, query, types );

	/// <summary>The item with this id as <c>List</c> gives it; <c>not-found</c> otherwise.</summary>
	public virtual Item Item( Session session, string id )
	{
		Everything( session );
		lock ( session.Lock )
			return session.Index.TryGetValue( id, out var found ) ? found : throw new BusException( "not-found", $"no item '{id}' in this source" );
	}

	public virtual Item Describe( Session session, Item item ) => item;

	public virtual string? Thumbnail( Session session, Item item, int size, string into ) => null;

	public virtual Fetched Fetch( Session session, IReadOnlyList<Item> items, string into, Job job )
	{
		var files = new Fetched();
		for ( int done = 0; done < items.Count; done++ )
		{
			var one = items[done];
			job.Progress( done, items.Count, one.Name );
			var produced = FetchItem( session, one, into, job );
			for ( int position = 0; position < ( produced?.Count ?? 0 ); position++ )
			{
				var entry = produced![position];
				files.Add( entry with { Id = entry.Id ?? one.Id, Role = entry.Role ?? ( position == 0 ? "main" : "sidecar" ) } );
			}
		}
		return files;
	}

	public virtual Fetched FetchItem( Session session, Item item, string into, Job job ) =>
		throw new NotSupportedException( $"{GetType().Name}: write FetchItem( session, item, into, job )" );

	public virtual void Close( Session session ) { }

	// ---- what the SDK does with it ----

	internal List<Item> Everything( Session session )
	{
		lock ( session.Lock )
		{
			if ( session.All == null )
			{
				var found = Items( session ).ToList();
				found.Sort( ( a, b ) =>
				{
					var c = string.CompareOrdinal( a.Path, b.Path );
					if ( c == 0 ) c = string.CompareOrdinal( a.Name.ToLowerInvariant(), b.Name.ToLowerInvariant() );
					return c != 0 ? c : string.CompareOrdinal( a.Id, b.Id );
				} );
				var index = new Dictionary<string, Item>();
				foreach ( var i in found ) index[i.Id] = i;
				session.Index = index;
				session.All = found;
			}
			return session.All;
		}
	}

	/// <summary>This kind's entry of <c>assetSources</c> in plugin.json.</summary>
	public JsonObject Declaration()
	{
		var made = new JsonObject { ["kind"] = Kind, ["title"] = Title.Length > 0 ? Title : Kind, ["service"] = ServiceName, ["locations"] = Wire.Strings( Locations ) };
		if ( Options is { Count: > 0 } options ) made["options"] = options.DeepClone();
		if ( Conformance is { } conformance ) made["conformance"] = conformance.DeepClone();
		return made;
	}

	internal string ServiceName => Service ?? "source-" + Kind;
}

/// <summary>The helpers of sources and importers: the same in every A&amp;GPU SDK.</summary>
public static class Assets
{
	public static readonly IReadOnlyList<string> Types = ["model", "texture", "material", "sound", "scene", "shader", "component", "font", "text", "other"];
	public static readonly IReadOnlyList<string> SourceMethods = ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"];
	public static readonly IReadOnlyList<string> ImporterMethods = ["probe", "import", "poll", "cancel"];
	/// <summary>Items per <c>list</c> answer when the caller gives no limit.</summary>
	public const int PageSize = 200;

	static readonly Dictionary<string, string> s_typeOf = Table(
		("model", "glb gltf fbx obj dae blend ply stl 3ds usd usda usdc usdz abc"),
		("texture", "png jpg jpeg tga bmp gif psd hdr exr tif tiff webp dds ktx ktx2 svg"),
		("sound", "wav mp3 ogg flac aiff aif m4a opus"),
		("material", "mtl mat"),
		("scene", "prefab unity scene"),
		("shader", "glsl vert frag comp hlsl wgsl shader"),
		("component", "gs"),
		("font", "ttf otf woff woff2"),
		("text", "txt md json yaml yml xml csv") );

	static Dictionary<string, string> Table( params (string type, string formats)[] rows )
	{
		var table = new Dictionary<string, string>();
		foreach ( var (type, formats) in rows )
			foreach ( var format in formats.Split( ' ' ) ) table[format] = type;
		return table;
	}

	/// <summary>The format token of a file name: its extension in lower case without the dot (<c>bin</c> when it has none).</summary>
	public static string FormatOf( string name )
	{
		name = name.Replace( '\\', '/' );
		var last = name[( name.LastIndexOf( '/' ) + 1 )..];
		return last.Trim( '.' ).Contains( '.' ) ? last[( last.LastIndexOf( '.' ) + 1 )..].ToLowerInvariant() : "bin";
	}

	/// <summary>The asset type usual for a format or a file name (<c>png</c> -> <c>texture</c>), <c>other</c> when unknown.</summary>
	public static string TypeOf( string format )
	{
		format = format.ToLowerInvariant();
		if ( s_typeOf.TryGetValue( format, out var type ) ) return type;
		return s_typeOf.TryGetValue( format[( format.LastIndexOf( '.' ) + 1 )..], out type ) ? type : "other";
	}

	/// <summary>
	/// The contract's <c>list</c> over a whole list of items: (items, folders) for the folder <paramref name="path"/>.
	/// Folders come from the items' paths, each with the number of items below it; a query matches every word in the
	/// name, at any depth.
	/// </summary>
	public static (IReadOnlyList<Item> Items, IReadOnlyList<Folder> Folders) Browse( IEnumerable<Item> items, string? path, string? query = null, IEnumerable<string>? types = null )
	{
		path = ( path ?? "" ).Trim( '/' );
		var prefix = path.Length > 0 ? path + "/" : "";
		var wanted = types?.ToHashSet();
		if ( wanted is { Count: 0 } ) wanted = null;
		var words = ( query ?? "" ).ToLowerInvariant().Split( (char[]?)null, StringSplitOptions.RemoveEmptyEntries );
		var below = items.Where( i => i.Path == path || i.Path.StartsWith( prefix, StringComparison.Ordinal ) );
		if ( words.Length > 0 )
			return (below.Where( i => ( wanted == null || wanted.Contains( i.Type ) ) && words.All( w => i.Name.ToLowerInvariant().Contains( w ) ) ).ToList(), []);
		var counts = new SortedDictionary<string, int>( StringComparer.Ordinal );
		var here = new List<Item>();
		foreach ( var i in below )
		{
			if ( i.Path == path )
			{
				if ( wanted == null || wanted.Contains( i.Type ) ) here.Add( i );
			}
			else
			{
				var first = i.Path[prefix.Length..].Split( '/', 2 )[0];
				counts[first] = counts.GetValueOrDefault( first ) + 1;
			}
		}
		return (here, counts.Select( c => new Folder( prefix + c.Key, c.Key, c.Value ) ).ToList());
	}

	/// <summary>One page of a stable list: the cursor is the number of items already given. <c>Next</c> is null at the end.</summary>
	public static (IReadOnlyList<T> Items, string? Next) Page<T>( IReadOnlyList<T> items, int cursor = 0, int limit = PageSize )
	{
		if ( limit == 0 ) limit = PageSize;
		if ( cursor < 0 || limit < 1 ) throw new BusException( "bad-params", "cursor / limit: out of range" );
		var page = items.Skip( cursor ).Take( limit ).ToList();
		return (page, (long)cursor + limit < items.Count ? ( cursor + limit ).ToString( CultureInfo.InvariantCulture ) : null);
	}

	internal static int Whole( JsonNode? value )
	{
		if ( value == null ) return 0;
		if ( value is JsonValue v )
		{
			if ( v.TryGetValue<double>( out var d ) && d == Math.Floor( d ) && Math.Abs( d ) < int.MaxValue ) return (int)d;
			if ( v.TryGetValue<string>( out var s ) )
			{
				if ( s.Length == 0 ) return 0;
				if ( int.TryParse( s, NumberStyles.Integer, CultureInfo.InvariantCulture, out var i ) ) return i;
			}
			if ( v.TryGetValue<bool>( out var b ) && !b ) return 0;
		}
		throw new BusException( "bad-params", "cursor / limit: not a number" );
	}

	/// <summary>
	/// What plugin.json must hold for the sources and importers registered on this plugin: its <c>provides</c> entries
	/// (services with their methods), <c>assetSources</c> and <c>importers</c>.
	/// </summary>
	public static JsonObject Declarations( Plugin plugin )
	{
		JsonArray provides = new(), sources = new(), importers = new();
		if ( plugin.AssetState is { } shared )
		{
			foreach ( var (name, service) in shared.Sources )
			{
				provides.Add( new JsonObject { ["service"] = name, ["methods"] = Wire.Strings( SourceMethods ) } );
				foreach ( var s in service.Kinds.Values ) sources.Add( s.Declaration() );
			}
			foreach ( var (name, service) in shared.Importers )
			{
				provides.Add( new JsonObject { ["service"] = name, ["methods"] = Wire.Strings( ImporterMethods ) } );
				foreach ( var i in service.Importers.Values ) importers.Add( i.Declaration() );
			}
		}
		return new JsonObject { ["provides"] = provides, ["assetSources"] = sources, ["importers"] = importers };
	}

	/// <summary>What plugin.json lacks or says differently from the code, one line each with the missing entry as JSON
	/// (empty = it matches). The host prints these when the plugin loads.</summary>
	public static IReadOnlyList<string> Missing( Plugin plugin, JsonObject? manifest = null )
	{
		manifest ??= plugin.Manifest;
		var wanted = Declarations( plugin );
		var problems = new List<string>();

		var provided = new Dictionary<string, HashSet<string>>();
		foreach ( var p in manifest["provides"] as JsonArray ?? [] )
			if ( p is JsonObject o && Wire.StrOrNull( o["service"] ) is { } name ) provided[name] = Wire.StringList( o["methods"] ).ToHashSet();
		foreach ( var entry in wanted["provides"]!.AsArray() )
		{
			var service = Wire.Str( entry!["service"] );
			if ( !provided.TryGetValue( service, out var have ) ) { problems.Add( $"\"provides\" needs {entry.ToJsonString()}" ); continue; }
			var lacking = Wire.StringList( entry["methods"] ).Where( m => !have.Contains( m ) ).ToList();
			if ( lacking.Count > 0 ) problems.Add( $"\"provides\": service {service} needs the methods {string.Join( ", ", lacking )}" );
		}

		var declared = new Dictionary<string, JsonObject>();
		foreach ( var s in manifest["assetSources"] as JsonArray ?? [] )
			if ( s is JsonObject o && Wire.StrOrNull( o["kind"] ) is { } kind ) declared[kind] = o;
		foreach ( var entry in wanted["assetSources"]!.AsArray() )
		{
			var kind = Wire.Str( entry!["kind"] );
			if ( !declared.TryGetValue( kind, out var have ) ) problems.Add( $"\"assetSources\" needs {entry.ToJsonString()}" );
			else if ( Wire.StrOrNull( have["service"] ) != Wire.Str( entry["service"] ) )
				problems.Add( $"\"assetSources\": kind {kind} must name the service {Wire.Str( entry["service"] )}" );
		}

		declared = new();
		foreach ( var i in manifest["importers"] as JsonArray ?? [] )
			if ( i is JsonObject o && Wire.StrOrNull( o["id"] ) is { } id ) declared[id] = o;
		foreach ( var entry in wanted["importers"]!.AsArray() )
		{
			var id = Wire.Str( entry!["id"] );
			if ( !declared.TryGetValue( id, out var have ) ) { problems.Add( $"\"importers\" needs {entry.ToJsonString()}" ); continue; }
			foreach ( var key in new[] { "service", "version", "formats", "produces" } )
			{
				var want = entry[key]!;
				var has = have[key];
				if ( has == null && key == "version" ) continue;        // the default
				var same = key == "formats"
					? Wire.StringList( has ).Order( StringComparer.Ordinal ).SequenceEqual( Wire.StringList( want ).Order( StringComparer.Ordinal ) )
					: has is JsonValue && Wire.Str( has ) == Wire.Str( want );
				if ( !same ) problems.Add( $"\"importers\": {id} must say \"{key}\": {want.ToJsonString()}" );
			}
		}
		return problems;
	}

	// ---- shared by the two services ----

	internal static string Need( JsonObject p, string name )
	{
		var value = p[name];
		if ( value == null ) throw new BusException( "bad-params", $"{name}: is missing" );
		if ( Wire.StrOrNull( value ) is not { Length: > 0 } text ) throw new BusException( "bad-params", $"{name}: has the wrong type" );
		return text;
	}

	/// <summary><paramref name="path"/> (absolute, or relative to <paramref name="root"/>) as a <c>/</c> path relative to the root; refuses one outside it.</summary>
	internal static string Inside( string root, string path, string what )
	{
		var full = IOPath.IsPathRooted( path ) ? path : IOPath.Combine( root, path );
		var relative = IOPath.GetRelativePath( Real( root ), Real( full ) );
		if ( relative == ".." || relative.StartsWith( ".." + IOPath.DirectorySeparatorChar ) || IOPath.IsPathRooted( relative ) )
			throw new BusException( "plugin-error", $"{what} wrote outside its folder: {path}" );
		return relative.Replace( IOPath.DirectorySeparatorChar, '/' );
	}

	/// <summary>The path with `..` and symbolic links resolved (as far as it exists).</summary>
	static string Real( string path )
	{
		path = IOPath.GetFullPath( path );
		var root = IOPath.GetPathRoot( path ) ?? "";
		var current = root;
		foreach ( var part in path[root.Length..].Split( IOPath.DirectorySeparatorChar, StringSplitOptions.RemoveEmptyEntries ) )
		{
			current = IOPath.Combine( current, part );
			try
			{
				FileSystemInfo info = Directory.Exists( current ) ? new DirectoryInfo( current ) : new FileInfo( current );
				if ( info.Exists && info.LinkTarget != null && info.ResolveLinkTarget( true ) is { } target ) current = target.FullName;
			}
			catch ( Exception ) { }
		}
		return current;
	}
}

/// <summary>What a plugin holds for its sources and importers: one <see cref="Agpu.Editor.Jobs"/>, and the services by name.</summary>
sealed class AssetServices
{
	public readonly Jobs Jobs = new();
	public readonly Dictionary<string, SourceService> Sources = new();
	public readonly Dictionary<string, ImporterService> Importers = new();

	public static AssetServices Of( Plugin plugin ) => plugin.AssetState ??= new();

	public static void Register( Plugin plugin, Source source )
	{
		if ( string.IsNullOrEmpty( source.Kind ) ) throw new ArgumentException( $"{source.GetType().Name}: set Kind" );
		var shared = Of( plugin );
		if ( !shared.Sources.TryGetValue( source.ServiceName, out var service ) )
		{
			service = shared.Sources[source.ServiceName] = new SourceService( source.ServiceName, shared.Jobs );
			service.Bind( plugin );
		}
		service.Kinds[source.Kind] = source;
	}

	public static void Register( Plugin plugin, Importer importer )
	{
		if ( string.IsNullOrEmpty( importer.Id ) || importer.Formats.Count == 0 ) throw new ArgumentException( $"{importer.GetType().Name}: set Id and Formats" );
		var shared = Of( plugin );
		if ( !shared.Importers.TryGetValue( importer.ServiceName, out var service ) )
		{
			service = shared.Importers[importer.ServiceName] = new ImporterService( importer.ServiceName, shared.Jobs );
			service.Bind( plugin );
		}
		service.Importers[importer.Id] = importer;
	}
}

/// <summary>The bus service of one or more source kinds (every call carries <c>kind</c>).</summary>
sealed class SourceService
{
	readonly string _name;
	readonly Jobs _jobs;
	public readonly Dictionary<string, Source> Kinds = new();
	readonly Dictionary<string, (Source source, Session session)> _sessions = new();

	public SourceService( string name, Jobs jobs ) { _name = name; _jobs = jobs; }

	public void Bind( Plugin plugin )
	{
		void Method( string method, Func<JsonObject, Job, JsonObject> run, string missing = "not-found" ) =>
			plugin.ServiceMap[(_name, method)] = p => _jobs.Run( job => run( p as JsonObject ?? new JsonObject(), job ), missing: missing );
		Method( "open", Open, "unavailable" );
		Method( "list", List );
		Method( "describe", Describe );
		Method( "thumbnail", Thumbnail );
		Method( "fetch", Fetch );
		Method( "close", Close );
		plugin.ServiceMap[(_name, "poll")] = p => Task.FromResult<object?>( _jobs.Poll( p ) );
		plugin.ServiceMap[(_name, "cancel")] = p => Task.FromResult<object?>( _jobs.Cancel( p ) );
	}

	(Source source, Session session) Find( JsonObject p )
	{
		var handle = Assets.Need( p, "handle" );
		lock ( _sessions )
			return _sessions.TryGetValue( handle, out var found ) ? found : throw new BusException( "not-found", $"unknown handle '{handle}'" );
	}

	JsonObject Open( JsonObject p, Job job )
	{
		var kind = Wire.StrOrNull( p["kind"] );
		Source? source = null;
		if ( kind != null ) Kinds.TryGetValue( kind, out source );
		else if ( p["kind"] == null && Kinds.Count == 1 ) source = Kinds.Values.First();
		if ( source == null )
			throw new BusException( "bad-params", $"kind: {_name} offers {string.Join( ", ", Kinds.Keys.Order( StringComparer.Ordinal ) )}, not '{kind}'" );
		var location = Assets.Need( p, "location" );
		if ( p["options"] is not ( null or JsonObject ) ) throw new BusException( "bad-params", "options: an object is needed" );
		var options = p["options"]?.DeepClone() as JsonObject ?? new JsonObject();
		var cache = Assets.Need( p, "cache" );
		if ( !Directory.Exists( cache ) ) throw new BusException( "bad-params", "cache: must be an existing folder" );
		var session = new Session( $"{source.Kind}-{Guid.NewGuid().ToString( "N" )[..16]}", source.Kind, location, options, cache ) { Job = job };
		source.Open( session );
		session.Job = null;
		job.Check();
		lock ( _sessions ) _sessions[session.Handle] = (source, session);
		var title = session.Title;
		if ( string.IsNullOrEmpty( title ) ) title = IOPath.GetFileName( location.TrimEnd( '/' ) );
		if ( string.IsNullOrEmpty( title ) ) title = location;
		var result = new JsonObject { ["handle"] = session.Handle, ["title"] = title };
		if ( session.Revision != null ) result["revision"] = session.Revision;
		if ( session.License != null ) result["license"] = session.License.ToJson();
		if ( session.Counts != null ) result["counts"] = session.Counts.DeepClone();
		else if ( session.All is { } all )
		{
			var byType = new JsonObject();
			foreach ( var one in all ) byType[one.Type] = (int)Wire.Num( byType[one.Type] ) + 1;
			result["counts"] = new JsonObject { ["items"] = all.Count, ["byType"] = byType };
		}
		return result;
	}

	JsonObject List( JsonObject p, Job job )
	{
		var (source, session) = Find( p );
		if ( p["path"] is not ( null or JsonValue ) || ( p["path"] != null && Wire.StrOrNull( p["path"] ) == null ) || p["types"] is not ( null or JsonArray ) )
			throw new BusException( "bad-params", "path: a string, types: an array" );
		var path = ( Wire.StrOrNull( p["path"] ) ?? "" ).Trim( '/' );
		var types = p["types"] is JsonArray { Count: > 0 } t ? Wire.StringList( t ) : null;
		var query = Wire.StrOrNull( p["query"] );
		var (items, folders) = source.List( session, path, string.IsNullOrEmpty( query ) ? null : query, types );
		var (page, next) = Assets.Page( items, Assets.Whole( p["cursor"] ), Assets.Whole( p["limit"] ) );
		var answer = new JsonObject { ["items"] = new JsonArray( page.Select( i => (JsonNode)i.ToJson() ).ToArray() ), ["folders"] = new JsonArray( folders.Select( f => (JsonNode)f.ToJson() ).ToArray() ) };
		if ( next != null ) answer["next"] = next;
		return answer;
	}

	JsonObject Describe( JsonObject p, Job job )
	{
		var (source, session) = Find( p );
		var described = source.Describe( session, source.Item( session, Assets.Need( p, "id" ) ) ).ToJson();
		if ( described["dependsOn"] == null ) described["dependsOn"] = new JsonArray();
		return described;
	}

	JsonObject Thumbnail( JsonObject p, Job job )
	{
		var (source, session) = Find( p );
		var found = source.Item( session, Assets.Need( p, "id" ) );
		var into = Assets.Need( p, "into" );
		if ( found.Thumbnail == false ) return new JsonObject { ["path"] = null };
		var size = Wire.NumOrNull( p["size"] ) is { } s ? (int)s : 256;
		var path = source.Thumbnail( session, found, size, into );
		if ( string.IsNullOrEmpty( path ) ) return new JsonObject { ["path"] = null };
		var full = IOPath.Combine( into, path );
		Assets.Inside( into, full, "thumbnail" );
		return new JsonObject { ["path"] = full };
	}

	JsonObject Fetch( JsonObject p, Job job )
	{
		var (source, session) = Find( p );
		if ( p["ids"] == null ) throw new BusException( "bad-params", "ids: is missing" );
		if ( p["ids"] is not JsonArray ids ) throw new BusException( "bad-params", "ids: has the wrong type" );
		var into = Assets.Need( p, "into" );
		var items = ids.Select( id => source.Item( session, Wire.Str( id ) ) ).ToList();   // an unknown id fails before anything is written
		Directory.CreateDirectory( into );
		var files = new JsonArray();
		foreach ( var entry in source.Fetch( session, items, into, job ) ?? [] )
		{
			var relative = Assets.Inside( into, entry.Path, "fetch" );
			job.Wrote( IOPath.Combine( into, relative ) );
			files.Add( new JsonObject
			{
				["id"] = entry.Id ?? ( items.Count == 1 ? items[0].Id : throw new BusException( "plugin-error", "Fetch: every file needs the Id of its item" ) ),
				["path"] = relative,
				["format"] = string.IsNullOrEmpty( entry.Format ) ? Assets.FormatOf( relative ) : entry.Format,
				["role"] = string.IsNullOrEmpty( entry.Role ) ? "main" : entry.Role,
			} );
		}
		return new JsonObject { ["files"] = files };
	}

	JsonObject Close( JsonObject p, Job job )
	{
		(Source source, Session session) found = default;
		var had = false;
		lock ( _sessions )
			if ( Wire.StrOrNull( p["handle"] ) is { } handle ) had = _sessions.Remove( handle, out found );
		if ( had ) found.source!.Close( found.session! );
		return new JsonObject();
	}
}

// ---- importers ----

/// <summary>A raw file: of the imported item (<c>job.Siblings</c>) or of a dependency (<c>dep.Raws</c>). Absolute, in the cache.</summary>
public sealed record RawFile( string Path, string Format, string Role );

/// <summary>A file an import produced. <see cref="Path"/>: project-relative for a dependency's.</summary>
public sealed record ProducedAsset( string Path, string Type );

/// <summary>The item an import is for.</summary>
public sealed record ImportItem( string Id, string Name, string Path, string Type );

/// <summary>The mount an import is from.</summary>
public sealed record ImportSource( string Id, string Kind );

/// <summary>What one dependency of the imported item became: <c>dep.Asset( "texture" )</c> is the project-relative path
/// of its imported file, <c>dep.Raw()</c> its fetched raw file (absolute, in the cache).</summary>
public sealed class Dep
{
	internal Dep( JsonObject data )
	{
		Data = data;
		Id = Wire.StrOrNull( data["id"] ) ?? ""; Name = Wire.StrOrNull( data["name"] ) ?? ""; Type = Wire.StrOrNull( data["type"] ) ?? "";
		var assets = new List<ProducedAsset>();
		foreach ( var a in data["assets"] as JsonArray ?? [] ) assets.Add( new( Wire.Str( a?["path"] ), Wire.Str( a?["type"] ) ) );
		Assets = assets;
		Raws = ImportJob.RawFiles( data["raw"] );
	}
	public JsonObject Data { get; }
	public string Id { get; }
	public string Name { get; }
	public string Type { get; }
	public IReadOnlyList<ProducedAsset> Assets { get; }
	public IReadOnlyList<RawFile> Raws { get; }

	public string? Asset( string? type = null ) => Assets.FirstOrDefault( a => type == null || a.Type == type )?.Path;
	public string? Raw( string role = "main", string? format = null ) => Raws.FirstOrDefault( r => r.Role == role && ( format == null || r.Format == format ) )?.Path;
}

/// <summary>What <c>ImportFile</c> is given: the contract's params as properties, and helpers that build the answer.</summary>
public sealed class ImportJob : Job
{
	internal readonly List<JsonObject> Produced = new();
	internal readonly List<string> Warnings = new();

	internal ImportJob( JsonObject p )
	{
		Params = p;
		Importer = Wire.StrOrNull( p["importer"] ) ?? "";
		File = Wire.Str( p["file"] );
		Format = ( Wire.StrOrNull( p["format"] ) is { Length: > 0 } f ? f : Agpu.Editor.Assets.FormatOf( File ) ).ToLowerInvariant();
		Into = Wire.Str( p["into"] );
		Target = ( Wire.StrOrNull( p["target"] ) ?? "" ).Trim( '/' );
		Options = p["options"] as JsonObject ?? new JsonObject();
		var item = p["item"] as JsonObject ?? new JsonObject();
		Name = Wire.StrOrNull( item["name"] ) is { Length: > 0 } n ? n : IOPath.GetFileNameWithoutExtension( File );
		Item = new( Wire.StrOrNull( item["id"] ) ?? "", Name, Wire.StrOrNull( item["path"] ) ?? "", Wire.StrOrNull( item["type"] ) ?? "" );
		Source = new( Wire.StrOrNull( p["source"]?["id"] ) ?? "", Wire.StrOrNull( p["source"]?["kind"] ) ?? "" );
		Siblings = RawFiles( p["siblings"] );
		var deps = new List<Dep>();
		foreach ( var d in p["deps"] as JsonArray ?? [] ) if ( d is JsonObject o ) deps.Add( new Dep( o ) );
		Deps = deps;
	}

	internal static IReadOnlyList<RawFile> RawFiles( JsonNode? node )
	{
		var list = new List<RawFile>();
		foreach ( var r in node as JsonArray ?? [] )
			list.Add( new( Wire.Str( r?["path"] ), Wire.StrOrNull( r?["format"] ) ?? "", Wire.StrOrNull( r?["role"] ) is { Length: > 0 } role ? role : "main" ) );
		return list;
	}

	/// <summary>The call's params as they came.</summary>
	public JsonObject Params { get; }
	public string Importer { get; }
	/// <summary>The raw file (read-only: it lives in the cache).</summary>
	public string File { get; }
	public string Format { get; }
	/// <summary>Write the engine files here.</summary>
	public string Into { get; }
	/// <summary>The project folder <see cref="Into"/> stands for.</summary>
	public string Target { get; }
	public JsonObject Options { get; }
	public ImportItem Item { get; }
	/// <summary>The item's name: every produced file is named after it.</summary>
	public string Name { get; }
	public ImportSource Source { get; }
	/// <summary>The item's other raw files (sidecars).</summary>
	public IReadOnlyList<RawFile> Siblings { get; }
	public IReadOnlyList<Dep> Deps { get; }
	/// <summary>What was named so far: <c>{path, type, main?}</c>.</summary>
	public IReadOnlyList<JsonObject> Assets => Produced;

	/// <summary>An option of the project for this importer, or the default.</summary>
	public T Option<T>( string name, T fallback )
	{
		if ( Options[name] is not { } value ) return fallback;
		try { return value.Deserialize<T>() ?? fallback; }
		catch ( JsonException ) { return fallback; }
	}

	/// <summary>
	/// The absolute path of a file to write: <c>Path( ".png" )</c> is <c>&lt;into&gt;/&lt;item name&gt;.png</c> (every
	/// produced file is named after the item), <c>Path( "textures/a.png" )</c> a name of your own. It is removed if the
	/// job is cancelled; with <paramref name="type"/> it is also named in the answer (<paramref name="main"/>: the
	/// asset that stands for the item).
	/// </summary>
	public string Path( string name, string? type = null, bool main = false )
	{
		var relative = name.StartsWith( '.' ) ? Name + name : name;
		var full = IOPath.Combine( Into, relative );
		Agpu.Editor.Assets.Inside( Into, full, "import" );
		Directory.CreateDirectory( IOPath.GetDirectoryName( full )! );
		Wrote( full );
		if ( type != null ) Asset( relative, type, main );
		return full;
	}

	/// <summary>Writes text as <c>Path( name )</c>; <paramref name="type"/> defaults to the usual one for the extension.</summary>
	public string Write( string name, string text, string? type = null, bool main = false ) =>
		Write( name, System.Text.Encoding.UTF8.GetBytes( text ), type, main );

	/// <summary>Writes bytes as <c>Path( name )</c>.</summary>
	public string Write( string name, byte[] data, string? type = null, bool main = false )
	{
		var full = Path( name, type ?? Agpu.Editor.Assets.TypeOf( Agpu.Editor.Assets.FormatOf( "x" + name ) ), main );
		IOFile.WriteAllBytes( full, data );
		return full;
	}

	/// <summary>Names a produced file (absolute, or relative to <see cref="Into"/>) in the answer.</summary>
	public void Asset( string path, string type, bool main = false )
	{
		var entry = new JsonObject { ["path"] = Agpu.Editor.Assets.Inside( Into, path, "import" ), ["type"] = type };
		if ( main ) entry["main"] = true;
		Produced.RemoveAll( a => Wire.Str( a["path"] ) == Wire.Str( entry["path"] ) );
		Produced.Add( entry );
	}

	public void Warn( string text ) => Warnings.Add( text );

	/// <summary>How a produced file names another one: project-relative (<c>&lt;target&gt;/wood.png</c>).</summary>
	public string TargetPath( string relative ) => Target.Length > 0 ? Target + "/" + relative.TrimStart( '/' ) : relative.TrimStart( '/' );

	/// <summary>The path of a sidecar file of the item, or null.</summary>
	public string? Sibling( string? format = null, string? role = null ) =>
		Siblings.FirstOrDefault( s => ( format == null || s.Format == format ) && ( role == null || s.Role == role ) )?.Path;

	/// <summary>The dependency with this item id (or name, or type), or null.</summary>
	public Dep? Dep( string? id = null, string? name = null, string? type = null ) =>
		Deps.FirstOrDefault( d => ( id == null || d.Id == id ) && ( type == null || d.Type == type ) && ( name == null || string.Equals( d.Name, name, StringComparison.OrdinalIgnoreCase ) ) );
}

/// <summary>What <c>Probe</c> answers. <c>true</c> / <c>false</c> convert by themselves; <see cref="No"/> gives the reason,
/// <see cref="Yes"/> details shown to the user.</summary>
public readonly record struct ProbeResult( bool Ok, string? Reason = null, JsonObject? Details = null, string? Type = null )
{
	public static implicit operator ProbeResult( bool ok ) => new( ok );
	public static ProbeResult No( string reason ) => new( false, reason );
	public static ProbeResult Yes( JsonObject? details = null, string? type = null ) => new( true, null, details, type );
}

/// <summary>
/// An importer: one foreign format into engine files. Derive, say <see cref="Id"/>, <see cref="Formats"/> and
/// <see cref="Produces"/>, write <see cref="ImportFile"/> (see <see cref="ImportJob"/>) and, where the extension does
/// not say enough, <see cref="Probe"/>. <c>ImportFile</c> runs on a task of its own: it may block.
/// </summary>
public abstract class Importer
{
	/// <summary>Unique within the plugin; the full name is <c>&lt;plugin id&gt;/&lt;id&gt;</c>.</summary>
	public abstract string Id { get; }
	public virtual string Title => "";
	/// <summary>The formats it takes: file extensions, or <c>&lt;family&gt;.&lt;ext&gt;</c>.</summary>
	public abstract IReadOnlyList<string> Formats { get; }
	/// <summary>The main asset type.</summary>
	public virtual string Produces => "other";
	/// <summary>Change it and assets imported with the old one are offered for re-import.</summary>
	public virtual string Version => "1";
	public virtual int Priority => 0;
	/// <summary>Default: <c>import-&lt;id&gt;</c>. Several importers may share one service.</summary>
	public virtual string? Service => null;
	/// <summary><c>{"files": {"&lt;format&gt;": "&lt;relative to the plugin folder&gt;"}}</c> for <c>agpu-assets conformance</c>.</summary>
	public virtual JsonObject? Conformance => null;

	/// <summary>Cheap: look at the header, do not convert. An exception here is a "no" with its message as the reason.</summary>
	public virtual ProbeResult Probe( string file, string format ) => true;

	public abstract void ImportFile( ImportJob job );

	/// <summary>This importer's entry of <c>importers</c> in plugin.json.</summary>
	public JsonObject Declaration()
	{
		var made = new JsonObject
		{
			["id"] = Id, ["title"] = Title.Length > 0 ? Title : Id, ["service"] = ServiceName, ["version"] = Version,
			["formats"] = Wire.Strings( Formats ), ["produces"] = Produces, ["priority"] = Priority,
		};
		if ( Conformance is { } conformance ) made["conformance"] = conformance.DeepClone();
		return made;
	}

	internal string ServiceName => Service ?? "import-" + Id;
}

sealed class ImporterService
{
	readonly string _name;
	readonly Jobs _jobs;
	public readonly Dictionary<string, Importer> Importers = new();

	public ImporterService( string name, Jobs jobs ) { _name = name; _jobs = jobs; }

	public void Bind( Plugin plugin )
	{
		plugin.ServiceMap[(_name, "probe")] = p => Task.FromResult<object?>( Probe( p as JsonObject ?? new JsonObject() ) );
		plugin.ServiceMap[(_name, "import")] = p => Run( p as JsonObject ?? new JsonObject() );
		plugin.ServiceMap[(_name, "poll")] = p => Task.FromResult<object?>( _jobs.Poll( p ) );
		plugin.ServiceMap[(_name, "cancel")] = p => Task.FromResult<object?>( _jobs.Cancel( p ) );
	}

	Importer Pick( JsonObject p )
	{
		var id = Wire.StrOrNull( p["importer"] );
		Importer? found = null;
		if ( id != null ) Importers.TryGetValue( id, out found );
		else if ( p["importer"] == null && Importers.Count == 1 ) found = Importers.Values.First();
		return found ?? throw new BusException( "bad-params", $"importer: {_name} offers {string.Join( ", ", Importers.Keys.Order( StringComparer.Ordinal ) )}, not '{id}'" );
	}

	JsonObject Probe( JsonObject p )
	{
		var importer = Pick( p );
		var file = Assets.Need( p, "file" );
		if ( !IOFile.Exists( file ) ) return new JsonObject { ["ok"] = false, ["reason"] = $"no such file: {file}" };
		ProbeResult answer;
		try { answer = importer.Probe( file, ( Wire.StrOrNull( p["format"] ) is { Length: > 0 } f ? f : Assets.FormatOf( file ) ).ToLowerInvariant() ); }
		catch ( BusException ) { throw; }
		catch ( Exception error )           // a file the importer cannot read is a "no", not a failure
		{
			return new JsonObject { ["ok"] = false, ["reason"] = string.IsNullOrEmpty( error.Message ) ? error.GetType().Name : error.Message };
		}
		if ( !answer.Ok ) return new JsonObject { ["ok"] = false, ["reason"] = answer.Reason ?? "not a file this importer reads" };
		var yes = new JsonObject { ["ok"] = true, ["type"] = answer.Type ?? importer.Produces };
		if ( answer.Details != null ) yes["details"] = answer.Details.DeepClone();
		return yes;
	}

	Task<object?> Run( JsonObject p )
	{
		var importer = Pick( p );
		string file = Assets.Need( p, "file" ), into = Assets.Need( p, "into" );
		if ( !IOFile.Exists( file ) ) throw new BusException( "not-found", $"no such file: {file}" );
		Directory.CreateDirectory( into );
		var job = new ImportJob( p );
		return _jobs.Run( _ =>
		{
			importer.ImportFile( job );
			if ( job.Produced.Count == 0 ) throw new BusException( "plugin-error", $"importer {importer.Id} produced no asset" );
			if ( !job.Produced.Any( a => Wire.Bool( a["main"] ) ) ) job.Produced[0]["main"] = true;
			return new JsonObject
			{
				["assets"] = new JsonArray( job.Produced.Select( a => (JsonNode)a ).ToArray() ),
				["warnings"] = Wire.Strings( job.Warnings ),
			};
		}, job );
	}
}
