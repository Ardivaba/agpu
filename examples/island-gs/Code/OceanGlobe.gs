using static Sandbox.Gpu.Glsl;

/// <summary>
/// The observed body's sea, the only one: procedural virtual geometry (the globe's "virtualGrid" tiles, 16x16 cells of
/// the octahedral map, selected, culled and LOD-stitched on the GPU) at sea level, displaced by the waves at every
/// body-fixed lattice point (Ocean.GlobePoint) and shaded by the sea's one model at every distance (Ocean.GlobeColor), as
/// UE5's Nanite draws everything: no camera patch, no switch distance, no second sea. The waves' amplitude is in the
/// tiles' LOD error (PlanetVirtualBounds.SeaTileCore), so the mesh refines where the waves need vertices.
/// Tiles wholly under land are never drawn; pixels over land (the ground above sea level) are discarded.
/// </summary>
// Order 30: after the globe terrain (29), whose land then fails this surface's early depth test.
[Title( "Ocean globe" ), Category( "Island" ), Icon( "public" ), Order( 30 ), RenderOrder( 31 )]
public sealed class OceanGlobe : GpuComponent
{
	/// <summary>The least reach of the waves above and below sea level (metres): the tiles' height shell (the weather's
	/// wind can raise it, Ocean.BandReach).</summary>
	public const float WaveReach = 3f;
	/// <summary>Debug view: 1 the coverage in magenta.</summary>
	[Property] public int Debug { get; set; }
	[Local] public bool DrawEnabled;
	[Local] public int BodyId = -1;
	// Per-frame tile bounds of the observed body's sea, levels 0..7 (PlanetGeography's tile layout), as the globe's.
	[Local] public int TileBoundsCount;
	[Local] public int TileBoundsFrame;
	[Buffer( PlanetGeography.TileCount )] public Vector4[] TileSpheres;
	[Buffer( PlanetGeography.TileCount )] public float[] TileErrors;

	/// <summary>The sea globe draws the observed body's open sea this frame (the ray-traced far sea stands down).</summary>
	public static bool Drawing()
	{
		var sea = Scene.First<OceanGlobe>();
		return sea.IsValid() && sea.DrawEnabled;
	}

	protected override void OnUpdate()
	{
		var body = PlanetSpace.ActiveBody();
		var geography = Scene.First<PlanetGeography>();
		DrawEnabled = body.IsValid() && body.Active && body.HasSurface && body.HasOcean && geography.IsValid() && geography.Ready;
		BodyId = body.IsValid() ? body.BodyId : -1;
		TileBoundsCount = DrawEnabled ? PlanetGeography.TileCount : 0;
		GameObject.CurvedBounds = false;
		GameObject.Visible = DrawEnabled;
		if ( !DrawEnabled ) return;
		WorldPosition = Isl.ToSbox( PlanetSpace.CanonicalToWorldRigidIn( PlanetSpace.Frame(), body.Center ) );
	}

	/// <summary>Every sea tile of levels 0..7, bounded after the cameras moved and before selection.</summary>
	[Kernel( Threads = PlanetGeography.TileCount, Local = 64, Stage = KernelStage.Frame, Count = nameof( TileBoundsCount ) )]
	void BuildTileBounds( uint id )
	{
		var body = PlanetSpace.FindBody( BodyId );
		int level = 0;
		for ( int next = 1; next < PlanetGeography.TileLevels && (int)id >= PlanetGeography.TileOffset( next ); next++ ) level = next;
		int n = 1 << level, local = (int)id - PlanetGeography.TileOffset( level );
		var low = new Vector2( local % n, local / n ) / n;
		float cells = (float)(PlanetGlobeTerrain.TileCellsPerSide << level);
		Vector4 sphere; float error;
		bool visible = PlanetVirtualBounds.SeaTileCore( body, level, low, low + 1f / n, cells, Ocean.BandReach( Weather.Read() ), out sphere, out error );
		TileSpheres[id] = visible ? sphere : new Vector4( 0f, 0f, 0f, -1f );
		TileErrors[id] = error;
		if ( id == 0u ) TileBoundsFrame = Time.Frame;
	}

