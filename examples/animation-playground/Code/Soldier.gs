/// <summary>
/// One soldier: the player's (Index 0) or one of the crowd. Every soldier runs this same component with its own
/// state: where it stands and goes, what it is doing, which emote reached it and when. Who it is (pace, posture,
/// which idles it favours, how quickly it reacts) comes from hashes of its Index, so no two behave alike and nothing
/// about them is authored.
/// </summary>
[Title( "Soldier" ), Category( "Animation Playground" ), Icon( "directions_walk" )]
public sealed class Soldier : GpuComponent
{
	/// <summary>0 = the player's soldier; 1.. = the crowd, nearest the middle first.</summary>
	[Property] public int Index { get; set; }

	[State] public Vector3 Feet;
	[State] public Vector3 Velocity;
	[State] public Vector3 Home;
	[State] public Vector3 Goal;
	[State] public float Yaw;            // where the body faces, degrees
	[State] public int Mode;
	[State] public float ModeUntil;      // on the director's clock
	[State] public int Roll;             // counts decisions: seeds the next one
	[State] public uint Stance;          // the idle clip stood in
	[State] public uint Act;             // the clip of the emote or one-off being done
	[State] public int ActLoops;
	[State] public int SeenEmote;        // the director's EmoteCount this soldier has scheduled
	[State] public float RespondAt;
	[State] public int RespondKind;
	[State] public int Strafe;           // the player's: face the camera and strafe
	[State] public float DownUntil;      // limp until then (the director's clock)
	[State] public int Hits;
	[State] public Vector3 HandL, HandR; // where the hands were a tick ago: their speed makes the trails
	[State] public int Planted;          // bit 0 / 1: the left / right foot is on the ground
	[State] public float FootAbove;      // the lower ankle's height over the ground's visible surface, inches (the tests read it)
	[State] public uint Playing;
	[State] public float PlayingRate;

	public const int Idle = 0, Walk = 1, Emote = 2, Fidget = 3, Down = 4;
	const float Inch = 39.37f;           // inches in a metre
	const float WalkPace = 1.4516f * Inch, RunPace = 2.5852f * Inch, SprintPace = 7.243f * Inch;   // what the clips cover (ClipCatalog)
	const float ModelYaw = 180;          // the models face the other way along X

	[Glsl( "SG_JOINT_soldier0_hand_l" )] static uint JHandL => 0;
	[Glsl( "SG_JOINT_soldier0_hand_r" )] static uint JHandR => 0;
	[Glsl( "SG_JOINT_soldier0_foot_l" )] static uint JFootL => 0;
	[Glsl( "SG_JOINT_soldier0_foot_r" )] static uint JFootR => 0;
	[Glsl( "SG_JOINT_soldier0_head" )] static uint JHead => 0;

	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();
	/// <summary>A number in [0, 1) that is this soldier's own: the same every time for the same k.</summary>
	float Own( uint k ) => Random.Float( Random.Hash( (uint)Index, k ) );
	/// <summary>A fresh roll for this soldier's next decision.</summary>
	float Rolled( uint k ) => Random.Float( Random.Hash( Random.Hash( (uint)Index, (uint)Roll ), k ) );
	float Pace => 0.82f + Own( 1 ) * 0.36f;

	protected override void OnStart()
	{
		Feet = WorldPosition;
		Home = Feet;
		Goal = Feet;
		Yaw = Index == 0 ? 0 : WorldRotation.Angles().yaw + ModelYaw;
		Stance = Clips.BL_Idle_Standing;
		ModeUntil = Own( 2 ) * 6;
		RespondAt = -1;
		float tall = 0.95f + Own( 3 ) * 0.1f;
		if ( Index != 0 ) WorldScale = new Vector3( tall, tall, tall );
	}

