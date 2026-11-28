using static Sandbox.Gpu.Glsl;

public static class CrowdIds
{
	public const uint Bodies = 701000u;
}

/// <summary>One of the street's spectators: its outfit's top is painted in its own colour (as Reveler does a seat's).</summary>
[Title( "Spectator" ), Category( "Party" ), Icon( "emoji_people" ), Order( 32 )]
public sealed class Spectator : GpuComponent
{
	[Property] public Color Tint { get; set; } = new Color( 0.8f, 0.8f, 0.8f );
	/// <summary>Which of the crowd this is: on the conga its top wears the colour of the seat whose line it dances in.</summary>
	[Property] public int Which { get; set; }

	[Draw]
	Color Dress( in Surface s )
	{
		if ( Render.IsDepthPass ) return Color.White;
		var party = Scene.First<Party>(); var conga = Scene.First<Conga>();
		bool dances = party.IsValid() && party.Floor == Party.Conga && conga.IsValid() && conga.Set;
		bool top = s.Uv.x >= 0.5f;
		if ( !dances ) return top ? Lighting.Standard( s with { Albedo = Tint.Rgb * s.Albedo.x } ) : Lighting.Standard( s );
		int owner = (int)floor( conga.GuestIs[clamp( Which, 0, Conga.Guests - 1 )].x + 0.5f );
		var worn = owner > 0 ? Party.Colour( owner - 1 ) : new Vector3( 0.86f, 0.86f, 0.84f ); var deep = worn * worn;
		if ( top ) return Lighting.Standard( s with { Albedo = (owner > 0 ? deep * 0.75f : worn * 0.8f) * s.Albedo.x, Emissive = owner > 0 ? deep * (s.Albedo.x * 0.4f) : Vector3.Zero } );
		float light = dot( s.Albedo, new Vector3( 0.3f, 0.6f, 0.1f ) );
		return Lighting.Standard( s with { Albedo = owner > 0 ? mix( s.Albedo, deep * (light * 1.6f), 0.6f ) : mix( s.Albedo, new Vector3( light, light, light ), 0.7f ) } );
	}
}

/// <summary>
/// The street's crowd: spectators in two wings, left and right of the podium (7.7 to 11.7 m out along Party.Right,
/// from 2.8 m behind the podium's line to 7 m in front of it along Party.Front), all turned to the podium. They wait,
/// watch the shaft and film as the bodies come down, start at the heap's landings, clap the podium's, and at the crown
/// they erupt and keep at it, each at its own pace through its row of clips (revelers.glsl). They are tools/
/// characters.mjs's CROWD on the players' rig (tools/scene-crowd.mjs lays out the bodies), and stand only on the
/// street: on every other storey they are put away and their clips stopped.
/// </summary>
[Title( "Crowd" ), Category( "Party" ), Icon( "stadium" ), Order( 94 )]
public sealed class Crowd : GpuComponent
{
	public const int Max = 32;
	const float Tau = 6.2831853f;

	[Property, Range( 0, 32 )] public int Count { get; set; } = 24;
	[Property, Range( 0.8f, 1.6f )] public float Size { get; set; } = 1.18f;

	[Local] public bool Begun;
	[Buffer( Max )] public int[] Clip;
	[Buffer( Max )] public float[] Settled;

	static float Wrapped( float t, float span ) => t - floor( t / span ) * span;

	/// <summary>Where spectator i stands on the street (x, z).</summary>
	public static Vector2 Spot( int i )
	{
		uint h = Random.Hash( (uint)(i * 71 + 3), 9u );
		int place = i >> 1, file = place % 3, rank = place / 3;
		float side = (i & 1) == 0 ? -1f : 1f;
		float wide = 7.7f + 1.5f * file + 0.5f * Random.Float( h ) + ((rank & 1) == 0 ? 0f : 0.45f);
		float along = -2.3f + 2.75f * rank + 0.9f * (Random.Float( h + 1u ) - 0.5f) + 0.35f * file;
		return Party.Right() * (side * wide) + Party.Front() * along;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		if ( party.Floor == Party.Conga ) { for ( int i = 0; i < Max; i++ ) Clip[i] = -1; return; }
		var fx = Scene.First<SyntyEffects>();
		bool here = party.Floor == Party.Street && party.Phase == Party.Results && !(fx.IsValid() && fx.FiguresOff);
		if ( !Begun ) { Begun = true; for ( int i = 0; i < Max; i++ ) Clip[i] = -1; }
		for ( int i = 0; i < Loop.Rolled( Max ); i++ ) Stand( party, i, here && i < Count );
	}

