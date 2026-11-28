using static Sandbox.Gpu.Glsl;

/// <summary>
/// The engine's skinning, clip and instance functions in the engine's own space (metres, the glb's axes), bound from
/// Code/ragdoll_skin.glsl. The s&box-space API for everyone else is SkinnedModelRenderer.SetJoint / JointRest and
/// Anim.Sample (docs/gsharp.md).
/// </summary>
[GlslBuiltins, Include( "ragdoll_skin.glsl" )]
public static class SkinGl
{
	public static uint SG_NONE => 0;
	public static uint sgJointCount( uint slot ) => 0;
	public static void rsSetJoint( uint slot, uint joint, Vector3 position, Vector4 rotation ) { }
	public static void rsClipSample( uint clip, uint joint, float time, bool loop, out Vector3 position, out Vector4 rotation ) { position = default; rotation = default; }
	public static float sgClipDuration( uint clip ) => 0;
	public static uint rsInstanceMesh( uint slot ) => 0;
	public static void rsSetInstanceMesh( uint slot, uint mesh ) { }
	public static Rotation rsQuatToSbox( Vector4 q ) => default;
}

/// <summary>Quaternions as Vector4 (xyzw), the way the solver's buffers and the skin file hold them.</summary>
public static class RagdollMath
{
	public static Vector4 QIdentity() => new Vector4( 0f, 0f, 0f, 1f );
	public static Vector4 QMul( Vector4 a, Vector4 b ) => new Vector4(
		a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
		a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
		a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
		a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z );
	public static Vector4 QConj( Vector4 a ) => new Vector4( -a.x, -a.y, -a.z, a.w );
	public static Vector3 QRot( Vector4 r, Vector3 v )
	{
		var u = new Vector3( r.x, r.y, r.z );
		var uv = cross( u, v );
		var uuv = cross( u, uv );
		return v + (uv * r.w + uuv) * 2f;
	}
	public static Vector4 QNlerp( Vector4 a, Vector4 b, float t )
	{
		var bb = dot( a, b ) < 0f ? b * -1f : b;
		return normalize( mix( a, bb, t ) );
	}
	public static Vector4 QAxisAngle( Vector3 axis, float rad )
	{
		float s = sin( rad * 0.5f );
		return new Vector4( axis.x * s, axis.y * s, axis.z * s, cos( rad * 0.5f ) );
	}
	/// <summary>The rotation taking unit vector a to unit vector b.</summary>
	public static Vector4 QFromTo( Vector3 a, Vector3 b )
	{
		float d = dot( a, b );
		if ( d < -0.9999f )
		{
			var any = abs( a.x ) < 0.9f ? new Vector3( 1f, 0f, 0f ) : new Vector3( 0f, 1f, 0f );
			return QAxisAngle( normalize( cross( a, any ) ), 3.14159265f );
		}
		var c = cross( a, b );
		return normalize( new Vector4( c.x, c.y, c.z, 1f + d ) );
	}
	/// <summary>The rotation whose axes are the orthonormal columns x, y, z.</summary>
	public static Vector4 QFromBasis( Vector3 x, Vector3 y, Vector3 z )
	{
		float m00 = x.x, m01 = y.x, m02 = z.x, m10 = x.y, m11 = y.y, m12 = z.y, m20 = x.z, m21 = y.z, m22 = z.z;
		float tr = m00 + m11 + m22;
		Vector4 o;
		if ( tr > 0f ) { float s = sqrt( tr + 1f ) * 2f; o = new Vector4( (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25f * s ); }
		else if ( m00 > m11 && m00 > m22 ) { float s = sqrt( 1f + m00 - m11 - m22 ) * 2f; o = new Vector4( 0.25f * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s ); }
		else if ( m11 > m22 ) { float s = sqrt( 1f + m11 - m00 - m22 ) * 2f; o = new Vector4( (m01 + m10) / s, 0.25f * s, (m12 + m21) / s, (m02 - m20) / s ); }
		else { float s = sqrt( 1f + m22 - m00 - m11 ) * 2f; o = new Vector4( (m02 + m20) / s, (m12 + m21) / s, 0.25f * s, (m10 - m01) / s ); }
		return normalize( o );
	}
	/// <summary>The twist of q about a unit axis (q = swing * twist, the twist first, in the frame q rotates from).</summary>
	public static Vector4 QTwist( Vector4 q, Vector3 axis )
	{
		float p = dot( new Vector3( q.x, q.y, q.z ), axis );
		var t = new Vector4( axis.x * p, axis.y * p, axis.z * p, q.w );
		float l = length( t );
		return l < 1e-6f ? QIdentity() : t / l;
	}
}

/// <summary>Where a figure's skeleton stands: the solver's parts (chart space) for a live ragdoll, else a spot on the ground.</summary>
public static class RagdollPose
{
	public const int Parts = 21;
	/// <summary>The solver has ragdoll r live (its slot is in use and alive, and its pelvis rotation is a unit quaternion).</summary>
	public static bool Live( int r )
	{
		if ( r < 0 ) return false;
		var solver = Scene.First<Ragdoll>();
		if ( !solver.IsValid() || r >= solver.Count || solver.Alive[r] == 0 ) return false;
		var q = solver.PartRotation[r * Parts];
		return dot( q, q ) > 0.5f;
	}
	public static Vector3 PartPosition( int r, int p )
	{
		var solver = Scene.First<Ragdoll>();
		var v = solver.PartPosition[r * Parts + p];
		return new Vector3( v.x, v.y, v.z );
	}
	public static Vector4 PartRotation( int r, int p )
	{
		var solver = Scene.First<Ragdoll>();
		return normalize( solver.PartRotation[r * Parts + p] );
	}
	/// <summary>The instance's anchor in chart space: the pelvis of a live ragdoll (chart axes), else the figure's spot on the ground turned by its yaw.</summary>
	public static Vector3 Anchor( int r, Vector3 chartPosition, float yaw, out Vector4 rot )
	{
		if ( Live( r ) )
		{
			rot = RagdollMath.QIdentity();
			return PartPosition( r, 0 );
		}
		rot = RagdollMath.QAxisAngle( new Vector3( 0f, 1f, 0f ), radians( yaw ) );
		float ground = PlanetGeography.Height( new Vector2( chartPosition.x, chartPosition.z ) );
		return new Vector3( chartPosition.x, ground + chartPosition.y, chartPosition.z );
	}
}

/// <summary>
/// A citizen on the island: one skinned instance (scene mesh "citizen") that RagdollSkin poses every frame. While the
/// solver's ragdoll Ragdoll is live the skeleton hangs on its 21 parts; otherwise the figure stands at ChartPosition
/// (chart x, z; y = height above the ground), turned by Yaw, in the bind pose or playing Clip. The GameObject follows
/// the pelvis and switches between the LOD meshes by distance. Entity ids are 700000 + Ragdoll (the solver ignores
/// its own skin in that range).
/// </summary>
[Title( "Ragdoll figure" ), Category( "Ragdoll" ), Icon( "accessibility_new" ), Order( 71 )]
public sealed class RagdollFigure : GpuComponent
{
	/// <summary>The solver's ragdoll this figure shows (-1: none, a standing citizen).</summary>
	[Property] public int Ragdoll { get; set; } = -1;
	/// <summary>Where a figure without a live ragdoll stands: chart x and z, y above the ground.</summary>
	[Property] public Vector3 ChartPosition { get; set; }
	/// <summary>Degrees about the local up (0: the citizen faces the chart's +Z).</summary>
	[Property] public float Yaw { get; set; }
	/// <summary>The clip a standing figure plays (an SG_CLIP_citizen_* id; -1: the bind pose).</summary>
	[Property] public int Clip { get; set; } = -1;
	[Property] public float ClipSpeed { get; set; } = 1f;
	/// <summary>Switch to the LOD meshes by distance: the three meshes listed right after the figure's mesh in the scene file (citizen_lod1..3).</summary>
	[Property] public bool Lods { get; set; } = true;
	/// <summary>A crowd slot: hidden while its ragdoll is not live (a figure with Ragdoll -1 always stands at ChartPosition).</summary>
	[Property] public bool HideWithoutRagdoll { get; set; } = true;
	[Local] public uint BaseMesh;      // the LOD0 mesh of the instance + 1, read on the first frame
	[Local] public Vector3 AnchorPos;  // chart space, this frame: what the skin kernel builds the pose around
	[Local] public Vector4 AnchorRot;
	[Local] public int Lod;

