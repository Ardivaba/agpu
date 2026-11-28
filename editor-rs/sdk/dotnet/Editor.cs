using System.Text.Json;
using System.Text.Json.Nodes;
using Agpu.Editor.Hosting;

namespace Agpu.Editor;

/// <summary>An error answered over the bus. <see cref="Code"/> is one of the protocol's error codes.</summary>
public class BusException : Exception
{
	public string Code { get; }
	public BusException( string code, string message ) : base( message ) { Code = code; }
}

/// <summary>An entity's id. The editor chooses its JSON form (a number or a string); plugins pass it back as it came.</summary>
public readonly struct EntityId : IEquatable<EntityId>
{
	readonly string? _json;
	internal EntityId( JsonNode? node ) { _json = node?.ToJsonString(); }
	internal JsonNode? ToNode() => _json == null ? null : JsonNode.Parse( _json );
	public static implicit operator EntityId( long id ) => new( JsonValue.Create( id ) );
	public static implicit operator EntityId( string id ) => new( JsonValue.Create( id ) );
	public bool Equals( EntityId other ) => _json == other._json;
	public override bool Equals( object? obj ) => obj is EntityId e && Equals( e );
	public override int GetHashCode() => _json?.GetHashCode() ?? 0;
	public static bool operator ==( EntityId a, EntityId b ) => a.Equals( b );
	public static bool operator !=( EntityId a, EntityId b ) => !a.Equals( b );
	/// <summary>The id as text (a string id without its quotes).</summary>
	public override string ToString() => _json == null ? "" : _json.StartsWith( '"' ) ? JsonSerializer.Deserialize<string>( _json )! : _json;
}

/// <summary>One row of <c>scene.entities</c>.</summary>
public sealed record EntityInfo( EntityId Id, string Name, IReadOnlyList<string> Components );

/// <summary>The answer of <c>scene.get</c>.</summary>
public sealed record Entity( EntityId Id, string Name, double[] Position, JsonObject Components )
{
	/// <summary>A component's field, or null: <c>entity.Field( "Spinner", "Speed" )</c>.</summary>
	public JsonNode? Field( string component, string field ) => Components[component]?[field];
}

/// <summary>
/// The plugin's side of the bus: everything a plugin can ask of the editor. Every call is asynchronous; awaiting one
/// lets the host keep serving other calls (also calls to this same plugin), so plugins never deadlock on each other.
/// </summary>
public sealed class EditorApi
{
	readonly IBusLink _link;
	readonly Plugin _plugin;

	internal EditorApi( IBusLink link, Plugin plugin )
	{
		_link = link; _plugin = plugin;
		Log = new LogApi( this ); Scene = new SceneApi( this ); Selection = new SelectionApi( this ); Commands = new CommandsApi( this );
	}

	public LogApi Log { get; }
	public SceneApi Scene { get; }
	public SelectionApi Selection { get; }
	public CommandsApi Commands { get; }

	/// <summary>The project's folder (absolute).</summary>
	public string Project => _link.Project;

	/// <summary>Calls a service another plugin provides, in any language. The service must be listed in <c>uses</c>.</summary>
	public Task<JsonNode?> Call( string service, string method, object? @params = null ) =>
		Request( "bus.call", new JsonObject { ["service"] = service, ["method"] = method, ["params"] = _plugin.ToNode( @params ) } );

	/// <summary>As <see cref="Call"/>, with the answer read into a type.</summary>
	public async Task<T?> Call<T>( string service, string method, object? @params = null )
	{
		var r = await Call( service, method, @params ).ConfigureAwait( false );
		return r == null ? default : r.Deserialize<T>( _plugin.Json );
	}

	/// <summary>Publishes to a topic. Plugin topics contain a <c>/</c>.</summary>
	public void Publish( string topic, object? data = null ) =>
		Notify( "bus.publish", new JsonObject { ["topic"] = topic, ["data"] = _plugin.ToNode( data ) } );

	/// <summary>Subscribes to a topic (<c>scene.changed</c>, <c>selection.changed</c>, or a plugin topic).</summary>
	public Task Subscribe( string topic, Action<JsonNode?> handler ) =>
		Subscribe( topic, d => { handler( d ); return Task.CompletedTask; } );

	public async Task Subscribe( string topic, Func<JsonNode?, Task> handler )
	{
		lock ( _plugin.Subscriptions )
		{
			if ( !_plugin.Subscriptions.TryGetValue( topic, out var list ) ) _plugin.Subscriptions[topic] = list = new();
			list.Add( handler );
		}
		await Request( "bus.subscribe", new JsonObject { ["topic"] = topic } ).ConfigureAwait( false );
	}

	/// <summary>Asks the editor to render a view again.</summary>
	public void Invalidate( string view = "main" ) => Notify( "ui.invalidate", new JsonObject { ["view"] = view } );

