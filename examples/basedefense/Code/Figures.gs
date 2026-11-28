using static Sandbox.Gpu.Glsl;

[GlslBuiltins, Include( "figures_data.glsl" ), Include( "figures.glsl" )]
public static class FigGl
{
	public static int FG_Z_WALK => 0;
	public static int FG_Z_RUN => 0;
	public static int FG_Z_SPRINT => 0;
	public static int FG_Z_IDLE => 0;
	public static int FG_Z_ATTACK => 0;
	public static int FG_Z_MENACE => 0;
	public static int FG_Z_HIT => 0;
	public static int FG_Z_DIE => 0;
	public static int FG_S_WALK => 0;
	public static int FG_HOLD_RIFLE => 0;
	public static int FG_HOLD_PISTOL => 0;
	public static int FG_HOLD_TUBE => 0;
	public static int FG_HOLD_TOOL => 0;
	public static float FG_STRIKE => 0f;
	public static float fgSeconds( int clip ) => 0f;
	public static float fgPace( int clip ) => 0f;
	public static float fgHeight( int body ) => 0f;
	public static float fgPitch( int k ) => 0f;
	public static float fgNow() => 0f;
	public static int fgMesh( uint slot ) => 0;
	public static Rotation fgQuatToSbox( Vector4 q ) => default;
	public static void fgHand( uint slot, int kind, out Vector3 at, out Vector4 turn, out Vector3 muzzle ) { at = default; turn = default; muzzle = default; }
	public static void fgPlay( uint slot, int clip, float rate, bool loop, float fade, float from ) { }
	public static void fgSetMesh( uint slot, int mesh ) { }
	public static void fgTint( uint slot, Vector3 tint ) { }
}

public static class FigureIds
{
	public const uint Dead = 600000u, Living = 610000u, Arms = 620000u, Bodies = 640000u, Weapons = 641000u;
	public const int Looks = 10, FirstLiving = 5;
	public const int Idle = 0, Walk = 1, Fire = 2, Repair = 2;
}

/// <summary>What a test line-up shows in place of the game's horde and squad (Figures.Show).</summary>
public static class FigureShow
{
	public const int Game = 0, Parade = 1, Crowd = 2;
	const float Front = 0.7853982f, Slant = 0.70710678f;
	static Vector4 Placed( float out_, float along, float yaw ) => new Vector4( (out_ + along) * Slant, 0f, (out_ - along) * Slant, yaw );

	public static void Dead( int show, int i, float now, out Vector4 at, out int state, out int kind, out float clock, out float speed, out float stun, out int look )
	{
		at = new Vector4( 0f, 0f, 0f, 0f ); state = Horde.Free; kind = Horde.Walker; clock = 0f; speed = 0f; stun = 0f; look = i * 7919;
		if ( show == Crowd )
		{
			int row = i / 16, column = i % 16;
			float gone = fract( now * 0.05f + Random.Float( (uint)i ) );
			kind = i % 23 == 0 ? Horde.Brute : i % 7 == 0 ? Horde.Runner : i % 11 == 0 ? Horde.Spitter : Horde.Walker;
			speed = Horde.BaseSpeed( kind );
			at = Placed( 10f + row * 1.25f + (1f - gone) * 4f, -9.4f + column * 1.25f, Front + 3.14159265f );
			state = i % 5 == 3 ? Horde.Attacking : Horde.Walking;
			clock = now + i * 0.37f;
			return;
		}
		if ( i >= 15 ) return;
		kind = i < 10 ? i / 2 : (i - 10) % 4;
		at = Placed( 9.5f, -14f + i * 2f, Front );
		float turn = now + i * 1.7f;
		int act = i < 10 ? i % 2 : (int)(turn / 6f) % 3 + 1;
		state = act == 0 ? Horde.Walking : act == 1 ? Horde.Attacking : act == 2 ? Horde.Dying : Horde.Walking;
		speed = Horde.BaseSpeed( kind );
		clock = state == Horde.Dying ? turn % 6f : turn;
		if ( state == Horde.Dying && clock > Horde.DieTime ) { state = Horde.Walking; stun = clock < Horde.DieTime + 0.6f ? 0.3f : 0f; }
		look = i * 7919 + 3;
	}

