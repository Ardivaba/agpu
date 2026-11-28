/// <summary>
/// Room 5's crew: parallel GPU threads for The Shatter. A GPU# component instance is one thread, and the show alone would
/// walk thousands of fallen bricks one after another every tick, so tools/make-scene.mjs places Count of these (mesh-less,
/// body-less), and each tends every Count-th entry of the ring of fallen bricks (Shatter.Tend): it throws them when a
/// shockwave goes off near them, turns settled rubble static, wakes rubble a visitor wades into, and adds up the falling
/// bricks' danger, landings and dust for the show (atomics in its sg_state block). It runs after the show ([Order]).
/// </summary>
[Title( "Shatter Crew" ), Category( "Hypercube" ), Icon( "engineering" ), Order( 10 )]
public sealed class ShatterCrew : GpuComponent
{
	public const int Count = 64;
	[Property, Range( 0, 63 )] public int Index { get; set; }

	protected override void OnFixedUpdate()
	{
		var show = Scene.First<Shatter>();
		if ( !show.IsValid() || !show.Awake || show.Built < Shatter.Slots ) return;
		int n = show.Fallen;
		bool blasted = show.BlastTick == Time.Tick;
		var blast = show.Blast;
		var centre = show.WorldPosition;
		var exitN = show.ExitNormal;
		float now = Time.Now;
		for ( int e = Index; e < Shatter.Ring; e += Count )
		{
			if ( e >= n ) break;
			Shatter.Tend( e, centre, exitN, blasted, blast, now );
		}
	}
}
