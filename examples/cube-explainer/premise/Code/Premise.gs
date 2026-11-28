/// <summary>
/// The premise, directed on the GPU: "Most engines run the game on the CPU, and mail every frame to the GPU. The mail
/// is slow. So we skipped the mail. The whole game lives on the GPU." Its clock (Beats) drives the bus between the
/// rooms (stop-and-go, a packet that sticks, the glass that cracks and breaks), the camera's one long move, the lights,
/// the lens (a screen pass: glass, the Cube lattice in the fog, light shafts, depth of field, the film) and the sound.
/// The rooms (Chamber), balls (Ball) and shards (Shard) read the same clock.
/// </summary>
[Title( "Premise" ), Category( "Cube explainer" ), Icon( "movie" ), Order( -10 )]
public sealed class Premise : GpuComponent
{
	[State] public float Clock = -Beats.Preroll;
	[State] public float Crack;          // 0..1: the bus's glass cracking from the stuck packet
	[State] public float Thump;          // the big room's impacts (copied from room B)
	[State] public int LetOut = -1;      // the body let through the end stop (chosen once per surge / dribble)
	[State] public int LetOutFor = -1;   // 0 = the surge, 1 = the dribble
	[Local] public float PixelAngle = 0.001f;
	[Local, Size( 2 )] Vector3[] boxCentre;
	[Local, Size( 2 )] Vector3[] boxHalf;
	[Local] float foldA;
	[Local] float grownB;
	[Local] float focus = 300;
	[Local] float now;

	protected override void OnFixedUpdate()
	{
		Clock += Time.Delta;
		Crack = Beats.Ease( Beats.Strain, Beats.Hold + 0.4f, Clock );
		foreach ( var c in Scene.All<Chamber>() )
			if ( c.Which == 1 ) Thump = c.Thump;
	}

	/// <summary>The bus moves in lurches, like batches of mail: go for half a second, wait, go; with a hiccup.</summary>
	static float Lurch( float t )
	{
		if ( t >= Beats.Hiccup && t < Beats.HiccupEnd ) return 0;
		if ( t >= Beats.Hold ) return 0;
		float f = MathX.Fract( t * 1.15f );
		return MathX.SmoothStep( 0, 0.1f, f ) * (1 - MathX.SmoothStep( 0.5f, 0.62f, f ));
	}

