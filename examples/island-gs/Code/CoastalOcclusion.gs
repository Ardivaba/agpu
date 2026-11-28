using static Sandbox.Gpu.Glsl;

/// <summary>
/// Static, porous skylight/contact proxies for the land tile's placed props (docs/one-world.md: the field lives in
/// the tile's chart; lookups take the body's chart). Bake once after root planting; a single
/// filtered lookup supplies ambient visibility thereafter. This is not a direct-light or mesh-accurate shadow map.
/// Recreate the component after moving static props. Wind animation intentionally does not rebuild the field.
/// </summary>
[Title( "Coastal Occlusion" ), Category( "Island" ), Icon( "forest" ), Order( 30 )]
public sealed class CoastalOcclusion : GpuComponent
{
	public const int N = 512;
	public const float Span = 384f;
	[Property] public bool Active { get; set; } = true;
	[Property, Range( 0f, 1f )] public float ContactStrength { get; set; } = 0.24f;
	[Property, Range( 0f, 1f )] public float CanopyStrength { get; set; } = 0.85f;
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Field { get; set; } = "image:coastal-occlusion:512x512";
	[Local] public int Ticks;
	[Local] public int Bakes;
	[Local] public int BakeCount;
	[Local] public bool Ready;
	[Local] public int BakedGeneration = -1;

	protected override void OnFixedUpdate()
	{
		BakeCount = 0;
		if ( !Active ) return;
		Ticks++;
		// Terrain's first-tick bake and Prop's planted world transforms must already be available; again whenever the
		// land tile moves.
		var tile = Scene.First<Terrain>();
		if ( Ticks == 3 || (Ticks > 3 && tile.IsValid() && tile.TileGeneration != BakedGeneration) )
		{
			BakeCount = N * N; Bakes++;
			if ( tile.IsValid() ) BakedGeneration = tile.TileGeneration;
		}
		if ( Ticks >= 4 ) Ready = true;
	}

	[Kernel( Threads = N * N, Local = 256, Count = nameof( BakeCount ) )]
	void Bake( uint id )
	{
		var cell = new Vector2Int( (int)(id % N), (int)(id / N) );
		var p = (new Vector2( cell.x + 0.5f, cell.y + 0.5f ) / N - 0.5f) * Span;
		var terrain = Scene.First<Terrain>();
		float ground = terrain.IsValid() ? terrain.HeightAtTile( p ) : 0f;
		float contact = 0f, sky = 1f, topSum = 0f, topWeight = 0f;
		foreach ( var prop in Scene.All<Prop>() )
		{
			// Pier decks, paintings, floor decals and thin draped ropes must not become opaque ground disks.
			// A non-solid Kind 0 prop can be an open frame, shelter or bench; its centre is not a solid footprint.
			if ( !prop.SnapToTerrain || prop.TerrainDrape || prop.Height < 0.25f ) continue;
			if ( prop.Kind == 0 && prop.CollisionRadius <= 0f ) continue;
			float radius = Math.Clamp( prop.FootprintRadius, 0.04f, 1.8f );
			float height = MathF.Max( prop.Height, 0.25f );
			var root = terrain.ToTile3( Isl.FromSbox( prop.WorldPosition ) );
			var delta = p - new Vector2( root.x, root.z );
			float d2 = dot( delta, delta );
			float crownRadius = Math.Clamp( MathF.Max( prop.FootprintRadius * 4f, height * 0.3f ), 0.5f, 4f );
			float reach = prop.Kind == 1 ? crownRadius * 3f : (radius + 0.4f) * 1.6f;
			if ( d2 > reach * reach ) continue;
			float distance = MathF.Sqrt( d2 );
			// Filter narrow roots into the 0.75m texels without increasing their total contact coverage.
			float width = MathF.Sqrt( radius * radius + 0.16f );
			float coverage = radius * radius / (radius * radius + 0.16f);
			float footprint = 1f - smoothstep( 0.35f, 1.6f, distance / width );
			float seated = 1f - smoothstep( 0.12f, 0.65f, MathF.Abs( root.y - ground ) );
			float density = prop.Kind == 2 ? 0.45f : 1f;
			contact = MathF.Max( contact, footprint * coverage * seated * density * smoothstep( 0.25f, 0.6f, height ) );
			if ( prop.Kind != 1 ) continue;
			float top = root.y + height;
			float rise = root.y + height * 0.72f - ground;
			if ( rise < 0.35f ) continue; // no overhead canopy when this hillside is already above the crown
			// Broad rooted trees enclose more sky than a slender palm. A smooth solid-angle proxy stays porous;
			// it has no opaque interior or hard circular edge, and multiple crowns combine as visibility.
			float fill = mix( 0.45f, 0.8f, smoothstep( 0.045f, 0.105f, prop.FootprintRadius / height ) );
			float r2 = crownRadius * crownRadius;
			float blocked = fill * r2 / (r2 + rise * rise + d2) * (1f - smoothstep( 2f, 3f, distance / crownRadius ));
			sky *= 1f - blocked;
			topSum += top * blocked;
			topWeight += blocked;
		}
		float canopyTop = topWeight > 0.00001f ? topSum / topWeight : ground;
		Field.Store( cell, new Vector4( contact, MathF.Min( 1f - sky, 0.55f ), canopyTop, ground ) );
	}

	Vector4 ReadField( Vector3 p ) { var t = Scene.First<Terrain>().ToTile( new Vector2( p.x, p.z ) ); return Field.SampleLinear( t / Span + 0.5f ); }
	bool ValidAt( Vector3 p ) { var t = Scene.First<Terrain>().ToTile( new Vector2( p.x, p.z ) ); return Active && Ready && MathF.Abs( t.x ) < Span * 0.5f - 1f && MathF.Abs( t.y ) < Span * 0.5f - 1f; }
	static float SkyFacing( Vector3 normal ) => 0.2f + 0.8f * Math.Clamp( normal.y * 0.5f + 0.5f, 0f, 1f );
	float GroundContact( Vector4 field, Vector3 p, Vector3 normal ) => field.x * ContactStrength * SkyFacing( normal )
		* (1f - smoothstep( 0.06f, 0.6f, MathF.Abs( p.y - field.w ) ));

	/// <summary>Ground contact alone. Elevation above the terrain releases it before bench seats and pier decks.</summary>
	public float ContactAt( Vector3 p, Vector3 normal )
	{
		if ( !ValidAt( p ) ) return 1f;
		return 1f - GroundContact( ReadField( p ), p, normal );
	}

	/// <summary>Ambient-only visibility in island metres. Never multiply direct sun, local lights or emission by it.</summary>
	public float AmbientAt( Vector3 p, Vector3 normal )
	{
		if ( !ValidAt( p ) ) return 1f;
		var field = ReadField( p );
		float aboveGround = p.y - field.w;
		float canopyHeight = MathF.Max( field.z - field.w, 0.5f );
		float belowCrown = 1f - smoothstep( field.z - canopyHeight * 0.35f, field.z + 0.15f, p.y );
		// The cave has its own layered skylight model; this 2D proxy must not darken interiors below the heightfield.
		float onSurface = smoothstep( -0.6f, -0.15f, aboveGround );
		float canopy = field.y * CanopyStrength * belowCrown * onSurface * SkyFacing( normal );
		return MathF.Max( 0.62f, 1f - GroundContact( field, p, normal ) - canopy );
	}

	public static float Visibility( Vector3 p, Vector3 normal )
	{
		var field = Scene.First<CoastalOcclusion>();
		return field.IsValid() ? field.AmbientAt( p, normal ) : 1f;
	}
}
