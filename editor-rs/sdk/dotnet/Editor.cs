using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Agpu.Editor.Hosting;

namespace Agpu.Editor;

/// <summary>An error answered over the bus. <see cref="Code"/> is one of the protocol's error codes:
/// unknown-method, bad-params, not-found, denied, plugin-error, timeout, unavailable, cancelled.</summary>
public class BusException : Exception
{
	public string Code { get; }
	public BusException( string code, string message ) : base( message ) { Code = code; }
}

/// <summary>The editor's own topics (<c>Subscribe</c>); plugin topics are anything containing a <c>/</c>.</summary>
public static class Topics
{
	/// <summary><see cref="Agpu.Editor.SceneChanged"/>: <c>{entity, plugin, what}</c>.</summary>
	public const string SceneChanged = "scene.changed";
	/// <summary><see cref="Agpu.Editor.SelectionChanged"/>: <c>{entities: [id]}</c>.</summary>
	public const string SelectionChanged = "selection.changed";
	/// <summary><see cref="Agpu.Editor.SceneSaved"/>: <c>{path, plugin?}</c>.</summary>
	public const string SceneSaved = "scene.saved";
	/// <summary><see cref="Agpu.Editor.AssetsChanged"/>: <c>{changes: [{path, kind}], total}</c>.</summary>
	public const string AssetsChanged = "assets.changed";
	/// <summary><see cref="Agpu.Editor.AssetsProgress"/>, from the asset registry: <c>{op, source, item?, stage, done, total, message?}</c>.</summary>
	public const string AssetsProgress = "assets/progress";
}

/// <summary>An entity's id. The editor chooses its JSON form (a number or a string); plugins pass it back as it came.</summary>
[JsonConverter( typeof( EntityIdConverter ) )]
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

sealed class EntityIdConverter : JsonConverter<EntityId>
{
	public override EntityId Read( ref Utf8JsonReader reader, Type type, JsonSerializerOptions options ) => new( JsonNode.Parse( ref reader ) );
	public override void Write( Utf8JsonWriter writer, EntityId value, JsonSerializerOptions options )
	{
		if ( value.ToNode() is { } n ) n.WriteTo( writer ); else writer.WriteNullValue();
	}
}

/// <summary>
/// Which component of an entity: its index in the entity's list, or its type with an ordinal (which instance of that
/// type, 0 = the first). An <c>int</c> and a <c>string</c> convert by themselves: <c>SetComponent( e, 0, ... )</c>,
/// <c>SetComponent( e, "Spinner", ... )</c>, <c>Component.Of( "Spinner", 1 )</c>.
/// </summary>
public readonly struct Component
{
	public int? Index { get; }
	public string? Type { get; }
	public int Ordinal { get; }
	Component( int? index, string? type, int ordinal ) { Index = index; Type = type; Ordinal = ordinal; }
	public static Component At( int index ) => new( index, null, 0 );
	public static Component Of( string type, int ordinal = 0 ) => new( null, type, ordinal );
	public static implicit operator Component( int index ) => At( index );
	public static implicit operator Component( string type ) => Of( type );

	internal JsonObject Into( JsonObject p )
	{
		if ( Index is { } i ) p["index"] = i;
		else if ( Type != null )
		{
			p["type"] = Type;
			if ( Ordinal != 0 ) p["ordinal"] = Ordinal;
		}
		else throw new BusException( "bad-params", "component: an index or a type name is needed" );
		return p;
	}
}

/// <summary>One row of <c>scene.entities</c>.</summary>
public sealed record EntityInfo( EntityId Id, string Name, IReadOnlyList<string> Components );

/// <summary>The answer of <c>scene.get</c>. <see cref="Components"/> keeps the first component of each type;
/// <see cref="List"/> (v0.1) has every component in order. <see cref="Raw"/> is the whole answer.</summary>
public sealed record Entity( EntityId Id, string Name, double[] Position, JsonObject Components )
{
	public double[]? Rotation { get; init; }
	public double[]? Scale { get; init; }
	public string? Mesh { get; init; }
	public string? Material { get; init; }
	public bool Visible { get; init; } = true;
	public IReadOnlyList<ComponentInfo> List { get; init; } = [];
	public JsonObject Raw { get; init; } = new();

	/// <summary>A component's field, or null: <c>entity.Field( "Spinner", "Speed" )</c>.</summary>
	public JsonNode? Field( string component, string field ) => Components[component]?[field];
}

