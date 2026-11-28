/// <summary>
/// One soldier: the player's (Index 0) or one of the crowd. Every soldier runs this same component with its own
/// state, and its animation is the code in Animate: a pose is a value that gets sampled, blended, layered, leaned,
/// turned to look and pushed about, per instance, on the GPU. No graph: the state machine is the fields below.
/// Who a soldier is (pace, height, restlessness, which stances and fidgets it favours, how fast it reacts) comes from
/// hashes of its Index, so no two behave alike and nothing about them is authored.
/// </summary>
[Title( "Soldier" ), Category( "Animation Playground" ), Icon( "directions_walk" )]
[Animation( Joints = 96, Poses = 12 )]
public sealed class Soldier : GpuComponent
{
	/// <summary>0 = the player's soldier; 1.. = the crowd, nearest the middle first.</summary>
	[Property] public int Index { get; set; }

	// where it is and what it is doing
	[State] public Vector3 Feet;
	[State] public Vector3 Velocity;
	[State] public Vector3 Push;         // acceleration, smoothed: what the body leans into
	[State] public Vector3 Home;
	[State] public Vector3 Goal;
	[State] public float Yaw;            // where the body faces, degrees
	[State] public int Mode;
	[State] public float ModeUntil;      // on the director's clock
	[State] public int Roll;             // counts decisions: seeds the next one
	[State] public int Strafe;           // the player's: face the camera and strafe
	// an act: an emote or a fidget, layered over whatever the legs are doing
	[State] public int Act;              // 0 = none, else 1 + kind * 16 + pick
	[State] public float ActStart, ActEnd;
	[State] public int SeenEmote;        // the director's EmoteCount this soldier has scheduled
	[State] public float RespondAt;
	[State] public int RespondKind;
	// the pose's own state
	[State] public int Stance;
	[State] public float StanceTime;
	[State] public float Stride;         // where in the stride the legs are, 0..1, shared by every gait
	[State] public float ActWeight, LookWeight;
	[State] public Vector3 LookPoint;
	[State] public Vector3 FlinchAxis;
	[State] public float FlinchAt;
	// physics
	[State] public float DownUntil;      // limp until then
	[State] public int Hits;
	[State] public float Tall;           // this soldier's scale
	[State] public int Planted;          // bit 0 / 1: the left / right foot is on the ground
	[State] public float FootAbove;      // the lower ankle's height over the ground's visible surface, inches (the tests read it)

	public const int Idle = 0, Walk = 1, Down = 4;
	public const int Fidgets = 6;        // the act kind after the director's emotes
	const float Inch = 39.37f;           // inches in a metre
	const float WalkPace = 1.4516f * Inch, RunPace = 2.5852f * Inch, SprintPace = 7.243f * Inch;   // what the clips cover (models/clips.json)
	const float ModelYaw = 180;          // the models face the other way along X

	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();
	/// <summary>A number in [0, 1) that is this soldier's own: the same every time for the same k.</summary>
	float Own( uint k ) => Random.Float( Random.Hash( (uint)Index, k ) );
	/// <summary>A fresh roll for this soldier's next decision.</summary>
	float Rolled( uint k ) => Random.Float( Random.Hash( Random.Hash( (uint)Index, (uint)Roll ), k ) );
	float Pace => 0.82f + Own( 1 ) * 0.36f;
	bool Acting( Playground dir ) => Act != 0 && dir.Clock < ActEnd;

	protected override void OnStart()
	{
		Feet = WorldPosition;
		Home = Feet;
		Goal = Feet;
		Yaw = Index == 0 ? 0 : WorldRotation.Angles().yaw + ModelYaw;
		ModeUntil = Own( 2 ) * 6;
		RespondAt = -1;
		Stance = (int)( Own( 14 ) * 8 );
		StanceTime = Own( 15 ) * 5;
		FlinchAt = -100;
		LookPoint = Feet + Rotation.FromYaw( Yaw ).Forward * 200 + Vector3.Up * 60;
		Tall = Index == 0 ? 1 : 0.95f + Own( 3 ) * 0.1f;
		WorldScale = new Vector3( Tall, Tall, Tall );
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
		}
		var before = Velocity;
		Hear( dir );
		if ( Index == 0 ) Steer( dir, dt ); else Think( dir, dt );
		if ( dt > 0 ) Push = Vector3.Lerp( ( Velocity - before ) / dt, Push, MathF.Exp( -10 * dt ) );

