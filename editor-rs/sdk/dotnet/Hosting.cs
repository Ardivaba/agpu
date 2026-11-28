using System.Reflection;
using System.Runtime.ExceptionServices;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Agpu.Editor.Hosting;

/// <summary>What the extension host gives the SDK: the connection to the editor. Plugin authors don't use this.</summary>
public interface IBusLink
{
	string Project { get; }
	Task<JsonNode?> Request( string method, JsonObject @params );
	void Notify( string method, JsonObject @params );
}

/// <summary>
/// The host's handle on one loaded plugin instance: the protocol's plugin.* calls as methods. Holds no static state,
/// so dropping it (and the plugin's AssemblyLoadContext) frees the plugin's code.
/// </summary>
public sealed class PluginBinding
{
	public Plugin Plugin { get; }
	readonly Dictionary<string, Dictionary<(string id, string kind), NodeHandler>> _handlers = new();

	PluginBinding( Plugin plugin ) { Plugin = plugin; }

	/// <summary>Creates the plugin (its constructor runs here) and wires it to the editor. Call <see cref="Start"/> next.</summary>
	public static PluginBinding Create( Type type, string id, string directory, JsonObject manifest, IBusLink link )
	{
		Plugin plugin;
		try { plugin = (Plugin)Activator.CreateInstance( type )!; }
		catch ( TargetInvocationException e ) when ( e.InnerException != null ) { ExceptionDispatchInfo.Capture( e.InnerException ).Throw(); throw; }
		plugin.Id = id;
		plugin.Directory = directory;
		plugin.Manifest = manifest;
		plugin.ProjectDir = link.Project;
		plugin.Editor = new EditorApi( link, plugin );
		var b = new PluginBinding( plugin );
		b.Scan();
		return b;
	}

	/// <summary>The plugin class of an assembly: the one public, non-abstract class deriving from Plugin (or the one named by <paramref name="entry"/>).</summary>
	public static Type FindPluginType( Assembly assembly, string? entry )
	{
		var found = new List<Type>();
		foreach ( var t in assembly.GetTypes() )
			if ( !t.IsAbstract && typeof( Plugin ).IsAssignableFrom( t ) ) found.Add( t );
		if ( entry != null )
			foreach ( var t in found ) if ( t.FullName == entry || t.Name == entry ) return t;
		if ( found.Count == 1 ) return found[0];
		throw new InvalidOperationException( found.Count == 0
			? $"{assembly.GetName().Name} has no class deriving from Agpu.Editor.Plugin"
			: $"{assembly.GetName().Name} has {found.Count} plugin classes; name one in plugin.json: \"class\": \"<type name>\"" );
	}

	void Scan()
	{
		var plugin = Plugin;
		foreach ( var m in plugin.GetType().GetMethods( BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic ) )
		{
			foreach ( var c in m.GetCustomAttributes<CommandAttribute>() )
				plugin.CommandMap[c.Id] = async () => { await Invoke( m, null ); };
			foreach ( var s in m.GetCustomAttributes<ServiceAttribute>() )
			{
				var name = s.Method ?? char.ToLowerInvariant( m.Name[0] ) + m.Name[1..];
				plugin.ServiceMap[(s.Service, name)] = p => Invoke( m, p );
			}
		}
	}

	async Task<object?> Invoke( MethodInfo m, JsonNode? @params )
	{
		var ps = m.GetParameters();
		var args = new object?[ps.Length];
		for ( int i = 0; i < ps.Length; i++ )
		{
			var p = ps[i];
			JsonNode? v = null;
			bool have = false;
			if ( @params is JsonObject o )
				foreach ( var (k, val) in o )
					if ( string.Equals( k, p.Name, StringComparison.OrdinalIgnoreCase ) ) { v = val; have = true; break; }
			if ( !have && ps.Length == 1 ) { v = @params; have = @params != null; }
			if ( typeof( JsonNode ).IsAssignableFrom( p.ParameterType ) ) args[i] = v;
			else if ( have && v != null )
			{
				try { args[i] = v.Deserialize( p.ParameterType, Plugin.Json ); }
				catch ( JsonException e ) { throw new BusException( "bad-params", $"{m.Name}: parameter '{p.Name}': {e.Message}" ); }
			}
			else if ( p.HasDefaultValue ) args[i] = p.DefaultValue;
			else if ( have && !p.ParameterType.IsValueType ) args[i] = null;
			else throw new BusException( "bad-params", $"{m.Name}: parameter '{p.Name}' is missing" );
		}
		object? r;
		try { r = m.Invoke( Plugin, args ); }
		catch ( TargetInvocationException e ) when ( e.InnerException != null ) { ExceptionDispatchInfo.Capture( e.InnerException ).Throw(); throw; }
		if ( r is Task t )
		{
			await t;
			var rt = t.GetType();
			return rt.IsGenericType && rt.GetProperty( "Result" ) is { } rp && rp.PropertyType.Name != "VoidTaskResult" ? rp.GetValue( t ) : null;
		}
		return r;
	}

	/// <summary>Starts the plugin, then says on the host's log what plugin.json lacks for the sources and importers it registered.</summary>
	public async Task Start()
	{
		await Plugin.Start();
		if ( Plugin.Manifest.Count > 0 ) foreach ( var line in Assets.Missing( Plugin ) )
			Console.Error.WriteLine( $"[agpu] plugin {Plugin.Id}: plugin.json {line}" );
	}

	public void Stop() => Plugin.Stop();

	/// <summary>plugin.render: the tree as JSON; the handlers of its nodes are kept for <see cref="Event"/>.</summary>
	public async Task<JsonNode> Render( string view )
	{
		var node = await Plugin.RenderAsync( view ) ?? throw new InvalidOperationException( $"Render( \"{view}\" ) returned null" );
		var map = new Dictionary<(string, string), NodeHandler>();
		node.CollectHandlers( map );
		_handlers[view] = map;
		return node.ToJson();
	}

	/// <summary>plugin.event.</summary>
	public async Task Event( string view, string id, string kind, JsonNode? value )
	{
		// After a reload the new code has not rendered yet: render once to learn the handlers.
		if ( !_handlers.ContainsKey( view ) ) await Render( view );
		if ( _handlers.TryGetValue( view, out var map ) && map.TryGetValue( (id, kind), out var h ) ) await h( value );
		else if ( Plugin.EventMap.TryGetValue( id, out var on ) ) await on( value );
		else await Plugin.OnEvent( view, id, kind, value );
	}

	/// <summary>plugin.command.</summary>
	public Task Command( string command ) => Plugin.CommandMap.TryGetValue( command, out var run )
		? run()
		: throw new BusException( "not-found", $"plugin '{Plugin.Id}' has no command '{command}'" );

	/// <summary>plugin.call.</summary>
	public async Task<JsonNode?> Call( string service, string method, JsonNode? @params )
	{
		if ( !Plugin.ServiceMap.TryGetValue( (service, method), out var run ) )
			throw new BusException( "not-found", $"plugin '{Plugin.Id}' does not provide {service}.{method}" );
		return Plugin.ToNode( await run( @params ) );
	}

	/// <summary>plugin.notify.</summary>
	public async Task Notify( string topic, JsonNode? data )
	{
		Func<JsonNode?, Task>[] handlers;
		lock ( Plugin.Subscriptions )
		{
			if ( !Plugin.Subscriptions.TryGetValue( topic, out var list ) ) return;
			handlers = list.ToArray();
		}
		foreach ( var h in handlers ) await h( data );
	}

	public JsonNode? SaveState() => Plugin.SaveState();

	public void RestoreState( JsonNode? state ) => Plugin.RestoreState( state );
}
