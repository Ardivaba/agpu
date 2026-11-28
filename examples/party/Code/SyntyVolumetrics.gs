using static Sandbox.Gpu.Glsl;

/// <summary>
/// Volumetric light at night: the lamps' light scattered by the air, on a froxel grid (the island's VolumetricLight's
/// structure) so the whole thing costs a fraction of a millisecond. A 160 x 90 x 32 grid on the view's frustum
/// (exponential slices from Near to Range): per froxel, <see cref="Fill"/> adds the in-scatter of the lamps of the
/// lamp grid's cell there (the lamp's window falloff, cone and flicker as on surfaces, falling with the square of the
/// distance so the glow sits at the fixture, a Henyey-Greenstein phase toward the lamp, one shadow ray for the
/// brightest shadowed lamp) and the haze's density (thinning with height); the sample point jitters inside its froxel
/// and blends with the previous frame's reprojected grid, so the temporal integral is the filter. <see cref="Integrate"/>
/// walks each column front to back (energy-conserving in-scatter per slice, the haze's running transmittance) and
/// <see cref="Apply"/> adds the in-scatter at each pixel's depth (two bilinear taps). Glowing cones under the street
/// lamps, halos round the neon, the lighthouse beam, the barrel fire's warmth in the air. The switch is in the effects
/// panel (F1).
/// </summary>
[Title( "Synty volumetrics" ), Category( "Synty" ), Icon( "blur_on" ), Order( 94 )]
public sealed class SyntyVolumetrics : GpuComponent
{
	public const int X = 160, Y = 90, Z = 32;   // froxels: screen columns x rows x depth slices
	public const int Tiles = 8;                 // the slices as an 8 x 4 atlas of X x Y tiles (1280 x 360)

	[Property] public bool Active { get; set; } = true;
	/// <summary>The haze's scattering at the ground (per metre).</summary>
	[Property, Range( 0f, 0.2f )] public float Density { get; set; } = 0.035f;
	/// <summary>How much of the haze is left in the street's finale, where a low camera looks through many lamps.</summary>
	[Property, Range( 0f, 1f )] public float StreetHaze { get; set; } = 0.3f;
	/// <summary>Above this height (metres) the haze thins, by e every HeightScale metres.</summary>
	[Property] public float HazeTop { get; set; } = 4f;
	[Property, Range( 0.5f, 30f )] public float HeightScale { get; set; } = 6f;
	/// <summary>Forward scattering (0 even in every direction, 0.9 a tight glow toward the lamp).</summary>
	[Property, Range( 0f, 0.95f )] public float Anisotropy { get; set; } = 0.45f;
	/// <summary>Distance (metres) the froxels cover; the first slice boundary is Near.</summary>
	[Property, Range( 5f, 200f )] public float Range { get; set; } = 110f;
	[Property, Range( 0.1f, 2f )] public float Near { get; set; } = 0.3f;
	/// <summary>Shadow rays for the brightest shadowed lamp of a froxel where its light in the air is bright enough to show.</summary>
	[Property] public bool Shadows { get; set; } = true;
	[Property, Range( 0f, 4f )] public float Strength { get; set; } = 1f;
	/// <summary>Weight of this frame's froxels against the reprojected history.</summary>
	[Property, Range( 0.02f, 1f )] public float TemporalBlend { get; set; } = 0.15f;

	/// <summary>Per froxel: rgb = the lamps' in-scattered radiance there, a = the haze's density. Ping-ponged.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture MediaA { get; set; } = "image:sv-media-a:1280x360";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture MediaB { get; set; } = "image:sv-media-b:1280x360";
	/// <summary>Per slice: rgb = in-scatter added from the eye to the slice's far boundary, a = the haze's transmittance.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Scatter { get; set; } = "image:sv-scatter:1280x360";

	[Local] public int FroxelCount;
	[Local] public int ColumnCount;
	[Local] public bool Live;
	[Local] public bool HistoryOk;
	[Local] public int Frame;
	[Local] public int Phase;
	[Local] public Vector3 Jitter;

	static float Halton( int index, int b )
	{
		float f = 1f, r = 0f;
		int i = index;
		for ( int k = 0; k < 12 && i > 0; k++ )
		{
			f /= b;
			r += f * (i % b);
			i /= b;
		}
		return r;
	}

	protected override void OnUpdate()
	{
		FroxelCount = 0; ColumnCount = 0;
		HistoryOk = Live;
		Live = false;
		if ( !Active || Strength <= 0f ) return;
		var fx = Scene.First<SyntyEffects>();
		if ( fx.IsValid() && fx.VolumetricsOff ) return;
		Live = true;
		FroxelCount = X * Y * Z;
		ColumnCount = X * Y;
		Frame++;
		Phase = 1 - Phase;
		int n = (Frame % 64) + 1;
		Jitter = new Vector3( Halton( n, 2 ), Halton( n, 3 ), Halton( n, 5 ) ) - 0.5f;
	}

