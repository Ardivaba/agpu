using static Sandbox.Gpu.Glsl;

/// <summary>Every land shares the loaded scanned materials (the island's scans), with a continuous spherical texture frame.</summary>
public struct ScanSample
{
	public Vector4 Albedo;
	public Vector4 Maps;
	public Vector3 Normal;
}

public sealed partial class Terrain
{
	static ScanSample ScanTriplanar( Texture color, Texture normal, Texture noise, int tile, float metres, Vector3 p, Vector3 N, float footprint )
	{
		return ScanTriplanarGrad( color, normal, noise, tile, metres, p, N, footprint, Vector3.Zero, Vector3.Zero, false );
	}
	// Geological scans are independent repeat textures: no atlas inset can move their coordinates with the camera.
	static Vector4 GeologicalRepeatTile( Texture texture, Vector2 uv, Vector2 dx, Vector2 dy )
	{
		return texture.SampleGrad( uv, dx, dy );
	}
	static ScanSample ScanTriplanarGrad( Texture color, Texture normal, Texture noise, int tile, float metres, Vector3 p, Vector3 N, float footprint, Vector3 dpdx, Vector3 dpdy, bool geological )
	{
		var weights = pow( abs( N ), new Vector3( 6f ) );
		weights /= weights.x + weights.y + weights.z;
		ScanSample result = new ScanSample();
		for ( int axis = 0; axis < 3; axis++ )
		{
			float weight = axis == 0 ? weights.x : axis == 1 ? weights.y : weights.z;
			if ( weight < 0.015f ) continue;
			var uv = axis == 0 ? new Vector2( p.z, p.y ) : axis == 1 ? new Vector2( p.x, p.z ) : new Vector2( p.x, p.y );
			var dx = new Vector2( footprint / metres, 0f );
			var dy = new Vector2( 0f, footprint / metres );
			if ( geological )
			{
				dx = (axis == 0 ? new Vector2( dpdx.z, dpdx.y ) : axis == 1 ? new Vector2( dpdx.x, dpdx.z ) : new Vector2( dpdx.x, dpdx.y )) / metres;
				dy = (axis == 0 ? new Vector2( dpdy.z, dpdy.y ) : axis == 1 ? new Vector2( dpdy.x, dpdy.z ) : new Vector2( dpdy.x, dpdy.y )) / metres;
			}
			uv /= metres;
			// Anti-tiling: noise cells of about two repeats pick one of 13 variants of the scan, each shifted AND turned
			// (a shift alone keeps the scan's grain direction, which reads as a grid from afar); neighbouring variants
			// cross-fade. The normal map turns back with its variant.
			var phasePoint = uv * 0.45f + tile * 17f;
			var cell = floor( phasePoint );
			var fraction = phasePoint - cell;
			var smooth = fraction * fraction * (3f - 2f * fraction);
			float phase = noise.SampleLinear( (cell + smooth + 0.5f) / 256f ).r * 13f;
			float index = MathF.Floor( phase ), blend = smoothstep( 0.25f, 0.75f, fract( phase ) );
			Vector4 A = Vector4.Zero, M = Vector4.Zero;
			for ( int variant = 0; variant < 2; variant++ )
			{
				float w = variant == 0 ? 1f - blend : blend;
				if ( w <= 0.001f ) continue;
				float v = index + variant;
				float turn = v * 2.3999632f, c = MathF.Cos( turn ), s = MathF.Sin( turn );
				var vuv = new Vector2( uv.x * c - uv.y * s, uv.x * s + uv.y * c ) + new Vector2( MathF.Sin( 3f * v ), MathF.Sin( 7f * v ) );
				var vdx = new Vector2( dx.x * c - dx.y * s, dx.x * s + dx.y * c );
				var vdy = new Vector2( dy.x * c - dy.y * s, dy.x * s + dy.y * c );
				var a = geological ? GeologicalRepeatTile( color, vuv, vdx, vdy ) : AtlasTile( color, tile, vuv, vdx, vdy );
				var m = geological ? GeologicalRepeatTile( normal, vuv, vdx, vdy ) : AtlasTile( normal, tile, vuv, vdx, vdy );
				var xy = new Vector2( m.x * 2f - 1f, m.y * 2f - 1f );
				xy = new Vector2( xy.x * c + xy.y * s, -xy.x * s + xy.y * c );
				m = new Vector4( xy.x * 0.5f + 0.5f, xy.y * 0.5f + 0.5f, m.z, m.w );
				A += a * w;
				M += m * w;
			}
			var tn = UnpackNormal( M );
			var n = axis == 0 ? new Vector3( MathF.Abs( tn.z ) * N.x, tn.y * 0.55f + N.y, tn.x * 0.55f + N.z )
				: axis == 1 ? new Vector3( tn.x * 0.55f + N.x, MathF.Abs( tn.z ) * N.y, tn.y * 0.55f + N.z )
				: new Vector3( tn.x * 0.55f + N.x, tn.y * 0.55f + N.y, MathF.Abs( tn.z ) * N.z );
			result.Albedo += A * weight;
			result.Maps += M * weight;
			result.Normal += n * weight;
		}
		result.Normal = result.Normal.Normal;
		return result;
	}

