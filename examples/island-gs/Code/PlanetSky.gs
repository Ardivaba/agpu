using static Sandbox.Gpu.Glsl;

/// <summary>Metre-space planet optics. Pure GSharp; the existing Sky and Ocean components draw it.</summary>
public static class PlanetSky
{
	/// <summary>Selection-independent orbital LOD. Finish only once the live fold is rigid, including its smoothing lag.</summary>
	public static float OrbitalBlend()
	{
		if ( !PlanetSpace.ActiveBody().IsValid() ) return 0f;
		var frame = PlanetSpace.Frame();
		if ( frame.CurvatureRadius <= 0f ) return 0f;
		var eye = PlanetSpace.WorldToCanonicalIn( frame, Isl.FromSbox( Camera.Main.WorldPosition ) );
		float altitude = (eye - frame.OriginCenter).Length - frame.PhysicalRadius;
		float bend = clamp( frame.PhysicalRadius / frame.CurvatureRadius, 0f, 1f );
		var body = PlanetSpace.ActiveBody();
		if ( body.IsValid() && !body.HasSurface ) return 1f;
		float scale = SolarWorld.AltitudeScale( body );
		return smoothstep( 650f * scale, 1000f * scale, altitude ) * smoothstep( 0.8f, 1f, bend );
	}
	public static bool UseOrbitalBody() => OrbitalBlend() >= 1f;
	public static float ReliefScale() => 1f;
	/// <summary>Solid bodies keep their displaced raster surface at every altitude; only fluid and stellar bodies use analytic spheres.</summary>
	public static bool UseSurfaceGlobe()
	{
		var body = PlanetSpace.ActiveBody();
		return body.IsValid() && !body.HasSurface && UseOrbitalBody();
	}
	/// <summary>The same physical atmosphere for active and distant bodies, with no observer-frame coordinates.</summary>
	public static Vector3 BodyAir( Env e, PlanetBody body, Vector3 ro, Vector3 rd, float limit, out float trans )
	{
		return BodyAirRelative( e, body, ro - body.Center, rd, limit, out trans );
	}
	/// <summary>Surface atmosphere without a large-position add/subtract roundtrip.</summary>
	public static Vector3 BodyAirRelative( Env e, PlanetBody body, Vector3 ro, Vector3 rd, float limit, out float trans )
	{
		trans = 1f;
		float radius = body.SafeRadius();
		var origin = ro - new Vector3( 0f, radius, 0f );
		if ( body.Kind == 4 )
		{
			var relative = -ro;
			float along = dot( relative, rd );
			if ( along <= 0f || along > limit ) return Vector3.Zero;
			float distance = (relative - rd * along).Length;
			float corona = exp( -max( distance - radius, 0f ) / max( radius * 0.025f, 0.001f ) );
			return body.Tint * (corona * 0.28f);
		}
		if ( body.AtmosphereDensity <= 0f || body.AtmosphereHeight <= 0f || limit <= 0f ) return Vector3.Zero;
		var sun = PlanetSpace.SunDirectionAt( body.Center );
		if ( body.Kind == 0 ) return AirIn( e, origin, rd, limit, radius, radius, sun, out trans );
		float top = max( radius * body.AtmosphereHeight, 0.0001f );
		float first, last;
		if ( !ShellSpan( origin, rd, radius, top, out first, out last ) ) return Vector3.Zero;
		first = max( first, 0f ); last = min( last, limit );
		if ( last <= first ) return Vector3.Zero;
		float step = (last - first) / 8f;
		float scaleHeight = max( top * 0.16f, 0.0001f );
		var tint = body.Tint / max( max( body.Tint.x, max( body.Tint.y, body.Tint.z ) ), 0.001f );
		if ( body.Kind == 1 && body.MaterialStyle == 3 ) tint = new Vector3( 0.78f, 0.43f, 0.25f );
		var glow = Vector3.Zero;
		for ( int i = 0; i < 8; i++ )
		{
			var point = origin + rd * (first + step * (i + 0.5f));
			float altitude = max( Altitude( point, radius ), 0f );
			var up = (point + new Vector3( 0f, radius, 0f )).Normal;
			float daylight = smoothstep( -0.18f, 0.2f, dot( up, sun ) );
			float edge = 1f - smoothstep( top * 0.65f, top, altitude );
			float optical = body.AtmosphereDensity * 0.25f / scaleHeight * exp( -altitude / scaleHeight ) * edge * step;
			float alpha = 1f - exp( -optical );
			glow += trans * alpha * tint * (0.008f + daylight * 0.62f);
			trans *= 1f - alpha;
		}
		return glow;
	}
	/// <summary>Material shading already includes atmosphere; solid ground must never fade into a mean-radius proxy.</summary>
	public static Vector3 BlendSurface( Env e, Vector3 world, Vector3 worldRay, float distance, Vector3 color )
	{
		return color;
	}
	public static Vector3 OrbitalBackground( Env e, Vector3 renderOrigin, Vector3 renderRay, float pixel )
	{
		var frame = PlanetSpace.Frame();
		var origin = PlanetSpace.WorldToCanonicalRigidIn( frame, renderOrigin );
		var ray = PlanetSpace.CanonicalVector( frame, renderRay ).Normal;
		var color = SpaceIn( frame, e, renderRay, pixel );
		var selected = GameObject.None.Get<PlanetBody>();
		float nearest = 1e30f;
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active || (body.Kind != 4 && (body.AtmosphereDensity <= 0f || body.AtmosphereHeight <= 0f)) ) continue;
			float distance;
			float top = body.Kind == 4 ? body.SafeRadius() * 0.15f : body.Kind == 0 ? min( 1700f, body.SafeRadius() * 0.22f ) : body.SafeRadius() * body.AtmosphereHeight;
			if ( PlanetBodiesDraw.SphereHit( origin, ray, body.Center, body.SafeRadius() + top, out distance ) && distance < nearest )
			{ selected = body; nearest = distance; }
		}
		if ( !selected.IsValid() ) return color;
		float trans;
		var air = BodyAir( e, selected, origin, ray, 1e30f, out trans );
		return color * trans + air;
	}
	public static float Altitude( Vector3 p, float radius )
	{
		if ( radius <= 0f ) return p.y;
		float r = (p + new Vector3( 0f, radius, 0f )).Length;
		return (dot( p, p ) + 2f * radius * p.y) / MathF.Max( r + radius, 0.001f );
	}
	// Keep the miniature globe's weather attached to its surface. The flat world's metre heights stay unchanged.
	public static float CloudBottom( float r ) => MathF.Min( 650f, PlanetSpace.BaseRadius() * 0.065f );
	public static float CloudTop( float r ) => MathF.Min( 1900f, PlanetSpace.BaseRadius() * 0.14f );
	public static float CloudMiddle( float r ) => (CloudBottom( r ) + CloudTop( r )) * 0.5f;
	public static float CloudScale( float r ) => Math.Clamp( 650f / (CloudTop( r ) - CloudBottom( r )), 1f, 2.5f );
	public static float AirTop( float r ) => MathF.Min( 1700f, PlanetSpace.BaseRadius() * 0.22f );
	/// <summary>The same altitude fade in flat, folded and editor views; curvature starting must not switch its range.</summary>
	public static float SkyBlend( float altitude, float baseRadius )
	{
		float top = MathF.Min( 1700f, baseRadius * 0.22f );
		float first = MathF.Min( 80f, top * 0.18f ), last = MathF.Min( 850f, top * 1.6f );
		float x = clamp( (altitude - first) / MathF.Max( last - first, 0.001f ), 0f, 1f );
		// Zero first and second derivatives at both ends keep slow entry and exit free of a visible fade boundary.
		return clamp( x * x * x * (x * (x * 6f - 15f) + 10f), 0f, 1f );
	}
	public static bool ShellSpan( Vector3 ro, Vector3 rd, float radius, float height, out float near, out float far )
	{
		// Far-body halos need closest-approach intersection; b*b-c loses metre-scale moons at solar distances.
		// Retain the expanded surface-relative form below for the nearly flat, very large curvature-radius limit.
		if ( dot( ro, ro ) > radius * radius * 4f )
		{
			var relative = ro + new Vector3( 0f, radius, 0f );
			float along = dot( relative, rd );
			var perpendicular = relative - rd * along;
			float shell = radius + height;
			float discriminant = shell * shell - dot( perpendicular, perpendicular );
			near = 1e30f; far = -1e30f;
			if ( discriminant < 0f ) return false;
			float root = sqrt( discriminant );
			near = -along - root; far = -along + root;
			return far > 0f;
		}
		float b = dot( ro, rd ) + radius * rd.y;
		// Expanded constant avoids subtracting two large, almost equal squared radii at the beach.
		float c = dot( ro, ro ) + 2f * radius * ro.y - height * (2f * radius + height);
		float h = b * b - c;
		near = 1e30f; far = -1e30f;
		if ( h < 0f ) return false;
		float q = -b - (b >= 0f ? MathF.Sqrt( h ) : -MathF.Sqrt( h ));
		float a = q, z = MathF.Abs( q ) > 0.000001f ? c / q : -b;
		near = MathF.Min( a, z ); far = MathF.Max( a, z );
		return far > 0f;
	}
	public static Vector3 Air( Env e, Vector3 ro, Vector3 rd, float limit, out float trans )
	{
		var frame = PlanetSpace.Frame();
		return AirIn( e, ro, rd, limit, frame.CurvatureRadius, PlanetSpace.BaseRadius(),
			PlanetSpace.FrameVector( frame, PlanetSpace.CanonicalSunDirection ), out trans );
	}
	/// <summary>One eight-sample atmosphere for the flat limit, live fold and physical orbital bodies.</summary>
	public static Vector3 AirIn( Env e, Vector3 ro, Vector3 rd, float limit, float radius, float baseRadius, Vector3 sun, out float trans )
	{
		trans = 1f;
		if ( limit <= 0f ) return Vector3.Zero;
		if ( radius > 0f )
		{
			// The projection stores exact flatness below bend=1e-5. Ease optical curvature out of that
			// cutoff too: nearly horizontal rays otherwise acquire a finite atmosphere chord in one frame.
			float bend = clamp( baseRadius / radius, 0f, 1f );
			float curved = smoothstep( 0.00001f, 0.001f, bend );
			radius = curved > 0.000001f ? radius / curved : 0f;
		}
		float top = MathF.Min( 1700f, baseRadius * 0.22f );
		float height = MathF.Max( MathF.Min( 260f, baseRadius * 0.035f ), 0.001f );
		float a = 0f, b = limit;
		if ( radius > 0f )
		{
			if ( !ShellSpan( ro, rd, radius, top, out a, out b ) ) return Vector3.Zero;
		}
		else if ( rd.y != 0f )
		{
			// A finite plane limit avoids turning the entire atmosphere on at the first tiny nonzero bend.
			float boundary = (top - ro.y) / rd.y;
			if ( rd.y > 0f ) b = boundary; else a = boundary;
		}
		else if ( ro.y >= top ) return Vector3.Zero;
		a = MathF.Max( a, 0f ); b = MathF.Min( b, limit );
		if ( b <= a ) return Vector3.Zero;
		float dt = (b - a) / 8f;
		float cosine = dot( rd, sun );
		float toward = MathF.Pow( MathF.Max( cosine, 0f ), 8f );
		float rayleigh = 0.75f * (1f + cosine * cosine);
		var glow = Vector3.Zero;
		for ( int i = 0; i < 8; i++ )
		{
			var p = ro + rd * (a + dt * (i + 0.5f));
			float alt = MathF.Max( Altitude( p, radius ), 0f );
			var up = radius > 0f ? (p + new Vector3( 0f, radius, 0f )).Normal : new Vector3( 0f, 1f, 0f );
			float sunUp = dot( up, sun );
			float daylight = smoothstep( -0.18f, 0.25f, sunUp ) * (1f - e.Night);
			var tint = mix( new Vector3( 0.85f, 0.32f, 0.12f ), new Vector3( 0.22f, 0.48f, 0.9f ), smoothstep( -0.05f, 0.35f, sunUp ) );
			var lit = mix( new Vector3( 0.009f, 0.018f, 0.042f ), tint * (0.9f + 0.25f * rayleigh)
				+ new Vector3( 0.5f, 0.35f, 0.18f ) * toward, daylight );
			float edge = 1f - smoothstep( top * 0.65f, top, alt );
			float density = mix( 0.0025f, 0.004f, e.RainAmount ) * MathF.Exp( -alt / height ) * edge * dt;
			float alpha = 1f - MathF.Exp( -density );
			glow += trans * alpha * lit;
			trans *= 1f - alpha;
		}
		return glow;
	}
	static Vector3 StarLayer( Vector3 d, float scale, float seed, float pixel )
	{
		var p = d * scale;
		var cell = floor( p );
		var key = new Vector2( cell.x + cell.y * 17.13f, cell.z + cell.y * 3.71f ) + seed;
		float h = Isl.Hash12( key );
		if ( h > 0.07f ) return Vector3.Zero;
		var at = new Vector3( Isl.Hash12( key + 3.1f ), Isl.Hash12( key + 19.7f ), Isl.Hash12( key + 47.3f ) ) * 0.5f + 0.25f;
		var delta = fract( p ) - at;
		float width = MathF.Max( 0.014f, pixel * scale * 0.8f );
		float energy = MathF.Min( 1f, 0.0008f / (width * width) );
		float star = MathF.Exp( -dot( delta, delta ) / (width * width) ) * (0.4f + 3f * (1f - h / 0.07f)) * energy;
		return mix( new Vector3( 1f, 0.76f, 0.52f ), new Vector3( 0.65f, 0.82f, 1f ), Isl.Hash12( key + 91f ) ) * star;
	}
	public static Vector3 Space( Env e, Vector3 rd, float pixel )
	{
		return SpaceIn( PlanetSpace.Frame(), e, rd, pixel );
	}
	public static Vector3 SpaceIn( PlanetFrame frame, Env e, Vector3 rd, float pixel )
	{
		var skyDirection = PlanetSpace.CanonicalVector( frame, rd );
		float g = dot( skyDirection, new Vector3( 0.3f, 0.85f, -0.42f ).Normal );
		float band = MathF.Exp( -g * g / 0.018f );
		float core = MathF.Pow( MathF.Max( dot( skyDirection, new Vector3( -0.75f, 0.2f, -0.62f ).Normal ), 0f ), 6f );
		float dust = MathF.Abs( g ) < 0.3f ? Isl.Noise3( skyDirection * 14f + 3f ) : 0.5f;
		var col = new Vector3( 0.025f, 0.03f, 0.052f ) * band * (0.35f + core * 2f) * (0.4f + dust);
		col += StarLayer( skyDirection, 150f, 0f, pixel ) + StarLayer( skyDirection, 65f, 27f, pixel ) * 0.7f;
		float sd = dot( skyDirection, PlanetSpace.CanonicalSunDirection );
		float disc = smoothstep( MathF.Cos( 0.008f + pixel ), MathF.Cos( MathF.Max( 0.008f - pixel, 0.001f ) ), sd );
		if ( !PlanetSpace.HasPhysicalSun ) col += Light.SunColor( e ) * (disc * 16f + MathF.Pow( MathF.Max( sd, 0f ), 512f ) * 0.12f);
		return col;
	}
	public static Vector3 Background( Env e, Vector3 ro, Vector3 rd, float pixel )
	{
		var body = PlanetSpace.ActiveBody();
		if ( body.IsValid() && body.Kind != 0 ) return OrbitalBackground( e, ro, rd, pixel );
		var frame = PlanetSpace.Frame();
		float radius = frame.CurvatureRadius, baseRadius = PlanetSpace.BaseRadius();
		float altitude = Altitude( ro, radius );
		float lift = SkyBlend( altitude, baseRadius );
		var sun = PlanetSpace.FrameVector( frame, PlanetSpace.CanonicalSunDirection );
		if ( lift >= 1f )
		{
			float orbitTrans;
			var orbitAir = AirIn( e, ro, rd, 1000000f, radius, baseRadius, sun, out orbitTrans );
			return SpaceIn( frame, e, rd, pixel ) * orbitTrans + orbitAir;
		}
		var local = PlanetSpace.ToLocalIn( frame, ro );
		var localRay = PlanetSpace.DirectionToLocalIn( frame, local, rd );
		float night = MathF.Max( e.Night, 1f - smoothstep( -0.2f, 0.2f, Light.SunDirection( local ).y ) );
		var localWeather = e;
		localWeather.Night = night;
		var ground = Light.SkyAt( localWeather, local, localRay );
		if ( lift <= 0f && night <= 0f ) return ground;
		float trans;
		var air = AirIn( e, ro, rd, 1000000f, radius, baseRadius, sun, out trans );
		var space = SpaceIn( frame, e, rd, pixel );
		return mix( ground + space * (night * 0.3f * trans), space * trans + air, lift );
	}
}
