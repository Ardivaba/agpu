using static Sandbox.Gpu.Glsl;

/// <summary>Conservative cluster envelopes in the same body-fixed coordinate system as terrain vertices.
/// The input mesh is an index carrier. Its placeholder positions must never be used for planetary culling.</summary>
public static class PlanetVirtualBounds
{
	/// <summary>The density floor: a tile stops refining once its children's cells would be smaller than this many pixels
	/// (Nanite's one-pixel triangle). Geometric error decides everything above it, against the engine's one-pixel target
	/// (r.Nanite.MaxPixelsPerEdge = 1 in UE5): at 10 pixels the floor overruled the error and tiles switched visibly.</summary>
	public const float MinCellPixels = 1f;
	// The octahedral inverse has |v| >= 1/sqrt(3); its piecewise affine numerator's
	// Frobenius derivative norm is four. This bounds every direction inside a UV rectangle,
	// including rectangles crossing an octahedron fold, rather than only its corners.
	const float DirectionLipschitz = 6.92820323f;
	/// <summary>A cap of directions (centre, angular radius) reaches a body's authored land (PlanetBody.AuthoredLand:
	/// within 650 m of its chart's pole), whose heights come from another source than the map.</summary>
	static bool NearAuthored( PlanetBody body, Vector3 direction, float angularRadius )
		=> body.AuthoredLand && direction.y > cos( min( 3.14159265f, 650f / body.SafeRadius() + angularRadius ) );

	static Vector4 WholeChart( PlanetFrame frame, Vector3 centre, float radius )
	{
		float height = abs( centre.Length - frame.PhysicalRadius ) + radius;
		float stretch = frame.CurvatureRadius > 0f ? 1f + height / frame.CurvatureRadius : 1f;
		return new Vector4( 0f, 0f, 0f, (height + 3.14159266f * frame.PhysicalRadius * stretch) * 1.0001f + 0.01f );
	}

	/// <summary>Transport an entire physical sphere through the nonlinear planet projection.
	/// The inverse chart's angular singularity must be bounded over the sphere, not just its centre.</summary>
	public static Vector4 ProjectSphere( PlanetFrame frame, Vector3 centre, float radius )
	{
		radius = max( radius, 0f );
		var projected = PlanetSpace.BodyRelativeToWorldIn( frame, centre );
		if ( frame.CurvatureRadius == frame.PhysicalRadius )
			return new Vector4( projected, radius * 1.0001f + 0.01f );
		float distance = centre.Length;
		if ( distance <= radius + 0.001f ) return WholeChart( frame, centre, radius );
		// centre is body-fixed: the observer frame tangent axes are inertial, so turn it with the body first.
		var local = PlanetSpace.FrameVector( frame, PlanetSpace.SpinToCanonical( frame, centre ) );
		float theta = atan( new Vector2( local.x, local.z ).Length, local.y );
		float maximumAngle = theta + asin( clamp( radius / distance, 0f, 1f ) );
		if ( maximumAngle >= 3.14149265f ) return WholeChart( frame, centre, radius );
		float angularStretch = maximumAngle < 0.001f ? 1.000001f : maximumAngle / sin( maximumAngle );
		float inverseStretch = max( 1f, frame.PhysicalRadius * angularStretch / (distance - radius) );
		float height = abs( distance - frame.PhysicalRadius ) + radius;
		float forwardStretch = frame.CurvatureRadius > 0f ? max( 1f, 1f + height / frame.CurvatureRadius ) : 1f;
		return new Vector4( projected, radius * inverseStretch * forwardStretch * 1.0001f + 0.01f );
	}

