// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium-room/src/main.rs: rise_sides, musc_rise, MUSC_STIFF, MUSC_HELP;
// delirium-room getup.rs: DOWN_SECS, RISE_BLEND, Clips::start; delirium-room gamenums.rs: LYING_HEAD, FATAL;
// delirium-data fall.rs: lean, lies_on_ragdoll, FallAndGetUp::next, default_get_up; delirium-data getup.rs: made,
// get_up_rate, SimpleGetUp, BlendFromNm's rates; delirium nm.rs: task_pose, task_pose_control, Agent::active_pose;
// nmpose.rs: Pose::update), a reconstruction of GTA IV's Euphoria, ported to the GPU.
// The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>
/// Getting up after a fall: the room's muscle get-up (delirium-room main.rs rise_sides + musc_rise, get-up mode
/// "muscles": "the clip's poses as NMPose's; he can fail") with GTA's get-up flow around it.
///
/// The flow, as the reference runs it:
/// - Down. The room's test (main.rs:1536): health >= FATAL (kv79), the head less than LYING_HEAD (kv24) above the
///   pelvis, and the pelvis moving under 0.2 m/s. After DOWN_SECS (2 s) of that, he gets up (main.rs:1538).
/// - Front or back. fall.rs lies_on_ragdoll picks the get-up group: lies 2 or 4.. is GET_UP_BACK (SimpleFall's
///   `matches!(ped.lies(), 2 | 4..)`), anything else GET_UP. getup.rs SimpleGetUp state 1 switches GET_UP to GET_UP_BACK
///   when the transition came from the back.
/// - Speed. getup.rs made: the want (normal, fast, injured below kv26 health, slow below kv249 or after a shot). The
///   clip rate comes from BlendFromNm::look's rate for the want (fast kv138, injured 0.5, slow kv18), times SimpleGetUp's
///   get_up_rate draw.
/// - The muscles. nm::task_pose (Pose::new(MUSC_STIFF 11, 12)): stopAllBehaviours, then setStiffness with a body
///   stiffness drawn in [11, 12]. Every frame, task_pose_control sets Agent.incoming to the pose and calls
///   active_pose(None): every effector's desired angle is the pose's. The room's help pushes the pelvis toward the
///   clip's pelvis: m (40 (target - at) - 8 v), clamped to MUSC_HELP (0.5) m g (main.rs:1586).
/// - Up. When the clip ends: "bodyBalance start=true" (main.rs:1593). The room's animated get-up builds a new Agent at
///   the clip's end frames (main.rs:1512), so the Agent is no longer fallen; here fallen clears at the handover.
///
/// The citizen has no get-up clips, so the clip is a sequence of authored key poses in effector angles (GuKeys). They
///   go through the reference's own pose machinery: the brain's own incoming pose (XIncomingOwn / XSetIncomingRel, as
///   nmrs::incoming_rows would read a clip's part frames), then AgentActivePose. Everything stays physical: muscles pull,
///   the ground pushes back, and a shove or a missed step drops him. A failed get-up goes into catchFall. He settles,
///   and after DOWN_SECS he tries again.
///
/// The keys (GuKeys): 0 roll A and 1 roll B (from the back: the near arm and knee cross over and he rolls onto the
///   front, GTA's ragdoll_trans_back transition), 2 prone (hands under the shoulders), 3 push (arms straighten, knees
///   draw in), 4 hands and knees, 5 step (one foot forward), 6 kneel on one knee, 7 rise, 8 stand. They are authored
///   for the roll to his left (his right side crosses over). The other side mirrors them: left and right joints swap,
///   and the trunk's lean2 and twist negate.
///
/// MsgGetUp (57): start now if he's down (p.x 1 skips the wait). MsgGetUpStop (66): end a get-up and go limp.
/// AutoGetUp off: only MsgGetUp starts one.
/// </summary>
public sealed partial class RagdollBrain
{
	[Property] public bool AutoGetUp { get; set; } = true;
	/// <summary>The roll's help torque, as a share of MUSC_HELP's budget (0 the muscles roll him alone).</summary>
	[Property] public float RollHelp { get; set; } = 1f;