	// Dedicated repeat material bindings preserve the Terrain component's native layout.
	// Hex weights and patch transforms depend only on body-fixed metres. Explicit gradients never include a cell jump.
	static Vector2 GeologicalRotate( Vector2 v, int turn )
	{
		return turn == 0 ? v : turn == 1 ? new Vector2( -v.y, v.x ) : turn == 2 ? -v : new Vector2( v.y, -v.x );
	}
	static float GeologicalFootprint( Vector3 dx, Vector3 dy )
	{
		float a = dot( dx, dx ), b = dot( dx, dy ), c = dot( dy, dy );
		float major2 = 0.5f * (a + c + sqrt( max( (a - c) * (a - c) + 4f * b * b, 0f ) ));
		var area = cross( dx, dy );
		float minor2 = dot( area, area ) / max( major2, 0.0000000001f );
		// Conservative 8x gate; actual SampleGrad still uses the complete derivatives and native 16x sampler.
		return sqrt( max( minor2, major2 / 64f ) );
	}
	static ScanSample GeologicalHex( Texture color, Texture maps, Vector2 uv, Vector2 dx, Vector2 dy, bool withNormals )
	{
		var grid = new Vector2( uv.x - uv.y * 0.577350269f, uv.y * 1.154700538f );
		var cell = floor( grid );
		var f = grid - cell;
		bool upper = f.x + f.y > 1f;
		var bary = upper ? new Vector3( f.x + f.y - 1f, 1f - f.x, 1f - f.y ) : new Vector3( 1f - f.x - f.y, f.x, f.y );
		var bary2 = bary * bary;
		var sharpened = bary2 * bary2 * bary2 * bary;
		// Continuous compact support: negligible patches reach zero before their texture samples.
		float support = max( max( sharpened.x, sharpened.y ), sharpened.z ) * 0.001f;
		// One accumulator per distinct value: the albedo's three channels are one luminance, the maps' x and y one 0.5
		// weight and the normal's z zero, so the live sums are 8 values instead of 12 through the three fetches.
		float lumSum = 0f, glossSum = 0f, halfSum = 0f, heightSum = 0f, aoSum = 0f;
		var slopeSum = Vector2.Zero;
		float total = 0f;
		for ( int patch = 0; patch < 3; patch++ )
		{
			float w = max( (patch == 0 ? sharpened.x : patch == 1 ? sharpened.y : sharpened.z) - support, 0f );
			if ( w <= 0f ) continue;
			var vertex = cell + (patch == 0 ? (upper ? new Vector2( 1f ) : Vector2.Zero)
				: patch == 1 ? (upper ? new Vector2( 0f, 1f ) : new Vector2( 1f, 0f ))
				: (upper ? new Vector2( 1f, 0f ) : new Vector2( 0f, 1f )));
			uint hash = Random.Hash( (uint)(int)vertex.x * 1597334677u ^ (uint)(int)vertex.y * 3812015801u );
			int turn = (int)(hash & 3u);
			float scale = mix( 0.75f, 1.35f, Random.Float( hash + 17u ) );
			var center = new Vector2( vertex.x + vertex.y * 0.5f, vertex.y * 0.866025404f );
			var offset = new Vector2( Random.Float( hash + 1u ), Random.Float( hash + 2u ) );
			var sampleUv = GeologicalRotate( uv - center, turn ) * scale + offset;
			var sampleDx = GeologicalRotate( dx, turn ) * scale;
			var sampleDy = GeologicalRotate( dy, turn ) * scale;
			// One repeat-safe fetch supplies luminance, roughness, height and AO, including colour-only distant pixels.
			Vector4 A = color.SampleGrad( sampleUv, sampleDx, sampleDy );
			float luminance = A.x * A.x * (A.x * 0.305306f + 0.682171f) + A.x * 0.012522f;
			w *= 0.4f + 0.6f * clamp( luminance / 0.24f, 0f, 1f );
			if ( withNormals )
			{
				Vector4 M = maps.SampleGrad( sampleUv, sampleDx, sampleDy );
				var tn = UnpackNormal( M );
				var xy = GeologicalRotate( new Vector2( tn.x, tn.y ), (4 - turn) & 3 );
				// Blend height gradients and apply the transpose UV transform; the normal texture is unchanged.
				slopeSum += xy * (scale * w / max( tn.z, 0.15f ));
			}
			lumSum += luminance * w;
			glossSum += A.y * w;
			halfSum += 0.5f * w;
			heightSum += A.z * w;
			aoSum += A.w * w;
			total += w;
		}
		ScanSample result = new ScanSample();
		float lum = lumSum / total, half = halfSum / total;
		result.Albedo = new Vector4( lum, lum, lum, glossSum / total );
		result.Maps = new Vector4( half, half, heightSum / total, aoSum / total );
		result.Normal = withNormals ? normalize( new Vector3( slopeSum.x / total, slopeSum.y / total, 1f ) ) : new Vector3( 0f, 0f, 1f );
		return result;
	}
	ScanSample GeologicalRepeat( Texture color, Texture maps, float metres, Vector3 point, Vector3 normal, Vector3 dpdx, Vector3 dpdy, bool withNormals )
	{
		var weights = pow( abs( normal ), new Vector3( 6f ) );
		weights /= weights.x + weights.y + weights.z;
		// GeologicalHex returns equal albedo xyz and maps xy: one sum each (9 live sums instead of 12 through the axes).
		float lumSum = 0f, glossSum = 0f, halfSum = 0f, heightSum = 0f, aoSum = 0f;
		var normalSum = Vector3.Zero;
		float total = 0f;
		for ( int axis = 0; axis < 3; axis++ )
		{
			float weight = axis == 0 ? weights.x : axis == 1 ? weights.y : weights.z;
			if ( weight < 0.015f ) continue;
			var uv = (axis == 0 ? new Vector2( point.z, point.y ) : axis == 1 ? new Vector2( point.x, point.z ) : new Vector2( point.x, point.y )) / metres;
			var dx = (axis == 0 ? new Vector2( dpdx.z, dpdx.y ) : axis == 1 ? new Vector2( dpdx.x, dpdx.z ) : new Vector2( dpdx.x, dpdx.y )) / metres;
			var dy = (axis == 0 ? new Vector2( dpdy.z, dpdy.y ) : axis == 1 ? new Vector2( dpdy.x, dpdy.z ) : new Vector2( dpdy.x, dpdy.y )) / metres;
			var sample = GeologicalHex( color, maps, uv, dx, dy, withNormals );
			var tn = sample.Normal;
			var n = axis == 0 ? new Vector3( abs( tn.z ) * normal.x, tn.y * 0.45f + normal.y, tn.x * 0.45f + normal.z )
				: axis == 1 ? new Vector3( tn.x * 0.45f + normal.x, abs( tn.z ) * normal.y, tn.y * 0.45f + normal.z )
				: new Vector3( tn.x * 0.45f + normal.x, tn.y * 0.45f + normal.y, abs( tn.z ) * normal.z );
			lumSum += sample.Albedo.x * weight;
			glossSum += sample.Albedo.w * weight;
			halfSum += sample.Maps.x * weight;
			heightSum += sample.Maps.z * weight;
			aoSum += sample.Maps.w * weight;
			normalSum += n * weight;
			total += weight;
		}
		ScanSample result = new ScanSample();
		float lum = lumSum / total, half = halfSum / total;
		result.Albedo = new Vector4( lum, lum, lum, glossSum / total );
		result.Maps = new Vector4( half, half, heightSum / total, aoSum / total );
		result.Normal = normalSum.Normal;
		return result;
	}