	/// <summary>
	/// The bus, inside the GPU solver. It's packed solid: the queue only lurches forward a little at a time, bunching up
	/// as each stop runs back down it, against an end stop at the GPU end. Now and then the front ball is let through:
	/// once it pops out too fast and rolls back in (Chamber B's floor tips it back), later one ball finally dribbles out.
	/// From Stall on nothing moves at all; then the glass strains, cracks and (Break) gives way.
	/// </summary>
	protected override void OnPhysicsStep()
	{
		if ( Clock >= Beats.Break ) return;   // no bus any more: the big room has everything
		float h = PhysicsStep.Delta;
		bool jammed = Clock >= Beats.Stall || Clock < 0;
		bool held = Clock >= Beats.Hold;
		bool surge = Clock >= Beats.Surge && Clock < Beats.Surge + 0.28f;
		bool dribble = Clock >= Beats.Dribble && Clock < Beats.Hold;
		float strain = Beats.Ease( Beats.Strain - 0.3f, Beats.Hold, Clock ) * (held ? 0.35f : 1);
		// the front of the queue
		int lead = -1;
		float front = -1e9f;
		for ( int i = 0; i < PhysicsStep.BodyCount; i++ )
		{
			var b = PhysicsStep.Body( i );
			var p = b.Position;
			if ( b.Mass <= 0 || b.Rigidbody.IsBox || p.x <= Beats.TubeFrom || p.x >= Beats.TubeTo ) continue;
			if ( MathF.Abs( p.y ) > 20 || MathF.Abs( p.z - Beats.TubeZ ) > 20 ) continue;
			if ( p.x > front ) { front = p.x; lead = i; }
		}
		// one ball, and only one, gets let out each time
		int phase = surge ? 0 : dribble ? 1 : -1;
		if ( phase >= 0 && LetOutFor != phase ) { LetOut = lead; LetOutFor = phase; }
		for ( int i = 0; i < PhysicsStep.BodyCount; i++ )
		{
			var body = PhysicsStep.Body( i );
			var q = body.Position;
			if ( body.Mass <= 0 || body.Rigidbody.IsBox ) continue;
			if ( q.x <= Beats.TubeFrom || q.x >= Beats.TubeTo || MathF.Abs( q.z ) > 3000 ) continue;
			float r = body.Radius;
			var v = body.Velocity + Vector3.Down * Beats.G * h;
			// the glass holds it on the bus's axis
			var off = new Vector2( q.y, q.z - Beats.TubeZ );
			float d = off.Length, lim = Beats.TubeRadius - r;
			if ( d > lim && d > 0.001f )
			{
				var n = new Vector3( 0, -off.x / d, -off.y / d );
				float into = v.Dot( n );
				if ( into < 0 ) v -= n * into * 1.3f;
				v += n * (d - lim) * 12;
			}
			// the mail: lurches that run back down the queue as a traffic wave (the front stops first, the rest bump into it)
			float target = jammed ? 0 : 80 * Lurch( Clock + (q.x - Beats.TubeFrom) / 380 );
			bool through = i == LetOut && (surge || dribble);
			if ( through && surge ) target = 300;
			if ( through && dribble ) target = 55;
			// the end stop: only the one being let through gets past it
			float stop = Beats.TubeTo - r - 1;
			if ( !through && q.x > stop - 4 ) v.x = MathF.Min( v.x, (stop - q.x) * 12 );
			float grip = held ? 18 : jammed ? 3 : 7;
			v.x += (target - v.x) * MathF.Min( 1, grip * h );
			if ( jammed && Clock > 0 ) v.x += 30 * h * 8;   // the pressure from behind: they keep pushing into the jam
			v += new Vector3( 0, MathF.Sin( Clock * 61 + i * 3 ), MathF.Sin( Clock * 53 + i ) ) * strain * 900 * h;   // the bus shakes before it breaks
			body.Velocity = v;
			body.AngularVelocity = new Vector3( 0, v.x / r, 0 );
		}
	}

	// ------------------------------------------------------------------ the camera: one move

	const int Keys = 10;
	static readonly float[] KeyT = { -2, 0, 2.0f, 3.9f, 5.7f, 6.9f, 7.9f, 8.95f, 13.4f, 16.4f };
	/// <summary>Keys the camera comes to rest on (zero tangent): the held breath before the break.</summary>
	static bool Rest( int i ) => i == 0 || i == 6 || i == Keys - 1;
	static readonly Vector3[] KeyPos =
	{
		new Vector3( -190, -260, -45 ), new Vector3( -185, -252, -48 ), new Vector3( -40, -200, -92 ), new Vector3( 225, -205, -88 ),
		new Vector3( 330, -250, -70 ), new Vector3( 60, -860, 70 ), new Vector3( 52, -800, 58 ), new Vector3( -90, -235, -255 ),
		new Vector3( -35, -125, -262 ), new Vector3( -15, -70, -258 ),
	};
	static readonly Vector3[] KeyAim =
	{
		new Vector3( -300, 0, -118 ), new Vector3( -296, 0, -119 ), new Vector3( -30, 0, -130 ), new Vector3( 300, 0, -132 ),
		new Vector3( 370, 0, -132 ), new Vector3( 0, 0, -105 ), new Vector3( 0, 0, -108 ), new Vector3( 30, 240, -215 ),
		new Vector3( 45, 260, -205 ), new Vector3( 50, 270, -195 ),
	};
	static readonly float[] KeyFov = { 46, 46, 42, 42, 44, 48, 47, 62, 55, 52 };

	static Vector3 Key( bool aim, int i ) => aim ? KeyAim[i] : KeyPos[i];

	static Vector3 Tangent( bool aim, int i )
	{
		if ( Rest( i ) ) return Vector3.Zero;
		int a = Math.Max( i - 1, 0 ), b = Math.Min( i + 1, Keys - 1 );
		return (Key( aim, b ) - Key( aim, a )) / (KeyT[b] - KeyT[a]);
	}