	protected override void OnUpdate()
	{
		uint slot = sgEntitySlot( GameObject.Id );
		if ( slot == SkinGl.SG_NONE ) return;
		bool shown = Ragdoll < 0 || !HideWithoutRagdoll || RagdollPose.Live( Ragdoll );
		GameObject.Visible = shown;
		if ( !shown ) return;
		var anchor = RagdollPose.Anchor( Ragdoll, ChartPosition, Yaw, out var rot );
		AnchorPos = anchor;
		AnchorRot = rot;
		var world = PlanetSpace.ToWorld( anchor );
		var ax = PlanetSpace.DirectionToWorld( anchor, RagdollMath.QRot( rot, new Vector3( 1f, 0f, 0f ) ) );
		var ay = normalize( PlanetSpace.DirectionToWorld( anchor, RagdollMath.QRot( rot, new Vector3( 0f, 1f, 0f ) ) ) );
		ax = normalize( ax - ay * dot( ax, ay ) );
		var az = cross( ax, ay );
		WorldPosition = Isl.ToSbox( world );
		WorldRotation = SkinGl.rsQuatToSbox( RagdollMath.QFromBasis( ax, ay, az ) );
		// the LOD by the distance to the camera
		if ( BaseMesh == 0u ) BaseMesh = SkinGl.rsInstanceMesh( slot ) + 1u;
		var skin = Scene.First<RagdollSkin>();
		float lodDistance = skin.IsValid() ? skin.LodDistance : 20f;
		float d = length( Isl.FromSbox( Camera.Main.WorldPosition ) - world );
		int lod = !Lods ? 0 : d > lodDistance * 4f ? 3 : d > lodDistance * 2f ? 2 : d > lodDistance ? 1 : 0;
		Lod = lod;
		SkinGl.rsSetInstanceMesh( slot, BaseMesh - 1u + (uint)lod );
	}
}

/// <summary>
/// The citizen's skin over the GPU ragdoll: every frame, each RagdollFigure's 95 joints are written from the solver's
/// 21 parts (Scene.First&lt;Ragdoll&gt;(): PartPosition / PartRotation in chart space) through ragdoll/citizen-skin.bin
/// (which joint hangs on which part, and how): rigid bones from their part, twist bones from the twist between their
/// neighbours, helper bones half-way between two bones, fingers, toes and face bones following their parents with the
/// rest pose or a clip's. Standing figures get the whole pose from the rest pose or a clip. The eyes look at a target
/// (LookAt) or the camera and the lids blink. AnimTarget holds, per ragdoll and physics joint, the child-relative
/// rotation of the clip chosen with PlayClip (the brain's animPose / softKeyframe / get-up blends read it).
/// </summary>
[Title( "Ragdoll skin" ), Category( "Ragdoll" ), Icon( "accessibility" ), Order( 72 )]
public sealed class RagdollSkin : GpuComponent
{
	public const int MaxRagdolls = 512;
	public const int MaxFigures = 64;
	public const int MaxJoints = 96;
	public const int PhysicsJoints = 20;
	const int JOINT0 = 17;   // the skin file: header texels, then 6 texels per joint, then 2 per part
	const int PER = 6;