	// ---- slices and the atlas ----------------------------------------------------------------------------------------
	float SliceDistance( float w ) => Near * MathF.Pow( Range / Near, w / Z );
	float SliceCoord( float d ) => MathF.Log( MathF.Max( d, Near ) / Near ) / MathF.Log( Range / Near ) * Z;
	static Vector2Int AtlasTexel( int x, int y, int k ) => new Vector2Int( (k % Tiles) * X + x, (k / Tiles) * Y + y );
	static Vector2 AtlasUv( Vector2 uv, int k )
	{
		var t = new Vector2( Math.Clamp( uv.x * X, 0.5f, X - 0.5f ), Math.Clamp( uv.y * Y, 0.5f, Y - 0.5f ) );
		return (t + new Vector2( (k % Tiles) * X, (k / Tiles) * Y )) / new Vector2( X * Tiles, Y * (Z / Tiles) );
	}
	Vector4 History( Vector2 uv, float w )
	{
		int k0 = Math.Clamp( (int)floor( w ), 0, Z - 1 );
		int k1 = Math.Min( k0 + 1, Z - 1 );
		float f = Math.Clamp( w - k0, 0f, 1f );
		Vector4 a = Phase == 0 ? MediaB.SampleLinear( AtlasUv( uv, k0 ) ) : MediaA.SampleLinear( AtlasUv( uv, k0 ) );
		Vector4 b = Phase == 0 ? MediaB.SampleLinear( AtlasUv( uv, k1 ) ) : MediaA.SampleLinear( AtlasUv( uv, k1 ) );
		return mix( a, b, f );
	}

