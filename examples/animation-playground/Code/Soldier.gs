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
	/// <summary>How many soldiers of the scene (1 .. this) the director clones the crowd from, one body each.</summary>
	public const int Prototypes = 10;
	// set by the engine on a clone (GameObject.Clone): which one of its batch, and the batch's tag
	/// <summary>Tests: a treadmill. With a speed the soldier stays where it is, faces where it faces and its legs move this way (degrees from its facing, to the left) at this speed (inches a second).</summary>
	[Property] public float ProbeAngle { get; set; }
	[Property] public float ProbeSpeed { get; set; }
	/// <summary>Tests: the treadmill soldier faces this way (degrees) and looks where the camera starts looking (+X), as the player looks where the camera looks.</summary>
	[Property] public float ProbeYaw { get; set; }
	[Property] public int ProbeLook { get; set; }
	[State] public int CloneIndex = -1;
	[State] public int CloneTag;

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
	[State] public int Heading;          // bit 0: moving backwards, bit 1: to the right; flips only past a margin, and the flip is an inertial switch
	[State] public float ActWeight, LookWeight;
	[State] public Vector3 LookPoint;
	[State] public float LookReach, LookAngle;   // the look target's weight by where it is round the body (1 ahead, 0 behind), and its angle off the facing
	[State] public float LookOff;        // tests: the most the look has turned off the body's facing, degrees x weight
	[State] public Vector3 FlinchAxis;
	[State] public float FlinchAt;
	// physics
	[State] public float DownUntil;      // when it last went down; while getting up, when it will stand
	[State] public float Still;          // seconds the limp body has been at rest
	[State] public int Getups;           // how many times it got up: the inertial key changes with it
	[State] public Vector3 Kick;         // a stagger's step: velocity that dies away
	[State] public float FlinchSize;
	[State] public int Hits;
	[State] public float Tall;           // this soldier's scale
	[State] public int Planted;          // bit 0 / 1: the left / right foot is on the ground
	[State] public float FootAbove;      // the lower ankle's height over the ground under it, inches (the tests read it)
	[State] public float GroundL, GroundR;   // the ground's height under each foot (the last rays' hits)
	// the tests read these: nothing may carry the mesh off its GameObject (root motion on top of the code's movement) or shake it
	[State] public float Drift;          // the furthest the pelvis has been from the GameObject sideways, inches
	[State] public int Reversals;        // ticks in which the GameObject moved back against its last step
	[State] public Vector3 LastAt, LastStep;
	[State] public float Born = -1;      // the director's clock when this soldier first ticked
	[State] public float SideTilt, BackTilt, FwdTilt, TurnTilt;
	[State] public float SideAt; [State] public Vector3 SideWhy;   // the most the trunk (pelvis to neck) has leant to a side, back, forward, degrees in the body's frame
	[State] public float FeetCross;      // the least the left ankle has been left of the right one, inches (negative: crossed)

	public const int Idle = 0, Walk = 1, Down = 4, Rising = 5;
	/// <summary>Hits (momentum, N s times inches) under this are a flinch, under the next a stagger, above it the body goes (the ragdoll lab's tiers).</summary>
	const float FlinchBelow = 25 * 39.37f, StaggerBelow = 70 * 39.37f;
	/// <summary>Down until every measured bone is slower than RestSpeed (0.15 m/s) for RestSeconds; up again in RiseSeconds.</summary>
	const float RestSpeed = 6f, RestSeconds = 0.4f, RiseSeconds = 2.6f;
	public const int Fidgets = 6;        // the act kind after the director's emotes
	const float Inch = 39.37f;           // inches in a metre
	const float WalkPace = 1.4516f * Inch, RunPace = 2.5852f * Inch, SprintPace = 7.243f * Inch;   // what the clips cover (models/clips.json)
	const float ModelYaw = 180;          // the models face the other way along X
	const float StepHeight = 14;         // inches: what a soldier steps up without a second thought; higher is a wall
	const int Rayed = 120;               // soldiers nearest the middle feel the ground with rays (three each); the rest stand on the flat
	bool Feels => Index < Rayed;
	uint Ray( uint k ) => (uint)Index * 3u + k;

	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();
	/// <summary>A number in [0, 1) that is this soldier's own: the same every time for the same k.</summary>
	float Own( uint k ) => Random.Float( Random.Hash( (uint)Index, k ) );
	/// <summary>A fresh roll for this soldier's next decision.</summary>
	float Rolled( uint k ) => Random.Float( Random.Hash( Random.Hash( (uint)Index, (uint)Roll ), k ) );
	float Pace => 0.82f + Own( 1 ) * 0.36f;
	bool Acting( Playground dir ) => Act != 0 && dir.Clock < ActEnd;

	protected override void OnStart()
	{
		if ( CloneIndex >= 0 )
		{
			// a soldier the director cloned at run time (Playground.Spawn): the tag says which batch and which soldier it
			// was cloned from; its index follows, and with it everything that makes it itself, and where it stands
			int first = CloneTag / 16, from = CloneTag % 16, kinds = Math.Max( Prototypes, 1 );
			Index = first + 1 + ( ( from - 1 - first ) % kinds + kinds ) % kinds + CloneIndex * kinds;
			var dir = Scene.First<Playground>();
			WorldPosition = Spot( Index, dir.IsValid() ? dir.GroundTop : 0 );
			WorldRotation = Rotation.FromYaw( Own( 22 ) * 360 );
		}
		Feet = WorldPosition;
		Home = Feet;
		Goal = Feet;
		Yaw = Index == 0 ? 0 : WorldRotation.Angles().yaw + ModelYaw;
		if ( ProbeSpeed > 0 ) Yaw = ProbeYaw;
		ModeUntil = Own( 2 ) * 6;
		RespondAt = -1;
		// the player stands straight (BL_Idle_Standing); the crowd gets a random stance, slumped and grumpy ones included
		Stance = Index == 0 ? 0 : (int)( Own( 14 ) * 8 );
		StanceTime = Own( 15 ) * 5;
		FlinchAt = -100;
		LookPoint = Feet + Rotation.FromYaw( Yaw ).Forward * 200 + Vector3.Up * 60;
		Tall = Index == 0 ? 1 : 0.95f + Own( 3 ) * 0.1f;
		WorldScale = new Vector3( Tall, Tall, Tall );
	}

	/// <summary>
	/// Where crowd soldier i stands when it is cloned at run time: on a sunflower spiral round the player (one soldier per
	/// 4.4 m², nearest first, so a bigger crowd grows outward), pushed further out where it would stand on the drill yard
	/// or in a drill squad's ring. Metres in the spiral, inches out.
	/// </summary>
	Vector3 Spot( int i, float ground )
	{
		float a = i * 2.39996f + ( Own( 20 ) - 0.5f ) * 0.3f;
		float r = MathF.Sqrt( 5.2f * 5.2f + i * 4.4f / 3.14159f ) + ( Own( 21 ) - 0.5f ) * 0.7f;
		var along = new Vector3( MathF.Cos( a ), MathF.Sin( a ), 0 );
		for ( int k = 0; k < 48; k++ )
		{
			var p = along * r;
			bool yard = p.x > 3 && p.x < 25 && MathF.Abs( p.y ) < 4.6f;
			bool squads = ( p - new Vector3( -7, -9, 0 ) ).Length < 4.2f || ( p - new Vector3( -7, 9, 0 ) ).Length < 4.2f;
			if ( !yard && !squads ) break;
			r += 0.8f;
		}
		return ( along * r * Inch ).WithZ( ground );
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
			// limp: physics has the body until it has come to rest (measured, not timed), then it gets up from there
			Velocity = Vector3.Zero;
			Settle( dt );
			float down = dir.Clock - DownUntil;
			if ( ( Still > RestSeconds && down > 1.6f + Own( 12 ) ) || down > 9 ) GetUp( dir );
			return;
		}
		if ( Mode == Rising )
		{
			Velocity = Vector3.Zero;
			Rigidbody.SetKinematicTarget( Feet, Rotation.FromYaw( Yaw + ModelYaw ) );
			if ( dir.Clock < DownUntil ) return;
			Rest( dir );
		}
		var before = Velocity;
		Hear( dir );
		if ( ProbeSpeed > 0 ) Velocity = Rotation.FromYaw( Yaw + ProbeAngle ).Forward * ProbeSpeed;
		else if ( Index == 0 ) Steer( dir, dt ); else Think( dir, dt );
		if ( dt > 0 ) Push = Vector3.Lerp( ( Velocity - before ) / dt, Push, MathF.Exp( -10 * dt ) );

		if ( ProbeSpeed > 0 ) { }
		else if ( Feels ) Tread( dir, dt ); else Feet += Velocity * dt;
		Feet += Kick * dt;                   // a stagger's step
		Kick *= MathF.Exp( -5 * dt );
		// through the kinematic capsule, which takes the GameObject's transform (its own centre is 0.9 m up: the scene's "center").
		// Not SkinnedModelRenderer.Move: with a centred body that adds the centre a second time and the soldier floats.
		Rigidbody.SetKinematicTarget( Feet, Rotation.FromYaw( Yaw + ModelYaw ) );
		Effects( dir );
		Watch( dir );
	}

	/// <summary>Keeps the two numbers the tests check: how far the mesh strays from where the code puts the soldier, and how often the soldier jerks back.</summary>
	void Watch( Playground dir )
	{
		var at = WorldPosition;
		if ( Born < 0 ) Born = dir.Clock;
		if ( dir.Clock < Born + 0.5f ) { LastAt = at; LastStep = Vector3.Zero; return; }      // a clone arrives where it was cloned from, then where it stands
		var step = ( at - LastAt ).WithZ( 0 );
		if ( step.Length > 0.05f )
		{
			if ( LastStep.Length > 0.05f && Vector3.Dot( step, LastStep ) < 0 ) Reversals++;
			LastStep = step;
		}
		LastAt = at;
		if ( dir.Clock > DownUntil + 2 && dir.Clock > 0.5f ) Drift = MathF.Max( Drift, ( Bones.World( GameObject, "pelvis" ).Position - at ).WithZ( 0 ).Length / Tall );
	}

	/// <summary>
	/// Walking on whatever is there: a ray a little ahead of the feet finds the ground the next step lands on. Low
	/// enough, the soldier goes up or down it (steps, a ramp, slabs); too high, it is a wall and stops him.
	/// </summary>
	void Tread( Playground dir, float dt )
	{
		var hit = Physics.Result( Ray( 0 ) );
		bool solid = hit.Hit && hit.Body.Type == BodyType.Static;      // the ground and the yard; not another soldier's capsule or a crate
		float under = solid ? hit.HitPosition.z : Feet.z;      // nothing found (the ray started inside something): stay at this height
		if ( under > Feet.z + StepHeight ) Velocity = Vector3.Zero;      // a wall: the cast was ahead of the feet
		else Feet = Feet.WithZ( MathX.Lerp( under, Feet.z, MathF.Exp( -14 * dt ) ) );
		Feet += Velocity * dt;
		var ahead = Feet + Velocity.WithZ( 0 ) * 0.12f;
		Physics.RaycastAt( Ray( 0 ), ahead + Vector3.Up * 34, Vector3.Down, 90, Rigidbody );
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
		if ( Mode == Rising )
		{
			// up from the pose the ragdoll left: the packs have no get-up clip, the faint emote ends with one; the jump from
			// the lying pose is carried by the inertial blend
			var up = sk.Clip( "EMOT_Sad_MelodramaticFaint" );
			var rise = up.Sample( up.Length - ( DownUntil - dir.Clock ), false ).LockRoot();
			return rise.Inertial( 1000000 + Getups, 0.22f );
		}
		float dt = frame * dir.TimeScale;
		var local = ( Rotation.FromYaw( -Yaw ) * Velocity ).WithZ( 0 );      // X ahead, Y to the left
		float speed = local.Length;

		Pose pose = Legs( sk, dt, local, speed );

		// an emote or a fidget: the whole body when standing, from the spine up over moving legs
		bool acting = Acting( dir );
		ActWeight = dir.UseInertial != 0 ? ( acting ? 1f : 0f ) : Anim.Fade( ActWeight, acting, 0.25f, dt );
		if ( ActWeight > 0.001f )
		{
			var over = ActClip( sk, Act ).Sample( dir.Clock - ActStart, Looping( Act ) ).LockRoot();
			float still = 1 - MathX.Clamp( speed / 30, 0, 1 );
			pose = pose.Layer( over, sk.Mask( "spine_01" ), ActWeight );
			pose = pose.Layer( over, sk.Mask( "spine_01" ).Inverted, ActWeight * still );
		}
		// a change of what the body is doing is not cross-faded: the jump is measured and decays (toggle N to see the cut)
		if ( dir.UseInertial != 0 ) pose = pose.Inertial( ( ( acting ? Act : 0 ) * 16 + Stance ) * 4 + Heading + 2000000 * ( Getups & 1 ), 0.12f );

		// lean into acceleration: forward when setting off, back when stopping, into the turn when turning
		var push = Push.WithZ( 0 );
		if ( push.Length > 20 )
		{
			// at most 8 degrees in all, shared by the lower and the upper spine
			var lean = Rotation.FromAxis( Vector3.Cross( Vector3.Up, push.Normal ), MathX.Clamp( push.Length * 0.012f, 0, 8 ) );
			pose = pose.Rotate( sk.Bone( "spine_01" ), lean, 0.5f );
			pose = pose.Rotate( sk.Bone( "spine_03" ), lean, 0.5f );
		}
		// the last hit: the trunk rocks away from it and settles
		float since = dir.Clock - FlinchAt;
		if ( since < 1.2f ) pose = pose.Rotate( sk.Bone( "spine_02" ), Rotation.FromAxis( FlinchAxis, FlinchSize * MathF.Exp( -4.5f * since ) * MathF.Cos( 13 * since ) ), 1 );

		// eyes on something: the head leads, the spine follows
		LookWeight = Anim.Fade( LookWeight, dir.UseLook != 0 && Looks( dir ), 0.35f, dt );
		// only what is in front of the body: the head and neck share the turn (the trunk stays with the legs), up to 60 degrees,
		// and let go as the target moves round to the side and behind (a head that chases what is behind twists the trunk)
		float look = LookWeight * LookReach;
		if ( look > 0.001f ) pose = IK.LookAt( pose, sk.Bone( "head" ), LookPoint, 60, look, 2 );
		LookOff = MathF.Max( LookOff, dir.Clock > 1 ? look * LookAngle : 0 );

		// feet on the ground that is really there
		if ( Feels ) pose = Plant( sk, pose, dir );
		else { GroundL = dir.GroundTop; GroundR = dir.GroundTop; }
		FootAbove = MathF.Min( pose.Bone( sk.Bone( "foot_l" ) ).Position.z - GroundL, pose.Bone( sk.Bone( "foot_r" ) ).Position.z - GroundR );
		Posture( sk, pose, dir );
		return pose;
	}

	/// <summary>The numbers the tests check the pose by: how far the trunk leans in the body's own frame, and whether the feet cross.</summary>
	void Posture( Skeleton sk, Pose pose, Playground dir )
	{
		if ( dir.Clock < 1 ) { SideTilt = 0; BackTilt = 0; FwdTilt = 0; TurnTilt = 0; FeetCross = 100; return; }
		var face = Rotation.FromYaw( Yaw );
		var trunk = ( pose.Bone( sk.Bone( "neck_01" ) ).Position - pose.Bone( sk.Bone( "pelvis" ) ).Position ).Normal;
		float side = MathF.Asin( MathX.Clamp( Vector3.Dot( trunk, face.Left ), -1, 1 ) ) * 57.29578f;
		float ahead = MathF.Asin( MathX.Clamp( Vector3.Dot( trunk, face.Forward ), -1, 1 ) ) * 57.29578f;
		// while the body is being pushed about (setting off, stopping, turning) it is meant to lean: that is counted apart
		if ( Push.WithZ( 0 ).Length > 60 ) { TurnTilt = MathF.Max( TurnTilt, MathF.Max( MathF.Abs( side ), MathF.Abs( ahead ) ) ); }
		else
		{
			if ( MathF.Abs( side ) > SideTilt ) { SideAt = dir.Clock; SideWhy = new Vector3( Velocity.Length, LookWeight * LookReach, ActWeight ); }
			SideTilt = MathF.Max( SideTilt, MathF.Abs( side ) );
			BackTilt = MathF.Max( BackTilt, -ahead );
			FwdTilt = MathF.Max( FwdTilt, ahead );
		}
		var feet = pose.Bone( sk.Bone( "foot_l" ) ).Position - pose.Bone( sk.Bone( "foot_r" ) ).Position;
		FeetCross = MathF.Min( FeetCross, Vector3.Dot( feet, face.Left ) );
	}

	/// <summary>
	/// Foot IK: a ray down through each foot finds the ground under it (last tick's answer, asked again for the next).
	/// The hips drop so the lower foot reaches, then each leg is solved so its foot stands on its own bit of ground,
	/// tilted to it. With the toggle off the rays still run (the tests measure the gap) and the feet follow the clip.
	/// </summary>
	Pose Plant( Skeleton sk, Pose pose, Playground dir )
	{
		var footL = sk.Bone( "foot_l" );
		var footR = sk.Bone( "foot_r" );
		var atL = pose.Bone( footL ).Position;
		var atR = pose.Bone( footR ).Position;
		var hitL = Physics.Result( Ray( 1 ) );
		var hitR = Physics.Result( Ray( 2 ) );
		Physics.RaycastAt( Ray( 1 ), atL.WithZ( Feet.z + 30 ), Vector3.Down, 70, Rigidbody );
		Physics.RaycastAt( Ray( 2 ), atR.WithZ( Feet.z + 30 ), Vector3.Down, 70, Rigidbody );
		// only the ground counts: a ray that lands on a soldier walked through (a capsule's top is 6 ft up) or a crate is no step
		bool onL = hitL.Hit && hitL.Body.Type == BodyType.Static, onR = hitR.Hit && hitR.Body.Type == BodyType.Static;
		GroundL = onL ? hitL.HitPosition.z : Feet.z;
		GroundR = onR ? hitR.HitPosition.z : Feet.z;
		if ( dir.UseIK == 0 ) return pose;
		// the clip stands on a flat floor at the feet's height: lower the hips by what the lower foot's ground is under that
		float drop = MathF.Min( MathF.Min( GroundL, GroundR ) - Feet.z, 0 );
		if ( drop < -0.2f ) pose = pose.Offset( sk.Bone( "pelvis" ), Vector3.Up * MathF.Max( drop, -14 ) );
		if ( onL ) pose = IK.FootPlant( pose, footL, hitL.HitPosition, hitL.Normal, 1 );
		if ( onR ) pose = IK.FootPlant( pose, footR, hitR.HitPosition, hitR.Normal, 1 );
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
		Pose pose = StanceClip( sk, Index == 0 ? 0 : Stance ).Sample( StanceTime ).LockRoot();
		if ( speed < 1.5f ) return pose;
		// which way the legs go, with a margin so a strafe straight sideways does not flicker between forward and back clips
		if ( local.x < -0.25f * speed ) Heading |= 1; else if ( local.x > 0.25f * speed ) Heading &= ~1;
		if ( local.y < -0.25f * speed ) Heading |= 2; else if ( local.y > 0.25f * speed ) Heading &= ~2;

		int slow = speed < RunPace ? 0 : 1;                           // the two gaits either side of this speed
		float paceA = slow == 0 ? WalkPace : RunPace, paceB = slow == 0 ? RunPace : SprintPace;
		float w = MathX.Clamp( ( speed - paceA ) / ( paceB - paceA ), 0, 1 );
		float seconds = MathX.Lerp( GaitSeconds( sk, slow ), GaitSeconds( sk, slow + 1 ), w );
		float covers = MathX.Lerp( paceA, paceB, w );
		Stride += dt / seconds * MathX.Clamp( speed / covers, 0.55f, 1.5f );
		Stride -= MathF.Floor( Stride );

		Pose gait = Gait( sk, slow, local );
		if ( w > 0.01f ) gait = Pose.Blend( gait, Gait( sk, slow + 1, local ), w );
		// the clips carry their travel on the root joint; the soldier is moved by its velocity, so the root stays put
		return Pose.Blend( pose, gait.LockRoot(), MathX.Clamp( speed / ( WalkPace * 0.6f ), 0, 1 ) );
	}

	float GaitSeconds( Skeleton sk, int gait ) => gait == 0 ? sk.Clip( "BL_Walk_FwdStrafeF" ).Length : gait == 1 ? sk.Clip( "BL_Run_FwdStrafeF" ).Length : sk.Clip( "BL_Sprint_F" ).Length;

	/// <summary>One gait (0 walk, 1 run, 2 sprint) heading the way the body moves relative to where it faces.</summary>
	Pose Gait( Skeleton sk, int gait, Vector3 local )
	{
		float ax = MathF.Abs( local.x ), ay = MathF.Abs( local.y ), side = ay / MathF.Max( ax + ay, 0.001f );
		Clip along, across;
		if ( gait == 0 )
		{
			along = ( Heading & 1 ) == 0 ? sk.Clip( "BL_Walk_FwdStrafeF" ) : sk.Clip( "BL_Walk_BckStrafeB" );
			across = ( Heading & 2 ) == 0 ? sk.Clip( "BL_Walk_FwdStrafeL" ) : sk.Clip( "BL_Walk_FwdStrafeR" );
		}
		else
		{
			along = ( Heading & 1 ) != 0 ? sk.Clip( "BL_Run_BckStrafeB" ) : gait == 2 ? sk.Clip( "BL_Sprint_F" ) : sk.Clip( "BL_Run_FwdStrafeF" );
			across = ( Heading & 2 ) == 0 ? sk.Clip( "BL_Run_FwdStrafeL" ) : sk.Clip( "BL_Run_FwdStrafeR" );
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
		if ( ProbeLook != 0 ) { want = head + new Vector3( 1, 0, -0.03f ) * 300; looks = true; }
		else if ( Index == 0 )
		{
			var cam = Scene.First<OrbitCamera>();
			// the player looks the way the camera faces, but nearly level: the orbit camera sits above him looking down, and
			// copying its pitch bowed his head and neck toward the ground whenever he stood still
			if ( cam.IsValid() ) { want = head + new Angles( MathX.Clamp( ( cam.Pitch - 14 ) * 0.15f, -6, 6 ), cam.Yaw, 0 ).ToRotation().Forward * 300; looks = true; }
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
		// how far round from the body's facing the target is: full weight within 55 degrees, none past 100; and never
		// further up or down than 35 degrees
		var aim = LookPoint - head;
		float flat = aim.WithZ( 0 ).Length;
		if ( flat > 0.01f && MathF.Abs( aim.z ) > flat * 0.7f ) LookPoint = head + aim.WithZ( 0 ) + Vector3.Up * MathF.Sign( aim.z ) * flat * 0.7f;
		float c = flat > 0.01f ? Vector3.Dot( aim.WithZ( 0 ) / flat, Rotation.FromYaw( Yaw ).Forward ) : 1;
		LookAngle = MathF.Acos( MathX.Clamp( c, -1, 1 ) ) * 57.29578f;
		LookReach = MathX.Clamp( ( c + 0.17f ) / ( 0.57f + 0.17f ), 0, 1 );
		return looks;
	}

	// ---------------------------------------------------------------- the clips, by name

	static int ActKind( int act ) => ( act - 1 ) / 16;
	static bool Looping( int act ) => ActKind( act ) == Playground.Dance;

	static readonly ClipName[] Stances = { "BL_Idle_Standing", "IDL_Base", "IDL_ArmsFolded_Casual_Loop", "IDL_HandsOnHips_Base_Loop", "IDL_Posture_Slumped_Loop", "IDL_Posture_Aggressive_Loop", "IDL_Thoughtful_L_Loop", "IDL_ArmsFolded_Grumpy_Loop" };
	static readonly ClipName[] Salutes = { "EMOT_Greet_Salute_Stomp", "EMOT_Greet_Bow", "EMOT_Greet_Salute" };
	static readonly ClipName[] Dances = { "EMOT_Dance_Twist", "EMOT_Dance_ChestPump", "EMOT_Dance_GreasedLightnin", "EMOT_Dance_RunningStep", "EMOT_Dance_Spin_Slick" };
	static readonly ClipName[] Taunts = { "EMOT_Taunt_LaughAndPoint", "EMOT_Taunt_SlowClap", "EMOT_Aggressive_Roar_High", "EMOT_Sporty_Flex_Biceps", "EMOT_Taunt_Raspberry", "EMOT_Taunt_MockCrying", "EMOT_Aggressive_ThroatSlit", "EMOT_Angry_ShakeFist" };
	static readonly ClipName[] Cheers = { "EMOT_Happy_ArmsRaised", "EMOT_Happy_FistPump", "EMOT_Greet_Wave", "EMOT_Celebrate_AirGuitar", "EMOT_Celebrate_Clapping_Polite", "EMOT_Happy_TwoThumbs_Bold", "EMOT_Celebrate_BeatChest", "EMOT_Celebrate_Dab" };
	static readonly ClipName[] FidgetClips = { "IDL_Bored_FootTap", "IDL_Look_L", "IDL_Look_R", "IDL_Stretch_Arms", "IDL_Yawn", "IDL_WeightShift_L", "IDL_CheckWatch", "IDL_Bored_KickGround", "IDL_Stretch_Shoulders", "IDL_Inspect_Hands", "IDL_HeadNod_Small", "IDL_WeightShift_R" };

	Clip StanceClip( Skeleton sk, int k ) => sk.Clip( Stances[k & 7] );

	Clip ActClip( Skeleton sk, int act ) => sk.Clip( ActName( act ) );

	/// <summary>The clip an act plays: its kind's table, picked by the act's number.</summary>
	static ClipName ActName( int act )
	{
		int kind = ActKind( act ), pick = ( act - 1 ) % 16;
		if ( kind == Playground.Wave ) return "EMOT_Happy_ArmsRaised";
		if ( kind == Playground.Faint ) return "EMOT_Sad_MelodramaticFaint";
		if ( kind == Playground.Salute ) return Salutes[pick % 3];
		if ( kind == Playground.Dance ) return Dances[pick % 5];
		if ( kind == Playground.Taunt ) return Taunts[pick % 8];
		if ( kind == Playground.Cheer ) return Cheers[pick % 8];
		return FidgetClips[pick % 12];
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
			// the tour takes him straight over the drill yard: up the steps and across the deck at a walk, down the
			// ramp and over the slabs at a run, then he stands
			float t = dir.TourClock;
			camYaw = 0;
			move = t < 12.5f ? new Vector3( 1, 0, 0 ) : Vector3.Zero;
			speed = t < 8 ? WalkPace : RunPace;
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

		MindTheCamera( dir );
		// somebody sprints past: the ones standing nearby look after him, to the side he went (the jumpier from further off)
		if ( player.IsValid() && !acting && Mode == Idle && near < 90 + Own( 16 ) * 110 && player.Velocity.Length > RunPace * 1.4f )
		{
			var side = Vector3.Dot( toPlayer, Rotation.FromYaw( Yaw ).Left );
			Roll++;
			Begin( dir, Fidgets, side > 0 ? 1 : 2 );         // IDL_Look_L / IDL_Look_R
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

	/// <summary>Nobody stands in the camera's face either.</summary>
	void MindTheCamera( Playground dir )
	{
		var lens = ( Camera.Main.WorldPosition - Feet ).WithZ( 0 );
		if ( lens.Length > 64 || lens.Length < 0.01f ) return;
		Goal = Feet - lens.Normal * 70;
		Mode = Walk;
		ModeUntil = dir.Clock + 1.5f;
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
			Stance = Index == 0 ? 0 : (int)( Rolled( 6 ) * 8 );
			ModeUntil = dir.Clock + 3 + Rolled( 7 ) * 8;
		}
	}

	void Begin( Playground dir, int kind, int pick )
	{
		Act = 1 + kind * 16 + pick;
		ActStart = dir.Clock;
		// as long as its clip runs (asked of this soldier's skeleton), a dance for as long as it likes
		float length = Clips.Duration( GameObject, ActName( Act ) );
		ActEnd = dir.Clock + ( Looping( Act ) ? 6 + Rolled( 10 ) * 4 : length > 0.1f ? length : 3 );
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
		if ( !dir.IsValid() || Mode == Down || Mode == Rising || c.Other.Body.Type != BodyType.Dynamic ) return;
		float speed = c.Contact.NormalSpeed;
		if ( speed < 30 ) return;
		Hits++;
		if ( dir.UseParticles != 0 ) dir.Sparks.BurstAt( (int)MathX.Clamp( speed / 5, 16, 120 ), c.Contact.Point, c.Contact.Normal );
		// the hit's size is the momentum the crate could hand over: reduced mass times closing speed
		float m = c.Other.Body.Mass, reduced = m * 80 / ( m + 80 );
		var push = ( -c.Contact.Normal ).WithZ( 0 ).Normal;
		uint roll = Random.Hash( (uint)Index, (uint)Time.Tick + 7u );
		Sound.PlayAt( Sfx.CrateBody + (int)( Random.Float( roll ) * Sfx.CrateBodyCount ) % Sfx.CrateBodyCount, c.Contact.Point, MathX.Clamp( speed / 400, 0.4f, 1 ), 0.9f + 0.2f * Random.Float( Random.Hash( roll, 1u ) ) );
		Knock( dir, ( push + Vector3.Up * 0.12f ).Normal * reduced * speed * 1.15f, c.Contact.Point );
	}

	/// <summary>
	/// A hit of this impulse at this point. Light: the trunk rocks away from it. Medium: harder, and a step to stay up.
	/// Hard (and ragdolls on, R): the body goes limp from the pose it is in, the part nearest the point taking the blow.
	/// </summary>
	void Knock( Playground dir, Vector3 impulse, Vector3 point )
	{
		float size = impulse.Length;
		var push = impulse.WithZ( 0 ).Normal;
		FlinchAxis = Vector3.Cross( Vector3.Up, push );
		FlinchAt = dir.Clock;
		if ( size < StaggerBelow || dir.UseRagdoll == 0 )
		{
			float s = MathF.Min( size, StaggerBelow );
			FlinchSize = s < FlinchBelow ? 14 + 12 * s / FlinchBelow : 34 + 14 * ( s - FlinchBelow ) / ( StaggerBelow - FlinchBelow );
			if ( s >= FlinchBelow ) Kick = push * s / 80 * 1.6f;      // the feet take the body's share (80 kg) and lose it in a step or two
			return;
		}
		Model.Ragdoll( impulse, point );
		uint roll = Random.Hash( (uint)Index, (uint)Time.Tick + 11u );
		Sound.PlayAt( Sfx.BodyThud + (int)( Random.Float( roll ) * Sfx.BodyThudCount ) % Sfx.BodyThudCount, Feet, 1, 0.9f + 0.2f * Random.Float( Random.Hash( roll, 1u ) ) );
		Mode = Down;
		DownUntil = dir.Clock;
		Still = 0;
		Kick = Vector3.Zero;
		RespondAt = -1;
		Act = 0;
		// the capsule the soldier walks with does not belong among the bodies: parked under the ground while limp
		Rigidbody.SetKinematicTarget( Feet - Vector3.Up * 400, Rotation.FromYaw( Yaw + ModelYaw ) );
	}

	/// <summary>How long the body has been at rest: the fastest of the pelvis, the head, the hands and the feet.</summary>
	void Settle( float dt )
	{
		float v = Bones.Velocity( GameObject, "pelvis" ).Length;
		v = MathF.Max( v, Bones.Velocity( GameObject, "head" ).Length );
		v = MathF.Max( v, MathF.Max( Bones.Velocity( GameObject, "hand_l" ).Length, Bones.Velocity( GameObject, "hand_r" ).Length ) );
		v = MathF.Max( v, MathF.Max( Bones.Velocity( GameObject, "foot_l" ).Length, Bones.Velocity( GameObject, "foot_r" ).Length ) );
		Still = v < RestSpeed ? Still + dt : 0;
	}

	/// <summary>Up from where the body lies, facing along it (where the head was from the front, towards the feet from the back).</summary>
	void GetUp( Playground dir )
	{
		var pelvis = Bones.World( GameObject, "pelvis" ).Position;
		var along = Bones.World( GameObject, "head" ).Position - pelvis;
		var across = Bones.World( GameObject, "upperarm_r" ).Position - Bones.World( GameObject, "upperarm_l" ).Position;
		bool front = Vector3.Cross( along, across ).z < 0;
		var facing = ( front ? along : -along ).WithZ( 0 );
		if ( facing.Length > 1 ) Yaw = MathF.Atan2( facing.y, facing.x ) * 57.29578f;
		Feet = pelvis.WithZ( Feet.z );
		Model.StopRagdoll( 0.25f );
		Rigidbody.SetTransform( Feet, Rotation.FromYaw( Yaw + ModelYaw ) );
		Mode = Rising;
		DownUntil = dir.Clock + RiseSeconds;
		Getups++;
	}

	// ---------------------------------------------------------------- bones driving effects

	/// <summary>
	/// Particles straight off the skeleton: dust where a foot comes down while moving, and trails from the hands while
	/// emoting, more the faster the hand moves. The bones are this frame's, read on the GPU by the script that posed them.
	/// </summary>
	/// <summary>One footstep: the deck is wood, the steps and the ramp metal, the floor and the slabs concrete; louder at a run.</summary>
	void Step( Vector3 at, float height, float speed )
	{
		uint roll = Random.Hash( (uint)Index, (uint)Time.Tick );
		int first = height > 36 ? Sfx.StepWood : height > 12 ? Sfx.StepMetal : Sfx.StepConcrete;
		int count = height > 36 ? Sfx.StepWoodCount : height > 12 ? Sfx.StepMetalCount : Sfx.StepConcreteCount;
		float loud = MathX.Clamp( 0.35f + speed / 300, 0.35f, 1f ) * ( 0.85f + 0.15f * Random.Float( Random.Hash( roll, 2u ) ) );
		Sound.PlayAt( first + (int)( Random.Float( roll ) * count ) % count, at, loud, 0.92f + 0.16f * Random.Float( Random.Hash( roll, 1u ) ), 1100 );
	}

	void Effects( Playground dir )
	{
		var footL = Bones.World( GameObject, "foot_l" ).Position;
		var footR = Bones.World( GameObject, "foot_r" ).Position;
		float lift = 5.5f * Tall;      // an ankle this low over its ground has its foot down
		int planted = ( footL.z < GroundL + lift ? 1 : 0 ) | ( footR.z < GroundR + lift ? 2 : 0 );
		float speed = Velocity.Length;
		bool landL = ( planted & 1 ) != 0 && ( Planted & 1 ) == 0, landR = ( planted & 2 ) != 0 && ( Planted & 2 ) == 0;
		if ( speed > 70 && dir.UseParticles != 0 )
		{
			if ( landL ) dir.Dust.BurstAt( speed > 180 ? 9 : 4, footL.WithZ( GroundL + 1 ), Vector3.Up - Velocity.Normal * 0.6f );
			if ( landR ) dir.Dust.BurstAt( speed > 180 ? 9 : 4, footR.WithZ( GroundR + 1 ), Vector3.Up - Velocity.Normal * 0.6f );
		}
		// a footstep where the IK put the foot down, by what it landed on, for the player and the few crowd soldiers right by the camera (a hundred at once flood the voices)
		if ( speed > 20 && ( landL || landR ) && ( Index == 0 || ( Index < 60 && ( Camera.Main.WorldPosition - Feet ).Length < 400 ) ) )
		{
			float ground = landL ? GroundL : GroundR;
			Step( landL ? footL.WithZ( GroundL ) : footR.WithZ( GroundR ), ground - dir.GroundTop, speed );
		}
		Planted = planted;

		if ( dir.UseParticles == 0 || !Acting( dir ) || ActKind( Act ) >= Fidgets ) return;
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
