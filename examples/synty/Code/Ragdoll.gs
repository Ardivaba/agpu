// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/ragdoll.rs, artic.rs, rigid.rs, nmrs.rs SoftLimit), a
// reconstruction of GTA IV's Euphoria, ported to the GPU in G#. See docs/ragdoll-port.md.
using static Sandbox.Gpu.Glsl;

/// <summary>
/// Active ragdolls on the GPU, Delirium Physics' articulated solver: up to <see cref="MaxRagdolls"/> bodies of 21 parts
/// and 20 joints, one GPU thread per ragdoll, in the scene body's chart (metres, +Y up).
///
/// Each 1/60 s tick runs Delirium's substeps (nm.rs substeps(): round(dt * kv!(27) * SUBSTEPS), one at 60 Hz) of
/// ragdoll.rs Ragdoll::step: begin (the drive's muscles and soft limits as joint torques on the articulated body of
/// the previous stiffness, explicit integration of every part, rejoin: the joints re-placed exactly, recentre, the
/// articulated body (artic.rs Artic: per-joint spatial inertias across ball joints and hinges, the reference's soft
/// joints with armature) at the new pose, gravity, limit torques, contacts and limit rows), finish (the G-path LCP,
/// impulses_g: contact blocks with a friction cone and warm starting, limit rows, everything propagated through the
/// tree by artic::Lazy), middle (the impulses and forces turned into velocities with the Coriolis bias, damping, caps),
/// end (the push solve: pseudo-velocities that remove penetration and limit overshoot, rejoined), and sleep.
///
/// GPU adaptations (the world is not the reference's trimesh): Delirium's BVH / GJK triangles become, per part, the
/// planes of the ground under it (WalkableDeck.GroundOn and hardware ray queries into the city, skipping the
/// ragdolls' own skins, entities 700000..700511), gathered once per tick; each substep a capsule produces its
/// segment's deepest end and the other end, a foot (a box, as Delirium's feet) its sole corners, kept in Delirium's
/// six-point manifold (hold / replaced / gap and slide pruning, warm-started). Ragdoll-vs-ragdoll is the reference's
/// non-group path (`others`: capsules of the neighbours, each side taking half the gap) from the tick-start snapshot
/// advanced by the neighbour's velocity; a cross-ragdoll hold (AttachTo) is a join to the other part as a moving
/// body (G7::moving), solved from both sides.
/// </summary>
[Title( "Ragdoll" ), Category( "Island" ), Icon( "accessibility_new" ), Order( 5 )]
public sealed class Ragdoll : GpuComponent
{
	public const int MaxRagdolls = 512;
	public const int Parts = 21;
	public const int Joints = 20;
	public const int GridCells = 4096;
	public const int GridSlots = 8;
	public const float GridCell = 4f;
	public const int MeshVertices = 122;
	public const int StepLocal = 1;
	/// <summary>Delirium's manifold holds six points (hold()).</summary>
	public const int MaxHeld = 6;
	public const int MaxPairSlots = 16;
	public const int HeldLists = Parts + MaxPairSlots;
	public const int HeldPer = HeldLists * MaxHeld;
	public const int MaxPlanes = 3;
	public const int MaxOthers = 32;
	public const int MaxGrips = 4;
	public const int MaxBlocks = 64;
	public const int MaxRows = 60;
	public const int MaxPairs = 256;
	const float Pi = 3.14159265f;
	const float Tau = 6.28318531f;
	const float SeaLevel = 0f;
	const float MaxF = 3.4028235e38f;

	// ---- Delirium's constants (ragdoll/kv.json, named as RagdollKv.gs names them) -----------------------------------
	const float Kv3 = 3.4028234663852886e+38f; // kv!(3): 1/0
	const float Kv5 = 3f;          // kv!(5): armature trace / 3, MAX_SPIN_NM = 3 x TAU, inertia / 3
	const int Ki7 = 32;            // kv!(7): touch bit: a contact this step
	const float Kv17 = 0.25f;      // kv!(17)
	const float Kv18 = 0.75f;      // kv!(18): part friction (not feet, not hands), others' friction scale
	const int Ki23 = 8;            // kv!(23): SWEEPS
	const float Kv27 = 30f;        // kv!(27): substeps = round(dt * 30 * SUBSTEPS)
	const float Kv34 = 9.81f;      // kv!(34): GRAVITY
	const float Kv35 = 6f;         // kv!(35): wake-step stiffness rate
	const float Kv50 = 0.000001f;  // kv!(50)
	const float Kv51 = 0.01f;      // kv!(51): SLEEP_V2, BOX_MARGIN, pin length
	const float Kv60 = 0.2f;       // kv!(60): SLEEP_MEAN2
	const float Kv63 = 80f;        // kv!(63): MAX_SPEED
	const float Kv65 = 8f;         // kv!(65): most substeps
	const float Kv70 = 1e-10f;     // kv!(70)
	const float Kv76 = 1e-9f;      // kv!(76)
	const float Kv78 = 0.1f;       // kv!(78): DAMPING, ELASTICITY, least mass
	const float Kv84 = 4f;         // kv!(84): LIMIT_GAIN
	const int Ki95 = 40;           // kv!(95): touch bits of a self contact
	const float Kv116 = 0.4f;      // kv!(116): PART_ELASTICITY
	const float Kv118 = 0.02f;     // kv!(118): a new contact's gap bound
	const float Kv119 = 0.6f;      // kv!(119): grip gap cap
	const int Ki127 = 20;          // kv!(127): SLEEP_SLEEP
	const float Kv131 = 0.03f;     // kv!(131): LIMIT_MARGIN
	const float Kv133 = 0.06f;     // kv!(133): MARGIN (a held contact is dropped past it)
	const float Kv134 = 0.001f;    // kv!(134)
	const float Kv141 = 2.25f;     // kv!(141): hand friction
	const int Ki189 = 15;          // kv!(189): SLEEP_STOP
	const float Kv250 = 1e-8f;     // kv!(250)
	const int Ki415 = 44;          // kv!(415): touch bits cleared each step
	const float Kv553 = 0.33333334f; // kv!(553): capsule_unit
	const float Kv491 = 1.6f;      // kv!(491): capsule_unit
	const float Kv558 = 1f;        // kv!(558): push linear cap per step
	const float Kv570 = 0.04f;     // kv!(570): WORLD_MARGIN, SLEEP_W2
	const float Kv571 = 0.083333336f; // kv!(571): box_unit
	const float Kv572 = 1.3333334f;   // kv!(572): capsule_unit
	const float Kv573 = 1.0666667f;   // kv!(573): capsule_unit
	const float Kv576 = 0.005f;    // kv!(576): ALLOW, PUSH_KEEP
	const float Kv577 = 0.0025f;   // kv!(577): manifold near / slide (m^2)
	const float Kv580 = 0.025f;    // kv!(580): conservative advance stop
	const float Kv581 = 0.5f;      // kv!(581): push angular cap per step
	const float Kv579 = 0.33333334f; // kv!(579): kinetic()
	const int Ki55 = 12;           // kv!(55): advance's iterations
	const int Substeps2 = 2;       // ragdoll::SUBSTEPS

	// ---- properties --------------------------------------------------------------------------------------------------
	[Property] public int SpawnCount { get; set; }
	[Property] public Vector3 SpawnChart { get; set; } = new Vector3( 30f, 0f, 50f );
	[Property] public float SpawnYaw { get; set; }
	/// <summary>The rig's build (header 7331, 1, 21, 20, height, mass): sizes, masses, pivots, rest rotations.</summary>
	[Property] public DataTexture Build { get; set; } = "ragdoll/citizen-build.bin";
	/// <summary>The joint model (header 7332, 1, 20, 8): rage frames centred on the limits, limits, max torques.</summary>
	[Property] public DataTexture JointModel { get; set; } = "ragdoll/citizen-joints.bin";
	/// <summary>Unused (kept for scenes that set it): the substep count is Delirium's.</summary>
	[Property] public bool DistanceLod { get; set; }
	/// <summary>An attachment (Attach) whose impulse passes strength x h breaks; AttachTo joins break past this force (N), 0 never.</summary>
	[Property] public float BreakForce { get; set; } = 4000f;
	[Property] public bool DebugDraw { get; set; } = true;
	[Property] public int VerticesPerCopy { get; set; } = MeshVertices;

	// ---- the contract ------------------------------------------------------------------------------------------------
	[Local] public int Count;
	[Buffer( MaxRagdolls )] public int[] Alive;
	/// <summary>Part frames in the chart: origin at the part centre, +Y along the capsule. xyz metres; xyzw quaternion; m/s; rad/s.</summary>
	[Buffer( MaxRagdolls * Parts )] public Vector4[] PartPosition;
	[Buffer( MaxRagdolls * Parts )] public Vector4[] PartRotation;
	[Buffer( MaxRagdolls * Parts )] public Vector4[] PartVelocity;
	[Buffer( MaxRagdolls * Parts )] public Vector4[] PartAngular;
	/// <summary>Delirium's doll.touch per part: bit 32 (kv!(7)) a world contact this step, bit 8 a self contact, bit 4
	/// (kv!(1)) bit 32 of the step before.</summary>
	[Buffer( MaxRagdolls * Parts )] public int[] Touch;
	/// <summary>Delirium's doll.hit per part: the depth-weighted contact point xyz, w 1 when touching; HitNormal its normal.</summary>
	[Buffer( MaxRagdolls * Parts )] public Vector4[] Hit;
	[Buffer( MaxRagdolls * Parts )] public Vector4[] HitNormal;
	/// <summary>Delirium's joint_torque: the drive's torque on each joint's child (muscles + soft limits), N.m.</summary>
	[Buffer( MaxRagdolls * Joints )] public Vector4[] JointTorque;
	/// <summary>Delirium's doll.contact (bump::ContactRecord) over this tick's steps: x strongest, y sum (N.s), z its
	/// component (the part), w 1 when something was recorded. Cleared at the start of every tick (nm.rs step_pre), added
	/// to by every world contact block after each step's velocity solve (ragdoll.rs middle, 3398-3408); the game reads it
	/// (bump::damage) the next tick.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] ContactRec;
	/// <summary>Each part's mass (kg, Delirium's body mass: max(mass, kv!(78))), the same for every ragdoll.</summary>
	[Buffer( Parts )] public float[] PartMass;
	/// <summary>Each part's principal inertia (kg.m^2) in its own frame (capsule_unit / box_unit x mass).</summary>
	[Buffer( Parts )] public Vector4[] PartInertia;
	/// <summary>A step is the costliest thing a ragdoll does (some four milliseconds, however many of them there are),
	/// and an agent's own sleep never comes (its tolerances are zero). So whoever has nothing moving them is not
	/// stepped: Lain counts how long (past LainStill: until something hits or takes hold of them). Somebody dead: three
	/// to a tick while nothing of them moves to speak of, one otherwise (a second and a half, or four and a half
	/// whatever). Where people are placed by hand (RagdollPlay's toys off), the living too: somebody back on their feet
	/// and shown standing by the skin, three to a tick while they stand quiet; somebody alive on the ground, one to a
	/// tick while they lie quite still, and none the moment they stir.</summary>
	[Buffer( MaxRagdolls )] public int[] Lain;
	const int LainStill = 270;
	/// <summary>Somebody who has just become a ragdoll where they sat (Fall) is in their chair and against their table:
	/// what pushes them out of those is kept slow for the first second (FellTick, EaseTicks, EaseSpeed metres a second),
	/// so that they slump and slide and are not thrown.</summary>
	[Buffer( MaxRagdolls )] public int[] FellTick;
	const int EaseTicks = 60;
	const float EaseSpeed = 1.1f;
	/// <summary>How many times the contacts and limits of a body that is dead, or that nothing drives, are swept in a
	/// solve (anybody else's: the reference's eight).</summary>
	[Property] public int LimpSweeps { get; set; } = 4;
	[Buffer( MaxRagdolls )] public int[] SettleTick;
	[Buffer( MaxRagdolls )] public float[] JitterSpeed;
	[Buffer( MaxRagdolls )] public Vector4[] Bounds;
	public const int TraceTicks = 1024;
	[Buffer( TraceTicks )] public Vector4[] Trace0;

	// ---- the build ---------------------------------------------------------------------------------------------------
	[Local] public int BuildReady;
	/// <summary>21 records of 6 texels from the build file: [0] radius, halfLength, mass, parent; [1] pivot in the
	/// parent frame; [2] pivot in this frame; [3] type, limits; [4] hinge axis in the parent; [5] rest rotation.</summary>
	[Buffer( Parts * 6 )] public Vector4[] Rec;
	/// <summary>Per part: [0] (radius, half, box 1 / capsule 0, friction), [1] box half extents of the core (minus the
	/// margin) xyz, margin w, [2] the bound half extents (capsule: radius, half + radius, radius).</summary>
	[Buffer( Parts * 3 )] public Vector4[] PartC;
	public const int JCF = 10;
	/// <summary>Per joint: [0..2] pm rows, [3..5] cm rows, [6] pa, [7] ca, [8] (hinge, lean0 / lo, lean1 / hi, twist), [9] max torques.</summary>
	[Buffer( Joints * JCF )] public Vector4[] JC;
	[Buffer( MaxPairs )] int[] PairList;
	[Local] int PairCount;

	// ---- per-ragdoll state -------------------------------------------------------------------------------------------
	[Buffer( MaxRagdolls )] int[] Mode;
	[Buffer( MaxRagdolls )] int[] Still0;
	[Buffer( MaxRagdolls )] int[] Still1;
	[Buffer( MaxRagdolls )] int[] Asleep;
	[Buffer( MaxRagdolls )] int[] Wake;
	/// <summary>Per joint: x the stiffness now, y the stiffness of the step before (self.stiff), z the mode.</summary>
	[Buffer( MaxRagdolls * Joints )] Vector4[] JS;
	/// <summary>Per joint: the hinge speed muscles() read (hinge_b): x value, y 1 when set.</summary>
	[Buffer( MaxRagdolls * Joints )] Vector4[] HingeB;
	[Buffer( MaxRagdolls * Parts )] Vector4[] RageVo;
	[Buffer( MaxRagdolls * Parts )] Vector4[] SeenX;
	[Buffer( MaxRagdolls * Parts )] Vector4[] SeenQ;
	/// <summary>Pending impulses (impulse, push, spin): the impulse and its angular impulse about the chart origin.</summary>
	[Buffer( MaxRagdolls * Parts )] Vector4[] PendF;
	[Buffer( MaxRagdolls * Parts )] Vector4[] PendT;
	[Buffer( MaxRagdolls * Parts )] Vector4[] VO;
	/// <summary>Grips and joins: GA (part, kind 0 none / 1 grip / 2 join, strength N, length), GB local point, GC the
	/// chart anchor (grip) or the point in the other part's frame (join), GD (other ragdoll, other part).</summary>
	[Buffer( MaxRagdolls * MaxGrips )] Vector4[] GA;
	[Buffer( MaxRagdolls * MaxGrips )] Vector4[] GB;
	[Buffer( MaxRagdolls * MaxGrips )] Vector4[] GC;
	[Buffer( MaxRagdolls * MaxGrips )] Vector4[] GD;
	[Buffer( MaxRagdolls * MaxGrips * 2 )] Vector4[] VB;
	/// <summary>The held contacts (Delirium's Held): 21 world lists then 16 pair lists, 6 points each.</summary>
	[Buffer( MaxRagdolls * HeldPer )] Vector4[] HA;   // local xyz, age
	[Buffer( MaxRagdolls * HeldPer )] Vector4[] HB;   // ground xyz, gap
	[Buffer( MaxRagdolls * HeldPer )] Vector4[] HC;   // n xyz, off
	[Buffer( MaxRagdolls * HeldPer )] Vector4[] HD;   // imp
	[Buffer( MaxRagdolls * HeldPer )] Vector4[] HE;   // pimp
	[Buffer( MaxRagdolls * HeldPer )] Vector4[] HF;   // world
	[Buffer( MaxRagdolls * HeldPer )] Vector4[] HG;   // wc (pairs) / the surface velocity (world)
	[Buffer( MaxRagdolls * HeldLists )] int[] HN;
	[Buffer( MaxRagdolls * MaxPairSlots )] int[] PairKey;
	/// <summary>Per part, the world's planes this tick (n, d) and (surface velocity, 1 valid).</summary>
	[Buffer( MaxRagdolls * Parts * MaxPlanes )] Vector4[] WP;
	[Buffer( MaxRagdolls * Parts * MaxPlanes )] Vector4[] WV;
	[Buffer( MaxRagdolls * Parts * 2 )] Vector4[] TracedA;
	[Buffer( MaxRagdolls * Parts * 2 )] Vector4[] TracedB;
	[Buffer( MaxRagdolls * MaxOthers )] Vector4[] OA;
	[Buffer( MaxRagdolls * MaxOthers )] Vector4[] OB;
	[Buffer( MaxRagdolls * MaxOthers )] Vector4[] OV;
	[Buffer( MaxRagdolls )] int[] ON;
	public const int AWF = 58;
	const int FY = 0, FIC = 9, FIR = 18, FART = 27, FPASS = 36, FJP = 45, FCH = 46, FRS = 52;
	/// <summary>The articulated body (artic::Artic): per link y (the inverse), ic, ir, scratch, the joint caches.</summary>
	[Buffer( AWF * Parts * MaxRagdolls )] Vector4[] AW;
	[Buffer( MaxRagdolls * Parts * 2 )] Vector4[] FC;
	[Buffer( MaxRagdolls * Parts * 2 )] Vector4[] ACC;
	public const int BKF = 19;
	[Buffer( BKF * MaxBlocks * MaxRagdolls )] Vector4[] BK;
	[Buffer( MaxRagdolls * MaxBlocks )] int[] Perm;
	public const int RWF = 3;
	[Buffer( RWF * MaxRows * MaxRagdolls )] Vector4[] RW;
	[Buffer( MaxRagdolls )] float[] HoldFloor;
	[Buffer( MaxRagdolls )] int[] SpawnTick;
	[Buffer( MaxRagdolls * Parts )] Vector4[] SnapPosition;
	[Buffer( MaxRagdolls * Parts )] Vector4[] SnapRotation;
	[Buffer( MaxRagdolls * Parts )] Vector4[] SnapVelocity;
	[Buffer( MaxRagdolls * Parts )] Vector4[] SnapAngular;
	[Buffer( GridCells )] int[] GridCount;
	[Buffer( GridCells * GridSlots )] int[] GridSlot;

	// ---- the step's working set in workgroup memory --------------------------------------------------------------------
	[Shared( StepLocal * Parts )] Vector4[] SX;
	[Shared( StepLocal * Parts )] Vector4[] SR0;
	[Shared( StepLocal * Parts )] Vector4[] SR1;
	[Shared( StepLocal * Parts )] Vector4[] SR2;
	[Shared( StepLocal * Parts )] Vector4[] SV;
	[Shared( StepLocal * Parts )] Vector4[] SW;
	[Shared( StepLocal * Parts )] Vector4[] LT0;
	[Shared( StepLocal * Parts )] Vector4[] LT1;
	[Shared( StepLocal * Parts )] Vector4[] LD0;
	[Shared( StepLocal * Parts )] Vector4[] LD1;
	[Shared( StepLocal * Parts )] Vector4[] LP0;
	[Shared( StepLocal * Parts )] Vector4[] LP1;
	[Shared( StepLocal * Parts )] Vector4[] LS0;
	[Shared( StepLocal * Parts )] Vector4[] LS1;
	[Shared( StepLocal * Parts )] Vector4[] LB0;
	[Shared( StepLocal * Parts )] Vector4[] LB1;
	[Shared( StepLocal * Parts )] int[] LF;
	/// <summary>The articulated body's links (AW's fields, a link's together), in the step's own memory: a step builds
	/// them and reads them back thousands of times, and nothing outside it asks for them.</summary>
	[Shared( StepLocal * Parts * AWF )] Vector4[] SAW;
	int SAi( int f, int k ) => ((int)Kernel.LocalIndex * Parts + k) * AWF + f;
	[Shared( StepLocal )] int[] LCUR;
	[Shared( StepLocal )] Vector4[] SO;
	int SB() => (int)Kernel.LocalIndex * Parts;
	int SL() => (int)Kernel.LocalIndex;

	[Local] int SnapCount;
	[Local] int GridClear = GridCells;
	[Local] Vector3 CameraChart;
	[Local] int Spawned;

	// ======================================================================================================================
	// small helpers
	static Vector4 QIdentity() => new Vector4( 0f, 0f, 0f, 1f );
	static Vector4 QFromRotVec( Vector3 r )
	{
		float a = length( r );
		if ( a < 1e-7f ) return QIdentity();
		return new Vector4( r * (sin( a * 0.5f ) / a), cos( a * 0.5f ) );
	}
	static Vector3 AxisY() => new Vector3( 0f, 1f, 0f );
	int ParentOf( int k ) => (int)Rec[k * 6].w;
	bool JHinge( int j ) => JC[j * JCF + 8].x > 0.5f;
	bool IsBox( int i ) => PartC[i * 3].z > 0.5f;
	float PartFriction( int i ) => PartC[i * 3].w;
	// (A ragdoll's own next to one another, and a link's, a block's, a row's fields together: a step is one thread going
	// through its own ragdoll's thousands of times, and what it reads next should be beside what it read last.)
	int AWi( int f, int k, int r ) => (r * Parts + k) * AWF + f;
	int BKi( int f, int b, int r ) => (r * MaxBlocks + b) * BKF + f;
	int RWi( int f, int k, int r ) => (r * MaxRows + k) * RWF + f;
	int HI( int r, int list, int k ) => r * HeldPer + list * MaxHeld + k;

