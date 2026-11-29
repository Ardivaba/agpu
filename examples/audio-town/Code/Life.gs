/// <summary>
/// A townsperson: a Sidekick character living through idles by Mood: talking (nods, a point, a laugh), drinking,
/// leaning on something, working with their hands, kneeling in prayer, bored. A looping base and now and then a
/// gesture, eased into each other. Stays where the scene puts them, facing the way it turns them.
/// </summary>
[Title( "Townsperson" ), Category( "Audio Town" ), Icon( "person" )]
public sealed class Person : GpuComponent
{
	public const int Talk = 0, Drink = 1, Lean = 2, Work = 3, Pray = 4, Bored = 5, Moods = 6;

	/// <summary>0 talking, 1 drinking, 2 leaning back, 3 working with the hands, 4 kneeling in prayer, 5 bored.</summary>
	[Property] public int Mood { get; set; } = 0;
	/// <summary>Varies the timing so neighbours don't move together.</summary>
	[Property] public int Seed { get; set; } = 0;

	[State] public float T;
	[State] public float Start;
	[State] public float Until;
	[State] public int Act;           // which act this is (for the ease between acts)
	[State] public int Clip;          // 0..2 a base loop, 3.. a gesture
	[State] public int Started;
	[State] public int Frames;

	// per mood: three base loops, then six gestures (repeats fill a short list)
	static readonly ClipName[] Base = {
		"IDL_ArmsFolded_Casual_Loop", "IDL_HandsOnHips_Base_Loop", "IDL_Base",
		"IDL_Drink_Hold_Loop", "IDL_Drink_Hold_Loop", "IDL_Drink_Hold_Loop",
		"IDL_Lean_B_ArmsFolded_Loop", "IDL_Lean_B_Base_Loop", "IDL_Lean_B_ArmsFoldedLegUp_Loop",
		"IDL_Base", "IDL_HandsOnHips_Base_Loop", "IDL_Base",
		"IDL_Pray_Kneeling_Loop", "IDL_Pray_Kneeling_Loop", "IDL_Pray_Kneeling_Loop",
		"IDL_Bored_FootTap", "IDL_ArmsFolded_Grumpy_Loop", "IDL_Base" };
	static readonly ClipName[] Gesture = {
		"IDL_HeadNod_Small", "IDL_PointHand_Index_F_Small", "IDL_HeadNod_Large", "IDL_Thoughtful_R_ChinScratch", "EMOT_Taunt_LaughAndPoint", "IDL_HeadShake_Small",
		"IDL_Drink_Sip", "IDL_Drink_Swig", "IDL_Drink_Sip", "IDL_HeadNod_Small", "IDL_Drink_Sip", "IDL_Look_L",
		"IDL_Lean_B_ArmsFolded_Loop", "IDL_Lean_B_Base_Loop", "IDL_Lean_B_ArmsFolded_Loop", "IDL_Lean_B_Base_Loop", "IDL_Lean_B_ArmsFolded_Loop", "IDL_Lean_B_Base_Loop",
		"IDL_Inspect_Hands", "IDL_Look_Down", "IDL_Stretch_Arms", "IDL_Thoughtful_L_ChinScratch", "IDL_Inspect_Hands", "IDL_Bored_KickGround",
		"IDL_Pray_Kneeling_Loop", "IDL_Pray_Kneeling_Loop", "IDL_Pray_Kneeling_Loop", "IDL_Pray_Kneeling_Loop", "IDL_Pray_Kneeling_Loop", "IDL_Pray_Kneeling_Loop",
		"IDL_Yawn", "IDL_CheckWatch", "IDL_WeightShift_L", "IDL_Bored_SwingArms", "IDL_Look_R", "IDL_Stretch_Arms" };

