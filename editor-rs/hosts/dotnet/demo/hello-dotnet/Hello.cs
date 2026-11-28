using System.Text.Json.Nodes;
using Humanizer;

/// <summary>
/// What survives a hot reload: the SDK serialises this object. Everything but <c>Say</c> is shared with the six other
/// hello plugins (see "Shared" below).
/// </summary>
public class HelloState
{
	public int Count, Resets;
	public string Say = "";
	public string Answer = "", Shouter = "";
	public int Shouts;
}

/// <summary>The demo plugin of the .NET ecosystem (CONTRACT.md, "The demo plugin every ecosystem ships").</summary>
public class Hello : Plugin<HelloState>
{
	IReadOnlyList<EntityInfo> _entities = [];
	int _selected = -1;
	bool _joined;

	public override async Task Start()
	{
		await Subscribe( "scene.changed", _ => Editor.Invalidate( "main" ) );
		await Subscribe( "hello/count", OnCount );
		await Subscribe( "hello/shout", OnShout );
		Editor.Log.Info( $"hello-dotnet started on {System.Runtime.InteropServices.RuntimeInformation.FrameworkDescription}" );
	}

	// ---- Shared: one counter and one shout line for all seven hello plugins, over two bus topics ----
	// hello/count carries {count, resets}, hello/shout carries {text, from, n}. Every plugin keeps the newest value it
	// has seen, in whatever order messages arrive: more resets win, then the higher count; the later shout wins (a tie
	// goes to the greater name). A plugin that hears an older value answers with its own, so one that has just
	// (re)started catches up as soon as it says what it has (on its first draw: from then on it is being listened to).

	void ShareCount() => Editor.Publish( "hello/count", new { count = State.Count, resets = State.Resets } );
	void ShareShout() => Editor.Publish( "hello/shout", new { text = State.Answer, from = State.Shouter, n = State.Shouts } );

	void OnCount( JsonNode? m )
	{
		int resets = (int)m!["resets"]!, count = (int)m["count"]!;
		if ( resets > State.Resets || (resets == State.Resets && count > State.Count) )
		{
			(State.Resets, State.Count) = (resets, count);
			Editor.Invalidate( "main" );
		}
		else if ( resets != State.Resets || count != State.Count )
		{
			ShareCount();   // the sender is behind: tell it
		}
	}

	void OnShout( JsonNode? m )
	{
		int n = (int)m!["n"]!;
		string from = (string)m["from"]!, text = (string)m["text"]!;
		if ( n > State.Shouts || (n == State.Shouts && string.CompareOrdinal( from, State.Shouter ) > 0) )
		{
			(State.Shouts, State.Shouter, State.Answer) = (n, from, text);
			Editor.Invalidate( "main" );
		}
		else if ( n != State.Shouts || from != State.Shouter )
		{
			ShareShout();
		}
	}

	public override async Task<Node> RenderAsync( string view )
	{
		if ( !_joined )
		{
			_joined = true;
			ShareCount();
			ShareShout();
		}
		_entities = await Editor.Scene.Entities();
		return Column(
			Text( "Hello from .NET" ).Title(),
			Text( $"count: {State.Count}" ),
			Button( "inc", "+1" ).OnClick( () => { State.Count++; ShareCount(); } ),
			Field( "say", State.Say ).Label( "say" ).OnChange( text => State.Say = text ),
			Button( "shout", "Shout (via JVM)" ).OnClick( Shout ),
			State.Answer == "" ? null : Text( $"{State.Answer}  · from {State.Shouter}" ).Mono(),
			List( "entities", _entities.Select( e => e.Name ) ).Selected( _selected ).OnSelect( Select ),
			Separator(),
			// One line from a NuGet package: Humanizer.
			Text( $"Humanizer: {"click".ToQuantity( State.Count, ShowQuantityAs.Words )}, the {State.Count.ToOrdinalWords()} state" ).Dim() );
	}

	/// <summary>Asks the next language of the ring to shout the field's text.</summary>
	async Task Shout()
	{
		string text;
		try
		{
			var answer = await Editor.Call( "echo-jvm", "shout", new { text = State.Say } );
			text = (string?)answer?["text"] ?? "";
		}
		catch ( BusException e )
		{
			text = $"echo-jvm: {e.Code}: {e.Message}";
		}
		(State.Answer, State.Shouter, State.Shouts) = (text, ".NET", State.Shouts + 1);
		ShareShout();
	}

	async Task Select( int index )
	{
		if ( index < 0 || index >= _entities.Count ) return;
		_selected = index;
		await Editor.Selection.Set( _entities[index].Id );
	}

	[Command( "hello-dotnet.reset" )]
	void Reset()
	{
		(State.Resets, State.Count) = (State.Resets + 1, 0);   // a reset beats every count made before it
		ShareCount();
		Editor.Invalidate( "main" );
	}

	[Service( "echo-dotnet" )]
	object Shout( string text ) => new { text = $"{text.ToUpperInvariant()} (dotnet)" };
}