	static Vector4 Rectangle( PlanetFrame frame, PlanetBody body, PlanetGlobeTerrain globe,
		PlanetGeography geography, Vector2 low, Vector2 high, bool active )
	{
		low = clamp( low, new Vector2( 0f ), new Vector2( 1f ) );
		high = clamp( high, low, new Vector2( 1f ) );
		var uv = (low + high) * 0.5f;
		float uvRadius = (high - low).Length * 0.5f;
		var normal = PlanetGlobeTerrain.Direction( uv );
		float physicalRadius = body.SafeRadius(), envelope = body.SurfaceHeightLimit;
		float height = 0f, heightRadius = envelope;
		if ( !NearAuthored( body, normal, DirectionLipschitz * uvRadius ) && globe.IsValid() && globe.Ready )
		{
			float slope = globe.MaxSlope();
			height = globe.Sample( normal ).x;
			if ( active && geography.IsValid() )
			{
				height = PlanetGeography.CachedDirectionIn( geography.PrepareBodyQuery( body ), normal ).x;
				slope = geography.MaxSlope();
			}
			// MaxSlope is the global bilinear-map UV gradient divided by the physical radius.
			// Both cache endpoints and their blend share this domain. Authored land is a different
			// height source, so its strict full height envelope is retained above.
			heightRadius = min( 2f * envelope, slope * max( physicalRadius, 0.1f ) * uvRadius + 0.01f );
			if ( !active && body.HasOcean ) height = max( height, 0f );
		}
		var centre = normal * (physicalRadius + height);
		float radius = min( 2f, DirectionLipschitz * uvRadius ) * (physicalRadius + envelope) + heightRadius;
		if ( active ) return ProjectSphere( frame, centre, radius );
		var world = PlanetSpace.CanonicalToWorldRigidIn( frame, body.FromRelative( centre ) );
		// Distant bodies pass through the large canonical coordinates. Include float rounding
		// in their bound; active ground always uses the precise body-relative route above.
		float rounding = max( abs( body.Center.x ), max( abs( body.Center.y ), abs( body.Center.z ) ) ) * 0.000001f;
		return new Vector4( world, radius * 1.0001f + rounding + 0.01f );
	}

	static void Include( Vector4 sphere, ref Vector3 low, ref Vector3 high )
	{
		var centre = new Vector3( sphere.x, sphere.y, sphere.z );
		low = min( low, centre - sphere.w ); high = max( high, centre + sphere.w );
	}

	static GeometryBounds Finish( GeometryBounds bounds, Vector3 low, Vector3 high, bool visible )
	{
		bounds.Visible = visible;
		bounds.Valid = true;
		bounds.Error = 0f; // Preserve-topology pages retain the exact authored clipmap/globe vertices.
		if ( visible )
		{
			bounds.Center = Isl.ToSbox( (low + high) * 0.5f );
			bounds.Radius = (high - low).Length * 0.5f / Isl.Inch;
		}
		return bounds;
	}

	/// <summary>Bound the complete source-index interval, including every level, atlas representative,
	/// row wrap and parent-stitch endpoint it can contain. No camera-relative resampling is introduced.</summary>
	public static GeometryBounds Patch( PlanetTerrainPatch patch, GeometryBounds bounds )
	{
		var patchFrame = patch.PreparedFrame();
		var body = PlanetSpace.ActiveBody();
		var globe = body.IsValid() ? body.GameObject.Get<PlanetGlobeTerrain>() : GameObject.None.Get<PlanetGlobeTerrain>();
		if ( !patch.Active || !patchFrame.WithinRange || !body.IsValid() || !globe.IsValid() || !globe.Ready || patch.ClipBodyId != body.BodyId )
			return Finish( bounds, Vector3.Zero, Vector3.Zero, false );
		var frame = PlanetSpace.Frame();
		var geography = Scene.First<PlanetGeography>();
		var low = new Vector3( 1e30f ); var high = new Vector3( -1e30f );
		bool visible = false;
		uint first = bounds.SourceMin / 6u, last = min( bounds.SourceMax / 6u, (uint)PlanetTerrainPatch.ChartCells - 1u );
		for ( int level = 0; level < PlanetTerrainPatch.LevelCount( patchFrame ); level++ )
		{
			uint offset = (uint)PlanetTerrainPatch.LevelStart( patchFrame, level );
			float step = PlanetTerrainPatch.LevelStep( patchFrame, level );
			for ( int chart = 0; chart < PlanetTerrainPatch.Charts; chart++ )
			{
				var region = PlanetTerrainPatch.Region( patchFrame, level, chart );
				uint width = (uint)region.z, count = (uint)(region.z * region.w);
				if ( count > 0u && first < offset + count && last >= offset )
				{
					uint a = max( first, offset ) - offset, b = min( last, offset + count - 1u ) - offset;
					uint rowA = a / width, rowB = b / width;
					float x0 = rowA == rowB ? a % width : 0u;
					float x1 = rowA == rowB ? b % width + 1u : width;
					var origin = new Vector2( region.x, region.y );
					// Parent interpolation accesses endpoints one fine-cell beyond the original vertex.
					var uvLow = (origin + new Vector2( x0, rowA ) - 1f) * step / PlanetGlobeTerrain.Grid;
					var uvHigh = (origin + new Vector2( x1, rowB + 1u ) + 1f) * step / PlanetGlobeTerrain.Grid;
					Include( Rectangle( frame, body, globe, geography, uvLow, uvHigh, true ), ref low, ref high );
					visible = true;
				}
				offset += count;
			}
		}
		return Finish( bounds, low, high, visible );
	}

