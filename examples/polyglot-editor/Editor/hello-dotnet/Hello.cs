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
		// Both views draw the scene: draw them again when it changes, when the selection changes, when it is saved.
		await Subscribe( Topics.SceneChanged, _ => Editor.InvalidateAll() );
		await Subscribe( Topics.SelectionChanged, _ => Editor.InvalidateAll() );
		await Subscribe( Topics.SceneSaved, _ => Editor.InvalidateAll() );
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
		if ( view == "components" ) return await Components();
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

	// ---- The second view: the selected entity's components, with the v0.1 scene methods and nodes ----

	static readonly Dictionary<string, string> RunsColor = new() { ["GPU"] = "green", ["CPU"] = "blue", ["Mixed"] = "purple" };

	async Task<Node> Components()
	{
		var scene = Editor.Scene;
		var rows = new List<Node?>();
		try
		{
			var dirty = await scene.IsDirty();
			var selected = await Editor.Selection.Get();
			rows.Add( Row(
				Text( "Components (.NET)" ).Title(),
				Spacer(),
				dirty.Dirty ? Badge( $"{dirty.UnsavedEdits} unsaved", "yellow" ) : Badge( "saved", "green" ),
				Button( "save", "Save" ).Ghost().OnClick( async () => { await scene.Save(); } ) ).Gap( 6 ) );
			if ( selected.Count == 0 )
			{
				rows.Add( Value( "Entity", "none selected" ).Dim() );
				return Column( rows ).Gap( 6 );
			}
			var entity = selected[0];
			rows.Add( Value( "Entity", ( await scene.Get( entity ) ).Name ) );
			foreach ( var c in await scene.Components( entity ) )
			{
				var index = c.Index;
				var fields = new List<Node?>();
				foreach ( var (field, value) in c.Values )
					fields.Add( ValueRow( entity, index, field, value ) );
				fields.Add( Button( $"c{index}.remove", "Remove" ).Danger().OnClick( () => scene.RemoveComponent( entity, index ) ) );
				rows.Add( Section( $"c{index}", c.Title is { Length: > 0 } title ? title : c.Type, fields ).Header(
					Badge( c.Runs, RunsColor.GetValueOrDefault( c.Runs, "gray" ) ),
					Toggle( $"c{index}.enabled", "", c.Enabled ).OnChange( on => scene.SetComponent( entity, index, "enabled", on ) ) ) );
			}
			var types = await scene.ComponentTypes();
			rows.Add( Picker( "add", "Add component", types.Select( t => Option( t.Type, t.Title is { Length: > 0 } title ? title : t.Type,
					detail: t.Category, badge: t.Runs, color: RunsColor.GetValueOrDefault( t.Runs ) ) ) )
				.Placeholder( "Search components" ).OnChange( async type => { await scene.AddComponent( entity, type ); } ) );
		}
		catch ( BusException e )
		{
			rows.Add( Value( "Scene", $"{e.Code}: {e.Message}" ).Warn() );
		}
		return Column( rows ).Gap( 6 );
	}

	/// <summary>One value of a component: a toggle, number, vector / colour or field by its JSON type.</summary>
	Node ValueRow( EntityId entity, int index, string field, JsonNode? value )
	{
		var id = $"c{index}.{field}";
		Task Change( object? changed ) => Editor.Scene.SetComponent( entity, index, field, changed );
		var kind = value?.GetValueKind();
		if ( kind is System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False )
			return Toggle( id, field, value!.GetValue<bool>() ).OnChange( on => Change( on ) );
		if ( kind == System.Text.Json.JsonValueKind.Number )
			return Number( id, value!.GetValue<double>() ).Label( field ).OnChange( n => Change( n ) );
		if ( kind == System.Text.Json.JsonValueKind.String )
			return Field( id, value!.GetValue<string>() ).Label( field ).OnChange( text => Change( text ) );
		if ( value is JsonArray a && a.Count is >= 2 and <= 4 && a.All( n => n?.GetValueKind() == System.Text.Json.JsonValueKind.Number ) )
		{
			var numbers = a.Select( n => n!.GetValue<double>() ).ToArray();
			var node = field.Contains( "color", StringComparison.OrdinalIgnoreCase ) ? Color( id, numbers ) : Vector( id, numbers );
			return node.Label( field ).OnChange( changed => Change( changed ) );
		}
		return Value( field, value?.ToJsonString() ?? "null" );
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