	Sym6 LoadSym( int f0, int k, int r ) => Dm.S(
		Dm.M( SAW[SAi( f0, k )].xyz, SAW[SAi( f0 + 1, k )].xyz, SAW[SAi( f0 + 2, k )].xyz ),
		Dm.M( SAW[SAi( f0 + 3, k )].xyz, SAW[SAi( f0 + 4, k )].xyz, SAW[SAi( f0 + 5, k )].xyz ),
		Dm.M( SAW[SAi( f0 + 6, k )].xyz, SAW[SAi( f0 + 7, k )].xyz, SAW[SAi( f0 + 8, k )].xyz ) );
	void StoreSym( int f0, int k, int r, Sym6 s )
	{
		SAW[SAi( f0, k )] = new Vector4( s.a.r0, 0f ); SAW[SAi( f0 + 1, k )] = new Vector4( s.a.r1, 0f ); SAW[SAi( f0 + 2, k )] = new Vector4( s.a.r2, 0f );
		SAW[SAi( f0 + 3, k )] = new Vector4( s.b.r0, 0f ); SAW[SAi( f0 + 4, k )] = new Vector4( s.b.r1, 0f ); SAW[SAi( f0 + 5, k )] = new Vector4( s.b.r2, 0f );
		SAW[SAi( f0 + 6, k )] = new Vector4( s.d.r0, 0f ); SAW[SAi( f0 + 7, k )] = new Vector4( s.d.r1, 0f ); SAW[SAi( f0 + 8, k )] = new Vector4( s.d.r2, 0f );
	}
	Mat3R LoadM( int f0, int k, int r ) => Dm.M( SAW[SAi( f0, k )].xyz, SAW[SAi( f0 + 1, k )].xyz, SAW[SAi( f0 + 2, k )].xyz );
	void StoreM( int f0, int k, int r, Mat3R m )
	{
		SAW[SAi( f0, k )] = new Vector4( m.r0, 0f ); SAW[SAi( f0 + 1, k )] = new Vector4( m.r1, 0f ); SAW[SAi( f0 + 2, k )] = new Vector4( m.r2, 0f );
	}

	Mat3R Rows( int sb, int k ) => Dm.M( SR0[sb + k].xyz, SR1[sb + k].xyz, SR2[sb + k].xyz );
	void SetRows( int sb, int k, Mat3R m ) { SR0[sb + k] = new Vector4( m.r0, 0f ); SR1[sb + k] = new Vector4( m.r1, 0f ); SR2[sb + k] = new Vector4( m.r2, 0f ); }
	Link6 Lk( int sb, int k )
	{
		var l = new Link6();
		l.r = Rows( sb, k ); l.d = SX[sb + k].xyz; l.m = PartMass[k]; l.v = SV[sb + k].xyz; l.w = SW[sb + k].xyz;
		return l;
	}
	Pair6 GetLD( int sb, int k ) => Dm.P( LD0[sb + k].xyz, LD1[sb + k].xyz );
	void SetLD( int sb, int k, Pair6 x ) { LD0[sb + k] = new Vector4( x.a, 0f ); LD1[sb + k] = new Vector4( x.b, 0f ); }
	Pair6 GetLP( int sb, int k ) => Dm.P( LP0[sb + k].xyz, LP1[sb + k].xyz );
	void SetLP( int sb, int k, Pair6 x ) { LP0[sb + k] = new Vector4( x.a, 0f ); LP1[sb + k] = new Vector4( x.b, 0f ); }
	Pair6 GetLS( int sb, int k ) => Dm.P( LS0[sb + k].xyz, LS1[sb + k].xyz );
	void SetLS( int sb, int k, Pair6 x ) { LS0[sb + k] = new Vector4( x.a, 0f ); LS1[sb + k] = new Vector4( x.b, 0f ); }
	Pair6 GetLB( int sb, int k ) => Dm.P( LB0[sb + k].xyz, LB1[sb + k].xyz );

	/// <summary>The joint (ragdoll.rs Joint with its JointConst): frames, kind, limits, stiffness (now, or the step
	/// before's: `was`), mode.</summary>
	JointK Jk( int r, int j, bool was )
	{
		var jk = new JointK();
		int o = j * JCF;
		jk.pm = Dm.M( JC[o].xyz, JC[o + 1].xyz, JC[o + 2].xyz );
		jk.cm = Dm.M( JC[o + 3].xyz, JC[o + 4].xyz, JC[o + 5].xyz );
		jk.pa = JC[o + 6].xyz;
		jk.ca = JC[o + 7].xyz;
		var lim = JC[o + 8];
		jk.hinge = lim.x > 0.5f;
		jk.lean0 = lim.y; jk.lean1 = lim.z; jk.twist = lim.w;
		jk.lo = lim.y; jk.hi = lim.z;
		jk.parent = ParentOf( j + 1 );
		var js = JS[r * Joints + j];
		jk.stiff = was && js.w > 0.5f ? js.y : js.x;   // the previous step's stiffness; the first step after a spawn has none and uses its own (ragdoll.rs: was.len() == joints.len())
		jk.mode = (int)js.z;
		return jk;
	}

	// ======================================================================================================================
	// the build
	Vector4 FileRead( int index ) => Build.Load( index & 2047, index >> 11 );
	Vector4 JointRead( int j, int k ) => JointModel.Load( 1 + j * 8 + k, 0 );

	/// <summary>capsule_unit: a capsule's principal inertia per kilogram (cylinder length l, radius r).</summary>
	static Vector3 CapsuleUnit( float r, float l )
	{
		float rr = r * r, ll = l * l;
		float k = 1f / (r * Kv572 + l);
		float y = (r * Kv573 + l) * rr * k * 0.5f;
		float s = (ll * l) * Kv17 + ((rr * r) * Kv491 + ll * r);
		float x = ((rr * l) * Kv141 + s) * k * Kv553;
		return new Vector3( x, y, x );
	}
	/// <summary>box_unit: a box's principal inertia per kilogram from its half extents.</summary>
	static Vector3 BoxUnit( Vector3 e )
	{
		float x = e.x * 2f * e.x * 2f, y = e.y * 2f * e.y * 2f, z = e.z * 2f * e.z * 2f;
		return new Vector3( z + y, x + z, x + y ) * Kv571;
	}

	void MakeBuild()
	{
		var header = FileRead( 0 );
		bool file = abs( header.x - 7331f ) < 0.5f && abs( header.z - 21f ) < 0.5f;
		var jh = JointModel.Load( 0, 0 );
		bool joints = abs( jh.x - 7332f ) < 0.5f && abs( jh.z - 20f ) < 0.5f;
		if ( !file || !joints ) return;
		for ( int i = 0; i < Parts; i++ )
			for ( int k = 0; k < 6; k++ ) Rec[i * 6 + k] = FileRead( 2 + i * 6 + k );
		// parts: masses, shapes (Delirium's feet are boxes), inertias, friction (part_friction)
		for ( int i = 0; i < Parts; i++ )
		{
			var r0 = Rec[i * 6];
			float rad = r0.x, half = r0.y;
			float m = max( r0.z, Kv78 );
			bool foot = i == 3 || i == 6;
			bool hand = i == 16 || i == 20;
			float friction = foot ? 1f : (hand ? Kv141 : Kv18);
			PartMass[i] = m;
			if ( foot )
			{
				var e = new Vector3( rad * 1.3f, half + rad, rad );
				PartC[i * 3] = new Vector4( min( min( e.x, e.y ), e.z ), 0f, 1f, friction );
				PartC[i * 3 + 1] = new Vector4( e - new Vector3( Kv51, Kv51, Kv51 ), Kv51 );
				PartC[i * 3 + 2] = new Vector4( e, 0f );
				PartInertia[i] = new Vector4( BoxUnit( e ) * m, m );
			}
			else
			{
				PartC[i * 3] = new Vector4( rad, half, 0f, friction );
				PartC[i * 3 + 1] = new Vector4( 0f, half, 0f, rad );
				PartC[i * 3 + 2] = new Vector4( rad, half + rad, rad, 0f );
				PartInertia[i] = new Vector4( CapsuleUnit( rad, 2f * half ) * m, m );
			}
		}
		// joints: the rage frames (centred on the limits' mid) as JointConst rows, pivots, kind and limits
		for ( int j = 0; j < Joints; j++ )
		{
			int o = j * JCF;
			var pm = Dm.RowsFromQuat( Dm.QNorm( JointRead( j, 0 ) ) );
			var cm = Dm.RowsFromQuat( Dm.QNorm( JointRead( j, 1 ) ) );
			var l12 = JointRead( j, 2 );
			var tw = JointRead( j, 3 );
			var tq = JointRead( j, 4 );
			bool hinge = (((int)tw.z) & 1) != 0;
			JC[o] = new Vector4( pm.r0, 0f ); JC[o + 1] = new Vector4( pm.r1, 0f ); JC[o + 2] = new Vector4( pm.r2, 0f );
			JC[o + 3] = new Vector4( cm.r0, 0f ); JC[o + 4] = new Vector4( cm.r1, 0f ); JC[o + 5] = new Vector4( cm.r2, 0f );
			JC[o + 6] = new Vector4( JointRead( j, 5 ).xyz, 0f );
			JC[o + 7] = new Vector4( JointRead( j, 6 ).xyz, 0f );
			// Joint::new with a Rigid: a ball's limits are half widths about the centred frame, a hinge's (lo, hi)
			if ( hinge ) JC[o + 8] = new Vector4( 1f, l12.x, l12.y, 0f );
			else JC[o + 8] = new Vector4( 0f, (l12.y - l12.x) * 0.5f, (l12.w - l12.z) * 0.5f, (tw.y - tw.x) * 0.5f );
			JC[o + 9] = new Vector4( tw.w, tq.x, 0f, 0f );
		}
		// self pairs (the asset's SELF list): not parent and child, not touching in the bind pose
		int n = 0;
		for ( int a = 0; a < Parts; a++ )
			for ( int c = a + 1; c < Parts; c++ )
			{
				if ( ParentOf( a ) == c || ParentOf( c ) == a ) continue;
				Vector3 ca, cc, da, dc;
				BindCapsule( a, out ca, out da );
				BindCapsule( c, out cc, out dc );
				Vector3 pa, pc;
				Dm.Nearest( ca - da, ca + da, cc - dc, cc + dc, out pa, out pc );
				if ( length( pa - pc ) < Rec[a * 6].x + Rec[c * 6].x + 0.012f ) continue;
				if ( n < MaxPairs ) { PairList[n] = a | (c << 8); n++; }
			}
		PairCount = n;
		BuildReady = 1;
	}

	/// <summary>Part i's capsule in the bind pose (forward kinematics over the records from the pelvis at the origin).</summary>
	void BindCapsule( int i, out Vector3 centre, out Vector3 halfAxis )
	{
		var x = Vector3.Zero;
		var q = QIdentity();
		int c0 = i, c1 = -1, c2 = -1, c3 = -1, c4 = -1, c5 = -1, c6 = -1, c7 = -1;
		int p = ParentOf( i );
		if ( p >= 0 ) { c1 = c0; c0 = p; p = ParentOf( p ); }
		if ( p >= 0 ) { c2 = c1; c1 = c0; c0 = p; p = ParentOf( p ); }
		if ( p >= 0 ) { c3 = c2; c2 = c1; c1 = c0; c0 = p; p = ParentOf( p ); }
		if ( p >= 0 ) { c4 = c3; c3 = c2; c2 = c1; c1 = c0; c0 = p; p = ParentOf( p ); }
		if ( p >= 0 ) { c5 = c4; c4 = c3; c3 = c2; c2 = c1; c1 = c0; c0 = p; p = ParentOf( p ); }
		if ( p >= 0 ) { c6 = c5; c5 = c4; c4 = c3; c3 = c2; c2 = c1; c1 = c0; c0 = p; p = ParentOf( p ); }
		if ( p >= 0 ) { c7 = c6; c6 = c5; c5 = c4; c4 = c3; c3 = c2; c2 = c1; c1 = c0; c0 = p; }
		for ( int s = 1; s < 8; s++ )
		{
			int c = s == 1 ? c1 : s == 2 ? c2 : s == 3 ? c3 : s == 4 ? c4 : s == 5 ? c5 : s == 6 ? c6 : c7;
			if ( c < 0 ) break;
			var qc = Dm.QNorm( Dm.QMul( q, Rec[c * 6 + 5] ) );
			x = x + Dm.QRot( q, Rec[c * 6 + 1].xyz ) - Dm.QRot( qc, Rec[c * 6 + 2].xyz );
			q = qc;
		}
		centre = x;
		halfAxis = Dm.QRot( q, AxisY() ) * Rec[i * 6].y;
	}

	// ======================================================================================================================
	// lifecycle and messages
	protected override void OnFixedUpdate()
	{
		if ( BuildReady == 0 ) MakeBuild();
		var body = PlanetSpace.SceneBody();
		if ( Spawned == 0 && body.IsValid() && BuildReady != 0 )
		{
			Spawned = 1;
			int n = Math.Clamp( SpawnCount, 0, MaxRagdolls );
			int columns = max( (int)ceil( sqrt( (float)n ) ), 1 );
			for ( int k = 0; k < n; k++ )
			{
				var at = SpawnChart + new Vector3( (k % columns - (columns - 1) * 0.5f) * 1.3f, 0f, (k / columns) * 1.3f );
				float floor = max( WalkableDeck.GroundOn( body, new Vector2( at.x, at.z ), SpawnChart.y + 100f ), SpawnChart.y );
				Place( new Vector3( at.x, floor, at.z ), SpawnYaw );
			}
		}
		SnapCount = Count * Parts;
		CameraChart = PlanetSpace.CameraLocal();
		GameObject.CurvedBounds = true;
	}

	/// <summary>Stands a ragdoll in the bind pose at the chart point, feet at chart.y, facing yaw (radians about +Y).</summary>
	[Message]
	public void Spawn( Vector3 chart, float yaw ) => Place( chart, yaw );

	/// <summary>Somebody placed (a RagdollFigure with no ragdoll, the skin's figure number figure) becomes ragdoll
	/// ragdoll, as they are: every part where the skin last drew its bone, about the anchor they stand or sit at. A
	/// part with no bone of its own keeps its place by the part that has one, as it has it in the bind pose.</summary>
	[Message]
	public void Fall( int ragdoll, int figure, Vector3 anchor, Vector4 turn )
	{
		if ( BuildReady == 0 ) MakeBuild();
		var skin = Scene.First<RagdollSkin>();
		if ( BuildReady == 0 || !skin.IsValid() || ragdoll < 0 || ragdoll >= MaxRagdolls || Alive[ragdoll] != 0 ) return;
		if ( ragdoll >= Count ) Count = ragdoll + 1;
		Stand( ragdoll, anchor, 0f );
		int b = ragdoll * Parts;
		// (the bind pose just stood up, kept a moment in the parts' pending force and torque)
		for ( int i = 0; i < Parts; i++ ) { PendF[b + i] = PartPosition[b + i]; PendT[b + i] = PartRotation[b + i]; }
		float low = 1e9f;
		for ( int i = 0; i < Parts; i++ )
		{
			int own = skin.PartOwn( i );
			var at = anchor + Dm.QRot( turn, skin.PartAt( figure, i ) );
			var q = Dm.QNorm( Dm.QMul( turn, skin.PartTurn( figure, i ) ) );
			if ( own != i )
			{
				var carried = Dm.QNorm( Dm.QMul( q, Dm.QConj( PendT[b + own] ) ) );
				at += Dm.QRot( carried, PendF[b + i].xyz - PendF[b + own].xyz );
				q = Dm.QNorm( Dm.QMul( carried, PendT[b + i] ) );
			}
			PartPosition[b + i] = new Vector4( at, 0f );
			PartRotation[b + i] = q;
			low = min( low, at.y );
		}
		for ( int i = 0; i < Parts; i++ ) { PendF[b + i] = Vector4.Zero; PendT[b + i] = Vector4.Zero; }
		HoldFloor[ragdoll] = -1e9f;
		FellTick[ragdoll] = Time.Tick + 1;
		Bounds[ragdoll] = new Vector4( anchor + new Vector3( 0f, 0.9f, 0f ), 1.4f );
	}

	void Place( Vector3 chart, float yaw )
	{
		if ( BuildReady == 0 ) MakeBuild();
		if ( BuildReady == 0 ) return;
		int r = -1;
		for ( int k = 0; k < Count; k++ ) if ( Alive[k] == 0 ) { r = k; break; }
		if ( r < 0 ) { if ( Count >= MaxRagdolls ) return; r = Count; Count++; }
		Stand( r, chart, yaw );
	}

	void Stand( int r, Vector3 chart, float yaw )
	{
		int b = r * Parts;
		var qy = QFromRotVec( new Vector3( 0f, yaw, 0f ) );
		PartPosition[b] = new Vector4( chart, 0f );
		PartRotation[b] = qy;
		float minY = 1e9f;
		for ( int i = 0; i < Parts; i++ )
		{
			var r0 = Rec[i * 6];
			int p = (int)r0.w;
			if ( p >= 0 )
			{
				var qp = PartRotation[b + p];
				var qc = Dm.QNorm( Dm.QMul( qp, Rec[i * 6 + 5] ) );
				PartRotation[b + i] = qc;
				PartPosition[b + i] = new Vector4( PartPosition[b + p].xyz + Dm.QRot( qp, Rec[i * 6 + 1].xyz ) - Dm.QRot( qc, Rec[i * 6 + 2].xyz ), 0f );
			}
			var axis = Dm.QRot( PartRotation[b + i], AxisY() );
			float low = IsBox( i ) ? PartPosition[b + i].y - abs( axis.y ) * PartC[i * 3 + 2].y - PartC[i * 3 + 2].z : PartPosition[b + i].y - abs( axis.y ) * r0.y - r0.x;
			minY = min( minY, low );
			PartVelocity[b + i] = Vector4.Zero;
			PartAngular[b + i] = Vector4.Zero;
			PendF[b + i] = Vector4.Zero;
			PendT[b + i] = Vector4.Zero;
			RageVo[b + i] = Vector4.Zero;
			SeenX[b + i] = Vector4.Zero;
			Touch[b + i] = 0;
			Hit[b + i] = Vector4.Zero;
			for ( int s = 0; s < 2; s++ ) { TracedA[(b + i) * 2 + s] = new Vector4( 0f, 0f, 0f, 1e9f ); TracedB[(b + i) * 2 + s] = Vector4.Zero; }
		}
		float lift = chart.y + 0.005f - minY;
		for ( int i = 0; i < Parts; i++ ) PartPosition[b + i] = new Vector4( PartPosition[b + i].xyz + new Vector3( 0f, lift, 0f ), 0f );
		for ( int j = 0; j < Joints; j++ ) { JS[r * Joints + j] = Vector4.Zero; HingeB[r * Joints + j] = Vector4.Zero; JointTorque[r * Joints + j] = Vector4.Zero; }
		for ( int l = 0; l < HeldLists; l++ ) HN[r * HeldLists + l] = 0;
		for ( int s = 0; s < MaxPairSlots; s++ ) PairKey[r * MaxPairSlots + s] = 0;
		for ( int g = 0; g < MaxGrips; g++ ) GA[r * MaxGrips + g] = Vector4.Zero;
		Mode[r] = 1;
		FellTick[r] = 0;
		Lain[r] = 0;
		Still0[r] = Ki189 - 2;
		Still1[r] = Ki127 - 2;
		Asleep[r] = 0;
		Wake[r] = 1;
		ON[r] = 0;
		SettleTick[r] = -1;
		JitterSpeed[r] = 0f;
		HoldFloor[r] = chart.y;
		SpawnTick[r] = Time.Tick;
		Bounds[r] = new Vector4( chart + new Vector3( 0f, 0.9f, 0f ), 1.2f );
		Alive[r] = 1;
	}

	[Message]
	public void Kill( int ragdoll )
	{
		if ( ragdoll < 0 || ragdoll >= Count ) return;
		Alive[ragdoll] = 0;
		for ( int g = 0; g < MaxGrips; g++ ) GA[ragdoll * MaxGrips + g] = Vector4.Zero;
	}

	/// <summary>ragdoll::impulse: an impulse (N.s) at a chart point on part k, applied at the next step.</summary>
	void AddPending( int ragdoll, int part, Vector3 at, Vector3 impulse, Vector3 angular )
	{
		int gi = ragdoll * Parts + part;
		PendF[gi] = new Vector4( PendF[gi].xyz + impulse, 1f );
		PendT[gi] = new Vector4( PendT[gi].xyz + cross( at, impulse ) + angular, 0f );
		WakeUp( ragdoll );
	}
	/// <summary>Ragdoll::wake: mode 1, not asleep (the stillness counters keep counting).</summary>
	void WakeUp( int r ) { Mode[r] = 1; Asleep[r] = 0; Wake[r] = 1; }

	/// <summary>An impulse (N.s) at the part's centre.</summary>
	[Message]
	public void AddImpulse( int ragdoll, int part, Vector3 impulse )
	{
		if ( ragdoll < 0 || ragdoll >= Count || part < 0 || part >= Parts ) return;
		AddPending( ragdoll, part, PartPosition[ragdoll * Parts + part].xyz, impulse, Vector3.Zero );
	}

	/// <summary>ragdoll::impulse: an impulse at a chart point of part k.</summary>
	[Message]
	public void ImpulseAt( int ragdoll, int part, Vector3 chartPoint, Vector3 impulse )
	{
		if ( ragdoll < 0 || ragdoll >= Count || part < 0 || part >= Parts ) return;
		AddPending( ragdoll, part, chartPoint, impulse, Vector3.Zero );
	}

	/// <summary>ragdoll::push: an impulse at a chart point on the nearest part.</summary>
	[Message]
	public void Push( int ragdoll, Vector3 chartPoint, Vector3 impulse )
	{
		if ( ragdoll < 0 || ragdoll >= Count ) return;
		AddPending( ragdoll, NearestPart( ragdoll, chartPoint ), chartPoint, impulse, Vector3.Zero );
	}

	/// <summary>ragdoll::equalized_impulse: the impulse scaled toward the part's share of the mean part mass.</summary>
	[Message]
	public void EqualizedImpulse( int ragdoll, int part, Vector3 impulse, float equalize )
	{
		if ( ragdoll < 0 || ragdoll >= Count || part < 0 || part >= Parts ) return;
		float mean = TotalMass() / Parts;
		float s = 1f - equalize + equalize * PartMass[part] / mean;
		AddPending( ragdoll, part, PartPosition[ragdoll * Parts + part].xyz, impulse * s, Vector3.Zero );
	}

	/// <summary>ragdoll::spin: an angular impulse that changes part k's spin by w (its inertia tensor times w).</summary>
	[Message]
	public void Spin( int ragdoll, int part, Vector3 w )
	{
		if ( ragdoll < 0 || ragdoll >= Count || part < 0 || part >= Parts ) return;
		var q = PartRotation[ragdoll * Parts + part];
		var local = Dm.QRot( Dm.QConj( q ), w ) * PartInertia[part].xyz;
		AddPending( ragdoll, part, PartPosition[ragdoll * Parts + part].xyz, Vector3.Zero, Dm.QRot( q, local ) );
	}