	public static GeometryBounds Globe( PlanetGlobeTerrain globe, GeometryBounds bounds )
	{
		var body = globe.GameObject.Get<PlanetBody>();
		if ( !globe.Ready || !globe.DrawEnabled || !body.IsValid() ) return Finish( bounds, Vector3.Zero, Vector3.Zero, false );
		uint first = bounds.SourceMin / 6u, last = min( bounds.SourceMax / 6u, (uint)(PlanetGlobeTerrain.Grid * PlanetGlobeTerrain.Grid - 1) );
		if ( first > last ) return Finish( bounds, Vector3.Zero, Vector3.Zero, false );
		uint width = PlanetGlobeTerrain.Grid;
		uint rowA = first / width, rowB = last / width;
		float x0 = rowA == rowB ? first % width : 0u, x1 = rowA == rowB ? last % width + 1u : width;
		var frame = PlanetSpace.Frame();
		var sphere = Rectangle( frame, body, globe, Scene.First<PlanetGeography>(),
			new Vector2( x0, rowA ) / PlanetGlobeTerrain.Grid, new Vector2( x1, rowB + 1u ) / PlanetGlobeTerrain.Grid,
			frame.ObserverBodyId == body.BodyId );
		var centre = new Vector3( sphere.x, sphere.y, sphere.z );
		return Finish( bounds, centre - sphere.w, centre + sphere.w, true );
	}

	/// <summary>Where the octahedral fold |p.x|+|p.y| = 1 crosses one edge of a tile (p = 2uv-1, single quadrant).</summary>
	static bool FoldCrossing( Vector2 low, Vector2 high, Vector2 sign, int edge, out Vector3 direction )
	{
		var p0 = low * 2f - 1f; var p1 = high * 2f - 1f;
		var p = Vector2.Zero;
		bool vertical = edge < 2;
		float fixedValue = edge == 0 ? p0.x : edge == 1 ? p1.x : edge == 2 ? p0.y : p1.y;
		if ( vertical ) p = new Vector2( fixedValue, sign.y * (1f - sign.x * fixedValue) );
		else p = new Vector2( sign.x * (1f - sign.y * fixedValue), fixedValue );
		direction = PlanetGlobeTerrain.Direction( p * 0.5f + 0.5f );
		return vertical ? p.y >= p0.y && p.y <= p1.y : p.x >= p0.x && p.x <= p1.x;
	}

