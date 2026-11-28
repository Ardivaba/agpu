using static Sandbox.Gpu.Glsl;

/// <summary>A physical sphere in the shared inertial metre coordinate system. Presentation never moves it.</summary>
[Title( "Planet Body" ), Category( "Island" ), Icon( "public" ), Order( -40 )]
public sealed class PlanetBody : GpuComponent
{
	[Property] public bool Active { get; set; } = true;
	/// <summary>The scene's authored content is on this body: its placed entities (props, lamps, caves, decks) are
	/// positioned in this body's chart, and the authored ground (the island's Isl functions) is its land around the
	/// chart's +Y pole. Data only: no code path depends on it (docs/one-world.md).</summary>
	[Property] public bool AuthoredLand { get; set; }
	[Property] public Vector3 Center { get; set; } = new Vector3( 0f, -1300f, 0f );
	[Property] public float Radius { get; set; } = 1300f;
	[Property] public int Seed { get; set; }
	// Defaults retain the original island's material and geography.
	[Property] public int Kind { get; set; }
	[Property] public int MaterialStyle { get; set; }
	[Property] public Vector3 Tint { get; set; } = new Vector3( 1f, 1f, 1f );
	[Property] public float AtmosphereDensity { get; set; } = 1f;
	[Property] public float AtmosphereHeight { get; set; } = 0.22f;
	[Property] public float Relief { get; set; } = 0.02f;
	[Property] public Vector3 Axis { get; set; } = new Vector3( 0f, 1f, 0f );
	[Property] public float RingInnerRadius { get; set; }
	[Property] public float RingOuterRadius { get; set; }
	[Property] public float RingOpacity { get; set; } = 0.8f;
	// Negative indices retain authored static-body placement, including scenes without a solar system.
	[Property] public int OrbitIndex { get; set; } = -1;
	[State] public Vector3 PreviousCenter;
	[State] public Vector3 CenterDelta;
	[State] public Vector3 LinearVelocity;
	[State] public Vector3 SunDirection = new Vector3( 0.7907f, 0.3796f, 0.4805f );
	/// <summary>The body's spin: its body-fixed axes in the shared inertial axes (the columns of the rotation about Axis
	/// by the day's angle, SolarSystem.SpinTurn), this tick and the previous one. Everything on the body (its maps, chart,
	/// placed content, the walker, the sea) is body-fixed and turns with it; ToRelative / FromRelative carry inertial
	/// points into that space and back. The real day: the Sun crosses the sky because the body turns under it.</summary>
	[State] public Vector3 SpinX = new Vector3( 1f, 0f, 0f );
	[State] public Vector3 SpinY = new Vector3( 0f, 1f, 0f );
	[State] public Vector3 SpinZ = new Vector3( 0f, 0f, 1f );
	[State] public Vector3 PreviousSpinX = new Vector3( 1f, 0f, 0f );
	[State] public Vector3 PreviousSpinY = new Vector3( 0f, 1f, 0f );
	[State] public Vector3 PreviousSpinZ = new Vector3( 0f, 0f, 1f );
	/// <summary>The spin's angular velocity (radians per real second, the time scale included), along the pole.</summary>
	[State] public Vector3 AngularVelocity;
	[State] public Vector3Int SolarSector;
	[State] public Vector3 SolarOffset;
	[State] public bool OrbitReady;
	[State] public bool StaticPositionReady;
	[State] public Vector3 StaticLocalCenter;
	[Local] public Vector3 RenderCenter;
	[Local] public Vector3 RenderCenterDelta;
	[Local] public bool RenderCenterReady;
	protected override void OnFixedUpdate()
	{
		PreviousCenter = Center;
		CenterDelta = Vector3.Zero;
		LinearVelocity = Vector3.Zero;
		PreviousSpinX = SpinX; PreviousSpinY = SpinY; PreviousSpinZ = SpinZ;
		var solar = Scene.First<SolarSystem>();
		if ( !solar.IsValid() || !solar.Running || !solar.Ready || solar.ShiftTick != Time.Tick ) return;
		var authoredCenter = Center;
		PreviousCenter = Center - solar.RebaseDelta;
		Center = PreviousCenter;
		if ( OrbitIndex >= 0 && OrbitIndex < solar.TrackCount )
		{
			SolarSector = solar.AbsoluteSector[OrbitIndex]; SolarOffset = solar.AbsoluteOffset[OrbitIndex];
			Center = solar.LocalCenter( OrbitIndex );
			CenterDelta = OrbitReady ? solar.PhysicalDelta( OrbitIndex ) : Vector3.Zero;
			// The day: the body has turned SpinTurn of a turn about its pole since the epoch.
			var pole = SpinAxis();
			float angle = solar.SpinTurn[OrbitIndex] * 6.2831853f;
			float c = cos( angle ), s = sin( angle );
			SpinX = Spun( new Vector3( 1f, 0f, 0f ), pole, c, s );
			SpinY = Spun( new Vector3( 0f, 1f, 0f ), pole, c, s );
			SpinZ = Spun( new Vector3( 0f, 0f, 1f ), pole, c, s );
			AngularVelocity = pole * solar.SpinRate[OrbitIndex];
			if ( !OrbitReady ) { PreviousSpinX = SpinX; PreviousSpinY = SpinY; PreviousSpinZ = SpinZ; }
		}
		else
		{
			// Static bodies retain a split absolute anchor too. Repeated far rebases must not round
			// their original fractional metres away. An explicit Center property edit relocates the anchor.
			if ( !StaticPositionReady || authoredCenter != StaticLocalCenter )
			{
				var origin = new SolarPosition();
				var cells = solar.RebaseDelta / 1024f;
				origin.Sector = solar.OriginSector - new Vector3Int( (int)cells.x, (int)cells.y, (int)cells.z );
				origin.Offset = solar.OriginOffset;
				var local = new SolarPosition(); local.Offset = authoredCenter;
				var anchor = SolarSystem.Add( origin, SolarSystem.Normalize( local ) );
				SolarSector = anchor.Sector; SolarOffset = anchor.Offset;
				StaticPositionReady = true;
			}
			var currentOrigin = new SolarPosition(); currentOrigin.Sector = solar.OriginSector; currentOrigin.Offset = solar.OriginOffset;
			var absolute = new SolarPosition(); absolute.Sector = SolarSector; absolute.Offset = SolarOffset;
			Center = SolarSystem.Difference( absolute, currentOrigin );
			StaticLocalCenter = Center;
		}
		if ( !OrbitReady ) PreviousCenter = Center;
		LinearVelocity = Time.Delta > 0f ? CenterDelta / Time.Delta : Vector3.Zero;
		if ( RenderCenterReady ) RenderCenter -= solar.RebaseDelta;
		var sunlight = solar.SunCenter - Center;
		SunDirection = solar.HasSun && dot( sunlight, sunlight ) > 0.0001f ? normalize( sunlight ) : solar.ObserverSunDirection;
		OrbitReady = true;
	}
	protected override void OnUpdate()
	{
		RenderCenterDelta = RenderCenterReady ? Center - RenderCenter : Vector3.Zero;
		RenderCenter = Center;
		RenderCenterReady = true;
	}
	public int BodyId => (int)GameObject.Id;
	public float SafeRadius() => max( Radius, 0.1f );
	public bool HasOcean => Kind == 0;
	public bool HasVegetation => Kind == 0;
	public bool HasSurface => Kind >= 0 && Kind <= 2;
	// Artistic exploration relief; the scientific mean radius remains unchanged.
	public float SurfaceHeightLimit => Kind == 0 ? 120f : min( 120f, SafeRadius() * max( Relief, 0.1f ) );
	/// <summary>The unit pole the body spins about (y when unset).</summary>
	public Vector3 SpinAxis() => dot( Axis, Axis ) > 1e-8f ? Axis.Normal : new Vector3( 0f, 1f, 0f );
	static Vector3 Spun( Vector3 v, Vector3 k, float c, float s ) => v * c + cross( k, v ) * s + k * (dot( k, v ) * (1f - c));
	/// <summary>An inertial (canonical) point in the body's own, turning axes, relative to its centre; and back.</summary>
	public Vector3 ToRelative( Vector3 canonical )
	{
		var d = canonical - Center;
		return new Vector3( dot( d, SpinX ), dot( d, SpinY ), dot( d, SpinZ ) );
	}
	public Vector3 FromRelative( Vector3 relative ) => Center + SpinX * relative.x + SpinY * relative.y + SpinZ * relative.z;
	public Vector3 DirectionToRelative( Vector3 direction ) => new Vector3( dot( direction, SpinX ), dot( direction, SpinY ), dot( direction, SpinZ ) );
	public Vector3 DirectionFromRelative( Vector3 direction ) => SpinX * direction.x + SpinY * direction.y + SpinZ * direction.z;
	/// <summary>How far the body's surface carried an inertial point since the previous tick: its orbit and its spin. A
	/// thing resting on the ground (a parked ship) moves by exactly this.</summary>
	public Vector3 SurfaceCarry( Vector3 previousCanonical )
	{
		var d = previousCanonical - PreviousCenter;
		var relative = new Vector3( dot( d, PreviousSpinX ), dot( d, PreviousSpinY ), dot( d, PreviousSpinZ ) );
		return FromRelative( relative ) - previousCanonical;
	}
	public Vector3 ToCanonical( Vector3 chart ) => FromRelative( ChartToRelative( chart ) );
	public Vector3 ToChart( Vector3 canonical ) => RelativeToChart( ToRelative( canonical ) );
	/// <summary>A point relative to the body's centre in its chart, and back: exact at any solar-system distance.</summary>
	public Vector3 RelativeToChart( Vector3 relative ) => PlanetSpace.ToLocalAt( relative - new Vector3( 0f, SafeRadius(), 0f ), SafeRadius() );
	public Vector3 ChartToRelative( Vector3 chart ) => new Vector3( 0f, SafeRadius(), 0f ) + PlanetSpace.ToWorldAt( chart, SafeRadius() );
	public Vector3 UpAt( Vector3 canonical )
	{
		var delta = canonical - Center;
		return delta.Length > 0.0001f ? delta.Normal : new Vector3( 0f, 1f, 0f );
	}
	public float AltitudeAt( Vector3 canonical ) => (canonical - Center).Length - SafeRadius();
	public Vector3 DirectionToCanonical( Vector3 chart, Vector3 direction ) => DirectionFromRelative( PlanetSpace.DirectionToWorldAt( chart, direction, SafeRadius() ) );
	public Vector3 DirectionToChart( Vector3 chart, Vector3 direction ) => PlanetSpace.DirectionToLocalAt( chart, DirectionToRelative( direction ), SafeRadius() );
	public Vector3 NormalToCanonical( Vector3 chart, Vector3 normal ) => DirectionFromRelative( PlanetSpace.NormalToWorldAt( chart, normal, SafeRadius() ) );
	public Vector3 NormalToChart( Vector3 chart, Vector3 normal ) => PlanetSpace.NormalToLocalAt( chart, DirectionToRelative( normal ), SafeRadius() );
	/// <summary>Transient receiver values for the material and light calculations; no per-frame storage.</summary>
	public PlanetSurfaceBody ReadSurfaceBody()
	{
		var body = new PlanetSurfaceBody();
		body.Id = BodyId; body.Kind = Kind; body.MaterialStyle = MaterialStyle;
		body.AuthoredLand = AuthoredLand; body.Radius = SafeRadius();
		body.HasOcean = HasOcean; body.HasVegetation = HasVegetation;
		body.Center = Center; body.Tint = Tint;
		body.AtmosphereDensity = AtmosphereDensity; body.AtmosphereHeight = AtmosphereHeight;
		body.Seed = Seed; body.Pole = dot( Axis, Axis ) > 1e-8f ? Axis.Normal : new Vector3( 0f, 1f, 0f );
		body.SpinX = SpinX; body.SpinY = SpinY; body.SpinZ = SpinZ;
		return body;
	}

