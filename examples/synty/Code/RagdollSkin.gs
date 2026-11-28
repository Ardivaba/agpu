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
	public static uint rsActFirst() => 0;
	public static uint rsSeat() => 0;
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
	/// <summary>The least turn that takes unit a onto unit b.</summary>
	public static Vector4 QBetween( Vector3 a, Vector3 b )
	{
		var c = cross( a, b );
		float w = 1f + dot( a, b );
		return w < 1e-4f ? new Vector4( 0f, 0f, 1f, 0f ) : normalize( new Vector4( c.x, c.y, c.z, w ) );
	}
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
	public static Vector3 Anchor( int r, Vector3 chartPosition, float yaw, bool level, out Vector4 rot )
	{
		if ( Live( r ) )
		{
			rot = RagdollMath.QIdentity();
			return PartPosition( r, 0 );
		}
		rot = RagdollMath.QAxisAngle( new Vector3( 0f, 1f, 0f ), radians( yaw ) );
		// level: y is the height itself (somebody indoors: the ground found from above is the roof)
		float ground = level ? 0f : PlanetGeography.Height( new Vector2( chartPosition.x, chartPosition.z ) );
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
	/// <summary>Somebody placed who has been knocked down or shot: the ragdoll they are becoming (Falls, until the
	/// solver has it), which is theirs from then on (Ragdoll).</summary>
	[Local] public int Falls = -1;
	[Message]
	public void Fell( int ragdoll ) { if ( Ragdoll < 0 ) Falls = ragdoll; }
	[Local] public uint BaseMesh;      // the LOD0 mesh of the instance + 1, read on the first frame
	[Local] public Vector3 AnchorPos;  // chart space, this frame: what the skin kernel builds the pose around
	[Local] public Vector4 AnchorRot;
	[Local] public int Lod;
	/// <summary>The jaw: how open the mouth is (SyntyVoices), and the head it belongs to: its centre and its up and back
	/// axes, in the renderer's space. The packs' faces have no bones or shapes of their own, so speech moves what lies
	/// under the mouth's line of the head down and back, by JawDrop metres when wide open.</summary>
	[Local] public float Mouth;
	[Local] public Vector3 HeadAt;
	[Local] public Vector3 HeadUp;
	[Local] public Vector3 HeadBack;
	/// <summary>Somebody placed: where their wrists are and how their hands are turned (chart space, as last drawn;
	/// Handed 1 once known), for what is in them (SyntyProp). A hand's own frame: its fingers along x (the left hand's
	/// +x, the right's -x), its palm +y, its thumb's side -z.</summary>
	[Local] public Vector3 HandLAt;
	[Local] public Vector3 HandRAt;
	[Local] public Vector4 HandLRot;
	[Local] public Vector4 HandRRot;
	[Local] public int Handed;
	[Property] public float JawDrop { get; set; } = 0.024f;
	/// <summary>Where the jaw begins and is fully the jaw, under the head's centre (metres), and the head's radius.</summary>
	[Property] public Vector3 JawFrom { get; set; } = new Vector3( 0.035f, 0.075f, 0.135f );
	/// <summary>
	/// A face of its own (Synty's Sidekick characters, tools/synty-character.mjs --pack sidekick): which of the bodies of
	/// FaceData this figure is (-1: none, the jaw above). FaceData holds, per body, which vertices are the face's and how
	/// far each of sixteen controls moves them (jaw open, funnel, pucker, stretch, smile, frown, press, bite, snarl, lower
	/// lip down, brows sad / angry / up, blink, eyes wide, squint). Shape is how far each control is on: speech sets the
	/// mouth (SyntyVoices.Lips), the mood and the body's state the rest, and the lids blink.
	/// </summary>
	[Property] public int Body { get; set; } = -1;
	/// <summary>
	/// A figure with no ragdoll (Ragdoll -1) placed by hand: Level takes ChartPosition.y as the height itself (indoors),
	/// Stance is the act it stands in (SyntyActs) and Woman picks the take; its head turns to the camera when near, its
	/// lids blink and, Welcoming, it smiles.
	/// </summary>
	[Property] public bool Level { get; set; }
	[Property] public int Stance { get; set; } = 0;
	[Property] public bool Woman { get; set; }
	[Property] public bool Welcoming { get; set; }
	/// <summary>Seated: the stance is a seat (the citizen's sit pose). Person: the SyntyHost that speaks for this figure
	/// (-1: nobody); what the host is seen doing and saying is shown on it.</summary>
	[Property] public bool Seated { get; set; }
	[Property] public int Person { get; set; } = -1;
	/// <summary>Down behind their counter (the host's Down) they are here from their seat: metres to their left, up and
	/// forward (off the chair, on the floor, where there is room between the counter and the wall).</summary>
	[Property] public Vector3 DuckStep { get; set; }
	[Local] public float Ducked;
	[Property] public DataTexture FaceData { get; set; } = "ragdoll/sidekick-face.bin";
	[Local, Size( 16 )] public float[] Shape;
	[Local] public int MapRow;
	[Local] public int OffsetRow;
	[Local] public int FaceCount;
	[Local] public Vector3 FaceX;
	[Local] public Vector3 FaceY;
	[Local] public Vector3 FaceZ;
	const int FaceWidth = 1024;

	[Draw]
	VertexOutput Face( in SkinnedVertex v )
	{
		var p = v.Position;
		if ( Body >= 0 )
		{
			if ( FaceCount > 0 )
			{
				int vertex = (int)v.Index;
				int f = (int)FaceData.Load( vertex % FaceWidth, MapRow + vertex / FaceWidth ).x - 1;
				if ( f >= 0 )
				{
					var d = new Vector3( 0f, 0f, 0f );
					for ( int k = 0; k < 16; k++ )
					{
						if ( Shape[k] < 0.004f ) continue;
						int i = k * FaceCount + f;
						d += FaceData.Load( i % FaceWidth, OffsetRow + i / FaceWidth ).xyz * Shape[k];
					}
					p += FaceX * d.x + FaceY * d.y + FaceZ * d.z;
				}
			}
		}
		else if ( Mouth > 0.01f )
		{
			var d = (p - HeadAt) * Isl.Inch;
			float below = -dot( d, HeadUp ), front = -dot( d, HeadBack );
			float jaw = smoothstep( JawFrom.x, JawFrom.y, below ) * smoothstep( -0.02f, 0.03f, front ) * (1f - smoothstep( JawFrom.z, JawFrom.z + 0.04f, length( d ) ));
			p += (HeadUp * -1f + HeadBack * 0.3f) * (jaw * Mouth * JawDrop / Isl.Inch);
		}
		var o = Render.Project( p );
		o.Uv = v.Uv;
		return o;
	}

	protected override void OnUpdate()
	{
		uint slot = sgEntitySlot( GameObject.Id );
		if ( slot == SkinGl.SG_NONE ) return;
		if ( Falls >= 0 && RagdollPose.Live( Falls ) ) { Ragdoll = Falls; Falls = -1; }
		bool shown = Ragdoll < 0 || !HideWithoutRagdoll || RagdollPose.Live( Ragdoll );
		GameObject.Visible = shown;
		if ( !shown ) return;
		var spot = ChartPosition;
		float facing = Yaw;
		foreach ( var legs in Scene.All<SyntyStroll>() )
			if ( Ragdoll < 0 && Person >= 0 && legs.Person == Person && legs.Begun != 0 ) { spot = legs.At; facing = legs.Yaw; }
		var minder = Scene.First<SyntyHost>();
		if ( Ragdoll < 0 && minder.IsValid() && minder.Person == Person && Person >= 0 )
		{
			Ducked += ((minder.Down != 0 ? 1f : 0f) - Ducked) * min( Time.Delta * 5f, 1f );
			float turn = radians( Yaw );
			spot += (new Vector3( cos( turn ), 0f, -sin( turn ) ) * DuckStep.x + new Vector3( 0f, DuckStep.y, 0f ) + new Vector3( sin( turn ), 0f, cos( turn ) ) * DuckStep.z) * Ducked;
		}
		var anchor = RagdollPose.Anchor( Ragdoll, spot, facing, Level, out var rot );
		AnchorPos = anchor;
		AnchorRot = rot;
		var world = PlanetSpace.ToWorld( anchor );
		var ax = PlanetSpace.DirectionToWorld( anchor, RagdollMath.QRot( rot, new Vector3( 1f, 0f, 0f ) ) );
		var ay = normalize( PlanetSpace.DirectionToWorld( anchor, RagdollMath.QRot( rot, new Vector3( 0f, 1f, 0f ) ) ) );
		ax = normalize( ax - ay * dot( ax, ay ) );
		var az = cross( ax, ay );
		WorldPosition = Isl.ToSbox( world );
		WorldRotation = SkinGl.rsQuatToSbox( RagdollMath.QFromBasis( ax, ay, az ) );
		var voices = Scene.First<SyntyVoices>();
		var solver = Scene.First<Ragdoll>();
		Mouth = 0f;
		if ( Ragdoll >= 0 && Ragdoll < 128 && voices.IsValid() && solver.IsValid() )
		{
			Mouth = voices.Lips[Ragdoll].x;
			int head = Ragdoll * global::Ragdoll.Parts + 12;
			var q = solver.PartRotation[head];
			var at = solver.PartPosition[head].xyz;
			HeadAt = Isl.ToSbox( PlanetSpace.ToWorld( at ) );
			HeadUp = Isl.DirToSbox( PlanetSpace.DirectionToWorld( at, RagdollMath.QRot( q, new Vector3( 0f, 1f, 0f ) ) ) ).Normal;
			HeadBack = Isl.DirToSbox( PlanetSpace.DirectionToWorld( at, RagdollMath.QRot( q, new Vector3( 0f, 0f, 1f ) ) ) ).Normal;
		}
		FaceCount = 0;
		if ( Body >= 0 && Ragdoll < 0 )
		{
			var info = FaceData.Load( 1 + Body, 0 );
			var placer = Scene.First<RagdollSkin>();
			var turned = placer.IsValid() ? placer.HeadTurn[(int)ComponentIndex] : new Vector4( 0f, 0f, 0f, 0f );
			if ( placer.IsValid() && Person >= 0 )
			{
				int bones = (int)ComponentIndex * RagdollSkin.MaxJoints, leftHand = placer.PartBone( 16 ), rightHand = placer.PartBone( 20 );
				var leftAt = placer.BonePos[bones + leftHand];
				var rightAt = placer.BonePos[bones + rightHand];
				HandLAt = AnchorPos + RagdollMath.QRot( AnchorRot, new Vector3( leftAt.x, leftAt.y, leftAt.z ) );
				HandRAt = AnchorPos + RagdollMath.QRot( AnchorRot, new Vector3( rightAt.x, rightAt.y, rightAt.z ) );
				HandLRot = RagdollMath.QMul( AnchorRot, placer.BoneRot[bones + leftHand] );
				HandRRot = RagdollMath.QMul( AnchorRot, placer.BoneRot[bones + rightHand] );
				Handed = 1;
			}
			if ( dot( turned, turned ) > 0.5f )
			{
				MapRow = (int)info.x; OffsetRow = (int)info.y; FaceCount = (int)info.z;
				var q = normalize( turned );
				FaceX = Isl.DirToSbox( PlanetSpace.DirectionToWorld( anchor, RagdollMath.QRot( q, new Vector3( 1f, 0f, 0f ) ) ) ).Normal / Isl.Inch;
				FaceY = Isl.DirToSbox( PlanetSpace.DirectionToWorld( anchor, RagdollMath.QRot( q, new Vector3( 0f, 1f, 0f ) ) ) ).Normal / Isl.Inch;
				FaceZ = Isl.DirToSbox( PlanetSpace.DirectionToWorld( anchor, RagdollMath.QRot( q, new Vector3( 0f, 0f, 1f ) ) ) ).Normal / Isl.Inch;
				float beat = fract( Time.Now * 0.23f + (float)ComponentIndex * 0.37f );
				float ease = min( Time.Delta * 20f, 1f );
				var host = Scene.First<SyntyHost>();
				bool hosted = host.IsValid() && host.Person == Person && Person >= 0;
				var lips = hosted ? host.Lips : new Vector4( 0f, 0f, 0f, 0f );
				var talk = Scene.First<SyntyChat>();
				bool talking = talk.IsValid() && Person >= 0 && talk.Guest == Person && talk.Busy != 0;
				if ( talking ) lips = talk.Lips;
				float afraid = hosted && host.Mood == SyntyVoices.Afraid ? 1f : 0f;
				float cross = hosted && host.Mood == SyntyVoices.Angry ? 1f : 0f;
				foreach ( var guard in Scene.All<SyntyGuard>() )
					if ( Person >= 0 && guard.Person == Person ) { lips = guard.Lips; cross = guard.Cross != 0 ? 1f : 0.35f; }
				foreach ( var roamer in Scene.All<SyntyRoamer>() )
					if ( Person >= 0 && roamer.Person == Person ) { lips = roamer.Lips; talking = roamer.Speaking >= 0; }
				foreach ( var kitchen in Scene.All<SyntyKitchen>() )
				{
					int place = kitchen.Seat( Person );
					if ( place < 0 ) continue;
					lips = kitchen.Lips[place];
					talking = kitchen.Speaking[place] >= 0;
				}
				foreach ( var game in Scene.All<SyntyBlackjack>() )
				{
					int seat = Person == game.Dealer ? 0 : Person == game.Risky ? 1 : Person == game.Cautious ? 2 : -1;
					if ( Person < 0 || seat < 0 ) continue;
					if ( game.Speaker == seat ) lips = game.Lips;
					talking = seat == 1;
				}
				foreach ( var poker in Scene.All<SyntyPoker>() )
				{
					int chair = poker.ChairOf( Person );
					if ( chair < 0 ) continue;
					if ( poker.Speaker == chair ) lips = poker.Lips;
					talking = poker.Speaker == chair;
				}
				foreach ( var pair in Scene.All<SyntyCouple>() )
				{
					if ( Person < 0 || (Person != pair.A && Person != pair.B) ) continue;
					if ( pair.Speaker == (Person == pair.A ? 0 : 1) ) lips = pair.Lips;
					if ( pair.Annoyed != 0 ) cross = 1f; else if ( pair.Talking != 0 ) talking = true;
				}
				foreach ( var visit in Scene.All<SyntyVisit>() )
					if ( Person >= 0 && visit.Talking != 0 && (Person == visit.Guest || Person == visit.Elder) ) { talking = true; if ( visit.Speaker == (Person == visit.Guest ? 0 : 1) ) lips = visit.Lips; }
				float warm = afraid > 0f || cross > 0f ? 0f : hosted ? (host.Mood == SyntyVoices.Friendly ? 1f : 0.3f) : talking || Welcoming ? 0.8f : 0f;
				float[] want = new float[16];
				want[0] = lips.x * 0.78f + afraid * 0.1f;
				want[1] = lips.y * 0.6f;
				want[2] = lips.y * 0.45f;
				want[3] = lips.z * 0.35f;
				want[4] = warm * 0.5f + lips.z * 0.12f;
				want[5] = 0f;
				want[6] = lips.w * 0.8f;
				want[7] = 0f;
				want[8] = 0f;
				want[9] = lips.x * 0.35f;
				want[10] = afraid * 0.6f;
				want[11] = cross * 0.85f;
				want[12] = afraid * 0.5f + warm * 0.15f;
				want[13] = max( 1f - abs( beat - 0.03f ) / 0.03f, 0f );
				want[14] = afraid * 0.9f;
				want[15] = warm * 0.15f;
				for ( int k = 0; k < 16; k++ ) Shape[k] += (want[k] - Shape[k]) * ease;
			}
		}
		if ( Body >= 0 && Ragdoll >= 0 && Ragdoll < 128 && solver.IsValid() )
		{
			var info = FaceData.Load( 1 + Body, 0 );
			MapRow = (int)info.x; OffsetRow = (int)info.y; FaceCount = (int)info.z;
			// the face's offsets are in the model's frame: the head part's turn away from its bind carries them
			int head = Ragdoll * global::Ragdoll.Parts + 12;
			var at = solver.PartPosition[head].xyz;
			var turn = RagdollMath.QMul( solver.PartRotation[head], RagdollMath.QConj( FaceData.Load( FaceWidth - 1, 0 ) ) );
			var poser = Scene.First<RagdollSkin>();
			var seen = poser.IsValid() ? poser.HeadTurn[(int)ComponentIndex] : new Vector4( 0f, 0f, 0f, 0f );
			if ( dot( seen, seen ) > 0.5f ) turn = normalize( seen );
			FaceX = Isl.DirToSbox( PlanetSpace.DirectionToWorld( at, RagdollMath.QRot( turn, new Vector3( 1f, 0f, 0f ) ) ) ).Normal / Isl.Inch;
			FaceY = Isl.DirToSbox( PlanetSpace.DirectionToWorld( at, RagdollMath.QRot( turn, new Vector3( 0f, 1f, 0f ) ) ) ).Normal / Isl.Inch;
			FaceZ = Isl.DirToSbox( PlanetSpace.DirectionToWorld( at, RagdollMath.QRot( turn, new Vector3( 0f, 0f, 1f ) ) ) ).Normal / Isl.Inch;
			var brain = Scene.First<RagdollBrain>();
			int state = brain.IsValid() ? (int)brain.HealthState[Ragdoll].z : 0;
			bool dead = state >= RagdollBrain.HpDeadState;
			var lips = voices.IsValid() && !dead ? voices.Lips[Ragdoll] : new Vector4( 0f, 0f, 0f, 0f );
			int tick = (int)Time.Tick;
			int mood = voices.IsValid() && tick - voices.MoodAt[Ragdoll] < (int)(9f / Time.Delta) && voices.MoodAt[Ragdoll] != 0 ? voices.Mood[Ragdoll] : SyntyVoices.Calm;
			if ( voices.IsValid() && voices.Frightened[Ragdoll] != 0 && mood != SyntyVoices.Hurt ) mood = SyntyVoices.Afraid;
			if ( state >= RagdollBrain.HpInjured && mood != SyntyVoices.Sad ) mood = SyntyVoices.Hurt;
			float hurt = mood == SyntyVoices.Hurt ? 1f : 0f, afraid = mood == SyntyVoices.Afraid ? 1f : 0f, friendly = mood == SyntyVoices.Friendly ? 1f : 0f;
			float angry = mood == SyntyVoices.Angry ? 1f : 0f, sad = mood == SyntyVoices.Sad ? 1f : 0f;
			// a blink every few seconds, each figure at its own times
			float beat = fract( Time.Now * (0.19f + 0.07f * fract( (float)Ragdoll * 0.618f )) + (float)Ragdoll * 0.37f );
			float blink = dead ? 0.78f : max( 1f - abs( beat - 0.03f ) / 0.03f, 0f );
			float[] want = new float[16];
			want[0] = dead ? 0.24f : lips.x * 0.78f + afraid * 0.08f + hurt * 0.06f;
			want[1] = lips.y * 0.6f;
			want[2] = lips.y * 0.45f;
			want[3] = lips.z * 0.35f + hurt * 0.3f;
			want[4] = friendly * 0.55f + lips.z * 0.12f;
			want[5] = sad * 0.6f + (dead ? 0.2f : 0f);
			want[6] = lips.w * 0.8f + angry * 0.2f;
			want[7] = 0f;
			want[8] = hurt * 0.45f + angry * 0.25f;
			want[9] = lips.x * 0.35f + hurt * 0.2f;
			want[10] = dead ? 0.2f : hurt * 0.8f + afraid * 0.5f + sad;
			want[11] = angry * 0.9f;
			want[12] = afraid * 0.5f + friendly * 0.15f;
			want[13] = blink;
			want[14] = dead ? 0f : afraid * 0.9f;
			want[15] = dead ? 0f : hurt * 0.7f + friendly * 0.15f + sad * 0.25f;
			float quick = min( Time.Delta * 22f, 1f ), slow = min( Time.Delta * 7f, 1f );
			for ( int k = 0; k < 16; k++ ) Shape[k] += (want[k] - Shape[k]) * (k < 10 || k == 13 ? quick : slow);
		}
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
	/// <summary>Who is moved how often. Within SeenNear metres: always. Outside the view (the cosine of how far off
	/// its middle: SeenCone) or with nothing of them in sight: every UnseenEvery seconds. Beyond SeenMid: every MidEvery
	/// (sixty times a second: what a clip has to show at that distance); beyond SeenFar: every FarEvery.</summary>
	/// <summary>How far a hand that reaches is turned from where its forearm has it (radians).</summary>
	[Property] public float WristTurn { get; set; } = 1.1f;
	[Property] public float SeenNear { get; set; } = 3f;
	[Property] public float SeenCone { get; set; } = 0.2f;
	[Property] public float SeenMid { get; set; } = 7f;
	[Property] public float MidEvery { get; set; } = 0.0155f;
	[Property] public float SeenFar { get; set; } = 18f;
	[Property] public float UnseenEvery { get; set; } = 0.12f;
	[Property] public float FarEvery { get; set; } = 0.024f;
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
	/// <summary>
	/// With the Sidekick people's acts in the scene (SyntyActs: Synty's animation packs) the standing pose is alive: a
	/// stance that loops (SyntyVoices.Stance, eased from the one before) with what the person does once laid over it
	/// (SyntyVoices.Gesture from GestureTime on, eased in and out), a man's or a woman's take by the body.
	/// Somebody standing undisturbed (the solver's ragdoll upright and still on its feet, the head StandTall metres over
	/// the pelvis, unhurt) is shown in one of the first
	/// StandClips clips (the idle poses) instead of the ragdoll's bind pose, breathing, the head turned to the camera
	/// when it is within LookNear metres. The moment the ragdoll wakes the figure eases back onto its parts. 0: off.
	/// </summary>
	[Property] public int StandClips { get; set; } = 7;
	[Property] public float LookNear { get; set; } = 8f;
	/// <summary>How fast a head turns to what it looks at (per second), and how near the walker has to stand to
	/// somebody to be looked at for that alone (in their face).</summary>
	[Property] public float HeadTurnRate { get; set; } = 3.5f;
	[Property] public float FaceNear { get; set; } = 1.2f;
	[Property] public float StandTall { get; set; } = 0.5f;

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
	/// <summary>Per figure: the head bone's turn away from its bind, chart space (the face's offsets are carried by it).</summary>
	[Buffer( MaxFigures )] public Vector4[] HeadTurn;
	/// <summary>Where a standing figure's parts are shown (chart space), while ShownOn of its ragdoll is 1: what is aimed
	/// at is what is seen, so the solver's Pick tests these in place of its own parts.</summary>
	[Buffer( MaxRagdolls * RagdollPose.Parts )] public Vector4[] ShownPosition;
	[Buffer( MaxRagdolls * RagdollPose.Parts )] public Vector4[] ShownRotation;
	[Buffer( MaxRagdolls )] public int[] ShownOn;
	/// <summary>Per figure: the stance it stands in, the one before, and when it changed (SyntyActs; the change is eased).</summary>
	/// <summary>What a figure's joints are to be sampled with this frame (Prepare writes it, Sample reads it): the
	/// stance's clip, the one before it and what is being done, with a 1 for the layers over the stance, 2 for a clip
	/// that is the whole body's, 4 for a body shown by its parts (x, y, z, w of Lay0); the stance's time, the act's
	/// time, how far the stance has settled, how much of the act there is (Lay1); how much the legs and the back keep
	/// of the stance, the instance's slot, and whether the figure is moved this frame at all (Lay2). 8 in Lay0's w:
	/// a ragdoll's figure, whose every joint is Drive's. LocalT's w is 1 for a joint Drive has placed.</summary>
	[Buffer( MaxFigures )] public Vector4[] Lay0;
	[Buffer( MaxFigures )] public Vector4[] Lay1;
	[Buffer( MaxFigures )] public Vector4[] Lay2;
	/// <summary>How far the fingers of the left and the right hand close on what they hold, and the two hands' joints.</summary>
	[Buffer( MaxFigures )] public Vector4[] Lay3;
	/// <summary>What Drive needs of what Prepare worked out for somebody placed, so that it is worked out once: where
	/// the two hands are wanted and how they are turned (Keep0..3: ReachL, ReachR, AimL, AimR; the palms' ways in 4 and
	/// 5, with the lean and how far the hands are up), where the head looks in the model's own space and where the
	/// eyes do in the room's (6 and 7).</summary>
	[Buffer( MaxFigures )] public Vector4[] Keep0;
	[Buffer( MaxFigures )] public Vector4[] Keep1;
	[Buffer( MaxFigures )] public Vector4[] Keep2;
	[Buffer( MaxFigures )] public Vector4[] Keep3;
	[Buffer( MaxFigures )] public Vector4[] Keep4;
	[Buffer( MaxFigures )] public Vector4[] Keep5;
	[Buffer( MaxFigures )] public Vector4[] Keep6;
	[Buffer( MaxFigures )] public Vector4[] Keep7;
	[Buffer( MaxFigures * MaxJoints )] public Vector4[] LocalT;           // this frame's sampled joints, in their parents' space
	[Buffer( MaxFigures * MaxJoints )] public Vector4[] LocalR;
	[Buffer( MaxFigures )] public Vector4[] Stood;
	[Buffer( MaxFigures )] public Vector4[] Gait;
	[Buffer( MaxFigures )] public Vector4[] HeadAim;                      // per figure: the head's yaw and pitch toward its look, eased
	[Buffer( MaxFigures )] public float[] Calm;                           // per figure: how far it is in its standing pose, 0..1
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
	public int PartBone( int part ) { var t = Texel( 5 + part / 4 ); int k = part % 4; return (int)(k == 0 ? t.x : k == 1 ? t.y : k == 2 ? t.z : t.w); }
	int PartParent( int part ) { var t = Texel( 11 + part / 4 ); int k = part % 4; return (int)(k == 0 ? t.x : k == 1 ? t.y : k == 2 ? t.z : t.w); }
	Vector4 JointA( int j ) => Texel( JOINT0 + j * PER );
	Vector4 JointB( int j ) => Texel( JOINT0 + j * PER + 1 );
	Vector4 JointC( int j ) => Texel( JOINT0 + j * PER + 2 );
	Vector4 JointD( int j ) => Texel( JOINT0 + j * PER + 3 );
	Vector3 RestT( int j ) { var t = Texel( JOINT0 + j * PER + 4 ); return new Vector3( t.x, t.y, t.z ); }
	Vector4 RestR( int j ) => Texel( JOINT0 + j * PER + 5 );

	/// <summary>A ragdoll's part as figure number figure is drawn: the part that has part's bone (PartOwn), where it
	/// is and how it is turned, in the figure's own space (about its anchor).</summary>
	public int PartOwn( int part ) => (int)JointA( PartBone( part ) ).x;
	public Vector4 PartTurn( int figure, int part )
	{
		int j = PartBone( part );
		return RagdollMath.QMul( BoneRot[figure * MaxJoints + j], RagdollMath.QConj( JointC( j ) ) );
	}
	public Vector3 PartAt( int figure, int part )
	{
		int j = PartBone( part );
		var B = JointB( j );
		var bone = BonePos[figure * MaxJoints + j];
		return new Vector3( bone.x, bone.y, bone.z ) - RagdollMath.QRot( PartTurn( figure, part ), new Vector3( B.x, B.y, B.z ) );
	}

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

	// ---- the skin: every frame, the skeleton from the parts (or a pose), written to the instance's joints.
	// A thread of a kernel is slow by itself and there are thousands of them: so what a figure's hundred joints each
	// need by themselves is done a thread a joint (Sample: the clips; Twist and Finish: the bones that follow others,
	// and the instance's joints), and only what goes down the skeleton from parent to child is one thread's (Drive).
	//   Prepare   per figure: what it is doing this frame (DriveFigure's first half) -> Lay0..2
	//   Sample    per joint: the stance's clip, eased from the one before, the act laid over it -> LocalT, LocalR
	//   Drive     per figure: down the skeleton as far as it must go in order: the back, the arms to the hands and
	//             the head to the eyes, which lean, reach and look (a ragdoll's figure: all of it) -> BonePos, BoneRot
	//   Chain     per joint: every other joint, up its own parents to one Drive has placed
	//   Twist     per joint: the twist bones; and every joint but the helpers to the instance
	//   Finish    per joint: the helper bones, to the instance
	[Kernel( Threads = MaxFigures, Local = 64, Stage = KernelStage.Frame )]
	void Prepare( uint id )
	{
		Lay2[id] = new Vector4( 0f, 0f, 0f, 0f );
		foreach ( var figure in Scene.All<RagdollFigure>() )
		{
			if ( (uint)figure.ComponentIndex != id ) continue;
			DriveFigure( id, figure, false );
		}
	}

	[Kernel( Threads = MaxFigures * MaxJoints, Local = 64, Stage = KernelStage.Frame )]
	void Sample( uint id )
	{
		int who = (int)id / MaxJoints, j = (int)id % MaxJoints;
		var l2 = Lay2[who];
		if ( l2.w < 0.5f || j >= JointCount() ) return;
		var A = JointA( j );
		int kind = (int)A.y;
		if ( kind == 1 || kind == 2 ) return;
		var l0 = Lay0[who];
		var l1 = Lay1[who];
		int clip = (int)l0.x, before = (int)l0.y, doing = (int)l0.z, how = (int)l0.w;
		bool layered = (how & 1) != 0, whole = (how & 2) != 0;
		if ( (how & 4) != 0 && kind == 0 ) return;
		float time = l1.x, doingTime = l1.y, settled = l1.z, doingNow = l1.w, legsKept = l2.x, backKept = l2.y;
		int parent = (int)JointB( j ).w, headJoint = (int)Texel( 2 ).z;
		// the stance, eased from the one before, and what is being done once laid over it
		var lt = new Vector3( 0f, 0f, 0f );
		var lr = RagdollMath.QIdentity();
		for ( int layer = 0; layer < 3; layer++ )
		{
			float weight = layer == 0 ? 1f : layer == 1 ? 1f - settled : doingNow;
			if ( layer > 0 && (!layered || weight < 0.002f) ) continue;
			if ( layer == 2 && j != headJoint )
			{
				if ( parent < 0 || (kind == 0 && (int)A.x <= 6) ) weight *= 1f - legsKept;
				else if ( kind == 0 && (int)A.x <= 10 ) weight *= 1f - backKept;
				if ( weight < 0.002f ) continue;
			}
			LocalPose( layer == 0 ? clip : layer == 1 ? before : doing, layer == 2 ? doingTime : time, j, out var ct, out var cr );
			if ( layer == 0 ) { lt = ct; lr = cr; }
			else { if ( !(whole && layer == 2) ) lt += (ct - lt) * weight; lr = RagdollMath.QNlerp( lr, cr, weight ); }
		}
		// fingers closing on what is held: the three joints of each of the four, about their own z (the right hand's
		// finger joints are the left's turned over, so the same turn closes both)
		var l3 = Lay3[who];
		if ( parent >= 0 && (l3.x > 0.02f || l3.y > 0.02f) )
		{
			int handL = (int)l3.z, handR = (int)l3.w;
			int up2 = (int)JointB( parent ).w, up3 = up2 >= 0 ? (int)JointB( up2 ).w : -1;
			bool ofL = parent == handL || up2 == handL || up3 == handL, ofR = parent == handR || up2 == handR || up3 == handR;
			if ( ofL || ofR )
			{
				int knuckle = parent == handL || parent == handR ? j : up2 == handL || up2 == handR ? parent : up2;
				if ( abs( RestT( knuckle ).x ) > 0.09f ) lr = RagdollMath.QMul( lr, RagdollMath.QAxisAngle( new Vector3( 0f, 0f, 1f ), (ofL ? l3.x : l3.y) * 1.15f ) );
			}
		}
		LocalT[id] = new Vector4( lt.x, lt.y, lt.z, 0f );
		LocalR[id] = lr;
	}

	[Kernel( Threads = MaxFigures, Local = 64, Stage = KernelStage.Frame )]
	void Drive( uint id )
	{
		if ( Lay2[id].w < 0.5f ) return;
		foreach ( var figure in Scene.All<RagdollFigure>() )
		{
			if ( (uint)figure.ComponentIndex != id ) continue;
			DriveFigure( id, figure, true );
		}
	}

	/// <summary>A joint Drive has not placed: up its own parents from what Sample left, to the first that Drive has
	/// (or to the root). Every joint its own thread: a hand's fifteen finger joints go up to the hand, not one after
	/// another down from it.</summary>
	[Kernel( Threads = MaxFigures * MaxJoints, Local = 64, Stage = KernelStage.Frame )]
	void Chain( uint id )
	{
		int who = (int)id / MaxJoints, j = (int)id % MaxJoints, b = who * MaxJoints;
		if ( Lay2[who].w < 0.5f || j >= JointCount() || ((int)Lay0[who].w & 8) != 0 ) return;
		int kind = (int)JointA( j ).y;
		var mine = LocalT[b + j];
		if ( kind == 1 || kind == 2 || mine.w > 0.5f ) return;
		var pos = new Vector3( mine.x, mine.y, mine.z );
		var rot = LocalR[b + j];
		int up = (int)JointB( j ).w;
		for ( int n = 0; n < 32 && up >= 0; n++ )
		{
			var theirs = LocalT[b + up];
			// (a parent Drive has placed; or one that follows others, a twist or a helper bone, which is where it was
			// last put: what hangs from those, a pack, a holster, is not sampled and has no place of its own to go up by)
			int theirKind = (int)JointA( up ).y;
			if ( theirs.w > 0.5f || theirKind == 1 || theirKind == 2 )
			{
				var placed = BonePos[b + up];
				pos = new Vector3( placed.x, placed.y, placed.z ) + RagdollMath.QRot( BoneRot[b + up], pos );
				rot = RagdollMath.QMul( BoneRot[b + up], rot );
				break;
			}
			pos = new Vector3( theirs.x, theirs.y, theirs.z ) + RagdollMath.QRot( LocalR[b + up], pos );
			rot = RagdollMath.QMul( LocalR[b + up], rot );
			up = (int)JointB( up ).w;
		}
		BonePos[b + j] = new Vector4( pos.x, pos.y, pos.z, 0f );
		BoneRot[b + j] = rot;
	}

	[Kernel( Threads = MaxFigures * MaxJoints, Local = 64, Stage = KernelStage.Frame )]
	void Twist( uint id )
	{
		int who = (int)id / MaxJoints, j = (int)id % MaxJoints, b = who * MaxJoints;
		var l2 = Lay2[who];
		if ( l2.w < 0.5f || j >= JointCount() ) return;
		var A = JointA( j );
		if ( (int)A.y == 2 ) return;
		if ( (int)A.y == 1 )
		{
			// a twist bone: a fraction of the twist between its parent bone and a source bone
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
		var p = BonePos[b + j];
		SkinGl.rsSetJoint( (uint)l2.z, (uint)j, new Vector3( p.x, p.y, p.z ), BoneRot[b + j] );
	}

	[Kernel( Threads = MaxFigures * MaxJoints, Local = 64, Stage = KernelStage.Frame )]
	void Finish( uint id )
	{
		int who = (int)id / MaxJoints, j = (int)id % MaxJoints, b = who * MaxJoints;
		var l2 = Lay2[who];
		if ( l2.w < 0.5f || j >= JointCount() ) return;
		var A = JointA( j );
		if ( (int)A.y != 2 ) return;
		// a helper bone: half-way between two bones
		int parent = (int)JointB( j ).w, source = (int)A.z;
		var P = BoneRot[b + parent];
		var half = RagdollMath.QNlerp( P, BoneRot[b + source], 0.5f );
		var rot = RagdollMath.QMul( half, JointD( j ) );
		var ppos = BonePos[b + parent];
		var pos = new Vector3( ppos.x, ppos.y, ppos.z ) + RagdollMath.QRot( P, RestT( j ) );
		BonePos[b + j] = new Vector4( pos.x, pos.y, pos.z, 0f );
		BoneRot[b + j] = rot;
		SkinGl.rsSetJoint( (uint)l2.z, (uint)j, pos, rot );
	}

	/// <summary>
	/// Nobody stares. Whether figure id has a glance for the walker just now: by chance, likelier the nearer the walker
	/// is and less likely for somebody busy, a second or two long, and then not again for a good while. Nobody looks up
	/// the moment the walker comes near: each in their own time, most not at all. (Gait's y is when the last glance
	/// began, z when the next may.)
	/// </summary>
	bool Glancing( uint id, float apart, bool busy, bool again )
	{
		var g = Gait[id];
		float whim = fract( (float)id * 0.618f ), holds = 1.1f + 1.3f * whim;
		if ( again ) return g.y > 0.001f && Time.Now - g.y < holds;
		if ( apart > LookNear ) g.z = max( g.z, Time.Now + 0.8f + 5f * whim );
		else if ( Time.Now > g.z )
		{
			uint roll = Random.Hash( id, (uint)(Time.Now * 10f) );
			float chance = (apart < 2.5f ? 0.55f : apart < 5f ? 0.28f : 0.1f) * (busy ? 0.4f : 1f);
			if ( Random.Float( roll, 0f, 1f ) < chance ) g.y = Time.Now;
			g.z = Time.Now + holds + Random.Float( roll + 1u, 7f, 19f );
		}
		Gait[id] = new Vector4( g.x, g.y, g.z, g.w );
		return g.y > 0.001f && Time.Now - g.y < holds;
	}

	/// <summary>A figure's frame. First (again false) what it is doing: everything up to where its joints are sampled,
	/// with whatever that moves on (the stride, a glance, the easing of a stance), left in Lay0..2 for Sample. Then
	/// (again true) the same over again without moving anything on, for what it needs of it, and down the skeleton.</summary>
	void DriveFigure( uint id, RagdollFigure figure, bool again )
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
		// Somebody placed who cannot be seen keeps the pose they have and is moved a few times a second: behind the
		// view, or with a floor or a wall between (nothing of them is reached by a ray: head, hips, feet). Far off they
		// are moved less often than the screen is drawn. What moves them counts the time since it last did (step).
		float step = Time.Delta;
		if ( !again && !live && Blink[id].x > 0f )
		{
			var seen = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
			var ahead = PlanetSpace.DirectionToLocal( seen, Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ) ).Normal;
			var off = anchorPos + new Vector3( 0f, 0.9f, 0f ) - seen;
			float far = length( off );
			bool hidden = far > SeenNear && dot( off / max( far, 0.01f ), ahead ) < SeenCone;
			if ( !hidden && far > SeenNear )
			{
				int blocked = 0;
				for ( int k = 0; k < 3; k++ )
				{
					var to = anchorPos + new Vector3( 0f, k == 0 ? 1.6f : k == 1 ? 0.9f : 0.15f, 0f ) - seen;
					float reach = length( to );
					var hit = Scene.Trace( Isl.ToSbox( PlanetSpace.ToWorld( seen ) ), Isl.DirToSbox( PlanetSpace.DirectionToWorld( seen, to / reach ) ), reach / Isl.Inch );
					if ( hit.Hit && hit.Distance * Isl.Inch < reach - 0.9f ) blocked++;
				}
				hidden = blocked == 3;
			}
			float every = hidden ? UnseenEvery : far > SeenFar ? FarEvery : far > SeenMid ? MidEvery : 0f;
			float since = Time.Now - Blink[id].w;
			if ( since < every ) return;
			step = min( since, 0.25f );
		}
		int clip = live ? (int)ClipState[r].x - 1 : figure.Clip;
		float time = live ? ClipState[r].y : Time.Now * figure.ClipSpeed;
		int b = (int)id * MaxJoints;
		// somebody standing undisturbed: the standing pose, placed by the pelvis part
		var solver = Scene.First<Ragdoll>();
		var brain = Scene.First<RagdollBrain>();
		// Somebody SyntyNav carries or holds is shown by clips alone, whatever the ragdoll under them does: its legs
		// trail and its pelvis tips as it is pulled along, and none of that is to be seen.
		var holder = Scene.First<SyntyNav>();
		bool carried = live && r < SyntyNav.Cast && holder.IsValid() && holder.Carried[r] != 0 && SkinGl.rsActFirst() != SkinGl.SG_NONE && figure.Body >= 0;
		bool calm = live && StandClips > 0 && brain.IsValid() && (int)brain.HealthState[r].z == RagdollBrain.HpStanding
			&& (carried || (RagdollMath.QRot( RagdollPose.PartRotation( r, 0 ), new Vector3( 0f, 1f, 0f ) ).y > 0.96f
				&& RagdollPose.PartPosition( r, 12 ).y - RagdollPose.PartPosition( r, 0 ).y > StandTall
				&& length( solver.PartVelocity[r * RagdollPose.Parts].xyz ) < 0.35f && length( solver.PartVelocity[r * RagdollPose.Parts + 12].xyz ) < 0.6f));
		float ease = again ? Calm[id] : clamp( Calm[id] + (calm ? 1f : -1f) * step * 5f, 0f, 1f );
		Calm[id] = ease;
		bool posed = live && ease > 0f;
		uint actFirst = SkinGl.rsActFirst();
		bool acts = actFirst != SkinGl.SG_NONE && figure.Body >= 0;
		int before = -1, doing = -1;
		bool striding = false, whole = false;
		float strides = 1f;
		int keeps = 6;
		float raised = 0f;
		float settled = 1f, doingTime = 0f, doingNow = 0f;
		// Where a hand is wanted (model space: the palm; w how much), which way its fingers go (w how far they close)
		// and which way its palm faces: the arm is bent to bring the wrist where that puts it (two bones: the elbow
		// goes down and a little out and back), the hand is turned, the fingers close, whatever the clips have them doing.
		var reachL = new Vector4( 0f, 0f, 0f, 0f );
		var reachR = new Vector4( 0f, 0f, 0f, 0f );
		var aimL = new Vector4( 0f, 0f, 1f, 0f );
		var aimR = new Vector4( 0f, 0f, 1f, 0f );
		var palmL = new Vector3( 0f, 1f, 0f );
		var palmR = new Vector3( 0f, 1f, 0f );
		// How far somebody seated leans to what a hand is to reach (radians: the back forward from the hips)
		float lean = 0f;
		// The body in groups: how much of the legs (with the hips) and of the back stay the stance's while something is
		// done over it. Standing still, what is done is the whole body's; walking, running or down, the legs keep going
		// and the back is shared; seated, legs and back are the seat's. Eased from one stance to the next.
		float legsKept = -1f, backKept = 0f;
		// Whom this one looks at. Nobody stares at the walker: they have somebody's eyes when there is a reason (it is the
		// walker they speak to, they are afraid, a weapon is out, the walker stands in their face) and else for a glance
		// by chance, now and then. Without one, the one speaking looks at whom they speak to, the others at the one
		// speaking, and with nobody speaking the eyes go where they face (aside).
		var walkerChart = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var lookChart = walkerChart;
		bool aside = false;
		var voices = Scene.First<SyntyVoices>();
		if ( live && voices.IsValid() )
		{
			var mine = solver.PartPosition[r * RagdollPose.Parts + 12].xyz;
			float apart = length( walkerChart - mine );
			int to = voices.Speaker == r ? (voices.Toward == -1 ? voices.Before : voices.Toward) : voices.Speaker;
			var drawn = Scene.First<SyntyGun>();
			bool reason = (voices.Speaker == r && voices.Toward == -2) || voices.Frightened[r] != 0 || apart < FaceNear || (drawn.IsValid() && drawn.Weapon >= 0 && apart < 9f);
			bool spoken = to >= 0 && to != r && to < solver.Count && solver.Alive[to] != 0;
			if ( !reason && !Glancing( id, apart, spoken, again ) )
			{
				if ( spoken ) lookChart = solver.PartPosition[to * RagdollPose.Parts + 12].xyz;
				else aside = true;
			}
		}
		var placeRot = RagdollMath.QIdentity();
		var placePos = new Vector3( 0f, 0f, 0f );
		var cameraModel = new Vector3( 0f, 0f, 0f );
		int headJoint = (int)Texel( 2 ).z, chestJoint = PartBone( 9 );
		bool placed = !live && r < 0 && acts;
		// (somebody placed, the second time: what the first time left, and none of the working out)
		bool kept = again && !live;
		if ( kept )
		{
			reachL = Keep0[id]; reachR = Keep1[id]; aimL = Keep2[id]; aimR = Keep3[id];
			var k4 = Keep4[id];
			var k5 = Keep5[id];
			var k6 = Keep6[id];
			var k7 = Keep7[id];
			palmL = new Vector3( k4.x, k4.y, k4.z ); lean = k4.w;
			palmR = new Vector3( k5.x, k5.y, k5.z ); raised = k5.w;
			cameraModel = new Vector3( k6.x, k6.y, k6.z );
			lookChart = new Vector3( k7.x, k7.y, k7.z );
		}
		else
		{
		if ( posed )
		{
			int pelvis = PartBone( 0 );
			LocalPose( -1, 0f, pelvis, out var restPos, out var restRot );
			int up = (int)JointB( pelvis ).w;
			for ( int n = 0; n < 8 && up >= 0; n++ )
			{
				LocalPose( -1, 0f, up, out var ut, out var ur );
				restPos = ut + RagdollMath.QRot( ur, restPos );
				restRot = RagdollMath.QMul( ur, restRot );
				up = (int)JointB( up ).w;
			}
			var Bp = JointB( pelvis );
			var partRot = RagdollMath.QMul( anchorInv, RagdollPose.PartRotation( r, 0 ) );
			// somebody SyntyNav carries is turned the way they go, whatever the ragdoll under them faces
			var nav = Scene.First<SyntyNav>();
			if ( nav.IsValid() && r < 128 && nav.Facing[r].y > 0.5f )
				partRot = RagdollMath.QMul( anchorInv, RagdollMath.QMul( RagdollMath.QAxisAngle( new Vector3( 0f, 1f, 0f ), nav.Facing[r].x ), Texel( JOINT0 + joints * PER + 1 ) ) );
			var partPos = RagdollMath.QRot( anchorInv, RagdollPose.PartPosition( r, 0 ) - anchorPos ) + RagdollMath.QRot( partRot, new Vector3( Bp.x, Bp.y, Bp.z ) );
			placeRot = RagdollMath.QMul( RagdollMath.QMul( partRot, JointC( pelvis ) ), RagdollMath.QConj( restRot ) );
			placePos = partPos - RagdollMath.QRot( placeRot, restPos );
			if ( aside ) lookChart = anchorPos + RagdollMath.QRot( figure.AnchorRot, placePos + RagdollMath.QRot( placeRot, new Vector3( 0f, 1.5f, 6f ) ) );
			var eye = RagdollMath.QRot( anchorInv, lookChart - anchorPos );
			cameraModel = RagdollMath.QRot( RagdollMath.QConj( placeRot ), eye - placePos );
			clip = r % StandClips;
			time = Time.Now;
			if ( acts )
			{
				int take = voices.IsValid() && voices.Bodies > 0 ? (voices.FeminineBodies >> (figure.Body % voices.Bodies)) & 1 : 0;
				int stance = voices.IsValid() && r < 128 ? voices.Stance[r] : 0;
				var stood = Stood[id];
				if ( stood.w < 0.5f ) stood = new Vector4( (float)stance, (float)stance, -10f, 1f );
				if ( (int)stood.x != stance ) stood = new Vector4( (float)stance, stood.x, Time.Now, 1f );
				Stood[id] = stood;
				striding = stance == SyntyActs.Run || stance == SyntyActs.Walk;
				clip = (int)actFirst + 2 * stance + take;
				before = (int)actFirst + 2 * (int)stood.y + take;
				settled = smoothstep( 0f, 0.7f, Time.Now - stood.z );
				var carrier = Scene.First<SyntyNav>();
				time = (Time.Now + (float)r * 1.7f) * (stance == SyntyActs.Run && carrier.IsValid() ? carrier.Speed / SyntyActs.RunSpeed : 1f);
				int gesture = voices.IsValid() && r < 128 ? voices.Gesture[r] : -1;
				if ( gesture >= 0 )
				{
					doing = (int)actFirst + 2 * gesture + take;
					doingTime = Time.Now - voices.GestureTime[r];
					float lasts = SkinGl.sgClipDuration( (uint)doing );
					doingNow = doingTime >= 0f && doingTime < lasts ? smoothstep( 0f, 0.3f, doingTime ) * (1f - smoothstep( lasts - 0.45f, lasts, doingTime )) : 0f;
				}
			}
		}
		if ( placed )
		{
			// the host who speaks for this figure says what it stands in and does; else its own stance, or its seat
			var host = Scene.First<SyntyHost>();
			bool hosted = host.IsValid() && host.Person == figure.Person && figure.Person >= 0;
			int take = figure.Woman ? 1 : 0;
			int stance = hosted && host.Stance >= 0 ? host.Stance : figure.Seated && SkinGl.rsSeat() != SkinGl.SG_NONE ? -1 : figure.Stance;
			// somebody who walks about (SyntyStroll) stands, walks, runs or is down as their legs have it, at their pace
			float pace = 1f;
			foreach ( var legs in Scene.All<SyntyStroll>() )
				if ( figure.Person >= 0 && legs.Person == figure.Person && legs.Begun != 0 ) { stance = legs.Stance; pace = legs.Pace; }
			var stood = Stood[id];
			if ( stood.w < 0.5f ) stood = new Vector4( (float)stance, (float)stance, -10f, 1f );
			if ( (int)stood.x != stance ) stood = new Vector4( (float)stance, stood.x, Time.Now, 1f );
			Stood[id] = stood;
			clip = stance < 0 ? (int)SkinGl.rsSeat() : (int)actFirst + 2 * stance + take;
			before = (int)stood.y < 0 ? (int)SkinGl.rsSeat() : (int)actFirst + 2 * (int)stood.y + take;
			settled = smoothstep( 0f, 0.6f, Time.Now - stood.z );
			striding = stance < 0;
			strides = stance == SyntyActs.Walk || stance == SyntyActs.Run ? pace : 1f;
			{
				int was = (int)stood.y;
				bool goes = stance == SyntyActs.Walk || stance == SyntyActs.Run || stance == SyntyActs.Crouch, went = was == SyntyActs.Walk || was == SyntyActs.Run || was == SyntyActs.Crouch;
				legsKept = mix( was < 0 || went ? 1f : 0f, stance < 0 || goes ? 1f : 0f, settled );
				backKept = mix( was < 0 ? 1f : went ? 0.5f : 0f, stance < 0 ? 1f : goes ? 0.5f : 0f, settled );
			}
			keeps = 10;
			// a clip made on a seat is the whole body's: every bone turns as it has it, the hips stay on this seat
			whole = hosted && host.GestureWhole != 0 && stance < 0;
			if ( whole ) { keeps = -1; legsKept = 0f; backKept = 0f; }
			// the stride is counted on, never multiplied out: a change of pace does not throw the legs to another moment
			var gait = Gait[id];
			float strode = again ? gait.x : (gait.w < 0.5f ? Time.Now : gait.x) + step * strides;
			Gait[id] = new Vector4( strode, gait.y, gait.z, 1f );
			time = strode + (float)id * 1.3f;
			if ( hosted && host.Gesture >= 0 )
			{
				doing = (int)actFirst + 2 * host.Gesture + take;
				doingTime = Time.Now - host.GestureTime;
				float lasts = SkinGl.sgClipDuration( (uint)doing );
				doingNow = doingTime >= 0f && doingTime < lasts ? smoothstep( 0f, 0.3f, doingTime ) * (1f - smoothstep( lasts - 0.45f, lasts, doingTime )) : 0f;
			}
			foreach ( var guard in Scene.All<SyntyGuard>() )
			{
				if ( figure.Person < 0 || guard.Person != figure.Person || guard.Gesture < 0 ) continue;
				doing = (int)actFirst + 2 * guard.Gesture + take;
				doingTime = Time.Now - guard.GestureTime;
				float lasts = SkinGl.sgClipDuration( (uint)doing );
				doingNow = doingTime >= 0f && doingTime < lasts ? smoothstep( 0f, 0.3f, doingTime ) * (1f - smoothstep( lasts - 0.45f, lasts, doingTime )) : 0f;
			}
			foreach ( var player in Scene.All<SyntyGambler>() )
			{
				if ( figure.Person < 0 || player.Person != figure.Person || player.Gesture < 0 ) continue;
				doing = (int)actFirst + 2 * player.Gesture + take;
				doingTime = Time.Now - player.GestureTime;
				float lasts = SkinGl.sgClipDuration( (uint)doing );
				doingNow = doingTime >= 0f && doingTime < lasts ? smoothstep( 0f, 0.3f, doingTime ) * (1f - smoothstep( lasts - 0.45f, lasts, doingTime )) : 0f;
			}
			var talk = Scene.First<SyntyChat>();
			if ( talk.IsValid() && talk.Busy != 0 && figure.Person >= 0 && host.IsValid() )
			{
				if ( figure.Person == talk.Guest ) lookChart = host.Spot;
				else if ( hosted ) lookChart = talk.GuestHead;
			}
			foreach ( var visit in Scene.All<SyntyVisit>() )
			{
				if ( visit.Talking == 0 || figure.Person < 0 ) continue;
				if ( figure.Person == visit.Guest ) lookChart = visit.ElderHead;
				else if ( figure.Person == visit.Elder ) lookChart = visit.GuestHead;
			}
			bool minded = false;
			// at a table that plays itself: what one does with a card, and eyes for whoever speaks, or for the felt
			foreach ( var game in Scene.All<SyntyBlackjack>() )
			{
				int seat = figure.Person == game.Dealer ? 0 : figure.Person == game.Risky ? 1 : figure.Person == game.Cautious ? 2 : -1;
				if ( figure.Person < 0 || seat < 0 ) continue;
				minded = true;
				lookChart = game.Speaker >= 0 && game.Speaker != seat ? (game.Speaker == 0 ? game.HeadDealer : game.Speaker == 1 ? game.HeadRisky : game.HeadCautious) : game.Felt;
				// (a guest the table waits on has the dealer's eyes)
				if ( seat == 0 && game.Waits != 0 ) lookChart = walkerChart;
				// what they do with a hand at the table (a tap for a card, a flat hand to stay, the dealer's dealing)
				if ( game.Reach[seat].w > 0.01f ) { reachR = game.Reach[seat]; aimR = game.Aim[seat]; palmR = game.Palm[seat]; }
				if ( game.Gesture[seat] < 0 ) continue;
				doing = (int)actFirst + 2 * game.Gesture[seat] + take;
				doingTime = Time.Now - game.GestureTime[seat];
				float lasts = SkinGl.sgClipDuration( (uint)doing );
				doingNow = doingTime >= 0f && doingTime < lasts ? smoothstep( 0f, 0.3f, doingTime ) * (1f - smoothstep( lasts - 0.45f, lasts, doingTime )) : 0f;
			}
			// somebody who roams: the hands and eyes of what they are at, and a gesture
			foreach ( var roamer in Scene.All<SyntyRoamer>() )
			{
				if ( figure.Person < 0 || roamer.Person != figure.Person ) continue;
				if ( roamer.Look.w > 0.5f ) { minded = true; lookChart = new Vector3( roamer.Look.x, roamer.Look.y, roamer.Look.z ); }
				if ( roamer.ReachL.w > 0.01f ) { reachL = roamer.ReachL; aimL = roamer.AimL; palmL = roamer.PalmL; }
				if ( roamer.ReachR.w > 0.01f ) { reachR = roamer.ReachR; aimR = roamer.AimR; palmR = roamer.PalmR; }
				if ( roamer.Gesture < 0 ) continue;
				doing = (int)actFirst + 2 * roamer.Gesture + take;
				doingTime = Time.Now - roamer.GestureTime;
				float lasts = SkinGl.sgClipDuration( (uint)doing );
				doingNow = doingTime >= 0f && doingTime < lasts ? smoothstep( 0f, 0.3f, doingTime ) * (1f - smoothstep( lasts - 0.45f, lasts, doingTime )) : 0f;
			}
			// at a poker table: eyes for whoever speaks, for their own cards as they look at them, else for the table;
			// what they do with their chips and cards; a gesture
			foreach ( var poker in Scene.All<SyntyPoker>() )
			{
				int chair = poker.ChairOf( figure.Person );
				if ( chair < 0 ) continue;
				minded = true;
				var eyes = poker.Look[chair];
				if ( eyes.w > 0.5f ) lookChart = new Vector3( eyes.x, eyes.y, eyes.z );
				if ( poker.Reach[chair].w > 0.01f ) { reachR = poker.Reach[chair]; aimR = poker.Aim[chair]; palmR = poker.Palm[chair]; }
				if ( poker.Gesture[chair] < 0 ) continue;
				doing = (int)actFirst + 2 * poker.Gesture[chair] + take;
				doingTime = Time.Now - poker.GestureTime[chair];
				float lasts = SkinGl.sgClipDuration( (uint)doing );
				doingNow = doingTime >= 0f && doingTime < lasts ? smoothstep( 0f, 0.3f, doingTime ) * (1f - smoothstep( lasts - 0.45f, lasts, doingTime )) : 0f;
			}
			// a kitchen's crew: what the shift has their hands do, and eyes for whoever has the room's ear
			foreach ( var kitchen in Scene.All<SyntyKitchen>() )
			{
				int place = kitchen.Seat( figure.Person );
				if ( place < 0 ) continue;
				// a guest at a table has eyes for whoever near them speaks, else for their plate; a server for the guest who speaks
				var sees = kitchen.Look[place];
				if ( sees.w > 0.5f ) { lookChart = new Vector3( sees.x, sees.y, sees.z ); minded = true; }
				else if ( place >= SyntyKitchen.Crew ) minded = false;
				else if ( kitchen.Talker >= 0 && kitchen.Talker != place && length( kitchen.Heads[kitchen.Talker] - anchorPos ) < 9f ) { lookChart = kitchen.Heads[kitchen.Talker]; minded = true; }
					else if ( kitchen.Doing[place] != 0 )
					{
						float facing = radians( kitchen.Yaws[place] );
						lookChart = kitchen.Feet[place] + new Vector3( sin( facing ) * 0.5f, 0.95f, cos( facing ) * 0.5f );
						minded = true;
					}
				if ( kitchen.Gesture[place] >= 0 )
				{
					doing = (int)actFirst + 2 * kitchen.Gesture[place] + take;
					doingTime = Time.Now - kitchen.GestureTime[place];
					float lasts = SkinGl.sgClipDuration( (uint)doing );
					doingNow = doingTime >= 0f && doingTime < lasts ? smoothstep( 0f, 0.3f, doingTime ) * (1f - smoothstep( lasts - 0.45f, lasts, doingTime )) : 0f;
				}
				// where their hands are wanted (a plate carried, a knife, a thing reached for): the arms go there
				reachL = kitchen.ReachL[place];
				reachR = kitchen.ReachR[place];
				aimL = kitchen.AimL[place];
				aimR = kitchen.AimR[place];
				palmL = kitchen.PalmL[place];
				palmR = kitchen.PalmR[place];
			}
			// somebody at a door has a hand out to it (SyntyStroll: where, and how the hand is turned)
			foreach ( var legs in Scene.All<SyntyStroll>() )
			{
				if ( figure.Person < 0 || legs.Person != figure.Person || legs.Push.w < 0.02f ) continue;
				reachR = legs.Push;
				aimR = legs.PushAim;
				palmR = legs.PushPalm;
			}
			// counting money: a hand to the wad wherever the work has it, the eyes on what that hand is at
			foreach ( var work in Scene.All<SyntyCounter>() )
			{
				if ( figure.Person < 0 || work.Person != figure.Person ) continue;
				minded = true;
				lookChart = work.Phase == 5 || work.Phase == 0 ? work.Sorted : work.Phase == 1 ? work.Supply : work.Hopper;
				if ( work.ReachL.w > 0.01f ) { reachL = work.ReachL; aimL = work.AimL; palmL = work.PalmL; }
				if ( work.ReachR.w > 0.01f ) { reachR = work.ReachR; aimR = work.AimR; palmR = work.PalmR; }
			}
			// Somebody seated leans to what a hand is to reach: an arm is half a metre from the shoulder to the palm, and
			// what the hand is wanted further off than that, the back makes up, bent forward from the hips.
			if ( figure.Seated )
			{
				float shortL = reachL.w * max( length( new Vector3( reachL.x - 0.18f, reachL.y - 0.92f, reachL.z ) ) - 0.5f, 0f );
				float shortR = reachR.w * max( length( new Vector3( reachR.x + 0.18f, reachR.y - 0.92f, reachR.z ) ) - 0.5f, 0f );
				lean = min( max( shortL, shortR ) * 1.9f, 0.62f );
			}
			foreach ( var pair in Scene.All<SyntyCouple>() )
			{
				if ( figure.Person < 0 || (figure.Person != pair.A && figure.Person != pair.B) ) continue;
				if ( pair.Annoyed != 0 ) minded = true;
				else if ( pair.Talking != 0 ) lookChart = figure.Person == pair.A ? pair.HeadB : pair.HeadA;
			}
			// Nobody stares. The walker has somebody's eyes for a reason (they are speaking with or to the walker, a trade,
			// their counter or the line they keep come up to, the walker in their face, a weapon out) and else for a glance
			// by chance, now and then. Somebody busy with something else looks up from it for a weapon or for that
			// glance; somebody with nothing to look at looks the way they face.
			{
				float apart = length( new Vector3( walkerChart.x - anchorPos.x, 0f, walkerChart.z - anchorPos.z ) );
				bool busy = minded || length( lookChart - walkerChart ) > 0.01f;
				bool reason = apart < FaceNear;
				if ( hosted && (host.Speaking >= 0 || host.Feared != 0 || apart < 3.2f) ) reason = true;
				var trade = Scene.First<SyntyInventory>();
				if ( hosted && trade.IsValid() && trade.Trading ) reason = true;
				foreach ( var guard in Scene.All<SyntyGuard>() )
					if ( figure.Person >= 0 && guard.Person == figure.Person && (guard.Speaking >= 0 || guard.Cross != 0 || guard.State != 0 || apart < 5f) ) reason = true;
				var weapon = Scene.First<SyntyGun>();
				bool armed = weapon.IsValid() && weapon.Weapon >= 0 && apart < 9f;
				bool glance = Glancing( id, apart, busy, again );
				if ( busy ) { if ( armed || glance ) lookChart = walkerChart; }
				else if ( !reason && !armed && !glance ) lookChart = anchorPos + RagdollMath.QRot( figure.AnchorRot, new Vector3( 0f, 1.3f, 6f ) );
			}
			cameraModel = RagdollMath.QRot( anchorInv, lookChart - anchorPos );
			// hands in the air, eased: the arms are turned up over whatever the clips have them doing
			var aim = HeadAim[id];
			float up = hosted && host.HandsUp != 0 ? 1f : 0f;
			raised = again ? aim.w : aim.w + (up - aim.w) * min( step * 4f, 1f );
			HeadAim[id] = new Vector4( aim.x, aim.y, aim.z, raised );
		}
		if ( legsKept < 0f ) { legsKept = striding ? 1f : 0f; backKept = striding && keeps >= 10 ? 1f : 0f; }
		}
		int armL = PartBone( 14 ), foreL = PartBone( 15 ), handL = PartBone( 16 ), armR = PartBone( 18 ), foreR = PartBone( 19 ), handR = PartBone( 20 ), lowBack = PartBone( 7 ), midBack = PartBone( 8 );
		// how each hand is to be turned (its own x the fingers' way, y the palm's), and where that puts its wrist
		var heldL = RagdollMath.QIdentity();
		var heldR = RagdollMath.QIdentity();
		var wristL = new Vector3( reachL.x, reachL.y, reachL.z );
		var wristR = new Vector3( reachR.x, reachR.y, reachR.z );
		if ( reachL.w > 0.01f && length( new Vector3( aimL.x, aimL.y, aimL.z ) ) > 0.1f )
		{
			var fingers = normalize( new Vector3( aimL.x, aimL.y, aimL.z ) );
			var faces = palmL - fingers * dot( palmL, fingers );
			faces = length( faces ) > 0.01f ? normalize( faces ) : normalize( cross( fingers, new Vector3( 1f, 0f, 0f ) ) );
			heldL = RagdollMath.QFromBasis( fingers, faces, cross( fingers, faces ) );
			wristL -= RagdollMath.QRot( heldL, new Vector3( 0.075f, 0.026f, 0f ) );
		}
		if ( reachR.w > 0.01f && length( new Vector3( aimR.x, aimR.y, aimR.z ) ) > 0.1f )
		{
			var fingers = normalize( new Vector3( aimR.x, aimR.y, aimR.z ) );
			var faces = palmR - fingers * dot( palmR, fingers );
			faces = length( faces ) > 0.01f ? normalize( faces ) : normalize( cross( fingers, new Vector3( 1f, 0f, 0f ) ) );
			heldR = RagdollMath.QFromBasis( -fingers, faces, -cross( fingers, faces ) );
			wristR -= RagdollMath.QRot( heldR, new Vector3( -0.075f, 0.026f, 0f ) );
		}
		if ( !again )
		{
			Lay0[id] = new Vector4( (float)clip, (float)before, (float)doing, ((posed || placed) && acts ? 1f : 0f) + (whole ? 2f : 0f) + (live && !posed ? 4f : 0f) + (live ? 8f : 0f) );
			Lay3[id] = new Vector4( aimL.w * reachL.w, aimR.w * reachR.w, (float)handL, (float)handR );
			Keep0[id] = reachL; Keep1[id] = reachR; Keep2[id] = aimL; Keep3[id] = aimR;
			Keep4[id] = new Vector4( palmL.x, palmL.y, palmL.z, lean );
			Keep5[id] = new Vector4( palmR.x, palmR.y, palmR.z, raised );
			Keep6[id] = new Vector4( cameraModel.x, cameraModel.y, cameraModel.z, 0f );
			Keep7[id] = new Vector4( lookChart.x, lookChart.y, lookChart.z, 0f );
			Lay1[id] = new Vector4( time, doingTime, settled, doingNow );
			Lay2[id] = new Vector4( legsKept, backKept, (float)slot, 1f );
			return;
		}
		// Which joints are done here, one after another: those something is done to (the back leans, the arms reach,
		// the head turns, the eyes look) and every joint above them. The rest are Chain's. A ragdoll's: all.
		uint wanted0 = 0u, wanted1 = 0u, wanted2 = 0u;
		{
			var eyes = Texel( 1 );
			var lids = Texel( 2 );
			for ( int k = 0; k < 9; k++ )
			{
				int up = k == 0 ? headJoint : k == 1 ? handL : k == 2 ? handR : k == 3 ? (int)eyes.x : k == 4 ? (int)eyes.y : k == 5 ? (int)eyes.z : k == 6 ? (int)eyes.w : k == 7 ? (int)lids.x : (int)lids.y;
				for ( int n = 0; n < 32 && up >= 0; n++ )
				{
					if ( up < 32 ) wanted0 |= 1u << up; else if ( up < 64 ) wanted1 |= 1u << (up - 32); else wanted2 |= 1u << (up - 64);
					up = (int)JointB( up ).w;
				}
			}
		}
		// 1. rigid bones from their parts (or the chain), free bones from the chain
		for ( int j = 0; j < joints; j++ )
		{
			if ( !live && ((j < 32 ? wanted0 : j < 64 ? wanted1 : wanted2) & (1u << (j & 31))) == 0u ) continue;
			var A = JointA( j );
			int kind = (int)A.y;
			if ( kind == 1 || kind == 2 ) continue;
			int parent = (int)JointB( j ).w;
			Vector3 pos;
			Vector4 rot;
			if ( kind == 0 && live && !posed )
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
				// (the stance eased from the one before, with what is being done laid over it: Sample's)
				var sampled = LocalT[b + j];
				var lt = new Vector3( sampled.x, sampled.y, sampled.z );
				var lr = LocalR[b + j];
				if ( parent < 0 ) { pos = lt; rot = lr; }
				else
				{
					var prot = BoneRot[b + parent];
					var ppos = BonePos[b + parent];
					pos = new Vector3( ppos.x, ppos.y, ppos.z ) + RagdollMath.QRot( prot, lt );
					rot = RagdollMath.QMul( prot, lr );
				}
				if ( posed && !acts && j == chestJoint ) rot = RagdollMath.QMul( rot, RagdollMath.QAxisAngle( new Vector3( 1f, 0f, 0f ), sin( Time.Now * 1.5f + (float)r * 1.3f ) * 0.014f ) );
				// leaning: the low back takes most of it, the middle of the back the rest (the character faces +Z)
				if ( lean > 0.002f && (j == lowBack || j == midBack) ) rot = RagdollMath.QMul( RagdollMath.QAxisAngle( new Vector3( 1f, 0f, 0f ), lean * (j == lowBack ? 0.6f : 0.4f) ), rot );
				if ( raised > 0.01f && (j == armL || j == armR || j == foreL || j == foreR) )
				{
					// the bone's own way is toward its child at rest; the character faces +Z, its left is +X
					bool upper = j == armL || j == armR;
					float sideways = j == armL || j == foreL ? 1f : -1f;
					var along = normalize( RestT( j == armL ? foreL : j == armR ? foreR : j == foreL ? handL : handR ) );
					var want = upper ? normalize( new Vector3( sideways * 0.78f, 0.42f, 0.34f ) ) : normalize( new Vector3( sideways * 0.12f, 0.96f, 0.22f ) );
					var turn = RagdollMath.QBetween( RagdollMath.QRot( rot, along ), want );
					rot = RagdollMath.QMul( RagdollMath.QNlerp( RagdollMath.QIdentity(), turn, raised ), rot );
				}
				if ( (reachL.w > 0.01f && (j == armL || j == foreL)) || (reachR.w > 0.01f && (j == armR || j == foreR)) )
				{
					bool leftArm = j == armL || j == foreL, upperArm = j == armL || j == armR;
					var goal = leftArm ? reachL : reachR;
					var along = normalize( RestT( j == armL ? foreL : j == armR ? foreR : j == foreL ? handL : handR ) );
					var want = (leftArm ? wristL : wristR) - pos;
					if ( upperArm )
					{
						float upper = length( RestT( leftArm ? foreL : foreR ) ), fore = length( RestT( leftArm ? handL : handR ) );
						float far = clamp( length( want ), abs( upper - fore ) + 0.02f, upper + fore - 0.004f );
						var dir = want / max( length( want ), 0.001f );
						float foot = (upper * upper + far * far - fore * fore) / (2f * far);
						// the elbow: out from the body first, then down and back (a hand brought in before the chest must not
						// take its elbow through the ribs)
						var pole = new Vector3( leftArm ? 1.2f : -1.2f, -0.6f, -0.5f );
						pole -= dir * dot( pole, dir );
						want = dir * foot + pole / max( length( pole ), 0.001f ) * sqrt( max( upper * upper - foot * foot, 0f ) );
					}
					var bend = RagdollMath.QBetween( RagdollMath.QRot( rot, along ), want / max( length( want ), 0.001f ) );
					rot = RagdollMath.QMul( RagdollMath.QNlerp( RagdollMath.QIdentity(), bend, goal.w ), rot );
				}
				// the hand is turned the way it is wanted as far as a wrist turns from the forearm (WristTurn), not further
				if ( (j == handL && reachL.w > 0.01f) || (j == handR && reachR.w > 0.01f) )
				{
					var wanted = j == handL ? heldL : heldR;
					float much = j == handL ? reachL.w : reachR.w;
					float same = dot( rot, wanted );
					if ( same < 0f ) { wanted = wanted * -1f; same = -same; }
					float turn = 2f * acos( min( same, 1f ) );
					rot = RagdollMath.QNlerp( rot, wanted, much * (turn > WristTurn ? WristTurn / turn : 1f) );
				}
				if ( (posed || placed) && j == headJoint )
				{
					var to = cameraModel - pos;
					float far = max( length( to ), 0.01f );
					var d = to / far;
					float near = (1f - smoothstep( LookNear, LookNear + 3f, far )) * smoothstep( -0.5f, 0.1f, d.z );
					float yaw = clamp( atan( d.x, d.z ), -1.1f, 1.1f ) * 0.75f * near;
					float pitch = clamp( asin( clamp( d.y, -1f, 1f ) ), -0.45f, 0.45f ) * 0.6f * near;
					// the head comes round to it, it does not jump
					var aim = HeadAim[id];
					float since = clamp( Time.Now - aim.z, 0f, 0.1f );   // by the clock: frames come faster than ticks
					float ease2 = 1f - exp( -since * HeadTurnRate );
					yaw = aim.x + (yaw - aim.x) * ease2;
					pitch = aim.y + (pitch - aim.y) * ease2;
					HeadAim[id] = new Vector4( yaw, pitch, Time.Now, HeadAim[id].w );
					rot = RagdollMath.QMul( RagdollMath.QMul( RagdollMath.QAxisAngle( new Vector3( 0f, 1f, 0f ), yaw ), RagdollMath.QAxisAngle( new Vector3( 1f, 0f, 0f ), -pitch ) ), rot );
				}
			}
			BonePos[b + j] = new Vector4( pos.x, pos.y, pos.z, 0f );
			BoneRot[b + j] = rot;
			LocalT[b + j] = new Vector4( 0f, 0f, 0f, 1f );
		}
		if ( posed )
		{
			for ( int j = 0; j < joints; j++ )
			{
				var A = JointA( j );
				int kind = (int)A.y;
				if ( kind == 1 || kind == 2 ) continue;
				var bp = BonePos[b + j];
				var pos = placePos + RagdollMath.QRot( placeRot, new Vector3( bp.x, bp.y, bp.z ) );
				var rot = RagdollMath.QMul( placeRot, BoneRot[b + j] );
				if ( kind == 0 && ease < 1f )
				{
					int part = (int)A.x;
					var B = JointB( j );
					var pq = RagdollMath.QMul( anchorInv, RagdollPose.PartRotation( r, part ) );
					var pp = RagdollMath.QRot( anchorInv, RagdollPose.PartPosition( r, part ) - anchorPos ) + RagdollMath.QRot( pq, new Vector3( B.x, B.y, B.z ) );
					pos = pp + (pos - pp) * ease;
					rot = RagdollMath.QNlerp( RagdollMath.QMul( pq, JointC( j ) ), rot, ease );
				}
				BonePos[b + j] = new Vector4( pos.x, pos.y, pos.z, 0f );
				BoneRot[b + j] = rot;
			}
			// the parts where they are shown: a part's own bone carries it, a part without one keeps its place by the
			// part that has the bone
			int partCount = PartCount();
			var anchorRot = figure.AnchorRot;
			for ( int q = 0; q < partCount && q < RagdollPose.Parts; q++ )
			{
				int j = PartBone( q );
				int own = (int)JointA( j ).x;
				var B = JointB( j );
				var rot = RagdollMath.QMul( BoneRot[b + j], RagdollMath.QConj( JointC( j ) ) );
				var bp = BonePos[b + j];
				var pos = new Vector3( bp.x, bp.y, bp.z ) - RagdollMath.QRot( rot, new Vector3( B.x, B.y, B.z ) );
				if ( own != q )
				{
					var ownRot = RagdollPose.PartRotation( r, own );
					var away = RagdollMath.QRot( RagdollMath.QConj( ownRot ), RagdollPose.PartPosition( r, q ) - RagdollPose.PartPosition( r, own ) );
					pos += RagdollMath.QRot( rot, away );
					rot = RagdollMath.QMul( rot, RagdollMath.QMul( RagdollMath.QConj( ownRot ), RagdollPose.PartRotation( r, q ) ) );
				}
				var chart = anchorPos + RagdollMath.QRot( anchorRot, pos );
				ShownPosition[r * RagdollPose.Parts + q] = new Vector4( chart.x, chart.y, chart.z, 0f );
				ShownRotation[r * RagdollPose.Parts + q] = RagdollMath.QMul( anchorRot, rot );
			}
			// while the figure eases onto its parts, what hangs from a part's bone (the eyes, the jaw, the fingers) hangs
			// from where that bone is now
			if ( ease < 1f )
			{
				for ( int j = 0; j < joints; j++ )
				{
					int parent = (int)JointB( j ).w;
					if ( (int)JointA( j ).y != 3 || parent < 0 ) continue;
					LocalPose( clip, time, j, out var lt, out var lr );
					var pp = BonePos[b + parent];
					var pos = new Vector3( pp.x, pp.y, pp.z ) + RagdollMath.QRot( BoneRot[b + parent], lt );
					BonePos[b + j] = new Vector4( pos.x, pos.y, pos.z, 0f );
					BoneRot[b + j] = RagdollMath.QMul( BoneRot[b + parent], lr );
				}
			}
		}
		if ( live && r < MaxRagdolls ) ShownOn[r] = posed && ease > 0.5f ? 1 : 0;
		// 4. the face: the eyes look at the gaze point or the camera, the lids blink
		var face = Texel( 1 );
		var face2 = Texel( 2 );
		int eyeL = (int)face.x, eyeR = (int)face.y, lidUL = (int)face.z, lidUR = (int)face.w, lidLL = (int)face2.x, lidLR = (int)face2.y;
		var eyeAxis = Texel( 3 );
		var lidAxis = Texel( 4 );
		var gaze = live ? Gaze[r] : new Vector4( 0f, 0f, 0f, 0f );
		var cameraChart = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var targetChart = gaze.w > 0.5f ? new Vector3( gaze.x, gaze.y, gaze.z ) : lookChart;
		// the eyes are never still: a small quick shift about what they look at, a few times a second
		float shift = floor( Time.Now * 2.3f + (float)id * 0.37f );
		targetChart += new Vector3( Random.Float( Random.Hash( id, (uint)shift ), -0.035f, 0.035f ), Random.Float( Random.Hash( id, (uint)shift + 77u ), -0.02f, 0.02f ), Random.Float( Random.Hash( id, (uint)shift + 151u ), -0.035f, 0.035f ) );
		var target = RagdollMath.QRot( anchorInv, targetChart - anchorPos );
		if ( eyeL >= 0 ) Look( b, eyeL, target, new Vector3( eyeAxis.x, eyeAxis.y, eyeAxis.z ) );
		if ( eyeR >= 0 ) Look( b, eyeR, target, new Vector3( eyeAxis.x, eyeAxis.y, eyeAxis.z ) );
		var blink = Blink[id];
		if ( blink.x <= 0f ) blink = new Vector4( Time.Now + Random.Float( Random.Hash( id, 7u ), 0.5f, BlinkEvery ), -10f, 0f, 0f );
		if ( Time.Now >= blink.x ) blink = new Vector4( Time.Now + BlinkSeconds + Random.Float( Random.Hash( id, (uint)blink.z + 11u ), BlinkEvery * 0.4f, BlinkEvery * 1.6f ), Time.Now, blink.z + 1f, 0f );
		Blink[id] = new Vector4( blink.x, blink.y, blink.z, Time.Now );
		float phase = (Time.Now - blink.y) / max( BlinkSeconds, 0.01f );
		float close = phase >= 0f && phase <= 1f ? 1f - abs( phase * 2f - 1f ) : 0f;
		float lidAngle = close * BlinkAngle * lidAxis.w * 2f;
		var axisLid = new Vector3( lidAxis.x, lidAxis.y, lidAxis.z );
		if ( lidUL >= 0 ) BoneRot[b + lidUL] = RagdollMath.QMul( BoneRot[b + lidUL], RagdollMath.QAxisAngle( axisLid, lidAngle ) );
		if ( lidUR >= 0 ) BoneRot[b + lidUR] = RagdollMath.QMul( BoneRot[b + lidUR], RagdollMath.QAxisAngle( axisLid * new Vector3( 1f, -1f, -1f ), lidAngle ) );
		if ( lidLL >= 0 ) BoneRot[b + lidLL] = RagdollMath.QMul( BoneRot[b + lidLL], RagdollMath.QAxisAngle( axisLid, -lidAngle * 0.35f ) );
		if ( lidLR >= 0 ) BoneRot[b + lidLR] = RagdollMath.QMul( BoneRot[b + lidLR], RagdollMath.QAxisAngle( axisLid * new Vector3( 1f, -1f, -1f ), -lidAngle * 0.35f ) );
		if ( headJoint >= 0 ) HeadTurn[id] = RagdollMath.QMul( RagdollMath.QMul( figure.AnchorRot, BoneRot[b + headJoint] ), RagdollMath.QConj( RagdollMath.QMul( Texel( JOINT0 + joints * PER + 12 * 2 + 1 ), JointC( headJoint ) ) ) );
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