	/// <summary>An airless rocky world (the Moon, Mercury, Phobos, Deimos): its plain-rock surface is regolith, cratered at
	/// every scale and lit by the lunar photometric law (PlanetTerrain.ShadeSolidRelative).</summary>
	public static bool Regolith( PlanetSurfaceBody body ) => body.Kind == 1 && body.AtmosphereDensity <= 0f && body.MaterialStyle == 0;

	/// <summary>
	/// Impact craters in four size bands over the material: bowls with raised rims (normal only; the mesh keeps the
	/// large-scale shape), darker floors, bright fresh ejecta, and the dark maria / bright highlands of the broad albedo.
	/// One jittered crater per lattice cell (kept inside its cell, so one cell test per band), filtered out as a band's
	/// detail drops below the pixel footprint. Body-fixed, so the material cache stores it once.
	/// </summary>
	/// <summary>The crater of one size band whose cell holds this point, if any: the tangent offset from its centre, its
	/// radius and freshness (0 old and worn .. 1 fresh). Shared by the material and the crater shadows so they agree.</summary>
	public static bool CraterAt( int band, Vector3 point, out Vector3 offset, out float craterRadius, out float fresh )
	{
		offset = Vector3.Zero; craterRadius = 1f; fresh = 0f;
		float size = band == 0 ? 1.6f : band == 1 ? 5.5f : band == 2 ? 17f : 55f;
		var cell = floor( point / size );
		var key = cell + new Vector3( band * 17.31f, band * 3.7f, band * 29.1f );
		// a power law: small craters everywhere, large ones rare
		float density = band == 0 ? 0.8f : band == 1 ? 0.5f : band == 2 ? 0.32f : 0.22f;
		if ( Isl.Hash13( key ) > density ) return false;
		var jitter = new Vector3( Isl.Hash13( key + 1.7f ), Isl.Hash13( key + 5.3f ), Isl.Hash13( key + 9.1f ) ) * 0.4f + new Vector3( 0.3f );
		var up = point.Normal;
		var centre = ((cell + jitter) * size).Normal * point.Length;
		craterRadius = size * (0.08f + 0.21f * Isl.Hash13( key + 13.9f ));
		offset = point - centre;
		offset -= up * dot( offset, up );
		fresh = Isl.Hash13( key + 21.3f );
		fresh *= fresh * fresh;
		return true;
	}
	static float CraterDepth( float fresh ) => mix( 0.05f, 0.2f, fresh );

