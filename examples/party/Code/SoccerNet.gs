using static Sandbox.Gpu.Glsl;

/// <summary>
/// The nets of the pitch's goals: a cloth of string in every goal that has a seat, simulated and drawn here from the
/// Soccer's ledgers and never changing them. A net is a grid of knots, Across by Down, tied to the goal's frame: along
/// its two posts, its crossbar, the two stays that run from the crossbar's ends down to the ground behind, and along
/// the ground: the back slopes from the crossbar down to the ground, and a side fills the triangle between each post
/// and its stay. Every frame each knot falls, sways a little, is drawn back by the strings to its four neighbours
/// (strings pull and never push) in six passes, and is pushed out of the balls, so a ball that drives in balloons the net out behind it, a ripple
/// runs across, and the net swings back and settles round the ball that lies in it. A ball on a post near a net and a
/// goal in it make it shiver.
/// It is drawn as string after the lamps: a view ray is tested against the box of the one or two goals whose eighth
/// of the pitch it crosses, then against the boxes of a net's eighteen pieces, then against the two triangles of each
/// mesh of a piece it can hit; where it passes a cord
/// (three or four to a mesh) the cord is laid over the picture if nothing nearer hides it, lit by the lamps where the
/// goal stands, its top faintly in the seat's colour. The turf under a net is shaded by it. PARTICLES in the effects
/// panel (F1) switches the glitter of the knots and the flash of the cords when a goal goes in; the net always draws.
/// </summary>
[Title( "Soccer nets" ), Category( "Party" ), Icon( "grid_4x4" ), Order( 99 )]
public sealed class SoccerNet : GpuComponent
{
	public const int Goals = Party.Max, Side = 4, Back = 10, Across = 2 * Side + Back + 1, Down = 10, Knots = Across * Down, Points = Goals * Knots;
	public const int PieceWide = 6, PieceTall = 3, Pieces = PieceWide * PieceTall, Boxes = Goals * Pieces, Orbs = Soccer.Balls + 1;
	public const float Mouth = Soccer.Mouth, High = Soccer.High, Deep = Soccer.Deep, Radius = Soccer.BallRadius + 0.1f;
	static readonly Vector3 RoomLo = new Vector3( -Mouth - 1f, -0.05f, -0.9f );
	static readonly Vector3 RoomHi = new Vector3( Mouth + 1f, High + 0.9f, Deep + 1.2f );
	static readonly Vector3 String = new Vector3( 0.93f, 0.94f, 0.96f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>How fast a knot falls (metres a second squared).</summary>
	[Property, Range( 0f, 20f )] public float Gravity { get; set; } = 9.8f;
	/// <summary>How much longer than its mesh a string is: a slack net hangs and balloons.</summary>
	[Property, Range( 1f, 1.1f )] public float Slack { get; set; } = 1.03f;
	/// <summary>How fast a swinging net comes to rest (a second).</summary>
	[Property, Range( 0f, 8f )] public float Damping { get; set; } = 1.6f;
	/// <summary>How hard the air moves a net that nothing touches (metres a second squared).</summary>
	[Property, Range( 0f, 3f )] public float Sway { get; set; } = 0.5f;
	/// <summary>Half a cord's thickness (metres).</summary>
	[Property, Range( 0.004f, 0.04f )] public float Cord { get; set; } = 0.012f;
	/// <summary>The least a cord fades to where it is thinner than a pixel.</summary>
	[Property, Range( 0f, 1f )] public float Faint { get; set; } = 0.42f;
	/// <summary>The net's own light where no lamp reaches, and how much of the lamps' it takes.</summary>
	[Property, Range( 0f, 2f )] public float Ambient { get; set; } = 0.62f;
	[Property, Range( 0f, 2f )] public float Lamps { get; set; } = 0.3f;
	/// <summary>How dark the turf under a net is.</summary>
	[Property, Range( 0f, 1f )] public float Shadow { get; set; } = 0.3f;
	/// <summary>For pictures: every this many seconds a phantom ball, drawn as a plain ball, is fired into TestGoal's net (0: none).</summary>
	[Property] public float TestShot { get; set; }
	/// <summary>For pictures: the seat whose net the phantom ball is fired into or held in.</summary>
	[Property] public int TestGoal { get; set; }
	/// <summary>For pictures: how fast the phantom ball is fired (metres a second).</summary>
	[Property] public float TestSpeed { get; set; } = Soccer.KickSpeed;
	/// <summary>For pictures: where across the mouth the phantom ball goes in, -1 the left post .. 1 the right.</summary>
	[Property] public float TestAcross { get; set; }
	/// <summary>For pictures: how high the phantom ball's middle goes in (metres over the turf).</summary>
	[Property] public float TestHigh { get; set; } = 0.9f;
	/// <summary>For pictures: a phantom ball is held pressed this far into the back of TestGoal's net (metres; 0: none).</summary>
	[Property] public float TestHold { get; set; }
	/// <summary>For pictures: every this many seconds a goal is told in the next seat's net, with no ball (0: none).</summary>
	[Property] public float TestShiver { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Dt;
	[Local] public float Ground;
	[Local] public bool Resetting;
	[Local] public bool Sparkle;
	[Local] public int PointCount;
	[Local] public int BoxCount;
	[Local] public bool ShotOn;
	[Local] public bool ShotIn;         // the phantom ball has crossed the line
	[Local] public Vector3 ShotAt;      // the phantom ball in its goal's own measures: along the line, over the turf, out through the mouth
	[Local] public Vector3 ShotGo;
	[Buffer( Points )] public Vector4[] At;        // a knot in its goal's own measures: along the line, over the turf, out through the mouth
	[Buffer( Points )] public Vector4[] Go;        // its velocity
	[Buffer( Points )] public Vector4[] Try;       // the knots between two passes of the strings
	[Buffer( Points )] public Vector4[] Alt;
	[Buffer( Boxes )] public Vector4[] BoxLo;      // the box round a piece of a net (three meshes by three)
	[Buffer( Boxes )] public Vector4[] BoxHi;
	[Buffer( Goals )] public Vector4[] GoalLo;     // the box round a whole net
	[Buffer( Goals )] public Vector4[] GoalHi;
	[Buffer( Goals )] public Vector4[] Axis;       // the way out through a goal (x, z), 1 = its seat is in the round
	[Buffer( Goals )] public Vector4[] Lit;        // the light on a net (rgb)
	[Buffer( Goals )] public Vector4[] Jolt;       // this frame's shiver: where (along, out), how hard (metres a second), how far it reaches (0: the whole net)
	[Buffer( Goals )] public float[] Scored;       // Clock of the last goal in a net
	[Buffer( Orbs )] public Vector4[] Orb;         // a ball: x, its middle's height over the turf, z, its radius (0: none)
	[Buffer( Orbs )] public Vector4[] OrbWas;      // where it was a frame ago
	[Buffer( Goals * Orbs )] public Vector4[] OrbAt;     // a ball in a goal's own measures, its radius (0: not near)
	[Buffer( Goals * Orbs )] public Vector4[] OrbFrom;

	protected override bool ShouldDraw() => Live;

	static Vector3 Xyz( Vector4 v ) => new Vector3( v.x, v.y, v.z );
	/// <summary>The seat whose goal stands on an eighth of the pitch.</summary>
	static int SeatOn( int e ) => e == 0 ? 0 : e == 4 ? 1 : e == 2 ? 2 : e == 6 ? 3 : e == 1 ? 4 : e == 5 ? 5 : e == 3 ? 6 : 7;
	static int EighthAt( Vector2 p ) => (int)floor( atan( p.x, p.y ) / 0.7853982f + 8.5f ) % 8;
	static float Hash( Vector2 p )
	{
		var q = fract( new Vector3( p.x, p.y, p.x ) * 0.1031f );
		q += dot( q, new Vector3( q.y, q.z, q.x ) + 33.33f );
		return fract( (q.x + q.y) * q.z );
	}
	/// <summary>Where knot (i, j) hangs in a still, taut net: columns run from the left side's ground edge up to its stay, across the back and down the right side; rows from the posts and crossbar down the back to the ground.</summary>
	public static Vector3 Rest( int i, int j )
	{
		float fall = j / (float)(Down - 1), d = Deep * fall, y = High * (1f - fall);
		if ( i < Side ) return new Vector3( -Mouth, y * i / Side, d );
		if ( i > Side + Back ) return new Vector3( Mouth, y * (Across - 1 - i) / Side, d );
		return new Vector3( -Mouth + 2f * Mouth * (i - Side) / Back, y, d );
	}
	public static bool Pinned( int i, int j ) => i == 0 || i == Across - 1 || j == 0 || j == Down - 1 || i == Side || i == Side + Back;
	/// <summary>A place on the pitch in goal k's own measures.</summary>
	static Vector3 Into( int k, Vector3 world, float ground )
	{
		var o = Soccer.Out( k );
		var rel = new Vector2( world.x, world.z ) - o * Soccer.Apothem;
		return new Vector3( rel.x * o.y - rel.y * o.x, world.y - ground, dot( rel, o ) );
	}
	static Vector2 OnPitch( int k, float along, float beyond )
	{
		var o = Soccer.Out( k );
		return o * (Soccer.Apothem + beyond) + new Vector2( o.y, -o.x ) * along;
	}
	/// <summary>How deep the middle of a ball at a height is when it meets the back of a still net.</summary>
	static float Meets( float y ) => Deep * (1f - clamp( y / High, 0f, 1f )) - Soccer.BallRadius * 1.3f;

	void Shake( int k, float along, float beyond, float hard, float reach )
	{
		if ( k < 0 || k >= Goals || hard < Jolt[k].z ) return;
		Jolt[k] = new Vector4( along, beyond, hard, reach );
	}

	/// <summary>For pictures: the phantom ball flies, is slowed by the net as the rules slow a ball, falls and lies there.</summary>
	void Phantom( int k, float dt, bool fire )
	{
		float r = Soccer.BallRadius;
		if ( TestHold > 0f )
		{
			float y = max( TestHigh, r );
			ShotOn = true; ShotGo = Vector3.Zero;
			ShotAt = new Vector3( TestAcross * (Mouth - r - 0.2f), y, Meets( y ) + TestHold );
			return;
		}
		if ( fire )
		{
			ShotOn = true; ShotIn = false;
			ShotAt = new Vector3( TestAcross * (Mouth - r - 0.2f), max( TestHigh, r ), -7f );
			ShotGo = new Vector3( 0f, 0f, TestSpeed );
		}
		if ( !ShotOn ) return;
		var p = ShotAt; var v = ShotGo;
		v.y -= 9.8f * dt;
		float sunk = p.z - Meets( p.y );
		if ( sunk > 0f )
		{
			v.z += (-400f * sunk - 28f * v.z) * dt;
			v.x *= exp( -6f * dt ); v.y *= exp( -3f * dt );
		}
		p += v * dt;
		if ( p.y < r ) { p.y = r; v.y = abs( v.y ) * 0.35f; v.x *= exp( -2f * dt ); v.z *= exp( -2f * dt ); }
		if ( p.z > 0f )
		{
			if ( abs( p.x ) > Mouth - r ) { p.x = clamp( p.x, r - Mouth, Mouth - r ); v.x = 0f; }
			if ( p.y > High - r ) { p.y = High - r; v.y = min( v.y, 0f ); }
			if ( !ShotIn ) { ShotIn = true; Scored[k] = Now; Shake( k, p.x, 0f, 1f + 0.05f * length( v ), 0f ); }
		}
		ShotAt = p; ShotGo = v;
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var soccer = Scene.First<Soccer>();
		bool coming = party.IsValid() && party.Floor == Party.Soccer - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool here = party.IsValid() && party.Floor == Party.Soccer && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		bool on = Active && party.IsValid() && party.Started && soccer.IsValid() && soccer.Set && (here || coming);
		if ( !on ) { Live = false; PointCount = 0; BoxCount = 0; return; }
		float dt = clamp( Time.Delta, 1e-3f, 0.034f );
		Now = party.Clock; Dt = dt;
		bool entered = !Live || soccer.Round != Round;
		if ( entered )
		{
			Live = true; Round = soccer.Round; Was = Now - dt; ShotOn = false; ShotIn = false;
			for ( int k = 0; k < Goals; k++ ) Scored[k] = -100f;
		}
		Resetting = entered;
		Ground = Party.Level( Party.Soccer );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff);
		int players = max( party.Players, 1 ), aimed = clamp( TestGoal, 0, Goals - 1 );
		for ( int k = 0; k < Goals; k++ )
		{
			var o = Soccer.Out( k );
			Axis[k] = new Vector4( o.x, o.y, k < party.Players ? 1f : 0f, 0f );
			Jolt[k] = Vector4.Zero;
		}

		for ( int i = 0; i < Soccer.Balls; i++ )
		{
			var ball = soccer.Ball[i]; var go = soccer.BallGo[i];
			bool there = (int)ball.w != Soccer.Away;
			Orb[i] = new Vector4( ball.x, ball.z, ball.y, there ? Radius : 0f );
			OrbWas[i] = new Vector4( ball.x - go.x * dt, ball.z - go.z * dt, ball.y - go.y * dt, 0f );
		}
		bool fire = TestShot > 0f && !entered && (int)floor( Now / TestShot ) != (int)floor( Was / TestShot );
		var before = ShotAt;
		if ( TestShot > 0f || TestHold > 0f ) Phantom( aimed, dt, fire );
		if ( fire || entered ) before = ShotAt;
		var lies = OnPitch( aimed, ShotAt.x, ShotAt.z ); var lay = OnPitch( aimed, before.x, before.z );
		Orb[Soccer.Balls] = new Vector4( lies.x, ShotAt.y, lies.y, ShotOn ? Radius : 0f );
		OrbWas[Soccer.Balls] = new Vector4( lay.x, before.y, lay.y, 0f );

		for ( int e = 0; e < Soccer.Events; e++ )
		{
			var ev = soccer.Event[e]; var about = soccer.EventIs[e];
			int what = (int)floor( ev.w + 0.5f );
			if ( ev.z <= Was || ev.z > Now || entered ) continue;
			if ( what == Soccer.Goal || what == Soccer.OwnGoal )
			{
				int k = clamp( (int)floor( about.z + 0.5f ), 0, Goals - 1 );
				Scored[k] = Now;
				Shake( k, 0f, 0f, clamp( 1f + 0.05f * about.w, 1f, 2.2f ), 0f );
			}
			if ( what != Soccer.Post ) continue;
			for ( int k = 0; k < Goals; k++ )
			{
				var q = Into( k, new Vector3( ev.x, Ground, ev.y ), Ground );
				if ( abs( q.x ) < Mouth + 1.2f && q.z > -1.2f && q.z < Deep + 1f ) Shake( k, q.x, q.z, clamp( 1.2f + 0.08f * about.w, 1.2f, 3f ), 1.8f );
			}
		}
		if ( TestShiver > 0f && !entered && (int)floor( Now / TestShiver ) != (int)floor( Was / TestShiver ) )
		{
			int k = (int)floor( Now / TestShiver ) % players;
			Scored[k] = Now;
			Shake( k, 0f, 0f, 2f, 0f );
		}

		for ( int k = 0; k < Goals; k++ )
			for ( int i = 0; i < Orbs; i++ )
			{
				var q = Into( k, Xyz( Orb[i] ), 0f ); var w = Into( k, Xyz( OrbWas[i] ), 0f );
				bool near = Orb[i].w > 0f && abs( q.x ) < Mouth + 2.5f && q.z > -2.5f && q.z < Deep + 2.5f && q.y < High + 2.5f;
				OrbAt[k * Orbs + i] = new Vector4( q, near ? Orb[i].w : 0f );
				OrbFrom[k * Orbs + i] = new Vector4( w, 0f );
			}
		PointCount = Points; BoxCount = Boxes;
		Was = Now;
	}

	/// <summary>Where a knot would be at the frame's end if no string held it: fallen, swayed by the air, shaken by this frame's shiver.</summary>
	Vector3 Loose( int n, int k, int i, int j )
	{
		if ( Pinned( i, j ) ) return Rest( i, j );
		var p = Xyz( At[n] ); var v = Xyz( Go[n] );
		v.y -= Gravity * Dt;
		v.z += Sway * Dt * sin( Now * 1.3f + p.x * 0.8f + k * 2.1f ) * sin( Now * 0.73f + p.y * 1.1f + k );
		var jolt = Jolt[k];
		if ( jolt.z > 0f )
		{
			var off = new Vector2( p.x - jolt.x, p.z - jolt.y );
			float much = jolt.w > 0f ? exp( -dot( off, off ) / (jolt.w * jolt.w) ) : 1f;
			v += new Vector3( 0.25f, 0.2f, 1f ) * (jolt.z * much * sin( i * 2.1f + j * 1.3f + Now * 40f ));
		}
		return p + v * Dt;
	}

	Vector3 Knot( int pass, int n, int k, int i, int j ) => pass == 0 ? Loose( n, k, i, j ) : pass == 1 ? Xyz( Alt[n] ) : Xyz( Try[n] );

	/// <summary>How far the string to a neighbour draws a knot, and 1 if it is taut.</summary>
	Vector4 Tug( int pass, Vector3 p, Vector3 home, int k, int i, int j )
	{
		var delta = Knot( pass, k * Knots + j * Across + i, k, i, j ) - p;
		float span = length( delta ), most = length( Rest( i, j ) - home ) * Slack;
		if ( span <= most || span < 1e-5f ) return Vector4.Zero;
		return new Vector4( delta * ((1f - most / span) * (Pinned( i, j ) ? 1f : 0.5f)), 1f );
	}

	/// <summary>A knot out of the balls: out of one it is in, and in front of one that passed over it this frame.</summary>
	Vector3 Clear( Vector3 p, int k )
	{
		for ( int o = 0; o < Orbs; o++ )
		{
			var ball = OrbAt[k * Orbs + o];
			if ( ball.w <= 0f ) continue;
			var c = Xyz( ball ); var from = Xyz( OrbFrom[k * Orbs + o] );
			var run = c - from;
			float went = length( run );
			var way = went > 1e-4f ? run / went : Vector3.Zero;
			var off = p - c;
			if ( dot( off, off ) < ball.w * ball.w ) { p = c + normalize( off + way * (0.8f * min( went, ball.w )) + new Vector3( 0f, 1e-4f, 0f ) ) * ball.w; continue; }
			if ( went <= 1e-4f ) continue;
			float s = clamp( dot( p - from, run ) / (went * went), 0f, 1f );
			var aside = p - (from + run * s);
			if ( s < 1f && dot( aside, aside ) < ball.w * ball.w ) p = c + normalize( aside + way * (0.35f * ball.w) ) * ball.w;
		}
		return p;
	}

	/// <summary>A knot after one pass of the strings: drawn to its four neighbours, out of the balls, on the turf.</summary>
	Vector3 Drawn( int pass, int n, int k, int i, int j )
	{
		var home = Rest( i, j );
		if ( Resetting || Pinned( i, j ) ) return home;
		var p = Knot( pass, n, k, i, j );
		var pull = Tug( pass, p, home, k, i - 1, j ) + Tug( pass, p, home, k, i + 1, j ) + Tug( pass, p, home, k, i, j - 1 ) + Tug( pass, p, home, k, i, j + 1 );
		if ( pull.w > 0.5f ) p += Xyz( pull ) * (pull.w > 1.5f ? 1.3f / pull.w : 1f);
		p = Clear( p, k );
		return clamp( p, RoomLo + new Vector3( 0.05f, 0.07f, 0.05f ), RoomHi - new Vector3( 0.05f, 0.05f, 0.05f ) );
	}

	[Kernel( Stage = KernelStage.Frame, Threads = Points, Local = 64, Count = nameof( PointCount ) )]
	void Pull( uint id )
	{
		int n = (int)id, k = n / Knots, i = n % Across, j = (n % Knots) / Across;
		if ( Axis[k].z < 0.5f ) return;
		Alt[n] = new Vector4( Drawn( 0, n, k, i, j ), 0f );
	}

	[Kernel( Stage = KernelStage.Frame, Threads = Points, Local = 64, Count = nameof( PointCount ) )]
	void Tighten( uint id )
	{
		int n = (int)id, k = n / Knots, i = n % Across, j = (n % Knots) / Across;
		if ( Axis[k].z < 0.5f ) return;
		Try[n] = new Vector4( Drawn( 1, n, k, i, j ), 0f );
	}

	[Kernel( Stage = KernelStage.Frame, Threads = Points, Local = 64, Count = nameof( PointCount ) )]
	void Tauten( uint id )
	{
		int n = (int)id, k = n / Knots, i = n % Across, j = (n % Knots) / Across;
		if ( Axis[k].z < 0.5f ) return;
		Alt[n] = new Vector4( Drawn( 2, n, k, i, j ), 0f );
	}

	[Kernel( Stage = KernelStage.Frame, Threads = Points, Local = 64, Count = nameof( PointCount ) )]
	void Strain( uint id )
	{
		int n = (int)id, k = n / Knots, i = n % Across, j = (n % Knots) / Across;
		if ( Axis[k].z < 0.5f ) return;
		Try[n] = new Vector4( Drawn( 1, n, k, i, j ), 0f );
	}

	[Kernel( Stage = KernelStage.Frame, Threads = Points, Local = 64, Count = nameof( PointCount ) )]
	void Brace( uint id )
	{
		int n = (int)id, k = n / Knots, i = n % Across, j = (n % Knots) / Across;
		if ( Axis[k].z < 0.5f ) return;
		Alt[n] = new Vector4( Drawn( 2, n, k, i, j ), 0f );
	}

	[Kernel( Stage = KernelStage.Frame, Threads = Points, Local = 64, Count = nameof( PointCount ) )]
	void Settle( uint id )
	{
		int n = (int)id, k = n / Knots, i = n % Across, j = (n % Knots) / Across;
		if ( Axis[k].z < 0.5f ) return;
		var p = Drawn( 1, n, k, i, j );
		var v = Resetting ? Vector3.Zero : (p - Xyz( At[n] )) / Dt * exp( -Damping * Dt );
		float fast = length( v );
		if ( fast > 25f ) v *= 25f / fast;
		At[n] = new Vector4( p, 0f );
		Go[n] = new Vector4( v, 0f );
	}

	/// <summary>The lamps' light where a goal stands, from every side.</summary>
	Vector3 Lamplight( int k )
	{
		var light = new Vector3( Ambient, Ambient, Ambient );
		var lights = Scene.First<SyntyLights>();
		var fx = Scene.First<SyntyEffects>();
		if ( !lights.IsValid() || !lights.GridReady || (fx.IsValid() && fx.LampsOff) ) return light;
		var mid = OnPitch( k, 0f, Deep * 0.5f );
		var p = new Vector3( mid.x, Ground + High * 0.6f, mid.y );
		var c = floor( (mid - lights.GridOrigin) / SyntyLights.Cell );
		if ( c.x < 0f || c.y < 0f || c.x >= SyntyLights.Cells || c.y >= SyntyLights.Cells ) return light;
		int cell = (int)c.y * SyntyLights.Cells + (int)c.x;
		int count = min( lights.CellCount[cell], SyntyLights.Slots ), first = cell * SyntyLights.Slots;
		for ( int i = 0; i < Loop.Rolled( SyntyLights.Slots ); i++ )
		{
			if ( i >= count ) break;
			var lamp = lights.CellLamp[first + i];
			var delta = Xyz( lamp ) - p;
			float d2 = dot( delta, delta ), radius = max( lamp.w, 0.1f );
			if ( d2 >= radius * radius ) continue;
			var cone = lights.CellCone[first + i];
			float spot = cone.w > 0f ? smoothstep( cone.w, mix( cone.w, 1f, 0.3f ), dot( delta / sqrt( max( d2, 1e-6f ) ) * -1f, Xyz( cone ) ) ) : 1f;
			float window = 1f - d2 / (radius * radius);
			var tint = lights.CellTint[first + i];
			light += Xyz( tint ) * (tint.w * window * window * spot * Lamps);
		}
		return light * min( 1f, 1.5f / max( max( light.x, light.y ), max( light.z, 1e-3f ) ) );
	}

	[Kernel( Stage = KernelStage.Frame, Threads = Boxes, Local = 16, Count = nameof( BoxCount ) )]
	void Bound( uint id )
	{
		int b = (int)id % Pieces, k = (int)id / Pieces;
		if ( Axis[k].z < 0.5f ) return;
		int first = k * Knots + (b / PieceWide) * 3 * Across + (b % PieceWide) * 3;
		var lo = Xyz( At[first] ); var hi = lo;
		for ( int j = 0; j < 4; j++ )
			for ( int i = 0; i < 4; i++ )
			{
				var p = Xyz( At[first + j * Across + i] );
				lo = min( lo, p ); hi = max( hi, p );
			}
		BoxLo[(int)id] = new Vector4( lo - 0.01f, 0f );
		BoxHi[(int)id] = new Vector4( hi + 0.01f, 0f );
		if ( b != 0 ) return;
		Lit[k] = new Vector4( Lamplight( k ), 0f );
		lo = Xyz( At[k * Knots] ); hi = lo;
		for ( int n = 1; n < Loop.Rolled( Knots ); n++ )
		{
			var p = Xyz( At[k * Knots + n] );
			lo = min( lo, p ); hi = max( hi, p );
		}
		GoalLo[k] = new Vector4( lo - 0.02f, 0f );
		GoalHi[k] = new Vector4( hi + 0.02f, 0f );
	}

	/// <summary>Where a ray is inside a box: from how far along it, to how far.</summary>
	static Vector2 Within( Vector3 from, Vector3 inv, Vector3 lo, Vector3 hi )
	{
		var a = (lo - from) * inv; var b = (hi - from) * inv;
		var near = min( a, b ); var far = max( a, b );
		return new Vector2( max( max( near.x, near.y ), near.z ), min( min( far.x, far.y ), far.z ) );
	}

	/// <summary>Where a ray meets a triangle: how far along the ray, and how far along the triangle's two sides from a.</summary>
	static bool Meet( Vector3 from, Vector3 dir, Vector3 a, Vector3 b, Vector3 c, out Vector3 hit )
	{
		hit = Vector3.Zero;
		var ab = b - a; var ac = c - a;
		var h = cross( dir, ac );
		float det = dot( ab, h );
		if ( abs( det ) < 1e-7f ) return false;
		var s = from - a;
		float u = dot( s, h ) / det;
		if ( u < 0f || u > 1f ) return false;
		var q = cross( s, ab );
		float v = dot( dir, q ) / det;
		if ( v < 0f || u + v > 1f ) return false;
		hit = new Vector3( dot( ac, q ) / det, u, v );
		return hit.x > 0f;
	}

	/// <summary>The cords of a mesh where a ray meets it `far` along: `fu`, `fv` across and down the mesh between knots (i, j) .. (i + 1, j + 1), whose sides are `wide` and `tall` there.</summary>
	Vector3 Strung( Vector3 col, int k, int i, int j, float fu, float fv, float wide, float tall, float far, float facing, float pixel, Vector3 tint )
	{
		int cords = i < Side || i >= Side + Back ? 4 : 3;
		float xu = fract( fu * cords ), xv = fract( fv * 3f );
		float du = min( xu, 1f - xu ) / cords * wide, dv = min( xv, 1f - xv ) / 3f * tall;
		float foot = 0.55f * pixel * far / max( facing, 0.3f ), thick = max( Cord, foot );
		float cover = (1f - smoothstep( 0.6f * thick, 1.3f * thick, min( du, dv ) )) * clamp( Cord / foot, Faint, 1f );
		if ( cover <= 0.002f ) return col;
		var paint = String * Xyz( Lit[k] ) * (0.86f + 0.14f * facing);
		paint = mix( paint, tint * Xyz( Lit[k] ) * 1.15f, 0.4f * (1f - smoothstep( 0.3f, 2.2f, j + fv )) );
		float age = Now - Scored[k];
		if ( Sparkle && age >= 0f && age < 1.1f )
		{
			float fade = 1f - age / 1.1f, knot = 1f - smoothstep( 1.5f * thick, 3.5f * thick, max( du, dv ) );
			var cell = new Vector2( floor( (i + fu) * cords + 0.5f ), floor( (j + fv) * 3f + 0.5f ) + 57f * k );
			float wave = exp( -8f * abs( (j + fv) / (Down - 1f) - age * 2.2f ) );
			paint += mix( tint, new Vector3( 1f, 1f, 1f ), 0.5f ) * (fade * (0.5f * exp( -age * 5f ) + 0.9f * wave + 2.5f * knot * step( 0.72f, Hash( cell + floor( Now * 16f ) * 7.3f ) )));
		}
		return mix( col, paint, cover );
	}

	/// <summary>Goal k's net over the picture along a ray given in the goal's own measures.</summary>
	Vector3 Net( Vector3 col, Vector3 from, Vector3 dir, int k, float depth, float pixel, Vector3 tint )
	{
		var inv = new Vector3( 1f / (abs( dir.x ) < 1e-5f ? 1e-5f : dir.x), 1f / (abs( dir.y ) < 1e-5f ? 1e-5f : dir.y), 1f / (abs( dir.z ) < 1e-5f ? 1e-5f : dir.z) );
		var room = Within( from, inv, Xyz( GoalLo[k] ), Xyz( GoalHi[k] ) );
		if ( room.y <= max( room.x, 0f ) || room.x >= depth ) return col;
		for ( int b = 0; b < Loop.Rolled( Pieces ); b++ )
		{
			var box = Within( from, inv, Xyz( BoxLo[k * Pieces + b] ), Xyz( BoxHi[k * Pieces + b] ) );
			if ( box.y <= max( box.x, 0f ) || box.x >= depth ) continue;
			int left = (b % PieceWide) * 3, top = (b / PieceWide) * 3;
			for ( int m = 0; m < Loop.Rolled( 9 ); m++ )
			{
				int i = left + m % 3, j = top + m / 3, n = k * Knots + j * Across + i;
				var p00 = Xyz( At[n] ); var p10 = Xyz( At[n + 1] ); var p01 = Xyz( At[n + Across] ); var p11 = Xyz( At[n + Across + 1] );
				var mesh = Within( from, inv, min( min( p00, p10 ), min( p01, p11 ) ), max( max( p00, p10 ), max( p01, p11 ) ) );
				if ( mesh.y < max( mesh.x, 0f ) || mesh.x >= depth ) continue;
				Vector3 hit;
				float fu = 0f, fv = 0f, far = -1f, facing = 1f;
				if ( Meet( from, dir, p00, p10, p11, out hit ) ) { far = hit.x; fu = hit.y + hit.z; fv = hit.z; facing = abs( dot( normalize( cross( p10 - p00, p11 - p00 ) ), dir ) ); }
				else if ( Meet( from, dir, p00, p11, p01, out hit ) ) { far = hit.x; fu = hit.y; fv = hit.y + hit.z; facing = abs( dot( normalize( cross( p11 - p00, p01 - p00 ) ), dir ) ); }
				if ( far <= 0f || far >= depth ) continue;
				col = Strung( col, k, i, j, fu, fv, mix( length( p10 - p00 ), length( p11 - p01 ), fv ), mix( length( p01 - p00 ), length( p11 - p10 ), fu ), far, facing, pixel, tint );
			}
		}
		return col;
	}

	/// <summary>The shade of a goal's net on the turf under it, a place given along the line and out of the mouth.</summary>
	float Shaded( float along, float beyond )
	{
		float under = (1f - smoothstep( Mouth - 0.1f, Mouth + 0.3f, abs( along ) )) * smoothstep( -0.25f, 0.2f, beyond ) * (1f - smoothstep( Deep - 0.1f, Deep + 0.35f, beyond ));
		if ( under <= 0f ) return 0f;
		float xu = fract( (along + Mouth) / (2f * Mouth) * Back * 3f ), xv = fract( clamp( beyond, 0f, Deep ) / Deep * (Down - 1) * 3f );
		float line = 1f - smoothstep( 0.1f, 0.3f, min( min( xu, 1f - xu ), min( xv, 1f - xv ) ) );
		return under * Shadow * (0.45f + 0.55f * line);
	}

	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		var party = Scene.First<Party>();
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		float pixel = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y;
		var col = px.Color.Rgb;
		float low = (Ground + RoomLo.y - eye.y) / (abs( rd.y ) < 1e-5f ? 1e-5f : rd.y), high = (Ground + RoomHi.y - eye.y) / (abs( rd.y ) < 1e-5f ? 1e-5f : rd.y);
		float enters = max( min( low, high ), 0f ), leaves = min( max( low, high ), depth );
		if ( leaves <= enters ) return px.Color;
		var a = new Vector2( eye.x + rd.x * enters, eye.z + rd.z * enters ); var b = new Vector2( eye.x + rd.x * leaves, eye.z + rd.z * leaves );
		float inside = Soccer.Apothem - 1f;
		if ( max( dot( a, a ), dot( b, b ) ) < inside * inside ) return px.Color;
		bool every = dot( b - a, b - a ) > 36f;
		int first = SeatOn( EighthAt( a ) ), second = SeatOn( EighthAt( b ) );
		var end = eye + rd * depth;
		bool turf = depth < 1e5f && abs( end.y - Ground ) < 0.08f;
		if ( ShotOn )
		{
			var ball = Orb[Soccer.Balls];
			var hub = new Vector3( ball.x, Ground + ball.y, ball.z ) - eye;
			float along = dot( hub, rd ), root = Soccer.BallRadius * Soccer.BallRadius - dot( hub, hub ) + along * along;
			if ( root > 0f && along - sqrt( root ) > 0f && along - sqrt( root ) < depth )
			{
				depth = along - sqrt( root ); turf = false;
				var n = (rd * depth - hub) / Soccer.BallRadius;
				col = mix( new Vector3( 0.9f, 0.9f, 0.88f ), new Vector3( 0.05f, 0.05f, 0.06f ), step( 0.55f, sin( n.x * 7f ) * sin( n.y * 7f ) * sin( n.z * 7f ) + 0.5f ) ) * (0.55f + 0.45f * n.y);
			}
		}
		for ( int k = 0; k < Loop.Rolled( Goals ); k++ )
		{
			if ( !every && k != first && k != second ) continue;
			var axis = Axis[k];
			if ( axis.z < 0.5f ) continue;
			var o = new Vector2( axis.x, axis.y );
			var rel = new Vector2( eye.x, eye.z ) - o * Soccer.Apothem;
			var from = new Vector3( rel.x * o.y - rel.y * o.x, eye.y - Ground, dot( rel, o ) );
			var dir = new Vector3( rd.x * o.y - rd.z * o.x, rd.y, rd.x * o.x + rd.z * o.y );
			if ( turf )
			{
				var lies = from + dir * depth;
				col *= 1f - Shaded( lies.x, lies.z );
			}
			var tint = party.Tint[k];
			col = Net( col, from, dir, k, depth, pixel, Xyz( tint ) );
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
