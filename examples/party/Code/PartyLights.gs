using static Sandbox.Gpu.Glsl;

/// <summary>
/// The lights that move, added to the lit picture after the lamps and only on the storey in play (and the one below
/// it while the floor breaks and everybody falls). The roof: stage spots sweeping from the truss with their beams in
/// the air, the mirror ball's turning sparkles, the dance floor's tiles lighting on the beat. The freezer: a failing
/// tube stuttering, slow bands of cold light across the ice, the glow breathing in the drop. The flood: caustics on
/// everything under the water and their reflection wavering up the walls. The switch is PARTY LIGHTS in the effects
/// panel (F1).
/// </summary>
[Title( "Party lights" ), Category( "Party" ), Icon( "flare" ), Order( 93 )]
public sealed class PartyLights : GpuComponent
{
	public const int Spots = 6;
	const float Pi = 3.14159265f;

	[Property] public bool Active { get; set; } = true;
	[Property] public float Bpm { get; set; } = 120f;
	/// <summary>The mirror ball's centre (metres).</summary>
	[Property] public Vector3 Ball { get; set; } = new Vector3( 0f, 8.2f, 0f );
	/// <summary>The stage truss's front beam, where the spots hang: its height and its z.</summary>
	[Property] public float TrussTop { get; set; } = 7f;
	[Property] public float TrussFront { get; set; } = -14.5f;
	[Property, Range( 0f, 8f )] public float SpotPower { get; set; } = 3.2f;
	[Property, Range( 0f, 2f )] public float BeamHaze { get; set; } = 0.042f;
	[Property, Range( 0f, 8f )] public float Sparkle { get; set; } = 2.6f;
	/// <summary>How bright the plain light is on whoever is being dressed in the wardrobe.</summary>
	[Property, Range( 0f, 2f )] public float FitLight { get; set; } = 0.55f;
	[Property, Range( 0f, 4f )] public float FloorGlow { get; set; } = 0.8f;
	[Property, Range( 0f, 4f )] public float Cold { get; set; } = 1f;
	[Property, Range( 0f, 4f )] public float Caustics { get; set; } = 0.8f;
	/// <summary>The water's height over the flood's floor when no Flood says otherwise (metres).</summary>
	[Property] public float WaterLevel { get; set; } = 2.2f;

	[Local] public bool Live;
	[Local] public bool Fitting;          // the wardrobe is open: the party's lights are off and whoever is being dressed stands in a plain one
	[Local] public Vector3 FitAt;         // where they stand
	[Local] public int Storey;
	[Local] public int Below;
	[Local] public float Clock;
	[Local] public float Beat;
	[Local] public float Water;

	protected override void OnUpdate()
	{
		Live = false; Fitting = false;
		if ( !Active ) return;
		var party = Scene.First<Party>();
		var wardrobe = Scene.First<Wardrobe>();
		if ( wardrobe.IsValid() && wardrobe.Open && party.IsValid() ) { Fitting = true; FitAt = new Vector3( party.At[0].x, party.At[0].y, party.At[0].z ); return; }
		var fx = Scene.First<SyntyEffects>();
		if ( fx.IsValid() && fx.PartyLightsOff ) return;
		Storey = party.IsValid() ? party.Floor : 0;
		bool falling = party.IsValid() && (party.Phase == Party.Break || party.Phase == Party.Fall);
		Below = falling ? Storey + 1 : -1;
		Clock += min( Time.Delta, 0.05f );
		Beat = Clock * Bpm / 60f;
		var flood = Scene.First<Flood>();
		Water = flood.IsValid() && flood.Water > 0f ? flood.Water : WaterLevel;
		Live = true;
	}

	static Vector3 Paint( int k )
	{
		int c = ((k % 6) + 6) % 6;
		return c == 0 ? new Vector3( 1f, 0.1f, 0.55f ) : c == 1 ? new Vector3( 0.08f, 0.7f, 1f ) : c == 2 ? new Vector3( 1f, 0.66f, 0.08f )
			: c == 3 ? new Vector3( 0.5f, 0.22f, 1f ) : c == 4 ? new Vector3( 0.15f, 1f, 0.45f ) : new Vector3( 1f, 0.28f, 0.12f );
	}