	/// <summary>ragdoll::kick: every part's velocity changes by v.</summary>
	[Message]
	public void Kick( int ragdoll, Vector3 v )
	{
		if ( ragdoll < 0 || ragdoll >= Count ) return;
		for ( int i = 0; i < Parts; i++ ) PartVelocity[ragdoll * Parts + i] = new Vector4( PartVelocity[ragdoll * Parts + i].xyz + v, 0f );
		WakeUp( ragdoll );
	}

	/// <summary>A blast: every part within radius of the chart point gets an impulse away from it, impulseAtCentre N.s
	/// falling off as (1 - d / radius)^2.</summary>
	[Message]
	public void Blast( Vector3 chart, float radius, float impulseAtCentre )
	{
		if ( radius <= 0f ) return;
		for ( int r = 0; r < Count; r++ )
		{
			if ( Alive[r] == 0 ) continue;
			var bound = Bounds[r];
			if ( length( bound.xyz - chart ) > radius + bound.w ) continue;
			for ( int i = 0; i < Parts; i++ )
			{
				int gi = r * Parts + i;
				var d = PartPosition[gi].xyz - chart;
				float dist = length( d );
				if ( dist >= radius ) continue;
				var dir = dist > 1e-4f ? d * (1f / dist) : AxisY();
				float fall = 1f - dist / radius;
				AddPending( r, i, PartPosition[gi].xyz, (dir + AxisY() * 0.35f).Normal * (impulseAtCentre * fall * fall), Vector3.Zero );
			}
		}
	}

	/// <summary>A grip (Delirium's grips: a pinned point) from the part's centre to a chart point; call it every tick to
	/// move the point. strength (N) breaks it when its impulse passes strength x h; 0 never.</summary>
	[Message]
	public void Attach( int ragdoll, int part, Vector3 chartPoint, float strength )
	{
		if ( ragdoll < 0 || ragdoll >= Count || part < 0 || part >= Parts ) return;
		int g = FindGrip( ragdoll, part, 1 );
		if ( g < 0 ) g = FindGrip( ragdoll, -1, 0 );
		if ( g < 0 ) return;
		int gi = ragdoll * MaxGrips + g;
		GA[gi] = new Vector4( (float)part, 1f, strength, 0f );
		GB[gi] = Vector4.Zero;
		GC[gi] = new Vector4( chartPoint, 0f );
		WakeUp( ragdoll );
	}

	/// <summary>Joins a part where it is to another ragdoll's part (ragdoll::join with the other part as the moving
	/// body), on both ragdolls.</summary>
	[Message]
	public void AttachTo( int ragdoll, int part, int otherRagdoll, int otherPart )
	{
		if ( ragdoll < 0 || ragdoll >= Count || part < 0 || part >= Parts ) return;
		if ( otherRagdoll < 0 || otherRagdoll >= Count || otherPart < 0 || otherPart >= Parts || otherRagdoll == ragdoll ) return;
		JoinOne( ragdoll, part, otherRagdoll, otherPart );
		JoinOne( otherRagdoll, otherPart, ragdoll, part );
	}

	void JoinOne( int r, int part, int o, int op )
	{
		int g = FindJoin( r, part, o, op );
		if ( g < 0 ) g = FindGrip( r, -1, 0 );
		if ( g < 0 ) return;
		int gi = r * MaxGrips + g;
		int mi = r * Parts + part, oi = o * Parts + op;
		var at = PartPosition[mi].xyz;
		GA[gi] = new Vector4( (float)part, 2f, BreakForce, 0f );
		GB[gi] = Vector4.Zero;
		GC[gi] = new Vector4( Dm.QRot( Dm.QConj( PartRotation[oi] ), at - PartPosition[oi].xyz ), 0f );
		GD[gi] = new Vector4( (float)o, (float)op, 0f, 0f );
		WakeUp( r );
	}

	int FindGrip( int r, int part, int kind )
	{
		for ( int g = 0; g < MaxGrips; g++ )
		{
			var a = GA[r * MaxGrips + g];
			if ( kind == 0 && a.y < 0.5f ) return g;
			if ( kind != 0 && (int)round( a.y ) == kind && (int)round( a.x ) == part ) return g;
		}
		return -1;
	}
	int FindJoin( int r, int part, int o, int op )
	{
		for ( int g = 0; g < MaxGrips; g++ )
		{
			var a = GA[r * MaxGrips + g];
			var d = GD[r * MaxGrips + g];
			if ( (int)round( a.y ) == 2 && (int)round( a.x ) == part && (int)round( d.x ) == o && (int)round( d.y ) == op ) return g;
		}
		return -1;
	}

	/// <summary>ragdoll::release: drops the part's grips and joins (and the other side of each join).</summary>
	[Message]
	public void Detach( int ragdoll, int part )
	{
		if ( ragdoll < 0 || ragdoll >= Count || part < 0 || part >= Parts ) return;
		for ( int g = 0; g < MaxGrips; g++ )
		{
			int gi = ragdoll * MaxGrips + g;
			var a = GA[gi];
			if ( a.y < 0.5f || (int)round( a.x ) != part ) continue;
			if ( (int)round( a.y ) == 2 )
			{
				var d = GD[gi];
				int o = (int)round( d.x ), op = (int)round( d.y );
				int back = o >= 0 && o < Count ? FindJoin( o, op, ragdoll, part ) : -1;
				if ( back >= 0 ) GA[o * MaxGrips + back] = Vector4.Zero;
				if ( o >= 0 && o < Count ) WakeUp( o );
			}
			GA[gi] = Vector4.Zero;
		}
		WakeUp( ragdoll );
	}

	// ======================================================================================================================
	// reads for gameplay and the balancer (they run on the reader's thread)
	public float TotalMass() { float m = 0f; for ( int i = 0; i < Parts; i++ ) m += PartMass[i]; return m; }

	/// <summary>ragdoll::com: the centre of mass xyz and the mass w.</summary>
	public Vector4 Com( int r )
	{
		float m = 0f; var x = Vector3.Zero;
		for ( int i = 0; i < Parts; i++ ) { m += PartMass[i]; x += PartPosition[r * Parts + i].xyz * PartMass[i]; }
		return new Vector4( x * (1f / m), m );
	}
	public Vector3 ComVelocity( int r )
	{
		float m = 0f; var v = Vector3.Zero;
		for ( int i = 0; i < Parts; i++ ) { m += PartMass[i]; v += PartVelocity[r * Parts + i].xyz * PartMass[i]; }
		return v * (1f / m);
	}
	/// <summary>ragdoll::kinetic: the kinetic energy per kilogram.</summary>
	public float Kinetic( int r )
	{
		float e = 0f, mass = 0f;
		for ( int i = 0; i < Parts; i++ )
		{
			var v = PartVelocity[r * Parts + i].xyz; var w = PartAngular[r * Parts + i].xyz; var ii = PartInertia[i];
			e += dot( v, v ) * PartMass[i] * 0.5f;
			e += dot( w, w ) * ((ii.z + ii.y + ii.x) * Kv579) * 0.5f;
			mass += PartMass[i];
		}
		return e / mass;
	}
	/// <summary>rigid::pos: joint j's pivot in the chart (from its child).</summary>
	public Vector3 JointPosition( int r, int j )
	{
		int c = r * Parts + j + 1;
		return PartPosition[c].xyz + Dm.QRot( PartRotation[c], JC[j * JCF + 7].xyz );
	}
	/// <summary>The angles the drive reads (muscles' `at`): ball (theta cos, theta sin, twist) of rigid::swing3 about the
	/// centred frames (raw = natural - mid), hinge (rigid::hinge, 0, 0).</summary>
	public Vector3 JointRaw( int r, int j )
	{
		int c = j + 1, p = ParentOf( c );
		var jk = new JointK();
		int o = j * JCF;
		jk.pm = Dm.M( JC[o].xyz, JC[o + 1].xyz, JC[o + 2].xyz );
		jk.cm = Dm.M( JC[o + 3].xyz, JC[o + 4].xyz, JC[o + 5].xyz );
		jk.pa = JC[o + 6].xyz; jk.ca = JC[o + 7].xyz;
		var pl = new Link6(); pl.r = Dm.RowsFromQuat( PartRotation[r * Parts + p] ); pl.d = PartPosition[r * Parts + p].xyz;
		var cl = new Link6(); cl.r = Dm.RowsFromQuat( PartRotation[r * Parts + c] ); cl.d = PartPosition[r * Parts + c].xyz;
		if ( JC[o + 8].x > 0.5f ) return new Vector3( Dm.Hinge( jk, pl, cl ), 0f, 0f );
		var st = Dm.Swing3( jk, pl, cl );
		float cs = dot( st.s, Dm.Col1( st.pr ) ), sn = -dot( st.s, Dm.Col0( st.pr ) );
		return new Vector3( st.theta * cs, st.theta * sn, st.twist );
	}
	/// <summary>Part k's world contact points this step (Delirium's held count).</summary>
	public int ContactCount( int r, int k ) => HN[r * HeldLists + k];
	public bool Sleeping( int r ) => Asleep[r] != 0;

	int NearestPart( int r, Vector3 at )
	{
		int best = 0; float bd = 1e30f;
		for ( int i = 0; i < Parts; i++ )
		{
			int gi = r * Parts + i;
			var axis = Dm.QRot( PartRotation[gi], AxisY() );
			float half = PartC[i * 3].y;
			float s = clamp( dot( at - PartPosition[gi].xyz, axis ), -half, half );
			float d = length( PartPosition[gi].xyz + axis * s - at ) - PartC[i * 3].x;
			if ( d < bd ) { bd = d; best = i; }
		}
		return best;
	}

	/// <summary>The nearest capsule along a chart-space ray: x the distance, y the ragdoll, z the part; or (maxDistance, -1, -1).</summary>
	public Vector3 Pick( Vector3 eye, Vector3 direction, float maxDistance )
	{
		var d = direction.Normal;
		float best = maxDistance;
		int bestR = -1, bestP = -1;
		var skin = Scene.First<RagdollSkin>();
		for ( int r = 0; r < Count; r++ )
		{
			if ( Alive[r] == 0 ) continue;
			// somebody standing in a pose of the skin's is hit where they are seen
			bool shown = skin.IsValid() && skin.ShownOn[r] != 0;
			var bound = Bounds[r];
			var toB = bound.xyz - eye;
			float along = dot( toB, d );
			if ( along < -bound.w || along - bound.w > best ) continue;
			if ( length( toB - d * along ) > bound.w ) continue;
			for ( int i = 0; i < Parts; i++ )
			{
				int gi = r * Parts + i;
				var r0 = Rec[i * 6];
				var at = shown ? skin.ShownPosition[gi].xyz : PartPosition[gi].xyz;
				var axis = Dm.QRot( shown ? skin.ShownRotation[gi] : PartRotation[gi], AxisY() ) * r0.y;
				float t = RayCapsule( eye, d, at - axis, at + axis, r0.x );
				if ( t >= 0f && t < best ) { best = t; bestR = r; bestP = i; }
			}
		}
		return new Vector3( best, (float)bestR, (float)bestP );
	}

	static float RayCapsule( Vector3 ro, Vector3 rd, Vector3 pa, Vector3 pb, float ra )
	{
		var ba = pb - pa;
		var oa = ro - pa;
		float baba = dot( ba, ba ), bard = dot( ba, rd ), baoa = dot( ba, oa ), rdoa = dot( rd, oa ), oaoa = dot( oa, oa );
		float a = baba - bard * bard, b = baba * rdoa - baoa * bard, c = baba * oaoa - baoa * baoa - ra * ra * baba;
		float h = b * b - a * c;
		if ( h >= 0f && a > 1e-9f )
		{
			float t = (-b - sqrt( h )) / a;
			float y = baoa + t * bard;
			if ( y > 0f && y < baba && t > 0f ) return t;
			var oc = y <= 0f ? oa : ro - pb;
			b = dot( rd, oc );
			c = dot( oc, oc ) - ra * ra;
			h = b * b - c;
			if ( h > 0f ) { float tc = -b - sqrt( h ); if ( tc > 0f ) return tc; }
		}
		return -1f;
	}

	// ======================================================================================================================
	// kernels, in order every tick: the grid is cleared, every ragdoll is snapshotted and binned, then stepped
	[Kernel( Threads = GridCells, Local = 64, Stage = KernelStage.Tick, Count = nameof( GridClear ) )]
	void ClearGrid( uint id ) => GridCount[(int)id] = 0;

	[Kernel( Threads = MaxRagdolls * Parts, Local = 64, Stage = KernelStage.Tick, Count = nameof( SnapCount ) )]
	void Snapshot( uint id )
	{
		int gi = (int)id;
		SnapPosition[gi] = PartPosition[gi];
		SnapRotation[gi] = PartRotation[gi];
		SnapVelocity[gi] = PartVelocity[gi];
		SnapAngular[gi] = PartAngular[gi];
	}

	static int CellOf( int cx, int cz ) => (int)(((uint)cx * 73856093u) ^ ((uint)cz * 19349663u)) & (GridCells - 1);

	[Kernel( Threads = MaxRagdolls, Local = 64, Stage = KernelStage.Tick, Count = nameof( Count ) )]
	void Bin( uint id )
	{
		int r = (int)id;
		if ( r >= Count || Alive[r] == 0 ) return;
		int b = r * Parts;
		var centre = Vector3.Zero;
		for ( int i = 0; i < Parts; i++ ) centre += SnapPosition[b + i].xyz;
		centre *= 1f / Parts;
		float radius = 0f;
		for ( int i = 0; i < Parts; i++ ) radius = max( radius, length( SnapPosition[b + i].xyz - centre ) + Rec[i * 6].y + Rec[i * 6].x );
		Bounds[r] = new Vector4( centre, radius );
		float pad = radius + 0.3f;
		int x0 = (int)floor( (centre.x - pad) / GridCell ), x1 = (int)floor( (centre.x + pad) / GridCell );
		int z0 = (int)floor( (centre.z - pad) / GridCell ), z1 = (int)floor( (centre.z + pad) / GridCell );
		for ( int cz = z0; cz <= z1 && cz <= z0 + 2; cz++ )
			for ( int cx = x0; cx <= x1 && cx <= x0 + 2; cx++ )
			{
				int cell = CellOf( cx, cz );
				int slot = Atomic.Add( ref GridCount[cell], 1 );
				if ( slot < GridSlots ) GridSlot[cell * GridSlots + slot] = r;
			}
	}

	bool HasGrips( int r )
	{
		for ( int g = 0; g < MaxGrips; g++ ) if ( GA[r * MaxGrips + g].y > 0.5f ) return true;
		return false;
	}
	/// <summary>The brain constrains a part (constrain()), or teleports one (set_body) when withSet.</summary>
	bool BrainHolds( int r, RagdollBrain brain, bool withSet )
	{
		for ( int i = 0; i < Parts; i++ )
		{
			if ( brain.PartConstrainOn[r * Parts + i] != 0 ) return true;
			if ( withSet && brain.PartSetBody[(r * Parts + i) * 4].w > 0.5f ) return true;
		}
		return false;
	}
	bool HasPending( int r )
	{
		for ( int i = 0; i < Parts; i++ ) if ( PendF[r * Parts + i].w > 0.5f ) return true;
		return false;
	}

	/// <summary>The world under every part, one lane per part (Delirium gathers the world per part serially inside the
	/// step; here 21 lanes trace at once): the ground plane under the centre, a ray down from each capsule end (cached
	/// for slow parts), one along the velocity (CCD), into WP / WV for the step's contacts. Any traced end that found
	/// the world ends the spawn's hold floor (HoldHit, read by the step).</summary>
	[Buffer( MaxRagdolls )] uint[] HoldHit;
	[Kernel( Threads = MaxRagdolls * Parts, Local = 64, Stage = KernelStage.Tick, Count = nameof( SnapCount ) )]
	void GatherWorld( uint id )
	{
		int gi = (int)id;
		int r = gi / Parts, i = gi % Parts;
		if ( r >= Count || Alive[r] == 0 || BuildReady == 0 ) return;
		var body = PlanetSpace.SceneBody();
		bool flat = PlanetSpace.FlatWorld();
		float dt = Time.Delta;
		bool traced = Scene.RayTracing;
		var frame = PlanetSpace.Frame();
		var pelvis = SnapPosition[r * Parts].xyz;
		var ex = new Vector3( 1f, 0f, 0f ); var ey = AxisY(); var ez = new Vector3( 0f, 0f, 1f );
		if ( traced )
		{
			ex = PlanetSpace.DirectionToWorldIn( frame, pelvis, ex ).Normal;
			ey = PlanetSpace.DirectionToWorldIn( frame, pelvis, ey ).Normal;
			ez = PlanetSpace.DirectionToWorldIn( frame, pelvis, ez ).Normal;
		}
		// no moving deck here (the island's starfighter): nothing carries a standing ragdoll along
		bool shipMoving = false;
		uint shipEntity = 0u;
		var shipPos = Vector3.Zero; var shipVel = Vector3.Zero;
		float hold = Time.Tick - SpawnTick[r] > 180 ? -1e9f : HoldFloor[r];
		var x = SnapPosition[gi].xyz;
		var R = Dm.RowsFromQuat( Dm.QNorm( SnapRotation[gi] ) );
		var axis = Dm.Col1( R );
		var bh = PartC[i * 3 + 2].xyz;
		float ext = abs( R.r1.x ) * bh.x + abs( R.r1.y ) * bh.y + abs( R.r1.z ) * bh.z;
		var v = SnapVelocity[gi].xyz;
		// the ground plane under the part's centre: the terrain, decks and caves with the local slope (a height field:
		// three cheap samples), or in a flat world one ray down into the ray scene (its normal is the slope)
		float hg; Vector3 nG;
		if ( flat )
		{
			var fromG = new Vector3( x.x, x.y - ext + 0.6f, x.z );
			var hitG = Scene.Trace( Isl.ToSbox( fromG ), Isl.DirToSbox( new Vector3( 0f, -1f, 0f ) ), 80f / Isl.Inch );
			hg = hitG.Hit ? Isl.FromSbox( hitG.Position ).y : -1000f;
			nG = hitG.Hit ? Isl.DirFromSbox( hitG.Normal ).Normal : AxisY();
			if ( nG.y < 0f ) nG = nG * -1f;
		}
		else
		{
			float g0 = WalkableDeck.GroundOn( body, new Vector2( x.x, x.z ), x.y - ext );
			float gx = WalkableDeck.GroundOn( body, new Vector2( x.x + 0.3f, x.z ), x.y - ext );
			float gz = WalkableDeck.GroundOn( body, new Vector2( x.x, x.z + 0.3f ), x.y - ext );
			nG = normalize( new Vector3( -(gx - g0) / 0.3f, 1f, -(gz - g0) / 0.3f ) );
			hg = g0;
		}
		if ( hold > hg ) { hg = hold; nG = AxisY(); }
		WP[gi * MaxPlanes] = new Vector4( nG, dot( nG, new Vector3( x.x, hg, x.z ) ) );
		WV[gi * MaxPlanes] = new Vector4( 0f, 0f, 0f, 1f );
		WV[gi * MaxPlanes + 1] = Vector4.Zero;
		WV[gi * MaxPlanes + 2] = Vector4.Zero;
		if ( !traced ) return;
		// the ray scene: a ray down from above each end (cached for slow parts), one along the velocity (CCD)
		float sp = length( v ) + length( SnapAngular[gi].xyz ) * bh.y;
		bool slow = sp < 0.25f;
		int planes = 1;
		for ( int e = 0; e < 3; e++ )
		{
			Vector3 dir, origin;
			float len;
			int ti = gi * 2 + min( e, 1 );
			if ( e < 2 )
			{
				var end = x + axis * (e == 0 ? -bh.y : bh.y);
				bool retrace = !slow || ((Time.Tick + i * 2 + e) & 3) == 0 || shipMoving;
				if ( !retrace )
				{
					var ca = TracedA[gi * 2 + e];
					if ( ca.w < 1e8f && planes < MaxPlanes ) { WP[gi * MaxPlanes + planes] = ca; WV[gi * MaxPlanes + planes] = new Vector4( TracedB[gi * 2 + e].xyz, 1f ); planes++; }
					continue;
				}
				dir = AxisY() * -1f; origin = end + AxisY() * (bh.z + 0.1f); len = bh.z * 2f + 0.2f + max( -v.y, 0f ) * dt;
				ti = gi * 2 + e;
			}
			else
			{
				if ( sp * dt < 0.01f || length( v ) < 1e-4f ) break;
				dir = v.Normal; origin = x; len = length( v ) * dt + bh.y + 0.03f;
			}
			var worldDir = ex * dir.x + ey * dir.y + ez * dir.z;
			SceneHit hit; float from;
			bool found = TraceWorld( Isl.ToSbox( PlanetSpace.ToWorldIn( frame, origin ) ), Isl.DirToSbox( worldDir.Normal ), len / Isl.Inch, out hit, out from );
			if ( e < 2 && !found ) { TracedA[ti] = new Vector4( 0f, 0f, 0f, 1e9f ); TracedB[ti] = Vector4.Zero; }
			if ( !found ) continue;
			var nw = Isl.DirFromSbox( hit.Normal );
			var nn = normalize( new Vector3( dot( nw, ex ), dot( nw, ey ), dot( nw, ez ) ) );
			if ( dot( nn, dir ) > 0f ) nn = nn * -1f;
			var hp = origin + dir * ((from + hit.Distance) * Isl.Inch);
			var vel = Vector3.Zero;
			if ( shipMoving && (hit.Entity == shipEntity || length( hp - shipPos ) < 14f) ) vel = shipVel;
			var pl = new Vector4( nn, dot( nn, hp ) );
			if ( e < 2 ) { Atomic.Or( ref HoldHit[r], 1u ); TracedA[ti] = pl; TracedB[ti] = new Vector4( vel, 0f ); }
			// one plane per distinct surface (two rays on one street are one triangle)
			bool same = false;
			for ( int q = 1; q < planes; q++ ) { var w = WP[gi * MaxPlanes + q]; if ( dot( w.xyz, nn ) > 0.995f && abs( w.w - pl.w ) < 0.01f ) same = true; }
			if ( !same && planes < MaxPlanes ) { WP[gi * MaxPlanes + planes] = pl; WV[gi * MaxPlanes + planes] = new Vector4( vel, 1f ); planes++; }
		}
	}