	protected override void OnFixedUpdate()
	{
		var dir = Scene.First<Playground>();
		if ( !dir.IsValid() ) return;
		bool active = Index <= dir.Active;
		Model.Visible = active;
		if ( !active ) return;
		float dt = Time.Delta * dir.TimeScale;

		if ( Mode == Down )
		{
			// limp: physics has the body. Then the ragdoll fades back into the animation where it came to rest.
			Velocity = Vector3.Zero;
			if ( dir.Clock < DownUntil ) return;
			Model.StopRagdoll( 0.7f );
			Feet = WorldPosition.WithZ( Home.z );
			Rest( dir );
			Playing = uint.MaxValue;
		}
		Hear( dir );
		if ( Index == 0 ) Steer( dir, dt ); else Think( dir, dt );

		Feet += Velocity * dt;
		Model.Move( Feet, Rotation.FromYaw( Yaw + ModelYaw ) );
		Animate( dir );
		FootAbove = MathF.Min( Model.JointPosition( JFootL ).z, Model.JointPosition( JFootR ).z ) - dir.GroundTop;
		if ( dir.UseParticles != 0 ) Effects( dir, dt );
	}

	// ---------------------------------------------------------------- physics in the loop

	/// <summary>Something flying hit this soldier: sparks at the contact, and a hard enough hit takes them off their feet.</summary>
	protected override void OnCollisionStart( Collision c )
	{
		var dir = Scene.First<Playground>();
		if ( !dir.IsValid() || Mode == Down || c.Other.Body.Type != BodyType.Dynamic ) return;
		float hard = c.Contact.NormalSpeed;
		if ( hard < 60 ) return;
		Hits++;
		if ( dir.UseParticles != 0 ) dir.Sparks.BurstAt( (int)MathX.Clamp( hard / 5, 16, 120 ), c.Contact.Point, c.Contact.Normal );
		if ( dir.UseRagdoll == 0 ) return;
		var push = ( -c.Contact.Normal ).WithZ( 0.25f ).Normal;
		Model.Ragdoll( push * MathX.Clamp( hard, 120, 900 ) * 6 );
		Mode = Down;
		DownUntil = dir.Clock + 2.2f + Own( 12 ) * 1.5f;
		RespondAt = -1;
	}

	// ---------------------------------------------------------------- bones driving effects

	/// <summary>
	/// Particles straight off the skeleton: dust where a foot comes down while moving, and trails from the hands while
	/// emoting, brighter the faster the hand moves. The joints are read on the GPU in the same script that moves them.
	/// </summary>
	void Effects( Playground dir, float dt )
	{
		var model = Model;
		var footL = model.JointPosition( JFootL );
		var footR = model.JointPosition( JFootR );
		float ground = Feet.z + 5.5f;      // the ankle's height when the foot is flat
		int planted = ( footL.z < ground ? 1 : 0 ) | ( footR.z < ground ? 2 : 0 );
		float speed = Velocity.Length;
		if ( speed > 70 )
		{
			if ( ( planted & 1 ) != 0 && ( Planted & 1 ) == 0 ) dir.Dust.BurstAt( speed > 180 ? 9 : 4, footL.WithZ( Feet.z + 1 ), Vector3.Up - Velocity.Normal * 0.6f );
			if ( ( planted & 2 ) != 0 && ( Planted & 2 ) == 0 ) dir.Dust.BurstAt( speed > 180 ? 9 : 4, footR.WithZ( Feet.z + 1 ), Vector3.Up - Velocity.Normal * 0.6f );
		}
		Planted = planted;

		var handL = model.JointPosition( JHandL );
		var handR = model.JointPosition( JHandR );
		if ( Mode == Emote && dt > 0 )
		{
			var tint = Color.Lerp( new Color( 0.2f, 0.9f, 1f, 1f ), new Color( 1f, 0.35f, 0.9f, 1f ), Own( 13 ) );
			var vl = ( handL - HandL ) / dt;
			var vr = ( handR - HandR ) / dt;
			if ( vl.Length > 55 && vl.Length < 2000 ) Particles.Emit( handL, vl * 0.15f + Vector3.Up * 6, tint, 2.6f, 0.45f );
			if ( vr.Length > 55 && vr.Length < 2000 ) Particles.Emit( handR, vr * 0.15f + Vector3.Up * 6, tint, 2.6f, 0.45f );
		}
		HandL = handL; HandR = handR;
	}

