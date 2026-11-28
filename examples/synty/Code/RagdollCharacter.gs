// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmrs.rs: the character, its joints and effectors), a reconstruction
// of GTA IV's Euphoria, ported to the GPU. See docs/ragdoll-port.md.

/// <summary>
/// The character (Delirium's nmrs::Character): the citizen's 20 joints (ragdoll/citizen-joints.bin, Delirium's
/// JointDef: rage frames centred on the limits, per-axis limits, flips, default strength / damping / muscle stiffness,
/// max torques) and one effector per joint per ragdoll (desired angles, strength, damping, muscle stiffness,
/// oppose-gravity, soft limits, injury). Behaviours write effectors; rigid() turns them into the solver's drive.
/// </summary>
public sealed partial class RagdollBrain
{
	/// <summary>The joint model (nmrs::JointDef per joint): texel 1 + j * 8 + k, see docs/ragdoll-port.md.</summary>
	[Property] public DataTexture JointModel { get; set; } = "ragdoll/citizen-joints.bin";

	// ---- Delirium's joint groups (nmrs HIP / KNEE / ... from kv.map kind-0 records) -------------------------------
	const int HipL = 0, HipR = Ki0, KneeL = 1, KneeR = Ki1, AnkleL = 2, AnkleR = Ki2;
	const int Spine0 = Ki6, Spine1 = Ki22, Spine2 = Ki23, Spine3 = Ki104, Neck0 = Ki81, Neck1 = Ki113;
	const int ClavL = Ki55, ClavR = Ki54, ShoulderL = Ki114, ShoulderR = Ki110, ElbowL = Ki56, ElbowR = Ki217, WristL = Ki189, WristR = Ki204;
	int Hip( int i ) => i == 0 ? HipL : HipR;
	int Knee( int i ) => i == 0 ? KneeL : KneeR;
	int Ankle( int i ) => i == 0 ? AnkleL : AnkleR;
	int ShoulderOf( int i ) => i == 0 ? ShoulderL : ShoulderR;
	int ElbowOf( int i ) => i == 0 ? ElbowL : ElbowR;
	int WristOf( int i ) => i == 0 ? WristL : WristR;
	int ClavicleOf( int i ) => i == 0 ? ClavL : ClavR;
	int SpineJ( int k ) => k == 0 ? Spine0 : (k == 1 ? Spine1 : (k == 2 ? Spine2 : Spine3));
	/// <summary>Joint j joins JointParent(j) to part j + 1 (Delirium's part table).</summary>
	static readonly int[] ParentOfJoint = { 0, 1, 2, 0, 4, 5, 0, 7, 8, 9, 10, 11, 10, 13, 14, 15, 10, 17, 18, 19 };
	static int JointParent( int j ) => ParentOfJoint[j];
	static int JointChild( int j ) => j + 1;
	/// <summary>The part's bind (zero pose) world rotation, centre and mass (the joint model's part section).</summary>
	Vector4 BindRotation( int k ) => JointModel.Load( 161 + k * 2, 0 );
	Vector3 BindCentre( int k ) => JointModel.Load( 162 + k * 2, 0 ).xyz;
	/// <summary>Ragdoll::part_mass: the solver's (the build's mass, floored as the reference does).</summary>
	float PartMass( int k ) => Scene.First<Ragdoll>().PartMass[k];