	/// <summary>The skin map written by tools/ragdoll-build.mjs for the citizen's skeleton.</summary>
	[Property] public DataTexture Skin { get; set; } = "ragdoll/citizen-skin.bin";
	/// <summary>Metres from the camera where LOD1 takes over (LOD2 at twice, LOD3 at four times that).</summary>
	[Property] public float LodDistance { get; set; } = 18f;
	[Property, Range( 0f, 1f )] public float BlinkAngle { get; set; } = 0.5f;
	[Property] public float BlinkEvery { get; set; } = 4f;
	[Property] public float BlinkSeconds { get; set; } = 0.16f;
	/// <summary>Degrees the eyes may turn from straight ahead.</summary>
	[Property] public float EyeRange { get; set; } = 32f;

	/// <summary>Per ragdoll and physics joint (child part 1..20): the child part's rotation relative to its parent part in the clip chosen with PlayClip (the rest pose while none plays), quaternion xyzw.</summary>
	[Buffer( MaxRagdolls * PhysicsJoints )] public Vector4[] AnimTarget;
	/// <summary>Per ragdoll: clip id + 1 (0 none), time, speed, 1.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] ClipState;
	/// <summary>Per ragdoll: the chart point the eyes look at, w = 1 while set.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] Gaze;
	[Buffer( MaxRagdolls * MaxJoints )] public Vector4[] ClipRotation;   // the sampled clip's model-space joint rotations, per ragdoll
	[Buffer( MaxFigures * MaxJoints )] public Vector4[] BonePos;         // this frame's model-space joints, per figure
	[Buffer( MaxFigures * MaxJoints )] public Vector4[] BoneRot;
	[Buffer( MaxFigures )] public Vector4[] Blink;                        // per figure: next blink time, blink start, blinks so far, 0
	/// <summary>Per ragdoll: 1 once the rest pose's targets are in AnimTarget (they never change; a clip rewrites them).</summary>
	[Buffer( MaxRagdolls )] public int[] RestDone;
	/// <summary>The ragdoll slots in use this tick: the target kernel runs for those alone.</summary>
	[Local] public int TargetCount;

