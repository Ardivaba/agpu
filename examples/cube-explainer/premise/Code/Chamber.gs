/// <summary>
/// A Cube room of the premise. Room A is the CPU: it holds the game state (the balls) and has to mail it through the
/// bus. Room B is the GPU: it draws what arrives. At "we skipped the mail" A folds away and B grows into one big room
/// that takes everything. The walls are one grid mesh (models/chamber.obj) that the vertex shader stretches to the
/// room's box, folds and sinks; the same box and the same Well() are what the balls bounce on (OnPhysicsStep).
/// </summary>
[Title( "Chamber" ), Category( "Cube explainer" ), Icon( "check_box_outline_blank" )]
public sealed class Chamber : GpuComponent
{
	const float MeshHalf = 1000;   // tools/make-scenes.mjs builds the walls at this size

	/// <summary>0 = the CPU room (A), 1 = the GPU room (B, then the big room).</summary>
	[Property] public int Which { get; set; }
	[Property] public Color Tint { get; set; } = new Color( 0.5f, 1, 0.45f );
	[Property] public int Light { get; set; }
	[Property] public Texture Glyphs { get; set; } = "textures/glyphs.png";
	[Property, Wrap( "repeat" )] public Texture Grime { get; set; } = "textures/grime.png";

	[State] public float Clock = -Beats.Preroll;
	[State] public Vector3 Centre;
	[State] public Vector3 Half;
	[State] public float Folded;       // A: its walls hinge out flat (0 .. 1)
	[State] public float Grown;        // B: 0 the room .. 1 the big room (springs past 1 on the way)
	[State] public bool Gone;          // A: no floor left, its balls are B's
	[State, Size( 8 )] public Vector3[] Holes;
	[State, Size( 8 )] public float[] HoleAge;
	[State] public int NextHole;
	[State] public float LastHole = -99;
	[State] public float Thump;        // the pour's impacts, for the light and the sound (decays)
	[Local] int Substep;
	[Local] float PixelAngle = 0.001f;

	bool IsA => Which == 0;
	bool Ported => Clock < Beats.Break;

