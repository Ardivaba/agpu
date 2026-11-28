using System.Collections.Concurrent;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.Loader;
using System.Text.Json.Nodes;
using Agpu.Editor;
using Agpu.Editor.Hosting;

namespace Agpu.Host;

/// <summary>
/// One plugin's thread: its code runs here, one piece at a time. It is also the SynchronizationContext of that code,
/// so what follows an <c>await</c> comes back to this thread, and while the plugin waits the thread serves the next
/// call. A plugin that blocks (a long computation, Thread.Sleep) holds up only itself.
/// </summary>
sealed class PluginLoop : SynchronizationContext
{
	readonly BlockingCollection<(SendOrPostCallback call, object? state)> _queue = new();
	readonly Thread _thread;

	public PluginLoop( string name )
	{
		_thread = new Thread( Pump ) { IsBackground = true, Name = $"plugin {name}" };
		_thread.Start();
	}

	void Pump()
	{
		SetSynchronizationContext( this );
		while ( RunNext() ) { }
	}

	/// <summary>One piece of work in a stack frame of its own, so nothing of it (a delegate into a plugin's code) stays
	/// referenced from this thread while it waits for the next piece: that would keep unloaded code in memory.</summary>
	[MethodImpl( MethodImplOptions.NoInlining )]
	bool RunNext()
	{
		if ( !_queue.TryTake( out var work, Timeout.Infinite ) ) return false; // stopped
		try { work.call( work.state ); }
		catch ( Exception e ) { Program.Log( $"{_thread.Name}: unhandled: {e}" ); }
		return true;
	}

	public override void Post( SendOrPostCallback d, object? state )
	{
		try { _queue.Add( (d, state) ); }
		catch ( InvalidOperationException ) { } // stopped
	}

	public override void Send( SendOrPostCallback d, object? state )
	{
		if ( Thread.CurrentThread == _thread ) { d( state ); return; }
		using var done = new ManualResetEventSlim();
		Post( _ => { try { d( state ); } finally { done.Set(); } }, null );
		done.Wait();
	}

	/// <summary>Runs asynchronous work on the plugin's thread; the task ends with its result or its exception.</summary>
	public Task<T> Run<T>( Func<Task<T>> work )
	{
		var tcs = new TaskCompletionSource<T>( TaskCreationOptions.RunContinuationsAsynchronously );
		Post( async _ =>
		{
			try { tcs.SetResult( await work() ); }
			catch ( Exception e ) { tcs.SetException( e ); }
		}, null );
		return tcs.Task;
	}

	public void Stop() => _queue.CompleteAdding();
}

/// <summary>The assemblies of one load of one plugin. Collectible: unloading it frees the plugin's code.</summary>
sealed class PluginContext : AssemblyLoadContext
{
	readonly AssemblyDependencyResolver _resolver;

	public PluginContext( string name, string mainAssemblyPath ) : base( name, isCollectible: true )
	{
		_resolver = new AssemblyDependencyResolver( mainAssemblyPath );
	}

	/// <summary>Loads from memory, so the build can overwrite the files while this version runs.</summary>
	public Assembly LoadFile( string path )
	{
		using var dll = new MemoryStream( File.ReadAllBytes( path ) );
		var pdbPath = Path.ChangeExtension( path, ".pdb" );
		if ( !File.Exists( pdbPath ) ) return LoadFromStream( dll );
		using var pdb = new MemoryStream( File.ReadAllBytes( pdbPath ) );
		return LoadFromStream( dll, pdb );
	}

	protected override Assembly? Load( AssemblyName name )
	{
		// The SDK is the host's copy: one Plugin type for the host and every plugin.
		if ( name.Name == "Agpu.Editor.Sdk" ) return null;
		// The plugin's NuGet packages, as its .deps.json lists them. Anything else is the shared framework.
		var path = _resolver.ResolveAssemblyToPath( name );
		return path == null ? null : LoadFile( path );
	}

	protected override IntPtr LoadUnmanagedDll( string name )
	{
		var path = _resolver.ResolveUnmanagedDllToPath( name );
		return path == null ? IntPtr.Zero : LoadUnmanagedDllFromPath( path );
	}
}