	/// <summary>Cubic Hermite through the keys (tangents from the neighbours): one continuous move.</summary>
	static Vector3 Track( bool aim, float t )
	{
		int i = 0;
		for ( int k = 0; k < Keys - 1; k++ ) if ( t >= KeyT[k] ) i = k;
		float t0 = KeyT[i], t1 = KeyT[i + 1];
		float u = MathX.Clamp( (t - t0) / (t1 - t0), 0, 1 );
		var m0 = Tangent( aim, i ) * (t1 - t0);
		var m1 = Tangent( aim, i + 1 ) * (t1 - t0);
		float u2 = u * u, u3 = u2 * u;
		return Key( aim, i ) * (2 * u3 - 3 * u2 + 1) + m0 * (u3 - 2 * u2 + u) + Key( aim, i + 1 ) * (-2 * u3 + 3 * u2) + m1 * (u3 - u2);
	}

	static float TrackFov( float t )
	{
		int i = 0;
		for ( int k = 0; k < Keys - 1; k++ ) if ( t >= KeyT[k] ) i = k;
		return MathX.Lerp( KeyFov[i], KeyFov[i + 1], MathX.SmoothStep( KeyT[i], KeyT[i + 1], t ) );
	}

	protected override void OnUpdate()
	{
		now = Clock + (Time.TickAlpha - 1) * Time.FixedDelta;
		float t = now;
		var eye = Track( false, t );
		var aim = Track( true, t );
		// the break kicks the camera: a short shake that dies away
		float kick = t > Beats.Break ? MathF.Exp( -(t - Beats.Break) * 6 ) : 0;
		float tremble = Beats.Ease( Beats.Strain, Beats.Hold, t ) * (t < Beats.Break ? 1 : 0);
		eye += new Vector3( MathF.Sin( t * 73 ), 0, MathF.Cos( t * 61 ) ) * (kick * 7 + tremble * 0.5f);
		float fov = TrackFov( t ) - 3 * kick;
		Camera.Set( eye, Rotation.LookAt( (aim - eye).Normal ), fov, 2, 30000 );
		PixelAngle = 2 * MathF.Tan( MathX.DegreeToRadian( fov ) / 2 ) / Glsl.iResolution.y;
		focus = (aim - eye).Length;

		foreach ( var c in Scene.All<Chamber>() )
		{
			int k = c.Which;
			boxCentre[k] = c.Centre;
			boxHalf[k] = c.Half;
			if ( k == 0 ) foldA = c.Folded;
			else grownB = c.Grown;
		}

		// light 2: the stuck packet glows amber, the strain turns it white, the break flashes it out
		var stuckAt = new Vector3( Beats.StuckX, -14, Beats.TubeZ + 6 );
		float stall = Beats.Ease( Beats.Stall, Beats.Stall + 0.3f, t ) * (1 - Beats.Ease( Beats.Unstall, Beats.Unstall + 0.4f, t ));
		float flash = t > Beats.Break ? 6 * MathF.Exp( -(t - Beats.Break) * 9 ) : 0;
		var amber = new Vector3( 1, 0.45f, 0.12f ) * (1.2f * stall + 2.2f * Crack * Crack * (1 + 0.5f * MathF.Sin( t * 40 )));
		Scene.SetLight( 2, stuckAt, new Color( amber + new Vector3( 0.7f, 1, 0.8f ) * (Crack * 1.5f + flash), 1 ), 160 + 500 * flash / 6 );
		// lights 3..6: under the four hatches, the light the pour falls through; 7..8: a low fill that beats
		float open = Beats.Ease( Beats.Pour - 0.3f, Beats.Pour + 0.1f, t );
		float up = Beats.Ease( Beats.Grow, Beats.Grow + 1.2f, t );
		float beat = Beats.Beat( (t - Beats.Grow) * 0.9f );
		float ceiling = Beats.BigCentre.z + Beats.BigHalf.z;
		for ( int k = 0; k < 4; k++ )
			Scene.SetLight( 3 + k, new Vector3( Beats.Hatch( k ), ceiling - 60 ), new Color( new Vector3( 0.7f, 1, 0.75f ) * open * (1.3f + 0.3f * Thump), 1 ), 620 );
		for ( int k = 0; k < 2; k++ )
			Scene.SetLight( 7 + k, Beats.BigCentre + new Vector3( k == 0 ? -380 : 380, 260, -Beats.BigHalf.z + 90 ), new Color( new Vector3( 0.4f, 1, 0.45f ) * up * (0.35f + 0.4f * beat), 1 ), 650 );
	}