	public static void Living( int show, int i, float now, out Vector4 at, out int kind, out int act, out Vector3 aim, out float shot )
	{
		kind = i % 5 + 1;
		int row = i / 5;
		act = show == Crowd ? Squad.Firing : row == 0 ? Squad.Idle : row == 1 ? Squad.Firing : row == 2 ? Squad.Walking : kind == Squad.Engineer ? Squad.Repairing : Squad.Firing;
		at = show == Crowd ? Placed( 8f, -9.2f + i * 0.8f, Front ) : Placed( 13f + row * 2.6f, (kind - 3) * 2.2f, Front );
		float beat = kind == Squad.Pistol ? 0.6f : kind == Squad.Rifle ? 0.25f : 2.2f;
		shot = floor( now / beat ) * beat;
		float drop = row == 3 ? 6f : 1.3f;
		aim = new Vector3( at.x + 9f * Slant, at.y + 1.3f - drop, at.z + 9f * Slant );
		if ( i >= 20 && show != Crowd ) kind = Squad.None;
	}
}

/// <summary>
/// One body of the crowd: a zombie of Horde (Index into its arrays) or a survivor of Squad (Living). It stands where
/// its array says, wears the look of its kind, and plays the clip of what it is doing, crossfaded by the engine.
/// </summary>
[Title( "Figure" ), Category( "Base Defense" ), Icon( "accessibility_new" ), Order( 80 )]
public sealed class Figure : GpuComponent
{
	[Property] public int Index { get; set; }
	[Property] public bool Living { get; set; }
	[Local] public int Clip = -1;
	[Local] public float Rate;
	[Local] public float Began;
	[Local] public float From;
	[Local] public int Worn = -1;
	[Local] public float Facing;
	[Local] public bool Faced;
	[Local] public float Heard;
	[Local] public bool Seen;

	void Play( uint slot, int clip, float rate, bool loops, float fade, float from )
	{
		FigGl.fgPlay( slot, clip, rate, loops, Clip < 0 ? 0f : fade, from );
		Clip = clip; Rate = rate; Began = FigGl.fgNow(); From = from;
	}
	float Reached() => From + (FigGl.fgNow() - Began) * Rate;
	static float Wrapped( float t, float span ) => t - floor( t / span ) * span;
	static bool Strides( int clip ) => clip == FigGl.FG_Z_WALK || clip == FigGl.FG_Z_RUN || clip == FigGl.FG_Z_SPRINT;

	void Wear( uint slot, Figures all, int body, Vector3 at )
	{
		var eye = Isl.FromSbox( Camera.Main.WorldPosition );
		bool far = length( eye - at ) > all.FarFrom * (Worn == body * 2 + 1 ? 0.92f : 1f);
		int worn = body * 2 + (far ? 1 : 0);
		if ( worn == Worn ) return;
		int mesh = all.BodyMesh[worn];
		if ( mesh < 0 ) return;
		FigGl.fgSetMesh( slot, mesh );
		Worn = worn;
	}

	void Stand( Vector3 at, float yaw, float size )
	{
		float half = (1.5707963f - yaw) * 0.5f;
		WorldPosition = Isl.ToSbox( at );
		WorldRotation = FigGl.fgQuatToSbox( new Vector4( 0f, sin( half ), 0f, cos( half ) ) );
		WorldScale = new Vector3( size, size, size );
	}

	void Hide()
	{
		if ( Seen ) GameObject.Visible = false;
		Seen = false; Clip = -1; Faced = false;
	}
	void Appear()
	{
		if ( !Seen ) GameObject.Visible = true;
		Seen = true;
	}

