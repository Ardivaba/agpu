using static Sandbox.Gpu.Glsl;

/// <summary>A render-only frame over a physical body. The tangent basis is inertial and orthonormal.</summary>
public struct PlanetFrame
{
	public int ObserverBodyId;
	public Vector3 OriginCenter;
	public Vector3 TangentRight;
	public Vector3 TangentUp;
	public Vector3 TangentForward;
	public float PhysicalRadius;
	public float CurvatureRadius;
	/// <summary>The observed body's turning axes in the inertial axes (PlanetBody.SpinX..Z): body-fixed ("relative",
	/// chart) coordinates become inertial through them (SpinToCanonical) and back (CanonicalToSpin).</summary>
	public Vector3 SpinX;
	public Vector3 SpinY;
	public Vector3 SpinZ;
	/// <summary>A flat world (no IslandPlanet in the scene, e.g. a prototyping map): the chart is the world itself, in
	/// metres with +Y up, and every chart transform is the identity.</summary>
	public bool Flat;
}

/// <summary>Canonical simulation coordinates and an observer-centred render chart, in metres and +Y up.
/// Geographic charts are lookup coordinates only. Movement never integrates or wraps their antipodal seam.</summary>
public static class PlanetSpace
{
	public static bool HasPhysicalSun
	{
		get
		{
			foreach ( var solar in Scene.All<SolarSystem>() ) return solar.Ready && solar.HasSun;
			return false;
		}
	}
	public static Vector3 CanonicalSunDirection
	{
		get
		{
			foreach ( var solar in Scene.All<SolarSystem>() )
				return solar.Ready && solar.HasSun ? solar.ObserverSunDirection : new Vector3( 0.7907f, 0.3796f, 0.4805f );
			return new Vector3( 0.7907f, 0.3796f, 0.4805f );
		}
	}
	public static Vector3 SunDirectionAt( Vector3 canonical )
	{
		foreach ( var solar in Scene.All<SolarSystem>() )
		{
			if ( !solar.Ready || !solar.HasSun ) break;
			var delta = solar.SunCenter - canonical;
			return dot( delta, delta ) > 0.0001f ? normalize( delta ) : solar.ObserverSunDirection;
		}
		return new Vector3( 0.7907f, 0.3796f, 0.4805f );
	}
	public static PlanetBody FindBody( int id )
	{
		foreach ( var body in Scene.All<PlanetBody>() )
			if ( body.Active && body.BodyId == id ) return body;
		return GameObject.None.Get<PlanetBody>();
	}
	/// <summary>The body the scene's placed entities are authored on (PlanetBody.AuthoredLand), else the first active one.</summary>
	public static PlanetBody SceneBody()
	{
		var first = GameObject.None.Get<PlanetBody>();
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active ) continue;
			if ( body.AuthoredLand ) return body;
			if ( !first.IsValid() ) first = body;
		}
		return first;
	}
	/// <summary>A flat world: no IslandPlanet in the scene (PlanetFrame.Flat).</summary>
	public static bool FlatWorld()
	{
		foreach ( var planet in Scene.All<IslandPlanet>() ) return false;
		return true;
	}
	public static PlanetBody ActiveBody()
	{
		foreach ( var planet in Scene.All<IslandPlanet>() )
		{
			var body = planet.ActiveBodyObject.Get<PlanetBody>();
			if ( body.IsValid() && body.Active ) return body;
			break;
		}
		// This helper is used deep inside fragment shaders. Never pull a scene-wide fallback
		// search into those programs; IslandPlanet selects and caches the body before rendering.
		return GameObject.None.Get<PlanetBody>();
	}
	public static PlanetBody NearestBody( Vector3 canonical )
	{
		var selected = GameObject.None.Get<PlanetBody>();
		float closest = 1e30f;
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active ) continue;
			float distance = abs( body.AltitudeAt( canonical ) );
			if ( distance < closest || (distance == closest && (!selected.IsValid() || body.BodyId < selected.BodyId)) )
			{
				closest = distance;
				selected = body;
			}
		}
		return selected;
	}
	public static float BaseRadius()
	{
		foreach ( var planet in Scene.All<IslandPlanet>() )
		{
			var body = planet.ActiveBodyObject.Get<PlanetBody>();
			return body.IsValid() && body.Active ? body.SafeRadius() : max( planet.PlanetRadius, 10f );
		}
		return 1300f;
	}
	/// <summary>The observed body is the one the scene's placed entities are authored on: their chart positions are
	/// points of this body (where content is, never which code path runs).</summary>
	public static bool OnSceneBody()
	{
		var active = ActiveBody();
		return !active.IsValid() || active.AuthoredLand;
	}
	/// <summary>The observed body has the marine air of Earth-like worlds (Light.Fog's haze and its mist).</summary>
	public static bool MarineAir()
	{
		var active = ActiveBody();
		return !active.IsValid() || active.Kind == 0;
	}
	public static float Radius()
	{
		if ( Render.Unrolled ) return 0f;
		foreach ( var planet in Scene.All<IslandPlanet>() ) return planet.CurrentRadius;
		return 0f;
	}
	public static PlanetFrame Frame()
	{
		var frame = new PlanetFrame();
		// Iteration keeps the component's resolved storage index. Scene.First returns an entity,
		// which would repeat the entity-to-component lookup for every field read in every ray step.
		foreach ( var planet in Scene.All<IslandPlanet>() )
		{
			if ( planet.FrameReady )
			{
				frame.ObserverBodyId = planet.FrameBodyId;
				frame.OriginCenter = planet.FrameCenter;
				frame.TangentRight = planet.FrameRight;
				frame.TangentUp = planet.FrameUp;
				frame.TangentForward = planet.FrameForward;
				frame.PhysicalRadius = planet.FrameBaseRadius;
				frame.SpinX = planet.FrameSpinX;
				frame.SpinY = planet.FrameSpinY;
				frame.SpinZ = planet.FrameSpinZ;
			}
			else
			{
				var body = planet.ActiveBodyObject.Get<PlanetBody>();
				frame.PhysicalRadius = body.IsValid() && body.Active ? body.SafeRadius() : max( planet.PlanetRadius, 10f );
				frame.ObserverBodyId = body.IsValid() ? body.BodyId : 0;
				frame.OriginCenter = body.IsValid() ? body.Center : new Vector3( 0f, -frame.PhysicalRadius, 0f );
				frame.TangentRight = new Vector3( 1f, 0f, 0f );
				frame.TangentUp = new Vector3( 0f, 1f, 0f );
				frame.TangentForward = new Vector3( 0f, 0f, 1f );
				frame.SpinX = body.IsValid() ? body.SpinX : new Vector3( 1f, 0f, 0f );
				frame.SpinY = body.IsValid() ? body.SpinY : new Vector3( 0f, 1f, 0f );
				frame.SpinZ = body.IsValid() ? body.SpinZ : new Vector3( 0f, 0f, 1f );
			}
			frame.CurvatureRadius = Render.Unrolled ? 0f : planet.CurrentRadius;
			return frame;
		}
		frame.Flat = true;
		frame.PhysicalRadius = 1300f;
		frame.OriginCenter = new Vector3( 0f, -1300f, 0f );
		frame.TangentRight = new Vector3( 1f, 0f, 0f );
		frame.TangentUp = new Vector3( 0f, 1f, 0f );
		frame.TangentForward = new Vector3( 0f, 0f, 1f );
		frame.SpinX = new Vector3( 1f, 0f, 0f );
		frame.SpinY = new Vector3( 0f, 1f, 0f );
		frame.SpinZ = new Vector3( 0f, 0f, 1f );
		return frame;
	}
	/// <summary>A body-fixed vector of the observed body in the inertial axes, and back.</summary>
	public static Vector3 SpinToCanonical( PlanetFrame frame, Vector3 v ) => frame.SpinX * v.x + frame.SpinY * v.y + frame.SpinZ * v.z;
	public static Vector3 CanonicalToSpin( PlanetFrame frame, Vector3 v ) => new Vector3( dot( v, frame.SpinX ), dot( v, frame.SpinY ), dot( v, frame.SpinZ ) );
	/// <summary>The same for any body's surface values (PlanetSurfaceBody carries its axes).</summary>
	public static Vector3 RelativeToCanonical( PlanetSurfaceBody body, Vector3 relative ) => body.Center + body.SpinX * relative.x + body.SpinY * relative.y + body.SpinZ * relative.z;
	public static Vector3 DirectionToRelative( PlanetSurfaceBody body, Vector3 direction ) => new Vector3( dot( direction, body.SpinX ), dot( direction, body.SpinY ), dot( direction, body.SpinZ ) );
	public static Vector3 DirectionFromRelative( PlanetSurfaceBody body, Vector3 direction ) => body.SpinX * direction.x + body.SpinY * direction.y + body.SpinZ * direction.z;
	/// <summary>The observer's Sun in the observed body's own axes (the sun the ground, the sea and the placed things
	/// see: it crosses their sky as the body turns).</summary>
	public static Vector3 RelativeSunDirection() => CanonicalToSpin( Frame(), CanonicalSunDirection );
	/// <summary>The Sun from a body's centre in that body's own axes.</summary>
	public static Vector3 RelativeSunDirectionOf( PlanetSurfaceBody body ) => DirectionToRelative( body, SunDirectionAt( body.Center ) );
	public static PlanetFrame PreviousFrame()
	{
		foreach ( var planet in Scene.All<IslandPlanet>() )
		{
			if ( !planet.PreviousFrameReady ) return Frame();
			var frame = new PlanetFrame();
			frame.ObserverBodyId = planet.PreviousBodyId;
			frame.OriginCenter = planet.PreviousCenter;
			frame.TangentRight = planet.PreviousRight;
			frame.TangentUp = planet.PreviousUp;
			frame.TangentForward = planet.PreviousForward;
			frame.PhysicalRadius = planet.PreviousBaseRadius;
			frame.CurvatureRadius = Render.Unrolled ? 0f : planet.PreviousRenderRadius;
			frame.SpinX = planet.PreviousSpinX;
			frame.SpinY = planet.PreviousSpinY;
			frame.SpinZ = planet.PreviousSpinZ;
			return frame;
		}
		return Frame();
	}
	/// <summary>Only the observed body bends. Other bodies and their objects stay in the shared rigid space.</summary>
	public static PlanetFrame FrameForBody( PlanetFrame frame, int bodyId )
	{
		if ( bodyId != frame.ObserverBodyId ) frame.CurvatureRadius = frame.PhysicalRadius;
		return frame;
	}
	public static Vector3 BodyToWorld( int bodyId, Vector3 canonical ) => CanonicalToWorldIn( FrameForBody( Frame(), bodyId ), canonical );
	public static Vector3 WorldToBodyCanonical( int bodyId, Vector3 world ) => WorldToCanonicalIn( FrameForBody( Frame(), bodyId ), world );
	public static Vector3 PreviousWorldToBodyCanonical( int bodyId, Vector3 world ) => WorldToCanonicalIn( FrameForBody( PreviousFrame(), bodyId ), world );
	public static Vector3 BodyDirectionToWorld( int bodyId, Vector3 canonical, Vector3 direction ) => CanonicalDirectionToWorldIn( FrameForBody( Frame(), bodyId ), canonical, direction );
	public static Vector3 WorldDirectionToBodyCanonical( int bodyId, Vector3 world, Vector3 direction ) => WorldDirectionToCanonicalIn( FrameForBody( Frame(), bodyId ), world, direction );
	public static Vector3 BodyNormalToWorld( int bodyId, Vector3 canonical, Vector3 normal ) => CanonicalNormalToWorldIn( FrameForBody( Frame(), bodyId ), canonical, normal );
	public static Vector3 BodyVelocityToWorld( int bodyId, Vector3 canonical, Vector3 velocity ) => CanonicalVelocityToWorldIn( FrameForBody( Frame(), bodyId ), canonical, velocity );
	public static Vector3 WorldVelocityToBodyCanonical( int bodyId, Vector3 world, Vector3 velocity ) => WorldVelocityToCanonicalIn( FrameForBody( Frame(), bodyId ), world, velocity );
	public static Vector3 PreviousWorldVelocityToBodyCanonical( int bodyId, Vector3 world, Vector3 velocity ) => WorldVelocityToCanonicalIn( FrameForBody( PreviousFrame(), bodyId ), world, velocity );
	public static Vector3 CanonicalFromChart( Vector3 chart )
	{
		return CanonicalFromChartIn( Frame(), chart );
	}
	public static Vector3 ChartFromCanonical( Vector3 canonical )
	{
		return ChartFromCanonicalIn( Frame(), canonical );
	}
	public static Vector3 CanonicalFromChartIn( PlanetFrame frame, Vector3 chart ) => frame.OriginCenter + SpinToCanonical( frame, new Vector3( 0f, frame.PhysicalRadius, 0f ) + ToWorldAt( chart, frame.PhysicalRadius ) );
	public static Vector3 ChartFromCanonicalIn( PlanetFrame frame, Vector3 canonical ) => ToLocalAt( CanonicalToSpin( frame, canonical - frame.OriginCenter ) - new Vector3( 0f, frame.PhysicalRadius, 0f ), frame.PhysicalRadius );
	public static Vector3 FrameVector( PlanetFrame frame, Vector3 canonical ) => new Vector3( dot( canonical, frame.TangentRight ), dot( canonical, frame.TangentUp ), dot( canonical, frame.TangentForward ) );
	public static Vector3 CanonicalVector( PlanetFrame frame, Vector3 local ) => frame.TangentRight * local.x + frame.TangentUp * local.y + frame.TangentForward * local.z;
	public static Vector3 CanonicalVectorToWorld( Vector3 direction ) => FrameVector( Frame(), direction );
	public static Vector3 WorldVectorToCanonical( Vector3 direction ) => CanonicalVector( Frame(), direction );
	public static Vector3 ObserverChart( PlanetFrame frame, Vector3 canonical )
	{
		var relative = FrameVector( frame, canonical - frame.OriginCenter ) - new Vector3( 0f, frame.PhysicalRadius, 0f );
		return ToLocalAt( relative, frame.PhysicalRadius );
	}
	public static Vector3 CanonicalToWorldRigidIn( PlanetFrame frame, Vector3 canonical ) => FrameVector( frame, canonical - frame.OriginCenter ) - new Vector3( 0f, frame.PhysicalRadius, 0f );
	public static Vector3 WorldToCanonicalRigidIn( PlanetFrame frame, Vector3 world ) => frame.OriginCenter + CanonicalVector( frame, world + new Vector3( 0f, frame.PhysicalRadius, 0f ) );
	/// <summary>Render an offset from the observed body's centre without adding its solar-system position.
	/// At the outer planets, adding that position to a surface sample destroys sub-metre precision.</summary>
	public static Vector3 BodyRelativeToWorldIn( PlanetFrame frame, Vector3 relative )
	{
		var local = FrameVector( frame, SpinToCanonical( frame, relative ) ) - new Vector3( 0f, frame.PhysicalRadius, 0f );
		if ( frame.CurvatureRadius == frame.PhysicalRadius ) return local;
		return ToWorldAt( ToLocalAt( local, frame.PhysicalRadius ), frame.CurvatureRadius );
	}
	/// <summary>Inverse of BodyRelativeToWorldIn, in the observed body's unrotated physical axes.</summary>
	public static Vector3 WorldToBodyRelativeIn( PlanetFrame frame, Vector3 world )
	{
		var local = frame.CurvatureRadius == frame.PhysicalRadius ? world
			: ToWorldAt( ToLocalAt( world, frame.CurvatureRadius ), frame.PhysicalRadius );
		return CanonicalToSpin( frame, CanonicalVector( frame, local + new Vector3( 0f, frame.PhysicalRadius, 0f ) ) );
	}
	public static Vector3 BodyRelativeDirectionToWorldIn( PlanetFrame frame, Vector3 relative, Vector3 direction )
	{
		var local = FrameVector( frame, SpinToCanonical( frame, direction ) );
		if ( frame.CurvatureRadius == frame.PhysicalRadius ) return local;
		var chart = ToLocalAt( FrameVector( frame, SpinToCanonical( frame, relative ) ) - new Vector3( 0f, frame.PhysicalRadius, 0f ), frame.PhysicalRadius );
		return DirectionToWorldAt( chart, DirectionToLocalAt( chart, local, frame.PhysicalRadius ), frame.CurvatureRadius );
	}
	/// <summary>A render-world direction or normal at a render-world point in the observed body's own axes.</summary>
	public static Vector3 WorldDirectionToBodyRelativeIn( PlanetFrame frame, Vector3 world, Vector3 direction ) => CanonicalToSpin( frame, WorldDirectionToCanonicalIn( frame, world, direction ) );
	public static Vector3 WorldNormalToBodyRelativeIn( PlanetFrame frame, Vector3 world, Vector3 normal ) => CanonicalToSpin( frame, WorldNormalToCanonicalIn( frame, world, normal ) );
	public static Vector3 CanonicalToWorldIn( PlanetFrame frame, Vector3 canonical )
	{
		// At orbit the mapping is exactly rigid, including the antipode and arbitrary distant bodies.
		if ( frame.CurvatureRadius == frame.PhysicalRadius )
			return CanonicalToWorldRigidIn( frame, canonical );
		return ToWorldAt( ObserverChart( frame, canonical ), frame.CurvatureRadius );
	}
	public static Vector3 WorldToCanonicalIn( PlanetFrame frame, Vector3 world )
	{
		if ( frame.CurvatureRadius == frame.PhysicalRadius )
			return WorldToCanonicalRigidIn( frame, world );
		var chart = ToLocalAt( world, frame.CurvatureRadius );
		return frame.OriginCenter + CanonicalVector( frame, ToWorldAt( chart, frame.PhysicalRadius ) + new Vector3( 0f, frame.PhysicalRadius, 0f ) );
	}
	public static Vector3 CanonicalToWorld( Vector3 canonical ) => CanonicalToWorldIn( Frame(), canonical );
	public static Vector3 WorldToCanonical( Vector3 world ) => WorldToCanonicalIn( Frame(), world );
	public static Vector3 PreviousWorldToCanonical( Vector3 world ) => WorldToCanonicalIn( PreviousFrame(), world );
	public static Vector3 CanonicalDirectionToWorldIn( PlanetFrame frame, Vector3 canonical, Vector3 direction )
	{
		var local = FrameVector( frame, direction );
		if ( frame.CurvatureRadius == frame.PhysicalRadius ) return local;
		var chart = ObserverChart( frame, canonical );
		return DirectionToWorldAt( chart, DirectionToLocalAt( chart, local, frame.PhysicalRadius ), frame.CurvatureRadius );
	}
	public static Vector3 WorldDirectionToCanonicalIn( PlanetFrame frame, Vector3 world, Vector3 direction )
	{
		if ( frame.CurvatureRadius == frame.PhysicalRadius ) return CanonicalVector( frame, direction );
		var chart = ToLocalAt( world, frame.CurvatureRadius );
		return CanonicalVector( frame, DirectionToWorldAt( chart, DirectionToLocalAt( chart, direction, frame.CurvatureRadius ), frame.PhysicalRadius ) );
	}
	public static Vector3 CanonicalDirectionToWorld( Vector3 canonical, Vector3 direction ) => CanonicalDirectionToWorldIn( Frame(), canonical, direction );
	public static Vector3 WorldDirectionToCanonical( Vector3 world, Vector3 direction ) => WorldDirectionToCanonicalIn( Frame(), world, direction );
	public static Vector3 PreviousWorldDirectionToCanonical( Vector3 world, Vector3 direction ) => WorldDirectionToCanonicalIn( PreviousFrame(), world, direction );
	/// <summary>Physical velocity uses the full Jacobian; camera directions intentionally use only its rotation.</summary>
	public static Vector3 CanonicalVelocityToWorldIn( PlanetFrame frame, Vector3 canonical, Vector3 velocity )
	{
		var local = FrameVector( frame, velocity );
		if ( frame.CurvatureRadius == frame.PhysicalRadius ) return local;
		var chart = ObserverChart( frame, canonical );
		return DifferentialToWorldAt( chart, DifferentialToLocalAt( chart, local, frame.PhysicalRadius ), frame.CurvatureRadius );
	}
	public static Vector3 WorldVelocityToCanonicalIn( PlanetFrame frame, Vector3 world, Vector3 velocity )
	{
		if ( frame.CurvatureRadius == frame.PhysicalRadius ) return CanonicalVector( frame, velocity );
		var chart = ToLocalAt( world, frame.CurvatureRadius );
		return CanonicalVector( frame, DifferentialToWorldAt( chart, DifferentialToLocalAt( chart, velocity, frame.CurvatureRadius ), frame.PhysicalRadius ) );
	}
	public static Vector3 CanonicalVelocityToWorld( Vector3 canonical, Vector3 velocity ) => CanonicalVelocityToWorldIn( Frame(), canonical, velocity );
	public static Vector3 WorldVelocityToCanonical( Vector3 world, Vector3 velocity ) => WorldVelocityToCanonicalIn( Frame(), world, velocity );
	public static Vector3 PreviousWorldVelocityToCanonical( Vector3 world, Vector3 velocity ) => WorldVelocityToCanonicalIn( PreviousFrame(), world, velocity );
	public static Vector3 CanonicalNormalToWorldIn( PlanetFrame frame, Vector3 canonical, Vector3 normal )
	{
		var local = FrameVector( frame, normal );
		if ( frame.CurvatureRadius == frame.PhysicalRadius ) return local.Normal;
		var chart = ObserverChart( frame, canonical );
		return NormalToWorldAt( chart, NormalToLocalAt( chart, local, frame.PhysicalRadius ), frame.CurvatureRadius );
	}
	public static Vector3 WorldNormalToCanonicalIn( PlanetFrame frame, Vector3 world, Vector3 normal )
	{
		if ( frame.CurvatureRadius == frame.PhysicalRadius ) return CanonicalVector( frame, normal ).Normal;
		var chart = ToLocalAt( world, frame.CurvatureRadius );
		return CanonicalVector( frame, NormalToWorldAt( chart, NormalToLocalAt( chart, normal, frame.CurvatureRadius ), frame.PhysicalRadius ) ).Normal;
	}
	public static Vector3 CanonicalNormalToWorld( Vector3 canonical, Vector3 normal ) => CanonicalNormalToWorldIn( Frame(), canonical, normal );
	public static Vector3 WorldNormalToCanonical( Vector3 world, Vector3 normal ) => WorldNormalToCanonicalIn( Frame(), world, normal );
	public static Vector3 ToWorld( Vector3 chart ) => ToWorldIn( Frame(), chart );
	public static Vector3 ToLocal( Vector3 world ) => ToLocalIn( Frame(), world );
	// Prepared variants let a ray or mesh shader read its frame once and reuse it throughout its samples.
	public static Vector3 ToWorldIn( PlanetFrame frame, Vector3 chart ) => frame.Flat ? chart : BodyRelativeToWorldIn( frame, ToWorldAt( chart, frame.PhysicalRadius ) + new Vector3( 0f, frame.PhysicalRadius, 0f ) );
	public static Vector3 ToLocalIn( PlanetFrame frame, Vector3 world ) => frame.Flat ? world : ToLocalAt( WorldToBodyRelativeIn( frame, world ) - new Vector3( 0f, frame.PhysicalRadius, 0f ), frame.PhysicalRadius );
	public static Vector3 CameraLocal() => ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );

	public static Vector3 ToWorldAt( Vector3 p, float radius )
	{
		if ( radius <= 0f ) return p;
		float s = length( new Vector2( p.x, p.z ) );
		float a = s / radius;
		float sinc = a < 0.25f ? 1f - a * a / 6f + a * a * a * a / 120f - a * a * a * a * a * a / 5040f : sin( a ) / a;
		float h = a < 0.25f ? a * 0.5f * (1f - a * a / 24f + a * a * a * a / 1920f) : sin( a * 0.5f );
		// Avoid subtracting two kilometre-sized radii at beach/footprint scale.
		return new Vector3( p.x * sinc * (1f + p.y / radius), p.y * cos( a ) - 2f * radius * h * h, p.z * sinc * (1f + p.y / radius) );
	}
	public static Vector3 ToLocalAt( Vector3 p, float radius )
	{
		if ( radius <= 0f ) return p;
		float sx = length( new Vector2( p.x, p.z ) );
		float r = length( p + new Vector3( 0, radius, 0 ) );
		float h = (2f * radius * p.y + dot( p, p )) / max( r + radius, 0.001f );
		float cy = radius + p.y;
		// Longitude is undefined at the antipode. Choose the +X rim of the chart, never Tidewatch's origin.
		if ( sx < 0.00001f && cy < 0f ) return new Vector3( 3.14159265f * radius, h, 0f );
		float ratio = sx / max( cy, 0.001f );
		float ratio2 = ratio * ratio;
		// Small-angle atan implementations can lose absolute accuracy while unfolding towards a huge radius.
		float k = cy > 0f && ratio < 0.25f ? radius / cy * (1f - ratio2 / 3f + ratio2 * ratio2 / 5f - ratio2 * ratio2 * ratio2 / 7f + ratio2 * ratio2 * ratio2 * ratio2 / 9f - ratio2 * ratio2 * ratio2 * ratio2 * ratio2 / 11f)
			: sx > 0.00001f ? atan( sx, cy ) * radius / sx : 1f;
		return new Vector3( p.x * k, h, p.z * k );
	}
	public static Vector3 DirectionToWorld( Vector3 p, Vector3 v ) => DirectionToWorldIn( Frame(), p, v );
	public static Vector3 DirectionToWorldIn( PlanetFrame frame, Vector3 p, Vector3 v )
	{
		if ( frame.Flat ) return v;
		return CanonicalDirectionToWorldIn( frame, CanonicalFromChartIn( frame, p ), SpinToCanonical( frame, DirectionToWorldAt( p, v, frame.PhysicalRadius ) ) );
	}
	public static Vector3 DirectionToLocal( Vector3 p, Vector3 v ) => DirectionToLocalIn( Frame(), p, v );
	public static Vector3 DirectionToLocalIn( PlanetFrame frame, Vector3 p, Vector3 v )
	{
		if ( frame.Flat ) return v;
		var world = CanonicalToWorldIn( frame, CanonicalFromChartIn( frame, p ) );
		return DirectionToLocalAt( p, CanonicalToSpin( frame, WorldDirectionToCanonicalIn( frame, world, v ) ), frame.PhysicalRadius );
	}
	public static Vector3 DirectionToWorldAt( Vector3 p, Vector3 v, float radius )
	{
		if ( radius <= 0f ) return v;
		float s = length( new Vector2( p.x, p.z ) );
		if ( s < 0.00001f ) return v;
		var e = new Vector3( p.x / s, 0, p.z / s );
		float c = cos( s / radius ), sn = sin( s / radius ), vr = dot( v, e );
		return v + e * (vr * (c - 1f) + v.y * sn) + new Vector3( 0, v.y * (c - 1f) - vr * sn, 0 );
	}
	public static Vector3 DirectionToLocalAt( Vector3 p, Vector3 v, float radius )
	{
		if ( radius <= 0f ) return v;
		float s = length( new Vector2( p.x, p.z ) );
		if ( s < 0.00001f ) return v;
		var e = new Vector3( p.x / s, 0, p.z / s );
		float c = cos( s / radius ), sn = sin( s / radius ), vr = dot( v, e );
		return v + e * (vr * (c - 1f) - v.y * sn) + new Vector3( 0, v.y * (c - 1f) + vr * sn, 0 );
	}
	public static Vector3 DifferentialToWorldAt( Vector3 p, Vector3 v, float radius )
	{
		if ( radius <= 0f ) return v;
		float s = length( new Vector2( p.x, p.z ) ), angle = s / radius;
		var e = s > 0.00001f ? new Vector3( p.x / s, 0f, p.z / s ) : new Vector3( 1f, 0f, 0f );
		float radial = max( 1f + p.y / radius, 0.001f );
		float azimuth = radial * max( angle < 0.25f ? 1f - angle * angle / 6f + angle * angle * angle * angle / 120f - angle * angle * angle * angle * angle * angle / 5040f : sin( angle ) / angle, 0.001f );
		var vertical = new Vector3( 0f, v.y, 0f );
		var along = e * dot( v, e );
		return DirectionToWorldAt( p, along * radial + (v - vertical - along) * azimuth + vertical, radius );
	}
	public static Vector3 DifferentialToLocalAt( Vector3 p, Vector3 v, float radius )
	{
		if ( radius <= 0f ) return v;
		v = DirectionToLocalAt( p, v, radius );
		float s = length( new Vector2( p.x, p.z ) ), angle = s / radius;
		var e = s > 0.00001f ? new Vector3( p.x / s, 0f, p.z / s ) : new Vector3( 1f, 0f, 0f );
		float radial = max( 1f + p.y / radius, 0.001f );
		float azimuth = radial * max( angle < 0.25f ? 1f - angle * angle / 6f + angle * angle * angle * angle / 120f - angle * angle * angle * angle * angle * angle / 5040f : sin( angle ) / angle, 0.001f );
		var vertical = new Vector3( 0f, v.y, 0f );
		var along = e * dot( v, e );
		return along / radial + (v - vertical - along) / azimuth + vertical;
	}
	public static Vector3 NormalToWorld( Vector3 p, Vector3 n ) => NormalToWorldIn( Frame(), p, n );
	public static Vector3 NormalToWorldIn( PlanetFrame frame, Vector3 p, Vector3 n )
	{
		if ( frame.Flat ) return n;
		return CanonicalNormalToWorldIn( frame, CanonicalFromChartIn( frame, p ), SpinToCanonical( frame, NormalToWorldAt( p, n, frame.PhysicalRadius ) ) );
	}
	public static Vector3 NormalToLocal( Vector3 p, Vector3 n ) => NormalToLocalIn( Frame(), p, n );
	public static Vector3 NormalToLocalIn( PlanetFrame frame, Vector3 p, Vector3 n )
	{
		if ( frame.Flat ) return n;
		var world = CanonicalToWorldIn( frame, CanonicalFromChartIn( frame, p ) );
		return NormalToLocalAt( p, CanonicalToSpin( frame, WorldNormalToCanonicalIn( frame, world, n ) ), frame.PhysicalRadius );
	}
	public static Vector3 NormalToWorldAt( Vector3 p, Vector3 n, float r )
	{
		if ( r <= 0f ) return n;
		float s = length( new Vector2( p.x, p.z ) ), a = s / r;
		var e = s > 0.00001f ? new Vector3( p.x / s, 0, p.z / s ) : new Vector3( 1, 0, 0 );
		float radial = max( 1f + p.y / r, 0.001f );
		float azimuth = radial * max( a < 0.25f ? 1f - a * a / 6f + a * a * a * a / 120f - a * a * a * a * a * a / 5040f : sin( a ) / a, 0.001f );
		var vertical = new Vector3( 0, n.y, 0 );
		var horizontal = n - vertical;
		var nr = e * dot( n, e );
		return normalize( DirectionToWorldAt( p, nr / radial + (horizontal - nr) / azimuth + vertical, r ) );
	}
	public static Vector3 NormalToLocalAt( Vector3 p, Vector3 n, float r )
	{
		if ( r <= 0f ) return n;
		var v = DirectionToLocalAt( p, n, r );
		float s = length( new Vector2( p.x, p.z ) ), a = s / r;
		var e = s > 0.00001f ? new Vector3( p.x / s, 0, p.z / s ) : new Vector3( 1, 0, 0 );
		float radial = max( 1f + p.y / r, 0.001f );
		float azimuth = radial * max( a < 0.25f ? 1f - a * a / 6f + a * a * a * a / 120f - a * a * a * a * a * a / 5040f : sin( a ) / a, 0.001f );
		var vertical = new Vector3( 0, v.y, 0 );
		var nr = e * dot( v, e );
		return normalize( nr * radial + (v - vertical - nr) * azimuth + vertical );
	}
	/// <summary>A full radial-up camera orientation in the engine's public coordinate system.</summary>
	public static Rotation CameraRotation( Vector3 worldForward, Vector3 worldUp )
	{
		var f = normalize( Isl.DirToSbox( worldForward ) );
		var u = normalize( Isl.DirToSbox( worldUp ) );
		var q = Rotation.LookAt( f );
		var desired = normalize( u - f * dot( u, f ) );
		float twist = atan( dot( cross( q.Up, desired ), f ), dot( q.Up, desired ) );
		return Rotation.FromAxis( f, degrees( twist ) ) * q;
	}
}