	protected override Pose Animate( Skeleton sk, float dt )
	{
		int mood = MathX.Clamp( Mood, 0, Moods - 1 );
		T += dt;
		if ( Started == 0 ) { Started = 1; T = 3f * Random.Float( Random.Hash( (uint)Seed, (uint)ComponentIndex + 3u ) ); Until = T + 2; Clip = 0; }
		if ( T >= Until )
		{
			// next: mostly a base loop for a while, sometimes a gesture played once
			uint roll = Random.Hash( (uint)Act + (uint)Seed * 131u, (uint)ComponentIndex + 7u );
			bool gesture = Clip < 3 && Random.Float( roll ) < 0.55f && mood != Pray;
			Act++;
			Start = T;
			if ( gesture )
			{
				Clip = 3 + (int)( Random.Hash( roll, 2u ) % 6u );
				var g = sk.Clip( Gesture[mood * 6 + Clip - 3] );
				Until = T + ( g.IsValid ? MathF.Max( g.Duration, 1.5f ) - 0.25f : 2 );
			}
			else
			{
				Clip = (int)( Random.Hash( roll, 3u ) % 3u );
				Until = T + 4 + 5 * Random.Float( Random.Hash( roll, 4u ) );
			}
		}
		var clip = Clip < 3 ? sk.Clip( Base[mood * 3 + Clip] ) : sk.Clip( Gesture[mood * 6 + Clip - 3] );
		if ( !clip.IsValid ) clip = sk.Clip( "IDL_Base" );   // a take this character lacks: stand
		if ( !clip.IsValid ) clip = sk.ClipAt( 0 );
		var pose = clip.Sample( T - Start, Clip < 3 );
		// the first frames are the clip itself: easing in from the bind pose would show a T-pose
		Frames++;
		if ( Frames < 3 ) return pose;
		return pose.Inertial( Act, 0.25f );
	}
}

/// <summary>Something that swings in the wind: a hanging sign, a flag, a lamp. Gusts come and go.</summary>
[Title( "Sway" ), Category( "Audio Town" ), Icon( "air" )]
public sealed class Sway : GpuComponent
{
	/// <summary>0 pitch, 1 roll, 2 yaw (about its own axes).</summary>
	[Property] public int Axis { get; set; } = 0;
	[Property] public float Degrees { get; set; } = 8;
	[Property] public float Period { get; set; } = 2.5f;
	[Property] public float Phase { get; set; } = 0;
	[State] public Rotation Rest;
	[State] public int Started;
	[State] public float T;

	protected override void OnUpdate()
	{
		if ( Started == 0 ) { Rest = WorldRotation; Started = 1; }
		T += Time.FrameDelta;
		float w = 6.2832f / MathF.Max( Period, 0.1f );
		float gust = 0.6f + 0.4f * MathF.Sin( T * 0.37f + Phase * 1.7f ) * MathF.Sin( T * 0.23f + 1.1f );
		float a = Degrees * gust * ( MathF.Sin( T * w + Phase ) + 0.25f * MathF.Sin( T * w * 2.3f + Phase * 0.5f ) );
		var turn = Axis == 0 ? Rotation.FromPitch( a ) : Axis == 1 ? Rotation.FromRoll( a ) : Rotation.FromYaw( a );
		WorldRotation = Rest * turn;
	}
}

/// <summary>A light that flickers: a failing tube (mostly on, dropping out in bursts) or neon (a steady shimmer).</summary>
[Title( "Flicker" ), Category( "Audio Town" ), Icon( "flare" )]
public sealed class Flicker : GpuComponent
{
	[Property] public int LightIndex { get; set; } = -1;
	[Property] public Color LightColor { get; set; } = new Color( 0.85f, 0.95f, 1f, 1f );
	[Property] public float LightRange { get; set; } = 300;
	/// <summary>Where the light is (world inches; zero: here).</summary>
	[Property] public Vector3 LightAt { get; set; }
	[Property, Range( 0, 1 )] public float Min { get; set; } = 0.05f;
	[Property, Range( 0, 2 )] public float Max { get; set; } = 1f;
	/// <summary>Changes a second while it flickers.</summary>
	[Property] public float Rate { get; set; } = 14;
	/// <summary>0 a failing tube (bursts of flicker between steady spells), 1 neon (always a little alive).</summary>
	[Property] public int Style { get; set; } = 0;
	[State] public float T;
	[State] public float Level;