	protected override void OnUpdate()
	{
		var all = Scene.First<Figures>();
		uint slot = sgEntitySlot( GameObject.Id );
		if ( !all.IsValid() || !all.Ready || all.Off || slot == 0xffffffffu ) { Hide(); return; }
		if ( Living ) Survivor( slot, all ); else Zombie( slot, all );
	}

	void Zombie( uint slot, Figures all )
	{
		Vector4 at; int state, kind, look; float clock, speed, stun;
		if ( all.Show != FigureShow.Game ) FigureShow.Dead( all.Show, Index, Time.Now, out at, out state, out kind, out clock, out speed, out stun, out look );
		else
		{
			var horde = Scene.First<Horde>();
			if ( !horde.IsValid() ) { Hide(); return; }
			state = horde.State[Index]; at = horde.At[Index]; kind = horde.Kind[Index]; clock = horde.Clock[Index]; speed = horde.Speed[Index]; stun = horde.Stun[Index]; look = horde.Look[Index];
		}
		if ( state == Horde.Free ) { Hide(); return; }
		Appear();

		int pick = look & 3;
		int body = kind == Horde.Brute || kind == Horde.Boss ? 1 : kind == Horde.Spitter ? 4 : kind == Horde.Runner ? 2 + (pick & 1) : pick == 0 ? 0 : pick == 1 ? 2 : pick == 2 ? 3 : 4;
		float size = Horde.Height( kind ) / FigGl.fgHeight( body ) * 1.32f * (0.96f + 0.08f * Random.Float( (uint)look ));
		var feet = new Vector3( at.x, at.y, at.z );
		Wear( slot, all, body, feet );

		float shade = 0.74f + 0.26f * Random.Float( (uint)look + 9u );
		var tint = kind == Horde.Spitter ? new Vector3( 0.62f, 1f, 0.5f ) : kind == Horde.Boss ? new Vector3( 1f, 0.5f, 0.45f ) : kind == Horde.Runner ? new Vector3( 1f, 0.86f, 0.8f ) : new Vector3( 1f, 1f, 1f );

		if ( state == Horde.Dying )
		{
			float span = FigGl.fgSeconds( FigGl.FG_Z_DIE ), rate = span / (Horde.DieTime - 0.6f);
			if ( Clip != FigGl.FG_Z_DIE ) Play( slot, FigGl.FG_Z_DIE, rate, false, 0.1f, clock * rate );
			float sunk = smoothstep( Horde.DieTime - 0.45f, Horde.DieTime, clock );
			feet.y -= sunk * 0.7f * size;
			shade *= 1f - 0.5f * smoothstep( 0f, Horde.DieTime, clock );
		}
		else if ( stun > 0.02f )
		{
			if ( Clip != FigGl.FG_Z_HIT ) Play( slot, FigGl.FG_Z_HIT, 1.5f, false, 0.07f, 0.12f );
		}
		else if ( state == Horde.Attacking )
		{
			int clip = FigGl.FG_Z_ATTACK;
			float period = Horde.Period( kind ), span = FigGl.fgSeconds( clip ), rate = span / period;
			float due = Wrapped( (clock / period - Horde.StrikeAt) * span + FigGl.FG_STRIKE, span );
			float off = Clip == clip ? Wrapped( Reached() - due + span * 0.5f, span ) - span * 0.5f : span;
			if ( abs( off ) > 0.16f * span ) Play( slot, clip, rate, true, 0.14f, due );
		}
		else
		{
			float pace = speed / size;
			int clip = speed < 0.05f ? FigGl.FG_Z_IDLE : pace > 4.6f ? FigGl.FG_Z_SPRINT : pace > 2.2f || kind == Horde.Runner ? FigGl.FG_Z_RUN : FigGl.FG_Z_WALK;
			float rate = clip == FigGl.FG_Z_IDLE ? 1f : pace / FigGl.fgPace( clip ), span = FigGl.fgSeconds( clip );
			if ( Clip != clip )
			{
				float from = Clip < 0 ? Random.Float( (uint)(Index * 31 + look) ) * span : Strides( Clip ) && Strides( clip ) ? Wrapped( Reached(), FigGl.fgSeconds( Clip ) ) / FigGl.fgSeconds( Clip ) * span : 0f;
				Play( slot, clip, rate, true, 0.25f, from );
			}
			else if ( abs( rate - Rate ) > 0.1f * Rate ) Play( slot, clip, rate, true, 0.2f, Wrapped( Reached(), span ) );
		}
		Stand( feet, at.w, size );
		FigGl.fgTint( slot, tint * shade );
	}

