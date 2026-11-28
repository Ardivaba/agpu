using static Sandbox.Gpu.Glsl;

/// <summary>One active body's completed broad terrain-lighting lookup, never retained across frames.</summary>
public struct PlanetTerrainLightingQuery
{
	public PlanetTerrainLighting Owner;
	public bool Valid;
	public float Weight;
}

/// <summary>Static geometric sky occlusion and neighbouring diffuse reflectance, baked from the ready terrain cache.</summary>
[Title( "Terrain sky visibility" ), Category( "Island" ), Icon( "light_mode" ), Order( 100 )]
public sealed class PlanetTerrainLighting : GpuComponent
{
	public const int Size = 256, Slice = 4096;
	[Property] public bool Active { get; set; } = true;
	[Property] public float IndirectStrength { get; set; } = 1f;
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Map { get; set; } = "image:terrain-lighting:256x256";
	[Local] public bool Ready;
	[Local] public float Blend;
	[Local] public int BodyId;
	[Local] public int BakeCount;
	[Local] public int BakeStart;
	[Local] public int Cursor;
	[Local] public int Bakes;
	[Local] public int SourceGeneration;
	[Local] public GameObject BodyObject;
	[Local] bool Initialized;
	[Local] float CachedRadius;
	[Local] float CachedHeight;
	[Local] int CachedSeed;
	[Local] int CachedKind;
	[Local] int CachedStyle;
	[Local] bool CachedAuthored;
	[Local] Vector3 CachedTint;
	[Local] float CachedThreshold;

	void Invalidate()
	{
		Ready = false; Blend = 0f; Cursor = 0; Initialized = false;
	}
	protected override void OnUpdate()
	{
		BakeCount = 0;
		var body = PlanetSpace.ActiveBody();
		var geography = Scene.First<PlanetGeography>();
		// Do not mix the coarse-to-detailed transition into a cache assembled over multiple frames.
		if ( !Active || !body.IsValid() || !body.HasSurface || !geography.IsValid() || !geography.Ready
			|| geography.GroundBody != body.BodyId || geography.DetailBlend < 1f )
		{
			Invalidate();
			return;
		}
		float radius = body.SafeRadius(), height = body.SurfaceHeightLimit;
		if ( !Initialized || BodyId != body.BodyId || SourceGeneration != geography.Bakes || CachedRadius != radius
			|| CachedHeight != height || CachedSeed != body.Seed || CachedKind != body.Kind || CachedStyle != body.MaterialStyle
			|| CachedAuthored != body.AuthoredLand || CachedTint != body.Tint || CachedThreshold != geography.SeaThreshold )
		{
			Invalidate(); Initialized = true; BodyId = body.BodyId; BodyObject = body.GameObject;
			SourceGeneration = geography.Bakes; CachedRadius = radius; CachedHeight = height;
			CachedSeed = body.Seed; CachedKind = body.Kind; CachedStyle = body.MaterialStyle;
			CachedAuthored = body.AuthoredLand; CachedTint = body.Tint; CachedThreshold = geography.SeaThreshold;
			Bakes++;
		}
		if ( Cursor < Size * Size )
		{
			BakeStart = Cursor; BakeCount = min( Slice, Size * Size - Cursor ); Cursor += BakeCount;
			return;
		}
		// The last slice was dispatched in the previous frame. No partially written map is ever sampled.
		Ready = true;
		Blend = min( 1f, Blend + Time.FrameDelta * 4f );
	}

	/// <summary>PrepareQuery for the observed body: the same for every pixel of a frame (a frame invariant).</summary>
	public static PlanetTerrainLightingQuery ActiveQuery() => PrepareQuery( PlanetSpace.ActiveBody() );
	public static PlanetTerrainLightingQuery PrepareQuery( PlanetBody body )
	{
		var query = new PlanetTerrainLightingQuery();
		if ( !body.IsValid() || !body.HasSurface ) return query;
		foreach ( var lighting in Scene.All<PlanetTerrainLighting>() )
		{
			query.Owner = lighting;
			query.Valid = lighting.Active && lighting.Ready && lighting.BodyId == body.BodyId;
			query.Weight = query.Valid ? lighting.Blend * clamp( lighting.IndirectStrength, 0f, 1f ) : 0f;
			return query;
		}
		return query;
	}
	/// <summary>RGB = linear diffuse reflectance of nearby terrain; A = cosine-weighted sky visibility.</summary>
	public static Vector4 SampleIn( PlanetTerrainLightingQuery query, Vector3 canonicalUp )
	{
		var neutral = new Vector4( 0f, 0f, 0f, 1f );
		if ( !query.Valid || query.Weight <= 0f ) return neutral;
		var uv = (PlanetGlobeTerrain.Coordinates( canonicalUp ) * (Size - 3f) + 1.5f) / Size;
		return mix( neutral, query.Owner.Map.SampleLinear( uv ), query.Weight );
	}

