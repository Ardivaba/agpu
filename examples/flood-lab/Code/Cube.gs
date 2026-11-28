// Flood lab copy of examples/cube/Code/Cube.gs: hatches follow the Flood (LabHatch), the room never slides.
public enum Trap { Safe, Laser, Gravity }

/// <summary>
/// One room of the Cube. Danger is one float in GPU memory, and everything here reads it: the room
/// logic, the physics solver, the wall shader, the ray traced lasers, the screen and the sound.
/// </summary>
[Title( "Cube" ), Category( "The Cube" ), Icon( "view_in_ar" )]
public sealed class Cube : GpuComponent
{
	public const float Half = 192, HatchHalf = 48, Pitch = 416, G = 800;
	static readonly Vector3 Down = new Vector3( 0, 0, -1 );
	/// <summary>The laser grid's cell: along the sweep, across, up (inches). Its wires are this far apart, and so are its cuts.</summary>
	public static readonly Vector3 Dice = new Vector3( 6, 6, 6 );
	public static readonly Vector3[] Faces =
		{ Vector3.Backward, Vector3.Forward, Vector3.Right, Vector3.Left, Vector3.Down, Vector3.Up };

	[Property] public Trap Kind { get; set; }
	[Property] public Color Tint { get; set; } = new Color( 1, 0.6f, 0.25f );
	[Property] public Vector3 Serial { get; set; } = new Vector3( 566, 472, 737 );
	[Property] public Vector3 Side { get; set; } = Vector3.Forward;
	[Property, Range( 0, 1 )] public float StartDanger { get; set; }
	[Property] public int Light { get; set; }
	[Property] public Texture Digits { get; set; } = "textures/digits.png";
	[Property, Wrap( "repeat" )] public Texture Grime { get; set; } = "textures/grime.png";

	[State] public float Danger;
	[State] public Vector3 Gravity;
	[State] public float Laser = -1;
	[State] public Vector2 Gap;
	[State] public Vector3 Cell, FromCell;
	[State] public float Shift = 1;
	[State] public Vector3 Velocity;
	[State] public bool Pulled;
	[State, Size( 6 )] public float[] Hatch;
	[State, Size( 4 )] public Vector3[] Holes;
	[State, Size( 4 )] public float[] HoleAge;
	[State] public int NextHole;
	[State] float Deepest;
	[Local] int Substep;
	[State] public float TimeScale = 1;     // slow motion in this room after a death (1 = real time)
	[State] public float LastScale = 1;
	[State] public float Clock;             // the room's own time: real time, slowed by TimeScale (the skin moves on it)
	[State] float Bulge;                    // how far the skin can rise or sink this tick (Push skips walls beyond it)
	[State, Size( 4 )] Vector3[] Hearts;    // the prisoners the walls breathe towards this tick (Throb)
	[State] int HeartCount;
	[State] public float Aftermath;          // after a death here the room's light turns to a cold work light (0..1)
	[State] public float SinceKill = 99;
	[Local] float Presence;

	/// <summary>The laser's cell size in room axes (x, y, z).</summary>
	public Vector3 Lattice => MathF.Abs( Side.x ) > 0.5f ? Dice : new Vector3( Dice.y, Dice.x, Dice.z );

	protected override void OnStart()
	{
		Danger = StartDanger;
		Gravity = Down * G;
		Cell = FromCell = WorldPosition / Pitch + Vector3.One;
		for ( int i = 0; i < 4; i++ ) HoleAge[i] = 99;
	}

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		int inside = 0;
		bool watched = false;
		LastScale = TimeScale;
		TimeScale = 1;
		Aftermath = 0;
		SinceKill = 99;
		foreach ( var p in Scene.All<Prisoner>() )
		{
			if ( p.Living && Contains( p.Centre ) ) inside++;
			watched = watched || p.Alive && p.Centre.Distance( WorldPosition ) < Pitch * 1.6f;
			if ( p.Dead && p.DeathRoom == this )
			{
				float since = Time.Now - p.DiedAt;
				TimeScale = MathF.Min( TimeScale, SlowMotion( since ) );
				SinceKill = MathF.Min( SinceKill, since );
				Aftermath = MathF.Max( Aftermath, MathX.SmoothStep( 0.1f, 0.7f, since ) * (1 - MathX.SmoothStep( Prisoner.DeadTime - 1, Prisoner.DeadTime, since )) );
			}
		}