	float Kick() => exp( -4.5f * fract( Beat ) );
	Vector3 SpotFrom( int i ) => new Vector3( (i - 2.5f) * 2.08f, TrussTop, TrussFront );
	Vector3 SpotAxis( int i )
	{
		float a = Clock * (0.52f + 0.07f * i) + i * 1.7f, b = Clock * (0.41f + 0.05f * i) + i * 2.9f;
		return (new Vector3( sin( a ) * 10.5f, 0f, 1.5f + cos( b ) * 9f ) - SpotFrom( i )).Normal;
	}
	Vector3 SpotTint( int i ) => Paint( i + (int)floor( Beat / 8f ) ) * (0.5f + 0.5f * Kick());

	static float Ripple( Vector2 uv, float t )
	{
		var p = mod( uv * 6.28318f, 6.28318f ) - 250f;
		var i = p;
		float c = 1f;
		for ( int n = 0; n < 4; n++ )
		{
			float tt = t * (1f - 3.5f / (n + 1f));
			i = p + new Vector2( cos( tt - i.x ) + sin( tt + i.y ), sin( tt - i.y ) + cos( tt + i.x ) );
			c += 1f / new Vector2( p.x / (sin( i.x + tt ) / 0.005f), p.y / (cos( i.y + tt ) / 0.005f) ).Length;
		}
		c = 1.17f - pow( c / 4f, 1.4f );
		return pow( abs( c ), 8f );
	}

	bool Hidden( Vector3 p, Vector3 n, Vector3 to, float run ) => Scene.Occluded( Isl.ToSbox( p + n * 0.04f ), Isl.DirToSbox( to ), max( run - 0.9f, 0.05f ) / Isl.Inch );

	Vector3 Roof( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var col = Vector3.Zero;
		float kick = Kick();
		for ( int i = 0; i < Spots; i++ )
		{
			var from = SpotFrom( i );
			var delta = from - p;
			float run = delta.Length;
			var l = delta / run;
			float facing = dot( n, l );
			if ( facing <= 0f ) continue;
			float cone = smoothstep( 0.962f, 0.985f, dot( -l, SpotAxis( i ) ) );
			if ( cone < 0.002f ) continue;
			if ( Hidden( p, n, l, run ) ) continue;
			col += albedo * SpotTint( i ) * (SpotPower * cone * facing / (1f + run * run * 0.004f));
		}

		var away = p - Ball;
		float far = away.Length;
		if ( far > 0.9f && far < 40f )
		{
			var d = away / far;
			float facing = dot( n, -d );
			if ( facing > 0f )
			{
				float turn = Clock * 0.32f;
				var r = new Vector3( d.x * cos( turn ) - d.z * sin( turn ), d.y, d.x * sin( turn ) + d.z * cos( turn ) );
				const float Rows = 30f;
				float lat = MathF.Asin( clamp( r.y, -1f, 1f ) ), lon = MathF.Atan2( r.z, r.x );
				float row = floor( lat / Pi * Rows ), mid = (row + 0.5f) * Pi / Rows;
				float columns = max( 4f, floor( 2f * Rows * cos( mid ) ) );
				float column = floor( (lon / (2f * Pi) + 0.5f) * columns ), centre = ((column + 0.5f) / columns - 0.5f) * 2f * Pi;
				float du = lat - mid, dv = (lon - centre) * cos( mid );
				float fleck = smoothstep( 0.024f, 0.009f, sqrt( du * du + dv * dv ) );
				if ( fleck > 0f )
				{
					uint seed = Random.Hash( (uint)(row + 64f), (uint)column );
					float roll = Random.Float( seed );
					if ( roll < 0.6f && !Hidden( p, n, -d, far ) )
					{
						var tint = mix( new Vector3( 1f, 0.97f, 0.9f ), Paint( (int)(roll * 40f) ), 0.45f );
						col += albedo * tint * (Sparkle * fleck * facing * (0.65f + 0.35f * kick) / (1f + far * far * 0.006f));
					}
				}
			}
		}

		if ( n.y > 0.7f && abs( p.y ) < 0.1f && abs( p.x ) < Party.Half && abs( p.z ) < Party.Half && max( abs( p.x ), abs( p.z ) ) > 2.3f )
		{
			const float Tiles = 48f;
			var g = new Vector2( p.x + Party.Half, p.z + Party.Half ) * (Tiles / (2f * Party.Half));
			var id = floor( g );
			var f = fract( g ) - 0.5f;
			float pad = smoothstep( 0.47f, 0.33f, max( abs( f.x ), abs( f.y ) ) );
			int bar = (int)floor( Beat );
			float roll = Random.Float( Random.Hash( (uint)(id.x + id.y * Tiles), (uint)bar ) );
			float ring = length( new Vector2( p.x, p.z ) ) - fract( Beat * 0.25f ) * 22f;
			float lit = (roll > 0.8f ? kick : 0f) + 0.7f * exp( -ring * ring * 0.5f );
			col += Paint( (int)(roll * 60f) + bar ) * (FloorGlow * lit * pad);
		}
		return col;
	}

