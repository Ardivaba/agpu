/// <summary>
/// Room 7, The Fractal: the floor is gone. You cross the room on the top of a slowly morphing fractal (a Menger
/// sponge folded with turning twists, a kaleidoscopic IFS) that fills the shaft below, while a Mandelbulb, the core,
/// breathes over its central pit. One distance function, Field(), is all of it: the traced draw marches it, the
/// visitor stands on it (Solid), the balls roll on it (OnPhysicsStep). Fall through a hole and the abyss takes you:
/// Peril rises, then it kills you (a ragdoll) and you come back at the door. The balls that fall rain back down from the ceiling.
/// The puzzle, "Read the fold" (PUZZLES.md 7): the sponge's top has sunk; the way across is four stone bridges between
/// three islands (A by the entry, B under the core, C by the exit). The fold turns in steps: it holds 4 s, turns 2 s.
/// In each hold one bridge stands; at its end that bridge and the island it leaves sink (they glow for a second
/// first: glow means leave). So: cross during the hold, wait out the turn on the next island. Only C reaches the exit pier.
/// </summary>
[Title( "The Fractal" ), Category( "Hypercube" ), Icon( "filter_vintage" )]
public sealed class Fractal : RoomShow
{
	// ---- the shape, in room axes (the room's centre is 0, the floor's plane is z = -Half)
	/// <summary>The sponge: a cube of half size Span whose top face is the floor's plane.</summary>
	const float Span = 191, Top = -Half;
	const int Levels = 4;
	/// <summary>The core: a Mandelbulb hanging over the sponge's central pit.</summary>
	static readonly Vector3 Core = new Vector3( 0, 0, -36 );
	const float CoreSize = 46, CoreReach = 1.25f * CoreSize;
	/// <summary>How deep the shaft is drawn, and how far below the top a visitor or a ball counts as lost.</summary>
	const float Shaft = 6000, Lost = 520;
	/// <summary>A visitor this far below the top for BelowFor seconds fell into the fractal (a crevice, a hole): respawn.</summary>
	const float Below = 40, BelowFor = 1.6f;
	const int Steps = 80, CoreSteps = 48;
	/// <summary>Visitors this show tracks (Visitor.Slot 0..3).</summary>
	const int Slots = 4;

	/// <summary>The twist of each fold level (radians about z): the morph. Set every tick from the room's clock.</summary>
	[State] public Vector4 TwistCos = Vector4.One, TwistSin;
	/// <summary>The tilt of the two finest fold levels (about x then y): their holes run slanted, crystalline.</summary>
	[State] public Vector4 TiltCos = Vector4.One, TiltSin;
	/// <summary>The bulb's power (7..9, breathing).</summary>
	[State] public float Power = 8;
	/// <summary>The morph clock (Time.Now when last set): the shape keeps changing while you're away, and a window into the
	/// room (The Infinite's) keeps it moving by sending Peek().</summary>
	[State] public float Clock;
	[State] bool Close, Stood;
	[State, Size( 4 )] float[] Under;
	[State, Size( 4 )] int[] WasDead;
	[State] int ParkSteps;
	// ---- the shaft's bodies: a member list rebuilt by a scan spread over the substeps (see Scan)
	// (balls only, scanned once per tick and 128 slots at a time: OnPhysicsStep runs on one GPU thread, every substep, so
	// it must stay small or one slow frame feeds the tick catch-up and the frame rate never recovers)
	const int MaxMembers = 16, ScanPerTick = 128, MaxSlots = 8192;
	[State, Size( 16 )] int[] Members;
	[State, Size( 16 )] int[] Found;
	/// <summary>The tick the last physics substep belonged to, and which substep of it that was (0 = the first).</summary>
	[State] int StepTick = -1, Substep;
	[State] int MemberCount, FoundCount, ScanAt;
	/// <summary>Rescan: restart the member scan (he came in). Scanned: a whole pass finished since.</summary>
	[State] bool Rescan = true, Scanned;
	/// <summary>The room just woke: drop every ball from under the ceiling onto the ring round the pit (they bounce and roll as you come in).</summary>
	[State] bool Drop;
	/// <summary>The piers' centres and half sizes (room axes), set when the room wakes from its tour hatches.</summary>
	[State] public Vector3 PierA = new Vector3( 0, 0, -9000 ), PierAHalf = Vector3.One, PierB = new Vector3( 0, 0, -9000 ), PierBHalf = Vector3.One;
	const float PierLength = 84, PierDepth = 14;
	/// <summary>Seconds since a visitor fell (the narrator and the whoosh): Time.Now of the last fall.</summary>
	[State] public float FellAt = -100;

	// ---- the puzzle: the fold, its islands and bridges (room axes; their tops are the floor's plane, z = Top)
	/// <summary>The sponge's top lies this far below the paths: what you fall onto (and die on) when one sinks under you.</summary>
	const float Sunk = 90;
	/// <summary>A hold and a turn of the fold (s), and how deep a sunk path goes.</summary>
	const float Hold = 4, Turn = 2, Deep = 170;
	/// <summary>The islands (A, B under the core, C) and their radius; the bridges are 40 in wide.</summary>
	static readonly Vector3 IslandA = new Vector3( -72, -62, 0 ), IslandB = new Vector3( 0, 0, 0 ), IslandC = new Vector3( 72, 62, 0 );
	const float IslandR = 34, BridgeW = 20;
	/// <summary>Death causes (DeathCause): 1 the ground he stood on sank (or he walked off it).</summary>
	public const int CauseFold = 1;
	/// <summary>The fold's clock (s): runs while he's engaged and not being asked; 0 on a reset.</summary>
	[State] public float FoldT;
	/// <summary>How far each island (x A, y B, z C) and bridge (x pier-A, y A-B, z B-C, w C-exit) has sunk (in), set every tick.</summary>
	[State] public Vector4 SinkI, SinkB;
	/// <summary>The warning glow (0..1) on each island and bridge: it is about to sink.</summary>
	[State] public Vector4 GlowI, GlowB;
	/// <summary>The hint ladder (tier + 1): 1 the glows brighten, 3 the next safe island is lit too.</summary>
	[State] public int Nudge;
	/// <summary>The fold is turning (the sponge rearranges), and the morph's own clock (it moves only while the fold turns).</summary>
	[State] public bool Turning;
	[State] public float MorphT;
	[State] bool Warned, ToldMove;
	/// <summary>Furthest station he has reached this life (0 entry pier .. 4 exit pier): Progress.</summary>
	[State] int Reached;