/// <summary>One load of a plugin: its context and the SDK's handle on the instance.</summary>
sealed record Loaded( PluginContext Context, PluginBinding Binding );

/// <summary>A plugin of the project: its folder, its thread and the code currently loaded for it.</summary>
sealed class Slot
{
	public readonly string Id, Dir;
	public readonly JsonObject Manifest;
	public readonly PluginLoop Loop;
	readonly IBusLink _link;
	Loaded? _current;    // answers the calls
	Loaded? _previous;   // the code before the last reload, kept until the new code has taken the state
	string? _error;
	int _generation;

	/// <summary>For the builder: what MSBuild last gave the compiler, and the in-process compiler's caches for this plugin.</summary>
	public CompileInputs? Inputs;
	public object? CompilerCache;
	public readonly object BuildLock = new();

	public Slot( string id, string dir, JsonObject manifest, IBusLink link )
	{
		Id = id; Dir = dir; Manifest = manifest; _link = link;
		Loop = new PluginLoop( id );
	}

	/// <summary>host.init: build if the output is missing or stale, then load. Returns the error text, or null.</summary>
	public async Task<string?> FirstLoad()
	{
		try
		{
			var build = Builder.Build( this, force: false );
			if ( !build.Ok ) return _error = build.Error;
			_current = await Loop.Run( () => Load( build.Assembly ) );
			Builder.WarmUp( this );
			return _error = null;
		}
		catch ( Exception e )
		{
			Program.Log( $"{Id}: {e}" );
			return _error = $"{e.GetType().Name}: {e.Message}";
		}
	}

	/// <summary>Creates a context for the built assembly, the plugin instance in it, and starts it. Runs on the plugin's thread.</summary>
	async Task<Loaded> Load( string assemblyPath )
	{
		var context = new PluginContext( $"{Id}#{++_generation}", assemblyPath );
		try
		{
			var assembly = context.LoadFile( assemblyPath );
			var type = PluginBinding.FindPluginType( assembly, (string?)Manifest["class"] );
			var binding = PluginBinding.Create( type, Id, Dir, Manifest, _link );
			await binding.Start();
			return new Loaded( context, binding );
		}
		catch
		{
			context.Unload();
			throw;
		}
	}

	/// <summary>
	/// plugin.reload: build (off the plugin's thread: the old code keeps answering meanwhile), load the new assembly
	/// beside the old one, then switch. Any failure leaves the old code in place and is reported as ok: false.
	/// </summary>
	public async Task<JsonNode?> Reload()
	{
		var total = Stopwatch.StartNew();
		var build = Builder.Build( this, force: true );
		if ( !build.Ok )
		{
			Program.Log( $"{Id}: reload: build failed after {build.Ms} ms, the old code stays" );
			return new JsonObject { ["ok"] = false, ["error"] = build.Error, ["buildMs"] = build.Ms };
		}
		var swap = Stopwatch.StartNew();
		Loaded fresh;
		try { fresh = await Loop.Run( () => Load( build.Assembly ) ); }
		catch ( Exception e )
		{
			Program.Log( $"{Id}: reload: the new code failed to load, the old code stays: {e}" );
			return new JsonObject { ["ok"] = false, ["error"] = $"{e.GetType().Name}: {e.Message}", ["buildMs"] = build.Ms };
		}
		await Loop.Run( () =>
		{
			Retire( ref _previous );
			_previous = _current;
			_current = fresh;
			_error = null;
			return Task.FromResult( 0 );
		} );
		var swapMs = swap.Elapsed.TotalMilliseconds;
		Program.Log( $"{Id}: reloaded ({build.How}): build {build.Ms} ms, swap {swapMs:0.0} ms, total {total.ElapsedMilliseconds} ms" );
		return new JsonObject { ["ok"] = true, ["buildMs"] = build.Ms, ["swapMs"] = Math.Round( swapMs, 1 ), ["build"] = build.How };
	}