	// ------------------------------------------------------------------ the lens

	static float Hash2( Vector2 p ) => MathX.Fract( MathF.Sin( p.Dot( new Vector2( 127.1f, 311.7f ) ) ) * 43758.547f );
	static float Hash3( Vector3 p ) => MathX.Fract( MathF.Sin( p.Dot( new Vector3( 127.1f, 311.7f, 74.7f ) ) ) * 43758.547f );

	/// <summary>Crack lines in the glass around (u, v) on the tube's surface (inches): the edges of a Voronoi tiling.</summary>
	static float Cracks( Vector2 p )
	{
		var cell = new Vector2( MathF.Floor( p.x / 11 ), MathF.Floor( p.y / 11 ) );
		float d1 = 99, d2 = 99;
		for ( int x = -1; x <= 1; x++ )
			for ( int y = -1; y <= 1; y++ )
			{
				var c = cell + new Vector2( x, y );
				var site = (c + new Vector2( Hash2( c ), Hash2( c + 17 ) )) * 11;
				float d = (p - site).Length;
				if ( d < d1 ) { d2 = d1; d1 = d; }
				else if ( d < d2 ) d2 = d;
			}
		return 1 - MathX.SmoothStep( 0.15f, 0.8f, d2 - d1 );
	}

	/// <summary>One glass surface of the bus: a clear tube with a thin highlight, faint rings, its cracks.</summary>
	Vector3 TubeGlass( Vector3 hit, Vector3 dir, float t )
	{
		var n = new Vector3( 0, hit.y, hit.z - Beats.TubeZ ) / Beats.TubeRadius;
		float fres = MathF.Pow( 1 - MathF.Abs( n.Dot( dir ) ), 5 );
		var green = new Vector3( 0.55f, 1, 0.7f );
		float px = MathF.Max( t * PixelAngle, 0.05f );
		float ring = (1 - MathX.SmoothStep( 0.3f, 0.3f + px, (0.5f - MathF.Abs( MathX.Fract( hit.x / 64 ) - 0.5f )) * 64 )) * MathF.Min( 1, 1 / px );
		float top = MathF.Exp( -MathF.Pow( (n.z - 0.9f) * 22, 2 ) );
		var glass = green * (0.006f + 0.6f * fres + 0.12f * ring) + Vector3.One * top * 0.3f;
		// the pressure: the glass round the stuck packet glows amber while it's stuck
		float stuck = Beats.Ease( Beats.Stall, Beats.Stall + 0.3f, now ) * (1 - Beats.Ease( Beats.Unstall, Beats.Unstall + 0.3f, now ));
		glass += new Vector3( 1, 0.45f, 0.12f ) * stuck * MathF.Exp( -MathF.Pow( (hit.x - Beats.StuckX + 8) / 26, 2 ) ) * (0.25f + 0.4f * fres) * (1 + 0.3f * MathF.Sin( now * 30 ));
		if ( Crack > 0 )
		{
			float ang = MathF.Atan2( n.y, n.z ) * Beats.TubeRadius;
			var p = new Vector2( hit.x, ang );
			float reach = (Crack * Crack * 420 + 6) - (p - new Vector2( Beats.StuckX, -8 )).Length;
			float lines = Cracks( p ) * MathX.SmoothStep( -6, 6, reach );
			glass += new Vector3( 0.8f, 1, 0.85f ) * lines * (1.5f + 4 * Crack);
		}
		return glass;
	}