	protected override void OnFixedUpdate()
	{
		if ( LightIndex < 0 ) return;
		T += Time.Delta;
		int step = (int)MathF.Floor( T * Rate );
		uint roll = Random.Hash( (uint)step, (uint)ComponentIndex + 41u );
		float target = Max;
		if ( Style == 0 )
		{
			// a burst of flicker for about a second, every few seconds
			int spell = (int)MathF.Floor( T / 3.5f );
			bool bursting = Random.Float( Random.Hash( (uint)spell, (uint)ComponentIndex + 5u ) ) < 0.45f && T - spell * 3.5f < 1.1f;
			if ( bursting ) target = Random.Float( roll ) < 0.5f ? Min : Max * ( 0.6f + 0.4f * Random.Float( Random.Hash( roll, 2u ) ) );
		}
		else target = Max * ( 0.85f + 0.15f * Random.Float( roll ) ) * ( Random.Float( Random.Hash( roll, 9u ) ) < 0.02f ? Min / MathF.Max( Max, 0.01f ) : 1 );
		Level = MathX.Lerp( Level, target, 1 - MathF.Exp( -Time.Delta * 40f ) );
		var at = LightAt.Length > 0 ? LightAt : WorldPosition;
		Scene.SetLight( LightIndex, at, new Color( LightColor.r * Level, LightColor.g * Level, LightColor.b * Level, 1 ), LightRange );
	}
}

/// <summary>Something blown about on the ground: a sheet of paper, a tumbleweed, a plastic bag. It wanders round where
/// it was put, tumbling, and now and then lifts on a gust.</summary>
[Title( "Drift" ), Category( "Audio Town" ), Icon( "wind_power" )]
public sealed class Drift : GpuComponent
{
	/// <summary>How far from where it starts it wanders, inches.</summary>
	[Property] public float Radius { get; set; } = 80;
	/// <summary>Inches a second at its quickest.</summary>
	[Property] public float Speed { get; set; } = 40;
	/// <summary>How much it rolls and lifts: 0 a flat sheet (spins, flutters), 1 a tumbleweed (rolls, hops).</summary>
	[Property] public int Tumble { get; set; } = 0;
	[State] public Vector3 Origin;
	[State] public Rotation Rest;
	[State] public int Started;
	[State] public float T;

	protected override void OnUpdate()
	{
		if ( Started == 0 ) { Origin = WorldPosition; Rest = WorldRotation; Started = 1; T = 7.3f * ComponentIndex; }
		float dt = Time.FrameDelta;
		// gusts: the wind's strength wanders, and the thing moves with it
		float gust = MathX.Clamp( 0.35f + 0.65f * MathF.Sin( T * 0.21f ) * MathF.Sin( T * 0.13f + 2 ), 0, 1 );
		T += dt * ( 0.25f + gust ) * Speed / MathF.Max( Radius, 1 );
		float a = T * 0.9f, b = T * 0.63f + 1.3f;
		var off = new Vector3( MathF.Sin( a ) + 0.4f * MathF.Sin( b * 2.1f ), MathF.Sin( b ) * MathF.Cos( a * 0.7f ), 0 ) * Radius * 0.7f;
		float lift = Tumble != 0 ? MathF.Abs( MathF.Sin( T * 5.1f ) ) * 6 * gust : MathF.Max( MathF.Sin( T * 2.3f ), 0 ) * 10 * gust * gust;
		WorldPosition = Origin + off + Vector3.Up * lift;
		float spin = T * 90, roll = Tumble != 0 ? T * 400 : MathF.Sin( T * 6 ) * 25 * gust;
		WorldRotation = Rotation.FromYaw( spin ) * Rest * Rotation.FromRoll( roll );
	}
}
