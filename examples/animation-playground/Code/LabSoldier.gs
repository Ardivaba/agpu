/// <summary>
/// A soldier of the ragdoll lab. It stands at its spot until the lab gives a command, then is dropped, pushed or hit;
/// how hard decides what happens (docs/ragdolls.md, "The switch from animation, hits, and getting up"):
/// a light hit is a flinch in the animation, a medium one a stagger, a hard one takes the body: a ragdoll from the
/// pose it was in, with the impulse where the hit landed. The body is down until it has come to rest (measured, not
/// timed), then gets up facing the way it lies, from the pose the ragdoll left it in.
/// The same three steps (Knock, Settle, GetUp) are what Soldier.gs does in the playground.
/// </summary>
[Title( "Lab Soldier" ), Category( "Animation Playground" ), Icon( "accessibility_new" )]
[Animation( Joints = 96, Poses = 8 )]
public sealed class LabSoldier : GpuComponent
{
	/// <summary>0 .. Row - 1: the row; Row: the stairs' soldier; above: the pile.</summary>
	[Property] public int Index { get; set; }

	[State] public Vector3 Home;
	[State] public float HomeYaw;
	[State] public Vector3 Feet;
	[State] public float Yaw;
	[State] public int Mode;
	[State] public float ModeAt;         // the lab's clock when Mode began
	[State] public int Seen;             // the lab's command count this soldier has acted on
	[State] public float Still;          // seconds the limp body has been slow
	[State] public int OnFront;          // how it lay when it started to get up
	[State] public int PoseKey;          // changes when the pose jumps (limp to getting up): the inertial blend's key
	[State] public Vector3 FlinchAxis;
	[State] public float FlinchAt, FlinchSize;
	[State] public Vector3 Kick;         // a stagger's step: velocity that dies away
	[State] public Vector3 LiftImpulse;  // what a lifted soldier is let go with
	[State] public float Speed;          // the fastest of the measured bones, inches a second (the tests read it)

	public const int Stand = 0, Lifted = 1, Limp = 2, Rising = 3;
	const float Inch = 39.37f;
	const float ModelYaw = 180;          // the models face the other way along X
	/// <summary>Impulses under this are a flinch, under the next a stagger, above it the body goes (N s times inches).</summary>
	const float FlinchBelow = 25 * Inch, StaggerBelow = 70 * Inch;
	/// <summary>Slower than this (0.15 m/s) for RestSeconds is "at rest".</summary>
	const float RestSpeed = 6f, RestSeconds = 0.4f;

	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();
	float Own( uint k ) => Random.Float( Random.Hash( (uint)Index, k ) );

	protected override void OnStart()
	{
		Home = WorldPosition;
		HomeYaw = WorldRotation.Angles().yaw + ModelYaw;
		Feet = Home;
		Yaw = HomeYaw;
		FlinchAt = -100;
	}

	protected override void OnFixedUpdate()
	{
		var lab = Scene.First<RagdollLab>();
		if ( !lab.IsValid() ) return;
		float now = lab.Clock, dt = Time.Delta * lab.TimeScale;
		if ( lab.Count != Seen ) { Seen = lab.Count; Obey( lab ); }

		if ( Mode == Lifted && now - ModeAt > 0.3f ) Fall( lab, LiftImpulse, Vector3.Zero );
		if ( Mode == Limp )
		{
			Settle( dt );
			bool rested = Still > RestSeconds && now - ModeAt > 0.8f;
			if ( lab.AutoGetUp != 0 && ( rested || now - ModeAt > 9 ) && now - ModeAt > 1.6f + Own( 3 ) ) GetUp( lab );
			return;      // physics has the body: the capsule waits where it was parked
		}
		if ( Mode == Rising && now - ModeAt > RiseSeconds ) { Mode = Stand; ModeAt = now; }

		Feet += Kick * dt;
		Kick *= MathF.Exp( -5 * dt );
		// through the kinematic capsule, which takes the GameObject's transform (its own centre is 0.9 m up: the scene's "center")
		Rigidbody.SetKinematicTarget( Feet, Rotation.FromYaw( Yaw + ModelYaw ) );
	}

	// ---------------------------------------------------------------- the lab's commands