	/// <summary>One tile of a body's procedural virtual-geometry surface ("virtualGrid" mesh: a quadtree of 16x16-cell
	/// tiles over the octahedral map). The active body reads its GPU-built pyramid: the exact height range of every
	/// rendered lattice point in the tile and the accumulated distance of this level's triangles from the finest cut.
	/// Other bodies, and the active one until its pyramid is ready, use the map's global slope envelope.
	/// The tile's directions form at most two convex spherical polygons (split by the octahedral fold), so the cap over
	/// its corners and fold crossings contains it; the height shell over that cap is enclosed by a cylinder, then a sphere.</summary>
	public static GeometryBounds Tile( PlanetGlobeTerrain globe, GeometryBounds bounds )
	{
		// Every drawn body's tiles are bounded once per frame, in parallel, by PlanetGlobeTerrain.BuildTileBounds (the
		// observed body to the map lattice, level 7; other bodies to level 5, past which their map adds no geometry).
		// Selection only reads that table: the full TileCore never enters the select programs. Deeper tiles reuse
		// their deepest cached ancestor's sphere (conservative); level 8 has its precomputed error, finer levels none.
		bounds.Valid = true; bounds.Visible = false;
		if ( globe.TileBoundsFrame != Time.Frame || globe.TileBoundsCount <= 0 ) return bounds;
		int level = (int)bounds.SourceMin;
		int cached = globe.TileBoundsCount == PlanetGeography.TileCount ? PlanetGeography.TileLevels : PlanetGlobeTerrain.OtherBodyTileLevels;
		int data = min( level, cached - 1 ), n = 1 << data;
		var cell = clamp( floor( (bounds.UvMin + bounds.UvMax) * 0.5f * n ), new Vector2( 0f ), new Vector2( n - 1 ) );
		int index = PlanetGeography.TileOffset( data ) + (int)cell.y * n + (int)cell.x;
		var cachedSphere = globe.TileSphere( index );
		var cachedError = globe.TileError( index );
		bounds.Visible = cachedSphere.w >= 0f;
		bounds.Center = new Vector3( cachedSphere.x, cachedSphere.y, cachedSphere.z );
		bounds.Radius = abs( cachedSphere.w );
		bounds.Error = level == data ? cachedError.x : level == data + 1 && cached == PlanetGeography.TileLevels ? cachedError.y : 0f;
		return bounds;
	}

	/// <summary>A tile's render-space sphere (s&amp;box units) and LOD error; false when no part of it is drawn.
	/// capNear: the eye distance (metres) its density cap measures from; negative: its own sphere's.</summary>
	public static bool TileCore( PlanetGlobeTerrain globe, int level, Vector2 low, Vector2 high, float cells, float capNear, out Vector4 sphereOut, out float errorOut )
	{
		sphereOut = Vector4.Zero; errorOut = 0f;
		var body = globe.GameObject.Get<PlanetBody>();
		if ( !globe.Ready || !globe.DrawEnabled || !body.IsValid() ) return false;
		var frame = PlanetSpace.Frame();
		bool active = frame.ObserverBodyId == body.BodyId;
		float radius = body.SafeRadius(), envelope = body.SurfaceHeightLimit;
		float angle = DirectionLipschitz / cells;
		var geography = Scene.First<PlanetGeography>();
		float hmin = -envelope, hmax = envelope, error = 0f;
		if ( active && geography.IsValid() && geography.PyramidFor( body ) )
		{
			int data = min( level, PlanetGeography.TileLevels - 1 ), n = 1 << data;
			var tile = clamp( floor( (low + high) * 0.5f * n ), new Vector2( 0f ), new Vector2( n - 1 ) );
			var entry = geography.TileData( PlanetGeography.TileOffset( data ) + (int)tile.y * n + (int)tile.x );
			hmin = entry.x; hmax = entry.y;
			error = level < PlanetGeography.TileLevels ? entry.z : level == PlanetGeography.TileLevels ? entry.w : 0f;
		}
		else
		{
			var centreUv = (low + high) * 0.5f;
			float slope = globe.MaxSlope(), height = globe.Sample( PlanetGlobeTerrain.Direction( centreUv ) ).x;
			if ( active && geography.IsValid() )
			{
				height = PlanetGeography.CachedDirectionIn( geography.PrepareBodyQuery( body ), PlanetGlobeTerrain.Direction( centreUv ) ).x;
				slope = geography.MaxSlope();
			}
			// Authored land is another height source: keep its full envelope (as Rectangle does).
			if ( !NearAuthored( body, PlanetGlobeTerrain.Direction( centreUv ), DirectionLipschitz * (high - low).Length * 0.5f ) )
			{
				float reach = min( 2f * envelope, slope * radius * (high - low).Length * 0.5f + 0.01f );
				hmin = max( hmin, height - reach ); hmax = min( hmax, height + reach );
			}
			// Beyond another body's 512 map the bilinear cache adds no geometry.
			error = !active && level >= 5 ? 0f : min( 2f * envelope, slope * radius / cells ) + (radius + hmax) * angle * angle * 0.125f;
		}
		if ( !active && body.HasOcean ) { hmin = max( hmin, 0f ); hmax = max( hmax, 0f ); }
		// Seafloor never shows: the near material discards everything below -0.65 m, shadows included.
		if ( active && body.HasOcean && hmax < -0.9f ) return false;
		return TileShell( body, frame, active, level, low, high, radius, hmin, hmax, error, capNear, out sphereOut, out errorOut );
	}