	/// <summary>
	/// A room's near wall, which the mesh doesn't draw from outside: dark glass with the Cube's seams, so the room reads
	/// as a lit glass cell seen through its front. Returns (multiply, add) packed as the tint and the light.
	/// </summary>
	Vector4 RoomPane( Vector3 ro, Vector3 rd, float depth, Vector3 c, Vector3 hf, Vector3 tint, float alpha, ref Vector3 add )
	{
		if ( alpha <= 0 ) return Vector4.One;
		var inv = new Vector3( 1 / rd.x, 1 / rd.y, 1 / rd.z );
		var t0 = (c - hf - ro) * inv;
		var t1 = (c + hf - ro) * inv;
		var lo = Vector3.Min( t0, t1 );
		var hi = Vector3.Max( t0, t1 );
		float tn = MathF.Max( MathF.Max( lo.x, lo.y ), lo.z ), tf = MathF.Min( MathF.Min( hi.x, hi.y ), hi.z );
		if ( tn > tf || tn <= 0 || tn > depth ) return Vector4.One;
		var w = ro + rd * tn - c;
		var l = w.Abs() / hf;
		float e1 = l.x + l.y + l.z - MathF.Max( MathF.Max( l.x, l.y ), l.z ) - MathF.Min( MathF.Min( l.x, l.y ), l.z );
		float px = tn * PixelAngle;
		float edge = 1 - MathX.SmoothStep( 0, MathF.Max( 2, px * 1.5f ) / MathF.Min( MathF.Min( hf.x, hf.y ), hf.z ), 1 - e1 );
		var face = l.x > l.y && l.x > l.z ? new Vector2( w.y, w.z ) : l.y > l.z ? new Vector2( w.x, w.z ) : new Vector2( w.x, w.y );
		var cell = new Vector2( MathX.Fract( face.x / 96 + 0.5f ), MathX.Fract( face.y / 96 + 0.5f ) ) - 0.5f;
		float m = MathF.Max( MathF.Abs( cell.x ), MathF.Abs( cell.y ) );
		float seam = (1 - MathX.SmoothStep( 0, MathF.Max( 1.2f, px ) / 96, 0.5f - m )) * MathF.Min( 1, 1.2f / MathF.Max( 1.2f, px ) );
		float sheen = MathF.Pow( MathX.Clamp( 1 - MathF.Abs( rd.Dot( l.x > l.y && l.x > l.z ? Vector3.Forward : l.y > l.z ? Vector3.Left : Vector3.Up ) ), 0, 1 ), 4 );
		add += tint * alpha * (edge * 0.35f + seam * 0.3f + sheen * 0.06f);
		float k = 1 - alpha * (0.22f + 0.5f * seam);
		return new Vector4( k, k, k, 1 );
	}

	/// <summary>
	/// The rest of the Cube: a lattice of rooms in the dark (416 in apart, some cells empty), far from this scene, seen
	/// only where nothing else is drawn. Each is a dark shell with faint seams and a lit hatch frame in its own colour.
	/// </summary>
	Vector3 Lattice( Vector3 ro, Vector3 rd, float t )
	{
		const float P = 416;
		var cell = new Vector3( MathF.Floor( ro.x / P + 0.5f ), MathF.Floor( ro.y / P + 0.5f ), MathF.Floor( ro.z / P + 0.5f ) );
		var step = new Vector3( rd.x > 0 ? 1 : -1, rd.y > 0 ? 1 : -1, rd.z > 0 ? 1 : -1 );
		var delta = (new Vector3( P, P, P ) / rd).Abs();
		var next = ((cell + step * 0.5f) * P - ro) / rd;
		for ( int i = 0; i < 40; i++ )
		{
			bool near = MathF.Abs( cell.x ) <= 4 && cell.y >= -6 && cell.y <= 4 && MathF.Abs( cell.z ) <= 2;
			if ( !near && Hash3( cell ) < 0.62f )
			{
				var c = cell * P;
				var inv = new Vector3( 1 / rd.x, 1 / rd.y, 1 / rd.z );
				var a = (c - 204 - ro) * inv;
				var b = (c + 204 - ro) * inv;
				var lo = Vector3.Min( a, b );
				var hi = Vector3.Max( a, b );
				float tn = MathF.Max( MathF.Max( lo.x, lo.y ), lo.z ), tf = MathF.Min( MathF.Min( hi.x, hi.y ), hi.z );
				if ( tn < tf && tn > 0 )
				{
					var w = ro + rd * tn - c;
					var l = w.Abs();
					var face = l.x > l.y && l.x > l.z ? new Vector2( w.y, w.z ) : l.y > l.z ? new Vector2( w.x, w.z ) : new Vector2( w.x, w.y );
					float px = tn * PixelAngle;
					var q = new Vector2( MathX.Fract( face.x / 96 + 0.5f ), MathX.Fract( face.y / 96 + 0.5f ) ) - 0.5f;
					float seam = (1 - MathX.SmoothStep( 0, MathF.Max( 1.5f, px ) / 96, 0.5f - MathF.Max( MathF.Abs( q.x ), MathF.Abs( q.y ) ) )) * MathF.Min( 1, 1.5f / MathF.Max( 1.5f, px ) );
					float frame = MathF.Abs( MathF.Max( MathF.Abs( face.x ), MathF.Abs( face.y ) ) - 56 );
					float hatch = (1 - MathX.SmoothStep( 0, MathF.Max( 2, px ), frame )) * MathF.Min( 1, 2 / MathF.Max( 2, px ) );
					float hue = Hash3( cell + 3.1f );
					var tint = hue < 0.5f ? new Vector3( 0.45f, 1, 0.4f ) : hue < 0.7f ? new Vector3( 1, 0.6f, 0.25f ) : hue < 0.85f ? new Vector3( 0.25f, 0.5f, 1 ) : new Vector3( 1, 0.2f, 0.1f );
					float fog = MathF.Exp( -tn / 2200 );
					return tint * (0.01f + seam * 0.13f + hatch * 0.35f) * fog;
				}
			}
			if ( next.x < next.y && next.x < next.z ) { cell.x += step.x; next.x += delta.x; }
			else if ( next.y < next.z ) { cell.y += step.y; next.y += delta.y; }
			else { cell.z += step.z; next.z += delta.z; }
		}
		return Vector3.Zero;
	}