	/// <summary>
	/// Sunlight reaching a regolith point past the crater rims: a bowl of depth d (radius units) shades the floor point p
	/// (radius units) when d (p.s + sqrt((p.s)^2 + 1 - |p|^2)) exceeds the tangent of the sun's elevation, s the sun's
	/// horizontal direction. Exact for the material's paraboloid bowls; airless, so the shadow is black but for the bounce.
	/// </summary>
	public static float CraterShadow( Vector3 point, Vector3 surfaceNormal, Vector3 sun, float footprint )
	{
		var up = dot( surfaceNormal, surfaceNormal ) > 1e-8f ? surfaceNormal.Normal : point.Normal;   // the bowl lies on the local slope
		float elevation = dot( sun, up );
		if ( elevation <= 0f ) return 1f;
		var horizontal = sun - up * elevation;
		float h = horizontal.Length;
		if ( h < 1e-4f ) return 1f;
		horizontal /= h;
		float t = elevation / h;
		float lit = 1f;
		for ( int band = 0; band < 4; band++ )
		{
			float size = band == 0 ? 1.6f : band == 1 ? 5.5f : band == 2 ? 17f : 55f;
			float fade = 1f - smoothstep( size * 0.03f, size * 0.12f, footprint );
			if ( fade <= 0f ) continue;
			Vector3 offset; float craterRadius, fresh;
			if ( !CraterAt( band, point, out offset, out craterRadius, out fresh ) ) continue;
			var p = offset / craterRadius;
			float pp = dot( p, p );
			if ( pp >= 1f ) continue;
			float ps = dot( p, horizontal );
			float reach = CraterDepth( fresh ) * (ps + MathF.Sqrt( MathF.Max( ps * ps + 1f - pp, 0f ) ));
			lit *= 1f - fade * smoothstep( t * 0.85f, t * 1.15f, reach );
		}
		return lit;
	}

	Surf Craters( Vector3 point, Surf s, float footprint )
	{
		var slope = Vector3.Zero;
		float albedo = 1f, cavity = 0f;
		for ( int band = 0; band < 4; band++ )
		{
			float size = band == 0 ? 1.6f : band == 1 ? 5.5f : band == 2 ? 17f : 55f;
			float fade = 1f - smoothstep( size * 0.03f, size * 0.12f, footprint );
			if ( fade <= 0f ) continue;
			Vector3 offset; float craterRadius, fresh;
			if ( !CraterAt( band, point, out offset, out craterRadius, out fresh ) ) continue;
			float r = offset.Length / craterRadius;
			if ( r > 2.4f ) continue;
			// Most craters are old: shallow, their rims worn soft. A few are fresh: deep bowls, sharp rims, bright ejecta.
			float depth = CraterDepth( fresh ), rimHeight = mix( 0.015f, 0.055f, fresh ), rimWidth = mix( 0.4f, 0.2f, fresh );
			float rim = (r - 1f) / rimWidth;
			float dhdr = (r < 1f ? 2f * depth * r : 0f) - rimHeight * 2f * rim / rimWidth * MathF.Exp( -rim * rim );
			slope += offset / MathF.Max( offset.Length, 1e-5f ) * dhdr * fade;
			float ray = (r - 1.2f) / 0.5f;
			float tone = r < 1f ? mix( 0.95f, 0.86f, fresh ) + 0.05f * r : 1f + 0.45f * fresh * MathF.Exp( -ray * ray );
			albedo *= mix( 1f, tone, fade );
			cavity += (r < 1f ? 1f - r * r : 0f) * fade;
		}
		// maria (dark basalt plains) and highlands (bright anorthosite), body-fixed and broad
		float mare = smoothstep( 0.38f, 0.62f, FastNoise( new Vector2( point.x + point.y * 0.37f, point.z - point.y * 0.21f ) * 0.0055f ) );
		s.Albedo *= mix( 1.16f, 0.66f, mare ) * albedo;
		// overlapping walls add up; cap the tilt so no wall turns past the light into a black sliver
		float tilt = slope.Length;
		if ( tilt > 0.55f ) slope *= 0.55f / tilt;
		s.N = (s.N - slope).Normal;
		s.Ao *= 1f - 0.18f * Math.Clamp( cavity, 0f, 1f );
		return s;
	}

