/// <summary>
/// One ball: a piece of the game state. In the CPU room it is dull; squeezed through the bus it glows like a parcel in
/// the mail; when it reaches the GPU it lights up (it has been drawn). The pour's balls wait far above the world until
/// their turn, then drop through the big room's ceiling hatches. Real GPU physics throughout: the rooms only push.
/// </summary>
[Title( "Ball" ), Category( "Cube explainer" ), Icon( "circle" )]
public sealed class Ball : GpuComponent
{
	/// <summary>0: game state in the CPU room; 1: already delivered to the GPU room; 2: poured in after the break.</summary>
	[Property] public int Kind { get; set; }
	[Property] public int Index { get; set; }
	[Property] public float Radius { get; set; } = 10;

	[State] public float Clock = -Beats.Preroll;
	[State] public float Entered = -99;   // when it went into the bus
	[State] public float Arrived = -99;   // when it reached the GPU (lit up)
	[State] public bool Released;
	[Local] float now;

	/// <summary>When a pour ball drops: four streams, one ball per hatch every 0.025 s; the last 120 trickle in over 4 s.</summary>
	float ReleaseAt => Beats.Pour + (Index < 400 ? Index * 0.0062f : 2.48f + (Index - 400) * 0.035f);

	protected override void OnStart()
	{
		if ( Kind == 1 ) Arrived = -40;
	}

	protected override void OnFixedUpdate()
	{
		Clock += Time.Delta;
		var q = Rigidbody.Position;
		if ( Kind == 2 && !Released && Clock >= ReleaseAt )
		{
			Released = true;
			var hatch = Beats.Hatch( Index % 4 );
			float a = Beats.Hash( Index * 3 + 1 ) * MathF.Tau, r = Beats.Hash( Index * 3 + 2 ) * 32;
			var at = new Vector3( hatch.x + MathF.Cos( a ) * r, hatch.y + MathF.Sin( a ) * r, Beats.BigCentre.z + Beats.BigHalf.z + 40 + 70 * Beats.Hash( Index * 3 + 4 ) );
			Rigidbody.SetTransform( at, Rotation.Identity );
			Rigidbody.SetVelocity( new Vector3( MathF.Cos( a ) * 60, MathF.Sin( a ) * 60, -560 - 160 * Beats.Hash( Index * 3 + 3 ) ), Vector3.Zero );
			Arrived = Clock + 0.25f;
		}
		bool inBus = Clock < Beats.Break && q.x > Beats.TubeFrom && q.x < Beats.TubeTo && q.z < Beats.TubeZ + 20;
		if ( inBus && Entered < -50 ) Entered = Clock;
		if ( inBus && Arrived > -50 && Kind == 0 ) Arrived = -99;   // it rolled back into the bus: not delivered after all
		bool atGpu = q.x > Beats.TubeTo || Clock > Beats.Drop + 0.2f && q.z < 3000;
		if ( Kind != 2 && atGpu && Arrived < -50 ) Arrived = Clock + (Clock > Beats.Break ? 0.1f + Beats.Hash( Index ) * 0.5f : 0);
	}

	protected override void OnUpdate() => now = Clock + (Time.TickAlpha - 1) * Time.FixedDelta;

	/// <summary>
	/// Squeezing into the bus's mouth a ball stretches along it and thins; once through it pops back with a wobble.
	/// </summary>
	[Draw]
	VertexOutput Squash( in Vertex v )
	{
		var c = WorldPosition;
		var d = v.Position - c;
		bool lined = now < Beats.Break && MathF.Abs( c.y ) < 12 && MathF.Abs( c.z - Beats.TubeZ ) < 12;
		float x = (c.x - Beats.TubeFrom) / Radius;
		float squeeze = lined ? MathF.Exp( -x * x * 2.5f ) : 0;
		float since = now - Entered;
		float pop = Entered > -50 && since > 0 && since < 1 ? MathF.Sin( since * 34 ) * MathF.Exp( -since * 7 ) * 0.22f : 0;
		float sx = 1 + 0.45f * squeeze + pop, sr = 1 / MathF.Sqrt( sx );
		var p = c + new Vector3( d.x * sx, d.y * sr, d.z * sr );
		var n = new Vector3( v.Normal.x / sx, v.Normal.y / sr, v.Normal.z / sr ).Normal;
		return Render.Project( p, n );
	}

	[Draw]
	Color Look( in Surface s )
	{
		float t = now;
		var emissive = s.Emissive;
		// in the bus: an amber parcel, pulsing with the bus's stop-and-go
		if ( Entered > -50 && Arrived < -50 )
			emissive += new Vector3( 1, 0.45f, 0.12f ) * (0.22f + 0.12f * MathF.Sin( t * 9 + Index ));
		// drawn by the GPU: a flash when it arrives, then a soft glow in the room's colour, beating with it
		if ( Arrived > -50 && t >= Arrived )
		{
			float since = t - Arrived;
			float flash = MathF.Exp( -since * 5 );
			var col = Vector3.Lerp( new Vector3( 0.55f, 1, 0.6f ), new Vector3( 1, 1, 1 ), flash );
			float beat = Beats.Beat( (t - Beats.Grow) * 0.9f ) * (t > Beats.Grow ? 0.25f : 0);
			emissive += col * (1.6f * flash + (t > Beats.Grow ? 0.03f : 0.2f) + beat * 0.3f);
		}
		// no pin-point glints (they bloom into stars): chrome is brushed a little
		return Lighting.Standard( s with { Emissive = emissive, Roughness = MathF.Max( s.Roughness, s.Metalness > 0.5f ? 0.34f : 0.3f ) } );
	}
}
