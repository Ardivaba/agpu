using static Sandbox.Gpu.Glsl;

/// <summary>
/// The rider in the seat of a craft: one of the Palm City characters, posed every frame from the pack's seated (or
/// standing) clip with its hips on the craft's seat, its hands solved onto the grips of the wheel, the bars, the
/// sticks or the hatch rim (points in a control part's frame, so they turn with the steering), its feet on the
/// pedals or the floor (or on the bicycle's turning pedals), its torso leaned as the craft asks, its head turned where
/// the rider looks. Every joint is driven in world space (SkinnedModelRenderer.SetJoint), so the figure never lags
/// the hull. Shown while the walker rides and the chase camera looks; when the craft dies the figure is thrown as the
/// engine's ragdoll, and it comes back to the seat when the craft is ridden again.
/// </summary>
[Title( "Synty rider" ), Category( "Synty" ), Icon( "airline_seat_recline_normal" ), Order( 27 )]
public sealed class SyntyRider : GpuComponent
{
	public const int MaxRiders = 32;
	public const int MaxJoints = 48;

	[Property] public int Vehicle { get; set; } = 1;
	/// <summary>0 a SyntyVehicle, 1 a SyntyJetSki, 2 a SyntyBoat, 3 a SyntyBike, 4 a SyntyHeli, 5 a SyntyPlane, 6 a SyntyTank (as SyntyVehiclePart).</summary>
	[Property] public int Craft { get; set; } = 0;
	[Property] public int Slot { get; set; } = 0;
	/// <summary>The hips (model metres in the seat frame: the hull, or part SeatPart), the figure's yaw from the nose, standing instead of seated, the torso's lean forward (degrees).</summary>
	[Property] public Vector3 Seat { get; set; } = new Vector3( 0f, 0.7f, 0f );
	[Property] public int SeatPart { get; set; } = -1;
	[Property] public float SeatYaw { get; set; } = 0f;
	[Property] public bool Stand { get; set; } = false;
	[Property] public float Lean { get; set; } = 0f;
	/// <summary>The hands' grips (model metres in part HandsPart's frame, -1 the seat frame), the elbows' spread outward, the grip direction the hand points along (the part's frame).</summary>
	[Property] public int HandsPart { get; set; } = 4;
	[Property] public Vector3 HandL { get; set; } = new Vector3( 0.2f, 0f, 0f );
	[Property] public Vector3 HandR { get; set; } = new Vector3( -0.2f, 0f, 0f );
	[Property] public float ElbowOut { get; set; } = 0.6f;
	[Property] public Vector3 GripDir { get; set; } = new Vector3( 0f, 0f, 1f );
	/// <summary>The feet (model metres in the seat frame), or on parts FeetPart (left) and FeetPart + 1 (right) at their pivots.</summary>
	[Property] public int FeetPart { get; set; } = -1;
	[Property] public Vector3 FootL { get; set; } = new Vector3( 0.2f, 0.3f, 0.5f );
	[Property] public Vector3 FootR { get; set; } = new Vector3( -0.2f, 0.3f, 0.5f );
	[Property] public float ThrowImpulse { get; set; } = 60f;
	/// <summary>Shown in the seat even with nobody riding (the pose checks).</summary>
	[Property] public bool Preview { get; set; } = false;

	[State] public int Ragdolled;
	[State] public int SeenDeath;
	[State] public int WasShown;
	[Local] Vector3 Centre;
	[Buffer( MaxRiders * MaxJoints )] public Vector3[] JPos;
	[Buffer( MaxRiders * MaxJoints )] public Vector4[] JRot;

	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();