	/// <summary>A sea tile of the observed body (OceanGlobe): the shell of the waves' reach at sea level. Tiles whose
	/// ground lies wholly above the waves are not drawn. The error is the sphere's sag across a cell plus the amplitude of
	/// the waves its cells cannot carry (crests shorter than four cells): the cascades' waves have a fixed steepness, so a
	/// band's amplitude below a wavelength grows about linearly through its range (swell 16-190 m, chop 0.5-14 m). The mesh
	/// refines where the waves need vertices and stays coarse where they are carried (UE5: displacement is detail the LOD
	/// must carry). reach: the bands' amplitudes (swell, chop; Ocean.BandReach).</summary>
	public static bool SeaTileCore( PlanetBody body, int level, Vector2 low, Vector2 high, float cells, Vector2 reach, out Vector4 sphereOut, out float errorOut )
	{
		float waves = max( OceanGlobe.WaveReach, reach.x + reach.y + 0.5f );
		sphereOut = Vector4.Zero; errorOut = 0f;
		if ( !body.IsValid() ) return false;
		var frame = PlanetSpace.Frame();
		bool active = frame.ObserverBodyId == body.BodyId;
		float radius = body.SafeRadius(), angle = DirectionLipschitz / cells;
		var geography = Scene.First<PlanetGeography>();
		if ( active && geography.IsValid() && geography.PyramidFor( body ) )
		{
			int data = min( level, PlanetGeography.TileLevels - 1 ), n = 1 << data;
			var tile = clamp( floor( (low + high) * 0.5f * n ), new Vector2( 0f ), new Vector2( n - 1 ) );
			if ( geography.TileData( PlanetGeography.TileOffset( data ) + (int)tile.y * n + (int)tile.x ).x > waves ) return false;
		}
		float cell = radius * angle * 0.5f;
		float sag = (radius + waves) * angle * angle * 0.125f;
		float wave = reach.x * clamp( (4f * cell - 16f) / 174f, 0f, 1f ) + reach.y * clamp( (4f * cell - 0.5f) / 13.5f, 0f, 1f );
		return TileShell( body, frame, active, level, low, high, radius, -waves, waves, sag + wave, -1f, out sphereOut, out errorOut );
	}