	Surf GeologicalMaterial( PlanetSurfaceBody body, Vector3 point, Vector3 normal, Vector3 dpdx, Vector3 dpdy, float distance, float pixelAngle, Vector4 biome, bool detailed )
	{
		var up = point.Normal;
		float slope = 1f - clamp( dot( normal, up ), 0f, 1f );
		float footprint = max( max( dpdx.Length, dpdy.Length ), max( distance * pixelAngle * 0.25f, 0.00001f ) );
		float broad = FastNoise( new Vector2( point.x + point.y * 0.37f, point.z ) * 0.045f );
		bool ice = body.MaterialStyle == 2;
		bool volcanic = body.MaterialStyle == 1 || body.MaterialStyle == 5;
		float fracture = clamp( biome.z, 0f, 1f );
		float province = smoothstep( 0.25f, 0.72f, biome.w * 0.72f + biome.y * 0.28f );
		float rock = ice || volcanic ? 1f : max( smoothstep( 0.18f, 0.45f, slope ), fracture * 0.6f );
		// Orbital display colors are not reflectance: dust, organics and basalt are darker than clouds.
		var dust = body.Tint * 0.65f;
		if ( body.MaterialStyle == 4 ) dust = body.Tint * 0.20f + new Vector3( 0.012f, 0.009f, 0.004f );
		else if ( body.MaterialStyle == 5 ) dust = new Vector3( Isl.Luma( body.Tint ) * 0.24f ) * new Vector3( 1.08f, 1f, 0.91f );
		else if ( body.MaterialStyle == 1 ) dust = mix( body.Tint * 0.8f, new Vector3( 0.06f, 0.035f, 0.02f ), fracture * 0.85f );
		else if ( ice )
		{
			// Existing geology, not camera noise, separates old dark regolith from younger exposed grooved ice.
			var dark = body.Tint * 0.24f + new Vector3( 0.006f, 0.008f, 0.009f );
			var bright = mix( body.Tint * new Vector3( 0.76f, 0.90f, 1.10f ), new Vector3( 0.42f, 0.46f, 0.48f ), 0.35f );
			dust = mix( dark, bright, province );
		}
		else if ( body.MaterialStyle == 3 ) dust *= mix( new Vector3( 0.84f, 0.76f, 0.68f ), new Vector3( 1.1f, 1f, 0.89f ), biome.y );
		dust *= mix( 0.78f, 1.16f, clamp( biome.y * 0.65f + broad * 0.35f, 0f, 1f ) );
		var stone = ice ? mix( dust, new Vector3( 0.13f, 0.075f, 0.04f ), fracture * 0.55f ) : dust * mix( 0.60f, 0.94f, broad );
		if ( ice )
		{
			// Coherent metre-scale groove staining between the cached planetary fissures and the scan.
			// Analytic footprint filtering changes contrast only; the line positions never follow the viewer.
			float wave = dot( point, new Vector3( 0.63f, 0.21f, -0.75f ) ) * 0.41f + sin( dot( point, new Vector3( 0.19f, -0.91f, 0.36f ) ) * 0.09f ) * 1.2f;
			float resolved = 1f - smoothstep( 0.35f, 1.5f, footprint * 0.55f );
			float groove = smoothstep( 0.62f, 0.96f, abs( sin( wave ) ) );
			stone *= 1f - mix( 0.17f, groove * 0.38f, resolved ) * province * (1f - fracture * 0.5f);
		}
		const float microAoMean = 0.98285f;
		// Repeat-safe meso rock retains colour under grazing anisotropic filtering; normal detail is filtered separately.
		float colorFootprint = max( GeologicalFootprint( dpdx, dpdy ), distance * pixelAngle * 0.25f );
		float detail = 1f - smoothstep( 0.65f, 2.4f, colorFootprint );
		float normalDetail = 1f - smoothstep( 0.12f, 0.65f, footprint );
		if ( detail <= 0f || !detailed ) return GeologicalAverage( dust, stone, normal, ice, fracture, province, rock );
		var materials = Scene.First<WorldTerrainMaterials>();
		if ( !materials.IsValid() ) return GeologicalAverage( dust, stone, normal, ice, fracture, province, rock );
		var jointColor = ice ? GeologicalJointColor( dust, fracture ) : Vector3.Zero;
		var color = Vector3.Zero;
		var mappedNormal = Vector3.Zero;
		float roughness = 0f, ao = 0f;
		// At most the same two layers as the old nonliving path; ice/basalt need only the rock layer.
		for ( int layer = 0; layer < 2; layer++ )
		{
			float weight = layer == 0 ? 1f - rock : rock;
			if ( weight < 0.015f ) continue;
			float dustDetail = 1f - smoothstep( 0.06f, 0.22f, footprint );
			if ( layer == 0 && dustDetail <= 0f )
			{
				color += dust * weight; mappedNormal += normal * weight;
				roughness += 0.9739f * weight; ao += 0.95884f * weight;
				continue;
			}
			var sample = layer == 0
				? ScanTriplanarGrad( materials.GrainAlbedo, materials.GrainNormal, NoiseTex, T_GRAIN, 1.25f, point, normal, footprint, dpdx, dpdy, true )
				: GeologicalRepeat( materials.CliffSurface, materials.CliffNormal, ice ? 8f : 6f, point, normal, dpdx, dpdy, normalDetail > 0f );
			var sampleColor = new Vector3( sample.Albedo.x, sample.Albedo.y, sample.Albedo.z );
			float luminance = Isl.Luma( layer == 0 ? Isl.ToLinear( sampleColor ) : sampleColor );
			float contrast = clamp( luminance / (layer == 0 ? 0.225f : 0.12f), 0.32f, 1.75f );
			// Dark regolith keeps broad texture/roughness without exposing every cliff joint as bright cobbles.
			if ( ice ) contrast = mix( 1f, contrast, mix( 0.42f, 0.92f, province ) );
			var albedo = (layer == 0 ? dust : stone) * contrast;
			if ( ice )
			{
				// The rock scan's cracks become blue-grey ice joints, with ochre material in the large fissures.
				float joint = smoothstep( 0.35f, 0.72f, 1f - sample.Maps.z );
				albedo = mix( albedo, jointColor, joint * mix( 0.23f, 0.65f, province ) );
			}
			if ( layer == 0 )
			{
				albedo = mix( dust, albedo, dustDetail );
				sample.Normal = mix( normal, sample.Normal, dustDetail ).Normal;
			}
			color += albedo * weight;
			mappedNormal += sample.Normal * weight;
			roughness += (ice ? mix( 0.9f, mix( 0.28f, 0.76f, sample.Albedo.w ), province ) : mix( 0.72f, 0.98f, sample.Albedo.w )) * weight;
			ao += mix( 1f, clamp( sample.Maps.w, 0.35f, 1f ), 0.60f ) * weight;
		}
		Surf result = GeologicalAverage( dust, stone, normal, ice, fracture, province, rock );
		var average = result.Albedo;
		result.N = mix( normal, mappedNormal.Normal, normalDetail * (ice ? mix( 0.25f, 0.8f, province ) : 1f) ).Normal;
		result.Albedo = mix( average, color, detail );
		result.Rough = mix( result.Rough, roughness, detail );
		result.Ao = mix( result.Ao, ao * microAoMean, detail );
		float micro = (1f - smoothstep( 0.008f, 0.03f, footprint )) * detail;
		if ( micro > 0.001f )
		{
			var grain = ScanTriplanarGrad( materials.GrainAlbedo, materials.GrainNormal, NoiseTex, T_GRAIN, 0.18f, point, normal, footprint, dpdx, dpdy, true );
			result.N = mix( result.N, grain.Normal, micro * (ice ? 0.16f : 0.3f) ).Normal;
			result.Albedo *= mix( 1f, clamp( Isl.Luma( Isl.ToLinear( new Vector3( grain.Albedo.x, grain.Albedo.y, grain.Albedo.z ) ) ) / 0.225f, 0.6f, 1.35f ), micro * 0.18f );
			result.Ao *= mix( 1f, mix( 1f, grain.Maps.w, 0.25f ) / microAoMean, micro );
		}
		return result;
	}