	/// <summary>Light falling through the big room's open hatches: the length of the view ray inside each shaft.</summary>
	Vector3 Shafts( Vector3 ro, Vector3 rd, float depth )
	{
		float open = Beats.Ease( Beats.Pour - 0.3f, Beats.Pour + 0.1f, now );
		if ( open <= 0 ) return Vector3.Zero;
		float ceiling = Beats.BigCentre.z + Beats.BigHalf.z, floor = Beats.BigCentre.z - Beats.BigHalf.z;
		var sum = Vector3.Zero;
		for ( int k = 0; k < 4; k++ )
		{
			var o = new Vector2( ro.x, ro.y ) - Beats.Hatch( k );
			var d = new Vector2( rd.x, rd.y );
			float rad = Beats.HatchRadius * open * 1.15f;
			float a = d.Dot( d ), b = o.Dot( d ), c = o.Dot( o ) - rad * rad;
			float disc = b * b - a * c;
			if ( disc <= 0 || a < 1e-6f ) continue;
			float s = MathF.Sqrt( disc );
			float t0 = MathF.Max( (-b - s) / a, 0 ), t1 = MathF.Min( (-b + s) / a, depth );
			// clip to the room's height
			if ( MathF.Abs( rd.z ) > 1e-5f )
			{
				float za = (ceiling - ro.z) / rd.z, zb = (floor - ro.z) / rd.z;
				t0 = MathF.Max( t0, MathF.Min( za, zb ) );
				t1 = MathF.Min( t1, MathF.Max( za, zb ) );
			}
			if ( t1 <= t0 ) continue;
			float mid = (t0 + t1) / 2;
			var m = ro + rd * mid;
			float height = MathX.Clamp( (m.z - floor) / (ceiling - floor), 0, 1 );
			float dust = 0.75f + 0.25f * MathF.Sin( m.z * 0.05f + now * 1.7f + k ) * MathF.Sin( m.x * 0.07f - now );
			sum += new Vector3( 0.6f, 1, 0.7f ) * ((t1 - t0) / (2 * rad)) * (0.25f + 0.75f * height) * dust;
		}
		return sum * open * 0.16f;
	}

