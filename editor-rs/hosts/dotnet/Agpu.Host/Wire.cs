using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Agpu.Host;

/// <summary>
/// Framing: one UTF-8 JSON object per line, in on stdin, out on stdout. The only place that knows; a socket or
/// MessagePack transport replaces these two functions.
/// </summary>
static class Wire
{
	static readonly Stream In = Console.OpenStandardInput();
	static readonly Stream Out = Console.OpenStandardOutput();
	static readonly StreamReader Reader = new( In, new UTF8Encoding( false ), false, 1 << 16 );
	static readonly JsonSerializerOptions Options = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
	static readonly object WriteLock = new();
	static readonly bool Trace = Environment.GetEnvironmentVariable( "AGPU_BUS_TRACE" ) == "1";

	/// <summary>The next message, or null at end of input. Lines that are not JSON objects are logged and skipped.</summary>
	public static JsonObject? Read()
	{
		while ( true )
		{
			var line = Reader.ReadLine();
			if ( line == null ) return null;
			if ( line.Length == 0 ) continue;
			if ( Trace ) Console.Error.WriteLine( $"[dotnet host] <- {line}" );
			try
			{
				if ( JsonNode.Parse( line ) is JsonObject o ) return o;
			}
			catch ( JsonException e ) { Program.Log( $"not JSON: {e.Message}" ); continue; }
			Program.Log( "a message must be a JSON object" );
		}
	}

	/// <summary>Sends one message. Safe from any thread.</summary>
	public static void Write( JsonObject message )
	{
		var text = message.ToJsonString( Options );
		if ( Trace ) Console.Error.WriteLine( $"[dotnet host] -> {text}" );
		var bytes = new byte[Encoding.UTF8.GetByteCount( text ) + 1];
		Encoding.UTF8.GetBytes( text, bytes );
		bytes[^1] = (byte)'\n';
		lock ( WriteLock )
		{
			Out.Write( bytes );
			Out.Flush();
		}
	}
}
