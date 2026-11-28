using static Sandbox.Gpu.Glsl;

/// <summary>Split solar coordinates keep nearby metre geometry precise even at the outer planets.</summary>
public struct SolarPosition
{
	public Vector3Int Sector;
	public Vector3 Offset;
}

/// <summary>One GPU controller samples offline tracks before bodies, observers and actors update.
/// Each component owns its writes: the controller publishes buffers, then each PlanetBody reads its row.</summary>
[Title( "Solar System" ), Category( "Island" ), Icon( "solar_power" ), Order( -1000 )]
public sealed class SolarSystem : GpuComponent
{
	[Property] public bool Running { get; set; } = true;
	[Property] public DataTexture Orbits { get; set; } = "solar/orbits.bin";
	[Property] public float TimeScale { get; set; } = 120f;
	[State] public bool Ready;
	[State] public bool HasSun;
	[State] public bool InitialFrame;
	[State] public int TrackCount;
	[State] public int ShiftTick = -1;
	[State] public Vector3Int OriginSector;
	[State] public Vector3 OriginOffset;
	[State] public Vector3 RebaseDelta;
	[State] public Vector3 SunCenter;
	[State] public Vector3 ObserverSunDirection = new Vector3( 0.7907f, 0.3796f, 0.4805f );
	[Buffer( 4096 )] public uint[] PhaseHigh;
	[Buffer( 4096 )] public uint[] PhaseLow;
	/// <summary>Each body's turn about its pole since the epoch (the same fractional-cycle pair as the orbits; the sign of
	/// the sidereal period is in the track: Venus and Uranus turn the other way), published as a fraction of a turn and
	/// as the turning rate (radians per real second, the time scale and the 9 key's rate included).</summary>
	[Buffer( 4096 )] public uint[] SpinHigh;
	[Buffer( 4096 )] public uint[] SpinLow;
	[Buffer( 4096 )] public float[] SpinTurn;
	[Buffer( 4096 )] public float[] SpinRate;
	[Buffer( 4096 )] public Vector3Int[] RelativeSector;
	[Buffer( 4096 )] public Vector3[] RelativeOffset;
	[Buffer( 4096 )] public Vector3Int[] AbsoluteSector;
	[Buffer( 4096 )] public Vector3[] AbsoluteOffset;
	[Buffer( 4096 )] public Vector3Int[] PreviousAbsoluteSector;
	[Buffer( 4096 )] public Vector3[] PreviousAbsoluteOffset;
	const float CellSize = 1024f;

