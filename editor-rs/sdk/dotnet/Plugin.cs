using System.Text.Json;
using System.Text.Json.Nodes;

namespace Agpu.Editor;

/// <summary>Marks a method as an editor command: <c>[Command( "hello-dotnet.reset" )] void Reset()</c>. The id is the one in plugin.json.</summary>
[AttributeUsage( AttributeTargets.Method, AllowMultiple = true )]
public sealed class CommandAttribute : Attribute
{
	public string Id { get; }
	public CommandAttribute( string id ) { Id = id; }
}

/// <summary>
/// Marks a method as a method of a service this plugin provides: <c>[Service( "echo-dotnet" )] object Shout( string text )</c>.
/// The wire name of the method is the C# name with a lower-case first letter unless given. Parameters are read from
/// the call's params by name; the return value (any serialisable object, a JsonNode, or a Task of one) is the answer.
/// </summary>
[AttributeUsage( AttributeTargets.Method, AllowMultiple = true )]
public sealed class ServiceAttribute : Attribute
{
	public string Service { get; }
	public string? Method { get; }
	public ServiceAttribute( string service, string? method = null ) { Service = service; Method = method; }
}

/// <summary>
/// An editor plugin. The host creates one instance per load (a hot reload creates a new one from the new code and
/// carries the state over through <see cref="SaveState"/> / <see cref="RestoreState"/>). All of a plugin's code runs
/// on one thread, one call at a time; an <c>await</c> on an editor call lets other calls in meanwhile.
/// </summary>
public abstract class Plugin
{
	/// <summary>The plugin's id on the bus: the one in plugin.json, or <c>&lt;library&gt;/&lt;plugin.json id&gt;</c> for a library's plugin.</summary>
	public string Id { get; internal set; } = "";

	/// <summary>The library this plugin came with, or null for a plugin of the project itself.</summary>
	public string? Library => Id.LastIndexOf( '/' ) is var at and >= 0 ? Id[..at] : null;

	/// <summary>The id as plugin.json says it, without the library.</summary>
	public string LocalId => Id[( Id.LastIndexOf( '/' ) + 1 )..];

	/// <summary>The open project's folder (absolute), or null outside an editor.</summary>
	public string? Project => ProjectDir is { Length: > 0 } p ? p : Environment.GetEnvironmentVariable( "AGPU_PROJECT" ) is { Length: > 0 } e ? e : null;
	internal string? ProjectDir;

	/// <summary>A project-relative path made absolute (an absolute one is returned as it is).</summary>
	public string ProjectPath( params string[] parts )
	{
		var path = parts.Length == 0 ? "" : Path.Combine( parts );
		return Path.IsPathRooted( path ) || Project == null ? path : Path.Combine( Project, path );
	}

	/// <summary>
	/// A folder of this plugin's own inside the project, <c>&lt;project&gt;/.sgpu/plugins/&lt;plugin id&gt;/</c> (made on
	/// first use, ignored by version control, safe to delete): for files too big for a message, downloads, indexes.
	/// </summary>
	public string CacheDir
	{
		get
		{
			var path = Path.Combine( Project ?? Path.Combine( Environment.GetFolderPath( Environment.SpecialFolder.UserProfile ), ".cache", "agpu", "detached" ), ".sgpu", "plugins" );
			foreach ( var part in Id.Split( '/' ) )
			{
				var safe = System.Text.RegularExpressions.Regex.Replace( part, "[^A-Za-z0-9._-]", "_" );
				path = Path.Combine( path, safe.Length == 0 ? "_" : safe );
			}
			System.IO.Directory.CreateDirectory( path );
			return path;
		}
	}

	/// <summary>The plugin's folder.</summary>
	public string Directory { get; internal set; } = "";

	/// <summary>plugin.json as the editor read it.</summary>
	public JsonObject Manifest { get; internal set; } = new();

	/// <summary>The editor's services. Available from <see cref="Start"/> on (not in the constructor).</summary>
	public EditorApi Editor { get; internal set; } = null!;

	/// <summary>How this plugin's values become JSON (camelCase names, fields included).</summary>
	protected internal JsonSerializerOptions Json { get; set; } = new( JsonSerializerDefaults.Web )
	{
		IncludeFields = true,
		// A resolver of its own: System.Text.Json shares its per-type cache between options that are equal, and a cache
		// shared with the next load of this plugin would keep this load's types (and so its assemblies) in memory.
		TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver(),
	};

	internal readonly Dictionary<string, List<Func<JsonNode?, Task>>> Subscriptions = new();
	internal readonly Dictionary<string, Func<Task>> CommandMap = new();
	internal readonly Dictionary<string, Func<JsonNode?, Task>> EventMap = new();
	internal readonly Dictionary<(string service, string method), Func<JsonNode?, Task<object?>>> ServiceMap = new();