	/// <summary>A spot's light scattered in the air between the eye and the pixel: the chord the view ray cuts through its cone.</summary>
	Vector3 Beams( Vector3 eye, Vector3 p )
	{
		var col = Vector3.Zero;
		var view = p - eye;
		float reach = view.Length;
		view /= reach;
		for ( int i = 0; i < Spots; i++ )
		{
			var from = SpotFrom( i );
			var axis = SpotAxis( i );
			var w = eye - from;
			float b = dot( view, axis ), d = dot( view, w ), e = dot( axis, w ), slant = 1f - b * b;
			if ( slant < 0.03f ) continue;
			float along = min( (b * e - d) / slant, reach );
			if ( along < 0f ) continue;
			var q = eye + view * along - from;
			float s = dot( q, axis );
			float end = axis.y < -0.05f ? from.y / -axis.y : 60f;
			if ( s < 0.25f || s > end ) continue;
			float wide = 0.12f + s * 0.21f, off = (q - axis * s).Length;
			if ( off >= wide ) continue;
			float core = 1f - off * off / (wide * wide);
			float chord = min( 2f * wide * sqrt( core ) / sqrt( slant ), 9f );
			col += SpotTint( i ) * (SpotPower * BeamHaze * chord * core / (1f + s * s * 0.012f));
		}
		return col;
	}

	Vector3 Freezer( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var col = Vector3.Zero;
		float floor1 = Party.Level( Party.Freezer );
		var cold = new Vector3( 0.6f, 0.85f, 1f );
		// a tube on its way out: steady, then dropping out in bursts
		float burst = Random.Float( Random.Hash( (uint)floor( Clock * 0.45f ), 7u ) );
		float stutter = burst > 0.45f ? 1f : (Random.Float( Random.Hash( (uint)floor( Clock * 17f ), 11u ) ) > 0.5f ? 1f : 0.08f);
		var tube = new Vector3( -17.5f, floor1 + 4.9f, -0.5f ) - p;
		float run = tube.Length;
		if ( run < 13f )
		{
			var l = tube / run;
			float window = 1f - run * run / 169f;
			col += albedo * cold * (Cold * 1.6f * stutter * max( dot( n, l ), 0f ) * window * window);
		}
		// slow bands of cold light drifting over the ice
		if ( n.y > 0.6f && p.y > floor1 - 0.4f && p.y < floor1 + 0.6f && abs( p.x ) < Party.Half && abs( p.z ) < Party.Half )
		{
			float band = 0.5f + 0.5f * sin( (p.x + p.z) * 0.22f - Clock * 0.55f ), shimmer = 0.5f + 0.5f * sin( (p.x - p.z) * 0.6f + Clock * 0.9f );
			col += albedo * cold * (Cold * 0.5f * pow( band, 5f ) * (0.7f + 0.3f * shimmer));
		}
		// the glow in the drop under the ice
		if ( p.y < floor1 - 0.35f && p.y > floor1 - 9f && abs( p.x ) < Party.Half + 0.2f && abs( p.z ) < Party.Half + 0.2f )
		{
			float depth = (floor1 - p.y) / 9f;
			col += new Vector3( 0.05f, 0.22f, 0.6f ) * (Cold * 0.35f * (1f - depth) * (0.7f + 0.3f * sin( Clock * 0.8f + p.y )));
		}
		return col;
	}