	/// <summary>Any editor request by its wire name, for methods newer than this SDK. <c>plugin</c> is filled in.</summary>
	public Task<JsonNode?> Request( string method, JsonObject? @params = null )
	{
		@params ??= new JsonObject();
		@params["plugin"] = _plugin.Id;
		return _link.Request( method, @params );
	}

	/// <summary>Any editor notification by its wire name.</summary>
	public void Notify( string method, JsonObject? @params = null )
	{
		@params ??= new JsonObject();
		@params["plugin"] = _plugin.Id;
		_link.Notify( method, @params );
	}

	public sealed class LogApi
	{
		readonly EditorApi _e;
		internal LogApi( EditorApi e ) { _e = e; }
		public void Info( string text ) => Write( "info", text );
		public void Warn( string text ) => Write( "warn", text );
		public void Error( string text ) => Write( "error", text );
		void Write( string level, string text ) => _e.Notify( "log.write", new JsonObject { ["level"] = level, ["text"] = text } );
	}

	public sealed class SceneApi
	{
		readonly EditorApi _e;
		internal SceneApi( EditorApi e ) { _e = e; }

		/// <summary>Every entity of the scene. Needs <c>scene.read</c>.</summary>
		public async Task<IReadOnlyList<EntityInfo>> Entities()
		{
			var r = await _e.Request( "scene.entities" ).ConfigureAwait( false );
			var list = new List<EntityInfo>();
			if ( r?["entities"] is JsonArray a )
				foreach ( var e in a )
				{
					if ( e is not JsonObject o ) continue;
					var comps = new List<string>();
					if ( o["components"] is JsonArray ca ) foreach ( var c in ca ) comps.Add( Wire.Str( c ) );
					list.Add( new EntityInfo( new EntityId( o["id"] ), Wire.Str( o["name"] ), comps ) );
				}
			return list;
		}

		/// <summary>One entity with its position and component fields. Needs <c>scene.read</c>.</summary>
		public async Task<Entity> Get( EntityId entity )
		{
			var r = await _e.Request( "scene.get", new JsonObject { ["entity"] = entity.ToNode() } ).ConfigureAwait( false ) as JsonObject
				?? throw new BusException( "not-found", "scene.get returned nothing" );
			var pos = new double[3];
			if ( r["position"] is JsonArray p ) for ( int i = 0; i < 3 && i < p.Count; i++ ) pos[i] = Wire.Num( p[i] );
			return new Entity( new EntityId( r["id"] ), Wire.Str( r["name"] ), pos, r["components"]?.DeepClone() as JsonObject ?? new JsonObject() );
		}

		/// <summary>Renames an entity. Needs <c>scene.write</c>. One undoable step.</summary>
		public Task SetName( EntityId entity, string name ) => Set( entity, name: name );

		/// <summary>Moves an entity. Needs <c>scene.write</c>.</summary>
		public Task SetPosition( EntityId entity, double x, double y, double z ) => Set( entity, position: new[] { x, y, z } );

		/// <summary>Sets a component's field. Needs <c>scene.write</c>.</summary>
		public Task SetField( EntityId entity, string component, string field, object? value ) => Set( entity, component: component, field: field, value: value );

		/// <summary><c>scene.set</c> with any of its optional members.</summary>
		public Task Set( EntityId entity, string? name = null, double[]? position = null, string? component = null, string? field = null, object? value = null )
		{
			var p = new JsonObject { ["entity"] = entity.ToNode() };
			if ( name != null ) p["name"] = name;
			if ( position != null ) p["position"] = new JsonArray( position[0], position[1], position[2] );
			if ( component != null ) p["component"] = component;
			if ( field != null ) { p["field"] = field; p["value"] = _e._plugin.ToNode( value ); }
			return _e.Request( "scene.set", p );
		}
	}

	public sealed class SelectionApi
	{
		readonly EditorApi _e;
		internal SelectionApi( EditorApi e ) { _e = e; }

		public async Task<IReadOnlyList<EntityId>> Get()
		{
			var r = await _e.Request( "selection.get" ).ConfigureAwait( false );
			var list = new List<EntityId>();
			if ( r?["entities"] is JsonArray a ) foreach ( var e in a ) list.Add( new EntityId( e ) );
			return list;
		}

		public Task Set( params EntityId[] entities ) => Set( (IEnumerable<EntityId>)entities );

		public Task Set( IEnumerable<EntityId> entities )
		{
			var a = new JsonArray();
			foreach ( var e in entities ) a.Add( e.ToNode() );
			return _e.Request( "selection.set", new JsonObject { ["entities"] = a } );
		}
	}

	public sealed class CommandsApi
	{
		readonly EditorApi _e;
		internal CommandsApi( EditorApi e ) { _e = e; }
		/// <summary>Runs any command of the editor or of a plugin by its id.</summary>
		public Task Run( string command ) => _e.Request( "commands.run", new JsonObject { ["command"] = command } );
	}
}
