public class NotesPlugin : Plugin
{
    public override Task Start() { Source( new Notes() ); return Task.CompletedTask; }
}

sealed class Notes : Source
{
    public override string Kind => "notes";                          // unique among running plugins
    public override string Title => "Folder of notes";
    public override IReadOnlyList<string> Locations => ["folder"];   // what a location is: "folder", "file:.zip", "url"

    public override void Open( Session session )                     // optional: check the location, say what it is
    {
        if ( !Directory.Exists( session.Location ) ) throw new BusException( "unavailable", $"{session.Location} is not a folder" );
        session.License = License.CC0;                               // or new License( "CC-BY-4.0", Attribution: "..." )
    }

    public override IEnumerable<Item> Items( Session session ) =>    // every item; the id must be stable across opens and machines
        Directory.GetFiles( session.Location, "*.txt" ).Order()
            .Select( file => new Item( Path.GetFileName( file ), size: new FileInfo( file ).Length, thumbnail: false ) );

    public override Fetched FetchItem( Session session, Item item, string into, Job job )   // write the raw file under `into`
    {
        var target = job.Wrote( Path.Combine( into, item.Id ) );
        File.Copy( Path.Combine( session.Location, item.Id ), target, overwrite: true );
        return target;
    }
}