	// ---------------------------------------------------------------- the player

	void Steer( Playground dir, float dt )
	{
		var keys = Players.Input( Players.Local );
		if ( keys.KeyPressed( Keys.C ) ) Strafe = 1 - Strafe;
		var cam = Scene.First<OrbitCamera>();
		float camYaw = cam.IsValid() ? cam.Yaw : 0;
		var facing = Rotation.FromYaw( camYaw );
		var move = keys.AnalogMove;
		if ( dir.Tour != 0 ) { float t = dir.TourClock; move = t < 13 ? new Vector3( 1, 0, 0 ) : Vector3.Zero; camYaw = t * 28; facing = Rotation.FromYaw( camYaw ); }
		var wish = facing.Forward * move.x + facing.Left * move.y;
		if ( wish.Length > 1 ) wish = wish.Normal;
		float speed = keys.KeyDown( Keys.Shift ) ? SprintPace : keys.KeyDown( Keys.Alt ) ? WalkPace : RunPace;
		if ( dir.Tour != 0 ) speed = dir.TourClock < 5 ? WalkPace : dir.TourClock < 10 ? RunPace : SprintPace;
		if ( Mode == Emote && wish.Length > 0.1f ) Mode = Idle;      // moving cancels an emote
		if ( Mode == Emote ) wish = Vector3.Zero;
		Velocity = Vector3.Lerp( wish * speed, Velocity, MathF.Exp( -9 * dt ) ).WithZ( 0 );
		if ( Strafe != 0 ) Turn( camYaw, 720 * dt );
		else if ( Velocity.Length > 12 ) Turn( MathF.Atan2( Velocity.y, Velocity.x ) * 57.29578f, 540 * dt );
		if ( Mode == Emote && dir.Clock > ModeUntil ) Mode = Idle;
	}

	// ---------------------------------------------------------------- the crowd

	void Think( Playground dir, float dt )
	{
		var player = dir.Player;
		var toPlayer = ( player.IsValid() ? player.Feet : Feet + Vector3.Forward * 10000 ) - Feet;
		float near = toPlayer.Length;

		if ( Mode == Emote || Mode == Fidget )
		{
			Velocity = Vector3.Lerp( Vector3.Zero, Velocity, MathF.Exp( -8 * dt ) );
			if ( dir.Clock > ModeUntil ) Rest( dir );
		}
		else if ( Mode == Walk )
		{
			var to = ( Goal - Feet ).WithZ( 0 );
			if ( to.Length < 8 || dir.Clock > ModeUntil ) Rest( dir );
			else
			{
				Turn( MathF.Atan2( to.y, to.x ) * 57.29578f, 200 * dt );
				float ahead = MathF.Max( Vector3.Dot( to.Normal, Rotation.FromYaw( Yaw ).Forward ), 0 );
				Velocity = Vector3.Lerp( Rotation.FromYaw( Yaw ).Forward * WalkPace * Pace * ahead, Velocity, MathF.Exp( -5 * dt ) );
			}
		}
		else
		{
			Velocity = Vector3.Lerp( Vector3.Zero, Velocity, MathF.Exp( -8 * dt ) );
			// notice the player: turn to them when they come close (the nosier ones from further off)
			if ( near < 90 + Own( 4 ) * 110 && near > 1 ) Turn( MathF.Atan2( toPlayer.y, toPlayer.x ) * 57.29578f, ( 40 + Own( 5 ) * 120 ) * dt );
			if ( dir.Clock > ModeUntil ) Decide( dir );
		}

		// step aside: nobody stands in the player's way
		if ( near < 42 && near > 0.01f && Mode != Emote )
		{
			var away = ( -toPlayer ).WithZ( 0 ).Normal;
			var side = new Vector3( -away.y, away.x, 0 ) * ( Own( 6 ) < 0.5f ? 1f : -1f );
			Goal = Feet + ( away + side * 0.6f ).Normal * 46;
			Mode = Walk;
			ModeUntil = dir.Clock + 1.2f;
			Velocity = Vector3.Lerp( ( Goal - Feet ).Normal * WalkPace * 1.25f, Velocity, MathF.Exp( -10 * dt ) );
		}
	}