		float rise = Kind == Trap.Safe ? 0.1f * (0.25f * inside - Danger) : 0.012f + 0.07f * inside;
		Danger = (Danger + rise * dt).Clamp( 0, 1 );
		Gravity = Vector3.Lerp( Gravity, GravityFor( Danger ), 1 - MathF.Exp( -2.5f * dt ) );
		if ( Kind == Trap.Gravity && Danger >= 1 ) Danger = 0;
		if ( Kind == Trap.Laser ) SweepLaser( dt );
		Slide( dt, watched );
		for ( int f = 0; f < 6; f++ )
			Hatch[f] = Hatch[f].Approach( LabHatch( f ), dt * 1.5f );
		for ( int i = 0; i < 4; i++ ) HoleAge[i] += dt * TimeScale;
		Clock += dt * TimeScale;
		Substep = 0;
		// how far a neighbour's hole can reach into this cell (Contains only looks for hollows within that)
		Deepest = 0;
		foreach ( var room in Scene.All<Cube>() )
		{
			float apart = room.WorldPosition.Distance( WorldPosition );
			if ( apart > 1 && apart < Pitch * 1.2f ) Deepest = MathF.Max( Deepest, room.Reach() );
		}
		Bulge = Reach() + Danger * 14 + 2;
		HeartCount = 0;
		foreach ( var p in Scene.All<Prisoner>() )
			if ( HeartCount < 4 && p.Centre.Distance( WorldPosition ) < Pitch + 64 ) { Hearts[HeartCount] = p.Centre; HeartCount++; }
	}

	/// <summary>How far this room's holes can sink its walls right now: the bound of Well.</summary>
	public float Reach()
	{
		float reach = 0;
		for ( int i = 0; i < 4; i++ )
			if ( HoleAge[i] < 30 ) reach += 82 * MathF.Exp( -1.2f * MathF.Max( HoleAge[i], 0 ) );
		return reach;
	}

	/// <summary>The room's clock after a death: a beat at full speed, about 2 s at a fifth, then back.</summary>
	static float SlowMotion( float t ) => 1 - 0.8f * MathX.SmoothStep( 0.04f, 0.16f, t ) * (1 - MathX.SmoothStep( 1.9f, 2.7f, t ));

	/// <summary>How much of the room's gravity the pieces of the newest death feel: none while they slide apart, then all.</summary>
	float Settling => MathX.SmoothStep( Prisoner.Hold + 0.15f, Prisoner.Hold + 0.75f, SinceKill );

	/// <summary>
	/// How deep the wall at p has sunk, `later` seconds from now: every hole is a damped drumskin with a ripple.
	/// The walls draw this, balls and prisoners bounce on it, the screen bends round it, the sound rings with it.
	/// </summary>
	public float Well( Vector3 p, float later )
	{
		float sunk = 0;
		for ( int i = 0; i < 4; i++ )
		{
			float a = HoleAge[i] + later * TimeScale, d = (p - WorldPosition - Holes[i]).Length;
			if ( a < 0 || a > 30 ) continue;
			float drum = 70 * MathF.Sin( 8 * a ) * MathF.Exp( -d * d / 5000 );
			float ripple = 12 * MathF.Sin( d / 14 - 12 * a ) * (1 - MathX.SmoothStep( 0, 40, d - 200 * a ));
			sunk += (drum + ripple) * MathF.Exp( -1.2f * a );
		}
		return sunk * Held( p );
	}

	/// <summary>
	/// A drumskin is held by its frame: the walls stay still along the room's edges and round each hatch, and sink
	/// freely in between, so a hole never tears the skin away from the corners or the hatch tunnels.
	/// </summary>
	float Held( Vector3 p )
	{
		var c = (p - WorldPosition).Abs();
		float across = c.x + c.y + c.z - MathF.Max( MathF.Max( c.x, c.y ), c.z ) - MathF.Min( MathF.Min( c.x, c.y ), c.z );
		return MathX.SmoothStep( 0, 40, across - HatchHalf ) * MathX.SmoothStep( 0, 40, Half - across );
	}

	/// <summary>
	/// How far the wall at p swells into the room, `later` seconds from now: as Danger rises the walls breathe towards
	/// nearby prisoners (the living and what is left of the dead), with the heartbeat. Drawn by Walls, felt in Push.
	/// </summary>
	public float Throb( Vector3 p, float later )
	{
		if ( Danger < 0.01f ) return 0;
		float swell = 0, t = Clock + later * TimeScale;
		for ( int i = 0; i < HeartCount; i++ )
		{
			float d = Hearts[i].Distance( p );
			if ( d > 255 ) continue;
			float near = MathF.Exp( -d * d / 14000 ) * MathX.SmoothStep( 30, 90, d );
			swell += Danger * 7 * near * (1 + MathF.Sin( d * 0.12f - t * 7 ));
		}
		return swell * Held( p );
	}

	/// <summary>Where a sphere at p (radius r) has to be to stay inside the walls: hatches, wells, the throb and all.</summary>
	public Vector3 Push( Vector3 p, float r, float later )
	{
		var c = p - WorldPosition;
		float k = HatchHalf - r;
		for ( int f = 0; f < 6; f++ )
		{
			var n = Faces[f];
			float depth = c.Dot( n );
			var across = c - n * depth;
			if ( depth < Half - r - Bulge ) continue;   // far from this wall: nothing it does reaches p
			bool hatch = IsOpen( f ) && MathF.Max( MathF.Max( MathF.Abs( across.x ), MathF.Abs( across.y ) ), MathF.Abs( across.z ) ) < k;
			if ( IsOpen( f ) && depth > Half )
				across = new Vector3( Math.Clamp( across.x, -k, k ), Math.Clamp( across.y, -k, k ), Math.Clamp( across.z, -k, k ) );
			else if ( !hatch )
			{
				var wall = WorldPosition + across + n * Half;
				depth = MathF.Min( depth, Half - r + Well( wall, later ) - Throb( wall, later ) );
			}
			c = n * depth + across;
		}
		return WorldPosition + c;
	}

	[Rpc]
	public void Dent( Vector3 local )
	{
		var a = local.Abs();
		var axis = a.x >= a.y && a.x >= a.z ? new Vector3( 1, 0, 0 ) : a.y >= a.z ? new Vector3( 0, 1, 0 ) : new Vector3( 0, 0, 1 );
		var across = local - axis * local.Dot( axis );
		var c = across.Abs();
		float frame = MathF.Max( MathF.Max( c.x, c.y ), c.z );
		if ( frame < 1 ) { across = Vector3.One - axis; frame = 1; }
		// where you hit, kept on the free part of the skin: off the hatch frame and the room's edges (Held)
		Holes[NextHole] = across * (Math.Clamp( frame, HatchHalf + 30, Half - 50 ) / frame) + axis * local.Dot( axis );
		HoleAge[NextHole] = 0;
		NextHole = (NextHole + 1) % 4;
	}

	Vector3 GravityFor( float danger )
	{
		if ( Kind != Trap.Gravity || danger < 0.45f ) return Down * G;
		if ( danger < 0.6f ) return Vector3.Zero;
		return (danger < 0.85f ? Side : -Down) * G;
	}

	void SweepLaser( float dt )
	{
		if ( Laser < 0 && Danger >= 1 )
		{
			Laser = 0;
			Gap = new Vector2( Hash( Time.Tick ) * 220 - 110, 52 - Half );
		}
		if ( Laser < 0 ) return;
		float before = SheetAt( Laser );
		Laser += dt / 3.5f * TimeScale;
		float after = SheetAt( Laser );
		foreach ( var p in Scene.All<Prisoner>() )
		{
			var l = p.Centre - WorldPosition;
			bool crossed = (l.Dot( Side ) - before) * (l.Dot( Side ) - after) <= 0;
			bool cut = Contains( p.Centre ) && Cut( PlaneUv( l ) ) > 0.5f;
			if ( crossed && cut && p.Living && !Networking.IsClient ) p.Sliced( this );
		}
		if ( Laser >= 1 ) { Laser = -1; Danger = 0.4f; }
	}

	float SheetAt( float t ) => (t * 2 - 1) * (Half - 2);

	public Vector2 PlaneUv( Vector3 l ) =>
		MathF.Abs( Side.x ) > 0.5f ? new Vector2( l.y, l.z ) : new Vector2( l.x, l.z );

	/// <summary>1 where the laser grid is, 0 in its gap: what the lasers draw and what they kill.</summary>
	public float Cut( Vector2 uv )
	{
		var d = (uv - Gap) / new Vector2( 36, 52 );
		float box = MathF.Max( MathF.Abs( d.x ), MathF.Abs( d.y ) );
		return MathX.SmoothStep( 0.9f, 1, box );
	}

	void Slide( float dt, bool watched )
	{
		var from = At( Shift );
		if ( Shift < 1 )
		{
			Shift = MathF.Min( Shift + dt / 3, 1 );
			if ( Shift >= 1 ) FromCell = Cell;
		}
		bool myTurn = Time.Tick % 32 == ComponentIndex && !Networking.IsClient;
		// flood lab: the room stays put
		Velocity = (At( Shift ) - from) / dt;
		Rigidbody.SetKinematicTarget( At( Shift ), Rotation.Identity );
	}

	void Move()
	{
		Pulled = false;
		int first = (int)(Hash( Time.Tick + 7 ) * 6);
		for ( int k = 0; k < 6; k++ )
		{
			var to = Cell + Faces[(first + k) % 6];
			bool lattice = MathF.Min( MathF.Min( to.x, to.y ), to.z ) > -0.5f;
			lattice = lattice && MathF.Max( MathF.Max( to.x, to.y ), to.z ) < 2.5f;
			if ( lattice && !Taken( to ) ) { Cell = to; Shift = 0; return; }
		}
	}

	Vector3 At( float shift ) => (Vector3.Lerp( FromCell, Cell, MathX.SmoothStep( 0, 1, shift ) ) - 1) * Pitch;

	bool Taken( Vector3 cell )
	{
		foreach ( var room in Scene.All<Cube>() )
			if ( room.Cell.Distance( cell ) < 0.5f || room.FromCell.Distance( cell ) < 0.5f ) return true;
		return false;
	}

	bool Settled( Vector3 cell )
	{
		foreach ( var room in Scene.All<Cube>() )
			if ( room.Shift >= 1 && room.Cell.Distance( cell ) < 0.5f ) return true;
		return false;
	}

	/// <summary>
	/// A random number in [0, 1) from integers only, so every GPU and API agrees on it bit for bit. (A sin hash,
	/// fract(sin(x) * 43758.5), doesn't: GPU sin is only roughly right for large x and drivers differ by ~1e-3, which
	/// the 43758 turns into a different number; the rooms moved on different ticks natively and on the web.)
	/// </summary>
	public static float Random( uint x )
	{
		x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16;
		return (x >> 8) * (1.0f / 16777216);
	}

	float Hash( int n ) => Random( (uint)n * 0x9e3779b9U + ComponentIndex * 0x85ebca6bU );

	/// <summary>
	/// p is this room's: its own cell, plus the hollow of its sunken walls where a deep hole reaches past the cell into
	/// the gap or a neighbour's cell (and minus the hollows of its neighbours' holes). Balls and prisoners riding a funnel
	/// down stay in their room's hands, so one room, and exactly one, keeps pushing them back up.
	/// </summary>
	public bool Contains( Vector3 p )
	{
		var l = (p - WorldPosition).Abs();
		float depth = MathF.Max( MathF.Max( l.x, l.y ), l.z );
		if ( depth >= Pitch / 2 ) return InHollow( p );
		if ( depth < Pitch / 2 - 4 - Deepest ) return true;
		foreach ( var room in Scene.All<Cube>() )
			if ( room.InHollow( p ) ) return false;
		return true;
	}

	/// <summary>p is past this room's cell but still inside its sunken skin (with a little room to sink into it).</summary>
	public bool InHollow( Vector3 p )
	{
		var c = p - WorldPosition;
		var l = c.Abs();
		float depth = MathF.Max( MathF.Max( l.x, l.y ), l.z );
		if ( depth < Pitch / 2 || depth > Half + 100 ) return false;
		var n = l.x >= depth ? new Vector3( MathF.Sign( c.x ), 0, 0 ) : l.y >= depth ? new Vector3( 0, MathF.Sign( c.y ), 0 ) : new Vector3( 0, 0, MathF.Sign( c.z ) );
		return depth < Half + 16 + Well( p - n * (depth - Half), 0 );
	}

	/// <summary>A neighbour's hole has sunk through p: this room's outer shell gives way there (Panels).</summary>
	bool Swallowed( Vector3 p )
	{
		foreach ( var room in Scene.All<Cube>() )
			if ( room.InHollow( p ) ) return true;
		return false;
	}

	public bool IsOpen( int face ) => Hatch[face] > 0.98f;

	/// <summary>Flood lab: the Flood on this room opens the ceiling hatch to pour and the floor hatch to drain.</summary>
	float LabHatch( int f )
	{
		var flood = Get<Flood>();
		if ( !flood.IsValid() ) return 0;
		return f == 5 ? flood.CeilingHatch : f == 4 ? flood.FloorHatch : 0;
	}

	[Rpc( To = Rpc.Host )] public void Pull() => Pulled = true;
	[Rpc( To = Rpc.Host )] public void Provoke() => Danger = MathF.Min( Danger + 0.25f, 1 );

	protected override void OnPhysicsStep()
	{
		float h = PhysicsStep.Delta;
		// the skin moves on through the tick's substeps (it reaches HoleAge at the last one), so a ball rides it smoothly
		Substep++;
		float at = MathF.Min( Substep * h - Time.FixedDelta, 0 );
		// slow motion: velocities follow the room's clock through the tick, forces go with its square
		float k = TimeScale, ease = MathF.Pow( TimeScale / MathF.Max( LastScale, 0.01f ), h / Time.FixedDelta );
		for ( int i = 0; i < PhysicsStep.BodyCount; i++ )
		{
			var body = PhysicsStep.Body( i );
			var q = body.Position;
			if ( body.Mass <= 0 || !Contains( q ) ) continue;
			if ( ease != 1 ) { body.Velocity = body.Velocity * ease; body.AngularVelocity = body.AngularVelocity * ease; }
			if ( body.Rigidbody.IsBox )
			{
				// a piece of a prisoner: the room's gravity (after the pieces have slid apart), and the skin under its corners
				body.AddForce( Gravity * k * k * Settling * body.Mass );
				Corners( body, at, h );
				continue;
			}
			var rattle = new Vector3( MathF.Sin( i + Time.Now * 31 ), MathF.Cos( i + Time.Now * 37 ), 0 );
			var fall = new Vector3( Slope( q, Vector3.Forward, at ), Slope( q, Vector3.Left, at ), Slope( q, Vector3.Up, at ) );
			body.AddForce( (Gravity + rattle * Danger * Danger * 600 + fall * 1500) * k * k * body.Mass );

			var to = Push( q, body.Radius, at );
			if ( (to - q).Length < 0.001f ) continue;
			var n = (to - q).Normal;
			var wall = Velocity + (to - Push( q, body.Radius, at - h )) / h;
			var rel = body.Velocity - wall;
			float into = rel.Dot( n );
			var slide = (rel - n * into) * (1 - 5 * h);
			body.Velocity = wall + slide + n * (MathF.Max( -0.5f * into, into ) + (to - q).Length * 10);
			body.AngularVelocity = n.Cross( slide ) / body.Radius;
		}
	}

	/// <summary>
	/// A box on the skin (a piece of a prisoner): every corner in a wall gets the contact the balls get, at that corner,
	/// so the box is lifted, thrown and tipped by the same skin the walls are drawn with. Under the box the skin is taken
	/// as a plane (three samples now, three a substep ago: its height, slope and speed), then two Gauss-Seidel passes
	/// over its eight corners; the solver does the rest (boxes on boxes, boxes on balls).
	/// </summary>
	void Corners( StepBody body, float at, float h )
	{
		var e = body.Rigidbody.HalfExtents;
		var c0 = body.Position - WorldPosition;
		var rot = body.Rigidbody.Rotation;
		float m = body.Mass;
		// inverse inertia of a box about its centre, in its own axes (kg in²)
		var inertia = new Vector3( 3 / (m * (e.y * e.y + e.z * e.z)), 3 / (m * (e.x * e.x + e.z * e.z)), 3 / (m * (e.x * e.x + e.y * e.y)) );
		var v = body.Velocity;
		var w = body.AngularVelocity;
		for ( int f = 0; f < 6; f++ )
		{
			var n = Faces[f];
			float depth = c0.Dot( n );
			if ( depth < Half - e.Length - Bulge ) continue;   // this wall can't reach the box
			var t1 = MathF.Abs( n.x ) > 0.5f ? Vector3.Left : Vector3.Forward;
			var t2 = MathF.Abs( n.z ) > 0.5f ? Vector3.Left : Vector3.Up;
			var under = WorldPosition + c0 + n * (Half - depth);
			float d0 = Skin( under, at ), d1 = Skin( under + t1 * 4, at ), d2 = Skin( under + t2 * 4, at );
			float p0 = Skin( under, at - h ), p1 = Skin( under + t1 * 4, at - h ), p2 = Skin( under + t2 * 4, at - h );
			float g1 = (d1 - d0) / 4, g2 = (d2 - d0) / 4;
			var normal = (t1 * g1 + t2 * g2 - n).Normal;   // out of the skin, into the room
			for ( int pass = 0; pass < 2; pass++ )
				for ( int c = 0; c < 8; c++ )
				{
					var r = rot * new Vector3( (c & 1) == 0 ? -e.x : e.x, (c & 2) == 0 ? -e.y : e.y, (c & 4) == 0 ? -e.z : e.z );
					var q = c0 + r;
					var across = q - n * q.Dot( n );
					if ( IsOpen( f ) && MathF.Max( MathF.Max( MathF.Abs( across.x ), MathF.Abs( across.y ) ), MathF.Abs( across.z ) ) < HatchHalf ) continue;
					float a1 = r.Dot( t1 ), a2 = r.Dot( t2 );
					float skin = d0 + g1 * a1 + g2 * a2;
					float sunk = q.Dot( n ) - skin;
					if ( sunk <= 0 ) continue;
					float before = p0 + (p1 - p0) / 4 * a1 + (p2 - p0) / 4 * a2;
					var wall = Velocity + n * ((skin - before) / h);
					var rel = v + w.Cross( r ) - wall;
					float into = rel.Dot( normal );
					float want = MathF.Max( -0.3f * into, MathF.Min( sunk * 90, 200 ) );   // a little bounce, and out of the skin
					if ( into >= want ) continue;
					var push = normal * ((want - into) / Compliance( rot, inertia, r, normal, m ));
					var slip = rel - normal * into;
					float speed = slip.Length;
					if ( speed > 0.001f )
					{
						var t = slip / speed;
						push -= t * MathF.Min( speed / Compliance( rot, inertia, r, t, m ), 0.6f * push.Length );
					}
					v += push / m;
					w += rot * (inertia * (rot.Inverse * r.Cross( push )));
				}
		}
		body.Velocity = v;
		body.AngularVelocity = w;
	}

	/// <summary>How far out the skin of the wall at this point is (along its face), `later` seconds from now: Push's wall.</summary>
	float Skin( Vector3 wall, float later ) => Half + Well( wall, later ) - Throb( wall, later );

	/// <summary>1 / (the effective mass of a box at offset r along n): how much a unit impulse there changes the speed there.</summary>
	static float Compliance( Rotation rot, Vector3 inertia, Vector3 r, Vector3 n, float m )
	{
		var spin = rot * (inertia * (rot.Inverse * r.Cross( n )));
		return 1 / m + n.Dot( spin.Cross( r ) );
	}

	float Slope( Vector3 q, Vector3 axis, float at ) => (Well( q + axis, at ) - Well( q - axis, at )) / 2;

	protected override void OnUpdate()
	{
		bool here = Contains( Camera.Main.WorldPosition );
		Presence = Presence.LerpTo( here ? 1 : 0, 1 - MathF.Exp( -4 * Time.Delta ) );
		// the laser's discharge flashes the room white, then a cold work light shows what is left
		var work = new Color( 1, 0.93f, 0.85f ) * 2.4f + Color.White * 8 * MathF.Exp( -SinceKill * 10 );
		Scene.SetLight( Light, WorldPosition, Color.Lerp( Glow() * 2, work, MathF.Max( Aftermath, MathF.Exp( -SinceKill * 10 ) ) ), 300 );
	}

	static float Beat( float phase )
	{
		float f = MathX.Fract( phase );
		return MathF.Exp( -f * 18 ) + 0.7f * MathF.Exp( -MathF.Abs( f - 0.25f ) * 30 );
	}

	float Pulse => 1 + Danger * Beat( Time.Now * (1 + 2 * Danger) );
	Color Glow() => Color.Lerp( Tint, Color.Red, Danger * Danger ) * Pulse;

	static Vector2 FaceUv( Vector3 l, int face )
	{
		var uv = face < 2 ? new Vector2( l.y, l.z ) : face < 4 ? new Vector2( l.x, l.z ) : new Vector2( l.x, l.y );
		return face == 1 || face == 2 || face == 5 ? new Vector2( -uv.x, uv.y ) : uv;
	}

	[Draw]
	VertexOutput Walls( in Vertex v )
	{
		var p = v.Position;
		int face = (int)(v.Uv.y + 0.5f);
		var slide = (face < 2 ? Vector3.Left : Vector3.Forward) * (v.Uv.x < 10.5f ? -1 : 1);
		if ( v.Uv.x >= 10 ) return Render.Project( p + slide * Hatch[face] * HatchHalf );
		if ( v.Uv.x > 1 ) return Render.Project( p );
		var t1 = face < 2 ? Vector3.Left : Vector3.Forward;
		var t2 = face < 4 ? Vector3.Up : Vector3.Left;
		var normal = (Sunk( p + t1 * 4, v.Normal ) - Sunk( p, v.Normal )).Cross( Sunk( p + t2 * 4, v.Normal ) - Sunk( p, v.Normal ) );
		normal = normal.Normal * MathF.Sign( normal.Dot( v.Normal ) );
		float swell = Throb( p, Shown );
		p = Sunk( p, v.Normal ) + v.Normal * swell;
		return Render.Project( p, normal );
	}

	Vector3 Sunk( Vector3 p, Vector3 normal ) => p - normal * Well( p, Shown );

	/// <summary>
	/// When the frame shows the walls: the balls are drawn between the last two physics ticks (Time.TickAlpha), so the
	/// skin is drawn at that same moment, and a ball resting on a fast rising bulge is drawn on it, not sunk into it.
	/// </summary>
	static float Shown => (Time.TickAlpha - 1) * Time.FixedDelta;

	[Draw]
	Color Panels( in Surface s )
	{
		var l = s.Position - WorldPosition;
		int part = (int)(s.Uv.x + 0.5f), face = (int)(s.Uv.y + 0.5f);
		var uv = FaceUv( l, face );
		// what a sunken wall would bare: a door slid into its pocket, a neighbour's shell in the gap between rooms
		bool pocket = part >= 10 && MathF.Max( MathF.Abs( uv.x ), MathF.Abs( uv.y ) ) > HatchHalf + 0.5f;
		if ( pocket || part == 3 && Swallowed( s.Position ) ) Render.Discard();
		var glow = Glow().Rgb;
		var grime = Grime.Sample( uv / 300 );
		var albedo = new Vector3( 0.3f, 0.31f, 0.32f ) * (0.55f + 0.7f * grime.r);
		var light = Vector3.Zero;
		var red = new Vector3( 1, 0.06f, 0.02f );
		var hatchLight = Vector3.Lerp( red, new Vector3( 0.1f, 1, 0.3f ), Hatch[face] );

		if ( part >= 10 )
			light = hatchLight * 3 * (1 - MathX.SmoothStep( 0.5f, 1.5f, MathF.Abs( MathF.Abs( uv.x ) - 30 ) ));
		else if ( part == 2 )
		{
			bool stripe = MathX.Fract( (uv.x + uv.y + l.Dot( Faces[face] )) / 16 ) < 0.5f;
			albedo = stripe ? new Vector3( 0.6f, 0.45f, 0.05f ) : Vector3.One * 0.04f;
		}
		else
		{
			var cell = new Vector2( MathX.Fract( uv.x / 96 + 0.5f ), MathX.Fract( uv.y / 96 + 0.5f ) ) - 0.5f;
			float edge = MathF.Max( MathF.Abs( cell.x ), MathF.Abs( cell.y ) );
			float seam = 1 - MathX.SmoothStep( 0, 1.4f, (0.5f - edge) * 96 );
			float etch = 1 - MathX.SmoothStep( 0.3f, 1.2f, MathF.Abs( edge - 0.36f ) * 96 );
			float vein = 1 - MathX.SmoothStep( 0, 0.012f, MathF.Abs( Grime.Sample( uv / 110 ).g - 0.5f ) );
			float veins = edge < 0.33f ? vein * Danger * Danger : 0;
			float frame = MathF.Abs( MathF.Max( MathF.Abs( uv.x ), MathF.Abs( uv.y ) ) - HatchHalf - 6 );
			light = glow * (seam * 0.6f + etch * 0.2f + veins + Stencil( uv ) * 1.5f) * (part == 3 ? 0.1f : 1);
			light += hatchLight * 2 * (1 - MathX.SmoothStep( 0.5f, 1.5f, frame ));
			light += glow * MathF.Abs( Well( s.Position, Shown ) ) * 0.008f;
			albedo *= 1 - 0.6f * seam;
		}
		var lit = s with { Albedo = albedo, Roughness = 0.3f + 0.5f * grime.r, Metalness = 0.7f, Emissive = light };
		return Lighting.Standard( lit );
	}

	float Stencil( Vector2 uv )
	{
		var q = new Vector2( uv.x + 66, uv.y + HatchHalf + 26 );
		int k = (int)(q.x / 12);
		if ( q.x < 0 || q.x >= 132 || q.y < 0 || q.y >= 16 || k % 4 == 3 ) return 0;
		float n = k < 4 ? Serial.x : k < 8 ? Serial.y : Serial.z;
		int digit = (int)(n / MathF.Pow( 10, 2 - k % 4 )) % 10;
		return Digits.Sample( new Vector2( (digit + MathX.Fract( q.x / 12 )) / 10, 1 - q.y / 16 ) ).r;
	}

	[Draw]
	bool LaserGrid( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( Laser < 0 ) return false;
		float t = Intersect.Plane( ray.Position, ray.Forward, WorldPosition + Side * SheetAt( Laser ), Side );
		if ( t <= 0 || t >= hitT ) return false;
		var uv = PlaneUv( ray.Project( t ) - WorldPosition );
		var grid = new Vector2( MathX.Fract( uv.x / Dice.y ), MathX.Fract( uv.y / Dice.z ) ) - 0.5f;
		float wire = MathF.Min( (0.5f - MathF.Abs( grid.x )) * Dice.y, (0.5f - MathF.Abs( grid.y )) * Dice.z );
		if ( MathF.Max( MathF.Abs( uv.x ), MathF.Abs( uv.y ) ) > Half || Cut( uv ) < 0.5f ) return false;
		// a wire 0.3 in thick; one thinner than a pixel stays a pixel wide but dims, so the grid doesn't turn into a wall
		float pixel = t * Render.PixelAngle;
		if ( wire > MathF.Max( 0.3f, pixel ) ) return false;
		float cover = MathF.Min( 1, 0.3f / pixel );
		color = new Vector3( 1, 0.08f, 0.04f ) * 30 * cover * cover;
		hitT = t;
		return true;
	}

	[Draw( After = Stage.Lighting )]
	Color Dread( in ScreenPixel px )
	{
		if ( Presence < 0.01f ) return px.Color;
		float dread = Presence * Danger, beat = Beat( Time.Now * (1 + 2 * Danger) );
		var c = px.Uv - 0.5f;
		var toHole = Render.WorldToScreen( WorldPosition + Holes[(NextHole + 3) % 4] ) - px.Uv;
		var uv = px.Uv + toHole.Normal * MathF.Min( toHole.Length, 0.5f ) * MathX.Clamp( Well( px.WorldPosition, Shown ) / 600, 0, 0.1f );
		var split = c * (0.002f + 0.02f * dread * (1 + beat));
		var col = new Color( Scene.Color.Sample( uv + split ).r, Scene.Color.Sample( uv ).g, Scene.Color.Sample( uv - split ).b );
		col += Scene.Color.SampleBlur( px.Uv, 12 ) * 0.3f;
		col *= 1 - 0.3f * dread * (0.5f + 0.5f * MathF.Sin( px.Pixel.y * 1.6f + Time.Now * 30 ));
		col *= 1 - 0.8f * MathX.SmoothStep( 0.3f, 0.8f, c.Length * (1 + 0.4f * dread * (1 + beat)) );
		return Color.Lerp( px.Color, col, Presence );
	}

	protected override Vector2 OnAudio( float t )
	{
		float hum = Audio.Oscillator( 0, 46 + 60 * Danger );
		float tone = MathF.Sin( MathF.Tau * hum ) + 0.4f * (0.3f + Danger) * MathF.Sin( MathF.Tau * hum * 3 );
		var sound = Audio.At( WorldPosition, tone * (0.06f + 0.12f * Danger + 0.3f * (1 - Shift)), 900 );
		if ( Laser >= 0 )
		{
			float whine = MathF.Sin( MathF.Tau * Audio.Oscillator( 1, (1700 + 900 * Laser) * TimeScale ) );
			sound += Audio.At( WorldPosition + Side * SheetAt( Laser ), whine * 0.05f, 700 );
		}
		var hole = WorldPosition + Holes[(NextHole + 3) % 4];
		float sunk = MathF.Abs( Well( hole, 0 ) );
		float boing = MathF.Sin( MathF.Tau * Audio.Oscillator( 3, 38 + sunk * 1.5f ) ) * MathF.Min( sunk / 30, 1 );
		sound += Audio.At( hole, boing * 0.7f, 1600 );
		float beat = Beat( Audio.Oscillator( 2, 1 + 2 * Danger ) );
		return sound + Vector2.One * beat * MathF.Sin( MathF.Tau * hum ) * Presence * Danger * 0.6f;
	}
}
