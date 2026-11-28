using System.Text.Json;

public class ComponentsPanel : Plugin
{
    static readonly Dictionary<string, string> Runs = new() { ["GPU"] = "green", ["CPU"] = "blue", ["Mixed"] = "purple" };

    public override async Task Start()
    {
        foreach ( var topic in new[] { Topics.SceneChanged, Topics.SelectionChanged, Topics.SceneSaved } )
            await Subscribe( topic, _ => Editor.Invalidate( "components" ) );
    }

    public override async Task<Node> RenderAsync( string view )
    {
        var scene = Editor.Scene;
        var dirty = await scene.IsDirty();
        var rows = new List<Node?> { Row(
            Text( "Components" ).Title(),
            Spacer(),
            dirty.Dirty ? Badge( $"{dirty.UnsavedEdits} unsaved", "yellow" ) : Badge( "saved", "green" ),
            Button( "save", "Save" ).Ghost().OnClick( async () => { await scene.Save(); } ) ).Gap( 6 ) };
        var selected = await Editor.Selection.Get();
        if ( selected.Count == 0 )
        {
            rows.Add( Value( "Entity", "none selected" ).Dim() );
            return Column( rows ).Gap( 6 );
        }
        var entity = selected[0];
        foreach ( var c in await scene.Components( entity ) )
        {
            var fields = new List<Node?>();
            foreach ( var (field, value) in c.Values )
                fields.Add( value?.GetValueKind() == JsonValueKind.Number
                    ? Number( $"c{c.Index}.{field}", value.GetValue<double>() ).Label( field ).OnChange( v => scene.SetComponent( entity, c.Index, field, v ) )
                    : Value( field, value?.ToJsonString() ?? "null" ) );
            fields.Add( Button( $"c{c.Index}.remove", "Remove" ).Danger().OnClick( () => scene.RemoveComponent( entity, c.Index ) ) );
            rows.Add( Section( $"c{c.Index}", c.Title, fields ).Header(
                Badge( c.Runs, Runs.GetValueOrDefault( c.Runs, "gray" ) ),
                Toggle( $"c{c.Index}.enabled", "", c.Enabled ).OnChange( on => scene.SetComponent( entity, c.Index, "enabled", on ) ) ) );
        }
        var types = await scene.ComponentTypes();
        rows.Add( Picker( "add", "Add component", types.Select( t => Option( t.Type, t.Title, detail: t.Category, badge: t.Runs ) ) )
            .OnChange( async type => { await scene.AddComponent( entity, type ); } ) );
        return Column( rows ).Gap( 6 );
    }
}