	[Glsl( "SG_JOINT_chr_surfer_male_01_pelvis" )] static uint JPelvis => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_spine_0" )] static uint JSpine0 => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_arm_upper_L" )] static uint JArmUpL => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_arm_lower_L" )] static uint JArmLowL => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_hand_L" )] static uint JHandL => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_finger_middle_0_L" )] static uint JFingerL => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_arm_upper_R" )] static uint JArmUpR => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_arm_lower_R" )] static uint JArmLowR => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_hand_R" )] static uint JHandR => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_finger_middle_0_R" )] static uint JFingerR => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_neck_0" )] static uint JNeck => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_head" )] static uint JHead => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_leg_upper_L" )] static uint JLegUpL => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_leg_lower_L" )] static uint JLegLowL => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_ankle_L" )] static uint JAnkleL => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_ball_L" )] static uint JBallL => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_leg_upper_R" )] static uint JLegUpR => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_leg_lower_R" )] static uint JLegLowR => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_ankle_R" )] static uint JAnkleR => 0;
	[Glsl( "SG_JOINT_chr_surfer_male_01_ball_R" )] static uint JBallR => 0;
	[Glsl( "SG_CLIP_chr_surfer_male_01_sit" )] static uint ClipSit => 0;
	[Glsl( "SG_CLIP_chr_surfer_male_01_idle" )] static uint ClipIdle => 0;

	static Rotation FromTo( Vector3 a, Vector3 b )
	{
		var axis = cross( a, b );
		float s = axis.Length, c = dot( a, b );
		if ( s < 1e-5f )
		{
			if ( c > 0f ) return Rotation.Identity;
			var any = MathF.Abs( a.x ) < 0.9f ? new Vector3( 1f, 0f, 0f ) : new Vector3( 0f, 1f, 0f );
			return Rotation.FromAxis( cross( a, any ).Normal, 180f );
		}
		return Rotation.FromAxis( axis * (1f / s), degrees( atan( s, c ) ) );
	}
	static Vector4 Q( Rotation r ) => new Vector4( r.x, r.y, r.z, r.w );
	static Rotation R( Vector4 q )
	{
		float s = MathF.Sqrt( MathF.Max( 1f - q.w * q.w, 0f ) );
		if ( s < 1e-6f ) return Rotation.Identity;
		return Rotation.FromAxis( new Vector3( q.x, q.y, q.z ) * (1f / s), degrees( 2f * MathF.Acos( clamp( q.w, -1f, 1f ) ) ) );
	}

	/// <summary>The craft's hull as drawn: its centre and axes (metres) and its rotation (s&amp;box); false when there is no such craft.</summary>
	bool Hull( out Vector3 p, out Vector3 ax, out Vector3 ay, out Vector3 az, out Rotation rot, out int mounted, out int dead, out int first, out int deathSeq, out float lookYaw )
	{
		Hull( out p, out ax, out ay, out az, out rot, out mounted, out dead, out first, out deathSeq, out lookYaw, out var bc );
		return bc.w > 0f;
	}

	void Hull( out Vector3 p, out Vector3 ax, out Vector3 ay, out Vector3 az, out Rotation rot, out int mounted, out int dead, out int first, out int deathSeq, out float lookYaw, out Vector4 bc )
	{
		bc = Vector4.Zero;
		p = Vector3.Zero; ax = Vector3.Right; ay = Vector3.Up; az = Vector3.Backward; rot = Rotation.Identity; mounted = 0; dead = 0; first = 0; deathSeq = 0; lookYaw = 0f;
		if ( Craft == 0 ) { foreach ( var v in Scene.All<SyntyVehicle>() ) if ( v.Id == Vehicle ) { if ( v.PartsReady == 0 ) return; p = v.DrawPos(); ax = v.DrawX(); ay = v.DrawY(); az = v.DrawZ(); rot = v.HullRotation(); mounted = v.Mounted; dead = v.Dead; first = v.FirstPerson; deathSeq = v.DeathSeq; lookYaw = degrees( v.CamYaw ); bc = new Vector4( v.BodyCenter, 1f ); return; } return; }
		if ( Craft == 1 ) { foreach ( var j in Scene.All<SyntyJetSki>() ) if ( j.Id == Vehicle ) { if ( j.PartsReady == 0 ) return; p = j.DrawPos(); ax = j.DrawX(); ay = j.DrawY(); az = j.DrawZ(); rot = j.HullRotation(); mounted = j.Mounted; dead = j.Dead; first = j.FirstPerson; deathSeq = j.DeathSeq; lookYaw = degrees( j.CamYaw ); bc = new Vector4( j.BodyCenter, 1f ); return; } return; }
		if ( Craft == 2 ) { foreach ( var b in Scene.All<SyntyBoat>() ) if ( b.Id == Vehicle ) { if ( b.PartsReady == 0 ) return; p = b.DrawPos(); ax = b.DrawX(); ay = b.DrawY(); az = b.DrawZ(); rot = b.HullRotation(); mounted = b.Mounted; dead = b.Dead; first = b.FirstPerson; deathSeq = b.DeathSeq; lookYaw = degrees( b.CamYaw ); bc = new Vector4( b.BodyCenter, 1f ); return; } return; }
		if ( Craft == 3 ) { foreach ( var bk in Scene.All<SyntyBike>() ) if ( bk.Id == Vehicle ) { if ( bk.PartsReady == 0 ) return; p = bk.DrawPos(); ax = bk.DrawX(); ay = bk.DrawY(); az = bk.DrawZ(); rot = bk.HullRotation(); mounted = bk.Mounted; dead = bk.Dead; first = bk.FirstPerson; deathSeq = bk.DeathSeq; lookYaw = degrees( bk.CamYaw ); bc = new Vector4( bk.BodyCenter, 1f ); return; } return; }
		if ( Craft == 4 ) { foreach ( var h in Scene.All<SyntyHeli>() ) if ( h.Id == Vehicle ) { if ( h.PartsReady == 0 ) return; p = h.DrawPos(); ax = h.DrawX(); ay = h.DrawY(); az = h.DrawZ(); rot = h.HullRotation(); mounted = h.Mounted; dead = h.Dead; first = h.FirstPerson; deathSeq = h.DeathSeq; lookYaw = 0f; bc = new Vector4( h.BodyCenter, 1f ); return; } return; }
		if ( Craft == 5 ) { foreach ( var pl in Scene.All<SyntyPlane>() ) if ( pl.Id == Vehicle ) { if ( pl.PartsReady == 0 ) return; p = pl.DrawPos(); ax = pl.DrawX(); ay = pl.DrawY(); az = pl.DrawZ(); rot = pl.HullRotation(); mounted = pl.Mounted; dead = pl.Dead; first = pl.FirstPerson; deathSeq = pl.DeathSeq; lookYaw = 0f; bc = new Vector4( pl.BodyCenter, 1f ); return; } return; }
		if ( Craft == 7 ) { foreach ( var jt in Scene.All<SyntyJet>() ) if ( jt.Id == Vehicle ) { if ( jt.PartsReady == 0 ) return; p = jt.DrawPos(); ax = jt.DrawX(); ay = jt.DrawY(); az = jt.DrawZ(); rot = jt.HullRotation(); mounted = jt.Mounted; dead = jt.Dead; first = jt.FirstPerson; deathSeq = jt.DeathSeq; lookYaw = 0f; bc = new Vector4( jt.BodyCenter, 1f ); return; } return; }
		foreach ( var tk in Scene.All<SyntyTank>() ) if ( tk.Id == Vehicle ) { if ( tk.PartsReady == 0 ) return; p = tk.DrawPos(); ax = tk.DrawX(); ay = tk.DrawY(); az = tk.DrawZ(); rot = tk.HullRotation(); mounted = tk.Mounted; dead = tk.Dead; first = tk.FirstPerson; deathSeq = tk.DeathSeq; lookYaw = degrees( tk.CamYaw ); bc = new Vector4( tk.BodyCenter, 1f ); return; }
	}

	/// <summary>A part's pivot in the hull's frame (model metres from the body's centre) and its rotation (s&amp;box), as SyntyVehiclePart places it.</summary>
	void Part( int part, out Vector3 local, out Rotation rot )
	{
		local = Vector3.Zero; rot = Rotation.Identity;
		if ( Craft == 0 ) { foreach ( var v in Scene.All<SyntyVehicle>() ) if ( v.Id == Vehicle ) { local = part == 4 ? v.BarsPivot - v.BodyCenter : part >= 6 ? v.PartLocal( part ) : -v.BodyCenter; rot = v.PartRotation( part ); return; } }
		else if ( Craft == 1 ) { foreach ( var j in Scene.All<SyntyJetSki>() ) if ( j.Id == Vehicle ) { local = part == 4 ? j.BarsPivot - j.BodyCenter : -j.BodyCenter; rot = j.PartRotation( part ); return; } }
		else if ( Craft == 2 ) { foreach ( var b in Scene.All<SyntyBoat>() ) if ( b.Id == Vehicle ) { local = b.PartLocal( part ); rot = b.PartRotation( part ); return; } }
		else if ( Craft == 3 ) { foreach ( var bk in Scene.All<SyntyBike>() ) if ( bk.Id == Vehicle ) { local = bk.PartLocal( part ); rot = bk.PartRotation( part ); return; } }
		else if ( Craft == 4 ) { foreach ( var h in Scene.All<SyntyHeli>() ) if ( h.Id == Vehicle ) { local = h.PartLocal( part ); rot = h.PartRotation( part ); return; } }
		else if ( Craft == 5 ) { foreach ( var pl in Scene.All<SyntyPlane>() ) if ( pl.Id == Vehicle ) { local = pl.PartLocal( part ); rot = pl.PartRotation( part ); return; } }
		else if ( Craft == 7 ) { foreach ( var jt in Scene.All<SyntyJet>() ) if ( jt.Id == Vehicle ) { local = jt.PartLocal( part ); rot = jt.PartRotation( part ); return; } }
		else { foreach ( var tk in Scene.All<SyntyTank>() ) if ( tk.Id == Vehicle ) { local = tk.PartLocal( part ); rot = tk.PartRotation( part ); return; } }
	}

	/// <summary>A point given in a part's frame (model metres from the part's pivot; part -1: the hull's centre), in the world (s&amp;box).</summary>
	Vector3 At( int part, Vector3 o, Vector3 p, Vector3 ax, Vector3 ay, Vector3 az )
	{
		if ( part < 0 ) { var m = o - Centre; return Isl.ToSbox( p + ax * m.x + ay * m.y + az * m.z ); }
		Part( part, out var local, out var rot );
		var pivot = Isl.ToSbox( p + ax * local.x + ay * local.y + az * local.z );
		return pivot + rot * (Isl.DirToSbox( o ) * (1f / Isl.Inch));
	}

	protected override void OnFixedUpdate()
	{
		if ( !Hull( out var p, out var ax, out var ay, out var az, out var rot, out int mounted, out int dead, out int first, out int deathSeq, out float lookYaw ) ) return;
		var model = Model;
		if ( deathSeq != SeenDeath )
		{
			SeenDeath = deathSeq;
			if ( Ragdolled == 0 && WasShown != 0 )
			{
				model.ReleaseJoints();
				model.Ragdoll( Isl.DirToSbox( ay * 5f + ax * 4f ) * ThrowImpulse );
				Ragdolled = 1;
			}
		}
		if ( Ragdolled != 0 && mounted != 0 && dead == 0 ) { model.StopRagdoll( 0f ); Ragdolled = 0; }
		WasShown = (mounted != 0 || Preview) && dead == 0 ? 1 : 0;
	}

	protected override void OnUpdate()
	{
		Hull( out var p, out var ax, out var ay, out var az, out var hullRot, out int mounted, out int dead, out int first, out int deathSeq, out float lookYaw, out var bc );
		if ( bc.w <= 0f ) { GameObject.Visible = false; return; }
		Centre = new Vector3( bc.x, bc.y, bc.z );
		if ( Ragdolled != 0 ) { GameObject.Visible = true; return; }
		bool show = (mounted != 0 || Preview) && dead == 0 && first == 0;
		GameObject.Visible = show;
		if ( !show ) return;
		var model = Model;
		int n = min( (int)model.JointCount, MaxJoints );
		int b = Slot * MaxJoints;
		uint clip = Stand ? ClipIdle : ClipSit;
		float t = Time.Now;

		// the seat's frame: the hull or a part of it
		var seatRot = hullRot;
		var seatPos = At( -1, Seat, p, ax, ay, az );
		if ( SeatPart >= 0 )
		{
			Part( SeatPart, out var local, out var prot );
			seatRot = prot;
			seatPos = Isl.ToSbox( p + ax * local.x + ay * local.y + az * local.z ) + prot * (Isl.DirToSbox( Seat ) * (1f / Isl.Inch));
		}
		var rootRot = seatRot * Rotation.FromAxis( Vector3.Up, SeatYaw );
		var sideAxis = rootRot * Vector3.Right;      // the figure's left
		var upAxis = rootRot * Vector3.Up;
		var fwdAxis = rootRot * Vector3.Backward;
		GameObject.WorldPosition = seatPos;

		// the targets
		var handL = At( HandsPart, HandL, p, ax, ay, az );
		var handR = At( HandsPart, HandR, p, ax, ay, az );
		var gripDir = HandsPart >= 0 ? (PartRot( HandsPart ) * Isl.DirToSbox( GripDir )).Normal : (hullRot * Isl.DirToSbox( GripDir )).Normal;
		Vector3 footL, footR;
		if ( FeetPart >= 0 ) { footL = At( FeetPart, Vector3.Zero, p, ax, ay, az ); footR = At( FeetPart + 1, Vector3.Zero, p, ax, ay, az ); }
		else { footL = At( -1, FootL, p, ax, ay, az ); footR = At( -1, FootR, p, ax, ay, az ); }
		float yaw = lookYaw - 360f * floor( (lookYaw + 180f) / 360f );
		float headYaw = clamp( yaw, -70f, 70f );

		for ( int j = 0; j < n; j++ )
		{
			var pose = Anim.Sample( clip, (uint)j, t, true );
			int parent = (int)model.JointParent( (uint)j );
			Vector3 pos; Rotation r;
			if ( j == 0 ) { pos = seatPos; r = rootRot; }
			else { pos = JPos[b + parent] + R( JRot[b + parent] ) * pose.Position; r = R( JRot[b + parent] ) * pose.Rotation; }
			uint uj = (uint)j;
			if ( uj == JPelvis ) pos = seatPos;
			else if ( uj == JSpine0 && Lean != 0f ) r = Rotation.FromAxis( sideAxis, -Lean ) * r;
			else if ( uj == JNeck ) r = Rotation.FromAxis( upAxis, headYaw * 0.35f ) * r;
			else if ( uj == JHead ) r = Rotation.FromAxis( upAxis, headYaw * 0.65f ) * r;
			else if ( uj == JArmUpL ) r = Upper( clip, t, uj, JArmLowL, JHandL, pos, handL, sideAxis * ElbowOut - upAxis, r );
			else if ( uj == JArmUpR ) r = Upper( clip, t, uj, JArmLowR, JHandR, pos, handR, sideAxis * -ElbowOut - upAxis, r );
			else if ( uj == JArmLowL ) r = Lower( clip, t, JHandL, pos, handL, r );
			else if ( uj == JArmLowR ) r = Lower( clip, t, JHandR, pos, handR, r );
			else if ( uj == JHandL ) { pos = handL; r = Lower( clip, t, JFingerL, pos, pos + gripDir, r ); }
			else if ( uj == JHandR ) { pos = handR; r = Lower( clip, t, JFingerR, pos, pos + gripDir, r ); }
			else if ( uj == JLegUpL ) r = Upper( clip, t, uj, JLegLowL, JAnkleL, pos, footL, fwdAxis + upAxis * 0.5f, r );
			else if ( uj == JLegUpR ) r = Upper( clip, t, uj, JLegLowR, JAnkleR, pos, footR, fwdAxis + upAxis * 0.5f, r );
			else if ( uj == JLegLowL ) r = Lower( clip, t, JAnkleL, pos, footL, r );
			else if ( uj == JLegLowR ) r = Lower( clip, t, JAnkleR, pos, footR, r );
			else if ( uj == JAnkleL ) { pos = footL; r = Lower( clip, t, JBallL, pos, pos + fwdAxis - upAxis * 0.25f, r ); }
			else if ( uj == JAnkleR ) { pos = footR; r = Lower( clip, t, JBallR, pos, pos + fwdAxis - upAxis * 0.25f, r ); }
			JPos[b + j] = pos; JRot[b + j] = Q( r );
			model.SetJoint( uj, pos, r );
		}
	}

	Rotation PartRot( int part )
	{
		Part( part, out var local, out var rot );
		return rot;
	}

	/// <summary>The upper bone of a two-bone chain aimed so the middle joint lands where the chain reaches the target with its elbow or knee toward the pole.</summary>
	Rotation Upper( uint clip, float t, uint up, uint low, uint end, Vector3 s, Vector3 target, Vector3 pole, Rotation r )
	{
		var lowLocal = Anim.Sample( clip, low, t, true ).Position;
		float a = lowLocal.Length;
		float c = Anim.Sample( clip, end, t, true ).Position.Length;
		var d = target - s;
		float len = clamp( d.Length, MathF.Abs( a - c ) + 0.5f, a + c - 0.5f );
		d = d.Length > 1e-4f ? d.Normal : Vector3.Down;
		float cosA = clamp( (a * a + len * len - c * c) / (2f * a * len), -1f, 1f );
		float sinA = MathF.Sqrt( MathF.Max( 1f - cosA * cosA, 0f ) );
		var side = pole - d * dot( pole, d );
		side = side.Length > 1e-4f ? side.Normal : cross( d, Vector3.Up ).Normal;
		var mid = s + d * (a * cosA) + side * (a * sinA);
		var boneWorld = (r * lowLocal).Normal;
		return FromTo( boneWorld, (mid - s).Normal ) * r;
	}
	/// <summary>A bone aimed at a point: its child lands there.</summary>
	Rotation Lower( uint clip, float t, uint child, Vector3 s, Vector3 target, Rotation r )
	{
		var childLocal = Anim.Sample( clip, child, t, true ).Position;
		var d = target - s;
		if ( d.Length < 1e-4f || childLocal.Length < 1e-4f ) return r;
		return FromTo( (r * childLocal).Normal, d.Normal ) * r;
	}
}