	/// <summary>Called once after the plugin is created: subscribe to topics, register commands and services here.</summary>
	public virtual Task Start() => Task.CompletedTask;

	/// <summary>Called before the plugin's code is unloaded (hot reload or shutdown), after <see cref="SaveState"/>.</summary>
	public virtual void Stop() { }

	/// <summary>The view's UI tree, built from the plugin's current state. Override this or <see cref="RenderAsync"/>.</summary>
	public virtual Node Render( string view ) => Ui.Text( $"{Id}: view '{view}' has no Render" );

	/// <summary>As <see cref="Render"/>, for views that ask the editor something while they build.</summary>
	public virtual Task<Node> RenderAsync( string view ) => Task.FromResult( Render( view ) );

	/// <summary>An event no node handler took (<c>.OnClick</c> and friends are tried first).</summary>
	public virtual Task OnEvent( string view, string id, string kind, JsonNode? value ) => Task.CompletedTask;

	/// <summary>What survives a hot reload: any JSON value, null for nothing.</summary>
	public virtual JsonNode? SaveState() => null;

	/// <summary>Receives what <see cref="SaveState"/> of the previous code returned.</summary>
	public virtual void RestoreState( JsonNode? state ) { }

	/// <summary>Registers a command in code (the alternative to <see cref="CommandAttribute"/>).</summary>
	protected void Command( string id, Action run ) => CommandMap[id] = () => { run(); return Task.CompletedTask; };
	protected void Command( string id, Func<Task> run ) => CommandMap[id] = run;

	/// <summary>Registers a service method in code (the alternative to <see cref="ServiceAttribute"/>).</summary>
	protected void Service( string service, string method, Func<JsonNode?, object?> run ) =>
		ServiceMap[(service, method)] = p => Task.FromResult( run( p ) );
	protected void Service( string service, string method, Func<JsonNode?, Task<object?>> run ) => ServiceMap[(service, method)] = run;

	/// <summary>Handles an event of the node with this id in any view (the alternative to <c>.OnClick</c> on the node).</summary>
	protected void On( string nodeId, Action<JsonNode?> handler ) => EventMap[nodeId] = v => { handler( v ); return Task.CompletedTask; };
	protected void On( string nodeId, Func<JsonNode?, Task> handler ) => EventMap[nodeId] = handler;

	/// <summary>Subscribes to a topic; the same as <c>Editor.Subscribe</c>.</summary>
	protected Task Subscribe( string topic, Action<JsonNode?> handler ) => Editor.Subscribe( topic, handler );
	protected Task Subscribe( string topic, Func<JsonNode?, Task> handler ) => Editor.Subscribe( topic, handler );

	/// <summary>Offers an asset source kind (CONTRACT.md, "Asset sources and importers"): the SDK serves
	/// <c>open list describe thumbnail fetch close poll cancel</c> from it. List it in plugin.json.</summary>
	public void Source( Source source ) => AssetServices.Register( this, source );

	/// <summary>Offers an importer: the SDK serves <c>probe import poll cancel</c> from it. List it in plugin.json.</summary>
	public void Importer( Importer importer ) => AssetServices.Register( this, importer );

	/// <summary>The long work of this plugin's sources and importers (<c>Jobs.Quick</c>: how long a call may take before it answers <c>{pending, job}</c>).</summary>
	public Jobs Jobs => AssetServices.Of( this ).Jobs;

	internal AssetServices? AssetState;

	/// <summary>Member names as written (no camelCase): for component values, whose names are the game's own.</summary>
	internal JsonSerializerOptions Verbatim => _verbatim ??= new() { IncludeFields = true, TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver() };
	JsonSerializerOptions? _verbatim;

	internal JsonNode? ToValues( object? value ) => value switch
	{
		null => null,
		JsonNode n => n.Parent == null ? n : n.DeepClone(),
		_ => JsonSerializer.SerializeToNode( value, value.GetType(), Verbatim ),
	};

	internal JsonNode? ToNode( object? value ) => value switch
	{
		null => null,
		JsonNode n => n.Parent == null ? n : n.DeepClone(),
		_ => JsonSerializer.SerializeToNode( value, value.GetType(), Json ),
	};
}

/// <summary>
/// A plugin whose state is one object the SDK serialises: everything in <see cref="State"/> survives a hot reload.
/// <code>
/// class State { public int Count; public string Say = ""; }
/// public class Hello : Plugin&lt;State&gt; { ... State.Count++ ... }
/// </code>
/// Fields the new code no longer has are dropped, new ones start at their defaults.
/// </summary>
public abstract class Plugin<TState> : Plugin where TState : class, new()
{
	public TState State { get; set; } = new();
	public override JsonNode? SaveState() => JsonSerializer.SerializeToNode( State, Json );
	public override void RestoreState( JsonNode? state ) => State = state?.Deserialize<TState>( Json ) ?? new TState();
}