	[Draw( After = Stage.Lighting )]
	Color Lens( in ScreenPixel px )
	{
		float t = now;
		var ro = Render.CameraPosition;
		var rd = px.ViewDir;
		var uv = px.Uv;
		var c = uv - 0.5f;

		// the break: a shockwave ring from where the glass gave way
		float since = t - Beats.Break;
		var origin = Render.WorldToScreen( new Vector3( Beats.StuckX, -Beats.TubeRadius, Beats.TubeZ ) );
		if ( since > 0 && since < 1.2f )
		{
			var toO = uv - origin;
			float wave = MathF.Exp( -MathF.Pow( (toO.Length - since * 1.4f) * 16, 2 ) ) * MathF.Exp( -since * 2.5f );
			uv -= toO.Normal * wave * 0.03f;
		}
		// depth of field in the finale: what's close to the lens goes soft
		float aperture = Beats.Ease( Beats.Break + 0.6f, Beats.Break + 1.4f, t );
		float coc = MathF.Min( 12, MathF.Abs( 1 - focus / MathF.Max( px.Depth, 1 ) ) * 5 ) * aperture;
		var split = c * (0.0022f + 0.012f * (since > 0 ? MathF.Exp( -since * 3 ) : 0) + 0.004f * Crack);
		Vector3 col;
		if ( coc > 0.8f )
		{
			var blurred = Scene.Color.SampleBlur( uv, coc ).Rgb;
			col = new Vector3( Scene.Color.SampleBlur( uv + split, coc ).r, blurred.y, Scene.Color.SampleBlur( uv - split, coc ).b );
		}
		else
			col = new Vector3( Scene.Color.Sample( uv + split ).r, Scene.Color.Sample( uv ).g, Scene.Color.Sample( uv - split ).b );

		// the world past this scene: the Cube's lattice in the fog
		if ( px.Depth > 1e20f ) col += Lattice( ro, rd, t );

		// the bus's glass (front and back surfaces, over whatever is behind them)
		if ( since < 0.02f )
		{
			var o = new Vector2( ro.y, ro.z - Beats.TubeZ );
			var dv = new Vector2( rd.y, rd.z );
			float a = dv.Dot( dv ), b = o.Dot( dv ), cc = o.Dot( o ) - Beats.TubeRadius * Beats.TubeRadius;
			float disc = b * b - a * cc;
			if ( disc > 0 && a > 1e-6f )
			{
				float s = MathF.Sqrt( disc );
				float tn = (-b - s) / a, tf = (-b + s) / a;
				var glass = Vector3.Zero;
				bool inside = false;
				if ( tf > 0 && tf < px.Depth + 1 )
				{
					var hit = ro + rd * tf;
					if ( hit.x > Beats.TubeFrom && hit.x < Beats.TubeTo ) { glass += TubeGlass( hit, rd, tf ) * 0.4f; inside = true; }
				}
				if ( tn > 0 && tn < px.Depth + 1 )
				{
					var hit = ro + rd * tn;
					if ( hit.x > Beats.TubeFrom && hit.x < Beats.TubeTo ) { glass += TubeGlass( hit, rd, tn ); inside = true; }
				}
				if ( inside ) col = col * new Vector3( 0.94f, 0.98f, 0.96f ) + glass;
			}
		}
		// the rooms' near walls: dark glass
		var add = Vector3.Zero;
		float alphaA = 1 - MathX.Clamp( foldA * 3, 0, 1 );
		var kA = RoomPane( ro, rd, px.Depth, boxCentre[0], boxHalf[0], new Vector3( 1, 0.55f, 0.22f ), alphaA * 0.4f, ref add );
		var kB = RoomPane( ro, rd, px.Depth, boxCentre[1], boxHalf[1], new Vector3( 0.5f, 1, 0.45f ), 0.85f, ref add );
		col = col * kA.x * kB.x + add;

		// light shafts through the hatches
		col += Shafts( ro, rd, MathF.Min( px.Depth, 5000 ) );

		// bloom (as the Cube's lens: a broad soft glow, plus the bright things)
		var wide = Vector3.Min( Scene.Color.SampleBlur( px.Uv, 26 ).Rgb, Vector3.One * 2 );
		var mid = Vector3.Min( Scene.Color.SampleBlur( px.Uv, 10 ).Rgb, Vector3.One * 2 );
		col += mid * 0.05f + Vector3.Max( mid - 0.5f, Vector3.Zero ) * 0.3f + Vector3.Max( wide - 0.3f, Vector3.Zero ) * 0.25f;
		// the flash
		if ( since > 0 ) col += new Vector3( 0.7f, 1, 0.8f ) * 1.6f * MathF.Exp( -since * 12 ) * MathF.Exp( -(uv - origin).LengthSquared * 260 );   // a burst of light where it broke
		// film: grain, a faint scanline, vignette (the Cube's)
		float grain = MathX.Fract( MathF.Sin( px.Pixel.Dot( new Vector2( 12.9898f, 78.233f ) ) + t * 91.7f ) * 43758.547f ) - 0.5f;
		col *= 1 + grain * 0.08f;
		col *= 1 - 0.04f * (0.5f + 0.5f * MathF.Sin( px.Pixel.y * 1.6f + t * 30 ));
		col *= 1 - 0.8f * MathX.SmoothStep( 0.3f, 0.8f, c.Length );
		return new Color( col, 1 );
	}