	void Survivor( uint slot, Figures all )
	{
		Vector4 at; int kind, act; Vector3 aim; float shot;
		if ( all.Show != FigureShow.Game ) FigureShow.Living( all.Show, Index, Time.Now, out at, out kind, out act, out aim, out shot );
		else
		{
			var squad = Scene.First<Squad>();
			if ( !squad.IsValid() ) { Hide(); return; }
			kind = squad.Kind[Index] == Squad.Sweeper ? Squad.Engineer : squad.Kind[Index]; at = squad.At[Index]; act = squad.Act[Index]; aim = squad.Aim[Index]; shot = squad.Shot[Index];
		}
		if ( kind <= Squad.None || kind > Squad.Engineer ) { Hide(); return; }
		Appear();

		var feet = new Vector3( at.x, at.y, at.z );
		Wear( slot, all, FigureIds.FirstLiving + kind - 1, feet );

		var to = aim - feet;
		float away = length( new Vector2( to.x, to.z ) );
		bool aims = act == Squad.Firing && away > 0.3f;
		float yaw = aims ? MathF.Atan2( to.z, to.x ) : at.w;
		if ( !Faced ) { Faced = true; Facing = yaw; }
		float turn = Wrapped( yaw - Facing + 3.14159265f, 6.2831853f ) - 3.14159265f;
		Facing += turn * (1f - exp( -12f * min( Time.Delta, 0.05f ) ));

		int hold = kind == Squad.Pistol ? FigGl.FG_HOLD_PISTOL : kind == Squad.Rocketeer ? FigGl.FG_HOLD_TUBE : kind == Squad.Engineer ? FigGl.FG_HOLD_TOOL : FigGl.FG_HOLD_RIFLE;
		bool tool = kind == Squad.Engineer;
		if ( act == Squad.Firing && !tool )
		{
			float drop = MathF.Atan2( feet.y + 1.4f - aim.y, max( away, 0.5f ) );
			int level = drop < (FigGl.fgPitch( 0 ) + FigGl.fgPitch( 1 )) * 0.5f ? 0 : drop < (FigGl.fgPitch( 1 ) + FigGl.fgPitch( 2 )) * 0.5f ? 1 : 2;
			int clip = hold + FigureIds.Fire + level;
			bool fired = shot != Heard;
			if ( Clip != clip ) Play( slot, clip, 1f, false, 0.16f, fired ? 0f : FigGl.fgSeconds( clip ) );
			else if ( fired ) Play( slot, clip, 1f, false, 0.03f, 0f );
		}
		else if ( act == Squad.Repairing && tool )
		{
			if ( Clip != hold + FigureIds.Repair ) Play( slot, hold + FigureIds.Repair, 1f, true, 0.2f, 0f );
		}
		else
		{
			int clip = hold + (act == Squad.Walking ? FigureIds.Walk : FigureIds.Idle);
			float rate = act == Squad.Walking ? all.Hurry / FigGl.fgPace( FigGl.FG_S_WALK ) : 1f;
			if ( Clip != clip ) Play( slot, clip, rate, true, 0.2f, Clip < 0 ? Random.Float( (uint)Index + 77u ) * FigGl.fgSeconds( clip ) : 0f );
		}
		Heard = shot;
		Stand( feet, Facing, 1f );
	}
}