	/// <summary>One resolved component read for a physical body's current render sphere.</summary>
	public PlanetRenderSphere ReadRenderSphere()
	{
		var sphere = new PlanetRenderSphere();
		sphere.IsActive = Active; sphere.SurfaceKind = Kind;
		sphere.SphereCenter = Center; sphere.SphereRadius = SafeRadius();
		return sphere;
	}
}

/// <summary>Transient render query; this introduces no component storage or update cache.</summary>
public struct PlanetRenderSphere
{
	public bool IsActive;
	public int SurfaceKind;
	public Vector3 SphereCenter;
	public float SphereRadius;
}

/// <summary>Immutable values read from one resolved body during a single shading invocation.</summary>
public struct PlanetSurfaceBody
{
	public int Id;
	public int Kind;
	public int MaterialStyle;
	public bool AuthoredLand;
	public float Radius;
	public bool HasOcean;
	public bool HasVegetation;
	public Vector3 Center;
	public Vector3 Tint;
	public float AtmosphereDensity;
	public float AtmosphereHeight;
	public int Seed;
	/// <summary>Unit spin axis (body-fixed): the climate's latitude and prevailing winds.</summary>
	public Vector3 Pole;
	/// <summary>The body's turning axes in the inertial axes (PlanetBody.SpinX..Z): PlanetSpace.RelativeToCanonical.</summary>
	public Vector3 SpinX;
	public Vector3 SpinY;
	public Vector3 SpinZ;
}