	// ---- the joint model, read from the data texture -----------------------------------------------------------------
	Vector4 JT( int j, int k ) => JointModel.Load( 1 + j * 8 + k, 0 );
	Vector4 RageParent( int j ) => JT( j, 0 );
	Vector4 RageChild( int j ) => JT( j, 1 );
	/// <summary>Limits (lo, hi) of axis k (0 lean1, 1 lean2, 2 twist).</summary>
	Vector2 Limit( int j, int k ) { var a = JT( j, 2 ); var b = JT( j, 3 ); return k == 0 ? a.xy : (k == 1 ? a.zw : b.xy); }
	float LimMid( int j, int k ) { var l = Limit( j, k ); return (l.x + l.y) * 0.5f; }
	float LimHalf( int j, int k ) { var l = Limit( j, k ); return (l.y - l.x) * 0.5f; }
	bool Three( int j ) => (((int)JT( j, 3 ).z) & 1) == 0;
	bool Flip( int j, int k ) => ((((int)JT( j, 3 ).z) >> (1 + k)) & 1) != 0;
	float FlipF( int j, int k ) => Flip( j, k ) ? -1f : 1f;
	Vector2 MaxTorque( int j ) => new Vector2( JT( j, 3 ).w, JT( j, 4 ).x );
	float DefStrength( int j ) => JT( j, 4 ).y;
	float DefDamping( int j ) => JT( j, 4 ).z;
	float DefMuscle( int j ) => JT( j, 4 ).w;
	Vector3 PivotInParent( int j ) => JT( j, 5 ).xyz;
	Vector3 PivotInChild( int j ) => JT( j, 6 ).xyz;
	bool JointModelLoaded() { var h = JointModel.Load( 0, 0 ); return h.x == 7332f && h.y == 2f && h.z == 20f; }

	// ---- effector state (nmrs::Effector), per ragdoll per joint -------------------------------------------------------
	/// <summary>desired angles [lean1, lean2, twist] (effector space: flipped, zero at the joint's zero pose).</summary>
	[Buffer( MaxRagdolls * Joints )] public Vector4[] EffDesired;
	/// <summary>x strength, y damping, z muscle stiffness, w oppose gravity.</summary>
	[Buffer( MaxRagdolls * Joints )] public Vector4[] EffGain;
	/// <summary>xyz the zero pose's angles (blend_to_zero), w injury.</summary>
	[Buffer( MaxRagdolls * Joints )] public Vector4[] EffZero;
	/// <summary>Soft limit per axis (effector space): x stiffness, y damping, z angle, w code (0 off, else dir x (1, or 2 velocity scaled)).</summary>
	[Buffer( MaxRagdolls * Joints * 3 )] public Vector4[] EffSoft;
	/// <summary>The angles read from the body this think (Character::actual: angle_at of the solver's parts).</summary>
	[Buffer( MaxRagdolls * Joints )] public Vector4[] EffActual;

	int EI( int r, int j ) => r * Joints + j;
	Vector3 Desired( int r, int j ) => EffDesired[EI( r, j )].xyz;
	void SetDesired( int r, int j, Vector3 d ) { EffDesired[EI( r, j )] = new Vector4( d, 0f ); }
	void SetDesiredK( int r, int j, int k, float v ) { var d = EffDesired[EI( r, j )]; if ( k == 0 ) d.x = v; else if ( k == 1 ) d.y = v; else d.z = v; EffDesired[EI( r, j )] = d; }
	float DesiredK( int r, int j, int k ) { var d = EffDesired[EI( r, j )]; return k == 0 ? d.x : (k == 1 ? d.y : d.z); }
	float Strength( int r, int j ) => EffGain[EI( r, j )].x;
	float Damping( int r, int j ) => EffGain[EI( r, j )].y;
	float MuscleStiffness( int r, int j ) => EffGain[EI( r, j )].z;
	float OpposeGravity( int r, int j ) => EffGain[EI( r, j )].w;
	void SetStrength( int r, int j, float v ) { var g = EffGain[EI( r, j )]; g.x = v; EffGain[EI( r, j )] = g; }
	void SetDamping( int r, int j, float v ) { var g = EffGain[EI( r, j )]; g.y = v; EffGain[EI( r, j )] = g; }
	void SetMuscleStiffness( int r, int j, float v ) { var g = EffGain[EI( r, j )]; g.z = v; EffGain[EI( r, j )] = g; }
	void SetOpposeGravity( int r, int j, float v ) { var g = EffGain[EI( r, j )]; g.w = v; EffGain[EI( r, j )] = g; }
	float Injury( int r, int j ) => EffZero[EI( r, j )].w;
	void SetInjury( int r, int j, float v ) { var z = EffZero[EI( r, j )]; z.w = Saturate( v ); EffZero[EI( r, j )] = z; }
	Vector3 Actual( int r, int j ) => EffActual[EI( r, j )].xyz;
	float ActualK( int r, int j, int k ) { var a = EffActual[EI( r, j )]; return k == 0 ? a.x : (k == 1 ? a.y : a.z); }

