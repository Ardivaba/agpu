using Humanizer;

/// <summary>What survives a hot reload: the SDK serialises this object.</summary>
public class HelloState
{
	public int Count;
	public string Say = "";
}

/// <summary>The demo plugin of the .NET ecosystem (CONTRACT.md, "The demo plugin every ecosystem ships").</summary>
public class Hello : Plugin<HelloState>
{
	IReadOnlyList<EntityInfo> _entities = [];
	int _selected = -1;
	string _answer = "";

	public override async Task Start()
	{
		await Subscribe( "scene.changed", _ => Editor.Invalidate( "main" ) );
		Editor.Log.Info( $"hello-dotnet started on {System.Runtime.InteropServices.RuntimeInformation.FrameworkDescription}" );
	}

	public override async Task<Node> RenderAsync( string view )
	{
		_entities = await Editor.Scene.Entities();
		return Column(
			Text( "Hello from .NET" ).Title(),
			Text( $"count: {State.Count}" ),
			Button( "inc", "+1" ).OnClick( () => State.Count++ ),
			Field( "say", State.Say ).Label( "say" ).OnChange( text => State.Say = text ),
			Button( "shout", "Shout (via JVM)" ).OnClick( Shout ),
			_answer == "" ? null : Text( _answer ).Mono(),
			List( "entities", _entities.Select( e => e.Name ) ).Selected( _selected ).OnSelect( Select ),
			Separator(),
			// One line from a NuGet package: Humanizer.
			Text( $"Humanizer: {"click".ToQuantity( State.Count, ShowQuantityAs.Words )}, the {State.Count.ToOrdinalWords()} state" ).Dim() );
	}

	/// <summary>Asks the next language of the ring to shout the field's text.</summary>
	async Task Shout()
	{
		try
		{
			var answer = await Editor.Call( "echo-jvm", "shout", new { text = State.Say } );
			_answer = (string?)answer?["text"] ?? "";
		}
		catch ( BusException e )
		{
			_answer = $"echo-jvm: {e.Code}: {e.Message}";
		}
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
		State.Count = 0;
		Editor.Invalidate( "main" );
	}

	[Service( "echo-dotnet" )]
	object Shout( string text ) => new { text = $"{text.ToUpperInvariant()} (dotnet)" };
}
