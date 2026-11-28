using static Sandbox.Gpu.Glsl;

/// <summary>
/// Experimental physical-space surface radiosity. A body-fixed cube chart carries 1024 terrain grains,
/// a sparse visibility graph and two irradiance images. Geometry/links rebuild only when the tile or
/// terrain changes; sunlight and the ship lamps relight the grains every frame. These are terrain
/// proxies, not native mesh/physics ray queries. RGB is incident diffuse irradiance divided by PI.
/// </summary>
[Title( "Holy Grain" ), Category( "Island" ), Icon( "light_mode" ), Order( 120 )]
public sealed class WorldZHolyGrain : GpuComponent
{
	public const int Size = 32, Count = Size * Size, Links = 24, Slice = 128;
	[Property] public bool Active { get; set; } = true;
	[Property] public bool ReuseLampVisibility { get; set; } = true;
	[Property, Range( 0f, 1f )] public float Strength { get; set; } = 1f;
	[Property, Range( 0f, 1f )] public float Feedback { get; set; } = 0.65f;
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture IrradianceA { get; set; } = "image:holy-grain-a:32x32";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture IrradianceB { get; set; } = "image:holy-grain-b:32x32";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture RetainedIrradiance { get; set; } = "image:holy-grain-retained:32x32";
	[Buffer( Count )] public Vector4[] Geometry;
	[Buffer( Count )] public Vector4[] Normals;
	[Buffer( Count )] public Vector4[] RetainedGeometry;
	[Buffer( Count )] public Vector4[] RetainedNormals;
	[Buffer( Count )] public Vector4[] Reflectance;
	[Buffer( Count )] public Vector4[] Sources;
	[Buffer( Count )] public uint[] LampEpochs;
	[Buffer( Count )] public uint[] LampVisibilityBits;
	[Buffer( Count )] public float[] SunVisibility;
	[Buffer( Count * Links )] public int[] Neighbours;
	[Buffer( Count * Links )] public float[] Weights;
	[Local] public bool Ready;
	[Local] public float Blend;
	[Local] public int BodyId;
	[Local] public int Generation;
	[Local] public int GeometryCount;
	[Local] public int BuildCount;
	[Local] public int BakeStart;
	[Local] public int WorkCount;
	[Local] public int Steps;
	[Local] public uint Unresolved;
	[Local] public uint VisibleLinks;
	[Local] public uint SunVisible;
	[Local] public uint SunUnresolved;
	[Local] public uint LinkUnresolved;
	[Local] public uint LampUnresolved;
	[Local] public bool RetainedReady;
	[Local] public int RetainCount;
	[Local] public Vector3 FocusRelative;
	[Local] public float FocusShift;
	[Local] public float FocusAltitude;
	[Local] public float BaseCellSpacing;
	[Local] public bool FocusFlying;
	[Local] int CapturePhase;
	[Local] int RetainedBodyId;
	[Local] int RetainedSourceGeneration;
	[Local] int RetainedFace;
	[Local] int RetainedStartX;
	[Local] int RetainedStartY;
	[Local] float RetainedCubeStep;
	[Local] float RetainedCell;
	[Local] int Phase;
	[Local] int Cursor;
	[Local] bool Initialized;
	[Local] GameObject BodyObject;
	[Local] int Face;
	[Local] int StartX;
	[Local] int StartY;
	[Local] float CubeStep;
	[Local] float Cell;
	[Local] float GrainRadius;
	[Local] float GrainHeightLimit;
	[Local] float Slope;
	[Local] bool GrainHome;
	[Local] int SourceGeneration;
	[Local] Vector3 Sun;
	[Local] Vector3 SunLight;
	[Local] uint LampEpoch;
	[Local] bool LampKeyValid;
	[Local] int LampKeyBodyId;
	[Local] int LampKeyGeneration;
	[Local] Vector3 LampEndpoint0;
	[Local] Vector3 LampEndpoint1;

	public static Vector3 ReflectedRadiance( Vector3 albedo, Vector3 incidentOverPi )
		=> clamp( albedo, new Vector3( 0f ), new Vector3( 0.9f ) ) * max( incidentOverPi, new Vector3( 0f ) );
	public static Vector3 SourceRadiance( Vector3 albedo, Vector3 incidentOverPi, Vector3 emission )
		=> ReflectedRadiance( albedo, incidentOverPi ) + max( emission, new Vector3( 0f ) );
	/// <summary>Finite disk approximation to the diffuse view factor. Both endpoint normals matter.</summary>
	public static float FormFactor( Vector3 receiverP, Vector3 receiverN, Vector3 emitterP, Vector3 emitterN, float area )
	{
		var delta = emitterP - receiverP;
		float d2 = dot( delta, delta );
		if ( d2 < 1e-12f || area <= 0f ) return 0f;
		var direction = delta / sqrt( d2 );
		return max( dot( receiverN, direction ), 0f ) * max( dot( emitterN, -direction ), 0f )
			* area / (3.14159265f * d2 + area);
	}
	/// <summary>Deliberate absorption: row mass <= .85 and albedo <= .9 make feedback a contraction.</summary>
	public static float RowScale( float sum ) => min( 1f, 0.85f / max( sum, 1e-12f ) );
	public static float SafeAdvance( float clearance, float lipschitz ) => max( clearance, 0f ) / max( lipschitz, 1f ) * 0.9f;
	public static float SegmentMinimumRadius( Vector3 start, Vector3 end )
	{
		var delta = end - start;
		float t = clamp( -dot( start, delta ) / max( dot( delta, delta ), 1e-20f ), 0f, 1f );
		return (start + delta * t).Length;
	}
	/// <summary>Octahedral height slope plus a conservative triangle-curvature/radius margin.</summary>
	public static float RadialLipschitz( float slope, float radius, float minimumRadius )
		=> 1f + 4f * (max( slope, 0f ) + 1f) * radius / max( minimumRadius, radius * 0.05f );