	/// <summary>Effector::set_stiffness: strength s^2, damping 2 s d, muscle stiffness when given (ms &lt; 0: keep).</summary>
	void EffSetStiffness( int r, int j, float s, float d, float ms )
	{
		var g = EffGain[EI( r, j )];
		g.x = s * s; g.y = 2f * s * d;
		if ( ms >= 0f ) g.z = ms;
		EffGain[EI( r, j )] = g;
	}
	/// <summary>Effector::set_relaxation: the joint's defaults scaled (strength by x^2, damping by x).</summary>
	void EffSetRelaxation( int r, int j, float x ) { SetStrength( r, j, DefStrength( j ) * x * x ); SetDamping( r, j, DefDamping( j ) * x ); }
	void EffSetDampingRelaxation( int r, int j, float x ) { SetDamping( r, j, DefDamping( j ) * x ); }
	/// <summary>Effector::reset: the joint's default muscle stiffness, strength, damping; no gravity opposition.</summary>
	void EffReset( int r, int j ) { EffGain[EI( r, j )] = new Vector4( DefStrength( j ), DefDamping( j ), DefMuscle( j ), 0f ); }
	/// <summary>Effector::blend_to_zero: desired toward the zero pose's angles by k.</summary>
	void EffBlendToZero( int r, int j, float k )
	{
		k = Saturate( k );
		var d = Desired( r, j ); var z = EffZero[EI( r, j )].xyz;
		SetDesired( r, j, d * (1f - k) + z * k );
	}
	/// <summary>A soft limit (nmrs::SoftLimit) on axis k: angle (effector space), direction, velocity scaling, stiffness, damping.</summary>
	void EffSetSoftLimit( int r, int j, int k, float stiffness, float damping, float angle, float dir, bool velocityScaled, bool enabled )
	{
		float code = enabled ? MathF.Sign( dir ) * (velocityScaled ? 2f : 1f) : 0f;
		if ( enabled && code == 0f ) code = velocityScaled ? 2f : 1f;
		EffSoft[EI( r, j ) * 3 + k] = new Vector4( stiffness, damping, angle, code );
	}
	void EffSoftOff( int r, int j ) { for ( int k = 0; k < 3; k++ ) EffSoft[EI( r, j ) * 3 + k] = new Vector4( 0f, 0f, 0f, 0f ); }

	// ---- Character::mask: Delirium's body-part strings as codes ------------------------------------------------------
	public const int MaskFb = 0, MaskUb = 1, MaskUl = 2, MaskUr = 3, MaskUs = 4, MaskUn = 5, MaskUw = 6, MaskUc = 7, MaskUa = 8, MaskUk = 9, MaskUt = 10;
	public const int MaskLb = 11, MaskLl = 12, MaskLr = 13;
	/// <summary>The joints of a mask as bits (nmrs::Character::mask: "fb", "ub", "ul", "ur", "us", "un", "uw", "uc", "ua", "uk", "ut", "lb", "ll", "lr").</summary>
	/// <summary>The masks as joint bits, in MaskFb..MaskLr order (the joint groups of RagdollKv: hips 0 3, knees 1 4,
	/// ankles 2 5, spine 6..9, neck 10 11, clavicles 12 16, shoulders 13 17, elbows 14 18, wrists 15 19). A table: the
	/// mask function is inlined at hundreds of call sites, and a 23-line body there cost the driver minutes.</summary>
	static readonly int[] MaskTable = { 0xFFFFF, 0xFFFC0, 0xF000, 0xF0000, 0x3C0, 0xC00, 0x88000, 0x11000, 0xFF000, 0xFC0, 0xFF3C0, 0x3F, 0x7, 0x38 };
	int MaskJoints( int mask ) => mask >= 0 && mask < 14 ? MaskTable[mask] : 0;
	bool InMask( int mask, int j ) => ((MaskJoints( mask ) >> j) & 1) != 0;
	/// <summary>Character::set_stiffness over a mask.</summary>
	void SetStiffnessMask( int r, float s, float d, int mask, float ms )
	{
		int bits = MaskJoints( mask );
		for ( int j = 0; j < Joints; j++ ) if ( ((bits >> j) & 1) != 0 ) EffSetStiffness( r, j, s, d, ms );
	}
	/// <summary>Character::limits in effector space: (lo, hi) of axis k with the flip applied.</summary>
	Vector2 EffLimits( int j, int k )
	{
		var l = Limit( j, k );
		return Flip( j, k ) ? new Vector2( -l.y, -l.x ) : l;
	}
	/// <summary>Character::set_relative: desired axis k at x in [-1, 1] of its (effector space) range.</summary>
	void SetRelative( int r, int j, int k, float x )
	{
		var l = EffLimits( j, k );
		SetDesiredK( r, j, k, (l.y - l.x) * 0.5f * x + (l.y + l.x) * 0.5f );
	}

