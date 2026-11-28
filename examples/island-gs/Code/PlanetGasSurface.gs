using static Sandbox.Gpu.Glsl;

public struct GasVolumeFrame
{
	public Vector3 Center, Axis, Right, Front, Tint, Offset, Sun, StormCenter, StormEast, StormNorth;
	/// <summary>The body's turning axes (PlanetBody.SpinX..Z): the cloud deck turns with the body's real day.</summary>
	public Vector3 SpinX, SpinY, SpinZ;
	public Vector2 StormSize;
	public float Radius, Scale, Clock, Phase, Strength, IceStorm, StormStrength, StormTurn;
	public bool RedSpot;
}

/// <summary>Bounded spherical cloud shading and depth-clipped fly-through atmosphere in a body's axial frame.</summary>
public static class PlanetGasSurface
{
	// Visible-light references: science.nasa.gov/jupiter/jupiter-facts/,
	// science.nasa.gov/saturn/facts/, science.nasa.gov/uranus/facts/,
	// science.nasa.gov/neptune/neptune-facts/. Speeds and procedural weather are artistic.
	static Vector3 Rotate( Vector3 point, float angle )
	{
		float c = cos( angle ), s = sin( angle );
		return new Vector3( point.x * c - point.z * s, point.y, point.x * s + point.z * c );
	}
	static float Filter( Vector3 point ) => 1f - smoothstep( 0.3f, 1.1f, fwidth( point ).Length );
	static float Noise( Vector3 point )
	{
		float weight = Filter( point );
		return weight > 0f ? mix( 0.5f, PlanetGeography.Noise( point ), weight ) : 0.5f;
	}
	static float NoiseGradient( Vector3 point, out Vector3 gradient )
	{
		float weight = Filter( point );
		gradient = Vector3.Zero;
		if ( weight <= 0f ) return 0.5f;
		float value = PlanetGeography.NoiseGradient( point, out gradient );
		gradient *= weight;
		return mix( 0.5f, value, weight );
	}
	static float Wave( float phase ) => sin( phase ) * (1f - smoothstep( 0.65f, 2.8f, fwidth( phase ) ));
	static Vector3 StormPoint( Vector3 point, float longitude, float latitude, Vector2 size )
	{
		float vertical = sin( latitude ), horizontal = cos( latitude );
		var center = new Vector3( cos( longitude ) * horizontal, vertical, sin( longitude ) * horizontal );
		var east = new Vector3( -sin( longitude ), 0f, cos( longitude ) );
		var north = new Vector3( -cos( longitude ) * vertical, horizontal, -sin( longitude ) * vertical );
		return new Vector3( dot( point, east ) / size.x, dot( point, north ) / size.y, dot( point, center ) );
	}
	static Vector3 Vortex( Vector3 point, float longitude, float latitude, Vector2 size, float turn )
	{
		var local = StormPoint( point, longitude, latitude, size );
		float r2 = local.x * local.x + local.y * local.y;
		float angle = turn * exp( -r2 * 0.6f ) * smoothstep( 0.1f, 0.7f, local.z );
		float c = cos( angle ), s = sin( angle );
		float x = local.x * c - local.y * s, y = local.x * s + local.y * c;
		var east = new Vector3( -sin( longitude ), 0f, cos( longitude ) );
		var north = new Vector3( -cos( longitude ) * sin( latitude ), cos( latitude ), -sin( longitude ) * sin( latitude ) );
		return normalize( point + east * ((x - local.x) * size.x) + north * ((y - local.y) * size.y) );
	}
	static float StormMask( Vector3 local )
	{
		float radius = new Vector2( local.x, local.y ).Length;
		float edge = max( fwidth( radius ), 0.045f );
		return (1f - smoothstep( 0.85f - edge, 1.05f + edge, radius )) * smoothstep( 0.1f, 0.7f, local.z );
	}
	// The cloud deck is deliberately expanded for flight at this miniature system scale.
	// Its three layers and deep storms are inspired by Jupiter, not a pressure/temperature simulation.
	public static float CloudScale( float radius ) => clamp( radius * 0.0025f, 0.0001f, 45f );
	public static float NearWeight( PlanetBody body, Vector3 eye )
	{
		float scale = CloudScale( body.SafeRadius() );
		float altitude = (eye - body.Center).Length - body.SafeRadius();
		return 1f - smoothstep( scale * 10f, scale * 50f, altitude );
	}
	public static bool VolumeSpan( PlanetBody body, Vector3 origin, Vector3 direction, float stop, out float first, out float last )
	{
		var relative = body.Center - origin;
		float radius = body.SafeRadius() + CloudScale( body.SafeRadius() ) * 2.8f;
		float along = dot( relative, direction );
		var perpendicular = relative - direction * along;
		float discriminant = radius * radius - dot( perpendicular, perpendicular );
		first = 0f; last = 0f;
		if ( discriminant < 0f ) return false;
		float root = sqrt( discriminant );
		first = max( 0f, along - root );
		last = min( stop, along + root );
		return last > first;
	}
	static GasVolumeFrame PrepareVolume( PlanetBody body, float clock )
	{
		var frame = new GasVolumeFrame();
		frame.Center = body.Center; frame.Radius = body.SafeRadius(); frame.Scale = CloudScale( frame.Radius );
		frame.Axis = body.Axis.Length > 0.001f ? body.Axis.Normal : new Vector3( 0f, 1f, 0f );
		frame.Right = cross( frame.Axis, abs( frame.Axis.z ) < 0.9f ? new Vector3( 0f, 0f, 1f ) : new Vector3( 1f, 0f, 0f ) ).Normal;
		frame.Front = cross( frame.Right, frame.Axis );
		frame.Tint = body.Tint; frame.Clock = clock;
		frame.IceStorm = body.MaterialStyle == 1 ? smoothstep( 0.005f, 0.07f, body.Tint.z - body.Tint.y ) : 0f;
		frame.RedSpot = body.MaterialStyle == 2;
		frame.Strength = body.MaterialStyle == 1 ? mix( 0.13f, 0.38f, frame.IceStorm ) : frame.RedSpot ? 1f : 0.48f;
		uint hash = Random.Hash( (uint)body.Seed );
		frame.Phase = Random.Float( hash ) * 6.2831853f;
		frame.Offset = new Vector3( Random.Float( hash + 1u ), Random.Float( hash + 2u ), Random.Float( hash + 3u ) ) * 23f;
		frame.SpinX = body.SpinX; frame.SpinY = body.SpinY; frame.SpinZ = body.SpinZ;
		frame.Sun = body.DirectionToRelative( PlanetSpace.SunDirectionAt( body.Center ) );
		float longitude = frame.RedSpot ? 0.7f : frame.Phase;
		float latitude = frame.RedSpot ? -0.384f : -0.35f;
		frame.StormSize = frame.RedSpot ? new Vector2( 0.115f, 0.067f ) : new Vector2( 0.13f, 0.07f );
		frame.StormCenter = new Vector3( cos( longitude ) * cos( latitude ), sin( latitude ), sin( longitude ) * cos( latitude ) );
		frame.StormEast = new Vector3( -sin( longitude ), 0f, cos( longitude ) );
		frame.StormNorth = new Vector3( -cos( longitude ) * sin( latitude ), cos( latitude ), -sin( longitude ) * sin( latitude ) );
		frame.StormStrength = frame.RedSpot ? 1f : frame.IceStorm;
		frame.StormTurn = (3.1f + sin( frame.Clock * 0.0008f ) * 0.3f) * frame.StormStrength;
		return frame;
	}
	static float VolumeDensity( GasVolumeFrame frame, Vector3 relative, float footprint, out Vector3 light )
	{
		// Into the body's own axes: the deck is body-fixed and turns with its day (the jets drift against it).
		relative = new Vector3( dot( relative, frame.SpinX ), dot( relative, frame.SpinY ), dot( relative, frame.SpinZ ) );
		float radial = max( relative.Length, frame.Radius * 1e-6f );
		var up = relative.Length > frame.Radius * 1e-6f ? relative / radial : frame.Axis;
		float altitude = (radial - frame.Radius) / frame.Scale;
		var local = new Vector3( dot( up, frame.Right ), dot( up, frame.Axis ), dot( up, frame.Front ) );
		float jet = sin( local.y * 24f + sin( local.y * 9f + frame.Phase ) );
		var moving = Rotate( local, frame.Clock * jet * 0.00009f * frame.Strength );
		var stormPoint = new Vector3( dot( moving, frame.StormEast ) / frame.StormSize.x,
			dot( moving, frame.StormNorth ) / frame.StormSize.y, dot( moving, frame.StormCenter ) );
		float stormRadius = new Vector2( stormPoint.x, stormPoint.y ).Length;
		float stormFalloff = exp( -stormRadius * stormRadius * 0.6f ) * smoothstep( 0.1f, 0.7f, stormPoint.z );
		float storm = stormFalloff * frame.StormStrength;
		float turn = frame.StormTurn * stormFalloff;
		float turnC = cos( turn ), turnS = sin( turn );
		var swirling = normalize( moving + frame.StormEast * ((stormPoint.x * turnC - stormPoint.y * turnS - stormPoint.x) * frame.StormSize.x)
			+ frame.StormNorth * ((stormPoint.x * turnS + stormPoint.y * turnC - stormPoint.y) * frame.StormSize.y) );
		var point = swirling * (radial / frame.Scale * 0.30f) + frame.Offset;
		// Explicit ray-cone filtering: derivatives inside an early-exit volume loop are undefined.
		float coarseWeight = 1f - smoothstep( 0.35f, 1.1f, footprint * 0.30f / frame.Scale );
		float fineWeight = 1f - smoothstep( 0.35f, 1.1f, footprint * 0.81f / frame.Scale );
		float broad = coarseWeight > 0f ? mix( 0.5f, PlanetGeography.Noise( point ), coarseWeight ) : 0.5f;
		float fine = fineWeight > 0f ? mix( 0.5f, PlanetGeography.Noise( point * 2.71f + 19f ), fineWeight ) : 0.5f;
		float belt = sin( local.y * 27f + sin( local.y * 8.5f + frame.Phase ) * 1.2f );
		float billow = smoothstep( 0.30f, 0.73f, broad * 0.72f + fine * 0.28f + belt * 0.045f );
		float height = altitude - (broad - 0.5f) * 0.75f;
		// GLSL pow is undefined for negative bases, including the signed inputs to these Gaussians.
		float upperHeight = (height - 1.25f) / 0.40f;
		float middleHeight = (height + 0.25f) / 0.62f;
		float lowerHeight = (height + 2.1f) / 0.95f;
		float upper = exp( -upperHeight * upperHeight );
		float middle = exp( -middleHeight * middleHeight );
		float lower = exp( -lowerHeight * lowerHeight );
		float eye = (1f - smoothstep( 0.18f, 0.48f, stormRadius )) * storm;
		float wallRadius = (stormRadius - 0.72f) * 4f;
		float wall = exp( -wallRadius * wallRadius ) * storm;
		float layers = (upper * 0.7f + middle + lower * 1.15f) * (0.13f + billow * 0.87f);
		float wallHeight = height / 2.8f;
		layers = layers * (1f - eye * 0.8f) + wall * exp( -wallHeight * wallHeight ) * 0.8f;
		float deep = 1f - smoothstep( -5.5f, -3.2f, altitude );
		float envelope = 1f - smoothstep( 2.05f, 2.8f, altitude );
		float density = (layers * 1.75f + deep * 0.33f + 0.025f) * envelope / frame.Scale;
		float daylight = smoothstep( -0.09f, 0.22f, dot( up, frame.Sun ) );
		float penetration = exp( -max( -altitude, 0f ) * 0.19f );
		var tint = mix( frame.Tint * new Vector3( 1.16f, 1.14f, 1.08f ), frame.Tint * new Vector3( 0.72f, 0.65f, 0.56f ), smoothstep( -0.8f, 4f, -altitude ) * frame.Strength );
		light = tint * (0.010f + daylight * penetration * (0.86f + billow * 0.18f));
		return max( density, 0f );
	}
	public static Vector3 Volume( PlanetBody body, Vector3 origin, Vector3 direction, float stop, float pixelAngle, float clock, out float trans )
	{
		trans = 1f;
		float first, exit;
		if ( !VolumeSpan( body, origin, direction, stop, out first, out exit ) ) return Vector3.Zero;
		var frame = PrepareVolume( body, clock );
		var entry = origin - frame.Center + direction * first;
		var entryUp = entry.Length > frame.Radius * 1e-6f ? entry.Normal : frame.Axis;
		float radialDirection = abs( dot( entryUp, direction ) );
		float budgetDistance = frame.Scale * min( 18f, 7f / max( radialDirection, 0.25f ) );
		float last = min( exit, first + budgetDistance );
		var light = Vector3.Zero;
		var tailLight = frame.Tint * 0.015f;
		for ( int i = 0; i < 10; i++ )
		{
			float a = i * 0.1f, b = (i + 1) * 0.1f;
			float begin = first + (last - first) * a * a;
			float end = first + (last - first) * b * b;
			float distance = (begin + end) * 0.5f;
			Vector3 scatter;
			float density = VolumeDensity( frame, origin - frame.Center + direction * distance, distance * pixelAngle, out scatter );
			float alpha = 1f - exp( -density * (end - begin) );
			light += trans * alpha * scatter;
			trans *= 1f - alpha;
			tailLight = scatter;
			if ( trans < 0.006f ) break;
		}
		// The unresolved deep interior is optically thick fog, never a collision/render floor.
		// Stop at scene depth first so the cockpit and objects inside clouds remain visible.
		if ( last < exit - frame.Scale * 0.001f ) { light += trans * tailLight; trans = 0f; }
		return light;
	}
	/// <summary>The cloud deck's colour at an inertial up direction, and its normal (inertial). The deck is body-fixed: it
	/// turns with the body's real day; the opposed jets drift against that turn.</summary>
	public static Vector3 Color( PlanetBody body, Vector3 up, float clock, out Vector3 normal, out float cloudShade )
	{
		up = body.DirectionToRelative( up );
		var axis = body.Axis.Length > 0.001f ? body.Axis.Normal : new Vector3( 0f, 1f, 0f );
		var right = cross( axis, abs( axis.z ) < 0.9f ? new Vector3( 0f, 0f, 1f ) : new Vector3( 1f, 0f, 0f ) ).Normal;
		var front = cross( right, axis );
		var local = new Vector3( dot( up, right ), dot( up, axis ), dot( up, front ) );
		bool ice = body.MaterialStyle == 1;
		bool redSpot = body.MaterialStyle == 2;
		bool ringed = body.RingOuterRadius > body.SafeRadius();
		// Existing linear palettes distinguish the bluer stormier ice giant from pale cyan Uranus.
		float iceStorm = ice ? smoothstep( 0.005f, 0.07f, body.Tint.z - body.Tint.y ) : 0f;
		float strength = ice ? mix( 0.13f, 0.38f, iceStorm ) : redSpot ? 1f : 0.48f;
		uint hash = Random.Hash( (uint)body.Seed );
		float phase = Random.Float( hash ) * 6.2831853f;
		var offset = new Vector3( Random.Float( hash + 1u ), Random.Float( hash + 2u ), Random.Float( hash + 3u ) ) * 23f;
		// Opposed jets advect the same continuous spherical field; no tiled longitude texture.
		float jet = sin( local.y * 24f + sin( local.y * 9f + phase ) );
		float flow = clock * jet * 0.00009f * strength;
		var moving = Rotate( local, flow );
		float majorLongitude = redSpot ? 0.7f : phase;
		float majorLatitude = redSpot ? -0.384f : -0.35f;
		var majorSize = redSpot ? new Vector2( 0.115f, 0.067f ) : new Vector2( 0.13f, 0.07f );
		var major = StormPoint( moving, majorLongitude, majorLatitude, majorSize );
		var smallA = StormPoint( moving, phase + 1.7f, 0.47f, new Vector2( 0.045f, 0.027f ) );
		var smallB = StormPoint( moving, phase - 1.4f, -0.62f, new Vector2( 0.033f, 0.023f ) );
		float majorStrength = redSpot ? 1f : iceStorm;
		var point = Vortex( moving, majorLongitude, majorLatitude, majorSize, (3.1f + sin( clock * 0.0008f ) * 0.3f) * majorStrength );
		point = Vortex( point, phase + 1.7f, 0.47f, new Vector2( 0.045f, 0.027f ), -2.6f * strength );
		point = Vortex( point, phase - 1.4f, -0.62f, new Vector2( 0.033f, 0.023f ), 2.2f * strength );

		// Six bounded noise evaluations, with high frequencies fading before their footprint aliases.
		float broad = Noise( point * 4.8f + offset );
		float warp = Noise( point * 11.3f + offset + 11f );
		var middleScale = new Vector3( 35f, 110f, 35f );
		var detailScale = new Vector3( 140f, 270f, 140f );
		Vector3 middleGradient, detailGradient;
		float middle = NoiseGradient( point * middleScale + offset + 23f, out middleGradient );
		float detail = NoiseGradient( point * detailScale + offset + 41f, out detailGradient );
		float filaments = Noise( point * new Vector3( 190f, 430f, 190f ) + offset + 53f );
		float micro = Noise( point * 650f + offset + 71f );
		float cloud = (middle - 0.5f) * 0.6f + (detail - 0.5f) * 0.25f + (micro - 0.5f) * 0.15f;
		float latitude = point.y + ((broad - 0.5f) * 0.032f + (warp - 0.5f) * 0.016f) * strength;
		float phaseBand = latitude * 27f + sin( latitude * 8.5f + phase ) * 1.2f + (warp - 0.5f) * 0.8f;
		float bands = Wave( phaseBand ) * 0.7f + Wave( latitude * 59f + phase + broad ) * 0.22f + Wave( latitude * 113f + warp * 3f ) * 0.08f;
		float belt = smoothstep( -0.12f, 0.48f, bands + cloud * strength );
		var pale = body.Tint * (ice ? new Vector3( 1.04f, 1.06f, 1.06f ) : new Vector3( 1.2f, 1.17f, 1.10f ));
		var dark = body.Tint * (ice ? new Vector3( 0.82f, 0.91f, 0.97f ) : redSpot ? new Vector3( 0.8f, 0.53f, 0.36f ) : new Vector3( 0.90f, 0.81f, 0.67f ));
		var color = mix( pale, dark, belt * strength );
		float threads = (filaments - 0.5f) * 0.13f + cloud * 0.29f;
		color *= 1f + (threads + (broad - 0.5f) * 0.08f) * strength;
		float ovals = max( StormMask( smallA ), StormMask( smallB ) );
		color = mix( color, pale * (1.04f + cloud * 0.12f), ovals * strength * 0.68f );
		float storm = StormMask( major ) * majorStrength;
		float curl = Wave( new Vector2( major.x, major.y ).Length * 22f + warp * 5f + middle * 3f );
		var stormColor = redSpot ? body.Tint * new Vector3( 0.82f, 0.37f, 0.22f ) : body.Tint * new Vector3( 0.46f, 0.63f, 0.76f );
		color = mix( color, stormColor * (1f + curl * 0.07f + cloud * 0.2f), storm * 0.87f );
		// Neptune's dark vortices have bright companion clouds; Uranus remains much more subdued.
		float companion = StormMask( StormPoint( moving, majorLongitude + 0.10f, majorLatitude + 0.075f, new Vector2( 0.10f, 0.018f ) ) );
		color = mix( color, pale * 1.12f, companion * iceStorm * 0.55f );
		float polar = smoothstep( 0.82f, 0.98f, local.y );
		if ( ice ) color = mix( color, pale * 1.04f, polar * (0.25f - iceStorm * 0.12f) );
		if ( ringed && !ice )
		{
			float longitude = atan( local.z, local.x + 1e-8f );
			float polarRadius = new Vector2( local.x, local.z ).Length;
			float hexRadius = 0.205f * (1f + 0.045f * cos( longitude * 6f ));
			float edge = max( fwidth( polarRadius ), 0.004f );
			float hexagon = (1f - smoothstep( edge, edge * 3f, abs( polarRadius - hexRadius ) )) * smoothstep( 0.9f, 0.97f, local.y );
			color = mix( color, body.Tint * new Vector3( 0.70f, 0.76f, 0.72f ), hexagon * 0.34f + polar * 0.12f );
		}
		// Cloud relief affects reflected light, not collision or the physical sphere's radius.
		var gradient = (middleGradient * middleScale + detailGradient * detailScale * 0.22f) * (0.0003f * strength);
		gradient = Rotate( gradient, -flow );
		var worldGradient = right * gradient.x + axis * gradient.y + front * gradient.z;
		normal = body.DirectionFromRelative( normalize( up - (worldGradient - up * dot( worldGradient, up )) ) );
		cloudShade = clamp( 0.96f + cloud * 0.14f * strength, 0.88f, 1.03f );
		return max( color, Vector3.Zero );
	}
}
