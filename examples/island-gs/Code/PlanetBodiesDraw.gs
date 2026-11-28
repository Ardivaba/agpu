using static Sandbox.Gpu.Glsl;

/// <summary>Every non-active physical body remains a visible globe. Only the selected body's close terrain is flattened.</summary>
[Title( "Distant Planet Bodies" ), Category( "Island" ), Icon( "public" ), RenderOrder( 25 )]
public sealed class PlanetBodiesDraw : GpuComponent
{
	[Property] public bool Visible { get; set; } = true;

	// ---- screen tiles: which bodies can touch which 16 x 16 pixel tile of the main view -------------------------------
	// A frame kernel writes, per tile, a bit per body (two words: bodies 0-63) whose conservative angular footprint
	// overlaps the tile's cone. Primary rays of the main camera read their tile's bits and skip every other body (almost
	// all pixels see none and return at once); other rays (reflections, other views) keep the full loop.
	const int Tile = 16;
	const int MaxTiles = 160 * 90;   // up to 2560 x 1440
	[Buffer( 2 * MaxTiles )] public uint[] Bins;
	[Local] public bool BinsReady;
	[Local] public int BinTilesX;
	[Local] public int BinTilesY;
	[Local] public int BinCount;
	[Local] public Vector3 BinEye;
	[Local] public Vector3 BinForward;
	[Local] public Vector3 BinRight;
	[Local] public Vector3 BinUp;
	[Local] public float BinZoom;
	[Local] public float BinAspect;

	protected override void OnUpdate()
	{
		BinCount = 0;
		BinsReady = false;
		if ( !Visible || iResolution.x < 1f || iResolution.y < 1f ) return;
		BinTilesX = Math.Min( ((int)iResolution.x + Tile - 1) / Tile, 160 );
		BinTilesY = Math.Min( ((int)iResolution.y + Tile - 1) / Tile, 90 );
		if ( BinTilesX * Tile < (int)iResolution.x || BinTilesY * Tile < (int)iResolution.y ) return;   // larger than the bins: full loop
		var rot = Camera.Main.WorldRotation;
		BinEye = Isl.FromSbox( Camera.Main.WorldPosition );
		BinForward = Isl.DirFromSbox( rot.Forward );
		BinRight = -Isl.DirFromSbox( rot.Left );
		BinUp = Isl.DirFromSbox( rot.Up );
		BinZoom = 1f / MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		BinAspect = iResolution.x / iResolution.y;
		BinCount = BinTilesX * BinTilesY;
		BinsReady = true;
	}

	/// <summary>The main view's direction through screen parameter s (s.x in [-aspect, aspect], s.y in [-1, 1]).</summary>
	Vector3 BinDirection( Vector2 s ) => (BinForward * BinZoom + BinRight * s.x + BinUp * s.y).Normal;

