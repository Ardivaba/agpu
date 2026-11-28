public class UpperPlugin : Plugin
{
    public override Task Start() { Importer( new Upper() ); return Task.CompletedTask; }
}

sealed class Upper : Importer
{
    public override string Id => "upper";                            // its full name is "<plugin id>/upper"
    public override string Title => "Upper-case text";
    public override IReadOnlyList<string> Formats => ["txt"];        // file extensions, or "<family>.<ext>"
    public override string Produces => "text";                       // the main asset type
    public override string Version => "1";                           // change it and old imports are offered again

    public override ProbeResult Probe( string file, string format ) =>   // optional and cheap: is this a file for me?
        !File.ReadAllBytes( file ).Take( 512 ).Contains( (byte)0 );

    public override void ImportFile( ImportJob job )
    {
        var text = File.ReadAllText( job.File );
        job.Write( ".txt", text.ToUpperInvariant(), type: "text", main: true );   // <into>/<item name>.txt, named in the answer
        if ( text.Length == 0 ) job.Warn( "the file is empty" );
    }
}
