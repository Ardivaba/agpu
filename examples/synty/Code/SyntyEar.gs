using static Sandbox.Gpu.Glsl;

/// <summary>
/// How the room's talk is mixed for whoever listens.
///
/// By where they are: a line is at its own level within Carries / 20 of the camera (1.5 m) and falls off with the
/// distance from there, gone at Carries: the engine's, as are what stands between, what comes round a corner and what
/// the room answers (every positional sound is traced as it is sent). The talk further off is held back a little
/// besides (Near: 1 within Close, Murmur from Far on).
///
/// By where they look (Gaze): of several people speaking at once, the one looked at is the one heard. A voice in the
/// middle of the look has Looked of its level, one at the view's edge (View degrees off) its own, one beside the
/// walker Beside, one straight behind them Behind, and everything between by degrees. So turning to somebody brings
/// them up and lets the others down, and turning away lets them go.
///
/// All of it follows the walker while a line is said: Follow, every tick, by whoever says it (Heard is what it comes
/// to, and what a line begins at). FollowAsSaid is for somebody who is to be heard whatever is looked at (a guard's
/// warning): only where they are is followed.
///
/// Off is how far from the middle of the look something is, in degrees: SyntySubtitles reads the speaker nearest it.
/// Away is how far off something said is to be read: Storey more than it measures on another floor.
/// </summary>
public static class SyntyEar
{
	public const float Close = 5f, Far = 14f, Murmur = 0.65f, Carries = 30f, Storey = 30f;
	public const float Looked = 1.33f, Beside = 0.67f, Behind = 0.25f, View = 45f;

	public static float Away( Vector3 at )
	{
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		return length( at - eye ) + (abs( at.y - eye.y ) > 2.4f ? Storey : 0f);
	}

	public static float Near( Vector3 at ) => mix( 1f, Murmur, smoothstep( Close, Far, length( at - PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) ) ) ) );

	public static float Off( Vector3 at )
	{
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var to = at - eye;
		float far = length( to );
		if ( far < 0.3f ) return 0f;
		var ahead = PlanetSpace.DirectionToLocal( eye, Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ) ).Normal;
		return degrees( acos( clamp( dot( to / far, ahead ), -1f, 1f ) ) );
	}

	public static float Gaze( Vector3 at )
	{
		float off = Off( at );
		return off < View ? mix( Looked, 1f, off / View ) : off < 90f ? mix( 1f, Beside, (off - View) / (90f - View) ) : mix( Beside, Behind, (off - 90f) / 90f );
	}

	public static float Heard( Vector3 at ) => Near( at ) * Gaze( at );

	public static void Follow( int slot, Vector3 at ) => Sound.Follow( slot, Isl.ToSbox( PlanetSpace.ToWorld( at ) ), Carries / Isl.Inch, Heard( at ) );

	public static void FollowAsSaid( int slot, Vector3 at ) => Sound.Follow( slot, Isl.ToSbox( PlanetSpace.ToWorld( at ) ), Carries / Isl.Inch );

	/// <summary>A voice that carries its own distance and is not held back by it (the street's): by the look alone.</summary>
	public static void FollowBy( int slot, Vector3 at, float carries ) => Sound.Follow( slot, Isl.ToSbox( PlanetSpace.ToWorld( at ) ), carries / Isl.Inch, Gaze( at ) );
}