	void Rest( Playground dir )
	{
		Mode = Idle;
		Roll++;
		ModeUntil = dir.Clock + 1.5f + Rolled( 1 ) * 5;
	}

	/// <summary>Idle and bored: wander a few steps, change stance, or fidget, by this soldier's temperament.</summary>
	void Decide( Playground dir )
	{
		Roll++;
		float what = Rolled( 2 ), restless = Own( 7 );
		if ( what < 0.25f + restless * 0.3f )
		{
			float a = Rolled( 3 ) * 6.2832f, r = 20 + Rolled( 4 ) * 50;
			Goal = Home + new Vector3( MathF.Cos( a ), MathF.Sin( a ), 0 ) * r;
			Mode = Walk;
			ModeUntil = dir.Clock + 6;
		}
		else if ( what < 0.7f )
		{
			Mode = Fidget;
			Act = FidgetClip( (int)( Rolled( 5 ) * 7 ) );
			ActLoops = 0;
			ModeUntil = dir.Clock + Anim.Duration( Act ) - 0.25f;
		}
		else
		{
			Stance = StanceClip( (int)( Rolled( 6 ) * 4 ) );
			ModeUntil = dir.Clock + 3 + Rolled( 7 ) * 8;
		}
	}

	// ---------------------------------------------------------------- emotes that spread

	/// <summary>
	/// An emote thrown into the crowd reaches each soldier after the time it takes to travel there; nobody is told.
	/// The wave travels along one axis instead of outward, so it sweeps the crowd like a stadium's.
	/// </summary>
	void Hear( Playground dir )
	{
		if ( dir.EmoteCount != SeenEmote )
		{
			SeenEmote = dir.EmoteCount;
			var from = ( Feet - dir.EmoteOrigin ).WithZ( 0 );
			float far = dir.EmoteKind == Playground.Wave ? MathF.Abs( from.y ) : from.Length;
			RespondAt = dir.EmoteClock + far / Playground.RippleSpeed + ( Index == 0 ? 0 : 0.05f + Own( 8 ) * 0.3f );
			RespondKind = dir.EmoteKind;
		}
		if ( RespondAt < 0 || dir.Clock < RespondAt ) return;
		RespondAt = -1;
		Roll++;
		if ( Index != 0 && Rolled( 8 ) < 0.04f ) return;                 // a few don't join in
		Act = EmoteClip( RespondKind, (int)( Rolled( 9 ) * 4 ) );
		ActLoops = RespondKind == Playground.Dance ? 1 : 0;
		Mode = Emote;
		ModeUntil = dir.Clock + ( ActLoops != 0 ? 6 + Rolled( 10 ) * 4 : Anim.Duration( Act ) - 0.25f );
		// most turn to face where it came from
		var to = dir.EmoteOrigin - Feet;
		if ( Index != 0 && RespondKind != Playground.Wave && to.Length > 20 && Rolled( 11 ) < 0.7f ) Yaw = MathF.Atan2( to.y, to.x ) * 57.29578f;
	}

