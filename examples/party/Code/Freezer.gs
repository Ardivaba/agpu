using static Sandbox.Gpu.Glsl;

/// <summary>
/// The freezer: a floor of square ice tiles that creak, crack and drop out from the edge inward, on a schedule that
/// leaves nothing to stand on before the round's time is up. Whoever is over a missing tile is out. It tells the bots
/// how much ice is left, and draws the cracks, the shards, the spray behind fast sliders and the mist over the floor.
/// </summary>
[Title( "Freezer" ), Category( "Party" ), Icon( "ac_unit" ), Order( 21 )]
public sealed class Freezer : GpuComponent
{
	public const int N = 13, Tiles = N * N, Bits = 512, SpotsWide = 960, SpotsTall = 540, ScrapeSlot = 24, HumSlot = 25;
	public const float Size = 2f, Span = N * Size * 0.5f, CreakSeconds = 1.5f, FirstAt = 5f, SpareSeconds = 4f, BitGravity = 15f;
	[Property, Filter( "point" ), Wrap( "clamp" )] public Texture Spots { get; set; } = "image:ice-bits:960x540:rgba16f";
	[Property] public float MistStrength { get; set; } = 1f;
	[Buffer( Tiles )] public float[] GoneAt;    // Party.Clock when the tile shattered, which may lie before the clock began (0: solid)
	[Buffer( Tiles )] public float[] Crack;     // 0..1 while the tile creaks
	[Buffer( Tiles )] public int[] Creaked;
	[Buffer( Grooves * Grooves )] public float[] Groove;   // the skates' marks cut into the ice, 0..1, a texel every few centimetres
	[Buffer( Party.Max )] public Vector4[] Blade;          // where each seat's skates last cut (x, z), 1 = it was on the ice then
	[Buffer( Bits )] public Vector4[] BitAt;    // x, y, z, age
	[Buffer( Bits )] public Vector4[] BitGo;    // velocity, life
	[Buffer( Bits )] public Vector4[] BitIs;    // size, shade
	public const int Grooves = 512;
	[Local] public bool Fresh;
	[Local] public int Smoothing;         // texels to wipe this frame: all of them as a round's ice is laid
	[Local] public bool Showing;
	[Local] public bool IceOff;
	[Local] public bool BitsOff;
	[Local] public int Seed;
	[Local] public int Next;
	[Local] public int Live;
	[Local] public int Frame;
	[Local] public float Clock;
	[Local] public float Mist;
	[Local] public float Solid;
	[Local] public float Told;
	[Local] public float BitsUntil;
	[Local] public float CreakedAt;
	[Local] public float ShatteredAt;
	[Local] public Vector4 Splash;
	[Local] public Vector3 Eye;
	[Local] public Vector3 Ahead;
	[Local] public Vector3 Right;
	[Local] public Vector3 Up;
	[Local] public float Lens;
	[Local] public float Aspect;

	public static int Ring( int cell ) => max( abs( cell % N - N / 2 ), abs( cell / N - N / 2 ) );
	public static Vector2 Centre( int cell ) => new Vector2( (cell % N + 0.5f) * Size - Span, (cell / N + 0.5f) * Size - Span );
	public static int CellAt( Vector2 at ) => abs( at.x ) >= Span || abs( at.y ) >= Span ? -1 : (int)floor( (at.x + Span) / Size ) + (int)floor( (at.y + Span) / Size ) * N;
	static float Top => Party.Level( Party.Freezer );

	/// <summary>Seconds into the round at which a tile shatters: ring by ring from the outside, the middle last.</summary>
	public float Goes( int cell, float round )
	{
		float each = max( round - FirstAt - SpareSeconds, 7f ) / (N / 2 + 1);
		float roll = Random.Float( Random.Hash( (uint)cell, (uint)(Seed * 131 + 7) ) );
		return min( FirstAt + (N / 2 - Ring( cell ) + roll * 1.2f) * each, round - SpareSeconds );
	}