	// ---- 1. the lamps' light and the haze at every froxel --------------------------------------------------------------
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = X * Y * Z, Local = 64, Count = nameof( FroxelCount ) )]
	void Fill( uint id )
	{
		int x = (int)(id % X), y = (int)((id / X) % Y), k = (int)(id / (X * Y));
		var uv = new Vector2( (x + 0.5f + Jitter.x) / X, (y + 0.5f + Jitter.y) / Y );
		float d = SliceDistance( k + 0.5f + Jitter.z );
		var cam = Isl.FromSbox( Camera.Main.WorldPosition );
		var rot = Camera.Main.WorldRotation;
		var rd = Isl.Ray( uv, Isl.DirFromSbox( rot.Forward ).Normal, Isl.DirFromSbox( rot.Right ).Normal, Isl.DirFromSbox( rot.Up ).Normal );
		var p = cam + rd * d;
		float density = Density * MathF.Exp( -MathF.Max( p.y - HazeTop, 0f ) / HeightScale );
		var party = Scene.First<Party>();
		if ( party.IsValid() && party.Floor == Party.Street ) density *= StreetHaze;
		var inscatter = Vector3.Zero;
		var lights = Scene.First<SyntyLights>();
		if ( lights.IsValid() && lights.GridReady )
		{
			var c = floor( (new Vector2( p.x, p.z ) - lights.GridOrigin) / SyntyLights.Cell );
			if ( c.x >= 0f && c.y >= 0f && c.x < SyntyLights.Cells && c.y < SyntyLights.Cells )
			{
				int cell = (int)c.y * SyntyLights.Cells + (int)c.x;
				int count = min( lights.CellCount[cell], SyntyLights.Slots );
				int first = cell * SyntyLights.Slots;
				float g = Anisotropy, g2 = g * g;
				// the cell's lamps at this point; one shadow ray, for the brightest shadowed lamp here
				var brightest = Vector3.Zero;
				float brightestStrength = 0f, brightestDist = 0f;
				var brightestDir = Vector3.Zero;
				for ( int i = 0; i < Loop.Rolled( SyntyLights.Slots ); i++ )
				{
					if ( i >= count ) break;
					var lamp = lights.CellLamp[first + i];
					var delta = new Vector3( lamp.x, lamp.y, lamp.z ) - p;
					float d2 = dot( delta, delta ), radius = MathF.Max( lamp.w, 0.1f );
					if ( d2 >= radius * radius ) continue;
					float dist = MathF.Sqrt( MathF.Max( d2, 1e-4f ) );
					var l = delta / dist;
					var cone = lights.CellCone[first + i];
					float spot = 1f;
					if ( cone.w > 0f ) spot = smoothstep( cone.w, mix( cone.w, 1f, 0.3f ), dot( -l, new Vector3( cone.x, cone.y, cone.z ) ) );
					if ( spot < 0.001f ) continue;
					float window = 1f - d2 / (radius * radius);
					// the window ends the light at the range as on surfaces; the inverse square keeps the glow at the fixture
					float attenuation = window * window * spot / MathF.Max( d2, 0.3f );
					var tint = lights.CellTint[first + i];
					float strength = attenuation * tint.w;
					if ( strength < 0.005f ) continue;
					var extra = lights.CellExtra[first + i];
					float intensity = tint.w;
					if ( extra.y > 0f )
					{
						float ft = Time.Now * 9f + extra.z;
						intensity *= 1f + extra.y * (0.3f * MathF.Sin( ft * 1.7f ) * MathF.Sin( ft * 0.63f + 1.3f ) + 0.2f * MathF.Sin( ft * 3.9f + 0.7f ));
					}
					float cosv = dot( rd, l );   // forward scattering: light coming at the eye
					float phase = (1f - g2) / (4f * 3.14159f * pow( MathF.Max( 1f + g2 - 2f * g * cosv, 1e-3f ), 1.5f ));
					var light = new Vector3( tint.x, tint.y, tint.z ) * (intensity * attenuation * phase);
					if ( Shadows && extra.x > 0.5f && strength > brightestStrength )
					{
						inscatter += brightest;   // the previous candidate goes in unshadowed
						brightest = light; brightestStrength = strength; brightestDist = dist; brightestDir = l;
					}
					else inscatter += light;
				}
				if ( brightestStrength > 0f && !(brightestStrength > 0.03f && brightestDist > lights.LampClearance && Scene.Occluded( Isl.ToSbox( p ), Isl.DirToSbox( brightestDir ), (brightestDist - lights.LampClearance) / Isl.Inch )) )
					inscatter += brightest;
			}
		}
		var media = new Vector4( inscatter, density );
		// the previous frame's grid, reprojected: its own jitter made it the average over its froxels
		if ( HistoryOk && Scene.History.Valid )
		{
			var sbox = Isl.ToSbox( p );
			var previousUv = Scene.History.ToPreviousScreen( sbox );
			float pw = SliceCoord( (sbox - Scene.History.PreviousCameraPosition).Length * Isl.Inch ) - 0.5f;
			if ( previousUv.x > 0f && previousUv.y > 0f && previousUv.x < 1f && previousUv.y < 1f && pw > -0.5f && pw < Z - 0.5f )
				media = mix( History( previousUv, pw ), media, TemporalBlend );
		}
		var texel = AtlasTexel( x, y, k );
		if ( Phase == 0 ) MediaA.Store( texel, media ); else MediaB.Store( texel, media );
	}

	// ---- 2. integrate each column front to back --------------------------------------------------------------------
	[Kernel( Stage = KernelStage.AfterOpaque, Threads = X * Y, Local = 64, Count = nameof( ColumnCount ) )]
	void Integrate( uint id )
	{
		int x = (int)(id % X), y = (int)(id / X);
		var sum = Vector3.Zero;
		float trans = 1f;
		float d0 = 0f, d1 = Near;
		float ratio = MathF.Pow( Range / Near, 1f / Z );   // slice boundaries by recurrence: no pow per slice
		int phase = Phase;
		for ( int k = 0; k < Z; k++ )
		{
			d1 *= ratio;
			float ds = d1 - d0;
			Vector4 m = phase == 0 ? MediaA.Load( AtlasTexel( x, y, k ) ) : MediaB.Load( AtlasTexel( x, y, k ) );
			float sigma = m.w;
			float through = MathF.Exp( -sigma * ds );
			// x PI: the lamps' convention (intensity 1 lights a facing white surface at the lamp fully)
			sum += new Vector3( m.x, m.y, m.z ) * (3.14159f * trans * (1f - through));
			trans *= through;
			Scatter.Store( AtlasTexel( x, y, k ), new Vector4( sum * Strength, trans ) );
			d0 = d1;
		}
	}

	// ---- 3. apply at each pixel's depth ------------------------------------------------------------------------------
	Vector4 ScatterAt( Vector2 uv, float distance )
	{
		// boundary k + 1 is stored in slice k; boundary 0 (Near) carries nothing
		float w = SliceCoord( MathF.Min( distance, Range ) ) - 1f;
		if ( w < 0f )
			return mix( new Vector4( 0f, 0f, 0f, 1f ), Scatter.SampleLinear( AtlasUv( uv, 0 ) ), Math.Clamp( w + 1f, 0f, 1f ) );
		int k0 = Math.Min( (int)floor( w ), Z - 1 );
		int k1 = Math.Min( k0 + 1, Z - 1 );
		Vector4 a = Scatter.SampleLinear( AtlasUv( uv, k0 ) );
		Vector4 b = Scatter.SampleLinear( AtlasUv( uv, k1 ) );
		return mix( a, b, Math.Clamp( w - k0, 0f, 1f ) );
	}

	[Draw( After = Stage.Lighting )]
	Color Apply( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		float t = MathF.Min( px.Depth, 1e29f ) * Isl.Inch;
		var air = ScatterAt( px.Uv, t );
		// the lamps' light in the air is added; the haze's extinction of the scene is left to the scene's own fog
		return new Color( px.Color.r + air.x, px.Color.g + air.y, px.Color.b + air.z, px.Color.a );
	}
}