	// ---- angles: nmrs::angles / rotation (quarter-angle tangents, kv17 = 0.25, kv84 = 4) ----------------------------
	/// <summary>nmrs::angles: a rotation as [twist, lean1, lean2] (lean1 about Y, lean2 about -X, twist about Z, swing x twist).</summary>
	static Vector3 MrpAngles( Vector4 q )
	{
		float x = q.x, y = q.y, z = q.z, w = q.w;
		if ( MathF.Sqrt( x * x + y * y + z * z ) <= 0f ) return new Vector3( 0f, 0f, 0f );
		float wz = w * w + z * z;
		float tq, a, b;
		if ( wz > Kv527 )
		{
			float s = MathF.Sqrt( wz );
			tq = w >= 0f ? z / (s + w) : z / (w - s);
			float k0 = 1f / ((s + 1f) * s);
			a = (y * z - w * x) * k0; b = (w * y + x * z) * k0;
		}
		else { float ri = 1f / MathF.Sqrt( MathF.Max( 1f - wz, 1e-20f ) ); tq = 0f; a = -ri * x; b = ri * y; }
		float t = MathF.Sqrt( b * b + a * a );
		float k = t > 0f ? 1f / t * (MathF.Atan( t ) * Kv84) : Kv84;
		return new Vector3( MathF.Atan( tq ) * Kv84, k * b, k * a );
	}
	/// <summary>nmrs::rotation([twist, lean1, lean2]).</summary>
	static Vector4 MrpRotation( float tw, float l1, float l2 )
	{
		if ( MathF.Sqrt( l2 * l2 + tw * tw + l1 * l1 ) <= 0f ) return new Vector4( 0f, 0f, 0f, 1f );
		float sw = MathF.Sqrt( l2 * l2 + l1 * l1 );
		float f = 1f / (sw + Kv50) * MathF.Tan( sw * Kv17 );
		float a = f * l2, b = f * l1, tq = MathF.Tan( tw * Kv17 );
		float c = 2f / (tq * tq + 1f), e = 2f / (b * b + a * a + 1f);
		float c1 = c - 1f, e1 = e - 1f;
		return new Vector4( (c * b * tq - c1 * a) * e, (c * a * tq + c1 * b) * e, e1 * c * tq, e1 * c1 );
	}
	/// <summary>nmrs::effector_angles: raw solver-frame angles [lean1, lean2, twist] to effector space (flip, plus the limits' mid).</summary>
	Vector3 EffectorAngles( int j, Vector3 raw )
	{
		float m0 = LimMid( j, 0 ), m1 = LimMid( j, 1 ), m2 = LimMid( j, 2 );
		return new Vector3( Flip( j, 0 ) ? -raw.x - m0 : raw.x + m0, Flip( j, 1 ) ? -raw.y - m1 : raw.y + m1, Flip( j, 2 ) ? -raw.z - m2 : raw.z + m2 );
	}
	/// <summary>Character::angle_at: the joint's angles from two part rotations (world).</summary>
	Vector3 AngleAt( int j, Vector4 parentRot, Vector4 childRot )
	{
		var rel = QMul( QConj( QMul( parentRot, RageParent( j ) ) ), QMul( childRot, RageChild( j ) ) );
		if ( Three( j ) )
		{
			var a = MrpAngles( rel );   // [tw, l1, l2]
			return EffectorAngles( j, new Vector3( a.y, a.z, a.x ) );
		}
		if ( rel.w < 0f ) rel = -rel;
		return new Vector3( 2f * MathF.Atan2( rel.z, rel.w ), 0f, 0f );
	}

