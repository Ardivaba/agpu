using static Sandbox.Gpu.Glsl;

/// <summary>
/// A jukebox: it plays its records (SyntyMusic: each made to go round without a seam) one after another, in no order,
/// each once before any comes again and never the same twice running. A record is given about Plays seconds: as many
/// whole times round as come nearest that, so it ends where the music does; it comes up over Rise seconds and goes
/// down over Fall, and the next begins. The music is heard from At, the room's as any sound is (the engine's
/// distance, what stands between, the room's answer); nothing of where the walker looks.
/// </summary>
[Title( "Synty jukebox" ), Category( "Synty" ), Icon( "queue_music" ), Order( 37 )]
public sealed class SyntyJukebox : GpuComponent
{
	[Property] public Vector3 At { get; set; }
	[Property] public int Voice { get; set; } = 80;
	[Property] public float Volume { get; set; } = 0.55f;
	[Property] public float Carries { get; set; } = 36f;
	[Property] public float Plays { get; set; } = 180f;
	[Property] public float Rise { get; set; } = 1.2f;
	[Property] public float Fall { get; set; } = 3f;
	[Property] public int Seed { get; set; } = 7;

	/// <summary>The record on now (-1: none yet), the tick it began and the tick it ends, and which have been played this time through (a bit each).</summary>
	[State] public int Record = -1;
	[State] public int Since;
	[State] public int Until;
	[State] public int Played;
	[Local] public uint Rng;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick, count = min( SyntyMusic.Count, 30 );
		float dt = Time.Delta;
		var fx = Scene.First<SyntyEffects>();
		if ( count <= 0 || (fx.IsValid() && fx.MusicOff) ) return;
		if ( Record < 0 || tick >= Until )
		{
			// the next: any not yet played this time through; when all have been, all again but the one just heard
			int all = (1 << count) - 1, last = Record;
			if ( (Played & all) == all ) Played = count > 1 && last >= 0 ? 1 << last : 0;
			Rng = Rng * 1664525u + 1013904223u + (uint)(tick + Seed * 7919);
			int from = (int)((Rng >> 8) % (uint)count), next = -1;
			for ( int k = 0; k < count; k++ )
			{
				int r = (from + k) % count;
				if ( next < 0 && (Played & (1 << r)) == 0 ) next = r;
			}
			if ( next < 0 ) next = from;
			Played |= 1 << next;
			Record = next;
			Since = tick;
			float round = max( SyntyMusic.Seconds[next], 1f );
			Until = tick + (int)(max( floor( Plays / round + 0.5f ), 1f ) * round / dt);
		}
		float into = (float)(tick - Since) * dt, left = (float)(Until - tick) * dt;
		float level = Volume * smoothstep( 0f, Rise, into ) * smoothstep( 0f, Fall, left );
		Sound.Loop( Voice, SyntyMusic.First + Record, Isl.ToSbox( PlanetSpace.ToWorld( At ) ), max( level, 0.002f ), 1f, Carries / Isl.Inch );
	}
}