	protected override void OnStart()
	{
		for ( int i = 0; i < 8; i++ ) HoleAge[i] = 99;
		Place( Clock );
	}

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		Clock += dt;
		Place( Clock );
		for ( int i = 0; i < 8; i++ ) HoleAge[i] += dt;
		Thump *= MathF.Exp( -5 * dt );
		// the break rings room B's floor: a shockwave from where the bus gave way
		if ( !IsA && Clock >= Beats.Break && Clock - dt < Beats.Break )
		{
			Holes[NextHole] = new Vector3( Beats.TubeTo + 30, 0, -Beats.Half );
			HoleAge[NextHole] = 0;
			NextHole = (NextHole + 1) % 8;
			Thump = 1;
		}
		Substep = 0;
	}

	/// <summary>The room's box at time t: A stands, folds and goes; B springs open into the big room.</summary>
	void Place( float t )
	{
		if ( IsA )
		{
			Centre = Beats.RoomA;
			Half = Vector3.One * Beats.Half;
			Folded = Beats.Ease( Beats.Fold, Beats.Fold + 0.6f, t );
			Gone = t >= Beats.Drop;
			return;
		}
		Grown = Beats.Spring( (t - Beats.Grow) / 1.1f );
		Centre = Vector3.Lerp( Beats.RoomB, Beats.BigCentre, Grown );
		Half = Vector3.Lerp( Vector3.One * Beats.Half, Beats.BigHalf, Grown );
	}

	// ------------------------------------------------------------------ physics

	/// <summary>The balls this room moves: A has the ones on its side of the bus, B the ones past it (after the break, all).</summary>
	public bool Contains( Vector3 p )
	{
		if ( MathF.Abs( p.z ) > 3000 ) return false;   // parked (the pour's balls, the shards)
		bool inA = !Gone && Clock < Beats.Drop && p.x < Beats.TubeFrom;
		if ( IsA ) return inA;
		if ( Clock >= Beats.Drop ) return true;
		if ( Clock >= Beats.Break ) return !(p.x < Beats.TubeFrom);
		return p.x > Beats.TubeTo;
	}

	/// <summary>How deep the big room's floor has sunk at p, `later` seconds from now: a drumskin per impact (as the Cube's Well).</summary>
	public float Well( Vector3 p, float later )
	{
		if ( IsA ) return 0;
		float sunk = 0;
		for ( int i = 0; i < 8; i++ )
		{
			float a = HoleAge[i] + later;
			if ( a < 0 || a > 12 ) continue;
			float d = (p - Holes[i]).WithZ( 0 ).Length;
			float drum = 44 * MathF.Sin( 9 * a ) * MathF.Exp( -d * d / 4200 );
			float ripple = 9 * MathF.Sin( d / 15 - 13 * a ) * (1 - MathX.SmoothStep( 0, 60, d - 280 * a ));
			sunk += (drum + ripple) * MathF.Exp( -1.6f * a );
		}
		var c = (p - Centre).Abs();
		return sunk * MathX.SmoothStep( 0, 80, Half.x - c.x ) * MathX.SmoothStep( 0, 80, Half.y - c.y );
	}

	float Across( int f ) => f < 2 ? Half.x : f < 4 ? Half.y : Half.z;

	/// <summary>The bus's mouth in this room's wall: a ball lined up with it may leave through it.</summary>
	bool Mouth( int f, Vector3 c, float r )
	{
		if ( !Ported || f != (IsA ? 1 : 0) ) return false;
		var off = new Vector2( c.y + Centre.y, c.z + Centre.z - Beats.TubeZ );
		return off.Length < Beats.TubeRadius - r + 3;
	}

	/// <summary>Where a sphere at p (radius r) has to be to stay inside the walls, `later` seconds from now (nothing if outside them).</summary>
	public Vector3 Push( Vector3 p, float r, float later )
	{
		var c = p - Centre;
		var a = c.Abs();
		if ( a.x > Half.x + 2 || a.y > Half.y + 2 || c.z > Half.z + 2 || c.z < -Half.z - 140 ) return p;   // outside: the walls haven't reached it yet
		for ( int f = 0; f < 6; f++ )
		{
			if ( IsA && f < 4 && Folded > 0.35f ) continue;   // A's walls have folded away: only its floor still holds
			if ( IsA && f == 5 && Folded > 0.05f ) continue;
			var n = Beats.Faces[f];
			float depth = c.Dot( n );
			var across = c - n * depth;
			float half = Across( f );
			if ( depth < half - r - 60 ) continue;
			if ( Mouth( f, c, r ) ) continue;
			float lim = half - r;
			if ( f == 4 ) lim += Well( Centre + across - n * half, later );
			depth = MathF.Min( depth, lim );
			c = n * depth + across;
		}
		return Centre + c;
	}

	protected override void OnPhysicsStep()
	{
		float h = PhysicsStep.Delta;
		Substep++;
		float at = MathF.Min( Substep * h - Time.FixedDelta, 0 );
		var mouth = new Vector3( Beats.TubeFrom, 0, Beats.TubeZ );
		// the CPU's clerk: on every lurch of the bus, the ball nearest the mouth gets shoved in (it squeezes, then pops through)
		int shove = -1;
		if ( IsA && Clock < Beats.Hold && MathX.Fract( Clock * 1.15f ) < 0.3f )
		{
			float best = 45;
			for ( int i = 0; i < PhysicsStep.BodyCount; i++ )
			{
				var b = PhysicsStep.Body( i );
				if ( b.Mass <= 0 || b.Rigidbody.IsBox || !Contains( b.Position ) ) continue;
				float d = (b.Position - mouth).Length;
				if ( d < best ) { best = d; shove = i; }
			}
		}
		for ( int i = 0; i < PhysicsStep.BodyCount; i++ )
		{
			var body = PhysicsStep.Body( i );
			var q = body.Position;
			if ( body.Mass <= 0 || !Contains( q ) ) continue;
			bool box = body.Rigidbody.IsBox;
			float r = box ? 4 : body.Radius;
			var force = Vector3.Down * Beats.G;
			if ( IsA )
			{
				// the CPU's queue: everything leans towards the bus's mouth, and the mouth funnels it into line
				var to = (mouth - q).WithZ( 0 );
				force += to.Normal * 700 * MathX.SmoothStep( 0, 30, to.Length );
				if ( q.x > Beats.TubeFrom - 70 ) force += new Vector3( 0, -q.y * 30, 0 );
				force += new Vector3( MathF.Sin( i * 1.7f + Clock * 23 ), MathF.Cos( i * 2.3f + Clock * 19 ), 0 ) * 90;   // jostling
				if ( i == shove ) force += (mouth + Vector3.Forward * 24 - q).Normal * 2600;
			}
			if ( !IsA && Clock < Beats.Break && q.x < Beats.TubeTo + 110 && MathF.Abs( q.y ) < 50 )
			{
				// by the GPU end of the bus: the popped ball is tipped back in; later the lonely one rolls on out
				if ( Clock >= Beats.Surge + 0.3f && Clock < Beats.Stall ) force.x -= 700;
				else if ( Clock >= Beats.Dribble ) force.x += 160;
			}
			body.AddForce( force * body.Mass );

			var p = Push( q, r, at );
			if ( (p - q).Length < 0.001f ) continue;
			var n = (p - q).Normal;
			var wall = (p - Push( q, r, at - h )) / h;
			var rel = body.Velocity - wall;
			float into = rel.Dot( n );
			if ( !IsA && Clock > Beats.Break && n.z > 0.7f && into < -330 && Clock - LastHole > 0.14f )
			{
				// a hard landing on the big floor: the floor rings there
				Holes[NextHole] = q.WithZ( Centre.z - Half.z );
				HoleAge[NextHole] = 0;
				NextHole = (NextHole + 1) % 8;
				LastHole = Clock;
				Thump = MathF.Min( Thump + 0.35f, 1.5f );
			}
			var slide = (rel - n * into) * (1 - (box ? 12 : 5) * h);
			body.Velocity = wall + slide + n * (MathF.Max( -0.45f * into, into ) + (p - q).Length * 10);
			if ( !box ) body.AngularVelocity = n.Cross( slide ) / r;
		}
	}

	protected override void OnUpdate()
	{
		var d = Scene.First<Premise>();
		PixelAngle = d.PixelAngle;
		float t = Clock;
		var glow = Glow( t ).Rgb;
		if ( IsA )
		{
			float fade = 1 - Beats.Ease( Beats.Fold, Beats.Drop + 0.3f, t );
			Scene.SetLight( Light, Centre + new Vector3( 0, -40, 40 ), new Color( glow * 1.1f * fade, 1 ), 330 );
		}
		else
		{
			float range = 330 + 900 * Grown;
			Scene.SetLight( Light, Centre + new Vector3( 0, -Half.y * 0.3f, Half.z * 0.2f ), new Color( glow * (1.5f + 0.5f * Grown + 0.5f * Thump), 1 ), range );
		}
	}

	// ------------------------------------------------------------------ drawing

	/// <summary>The room's light: A an old amber, B the Cube's green; the big room pulses with a slow heartbeat.</summary>
	Color Glow( float t )
	{
		float beat = IsA ? 0 : Grown * Beats.Beat( (t - Beats.Grow) * 0.9f ) * 0.6f;
		float flash = IsA ? 0 : 1.2f * MathF.Exp( -MathF.Max( t - Beats.Break, 0 ) * 6 ) * (t > Beats.Break ? 1 : 0);
		return Tint * ((IsA ? 0.8f : 0.85f + 0.2f * Grown) + 0.6f * beat + flash + Thump * 0.25f);
	}

	/// <summary>A's walls hinge out flat around their bottom edges; its ceiling lifts off; its floor drops at the end.</summary>
	Vector3 FoldAway( Vector3 p, int face, float t )
	{
		if ( Folded <= 0 && t < Beats.Drop ) return p;
		if ( face < 4 )
		{
			var o = Beats.Faces[face];
			var hinge = Centre + o * Beats.Half + Vector3.Down * Beats.Half;
			var spin = Rotation.FromAxis( Vector3.Up.Cross( o ), Folded * 100 );
			return hinge + spin * (p - hinge) + Vector3.Down * 120 * Folded * Folded;
		}
		if ( face == 5 ) return p + Vector3.Up * 500 * Folded * Folded;
		float fall = MathX.Clamp( t - Beats.Drop, 0, 2 );
		return p + Vector3.Down * 900 * fall * fall;
	}

	Vector3 Shape( Vector3 q, int face, float t )
	{
		var p = Centre + q * Half;
		if ( IsA ) return FoldAway( p, face, t );
		if ( face == 4 ) p.z -= Well( p, Shown );
		return p;
	}

	static float Shown => (Time.TickAlpha - 1) * Time.FixedDelta;

	static Vector2 FaceUv( Vector3 l, int face )
	{
		var uv = face < 2 ? new Vector2( l.y, l.z ) : face < 4 ? new Vector2( l.x, l.z ) : new Vector2( l.x, l.y );
		return face == 1 || face == 2 || face == 5 ? new Vector2( -uv.x, uv.y ) : uv;
	}

	[Draw]
	VertexOutput Walls( in Vertex v )
	{
		int face = (int)(v.Uv.y + 0.5f);
		float t = Clock + Shown;
		var q = (v.Position - WorldPosition) / MeshHalf;
		var t1 = face < 2 ? Vector3.Left : Vector3.Forward;
		var t2 = face < 4 ? Vector3.Up : Vector3.Left;
		var p = Shape( q, face, t );
		var n = (Shape( q + t1 * 0.004f, face, t ) - p).Cross( Shape( q + t2 * 0.004f, face, t ) - p );
		var inward = IsA && face < 4 ? Rotation.FromAxis( Vector3.Up.Cross( Beats.Faces[face] ), Folded * 100 ) * v.Normal : v.Normal;
		n = n.Normal * MathF.Sign( n.Dot( inward ) );
		var o = Render.Project( p, n );
		// the pixel method gets the wall's own 2D position (undeformed) and its face: uv = (u + 4096 face, v)
		o.Uv = FaceUv( q * Half, face ) + new Vector2( face * 4096, 0 );
		return o;
	}

	/// <summary>
	/// A stencilled serial like the Cube's hatch frames, "ABC 123": three glyphs (textures/glyphs.png: 0-9, then A-Z at
	/// 10..35; -1 = none), a gap, then a three-digit number. `at` is its left end, `height` its cap height (inches).
	/// </summary>
	float Serial( Vector2 uv, Vector2 at, float height, int g0, int g1, int g2, float number )
	{
		float cell = height * 0.75f;
		float x = (uv.x - at.x) / cell;
		float y = (uv.y - at.y) / height;
		if ( x < 0 || x >= 7 || y < 0 || y >= 1 ) return 0;
		int k = (int)x;
		if ( k == 3 ) return 0;
		int g = k == 0 ? g0 : k == 1 ? g1 : k == 2 ? g2 : (int)(number / MathF.Pow( 10, 6 - k )) % 10;
		if ( g < 0 ) return 0;
		float gx = MathX.Fract( x ) * 1.12f - 0.06f;
		if ( gx < 0 || gx > 1 ) return 0;
		return Glyphs.Sample( new Vector2( (g + gx) / 36, 1 - y ) ).r;
	}

	/// <summary>The face's 2D axes in world space, matching FaceUv.</summary>
	static Vector3 UAxis( int face )
	{
		var u = face < 2 ? Vector3.Left : Vector3.Forward;
		return face == 1 || face == 2 || face == 5 ? -u : u;
	}
	static Vector3 VAxis( int face ) => face < 4 ? Vector3.Up : Vector3.Left;

	/// <summary>The panels' relief: each 96 in panel is a raised plate with a bevelled rim, recessed seams between.</summary>
	static float Relief( Vector2 uv )
	{
		var cell = new Vector2( MathX.Fract( uv.x / 96 + 0.5f ), MathX.Fract( uv.y / 96 + 0.5f ) ) - 0.5f;
		float edge = MathF.Max( MathF.Abs( cell.x ), MathF.Abs( cell.y ) );
		return -MathX.SmoothStep( 0.33f, 0.38f, edge ) * 1.2f - MathX.SmoothStep( 0.475f, 0.495f, edge ) * 1.5f;
	}

	[Draw]
	Color Panels( in Surface s )
	{
		int face = (int)MathF.Floor( (s.Uv.x + 2048) / 4096 );
		var uv = s.Uv - new Vector2( face * 4096, 0 );
		float t = Clock + Shown;
		var world = s.Position;

		// the bus's mouth: a round port in the facing walls while the bus is there
		float mouthRim = 0;
		if ( Ported && face == (IsA ? 1 : 0) )
		{
			float off = new Vector2( world.y, world.z - Beats.TubeZ ).Length;
			if ( off < Beats.TubeRadius + 0.5f ) Render.Discard();
			mouthRim = 1 - MathX.SmoothStep( 0, 3, off - Beats.TubeRadius - 1 );
		}
		// A dissolves as it folds (its floor last), burning at the edge
		float burn = 0;
		if ( IsA )
		{
			float gone = face == 4 ? Beats.Ease( Beats.Drop - 0.05f, Beats.Drop + 0.3f, t ) : Beats.Ease( Beats.Fold + 0.05f, Beats.Fold + 0.6f, t );
			float noise = Grime.Sample( uv / 170 ).b * 0.7f + Grime.Sample( uv / 37 ).a * 0.3f;
			float cut = noise - (gone * 1.2f - 0.1f);
			if ( gone > 0 && cut < 0 ) Render.Discard();
			burn = gone > 0 ? 1 - MathX.SmoothStep( 0, 0.06f, cut ) : 0;
		}

		var glow = Glow( t ).Rgb;
		var grime = Grime.Sample( uv / 300 );
		var albedo = new Vector3( 0.2f, 0.23f, 0.21f ) * (0.55f + 0.7f * grime.r);
		// seams every 96 in (as the Cube's), widened and dimmed when thinner than a pixel so the big room doesn't shimmer
		float px = MathF.Max( (world - Render.CameraPosition).Length * PixelAngle, 0.01f );
		var cell = new Vector2( MathX.Fract( uv.x / 96 + 0.5f ), MathX.Fract( uv.y / 96 + 0.5f ) ) - 0.5f;
		float edge = MathF.Max( MathF.Abs( cell.x ), MathF.Abs( cell.y ) );
		float w = MathF.Max( 1.4f, px * 1.2f );
		float seam = (1 - MathX.SmoothStep( 0, w, (0.5f - edge) * 96 )) * MathF.Min( 1, 1.4f / w * 1.6f );
		float ew = MathF.Max( 0.9f, px );
		float etch = (1 - MathX.SmoothStep( 0.3f, ew, MathF.Abs( edge - 0.36f ) * 96 )) * MathF.Min( 1, 0.9f / ew );
		float vein = 1 - MathX.SmoothStep( 0, 0.012f, MathF.Abs( Grime.Sample( uv / 110 ).g - 0.5f ) );
		// the relief tilts the normal (fades out where it's finer than a pixel)
		float e = 1.5f, h0 = Relief( uv );
		var slope = new Vector2( Relief( uv + new Vector2( e, 0 ) ) - h0, Relief( uv + new Vector2( 0, e ) ) - h0 ) / e * MathF.Min( 1, 3 / px );
		var normal = (s.Normal - UAxis( face ) * slope.x * 6 - VAxis( face ) * slope.y * 6).Normal;

		// stencilled serials, small, like the Cube's: "CPU 566" by A's mouth; "GPU 121" on B; the big room's back wall
		float text = 0;
		float big = MathX.Clamp( Grown, 0, 1 );
		if ( face == 3 )
		{
			float hgt = IsA ? 13 : 13 + 17 * big;
			var at = IsA ? new Vector2( 30, -Half.z + 62 ) : new Vector2( -Half.x + 70 - 70 * big + big * -230 + big * Half.x, -Half.z + 66 + 90 * big );
			text = IsA ? Serial( uv, at, hgt, 12, 25, 30, 566 ) : Serial( uv, at, hgt, 16, 25, 30, 121 );
		}
		else if ( !IsA && face == 0 )
		{
			float hgt = 13 + 17 * big;
			text = Serial( uv, new Vector2( -60, -Half.z + 58 ), hgt, -1, -1, -1, 416 ) + Serial( uv, new Vector2( -60 + hgt * 4.5f, -Half.z + 58 ), hgt, -1, -1, -1, 255 );
		}

		var light = glow * (seam * 0.6f + etch * 0.2f + vein * 0.1f * (IsA ? 0.3f : 0.5f + 0.5f * Grown) + text * 1.5f);
		light += glow * MathF.Abs( Well( world, Shown ) ) * 0.02f;
		light += new Vector3( 1, 0.5f, 0.2f ) * mouthRim * 2;
		light += new Vector3( 1, 0.45f, 0.12f ) * burn * 8;

		// the big room's ceiling opens four hatches for the pour: discs of light the balls drop out of
		if ( !IsA && face == 5 )
		{
			float open = Beats.Ease( Beats.Pour - 0.3f, Beats.Pour + 0.1f, t );
			for ( int k = 0; k < 4; k++ )
			{
				float d = (world.WithZ( 0 ) - new Vector3( Beats.Hatch( k ), 0 )).Length;
				float rad = Beats.HatchRadius * open;
				if ( d < rad ) { albedo = Vector3.Zero; light = new Vector3( 0.75f, 1, 0.8f ) * 30 * open; }
				light += new Vector3( 0.6f, 1, 0.7f ) * (1 - MathX.SmoothStep( 0, 5, MathF.Abs( d - rad - 6 ) )) * 6 * open;
			}
		}
		albedo *= 1 - 0.6f * seam;
		var lit = s with { Normal = normal, Albedo = albedo, Roughness = 0.25f + 0.45f * grime.r, Metalness = 0.7f, Emissive = light };
		return Lighting.Standard( lit );
	}
}
