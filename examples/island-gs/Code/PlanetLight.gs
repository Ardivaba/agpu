using static Sandbox.Gpu.Glsl;

/// <summary>
/// Planet-scale light transport that a camera-centred GI cannot see (global-illumination plan, phase 7):
/// eclipses (other bodies covering part of the Sun's disc, with a soft penumbra) and planetshine (sunlit bodies lighting
/// each other's night sides, e.g. Earthshine on the Moon). Both are analytic over the physical bodies in canonical
/// space, so they are exact at every scale and independent of the observer's projection.
/// The observed body's surface reads SolarSystem.PrepareLight's per-frame tables (the few bodies that can matter, with
/// everything that is the same for every point); any other receiver walks every body.
/// </summary>
public static class PlanetLight
{
	/// <summary>Overlap of two discs (Sun radius a, occluder radius b, centre separation d), as a fraction of the Sun's area.</summary>
	static float DiscCovered( float a, float b, float d )
	{
		if ( d <= MathF.Abs( b - a ) ) return b >= a ? 1f : (b * b) / (a * a);
		float a2 = a * a, b2 = b * b;
		float alpha = acos( clamp( (d * d + a2 - b2) / (2f * d * a), -1f, 1f ) );
		float beta = acos( clamp( (d * d + b2 - a2) / (2f * d * b), -1f, 1f ) );
		float lens = a2 * alpha + b2 * beta - 0.5f * MathF.Sqrt( MathF.Max( (-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b), 0f ) );
		return clamp( lens / (3.14159265f * a2), 0f, 1f );
	}
	/// <summary>The share of the Sun's disc one occluder (centre, radius) covers, seen from point (0 when it cannot).</summary>
	static float OccluderCovered( Vector3 point, Vector3 sunDir, float sunDistance, float sunAngle, Vector3 center, float radius )
	{
		var toBody = center - point;
		float distance = toBody.Length;
		if ( distance < 1e-3f || distance > sunDistance || dot( toBody, sunDir ) <= 0f ) return 0f;
		// Cheap reject: the occluder's disc must come within the Sun's angular radius of the line to the Sun.
		float along = dot( toBody, sunDir );
		if ( (toBody - sunDir * along).Length > radius + along * sunAngle * 1.01f ) return 0f;
		float bodyAngle = asin( clamp( radius / distance, 0f, 1f ) );
		float separation = acos( clamp( dot( toBody / distance, sunDir ), -1f, 1f ) );
		if ( separation >= sunAngle + bodyAngle ) return 0f;
		return DiscCovered( sunAngle, bodyAngle, separation );
	}

	/// <summary>Fraction of the Sun's disc visible from a canonical point (1 = no eclipse). excludeBody is the receiver.</summary>
	public static float SunVisible( Vector3 point, int excludeBody )
	{
		var solar = Scene.First<SolarSystem>();
		// The observed body's surface: this frame's table of possible occluders (SolarSystem.PrepareLight).
		if ( solar.IsValid() && excludeBody >= 0 && solar.LightReceiver == excludeBody ) return SunVisibleTabled( solar, point );
		var sunBody = GameObject.None.Get<PlanetBody>();
		foreach ( var body in Scene.All<PlanetBody>() )
			if ( body.Active && body.Kind == 4 ) { sunBody = body; break; }
		if ( !sunBody.IsValid() ) return 1f;
		var toSun = sunBody.Center - point;
		float sunDistance = toSun.Length;
		if ( sunDistance < 1e-3f ) return 1f;
		var sunDir = toSun / sunDistance;
		float sunAngle = asin( clamp( sunBody.SafeRadius() / sunDistance, 0f, 1f ) );
		float visible = 1f;
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active || body.Kind == 4 || body.BodyId == excludeBody ) continue;
			visible = MathF.Min( visible, 1f - OccluderCovered( point, sunDir, sunDistance, sunAngle, body.Center, body.SafeRadius() ) );
		}
		return visible;
	}
	static float SunVisibleTabled( SolarSystem solar, Vector3 point )
	{
		if ( !solar.SunKnown ) return 1f;
		var toSun = solar.SunPoint - point;
		float sunDistance = toSun.Length;
		if ( sunDistance < 1e-3f ) return 1f;
		var sunDir = toSun / sunDistance;
		float sunAngle = asin( clamp( solar.SunRadius / sunDistance, 0f, 1f ) );
		float visible = 1f;
		for ( int i = 0; i < solar.EclipseCount; i++ )
		{
			var entry = solar.EclipseBodies[i];
			visible = MathF.Min( visible, 1f - OccluderCovered( point, sunDir, sunDistance, sunAngle, new Vector3( entry.x, entry.y, entry.z ), entry.w ) );
		}
		return visible;
	}

	/// <summary>One sunlit body's light on a surface (before the receiver's albedo; zero when it cannot light it).</summary>
	static Vector3 ShineFrom( Vector3 point, Vector3 normal, Vector3 center, float radius, Vector3 sun, Vector3 albedo, Vector3 sunColor )
	{
		var toBody = center - point;
		float distance = toBody.Length;
		if ( distance <= radius * 1.001f ) return Vector3.Zero;
		float solid = radius * radius / (distance * distance);
		if ( solid < 1e-7f ) return Vector3.Zero;   // too small to light anything visibly
		var l = toBody / distance;
		float facing = dot( normal, l );
		if ( facing <= 0f ) return Vector3.Zero;
		// Phase: the angle at the body between the Sun and the receiver.
		float phase = acos( clamp( dot( -l, sun ), -1f, 1f ) );
		float lambert = (MathF.Sin( phase ) + (3.14159265f - phase) * MathF.Cos( phase )) / 3.14159265f;
		return albedo * sunColor * (solid * lambert * 0.6666667f * facing);
	}

	/// <summary>
	/// Light from sunlit bodies on a surface (irradiance / pi, Light.SunColor units, before the receiver's albedo).
	/// A Lambert sphere of albedo A, radius R at distance D and phase angle alpha gives E = A E_sun (R/D)^2 * Phi(alpha) * 2/3,
	/// with Phi(alpha) = (sin alpha + (pi - alpha) cos alpha) / pi. The display tint stands in for the body's albedo.
	/// </summary>
	public static Vector3 Planetshine( Env e, Vector3 point, Vector3 normal, int excludeBody )
	{
		var total = Vector3.Zero;
		var sunColor = Light.SunColor( e );
		var solar = Scene.First<SolarSystem>();
		if ( solar.IsValid() && excludeBody >= 0 && solar.LightReceiver == excludeBody )
		{
			// The observed body's surface: this frame's table (SolarSystem.PrepareLight).
			for ( int i = 0; i < solar.ShineCount; i++ )
			{
				var entry = solar.ShineBodies[i];
				var sun = solar.ShineSuns[i];
				var albedo = solar.ShineAlbedos[i];
				total += ShineFrom( point, normal, new Vector3( entry.x, entry.y, entry.z ), entry.w, new Vector3( sun.x, sun.y, sun.z ), new Vector3( albedo.x, albedo.y, albedo.z ), sunColor );
			}
			return total;
		}
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active || body.Kind == 4 || body.BodyId == excludeBody ) continue;
			var sun = PlanetSpace.SunDirectionAt( body.Center );
			var albedo = clamp( body.Tint * 0.9f, Vector3.Zero, new Vector3( 0.9f ) );
			total += ShineFrom( point, normal, body.Center, body.SafeRadius(), sun, albedo, sunColor );
		}
		return total;
	}
}