	/// <summary>nmrs::targets: a three-axis effector's desired angles clamped to the (slightly widened) limit ellipse and
	/// twist range, relative to the limits' mid in the solver's frame.</summary>
	Vector3 Targets( int r, int j )
	{
		float m0 = LimMid( j, 0 ), m1 = LimMid( j, 1 ), m2 = LimMid( j, 2 );
		float h0 = LimHalf( j, 0 ), h1 = LimHalf( j, 1 ), h2 = LimHalf( j, 2 );
		float k = Kv25 / (Strength( r, j ) + Kv256) + 1f;
		var d = Desired( r, j );
		float d1 = Flip( j, 0 ) ? -d.x : d.x, d2 = Flip( j, 1 ) ? -d.y : d.y, d3 = Flip( j, 2 ) ? -d.z : d.z;
		float u = (d1 - m0) / h0, v = (d2 - m1) / h1;
		float r2 = v * v + u * u;
		if ( r2 > k )
		{
			float s = k / MathF.Sqrt( r2 );
			d1 = s * u * h0 + m0; d2 = s * v * h1 + m1;
		}
		float tw = Clamp( d3, m2 - k * h2, m2 + k * h2 );
		return new Vector3( d1 - m0, d2 - m1, tw - m2 );
	}

	/// <summary>Character::rigid: the drive the solver reads (Delirium's Rigid per joint) for ragdoll r: target angles,
	/// blend, gains, max torques and soft limits, scaled by k (the agent's strength) and most (its max torque scale).</summary>
	void WriteDrive( int r, float dt, float k, float most )
	{
		for ( int j = 0; j < Joints; j++ )
		{
			int i = EI( r, j );
			float well = 1f - Injury( r, j );
			float strength = Strength( r, j ) * well * k;
			float damping = MathF.Max( Damping( r, j ) * well * k, Kv64 );
			float x = (damping * Kv65 + strength) * MuscleStiffness( r, j ) * dt * 0.5f;
			float blend = Saturate( MathF.Max( Kv35 * dt, x / (x + 1f) ) );
			bool three = Three( j );
			Vector3 target;
			if ( three ) target = Targets( r, j );
			else
			{
				// Character::muscles clamps a hinge's desired angle to its range (widened by kv491) and keeps it
				float m = LimMid( j, 0 ), h = LimHalf( j, 0 );
				float dd = Clamp( DesiredK( r, j, 0 ), -h * Kv491 + m, h * Kv491 + m );
				SetDesiredK( r, j, 0, dd );
				target = new Vector3( dd, 0f, 0f );
			}
			DriveTarget[i] = new Vector4( target, blend );
			var mt = MaxTorque( j );
			DriveGain[i] = new Vector4( strength, damping, mt.x * k * most, mt.y * k * most );
			for ( int a = 0; a < 3; a++ )
			{
				var l = EffSoft[i * 3 + a];
				bool f = three && Flip( j, a );
				float mid = three ? LimMid( j, a ) : 0f;
				float angle = (f ? -l.z : l.z) - mid;
				float code = f ? -l.w : l.w;
				DriveSoft[i * 3 + a] = new Vector4( l.x, l.y, angle, code );
			}
		}
	}
}
