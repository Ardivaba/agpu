/// <summary>
/// Room 9, The Singularity: the finale. The ninth fold, a room folded into a point, hangs at head height in the middle
/// of the room: a black hole (the Pin Singularity of terryball-gpu, brought down to room size). The room's rubble and
/// balls lift off the floor and fall into orbit round it as a glowing disk, the floor bends up towards it, the picture
/// lenses round it with a photon ring, and it drones with the disk's real spin. It pulls on Terry too: the pull is the
/// room's Peril, and inside the kill radius it takes him (Visitor.Respawn).
///
/// Dr. June Hale is at its horizon. The handshake (STORY.md section 6): while the narrator has asked (Asked, mirrored from
/// Room.SetAsked), every punch (left mouse) that lands on the horizon raises EvB and cracks light through it; the third
/// raises EvC and unfolds it: the dark disk turns to light and floods the room, the hole lets go (a ring of light runs
/// out, the debris float free in the glow), the wall clock ticks 4:40 → 4:41, and a bright after-image hangs where the
/// hole was for as long as anyone stays (STORY asks for at least 15 s). After the unfold nothing pulls or kills.
///
/// Everything runs off ONE function, WellAt: the hole's potential at a point. The debris fall down its gradient inside
/// the physics solver (OnPhysicsStep), Terry is pulled by it (Pull), the floor bends by it (Warp in Draw), light bends
/// by it, α = 4Φ/c² (Lens), and the drone reads it at the listener (OnAudio). Bodies: the debris and six static slabs
/// that hold them in are spawned once, into explicit physics slots 1312..2591 (InstrumentBodies.glsl), never destroyed,
/// and fall to the floor and sleep while the room sleeps.
/// </summary>
[Title( "The Singularity" ), Category( "Hypercube" ), Icon( "brightness_1" ), RenderOrder( 100 )]
public sealed class Singularity : RoomShow
{
	// ---------------------------------------------------------------- counts and slots
	public const int Debris = 48;
	public const int Balls = 6;                       // the first six debris are balls, the rest rubble
	public const int DebrisSlot = 1312, SlabSlot = 2586;   // debris 1312.., slabs 2586..2591 (reserved: 1312..2591)
	// ---------------------------------------------------------------- the hole (inches, seconds)
	public const float GM = 4.95e7f;          // G·M (in³/s²): orbits at 100 in take about 1 s
	public const float C = 3000;              // the room's speed of light: r_s = 2GM/c² = 11 in
	public const float Soft = 20;             // softening of the centre
	public const float Height = -100;         // the hole's height in room axes (the floor is at -192)
	public const float VisitorShare = 0.15f;  // the share of the pull Terry feels (within 95 in: a calm stand within punching reach is safe; he stalls at about 60 in)
	public const float KillRadius = 30;       // inside this the hole takes him
	public const float PunchReach = 100;      // how far from his eye a punch reaches the horizon (from the edge of the door's safe spot, about 122 in out)
	public const float ShockSpeed = 700, ShockWidth = 40, ShockPotential = 2.2e5f;
	public const float Gravity = 800;         // the world's (in/s²)
	public const float Hold = 15;             // the after-image holds at least this long (STORY: 15 s)
	/// <summary>The engine's ragdoll pool: slots maxBodies .. + maxRagdolls x ragdollParts (project.json: 8192, the
	/// defaults 32 x 24). A dead visitor's parts are there; the pull takes them too.</summary>
	public const int RagdollBase = 8192, RagdollSlots = 32 * 24;

	// ---------------------------------------------------------------- the puzzle: "Hit it, then hide" (PUZZLES.md 9, PUZZLE_RESEARCH.md 7.3.9)
	/// <summary>DeathCause: pulled in walking (the horizon), or dragged in by a surge in the open.</summary>
	public const int CauseHorizon = 1, CauseSurge = 2;
	/// <summary>No chime on the solve: the unfold is the one bright sound (PACING.md 4.9).</summary>
	protected override float SolveVolume => 0;
	/// <summary>The dark (turn 6) silences the whole room: the shell's hum and the beds go with it.</summary>
	public override float Silence => Blackout;
	/// <summary>The tail: TailAfter seconds after the unfold (her last line done, then 3 s of silence) the hum plays once on
	/// the piano, slowly: her dad's tune, the room 8 phrase (steps 3 5 7 8 7: A3 D4 G4 A4 G4).</summary>
	static readonly float[] TailHz = { 220, 293.66f, 392, 440, 392 };
	public const float TailAfter = 23, TailGap = 0.95f;
	[State] int TailNote;
	/// <summary>The disk's gap: a sector kept clear (degrees wide), turning once every GapTurn seconds. Punches land only
	/// through it (or over the disk, from a jump).</summary>
	public const float GapWidth = 60, GapTurn = 12;
	/// <summary>The disk the punch has to get through: from DiskIn to DiskOut round the hole, in its plane.</summary>
	public const float DiskIn = 30, DiskOut = 150;
	/// <summary>A surge: SurgeWarn seconds of warning, then SurgeFor seconds of SurgePull (in/s², towards the hole) on
	/// whoever stands in the open. Every SurgeEvery seconds, and SurgeWarn after every landed hit. Behind a slab the pull is
	/// cut to ShelterCut. None before June asks; until his first hit they run at Training strength, out to 110 in only, and can't kill.</summary>
	public const float SurgeEvery = 12, SurgeWarn = 1.5f, SurgeFor = 2, SurgePull = 2400, ShelterCut = 0.15f, Training = 0.5f;
	/// <summary>The six cover slabs: standing round the hole at CoverRadius (at 30° + 60° k; the door at 180° faces the
	/// gap between two), CoverHalfWidth across, CoverHalfDepth deep, CoverHeight tall.</summary>
	public const int Covers = 6;
	public const float CoverRadius = 100, CoverHalfWidth = 26, CoverHalfDepth = 6, CoverHeight = 100;
	[State] public float WarnAt = -100, NextSurge = -100;
	/// <summary>The current surge's strength, fixed when it starts: 0 a training surge (before his first hit: half strength,
	/// stopping 110 in out), 1 lethal, 0.5 lethal held back (four deaths here: June holds it).</summary>
	[State] public float SurgeKind;
	[State] public int Surges, Blocked;
	/// <summary>The last blocked punch: where the debris stopped it (xyz) and when (w).</summary>
	[State] public Vector4 Block = new Vector4( 0, 0, 0, -100 );
	/// <summary>First-time tells done: 1 the surge, 2 a blocked punch.</summary>
	[State] int Told;
	/// <summary>When he was asked (the first surge waits for SG-SURGE: it comes FirstSurgeAfter seconds later, and it can't kill).</summary>
	[State] public float AskedAt = -100;
	public const float FirstSurgeAfter = 9;
	/// <summary>
	/// Turn 6, the dark (PACING.md 4.9): hit 2's surge has a long tell (DarkTell seconds: the riser stretched). If he's
	/// behind a slab when it should pull, it doesn't: every light and every sound in the room goes for DarkFor seconds
	/// (DarkAt; the narrator plays SG-DARK after it), the light comes back over DarkBack seconds, the disk is thin, its
	/// gap opens wide and turns to face him, and no surge comes again: she's holding it. In the open it's a normal
	/// lethal surge, and the turn waits for the next surge.
	/// </summary>
	public const float DarkTell = 2.5f, DarkFor = 1.5f, DarkBack = 1.5f, HeldGapWidth = 110;
	/// <summary>When the dark began (-100: not yet); the gap's angle once she holds it (it stops turning, facing him).</summary>
	[State] public float DarkAt = -100;
	[State] float HeldGap;
	/// <summary>0..1: how dark the room is (1 during the blackout, easing back).</summary>
	public float Blackout => DarkAt < 0 ? 0 : 1 - MathX.SmoothStep( DarkFor, DarkFor + DarkBack, Time.Now - DarkAt );
	/// <summary>She's holding the hole (after the dark): no more surges.</summary>
	public bool Held => DarkAt > 0;
	/// <summary>The cover slab (0..5) that shelters the visitor right now, or -1.</summary>
	[State] public int ShelterK = -1;
	/// <summary>The recorded beds: x the drone's next segment, y its count, z the shelter bed's next segment, w its count.</summary>
	[Local] Vector4 Beds;