	// ===================================================================== the field

	/// <summary>Distance (inches) from q (room axes) to the fractal: the sponge and the core. Everything uses this.</summary>
	public float Field( Vector3 q ) => MathF.Min( Ground( q ), CoreDistance( q ) );

	/// <summary>Everything but the core: the sponge (its top sunk Sunk below the paths), the piers and the puzzle's paths.</summary>
	float Ground( Vector3 q ) => MathF.Min( MathF.Max( Sponge( q ), q.z - (Top - Sunk) ), MathF.Min( Piers( q ), Paths( q ) ) );

	/// <summary>The puzzle's stone: the three islands (discs) and the four bridges (slabs between the stations), each at its sink.</summary>
	float Paths( Vector3 q )
	{
		float d = Island( q, IslandA, SinkI.x );
		d = MathF.Min( d, Island( q, IslandB, SinkI.y ) );
		d = MathF.Min( d, Island( q, IslandC, SinkI.z ) );
		d = MathF.Min( d, Bridge( q, PierTip( 0 ), IslandA, SinkB.x ) );
		d = MathF.Min( d, Bridge( q, IslandA, IslandB, SinkB.y ) );
		d = MathF.Min( d, Bridge( q, IslandB, IslandC, SinkB.z ) );
		return MathF.Min( d, Bridge( q, IslandC, PierTip( 1 ), SinkB.w ) );
	}

	static float Island( Vector3 q, Vector3 c, float sink )
	{
		float r = new Vector2( q.x - c.x, q.y - c.y ).Length - IslandR;
		float z = MathF.Abs( q.z - (Top - 16 - sink) ) - 16;
		return MathF.Min( MathF.Max( r, z ), 0 ) + new Vector2( MathF.Max( r, 0 ), MathF.Max( z, 0 ) ).Length;
	}

	static float Bridge( Vector3 q, Vector3 a, Vector3 b, float sink )
	{
		var ab = new Vector2( b.x - a.x, b.y - a.y );
		var aq = new Vector2( q.x - a.x, q.y - a.y );
		float h = Math.Clamp( aq.Dot( ab ) / ab.Dot( ab ), 0, 1 );
		float r = (aq - ab * h).Length - BridgeW;
		float z = MathF.Abs( q.z - (Top - 10 - sink) ) - 10;
		return MathF.Min( MathF.Max( r, z ), 0 ) + new Vector2( MathF.Max( r, 0 ), MathF.Max( z, 0 ) ).Length;
	}

	/// <summary>Where a pier ends in the room (0 the entry pier, 1 the exit pier).</summary>
	Vector3 PierTip( int k )
	{
		var c = k == 0 ? PierA : PierB;
		var h = k == 0 ? PierAHalf : PierBHalf;
		var inward = new Vector3( -MathF.Sign( c.x ) * (MathF.Abs( c.x ) > 1 ? 1 : 0), -MathF.Sign( c.y ) * (MathF.Abs( c.y ) > 1 ? 1 : 0), 0 );
		return new Vector3( c.x, c.y, 0 ) + inward * (inward.x != 0 ? h.x : h.y);
	}

	/// <summary>The fold at time t: (phase 0..3: which bridge stands, u: seconds into this hold + turn).</summary>
	static Vector2 FoldAt( float t )
	{
		float cycle = Hold + Turn;
		float c = MathF.Floor( t / cycle );
		return new Vector2( c - 4 * MathF.Floor( c / 4 ), t - c * cycle );
	}

	/// <summary>
	/// The paths at fold time t: in hold p, bridge p stands (it rises in 0.4 s); at the hold's end it sinks, and so does
	/// the island it leaves (station p, which held through the turn before). The first 0.2 s of a sink is a grace:
	/// it hardly moves. The glow comes 1 s before a sink.
	/// </summary>
	void SetPaths( float t )
	{
		var f = FoldAt( t );
		int p = (int)f.x;
		float u = f.y;
		float rise = Deep * (1 - MathX.SmoothStep( 0, 0.4f, u ));
		float fall = Deep * MathX.SmoothStep( Hold + 0.2f, Hold + 0.9f, u );
		float warn = MathX.SmoothStep( Hold - 1.1f, Hold - 0.9f, u ) * (1 - MathX.SmoothStep( Hold + 0.6f, Hold + 0.9f, u ));
		// bridges: only bridge p stands
		SinkB = new Vector4( p == 0 ? rise + fall : Deep, p == 1 ? rise + fall : Deep, p == 2 ? rise + fall : Deep, p == 3 ? rise + fall : Deep );
		GlowB = new Vector4( p == 0 ? warn : 0, p == 1 ? warn : 0, p == 2 ? warn : 0, p == 3 ? warn : 0 );
		// islands: island k (A 1, B 2, C 3) sinks at the end of hold k, and is back for hold k + 1
		float back = Deep * (1 - MathX.SmoothStep( 0, 0.4f, u ));
		SinkI = new Vector4( p == 1 ? fall : p == 2 ? back : 0, p == 2 ? fall : p == 3 ? back : 0, p == 3 ? fall : p == 0 ? back : 0, 0 );
		GlowI = new Vector4( p == 1 ? warn : 0, p == 2 ? warn : 0, p == 3 ? warn : 0, 0 );
		Turning = u > Hold;
	}

	/// <summary>The two piers: a ledge of the same stone out from each tour hatch, so you can step in and out.</summary>
	float Piers( Vector3 q ) => MathF.Min( Slab( q - PierA, PierAHalf ), Slab( q - PierB, PierBHalf ) );

	static float Slab( Vector3 l, Vector3 half )
	{
		var b = l.Abs() - half;
		return MathF.Min( MathF.Max( b.x, MathF.Max( b.y, b.z ) ), 0 ) + new Vector3( MathF.Max( b.x, 0 ), MathF.Max( b.y, 0 ), MathF.Max( b.z, 0 ) ).Length;
	}