	/// <summary>[r*4]: x key + 1 (0 off), y time in the sequence (s, rate scaled), z rate, w side (+1 roll left, -1 right).
	/// [r*4+1]: x the still timer (s), y 1 from the back, z attempts, w the ground height.
	/// [r*4+2]: xyz the pelvis last think, w the key the progress check last saw.
	/// [r*4+3]: x start key, y height at the start of the help, z, w spare.</summary>
	[Buffer( MaxRagdolls * 4 )] public Vector4[] GuState;
	/// <summary>The lying pose the first key blends from (the clip's lay frames; Rise.lay), per joint.</summary>
	[Buffer( MaxRagdolls * Joints )] public Vector4[] GuLay;

	/// <summary>A get-up is running (the locomotion drive and the balancer stand down).</summary>
	public bool GuActive( int r ) => GuState[r * 4].x > 0.5f;

	const int GuKeyCount = 9;
	const int GuKeyProne = 2, GuKeyKneel = 6, GuKeyStand = 8;
	/// <summary>getup.rs DOWN_SECS; RISE_BLEND is kv17; MUSC_STIFF (11, 12); MUSC_HELP 0.5 (main.rs:1357).</summary>
	const float GuDownSecs = 2f, GuStiffLow = 11f, GuStiffHigh = 12f, GuHelp = 0.5f, GuChestHelp = 0.5f;