	[Kernel( Threads = MaxRagdolls, Local = StepLocal, Stage = KernelStage.Tick, Count = nameof( Count ) )]
	void Step( uint id )
	{
		int r = (int)id;
		if ( r >= Count || Alive[r] == 0 || BuildReady == 0 ) return;
		ContactRec[r] = Vector4.Zero;   // nm.rs step_pre: doll.contact.clear()
		if ( Lain[r] > LainStill )
		{
			if ( !HasPending( r ) && !HasGrips( r ) && Wake[r] == 0 ) return;
			Lain[r] = 0;
		}
		int b = r * Parts;
		int sb = SB();
		float dt = Time.Delta;
		var brain = Scene.First<RagdollBrain>();
		bool hasBrain = brain.IsValid();
		float onF = hasBrain ? brain.DriveOn[r] : 0f;
		int driveOn = (int)round( onF );
		var body = PlanetSpace.SceneBody();
		// begin's early out: asleep, nothing pending, nothing moving near
		if ( Asleep[r] != 0 )
		{
			bool wake = Wake[r] != 0 || HasPending( r ) || HasGrips( r ) || driveOn != 0 || (hasBrain && BrainHolds( r, brain, true )) || Touched( r );
			if ( !wake ) return;
			Mode[r] = 1; Asleep[r] = 0;
		}
		Wake[r] = 0;
		// set_body(k, x, q, v, w): the brain's teleports, once (before the substeps)
		bool constrained = false;
		if ( hasBrain )
			for ( int i = 0; i < Parts; i++ )
			{
				if ( brain.PartConstrainOn[b + i] != 0 ) constrained = true;
				var sp = brain.PartSetBody[(b + i) * 4];
				if ( sp.w < 0.5f ) continue;
				PartPosition[b + i] = new Vector4( sp.xyz, 0f );
				PartRotation[b + i] = Dm.QNorm( brain.PartSetBody[(b + i) * 4 + 1] );
				PartVelocity[b + i] = new Vector4( brain.PartSetBody[(b + i) * 4 + 2].xyz, 0f );
				PartAngular[b + i] = new Vector4( brain.PartSetBody[(b + i) * 4 + 3].xyz, 0f );
				constrained = true;
			}
		if ( constrained && Asleep[r] != 0 ) { Mode[r] = 1; Asleep[r] = 0; }
		// the brain's impulses (stabilise's Ragdoll::impulse at the part centres): pending once, for this tick's first step
		if ( hasBrain && driveOn != 0 )
			for ( int i = 0; i < Parts; i++ )
			{
				var j = brain.PartImpulse[b + i].xyz;
				if ( dot( j, j ) <= 0f ) continue;
				PendF[b + i] = new Vector4( PendF[b + i].xyz + j, 1f );
				PendT[b + i] = new Vector4( PendT[b + i].xyz + cross( PartPosition[b + i].xyz, j ), 0f );
			}
		// nm.rs substeps(): round(dt * kv!(27) * SUBSTEPS), at most kv!(65)
		int n = Math.Clamp( (int)round( dt * Kv27 * Substeps2 ), 1, (int)Kv65 );
		float h = dt / n;
		// the working set into workgroup memory, positions relative to the root (Delirium's o)
		var o = PartPosition[b].xyz;
		SO[SL()] = new Vector4( o, 0f );
		for ( int i = 0; i < Parts; i++ )
		{
			SX[sb + i] = new Vector4( PartPosition[b + i].xyz - o, 0f );
			SetRows( sb, i, Dm.RowsFromQuat( Dm.QNorm( PartRotation[b + i] ) ) );
			SV[sb + i] = PartVelocity[b + i];
			SW[sb + i] = PartAngular[b + i];
		}
		Gather( r, sb, body, dt );
		for ( int s = 0; s < Loop.Rolled( 8 ); s++ )
		{
			if ( s >= n ) break;
			if ( Asleep[r] != 0 ) break;
			RagdollStep( r, sb, brain, hasBrain, driveOn, h, (s + 1) * h );
		}
		// and back
		var oEnd = SO[SL()].xyz;
		bool finite = true;
		for ( int i = 0; i < Parts; i++ )
		{
			var x = SX[sb + i].xyz;
			if ( !(abs( x.x ) + abs( x.y ) + abs( x.z ) < 1e6f) || !(dot( SV[sb + i].xyz, SV[sb + i].xyz ) < 1e12f) || !(dot( SW[sb + i].xyz, SW[sb + i].xyz ) < 1e12f) ) finite = false;
		}
		bool eased = FellTick[r] > 0 && Time.Tick - FellTick[r] < EaseTicks;
		if ( finite )
		{
			for ( int i = 0; i < Parts; i++ )
			{
				if ( eased )
				{
					float fast = length( SV[sb + i].xyz ), spun = length( SW[sb + i].xyz );
					float most = EaseSpeed + 2.5f * (float)(Time.Tick - FellTick[r]) / (float)EaseTicks;
					if ( fast > most ) SV[sb + i] = new Vector4( SV[sb + i].xyz * (most / fast), 0f );
					if ( spun > most * 4f ) SW[sb + i] = new Vector4( SW[sb + i].xyz * (most * 4f / spun), 0f );
				}
				PartPosition[b + i] = new Vector4( oEnd + SX[sb + i].xyz, 0f );
				PartRotation[b + i] = Dm.QuatFromRows( Rows( sb, i ) );
				PartVelocity[b + i] = new Vector4( SV[sb + i].xyz, 0f );
				PartAngular[b + i] = new Vector4( SW[sb + i].xyz, 0f );
			}
		}
		else
		{
			// end(): a non-finite step goes back to where it started, at rest
			for ( int i = 0; i < Parts; i++ ) { PartVelocity[b + i] = Vector4.Zero; PartAngular[b + i] = Vector4.Zero; }
		}
		float speed = 0f;
		int fastest = 0;
		for ( int i = 0; i < Parts; i++ )
		{
			float si = length( PartVelocity[b + i].xyz ) + length( PartAngular[b + i].xyz ) * (Rec[i * 6].y + Rec[i * 6].x);
			if ( si > speed ) { speed = si; fastest = i; }
		}
		if ( r == 0 && Time.Tick >= 0 && Time.Tick < TraceTicks )
			Trace0[Time.Tick] = new Vector4( speed, (float)fastest, length( PartVelocity[b + fastest].xyz ), length( PartAngular[b + fastest].xyz ) );
		{
			var shown = Scene.First<RagdollSkin>();
			bool dead = hasBrain && (int)brain.HealthState[r].z == RagdollBrain.HpDeadState;
			bool stood = shown.IsValid() && shown.ShownOn[r] != 0;
			// (the living only where people are placed by hand and a ragdoll is one of them who was hit: a city's cast is
			// walked about by its brain, which a step it did not get would not hear)
			var hands = Scene.First<RagdollPlay>();
			bool theirs = hasBrain && hands.IsValid() && !hands.Toys;
			Lain[r] = dead ? Lain[r] + (speed < 0.8f ? 3 : 1) : !theirs ? 0 : speed < (stood ? 0.8f : 0.4f) ? Lain[r] + (stood ? 3 : 1) : 0;
		}
		if ( SettleTick[r] >= 0 ) JitterSpeed[r] = max( JitterSpeed[r], speed );
		if ( Asleep[r] != 0 && SettleTick[r] < 0 ) SettleTick[r] = Time.Tick;
	}

	/// <summary>A sleeping ragdoll wakes when something moving reaches it (group_wake): a moving ragdoll's bounds, the starfighter.</summary>
	bool Touched( int r )
	{
		var bound = Bounds[r];
		float pad = bound.w + 0.3f;
		int x0 = (int)floor( (bound.x - pad) / GridCell ), z0 = (int)floor( (bound.z - pad) / GridCell );
		for ( int cz = z0; cz <= z0 + 2; cz++ )
			for ( int cx = x0; cx <= x0 + 2; cx++ )
			{
				int cell = CellOf( cx, cz );
				int cnt = min( GridCount[cell], GridSlots );
				for ( int k = 0; k < cnt; k++ )
				{
					int s = GridSlot[cell * GridSlots + k];
					if ( s == r ) continue;
					var other = Bounds[s];
					if ( length( other.xyz - bound.xyz ) > other.w + bound.w ) continue;
					if ( length( SnapVelocity[s * Parts].xyz ) > 0.1f ) return true;
				}
			}
		return false;
	}

	// ======================================================================================================================
	// the world: per part, the planes under it this tick (Delirium's triangles from the BVH), and the neighbours' capsules
	public const uint SkinEntityBase = 700000u;

	static bool TraceWorld( Vector3 origin, Vector3 direction, float maxDistance, out SceneHit hit, out float from )
	{
		from = 0f;
		hit = Scene.Trace( origin, direction, maxDistance );
		for ( int k = 0; k < 3; k++ )
		{
			if ( !hit.Hit ) return false;
			if ( hit.Entity < SkinEntityBase || hit.Entity >= SkinEntityBase + (uint)MaxRagdolls ) return true;
			from += hit.Distance + 0.5f;
			if ( from >= maxDistance ) return false;
			hit = Scene.Trace( origin + direction * from, direction, maxDistance - from );
		}
		return false;
	}

	void Gather( int r, int sb, PlanetBody body, float dt )
	{
		// the parts' world planes were gathered by GatherWorld (one lane per part); the hold floor ends after 180 ticks or
		// once any traced end found the world under it
		HoldFloor[r] = Time.Tick - SpawnTick[r] > 180 || HoldHit[r] != 0u ? -1e9f : HoldFloor[r];
		HoldHit[r] = 0u;
		// the neighbours' capsules (ragdoll::step's `others`) from the snapshot
		int count = 0;
		var bound = Bounds[r];
		float pad = bound.w + 0.3f;
		int x0 = (int)floor( (bound.x - pad) / GridCell ), z0 = (int)floor( (bound.z - pad) / GridCell );
		for ( int cz = z0; cz <= z0 + 2; cz++ )
			for ( int cx = x0; cx <= x0 + 2; cx++ )
			{
				int cell = CellOf( cx, cz );
				int cnt = min( GridCount[cell], GridSlots );
				for ( int k = 0; k < cnt; k++ )
				{
					int s = GridSlot[cell * GridSlots + k];
					if ( s == r || Alive[s] == 0 ) continue;
					var other = Bounds[s];
					if ( length( other.xyz - bound.xyz ) > other.w + bound.w + 0.2f ) continue;
					bool seen = false;
					for ( int m = 0; m < count; m++ ) if ( (int)round( OB[r * MaxOthers + m].w ) == s * Parts + (int)round( OV[r * MaxOthers + m].w ) ) seen = true;
					if ( seen ) continue;
					for ( int j = 0; j < Parts; j++ )
					{
						if ( count >= MaxOthers ) break;
						int gj = s * Parts + j;
						var xj = SnapPosition[gj].xyz;
						float reach = Rec[j * 6].y + Rec[j * 6].x;
						if ( length( xj - bound.xyz ) > bound.w + reach + 0.1f ) continue;
						var dj = Dm.QRot( SnapRotation[gj], AxisY() ) * Rec[j * 6].y;
						OA[r * MaxOthers + count] = new Vector4( xj - dj, Rec[j * 6].x );
						OB[r * MaxOthers + count] = new Vector4( xj + dj, (float)(s * Parts) );
						OV[r * MaxOthers + count] = new Vector4( SnapVelocity[gj].xyz, (float)j );
						count++;
					}
				}
			}
		ON[r] = count;
	}

	// ======================================================================================================================
	// artic.rs: the articulated body
	/// <summary>Artic::new over the 21 parts (parents precede children, so order = index).</summary>
	void ArticBuild( int r, int sb, bool was )
	{
		var xr = SX[sb].xyz;
		for ( int k = 0; k < Parts; k++ )
			StoreSym( FART, k, r, Dm.LinkSym( Rows( sb, k ), SX[sb + k].xyz - xr, PartMass[k], PartInertia[k].xyz ) );
		for ( int k = Parts - 1; k >= 1; k-- )
		{
			var jk = Jk( r, k - 1, was );
			int p = jk.parent;
			var art = LoadSym( FART, k, r );
			StoreSym( FIC, k, r, art );
			var rows = Rows( sb, k );
			var pv = Dm.Ldot( rows, jk.ca ) + (SX[sb + k].xyz - xr);
			Sym6 ps;
			float arm;
			if ( jk.hinge )
			{
				var a = Dm.Ldot( rows, Dm.Col2( jk.cm ) );
				var nn = cross( pv, a );
				var side = Dm.Across1( art, a, nn, jk.stiff, false, 0f );
				arm = jk.stiff == 1f ? MaxF : (jk.stiff * side.dd) / (1f - jk.stiff);
				ps = Dm.Pass1( side, art );
				SAW[SAi( FCH, k )] = new Vector4( a, 0f );
				SAW[SAi( FCH + 1, k )] = new Vector4( nn, 0f );
				SAW[SAi( FCH + 2, k )] = new Vector4( side.v0, side.c );
				SAW[SAi( FCH + 3, k )] = new Vector4( side.v1, side.dd );
			}
			else
			{
				var side3 = Dm.Across3( art, pv, jk.stiff, false, 0f, Kv5, out arm );
				ps = Dm.Pass3( side3, pv, jk.stiff, jk.mode );
				StoreM( FCH, k, r, side3.g );
				StoreM( FCH + 3, k, r, side3.h );
			}
			SAW[SAi( FJP, k )] = new Vector4( pv, arm );
			StoreSym( FPASS, k, r, ps );
			StoreSym( FART, p, r, Dm.SymAdd( LoadSym( FART, p, r ), ps ) );
		}
		for ( int k = 1; k < Parts; k++ )
		{
			var jk = Jk( r, k - 1, was );
			int p = jk.parent;
			var ir = Dm.SymNegAdd( LoadSym( FPASS, k, r ), LoadSym( FART, p, r ) );
			StoreSym( FIR, k, r, ir );
			var jp = SAW[SAi( FJP, k )];
			Sym6 outp;
			if ( jk.hinge )
			{
				var a = SAW[SAi( FCH, k )].xyz;
				var nn = SAW[SAi( FCH + 1, k )].xyz;
				float dd = SAW[SAi( FCH + 3, k )].w;
				var rest = Dm.Across1( ir, a, nn, jk.stiff, true, dd );
				outp = Dm.Pass1( rest, ir );
				SAW[SAi( FRS, k )] = new Vector4( rest.v0, rest.c );
				SAW[SAi( FRS + 1, k )] = new Vector4( rest.v1, rest.dd );
			}
			else
			{
				float unused;
				var rest3 = Dm.Across3( ir, jp.xyz, jk.stiff, true, jp.w, Kv5, out unused );
				outp = Dm.Pass3( rest3, jp.xyz, jk.stiff, jk.mode );
				StoreM( FRS, k, r, rest3.g );
				StoreM( FRS + 3, k, r, rest3.h );
			}
			StoreSym( FART, k, r, Dm.SymAdd( LoadSym( FART, k, r ), outp ) );
		}
		for ( int k = 0; k < Parts; k++ ) StoreSym( FY, k, r, Dm.Invert( LoadSym( FART, k, r ) ) );
	}

	Pair6 OwnF( int r, int k, Pair6 x ) => Dm.SymAnswer( LoadSym( FY, k, r ), x );

	/// <summary>Cache::rest: a child's velocity carried to its parent.</summary>
	Pair6 RestP( int r, int k, Pair6 x )
	{
		if ( JHinge( k - 1 ) )
		{
			var s0 = SAW[SAi( FRS, k )]; var s1 = SAW[SAi( FRS + 1, k )];
			return Dm.Project1( s0.xyz, s1.xyz, s0.w, SAW[SAi( FCH, k )].xyz, SAW[SAi( FCH + 1, k )].xyz, x );
		}
		return Dm.Project3( LoadM( FRS, k, r ), LoadM( FRS + 3, k, r ), SAW[SAi( FJP, k )].xyz, x );
	}
	/// <summary>Cache::child: a parent's velocity carried to the child.</summary>
	Pair6 ChildP( int r, int k, Pair6 x )
	{
		if ( JHinge( k - 1 ) )
		{
			var s0 = SAW[SAi( FCH + 2, k )]; var s1 = SAW[SAi( FCH + 3, k )];
			return Dm.Project1( s0.xyz, s1.xyz, s0.w, SAW[SAi( FCH, k )].xyz, SAW[SAi( FCH + 1, k )].xyz, x );
		}
		return Dm.Project3( LoadM( FCH, k, r ), LoadM( FCH + 3, k, r ), SAW[SAi( FJP, k )].xyz, x );
	}
	Pair6 BiasChildP( int r, int k, Pair6 x )
	{
		if ( JHinge( k - 1 ) )
		{
			var s0 = SAW[SAi( FCH + 2, k )]; var s1 = SAW[SAi( FCH + 3, k )];
			return Dm.Bias1( s0.xyz, s1.xyz, s0.w, SAW[SAi( FCH, k )].xyz, SAW[SAi( FCH + 1, k )].xyz, x );
		}
		return Dm.Bias3( LoadM( FCH, k, r ), LoadM( FCH + 3, k, r ), SAW[SAi( FJP, k )].xyz, x );
	}
	Pair6 BiasRestP( int r, int k, Pair6 x )
	{
		if ( JHinge( k - 1 ) )
		{
			var s0 = SAW[SAi( FRS, k )]; var s1 = SAW[SAi( FRS + 1, k )];
			return Dm.Bias1( s0.xyz, s1.xyz, s0.w, SAW[SAi( FCH, k )].xyz, SAW[SAi( FCH + 1, k )].xyz, x );
		}
		return Dm.Bias3( LoadM( FRS, k, r ), LoadM( FRS + 3, k, r ), SAW[SAi( FJP, k )].xyz, x );
	}

	/// <summary>Artic::answer: the relative angular velocity (child - parent) a torque pair t at joint k makes.</summary>
	Vector3 Answer( int r, int k, Vector3 t )
	{
		if ( k == 0 ) return OwnF( r, 0, Dm.P( Vector3.Zero, t ) ).a;
		int p = ParentOf( k );
		var yc = LoadSym( FY, k, r ); var yp = LoadSym( FY, p, r );
		var cx = Dm.P( Dm.Ldot( yc.a, t ), Dm.Ldot( yc.b, t ) );
		var np = Dm.P( Dm.Ldot( yp.a, t ) * -1f, Dm.Ldot( yp.b, t ) * -1f );
		var o1 = RestP( r, k, cx );
		var o2 = Dm.PAdd( cx, ChildP( r, k, np ) );
		return o2.a - (np.a + o1.a);
	}

	/// <summary>Artic::solve_f in place on LD (impulses in, velocities out), LP the upward scratch.</summary>
	void SolveF( int r, int sb )
	{
		for ( int k = 0; k < Parts; k++ )
		{
			var x = GetLD( sb, k );
			SetLD( sb, k, Dm.PZero( x ) ? Dm.P0() : OwnF( r, k, x ) );
			SetLP( sb, k, Dm.P0() );
		}
		for ( int k = Parts - 1; k >= 1; k-- )
		{
			var d = GetLD( sb, k );
			if ( Dm.PZero( d ) ) continue;
			var up = RestP( r, k, d );
			SetLP( sb, k, up );
			int p = ParentOf( k );
			SetLD( sb, p, Dm.PAdd( GetLD( sb, p ), up ) );
		}
		for ( int k = 1; k < Parts; k++ )
		{
			int p = ParentOf( k );
			var c = ChildP( r, k, Dm.PSub( GetLD( sb, p ), GetLP( sb, k ) ) );
			SetLD( sb, k, Dm.PAdd( GetLD( sb, k ), c ) );
		}
	}

	Pair6 RelVel( Pair6 vk, Pair6 vp ) => Dm.P( cross( vp.a, vk.a ), cross( vp.a, vk.b ) + cross( vp.b, vk.a ) );

	/// <summary>Artic::bias of the velocities in LS: the Coriolis forces into LD (LP scratch).</summary>
	void Bias( int r, int sb )
	{
		var xr = SX[sb].xyz;
		for ( int k = 0; k < Parts; k++ )
		{
			var vel = GetLS( sb, k );
			var hm = Dm.SymAnswer( Dm.LinkSym( Rows( sb, k ), SX[sb + k].xyz - xr, PartMass[k], PartInertia[k].xyz ), vel );
			SetLD( sb, k, Dm.P( cross( vel.a, hm.a ), cross( vel.a, hm.b ) + cross( vel.b, hm.a ) ) );
			SetLP( sb, k, Dm.P0() );
		}
		for ( int k = Parts - 1; k >= 1; k-- )
		{
			int p = ParentOf( k );
			var rel = RelVel( GetLS( sb, k ), GetLS( sb, p ) );
			var up = BiasChildP( r, k, Dm.PAdd( Dm.SymAnswer( LoadSym( FIC, k, r ), rel ), GetLD( sb, k ) ) );
			SetLP( sb, k, up );
			SetLD( sb, p, Dm.PAdd( GetLD( sb, p ), up ) );
		}
		for ( int k = 1; k < Parts; k++ )
		{
			int p = ParentOf( k );
			var rel = RelVel( GetLS( sb, k ), GetLS( sb, p ) );
			var hh = Dm.SymAnswer( LoadSym( FIR, k, r ), rel );
			var fp = GetLD( sb, p ); var up = GetLP( sb, k );
			var x = Dm.P( (hh.a * -1f + fp.a) - up.a, (hh.b * -1f + fp.b) - up.b );
			SetLD( sb, k, Dm.PAdd( GetLD( sb, k ), BiasRestP( r, k, x ) ) );
		}
	}

	/// <summary>Ragdoll::velocities (forces false) through Artic::velocities: the bias, then lt x h plus the pending
	/// impulses (ACC), solved; the new velocities into SV / SW.</summary>
	void VelocitiesNew( int r, int sb, float h )
	{
		var xr = SX[sb].xyz;
		var vroot = SV[sb].xyz;
		for ( int k = 0; k < Parts; k++ )
		{
			var x = SX[sb + k].xyz - xr;
			var w = SW[sb + k].xyz;
			SetLS( sb, k, Dm.P( w, (SV[sb + k].xyz - vroot) - cross( w, x ) ) );
		}
		Bias( r, sb );
		for ( int k = 0; k < Parts; k++ )
		{
			var ob = OwnF( r, k, GetLD( sb, k ) );
			var vel = GetLS( sb, k );
			SetLS( sb, k, Dm.P( vel.a + ob.a * -h, vel.b + ob.b * -h ) );
		}
		int b = r * Parts;
		for ( int k = 0; k < Parts; k++ )
			SetLD( sb, k, Dm.P( LT0[sb + k].xyz * h + ACC[(b + k) * 2].xyz, LT1[sb + k].xyz * h + ACC[(b + k) * 2 + 1].xyz ) );
		SolveF( r, sb );
		for ( int k = 0; k < Parts; k++ )
		{
			var x = SX[sb + k].xyz - xr;
			var wl = Dm.PAdd( GetLS( sb, k ), GetLD( sb, k ) );
			SV[sb + k] = new Vector4( vroot + wl.b + cross( wl.a, x ), 0f );
			SW[sb + k] = new Vector4( wl.a, 0f );
		}
	}

