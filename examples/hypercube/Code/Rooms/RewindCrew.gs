/// <summary>
/// Room 4's crew: parallel GPU threads for The Rewind. A GPU# component instance is one thread, and the show alone would
/// walk its 156 bodies one after another every tick, so tools/make-scene.mjs places Count of these (mesh-less,
/// body-less), and each takes every Count-th body: it records the body on the tape, notes its impacts and throws it off a
/// vent while time runs forward, and puts it back on the tape while it runs backwards. It runs after the show
/// ([Order]), which hands out the tick's job (Rewind.Job: JobPart).
/// </summary>
[Title( "Rewind Crew" ), Category( "Hypercube" ), Icon( "engineering" ), Order( 10 )]
public sealed class RewindCrew : GpuComponent
{
	public const int Count = 32;
	[Property, Range( 0, 31 )] public int Index { get; set; }

	protected override void OnFixedUpdate()
	{
		var show = Scene.First<Rewind>();
		if ( !show.IsValid() || !show.Awake || !show.Built || show.JobPart( 1 ) != Time.Tick ) return;
		int n = show.NTrack, job = show.JobPart( 0 ), f = show.JobPart( 2 ), to = show.JobPart( 3 ), play = show.Play;
		float h = show.HistTime;
		var v4 = show.Vent_;
		bool vent = (int)v4.w == Time.Tick;
		var ventAt = v4.xyz;
		for ( int k = Index; k < Rewind.MaxTrack; k += Count )
		{
			if ( k >= n ) break;
			Rewind.Work( k, job, f, to, h, vent, ventAt, play );
		}
	}
}