	public bool Spawned => SpawnedAt > -50;
	[State] public float SpawnedAt = -100;
	/// <summary>0..1: the hole grows as the room wakes.</summary>
	[State] public float Grow;
	[State] bool Close;
	// ---- the handshake
	/// <summary>Punches on the horizon while Asked (EvB each; the third unfolds it).</summary>
	[State] public int Hits;
	[State] public int Punches;               // every punch that landed on the horizon
	/// <summary>The last punch on the horizon: the direction from the hole (xyz) and when (w).</summary>
	[State] public Vector4 Hit = new Vector4( 0, 0, 1, -100 );
	/// <summary>The horizon opened (the unfold): nothing pulls or kills after it.</summary>
	public bool Unfolded => UnfoldAt >= 0;
	/// <summary>Time.Now of the unfold (-1 before).</summary>
	[State] public float UnfoldAt = -1;
	// Deaths: RoomShow's (PUZZLES.md 0)

	/// <summary>A visitor's body lies in the room (his ragdoll): the pull scans the ragdoll pool while it does.</summary>
	[State] public bool BodyHere;
	// ---- the ragdoll's parts in this room (a member list: the pool is scanned 48 slots a substep, never all at once)
	[State, Size( 24 )] int[] Parts;
	[State] int PartCount;
	[State] int ScanAt;
	// ---- what the sound reads from the bodies
	[State] public float DiskSpin;            // mean angular speed round the hole (rad/s)
	[State] public float EatenAt = -100;
	/// <summary>What the sound reads from the bodies: x the debris nearest the ear (-1 none), y how loud its pass is, z this
	/// tick's knocks. (Not "near": fields are macros in the GLSL, and SgSphereHit has a member near.)</summary>
	[Local] Vector3 Ear = new Vector3( -1, 0, 0 );
	[Local, Size( 48 )] float[] lastSpeed;
	// the debris as drawn this frame (centre and drawn radius), gathered once a frame for the traced draw
	[Local, Size( 16 )] Vector4[] shownA;
	[Local, Size( 16 )] Vector4[] shownB;
	[Local, Size( 16 )] Vector4[] shownC;

	[Glsl( "uint({0})" )] static Rigidbody BodyAt( int index ) => default;

	public Vector3 Centre => WorldPosition + new Vector3( 0, 0, Height );
	/// <summary>The disk's normal: tipped a little, so the disk reads from the floor.</summary>
	public static Vector3 Axis => new Vector3( 0.22f, 0.12f, 1 ).Normal;
	public float SinceUnfold => Unfolded ? Time.Now - UnfoldAt : -1;

	// ---------------------------------------------------------------- the one function
	/// <summary>How heavy the hole is now (0..1): it grows as the room wakes, and lets go over 2 s when it unfolds.</summary>
	public float Mass => Grow * (Unfolded ? 1 - MathX.SmoothStep( 0, 2, Time.Now - UnfoldAt ) : 1);

	/// <summary>
	/// THE function: the hole's potential at p (in²/s², negative near it), for a hole at c of relative mass m, `since`
	/// seconds after the unfold (negative before): a softened point mass, and after the unfold a ridge of potential
	/// running outwards (the ring of light that frees everything). Debris fall down its gradient (OnPhysicsStep), Terry
	/// is pulled by it (Pull), the floor bends by it (Warp), light bends by it (Lens), the drone hears it (OnAudio).
	/// </summary>
	public static float WellAt( Vector3 p, Vector3 c, float m, float since )
	{
		float r = (p - c).Length;
		float well = -GM * m / MathF.Sqrt( r * r + Soft * Soft );
		if ( since > 0 )
		{
			float x = (r - ShockSpeed * since) / ShockWidth;
			well += ShockPotential * MathF.Exp( -x * x ) * MathF.Exp( -0.8f * since ) * MathX.SmoothStep( 0, 40, r );
		}
		return well;
	}

	/// <summary>The pull at p: minus WellAt's gradient (central differences of the same function).</summary>
	public static Vector3 PullAt( Vector3 p, Vector3 c, float m, float since )
	{
		const float e = 2;
		return -new Vector3( WellAt( p + Vector3.Forward * e, c, m, since ) - WellAt( p - Vector3.Forward * e, c, m, since ),
			WellAt( p + Vector3.Left * e, c, m, since ) - WellAt( p - Vector3.Left * e, c, m, since ),
			WellAt( p + Vector3.Up * e, c, m, since ) - WellAt( p - Vector3.Up * e, c, m, since ) ) / (2 * e);
	}

	public float Well( Vector3 p ) => WellAt( p, Centre, Mass, SinceUnfold );

	/// <summary>The horizon's radius now (2GM/c²), and the shadow it casts (2.6 r_s).</summary>
	public float Horizon => 2 * GM * Mass / (C * C);
	public float Shadow => 2.6f * Horizon;

	/// <summary>The pull on a visitor (Visitor adds it to his velocity): a share of the hole's, none after the unfold.</summary>
	public override Vector3 Pull( Vector3 p )
	{
		if ( !Awake || Unfolded ) return Vector3.Zero;
		// felt only within reach: standing at the door (and listening) is safe; walk in and it takes hold
		var to = Centre - p;
		float r = to.Length;
		var pull = PullAt( p, Centre, Mass * VisitorShare, -1 ) * (1 - MathX.SmoothStep( 55, 95, r ));
		// a surge: towards the hole from anywhere in the open; a slab cuts it to 15%; the door's mouth is always safe
		float surge = SurgeLevel();
		if ( surge > 0 && !(SurgeKind <= 0 && AtDoor( p )) )
		{
			if ( SurgeKind <= 0 ) surge *= MathX.SmoothStep( 110, 150, r );   // the first: it stops 110 in out, where the hole can't reach
			if ( ShelterOf( p ) >= 0 ) surge *= ShelterCut;
			pull += to / MathF.Max( r, 1 ) * SurgePull * surge;
		}
		return pull;
	}

	/// <summary>How hard the hole is surging now (0 none .. 1; half after four deaths here: June holds it).</summary>
	public float SurgeLevel()
	{
		float w = Time.Now - WarnAt - SurgeWarn;
		if ( w < 0 || w > SurgeFor ) return 0;
		float strength = SurgeKind <= 0 ? Training : SurgeKind;   // lessons until the first hit (fixed per surge)
		return strength * MathX.SmoothStep( 0, 0.25f, w ) * (1 - MathX.SmoothStep( SurgeFor - 0.3f, SurgeFor, w ));
	}

	/// <summary>0..1: how far the surge's tell has built (the warning), 1 while it pulls, fading after.</summary>
	public float SurgeShow()
	{
		float w = Time.Now - WarnAt;
		if ( w < 0 || w > SurgeWarn + SurgeFor + 0.6f ) return 0;
		return MathX.SmoothStep( 0, SurgeWarn, w ) * (1 - MathX.SmoothStep( SurgeWarn + SurgeFor, SurgeWarn + SurgeFor + 0.6f, w ));
	}

	/// <summary>p is in the door's mouth (the safe watch spot: the first 80 in from the hatch he came in by).</summary>
	bool AtDoor( Vector3 p )
	{
		var room = Room;
		var back = room.Prev >= 0 ? Room.Faces[room.Prev] : Vector3.Backward;
		var l = p - WorldPosition;
		return Half - l.Dot( back ) < 80 && (l - back * l.Dot( back )).WithZ( 0 ).Length < 70;
	}

	/// <summary>Cover slab k: its middle on the floor (room axes) and its across direction (its depth points at the hole).</summary>
	static Vector2 CoverAt( int k )
	{
		float a = (30 + 60 * k) * MathF.PI / 180;
		return new Vector2( MathF.Cos( a ), MathF.Sin( a ) ) * CoverRadius;
	}