	void Emit( Vector3 at, Vector3 go, float size, float life, float shade )
	{
		int slot = Next % Bits;
		Next++;
		BitAt[slot] = new Vector4( at, 0f ); BitGo[slot] = new Vector4( go, life ); BitIs[slot] = new Vector4( size, shade, 0f, 0f );
		BitsUntil = max( BitsUntil, Clock + life + 0.1f );
	}

	void Shatter( int cell, float late )
	{
		GoneAt[cell] = Clock - late == 0f ? -0.001f : Clock - late;
		Crack[cell] = 0f;
		if ( late > 0.3f ) return;
		var c = Centre( cell );
		var mid = new Vector3( c.x, Top, c.y );
		if ( Clock - ShatteredAt > 0.07f )
		{
			ShatteredAt = Clock;
			Sfx.At( Sounds.IceShatter, mid, 0.85f, 0.85f + 0.3f * Random.Float( Random.Hash( (uint)cell, 3u ) ) );
		}
		if ( Splash.w <= 0f ) Splash = new Vector4( c.x, Top - 8f, c.y, Clock + 0.85f );
		if ( BitsOff ) return;
		for ( int k = 0; k < 9; k++ )
		{
			uint h = Random.Hash( (uint)(cell * 16 + k), (uint)Frame );
			var off = new Vector3( Random.Float( h ) - 0.5f, 0f, Random.Float( h + 1u ) - 0.5f ) * (Size * 0.9f);
			Emit( mid + off, new Vector3( off.x * 2.2f, 2.2f + 3.6f * Random.Float( h + 2u ), off.z * 2.2f ), 0.05f + 0.07f * Random.Float( h + 3u ), 0.9f + 0.5f * Random.Float( h + 4u ), Random.Float( h + 5u ) );
		}
	}

	void Mark( Vector3 at, float size, float shade )
	{
		var off = at - Eye;
		float deep = dot( off, Ahead );
		if ( deep < 0.3f ) return;
		float x = (0.5f + 0.5f * dot( off, Right ) / (deep * Lens * Aspect)) * SpotsWide, y = (0.5f - 0.5f * dot( off, Up ) / (deep * Lens)) * SpotsTall;
		int r = clamp( (int)(size / (deep * Lens * 2f) * SpotsTall + 0.5f), 1, 4 );
		for ( int v = -r; v <= r; v++ )
			for ( int u = -r; u <= r; u++ )
			{
				if ( abs( u ) + abs( v ) > r ) continue;
				int px = (int)x + u, py = (int)y + v;
				if ( px < 0 || py < 0 || px >= SpotsWide || py >= SpotsTall ) continue;
				Spots.Store( new Vector2Int( px, py ), new Vector4( deep, (float)(Frame & 1023), shade, 0f ) );
			}
	}