	/// <summary>The keys in effector angles [lean1, lean2, twist], 20 joints each (joint order: hipL kneeL ankleL hipR
	/// kneeR ankleR spine0..3 neck head clavL shoulderL elbowL wristL clavR shoulderR elbowR wristR). Conventions
	/// (docs/ragdoll-port.md, citizen-joints.json): hip lean1 + flexes, lean2 + adducts; knee - flexes; ankle
	/// lean1 + dorsiflexes; spine lean1 + extends, lean2 + leans right, twist + turns left; neck likewise, twist + looks
	/// left; shoulder lean1 + raises the arm forward, lean2 + brings it in to the side; elbow + flexes.</summary>
	static readonly float[] GuKeys = {
		// 0 rollA
		0.3f, -0.1f, 0f,  -0.4f, 0f, 0f,  0f, 0f, 0f,  1.3f, 0.4f, 0.3f,  -1.6f, 0f, 0f,  0f, 0f, 0f,  -0.1f, 0.05f, 0.22f,  -0.1f, 0.05f, 0.22f,  -0.1f, 0.05f, 0.22f,  -0.1f, 0.05f, 0.22f,  -0.35f, 0f, 0.6f,  -0.2f, 0f, 0.3f,  0f, 0f, 0f,  1.9f, -0.5f, 0f,  0.3f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  1.7f, 0.9f, 0f,  0.4f, 0f, 0f,  0f, 0f, 0f,
		// 1 rollB
		0.1f, -0.2f, 0f,  -0.3f, 0f, 0f,  0f, 0f, 0f,  0.9f, 0.35f, 0.2f,  -1.2f, 0f, 0f,  0f, 0f, 0f,  -0.05f, 0.05f, 0.25f,  -0.05f, 0.05f, 0.25f,  -0.05f, 0.05f, 0.25f,  -0.05f, 0.05f, 0.25f,  0.1f, 0f, 0.6f,  0.1f, 0f, 0.3f,  0f, 0f, 0f,  1.6f, -0.4f, 0f,  0.6f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  1.2f, 0.6f, 0f,  0.9f, 0f, 0f,  0f, 0f, 0f,
		// 2 prone
		0f, 0f, 0f,  -0.25f, 0f, 0f,  -0.4f, 0f, 0f,  0f, 0f, 0f,  -0.25f, 0f, 0f,  -0.4f, 0f, 0f,  0.05f, 0f, 0f,  0.05f, 0f, 0f,  0.05f, 0f, 0f,  0.05f, 0f, 0f,  0.3f, 0f, 0f,  0.15f, 0f, 0f,  0f, 0f, 0f,  0.6f, 0.2f, 0f,  1.9f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0.6f, 0.2f, 0f,  1.9f, 0f, 0f,  0f, 0f, 0f,
		// 3 push
		1.25f, -0.05f, 0f,  -1.9f, 0f, 0f,  -0.6f, 0f, 0f,  1.25f, -0.05f, 0f,  -1.9f, 0f, 0f,  -0.6f, 0f, 0f,  -0.15f, 0f, 0f,  -0.15f, 0f, 0f,  -0.15f, 0f, 0f,  -0.15f, 0f, 0f,  0.3f, 0f, 0f,  0.15f, 0f, 0f,  0f, 0f, 0f,  1.3f, 0.25f, 0f,  0.35f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  1.3f, 0.25f, 0f,  0.35f, 0f, 0f,  0f, 0f, 0f,
		// 4 quad
		1.5f, -0.05f, 0f,  -1.65f, 0f, 0f,  -0.7f, 0f, 0f,  1.5f, -0.05f, 0f,  -1.65f, 0f, 0f,  -0.7f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0.4f, 0f, 0f,  0.2f, 0f, 0f,  0f, 0f, 0f,  1.45f, 0.25f, 0f,  0.1f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  1.45f, 0.25f, 0f,  0.1f, 0f, 0f,  0f, 0f, 0f,
		// 5 step
		1.1f, -0.05f, 0f,  -1.9f, 0f, 0f,  -0.7f, 0f, 0f,  2f, -0.15f, 0f,  -2.1f, 0f, 0f,  0.25f, 0f, 0f,  -0.08f, 0f, 0f,  -0.08f, 0f, 0f,  -0.08f, 0f, 0f,  -0.08f, 0f, 0f,  0.45f, 0f, 0f,  0.2f, 0f, 0f,  0f, 0f, 0f,  1.4f, 0.25f, 0f,  0.15f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  1.2f, 0.4f, 0f,  0.25f, 0f, 0f,  0f, 0f, 0f,
		// 6 kneel
		0.15f, -0.05f, 0f,  -1.6f, 0f, 0f,  -0.7f, 0f, 0f,  1.55f, -0.1f, 0f,  -1.55f, 0f, 0f,  0.2f, 0f, 0f,  -0.12f, 0f, 0f,  -0.12f, 0f, 0f,  -0.12f, 0f, 0f,  -0.12f, 0f, 0f,  0.15f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0.5f, 0.35f, 0f,  0.6f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0.6f, 0.35f, 0f,  0.7f, 0f, 0f,  0f, 0f, 0f,
		// 7 rise
		0.45f, -0.05f, 0f,  -0.9f, 0f, 0f,  -0.2f, 0f, 0f,  0.85f, -0.05f, 0f,  -0.95f, 0f, 0f,  0.25f, 0f, 0f,  -0.2f, 0f, 0f,  -0.2f, 0f, 0f,  -0.2f, 0f, 0f,  -0.2f, 0f, 0f,  0.1f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0.4f, 0.35f, 0f,  0.5f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0.4f, 0.35f, 0f,  0.5f, 0f, 0f,  0f, 0f, 0f,
		// 8 stand
		0.08f, 0f, 0f,  -0.12f, 0f, 0f,  0.04f, 0f, 0f,  0.08f, 0f, 0f,  -0.12f, 0f, 0f,  0.04f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0.05f, 0.45f, 0f,  0.35f, 0f, 0f,  0f, 0f, 0f,  0f, 0f, 0f,  0.05f, 0.45f, 0f,  0.35f, 0f, 0f,  0f, 0f, 0f,
	};
	/// <summary>Per key: the time (s at rate 1) to blend into it from the key before.</summary>
	static readonly float[] GuKeyTime = { 0.7f, 0.8f, 0.7f, 0.9f, 0.6f, 0.8f, 0.9f, 0.8f, 0.9f };
	/// <summary>Per key: the pelvis height above the ground the help pushes toward (the clip's pelvis; 0 no help), and how
	/// far it pulls the pelvis over the feet (0 not at all, 1 over them).</summary>
	static readonly float[] GuKeyHeight = { 0f, 0f, 0f, 0.48f, 0.56f, 0.5f, 0.55f, 0.72f, 0.8f };
	/// <summary>Per key: the chest height the chest help pushes toward (0 none). A clip gives every part a frame, and the
	/// arms alone cannot press the trunk up: the muscles act in acceleration units on the arm's light subtree.</summary>
	static readonly float[] GuKeyChest = { 0f, 0f, 0f, 0.45f, 0.6f, 0.55f, 0.95f, 1.05f, 1.25f };
	/// <summary>Per key: the trunk's pitch, the spine axis's angle from up (rad; -1 no pitch help): the clip's root
	/// orientation, which the room's clip carries and the muscles alone (loaded hips and spine) cannot hold.</summary>
	static readonly float[] GuKeyPitch = { -1f, -1f, 1.5f, 1.3f, 1.45f, 1.3f, 0.2f, 0.5f, 0f };
	static readonly float[] GuKeyOver = { 0f, 0f, 0f, 0f, 0f, 0.2f, 0.4f, 0.8f, 1f };
	/// <summary>The mirror image of each joint (left and right swap).</summary>
	static readonly int[] GuMirror = { 3, 4, 5, 0, 1, 2, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 12, 13, 14, 15 };