	// The blue-grey ice joints (ochre in the large fissures) of the rock scan's cracks.
	static Vector3 GeologicalJointColor( Vector3 dust, float fracture )
	{
		return mix( dust * new Vector3( 0.30f, 0.46f, 0.62f ), new Vector3( 0.13f, 0.075f, 0.04f ), fracture );
	}
	// The untextured surface: measured means of T_GRAIN and G_CLIFF, after decoding and the contrast clamp, keeping
	// unresolved ice joints and occlusion so changing mip/detail level does not brighten the ground.
	static Surf GeologicalAverage( Vector3 dust, Vector3 stone, Vector3 normal, bool ice, float fracture, float province, float rock )
	{
		const float microAoMean = 0.98285f;
		var stoneAverage = stone * 0.967f;
		if ( ice )
		{
			var jointColor = GeologicalJointColor( dust, fracture );
			float c = mix( 0.42f, 0.92f, province ), j = mix( 0.23f, 0.65f, province );
			stoneAverage = stone * (1f - c + c * 0.967f - j * ((1f - c) * 0.284585f + c * 0.246831f)) + jointColor * (j * 0.284585f);
		}
		Surf result = new Surf();
		result.Albedo = mix( dust, stoneAverage, rock ); result.N = normal;
		result.Rough = ice ? mix( 0.9f, 0.67188f, province ) : mix( 0.9739f, 0.93227f, rock );
		result.Ao = mix( 0.95884f, 0.86959f, rock ) * microAoMean;
		result.F0 = ice ? 0.02f : 0.035f;
		return result;
	}