	[Kernel( Threads = MaxTiles, Local = 64, Stage = KernelStage.Frame, Count = nameof( BinCount ) )]
	void BinBodies( uint id )
	{
		int tx = (int)(id % (uint)BinTilesX), ty = (int)(id / (uint)BinTilesX);
		var frame = PlanetSpace.Frame();
		var lo = new Vector2( (float)tx / BinTilesX, (float)ty / BinTilesY ) * 2f - 1f;
		var hi = new Vector2( (float)(tx + 1) / BinTilesX, (float)(ty + 1) / BinTilesY ) * 2f - 1f;
		var aspect = new Vector2( BinAspect, 1f );
		var centreWorld = BinDirection( (lo + hi) * 0.5f * aspect );
		// the tile's cone: its centre direction and the widest angle to a corner
		float half = 0f;
		for ( int c = 0; c < 4; c++ )
		{
			var corner = BinDirection( new Vector2( (c & 1) == 0 ? lo.x : hi.x, (c & 2) == 0 ? lo.y : hi.y ) * aspect );
			half = MathF.Max( half, acos( clamp( dot( corner, centreWorld ), -1f, 1f ) ) );
		}
		var centre = normalize( PlanetSpace.CanonicalVector( frame, centreWorld ) );
		var eye = PlanetSpace.WorldToCanonicalRigidIn( frame, BinEye );
		// one pixel's angle (the pixel pass's point footprints reach about two of them), plus a pixel of margin
		float pixel = 2f / (BinZoom * MathF.Max( iResolution.y, 1f ));
		uint word0 = 0u, word1 = 0u;
		int k = 0;
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			int index = k;
			k++;
			if ( index >= 64 || !body.Active ) continue;
			var delta = body.Center - eye;
			float distance = delta.Length;
			float bound = MathF.Max( body.SafeRadius(), body.RingOuterRadius );
			bool overlaps = distance <= bound * 1.0001f;
			if ( !overlaps )
			{
				float reach = MathF.Max( asin( clamp( bound / distance, 0f, 1f ) ), pixel * 2.5f ) + half + pixel;
				overlaps = acos( clamp( dot( delta / distance, centre ), -1f, 1f ) ) <= reach;
			}
			if ( !overlaps ) continue;
			if ( index < 32 ) word0 |= 1u << index; else word1 |= 1u << (index - 32);
		}
		// bodies beyond the first 64 are never skipped: flag the tile as "test everything"
		if ( k > 64 ) { word0 = 0xFFFFFFFFu; word1 = 0xFFFFFFFFu; }
		Bins[2 * (int)id] = word0;
		Bins[2 * (int)id + 1] = word1;
	}
	/// <summary>
	/// What a rain deck lets through to a source beyond it, from the weather's own cloud cover (no Sky component needed):
	/// behind a covered patch a storm deck's optical depth is huge, so a disc 15x brighter than the sky must vanish, not
	/// glow through the cloud image's soft 10-20 %. Fair-weather clouds are left to the cloud image, which knows their shapes.
	/// </summary>
	static float DeckTransmission( Env e, Vector3 rd )
	{
		if ( e.RainAmount <= 0f ) return 1f;
		var ro = Isl.FromSbox( Render.CameraPosition );
		float above = PlanetSky.CloudMiddle( PlanetSpace.Radius() ) - ro.y;
		if ( above <= 0f ) return 1f;
		var cp = ro + rd * (above / MathF.Max( rd.y, 0.05f ));
		float cover = Light.CloudCover2D( e, new Vector2( cp.x, cp.z ) );
		return mix( 1f, 1f - cover * 0.995f, e.RainAmount );
	}
	public static bool SphereHit( Vector3 origin, Vector3 direction, Vector3 center, float radius, out float distance )
	{
		// Closest approach avoids subtracting two squared astronomical distances for a small distant moon.
		var relative = center - origin;
		float along = dot( relative, direction );
		var perpendicular = relative - direction * along;
		float discriminant = radius * radius - dot( perpendicular, perpendicular );
		distance = -1f;
		if ( discriminant < 0f || along < -radius ) return false;
		float root = sqrt( discriminant );
		float epsilon = max( radius * 1e-7f, 1e-6f );
		distance = along - root;
		if ( distance <= epsilon ) distance = along + root;
		return distance > epsilon;
	}
	static Vector3 GasColor( PlanetBody body, Vector3 up, float clock, out Vector3 normal, out float cloudShade )
	{
		return PlanetGasSurface.Color( body, up, clock, out normal, out cloudShade );
	}
	public static Vector3 ShadeBody( PlanetBody body, Vector3 point, Vector3 ray, Env weather )
	{
		var up = body.UpAt( point );
		var sunlight = PlanetSpace.SunDirectionAt( point );
		float sun = max( dot( up, sunlight ), 0f );
		float view = max( dot( up, -ray ), 0f );
		if ( body.Kind == 4 )
		{
			float granules = PlanetGeography.Noise( up * 220f + weather.WeatherClock * 0.001f );
			return body.Tint * ((12f + granules * 3f) * (0.55f + 0.45f * sqrt( view )));
		}
		if ( body.Kind == 3 )
		{
			Vector3 cloudNormal;
			float cloudShade;
			var clouds = GasColor( body, up, weather.WeatherClock, out cloudNormal, out cloudShade );
			float horizon = smoothstep( -0.02f, 0.025f, dot( up, sunlight ) );
			float reflected = max( dot( cloudNormal, sunlight ), 0f ) * horizon * cloudShade;
			// Moons crossing the Sun cast their small, sharp-cored shadows on the cloud tops.
			if ( reflected > 0f ) reflected *= PlanetLight.SunVisible( point, body.BodyId );
			return clouds * (0.012f + reflected * 1.25f) * (0.88f + sqrt( view ) * 0.12f);
		}
		// Solid bodies are displaced raster meshes; this ray pass shades only gas and stellar spheres.
		return Vector3.Zero;
	}

	public static Vector3 OrbitalColor( PlanetBody body, Vector3 origin, Vector3 direction, float distance, Env weather )
	{
		float trans;
		var air = PlanetSky.BodyAir( weather, body, origin, direction, distance, out trans );
		return ShadeBody( body, origin + direction * distance, direction, weather ) * trans + air;
	}
	static bool RingHit( PlanetBody body, Vector3 origin, Vector3 direction, out float distance )
	{
		distance = -1f;
		if ( body.RingOuterRadius <= body.RingInnerRadius || body.RingOpacity <= 0f || body.Axis.Length < 0.001f ) return false;
		var normal = body.Axis.Normal;
		float denominator = dot( direction, normal );
		if ( abs( denominator ) < 1e-7f ) return false;
		distance = dot( body.Center - origin, normal ) / denominator;
		if ( distance <= max( 0.001f, body.RingOuterRadius * 1e-7f ) ) return false;
		float r = (origin + direction * distance - body.Center).Length;
		return r >= body.RingInnerRadius && r <= body.RingOuterRadius;
	}
	static Vector4 RingColor( PlanetBody body, Vector3 point, Vector3 direction, Env weather )
	{
		float r = (point - body.Center).Length;
		float x = (r - body.RingInnerRadius) / max( body.RingOuterRadius - body.RingInnerRadius, 0.001f );
		float footprint = max( fwidth( x ), 1e-5f );
		float bands = sin( x * 1170f ) * (1f - smoothstep( 0.001f, 0.006f, footprint ));
		float dense = smoothstep( 0.12f, 0.28f, x ) * (1f - smoothstep( 0.67f, 0.70f, x ));
		float cassini = smoothstep( 0.6909f - footprint, 0.695f + footprint, x ) * (1f - smoothstep( 0.760f - footprint, 0.7648f + footprint, x ));
		float optical = body.RingOpacity * (0.28f + dense * 0.72f + bands * 0.08f) * mix( 1f, 0.035f, cassini );
		float alpha = 1f - exp( -optical / max( abs( dot( direction, body.Axis.Normal ) ), 0.06f ) );
		var sun = PlanetSpace.SunDirectionAt( point );
		float shadowDistance;
		bool shadow = SphereHit( point + sun * max( 0.01f, body.SafeRadius() * 1e-6f ), sun, body.Center, body.SafeRadius(), out shadowDistance );
		float lighting = shadow ? 0.035f : 0.15f + 0.85f * sqrt( abs( dot( sun, body.Axis.Normal ) ) );
		var tint = mix( new Vector3( 0.25f, 0.20f, 0.13f ), new Vector3( 0.66f, 0.56f, 0.40f ), 0.5f + dense * 0.4f + bands * 0.1f );
		return new Vector4( tint * lighting, alpha );
	}
	// Screen culling of DrawBodies: part k = the k-th body's reach (sphere, rings, the point footprint of an unresolved
	// one), so the sky between the bodies costs nothing. The same tests as DrawBodies, a little wider at the thresholds.
	protected override bool TraceBounds( int part, out Vector3 mins, out Vector3 maxs )
	{
		mins = Vector3.Zero;
		maxs = Vector3.Zero;
		if ( !Visible ) return false;
		var frame = PlanetSpace.Frame();
		var eyeWorld = Isl.FromSbox( Render.CameraPosition );
		var eye = PlanetSpace.WorldToCanonicalRigidIn( frame, eyeWorld );
		float r = 0f;
		var centre = eyeWorld;
		int k = 0;
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			int index = k;
			k++;
			if ( index >= 64 ) { if ( part == 63 ) { r = 1f; centre = eyeWorld; } break; }   // past the parts: the whole view
			if ( index != part ) continue;
			if ( !body.Active ) return false;
			float radius = body.SafeRadius();
			float centerDistance = (body.Center - eye).Length;
			float pixelRadius = radius / max( centerDistance * Render.PixelAngle, 1e-6f );
			bool ringPossible = !(body.RingOuterRadius <= body.RingInnerRadius || body.RingOpacity <= 0f);
			if ( body.HasSurface && pixelRadius >= 1.3f && !ringPossible ) return false;   // its mesh draws it
			r = max( radius, body.RingOuterRadius );
			if ( pixelRadius < 1.3f ) r = max( r, centerDistance * Render.PixelAngle * 2.1f );
			r = r * 1.001f + max( 0.01f, centerDistance * 1e-5f );
			centre = PlanetSpace.CanonicalToWorldRigidIn( frame, body.Center );
		}
		if ( r <= 0f ) return false;
		var a = Isl.ToSbox( centre - new Vector3( r, r, r ) );
		var b = Isl.ToSbox( centre + new Vector3( r, r, r ) );
		mins = min( a, b );
		maxs = max( a, b );
		return true;
	}

	[Draw]
	bool DrawBodies( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( !Visible ) return false;
		var renderOrigin = Isl.FromSbox( ray.Position );
		var renderDirection = Isl.DirFromSbox( ray.Forward );
		// Primary rays of the main camera: the frame's tile bins say which bodies can reach this pixel at all.
		uint bins0 = 0xFFFFFFFFu, bins1 = 0xFFFFFFFFu;
		if ( BinsReady && Render.RayLevel == 0 && !Render.Unrolled && (renderOrigin - BinEye).Length < 0.5f )
		{
			float facing = dot( renderDirection, BinForward );
			if ( facing > 1e-4f )
			{
				var s = new Vector2( dot( renderDirection, BinRight ), dot( renderDirection, BinUp ) ) / facing * BinZoom;
				var t = (s / new Vector2( BinAspect, 1f ) + 1f) * 0.5f;
				int tx = (int)floor( t.x * BinTilesX ), ty = (int)floor( t.y * BinTilesY );
				if ( tx >= 0 && ty >= 0 && tx < BinTilesX && ty < BinTilesY )
				{
					int tile = ty * BinTilesX + tx;
					bins0 = Bins[2 * tile];
					bins1 = Bins[2 * tile + 1];
					if ( (bins0 | bins1) == 0u ) return false;
				}
			}
		}
		var frame = PlanetSpace.Frame();
		var origin = PlanetSpace.WorldToCanonicalRigidIn( frame, renderOrigin );
		float originMagnitude = max( abs( origin.x ), max( abs( origin.y ), abs( origin.z ) ) );
		var direction = normalize( PlanetSpace.CanonicalVector( frame, renderDirection ) );
		var active = PlanetSpace.ActiveBody();
		bool activeValid = active.IsValid();
		int activeBodyId = activeValid ? active.BodyId : 0;
		var observer = PlanetSpace.WorldToCanonicalRigidIn( frame, Isl.FromSbox( Render.CameraPosition ) );
		float nearest = min( hitT, Render.OpaqueDistance ) * Isl.Inch;
		var selected = GameObject.None.Get<PlanetBody>();
		int mode = 0;
		float pointCoverage = 1f;
		int bodyIndex = 0;
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			int index = bodyIndex;
			bodyIndex++;
			if ( index < 64 && ((index < 32 ? bins0 >> index : bins1 >> (index - 32)) & 1u) == 0u ) continue;
			if ( !body.Active ) continue;
			bool solid = body.HasSurface;
			bool localBody = activeValid && body.BodyId == activeBodyId;
			bool localSurface = localBody && solid;
			float gasBlend = body.Kind == 3 && localBody ? PlanetGasSurface.NearWeight( body, observer ) : 0f;
			// Near clouds are composited after lighting against real scene depth. A gas giant has no hard floor.
			localSurface = localSurface || gasBlend >= 1f || (gasBlend > 0f && Render.RayLevel > 0);
			float distance;
			var delta = body.Center - origin;
			float centerDistance = delta.Length;
			float radius = body.SafeRadius();
			float pixelRadius = radius / max( centerDistance * Render.PixelAngle, 1e-6f );
			// Include the full three-sigma point footprint and rings in this conservative depth bound.
			// Occluded celestial bodies need no per-ray Gaussian, ring or sphere work.
			float ringOuter = body.RingOuterRadius;
			float bound = max( radius, ringOuter );
			if ( pixelRadius < 1.25f ) bound = max( bound, centerDistance * Render.PixelAngle * 1.95f );
			float rounding = max( 0.001f, (centerDistance + originMagnitude) * 1e-6f );
			if ( centerDistance - bound > nearest + rounding ) continue;
			bool ringPossible = !(ringOuter <= body.RingInnerRadius || body.RingOpacity <= 0f);
			// Resolved solids are already drawn by their displaced mesh. With no ring there is no ray-pass contribution.
			if ( solid && pixelRadius >= 1.25f && !ringPossible ) continue;
			// A resolved solid has no proxy in this pass. Its mesh already owns the surface;
			// avoid a per-pixel component lookup across every moon and planet.
			localSurface = localSurface || (solid && pixelRadius >= 1.25f);
			if ( !localSurface && pixelRadius < 1.25f && dot( delta, direction ) > 0f )
			{
				float projected = dot( delta, direction );
				float width = max( centerDistance * Render.PixelAngle * 0.65f, 1e-6f );
				float distanceSquared = (delta - direction * projected).LengthSquared / (width * width);
				float coverage = min( 1f, pixelRadius * pixelRadius / (0.65f * 0.65f) ) * exp( -distanceSquared );
				if ( distanceSquared < 9f && coverage > 1e-5f && projected < nearest ) { selected = body; nearest = projected; mode = 2; pointCoverage = coverage; }
			}
			else if ( !localSurface && !solid && SphereHit( origin, direction, body.Center, radius, out distance ) && distance < nearest )
			{
				nearest = distance;
				selected = body;
				mode = gasBlend > 0f ? 3 : 0;
			}
			if ( ringPossible && RingHit( body, origin, direction, out distance ) && distance < nearest ) { nearest = distance; selected = body; mode = 1; }
		}
		if ( !selected.IsValid() ) return false;
		var environment = Weather.Read();
		if ( mode != 0 )
		{
			if ( !Render.CanContinue ) return false;
			var point = origin + direction * nearest;
			Vector3 emission;
			float coverage;
			if ( mode == 1 ) { var ring = RingColor( selected, point, direction, environment ); emission = new Vector3( ring.x, ring.y, ring.z ); coverage = ring.w; }
			else if ( mode == 3 )
			{
				emission = OrbitalColor( selected, origin, direction, nearest, environment );
				coverage = 1f - PlanetGasSurface.NearWeight( selected, observer );
			}
			else
			{
				float phase = acos( clamp( dot( -direction, PlanetSpace.SunDirectionAt( selected.Center ) ), -1f, 1f ) );
				float lambert = (sin( phase ) + (3.14159265f - phase) * cos( phase )) / 3.14159265f;
				emission = selected.Kind == 4 ? selected.Tint * 15f : selected.Tint * (0.012f + lambert * 0.7f);
				coverage = pointCoverage;
			}
			color = emission * coverage;
			// The ray continues to the sky, which gets its own clouds; the body's light only loses what the clouds block.
			if ( PlanetSky.OrbitalBlend() < 1f )
			{
				var sky = Scene.First<Sky>();
				float through = DeckTransmission( environment, renderDirection );
				if ( sky.IsValid() ) through *= sky.CloudTransmission( renderDirection, 1e9f );
				color *= mix( through, 1f, PlanetSky.OrbitalBlend() );
			}
			float epsilon = max( 0.005f, nearest * 5e-7f );
			float advance = epsilon;
			if ( mode == 2 )
			{
				// Fractional point coverage already accounts for the whole body. Continue beyond its
				// far surface so a center-crossing ray cannot shade the same globe again as opaque.
				var delta = selected.Center - origin;
				var perpendicular = delta - direction * nearest;
				float radius = selected.SafeRadius();
				advance += sqrt( max( radius * radius - dot( perpendicular, perpendicular ), 0f ) );
			}
			var continued = PlanetSpace.CanonicalToWorldRigidIn( frame, point + direction * advance );
			Render.ContinueRay( Isl.ToSbox( continued ), ray.Forward, new Vector3( 1f - coverage ) );
			hitT = nearest / Isl.Inch;
			return true;
		}
		color = OrbitalColor( selected, origin, direction, nearest, environment );
		float blend = PlanetSky.OrbitalBlend();
		if ( blend < 1f )
		{
			// From under the sky a body lies beyond the clouds and the haze: the clouds cover it first, the air after.
			var seen = color * DeckTransmission( environment, renderDirection );
			var sky = Scene.First<Sky>();
			if ( sky.IsValid() ) seen = sky.CloudOver( seen, renderDirection, 1e9f );   // beyond any cloud layer (nearest is in canonical units)
			color = mix( Light.Fog( environment, seen, nearest, renderDirection ), color, blend );
		}
		hitT = nearest / Isl.Inch;
		return true;
	}

	[Draw( After = Stage.Lighting )]
	Color DrawGasAtmosphere( in ScreenPixel pixel )
	{
		if ( !Visible ) return pixel.Color;
		var body = PlanetSpace.ActiveBody();
		if ( !body.IsValid() || body.Kind != 3 ) return pixel.Color;
		var frame = PlanetSpace.Frame();
		var origin = PlanetSpace.WorldToCanonicalRigidIn( frame, Isl.FromSbox( Render.CameraPosition ) );
		var direction = PlanetSpace.CanonicalVector( frame, Isl.DirFromSbox( pixel.ViewDir ) ).Normal;
		float weight = PlanetGasSurface.NearWeight( body, origin );
		if ( weight <= 0f ) return pixel.Color;
		float stop = pixel.Depth * Isl.Inch;
		float surface;
		// A fading orbital sphere is an approximation, not an occluder inside the new cloud deck.
		// Real nearer geometry, including the cockpit, retains its actual depth limit.
		if ( weight < 1f && SphereHit( origin, direction, body.Center, body.SafeRadius(), out surface )
			&& abs( stop - surface ) < max( 0.01f, body.SafeRadius() * 2e-6f ) ) stop = 1e30f;
		float trans;
		var air = PlanetGasSurface.Volume( body, origin, direction, stop, Render.PixelAngle, Weather.Read().WeatherClock, out trans );
		var color = mix( pixel.Color.Rgb, air + pixel.Color.Rgb * trans, weight );
		return new Color( color.x, color.y, color.z, pixel.Color.a );
	}
}