	void Stand( Party party, int i, bool here )
	{
		uint slot = sgEntitySlot( CrowdIds.Bodies + (uint)i );
		if ( !here || !RevGl.rvRigged( slot ) )
		{
			if ( Clip[i] >= 0 ) { RevGl.rvStop( slot ); Clip[i] = -1; }
			RevGl.rvPlace( slot, new Vector3( 0f, -400f, 0f ), new Vector4( 0f, 0f, 0f, 1f ), 1f, false );
			return;
		}
		uint h = Random.Hash( (uint)(i * 71 + 3), (uint)party.Luck );
		int players = party.Players, losers = max( players - 3, 0 );
		float results = party.Since, pace = 0.88f + 0.3f * Random.Float( h ), delay = 0.4f * Random.Float( h + 1u );
		var spot = Spot( i );
		var top = Party.PodiumAt( 0 );
		float yaw = atan( top.x - spot.x, top.z - spot.y ) + (Random.Float( h + 2u ) - 0.5f) * 0.3f;
		float size = Size * (0.94f + 0.12f * Random.Float( h + 3u ));
		RevGl.rvPlace( slot, new Vector3( spot.x, party.Ground, spot.y ), RevGl.rvTurnAbout( new Vector3( 0f, 1f, 0f ), yaw ), size, true );

		float first = Party.FinaleLands( players - 1, players ) - Party.FinaleDrop, crown = results - party.CrownAt - delay;
		int row = RevGl.RV_ROW_WAITING + i % RevGl.RV_ROWS_WAITING;
		float told = results + 20f * Random.Float( h + 4u ), fade = 0.35f;
		if ( crown > 0f ) { row = RevGl.RV_ROW_ERUPTS + (i + party.Luck) % RevGl.RV_ROWS_ERUPTS; told = crown; fade = 0.18f; }
		else if ( results > first + 2f * delay ) { row = RevGl.RV_ROW_WATCHING + i % RevGl.RV_ROWS_WAITING; told = results - first - 2f * delay; }
		var beat = RevGl.rvAct( row, told * pace );
		int clip = (int)beat.x;
		float from = told * pace - beat.y;
		bool urgent = crown > 0f && crown < 0.5f;
		if ( crown <= 0f )
		{
			float third = results - Party.FinaleLands( 2, players ) - delay, second = results - Party.FinaleLands( 1, players ) - delay;
			if ( players > 2 && (i & 1) == 0 && third > 0f && third < 3.2f ) { clip = RevGl.RV_CLAP; from = third * pace; }
			if ( players > 2 && (i & 1) == 1 && second > 0f && second < 3f ) { clip = RevGl.RV_CHEER_0; from = second * pace; }
			if ( losers > 0 )
			{
				float start = results - Party.FinaleLands( 3 + i % losers, players ) - 0.3f * delay;
				if ( start > 0f && start < 2.3f ) { clip = (i & 2) == 0 ? RevGl.RV_SCARED_L : RevGl.RV_SCARED_R; from = start; fade = 0.1f; urgent = true; pace = 1f; }
			}
		}
		clip += RevGl.rvCrowdFeminine( i );
		if ( clip == Clip[i] ) return;
		float clock = RevGl.rvNow();
		if ( !urgent && clock < Settled[i] ) return;
		if ( Clip[i] < 0 ) fade = 0f;
		RevGl.rvPlay( slot, clip, pace, true, fade, Wrapped( from, RevGl.rvSeconds( clip ) ) );
		Clip[i] = clip; Settled[i] = clock + fade;
	}
}