	/// <summary>The render-space sphere and error of a tile's height shell [hmin, hmax] over its spherical cap (TileCore's
	/// geometry, shared with the sea): false when the bent chart's antipode cut drops it.</summary>
	static bool TileShell( PlanetBody body, PlanetFrame frame, bool active, int level, Vector2 low, Vector2 high, float radius, float hmin, float hmax, float error, float capNear, out Vector4 sphereOut, out float errorOut )
	{
		sphereOut = Vector4.Zero; errorOut = 0f;
		// Spherical cap over the tile's directions.
		var axis = Vector3.Zero; float cosine = -1f;
		if ( level >= 2 )
		{
			var c00 = PlanetGlobeTerrain.Direction( low ); var c11 = PlanetGlobeTerrain.Direction( high );
			var c10 = PlanetGlobeTerrain.Direction( new Vector2( high.x, low.y ) ); var c01 = PlanetGlobeTerrain.Direction( new Vector2( low.x, high.y ) );
			var centreP = (low + high) - 1f;
			var sign = new Vector2( centreP.x >= 0f ? 1f : -1f, centreP.y >= 0f ? 1f : -1f );
			var sum = c00 + c10 + c01 + c11;
			// The fold |p.x|+|p.y| = 1 is affine within this quadrant: it crosses the tile only if the corners'
			// sums straddle one. A straight line meets the rectangle's boundary at most twice.
			var p0 = low * 2f - 1f; var p1 = high * 2f - 1f;
			float s00 = abs( p0.x ) + abs( p0.y ), s11 = abs( p1.x ) + abs( p1.y ), s10 = abs( p1.x ) + abs( p0.y ), s01 = abs( p0.x ) + abs( p1.y );
			bool folds = min( min( s00, s11 ), min( s10, s01 ) ) < 1f && max( max( s00, s11 ), max( s10, s01 ) ) > 1f;
			var fold0 = c00; var fold1 = c00;
			if ( folds )
			{
				int found = 0;
				for ( int edge = 0; edge < 4; edge++ )
				{
					Vector3 crossing;
					if ( FoldCrossing( low, high, sign, edge, out crossing ) )
					{
						if ( found == 0 ) fold0 = crossing; else fold1 = crossing;
						found++;
					}
				}
				sum += fold0 + fold1;
			}
			axis = sum.Normal;
			cosine = min( min( min( dot( axis, c00 ), dot( axis, c11 ) ), min( dot( axis, c10 ), dot( axis, c01 ) ) ), min( dot( axis, fold0 ), dot( axis, fold1 ) ) );
			// Float rounding of the corner directions.
			cosine -= 1e-6f;
		}
		float sine = sqrt( max( 1f - cosine * cosine, 0f ) );
		// The bent observer chart is singular at the antipode. Like the former per-triangle cut (dot < -0.8), drop
		// tiles beyond it; refine tiles that straddle it until they are small, then drop those too.
		if ( active && frame.CurvatureRadius != frame.PhysicalRadius )
		{
			// axis is body-fixed and TangentUp inertial: compare them in the body axes.
			float theta = acos( clamp( dot( axis, PlanetSpace.CanonicalToSpin( frame, frame.TangentUp ) ), -1f, 1f ) ), spread = cosine > 0.05f ? acos( cosine ) : 3.14159265f;
			float nearest = cos( max( theta - spread, 0f ) ), farthest = cos( min( theta + spread, 3.14159265f ) );
			if ( nearest < -0.8f ) return false;
			if ( farthest < -0.8f )
			{
				if ( spread < 0.03f ) return false;
				error = 1e6f;
			}
		}
		var centre = Vector3.Zero; float sphere = radius + hmax + 0.05f;
		if ( cosine > 0.05f )
		{
			float top = radius + hmax + 0.05f, bottom = (radius + hmin - 0.05f) * cosine;
			centre = axis * ((top + bottom) * 0.5f);
			float halfHeight = (top - bottom) * 0.5f, ring = top * sine;
			sphere = sqrt( halfHeight * halfHeight + ring * ring );
		}
		float stretch = 1f;
		Vector3 world;
		if ( active )
		{
			var projected = ProjectSphere( frame, centre, sphere );
			world = new Vector3( projected.x, projected.y, projected.z );
			stretch = projected.w / max( sphere, 0.00001f ); sphere = projected.w;
		}
		else
		{
			world = PlanetSpace.CanonicalToWorldRigidIn( frame, body.FromRelative( centre ) );
			float rounding = max( abs( body.Center.x ), max( abs( body.Center.y ), abs( body.Center.z ) ) ) * 0.000001f;
			sphere = sphere * 1.0001f + rounding + 0.01f;
		}
		// Density cap: stop where the children's cells would fall below MinCellPixels from the observer's camera.
		// A pure function of the tile and the camera, so every view and every neighbour walk agrees on it.
		if ( error < 1e5f && level >= 2 && cosine > 0.05f )
		{
			var eye = Isl.FromSbox( Camera.Main.WorldPosition );
			float pixelAngle = 2f * tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / max( iResolution.y, 1f );
			float childCell = (radius + hmax) * acos( cosine ) * 0.0625f * stretch;
			float near = capNear >= 0f ? capNear : (world - eye).Length - sphere;
			if ( childCell < MinCellPixels * pixelAngle * max( near, 0.001f ) ) error = 0f;
		}
		var sbox = Isl.ToSbox( world );
		sphereOut = new Vector4( sbox.x, sbox.y, sbox.z, sphere / Isl.Inch );
		errorOut = error * stretch / Isl.Inch;
		return true;
	}

