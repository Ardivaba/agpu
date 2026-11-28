/// <summary>A test plugin for the host's driver: slow code, code that throws, calls into a plugin of the same host.</summary>
public class Probe : Plugin
{
	public override Node Render( string view ) => Column( Text( "probe" ) );

	/// <summary>Blocks the plugin's thread: host.ping and other plugins must keep answering.</summary>
	[Service( "probe-dotnet" )]
	object Sleep( int ms )
	{
		Thread.Sleep( ms );
		return new { slept = ms };
	}

	[Service( "probe-dotnet" )]
	object Fail( string text ) => throw new InvalidOperationException( $"probe failed on purpose: {text}" );

	/// <summary>Calls echo-dotnet, a service of another plugin in this same host, and waits with await.</summary>
	[Service( "probe-dotnet" )]
	async Task<object> Relay( string text )
	{
		var answer = await Editor.Call( "echo-dotnet", "shout", new { text } );
		return new { text = $"relayed: {(string?)answer?["text"]}" };
	}

	/// <summary>The same, blocking the plugin's thread until the answer is there.</summary>
	[Service( "probe-dotnet" )]
	object RelayBlocking( string text )
	{
		var answer = Editor.Call( "echo-dotnet", "shout", new { text } ).GetAwaiter().GetResult();
		return new { text = $"relayed blocking: {(string?)answer?["text"]}" };
	}
}