	public static int CubeFace( Vector3 direction )
	{
		var a = abs( direction );
		return a.y >= a.x && a.y >= a.z ? (direction.y >= 0f ? 0 : 1)
			: a.x >= a.z ? (direction.x >= 0f ? 2 : 3) : (direction.z >= 0f ? 4 : 5);
	}
	public static Vector2 CubeCoordinates( Vector3 direction, int face )
	{
		float denominator = face < 2 ? direction.y * (face == 0 ? 1f : -1f)
			: face < 4 ? direction.x * (face == 2 ? 1f : -1f) : direction.z * (face == 4 ? 1f : -1f);
		if ( denominator <= 1e-8f ) return new Vector2( 1e6f );
		return (face < 2 ? new Vector2( direction.x, direction.z )
			: face < 4 ? new Vector2( direction.z, direction.y ) : new Vector2( direction.x, direction.y )) / denominator;
	}
	public static Vector3 CubeDirection( Vector2 uv, int face )
		=> (face < 2 ? new Vector3( uv.x, face == 0 ? 1f : -1f, uv.y )
			: face < 4 ? new Vector3( face == 2 ? 1f : -1f, uv.y, uv.x )
			: new Vector3( uv.x, uv.y, face == 4 ? 1f : -1f )).Normal;
	public static float SurfaceSpacing( float radius ) => max( 0.025f, min( 4f, radius * 0.01f ) );
	/// <summary>Physical ground-view distance, bounded by the local transport footprint rather than screen pixels.</summary>
	public static float FocusDistance( float altitude, float verticalLook, bool flying, float spacing )
	{
		float walking = spacing * 2f;
		float vertical = clamp( verticalLook, -1f, 1f );
		float tangent = sqrt( max( 1f - vertical * vertical, 0f ) );
		// Near a vertical view, tiny heading noise must not rotate a full walking-size focus offset.
		float poleFade = smoothstep( 0.02f, 0.2f, tangent );
		if ( !flying ) return walking * poleFade;
		// A level flight camera sees ground in its lower field of view. A quarter-radian downward
		// slope is a bounded footprint estimate, not a ray hit or a lighting visibility assertion.
		float estimate = max( walking, max( altitude, 0f ) * tangent / max( -vertical, 0.25f ) );
		estimate = mix( estimate, walking, smoothstep( 0.15f, 0.65f, vertical ) );
		return min( estimate, Size * spacing * 0.4f ) * poleFade;
	}
	public static Vector3 FocusDirection( Vector3 eye, Vector3 forward, float radius, float altitude, bool flying, float spacing, out float shift )
	{
		var up = eye.Normal;
		float vertical = clamp( dot( forward, up ), -1f, 1f );
		var tangent = forward - up * vertical;
		float tangentLength = tangent.Length;
		shift = 0f;
		if ( tangentLength <= 0.00001f ) return up;
		float surfaceRadius = max( eye.Length - altitude, radius * 0.1f );
		shift = min( FocusDistance( altitude, vertical, flying, spacing ), surfaceRadius * 0.35f );
		float angle = shift / surfaceRadius;
		return (up * cos( angle ) + tangent / tangentLength * sin( angle )).Normal;
	}
	/// <summary>Broad grains must not also broaden the height-discontinuity acceptance to several metres.</summary>
	public static float ReceiverPlaneLimit( float radius, float spacing )
		=> min( spacing * 1.5f, max( 0.04f, radius * 0.0025f ) );
	public static Vector3 GeometryNormal( Vector3 areaNormal, Vector3 up, float spacing )
	{
		float magnitude = areaNormal.Length;
		// A collapsed differential must not introduce NaNs or become a fictitious valid donor.
		if ( !(magnitude > spacing * spacing * 1e-8f) ) return Vector3.Zero;
		var normal = areaNormal / magnitude;
		if ( dot( normal, up ) < 0f ) normal = -normal;
		return dot( normal, up ) > 0.00001f ? normal : Vector3.Zero;
	}