/// <summary>One component of an entity (<c>scene.components</c>). <see cref="Runs"/>: GPU, CPU, Mixed or ?.
/// <see cref="Values"/>: the authored values, the type's default where nothing is authored.</summary>
public sealed record ComponentInfo( int Index, string Type, int Ordinal, bool Enabled, string Title, string Runs, JsonObject Values, JsonObject Raw )
{
	internal static ComponentInfo From( JsonObject o ) => new(
		(int)Wire.Num( o["index"] ), Wire.Str( o["type"] ), (int)Wire.Num( o["ordinal"] ),
		o["enabled"] == null || Wire.Bool( o["enabled"] ), Wire.StrOrNull( o["title"] ) ?? Wire.Str( o["type"] ),
		Wire.StrOrNull( o["runs"] ) ?? "?", o["values"] as JsonObject ?? new JsonObject(), o );
}

/// <summary>One field of a component type. <see cref="Kind"/>: property or state.</summary>
public sealed record FieldInfo( string Name, string Type, string Kind, JsonNode? Default, string Title, double? Min, double? Max, double? Step,
	bool Color, string? Group, string? Description, JsonObject Raw )
{
	internal static FieldInfo From( JsonObject o ) => new(
		Wire.Str( o["name"] ), Wire.Str( o["type"] ), Wire.StrOrNull( o["kind"] ) ?? "property", o["default"],
		Wire.StrOrNull( o["title"] ) ?? Wire.Str( o["name"] ), Wire.NumOrNull( o["min"] ), Wire.NumOrNull( o["max"] ), Wire.NumOrNull( o["step"] ),
		Wire.Bool( o["color"] ), Wire.StrOrNull( o["group"] ), Wire.StrOrNull( o["description"] ), o );
}

/// <summary>A component type of the project (<c>scene.componentTypes</c>).</summary>
public sealed record ComponentType( string Type, string Title, string Category, string Runs, string Description, string File,
	IReadOnlyList<string> Events, IReadOnlyList<FieldInfo> Fields, JsonObject Raw )
{
	internal static ComponentType From( JsonObject o )
	{
		var fields = new List<FieldInfo>();
		if ( o["fields"] is JsonArray a ) foreach ( var f in a ) if ( f is JsonObject fo ) fields.Add( FieldInfo.From( fo ) );
		var events = new List<string>();
		if ( o["events"] is JsonArray ea ) foreach ( var e in ea ) events.Add( e is JsonObject eo ? Wire.Str( eo["name"] ) : Wire.Str( e ) );
		return new( Wire.Str( o["type"] ), Wire.StrOrNull( o["title"] ) ?? Wire.Str( o["type"] ), Wire.StrOrNull( o["category"] ) ?? "",
			Wire.StrOrNull( o["runs"] ) ?? "?", Wire.StrOrNull( o["description"] ) ?? "", Wire.StrOrNull( o["file"] ) ?? "", events, fields, o );
	}
}

/// <summary>The answer of <c>scene.save</c>: <see cref="Saved"/> is false when the file already says the same.</summary>
public sealed record SaveResult( bool Saved, string? Path, JsonObject Raw );

/// <summary>The answer of <c>scene.isDirty</c>.</summary>
public sealed record DirtyState( bool Dirty, int UnsavedEdits, bool ReadOnly, JsonObject Raw );

/// <summary>One file of the project as the asset browser sees it (<c>assets.list</c>, <c>assets.get</c>).
/// <see cref="Raw"/> has everything else <c>assets.get</c> answers (<c>usedByList</c>, <c>scene</c>, <c>component</c>, ...).</summary>
public sealed record AssetEntry( string Path, string Name, string Type, long Size, double Modified, int UsedBy, string? Runs, string? Title, JsonObject Raw )
{
	internal static AssetEntry From( JsonObject o ) => new(
		Wire.Str( o["path"] ), Wire.Str( o["name"] ), Wire.Str( o["type"] ), Wire.Long( o["size"] ), Wire.Num( o["modified"] ),
		(int)Wire.Num( o["usedBy"] ), Wire.StrOrNull( o["runs"] ), Wire.StrOrNull( o["title"] ), o );
}

/// <summary>The answer of <c>assets.list</c>: at most <c>limit</c> entries, and how many there are in all.</summary>
public sealed record AssetList( IReadOnlyList<AssetEntry> Assets, int Total, JsonObject Raw );