	/// <summary>Compatibility entry point; prefer SolidMaterialRelative when the relative position is available.</summary>
	public Surf SolidMaterial( PlanetBody body, Vector3 canonical, Vector3 normal, Vector3 ray, float distance, float pixelAngle, Vector4 biome )
	{
		return SolidMaterialRelative( body, body.ToRelative( canonical ), normal, ray, distance, pixelAngle, biome );
	}
	/// <summary>Body-relative metres in canonical axes; never reconstruct a far solar-system position here.</summary>
	public Surf SolidMaterialRelative( PlanetBody body, Vector3 materialPoint, Vector3 normal, Vector3 ray, float distance, float pixelAngle, Vector4 biome )
	{
		return SolidMaterialPrepared( body.ReadSurfaceBody(), materialPoint, normal, ray, distance, pixelAngle, biome );
	}
	public Surf SolidMaterialPrepared( PlanetSurfaceBody body, Vector3 materialPoint, Vector3 normal, Vector3 ray, float distance, float pixelAngle, Vector4 biome )
	{
		// Evaluate real screen derivatives before the material-layer and triplanar-axis branches.
		var dpdx = dFdx( materialPoint );
		var dpdy = dFdy( materialPoint );
		return SolidMaterialGrad( body, materialPoint, normal, normal, ray, distance, pixelAngle, biome, dpdx, dpdy, true );
	}
	/// <summary>The material with explicit derivatives of the material point (a kernel passes a cache texel's axes).
	/// detailed = false returns the untextured surface the scanned detail fades to at large footprints: the same
	/// averages, weights, wetness and F0, and none of the texture work (PlanetMaterialCache blends it under its pages).
	/// decision: the normal the ground's masks read (slope, rock, snow, the wind's lee), at the map texel's fixed scale
	/// (PlanetGeography.DecisionNormal), so what the ground is never depends on the level or footprint shading it (UE5's
	/// weightmap: a layer changes only where its data changes). normal shades: triplanar weights and the lit surface.</summary>
	public Surf SolidMaterialGrad( PlanetSurfaceBody body, Vector3 materialPoint, Vector3 normal, Vector3 decision, Vector3 ray, float distance, float pixelAngle, Vector4 biome, Vector3 dpdx, Vector3 dpdy, bool detailed )
	{
		if ( !body.HasVegetation )
		{
			var geological = GeologicalMaterial( body, materialPoint, normal, dpdx, dpdy, distance, pixelAngle, biome, detailed );
			if ( !Regolith( body ) ) return geological;
			float craterFootprint = max( max( dpdx.Length, dpdy.Length ), max( distance * pixelAngle * 0.25f, 0.00001f ) );
			return Craters( materialPoint, geological, craterFootprint );
		}
		var up = materialPoint.Normal;
		float height = materialPoint.Length - body.Radius;
		float slope = 1f - clamp( dot( normal, up ), 0f, 1f );
		float footprint = MathF.Max( distance * pixelAngle, 0.0001f ) / MathF.Max( MathF.Abs( dot( normal, ray ) ), 0.2f );
		// What the ground is (workstream E): the same shared query every scatterer places by (Ground.At), so what
		// grows always matches what is drawn. Everywhere, authored land included.
		float broad = Ground.Broad( materialPoint );
		var ground = Ground.Mix( biome, materialPoint, decision, body.Radius, body.Seed, body.Pole, body.AuthoredLand );
		var sandAverage = new Vector3( 0.48f ) * new Vector3( 1.08f, 0.97f, 0.79f );
		var grassAverage = mix( new Vector3( 0.16f, 0.21f, 0.055f ), new Vector3( 0.045f, 0.15f, 0.035f ), biome.y );
		grassAverage *= 0.72f + broad * 0.5f;
		var rockAverage = new Vector3( 0.21f, 0.23f, 0.18f );
		var soilAverage = new Vector3( 0.16f, 0.13f, 0.085f );
		var average = GroundAverage( ground, grassAverage, sandAverage, rockAverage, soilAverage, biome.y );
		Surf surface = new Surf();
		surface.Albedo = average;
		surface.Rough = mix( 0.92f, 0.74f, ground.Snow );
		surface.N = normal;
		surface.Ao = 1f;
		surface.F0 = mix( 0.035f, 0.008f, ground.Grass + ground.Tundra + ground.Needles + ground.Steppe );
		surface.Film = 0f;
		float detail = 1f - smoothstep( 0.35f, 1.5f, footprint );
		float wet = max( body.HasOcean ? 1f - smoothstep( -0.1f, 1.2f, height ) : 0f, ground.Wet * 0.6f );
		if ( detail <= 0f || !detailed )
		{
			surface.Albedo *= 1f - wet * 0.4f;
			surface.Rough = mix( surface.Rough, 0.42f, wet );
			return surface;
		}

		var color = Vector3.Zero;
		var mappedNormal = Vector3.Zero;
		float roughness = 0f, ao = 0f;
		var biomeMaterials = Scene.First<WorldTerrainMaterials>();
		bool biomeTextures = biomeMaterials.IsValid();
		for ( int layer = 0; layer < GroundLayers; layer++ )
		{
			float weight = MixShare( ground, layer );
			if ( weight < 0.015f || (layer >= 4 && !biomeTextures) ) continue;
			ScanSample sample;
			if ( layer == 0 ) sample = ScanTriplanar( SandAlbedo, SandNormal, NoiseTex, T_BEACH, 30f, materialPoint, normal, footprint );
			else if ( layer < 4 ) sample = ScanTriplanar( GroundAlbedo, GroundNormal, NoiseTex, layer == 1 ? G_GRASS : layer == 2 ? G_CLIFF : G_SOIL,
				layer == 1 ? 15f : layer == 2 ? 14f : 2f, materialPoint, normal, footprint );
			else if ( layer < 7 ) sample = ScanTriplanar( biomeMaterials.BiomeColdAlbedo, biomeMaterials.BiomeColdNormal, NoiseTex,
				layer == 4 ? BC_SNOW : layer == 5 ? BC_TUNDRA : BC_NEEDLES, layer == 4 ? 2.6f : layer == 5 ? 9f : 2.5f, materialPoint, normal, footprint );
			else sample = ScanTriplanar( biomeMaterials.BiomeDryAlbedo, biomeMaterials.BiomeDryNormal, NoiseTex,
				layer == 7 ? BD_SAND : layer == 8 || layer == 11 ? BD_CRACKED : layer == 9 ? BD_STEPPE : BD_LATERITE,
				layer == 7 ? 3f : layer == 8 ? 2.6f : layer == 11 ? 3.5f : 2.2f, materialPoint, normal, footprint );
			var A = sample.Albedo;
			var M = sample.Maps;
			var sampled = Isl.ToLinear( new Vector3( A.x, A.y, A.z ) );
			Vector3 albedo;
			if ( layer == 0 ) albedo = CoralSand( new Vector3( A.x, A.y, A.z ) );
			else if ( layer == 1 ) albedo = grassAverage * Math.Clamp( Isl.Luma( sampled ) / 0.18f, 0.55f, 1.5f );
			else if ( layer == 2 ) albedo = sampled * new Vector3( 0.7f, 0.7f, 0.62f );
			else if ( layer == 3 ) albedo = soilAverage * clamp( 0.8f + Isl.Luma( sampled ) * 1.5f, 0.85f, 1.15f );
			else
			{
				// Biome scans in the island's style (its beach keeps the scan's relief and little of its photographed
				// colour): the layer's own colour, the scan's shading at half contrast. Snow at less (its dark creases
				// read as marble when brightened).
				var mean = LayerMean( layer );
				float shade = Math.Clamp( Isl.Luma( sampled ) / max( Isl.Luma( mean ), 1e-3f ), 0.45f, 1.7f );
				albedo = min( LayerTarget( layer, biome.y ) * mix( 1f, shade, layer == 4 ? 0.45f : 0.5f ), new Vector3( 0.95f ) );
				if ( layer == 11 ) albedo = mix( albedo, new Vector3( 0.42f, 0.36f, 0.08f ) * clamp( Isl.Luma( sampled ) / 0.42f, 0.6f, 1.3f ), ground.Sulphur );
			}
			color += albedo * weight;
			mappedNormal += sample.Normal * weight;
			roughness += (layer < 4 ? mix( 0.7f, 0.98f, A.w ) : layer == 4 ? A.w * 0.85f : A.w) * weight;
			ao += mix( 1f, M.w, layer == 4 ? 0.2f : 0.5f ) * weight;
		}
		// Macro variation over every layer (two noise scales, 37 m and 9 m): breaks what is left of the repeats into the
		// soft patchiness of real ground.
		float macro = mix( 0.86f, 1.1f, NoiseTex.SampleLinear( (new Vector2( materialPoint.x + materialPoint.y * 0.7f, materialPoint.z - materialPoint.y * 0.4f ) / 37f) / 256f * 64f ).r )
			* mix( 0.94f, 1.05f, NoiseTex.SampleLinear( (new Vector2( materialPoint.z, materialPoint.x + materialPoint.y ) / 9f) / 256f * 64f ).r );
		color *= macro;
		// Wind ripples on the dune sand.
		if ( ground.Dune > 0.05f ) mappedNormal = SandRipples( materialPoint, up, mappedNormal.Normal, body.Pole, footprint, ground.Dune ) * max( mappedNormal.Length, 1e-4f );
		surface.N = mix( normal, mappedNormal.Normal, detail ).Normal;
		surface.Albedo = mix( average, color, detail );
		surface.Rough = mix( surface.Rough, roughness, detail );
		surface.Ao = mix( 1f, ao, detail );
		float micro = (1f - smoothstep( 0.008f, 0.04f, footprint )) * detail;
		if ( micro > 0.001f )
		{
			var grain = ScanTriplanar( SandAlbedo, SandNormal, NoiseTex, T_GRAIN, 1.8f, materialPoint, surface.N, footprint );
			surface.N = mix( surface.N, grain.Normal, micro * 0.4f ).Normal;
			surface.Albedo *= mix( 1f, clamp( 0.8f + Isl.Luma( Isl.ToLinear( new Vector3( grain.Albedo.x, grain.Albedo.y, grain.Albedo.z ) ) ), 0.85f, 1.15f ), micro * 0.35f );
			surface.Ao *= mix( 1f, grain.Maps.w, micro * 0.3f );
		}
		surface.Albedo *= 1f - wet * 0.4f;
		surface.Rough = mix( surface.Rough, 0.42f, wet );
		return surface;
	}
}
