// The .NET extension host of the A&GPU editor. Protocol: ../../../CONTRACT.md, "Bus protocol v0".
//
// One process loads every .NET plugin of a project. Threads:
//   - the reader (the main thread) reads messages, answers host.ping itself, completes the answers to our own
//     requests and hands everything else on; it never runs plugin code and never blocks;
//   - one thread per plugin runs that plugin's code, one call at a time (PluginLoop). An `await` in plugin code
//     gives the thread back, so a plugin waiting for the editor (or for another plugin in this host) can still be
//     called;
//   - builds and host.init run on the thread pool.

using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Agpu.Editor;
using Agpu.Editor.Hosting;

namespace Agpu.Host;

static class Program
{
	public const string SdkVersion = "0.2.0";
	static readonly ConcurrentDictionary<string, Slot> Slots = new();
	static readonly Link Bus = new();

	static int Main()
	{
		// Plugin code that writes to the console must not corrupt the protocol: stdout belongs to the bus.
		Console.SetOut( Console.Error );
		if ( Environment.GetEnvironmentVariable( "AGPU_BUS_PROTOCOL" ) is { } v && v != "0" )
			Log( $"AGPU_BUS_PROTOCOL={v}: this host speaks protocol 0" );

		while ( Wire.Read() is { } message )
		{
			try { Handle( message ); }
			catch ( Exception e ) { Log( $"reader: {e}" ); }
		}
		Builder.StopServers( TimeSpan.FromSeconds( 1.5 ) );
		return 0; // the editor closed our stdin
	}

	public static void Log( string text ) => Console.Error.WriteLine( $"[dotnet host] {text}" );

	static void Handle( JsonObject message )
	{
		var method = (string?)message["method"];
		var id = message["id"]?.GetValue<long>();
		if ( method == null )
		{
			if ( id is { } answered ) Bus.Complete( answered, message );
			return;
		}
		var p = message["params"] as JsonObject ?? new JsonObject();
		message.Remove( "params" );

		switch ( method )
		{
			case "host.ping":
				Reply( id, new JsonObject() );
				return;
			case "host.shutdown":
				foreach ( var s in Slots.Values ) s.Loop.Stop();
				Reply( id, new JsonObject() );
				Builder.StopServers( TimeSpan.FromSeconds( 1.5 ) );
				Environment.Exit( 0 );
				return;
			case "host.init":
				Answer( id, Task.Run( () => Init( p ) ) );
				return;
		}

		if ( !method.StartsWith( "plugin.", StringComparison.Ordinal ) )
		{
			Fail( id, "unknown-method", $"the dotnet host has no method '{method}'" );
			return;
		}
		var pluginId = (string?)p["plugin"];
		if ( pluginId == null || !Slots.TryGetValue( pluginId, out var slot ) )
		{
			Fail( id, "not-found", $"the dotnet host has no plugin '{pluginId}'" );
			return;
		}
		if ( method == "plugin.reload" )
		{
			Answer( id, Task.Run( () => slot.Reload() ) );
			return;
		}
		Answer( id, slot.Loop.Run( () => slot.Dispatch( method, p ) ) );
	}

	static async Task<JsonNode?> Init( JsonObject p )
	{
		var started = Stopwatch.StartNew();
		if ( p["protocol"]?.GetValue<int>() is { } proto && proto != 0 )
			throw new BusException( "bad-params", $"protocol {proto} is not supported (this host speaks 0)" );
		Bus.Project = (string?)p["project"] ?? Environment.GetEnvironmentVariable( "AGPU_PROJECT" ) ?? "";
		var results = new JsonArray();
		foreach ( var entry in p["plugins"] as JsonArray ?? new JsonArray() )
		{
			var id = (string?)entry?["id"] ?? "";
			var dir = (string?)entry?["dir"] ?? "";
			var manifest = entry?["manifest"]?.DeepClone() as JsonObject ?? new JsonObject();
			var slot = Slots.GetOrAdd( id, _ => new Slot( id, dir, manifest, Bus ) );
			var error = await slot.FirstLoad();
			results.Add( error == null
				? new JsonObject { ["id"] = id, ["ok"] = true }
				: new JsonObject { ["id"] = id, ["ok"] = false, ["error"] = error } );
		}
		Log( $"init: {results.Count} plugin(s) in {started.ElapsedMilliseconds} ms" );
		return new JsonObject
		{
			["runtime"] = RuntimeInformation.FrameworkDescription.Replace( ".NET", "dotnet" ),
			["sdk"] = SdkVersion,
			["plugins"] = results,
		};
	}

	/// <summary>Sends the answer to request <paramref name="id"/> when the task ends; a notification (no id) gets none.</summary>
	static void Answer( long? id, Task<JsonNode?> work )
	{
		work.ContinueWith( t =>
		{
			if ( t.IsCompletedSuccessfully ) { Reply( id, t.Result ?? new JsonObject() ); return; }
			var e = t.Exception?.GetBaseException() ?? new Exception( "cancelled" );
			if ( e is BusException b ) Fail( id, b.Code, b.Message );
			else
			{
				Log( e.ToString() );
				Fail( id, "plugin-error", $"{e.GetType().Name}: {e.Message}" );
			}
		}, TaskContinuationOptions.ExecuteSynchronously );
	}

	static void Reply( long? id, JsonNode result )
	{
		if ( id is { } i ) Wire.Write( new JsonObject { ["id"] = i, ["result"] = result } );
	}

	static void Fail( long? id, string code, string message )
	{
		if ( id is { } i ) Wire.Write( new JsonObject { ["id"] = i, ["error"] = new JsonObject { ["code"] = code, ["message"] = message } } );
		else Log( $"{code}: {message}" );
	}
}

/// <summary>Our requests to the editor: ids, and the tasks waiting for their answers.</summary>
sealed class Link : IBusLink
{
	long _next;
	readonly ConcurrentDictionary<long, TaskCompletionSource<JsonNode?>> _pending = new();

	public string Project { get; set; } = "";

	public Task<JsonNode?> Request( string method, JsonObject @params )
	{
		var id = Interlocked.Increment( ref _next );
		// Continuations must not run on the reader thread: it has to keep reading.
		var tcs = new TaskCompletionSource<JsonNode?>( TaskCreationOptions.RunContinuationsAsynchronously );
		_pending[id] = tcs;
		Wire.Write( new JsonObject { ["id"] = id, ["method"] = method, ["params"] = @params } );
		return tcs.Task;
	}

	public void Notify( string method, JsonObject @params ) =>
		Wire.Write( new JsonObject { ["method"] = method, ["params"] = @params } );

	public void Complete( long id, JsonObject message )
	{
		if ( !_pending.TryRemove( id, out var tcs ) ) return;
		if ( message["error"] is JsonObject e )
			tcs.SetException( new BusException( (string?)e["code"] ?? "plugin-error", (string?)e["message"] ?? "error" ) );
		else
		{
			var result = message["result"];
			message.Remove( "result" ); // detach, so the plugin may put it into a tree of its own
			tcs.SetResult( result );
		}
	}
}