/// <summary>Payload of <see cref="Topics.SceneChanged"/>.</summary>
public sealed record SceneChanged( EntityId Entity, string? Plugin, string? What );
/// <summary>Payload of <see cref="Topics.SelectionChanged"/>.</summary>
public sealed record SelectionChanged( IReadOnlyList<EntityId> Entities );
/// <summary>Payload of <see cref="Topics.SceneSaved"/>.</summary>
public sealed record SceneSaved( string Path, string? Plugin );
/// <summary>One entry of <see cref="AssetsChanged"/>: <see cref="Kind"/> is added, modified or removed.</summary>
public sealed record AssetChange( string Path, string Kind );
/// <summary>Payload of <see cref="Topics.AssetsChanged"/>.</summary>
public sealed record AssetsChanged( IReadOnlyList<AssetChange> Changes, int Total );
/// <summary>Payload of <see cref="Topics.AssetsProgress"/>.</summary>
public sealed record AssetsProgress( string Op, string Source, string? Item, string Stage, double Done, double Total, string? Message );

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
		Assets = new AssetsApi( this );
	}

	public LogApi Log { get; }
	public SceneApi Scene { get; }
	public SelectionApi Selection { get; }
	public CommandsApi Commands { get; }
	/// <summary>The project's files as the asset browser sees them (v0.1). Needs <c>assets.read</c>.</summary>
	public AssetsApi Assets { get; }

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

	/// <summary>
	/// Calls a method of another plugin that may answer <c>{pending: true, job}</c> (an asset source's <c>fetch</c>, an
	/// importer's <c>import</c>) and waits for its result as the registry does: polls until it is done. With
	/// <paramref name="job"/> (the job this code itself runs in) the other side's progress is passed on and a cancel
	/// is forwarded.
	/// </summary>
	public async Task<JsonNode?> CallJob( string service, string method, object? @params = null, Job? job = null, double timeoutSeconds = 600 )
	{
		var answer = await Call( service, method, @params ).ConfigureAwait( false );
		if ( answer is not JsonObject first || !Wire.Bool( first["pending"] ) ) return answer;
		var theirs = first["job"]?.DeepClone();
		var started = DateTime.UtcNow;
		var pause = 100;
		async Task Stop()
		{
			try { await Call( service, "cancel", new JsonObject { ["job"] = theirs?.DeepClone() } ).ConfigureAwait( false ); }
			catch ( BusException ) { }
		}
		while ( true )
		{
			if ( job is { Cancelled: true } )
			{
				await Stop().ConfigureAwait( false );
				throw new BusException( "cancelled", "the job was cancelled" );
			}
			var waited = ( DateTime.UtcNow - started ).TotalSeconds;
			if ( waited > timeoutSeconds )
			{
				await Stop().ConfigureAwait( false );
				throw new BusException( "timeout", $"{service}.{method} did not finish in {timeoutSeconds.ToString( CultureInfo.InvariantCulture )} s" );
			}
			await Task.Delay( pause ).ConfigureAwait( false );
			if ( waited > 2 ) pause = 500;
			var polled = await Call( service, "poll", new JsonObject { ["job"] = theirs?.DeepClone() } ).ConfigureAwait( false ) as JsonObject;
			if ( polled == null ) continue;
			if ( Wire.Bool( polled["done"] ) )
			{
				var result = polled["result"];
				polled.Remove( "result" );
				return result;
			}
			if ( job != null && polled["progress"] is JsonObject progress )
				job.Report( Wire.Num( progress["done"] ), Wire.Num( progress["total"] ), Wire.StrOrNull( progress["message"] ) );
		}
	}

	/// <summary>Publishes to a topic. Plugin topics contain a <c>/</c>.</summary>
	public void Publish( string topic, object? data = null ) =>
		Notify( "bus.publish", new JsonObject { ["topic"] = topic, ["data"] = _plugin.ToNode( data ) } );

	/// <summary>Subscribes to a topic (one of <see cref="Topics"/>, or a plugin topic).</summary>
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

	/// <summary>Subscribes with the payload read into a type: <c>Subscribe&lt;SceneSaved&gt;( Topics.SceneSaved, saved => ... )</c>.</summary>
	public Task Subscribe<T>( string topic, Action<T> handler ) =>
		Subscribe( topic, d => { if ( d != null && d.Deserialize<T>( _plugin.Json ) is { } data ) handler( data ); return Task.CompletedTask; } );

	/// <summary>Asks the editor to render a view again.</summary>
	public void Invalidate( string view = "main" ) => Notify( "ui.invalidate", new JsonObject { ["view"] = view } );

	/// <summary>Asks the editor to render every view of the plugin again (the views listed in plugin.json).</summary>
	public void InvalidateAll()
	{
		if ( _plugin.Manifest["views"] is JsonArray views )
			foreach ( var v in views )
				if ( Wire.StrOrNull( v?["id"] ) is { } id ) Invalidate( id );
	}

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

	async Task<JsonObject> Object( string method, JsonObject? @params = null ) =>
		await Request( method, @params ).ConfigureAwait( false ) as JsonObject ?? new JsonObject();

	public sealed class LogApi
	{
		readonly EditorApi _e;
		internal LogApi( EditorApi e ) { _e = e; }
		public void Info( string text ) => Write( "info", text );
		public void Warn( string text ) => Write( "warn", text );
		public void Error( string text ) => Write( "error", text );
		void Write( string level, string text ) => _e.Notify( "log.write", new JsonObject { ["level"] = level, ["text"] = text } );
	}

	/// <summary>Needs <c>scene.read</c> (<c>scene.write</c> for everything that edits) in plugin.json. Every edit is one
	/// undo step, applies to the running game and stays unsaved until <see cref="Save"/>.</summary>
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

		/// <summary>One entity with its transform and component fields. Needs <c>scene.read</c>.</summary>
		public async Task<Entity> Get( EntityId entity )
		{
			var r = await _e.Request( "scene.get", new JsonObject { ["entity"] = entity.ToNode() } ).ConfigureAwait( false ) as JsonObject
				?? throw new BusException( "not-found", "scene.get returned nothing" );
			var pos = new double[3];
			if ( r["position"] is JsonArray p ) for ( int i = 0; i < 3 && i < p.Count; i++ ) pos[i] = Wire.Num( p[i] );
			var list = new List<ComponentInfo>();
			if ( r["list"] is JsonArray la ) foreach ( var c in la ) if ( c is JsonObject co ) list.Add( ComponentInfo.From( co ) );
			return new Entity( new EntityId( r["id"] ), Wire.Str( r["name"] ), pos, r["components"] as JsonObject ?? new JsonObject() )
			{
				Rotation = r["rotation"] is JsonArray ? Wire.Doubles( r["rotation"] ) : null,
				Scale = r["scale"] is JsonArray ? Wire.Doubles( r["scale"] ) : null,
				Mesh = Wire.StrOrNull( r["mesh"] ),
				Material = Wire.StrOrNull( r["material"] ),
				Visible = r["visible"] == null || Wire.Bool( r["visible"] ),
				List = list,
				Raw = r,
			};
		}

		/// <summary>Renames an entity. Needs <c>scene.write</c>. One undoable step.</summary>
		public Task SetName( EntityId entity, string name ) => Set( entity, name: name );

		/// <summary>Moves an entity. Needs <c>scene.write</c>.</summary>
		public Task SetPosition( EntityId entity, double x, double y, double z ) => Set( entity, position: new[] { x, y, z } );

		/// <summary>Sets a component's field. Needs <c>scene.write</c>.</summary>
		public Task SetField( EntityId entity, string component, string field, object? value ) => Set( entity, component: component, field: field, value: value );

		/// <summary><c>scene.set</c> with any of its optional members. <paramref name="ordinal"/>: which instance of the component's type.</summary>
		public Task Set( EntityId entity, string? name = null, double[]? position = null, string? component = null, string? field = null, object? value = null, int? ordinal = null )
		{
			var p = new JsonObject { ["entity"] = entity.ToNode() };
			if ( name != null ) p["name"] = name;
			if ( position != null ) p["position"] = Wire.Numbers( position );
			if ( component != null ) p["component"] = component;
			if ( ordinal is { } o ) p["ordinal"] = o;
			if ( field != null ) { p["field"] = field; p["value"] = _e._plugin.ToNode( value ); }
			return _e.Request( "scene.set", p );
		}

		/// <summary>Every component of an entity, in order (v0.1).</summary>
		public async Task<IReadOnlyList<ComponentInfo>> Components( EntityId entity )
		{
			var r = await _e.Object( "scene.components", new JsonObject { ["entity"] = entity.ToNode() } ).ConfigureAwait( false );
			var list = new List<ComponentInfo>();
			if ( r["components"] is JsonArray a ) foreach ( var c in a ) if ( c is JsonObject o ) list.Add( ComponentInfo.From( o ) );
			return list;
		}

		/// <summary>Every component type of the project (v0.1).</summary>
		public async Task<IReadOnlyList<ComponentType>> ComponentTypes()
		{
			var r = await _e.Object( "scene.componentTypes" ).ConfigureAwait( false );
			var list = new List<ComponentType>();
			if ( r["types"] is JsonArray a ) foreach ( var t in a ) if ( t is JsonObject o ) list.Add( ComponentType.From( o ) );
			return list;
		}

		/// <summary>Adds a component (v0.1); returns its index in the entity's list. <paramref name="values"/>: an object
		/// or a JsonObject of property values.</summary>
		public async Task<int> AddComponent( EntityId entity, string type, object? values = null, int? index = null )
		{
			var p = new JsonObject { ["entity"] = entity.ToNode(), ["type"] = type };
			if ( values != null ) p["values"] = _e._plugin.ToValues( values );
			if ( index is { } i ) p["index"] = i;
			return (int)Wire.Num( ( await _e.Object( "scene.addComponent", p ).ConfigureAwait( false ) )["index"] );
		}

		/// <summary>Removes a component (v0.1): by index, or by type (<c>Component.Of( type, ordinal )</c>).</summary>
		public Task RemoveComponent( EntityId entity, Component component ) =>
			_e.Request( "scene.removeComponent", component.Into( new JsonObject { ["entity"] = entity.ToNode() } ) );

		/// <summary>Sets one field of a component (v0.1): <c>SetComponent( 3, "Spinner", "Speed", 480 )</c>. The field
		/// <c>enabled</c> turns the component on / off.</summary>
		public Task SetComponent( EntityId entity, Component component, string field, object? value )
		{
			var p = component.Into( new JsonObject { ["entity"] = entity.ToNode() } );
			p["field"] = field;
			p["value"] = _e._plugin.ToNode( value );
			return _e.Request( "scene.setComponent", p );
		}

		/// <summary>Sets several fields at once (v0.1): <c>SetComponent( 3, 0, new { Speed = 1, enabled = false } )</c>.
		/// An anonymous object's member names are sent as written.</summary>
		public Task SetComponent( EntityId entity, Component component, object values )
		{
			var p = component.Into( new JsonObject { ["entity"] = entity.ToNode() } );
			p["values"] = _e._plugin.ToValues( values );
			return _e.Request( "scene.setComponent", p );
		}

		/// <summary>Moves a component within the entity's list (v0.1).</summary>
		public Task MoveComponent( EntityId entity, int index, int to ) =>
			_e.Request( "scene.moveComponent", new JsonObject { ["entity"] = entity.ToNode(), ["index"] = index, ["to"] = to } );

		/// <summary>
		/// Creates an entity (v0.1) and returns its id. <paramref name="mesh"/>: a mesh of the scene or a primitive (box,
		/// sphere, capsule, cylinder, plane); <paramref name="rotation"/>: a quaternion x, y, z, w;
		/// <paramref name="components"/>: objects with a <c>type</c> and the values, e.g. <c>new { type = "Spinner", Speed = 90 }</c>.
		/// </summary>
		public async Task<EntityId> CreateEntity( string? name = null, string? mesh = null, string? material = null, double[]? position = null,
			double[]? rotation = null, double[]? scale = null, IEnumerable<object>? components = null )
		{
			var p = new JsonObject();
			if ( name != null ) p["name"] = name;
			if ( mesh != null ) p["mesh"] = mesh;
			if ( material != null ) p["material"] = material;
			if ( position != null ) p["position"] = Wire.Numbers( position );
			if ( rotation != null ) p["rotation"] = Wire.Numbers( rotation );
			if ( scale != null ) p["scale"] = Wire.Numbers( scale );
			if ( components != null )
			{
				var a = new JsonArray();
				foreach ( var c in components )
					a.Add( _e._plugin.ToValues( c ) );
				p["components"] = a;
			}
			return new EntityId( ( await _e.Object( "scene.createEntity", p ).ConfigureAwait( false ) )["id"] );
		}

		/// <summary>Deletes one entity, or several in one step (v0.1).</summary>
		public Task DeleteEntity( params EntityId[] entities ) => DeleteEntities( entities, entities.Length == 1 );

		/// <summary>Deletes several entities in one step (v0.1).</summary>
		public Task DeleteEntity( IEnumerable<EntityId> entities ) => DeleteEntities( entities, false );

		Task DeleteEntities( IEnumerable<EntityId> entities, bool one )
		{
			if ( one ) return _e.Request( "scene.deleteEntity", new JsonObject { ["entity"] = entities.First().ToNode() } );
			var a = new JsonArray();
			foreach ( var e in entities ) a.Add( e.ToNode() );
			return _e.Request( "scene.deleteEntity", new JsonObject { ["entities"] = a } );
		}

		/// <summary>Copies an entity (v0.1); returns the copy's id.</summary>
		public async Task<EntityId> DuplicateEntity( EntityId entity ) =>
			new( ( await _e.Object( "scene.duplicateEntity", new JsonObject { ["entity"] = entity.ToNode() } ).ConfigureAwait( false ) )["id"] );

		/// <summary>Writes the scene file (v0.1).</summary>
		public async Task<SaveResult> Save()
		{
			var r = await _e.Object( "scene.save" ).ConfigureAwait( false );
			return new SaveResult( Wire.Bool( r["saved"] ), Wire.StrOrNull( r["path"] ), r );
		}

		/// <summary>Whether the scene has unsaved edits (v0.1).</summary>
		public async Task<DirtyState> IsDirty()
		{
			var r = await _e.Object( "scene.isDirty" ).ConfigureAwait( false );
			return new DirtyState( Wire.Bool( r["dirty"] ), (int)Wire.Num( r["unsavedEdits"] ), Wire.Bool( r["readOnly"] ), r );
		}
	}

	public sealed class AssetsApi
	{
		readonly EditorApi _e;
		internal AssetsApi( EditorApi e ) { _e = e; }

		/// <summary>
		/// The project's assets. <paramref name="type"/>: folder scene component model mesh material texture sound shader
		/// plugin font project text other; <paramref name="folder"/>: everything under it; <paramref name="query"/>: words
		/// that must all be in the path.
		/// </summary>
		public async Task<AssetList> List( string? type = null, string? folder = null, string? query = null, int? limit = null, bool? hidden = null )
		{
			var p = new JsonObject();
			if ( type != null ) p["type"] = type;
			if ( folder != null ) p["folder"] = folder;
			if ( query != null ) p["query"] = query;
			if ( limit is { } l ) p["limit"] = l;
			if ( hidden is { } h ) p["hidden"] = h;
			var r = await _e.Object( "assets.list", p ).ConfigureAwait( false );
			var list = new List<AssetEntry>();
			if ( r["assets"] is JsonArray a ) foreach ( var x in a ) if ( x is JsonObject o ) list.Add( AssetEntry.From( o ) );
			return new AssetList( list, (int)Wire.Num( r["total"] ), r );
		}

		/// <summary>One asset by its project-relative path, with its details in <c>Raw</c>. <c>not-found</c> otherwise.</summary>
		public async Task<AssetEntry> Get( string path ) =>
			AssetEntry.From( await _e.Object( "assets.get", new JsonObject { ["path"] = path } ).ConfigureAwait( false ) );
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

		/// <summary>Runs a plugin's command by its id, or one of the editor's own with its arguments after the id:
		/// <c>Run( "component.set", 2, "Spinner", "Speed", 480 )</c> (the same as <c>Run( "component.set 2 Spinner Speed 480" )</c>).</summary>
		public Task Run( string command, params object?[] arguments )
		{
			var parts = new List<string> { command };
			foreach ( var a in arguments ) parts.Add( Argument( a ) );
			return _e.Request( "commands.run", new JsonObject { ["command"] = string.Join( " ", parts ) } );
		}

		string Argument( object? value ) => value switch
		{
			null => "null",
			bool b => b ? "true" : "false",
			string s => s,
			IFormattable f when value is not Enum => f.ToString( null, CultureInfo.InvariantCulture ),
			JsonNode n => n.ToJsonString(),
			System.Collections.IEnumerable => _e._plugin.ToNode( value )!.ToJsonString(),
			_ => value.ToString() ?? "",
		};
	}
}