	/// <summary>Key k's effector angles for joint j, mirrored for the roll to the right (side -1).</summary>
	Vector3 GuKey( int k, int j, float side )
	{
		int src = side > 0f ? j : GuMirror[j];
		int o = (k * Joints + src) * 3;
		var e = new Vector3( GuKeys[o], GuKeys[o + 1], GuKeys[o + 2] );
		if ( side < 0f && j >= 6 && j <= 11 ) { e.y = -e.y; e.z = -e.z; }
		return e;
	}
	/// <summary>The rotation, child part relative to parent part, that reads effector angles e at joint j: the inverse of
	/// Character::angle_at (rel = rage_parent x rotation(raw) x conj(rage_child)), so incoming_angle gives e back.</summary>
	Vector4 GuRel( int j, Vector3 e )
	{
		Vector4 q;
		if ( Three( j ) )
		{
			float r0 = Flip( j, 0 ) ? -e.x - LimMid( j, 0 ) : e.x - LimMid( j, 0 );
			float r1 = Flip( j, 1 ) ? -e.y - LimMid( j, 1 ) : e.y - LimMid( j, 1 );
			float r2 = Flip( j, 2 ) ? -e.z - LimMid( j, 2 ) : e.z - LimMid( j, 2 );
			q = MrpRotation( r2, r0, r1 );
		}
		else q = new Vector4( 0f, 0f, MathF.Sin( e.x * 0.5f ), MathF.Cos( e.x * 0.5f ) );
		return QNorm( QMul( QMul( RageParent( j ), q ), QConj( RageChild( j ) ) ) );
	}

	/// <summary>fall.rs lean: 0 front, 2 back, 1 left side, kv0 right side, from the ped's right (x_z) and forward (y_z)
	/// axes' heights.</summary>
	static int GuLean( float xz, float yz )
	{
		if ( MathF.Abs( xz ) > MathF.Abs( yz ) ) return xz < 0f ? 1 : Ki0;
		return yz < 0f ? 0 : 2;
	}
	/// <summary>fall.rs lies_on_ragdoll. The ped frame is the pelvis link frame (a up the spine, b left, c back): right =
	/// -b, forward = -c.</summary>
	int GuLies( int r )
	{
		var m = PartOf( r, 0 ).m;
		var up = WorldUp();
		float xz = -Vector3.Dot( m.b, up ), yz = -Vector3.Dot( m.c, up );
		if ( MathF.Abs( yz ) > Kv119 ) return GuLean( xz, yz );
		float spine = Vector3.Dot( PPos( r, JointChild( Spine3 ) ), up );
		float low = spine - 0.5f;
		float f0 = Vector3.Dot( PPos( r, JointChild( AnkleL ) ), up ), f1 = Vector3.Dot( PPos( r, JointChild( AnkleR ) ), up );
		if ( f0 < low || !(f1 >= low) ) return Ki1;
		return GuLean( xz, yz );
	}