	protected override void OnFixedUpdate()
	{
		var solver = Scene.First<Ragdoll>();
		TargetCount = solver.IsValid() ? solver.Count : 0;
	}

	/// <summary>The entity id of ragdoll r's skinned citizen (the RagdollFigure with Ragdoll = r).</summary>
	public int SkinEntity( int ragdoll ) => 700000 + ragdoll;

	/// <summary>Sample a clip for a ragdoll into AnimTarget from <paramref name="time"/> on, advancing at <paramref name="speed"/> (0 holds the frame).</summary>
	[Message]
	public void PlayClip( int ragdoll, uint clip, float time, float speed )
	{
		if ( ragdoll < 0 || ragdoll >= MaxRagdolls ) return;
		ClipState[ragdoll] = new Vector4( (float)clip + 1f, time, speed, 1f );
	}
	/// <summary>Back to the rest pose targets.</summary>
	[Message]
	public void StopClip( int ragdoll )
	{
		if ( ragdoll < 0 || ragdoll >= MaxRagdolls ) return;
		ClipState[ragdoll] = new Vector4( 0f, 0f, 0f, 0f );
		RestDone[ragdoll] = 0;
	}
	/// <summary>The eyes of ragdoll r look at a chart point (what hit it, who is talking) until LookFree.</summary>
	[Message]
	public void LookAt( int ragdoll, Vector3 chartPoint )
	{
		if ( ragdoll < 0 || ragdoll >= MaxRagdolls ) return;
		Gaze[ragdoll] = new Vector4( chartPoint.x, chartPoint.y, chartPoint.z, 1f );
	}
	[Message]
	public void LookFree( int ragdoll )
	{
		if ( ragdoll < 0 || ragdoll >= MaxRagdolls ) return;
		Gaze[ragdoll] = new Vector4( 0f, 0f, 0f, 0f );
	}