	/// <summary>One tile: levels 0..7 read the frame's cached bounds; finer tiles (the waves near the camera) bound
	/// themselves, so their LOD sees their own sphere and the waves' error at their own cell size.</summary>
	[Draw( TwoSided = true )]
	GeometryBounds SeaBounds( in GeometryBounds bounds )
	{
		var b = bounds;
		b.Valid = true; b.Visible = false;
		if ( TileBoundsFrame != Time.Frame || TileBoundsCount <= 0 ) return b;
		int level = (int)bounds.SourceMin;
		Vector4 sphere; float error;
		if ( level < PlanetGeography.TileLevels )
		{
			int n = 1 << level;
			var cell = clamp( floor( (bounds.UvMin + bounds.UvMax) * 0.5f * n ), new Vector2( 0f ), new Vector2( n - 1 ) );
			int index = PlanetGeography.TileOffset( level ) + (int)cell.y * n + (int)cell.x;
			sphere = TileSpheres[index];
			error = TileErrors[index];
		}
		else
		{
			float cells = (float)(PlanetGlobeTerrain.TileCellsPerSide << level);
			if ( !PlanetVirtualBounds.SeaTileCore( PlanetSpace.FindBody( BodyId ), level, bounds.UvMin, bounds.UvMax, cells, Ocean.BandReach( Weather.Read() ), out sphere, out error ) )
				sphere = new Vector4( 0f, 0f, 0f, -1f );
		}
		b.Visible = sphere.w >= 0f;
		b.Center = new Vector3( sphere.x, sphere.y, sphere.z );
		b.Radius = abs( sphere.w );
		b.Error = error;
		return b;
	}

	/// <summary>A body-fixed lattice point displaced by the waves (body-relative into the render world: no solar-system
	/// sum). The lattice uv rides to the pixel, which differentiates the wave field there.</summary>
	[Draw( TwoSided = true )]
	VertexOutput SeaVertex( in Vertex vertex )
	{
		var body = PlanetSpace.FindBody( BodyId );
		var ocean = Scene.First<Ocean>();
		if ( !DrawEnabled || !body.IsValid() || !ocean.IsValid() ) return Render.Project( Vector3.Zero );
		var up = PlanetGlobeTerrain.Direction( vertex.Uv );
		var frame = PlanetSpace.FrameForBody( PlanetSpace.Frame(), BodyId );
		var eye = PlanetSpace.WorldToBodyRelativeIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) );
		float foam;
		var relative = ocean.GlobePoint( up, body.SafeRadius(), eye, out foam );
		var o = Render.Project( Isl.ToSbox( PlanetSpace.BodyRelativeToWorldIn( frame, relative ) ), Isl.DirToSbox( PlanetSpace.BodyRelativeDirectionToWorldIn( frame, relative, up ) ) );
		o.Uv = vertex.Uv;
		return o;
	}

	/// <summary>Shaded once per visible pixel (Deferred): the sea's full model is the scene's widest surface.</summary>
	[Draw( TwoSided = true, Deferred = true )]
	Color SeaPixel( in Surface surface )
	{
		var body = PlanetSpace.FindBody( BodyId );
		var ocean = Scene.First<Ocean>();
		if ( !DrawEnabled || !body.IsValid() || !ocean.IsValid() ) Render.Discard();
		var world = Isl.FromSbox( surface.Position );
		var up = PlanetGlobeTerrain.Direction( surface.Uv );
		var geography = Scene.First<PlanetGeography>();
		var field = PlanetGeography.CachedDirectionIn( geography.PrepareBodyQuery( body ), up );
		// Buried, not cut (UE5's water): the sea is drawn wherever the ground is below the swash's reach and the depth test
		// decides the shore (the ground discards below -0.65 m), so the swash runs up the sand.
		if ( field.x > 1.2f ) Render.Discard();
		if ( Render.IsShadowPass || Render.IsDepthPass ) return new Color( 1f, 1f, 1f, 1f );
		// The G-buffer: water has no diffuse base colour (its light is reflection, refraction and the tide's glow) and
		// shades its own reflections, so screen-space GI and reflections leave it alone.
		Lighting.SetSurface( new Surface( Vector3.Zero, Vector3.Zero, Vector3.Zero, 1f, Vector3.Zero ) );
		if ( Debug == 1 ) return new Color( 1f, 0f, 1f, 1f );
		var color = ocean.GlobeColor( world, Isl.FromSbox( Camera.Main.WorldPosition ), up, body.SafeRadius() );
		return new Color( color.x, color.y, color.z, 1f );
	}
}