	/// <summary>The ground under him: the lowest world contact this step (the solver's doll.hit), else the last one.</summary>
	float GuGround( int r )
	{
		var solver = Scene.First<Ragdoll>();
		float g = 1e30f;
		for ( int k = 0; k < Parts; k++ )
		{
			if ( (Touch( r, k ) & 32) == 0 ) continue;
			var h = solver.Hit[r * Parts + k];
			if ( h.w > 0.5f ) g = MathF.Min( g, Vector3.Dot( h.xyz, WorldUp() ) );
		}
		var s1 = GuState[r * 4 + 1];
		if ( g < 1e29f ) { s1.w = g; GuState[r * 4 + 1] = s1; }
		return s1.w;
	}

	/// <summary>Start: the get-up choice (made, lies, the rate), then task_pose: stopAllBehaviours and setStiffness.</summary>
	void GuStart( int r )
	{
		int lies = GuLies( r );
		bool back = lies == 2 || lies >= 4;
		var m = PartOf( r, 0 ).m;
		// roll toward the side he already leans on: right side up (x_z > 0) rolls him to his left
		float side = -Vector3.Dot( m.b, WorldUp() ) >= 0f ? 1f : -1f;
		if ( !back ) side = (((int)GuState[r * 4 + 1].z) & 1) == 0 ? 1f : -1f;   // the kneeling knee alternates
		// made: prev = the balance task (the NM balance he fell out of), no wish, not the player
		uint seed = TaskSeed[r];
		float health = HpHealth( r );
		int want = Ki359;
		if ( health < Kv26 ) want = 0x65;
		else if ( health < Kv249 ) want = 0x67;
		float rate = want == 0x65 ? 0.5f : (want == 0x67 ? Kv18 : 1f);
		rate *= GuGetUpRate( GbRandNext( ref seed ) & 0x7FFFu );
		float k = GbRandFloatInRange( ref seed, GuStiffLow, GuStiffHigh );
		TaskSeed[r] = seed;
		int start = back ? 0 : GuKeyProne;
		var s1 = GuState[r * 4 + 1];
		GuState[r * 4] = new Vector4( (float)(start + 1), 0f, rate, side );
		GuState[r * 4 + 1] = new Vector4( 0f, back ? 1f : 0f, s1.z, s1.w );
		GuState[r * 4 + 2] = new Vector4( PPos( r, 0 ), (float)start );
		GuState[r * 4 + 3] = new Vector4( (float)start, 0f, 0f, 0f );
		for ( int j = 0; j < Joints; j++ ) GuLay[r * Joints + j] = new Vector4( Actual( r, j ), 0f );
		// task_pose: Pose::update's "stopAllBehaviours", "setStiffness start bodyStiffness=k" (damping 1, mask fb)
		XStopAll( r );
		XQueue( r, MsgSetStiffness, new Vector4( k, 1f, (float)MaskFb, 0f ), new Vector4( 0f, 0f, 0f, 0f ) );
		// the arms press him up: "setStiffness bodyStiffness=kv139 mask=ua", the Euphoria stiffness ceiling
		XQueue( r, MsgSetStiffness, new Vector4( Kv139, 1f, (float)MaskUa, 0f ), new Vector4( 0f, 0f, 0f, 0f ) );
		XIncomingOwn( r, true );
	}
	/// <summary>The end: the own incoming pose off. Up hands over to bodyBalance (the room's "bodyBalance start=true",
	/// the new Agent no longer fallen); failed goes into catchFall and waits to try again.</summary>
	void GuEnd( int r, bool up, bool fall )
	{
		var s = GuState[r * 4]; s.x = 0f; GuState[r * 4] = s;
		var s1 = GuState[r * 4 + 1]; s1.x = 0f; s1.z = up ? 0f : s1.z + 1f; GuState[r * 4 + 1] = s1;
		XIncomingOwn( r, false );
		if ( up )
		{
			SetFallen( r, false );
			XBalanceBegin( r ); XBalancePost( r, 0f );
		}
		else if ( fall ) XCatchFallStart( r );
	}
	/// <summary>A message that hands him to another behaviour ends the get-up (SimpleGetUp::make_abortable).</summary>
	void GuMessage( int r, int msg, Vector4 p )
	{
		if ( msg == MsgGetUp )
		{
			if ( !GuActive( r ) && !HpNoGetUp( r ) ) { if ( p.x > 0.5f ) GuStart( r ); else { var s1 = GuState[r * 4 + 1]; s1.x = MathF.Max( s1.x, 0f ); GuState[r * 4 + 1] = s1; GuState[r * 4 + 3] = new Vector4( GuState[r * 4 + 3].x, GuState[r * 4 + 3].y, 1f, 0f ); } }
			return;
		}
		if ( !GuActive( r ) ) return;
		if ( msg == MsgGetUpStop ) { GuEnd( r, false, false ); return; }
		bool takesOver = msg == MsgBodyBalance || msg == MsgBodyRelax || msg == MsgShotRelax || msg == MsgShot || msg == MsgFlinch
			|| (msg >= MsgCatchFall && msg <= MsgGrab) || (msg >= MsgBodyFoetal && msg <= MsgPedalLegs) || msg == MsgStaggerFall
			|| msg == MsgSmartFall || msg == MsgInjuredOnGround || (msg >= MsgYanked && msg <= MsgCarried) || msg == MsgTask;
		if ( takesOver ) GuEnd( r, false, false );
	}