	// ---- the skin file
	Vector4 Texel( int i ) => Skin.Load( i, 0 );
	int JointCount() => (int)Texel( 0 ).y;
	int PartCount() => (int)Texel( 0 ).z;
	int PartBone( int part ) { var t = Texel( 5 + part / 4 ); int k = part % 4; return (int)(k == 0 ? t.x : k == 1 ? t.y : k == 2 ? t.z : t.w); }
	int PartParent( int part ) { var t = Texel( 11 + part / 4 ); int k = part % 4; return (int)(k == 0 ? t.x : k == 1 ? t.y : k == 2 ? t.z : t.w); }
	Vector4 JointA( int j ) => Texel( JOINT0 + j * PER );
	Vector4 JointB( int j ) => Texel( JOINT0 + j * PER + 1 );
	Vector4 JointC( int j ) => Texel( JOINT0 + j * PER + 2 );
	Vector4 JointD( int j ) => Texel( JOINT0 + j * PER + 3 );
	Vector3 RestT( int j ) { var t = Texel( JOINT0 + j * PER + 4 ); return new Vector3( t.x, t.y, t.z ); }
	Vector4 RestR( int j ) => Texel( JOINT0 + j * PER + 5 );

	/// <summary>A joint's local pose (parent space): the clip's at a time, or the rest pose.</summary>
	void LocalPose( int clip, float time, int j, out Vector3 t, out Vector4 r )
	{
		if ( clip >= 0 )
		{
			SkinGl.rsClipSample( (uint)clip, (uint)j, time, true, out var ct, out var cr );
			t = ct;
			r = normalize( cr );
		}
		else
		{
			t = RestT( j );
			r = RestR( j );
		}
	}

	// ---- the targets: every tick, per live ragdoll slot, the chosen clip's child-relative part rotations (the rest
	// pose once: it never changes)
	[Kernel( Threads = MaxRagdolls, Local = 64, Stage = KernelStage.Tick, Count = nameof( TargetCount ) )]
	void SampleTargets( uint id )
	{
		int r = (int)id;
		var cs = ClipState[r];
		int clip = (int)cs.x - 1;
		float time = cs.y;
		if ( clip < 0 ) { if ( RestDone[r] != 0 ) return; RestDone[r] = 1; }
		if ( clip >= 0 ) ClipState[r] = new Vector4( cs.x, cs.y + cs.z * Time.Delta, cs.z, cs.w );
		int joints = JointCount();
		int parts = PartCount();
		int cb = r * MaxJoints;
		for ( int j = 0; j < joints && j < MaxJoints; j++ )
		{
			LocalPose( clip, time, j, out var lt, out var lr );
			int parent = (int)JointB( j ).w;
			ClipRotation[cb + j] = parent < 0 ? lr : RagdollMath.QMul( ClipRotation[cb + parent], lr );
		}
		for ( int c = 1; c < parts && c <= PhysicsJoints; c++ )
		{
			int p = PartParent( c );
			int bc = PartBone( c ), bp = PartBone( p );
			var qc = RagdollMath.QMul( ClipRotation[cb + bc], RagdollMath.QConj( JointC( bc ) ) );
			var qp = RagdollMath.QMul( ClipRotation[cb + bp], RagdollMath.QConj( JointC( bp ) ) );
			AnimTarget[r * PhysicsJoints + c - 1] = normalize( RagdollMath.QMul( RagdollMath.QConj( qp ), qc ) );
		}
	}

	// ---- the skin: every frame, per figure, the skeleton from the parts (or a pose), written to the instance's joints
	[Kernel( Threads = MaxFigures, Local = 64, Stage = KernelStage.Frame )]
	void Drive( uint id )
	{
		foreach ( var figure in Scene.All<RagdollFigure>() )
		{
			if ( (uint)figure.ComponentIndex != id ) continue;
			DriveFigure( id, figure );
		}
	}