	static uint EmoteClip( int kind, int pick )
	{
		if ( kind == Playground.Wave ) return Clips.EMOT_Happy_ArmsRaised;
		if ( kind == Playground.Salute ) return Clips.EMOT_Greet_Salute;
		if ( kind == Playground.Faint ) return Clips.EMOT_Sad_MelodramaticFaint;
		if ( kind == Playground.Dance ) return ( pick & 1 ) == 0 ? Clips.EMOT_Dance_Twist : Clips.EMOT_Dance_ChestPump;
		if ( kind == Playground.Taunt ) return pick == 0 ? Clips.EMOT_Taunt_LaughAndPoint : pick == 1 ? Clips.EMOT_Taunt_SlowClap : pick == 2 ? Clips.EMOT_Aggressive_Roar_High : Clips.EMOT_Sporty_Flex_Biceps;
		return pick == 0 ? Clips.EMOT_Happy_ArmsRaised : pick == 1 ? Clips.EMOT_Happy_FistPump : pick == 2 ? Clips.EMOT_Greet_Wave : Clips.EMOT_Celebrate_AirGuitar;
	}
	static uint StanceClip( int pick ) => pick == 0 ? Clips.BL_Idle_Standing : pick == 1 ? Clips.IDL_Base : pick == 2 ? Clips.IDL_ArmsFolded_Casual_Loop : Clips.IDL_HandsOnHips_Base_Loop;
	static uint FidgetClip( int pick ) => pick == 0 ? Clips.IDL_Bored_FootTap : pick == 1 ? Clips.IDL_Look_L : pick == 2 ? Clips.IDL_Look_R : pick == 3 ? Clips.IDL_Stretch_Arms
		: pick == 4 ? Clips.IDL_Yawn : pick == 5 ? Clips.IDL_WeightShift_L : Clips.IDL_CheckWatch;

	// ---------------------------------------------------------------- the body

	void Turn( float toYaw, float step )
	{
		float d = toYaw - Yaw;
		d -= 360 * MathF.Floor( ( d + 180 ) / 360 );
		Yaw += MathX.Clamp( d, -step, step );
	}

	/// <summary>
	/// Today's animation: one clip at a time with a crossfade (SkinnedModelRenderer.Play), picked from what the soldier
	/// is doing. This is the part the pose API replaces: blends by speed and direction, layers, look-at, IK.
	/// </summary>
	void Animate( Playground dir )
	{
		float speed = Velocity.WithZ( 0 ).Length;
		uint clip = Stance;
		float rate = 0.9f + Own( 9 ) * 0.2f, fade = 0.25f;
		bool loop = true;
		if ( Mode == Emote || Mode == Fidget ) { clip = Act; loop = ActLoops != 0; rate = 1; fade = 0.2f; }
		else if ( speed > 6 )
		{
			var local = Rotation.FromYaw( -Yaw ) * Velocity;      // X ahead, Y to the left
			int way = MathF.Abs( local.x ) >= MathF.Abs( local.y ) ? ( local.x >= 0 ? 0 : 2 ) : ( local.y > 0 ? 1 : 3 );
			if ( speed > ( RunPace + SprintPace ) * 0.5f && way == 0 ) { clip = Clips.BL_Sprint_F; rate = speed / SprintPace; }
			else if ( speed > ( WalkPace + RunPace ) * 0.5f )
			{
				clip = way == 0 ? Clips.BL_Run_F : way == 1 ? Clips.BL_Run_FwdStrafeL : way == 2 ? Clips.BL_Run_BckStrafeB : Clips.BL_Run_FwdStrafeR;
				rate = speed / RunPace;
			}
			else
			{
				clip = way == 0 ? Clips.BL_Walk_F : way == 1 ? Clips.BL_Walk_FwdStrafeL : way == 2 ? Clips.BL_Walk_BckStrafeB : Clips.BL_Walk_FwdStrafeR;
				rate = speed / WalkPace;
			}
			rate = MathX.Clamp( rate, 0.5f, 1.6f );
			fade = 0.18f;
		}
		rate *= dir.TimeScale;
		// Play restarts a clip, so it is only called for a new clip or a pace that drifted
		if ( clip != Playing || MathF.Abs( rate - PlayingRate ) > 0.2f * PlayingRate )
		{
			Model.Play( clip, rate, loop, clip == Playing ? 0.1f : fade );
			Playing = clip;
			PlayingRate = rate;
		}
	}
}