	// ---- artic::Lazy: impulses pushed into the tree, velocities read where needed, propagated only along the path
	void LzReset( int sb )
	{
		for ( int k = 0; k < Parts; k++ )
		{
			LD0[sb + k] = Vector4.Zero; LD1[sb + k] = Vector4.Zero; LP0[sb + k] = Vector4.Zero; LP1[sb + k] = Vector4.Zero;
			LS0[sb + k] = Vector4.Zero; LS1[sb + k] = Vector4.Zero; LF[sb + k] = 0;
		}
		LCUR[SL()] = -1;
	}
	void LzUp( int r, int sb, int c )
	{
		if ( (LF[sb + c] & 1) == 0 ) return;
		int p = ParentOf( c );
		var outp = RestP( r, c, GetLP( sb, c ) );
		SetLS( sb, c, Dm.PAdd( GetLS( sb, c ), outp ) );
		SetLD( sb, p, Dm.PAdd( GetLD( sb, p ), outp ) );
		SetLP( sb, p, Dm.PAdd( GetLP( sb, p ), outp ) );
		SetLP( sb, c, Dm.P0() );
		LF[sb + c] = LF[sb + c] & ~1;
		LF[sb + p] = LF[sb + p] | 3;
	}
	void LzDown( int r, int sb, int c )
	{
		int p = ParentOf( c );
		if ( (LF[sb + p] & 2) == 0 ) return;
		var dp = GetLD( sb, p ); var sc = GetLS( sb, c );
		if ( dp.a.x == sc.a.x && dp.a.y == sc.a.y && dp.a.z == sc.a.z && dp.b.x == sc.b.x && dp.b.y == sc.b.y && dp.b.z == sc.b.z ) return;
		var outc = ChildP( r, c, Dm.PSub( dp, sc ) );
		SetLD( sb, c, Dm.PAdd( GetLD( sb, c ), outc ) );
		SetLS( sb, c, dp );
		LF[sb + c] = LF[sb + c] | 2;
	}
	int LzWalk( int r, int sb, int target )
	{
		int c = LCUR[SL()];
		if ( c < 0 ) return -1;
		int t = target;
		var stk = new int[12];
		int ns = 0;
		for ( int it = 0; it < 24 && c != t; it++ )
		{
			if ( c > t ) { LzUp( r, sb, c ); c = ParentOf( c ); }
			else { if ( ns < 12 ) { stk[ns] = t; ns++; } t = ParentOf( t ); }
		}
		for ( int q = 11; q >= 0; q-- ) if ( q < ns ) LzDown( r, sb, stk[q] );
		return c;
	}
	void LzPush( int r, int sb, int k, Pair6 x )
	{
		var ans = OwnF( r, k, x );
		if ( LCUR[SL()] >= 0 ) LzWalk( r, sb, k );
		SetLD( sb, k, Dm.PAdd( GetLD( sb, k ), ans ) );
		SetLP( sb, k, Dm.PAdd( GetLP( sb, k ), ans ) );
		LF[sb + k] = LF[sb + k] | 3;
		LCUR[SL()] = k;
	}
	Vector3 LzAt( int r, int sb, int k, Vector3 rr, bool withBase )
	{
		LCUR[SL()] = LzWalk( r, sb, k );
		var wl = GetLD( sb, k );
		if ( withBase ) wl = Dm.PAdd( wl, GetLB( sb, k ) );
		return cross( wl.a, rr ) + wl.b;
	}
	Vector3 LzSpin( int r, int sb, int k )
	{
		LCUR[SL()] = LzWalk( r, sb, k );
		return LD0[sb + k].xyz + LB0[sb + k].xyz;
	}
	void LzSpins( int r, int sb, int c, out Vector3 wc, out Vector3 wp )
	{
		LCUR[SL()] = LzWalk( r, sb, c );
		int p = ParentOf( c );
		if ( (LF[sb + c] & 1) != 0 ) { LzUp( r, sb, c ); LCUR[SL()] = p; }
		wc = LD0[sb + c].xyz;
		wp = LD0[sb + p].xyz;
	}

	/// <summary>Artic::pair_k: the relative point response of two parts' contact points.</summary>
	Mat3R PairK( int r, int sb, int a, Vector3 ra, int c, Vector3 rc )
	{
		var o0 = Vector3.Zero; var o1 = Vector3.Zero; var o2 = Vector3.Zero;
		for ( int e = 0; e < 3; e++ )
		{
			var ev = e == 0 ? new Vector3( 1f, 0f, 0f ) : (e == 1 ? new Vector3( 0f, 1f, 0f ) : new Vector3( 0f, 0f, 1f ));
			LzReset( sb );
			LzPush( r, sb, a, Dm.P( ev, cross( ra, ev ) ) );
			var v = LzAt( r, sb, c, rc, false );
			if ( e == 0 ) o0 = v; else if ( e == 1 ) o1 = v; else o2 = v;
		}
		var o = Dm.M( o0, o1, o2 );
		var x = Dm.Cols( o );
		var w = Dm.Add( Dm.SymPoint( LoadSym( FY, a, r ), ra ), Dm.SymPoint( LoadSym( FY, c, r ), rc ) );
		return Dm.Sub( Dm.Sub( w, x ), o );
	}

	// ======================================================================================================================
	// rigid.rs: the joints, re-placed
	/// <summary>Ragdoll::rejoin: every child placed at its parent's pivot (hinges re-aligned), its velocity matched.</summary>
	void Rejoin( int r, int sb )
	{
		for ( int k = 1; k < Parts; k++ )
		{
			var jk = Jk( r, k - 1, false );
			var p = Lk( sb, jk.parent );
			var c = Lk( sb, k );
			if ( jk.hinge )
			{
				var ap = Dm.Ldot( p.r, Dm.Col2( jk.pm ) );
				c.r = Dm.RowsMul( Dm.Arc( Dm.Ldot( c.r, Dm.Col2( jk.cm ) ), ap ), c.r );
				c.w = ap * (dot( c.w, ap ) - dot( p.w, ap )) + p.w;
			}
			var at = Dm.Ldot( c.r, jk.ca );
			var pivot = Dm.Ldot( p.r, jk.pa ) + p.d;
			c.d = pivot - at;
			c.v = (cross( p.w, pivot - p.d ) + p.v) - cross( c.w, at );
			SX[sb + k] = new Vector4( c.d, 0f ); SV[sb + k] = new Vector4( c.v, 0f ); SW[sb + k] = new Vector4( c.w, 0f );
			SetRows( sb, k, c.r );
		}
	}

	/// <summary>rigid::integrate (Body::moved): x += v h, the rows turned by the exact rotation of w h.</summary>
	void Moved( int sb, int k, Vector3 v, Vector3 w, float h )
	{
		SX[sb + k] = new Vector4( SX[sb + k].xyz + v * h, 0f );
		float w2 = dot( w, w );
		if ( w2 > Kv50 )
		{
			float len = sqrt( w2 );
			float a = len * h;
			SetRows( sb, k, Dm.RowsMul( Dm.TurnRows( cos( a ), sin( a ), w * (1f / len) ), Rows( sb, k ) ) );
		}
	}

	/// <summary>Ragdoll::recentre: the origin moves to the root; returns the shift (back).</summary>
	Vector3 Recentre( int r, int sb )
	{
		var d0 = SX[sb].xyz;
		var back = d0 * -1f;
		SO[SL()] = new Vector4( SO[SL()].xyz + d0, 0f );
		for ( int k = 0; k < Parts; k++ ) SX[sb + k] = new Vector4( SX[sb + k].xyz + back, 0f );
		return back;
	}

	// ======================================================================================================================
	// ragdoll.rs muscles(), soft_limits(), limits(), limit_rows()
	static float HeldAcc( float acc, float v, float at, float to, float h ) =>
		abs( acc ) > Kv50 && !((((acc * h + v) * h + at) - to) * (at - to) >= 0f) ? 0f : acc;

	/// <summary>A torque pair on joint k: +t on the child, -t on the parent (pair() + apply()).</summary>
	void PairTorque( int sb, int k, int p, Vector3 t )
	{
		LT1[sb + k] = new Vector4( LT1[sb + k].xyz + t, 0f );
		LT1[sb + p] = new Vector4( LT1[sb + p].xyz - t, 0f );
	}

	static float SoftAccel( Vector4 sl, float at, float v )
	{
		if ( sl.w == 0f ) return 0f;
		float dir = sl.w > 0f ? 1f : -1f;
		bool vscaled = abs( sl.w ) > 1.5f;
		float err = at - sl.z;
		if ( err * dir <= 0f ) return 0f;
		float scale = vscaled ? 1f + max( v * dir, 0f ) : 1f;
		return -(sl.x * err + 2f * sl.y * sqrt( max( sl.x, 0f ) ) * v) * scale;
	}

	/// <summary>muscles() and soft_limits() on the articulated body of the step before: torques into LT1 and JointTorque.</summary>
	void Muscles( int r, int sb, RagdollBrain brain, int driveOn, float h )
	{
		for ( int j = 0; j < Joints; j++ )
		{
			int i = j + 1;
			var jk = Jk( r, j, true );
			int p = jk.parent;
			int di = r * Joints + j;
			var pl = Lk( sb, p ); var cl = Lk( sb, i );
			var total = Vector3.Zero;
			HingeB[di] = Vector4.Zero;
			if ( driveOn == 1 )
			{
				var target = brain.DriveTarget[di];
				var gain = brain.DriveGain[di];
				float s = gain.x, d = gain.y;
				float blend = target.w;
				float mostK = 1f / max( 1f - blend, Kv134 );
				if ( !jk.hinge )
				{
					var st = Dm.Swing3( jk, pl, cl );
					float cs = dot( st.s, Dm.Col1( st.pr ) ), sn = -dot( st.s, Dm.Col0( st.pr ) );
					float q = (dot( cl.w, st.across ) - dot( pl.w, st.across )) / st.k;
					float ls = dot( cl.w, st.s ) - dot( pl.w, st.s );
					float ts = (dot( cl.w, st.bis ) - dot( pl.w, st.bis )) * st.k;
					var at = new Vector3( st.theta * cs, st.theta * sn, st.twist );
					var v = new Vector3( ls * cs + q * sn, ls * sn - q * cs, ts );
					var e = target.xyz - at;
					if ( jk.twist - Kv131 >= MaxF ) e.z = e.z > Pi ? e.z - Tau : (e.z < -Pi ? e.z + Tau : e.z);
					var acc = new Vector3( HeldAcc( e.x * s - v.x * d, v.x, at.x, target.x, h ), HeldAcc( e.y * s - v.y * d, v.y, at.y, target.y, h ),
						HeldAcc( e.z * s - v.z * d, v.z, at.z, target.z, h ) );
					float sw = acc.x * cs + acc.y * sn, qw = (acc.x * sn - acc.y * cs) * st.k, tw = acc.z / st.k;
					var world = st.bis * tw + (st.across * qw + st.s * sw);
					var cols = Dm.M( Answer( r, i, new Vector3( 1f, 0f, 0f ) ), Answer( r, i, new Vector3( 0f, 1f, 0f ) ), Answer( r, i, new Vector3( 0f, 0f, 1f ) ) );
					var t = Dm.Solve3( cols, world );
					float ml = gain.z * mostK, mt = gain.w * mostK;
					float tsx = dot( t, st.s ), ta = dot( t, st.across );
					float t0 = clamp( tsx * cs + ta * sn, -ml, ml ), t1 = clamp( tsx * sn - ta * cs, -ml, ml ), t2 = clamp( dot( t, st.bis ), -mt, mt );
					var tq = st.bis * t2 + (st.across * (t0 * sn - t1 * cs) + st.s * (t0 * cs + t1 * sn));
					PairTorque( sb, i, p, tq );
					total += tq;
				}
				else
				{
					var nh = Dm.HingeAxis( jk, cl );
					float at = Dm.Hinge( jk, pl, cl ), w = dot( cl.w, nh ) - dot( pl.w, nh );
					HingeB[di] = new Vector4( w, 1f, 0f, 0f );
					float acc = HeldAcc( (0f - w) * d + (target.x - at) * s, w, at, target.x, h );
					float k = dot( nh, Answer( r, i, nh ) );
					float mt = gain.z * mostK;
					var tq = k > Kv70 ? nh * clamp( acc / k, -mt, mt ) : Vector3.Zero;
					PairTorque( sb, i, p, tq );
					total += tq;
				}
				// soft_limits()
				var s0 = brain.DriveSoft[di * 3]; var s1 = brain.DriveSoft[di * 3 + 1]; var s2 = brain.DriveSoft[di * 3 + 2];
				if ( s0.w != 0f || s1.w != 0f || s2.w != 0f )
				{
					var ts2 = Vector3.Zero;
					if ( jk.hinge )
					{
						var nh = Dm.HingeAxis( jk, cl );
						float acc = SoftAccel( s0, Dm.Hinge( jk, pl, cl ), dot( cl.w, nh ) - dot( pl.w, nh ) );
						float k = dot( nh, Answer( r, i, nh ) );
						ts2 = k > Kv70 ? nh * (acc / k) : Vector3.Zero;
					}
					else
					{
						var st = Dm.Swing3( jk, pl, cl );
						float cs = dot( st.s, Dm.Col1( st.pr ) ), sn = -dot( st.s, Dm.Col0( st.pr ) );
						float q = (dot( cl.w, st.across ) - dot( pl.w, st.across )) / st.k;
						float ls = dot( cl.w, st.s ) - dot( pl.w, st.s );
						float ts = (dot( cl.w, st.bis ) - dot( pl.w, st.bis )) * st.k;
						var acc = new Vector3( SoftAccel( s0, st.theta * cs, ls * cs + q * sn ), SoftAccel( s1, st.theta * sn, ls * sn - q * cs ), SoftAccel( s2, st.twist, ts ) );
						float sw = acc.x * cs + acc.y * sn, qw = (acc.x * sn - acc.y * cs) * st.k, tw = acc.z / st.k;
						var world = st.bis * tw + (st.across * qw + st.s * sw);
						var colsM = Dm.Cols( Dm.M( Answer( r, i, new Vector3( 1f, 0f, 0f ) ), Answer( r, i, new Vector3( 0f, 1f, 0f ) ), Answer( r, i, new Vector3( 0f, 0f, 1f ) ) ) );
						ts2 = Dm.Ldot( Dm.InverseGeneral( colsM ), world );
					}
					if ( dot( ts2, ts2 ) > 0f ) { PairTorque( sb, i, p, ts2 ); total += ts2; }
				}
			}
			else if ( driveOn == 2 )
			{
				// the plain muscle path (drive.rigid empty): DriveTarget the target rotation of the child relative to the
				// parent (Muscle.target), DriveGain x stiffness, y damping (Muscle)
				var gain = brain.DriveGain[di];
				if ( gain.x > 0f )
				{
					var pq = Dm.QuatFromRows( pl.r ); var cq = Dm.QuatFromRows( cl.r );
					var err = Dm.ScaledAxis( Dm.QNorm( Dm.QMul( Dm.QMul( pq, Dm.QNorm( brain.DriveTarget[di] ) ), Dm.QConj( cq ) ) ) );
					var rel = cl.w - pl.w;
					float s = gain.x * gain.x, d = 2f * gain.y * gain.x;
					var a = (err * s - rel * (d + h * s)) / (1f + h * d + h * h * s);
					var u = Dm.Vnorm( a );
					float k = dot( u, Answer( r, i, u ) );
					if ( k > Kv76 ) { PairTorque( sb, i, p, a / k ); total += a / k; }
				}
			}
			JointTorque[di] = new Vector4( total, 0f );
		}
	}

	static float LeanLimit( SwingSt st, float lean0, float lean1, out bool on )
	{
		float l0 = max( max( lean0 - Kv131, 0f ), 0.0001f ), l1 = max( max( lean1 - Kv131, 0f ), 0.0001f );
		float c1 = dot( st.s, Dm.Col1( st.pr ) ) / l0, c0 = dot( st.s, Dm.Col0( st.pr ) ) / l1;
		float e = (c0 * c0 + c1 * c1) * st.theta * st.theta;
		on = !(e < 1f);
		return on ? st.theta / sqrt( e ) : 0f;
	}
	static float TwistLimit( SwingSt st, float twist, out bool on )
	{
		float l = max( twist - Kv131, 0f );
		on = true;
		if ( !(st.twist - l < 0f) ) return l;
		if ( !(l + st.twist > 0f) ) return -l;
		on = false;
		return 0f;
	}
	static void HingeLimits( float lo, float hi, out float l, out float hh )
	{
		l = Kv131 + lo; hh = hi - Kv131;
		if ( l > hh ) { l = (lo + hi) * 0.5f; hh = l; }
	}

	/// <summary>limits(): the limit torques (LIMIT_GAIN times the overshoot through the joint's response) into LT1.</summary>
	void Limits( int r, int sb, float h )
	{
		for ( int j = 0; j < Joints; j++ )
		{
			int k = j + 1;
			var jk = Jk( r, j, false );
			int p = jk.parent;
			var pl = Lk( sb, p ); var cl = Lk( sb, k );
			if ( jk.hinge )
			{
				float lo, hi;
				HingeLimits( jk.lo, jk.hi, out lo, out hi );
				var nh = Dm.HingeAxis( jk, cl );
				float a = Dm.HingeAbout( jk, pl, cl, nh );
				float oh = a - hi, ol = a - lo;
				if ( !(oh > 0f) && ol >= 0f ) continue;
				float over = oh >= 0f ? oh : ol;
				float w = dot( cl.w, nh ) - dot( pl.w, nh );
				float f;
				if ( w * over >= 0f ) f = over;
				else
				{
					float sd = w * h;
					f = sd + over;
					if ( sd * f >= 0f ) continue;
				}
				float rr = dot( nh, Answer( r, k, nh ) );
				float t = -((rr != 0f ? 1f / rr : Kv3) * Kv84 * f);
				PairTorque( sb, k, p, nh * t );
				continue;
			}
			var st = Dm.Swing3( jk, pl, cl );
			int np = 0;
			var u0 = Vector3.Zero; var u1 = Vector3.Zero; var u2 = Vector3.Zero;
			float w0 = 0f, w1 = 0f, w2 = 0f;
			bool lon, ton;
			float lim = LeanLimit( st, jk.lean0, jk.lean1, out lon );
			if ( lon )
			{
				float over = st.theta - lim, ls = dot( cl.w, st.s ) - dot( pl.w, st.s );
				float f = (ls >= 0f ? 0f : ls) * h + over;
				if ( f > 0f || ls > 0f )
				{
					u0 = st.s; w0 = -(Kv84 * f);
					u1 = st.across; w1 = -(dot( cl.w, st.across ) - dot( pl.w, st.across ));
					np = 2;
				}
			}
			float tl = TwistLimit( st, jk.twist, out ton );
			if ( ton )
			{
				float over = st.twist - tl, ts = (dot( cl.w, st.bis ) - dot( pl.w, st.bis )) * st.k;
				var axis = st.bis;
				if ( tl < 0f ) { over = -over; ts = -ts; axis = axis * -1f; }
				float f = (ts >= 0f ? 0f : ts) * h + (over >= 0f ? over : 0f);
				if ( f > 0f || ts >= 0f )
				{
					float wt = (st.k != 0f ? 1f / st.k : Kv3) * -(Kv84 * f);
					if ( np == 0 ) { u0 = axis; w0 = wt; } else { u2 = axis; w2 = wt; }
					np++;
				}
			}
			if ( np == 0 ) continue;
			Vector3 tq;
			if ( np == 1 )
			{
				float d0 = dot( u0, Answer( r, k, u0 ) );
				tq = u0 * ((d0 != 0f ? 1f / d0 : Kv3) * w0);
			}
			else if ( np == 2 )
			{
				var r0 = Answer( r, k, u0 ); var r1 = Answer( r, k, u1 );
				float m00 = dot( u0, r0 ), m01 = dot( u0, r1 ), m10 = dot( u1, r0 ), m11 = dot( u1, r1 );
				float det = m11 * m00 - m01 * m10;
				float rc = det != 0f ? 1f / det : Kv3;
				float x0 = (m11 * w0 - w1 * m01) * rc, x1 = (w1 * m00 - m10 * w0) * rc;
				tq = u1 * x1 + u0 * x0;
			}
			else
			{
				var r0 = Answer( r, k, u0 ); var r1 = Answer( r, k, u1 ); var r2 = Answer( r, k, u2 );
				var mm = Dm.M( new Vector3( dot( u0, r0 ), dot( u0, r1 ), dot( u0, r2 ) ), new Vector3( dot( u1, r0 ), dot( u1, r1 ), dot( u1, r2 ) ),
					new Vector3( dot( u2, r0 ), dot( u2, r1 ), dot( u2, r2 ) ) );
				var x = Dm.Solve3( mm, new Vector3( w0, w1, w2 ) );
				tq = u2 * x.z + (u1 * x.y + u0 * x.x);
			}
			if ( dot( tq, tq ) > 0f ) PairTorque( sb, k, p, tq );
		}
	}

	/// <summary>One limit row (G11): child c, parent p, axis u, target t, k = -1 / response; push target tp.</summary>
	void PutRow( int r, int nr, int c, int p, Vector3 u, float t, float k, float tp )
	{
		RW[RWi( 0, nr, r )] = new Vector4( (float)c, (float)p, k, t );
		RW[RWi( 1, nr, r )] = new Vector4( u, tp );
		RW[RWi( 2, nr, r )] = Vector4.Zero;
	}