	void DriveFigure( uint id, RagdollFigure figure )
	{
		uint slot = sgEntitySlot( figure.GameObject.Id );
		if ( slot == SkinGl.SG_NONE ) return;
		int joints = JointCount();
		if ( (int)SkinGl.sgJointCount( slot ) != joints || joints > MaxJoints ) return;
		int r = figure.Ragdoll;
		bool live = RagdollPose.Live( r );
		if ( !live && r >= 0 && figure.HideWithoutRagdoll ) return;   // a hidden slot: no skeleton to build
		var anchorPos = figure.AnchorPos;
		var anchorInv = RagdollMath.QConj( figure.AnchorRot );
		int clip = live ? (int)ClipState[r].x - 1 : figure.Clip;
		float time = live ? ClipState[r].y : Time.Now * figure.ClipSpeed;
		int b = (int)id * MaxJoints;
		// 1. rigid bones from their parts (or the chain), free bones from the chain
		for ( int j = 0; j < joints; j++ )
		{
			var A = JointA( j );
			int kind = (int)A.y;
			if ( kind == 1 || kind == 2 ) continue;
			int parent = (int)JointB( j ).w;
			Vector3 pos;
			Vector4 rot;
			if ( kind == 0 && live )
			{
				int part = (int)A.x;
				var B = JointB( j );
				var pp = RagdollMath.QRot( anchorInv, RagdollPose.PartPosition( r, part ) - anchorPos );
				var pq = RagdollMath.QMul( anchorInv, RagdollPose.PartRotation( r, part ) );
				pos = pp + RagdollMath.QRot( pq, new Vector3( B.x, B.y, B.z ) );
				rot = RagdollMath.QMul( pq, JointC( j ) );
			}
			else
			{
				LocalPose( clip, time, j, out var lt, out var lr );
				if ( parent < 0 ) { pos = lt; rot = lr; }
				else
				{
					var prot = BoneRot[b + parent];
					var ppos = BonePos[b + parent];
					pos = new Vector3( ppos.x, ppos.y, ppos.z ) + RagdollMath.QRot( prot, lt );
					rot = RagdollMath.QMul( prot, lr );
				}
			}
			BonePos[b + j] = new Vector4( pos.x, pos.y, pos.z, 0f );
			BoneRot[b + j] = rot;
		}
		// 2. twist bones: a fraction of the twist between their parent bone and a source bone
		for ( int j = 0; j < joints; j++ )
		{
			var A = JointA( j );
			if ( (int)A.y != 1 ) continue;
			int parent = (int)JointB( j ).w, source = (int)A.z;
			var D = JointD( j );
			var axis = new Vector3( D.x, D.y, D.z );
			var P = BoneRot[b + parent];
			var S = BoneRot[b + source];
			var rel = D.w > 0f ? RagdollMath.QMul( RagdollMath.QConj( P ), S ) : RagdollMath.QMul( RagdollMath.QConj( S ), P );
			var tw = RagdollMath.QTwist( rel, axis );
			var rot = D.w > 0f ? RagdollMath.QMul( P, RagdollMath.QNlerp( RagdollMath.QIdentity(), tw, A.w ) )
							  : RagdollMath.QMul( P, RagdollMath.QNlerp( RagdollMath.QIdentity(), RagdollMath.QConj( tw ), 1f - A.w ) );
			var ppos = BonePos[b + parent];
			var pos = new Vector3( ppos.x, ppos.y, ppos.z ) + RagdollMath.QRot( P, RestT( j ) );
			BonePos[b + j] = new Vector4( pos.x, pos.y, pos.z, 0f );
			BoneRot[b + j] = rot;
		}
		// 3. helper bones: half-way between two bones
		for ( int j = 0; j < joints; j++ )
		{
			var A = JointA( j );
			if ( (int)A.y != 2 ) continue;
			int parent = (int)JointB( j ).w, source = (int)A.z;
			var P = BoneRot[b + parent];
			var half = RagdollMath.QNlerp( P, BoneRot[b + source], 0.5f );
			var rot = RagdollMath.QMul( half, JointD( j ) );
			var ppos = BonePos[b + parent];
			var pos = new Vector3( ppos.x, ppos.y, ppos.z ) + RagdollMath.QRot( P, RestT( j ) );
			BonePos[b + j] = new Vector4( pos.x, pos.y, pos.z, 0f );
			BoneRot[b + j] = rot;
		}
		// 4. the face: the eyes look at the gaze point or the camera, the lids blink
		var face = Texel( 1 );
		var face2 = Texel( 2 );
		int eyeL = (int)face.x, eyeR = (int)face.y, lidUL = (int)face.z, lidUR = (int)face.w, lidLL = (int)face2.x, lidLR = (int)face2.y;
		var eyeAxis = Texel( 3 );
		var lidAxis = Texel( 4 );
		var gaze = live ? Gaze[r] : new Vector4( 0f, 0f, 0f, 0f );
		var cameraChart = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var targetChart = gaze.w > 0.5f ? new Vector3( gaze.x, gaze.y, gaze.z ) : cameraChart;
		var target = RagdollMath.QRot( anchorInv, targetChart - anchorPos );
		if ( eyeL >= 0 ) Look( b, eyeL, target, new Vector3( eyeAxis.x, eyeAxis.y, eyeAxis.z ) );
		if ( eyeR >= 0 ) Look( b, eyeR, target, new Vector3( eyeAxis.x, eyeAxis.y, eyeAxis.z ) );
		var blink = Blink[id];
		if ( blink.x <= 0f ) blink = new Vector4( Time.Now + Random.Float( Random.Hash( id, 7u ), 0.5f, BlinkEvery ), -10f, 0f, 0f );
		if ( Time.Now >= blink.x ) blink = new Vector4( Time.Now + BlinkSeconds + Random.Float( Random.Hash( id, (uint)blink.z + 11u ), BlinkEvery * 0.4f, BlinkEvery * 1.6f ), Time.Now, blink.z + 1f, 0f );
		Blink[id] = blink;
		float phase = (Time.Now - blink.y) / max( BlinkSeconds, 0.01f );
		float close = phase >= 0f && phase <= 1f ? 1f - abs( phase * 2f - 1f ) : 0f;
		float lidAngle = close * BlinkAngle * lidAxis.w * 2f;
		var axisLid = new Vector3( lidAxis.x, lidAxis.y, lidAxis.z );
		if ( lidUL >= 0 ) BoneRot[b + lidUL] = RagdollMath.QMul( BoneRot[b + lidUL], RagdollMath.QAxisAngle( axisLid, lidAngle ) );
		if ( lidUR >= 0 ) BoneRot[b + lidUR] = RagdollMath.QMul( BoneRot[b + lidUR], RagdollMath.QAxisAngle( axisLid * new Vector3( 1f, -1f, -1f ), lidAngle ) );
		if ( lidLL >= 0 ) BoneRot[b + lidLL] = RagdollMath.QMul( BoneRot[b + lidLL], RagdollMath.QAxisAngle( axisLid, -lidAngle * 0.35f ) );
		if ( lidLR >= 0 ) BoneRot[b + lidLR] = RagdollMath.QMul( BoneRot[b + lidLR], RagdollMath.QAxisAngle( axisLid * new Vector3( 1f, -1f, -1f ), -lidAngle * 0.35f ) );
		// 5. the instance's joints
		for ( int j = 0; j < joints; j++ )
		{
			var p = BonePos[b + j];
			SkinGl.rsSetJoint( slot, (uint)j, new Vector3( p.x, p.y, p.z ), BoneRot[b + j] );
		}
	}

	/// <summary>Turn an eye bone toward a model-space target, at most EyeRange degrees from where it rests.</summary>
	void Look( int b, int eye, Vector3 target, Vector3 forwardAxis )
	{
		var p = BonePos[b + eye];
		var eyePos = new Vector3( p.x, p.y, p.z );
		var rot = BoneRot[b + eye];
		var forward = normalize( RagdollMath.QRot( rot, forwardAxis ) );
		var want = target - eyePos;
		if ( length( want ) < 0.05f ) return;
		want = normalize( want );
		float limit = radians( EyeRange );
		float angle = acos( clamp( dot( forward, want ), -1f, 1f ) );
		if ( angle > limit ) want = normalize( mix( forward, want, limit / max( angle, 1e-4f ) ) );
		BoneRot[b + eye] = normalize( RagdollMath.QMul( RagdollMath.QFromTo( forward, want ), rot ) );
	}
}