		Feet += Velocity * dt;
		// through the kinematic capsule, which takes the GameObject's transform (its own centre is 0.9 m up: the scene's "center").
		// Not SkinnedModelRenderer.Move: with a centred body that adds the centre a second time and the soldier floats.
		Rigidbody.SetKinematicTarget( Feet, Rotation.FromYaw( Yaw + ModelYaw ) );
		if ( dir.UseParticles != 0 ) Effects( dir );
	}

	// ---------------------------------------------------------------- the animation

	/// <summary>
	/// The pose, every frame. Read top to bottom it is the whole "animation graph": legs by speed and direction, an
	/// act over the top, a lean from acceleration, a flinch from the last hit, the head and spine turned to what the
	/// soldier is looking at.
	/// </summary>
	protected override Pose Animate( Skeleton sk, float frame )
	{
		var dir = Scene.First<Playground>();
		if ( !dir.IsValid() || Index > dir.Active || Mode == Down ) return sk.Current();
		float dt = frame * dir.TimeScale;
		var local = ( Rotation.FromYaw( -Yaw ) * Velocity ).WithZ( 0 );      // X ahead, Y to the left
		float speed = local.Length;

		Pose pose = Legs( sk, dt, local, speed );

		// an emote or a fidget: the whole body when standing, from the spine up over moving legs
		bool acting = Acting( dir );
		ActWeight = dir.UseInertial != 0 ? ( acting ? 1f : 0f ) : Anim.Fade( ActWeight, acting, 0.25f, dt );
		if ( ActWeight > 0.001f )
		{
			var over = ActClip( sk, Act ).Sample( dir.Clock - ActStart, Looping( Act ) );
			float still = 1 - MathX.Clamp( speed / 30, 0, 1 );
			pose = pose.Layer( over, sk.Mask( "spine_01" ), ActWeight );
			pose = pose.Layer( over, sk.Mask( "spine_01" ).Inverted, ActWeight * still );
		}
		// a change of what the body is doing is not cross-faded: the jump is measured and decays (toggle N to see the cut)
		if ( dir.UseInertial != 0 ) pose = pose.Inertial( ( acting ? Act : 0 ) * 16 + Stance, 0.12f );

		// lean into acceleration: forward when setting off, back when stopping, into the turn when turning
		var push = Push.WithZ( 0 );
		if ( push.Length > 20 )
		{
			var lean = Rotation.FromAxis( Vector3.Cross( Vector3.Up, push.Normal ), MathX.Clamp( push.Length * 0.02f, 0, 9 ) );
			pose = pose.Rotate( sk.Bone( "spine_01" ), lean, 1 );
			pose = pose.Rotate( sk.Bone( "spine_03" ), lean, 1 );
		}
		// the last hit: the trunk rocks away from it and settles
		float since = dir.Clock - FlinchAt;
		if ( since < 1.2f ) pose = pose.Rotate( sk.Bone( "spine_02" ), Rotation.FromAxis( FlinchAxis, 26 * MathF.Exp( -4.5f * since ) * MathF.Cos( 13 * since ) ), 1 );

		// eyes on something: the head leads, the spine follows
		LookWeight = Anim.Fade( LookWeight, dir.UseLook != 0 && Looks( dir ), 0.35f, dt );
		if ( LookWeight > 0.001f ) pose = IK.LookAt( pose, sk.Bone( "head" ), LookPoint, 75, LookWeight, 4 );

		FootAbove = MathF.Min( pose.Bone( sk.Bone( "foot_l" ) ).Position.z, pose.Bone( sk.Bone( "foot_r" ) ).Position.z ) - dir.GroundTop;
		return pose;
	}

	/// <summary>
	/// Locomotion: a stance when still, then walk, run and sprint blended by speed, each gait a blend of its forward /
	/// back and left / right clips by direction. Every gait is sampled at the same point of the stride, so feet stay in
	/// step through any blend, and the stride advances by the ground actually covered, so feet do not slide.
	/// </summary>
	Pose Legs( Skeleton sk, float dt, Vector3 local, float speed )
	{
		StanceTime += dt * ( 0.9f + Own( 9 ) * 0.2f );
		Pose pose = StanceClip( sk, Stance ).Sample( StanceTime );
		if ( speed < 1.5f ) return pose;

		int slow = speed < RunPace ? 0 : 1;                           // the two gaits either side of this speed
		float paceA = slow == 0 ? WalkPace : RunPace, paceB = slow == 0 ? RunPace : SprintPace;
		float w = MathX.Clamp( ( speed - paceA ) / ( paceB - paceA ), 0, 1 );
		float seconds = MathX.Lerp( GaitSeconds( sk, slow ), GaitSeconds( sk, slow + 1 ), w );
		float covers = MathX.Lerp( paceA, paceB, w );
		Stride += dt / seconds * MathX.Clamp( speed / covers, 0.55f, 1.5f );
		Stride -= MathF.Floor( Stride );

		Pose gait = Gait( sk, slow, local );
		if ( w > 0.01f ) gait = Pose.Blend( gait, Gait( sk, slow + 1, local ), w );
		return Pose.Blend( pose, gait, MathX.Clamp( speed / ( WalkPace * 0.6f ), 0, 1 ) );
	}

	float GaitSeconds( Skeleton sk, int gait ) => gait == 0 ? sk.Clip( "BL_Walk_FwdStrafeF" ).Length : gait == 1 ? sk.Clip( "BL_Run_FwdStrafeF" ).Length : sk.Clip( "BL_Sprint_F" ).Length;

	/// <summary>One gait (0 walk, 1 run, 2 sprint) heading the way the body moves relative to where it faces.</summary>
	Pose Gait( Skeleton sk, int gait, Vector3 local )
	{
		float ax = MathF.Abs( local.x ), ay = MathF.Abs( local.y ), side = ay / MathF.Max( ax + ay, 0.001f );
		Clip along, across;
		if ( gait == 0 )
		{
			along = local.x >= 0 ? sk.Clip( "BL_Walk_FwdStrafeF" ) : sk.Clip( "BL_Walk_BckStrafeB" );
			across = local.y >= 0 ? sk.Clip( "BL_Walk_FwdStrafeL" ) : sk.Clip( "BL_Walk_FwdStrafeR" );
		}
		else
		{
			along = local.x < 0 ? sk.Clip( "BL_Run_BckStrafeB" ) : gait == 2 ? sk.Clip( "BL_Sprint_F" ) : sk.Clip( "BL_Run_FwdStrafeF" );
			across = local.y >= 0 ? sk.Clip( "BL_Run_FwdStrafeL" ) : sk.Clip( "BL_Run_FwdStrafeR" );
		}
		Pose pose = along.Sample( Stride * along.Length );
		if ( side > 0.02f ) pose = Pose.Blend( pose, across.Sample( Stride * across.Length ), side );
		return pose;
	}

	/// <summary>What the soldier looks at, if anything: the player's looks where the camera does; the crowd at the player when he is near, or at where the emote they answer came from.</summary>
	bool Looks( Playground dir )
	{
		var want = LookPoint;
		bool looks = false;
		var head = Feet + Vector3.Up * 62 * Tall;
		if ( Index == 0 )
		{
			var cam = Scene.First<OrbitCamera>();
			if ( cam.IsValid() ) { want = head + new Angles( cam.Pitch - 12, cam.Yaw, 0 ).ToRotation().Forward * 300; looks = true; }
		}
		else
		{
			var player = dir.Player;
			var to = player.Feet + Vector3.Up * 62 - head;
			// the nosier ones notice from further off; nobody cranes at what is behind them
			bool near = to.Length < 110 + Own( 4 ) * 170 && Vector3.Dot( to.Normal, Rotation.FromYaw( Yaw ).Forward ) > -0.35f;
			if ( near ) { want = player.Feet + Vector3.Up * 62; looks = true; }
			else if ( Acting( dir ) && ActKind( Act ) < Fidgets && ActKind( Act ) != Playground.Wave ) { want = dir.EmoteOrigin + Vector3.Up * 60; looks = ( want - head ).Length > 40; }
		}
		LookPoint = Vector3.Lerp( want, LookPoint, MathF.Exp( -8 * Time.Delta ) );
		return looks;
	}

	// ---------------------------------------------------------------- the clips, by name

	static int ActKind( int act ) => ( act - 1 ) / 16;
	static bool Looping( int act ) => ActKind( act ) == Playground.Dance;

	Clip StanceClip( Skeleton sk, int k )
	{
		if ( k == 1 ) return sk.Clip( "IDL_Base" );
		if ( k == 2 ) return sk.Clip( "IDL_ArmsFolded_Casual_Loop" );
		if ( k == 3 ) return sk.Clip( "IDL_HandsOnHips_Base_Loop" );
		if ( k == 4 ) return sk.Clip( "IDL_Posture_Slumped_Loop" );
		if ( k == 5 ) return sk.Clip( "IDL_Posture_Aggressive_Loop" );
		if ( k == 6 ) return sk.Clip( "IDL_Thoughtful_L_Loop" );
		if ( k == 7 ) return sk.Clip( "IDL_ArmsFolded_Grumpy_Loop" );
		return sk.Clip( "BL_Idle_Standing" );
	}

	Clip ActClip( Skeleton sk, int act )
	{
		int kind = ActKind( act ), pick = ( act - 1 ) % 16;
		if ( kind == Playground.Wave ) return sk.Clip( "EMOT_Happy_ArmsRaised" );
		if ( kind == Playground.Faint ) return sk.Clip( "EMOT_Sad_MelodramaticFaint" );
		if ( kind == Playground.Salute ) return pick % 3 == 0 ? sk.Clip( "EMOT_Greet_Salute_Stomp" ) : pick % 3 == 1 ? sk.Clip( "EMOT_Greet_Bow" ) : sk.Clip( "EMOT_Greet_Salute" );
		if ( kind == Playground.Dance )
		{
			if ( pick % 5 == 0 ) return sk.Clip( "EMOT_Dance_Twist" );
			if ( pick % 5 == 1 ) return sk.Clip( "EMOT_Dance_ChestPump" );
			if ( pick % 5 == 2 ) return sk.Clip( "EMOT_Dance_GreasedLightnin" );
			if ( pick % 5 == 3 ) return sk.Clip( "EMOT_Dance_RunningStep" );
			return sk.Clip( "EMOT_Dance_Spin_Slick" );
		}
		if ( kind == Playground.Taunt )
		{
			if ( pick % 8 == 0 ) return sk.Clip( "EMOT_Taunt_LaughAndPoint" );
			if ( pick % 8 == 1 ) return sk.Clip( "EMOT_Taunt_SlowClap" );
			if ( pick % 8 == 2 ) return sk.Clip( "EMOT_Aggressive_Roar_High" );
			if ( pick % 8 == 3 ) return sk.Clip( "EMOT_Sporty_Flex_Biceps" );
			if ( pick % 8 == 4 ) return sk.Clip( "EMOT_Taunt_Raspberry" );
			if ( pick % 8 == 5 ) return sk.Clip( "EMOT_Taunt_MockCrying" );
			if ( pick % 8 == 6 ) return sk.Clip( "EMOT_Aggressive_ThroatSlit" );
			return sk.Clip( "EMOT_Angry_ShakeFist" );
		}
		if ( kind == Playground.Cheer )
		{
			if ( pick % 8 == 0 ) return sk.Clip( "EMOT_Happy_ArmsRaised" );
			if ( pick % 8 == 1 ) return sk.Clip( "EMOT_Happy_FistPump" );
			if ( pick % 8 == 2 ) return sk.Clip( "EMOT_Greet_Wave" );
			if ( pick % 8 == 3 ) return sk.Clip( "EMOT_Celebrate_AirGuitar" );
			if ( pick % 8 == 4 ) return sk.Clip( "EMOT_Celebrate_Clapping_Polite" );
			if ( pick % 8 == 5 ) return sk.Clip( "EMOT_Happy_TwoThumbs_Bold" );
			if ( pick % 8 == 6 ) return sk.Clip( "EMOT_Celebrate_BeatChest" );
			return sk.Clip( "EMOT_Celebrate_Dab" );
		}
		// fidgets
		if ( pick % 12 == 0 ) return sk.Clip( "IDL_Bored_FootTap" );
		if ( pick % 12 == 1 ) return sk.Clip( "IDL_Look_L" );
		if ( pick % 12 == 2 ) return sk.Clip( "IDL_Look_R" );
		if ( pick % 12 == 3 ) return sk.Clip( "IDL_Stretch_Arms" );
		if ( pick % 12 == 4 ) return sk.Clip( "IDL_Yawn" );
		if ( pick % 12 == 5 ) return sk.Clip( "IDL_WeightShift_L" );
		if ( pick % 12 == 6 ) return sk.Clip( "IDL_CheckWatch" );
		if ( pick % 12 == 7 ) return sk.Clip( "IDL_Bored_KickGround" );
		if ( pick % 12 == 8 ) return sk.Clip( "IDL_Stretch_Shoulders" );
		if ( pick % 12 == 9 ) return sk.Clip( "IDL_Inspect_Hands" );
		if ( pick % 12 == 10 ) return sk.Clip( "IDL_HeadNod_Small" );
		return sk.Clip( "IDL_WeightShift_R" );
	}
	/// <summary>How long an act runs, seconds: gameplay code has no skeleton to ask, so emotes get a set time and the pose samples the clip clamped.</summary>
	static float ActSeconds( int act )
	{
		int kind = ActKind( act );
		if ( kind == Playground.Wave ) return 2.6f;
		if ( kind == Playground.Faint ) return 5;
		if ( kind == Playground.Salute ) return 2.8f;
		if ( kind == Playground.Taunt ) return 3.2f;
		if ( kind == Playground.Cheer ) return 2.8f;
		return 3;
	}

	// ---------------------------------------------------------------- the player

	void Steer( Playground dir, float dt )
	{
		var keys = Players.Input( Players.Local );
		if ( keys.KeyPressed( Keys.C ) ) Strafe = 1 - Strafe;
		var cam = Scene.First<OrbitCamera>();
		float camYaw = cam.IsValid() ? cam.Yaw : 0;
		var move = keys.AnalogMove;
		float speed = keys.KeyDown( Keys.Shift ) ? SprintPace : keys.KeyDown( Keys.Alt ) ? WalkPace : RunPace;
		if ( dir.Tour != 0 )
		{
			// the tour walks him in a wide circle: walk, run, sprint, then stand
			float t = dir.TourClock;
			camYaw = t * 28;
			move = t < 13 ? new Vector3( 1, 0, 0 ) : Vector3.Zero;
			speed = t < 5 ? WalkPace : t < 10 ? RunPace : SprintPace;
		}
		var facing = Rotation.FromYaw( camYaw );
		var wish = facing.Forward * move.x + facing.Left * move.y;
		if ( wish.Length > 1 ) wish = wish.Normal;
		Velocity = Vector3.Lerp( wish * speed, Velocity, MathF.Exp( -7 * dt ) ).WithZ( 0 );
		if ( Strafe != 0 ) Turn( camYaw, 720 * dt );
		else if ( Velocity.Length > 12 ) Turn( MathF.Atan2( Velocity.y, Velocity.x ) * 57.29578f, 540 * dt );
	}

	// ---------------------------------------------------------------- the crowd

	void Think( Playground dir, float dt )
	{
		var player = dir.Player;
		var toPlayer = ( player.IsValid() ? player.Feet : Feet + Vector3.Forward * 10000 ) - Feet;
		float near = toPlayer.Length;
		bool acting = Acting( dir );

		if ( Mode == Walk )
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
			if ( !acting && dir.Clock > ModeUntil ) Decide( dir );
		}

		// step aside: nobody stands in the player's way
		if ( near < 42 && near > 0.01f )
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
		else if ( what < 0.7f ) Begin( dir, Fidgets, (int)( Rolled( 5 ) * 12 ) );
		else
		{
			Stance = (int)( Rolled( 6 ) * 8 );
			ModeUntil = dir.Clock + 3 + Rolled( 7 ) * 8;
		}
	}

	void Begin( Playground dir, int kind, int pick )
	{
		Act = 1 + kind * 16 + pick;
		ActStart = dir.Clock;
		ActEnd = dir.Clock + ( Looping( Act ) ? 6 + Rolled( 10 ) * 4 : ActSeconds( Act ) );
		ModeUntil = MathF.Max( ModeUntil, ActEnd + Rolled( 12 ) * 2 );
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
		Begin( dir, RespondKind, (int)( Rolled( 9 ) * 16 ) );
		// some of those standing turn their whole body to where it came from; the rest only look
		var to = dir.EmoteOrigin - Feet;
		if ( Index != 0 && Mode == Idle && RespondKind != Playground.Wave && to.Length > 20 && Rolled( 11 ) < 0.45f ) Yaw = MathF.Atan2( to.y, to.x ) * 57.29578f;
	}

	// ---------------------------------------------------------------- physics in the loop

	/// <summary>
	/// Something flying hit this soldier: sparks at the contact; the trunk rocks away from the blow; a hard enough hit
	/// takes them off their feet (a ragdoll from the pose they were in), and they get up where they come to rest.
	/// </summary>
	protected override void OnCollisionStart( Collision c )
	{
		var dir = Scene.First<Playground>();
		if ( !dir.IsValid() || Mode == Down || c.Other.Body.Type != BodyType.Dynamic ) return;
		float hard = c.Contact.NormalSpeed;
		if ( hard < 40 ) return;
		Hits++;
		if ( dir.UseParticles != 0 ) dir.Sparks.BurstAt( (int)MathX.Clamp( hard / 5, 16, 120 ), c.Contact.Point, c.Contact.Normal );
		var push = ( -c.Contact.Normal ).WithZ( 0 ).Normal;
		FlinchAxis = Vector3.Cross( Vector3.Up, push );
		FlinchAt = dir.Clock;
		if ( dir.UseRagdoll == 0 || hard < 160 ) return;
		Model.Ragdoll( ( push + Vector3.Up * 0.25f ).Normal * MathX.Clamp( hard, 120, 900 ) * 6 );
		Mode = Down;
		DownUntil = dir.Clock + 2.2f + Own( 12 ) * 1.5f;
		RespondAt = -1;
		Act = 0;
	}

	// ---------------------------------------------------------------- bones driving effects

	/// <summary>
	/// Particles straight off the skeleton: dust where a foot comes down while moving, and trails from the hands while
	/// emoting, more the faster the hand moves. The bones are this frame's, read on the GPU by the script that posed them.
	/// </summary>
	void Effects( Playground dir )
	{
		var footL = Bones.World( GameObject, "foot_l" ).Position;
		var footR = Bones.World( GameObject, "foot_r" ).Position;
		float ground = dir.GroundTop + 5.5f * Tall;      // an ankle this low has its foot down
		int planted = ( footL.z < ground ? 1 : 0 ) | ( footR.z < ground ? 2 : 0 );
		float speed = Velocity.Length;
		if ( speed > 70 )
		{
			if ( ( planted & 1 ) != 0 && ( Planted & 1 ) == 0 ) dir.Dust.BurstAt( speed > 180 ? 9 : 4, footL.WithZ( dir.GroundTop + 1 ), Vector3.Up - Velocity.Normal * 0.6f );
			if ( ( planted & 2 ) != 0 && ( Planted & 2 ) == 0 ) dir.Dust.BurstAt( speed > 180 ? 9 : 4, footR.WithZ( dir.GroundTop + 1 ), Vector3.Up - Velocity.Normal * 0.6f );
		}
		Planted = planted;

		if ( !Acting( dir ) || ActKind( Act ) >= Fidgets ) return;
		var tint = Color.Lerp( new Color( 0.2f, 0.9f, 1f, 1f ), new Color( 1f, 0.35f, 0.9f, 1f ), Own( 13 ) );
		var vl = Bones.Velocity( GameObject, "hand_l" );
		var vr = Bones.Velocity( GameObject, "hand_r" );
		if ( vl.Length > 55 && vl.Length < 2000 ) Particles.Emit( Bones.World( GameObject, "hand_l" ).Position, vl * 0.15f + Vector3.Up * 6, tint, 2.6f, 0.45f );
		if ( vr.Length > 55 && vr.Length < 2000 ) Particles.Emit( Bones.World( GameObject, "hand_r" ).Position, vr * 0.15f + Vector3.Up * 6, tint, 2.6f, 0.45f );
	}

	void Turn( float toYaw, float step )
	{
		float d = toYaw - Yaw;
		d -= 360 * MathF.Floor( ( d + 180 ) / 360 );
		Yaw += MathX.Clamp( d, -step, step );
	}
}