	/// <summary>Which cover slab stands between p and the hole (-1: none): the line from p to the hole's middle against the six boxes.</summary>
	public int ShelterOf( Vector3 p )
	{
		var a = Local( p );
		var b = Local( Centre );
		for ( int k = 0; k < Covers; k++ )
		{
			var cc = CoverAt( k );
			var n = cc.Normal;
			var t = new Vector2( -n.y, n.x );
			float ox = (a.xy - cc).Dot( t ), oy = (a.xy - cc).Dot( n );
			float dx = (b.xy - a.xy).Dot( t ), dy = (b.xy - a.xy).Dot( n );
			float lo = 0, hi = 1;
			if ( MathF.Abs( dx ) < 1e-4f ) { if ( MathF.Abs( ox ) > CoverHalfWidth ) continue; }
			else
			{
				float t1 = (-CoverHalfWidth - ox) / dx, t2 = (CoverHalfWidth - ox) / dx;
				lo = MathF.Max( lo, MathF.Min( t1, t2 ) );
				hi = MathF.Min( hi, MathF.Max( t1, t2 ) );
			}
			if ( MathF.Abs( dy ) < 1e-4f ) { if ( MathF.Abs( oy ) > CoverHalfDepth ) continue; }
			else
			{
				float t1 = (-CoverHalfDepth - oy) / dy, t2 = (CoverHalfDepth - oy) / dy;
				lo = MathF.Max( lo, MathF.Min( t1, t2 ) );
				hi = MathF.Min( hi, MathF.Max( t1, t2 ) );
			}
			if ( lo > hi ) continue;
			float z = a.z + (b.z - a.z) * lo;
			if ( z < -Half + CoverHeight ) return k;
		}
		return -1;
	}

	/// <summary>The cover slabs are solid to the visitor: a sphere at p (radius r) pushed out of the six boxes.</summary>
	public override Vector3 Solid( Vector3 p, float r )
	{
		if ( !Spawned ) return p;
		var l = Local( p );
		if ( l.z - r > -Half + CoverHeight ) return p;
		for ( int k = 0; k < Covers; k++ )
		{
			var cc = CoverAt( k );
			var n = cc.Normal;
			var t = new Vector2( -n.y, n.x );
			float x = (l.xy - cc).Dot( t ), y = (l.xy - cc).Dot( n );
			if ( MathF.Abs( x ) > CoverHalfWidth + r || MathF.Abs( y ) > CoverHalfDepth + r ) continue;
			float qx = Math.Clamp( x, -CoverHalfWidth, CoverHalfWidth ), qy = Math.Clamp( y, -CoverHalfDepth, CoverHalfDepth );
			var d = new Vector2( x - qx, y - qy );
			float len = d.Length;
			if ( len >= r ) continue;
			Vector2 push;
			if ( len > 1e-3f ) push = d / len * (r - len);
			else push = MathF.Abs( y ) / CoverHalfDepth > MathF.Abs( x ) / CoverHalfWidth
				? new Vector2( 0, MathF.Sign( y + 1e-4f ) * (CoverHalfDepth + r - MathF.Abs( y )) )
				: new Vector2( MathF.Sign( x + 1e-4f ) * (CoverHalfWidth + r - MathF.Abs( x )), 0 );
			var world = t * push.x + n * push.y;
			l = new Vector3( l.x + world.x, l.y + world.y, l.z );
		}
		return WorldPosition + l;
	}

	/// <summary>Where the disk's gap points now (radians, in the disk's own angle: DiskAngle).</summary>
	public float GapAngle => Held ? HeldGap : MathF.Tau * (Time.Now / GapTurn - MathF.Floor( Time.Now / GapTurn )) + 2.2f;

	/// <summary>q's angle round the hole in the disk's plane (q relative to the hole).</summary>
	public static float DiskAngle( Vector3 q )
	{
		var u = Axis.Cross( Vector3.Forward ).Normal;
		return MathF.Atan2( q.Dot( u ), q.Dot( Axis.Cross( u ) ) );
	}

	/// <summary>1 inside the gap (at disk angle a), 0 in the disk.</summary>
	public float GapMask( float a )
	{
		float d = a - GapAngle;
		d -= MathF.Tau * MathF.Floor( (d + MathF.PI) / MathF.Tau );
		float half = (Held ? HeldGapWidth : GapWidth) * 0.5f * MathF.PI / 180;
		return 1 - MathX.SmoothStep( half * 0.8f, half, MathF.Abs( d ) );
	}

	/// <summary>A punch from eye: does it get through the disk? Only through the gap (a rule, not a ray march: cheap and readable).</summary>
	bool Through( Vector3 eye, Vector3 dir, float hitT, out Vector3 at )
	{
		// the disk stands between him and the hole on his side: the punch gets through where the gap is (or over the disk,
		// from high enough above its plane: a jump)
		var q = eye - Centre;
		float h = q.Dot( Axis );
		var flat = q - Axis * h;
		at = Centre + flat.Normal * MathF.Min( flat.Length * 0.6f, DiskOut * 0.6f );
		if ( h > 60 ) return true;
		return GapMask( DiskAngle( flat ) ) > 0.5f;
	}

	// ---------------------------------------------------------------- the hooks
	protected override void OnWake()
	{
		if ( !Spawned ) Spawn();
	}

	protected override void OnSleep()
	{
		Grow = 0;
		Peril = 0;
	}

	/// <summary>The first wake: six static slabs line the room (the debris stay in; Terry walks through the hatch
	/// regardless), and the debris lie scattered over the floor, the balls among them.</summary>
	void Spawn()
	{
		for ( int k = 0; k < Covers; k++ )
		{
			var cc = CoverAt( k );
			Hc.hcSpawnBox( (uint)(SlabSlot + k), WorldPosition + new Vector3( cc.x, cc.y, -Half + CoverHeight / 2 ), Rotation.FromYaw( 30 + 60 * k ),
				new Vector3( CoverHalfDepth, CoverHalfWidth, CoverHeight / 2 ), 0.6f, 0.3f );
		}
		for ( int j = 0; j < Debris; j++ )
		{
			float r = RadiusOf( j );
			var p = Scatter( j, 0 );
			Hc.hcSpawnBall( (uint)(DebrisSlot + j), p.WithZ( WorldPosition.z - Half + r + 1 ), r, j < Balls ? 2 : 0.6f + r * 0.1f, 0.6f, 0.35f, Vector3.Zero, 1 );
		}
		SpawnedAt = Time.Now;
	}

	/// <summary>Debris j's size: balls 9 in, rubble 2.5-7 in.</summary>
	public static float RadiusOf( int j ) => j < Balls ? 9 : 2.5f + 4.5f * Random.Float( Random.Hash( j, 31 ) );

	/// <summary>Where debris j lies (its `round`-th time): round the edge of the floor.</summary>
	Vector3 Scatter( int j, int round )
	{
		uint h = Random.Hash( j * 7 + round, 57 );
		float a = Random.Float( h ) * MathF.Tau;
		float r = 135 + 45 * Random.Float( h + 1u );
		return WorldPosition + new Vector3( MathF.Cos( a ) * r, MathF.Sin( a ) * r, -Half + 10 );
	}