	Vector4 Read( int index ) => Orbits.Load( index & 2047, index >> 11 );
	public static bool IsPhysicalSun( PlanetBody body ) => body.IsValid() && body.Active && body.Kind == 4;
	public static SolarPosition Normalize( SolarPosition value )
	{
		var carry = floor( (value.Offset + new Vector3( 512f, 512f, 512f )) / CellSize );
		value.Sector += new Vector3Int( (int)carry.x, (int)carry.y, (int)carry.z );
		value.Offset -= carry * CellSize;
		return value;
	}
	public static SolarPosition Add( SolarPosition a, SolarPosition b )
	{
		a.Sector += b.Sector; a.Offset += b.Offset;
		return Normalize( a );
	}
	public static Vector3 Difference( SolarPosition a, SolarPosition b )
	{
		var sectors = a.Sector - b.Sector;
		return new Vector3( sectors.x, sectors.y, sectors.z ) * CellSize + (a.Offset - b.Offset);
	}
	public SolarPosition Absolute( int index )
	{
		var p = new SolarPosition(); p.Sector = AbsoluteSector[index]; p.Offset = AbsoluteOffset[index]; return p;
	}
	public Vector3 LocalCenter( int index )
	{
		var origin = new SolarPosition(); origin.Sector = OriginSector; origin.Offset = OriginOffset;
		return Difference( Absolute( index ), origin );
	}
	public Vector3 PhysicalDelta( int index )
	{
		var previous = new SolarPosition(); previous.Sector = PreviousAbsoluteSector[index]; previous.Offset = PreviousAbsoluteOffset[index];
		return Difference( Absolute( index ), previous );
	}
	void AdvancePhase( int index, float inversePeriod, float dt )
	{
		// A uint pair holds fractional orbital cycles: no ever-growing float clock or outer-orbit stall.
		// Base-65536 extraction avoids undefined float-to-uint conversion at exactly 2^32.
		float digits = fract( max( dt, 0f ) * max( TimeScale, 0f ) * inversePeriod ) * 65536f;
		uint a = (uint)floor( digits ); digits = fract( digits ) * 65536f;
		uint b = (uint)floor( digits ); digits = fract( digits ) * 65536f;
		uint c = (uint)floor( digits ); digits = fract( digits ) * 65536f;
		uint d = (uint)floor( digits );
		uint before = PhaseLow[index];
		PhaseLow[index] += (c << 16) | d;
		PhaseHigh[index] += ((a << 16) | b) + (PhaseLow[index] < before ? 1u : 0u);
	}
	void AdvanceSpin( int index, float inversePeriod, float dt )
	{
		float digits = fract( dt * max( TimeScale, 0f ) * inversePeriod ) * 65536f;
		uint a = (uint)floor( digits ); digits = fract( digits ) * 65536f;
		uint b = (uint)floor( digits ); digits = fract( digits ) * 65536f;
		uint c = (uint)floor( digits ); digits = fract( digits ) * 65536f;
		uint d = (uint)floor( digits );
		uint before = SpinLow[index];
		SpinLow[index] += (c << 16) | d;
		SpinHigh[index] += ((a << 16) | b) + (SpinLow[index] < before ? 1u : 0u);
	}
	SolarPosition Sample( int index, Vector4 header )
	{
		var p = new SolarPosition();
		if ( header.y <= 0f ) return p;
		int shift = 32 - (int)header.w;
		uint segment = PhaseHigh[index] >> shift;
		uint mask = (1u << shift) - 1u;
		float u = ((float)(PhaseHigh[index] & mask) + (float)PhaseLow[index] * (1f / 4294967296f)) / exp2( (float)shift );
		float u2 = u * u, u3 = u2 * u;
		int start = (int)header.y + (int)segment * 5;
		var sector = Read( start ).xyz;
		p.Sector = new Vector3Int( (int)sector.x, (int)sector.y, (int)sector.z );
		p.Offset = Read( start + 1 ).xyz + Read( start + 2 ).xyz * (3f * u2 - 2f * u3)
			+ Read( start + 3 ).xyz * (u3 - 2f * u2 + u) + Read( start + 4 ).xyz * (u3 - u2);
		return Normalize( p );
	}
	static Vector3 Observer()
	{
		var ship = Scene.First<IslandShip>();
		if ( ship.IsValid() && ship.Ready && ship.Piloting ) return ship.FlightPosition;
		var player = Scene.First<IslandPlayer>();
		if ( player.IsValid() && player.CanonicalReady ) return player.CanonicalFeet;
		return Vector3.Zero;
	}
	protected override void OnFixedUpdate()
	{
		RebaseDelta = Vector3.Zero;
		ShiftTick = Time.Tick;
		if ( !Running ) return;
		var table = Read( 0 );
		if ( table.x != 314159f || table.y != 1f || table.w != CellSize || table.z < 1f || table.z > 4096f ) { Ready = false; return; }
		TrackCount = (int)table.z;
		InitialFrame = !Ready;
		float rate = Weather.ClockRate(), dt = Time.Delta * rate;
		for ( int index = 0; index < TrackCount; index++ )
		{
			var header = Read( 1 + index * 2 );
			var track = Read( 2 + index * 2 );   // (id, radius, orbital period, signed inverse sidereal rotation period)
			if ( !InitialFrame ) { AdvancePhase( index, header.z, dt ); AdvanceSpin( index, track.w, dt ); }
			SpinTurn[index] = (float)SpinHigh[index] * (1f / 4294967296f);
			SpinRate[index] = 6.2831853f * track.w * max( TimeScale, 0f ) * rate;
			var relative = Sample( index, header );
			RelativeSector[index] = relative.Sector; RelativeOffset[index] = relative.Offset;
		}
		// Parent rows are available before composition. Scene order and GPU thread order are irrelevant.
		for ( int index = 0; index < TrackCount; index++ )
		{
			PreviousAbsoluteSector[index] = AbsoluteSector[index]; PreviousAbsoluteOffset[index] = AbsoluteOffset[index];
			var absolute = new SolarPosition();
			int ancestor = index;
			for ( int depth = 0; depth < TrackCount; depth++ )
			{
				var relative = new SolarPosition(); relative.Sector = RelativeSector[ancestor]; relative.Offset = RelativeOffset[ancestor];
				absolute = Add( absolute, relative );
				ancestor = (int)Read( 1 + ancestor * 2 ).x;
				if ( ancestor < 0 || ancestor >= TrackCount ) break;
			}
			AbsoluteSector[index] = absolute.Sector; AbsoluteOffset[index] = absolute.Offset;
			if ( InitialFrame ) { PreviousAbsoluteSector[index] = absolute.Sector; PreviousAbsoluteOffset[index] = absolute.Offset; }
		}
		var origin = new SolarPosition(); origin.Sector = OriginSector; origin.Offset = OriginOffset;
		if ( InitialFrame )
		{
			var start = PlanetSpace.SceneBody();
			if ( start.IsValid() && start.OrbitIndex >= 0 && start.OrbitIndex < TrackCount )
			{
				origin = Absolute( start.OrbitIndex ); origin.Offset -= start.Center; origin = Normalize( origin );
			}
		}
		var observer = Observer();
		if ( !InitialFrame && max( abs( observer.x ), max( abs( observer.y ), abs( observer.z ) ) ) > CellSize )
		{
			RebaseDelta = floor( observer / CellSize + new Vector3( 0.5f, 0.5f, 0.5f ) ) * CellSize;
			// A rebase is an exact integer number of cells. Never add a far teleport to the small residual.
			var cells = RebaseDelta / CellSize;
			origin.Sector += new Vector3Int( (int)cells.x, (int)cells.y, (int)cells.z );
		}
		OriginSector = origin.Sector; OriginOffset = origin.Offset;
		HasSun = false;
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !IsPhysicalSun( body ) ) continue;
			SunCenter = body.OrbitIndex >= 0 && body.OrbitIndex < TrackCount ? LocalCenter( body.OrbitIndex ) : body.Center - RebaseDelta;
			HasSun = true;
			break;
		}
		if ( HasSun )
		{
			var sunlight = SunCenter - (observer - RebaseDelta);
			if ( dot( sunlight, sunlight ) > 0.0001f ) ObserverSunDirection = normalize( sunlight );
		}
		Ready = true;
	}

	// ---- planet light: which bodies can matter to the observed body's surface this frame ---------------------------
	/// <summary>Skip bodies that cannot eclipse or planetshine on the observed body (exact; off for A/B comparisons).</summary>
	[Property] public bool CullPlanetLight { get; set; } = true;
	/// <summary>Body id the tables below were computed for (-1: none, every receiver loops over all bodies).</summary>
	[Local] public int LightReceiver = -1;
	/// <summary>The physical Sun this frame, for every receiver (SunKnown): its centre and radius.</summary>
	[Local] public bool SunKnown;
	[Local] public Vector3 SunPoint;
	[Local] public float SunRadius;
	/// <summary>The receiver's own Sun in its turning axes (PlanetSpace.RelativeSunDirectionOf), once per frame.</summary>
	[Local] public Vector3 ReceiverSun;
	/// <summary>The bodies that can cover part of the Sun somewhere on the receiver: xyz centre, w radius.</summary>
	[Local] public int EclipseCount;
	[Buffer( 32 )] public Vector4[] EclipseBodies;
	/// <summary>The bodies that can planetshine visibly (solid angle above PlanetLight's cut) on it: xyz centre, w radius;
	/// the Sun's direction at each (PlanetSpace.SunDirectionAt); each one's albedo (its display tint).</summary>
	[Local] public int ShineCount;
	[Buffer( 32 )] public Vector4[] ShineBodies;
	[Buffer( 32 )] public Vector4[] ShineSuns;
	[Buffer( 32 )] public Vector4[] ShineAlbedos;
	public const int LightTableSize = 32;

	/// <summary>
	/// Eclipses and planetshine are exact per pixel but their bodies are far away: once per frame, keep only the bodies
	/// that can pass PlanetLight's per-point rejections anywhere on the observed body (a conservative sphere around it),
	/// in compact tables with everything that is the same for every point (each body's centre, radius, the Sun's direction
	/// at it, its albedo). The surface's pixels then walk the tables (usually one entry or none) instead of the 32 bodies,
	/// with exactly the result the full loops give.
	/// </summary>
	[Kernel( Threads = 1, Stage = KernelStage.Frame )]
	void PrepareLight()
	{
		LightReceiver = -1;
		EclipseCount = 0;
		ShineCount = 0;
		var sunBody = GameObject.None.Get<PlanetBody>();
		foreach ( var body in Scene.All<PlanetBody>() )
			if ( body.Active && body.Kind == 4 ) { sunBody = body; break; }
		SunKnown = sunBody.IsValid();
		SunPoint = SunKnown ? sunBody.Center : Vector3.Zero;
		SunRadius = SunKnown ? sunBody.SafeRadius() : 0f;
		var receiver = PlanetSpace.ActiveBody();
		if ( !CullPlanetLight || !receiver.IsValid() ) return;
		ReceiverSun = PlanetSpace.RelativeSunDirectionOf( receiver.ReadSurfaceBody() );
		var c = receiver.Center;
		float r = receiver.SafeRadius() * 1.25f + receiver.SurfaceHeightLimit + 10f;
		var toSun = SunKnown ? SunPoint - c : Vector3.Zero;
		float sunDistance = toSun.Length;
		// Too close to bound the cone: keep every occluder (the per-point loop decides).
		bool bounded = SunKnown && sunDistance - r > r * 4f;
		var u = bounded ? toSun / sunDistance : Vector3.Zero;
		float sunAngle = bounded ? asin( clamp( SunRadius / (sunDistance - r), 0f, 1f ) ) : 0f;
		float turn = bounded ? 2f * r / (sunDistance - r) : 0f;
		int eclipses = 0, shines = 0;
		bool overflow = false;
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			// The per-point loops skip these before any test.
			if ( !body.Active || body.Kind == 4 || body.BodyId == receiver.BodyId ) continue;
			var v = body.Center - c;
			float d = v.Length;
			float radius = body.SafeRadius();
			// Eclipse: p sees the body within (radius + along * sunAngle * 1.01) of its line to the Sun. Over the sphere the
			// perpendicular distance shrinks by at most r plus the turn of the Sun direction, the threshold grows to its bound.
			bool covers = true;
			if ( bounded )
			{
				float along = dot( v, u );
				float perp = (v - u * along).Length;
				float reach = (radius + (d + r) * sunAngle * 1.01f) * 1.01f + 0.01f * r + 1f;
				bool rejected = perp - r - (d + r) * turn > reach;
				covers = !rejected;
			}
			if ( covers )
			{
				if ( eclipses >= LightTableSize ) overflow = true;
				else { EclipseBodies[eclipses] = new Vector4( body.Center.x, body.Center.y, body.Center.z, radius ); eclipses++; }
			}
			// Planetshine: solid = radius^2 / distance^2 must reach the 1e-7 cut somewhere on the sphere.
			float nearest = d - r;
			if ( nearest <= 0f || radius * radius > 0.98e-7f * nearest * nearest )
			{
				if ( shines >= LightTableSize ) overflow = true;
				else
				{
					var sun = PlanetSpace.SunDirectionAt( body.Center );
					var albedo = clamp( body.Tint * 0.9f, Vector3.Zero, new Vector3( 0.9f ) );
					ShineBodies[shines] = new Vector4( body.Center.x, body.Center.y, body.Center.z, radius );
					ShineSuns[shines] = new Vector4( sun.x, sun.y, sun.z, 0f );
					ShineAlbedos[shines] = new Vector4( albedo.x, albedo.y, albedo.z, 0f );
					shines++;
				}
			}
		}
		// More bodies than the tables hold: keep the full loops.
		if ( overflow ) return;
		EclipseCount = eclipses;
		ShineCount = shines;
		LightReceiver = receiver.BodyId;
	}
}
