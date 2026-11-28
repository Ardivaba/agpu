public class CounterState { public int Count; public string Note = ""; }

public class Counter : Plugin<CounterState>          // State survives a hot reload: the SDK serialises it
{
    public override async Task Start()               // Editor is available from here on
    {
        await Subscribe( "scene.changed", _ => Editor.Invalidate( "main" ) );
    }

    public override async Task<Node> RenderAsync( string view )   // or the synchronous Render( view )
    {
        var entities = await Editor.Scene.Entities();
        return Column(
            Text( "Counter" ).Title(),
            Text( $"count: {State.Count}" ),
            Button( "inc", "+1" ).OnClick( () => State.Count++ ),
            Field( "note", State.Note ).Label( "note" ).OnChange( text => State.Note = text ),
            List( "entities", entities.Select( e => e.Name ) )
                .OnSelect( async i => await Editor.Selection.Set( entities[i].Id ) ) );
    }

    [Command( "counter.reset" )]
    void Reset() { State.Count = 0; Editor.Invalidate( "main" ); }

    [Service( "counter" )]                           // counter.add {by: 2} -> {count: N}
    object Add( int by ) => new { count = State.Count += by };
}