	/// <summary>Imported props retain their usual deformation and materials. Bound the complete
	/// wind/drape envelope before transporting the chart sphere through the planetary map.</summary>
	public static GeometryBounds Prop( Prop prop, GeometryBounds bounds )
	{
		var centre = Isl.FromSbox( bounds.Center );
		// pad: how far the wind can carry a vertex beyond the rest pose. It widens culling only (GeometryBounds.CullPad):
		// the LOD sees the rest pose and its static error, so the cut never breathes with the gusts (UE5's WPO rule).
		float radius = bounds.Radius * Isl.Inch, error = bounds.Error * Isl.Inch, pad = 0f;
		var origin = Isl.FromSbox( prop.WorldPosition );
		if ( prop.TerrainDrape )
		{
			float bottom = max( centre.y - radius - origin.y, 0f ), top = max( centre.y + radius - origin.y, 0f );
			centre.y = (bottom + top) * 0.5f + 0.012f;
			float vertical = PlanetGeography.MaximumHeight + (top - bottom) * 0.5f;
			radius = sqrt( radius * radius + vertical * vertical );
			error += PlanetGeography.MaximumHeight * 2f;
		}
		else if ( prop.Kind != 0 && prop.Sway > 0f )
		{
			var weather = Weather.Read();
			float wave;
			var wind = Light.Wind( weather, new Vector2( origin.x, origin.z ), out wave );
			float height = max( centre.y + radius - origin.y, 0f ) / max( prop.Height, 0.1f );
			float lean = wind.Length * (prop.Kind == 1 ? 1.4f : 0.8f) * height * height * prop.Sway * max( prop.Height, 0.3f );
			float vertical = 0.25f * lean * lean / max( prop.Height, 0.3f );
			float flutter = abs( 0.004f + 0.0015f * weather.WindStrength ) * height * prop.Sway * 1.53622915f;
			pad = sqrt( lean * lean + vertical * vertical ) + flutter;
		}
		var frame = PlanetSpace.Frame();
		float chartStretch = max( 1f, 1f + (abs( centre.y ) + radius) / frame.PhysicalRadius );
		var relative = PlanetSpace.ToWorldAt( centre, frame.PhysicalRadius ) + new Vector3( 0f, frame.PhysicalRadius, 0f );
		float physicalRadius = radius * chartStretch;
		var projected = ProjectSphere( frame, relative, physicalRadius );
		bounds.Center = Isl.ToSbox( new Vector3( projected.x, projected.y, projected.z ) );
		bounds.Radius = projected.w / Isl.Inch;
		float projection = chartStretch * max( 1f, projected.w / max( physicalRadius, 0.00001f ) );
		bounds.Error = error * projection / Isl.Inch;
		bounds.CullPad = pad * projection / Isl.Inch;
		bounds.Valid = true;
		return bounds;
	}
}