	void Reset()
	{
		Ready = false; Blend = 0f; Initialized = false; Cursor = 0; Steps = 0;
	}
	void Invalidate()
	{
		Reset(); RetainedReady = false; RetainCount = 0;
		LampKeyValid = false;
		FocusRelative = Vector3.Zero; FocusShift = 0f; FocusAltitude = 0f; BaseCellSpacing = 0f; FocusFlying = false;
	}
	void RetainDisplayed()
	{
		// Recenter only snapshots a fully displayed bank. Otherwise one retained image could not
		// preserve the current two-bank crossfade without reading and writing itself concurrently.
		RetainedReady = true; RetainCount = Count; CapturePhase = Phase;
		RetainedBodyId = BodyId; RetainedSourceGeneration = SourceGeneration;
		RetainedFace = Face; RetainedStartX = StartX; RetainedStartY = StartY;
		RetainedCubeStep = CubeStep; RetainedCell = Cell;
	}
	static bool SameLampEndpoint( Vector3 a, Vector3 b ) => a.x == b.x && a.y == b.y && a.z == b.z;
	void RefreshLampKey( PlanetBody body )
	{
		var lights = Scene.First<WorldVehicleLights>();
		if ( !lights.IsValid() ) { LampKeyValid = false; return; }
		var origin = lights.LightPosition - body.Center;
		// Preserve the exact arithmetic used by LampIrradiance, in physical body-relative space.
		var first = origin + lights.Side * -1f; var second = origin + lights.Side * 1f;
		if ( !LampKeyValid || LampKeyBodyId != body.BodyId || LampKeyGeneration != Generation
			|| !SameLampEndpoint( first, LampEndpoint0 ) || !SameLampEndpoint( second, LampEndpoint1 ) )
		{
			LampEpoch++;
			LampEndpoint0 = first; LampEndpoint1 = second;
			LampKeyBodyId = body.BodyId; LampKeyGeneration = Generation;
		}
		// Epoch zero is reserved for a wraparound clearing frame. Relight clears every grain even
		// with lamps off; next update forces a fresh key. Geometry rebuilds also clear both buffers.
		LampKeyValid = LampEpoch != 0u;
	}
	protected override void OnUpdate()
	{
		GeometryCount = 0; BuildCount = 0; WorkCount = 0; RetainCount = 0;
		var body = PlanetSpace.ActiveBody();
		var geography = Scene.First<PlanetGeography>();
		if ( !Active || !body.IsValid() || !body.HasSurface || !geography.IsValid() || !geography.Ready
			|| geography.GroundBody != body.BodyId || geography.DetailBlend < 1f ) { Invalidate(); return; }
		// First experiment targets the exact radial triangle mesh. The authored island has a separate
		// bilinear height tile; leave its established lighting untouched until that traversal is supported.
		if ( body.AuthoredLand ) { Invalidate(); return; }
		var frame = PlanetSpace.Frame();
		var renderEye = Isl.FromSbox( Camera.Main.WorldPosition );
		var eye = PlanetSpace.WorldToBodyRelativeIn( frame, renderEye );
		float radius = body.SafeRadius();
		var geographyQuery = geography.PrepareBodyQuery( body );
		float altitude = eye.Length - radius - PlanetGeography.SurfaceHeightIn( geographyQuery, eye.Normal );
		if ( altitude > min( 180f, radius * 0.2f ) ) { Invalidate(); return; }
		float cell = SurfaceSpacing( radius );
		float cubeStep = cell / radius;
		var forward = PlanetSpace.WorldDirectionToCanonicalIn( frame, renderEye, Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ) ).Normal;
		var ship = Scene.First<IslandShip>();
		bool flying = ship.IsValid() && ship.Piloting;
		float focusShift;
		var focusDirection = FocusDirection( eye, forward, radius, altitude, flying, cell, out focusShift );
		FocusRelative = focusDirection * (radius + PlanetGeography.SurfaceHeightIn( geographyQuery, focusDirection ));
		FocusShift = focusShift; FocusAltitude = altitude; BaseCellSpacing = cell; FocusFlying = flying;
		int face = CubeFace( focusDirection );
		if ( Initialized )
		{
			var retained = CubeCoordinates( focusDirection, Face );
			if ( max( abs( retained.x ), abs( retained.y ) ) < 1.2f ) face = Face;
		}
		var coordinates = CubeCoordinates( focusDirection, face ) / cubeStep;
		int x = (int)floor( coordinates.x / 8f ) * 8 - Size / 2;
		int y = (int)floor( coordinates.y / 8f ) * 8 - Size / 2;
		if ( Initialized && face == Face && coordinates.x > StartX + 8 && coordinates.x < StartX + 24
			&& coordinates.y > StartY + 8 && coordinates.y < StartY + 24 ) { x = StartX; y = StartY; }
		var sun = PlanetSpace.SunDirectionAt( body.Center );
		var weather = Weather.Read();
		if ( body.Kind != 0 ) { weather.Night = 0f; weather.RainAmount = 0f; }
		SunLight = Light.SunColor( weather );
		bool sameContent = Initialized && BodyId == body.BodyId && SourceGeneration == geography.Bakes && GrainRadius == radius;
		bool recenter = Face != face || StartX != x || StartY != y || Cell != cell || CubeStep != cubeStep || dot( Sun, sun ) < 0.9998f;
		// Once the new cache contributes, finish its crossfade before another snapshot. Before it is
		// ready, retargeting its unfinished build is safe: only the completed retained bank is displayed.
		bool finishTransition = sameContent && Ready && Blend < 1f;
		if ( !sameContent || (recenter && !finishTransition) )
		{
			if ( !sameContent ) RetainedReady = false;
			else if ( Ready && Blend >= 1f ) RetainDisplayed();
			Reset(); Initialized = true; BodyObject = body.GameObject; BodyId = body.BodyId;
			SourceGeneration = geography.Bakes; GrainRadius = radius; GrainHeightLimit = body.SurfaceHeightLimit;
			GrainHome = body.AuthoredLand; Face = face; StartX = x; StartY = y; Cell = cell; CubeStep = cubeStep;
			Sun = sun; Slope = geography.MaxSlope();
			GeometryCount = Count; Phase = 0; Generation++; Unresolved = 0u; VisibleLinks = 0u;
			SunVisible = 0u; SunUnresolved = 0u; LinkUnresolved = 0u; LampUnresolved = 0u;
			RefreshLampKey( body );
			return;
		}
		RefreshLampKey( body );
		if ( Cursor < Count )
		{
			BakeStart = Cursor; BuildCount = min( Slice, Count - Cursor ); Cursor += BuildCount; return;
		}
		Ready = true; Blend = min( 1f, Blend + min( Time.FrameDelta, 0.05f ) * 4f );
		WorkCount = Count; Phase = 1 - Phase; Steps++;
	}

	// Native Frame kernels have a full barrier in declaration order. Capture must precede geometry's
	// clearing of both feedback images; CapturePhase is the actually displayed phase before Reset.
	[Kernel( Threads = Count, Local = 64, Stage = KernelStage.Frame, Count = nameof( RetainCount ) )]
	void CaptureDisplayed( uint id )
	{
		RetainedGeometry[id] = Geometry[id]; RetainedNormals[id] = Normals[id];
		var cell = new Vector2Int( (int)id % Size, (int)id / Size );
		Vector4 value = CapturePhase == 0 ? IrradianceA.Load( cell ) : IrradianceB.Load( cell );
		RetainedIrradiance.Store( cell, value );
	}

	float Height( PlanetGeographyQuery query, Vector3 up ) => PlanetGeography.SurfaceHeightIn( query, up );
	Vector3 SurfacePoint( PlanetGeographyQuery query, Vector3 up ) => up * (GrainRadius + Height( query, up ));
	bool AuthoredDomain( Vector3 p ) => !GrainHome || dot( p.Normal, new Vector3( 0f, 1f, 0f ) ) > cos( min( 260f / GrainRadius, 0.3f ) );
	[Kernel( Threads = Count, Local = 64, Stage = KernelStage.Frame, Count = nameof( GeometryCount ) )]
	void PrepareGeometry( uint id )
	{
		int x = (int)id % Size, y = (int)id / Size;
		var uv = new Vector2( StartX + x + 0.5f, StartY + y + 0.5f ) * CubeStep;
		var up = CubeDirection( uv, Face );
		var body = BodyObject.Get<PlanetBody>();
		var geography = Scene.First<PlanetGeography>();
		var query = geography.PrepareBodyQuery( body );
		var p = SurfacePoint( query, up );
		float e = CubeStep * 0.125f;
		var du = SurfacePoint( query, CubeDirection( uv + new Vector2( e, 0f ), Face ) ) - SurfacePoint( query, CubeDirection( uv - new Vector2( e, 0f ), Face ) );
		var dv = SurfacePoint( query, CubeDirection( uv + new Vector2( 0f, e ), Face ) ) - SurfacePoint( query, CubeDirection( uv - new Vector2( 0f, e ), Face ) );
		var areaNormal = cross( du, dv );
		var normal = GeometryNormal( areaNormal, up, Cell );
		float area = areaNormal.Length * 16f;
		var field = PlanetGeography.CachedDirectionIn( query, up );
		var albedo = PlanetTerrain.TerrainBounceReflectance( body, up, field );
		bool valid = dot( normal, normal ) > 0.5f && AuthoredDomain( p ) && !(body.HasOcean && field.x < 0f);
		Geometry[id] = new Vector4( p.x, p.y, p.z, max( area, Cell * Cell * 0.1f ) );
		Normals[id] = new Vector4( normal.x, normal.y, normal.z, valid ? 1f : 0f );
		Reflectance[id] = new Vector4( albedo.x, albedo.y, albedo.z, 0f );
		Sources[id] = Vector4.Zero; SunVisibility[id] = 0f;
		LampEpochs[id] = 0u; LampVisibilityBits[id] = 0u;
		var texel = new Vector2Int( x, y );
		IrradianceA.Store( texel, Vector4.Zero ); IrradianceB.Store( texel, Vector4.Zero );
	}

	/// <summary>Octa UV numerator; dividing its dot product by dot(signs,p) gives one map coordinate.</summary>
	public static Vector3 OctaNumerator( Vector3 signs, bool vAxis )
	{
		var axis = vAxis ? new Vector3( 0f, 0f, 1f ) : new Vector3( 1f, 0f, 0f );
		if ( signs.y >= 0f ) return (axis + signs) * 0.5f;
		var removed = vAxis ? new Vector3( signs.x, 0f, 0f ) : new Vector3( 0f, 0f, signs.z );
		float side = vAxis ? signs.z : signs.x;
		return (signs + (signs - removed) * side) * 0.5f;
	}
	public static float BoundaryTime( Vector3 start, Vector3 direction, Vector3 numerator, Vector3 denominator, float boundary, float after )
	{
		var plane = numerator - denominator * boundary;
		float velocity = dot( plane, direction );
		if ( abs( velocity ) < 1e-12f ) return 1e30f;
		float time = -dot( plane, start ) / velocity;
		return time > after ? time : 1e30f;
	}
	/// <summary>Two-sided closed-segment intersection; a small barycentric guard favors occlusion at shared edges.</summary>
	public static bool TriangleHit( Vector3 start, Vector3 direction, Vector3 a, Vector3 b, Vector3 c, float length )
	{
		var ab = b - a; var ac = c - a;
		var h = cross( direction, ac );
		float determinant = dot( ab, h );
		if ( abs( determinant ) < max( 1e-16f, ab.Length * ac.Length * 1e-8f ) ) return false;
		float inverse = 1f / determinant;
		var from = start - a;
		float u = dot( from, h ) * inverse;
		if ( u < -0.00002f || u > 1.00002f ) return false;
		var q = cross( from, ab );
		float v = dot( direction, q ) * inverse;
		if ( v < -0.00002f || u + v > 1.00002f ) return false;
		float time = dot( ac, q ) * inverse;
		return time >= 0f && time <= length;
	}
	Vector3 GridNode( PlanetGeographyQuery query, int x, int y, int grid )
	{
		var up = PlanetGlobeTerrain.Direction( new Vector2( x, y ) / grid );
		return up * (GrainRadius + PlanetGeography.CachedDirectionIn( query, up ).x);
	}
	public static int OwnedCell( float coordinate, float derivative, int grid )
	{
		float nearest = floor( coordinate + 0.5f );
		// Used only at the initial point and octant changes. Both owners are tested below when this
		// rounding guard is used. Ordinary grid crossings advance integer indices directly.
		if ( abs( coordinate - nearest ) < grid * 0.000002f ) return clamp( (int)nearest + (derivative < 0f ? -1 : 0), 0, grid - 1 );
		return clamp( (int)floor( coordinate ), 0, grid - 1 );
	}
	/// <summary>
	/// Traverse the actual physical cache triangles. Inside each sign octant, octa UV is a ratio of
	/// affine functions of ray distance, so each cell boundary is a plane with an exact crossing time.
	/// Sign-plane events handle equator folds and the lower-hemisphere map seam. Grid crossings carry
	/// integer cell indices: rounding the position just beyond a boundary cannot skip a thin cell.
	/// All triangle tests use the original segment; ambiguous initial/sign-event owners are both tested.
	/// </summary>
	public bool TraceGrid( PlanetGeographyQuery query, Vector3 start, Vector3 end, int grid, int budget, out bool unresolved )
	{
		unresolved = false;
		var delta = end - start;
		float length = delta.Length;
		if ( length <= 1e-8f ) return true;
		var direction = delta / length;
		// The radial terrain is closed. A segment wholly below it must not be accepted just because it has no crossing.
		if ( start.Length - GrainRadius - Height( query, start.Normal ) <= 0f
			|| end.Length - GrainRadius - Height( query, end.Normal ) <= 0f ) return false;
		float cursor = 0f;
		var signs = new Vector3( start.x == 0f ? (direction.x >= 0f ? 1f : -1f) : (start.x > 0f ? 1f : -1f),
			start.y == 0f ? (direction.y >= 0f ? 1f : -1f) : (start.y > 0f ? 1f : -1f),
			start.z == 0f ? (direction.z >= 0f ? 1f : -1f) : (start.z > 0f ? 1f : -1f) );
		var boundaryPoint = start;
		bool classify = true;
		bool ownerU = false, ownerV = false;
		int x = 0, y = 0;
		for ( int step = 0; step < 512; step++ )
		{
			if ( step >= budget ) break;
			var uPlane = OctaNumerator( signs, false ); var vPlane = OctaNumerator( signs, true );
			float denominatorStart = dot( signs, start ), denominatorSpeed = dot( signs, direction );
			float du = dot( uPlane, direction ) * denominatorStart - dot( uPlane, start ) * denominatorSpeed;
			float dv = dot( vPlane, direction ) * denominatorStart - dot( vPlane, start ) * denominatorSpeed;
			if ( classify )
			{
				float denominator = dot( signs, boundaryPoint );
				if ( denominator <= 1e-12f ) break;
				var coordinates = new Vector2( dot( uPlane, boundaryPoint ), dot( vPlane, boundaryPoint ) ) / denominator * grid;
				x = OwnedCell( coordinates.x, du, grid ); y = OwnedCell( coordinates.y, dv, grid );
				ownerU = abs( coordinates.x - floor( coordinates.x + 0.5f ) ) < grid * 0.000002f;
				ownerV = abs( coordinates.y - floor( coordinates.y + 0.5f ) ) < grid * 0.000002f;
				classify = false;
			}
			for ( int owner = 0; owner < 4; owner++ )
			{
				if ( (owner & 1) != 0 && !ownerU ) continue;
				if ( owner >= 2 && !ownerV ) continue;
				int tx = x + ((owner & 1) != 0 ? (du < 0f ? 1 : -1) : 0);
				int ty = y + (owner >= 2 ? (dv < 0f ? 1 : -1) : 0);
				if ( tx < 0 || ty < 0 || tx >= grid || ty >= grid ) continue;
				var a = GridNode( query, tx, ty, grid ); var b = GridNode( query, tx, ty + 1, grid );
				var c = GridNode( query, tx + 1, ty, grid ); var d = GridNode( query, tx + 1, ty + 1, grid );
				if ( TriangleHit( start, direction, a, b, c, length ) || TriangleHit( start, direction, d, c, b, length ) ) return false;
			}
			if ( x < 0 || y < 0 || x >= grid || y >= grid ) break;
			var uBoundary = uPlane - signs * ((x + (du >= 0f ? 1f : 0f)) / grid);
			var vBoundary = vPlane - signs * ((y + (dv >= 0f ? 1f : 0f)) / grid);
			float uVelocity = dot( uBoundary, direction ), vVelocity = dot( vBoundary, direction );
			float nextU = abs( du ) < 1e-12f || abs( uVelocity ) < 1e-12f ? 1e30f : -dot( uBoundary, start ) / uVelocity;
			float nextV = abs( dv ) < 1e-12f || abs( vVelocity ) < 1e-12f ? 1e30f : -dot( vBoundary, start ) / vVelocity;
			// A rational coordinate can approach an asymptote without ever reaching the next grid line.
			// Its plane then intersects behind the ray, not in this forward octant. Such a root is not an event.
			if ( nextU <= 0f ) nextU = 1e30f;
			if ( nextV <= 0f ) nextV = 1e30f;
			float signX = signs.x * direction.x < 0f ? -start.x / direction.x : 1e30f;
			float signY = signs.y * direction.y < 0f ? -start.y / direction.y : 1e30f;
			float signZ = signs.z * direction.z < 0f ? -start.z / direction.z : 1e30f;
			float next = min( min( nextU, nextV ), min( signX, min( signY, signZ ) ) );
			if ( next >= length ) return true;
			if ( next <= cursor ) break;
			if ( nextU == next ) { x += du < 0f ? -1 : 1; ownerU = false; }
			if ( nextV == next ) { y += dv < 0f ? -1 : 1; ownerV = false; }
			bool crossX = signX == next, crossY = signY == next, crossZ = signZ == next;
			if ( crossX || crossY || crossZ )
			{
				boundaryPoint = start + direction * next;
				if ( crossX ) { signs.x = -signs.x; boundaryPoint.x = 0f; }
				if ( crossY ) { signs.y = -signs.y; boundaryPoint.y = 0f; }
				if ( crossZ ) { signs.z = -signs.z; boundaryPoint.z = 0f; }
				classify = true;
			}
			cursor = next;
		}
		unresolved = true;
		return false;
	}
	// GrainHome uses its separate authored bilinear height tile. This conservative fallback can under-light
	// long nearly tangent links; counters deliberately expose its failures instead of opening missed rays.
	bool TraceHome( PlanetGeographyQuery query, Vector3 start, Vector3 end, out bool unresolved )
	{
		unresolved = false;
		if ( !AuthoredDomain( start ) || !AuthoredDomain( end ) ) return false;
		var delta = end - start;
		float length = delta.Length;
		if ( length <= 1e-7f ) return true;
		var direction = delta / length;
		float lipschitz = RadialLipschitz( Slope, GrainRadius, SegmentMinimumRadius( start, end ) );
		float travelled = 0f;
		for ( int step = 0; step < 256; step++ )
		{
			var p = start + direction * travelled;
			float radial = p.Length;
			float clearance = radial - GrainRadius - Height( query, p / max( radial, 1e-9f ) );
			if ( clearance <= max( GrainRadius * 1e-7f, 0.00001f ) ) return false;
			float remaining = length - travelled;
			if ( clearance > lipschitz * remaining ) return true;
			float advance = SafeAdvance( clearance, lipschitz );
			if ( advance <= max( GrainRadius * 1e-8f, 0.000001f ) ) break;
			travelled += min( advance, remaining );
			if ( travelled >= length ) return true;
		}
		unresolved = true;
		return false;
	}
	bool Visible( PlanetGeographyQuery query, Vector3 start, Vector3 end, int kind )
	{
		bool unresolved;
		bool visible = GrainHome ? TraceHome( query, start, end, out unresolved )
			: TraceGrid( query, start, end, PlanetGeography.Width - 3, 512, out unresolved );
		if ( unresolved )
		{
			Atomic.Add( ref Unresolved, 1u );
			if ( kind == 0 ) Atomic.Add( ref SunUnresolved, 1u );
			else if ( kind == 1 ) Atomic.Add( ref LinkUnresolved, 1u );
			else Atomic.Add( ref LampUnresolved, 1u );
		}
		return visible;
	}
	float SunOpen( PlanetGeographyQuery query, Vector3 p, Vector3 normal )
	{
		if ( dot( normal, Sun ) <= 0f ) return 0f;
		float envelope = GrainRadius + max( GrainHeightLimit * 2f, GrainHome ? 125f : 0.1f );
		float b = dot( p, Sun ), c = dot( p, p ) - envelope * envelope;
		float distance = max( -b + sqrt( max( b * b - c, 0f ) ), 0f ) + Cell;
		var start = p + normal * max( Cell * 0.12f, GrainRadius * 0.00003f );
		return Visible( query, start, p + Sun * distance, 0 ) ? 1f : 0f;
	}
	public static Vector2Int LinkOffset( int link )
	{
		int ring = link / 8, k = link % 8;
		int radius = ring == 0 ? 2 : ring == 1 ? 5 : 10;
		return k == 0 ? new Vector2Int( radius, 0 ) : k == 1 ? new Vector2Int( -radius, 0 )
			: k == 2 ? new Vector2Int( 0, radius ) : k == 3 ? new Vector2Int( 0, -radius )
			: k == 4 ? new Vector2Int( radius, radius ) : k == 5 ? new Vector2Int( -radius, radius )
			: k == 6 ? new Vector2Int( radius, -radius ) : new Vector2Int( -radius, -radius );
	}
	[Kernel( Threads = Slice, Local = 64, Stage = KernelStage.Frame, Count = nameof( BuildCount ) )]
	void BuildGraph( uint thread )
	{
		int id = BakeStart + (int)thread;
		var geom = Geometry[id]; var norm = Normals[id];
		var p = new Vector3( geom.x, geom.y, geom.z ); var normal = new Vector3( norm.x, norm.y, norm.z );
		var geography = Scene.First<PlanetGeography>();
		var query = geography.PrepareBodyQuery( BodyObject.Get<PlanetBody>() );
		SunVisibility[id] = norm.w > 0f ? SunOpen( query, p, normal ) : 0f;
		if ( SunVisibility[id] > 0f ) Atomic.Add( ref SunVisible, 1u );
		float total = 0f;
		for ( int link = 0; link < Links; link++ )
		{
			var offset = LinkOffset( link );
			int x = id % Size + offset.x, y = id / Size + offset.y, slot = id * Links + link;
			Neighbours[slot] = 0; Weights[slot] = 0f;
			if ( norm.w <= 0f || x < 0 || y < 0 || x >= Size || y >= Size ) continue;
			int other = y * Size + x;
			var target = Geometry[other]; var targetNormal = Normals[other];
			if ( targetNormal.w <= 0f ) continue;
			var q = new Vector3( target.x, target.y, target.z ); var qn = new Vector3( targetNormal.x, targetNormal.y, targetNormal.z );
			// A sparse quadrature: each representative covers a larger patch in the outer rings.
			float coverage = link < 8 ? 3f : link < 16 ? 12f : 40f;
			float weight = FormFactor( p, normal, q, qn, target.w * coverage );
			if ( weight <= 0.00001f ) continue;
			float bias = max( Cell * 0.12f, GrainRadius * 0.00003f );
			if ( !Visible( query, p + normal * bias, q + qn * bias, 1 ) ) continue;
			Neighbours[slot] = other; Weights[slot] = weight; total += weight;
			Atomic.Add( ref VisibleLinks, 1u );
		}
		float scale = RowScale( total );
		for ( int link = 0; link < Links; link++ ) Weights[id * Links + link] *= scale;
		var reflectance = Reflectance[id];
		reflectance.w = total * scale; Reflectance[id] = reflectance;
	}

	Vector3 LampIrradiance( PlanetGeographyQuery query, uint id, Vector3 p, Vector3 normal )
	{
		var lights = Scene.First<WorldVehicleLights>();
		if ( !lights.IsValid() || lights.Brightness <= 0f ) return Vector3.Zero;
		var sum = Vector3.Zero;
		float reach = max( lights.Reach, 1f );
		uint visibility = LampVisibilityBits[id];
		for ( int lamp = 0; lamp < 2; lamp++ )
		{
			var point = lamp == 0 ? LampEndpoint0 : LampEndpoint1;
			var delta = point - p;
			float d2 = dot( delta, delta );
			if ( d2 >= reach * reach ) continue;
			var direction = delta / sqrt( max( d2, 0.0001f ) );
			float cone = smoothstep( 0.8f, 0.94f, dot( -direction, lights.Forward ) );
			float cosine = max( dot( normal, direction ), 0f );
			if ( cone * cosine <= 0f ) continue;
			uint known = 1u << (lamp * 2), open = known << 1;
			// A skipped range/cone/backface test is not a visibility result. Trace only when that
			// lamp first contributes; turning or recoloring it still recomputes irradiance every frame.
			if ( (visibility & known) == 0u )
			{
				bool visible = Visible( query, p + normal * max( Cell * 0.12f, GrainRadius * 0.00003f ), point, 2 );
				visibility |= known;
				if ( visible ) visibility |= open;
			}
			if ( (visibility & open) == 0u ) continue;
			float window = 1f - d2 / (reach * reach);
			sum += lights.Tint.Rgb * (lights.Brightness * max( lights.Power, 0f ) * cone * cosine * window * window / (36f + d2));
		}
		LampVisibilityBits[id] = visibility;
		return sum;
	}
	[Kernel( Threads = Count, Local = 64, Stage = KernelStage.Frame, Count = nameof( WorkCount ) )]
	void Relight( uint id )
	{
		// Relight runs all grains whenever transport runs, including when lighting is switched off.
		if ( LampEpochs[id] != LampEpoch || LampEpoch == 0u || !ReuseLampVisibility )
		{
			LampEpochs[id] = LampEpoch; LampVisibilityBits[id] = 0u;
		}
		var geom = Geometry[id]; var norm = Normals[id]; var reflectance = Reflectance[id];
		var p = new Vector3( geom.x, geom.y, geom.z ); var normal = new Vector3( norm.x, norm.y, norm.z );
		var albedo = new Vector3( reflectance.x, reflectance.y, reflectance.z );
		var geography = Scene.First<PlanetGeography>();
		var query = geography.PrepareBodyQuery( BodyObject.Get<PlanetBody>() );
		var incident = SunLight * (max( dot( normal, Sun ), 0f ) * SunVisibility[id]);
		if ( norm.w > 0f ) incident += LampIrradiance( query, id, p, normal );
		var source = SourceRadiance( albedo, incident, Vector3.Zero );
		// Sources stores outgoing radiance including this iteration's reflected feedback. Every
		// incoming link used to repeat this same emitter calculation. Relight reads the previous
		// phase before Transport writes the next image; the frame-kernel barrier preserves it.
		var indirect = ReflectedRadiance( albedo, Previous( (int)id ) );
		source += indirect * clamp( Feedback, 0f, 1f );
		Sources[id] = new Vector4( source.x, source.y, source.z, norm.w );
	}
	Vector3 Previous( int id )
	{
		var cell = new Vector2Int( id % Size, id / Size );
		var value = Phase == 0 ? IrradianceB.Load( cell ) : IrradianceA.Load( cell );
		return value.Rgb;
	}
	[Kernel( Threads = Count, Local = 64, Stage = KernelStage.Frame, Count = nameof( WorkCount ) )]
	void Transport( uint id )
	{
		var sum = Vector3.Zero;
		for ( int link = 0; link < Links; link++ )
		{
			int slot = (int)id * Links + link;
			float weight = Weights[slot];
			if ( weight <= 0f ) continue;
			int other = Neighbours[slot];
			var source = Sources[other];
			sum += new Vector3( source.x, source.y, source.z ) * weight;
		}
		var cell = new Vector2Int( (int)id % Size, (int)id / Size );
		// Alpha is the represented cosine-weighted terrain mass, not cache validity. Geometry's
		// separate normal.w retains validity. Feedback reads RGB only, so mass is never propagated.
		var value = new Vector4( sum.x, sum.y, sum.z, Reflectance[id].w );
		if ( Phase == 0 ) IrradianceA.Store( cell, value ); else IrradianceB.Store( cell, value );
	}

	/// <summary>RGB is incident diffuse irradiance/PI; W is validity. The out value is fallback debit,
	/// capped per completed cache before crossfade. Image alpha retains uncapped graph mass for diagnostics.</summary>
	public static Vector4 Sample( PlanetBody body, Vector3 relative, Vector3 normal, float broadMass, out float representedMass )
	{
		representedMass = 0f;
		var grain = Scene.First<WorldZHolyGrain>();
		if ( !grain.IsValid() || !grain.Active || (!grain.Ready && !grain.RetainedReady) || grain.BodyId != body.BodyId ) return Vector4.Zero;
		return grain.Read( relative, normal, broadMass, out representedMass );
	}
	/// <summary>Replace only the broad fallback's represented local terrain mass. No gain is applied to transported light.</summary>
	public static Vector3 CombineDiffuse( Vector3 fallbackDiffuse, Vector3 transportedDiffuse, float broadMass, float representedMass )
	{
		float broad = clamp( broadMass, 0f, 1f ), local = clamp( representedMass, 0f, 1f );
		float remaining = local <= 0f ? 1f : broad > 0f ? clamp( 1f - local / broad, 0f, 1f ) : 0f;
		return transportedDiffuse + fallbackDiffuse * remaining;
	}
	/// <summary>Temporal convex combination, including fallback coverage. Overlap cannot inflate validity.</summary>
	public static Vector4 CrossfadeSamples( Vector4 older, Vector4 newer, float transition, float strength )
	{
		float time = clamp( transition, 0f, 1f );
		float oldWeight = clamp( older.w, 0f, 1f ) * (1f - time);
		float newWeight = clamp( newer.w, 0f, 1f ) * time;
		float total = oldWeight + newWeight;
		if ( total <= 0.000001f ) return Vector4.Zero;
		var sum = (new Vector3( older.x, older.y, older.z ) * oldWeight
			+ new Vector3( newer.x, newer.y, newer.z ) * newWeight) / total;
		return new Vector4( sum.x, sum.y, sum.z, total * clamp( strength, 0f, 1f ) );
	}
	/// <summary>Mass follows the same spatial and temporal weights as radiance, including retained-cache edges.</summary>
	public static float CrossfadeMass( float oldMass, float newMass, float oldValidity, float newValidity, float transition )
	{
		float time = clamp( transition, 0f, 1f );
		float oldWeight = clamp( oldValidity, 0f, 1f ) * (1f - time);
		float newWeight = clamp( newValidity, 0f, 1f ) * time;
		float total = oldWeight + newWeight;
		return total > 0.000001f ? (clamp( oldMass, 0f, 1f ) * oldWeight + clamp( newMass, 0f, 1f ) * newWeight) / total : 0f;
	}
	public static float FallbackDebit( float representedMass, float broadMass )
		=> min( clamp( representedMass, 0f, 1f ), clamp( broadMass, 0f, 1f ) );
	Vector4 Read( Vector3 relative, Vector3 normal, float broadMass, out float representedMass )
	{
		float transition = Ready ? Blend : 0f;
		float oldMass = 0f, newMass = 0f;
		var oldValue = Vector4.Zero;
		if ( transition < 1f && RetainedReady && RetainedBodyId == BodyId && RetainedSourceGeneration == SourceGeneration )
			oldValue = ReadSpatial( relative, normal, true, out oldMass );
		var newValue = Ready && transition > 0f ? ReadSpatial( relative, normal, false, out newMass ) : Vector4.Zero;
		// Clipping after interpolation is nonlinear when the banks straddle broadMass and would
		// remove too much fallback halfway through a transition. Debit each completed bank first.
		representedMass = CrossfadeMass( FallbackDebit( oldMass, broadMass ), FallbackDebit( newMass, broadMass ), oldValue.w, newValue.w, transition );
		return CrossfadeSamples( oldValue, newValue, transition, Strength );
	}
	Vector4 ReadSpatial( Vector3 relative, Vector3 normal, bool retained, out float representedMass )
	{
		representedMass = 0f;
		int face = retained ? RetainedFace : Face;
		int startX = retained ? RetainedStartX : StartX, startY = retained ? RetainedStartY : StartY;
		float cubeStep = retained ? RetainedCubeStep : CubeStep, cellSpan = retained ? RetainedCell : Cell;
		float planeLimit = ReceiverPlaneLimit( GrainRadius, cellSpan );
		var grid = CubeCoordinates( relative.Normal, face ) / cubeStep - new Vector2( startX + 0.5f, startY + 0.5f );
		float edge = min( min( grid.x, grid.y ), min( Size - 1f - grid.x, Size - 1f - grid.y ) );
		if ( edge <= 0f ) return Vector4.Zero;
		var baseCell = floor( grid ); var fraction = grid - baseCell;
		var sum = Vector3.Zero; float total = 0f, mass = 0f;
		for ( int corner = 0; corner < 4; corner++ )
		{
			int x = (int)baseCell.x + (corner & 1), y = (int)baseCell.y + (corner >> 1), id = y * Size + x;
			var geom = retained ? RetainedGeometry[id] : Geometry[id]; var norm = retained ? RetainedNormals[id] : Normals[id];
			var point = new Vector3( geom.x, geom.y, geom.z ); var n = new Vector3( norm.x, norm.y, norm.z );
			float bilinear = ((corner & 1) == 0 ? 1f - fraction.x : fraction.x) * (corner < 2 ? 1f - fraction.y : fraction.y);
			float planeDistance = abs( dot( relative - point, n ) );
			float agreement = smoothstep( 0.25f, 0.75f, dot( normal, n ) );
			// This bilateral gate rejects mismatched terraces; it cannot prove visibility across a
			// narrow ridge between coplanar grains. The prototype's graph ray proofs do not cover that case.
			float weight = bilinear * agreement * (1f - smoothstep( planeLimit * 0.35f, planeLimit, planeDistance )) * norm.w;
			var cell = new Vector2Int( x, y );
			var value = retained ? RetainedIrradiance.Load( cell ) : Phase == 0 ? IrradianceA.Load( cell ) : IrradianceB.Load( cell );
			sum += value.Rgb * weight; mass += value.a * weight; total += weight;
		}
		if ( total <= 0.0001f ) return Vector4.Zero;
		sum /= total;
		representedMass = clamp( mass / total, 0f, 1f );
		float validity = smoothstep( 0f, 4f, edge ) * smoothstep( 0.05f, 0.6f, total );
		return new Vector4( sum.x, sum.y, sum.z, validity );
	}
}