	void Obey( RagdollLab lab )
	{
		int c = lab.Command;
		bool row = Index < lab.Row && ( lab.Target < 0 || lab.Target == Index );
		if ( c == RagdollLab.Reset ) { Back( lab ); return; }
		if ( c == RagdollLab.GetUp ) { if ( Mode == Limp && ( row || Index >= lab.Row ) ) GetUp( lab ); return; }
		var ahead = Rotation.FromYaw( Yaw ).Forward;
		var left = Rotation.FromYaw( Yaw + 90 ).Forward;
		if ( c == RagdollLab.Drop && row && Mode == Stand ) Lift( lab, 2 * Inch, 0, Vector3.Zero );
		if ( c == RagdollLab.PushFront && row && Mode == Stand ) Knock( lab, ( -ahead + Vector3.Up * 0.15f ) * lab.PushImpulse, Feet + Vector3.Up * 51 + ahead * 6 );
		if ( c == RagdollLab.PushBack && row && Mode == Stand ) Knock( lab, ( ahead + Vector3.Up * 0.15f ) * lab.PushImpulse, Feet + Vector3.Up * 51 - ahead * 6 );
		if ( c == RagdollLab.PushSide && row && Mode == Stand ) Knock( lab, ( left + Vector3.Up * 0.15f ) * lab.PushImpulse, Feet + Vector3.Up * 51 - left * 8 );
		// the stairs' soldier is shoved off the top step, always hard enough to go
		if ( c == RagdollLab.Stairs && Index == lab.Row && Mode == Stand ) Fall( lab, ( ahead + Vector3.Up * 0.07f ) * 150 * Inch, Feet + Vector3.Up * 55 );
		// the pile: lifted over one spot at staggered heights, tilted every way, and let go
		if ( c == RagdollLab.Pile && Index > lab.Row && Mode == Stand ) Lift( lab, ( 1.2f + 0.8f * ( Index - lab.Row - 1 ) ) * Inch, 1, Vector3.Zero );
	}

	void Lift( RagdollLab lab, float height, int tilted, Vector3 impulse )
	{
		Mode = Lifted;
		ModeAt = lab.Clock;
		LiftImpulse = impulse;
		var at = Feet + Vector3.Up * height;
		var rot = Rotation.FromYaw( Yaw + ModelYaw );
		if ( tilted != 0 )
		{
			at = ( lab.PileSpot + new Vector3( Own( 5 ) - 0.5f, Own( 6 ) - 0.5f, 0 ) * 28 ).WithZ( Feet.z + height );
			rot = Rotation.FromAxis( Rotation.FromYaw( Own( 7 ) * 360 ).Forward, 35 + 60 * Own( 8 ) ) * rot;
		}
		Rigidbody.SetTransform( at, rot );
		Rigidbody.SetKinematicTarget( at, rot );
	}

	void Back( RagdollLab lab )
	{
		if ( Mode == Limp ) Model.StopRagdoll( 0 );
		Mode = Stand;
		ModeAt = lab.Clock;
		Feet = Home;
		Yaw = HomeYaw;
		Kick = Vector3.Zero;
		PoseKey++;
		Rigidbody.SetTransform( Feet, Rotation.FromYaw( Yaw + ModelYaw ) );
	}

	// ---------------------------------------------------------------- knock, settle, get up

	/// <summary>
	/// A hit of this impulse (N s times inches) at this point. Light: the trunk rocks away from it. Medium: that, harder,
	/// and a step to stay up. Hard: the body goes limp from the pose it is in, with the impulse where it landed.
	/// </summary>
	void Knock( RagdollLab lab, Vector3 impulse, Vector3 point )
	{
		float size = impulse.Length;
		var push = impulse.WithZ( 0 ).Normal;
		if ( size < StaggerBelow )
		{
			FlinchAxis = Vector3.Cross( Vector3.Up, push );
			FlinchAt = lab.Clock;
			FlinchSize = size < FlinchBelow ? 14 + 12 * size / FlinchBelow : 34 + 14 * ( size - FlinchBelow ) / ( StaggerBelow - FlinchBelow );
			// a stagger: the feet take the body's share of the momentum (80 kg) and lose it in a step or two
			if ( size >= FlinchBelow ) Kick = push * size / 80 * 1.6f;
			return;
		}
		Fall( lab, impulse, point );
	}