	protected override void OnShowTick()
	{
		Grow = MathF.Min( Grow + Time.Delta / 4, 1 );
		var c = Centre;
		bool close = false;
		float peril = 0;
		int shelter = -1;
		bool bodyHere = false;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( v.Alive && v.Dead && Inside( v.Centre ) ) bodyHere = true;
			if ( !v.Living || !Inside( v.Centre ) ) continue;
			// story: a visitor came within 100 in of the hole (150 reached the door: he stands 120 in from it there)
			float d = DistanceToBody( v, c );
			if ( d < 100 ) close = true;
			if ( !Unfolded )
			{
				peril = MathF.Max( peril, MathX.Clamp( Pull( v.Centre ).Length / 1800, 0, 1 ) );
				// inside the kill radius the hole takes him (until the unfold)
				if ( d < KillRadius * Grow && Grow > 0.5f )
				{
					// taken: thrown into the hole, his body falls in after him
					Sfx.At( Sfx.Pull, (uint)Deaths, v.Centre, Sfx.Duck( Duck ), 0.9f, 1600 );   // taken: sucked in
					KillVisitor( v, (c - v.Centre).Normal * 400 * Visitor.Mass, SurgeLevel() > 0 ? CauseSurge : CauseHorizon );
				}
				// a surge coming: Peril from its first moment if he's in the open (a slab or the door's mouth is safe)
				shelter = ShelterOf( v.Centre );
				float warn = SurgeShow();
				if ( warn > 0 && SurgeKind > 0 && shelter < 0 ) peril = MathF.Max( peril, 0.35f + 0.45f * warn );
			}
			if ( Players.Input( v.Slot ).Pressed( "Attack1" ) ) Punch( v );
		}
		BodyHere = bodyHere;
		ShelterK = shelter;
		Surge();
		Progress = Hits / 3f;
		if ( close && !Close ) Raise( EvA );
		Close = close;
		Peril = peril;
		if ( Spawned && Time.Now - SpawnedAt > 0.1f ) Watch();
		Tail();
		HoleBed();
	}

	// ---- the recorded sound (Code/Sfx.gs, SOUND.md): a deep gravitational bed under the GPU's drone, the horizon's boom,
	// things swallowed, the unfold. The drone itself, the debris whooshing past and the chord stay on the GPU (OnAudio):
	// they follow the disk's real spin and velocities sample by sample.

	[Local] float EatenHeard = -100;

	void HoleBed()
	{
		if ( EatenAt > EatenHeard + 0.4f ) { EatenHeard = EatenAt; Sfx.At( Sfx.Pull, (uint)(EatenAt * 60), Centre, 0.45f * Sfx.Duck( Duck ), 1.15f, 1400 ); }
		float fade = Unfolded ? MathX.Clamp( 1 - (Time.Now - UnfoldAt) / 3, 0, 1 ) : 1;
		if ( Time.Now < Beds.x || fade <= 0 ) return;
		if ( Beds.x < Time.Now - Sfx.SegPeriod ) Beds.x = Time.Now;
		float pitch = 0.85f + 0.05f * MathF.Min( MathF.Abs( DiskSpin ), 3 );
		Beds.y += 1;
		Sfx.Seg2D( Sfx.HoleDroneSeg, (int)Beds.y, 0.4f * Grow * fade * Wake * (0.25f + 0.75f * Seen) * Sfx.Duck( Duck ) * Bed * (1 - Blackout), pitch );   // 2D: quieter from the hatch
		Beds.x += Sfx.SegPeriod / pitch;
	}

	/// <summary>
	/// The surge clock: the first (a training surge) 14 s after he comes in, then every SurgeEvery seconds, and one
	/// SurgeWarn after every landed hit (the periodic clock starts over). The tell: the riser, the floor bending deeper,
	/// the ring flaring, the drone dropping, the disk tightening; while he shelters, the muffled bed.
	/// </summary>
	void Surge()
	{
		if ( Unfolded || !Occupied || Grow < 0.9f ) return;
		// no surges until June has asked and warned him (SG-ASK, then SG-SURGE on the Tell); the first can't kill
		if ( !Asked ) return;
		if ( AskedAt < 0 ) { AskedAt = Time.Now; NextSurge = Time.Now + FirstSurgeAfter; if ( (Told & 1) == 0 ) { Told |= 1; Tell(); } }
		// turn 6: hit 2's surge is the dark if he's sheltered when it should pull
		if ( Hits == 2 && !Held && WarnAt > 0 && Time.Now >= WarnAt + SurgeWarn && Time.Now < WarnAt + SurgeWarn + 0.2f && ShelterK >= 0 )
		{
			DarkAt = Time.Now;
			WarnAt = -100;
			NextSurge = 1e9f;
			foreach ( var v in Scene.All<Visitor>() )
				if ( v.Living && Inside( v.Centre ) ) HeldGap = DiskAngle( (v.Centre - Centre) - Axis * (v.Centre - Centre).Dot( Axis ) );
			// (the narrator reads DarkAt for SG-DARK; Moment() stays the first blocked punch's, SG-BLOCK)
			return;
		}
		if ( Held ) return;
		bool idle = Time.Now - WarnAt > SurgeWarn + SurgeFor;
		if ( idle && Time.Now >= NextSurge ) StartSurge();
		float show = SurgeShow();
		if ( show > 0 && ShelterK >= 0 && Time.Now >= Beds.z )
		{
			Beds.z = Time.Now + Sfx.SegPeriod;
			Beds.w += 1;
			Sfx.Seg2D( Sfx.ShelterSeg, (int)Beds.w, 0.7f * Sfx.Duck( Duck ) * (1 - Blackout), 1 );
		}
	}

	void StartSurge()
	{
		SurgeKind = Hits == 0 ? 0 : DeathsHere >= 4 ? 0.5f : 1;
		if ( Hits == 2 && !Held )
		{
			// the long tell before the dark: the warning starts DarkTell - SurgeWarn early, the riser stretched over it
			WarnAt = Time.Now + DarkTell - SurgeWarn;
			NextSurge = WarnAt + SurgeEvery;
			Surges++;
			Sfx.Play2D( Sfx.SurgeRise, (uint)Surges, Sfx.DuckLight( Duck ), 1.47f / DarkTell );
			return;
		}
		WarnAt = Time.Now;
		NextSurge = Time.Now + SurgeEvery;
		Surges++;
		Sfx.Play2D( Sfx.SurgeRise, (uint)Surges, Sfx.DuckLight( Duck ) );
	}

	/// <summary>He's back at the door: the surge clock starts over. Landed hits stay (the story counted them).</summary>
	protected override void OnReset()
	{
		WarnAt = -100;
		NextSurge = Time.Now + SurgeEvery;
		Peril = 0;
	}

	/// <summary>How far the hole is from the visitor's body (the segment from his feet to his eye).</summary>
	static float DistanceToBody( Visitor v, Vector3 c )
	{
		var a = v.Feet + Vector3.Up * Visitor.Radius;
		var b = v.Eye;
		var ab = b - a;
		float t = MathX.Clamp( (c - a).Dot( ab ) / MathF.Max( ab.Dot( ab ), 1 ), 0, 1 );
		return (a + ab * t - c).Length - Visitor.Radius;
	}

	/// <summary>A punch: does it reach the horizon? While the narrator has asked, it counts; the third opens it.</summary>
	void Punch( Visitor v )
	{
		if ( Unfolded || Grow < 0.5f ) return;
		var h = Intersect.Sphere( v.Eye, v.Forward, Centre, MathF.Max( Shadow, 24 ) );
		if ( !h.Hit || h.Near < 0 || h.Near > PunchReach ) return;
		if ( !Through( v.Eye, v.Forward, h.Near, out var at ) )
		{
			// blocked by the disk: a dull thud in a ring of sparks
			Blocked++;
			Block = new Vector4( at.x, at.y, at.z, Time.Now );
			Sfx.At( Sfx.SparkThud, (uint)Blocked, at, 0.9f * Sfx.Duck( Duck ), 1, 1400 );
			if ( (Told & 2) == 0 ) { Told |= 2; Moment(); }
			return;
		}
		Punches++;
		var hd = (h.Point - Centre).Normal;
		Hit = new Vector4( hd.x, hd.y, hd.z, Time.Now );
		Sfx.At( Sfx.HorizonHit, (uint)Punches, h.Point, 0.85f * Sfx.Duck( Duck ), 1, 1600 );
		if ( !Asked ) return;
		// story: a punch on the horizon while asked (EvB); the third opens it (EvC: the unfold ending)
		Hits++;
		Raise( EvB );
		Progress = Hits / 3f;
		if ( Hits >= 3 ) { Unfold(); return; }
		// every landed hit makes it surge (June holds that back after six deaths here)
		if ( DeathsHere < 6 ) StartSurge();   // a fresh lethal surge 1.5 s on, even over a training one still running
	}

	/// <summary>The tail (PACING.md 4.9): the hum, once, on the piano, after her last line.</summary>
	void Tail()
	{
		if ( !Unfolded || TailNote >= 5 ) return;
		float into = Time.Now - UnfoldAt - TailAfter;
		if ( into < TailNote * TailGap ) return;
		Sfx.Play2D( Sfx.PianoSoft, (uint)(TailNote + 40), 0.55f, TailHz[TailNote] / Sfx.PianoSoftHz );
		TailNote++;
	}

	void Unfold()
	{
		UnfoldAt = Time.Now;
		Peril = 0;
		Raise( EvC );
		Solve();
		WarnAt = -100;
		Room.SetWallClock( 281 );   // 4:40 → 4:41
		Sfx.Play2D( Sfx.Unfold, 0, 0.8f );          // the peak: not ducked
		Sfx.Play2D( Sfx.ClockFlicker, 0, 0.35f );
	}

	/// <summary>
	/// The bodies, once a tick: the disk's spin for the drone, the debris nearest the ear and this tick's knocks for the
	/// sound, and the debris the hole swallowed, which the room gives back (another chunk peels off the floor's edge).
	/// </summary>
	void Watch()
	{
		var c = Centre;
		var ear = Camera.Main.WorldPosition;
		float spin = 0, count = 0, best = 1e9f, hits = 0;
		int nb = -1;
		for ( int j = 0; j < Debris; j++ )
		{
			var b = BodyAt( DebrisSlot + j );
			var p = b.Position;
			var vel = b.Velocity;
			var q = p - c;
			float r = q.Length;
			float speed = vel.Length;
			if ( lastSpeed[j] - speed > 300 ) hits += MathF.Min( (lastSpeed[j] - speed) / 900, 1 );
			lastSpeed[j] = speed;
			if ( !Unfolded && Mass > 0.3f && r < Horizon * 1.2f )
			{
				// swallowed: the room gives it back
				b.SetTransform( Scatter( j, Time.Tick ), Rotation.Identity );
				b.SetVelocity( Vector3.Zero, Vector3.Zero );
				EatenAt = Time.Now;
				lastSpeed[j] = 0;
				continue;
			}
			if ( r < 260 && r > 1 ) { spin += q.Cross( vel ).Dot( Axis ) / (r * r); count++; }
			float d = (p - ear).Length;
			if ( d < best ) { best = d; nb = j; }
		}
		DiskSpin = count > 0 ? spin / count : 0;
		Ear.x = nb;
		if ( nb >= 0 )
		{
			var b = BodyAt( DebrisSlot + nb );
			float closeness = 1 / (1 + best * best / (60 * 60));
			Ear.y = MathX.Clamp( b.Velocity.Length / 900, 0, 1.5f ) * closeness;
		}
		Ear.z = MathX.Lerp( Ear.z, hits, 0.5f );
	}

	/// <summary>
	/// Inside the solver, every substep: each debris body falls down the Well and is steered towards the circular
	/// orbit its gradient allows, flattened onto the disk (terryball's Graviton.Steer at room scale); inside the hole's
	/// reach the room's gravity gives way. After the unfold the ring of light pushes them out and they hang, weightless,
	/// slowing.
	/// </summary>
	protected override void OnPhysicsStep()
	{
		if ( !Awake || !Spawned ) return;
		float dt = PhysicsStep.Delta;
		var c = Centre;
		float m = Mass, since = SinceUnfold;
		float grip = Unfolded ? 0 : MathX.SmoothStep( 0.2f, 1, Grow );
		int count = PhysicsStep.BodyCount;
		float surgeShow = SurgeShow();
		for ( int j = 0; j < Debris; j++ )
		{
			int i = DebrisSlot + j;
			if ( i >= count ) break;
			var b = PhysicsStep.Body( i );
			if ( !b.IsDynamic ) continue;
			var p = b.Position;
			var v = b.Velocity;
			var accel = PullAt( p, c, m, since );
			var q = p - c;
			float r = q.Length;
			if ( Unfolded )
			{
				// weightless in the light: the ring pushes them out, then they drift and slow
				accel += Vector3.Up * Gravity - v * 0.6f;
			}
			else if ( grip > 0 && r > 1 )
			{
				float height = q.Dot( Axis );
				var flat = q - Axis * height;
				float rf = MathF.Max( flat.Length, 1 );
				var radial = flat / rf;
				float vc = MathF.Sqrt( MathF.Max( -accel.Dot( radial ), 0 ) * rf );
				// the gap: debris in its sector are lifted out of the plane (over or under it), so the sector stays clear
				float gap = GapMask( DiskAngle( flat ) );
				float half = 6 + 0.12f * rf + 70 * gap, over = MathF.Max( MathF.Abs( height ) - half, 0 ) * MathF.Sign( height );
				accel += Axis * (MathF.Sign( height + 0.01f ) * 2600 * gap);
				// lift-off: debris on the floor rise in turn, the nearest first
				float lift = MathX.SmoothStep( 0, 1, Grow * 2.2f - rf / 200 - 0.3f * Random.Float( Random.Hash( j, 5 ) ) );
				var want = Axis.Cross( radial ) * vc + Axis * (v.Dot( Axis ) * 0.3f - over * 3) - radial * (14 + 40 * MathX.SmoothStep( 70, 140, rf ) + 30 * (1 - lift) + 90 * surgeShow);
				float reach = (1 - MathX.SmoothStep( 200, 280, r )) * lift;
				accel = accel * lift + (want - v) * (2.2f * grip * reach);
				accel += Vector3.Up * Gravity * reach * grip;
			}
			else accel = Vector3.Zero;
			b.Velocity = v + accel * dt;
		}
		// a dead visitor's ragdoll: the pull takes it in. Its parts are found by a scan of the ragdoll pool spread over
		// the substeps (48 slots each: the whole pool in four ticks), and only the members are pulled.
		if ( !BodyHere || Unfolded ) { PartCount = 0; ScanAt = 0; return; }
		for ( int k = 0; k < 48; k++ )
		{
			int i = RagdollBase + (ScanAt + k) % RagdollSlots;
			if ( i >= count ) continue;
			var b = PhysicsStep.Body( i );
			if ( !b.IsDynamic || !Inside( b.Position ) ) continue;
			bool known = false;
			for ( int n = 0; n < 24; n++ ) if ( n < PartCount && Parts[n] == i ) known = true;
			if ( !known && PartCount < 24 ) { Parts[PartCount] = i; PartCount++; }
		}
		ScanAt = (ScanAt + 48) % RagdollSlots;
		for ( int n = 0; n < 24; n++ )
		{
			if ( n >= PartCount ) break;
			var b = PhysicsStep.Body( Parts[n] );
			if ( !b.IsDynamic ) continue;
			b.Velocity = b.Velocity + (PullAt( b.Position, c, m, since ) * 0.35f + Vector3.Up * Gravity * 0.6f) * dt;
		}
	}

	// ---------------------------------------------------------------- the picture
	/// <summary>Once a frame: where each debris is drawn (between the last two ticks) and how big (shrinking near the
	/// horizon), so the traced draw reads 48 vectors instead of the physics buffer per pixel.</summary>
	protected override void OnShowFrame()
	{
		if ( !Spawned ) return;
		var c = Centre;
		float rs = Horizon;
		for ( int j = 0; j < Debris; j++ )
		{
			var b = BodyAt( DebrisSlot + j );
			var p = b.Position + b.Velocity * Shown;
			float shrink = Unfolded ? 1 : MathX.SmoothStep( rs, rs * 3.5f, (p - c).Length );
			var v = new Vector4( p.x, p.y, p.z, RadiusOf( j ) * MathF.Max( shrink, 0.05f ) );
			if ( j < 16 ) shownA[j] = v; else if ( j < 32 ) shownB[j - 16] = v; else shownC[j - 32] = v;
		}
	}

	Vector4 ShownDebris( int j ) => j < 16 ? shownA[j] : j < 32 ? shownB[j - 16] : shownC[j - 32];
	/// <summary>When the frame shows things: between the last two ticks, as the renderer blends the bodies.</summary>
	static float Shown => (Time.TickAlpha - 1) * Time.FixedDelta;

	/// <summary>A blackbody-ish ramp: deep red, orange, yellow-white, blue-white.</summary>
	static Vector3 Hot( float k )
	{
		k = MathX.Clamp( k, 0, 1.4f );
		var a = Vector3.Lerp( new Vector3( 0.6f, 0.05f, 0.01f ), new Vector3( 1.6f, 0.55f, 0.12f ), MathX.Clamp( k * 2, 0, 1 ) );
		var b = Vector3.Lerp( a, new Vector3( 1.7f, 1.4f, 1.0f ), MathX.Clamp( k * 2 - 1, 0, 1 ) );
		return Vector3.Lerp( b, new Vector3( 1.1f, 1.3f, 2.0f ), MathX.Clamp( (k - 1) * 2.5f, 0, 1 ) );
	}

	/// <summary>How far the floor at room-axes (x, y) has risen towards the hole: the Well, made steep, never past it.</summary>
	float Rise( Vector2 xy )
	{
		var p = WorldPosition + new Vector3( xy.x, xy.y, -Half );
		float w = MathX.Clamp( Well( p ) / WellAt( WorldPosition + new Vector3( 0, 0, -Half ), Centre, 1, -1 ), 0, 1.4f );
		float w3 = w * w * w;
		return 30 * MathF.Max( w3 * w3 - 0.02f, 0 ) * (1 + 0.8f * SurgeShow());
	}

	/// <summary>
	/// The traced part: the floor bent up towards the hole (a height field, marched, with the textbook grid of curved
	/// space glowing as deep as the Well is), and the debris: rubble glowing as hot as it is fast and close, the balls
	/// painted like the Cell's. Things near the horizon stretch towards it and shrink.
	/// </summary>
	[Draw]
	bool Warp( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( !Awake || !Spawned ) return false;
		var room = Intersect.Sphere( ray.Position, ray.Forward, WorldPosition, Half * 1.75f );
		if ( !room.Hit || room.Far < 0 ) return false;
		var c = Centre;
		float best = hitT;
		int which = -1;
		var n = Vector3.Up;
		float rs = Horizon;
		// the six cover slabs (boxes turned to face the hole)
		int cover = -1;
		Vector3 coverN = Vector3.Up, coverL = Vector3.Zero;
		var o0 = ray.Position - WorldPosition;
		for ( int k = 0; k < Covers; k++ )
		{
			var cc = CoverAt( k );
			var cn = cc.Normal;
			var ct = new Vector2( -cn.y, cn.x );
			var ro = o0 - new Vector3( cc.x, cc.y, -Half + CoverHeight / 2 );
			var lo = new Vector3( ro.xy.Dot( cn ), ro.xy.Dot( ct ), ro.z );
			var ld = new Vector3( ray.Forward.xy.Dot( cn ), ray.Forward.xy.Dot( ct ), ray.Forward.z );
			var ext = new Vector3( CoverHalfDepth, CoverHalfWidth, CoverHeight / 2 );
			var inv = new Vector3( 1 / (MathF.Abs( ld.x ) > 1e-6f ? ld.x : 1e-6f), 1 / (MathF.Abs( ld.y ) > 1e-6f ? ld.y : 1e-6f), 1 / (MathF.Abs( ld.z ) > 1e-6f ? ld.z : 1e-6f) );
			var ta = (ext * -1 - lo) * inv;
			var tb = (ext - lo) * inv;
			var tmin = new Vector3( MathF.Min( ta.x, tb.x ), MathF.Min( ta.y, tb.y ), MathF.Min( ta.z, tb.z ) );
			var tmax = new Vector3( MathF.Max( ta.x, tb.x ), MathF.Max( ta.y, tb.y ), MathF.Max( ta.z, tb.z ) );
			float tn = MathF.Max( MathF.Max( tmin.x, tmin.y ), tmin.z ), tf = MathF.Min( MathF.Min( tmax.x, tmax.y ), tmax.z );
			if ( tn > tf || tf < 0 || tn <= 0 || tn >= best ) continue;
			best = tn;
			cover = k;
			coverL = lo + ld * tn;
			var ln = tn == tmin.x ? new Vector3( -MathF.Sign( ld.x ), 0, 0 ) : tn == tmin.y ? new Vector3( 0, -MathF.Sign( ld.y ), 0 ) : new Vector3( 0, 0, -MathF.Sign( ld.z ) );
			coverN = new Vector3( cn.x * ln.x + ct.x * ln.y, cn.y * ln.x + ct.y * ln.y, ln.z );
		}
		for ( int j = 0; j < Debris; j++ )
		{
			var sd = ShownDebris( j );
			var oc = ray.Position - sd.xyz;
			float bq = oc.Dot( ray.Forward ), cq = oc.Dot( oc ) - sd.w * sd.w, dq = bq * bq - cq;
			if ( dq < 0 ) continue;
			float t = -bq - MathF.Sqrt( dq );
			if ( t > 0 && t < best ) { best = t; which = j; }
		}
		bool hit = false;
		if ( cover >= 0 && which < 0 )
		{
			// the slab: dark steel, its edges glowing; the one sheltering him glows brighter (and pulses in a surge)
			var ext = new Vector3( CoverHalfDepth, CoverHalfWidth, CoverHeight / 2 );
			var ce = ext - coverL.Abs();
			float rim = 1 - MathX.SmoothStep( 0.6f, 2.2f, MathF.Min( ce.y, ce.z ) );
			float mine = cover == ShelterK ? 1 : 0;
			float glowK = 0.25f + mine * ((HintTier >= 2 ? 1.2f : 0.4f) + 1.2f * SurgeShow());
			var glow = Room.Tint.Rgb * rim * glowK * 2;
			var hp = ray.Project( best );
			color = Lighting.Standard( new Surface( hp, coverN, new Vector3( 0.05f, 0.05f, 0.055f ), 0.35f, 0.6f, glow ) ).Rgb;
			hitT = best;
			return true;
		}
		if ( which >= 0 )
		{
			n = (ray.Project( best ) - ShownDebris( which ).xyz).Normal;
			var b = BodyAt( DebrisSlot + which );
			var p = ray.Project( best );
			float speed = b.Velocity.Length;
			float closeness = 1 - MathX.SmoothStep( rs * 1.5f, rs * 6, (b.Position - c).Length );
			float hot = Unfolded ? 0.9f : MathX.Clamp( (speed - 500) / 2500 + closeness * 0.9f, 0, 1 ) * Grow;
			Vector3 albedo;
			if ( which < Balls )
			{
				var q = b.Rotation.Inverse * n;
				float stripe = MathX.SmoothStep( 0.25f, 0.2f, MathF.Abs( q.z ) );
				albedo = Vector3.Lerp( new Vector3( 0.75f, 0.35f, 0.12f ), new Vector3( 0.9f, 0.85f, 0.75f ), stripe );
			}
			else albedo = new Vector3( 0.08f, 0.09f, 0.1f );
			var glow = Unfolded ? new Vector3( 1.4f, 1.25f, 1 ) * 0.35f : Hot( hot ) * hot * hot * 0.6f;
			color = Lighting.Standard( new Surface( p, n, albedo, 0.45f, 0, glow ) ).Rgb;
			hitT = best;
			hit = true;
		}
		// the bent floor: only where it has risen, and only where the ray passes low over the floor
		float top = -Half + 32;
		var o = ray.Position - WorldPosition;
		var d = ray.Forward;
		if ( MathF.Abs( d.z ) < 1e-4f || Mass < 0.02f ) return hit;
		float t0 = (top - o.z) / d.z, t1 = (-Half - o.z) / d.z;
		if ( t0 > t1 ) { float s = t0; t0 = t1; t1 = s; }
		// only inside the bump's circle (it has risen less than half an inch beyond 140 in)
		var oxy = o.xy;
		var dxy = d.xy;
		float qa = dxy.Dot( dxy ), qb = oxy.Dot( dxy ), qc = oxy.Dot( oxy ) - 140 * 140;
		float disc = qb * qb - qa * qc;
		if ( disc < 0 || qa < 1e-6f ) return hit;
		float sq = MathF.Sqrt( disc );
		t0 = MathF.Max( MathF.Max( t0, (-qb - sq) / qa ), 0 );
		t1 = MathF.Min( MathF.Min( t1, (-qb + sq) / qa ), best );
		if ( t1 <= t0 ) return hit;
		const int Steps = 40;
		float dt = (t1 - t0) / Steps, prevT = t0;
		float found = -1;
		for ( int k = 1; k <= Steps; k++ )
		{
			float t = t0 + dt * k;
			var q = o + d * t;
			if ( q.z - (-Half + Rise( q.xy )) < 0 )
			{
				float lo = prevT, hi = t;
				for ( int s = 0; s < 5; s++ )
				{
					float mid = (lo + hi) / 2;
					var m = o + d * mid;
					if ( m.z - (-Half + Rise( m.xy )) < 0 ) hi = mid; else lo = mid;
				}
				found = hi;
				break;
			}
			prevT = t;
		}
		if ( found < 0 ) return hit;
		var at = o + d * found;
		float rise = Rise( at.xy );
		if ( rise < 0.4f ) return hit;
		const float e = 3;
		var nf = new Vector3( Rise( at.xy - new Vector2( e, 0 ) ) - Rise( at.xy + new Vector2( e, 0 ) ),
			Rise( at.xy - new Vector2( 0, e ) ) - Rise( at.xy + new Vector2( 0, e ) ), 2 * e ).Normal;
		float depth = MathX.Clamp( rise / 30, 0, 1 );
		var g = new Vector2( MathX.Fract( at.x / 24 ), MathX.Fract( at.y / 24 ) );
		float line = MathF.Max( 1 - MathX.SmoothStep( 0, 0.07f, MathF.Min( g.x, 1 - g.x ) ), 1 - MathX.SmoothStep( 0, 0.07f, MathF.Min( g.y, 1 - g.y ) ) );
		var glowF = new Vector3( 0.3f, 0.6f, 1.6f ) * line * (0.15f + 2.5f * depth * depth) * MathX.SmoothStep( 0.4f, 3, rise );
		color = Lighting.Standard( new Surface( WorldPosition + at, nf, new Vector3( 0.02f, 0.02f, 0.025f ), 0.6f, 0, glowF ) ).Rgb;
		hitT = found;
		return true;
	}

	/// <summary>The hot gas at the disk's inner edge where a ray segment crosses it: Doppler-beamed by its orbit.</summary>
	Vector3 Gas( Vector3 from, Vector3 dir, float maxT, Vector3 c, float rs, float t )
	{
		var axis = Axis;
		float den = dir.Dot( axis );
		if ( MathF.Abs( den ) < 1e-4f ) return Vector3.Zero;
		float s = (c - from).Dot( axis ) / den;
		if ( s <= 0 || s > maxT ) return Vector3.Zero;
		var q = from + dir * s - c;
		float r = q.Length, rin = 3 * rs, rout = rin * 2.5f;
		if ( r < rin || r > rout ) return Vector3.Zero;
		var radial = q / r;
		float v = MathF.Sqrt( MathF.Max( PullAt( c + q, c, Mass, -1 ).Dot( radial ) * -1, 0 ) * r );
		var tangent = axis.Cross( radial );
		float beta = MathX.Clamp( v / C, 0, 0.9f );
		float doppler = 1 / ((1 - beta * tangent.Dot( -dir )) * MathF.Sqrt( 1 / (1 - beta * beta) ));
		float x = (r - rin) / (rout - rin);
		var u = axis.Cross( Vector3.Forward ).Normal;
		float ang = MathF.Atan2( q.Dot( u ), q.Dot( axis.Cross( u ) ) );
		float swirl = 0.65f + 0.35f * MathF.Sin( ang * 3 + MathF.Log( r ) * 9 - t * 9 ) * MathF.Sin( ang * 7 - MathF.Log( r ) * 14 - t * 13 );
		float edge = MathX.SmoothStep( 0, 0.08f, x ) * (1 - MathX.SmoothStep( 0.55f, 1, x ));
		float gap = GapMask( ang );
		float rimGap = GapMask( ang + 0.12f ) + GapMask( ang - 0.12f ) - 2 * gap;
		float facing = HintTier >= 0 ? GapMask( DiskAngle( Render.CameraPosition - c ) ) : 0;
		edge *= 1 - 0.95f * gap;
		edge += MathF.Max( rimGap, 0 ) * (0.15f + 0.6f * facing) * (1 - MathX.SmoothStep( 0.3f, 1, x ));
		return Hot( 1.2f * (1 - x) * doppler ) * (0.55f * doppler * doppler * doppler * edge * swirl * (1 - 0.6f * x));
	}

	/// <summary>
	/// The screen: the lens (light bent by the Well round a black shadow, the photon ring, the disk's hot gas seen
	/// straight and over the top), the horizon ringing where it was punched (and, once asked, light cracking through it),
	/// and the unfold: the shadow turns to light, floods the room, and settles into the after-image.
	/// </summary>
	[Draw( After = Stage.Lighting )]
	Color Lens( in ScreenPixel px )
	{
		if ( !Awake || Seen < 0.01f || Render.InView ) return px.Color;
		float black = Blackout * Seen;
		if ( black > 0.999f ) return new Color( 0, 0, 0, px.Color.a );
		float now = Time.Now + Shown;
		var eye = Render.CameraPosition;
		var d = px.ViewDir;
		var c = Centre;
		float rs = Horizon;
		float surge = SurgeShow();
		float tc = (c - eye).Dot( d );
		var col = px.Color.Rgb;
		var P = eye + d * tc;
		var toward = c - P;
		float b = toward.Length;
		toward /= MathF.Max( b, 1e-3f );
		float since = SinceUnfold;
		// the horizon rings like a drumskin where it was punched, a little more with every asked punch
		float age = Time.Now - Hit.w;
		var hitSide = Hit.xyz - d * Hit.xyz.Dot( d );
		float ringing = age < 3 ? 0.18f * MathF.Sin( age * 26 ) * MathF.Exp( -age * 3 ) * (0.5f + 0.5f * hitSide.Normal.Dot( -toward )) : 0;
		float shadow = 2.6f * rs * (1 + ringing);
		if ( tc > 0 && rs > 0.5f )
		{
			float alpha = MathX.Clamp( -4 * Well( P ) / (C * C), -0.25f, 2.6f );
			bool behind = px.Depth > tc - 2 * rs - 30;
			if ( behind )
			{
				var bent = (d * MathF.Cos( alpha ) + toward * MathF.Sin( alpha )).Normal;
				var uv = Render.WorldToScreen( eye + bent * 600 );
				float back = Scene.Color.Depth( uv );
				if ( back > tc - 60 || alpha < 0 ) col = Scene.Color.Sample( uv ).Rgb;
				if ( b < shadow )
				{
					// the shadow; once asked, every punch cracks more light through it
					float cracks = 0;
					if ( Hits > 0 )
					{
						var side = (P - c) / MathF.Max( shadow, 1 );
						float a = MathF.Atan2( side.y + side.x * 0.3f, side.x - side.z );
						// thin veins of light from the rim inwards, more with every punch
						float vein = MathF.Abs( MathF.Sin( a * (3 + 2 * Hits) + MathF.Sin( b * 0.25f + Hits * 1.7f ) * 0.8f ) );
						float rim = MathX.SmoothStep( shadow * (0.85f - 0.2f * Hits), shadow, b );
						cracks = MathX.SmoothStep( 0.985f - 0.008f * Hits, 1, vein ) * rim * Hits / 3 * (0.7f + 0.3f * MathF.Sin( now * 7 ));
					}
					col = new Vector3( 1.6f, 1.4f, 1.1f ) * cracks * 3;
				}
				col += Hot( 1.1f ) * MathF.Exp( -MathF.Pow( (b - shadow) / (0.035f * shadow + 0.8f + 2 * surge), 2 ) ) * 2.6f * (1 + 2.5f * surge) * MathX.Clamp( rs / 10, 0, 1 );
				float gasOn = b < shadow ? 0 : 1;
				col += (Gas( eye, d, MathF.Min( tc, px.Depth ), c, rs, now ) + Gas( P, bent, 1e4f, c, rs, now )) * gasOn;
			}
			else col += Gas( eye, d, px.Depth, c, rs, now );
		}
		if ( since >= 0 )
		{
			// the unfold: the shadow turns to light and floods everything, then settles into the after-image
			var toHole = (c - eye).Normal;
			float off = MathF.Acos( MathX.Clamp( toHole.Dot( d ), -1, 1 ) );
			float flood = MathX.SmoothStep( 0, 0.5f, since ) * (1 - MathX.SmoothStep( 0.8f, 2.6f, since ));
			float core = MathX.SmoothStep( 0, 0.5f, since );
			float pulse = 1 + 0.06f * MathF.Sin( now * 1.3f );
			// the after-image: a disc of light the size the shadow was, a halo, and the photon ring's ghost
			float dist = (c - eye).Length;
			float radius = MathF.Atan( 2.6f * 2 * GM / (C * C) / MathF.Max( dist, 1 ) );
			var warm = new Vector3( 1.7f, 1.5f, 1.2f );
			float disc = 1 - MathX.SmoothStep( radius * 0.8f, radius * 1.05f, off );
			float ghost = MathF.Exp( -MathF.Pow( (off - radius * 1.45f) / (radius * 0.06f + 0.002f), 2 ) );
			col = Vector3.Lerp( col, warm * 2.6f * pulse, disc * core );
			col += warm * core * (0.3f * MathF.Exp( -off * off / (radius * radius * 3) ) + ghost * (0.5f + 1.5f * MathF.Exp( -since * 0.5f )));
			// the ring of light that runs out from it
			float ringR = ShockSpeed * since;
			float lit = MathF.Exp( -MathF.Pow( ((px.WorldPosition - c).Length - ringR) / 25, 2 ) ) * MathF.Exp( -since * 0.7f );
			col += warm * lit * 1.5f;
			// the flood, and the warm light that stays
			col = Vector3.Lerp( col, warm * 3, flood * 0.9f );
			col *= Vector3.Lerp( Vector3.One, new Vector3( 1.12f, 1.04f, 0.92f ), MathX.SmoothStep( 2, 6, since ) );
		}
		// a blocked punch: a ring of sparks where it met the disk
		float spark = Time.Now - Block.w;
		if ( spark >= 0 && spark < 0.6f )
		{
			var toSpark = (Block.xyz - eye).Normal;
			float off = MathF.Acos( MathX.Clamp( toSpark.Dot( d ), -1, 1 ) );
			float ringR = 0.02f + 0.12f * spark;
			float flick = 0.6f + 0.4f * MathF.Sin( MathF.Atan2( d.Cross( toSpark ).z, d.Cross( toSpark ).y ) * 23 + spark * 60 );
			col += new Vector3( 2.4f, 1.6f, 0.8f ) * MathF.Exp( -MathF.Pow( (off - ringR) / 0.01f, 2 ) ) * flick * (1 - spark / 0.6f) * 3;
		}
		var outCol = Vector3.Lerp( px.Color.Rgb, col, Seen * MathX.Clamp( Wake * 2, 0, 1 ) ) * (1 - black);
		return new Color( outCol, px.Color.a );
	}

	// ---------------------------------------------------------------- the sound
	static float Partial( float hz, float n ) => MathF.Sin( MathF.Tau * Phase( hz * n ) );

	/// <summary>The phase (cycles) of a sine at hz from the absolute sample index: exact for hours of play.</summary>
	static float Phase( float hz )
	{
		uint f = Audio.Frame;
		float step = hz / Audio.SampleRate;
		float hi = MathX.Fract( MathX.Fract( step * 65536 ) * (float)(f >> 16) );
		return MathX.Fract( hi + step * (float)(f & 0xFFFFu) );
	}

	/// <summary>
	/// The drone, pitched by the disk's real spin and as loud as the Well is deep where you stand; the nearest debris
	/// whooshing past, Doppler-shifted by its real velocity; knocks; the chord that grows with each asked punch on the
	/// horizon; and the unfold: the drone gives way to a long, warm D major. (The booms, gulps and the unfold's rush are
	/// recorded: HoleBed(), Punch(), Unfold().)
	/// </summary>
	protected override Vector2 OnAudio( float t )
	{
		if ( !Awake ) return Vector2.Zero;
		var ear = Audio.ListenerPosition;
		var c = Centre;
		float since = Unfolded ? t - UnfoldAt : -1;
		float m = Mass;
		var sound = Vector2.Zero;
		// the drone
		float deep = MathX.Clamp( -Well( ear ) / (GM / 140), 0, 1.5f );
		float f = (38 + 9 * MathF.Abs( DiskSpin )) * (1 - 0.5f * SurgeShow());
		float drone = MathF.Sin( MathF.Tau * Audio.Oscillator( 0, f ) ) + 0.5f * MathF.Sin( MathF.Tau * Audio.Oscillator( 1, f * 2.003f ) )
			+ 0.3f * MathF.Sin( MathF.Tau * Audio.Oscillator( 2, f * 3.01f ) ) + 0.15f * Audio.Noise() * deep;
		sound += Audio.At( c, drone * 0.12f * m * (0.4f + 0.6f * deep), 900 );
		// the nearest debris: a whoosh, Doppler-shifted
		if ( Ear.x >= 0 && Ear.y > 0.002f && !Unfolded )
		{
			var body = BodyAt( DebrisSlot + (int)Ear.x );
			var to = ear - body.Position;
			float dist = MathF.Max( to.Length, 1 );
			float closing = body.Velocity.Dot( to / dist );
			const float Sound = 13500;
			float doppler = MathX.Clamp( Sound / MathF.Max( Sound - closing, 2000 ), 0.4f, 3 );
			float wf = 180 * doppler;
			float whoosh = (Partial( wf, 1 ) * 0.3f + Partial( wf, 1.51f ) * 0.15f + Audio.Noise() * 0.25f)
				* (0.7f + 0.3f * MathF.Sin( MathF.Tau * Audio.Oscillator( 3, 7 * doppler ) )) * Ear.y * 0.14f;
			sound += Audio.At( body.Position, whoosh, 600 );
		}
		// knocks between the debris
		float n = Audio.Noise();
		sound += Audio.At( c, MathF.Abs( n ) > 1 - MathX.Clamp( Ear.z * 0.002f, 0, 0.004f ) ? n * 0.15f : 0, 700 );
		// a punch on the horizon (its boom is recorded: Sfx.HorizonHit): once asked, a chord that grows with each punch
		float hit = t - Hit.w;
		if ( hit > 0 && hit < 4 )
		{
			float chord = 0;
			if ( Hits > 0 )
			{
				chord = Partial( 146.83f, 1 ) + (Hits > 1 ? Partial( 220, 1 ) : 0) + (Hits > 2 ? Partial( 293.66f, 1 ) : 0) + 0.3f * Partial( 293.66f, 2 );
				chord *= MathX.Clamp( hit * 6, 0, 1 ) * MathF.Exp( -hit * 0.9f ) * 0.12f;
			}
			sound += Audio.At( c, chord, 900 );
		}
		// the unfold: a swell into D major that stays, warm and slow
		if ( since > 0 )
		{
			float swell = MathX.SmoothStep( 0, 2.5f, since ) * (0.55f + 0.45f * MathF.Exp( -since * 0.12f ));
			float shimmer = 1 + 0.15f * MathF.Sin( MathF.Tau * 0.21f * t );
			float major = Partial( 73.42f, 1 ) * 0.8f + Partial( 146.83f, 1 ) + Partial( 185, 1 ) * 0.7f + Partial( 220, 1 ) * 0.8f
				+ Partial( 293.66f, 1 ) * 0.5f + Partial( 440, 1 ) * 0.25f * shimmer + Partial( 587.33f, 1 ) * 0.12f * shimmer;
			sound += Vector2.One * major * swell * 0.045f;   // the rush into it is recorded (Sfx.Unfold)
		}
		return sound * (1 - 0.5f * Duck) * (1 - Blackout);
	}
}