	// ------------------------------------------------------------------ the sound

	protected override Vector2 OnAudio( float t )
	{
		float clock = Clock;
		// room A's old hum, gone with the room
		float cpu = 1 - Beats.Ease( Beats.Fold, Beats.Drop, clock );
		float hum = MathF.Sin( MathF.Tau * Audio.Oscillator( 0, 55 ) ) * 0.05f * cpu;
		// the bus: a chug on every lurch (the mail moving), a strained creak while it's stuck
		bool moving = clock < Beats.Hold && !(clock >= Beats.Hiccup && clock < Beats.HiccupEnd);
		float lurch = MathX.Fract( clock * 1.15f );
		float chug = Audio.Noise() * MathF.Exp( -lurch * 30 ) * 0.22f * (moving ? 1 : 0);
		bool stalled = clock >= Beats.Stall && clock < Beats.Unstall;
		float creak = stalled ? MathF.Sin( MathF.Tau * Audio.Oscillator( 1, 140 + 30 * MathF.Sin( clock * 7 ) ) ) * 0.05f : 0;
		float popped = clock - Beats.Unstall;
		float pop = popped > 0 && popped < 0.3f ? MathF.Sin( MathF.Tau * (300 - 600 * popped) * popped ) * MathF.Exp( -popped * 18 ) * 0.4f : 0;
		// the glass: a whine rising as it cracks, crackles; the held breath; then the break
		float whine = MathF.Sin( MathF.Tau * Audio.Oscillator( 2, 500 + 1500 * Crack * Crack ) ) * 0.035f * Crack * (clock < Beats.Break ? 1 : 0);
		float crackle = Audio.Noise() * (Audio.Noise() > 0.97f - 0.2f * Crack ? 1 : 0) * 0.25f * Crack * (clock < Beats.Hold ? 1 : 0.2f);
		float since = clock - Beats.Break;
		float shatter = 0;
		if ( since > 0 && since < 3 )
		{
			shatter = Audio.Noise() * MathF.Exp( -since * 9 ) * 0.9f;
			for ( int k = 0; k < 8; k++ )
			{
				float start = Beats.Hash( k * 3 ) * 0.9f;
				float a = since - start;
				if ( a > 0 ) shatter += MathF.Sin( MathF.Tau * (2400 + 3800 * Beats.Hash( k * 3 + 1 )) * a ) * MathF.Exp( -a * 7 ) * 0.06f;
			}
			shatter += MathF.Sin( MathF.Tau * (70 - 30 * MathF.Min( since, 1 )) * since ) * MathF.Exp( -since * 1.6f ) * 0.5f;   // the room opening: a deep drop
		}
		// the big room: a low chord, its heartbeat, the pour rumbling on the floor
		float gpu = Beats.Ease( Beats.Grow, Beats.Grow + 1.5f, clock );
		float chord = MathF.Sin( MathF.Tau * Audio.Oscillator( 3, 110 ) ) + 0.5f * MathF.Sin( MathF.Tau * 165 * t ) + 0.3f * MathF.Sin( MathF.Tau * 220.5f * t );
		float beat = Beats.Beat( (clock - Beats.Grow) * 0.9f );
		float rumble = Audio.Noise() * Thump * 0.12f;
		float mono = hum + chug + creak + pop + whine + crackle + shatter + chord * gpu * 0.05f * (1 + beat) + rumble;
		return new Vector2( mono, mono ) * 0.8f;
	}
}