	void Fall( RagdollLab lab, Vector3 impulse, Vector3 point )
	{
		Model.Ragdoll( impulse, point );   // the part nearest the point takes the hit there (and turns), the rest moves the body
		Mode = Limp;
		ModeAt = lab.Clock;
		Still = 0;
		Kick = Vector3.Zero;
		// the capsule the soldier walks with does not belong in a pile of bodies: parked under the ground while limp
		Rigidbody.SetKinematicTarget( Feet - Vector3.Up * 400, Rotation.FromYaw( Yaw + ModelYaw ) );
	}

	/// <summary>How long the body has been at rest: the fastest of the pelvis, the head, the hands and the feet under RestSpeed.</summary>
	void Settle( float dt )
	{
		float v = Bones.Velocity( GameObject, "pelvis" ).Length;
		v = MathF.Max( v, Bones.Velocity( GameObject, "head" ).Length );
		v = MathF.Max( v, MathF.Max( Bones.Velocity( GameObject, "hand_l" ).Length, Bones.Velocity( GameObject, "hand_r" ).Length ) );
		v = MathF.Max( v, MathF.Max( Bones.Velocity( GameObject, "foot_l" ).Length, Bones.Velocity( GameObject, "foot_r" ).Length ) );
		Speed = v;
		Still = v < RestSpeed ? Still + dt : 0;
	}

	const float RiseSeconds = 2.6f;

	/// <summary>
	/// Up from where the body lies: on its front or its back by the chest's facing, turned to the line of the body, the
	/// feet under the pelvis. The pose is not cut: the inertial blend carries the lying pose into the get-up clip.
	/// </summary>
	void GetUp( RagdollLab lab )
	{
		var pelvis = Bones.World( GameObject, "pelvis" ).Position;
		var head = Bones.World( GameObject, "head" ).Position;
		var across = Bones.World( GameObject, "upperarm_r" ).Position - Bones.World( GameObject, "upperarm_l" ).Position;
		var along = head - pelvis;
		var chest = Vector3.Cross( along, across );      // out of the chest
		OnFront = chest.z < 0 ? 1 : 0;
		// from the front one ends up facing where the head pointed; from the back one sits up towards the feet
		var facing = ( OnFront != 0 ? along : -along ).WithZ( 0 );
		if ( facing.Length > 1 ) Yaw = MathF.Atan2( facing.y, facing.x ) * 57.29578f;
		Feet = pelvis.WithZ( lab.GroundTop );
		Model.StopRagdoll( 0.25f );
		Rigidbody.SetTransform( Feet, Rotation.FromYaw( Yaw + ModelYaw ) );
		Mode = Rising;
		ModeAt = lab.Clock;
		PoseKey++;
	}

	// ---------------------------------------------------------------- the pose

	protected override Pose Animate( Skeleton sk, float frame )
	{
		var lab = Scene.First<RagdollLab>();
		if ( !lab.IsValid() || Mode == Limp ) return sk.Current();
		float now = lab.Clock;
		Pose pose = sk.Clip( "BL_Idle_Standing" ).Sample( now + Index * 0.37f );
		if ( Mode == Rising )
		{
			// the packs have no lying-to-standing clip: the faint emote ends with one (its last RiseSeconds)
			var up = sk.Clip( "EMOT_Sad_MelodramaticFaint" );
			float t = up.Length - RiseSeconds + ( now - ModeAt );
			if ( t < up.Length ) pose = up.Sample( t, false );
		}
		pose = pose.Inertial( PoseKey, Mode == Rising ? 0.22f : 0.12f );
		float since = now - FlinchAt;
		if ( since < 1.4f ) pose = pose.Rotate( sk.Bone( "spine_02" ), Rotation.FromAxis( FlinchAxis, FlinchSize * MathF.Exp( -4.5f * since ) * MathF.Cos( 13 * since ) ), 1 );
		return pose;
	}

	/// <summary>A crate: the hit's size is the momentum it could hand over (reduced mass times closing speed).</summary>
	protected override void OnCollisionStart( Collision c )
	{
		var lab = Scene.First<RagdollLab>();
		if ( !lab.IsValid() || Mode != Stand || c.Other.Body.Type != BodyType.Dynamic ) return;
		float speed = c.Contact.NormalSpeed;
		if ( speed < 30 ) return;
		float m = c.Other.Body.Mass, reduced = m * 80 / ( m + 80 );
		var push = ( -c.Contact.Normal ).WithZ( 0 ).Normal;
		Knock( lab, ( push + Vector3.Up * 0.12f ).Normal * reduced * speed * 1.15f, c.Contact.Point );
	}
}