	[Kernel( Threads = Bits, Local = 64, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Fly( uint id )
	{
		var at = BitAt[id]; var go = BitGo[id]; var shape = BitIs[id];
		if ( go.w <= 0f ) return;
		float dt = min( Time.Delta, 0.05f ), age = at.w + dt;
		if ( age > go.w ) { BitGo[id] = Vector4.Zero; return; }
		var v = new Vector3( go.x, go.y - BitGravity * dt, go.z );
		var p = new Vector3( at.x, at.y, at.z ) + v * dt;
		BitAt[id] = new Vector4( p, age );
		BitGo[id] = new Vector4( v, go.w );
		Mark( p, shape.x * (1f - 0.6f * age / go.w), shape.y );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var fx = Scene.First<SyntyEffects>();
		var cam = Scene.First<PartyCamera>();
		if ( !party.IsValid() || !party.Started ) return;
		float dt = min( Time.Delta, 0.05f );
		IceOff = fx.IsValid() && fx.IceOff; BitsOff = fx.IsValid() && fx.ParticlesOff;
		Clock = party.Clock; Frame++; Smoothing = 0;
		var rot = Camera.Main.WorldRotation;
		Eye = Isl.FromSbox( Camera.Main.WorldPosition );
		Ahead = Isl.DirFromSbox( rot.Forward ).Normal; Right = Isl.DirFromSbox( rot.Right ).Normal; Up = Isl.DirFromSbox( rot.Up ).Normal;
		Lens = tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		Aspect = cam.IsValid() && cam.Aspect > 0.1f ? cam.Aspect : 16f / 9f;
		int phase = party.Phase;
		bool here = party.Floor == Party.Freezer, play = here && phase == Party.Play;
		if ( party.Floor < Party.Freezer || (here && phase == Party.Intro) )
		{
			if ( !Fresh )
			{
				Fresh = true; Smoothing = Grooves * Grooves; for ( int k = 0; k < Party.Max; k++ ) Blade[k] = Vector4.Zero; Seed = party.Luck + party.Match * 16 + party.Frames % 16; Solid = Span; Told = 0f;
				for ( int cell = 0; cell < Tiles; cell++ ) { GoneAt[cell] = 0f; Crack[cell] = 0f; Creaked[cell] = 0; }
			}
		}
		else Fresh = false;
		if ( play )
		{
			float since = party.Since, solid = Span;
			for ( int cell = 0; cell < Tiles; cell++ )
			{
				var c = Centre( cell );
				if ( GoneAt[cell] == 0f )
				{
					float goes = party.TestTake > 0 ? TutorialTakes.Goes[(party.TestTake - 1) * Tiles + cell] + TutorialTakes.Lead / TutorialTakes.Rate : Goes( cell, party.RoundSeconds );
					if ( since >= goes ) Shatter( cell, since - goes );
					else if ( since >= goes - CreakSeconds )
					{
						Crack[cell] = (since - goes + CreakSeconds) / CreakSeconds;
						if ( Creaked[cell] == 0 )
						{
							Creaked[cell] = 1;
							if ( Clock - CreakedAt > 0.16f && since - goes + CreakSeconds < 0.3f ) { CreakedAt = Clock; Sfx.At( Sounds.IceCreak, new Vector3( c.x, Top, c.y ), 0.7f, 0.8f + 0.4f * Random.Float( Random.Hash( (uint)cell, 9u ) ) ); }
						}
					}
				}
				if ( GoneAt[cell] != 0f || Crack[cell] > 0f )
					solid = min( solid, length( new Vector2( max( abs( c.x ) - Size * 0.5f, 0f ), max( abs( c.y ) - Size * 0.5f, 0f ) ) ) );
			}
			Solid = max( solid - Party.Reach, 0.6f );
			if ( abs( Solid - Told ) > 0.05f ) { Told = Solid; party.Bounds( new Vector4( 0f, 0f, Solid, 0f ), Vector4.Zero ); }
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( party.State[k] != Party.Alive ) continue;
				var at = party.At[k]; var go = party.Go[k];
				int cell = CellAt( new Vector2( at.x, at.z ) );
				if ( cell < 0 || GoneAt[cell] != 0f ) { party.Out( k ); continue; }
				float speed = length( new Vector2( go.x, go.z ) );
				Cut( k, new Vector2( at.x, at.z ), new Vector2( go.x, go.z ), speed );
				if ( BitsOff || speed < 4.5f ) continue;
				uint h = Random.Hash( (uint)(Frame * 8 + k), 21u );
				if ( Random.Float( h ) > speed * 3.5f * dt ) continue;
				var back = new Vector3( -go.x, 0f, -go.z ) / speed;
				Emit( new Vector3( at.x, Top + 0.06f, at.z ) + back * 0.3f, back * (speed * 0.12f) + new Vector3( Random.Float( h + 1u ) - 0.5f, 1.2f + Random.Float( h + 2u ), Random.Float( h + 3u ) - 0.5f ) * 1.6f, 0.028f + 0.022f * Random.Float( h + 4u ), 0.4f + 0.25f * Random.Float( h + 5u ), 0.6f + 0.4f * Random.Float( h + 6u ) );
			}
		}
		else if ( here && (phase == Party.Break || phase == Party.Fall || phase == Party.Results) )
		{
			for ( int cell = 0; cell < Tiles; cell++ )
				if ( GoneAt[cell] == 0f && (phase != Party.Break || party.Since >= Party.Loosens( Centre( cell ) ) + 0.1f * Random.Float( Random.Hash( (uint)cell, 5u ) )) ) Shatter( cell, 0f );
		}
		else if ( party.Floor > Party.Freezer )
		{
			for ( int cell = 0; cell < Tiles; cell++ ) if ( GoneAt[cell] == 0f ) Shatter( cell, 100f );
		}
		if ( Splash.w > 0f && Clock >= Splash.w )
		{
			Sfx.At( Sounds.TileSplash, new Vector3( Splash.x, Splash.y, Splash.z ), 0.55f, 0.9f + 0.2f * Random.Float( Random.Hash( (uint)Frame, 2u ) ) );
			Splash = Vector4.Zero;
		}
		Mist = clamp( Mist + (here && phase != Party.Break && phase != Party.Fall && phase != Party.Results ? dt : -dt) * 1.2f, 0f, 1f );
		Live = !BitsOff && Clock < BitsUntil ? Bits : 0;
		Showing = here || Live > 0 || Mist > 0f;
		if ( here && phase != Party.Results )
		{
			Vol.Loop2D( HumSlot, Sounds.FreezerHum, 0.16f * Profile.Gain( Profile.Ambience ), 1f );
			float speed = party.State[0] == Party.Alive && phase != Party.Intro ? length( new Vector2( party.Go[0].x, party.Go[0].z ) ) : 0f;
			if ( speed > 0.8f ) Vol.Loop2D( ScrapeSlot, Sounds.SkateScrape, clamp( speed / Party.SlideSpeed, 0f, 1.2f ) * 0.45f * Profile.Gain( Profile.Effects ), 0.7f + 0.55f * clamp( speed / Party.SlideSpeed, 0f, 1.5f ) );
		}
	}

	/// <summary>A seat's two skates score the ice from where they last were to where they are, deeper the harder it carves across its own heading.</summary>
	void Cut( int k, Vector2 at, Vector2 go, float speed )
	{
		var was = Blade[k];
		Blade[k] = new Vector4( at.x, at.y, 1f, 0f );
		var from = new Vector2( was.x, was.y );
		float gone = length( at - from );
		if ( was.z < 0.5f || speed < 1.2f || gone > 1.5f || gone < 0.01f ) return;
		var along = (at - from) / gone; var across = new Vector2( -along.y, along.x );
		float carve = abs( dot( go / speed, across ) ), deep = clamp( 0.3f + 0.035f * speed + 0.9f * carve, 0f, 1f );
		float texel = Span * 2f / Grooves;
		int steps = clamp( (int)(gone / texel) + 1, 1, 8 );
		for ( int i = 0; i < steps; i++ )
			for ( int side = -1; side <= 1; side += 2 )
			{
				var p = from + along * (gone * (i + 0.5f) / steps) + across * (0.13f * side);
				int x = (int)floor( (p.x + Span) / texel ), z = (int)floor( (p.y + Span) / texel );
				if ( x < 0 || z < 0 || x >= Grooves || z >= Grooves ) continue;
				Groove[x + z * Grooves] = max( Groove[x + z * Grooves], deep );
			}
	}

	[Kernel( Stage = KernelStage.Frame, Threads = Grooves * Grooves, Local = 64, Count = nameof( Smoothing ) )]
	void Smooth( uint id ) { Groove[id] = 0f; }

	float GrooveAt( Vector2 xz )
	{
		var g = (xz + new Vector2( Span, Span )) / (Span * 2f) * Grooves - new Vector2( 0.5f, 0.5f );
		var b = floor( g ); var t = g - b;
		int x0 = clamp( (int)b.x, 0, Grooves - 1 ), x1 = min( x0 + 1, Grooves - 1 ), z0 = clamp( (int)b.y, 0, Grooves - 1 ), z1 = min( z0 + 1, Grooves - 1 );
		return mix( mix( Groove[x0 + z0 * Grooves], Groove[x1 + z0 * Grooves], t.x ), mix( Groove[x0 + z1 * Grooves], Groove[x1 + z1 * Grooves], t.x ), t.y );
	}

	protected override bool ShouldDraw() => Showing;

	static float Speck( Vector2 p )
	{
		uint x = (uint)(int)floor( p.x ), y = (uint)(int)floor( p.y );
		uint h = x * 1664525u + y * 22695477u;
		h ^= h >> 13; h *= 2654435769u; h ^= h >> 16;
		return (h & 0xffffffu) / 16777216f;
	}

	static float Cloud( Vector2 p )
	{
		var b = new Vector2( floor( p.x ), floor( p.y ) ); var f = p - b;
		f = new Vector2( f.x * f.x * (3f - 2f * f.x), f.y * f.y * (3f - 2f * f.y) );
		return mix( mix( Speck( b ), Speck( b + new Vector2( 1f, 0f ) ), f.x ), mix( Speck( b + new Vector2( 0f, 1f ) ), Speck( b + new Vector2( 1f, 1f ) ), f.x ), f.y );
	}

	static float Along( Vector2 p, Vector2 a, Vector2 b )
	{
		var ab = b - a; var ap = p - a;
		return length( ap - ab * clamp( dot( ap, ab ) / max( dot( ab, ab ), 1e-5f ), 0f, 1f ) );
	}

	static float Cracks( Vector2 q, int cell, float grown )
	{
		uint h = Random.Hash( (uint)cell, 41u );
		var from = new Vector2( Random.Float( h ) - 0.5f, Random.Float( h + 1u ) - 0.5f ) * 0.7f;
		float near = 1e9f;
		for ( int k = 0; k < 6; k++ )
		{
			float turn = (k + Random.Float( h + 2u + (uint)k )) * 1.0472f, bend = turn + (Random.Float( h + 9u + (uint)k ) - 0.5f) * 1.5f;
			float far = grown * (0.75f + 0.6f * Random.Float( h + 16u + (uint)k ));
			var knee = from + new Vector2( cos( turn ), sin( turn ) ) * (far * 0.5f);
			near = min( near, min( Along( q, from, knee ), Along( q, knee, knee + new Vector2( cos( bend ), sin( bend ) ) * (far * 0.7f) ) ) );
		}
		return near;
	}

	[Draw( After = Stage.Lighting )]
	Color Ice( in ScreenPixel px )
	{
		if ( !Showing ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		var p = eye + rd * depth;
		var col = px.Color.Rgb;
		if ( !IceOff )
		{
			if ( depth < 1e5f && abs( p.y - Top ) < 0.1f && abs( p.x ) < Span && abs( p.z ) < Span )
			{
				int cell = CellAt( new Vector2( p.x, p.z ) );
				float groove = GrooveAt( new Vector2( p.x, p.z ) );
				if ( groove > 0.01f ) col = mix( col, new Vector3( 1.15f, 1.3f, 1.42f ) * (0.85f + 0.3f * Speck( new Vector2( p.x, p.z ) * 40f )), min( groove, 1f ) * 0.6f );
				float grown = cell >= 0 ? Crack[cell] : 0f;
				if ( grown > 0f && GoneAt[cell] == 0f )
				{
					var q = (new Vector2( p.x, p.z ) - Centre( cell )) / (Size * 0.5f);
					float line = 1f - smoothstep( 0.012f + 0.03f * grown, 0.03f + 0.06f * grown, Cracks( q, cell, 0.25f + grown * 1.25f ) );
					float pulse = 0.5f + 0.5f * sin( Clock * (10f + 14f * grown) );
					col = mix( col, new Vector3( 1.5f, 1.75f, 1.9f ), line * (0.65f + 0.35f * grown) );
					col += new Vector3( 0.5f, 0.12f, 0.06f ) * (grown * grown * 0.22f * pulse);
				}
			}
			float tall = 0.9f, floor0 = Top, roof = Top + tall;
			if ( Mist > 0f && abs( rd.y ) > 1e-3f )
			{
				float a = (roof - eye.y) / rd.y, b = (floor0 - eye.y) / rd.y;
				float enter = max( min( a, b ), 0f ), leave = min( max( a, b ), depth );
				if ( leave > enter )
				{
					var mid = eye + rd * ((enter + leave) * 0.5f);
					float inside = 1f - smoothstep( Span, Span + 5f, max( abs( mid.x ), abs( mid.z ) ) );
					float drift = Cloud( new Vector2( mid.x, mid.z ) * 0.22f + new Vector2( Clock * 0.13f, Clock * 0.07f ) ) * 0.65f + Cloud( new Vector2( mid.x, mid.z ) * 0.6f - new Vector2( Clock * 0.21f, 0f ) ) * 0.35f;
					float veil = (1f - exp( -(leave - enter) * 0.55f * drift * drift * MistStrength * Mist )) * inside;
					col = mix( col, new Vector3( 0.2f, 0.26f, 0.33f ), veil * 0.6f );
				}
			}
		}
		if ( Live > 0 )
		{
			var spot = Spots.Load( new Vector2Int( (int)(px.Uv.x * SpotsWide), (int)((1f - px.Uv.y) * SpotsTall) ) );
			if ( abs( spot.g - (float)(Frame & 1023) ) < 0.5f && spot.r > 0f && spot.r < depth + 0.3f )
				col = mix( col, mix( new Vector3( 0.34f, 0.52f, 0.68f ), new Vector3( 0.8f, 0.95f, 1.05f ), spot.b ), 0.85f );
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}

/// <summary>One tile of the freezer's ice: it sags and shivers while it creaks, then drops, turning, and is gone.</summary>
[Title( "Ice tile" ), Category( "Party" ), Icon( "grid_on" ), Order( 22 )]
public sealed class IceTile : GpuComponent
{
	[Property] public int Cell { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;

	protected override void OnUpdate()
	{
		var freezer = Scene.First<Freezer>();
		var party = Scene.First<Party>();
		if ( !freezer.IsValid() || !party.IsValid() || !party.Started ) return;
		if ( !Started ) { Started = true; Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale; }
		float gone = freezer.GoneAt[Cell], grown = freezer.Crack[Cell];
		uint h = Random.Hash( (uint)Cell, 61u );
		float turn = 6.2832f * Random.Float( h );
		var axis = normalize( Isl.DirToSbox( new Vector3( cos( turn ), 0f, sin( turn ) ) ) );
		if ( gone == 0f )
		{
			float shiver = grown > 0f ? sin( party.Clock * (38f + 30f * grown) + turn ) * grown : 0f;
			WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -0.07f * grown * grown + 0.012f * shiver, 0f ) );
			WorldRotation = Rotation.FromAxis( axis, 1.6f * shiver ) * Rest;
			WorldScale = Size;
			return;
		}
		float t = party.Clock - gone;
		if ( t > 1.1f )
		{
			WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -600f, 0f ) );
			WorldScale = Size * 0.004f;
			return;
		}
		WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -0.5f * 16f * t * t, 0f ) );
		WorldRotation = Rotation.FromAxis( axis, t * (70f + 160f * Random.Float( h + 1u )) ) * Rest;
		WorldScale = Size * (1f - 0.25f * smoothstep( 0f, 0.25f, t ) - 0.75f * smoothstep( 0.6f, 1.1f, t ));
	}
}