	static Vector4 HeightField( Texture map, Vector3 up )
		=> map.SampleLinear( (PlanetGlobeTerrain.Coordinates( up ) * (PlanetGeography.Width - 3f) + 1.5f) / PlanetGeography.Width );
	// Project a fixed icosahedral set into the tangent plane. Weight tends continuously to zero when
	// a direction aligns with the normal; no pole or abs(up.y) branch can rotate the sampling pattern.
	static Vector3 SphereDirection( int i )
	{
		float a = (i & 1) == 0 ? -1f : 1f, b = (i & 2) == 0 ? -1f : 1f;
		const float phi = 1.61803398875f, scale = 0.52573111212f;
		return (i < 4 ? new Vector3( 0f, a, b * phi ) : i < 8 ? new Vector3( a, b * phi, 0f ) : new Vector3( a * phi, 0f, b )) * scale;
	}
	Vector4 Evaluate( Texture heightMap, PlanetBody body, Vector3 up )
	{
		float radius = CachedRadius;
		var field = HeightField( heightMap, up );
		var origin = up * (max( radius + field.x, radius * 0.1f ) + radius * 0.0005f);
		float visible = 0f, totalWeight = 0f;
		var reflectance = Vector3.Zero;
		for ( int i = 0; i < 12; i++ )
		{
			var axis = SphereDirection( i );
			var tangent = axis - up * dot( up, axis );
			float weight = dot( tangent, tangent );
			if ( weight < 1e-8f ) continue;
			tangent /= sqrt( weight );
			float highest = 0f;
			var neighbourField = field;
			var neighbourUp = up;
			// Arc distances: 0.004..0.128 body radii (5.2..166.4 m on Earth), matching tiny moons too.
			float angle = 0.004f;
			for ( int step = 0; step < 6; step++ )
			{
				var sampleUp = up * cos( angle ) + tangent * sin( angle );
				var sampleField = HeightField( heightMap, sampleUp );
				var delta = sampleUp * max( radius + sampleField.x, radius * 0.1f ) - origin;
				float sine = max( dot( delta, up ), 0f ) / max( delta.Length, radius * 1e-6f );
				if ( step == 0 || sine > highest ) { neighbourField = sampleField; neighbourUp = sampleUp; }
				highest = max( highest, sine );
				angle *= 2f;
			}
			// Integral of cosine-weighted visible sky above horizon angle h is cos(h)^2.
			visible += (1f - highest * highest) * weight;
			reflectance += PlanetTerrain.TerrainBounceReflectance( body, neighbourUp, neighbourField ) * weight;
			totalWeight += weight;
		}
		reflectance = clamp( reflectance / max( totalWeight, 1e-6f ), new Vector3( 0f ), new Vector3( 1f ) );
		return new Vector4( reflectance.x, reflectance.y, reflectance.z, clamp( visible / max( totalWeight, 1e-6f ), 0f, 1f ) );
	}
	[Kernel( Threads = Slice, Local = 64, Stage = KernelStage.Frame, Count = nameof( BakeCount ) )]
	void BakeLighting( uint id )
	{
		uint index = (uint)BakeStart + id;
		var texel = new Vector2Int( (int)(index % Size), (int)(index / Size) );
		var up = PlanetGlobeTerrain.Direction( (new Vector2( texel.x, texel.y ) - 1f) / (Size - 3f) );
		var geography = Scene.First<PlanetGeography>();
		var body = BodyObject.Get<PlanetBody>();
		Map.Store( texel, Evaluate( geography.Map, body, up ) );
	}
}