	/// <summary>The sponge: iq's Menger distance with a twist about z before every fold (the twists morph).</summary>
	float Sponge( Vector3 q )
	{
		var c = (q - new Vector3( 0, 0, Top - Span )) / Span;
		var b = c.Abs() - Vector3.One;
		float d = MathF.Min( MathF.Max( b.x, MathF.Max( b.y, b.z ) ), 0 ) + new Vector3( MathF.Max( b.x, 0 ), MathF.Max( b.y, 0 ), MathF.Max( b.z, 0 ) ).Length;
		// well outside the cube the box is bound enough (marching); near it, carve too: the visitor and the balls need the
		// real distance over the holes, or they would stand on the uncarved box
		if ( d > 0.25f ) return d * Span;
		float s = 1;
		for ( int m = 0; m < Levels; m++ )
		{
			float co = m == 0 ? TwistCos.x : m == 1 ? TwistCos.y : m == 2 ? TwistCos.z : TwistCos.w;
			float si = m == 0 ? TwistSin.x : m == 1 ? TwistSin.y : m == 2 ? TwistSin.z : TwistSin.w;
			c = new Vector3( c.x * co - c.y * si, c.x * si + c.y * co, c.z );
			if ( m >= 2 )
			{
				// carving only removes stone, so the tilts never lift the top: it stays a floor you can walk on
				float tc = m == 2 ? TiltCos.x : TiltCos.z, ts = m == 2 ? TiltSin.x : TiltSin.z;
				c = new Vector3( c.x, c.y * tc - c.z * ts, c.y * ts + c.z * tc );
				tc = m == 2 ? TiltCos.y : TiltCos.w; ts = m == 2 ? TiltSin.y : TiltSin.w;
				c = new Vector3( c.x * tc + c.z * ts, c.y, -c.x * ts + c.z * tc );
			}
			var a = new Vector3( Mod2( c.x * s ), Mod2( c.y * s ), Mod2( c.z * s ) ) - Vector3.One;
			s *= 3;
			var r = (Vector3.One - a.Abs() * 3).Abs();
			float da = MathF.Max( r.x, r.y ), db = MathF.Max( r.y, r.z ), dc = MathF.Max( r.z, r.x );
			d = MathF.Max( d, (MathF.Min( da, MathF.Min( db, dc ) ) - 1) / s );
		}
		return d * Span;
	}

	static Vector3 PierAt( int face )
	{
		if ( face < 0 ) return new Vector3( 0, 0, -9000 );
		return Room.Faces[face] * (Half - PierLength / 2) + new Vector3( 0, 0, Top - PierDepth );
	}

	static Vector3 PierHalf( int face )
	{
		var n = Room.Faces[face < 0 ? 0 : face].Abs();
		return n * (PierLength / 2) + (Vector3.One - n).WithZ( 0 ) * (Room.HatchHalf + 6) + new Vector3( 0, 0, PierDepth );
	}

	static float Mod2( float x ) => x - 2 * MathF.Floor( x * 0.5f );

	/// <summary>The core: a Mandelbulb (power Power) of size CoreSize at Core; outside its reach, the distance to its bounding sphere.</summary>
	float CoreDistance( Vector3 q )
	{
		var l = q - Core;
		float far = l.Length - CoreReach;
		if ( far > 4 ) return far;
		return Bulb( l / CoreSize ) * CoreSize;
	}

	float Bulb( Vector3 p )
	{
		var z = p;
		float dr = 1, r = 0, power = Power;
		for ( int i = 0; i < 6; i++ )
		{
			r = z.Length;
			if ( r > 2 ) break;
			float theta = MathF.Acos( Math.Clamp( z.z / MathF.Max( r, 1e-6f ), -1, 1 ) ) * power;
			float phi = MathF.Atan2( z.y, z.x ) * power + Clock * 0.15f;
			dr = MathF.Pow( r, power - 1 ) * power * dr + 1;
			float zr = MathF.Pow( r, power );
			z = new Vector3( MathF.Sin( theta ) * MathF.Cos( phi ), MathF.Sin( theta ) * MathF.Sin( phi ), MathF.Cos( theta ) ) * zr + p;
		}
		return 0.5f * MathF.Log( MathF.Max( r, 1e-6f ) ) * r / dr;
	}

	/// <summary>The field's gradient at q (unit): the surface normal, and the way out for anything inside.</summary>
	public Vector3 Normal( Vector3 q )
	{
		const float e = 0.25f;
		var a = new Vector3( 1, -1, -1 );
		var b = new Vector3( -1, -1, 1 );
		var c = new Vector3( -1, 1, -1 );
		var d = new Vector3( 1, 1, 1 );
		var n = a * Field( q + a * e ) + b * Field( q + b * e ) + c * Field( q + c * e ) + d * Field( q + d * e );
		return n.Length > 1e-6f ? n.Normal : Vector3.Up;
	}

	/// <summary>p is over the shaft (the room's column, any depth).</summary>
	bool InColumn( Vector3 p )
	{
		var l = p - WorldPosition;
		return MathF.Abs( l.x ) < Half && MathF.Abs( l.y ) < Half && l.z < Half && l.z > Top - Shaft;
	}

	// ===================================================================== the visitor and the balls

	/// <summary>Where a sphere at p (radius r) has to be to stay out of the fractal (the visitor's feet and head: Visitor.Collide).</summary>
	public override Vector3 Solid( Vector3 p, float r )
	{
		if ( !Awake || !InColumn( p ) ) return p;
		var q = p - WorldPosition;
		for ( int k = 0; k < 3; k++ )
		{
			float d = Field( q );
			if ( d >= r ) break;
			q += Normal( q ) * (r - d + 0.01f);
		}
		return q + WorldPosition;
	}

	protected override void OnWake()
	{
		FoldT = 0;
		Nudge = 0;
		Reached = 0;
		Rescan = true;
		SetPiers();
		Close = false;
		Stood = false;
	}

	protected override void OnSleep() => ParkSteps = 8;

	/// <summary>The balls only move while someone is in the room: they drop onto the ring as he comes in, and still when he leaves.</summary>
	protected override void OnEnter()
	{
		Drop = true;
		Rescan = true;
	}

	protected override void OnExit()
	{
		Stood = false;
		ParkSteps = 8;
	}