/// <summary>What a survivor has in the right hand: it follows the hand of Figure number Index of the living.</summary>
[Title( "Figure weapon" ), Category( "Base Defense" ), Icon( "hardware" ), Order( 82 )]
public sealed class FigureWeapon : GpuComponent
{
	[Property] public int Index { get; set; }
	[Local] public int Worn = -1;
	[Local] public bool Shown;

	protected override void OnUpdate()
	{
		var all = Scene.First<Figures>();
		uint slot = sgEntitySlot( GameObject.Id ), body = sgEntitySlot( FigureIds.Living + (uint)Index );
		int kind = 0;
		if ( all.IsValid() && all.Ready && !all.Off )
		{
			var squad = Scene.First<Squad>();
			if ( all.Show != FigureShow.Game ) FigureShow.Living( all.Show, Index, Time.Now, out var stood, out kind, out int act, out var aim, out float shot );
			else if ( squad.IsValid() ) kind = squad.Kind[Index] == Squad.Sweeper ? Squad.Engineer : squad.Kind[Index];
		}
		bool shown = kind > 0 && slot != 0xffffffffu && body != 0xffffffffu;
		if ( shown != Shown ) { Shown = shown; GameObject.Visible = shown; }
		if ( !shown ) return;
		if ( Worn != kind && all.WeaponMesh[kind] >= 0 ) { Worn = kind; FigGl.fgSetMesh( slot, all.WeaponMesh[kind] ); }
		FigGl.fgHand( body, kind, out var at, out var turn, out var muzzle );
		WorldPosition = Isl.ToSbox( at );
		WorldRotation = FigGl.fgQuatToSbox( turn );
	}
}

/// <summary>
/// The crowd: every zombie of Horde and survivor of Squad as an animated Sidekick body (tools/characters.mjs makes
/// them, tools/scene-figures.mjs lays out the bodies this drives). Show picks a test line-up in place of the game.
/// </summary>
[Title( "Figures" ), Category( "Base Defense" ), Icon( "groups" ), Order( 79 )]
public sealed class Figures : GpuComponent
{
	/// <summary>A test line-up in place of the game's horde and squad: 1 a parade of every kind and act, 2 a full crowd
	/// of 256 and 24. F6 steps through them while playing.</summary>
	[Property] public int LineUp { get; set; }
	[Property] public float FarFrom { get; set; } = 24f;
	[Local] public bool Begun;
	[Local] public int Show;
	[Local] public float Hurry = 3.4f;
	[Local] public bool Ready;
	[Local] public bool Off;
	[Local, Size( FigureIds.Looks * 2 )] public int[] BodyMesh;
	[Local, Size( 6 )] public int[] WeaponMesh;

	/// <summary>Where a shot leaves the weapon of survivor number i, a survivor of kind (metres).</summary>
	public static Vector3 Muzzle( int i, int kind )
	{
		uint body = sgEntitySlot( FigureIds.Living + (uint)i );
		FigGl.fgHand( body, kind, out var at, out var turn, out var muzzle );
		return muzzle;
	}

	protected override void OnUpdate()
	{
		var fx = Scene.First<SyntyEffects>();
		Off = fx.IsValid() && fx.FiguresOff;
		var squad = Scene.First<Squad>();
		if ( squad.IsValid() ) Hurry = squad.WalkSpeed;
		if ( !Begun ) { Begun = true; Show = LineUp; }
		if ( sgKeyPressed( 117 ) > 0.5f ) Show = (Show + 1) % 3;
		if ( Ready ) return;
		bool found = true;
		for ( int k = 0; k < FigureIds.Looks * 2; k++ )
		{
			BodyMesh[k] = FigGl.fgMesh( sgEntitySlot( FigureIds.Bodies + (uint)k ) );
			if ( BodyMesh[k] < 0 ) found = false;
		}
		for ( int k = 1; k < 6; k++ ) WeaponMesh[k] = FigGl.fgMesh( sgEntitySlot( FigureIds.Weapons + (uint)k ) );
		WeaponMesh[0] = -1;
		Ready = found;
	}
}