	/// <summary>Every other plugin.* call. Runs on the plugin's thread.</summary>
	public async Task<JsonNode?> Dispatch( string method, JsonObject p )
	{
		var current = _current ?? throw new BusException( "unavailable", $"plugin '{Id}' is not loaded: {_error}" );
		var b = current.Binding;
		if ( method == "plugin.restoreState" )
		{
			var state = p["state"];
			p.Remove( "state" );
			try { b.RestoreState( state ); }
			catch ( Exception e ) when ( _previous != null )
			{
				// The new code cannot take the state: back to the old code, which still has it.
				_current = _previous;
				_previous = null;
				Unload( current, stop: false );
				throw new BusException( "plugin-error", $"restoreState failed, the previous code is back: {e.GetType().Name}: {e.Message}" );
			}
			Retire( ref _previous );
			return null;
		}
		Retire( ref _previous );
		switch ( method )
		{
			case "plugin.render":
				return new JsonObject { ["tree"] = await b.Render( (string?)p["view"] ?? "main" ) };
			case "plugin.event":
				var value = p["value"];
				p.Remove( "value" );
				await b.Event( (string?)p["view"] ?? "main", Need( p, "id" ), Need( p, "kind" ), value );
				return null;
			case "plugin.command":
				await b.Command( Need( p, "command" ) );
				return null;
			case "plugin.call":
				var args = p["params"];
				p.Remove( "params" );
				return await b.Call( Need( p, "service" ), Need( p, "method" ), args );
			case "plugin.notify":
				var data = p["data"];
				p.Remove( "data" );
				await b.Notify( Need( p, "topic" ), data );
				return null;
			case "plugin.saveState":
				return new JsonObject { ["state"] = b.SaveState() };
			default:
				throw new BusException( "unknown-method", $"the dotnet host has no method '{method}'" );
		}
	}

	static string Need( JsonObject p, string name ) =>
		(string?)p[name] ?? throw new BusException( "bad-params", $"'{name}' is missing" );

	void Retire( ref Loaded? loaded )
	{
		if ( loaded == null ) return;
		var l = loaded;
		loaded = null;
		Unload( l, stop: true );
	}

	void Unload( Loaded loaded, bool stop )
	{
		if ( stop )
		{
			try { loaded.Binding.Stop(); }
			catch ( Exception e ) { Program.Log( $"{Id}: Stop: {e.Message}" ); }
		}
		var weak = Detach( loaded );
		ClearJsonCaches();
		// Report whether the old code really left memory; off this thread, after the current call has returned.
		_ = Task.Run( async () =>
		{
			var name = "?";
			// System.Text.Json keeps its accessors for a type for about a second after their last use, so this takes a moment.
			for ( int i = 0; i < 40; i++ )
			{
				await Task.Delay( 250 );
				GC.Collect();
				GC.WaitForPendingFinalizers();
				if ( !weak.IsAlive ) { Program.Log( $"{Id}: the old code is unloaded" ); return; }
				if ( weak.Target is AssemblyLoadContext c ) name = c.Name ?? "?";
			}
			Program.Log( $"{Id}: the old code ({name}) is still referenced after 10 s; it stays in memory" );
		} );
	}

	/// <summary>
	/// System.Text.Json keeps the accessors it generated for a type in static caches, which would keep an unloaded
	/// plugin's types (and so its assemblies) in memory. The runtime's own hot reload clears them through this handler
	/// (it is registered as a MetadataUpdateHandler); we call the same one. Everything is rebuilt on next use.
	/// </summary>
	static void ClearJsonCaches()
	{
		try
		{
			s_clearJson ??= typeof( System.Text.Json.JsonSerializer ).Assembly
				.GetType( "System.Text.Json.JsonSerializerOptionsUpdateHandler" )
				?.GetMethod( "ClearCache", BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic );
			s_clearJson?.Invoke( null, new object?[] { null } );
		}
		catch ( Exception e ) { Program.Log( $"clearing the JSON caches failed (old code may stay in memory): {e.Message}" ); }
	}
	static MethodInfo? s_clearJson;

	[MethodImpl( MethodImplOptions.NoInlining )]
	static WeakReference Detach( Loaded loaded )
	{
		var weak = new WeakReference( loaded.Context );
		loaded.Context.Unload();
		return weak;
	}
}