	/// <summary>limit_rows(): velocity rows at the limits (and their push rows), with the hinge's stale speed.</summary>
	int LimitRows( int r, int sb, float h )
	{
		int nr = 0;
		for ( int j = 0; j < Joints; j++ )
		{
			int k = j + 1;
			var jk = Jk( r, j, false );
			int p = jk.parent;
			var pl = Lk( sb, p ); var cl = Lk( sb, k );
			bool touched = HN[r * HeldLists + k] > 0 || InPair( r, k );
			for ( int dof = 0; dof < 3; dof++ )
			{
				var u = Vector3.Zero;
				float o = 0f, c = 1f, bv = 0f;
				bool use = false;
				if ( jk.hinge )
				{
					if ( dof > 0 ) break;
					float lo, hi;
					HingeLimits( jk.lo, jk.hi, out lo, out hi );
					var nh = Dm.HingeAxis( jk, cl );
					float a = Dm.HingeAbout( jk, pl, cl, nh );
					int side = !(a - hi < 0f) ? 1 : (a - lo <= 0f ? -1 : (touched ? (hi - a < a - lo ? 1 : -1) : 0));
					var hb = HingeB[r * Joints + j];
					bool stale = !(a - hi > 0f) && a - lo >= 0f && hb.y > 0.5f;
					if ( side == 0 ) break;
					u = side == 1 ? nh : nh * -1f;
					o = side == 1 ? a - hi : lo - a;
					if ( stale ) bv = side == 1 ? hb.x : -hb.x;
					else bv = dot( cl.w, u ) - dot( pl.w, u );
					use = true;
				}
				else
				{
					var st = Dm.Swing3( jk, pl, cl );
					bool lon, ton;
					float lim = LeanLimit( st, jk.lean0, jk.lean1, out lon );
					if ( dof == 0 && lon ) { u = st.s; o = st.theta - lim; use = true; }
					if ( dof == 1 && lon )
					{
						float w = dot( cl.w, st.across ) - dot( pl.w, st.across );
						u = w < 0f ? st.across * -1f : st.across; o = 0f; use = true;
					}
					if ( dof == 2 )
					{
						float tl = TwistLimit( st, jk.twist, out ton );
						if ( ton )
						{
							if ( tl > 0f ) { u = st.bis; o = st.twist - tl; } else { u = st.bis * -1f; o = -st.twist + tl; }
							c = st.k; use = true;
						}
					}
					if ( use ) bv = dot( cl.w, u ) - dot( pl.w, u );
				}
				if ( !use || nr >= MaxRows ) continue;
				float m = Kv131 - o;
				m = -m >= 0f ? 0f : m;
				float t = -(m * (1f / h) - bv * c);
				float q = dot( u, Answer( r, k, u ) ) * c;
				float kk = q != 0f ? -(1f / q) : 0f;
				PutRow( r, nr, k, p, u, t, kk, (o - Kv131) * (1f / h) );
				nr++;
			}
		}
		return nr;
	}

	bool InPair( int r, int k )
	{
		for ( int s = 0; s < MaxPairSlots; s++ )
		{
			int key = PairKey[r * MaxPairSlots + s];
			if ( key == 0 || HN[r * HeldLists + Parts + s] == 0 ) continue;
			int a = (key - 1) & 255, c = ((key - 1) >> 8) & 255;
			if ( a == k || c == k ) return true;
		}
		return false;
	}

	// ======================================================================================================================
	// ragdoll.rs contacts(): the manifolds (Held), hold(), replaced(), world_meet(), manifold()
	void HSwapRemove( int r, int list, int k )
	{
		int ni = r * HeldLists + list;
		int last = HN[ni] - 1;
		if ( k != last )
		{
			int a = HI( r, list, k ), z = HI( r, list, last );
			HA[a] = HA[z]; HB[a] = HB[z]; HC[a] = HC[z]; HD[a] = HD[z]; HE[a] = HE[z]; HF[a] = HF[z]; HG[a] = HG[z];
		}
		HN[ni] = last;
	}

	/// <summary>replaced(): which of six points a seventh replaces, keeping the widest polygon (-1: keep them).</summary>
	int Replaced( int r, int list, Vector3 newLocal )
	{
		var pts = new Vector3[7];
		var idx = new int[7];
		for ( int k = 0; k < 6; k++ ) { pts[k] = HA[HI( r, list, k )].xyz; idx[k] = k; }
		pts[6] = newLocal; idx[6] = 6;
		var a = pts[1] - pts[0];
		var n = cross( a, pts[2] - pts[0] );
		for ( int k = 3; k < 6; k++ ) { if ( dot( n, n ) >= Kv50 ) break; n = cross( a, pts[k] - pts[0] ); }
		var d = cross( n, a );
		int m = 0;
		var bar = new Vector3( MaxF, MaxF, MaxF );
		for ( int i = 0; i < 7; i++ ) if ( dot( d, pts[i] ) < Dm.MaxEl( bar ) ) { m = i; bar = pts[i]; }
		var t0 = pts[0]; pts[0] = pts[m]; pts[m] = t0;
		int i0 = idx[0]; idx[0] = idx[m]; idx[m] = i0;
		for ( int pass = 0; pass < 6; pass++ )
		{
			bool swapped = false;
			for ( int i = 1; i < 6; i++ )
			{
				if ( dot( n, cross( pts[i] - pts[0], pts[i + 1] - pts[0] ) ) < 0f )
				{
					var tp = pts[i]; pts[i] = pts[i + 1]; pts[i + 1] = tp;
					int ti = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = ti;
					swapped = true;
				}
			}
			if ( !swapped ) break;
		}
		int at = 0;
		float least = MaxF;
		for ( int k = 0; k < 7; k++ )
		{
			int j = (k + 1) % 7, l = (k + 2) % 7;
			float s = dot( n, cross( pts[j] - pts[k], pts[l] - pts[k] ) );
			if ( idx[j] == 6 ) { if ( s < 0f ) return -1; }
			else if ( s < least ) { at = j; least = s; }
		}
		return idx[at];
	}

	/// <summary>hold(): a new point joins the manifold (replacing the nearest aged point, or a seventh by replaced()).</summary>
	void Hold( int r, int list, Vector3 local, Vector3 ground, float gap, Vector3 n, Vector3 world, Vector3 wc )
	{
		if ( gap >= Kv118 ) return;
		int ni = r * HeldLists + list;
		int cnt = HN[ni];
		int near = -1;
		float nd = Kv577;
		for ( int k = 0; k < cnt; k++ )
		{
			var ha = HA[HI( r, list, k )];
			var dd = ha.xyz - local;
			float d2 = dot( dd, dd );
			if ( d2 < nd && ha.w != 0f ) { near = k; nd = d2; }
		}
		int slot = near;
		bool keep = near >= 0;
		if ( slot < 0 && cnt < MaxHeld ) { slot = cnt; HN[ni] = cnt + 1; }
		if ( slot < 0 ) slot = Replaced( r, list, local );
		if ( slot < 0 ) return;
		int hi = HI( r, list, slot );
		HA[hi] = new Vector4( local, 0f );
		HB[hi] = new Vector4( ground, gap );
		HC[hi] = new Vector4( n, 0f );
		if ( !keep ) { HD[hi] = Vector4.Zero; HE[hi] = Vector4.Zero; }
		HF[hi] = new Vector4( world, 0f );
		HG[hi] = new Vector4( wc, 0f );
	}

	/// <summary>The aged points' gaps and the pruning (gap past MARGIN, the worst slid point) of world_meet / manifold.</summary>
	void HeldAge( int r, int list, Mat3R ra, Vector3 xa, bool pair, Mat3R rc, Vector3 xc )
	{
		int ni = r * HeldLists + list;
		int cnt = HN[ni];
		for ( int k = 0; k < cnt; k++ )
		{
			int hi = HI( r, list, k );
			var ha = HA[hi]; var hb = HB[hi]; var n = HC[hi].xyz;
			float age = ha.w;
			if ( age != 0f )
			{
				var pa = Dm.Ldot( ra, ha.xyz ) + xa;
				var pc = pair ? Dm.Ldot( rc, hb.xyz ) + xc : hb.xyz;
				HB[hi] = new Vector4( hb.xyz, dot( pa - pc, n ) );
			}
			HA[hi] = new Vector4( ha.xyz, age + (age == 1f ? 2f : 1f) );
		}
		int kk = 0, worst = -1;
		float wd = 0f;
		for ( int it = 0; it < 14; it++ )
		{
			if ( kk >= HN[ni] ) break;
			int hi = HI( r, list, kk );
			var hb = HB[hi];
			if ( hb.w >= Kv133 ) { HSwapRemove( r, list, kk ); continue; }
			var ha = HA[hi]; var n = HC[hi].xyz;
			var pa = Dm.Ldot( ra, ha.xyz ) + xa;
			var pc = pair ? Dm.Ldot( rc, hb.xyz ) + xc : hb.xyz;
			float g = pair ? dot( pa - pc, n ) : hb.w;
			var d = pc - (pa - n * g);
			float d2 = dot( d, d );
			if ( ha.w > 4f && d2 > wd && d2 > Kv577 ) { worst = kk; wd = d2; }
			kk++;
		}
		if ( worst >= 0 ) HSwapRemove( r, list, worst );
	}

	/// <summary>A part's core point j (capsule: the segment's two ends; box: its eight core corners) in the chart.</summary>
	Vector3 CorePoint( int i, Mat3R R, Vector3 xw, int j )
	{
		if ( !IsBox( i ) ) return xw + Dm.Col1( R ) * (j == 0 ? -PartC[i * 3].y : PartC[i * 3].y);
		var e = PartC[i * 3 + 1].xyz;
		var l = new Vector3( (j & 1) != 0 ? e.x : -e.x, (j & 2) != 0 ? e.y : -e.y, (j & 4) != 0 ? e.z : -e.z );
		return xw + Dm.Ldot( R, l );
	}
	int CoreCount( int i ) => IsBox( i ) ? 8 : 2;
	float Margin( int i ) => PartC[i * 3 + 1].w;

	/// <summary>world_meet (careful): the part against its planes. Per plane, the closest core point makes a new point
	/// (cast along the motion when the part moved past its half extents), and the other core points within reach
	/// (what the neighbouring triangles of the reference's mesh give); then the manifold ages and prunes.</summary>
	void WorldMeet( int r, int sb, int i )
	{
		var o = SO[SL()].xyz;
		int gi = r * Parts + i;
		var R = Rows( sb, i );
		var xw = o + SX[sb + i].xyz;
		var seen = SeenX[gi];
		bool hasSeen = seen.w > 0.5f;
		var lw = hasSeen ? seen.xyz : xw;
		var Rl = hasSeen ? Dm.RowsFromQuat( SeenQ[gi] ) : R;
		var bh = PartC[i * 3 + 2].xyz;
		var motion = xw - lw;
		var lm = Dm.Dcols( R, motion );
		bool fast = abs( lm.x ) > bh.x || abs( lm.y ) > bh.y || abs( lm.z ) > bh.z;
		float m = Margin( i );
		int nc = CoreCount( i );
		for ( int pl = 0; pl < MaxPlanes; pl++ )
		{
			var pv = WV[gi * MaxPlanes + pl];
			if ( pv.w < 0.5f ) continue;
			var plane = WP[gi * MaxPlanes + pl];
			var n = plane.xyz;
			int jd = 0;
			float gd = MaxF;
			for ( int j = 0; j < 8; j++ )
			{
				if ( j >= nc ) break;
				float g = dot( n, CorePoint( i, R, xw, j ) ) - plane.w - m - Kv570;
				if ( g < gd ) { gd = g; jd = j; }
			}
			for ( int pass = 0; pass < 8; pass++ )
			{
				if ( pass >= nc ) break;
				// pass 0 is the closest point; the later passes the other core points by index
				int j = pass == 0 ? jd : (pass <= jd ? pass - 1 : pass);
				var core = CorePoint( i, R, xw, j );
				float gap = dot( n, core ) - plane.w - m - Kv570;
				Vector3 local, ground, world;
				if ( fast && pass == 0 )
				{
					float gl = gap - dot( n, motion );
					float t = 0f;
					if ( gl > Kv134 )
					{
						float nr = gl - gap;
						if ( !(nr > 0f) ) continue;
						t = gl / nr;
						if ( t > 1f ) continue;
					}
					float gt = gl + (gap - gl) * t;
					var cast = lw + motion * t;
					var pa = core - motion * (1f - t) - n * m;
					local = Dm.Dcols( R, pa - cast );
					ground = pa - n * gt;
					world = Dm.Ldot( R, local ) + xw;
					gap = dot( world - ground, n );
				}
				else
				{
					if ( fast || gap >= Kv118 ) continue;
					var pa = core - n * m;
					local = Dm.Dcols( R, pa - xw );
					ground = pa - n * gap;
					world = pa;
				}
				// leaving: a new point whose material point moves off the face is not made
				if ( hasSeen && dot( Dm.Ldot( Dm.Sub( R, Rl ), local ) + motion, n ) > Kv134 ) continue;
				Hold( r, i, local, ground, gap, n, world, pv.xyz );
			}
		}
		HeldAge( r, i, R, xw, false, R, xw );
	}

	/// <summary>The closest points of two parts' shapes (GJK on the cores, the margins as spheres): points on the
	/// surfaces, n from c toward a, the gap.</summary>
	void Closest( int a, Mat3R ra, Vector3 xa, int c, Mat3R rc, Vector3 xc, out Vector3 pa, out Vector3 pc, out Vector3 n, out float dist )
	{
		Vector3 p, q;
		if ( !IsBox( a ) && !IsBox( c ) )
		{
			var da = Dm.Col1( ra ) * PartC[a * 3].y; var dc = Dm.Col1( rc ) * PartC[c * 3].y;
			Dm.Nearest( xa - da, xa + da, xc - dc, xc + dc, out p, out q );
		}
		else
		{
			q = xc; p = xa;
			for ( int it = 0; it < 8; it++ ) { p = CoreClosest( a, ra, xa, q ); q = CoreClosest( c, rc, xc, p ); }
		}
		var delta = p - q;
		float l = length( delta );
		n = l > 1e-9f ? delta * (1f / l) : Dm.Vnorm( xa - xc );
		if ( dot( n, n ) < 0.5f ) n = AxisY();
		float ma = Margin( a ), mc = Margin( c );
		pa = p - n * ma;
		pc = q + n * mc;
		dist = l - ma - mc;
	}
	Vector3 CoreClosest( int i, Mat3R R, Vector3 x, Vector3 to )
	{
		var l = Dm.Dcols( R, to - x );
		if ( IsBox( i ) )
		{
			var e = PartC[i * 3 + 1].xyz;
			return x + Dm.Ldot( R, clamp( l, e * -1f, e ) );
		}
		float half = PartC[i * 3].y;
		return x + Dm.Col1( R ) * clamp( l.y, -half, half );
	}

	/// <summary>manifold(): a self pair's points (cast_shapes by conservative advancement when a part moved fast).</summary>
	void PairManifold( int r, int sb, int slot, int a, int c )
	{
		var o = SO[SL()].xyz;
		int list = Parts + slot;
		var ra = Rows( sb, a ); var rc = Rows( sb, c );
		var xa = o + SX[sb + a].xyz; var xc = o + SX[sb + c].xyz;
		var sa = SeenX[r * Parts + a]; var sc = SeenX[r * Parts + c];
		var la = sa.w > 0.5f ? sa.xyz : xa; var lc = sc.w > 0.5f ? sc.xyz : xc;
		var moved = (xa - la) - (xc - lc);
		var ha = PartC[a * 3 + 2].xyz; var hc = PartC[c * 3 + 2].xyz;
		var ma = Dm.Dcols( ra, moved ); var mc = Dm.Dcols( rc, moved );
		bool fast = abs( ma.x ) > ha.x || abs( ma.y ) > ha.y || abs( ma.z ) > ha.z || abs( mc.x ) > hc.x || abs( mc.y ) > hc.y || abs( mc.z ) > hc.z;
		bool found = false;
		Vector3 atA = Vector3.Zero, atC = Vector3.Zero, n = AxisY();
		float gap = 0f;
		if ( HN[r * HeldLists + list] == 0 && fast )
		{
			// advance(): conservative advancement of the relative motion
			var rr = (xc - lc) - (xa - la);
			float t = 0f, prev = 0f;
			Vector3 qa, qc, qn; float qd;
			Closest( a, ra, la, c, rc, lc, out qa, out qc, out qn, out qd );
			float step = qd;
			bool ok = true;
			if ( step > Kv134 )
			{
				for ( int it = 1; it < 64; it++ )
				{
					float nr = dot( qn, rr );
					float dtt = nr != 0f ? (1f / nr) * step : MaxF;
					t += dtt;
					if ( it > Ki55 || dtt < 0f || t > 1f ) { ok = false; break; }
					if ( t <= prev ) break;
					prev = t;
					Closest( a, ra, la + (xa - la) * t, c, rc, lc + (xc - lc) * t, out qa, out qc, out qn, out qd );
					if ( qd <= Kv580 ) break;
					step = qd - Kv118;
				}
			}
			if ( ok )
			{
				var pat = la + (xa - la) * t; var pct = lc + (xc - lc) * t;
				var la2 = Dm.Dcols( ra, qa - pat ); var lc2 = Dm.Dcols( rc, qc - pct );
				atA = Dm.Ldot( ra, la2 ) + xa; atC = Dm.Ldot( rc, lc2 ) + xc;
				n = qn; gap = dot( atA - atC, n ); found = true;
			}
		}
		else
		{
			Vector3 qa, qc, qn; float qd;
			Closest( a, ra, xa, c, rc, xc, out qa, out qc, out qn, out qd );
			if ( qd < Kv133 ) { atA = qa; atC = qc; n = qn; gap = qd; found = true; }
		}
		if ( found ) Hold( r, list, Dm.Dcols( ra, atA - xa ), Dm.Dcols( rc, atC - xc ), gap, n, atA, atC );
		HeldAge( r, list, ra, xa, true, rc, xc );
	}

	/// <summary>The self pairs whose swept boxes meet keep (or open) a manifold; the others lose theirs.</summary>
	void SelfPairs( int r, int sb )
	{
		var o = SO[SL()].xyz;
		for ( int pi = 0; pi < MaxPairs; pi++ )
		{
			if ( pi >= PairCount ) break;
			int key = PairList[pi];
			int a = key & 255, c = (key >> 8) & 255;
			var xa = o + SX[sb + a].xyz; var xc = o + SX[sb + c].xyz;
			var sa = SeenX[r * Parts + a]; var sc = SeenX[r * Parts + c];
			var la = sa.w > 0.5f ? sa.xyz : xa; var lc = sc.w > 0.5f ? sc.xyz : xc;
			var ha = PartC[a * 3 + 2].xyz; var hc = PartC[c * 3 + 2].xyz;
			int slot = -1;
			for ( int s = 0; s < MaxPairSlots; s++ ) if ( PairKey[r * MaxPairSlots + s] == key + 1 ) slot = s;
			// the boxes' bounding spheres first (exact: no pair that could meet is skipped), then self_boxes_meet
			bool meet = length( xa - xc ) <= length( ha ) + length( hc ) + length( xa - la ) + length( xc - lc );
			if ( meet )
			{
				var ra = Rows( sb, a ); var rc = Rows( sb, c );
				var rla = sa.w > 0.5f ? Dm.RowsFromQuat( SeenQ[r * Parts + a] ) : ra;
				var rlc = sc.w > 0.5f ? Dm.RowsFromQuat( SeenQ[r * Parts + c] ) : rc;
				Vector3 ca, ea, cc, ec;
				Dm.SelfBox( Dm.Cols( ra ), xa, Dm.Cols( rla ), la, ha, out ca, out ea );
				Dm.SelfBox( Dm.Cols( rc ), xc, Dm.Cols( rlc ), lc, hc, out cc, out ec );
				meet = Dm.SelfBoxesMeet( Dm.Cols( ra ), ca, ea, Dm.Cols( rc ), cc, ec );
			}
			if ( !meet )
			{
				if ( slot >= 0 ) { PairKey[r * MaxPairSlots + slot] = 0; HN[r * HeldLists + Parts + slot] = 0; }
				continue;
			}
			if ( slot < 0 )
			{
				for ( int s = 0; s < MaxPairSlots; s++ ) if ( slot < 0 && PairKey[r * MaxPairSlots + s] == 0 ) slot = s;
				if ( slot < 0 ) continue;
				PairKey[r * MaxPairSlots + slot] = key + 1;
				HN[r * HeldLists + Parts + slot] = 0;
			}
			PairManifold( r, sb, slot, a, c );
		}
	}

	/// <summary>touch_add: a contact into a part's depth-weighted hit.</summary>
	void TouchAdd( int r, int k, Vector3 at, Vector3 n, float depth )
	{
		int gi = r * Parts + k;
		float w = max( depth, Kv51 );
		Hit[gi] = new Vector4( Hit[gi].xyz + at * w, Hit[gi].w + w );
		HitNormal[gi] = new Vector4( HitNormal[gi].xyz + n * w, 0f );
	}

	/// <summary>One contact block (Block + G7): the point response in the contact frame, its LDL inverse, the friction
	/// cone's axis, the targets of the velocity and the push solves, the warm starts.</summary>
	void PutBlock( int r, int nb, int k, int c, bool pin, float mu, Vector3 rr, Vector3 rc, Mat3R f, Mat3R kk, Vector3 target, float scale,
		float heldRef, Vector3 warm, Vector3 pushTarget, Vector3 pwarm, int bodyIdx, float im, bool spin, Vector3 rb, Mat3R ii )
	{
		var kinv = Dm.LdlInverse( kk );
		var axis = kk.r0 * (1f / kk.r0.x);
		BK[BKi( 0, nb, r )] = new Vector4( (float)k, (float)c, pin ? 1f : 0f, mu );
		BK[BKi( 1, nb, r )] = new Vector4( rr, scale );
		BK[BKi( 2, nb, r )] = new Vector4( rc, heldRef );
		BK[BKi( 3, nb, r )] = new Vector4( f.r0, 0f ); BK[BKi( 4, nb, r )] = new Vector4( f.r1, 0f ); BK[BKi( 5, nb, r )] = new Vector4( f.r2, 0f );
		BK[BKi( 6, nb, r )] = new Vector4( kinv.r0, 0f ); BK[BKi( 7, nb, r )] = new Vector4( kinv.r1, 0f ); BK[BKi( 8, nb, r )] = new Vector4( kinv.r2, 0f );
		BK[BKi( 9, nb, r )] = new Vector4( axis, (float)bodyIdx );
		BK[BKi( 10, nb, r )] = new Vector4( target, im );
		BK[BKi( 11, nb, r )] = new Vector4( warm, spin ? 1f : 0f );
		BK[BKi( 12, nb, r )] = new Vector4( pushTarget, 0f );
		BK[BKi( 13, nb, r )] = new Vector4( pwarm, 0f );
		BK[BKi( 14, nb, r )] = new Vector4( rb, 0f );
		BK[BKi( 15, nb, r )] = new Vector4( ii.r0, 0f ); BK[BKi( 16, nb, r )] = new Vector4( ii.r1, 0f ); BK[BKi( 17, nb, r )] = new Vector4( ii.r2, 0f );
	}