	/// <summary>Someone is looking in through a window (The Infinite's): keep the shape moving while the room sleeps.</summary>
	[Message]
	public void Peek()
	{
		if ( !Awake ) { MorphT += Time.Delta; Clock = Time.Now; Morph(); }
		if ( PierA.z < -8000 ) SetPiers();
	}

	protected override void OnShowTick()
	{
		// the fold: it waits in its first hold until he steps off the entry pier, pauses while June asks, and stops once solved
		bool runs = Engaged && !Solved && !Asked && Occupied;
		if ( runs ) FoldT += Time.Delta;
		if ( Solved ) { SinkB = Vector4.Zero; SinkI = Vector4.Zero; GlowB = Vector4.Zero; GlowI = Vector4.Zero; Turning = false; }
		else SetPaths( MathF.Max( FoldT, 0.5f ) );   // (from 0.5 s: the first bridge already standing while he waits on the pier)
		// the sponge rearranges only while the fold turns (3x speed), and slows to a stop over 2 s once solved
		float rate = Solved ? MathF.Exp( -(Time.Now - SolvedAt) * 1.5f ) * 3 : Turning && runs ? 3 : Occupied ? 0 : 1;
		MorphT += Time.Delta * rate;
		if ( !Asked ) Clock += Time.Delta;   // the core and the tides (frozen while June asks)
		Morph();
		ShowTick();
	}

	/// <summary>He came back in here: the fold starts over at its first hold (the bridge off the entry pier standing).</summary>
	protected override void OnReset()
	{
		FoldT = 0;
		Reached = 0;
		Drop = true;
	}

	protected override void OnNudge( int tier ) => Nudge = tier + 1;

	protected override int FallCause => CauseFold;

	void SetPiers()
	{
		var room = Room;
		PierA = PierAt( room.Prev );
		PierAHalf = PierHalf( room.Prev );
		PierB = PierAt( room.Next );
		PierBHalf = PierHalf( room.Next );
	}

	/// <summary>The morph, from the shared clock: each fold level turns slowly, deeper levels further and faster.</summary>
	void Morph()
	{
		float t = MorphT;
		// the morph: each fold level turns slowly, deeper levels further and faster (the top stays flat: z twists only)
		var twist = new Vector4( 0.07f * MathF.Sin( t * 0.071f ), 0.3f + 0.22f * MathF.Sin( t * 0.053f + 1 ), -0.4f + 0.5f * MathF.Sin( t * 0.041f + 2 ), 0.7f + 0.9f * MathF.Sin( t * 0.033f + 3 ) );
		var tilt = new Vector4( 0.35f + 0.25f * MathF.Sin( t * 0.047f ), -0.2f + 0.2f * MathF.Sin( t * 0.059f + 4 ), 0.5f * MathF.Sin( t * 0.037f + 5 ), 0.4f + 0.3f * MathF.Sin( t * 0.043f + 6 ) );
		TiltCos = new Vector4( MathF.Cos( tilt.x ), MathF.Cos( tilt.y ), MathF.Cos( tilt.z ), MathF.Cos( tilt.w ) );
		TiltSin = new Vector4( MathF.Sin( tilt.x ), MathF.Sin( tilt.y ), MathF.Sin( tilt.z ), MathF.Sin( tilt.w ) );
		TwistCos = new Vector4( MathF.Cos( twist.x ), MathF.Cos( twist.y ), MathF.Cos( twist.z ), MathF.Cos( twist.w ) );
		TwistSin = new Vector4( MathF.Sin( twist.x ), MathF.Sin( twist.y ), MathF.Sin( twist.z ), MathF.Sin( twist.w ) );
		Power = 8 + 1.2f * MathF.Sin( t * 0.21f );
	}