	Vector3 Flooded( Vector3 p, Vector3 n, Vector3 albedo )
	{
		float floor2 = Party.Level( Party.Flood ), surface = floor2 + Water;
		bool inPool = abs( p.x ) < Party.Half + 0.05f && abs( p.z ) < Party.Half + 0.05f;
		var teal = new Vector3( 0.35f, 1f, 0.82f );
		float t = Clock * 0.55f;
		if ( inPool && p.y < surface )
		{
			var uv = abs( n.y ) > 0.5f ? new Vector2( p.x, p.z ) : abs( n.x ) > 0.5f ? new Vector2( p.z, p.y * 1.4f ) : new Vector2( p.x, p.y * 1.4f );
			float deep = clamp( (surface - p.y) / 2.2f, 0f, 1f );
			return albedo * teal * (Caustics * 1.5f * Ripple( uv * 0.2f, t ) * (0.35f + 0.65f * deep));
		}
		// what the water throws back: wavering light on the walls and undersides for a few metres above it
		float above = p.y - surface;
		if ( above > 0f && above < 7f && n.y < 0.5f && abs( p.x ) < 23f && abs( p.z ) < 23f )
		{
			var uv = abs( n.x ) > 0.5f ? new Vector2( p.z, p.y ) : abs( n.z ) > 0.5f ? new Vector2( p.x, p.y ) : new Vector2( p.x, p.z );
			float fade = 1f - above / 7f;
			return albedo * teal * (Caustics * 0.4f * Ripple( uv * 0.11f, t * 0.8f ) * fade * fade);
		}
		return Vector3.Zero;
	}

	[Draw( After = Stage.Lighting )]
	Color Light( in ScreenPixel px )
	{
		if ( Fitting )
		{
			var skin = Scene.Albedo.Sample( px.Uv );
			if ( skin.a < 0.5f || Scene.Color.Depth( px.Uv ) > 1e29f ) return px.Color;
			var off = Isl.FromSbox( Scene.Color.WorldPosition( px.Uv ) ) - FitAt;
			float lit = (1f - smoothstep( 0.9f, 1.5f, length( new Vector2( off.x, off.z ) ) )) * smoothstep( 0.04f, 0.2f, off.y ) * (1f - smoothstep( 2.4f, 2.9f, off.y ));
			return new Color( px.Color.r + skin.r * FitLight * lit, px.Color.g + skin.g * FitLight * lit, px.Color.b + skin.b * FitLight * lit, px.Color.a );
		}
		if ( !Live ) return px.Color;
		var albedo = Scene.Albedo.Sample( px.Uv );
		if ( albedo.a < 0.5f || Scene.Color.Depth( px.Uv ) > 1e29f ) return px.Color;
		var p = Isl.FromSbox( Scene.Color.WorldPosition( px.Uv ) );
		var col = Vector3.Zero;
		bool roof = Storey == Party.Roof || Below == Party.Roof;
		if ( roof ) col += Beams( Isl.FromSbox( Render.CameraPosition ), p );
		int storey = (int)floor( (0.75f - p.y) / Party.Storey );
		if ( storey == Storey || storey == Below )
		{
			var n = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
			if ( n.Length > 0.5f )
			{
				n = n.Normal;
				if ( storey == Party.Roof ) col += Roof( p, n, albedo.Rgb );
				else if ( storey == Party.Freezer ) col += Freezer( p, n, albedo.Rgb );
				else if ( storey == Party.Flood ) col += Flooded( p, n, albedo.Rgb );
			}
		}
		return new Color( px.Color.r + col.x, px.Color.g + col.y, px.Color.b + col.z, px.Color.a );
	}
}