	/// <summary>Once per think, after the behaviours, before the drive (the room calls rise() before the agent steps).</summary>
	void GuTick( int r, float dt )
	{
		var up = WorldUp();
		var pelvis = PPos( r, 0 );
		var s2 = GuState[r * 4 + 2];
		float ground = GuGround( r );
		if ( !GuActive( r ) )
		{
			// the room's down test: health, lying (head low), still (main.rs:1536); learned and walking ragdolls aren't
			var s1 = GuState[r * 4 + 1];
			bool asked = GuState[r * 4 + 3].z > 0.5f;
			bool balancing = BalanceOn( r ) && DbmOn( r );
			bool lying = Vector3.Dot( PPos( r, JointChild( Neck1 ) ) - pelvis, up ) < Kv24;
			bool still = (pelvis - s2.xyz).Length < 0.2f * MathF.Max( dt, 1e-3f );
			bool down = (AutoGetUp || asked) && !HpNoGetUp( r ) && !balancing && LearnedState[r].x < 0.5f && lying && still;
			s1.x = down ? s1.x + dt : 0f;
			GuState[r * 4 + 1] = s1;
			GuState[r * 4 + 2] = new Vector4( pelvis, s2.w );
			if ( s1.x >= GuDownSecs )
			{
				GuState[r * 4 + 3] = new Vector4( 0f, 0f, 0f, 0f );
				GuStart( r );
			}
			return;
		}
		// health fell below FATAL (or he died): the get-up ends limp; the health side relaxes him
		if ( HpNoGetUp( r ) ) { GuEnd( r, false, false ); return; }
		var s = GuState[r * 4];
		float side = s.w;
		int startKey = (int)GuState[r * 4 + 3].x;
		float t = s.y + dt * s.z;
		// the key now and the blend into it
		int key = startKey;
		float t0 = 0f;
		for ( int k = 0; k < GuKeyCount; k++ )
		{
			if ( k < startKey ) continue;
			key = k;
			if ( t < t0 + GuKeyTime[k] || k == GuKeyCount - 1 ) break;
			t0 += GuKeyTime[k];
		}
		float u = Saturate( (t - t0) / GuKeyTime[key] );
		float w = u * u * (3f - 2f * u);
		// the help's pelvis height for this key, blended from the key before (or from where it stood when the help began)
		float hKey = GuKeyHeight[key];
		float hPrev = key > startKey ? GuKeyHeight[key - 1] : 0f;
		float h = Vector3.Dot( pelvis, up ) - ground;
		var s3 = GuState[r * 4 + 3];
		if ( hPrev <= 0f && hKey > 0f && s3.y <= 0f ) { s3.y = h; GuState[r * 4 + 3] = s3; }
		if ( hPrev <= 0f ) hPrev = s3.y;
		float hTarget = hPrev + (hKey - hPrev) * w;
		// the progress check as each key ends (he can fail: main.rs's muscle get-up): too low, still on his back after
		// the roll, shoved, or the head down while kneeling or standing
		int seen = (int)s2.w;
		bool failed = false;
		Vector3 com, comVel; ComOf( r, out com, out comVel );
		var flat = comVel - up * Vector3.Dot( comVel, up );
		if ( key != seen )
		{
			int done = key - 1;
			if ( done >= 0 && GuKeyHeight[done] > 0.3f && h < GuKeyHeight[done] * 0.55f ) failed = true;
			if ( key == GuKeyProne && GuState[r * 4 + 1].y > 0.5f && Vector3.Dot( PartOf( r, 0 ).m.c, up ) < -0.3f ) failed = true;
		}
		if ( flat.Length > 2.2f ) failed = true;
		bool upright = key > GuKeyKneel || (key == GuKeyKneel && u > 0.8f);
		if ( upright && Vector3.Dot( PPos( r, JointChild( Neck1 ) ), up ) - ground < 0.45f ) failed = true;
		if ( failed ) { GuEnd( r, false, true ); return; }
		// up: the last key held, standing tall enough, the handover to bodyBalance
		if ( key == GuKeyStand && t >= t0 + GuKeyTime[key] )
		{
			GuEnd( r, h > GuKeyHeight[GuKeyStand] * 0.8f, h <= GuKeyHeight[GuKeyStand] * 0.8f );
			return;
		}
		GuState[r * 4] = new Vector4( (float)(key + 1), t, s.z, s.w );
		GuState[r * 4 + 2] = new Vector4( pelvis, (float)key );
		// task_pose_control: Agent.incoming = the pose, active_pose(None)
		for ( int j = 0; j < Joints; j++ )
		{
			var from = key > startKey ? GuKey( key - 1, j, side ) : GuLay[r * Joints + j].xyz;
			var to = GuKey( key, j, side );
			XSetIncomingRel( r, j, GuRel( j, from + (to - from) * w ) );
		}
		AgentActivePose( r, -1 );
		// every muscle carries its share of the weight down to what touches the ground (Effector::oppose_gravity 1 on
		// every joint, as catchFall and braceForImpact hold themselves up)
		for ( int j = 0; j < Joints; j++ ) SetOpposeGravity( r, j, 1f );
		// the roll's help: the clip's root turns him over; here a torque about his long axis toward face down, MUSC_HELP's
		// budget on half a body's width (a up the spine, b left, c back: +a turns the front toward his left)
		if ( key < GuKeyProne && RollHelp > 0f )
		{
			var pm = PartOf( r, 0 ).m;
			float faceDown = Saturate( (Vector3.Dot( pm.c, up ) + 1f) * 0.5f );
			float spin = Vector3.Dot( (PAng( r, 0 ) + PAng( r, JointChild( Spine3 ) )) * 0.5f, pm.a ) * side;
			float mass = BodyMass();
			float most = GuHelp * mass * 9.81f * 0.25f * RollHelp;
			float tq = Clamp( most * (1f - faceDown) * 2f - spin * mass * 0.2f, -most, most );
			AddPartTorque( r, 0, pm.a * (side * tq * 0.5f) );
			AddPartTorque( r, JointChild( Spine3 ), pm.a * (side * tq * 0.5f) );
		}
		// the root's pitch: the spine axis toward the key's pitch from up, on the heading he faces (the head's way while he
		// is low, the front's once upright), a torque on the pelvis and the chest, MUSC_HELP's budget on a 0.4 m lever
		float pKey = GuKeyPitch[key];
		if ( pKey >= 0f )
		{
			var rm = PartOf( r, 0 ).m;
			float pPrev = key > startKey && GuKeyPitch[key - 1] >= 0f ? GuKeyPitch[key - 1] : pKey;
			float pitch = pPrev + (pKey - pPrev) * w;
			var ah = rm.a - up * Vector3.Dot( rm.a, up );
			var fh = -rm.c - up * Vector3.Dot( -rm.c, up );
			var head = ah.Length > 0.25f ? VNorm( ah ) : VNorm( fh );
			var want = up * MathF.Cos( pitch ) + head * MathF.Sin( pitch );
			var axis = Vector3.Cross( rm.a, want );
			float sn = axis.Length;
			float err = MathF.Atan2( sn, Vector3.Dot( rm.a, want ) );
			var dir = sn > 1e-5f ? axis * (1f / sn) : new Vector3( 0f, 0f, 0f );
			float mass = BodyMass();
			var spinV = (PAng( r, 0 ) + PAng( r, JointChild( Spine3 ) )) * 0.5f;
			spinV -= rm.a * Vector3.Dot( spinV, rm.a );
			float inertia = mass * 0.09f;
			var tqv = dir * (inertia * 36f * err) - spinV * (inertia * 12f);
			var tq = XClampLen( tqv, GuHelp * mass * 9.81f * 0.4f );
			AddPartTorque( r, 0, tq * 0.5f );
			AddPartTorque( r, JointChild( Spine3 ), tq * 0.5f );
		}
		// the room's help: the pelvis toward the clip's pelvis, m (40 (target - at) - 8 v), clamped to MUSC_HELP m g
		if ( hKey > 0f )
		{
			float mass = BodyMass();
			float over = GuKeyOver[key] * w + (key > startKey ? GuKeyOver[key - 1] : 0f) * (1f - w);
			var feet = (PPos( r, JointChild( AnkleL ) ) + PPos( r, JointChild( AnkleR ) ) + PPos( r, JointChild( KneeL ) ) + PPos( r, JointChild( KneeR ) )) * 0.25f;
			var toFeet = feet - pelvis; toFeet -= up * Vector3.Dot( toFeet, up );
			var err = up * (hTarget - h) + toFeet * over;
			var vel = comVel;
			if ( over <= 0f ) vel = up * Vector3.Dot( comVel, up );
			var f = (err * 40f - vel * 8f) * mass;
			AddPartForce( r, 0, XClampLen( f, GuHelp * mass * 9.81f ) );
		}
		// the chest toward the key's chest height (vertical): the upper body's half of the mass, its own budget
		float cKey = GuKeyChest[key];
		if ( cKey > 0f )
		{
			int chest = JointChild( Spine3 );
			float c = Vector3.Dot( PPos( r, chest ), up ) - ground;
			float cPrev = key > startKey ? GuKeyChest[key - 1] : 0f;
			var s3c = GuState[r * 4 + 3];
			if ( cPrev <= 0f && s3c.w <= 0f ) { s3c.w = c; GuState[r * 4 + 3] = s3c; }
			if ( cPrev <= 0f ) cPrev = s3c.w;
			float cTarget = cPrev + (cKey - cPrev) * w;
			float half = BodyMass() * 0.5f;
			float fc = (40f * (cTarget - c) - 8f * Vector3.Dot( PVel( r, chest ), up )) * half;
			float most = GuChestHelp * half * 2f * 9.81f;
			AddPartForce( r, chest, up * Clamp( fc, -most, most ) );
		}
	}
}