	static float PushOut( float gap ) => -gap - clamp( -gap * 0.5f, 0f, Kv576 );

	/// <summary>A hit's block (contacts()'s loop over hits, grips, joins): G7::new, or G7::moving for a join's body.</summary>
	int HitBlock( int r, int sb, int nb, float h, int k, Vector3 at, Vector3 n, float gap0, float mu, Vector3 v, float e, float heldRef, Vector3 warm,
		Vector3 pwarm, int pinKind, int bodyIdx, float im, Vector3 bodyCom, Mat3R ii )
	{
		if ( nb >= MaxBlocks ) return nb;
		var xr = SX[sb].xyz;
		int b = r * Parts;
		float gap = gap0 + Kv576;
		var ts = Dm.FrameN( n );
		var fck = Dm.P( FC[(b + k) * 2].xyz, FC[(b + k) * 2 + 1].xyz );
		var rv = Dm.AtPoint( fck, at - xr ) * -1f + v;
		float over = pinKind != 0 ? 0f : Kv576 + gap0;
		over = -over >= 0f ? 0f : over;
		var target = new Vector3( over * (-(1f / h)) + dot( ts.r0, rv ) / (e + 1f), dot( ts.r1, rv ), dot( ts.r2, rv ) );
		var kk = Dm.FrameK( Dm.SymPoint( LoadSym( FY, k, r ), at - xr ), ts );
		bool spin = false;
		var rb = Vector3.Zero;
		if ( bodyIdx >= 0 )
		{
			kk = Dm.Add( kk, Dm.M( new Vector3( im, 0f, 0f ), new Vector3( 0f, im, 0f ), new Vector3( 0f, 0f, im ) ) );
			rb = (at + SO[SL()].xyz) - bodyCom;
			var u0 = cross( rb, ts.r0 ); var u1 = cross( rb, ts.r1 ); var u2 = cross( rb, ts.r2 );
			var iu0 = Dm.Ldot( ii, u0 ); var iu1 = Dm.Ldot( ii, u1 ); var iu2 = Dm.Ldot( ii, u2 );
			kk = Dm.Add( kk, Dm.M( new Vector3( dot( u0, iu0 ), dot( u0, iu1 ), dot( u0, iu2 ) ), new Vector3( dot( u1, iu0 ), dot( u1, iu1 ), dot( u1, iu2 ) ),
				new Vector3( dot( u2, iu0 ), dot( u2, iu1 ), dot( u2, iu2 ) ) ) );
			spin = true;
		}
		bool pin = pinKind == 1;
		var pushT = pin ? new Vector3( -gap0 * (1f / h), 0f, 0f ) : new Vector3( PushOut( gap ) / h, 0f, 0f );
		PutBlock( r, nb, k, -1, pin, mu, at - xr, Vector3.Zero, ts, kk, target, 1f + e, heldRef, warm, pushT, pwarm, bodyIdx, im, spin, rb, ii );
		return nb + 1;
	}

	/// <summary>contacts(): world points, the neighbours' capsules, joins, self pairs, grips; the touch bits; the order.</summary>
	int Contacts( int r, int sb, float h, float elapsed, RagdollBrain brain, bool hasBrain )
	{
		var o = SO[SL()].xyz;
		var xr = SX[sb].xyz;
		int b = r * Parts;
		int nb = 0;
		// grips: pinned (length 0) to a chart point. First of the blocks: somebody lying has contacts enough to fill
		// them all, and a hand on them is not what is left out
		for ( int g = 0; g < MaxGrips; g++ )
		{
			int gi = r * MaxGrips + g;
			var ga = GA[gi];
			if ( (int)round( ga.y ) != 1 ) continue;
			int k = (int)round( ga.x );
			var aw = o + SX[sb + k].xyz + Dm.Ldot( Rows( sb, k ), GB[gi].xyz );
			var gap = GC[gi].xyz - aw;
			float dist = length( gap );
			float len = ga.w;
			bool pinned = len < Kv51;
			if ( !(dist - len >= 0f && dist > Kv50) ) continue;
			nb = HitBlock( r, sb, nb, h, k, aw - o, gap * (1f / dist), -min( dist - len, Kv119 ), 0f, Vector3.Zero, 0f, -1f, Vector3.Zero, Vector3.Zero, pinned ? 1 : 2, -1, 0f, Vector3.Zero, Dm.Zero() );
		}
		for ( int i = 0; i < Parts; i++ ) { Hit[b + i] = Vector4.Zero; HitNormal[b + i] = Vector4.Zero; }
		// the world (world_meet, careful), every part
		for ( int i = 0; i < Parts; i++ )
		{
			WorldMeet( r, sb, i );
			var R = Rows( sb, i );
			var xw = o + SX[sb + i].xyz;
			int cnt = HN[r * HeldLists + i];
			for ( int k = 0; k < cnt; k++ )
			{
				int hi = HI( r, i, k );
				var ha = HA[hi]; var hb = HB[hi]; var n = HC[hi].xyz;
				var atw = ha.w == 1f ? HF[hi].xyz : Dm.Ldot( R, ha.xyz ) + xw;
				Touch[b + i] = Touch[b + i] | Ki7;
				TouchAdd( r, i, atw, n, -hb.w );
				float mu = max( PartFriction( i ) * 1f, 0f );
				float e = min( Kv116 * Kv78, 1f );
				nb = HitBlock( r, sb, nb, h, i, atw - o, n, hb.w, mu, HG[hi].xyz, e, (float)(i * MaxHeld + k), HD[hi].xyz, HE[hi].xyz, 0, -1, 0f, Vector3.Zero, Dm.Zero() );
			}
		}
		// the neighbours (others): each side takes half the gap
		int no = ON[r];
		for ( int i = 0; i < Parts; i++ )
		{
			var R = Rows( sb, i );
			var x = SX[sb + i].xyz;
			bool box = IsBox( i );
			float half = box ? 0f : PartC[i * 3].y, rad = PartC[i * 3].x;
			var axis = Dm.Col1( R ) * half;
			for ( int q = 0; q < MaxOthers; q++ )
			{
				if ( q >= no ) break;
				var oa = OA[r * MaxOthers + q]; var ob = OB[r * MaxOthers + q]; var ov = OV[r * MaxOthers + q];
				var shift = ov.xyz * (elapsed - h);
				Vector3 here, there;
				Dm.Nearest( x - axis, x + axis, oa.xyz + shift - o, ob.xyz + shift - o, out here, out there );
				var gv = here - there;
				float room = rad + oa.w;
				float dist = length( gv );
				if ( dist < room && dist > 1e-7f )
					nb = HitBlock( r, sb, nb, h, i, here, gv / dist, (dist - room) * 0.5f, PartFriction( i ) * Kv18, ov.xyz, Kv116 * Kv116, -1f, Vector3.Zero, Vector3.Zero, 0, -1, 0f, Vector3.Zero, Dm.Zero() );
			}
		}
		// joins: pinned to another ragdoll's part, a moving body with that part's mass and inertia
		for ( int g = 0; g < MaxGrips; g++ )
		{
			int gi = r * MaxGrips + g;
			var ga = GA[gi];
			if ( (int)round( ga.y ) != 2 ) continue;
			int k = (int)round( ga.x );
			var gd = GD[gi];
			int oi = (int)round( gd.x ) * Parts + (int)round( gd.y );
			int op = (int)round( gd.y );
			var oq = SnapRotation[oi];
			var opos = SnapPosition[oi].xyz + SnapVelocity[oi].xyz * (elapsed - h);
			var to = opos + Dm.QRot( oq, GC[gi].xyz );
			var aw = o + SX[sb + k].xyz + Dm.Ldot( Rows( sb, k ), GB[gi].xyz );
			var gap = to - aw;
			float dist = length( gap );
			if ( !(dist > Kv50) ) continue;
			var orows = Dm.RowsFromQuat( oq );
			var inv = PartInertia[op].xyz;
			var iiw = Dm.M( Vector3.Zero, Vector3.Zero, Vector3.Zero );
			{
				var r0 = orows.r0 / inv; var r1 = orows.r1 / inv; var r2 = orows.r2 / inv;
				iiw = Dm.M( new Vector3( dot( r0, orows.r0 ), dot( r0, orows.r1 ), dot( r0, orows.r2 ) ), new Vector3( dot( r1, orows.r0 ), dot( r1, orows.r1 ), dot( r1, orows.r2 ) ),
					new Vector3( dot( r2, orows.r0 ), dot( r2, orows.r1 ), dot( r2, orows.r2 ) ) );
			}
			VB[gi * 2] = new Vector4( SnapVelocity[oi].xyz, 0f );
			VB[gi * 2 + 1] = new Vector4( SnapAngular[oi].xyz, 0f );
			nb = HitBlock( r, sb, nb, h, k, aw - o, gap * (1f / dist), -min( dist, Kv119 ), 0f, Vector3.Zero, 0f, -1f, Vector3.Zero, Vector3.Zero, 1, g, 1f / PartMass[op], opos, iiw );
		}
		// self pairs
		SelfPairs( r, sb );
		for ( int s = 0; s < MaxPairSlots; s++ )
		{
			int key = PairKey[r * MaxPairSlots + s];
			if ( key == 0 ) continue;
			int a = (key - 1) & 255, c = ((key - 1) >> 8) & 255;
			int list = Parts + s;
			int cnt = HN[r * HeldLists + list];
			var ra = Rows( sb, a ); var rc = Rows( sb, c );
			var xa = o + SX[sb + a].xyz; var xc = o + SX[sb + c].xyz;
			var rw = o + xr;
			for ( int k = 0; k < cnt; k++ )
			{
				if ( nb >= MaxBlocks ) break;
				int hi = HI( r, list, k );
				var ha = HA[hi]; var hb = HB[hi]; var n = HC[hi].xyz;
				float over = hb.w + Kv576;
				var atA = ha.w == 1f ? HF[hi].xyz : Dm.Ldot( ra, ha.xyz ) + xa;
				var atC = ha.w == 1f ? HG[hi].xyz : Dm.Ldot( rc, hb.xyz ) + xc;
				var pa = atA - rw; var pc = atC - rw;
				Touch[b + a] = Touch[b + a] | Ki95;
				Touch[b + c] = Touch[b + c] | Ki95;
				TouchAdd( r, a, atA, n, -hb.w ); TouchAdd( r, c, atC, n * -1f, -hb.w );
				TouchAdd( r, a, atA, n, -hb.w ); TouchAdd( r, c, atC, n * -1f, -hb.w );
				float e = Kv116 * Kv116;
				var ts = Dm.FrameN( n );
				var fa = Dm.P( FC[(b + a) * 2].xyz, FC[(b + a) * 2 + 1].xyz ); var fcc = Dm.P( FC[(b + c) * 2].xyz, FC[(b + c) * 2 + 1].xyz );
				var rv = Dm.AtPoint( fa, pa ) * -1f - Dm.AtPoint( fcc, pc ) * -1f;
				float ov = -over >= 0f ? 0f : over;
				var target = new Vector3( ov * (-(1f / h)) + dot( ts.r0, rv ) / (e + 1f), dot( ts.r1, rv ), dot( ts.r2, rv ) );
				float mu = PartFriction( a ) * PartFriction( c );
				var kk = Dm.FrameK( PairK( r, sb, a, pa, c, pc ), ts );
				PutBlock( r, nb, a, c, false, mu, pa, pc, ts, kk, target, 1f + e, (float)(1000 + s * MaxHeld + k), HD[hi].xyz, new Vector3( PushOut( over ) / h, 0f, 0f ), HE[hi].xyz,
					-1, 0f, false, Vector3.Zero, Dm.Zero() );
				nb++;
			}
		}
		for ( int i = 0; i < Parts; i++ )
		{
			var ht = Hit[b + i];
			if ( ht.w > 0f ) { Hit[b + i] = new Vector4( ht.xyz * (1f / ht.w), 1f ); HitNormal[b + i] = new Vector4( Dm.Vnorm( HitNormal[b + i].xyz * (1f / ht.w) ), 0f ); }
		}
		// the solve order: sgi_sort with equal keys (the game's introsort permutation)
		for ( int q = 0; q < MaxBlocks; q++ ) Perm[r * MaxBlocks + q] = q;
		var stLo = new int[8]; var stLen = new int[8];
		int ns = 1; stLo[0] = 0; stLen[0] = nb;
		for ( int it = 0; it < 16 && ns > 0; it++ )
		{
			ns--;
			int lo = stLo[ns], len = stLen[ns];
			for ( int g2 = 0; g2 < 8 && len > 16; g2++ )
			{
				int f = 0, l = len;
				for ( int w = 0; w < MaxBlocks; w++ )
				{
					l--;
					if ( f >= l ) break;
					int t = Perm[r * MaxBlocks + lo + f]; Perm[r * MaxBlocks + lo + f] = Perm[r * MaxBlocks + lo + l]; Perm[r * MaxBlocks + lo + l] = t;
					f++;
				}
				if ( ns < 8 ) { stLo[ns] = lo + f; stLen[ns] = len - f; ns++; }
				len = f;
			}
		}
		// constrain(k, at, turn): the reference's Equal rows on the part's centre and spin (solved after the blocks, not in
		// the push solve), here pinned G-path blocks: linear at the centre in the world axes, angular as its locks' blocks
		if ( hasBrain )
			for ( int i = 0; i < Parts; i++ )
			{
				int on = brain.PartConstrainOn[b + i];
				if ( on == 0 ) continue;
				var x = SX[sb + i].xyz;
				var fck = Dm.P( FC[(b + i) * 2].xyz, FC[(b + i) * 2 + 1].xyz );
				if ( (on & 1) != 0 && nb < MaxBlocks )
				{
					var want = (brain.PartConstrain[(b + i) * 2].xyz - o - x) * (1f / h);
					var target = want - Dm.AtPoint( fck, x - xr );
					var kk = Dm.SymPoint( LoadSym( FY, i, r ), x - xr );
					PutBlock( r, nb, i, -1, true, 0f, x - xr, Vector3.Zero, Dm.Eye(), kk, target, 1f, -1f, Vector3.Zero, Vector3.Zero, Vector3.Zero, -1, 0f, false, Vector3.Zero, Dm.Zero() );
					BK[BKi( 0, nb, r )] = new Vector4( (float)i, -1f, 5f, 0f );
					nb++;
				}
				if ( (on & 2) != 0 && nb < MaxBlocks )
				{
					var qt = Dm.QNorm( brain.PartConstrain[(b + i) * 2 + 1] );
					var want = Dm.ScaledAxis( Dm.QNorm( Dm.QMul( qt, Dm.QConj( Dm.QuatFromRows( Rows( sb, i ) ) ) ) ) ) * (1f / h);
					var target = want - fck.a;
					var kk = LoadSym( FY, i, r ).a;
					PutBlock( r, nb, i, -1, true, 0f, Vector3.Zero, Vector3.Zero, Dm.Eye(), kk, target, 1f, -1f, Vector3.Zero, Vector3.Zero, Vector3.Zero, -1, 0f, false, Vector3.Zero, Dm.Zero() );
					BK[BKi( 0, nb, r )] = new Vector4( (float)i, -1f, 7f, 0f );
					nb++;
				}
			}
		return nb;
	}

	// ======================================================================================================================
	// impulses_g: the G-path LCP over the blocks (friction cone) and the limit rows, through artic::Lazy
	void Push7( int r, int sb, int bi, Vector3 l, ref Vector3 moved, Mat3R f, int k, int c, Vector3 rr, Vector3 rc, int bodyIdx, float im, bool spin, Vector3 rb, Mat3R ii,
		ref Vector3 vb0, ref Vector3 vb1, ref Vector3 vb2, ref Vector3 vb3, ref Vector3 wb0, ref Vector3 wb1, ref Vector3 wb2, ref Vector3 wb3 )
	{
		moved = l * l + moved;
		var imp = Dm.Dcols( f, l );
		if ( bodyIdx >= 0 )
		{
			var dv = imp * im;
			var dw = spin ? Dm.Ldot( ii, cross( rb, imp ) ) : Vector3.Zero;
			if ( bodyIdx == 0 ) { vb0 -= dv; wb0 -= dw; } else if ( bodyIdx == 1 ) { vb1 -= dv; wb1 -= dw; }
			else if ( bodyIdx == 2 ) { vb2 -= dv; wb2 -= dw; } else { vb3 -= dv; wb3 -= dw; }
		}
		if ( k >= 0 ) LzPush( r, sb, k, Dm.P( imp, cross( rr, imp ) ) );
		if ( c >= 0 ) { var m = imp * -1f; LzPush( r, sb, c, Dm.P( m, cross( rc, m ) ) ); }
	}

	void ImpulsesG( int r, int sb, int nb, int nr, bool push, int sweeps )
	{
		LzReset( sb );
		var vb0 = Vector3.Zero; var vb1 = Vector3.Zero; var vb2 = Vector3.Zero; var vb3 = Vector3.Zero;
		var wb0 = Vector3.Zero; var wb1 = Vector3.Zero; var wb2 = Vector3.Zero; var wb3 = Vector3.Zero;
		if ( !push )
		{
			vb0 = VB[(r * MaxGrips) * 2].xyz; wb0 = VB[(r * MaxGrips) * 2 + 1].xyz;
			vb1 = VB[(r * MaxGrips + 1) * 2].xyz; wb1 = VB[(r * MaxGrips + 1) * 2 + 1].xyz;
			vb2 = VB[(r * MaxGrips + 2) * 2].xyz; wb2 = VB[(r * MaxGrips + 2) * 2 + 1].xyz;
			vb3 = VB[(r * MaxGrips + 3) * 2].xyz; wb3 = VB[(r * MaxGrips + 3) * 2 + 1].xyz;
		}
		int lf = push ? 13 : 11, tf = push ? 12 : 10;
		var moved = Vector3.Zero;
		// warm start: every block's impulse of the last step pushed in (pins are not)
		for ( int q = 0; q < MaxBlocks; q++ )
		{
			if ( q >= nb ) break;
			int bi = Perm[r * MaxBlocks + q];
			var b0 = BK[BKi( 0, bi, r )];
			if ( (((int)b0.z) & 1) != 0 ) continue;
			var lam = BK[BKi( lf, bi, r )].xyz;
			var f = Dm.M( BK[BKi( 3, bi, r )].xyz, BK[BKi( 4, bi, r )].xyz, BK[BKi( 5, bi, r )].xyz );
			var b9 = BK[BKi( 9, bi, r )]; var b10 = BK[BKi( 10, bi, r )];
			var ii = Dm.M( BK[BKi( 15, bi, r )].xyz, BK[BKi( 16, bi, r )].xyz, BK[BKi( 17, bi, r )].xyz );
			Push7( r, sb, bi, lam, ref moved, f, (int)b0.x, (int)b0.y, BK[BKi( 1, bi, r )].xyz, BK[BKi( 2, bi, r )].xyz, (int)round( b9.w ), b10.w, BK[BKi( 11, bi, r )].w > 0.5f,
				BK[BKi( 14, bi, r )].xyz, ii, ref vb0, ref vb1, ref vb2, ref vb3, ref wb0, ref wb1, ref wb2, ref wb3 );
		}
		for ( int q = 0; q < MaxRows; q++ ) { if ( q >= nr ) break; RW[RWi( 2, q, r )] = new Vector4( 0f, 0f, 0f, 0f ); }
		for ( int sweep = 0; sweep < Loop.Rolled( Ki23 ); sweep++ )
		{
			if ( sweep >= sweeps ) break;
			moved = Vector3.Zero;
			for ( int q = 0; q < MaxBlocks; q++ )
			{
				if ( q >= nb ) break;
				int bi = Perm[r * MaxBlocks + q];
				var b0 = BK[BKi( 0, bi, r )];
				int k = (int)b0.x, c = (int)b0.y;
				int flags = (int)b0.z;
				bool pin = (flags & 1) != 0, ang = (flags & 2) != 0;
				if ( push && (flags & 4) != 0 ) continue;
				float mu = b0.w;
				var rr = BK[BKi( 1, bi, r )].xyz; var rc = BK[BKi( 2, bi, r )].xyz;
				var f = Dm.M( BK[BKi( 3, bi, r )].xyz, BK[BKi( 4, bi, r )].xyz, BK[BKi( 5, bi, r )].xyz );
				var kinv = Dm.M( BK[BKi( 6, bi, r )].xyz, BK[BKi( 7, bi, r )].xyz, BK[BKi( 8, bi, r )].xyz );
				var b9 = BK[BKi( 9, bi, r )]; var b10 = BK[BKi( 10, bi, r )];
				var axis = b9.xyz;
				int bodyIdx = (int)round( b9.w );
				var target = BK[BKi( tf, bi, r )].xyz;
				var lam = BK[BKi( lf, bi, r )].xyz;
				bool spin = BK[BKi( 11, bi, r )].w > 0.5f;
				var rb = BK[BKi( 14, bi, r )].xyz;
				var ii = Dm.M( BK[BKi( 15, bi, r )].xyz, BK[BKi( 16, bi, r )].xyz, BK[BKi( 17, bi, r )].xyz );
				var vp = k >= 0 ? (ang ? LzSpin( r, sb, k ) : LzAt( r, sb, k, rr, true )) : Vector3.Zero;
				var fv = Dm.Ldot( f, vp );
				if ( c >= 0 ) fv = fv - Dm.Ldot( f, LzAt( r, sb, c, rc, true ) );
				if ( bodyIdx >= 0 )
				{
					var bv = bodyIdx == 0 ? vb0 : (bodyIdx == 1 ? vb1 : (bodyIdx == 2 ? vb2 : vb3));
					var bw = bodyIdx == 0 ? wb0 : (bodyIdx == 1 ? wb1 : (bodyIdx == 2 ? wb2 : wb3));
					var wv = spin ? cross( bw, rb ) + bv : bv;
					fv = fv - Dm.Ldot( f, wv );
				}
				var e = fv - target;
				var l = new Vector3( dot( e, Dm.Col0( kinv ) ), dot( e, Dm.Col1( kinv ) ), dot( e, Dm.Col2( kinv ) ) ) * -1f;
				var whole = l;
				l = l + lam;
				var tang = new Vector3( 0f, l.y, l.z );
				float an = dot( l, axis );
				float tt = dot( tang, tang );
				float s = sqrt( tt ) * mu;
				var gvv = new Vector3( -s, l.y, l.z );
				var way = new Vector3( l.x - an, l.y, l.z );
				float over = dot( gvv, l );
				float den = dot( gvv, way ) + Kv250;
				float fr = over > 0f ? over / den : 0f;
				var lnew = pin ? l : (an < 0f ? Vector3.Zero : l - way * fr);
				var d = pin ? whole : lnew - lam;
				if ( ang ) { moved = d * d + moved; LzPush( r, sb, k, Dm.P( Vector3.Zero, d ) ); }
				else Push7( r, sb, bi, d, ref moved, f, k, c, rr, rc, bodyIdx, b10.w, spin, rb, ii, ref vb0, ref vb1, ref vb2, ref vb3, ref wb0, ref wb1, ref wb2, ref wb3 );
				BK[BKi( lf, bi, r )] = new Vector4( lam + d, push ? 0f : BK[BKi( lf, bi, r )].w );
			}
			for ( int q = 0; q < MaxRows; q++ )
			{
				if ( q >= nr ) break;
				var g0 = RW[RWi( 0, q, r )]; var g1 = RW[RWi( 1, q, r )];
				int c = (int)g0.x, p = (int)g0.y;
				float kk = g0.z, t = push ? g1.w : g0.w;
				var u = g1.xyz;
				var acc = RW[RWi( 2, q, r )];
				float r0 = push ? acc.y : acc.x;
				Vector3 wc, wp;
				LzSpins( r, sb, c, out wc, out wp );
				float v = dot( wc, u ) - dot( wp, u );
				float x = ((0f - v) - t) * kk;
				float d = 0f > x - r0 ? r0 : x;
				float fneg = 0f - d;
				moved = new Vector3( fneg * fneg + moved.x, x * x + moved.y, x * x + moved.z );
				var pp = u * -fneg;
				LzPush( r, sb, p, Dm.P( Vector3.Zero, pp ) );
				LzPush( r, sb, c, Dm.P( Vector3.Zero, pp * -1f ) );
				r0 -= d;
				RW[RWi( 2, q, r )] = push ? new Vector4( acc.x, r0, 0f, 0f ) : new Vector4( r0, acc.y, 0f, 0f );
			}
			if ( !(dot( moved, moved ) >= 1.17549435e-38f) ) break;
		}
	}