	void ShowTick()
	{
		bool close = false;
		float peril = 0;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Alive || v.Slot >= Slots ) continue;
			int s = v.Slot;
			bool dead = v.Dead, was = WasDead[s] != 0;
			WasDead[s] = dead ? 1 : 0;
			if ( !InColumn( v.Centre ) ) { Under[s] = 0; continue; }
			var q = Local( v.Feet );
			// fell off: he died down in the fractal (our kill below, or his own after a long fall into the pit)
			if ( dead && !was && Top - q.z > Below ) { FellAt = Time.Now; Raise( EvB ); }
			if ( dead ) { Under[s] = 0; continue; }
			// story: came near the core, under it at the pit's edge (EvA); stood on the fractal (EvC, once per visit)
			if ( (Local( v.Centre ) - Core).Length < CoreReach + 95 ) close = true;
			if ( !Stood && v.Grounded && Inside( v.Centre ) && MathF.Abs( q.x ) < Half - 20 && MathF.Abs( q.y ) < Half - 20 ) { Stood = true; Raise( EvC ); }
			// the abyss: Peril rises with the depth below the top; too deep for too long, and the visitor is lost
			float depth = Top - q.z;
			peril = MathF.Max( peril, MathX.SmoothStep( 30, 260, depth ) );
			Under[s] = depth > Below ? Under[s] + Time.Delta : 0;
			// stuck down a crevice: the fractal keeps him (a death; the fall carries on into the ragdoll). EvB is raised
			// above when his Dead shows, so a death from his own long fall counts the same way.
			if ( Under[s] > BelowFor || depth > Lost )
			{
				Under[s] = 0;
				KillVisitor( v, Vector3.Zero, CauseFold );
			}
			// the stations he reached (Progress), and the solve: standing on the exit pier
			if ( v.Living && v.Grounded && depth < 6 )
			{
				int at = Near( q, PierTip( 0 ) ) ? 0 : Near( q, IslandA ) ? 1 : Near( q, IslandB ) ? 2 : Near( q, IslandC ) ? 3 : OnPier( q, 1 ) ? 4 : -1;
				if ( at > Reached && at <= Reached + 1 ) Reached = at;
				if ( at == 4 ) Solve();
			}
		}
		if ( !Solved ) Progress = Reached / 4f;
		// the tell: the first warning glow he sees (June: FR-MOVE, "it's rearranging")
		bool glowing = MathF.Max( MathF.Max( GlowI.x, GlowI.y ), GlowI.z ) > 0.5f || MathF.Max( MathF.Max( GlowB.x, GlowB.y ), MathF.Max( GlowB.z, GlowB.w ) ) > 0.5f;
		if ( glowing && !Warned && Occupied && Engaged ) { Warned = true; Tell(); }
		if ( close && !Close ) Raise( EvA );
		Close = close;
		Peril = Peril.LerpTo( peril, 1 - MathF.Exp( -6 * Time.Delta ) );
		Sounds();
	}

	static bool Near( Vector3 q, Vector3 c ) => new Vector2( q.x - c.x, q.y - c.y ).Length < IslandR + 6;
	bool OnPier( Vector3 q, int k )
	{
		var l = q - (k == 0 ? PierA : PierB);
		var h = k == 0 ? PierAHalf : PierBHalf;
		return MathF.Abs( l.x ) < h.x + 4 && MathF.Abs( l.y ) < h.y + 4;
	}

	// the recorded sound (Code/Sfx.gs, SOUND.md): a crystalline drone under the GPU's chord, and the drop when one falls
	[Local] float BedAt, FellHeard = -100;
	[Local] int BedK;
	void Sounds()
	{
		if ( FellAt > FellHeard ) { FellHeard = FellAt; Sfx.Play2D( Sfx.VoidDrop, (uint)EventCount[EvB], 0.7f * Sfx.Duck( Duck ) ); }
		// the fold: a hum rising 1 s before each turn, the stone grinding while it turns, the wind when he falls
		bool warn = MathF.Max( MathF.Max( GlowI.x, GlowI.y ), GlowI.z ) + MathF.Max( MathF.Max( GlowB.x, GlowB.y ), MathF.Max( GlowB.z, GlowB.w ) ) > 0.05f;
		if ( warn && !WasWarn && Occupied ) Sfx.Play2D( Sfx.FoldHum, (uint)(FoldT * 10), 0.55f * Sfx.Duck( Duck ) );
		WasWarn = warn;
		if ( Occupied && (Turning || Peril > 0.3f) && Time.Now >= GrindAt )
		{
			if ( GrindAt < Time.Now - Sfx.SegPeriod ) GrindAt = Time.Now;
			if ( Turning ) Sfx.Seg2D( Sfx.StoneGrindSeg, GrindK++, 0.4f * Sfx.Duck( Duck ) * Bed, 1 );
			if ( Peril > 0.3f ) Sfx.Seg2D( Sfx.FallWindSeg, GrindK++, 0.5f * Peril * Sfx.Duck( Duck ), 1 );
			GrindAt += Sfx.SegPeriod;
		}
		if ( Asked || Time.Now < BedAt ) return;
		if ( BedAt < Time.Now - Sfx.SegPeriod ) BedAt = Time.Now;
		float pitch = 1 + 0.02f * TwistSin.w;
		Sfx.Seg2D( Sfx.FractalDroneSeg, BedK++, 0.25f * Wake * (0.25f + 0.75f * Seen) * Sfx.Duck( Duck ) * (Occupied ? Bed : 1), pitch );   // 2D: quieter from the hatch
		BedAt += Sfx.SegPeriod / pitch;
	}
	[Local] float GrindAt;
	[Local] int GrindK;
	[Local] bool WasWarn;

	/// <summary>
	/// The bodies in the shaft: the balls get gravity (they have none of their own) and the lost ones rain back down from
	/// the ceiling; every body that isn't a box (balls, a dead visitor's ragdoll) rests on the field, the same function the draw
	/// marches. The work runs over a member list (Scan), never over every physics slot.
	/// </summary>
	protected override void OnPhysicsStep()
	{
		bool live = Awake && Occupied;
		if ( !live && ParkSteps <= 0 ) return;
		float h = PhysicsStep.Delta;
		Substep = (int)Time.Tick == StepTick ? Substep + 1 : 0;
		StepTick = (int)Time.Tick;
		bool park = !live;
		if ( park && Substep == 0 ) ParkSteps--;
		if ( Substep == 0 ) Scan();
		bool drop = Drop && Scanned && !park;
		if ( drop ) Drop = false;
		for ( int m = 0; m < MaxMembers; m++ )
		{
			if ( m >= MemberCount ) break;
			int i = Members[m];
			if ( i >= PhysicsStep.BodyCount ) continue;
			var body = PhysicsStep.Body( i );
			var p = body.Position;
			if ( !InColumn( p ) ) continue;
			if ( park ) { body.Velocity = Vector3.Zero; body.AngularVelocity = Vector3.Zero; continue; }
			bool ball = true;
			var q = p - WorldPosition;
			if ( ball && drop )
			{
				float a = m * 2.4f;
				var at = WorldPosition + new Vector3( MathF.Cos( a ) * (100 + 6 * m), MathF.Sin( a ) * (100 + 6 * m), 30 + 12 * m );
				body.Rigidbody.SetTransform( at, Rotation.Identity );
				body.Velocity = Vector3.Zero;
				continue;
			}
			if ( ball && q.z < Top - Lost )
			{
				// lost in the abyss: it rains back down onto the ring round the pit
				float a = Random.Float( Random.Hash( (uint)Time.Tick, (uint)i ) ) * MathF.Tau;
				float far = 95 + 60 * Random.Float( Random.Hash( (uint)i, (uint)Time.Tick + 7 ) );
				var above = WorldPosition + new Vector3( MathF.Cos( a ) * far, MathF.Sin( a ) * far, 150 );
				body.Rigidbody.SetTransform( above, Rotation.Identity );
				body.Velocity = Vector3.Zero;
				continue;
			}
			float r = body.Radius;
			float d = Field( q ) - r;
			var v0 = body.Velocity;
			// resting on the stone: hold it still (no gravity, no normal) so the solver can let it sleep; the field is
			// still sampled once a substep, so a hole opening under it lets it go
			if ( d > -0.6f && d < 0.4f && v0.LengthSquared < 36 ) { body.Velocity = Vector3.Zero; body.AngularVelocity = Vector3.Zero; continue; }
			body.AddForce( new Vector3( 0, 0, -Room.G ) * body.Mass );
			if ( d >= 0 ) continue;
			var n = Normal( q );
			var v = body.Velocity;
			float into = v.Dot( n );
			var slide = (v - n * into) * (1 - 1.5f * h);
			body.Velocity = slide + n * (MathF.Max( -0.45f * into, into ) + MathF.Min( -d, 6 ) * 12);
			if ( ball ) body.AngularVelocity = n.Cross( slide ) / r;
		}
	}

	/// <summary>
	/// The member scan (Room.Scan's pattern, cheaper): ScanPerTick slots once a tick, each a cheap box and size test
	/// (the scene's balls, 8-16 in: not a ragdoll's limbs, which keep the world's gravity); the finished pass becomes the
	/// member list. A rescan (he came in) restarts the pass but keeps the old list until it finishes, so there is never
	/// a one-substep pass over every slot.
	/// </summary>
	void Scan()
	{
		int count = PhysicsStep.BodyCount;
		int span = ScanPerTick;
		if ( Rescan ) { ScanAt = 0; FoundCount = 0; Rescan = false; Scanned = false; }
		for ( int j = 0; j < MaxSlots; j++ )
		{
			int i = ScanAt + j;
			if ( j >= span || i >= count ) break;
			var b = PhysicsStep.Body( i );
			var l = b.Position - WorldPosition;
			if ( MathF.Abs( l.x ) < Half + 40 && MathF.Abs( l.y ) < Half + 40 && l.z < Half + 40 && l.z > Top - Shaft && FoundCount < MaxMembers
				&& b.Radius >= 7.5f && b.Mass > 0 && !b.Rigidbody.IsBox )
			{
				Found[FoundCount] = i;
				FoundCount++;
			}
		}
		ScanAt = Math.Min( ScanAt + span, count );
		if ( ScanAt < count ) return;
		for ( int m = 0; m < MaxMembers; m++ )
		{
			if ( m >= FoundCount ) break;
			Members[m] = Found[m];
		}
		MemberCount = FoundCount;
		FoundCount = 0;
		ScanAt = 0;
		Scanned = true;
	}

	// ===================================================================== the draw

	[Draw]
	bool March( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( !Awake ) return false;
		var o = ray.Position - WorldPosition;
		var f = ray.Forward;
		// the shaft's box: the room's column from the bulb's top down to the bottom of the shaft
		var lo = new Vector3( -Half, -Half, Top - Shaft );
		var hi = new Vector3( Half, Half, Core.z + CoreReach );
		var inv = new Vector3( 1 / (MathF.Abs( f.x ) > 1e-6f ? f.x : 1e-6f), 1 / (MathF.Abs( f.y ) > 1e-6f ? f.y : 1e-6f), 1 / (MathF.Abs( f.z ) > 1e-6f ? f.z : 1e-6f) );
		var t1 = (lo - o) * inv;
		var t2 = (hi - o) * inv;
		float near = MathF.Max( MathF.Max( MathF.Min( t1.x, t2.x ), MathF.Min( t1.y, t2.y ) ), MathF.Min( t1.z, t2.z ) );
		float far = MathF.Min( MathF.Min( MathF.Max( t1.x, t2.x ), MathF.Max( t1.y, t2.y ) ), MathF.Max( t1.z, t2.z ) );
		if ( far <= MathF.Max( near, 0 ) ) return false;
		float end = MathF.Min( far, hitT );
		float grow = Wake * Wake * (3 - 2 * Wake);
		bool hit = false;
		float t = end;
		// the core, inside its bounding sphere only
		var ball = Intersect.Sphere( o, f, Core, CoreReach );
		if ( ball.Hit && ball.Far > 0 && ball.Near < end )
		{
			float tc = MathF.Max( ball.Near, 0 );
			for ( int i = 0; i < CoreSteps; i++ )
			{
				if ( tc > ball.Far || tc > end ) break;
				float d = CoreDistance( o + f * tc );
				if ( d < MathF.Max( 0.03f, tc * Render.PixelAngle * 0.6f ) ) { hit = true; t = tc; break; }
				tc += d * 0.9f;
			}
		}
		// the sponge and the piers: nothing of them stands above the floor's plane, so start there (no creeping along it)
		float ts = MathF.Max( near, 0 );
		if ( o.z > Top ) ts = f.z < -1e-5f ? MathF.Max( ts, (Top - o.z) / f.z - 0.5f ) : 1e9f;
		float stop = MathF.Min( end, t );
		for ( int i = 0; i < Steps; i++ )
		{
			if ( ts > stop ) break;
			float d = Ground( o + f * ts );
			if ( d < MathF.Max( 0.03f, ts * Render.PixelAngle * 0.6f ) ) { hit = true; t = ts; break; }
			ts += d * 0.9f;
		}
		// falling: the eye adapts, so the glowing stone doesn't blow out as it rushes past
		float expose = 1 - 0.7f * MathX.SmoothStep( -20, 110, Top - o.z );
		if ( hit && t < hitT )
		{
			var q = o + f * t;
			color = Haze( Shade( q, f ), o, f, t ) * expose;
			hitT = t;
			return true;
		}
		// missed: the shaft's walls below the floor, sinking into the haze, and the glow at the bottom
		if ( far < hitT && o.z + f.z * far < Top )
		{
			var q = o + f * far;
			color = Haze( ShaftWall( q, f ), o, f, far ) * grow * expose;
			hitT = far;
			return true;
		}
		return false;
	}

	/// <summary>
	/// The room seen from outside, for a window into it (The Infinite's): the ray o + f t in room axes (it may start
	/// outside the room) marched against the same field, the room's walls and ceiling drawn as plain panels, the shaft and
	/// its haze below. Read-only: it runs on the window's pixels. At most WindowSteps + CoreSteps field samples.
	/// </summary>
	public Vector3 Vista( Vector3 o, Vector3 f )
	{
		var lo = new Vector3( -Half, -Half, Top - Shaft );
		var hi = new Vector3( Half, Half, Half );
		var inv = new Vector3( 1 / (MathF.Abs( f.x ) > 1e-6f ? f.x : 1e-6f), 1 / (MathF.Abs( f.y ) > 1e-6f ? f.y : 1e-6f), 1 / (MathF.Abs( f.z ) > 1e-6f ? f.z : 1e-6f) );
		var t1 = (lo - o) * inv;
		var t2 = (hi - o) * inv;
		float near = MathF.Max( MathF.Max( MathF.Min( t1.x, t2.x ), MathF.Min( t1.y, t2.y ) ), MathF.Min( t1.z, t2.z ) );
		float far = MathF.Min( MathF.Min( MathF.Max( t1.x, t2.x ), MathF.Max( t1.y, t2.y ) ), MathF.Max( t1.z, t2.z ) );
		if ( far <= MathF.Max( near, 0 ) ) return HazeColor( 0 );
		float t = far;
		bool hit = false;
		var ball = Intersect.Sphere( o, f, Core, CoreReach );
		if ( ball.Hit && ball.Far > 0 )
		{
			float tc = MathF.Max( ball.Near, 0 );
			for ( int i = 0; i < CoreSteps; i++ )
			{
				if ( tc > ball.Far ) break;
				float d = CoreDistance( o + f * tc );
				if ( d < MathF.Max( 0.05f, tc * Render.PixelAngle ) ) { hit = true; t = tc; break; }
				tc += d * 0.9f;
			}
		}
		float ts = MathF.Max( near, 0 );
		if ( o.z + f.z * ts > Top ) ts = f.z < -1e-5f ? MathF.Max( ts, (Top - o.z) / f.z - 0.5f ) : 1e9f;
		for ( int i = 0; i < WindowSteps; i++ )
		{
			if ( ts > t ) break;
			float d = Ground( o + f * ts );
			if ( d < MathF.Max( 0.05f, ts * Render.PixelAngle ) ) { hit = true; t = ts; break; }
			ts += d * 0.9f;
		}
		if ( hit ) return Haze( Shade( o + f * t, f ), o, f, t );
		var q = o + f * far;
		if ( q.z < Top ) return Haze( ShaftWall( q, f ), o, f, far );
		return Panel( q );
	}

	const int WindowSteps = 64;

	/// <summary>The room's walls and ceiling, plainly, for the Vista: dark panels on the 96 in grid, seams in the room's light.</summary>
	Vector3 Panel( Vector3 q )
	{
		var a = q.Abs();
		var uv = a.z >= Half - 0.5f ? new Vector2( q.x, q.y ) : a.x > a.y ? new Vector2( q.y, q.z ) : new Vector2( q.x, q.z );
		var cell = new Vector2( MathX.Fract( uv.x / 96 + 0.5f ), MathX.Fract( uv.y / 96 + 0.5f ) ) - 0.5f;
		float edge = MathF.Max( MathF.Abs( cell.x ), MathF.Abs( cell.y ) );
		float seam = 1 - MathX.SmoothStep( 0, 1.4f, (0.5f - edge) * 96 );
		var n = a.z >= Half - 0.5f ? new Vector3( 0, 0, -1 ) : a.x > a.y ? new Vector3( -MathF.Sign( q.x ), 0, 0 ) : new Vector3( 0, -MathF.Sign( q.y ), 0 );
		var glow = Room.Tint.Rgb * seam * (0.25f + 0.5f * Wake);
		return Lighting.Standard( new Surface( q + WorldPosition, n, new Vector3( 0.07f, 0.065f, 0.08f ), 0.6f, glow ) ).Rgb;
	}

	/// <summary>The void's haze at depth (inches below the floor's plane): faint, and a little brighter the deeper it gets.</summary>
	Vector3 HazeColor( float depth ) => Room.Tint.Rgb * (0.02f + 0.07f * MathX.SmoothStep( 0, 2400, depth )) + new Vector3( 0.01f, 0.005f, 0.02f );

	/// <summary>Fades c (seen at t along the ray o + f t) into the haze by how far the ray ran below the floor's plane: the fall's sense of scale.</summary>
	Vector3 Haze( Vector3 c, Vector3 o, Vector3 f, float t )
	{
		float below = t;
		if ( o.z > Top ) below = f.z < -1e-5f ? MathF.Max( t - (Top - o.z) / f.z, 0 ) : 0;
		float amount = 1 - MathF.Exp( -below / 700 );
		return Vector3.Lerp( c, HazeColor( Top - (o.z + f.z * t) ), amount );
	}

	/// <summary>
	/// The puzzle's light on the stone at q: a faint etched ring on each island (safe ground), and a hot pulsing glow on any
	/// island or bridge about to sink (glow means leave). The nudge brightens the glow, then lights the island to go to.
	/// </summary>
	Vector3 FoldLight( Vector3 q )
	{
		if ( q.z < Top - 40 ) return Vector3.Zero;
		var hot = new Vector3( 1, 0.35f, 0.12f ) * (0.6f + 0.4f * MathF.Sin( Clock * 14 )) * (Nudge > 0 ? 3.5f : 2.2f);
		var c = Vector3.Zero;
		float da = new Vector2( q.x - IslandA.x, q.y - IslandA.y ).Length;
		float db = new Vector2( q.x - IslandB.x, q.y - IslandB.y ).Length;
		float dc = new Vector2( q.x - IslandC.x, q.y - IslandC.y ).Length;
		float ring = Ring( da ) + Ring( db ) + Ring( dc );
		c += Room.Tint.Rgb * ring * 0.8f;
		c += hot * ((da < IslandR + 1 ? GlowI.x : 0) + (db < IslandR + 1 ? GlowI.y : 0) + (dc < IslandR + 1 ? GlowI.z : 0));
		c += hot * (GlowB.x * OnBridge( q, PierTip( 0 ), IslandA ) + GlowB.y * OnBridge( q, IslandA, IslandB ) + GlowB.z * OnBridge( q, IslandB, IslandC ) + GlowB.w * OnBridge( q, IslandC, PierTip( 1 ) ));
		if ( Nudge >= 3 && !Solved )
		{
			// the island to go to next lights up green
			int next = Math.Min( Reached + 1, 4 );
			float dn = next == 1 ? da : next == 2 ? db : next == 3 ? dc : 999;
			c += new Vector3( 0.2f, 1, 0.4f ) * (dn < IslandR ? 0.8f + 0.4f * MathF.Sin( Clock * 6 ) : 0);
		}
		return c;
	}

	static float Ring( float d ) => 1 - MathX.SmoothStep( 0.6f, 1.6f, MathF.Abs( d - (IslandR - 6) ) );

	static float OnBridge( Vector3 q, Vector3 a, Vector3 b )
	{
		var ab = new Vector2( b.x - a.x, b.y - a.y );
		var aq = new Vector2( q.x - a.x, q.y - a.y );
		float h = Math.Clamp( aq.Dot( ab ) / ab.Dot( ab ), 0, 1 );
		return (aq - ab * h).Length < BridgeW + 1 ? 1 : 0;
	}

	/// <summary>A soft knee: bright stone rolls off instead of clipping.</summary>
	static Vector3 Knee( Vector3 c )
	{
		float m = MathF.Max( c.x, MathF.Max( c.y, c.z ) );
		if ( m <= 0.5f ) return c;
		float k = 0.5f + (m - 0.5f) / (1 + (m - 0.5f) * 1.5f);
		return c * (k / m);
	}

	Vector3 Shade( Vector3 q, Vector3 f )
	{
		var n = Normal( q );
		var tint = Room.Tint.Rgb;
		float ao = Math.Clamp( 0.5f * Field( q + n * 10 ) / 10 + 0.5f * Field( q + n * 32 ) / 32, 0, 1 );
		float rim = MathF.Pow( 1 - MathF.Abs( n.Dot( f ) ), 3 );
		var p = q + WorldPosition;
		if ( CoreDistance( q ) < Ground( q ) )
		{
			// the core: pearl and violet, veins pulsing out from its heart
			var l = (q - Core) / CoreSize;
			float pulse = 0.5f + 0.5f * MathF.Sin( l.Length * 14 - Clock * 2.2f );
			var albedo = Vector3.Lerp( new Vector3( 0.02f, 0.015f, 0.04f ), new Vector3( 0.12f, 0.1f, 0.18f ), pulse * ao );
			float vein = MathF.Pow( 1 - ao, 3 );
			var glow = tint * (0.02f + 0.6f * rim) + new Vector3( 1, 0.4f, 0.8f ) * vein * (0.2f + 1.4f * pulse * pulse);
			return Lighting.Standard( new Surface( p, n, albedo, 0.25f, 0.8f, glow * (0.6f + 0.4f * Wake) ) ).Rgb * 0.8f;
		}
		// the sponge: dark oily stone, iridescent where it faces you, glowing from the deep in its cracks
		float depth = Top - q.z;
		float hue = MathX.Fract( (q.x * 0.6f + q.y * 0.8f + q.z) / 420 + Clock * 0.01f + n.z * 0.15f );
		var sheen = new Vector3( 0.5f + 0.5f * MathF.Cos( MathF.Tau * hue ), 0.5f + 0.5f * MathF.Cos( MathF.Tau * (hue + 0.33f) ), 0.5f + 0.5f * MathF.Cos( MathF.Tau * (hue + 0.67f) ) );
		var stone = new Vector3( 0.06f, 0.055f, 0.08f ) * (0.5f + 0.5f * ao);
		var albedo2 = Vector3.Lerp( stone, sheen * 0.3f, 0.4f * rim + 0.08f );
		float crack = MathF.Pow( 1 - ao, 2 );
		// light from the abyss: the deeper the stone, the more it glows, in slow tides rising out of the shaft
		float deep = MathX.SmoothStep( 6, 200, depth );
		float tide = 0.5f + 0.5f * MathF.Sin( depth / 40 + Clock * 1.1f );
		var glow2 = tint * (deep * (0.12f + 0.6f * tide) * (0.3f + crack) + rim * 0.06f) + new Vector3( 1, 0.35f, 0.75f ) * deep * deep * crack * 0.7f;
		// inside the sponge the room light gives way to the glow from below
		albedo2 *= 0.2f + 0.8f * MathF.Exp( -depth / 70 );
		glow2 += FoldLight( q );
		var lit = Lighting.Standard( new Surface( p, n, albedo2, 0.45f, glow2 ) ).Rgb;
		return Knee( lit );
	}

	/// <summary>The shaft below the floor: the room's panels running on down into the dark.</summary>
	Vector3 ShaftWall( Vector3 q, Vector3 f )
	{
		float depth = Top - q.z;
		var tint = Room.Tint.Rgb;
		var a = q.Abs();
		if ( q.z <= Top - Shaft + 1 )
			return HazeColor( Shaft ) * 1.5f;   // the bottom: a faint glow, far down
		float u = a.x > a.y ? q.y : q.x;
		var cell = new Vector2( MathX.Fract( u / 96 + 0.5f ), MathX.Fract( q.z / 96 + 0.5f ) ) - 0.5f;
		float edge = MathF.Max( MathF.Abs( cell.x ), MathF.Abs( cell.y ) );
		float seam = 1 - MathX.SmoothStep( 0, 1.4f, (0.5f - edge) * 96 );
		float fade = MathF.Exp( -depth / 800 );
		var n = a.x > a.y ? new Vector3( -MathF.Sign( q.x ), 0, 0 ) : new Vector3( 0, -MathF.Sign( q.y ), 0 );
		var lit = Lighting.Standard( new Surface( q + WorldPosition, n, new Vector3( 0.09f, 0.09f, 0.1f ), 0.6f, tint * seam * 0.7f ) ).Rgb;
		return lit * fade + HazeColor( depth ) * (1 - fade);
	}

	// ===================================================================== the sound

	protected override Vector2 OnAudio( float t )
	{
		if ( !Awake ) return Vector2.Zero;
		// a slow chord that leans with the morph, the core humming where it hangs, and the wind of the abyss
		float lean = TwistSin.w;
		float a = MathF.Sin( MathF.Tau * Audio.Oscillator( 0, 55 * (1 + 0.01f * lean) ) );
		float b = MathF.Sin( MathF.Tau * Audio.Oscillator( 1, 82.4f * (1 - 0.008f * lean) ) );
		float c = MathF.Sin( MathF.Tau * Audio.Oscillator( 2, 130.8f + 2 * TwistSin.z ) );
		float bed = (a * 0.5f + b * 0.35f + c * 0.15f * (0.5f + 0.5f * MathF.Sin( Clock * 0.7f ))) * 0.09f * Wake;
		float hum = MathF.Sin( MathF.Tau * Audio.Oscillator( 3, 36.7f + Power * 3 ) );
		var sound = new Vector2( bed, bed ) + Audio.At( WorldPosition + Core, hum * 0.35f * Wake, 500 );
		float fall = MathF.Max( Peril, MathF.Exp( -(Time.Now - FellAt) * 2 ) );
		float wind = Audio.Noise() * (0.02f + 0.25f * fall * fall) * Wake;
		return (sound + new Vector2( wind, wind )) * (1 - 0.5f * Duck);
	}
}