	/// <summary>applied(): the blocks' and rows' impulses as spatial impulses per part (into ACC, added to what is there).</summary>
	void Applied( int r, int nb, int nr, bool push )
	{
		int b = r * Parts;
		int lf = push ? 13 : 11;
		for ( int bi = 0; bi < MaxBlocks; bi++ )
		{
			if ( bi >= nb ) break;
			var b0 = BK[BKi( 0, bi, r )];
			int k = (int)b0.x, c = (int)b0.y;
			if ( k < 0 ) continue;
			int flags = (int)b0.z;
			if ( push && (flags & 4) != 0 ) continue;
			var l = BK[BKi( lf, bi, r )].xyz;
			if ( (flags & 2) != 0 ) { ACC[(b + k) * 2 + 1] = new Vector4( ACC[(b + k) * 2 + 1].xyz + l, 0f ); continue; }
			var f = Dm.M( BK[BKi( 3, bi, r )].xyz, BK[BKi( 4, bi, r )].xyz, BK[BKi( 5, bi, r )].xyz );
			float scale = push ? 1f : BK[BKi( 1, bi, r )].w;
			var imp = Dm.Dcols( f, l ) * scale;
			var rr = BK[BKi( 1, bi, r )].xyz;
			ACC[(b + k) * 2] = new Vector4( ACC[(b + k) * 2].xyz + imp, 0f );
			ACC[(b + k) * 2 + 1] = new Vector4( ACC[(b + k) * 2 + 1].xyz + cross( rr, imp ), 0f );
			if ( c >= 0 )
			{
				var rc = BK[BKi( 2, bi, r )].xyz;
				var m = imp * -1f;
				ACC[(b + c) * 2] = new Vector4( ACC[(b + c) * 2].xyz + m, 0f );
				ACC[(b + c) * 2 + 1] = new Vector4( ACC[(b + c) * 2 + 1].xyz + cross( rc, m ), 0f );
			}
		}
		for ( int q = 0; q < MaxRows; q++ )
		{
			if ( q >= nr ) break;
			var g0 = RW[RWi( 0, q, r )];
			int c = (int)g0.x, p = (int)g0.y;
			var acc = RW[RWi( 2, q, r )];
			float lambda = -(push ? acc.y : acc.x);
			var a = RW[RWi( 1, q, r )].xyz * -lambda;
			ACC[(b + c) * 2 + 1] = new Vector4( ACC[(b + c) * 2 + 1].xyz + a, 0f );
			ACC[(b + p) * 2 + 1] = new Vector4( ACC[(b + p) * 2 + 1].xyz - a, 0f );
		}
	}

	/// <summary>ragdoll.rs middle (3398-3408): every world contact block's velocity impulse (frame(n) . lambda) into
	/// doll.contact with ContactRecord::add (bump.rs 313-340: Gate { ragdoll, not flagged, no damages }, the body's mass).
	/// World blocks: no partner part (c -1), not pinned (grips, neighbours), not a constraint, no moving body.</summary>
	void RecordContacts( int r, int nb )
	{
		float mass = 0f;
		for ( int k = 0; k < Parts; k++ ) mass += PartMass[k];
		var rec = ContactRec[r];
		for ( int bi = 0; bi < MaxBlocks; bi++ )
		{
			if ( bi >= nb ) break;
			var b0 = BK[BKi( 0, bi, r )];
			if ( (int)b0.y >= 0 || (int)b0.z != 0 || BK[BKi( 9, bi, r )].w >= 0f ) continue;
			var f = Dm.M( BK[BKi( 3, bi, r )].xyz, BK[BKi( 4, bi, r )].xyz, BK[BKi( 5, bi, r )].xyz );
			var imp = Dm.Dcols( f, BK[BKi( 11, bi, r )].xyz );
			float m2 = dot( imp, imp ), mag = sqrt( m2 ), old = rec.x;
			if ( m2 > old * old || old == 0f )
			{
				rec.x = Kv50 - mag >= 0f ? Kv50 : mag;
				rec.z = b0.x;
				rec.y += rec.x;
				rec.w = 1f;
			}
			else if ( m2 > ((Kv51 * Kv51) * mass) * mass ) rec.y = mag + rec.y;
		}
		ContactRec[r] = rec;
	}

	// ======================================================================================================================
	// Ragdoll::step: begin, finish (impulses_g), middle, end
	void RagdollStep( int r, int sb, RagdollBrain brain, bool hasBrain, int driveOn, float h, float elapsed )
	{
		int b = r * Parts;
		// begin
		for ( int i = 0; i < Parts; i++ )
		{
			int t = Touch[b + i];
			Touch[b + i] = (t & ~Ki415) | ((t >> 3) & 4);
		}
		var misc = hasBrain ? brain.DriveMisc[r] : Vector4.Zero;
		float lift = driveOn != 0 ? misc.x : 0f;
		var accel = driveOn != 0 ? misc.yzw : Vector3.Zero;
		// the joints: a rigid drive sets each joint's stiffness to its blend, mode 3 (Joint::new with a Rigid)
		for ( int j = 0; j < Joints; j++ )
		{
			var js = JS[r * Joints + j];
			float stiff = driveOn == 1 ? clamp( brain.DriveTarget[r * Joints + j].w, 0f, 1f ) : 0f;
			JS[r * Joints + j] = new Vector4( stiff, js.x, driveOn == 1 ? 3f : 0f, js.w > 0.5f || js.z > 0.5f || js.x > 0f ? 1f : 0f );
		}
		float spinCap = driveOn == 1 ? Kv5 * Tau : Tau;
		var up = AxisY();
		var fall = up * (-Kv34 * (1f - lift)) + accel;
		ArticBuild( r, sb, true );
		// lt: the drive's torques and forces, then the muscles
		for ( int k = 0; k < Parts; k++ )
		{
			var tq = hasBrain && driveOn != 0 ? brain.PartTorque[b + k].xyz : Vector3.Zero;
			var fo = hasBrain && driveOn != 0 ? brain.PartForce[b + k].xyz : Vector3.Zero;
			LT0[sb + k] = new Vector4( fo, 0f );
			LT1[sb + k] = new Vector4( tq, 0f );
		}
		if ( hasBrain && driveOn != 0 ) Muscles( r, sb, brain, driveOn, h );
		else for ( int j = 0; j < Joints; j++ ) { JointTorque[r * Joints + j] = Vector4.Zero; HingeB[r * Joints + j] = Vector4.Zero; }
		// vo: the velocity of each part's point at the origin; the root's from the step before (rage_vo)
		for ( int k = 0; k < Parts; k++ ) VO[b + k] = new Vector4( SV[sb + k].xyz - cross( SW[sb + k].xyz, SX[sb + k].xyz ), 0f );
		if ( RageVo[b].w > 0.5f ) VO[b] = RageVo[b];
		RageVo[b] = Vector4.Zero;
		// seen: the frames as the step began (the sweeps' and leaving tests' last pose)
		for ( int k = 0; k < Parts; k++ ) { SeenX[b + k] = new Vector4( SO[SL()].xyz + SX[sb + k].xyz, 1f ); SeenQ[b + k] = Dm.QuatFromRows( Rows( sb, k ) ); }
		for ( int k = 0; k < Parts; k++ ) Moved( sb, k, SV[sb + k].xyz, SW[sb + k].xyz, h );
		Rejoin( r, sb );
		for ( int k = 1; k < Parts; k++ ) VO[b + k] = new Vector4( SV[sb + k].xyz - cross( SW[sb + k].xyz, SX[sb + k].xyz ), 0f );
		var back = Recentre( r, sb );
		for ( int k = 0; k < Parts; k++ ) VO[b + k] = new Vector4( VO[b + k].xyz + cross( back, SW[sb + k].xyz ), 0f );
		ArticBuild( r, sb, false );
		var xr = SX[sb].xyz;
		for ( int k = 0; k < Parts; k++ )
		{
			var f = fall * PartMass[k];
			LT0[sb + k] = new Vector4( LT0[sb + k].xyz + f, 0f );
			LT1[sb + k] = new Vector4( LT1[sb + k].xyz + cross( SX[sb + k].xyz - xr, f ), 0f );
		}
		Limits( r, sb, h );
		// fc: the velocity the forces alone give (Artic::forces), for the contact targets
		for ( int k = 0; k < Parts; k++ ) SetLD( sb, k, Dm.P( LT0[sb + k].xyz * h, LT1[sb + k].xyz * h ) );
		SolveF( r, sb );
		for ( int k = 0; k < Parts; k++ ) { FC[(b + k) * 2] = new Vector4( LD0[sb + k].xyz, 0f ); FC[(b + k) * 2 + 1] = new Vector4( LD1[sb + k].xyz, 0f ); }
		// qd0: the base velocities of the solve (angular, and linear of the point at the root)
		for ( int k = 0; k < Parts; k++ )
		{
			var w = SW[sb + k].xyz;
			LB0[sb + k] = new Vector4( w, 0f );
			LB1[sb + k] = new Vector4( VO[b + k].xyz + cross( w, xr ), 0f );
		}
		int nb = Contacts( r, sb, h, elapsed, brain, hasBrain );
		int nr = LimitRows( r, sb, h );
		var o = SO[SL()].xyz;
		// finish
		// (a body nobody is in any more, or that nothing drives, is swept fewer times: there is no balance for a
		// softer contact to upset)
		bool limp = driveOn == 0 || (hasBrain && (int)brain.HealthState[r].z == RagdollBrain.HpDeadState);
		int sweeps = limp ? min( LimpSweeps, Ki23 ) : Ki23;
		ImpulsesG( r, sb, nb, nr, false, sweeps );
		RecordContacts( r, nb );
		// middle: the warm starts kept, grips that snap, the impulses and forces into velocities
		for ( int bi = 0; bi < MaxBlocks; bi++ )
		{
			if ( bi >= nb ) break;
			float hr = BK[BKi( 2, bi, r )].w;
			if ( hr < 0f ) continue;
			int hl = (int)round( hr );
			int list = hl >= 1000 ? Parts + (hl - 1000) / MaxHeld : hl / MaxHeld;
			int slot = hl >= 1000 ? (hl - 1000) % MaxHeld : hl % MaxHeld;
			HD[HI( r, list, slot )] = new Vector4( BK[BKi( 11, bi, r )].xyz, 0f );
		}
		for ( int g = 0; g < MaxGrips; g++ )
		{
			int gi = r * MaxGrips + g;
			var ga = GA[gi];
			if ( ga.y < 0.5f || ga.z <= 0f ) continue;
			for ( int bi = 0; bi < MaxBlocks; bi++ )
			{
				if ( bi >= nb ) break;
				var b0 = BK[BKi( 0, bi, r )];
				if ( (int)b0.z != 1 || (int)b0.x != (int)round( ga.x ) ) continue;
				if ( length( BK[BKi( 11, bi, r )].xyz ) > ga.z * h ) GA[gi] = Vector4.Zero;
			}
		}
		for ( int k = 0; k < Parts; k++ )
		{
			var pf = PendF[b + k]; var pt = PendT[b + k];
			// pending: the impulse and its moment about the root
			ACC[(b + k) * 2] = new Vector4( pf.xyz, 0f );
			ACC[(b + k) * 2 + 1] = new Vector4( pt.xyz - cross( o + xr, pf.xyz ), 0f );
			PendF[b + k] = Vector4.Zero; PendT[b + k] = Vector4.Zero;
		}
		Applied( r, nb, nr, false );
		VelocitiesNew( r, sb, h );
		float damp = (-Kv78) * h + 1f;
		for ( int k = 0; k < Parts; k++ )
		{
			var v = SV[sb + k].xyz; var w = SW[sb + k].xyz;
			float sv = length( v ), sw = length( w );
			if ( sv > Kv63 ) v *= Kv63 / sv;
			if ( sw > spinCap ) w *= spinCap / sw;
			SV[sb + k] = new Vector4( v * damp, 0f );
			SW[sb + k] = new Vector4( w * damp, 0f );
		}
		for ( int k = 0; k < Parts; k++ ) VO[b + k] = new Vector4( SV[sb + k].xyz - cross( SW[sb + k].xyz, SX[sb + k].xyz ), 1f );
		// end: the push solve from rest, its pseudo-velocities moved, rejoined, recentred
		for ( int k = 0; k < Parts; k++ ) { LB0[sb + k] = Vector4.Zero; LB1[sb + k] = Vector4.Zero; }
		ImpulsesG( r, sb, nb, nr, true, sweeps );
		for ( int bi = 0; bi < MaxBlocks; bi++ )
		{
			if ( bi >= nb ) break;
			float hr = BK[BKi( 2, bi, r )].w;
			if ( hr < 0f ) continue;
			int hl = (int)round( hr );
			int list = hl >= 1000 ? Parts + (hl - 1000) / MaxHeld : hl / MaxHeld;
			int slot = hl >= 1000 ? (hl - 1000) % MaxHeld : hl % MaxHeld;
			HE[HI( r, list, slot )] = new Vector4( BK[BKi( 13, bi, r )].xyz, 0f );
		}
		bool pushed = nb > 0 || nr > 0;
		if ( pushed )
		{
			for ( int k = 0; k < Parts; k++ ) { ACC[(b + k) * 2] = Vector4.Zero; ACC[(b + k) * 2 + 1] = Vector4.Zero; }
			Applied( r, nb, nr, true );
			for ( int k = 0; k < Parts; k++ ) SetLD( sb, k, Dm.P( ACC[(b + k) * 2].xyz, ACC[(b + k) * 2 + 1].xyz ) );
			SolveF( r, sb );
			var w0 = SW[sb].xyz;
			for ( int k = 0; k < Parts; k++ )
			{
				var wl = GetLD( sb, k );
				var pv = Dm.AtPoint( wl, SX[sb + k].xyz - xr );
				var pw = wl.a;
				float lv = length( pv ), lw = length( pw );
				if ( lv > Kv558 / h ) pv *= (Kv558 / h) / lv;
				if ( lw > Kv581 / h ) pw *= (Kv581 / h) / lw;
				Moved( sb, k, pv * damp, pw * damp, h );
			}
			SV[sb] = new Vector4( Dm.AtPoint( Dm.P( SW[sb].xyz, SV[sb].xyz ), SX[sb].xyz ), 0f );
			Rejoin( r, sb );
			for ( int k = 1; k < Parts; k++ ) VO[b + k] = new Vector4( SV[sb + k].xyz - cross( SW[sb + k].xyz, SX[sb + k].xyz ), 1f );
			var s2 = Recentre( r, sb );
			for ( int k = 0; k < Parts; k++ )
			{
				var w = k == 0 ? w0 : SW[sb + k].xyz;
				VO[b + k] = new Vector4( VO[b + k].xyz + cross( s2, w ), 1f );
			}
		}
		RageVo[b] = VO[b];
		// sleep (agents' tolerances are zero: they never sleep)
		float mean = 0f;
		for ( int k = 0; k < Parts; k++ ) mean += dot( SV[sb + k].xyz, SV[sb + k].xyz ) + dot( SW[sb + k].xyz, SW[sb + k].xyz );
		mean *= 1f / Parts;
		float tv = driveOn != 0 ? 0f : Kv51, tw2 = driveOn != 0 ? 0f : Kv570, tm = driveOn != 0 ? 0f : Kv60;
		var v0 = SV[sb].xyz; var ww0 = SW[sb].xyz;
		if ( dot( v0, v0 ) <= tv && dot( ww0, ww0 ) <= tw2 && mean <= tm )
		{
			if ( Mode[r] == 1 ) { Still0[r] = Still0[r] + 1; if ( Still0[r] >= Ki189 ) Mode[r] = 0; }
			if ( Mode[r] != 1 ) { Still1[r] = Still1[r] + 1; if ( Still1[r] >= Ki127 ) Mode[r] = 2; }
		}
		else if ( Mode[r] == 1 ) { Still0[r] = 0; Still1[r] = 0; }
		else Mode[r] = 1;
		Asleep[r] = Mode[r] == 2 && lift == 0f && !HasGrips( r ) && !(hasBrain && BrainHolds( r, brain, false )) ? 1 : 0;
	}

	// ======================================================================================================================
	// debug draw: the unit capsule mesh copied once per part (scene mesh "ragdoll_capsule", virtualCopies MaxRagdolls * 21)
	protected override void OnUpdate()
	{
		bool show = DebugDraw && Count > 0;
		GameObject.Visible = show;
		GameObject.VirtualCopies = show ? Count * Parts : 0;
		GameObject.CurvedBounds = true;
		if ( show )
		{
			var cam = PlanetSpace.CameraLocal();
			WorldPosition = Isl.ToSbox( PlanetSpace.ToWorld( cam ) );
		}
	}

	int CopyOf( uint index ) => (int)(index / (uint)max( VerticesPerCopy, 1 ));
	bool CopyLive( int copy ) => copy >= 0 && copy < Count * Parts && Alive[copy / Parts] != 0;

	[Draw( TwoSided = true )]
	GeometryBounds Envelope( in GeometryBounds bounds )
	{
		var b = bounds;
		int copy = CopyOf( bounds.SourceMin );
		if ( !CopyLive( copy ) ) { b.Valid = true; b.Visible = false; return b; }
		var r0 = Rec[(copy % Parts) * 6];
		float scale = max( r0.x, r0.y );
		var world = PlanetSpace.ToWorld( PartPosition[copy].xyz );
		b.Center = Isl.ToSbox( world );
		b.Radius = (r0.y + r0.x) * 1.1f / Isl.Inch;
		b.Error = bounds.Error * scale;
		b.Valid = true;
		return b;
	}

	[Draw( TwoSided = true )]
	VertexOutput PlaceVertex( in Vertex v )
	{
		int copy = CopyOf( v.Index );
		if ( !CopyLive( copy ) ) return Render.Project( WorldPosition, v.Normal );
		var r0 = Rec[(copy % Parts) * 6];
		var p = Isl.FromSbox( v.Position ) - Isl.FromSbox( WorldPosition );
		float sgn = p.y < 0f ? -1f : 1f;
		float y = abs( p.y ) <= 1f ? p.y * r0.y : sgn * r0.y + (p.y - sgn) * r0.x;
		var local = new Vector3( p.x * r0.x, y, p.z * r0.x );
		var q = PartRotation[copy];
		var chart = PartPosition[copy].xyz + Dm.QRot( q, local );
		var normal = Dm.QRot( q, Isl.DirFromSbox( v.Normal ) );
		var o = Render.Project( Isl.ToSbox( PlanetSpace.ToWorld( chart ) ), Isl.DirToSbox( PlanetSpace.NormalToWorld( chart, normal ) ) );
		o.Uv = new Vector2( (float)(copy % Parts), (float)(copy / Parts) );
		return o;
	}

	[Draw( TwoSided = true )]
	Color Shade( in Surface s )
	{
		if ( Render.IsDepthPass ) return Color.White;
		int part = (int)round( s.Uv.x );
		var albedo = new Vector3( 0.9f, 0.55f, 0.15f );
		if ( part >= 1 && part <= 3 ) albedo = new Vector3( 0.25f, 0.55f, 0.95f );
		else if ( part >= 4 && part <= 6 ) albedo = new Vector3( 0.1f, 0.25f, 0.7f );
		else if ( part >= 7 && part <= 10 ) albedo = new Vector3( 0.25f, 0.7f, 0.3f );
		else if ( part == 11 || part == 12 ) albedo = new Vector3( 0.95f, 0.85f, 0.25f );
		else if ( part >= 13 && part <= 16 ) albedo = new Vector3( 0.95f, 0.3f, 0.3f );
		else if ( part >= 17 ) albedo = new Vector3( 0.65f, 0.12f, 0.2f );
		return Lighting.Standard( s with { Albedo = albedo, Roughness = 0.55f, Metalness = 0f, Emissive = Vector3.Zero } );
	}
}
